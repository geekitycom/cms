import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { assertWritable, replaceFileSync, syncDirectorySync } from './atomic.ts';

/**
 * A JSON Lines file that may be larger than a string can be: read one line at a
 * time, and added to without reading more than its end.
 */

/** How much of a file is read, or gathered to be written, at once. */
const CHUNK_BYTES = 64 * 1024;

const NEWLINE = 0x0a;

/** How many characters of a line a warning shows. */
const EXCERPT_LENGTH = 300;

export interface FileLine {
  /** Counted from 1. */
  readonly number: number;
  /** The line without its newline. */
  readonly text: string;
  /** Whether a newline follows it. Only the last line of a file can lack one. */
  readonly ended: boolean;
}

/** The lines of a file, first to last. A missing file has none. */
export function* readLinesSync(file: string): Generator<FileLine, void, undefined> {
  const fd = openIfPresent(file);
  if (fd === undefined) return;
  try {
    const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
    let started: Buffer[] = [];
    let number = 1;
    for (;;) {
      const bytes = chunk.subarray(0, readSync(fd, chunk, 0, CHUNK_BYTES, null));
      if (bytes.length === 0) break;
      let from = 0;
      for (let end = bytes.indexOf(NEWLINE); end !== -1; end = bytes.indexOf(NEWLINE, from)) {
        const text = Buffer.concat([...started, bytes.subarray(from, end)]).toString('utf8');
        yield { number, text, ended: true };
        started = [];
        number += 1;
        from = end + 1;
      }
      if (from < bytes.length) started.push(Buffer.from(bytes.subarray(from)));
    }
    if (started.length > 0) {
      yield { number, text: Buffer.concat(started).toString('utf8'), ended: false };
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * Whether a last line with no newline is what is left of a line that was cut
 * short when it was written. Every line is a JSON object, so one that ends in
 * `}`, with nothing after it but white space and commas, is taken for a whole
 * object somebody edited, whatever else is wrong with it.
 */
export function isCutShort(text: string): boolean {
  return !/\}[\s,]*$/.test(text);
}

/** The start of a line, safe to print in a warning. */
export function excerptOf(text: string): string {
  return text.slice(0, EXCERPT_LENGTH).replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
}

/**
 * Add one JSON object as a line, flushed to the disk before this returns. The
 * bytes the file holds stay where they are, and only its end is read.
 *
 * A last line with no newline is ended first, or removed when it
 * {@link isCutShort}. A write that fails is taken back, so the next line does
 * not follow half of this one. A file this process may not write is replaced
 * instead, which only its directory has to allow.
 */
export function appendJsonLineSync(file: string, json: string): void {
  assertWritable(file);
  mkdirSync(path.dirname(file), { recursive: true });
  let fd: number;
  try {
    fd = openSync(file, 'a+');
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes(codeOf(error) ?? '')) throw error;
    writeLinesSync(file, linesWith(file, json));
    return;
  }
  try {
    const { size } = fstatSync(fd);
    const tail = unendedLine(fd, size);
    const text = tail?.toString('utf8');
    const removed = tail !== undefined && text !== undefined && isCutShort(text);
    const end = removed ? size - tail.length : size;
    if (removed) {
      ftruncateSync(fd, end);
      warnRemoved(file, text);
    }
    try {
      writeFileSync(fd, `${tail !== undefined && !removed ? '\n' : ''}${json}\n`);
      fsyncSync(fd);
    } catch (error) {
      ftruncateSync(fd, end);
      throw error;
    }
    if (size === 0) syncDirectorySync(path.dirname(file));
  } finally {
    closeSync(fd);
  }
}

function* linesWith(file: string, json: string): Generator<string, void, undefined> {
  for (const { text, ended } of readLinesSync(file)) {
    if (ended || !isCutShort(text)) yield text;
    else warnRemoved(file, text);
  }
  yield json;
}

function warnRemoved(file: string, text: string): void {
  console.warn(
    `${file}: removed the last line, which was cut short when it was written: ${excerptOf(text)}`,
  );
}

/** Replace a file with these lines, atomically and flushed, without holding them all at once. */
export function writeLinesSync(file: string, lines: Iterable<string>): void {
  replaceFileSync(
    file,
    (fd) => {
      let gathered = '';
      for (const line of lines) {
        gathered += `${line}\n`;
        if (gathered.length < CHUNK_BYTES) continue;
        writeFileSync(fd, gathered);
        gathered = '';
      }
      writeFileSync(fd, gathered);
    },
    { durable: true },
  );
}

/** The bytes after the last newline, or `undefined` when there are none. */
function unendedLine(fd: number, size: number): Buffer | undefined {
  const pieces: Buffer[] = [];
  for (let end = size; end > 0;) {
    // One byte first: a file that ends as it should needs no more.
    const length = end === size ? 1 : Math.min(CHUNK_BYTES, end);
    const piece = Buffer.alloc(length);
    readSync(fd, piece, 0, length, end - length);
    const newline = piece.lastIndexOf(NEWLINE);
    pieces.unshift(piece.subarray(newline + 1));
    if (newline !== -1) break;
    end -= length;
  }
  const tail = Buffer.concat(pieces);
  return tail.length === 0 ? undefined : tail;
}

function openIfPresent(file: string): number | undefined {
  try {
    return openSync(file, 'r');
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  }
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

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
 * time, and added to without reading what it holds.
 */

/** How much of a file is read, or gathered to be written, at once. */
const CHUNK_BYTES = 64 * 1024;

const NEWLINE = 0x0a;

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
 * Add one line, flushed to the disk before this returns. The bytes the file
 * holds stay where they are, and only its end is read.
 *
 * A last line with no newline is ended first when it is whole. When it is not
 * JSON, a write was cut short, and it is removed. A write that fails is taken
 * back, so the next line does not follow half of this one.
 */
export function appendJsonLineSync(file: string, json: string): void {
  assertWritable(file);
  mkdirSync(path.dirname(file), { recursive: true });
  const fd = openSync(file, 'a+');
  try {
    const { size } = fstatSync(fd);
    const tail = unendedLine(fd, size);
    const whole = tail === undefined || isJson(tail.toString('utf8'));
    const end = whole ? size : size - tail.length;
    if (!whole) {
      ftruncateSync(fd, end);
      console.warn(`${file}: removed the last line, which was cut short when it was written.`);
    }
    try {
      writeFileSync(fd, `${tail !== undefined && whole ? '\n' : ''}${json}\n`);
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

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function openIfPresent(file: string): number | undefined {
  try {
    return openSync(file, 'r');
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'ENOENT') return undefined;
    throw error;
  }
}

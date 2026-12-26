import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { lockFileFor, withLockFile } from './lock-file.ts';
import { createSerialQueue } from '../util/queue.ts';
import type { SerialQueue } from '../util/queue.ts';

/**
 * Writing a file the way a source of truth needs it written.
 *
 * Files are the source of truth for everything durable, and SQLite is a cache
 * that may be deleted — which means the transactions that used to cover a
 * settings save or a new follower cover nothing any more. Two properties take
 * their place, and both live here so no caller has to remember them:
 *
 * - **Atomic.** The bytes go to a temporary sibling and are renamed over the
 *   target, and `rename(2)` within one directory is atomic. A reader — an
 *   Eleventy build, the site data source, another process entirely — sees the
 *   whole old file or the whole new one, never half of either, and a crash
 *   half way through leaves the old file intact.
 * - **Serialised.** Every write to one path queues behind the last, in this
 *   process, so two requests that both rewrite `site.json` cannot interleave.
 *   {@link updateFileAtomically} puts the read inside that queue as well,
 *   which is what stops the second writer reading the file before the first
 *   has written it and then overwriting what it wrote. It also holds a lock
 *   file beside the target for that step.
 *
 * The queue is per path, so writes to different files still run at once, and
 * a path is forgotten again as soon as its queue drains.
 */

/** What every write here takes besides the bytes. */
export interface WriteFileAtomicallyOptions {
  /**
   * The permissions the file ends up with, e.g. `0o600` for a private key.
   *
   * It is applied to the temporary file before the rename, so the bytes are
   * never readable by anybody the finished file would not be readable by.
   * Left off, the file is created with the process's usual mode — and, because
   * the rename replaces the target rather than writing through it, that is
   * true of a rewrite too: the mode is the one named here, not the one the old
   * file happened to have.
   */
  mode?: number | undefined;
  /**
   * Flush the file before the rename and its directory after, so a power cut
   * cannot leave it empty or missing.
   */
  durable?: boolean | undefined;
}

/** What a write puts in a file: text, or bytes as they are. */
export type FileContents = string | Uint8Array;

/**
 * Produce the new contents from the current ones.
 *
 * `current` is `undefined` when the file does not exist yet, which is a real
 * state rather than an error: the first follower, the first settings save on a
 * site that has no `site.json`.
 */
export type ProduceFileContents = (
  current: string | undefined,
) => FileContents | Promise<FileContents>;

/**
 * A write refused because its directory is read-only for now: a worker that
 * is handing over to a new one under `geekity serve` writes
 * nothing more, so the new worker's boot migrations run alone.
 */
export class WritesRefusedError extends Error {
  constructor(file: string) {
    super(`${file} was not written: this server is handing over to a new one.`);
    this.name = 'WritesRefusedError';
  }
}

/** The directories no write may touch, each held by however many callers refused it. */
const refused = new Map<string, number>();

/**
 * Refuse every write under these directories, in this process, until the
 * returned function is called. A write already past the check finishes.
 */
export function refuseWritesUnder(directories: readonly string[]): () => void {
  const keys = directories.map((directory) => path.resolve(directory));
  for (const key of keys) refused.set(key, (refused.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const key of keys) {
      const held = (refused.get(key) ?? 1) - 1;
      if (held === 0) refused.delete(key);
      else refused.set(key, held);
    }
  };
}

/** Throws {@link WritesRefusedError} for a file under a directory that is refused for now. */
export function assertWritable(file: string): void {
  const resolved = path.resolve(file);
  for (const directory of refused.keys()) {
    if (resolved === directory || resolved.startsWith(directory + path.sep)) {
      throw new WritesRefusedError(file);
    }
  }
}

/** Every path with a write queued, keyed by its resolved absolute path. */
const queues = new Map<string, SerialQueue>();

/**
 * Write a file atomically, behind whatever is already being written to it.
 *
 * The directory it lives in is created if it is missing, so a caller writing
 * the first file under `data/keys` or `content/_data` does not have to.
 */
export function writeFileAtomically(
  file: string,
  contents: FileContents,
  options: WriteFileAtomicallyOptions = {},
): Promise<void> {
  return enqueue(file, () => write(file, contents, options));
}

/**
 * Read a file, decide what it should say next, and write it — all three as one
 * step nothing else writing that file can get between.
 *
 * The read-modify-write is the shape almost every file in this CMS is changed
 * by: `site.json` keeps the keys the settings form does not manage,
 * `followers.json` gains or loses one entry, a month's inbox log gains a line.
 * A queue around the write alone would not be enough for any of them, because
 * two writers could both read the old file first.
 */
export function updateFileAtomically(
  file: string,
  produce: ProduceFileContents,
  options: WriteFileAtomicallyOptions = {},
): Promise<void> {
  return withCrossProcessLock(file, async () => {
    let current: string | undefined;
    try {
      current = await readFile(file, 'utf8');
    } catch (error) {
      if (!isAbsent(error)) throw error;
    }
    await write(file, await produce(current), options);
  });
}

/**
 * Run a task with one path's queue to itself, and hand back what it returned.
 *
 * The queue {@link updateFileAtomically} keeps around a read and a write, for
 * a caller whose step is more than those two. The one that needs it is a file
 * that SQLite indexes: a follower arriving has to reach `followers.json` and
 * the `followers` table, and if the second of those were a step after the lock
 * rather than inside it, a follow and an unfollow racing could leave the index
 * saying something the file does not — and the file is the truth, so the index
 * would be wrong until the next boot rebuilt it.
 *
 * The task is not handed a writer, because the writer it wants is the one that
 * does not queue: {@link readFileIfPresentSync} and
 * {@link writeFileAtomicallySync} inside the lock are the whole pattern.
 * Calling {@link writeFileAtomically} or {@link updateFileAtomically} on the
 * same path from inside a task would wait for a queue the task is itself at
 * the head of, and never return.
 */
export function withFileLock<T>(file: string, task: () => T | Promise<T>): Promise<T> {
  return enqueue(file, async () => await task());
}

/**
 * {@link withFileLock}, held against other processes too by the lock file
 * beside the path. A task that needs two takes them in the order of their
 * paths, or two tasks can each wait for the other.
 *
 * The federation files need one at a time: the followers, the quotes, the inbox
 * log, the refused notes and the comments are each let go before the next is
 * taken, and a task that holds the log only reads the others. The one exception
 * is a follow or an unfollow, which adds to `data/follower-history.jsonl` while
 * it holds `followers.json`. Nothing that holds the history takes another lock.
 */
export function withCrossProcessLock<T>(file: string, task: () => T | Promise<T>): Promise<T> {
  return withFileLock(file, async () => {
    assertWritable(file);
    return await withLockFile(lockFileFor(file), async () => await task());
  });
}

/**
 * The same write for a caller that cannot await: boot.
 *
 * `createCms` is synchronous — a site calls it and reads `cms.app` — so the
 * once-only migrations that turn an old database's rows into files have no
 * `await` to spend. They run before the server is listening and before
 * anything else has written a file, so stepping outside the queue costs
 * nothing; the rename still makes the write atomic against a reader.
 */
export function writeFileAtomicallySync(
  file: string,
  contents: FileContents,
  options: WriteFileAtomicallyOptions = {},
): void {
  replaceFileSync(
    file,
    (fd) => {
      writeFileSync(fd, contents);
    },
    options,
  );
}

/**
 * {@link writeFileAtomicallySync} for contents that are written piece by piece:
 * `fill` writes them to the open file it is handed.
 */
export function replaceFileSync(
  file: string,
  fill: (fd: number) => void,
  options: WriteFileAtomicallyOptions = {},
): void {
  assertWritable(file);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = temporaryName(file);

  try {
    const fd = openSync(temporary, 'w', options.mode);
    try {
      fill(fd);
      if (options.durable === true) fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, file);
    if (options.durable === true) syncDirectorySync(path.dirname(file));
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
      // It was never created, or the rename already moved it away.
    }
    throw error;
  }
}

/**
 * Read a file's whole contents as text, or `undefined` when it is not there.
 *
 * The counterpart of the writes above, for the same reason they exist: a file
 * that is the source of truth is read on the way to being written, and a
 * missing one means "nothing stored yet" everywhere in this CMS rather than an
 * error to handle at each call site.
 */
export function readFileIfPresentSync(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (isAbsent(error)) return undefined;
    throw error;
  }
}

function isAbsent(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ENOENT';
}

/** Run a task once every task already queued for this path has finished. */
function enqueue<T>(file: string, task: () => Promise<T>): Promise<T> {
  const key = path.resolve(file);
  const queue = queues.get(key) ?? createSerialQueue();
  queues.set(key, queue);

  return queue.run(task).finally(() => {
    // The last one out turns the light off, so a process that has been running
    // for a year does not hold an entry per file it has ever written.
    if (queue.pending() === 0 && queues.get(key) === queue) queues.delete(key);
  });
}

/** The write itself: a temporary sibling, then a rename over the target. */
async function write(
  file: string,
  contents: FileContents,
  options: WriteFileAtomicallyOptions,
): Promise<void> {
  assertWritable(file);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = temporaryName(file);

  try {
    if (options.durable === true) {
      const handle = await open(temporary, 'w', options.mode);
      try {
        await handle.writeFile(contents);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } else {
      await writeFile(
        temporary,
        contents,
        options.mode === undefined ? {} : { mode: options.mode },
      );
    }
    await rename(temporary, file);
    if (options.durable === true) await syncDirectory(path.dirname(file));
  } catch (error) {
    try {
      await unlink(temporary);
    } catch {
      // It was never created, or the rename already moved it away.
    }
    throw error;
  }
}

/** How many temporary names this process has minted. */
let sequence = 0;

/**
 * A temporary name beside the file, unique to this write.
 *
 * Beside it rather than in the system temporary directory because `rename(2)`
 * is only atomic within one filesystem. The process id keeps two processes on
 * one site apart and the counter keeps two writes in one process apart, so a
 * failed write's leftovers can never be mistaken for another's.
 */
export function temporaryName(file: string): string {
  sequence += 1;
  return `${file}.${process.pid.toString(36)}-${sequence.toString(36)}.tmp`;
}

const DIRECTORIES_FLUSH = process.platform !== 'win32';

async function syncDirectory(directory: string): Promise<void> {
  if (!DIRECTORIES_FLUSH) return;
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Flush a directory, so a file just created or renamed in it survives a power cut. */
export function syncDirectorySync(directory: string): void {
  if (!DIRECTORIES_FLUSH) return;
  const fd = openSync(directory, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

import { statSync } from 'node:fs';

import { messageOf } from '../util/errors.ts';

/** What a file holds, parsed once per version of the file rather than on every read. */
export interface CachedFile<T> {
  /**
   * `undefined` for a damaged file, with one warning per version of it, so that
   * a hand edit gone wrong costs what the file adds and not every page that
   * reads it. A writer parses the file itself, and stops at the damage rather
   * than write over it.
   */
  read(file: string): T | undefined;
  /** What the file holds now that it has been written. */
  put(file: string, value: T): void;
}

/** `parse` throws for a damaged file, naming it. `meanwhile` is what the warning says happens next. */
export function createCachedFile<T>(parse: (file: string) => T, meanwhile: string): CachedFile<T> {
  const cache = new Map<string, { readonly version: string; readonly value: T | undefined }>();

  return {
    read(file) {
      const version = versionOf(file);
      const cached = cache.get(file);
      if (cached?.version === version) return cached.value;

      let value: T | undefined;
      try {
        value = parse(file);
      } catch (error) {
        console.warn(`${messageOf(error)} ${meanwhile}`);
      }
      cache.set(file, { version, value });
      return value;
    },
    put(file, value) {
      cache.set(file, { version: versionOf(file), value });
    },
  };
}

function versionOf(file: string): string {
  const stats = statSync(file, { throwIfNoEntry: false });
  return stats === undefined
    ? ''
    : `${String(stats.ino)}:${String(stats.size)}:${String(stats.mtimeMs)}`;
}

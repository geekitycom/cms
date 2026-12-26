import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';

import { lockFileFor, withLockFile } from '../lock-file.ts';

/** Hold the lock file of every path given until stdin ends, then print what each path held. */
const files = process.argv.slice(2);

async function hold(index: number): Promise<void> {
  const file = files[index];
  if (file !== undefined) {
    await withLockFile(lockFileFor(file), () => hold(index + 1));
    return;
  }
  process.stdout.write('held\n');
  await text(process.stdin);
  const contents = files.map((held) => readFile(held, 'utf8').catch(() => null));
  process.stdout.write(`${JSON.stringify(await Promise.all(contents))}\n`);
}

await hold(0);

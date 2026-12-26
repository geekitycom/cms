import assert from 'node:assert/strict';
import fs, { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it, mock } from 'node:test';

import { refuseWritesUnder, WritesRefusedError } from './atomic.ts';
import { appendJsonLineSync, readLinesSync, writeLinesSync } from './json-lines.ts';

const dirs: string[] = [];
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function logFile(contents?: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-json-lines-'));
  dirs.push(dir);
  const file = path.join(dir, 'months', 'log.jsonl');
  if (contents !== undefined) {
    fs.mkdirSync(path.dirname(file));
    writeFileSync(file, contents);
  }
  return file;
}

/** How many bytes `task` reads from open files. */
function bytesReadBy(task: () => void): number {
  const read = fs.readSync;
  let bytes = 0;
  const spy = mock.method(fs, 'readSync', (...args: Parameters<typeof read>) => {
    const count = read(...args);
    bytes += count;
    return count;
  });
  syncBuiltinESMExports();
  try {
    task();
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  return bytes;
}

describe('reading a file line by line', () => {
  it('gives every line with its number, across the pieces it is read in', async () => {
    const texts = Array.from({ length: 40 }, (_, n) => `${String(n)} ${'é☂'.repeat(n * 100)}`);
    const file = await logFile(`${texts.join('\n')}\n`);

    const lines = [...readLinesSync(file)];

    assert.deepEqual(
      lines,
      texts.map((text, at) => ({ number: at + 1, text, ended: true })),
    );
  });

  it('marks a last line that has no newline, and gives none for a missing file', async () => {
    assert.deepEqual([...readLinesSync(await logFile('{}\n{"a":1'))].at(-1), {
      number: 2,
      text: '{"a":1',
      ended: false,
    });
    assert.deepEqual([...readLinesSync(await logFile())], []);
  });
});

describe('adding a line', () => {
  it('creates the file and its directory', async () => {
    const file = await logFile();
    appendJsonLineSync(file, '{"n":1}');
    assert.equal(readFileSync(file, 'utf8'), '{"n":1}\n');
  });

  it('leaves the bytes the file holds where they are, and reads as little of a long file as of a short one', async () => {
    const lines = (count: number) => '{"n":"é"}\n'.repeat(count);
    const read: number[] = [];
    for (const count of [10, 50_000]) {
      const file = await logFile(lines(count));
      const { ino } = statSync(file);
      read.push(bytesReadBy(() => appendJsonLineSync(file, '{"n":1}')));
      assert.equal(readFileSync(file, 'utf8'), `${lines(count)}{"n":1}\n`);
      assert.equal(statSync(file).ino, ino, 'it is the same file');
    }
    assert.deepEqual(read, [1, 1]);
  });

  it('removes a last line that was cut short, however long it is', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    for (const rest of ['', 'x'.repeat(200_000)]) {
      const file = await logFile(`{"n":1}\n{"n":"${rest}`);
      appendJsonLineSync(file, '{"n":2}');
      assert.equal(readFileSync(file, 'utf8'), '{"n":1}\n{"n":2}\n');
      assert.match(String(warn.mock.calls.at(-1)?.arguments[0]), /log\.jsonl/);
    }
  });

  it('says which text it removed, on one line and not all of a long one', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const file = await logFile(`{"n":"words\r\u001b\u009b\u2028${'x'.repeat(5000)}`);
    appendJsonLineSync(file, '{"n":2}');

    const warning = String(warn.mock.calls[0]?.arguments[0]);
    assert.match(warning, /"n":"words.*xxx/);
    assert.ok(warning.length < 600);
    // eslint-disable-next-line no-control-regex -- matching control characters is the point
    assert.doesNotMatch(warning, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
  });

  it('keeps a last line that is whole but for a slip after or before it', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    for (const last of ['{"n":1},', '{"n":1} , ', '{"n":1}{"n":3}', '\ufeff{"n":1}']) {
      const file = await logFile(last);
      appendJsonLineSync(file, '{"n":2}');
      assert.equal(readFileSync(file, 'utf8'), `${last}\n{"n":2}\n`);
    }
    assert.equal(warn.mock.callCount(), 0);
  });

  it('adds to a file it may not write, in a directory it may', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    for (const [held, kept] of [
      ['{"n":1}\n', '{"n":1}\n'],
      ['{"n":1}\n{"n":3}', '{"n":1}\n{"n":3}\n'],
      ['{"n":1}\n{"n":', '{"n":1}\n'],
    ] as const) {
      const file = await logFile(held);
      fs.chmodSync(file, 0o444);
      appendJsonLineSync(file, '{"n":2}');
      assert.equal(readFileSync(file, 'utf8'), `${kept}{"n":2}\n`);
      assert.deepEqual(fs.readdirSync(path.dirname(file)), ['log.jsonl']);
    }
  });

  it('keeps a whole last line that only lacks its newline', async () => {
    const file = await logFile('{"n":1}');
    appendJsonLineSync(file, '{"n":2}');
    assert.equal(readFileSync(file, 'utf8'), '{"n":1}\n{"n":2}\n');
  });

  it('takes back what it wrote when the disk is full', async () => {
    const file = await logFile('{"n":1}\n');
    const write = fs.writeFileSync;
    const spy = mock.method(fs, 'writeFileSync', (fd: number, text: string) => {
      write(fd, text.slice(0, 4));
      throw new Error('ENOSPC: no space left on device');
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => appendJsonLineSync(file, '{"n":2}'), /ENOSPC/);
    } finally {
      spy.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(readFileSync(file, 'utf8'), '{"n":1}\n');
  });

  it('writes nothing while writes to the directory are refused', async () => {
    const file = await logFile();
    const release = refuseWritesUnder([path.dirname(file)]);
    try {
      assert.throws(() => appendJsonLineSync(file, '{}'), WritesRefusedError);
    } finally {
      release();
    }
    assert.ok(!existsSync(file));
  });
});

describe('writing a file line by line', () => {
  it('replaces the file, and leaves it as it was when a line cannot be made', async () => {
    const file = await logFile('{"n":1}\n');
    function* broken(): Generator<string> {
      yield '{"n":2}';
      throw new Error('no more');
    }

    assert.throws(() => writeLinesSync(file, broken()), /no more/);
    assert.equal(readFileSync(file, 'utf8'), '{"n":1}\n');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['log.jsonl']);

    const many = Array.from({ length: 20_000 }, (_, n) => `{"n":${String(n)}}`);
    writeLinesSync(file, many);
    assert.equal(readFileSync(file, 'utf8'), `${many.join('\n')}\n`);
  });
});

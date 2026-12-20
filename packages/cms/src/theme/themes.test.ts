import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { PACKAGED_ADMIN_DIR } from '../admin/templates.ts';
import {
  chooseTheme,
  createThemeSource,
  findThemeFile,
  listSiteThemes,
  PACKAGED_THEME_DIR,
  readTheme,
  SITE_THEME_KIND,
  THEME_MANIFEST_FILE,
  themeScheme,
  themeSearchPath,
} from './themes.ts';
import type { ThemeSource } from './themes.ts';

const temporaryDirs: string[] = [];

after(async () => {
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A theme directory holding whatever files a test names, relative paths. */
async function themeDir(
  name: string,
  files: Record<string, string> = {},
): Promise<{ parent: string; dir: string }> {
  const parent = await mkdtemp(path.join(tmpdir(), 'geekity-themes-'));
  temporaryDirs.push(parent);
  const dir = path.join(parent, name);
  await mkdir(dir, { recursive: true });

  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(dir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }

  return { parent, dir };
}

describe('reading a theme manifest', () => {
  it('reads the packaged theme as a site theme named after its directory', () => {
    const read = readTheme(PACKAGED_THEME_DIR);

    assert.equal(read.ok, true, read.ok ? '' : read.reason);
    assert.ok(read.ok);
    assert.equal(read.theme.id, 'default');
    assert.equal(read.theme.kind, SITE_THEME_KIND);
    assert.equal(read.theme.dir, path.resolve(PACKAGED_THEME_DIR));
    assert.ok(read.theme.name.length > 0, 'it has a display name');
    assert.ok((read.theme.description ?? '').length > 0, 'it has a description');
  });

  it('reads a name, a kind and a description out of a theme.json', async () => {
    const { dir } = await themeDir('midnight', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Midnight',
        kind: 'site',
        description: 'Dark, quiet, and mostly type.',
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(
      { id: read.theme.id, name: read.theme.name, description: read.theme.description },
      { id: 'midnight', name: 'Midnight', description: 'Dark, quiet, and mostly type.' },
    );
  });

  it('takes a theme with no description', async () => {
    const { dir } = await themeDir('plain', {
      [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Plain', kind: 'site' }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.equal(read.theme.description, undefined);
  });

  it('is not a theme when there is no manifest', async () => {
    const { dir } = await themeDir('bare', { 'layouts/post.njk': 'nothing but a layout' });

    const read = readTheme(dir);

    assert.equal(read.ok, false);
    assert.ok(!read.ok);
    assert.match(read.reason, /theme\.json/);
  });

  it('is not a theme when the directory is not there at all', () => {
    const read = readTheme(path.join(tmpdir(), 'geekity-theme-that-is-not-there'));

    assert.equal(read.ok, false);
    assert.ok(!read.ok);
    assert.match(read.reason, /theme\.json/);
  });

  it('is not a theme when the manifest does not parse', async () => {
    const { dir } = await themeDir('broken', { [THEME_MANIFEST_FILE]: '{ "name": ' });

    const read = readTheme(dir);

    assert.ok(!read.ok);
    assert.match(read.reason, /could not be read|is not valid JSON/i);
  });

  it('is not a theme when the manifest is not an object', async () => {
    const { dir } = await themeDir('listy', { [THEME_MANIFEST_FILE]: '["midnight"]' });

    const read = readTheme(dir);

    assert.ok(!read.ok);
    assert.match(read.reason, /object/i);
  });

  it('is not a theme when it has no name', async () => {
    const { dir } = await themeDir('nameless', {
      [THEME_MANIFEST_FILE]: JSON.stringify({ kind: 'site' }),
    });

    const read = readTheme(dir);

    assert.ok(!read.ok);
    assert.match(read.reason, /name/);
  });

  it('is not a theme when the kind is one this CMS does not have', async () => {
    const { dir } = await themeDir('adminish', {
      [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Adminish', kind: 'admin' }),
    });

    const read = readTheme(dir);

    assert.ok(!read.ok);
    assert.match(read.reason, /kind/);
    assert.match(read.reason, /admin/);
  });

  it('is not a theme when the kind is missing', async () => {
    const { dir } = await themeDir('kindless', {
      [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Kindless' }),
    });

    const read = readTheme(dir);

    assert.ok(!read.ok);
    assert.match(read.reason, /kind/);
  });
});

describe('the menu areas a theme declares', () => {
  it('reads the areas out of a theme.json, name and label (AC #3)', async () => {
    const { dir } = await themeDir('midnight', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Midnight',
        kind: 'site',
        areas: [
          { name: 'primary', label: 'Primary menu' },
          { name: 'sidebar', label: 'Sidebar' },
        ],
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.areas, [
      { name: 'primary', label: 'Primary menu' },
      { name: 'sidebar', label: 'Sidebar' },
    ]);
  });

  it('leaves a theme that declares none with none, rather than refusing it (AC #3)', async () => {
    const { dir } = await themeDir('plain', {
      [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Plain', kind: 'site' }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.areas, []);
  });

  it('leaves a theme whose declaration is unreadable with none (AC #3)', async () => {
    for (const areas of ['primary', 42, { primary: 'Primary' }, null] as const) {
      const { dir } = await themeDir('odd', {
        [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Odd', kind: 'site', areas }),
      });

      const read = readTheme(dir);

      assert.ok(read.ok, read.ok ? '' : read.reason);
      assert.deepEqual(read.theme.areas, [], `areas: ${JSON.stringify(areas)}`);
    }
  });

  it('drops the entries it cannot read and names one area once', async () => {
    const { dir } = await themeDir('mixed', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Mixed',
        kind: 'site',
        areas: [
          { name: 'primary', label: '  Primary menu  ' },
          { name: '  ', label: 'Nameless' },
          { label: 'Labelled only' },
          'footer',
          null,
          { name: 'footer' },
          { name: 'primary', label: 'Said twice' },
        ],
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.areas, [
      { name: 'primary', label: 'Primary menu' },
      { name: 'footer', label: 'footer' },
    ]);
  });

  it('is what the packaged theme declares: primary and footer (AC #4)', () => {
    const read = readTheme(PACKAGED_THEME_DIR);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(
      read.theme.areas.map((area) => area.name),
      ['primary', 'footer'],
    );
    for (const area of read.theme.areas) {
      assert.ok(area.label.length > 0, `${area.name} has a label a person reads`);
    }
  });
});

describe('the colours a theme declares (TASK-146 AC #1)', () => {
  it('reads the colour scheme and a theme colour per scheme out of a theme.json', async () => {
    const { dir } = await themeDir('midnight', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Midnight',
        kind: 'site',
        colorScheme: 'dark light',
        themeColor: { light: '#FFFFFF', dark: '#0b1020' },
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.colors, {
      colorScheme: 'dark light',
      themeColor: { light: '#FFFFFF', dark: '#0b1020' },
    });
  });

  it('drops a value a browser would not take, and keeps the theme', async () => {
    const { dir } = await themeDir('broken', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Broken',
        kind: 'site',
        colorScheme: 'only dark',
        themeColor: { light: 'red"><script>', dark: '#0b102080' },
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.colors, { themeColor: {} });
  });

  it('is what the packaged theme declares: light and dark, on its own paper', () => {
    const read = readTheme(PACKAGED_THEME_DIR);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.colors, {
      colorScheme: 'light dark',
      themeColor: { light: '#fffff8', dark: '#171412' },
    });
  });

  it('takes from the packaged theme whatever a chosen theme does not declare', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'geekity-themes-colours-'));
    temporaryDirs.push(parent);
    await mkdir(path.join(parent, 'dusk'));
    await writeFile(
      path.join(parent, 'dusk', THEME_MANIFEST_FILE),
      JSON.stringify({ name: 'Dusk', kind: 'site', themeColor: { dark: '#000000' } }),
    );

    assert.deepEqual(chooseTheme({ themesDir: parent, name: 'dusk' }).colors, {
      colorScheme: 'light dark',
      themeColor: { light: '#fffff8', dark: '#000000' },
    });
    assert.deepEqual(chooseTheme({ themesDir: parent, name: '' }).colors, {
      colorScheme: 'light dark',
      themeColor: { light: '#fffff8', dark: '#171412' },
    });
  });
});

describe('the colour schemes a theme declares (TASK-487 AC #1)', () => {
  it('reads each scheme, its label and its own theme colours out of a theme.json', async () => {
    const { dir } = await themeDir('harbour', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Harbour',
        kind: 'site',
        themeColor: { light: '#ffffff', dark: '#000000' },
        schemes: [
          { name: 'day', label: 'Day', themeColor: { light: '#eeeeee', dark: '#111111' } },
          { name: 'dusk', label: 'Dusk', themeColor: { dark: '#222222' } },
          { name: 'plain' },
        ],
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.schemes, [
      { name: 'day', label: 'Day', themeColor: { light: '#eeeeee', dark: '#111111' } },
      { name: 'dusk', label: 'Dusk', themeColor: { light: '#ffffff', dark: '#222222' } },
      { name: 'plain', label: 'plain', themeColor: { light: '#ffffff', dark: '#000000' } },
    ]);
  });

  it('drops a scheme it cannot use, a repeated name and a colour a browser would not take', async () => {
    const { dir } = await themeDir('rough', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Rough',
        kind: 'site',
        schemes: [
          'paper',
          { label: 'No name' },
          { name: 'Two Words', label: 'Not a name an attribute can carry' },
          { name: 'night', label: 'Night', themeColor: { light: 'red"><script>' } },
          { name: 'night', label: 'Night again' },
        ],
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.schemes, [{ name: 'night', label: 'Night', themeColor: {} }]);
  });

  it('loads a theme with no schemes as before, declaring none', async () => {
    const { dir } = await themeDir('bare', {
      [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Bare', kind: 'site', schemes: 'paper' }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.schemes, []);
    assert.deepEqual(read.theme.colors, { themeColor: {} });
  });

  it('is what the packaged theme declares: Paper first, then five more', () => {
    const read = readTheme(PACKAGED_THEME_DIR);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(
      read.theme.schemes.map((scheme) => scheme.name),
      ['paper', 'slate', 'forest', 'plum', 'ocean', 'ink'],
    );
    assert.deepEqual(read.theme.schemes[0], {
      name: 'paper',
      label: 'Paper',
      themeColor: { light: '#fffff8', dark: '#171412' },
    });
  });

  it('gives a chosen theme the packaged schemes while it keeps the packaged stylesheet', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'geekity-themes-schemes-'));
    temporaryDirs.push(parent);
    const manifest = JSON.stringify({ name: 'Laid over', kind: 'site' });
    await mkdir(path.join(parent, 'over'));
    await writeFile(path.join(parent, 'over', THEME_MANIFEST_FILE), manifest);
    await mkdir(path.join(parent, 'own', 'static'), { recursive: true });
    await writeFile(path.join(parent, 'own', THEME_MANIFEST_FILE), manifest);
    await writeFile(path.join(parent, 'own', 'static', 'style.css'), 'body { color: red; }');

    const packaged = readTheme(PACKAGED_THEME_DIR);
    assert.ok(packaged.ok);

    assert.deepEqual(chooseTheme({ themesDir: parent, name: '' }).schemes, packaged.theme.schemes);
    assert.deepEqual(
      chooseTheme({ themesDir: parent, name: 'over' }).schemes,
      packaged.theme.schemes,
    );
    assert.deepEqual(chooseTheme({ themesDir: parent, name: 'own' }).schemes, []);
  });

  it('names the scheme a page uses: the one asked for, or the first when it is not declared', () => {
    const { schemes } = chooseTheme({ themesDir: tmpdir(), name: '' });

    assert.equal(themeScheme(schemes, 'ocean')?.name, 'ocean');
    assert.equal(themeScheme(schemes, '')?.name, 'paper');
    assert.equal(themeScheme(schemes, 'gone')?.name, 'paper');
    assert.equal(themeScheme([], 'ocean'), undefined);
  });
});

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";

describe('the font roles a theme declares (TASK-490 AC #1)', () => {
  it('reads each role, its label, its custom property and its fallback out of a theme.json', async () => {
    const { dir } = await themeDir('lettered', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Lettered',
        kind: 'site',
        fonts: {
          heading: { label: 'Headings', fallback: 'Georgia, serif', style: 'italic' },
          body: {
            label: 'Body text',
            fallback: SERIF,
            families: {
              'Own Face': { stylesheet: 'faces/own-face.css', style: 'loud', strength: 'stronger' },
              'Bad"Name': { stylesheet: 'faces/bad.css' },
              'Up And Out': { stylesheet: '../secret.css' },
              Elsewhere: { stylesheet: 'https://example.com/font.css' },
              'Not A Path': 'faces/plain.css',
            },
          },
          caption: { fallback: '"Gill Sans", sans-serif' },
        },
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.fonts, [
      {
        role: 'heading',
        label: 'Headings',
        property: '--font-heading',
        fallback: 'Georgia, serif',
        style: 'italic',
        families: new Map(),
      },
      {
        role: 'body',
        label: 'Body text',
        property: '--font-body',
        fallback: SERIF,
        families: new Map([
          ['Own Face', { stylesheet: 'faces/own-face.css', strength: 'stronger' }],
        ]),
      },
      {
        role: 'caption',
        label: 'caption',
        property: '--font-caption',
        fallback: '"Gill Sans", sans-serif',
        families: new Map(),
      },
    ]);
  });

  it('drops a role it cannot use: a bad name, no fallback, or one that is not a font list', async () => {
    const { dir } = await themeDir('rough-fonts', {
      [THEME_MANIFEST_FILE]: JSON.stringify({
        name: 'Rough',
        kind: 'site',
        fonts: {
          'Two Words': { label: 'Not a property name', fallback: 'serif' },
          plain: 'serif',
          bare: { label: 'No fallback' },
          empty: { fallback: '  ' },
          escape: { fallback: 'serif; } body { display: none' },
          tag: { fallback: 'serif</style><script>' },
          open: { fallback: '"Unclosed, serif' },
          body: { label: 'Body', fallback: ' Georgia ,serif ' },
        },
      }),
    });

    const read = readTheme(dir);

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.fonts, [
      {
        role: 'body',
        label: 'Body',
        property: '--font-body',
        fallback: 'Georgia ,serif',
        families: new Map(),
      },
    ]);
  });

  it('loads a theme with no fonts as before, declaring none', async () => {
    for (const fonts of [undefined, 'serif', ['heading']]) {
      const { dir } = await themeDir('bare', {
        [THEME_MANIFEST_FILE]: JSON.stringify({ name: 'Bare', kind: 'site', fonts }),
      });

      const read = readTheme(dir);

      assert.ok(read.ok, read.ok ? '' : read.reason);
      assert.deepEqual(read.theme.fonts, []);
    }
  });

  it('is what the packaged theme declares: heading and body on the serif stack, labels on the sans one, all shipping ET Book', () => {
    const read = readTheme(PACKAGED_THEME_DIR);
    const stylesheet = 'et-book/et-book.css';

    assert.ok(read.ok, read.ok ? '' : read.reason);
    assert.deepEqual(read.theme.fonts, [
      {
        role: 'heading',
        label: 'Headings',
        property: '--font-heading',
        fallback: SERIF,
        style: 'bold',
        families: new Map([['ET Book', { stylesheet, style: 'mixed' }]]),
      },
      {
        role: 'body',
        label: 'Body text',
        property: '--font-body',
        fallback: SERIF,
        strength: 'lighter',
        families: new Map([['ET Book', { stylesheet, strength: 'stronger' }]]),
      },
      {
        role: 'label',
        label: 'Menus and labels',
        property: '--font-label',
        fallback: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        style: 'regular',
        families: new Map([['ET Book', { stylesheet }]]),
      },
    ]);
  });

  it('gives a chosen theme the packaged roles while it keeps the packaged stylesheet', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'geekity-themes-fonts-'));
    temporaryDirs.push(parent);
    const manifest = JSON.stringify({ name: 'Laid over', kind: 'site' });
    await mkdir(path.join(parent, 'over'));
    await writeFile(path.join(parent, 'over', THEME_MANIFEST_FILE), manifest);
    await mkdir(path.join(parent, 'own', 'static'), { recursive: true });
    await writeFile(path.join(parent, 'own', THEME_MANIFEST_FILE), manifest);
    await writeFile(path.join(parent, 'own', 'static', 'style.css'), 'body { color: red; }');
    await mkdir(path.join(parent, 'mono'));
    await writeFile(
      path.join(parent, 'mono', THEME_MANIFEST_FILE),
      JSON.stringify({ name: 'Mono', kind: 'site', fonts: { body: { fallback: 'monospace' } } }),
    );

    const packaged = readTheme(PACKAGED_THEME_DIR);
    assert.ok(packaged.ok);

    assert.deepEqual(chooseTheme({ themesDir: parent, name: '' }).fonts, packaged.theme.fonts);
    assert.deepEqual(chooseTheme({ themesDir: parent, name: 'over' }).fonts, packaged.theme.fonts);
    assert.deepEqual(chooseTheme({ themesDir: parent, name: 'own' }).fonts, []);
    assert.deepEqual(chooseTheme({ themesDir: parent, name: 'mono' }).fonts, [
      {
        role: 'body',
        label: 'body',
        property: '--font-body',
        fallback: 'monospace',
        families: new Map(),
      },
    ]);
  });
});

describe('the site theme search path', () => {
  it('is the site theme first and the packaged theme second', () => {
    assert.deepEqual(themeSearchPath('/srv/site/theme'), ['/srv/site/theme', PACKAGED_THEME_DIR]);
  });

  it('never carries the admin directory, which is not overridable', () => {
    const dirs = themeSearchPath('/srv/site/theme').map((dir) => path.resolve(dir));

    assert.ok(
      !dirs.includes(path.resolve(PACKAGED_ADMIN_DIR)),
      'the admin templates stay out of the theme search path',
    );
  });

  it('points at the packaged theme that actually ships the layouts', () => {
    assert.ok(
      findThemeFile(themeSearchPath('/no/such/theme'), 'layouts/post.njk') !== undefined,
      'the packaged post layout is found',
    );
  });

  it('is the packaged theme alone when the site has chosen none', () => {
    assert.deepEqual(themeSearchPath(), [PACKAGED_THEME_DIR]);
  });
});

describe('choosing one theme out of a themes directory', () => {
  /** A themes directory holding one theme per entry, each with a manifest. */
  async function themesDir(themes: Record<string, Record<string, string>>): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'geekity-themes-dir-'));
    temporaryDirs.push(dir);

    for (const [name, files] of Object.entries(themes)) {
      for (const [relative, contents] of Object.entries({
        [THEME_MANIFEST_FILE]: JSON.stringify({ name, kind: 'site' }),
        ...files,
      })) {
        const file = path.join(dir, name, ...relative.split('/'));
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, contents, 'utf8');
      }
    }

    return dir;
  }

  it('is the packaged theme alone when the site names none', async () => {
    const dir = await themesDir({ midnight: {}, daylight: {} });

    const chosen = chooseTheme({ themesDir: dir, name: '' });

    assert.equal(chosen.theme, undefined);
    assert.equal(chosen.problem, undefined);
    assert.deepEqual(chosen.dirs, [PACKAGED_THEME_DIR]);
  });

  it('puts the named theme in front of the packaged one, and no other', async () => {
    const dir = await themesDir({ midnight: {}, daylight: {} });

    const chosen = chooseTheme({ themesDir: dir, name: 'midnight' });

    assert.equal(chosen.theme?.id, 'midnight');
    assert.deepEqual(chosen.dirs, [path.join(dir, 'midnight'), PACKAGED_THEME_DIR]);
  });

  it('falls back to the packaged theme, with a reason, when the theme is gone', async () => {
    const dir = await themesDir({ midnight: {} });

    const chosen = chooseTheme({ themesDir: dir, name: 'daylight' });

    assert.equal(chosen.theme, undefined);
    assert.deepEqual(chosen.dirs, [PACKAGED_THEME_DIR]);
    assert.match(chosen.problem ?? '', /daylight/);
  });

  it('falls back, with a reason, when the directory is not a theme', async () => {
    const dir = await themesDir({ midnight: {} });
    await rm(path.join(dir, 'midnight', THEME_MANIFEST_FILE));

    const chosen = chooseTheme({ themesDir: dir, name: 'midnight' });

    assert.equal(chosen.theme, undefined);
    assert.match(chosen.problem ?? '', /theme\.json/);
  });

  it('refuses a name that is a path rather than a directory in the themes directory', async () => {
    const dir = await themesDir({ midnight: {} });

    for (const name of ['../midnight', 'a/b', '.', '..', '/etc']) {
      const chosen = chooseTheme({ themesDir: dir, name });

      assert.deepEqual(chosen.dirs, [PACKAGED_THEME_DIR], `${name} chose a directory`);
      assert.ok(chosen.problem !== undefined, `${name} was taken as a theme name`);
    }
  });
});

describe('listing what is in a themes directory', () => {
  /** A themes directory holding whatever a test writes into it. */
  async function themesDir(files: Record<string, string> = {}): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'geekity-themes-list-'));
    temporaryDirs.push(dir);

    for (const [relative, contents] of Object.entries(files)) {
      const file = path.join(dir, ...relative.split('/'));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, contents, 'utf8');
    }

    return dir;
  }

  /** One theme's manifest, as a file for {@link themesDir}. */
  function manifest(id: string, name: string, description?: string): Record<string, string> {
    return {
      [`${id}/${THEME_MANIFEST_FILE}`]: JSON.stringify({
        name,
        kind: 'site',
        ...(description === undefined ? {} : { description }),
      }),
    };
  }

  it('is empty for a site that has never written a theme', () => {
    const listed = listSiteThemes(path.join(tmpdir(), 'geekity-themes-that-are-not-there'));

    assert.deepEqual(listed.themes, []);
    assert.deepEqual(listed.unreadable, []);
  });

  it('reads every theme in it, by directory name, in order', async () => {
    const dir = await themesDir({
      ...manifest('midnight', 'Midnight', 'Dark and quiet.'),
      ...manifest('daylight', 'Daylight'),
    });

    const listed = listSiteThemes(dir);

    assert.deepEqual(
      listed.themes.map((theme) => [theme.id, theme.name, theme.description]),
      [
        ['daylight', 'Daylight', undefined],
        ['midnight', 'Midnight', 'Dark and quiet.'],
      ],
    );
    assert.equal(listed.themes[1]?.dir, path.join(dir, 'midnight'), 'and where each one is');
  });

  it('says why a folder that is not a theme is not one, rather than dropping it', async () => {
    const dir = await themesDir({
      ...manifest('midnight', 'Midnight'),
      [`halfway/${THEME_MANIFEST_FILE}`]: '{ "name": ',
      'bare/layouts/post.njk': 'a layout and no manifest',
    });

    const listed = listSiteThemes(dir);

    assert.deepEqual(
      listed.themes.map((theme) => theme.id),
      ['midnight'],
    );
    assert.deepEqual(
      listed.unreadable.map((entry) => entry.id),
      ['bare', 'halfway'],
    );
    assert.match(listed.unreadable[0]?.reason ?? '', /theme\.json/);
    assert.match(listed.unreadable[1]?.reason ?? '', /JSON/);
  });

  it('does not take a file, or the operating system’s litter, for a theme', async () => {
    const dir = await themesDir({
      ...manifest('midnight', 'Midnight'),
      '.DS_Store': 'binary nonsense',
      'README.md': 'themes go in here',
      '.git/HEAD': 'ref: refs/heads/main',
    });

    const listed = listSiteThemes(dir);

    assert.deepEqual(
      listed.themes.map((theme) => theme.id),
      ['midnight'],
    );
    assert.deepEqual(listed.unreadable, [], 'and none of it is reported as a broken theme');
  });
});

describe('the theme a site is rendering through', () => {
  /** A themes directory with one theme in it, and the warnings it logs. */
  async function source(name: string): Promise<{
    dir: string;
    warnings: string[];
    chosen: { name: string };
    themes: ThemeSource;
  }> {
    const dir = await mkdtemp(path.join(tmpdir(), 'geekity-themes-dir-'));
    temporaryDirs.push(dir);
    await mkdir(path.join(dir, name), { recursive: true });
    await writeFile(
      path.join(dir, name, THEME_MANIFEST_FILE),
      JSON.stringify({ name, kind: 'site' }),
      'utf8',
    );

    const warnings: string[] = [];
    const chosen = { name: '' };
    const themes = createThemeSource({
      themesDir: dir,
      chosen: () => chosen.name,
      logger: { warn: (message: string) => warnings.push(message) },
    });

    return { dir, warnings, chosen, themes };
  }

  it('follows the choice as it changes, without being told', async () => {
    const { dir, chosen, themes } = await source('midnight');

    assert.deepEqual(themes.current().dirs, [PACKAGED_THEME_DIR]);
    chosen.name = 'midnight';
    assert.deepEqual(themes.current().dirs, [path.join(dir, 'midnight'), PACKAGED_THEME_DIR]);
    chosen.name = '';
    assert.deepEqual(themes.current().dirs, [PACKAGED_THEME_DIR]);
  });

  it('notices a theme that has gone missing and falls back to the packaged one', async () => {
    const { dir, chosen, themes, warnings } = await source('midnight');
    chosen.name = 'midnight';
    assert.equal(themes.current().theme?.id, 'midnight');

    await rm(path.join(dir, 'midnight'), { recursive: true, force: true });

    assert.equal(themes.current().theme, undefined);
    assert.deepEqual(themes.current().dirs, [PACKAGED_THEME_DIR]);
    assert.equal(warnings.length, 1, 'one warning, however many renders follow');
    assert.match(warnings[0] ?? '', /midnight/);
  });

  it('warns once per change rather than once per render', async () => {
    const { chosen, themes, warnings } = await source('midnight');
    chosen.name = 'daylight';

    for (let i = 0; i < 5; i += 1) themes.current();
    assert.equal(warnings.length, 1);

    chosen.name = 'twilight';
    themes.current();
    assert.equal(warnings.length, 2, 'a different bad choice is worth saying');

    chosen.name = 'midnight';
    themes.current();
    assert.equal(warnings.length, 2, 'a choice that works is not');
  });
});

describe('finding one file across the search path', () => {
  it('prefers the file the site theme ships', async () => {
    const { dir } = await themeDir('site', { 'layouts/post.njk': 'mine' });

    const found = findThemeFile(themeSearchPath(dir), 'layouts/post.njk');

    assert.equal(found, path.join(dir, 'layouts', 'post.njk'));
  });

  it('falls through to the packaged theme, one file at a time', async () => {
    const { dir } = await themeDir('site', { 'layouts/post.njk': 'mine' });

    const found = findThemeFile(themeSearchPath(dir), 'layouts/page.njk');

    assert.equal(found, path.join(PACKAGED_THEME_DIR, 'layouts', 'page.njk'));
  });

  it('is undefined when no theme on the path has it', () => {
    assert.equal(findThemeFile(themeSearchPath('/no/such/theme'), 'layouts/nope.njk'), undefined);
  });

  it('will not walk out of a theme directory', async () => {
    const { parent, dir } = await themeDir('site', {});
    await writeFile(path.join(parent, 'secret.txt'), 'not a template', 'utf8');

    assert.equal(findThemeFile([dir], '../secret.txt'), undefined);
  });
});

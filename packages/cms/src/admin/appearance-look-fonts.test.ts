import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';

import { BODY, BOLD, FAMILY, googleLookup, stubGoogle } from '../fonts/__testing__/google.ts';
import type { StubbedGoogle } from '../fonts/__testing__/google.ts';
import { css2Url } from '../fonts/index.ts';
import type { Cms } from '../index.ts';
import { csrfField, sandbox, signedIn } from './__testing__/harness.ts';
import type { Browser } from './__testing__/harness.ts';
import { LOOK_FONTS_PATH, LOOK_PATH } from './look.ts';

const box = sandbox();
let google: StubbedGoogle;

before(() => {
  google = stubGoogle();
});
after(async () => {
  google.restore();
  await box.cleanup();
});
afterEach(() => {
  google.reset();
});

const POST = [
  '---',
  'title: Hello',
  "date: '2026-09-02T09:00:00Z'",
  'permalink: /2026/09/hello/',
  '---',
  '',
  'Body.',
  '',
].join('\n');

const BODY_CURATED = [
  'Atkinson Hyperlegible',
  'Source Serif 4',
  'Literata',
  'Merriweather',
  'Lora',
  'Source Sans 3',
  'IBM Plex Serif',
  'IBM Plex Sans',
];

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
}

async function site(
  options: { settings?: Record<string, unknown>; themes?: Record<string, string> } = {},
): Promise<{ cms: Cms; agent: Browser; siteJson: string }> {
  const contentDir = await box.dir('geekity-look-fonts-content-');
  const themesDir = await box.dir('geekity-look-fonts-themes-');
  if (options.themes !== undefined) await writeTree(path.join(themesDir, 'mine'), options.themes);
  await writeTree(contentDir, {
    'posts/2026-09-02-hello.md': POST,
    '_data/site.json': JSON.stringify({
      title: 'A Site',
      ...(options.themes === undefined ? {} : { theme: 'mine' }),
      ...options.settings,
    }),
  });
  const cms = await box.open({
    contentDir,
    dataDir: await box.dir('geekity-look-fonts-data-'),
    themesDir,
    hostLookup: googleLookup,
  });
  return {
    cms,
    agent: await signedIn(cms),
    siteJson: path.join(contentDir, '_data', 'site.json'),
  };
}

async function screen(agent: Browser): Promise<Response> {
  const response = await agent.get(LOOK_PATH);
  assert.equal(response.status, 200);
  return response;
}

async function save(agent: Browser, fields: Record<string, string>): Promise<Response> {
  const token = csrfField(await (await screen(agent)).text());
  assert.ok(token !== undefined);
  return agent.post(LOOK_FONTS_PATH, { csrf_token: token, ...fields });
}

async function written(siteJson: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(siteJson, 'utf8')) as Record<string, unknown>;
}

function roleFieldset(html: string, role: string): string {
  const found = new RegExp(`<fieldset\\b[^>]*data-font-role="${role}"[\\s\\S]*?</fieldset>`).exec(
    html,
  )?.[0];
  assert.ok(found !== undefined, `a fieldset for ${role}`);
  return found;
}

function openRole(html: string): string | undefined {
  return /data-font-tab="([^"]*)" checked/.exec(html)?.[1];
}

function options(fieldset: string): string[] {
  const fonts = fieldset.split('</select>')[0] ?? '';
  return [...fonts.matchAll(/<option value="([^"]*)"/g)].map(([, value]) => value ?? '');
}

describe('the Typeface section of the Look screen (AC #2)', () => {
  it('offers the curated body list, the theme default and Custom', async () => {
    const { agent } = await site();
    const body = roleFieldset(await (await screen(agent)).text(), 'body');

    assert.deepEqual(options(body), ['', 'ET Book', ...BODY_CURATED, 'custom']);
    assert.match(body, /<legend\b[^>]*>Body text<\/legend>/);
    assert.match(body, /<label\b[^>]*for="font-body"/);
    assert.match(body, /<label\b[^>]*for="font-body-custom"/);
    assert.match(body, /name="body_font_custom"/);
  });

  it('offers the heading list with Fraunces and Playfair Display added', async () => {
    const { agent } = await site();
    const heading = roleFieldset(await (await screen(agent)).text(), 'heading');
    assert.deepEqual(options(heading), [
      '',
      'ET Book',
      ...BODY_CURATED,
      'Fraunces',
      'Playfair Display',
      'custom',
    ]);
  });

  it('lists every role with its choice, and opens on the first', async () => {
    const { agent } = await site({ settings: { headingFont: 'Bitter', labelFont: 'Lora' } });
    const html = await (await screen(agent)).text();

    assert.deepEqual(
      [...html.matchAll(/data-font-current="([^"]*)"[^>]*>([^<]*)</g)].map(([, role, family]) => [
        role,
        family,
      ]),
      [
        ['heading', 'Bitter, bold'],
        ['body', 'Iowan Old Style'],
        ['label', 'Lora, regular'],
      ],
    );
    assert.equal(openRole(html), 'heading');
  });

  it('selects the saved curated family, or Custom with the family typed in', async () => {
    const { agent } = await site({ settings: { bodyFont: 'Lora', headingFont: 'Bitter' } });
    const html = await (await screen(agent)).text();
    assert.match(roleFieldset(html, 'body'), /<option value="Lora"[^>]* selected>/);
    const heading = roleFieldset(html, 'heading');
    assert.match(heading, /<option value="custom"[^>]* selected>/);
    assert.match(heading, /name="heading_font_custom"[^>]*value="Bitter"/);
  });

  it('shows no font control for a theme that declares no font roles', async () => {
    const { agent } = await site({
      themes: {
        'theme.json': JSON.stringify({ name: 'Mine', kind: 'site' }),
        'static/style.css': 'body { font-family: serif; }',
      },
    });
    const html = await (await screen(agent)).text();
    assert.doesNotMatch(html, /data-font-role=/);
    assert.match(html, /This theme declares no fonts to choose/);
  });

  it('sets a sample line in the saved font from the hosted files, with no Google host in the CSP (AC #6)', async () => {
    const { cms, agent } = await site({ settings: { bodyFont: FAMILY } });
    google.serveFamily(BODY);
    const fetched = await cms.fonts.ensure(FAMILY, BODY);
    assert.ok(fetched.ok);

    const response = await screen(agent);
    const policy = response.headers.get('content-security-policy') ?? '';
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    assert.ok(nonce !== undefined);
    assert.doesNotMatch(policy, /googleapis|gstatic/);

    const html = await response.text();
    assert.ok(html.includes(`<link rel="stylesheet" href="${fetched.stylesheet.href}"`));
    const style = [
      ...html.matchAll(new RegExp(`<style nonce="${nonce}">([\\s\\S]*?)</style>`, 'g')),
    ]
      .map(([, css]) => css ?? '')
      .find((css) => css.includes('data-font-sample'));
    assert.ok(style !== undefined, 'a style block the nonce lets apply');
    assert.match(
      style,
      /\[data-font-sample="body"\]\s*\{\s*font-family: "Atkinson Hyperlegible", /,
    );
    assert.match(roleFieldset(html, 'body'), /data-font-sample="body"/);
  });
});

describe('saving the fonts (AC #3)', () => {
  it('downloads each family first, writes Google’s name, and the public site links it', async () => {
    const { cms, agent, siteJson } = await site();
    google.serveFamily(BODY);
    google.serveFamily([BOLD], 'Fraunces');

    const response = await save(agent, {
      body_font: FAMILY,
      body_font_custom: '',
      heading_font: 'Fraunces',
      heading_font_custom: '',
    });

    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), LOOK_PATH);
    const file = await written(siteJson);
    assert.equal(file['bodyFont'], FAMILY);
    assert.equal(file['headingFont'], 'Fraunces');
    assert.ok(google.requested.some(({ url }) => url === css2Url('Fraunces', [BOLD])));

    const page = await (await cms.app.request('/2026/09/hello/')).text();
    assert.match(page, /--font-heading: "Fraunces", /);
    assert.match(page, /--font-body: "Atkinson Hyperlegible", /);
  });

  it('saves on a site whose colour scheme the theme no longer has', async () => {
    const { agent, siteJson } = await site({ settings: { colorScheme: 'tufte' } });

    const response = await save(agent, { body_font: 'ET Book' });

    assert.equal(response.status, 303);
    assert.equal((await written(siteJson))['bodyFont'], 'ET Book');
  });

  it('saves a typeface the theme ships without asking Google, and samples it from the theme', async () => {
    const { agent, siteJson } = await site();

    const response = await save(agent, { body_font: 'ET Book', heading_font: 'ET Book' });

    assert.equal(response.status, 303);
    const file = await written(siteJson);
    assert.equal(file['bodyFont'], 'ET Book');
    assert.equal(file['headingFont'], 'ET Book');
    assert.equal(google.requested.length, 0);
    const html = await (await screen(agent)).text();
    assert.match(roleFieldset(html, 'body'), /<option value="ET Book"[^>]* selected>/);
    assert.match(html, /<link rel="stylesheet" href="\/theme\/et-book\/et-book\.css\?v=/);
    assert.match(html, /\[data-font-sample="body"\] \{ font-family: "ET Book", /);
  });

  it('saves a custom family typed in when Custom is chosen', async () => {
    const { agent, siteJson } = await site();
    google.serveFamily(BODY, 'Lexend Deca');

    const response = await save(agent, {
      body_font: 'custom',
      body_font_custom: '  Lexend Deca ',
      heading_font: '',
    });

    assert.equal(response.status, 303);
    assert.equal((await written(siteJson))['bodyFont'], 'Lexend Deca');
  });

  it('saves the menu and label font, and comes back to the row that was open', async () => {
    const { agent, siteJson } = await site();

    const response = await save(agent, { label_font: 'ET Book', typeface_role: 'label' });

    assert.equal(response.status, 303);
    assert.equal((await written(siteJson))['labelFont'], 'ET Book');
    const back = await agent.get(response.headers.get('location') ?? '');
    assert.equal(openRole(await back.text()), 'label');
  });

  it('ticks the theme’s default and shows the theme’s own font, style and strength', async () => {
    const { agent } = await site();
    const html = await (await screen(agent)).text();

    for (const id of ['font-heading', 'font-body', 'font-label', 'text-strength']) {
      assert.match(html, new RegExp(`<input id="${id}-default"[^>]* checked`), id);
    }
    const heading = roleFieldset(html, 'heading');
    assert.match(heading, /<option value=""[^>]* selected>Iowan Old Style</);
    assert.match(heading, /<option value="bold" selected>/);
    const label = roleFieldset(html, 'label');
    assert.match(label, /<option value=""[^>]* selected>System font</);
    assert.match(label, /<option value="regular" selected>/);
    assert.match(html, /<option value="lighter" selected>/);
  });

  it('says what else the label font sets', async () => {
    const { agent } = await site();
    assert.match(await (await screen(agent)).text(), /Also captions, footnotes, tables, buttons/);
  });

  it('offers the plain style first, and a locked Style field where there is no choice', async () => {
    const { agent } = await site();
    const html = await (await screen(agent)).text();
    const styles = (role: string) =>
      [
        ...roleFieldset(html, role)
          .split(`id="font-${role}-style`)[1]!
          .split('</select>')[0]!
          .matchAll(/<option[^>]*>([^<]*)</g),
      ].map(([, label]) => label);

    const plain = ['Regular', 'Italic', 'Bold', 'Bold italic'];
    assert.deepEqual(styles('heading'), plain);
    assert.deepEqual(styles('label'), plain);
    assert.deepEqual(styles('body'), ['Regular']);
    assert.match(roleFieldset(html, 'body'), /<select id="font-body-style-fixed"[^>]* disabled/);
  });

  it('keeps the theme’s style and strength under another typeface', async () => {
    const { agent } = await site({ settings: { headingFont: 'ET Book', bodyFont: 'ET Book' } });
    const html = await (await screen(agent)).text();

    assert.doesNotMatch(html, /<input id="font-heading-default"[^>]* checked/);
    assert.match(roleFieldset(html, 'heading'), /<option value="bold" selected>/);
    assert.match(html, /<option value="lighter" selected>/);
  });

  it('drops the choices under a ticked default', async () => {
    const { agent, siteJson } = await site({
      settings: { headingFont: 'ET Book', headingStyle: 'italic', textStrength: 'stronger' },
    });

    const response = await save(agent, {
      heading_font_default: '1',
      heading_font: 'Fraunces',
      heading_style: 'regular',
      text_strength_default: '1',
      text_strength: 'stronger',
    });

    assert.equal(response.status, 303);
    const file = await written(siteJson);
    assert.equal(file['headingFont'], undefined);
    assert.equal(file['headingStyle'], 'default');
    assert.equal(file['textStrength'], 'default');
    assert.equal(google.requested.length, 0);
  });

  it('refuses Custom with no family typed in', async () => {
    const { agent } = await site();
    const response = await save(agent, { body_font: 'custom', body_font_custom: ' ' });
    assert.equal(response.status, 400);
    assert.match(roleFieldset(await response.text(), 'body'), /Type the name of a Google Fonts/);
  });

  it('loads the script that locks the fields and follows unsaved choices', async () => {
    const { agent } = await site();
    const html = await (await screen(agent)).text();
    assert.match(html, /<script defer src="\/admin\/_static\/look\.js\?v=[^"]+"><\/script>/);
  });

  it('leaves alone the style and strength a theme does not offer', async () => {
    const fonts = {
      heading: { fallback: 'Georgia, serif', strength: 'lighter' },
      label: { fallback: 'system-ui', style: 'loud' },
    };
    const { agent, siteJson } = await site({
      settings: { headingSpacing: 'normal', labelStyle: 'italic', textStrength: 'stronger' },
      themes: { 'theme.json': JSON.stringify({ name: 'Mine', kind: 'site', fonts }) },
    });
    const html = await (await screen(agent)).text();
    assert.doesNotMatch(html, /id="font-label-style"|id="text-strength"/);

    assert.equal((await save(agent, {})).status, 303);
    const file = await written(siteJson);
    assert.equal(file['headingSpacing'], 'normal');
    assert.equal(file['labelStyle'], 'italic');
    assert.equal(file['textStrength'], 'stronger');
  });

  it('ticks the default box of a font whose theme declares no style or spacing', async () => {
    const { agent } = await site({
      settings: { headingStyle: 'italic', headingSpacing: 'normal' },
      themes: {
        'theme.json': JSON.stringify({
          name: 'Mine',
          kind: 'site',
          fonts: { heading: { fallback: 'Georgia, serif' } },
        }),
      },
    });
    const heading = roleFieldset(await (await screen(agent)).text(), 'heading');
    assert.match(heading, /<input[^>]*name="heading_font_default"[^>]* checked/);
  });

  it('saves the other settings when a variable overrides one', async () => {
    process.env['GEEKITY_SITE__HEADING_FONT'] = 'ET Book';
    try {
      const { agent, siteJson } = await site();
      const response = await save(agent, { heading_font: 'ET Book', text_strength: 'stronger' });
      assert.equal(response.status, 303);
      assert.equal((await written(siteJson))['textStrength'], 'stronger');
    } finally {
      delete process.env['GEEKITY_SITE__HEADING_FONT'];
    }
  });

  it('keeps the open row when only the text strength is refused', async () => {
    process.env['GEEKITY_SITE__TEXT_STRENGTH'] = 'lighter';
    try {
      const { agent } = await site();
      const response = await save(agent, { text_strength: 'stronger', typeface_role: 'label' });
      assert.equal(response.status, 400);
      assert.match(await response.text(), /<input[^>]*value="label" data-font-tab="label" checked/);
    } finally {
      delete process.env['GEEKITY_SITE__TEXT_STRENGTH'];
    }
  });

  it('names the text strength when a variable overrides it', async () => {
    process.env['GEEKITY_SITE__TEXT_STRENGTH'] = 'lighter';
    try {
      const { agent } = await site();
      const response = await save(agent, { text_strength: 'stronger' });
      assert.equal(response.status, 400);
      const html = await response.text();
      assert.match(html, /href="#text-strength"/);
      assert.match(html, /<select id="text-strength"[^>]* aria-invalid="true"/);
    } finally {
      delete process.env['GEEKITY_SITE__TEXT_STRENGTH'];
    }
  });

  it('saves a style for headings and for labels, and the text strength', async () => {
    const { agent, siteJson } = await site();

    const response = await save(agent, {
      heading_style: 'italic',
      label_style: 'bold',
      text_strength: 'stronger',
    });

    assert.equal(response.status, 303);
    const file = await written(siteJson);
    assert.equal(file['headingStyle'], 'italic');
    assert.equal(file['labelStyle'], 'bold');
    assert.equal(file['textStrength'], 'stronger');
    const html = await (await screen(agent)).text();
    assert.match(roleFieldset(html, 'heading'), /<option value="italic"[^>]* selected>/);
    assert.match(roleFieldset(html, 'label'), /<option value="bold"[^>]* selected>/);
    assert.match(html, /<option value="stronger"[^>]* selected>/);
  });

  it('saves a letter spacing for headings alone, and clears it with the default box', async () => {
    const { agent, siteJson } = await site();
    const before = await (await screen(agent)).text();
    assert.match(roleFieldset(before, 'heading'), /<option value="tight"[^>]* selected>Tight/);
    assert.match(before, /name="heading_font_default"[^>]* checked/);
    const sample = /\[data-font-sample="heading"\] \{[^}]*letter-spacing: -0\.025em/;
    assert.match(before, sample);
    for (const role of ['body', 'label'] as const) {
      assert.match(
        roleFieldset(before, role),
        new RegExp(`<select id="font-${role}-spacing-fixed"[^>]* disabled`),
      );
    }

    assert.equal((await save(agent, { heading_spacing: 'normal' })).status, 303);
    const file = await written(siteJson);
    assert.equal(file['headingSpacing'], 'normal');
    assert.equal(file['headingStyle'], 'default');
    const after = await (await screen(agent)).text();
    assert.match(roleFieldset(after, 'heading'), /<option value="normal"[^>]* selected>Normal/);
    assert.doesNotMatch(after, /name="heading_font_default"[^>]* checked/);
    assert.doesNotMatch(after, sample);

    const reset = { heading_font_default: '1', heading_spacing: 'normal' };
    assert.equal((await save(agent, reset)).status, 303);
    assert.equal((await written(siteJson))['headingSpacing'], 'default');
  });

  it('saves only the font when the other fields still show the theme’s own values', async () => {
    const { agent, siteJson } = await site();
    const response = await save(agent, {
      heading_font: 'ET Book',
      heading_style: 'bold',
      heading_spacing: 'tight',
      label_style: 'regular',
      text_strength: 'lighter',
    });
    assert.equal(response.status, 303);
    const file = await written(siteJson);
    assert.equal(file['headingFont'], 'ET Book');
    for (const key of ['headingStyle', 'headingSpacing', 'labelStyle', 'textStrength']) {
      assert.ok([undefined, 'default'].includes(file[key] as string | undefined), key);
    }
  });

  it('says why a letter spacing that a variable overrides is refused', async () => {
    process.env['GEEKITY_SITE__HEADING_SPACING'] = 'tight';
    try {
      const { agent } = await site();
      const response = await save(agent, { heading_spacing: 'normal' });
      assert.equal(response.status, 400);
      const heading = roleFieldset(await response.text(), 'heading');
      assert.match(heading, /GEEKITY_SITE__HEADING_SPACING/);
      assert.match(heading, /<option value="normal"[^>]* selected>/);
    } finally {
      delete process.env['GEEKITY_SITE__HEADING_SPACING'];
    }
  });

  it('asks Google for the style the headings are drawn in', async () => {
    const { agent, siteJson } = await site();
    google.serveFamily([{ weight: 400, italic: false }], 'Upright Only');
    const upright = { heading_font: 'custom', heading_font_custom: 'Upright Only' };

    const refused = await save(agent, { ...upright, heading_style: 'italic' });
    assert.equal(refused.status, 400);
    const html = await refused.text();
    assert.match(roleFieldset(html, 'heading'), /Upright Only has no 400 italic/);
    assert.match(roleFieldset(html, 'heading'), /<option value="italic"[^>]* selected>/);

    const saved = await save(agent, { ...upright, heading_style: 'regular' });
    assert.equal(saved.status, 303);
    assert.equal((await written(siteJson))['headingFont'], 'Upright Only');
  });

  it('offers no style under a theme that draws none', async () => {
    const { agent } = await site({
      themes: {
        'theme.json': JSON.stringify({
          name: 'Mine',
          kind: 'site',
          fonts: { heading: { label: 'Titles', fallback: 'Georgia, serif' } },
        }),
      },
    });
    const heading = roleFieldset(await (await screen(agent)).text(), 'heading');
    assert.doesNotMatch(heading, /name="heading_style"/);
  });

  it('saves the theme default as no font', async () => {
    const { agent, siteJson } = await site({ settings: { bodyFont: 'Lora' } });
    const response = await save(agent, { body_font: '', heading_font: '' });
    assert.equal(response.status, 303);
    assert.equal((await written(siteJson))['bodyFont'], undefined);
    assert.equal(google.requested.length, 0);
  });

  it('refuses an unknown family beside its field and writes nothing', async () => {
    const { agent, siteJson } = await site();
    google.serveFamily([BOLD], 'Fraunces');
    const before = await readFile(siteJson, 'utf8');

    const response = await save(agent, {
      body_font: 'custom',
      body_font_custom: 'Nosuch Family',
      heading_font: 'Fraunces',
      typeface_role: 'heading',
    });

    assert.equal(response.status, 400);
    const html = await response.text();
    assert.match(roleFieldset(html, 'body'), /Google Fonts has no family called Nosuch Family/);
    assert.equal(openRole(html), 'body', 'the row with the problem is open');
    assert.match(html, /data-font-role="body" data-font-problem/);
    assert.doesNotMatch(roleFieldset(html, 'heading'), /Google Fonts has no family/);
    assert.match(roleFieldset(html, 'body'), /name="body_font_custom"[^>]*value="Nosuch Family"/);
    assert.equal(await readFile(siteJson, 'utf8'), before);
  });

  it('refuses a body family without italic, naming the missing style', async () => {
    const { agent, siteJson } = await site();
    google.serveFamily([{ weight: 400, italic: false }, BOLD], 'Upright Only');
    const before = await readFile(siteJson, 'utf8');

    const response = await save(agent, {
      body_font: 'custom',
      body_font_custom: 'Upright Only',
      heading_font: '',
    });

    assert.equal(response.status, 400);
    assert.match(roleFieldset(await response.text(), 'body'), /Upright Only has no 400 italic/);
    assert.equal(await readFile(siteJson, 'utf8'), before);
  });

  it('refuses when Google cannot be reached', async () => {
    const { agent, siteJson } = await site();
    google.web[css2Url('Fraunces', [BOLD])] = () => new Response('down', { status: 503 });
    const before = await readFile(siteJson, 'utf8');

    const response = await save(agent, { body_font: '', heading_font: 'Fraunces' });

    assert.equal(response.status, 400);
    assert.match(
      roleFieldset(await response.text(), 'heading'),
      /Fraunces could not be fetched from Google Fonts/,
    );
    assert.equal(await readFile(siteJson, 'utf8'), before);
  });

  it('refuses a name that cannot be a family without asking Google', async () => {
    const { agent } = await site();
    const response = await save(agent, {
      body_font: 'custom',
      body_font_custom: 'Lora"; color: red',
      heading_font: '',
    });
    assert.equal(response.status, 400);
    assert.match(roleFieldset(await response.text(), 'body'), /is not a Google Fonts family name/);
    assert.equal(google.requested.length, 0);
  });

  it('needs the session’s CSRF token', async () => {
    const { agent, siteJson } = await site();
    const before = await readFile(siteJson, 'utf8');
    const response = await agent.post(LOOK_FONTS_PATH, { body_font: 'Lora' });
    assert.equal(response.status, 403);
    assert.equal(await readFile(siteJson, 'utf8'), before);
  });
});

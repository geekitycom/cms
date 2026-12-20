/**
 * What the default theme's stylesheet promises readers the page itself cannot
 * show (TASK-145): that it survives a forced palette, that every control a
 * finger has to hit is at least 24 by 24, that headings and prose wrap well,
 * that it mirrors under `dir="rtl"`, and that the page does not shift sideways
 * when a scrollbar comes and goes.
 *
 * Read out of the compiled file rather than a browser, because the package has
 * none to test with. The file is Tailwind's output (TASK-187), so what is
 * checked is what a reader is served, preflight included. Each assertion names the rule a reader depends on, so a change
 * that drops one fails here rather than on a Windows High Contrast screen or an
 * Arabic site.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { before, describe, it } from 'node:test';

import { PACKAGED_THEME_DIR, readTheme } from '../theme/themes.ts';

interface Rule {
  media: string | undefined;
  selectors: string[];
  declarations: Map<string, string>;
}

/**
 * Every rule in a stylesheet, comments removed, each with the `@media` it sits
 * in. `@layer` and `@supports` blocks, which Tailwind wraps its output in, are
 * looked through: a rule inside one applies wherever the layer does, and a
 * `@layer` statement with no block is skipped.
 */
function parse(css: string): Rule[] {
  const rules: Rule[] = [];
  const source = css.replaceAll(/\/\*[\s\S]*?\*\//g, '');
  const walk = (text: string, media: string | undefined) => {
    let at = 0;
    while (at < text.length) {
      const open = text.indexOf('{', at);
      if (open === -1) return;
      const prelude = (text.slice(at, open).split(';').at(-1) ?? '').trim();
      let depth = 1;
      let close = open + 1;
      for (; depth > 0; close++) {
        if (text[close] === '{') depth++;
        if (text[close] === '}') depth--;
      }
      const body = text.slice(open + 1, close - 1);
      if (prelude.startsWith('@media')) {
        walk(body, prelude.slice('@media'.length).trim());
      } else if (prelude.startsWith('@layer') || prelude.startsWith('@supports')) {
        walk(body, media);
      } else {
        const declarations = new Map<string, string>();
        for (const declaration of body.split(';')) {
          const colon = declaration.indexOf(':');
          if (colon === -1) continue;
          declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
        }
        const selectors = prelude
          .split(',')
          .map((selector) => selector.replaceAll(/\s+/g, ' ').trim());
        rules.push({ media, selectors, declarations });
      }
      at = close;
    }
  };
  walk(source, undefined);
  return rules;
}

let rules: Rule[];

before(async () => {
  rules = parse(
    await readFile(
      fileURLToPath(new URL('../../themes/default/static/style.css', import.meta.url)),
      'utf8',
    ),
  );
});

/** What a selector is given outside any media query, merged in source order. */
function declared(selector: string, media?: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (rule.media !== media || !rule.selectors.includes(selector)) continue;
    for (const [property, value] of rule.declarations) merged.set(property, value);
  }
  return merged;
}

describe('the default theme stylesheet', () => {
  it('parses into rules, so the checks below are reading something', () => {
    assert.ok(rules.length > 100, `only ${rules.length} rules`);
    assert.equal(declared('.screen-reader-text').get('position'), 'absolute');
  });

  it('draws nothing on a physical side of the inline axis, so dir=rtl mirrors it', () => {
    const physical =
      /^(?:(?:margin|padding|scroll-margin|scroll-padding)-(?:left|right)|border-(?:left|right)(?:-.+)?|border-(?:top|bottom)-(?:left|right)-radius|left|right)$/;
    const shorthand = /^(?:margin|padding|border-width|border-style|border-color|inset)$/;
    const offenders: string[] = [];
    for (const rule of rules) {
      for (const [property, value] of rule.declarations) {
        const where = `${rule.selectors.join(', ')} { ${property}: ${value} }`;
        if (physical.test(property)) offenders.push(where);
        if (/^(?:float|clear|text-align)$/.test(property) && /^(?:left|right)$/.test(value)) {
          offenders.push(where);
        }
        const sides = value.split(/\s+(?![^(]*\))/);
        if (shorthand.test(property) && sides.length === 4 && sides[1] !== sides[3]) {
          offenders.push(where);
        }
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('keeps a scrollbar’s room whether or not the page scrolls', () => {
    assert.equal(declared('html').get('scrollbar-gutter'), 'stable');
  });

  it('breaks a long word rather than widening the page', () => {
    assert.equal(declared('body').get('overflow-wrap'), 'anywhere');
  });

  it('balances every heading and wraps body copy prettily', () => {
    for (const heading of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) {
      assert.equal(declared(heading).get('text-wrap'), 'balance', heading);
    }
    for (const prose of ['p', 'li']) {
      assert.equal(declared(prose).get('text-wrap'), 'pretty', prose);
    }
  });

  it('makes every control that stands alone at least 24 by 24', () => {
    const controls = [
      '.site-nav a',
      '.post-categories a',
      '.blog-post-nav a',
      '.pagination a',
      '.archive-jump a',
      '.comment-metadata a',
      '.reply a',
      '.comment-error a',
      '.contact-error a',
      '.search-form button',
      '.comment-respond .form-submit button',
      '.comment-respond .form-submit input[type="submit"]',
    ];
    for (const control of controls) {
      const own = declared(control);
      assert.equal(own.get('min-block-size'), '24px', `${control} min-block-size`);
      assert.equal(own.get('min-inline-size'), '24px', `${control} min-inline-size`);
    }
    const checkbox = declared('.comment-respond input[type="checkbox"]');
    assert.equal(checkbox.get('inline-size'), '24px');
    assert.equal(checkbox.get('block-size'), '24px');
  });

  it('under forced colours, borders what was drawn by a background alone', () => {
    const forced = '(forced-colors: active)';
    assert.ok(
      rules.some((rule) => rule.media === forced),
      'there is a forced-colors block',
    );
    // A system colour is a keyword, and the compiler prints it lower case.
    const border = (selector: string, property: string) =>
      declared(selector, forced).get(property)?.toLowerCase();
    for (const control of [
      '.search-form button',
      '.comment-respond .form-submit button',
      '.comment-respond .form-submit input[type="submit"]',
    ]) {
      assert.equal(border(control, 'border'), '1px solid buttontext', control);
    }
    assert.equal(border('hr', 'border-block-start'), '1px solid canvastext');
    assert.equal(border('pre', 'border'), '1px solid canvastext');
  });

  it('keeps the forced-colours rules for every colour scheme and mode (TASK-487 AC #5)', () => {
    const forced = rules.filter((rule) => rule.media === '(forced-colors: active)');
    assert.ok(forced.length > 0, 'there is a forced-colors block');
    assert.deepEqual(
      forced
        .flatMap((rule) => rule.selectors)
        .filter((selector) => /data-(?:scheme|mode)/.test(selector)),
      [],
      'a forced-colours rule is limited to one scheme or mode',
    );
    assert.deepEqual(
      rules
        .filter((rule) => rule.declarations.has('forced-color-adjust'))
        .flatMap((rule) => rule.selectors),
      [],
      'something opts out of the reader’s forced palette',
    );
  });

  describe('font roles (TASK-490)', () => {
    const stack = (value: string | undefined) =>
      value
        ?.replaceAll(/['"]/g, '')
        .split(',')
        .map((family) => family.trim())
        .join(', ');

    it('gives each role the packaged theme declares a property on :root holding its fallback', () => {
      const read = readTheme(PACKAGED_THEME_DIR);
      assert.ok(read.ok);
      assert.deepEqual(
        read.theme.fonts.map((font) => font.role),
        ['heading', 'body', 'label'],
      );
      const root = declared(':root');
      for (const font of read.theme.fonts) {
        assert.equal(stack(root.get(font.property)), stack(font.fallback), font.property);
      }
    });

    it('sets body text from --font-body and every heading and the site title from --font-heading', () => {
      assert.equal(declared('body').get('font-family'), 'var(--font-body)');
      for (const heading of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', '.header-link-home']) {
        assert.equal(declared(heading).get('font-family'), 'var(--font-heading)', heading);
      }
    });

    const drawing = (attribute: string, target: string) =>
      rules.filter(({ selectors }) => {
        const selector = selectors.join(',');
        return selector.includes(`[data-${attribute}]`) && selector.includes(target);
      });

    it('sets ET Book menus and labels as small capitals, and its articles closer', () => {
      for (const target of ['.kicker', '.section-title', '.interact-title', '.site-nav ul']) {
        assert.ok(
          drawing('font-label="ET Book"', target).some(({ declarations }) =>
            declarations.has('font-variant-caps'),
          ),
          target,
        );
      }
      for (const role of ['heading', 'body', 'label']) {
        const declared = rules.filter(({ selectors }) =>
          selectors.join(',').includes(`[data-font-${role}="ET Book"]`),
        );
        assert.ok(declared.length > 0);
        for (const { declarations } of declared) {
          for (const property of ['font-weight', 'font-style', '-webkit-font-smoothing']) {
            assert.ok(!declarations.has(property), `${role} leaves ${property} to its own setting`);
          }
        }
      }
      const article = drawing('font-body="ET Book"', '.blog-post > .e-content');
      assert.ok(article.some(({ declarations }) => declarations.has('line-height')));
    });

    it('draws each style of headings and labels, and keeps label headings out of the first', () => {
      const declaredBy = (attribute: string, target: string, property: string) =>
        drawing(attribute, target)
          .map(({ declarations }) => declarations.get(property))
          .find((value) => value !== undefined) ?? '';

      for (const style of ['regular', 'italic']) {
        assert.match(declaredBy(`style-heading="${style}"`, 'h1', 'font-weight'), /normal/, style);
        for (const { selectors } of drawing(`style-heading="${style}"`, 'h1')) {
          assert.match(selectors.join(','), /:not\(.*\.interact-title/);
        }
      }
      assert.equal(declaredBy('style-heading="italic"', 'h1', 'font-style'), 'italic');
      for (const [role, target] of [
        ['heading', 'h1'],
        ['label', '.site-nav ul'],
      ] as const) {
        const attribute = `style-${role}="bold-italic"`;
        assert.equal(declaredBy(attribute, target, 'font-style'), 'italic');
        assert.doesNotMatch(declaredBy(attribute, target, 'font-weight'), /normal/);
      }
      assert.equal(declaredBy('style-label="italic"', '.site-nav ul', 'font-style'), 'italic');
      assert.match(declaredBy('style-label="bold"', '.site-nav ul', 'font-weight'), /bold/);
    });

    it('sets small labels from --font-label and code on the mono stack', () => {
      const mono = 'ui-monospace, SF Mono, Menlo, Consolas, DejaVu Sans Mono, monospace';
      for (const label of ['.kicker', '.section-title', '.reaction-title', '.backlinks-title']) {
        assert.equal(declared(label).get('font-family'), 'var(--font-label)', label);
      }
      assert.equal(stack(declared('code').get('font-family')), mono);
    });
  });

  it('never takes a focus ring away, which a forced palette would otherwise redraw', () => {
    const removed = rules.filter(
      (rule) =>
        rule.selectors.some((selector) => selector.includes(':focus')) &&
        [rule.declarations.get('outline'), rule.declarations.get('outline-style')].some(
          (value) => value !== undefined && /^(?:none|0)\b/.test(value),
        ),
    );
    assert.deepEqual(
      removed.map((rule) => rule.selectors.join(', ')),
      [],
    );
  });
});

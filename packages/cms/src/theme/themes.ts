import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { messageOf } from '../util/errors.ts';
import { isRecord } from '../util/guards.ts';
import { cssFontStack, isFontFamilyName } from './font-family.ts';
import type { CssFontStack } from './font-family.ts';

/**
 * Where a theme is, and what makes a directory one.
 *
 * This module is the only place that knows the packaged theme's path and the
 * order the directories are searched in. The template environment, the
 * `/theme/` asset finder, the mail environment and the per-render probe for
 * the optional front-page and posts-page layouts all ask here, so there is one
 * answer to "which theme is this render reading from" rather than four copies
 * of the same two-element array.
 *
 * The admin is deliberately not a theme. Its templates and its static files
 * live at `admin/` with a loader of their own and are never on this path, so a
 * site theme cannot shadow the login form or the CSRF field inside it.
 */

/**
 * The theme that ships inside the package, resolved from this module rather
 * than from the working directory, so it is found whether the CMS is running
 * from `src/` under tsx or from `dist/` as an installed dependency.
 */
export const PACKAGED_THEME_DIR: string = fileURLToPath(
  new URL('../../themes/default/', import.meta.url),
);

export const PACKAGED_THEME = '';

/** The file a directory declares itself a theme with. */
export const THEME_MANIFEST_FILE = 'theme.json';

/**
 * The only kind of theme there is.
 *
 * The field exists so a second kind — the admin, if it is ever made
 * overridable — can slot in without the manifest format changing, and so a
 * manifest that names a kind this CMS does not have is refused rather than
 * loaded as a site theme by accident.
 */
export const SITE_THEME_KIND = 'site';

/** What kinds of theme a manifest may declare. One, today. */
export type ThemeKind = typeof SITE_THEME_KIND;

/**
 * One place a theme renders a menu, as its `theme.json` declares it.
 *
 * A theme decides where a menu can go, and the screen that edits menus cannot
 * know what a theme wants. So the theme says: a `name`, which is
 * the key a site stores that menu under in `site.json` and the key the
 * template context carries it as, and a `label` for the person choosing which
 * menu to fill in.
 */
export interface ThemeArea {
  /** The menu's name: what `menus` is keyed by in `site.json` and in a render. */
  readonly name: string;
  /** What the Navigation screen calls this place, for a person to read. */
  readonly label: string;
}

/**
 * What the `color-scheme` meta may say: the schemes a theme draws,
 * the one it prefers first. `only dark` is not among them because the HTML
 * standard does not allow it.
 */
export const COLOR_SCHEMES = [
  'normal',
  'light',
  'dark',
  'light dark',
  'dark light',
  'only light',
] as const;

/** One of {@link COLOR_SCHEMES}. */
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/**
 * The colours a theme declares for the browser to use before its stylesheet
 * has loaded, as its `theme.json` writes them:
 *
 *     "colorScheme": "light dark",
 *     "themeColor": { "light": "#fffff8", "dark": "#171412" }
 *
 * `colorScheme` is the `<meta name="color-scheme">`, which keeps a dark-mode
 * reader from a white flash while the stylesheet is on its way. `themeColor`
 * is the browser chrome around the page, one colour per scheme, and should be
 * the page's own background so the two meet without a seam. A theme colour is
 * a six- or three-digit hex colour, without an alpha channel, which a browser
 * would ignore.
 */
export interface ThemeColors {
  readonly colorScheme?: ColorScheme | undefined;
  readonly themeColor: { readonly light?: string | undefined; readonly dark?: string | undefined };
}

/**
 * One colour scheme a theme draws, as its `theme.json` lists it under
 * `schemes`:
 *
 *     "schemes": [
 *       { "name": "paper", "label": "Paper", "themeColor": { "light": "#fffff8", "dark": "#171412" } },
 *       { "name": "slate", "label": "Slate" }
 *     ]
 *
 * The first is the theme's default. The `name` is what the page prints as
 * `data-scheme` on `<html>` and what the stylesheet selects on, so it is
 * lower-case letters, digits and hyphens. The `themeColor` is the browser
 * chrome for that scheme; whatever a scheme leaves out is the manifest's
 * top-level `themeColor`.
 */
export interface ThemeScheme {
  readonly name: string;
  readonly label: string;
  readonly themeColor: ThemeColors['themeColor'];
}

/**
 * One font role a theme declares, as its `theme.json` writes it under `fonts`:
 *
 *     "fonts": {
 *       "heading": { "label": "Headings", "fallback": "Georgia, serif" },
 *       "body": { "label": "Body text", "fallback": "Georgia, serif" }
 *     }
 *
 * A role is a place the theme's stylesheet reads a font from: it sets
 * `font-family` from the `--font-<role>` custom property and gives that
 * property the `fallback` stack on `:root`. A page that sets a font for the
 * role sets the property to the family followed by the fallback. Both are
 * printed into a style rule, so the role is lower-case letters, digits and
 * hyphens, and the fallback is a comma-separated list of family names, plain
 * or quoted.
 */
export interface ThemeFont {
  readonly role: string;
  readonly label: string;
  /** What else the role sets, where the label does not say it all. */
  readonly description?: string;
  /** The custom property the stylesheet reads the role from: `--font-<role>`. */
  readonly property: `--font-${string}`;
  /** The `font-family` list the role uses when the site sets no font. */
  readonly fallback: CssFontStack;
  /** The style the stylesheet draws the role in, when it can draw the others too. */
  readonly style?: RoleStyle;
  /** The letter spacing of headings, when the stylesheet can draw the other too. */
  readonly spacing?: LetterSpacing;
  /** The strength the stylesheet draws all text in, on the `body` role. */
  readonly strength?: TextStrength;
  /** The families the theme ships, each with its `@font-face` stylesheet under `static/`. */
  readonly families: ReadonlyMap<string, string>;
}

/**
 * Whether a page follows the reader's system setting or is always light or
 * always dark: the `colorMode` setting.
 */
export const COLOR_MODES = ['system', 'light', 'dark'] as const;

export type ColorMode = (typeof COLOR_MODES)[number];

/** How a font role is drawn. */
export const ROLE_STYLES = ['regular', 'italic', 'bold', 'bold-italic'] as const;

export type RoleStyle = (typeof ROLE_STYLES)[number];

export const LETTER_SPACINGS = ['tight', 'normal'] as const;

export type LetterSpacing = (typeof LETTER_SPACINGS)[number];

/** How heavily macOS draws text. */
export const TEXT_STRENGTHS = ['lighter', 'stronger'] as const;

export type TextStrength = (typeof TEXT_STRENGTHS)[number];

/** The value of a style, spacing or strength setting that leaves the choice to the theme. */
export const THEME_DEFAULT = 'default';

/**
 * Why `name` cannot be the `colorScheme` of a site whose theme draws
 * `schemes`, or `undefined` when it can. Empty always can: it is the first.
 */
export function colorSchemeProblem(
  schemes: readonly ThemeScheme[],
  name: string,
): string | undefined {
  if (name === '' || schemes.some((scheme) => scheme.name === name)) return undefined;
  if (schemes.length === 0) {
    return 'The theme in use declares no colour schemes, so the colour scheme stays empty.';
  }
  const names = schemes.map((scheme) => scheme.name).join(', ');
  return `"${name}" is not a colour scheme of the theme in use. Choose one of ${names}, or leave it empty for the first.`;
}

/** One theme directory, read and validated. */
export interface Theme {
  /** The directory name, which is the theme's id and what a site.json names. */
  readonly id: string;
  /** Absolute path to the directory the manifest was read from. */
  readonly dir: string;
  /** The display name, for the admin's list. */
  readonly name: string;
  /** What the theme themes. Always {@link SITE_THEME_KIND} today. */
  readonly kind: ThemeKind;
  /** One line about the theme, when the manifest wrote one. */
  readonly description?: string | undefined;
  /**
   * Where this theme renders a menu, in the order the manifest names them.
   * Empty for a theme that declares none, which is every theme written before
   * areas existed and every theme that renders no menu at all.
   */
  readonly areas: readonly ThemeArea[];
  /** The colours the manifest declares, each one absent when it declares none. */
  readonly colors: ThemeColors;
  /** The colour schemes it draws, default first. Empty for a theme that declares none. */
  readonly schemes: readonly ThemeScheme[];
  /** The font roles it declares, in manifest order. Empty for a theme that declares none. */
  readonly fonts: readonly ThemeFont[];
}

/** A theme, or the reason the directory is not one. */
export type ThemeRead =
  { readonly ok: true; readonly theme: Theme } | { readonly ok: false; readonly reason: string };

/**
 * Read one directory as a theme.
 *
 * Every way of not being a theme comes back the same way — `ok: false` and a
 * sentence saying why — because every caller has the same job with it: a
 * listing greys the directory out, a chosen theme that stopped being one falls
 * back to the packaged default with the reason logged, and the admin refuses
 * to save it. None of them wants an exception, and a directory that is simply
 * not a theme is not exceptional: a site's `themes/` will have a `.DS_Store`
 * in it soon enough.
 */
export function readTheme(dir: string): ThemeRead {
  const directory = path.resolve(dir);
  const manifestFile = path.join(directory, THEME_MANIFEST_FILE);

  let source: string;
  try {
    source = readFileSync(manifestFile, 'utf8');
  } catch {
    return { ok: false, reason: `There is no ${THEME_MANIFEST_FILE} in ${directory}.` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const detail = messageOf(error);
    return { ok: false, reason: `${manifestFile} is not valid JSON: ${detail}` };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: `${manifestFile} is not a JSON object.` };
  }

  const manifest = parsed as Record<string, unknown>;

  const name = manifest['name'];
  if (typeof name !== 'string' || name.trim() === '') {
    return { ok: false, reason: `${manifestFile} has no name.` };
  }

  const kind = manifest['kind'];
  if (kind !== SITE_THEME_KIND) {
    const named = typeof kind === 'string' ? `"${kind}"` : 'nothing';
    return {
      ok: false,
      reason: `${manifestFile} declares kind ${named}, and the only theme kind is "${SITE_THEME_KIND}".`,
    };
  }

  const description = manifest['description'];
  const colors = themeColorsOf(manifest['colorScheme'], manifest['themeColor']);

  return {
    ok: true,
    theme: {
      id: path.basename(directory),
      dir: directory,
      name: name.trim(),
      kind: SITE_THEME_KIND,
      ...(typeof description === 'string' && description.trim() !== ''
        ? { description: description.trim() }
        : {}),
      areas: themeAreasOf(manifest['areas']),
      colors,
      schemes: themeSchemesOf(manifest['schemes'], colors.themeColor),
      fonts: themeFontsOf(manifest['fonts']),
    },
  };
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * The colours a manifest declares, leaving out any it got wrong.
 *
 * Tolerant for the reason {@link themeAreasOf} is: a colour a browser would
 * not take costs the site a tinted address bar, not its pages.
 */
function themeColorsOf(scheme: unknown, color: unknown): ThemeColors {
  return {
    ...(COLOR_SCHEMES.includes(scheme as ColorScheme)
      ? { colorScheme: scheme as ColorScheme }
      : {}),
    themeColor: themeColorOf(color),
  };
}

function themeColorOf(color: unknown): ThemeColors['themeColor'] {
  const declared =
    typeof color === 'object' && color !== null ? (color as Record<string, unknown>) : {};
  const hex = (value: unknown): string | undefined =>
    typeof value === 'string' && HEX_COLOR.test(value) ? value : undefined;
  const light = hex(declared['light']);
  const dark = hex(declared['dark']);

  return {
    ...(light === undefined ? {} : { light }),
    ...(dark === undefined ? {} : { dark }),
  };
}

const SCHEME_NAME = /^[a-z][a-z0-9-]*$/;

function themeSchemesOf(value: unknown, fallback: ThemeColors['themeColor']): ThemeScheme[] {
  if (!Array.isArray(value)) return [];

  const schemes: ThemeScheme[] = [];
  const seen = new Set<string>();

  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { name, label, themeColor } = entry as Record<string, unknown>;
    if (typeof name !== 'string' || !SCHEME_NAME.test(name) || seen.has(name)) continue;
    seen.add(name);

    const words = typeof label === 'string' ? label.trim() : '';
    schemes.push({
      name,
      label: words === '' ? name : words,
      themeColor: { ...fallback, ...themeColorOf(themeColor) },
    });
  }

  return schemes;
}

const SHIPPED_STYLESHEET = /^(?:[\w-]+\/)*[\w-]+\.css$/;

function drawnAs(entry: Record<string, unknown>): {
  style?: RoleStyle;
  spacing?: LetterSpacing;
  strength?: TextStrength;
} {
  const style = ROLE_STYLES.find((each) => each === entry['style']);
  const spacing = LETTER_SPACINGS.find((each) => each === entry['spacing']);
  const strength = TEXT_STRENGTHS.find((each) => each === entry['strength']);
  return {
    ...(style === undefined ? {} : { style }),
    ...(spacing === undefined ? {} : { spacing }),
    ...(strength === undefined ? {} : { strength }),
  };
}

function shippedFamiliesOf(value: unknown): Map<string, string> {
  const families = new Map<string, string>();
  for (const [name, stylesheet] of Object.entries(isRecord(value) ? value : {})) {
    if (!isFontFamilyName(name) || typeof stylesheet !== 'string') continue;
    if (SHIPPED_STYLESHEET.test(stylesheet)) families.set(name, stylesheet);
  }
  return families;
}

function themeFontsOf(value: unknown): ThemeFont[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];

  const fonts: ThemeFont[] = [];
  for (const [role, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!SCHEME_NAME.test(role) || typeof entry !== 'object' || entry === null) continue;
    const { label, description, fallback, families } = entry as Record<string, unknown>;
    if (typeof fallback !== 'string') continue;
    const stack = cssFontStack(fallback);
    if (stack === undefined) continue;

    const words = typeof label === 'string' ? label.trim() : '';
    fonts.push({
      role,
      label: words === '' ? role : words,
      ...(typeof description === 'string' && description.trim() !== ''
        ? { description: description.trim() }
        : {}),
      property: `--font-${role}`,
      fallback: stack,
      ...drawnAs(entry as Record<string, unknown>),
      families: shippedFamiliesOf(families),
    });
  }

  return fonts;
}

/**
 * The scheme a page is drawn in: the one named, or the theme's first when the
 * name is empty or names a scheme the theme does not declare, so a site that
 * switches themes keeps rendering. `undefined` only for a theme with no schemes.
 */
export function themeScheme(
  schemes: readonly ThemeScheme[],
  name: string,
): ThemeScheme | undefined {
  return schemes.find((scheme) => scheme.name === name) ?? schemes[0];
}

function inheritPackagedUnlessOwnStylesheet<Key extends 'schemes' | 'fonts'>(
  theme: Theme | undefined,
  key: Key,
): Theme[Key] {
  if (theme !== undefined && theme[key].length > 0) return theme[key];
  if (theme !== undefined && existsSync(path.join(theme.dir, 'static', 'style.css'))) return [];

  const packaged = readTheme(PACKAGED_THEME_DIR);
  return packaged.ok ? packaged.theme[key] : [];
}

/**
 * A chosen theme's colours, each one it leaves out taken from the packaged
 * theme: a site theme is laid over the packaged one a file at a time, and it
 * keeps the packaged stylesheet until it ships its own, so it keeps the
 * packaged colours until it declares its own.
 */
function resolvedColors(theme: Theme | undefined): ThemeColors {
  const packaged = readTheme(PACKAGED_THEME_DIR);
  const base: ThemeColors = packaged.ok ? packaged.theme.colors : { themeColor: {} };
  if (theme === undefined) return base;

  const scheme = theme.colors.colorScheme ?? base.colorScheme;
  return {
    ...(scheme === undefined ? {} : { colorScheme: scheme }),
    themeColor: { ...base.themeColor, ...theme.colors.themeColor },
  };
}

/**
 * An `areas` value as the areas it declares, ignoring anything that is not
 * one.
 *
 * Tolerant where the name and the kind are strict, and deliberately so: a
 * theme that got its areas wrong still renders a site, whereas one with no
 * name or the wrong kind is not a theme at all. A declaration that cannot be
 * read leaves the theme with no areas — the Navigation screen then offers
 * nowhere to put a menu, which is visibly wrong and fixable, rather than the
 * site 500ing over a typo in a manifest.
 *
 * A label is optional and falls back to the name, because an area with a name
 * and no label is a theme that said where a menu goes and forgot to say it
 * nicely. A name declared twice is one area: the manifest is a list only so
 * that the order is the theme's to choose.
 */
function themeAreasOf(value: unknown): ThemeArea[] {
  if (!Array.isArray(value)) return [];

  const areas: ThemeArea[] = [];
  const seen = new Set<string>();

  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { name, label } = entry as Record<string, unknown>;
    if (typeof name !== 'string') continue;

    const area = name.trim();
    if (area === '' || seen.has(area)) continue;
    seen.add(area);

    const words = typeof label === 'string' ? label.trim() : '';
    areas.push({ name: area, label: words === '' ? area : words });
  }

  return areas;
}

/** A directory under the themes directory that turned out not to be a theme. */
export interface UnreadableTheme {
  /** The directory name, as it sits on disk. */
  readonly id: string;
  /** Absolute path to it, so the screen can say where to go and look. */
  readonly dir: string;
  /** Why it is not a theme: {@link ThemeRead}'s reason. */
  readonly reason: string;
}

/** What is in a site's themes directory: the themes, and the near misses. */
export interface SiteThemes {
  /** Every directory that is a theme, by directory name. */
  readonly themes: readonly Theme[];
  /** Every directory that was meant to be one and is not. */
  readonly unreadable: readonly UnreadableTheme[];
}

/**
 * Everything in one site's themes directory.
 *
 * Both halves come back because the Appearance screen draws both: a folder
 * with a typo in its `theme.json` is listed with the reason rather than
 * silently skipped, because a theme that has quietly vanished from the list is
 * the hardest kind of mistake to find. The screen is the only caller —
 * rendering asks {@link chooseTheme} about one name instead, and never reads
 * the directory.
 *
 * Only a subdirectory is a candidate, and a hidden one is not even that: a
 * `themes/` with a `.DS_Store`, a `README.md` or a `.git` in it is a site with
 * no broken themes, not a site with three of them.
 *
 * A themes directory that is not there is an empty one. Nothing scaffolds it,
 * so a site that has never written a theme has no directory,
 * and that is the ordinary state rather than a problem to report.
 */
export function listSiteThemes(themesDir: string): SiteThemes {
  const root = path.resolve(themesDir);

  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return { themes: [], unreadable: [] };
  }

  const themes: Theme[] = [];
  const unreadable: UnreadableTheme[] = [];

  for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;

    const dir = path.join(root, entry.name);
    const read = readTheme(dir);
    if (read.ok) themes.push(read.theme);
    else unreadable.push({ id: entry.name, dir, reason: read.reason });
  }

  return { themes, unreadable };
}

/**
 * The theme directories one render reads from, in order: the theme the site
 * has chosen first, the theme that ships in this package second.
 *
 * That is the whole override mechanism. A theme that ships only
 * `layouts/post.njk` replaces the post layout and keeps receiving updates to
 * every other template, and the same order decides a `/theme/` asset and a
 * mail template. The chosen directory need not exist.
 *
 * A site that has chosen nothing passes nothing, and reads the packaged theme
 * alone: an unchosen theme is never on the path, and the packaged one is never
 * on it twice.
 */
export function themeSearchPath(chosenThemeDir?: string): string[] {
  return chosenThemeDir === undefined ? [PACKAGED_THEME_DIR] : [chosenThemeDir, PACKAGED_THEME_DIR];
}

/**
 * What a `theme` in `site.json` may be: the name of one directory inside the
 * themes directory, and nothing that would reach outside it.
 *
 * The setting is a word somebody picks off a list, so this is about a
 * hand-edited file rather than about an attacker — but the value decides a
 * directory every template is then read out of, so it is checked before it is
 * joined to a path rather than after.
 */
export function themeNameProblem(name: string): string | undefined {
  const chosen = name.trim();
  if (chosen === PACKAGED_THEME) return undefined;
  if (chosen === '.' || chosen === '..' || /[/\\\0]/.test(chosen)) {
    return `"${chosen}" is not a theme name: a theme is one directory inside the themes directory.`;
  }
  return undefined;
}

/** Which theme a render reads from, and why it is that one. */
export interface ChosenTheme {
  /** The site theme in use, or `undefined` when the packaged one is. */
  readonly theme: Theme | undefined;
  /** The directories to read, in order: {@link themeSearchPath}. */
  readonly dirs: readonly string[];
  /**
   * Why the theme the site named is not the one in use, when it named one that
   * is not there or is not a theme. `undefined` both for a site running the
   * packaged theme on purpose and for one whose choice is working.
   */
  readonly problem: string | undefined;
  /** The colours the page declares: {@link ThemeColors}, the packaged theme's where this one is silent. */
  readonly colors: ThemeColors;
  /**
   * The colour schemes the site may choose from, default first. Pick the one a
   * page uses with {@link themeScheme}.
   */
  readonly schemes: readonly ThemeScheme[];
  /** The font roles the site may set a font for, in manifest order. */
  readonly fonts: readonly ThemeFont[];
}

/**
 * The theme one site has chosen, resolved against its themes directory.
 *
 * A choice that cannot be honoured is the packaged theme and a sentence saying
 * why, never an exception: a theme deleted from disk, or a `theme.json` broken
 * by a hand edit, has to leave the site up and answering — the alternative is
 * a site that 500s on every page because of a directory rename.
 */
export function chooseTheme(options: { themesDir: string; name: string }): ChosenTheme {
  const chosen = chooseThemeDirs(options);
  return {
    ...chosen,
    colors: resolvedColors(chosen.theme),
    schemes: inheritPackagedUnlessOwnStylesheet(chosen.theme, 'schemes'),
    fonts: inheritPackagedUnlessOwnStylesheet(chosen.theme, 'fonts'),
  };
}

function chooseThemeDirs(options: {
  themesDir: string;
  name: string;
}): Omit<ChosenTheme, 'colors' | 'schemes' | 'fonts'> {
  const name = options.name.trim();
  if (name === PACKAGED_THEME) {
    return { theme: undefined, dirs: themeSearchPath(), problem: undefined };
  }

  const badName = themeNameProblem(name);
  if (badName !== undefined) {
    return { theme: undefined, dirs: themeSearchPath(), problem: badName };
  }

  const read = readTheme(path.join(options.themesDir, name));
  if (!read.ok) {
    return {
      theme: undefined,
      dirs: themeSearchPath(),
      problem: `The theme "${name}" is not there: ${read.reason}`,
    };
  }

  return { theme: read.theme, dirs: themeSearchPath(read.theme.dir), problem: undefined };
}

/** Where {@link createThemeSource} says what it could not do. */
export interface ThemeLogger {
  warn(message: string): void;
}

/** The theme in use right now, asked afresh whenever anything renders. */
export interface ThemeSource {
  /**
   * The theme this render reads from.
   *
   * Cheap enough to call per render: it costs one read of the site's choice —
   * which is itself cached against the `stat` of `site.json` — and one `stat`
   * of the chosen theme's manifest.
   */
  current(): ChosenTheme;
}

/**
 * The one thing that knows which theme a site is rendering through.
 *
 * It is a source rather than a value because the choice is a setting in
 * `content/_data/site.json`: the Appearance screen
 * writes that file, a hand edit writes the same file, and both have to reach
 * the next request without a restart. So every consumer — the template
 * environment, the `/theme/` assets, the mail templates — asks here per render
 * instead of being handed a directory at boot.
 *
 * The result is cached against the choice and the `stat` of the chosen theme's
 * manifest, so an unchanged site pays one `stat` per render and a theme
 * edited, replaced or deleted under the running process is noticed on the next
 * one. A choice that cannot be honoured is logged once, when the answer
 * changes, rather than on every render: a site whose theme has been deleted
 * should say so in the log and then serve pages, not fill the log with the
 * same line.
 */
export function createThemeSource(options: {
  /** Where the site's themes are: {@link ResolvedConfig.themesDir}. */
  themesDir: string;
  /** The site's choice, read per call. The empty string is the packaged theme. */
  chosen: () => string;
  /** Where a choice that could not be honoured is reported. Defaults to `console`. */
  logger?: ThemeLogger | undefined;
}): ThemeSource {
  const logger = options.logger ?? console;

  let cached: ChosenTheme | undefined;
  let cachedKey: string | undefined;
  let reported: string | undefined;

  /**
   * What would make the answer different: the name chosen, and the state of
   * that theme's manifest. The modification time alone is not enough, for the
   * reason it is not in {@link createSiteDataSource}: a filesystem rounds it,
   * and a theme replaced wholesale changes the inode rather than the time.
   */
  function key(name: string): string {
    if (name === '') return '';
    try {
      const stats = statSync(path.join(options.themesDir, name, THEME_MANIFEST_FILE));
      return `${name}:${String(stats.mtimeMs)}:${String(stats.size)}:${String(stats.ino)}`;
    } catch {
      return `${name}:missing`;
    }
  }

  return {
    current() {
      const name = options.chosen().trim();
      const current = key(name);
      if (cached !== undefined && current === cachedKey) return cached;

      cachedKey = current;
      cached = chooseTheme({ themesDir: options.themesDir, name });

      if (cached.problem !== undefined && cached.problem !== reported) {
        logger.warn(`${cached.problem} The packaged theme is being used instead.`);
      }
      reported = cached.problem;

      return cached;
    },
  };
}

/**
 * The first theme on the path that ships one file, by absolute path, or
 * `undefined` when none of them does.
 *
 * Nunjucks resolves its own templates through the same order, so this is for
 * the two questions asked outside a render: whether a theme has written the
 * optional front-page or posts-page layout, and which halves of a mail message
 * exist. A path that climbs out of a theme directory finds nothing, so a
 * caller passing a name through from a request cannot reach the file system
 * around it.
 */
export function findThemeFile(themeDirs: readonly string[], relative: string): string | undefined {
  if (relative === '' || relative.includes('\0')) return undefined;
  const segments = relative.split('/').filter((segment) => segment !== '');

  for (const directory of themeDirs) {
    const root = path.resolve(directory);
    const file = path.resolve(root, ...segments);
    if (file !== root && !file.startsWith(root + path.sep)) continue;
    if (existsSync(file)) return file;
  }

  return undefined;
}

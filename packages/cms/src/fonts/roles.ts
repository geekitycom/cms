import type { JobStatus } from '../jobs/types.ts';
import { cssFontStackWith, isFontFamilyName } from '../theme/font-family.ts';
import type { CssFontStack } from '../theme/font-family.ts';
import { LETTER_SPACINGS, ROLE_STYLES, TEXT_STRENGTHS } from '../theme/themes.ts';
import type { LetterSpacing, RoleStyle, TextStrength, ThemeFont } from '../theme/themes.ts';
import type { Clock } from '../util/clock.ts';
import type { FontStyle } from './family.ts';
import type { FontStore, FontStylesheet } from './store.ts';
import { themeAssetUrl } from '../theme/assets.ts';

export const FONT_RETRY_BASE_MS = 60_000;
export const FONT_RETRY_MAX_MS = 60 * 60 * 1000;

const REGULAR = { weight: 400, italic: false } as const;
const ITALIC = { weight: 400, italic: true } as const;
const BOLD = { weight: 700, italic: false } as const;
const BOLD_ITALIC = { weight: 700, italic: true } as const;
const TEXT_STYLES = [REGULAR, ITALIC, BOLD] as const;

export const FONT_ROLES = [
  {
    role: 'heading',
    setting: 'heading_font',
    fileKey: 'headingFont',
    style: {
      setting: 'heading_style',
      fileKey: 'headingStyle',
    },
    spacing: {
      setting: 'heading_spacing',
      fileKey: 'headingSpacing',
    },
  },
  {
    role: 'body',
    setting: 'body_font',
    fileKey: 'bodyFont',
    style: undefined,
    spacing: undefined,
  },
  {
    role: 'label',
    setting: 'label_font',
    fileKey: 'labelFont',
    style: {
      setting: 'label_style',
      fileKey: 'labelStyle',
    },
    spacing: undefined,
  },
] as const satisfies readonly {
  role: string;
  setting: string;
  fileKey: string;
  style: { setting: string; fileKey: string } | undefined;
  spacing: { setting: string; fileKey: string } | undefined;
}[];

export type FontRole = (typeof FONT_ROLES)[number];

export interface PageFont {
  readonly font: ThemeFont;
  readonly family: string;
  /** The family's `@font-face` stylesheet, same-origin and fingerprinted. */
  readonly href: string;
  /** What the role's custom property is set to: the family, then the theme's stack. */
  readonly value: CssFontStack;
}

/** The roles the theme declares that the site can set a font for, in {@link FONT_ROLES} order. */
export function declaredFontRoles(
  declared: readonly ThemeFont[],
): { readonly font: ThemeFont; readonly role: FontRole }[] {
  return FONT_ROLES.flatMap((role) => {
    const font = declared.find((each) => each.role === role.role);
    return font === undefined ? [] : [{ font, role }];
  });
}

const HEADING_STYLES: Readonly<Record<RoleStyle, readonly FontStyle[]>> = {
  regular: [REGULAR],
  italic: [ITALIC],
  bold: [BOLD],
  'bold-italic': [BOLD_ITALIC],
};

/** The styles of a family the role needs from Google when it is drawn in `style`. */
export function neededStyles(role: FontRole, style: RoleStyle | undefined): readonly FontStyle[] {
  if (role.role === 'heading') return HEADING_STYLES[style ?? 'bold'];
  return style === 'bold-italic' ? [...TEXT_STYLES, BOLD_ITALIC] : TEXT_STYLES;
}

/** The style the role is drawn in, or `undefined` where the theme draws only one. */
export function drawnStyle(font: ThemeFont, role: FontRole, named: unknown): RoleStyle | undefined {
  if (font.style === undefined || role.style === undefined) return undefined;
  return ROLE_STYLES.find((each) => each === named) ?? font.style;
}

/** The letter spacing the role is drawn in, or `undefined` where the theme draws only one. */
export function drawnSpacing(
  font: ThemeFont,
  role: FontRole,
  named: unknown,
): LetterSpacing | undefined {
  if (font.spacing === undefined || role.spacing === undefined) return undefined;
  return LETTER_SPACINGS.find((each) => each === named) ?? font.spacing;
}

/** The strength text is drawn in, or `undefined` where the theme draws only one. */
export function drawnStrength(
  body: ThemeFont | undefined,
  named: unknown,
): TextStrength | undefined {
  if (body?.strength === undefined) return undefined;
  return TEXT_STRENGTHS.find((each) => each === named) ?? body.strength;
}

function styleSetting(site: Readonly<Record<string, unknown>>, role: FontRole): unknown {
  return role.style === undefined ? undefined : site[role.style.fileKey];
}

/** What a page must say to be drawn in other than the theme's default style, spacing and strength. */
export function pageStyles(
  site: Readonly<Record<string, unknown>>,
  declared: readonly ThemeFont[],
): {
  readonly roleStyles: { role: string; style: RoleStyle }[];
  readonly roleSpacings: { role: string; spacing: LetterSpacing }[];
  readonly strength?: TextStrength;
} {
  const fonts = chosenFonts(site, declared);
  const body = fonts.find(({ role }) => role.role === 'body');
  const strength = drawnStrength(body?.font, site['textStrength']);
  return {
    roleStyles: fonts.flatMap(({ font, role }) => {
      const style = drawnStyle(font, role, styleSetting(site, role));
      return style === undefined || style === font.style ? [] : [{ role: role.role, style }];
    }),
    roleSpacings: fonts.flatMap(({ font, role }) => {
      const named = role.spacing === undefined ? undefined : site[role.spacing.fileKey];
      const spacing = drawnSpacing(font, role, named);
      return spacing === undefined || spacing === font.spacing
        ? []
        : [{ role: role.role, spacing }];
    }),
    ...(strength === undefined || strength === body?.font.strength ? {} : { strength }),
  };
}

/** The stylesheet of a family the theme ships for this role, or `undefined` for any other. */
export function shippedStylesheet(
  font: ThemeFont,
  family: string,
  themeDirs: readonly string[],
): FontStylesheet | undefined {
  const stylesheet = font.families.get(family);
  return stylesheet === undefined
    ? undefined
    : { family, href: themeAssetUrl(stylesheet, themeDirs) };
}

function chosenFonts(
  site: Readonly<Record<string, unknown>>,
  declared: readonly ThemeFont[],
): { readonly font: ThemeFont; readonly role: FontRole; readonly family: string }[] {
  return declaredFontRoles(declared).map(({ font, role }) => {
    const named = site[role.fileKey];
    return { font, role, family: typeof named === 'string' ? named.trim() : '' };
  });
}

export interface PageFontsOptions {
  readonly store: FontStore;
  /** Queue a fetch of the family in these styles. Resolves with the job's id. */
  readonly refetch: (family: string, styles: readonly FontStyle[]) => Promise<string>;
  readonly jobStatus: (id: string) => Promise<JobStatus | undefined>;
  readonly now: Clock;
}

type Fetching =
  | {
      readonly state: 'queued';
      readonly job: Promise<string>;
      readonly failuresInARow: number;
      statusLookupInFlight: boolean;
    }
  | { readonly state: 'waiting'; readonly retryAt: number; readonly failuresInARow: number };

/**
 * The fonts a page is set in: each role the theme declares whose family the
 * site chose and whose files are here. A family whose files are gone is left
 * out, so the page falls back to the theme's stack, and a fetch of it is
 * queued. While the files stay missing, a render asks what became of that
 * job: one that failed is queued again once a back-off has passed, one that
 * finished or was forgotten is queued again at once.
 */
export function createPageFonts(
  options: PageFontsOptions,
): (
  site: Readonly<Record<string, unknown>>,
  declared: readonly ThemeFont[],
  themeDirs: readonly string[],
) => PageFont[] {
  const { store, refetch, jobStatus, now } = options;
  const fetching = new Map<string, Fetching>();

  function queue(
    key: string,
    family: string,
    styles: readonly FontStyle[],
    failuresInARow: number,
  ): void {
    const job = refetch(family, styles);
    const entry: Fetching = { state: 'queued', job, failuresInARow, statusLookupInFlight: false };
    fetching.set(key, entry);
    job.catch((thrown: unknown) => {
      if (fetching.get(key) === entry) fetching.delete(key);
      console.warn(`No fetch of the font ${family} was queued: ${String(thrown)}`);
    });
  }

  async function settle(
    key: string,
    entry: Fetching & { readonly state: 'queued' },
    family: string,
    styles: readonly FontStyle[],
  ): Promise<void> {
    const status = await jobStatus(await entry.job);
    if (fetching.get(key) !== entry) return;
    entry.statusLookupInFlight = false;
    if (
      status?.state === 'queued' ||
      status?.state === 'running' ||
      status?.state === 'interrupted'
    ) {
      return;
    }
    if (status?.state === 'failed') {
      const failuresInARow = entry.failuresInARow + 1;
      const wait = Math.min(FONT_RETRY_BASE_MS * 2 ** (failuresInARow - 1), FONT_RETRY_MAX_MS);
      const retryAt = Date.parse(status.finishedAt) + wait;
      if (now().getTime() >= retryAt) queue(key, family, styles, failuresInARow);
      else fetching.set(key, { state: 'waiting', retryAt, failuresInARow });
      return;
    }
    queue(key, family, styles, 0);
  }

  function wanted(key: string, family: string, styles: readonly FontStyle[]): void {
    const entry = fetching.get(key);
    if (entry === undefined) {
      queue(key, family, styles, 0);
    } else if (entry.state === 'waiting') {
      if (now().getTime() >= entry.retryAt) queue(key, family, styles, entry.failuresInARow);
    } else if (!entry.statusLookupInFlight) {
      entry.statusLookupInFlight = true;
      settle(key, entry, family, styles).catch((thrown: unknown) => {
        console.warn(`The fetch of the font ${family} could not be looked up: ${String(thrown)}`);
      });
    }
  }

  return (site, declared, themeDirs) =>
    chosenFonts(site, declared).flatMap(({ font, role, family }) => {
      if (!isFontFamilyName(family)) return [];
      const styles = neededStyles(role, drawnStyle(font, role, styleSetting(site, role)));
      const key = `${family}\n${JSON.stringify(styles)}`;
      const stylesheet =
        shippedStylesheet(font, family, themeDirs) ?? store.stylesheet(family, styles);
      if (stylesheet === undefined) {
        wanted(key, family, styles);
        return [];
      }
      fetching.delete(key);
      const value = cssFontStackWith(stylesheet.family, font.fallback);
      return value === undefined
        ? []
        : [{ font, family: stylesheet.family, href: stylesheet.href, value }];
    });
}

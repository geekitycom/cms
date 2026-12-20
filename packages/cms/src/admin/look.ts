import type { Context, Hono } from 'hono';

import type { GeekityEnv } from '../web/env.ts';
import { trimmedField } from '../util/forms.ts';
import {
  chooseTheme,
  COLOR_MODES,
  findThemeFile,
  LETTER_SPACINGS,
  ROLE_STYLES,
  TEXT_STRENGTHS,
  themeScheme,
  THEME_DEFAULT,
} from '../theme/themes.ts';
import type {
  ColorMode,
  LetterSpacing,
  RoleStyle,
  TextStrength,
  ThemeFont,
  ThemeScheme,
} from '../theme/themes.ts';
import {
  declaredFontRoles,
  drawnSpacing,
  drawnStrength,
  drawnStyle,
  neededStyles,
  shippedStylesheet,
} from '../fonts/index.ts';
import type { FontRole } from '../fonts/index.ts';
import { schemeTokens } from '../theme/scheme-tokens.ts';
import { firstFamily } from '../theme/font-family.ts';
import type { CssFontStack } from '../theme/font-family.ts';
import type { AdminRender } from './documents.ts';
import { flash } from './flash.ts';
import { ADMIN_PREFIX } from '../site/admin-paths.ts';
import { ADMIN_TEMPLATES } from './templates.ts';
import { APPEARANCE_SECTION } from './appearance.ts';

export const LOOK_PATH = `${ADMIN_PREFIX}/appearance/look`;

export const LOOK_COLOURS_PATH = `${LOOK_PATH}/colours`;

export const LOOK_FONTS_PATH = `${LOOK_PATH}/fonts`;

export const LOOK_CHILD = 'look';

const CUSTOM_FAMILY_OPTION = 'custom';

const FONT_ROLE_FIELD = 'typeface_role';

const BODY_FAMILIES = [
  'Atkinson Hyperlegible',
  'Source Serif 4',
  'Literata',
  'Merriweather',
  'Lora',
  'Source Sans 3',
  'IBM Plex Serif',
  'IBM Plex Sans',
];

const CURATED: Readonly<Record<FontRole['role'], readonly string[]>> = {
  body: BODY_FAMILIES,
  heading: [...BODY_FAMILIES, 'Fraunces', 'Playfair Display'],
  label: BODY_FAMILIES,
};

const TEXT_STRENGTH_FIELD = 'text_strength';

const STYLE_LABELS: Readonly<Record<RoleStyle, string>> = {
  regular: 'Regular',
  italic: 'Italic',
  bold: 'Bold',
  'bold-italic': 'Bold italic',
};

const SPACING_LABELS: Readonly<Record<LetterSpacing, string>> = {
  tight: 'Tight',
  normal: 'Normal',
};

const STRENGTH_LABELS: Readonly<Record<TextStrength, string>> = {
  lighter: 'Lighter',
  stronger: 'Stronger',
};

interface Option {
  value: string;
  label: string;
  selected: boolean;
}

function optionsOf<Value extends string>(
  labels: Readonly<Record<Value, string>>,
  values: readonly Value[],
  chosen: Value,
): Option[] {
  return values.map((value) => ({ value, label: labels[value], selected: value === chosen }));
}

interface FontChoice {
  readonly themeDefault: boolean;
  readonly picked: string;
  readonly custom: string;
  /** A style name, or {@link THEME_DEFAULT}. */
  readonly style: string;
  /** A letter spacing, or {@link THEME_DEFAULT}. */
  readonly spacing: string;
}

const DEFAULT_CHOICE: FontChoice = {
  themeDefault: true,
  picked: '',
  custom: '',
  style: THEME_DEFAULT,
  spacing: THEME_DEFAULT,
};

interface FontControl {
  role: string;
  label: string;
  description: string | undefined;
  open: boolean;
  themeDefault: boolean;
  fields: { themeDefault: string; select: string; custom: string };
  options: Option[];
  style: { field: string; themeDefault: RoleStyle; options: Option[] } | undefined;
  spacing: { field: string; themeDefault: LetterSpacing; options: Option[] } | undefined;
  custom: string;
  customChosen: boolean;
  summary: string;
  fallback: CssFontStack;
  sample: { family: string; href: string } | undefined;
  sampleStyle: RoleStyle | undefined;
  sampleSpacing: LetterSpacing | undefined;
  problem: string | undefined;
}

function defaultField(setting: string): string {
  return `${setting}_default`;
}

function familyOf(choice: FontChoice): string {
  return choice.picked === CUSTOM_FAMILY_OPTION ? choice.custom : choice.picked;
}

function offeredFamilies(font: ThemeFont, role: FontRole): string[] {
  return [...new Set([...font.families.keys(), ...CURATED[role.role]])];
}

function savedChoice(
  font: ThemeFont,
  role: FontRole,
  family: string,
  style: string,
  spacing: string,
): FontChoice {
  const offered = family === '' || offeredFamilies(font, role).includes(family);
  return {
    themeDefault:
      family === '' &&
      (style === THEME_DEFAULT || font.style === undefined) &&
      (spacing === THEME_DEFAULT || font.spacing === undefined),
    picked: offered ? family : CUSTOM_FAMILY_OPTION,
    custom: offered ? '' : family,
    style,
    spacing,
  };
}

/** Keeps a setting left to the theme that way when the form sends back the theme's own value. */
function chosenOver(saved: string, submitted: string, themes: string): string {
  return saved === THEME_DEFAULT && submitted === themes ? THEME_DEFAULT : submitted;
}

function submittedChoice(body: Record<string, unknown>, role: FontRole): FontChoice {
  if (trimmedField(body, defaultField(role.setting)) !== '') return DEFAULT_CHOICE;
  const named = role.style === undefined ? '' : trimmedField(body, role.style.setting);
  const spacing = role.spacing === undefined ? '' : trimmedField(body, role.spacing.setting);
  return {
    themeDefault: false,
    picked: trimmedField(body, role.setting),
    custom: trimmedField(body, `${role.setting}_custom`),
    style: ROLE_STYLES.find((each) => each === named) ?? THEME_DEFAULT,
    spacing: LETTER_SPACINGS.find((each) => each === spacing) ?? THEME_DEFAULT,
  };
}

function fontControl(
  font: ThemeFont,
  role: FontRole,
  choice: FontChoice,
  shown: Pick<FontControl, 'open' | 'sample' | 'sampleStyle' | 'sampleSpacing' | 'problem'>,
): FontControl {
  const themeFamily = firstFamily(font.fallback);
  const options = [
    { value: '', label: themeFamily === 'system-ui' ? 'System font' : themeFamily },
    ...offeredFamilies(font, role).map((family) => ({ value: family, label: family })),
    { value: CUSTOM_FAMILY_OPTION, label: 'Custom…' },
  ].map((option) => ({
    ...option,
    selected: option.value === choice.picked,
  }));
  const family = familyOf(choice);
  const style = drawnStyle(font, role, choice.style);
  const spacing = drawnSpacing(font, role, choice.spacing);
  const name = family === '' ? options.find((option) => option.selected)?.label : family;
  return {
    ...shown,
    role: role.role,
    label: font.label,
    description: font.description,
    themeDefault: choice.themeDefault,
    fields: {
      themeDefault: defaultField(role.setting),
      select: role.setting,
      custom: `${role.setting}_custom`,
    },
    options,
    style:
      style === undefined || font.style === undefined || role.style === undefined
        ? undefined
        : {
            field: role.style.setting,
            themeDefault: font.style,
            options: optionsOf(STYLE_LABELS, ROLE_STYLES, style),
          },
    spacing:
      spacing === undefined || font.spacing === undefined || role.spacing === undefined
        ? undefined
        : {
            field: role.spacing.setting,
            themeDefault: font.spacing,
            options: optionsOf(SPACING_LABELS, LETTER_SPACINGS, spacing),
          },
    custom: choice.custom,
    customChosen: choice.picked === CUSTOM_FAMILY_OPTION,
    summary: [name, style === undefined ? undefined : STYLE_LABELS[style].toLowerCase()]
      .filter((part) => part !== undefined)
      .join(', '),
    fallback: font.fallback,
  };
}

const SCHEME_FIELD = 'color_scheme';
const MODE_FIELD = 'color_mode';

const MODE_LABELS: Readonly<Record<ColorMode, string>> = {
  system: 'Follow the system',
  light: 'Always light',
  dark: 'Always dark',
};

interface Swatch {
  page: string;
  text: string;
  accent: string;
  secondary: string;
}

interface SchemeCard {
  name: string;
  label: string;
  chosen: boolean;
  light: Swatch | undefined;
  dark: Swatch | undefined;
}

interface ModeChoice {
  value: ColorMode;
  label: string;
  chosen: boolean;
}

function swatch(tokens: ReadonlyMap<string, string>): Swatch | undefined {
  const page = tokens.get('body');
  const text = tokens.get('text');
  const accent = tokens.get('primary');
  const secondary = tokens.get('secondary');
  if (page === undefined || text === undefined || accent === undefined || secondary === undefined)
    return undefined;
  return { page, text, accent, secondary };
}

function schemeCards(
  schemes: readonly ThemeScheme[],
  stylesheet: string | undefined,
  chosen: string,
): SchemeCard[] {
  const effective = themeScheme(schemes, chosen)?.name;
  return schemes.map((scheme) => {
    const tokens = stylesheet === undefined ? undefined : schemeTokens(stylesheet, scheme.name);
    return {
      name: scheme.name,
      label: scheme.label,
      chosen: scheme.name === effective,
      light: tokens === undefined ? undefined : swatch(tokens.light),
      dark: tokens === undefined ? undefined : swatch(tokens.dark),
    };
  });
}

function modeChoices(chosen: string): ModeChoice[] {
  const effective = COLOR_MODES.find((mode) => mode === chosen) ?? 'system';
  return COLOR_MODES.map((mode) => ({
    value: mode,
    label: MODE_LABELS[mode],
    chosen: mode === effective,
  }));
}

export interface MountLookOptions {
  render: AdminRender;
}

export function mountLookScreen(app: Hono<GeekityEnv>, options: MountLookOptions): void {
  const { render } = options;

  app.get(LOOK_PATH, (c) => render(c, ADMIN_TEMPLATES.look, screen(c)));

  app.post(LOOK_COLOURS_PATH, async (c) => {
    const body = await c.req.parseBody();
    const hasSchemes = activeTheme(c).schemes.length > 0;
    const scheme = trimmedField(body, SCHEME_FIELD);
    const mode = trimmedField(body, MODE_FIELD);

    const changes = new Map<string, string>([[MODE_FIELD, mode]]);
    if (hasSchemes) changes.set(SCHEME_FIELD, scheme);

    const saved = await c.var.settings.set('site', changes, 'admin');
    if (!saved.ok) {
      c.status(400);
      return render(c, ADMIN_TEMPLATES.look, {
        ...screen(c, { scheme, mode }),
        problems: Object.values(saved.problems),
      });
    }

    flash(c, 'notice', 'The colours are saved.');
    return c.redirect(LOOK_PATH, 303);
  });

  app.post(LOOK_FONTS_PATH, async (c) => {
    const body = await c.req.parseBody();
    const roles = declaredFontRoles(activeTheme(c).fonts);
    const submitted = new Map<string, FontChoice>();
    const strength =
      trimmedField(body, defaultField(TEXT_STRENGTH_FIELD)) === ''
        ? (TEXT_STRENGTHS.find((each) => each === body[TEXT_STRENGTH_FIELD]) ?? THEME_DEFAULT)
        : THEME_DEFAULT;
    const site = c.var.siteAtRequestStart;
    const changes = new Map<string, string>();
    const themeStrength = roles.find(({ role }) => role.role === 'body')?.font.strength;
    if (themeStrength !== undefined)
      changes.set(TEXT_STRENGTH_FIELD, chosenOver(site.text_strength, strength, themeStrength));
    const fontProblems: Record<string, string> = {};
    let strengthProblem: string | undefined;

    for (const { font, role } of roles) {
      const choice = submittedChoice(body, role);
      submitted.set(role.role, choice);
      if (role.style !== undefined && font.style !== undefined)
        changes.set(
          role.style.setting,
          chosenOver(site[role.style.setting], choice.style, font.style),
        );
      if (role.spacing !== undefined && font.spacing !== undefined)
        changes.set(
          role.spacing.setting,
          chosenOver(site[role.spacing.setting], choice.spacing, font.spacing),
        );
      const family = familyOf(choice);
      if (family === '' && choice.picked === CUSTOM_FAMILY_OPTION) {
        fontProblems[role.role] = 'Type the name of a Google Fonts family.';
        continue;
      }
      if (family === '') {
        changes.set(role.setting, '');
        continue;
      }
      if (font.families.has(family)) {
        changes.set(role.setting, family);
        continue;
      }
      const fetched = await c.var.fonts.ensure(
        family,
        neededStyles(role, drawnStyle(font, role, choice.style)),
        c.req.raw.signal,
      );
      if (fetched.ok) changes.set(role.setting, fetched.stylesheet.family);
      else fontProblems[role.role] = fetched.refusal.message;
    }

    if (Object.keys(fontProblems).length === 0) {
      const saved = await c.var.settings.set('site', changed(c, changes), 'admin');
      if (saved.ok) {
        flash(c, 'notice', 'The typeface is saved.');
        const open = roles.find(({ role }) => role.role === body[FONT_ROLE_FIELD]);
        return c.redirect(
          open === undefined ? LOOK_PATH : `${LOOK_PATH}?${FONT_ROLE_FIELD}=${open.role.role}`,
          303,
        );
      }
      strengthProblem = saved.problems[TEXT_STRENGTH_FIELD];
      for (const { role } of roles) {
        const problem = [role.setting, role.style?.setting, role.spacing?.setting]
          .map((key) => (key === undefined ? undefined : saved.problems[key]))
          .find((each) => each !== undefined);
        if (problem !== undefined) fontProblems[role.role] = problem;
      }
    }

    c.status(400);
    return render(
      c,
      ADMIN_TEMPLATES.look,
      screen(c, undefined, {
        submitted,
        open: trimmedField(body, FONT_ROLE_FIELD),
        strength,
        fontProblems,
        strengthProblem,
      }),
    );
  });

  /** Only what differs, so a setting that a variable overrides does not block the others. */
  function changed(c: Context<GeekityEnv>, submitted: ReadonlyMap<string, string>) {
    const site: Readonly<Record<string, unknown>> = c.var.siteAtRequestStart;
    return new Map([...submitted].filter(([key, value]) => site[key] !== value));
  }

  function activeTheme(c: Context<GeekityEnv>): ReturnType<typeof chooseTheme> {
    return chooseTheme({
      themesDir: c.var.config.themesDir,
      name: c.var.siteAtRequestStart.theme,
    });
  }

  function screen(
    c: Context<GeekityEnv>,
    submitted?: { scheme: string; mode: string },
    fontsSubmitted?: {
      submitted: ReadonlyMap<string, FontChoice>;
      open: string;
      strength: string;
      fontProblems: Readonly<Record<string, string>>;
      strengthProblem: string | undefined;
    },
  ): Record<string, unknown> {
    const site = c.var.siteAtRequestStart;
    const chosen = activeTheme(c);
    const roles = declaredFontRoles(chosen.fonts);
    const problemRoles = Object.keys(fontsSubmitted?.fontProblems ?? {});
    const asked = problemRoles[0] ?? fontsSubmitted?.open ?? c.req.query(FONT_ROLE_FIELD);
    const open = roles.find(({ role }) => role.role === asked) ?? roles[0];
    const body = roles.find(({ role }) => role.role === 'body')?.font;
    const savedStrength = fontsSubmitted?.strength ?? site.text_strength;
    const strength = drawnStrength(body, savedStrength);
    const fonts = roles.map(({ font, role }) => {
      const family = site[role.setting];
      const named = role.style === undefined ? THEME_DEFAULT : site[role.style.setting];
      const spacing = role.spacing === undefined ? THEME_DEFAULT : site[role.spacing.setting];
      const style = drawnStyle(font, role, named);
      const sample =
        family === ''
          ? undefined
          : (shippedStylesheet(font, family, chosen.dirs) ??
            c.var.fonts.stylesheet(family, neededStyles(role, style)));
      const choice =
        fontsSubmitted?.submitted.get(role.role) ?? savedChoice(font, role, family, named, spacing);
      return fontControl(font, role, choice, {
        open: role === open?.role,
        sample,
        sampleStyle: style,
        sampleSpacing: drawnSpacing(font, role, spacing),
        problem: fontsSubmitted?.fontProblems[role.role],
      });
    });
    return {
      section: APPEARANCE_SECTION,
      child: LOOK_CHILD,
      heading: 'Look',
      coloursUrl: LOOK_COLOURS_PATH,
      fontsUrl: LOOK_FONTS_PATH,
      fonts,
      fontProblems: fontsSubmitted?.fontProblems,
      strength:
        strength === undefined || body?.strength === undefined
          ? undefined
          : {
              field: TEXT_STRENGTH_FIELD,
              defaultField: defaultField(TEXT_STRENGTH_FIELD),
              themeDefault: savedStrength === THEME_DEFAULT,
              themeStrength: body.strength,
              problem: fontsSubmitted?.strengthProblem,
              options: optionsOf(STRENGTH_LABELS, TEXT_STRENGTHS, strength),
            },
      fields: {
        scheme: SCHEME_FIELD,
        mode: MODE_FIELD,
        fontRole: FONT_ROLE_FIELD,
      },
      schemes: schemeCards(
        chosen.schemes,
        findThemeFile(chosen.dirs, 'static/style.css'),
        submitted?.scheme ?? site.color_scheme,
      ),
      savedScheme: themeScheme(chosen.schemes, site.color_scheme)?.name,
      modes: modeChoices(submitted?.mode ?? site.color_mode),
    };
  }
}

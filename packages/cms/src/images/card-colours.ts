/**
 * The colours a share card is drawn in, one hex colour for each part.
 *
 * `body` is the card's ground, `text` the title and the site name, `muted`
 * the text under the title and the host, `primary` the kicker, the stars and
 * the bar beside a note, `base` the panel behind a tilted cover and `rule`
 * the stars a rating did not earn.
 */
export interface CardColours {
  readonly body: string;
  readonly text: string;
  readonly muted: string;
  readonly primary: string;
  readonly base: string;
  readonly rule: string;
}

/** The default theme's paper scheme in light mode, for a theme that declares no scheme. */
export const FALLBACK_CARD_COLOURS: CardColours = {
  body: '#faf7f2',
  text: '#1c1917',
  muted: '#534c46',
  primary: '#8c2f1f',
  base: '#f3eee5',
  rule: '#e4dccf',
};

const PARTS = ['body', 'text', 'muted', 'primary', 'base', 'rule'] as const;

/**
 * A card's colours from a colour scheme's light-mode tokens, keyed without
 * the `--color-` prefix the way `colorTokens` keys them. A token that is
 * missing, or written in a form not read here, takes the fallback colour for
 * that part; no tokens at all take the whole fallback palette.
 */
export function cardColours(tokens: ReadonlyMap<string, string> | undefined): CardColours {
  const colours = { ...FALLBACK_CARD_COLOURS };
  if (tokens === undefined) return colours;
  for (const part of PARTS) {
    const hex = resolve(tokens, part, 0);
    if (hex !== undefined) colours[part] = hex;
  }
  return colours;
}

const VARIABLE = /^var\(\s*--color-([\w-]+)\s*(?:,\s*(.+))?\)$/i;

function resolve(
  tokens: ReadonlyMap<string, string>,
  name: string,
  depth: number,
): string | undefined {
  const value = tokens.get(name);
  return value === undefined || depth > 8 ? undefined : hexOf(tokens, value.trim(), depth);
}

function hexOf(
  tokens: ReadonlyMap<string, string>,
  value: string,
  depth: number,
): string | undefined {
  const variable = VARIABLE.exec(value);
  if (variable) {
    const [, name = '', fallback] = variable;
    return (
      resolve(tokens, name, depth + 1) ??
      (fallback === undefined ? undefined : hexOf(tokens, fallback.trim(), depth + 1))
    );
  }
  const rgb = srgbOf(value);
  return rgb === undefined ? undefined : `#${rgb.map(byteHex).join('')}`;
}

type Rgb = readonly [number, number, number];

const FUNCTION = /^(rgba?|hsla?|oklch|oklab)\(\s*([^)]*)\)$/i;

/** A CSS colour as sRGB channels from 0 to 1, or `undefined` for a form not read here. */
function srgbOf(value: string): Rgb | undefined {
  if (value.startsWith('#')) return hexChannels(value.slice(1));
  const call = FUNCTION.exec(value);
  if (!call) return undefined;
  const [, name = '', body = ''] = call;
  const args = body
    .split(/[\s,/]+/)
    .filter((part) => part !== '')
    .slice(0, 3);
  if (args.length < 3) return undefined;
  const [first = '', second = '', third = ''] = args;

  switch (name.toLowerCase()) {
    case 'rgb':
    case 'rgba':
      return all([channel(first, 255), channel(second, 255), channel(third, 255)]);
    case 'hsl':
    case 'hsla': {
      const hue = degrees(first);
      const saturation = number(second, 100);
      const lightness = number(third, 100);
      if (hue === undefined || saturation === undefined || lightness === undefined)
        return undefined;
      return hslToRgb(hue, saturation, lightness);
    }
    case 'oklch': {
      const lightness = number(first, 1);
      const chroma = number(second, 0.4);
      const hue = degrees(third);
      if (lightness === undefined || chroma === undefined || hue === undefined) return undefined;
      const radians = (hue * Math.PI) / 180;
      return oklabToRgb(lightness, chroma * Math.cos(radians), chroma * Math.sin(radians));
    }
    default: {
      const lightness = number(first, 1);
      const a = number(second, 0.4);
      const b = number(third, 0.4);
      if (lightness === undefined || a === undefined || b === undefined) return undefined;
      return oklabToRgb(lightness, a, b);
    }
  }
}

function hexChannels(digits: string): Rgb | undefined {
  if (!/^[\da-f]+$/i.test(digits)) return undefined;
  const pairs =
    digits.length === 3 || digits.length === 4
      ? [...digits.slice(0, 3)].map((digit) => digit + digit)
      : digits.length === 6 || digits.length === 8
        ? [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6)]
        : undefined;
  if (pairs === undefined) return undefined;
  return all(pairs.map((pair) => Number.parseInt(pair, 16) / 255));
}

/** A number as written, with a percentage read as a share of `whole`. */
function number(written: string, whole: number): number | undefined {
  const match = /^(-?[\d.]+(?:e-?\d+)?)(%?)$/i.exec(written);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  return match[2] === '%' ? (value / 100) * whole : value;
}

/** An rgb() channel, 0 to 255 or a percentage, scaled to 0 to 1. */
function channel(written: string, scale: number): number | undefined {
  const value = number(written, scale);
  return value === undefined ? undefined : value / scale;
}

function degrees(written: string): number | undefined {
  const match = /^(-?[\d.]+)(deg|turn|rad|grad)?$/i.exec(written);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  switch (match[2]?.toLowerCase()) {
    case 'turn':
      return value * 360;
    case 'rad':
      return (value * 180) / Math.PI;
    case 'grad':
      return value * 0.9;
    default:
      return value;
  }
}

function all(channels: readonly (number | undefined)[]): Rgb | undefined {
  const [r, g, b] = channels;
  return r === undefined || g === undefined || b === undefined ? undefined : [r, g, b];
}

function hslToRgb(hue: number, saturation: number, lightness: number): Rgb {
  const s = saturation / 100;
  const l = lightness / 100;
  const at = (n: number): number => {
    const k = (n + hue / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [at(0), at(8), at(4)];
}

function oklabToRgb(lightness: number, a: number, b: number): Rgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function gamma(linear: number): number {
  return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
}

function byteHex(value: number): string {
  const byte = Math.round(Math.min(1, Math.max(0, value)) * 255);
  return byte.toString(16).padStart(2, '0');
}

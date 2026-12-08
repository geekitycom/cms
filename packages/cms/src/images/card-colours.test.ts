import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { FALLBACK_CARD_COLOURS, cardColours } from './card-colours.ts';

describe('the colours a share card is drawn in', () => {
  it('are the scheme tokens when they are hex', () => {
    const colours = cardColours(
      new Map([
        ['body', '#f4f7fb'],
        ['text', '#161b20'],
        ['muted', '#4b4f54'],
        ['primary', '#0f4e94'],
        ['base', '#edf1f6'],
        ['rule', '#dadee3'],
      ]),
    );
    assert.deepEqual(colours, {
      body: '#f4f7fb',
      text: '#161b20',
      muted: '#4b4f54',
      primary: '#0f4e94',
      base: '#edf1f6',
      rule: '#dadee3',
    });
  });

  it('are the fallback palette when the theme declares no scheme', () => {
    assert.deepEqual(cardColours(undefined), FALLBACK_CARD_COLOURS);
    assert.deepEqual(cardColours(new Map()), FALLBACK_CARD_COLOURS);
  });

  it('turn the CSS colour forms a stylesheet may use into hex', () => {
    const colours = cardColours(
      new Map([
        ['body', '#FFF'],
        ['text', 'rgb(28 25 23)'],
        ['muted', 'rgba(83, 76, 70, 1)'],
        ['primary', 'hsl(0 100% 50%)'],
        ['base', 'oklch(62.8% 0.2577 29.23)'],
        ['rule', 'oklab(0.4520 -0.0325 -0.3115)'],
      ]),
    );
    assert.deepEqual(colours, {
      body: '#ffffff',
      text: '#1c1917',
      muted: '#534c46',
      primary: '#ff0000',
      base: '#ff0000',
      rule: '#0000ff',
    });
  });

  it('follow a token that names another', () => {
    const colours = cardColours(
      new Map([
        ['accent', '#123456'],
        ['primary', 'var(--color-accent)'],
      ]),
    );
    assert.equal(colours.primary, '#123456');
  });

  it('fall back one by one for a token missing or in a form not read', () => {
    const colours = cardColours(
      new Map([
        ['body', '#000000'],
        ['primary', 'color-mix(in srgb, red, blue)'],
      ]),
    );
    assert.equal(colours.body, '#000000');
    assert.equal(colours.primary, FALLBACK_CARD_COLOURS.primary);
    assert.equal(colours.text, FALLBACK_CARD_COLOURS.text);
  });
});

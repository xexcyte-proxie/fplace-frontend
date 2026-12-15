import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND_COLORS } from './brand-colors';

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = '#ffffff';
const APP_BG = '#f0ece7';
const styles = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

describe('brand palette', () => {
  it('keeps the logo orange exactly as in the brand kit', () => {
    expect(BRAND_COLORS.orange).toBe('#e07932');
    const rgb = BRAND_COLORS.orangeRgb.split(' ').map(Number);
    expect(rgb).toEqual([0xe0, 0x79, 0x32]);
  });

  it('mirrors the TS palette in the CSS variables', () => {
    const vars: Record<string, string> = {
      '--brand-orange': BRAND_COLORS.orange,
      '--brand-orange-rgb': BRAND_COLORS.orangeRgb,
      '--brand-orange-pressed': BRAND_COLORS.orangePressed,
      '--brand-orange-ink': BRAND_COLORS.orangeInk,
      '--brand-orange-tint': BRAND_COLORS.orangeTint,
    };
    for (const [name, value] of Object.entries(vars)) {
      expect(styles).toContain(`${name}: ${value};`);
    }
  });

  it('darkens buttons when pressed without leaving the brand hue', () => {
    expect(luminance(BRAND_COLORS.orangePressed)).toBeLessThan(luminance(BRAND_COLORS.orange));
    expect(contrast(BRAND_COLORS.orangePressed, WHITE)).toBeGreaterThan(contrast(BRAND_COLORS.orange, WHITE));
  });

  it('meets WCAG AA for orange text on the app background and on white', () => {
    expect(contrast(BRAND_COLORS.orangeInk, APP_BG)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(BRAND_COLORS.orangeInk, WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps white on the brand orange at the 3:1 large-text/graphics level', () => {
    // Design decision: buttons keep the exact brand orange with white labels.
    expect(contrast(BRAND_COLORS.orange, WHITE)).toBeGreaterThanOrEqual(3);
  });

  it('puts primary buttons on the exact brand orange with white labels', () => {
    const rule = [...styles.matchAll(/\.location-dialog-primary \{[^}]*\}/g)]
      .map((match) => match[0])
      .find((body) => body.includes('background:'))!;
    expect(rule).toContain('background: var(--brand-orange);');
    expect(rule).toContain('color: #ffffff');
  });

  it('no longer uses the old orange or stray Tailwind oranges in app styles', () => {
    const css = [
      styles,
      ...['first-visit-venue-screen', 'venue-feed', 'navigate-hub-screen', 'returning-home-screen',
        'settings-screen', 'product-tour', 'desktop', 'ar-navigation-screen'].map(name =>
        readFileSync(new URL(`./styles/${name}.css`, import.meta.url), 'utf8')),
    ].join('\n');
    expect(css).not.toMatch(/rgba\(224,\s*122,\s*51/);
    expect(css).not.toMatch(/#e07a33|#ea580c|#c2410c|#9a3412/i);
  });
});

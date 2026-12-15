/**
 * fplaces brand palette: the single source for brand colours used from code.
 * styles.css mirrors these as --brand-* variables (a test keeps them in sync).
 *
 * - orange: the logo colour. Logo, brand surfaces (splash, loaders), primary
 *   buttons and badges (white labels, by design decision), icons and
 *   selection marks. White on it is 3:1 — below WCAG AA for body-size text.
 * - orangePressed: hover/pressed state of brand-orange buttons.
 * - orangeInk: orange text and small marks on light backgrounds
 *   (4.7:1 on the app background, 5.5:1 on white).
 * - orangeTint: soft fills, halos and highlights behind brand content.
 */
export const BRAND_COLORS = {
  orange: '#e07932',
  orangeRgb: '224 121 50',
  orangePressed: '#c7631e',
  orangeInk: '#a45219',
  orangeTint: '#f6d7c2',
} as const;

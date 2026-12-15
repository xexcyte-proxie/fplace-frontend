/**
 * The official fplaces logo (public/brand, from the brand kit). One place for the
 * files and their proportions, so every screen uses the same artwork.
 *
 * - mark: the "f" symbol alone, for small or repeated spots (toasts, loaders).
 * - horizontal: mark + wordmark side by side, for headers and navigation.
 * - vertical: mark above the wordmark, for the splash screen.
 *
 * Orange artwork goes on light surfaces, white artwork on the brand orange.
 */
const LOGOS = {
  mark: { src: '/brand/fplaces-mark.svg', ratio: 151.86 / 216 },
  'mark-white': { src: '/brand/fplaces-mark-white.svg', ratio: 151.86 / 216 },
  horizontal: { src: '/brand/fplaces-logo-horizontal.svg', ratio: 840.33 / 216.78 },
  'horizontal-white': { src: '/brand/fplaces-logo-horizontal-white.svg', ratio: 840.33 / 216.78 },
  'vertical-white': { src: '/brand/fplaces-logo-vertical-white.svg', ratio: 637.48 / 442.92 },
} as const;

export type BrandLogo = keyof typeof LOGOS;

export function brandLogoSrc(logo: BrandLogo): string {
  return LOGOS[logo].src;
}

/**
 * An <img> of the logo at `height` CSS pixels (width follows the artwork's ratio,
 * so the layout never shifts while it loads). `label` names it for screen readers;
 * omit it where the logo sits next to the same name or is purely decorative.
 */
export function renderBrandLogo(logo: BrandLogo, options: { height: number; className?: string; label?: string }): string {
  const { src, ratio } = LOGOS[logo];
  const width = Math.round(options.height * ratio);
  const alt = options.label ?? '';
  const hidden = alt ? '' : ' aria-hidden="true"';
  const className = options.className ? ` class="${options.className}"` : '';
  return `<img${className} src="${src}" alt="${alt}"${hidden} width="${width}" height="${options.height}" decoding="async" draggable="false" />`;
}

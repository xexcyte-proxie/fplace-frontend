import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { brandLogoSrc, renderBrandLogo, type BrandLogo } from './brand';
import { renderMapBootOverlay } from './map-boot-overlay';
import { renderOnboardingScreen } from './onboarding-screen';

const publicFile = (src: string) => new URL(`../../public${src}`, import.meta.url);
const LOGOS: BrandLogo[] = ['mark', 'mark-white', 'horizontal', 'horizontal-white', 'vertical-white'];

describe('official fplaces logo', () => {
  it.each(LOGOS)('ships %s from the brand kit, in the brand orange or white', logo => {
    const file = publicFile(brandLogoSrc(logo));
    expect(existsSync(file)).toBe(true);
    const svg = readFileSync(file, 'utf8');
    expect(svg).toMatch(logo.endsWith('white') ? /fill="#ffffff"/ : /fill="#e07932"/);
  });

  it('keeps the artwork proportions so layout never shifts while it loads', () => {
    expect(renderBrandLogo('horizontal', { height: 34 })).toContain('width="132" height="34"');
    expect(renderBrandLogo('mark', { height: 36 })).toContain('width="25" height="36"');
  });

  it('is named for screen readers only where it stands in for the name', () => {
    expect(renderBrandLogo('horizontal', { height: 20, label: 'fplaces' })).toContain('alt="fplaces"');
    expect(renderBrandLogo('mark', { height: 20 })).toMatch(/alt="" aria-hidden="true"/);
  });

  it('appears on the welcome screen and the map loader', () => {
    expect(renderOnboardingScreen({ guestAccessAllowed: true, authLoading: false })).toContain('/brand/fplaces-logo-horizontal.svg');
    expect(renderMapBootOverlay({ mapStatus: 'loading', loadingMessage: '' })).toContain('/brand/fplaces-mark-white.svg');
  });

  it('draws the pre-JS splash inline, matching the app splash artwork', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const splash = html.slice(html.indexOf('<div id="splash-static"'), html.indexOf('<div id="app">'));
    const kit = readFileSync(publicFile(brandLogoSrc('vertical-white')), 'utf8');
    const firstPath = kit.match(/<path d="([^"]+)"/)![1];
    expect(splash).toContain(firstPath);
    expect(splash).not.toContain('<img'); // Nothing to download before it shows.
    expect(html).toContain('<meta name="theme-color" content="#e07932" />');
    expect(html).toContain('/brand/fplaces-social-card.png');
  });
});

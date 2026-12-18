import { describe, expect, it } from 'vitest';
import { shouldShowLogOverlay } from './log-overlay';

describe('LOG button visibility', () => {
  it('is hidden by default', () => {
    expect(shouldShowLogOverlay('')).toBe(false);
    expect(shouldShowLogOverlay('?venue=2')).toBe(false);
    expect(shouldShowLogOverlay('?log=0')).toBe(false);
  });

  it('shows only when the URL asks for it', () => {
    expect(shouldShowLogOverlay('?log=1')).toBe(true);
    expect(shouldShowLogOverlay('?venue=2&log=true')).toBe(true);
  });
});

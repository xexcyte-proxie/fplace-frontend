/**
 * Experimental AR person occlusion switch. Opening the app with
 * ?ar-occlusion=1 (or =debug) turns it on for this device; =0 turns it off.
 * The AR page (same origin, /ar/) reads the same localStorage key in config.js.
 */
export const AR_PERSON_OCCLUSION_KEY = 'fplaces.ar.personOcclusion';
const PARAM = 'ar-occlusion';

type Storage = Pick<globalThis.Storage, 'setItem' | 'removeItem'>;
type History = Pick<globalThis.History, 'replaceState' | 'state'>;

/** Returns the new setting, or null when the URL had no switch. */
export function applyArPersonOcclusionParam(
  href: string,
  storage: Storage | undefined,
  history: History | undefined,
): 'on' | 'debug' | 'off' | null {
  const url = new URL(href);
  const value = url.searchParams.get(PARAM);
  if (value === null) return null;
  const setting = value === 'debug' ? 'debug' : ['1', 'on', 'true'].includes(value) ? 'on' : 'off';
  try {
    if (setting === 'off') storage?.removeItem(AR_PERSON_OCCLUSION_KEY);
    else storage?.setItem(AR_PERSON_OCCLUSION_KEY, setting);
  } catch {
    // Storage blocked (private mode): the switch just does not stick.
  }
  url.searchParams.delete(PARAM);
  history?.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return setting;
}

/**
 * Security headers for the deployed app (Vercel output; mirrored in public/_headers).
 *
 * Enforced now: rules that cannot affect the map, AR, Google sign-in or the API -
 * other sites may not embed the app, no plugins, no <base> or form-target hijacking.
 *
 * Report-only: the full script/connection policy. Browsers report what it WOULD block
 * (console, and the app logs each one once as "[fplaces] CSP report-only: ...") without
 * blocking anything. When a full real session (sign-in, venue, map, navigation, AR,
 * feed with images) shows no reports, rename the header to Content-Security-Policy.
 *
 * Expected and harmless: one "script-src eval" report from zod (a library dependency),
 * which tries `new Function("")` once to see if it may speed itself up and quietly
 * falls back when it may not.
 */
export const ENFORCED_CSP = [
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join('; ');

/** @param {string} [wsOrigin] live-updates socket origin, e.g. wss://api.fplaces.com */
export function reportOnlyCsp(wsOrigin = 'wss://api.fplaces.com') {
  return [
    "default-src 'self'",
    // AR: three.js from jsDelivr and the WebAssembly engine; Google sign-in script.
    "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://accounts.google.com/gsi/client",
    // Inline style attributes are used throughout the UI.
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    // Post images and avatars can come from any HTTPS storage.
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' https://*.mappedin.com ${wsOrigin} https://api.ipify.org https://cdn.jsdelivr.net https://accounts.google.com/gsi/ data: blob:`,
    "worker-src 'self' blob:",
    "frame-src 'self' https://accounts.google.com/gsi/",
    "media-src 'self' blob:",
    "manifest-src 'self'",
    ENFORCED_CSP,
  ].join('; ');
}

/** @param {{ wsOrigin?: string }} [options] */
export function securityHeaders(options = {}) {
  return {
    'Content-Security-Policy': ENFORCED_CSP,
    'Content-Security-Policy-Report-Only': reportOnlyCsp(options.wsOrigin),
    // Older browsers that ignore frame-ancestors.
    'X-Frame-Options': 'SAMEORIGIN',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
  };
}

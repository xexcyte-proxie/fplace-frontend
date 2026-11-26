import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs build script
import { ENFORCED_CSP, securityHeaders } from './security-headers.mjs';

describe('security headers', () => {
  it('enforces only rules that cannot affect the map, AR or sign-in', () => {
    expect(ENFORCED_CSP).toBe("frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'");
  });
  it('allows what the app is known to load in the report-only policy', () => {
    const policy: string = securityHeaders({ wsOrigin: 'wss://api.example.test' })['Content-Security-Policy-Report-Only'];
    for (const source of ['https://cdn.jsdelivr.net', 'https://*.mappedin.com', 'wss://api.example.test', 'https://accounts.google.com/gsi/client', "'wasm-unsafe-eval'", 'blob:']) {
      expect(policy).toContain(source);
    }
  });
  it('public/_headers carries the same policies', () => {
    const file = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
    const headers = securityHeaders();
    for (const name of ['Content-Security-Policy', 'Content-Security-Policy-Report-Only', 'X-Frame-Options']) {
      expect(file).toContain(`  ${name}: ${headers[name]}\n`);
    }
  });
});

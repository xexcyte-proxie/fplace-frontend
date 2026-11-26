import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_REQUEST_TIMEOUT_MS, ApiTimeoutError, apiRequest } from './api-client';
import { tokenLocalDatasource } from './token-local-datasource';

/** A fetch that never answers until its signal aborts. */
const hangingFetch = () => vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
}));

beforeEach(() => {
  vi.useFakeTimers();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  tokenLocalDatasource.save({ access: 'access', refresh: 'refresh' });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('API request timeout', () => {
  it('gives up after the deadline with a retryable message instead of hanging', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const request = apiRequest('/api/venues/', { auth: true });
    const outcome = expect(request).rejects.toBeInstanceOf(ApiTimeoutError);
    await vi.advanceTimersByTimeAsync(API_REQUEST_TIMEOUT_MS);
    await outcome;
    await expect(request).rejects.toThrow(/connection is slow/);
  });

  it('answers normally when the server replies in time', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 })));
    await expect(apiRequest('/api/venues/')).resolves.toEqual({ ok: true });
  });

  it('keeps the user signed in when the token refresh cannot reach the server', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Expired' }), { status: 401 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetch);
    await expect(apiRequest('/api/venues/', { auth: true })).rejects.toBeInstanceOf(ApiTimeoutError);
    expect(tokenLocalDatasource.getRefreshToken()).toBe('refresh');
  });

  it('still signs the user out when the server rejects the refresh token', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Expired' }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Token is invalid' }), { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    await expect(apiRequest('/api/venues/', { auth: true })).rejects.toThrow();
    expect(tokenLocalDatasource.getRefreshToken()).toBeNull();
  });
});

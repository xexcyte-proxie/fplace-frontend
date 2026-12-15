import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachedRequest, clearCachedRequests } from './request-cache';

afterEach(() => clearCachedRequests());

describe('cachedRequest', () => {
  it('shares one request between callers asking at the same time', async () => {
    let resolve!: (v: string) => void;
    const load = vi.fn(() => new Promise<string>(r => { resolve = r; }));
    const a = cachedRequest('k', 1000, load); const b = cachedRequest('k', 1000, load);
    resolve('x');
    expect(await a).toBe('x'); expect(await b).toBe('x');
    expect(load).toHaveBeenCalledOnce();
  });

  it('reuses a result until it is older than the TTL', async () => {
    let now = 0; const load = vi.fn(async () => now);
    await cachedRequest('k', 1000, load, () => now);
    now = 999; expect(await cachedRequest('k', 1000, load, () => now)).toBe(0);
    now = 1000; expect(await cachedRequest('k', 1000, load, () => now)).toBe(1000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never caches a failure: the next call retries', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('ok');
    await expect(cachedRequest('k', 1000, load)).rejects.toThrow('offline');
    expect(await cachedRequest('k', 1000, load)).toBe('ok');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('clears by key prefix', async () => {
    const load = vi.fn(async () => 1);
    await cachedRequest('auth:a', 1000, load); await cachedRequest('forum:b', 1000, load);
    clearCachedRequests('auth:');
    await cachedRequest('auth:a', 1000, load); await cachedRequest('forum:b', 1000, load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('a clear during flight does not let the old request repopulate the cache', async () => {
    let resolve!: (v: number) => void;
    const slow = vi.fn(() => new Promise<number>(r => { resolve = r; }));
    const first = cachedRequest('k', 1000, slow);
    clearCachedRequests();
    const fresh = vi.fn(async () => 2);
    expect(await cachedRequest('k', 1000, fresh)).toBe(2);
    resolve(1); await first;
    expect(await cachedRequest('k', 1000, fresh)).toBe(2);
    expect(fresh).toHaveBeenCalledOnce();
  });
});

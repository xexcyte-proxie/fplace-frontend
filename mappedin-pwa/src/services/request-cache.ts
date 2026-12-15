/**
 * Reuse a recent GET result for `ttlMs`, and share one request between callers
 * that ask at the same time. Failures are never cached, so the next call retries.
 *
 * Startup used to ask the server for the same lists several times in a row (each
 * ~1 s from Nigeria to the API in us-east-1); see the 15 Dec field log.
 */
interface Entry {
  promise: Promise<unknown>;
  settledAt: number | null; // null while in flight
}

const entries = new Map<string, Entry>();

export function cachedRequest<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  now: () => number = () => Date.now(),
): Promise<T> {
  const existing = entries.get(key);
  if (existing && (existing.settledAt == null || now() - existing.settledAt < ttlMs)) {
    return existing.promise as Promise<T>;
  }
  const entry: Entry = { promise: Promise.resolve(), settledAt: null };
  entry.promise = load().then(
    (value) => {
      if (entries.get(key) === entry) entry.settledAt = now();
      return value;
    },
    (error: unknown) => {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    },
  );
  entries.set(key, entry);
  return entry.promise as Promise<T>;
}

/** Forget cached results whose key starts with `prefix` (all of them when omitted). */
export function clearCachedRequests(prefix = ''): void {
  for (const key of [...entries.keys()]) {
    if (key.startsWith(prefix)) entries.delete(key);
  }
}

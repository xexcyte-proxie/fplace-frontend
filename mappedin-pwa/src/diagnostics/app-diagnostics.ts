import { PhysicalWalkRecorder } from '../position/physical-walk/recorder';
import { installArRelay, type ArMetrics } from '../position/physical-walk/ar-relay';
import { arChannel } from '../position/ar-channel';
import type { AppState } from '../types';

/**
 * One diagnostics log for the whole app session: app milestones, state changes,
 * errors, page timing, network, the 2D <-> AR channel in both directions and the
 * AR iframe's own telemetry. The physical walk writes into the same log, so a
 * single copied report (LOG overlay > Copy) covers everything.
 */

function hasDom(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export const appDiagnostics = new PhysicalWalkRecorder(8000);

/** Milliseconds since the page started, for "how long after open" questions. */
const sinceStart = () => Math.round(typeof performance !== 'undefined' ? performance.now() : 0);

/** Record an app milestone, e.g. appEvent('map.3d-ready', { durationMs }). */
export function appEvent(name: string, data: Record<string, unknown> = {}): void {
  if (!hasDom()) return;
  appDiagnostics.record(`app.${name}`, { ...data, sinceStartMs: sinceStart() }, Date.now());
}

/** True when the physical walk should share the app log rather than keep its own (tests have no DOM). */
export function shareAppDiagnostics(): boolean {
  return hasDom();
}

let latestAr: { metrics: ArMetrics; at: number } | null = null;

/** The AR iframe's most recent metrics, if they arrived in the last 3 seconds. */
export function latestArMetrics(): ArMetrics | null {
  return latestAr && Date.now() - latestAr.at < 3000 ? latestAr.metrics : null;
}

// ---- App state ---------------------------------------------------------------

const TRACKED_FIELDS = [
  'startupReady', 'onboardingComplete', 'authStep', 'authLoading', 'activeTab', 'navigateView', 'homeExperience',
  'mapStatus', 'loadingMessage', 'selectedVenueId', 'venueSwitchStatus', 'locationPermission', 'locationGateLoading',
  'blueDotStatus', 'isSearching', 'isCalculatingRoute', 'routeNotFound', 'arPresentation', 'arRouteSetupActive',
  'guestContinueLoading', 'guestArGateLoading', 'profileEditSaving', 'notificationsLoading', 'routeSimulating',
  'arrivalDialogOpen', 'walkStopReason', 'mapLanguageCode',
] as const;

type Watched = { key: string; value: (state: AppState) => unknown };

const WATCHED: Watched[] = [
  ...TRACKED_FIELDS.map((key): Watched => ({ key, value: (state) => loggable(state[key as keyof AppState]) })),
  { key: 'authUser', value: (state) => (state.authUser ? 'signed-in' : 'signed-out') },
  { key: 'route', value: (state) => (state.route ? `route ${Math.round(state.route.distanceMeters ?? 0)}m` : null) },
  { key: 'mapError', value: (state) => (state.mapError ? state.mapError.slice(0, 160) : null) },
  { key: 'toast', value: (state) => (state.toast ? state.toast.slice(0, 160) : null) },
];

function loggable(value: unknown): unknown {
  if (value == null) return null;
  return typeof value === 'number' || typeof value === 'boolean' ? value : String(value).slice(0, 160);
}

/**
 * Log each change of a watched state field with how long the previous value
 * lasted, so the report shows e.g. how long the map spent "loading".
 */
export function trackAppState(subscribe: (listener: (state: AppState) => void) => () => void): () => void {
  if (!hasDom()) return () => {};
  const last = new Map<string, { value: unknown; at: number }>();
  return subscribe((state) => {
    const at = Date.now();
    for (const field of WATCHED) {
      const value = field.value(state);
      const previous = last.get(field.key);
      if (previous && Object.is(previous.value, value)) continue;
      last.set(field.key, { value, at });
      // A field's empty starting value is not worth an event.
      if (!previous && (value === null || value === false || value === '')) continue;
      appDiagnostics.record('app.state', {
        field: String(field.key),
        value,
        previous: previous ? loggable(previous.value) : null,
        durationMs: previous ? at - previous.at : null,
        sinceStartMs: sinceStart(),
      }, at);
    }
  });
}

// ---- System capture ------------------------------------------------------------

const describe = (value: unknown) => {
  if (value instanceof Error) return `${value.name}: ${value.message}`.slice(0, 300);
  if (value && typeof value === 'object') {
    // Logged details (e.g. appWarn's data object) would otherwise read "[object Object]".
    try {
      return JSON.stringify(value).slice(0, 300);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value).slice(0, 300);
};

/** Same-origin paths only, without query strings (they can carry tokens). */
function safePath(url: string): string {
  try {
    const parsed = new URL(url, window.location.href);
    return `${parsed.origin === window.location.origin ? '' : parsed.host}${parsed.pathname}`.slice(0, 160);
  } catch {
    return 'unparsable-url';
  }
}

const SLOW_REQUEST_MS = 800;
const SLOW_DOWNLOAD_MS = 1500;
const FREEZE_MS = 200;

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
}

let systemInstalled = false;

/**
 * Capture page-level events into the app log, once per page: errors, console
 * warnings, visibility, connectivity, page timing and paints, freezes, slow
 * downloads, slow or failed requests, and both sides of the 2D <-> AR channel.
 */
export function installSystemDiagnostics(): void {
  if (systemInstalled || !hasDom()) return;
  systemInstalled = true;
  const now = () => Date.now();
  const record = (type: string, data: Record<string, unknown>) =>
    appDiagnostics.record(type, { ...data, sinceStartMs: sinceStart() }, now());

  window.addEventListener('error', (event) => record('system.error', {
    message: describe(event.error ?? event.message),
    errorSource: String(event.filename ?? '').split('/').pop() ?? '',
    line: event.lineno,
    column: event.colno,
  }));
  window.addEventListener('unhandledrejection', (event) =>
    record('system.unhandled-rejection', { message: describe(event.reason) }));
  document.addEventListener('visibilitychange', () =>
    record('system.visibility', { visibility: document.visibilityState }));
  window.addEventListener('online', () => record('system.network', { online: true }));
  window.addEventListener('offline', () => record('system.network', { online: false }));

  for (const level of ['warn', 'error'] as const) {
    const original = console[level];
    let inside = false;
    console[level] = (...args: unknown[]) => {
      if (!inside) {
        inside = true;
        try {
          record(`console.${level}`, { level, message: args.map(describe).join(' ').slice(0, 300) });
        } finally {
          inside = false;
        }
      }
      original.apply(console, args);
    };
  }

  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  record('app.page-open', {
    standalone: window.matchMedia?.('(display-mode: standalone)').matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    effectiveType: connection?.effectiveType ?? null,
    downlinkMbps: connection?.downlink ?? null,
    online: navigator.onLine,
    visibility: document.visibilityState,
  });

  const pageTiming = () => {
    const nav = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
    if (!nav) return;
    record('app.page-timing', {
      ttfbMs: Math.round(nav.responseStart),
      domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
      loadMs: Math.round(nav.loadEventEnd),
      transferKb: Math.round((nav.transferSize ?? 0) / 1024),
      type: nav.type,
    });
  };
  if (document.readyState === 'complete') setTimeout(pageTiming, 0);
  else window.addEventListener('load', () => setTimeout(pageTiming, 0), { once: true });

  const observe = (type: string, onEntry: (entry: PerformanceEntry) => void) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({ type, buffered: true });
    } catch {
      /* Entry type not supported by this browser. */
    }
  };
  observe('paint', (entry) => {
    if (entry.name === 'first-contentful-paint') record('app.first-paint', { fcpMs: Math.round(entry.startTime) });
  });
  // Largest paint keeps updating until the user interacts; report it when the
  // page is hidden or after 15 s, whichever comes first.
  let largestPaintMs = 0;
  observe('largest-contentful-paint', (entry) => {
    largestPaintMs = Math.round(entry.startTime);
  });
  document.addEventListener('visibilitychange', () => {
    if (largestPaintMs && document.visibilityState === 'hidden') {
      record('app.largest-paint', { lcpMs: largestPaintMs });
      largestPaintMs = 0;
    }
  });
  setTimeout(() => {
    if (largestPaintMs) {
      record('app.largest-paint', { lcpMs: largestPaintMs });
      largestPaintMs = 0;
    }
  }, 15000);
  observe('longtask', (entry) => {
    if (entry.duration >= FREEZE_MS) record('app.freeze', { durationMs: Math.round(entry.duration), name: entry.name });
  });
  observe('resource', (entry) => {
    const resource = entry as PerformanceResourceTiming;
    if (resource.initiatorType === 'fetch' || resource.initiatorType === 'xmlhttprequest') return; // Timed below.
    if (resource.duration < SLOW_DOWNLOAD_MS) return;
    record('app.slow-download', {
      path: safePath(resource.name),
      durationMs: Math.round(resource.duration),
      transferKb: Math.round((resource.transferSize ?? 0) / 1024),
      cached: resource.transferSize === 0 && resource.decodedBodySize > 0,
      initiator: resource.initiatorType,
    });
  });

  // Time every request: slow or failed ones are logged, fast ones only counted.
  const originalFetch = window.fetch?.bind(window);
  if (originalFetch) {
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const startedAt = performance.now();
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
      try {
        const response = await originalFetch(input, init);
        const durationMs = Math.round(performance.now() - startedAt);
        if (!response.ok || durationMs >= SLOW_REQUEST_MS) {
          record(response.ok ? 'net.slow' : 'net.failed', {
            path: safePath(url), method, httpStatus: response.status, durationMs,
          });
        } else {
          appDiagnostics.count('net.ok');
        }
        return response;
      } catch (error) {
        record('net.error', {
          path: safePath(url), method, durationMs: Math.round(performance.now() - startedAt), message: describe(error),
        });
        throw error;
      }
    };
  }

  // 2D <-> AR: telemetry the AR iframe posts, and what the parent side sends.
  installArRelay(appDiagnostics, (metrics) => {
    latestAr = { metrics, at: Date.now() };
  });
  arChannel.setLogger((message, detail) =>
    appDiagnostics.record('ar.channel', { side: 'parent', message, ...detail }, now()));
}

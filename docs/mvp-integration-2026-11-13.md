# MVP integration — 13 November 2026

Integrated into `pwa-mvp` from saved `pwa-demo` at `1f41f6d`, including the local AR work present in the source checkout on 13 November. The source `pwa-demo` checkout and its uncommitted edits are retained.

## Requested features

| Item | Integrated behavior | Main implementation |
| --- | --- | --- |
| 1 | Desktop welcome, authentication, home, map, community, profile, settings and inbox layouts; persistent sidebar; tablet and short-screen adaptations | `mappedin-pwa/src/styles/desktop.css`, `src/ui/desktop-brand.ts`, `src/main.ts`, `src/ui/ui-root.ts` |
| 2 | Desktop venue, floor and section columns use the same selection actions as mobile; one shared catalog loader prevents duplicate spinners | `src/ui/venue-select-screen.ts`, `src/styles/desktop.css` |
| 4 | Real 2D progress is sent atomically to AR. AR consumes accepted metres, independent heading, floor, remaining distance and confirmed arrival; rejects old route/version/sequence packets; does not add distance through time, SLAM or phone rotation | `src/services/map-app.ts`, `src/position/bridge.ts`, `ar-nav/js/route-navigator.js`, `route-bridge.js`, `pathGeometry.js` |
| 5 | Stable facing instructions, uncertainty handling, bounded one-tap alignment, tracking recovery and drift checks | `ar-nav/js/live-guidance.js`, `spatial-alignment.js`, `alignment-request.js`, `live-view-hud.js`, `xr-nav-scene.js` |
| 6 | Ready routes use the existing live movement lifecycle automatically; removed extra Begin action; route reset and permission-wait identity checks remain | `src/services/map-app.ts`, `src/ui/ui-root.ts`, `src/ui/ui-root-events.ts` |
| 7 | Contextual location requests, separate grant versus positioning failures, neutral device/browser recovery help and bounded acquisition | `src/services/location-service.ts`, `src/location/domain/`, `src/ui/location-permission-screen.ts` |
| 8 | Event-driven permission/settings recovery, pending-action continuation, stale-result guards, listener cleanup and no permission polling | `src/services/map-app.ts`, `src/services/location-service.ts`, `src/ui/location-dialog-focus.ts` |
| 9 | Blocking venue-switch feedback, slow-switch messaging, duplicate-request prevention, rollback and previous-map restoration on failure | `src/services/map-app.ts`, `src/ui/ui-root.ts`, `src/ui/first-visit-venue-screen.ts` |
| 10 | Immediate local logout; late refresh/logout cannot overwrite a newer sign-in; a newer session can log out while an old logout is pending | `src/services/map-app.ts`, `src/auth/data/auth-repository-impl.ts`, `src/auth/data/datasources/api-client.ts` |
| 11 | Registration and login trim and lowercase emails while preserving other submitted fields | `src/auth/data/datasources/auth-remote-datasource.ts` |
| 13 | Vote counts and controls update in place; category images, feed scroll and focus remain intact | `src/ui/social-upvote-patch.ts`, `src/ui/ui-root.ts` |
| 14 | Help-category display text is Alerts in feeds, tips, settings and terms; backend identifiers remain compatible | `src/ui/venue-feed-data.ts`, `venue-feed-screen.ts`, `settings-data.ts`, `settings-screen.ts` |
| 15 | Shared map/AR arrival styling, long-name wrapping, reduced-motion handling, confirmed arrival persistence, a clean minimized checkmark and keyboard expansion | `src/ui/arrival-dialog.ts`, `src/position/ar-pip-shell.ts`, `ar-nav/css/arrival-dialog.css`, `ar-nav/js/live-view-hud.js` |
| 16 | Shorter tours and navigation copy, AR-introduction opt-out, dismissible AR safety guidance and info reopening with focus restoration | `src/tour/domain/entities.ts`, `src/ui/product-tour.ts`, `ar-nav/js/ar-guidance.js` |
| 17 | Mobile-device checks apply to all PWA AR launch paths and direct AR access; resizing desktop windows does not enable AR | `src/ar/domain/device-access.ts`, `ar-nav/js/mobile-device.js` |
| 18 | Desktop map taps use browser client pixels with canvas bounds checks; automatic search focus is removed | `src/services/map-app.ts`, `src/map/map-tap-screen.ts` |
| 19 | Existing MVP environment-driven Netlify/Vercel proxy, static output, SPA routing and portable AR copying retained and verified; AR syntax/reference validation now runs before builds; application and deployment tests have separate commands | `mappedin-pwa/package.json`, `scripts/check-ar-scripts.mjs`, existing deployment scripts/configuration |

Paths beginning `src/` are relative to `mappedin-pwa/`.

## Preservation of real 2D navigation

No walking-demo controller, transformed GPS injection, demo marker interpolation, demo ETA or sample community repository is installed in the MVP. Its `.env.production`, default map ID `65c0ff7430b94e3fabd5bb8c`, real forum repository and map-marker implementation are retained. Off-site route/AR and posting bypasses remain disabled in production. A selected route does not bypass venue-presence checks. The MVP's first-visit navigation-tab behavior is retained.

The existing position-source selection, live fix/snap validation, route projection, stabilized progress, travelled-path updates, provider start/stop/reuse and credible arrival calculations remain functionally unchanged. AR startup warms heading without starting another position watch when the real provider is already running. Opening or restoring AR does not restart completed navigation or clear its arrival. An AR arrival notification cannot complete an unfinished 2D route.

`parent-live` is the AR consumer contract for the original MVP progress. It does not introduce a new position provider or navigation clock. The existing physical-walk AR packet compatibility remains dormant and regression-tested using a test-only deterministic route fixture; no walking demo is included in the production application.

## Latest local AR work

Included local changes to config, AR CSS/HTML, bootstrap, incremental arrows, HUD, spatial alignment, trail diagnostics and XR scene, plus the new alignment-request and trail-stability scripts. This includes the alignment waiting/busy state, original-tap motion permission request, cancellation and timeout feedback, phone-height control, shorter trail horizon, tracking-settle gate, diagnostic metric-scale evidence, retained trail visibility and optional stationary reference.

Local arrival, alignment, trail-rendering, trail-stability and committed-progress regressions are retained. The committed-progress tests use a test-only fixture instead of importing the excluded walking demo. Config and parent AR build ID match `20261113-mvp-ar-integration-v1`; static script/style URLs are versioned for this integration.

## Verification

- Production TypeScript/Vite/PWA build passes, including AR syntax and local script-reference checks for 45 classic scripts.
- Offline application regression suite: **1,049 tests passed across 159 passing files**, with one skipped file. Four existing capability-dependent tests remain skipped (pointer-DOM camera-follow and real-Three.js frustum coverage).
- Both deployment packaging checks pass for both configured project roots, frontend and AR static assets, environment-specific API proxy override and SPA fallback ordering.
- New real-navigation tests cover exact route/remaining-distance handoff, L-turns, preserved position ownership, no time/heading/GPS-packet advancement, stale-route/version/sequence rejection, floor updates, AR restarts, completed-route preservation, sensor uncertainty and parent-only arrival.
- Existing location recovery, logout/session races, map clicks, venue rollback, community voting, tours, mobile AR eligibility, arrival and trail suites pass.
- The full application suite also attempted live backend tests: 10 tests in 3 suites could not resolve `fplaces-alb-1964416382.us-east-1.elb.amazonaws.com` (`ENOTFOUND`). No live-service pass is claimed.
- In-app Browser initialization failed before connecting because the browser tool reported missing sandbox metadata. No visual browser or physical iPhone/Android pass is claimed.
- Existing large-bundle/third-party annotation warnings remain. No deployment was requested or performed.

Run offline tests from `mappedin-pwa/` with the public MVP test environment:

```sh
VITE_API_URL=http://fplaces-alb-1964416382.us-east-1.elb.amazonaws.com VITE_WS_URL=wss://api.fplaces.com VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 npm run test:unit
npm run build
npm run test:deployment
```

`npm test` retains the live API suites. `npm run test:unit` explicitly excludes those suites; `npm run test:deployment` runs the Node deployment tests separately so Vitest does not misclassify them as empty suites.

Before release, verify desktop and mobile layouts, native permission/settings recovery, physical venue walking, floor transitions, AR tracking interruptions, alignment, minimization/restoration and arrival on actual iPhone and Android devices. These checks require browser/device and backend access unavailable in this session.

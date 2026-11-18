# AR foundational stabilization — implementation record

## Stage 1 scope

Introduce a versioned spatial snapshot alongside the existing navigation snapshot. Keep raw observations, actual provider, projection/residual, committed route point, display point, floor provenance and movement/correction decisions distinct. Preserve existing 2D progress, display, arrival and provider selection behavior.

Use one pure policy in `ar-nav/js/spatial-contract.js`, with TypeScript declarations, in the PWA and classic AR runtime. Add the parent snapshot builder in `mappedin-pwa/src/position/domain/spatial-snapshot.ts` and types in `position/types.ts`. Wire evidence through `services/map-app.ts`, GPS heading metadata and `position/bridge.ts`. Integrate the child through `ar-readiness.js`, `orientation-compass.js`, `spatial-alignment.js`, `xr-nav-scene.js`, `route-navigator.js`, `trail-stability.js`, `live-view-hud.js` and script ordering/build identity.

Automatic and manual calibration must use identical evidence qualification. A manual action may authorize recovery of an invalid registration; it cannot bypass evidence checks. Relative orientation, route tangent and travel course cannot establish geographic facing. Registration survives temporary position degradation while the common policy hides unqualified guidance.

No localization deployment is qualified by provider name, GPS accuracy, a selected map floor, a route seed or a test fixture. Supported integration evidence must identify its venue/floor, source, validity and surveyed error bounds. Without it, the AR camera remains a clearly limited map-access experience. Checkpoint/native/provider deployment selection and physical arrival/correction policy remain decisions for the user; this stage does not invent them.

Verification: pure contract negative/freshness/frame tests; actual child calibration/material tests; parent-child snapshot and stale-route tests; existing 2D route/provider/integration regressions; TypeScript, AR script checks and build/package parity. Device/browser validation is recorded separately and cannot be inferred from unit tests.

## Subsequent stages

2. Route topology and maneuver semantics, transport acceptance and connector association; characterize progress without changing product policy.
3. Session cancellation, ownership, distinct controls and bounded recovery.
4. Extend existing diagnostics with bounded shared sessions and deterministic replay.
5. Refine the existing UI only after readiness/guidance contracts stabilize.
6. Qualify deployment/version/resource boundaries without deleting unconfirmed compatibility paths.

Each stage receives its own scope/update and verification outcome before the next begins. No physical-device or production accuracy result is implied by this record.

## Stage 1 result

Shared evidence contract, parent snapshot and common child readiness/calibration/material gates implemented. Focused AR/position/2D integration suite: 311 passed, one existing skip. Two additional producer/contradictory-packet regressions passed in a 25-test run. TypeScript and 47 classic-script syntax/reference checks passed. No device validation. User confirmed no venue localization method is qualified: spatial guidance remains unavailable. Existing 2D correction/catch-up policy is preserved; observations explicitly report that physical movement is unverified.

## Stage 2 scope

Change `route-geometry.js`, `route-navigator.js` and `live-guidance.js` to use ordered segment tangents and topology for maneuvers, with separate hysteretic phone coaching. Change `floor-transitions.js` to associate each connector with its own maneuver; correct the parent floor orchestrator's distance-to-transition input in `map-app.ts` without promoting display floor to measured evidence. Change `route-services.js`, `route-bridge.js` and `position/bridge.ts` for metadata-preserving duplicate acceptance, state sequencing, delivery IDs, explicit acknowledgment matching and direct acceptance checks. Add route topology/connector/transport tests and update guidance semantics tests. Preserve parent progress/arrival and compatibility consumption.

AR-18 characterization remains 1.2 → 3.6 → 6 metres for repeated displaced fixes: bounded correction, not proven walking. AR-19 parent-live arrival still requires explicit parent completion; proximity and local SLAM cannot latch it. Existing regressions exercise both behaviors.

## Stage 2 result

323 focused tests passed, one existing skip; TypeScript and script syntax passed. Immediate direction now uses ordered segments on the same horizontal distance convention as the parent. Tests include L routes, dense/sparse segments, hairpins, U-turns, loops/crossings and floor boundaries. Each connector retains its instruction. Duplicate geometry preserves accepted progress while metadata advances; old state and mismatched acknowledgments are rejected, and superseded delivery promises settle. No physical-device validation.

## Stage 3 scope and result

Added `session-lifecycle.js` and wired `bootstrap.js`, `camera-start.js`, `fallback-nav.js`, `route-bridge.js`, `route-services.js`, `route-navigator.js`, `lv-chrome.js`, parent `position/bridge.ts` and launch types. Session generations cancel owned timers and asynchronous camera results; retired sessions cannot reactivate. Engine and pipeline polling have deadlines. Session/route/frame/origin ownership gates parent controls; End ends navigation, Back closes Live View preserving 2D, Map minimizes, Done ends completed navigation. Unmeasured child floor changes no longer force a physical floor in the parent. Loaded scripts remain warm. 327 focused tests passed, one existing skip. Hardware XR callbacks and stream shutdown still require device testing.

## Stage 4 scope and result

Extended `trail-diagnostics.js` rather than introducing another recorder. Opt-in capture now includes shared session/route identity, up to four full route revisions, position/floor provenance, heading frames, tracking and lifecycle transitions, registration and world transforms, arrow transforms and progress/arrival inputs. Geometry is serialized once per revision; sampling remains throttled and records remain bounded at 512. `tools/replay-diagnostics.mjs` and recorder replay run the actual pure direction/readiness policy offline. `diagnostic-replay.test.ts` uses the investigation's captured hairpin geometry and reproduces qualified versus relative-heading alignment. Initial Stage 4 suite: 328 passed, one existing skip; no device capture is represented as synthetic replay.

To record explicitly: open Live View, run `FplacesTrailDiagnostics.setEnabled(true)` in its frame, reproduce, then save the string returned by `FplacesTrailDiagnostics.export()`. Replay with `node ar-nav/tools/replay-diagnostics.mjs capture.json`. Exports contain precise location data and remain local unless the user exports/shares them. Replay verifies the recorded software decisions, not camera tracking or physical ground truth.

## Stage 5 scope and result

Changed the existing `index.html`, `ar.css`, `live-view-hud.js`, `alignment-request.js` and decorative animation handling in `incremental-ar-path.js`. One primary card holds the route maneuver or an honest readiness action. Phone coaching is a separate secondary line. A polite announcement region changes on maneuver/status changes rather than every distance tick. Existing arrival focus/Done behavior and 2D/AR styling parity remain covered. Safe-area rules, keyboard focus outlines, landscape sizing, CSS reduced motion and stationary decorative 3D markers are included. Sixteen focused HUD/announcement/arrival/replay checks pass after the semantic changes. Browser connection failed because the browser tool could not initialize its sandbox metadata; no visual, screen-reader or physical-device result is claimed.

## Stage 6 scope

Pin the existing Three 0.160.0 / engine-binary 1.0.0 / XRExtras 1.0.0 loading URLs consistently in HTML and bootstrap. These are software version pins, not a new device compatibility commitment. The publisher declares the two 8th Wall package versions as 1.0.0: [engine manifest](https://raw.githubusercontent.com/8thwall/engine/main/package.json), [XRExtras manifest](https://raw.githubusercontent.com/8thwall/8thwall/main/packages/xrextras/package.json). Qualifying their physical behavior remains pending.

Gate automatic `slam-diagnostics.js` work behind opt-in debug and deduplicate repeated health outcomes. Keep explicit console health helpers usable. Dispose camera-arrow geometry/materials, cancel heading listeners/RAF on park, prevent duplicate scene lighting, stop child GPS, and release session camera/visual resources. Retain the XR8-owned renderer and loaded scripts for warm reuse. Validate actual transported geometry independently of cached route fingerprints, reject unknown protocol versions and invalid geographic bounds, retain explicit legacy ingestion while denying it unqualified spatial guidance. Update all build identities and verify copied source/build assets.

## Deployment and compatibility boundary

The software baseline is HTTPS PWA plus `/ar/` on the same origin, built from this repository and using one build identity. Root Netlify/Vercel configuration and `copy:ar:public` support that layout. The iframe delegates camera/motion capabilities; HTTP Permissions-Policy must permit the intended origin. The HTML meta tag is not a replacement for response headers. CDN engine/chunks must be reachable. No offline camera-tracking capability is promised.

A separately hosted AR origin remains a compatibility path: origin allowlisting, iframe permissions, handshake, acknowledgments, session identifiers and postMessage ingestion are retained. It has not been qualified as a supported deployment; parent direct calls and shared session storage cannot be assumed cross-origin. Native Flutter/legacy simulator/physical-walk ingestion is retained but cannot qualify world guidance from its source name or coordinates. A supported-device/browser/PWA matrix requires product commitment and real-device tests before expanding this baseline.

Protocol v2 binds a session and route identity, monotonically ordered route metadata, delivery-specific acknowledgments and accepted parent progress sequences. `payloadGeometryHash` is recomputed from the transported path/floors/legs/maneuvers/version/time; the existing checksum alone did not verify those bytes. This is accidental-corruption detection, not a cryptographic authenticity scheme. Frame/origin/session ownership supplies the message trust boundary.

## Localization integration and remaining physical dependency

User decision: no venue method is confirmed. Keep unqualified spatial arrows and walking instructions disabled. Preserve 2D correction/catch-up behavior and label corrections; do not reinterpret animation as measured travel.

| Approach | Available architecture and boundary | Requirements and limitations | Current disposition |
| --- | --- | --- | --- |
| Browser GPS | Existing provider retains original time, accuracy and source; map projection is separate. | Indoor accuracy and floor are not established by route snapping or venue proximity. Must measure against venue ground truth. | Continues existing 2D behavior; supplies no automatic AR qualification. |
| Explicit user location/floor confirmation | Contract can represent user-confirmed evidence. | Self-confirmation is not a measured position/facing bound; a map pin or numeric orientation cannot verify registration. | Map-only/limited; rejected by spatial qualification policy. |
| Surveyed checkpoint | Adapter may supply `surveyed-checkpoint` evidence scoped to map/floor, known error limits, coverage and expiry, plus independently verified true-north heading. | Requires surveyed venue coordinates, floor, orientation, maintenance and reacquisition protocol. An ID-only QR provides identity; full pose requires measured target geometry/detection and a surveyed transform. Walking beyond a checkpoint needs a validated propagation/error bound. | Integration contract only; no surveyed assets or visual-pose registration claimed. |
| BLE | Existing proximity provider/beacon mapping can supply coarse observations. | Requires installed/maintained beacon survey and validated estimator. Strongest RSSI is not a continuous precise pose. Web Bluetooth availability and permission flow vary; [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API) marks it limited availability and requires a secure context/permission. | No automatic qualification; no new browser support commitment. |
| IndoorAtlas | Existing adapter expects an injected SDK and venue/floor mapping. Neither is qualified for this venue. | Vendor lists native SDK/plugin/API surfaces in [its documentation](https://docs.indooratlas.com/); this does not establish a drop-in browser SDK. Requires a real supported integration, mapping survey, credentials/configuration, floor mapping, measured coverage and quality bounds. A native bridge may be needed and must be validated. | Boundary accepts `qualified-indoor-provider` evidence only after deployment qualification. |
| Visual target / venue visual positioning | Existing engine can render a registered map; it does not contain a surveyed venue localization system. | Requires target/venue map, pose-to-map transform, detection quality, operating envelope and re-localization evidence. The distributed engine's [documented feature/license boundary](https://8thwall.org/docs/engine/license) includes image targets but excludes VPS/maps; engine tracking alone supplies no geographic venue fix. | Separate deployment project; no fabricated service or survey. |

Only `absolute-heading` registration is implemented: qualified position/floor plus independent, fresh true-north heading of known accuracy, with camera-world yaw and estimated floor height. Automatic and manual flows use the same qualification. Manual re-alignment restores an estimated transform; it is not a physical accuracy certification. Other registration modes must add explicit evidence and tests before they can enable guidance. Temporary position loss hides guidance without discarding valid registration; tracking/world/floor discontinuities invalidate registration.

## Stage 6 result and final verification

Software verification passes with temporary remote-access bypass flags disabled for the test/build command only; environment files were not edited. The ordinary local-environment run retains the audit's two known bypass-related failures (`remoteArEnabled` and remote comment posting). Final counts and exact source/module scope are retained in `ar-foundational-verification-2026-11-14.json`.

The production build passes using `VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 npm run build -- --configLoader runner`. The configuration runner avoids writes into this worktree's shared, read-only dependency directory. TypeScript, classic-script syntax/reference checks and deployment packaging tests pass. AR source, `public/ar` and `dist/ar` match byte for byte. Build identity is `20261114-ar-foundation-v6`. The existing large application bundle warning remains; this stage does not claim measured startup, battery, GPU or thermal performance.

Final hardening also covers matching `route_stop`/`onFlutterStop`, including legacy argument-free native stop only outside a v2 session; explicit session identity is required for v2. Owned End/Done remains ended when parked. Pending route delivery and preload work is cancelled on a new session or close. A fatal XR runtime error cancels work, hides guidance and requires reopening. Parent completion remains authoritative, but unqualified location/destination-floor evidence presents “Route complete”; an inferred floor banner is hidden. Navigation feedback now stays in the existing instruction card, with secondary phone coaching and bounded announcements.

No deployment was performed. No browser visual check or real-device test succeeded in this environment. The investigation artifacts remain unchanged as historical evidence.

## Issue disposition and release boundary

| Disposition | Issues | Meaning |
| --- | --- | --- |
| Deterministic software corrections implemented | AR-02, 03, 04, 06, 07, 08, 09, 10, 11, 12, 13, 15, 16, 24, 30, 31, 32 | Covered by pure contract, protocol, geometry, lifecycle, rendering, diagnostics and regression checks. This is not physical qualification. |
| Guardrails/partial software work, operating-environment validation remains | AR-14, 17, 19, 20, 21, 22, 23, 25, 26, 27, 29 | Compatibility retained; deployment/device support, physical floor, permissions, visual/accessibility and long-session behavior still require validation. |
| Deliberately preserved policy | AR-18 | User chose to preserve 2D catch-up/correction behavior. Snapshots label corrections and never assert independently measured walking. |
| Physical/infrastructure dependency unresolved | AR-01, 05, 33 | No venue localization, measured ground/scale/registration accuracy or real-device acceptance evidence exists. Spatial guidance remains disabled without qualified evidence. |
| Product policy unchanged | AR-28 | Guest-trial charging milestone was not changed; a trial policy decision is still required. |

The next release decision requires an agreed venue localization/registration method, surveyed operating bounds and supported device matrix, followed by retained real-world walk/recovery/arrival/accessibility/performance results. The current result is a tested software foundation with honest limited mode, not production-qualified indoor AR.

Repeatable full verification from `mappedin-pwa/`:

```sh
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 node node_modules/vitest/vitest.mjs run --config vitest.stabilization.config.ts --configLoader runner --no-cache
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 npm run build -- --configLoader runner
npm run test:deployment
```

`vitest.stabilization.config.ts` is an offline unit/integration configuration with its cache in the system temporary directory; it excludes browser e2e tests. The flags disable the existing temporary remote bypasses for these commands. Browser e2e/physical walks remain separate acceptance work.

Final retained result: **1,120 tests passed, zero failed, four skipped** with the committed stabilization configuration and command-only remote bypass flags disabled. Deployment packaging: **2 passed**. TypeScript and **48** classic-script/reference checks passed. All **62** AR files match source/public/build copies. The replay CLI is exercised by the diagnostic regression. Detailed suite results, per-stage file scope and SHA-256 input hashes are in [the verification record](ar-foundational-verification-2026-11-14.json).

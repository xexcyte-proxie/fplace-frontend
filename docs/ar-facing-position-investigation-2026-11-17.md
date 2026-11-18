# AR facing and position states — investigation and fixes

17 November 2026 · implemented locally · build `20261117-ar-evidence-v8`

The investigation reproduced incorrect facing calculations and incorrect prerequisite selection. Fixes now distinguish positioning, navigation synchronization, heading, camera tracking and registration. They retain the existing positioning error bounds and facing-coaching hysteresis. The existing 2D movement, route projection, distance acceptance, remaining-distance and arrival implementations are unchanged.

**Results:** 1,270 tests passed, zero failed, four existing skips; 50 additional checks. TypeScript, production build, 48 AR script/reference checks, two deployment packaging checks and source/public/build asset parity pass. [The verification record](ar-facing-position-verification-2026-11-17.json) retains input hashes, change scope and test results. These changes are not deployed. Browser connection failed before page access; no physical iPhone or venue result is claimed.

## Confirmed causes

| Finding | Before | Implemented correction |
| --- | --- | --- |
| Two position clocks | Shared policy accepts original observations up to 15 seconds old; `getLiveGuidance` separately rejected live parent data after 10 seconds. A still-valid 11-second fix produced “Position uncertain.” | Live parent guidance uses the shared evidence policy. No heartbeat renews the original fix timestamp. No accuracy threshold is relaxed. |
| Wrong segment at a vertex | At 10 m on an L route, the actual parent snapshot commits segment 0/north. Child `routeDecision` selects segment 1/east at that exact vertex, a 90° disagreement. | Facing uses `spatial.committed.segmentIndex` from the parent and computes that segment's tangent. It changes only when the parent commits the next segment. Missing segment metadata suppresses world guidance and requests synchronization. |
| Unqualified numeric heading | `getLiveGuidance(deviceHeading)` could turn a numeric caller value into coaching even when heading evidence was missing. | Live facing uses qualified true-north evidence or the current camera pose in the registered world. An unqualified numeric argument cannot establish facing. |
| Travel direction overwrote facing | `computeLaneDelta` called `RouteLaneHeading.resolveDeviceHeading`, which could replace compass heading with external position heading or coordinate-derived course after 1.8 m. | Lane comparison reads the qualified facing API directly. GPS course, route tangent and phone facing cannot substitute for one another. |
| Mixed north references | The raw sensor/lane heading could be magnetic or relative, while route bearing is geographic true north. Drift detection also compared a cached SLAM heading with raw magnetic heading. | Comparison uses a common true-north frame. A magnetic heading needs an explicit measured/provider correction. Unknown references remain unavailable. Drift compares fresh qualified facing with current registered camera yaw. |
| Camera orientation versus phone orientation | The heading contract did not explicitly identify the measured axis. Raw alpha/compass data could be mistaken for camera viewing azimuth; cached heading was reused when the camera's horizontal forward projection vanished. | `referenceAxis` distinguishes device orientation from camera-forward heading. Raw events declare device orientation; AR calibration requires camera-forward evidence. Registered camera facing comes from the actual forward vector. Vertical/invalid projection returns unknown. Camera attachment resets its old heading calibration. |
| Calibration falsely demanded facing | `calibrationWaitMessage` could say “Face the path…” even though `calibrationBlockReason` and the absolute-heading calibration calculation do not require route-facing. | Calibration describes its real blocker. Independent absolute-heading registration can align the route at any reliably measured facing. “Align the route” describes registration, not proof the user faces incorrectly. |
| Generic UI uncertainty | Navigator/HUD paths used generic uncertainty, text matching and `needsControl` to select location/alignment copy. Missing heading could become a generic map/location state; legacy facing text could trigger alignment. | One reason-to-presentation mapper distinguishes route sync, camera, tracking, position, localization qualification, floor, heading and registration. HUD evidence overrides contradictory legacy facing copy. |
| Transport/floor inconsistencies | Cross-origin incremental metadata was not sent. Active-session reroute delivery overlaid old route identity onto new geometry. Child tracked render floor could remain on the previous floor. | Metadata has a real postMessage path; reroutes adopt the new parent identity before delivery; old-route progress is not relabeled. Accepted parent floor updates child rendering without sending another floor command back. Registration is invalidated once; a new valid floor registration is not discarded again on the first render. |

Initial deterministic reproductions failed in **19** relevant cases before their fixes: ten evidence/segment/UI cases, six heading-frame cases and three transport/floor cases. Additional checks cover camera quaternion projection, startup, recovery, hysteresis and preservation of the existing arrival experience. The tests use synthetic qualified evidence to reach registered AR branches; they do not qualify a real venue or magnetometer.

## Exact implementation flow

```mermaid
flowchart TD
  A[Existing 2D provider and movement policy] --> B[Accepted route, segment, progress and arrival]
  B --> C[MapApp snapshot: raw/projected/committed/display points]
  C --> D[Parent bridge: session, route/version and ordered progress]
  D --> E[Child accepts parent clock and checks snapshot consistency]
  E --> P[Shared spatial readiness]
  H[Qualified heading evidence] --> P
  K[Camera state and fresh tracking] --> P
  R[World registration for venue/floor/session] --> P
  E --> T[Parent committed segment tangent]
  K --> F[Camera forward vector in registered world]
  H --> F
  F --> G[Wrapped facing delta and stable secondary coaching]
  T --> G
  P --> UI[Reason-specific primary state and controls]
  G --> UI
  P --> M[World-arrow visibility]
```

1. **Parent production:** [`MapApp.getNavigationProgressSnapshot`](../mappedin-pwa/src/services/map-app.ts) exports accepted distance/remaining/completion, route ID/version, sequence, original accepted-fix timestamp/accuracy and the spatial snapshot. [`buildSpatialSnapshot`](../mappedin-pwa/src/position/domain/spatial-snapshot.ts) keeps raw observation, projection/residual, committed point/segment, display point and floor/qualification metadata separate. Raw heading evidence travels inside the original observation; a numeric display heading is not an AR qualification.
2. **Transport:** [`position/bridge.ts`](../mappedin-pwa/src/position/bridge.ts) sends the snapshot atomically for `parent-live`. Session ownership remains enforced. Route metadata and geometry retain their actual identity. Cross-origin metadata and reroute paths now reach the child rather than silently retaining old metadata/geometry.
3. **Child acceptance:** [`RouteNavigator.applyNavigationSync`](../ar-nav/js/route-navigator.js) rejects stale sequences and wrong routes. It preserves the parent clock while checking nested committed distance, active segment, raw timestamp and raw accuracy against the parent packet. Inconsistent/missing metadata becomes a synchronization state, not a claim that the physical GPS accuracy is poor.
4. **Readiness:** [`SpatialContract.evaluate`](../ar-nav/js/spatial-contract.js), adapted by [`ar-readiness.js`](../ar-nav/js/ar-readiness.js), evaluates camera, tracking, location/floor qualification, heading and registration independently. It exposes separate location and heading reasons. An established world registration can remain usable through a temporary compass outage; new calibration still requires fresh qualified heading.
5. **Facing:** [`orientation-compass.js`](../ar-nav/js/orientation-compass.js) supplies qualified facing. [`getTargetBearingDegrees`](../ar-nav/js/route-navigator.js) consumes the parent committed segment. [`live-guidance.js`](../ar-nav/js/live-guidance.js) applies the existing stable secondary coaching policy; facing does not change route progress, arrival or primary route maneuver.
6. **Presentation:** [`live-view-hud.js`](../ar-nav/js/live-view-hud.js) renders evidence-specific copy and registration controls. It does not infer registration from a text label or infer position failure from any generic `uncertain` flag. Existing parent GPS arrival-confirmation and confirmed-arrival presentation remain covered. A stale or wrong-route arrival candidate cannot mask a real positioning/synchronization failure.

## Facing calculation and reference frames

For a usable parent segment `i`, the route direction is the geographic bearing from `path[i]` to `path[i+1]`. A zero-length/vertical connector does not provide a horizontal bearing. AR does not choose an adjacent corridor merely to manufacture one.

Camera-world heading uses the camera quaternion to project its local forward vector `(0,0,-1)` onto the horizontal world plane:

```text
rawCameraYaw = atan2(worldForward.x, -worldForward.z)
trueCameraHeading = wrap360(rawCameraYaw - anchor.yawOffsetDeg)
delta = wrap180(routeBearing - trueCameraHeading)
```

The existing anchor convention is `worldYaw = trueBearing + yawOffsetDeg`. Subtracting that offset exactly once gives the geographic facing. Positive delta means the route is to the camera's right; negative means left. The projection returns unknown when the camera is vertical, its quaternion is invalid or its orientation API is not ready. An old smoothed heading is not substituted. Session/registration/tracking checks prevent a previous camera frame from establishing current facing.

Before registration, heading must identify Earth reference, true north (or a declared magnetic-to-true correction), camera-forward axis, original timestamp, measured accuracy and confidence. It must meet the surveyed profile's error bound and the retained facing cap. Parent heading metadata can satisfy this before the child sensor starts, but only when scoped to the accepted route snapshot. A relative child event cannot displace a valid qualified parent observation. Neither course nor the 2D cone's display heading supplies this evidence.

Raw `webkitCompassHeading` and `360 - alpha + screenAngle` remain device-orientation observations. They are not silently promoted to camera-forward true north. General device orientation depends on the device frame and attitude; a scalar angle alone is not a camera viewing vector. This distinction follows the [Device Orientation specification](https://www.w3.org/TR/orientation-event/). A provider/surveyed adapter must establish the physical camera-axis mapping; the code does not invent one or hard-code magnetic declination.

Existing tolerances are retained:

| Check | Policy | Role |
| --- | --- | --- |
| Secondary coaching | Enter left/right at 22°, clear below 12°, stable change for 350 ms | Prevents unnecessary/flickering phone coaching. Primary maneuver remains unchanged. |
| Around coaching | Enter at 140°, retain down to 125°, same 350 ms stabilization | Avoids rapid switching around the wrap boundary. |
| Qualified heading age | 1,500 ms | Required for new heading-based calibration/direct facing. Missing/stale evidence clears directional coaching. |
| Recovery/frustum facing | 30° and 300 ms stable facing | Controls existing recovery visibility; it is not a calibration requirement or independent navigation decision. |
| Drift | 45° disagreement sustained for 1,800 ms | Uses compatible, qualified camera-forward/true-north data and current registered camera yaw. |
| Tracking freshness | NORMAL sample within 3,000 ms plus existing settle behavior | Gates camera-world evidence. |

The legacy non-WebGL decorative lane retains its existing 18° visual threshold; it does not emit the primary facing banner and is hidden while WebGL world guidance is active. Its input now comes from the same qualified facing calculation, rather than course/external-heading substitution. The main user-facing coaching continues to use the existing hysteresis above.

## Position uncertainty versus other prerequisites

A position usable by 2D is not automatically precise enough to place world arrows. The 2D outer usability gate, movement-evidence policy and accepted route clock remain unchanged. AR additionally needs venue/floor qualification, declared error/coverage bounds and a valid world registration. These are evaluated separately from the accepted navigation position.

| Actual condition | Primary state/action | Does it claim wrong facing or discard accepted distance? |
| --- | --- | --- |
| Route/segment/snapshot metadata missing or inconsistent | Synchronizing navigation | No. Parent accepted progress remains authoritative. |
| Camera not started | Camera start flow / Start the camera | No. |
| Tracking absent, lost or stale | Finding your surroundings | No. |
| First parent fix acquiring | Finding your location | No. |
| Raw position unavailable, stale or outside qualified accuracy | Position uncertain, with the concrete reason | No. It suppresses unsupported world guidance. |
| GPS/indoor provider has no surveyed AR qualification | AR location not verified | No. This is additional spatial qualification, not an assertion that 2D navigation is broken. |
| Floor evidence is not qualified | Verify your floor | No. |
| Facing reference/accuracy/time/camera-axis mapping unavailable | Finding your direction / Heading uncertain / Camera heading unavailable | No directional command is issued. |
| Heading not registered to geographic north | Heading reference unavailable | No guessed angular adjustment. |
| Position, heading and tracking qualified; registration missing | Align the route | Registration instruction, not an accusation of incorrect facing. |
| Registered world and reliable current facing, route to left/right/behind | Stable secondary phone coaching | Parent navigation state does not change. |
| Parent arrival candidate | Check arrival on the map | World qualification remains separate; no automatic GPS arrival. |

The retained first-launch decision is still that **no venue localization method is confirmed**. Ordinary GPS therefore cannot produce qualified world arrows simply by reporting a small accuracy number. In that environment, “AR location not verified” and map access are the appropriate state. This task does not lower that requirement to make AR appear ready.

## Startup and recovery

The order may vary: route metadata, raw position, camera, NORMAL tracking, heading, registration. The mapper reports the currently missing prerequisite rather than turning every startup condition into position uncertainty. Tests exercise camera→tracking→heading→alignment→ready, parent heading before child sensors, missing active segment, original-fix expiry and recovery at unchanged accepted distance.

New observations retain their original times. A position can remain valid between 10 and 15 seconds when all other evidence is still qualified; after expiry it becomes stale. A new valid observation restores guidance without replaying metres or throwing away a still-valid anchor. Tracking/world-frame or accepted-floor changes invalidate registration appropriately. On the new floor, the first render no longer invalidates a registration that has already been established for that floor.

Route changes update identity before full delivery. Old-route queued progress is discarded rather than labeled as belonging to the new route. Cross-origin incremental metadata now accompanies the updated progress. These repair the previously characterized AUTH-07, AUTH-08 and AUTH-09 cases; their tests now assert the corrected behavior.

## Exact “Face the route” wording and deployed-version boundary

At investigation start, the checked `RouteNavigator` did not emit that exact primary label. The HUD still treated that legacy string as an alignment-control signal; calibration/recovery paths also contained misleading “face the path” instructions. Those text-driven assumptions are removed/replaced with evidence-driven decisions. Deterministic tests also supply the legacy label deliberately and verify that real missing-heading/tracking/position evidence wins.

The phone's served build was not available to inspect. A previously deployed or mixed cached script version is a plausible explanation for the exact legacy label, **not a verified cause in the observed phone session**. Source, copied assets, iframe query versions and parent default now share build ID `20261117-ar-evidence-v8`. On a device, inspect `FPLACES_AR_CONFIG.buildId` in the AR frame or the capture context when identifying which version produced a banner. Deployment is still required for these local fixes to affect a live site.

## Preservation and remaining limits

Start-of-task hashes confirm these production implementations are byte-for-byte unchanged: `MapApp`, the 2D marker/cone service, GPS provider, route projection, route-progress helpers, `LiveMovementPolicy` and `LiveArrivalPolicy`. Heading types add axis metadata; no 2D numerical heading or distance policy changes. The parent bridge changes route/metadata transport only. All existing stationary/slow/normal walking, pauses, reversals, corrections, arrival and parent/AR clock regression tests pass.

This is not full architectural sign-off for all AR maneuvers. AUTH-01 through AUTH-06 in the [earlier authority report](ar-parent-authority-report-2026-11-17.md) remain relevant: primary maneuver reconstruction/turn timing, selected-leg semantics, connector reclassification, zero-horizontal-length floor ambiguity and absence of a complete parent maneuver-decision contract. This task makes facing use the parent's accepted segment and repairs the identified transport/floor defects; it does not silently rewrite the existing 2D instruction engine. Unsupported connector/segment evidence stays limited rather than inventing a direction.

Physical validation still needs retained iPhone traces across portrait/landscape viewing, phone attitude, magnetic interference, background/resume, weak GPS, tracking loss and venue floor transitions. A synthetic `camera-forward` fixture is not a physical sensor calibration. No declination, floor confidence, heading error or venue coverage is fabricated.

## Diagnostics and reproduction

The existing opt-in AR recorder now includes the actual committed segment, qualified facing heading, raw camera yaw, route bearing, signed delta, synchronization rejection and the expanded readiness reasons. It remains bounded and local. Its replay retains synchronization reasons; the existing CLI and replay regressions pass.

```js
FplacesTrailDiagnostics.setEnabled(true);
// Reproduce, then save the exported JSON before disabling recording:
const capture = FplacesTrailDiagnostics.export();
FplacesTrailDiagnostics.replay(capture);
```

Repeat from `mappedin-pwa/`:

```sh
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 node node_modules/vitest/vitest.mjs run --config vitest.stabilization.config.ts --configLoader runner
node node_modules/typescript/bin/tsc --noEmit
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 npm run build -- --configLoader runner
npm run test:deployment
npm run slop
```

The local slop check has zero errors and six existing duplicate-helper warnings. Build warnings concern dependency annotations and bundle size. The browser tool failed before page access because its sandbox metadata was missing; no visual, native-device or physical alignment result is inferred from passing tests. No environment file was changed and no deployment was performed.

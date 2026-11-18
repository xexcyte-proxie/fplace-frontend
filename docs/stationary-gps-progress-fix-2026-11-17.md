# Stationary GPS progress and arrival — implemented correction

17 November 2026 · Fplaces PWA and AR · build `20261117-stationary-progress-v7`

The confirmed catch-up bypass is fixed. Repeated stationary observations no longer consume an outstanding route snap as walked metres. Navigation now accepts estimated displacement through a policy that receives the original observation, its uncertainty and the route projection together. GPS-only observations cannot automatically complete navigation, including when estimated remaining distance reaches zero. A fresh, consistent destination estimate can offer an explicit confirmation on the map.

This implements the latest request to revisit AR-18. It supersedes the earlier decision to preserve 2D catch-up/arrival behavior recorded in [the foundational implementation](ar-foundational-stabilization.md). Historical reports and their evidence remain unchanged. Route generation, Mappedin geometry and instruction construction remain intact; the distance acceptance, correction and arrival policies intentionally change.

**Verification:** 1,211 tests passed, zero failed, four existing skips. This includes 62 additional checks and the four initially failing reproductions. TypeScript, production build, 48 AR script/reference checks, two deployment packaging tests and source/public/build asset parity pass. [Machine-readable scope, hashes and test results](stationary-gps-progress-verification-2026-11-17.json) accompany this report. Automated browser connection failed before page access; visual/browser and physical-device verification are outstanding.

## Root causes and reproduced behavior

The old commit point was `MapApp.syncLiveRouteProgress`. It combined the along-only stabilizer with `advanceContinuousAlongMeters`, then committed the larger result. The stabilizer could hold while catch-up still moved accepted progress toward an unchanged projection. `alignTo` then replaced the observation baseline with that published correction. More time and another identical fix could consume more of the same correction.

There were additional weaknesses:

- The active provider path bypasses the BlueDot stationary filter. That filter belongs to the idle/sensor display path and is downstream of navigation state, so tightening it would not repair this commit path.
- The old stabilizer saw along-path samples, with a small accuracy-derived deadband and a forward-sample streak. It did not have the raw displacement needed to distinguish projection changes from movement.
- Begin/resume preferred `lastProjectedAlongMeters` over accepted progress. AR start controls could also offer an along-distance seed. Both could promote a correction into progress outside the normal acceptance loop.
- Remaining distance was recalculated using a changing lateral residual even when no movement was accepted.
- Arrival combined accepted distance, off-route tolerance and an accuracy limit. It did not independently require consistent fresh destination observations or qualified floor/location evidence. A corrupted odometer could therefore complete navigation.

All four reproductions used synthetic browser callbacks through the real GPS provider, MapApp route projection and live commit path. SDK/DOM/marker I/O was doubled; these were not physical GPS recordings.

| Reproduction | Before | After |
| --- | --- | --- |
| Fresh identical fix displaced 6 m | Existing AR-18 behavior: 1.2 → 3.6 → 6 m accepted | 0 m; no catch-up credit |
| Identical near-end fix on a 10 m route | Automatic arrival | 0 m accepted; no automatic arrival; a map confirmation question is possible |
| Stationary jitter with changing accuracy | 2.3629 m accepted | 0 m accepted |
| Coherent 0.1 m/s drift, 6 m accuracy, 180 s | 17.9 m accepted | 0 m accepted in this replay |

The last result is specific to that uncertainty/time envelope. A separate passing counterexample deliberately feeds GPS observations indistinguishable from a coherent 1 m/s walk: estimated progress advances, while automatic arrival remains blocked. Software does not establish physical stillness from GPS alone.

## Actual pipeline and authority

```mermaid
flowchart TD
  G[Browser geolocation: original fix, accuracy, time, speed/course] --> P[GpsPositionProvider]
  P --> R[MapApp validates freshness and projects onto existing route]
  R --> M[LiveMovementPolicy: raw displacement plus route evidence]
  M --> C[Parent accepted progress and remaining distance]
  R --> D[Separate display correction and BlueDot animation]
  C --> T[Travelled-path highlight at accepted point]
  G --> A[LiveArrivalPolicy: raw destination evidence]
  C --> A
  A --> U[Map confirmation or independently qualified arrival]
  U --> C
  C --> B[Parent snapshot and bridge]
  B --> AR[AR consumes accepted metres and parent completion]
  Q[Unqualified venue localization] --> H[World guidance remains disabled]
  AR --> H
```

| Stage and implementation | Data and behavior | Progress authority / stationary implications |
| --- | --- | --- |
| Browser → [`GpsPositionProvider`](../mappedin-pwa/src/position/providers/gpsProvider.ts) | Preserves fix latitude/longitude, accuracy and original timestamp. Adds separate `speedMps` and `courseDegrees`; compass facing remains separate. Compass heartbeats retain the fix timestamp. | Emits observations, never walked metres. Fresh liveness is not displacement. Missing speed remains unavailable rather than fabricated. |
| [`handleProviderFrame`](../mappedin-pwa/src/services/map-app.ts) validation | Rejects invalid, stale, broad or unusably distant observations before marker updates. Rejections now reach the navigation diagnostic policy. Same-fix/same-timestamp heading ticks do not run another distance update. | No acceptance from heading or elapsed render time. |
| Existing BlueDot filter / animation in [`markers.ts`](../mappedin-pwa/src/map/markers.ts) | Idle sensor positions use `stationaryFilter`. Active-provider parallel mode uses `applyProviderFrame` through the existing `applySimulatorFrame` alias; display animation remains enabled. | Display processing is not movement evidence and cannot repair or advance the parent clock. No new navigation authority was added here. |
| [`projectFrameOntoRoute`](../mappedin-pwa/src/services/map-app.ts) → [`snapToRoute`](../mappedin-pwa/src/routing/coordinate-transformation-service.ts) | Keeps existing Mappedin path, geometric residual, segment index, floor preference and along-continuity scoring. | Projection may change without movement, especially near corners/parallel segments. Its output is a candidate, never a direct commit. The original raw fix is passed separately. |
| [`LiveMovementPolicy`](../mappedin-pwa/src/position/domain/live-movement.ts) | Applies uncertainty, chronology, consistency, plausibility and topology checks to raw/projected data together. Relocation rebases the observation reference without moving accepted progress. | Sole live sensor acceptance policy. Repeated coordinates do not create steps; position correction cannot be consumed over time. GPS acceptance is explicitly estimated, with `physicalMovementVerified:false`. |
| [`syncLiveRouteProgress`](../mappedin-pwa/src/services/map-app.ts) | Commits only the policy's accepted metres. Removes continuous catch-up and `alignTo` from this path. | Neither visual interpolation nor the old along-only stabilizer can override a hold. |
| Remaining distance / ETA | Recomputes path remainder and supported off-route contribution when progress changes; otherwise retains existing remaining distance. | Stationary lateral corrections cannot make remaining distance/ETA count down. Sustained accepted reversal increases remaining distance. |
| Arrival | Separate raw-position policy plus explicit parent confirmation action. | Zero remaining, a smoothed marker or endpoint projection cannot independently complete GPS navigation. |
| Parent → AR | Snapshot carries accepted progress, movement decision, arrival evidence and separate raw/projected/committed/display spatial points. Real bridge/navigator integration is tested. | AR cannot manufacture the new arrival or motion decision. Unqualified spatial guidance remains disabled. |

`advanceContinuousAlongMeters` remains exported as a compatibility/visual utility, with an explicit prohibition on using it as movement evidence. The legacy `LiveAlongPathStabilizer` remains for compatibility tests; neither is used by live commits. The BlueDot can show a bounded location correction while the accepted odometer and travelled-path highlight hold. This distinction is intentional.

## Movement policy and tradeoffs

The implementation uses a bounded observation window rather than summing every positive projection delta:

1. The first usable observation establishes a location reference; it does not count the offset from route origin as walking. Source changes, gaps over 10 seconds and expiry of a 90-second evidence window re-establish that reference without awarding missing distance.
2. Fixes must satisfy the existing 15-second freshness/30 m outer validity gate. Movement acceptance further requires accuracy at most 15 m and cross-track residual at most `max(4, min(8, accuracy))` metres. These are explicit conservative policy parameters, not surveyed venue guarantees.
3. Both net geographic displacement and net along-route displacement must exceed the sum of reference/current reported accuracies. Summing those radii avoids assuming independent measurement errors. It does not turn browser accuracy into a guaranteed physical error bound.
4. At least three distinct direction-consistent steps must support the displacement. Route coherence must be at least 0.8 and geographic path efficiency at least 0.6. Direction changes restart evidence from the preceding observation, so old jitter cannot become accumulated travel or indefinitely poison a later walk/reversal.
5. A raw step exceeding 3 m/s plus its uncertainty, or a route jump unsupported by geographic displacement plus uncertainty, is held. Three consistent displaced observations spanning at least two seconds can rebase a persistent relocation. This awards **zero** relocation metres.
6. Speed is optional. A reported zero or implausible value makes the observation uncertain and rebases its reference, so contradicted distance cannot be released when speed later becomes unavailable. Travel course/compass facing do not create steps.
7. A major accuracy improvement within the existing uncertainty is a location correction. Accepted movement is bounded by signed route displacement, observed raw path length and the plausibility envelope; time alone never adds distance.

Accepted forward movement increases along-distance; a sustained reversal decreases it. Each accepted window resets the observation reference. Progress can lag projected position by an unresolved correction or by the current uncertainty window. That gap is recorded; it is never silently converted to walking.

Tests exercise 1.2 m/s and 0.2 m/s walking, including 0.2 m/s at 6 m accuracy, pauses and resume. With two 6 m uncertainty radii, a clean 0.2 m/s walk needs over 12 m of net evidence, so initial acceptance can take about a minute. Poorer positioning can hold slow movement longer or prevent acceptance. The UI explains that location is estimated and distance is holding. There is no universal GPS-only policy that simultaneously guarantees immediate slow-walk response and rejects indistinguishable coherent drift. These defaults need real-device/venue measurements before tuning.

## Arrival and correction semantics

[`LiveArrivalPolicy`](../mappedin-pwa/src/position/domain/live-arrival.ts) uses the original raw coordinate and timestamp, raw proximity to the selected destination, residual, route state and a scoped consistency window. It requires three distinct observations spanning at least two seconds, with gaps no greater than five seconds. A route revision, source/evidence change, invalid observation or change between qualified/estimated evidence starts a new window.

For GPS-only navigation, fresh fixes must have accuracy at most 10 m, residual at most 4 m and raw destination distance at most `max(4, accuracy)` metres. Meeting these conditions offers a **question**, not arrival: “Are you at [destination]?” It may be offered even when an unresolved correction leaves accepted remaining distance larger, allowing the user to finish a real route after relocation without falsely counting that relocation as walking.

Only the map's explicit “Yes, I’m here” action completes this case. `confirmNavigationArrival` checks current route ID/version and revalidates the original observation at action time. A stale confirmation fails. Completion records `basis:user-confirmed`, sets accepted distance to the route end, and labels the delta `user-confirmed-correction` with zero estimated walking displacement and `physicalMovementVerified:false`.

Automatic arrival is reserved for fresh, scoped `qualified-indoor-provider` or `surveyed-checkpoint` evidence, independent of GPS/simulator source. It additionally requires valid venue coverage/error bounds, measured floor provenance/confidence matching the destination, raw proximity plus uncertainty inside 4 m, and the existing final accepted-distance predicate. Three **qualified** observations are required; preceding unqualified fixes cannot count toward that window. Provider names and a declared `user-confirmed` localization method do not qualify automatic arrival. No first-launch venue currently has this evidence configured.

Floor changes from a route-snapped GPS floor are no longer proposed to the floor orchestrator. Independent provider/surveyed floor evidence is required for that path. Route/display floor selection remains distinct from measured floor qualification.

## AR consistency and remaining architectural work

[`stationary-progress-ar.integration.test.ts`](../mappedin-pwa/src/services/stationary-progress-ar.integration.test.ts) connects actual browser GPS callbacks, provider, MapApp policy/snapshots, parent bridge, queued postMessage/direct delivery and child navigator. It asserts the same accepted metres, remaining distance and completion after each observation, through stationary holds, walking, destination candidacy and explicit parent confirmation.

Additional enforcement:

- Start/resume uses accepted parent progress. The AR postMessage receiver discards offered distance, and the public direct-call surface forwards only a start request. A caller-provided projected seed cannot award walked metres, and a repeated start request cannot reopen a completed route.
- The final provider frame sends the parent snapshot even after automatic completion; it cannot fall through to a raw-position packet when tracking stops.
- AR shows “Check arrival on the map” while the parent is only a candidate. After scoped parent user confirmation, arrival presentation acknowledges that confirmation. This changes arrival copy only: localization, calibration and world-arrow readiness remain unqualified.
- The 2D travelled-path highlight now uses the accepted point rather than the smoothed/projected marker.

**This is not full AR architectural sign-off.** The nine previously characterized issues in the [parent-authority report](ar-parent-authority-report-2026-11-17.md) remain: child maneuver/turn timing and connector reconstruction, selected-leg/active-section ambiguity, zero-length floor ambiguity, incomplete parent maneuver decisions, cross-origin incremental metadata loss, stale tracked render floor and in-session reroute identity/hash failure. Their characterization tests still pass by demonstrating the known discrepancies. This change verifies corrected progress/arrival delivery; it does not claim those route/instruction/floor update paths are repaired.

2D reroute/reset entry points clear the new evidence baseline. Tests verify no inherited walking credit on a replacement revision. Mappedin geometry, route/instruction generation and existing snap-continuity algorithms were not rewritten.

## Diagnostics and repeatable verification

[`telemetryLogger.ts`](../mappedin-pwa/src/position/debug/telemetryLogger.ts) now exposes the latest navigation decision and an opt-in bounded recorder: 512 observations, four route revisions with geometry stored once per revision, and 64 explicit control events. Captures include raw fix/time/age/accuracy/speed/course/facing, projected coordinate/segment/residual, raw and route displacement, uncertainty, classification/confidence/reason, accepted progress before/after, unresolved correction, display along-distance, remaining distance, arrival evidence and policy checkpoints. The existing debug HUD shows the key navigation decisions.

From the PWA console:

```js
window.__fplacesNavigationDiagnostics.record(true);
// Reproduce the stationary/walking session, then save this string locally:
const capture = window.__fplacesNavigationDiagnostics.export();
const replay = window.__fplacesNavigationDiagnostics.replay(capture);
console.table(replay); // matches, movement and arrival for each observation
window.__fplacesNavigationDiagnostics.record(false);
```

Starting/stopping recording clears the capture buffer, so export before stopping. Capture/replay is local and makes no network request. Original timestamps are retained; heading heartbeats do not renew GPS age. Replay restores recorded policy checkpoints, including after ring truncation, and reruns movement/arrival decisions using the captured projection. It does not rerun an external SDK, route generation or sensor hardware. Separate integration tests execute the actual projection path.

The regression matrix covers repeated fresh fixes, identical near-destination fixes, jitter/accuracy fluctuation, bounded slow drift, coherent-drift ambiguity, persistent and isolated inaccurate jumps, oscillation, reversals, speed contradictions, stale/outage resume, stationary lateral correction, GPS floor suppression, corners, a narrow hairpin/parallel corridor, replacement-route evidence, real/slow walking, arrival qualification/confirmation/staleness, replay truncation and parent-to-AR arrival/progress parity. Existing arrival tests were updated to require the new evidence contract rather than asserting the old accuracy-only completion.

Repeat from `mappedin-pwa/`:

```sh
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 npx vitest run --config vitest.stabilization.config.ts --configLoader runner
npx tsc --noEmit
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 npm run build -- --configLoader runner
npm run test:deployment
```

The runner loader avoids writing temporary config into the shared read-only dependency directory. Environment files were not edited. The local slop check reports zero errors and six warnings about existing helper duplication. Build warnings concern existing dependency annotations and bundle size. No deployment was performed.

## Physical validation still required

Browser accuracy is an estimate and course/speed can be unavailable; neither is independent motion proof. See the [Geolocation specification](https://www.w3.org/TR/geolocation/) and [browser speed API behavior](https://developer.mozilla.org/en-US/docs/Web/API/GeolocationCoordinates/speed). Correlated indoor error and underestimated accuracy can still produce convincing estimated walking. Remaining distance may therefore be wrong under coherent drift, but GPS alone cannot automatically declare arrival.

Before production acceptance, retain stationary traces near corners, parallel corridors and the destination; measured slow/normal walks with pauses/reversals; permission loss and background/resume; provider/floor changes; and arrival-confirmation interactions on supported iOS/Android browsers. Check marker smoothness, confirmation visibility/accessibility and observed acceptance lag against physical ground truth. The browser tool failed to connect with missing sandbox metadata, so no page interaction or physical-device behavior is claimed here. Venue localization, floor and world registration still require independent qualification; spatial AR remains disabled until that work is complete.

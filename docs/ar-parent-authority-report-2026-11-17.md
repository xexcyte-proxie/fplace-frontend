# Fplaces AR parent authority verification

17 November 2026 · verification, integration tests and required-fix specification

## Verdict

**The architectural requirement is partially enforced, and cannot yet be confirmed in full.**

In the normal `parent-live` path, the existing PWA controls the selected route payload, accepted metres, remaining distance and completion flag. AR does not run another route finder, and camera motion, compass rotation, local GPS and render ticks cannot independently advance that accepted clock. These safeguards are exercised through the real parent snapshot and bridge.

However, **AR still selects navigation maneuvers, turn timing, connector descriptions and visual route sections itself**. Receiving the parent's polyline and distances is not the same as consuming a complete parent navigation decision. There are also confirmed transport and floor-state defects, including an in-session reroute that leaves AR on the previous route.

This pass changes no existing production or 2D navigation code. It adds two test files and this report/evidence record. All pre-existing tracked and non-ignored untracked files match their captured start-of-task hashes. The fixes below are specified, not implemented.

## Actual implementation trace

```mermaid
flowchart TD
  A[Mappedin directions] --> B[buildProductionRoutePayload: geometry, legs, maneuvers, transitions]
  B --> C[MapApp and AppState: selected route and leg instructions]
  P[Existing live position pipeline] --> D[syncLiveRouteProgress: accepted metres, remaining, completion]
  D --> C
  C --> E[getNavigationProgressSnapshot: clock plus spatial evidence]
  C --> F[buildArRoutePayload and NavigationStateSynchronizer]
  E --> F
  F --> G[Parent bridge: direct delivery or postMessage]
  G --> H[FplacesRouteBridge: identity, version, state and delivery checks]
  H --> I[RouteNavigator: consumes clock, reconstructs maneuver decisions]
  I --> J[LiveGuidance and HUD]
  I --> K[WorldRoute and VisualRouteState: select visual section]
  K --> L[PathGeometry and IncrementalPath: anchored 3D meshes]
  Q[Shared spatial readiness] --> J
  Q --> L
```

1. **Route creation:** [`buildProductionRoutePayload`](../mappedin-pwa/src/routing/build-route-payload.ts#L33) serializes Mappedin coordinates, propagates floors, builds legs/maneuvers/transitions and computes identity/hash/version. Its canonical distance normally uses horizontal path length. No separate AR route-finding call was found.
2. **Parent route state:** [`MapApp.applyRoute`](../mappedin-pwa/src/services/map-app.ts#L8136) stores the route, initial leg, `routeInstructions` and seeded progress. [`applyLegIndex`](../mappedin-pwa/src/services/map-app.ts#L8182) changes the selected leg and instructions and sends a leg update.
3. **Parent distance/arrival:** [`syncLiveRouteProgress`](../mappedin-pwa/src/services/map-app.ts#L7823) applies the existing stabilizer/catch-up policy, computes remaining distance and uses the existing accuracy/proximity predicates to commit completion. This logic was not modified.
4. **Export:** [`getNavigationProgressSnapshot`](../mappedin-pwa/src/services/map-app.ts#L7623) exports accepted metres, remaining distance, completion, route identity/sequence and separate raw/projected/committed/display spatial data. The committed point includes a segment index. The snapshot does **not** export a current maneuver ID/index, active navigation leg, maneuver instruction or distance-to-maneuver decision.
5. **Transport:** [`buildArRoutePayload`](../mappedin-pwa/src/utils/route-helpers.ts#L55) includes the full route, maneuvers, legs, `currentLegIndex`, instruction string and floor transitions. [`NavigationStateSynchronizer`](../mappedin-pwa/src/routing/navigation-state-synchronizer.ts#L37) chooses full reroute/handoff delivery or incremental metadata delivery. Parent [`position/bridge.ts`](../mappedin-pwa/src/position/bridge.ts#L317) sends progress separately and manages session/state/delivery identities.
6. **Child ingestion:** [`FplacesRouteBridge`](../ar-nav/js/route-bridge.js#L213) normalizes accepted route metadata and passes progress to [`RouteNavigator.applyNavigationSync`](../ar-nav/js/route-navigator.js#L516). The latter rejects wrong route/version or non-increasing live sequences, stops child GPS and consumes the committed clock.
7. **Instructions:** `enrichManeuvers`, `syncManeuverIndexFromAlong`, `distanceToCurrentTargetMeters` and [`getRouteInstruction`](../ar-nav/js/route-navigator.js#L1516) independently reconstruct the current/next maneuver. The delivered `route.instructions` is retained but is not the source of the normal AR primary command. `getLiveGuidance` sends this reconstructed command to `live-guidance.js` and the HUD.
8. **Rendering:** [`WorldRoute.ensureRibbon`](../ar-nav/js/world-route-scene.js#L42) chooses a floor/section using [`VisualRouteState.select`](../ar-nav/js/visual-route-state.js#L34), floor state and accepted distance. `PathGeometry` converts the accepted polyline to anchored metric points; `IncrementalPath` maintains the short arrow window. [`TrailStability`](../ar-nav/js/trail-stability.js#L25) and shared readiness gate actual material visibility.

## What is already enforced

| Concern | Verified behavior | Boundary |
| --- | --- | --- |
| Selected route/full geometry | Fresh-session handoff preserves route identity, every interior coordinate, maneuvers and parent metadata. Same-origin direct and cross-origin acknowledged initial delivery pass. | Active-session reroute has a separate defect; initial handoff success does not prove all update paths. |
| Accepted distance | AR follows 0, 8, 12, 25 and 48 m on the same L-shaped path and preserves the parent's remaining distance. | AR still reconstructs segment/maneuver meaning from that distance. |
| Corrections | Forward correction and reversal are consumed without advancing the parent. The correction marker retains `physicalMovementVerified:false`. | This preserves the user-approved 2D correction policy; it does not prove walking. |
| Display versus committed point | A smoothed display coordinate ahead of a corner does not replace the committed navigation point. A later raw projected segment does not override the committed-distance result. | Floor/zero-length-connector ambiguity remains below. |
| Competing progress | Camera translation, elapsed time, heading changes, raw GPS packets, ordinary simulator-position calls and rendering do not move the live parent/child clock. Child geolocation is not started. SLAM fusion is excluded for committed authority. | Legacy local/simulator paths remain available outside established `parent-live`; this is a live-PWA guarantee, not removal of all legacy navigation code. |
| Ordering | Queued older live progress is rejected; old session/route progress cannot overwrite a new-session route. Metadata-only replay preserves newer progress. | Route metadata and progress have separate sequence channels, rather than one complete navigation decision. |
| Arrival | AR's 5 m local proximity rule cannot latch a live arrival before parent completion. Tests exercise the real parent arrival method as well as direct completion delivery. `lockNavigationArrival` cannot make AR confirm parent arrival early. | Completion and physically qualified arrival presentation are distinct. “Route complete” while location/floor is unqualified is an appropriate presentation limitation. |
| Visual isolation | Stable world meshes remain fixed when the camera moves. Rendering/calibration do not write parent navigation state. Lost qualification suppresses materials/commands without changing metres or discarding a valid anchor. | Sensor qualification is synthetic in these tests; no device alignment/accuracy is certified. |
| Phone orientation | Rotating the phone does not change the route maneuver selected for the same state. | The maneuver may still disagree with the parent instruction because it is selected locally. |

## Confirmed inconsistencies and exact fixes required

The `AUTH-*` cases in [`ar-authority.integration.test.ts`](../mappedin-pwa/src/services/ar-authority.integration.test.ts) characterize the current behavior. They intentionally assert the observed discrepancies. Passing them does not mean the desired architecture is satisfied.

### AUTH-01 / AUTH-02 — AR has a second instruction and turn-timing authority

**Evidence:** At accepted distance 8 m on a production-built L route, the parent's instruction view model says **“Continue Straight in 10 m”** while AR selects **“Turn Right in 40 m”** and separately calculates 2 m to that maneuver. With parent text explicitly **“Continue straight”** and no explicit turn maneuver, AR generates **“Turn right in 2 m”** from the polyline.

**Cause:** [`getRouteInstruction`](../ar-nav/js/route-navigator.js#L1516) scans locally enriched maneuvers, parses instruction text, applies its own 12 m window, and falls back to `routeDecision` turn geometry. `syncManeuverIndexFromAlong` also maintains a child maneuver index. The parent instruction string delivered to `route.instructions` does not govern these commands.

**Required fix:** In `parent-live`, consume the parent's authoritative instruction/maneuver decision directly. Remove the child decision/timing fallback from that mode. Carry maneuver identity, action, text, distance and decision sequence atomically. Preserve local geometry calculations for placing arrows and secondary phone coaching, not selecting the user's maneuver. Existing legacy decision paths can remain explicitly separate.

**Important parent limitation:** The present parent distance loop updates metres/remaining/completion, not a per-tick current maneuver. Parent `routeInstructions` is a leg-level string changed on route/leg selection; the parent UI view model uses its first instruction. There is no already-published per-tick maneuver engine to simply forward. Under the no-2D-behavior-change constraint, AR can immediately mirror the existing selected parent instruction. Introducing different distance-aware per-maneuver behavior requires an explicit canonical parent decision producer shared with 2D presentation; putting that producer only in AR would repeat the defect.

### AUTH-03 — Parent selected leg does not govern AR navigation/section selection

**Evidence:** Calling the real `MapApp.applyLegIndex(1)` delivers `currentLegIndex:1` and “Turn left at the desk.” At unchanged accepted progress 5 m, AR still selects “Continue straight” and visual section 0.

**Cause:** Metadata is stored, but global distance-based maneuver reconstruction and `VisualRouteState.select` choose their own interpretations. Section selection uses floor and distance, without a parent active-leg binding.

**Required fix:** Distinguish **selected/display leg** from **committed active navigation leg** in the parent contract. Manual leg selection currently changes instructions without changing metres; that combination cannot be silently resolved by AR. Publish the parent's accepted active leg/segment explicitly and bind guidance/render clipping to it. If no consistent active decision exists, show a limited state. Do not move the 2D user or rewrite accepted progress merely to make a leg selection fit.

### AUTH-04 — Parent floor-connector metadata is reinterpreted

**Evidence:** The production parent route identifies a `ramp`. The bridge retains that exact `floorTransitions` entry. AR's `detectTransitions` returns `unknown` for the same route.

**Cause:** [`floor-transitions.js`](../ar-nav/js/floor-transitions.js#L43) derives a second transition list and has different connector patterns. Guidance uses that list instead of the parent's authoritative entries.

**Required fix:** Resolve the active transition by the parent transition ID/index and use its kind, instruction, from/to floors and segment range. Keep geometry checks as validation. Do not reclassify a parent transition or search for another connector instruction in live mode.

### AUTH-05 — Floor evidence and committed route floor can disagree at the same distance

**Evidence:** At a zero-horizontal-length A→B connector, parent floor state, top-level snapshot floor and provider floor evidence are B, while the distance-sampled committed point and child position remain A. Shared readiness correctly withholds world guidance.

**Cause:** Distance alone cannot distinguish the two sides of a zero-length connector. The parent exporter samples route floor from horizontal metres, while observed floor is carried separately. This is a contract ambiguity, not evidence that the child should trust a selected display floor.

**Required fix:** Publish the parent's accepted floor-transition state and committed segment/leg alongside metres, retaining observed floor evidence and display floor as distinct fields. Consume that explicit decision in AR. If the parent has not accepted a floor transition, keep the limitation visible rather than infer a physical floor from geometry, a raw observation or map selection. No 2D floor/progress policy is changed in this verification.

### AUTH-06 — The snapshot is a progress/evidence contract, not a complete navigation decision

**Evidence:** The actual snapshot includes committed `segmentIndex`, but omits `maneuverIndex`, `currentLegIndex` and an authoritative instruction. Route metadata carries some of those concepts separately; AR synthesizes the rest.

**Required fix:** Add a versioned, immutable parent navigation decision with explicit meanings, bound to route ID/version/hash, session and navigation sequence. Minimum content: committed segment/t, active navigation leg, instruction/maneuver identity and distance, active connector/transition, accepted floor state, accepted progress/remaining, correction classification and arrival. Include the existing spatial evidence separately. AR should reject a stale or incomplete decision and preserve the last accepted state; it should not invent the missing fields.

### AUTH-07 — Cross-origin incremental metadata is never sent

**Evidence:** Full initial cross-origin handoff and later progress succeed. An incremental leg/instruction change sends no `fplaces_navigation_state`; distance becomes 12 m while AR retains the previous instruction metadata.

**Cause:** [`syncNavigationState`](../mappedin-pwa/src/position/bridge.ts#L598) sends route metadata only inside its same-origin branch. Its catch comment refers to a postMessage fallback, but no equivalent metadata send exists outside that branch. Progress still uses postMessage.

**Required fix:** Provide an actual acknowledged postMessage route/state path whenever direct delivery is unavailable, cross-origin, throws or is rejected. Bind it to the same session/route/decision sequence. Preserve origin/window checks. Qualify cross-origin deployment separately before claiming it is supported.

### AUTH-08 — Parent-live floor updates leave the renderer's tracked floor stale

**Evidence:** After passing the connector, parent committed position and child `lastPosition.floorId` are B. Child `_trackedFloorId` remains A, and `WorldRoute` still selects section 0 on A.

**Cause:** [`applySimulatorPosition`](../ar-nav/js/route-navigator.js#L851), which also consumes parent-live progress, assigns `lastPosition` but does not synchronize floor tracking. [`WorldRoute.ensureRibbon`](../ar-nav/js/world-route-scene.js#L42) prefers `_trackedFloorId` over the newer position floor.

**Required fix:** Atomically apply the parent accepted floor/segment/leg when consuming a live decision. Update render floor/section from that committed state. Avoid sending the same child floor back as a new parent floor command. Invalidate floor-specific registration as needed; do not infer another navigation transition.

### AUTH-09 — Active-session reroute can leave AR on the previous route

**Evidence:** The real `NavigationStateSynchronizer.sync({reason:'reroute'})` builds version 2 geometry. [`deliverRouteWithRetry`](../mappedin-pwa/src/position/bridge.ts#L525) overlays the still-active version 1 route identity. Child validation rejects it with `Payload geometry mismatch`; parent state is version 2 while AR remains version 1. Fresh-session replacement passes because that entry point refreshes session route identity first.

**Cause:** The full reroute branch bypasses `syncNavigationState`, which is one of the places updating active session route identity. Spreading `...activeArSession` over the new route payload overwrites its route ID/version. Integrity checks correctly reject the inconsistent result.

**Required fix:** Keep session ownership separate from route identity. Validate/adopt the newly selected parent route consistently in every delivery entry point, without relabeling geometry with an old route/version. Preserve the session ID when appropriate; retire old route decisions and acknowledge the exact new identity/hash. Propagate rejection to the active AR presentation so it cannot silently retain usable-looking old guidance. This is a bridge fix; it does not require changing 2D route calculation or progress.

## Legitimate visual calculations versus duplicate navigation authority

| AR calculation | Legitimate role | Must not determine |
| --- | --- | --- |
| Geographical→metric→camera-world transform, yaw registration, estimated ground height | Place the parent's accepted geometry in the camera world. | Route identity, physical location qualification, route progress or arrival. |
| Tangent at a parent-approved arrow point | Rotate that mesh along its route segment. | Whether the user should turn, or whether a maneuver has been passed. |
| Arrow spacing, retained instances, clipping, depth/frustum visibility and fading | Render a bounded stable portion of the approved section. | Active leg/connector or committed metres. |
| Phone yaw relative to the accepted segment | Secondary “point your phone” coaching and visual orientation. | Primary route action. |
| Tracking/localization/registration readiness | Suppress unsupported spatial guidance while preserving parent navigation state. | A competing route or alternate arrival event. |
| Selecting a maneuver, 12 m turn activation, classifying connectors, changing active leg/floor from proximity | Navigation decisions. | These must come from the parent in live mode. |

Recomputing an equivalent point from the parent's accepted distance and immutable geometry is currently consistent on ordinary segments, and is exercised around the L-turn. It is a visual mapping only while it does not override the parent's segment/leg/floor decision. Connector and section cases show why distance alone is insufficient.

## Recommended fix order and acceptance criteria

1. **Repair update transport first:** AUTH-09 and AUTH-07. Test in-session reroutes on the same route ID/new version, different route IDs, direct rejection, cross-origin delivery, acknowledgment and queued old packets. AR must adopt the exact new parent route or explicitly show unavailable guidance.
2. **Define the complete parent decision contract:** AUTH-06, including the distinction between selected/display leg and navigation leg. Start by forwarding existing parent instructions; keep existing stabilizer, arrival and 2D behavior unchanged. Do not advertise a per-maneuver authority that the parent does not yet produce.
3. **Make live AR a decision consumer:** AUTH-01/02/03/04. Consume parent instruction/maneuver/connector values and distance; retain child geometry/turn derivation only in explicitly supported legacy modes. Same parent decision must yield the same maneuver at all phone rotations and renderer frame rates.
4. **Apply parent floor/segment atomically:** AUTH-05/08. Cover zero-length connectors, normal floor changes, repeated visits to the same floor, reversals and corrections. Preserve floor provenance and fail closed on ambiguity.
5. **Retain isolation tests:** No camera motion, mesh animation, calibration, compass event, child GPS/SLAM or child arrival proximity may write parent progress or replace its route/arrival decision. Test selected route changes while AR is open, not just closing/reopening AR.

## Verification delivered

- [`parent-ar-integration.ts`](../mappedin-pwa/test-support/parent-ar-integration.ts): real `MapApp` snapshot and selected methods, production route builder, parent bridge/synchronizer, child receiver/navigator/readiness and procedural mesh modules. postMessage is queued and structured-cloned; direct calls retain direct-call semantics.
- [`ar-authority.integration.test.ts`](../mappedin-pwa/src/services/ar-authority.integration.test.ts): **29 checks: 20 consistency/isolation checks and 9 explicit discrepancy characterizations.** There are no skipped authority cases and no expected-failure tests concealing these findings.
- External Mappedin SDK construction, DOM/window transport, Three constructors and sensor qualification are synthetic. Tests do not load the XR camera bootstrap or call a live Mappedin routing service. They exercise its serialized directions through the real production route builder. Heading/floor evidence is explicitly synthetic to reach the qualified guidance branch; no venue qualification is implied.
- Full regression suite: **1,149 passed, zero failed, four existing skips**, with the two existing remote bypass flags disabled for the command only. TypeScript and all **48** AR classic-script/reference checks pass. Environment files were not edited. A passing suite includes characterization of the nine known inconsistencies; it is not architectural sign-off.
- No deployment, browser visual review, native-device or physical-venue validation was performed. No existing navigation/source files were changed. Input hashes and case results are retained in [the verification record](ar-parent-authority-verification-2026-11-17.json).

Repeat from `mappedin-pwa/`:

```sh
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 node node_modules/vitest/vitest.mjs run src/services/ar-authority.integration.test.ts --config vitest.stabilization.config.ts --configLoader runner --no-cache
VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0 node node_modules/vitest/vitest.mjs run --config vitest.stabilization.config.ts --configLoader runner --no-cache
node node_modules/typescript/bin/tsc --noEmit
node scripts/check-ar-scripts.mjs
```

**Sign-off boundary:** the accepted progress/arrival subset is verified for live PWA sessions. The broader requirement—one parent authority for route updates, active maneuver/segment/leg and floor transitions—remains unmet until the specified contract, consumption and transport fixes pass acceptance tests.

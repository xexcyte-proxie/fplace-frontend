# AR readiness, rendering and ground reference — 17 November 2026

Implemented build: `20261117-ar-spatial-v9`. Baseline: the existing, uncommitted `20261117-ar-evidence-v8` workspace. Earlier stabilization, stationary-GPS, compass-cone and evidence fixes were preserved. This report describes the additional changes for the three supplied iPhone screenshots.

## Findings and limits of the evidence

The screenshot combines four different concerns: a running camera, a generic active badge, an uncertainty instruction, and rendered chevrons. Camera activity and mesh existence never establish geographic registration. With GPS alone and no independently qualified venue localization, these objects cannot be certified as accurate indoor navigation.

The source review confirmed these defects:

1. **Rendering had a scheduling gap.** World path generation, incremental mesh creation and retained geometry did not require readiness themselves. The material gate ran in the navigation pipeline's `onUpdate`; it did not run at the actual Three.js draw boundary. Geometry created after that check could have default-visible materials. The gate also omitted the camera-attached alternate renderer. HUD updates had their own 200 ms cadence and separate readiness evaluations.
2. **Status setters could overstate readiness.** Engine startup returned the literal `AR active`, and HUD callers could set that status without consulting the current evidence. A running preview and initialized world tracking were also combined into one `cameraReady` condition, so a preview without a world camera could be told to start its camera again.
3. **Registration used the display point.** `resolveCalibrationAnchor` preferred `getDisplaySnap()`. In parent-live mode that can differ from the committed navigation point. Registering a world to display smoothing introduces an avoidable map-to-world offset.
4. **Manual height functionality remained installed.** The button, dialog, input, handlers, configuration mutation and styles were still present. The checkout placed the button in trip details; the screenshots show a floating instance. Removing the feature entirely resolves both arrangements without relying on its location or CSS winning an override.
5. **Floor configuration was duplicated.** Registration defaulted to 1.35 m in more than one place; renderer fallbacks used different vertical offsets. The floor was an estimate, not an engine-detected surface or verified map level.
6. **A stale accepted fix could lose its specific diagnosis.** Localization checked acceptance before the original timestamp. Once the parent withdrew acceptance for an expired fix, the child reported unavailable rather than stale. It now preserves the stale diagnosis while retaining the same blocking policy.

The screenshots contain no original GPS accuracy, observation timestamp, acceptance flag, registration descriptor or tracking status. Consequently they cannot identify which position predicate failed at that instant. Nor can they prove the duration of a scheduling gap, physical anchor drift, or a cache mismatch. The supplied assertion that the latest update was running was used as the working baseline. No conclusion here blames caching or claims to recover missing sensor observations from pixels.

## Position and instruction execution flow

`GpsPositionProvider` preserves `GeolocationPosition.timestamp` and accuracy. Orientation-only re-emissions retain that GPS timestamp; they cannot renew location freshness. GPS course and phone compass observations remain distinct heading references.

`MapApp.handleProviderFrame` records the original observation, checks the existing live-fix policy, projects it onto the existing route, and records acceptance. The existing 2D usability bounds remain **30 m accuracy, 30 m route residual, and 15 s freshness**. The separate movement policy is stricter and controls accepted metres; usable location does not itself award movement. Stationary corrections, first fix and reacquisition still do not award walking distance, and GPS cannot automatically confirm arrival.

`MapApp.getNavigationProgressSnapshot` publishes route ID/version, sequence, accepted distance, remaining distance, arrival and original observation metadata. `buildSpatialSnapshot` separates raw GPS, route projection, committed point/segment, display point, floor provenance, qualification and correction/movement classification.

The parent bridge sends that snapshot with the existing session/protocol envelope. Child `applyNavigationSync` rejects wrong identities/sequences and diagnoses inconsistent committed distance/segment, timestamp, accuracy or reliability metadata. It consumes the parent's committed floor and distance; it does not accept independent child GPS or SLAM as live parent progress.

`FplacesArReadiness.get()` evaluates the shared evidence contract. The new `presentation()` derives one rendering/presentation decision from that result. Immediately before drawing, `FplacesTrailStability` checks the scene's current materials and supplies that same readiness object to the HUD and `RouteNavigator.getLiveGuidance`. Startup status setters also consult it. Reason changes update the HUD immediately; ordinary distance refreshes retain a bounded cadence.

| Evidence condition | Primary presentation | Production arrows |
| --- | --- | --- |
| Missing route or inconsistent parent metadata | Synchronizing navigation | Hidden |
| Session failure | Live View unavailable | Hidden |
| Camera not started | Start the camera | Hidden |
| Preview running, world engine not ready | Camera preview only; Camera active badge | Hidden |
| Tracking unavailable, limited or expired | Finding your surroundings | Hidden |
| Missing/invalid raw position or parent acceptance withdrawn | Position uncertain, or Finding your location during acquisition | Hidden |
| Original observation expired | Position uncertain; location out-of-date detail | Hidden |
| GPS accepted by 2D, no qualified spatial localization | AR location not verified | Hidden |
| Qualified localization exceeds its actual accuracy bound | Position uncertain; accuracy-specific detail | Hidden |
| Missing verified floor evidence | Verify your floor | Hidden |
| Position outside qualified route residual | Check the route on the map | Hidden |
| Missing, stale, inaccurate, wrong-north or wrong-axis heading for new registration | Direction/heading-specific instruction | Hidden |
| All calibration evidence present, no registration | Align the route | Hidden |
| Qualified localization, floor, current tracking and registration | AR guidance ready | Visible, except depth/frustum/arrival clipping |
| Explicit GPS experiment with usable parent state, before manual alignment | Align GPS-AR test | Hidden |
| Explicitly registered GPS experiment | Experimental GPS-AR; persistent unverified-position/floor/facing warning | Experimental only |

The GPS-only production condition is **unqualified spatial localization**, not proof of bad GPS. Heading or registration failures do not become position uncertainty. The old child-only 10-second freshness rule remains outside parent-live compatibility mode; official parent-live guidance uses the shared original-observation policy. No GPS accuracy/freshness threshold was relaxed.

## Every arrow path and the final draw check

The default path is:

`XR8 navigation update → FplacesWorldRoute → VisualRouteState accepted section → PathGeometry.generateWorldMeshPath → IncrementalPath.extend → FloorArrows.createTrailSegment → Three.js scene`.

The incremental reconciler keeps fixed world grid slots and distinct materials around shared geometry. Progress changes membership, not the coordinates of retained slots. Depth fading changes opacity/visibility only. The optional destination marker has separately owned geometry and is a visual endpoint indicator, never an arrival decision.

Other producers were checked:

| Path | Behavior and enforcement |
| --- | --- |
| Incremental world chevrons and retained meshes | Final material check covers both existing and newly created meshes. |
| Non-incremental floor arrows and optional leading location marker | Same named-group material check. |
| Optional ribbon and legacy turn-marker group | Same check, even though disabled/removed from the default appearance. |
| Alternate `live-view-arrows-3d` camera child | A screen-relative directional arrow, not a floor anchor. Now named and included in the draw check, including cameras outside the scene graph. Its existing qualified-heading gate remains. It is not enabled as an experimental substitute. |
| Current orientation-compass CSS lane | Already gated by `canGiveNavigationInstruction`; not used as qualified world geometry. |
| Old `live-view-arrows.js` compatibility lane | Not referenced by current `index.html`; now also fails closed if explicitly loaded. |
| Stability reference mesh | Diagnostic opt-in only; follows the same render permission. |
| Camera-preview fallback | Does not establish world tracking or registration; cannot qualify floor arrows. |
| Demo/simulator inputs | Not a production qualification or an experimental-GPS qualification. Existing parent-live isolation remains. |

The new scene `onBeforeRender` wrapper runs after an earlier callback, catches late-created geometry, applies material visibility, and refreshes HUD readiness before render-list construction. It preserves destination/near-camera object visibility and material opacity. Repeated attachment is idempotent; detachment restores the previous callback. This ordering was checked against the pinned [Three.js r160 renderer source](https://github.com/mrdoob/three.js/blob/r160/src/renderers/WebGLRenderer.js), where the scene callback precedes `projectObject`.

Tracking loss, pause, detach, recentering and accepted floor changes retain existing invalidation/recovery behavior. A valid transform is retained during a temporary position-evidence failure, but its materials are hidden. Recovery cannot invent localization or heading evidence. Parent route delivery already invalidates old geometry; an added integration case verifies it cannot survive into a draw between ordinary update callbacks.

## Explicit experimental GPS-AR

Development is possible without pretending GPS is surveyed indoor positioning. The new opt-in is `experimentalGpsAr=1` on the parent page. It is forwarded through cold load, preload and warm activation, and reset to false on production activation. Ordinary users receive no height/debug settings.

The experiment requires parent-live, matching route/map/version, original fresh GPS, parent acceptance/reliability, finite accuracy, a valid committed point and same-floor nonzero committed segment, running camera/world engine, healthy tracking, and no synchronization/session error. It cannot render through unavailable GPS, stale observations, tracking loss or ambiguous floor connectors.

The **Align test to route** action explicitly asks the tester to face the active direction shown on the map. At that tap/request it creates a deliberately assumed registration: `mode: experimental-route-facing`, `headingReference: assumed-route-facing`, scoped to route/version/map/floor/world session. The initial yaw assumption is visible and recorded. This is not an automatic route-bearing fallback for production calibration and does not repair or certify compass accuracy. Automatic calibration cannot create this registration.

Experimental registration never sets qualified localization, `canShowWorldGuidance`, `canGiveNavigationInstruction`, or a calibrated true-north camera heading. Its world meshes use a separate experimental render permission. The HUD does not issue qualified walking/facing commands from this guess. Turning the flag off hides these meshes. Arrival and progress remain entirely parent supplied. If the tester faces the wrong direction during alignment, the experimental transform will be wrong; that limitation is explicit rather than concealed by a compass or accuracy claim.

## Metric geometry, perspective and floor

XR8 remains configured with `scale: absolute`; the code uses metres, not a responsive height-normalized coordinate system. Selecting metric mode does not prove a particular phone's physical tracking scale.

The existing shared chevron is 0.75 m × 0.60 m before X/Z scale 1.3: **0.975 m × 0.78 m** rendered. Extrusion is 0.018 m × thickness scale 1.12: **0.02016 m**. Spacing remains **2 m**, horizon **8 m**, with a maximum cap of six; the horizon usually yields four ahead. These dimensions and spacing were not reduced to mask perspective.

For equal-width objects at camera depths `d1` and `d2`, projected width is proportional to `1/depth`; their width ratio is `d2/d1`. The nearest chevron being much larger is therefore expected in principle. A screenshot without camera intrinsics, tracked depth and transforms cannot establish that its exact size is correct. The existing fade starts at 0.8 m camera depth and reaches full opacity after another 0.6 m; meshes do not billboard or follow the camera to maintain apparent size.

Geographic coordinates are converted to an east/up/south metric frame. With anchor yaw offset `a`, the horizontal transform remains `X = east*cos(a) - south*sin(a) + anchorX`, `Z = east*sin(a) + south*cos(a) + anchorZ`. Production `a` is raw camera-forward yaw minus qualified true-north camera heading. The parent committed point now anchors that transform, rather than the display-smoothed point. Visual tangent sampling rotates arrow glyphs along the supplied polyline; it does not select another route or award progress.

`config.js` now centrally defines `estimatedCameraHeightM: 1.5`. This is an engineering assumption about the camera-to-floor distance at registration, **not** building elevation, map-floor identity, tracking-scale evidence or localization qualification. With no usable measured ground, registration samples `groundY = cameraY - estimatedCameraHeightM` once. Meshes sit at `groundY + groundOffsetM`, currently **0.02 m**; the extrusion extends above it. The ground is frozen within the registered world/floor. Raising, lowering or tilting the phone does not update it.

The installed XR8 integration exposes a metric camera pose but has no reliable measured-floor adapter. The new ground-reference resolver prefers a fresh, finite, horizontal, metric engine-floor observation from the same world session when one is actually supplied. Otherwise it retains the valid existing plane or uses the configured estimate. No engine plane is synthesized. Tests use explicitly synthetic measured-plane data; this is not a newly installed positioning provider. Surface measurement and verified map-floor identity remain separate (`surfaceMeasured` versus floor evidence); ground registration does not set `physicallyVerified` true.

All manual height input/dialog/control IDs, handlers, per-call height adjustment, configuration mutation and CSS were removed. Invalid internal height configuration cannot create a new estimated floor. Explicit realignment reuses the current world/floor plane; world/floor invalidation requires a new reference.

| Physical action | Expected software behavior / remaining physical check |
| --- | --- |
| Stand and rotate, tilt or turn around | Fixed mesh/anchor transforms; view projection/frustum and facing coaching change. Validate tracked orientation on the phone. |
| Raise/lower or sidestep | Plane and mesh transforms remain fixed; perspective/parallax changes. No camera-follow compensation. |
| Walk forward/backward | Parent accepted progress controls slot membership in both directions. Camera depth changes only visual fading. |
| Stop or receive a display correction | No renderer-created movement, arrival or anchor revision. Actual coherent GPS drift remains an inherent positioning limitation. |
| Lose tracking, pause or recenter | Hide/invalidate as appropriate; settle and realign under the existing recovery policy. |

## Layout and status

The obsolete height overlay is gone. Instructions and the floor chip now share a vertical layout stack, so wrapping grows the card instead of colliding with a fixed floor-chip top position. The header uses its existing four-cell design with a consolidated grid rule, bounded/wrapping badge, and left/right safe-area insets. A later rule already provided four columns in the baseline; no claim is made that the screenshot's overlap was caused by a three-column header. Landscape keeps the guidance stack on the left and destination sheet on the right. Existing 44 px controls, focus outlines, announcements, reduced-motion handling and destination/arrival flows remain.

`Camera active`, `Camera preview only`, tracking acquisition, location/heading/alignment prerequisites, `AR guidance ready` and `Experimental GPS-AR` now describe distinct states. A startup callback cannot overwrite an uncertainty or experimental state with a green `AR active` claim. Prerequisite and experimental cards now have explicit compass/flask glyphs; unsupported icon names previously fell back to a forward arrow. No additional user-facing debug panel was introduced.

## 2D authority and remaining architecture gaps

The current task did not modify MapApp, GPS provider, markers/cone, movement/arrival acceptance, spatial snapshot construction, route progress or coordinate transformation. Before/after SHA-256 hashes for nine critical files are recorded in the companion verification JSON. Bridge changes forward an explicit display/testing flag; they do not change navigation values.

Existing parent route/session/sequence checks, committed distance/segment consumption, floor invalidation, correction classification, stationary-drift handling and parent-owned arrival remain enforced. Camera pose, arrow fades, slot changes and experimental alignment cannot write accepted 2D metres or confirm arrival.

**A full single-authority sign-off is still inappropriate.** The previously documented AUTH-01 through AUTH-06 remain: AR reconstructs maneuver text/timing, selected versus active leg semantics are incomplete, connector types are reinterpreted, zero-horizontal floor connectors can be ambiguous, and the parent snapshot lacks one complete atomic maneuver/leg/transition decision. These were not silently redesigned while preserving 2D behavior. The exact required fix remains a versioned parent decision containing accepted segment/t, active navigation leg, maneuver ID/action/text/distance, connector/transition/floor decision, progress/remaining, correction and arrival, tied to route/session/sequence. Parent-live AR must consume that decision without its local maneuver fallback. See [the authority report](ar-parent-authority-report-2026-11-17.md); later evidence fixes resolved its transport/floor-binding AUTH-07/08/09 findings, not these six contract gaps.

## Build identity and diagnostics

Parent default build, child configuration and every local script/style query now use `20261117-ar-spatial-v9`. Protocol remains version 2. Source, `public/ar` and `dist/ar` contain identical AR assets. Existing warm-iframe build compatibility checks remain. The current HTML loads `orientation-compass.js`, not the old `live-view-arrows.js` lane. PWA `positioning=mappedin&useGpsProgress=0` means consuming parent position rather than starting child GPS; it is not evidence of an indoor positioning provider. Raw GPS provenance remains GPS.

No remote deployment or device-cache inspection is claimed. Per the user's direction, server/URL investigation was discontinued. The existing service worker uses versioned precache assets and stale-while-revalidate AR runtime caching; that topology could retain old documents, but the screenshots do not establish that it did.

### Follow-up: why the removed control was still accessible

After the user reported that the button remained accessible, process inspection found that the port 5173 Vite listener (PID 84388 at inspection) had its working directory at `/Users/mac/fplaces/mappedin-pwa`, on the separate `pwa-demo` checkout. Its repository-relative AR source still contained the full Floor Height button/dialog implementation and build ID `20261031-arrival-parity-v1`. The changes verified above were in `/Users/mac/fplaces/.worktrees/pwa-mvp`, on `pwa-mvp`. Source/package parity in the edited checkout did not verify what that other server was serving. The earlier verification missed this checkout-to-server handoff; the user's observation was valid. No cache diagnosis is needed to explain this source mismatch.

The old listener had exited by the time of the switch. The updated checkout was first tested on temporary port 5174, then started on port 5173 with `npm run dev -- --configLoader runner --host 0.0.0.0 --port 5173 --strictPort`. The temporary server was stopped afterward. Direct HTTPS requests to the actual port 5173 listener now verify **all 62 AR assets against the updated source**, including absence of the removed button/dialog/input IDs, and verify the parent configuration's v9 build default with no AR URL/build override. The new listener's working directory was verified as the updated worktree. Evidence: [served-asset verification](ar-serving-verification-2026-11-17.json).

This follow-up did not merge or overwrite the other checkout's uncommitted MapApp, forum or test-venue changes, and did not change navigation code. An already-open iPhone document must reload to execute the newly served application. This is a verified local server correction, not a claim to have inspected the iPhone's current DOM or service-worker contents. Future development sessions for these changes must start from the updated worktree directory.

Diagnostics remain bounded and opt-in. Exports now include requested/child build IDs, loaded script URLs, controller script URL, experimental flag, configured height, render presentation, anchor/ground, raw camera pose and per-arrow transforms. `FplacesTrailStability.lastDraw` exposes the latest read-only mode/visibility/reason decision. Capture/replay retains original position, heading, tracking, registration and synchronization evidence and now reconstructs experimental presentation separately from production readiness. The existing CLI replays the same capture. Script URLs and service-worker controller metadata do not claim to inspect every cached response body.

## Files and verification

Main implementation: `ar-nav/config.js`, `js/spatial-contract.js` and its declarations, `js/ar-readiness.js`, `js/trail-stability.js`, `js/xr-nav-scene.js`, `js/anchorEngine.js`, `js/live-view-hud.js`, `js/route-navigator.js`, alignment request/recovery, world/path/alternate/legacy rendering hooks, diagnostics, `index.html` and `css/ar.css`. Parent edits are confined to build config, bridge launch flags and the warm-iframe option type. The verification JSON contains the complete task-relative changed-file list, distinguishing this work from the pre-existing dirty workspace.

Added deterministic suites: `src/ar/render-presentation.test.ts` and `src/services/ar-render-recovery.integration.test.ts`. Extended UI reason/status coverage; updated height tests for the intentionally removed feature. One synthetic legacy fixture now performs actual anchor calibration instead of installing a registration descriptor on an uncalibrated anchor.

Validation: **1,317 passed, zero failed, four pre-existing capability skips**; 47 cases added to the 1,270-pass baseline. Coverage includes production/experimental separation, missing/stale/inaccurate GPS, withdrawn acceptance, heading axis, unverified floor, tracking/session/sync/registration failures, restoration, late geometry, camera children outside the scene, route replacement, fixed transforms under camera movement, committed-point anchoring, height/measurement validation, no manual height UI, status truthfulness and experimental replay. Existing stationary-GPS and parent-authority tests also ran.

TypeScript and production build passed; **48 classic-script syntax/reference checks**, **two deployment packaging tests**, and **62-file source/public/dist parity** passed. Slop checks: zero errors, six pre-existing duplicate-helper warnings. Browser connection failed before navigation; DOM and CSS contract tests are not a rendered-layout pass. Three.js constructor doubles and synthetic evidence are used in the offline integration tests; no physical scale, floor, compass or indoor-localization certification is implied.

Remaining device validation: portrait at 320/375/390 px, long text/large type, safe areas and landscape; verify that no old height control remains in the newly loaded document. In explicit experimental mode, record standing rotation, height changes, sidesteps, measured forward/backward steps, pause/recenter/tracking loss and recovery. Compare camera displacement, anchor revision and retained mesh transforms; distinguish expected perspective changes from actual tracking drift. Validate estimated ground contact and tracked metric scale with real measurements. Production world guidance still requires genuine independent position/floor/heading/registration evidence; none was fabricated for these tests.

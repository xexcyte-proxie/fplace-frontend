# Fplaces AR: comprehensive investigation

14 November 2026 · working tree based on `e6f6c5e` · investigation only

## 1. Findings and recommended direction

**The current implementation has a real camera-tracked, world-space route renderer. It does not establish sufficiently reliable indoor location and map-to-world registration for production indoor navigation.** Rendering improvements cannot supply those missing measurements.

The active MVP path is more disciplined than some earlier documentation suggests: the working 2D application owns navigation progress and destination completion, and AR consumes ordered `parent-live` snapshots. The child does not advance that clock from elapsed time, phone rotation, or SLAM translation. Preserve this integration and the existing 2D route generation.

The principal remaining problems are:

1. Automatic visual calibration can proceed without a qualified location or absolute heading. When compass data is absent, it substitutes a route bearing for the user's actual facing. Manual alignment has stronger heading checks, so the same situation can pass automatically and fail manually.
2. Relative orientation can be exposed as an absolute compass heading. A mathematically correct transform built from that measurement can still point the route in the wrong physical direction.
3. Rendering and text use different readiness rules. A packet marked `positionReliable:false` produces “Position uncertain,” while a calibrated trail remains visible under healthy camera tracking. The initial caption can say “Route ready” before location acquisition succeeds.
4. The HUD's geographic target is a chord to a point up to 14 meters ahead. It can cut across a corner or point almost backward before a hairpin. The trail's segment tangents are a different calculation and need separate diagnosis.
5. Off-route residual, actual provider identity, heading reference, and floor confidence do not survive the normal navigation snapshot. Projecting a dot onto a route is not evidence that the person occupies that route or floor.
6. Transport and lifecycle defects remain: same-version leg changes are rejected as duplicate routes; direct delivery reports success without examining acceptance; separate-origin hosting has broken return/control paths; End navigation currently behaves as Back.
7. Real-device registration, scale, floor placement, drift, interruptions, performance, permissions, and accessibility have not been qualified by this investigation.

**Recommended direction:** retain Mappedin routing, parent navigation authority, the coherent local coordinate conversion, immutable visual route sections, and stable trail slots. Introduce an explicit localization/registration contract and a single readiness policy before changing presentation. Qualify one venue positioning method and one supported deployment path. Replace only the unsupported localization/registration assumptions and incompatible legacy branches that cannot meet that contract. A wholesale 2D or renderer rewrite is not justified by the evidence.

The [issue register](ISSUE-REGISTER.md) specifies observed behavior, expected behavior, root-cause confidence, evidence, severity, reproduction, recommendations, dependencies, regression risks, and verification for each finding. It is part of this report.

## 2. Scope, evidence, and limits

### Baseline and preservation

The primary source is this worktree, including its existing uncommitted changes. At entry, 22 tracked files were modified and two files were untracked. Relevant existing changes included the launch-label build, first-frame rendering, timestamp/accuracy propagation, alignment requests, and parent navigation refreshes. They were inspected, preserved, and included in the findings. No `AGENTS.md` was found in the repository/ancestor locations inspected.

The current source build ID is `20261114-ar-launch-label-v5` in both [AR config](../../ar-nav/config.js) and [PWA config](../../mappedin-pwa/src/config.ts#L32). Earlier readiness notes describe different baselines. In particular, their claims that the child always fabricates 4-meter live accuracy and ignores the original live timestamp are stale for this working tree.

No application implementation, environment file, dependency, or deployment was changed. The only repository additions made for this investigation are the report and its evidence artifacts in this directory. A 548-file content baseline, including local environment files, was checked before these documentation additions: no pre-existing file had changed. Credential values were not included in the report or command output.

### Evidence vocabulary

- **Confirmed / controlled:** executed current source in an offline harness, with the input and result recorded.
- **Code-confirmed:** the execution path is directly established by source, but no handset behavior is claimed.
- **Architectural limitation / missing capability:** required evidence or implementation is absent from the inspected path.
- **Hypothesis / device validation:** plausible explanation requiring a device trace or measurement.
- **Recommendation:** a proposed change, not implemented or verified as a fix.

Offline harnesses exercise the actual classic AR scripts and extracted parent functions. Their camera, DOM, and default Three constructors are doubles. They do not simulate XR8's visual-inertial tracking, native permissions, GPU rendering, magnetic interference, or the physical environment. Existing fixture progress is explicitly supplied by tests; it is not evidence of physical movement.

### Checks actually completed

| Check | Result and interpretation |
| --- | --- |
| Targeted AR/position/routing/integration/UI checks | **38 files; 429 tests passed, one skipped.** The skipped case requires real Three.js for frustum behavior. |
| Broader offline suite, external `.e2e.test.ts` excluded | **161 files; 1,065 tests passed, two failed, four skipped.** Not a clean full-suite pass. |
| Full-suite failures | `venue-presence.test.ts` expects the remote AR bypass off; `api-backed-screens.test.ts` expects remote commenting blocked. Existing local bypass flags are enabled. They were not changed to make the suite pass. |
| TypeScript | Existing compiler, `tsc --noEmit`: passed. |
| Classic AR scripts | Existing `check-ar-scripts.mjs`: **45 scripts and index references passed**. This checks syntax/references, not camera behavior. |
| Runtime source/public mirror | **55 runtime files compared; none missing or different**, excluding README, hosting metadata, and `.DS_Store`. |
| Controlled reproductions | Assertions describing current defects and preserved safeguards passed; results linked below. |
| Production build | Not run here: `prebuild` deletes and recopies `public/ar`, which would mutate the packaged implementation during a read-only investigation. |
| Physical/device/browser visual qualification | Not performed. No camera session, surveyed walk, screen-reader pass, FPS, battery, or thermal result is claimed. |

Results are preserved in [verification-results.json](verification-results.json) and [reproduction-results.json](reproduction-results.json). [input-manifest.json](input-manifest.json) records SHA-256 hashes for 146 relevant working-tree inputs, including pre-existing edits, so later reproductions can identify source drift. The installed validation runtime was Node 26.0.0, Vitest 4.1.10 and TypeScript 5.9.3; declared package ranges are not the same as these resolved versions. The delivered harness was rerun successfully and its semantic results matched the saved evidence. The harness is [reproduce.mjs](reproduce.mjs); run from the repository root using installed dependencies:

```sh
node docs/ar-investigation-2026-11-14/reproduce.mjs "$PWD" /private/tmp/fplaces-ar-audit-20261114
```

It reads application source, transpiles test support/extracted TypeScript in memory, and writes its generated runtime/results into the specified temporary directory. It neither changes the application nor installs dependencies. Its historical `F03`, `F04`, etc. keys identify reproduction cases, not issue-register numbering.

Local Markdown links, referenced source line bounds, JSON files, SVG XML, and reproduction-script syntax were checked. The Browser connection failed before navigation during an attempted diagram review, and the available native image converter could not rasterize the SVG. No rendered diagram/browser layout verification is claimed; the diagram is generated from the recorded geometry and passed structural validation.

The Vitest runs used a temporary config with `root` set to `mappedin-pwa`, cache/output paths under the temporary audit directory, `environment:'node'`, four workers, `include:['src/**/*.test.ts']`, and external `**/*.e2e.test.ts` excluded. It did not load the build's asset-copy/SSL plugins or override runtime environment values. The focused filters were `src/ar`, `src/position`, `src/routing`, MVP integration, navigation presence, location-permission sync, AR screen, arrival parity, and live navigation UI tests.

## 3. Current architecture and actual control flow

### Active PWA path

```mermaid
flowchart TD
    A[Mappedin mapData.getDirections] --> B[Route builder: geometry, legs, floors, identity]
    B --> C[Existing 2D map and navigation state]
    P[GPS / optional indoor provider] --> Q[Fix validation and route projection]
    Q --> C
    C --> S[Navigation snapshot: parent-live, route/version/sequence]
    B --> D[PWA bridge: direct / postMessage / storage / short hash]
    S --> D
    D --> E[AR RouteBridge and RouteNavigator]
    E --> F[Visual route sections and route progress]
    G[XR8 local camera pose] --> H[Spatial alignment and anchor]
    I[Orientation events] --> H
    F --> H
    H --> J[Geo-to-world route points]
    J --> K[Incremental world trail]
    G --> K
    E --> L[Live guidance and HUD]
    H --> L
    K --> M[Three.js overlay over XR8 camera feed]
    L --> N[DOM overlays and trip sheet]
    N --> O[Parent controls: back, minimize, done]
    O --> C
```

This is a Vite/TypeScript PWA containing a classic-script AR document in an iframe. The AR code is not a React subtree or a separate npm application. Its services are global `window.Fplaces*` objects, one `RouteNavigator`, module-closure state, and shared `__fplaces*` flags. Parent state lives in the app store and `MapApp` instance. `services/ar-service.ts` is a re-export of `position/bridge.ts`, not another AR implementation.

The default iframe URL is same-origin `/ar/`. Vite serves the real `ar-nav/` source through middleware during development/preview. Production prebuild copies `ar-nav/` into `mappedin-pwa/public/ar`, then Vite packages it. A separate `deploy-ar`/Netlify path still exists but is not functionally equivalent to the default deployment.

### Engine and rendering

[index.html](../../ar-nav/index.html) loads Three.js **0.160.0** and the **8th Wall engine binary** and XRExtras through CDN scripts. XR8/XRExtras float at `@1`; they are not locked through the PWA package lock. The script preloader executes before the configuration script and chooses the binary URL immediately on secure mobile contexts.

[FplacesXrNavScene.start](../../ar-nav/js/xr-nav-scene.js#L598) registers the mobile pipeline in this order:

1. `XR8.GlTextureRenderer.pipelineModule()` draws camera pixels.
2. `XR8.Threejs.pipelineModule()` owns the scene, camera, and renderer.
3. The Fplaces renderer patch suppresses color clears and clears depth before Three rendering.
4. `XR8.XrController.pipelineModule()` supplies local camera tracking.
5. Optional XRExtras FullWindowCanvas handles canvas sizing.
6. Fplaces exception and navigation modules manage state, meshes, and HUD.

`XrController.configure({enableLighting:false, scale:'absolute'})` is called before controller construction. `XR8.run` requests an opaque canvas and `preserveDrawingBuffer:true`. The camera feed and AR are rendered in the same canvas; the `<video id="camera">` is a separate preview/recovery branch and normally hidden. Mobile does not open a second preview camera before XR8 owns the camera. [Renderer patch](../../ar-nav/js/fplaces-xr-renderer-patch.js#L49).

The engine binary and pipeline pattern remain documented integration paths; an empty platform app key alone does not establish that the active binary path cannot work. Absolute mode provides metric poses after scale estimation, not a surveyed indoor location. [8th Wall engine overview](https://8thwall.org/docs/engine/overview), [scale configuration](https://8thwall.org/docs/api/engine/xrcontroller/configure).

### Responsibility inventory

The status below describes reachability and behavior, not field qualification.

| Module(s) | Responsibility and current status |
| --- | --- |
| PWA `services/route-planner.ts`, `routing/build-route-payload.ts` | Active Mappedin route generation and drawing; serializer, floor propagation, legs, route/version/hash/checksum. Preserve. |
| PWA `services/map-app.ts` | Active product entry gates, provider ownership, route progress, snapshots, arrival, and AR presentation. Large integration owner; not a reason to rewrite working 2D navigation. |
| PWA `position/bridge.ts`, `position/ar-pip-shell.ts`, `ar/domain/warm-iframe.ts` | Active iframe preload/reuse, delivery, permissions, presentation, PiP, and parent events. |
| PWA `position/providerRegistry.ts`, `positionProvider.ts`, provider modules | Active live source selection and lifecycle. GPS is the baseline; optional IndoorAtlas/BLE require capabilities/configuration. |
| PWA `map/markers.ts` | Active Mappedin BlueDot adapter. `applySimulatorFrame` is currently an alias for applying a provider frame; the name does not establish simulated movement. |
| `config.js`, `mobile-device.js` | Active configuration and user-agent/touch-based desktop exclusion. |
| `bootstrap.js` | Active orchestration, route wait, camera launch, warm parking, recovery, 1.5-second readiness/navigation heartbeat. |
| `camera-start.js`, `xr-nav-scene.js` | Active gesture/permission/start watchdogs, XR session and calibration entry point, per-frame processing. |
| `fplaces-xr-renderer-patch.js` | Active mobile render monkey patch; alternate desktop background branch is normally blocked by desktop entry policy. |
| `route-services.js`, `route-bridge.js` | Active validation/version handling, route ingestion and acknowledgements, position/progress transport, Flutter compatibility hooks. |
| `route-navigator.js` | Active parent snapshot consumer, maneuver enrichment, distances, target bearing, local/legacy GPS/simulator branches, arrival latch. |
| `geo-math.js`, `route-geometry.js` | Active local projection, bearings, distances, snapping and path sampling; analogous PWA helpers are separately implemented. |
| `anchorEngine.js`, `spatial-alignment.js`, `alignment-request.js` | Active map/world registration, tracking validity, pose-jump/drift guards, manual recovery, one pending alignment request. |
| `slam-heading.js`, `route-lane-heading.js`, `orientation-compass.js` | Active heading/reference/smoothing services. DOM compass lane loop exists but is not the normal XR renderer. |
| `slam-pose-bridge.js` | Camera translation predictor is activated/calibrated, but parent-live progress bypasses it. Legacy/local fusion is approximate. |
| `visual-route-state.js`, `world-route-scene.js`, `pathGeometry.js` | Active event-built route sections and anchor-revision mesh ownership. Ribbon and floating turn-marker code exist but are disabled/removed from the default visuals. |
| `world-floor-arrows.js` | Active shared shallow chevron mesh factory. Legacy dense trail, special turn arrows, red leading location marker and quaternion leader remain alternate branches. Red marker is off. |
| `incremental-path-spawn.js`, `incremental-ar-path.js` | Active fixed-mark slot selection, occupancy, material fade, reconciliation, destination marker and cleanup. |
| `ar-quaternion-alignment.js` | Active Euler tangent convention; quaternion/waypoint helpers also support alternate renderers. The default incremental trail is not camera-billboarded or quaternion-steered each frame. |
| `trail-stability.js`, `trail-diagnostics.js` | Active tracking material gate; optional fixed reference arrow and bounded diagnostic recorder. |
| `live-guidance.js`, `live-view-hud.js`, `lv-chrome.js` | Active facing-derived primary text, launch labels, route stats, arrival, bottom sheet, parent actions. |
| `ar-guidance.js`, `ui-icons.js` | Active native information dialog/focus return and inline SVG icons. |
| `floor-transitions.js`, `indoor-position.js` | Active floor section/transition helpers and legacy venue-source trust heuristics. They do not provide localization. |
| `live-view-minimap.js` | Route/dot rendering code remains; CSS permanently hides the minimap. |
| `live-view-arrows-3d.js` | Loaded alternate camera-attached leader if world route is disabled. Not the default trail. |
| `live-view-arrows.js` | Present but absent from the active index script list; older overlay implementation. |
| `fallback-nav.js` | Camera preview is reachable; the old full compass fallback `start()` is not called by current bootstrap. |
| `demo-sim-walk.js` | Loaded; opt-in standalone/demo motion nudges and callable timer/nudge helpers. Default PWA parent-live rejects competing writes. |
| `visual-tracking-quality.js`, `camera-luma-sampler.js`, `lighting-compass-prompt.js`, `visual-tracking-monitor.js` | Loaded experimental/legacy lighting classification; default `poorLightingPrompt:false` disables monitoring. Not a floor/tracking-quality measurement system. |
| `slam-diagnostics.js`, `ar-debug.js` | Active diagnostics, error hooks, console helpers. SLAM console checks remain always on despite `arDebug=0`. |
| PWA `ui/ar-navigation-screen.ts`, `ui/ar-navigation-data.ts` | Alternate tested HTML/view-model code; no production TypeScript importer found. Its stylesheet is imported, but the live AR interface comes from `ar-nav/index.html`. |

### Shared state and synchronization

The normal parent snapshot carries along-path meters, remaining meters, completion, coordinates, heading, floor, `parent-live`, route ID/version, increasing `navigationSequence`, `positionReliable`, acquisition status, original `positionTimestamp`, and `positionAccuracy`. [Contract](../../mappedin-pwa/src/position/types.ts#L32), [snapshot producer](../../mappedin-pwa/src/services/map-app.ts#L7616).

The child validates matching identity and increasing sequence, stops its own GPS, and refuses competing local position writers. It reuses simulator-named functions to sample the route at the accepted distance. For a committed authority, `tickParentSimDisplayAlong` returns the accepted value exactly: it does not extrapolate. Arrival requires the parent completion flag. [Consumer](../../ar-nav/js/route-navigator.js#L513), [clock guard](../../ar-nav/js/route-navigator.js#L433).

Remaining weaknesses include globals with overlapping semantics, multiple partly independent readiness representations, no complete sensor provenance, weak control-session ownership, and mirrored geometry/validation code. Those are targeted boundary problems. The useful separation between parent navigation and child visualization should remain.

## 4. Full navigation lifecycle

| Stage | Actual execution, inputs, assumptions, and failure conditions |
| --- | --- |
| 1. Open AR | `MapApp.openAr` checks mobile access, venue presence, active route, and guest eligibility. It then calls `enterArFullscreen`. Local remote-access bypasses affect eligibility, not localization. A guest trial is consumed after shell launch, before useful tracking is established. [Entry](../../mappedin-pwa/src/services/map-app.ts#L7158). |
| 2. Camera permission | Parent primes camera/motion choices; same-origin camera uses `reuse-only` so the child owns the stream. The child checks hints/stored state and permission API where available. A cached choice is a hint, not browser authorization. Lost gesture activation can require an iframe Start tap. |
| 3. Engine initialization | A hidden iframe may already have scripts/pipeline warm. Route delivery precedes activation. Bootstrap chooses binary by default; camera Start invokes `XR8.run`. CDN failure, CSP, offline cache misses, unsupported APIs, stale gestures, or a black canvas can interrupt startup. Engine presence, pipeline ready, run called, camera started, and spatial readiness are distinct states. |
| 4. Device tracking | XR8 exposes camera pose and `reality.trackingStatus`. `spatial-alignment.observe` accepts NORMAL/LIMITED and additional internal states; a transition away from NORMAL invalidates the anchor. No app-side visual feature localization is implemented. |
| 5. User position | Parent live provider emits observations. `isUsableLiveFix` rejects invalid coordinates, accuracy above 30 m, negative/nonfinite accuracy, and age beyond 15 seconds. Route snap must be within 30 m. Accepted observations drive parent state. A seed may instead be the last dot or route origin; that seed does not prove presence at the origin. [Fix policy](../../mappedin-pwa/src/position/domain/live-fix-quality.ts). |
| 6. Orientation | Child binds orientation events after camera/sensor permission handling. SLAM heading maps camera yaw using a calibration offset. Calibration normally uses the raw compass accessor, but automatic calibration falls back to target route bearing. Relative alpha, unqualified accuracy, stale headings, magnetic bias, pitch and screen rotation can corrupt this reference. |
| 7. Route retrieval | Parent builds a payload and delivers directly when same-origin, otherwise via postMessage, with storage/short-hash fallback. Child validates fields, route versions and optional checksum. The payload contains the real 2D route. It is not generated by the renderer. |
| 8. Route transformation | `executeDemoCalibrationFlow` obtains `getDisplaySnap`, camera X/Z, resolved heading offset and estimated floor Y. AnchorEngine projects geographic points to local east/south meters and rotates/translates them into the XR world. Unknown actual position is not solved by this transform. |
| 9. Placement selection | VisualRouteState selects the contiguous same-floor/leg section using accepted global progress. PathGeometry subtracts section start distance. The default committed path uses parent distance, not camera nearest-segment progress. Slots are selected within an 8 m horizon on a 2 m grid. |
| 10. Mesh rendering | A shared extruded chevron geometry and separate translucent material per slot are attached to scene groups. Retained slot transforms stay fixed; new slots fade in. Camera depth hides near/behind-camera arrows. Tracking gate controls material visibility. Position quality is absent from that gate. |
| 11. Physical movement | XR8 measures local camera displacement independently. Browser GPS or optional IPS measures location. They are not interchangeable signals. Moving a phone around the body also changes camera position without the same body/route progress. |
| 12. Movement detection | Parent receives new provider observations, snaps to the route, applies continuity/stabilization/catch-up, then publishes accepted meters. Heading-only updates with the same observation timestamp do not translate the dot. Real movement can be missed by GPS; drift can imitate it. |
| 13. Instructions and arrows | Parent snapshots update accepted along-distance and maneuver index. World section/slot reconciliation updates about every 120 ms; fades/tracking run on XR frames; HUD is nominally 200 ms throttled. Camera movement alone cannot replenish committed trail slots if parent progress stalls. |
| 14. Turns/deviations | Maneuvers are enriched from cumulative instruction distances. Primary live text instead compares phone heading with a lookahead chord. Parent raw snap residual affects validation/remaining distance, but is not included in the live child snapshot; child resets its off-route distance to zero on this path. No complete automatic confidence-qualified deviation/reroute loop was found. |
| 15. Destination approach | Gold marker becomes eligible within 8 m of the final visual section's end. Trail clearing uses a 1.8 m local remaining rule and a minimum travel condition. These are visual conditions, not arrival authority. |
| 16. Arrival detection | Parent requires accuracy at most 10 m, along-distance within 0.75 m of the route end, off-route residual at most 4 m, and minimum progress. Child live authority waits for explicit parent completion. There is no independent destination checkpoint, dwell, or floor confidence requirement. |
| 17. Complete/exit | Completion latches; repeated GPS does not reopen guidance. Child arrival dialog appears in fullscreen; parent handles minimized/closed presentation. Done clears the route through `endArNavigation`. Back closes AR and preserves navigation. End navigation currently sends the same event as Back. |

### Session parking, backgrounding, resuming, and termination

On same-origin close, `parkLiveView` stops XR8, cancels pending alignment, disposes path visuals, detaches scene adapters, resets anchor and heading/pose state, stops the preview stream, and resets camera-start flags. Scripts/pipeline remain warm. Parent navigation continues. Reopening begins a new visual camera/anchor session without resetting accepted walking distance. [Parking](../../ar-nav/js/bootstrap.js#L65).

On document hiding, alignment is invalidated and XR8 pause requested. On visibility return, recovery requests `XR8.resume()` or a new run. It labels “AR active” immediately after calling resume even though pose/tracking/registration may still be invalid. Pipeline detach/pause/resume hooks also invalidate. Recovery intentionally needs manual realignment after a real interruption; a fresh run clears the previous session's manual-recovery flag. [Recovery](../../ar-nav/js/bootstrap.js#L257), [session reset](../../ar-nav/js/spatial-alignment.js#L108).

PiP minimization hides child chrome but retains camera/tracking. It is a presentation change, not a pause. Bootstrap's recurring timer remains for the lifetime of the document. Optional orientation/fallback/demo loops need separate lifecycle review. Cross-origin close cannot use the direct parking hook, and the presentation message handler merely changes chrome: full cross-origin camera shutdown is not established.

## 5. Positioning, accuracy, and coordinate registration

### What supplies location

| Source | What the current implementation actually provides | Sufficiency |
| --- | --- | --- |
| Browser geolocation / GPS | `watchPosition` with high accuracy, zero cached-age preference and 15 s timeout; original observation timestamp preserved. The browser may use multiple OS location technologies. Fplaces does not control or identify the underlying fix technology. | No guaranteed indoor corridor, room, floor, or sub-meter accuracy. A 30 m acceptance radius can span several corridors. |
| `apple_indoor` | A subclass of the GPS provider that still reports source `gps`. | No Apple indoor SDK, indoor floor estimator, or special positioning capability is implemented by this alias. |
| IndoorAtlas | Adapter expects externally supplied `window.IndoorAtlas` / possible Cordova readiness. API key alone does not supply the SDK. The repository floor-map config is empty. Invalid mapping, missing SDK/key, or initialization failure falls back to GPS. | Incomplete deployment capability in this PWA. Requires actual SDK integration/platform support, venue survey/configuration and mapped floor validation. |
| BLE | Matching venue matrix and `navigator.bluetooth` may select it. Provider additionally needs `requestLEScan`. Strongest matching RSSI beacon wins; output coordinates equal that beacon's configured position. “Accuracy” is a clamped RSSI formula, not a calibrated confidence radius. | Coarse proximity/checkpoint behavior; not continuous triangulation or corridor location. Three demo-mall matrix entries do not prove installed hardware. |
| Route origin / last blue dot | Handoff seed and route-projected coordinate. | A convenient initial estimate, not a sensor measurement or verified starting checkpoint. |
| XR8 SLAM | Local camera position/rotation and tracking state relative to an engine world. Absolute scale is requested. | Useful for short-term visual stability after registration. Does not identify venue, room, map floor, or geographic origin. |

[Provider selection](../../mappedin-pwa/src/position/providerRegistry.ts), [GPS](../../mappedin-pwa/src/position/providers/gpsProvider.ts), [IndoorAtlas](../../mappedin-pwa/src/position/providers/indoorAtlasProvider.ts), [SDK dependency](../../mappedin-pwa/src/position/providers/indoorAtlasSdk.ts), [BLE](../../mappedin-pwa/src/position/providers/bleBeaconProvider.ts), [proximity calculation](../../mappedin-pwa/src/position/providers/bleProximity.ts#L40).

Selection prefers an explicit supported source, otherwise an IndoorAtlas key, otherwise Bluetooth plus the matching matrix, otherwise GPS. The comment claiming fully configured IndoorAtlas selection is stronger than the implementation: mapping/SDK validation happens later and can trigger fallback. There is no automatic quality-driven handover from a running but persistently silent IPS to a proven alternative.

The readiness helper `positioningReadiness()` is not called in production. It also labels IndoorAtlas/BLE as room-capable based on selector identity rather than measured evidence. It cannot be used as certification.

### Blue dot and navigation observations

The map adapter uses `@mappedin/blue-dot`. Before route tracking, its own geolocation sensor can drive the visible marker through a stationary filter. During route navigation, the app disables that separate geolocation watch and injects accepted provider frames. The method name `setSimulatorParallelMode(true)` is legacy naming for this injection ownership, not proof of a running mock provider. [Marker ownership](../../mappedin-pwa/src/map/markers.ts#L143).

Provider coordinates are projected onto the selected route with continuity and floor preferences. The display can follow the raw projected position when it is within 12 meters of the stabilized odometer; otherwise it is bound to the stabilized along-position. Consequently the visible dot's coordinates and the committed progress can differ. The AR snapshot currently combines those dot coordinates with committed meters, while its display snap derives from meters. This can make a map dot, calibration anchor and progress text describe different points during catch-up.

The displayed injection mode suppresses the accuracy ring, and some marker paths cap displayed accuracy at 30 m. These display decisions do not improve sensor accuracy. Current snapshots separately preserve the provider's original accuracy/time, which is a useful recent improvement. Raw coordinates, residual, source/fallback identity and floor evidence are still missing from the live contract. [Projection/odometer binding](../../mappedin-pwa/src/services/map-app.ts#L7541), [frame handling](../../mappedin-pwa/src/services/map-app.ts#L8450).

### Actual transform

For reference latitude/longitude `(φ0, λ0)` and target `(φ, λ)`, radians, the shared AR geographic model is:

```text
R = 6,371,000 m
east  = R (λ − λ0) cos((φ + φ0)/2)
north = R (φ − φ0)
local x = east; local z = −north

δ = raw SLAM horizontal yaw − geographic facing heading
world x = east cosδ − local_z sinδ + camera_x_at_alignment
world z = east sinδ + local_z cosδ + camera_z_at_alignment
world y = ground_y + configured ground offset
```

The implementation clamps the cosine magnitude near the poles. Haversine horizontal distances supply route metrics. Cross-floor connector edges have zero horizontal progress. Parent and child have analogous implementations rather than one imported runtime module. [Geo model](../../ar-nav/js/geo-math.js#L105), [AnchorEngine](../../ar-nav/js/anchorEngine.js#L42).

Calibration binds a **route-snapped geographic point** to the **current camera X/Z**, with one yaw rotation and a separately estimated floor. That is an internally sound rigid horizontal transform when its inputs are correct. It does not estimate scale, correct map survey error, infer lateral offset, verify floor, or solve an incorrect seed. Camera registration to a route centerline implicitly treats the camera's physical horizontal location as that route point. A person several meters beside the line can therefore get a consistently displaced world route.

Example: a 10° heading error creates about 1.39 m lateral error at 8 m ahead (`8 sin10°`). A 20° error produces about 2.74 m. Location and map errors add further displacement. Smoothing a chevron cannot remove those errors.

### Floor and world anchoring

No active hit-test, plane-fitting, depth/occlusion, surveyed floor anchor, VPS, image-target registration, or persistent map anchor was found. The floor is sampled as `camera.position.y − phoneHeightM`, default **1.35 m**, and retained within that anchor/floor identity. The default offset adds **0.02 m**. `ground.physicallyVerified` is explicitly `false`. A Floor height dialog lets the user change the assumed phone height between 0.5 and 2.2 m. Raising the phone later does not intentionally raise the retained plane. [Calibration](../../ar-nav/js/xr-nav-scene.js#L443), [ground provenance](../../ar-nav/js/anchorEngine.js#L58).

Thus route meshes are world-relative, but the world/map registration and floor are estimates. They are not engine persistent anchors tied to known venue landmarks. No physical wall depth exists to occlude arrows; ordinary virtual depth testing cannot prevent a correctly rendered virtual trail from appearing through a real wall.

### Heading, uncertainty, and drift

Raw camera heading is derived by rotating camera local `−Z` into world coordinates and applying `atan2(x,−z)`. SLAM heading calibration adds the geographic offset and smooths with factor 0.32 per update. It maintains local rotation continuity, not independent north knowledge. Looking nearly vertically falls back to the previous value; no explicit horizontal-facing observability confidence is propagated.

The orientation adapter uses `webkitCompassHeading`, else `360 − alpha + screenOrientation`. It prefers recent absolute events for 1.6 seconds but later accepts relative events into the same raw accessor. Unknown compass accuracy passes the alignment reliability check. Automatic alignment uses the accessor's default 8 s freshness; manual checks use 1.5 s and known accuracy at most 30°. These are materially different contracts. The W3C `absolute` attribute distinguishes relative and Earth-referenced orientation; relative alpha alone cannot establish north. [Adapter](../../ar-nav/js/orientation-compass.js#L89), [W3C orientation contract](https://www.w3.org/TR/orientation-event/#dom-deviceorientationevent-absolute).

Existing useful invalidation safeguards are:

- NORMAL tracking sample age at most 3 seconds; fresh-session settling defaults to zero, interruption recovery to 1 second.
- Tracking transitions, pause/resume/detach, floor change and reported recenter invalidate visual alignment.
- Camera movement exceeding 1 meter within at most 100 ms invalidates the anchor; deliberate anchor revisions and longer gaps are excluded.
- Sustained difference of at least 45° between qualified raw compass and mapped SLAM heading for 1.8 seconds invalidates direction.
- Missing visible arrows for 800 ms while independently facing the route can request a recovery control.

These guards do not measure gradual translation drift, small yaw bias, map/location uncertainty, or magnetic declination. Compass disagreement can be magnetic interference rather than SLAM drift. There is no localization covariance, error ellipse, floor probability, scale confidence, or end-to-end registration uncertainty budget. [Spatial gate](../../ar-nav/js/spatial-alignment.js).

**Assessment:** this is not technically sufficient for trustworthy indoor turn-by-turn AR across arbitrary venues. At minimum it needs a verified position/floor plus an independent orientation/registration reference and a measured error budget. Possible dependencies include surveyed visual checkpoints/image targets with known pose, a validated indoor positioning SDK/native bridge, or a venue visual map/VPS. A QR identifier alone supplies place identity, not full pose/scale; an explicit facing step or measured visual target geometry is still required. BLE strongest-beacon proximity can support coarse checkpoints but should not be described as continuous precise localization without a separate validated estimator. These are options to qualify, not promises of accuracy.

## 6. Route interpretation and navigation authority

### Geometry and maneuvers

The source is `mapData.getDirections(from,to)`, and the 2D map draws those returned directions. The route builder serializes `directions.coordinates` into latitude, longitude and floor-tagged points, creates legs/maneuvers, propagates floor metadata, tags path points, chooses canonical horizontal distance, and assigns route identity/version/hash/checksum. [Generation](../../mappedin-pwa/src/services/route-planner.ts#L218), [payload](../../mappedin-pwa/src/routing/build-route-payload.ts#L33).

Route metadata includes path coordinates, maneuvers, legs, origin/destination, floor list/transitions, map/venue identifiers, lifecycle and navigation mode. Geographic path coordinates retain source order; the renderer does not intentionally reverse the polyline. Leg index ranges are approximated from instruction-distance fractions multiplied by **vertex count**, not exact cumulative distance boundaries. Irregularly sampled geometry and vertical-distance conventions can therefore misassociate instructions/legs. The child independently enriches maneuvers using cumulative instruction distances and fallback vertex lookahead bearings. These approximations need actual payload verification before being called the cause of a particular wrong turn. [Leg builder](../../mappedin-pwa/src/routing/route-leg-builder.ts#L120), [child enrichment](../../ar-nav/js/route-navigator.js#L59).

`getDirections(from,to)` is called without an accessibility preference. A navigation-mode label does not implement accessible routing, temporary closures or obstruction avoidance. Those capabilities require a defined product/data contract and supported Mappedin route options; AR should preserve the existing route's constraints rather than independently inventing a different route. This is a missing capability if those production use cases are promised, not evidence that the current 2D path generator is broken.

### Active segment, progress and deviation

Parent snapping uses the nearest segment with floor/leg scoring plus a 12 m continuity window. Continuity penalties affect selection, while the stored off-route value remains the geometric lateral residual. The child local snap implementation differs: it lacks that continuity input and includes floor/leg penalties in the returned residual. Normal parent-live operation avoids relying on that second snap for accepted distance. [Parent snap](../../mappedin-pwa/src/routing/coordinate-transformation-service.ts#L163), [child snap](../../ar-nav/js/route-geometry.js#L75).

Parent live progress uses `LiveAlongPathStabilizer` with accuracy-dependent deadband, sample-rate rejection, forward streaks and reverse acceptance. Then `advanceContinuousAlongMeters` catches up toward a nearby forward snap, capped at 2.4 m/s. This last step can bypass a stationary hold. A controlled execution of the actual parent method with six unchanged raw along-fixes at 6 m and baseline 0 publishes **1.2 → 3.6 → 6 m**, then stops. This proves bounded catch-up from a persistent displacement, not unlimited timer-driven walking. It requires incoming observations, and it does not prove that the user actually walked those meters. Treating correction/relocalization as movement needs an explicit policy. [Parent method](../../mappedin-pwa/src/services/map-app.ts#L7804), [progress domain](../../mappedin-pwa/src/routing/route-progress.ts#L196).

Raw lateral deviation can cause rejection above 30 m or add return-to-route distance when above 4 m. The live child snapshot does not carry that residual, and `applySimulatorPosition` sets its off-route residual to zero. Consequently its “Return to the route” guidance is not a reliable reflection of the parent's actual lateral displacement. Existing reroute/version transport can deliver a newly generated route, but no complete automatic off-route detection, confirmed reroute decision and recovery workflow was established. This is an integration gap, not a reason to replace Mappedin routing.

### Arrival

The parent checks accuracy ≤10 m, along tolerance 0.75 m, lateral residual ≤4 m, positive/minimum travel and nonzero route distance. Minimum travel is `min(3, max(0.75,total*0.35))`. It latches completion. The normal child follows parent completion and preserves accepted distance rather than snapping to total. Controlled execution with 4 m remaining and completion false stayed unarrived; explicit parent completion produced arrival. Existing old five-meter child arrival behavior is outside this committed path. [Arrival criteria](../../mappedin-pwa/src/routing/route-progress.ts#L131), [parent completion](../../mappedin-pwa/src/services/map-app.ts#L7866), [child latch](../../ar-nav/js/route-navigator.js#L209).

The numerical along tolerance is much smaller than the allowed position accuracy, and wrong-floor detection is not independent. No destination dwell/checkpoint confirmation exists. These limitations can still permit false physical arrival if the parent's fix/projection is wrong; they are not evidence of the old child prematurely completing current parent-live trips.

## 7. Arrows, corners, and deterministic backward-direction diagnosis

### Default trail calculation

1. `VisualRouteState.prepare` copies the accepted route and divides it into contiguous floor/leg sections; it excludes cross-floor edges and avoids joining separate visits to the same floor.
2. `WorldRoute.ensureRibbon` selects a section using floor and global along-progress. Section/route/anchor changes rebuild visuals; normal progress does not reanchor the world.
3. `PathGeometry.toVector3List` converts each point through the calibrated anchor and caches it by coordinate-array identity and anchor revision.
4. Parent along-progress is converted to section-local distance. The default committed path does not substitute camera projection or SLAM fusion.
5. Spawn selection uses a 2 m grid, at most 8 m ahead and cap 6; the horizon normally yields fewer than six arrows. Opening lead is 2 m, later pass distance 0.8 m; candidates closer than 1 m in world XZ are skipped.
6. Placement follows straight polyline segments. A tangent sample uses ±0.75 m only when accumulated bend is at most 35°. Sharp corners use their segment tangent; an exact junction chooses the outgoing segment.
7. Slots keyed by along-distance are reconciled after 180 ms stable membership. Existing positions/orientations/scales remain fixed. New meshes use shared geometry and separate materials; removal disposes the slot material, not the shared geometry.
8. Meshes fade over 280 ms. Camera local depth hides at ≤0.8 m and fades over the next 0.6 m. This changes visibility/opacity, not world coordinates.

[Section logic](../../ar-nav/js/visual-route-state.js), [world ownership](../../ar-nav/js/world-route-scene.js), [progress selection](../../ar-nav/js/pathGeometry.js#L260), [slot policy](../../ar-nav/js/incremental-path-spawn.js#L42), [placement](../../ar-nav/js/incremental-ar-path.js#L80).

The chevron shape's apex points along local `−Z` after geometry rotation. Its world Euler yaw is `atan2(dx,dz)+π`. Applying Three's Y rotation to local `−Z` gives `(-sinθ,-cosθ)`, which agrees with the segment tangent. **Twenty controlled cardinal-direction/anchor-yaw cases had minimum tangent dot product 1.0.** This supports the current convention; it does not certify real camera/map alignment. Adding another π would reverse currently correct trail geometry.

Configured physical size is about 0.975 m wide × 0.78 m long, with shallow extrusion. These dimensions are in the requested metric world; actual perceived size depends on device scale/projection and distance. A renderer-size workaround would not resolve a wrong camera pose or registration.

### Diagnostic visualization and findings

![Route fixtures, user position, lookahead and world arrows](route-diagnostics.svg)

[Open the standalone route diagram](route-diagnostics.svg). Exact coordinates, transforms and arrow rotations are in [reproduction-results.json](reproduction-results.json), under `routeDiagnostics`.

| Controlled route | Current route point | Actual next segment | Computed HUD target bearing |
| --- | --- | --- | --- |
| Existing L fixture: north 10 m, east 40 m | 8 m along the north approach | North, 0° | **80.54°**: chord to a point across the corner. |
| Existing hairpin fixture: north 20 m, east 0.5 m, south 20 m | 15 m along the north approach, 5 m before the turn | North, 0° | **171.87°**: chord to the returning segment behind the user. |

The inputs come from the geometry in `live-map-progress.test.ts:19` and `trail-stability.test.ts:84`. The harness executes the actual target-bearing and placement functions, not a rewritten approximation. The diagram transforms the same routes with a +35° geographic-to-XR yaw and camera-origin translation `(3,−2)` to show original points, world points, user, lookahead target and computed arrows.

This confirms a deterministic **HUD target-selection failure mechanism**. It does not establish that the user's reported backward mesh arrow had that cause. No captured failing user route/session was available. A route can legitimately bend back; outgoing arrows on its return segment should then face back relative to the original approach. Diagnosing an unwanted backward arrow requires its route segment, forward vector, parent distance, anchor revision and camera pose together.

### Symptom attribution

| Symptom | Established mechanisms / evidence needed |
| --- | --- |
| Whole trail rotated/reversed relative to map | Unqualified heading or route-bearing substitution can rotate registration incorrectly. Cardinal transform checks did not show a universal sign inversion. Capture actual heading reference and camera yaw. |
| HUD says turn around before a bend | Reproduced lookahead chord across a hairpin; phone-facing text also occupies the walking-instruction slot. |
| One arrow on return segment points backward | May match real route geometry. Inspect path order and tangent; do not globally flip mesh yaw. |
| Meshes follow camera | Default meshes are scene children with fixed slot transforms. Apparent movement can come from pose/scale/floor drift. Explicit alternate leader is camera-attached only when world route is disabled. |
| Jump/flicker | Existing membership/depth thresholds, route/section/anchor rebuilding, pose discontinuities, or engine relocalization can differ. Slot identity and stationary reference distinguish them. Actual device flicker is not reproduced by constructor doubles. |
| Trail fails to advance while walking | Parent-live waits for location progress; camera movement does not advance it. Stale/poor GPS can leave old slots behind until depth fading hides them. This is a localization failure, not evidence to secretly advance from time. |
| Arrows remain while location is unreliable | Confirmed: tracking gate lacks position quality. |
| Arrows through walls/wrong floor | No physical occlusion or independently established floor/registration. |
| Size changes while walking | Perspective/camera-distance and estimated world scale must be measured before concluding mesh scale changed; current retained slot scale is fixed. |

## 8. Align Route: exact behavior and limitations

The dynamic button is injected by XR scene code. Clicking creates one `AlignmentRequest`, immediately disables duplicate taps, displays “Aligning route…” and requests heading permission from that tap if needed. It polls every 100 ms, waits at most 20 seconds, and reports whether it needs camera/route, tracking, settling, heading quality or facing. It cancels on visibility loss, park/camera hooks, arrival, route/version/path identity or floor changes. Late permission results cannot complete a canceled request. [Request implementation](../../ar-nav/js/alignment-request.js).

Manual calibration requires a started camera, active route/scene, NORMAL fresh tracking, applicable settling, finite camera pose, fresh compass data, acceptable known accuracy and facing within 30° of the target bearing. **The 300 ms facing dwell controls one button-visibility branch, not `canCalibrate(true)` itself**: direct/manual readiness can pass immediately. The “finding direction” presentation can show the button before the independent-facing visibility condition passes.

On success, calibration:

- Samples the route display snap and binds it to current camera X/Z.
- Resolves the north-to-SLAM yaw; estimates or reuses the flat ground height.
- Invalidates old route meshes, calibrates AnchorEngine and increments revision.
- Rebuilds world route visuals for that anchor.
- Calibrates mapped SLAM heading and the legacy pose predictor.
- Clears manual recovery state and reports aligned.

It does **not** move/reset parent route progress or verify the person's true route location. This separation is correct. Alignment persists while its world/floor identity remains valid; merely looking away or failing to see arrows does not automatically reanchor a valid world. Phone rotation should change camera view, not retained route coordinates. A real interruption invalidates and requires explicit recovery.

Automatic calibration is weaker: heading/accuracy/facing checks are conditional on `manual:true`, and the resolver substitutes route bearing if raw compass is absent. Controlled input with eastbound route and raw camera yaw 0 produced successful automatic alignment with **−90° offset**, while manual alignment was rejected for missing compass. That is an assumed registration, not measured facing. Automatic calibration can also bind an unqualified seed while position acquisition is pending. [Gate](../../ar-nav/js/spatial-alignment.js#L154), [resolver](../../ar-nav/js/xr-nav-scene.js#L138), [calibration entry](../../ar-nav/js/xr-nav-scene.js#L404).

The UI currently cannot consistently distinguish missing absolute position, lost visual tracking and uncertain heading: all can end in generic alignment coaching, while a badge/visible trail suggests readiness. Alignment should repair a specifically identified registration problem; it should never be offered as a cure for unavailable location.

## 9. UI/UX audit

The active interface is [AR HTML](../../ar-nav/index.html), [HUD](../../ar-nav/js/live-view-hud.js) and [CSS](../../ar-nav/css/ar.css), inside the PWA's [iframe/PiP shell](../../mappedin-pwa/index.html#L74). The alternate PWA AR screen is not the runtime UI.

| Element | Current purpose/state | Assessment |
| --- | --- | --- |
| Camera canvas / preview video | XR canvas normally visible; preview video in recovery/fallback | Appropriate single-camera intent. Preview success must not imply world tracking. Black-feed recovery needs real-device tests. |
| Parent boot overlay | Spinner and “Starting Live View”; removed on child camera-start/needs-tap or 6 s fallback | Indicates camera boot, not full navigation readiness. It can finish before location/registration. |
| Start layer | Gesture-driven camera start, busy state, retry/error copy | Necessary browser accommodation. Stored grants do not remove all gesture requirements. Repeated start/retry states need a unified deadline. |
| Guidance information dialog | Safety/accuracy explanation; info button reopens; native dialog restores focus | Useful honest copy. Opens on each activation, adding friction; it does not itself gate spatial readiness. |
| Back | Posts parent close | Correct if defined as return to map while retaining navigation. |
| Map | Minimizes to map/PiP | Useful recovery access. Camera remains active; user should understand that state. |
| Tracking badge | “Starting AR,” “Finding location,” “Location needed,” “Placing arrows,” “AR active” | Combines several authorities. Startup may show AR active once estimated meshes exist despite unavailable position. Resume can label active before confirmation. |
| Main instruction card | Facing-based “Head straight,” turn left/right/around, acquisition/uncertainty/alignment text | Real route maneuver and phone coaching are conflated. First reliable opposite-facing sample says Head straight during 350 ms dwell; reproduced. |
| Secondary instruction | Distance to target and facing/recovery detail | Should name the required recovery precisely. It can repeat the same pending-alignment status elsewhere. |
| “Then” chip | Static DOM hook | Guidance always returns `then:null`; no active upcoming-turn presentation is provided. |
| Destination name/meta | Bottom trip sheet; floor/area/gate hints | Useful context. Floor formatting uses heuristics, and current-floor fallback can be misleading when destination metadata is absent. |
| Distance / ETA / arrival time | Remaining route metric, fixed 1.4 m/s, local clock | Values remain visible without marking stale estimates. Arrival clock lacks AM/PM/locale formatting. Fixed pace is an estimate, not measured walking speed. |
| Large hero distance | Static HTML element | Not populated as active navigation content by current HUD. |
| Off-path banner | `state.offPathMessage` | Useful for legacy/local paths; normal live consumer clears its residual/message and lacks parent deviation details. |
| Floor banner | Recent transition or active venue floor label | A route/display floor is not verified floor localization. Multiple connector classification is defective. |
| Compass/blue-dot minimap | DOM/SVG code with projected route and dot | CSS hides minimap and old compass arrow. Do not count them as user-visible diagnostics. |
| Align Route | Central dynamic recovery button, busy spinner and 20 s request | Good duplicate-tap/cancellation handling. Heavy central placement and generic coaching compete with camera view. Underlying readiness policy is inconsistent. |
| Floor height | Expandable trip detail control and native numeric dialog | Honestly explains flat-floor estimation. Too technical for a standard first-time flow; an advanced adjustment cannot validate ground alignment. |
| Scan overlay | Boot messages selected by string matching in `setStatus` | Brittle state logic; DOM is `aria-hidden` and messaging is not a dependable readiness announcement. |
| Status/error pill | Loading, calibration progress, feedback, error | Can coexist with instruction card at almost the same top offset (72 vs 76 px); static layout collision risk, not browser-measured overlap. |
| Poor-lighting dialog | Experimental warning/keep-AR control | Default monitor disabled; not a tested darkness recovery experience. |
| Arrival dialog | Latched parent completion, destination, Done; fullscreen only | Good prevention of arrival flicker and immediate focus to Done. Custom dialog semantics lack a complete focus-trap/background-inert implementation. |
| End navigation | Bottom sheet button | Confirmed incorrect action: closes AR like Back and leaves route tracking alive. |
| Sheet toggle/swipe | Expand/collapse details, `aria-expanded`, touch swipe | Useful progressive disclosure. Clickable destination row lacks equivalent explicit keyboard-button semantics. |
| PiP bar/drag/expand/close | Parent map plus compact camera; completion indicator | Preserves map access. Hidden child camera-start/recovery controls can make an unusable PiP look merely live; expanding must explain recovery. |
| Debug panel/reference | Panel opt-in; yellow stationary reference opt-in; console health always active | User-facing clutter is mostly hidden, but production console cost remains and structured capture is incomplete. |

Primary turn/floor guidance is not a deliberately throttled accessible live region. Some icon names/copy are readable, and native information/height dialogs have labels, but arrival focus containment, VoiceOver/TalkBack order, zoom, touch targets, contrast on bright/dark video, large text, and reduced-motion completeness need testing. Destination pulsing is unconditional in WebGL despite CSS reduced-motion support for the alignment spinner.

### First-time experience, as implemented

The user can pass venue/guest gates, see a safety dialog, wait for a camera or tap Start, then see a route placed before trustworthy location is available. Phone-facing corrections occupy the main instruction, without a clear independent location/registration explanation. If the user walks while GPS stalls, camera tracking can look healthy while route progress freezes and nearby arrows fade out. Align Route may temporarily make arrows visible but cannot solve that absolute-position problem. If tracking is lost, the app hides invalid visuals and asks for manual realignment, but the badge and error presentation can obscure which dependency failed.

This can create false confidence: a stable-looking trail is presented as a route ready to follow even when its origin or heading was assumed. An accuracy disclaimer does not make an inaccurate walking instruction correct.

## 10. Sensors, permissions, devices, hosting and PWA

| Area | Established support and limitation |
| --- | --- |
| HTTPS | Required by the intended camera/sensor workflow. Insecure context chooses a fallback/preview branch; it does not produce equivalent AR. Localhost exceptions do not qualify LAN HTTP. |
| iOS Safari | Camera playsinline, explicit orientation permission and gesture handling exist. Permission timing, cached denial/revocation, iframe activation, rear camera, portrait/landscape and lock/unlock remain unqualified on physical iPhones. |
| Android Chrome | Intended binary/camera/orientation path exists; absolute/relative event availability and phone pose need validation. Bluetooth object presence does not establish scanning support. |
| BLE browser compatibility | Required scanning is distinct from shipped GATT connectivity. Current implementation status lists scanning behind experimental platform flags; Safari support cannot be assumed. [Implementation matrix](https://github.com/whatwg/bluetooth/blob/main/implementation-status.md#scanning-api). |
| IndoorAtlas | No automatic browser SDK injection; empty floor map. A native/Cordova adapter requires actual packaging and venue configuration. |
| Motion sensors | Child requests orientation; demo can request motion. Parent permission service requests orientation/motion together. Ordinary live navigation is not a validated step detector or inertial localization stack. |
| Sensor timestamps | GPS observation time is preserved through provider and live snapshot. Orientation uses receipt time; heading reference/source/uncertainty are not carried as a typed observation. |
| Screen rotation | Alpha fallback adds screen angle; WebKit heading branch does not. No explicit screen-rotation registration/recovery state machine was found. The desktop blocker handles touch-Mac iPads differently from fallback handset detection. |
| Background/resume | Pause/invalidation and resume requests exist. Timer cancellation, camera reacquisition, frame consistency and useful readiness need handset testing. |
| Installed PWA | Standalone manifest/portrait preference, cache strategies and visibility handling exist. Installation does not grant native IndoorAtlas/BLE APIs or stable background camera tracking. |
| Unsupported browser/device | Mobile detection is based mainly on user agent/touch; `allowedDevices:ANY` is not feature qualification. No full supported-capability matrix/landing recovery is registered. |
| Permissions policy | Iframe `allow` names camera/geolocation/gyro/accel/magnetometer/XR. The Netlify parent response policy restricts camera/geolocation to self. A child meta tag cannot relax an ancestor response policy. Separate-origin deployment needs explicit qualification. |
| Service worker/offline | AR assets are precached/runtime-cached; engine CDN gets CacheFirst and AR resources StaleWhileRevalidate. Cold offline boot or missing binary chunks can fail. Immediate activation can mix app/runtime versions during a live session. |

Parent media priming occurs after an awaited venue-presence check in `openAr`, despite its helper's requirement to run directly in a user gesture. A resolved promise may preserve activation; a slow async operation may not. That is a platform-dependent startup risk, not a measured universal failure. Child retry/Align controls provide later gesture opportunities. Parent stored choices can suppress renewed permission requests after a browser setting changes. [Media permissions](../../mappedin-pwa/src/services/media-permission-service.ts#L107), [camera gate](../../ar-nav/js/camera-start.js#L446).

Separate-origin defects are code-confirmed: parent message receiver accepts only `window.location.origin`; incremental route-state send is inside a same-origin block; parking relies on direct child access. Child inbound origin checks are broader than exact parent-window ownership. The normal `/ar/` deployment avoids several of these failures, so recommend qualifying that deployment first. [Parent bridge](../../mappedin-pwa/src/position/bridge.ts#L558), [receiver](../../mappedin-pwa/src/position/bridge.ts#L1129), [Netlify policy](../../netlify.toml).

## 11. Development, simulation, MVP and production configuration

There is no separate reliably implemented “production AR accuracy mode.” Build mode changes environment selection, hosting and debugging; it does not add localization or world registration.

| Setting | Current effect |
| --- | --- |
| `xrMode:auto`, blank `eighthWallAppKey` | Secure contexts resolve to binary. `platform` branch exists, but early HTML binary injection normally prevents later platform injection from taking effect. |
| PWA launch parameters | `useGpsProgress=0`, `positioning=mappedin`, `worldRoute=1`, `autoCalibrate=1`, `arDebug=0`, matching build ID and parent origin. These select integration behavior; `mappedin` does not certify IPS. |
| `useWorldRoute:true`, `useIncrementalPath:true` | Current scene-anchored sparse trail. `worldRoute=0` exposes a camera-attached alternate leader. |
| `useGpsProgress:true` in standalone config | Local child GPS watch permitted outside the PWA launch override. Distinct, less qualified navigation path. |
| `useSlamHeading:true`, `useSlamPoseFusion:true` | Local heading mapping and predictor activated. Parent-live clock bypasses fusion despite the config name. |
| `phoneHeightM:1.35`, `groundOffsetM:0.02`, absolute scale | Estimated horizontal plane/metric assumptions, not measured floor registration. |
| Trail settings | 8 m horizon, 2 m spacing, cap 6, 0.8 m pass/depth threshold, 180 ms slot membership, 280 ms fade; dimensions and confidence are separate concerns. |
| `initialTrackingSettleMs:0`, `trackingSettleMs:1000` | First healthy fresh-session frame may display; actual interruption recovery waits 1 s. Neither waits for a qualified absolute location. |
| `autoCalibrate:false` standalone default | PWA launch turns it on; embedded setup also attempts calibration. A disabled standalone automatic retry schedule does not prove no embedded calibration. |
| `demoSimWalk:false`, `demoSim=1` | Explicit opt-in motion/shake nudges in legacy/demo route flow. Magnitude >11.2 with 380 ms spacing adds 0.72 m. Callable auto-walk adds 0.13 m per 100 ms outside an iframe. Not a calibrated pedestrian tracker. |
| `parent-simulator`, `parent-physical-walk` consumers | Compatibility/test protocols remain. No active PWA Physical Walk/mock provider producer was found in the MVP navigation path. |
| `simulationEnabled` preference | Stored/loaded as false by current datasource; not an active route-simulation switch. |
| `VITE_ENABLE_VENUE_GEOLOCATION_SIMULATION`, `VITE_PHYSICAL_WALK_DEMO`, `VITE_HIDE_PHYSICAL_WALK_CONTROLS` | Present locally, but no implementing production source consumers found. They cannot activate an absent implementation. |
| Local `VITE_ALLOW_REMOTE_AR=1`, `VITE_ALLOW_REMOTE_POSTING=1` | Active development venue-presence/posting bypasses. They do not relocate GPS onto the venue or establish indoor accuracy. Explain the two full-suite failures. |
| Local `.env.production` bypass flags `=0` | Disable those bypasses in the inspected file absent higher-priority deployment/process overrides. Actual hosting environment was not inspected. |
| Local map IDs | Development `.env` uses `6a870d6ee709ea000bec67d6`; production uses demo mall `65c0ff7430b94e3fabd5bb8c`. Existing beacon matrix matches only the latter, so source selection can differ by venue/browser. |
| `VITE_POSITION_SOURCE`, IndoorAtlas credentials | Optional selection/configuration. No local configured IndoorAtlas key/source override was found. Values/secrets were not printed. |
| `VITE_AR_URL`, `VITE_AR_BUILD_ID` | Default same-origin `/ar/`, current matching build. Hosted override exposes compatibility gaps described above. |
| `arDebug`, `arPanel`, `arTrailDebug`, `arStabilityDebug` | General debug panel, trail recorder and stationary-reference controls; query-accessible opt-ins are not inherently development-only packaging. |
| `VITE_AR_SLAM_DIAG`, `appConfig.debug.arSlamDiag` | Config field exists, but no runtime consumer was found. Current PWA URL forces `arDebug=0`; SLAM console checks are independently always on. |
| `poorLightingPrompt:false`, `usePathRibbon:false`, `showLeadingLocationMarker:false` | Lighting monitor, ribbon and red leading marker off by default; existing code is not active functionality evidence. |
| `VITE_BLE_SCAN_INTERVAL_MS` | Consumed; fallback 500 ms. `VITE_BLE_RSSI_THRESHOLD_DBM` is mentioned in example config but current threshold comes from fixed app config −70 dBm. |

Do not label the current normal live route simulated solely because fields/methods still say `routeSimulating`, `applySimulatorFrame` or `positionSource:'simulator'`. The parent-live authority and real provider call chain determine behavior. Conversely, standalone opt-in demo timers/shakes are simulated route progress and must never be used to qualify physical navigation.

## 12. Performance and reliability assessment

There are no measured frame-time, initialization-time, battery or thermal results from this audit. The following are source-confirmed work patterns and profiling targets.

| Area | Existing strengths | Remaining concern |
| --- | --- | --- |
| Mesh count/lifecycle | Shared shallow geometry, sparse horizon, independent slot materials, stable transforms, disposal on removal and owned destination geometry cleanup | Shared assets remain resident intentionally; alternate leader detach does not dispose its resources. Repeated start/scene lighting lifecycle needs measurement. |
| Route processing | Immutable section snapshots; transformed points cached by array/anchor revision; no default full-route rebuild each frame | Repeated total-distance/sampling and segment-table work remains O(path length), including nominal leader updates even when leader is disabled. Dense routes need profiling. |
| Update frequency | World auxiliary work about 8 Hz; HUD nominally 5 Hz; provider-to-AR throttled at about 90 ms | Sensor callbacks are not guaranteed 10 Hz location measurements. Receipt frequency can be heading-only. Per-frame work still performs DOM style writes and diagnostics. |
| Console | General panel mostly opt-in | `ensureCameraFeedVisible` calls `logCheck('camera-feed-layer',...)` on every XR update; `logCheck` unconditionally calls console. Thousands of messages during a session are possible even with debug off. [Call](../../ar-nav/js/xr-nav-scene.js#L240), [logger](../../ar-nav/js/slam-diagnostics.js#L230). |
| GPU/camera | One XR camera, no default ribbon/large instanced fan, depth buffer handling explicit | `preserveDrawingBuffer:true`, full camera pipeline plus hidden map rendering, blur overlays and PiP tracking can raise cost. Actual impact is unmeasured. |
| Listeners/timers | Provider generation guards, watch cleanup, pending alignment cancellation, park hooks | Bootstrap heartbeat remains; some orientation listeners survive stop/park; polling/retry timeouts lack one session cancellation owner. Preview/late-start work could affect a subsequent session. |
| Tracking failure | Immediate invalidation/material hiding; manual recovery; pose-jump guard | Small/gradual drift undetected. Tracking freshness is checked on frames and heartbeat, not an independent guaranteed watchdog during suspended rendering. |
| Errors/startup | Start watchdogs, retry controls, route validation feedback | Multiple startup/recovery booleans and deadlines (6/8/18/25 s) disagree. Engine/pipeline waiting can poll indefinitely; preview camera and XR readiness are conflated. |
| Long sessions | Bounded 512-record trail capture and bounded telemetry ring | No captured heap/GPU plateau or repeated-session leak evidence; global flags/references and repeated HemisphereLight creation merit qualification. |
| Deployment | Matching source/build IDs and runtime mirror in this tree | Floating binary/extras, SW activation and separate-host support can create unqualified combinations. No deployed mixed-version fault reproduced. |

The correct next performance step is measurement with identical route/sensors and logging on/off, not speculative mesh animation or smoothing changes. Preserve retained mesh identity while measuring frame CPU time, console volume, renderer memory, draw calls, camera update gaps and thermal throttling.

### Data handling and integration boundaries

Route handoff includes geographic coordinates and destination metadata in session storage and, for small payloads, a URL hash. Debug/health helpers can expose route/position details in local console output; the parent also logs the opened URL. Diagnostic exports should deliberately exclude credentials and default camera imagery, with clear retention/export controls. The optional IndoorAtlas adapter consumes `VITE_INDOOR_ATLAS_API_SECRET` in browser code: establish that any supplied value is intended for public-client use before configuring it. No deployed privileged-secret exposure or camera-image upload was demonstrated here. The FNV-style route hash/checksum is a consistency mechanism, not authentication; exact sender/session validation remains necessary independently.

## 13. Production gap and proposed architecture

| Responsibility | Current condition | Required boundary |
| --- | --- | --- |
| Route geometry | Useful functional Mappedin path and metadata | Immutable route with stable geometry identity, exact segment/connector metadata; preserve generator. |
| Indoor localization | GPS baseline; unqualified optional providers | Observation with actual source/fallback, raw position, floor evidence, uncertainty, original time and venue coverage. |
| Camera tracking | XR8 local pose, scale requested | Separate tracking state, world/session identity, timestamp, pose and scale observability. |
| Heading | Raw/relative/SLAM/course values partly mixed | Typed reference (`absolute`, magnetic/true if known, relative, route tangent, course), accuracy and time; never silently reinterpret. |
| Registration | One point plus compass/assumed yaw and estimated height | Versioned transform with measured correspondences, provenance, residuals, uncertainty and explicit invalidation/recovery. |
| Navigation progress | Parent authority already separated | Preserve sole writer; distinguish movement, correction, pause and arrival; keep raw residuals. |
| AR visualization | Stable world trail; camera alternative exists | Pure consumer of route, progress, registration and readiness; cannot invent location or complete navigation. |
| UI state | Several flags, captions and visual policies | One derived state/reason model shared by text, controls, markers and meshes. |
| Diagnostics | Several useful but disconnected tools | Opt-in replayable session capture spanning all boundaries, with bounded buffers and explicit export. |

Proposed incremental architecture:

```mermaid
flowchart LR
    R[Existing RouteSnapshot] --> N[Existing parent NavigationAuthority]
    L[LocalizationObservation with uncertainty] --> N
    L --> A[RegistrationService]
    H[HeadingObservation with reference] --> A
    T[XR TrackingObservation] --> A
    A --> X[Versioned map-to-world transform]
    N --> G[GuidanceSnapshot]
    R --> V[AR visualization]
    X --> V
    T --> K[ReadinessPolicy]
    L --> K
    A --> K
    K --> V
    K --> U[UI presentation]
    G --> U
    N --> V
    D[Optional session recorder] -.observes.-> N
    D -.observes.-> A
    D -.observes.-> V
```

The readiness policy should independently represent permissions, position, floor, visual tracking, heading/registration and route identity. Derive a reason such as `finding-position`, `position-degraded`, `tracking-lost`, `needs-registration`, `ready`, `paused` or `arrived`. Every walking instruction and world navigation mesh must consume the same decision. Looking away is a view condition, not automatically failed registration. An opaque “AR active” flag is insufficient.

The current global modules can first be wrapped by this contract without replacing Three/XR8 or changing the working 2D UI. Move duplicated rules behind tested boundaries gradually. Retire or explicitly isolate unsupported legacy navigation paths after preserving their currently relied-on behavior. Replace the localization/registration adapter only when a venue/device capability study demonstrates the need; native code is justified if required sensor access cannot be delivered reliably in supported browsers.

## 14. Proposed production experience

1. **Route planning:** use the existing 2D route. Establish a verified start position/floor or explain the missing capability before offering spatial walking guidance. Selecting a route start is not confirming the user's physical location.
2. **Enter AR:** show destination, one compact primary message and map/back access. Request necessary permissions with clear purpose and a recoverable gesture. A camera feed may open while navigation remains in acquisition.
3. **Establish readiness:** distinguish “Finding your location,” “Finding your surroundings,” and “Align with this checkpoint/path.” Show estimated location/floor status without fictitious precision. Do not place directional world arrows before the supported registration criteria pass.
4. **Calibrate/align:** if using a surveyed visual checkpoint, guide the user to it and validate measured pose/residual. If a manual known-location/facing method is the selected constrained MVP, explicitly ask for those confirmations and state its limited operating range. A compass-only operation cannot certify venue position.
5. **Navigate:** retain world-stable sparse arrows on the verified current section. Main text gives the actual route maneuver (“Continue 8 m, then turn right”). Phone coaching (“Point your phone toward the corridor”) is secondary and cannot issue an initial false walking command. Show one actionable recovery control only when needed.
6. **Move/turn:** parent location evidence updates the sole progress clock. Local tracking stabilizes rendering between qualified fixes; any future tracking-derived progress must be a separately designed estimator with uncertainty and map registration, not a hidden fallback. Corners use local segment tangents and topologically correct targets.
7. **Lose reliability:** hide unsafe spatial guidance immediately under the common gate, explain which dependency failed, retain destination and map recovery. Freeze progress when it lacks evidence; do not reanchor simply to bring arrows back into view.
8. **Recover:** recover camera tracking, then validate/re-establish registration at the current accepted route progress. Floor/world changes require new evidence. A location fix must remain fresh based on observation time, not heartbeat receipts.
9. **Approach destination:** show the marker only when supported location/floor evidence makes it useful. Confirm arrival from the parent with qualified proximity and, where required by accuracy, dwell or checkpoint/user confirmation.
10. **Finish:** latch arrival, stop spatial guidance and let Done end the route. End navigation must terminate the route; Back and Map preserve their distinct presentation semantics. Reopening cannot resurrect old completion or calibration.

A clean UI follows from these states: destination plus one main instruction, minimal readiness feedback, map/exit, and progressive trip details. More visible controls or reassuring captions cannot substitute for missing location capability.

## 15. Diagnostic and reproducibility system

### Preserve existing useful tools

`FplacesTrailDiagnostics` already offers opt-in bounded capture, 200 ms samples, slot creation/removal, depth visibility, camera pose, parent/display/fused progress, anchor/route revision, scale mode and ground height. `FplacesTrailStability` can place a stationary yellow reference beside the first trail arrow. Parent telemetry records recent accepted frames, source rates, BLE hierarchy and floor-orchestrator state. Health helpers inspect engine/canvas/renderer flags. Build on these rather than adding permanent HUD clutter.

The stationary-reference diagnostic is useful: if both reference and trail slide against the physical floor, investigate camera/world/registration. If only trail objects change, inspect route/slot ownership. It is a comparison aid, not proof that either is correctly registered.

### Proposed capture schema

| Record group | Required fields |
| --- | --- |
| Session header | Capture schema/build IDs, engine/Three versions and asset URLs, device/browser/PWA mode, supported capabilities, config values, map/venue version, route ID/version/hash, monotonic/epoch time relationship. |
| Localization | Original raw fix, actual provider and fallback, observation/receipt timestamps, reported accuracy and confidence semantics, floor ID/source/probability, rejection/selection reason, projected point, candidate segments and geometric residual. |
| Navigation | Accepted distance, raw candidate distance, correction vs motion, remaining distance, segment/waypoint/maneuver/leg, sequence, progress decision reason, deviation and reroute state, complete arrival predicate inputs. |
| Tracking | Engine tracking status/reason, pose/quaternion, pose timestamp, scale mode/evidence, frame/world/session revision, pauses, resets, recenter and discontinuity events. |
| Heading | Raw alpha/beta/gamma, event absolute/reference, WebKit heading/accuracy, screen angle, sample time, mapped SLAM yaw, applied heading correction and confidence. |
| Registration | Geographic/map anchor, camera/world correspondences, yaw/translation, ground provenance, alignment reason/age/revision, residual/uncertainty, invalidations and recovery requests. |
| Rendering | Section original geographic points once per revision, transformed world points, selected mark/mesh ID, position/yaw/quaternion/scale/opacity, tangent/forward vector, camera-space depth, frustum result and hide reason. |
| UI/control | Derived readiness/reason, displayed instruction, pending alignment, permission outcome, sender/session/route identity and accepted/rejected controls. |

Use event records for changes, bounded sampled pose/frame data, and exact immutable geometry once per version. Do not serialize the full route every frame. Provide explicit export and retention, omit tokens/credentials and camera imagery by default, and make the overlay opt-in for development/diagnostic sessions. There is no need for a production screen covered in raw sensor values.

### Replay and diagnosis

Replay should execute production geometry/policy functions from recorded inputs with an injected clock; navigation authority remains read-only during replay. Export header plus ordered observations, decisions and geometry. Replaying a captured reported failure requires **that exact payload**, not a simplified drawing or an independently recalculated route.

- **Backward arrow:** compare source segment tangent, actual mesh forward vector and anchor rotation. Positive dot with a return segment is legitimate geometry; negative dot on that segment suggests a mesh/convention error. Compare HUD chord separately. Then compare registered bearing with independent physical heading.
- **Incorrect position:** compare raw fix, route-projected point and checkpoint truth; classify wrong provider/floor, lateral snap, stale observation, map survey or registration offset.
- **Unexpected progress:** identify the accepted parent sequence and raw candidate, stabilizer/catch-up reason, provider observation time, and any motion/correction evidence. Assert no render or heading event wrote progress.
- **False arrival:** show all predicates, original fix quality/floor, remaining/residual and completion sender. Distinguish wrong parent localization from a child unauthorized completion.

The current artifacts demonstrate the method on repository fixtures. They are not a complete live recorder implementation or a captured reproduction of the reported handset failure.

## 16. Phased implementation roadmap

All phases below are proposals. No fixes were implemented during this audit.

| Phase | Exact scope and approach | Dependencies and risks | Verification / exit criteria |
| --- | --- | --- | --- |
| **A — foundational correctness** | Define typed localization, heading, tracking and registration observations. Preserve parent-live authority. Carry raw residual/source/floor evidence. Unify calibration/render/text readiness. Remove automatic route-facing substitution; reject relative heading as north. Qualify one venue position/registration method. Correct route acceptance/ack boundaries needed to carry these states. | Requires product choice of supported venue/device and location infrastructure. Risk: arrows become unavailable more often because prior availability was assumed. Preserve functional 2D navigation and explicit uncertainty. | Same inputs give identical manual/automatic gate outcomes. No walking cue/route mesh with invalid position, tracking, floor/registration or identity. Stale heartbeats cannot revive observations. Cardinal/round-trip/yaw tests pass. Parent distance unchanged by AR alignment or rendering. A surveyed registration demonstration meets a declared error budget. |
| **B — navigation functionality** | Separate route maneuvers from phone coaching. Bound targets by topology/current turn; handle hairpins/intersections. Preserve exact geometry and fix connector association/leg metadata where demonstrated. Carry deviation, design user-approved/automatic reroute policy, review correction vs movement/catch-up and arrival quality/floor/dwell. Align rendered trail and map progress under one accepted snapshot. | Depends on A's evidence contract and any new location capability. Changes touching parent progress must be isolated, characterized and reviewed against existing 2D behavior. | L/hairpin/parallel/loop/repeated-floor/corner/end tests pass. No reverse tangent on a forward segment; legitimate U-turns remain. Standstill/turn-only sessions do not manufacture progress; physical forward/reverse motion is represented within declared error. No arrival without all qualified predicates. Reroute retains destination and rejects old versions. |
| **C — UI/UX refinement** | One main route instruction; secondary phone coaching. Honest acquisition/tracking/registration messages. Simplify overlays and place recovery action within hierarchy; correct End semantics and trial milestone. Localized distance/time, stale estimate treatment, useful permission recovery, accessible dialogs/live messages and reduced motion. | Depends on A/B state vocabulary. Risk: legacy tests pin old copy/DOM; preserve hooks and behavior before changing each screen. No visual workaround for failed localization. | Small-phone/landscape/large-text/bright-dark-video review has no overlapping messages or blocked camera view. First-time users identify readiness/failure/recovery without debug help. VoiceOver/TalkBack/keyboard can operate every control; arrival focus stays contained. Back, Map, End and Done have distinct verified outcomes. |
| **D — production reliability** | One session lifecycle/deadline owner; cancellation of late starts/timers; correct sender/session validation; either qualify cross-origin or explicitly support only same-origin. Pin coherent engine/assets; update/cache activation policy. Gate/structure diagnostics, remove per-frame console. Measure GPU/CPU/memory/startup and manage camera/minimization. | Can start lifecycle/diagnostic work after A contract, but final performance qualification depends on final renderer/UI. Runtime pinning requires engine license/distribution review and device regression testing. | No active camera after End/close. Repeated start/park/resume cannot mutate retired sessions or leak resources. Cold/warm/offline/denied/CDN-failed cases reach a usable result or bounded error. Console silent by default except actionable errors. Performance budgets below met on declared devices. |
| **E — real-world validation** | Survey test routes/checkpoints and floors; record device matrix, actual payloads and ground truth. Execute repeatable walks, reversals, corners, deviations, interruptions, arrival, low light and magnetic interference. Review failures from exported sessions before release. | Requires access to mapped venue, installed/localization infrastructure if chosen, representative iOS/Android/PWA devices, and an agreed operating envelope. Software test passes cannot replace this phase. | Predeclared accuracy, wrong-turn, false-arrival, recovery and performance gates pass with retained evidence. No unresolved critical issue. Unsupported environments fail clearly. Release claims name venue coverage and limitations; no universal indoor accuracy claim. |

A practical first implementation slice is the common readiness/observation contract and deterministic regressions for automatic-vs-manual calibration, relative heading, position-unreliable mesh visibility, and the hairpin chord. Follow with transport correctness and the verified registration capability. Do not begin by tuning arrow animation or redesigning the working map.

## 17. Testing strategy and measurable acceptance criteria

### Deterministic software tests

Preserve current tests and add missing behavior contracts, with each fix in an isolated reviewed slice:

- Geographic/cardinal transforms, arbitrary anchor yaw/translation and actual Three mesh apex orientation; no double π correction.
- Exact route geometry: dense/sparse vertices, duplicates/short edges, L bends, acute corners, legitimate hairpins, close parallel corridors, crossings, repeated floor visits and nonuniform leg sampling.
- One authoritative distance across map/HUD/slot selection; deliberate backtracking; no progress from rotate-only, render frames, elapsed time, alignment or uncertain fixes.
- Persistent displaced fixes, alternating clusters, coherent drift, original observation expiry and corrections distinguished from movement.
- Equal automatic/manual evidence requirements, pitch/heading reference/freshness, alignment cancellation and late permission/start results.
- Full raw-to-snapshot-to-render policy: no trustworthy text with hidden-invalid spatial state, and no visible world walking trail when the same policy rejects guidance.
- Duplicate/retried route acceptance is idempotent, metadata updates are accepted without resetting progress, altered geometry invalidates the right cache, invalid delivery cannot report success.
- Sender/window/session/version ownership for all controls, late old messages, standalone stop, reset/reopen and parent-only arrival.
- True vs simulated source labeling, disabled production demo entry, cross-origin only if supported, permission revoke/deny and cache/build mismatch.

Use exact pinned Three.js in a subset of mesh/projection tests; constructor doubles are insufficient for frustum, quaternion/matrix, triangle winding, camera projection and WebGL material behavior. Use a browser for layout/permission integration, and XR8 on hardware for tracking. Keep external backend tests explicitly separate: some create/update guest state, so they were not executed during this investigation.

### Physical test matrix

Test at least representative supported iPhone/Safari and Android/Chrome models, both browser tab and installed PWA. Record exact OS/browser versions and hardware. Include cold first permission, previously allowed/denied/revoked, portrait/landscape, low texture/low light, reflective floors, crowded corridors, metal/elevator interference, stop/turn/raise/lower phone, forward/reverse, close parallel paths, multiple connectors, wrong floor, leave/rejoin route, app switch/lock/unlock, network loss, and close/reopen.

At surveyed checkpoints, capture raw/provider/map/world positions, true route heading, registration residual and engine pose. A tape-measured 2 m camera/body walk is a useful scale check; repeat with phone-only movement to separate camera translation from user progress. Walk each failing path with its actual immutable payload and save the exported diagnostic session.

### Proposed release gates — targets to agree, not measured results

| Property | Candidate acceptance criterion |
| --- | --- |
| Truthful readiness | 100% of invalid input scenarios suppress walking instructions and navigation meshes within the next delivered tracking/render update; if the update loop stalls, visible presentation must enter a bounded unavailable state. |
| Route agreement | Parent distance, maneuver identity and AR committed distance match exactly for each accepted snapshot; display interpolation must be labeled and cannot commit arrival. |
| Direction | Arrow-forward dot segment tangent >0.99 on deterministic cases; zero unintended reverse walking instructions on the qualified route set. |
| Position/registration | Agree venue-specific lateral/heading budgets that are smaller than the safe corridor decision margin; a candidate near-field goal is ≤1 m lateral at 95th percentile and ≤10° heading over the declared 8 m horizon. If the selected technology cannot meet this, reduce/disable spatial guidance rather than relax the label. |
| Scale/floor | Surveyed 2 m translations and floor placement stay within predeclared device tolerances; estimate bias and 95th percentile error separately. A candidate scale tolerance is ±10%, to be validated rather than assumed from absolute mode. |
| Standstill | No committed movement beyond the declared measurement deadband over 60 s of standing/phone rotation in each test environment; distinguish actual observation corrections. |
| Arrival | Zero arrivals at wrong floor/checkpoint or from stale/unqualified inputs in the test matrix; completion only under the documented parent predicate. Include adversarial short routes and nearby parallel endpoints. |
| Recovery | Hide on real tracking loss; no silent reanchor after interruption. Recovery reaches valid guidance or clear map fallback within an agreed deadline, suggested 20 s after dependencies recover. |
| Camera/lifecycle | No live camera after close/End; 20 open/park/resume cycles and a 30-minute session show no monotonic resource growth after warm-up. |
| Performance | Candidate ≥30 FPS sustained on minimum supported phones, 95th percentile frame time ≤33 ms, no recurring >100 ms main-thread stalls; measure cold/warm time-to-camera and time-to-qualified-guidance separately. |
| Accessibility | All controls operable and correctly announced with screen readers/keyboard; no obscured content at supported large text/zoom; reduced motion respected in DOM and WebGL. |

Finite tests do not establish zero real-world risk. Set operating limits and sample counts before executing qualification; retain errors as well as successful trials. A software green run must not be used as a physical navigation acceptance result.

## 18. Outstanding questions and decisions

1. Which actual venue/map and **exact failing route payload** produced the reported backward arrow? Was it a world trail chevron, alternate camera leader, primary HUD icon, or 2D route arrow?
2. Which devices, OS/browser versions, PWA modes, URLs/build IDs, and same-/cross-origin deployments were used? What are the observed startup/rotation/movement/tracking-loss sequences?
3. Is there deployed IndoorAtlas SDK/venue survey, actual beacon hardware, a visual checkpoint map, or other positioning infrastructure outside this repository? Where is its accuracy/coverage evidence?
4. What does “Align Route” mean for the product: known checkpoint pose, known location plus verified facing, or compass correction only? Which method is feasible in each venue?
5. What lateral/heading/floor accuracy is needed at the narrowest decision points? Which sections should offer map-only guidance when those budgets cannot be met?
6. Should accepted location corrections relocate progress, count as walked distance, require confirmation, or pause navigation? The current catch-up behavior needs a deliberate policy without degrading useful 2D recovery.
7. What qualifies arrival given the selected position source and nearby destinations/floors? Is checkpoint/user confirmation appropriate when uncertainty exceeds destination spacing?
8. Are separate-origin AR hosting and standalone/Flutter entry still supported product requirements? If so, their contracts need explicit qualification; otherwise isolate them from the supported path.
9. Should minimizing retain camera/tracking, and when should a guest trial be consumed if no useful AR guidance becomes available?
10. What device-performance/thermal/battery minimums and supported accessibility modes must the release meet? Who can execute surveyed physical walks and review captured traces?

These questions affect capability and acceptance decisions. They do not prevent confirming the source-level defects and controlled behaviors in this report, and they are not permission requests to begin implementation. Review the findings and proposed Phase A scope before modifying the system.

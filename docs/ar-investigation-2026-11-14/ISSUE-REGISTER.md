# Fplaces AR issue register

14 November 2026 · current working tree based on `e6f6c5e`

This register accompanies the [complete investigation](README.md). It describes defects and gaps; it does not report fixes. “Confirmed” means code-confirmed or controlled execution as stated, not physical-device validation. P0 blocks claiming dependable production indoor AR; P1 is high priority; P2 is medium; P3 is low. Recommendations and verification criteria are proposed work.

## Foundational positioning and registration

### AR-01 — No qualified indoor localization capability in the default path

- **Actual:** Browser GPS is the baseline. IndoorAtlas needs an externally provided SDK and the repository floor map is empty. BLE returns the strongest beacon's coordinates and heuristic RSSI accuracy; installed hardware/coverage is unverified.
- **Expected:** Venue position and floor with measured uncertainty and coverage appropriate to route decision points.
- **Root cause / classification:** Architectural limitation and deployment dependency; map routing, BlueDot and local SLAM do not supply a venue localization solution.
- **Evidence:** [Registry](../../mappedin-pwa/src/position/providerRegistry.ts#L68), [IndoorAtlas bootstrap](../../mappedin-pwa/src/position/providers/indoorAtlasProvider.ts#L58), [SDK](../../mappedin-pwa/src/position/providers/indoorAtlasSdk.ts#L45), [floor config](../../mappedin-pwa/src/position/config/indoor-atlas-floor-map.json), [BLE proximity](../../mappedin-pwa/src/position/providers/bleProximity.ts#L61).
- **Severity / impact:** **P0 / architectural blocker.** Correct-looking directions can occupy the wrong corridor or floor.
- **Reproduction:** Inspect the default source chain; attempt a venue session without configured indoor infrastructure. Physical accuracy was not measured here.
- **Recommended solution:** Qualify one actual localization/checkpoint method and its operating envelope; explicitly offer map-only behavior when spatial confidence is insufficient.
- **Dependencies:** Venue survey, supported device/browser capabilities, hardware/SDK or surveyed visual checkpoints where selected.
- **Regression risks:** Broadly disabling live location could degrade working 2D navigation; gate AR capability separately and preserve parent routing.
- **Verification:** Surveyed checkpoint/floor tests, error distribution and coverage report on each supported platform; no precision claim based solely on provider name.

### AR-02 — Automatic alignment bypasses manual evidence requirements

- **Actual:** With NORMAL tracking, an eastbound route and no compass, manual alignment is blocked while automatic calibration succeeds with −90° yaw. Manual readiness can pass without the button branch's 300 ms facing dwell.
- **Expected:** Automatic and manual alignment enforce the same position, heading-reference, tracking and registration requirements; UI readiness matches executable readiness.
- **Root cause / classification:** **Controlled confirmed defect.** Heading/accuracy/facing checks are conditional on `manual:true`; resolver falls back to route bearing. Facing dwell is a visibility condition only.
- **Evidence:** [Gate](../../ar-nav/js/spatial-alignment.js#L154), [resolver](../../ar-nav/js/xr-nav-scene.js#L138), [calibration](../../ar-nav/js/xr-nav-scene.js#L404); reproduction `F03`.
- **Severity / impact:** **P0.** Assumed facing becomes authoritative world rotation; the route can be physically rotated or reversed.
- **Reproduction:** Run the harness `F03`; compare `calibrationBlockReason(true)` with `executeDemoCalibrationFlow()` under identical inputs.
- **Recommended solution:** Common registration policy; remove silent route-facing substitution. Require explicit verified facing/checkpoint evidence for constrained manual methods.
- **Dependencies:** AR-01 and a typed heading/position contract.
- **Regression risks:** Startup will reveal unavailable evidence previously hidden by assumptions. Do not restore availability using fake heading or arbitrary delays.
- **Verification:** Equal automatic/manual qualification tests, missing/relative/stale/bad-compass cases, and physical registration against surveyed headings.

### AR-03 — Relative orientation is treated as an absolute compass reference

- **Actual:** An event with `alpha:270, absolute:false` can make `getRawCompassHeading()` return 90° with unknown accuracy.
- **Expected:** Relative yaw remains explicitly relative; only qualified Earth/map-referenced observations establish geographic north.
- **Root cause / classification:** **Controlled confirmed defect.** Recent absolute events are preferred temporarily, but later relative events populate the same raw accessor; reference information is discarded.
- **Evidence:** [Orientation ingestion](../../ar-nav/js/orientation-compass.js#L89), [accuracy gate](../../ar-nav/js/spatial-alignment.js#L21); reproduction `F04`. [Platform reference distinction](https://www.w3.org/TR/orientation-event/#dom-deviceorientationevent-absolute).
- **Severity / impact:** **P0.** A valid-looking number can register the whole route to an arbitrary yaw frame.
- **Reproduction:** Deliver the stated relative event outside the absolute-event preference window; inspect raw heading/reference.
- **Recommended solution:** Preserve heading source/reference, accuracy and timestamp. Reject relative orientation as a north fix; allow local rotation only after independent registration.
- **Dependencies:** Shared observation contract; device-specific camera/screen-heading validation.
- **Regression risks:** Some phones will have no usable absolute heading. Provide recovery or a surveyed visual reference instead of silently accepting relative alpha.
- **Verification:** Relative-only, stale absolute, unknown/negative accuracy, screen rotation and tilted-phone cases; physical magnetic-interference tests.

### AR-04 — Spatial arrows remain visible when location is declared unreliable

- **Actual:** A live packet with `positionReliable:false` yields “Position uncertain,” but a calibrated trail material remains visible under healthy visual tracking. Initial “Route ready” is also possible during location acquisition.
- **Expected:** Meshes and walking text obey the same qualified position/registration policy; an estimated route seed is not presented as spatial readiness.
- **Root cause / classification:** **Controlled confirmed defect.** `TrailStability` checks anchor/tracking/arrival, not localization quality; initial caption checks mesh/anchor existence.
- **Evidence:** [Material gate](../../ar-nav/js/trail-stability.js#L25), [guidance](../../ar-nav/js/route-navigator.js#L1635), [caption](../../ar-nav/js/live-guidance.js#L53); reproduction `F05`.
- **Severity / impact:** **P0.** Visible arrows encourage following a route the application itself cannot locate reliably.
- **Reproduction:** Apply unreliable parent-live progress, calibrate, mark tracking stable and invoke the real material gate.
- **Recommended solution:** One readiness decision shared by calibration, render, HUD and markers, with precise failure reasons.
- **Dependencies:** AR-01–03 and observation provenance.
- **Regression risks:** Avoid clearing valid registration merely because position temporarily degrades; hide guidance separately while preserving authority/state.
- **Verification:** Full packet-to-material tests for acquisition, stale fix, off-route, wrong floor, tracking loss and recovery; no change to parent meters.

### AR-05 — Ground placement and metric accuracy are unverified estimates

- **Actual:** Floor Y is camera Y minus assumed phone height; ground provenance is `physicallyVerified:false`. Absolute scale is configured but no measured scale/floor confidence is consumed.
- **Expected:** Presentation matches the known registration accuracy; a floor estimate is explicitly bounded and qualified for the supported use case.
- **Root cause / classification:** Architectural limitation; no active physical plane measurement, surveyed ground registration or scale verification.
- **Evidence:** [Ground sample](../../ar-nav/js/xr-nav-scene.js#L443), [anchor provenance](../../ar-nav/js/anchorEngine.js#L58), [engine scale request](../../ar-nav/js/xr-nav-scene.js#L861).
- **Severity / impact:** **P1.** Floating/sunken or mis-scaled arrows and apparent sliding; contribution to reported symptoms requires device evidence.
- **Reproduction:** Vary held phone height at calibration; compare with surveyed floor/2 m walk. No physical result is claimed here.
- **Recommended solution:** Validate chosen scale/ground method; use surveyed/observed ground evidence where available and a constrained fallback with honest uncertainty.
- **Dependencies:** Registration capability, handset scale testing and venue floor geometry.
- **Regression risks:** Recomputing floor Y every frame would make arrows follow phone height; preserve a versioned ground reference.
- **Verification:** Surveyed floor error, phone raise/lower, repeat registration, slopes/stairs and translation-scale measurements on supported devices.

## Route interpretation and navigation

### AR-06 — Lookahead chord can point backward before a hairpin

- **Actual:** On the repository hairpin, at 15 m along a northbound approach, target bearing is 171.87° although the immediate segment is north. The L fixture at 8 m produces 80.54° before its east turn.
- **Expected:** Current walking direction follows route topology; upcoming turns are presented separately and do not point through intervening geometry.
- **Root cause / classification:** **Controlled confirmed target-selection defect.** `getTargetBearingDegrees` uses a chord to a point up to 14 m ahead across corners/return segments.
- **Evidence:** [Bearing calculation](../../ar-nav/js/route-navigator.js#L1476), `routeDiagnostics` in [results](reproduction-results.json), [diagram](route-diagnostics.svg).
- **Severity / impact:** **P1.** Premature turn-around/sideways coaching and wrong calibration fallback. This does not prove a mesh-yaw inversion in the reported session.
- **Reproduction:** Run the harness's existing L/hairpin fixtures; compare local segment tangent, lookahead target and HUD bearing.
- **Recommended solution:** Use current segment/turn-aware topological targets; separate approach bearing, next maneuver and visual tangent.
- **Dependencies:** Valid route segment/leg metadata; preserve legitimate U-turn routes.
- **Regression risks:** Blindly shortening all lookahead or flipping arrows can damage straight-path guidance and real return segments.
- **Verification:** Dense/sparse L, U, hairpin, close parallel, loop and intersection payloads; actual captured failing route when available.

### AR-07 — First reliable opposite-facing sample temporarily says “Head straight”

- **Actual:** A first reliable 180° alignment sample produces Head straight, then Turn around after 351 ms.
- **Expected:** Neutral acquisition/coaching until a qualified instruction is established; never initial forward walking confidence when evidence says opposite.
- **Root cause / classification:** **Controlled confirmed defect.** Hysteresis initializes `current` to null, interpreted as straight while waiting for a non-null candidate.
- **Evidence:** [Guidance tracker](../../ar-nav/js/live-guidance.js#L102); reproduction `F07`.
- **Severity / impact:** **P1.** A wrong first instruction during a critical orientation moment.
- **Reproduction:** Create the tracker and supply 180° at 2,000 ms and 2,351 ms.
- **Recommended solution:** Explicit uninitialized/neutral state and safe acquisition semantics; retain hysteresis after a qualified baseline.
- **Dependencies:** Common readiness and guidance-state design.
- **Regression risks:** Removing all hysteresis would reintroduce jitter near thresholds.
- **Verification:** First left/right/around, threshold crossing, wraparound, missing evidence and reacquisition sequences, including rendered labels.

### AR-08 — Phone-facing coaching replaces route maneuver guidance

- **Actual:** The main instruction is derived from phone heading error; `then` is always null. Turning the phone can change Turn left/right without a route maneuver change.
- **Expected:** Main instruction states the actual navigation action; secondary coaching helps point the phone. Upcoming maneuvers use route distance/topology.
- **Root cause / classification:** Code-confirmed UX/functional gap: orientation and route instruction responsibilities are combined.
- **Evidence:** [Guidance domain](../../ar-nav/js/live-guidance.js#L72), [HUD primary selection](../../ar-nav/js/live-view-hud.js#L244), [maneuver enrichment](../../ar-nav/js/route-navigator.js#L59).
- **Severity / impact:** **P1.** Users can interpret a device adjustment as an instruction to enter another corridor.
- **Reproduction:** Hold route progress fixed and rotate the phone; observe primary instruction changes. Phone behavior needs device validation.
- **Recommended solution:** Route-maneuver view model plus independent phone coaching; implement the existing Then presentation only when useful.
- **Dependencies:** AR-06, maneuver metadata and trustworthy position/heading.
- **Regression risks:** Preserve actual turn instructions and accessibility announcements; avoid duplicate instruction cards.
- **Verification:** Route instruction remains stable through in-place phone rotation; coaching changes independently; turns occur at correct route positions.

### AR-09 — Handoff can combine coordinates and meters from different route points

- **Actual:** Near-continuous display coordinates can follow the projected fix while the odometer catches up. The snapshot uses last BlueDot coordinates with stabilized meters, while child display/calibration sampling uses meters.
- **Expected:** Coordinates have explicit semantics and agree with committed position, or raw/projected/display/committed values are separately named.
- **Root cause / classification:** Code-confirmed contract mismatch; exact handset displacement is unmeasured.
- **Evidence:** [Display selection](../../mappedin-pwa/src/services/map-app.ts#L8499), [snapshot](../../mappedin-pwa/src/services/map-app.ts#L7638), [calibration snap](../../ar-nav/js/xr-nav-scene.js#L68).
- **Severity / impact:** **P1.** Map dot, route origin registration and distance can disagree during catch-up/relocalization.
- **Reproduction:** Trace a projected point ahead of stabilized progress but inside the 12 m continuity window; capture each named point. This complete UI scenario was not executed here.
- **Recommended solution:** One committed navigation pose plus explicit raw/projected/display observations; select registration evidence deliberately.
- **Dependencies:** Shared snapshot contract and AR-18 correction policy.
- **Regression risks:** Do not remove useful BlueDot smoothing or visual catch-up without characterization of existing 2D behavior.
- **Verification:** Entry mid-route, delayed fix, correction and corner cases show consistent authority across map, child and anchor without changing accepted distance.

### AR-10 — Live AR loses deviation and provider/floor provenance

- **Actual:** Snapshot source becomes `pwa`; actual provider/fallback and raw lateral residual are omitted. Child simulator-named ingestion resets off-route residual/message to zero. Floor confidence is absent.
- **Expected:** AR can distinguish off-route, poor location, wrong floor and tracking problems using original evidence.
- **Root cause / classification:** Code-confirmed contract omission. Snapped route coordinates are treated as a sufficient location representation.
- **Evidence:** [Snapshot](../../mappedin-pwa/src/services/map-app.ts#L7616), [schema](../../mappedin-pwa/src/position/types.ts#L32), [reset](../../ar-nav/js/route-navigator.js#L878).
- **Severity / impact:** **P1.** Deviation cues and alignment trust can be falsely reassuring; no complete qualified reroute loop exists.
- **Reproduction:** Supply a usable fix 4–30 m lateral to the path; follow raw residual to parent state and compare child zero residual. Source trace confirmed; no field result claimed.
- **Recommended solution:** Carry raw residual, actual provider, fallback, floor source/confidence and rejection reason; keep rerouting in the existing parent route system.
- **Dependencies:** A unified observation contract and supported localization method.
- **Regression risks:** Avoid replacing geometric residual with floor/leg scoring penalties or triggering reroutes from low-quality GPS noise.
- **Verification:** Lateral departures, parallel corridors, stale fallback, wrong-floor and rejoin scenarios with exact exported decision reasons.

### AR-11 — Same-version route metadata updates are rejected as duplicates

- **Actual:** A valid route followed by a same-version/hash `partialUpdate` changing leg index returns null/negative duplicate-version acknowledgement and preserves the old index.
- **Expected:** Idempotent geometry delivery and legitimate state/leg updates are accepted without resetting route progress.
- **Root cause / classification:** **Controlled confirmed defect.** Version negotiation rejects before RouteBridge's duplicate-preservation/state-sync branch can run.
- **Evidence:** [Version gate](../../ar-nav/js/route-services.js#L114), [normalization](../../ar-nav/js/route-bridge.js#L142), [later dedupe](../../ar-nav/js/route-bridge.js#L393); reproduction `routeStateTransport`.
- **Severity / impact:** **P1.** Stale leg/state metadata and misleading delivery failures despite correct geometry.
- **Reproduction:** Run `routeStateTransport`: first route accepted, same identity partial leg update rejected, stored index remains zero.
- **Recommended solution:** Separate immutable geometry identity from ordered navigation metadata; accept duplicate geometry idempotently and independently validate newer state.
- **Dependencies:** Defined metadata sequence and route/session ownership.
- **Regression risks:** Must continue rejecting genuinely stale geometry and must not reset progress/arrival for retry duplicates.
- **Verification:** Initial route, duplicate retries, leg/floor changes, old/new versions, arrival and warmed iframe reuse through both transports.

### AR-12 — Direct delivery reports success without checking route acceptance

- **Actual:** `deliverRouteDirect` ignores `applyRoute()`'s result and returns true after calling it. The caller then reports accepted direct delivery.
- **Expected:** Delivery success reflects validated application by the intended child and exact route identity.
- **Root cause / classification:** Code-confirmed defect: function availability/invocation is conflated with acceptance.
- **Evidence:** [Direct transport](../../mappedin-pwa/src/position/bridge.ts#L371), [success mapping](../../mappedin-pwa/src/position/bridge.ts#L463).
- **Severity / impact:** **P1.** Rejected/stale payloads can look successfully delivered; recovery/retries become unreliable.
- **Reproduction:** Use a same-origin child whose real `applyRoute` rejects invalid/stale input; inspect returned delivery result. Static path established; not a physical test.
- **Recommended solution:** Typed acceptance result or matching asynchronous acknowledgement for every transport, including duplicate success.
- **Dependencies:** AR-11 and robust acknowledgement ownership.
- **Regression risks:** Avoid unbounded retry storms and outstanding acknowledgement promises being abandoned by concurrent delivery.
- **Verification:** Positive, rejected, duplicate, timed-out, concurrent and late acknowledgements all produce the correct bounded delivery outcome.

### AR-16 — Multiple connectors inherit the first connector's instruction

- **Actual:** A→B stairs followed by B→C elevator are both classified as stairs with “Take stairs to B.”
- **Expected:** Each connector uses its own route-index/leg/floor-associated metadata.
- **Root cause / classification:** **Controlled confirmed defect.** `detectTransitions` finds the first connector-like maneuver for every floor edge.
- **Evidence:** [Connector selection](../../ar-nav/js/floor-transitions.js#L43); reproduction `F09`.
- **Severity / impact:** **P1.** Wrong connector instructions and floor-change coaching.
- **Reproduction:** Run the harness's three-floor route with distinct stairs/elevator maneuvers.
- **Recommended solution:** Consume parent connector IDs/indices or match a maneuver by route position and floor pair, not first text match.
- **Dependencies:** Validated parent connector metadata and AR-11 state delivery.
- **Regression risks:** Repeated visits to the same floor or connector must remain distinct; do not fabricate vertical geometry.
- **Verification:** Mixed connectors, repeated floors, return trips, consecutive connectors and sparse instruction metadata.

### AR-17 — Floor and leg interpretations exceed available evidence

- **Actual:** GPS supplies no reliable floor; the app seeds/uses route or displayed floor. Leg ranges are estimated using instruction-distance fractions applied to vertex count. Parent floor-orchestrator transition distance is passed as current along-distance, rather than remaining distance to the connector.
- **Expected:** Distinguish measured floor from selected/assumed floor; correlate legs/connectors by cumulative path geometry and correct distances.
- **Root cause / classification:** Architectural floor limitation plus code-confirmed metadata approximation/wiring error. A particular wrong-floor incident is not established.
- **Evidence:** [Provider floor seed](../../mappedin-pwa/src/services/map-app.ts#L8274), [orchestrator context](../../mappedin-pwa/src/services/map-app.ts#L8363), [leg ranges](../../mappedin-pwa/src/routing/route-leg-builder.ts#L120), [fast-track rule](../../mappedin-pwa/src/position/debug/floorOrchestrator.ts#L79).
- **Severity / impact:** **P1.** Wrong section selection, connector timing and possible same-coordinate/wrong-floor arrival.
- **Reproduction:** Source trace; compare a nonuniformly sampled multi-floor route and a connector far from the origin. Physical wrong-floor behavior remains to validate.
- **Recommended solution:** Carry floor provenance/confidence; use actual connector along-distance and geometry-based boundaries; require floor confirmation when the position method cannot infer it.
- **Dependencies:** Venue localization/floor capability and exact route payloads.
- **Regression risks:** Existing 2D floor browsing must remain usable; do not equate a user-selected display floor with a measured transition.
- **Verification:** Uneven point density, repeated floors, wrong floor, elevator ambiguity and arrival at vertically stacked destinations.

### AR-18 — Continuous catch-up consumes persistent displacement as progress

- **Actual:** The actual parent progress method, repeatedly given unchanged along-fixes at 6 m with baseline zero, publishes 1.2→3.6→6 m then holds. No route arrival occurred in this 50 m test.
- **Expected:** Movement and position correction have explicit distinct semantics; standing still cannot appear to walk solely through a catch-up animation/policy.
- **Root cause / classification:** **Controlled confirmed behavior / correctness concern.** `advanceContinuousAlongMeters` runs after the stabilizer and can bypass its stationary hold.
- **Evidence:** [Parent method](../../mappedin-pwa/src/services/map-app.ts#L7835), [catch-up](../../mappedin-pwa/src/routing/route-progress.ts#L196); reproduction `parentContinuousCatchUp`.
- **Severity / impact:** **P1.** False progress up to a persistent snap offset; drift can also be indistinguishable from walking using GPS alone.
- **Reproduction:** Run the harness; it executes the extracted current parent method and actual progress helpers with fixed raw distance.
- **Recommended solution:** Agree correction-vs-motion policy, then preserve useful 2D relocation behavior while requiring suitable evidence for walked distance/arrival.
- **Dependencies:** Product semantics and independent motion/localization evidence where GPS cannot distinguish drift.
- **Regression risks:** Existing catch-up addresses frozen progress. Removing it indiscriminately can regress the working map.
- **Verification:** Fixed offset, identical coordinates with fresh timestamps, slow real walk, reverse travel, noisy clusters, coherent drift and true relocation; characterize 2D before changes.

### AR-19 — Legacy local GPS/SLAM progression is not a qualified fallback

- **Actual:** Standalone fusion projects total displacement onto the calibration-time route direction; it is not an integrated turn-aware estimator. Local GPS guidance uses receipt freshness and speed-based extrapolation rather than the full parent-live observation contract.
- **Expected:** Supported local progression handles turns, stale observations, uncertainty, reverse travel and independent arrival consistently.
- **Root cause / classification:** Code-confirmed legacy approximation; inactive for normal committed parent-live progress.
- **Evidence:** [Fixed-axis predictor](../../ar-nav/js/slam-pose-bridge.js#L66), [fusion selection](../../ar-nav/js/route-navigator.js#L1129), [local speed extrapolation](../../ar-nav/js/route-navigator.js#L1151), [local arrival](../../ar-nav/js/route-navigator.js#L1825).
- **Severity / impact:** **P1 if offered as supported fallback; conditional.** Corner stalls, drift and early completion are possible outside the guarded MVP path.
- **Reproduction:** Trace a standalone 90° turn with no fresh independent venue correction; execute timed sensor replay before claiming device behavior.
- **Recommended solution:** Explicitly isolate demo/local modes or implement a proper registered state estimator with uncertainty; do not enable it as a hidden fix for missing parent position.
- **Dependencies:** Supported-entry decision, registration and estimator capability.
- **Regression risks:** Normal parent-only authority and its arrival safeguards must not be loosened.
- **Verification:** Turn, stale-fix, reverse, phone-only movement, tracking reset and local arrival replays, followed by physical tests if retained.

## Controls, lifecycle and deployment

### AR-13 — Navigation control messages lack sender/session ownership

- **Actual:** An unrelated same-origin window can send `fplaces_ar_arrived_done` with retired route metadata and invoke the actual parent receiver's end method.
- **Expected:** Only the current iframe and active session/route may issue controls; late/foreign controls are rejected.
- **Root cause / classification:** **Controlled confirmed defect.** General controls validate origin only. The newer request-navigation case checks the exact sender, but that policy is not shared.
- **Evidence:** [Receiver](../../mappedin-pwa/src/position/bridge.ts#L1129), [stronger individual case](../../mappedin-pwa/src/position/bridge.ts#L1187); reproduction `F16`.
- **Severity / impact:** **P1.** Stale or unrelated same-origin contexts can terminate or alter navigation. This is not an arbitrary cross-origin bypass claim.
- **Reproduction:** Run the harness's extracted parent listener with the stated unrelated same-origin source.
- **Recommended solution:** Exact child-window, session nonce and current route/version validation for controls and acknowledgements; equivalent child parent-window checks.
- **Dependencies:** Explicit visual/navigation session identity and lifecycle ownership.
- **Regression risks:** Legitimate warmed iframe messages must still work across a new camera session; versioned messages need backward compatibility only if required.
- **Verification:** Old source/window/session/route, duplicate controls, delayed Done, floor and arrival events cannot affect a new trip.

### AR-14 — Separate-origin deployment is only partially integrated

- **Actual:** Parent receiver rejects non-PWA origins; incremental route-state send is inside a same-origin branch; park calls a direct hook unavailable cross-origin. Parent camera/geolocation policy is restricted to self.
- **Expected:** Every supported deployment has reliable bidirectional transport, permissions and shutdown, or unsupported topology is explicitly excluded.
- **Root cause / classification:** Code-confirmed conditional hosting defect; same-origin `/ar/` avoids several failures.
- **Evidence:** [Receiver](../../mappedin-pwa/src/position/bridge.ts#L1131), [incremental transport](../../mappedin-pwa/src/position/bridge.ts#L558), [parking](../../mappedin-pwa/src/position/bridge.ts#L721), [policy](../../netlify.toml).
- **Severity / impact:** **P1 for hosted override.** Back/Done/ack/floor events, updates and camera cleanup can fail.
- **Reproduction:** Serve the configured AR override on a second origin and inspect each message/action. This browser deployment was not executed in the audit.
- **Recommended solution:** Qualify same-origin first. If separate origin remains supported, implement explicit allowed-origin plus exact-window transport and lifecycle/permission delegation.
- **Dependencies:** Hosting product decision, actual response headers and session protocol.
- **Regression risks:** Do not relax to wildcard origins or remove same-origin isolation merely to make messages arrive.
- **Verification:** Two-origin browser tests for route delivery, updates, camera permission, all controls and camera-off after close; inspect deployed headers.

### AR-15 — End navigation closes AR without ending navigation

- **Actual:** Back and End both send `fplaces_ar_back`; parent `closeAr()` preserves route/navigation. Arrival Done uses the separate route-ending method.
- **Expected:** End stops/clears navigation; Back returns to the map while preserving it; Map minimizes.
- **Root cause / classification:** **Controlled confirmed functional defect.** Wrong control event wiring.
- **Evidence:** [Child handlers](../../ar-nav/js/lv-chrome.js#L103), [parent dispatch](../../mappedin-pwa/src/position/bridge.ts#L1157), [end method](../../mappedin-pwa/src/services/map-app.ts#L7435); reproduction `F11`.
- **Severity / impact:** **P1.** Users believe a trip ended while tracking and route state remain active.
- **Reproduction:** Run `F11` or click the controls and compare emitted event types.
- **Recommended solution:** Dedicated End event/command invoking the existing route-ending behavior with identity checks.
- **Dependencies:** AR-13; no 2D redesign required.
- **Regression risks:** Back must not start clearing routes; Done/arrival latch and PiP cleanup must retain their intended semantics.
- **Verification:** Separate end/back/map/done integration tests, including camera shutdown and reopening a new route.

### AR-20 — Startup/recovery has conflicting state and unbounded waits

- **Actual:** Several booleans/deadlines track script/pipeline/camera readiness; polling can continue without a bounded terminal error. Resume is labeled active immediately after request, before confirmed tracking/registration.
- **Expected:** A cancellable session state machine reaches qualified guidance or a clear bounded recovery/error state.
- **Root cause / classification:** Code-confirmed architecture/recovery gap; individual device startup failures are not measured here.
- **Evidence:** [Engine wait](../../ar-nav/js/bootstrap.js#L356), [resume](../../ar-nav/js/bootstrap.js#L257), [start retry/watchdogs](../../ar-nav/js/camera-start.js#L123), [camera confirmation](../../ar-nav/js/xr-nav-scene.js#L267).
- **Severity / impact:** **P1.** Indefinite loading, misleading readiness, retries after a retired session or confusing tap loops.
- **Reproduction:** Block CDN or prevent pipeline readiness; pause/resume before/after camera start. Browser timing qualification remains outstanding.
- **Recommended solution:** Explicit camera/engine/tracking/registration states, one session cancellation token and bounded deadlines; active labels only after evidence.
- **Dependencies:** Common readiness and AR-13 session identity.
- **Regression risks:** Preserve successful warm-start and first-frame paths; avoid introducing arbitrary delays to conceal races.
- **Verification:** Cold/warm, slow engine, blocked CDN, denied camera, rapid close/reopen and late callback tests with injected clock plus real phones.

### AR-21 — Preview fallback is not a fully supported navigation mode

- **Actual:** Current fallback/recovery names often attempt SLAM recovery. After repeated start failure a plain video preview can mark camera started, while old full compass navigation `start()` is not called by bootstrap.
- **Expected:** Clearly distinguish video preview, camera tracking and spatial navigation; every advertised fallback has an explicit supported behavior.
- **Root cause / classification:** Code-confirmed partial legacy transition, not proof of useful compass navigation.
- **Evidence:** [Preview recovery](../../ar-nav/js/camera-start.js#L145), [preview success](../../ar-nav/js/camera-start.js#L471), [fallback alias](../../ar-nav/js/bootstrap.js#L306), [unused full start](../../ar-nav/js/fallback-nav.js#L153).
- **Severity / impact:** **P1.** A camera feed can be mistaken for working AR while guidance cannot be reliably placed.
- **Reproduction:** Follow the two-failure preview path or explicit fallback configuration; qualify its actual screen/device behavior separately.
- **Recommended solution:** Define map fallback or a plainly labeled nonspatial camera mode; remove misleading readiness equivalence and dead transitions.
- **Dependencies:** Supported-mode decision and common readiness model.
- **Regression risks:** Keep a working permission retry path; do not strand users when spatial tracking is unavailable.
- **Verification:** Each fallback entry has correct labels, controls and no unqualified world navigation; return to map remains reliable.

### AR-22 — Permission timing and stored choices are not a cross-device contract

- **Actual:** Parent priming follows an awaited presence check; some child sensor requests follow async camera work. Stored grants/denials influence retries, and an absent global constructor can expose fragile optional-access code.
- **Expected:** Required permission requests occur in valid gestures, current browser state outranks stored hints, and unsupported APIs fail clearly.
- **Root cause / classification:** Code-confirmed risky ordering/API assumptions; actual Safari/Chrome failures require device validation.
- **Evidence:** [Entry ordering](../../mappedin-pwa/src/services/map-app.ts#L7158), [media helper](../../mappedin-pwa/src/services/media-permission-service.ts#L107), [child motion](../../ar-nav/js/camera-start.js#L33), [post-camera requests](../../ar-nav/js/camera-start.js#L333).
- **Severity / impact:** **P1.** Extra tap loops, denied heading and failed alignment on some device/session states.
- **Reproduction:** Slow presence resolution, first motion prompt, browser permission revoked after a stored grant, and missing orientation constructor. Not physically executed here.
- **Recommended solution:** Explicit capability check and gesture-owned permission action, durable retry UI, and stored choices treated only as hints.
- **Dependencies:** Supported device/browser matrix; retained same-origin single-camera ownership.
- **Regression risks:** Repeated permission prompts or concurrent getUserMedia calls can regress existing startup fixes.
- **Verification:** Allow/deny/revoke/retry, fresh and warm launch, browser/PWA and iOS/Android tests with no second camera race.

### AR-23 — Runtime/deployment versions are not reproducible as one unit

- **Actual:** XR8/XRExtras URLs float at `@1`; SW can activate immediately and use stale/revalidated AR resources. HTML injects binary scripts before mode resolution, so platform-mode selection can be bypassed.
- **Expected:** A coherent, pinned app/engine/schema release and truthful supported mode selection.
- **Root cause / classification:** Code-confirmed versioning/configuration risk; no deployed mixed-version incident reproduced.
- **Evidence:** [Early scripts](../../ar-nav/index.html), [injection shortcut](../../ar-nav/js/bootstrap.js#L174), [mode resolution](../../ar-nav/js/bootstrap.js#L153), [cache policy](../../mappedin-pwa/vite.config.ts).
- **Severity / impact:** **P1.** Unrepeatable tracking/render combinations and mode flags that do not select the intended engine.
- **Reproduction:** Inspect engine script tags for secure `xrMode=platform`; compare active engine/assets across cache/update scenarios.
- **Recommended solution:** Pin/test compatible runtime artifacts, centralize loader/mode selection, handshake schema/build compatibility and activate updates safely around sessions.
- **Dependencies:** Distribution/license review and device regression tests; no dependency replacement assumed.
- **Regression risks:** Binary chunk paths/offline caches can break; do not purge an active session's required engine chunks blindly.
- **Verification:** Cold/warm/offline/new-deploy/old-tab combinations; exact effective URLs/version recorded in diagnostics; platform branch if retained.

### AR-31 — Legacy route-stop signal does not stop the active navigator

- **Actual:** `onFlutterStop` clears global route and emits null. Bootstrap's route callback only processes truthy routes, so the existing navigator/visual route is not cleared by that path.
- **Expected:** A supported stop terminates its navigation/visual state atomically; current PWA reset must retain its existing stronger behavior.
- **Root cause / classification:** Code-confirmed conditional compatibility defect; normal PWA `fplaces_navigation_reset` explicitly clears navigator and visuals.
- **Evidence:** [Legacy stop](../../ar-nav/js/route-bridge.js#L572), [bootstrap listener](../../ar-nav/js/bootstrap.js#L610), [PWA reset](../../ar-nav/js/route-bridge.js#L649).
- **Severity / impact:** **P1 if legacy integration is supported.** Old routes can continue rendering after a native stop request.
- **Reproduction:** Establish an active route then invoke `onFlutterStop`; inspect navigator route/groups. Source path established; not a native-client test.
- **Recommended solution:** One idempotent stop/reset operation across supported transports; otherwise isolate/deprecate unused native compatibility.
- **Dependencies:** Supported-entry decision and session ownership.
- **Regression risks:** Do not treat ordinary Back/park as navigation cancellation or reset parent accepted distance.
- **Verification:** Legacy and PWA stop, repeated stop, stop while aligning and immediate new route; no late callback resurrects visuals.

## Performance, presentation and production qualification

### AR-24 — Production XR update loop emits unconditional console checks

- **Actual:** `ensureCameraFeedVisible` calls SLAM `logCheck` every XR update; that function always logs, even with `arDebug=0`.
- **Expected:** Production rendering avoids repeated console output; structured diagnostic capture is opt-in and bounded.
- **Root cause / classification:** Code-confirmed per-frame work; exact frame-time/battery cost unmeasured.
- **Evidence:** [Per-frame caller](../../ar-nav/js/xr-nav-scene.js#L781), [health call](../../ar-nav/js/xr-nav-scene.js#L240), [unconditional logger](../../ar-nav/js/slam-diagnostics.js#L230).
- **Severity / impact:** **P2.** High log volume can burden main-thread/devtools and obscure useful failure evidence.
- **Reproduction:** Run a normal XR session with debug off and count repeated `camera-feed-layer` checks. No FPS measurement was made here.
- **Recommended solution:** Log transitions/errors once, gate verbose checks and use the existing bounded recorder for sampled state.
- **Dependencies:** Diagnostic policy; keep actionable startup errors visible.
- **Regression risks:** Removing all health feedback would reduce diagnosability; preserve structured failure records.
- **Verification:** No routine per-frame logs in production; measured CPU/frame-time/log-volume comparison on identical device sessions.

### AR-25 — Long-session resource and battery behavior is unqualified

- **Actual:** Camera/tracking remain active in PiP; bootstrap timer survives park; some heading listeners remain bound. Alternate camera-leader detach does not dispose resources; repeated scene setup adds a light. Shared trail geometry intentionally stays resident.
- **Expected:** Explicit resource ownership, cancellable session work, camera-off semantics and stable long-session resource use.
- **Root cause / classification:** Code-confirmed lifecycle work plus leak/thermal hypotheses needing measurement. No monotonic leak is claimed for the default trail.
- **Evidence:** [Park](../../ar-nav/js/bootstrap.js#L65), [heartbeat](../../ar-nav/js/bootstrap.js#L663), [leader detach](../../ar-nav/js/live-view-arrows-3d.js#L50), [scene setup](../../ar-nav/js/xr-nav-scene.js#L634), [slot disposal](../../ar-nav/js/incremental-ar-path.js#L172).
- **Severity / impact:** **P2.** Potential worsening performance, camera persistence, battery drain or thermal throttling.
- **Reproduction:** Twenty open/park cycles, 30-minute navigation/PiP session, renderer-memory/listener/timer tracking; not performed here.
- **Recommended solution:** Session-owned listeners/timers/assets; dispose alternate owned resources, retain shared assets deliberately, and define PiP camera policy.
- **Dependencies:** AR-20 lifecycle and measured device baseline.
- **Regression risks:** Disposing shared geometry on every slot removal would damage retained arrows; over-pausing PiP could degrade expected camera continuity.
- **Verification:** Resource plateau after warm-up, no retired-session callbacks, camera off after close/End and measured thermal/battery behavior.

### AR-26 — Status and instruction overlays can occupy the same area

- **Actual:** Status top offset is about 72 px and main card about 76 px; pending alignment/feedback can show both. The central Align button and trip sheet add competing layers.
- **Expected:** One clear primary message and nonoverlapping recovery feedback across supported viewport/text sizes.
- **Root cause / classification:** Source-supported layout/UX hypothesis; no rendered browser overlap result is claimed.
- **Evidence:** [Status CSS](../../ar-nav/css/ar.css#L453), [card CSS](../../ar-nav/css/ar.css#L518), [simultaneous feedback](../../ar-nav/js/live-view-hud.js#L275), [Align CSS](../../ar-nav/css/ar.css#L949).
- **Severity / impact:** **P2.** Important instructions may obscure one another or the scene.
- **Reproduction:** Show pending alignment and feedback on small/landscape/large-text viewports; visually inspect real runtime UI.
- **Recommended solution:** Drive one recovery message slot from state; keep trip details progressive and controls within a consistent hierarchy.
- **Dependencies:** AR-04 readiness and AR-08 instruction separation.
- **Regression risks:** Preserve DOM hooks, error visibility and accessible announcements while changing one screen slice at a time.
- **Verification:** Screenshots/browser QA for each readiness/error state, safe areas, text zoom, portrait/landscape and bright/dark feed backgrounds.

### AR-27 — Accessibility and motion behavior are incomplete

- **Actual:** Primary/floor guidance lacks dedicated announcement policy; arrival custom dialog lacks full focus containment/background inertness. A clickable destination row is not an explicit keyboard control. WebGL destination pulse ignores reduced-motion preference.
- **Expected:** Operable/announced navigation states and controls with predictable focus and reduced motion throughout the experience.
- **Root cause / classification:** Code-confirmed accessibility gaps; actual assistive-technology impact needs device testing.
- **Evidence:** [Active markup](../../ar-nav/index.html), [arrival focus](../../ar-nav/js/live-view-hud.js#L164), [sheet row](../../ar-nav/js/lv-chrome.js#L59), [pulse](../../ar-nav/js/incremental-ar-path.js#L339).
- **Severity / impact:** **P1 accessibility / P2 overall.** Users may miss instructions, lose dialog focus or be unable to operate recovery comfortably.
- **Reproduction:** Screen reader, keyboard/switch control, large text and reduced-motion sessions; not executed in this audit.
- **Recommended solution:** Throttled semantic announcements, proper dialog lifecycle/focus/inertness, keyboard-equivalent controls and a shared motion preference.
- **Dependencies:** Stable UI states and supported accessibility requirements.
- **Regression risks:** Avoid announcing per-frame distance updates or shifting focus away from active camera/permission controls unnecessarily.
- **Verification:** VoiceOver/TalkBack and keyboard end-to-end review; all controls reachable, dialogs contained and no uncontrolled animation under reduced motion.

### AR-28 — Guest trial is consumed before useful AR guidance

- **Actual:** Trial consumption starts after opening the shell, even if camera permission, tracking, location or registration never succeeds.
- **Expected:** An explicitly agreed useful-activation milestone determines trial consumption and failure recovery.
- **Root cause / classification:** Code-confirmed product/UX deficiency; business policy needs confirmation.
- **Evidence:** [Launch](../../mappedin-pwa/src/services/map-app.ts#L7306), [consumption](../../mappedin-pwa/src/services/map-app.ts#L7329).
- **Severity / impact:** **P2.** A guest may exhaust one-time access without obtaining usable navigation.
- **Reproduction:** Eligible guest opens AR and denies camera or fails localization. Source sequencing confirmed; no backend trial was consumed for this audit.
- **Recommended solution:** Define a qualified activation event and idempotent backend transaction/recovery policy before changing behavior.
- **Dependencies:** Product/backend policy, readiness contract and guest-state semantics.
- **Regression risks:** Repeated opens or stale child messages must not consume multiple trials or enable unintended unlimited use.
- **Verification:** Permission denied, tracking timeout, no position, useful readiness, retry and network-failure cases with backend-safe test fixtures.

### AR-29 — Documentation, configuration and dead paths obscure active behavior

- **Actual:** Flutter-oriented README/comments, simulator-named live functions, an unused alternate AR screen, hidden minimap, inert environment flags and unused debug config coexist. The example BLE threshold variable is not consumed by its provider.
- **Expected:** Supported active paths, experimental branches and effective configuration are unambiguous.
- **Root cause / classification:** Code-confirmed maintainability/documentation gap; no current source/public runtime mismatch found.
- **Evidence:** [AR README](../../ar-nav/README.md), [live injection alias](../../mappedin-pwa/src/map/markers.ts#L252), [config](../../mappedin-pwa/src/config.ts#L41), [BLE threshold](../../mappedin-pwa/src/position/providers/bleBeaconProvider.ts#L36), [hidden minimap](../../ar-nav/css/ar.css#L907).
- **Severity / impact:** **P2.** Engineers can fix inactive code or mistake fixtures/config names for physical navigation capability.
- **Reproduction:** Follow import/script references and search environment variable consumers; see report inventories.
- **Recommended solution:** Document support matrix and actual authority; deprecate unused paths deliberately and rename only behind preservation tests when useful.
- **Dependencies:** Product support decisions; no broad cleanup required.
- **Regression risks:** Tests/native integrations may rely on legacy globals and DOM hooks. Do not delete them based on naming alone.
- **Verification:** Import/script reachability audit, effective-config diagnostic output and clean source/public packaging checks.

### AR-30 — Payload integrity does not bind metadata hash to actual coordinates

- **Actual:** AR validation checks coordinate finiteness and computes optional checksum using the supplied geometry hash and path length. It does not recompute geometry hash from the supplied path or enforce geographic ranges. Same-version changed hashes can be accepted.
- **Expected:** Accepted route identity represents the exact validated geometry/schema; metadata cannot describe a different interior polyline.
- **Root cause / classification:** Code-confirmed validation/consistency gap, not evidence that normal Mappedin payloads are corrupt or that arbitrary remote origins can inject them.
- **Evidence:** [Validator](../../ar-nav/js/route-services.js#L73), [version acceptance](../../ar-nav/js/route-services.js#L114), [parent payload identity](../../mappedin-pwa/src/routing/build-route-payload.ts#L102).
- **Severity / impact:** **P2.** Corrupt/mismatched geometry may evade consistency checks and invalidate diagnostic/cache assumptions.
- **Reproduction:** Preserve supplied hash/checksum/path length while altering an interior coordinate; inspect validator outcome. Static reasoning, not a recorded harness case here.
- **Recommended solution:** Validate schema/ranges and recomputed canonical geometry identity at the transport boundary; distinguish metadata state updates from geometry revisions.
- **Dependencies:** AR-11 route identity protocol; choose deterministic canonical representation shared across clients.
- **Regression risks:** Current payloads and floor enrichment must hash identically; avoid rejecting legitimate normalization or backward-compatible input without migration.
- **Verification:** Mutation, range, missing metadata, duplicate, old/new version and cross-client hash parity cases with real serialized payloads.

### AR-32 — Existing diagnostics cannot replay the complete failure chain

- **Actual:** Trail recorder and position telemetry are useful but separate. Capture lacks a complete session header, original route/world points, heading reference/corrections, all sensor times, raw snap residuals and full arrival decision evidence. No exact failing user payload was provided.
- **Expected:** One bounded, explicit-export diagnostic session can explain and replay a direction/progress/arrival failure without permanent screen clutter.
- **Root cause / classification:** Missing diagnostic integration/capability, not absence of all diagnostics.
- **Evidence:** [Trail recorder](../../ar-nav/js/trail-diagnostics.js), [position telemetry](../../mappedin-pwa/src/position/debug/telemetryLogger.ts), [health helpers](../../ar-nav/js/slam-diagnostics.js); proposed schema in report §15.
- **Severity / impact:** **P1 development/release gap.** Root causes remain ambiguous and visual workarounds can mask incorrect localization.
- **Reproduction:** Try reconstructing an exact geographic-to-world arrow decision from current trail export alone; identify missing inputs.
- **Recommended solution:** Extend existing tools with shared session/route IDs, immutable geometry snapshots, observation/decision records, injected-clock replay and optional development overlay.
- **Dependencies:** Observation and registration contracts; explicit retention/export policy without tokens/imagery by default.
- **Regression risks:** Unbounded recording, full-route-per-frame serialization, production console spam or sensitive data collection would undermine reliability.
- **Verification:** Capture and deterministically replay the actual failing route, backward target, stale position, unexpected progression and false-arrival predicates; compare decisions and mesh transforms.

### AR-33 — Production readiness has no physical acceptance evidence

- **Actual:** Software tests and source safeguards exist, but this investigation has no surveyed route/device accuracy, tracking, permission, layout, thermal, battery or accessibility qualification. One focused real-Three test is skipped by default.
- **Expected:** Release claims match repeatable measured capabilities on declared venues/devices and failure conditions.
- **Root cause / classification:** **P0 qualification gap.** Static code, fixture progress and convincing camera visuals are not a physical navigation validation method.
- **Evidence:** [Test support doubles](../../mappedin-pwa/test-support/ar-runtime.ts), [verification outcomes](verification-results.json), existing [release checklist](../ar-guidance-release-validation.md), report §§16–18.
- **Severity / impact:** **P0 for claiming dependable production indoor AR.** Accuracy/safety/compatibility claims would exceed available evidence.
- **Reproduction:** Attempt to supply per-device/per-venue measured error distributions and recorded failure/recovery sessions; not established in this repository audit.
- **Recommended solution:** Execute Phase E against predeclared accuracy, wrong-turn, arrival, recovery and performance gates; publish a bounded supported operating envelope.
- **Dependencies:** Venue access, ground truth, infrastructure where selected, supported handsets and agreed criteria/sample counts.
- **Regression risks:** Do not change working 2D behavior or weaken acceptance thresholds merely to produce a passing demonstration.
- **Verification:** Retained physical session traces and measured results meet the agreed gates; all P0 findings resolved or explicitly restrict unsupported AR availability.

## Preserved safeguards and findings not established

- Normal `parent-live` progress is **not** advanced by child frame time, phone rotation, local GPS packets or SLAM translation. The legacy names do not change that fact.
- Current live snapshots preserve original observation timestamp and accuracy. The harness preserved 7 m accuracy and rejected repeated expired observations. Earlier notes describing those omissions are stale.
- Normal child arrival is **not** triggered merely by 4 m remaining; explicit parent completion is required. Parent physical localization/arrival qualification still needs the work above.
- Default trail chevrons are scene/world objects with retained transforms. The 20-case direction check found no universal 180° transform defect. That does not establish correct physical alignment.
- Existing same-floor section splitting, tracking invalidation, alignment cancellation, slot membership stabilization and material cleanup are real improvements to preserve.
- No specific physical handset drift, GPU leak, frame-rate problem, screen overlap, magnetic interference or map-survey defect was confirmed by a device observation here. They remain testable hypotheses/qualification items.
- The reported backward-arrow incident cannot be assigned a final root cause without its actual route payload and sensor/registration trace. The hairpin target-selection mechanism is a deterministic confirmed finding, separate from that unresolved incident.

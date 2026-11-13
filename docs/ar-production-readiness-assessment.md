# AR production readiness assessment

Assessment date: 13 November 2026. Repository baseline: `1f41f6d`, including the existing uncommitted AR work present during review.

## Release assessment

**The experience has a useful engineering foundation, but I would not approve it for general real-world indoor navigation yet.** The primary blockers are the validity of localization and heading, preservation of confidence across the map/AR boundary, and consistent arrival authority. Visual polish cannot compensate for errors in those inputs.

The implementation is suitable for controlled development and supervised venue trials after the critical defects below are addressed. Its current tests establish many useful software properties; they do not establish that an arrow points down the correct physical corridor.

The recommended product direction is a reliable map navigation experience with AR available when position, floor, heading, camera tracking, and alignment are all qualified. When those conditions fail, the user should retain the route and receive a clear map or text alternative.

### Evidence and limits

This assessment traced the active PWA → AR iframe flow, route serialization, progress and arrival, positioning providers, camera permissions, alignment, rendering, recovery, floor handling, PiP, deployment/cache behavior, and relevant tests. It also compared the implementation with current primary platform documentation.

Evidence labels used below:

- **Reproduced:** executed the current JavaScript in isolated Node VM contexts with controlled inputs. This is a software reproduction, not a handset observation.
- **Code finding:** directly supported by an implementation path or configuration.
- **Design gap:** a missing capability or product behavior recommended for the intended use.
- **Field validation:** requires real devices, a surveyed venue, browser interaction, or representative users.

The Browser skill was attempted, but its tool connection failed before navigation because sandbox metadata was missing (`sandboxPolicy`). No screenshots, actual camera sessions, visual layouts, or screen-reader behavior were verified. No physical position, heading error, frame rate, thermals, battery drain, or successful venue walks were measured. Runtime environment flags and deployed provider credentials/configuration were not audited; conditional findings must not be interpreted as proof that a demo mode or secret is deployed.

Application source was not changed. The existing uncommitted work was preserved. The normal build's public-AR copy step was not run, to avoid replacing the generated mirror during an assessment.

### What is already worth preserving

- One route geometry is handed from the map to AR, with route identity, versions, checksums, validation, acknowledgment and retry infrastructure.
- Physical Walk has a committed progress boundary, sequence/session handling, GPS movement filtering, and defenses against stationary jitter and competing progress writers.
- Tracking loss, pause/resume, recentering, stale tracking and sudden pose changes can invalidate visual alignment.
- The current trail uses bounded membership, retained world transforms, an eight-meter horizon, a healthy-tracking settle period, near-camera fading and resource disposal.
- Manual alignment now has immediate loading feedback, duplicate-tap prevention, a timeout and lifecycle cancellation.
- Arrival presentation is latched and has coverage across fullscreen and minimized views.
- Map/PiP switching, camera ownership, permission recovery, safety information, named controls and reduced-motion handling for the alignment spinner already receive explicit attention.

These are valuable controls. The findings below identify where their contracts remain incomplete or inconsistent.

## Priorities

**P0:** resolve before unsupervised real-world guidance. **P1:** resolve or deliberately constrain the product before a production pilot. **P2:** improve polish and maintainability after navigation correctness is established. Priorities reflect impact, not estimated effort.

| ID | Priority | Finding | Primary action |
| --- | --- | --- | --- |
| F01 | P0 | Indoor localization is not established by the default stack | Qualify an actual venue positioning system and expose its live capability |
| F02 | P0 if enabled for production | Route-guided Physical Walk is a simulation of route progress | Isolate demo releases and prevent simulated arrival from representing a real visit |
| F03 | P0 | Automatic alignment accepts weaker evidence than manual alignment | Use one strict alignment contract |
| F04 | P0 | Relative orientation can become a north-referenced compass | Preserve heading reference, uncertainty and freshness |
| F05 | P0 | Confidence and measurement freshness are lost in transport and rendering | Preserve evidence end to end and gate every guidance surface |
| F06 | P0 | AR can override stricter map arrival logic | Make arrival an explicit, versioned parent decision |
| F07 | P1 | Phone alignment and walking maneuvers share ambiguous instructions | Separate route action from camera coaching |
| F08 | P1 | Deviation recovery lacks a complete measured-position workflow | Detect credible deviation and provide a safe reroute path |
| F09 | P1 | Multi-floor navigation is only partially implemented | Model connectors and floor confirmation explicitly |
| F10 | P1 | Floor placement relies on estimated phone height | Use verified surface/checkpoint evidence or a less precise visual presentation |
| F11 | P1 | End navigation closes AR without ending the route | Separate close, minimize, pause and end actions |
| F12 | P1 | Recovery and status can misrepresent readiness | Use bounded recovery and one navigation state model |
| F13 | P1 | Entry, permissions and guest access can fail after consuming effort/trial | Preflight capabilities and count useful AR activation |
| F14 | P1 | HUD/overlay layout has competing fixed placements | Establish one responsive feedback hierarchy |
| F15 | P1 | Inclusive interaction and assistive behavior remain incomplete | Add accessible text guidance, announcements and device QA |
| F16 | P1 | Bridge events need stronger sender/session/schema checks | Validate the exact frame, route and navigation session |
| F17 | P1 for separate-origin hosting | Cross-origin support is inconsistent | Standardize same-origin hosting or complete and test the alternate contract |
| F18 | P1 | Floating runtime dependencies and caching threaten release consistency | Pin and deploy a coherent AR release |
| F19 | P1 | Device performance and resource budgets are unproven | Profile production sessions and stop unnecessary work |
| F20 | P1 | Operational evidence and acceptance gates are insufficient | Instrument the guidance lifecycle and run venue qualification |
| F21 | P1 | Accessible routing and venue changes are not fully connected to navigation | Route using real constraints and governed venue data |
| F22 | P2 | ETA, time and location descriptions can disagree | Share presentation policy and verified destination metadata |
| F23 | P1 review | Location/camera data handling and browser credentials need explicit boundaries | Minimize data and remove any actual privileged client secrets |
| F24 | P2 | Parallel implementations and stale documentation obscure the active contract | Consolidate shared rules and enforce source/mirror consistency |

## Detailed findings

### F01 — Establish a real indoor position before promising precise AR guidance

**Code finding; deployment and field validation required.** The registry defaults to browser GPS. `apple_indoor` is explicitly a GPS alias. IndoorAtlas expects an externally supplied `window.IndoorAtlas` SDK, and the committed floor mapping is empty. BLE requires a venue matrix and `requestLEScan`; its location estimator selects the strongest beacon and publishes the beacon's coordinates. That provides proximity/zone evidence, not independently established continuous corridor-level accuracy.

The existing `positioningReadiness()` distinction is useful, but a search found no production caller. Selecting a provider also does not prove that it is running, surveyed, or producing qualified fixes; both indoor providers can fall back to GPS.

**Recommendation:** define supported venues and actual positioning capability at runtime. Require a qualified initial location and floor. For a web-first pilot, surveyed visual checkpoints/fiducials can supply an initial pose and recovery reference if supported by the chosen engine. If continuous accuracy requires native IPS capabilities, make that an explicit platform decision. Do not assume that public outdoor VPS coverage solves venue interiors.

Evidence: [provider selection](/Users/mac/fplaces/mappedin-pwa/src/position/providerRegistry.ts:52), [SDK integration](/Users/mac/fplaces/mappedin-pwa/src/position/providers/indoorAtlasSdk.ts:45), [floor configuration](/Users/mac/fplaces/mappedin-pwa/src/position/config/indoor-atlas-floor-map.json:1), [BLE estimator](/Users/mac/fplaces/mappedin-pwa/src/position/providers/bleProximity.ts:40), [unused readiness helper](/Users/mac/fplaces/mappedin-pwa/src/position/domain/positioning-readiness.ts:12).

### F02 — Treat route-guided Physical Walk as a demo capability

**Code finding, conditional on `VITE_PHYSICAL_WALK_DEMO=1`.** Accepted walking increments advance monotonically along the selected route. The guided mode sets off-route distance to zero and declares completion when accumulated distance reaches route length. Walking in the wrong corridor, walking a loop, or backtracking can therefore advance the simulated trip. The GPS trajectory filter reduces false movement; it cannot establish route compliance. The mode supports one known floor and ends when backgrounded.

**Recommendation:** retain the mode for development, with an unmistakable simulation label, separate telemetry, and a production build assertion preventing accidental enablement. Do not reuse its completion as proof of reaching a physical destination. Real navigation needs measured position/direction and floor evidence independent of the planned path. Preserve its useful committed-progress architecture when introducing a real estimator.

Evidence: [feature flag](/Users/mac/fplaces/mappedin-pwa/src/position/physical-walk/session.ts:8), [distance-only route advance](/Users/mac/fplaces/mappedin-pwa/src/position/physical-walk/route-guided.ts:27), [guided metrics/completion](/Users/mac/fplaces/mappedin-pwa/src/position/physical-walk/navigation.ts:177), [single-floor restriction](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:7682).

### F03 — Apply the same strict evidence requirements to automatic alignment

**Reproduced.** Manual calibration rejects absent compass heading. Automatic calibration does not apply those heading checks and can fall back to assuming that the camera faces the route bearing. In a controlled case with no compass, automatic calibration returned `true` and established a −90° yaw offset while manual calibration reported heading unavailable. Initial scene setup also calibrates heading using this fallback.

Neither calibration path establishes that the selected map point is the user's qualified physical position. A route seed or display snap can become the calibration anchor. The 300 ms facing-stability check controls when an alignment button appears in some states; the actual manual calibration gate checks current facing without enforcing that dwell. A pending request can therefore complete before the documented facing-stability interval.

**Recommendation:** one calibration API should require fresh, valid pose, qualified heading reference, qualified location/floor, compatible route identity and stable tracking. Automatic calibration must satisfy the same evidence rules as manual calibration. If absolute heading is unavailable, use a surveyed visual reference or an explicit, clearly bounded user alignment procedure; do not silently infer it from the planned route.

Evidence: [manual-only heading checks](/Users/mac/fplaces/ar-nav/js/spatial-alignment.js:140), [automatic caller](/Users/mac/fplaces/ar-nav/js/bootstrap.js:437), [route-bearing assumption](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:136), [anchor selection](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:66), [initial heading setup](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:651).

### F04 — Preserve the reference frame and uncertainty of heading

**Reproduced.** A `deviceorientation` event with `absolute:false` and `alpha:270` was returned as a raw compass heading of 90°, with unknown accuracy. Relative events are accepted after the absolute-event preference window. That does not establish a north-referenced heading. Unknown accuracy is also accepted by `compassReliable()`.

The manual gate accepts reported compass error up to 30°. Geometrically, 30° of yaw error produces about four meters of lateral displacement at the current eight-meter trail horizon, even before position error. Compass APIs and device poses also need consistent treatment of screen orientation, tilt, and magnetic/true north conventions.

**Recommendation:** carry heading value, reference, source, uncertainty and measurement time separately. Reject relative orientation as an absolute reference unless registered to a known frame. Derive error limits from corridor clearance and arrow distance, rather than a universal permissive threshold. Validate upright, tilted, landscape and magnetically disturbed cases independently.

Evidence: [orientation ingestion](/Users/mac/fplaces/ar-nav/js/orientation-compass.js:89), [raw heading accessor](/Users/mac/fplaces/ar-nav/js/orientation-compass.js:302), [accuracy gate](/Users/mac/fplaces/ar-nav/js/spatial-alignment.js:20).

### F05 — Carry trustworthy position evidence all the way to the arrows

**Code finding.** The regular parent snapshot omits accuracy, measurement timestamp, off-route distance, position reliability and route identity. The bridge generates a fresh timestamp and hardcodes four-meter accuracy; missing heading becomes zero. The child also assigns accuracy 4 when applying synchronized progress and judges local position freshness by receipt time. This can make stale, coarse or previously projected evidence look more precise and recent than it is.

The current trail visibility gate checks calibrated anchor, arrival and healthy visual tracking. It does not check location reliability, floor confidence, heading confidence or off-route state. A “Position uncertain” card can therefore coexist with persuasive world arrows.

**Recommendation:** define one evidence-rich navigation snapshot with original observation timestamps, source provenance, uncertainty, raw and matched positions, floor confidence, session/route IDs, sequence and status. Heartbeats must not renew a measurement. Gate arrows, walking instructions, destination markers, ETA and arrival consistently; preserve a map/text fallback when any required input expires. Keep unknown heading omitted.

Evidence: [regular snapshot](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:7872), [transport defaults](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:279), [normalization](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:216), [child sync](/Users/mac/fplaces/ar-nav/js/route-navigator.js:539), [receipt-time freshness](/Users/mac/fplaces/ar-nav/js/route-navigator.js:736), [visual gate](/Users/mac/fplaces/ar-nav/js/trail-stability.js:21).

### F06 — Make confirmed arrival an authoritative event

**Reproduced.** A normal parent progress update containing four meters remaining, `routeSimulationComplete:false` and `positionReliable:false` caused `nav.arrived` to become true. AR uses a five-meter threshold and can send `fplaces_ar_arrived` back to the parent. The parent can then lock completion. The map's arrival helper instead requires progress to within 0.75 meters of the end and at most four meters off-route. Physical Walk has a separate stricter authority path, so its successful arrival tests do not cover the normal live-navigation defect.

The child's arrival event contains no route/session identity. A delayed event can affect the wrong trip unless the receiver validates current ownership.

**Recommendation:** let one parent navigation state machine confirm arrival using destination entrance/zone, correct floor, qualified recent position, plausible progress and suitable dwell. AR should present that event, not independently promote remaining distance to confirmed completion. Add “Destination nearby” and “I'm here” recovery for uncertain final meters, without falsifying measured arrival. Preserve the existing presentation latch after valid confirmation.

Evidence: [AR latch](/Users/mac/fplaces/ar-nav/js/route-navigator.js:201), [normal sync completion](/Users/mac/fplaces/ar-nav/js/route-navigator.js:581), [map arrival rule](/Users/mac/fplaces/mappedin-pwa/src/routing/route-progress.ts:131), [parent lock](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:7455).

### F07 — Distinguish walking directions from camera orientation

**Code finding and UX design gap.** The primary instruction is based on phone-facing error. It can say “Turn right” when the route continues straight but the user has pointed the phone left. Upcoming maneuvers are ignored and the live guidance resolver always returns `then:null`. The same phrase can mean a camera correction or a physical junction maneuver.

**Reproduced:** a fresh guidance tracker facing 180° away initially says “Head straight” and changes to “Turn around” after the 350 ms dwell. Hysteresis should retain a neutral state during initial acquisition, not grant a walking command before evidence settles.

**Recommendation:** use a stable route instruction such as “Turn right in 8 m at the lifts.” Present “Point your phone toward the path” as secondary camera coaching. Show the next maneuver early enough to choose the correct junction, using actual position/pace and venue geometry. Begin uncertain acquisition with “Finding your direction.”

Evidence: [guidance resolution](/Users/mac/fplaces/ar-nav/js/live-guidance.js:53), [tracker initialization](/Users/mac/fplaces/ar-nav/js/live-guidance.js:83), [HUD instruction](/Users/mac/fplaces/ar-nav/js/live-view-hud.js:244).

### F08 — Complete off-route and wrong-way recovery

**Code finding and design gap.** Existing snapping, continuity and GPS plausibility filters are useful. However, fallback off-route thresholds can be 25 meters or twice reported GPS accuracy; even venue sources use a minimum of ten meters. Adjacent indoor corridors can be much closer. A projected on-route position also cannot retain the original lateral error unless it travels separately. The reviewed AR flow provides an off-path message but no complete confidence-qualified recovery/reroute interaction.

**Recommendation:** keep raw-position residuals and a confidence distribution over plausible route segments. Use route topology, floor and motion history around parallel corridors, loops, crossing paths and hairpins. Distinguish likely deviation from uncertain localization. For credible deviation, show a landmark-based recovery action or recalculate from a measured position. Use dwell and cooldown to avoid reroute oscillation. Do not instruct users to walk backward to restore an arrow.

Evidence: [thresholds](/Users/mac/fplaces/ar-nav/js/indoor-position.js:25), [off-path behavior](/Users/mac/fplaces/ar-nav/js/route-navigator.js:1691), [parent projection flow](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:8773).

### F09 — Treat floor changes as navigation phases

**Code finding.** Floor-specific route sections and anchor invalidation already exist. However, `detectTransitions()` associates every detected floor change with the first matching connector maneuver, which can mislabel routes containing multiple connector types. The renderer intentionally does not implement a vertical walking path. Floor metadata can also be propagated into unknown points without independent evidence of the user's actual floor.

**Recommendation:** bind each connector to its route indices and structured connector ID/type. Model approach → enter connector → in transit → confirm target floor → reacquire alignment. Show “Take Lift B to Level 2” with clear arrival-floor confirmation. Hide flat floor arrows while inside a lift or on stairs/escalators. Support GPS loss during the transition and a manual “I'm on Level 2” fallback that remains explicitly user-confirmed. Test repeated visits to the same floor and stacked endpoints.

Evidence: [transition matching](/Users/mac/fplaces/ar-nav/js/floor-transitions.js:43), [floor section invalidation](/Users/mac/fplaces/ar-nav/js/world-route-scene.js:42), [floor tracking](/Users/mac/fplaces/ar-nav/js/route-navigator.js:1022).

### F10 — Avoid presenting estimated ground as a measured surface

**Code finding.** Floor height is sampled from camera Y minus a default 1.35-meter phone height. The anchor explicitly records `physicallyVerified:false`. A numeric “Floor height” dialog asks users to compensate for floating arrows manually. This assumes a flat walking surface and a particular holding height; children, seated users, ramps and steps expose the limitations.

Absolute-scale configuration is a positive change, but one second of NORMAL tracking does not demonstrate correct physical scale or ground placement on a specific device. [8th Wall documents absolute coordinates in meters and notes that scale must be estimated.](https://8thwall.org/docs/api/engine/xrcontroller/configure)

**Recommendation:** qualify engine scale and reliable horizontal-surface/checkpoint evidence on the supported devices. Use guided initialization, a visible placement preview and an easy retry. If the browser/engine cannot establish a trustworthy surface, use a screen-space direction presentation with clear limitations. Put numeric height adjustment in advanced diagnostics. Do not claim obstacle avoidance or depth occlusion from virtual-scene depth testing alone.

Evidence: [height UI and estimate](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:27), [height calculation](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:445), [ground provenance](/Users/mac/fplaces/ar-nav/js/anchorEngine.js:58).

### F11 — Give close, map and end distinct behavior

**Code finding.** Back posts `fplaces_ar_back`; End navigation posts the same message. The parent handles it with `closeAr()`, which retains the route. The separate `endArNavigation()` implementation does clear route points, but is wired to arrival Done rather than the End control.

**Recommendation:** define the action contract visibly and consistently: Back to map retains navigation; Map shows the map/minimized camera; End navigation stops the trip and clears its active state; Pause retains a resumable trip. Stopping the camera should not silently stop or restart progress. Add integration coverage asserting provider, route, arrival, iframe and UI state for each action. Test browser Back as well as the in-app control.

Evidence: [control handlers](/Users/mac/fplaces/ar-nav/js/lv-chrome.js:103), [parent receiver](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:1156), [close versus end](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:7434).

### F12 — Make recovery bounded and truthful

**Code finding.** Several functions named fallback now retry SLAM. Engine/pipeline polling can continue without a bounded terminal alternative. `recoverSlamSession()` can show “AR active” immediately after requesting `XR8.resume()`, before fresh tracking/alignment is established. The HUD also maps a compass-mode request to an AR-active label. Lighting-specific prompting is disabled by default, and tracking reasons are not used to tailor the coaching.

**Recommendation:** represent loading, camera ready, localizing, ready, uncertain, recovering, unsupported and failed states explicitly. “Ready” requires every relevant gate, not merely a successful resume call. Distinguish missing permission, covered lens, insufficient features, poor light, lost position, stale heading and engine failure. Bound retries and always offer “Continue on map” without losing the route. Use engine reason codes where actually available; do not invent a lighting diagnosis from an unreliable black-canvas pixel read.

Evidence: [recovery](/Users/mac/fplaces/ar-nav/js/bootstrap.js:260), [polling](/Users/mac/fplaces/ar-nav/js/bootstrap.js:356), [mode label](/Users/mac/fplaces/ar-nav/js/live-view-hud.js:126), [lighting flag](/Users/mac/fplaces/ar-nav/config.js:19), [tracking event consumption](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:764).

### F13 — Reduce entry friction and protect a failed guest trial

**Code finding and field validation.** Entry may involve guest eligibility, a trial explanation, parent media priming, iframe start, a safety dialog and a contextual tour. Camera ownership has been improved, but stale remembered grants, denied motion access and browser gesture requirements still need coordinated recovery. AR is allowed for an existing route from anywhere, bypassing venue presence checks; remote preview therefore needs a distinct product state.

The guest trial is marked used after opening the iframe, before confirmed camera/tracking/qualified guidance. An engine failure or denied permission can consume the trial without delivering AR navigation.

**Recommendation:** offer a compact preflight: supported browser, secure context, usable camera/graphics, current venue/floor and qualified location. Ask only for permissions needed for the selected action, with an immediate map alternative. Sequence safety information and optional tours. Count an idempotent successful usable activation or agreed useful-session milestone, and allow recovery after technical failure. Label remote viewing “Preview”; prevent its arrows or completion from implying actual presence.

Evidence: [entry](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:7193), [remote bypass](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:2923), [trial consumption](/Users/mac/fplaces/mappedin-pwa/src/services/map-app.ts:7335), [permission priming](/Users/mac/fplaces/mappedin-pwa/src/services/media-permission-service.ts:115). Runtime preflight should cover the capabilities in [8th Wall's browser requirements](https://8thwall.org/docs/troubleshooting/browser-requirements), not only user-agent classification.

### F14 — Resolve competing HUD and modal placement

**Static layout risk; visual verification required.** Status and instruction cards occupy nearly the same top-center position (roughly 72 and 76 pixels). Alignment updates can show both simultaneously, despite the intended unified card. The Floor height control also sits near the instruction band. Fixed floor banners, the bottom sheet and a centered alignment button compete for the remaining camera view. The native safety dialog and floor dialog are not hidden by the minimized-view rules, unlike several other overlays.

**Recommendation:** reserve responsive layout regions and let a single component own current guidance/recovery. Put optional detail in a collapsed sheet. Keep the walking scene visible, especially near a turn. Coordinate all dialogs through one priority/ownership mechanism, including parent tours and arrival. Test short screens, notches, browser bars, landscape, long destination names and 200% text. Verify whether minimized dialogs can trap interaction before claiming that this is resolved.

Evidence: [status/card positions](/Users/mac/fplaces/ar-nav/css/ar.css:454), [simultaneous feedback](/Users/mac/fplaces/ar-nav/js/live-view-hud.js:268), [floor-height control](/Users/mac/fplaces/ar-nav/css/ar.css:1046), [minimized rules](/Users/mac/fplaces/ar-nav/css/ar.css:996).

### F15 — Make the experience usable without continuous camera attention

**Design gap and field validation.** The active iframe's principal turn text, floor banner and off-path message lack dedicated live announcement semantics. The safety dialog has native modal behavior; arrival uses a custom modal whose keyboard confinement and background inertness are not established. A reduced-motion rule exists for the spinner, while destination pulsing/bobbing is unconditional. Voice and haptic turn guidance were not found in the reviewed AR/navigation implementation.

**Recommendation:** provide equivalent textual instructions and an accessible map/list mode, optional spoken maneuvers, supported haptic cues, restrained live announcements on meaningful state changes, keyboard/switch access and predictable focus restoration. Respect reduced motion across all decorative effects. Keep essential controls easy to reach one-handed and avoid requiring precision phone motion. Validate VoiceOver and TalkBack on hardware. Prefer 44–48 pixel walking controls as a product target; WCAG 2.2 AA's target-size minimum is 24 CSS pixels subject to its exceptions, not a blanket 44-pixel rule. [W3C status-message guidance](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html), [WCAG 2.2 interaction guidance](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/).

Evidence: [active guidance markup](/Users/mac/fplaces/ar-nav/index.html:157), [arrival focus behavior](/Users/mac/fplaces/ar-nav/js/live-view-hud.js:164), [decorative animation](/Users/mac/fplaces/ar-nav/js/incremental-ar-path.js:346).

### F16 — Strengthen the bridge's navigation identity and validation

**Code finding.** Parent message handling checks origin but not `event.source === arFrame.contentWindow`. Child handling also does not establish that the sender is the actual parent window. Arrival/control events omit route/session identity, and ordinary live progress lacks the sequence/retired-session protections used by Physical Walk. Position normalization converts values without comprehensive finite/range validation; malformed or future/stale inputs need explicit rejection. The direct route-delivery path also returns success without checking whether the child's `applyRoute()` returned a rejected/null result, so delivery can be treated as acceptance.

**Recommendation:** use a versioned typed protocol with exact sender window, fixed allowed origin, launch/session ID, route ID/version, monotonic sequence, original measurement time and bounded payload size. Validate coordinates, accuracy, floor membership and numeric fields. Require a current-session acknowledgment before showing ready. Reject control/arrival events from parked or replaced frames. Prefer an atomic position/progress packet so the child cannot briefly process mismatched evidence.

Evidence: [parent receiver](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:1127), [child receiver](/Users/mac/fplaces/ar-nav/js/route-bridge.js:588), [position normalization](/Users/mac/fplaces/ar-nav/js/route-bridge.js:256), [physical-only sequencing](/Users/mac/fplaces/ar-nav/js/route-navigator.js:490), [unchecked direct acceptance](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:394).

### F17 — Complete the cross-origin contract or remove the ambiguity

**Code finding, conditional on hosting configuration.** `VITE_AR_URL` supports separate-origin hosting, but the parent rejects messages whose origin is not the PWA's own origin. Incremental route-state delivery is inside the same-origin branch with no actual cross-origin send afterward, although progress messages are still sent. Root hosting permissions restrict camera/geolocation to self. These contracts can break readiness, route acknowledgment, controls, floor changes or camera use when AR is separately hosted.

**Recommendation:** prefer the current same-origin `/ar/` architecture and document it as a release requirement. If separate-origin hosting remains supported, derive the expected child origin from the configured iframe, validate sender identity, send equivalent state through postMessage, and set the required HTTP permission delegation explicitly. Validate both supported modes in real browsers. Do not rely on an HTML meta policy to establish the HTTP permissions contract.

Evidence: [AR URL configuration](/Users/mac/fplaces/mappedin-pwa/src/config.ts:32), [incremental sync](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:556), [origin check](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:1130), [hosting headers](/Users/mac/fplaces/netlify.toml:8).

### F18 — Deploy a coherent, reproducible AR release

**Code finding.** XR8 and XRExtras load from floating major-version CDN URLs. Local AR files use a mix of query revisions, while the shared build ID remains an older manually maintained value. Warm-iframe reuse, a generated public mirror, stale-while-revalidate AR caching, immediate service-worker activation and a separate AR deployment option create several opportunities for mixed versions.

**Recommendation:** pin the exact engine/extras release and its required chunks; prefer a controlled immutable asset manifest or supported self-hosting. Generate one release fingerprint for parent, child and assets. Check the child protocol/build on every activation. Stage updates while navigating and apply a coherent update at a safe pause, with rollback available. Test fresh install, cached upgrade, old open tab, warm iframe, partial download, CDN failure and offline resume. Existing caching should be retained where it improves availability, but cache presence is not proof that a venue route and engine are available offline.

Evidence: [runtime URLs](/Users/mac/fplaces/ar-nav/index.html:19), [build ID](/Users/mac/fplaces/ar-nav/config.js:9), [warm reuse](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:731), [service-worker policy](/Users/mac/fplaces/mappedin-pwa/vite.config.ts:111), [update checks](/Users/mac/fplaces/mappedin-pwa/src/main.ts:43).

### F19 — Set and measure mobile performance/resource budgets

**Measured bundle size; device performance unverified.** The direct production Vite build emitted a main JavaScript chunk of 3,948.83 kB, 1,080.35 kB gzip. AR engine downloads are additional runtime dependencies. The short trail and mesh reuse are good; the surrounding app, map, camera and SLAM still compete for mobile CPU/GPU resources.

`preserveDrawingBuffer:true` is explicitly requested. Closing parks XR, but the compass RAF and periodic bootstrap work are not explicitly stopped by that park path. Minimized AR retains active camera/tracking while the map is shown. These are profiling targets, not measured causes of jank or battery drain.

**Recommendation:** lazy-load non-navigation features; profile first usable guidance, frame-time percentiles, memory, GPU/context count and 15–30 minute thermals/battery. Review whether drawing-buffer preservation is needed, cap effective render resolution, cache route lookup structures, and keep DOM updates event-based. Pause parked visual loops and define a low-power map mode. Reuse the current camera-ownership protections. Handle graphics/camera interruption and restoration explicitly. [Google's AR performance guidance](https://developers.google.com/ar/develop/performance) explains the competition with tracking resources; its native diagnostic APIs are not direct browser features.

Evidence: [XR run options](/Users/mac/fplaces/ar-nav/js/xr-nav-scene.js:552), [park lifecycle](/Users/mac/fplaces/ar-nav/js/bootstrap.js:65), [compass RAF](/Users/mac/fplaces/ar-nav/js/orientation-compass.js:188), [bootstrap heartbeat](/Users/mac/fplaces/ar-nav/js/bootstrap.js:650).

### F20 — Add operational evidence that distinguishes wrong guidance from rendering faults

**Code finding and release gap.** The opt-in trail diagnostics are useful and bounded. Existing release documentation explicitly says physical-device results have not been collected. There is no demonstrated venue/device acceptance dataset establishing navigation success, false arrival, positional error, recovery latency or battery reliability.

**Recommendation:** instrument a privacy-minimized funnel: AR requested → camera ready → location qualified → aligned → guidance ready → tracking degraded/recovered → destination confirmed. Record reason codes, release/provider type, coarse venue/floor/session identity, latency, frame time and alignment count. Distinguish navigation-source errors, anchor/scale errors, render visibility and camera failure. Add safe user reporting with an optional diagnostic attachment. Establish rollback/kill switches per release, venue and unsupported capability. Do not upload camera imagery or precise traces by default.

Evidence: [release validation status](/Users/mac/fplaces/docs/ar-guidance-release-validation.md:11), [trail diagnostics](/Users/mac/fplaces/ar-nav/js/trail-diagnostics.js:1).

### F21 — Route using accessible and current real-world constraints

**Code finding and design gap.** The payload allows `navigationMode:'accessible'`, but the reviewed route generation call does not pass a user accessibility preference to `getDirections`. A label in a payload does not make a route step-free. AR also lacks established awareness of temporary obstructions, closed connectors or changed access rules.

**Recommendation:** connect route preferences to the routing engine's supported constraint model. Verify stairs, elevators, ramps, door widths/access where available, and distinguish “step-free” from stronger accessibility claims. Govern map versions, entrances, opening hours, restricted areas and temporary closures. Provide “Path blocked” and “Use another route” actions without implying that the camera detects obstacles. Route to a surveyed accessible entrance/check-in point rather than an arbitrary POI center. Make “destination nearby” useful for the final doorway/aisle decision.

Evidence: [routing call](/Users/mac/fplaces/mappedin-pwa/src/services/route-planner.ts:218), [payload navigation mode](/Users/mac/fplaces/mappedin-pwa/src/utils/route-helpers.ts:109).

### F22 — Share ETA, formatting and destination semantics

**Code finding.** The active AR HUD uses 1.4 m/s, Physical Walk uses an explicit 1.2 m/s demo ETA, and the PWA can derive pace from route duration. Arrival-clock formatting also differs: the AR HUD renders a 12-hour clock without AM/PM. The dormant alternative screen renders 24-hour time. The legacy AR distance formatter switches to miles at 160 meters and back to kilometers at 1,000 meters. Some destination area descriptions are inferred from names, such as treating food-related names as near a food court.

**Recommendation:** share one locale-aware presentation policy for distance, units, duration and clock format. Distinguish ETA estimates from measured pace, and withhold exact-looking arrival estimates when location is unreliable. Use verified venue metadata for landmark/area descriptions. Audit which formatting helpers are actually active before treating dormant formatter behavior as a current visible defect.

Evidence: [active AR ETA/time](/Users/mac/fplaces/ar-nav/js/live-view-hud.js:39), [legacy distance helper](/Users/mac/fplaces/ar-nav/js/live-view-hud.js:14), [map ETA](/Users/mac/fplaces/mappedin-pwa/src/routing/route-progress.ts:104), [name inference](/Users/mac/fplaces/mappedin-pwa/src/ui/route-summary.ts:7).

### F23 — Make location/camera data boundaries explicit

**Code finding and configuration review required.** Diagnostic position traces and route payloads can contain precise coordinates. Routes can be transported in a URL fragment and session storage. A fragment is not ordinarily sent as an HTTP request path, but is still readable by page scripts and may remain in browser history or copied links. Client code also reads an optional `VITE_INDOOR_ATLAS_API_SECRET`; any value injected through a Vite client variable becomes available to the browser. This review did not inspect whether that variable is populated or whether its credentials are privileged.

**Recommendation:** keep precise traces local unless users knowingly attach them, define retention/deletion and avoid sensitive route logging. Prefer ephemeral handoff IDs over persistent/shareable route data when appropriate. Document camera processing and any third-party transmission based on actual engine/network behavior. Review provider credential requirements: remove any genuine server-side secret from client builds, use approved scoped credentials, and rotate if exposure is established. Stop camera tracks promptly on close and make active camera use apparent in minimized mode.

Evidence: [handoff storage](/Users/mac/fplaces/mappedin-pwa/src/position/bridge.ts:113), [fragment encoding](/Users/mac/fplaces/mappedin-pwa/src/utils/route-helpers.ts:130), [optional credential](/Users/mac/fplaces/mappedin-pwa/src/position/providers/indoorAtlasProvider.ts:58), [trace recorder](/Users/mac/fplaces/mappedin-pwa/src/position/physical-walk/recorder.ts:1).

### F24 — Consolidate contracts and documentation

**Code finding.** AR uses global classic scripts while the parent uses TypeScript; several rules and presentations are duplicated. `renderArNavigationScreen()` is referenced only by its tests, not the active runtime. The generated `public/ar` copy is not the editable source. READMEs still describe a Flutter flow, old remote defaults and automatic compass fallback that differ from the current PWA/recovery implementation. Phase documents preserve historical values and uncompleted device checks.

**Recommendation:** document the active architecture and supported deployment mode. Share pure guidance/arrival/protocol types and rules through buildable modules where practical. Mark or remove dormant presentation paths. Generate release IDs and the public mirror during controlled builds, with CI ensuring no missing scripts or mismatched assets. Keep a short current capability matrix and field qualification record; preserve history separately. Tests should exercise the active UI/protocol, not create confidence in an unused screen.

Evidence: [unused alternate screen](/Users/mac/fplaces/mappedin-pwa/src/ui/ar-navigation-screen.ts:5), [AR mirror generation](/Users/mac/fplaces/mappedin-pwa/scripts/copy-ar-public.mjs:1), [legacy architecture documentation](/Users/mac/fplaces/ar-nav/README.md:1).

## Recommended user journey and state model

1. **Choose the destination and route.** Confirm the actual starting location, floor, destination entrance and step-free preference where relevant. A manually selected start is a planning input, not proof of current position.
2. **Check AR availability.** Explain capability or venue limitations before opening the camera. Remote routes offer an explicit preview. Map and text directions remain available.
3. **Acquire permission and localization.** Give one concise action at a time: camera access, any required motion access, then position/floor acquisition. Explain why each is needed and show a usable alternative after denial.
4. **Initialize the physical frame.** Ask the user to stop in a suitable place and scan a reliable reference or the surroundings. Show readiness for location, heading and tracking in plain language. Do not call the experience ready merely because the camera is streaming.
5. **Show navigation.** Keep a stable route maneuver, distance, named landmark and clear map action. Use secondary coaching only when the phone needs adjustment. Keep visual detail sparse and consistent with qualified accuracy.
6. **Support occasional glances.** Let the user lower the phone or select map/text mode. Add optional voice/haptics where supported. Minimized AR should expose degradation rather than concealing it behind a camera-only preview.
7. **Handle uncertainty.** Remove precise world arrows when the position/floor/heading/anchor is unqualified. State what failed, what remains usable and one action to recover. Preserve the trip and committed progress.
8. **Handle connectors.** Give explicit connector and target-floor instructions; resume floor arrows only after floor and alignment confirmation.
9. **Complete the final meters.** Identify the real entrance or landmark. Present nearby/uncertain and confirmed arrival distinctly. Done ends the trip; Back to map preserves it.

The implementation should derive all surfaces from a shared state such as `preflight`, `permission-required`, `localizing`, `aligning`, `ready`, `position-uncertain`, `tracking-lost`, `connector-transition`, `recovering`, `destination-nearby`, `arrived`, `paused`, `ended` and `unsupported`. These are proposed states, not existing behavior.

Each state should own: visible guidance, allowable actions, camera/provider lifecycle, confidence requirements, retry policy, announcements and allowed transitions. A single priority rule should prevent “AR active,” “Position uncertain,” “Head straight” and “Align route” from competing simultaneously.

## How established platform guidance applies

| Principle | Verified platform guidance | Application here |
| --- | --- | --- |
| Tracking quality is a lifecycle input | Apple's ARKit guidance describes limited tracking, environment-related reasons and interruption/relocalization handling | Preserve the current invalidation defenses; add reason-specific coaching and prove readiness after resume. This is a transferable principle, not an ARKit API available through XR8. [Apple documentation](https://developer.apple.com/documentation/arkit/managing-session-life-cycle-and-tracking-quality) |
| Orientation has uncertainty | ARCore exposes yaw-accuracy estimates and requires valid tracking before using geospatial pose | Carry confidence/reference/time with heading and position. ARCore's outdoor geospatial implementation is a comparison, not a proposed drop-in indoor provider. [Google pose documentation](https://developers.google.com/ar/develop/java/geospatial/obtain-device-pose) |
| The camera should support short checks | Google Maps guidance describes localization before camera directions, map switching, vibration, and putting the phone away after establishing direction | Build glanceable AR and a continuous map/text journey; avoid requiring raised-phone use for the entire trip. [Google Maps guidance](https://support.google.com/maps/answer/9332056?co=GENIE.Platform%3DiOS&hl=en) |
| Safe interaction is part of navigation design | Google's AR design guidance addresses awareness, fatigue, breaks and backward movement | Include context-aware prompts around connectors and uncertain recovery; a first-use disclaimer alone is insufficient. [Safety and comfort](https://developers.google.com/ar/design/user/safety-comfort) |
| Hardware API presence is not full platform support | The Web Bluetooth implementation matrix distinguishes shipped GATT support from experimental advertisement scanning and Safari limitations | Do not treat `navigator.bluetooth` as proof that the venue's beacon navigation works. [Implementation matrix](https://github.com/whatwg/bluetooth/blob/main/implementation-status.md) |

These sources support design principles. They do not certify this implementation or provide universal indoor-navigation accuracy thresholds.

## Delivery sequence

### First: close the trust gaps

- Fix F03–F06 together: strict calibration, genuine heading reference, evidence-preserving transport, a common visual/guidance confidence gate and authoritative arrival.
- Fix End navigation and add stale-session/control-event rejection.
- Keep Physical Walk and remote preview clearly separated from measured venue navigation.
- Choose the initial venue positioning/registration strategy and explicitly disable precise AR guidance where it is unqualified.

**Exit evidence:** deterministic tests show that absent/relative/stale heading, bad floor, unqualified position, old messages and false completion cannot produce precise walking guidance or arrival. Add reproductions for the defects identified in this assessment rather than merely snapshotting existing copy.

### Second: make a supervised pilot usable

- Implement explicit states, bounded recovery and the map/text continuation path.
- Separate camera coaching from route maneuvers and add upcoming-turn/landmark guidance.
- Complete connector/floor handling and real accessible routing constraints for pilot routes.
- Resolve overlay layout, assistive announcements and guest trial activation semantics.
- Pin runtime assets and verify a single coherent release on the supported browsers.

**Exit evidence:** representative users can start, navigate, recover, switch modes and end a route without developer instructions. Supported pilot routes, surfaces and device/browser versions are documented.

### Third: qualify and operate the release

- Run surveyed device walks and failure injection, plus production performance/thermal sessions.
- Establish monitoring, field support, privacy controls, staged release and rollback.
- Add unsupported-device handling and map/connector-data maintenance procedures.

**Exit evidence:** a signed qualification record contains scenario outcomes and measured limits, with every remaining limitation reflected in the product's supported scope.

## Qualification scenarios

Use independently surveyed checkpoints and observer records. Route-guided simulation is useful for software checks but cannot validate real deviation or arrival accuracy.

| Scenario | Required outcome | Measure or evidence |
| --- | --- | --- |
| Fresh permission flow, remembered grant, denial, revocation and missing sensor | No dead end; clear map alternative; no premature trial consumption | Useful-start success, time to ready, denial recovery |
| Unsupported browser/engine/CDN/WebGL failure | Bounded recovery and functional map/text trip | Failure reason, fallback latency, route retained |
| Stand still for several minutes; rotate, tilt and lower phone | No fabricated progress or arrival; stable appropriate coaching | False progress, heading error, anchor residual |
| Walk slowly, stop, use mobility aid, carry phone at different heights | Credible progress and usable guidance without repeated calibration | Progress lag/error by pace and posture |
| Straight route, left/right turn, T-junction and closely spaced turns | Correct route action arrives before the decision point | Correct maneuver rate, instruction timing |
| Parallel corridors, hairpin, crossing route and loop | No route-branch teleport or confident wrong-way cue | Segment-match error and recovery |
| Backtrack and deliberately leave the route | Recognize qualified deviation or clearly express uncertainty | Deviation latency, false reroute rate |
| Glass, mirrors, polished floors, blank walls, crowds and poor/bright light | Degrade visibly without misleading floor placement | Tracking state/reason, arrow visibility and residual |
| Phone call, app switch, lock/unlock, camera interruption and graphics loss | No stale anchor or late event affecting a new session | Recovery time, session identity, resource counts |
| Multiple floors, lifts/stairs/escalators, repeated floor visits | Correct connector and target floor; no cross-floor arrival | Floor accuracy and connector binding |
| Stop four meters short, approach wrong entrance, wrong floor, leave before arrival | No false confirmed arrival | Surveyed final position, floor and arrival event |
| Fullscreen ↔ minimized ↔ closed repeatedly | Predictable trip/camera lifecycle; degradation remains visible | State parity, memory/context count, camera indicator |
| Weak/no network, backend outage, cached launch and release upgrade | Honest offline capability and coherent assets | Route/asset availability, update continuity |
| 200% text, small/short viewport, landscape, long/localized labels, VoiceOver/TalkBack | All essential guidance/actions remain understandable and reachable | Layout, focus, contrast and announcement QA |
| Sustained 15–30 minute navigation on lower-end devices | Tracking/UI performance remains within the agreed budget | Frame-time percentiles, heat, memory and battery |

Start with Safari on representative supported iPhones, Chrome on a lower-end and a mid/high-tier Android, and installed PWA mode on both platforms. Add other browsers only to the supported matrix after testing. Include real users unfamiliar with the venue, different walking speeds and heights, and people using the supported accessibility modes.

## Proposed release gates

These are starting acceptance criteria for this product, **not industry standards or measured current performance**. Final numeric limits must reflect venue geometry and the chosen positioning system.

- **Correctness:** zero false arrivals, wrong-floor instructions or confidently incorrect corridor directions in the release qualification runs. Treat any such event as a blocker and investigate its denominator and cause; zero observed failures is not a statistical guarantee.
- **Accuracy:** set separate position, yaw, ground/scale and floor targets. The combined projected lateral uncertainty at the rendered lookahead must fit within available walking clearance with a safety margin. A pilot might begin by investigating approximately 1–2 meter position and 5–10° yaw targets, but narrow corridors may require stricter limits or disabling floor arrows.
- **Degradation:** remove precise guidance as soon as the relevant tracking/measurement evidence becomes invalid. Test immediate engine loss separately from timestamp-based stale evidence and choose explicit sensor-age budgets.
- **Consistency:** map, AR and PiP agree on route/session, floor, next maneuver, remaining progress and confirmed arrival through reroutes and interruptions.
- **Usability:** target at least 95% successful permission-to-useful-guidance starts among supported/eligible sessions and at least 90% unassisted recovery in representative studies. Record sample sizes and separate network/permission/localization failures.
- **Latency:** measure cold/warm time to useful guidance and maneuver latency percentiles. As provisional pilot targets, investigate p95 under five seconds for warm launch and under fifteen seconds for cold launch on a specified network, with useful progress feedback and an earlier map alternative.
- **Rendering:** target a sustained 30 fps minimum on the lowest supported device, pursue 60 fps where feasible, and inspect p95/p99 frame times and tracking health. A higher UI frame rate does not prove localization accuracy.
- **Resources:** no accumulating camera tracks, graphics contexts, listeners or growing memory trend over repeated open/close cycles. Set battery/thermal budgets against a measured 2D-navigation baseline on the same hardware.
- **Operations:** deterministic checks pass; supported browser/venue trials are recorded; provider/data failures are observable; immutable release identity and rollback are demonstrated.

## Validation performed for this assessment

The targeted test command was:

```sh
npm test -- src/ar src/position src/routing \
  src/services/physical-walk-ar.integration.test.ts \
  src/services/navigation-presence.integration.test.ts \
  src/services/location-permission-sync.integration.test.ts \
  src/ui/ar-navigation-screen.test.ts \
  src/ui/arrival-parity.test.ts \
  src/ui/live-navigation-ui.test.ts
```

Run from `mappedin-pwa/`: **43 files passed, two failed; 497 tests passed, three failed, one skipped.**

- Two live `guest-indoor-routing.e2e.test.ts` cases failed with DNS `ENOTFOUND` for the configured backend. This is an environment/service reachability limitation of this run, not proof of a production service outage.
- One `navigation-presence.integration.test.ts` case failed because `document` was undefined in `MapApp.captureSocialDraft()`. This is an automated harness/browser-environment failure, not a demonstrated handset navigation failure.
- The optional real-Three camera/frustum test was skipped by the default offline setup. Many rendering tests use constructor doubles, and none exercise actual XR8 camera tracking on a handset.

`npm run check:ar` passed for **45 scripts** and index script references. `npx tsc --noEmit` passed.

`npx vite build --outDir /private/tmp/fplaces-ar-readiness-build` passed. The build reported the large main chunk described in F19 and a 107-entry precache of about 5,444.71 KiB. This direct bundle build used the existing `public/ar` mirror; it did not execute the normal prebuild copy, so it is not proof that the current edited AR sources have been packaged into that mirror or deployed.

Additional isolated VM reproductions against the current AR source produced:

| Controlled input | Actual result |
| --- | --- |
| NORMAL tracking after settle; no compass heading; automatic calibration | Calibration succeeded, while manual calibration was blocked |
| Normal live parent sync; 4 m remaining; completion false; reliability false | AR latched arrival |
| Relative orientation event, `alpha:270`, `absolute:false` | Raw compass heading returned 90°, accuracy unknown |
| New guidance tracker; facing 180° away | Initially “Head straight”; “Turn around” after 350 ms |

Those reproductions support the identified software defects. The remaining real-world accuracy, usability and performance claims require the qualification work above.

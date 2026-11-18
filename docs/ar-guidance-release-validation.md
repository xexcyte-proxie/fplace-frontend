# AR guidance release validation

The main card follows facing relative to the current route direction: Head straight, Turn left, Turn right, or Turn around. Upcoming maneuvers do not override this direction feedback. Missing heading, poor compass accuracy, stale local positions, stale parent synchronization, and explicit parent sensor degradation suppress walking instructions. SLAM heading requires calibration and fresh NORMAL tracking. Alignment enters at 22 degrees, exits below 12 degrees, and requires 350 ms stability. Opposite-facing prompts enter at 140 degrees and exit below 125 degrees.

Recovery detects tracking loss/staleness, missing arrows while facing the route for 800 ms, and sustained AR/compass disagreement of at least 45 degrees for 1800 ms. Drift detection ignores unavailable or reported inaccurate compass evidence. The Align route button requires fresh NORMAL tracking and facing the route steadily for 300 ms. These checks detect supported failure signals; they do not diagnose every possible AR fault.

Arrival uses the navigator's existing confirmed arrival latch; remaining distance alone never produces an arrival instruction. GPS movement filtering and committed parent progress remain the movement authority. These changes do not add indoor positioning or make route-guided physical-walk simulation a measurement of actual position on the venue route.

Before production rollout, record device/browser versions and results on an iPhone and Android phone at the target venue:

- Walk a straight segment and a left/right junction; verify that the main instruction follows the direction of the current path.
- Rotate the phone while stationary: committed distance must stay unchanged; the main instruction must follow facing.
- Oscillate near alignment thresholds: prompts must remain stable.
- Deny location/orientation/camera access, interrupt tracking, cover the camera, and test poor lighting and magnetic interference. Confirm uncertainty and recovery.
- Stop, walk slowly, backtrack, and deviate from the path. Confirm progress is credible and recovery messaging matches actual position. Route-guided simulation cannot validate deviation detection.
- Change floors and confirm the next maneuver and floor state agree.
- Approach the destination, stop just short, and lose tracking: confirm arrival requires the existing credible progress evidence.
- Background and resume the app; confirm stale data cannot issue a walking command.
- Measure incorrect prompts, instruction delay, position error, and battery usage. Set acceptance limits using venue requirements before release.

Automated regression coverage is in `src/ar/live-guidance.test.ts` and `src/ar/physical-walk-progress.test.ts`, alongside existing movement, alignment, and arrival suites. Real-device results have not yet been collected.

## Stationary GPS regression

The physical-walk estimator previously allowed two agreeing displaced GPS readings to bypass trajectory checks. This could turn stationary GPS cluster changes into route-guided distance. Acceptance now always requires a sustained, consistent trajectory (or a qualified continuation), with an 8-second evidence window to support slow walking. Repeated endpoint fixes, accuracy changes, and capture-window offsets cannot independently grant walking distance. Regression coverage includes alternating stationary clusters committed through the route-guided distance consumer, as well as real sampled trajectories for walking, turns, and backtracking.

GPS-only evidence still cannot distinguish a smooth coherent location drift from equivalent actual walking. The diagnostic reproduction in `position-investigation.test.ts` retains this limitation explicitly. Device field validation or independent movement evidence is needed to address that remaining class of false positives.

## Unified alignment presentation

Missing direction and AR alignment recovery use the existing main instruction card, titled “Face the route” with a red background. The Align route control is requested alongside this card. Alignment invalidation and rejected calibration attempts refresh this card instead of opening the separate status/error banner. Normal direction guidance restores the original card theme. Repeated recovery updates preserve text and icon content and do not hide/show the Align route control between frames.

## AR trail stability checks

The visible trail extends at most eight meters. Existing slot transforms stay fixed within a geometry/anchor identity; changed route geometry or explicit alignment rebuilds them. A new camera session renders on its first NORMAL tracking frame. Recovery after an interruption retains the one-second settling period, and visuals hide immediately when tracking becomes unreliable. This does not smooth or change the tracked camera or navigation authority.

For a device comparison, add `arStabilityDebug=1` to the AR frame URL, or call `FplacesTrailStability.setDebugEnabled(true)` in that frame. A smaller yellow arrow appears one meter beside the first trail arrow. It stays at its original world position as route progress changes. This is a diagnostic reference, not navigation guidance. Normal navigation does not show it.

- Stand still, then slowly rotate and walk. If the yellow reference and trail both slide against the physical floor, investigate engine pose/scale/ground tracking; stable mesh coordinates cannot correct that drift.
- If only the trail moves or swaps arrows, inspect slot membership and geometry/anchor revisions in `FplacesTrailDiagnostics.export()`.
- Cover the camera, restore the view, and realign. Verify both visuals hide during loss, the settle period restarts, and the reference is recreated for the new anchor.
- Walk past the opening arrows and through a turn. Verify the shorter trail replenishes without moving retained arrows or changing map progress.

The reference is cleared on tracking invalidation, new alignment, arrival, or camera detachment. Disable with `FplacesTrailStability.setDebugEnabled(false)`. Camera testing on physical devices remains required; automated tests exercise rendering state and transforms, not the engine's real-world tracking accuracy.

## Metric scale and sudden pose changes

XR8 is explicitly configured with `scale: 'absolute'` before constructing its controller pipeline. Geographic route geometry, phone height, arrow dimensions and spacing all use meters. Initial alignment requires NORMAL tracking and a usable camera pose; LIMITED/initializing tracking cannot place the route. Recovery after an interruption additionally waits for tracking to settle. Absolute-scale selection is not evidence that an individual device's scale estimate is accurate.

An observed camera translation of more than one meter within 100 milliseconds invalidates the visual anchor and asks for realignment. Ordinary motion, long frame gaps, and pose samples across deliberate anchor revisions do not trigger this guard. It does not advance or reset map progress. Smaller or gradual engine drift still needs device diagnosis.

Capture `FplacesTrailDiagnostics.export()` during a fullscreen size/position change. Samples include configured scale mode, arrow mesh scale, camera distance and ground height. Fixed mesh scale with increasing camera distance indicates a projection/pose-distance change rather than an arrow resizing animation. Verify on a physical phone that walking two meters produces comparable tracked movement, arrows retain their intended size/spacing, a slow turn does not trigger the jump guard, and tracking recovery requires realignment.

## Alignment loading feedback

One tap on Align route starts a single request. The button immediately displays a spinner and “Aligning route…” and disables duplicate taps. The navigation card and status text describe the current wait: camera tracking, settling, heading, or facing the path. The request automatically aligns when the existing readiness checks pass; it does not assume the user is facing the route or bypass tracking checks.

The request has a 20-second timeout with retry feedback. Closing/parking AR, hiding the document, stopping the camera, arrival, changing route/version or changing floor cancels it. Camera pause/detach also cancels immediately. Any asynchronous motion permission response is ignored after cancellation. Automatic calibration cannot race the pending manual request. Reduced-motion settings retain the loading label without animating the spinner.

On a phone, tap once during tracking startup, confirm the loader appears immediately, wait without tapping again, and confirm the arrows appear after tracking settles. Repeat with missing heading and facing away; instructions should explain what to do and alignment should complete when the condition clears. Cover the camera for over 20 seconds to verify timeout/retry, and leave Live View during loading to verify no late alignment changes the next session.

## First-open startup recovery

Build `20261113-ar-startup-v2` refreshes the live parent snapshot when the camera starts and every 1.5 seconds while the AR session is visible. The refresh keeps the original observation timestamp and accuracy, so a stationary heartbeat cannot refresh an expired fix. Initial provider acquisition shows “Finding your location”; genuine stale or rejected fixes retain the uncertainty state. The parent and AR use the provider's 15-second observation-age budget.

Automatic first alignment continues on the existing readiness heartbeat after the initial 11-second retry schedule. It still waits for healthy tracking, preserves an already calibrated anchor, and does not automatically recover an explicitly invalidated alignment. Parked and hidden sessions cannot place new arrows. Floor height is inside the expandable trip details rather than over the instruction card. Parent/child build IDs and static asset URLs are updated together.

Automated regressions cover tracking that settles after 20 seconds, first-fix acquisition followed by ready navigation, stationary refreshes, original observation expiry, rejected old-route requests, and parked/hidden sessions. Phone verification must still confirm first-open camera permission, a slow initial fix, arrows after tracking settles, and close/reopen without a second route setup. Refresh the phone once to load this build before checking those cases.

Validation for this build: 1,058 offline tests passed across 160 passing files; one file and four capability-dependent tests remain skipped. The suite was run with `VITE_ALLOW_REMOTE_AR=0 VITE_ALLOW_REMOTE_POSTING=0` for its presence assertions; local environment files were unchanged. The production build, TypeScript and all 45 AR syntax/reference checks passed. All 57 packaged AR files match source in both `public/ar` and `dist/ar`, and the development server serves the new build ID. The Browser connection failed before navigation, so no browser layout or physical-camera pass is claimed.

## Direct camera arrows — 14 November 2026

Build `20261114-ar-direct-start-v4` draws the actual world arrow meshes on the first healthy tracking frame. Initial calibration and trail visibility no longer wait for the added one-second settle period, and initial arrow creation runs before the 120 ms auxiliary-task throttle. There is no startup overlay or preview. XR8's [onUpdate callback runs before rendering](https://8thwall.org/docs/api/engine/camerapipelinemodule/onupdate), so calibration and mesh creation complete within that first usable frame.

A new XR camera run resets visual alignment and its old manual-recovery flag. Reusing the warmed iframe after closing AR therefore starts a fresh visual calibration without inheriting the previous camera's detach state. Active camera runs remain untouched; accepted map progress and arrival authority are retained. An actual tracking interruption still hides arrows, requires realignment, and uses the recovery settle period. New sessions still require a fresh NORMAL engine sample and a finite usable camera pose.

Regressions execute the actual navigation pipeline at 50 ms, before its auxiliary timer, and assert that world meshes exist and their materials are visible even with the parent position reliability flag false. They also exercise the real XR run entry point after camera detach, verify that navigation progress is retained, and prove that an already active camera session is not reset. Device camera permissions and the engine's own initialization time still depend on the handset; no physical-phone timing measurement is claimed.

Validation: 1,060 offline tests passed across 160 passing files, with one file and four capability-dependent tests skipped. TypeScript, production bundling and all 45 AR syntax/reference checks passed. The removed preview script is absent from both packaged AR directories. Tests used the temporary cache configuration with venue bypass flags disabled for their presence assertions; local environment files were unchanged.

## Launch label — 14 November 2026

Build `20261114-ar-launch-label-v5` distinguishes initial position acquisition from loss of a position already used in the current AR session. During the first position wait, the caption is “Starting navigation” while the actual route meshes initialize, then “Route ready” / “Updating your location…” when the anchor, tracking and meshes are ready. A stale map handoff also enters this acquisition state without changing its original timestamp or treating it as a fresh fix.

This wait lasts at most 15 seconds from camera activation, and parent heartbeats cannot restart it. A fresh position immediately restores normal guidance; losing that established position immediately restores the uncertainty message. If initial acquisition never succeeds, the uncertainty message appears after the bounded wait. No preview, rendering delay, fabricated position, route advancement or arrival is introduced by this caption change.

Validation: all 1,067 offline tests passed, with one file and four capability-dependent tests skipped. TypeScript, production bundling and all 45 AR syntax/reference checks passed. Regression coverage includes the rendered launch label and badge, stale map handoffs, both acquiring/unavailable first packets, bounded waits with ongoing heartbeats, successful acquisition and later signal loss. Source and packaged AR assets match; physical phone verification remains outstanding.

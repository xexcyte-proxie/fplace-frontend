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

The visible trail now extends at most eight meters. Existing slot transforms stay fixed within a geometry/anchor identity; changed route geometry or explicit alignment rebuilds them. Visuals remain hidden until tracking has been NORMAL for one second and hide immediately when it becomes unreliable. This does not smooth or change the tracked camera or navigation authority.

For a device comparison, add `arStabilityDebug=1` to the AR frame URL, or call `FplacesTrailStability.setDebugEnabled(true)` in that frame. A smaller yellow arrow appears one meter beside the first trail arrow. It stays at its original world position as route progress changes. This is a diagnostic reference, not navigation guidance. Normal navigation does not show it.

- Stand still, then slowly rotate and walk. If the yellow reference and trail both slide against the physical floor, investigate engine pose/scale/ground tracking; stable mesh coordinates cannot correct that drift.
- If only the trail moves or swaps arrows, inspect slot membership and geometry/anchor revisions in `FplacesTrailDiagnostics.export()`.
- Cover the camera, restore the view, and realign. Verify both visuals hide during loss, the settle period restarts, and the reference is recreated for the new anchor.
- Walk past the opening arrows and through a turn. Verify the shorter trail replenishes without moving retained arrows or changing map progress.

The reference is cleared on tracking invalidation, new alignment, arrival, or camera detachment. Disable with `FplacesTrailStability.setDebugEnabled(false)`. Camera testing on physical devices remains required; automated tests exercise rendering state and transforms, not the engine's real-world tracking accuracy.

## Metric scale and sudden pose changes

XR8 is explicitly configured with `scale: 'absolute'` before constructing its controller pipeline. Geographic route geometry, phone height, arrow dimensions and spacing all use meters. Alignment waits for the healthy tracking settle period so it does not immediately anchor against an initializing absolute-scale pose. Absolute-scale selection is not evidence that an individual device's scale estimate is accurate.

An observed camera translation of more than one meter within 100 milliseconds invalidates the visual anchor and asks for realignment. Ordinary motion, long frame gaps, and pose samples across deliberate anchor revisions do not trigger this guard. It does not advance or reset map progress. Smaller or gradual engine drift still needs device diagnosis.

Capture `FplacesTrailDiagnostics.export()` during a fullscreen size/position change. Samples include configured scale mode, arrow mesh scale, camera distance and ground height. Fixed mesh scale with increasing camera distance indicates a projection/pose-distance change rather than an arrow resizing animation. Verify on a physical phone that walking two meters produces comparable tracked movement, arrows retain their intended size/spacing, a slow turn does not trigger the jump guard, and tracking recovery requires realignment.

## Alignment loading feedback

One tap on Align route starts a single request. The button immediately displays a spinner and “Aligning route…” and disables duplicate taps. The navigation card and status text describe the current wait: camera tracking, settling, heading, or facing the path. The request automatically aligns when the existing readiness checks pass; it does not assume the user is facing the route or bypass tracking checks.

The request has a 20-second timeout with retry feedback. Closing/parking AR, hiding the document, stopping the camera, arrival, changing route/version or changing floor cancels it. Camera pause/detach also cancels immediately. Any asynchronous motion permission response is ignored after cancellation. Automatic calibration cannot race the pending manual request. Reduced-motion settings retain the loading label without animating the spinner.

On a phone, tap once during tracking startup, confirm the loader appears immediately, wait without tapping again, and confirm the arrows appear after tracking settles. Repeat with missing heading and facing away; instructions should explain what to do and alignment should complete when the condition clears. Cover the camera for over 20 seconds to verify timeout/retry, and leave Live View during loading to verify no late alignment changes the next session.

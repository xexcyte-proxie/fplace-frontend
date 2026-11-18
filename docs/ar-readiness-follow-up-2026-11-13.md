AR readiness follow-up — 13 November 2026

The diagnosis identifies substantial remaining problems, but several conclusions need updating for this MVP branch. This investigation checked `pwa-mvp` at `e6f6c5e`, with the existing README edits and local environment files preserved. The supplied assessment used `1f41f6d` plus local changes in the main `pwa-demo` checkout. Those baselines have different navigation ownership and feature sets.

Seven findings were reproduced in controlled JavaScript executions against the current AR source: F03, F04, F05, F07, F09, F11 and F16. The specific F06 premature-arrival reproduction is prevented by the active MVP `parent-live` contract. F02's route-guided walking simulation is absent from application source. The software results support fixing the remaining evidence and alignment gaps before unrestricted indoor AR use; they do not measure actual handset or venue accuracy.

Application source and generated AR assets were not changed during this investigation. This document is an investigation record, not a release qualification or an implementation of the recommendations.

The most consequential current results are:

| Finding | Controlled input | Current result | Evidence |
| --- | --- | --- | --- |
| F03: unequal calibration gates | Settled NORMAL tracking, camera and route present, no compass, eastbound route | Manual alignment is rejected; automatic alignment succeeds and establishes a −90° yaw offset. Manual alignment also accepts facing evidence immediately, without the advertised 300 ms dwell. | [Calibration checks](../ar-nav/js/spatial-alignment.js), [world alignment and calibration entry point](../ar-nav/js/xr-nav-scene.js) |
| F04: heading reference lost | `deviceorientation` with `alpha:270`, `absolute:false`, outside the absolute-event preference window | Raw compass accessor returns 90°, with unknown accuracy. | [Orientation ingestion](../ar-nav/js/orientation-compass.js) |
| F05: visuals disagree with uncertainty | Accepted `parent-live` packet with `positionReliable:false`; calibrated anchor; healthy visual tracking | Text says “Position uncertain”; the trail material remains visible. Child position accuracy is set to 4 m. | [Progress ingestion](../ar-nav/js/route-navigator.js), [material visibility gate](../ar-nav/js/trail-stability.js) |
| F05: original observation age ignored by child | An old-timestamp packet marked reliable; wait 11 seconds; resend with a newer sequence and the same measurement timestamp | Text goes from “Position uncertain” back to “Head straight.” The child uses receipt freshness. The parent currently supplies a reliability boolean computed from its fix age, which mitigates the ordinary heartbeat case; this reproduction isolates the missing child timestamp contract. | [Guidance freshness](../ar-nav/js/route-navigator.js), [parent snapshot](../mappedin-pwa/src/services/map-app.ts) |
| F06: premature arrival prevented in MVP | Live parent progress with 4 m remaining, completion false and reliability false | AR remains unarrived. A subsequent explicit parent completion packet produces arrival. | [Live navigation regression coverage](../mappedin-pwa/src/ar/live-map-progress.test.ts), [parent receiver guard](../mappedin-pwa/src/services/map-app.ts) |
| F07: incorrect acquisition instruction | First guidance sample faces 180° away | Initially “Head straight”; changes to “Turn around” after 351 ms. Phone-facing corrections still supply the primary walking instruction. | [Guidance tracker](../ar-nav/js/live-guidance.js) |
| F09: connector association | A→B stairs followed by B→C elevator, with distinct maneuvers | Both transitions use the first stairs maneuver and its instruction. | [Transition matching](../ar-nav/js/floor-transitions.js) |
| F11: End behaves as Back | Click the active End navigation and Back controls | Both emit `fplaces_ar_back`. Arrival Done emits the distinct event that invokes the route-ending method. | [Button handlers](../ar-nav/js/lv-chrome.js), [parent event handlers](../mappedin-pwa/src/position/bridge.ts) |
| F16: control ownership missing | Invoke the actual parent receiver with a message from an unrelated same-origin window, a retired route ID and `fplaces_ar_arrived_done` | The receiver invokes `endArNavigation()`. Origin is checked; sender window and current navigation identity are not. This demonstrates a control-ownership defect, not an arbitrary cross-origin bypass. | [Parent receiver](../mappedin-pwa/src/position/bridge.ts) |

The compass concern is also supported by the platform contract: `absolute` distinguishes relative from absolute orientation. A relative event alone does not establish north. See the [W3C Device Orientation specification](https://www.w3.org/TR/orientation-event/#dom-deviceorientationevent-absolute).

The status of all original findings is:

| ID | Status in this MVP | Current evidence and qualification |
| --- | --- | --- |
| F01 | Architecture concern remains | [Provider selection](../mappedin-pwa/src/position/providerRegistry.ts) falls back to browser GPS. The IndoorAtlas floor map is empty and its SDK must be externally supplied. BLE selects the strongest configured beacon's location; installed hardware and corridor accuracy are unverified. `positioningReadiness()` has no production caller. Local development has no IndoorAtlas key or explicit position-source override. Provider selection on a given browser can also choose BLE for the matching demo venue, so local GPS selection was not measured on a handset. |
| F02 | Simulation absent | The route-guided Physical Walk implementation and its application integration were excluded from the MVP. Compatibility consumers and deterministic test fixtures remain. Mirrored environment flags alone cannot enable the absent feature. |
| F03 | Reproduced | Automatic alignment retains the route-bearing fallback, while manual heading checks are conditional on `manual:true`. No shared qualified-location/floor contract is enforced here. |
| F04 | Reproduced | Relative orientation can populate the raw compass accessor. Unknown compass accuracy passes `compassReliable()`. Screen pose and magnetic disturbances still require device checks. |
| F05 | Partly improved; remaining defects reproduced | The parent now includes reliability, route/version and sequence; live progress is atomic and skips the old competing raw-position packet. Original accuracy, observation time, raw lateral residual and floor confidence remain missing from the live snapshot. Child accuracy and render gating retain the problems above. |
| F06 | Specific live-arrival defect fixed | `parent-live` requires parent completion, and `lockNavigationArrival()` refuses to complete an unfinished map trip. The legacy five-meter child path still exists outside that authority. Parent arrival remains dependent on real position quality; sender/session validation is a separate unresolved F16 issue. |
| F07 | Reproduced | Acquisition initially publishes a forward command, and the primary instruction remains based on phone facing. `then` remains null. |
| F08 | Code/design gap remains | Original raw off-route residual is not carried in the live AR snapshot. [AR thresholds](../ar-nav/js/indoor-position.js) remain broad, and there is no complete confidence-qualified reroute interaction. Parent snapping and plausibility controls already exist and should be preserved. |
| F09 | Connector defect reproduced | Repeated floor sections and visual invalidation already have tests. Connector classification still selects the first matching maneuver for every transition; automatic qualified floor confirmation is not established. |
| F10 | Estimate confirmed; physical accuracy unmeasured | [Calibration](../ar-nav/js/xr-nav-scene.js) uses camera Y minus configured/default phone height. [Anchor provenance](../ar-nav/js/anchorEngine.js) explicitly sets `physicallyVerified:false`. Absolute scale is configured, but this is not a measured ground-plane or device-scale result. |
| F11 | Reproduced | End and Back share an event despite a separate route-ending parent method. |
| F12 | Readiness-label and recovery risks remain | [Recovery](../ar-nav/js/bootstrap.js) labels AR active immediately after requesting resume. Engine/pipeline retry paths are not a single bounded readiness state machine. Tracking invalidation already exists and should be retained. |
| F13 | Partly stale; trial-consumption problem remains | Selected routes no longer bypass venue presence by default. [Entry](../mappedin-pwa/src/services/map-app.ts) still marks the guest AR trial used after opening the iframe, before qualified guidance. Permission/friction success needs device/user validation. |
| F14 | Static layout risk; unverified visually | [CSS](../ar-nav/css/ar.css) places status and instruction cards at overlapping top-center positions. [HUD](../ar-nav/js/live-view-hud.js) can display status during pending alignment while guidance is visible. No browser layout, native-dialog or device test was performed in this follow-up. |
| F15 | Accessibility gaps and device validation remain | Primary turn/floor guidance lacks dedicated announcement semantics. Reduced motion covers some UI, while the [destination marker animation](../ar-nav/js/incremental-ar-path.js) remains unconditional. No VoiceOver/TalkBack, focus-trap or equivalent nonvisual-navigation pass is claimed. |
| F16 | Partly improved; control defect reproduced | Ordinary `parent-live` progress now checks route ID, version and increasing sequence. Control events still lack exact sender/session ownership; direct route delivery still ignores `applyRoute()`'s return value. |
| F17 | Conditional hosting problem remains | Same-origin `/ar/` is the current default. The parent receiver still accepts only the PWA origin; [incremental route-state transport](../mappedin-pwa/src/position/bridge.ts) has no corresponding cross-origin send, and [Netlify permissions](../netlify.toml) restrict camera/geolocation to self. Separate-origin operation is not qualified. |
| F18 | Partly improved; runtime versioning risk remains | Parent and child build IDs match this MVP integration and the local public mirror currently matches source. [XR8 and XRExtras URLs](../ar-nav/index.html) still float at `@1`; [service-worker policy](../mappedin-pwa/vite.config.ts) still permits immediate activation and stale-while-revalidate AR resources. No deployed mixed-version failure was reproduced. |
| F19 | Profiling targets remain; original sizes not remeasured | Source still requests drawing-buffer preservation, parks XR without stopping every surrounding loop, and keeps camera/tracking active when minimized. No current bundle build, frame-time, thermal, battery or memory measurements were made. The diagnosis's exact bundle figures belong to its original build. |
| F20 | Qualification gap remains | [Release validation documentation](ar-guidance-release-validation.md) records software checks and outstanding device work. No surveyed venue/device acceptance dataset was established here. |
| F21 | Routing gap confirmed in code | [Route generation](../mappedin-pwa/src/services/route-planner.ts) calls `getDirections(from, to)` without an accessibility preference. Payload navigation-mode labels do not implement that routing choice. Temporary closures/obstructions also need an explicit product/data workflow. |
| F22 | Partly applicable | Physical Walk's demo ETA is absent. The active [HUD](../ar-nav/js/live-view-hud.js) still formats 12-hour arrival time without AM/PM and uses fixed pace, while parent ETA can use route duration. The odd miles helper exists but is not proof of a currently visible defect. |
| F23 | Data/configuration review remains | Route serialization/storage/logging and optional browser-exposed IndoorAtlas secret support exist in source. No privileged-secret deployment or uploaded camera imagery was demonstrated. Environment credential values were not printed. |
| F24 | Documentation gap confirmed; mirror mismatch not found | [AR README](../ar-nav/README.md) still describes a Flutter-driven architecture. The alternate navigation screen has no production TypeScript importer, although its CSS is imported. All 56 compared source assets match `public/ar`; no generated-mirror drift was found. |

For F01, Web Bluetooth's scanning API is not equivalent to shipped GATT connectivity. The current [implementation matrix](https://github.com/whatwg/bluetooth/blob/main/implementation-status.md#scanning-api) still lists scanning behind experimental flags. For F10, [XR8's scale documentation](https://8thwall.org/docs/api/engine/xrcontroller/configure) describes absolute coordinates in meters after scale estimation; it does not certify physical accuracy on a particular phone.

The local environment copied from `pwa-demo` was checked without printing credentials. Effective development configuration enables `VITE_ALLOW_REMOTE_AR` and `VITE_ALLOW_REMOTE_POSTING`. Effective local production configuration disables both through `.env.production`, absent external overrides. The Physical Walk and venue-geolocation-simulation flags are present in both modes but have no implementing application consumers in this MVP. These local findings do not establish the environment on Netlify/Vercel. The copied files were left unchanged, as requested earlier in this conversation.

Verification completed for this follow-up:

- Targeted offline regression run: **37 files passed; 411 tests passed; one skipped**. This included AR, positioning, routing, MVP integration, navigation presence, location-permission synchronization, active navigation UI and arrival parity. Live backend `.e2e.test.ts` cases were explicitly excluded.
- `npm run check:ar`: **45 scripts and index references passed**.
- `npm exec -- tsc --noEmit`: **passed**.
- Source/public comparison: **56 files compared; zero missing; zero different**, excluding host metadata and `.DS_Store`.
- Controlled reproduction script: **passed its assertions describing the observed defects and the fixed F06 path**. It uses the repository's offline Three constructor doubles, real classic AR source, and the actual extracted parent receiver function. It does not emulate XR8 tracking or a handset browser.

The targeted command, run from `mappedin-pwa`, was:

```sh
npm exec -- vitest run src/ar src/position src/routing \
  src/services/mvp-navigation.integration.test.ts \
  src/services/navigation-presence.integration.test.ts \
  src/services/location-permission-sync.integration.test.ts \
  src/ui/ar-navigation-screen.test.ts \
  src/ui/arrival-parity.test.ts \
  src/ui/live-navigation-ui.test.ts \
  --exclude '**/*.e2e.test.ts'
```

Local reproduction artifacts are [the script](/private/tmp/fplaces-ar-readiness-20261113/reproduce.mjs) and [recorded results](/private/tmp/fplaces-ar-readiness-20261113/results.json). They are temporary investigation artifacts, not application regression tests or portable release assets. Re-run locally with:

```sh
node /private/tmp/fplaces-ar-readiness-20261113/reproduce.mjs
```

The recommended implementation order is:

1. Preserve original position/heading observation time, uncertainty, source, floor evidence and current navigation identity in one live snapshot. Enforce a common readiness rule for calibration, arrows and text; make automatic alignment satisfy the same evidence requirements as manual alignment. Remove silent route-bearing substitution for an absent absolute reference.
2. Start guidance acquisition with a neutral instruction and separate actual route maneuvers from phone coaching. Keep the current parent-only progress/arrival ownership and stale-progress rejection.
3. Give End its own action and validate the exact iframe plus current route/session for every control. Match connectors to their route segment, and consume guest trial access at an agreed useful activation milestone.
4. Choose and qualify the actual venue localization/floor/registration method, pin a coherent runtime release, and run the supplied assessment's handset and surveyed-walk scenarios. Confidence thresholds must come from that positioning method and venue geometry; changing copy or adding a fixed delay cannot establish corridor accuracy.

No browser camera session, physical walk, screen-reader session, production deployment audit or performance qualification was performed. The existing tests are useful preservation checks, but their success does not contradict the reproduced gaps because those missing contracts are outside their current assertions.

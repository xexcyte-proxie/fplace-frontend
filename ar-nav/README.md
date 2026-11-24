# Fplaces AR Navigation

Camera view for the fplaces PWA. The 2D map plans the route and owns navigation; this page **only displays** what the 2D layer sends: the route, finished turn-by-turn guidance and committed progress. AR has no GPS, routing, step logic or arrival decision of its own.

## Architecture

```
mappedin-pwa (2D)                                   ar-nav (this page, in an iframe)
  route + committed progress                          
  deriveGuidance()  ── MessagePort, protocol v1 ──▶   ar-channel.js ─▶ navigation-store.js ─▶ HUD, arrows, minimap
                       route | guidance | progress | reset
```

- **2D owns progress**: current step, wording, distances and arrival come from `mappedin-pwa/src/routing/navigation-guidance.ts`.
- **AR owns pose**: where arrows sit relative to the camera (8th Wall world tracking), plus the phone-pointing hint ("Point your phone left toward the path").
- The contract (handshake, envelope, ordering, versioning) is documented in `mappedin-pwa/src/position/ar-channel.ts`; `js/ar-channel.js` is the AR end.

## 8th Wall engine (self-hosted, pinned)

The hosted 8th Wall platform closed on **28 Feb 2026**; world tracking (SLAM) ships only in the closed [Distributed Engine Binary](https://8thwall.org/docs/engine/license). We pin `@8thwall/engine-binary@1.0.0` and `@8thwall/xrextras@1.0.0` in `mappedin-pwa`; the build copies them unmodified to `/ar/vendor/` after checking every file against `vendor.json`. `js/engine-loader.js` is the only place that knows the engine's URLs and integrity hashes. To upgrade: bump the npm pins, run `node mappedin-pwa/scripts/ar-vendor.mjs manifest`, then update the versions and hashes in `engine-loader.js` (a test checks they agree).

## Running

The PWA dev server serves this page at `/ar/` (with the vendored engine):

```bash
cd mappedin-pwa && npm run dev   # https://<your-LAN-IP>:5173
```

Plan a route on the map, then open AR. Use **HTTPS** on a phone; the camera, motion sensors and world tracking require it.

Standalone deploy of this folder plus the vendored engine: `./deploy-ar`.

## Modes (`config.js` → `xrMode`)

| Mode       | Behavior |
|-----------|----------|
| `auto`    | Self-hosted `@8thwall/engine-binary` (default) |
| `binary`  | Same as `auto` |
| `fallback`| Camera HUD only, no world tracking |

## Debug logging

AR logs and once-per-second metrics (fps, tracking, anchor, arrow movement) are forwarded to the PWA's **LOG** overlay as `ar.log` / `ar.metrics` (`js/ar-telemetry.js`). On-page panel: `?arDebug=1&arPanel=1`. Skip XR: `?xrMode=fallback`.

**Remote console on iPhone:** Mac Safari → Develop → [iPhone] → AR frame. Filter for `fplaces AR`.

## Key files

| File | Role |
|------|------|
| `config.js` | XR mode and tuning |
| `js/engine-loader.js` | Pinned engine URLs + integrity |
| `js/ar-channel.js` | AR end of the 2D → AR channel |
| `js/navigation-store.js` | Holds 2D route, guidance and progress |
| `js/live-guidance.js` | Instruction card text (display only) |
| `js/route-bridge.js` | Route normalization + parent lifecycle messages |
| `js/xr-nav-scene.js` | 8th Wall + Three.js scene, alignment |
| `js/ar-telemetry.js` | Logs/metrics to the PWA LOG overlay |
| `js/bootstrap.js` | Engine load + startup |

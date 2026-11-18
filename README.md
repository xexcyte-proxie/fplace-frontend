# Fplaces - Indoor Navigation PWA

Indoor wayfinding for mapped venues, built with [Mappedin JS v6](https://developer.mappedin.com/web-sdk/getting-started) (Vite + TypeScript + PWA).

## Quick start

Create the local environment file once (keep any existing `.env`):

```bash
cp -n mappedin-pwa/.env.example mappedin-pwa/.env
```

```bash
chmod +x run-mappedin-pwa   # once
./run-mappedin-pwa
```

Or:

```bash
cd mappedin-pwa
npm install
npm run dev
```

Open the URL Vite prints (HTTPS by default; LAN URLs are printed for phone testing).

## Production build

```bash
cd mappedin-pwa
npm run build
npm run preview
```

Deploy the `mappedin-pwa/dist/` folder to any static host with **HTTPS** (required for PWA install and AR camera).

## Configuration

Copy `mappedin-pwa/.env.example` → `mappedin-pwa/.env`:

| Variable | Purpose |
|----------|---------|
| `VITE_API_URL` | Required backend origin, without `/api`; the example includes the current backend |
| `VITE_API_PROXY` | Set to `1` to proxy browser API requests through Vite during development |
| `VITE_WS_URL` | WebSocket backend origin |
| `VITE_MAPPEDIN_MAP_ID` | Default venue map ID (tokens come from the backend) |
| `VITE_AR_URL` | Hosted AR page (see below) |

Development does not load `.env.production`. If startup reports that `VITE_API_URL`
is missing, create the local `.env` above and restart `npm run dev`.

Mappedin API key/secret are **not** shipped in the client. Guests get `mappedin.token` from `POST /api/users/guest/`; signed-in users use `GET /api/maps/token/`. Default map id is Mappedin **Demo Mall**.

## AR guidance

The map app hands off routes to the **`ar-nav/`** module (8th Wall / compass fallback).

Deploy AR to Netlify:

```bash
./deploy-ar
```

Default AR URL: `https://fplaces-test.netlify.app/` (override with `VITE_AR_URL`).

## Repository layout

```
mappedin-pwa/   Main PWA (map, search, routing, labels)
ar-nav/         AR walker module (deploy separately)
docs/PRD.md     Product requirements
deploy-ar       Deploy ar-nav to Netlify
run-mappedin-pwa  Dev server launcher
```

## Docs

- [mappedin-pwa/README.md](mappedin-pwa/README.md) - implementation details
- [docs/PRD.md](docs/PRD.md) - product spec

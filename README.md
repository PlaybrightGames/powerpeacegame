# Power & Peace — companion web app

A geopolitical simulation game. 26 nations, 15 resources, and a live clock that
advances in fixed intervals; 10–100 players.

The physical board holds **spatial truth** — where every piece stands. This app
holds **numerical truth** — what each piece produces, carries, owes and is worth —
and renders the board in 3D so that both agree.

## What is here

- `src/` — the React app: the 3D board (`src/board/`), the economy, military,
  world and admin dashboards (`src/dashboard/`, `src/adminPanel/`), and the pure
  game rules — movement, cost, intervals, terrain, placement — under `src/lib/`,
  where they can be tested without a browser.
- `public/packs/base/` — the art pack: planets, pieces and their baked terrain
  data. Art is linked to game entities by **name**, through `manifest.json`, so a
  new piece needs no code change.
- `tools/` — the build-time art pipeline: bake a planet's heightfield from a mesh,
  optimise it, and measure what a piece exports with.

## Running it

Requires Node 20+ and a Supabase project.

```sh
npm install
cp .env.example .env.local   # then fill in your project's URL and anon key
npm run dev
```

| | |
|---|---|
| `npm run dev` | dev server |
| `npm test` | the test suite |
| `npm run lint` | lint |
| `npm run build` | production build into `dist/` |

Useful routes: `/#/board` (the 3D board), `/#/piece-demo` (every piece at board
scale, with its provenance), `/#/asset-demo` (the planet lineup).

## Not in this repository

Database schema, migrations and snapshots are versioned separately, as is the raw
art the shipped pack is baked from (a few GB of export files). Neither is needed to
build or play.

## Licence

Copyright © 2026 Playbright Games. All rights reserved. See `LICENSE`.

# Vettly: notes for Claude

Read `PREPARE.md` first: it has the status, pending tasks, deploy notes and launch checklist (in Indonesian).
Reply to the user in the language they write in.

## What this is
Free terminal for every token launched on Pons (launchpad on Robinhood Chain, chain id 4663).
Each token gets a 0–100 score built only from on-chain facts, with every point's reason shown.
Users can trade ETH-paired tokens from their own wallet (non-custodial, no Vettly fee).

## Commands
- Run: `cd server && npm install && BACKFILL_HOURS=24 PORT=8820 node src/server.mjs` (Node 24+, uses built-in `node:sqlite`).
- Rebuild browser bundles after editing `web-src/*.mjs`: `cd web-src && npm install && npm run build`
  (writes `web/trade.js` and `web/hero3d.js`; never edit those two files by hand).
- `web/` is served as-is; no other build step.
- Re-render the hero plate (only if the 3D scene changes): `cd design/blender && blender -b -P hero.py -- --export --plate --pct 150 --samples 96 --save`
  (the script builds the scene from scratch).
  It writes the plate and `scene.json`; then make `plate.webp`/`plate-1600.webp` with cwebp and `plate-1600.jpg` with ffmpeg.
  the Three.js camera in `web-src/hero3d.mjs` must stay matched to it.

## Layout
- `server/src/indexer.mjs`: reads chain logs (Pons v3 instant + v2 curve launches, graduations, Uniswap v4 swaps,
  curve trades, transfers), prices non-ETH pairs via Uniswap v3 quotes to USDG/WETH.
- `server/src/metrics.mjs`: per-token stats and the score ledger (start 50, each rule adds/removes points with a reason).
- `server/src/server.mjs`: JSON API, SSE `/api/stream`, static files, rate limit.
- `server/src/db.mjs`: SQLite schema. Data lives in `server/data/` (gitignored).
- `web/`: `index.html` + `landing.css` (landing), `app.html` + `app.js` + `app.css` (terminal), `docs.html`,
  `site.css` (shared color variables for every page).

## Chain facts
- RPC: https://rpc.mainnet.chain.robinhood.com. `eth_getLogs` is capped at 10k logs per call (indexer uses an adaptive block step).
  It is not an archive node: state older than ~10 minutes is unavailable.
- Explorer: https://robinhoodchain.blockscout.com (behind Cloudflare; curl may be blocked).
- Uniswap v4 PoolManager 0x8366a39CC670B4001A1121B8F6A443A643e40951. WETH 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73.
  USDG 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 (6 decimals).

## Rules (do not break)
- Never invent numbers. Every figure on the site or in posts comes from the chain; label simulations as simulations.
- Never claim "audited" (it is not audited), partnerships, endorsements or affiliation (Robinhood, Pons, Anthropic, etc.),
  and never promise price gains.
- Never commit secrets (.env, keys, seed phrases, API keys). `.env` is gitignored; keep it that way.
- Never ask for, type or store a private key. The project owner signs mainnet transactions (token launch, trades) themselves.
- Do not hide dev wallets from explorers or trackers.
- Do not copy text, logos or code from other sites 1:1.
- Keep the visual identity: warm white background, navy ink, lavender accent (variables in `web/site.css`);
  logo is a single-color navy coin (`design/logo/`).
- Test both desktop (1440 px) and phone (390 px) widths after UI changes, and check the browser console for errors.
- Non-ETH pair trades stay blocked in the UI ("trade it on Pons"); only ETH pairs trade from Vettly.

# Vettly

On-chain scores for every Pons launch on Robinhood Chain (chain 4663), with the reasons shown line by line.
Free terminal (board, token report, wallet lookup, alerts) and 0% fee trading from the user's own wallet.

## Run

```bash
cd server && npm install
BACKFILL_HOURS=72 PORT=8820 node src/server.mjs      # http://127.0.0.1:8820
cd ../web-src && npm install && npm run build         # rebuilds web/trade.js (viem bundle)
```

Env: `RPC_URL` (default Robinhood public RPC), `DB_FILE`, `BACKFILL_HOURS` (first start only), `VET_TOKEN` (CA after launch).

## Layout

- `server/src/indexer.mjs`: own indexer. Pons v3 instant launches + v2 curve launches, graduations, Uniswap v4 swaps in Pons pools
  (filtered by pool id), curve buys/sells, token transfers (holders). Adaptive block step for the RPC's 10k-log limit.
- `server/src/metrics.mjs`: per-token stats and the score ledger (start 50, each rule adds/removes points with a reason).
- `server/src/server.mjs`: JSON API (`/api/board`, `/api/token/:ca`, `/api/wallet/:addr`, `/api/alerts`, `/api/stats`, `/api/stream` SSE,
  `/api/img/:ca` cached token images) and static pages.
- `web/`: landing (`index.html`), terminal (`app.html` + `app.js`), docs. `web-src/trade.mjs`: wallet + Universal Router / curve trades.

## Status

- Cross-checked on live tokens against another Pons terminal: trades and market cap match within a few %, holder counts match.
- Trading tested on an anvil fork of mainnet: buy + sell-all on a v3 pool and a v2 curve both succeed.
- Not audited.
- Non-ETH pairs (USDG, stock tokens) are priced through Uniswap v3 quotes; trading them is left to Pons.
- $VET is not launched yet; its CA is set via `VET_TOKEN` after launch.

Handover notes, deploy and launch checklist: see [PREPARE.md](PREPARE.md).

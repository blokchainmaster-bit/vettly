// Follows every Pons launch on Robinhood Chain: launches (v2 curve and v3 instant), graduations, every trade
// (Uniswap v4 swaps and curve buys/sells) and every token transfer (holders). All state lives in SQLite.
import { createPublicClient, http, getAddress, parseAbi } from "viem";
import { A, EV, ABI, poolOf, INFRA } from "./pons.mjs";
import { kv } from "./db.mjs";

const ZERO = "0x0000000000000000000000000000000000000000";
const lc = (a) => a.toLowerCase();
const isEthPair = (p) => lc(p) === ZERO || lc(p) === lc(A.weth);
const ERC20 = parseAbi(["function decimals() view returns (uint8)"]);

export function createIndexer(db, { rpcUrl, backfillHours = 24, step = 8000n, log = console.log }) {
  const client = createPublicClient({ transport: http(rpcUrl, { batch: { batchSize: 50 }, retryCount: 4, timeout: 30_000 }) });
  const pools = new Map(); // poolId -> token row
  const curves = new Map(); // curve -> token row
  const tokens = new Map(); // addr(lc) -> token row
  for (const t of db.prepare("SELECT * FROM tokens").all()) remember(t);

  function remember(t) {
    tokens.set(t.addr, t);
    if (t.pool_id) pools.set(t.pool_id, t);
    if (t.curve && !t.graduated) curves.set(lc(t.curve), t);
  }

  // Tokens paired with something other than ETH (USDG, stock tokens, cbBTC...) are priced in ETH through
  // Uniswap v3 quotes of the pair token: the best USDG quote (deepest pool) converted with ETH/USD,
  // else the best WETH quote. Refreshed every minute; pairs with no pool stay unpriced.
  const pairEth = new Map(); // pair(lc) -> { dec, eth: ETH per 1 whole pair token }
  const conv = (pair) => (isEthPair(pair) ? { dec: 18, eth: 1 } : pairEth.get(lc(pair)) ?? null);
  async function bestQuote(tokenIn, tokenOut, amountIn) {
    let best = 0n;
    for (const fee of [500, 3000, 10000]) {
      try {
        const { result } = await client.simulateContract({ address: A.v3QuoterV2, abi: ABI.quoterV2, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }] });
        if (result[0] > best) best = result[0];
      } catch {}
    }
    return best;
  }
  async function refreshPairs() {
    const pairs = db.prepare("SELECT DISTINCT pair FROM tokens WHERE pair IS NOT NULL").all().map((r) => r.pair).filter((p) => p && !isEthPair(p));
    for (const pair of pairs) {
      try {
        let dec = pairEth.get(pair)?.dec;
        if (dec == null) dec = Number(await client.readContract({ address: getAddress(pair), abi: ERC20, functionName: "decimals" }));
        let eth = 0;
        if (pair === lc(A.usdg)) eth = ethUsd > 0 ? 1 / ethUsd : 0;
        else {
          const unit = 10n ** BigInt(dec), probe = unit / 100n || 1n; // quote 1% of a unit so thin pools don't skew it
          const toUsd = ethUsd > 0 ? await bestQuote(getAddress(pair), A.usdg, probe) : 0n;
          if (toUsd > 0n) eth = (Number(toUsd) / 1e6) * Number(unit / probe) / ethUsd;
          else { const toEth = await bestQuote(getAddress(pair), A.weth, probe); if (toEth > 0n) eth = (Number(toEth) / 1e18) * Number(unit / probe); }
        }
        if (eth > 0) pairEth.set(pair, { dec, eth }); else if (!pairEth.has(pair)) pairEth.set(pair, { dec, eth: 0 });
      } catch {}
    }
  }

  async function blockTimes(from, to) {
    const [a, b] = await Promise.all([client.getBlock({ blockNumber: from }), client.getBlock({ blockNumber: to })]);
    const span = Number(to - from) || 1;
    const rate = Number(b.timestamp - a.timestamp) / span;
    return (n) => Math.round(Number(a.timestamp) + Number(BigInt(n) - from) * rate);
  }

  // name/symbol reads sometimes fail on the public RPC (rate limits) and were stored blank; retry them a few at a time
  async function fillMeta() {
    const rows = db.prepare("SELECT addr FROM tokens WHERE symbol IS NULL OR symbol = '' ORDER BY created_ts DESC LIMIT 12").all();
    let fixed = 0;
    for (const { addr } of rows) {
      const [name, symbol, info] = await Promise.all([
        client.readContract({ address: addr, abi: ABI.token, functionName: "name" }).catch(() => ""),
        client.readContract({ address: addr, abi: ABI.token, functionName: "symbol" }).catch(() => ""),
        client.readContract({ address: addr, abi: ABI.token, functionName: "getTokenInfo" }).catch(() => null),
      ]);
      if (!String(symbol).trim()) continue;
      const s = info?.[3] ?? {};
      db.prepare(`UPDATE tokens SET symbol=?, name=?, image=CASE WHEN image='' THEN ? ELSE image END, description=CASE WHEN description='' THEN ? ELSE description END,
        twitter=CASE WHEN twitter='' THEN ? ELSE twitter END, telegram=CASE WHEN telegram='' THEN ? ELSE telegram END, website=CASE WHEN website='' THEN ? ELSE website END WHERE addr=?`)
        .run(String(symbol).slice(0, 24), String(name).slice(0, 64), info?.[1]?.slice(0, 300) ?? "", info?.[2]?.slice(0, 1200) ?? "",
          s.twitter?.slice(0, 200) ?? "", s.telegram?.slice(0, 200) ?? "", s.website?.slice(0, 200) ?? "", addr);
      remember(db.prepare("SELECT * FROM tokens WHERE addr=?").get(addr));
      fixed++;
    }
    if (fixed) log(`metadata filled for ${fixed} token(s)`);
  }

  async function addToken(version, l, tsOf) {
    const token = lc(l.args.token);
    if (tokens.has(token)) return;
    try {
      const factory = version === 3 ? A.v3Factory : A.v2Factory;
      const L = await client.readContract({ address: factory, abi: version === 3 ? ABI.v3Factory : ABI.v2Factory, functionName: "getLaunchedToken", args: [l.args.token] })
        .catch(() => client.readContract({ address: factory, abi: ABI.v3Factory, functionName: "getLaunchedToken", args: [l.args.token] }));
      const [name, symbol, info] = await Promise.all([
        client.readContract({ address: l.args.token, abi: ABI.token, functionName: "name" }).catch(() => ""),
        client.readContract({ address: l.args.token, abi: ABI.token, functionName: "symbol" }).catch(() => ""),
        client.readContract({ address: l.args.token, abi: ABI.token, functionName: "getTokenInfo" }).catch(() => null),
      ]);
      const s = info?.[3] ?? {};
      let pool = null;
      if (version === 3) pool = poolOf(l.args.token, L.pairToken, L.poolFee, L.tickSpacing, A.v3Hook);
      const row = {
        addr: token, version, symbol: String(symbol).slice(0, 24), name: String(name).slice(0, 64), image: info?.[1]?.slice(0, 300) ?? "",
        description: info?.[2]?.slice(0, 1200) ?? "", twitter: s.twitter?.slice(0, 200) ?? "", telegram: s.telegram?.slice(0, 200) ?? "",
        website: s.website?.slice(0, 200) ?? "", deployer: lc(L.deployer), fee_recipient: lc(L.creatorFeeRecipient), pair: lc(L.pairToken),
        pool_id: pool?.poolId ?? null, token_is0: pool ? (pool.tokenIs0 ? 1 : 0) : null, curve: version === 2 ? lc(L.curve) : null,
        threshold: version === 2 ? Number(L.graduationThreshold) / 1e18 : null, created_block: Number(l.blockNumber), created_ts: tsOf(l.blockNumber),
        creator_tax_bps: Number(L.creatorTaxBps), buyback: L.buybackEnabled ? 1 : 0, graduated: version === 3 ? 1 : 0, pool_key: pool ? JSON.stringify(pool.key, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : null,
      };
      db.prepare(`INSERT OR IGNORE INTO tokens(addr,version,symbol,name,image,description,twitter,telegram,website,deployer,fee_recipient,pair,pool_id,token_is0,curve,threshold,created_block,created_ts,creator_tax_bps,buyback,graduated,pool_key)
        VALUES(:addr,:version,:symbol,:name,:image,:description,:twitter,:telegram,:website,:deployer,:fee_recipient,:pair,:pool_id,:token_is0,:curve,:threshold,:created_block,:created_ts,:creator_tax_bps,:buyback,:graduated,:pool_key)`).run(row);
      remember(db.prepare("SELECT * FROM tokens WHERE addr=?").get(token));
    } catch (e) {
      log(`token ${token}: ${e.shortMessage ?? e.message}`);
    }
  }

  async function graduate(l, tsOf) {
    const t = tokens.get(lc(l.args.token));
    if (!t) return;
    const L = await client.readContract({ address: A.v2Factory, abi: ABI.v2Factory, functionName: "getLaunchedToken", args: [l.args.token] });
    const pool = poolOf(l.args.token, L.pairToken, L.poolFee, L.tickSpacing, A.v2Hook);
    const poolId = pool.poolId.toLowerCase() === lc(l.args.poolId) ? pool.poolId : l.args.poolId;
    db.prepare("UPDATE tokens SET graduated=1, grad_ts=?, pool_id=?, token_is0=?, pool_key=? WHERE addr=?")
      .run(tsOf(l.blockNumber), poolId, pool.tokenIs0 ? 1 : 0, JSON.stringify(pool.key), t.addr);
    curves.delete(t.curve);
    remember(db.prepare("SELECT * FROM tokens WHERE addr=?").get(t.addr));
    alert(t, tsOf(l.blockNumber), "graduated", `${t.symbol} graduated to a Uniswap pool`, l.transactionHash, null);
  }

  function alert(t, ts, kind, text, tx, eth) {
    db.prepare("INSERT INTO alerts(ts,token,kind,text,tx,eth) VALUES(?,?,?,?,?,?)").run(ts, t.addr, kind, text, tx, eth);
  }

  async function chunkedLogs(addresses, event, fromBlock, toBlock) {
    const out = [];
    for (let i = 0; i < addresses.length; i += 400) {
      out.push(...(await client.getLogs({ address: addresses.slice(i, i + 400), event, fromBlock, toBlock })));
    }
    return out;
  }

  // only swaps in Pons pools: the PoolManager also serves every other Uniswap v4 pool on the chain
  async function poolSwaps(ids, fromBlock, toBlock) {
    const out = [];
    for (let i = 0; i < ids.length; i += 100) out.push(...(await client.getLogs({ address: A.poolManager, event: EV.swap, args: { id: ids.slice(i, i + 100) }, fromBlock, toBlock })));
    return out;
  }

  const insTrade = db.prepare("INSERT OR IGNORE INTO trades(token,block,ts,tx,li,trader,side,eth,amount,price_eth) VALUES(?,?,?,?,?,?,?,?,?,?)");
  function trade(t, l, ts, trader, side, eth, amount, poolPrice = null) {
    if (!(eth > 0) || !(amount > 0)) return;
    const price = poolPrice && poolPrice > 0 ? poolPrice : eth / amount;
    const r = insTrade.run(t.addr, Number(l.blockNumber), ts, l.transactionHash, l.logIndex, trader, side, eth, amount, price);
    if (!r.changes) return;
    const mcap = price * t.supply;
    db.prepare("UPDATE tokens SET price_eth=?, last_trade_ts=?, peak_mcap_eth=MAX(peak_mcap_eth, ?), raised_eth=raised_eth+? WHERE addr=?")
      .run(price, ts, mcap, side === "buy" ? eth : -eth, t.addr);
    t.price_eth = price;
    if (side === "sell" && trader === t.deployer) {
      const held = db.prepare("SELECT bal FROM balances WHERE token=? AND holder=?").get(t.addr, trader)?.bal ?? 0;
      const pct = Math.round((amount / (amount + held)) * 100);
      alert(t, ts, "dev_sell", `Dev sold ${fmtEth(eth)} ETH of ${t.symbol} (${pct}% of their bag)`, l.transactionHash, eth);
    } else if (side === "buy" && eth >= 1) {
      alert(t, ts, "whale_buy", `${fmtEth(eth)} ETH buy on ${t.symbol}`, l.transactionHash, eth);
    }
  }
  const fmtEth = (x) => (x >= 1 ? x.toFixed(2) : x.toFixed(3));

  async function processRange(from, to) {
    const tsOf = await blockTimes(from, to);
    const [v3l, v2l, grads] = await Promise.all([
      client.getLogs({ address: A.v3Factory, event: EV.v3Launch, fromBlock: from, toBlock: to }),
      client.getLogs({ address: A.v2Factory, event: EV.v2Launch, fromBlock: from, toBlock: to }),
      client.getLogs({ address: A.v2Factory, event: EV.v2Graduated, fromBlock: from, toBlock: to }),
    ]);
    for (let i = 0; i < v3l.length; i += 10) await Promise.all(v3l.slice(i, i + 10).map((l) => addToken(3, l, tsOf)));
    for (let i = 0; i < v2l.length; i += 10) await Promise.all(v2l.slice(i, i + 10).map((l) => addToken(2, l, tsOf)));

    for (const g of grads) await graduate(g, tsOf).catch((e) => log("graduate: " + e.message));

    // only tokens younger than the backfill window are followed (older ones are kept but no longer updated)
    const horizon = tsOf(to) - Math.max(backfillHours, 72) * 3600;
    const live = [...tokens.values()].filter((t) => t.created_ts >= horizon);
    const liveAddrs = live.map((t) => getAddress(t.addr));
    const liveCurves = [...curves.keys()].filter((c) => live.includes(curves.get(c))).map((c) => getAddress(c));
    const [transfers, swaps, cbuys, csells] = await Promise.all([
      liveAddrs.length ? chunkedLogs(liveAddrs, EV.transfer, from, to) : [],
      poolSwaps(live.filter((t) => t.pool_id).map((t) => t.pool_id), from, to),
      liveCurves.length ? chunkedLogs(liveCurves, EV.curveBuy, from, to) : [],
      liveCurves.length ? chunkedLogs(liveCurves, EV.curveSell, from, to) : [],
    ]);

    const byTx = new Map();
    for (const l of transfers) {
      const k = l.transactionHash + lc(l.address);
      if (!byTx.has(k)) byTx.set(k, []);
      byTx.get(k).push({ from: lc(l.args.from), to: lc(l.args.to) });
    }
    const traderOf = new Map();
    const unknown = new Set();
    for (const l of swaps) {
      const t = pools.get(l.args.id) ?? pools.get(lc(l.args.id));
      if (!t || !(conv(t.pair)?.eth > 0)) continue;
      const tokIs0 = t.token_is0 === 1;
      const buy = Number(tokIs0 ? l.args.amount1 : l.args.amount0) < 0;
      const moves = byTx.get(l.transactionHash + t.addr) ?? [];
      const who = buy ? [...moves].reverse().find((m) => !INFRA.has(m.to))?.to : moves.find((m) => !INFRA.has(m.from))?.from;
      if (who) traderOf.set(l.transactionHash + l.logIndex, who); else unknown.add(l.transactionHash);
    }
    const senders = new Map();
    const hashes = [...unknown];
    for (let i = 0; i < hashes.length; i += 50) {
      const txs = await Promise.all(hashes.slice(i, i + 50).map((h) => client.getTransaction({ hash: h }).catch(() => null)));
      txs.forEach((tx, j) => tx && senders.set(hashes[i + j], lc(tx.from)));
    }

    // holders
    db.exec("BEGIN");
    try {
      const up = db.prepare("INSERT INTO balances(token,holder,bal,first_ts) VALUES(?,?,?,?) ON CONFLICT(token,holder) DO UPDATE SET bal=bal+excluded.bal");
      for (const l of transfers) {
        const token = lc(l.address), v = Number(l.args.value) / 1e18;
        const f = lc(l.args.from), to_ = lc(l.args.to);
        const curve = tokens.get(token)?.curve;
        if (!INFRA.has(f) && f !== curve) up.run(token, f, -v, null);
        if (!INFRA.has(to_) && to_ !== curve) up.run(token, to_, v, tsOf(l.blockNumber));
      }
      // trades on Uniswap v4 pools
      for (const l of swaps) {
        const t = pools.get(l.args.id) ?? pools.get(lc(l.args.id));
        const q = t && conv(t.pair);
        if (!q || !(q.eth > 0)) continue;
        const tokIs0 = t.token_is0 === 1;
        const dEth = (Number(tokIs0 ? l.args.amount1 : l.args.amount0) / 10 ** q.dec) * q.eth;
        const dTok = Number(tokIs0 ? l.args.amount0 : l.args.amount1) / 1e18;
        const side = dEth < 0 ? "buy" : "sell"; // deltas are the swapper's: negative = paid into the pool
        const trader = traderOf.get(l.transactionHash + l.logIndex) ?? senders.get(l.transactionHash);
        if (!trader) continue;
        const p = (Number(l.args.sqrtPriceX96) / 2 ** 96) ** 2; // currency1 per currency0
        trade(t, l, tsOf(l.blockNumber), trader, side, Math.abs(dEth), Math.abs(dTok), (tokIs0 ? p : 1 / p) * 10 ** (18 - q.dec) * q.eth);
      }
      // trades on v2 bonding curves
      for (const l of cbuys) { const t = curves.get(lc(l.address)), q = t && conv(t.pair); if (q?.eth > 0) trade(t, l, tsOf(l.blockNumber), lc(l.args.recipient), "buy", (Number(l.args.quoteIn) / 10 ** q.dec) * q.eth, Number(l.args.tokensOut) / 1e18); }
      for (const l of csells) { const t = curves.get(lc(l.address)), q = t && conv(t.pair); if (q?.eth > 0) trade(t, l, tsOf(l.blockNumber), lc(l.args.seller), "sell", (Number(l.args.quoteOut) / 10 ** q.dec) * q.eth, Number(l.args.tokensIn) / 1e18); }
      db.prepare("DELETE FROM balances WHERE bal < 1").run();
      kv.set(db, "cursor", (to + 1n).toString());
      kv.set(db, "head_ts", tsOf(to));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { launches: v3l.length + v2l.length, swaps: swaps.length, transfers: transfers.length, live: live.length };
  }

  async function startBlock(head) {
    const saved = kv.get(db, "cursor");
    if (saved) return BigInt(saved);
    const [h, back] = await Promise.all([client.getBlock({ blockNumber: head }), client.getBlock({ blockNumber: head - 100_000n })]);
    const perSec = 100_000 / Number(h.timestamp - back.timestamp);
    return head - BigInt(Math.round(backfillHours * 3600 * perSec));
  }

  let ethUsd = Number(kv.get(db, "eth_usd", 0));
  async function refreshEthUsd() {
    try {
      let best = 0n;
      for (const fee of [500, 3000]) {
        try {
          const { result } = await client.simulateContract({ address: A.v3QuoterV2, abi: ABI.quoterV2, functionName: "quoteExactInputSingle", args: [{ tokenIn: A.weth, tokenOut: A.usdg, amountIn: 10n ** 17n, fee, sqrtPriceLimitX96: 0n }] });
          if (result[0] > best) best = result[0];
        } catch {}
      }
      if (best > 0n) { ethUsd = (Number(best) / 1e6) * 10; kv.set(db, "eth_usd", ethUsd); }
    } catch {}
    return ethUsd;
  }

  async function run() {
    await refreshEthUsd();
    await refreshPairs();
    setInterval(() => refreshEthUsd().then(refreshPairs), 60_000);
    setTimeout(fillMeta, 20_000); setInterval(fillMeta, 90_000);
    let from = await startBlock(await client.getBlockNumber());
    let span = step;
    log(`indexing from block ${from}`);
    for (;;) {
      try {
        const head = (await client.getBlockNumber()) - 2n; // a small margin against reorgs
        if (from > head) { await new Promise((r) => setTimeout(r, 1500)); continue; }
        const to = from + span - 1n > head ? head : from + span - 1n;
        const t0 = Date.now();
        const r = await processRange(from, to);
        if (process.env.DEBUG || head - to > step) log(`block ${to} (${Number(head - to)} behind) +${r.launches} launches, ${r.swaps} swaps, ${r.transfers} transfers/${r.live} live, ${Date.now() - t0} ms`);
        kv.set(db, "head_block", head.toString());
        from = to + 1n;
        if (span < step) span = span * 3n / 2n > step ? step : span * 3n / 2n;
      } catch (e) {
        const msg = (e.details ?? "") + (e.shortMessage ?? e.message);
        if (/exceeds limit|too many|too large|range/i.test(msg) && span > 50n) { span = span / 2n; continue; }
        log("indexer: " + (e.shortMessage ?? e.message) + (process.env.DEBUG ? " " + String(e.details ?? "").slice(0, 200) : ""));
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }

  return { run, client, ethUsd: () => ethUsd, pairPriced: (p) => (conv(p)?.eth ?? 0) > 0 };
}

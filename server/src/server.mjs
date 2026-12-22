import http from "node:http";
import { readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb, kv } from "./db.mjs";
import { createIndexer } from "./indexer.mjs";
import { tokenStats, devRecord, score } from "./metrics.mjs";
import { A } from "./pons.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WEB = path.join(ROOT, "web");
const PORT = Number(process.env.PORT || 8820);
const db = openDb(process.env.DB_FILE || path.join(ROOT, "server/data/vettly.sqlite"));
const indexer = createIndexer(db, {
  rpcUrl: process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com",
  backfillHours: Number(process.env.BACKFILL_HOURS || 24),
});

const nowTs = () => Number(kv.get(db, "head_ts", Math.floor(Date.now() / 1000)));
const isAddr = (s) => /^0x[0-9a-fA-F]{40}$/.test(s ?? "");

function card(t, now, full = false) {
  const s = tokenStats(db, t, now);
  const dev = devRecord(db, t);
  const sc = score(t, s, dev, now);
  const eth = indexer.ethUsd();
  const base = {
    addr: t.addr, symbol: t.symbol, name: t.name, image: t.image, version: t.version, graduated: !!t.graduated,
    ageS: now - t.created_ts, createdTs: t.created_ts, deployer: t.deployer, creatorTaxBps: t.creator_tax_bps, buyback: !!t.buyback,
    socials: { x: t.twitter || null, telegram: t.telegram || null, web: t.website || null },
    mcapUsd: s.mcapEth * eth, priceUsd: s.priceEth * eth, vol1hUsd: s.vol1h * eth, vol24hUsd: s.vol24h * eth, vol5mUsd: s.vol5m * eth,
    chg5m: s.chg5m, chg1h: s.chg1h, holders: s.holders, buyers: s.buyers, trades: s.trades, traders1h: s.traders1h,
    top10Pct: s.top10Pct, devPct: s.devPct, devSells: s.devSells, snipePct: s.snipePct, progress: s.progress,
    score: sc.score, band: sc.band, flags: sc.flags,
  };
  if (!full) return base;
  return {
    ...base, description: t.description, pair: t.pair, poolId: t.pool_id, poolKey: t.pool_key ? JSON.parse(t.pool_key) : null, curve: t.curve,
    priceEth: s.priceEth, mcapEth: s.mcapEth, peakMcapUsd: s.peakMcapEth * eth, chg24h: s.chg24h,
    devSoldUsd: s.devSoldEth * eth, devBoughtPct: s.devBoughtPct, snipers: s.snipers, bundleWallets: s.bundleWallets, bundlePct: s.bundlePct,
    why: sc.why, dev, ethUsd: eth,
  };
}

let boardCache = { at: 0, body: null };
function board() {
  if (Date.now() - boardCache.at < 3000) return boardCache.body;
  const now = nowTs();
  const pick = (sql, ...a) => db.prepare(sql).all(...a).map((t) => card(t, now));
  const fresh = db.prepare("SELECT * FROM tokens WHERE created_ts >= ? ORDER BY created_ts DESC LIMIT 60").all(now - 3600)
    .filter((t) => indexer.pairPriced(t.pair)).slice(0, 40).map((t) => card(t, now));
  const hotAddrs = db.prepare("SELECT token, SUM(eth) v FROM trades WHERE ts >= ? GROUP BY token ORDER BY v DESC LIMIT 40").all(now - 3600).map((r) => r.token);
  const hot = hotAddrs.map((a) => db.prepare("SELECT * FROM tokens WHERE addr=?").get(a)).filter(Boolean).map((t) => card(t, now)).filter((c) => c.ageS > 900);
  const holding = pick(`SELECT t.* FROM tokens t WHERE t.created_ts <= ? AND t.created_ts >= ? AND t.last_trade_ts >= ? AND t.price_eth > 0
      ORDER BY (SELECT COUNT(*) FROM balances b WHERE b.token=t.addr) DESC LIMIT 60`, now - 3 * 3600, now - 72 * 3600, now - 6 * 3600)
    .filter((c) => c.holders >= 25).sort((a, b) => b.score - a.score || b.holders - a.holders).slice(0, 30);
  const body = { now, ethUsd: indexer.ethUsd(), fresh, hot: hot.slice(0, 30), holding };
  boardCache = { at: Date.now(), body };
  return body;
}

function stats() {
  const now = nowTs();
  const eth = indexer.ethUsd();
  const t = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(eth),0) v, COUNT(DISTINCT trader) w FROM trades WHERE ts >= ?").get(now - 86400);
  const launches = db.prepare("SELECT COUNT(*) n FROM tokens WHERE created_ts >= ?").get(now - 86400).n;
  const grads = db.prepare("SELECT COUNT(*) n FROM tokens WHERE version=2 AND grad_ts >= ?").get(now - 86400).n;
  const devSells = db.prepare("SELECT COUNT(*) n FROM alerts WHERE kind='dev_sell' AND ts >= ?").get(now - 86400).n;
  const indexedSince = db.prepare("SELECT MIN(created_ts) m FROM tokens").get().m;
  return { now, ethUsd: eth, launches24h: launches, graduated24h: grads, volume24hUsd: t.v * eth, trades24h: t.n, traders24h: t.w, devSells24h: devSells,
    headBlock: Number(kv.get(db, "head_block", 0)), lagS: Math.max(0, Math.floor(Date.now() / 1000) - now), indexedSince };
}

function tokenDetail(addr) {
  const t = db.prepare("SELECT * FROM tokens WHERE addr=?").get(addr);
  if (!t) return null;
  const now = nowTs();
  const eth = indexer.ethUsd();
  const c = card(t, now, true);
  const trades = db.prepare("SELECT ts, tx, trader, side, eth, amount, price_eth FROM trades WHERE token=? ORDER BY ts DESC, li DESC LIMIT 80").all(addr)
    .map((r) => ({ ts: r.ts, tx: r.tx, trader: r.trader, side: r.side, usd: r.eth * eth, eth: r.eth, amount: r.amount, dev: r.trader === t.deployer }));
  const holders = db.prepare("SELECT holder, bal, first_ts FROM balances WHERE token=? ORDER BY bal DESC LIMIT 25").all(addr)
    .map((h) => ({ addr: h.holder, pct: (h.bal / t.supply) * 100, firstTs: h.first_ts, dev: h.holder === t.deployer }));
  // candles: 1-minute buckets for the first 2 hours, 5-minute afterwards
  const span = now - t.created_ts;
  const step = span > 6 * 3600 ? 900 : span > 2 * 3600 ? 300 : 60;
  const candles = db.prepare(`SELECT (ts / ?) * ? b, MIN(price_eth) lo, MAX(price_eth) hi, COUNT(*) n, SUM(eth) v,
      (SELECT price_eth FROM trades x WHERE x.token=? AND x.ts/?=t.ts/? ORDER BY ts, li LIMIT 1) o,
      (SELECT price_eth FROM trades x WHERE x.token=? AND x.ts/?=t.ts/? ORDER BY ts DESC, li DESC LIMIT 1) c
    FROM trades t WHERE token=? GROUP BY b ORDER BY b`).all(step, step, addr, step, step, addr, step, step, addr)
    .map((r) => ({ t: r.b, o: r.o * t.supply * eth, h: r.hi * t.supply * eth, l: r.lo * t.supply * eth, c: r.c * t.supply * eth, v: r.v * eth }));
  // A candle opens where the previous one closed (so the series is continuous), and minutes with no trades
  // are drawn as flat candles at the last price instead of being skipped.
  const filled = [];
  for (const c of candles) {
    const prev = filled[filled.length - 1];
    if (prev) {
      for (let b = prev.t + step; b < c.t && filled.length < 2000; b += step) filled.push({ t: b, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0 });
      const o = filled[filled.length - 1].c;
      c.o = o; c.h = Math.max(c.h, o); c.l = Math.min(c.l, o);
    }
    filled.push(c);
  }
  const lastB = Math.floor(now / step) * step;
  for (let p = filled[filled.length - 1]; p && p.t + step <= lastB && filled.length < 2000; p = filled[filled.length - 1]) filled.push({ t: p.t + step, o: p.c, h: p.c, l: p.c, c: p.c, v: 0 });
  // top traders by realised + unrealised result, in ETH
  const traders = db.prepare(`SELECT trader, SUM(CASE WHEN side='buy' THEN eth ELSE 0 END) spent, SUM(CASE WHEN side='sell' THEN eth ELSE 0 END) got,
      SUM(CASE WHEN side='buy' THEN amount ELSE -amount END) net FROM trades WHERE token=? GROUP BY trader`).all(addr)
    .map((r) => { const held = db.prepare("SELECT bal FROM balances WHERE token=? AND holder=?").get(addr, r.trader)?.bal ?? 0; const pnl = r.got + held * (t.price_eth ?? 0) - r.spent; return { addr: r.trader, spentUsd: r.spent * eth, pnlUsd: pnl * eth, holding: held > 0, dev: r.trader === t.deployer }; })
    .sort((a, b) => b.pnlUsd - a.pnlUsd).slice(0, 15);
  return { ...c, now, tradeList: trades, holderList: holders, candles: filled.slice(-300), candleStep: step, traders };
}

function wallet(addr) {
  const now = nowTs();
  const eth = indexer.ethUsd();
  const rows = db.prepare(`SELECT token, SUM(CASE WHEN side='buy' THEN eth ELSE 0 END) spent, SUM(CASE WHEN side='sell' THEN eth ELSE 0 END) got, COUNT(*) n, MIN(ts) first, MAX(ts) last
    FROM trades WHERE trader=? GROUP BY token ORDER BY last DESC LIMIT 100`).all(addr);
  const positions = rows.map((r) => {
    const t = db.prepare("SELECT addr, symbol, image, price_eth, supply FROM tokens WHERE addr=?").get(r.token);
    const held = db.prepare("SELECT bal FROM balances WHERE token=? AND holder=?").get(r.token, addr)?.bal ?? 0;
    const value = held * (t?.price_eth ?? 0);
    return { token: r.token, symbol: t?.symbol, image: t?.image, trades: r.n, spentUsd: r.spent * eth, soldUsd: r.got * eth, valueUsd: value * eth, pnlUsd: (r.got + value - r.spent) * eth, holding: held > 0, lastTs: r.last };
  });
  const launched = db.prepare("SELECT addr, symbol, created_ts, peak_mcap_eth FROM tokens WHERE deployer=? ORDER BY created_ts DESC LIMIT 30").all(addr)
    .map((t) => ({ token: t.addr, symbol: t.symbol, createdTs: t.created_ts, peakMcapUsd: t.peak_mcap_eth * eth }));
  const sum = positions.reduce((a, p) => ({ spent: a.spent + p.spentUsd, pnl: a.pnl + p.pnlUsd, wins: a.wins + (p.pnlUsd > 0 ? 1 : 0) }), { spent: 0, pnl: 0, wins: 0 });
  return { addr, now, positions, launched, spentUsd: sum.spent, pnlUsd: sum.pnl, winRate: positions.length ? sum.wins / positions.length : null };
}

function search(q) {
  q = q.trim().toLowerCase();
  if (isAddr(q)) {
    const t = db.prepare("SELECT addr, symbol, name, image FROM tokens WHERE addr=?").get(q);
    return t ? [{ kind: "token", ...t }] : [{ kind: "wallet", addr: q }];
  }
  if (q.length < 2) return [];
  return db.prepare("SELECT addr, symbol, name, image FROM tokens WHERE lower(symbol) LIKE ? OR lower(name) LIKE ? ORDER BY created_ts DESC LIMIT 12").all(q + "%", "%" + q + "%").map((t) => ({ kind: "token", ...t }));
}

function alerts(since) {
  return db.prepare("SELECT a.id, a.ts, a.kind, a.text, a.tx, a.token, t.symbol, t.image FROM alerts a JOIN tokens t ON t.addr=a.token WHERE a.id > ? ORDER BY a.id DESC LIMIT 50").all(since);
}

// ---- token images: fetched once through a gateway, cached on disk, served same-origin ----
const IMG_DIR = path.join(path.dirname(process.env.DB_FILE || path.join(ROOT, "server/data/x")), "img");
await mkdir(IMG_DIR, { recursive: true });
const imgPending = new Map();
function imgSource(u) {
  if (u.startsWith("ipfs://")) return "https://gateway.pinata.cloud/ipfs/" + u.slice(7).replace(/^ipfs\//, "");
  return /^https:\/\//.test(u) ? u : null;
}
async function tokenImage(addr) {
  const t = db.prepare("SELECT image FROM tokens WHERE addr=?").get(addr);
  const src = t?.image && imgSource(t.image);
  if (!src) return null;
  const key = createHash("sha1").update(src).digest("hex");
  const file = path.join(IMG_DIR, key);
  const cached = await readFile(file).catch(() => null);
  if (cached) return { body: cached.subarray(1 + cached[0]), type: cached.subarray(1, 1 + cached[0]).toString() };
  if (!imgPending.has(key)) imgPending.set(key, (async () => {
    const r = await fetch(src, { signal: AbortSignal.timeout(8000), redirect: "follow" });
    const type = (r.headers.get("content-type") || "").split(";")[0];
    if (!r.ok || !/^image\/(png|jpe?g|gif|webp|avif)$/.test(type)) return null;
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 3_000_000) return null;
    await writeFile(file, Buffer.concat([Buffer.from([type.length]), Buffer.from(type), body]));
    return { body, type };
  })().catch(() => null).finally(() => setTimeout(() => imgPending.delete(key), 60_000)));
  return imgPending.get(key);
}

// ---- http ----
const hits = new Map();
function limited(ip) {
  const now = Date.now(), w = hits.get(ip) ?? { t: now, n: 0 };
  if (now - w.t > 60_000) { w.t = now; w.n = 0; }
  w.n++; hits.set(ip, w);
  return w.n > 240;
}
setInterval(() => hits.clear(), 10 * 60_000);

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".mp4": "video/mp4", ".webm": "video/webm", ".jpg": "image/jpeg" };
const PAGES = { "/": "index.html", "/board": "app.html", "/t": "app.html", "/w": "app.html", "/alerts": "app.html", "/docs": "docs.html" };

const sseClients = new Set();
let lastAlert = db.prepare("SELECT COALESCE(MAX(id),0) m FROM alerts").get().m;
setInterval(() => {
  if (!sseClients.size) return;
  const fresh = alerts(lastAlert);
  if (fresh.length) lastAlert = fresh[0].id;
  const recent = fresh.filter((a) => a.ts >= nowTs() - 180); // no toasts for history being backfilled
  const payload = JSON.stringify({ stats: stats(), alerts: recent.reverse() });
  for (const res of sseClients) res.write(`data: ${payload}\n\n`);
}, 4000);

function send(res, code, body, extra = {}) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...extra });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const ip = req.headers["cf-connecting-ip"] || req.socket.remoteAddress;
  res.setHeader("x-content-type-options", "nosniff");
  try {
    if (p.startsWith("/api/")) {
      if (req.method !== "GET") return send(res, 405, { error: "GET only" });
      if (limited(ip)) return send(res, 429, { error: "slow down" });
      if (p === "/api/health") return send(res, 200, { ok: true, lagS: stats().lagS });
      if (p === "/api/stats") return send(res, 200, stats());
      if (p === "/api/board") return send(res, 200, board());
      if (p === "/api/search") return send(res, 200, search(url.searchParams.get("q") ?? ""));
      if (p === "/api/alerts") return send(res, 200, alerts(Number(url.searchParams.get("since") ?? 0)));
      if (p === "/api/config") return send(res, 200, { chainId: 4663, rpc: "https://rpc.mainnet.chain.robinhood.com", explorer: "https://robinhoodchain.blockscout.com", contracts: A, token: process.env.VET_TOKEN || null });
      let m;
      if ((m = p.match(/^\/api\/img\/(0x[0-9a-fA-F]{40})$/))) {
        const im = await tokenImage(m[1].toLowerCase());
        if (!im) { res.writeHead(404, { "cache-control": "public, max-age=600" }); return res.end(); }
        res.writeHead(200, { "content-type": im.type, "cache-control": "public, max-age=86400", "content-security-policy": "default-src 'none'" });
        return res.end(im.body);
      }
      if ((m = p.match(/^\/api\/token\/(0x[0-9a-fA-F]{40})$/))) { const d = tokenDetail(m[1].toLowerCase()); return d ? send(res, 200, d) : send(res, 404, { error: "not a Pons token we follow (yet)" }); }
      if ((m = p.match(/^\/api\/wallet\/(0x[0-9a-fA-F]{40})$/))) return send(res, 200, wallet(m[1].toLowerCase()));
      if (p === "/api/stream") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(`data: ${JSON.stringify({ stats: stats(), alerts: [] })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      return send(res, 404, { error: "not found" });
    }
    let file = PAGES[p] ?? (p.startsWith("/t/") || p.startsWith("/w/") ? "app.html" : p.slice(1));
    const full = path.join(WEB, path.normalize(file));
    if (!full.startsWith(WEB)) return send(res, 400, { error: "bad path" });
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    const ext = path.extname(full);
    if (ext === ".mp4" || ext === ".webm") {
      // video needs byte ranges (Safari refuses to play without them)
      const type = MIME[ext], size = st.size, m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
      if (m) {
        let start = m[1] === "" ? size - Number(m[2]) : Number(m[1]);
        let end = m[1] !== "" && m[2] !== "" ? Number(m[2]) : size - 1;
        if (!(start >= 0 && start <= end && end < size)) { res.writeHead(416, { "content-range": `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { "content-type": type, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "cache-control": "public, max-age=3600" });
        return createReadStream(full, { start, end }).pipe(res);
      }
      res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "public, max-age=3600" });
      return createReadStream(full).pipe(res);
    }
    res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": ext === ".html" ? "no-cache" : "public, max-age=300" });
    res.end(await readFile(full));
  } catch (e) {
    console.error(e);
    send(res, 500, { error: "server error" });
  }
});

server.listen(PORT, () => console.log(`vettly on http://127.0.0.1:${PORT}`));
indexer.run();

// Per-token numbers and the Vettly score. Every point the score loses or gains comes with a one-line reason,
// so a reader can see exactly why a token scores what it scores.

const SNIPE_WINDOW_S = 10;

export function tokenStats(db, t, now) {
  const supply = t.supply || 1e9;
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const vol = (s) => q("SELECT COALESCE(SUM(eth),0) v, COUNT(*) n, COALESCE(SUM(side='buy'),0) b, COUNT(DISTINCT trader) w FROM trades WHERE token=? AND ts>=?", t.addr, now - s);
  const v5 = vol(300), v1h = vol(3600), v24 = vol(86400);
  const priceAt = (s) => q("SELECT price_eth p FROM trades WHERE token=? AND ts<=? ORDER BY ts DESC, li DESC LIMIT 1", t.addr, now - s)?.p
    ?? q("SELECT price_eth p FROM trades WHERE token=? ORDER BY ts ASC, li ASC LIMIT 1", t.addr)?.p;
  const p = t.price_eth ?? 0;
  const chg = (s) => { const old = priceAt(s); return old && p ? ((p - old) / old) * 100 : null; };
  const holders = q("SELECT COUNT(*) n FROM balances WHERE token=? AND bal>=?", t.addr, supply * 1e-5).n; // dust under 0.001% is not a holder
  const top = db.prepare("SELECT holder, bal FROM balances WHERE token=? ORDER BY bal DESC LIMIT 11").all(t.addr).filter((h) => h.holder !== t.deployer);
  const top10 = (top.slice(0, 10).reduce((s, h) => s + h.bal, 0) / supply) * 100;
  const devBal = q("SELECT bal FROM balances WHERE token=? AND holder=?", t.addr, t.deployer)?.bal ?? 0;
  const devSold = q("SELECT COALESCE(SUM(eth),0) e, COUNT(*) n FROM trades WHERE token=? AND trader=? AND side='sell'", t.addr, t.deployer);
  const devBought = q("SELECT COALESCE(SUM(amount),0) a FROM trades WHERE token=? AND trader=? AND side='buy'", t.addr, t.deployer).a;
  // snipers: wallets other than the dev that bought in the first seconds; what they still hold
  const snipers = db.prepare("SELECT DISTINCT trader FROM trades WHERE token=? AND side='buy' AND ts<=? AND trader<>?").all(t.addr, t.created_ts + SNIPE_WINDOW_S, t.deployer).map((r) => r.trader);
  const snipeHeld = snipers.length ? db.prepare(`SELECT COALESCE(SUM(bal),0) s FROM balances WHERE token=? AND holder IN (${snipers.map(() => "?").join(",")})`).get(t.addr, ...snipers).s : 0;
  // bundle: separate wallets buying in the launch block itself
  const bundle = db.prepare("SELECT COUNT(DISTINCT trader) n, COALESCE(SUM(amount),0) a FROM trades WHERE token=? AND side='buy' AND block=? AND trader<>?").get(t.addr, t.created_block, t.deployer);
  const buyers = q("SELECT COUNT(DISTINCT trader) n FROM trades WHERE token=? AND side='buy'", t.addr).n;
  const trades = q("SELECT COUNT(*) n FROM trades WHERE token=?", t.addr).n;
  const clones = q("SELECT COUNT(*) n FROM tokens WHERE lower(symbol)=lower(?) AND addr<>? AND created_ts < ? AND created_ts > ?", t.symbol, t.addr, t.created_ts, t.created_ts - 7 * 86400).n;
  return {
    priceEth: p, mcapEth: p * supply, peakMcapEth: t.peak_mcap_eth,
    chg5m: chg(300), chg1h: chg(3600), chg24h: chg(86400),
    vol5m: v5.v, vol1h: v1h.v, vol24h: v24.v, trades1h: v1h.n, buys1h: v1h.b, traders1h: v1h.w,
    holders, buyers, trades, top10Pct: top10, devPct: (devBal / supply) * 100, devBoughtPct: (devBought / supply) * 100,
    devSoldEth: devSold.e, devSells: devSold.n, snipers: snipers.length, snipePct: (snipeHeld / supply) * 100,
    clones, bundleWallets: bundle.n, bundlePct: (bundle.a / supply) * 100,
    progress: t.version === 2 && !t.graduated && t.threshold ? Math.min(100, (Math.max(0, t.raised_eth) / t.threshold) * 100) : t.graduated ? 100 : null,
  };
}

export function devRecord(db, t) {
  const rows = db.prepare("SELECT addr, symbol, peak_mcap_eth, price_eth, supply, created_ts FROM tokens WHERE deployer=? AND addr<>? ORDER BY created_ts DESC LIMIT 25").all(t.deployer, t.addr);
  const past = rows.map((r) => {
    const sold = db.prepare("SELECT COUNT(*) n FROM trades WHERE token=? AND trader=? AND side='sell'").get(r.addr, t.deployer).n;
    const now = (r.price_eth ?? 0) * r.supply;
    const drop = r.peak_mcap_eth > 0 ? (1 - now / r.peak_mcap_eth) * 100 : 0;
    return { token: r.addr, symbol: r.symbol, createdTs: r.created_ts, peakMcapEth: r.peak_mcap_eth, mcapEth: now, devSold: sold > 0, downFromPeakPct: drop };
  });
  const dumped = past.filter((p) => p.devSold && p.downFromPeakPct > 70).length;
  return { launches: past.length, dumped, past };
}

export function score(t, s, dev, now) {
  const why = [];
  let v = 50;
  const add = (pts, text) => { v += pts; why.push({ pts, text }); };
  const age = now - t.created_ts;

  if (s.devSells > 0) add(-25, `Dev has sold (${s.devSoldEth.toFixed(3)} ETH)`);
  else if (age > 1800) add(+5, "Dev has not sold");
  if (s.devPct > 15) add(-10, `Dev holds ${s.devPct.toFixed(1)}% of supply`);
  if (s.top10Pct > 45) add(-15, `Top 10 wallets hold ${s.top10Pct.toFixed(0)}%`);
  else if (s.top10Pct > 28) add(-7, `Top 10 wallets hold ${s.top10Pct.toFixed(0)}%`);
  else if (s.holders >= 20) add(+5, `Spread out: top 10 hold ${s.top10Pct.toFixed(0)}%`);
  if (s.snipePct > 25) add(-15, `Snipers still hold ${s.snipePct.toFixed(0)}%`);
  else if (s.snipePct > 10) add(-6, `Snipers still hold ${s.snipePct.toFixed(0)}%`);
  if (s.bundlePct > 12) add(-12, `${s.bundleWallets} wallets bought in the launch block (${s.bundlePct.toFixed(0)}%)`);
  if ((t.creator_tax_bps ?? 0) >= 500) add(-5, `Creator tax ${(t.creator_tax_bps / 100).toFixed(1)}%`);
  const socials = [t.twitter, t.website, t.telegram].filter(Boolean).length;
  if (socials === 0) add(-10, "No X, site or Telegram");
  else if (t.twitter && t.website) add(+4, "Has X and a website");
  if (s.buyers >= 50) add(+8, `${s.buyers} different buyers`);
  else if (s.buyers >= 20) add(+4, `${s.buyers} different buyers`);
  else if (age > 1800 && s.buyers < 8) add(-6, `Only ${s.buyers} buyers after 30 min`);
  if (s.traders1h >= 40) add(+5, `${s.traders1h} traders in the last hour`);
  if (dev.dumped >= 2) add(-15, `Dev dumped ${dev.dumped} of their last ${dev.launches} launches`);
  else if (dev.launches >= 5) add(-6, `Dev launched ${dev.launches} other tokens`);
  else if (dev.launches === 0) add(0, "First launch from this dev");
  if (s.trades >= 150 && s.holders < 12) add(-20, `${s.trades} trades but only ${s.holders} holders (bot churn)`);
  else if (s.trades >= 80 && s.buyers > 0 && s.trades / Math.max(1, s.buyers) > 15) add(-8, `About ${Math.round(s.trades / s.buyers)} trades per buyer`);
  if (s.clones > 0) add(-5, `${s.clones} earlier token${s.clones > 1 ? "s" : ""} used the ticker ${t.symbol}`);
  if (t.buyback) add(+3, "Creator fees buy back the token");

  v = Math.max(0, Math.min(100, Math.round(v)));
  const band = v >= 75 ? "strong" : v >= 60 ? "fair" : v >= 40 ? "caution" : "risky";
  const flags = why.filter((w) => w.pts <= -10).map((w) => w.text);
  return { score: v, band, why, flags };
}

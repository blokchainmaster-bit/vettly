// Vettly terminal: board, token report, wallet, alerts. Plain module; the wallet/trading code (viem) is loaded on demand.
const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
const EXP = "https://robinhoodchain.blockscout.com";
const usd = (v) => {
  if (v == null || !isFinite(v)) return "—";
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  if (a >= 1e6) return s + "$" + (a / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return s + "$" + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + "K";
  if (a >= 1) return s + "$" + a.toFixed(a >= 100 ? 0 : 2);
  return s + "$" + a.toFixed(a >= 0.01 ? 3 : 5);
};
const pct = (v, d = 1) => (v == null || !isFinite(v) ? "—" : (v > 0 ? "+" : "") + v.toFixed(d) + "%");
const cls = (v) => (v == null ? "" : v >= 0 ? "up" : "down");
const age = (s) => (s < 60 ? Math.max(0, s | 0) + "s" : s < 3600 ? ((s / 60) | 0) + "m" : s < 86400 ? ((s / 3600) | 0) + "h" : ((s / 86400) | 0) + "d");
const api = async (p) => { const r = await fetch("/api" + p); if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).error || r.statusText), { status: r.status }); return r.json(); };
const timg = (t, cl = "timg") => { const a = t.addr ?? t.token; const u = t.image && a ? "/api/img/" + a : null; return `<span class="${cl}">${u ? `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}${esc((t.symbol || "?").slice(0, 2))}</span>`; };
const stamp = (c, big) => `<span class="stamp ${c.band}${big ? " big pop" : ""}" title="Vettly score ${c.score}/100 (${c.band})">${c.score}${big ? `<small>${c.band}</small>` : ""}</span>`;
const ico = (id) => `<svg class="ico"><use href="#${id}"/></svg>`;
const copyBtn = (text, label) => `<button class="copy" data-copy="${esc(text)}">${esc(label ?? short(text))} ${ico("i-copy")}</button>`;

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]");
  if (b) { e.preventDefault(); await navigator.clipboard.writeText(b.dataset.copy).catch(() => {}); b.classList.add("ok"); const h = b.innerHTML; b.innerHTML = "Copied " + ico("i-check"); setTimeout(() => { b.classList.remove("ok"); b.innerHTML = h; }, 1200); return; }
  const a = e.target.closest("a[href^='/']");
  if (a && !a.target && !e.metaKey && !e.ctrlKey && route(a.getAttribute("href"), true)) e.preventDefault();
});
addEventListener("popstate", () => route(location.pathname, false));

// ---------- live strip + alerts ----------
let lastStats = null;
function paintStats(s) {
  lastStats = s;
  $("#s-l").textContent = s.launches24h; $("#s-v").textContent = usd(s.volume24hUsd); $("#s-t").textContent = s.traders24h.toLocaleString();
  $("#s-d").textContent = s.devSells24h; $("#s-e").textContent = usd(s.ethUsd);
  const lag = s.lagS;
  $("#s-dot").classList.toggle("lag", lag > 60);
  $("#s-lag").textContent = lag > 60 ? `catching up · ${age(lag)} behind` : "live from chain";
}
const notifyOn = () => localStorage.getItem("vt-notify") === "1" && "Notification" in window && Notification.permission === "granted";
function toast(a) {
  const el = document.createElement("a");
  el.className = "toast"; el.href = "/t/" + a.token;
  el.innerHTML = `${timg(a)}<em class="${a.kind}">${{ dev_sell: "DEV SELL", whale_buy: "BIG BUY", graduated: "GRADUATED" }[a.kind] ?? a.kind}</em><span>${esc(a.text)}</span>`;
  $("#feed").prepend(el);
  while ($("#feed").children.length > 4) $("#feed").lastChild.remove();
  setTimeout(() => el.remove(), 9000);
  if (notifyOn() && document.hidden) new Notification("Vettly · " + a.symbol, { body: a.text, icon: "/assets/mark.svg" });
}
function stream() {
  const es = new EventSource("/api/stream");
  es.onmessage = (m) => {
    const d = JSON.parse(m.data);
    paintStats(d.stats);
    const watch = JSON.parse(localStorage.getItem("vt-toasts") ?? '["dev_sell","whale_buy","graduated"]');
    for (const a of d.alerts) if (watch.includes(a.kind)) toast(a);
    if (current.name === "alerts" && d.alerts.length) renderAlerts(true);
  };
  es.onerror = () => { $("#s-lag").textContent = "reconnecting…"; };
}

// ---------- search ----------
const q = $("#q"), sres = $("#sres");
let st;
q.addEventListener("input", () => {
  clearTimeout(st);
  st = setTimeout(async () => {
    const v = q.value.trim();
    if (v.length < 2) { sres.hidden = true; return; }
    const r = await api("/search?q=" + encodeURIComponent(v)).catch(() => []);
    sres.innerHTML = r.length ? r.map((x, i) => x.kind === "wallet"
      ? `<a href="/w/${x.addr}" class="${i ? "" : "act"}">${ico("i-wallet")} Wallet ${short(x.addr)}</a>`
      : `<a href="/t/${x.addr}" class="${i ? "" : "act"}">${timg(x)}<b>${esc(x.symbol)}</b><span class="muted">${esc(x.name)}</span></a>`).join("") : `<div class="empty" style="padding:14px">No Pons token or wallet matches</div>`;
    sres.hidden = false;
  }, 160);
});
q.addEventListener("keydown", (e) => { if (e.key === "Enter") { const a = sres.querySelector("a.act") ?? sres.querySelector("a"); if (a) { route(a.getAttribute("href"), true); sres.hidden = true; q.value = ""; q.blur(); } } if (e.key === "Escape") { sres.hidden = true; q.blur(); } });
q.addEventListener("blur", () => setTimeout(() => (sres.hidden = true), 150));
addEventListener("keydown", (e) => { if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); q.focus(); } });

// ---------- router ----------
let current = { name: "", timer: null };
function route(path, push) {
  let m;
  const r = path === "/" || path === "/board" ? { name: "board" } : (m = path.match(/^\/t\/(0x[0-9a-fA-F]{40})/)) ? { name: "token", id: m[1].toLowerCase() }
    : (m = path.match(/^\/w\/(0x[0-9a-fA-F]{40})/)) ? { name: "wallet", id: m[1].toLowerCase() } : path === "/alerts" ? { name: "alerts" } : null;
  if (!r) return false;
  if (push) history.pushState(null, "", path);
  clearInterval(current.timer);
  current = { ...r, timer: null };
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.r === r.name));
  scrollTo(0, 0);
  ({ board: renderBoard, token: renderToken, wallet: renderWallet, alerts: renderAlerts })[r.name](r.id);
  return true;
}

// ---------- board ----------
const F = Object.assign({ min: 0, socials: false, nodev: false, nosnipe: false }, JSON.parse(localStorage.getItem("vt-filters") ?? "{}"));
const seen = new Set();
function pass(c) {
  if (c.score < F.min) return false;
  if (F.socials && !c.socials.x && !c.socials.web && !c.socials.telegram) return false;
  if (F.nodev && c.devSells > 0) return false;
  if (F.nosnipe && c.snipePct > 10) return false;
  return true;
}
function cardHtml(c) {
  const fresh = !seen.has(c.addr); seen.add(c.addr);
  const flags = [...c.flags.slice(0, 2).map((f) => `<span class="chip bad">${esc(f)}</span>`)];
  if (c.devSells === 0 && c.ageS > 1800) flags.push(`<span class="chip ok">dev holding</span>`);
  if (c.version === 2 && !c.graduated) flags.push(`<span class="chip">curve ${c.progress?.toFixed(0) ?? 0}%</span>`);
  return `<a class="tc${fresh && booted ? " new" : ""}" href="/t/${c.addr}">
    ${timg(c)}
    <div style="min-width:0">
      <div class="nm"><b>${esc(c.symbol)}</b><span>${esc(c.name)}</span></div>
      <div class="nums"><span><i>age</i> ${age(c.ageS)}</span><span><i>mc</i> ${usd(c.mcapUsd)}</span><span><i>vol 1h</i> ${usd(c.vol1hUsd)}</span><span><i>holders</i> ${c.holders}</span><span class="${cls(c.chg1h)}">${pct(c.chg1h, 0)}</span></div>
      ${flags.length ? `<div class="fl">${flags.join("")}</div>` : ""}
    </div>
    ${stamp(c)}
  </a>`;
}
let booted = false;
async function renderBoard() {
  if (!$("#cols")) {
    view.innerHTML = `
      <div class="bhead">
        <h1>Every Pons launch, <span class="hl">vetted</span></h1>
        <div class="filters">
          <label class="tg">Min score <select id="f-min">${[0, 40, 60, 75].map((v) => `<option value="${v}" ${F.min == v ? "selected" : ""}>${v || "any"}</option>`).join("")}</select></label>
          <button class="tg ${F.socials ? "on" : ""}" data-f="socials">Has socials</button>
          <button class="tg ${F.nodev ? "on" : ""}" data-f="nodev">Dev hasn't sold</button>
          <button class="tg ${F.nosnipe ? "on" : ""}" data-f="nosnipe">Snipers under 10%</button>
          <button class="tg" id="f-bell">${ico("i-bell")} Alerts</button>
        </div>
      </div>
      <div class="cols" id="cols">
        ${[["fresh", "Just launched", "under 1 hour"], ["hot", "Heating up", "most volume, 1h"], ["holding", "Holding up", "3h+ and still traded"]].map(([k, t, s]) =>
          `<section class="col"><header><h2>${t}</h2><span class="n" id="n-${k}">…</span><p>${s}</p></header><div class="list" id="l-${k}">${'<div class="skel"></div>'.repeat(5)}</div></section>`).join("")}
      </div>`;
    $("#f-min").onchange = (e) => { F.min = +e.target.value; saveF(); };
    view.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { F[b.dataset.f] = !F[b.dataset.f]; b.classList.toggle("on"); saveF(); }));
    $("#f-bell").onclick = async () => {
      if (!("Notification" in window)) return alert("This browser has no notifications");
      const p = await Notification.requestPermission();
      localStorage.setItem("vt-notify", p === "granted" ? "1" : "0");
      $("#f-bell").classList.toggle("on", p === "granted");
    };
    $("#f-bell").classList.toggle("on", notifyOn());
  }
  const paint = async () => {
    const d = await api("/board").catch(() => null);
    if (!d || current.name !== "board") return;
    for (const k of ["fresh", "hot", "holding"]) {
      const list = d[k].filter(pass);
      $("#n-" + k).textContent = list.length;
      $("#l-" + k).innerHTML = list.length ? list.map(cardHtml).join("") : `<div class="empty">${d[k].length ? "Nothing passes your filters right now" : k === "holding" ? "No token has held up for 3h+ yet. That's normal on a slow day." : "Waiting for the next launch…"}</div>`;
    }
    booted = true;
  };
  const saveF = () => { localStorage.setItem("vt-filters", JSON.stringify(F)); paint(); };
  await paint();
  current.timer = setInterval(paint, 5000);
}

// ---------- token ----------
async function renderToken(addr) {
  view.innerHTML = `<div class="panel"><div class="skel" style="height:120px"></div><div class="skel" style="height:340px"></div></div>`;
  let t;
  try { t = await api("/token/" + addr); } catch (e) {
    view.innerHTML = `<div class="panel empty" style="padding:60px">${e.status === 404 ? `This address isn't a Pons token Vettly follows (yet).<br><br><a class="btn" href="/w/${addr}">Look it up as a wallet</a>` : "Couldn't load this token. Try again in a moment."}</div>`;
    return;
  }
  document.title = `${t.symbol} · Vettly`;
  const s = t.socials;
  view.innerHTML = `
  <div class="tgrid">
    <div class="panel">
      <div class="thead">
        ${timg(t)}
        <div>
          <h1>${esc(t.symbol)} <span>${esc(t.name)}</span></h1>
          <div class="meta">${copyBtn(t.addr)}<span>·</span><span>${age(t.ageS)} old</span><span>·</span><span>Pons ${t.version === 3 ? "instant pool" : t.graduated ? "graduated" : "bonding curve"}</span><span>·</span><span>dev <a href="/w/${t.deployer}">${short(t.deployer)}</a></span></div>
        </div>
        <div class="soc">
          ${s.x ? `<a href="${esc(safeLink(s.x, "https://x.com/"))}" target="_blank" rel="noopener nofollow" aria-label="X">${ico("i-x")}</a>` : ""}
          ${s.telegram ? `<a href="${esc(safeLink(s.telegram, "https://t.me/"))}" target="_blank" rel="noopener nofollow" aria-label="Telegram">${ico("i-send")}</a>` : ""}
          ${s.web ? `<a href="${esc(safeLink(s.web, "https://"))}" target="_blank" rel="noopener nofollow" aria-label="Website">${ico("i-globe")}</a>` : ""}
          <a href="${EXP}/token/${t.addr}" target="_blank" rel="noopener" aria-label="Explorer">${ico("i-ext")}</a>
        </div>
      </div>
      <div class="kpis" id="kpis"></div>
      <div class="chart"><canvas id="cv"></canvas><div class="tip" id="tip"></div><div class="tf" id="tf"></div></div>
      <div class="ttabs" id="tt">${["Trades", "Holders", "Top traders", "Dev record"].map((x, i) => `<button class="${i ? "" : "on"}" data-t="${i}">${x}</button>`).join("")}</div>
      <div class="tbl" id="tbl"></div>
    </div>
    <aside class="side">
      <div class="panel" id="rep"></div>
      <div class="panel trade" id="trade"></div>
    </aside>
  </div>`;
  let tab = 0;
  view.querySelectorAll("#tt button").forEach((b) => (b.onclick = () => { tab = +b.dataset.t; view.querySelectorAll("#tt button").forEach((x) => x.classList.toggle("on", x === b)); table(t, tab); }));
  const paint = (t, first) => {
    $("#kpis").innerHTML = [["Market cap", usd(t.mcapUsd)], ["Price", usd(t.priceUsd)], ["1h", `<span class="${cls(t.chg1h)}">${pct(t.chg1h)}</span>`], ["Vol 24h", usd(t.vol24hUsd)], ["Holders", t.holders], ["Trades", t.trades]]
      .map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("");
    $("#rep").innerHTML = `<div class="report">
        <div class="top2">${stamp(t, first)}<div><h3>Vettly report</h3><p>Starts at 50. Each line below moves the score, from on-chain data only.</p></div></div>
        <div class="why">${t.why.map((w) => `<div><b class="${w.pts > 0 ? "p" : w.pts < 0 ? "n" : "z"}">${w.pts > 0 ? "+" : ""}${w.pts}</b><span>${esc(w.text)}</span></div>`).join("") || `<div><b class="z">0</b><span>Nothing stands out yet</span></div>`}</div>
      </div>
      <div class="facts">
        <div><span>Top 10 hold</span><b>${t.top10Pct.toFixed(1)}%</b></div><div><span>Dev holds</span><b>${t.devPct.toFixed(1)}%</b></div>
        <div><span>Snipers hold</span><b>${t.snipePct.toFixed(1)}%</b></div><div><span>Launch-block buys</span><b>${t.bundleWallets} wallets</b></div>
        <div><span>Dev sold</span><b>${t.devSells ? usd(t.devSoldUsd) : "no"}</b></div><div><span>Creator tax</span><b>${((t.creatorTaxBps ?? 0) / 100).toFixed(1)}%</b></div>
      </div>`;
    chart(t);
    table(t, tab);
  };
  paint(t, true);
  tradePanel(t);
  current.timer = setInterval(async () => { const n = await api("/token/" + addr).catch(() => null); if (n && current.name === "token" && current.id === addr) { t = n; paint(t, false); } }, 6000);
}
function safeLink(v, prefix) {
  v = String(v).trim();
  if (/^https:\/\//i.test(v)) return v;
  if (/^http:\/\//i.test(v)) return "https://" + v.slice(7);
  return prefix + v.replace(/^@/, "").replace(/^\/+/, "");
}
function table(t, tab) {
  const el = $("#tbl");
  const now = Math.max(t.now ?? 0, lastStats?.now ?? 0);
  if (tab === 0) el.innerHTML = `<table><tr><th>Time</th><th>Side</th><th>USD</th><th>Tokens</th><th>Wallet</th><th></th></tr>${t.tradeList.map((r) =>
    `<tr><td>${age(now - r.ts)} ago</td><td class="${r.side === "buy" ? "up" : "down"}">${r.side}${r.dev ? ` <span class="chip bad">dev</span>` : ""}</td><td>${usd(r.usd)}</td><td>${fmtAmt(r.amount)}</td><td><a href="/w/${r.trader}">${short(r.trader)}</a></td><td><a href="${EXP}/tx/${r.tx}" target="_blank" rel="noopener">tx</a></td></tr>`).join("")}</table>`;
  if (tab === 1) el.innerHTML = `<table><tr><th>#</th><th>Wallet</th><th>Share</th><th>Since</th></tr>${t.holderList.map((h, i) =>
    `<tr><td>${i + 1}</td><td><a href="/w/${h.addr}">${short(h.addr)}</a>${h.dev ? ` <span class="chip bad">dev</span>` : ""}</td><td>${h.pct.toFixed(2)}%</td><td>${h.firstTs ? age(now - h.firstTs) + " ago" : "—"}</td></tr>`).join("")}</table>`;
  if (tab === 2) el.innerHTML = `<table><tr><th>Wallet</th><th>Spent</th><th>Result</th><th>Still in</th></tr>${t.traders.map((r) =>
    `<tr><td><a href="/w/${r.addr}">${short(r.addr)}</a>${r.dev ? ` <span class="chip bad">dev</span>` : ""}</td><td>${usd(r.spentUsd)}</td><td class="${cls(r.pnlUsd)}">${usd(r.pnlUsd)}</td><td>${r.holding ? "yes" : "no"}</td></tr>`).join("")}</table><p class="fine" style="padding:0 14px 12px">Result = sold + still held at the current price − spent. Gas not included.</p>`;
  if (tab === 3) el.innerHTML = t.dev.past.length ? `<table><tr><th>Token</th><th>Launched</th><th>Peak mc</th><th>Now</th><th>Dev sold</th></tr>${t.dev.past.map((p) =>
    `<tr><td><a href="/t/${p.token}">${esc(p.symbol)}</a></td><td>${age(now - p.createdTs)} ago</td><td>${usd(p.peakMcapEth * t.ethUsd)}</td><td>${usd(p.mcapEth * t.ethUsd)} <span class="down">${p.downFromPeakPct > 1 ? "-" + p.downFromPeakPct.toFixed(0) + "%" : ""}</span></td><td>${p.devSold ? `<span class="chip bad">sold</span>` : `<span class="chip ok">no</span>`}</td></tr>`).join("")}</table>`
    : `<div class="empty">No other launches from this dev in the window Vettly has indexed.</div>`;
}
const fmtAmt = (a) => (a >= 1e6 ? (a / 1e6).toFixed(2) + "M" : a >= 1e3 ? (a / 1e3).toFixed(1) + "K" : a.toFixed(0));

function chart(t) {
  const cv = $("#cv"); if (!cv) return;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const cs = t.candles.slice(-Math.max(60, Math.min(180, Math.floor((cv.clientWidth - 76) / 7))));
  $("#tf").textContent = `${t.candleStep / 60}m candles · market cap`;
  if (!cs.length) { g.fillStyle = "#7A7190"; g.font = "13px Geist Mono, monospace"; g.fillText("No trades yet", 16, H / 2); return; }
  const pad = { l: 12, r: 64, t: 34, b: 22 };
  const hi = Math.max(...cs.map((c) => c.h)), lo = Math.min(...cs.map((c) => c.l));
  const span = hi - lo || hi * 0.1 || 1;
  const y = (v) => pad.t + (1 - (v - lo) / span) * (H - pad.t - pad.b);
  const cw = (W - pad.l - pad.r) / Math.max(cs.length, 30);
  g.strokeStyle = "#ECE7E2"; g.fillStyle = "#B5AABF"; g.font = "11px Geist Mono, monospace"; g.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const v = lo + (span * i) / 4, yy = y(v); g.beginPath(); g.moveTo(pad.l, yy); g.lineTo(W - pad.r, yy); g.stroke(); g.fillText(usd(v), W - pad.r + 8, yy + 4); }
  cs.forEach((c, i) => {
    const x = pad.l + i * cw + cw / 2, up = c.c >= c.o;
    if (!c.v) { g.fillStyle = "#C9C1D3"; g.fillRect(x - Math.max(1, cw * 0.32), y(c.c) - 0.5, Math.max(2, cw * 0.64), 1); return; }
    g.strokeStyle = g.fillStyle = up ? "#138A52" : "#D23A2A";
    g.beginPath(); g.moveTo(x, y(c.h)); g.lineTo(x, y(c.l)); g.stroke();
    const top = y(Math.max(c.o, c.c)), h = Math.max(1.5, Math.abs(y(c.o) - y(c.c)));
    g.fillRect(x - Math.max(1, cw * 0.32), top, Math.max(2, cw * 0.64), h);
  });
  const last = cs[cs.length - 1];
  g.fillStyle = "#D9CEFF"; g.fillRect(W - pad.r + 2, y(last.c) - 9, pad.r - 4, 18);
  g.fillStyle = "#23204F"; g.fillText(usd(last.c), W - pad.r + 6, y(last.c) + 4);
  cv.onmousemove = (e) => { const i = Math.floor((e.offsetX - pad.l) / cw); const c = cs[i]; $("#tip").textContent = c ? `O ${usd(c.o)}  H ${usd(c.h)}  L ${usd(c.l)}  C ${usd(c.c)}  vol ${usd(c.v)}` : ""; };
  cv.onmouseleave = () => ($("#tip").textContent = "");
}

// ---------- trading (own wallet, no Vettly fee) ----------
let tradeMod = null;
const loadTrade = async () => (tradeMod ??= await import("/trade.js"));
function tradePanel(t) {
  const el = $("#trade");
  let side = "buy";
  const draw = () => {
    el.innerHTML = `<div class="seg"><button data-s="buy" class="${side === "buy" ? "on" : ""}">Buy</button><button data-s="sell" class="${side === "sell" ? "on" : ""}">Sell</button></div>
      <div class="amt"><input id="ta" inputmode="decimal" placeholder="0.0" value="${side === "buy" ? "0.01" : "50"}"><span>${side === "buy" ? "ETH" : "% of bag"}</span></div>
      <div class="quick">${(side === "buy" ? ["0.005", "0.01", "0.05", "0.1"] : ["25", "50", "75", "100"]).map((v) => `<button data-v="${v}">${v}${side === "buy" ? "" : "%"}</button>`).join("")}</div>
      <div class="quote" id="tq">Connect a wallet to see a live quote.</div>
      <button class="btn ${side === "buy" ? "hlb" : "dark"}" id="tgo">${side === "buy" ? "Buy " : "Sell "}${esc(t.symbol)}</button>
      <p class="fine">Trades go straight from your wallet to Pons (Uniswap v4 Universal Router or the bonding curve). Vettly adds no fee and never holds your funds. Slippage limit 10%. The score is not advice.</p>`;
    el.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => { side = b.dataset.s; draw(); }));
    el.querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => { $("#ta").value = b.dataset.v; quote(); }));
    $("#ta").oninput = () => { clearTimeout(qt); qt = setTimeout(quote, 300); };
    $("#tgo").onclick = go;
    quote();
  };
  let qt;
  const quote = async () => {
    if (!wallet) return;
    const m = await loadTrade();
    $("#tq").textContent = "Quoting…";
    try {
      const r = await m.quote(t, side, $("#ta").value, wallet);
      $("#tq").innerHTML = r.text;
    } catch (e) { $("#tq").textContent = e.shortMessage ?? e.message; }
  };
  const go = async () => {
    if (!wallet) return connect();
    const b = $("#tgo"); b.disabled = true; const label = b.textContent;
    try {
      const m = await loadTrade();
      const r = await m.trade(t, side, $("#ta").value, wallet, (s) => (b.textContent = s));
      $("#tq").innerHTML = `Done · <a href="${EXP}/tx/${r}" target="_blank" rel="noopener">view tx</a>`;
    } catch (e) { $("#tq").textContent = (e.shortMessage ?? e.message ?? "Failed").split("\n")[0]; }
    b.disabled = false; b.textContent = label;
  };
  draw();
  onWallet = () => quote();
}

let wallet = null, onWallet = () => {};
async function connect() {
  if (!window.ethereum) return alert("No browser wallet found. Install MetaMask or Rabby, then reload.");
  const m = await loadTrade();
  try { wallet = await m.connect(); } catch (e) { return; }
  $("#connect span").textContent = short(wallet);
  $("#connect").onclick = () => route("/w/" + wallet, true);
  onWallet();
}
$("#connect").onclick = connect;

// ---------- wallet ----------
async function renderWallet(addr) {
  view.innerHTML = `<div class="panel"><div class="skel" style="height:200px"></div></div>`;
  const w = await api("/wallet/" + addr).catch(() => null);
  if (!w) { view.innerHTML = `<div class="panel empty">Couldn't load this wallet.</div>`; return; }
  document.title = `${short(addr)} · Vettly`;
  view.innerHTML = `<div class="panel">
      <div class="thead"><span class="timg">${ico("i-wallet")}</span><div><h1 style="font-size:24px">${short(addr)}</h1><div class="meta">${copyBtn(addr, addr)} <a href="${EXP}/address/${addr}" target="_blank" rel="noopener">explorer ${ico("i-ext")}</a></div></div></div>
      <div class="wsum"><div><span>Pons tokens traded</span><b>${w.positions.length}</b></div><div><span>Spent</span><b>${usd(w.spentUsd)}</b></div><div><span>Result</span><b class="${cls(w.pnlUsd)}">${usd(w.pnlUsd)}</b></div><div><span>Win rate</span><b>${w.winRate == null ? "—" : (w.winRate * 100).toFixed(0) + "%"}</b></div></div>
      ${w.launched.length ? `<div class="ttabs"><button class="on">Launched ${w.launched.length} tokens</button></div><table><tr><th>Token</th><th>Launched</th><th>Peak mc</th></tr>${w.launched.map((l) => `<tr><td><a href="/t/${l.token}">${esc(l.symbol)}</a></td><td>${age(w.now - l.createdTs)} ago</td><td>${usd(l.peakMcapUsd)}</td></tr>`).join("")}</table>` : ""}
      <div class="ttabs"><button class="on">Positions</button></div>
      ${w.positions.length ? `<div class="tbl" style="max-height:none"><table><tr><th>Token</th><th>Trades</th><th>Spent</th><th>Sold</th><th>Value now</th><th>Result</th><th>Last</th></tr>${w.positions.map((p) =>
        `<tr><td><a href="/t/${p.token}">${esc(p.symbol ?? short(p.token))}</a></td><td>${p.trades}</td><td>${usd(p.spentUsd)}</td><td>${usd(p.soldUsd)}</td><td>${p.holding ? usd(p.valueUsd) : "—"}</td><td class="${cls(p.pnlUsd)}">${usd(p.pnlUsd)}</td><td>${age(w.now - p.lastTs)} ago</td></tr>`).join("")}</table></div>`
        : `<div class="empty">No Pons trades from this wallet in the window Vettly has indexed.</div>`}
      <p class="fine" style="padding:12px 18px">Covers Pons tokens Vettly indexes (launches in the last 72h). Result = sold + still held at today's price − spent, gas not included.</p>
    </div>`;
}

// ---------- alerts ----------
async function renderAlerts(refresh) {
  const kinds = JSON.parse(localStorage.getItem("vt-toasts") ?? '["dev_sell","whale_buy","graduated"]');
  if (!refresh) view.innerHTML = `<div class="bhead"><h1>Alerts</h1><div class="filters">${[["dev_sell", "Dev sells"], ["whale_buy", "Buys of 1 ETH+"], ["graduated", "Graduations"]].map(([k, l]) => `<button class="tg ${kinds.includes(k) ? "on" : ""}" data-k="${k}">${l}</button>`).join("")}</div></div><div class="panel alist" id="al"></div>`;
  view.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { const s = new Set(JSON.parse(localStorage.getItem("vt-toasts") ?? '["dev_sell","whale_buy","graduated"]')); s.has(b.dataset.k) ? s.delete(b.dataset.k) : s.add(b.dataset.k); localStorage.setItem("vt-toasts", JSON.stringify([...s])); b.classList.toggle("on"); renderAlerts(true); }));
  const all = await api("/alerts").catch(() => []);
  const on = JSON.parse(localStorage.getItem("vt-toasts") ?? '["dev_sell","whale_buy","graduated"]');
  const list = all.filter((a) => on.includes(a.kind));
  $("#al").innerHTML = list.length ? list.map((a) => `<a href="/t/${a.token}"><span class="muted mono">${lastStats ? age(lastStats.now - a.ts) + " ago" : ""}</span>${timg(a)}<span><b>${esc(a.symbol)}</b> · ${esc(a.text)}</span><span class="chip ${a.kind === "dev_sell" ? "bad" : a.kind === "whale_buy" ? "ok" : "hl"}">${{ dev_sell: "dev sell", whale_buy: "big buy", graduated: "graduated" }[a.kind]}</span></a>`).join("")
    : `<div class="empty">No alerts of these kinds yet.</div>`;
}

api("/stats").then(paintStats).catch(() => {});
stream();
if (!route(location.pathname, false)) route("/board", true);

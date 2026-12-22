// Vettly hero (hybrid): the track, pillars and glass fin are a Cycles render (/hero/plate.*).
// Live coins carrying real Pons tickers are drawn on top with a camera matched to the render.
// Invisible occluders (track, fin) keep the coins correctly hidden behind the scene.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

// Where the 16:10 plate box sits inside the hero. Desktop: cover, scene on the right.
// Phone: zoom in and centre the gate (it sits at ~70% x, 45% y of the plate).
export function fitStage(w, h, narrow) {
  let k = Math.max(w / 1600, h / 1000);
  if (narrow) k *= 1.45;
  const sw = 1600 * k, sh = 1000 * k;
  const x = narrow ? Math.min(0, Math.max(w - sw, w * 0.52 - sw * 0.7)) : (w - sw) * 0.72;
  const y = narrow ? Math.min(0, Math.max(h - sh, h * 0.5 - sh * 0.5)) : (h - sh) * 0.5;
  return { sw, sh, x, y };
}

export async function startHero({ wrap, stage, canvas, overlay, getTokens, reduced = false }) {
  const S = await fetch("/hero/scene.json").then((r) => r.json());
  const { H, W, R, TH, lane: LANE, gate: GATE } = S;
  const LEN = S.len, K = S.path.length - 1;
  const P = S.path.map(v3);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;

  // ---- stage sizing: the plate and canvas share one 16:10 box that covers `wrap`
  let narrow = false;
  function layout() {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    narrow = innerWidth < 760;
    const r = fitStage(w, h, narrow);
    Object.assign(stage.style, { width: r.sw + "px", height: r.sh + "px", left: r.x + "px", top: r.y + "px" });
    const sw = r.sw, sh = r.sh;
    renderer.setSize(sw, sh, false);
  }

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 1.25;

  const camera = new THREE.PerspectiveCamera(S.cam.fov, S.cam.aspect, 0.1, 300);
  camera.position.copy(v3(S.cam.pos));
  camera.lookAt(v3(S.cam.target));

  const sunDir = v3(S.sun).normalize();
  const key = new THREE.DirectionalLight(0xfff0e4, 2.4);
  key.position.copy(sunDir.clone().multiplyScalar(40));
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 100 });
  key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02; key.shadow.radius = 9; key.shadow.blurSamples = 20;
  scene.add(key, key.target, new THREE.HemisphereLight(0xfff4f8, 0xd9b8c4, 0.9));

  // ---- path helpers
  const UP = new THREE.Vector3(0, 1, 0);
  function at(d) {
    const x = Math.min(K - 1e-6, Math.max(0, (d / LEN) * K)), i = Math.floor(x), f = x - i;
    const p = P[i].clone().lerp(P[i + 1], f);
    const t = P[i + 1].clone().sub(P[i]).setY(0).normalize();
    const s = new THREE.Vector3().crossVectors(UP, t).normalize();
    return { p, t, s };
  }
  function sweep(profile) {
    const pos = [], idx = [], N = profile.length;
    for (let i = 0; i <= K; i += 2) {
      const { p, s } = at((i / K) * LEN);
      for (const [x, y] of profile) pos.push(p.x + s.x * x, y, p.z + s.z * x);
    }
    const rings = pos.length / 3 / N;
    for (let i = 0; i < rings - 1; i++) for (let j = 0; j < N; j++) {
      const a = i * N + j, b = i * N + ((j + 1) % N), c = (i + 1) * N + j, d = (i + 1) * N + ((j + 1) % N);
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  // ---- occluders (depth only) and shadow catchers
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const slabOcc = new THREE.Mesh(sweep([[-W - 0.03, H - 0.62], [W + 0.03, H - 0.62], [W + 0.03, H], [-W - 0.03, H]]), depthOnly);
  slabOcc.renderOrder = 0;
  scene.add(slabOcc);
  const catcher = new THREE.ShadowMaterial({ color: 0x6a3f9a, opacity: 0.17, depthWrite: false });
  const top = new THREE.Mesh(sweep([[-W + 0.02, H + 0.003], [W - 0.02, H + 0.003]]), catcher);
  top.receiveShadow = true; top.renderOrder = 3;
  scene.add(top);

  // glass fin + pill arch: tint the coins that are behind them (stencil = coin pixels only)
  const gb = S.gateBasis, gp = v3(gb.p), gs = v3(gb.s), gt = v3(gb.t);
  const gateM = new THREE.Matrix4().makeBasis(gs, UP, gt).setPosition(gp);
  const finShape = new THREE.Shape(S.fin.map(([x, y]) => new THREE.Vector2(x, y)));
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.2, bevelEnabled: false });
  finGeo.translate(0, 0, -0.1);
  const tint = new THREE.MeshBasicMaterial({
    color: 0xb9a6f2, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.KeepStencilOp,
  });
  const finTint = new THREE.Mesh(finGeo, tint);
  finTint.matrixAutoUpdate = false; finTint.matrix.copy(gateM); finTint.renderOrder = 2;
  const archCurve = new THREE.CatmullRomCurve3(S.arch.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, "catmullrom", 0.05);
  const archGeo = new THREE.TubeGeometry(archCurve, 120, 0.09, 10);
  archGeo.scale(1, 1, 2.6);
  const archTint = new THREE.Mesh(archGeo, tint.clone());
  archTint.material.opacity = 0.6;
  archTint.matrixAutoUpdate = false; archTint.matrix.copy(gateM); archTint.renderOrder = 2;
  scene.add(finTint, archTint);

  // ---- coins
  const reed = (() => {
    const c = document.createElement("canvas"); c.width = 1024; c.height = 8;
    const g = c.getContext("2d");
    for (let i = 0; i < 300; i++) { g.fillStyle = i % 2 ? "#c8c8c8" : "#585858"; g.fillRect((i * 1024) / 300, 0, 1024 / 300, 8); }
    return new THREE.CanvasTexture(c);
  })();
  const coinGeo = new THREE.CylinderGeometry(R, R, TH, 128, 1, false);
  function engrave(kind, tok) {
    const c = document.createElement("canvas"); c.width = c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = "#808080"; g.fillRect(0, 0, 512, 512);
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineCap = g.lineJoin = "round";
    if (kind === "gold") {
      g.strokeStyle = "#a0a0a0"; g.lineWidth = 6; g.beginPath(); g.arc(256, 256, 232, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = "#2e2e2e"; g.lineWidth = 30;
      g.beginPath(); g.moveTo(180, 182); g.lineTo(248, 316); g.lineTo(336, 166); g.stroke();
    } else if (kind === "silver") {
      const sym = (tok.symbol || "?").slice(0, 7).toUpperCase();
      g.fillStyle = "#262626"; g.font = `700 ${sym.length > 5 ? 64 : 84}px Inter, Arial, sans-serif`; g.fillText(sym, 256, 256);
    }
    return new THREE.CanvasTexture(c);
  }
  function ink(tok) { // faint grey fill inside the engraved ticker so it reads at a glance
    const c = document.createElement("canvas"); c.width = c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 512, 512);
    const sym = (tok.symbol || "?").slice(0, 7).toUpperCase();
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = "#8f8c94"; g.font = `700 ${sym.length > 5 ? 64 : 84}px Inter, Arial, sans-serif`; g.fillText(sym, 256, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  const metal = {
    silver: { color: 0xdcdadd, metalness: 0.72, roughness: 0.28 },
    gold: { color: 0xffd7a6, metalness: 1, roughness: 0.2 },
    flag: { color: 0xf08f86, metalness: 0.45, roughness: 0.34 },
  };
  const stencilCoin = { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp };
  const sideMat = {};
  for (const k of Object.keys(metal)) sideMat[k] = new THREE.MeshStandardMaterial({ ...metal[k], ...stencilCoin, ...(k === "silver" ? {} : { bumpMap: reed, bumpScale: 0.5 }) });

  const fallback = [{ symbol: "PONS", score: 72 }, { symbol: "LAUNCH", score: 41 }, { symbol: "ROBIN", score: 66 }, { symbol: "CHAIN", score: 58 }];
  let queue = [], demo = true;
  const nextTok = () => {
    const real = getTokens?.() ?? [];
    if (!queue.length || (demo && real.length)) { demo = !real.length; queue = (real.length ? real : fallback).slice(); }
    return queue.shift();
  };

  const N = Math.round(LEN / S.spacing), SP = LEN / N;
  const basis = new THREE.Matrix4(), q = new THREE.Quaternion(), qr = new THREE.Quaternion(), ql = new THREE.Quaternion();
  const coins = [];
  function setKind(c, kind) {
    c.face?.bumpMap?.dispose(); c.face?.map?.dispose(); c.face?.dispose();
    c.face = new THREE.MeshStandardMaterial({ ...metal[kind], ...stencilCoin, bumpMap: kind === "flag" ? null : engrave(kind, c.tok), bumpScale: kind === "gold" ? 2.6 : 3.2, map: kind === "silver" ? ink(c.tok) : null });
    c.mesh.material = [sideMat[kind], c.face, c.face];
  }
  function reset(c, d) {
    c.d = d; c.state = d > GATE ? "gold" : "raw"; c.fade = 1; c.tok = nextTok();
    c.pass = (c.tok.score ?? 50) >= 50;
    c.mesh.visible = true; c.mesh.scale.setScalar(1);
    setKind(c, d > GATE ? "gold" : "silver");
  }
  function place(c) {
    const { p, t, s } = at(c.d);
    const lean = 0.07 * Math.sin(c.d * 0.9);
    basis.makeBasis(t, s, new THREE.Vector3().crossVectors(t, s));
    q.setFromRotationMatrix(basis);
    ql.setFromAxisAngle(new THREE.Vector3(1, 0, 0), lean);
    qr.setFromAxisAngle(UP, -c.d / R);
    c.mesh.quaternion.copy(q).multiply(ql).multiply(qr);
    c.mesh.position.set(p.x, H + R * Math.cos(lean), p.z).addScaledVector(s, LANE - Math.sin(lean) * R);
    c.t = t; c.s = s;
  }
  for (let i = 0; i < N; i++) {
    const mesh = new THREE.Mesh(coinGeo);
    mesh.castShadow = true; mesh.renderOrder = 1;
    scene.add(mesh);
    const c = { mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3() };
    reset(c, i * SP); place(c);
    coins.push(c);
  }

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  function pill(c) {
    if (!overlay) return;
    const el = document.createElement("div");
    el.className = "h3-pill " + (c.pass ? "ok" : "bad");
    el.innerHTML = `<i></i><b>${esc(c.tok.score)}</b><span>$${esc((c.tok.symbol || "").slice(0, 10))}</span>${c.pass ? "<em>vetted</em>" : `<em>${esc(c.tok.flag || "flagged")}</em>`}`;
    overlay.appendChild(el);
    c.label = { el, born: performance.now() };
  }

  // ---- loop
  let visible = true;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(wrap);
  addEventListener("resize", layout);
  layout();

  const SPEED = reduced ? 0 : 1.15; // world units per second
  let last = performance.now();
  const tmp = new THREE.Vector3();
  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) { last = now; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const c of coins) {
      if (c.state === "fall") {
        c.vel.y -= 11 * dt;
        c.mesh.position.addScaledVector(c.vel, dt);
        c.mesh.rotateX(c.spin.x * dt); c.mesh.rotateZ(c.spin.z * dt);
        if (c.mesh.position.y < TH) { c.mesh.position.y = TH; c.vel.set(0, 0, 0); c.spin.multiplyScalar(0.9); }
        c.fade = Math.max(0, c.fade - dt * 0.6);
        c.mesh.scale.setScalar(Math.max(0.001, c.fade));
        c.d += SPEED * dt;
        if (c.fade <= 0) { c.state = "ghost"; c.mesh.visible = false; }
        continue;
      }
      c.d += SPEED * dt;
      if (c.state === "ghost") { if (c.d >= LEN) { reset(c, c.d - LEN); place(c); } continue; }
      if (c.state === "raw" && c.d >= GATE) {
        c.state = c.pass ? "gold" : "out";
        setKind(c, c.pass ? "gold" : "flag");
        pill(c);
      }
      if (c.state === "out" && c.d >= GATE + 1.6) {
        c.state = "fall";
        c.vel.copy(c.t).multiplyScalar(SPEED * 0.8).addScaledVector(c.s, 2.4).setY(1.6);
        c.spin.set(2.5 + Math.random() * 2, 0, 2 + Math.random() * 2);
        continue;
      }
      if (c.d >= LEN) reset(c, c.d - LEN);
      place(c);
    }

    if (overlay) for (const c of coins) if (c.label) {
      const age = (now - c.label.born) / 1000;
      if (age > 2.8) { c.label.el.remove(); c.label = null; continue; }
      tmp.copy(c.mesh.position).setY(c.mesh.position.y + R + 0.5).project(camera);
      const hw = c.label.el.offsetWidth / 2 + 10;
      const x = Math.min(wrap.clientWidth - hw, Math.max(hw, (tmp.x * 0.5 + 0.5) * stage.clientWidth + stage.offsetLeft));
      const y = (-tmp.y * 0.5 + 0.5) * stage.clientHeight + stage.offsetTop;
      c.label.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      c.label.el.style.opacity = age < 0.3 ? age / 0.3 : age > 2.2 ? Math.max(0, (2.8 - age) / 0.6) : 1;
    }
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  return { renderer };
}

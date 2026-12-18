/*!
 * Impasto: thick paint from a tube, smeared with a palette knife.
 * https://github.com/tomkilleen/Impasto · MIT licence
 *
 * The paint is a height field: each cell stores how thick the paint is and
 * what colour it is. The tube adds paint, the knife moves it (paint is never
 * created or destroyed by the knife), and the surface is lit from its slopes
 * so thickness reads as real relief.
 */
(function (root) {
'use strict';


/** Every tunable setting, with its default. Pass any subset as `config`. */
const DEFAULTS = Object.freeze({
  // tube
  nozzle: 16,          // nozzle radius in CSS px at size 1
  flow: 10,            // how fast paint comes out (peak height per second)
  squeeze: 2.5,        // seconds of paint in one squeeze; lifting gives a fresh tube
  slump: 1.0,          // how steep a pile can stand before it slumps (lower = runnier)
  nozzleMode: 'above', // where paint lands on touch: 'above' the finger, 'trail' behind it, or 'under' it
  offset: 36,          // distance in CSS px for 'above' and 'trail'
  // knife
  blade: 76,           // blade width in CSS px
  pickup: 0.7,         // share of the paint under the blade it scoops up each step
  release: 0.012,      // share of its load it lays down each step (lower = longer smears)
  film: 0.2,           // thickness left behind under the blade
  taper: 1,            // length of the lift-off taper (0 = none)
  streaks: 0.16,       // unevenness along the blade
  steer: 10,           // CSS px the pointer must travel before the blade turns (steadies touch jitter)
  // light and surface
  relief: 1.5,         // how strongly thickness shows in the lighting
  lightAngle: 231,     // light direction in degrees (231 = from top left)
  lightHeight: 37,     // light elevation in degrees
  wrap: 0.7,           // how far light wraps round the shadow side
  rounding: 0.45,      // softens very steep slopes
  gloss: 0.5,          // highlight strength
  shine: 48,           // highlight tightness
  weave: 1,            // canvas texture strength
  canvas: '#f8f6f2',   // ground colour
});

/** Named looks. Each lists only the settings it changes from DEFAULTS. */
const PRESETS = Object.freeze({
  'Classic': {},
  'Heavy body': { nozzle: 20, flow: 14, slump: 2.2, pickup: 0.6, release: 0.03, film: 0.3, streaks: 0.5, relief: 2.2, rounding: 0.3, gloss: 0.6, shine: 40 },
  'Buttery': { flow: 8, slump: 0.45, pickup: 0.85, release: 0.006, film: 0.1, streaks: 0.05, taper: 1.6, relief: 1, wrap: 1, rounding: 0.9, gloss: 0.35, shine: 30 },
  'Wet enamel': { slump: 0.7, release: 0.009, streaks: 0.02, relief: 2.1, lightHeight: 30, wrap: 0.4, rounding: 0.15, gloss: 1.4, shine: 80 },
  'Chalky gouache': { slump: 1.4, film: 0.04, release: 0.02, streaks: 0.3, relief: 0.8, wrap: 1.1, gloss: 0.04, shine: 8, weave: 2 },
  'Raking light': { relief: 2.4, lightAngle: 200, lightHeight: 14, wrap: 0.25, rounding: 0.25, gloss: 0.7, shine: 70 },
  'Icing': { nozzle: 11, flow: 18, squeeze: 4, slump: 1.8, pickup: 0.5, release: 0.04, film: 0.35, relief: 2.6, rounding: 0.5, gloss: 0.25, shine: 20, weave: 0, canvas: '#fbeef2' },
});

/** A starter set of oil colours. Any hex colour works with setColor(). */
const PALETTE = Object.freeze([
  { name: 'Titanium white', hex: '#f4f1ea' },
  { name: 'Cadmium yellow', hex: '#f4be1c' },
  { name: 'Cadmium red', hex: '#c3261b' },
  { name: 'Alizarin crimson', hex: '#7a1426' },
  { name: 'Ultramarine', hex: '#20359b' },
  { name: 'Cerulean', hex: '#2f7fb8' },
  { name: 'Viridian', hex: '#11624f' },
  { name: 'Burnt sienna', hex: '#8a3a1b' },
  { name: 'Ivory black', hex: '#1d1c1a' },
]);

const hexRGB = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16) / 255);
// colours mix by how much light they absorb, a cheap stand-in for real pigment mixing
const absorb = (c) => -Math.log(Math.max(c, 0.012));

/**
 * Turn a <canvas> into an Impasto surface.
 * The canvas must have a CSS size; the painting follows it when it resizes.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} [options]
 * @param {object} [options.config]        settings to override (see DEFAULTS)
 * @param {'tube'|'knife'} [options.tool]  starting tool, default 'tube'
 * @param {string} [options.color]         starting tube colour as hex
 * @param {number} [options.size]          tube size multiplier, default 1
 * @param {boolean} [options.cursor]       show the squeeze level bar, default true
 * @param {boolean} [options.twoFingerUndo] two-finger tap undoes, default true
 * @param {number} [options.maxPixels]     simulation resolution cap, default 280000 cells
 * @param {number} [options.undoLimit]     strokes kept for undo, default 10
 */
function createImpasto(canvas, options = {}) {
  const cfg = Object.assign({}, DEFAULTS, options.config);
  const maxPixels = options.maxPixels || 280000;
  const undoLimit = options.undoLimit ?? 10;
  const ctx = canvas.getContext('2d');
  const listeners = {};
  const emit = (type, detail) => (listeners[type] || []).forEach((fn) => fn(detail));

  let tool = options.tool === 'knife' ? 'knife' : 'tube';
  let size = options.size || 1;
  let tube = null;
  const setTube = (hex) => { tube = { hex, A: hexRGB(hex).map(absorb) }; };
  setTube(options.color || PALETTE[1].hex);

  // ---------- surface ----------
  let W = 0, Hh = 0, S = 1, N = 0, H, Ar, Ag, Ab, T, T0, img, data;
  let BASE, L, HV, dirty = null;

  function deriveLook() {
    BASE = hexRGB(cfg.canvas);
    const az = cfg.lightAngle * Math.PI / 180, el = cfg.lightHeight * Math.PI / 180;
    L = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const v = [L[0], L[1], L[2] + 1], m = Math.hypot(...v);
    HV = v.map((x) => x / m);
  }
  function applyWeave() { for (let i = 0; i < N; i++) T[i] = T0[i] * cfg.weave; }

  // (Re)build the grid to fit the canvas. With keep=true the painting is resampled into the new grid.
  function build(keep) {
    const r = canvas.getBoundingClientRect();
    const cw = Math.max(1, r.width), ch = Math.max(1, r.height);
    const nS = Math.max(1, Math.sqrt(cw * ch / maxPixels));
    const nW = Math.max(20, Math.round(cw / nS)), nH = Math.max(20, Math.round(ch / nS));
    if (keep && nW === W && nH === Hh) return;
    const old = keep && N ? { W, Hh, H, Ar, Ag, Ab } : null;
    S = nS; W = nW; Hh = nH; N = W * Hh;
    canvas.width = W; canvas.height = Hh;
    H = new Float32Array(N); Ar = new Float32Array(N); Ag = new Float32Array(N); Ab = new Float32Array(N);
    T = new Float32Array(N); T0 = new Float32Array(N);
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      const px = x * S, py = y * S;
      T0[y * W + x] = Math.sin(px * 1.9) * Math.sin(py * 1.9) * 0.065 + Math.sin(px * 1.9 + Math.sin(py * 0.31) * 2) * 0.02 + Math.random() * 0.05;
    }
    applyWeave();
    if (old) {
      for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
        const ox = Math.min(old.W - 1, Math.floor(x * old.W / W)), oy = Math.min(old.Hh - 1, Math.floor(y * old.Hh / Hh));
        const i = y * W + x, o = oy * old.W + ox;
        H[i] = old.H[o]; Ar[i] = old.Ar[o]; Ag[i] = old.Ag[o]; Ab[i] = old.Ab[o];
      }
      undoStack.length = 0;
    }
    img = ctx.createImageData(W, Hh); data = img.data;
    dirty = [0, 0, W - 1, Hh - 1];
  }

  function mark(x0, y0, x1, y1) {
    x0 = Math.max(0, Math.floor(x0) - 1); y0 = Math.max(0, Math.floor(y0) - 1);
    x1 = Math.min(W - 1, Math.ceil(x1) + 1); y1 = Math.min(Hh - 1, Math.ceil(y1) + 1);
    if (!dirty) dirty = [x0, y0, x1, y1];
    else { dirty[0] = Math.min(dirty[0], x0); dirty[1] = Math.min(dirty[1], y0); dirty[2] = Math.max(dirty[2], x1); dirty[3] = Math.max(dirty[3], y1); }
  }
  const redrawAll = () => { dirty = [0, 0, W - 1, Hh - 1]; };

  function render() {
    if (!dirty) return;
    const [x0, y0, x1, y1] = dirty; dirty = null;
    const K = cfg.relief, WR = cfg.wrap, RS = cfg.rounding, GL = cfg.gloss, SH = cfg.shine;
    for (let y = y0; y <= y1; y++) {
      const ym = (y > 0 ? y - 1 : y) * W, yp = (y < Hh - 1 ? y + 1 : y) * W, yr = y * W;
      for (let x = x0; x <= x1; x++) {
        const i = yr + x, xm = x > 0 ? x - 1 : x, xp = x < W - 1 ? x + 1 : x;
        let hx = (H[yr + xp] + T[yr + xp] - H[yr + xm] - T[yr + xm]) * 0.5 * K;
        let hy = (H[yp + x] + T[yp + x] - H[ym + x] - T[ym + x]) * 0.5 * K;
        const gs = 1 / (1 + RS * Math.sqrt(hx * hx + hy * hy)); hx *= gs; hy *= gs;   // round off steep slopes
        const inv = 1 / Math.sqrt(hx * hx + hy * hy + 1);
        const nx = -hx * inv, ny = -hy * inv, nz = inv;
        const d = (Math.max(-WR, nx * L[0] + ny * L[1] + nz * L[2]) + WR) / (L[2] + WR); // wrapped diffuse
        const h = H[i], a = Math.min(1, Math.max(0, (h - 0.03 + T[i] * 0.35) * 28));  // solid cover; very thin paint breaks up on the weave
        const sh = 0.5 + 0.5 * d;
        const sp = a > 0.02 ? Math.pow(Math.max(0, nx * HV[0] + ny * HV[1] + nz * HV[2]), SH) * GL * a : 0;
        const r = BASE[0] + (Math.exp(-Ar[i]) - BASE[0]) * a, g = BASE[1] + (Math.exp(-Ag[i]) - BASE[1]) * a, b = BASE[2] + (Math.exp(-Ab[i]) - BASE[2]) * a;
        const j = i * 4;
        data[j] = (r * sh + sp) * 255; data[j + 1] = (g * sh + sp) * 255; data[j + 2] = (b * sh + sp) * 255; data[j + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }

  // ---------- tube ----------
  const nozR = () => cfg.nozzle * size / S;
  let kSum = 1;
  function kernelSum(R) {
    const s2 = R * R * 0.22; let s = 0;
    for (let y = -Math.ceil(R); y <= R; y++) for (let x = -Math.ceil(R); x <= R; x++) { const d = x * x + y * y; if (d <= R * R) s += Math.exp(-d / (2 * s2)); }
    return s;
  }
  const rate = () => cfg.flow * kSum;
  function deposit(cx, cy, amt, tb) {
    const R = nozR(), s2 = R * R * 0.22;
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(W - 1, Math.ceil(cx + R)), y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(Hh - 1, Math.ceil(cy + R));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy, d = dx * dx + dy * dy; if (d > R * R) continue;
      const i = y * W + x, add = amt * Math.exp(-d / (2 * s2)) / kSum, h = H[i];
      const f = add / (h * 0.3 + add);   // fresh paint sits on top, so its colour dominates
      Ar[i] += (tb.A[0] - Ar[i]) * f; Ag[i] += (tb.A[1] - Ag[i]) * f; Ab[i] += (tb.A[2] - Ab[i]) * f; H[i] = h + add;
    }
    mark(x0, y0, x1, y1);
  }
  // oil has a yield stress: it only slumps where it is steeper than the slump setting
  function relax(cx, cy) {
    const R = nozR() * 3.5, YS = cfg.slump;
    const x0 = Math.max(1, Math.floor(cx - R)), x1 = Math.min(W - 2, Math.ceil(cx + R)), y0 = Math.max(1, Math.floor(cy - R)), y1 = Math.min(Hh - 2, Math.ceil(cy + R));
    const nb = [1, -1, W, -W];
    for (let it = 0; it < 3; it++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x; let h = H[i]; if (h < YS) continue;
      for (let k = 0; k < 4; k++) {
        const n = i + nb[k], diff = h - H[n] - YS; if (diff <= 0) continue;
        const m = diff * 0.2, hn = H[n], f = m / (hn + m);
        Ar[n] += (Ar[i] - Ar[n]) * f; Ag[n] += (Ag[i] - Ag[n]) * f; Ab[n] += (Ab[i] - Ab[n]) * f; H[n] = hn + m; h -= m;
      }
      H[i] = h;
    }
    mark(x0, y0, x1, y1);
  }

  // ---------- knife ----------
  let NB = 0, LD, LAr, LAg, LAb, J, TP, U, perp = null, mdir = null, anchor = null, spd = 0;
  const SP = 0.6;
  const CI = new Int32Array(4), CW = new Float32Array(4);
  function cells(fx, fy) { // bilinear footprint: each blade sample touches 4 cells, so there are no pixel gaps
    const x = Math.floor(fx), y = Math.floor(fy), ax = fx - x, ay = fy - y; let n = 0;
    const put = (cx, cy, w) => { if (cx >= 0 && cy >= 0 && cx < W && cy < Hh && w > 0) { CI[n] = cy * W + cx; CW[n] = w; n++; } };
    put(x, y, (1 - ax) * (1 - ay)); put(x + 1, y, ax * (1 - ay)); put(x, y + 1, (1 - ax) * ay); put(x + 1, y + 1, ax * ay);
    return n;
  }
  function knifeStart() {
    const half = cfg.blade / 2 / S; NB = Math.max(7, Math.ceil(2 * half / SP) + 1);
    LD = new Float32Array(NB); LAr = new Float32Array(NB); LAg = new Float32Array(NB); LAb = new Float32Array(NB);
    J = new Float32Array(NB); TP = new Float32Array(NB); U = new Float32Array(NB);
    let v = 0.5;
    for (let j = 0; j < NB; j++) {
      v += (Math.random() - 0.5) * 0.12; v = Math.min(1, Math.max(0, v)); J[j] = 1 - cfg.streaks / 2 + cfg.streaks * v;
      const u = Math.abs(j - (NB - 1) / 2) / ((NB - 1) / 2); U[j] = u;
      TP[j] = u < 0.82 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (u - 0.82) / 0.18);   // pressure fades at the blade ends
    }
    perp = null; mdir = null; anchor = null; spd = 0;
  }
  function mixInto(i, amt, r, g, b) { const h = H[i], f = amt / (h + amt); Ar[i] += (r - Ar[i]) * f; Ag[i] += (g - Ag[i]) * f; Ab[i] += (b - Ab[i]) * f; H[i] = h + amt; }
  // pr < 1 narrows the working part of the blade towards its centre: used to taper the end of a stroke
  function knifeStep(qx, qy, pr = 1, depMul = 1) {
    const [px, py] = perp, LEAVE = cfg.film, PICK = cfg.pickup, DEP = cfg.release;
    let mx0 = 1e9, my0 = 1e9, mx1 = -1e9, my1 = -1e9;
    for (let j = 0; j < NB; j++) {
      let w = TP[j]; if (pr < 1) w *= Math.min(1, Math.max(0, (pr - U[j]) / 0.18));
      if (w <= 0.001) continue;
      const t = (j - (NB - 1) / 2) * SP, fx = qx + px * t, fy = qy + py * t;
      const n = cells(fx, fy); if (!n) continue;
      for (let k = 0; k < n; k++) {
        const i = CI[k], av = H[i] - LEAVE; if (av <= 0) continue;
        const take = av * PICK * CW[k] * w * pr, l = LD[j], f = take / (l + take);
        LAr[j] += (Ar[i] - LAr[j]) * f; LAg[j] += (Ag[i] - LAg[j]) * f; LAb[j] += (Ab[i] - LAb[j]) * f; LD[j] = l + take; H[i] -= take;
      }
      const dep = Math.min(LD[j], LD[j] * DEP * J[j] * w * depMul);
      if (dep > 1e-5) { for (let k = 0; k < n; k++) mixInto(CI[k], dep * CW[k], LAr[j], LAg[j], LAb[j]); LD[j] -= dep; }
      if (fx < mx0) mx0 = fx; if (fx > mx1) mx1 = fx; if (fy < my0) my0 = fy; if (fy > my1) my1 = fy;
    }
    if (mx1 > -1e9) mark(mx0, my0, mx1 + 1, my1 + 1);
  }
  // lifting off: the blade carries on a little, narrowing to a point; paint left on the knife stays on it
  function knifeLift() {
    if (!perp || !mdir || cfg.taper <= 0) return;
    const len = cfg.taper * Math.min(70, Math.max(16, spd * 0.07)) / S, n = Math.ceil(len / 0.7);
    for (let k = 1; k <= n; k++) { const p = 1 - k / n; knifeStep(last[0] + mdir[0] * len * k / n, last[1] + mdir[1] * len * k / n, p, 1 + 4 * (1 - p)); }
  }

  // ---------- undo ----------
  const undoStack = [];
  function snapshot() {
    if (!undoLimit) return;
    undoStack.push({ H: H.slice(), Ar: Ar.slice(), Ag: Ag.slice(), Ab: Ab.slice() });
    if (undoStack.length > undoLimit) undoStack.shift();
  }
  function undo() {
    const s = undoStack.pop(); if (!s) return false;
    H = s.H; Ar = s.Ar; Ag = s.Ag; Ab = s.Ab; redrawAll(); emit('change', { reason: 'undo' });
    return true;
  }

  // ---------- squeeze level bar ----------
  let cur = null, lvl = null;
  if (options.cursor !== false && canvas.parentElement) {
    const host = canvas.parentElement;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    cur = document.createElement('div');
    cur.setAttribute('aria-hidden', 'true');
    cur.style.cssText = 'position:absolute;left:0;top:0;width:6px;height:40px;border-radius:3px;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .15s;background:#fff;box-shadow:0 0 0 1px rgb(15 23 42/.16),0 2px 6px rgb(0 0 0/.12);z-index:1';
    lvl = document.createElement('div');
    lvl.style.cssText = 'position:absolute;inset:0;transform-origin:50% 100%';
    cur.appendChild(lvl); host.appendChild(cur);
  }
  let sq = 1, cssPos = [0, 0], trail = null;
  function placeCursor() {
    if (!cur) return;
    cur.style.transform = `translate(${canvas.offsetLeft + cssPos[0] - 3}px,${canvas.offsetTop + cssPos[1] - 40 - (cfg.nozzle * size + 16)}px)`;
    lvl.style.transform = `scaleY(${sq})`;
  }
  function showCursor(on) { if (!cur) return; cur.style.opacity = on && tool === 'tube' ? 1 : 0; lvl.style.background = tube.hex; }

  // ---------- input ----------
  let down = false, pos = null, last = null, lastT = 0, fingers = 0, twoAt = 0;
  // On touch the finger hides the nozzle, so paint can land above it, trail behind it on a short string, or sit right under it.
  function readPos(e) {
    const r = canvas.getBoundingClientRect(), fx = e.clientX - r.left, fy = e.clientY - r.top;
    let px = fx, py = fy;
    if (tool === 'tube' && e.pointerType !== 'mouse') {
      const o = cfg.offset;
      if (cfg.nozzleMode === 'above') py -= o;
      else if (cfg.nozzleMode === 'trail') {
        if (!trail) trail = [fx, fy - o];
        else { const dx = fx - trail[0], dy = fy - trail[1], d = Math.hypot(dx, dy); if (d > o) trail = [fx - dx / d * o, fy - dy / d * o]; }
        [px, py] = trail;
      }
    }
    cssPos = [px, py];
    return [px / r.width * W, py / r.height * Hh];
  }
  function onDown(e) {
    if (e.pointerType === 'touch') fingers++;
    if (down && fingers === 2 && options.twoFingerUndo !== false) { down = false; undo(); showCursor(false); twoAt = performance.now(); return; }
    if (down || fingers > 1) return;
    canvas.setPointerCapture(e.pointerId);
    down = true; trail = null; pos = readPos(e); last = pos.slice(); lastT = performance.now();
    snapshot();
    if (tool === 'knife') knifeStart();
    else { kSum = kernelSum(nozR()); sq = 1; placeCursor(); showCursor(true); }
    emit('strokestart', { tool });
  }
  function onMove(e) {
    if (down) { pos = readPos(e); if (tool === 'tube') placeCursor(); }
    else if (e.pointerType === 'mouse' && tool === 'tube') { readPos(e); sq = 1; placeCursor(); showCursor(true); }
  }
  function onUp(e) {
    if (e.pointerType === 'touch') {
      fingers = Math.max(0, fingers - 1);
      if (twoAt && fingers === 0) { if (performance.now() - twoAt < 450) undo(); twoAt = 0; }
    }
    if (!down) return;
    down = false;
    let moved = true;
    if (tool === 'knife') { step(); moved = !!perp; knifeLift(); }
    else if (e.pointerType !== 'mouse') showCursor(false);
    else { sq = 1; placeCursor(); }
    emit('strokeend', { tool, moved });
    emit('change', { reason: 'stroke' });
  }
  const onLeave = () => { if (!down) showCursor(false); };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);

  function step() {
    const now = performance.now(), rdt = (now - lastT) / 1000, dt = Math.min(0.05, rdt); lastT = now;
    const dx = pos[0] - last[0], dy = pos[1] - last[1], dist = Math.hypot(dx, dy);
    if (tool === 'tube') {
      if (sq <= 0) { last = pos.slice(); return; }
      const cap = rate() * cfg.squeeze / (size * size);
      const amt = Math.min(rate() * dt, sq * cap); sq = Math.max(0, sq - amt / cap);
      const n = Math.max(1, Math.ceil(dist / (nozR() * 0.3)));
      for (let k = 1; k <= n; k++) deposit(last[0] + dx * k / n, last[1] + dy * k / n, amt / n, tube);
      relax(pos[0], pos[1]); placeCursor(); last = pos.slice();
      return;
    }
    // knife: the blade's angle follows a "lazy" point trailing behind the pointer, so touch jitter can't twist it
    if (rdt > 0) spd = spd * 0.7 + 0.3 * (dist / Math.max(rdt, 0.004)) * S;
    const LAZY = cfg.steer / S;
    if (!anchor) { anchor = pos.slice(); last = pos.slice(); return; }
    const ax = pos[0] - anchor[0], ay = pos[1] - anchor[1], ad = Math.hypot(ax, ay);
    let target = perp;
    if (ad >= LAZY) {
      anchor = [pos[0] - ax / ad * LAZY, pos[1] - ay / ad * LAZY];
      const ux = ax / ad, uy = ay / ad; mdir = [ux, uy];
      target = [-uy, ux]; if (perp && target[0] * perp[0] + target[1] * perp[1] < 0) target = [-target[0], -target[1]];
    }
    if (!target) { last = pos.slice(); return; }   // not moved far enough yet to know which way the blade faces
    if (dist < 0.3) return;
    const p0 = perp || target, n = Math.max(1, Math.ceil(dist / 0.6));
    for (let k = 1; k <= n; k++) {
      const a = p0[0] + (target[0] - p0[0]) * k / n, b = p0[1] + (target[1] - p0[1]) * k / n, m = Math.hypot(a, b) || 1;
      perp = [a / m, b / m]; knifeStep(last[0] + dx * k / n, last[1] + dy * k / n);
    }
    perp = target; last = pos.slice();
  }

  let raf = 0, alive = true;
  function loop() { if (!alive) return; if (down) step(); render(); raf = requestAnimationFrame(loop); }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => build(true)) : null;

  deriveLook(); build(false); if (ro) ro.observe(canvas); loop();

  const LOOK = new Set(['relief', 'lightAngle', 'lightHeight', 'wrap', 'rounding', 'gloss', 'shine', 'weave', 'canvas']);

  // ---------- public instance ----------
  return {
    /** Current settings (read-only copy). */
    get config() { return Object.assign({}, cfg); },
    get tool() { return tool; },
    get color() { return tube.hex; },
    get size() { return size; },
    get canUndo() { return undoStack.length > 0; },
    /** Change any settings. Unknown keys are ignored. */
    set(partial) {
      let look = false;
      for (const k in partial) {
        if (!(k in DEFAULTS)) continue;
        cfg[k] = typeof DEFAULTS[k] === 'number' ? +partial[k] : partial[k];
        if (LOOK.has(k)) look = true;
        if (k === 'weave') applyWeave();
      }
      if (look) { deriveLook(); redrawAll(); }
      emit('config', Object.assign({}, cfg));
    },
    /** Apply a named preset (or a preset object) on top of DEFAULTS. */
    usePreset(p) { this.set(Object.assign({}, DEFAULTS, typeof p === 'string' ? PRESETS[p] : p)); },
    setTool(t) { tool = t === 'knife' ? 'knife' : 'tube'; if (tool !== 'tube') showCursor(false); },
    setColor(hex) { setTube(hex); },
    setSize(s) { size = Math.max(0.1, +s || 1); },
    undo,
    clear() { snapshot(); for (let i = 0; i < N; i++) { H[i] = 0; Ar[i] = 0; Ag[i] = 0; Ab[i] = 0; } redrawAll(); emit('change', { reason: 'clear' }); },
    /** Export the painting as an image Blob, upscaled to the canvas's display size × scale. */
    toBlob(type = 'image/png', scale = (window.devicePixelRatio || 1)) {
      render();
      const r = canvas.getBoundingClientRect();
      const out = document.createElement('canvas');
      out.width = Math.round(r.width * scale); out.height = Math.round(r.height * scale);
      const o = out.getContext('2d'); o.imageSmoothingQuality = 'high'; o.drawImage(canvas, 0, 0, out.width, out.height);
      return new Promise((res) => out.toBlob(res, type));
    },
    /** Listen for 'strokestart', 'strokeend' ({tool, moved}), 'change' and 'config'. Returns an unsubscribe function. */
    on(type, fn) { (listeners[type] ||= []).push(fn); return () => { listeners[type] = listeners[type].filter((f) => f !== fn); }; },
    /** Stop the loop and remove listeners and the level bar. */
    destroy() {
      alive = false; cancelAnimationFrame(raf); if (ro) ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointercancel', onUp); canvas.removeEventListener('pointerleave', onLeave);
      if (cur) cur.remove();
    },
  };
}

root.Impasto = { createImpasto, DEFAULTS, PRESETS, PALETTE };
})(typeof window !== 'undefined' ? window : globalThis);

// 人像美顏：臉部 478 個特徵點（MediaPipe，書外延伸）定出皮膚範圍 → 雙邊濾波磨皮（第2章 空域濾波：保邊平滑）
// → 提亮/紅潤（第1章 灰階變換曲線）→ 大眼/瘦臉（局部幾何變形，第11章 座標變換的延伸）
import * as C from '../core.js';
import { loadCV, mpTask } from '../libs.js';
import { rgbOf, toCanvas, del } from '../cvutil.js';
let cv;
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const EYE_L = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246], EYE_R = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const BROW_L = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46], BROW_R = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
const P = { smooth: 60, white: 30, rosy: 20, eyes: 20, slim: 20 };
const PRESETS = { 自然: { smooth: 45, white: 20, rosy: 15, eyes: 10, slim: 10 }, 精緻: { smooth: 70, white: 35, rosy: 25, eyes: 25, slim: 25 }, 原圖: { smooth: 0, white: 0, rosy: 0, eyes: 0, slim: 0 } };
const S = { src: null, faces: [], mask: null, smoothL: null, out: null, t: 0 };

async function analyze(cnv) {
  const fl = await mpTask('face', 'IMAGE');
  const r = fl.detect(cnv); const W = cnv.width, H = cnv.height;
  S.faces = (r.faceLandmarks || []).map(lm => lm.map(p => ({ x: p.x * W, y: p.y * H })));
  if (!S.faces.length) return;
  // 皮膚遮罩
  const m = C.canvasOf(W, H), x = m.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  const poly = (pts, fill) => { x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath(); x.fillStyle = fill; x.fill(); };
  let minX = W, minY = H, maxX = 0, maxY = 0;
  for (const f of S.faces) {
    const fw = Math.hypot(f[234].x - f[454].x, f[234].y - f[454].y);
    poly(OVAL.map(i => f[i]), '#fff');
    x.lineWidth = fw * 0.05; x.strokeStyle = '#000'; x.lineJoin = 'round';
    for (const g of [EYE_L, EYE_R, LIPS]) { poly(g.map(i => f[i]), '#000'); x.beginPath(); g.forEach((i, k) => k ? x.lineTo(f[i].x, f[i].y) : x.moveTo(f[i].x, f[i].y)); x.closePath(); x.stroke(); }
    x.lineWidth = fw * 0.06; for (const g of [BROW_L, BROW_R]) { x.beginPath(); g.forEach((i, k) => k ? x.lineTo(f[i].x, f[i].y) : x.moveTo(f[i].x, f[i].y)); x.stroke(); }
    for (const i of OVAL) { minX = Math.min(minX, f[i].x); minY = Math.min(minY, f[i].y); maxX = Math.max(maxX, f[i].x); maxY = Math.max(maxY, f[i].y); }
  }
  const pad = (maxX - minX) * 0.35; S.roi = { x: Math.max(0, minX - pad | 0), y: Math.max(0, minY - pad | 0) }; S.roi.w = Math.min(W, maxX + pad | 0) - S.roi.x; S.roi.h = Math.min(H, maxY + pad | 0) - S.roi.y;
  // 遮罩邊緣柔化
  const mm = rgbOf(cv, m), g = new cv.Mat(); cv.cvtColor(mm, g, cv.COLOR_RGB2GRAY); const k = Math.max(3, (Math.round((maxX - minX) / 18) | 1));
  cv.GaussianBlur(g, g, new cv.Size(k, k), 0); S.mask = new Float32Array(g.data.length); for (let i = 0; i < g.data.length; i++) S.mask[i] = g.data[i] / 255; del(mm, g);
  // 磨皮層：臉部區域縮到 ≤700px 做雙邊濾波（保留邊緣、抹平細紋），再放大
  const R = S.roi; const roi = C.canvasOf(R.w, R.h); roi.getContext('2d').drawImage(cnv, R.x, R.y, R.w, R.h, 0, 0, R.w, R.h);
  const sm = C.cloneCanvas(roi, 700); const a = rgbOf(cv, sm), b = new cv.Mat();
  const sc = sm.width / R.w; cv.bilateralFilter(a, b, 0, 38, Math.max(4, 9 * sc * (R.w / 500)), cv.BORDER_DEFAULT);
  const b2 = new cv.Mat(); cv.bilateralFilter(b, b2, 0, 30, Math.max(3, 6 * sc * (R.w / 500)), cv.BORDER_DEFAULT);
  const smallC = toCanvas(cv, b2); del(a, b, b2);
  const big = C.canvasOf(R.w, R.h), bx = big.getContext('2d'); bx.imageSmoothingQuality = 'high'; bx.drawImage(smallC, 0, 0, R.w, R.h);
  S.smoothL = bx.getImageData(0, 0, R.w, R.h).data;
}
function process() {
  const W = S.src.width, H = S.src.height, out = C.cloneCanvas(S.src);
  if (!S.faces.length) return out;
  const x = out.getContext('2d', { willReadFrequently: true }); const R = S.roi;
  const id = x.getImageData(R.x, R.y, R.w, R.h), d = id.data; const sm = S.smoothL;
  const as = P.smooth / 100 * 0.9, aw = P.white / 100 * 0.45, ar = P.rosy / 100 * 0.14;
  for (let yy = 0; yy < R.h; yy++) for (let xx = 0; xx < R.w; xx++) {
    const m = S.mask[(yy + R.y) * W + xx + R.x]; if (m < 0.004) continue; const i = (yy * R.w + xx) * 4;
    for (let c = 0; c < 3; c++) {
      let v = d[i + c]; const s = sm[i + c];
      v = v + (s - v) * as * m;                                  // 磨皮
      v = v + aw * m * (255 - v) * (v / 255) * 1.2;             // 提亮（亮部多、暗部少，不會發灰）
      if (c === 0) v += ar * m * (255 - v); if (c === 1) v -= ar * m * v * 0.25;   // 紅潤
      d[i + c] = v;
    }
  }
  x.putImageData(id, R.x, R.y);
  if (P.eyes || P.slim) warp(x, W, H);
  return out;
}
// 局部變形（反向映射＋雙線性取樣）
function warp(x, W, H) {
  const ops = [];
  for (const f of S.faces) {
    const fw = Math.hypot(f[234].x - f[454].x, f[234].y - f[454].y);
    if (P.eyes) for (const g of [EYE_L, EYE_R]) {
      const cx = g.reduce((s, i) => s + f[i].x, 0) / g.length, cy = g.reduce((s, i) => s + f[i].y, 0) / g.length;
      const ew = Math.hypot(f[g[0]].x - f[g[8]].x, f[g[0]].y - f[g[8]].y); ops.push({ t: 'mag', cx, cy, r: ew * 1.15, k: P.eyes / 100 * 0.32 });
    }
    if (P.slim) {
      const nose = f[4]; for (const [a, b] of [[132, 58], [361, 288], [172, 136], [397, 365]]) {
        const p = { x: (f[a].x + f[b].x) / 2, y: (f[a].y + f[b].y) / 2 };
        ops.push({ t: 'push', cx: p.x, cy: p.y, r: fw * 0.28, dx: (nose.x - p.x) * P.slim / 100 * 0.11, dy: (nose.y - p.y) * P.slim / 100 * 0.05 });
      }
    }
  }
  for (const o of ops) {
    const x0 = Math.max(0, o.cx - o.r | 0), y0 = Math.max(0, o.cy - o.r | 0), x1 = Math.min(W, o.cx + o.r + 1 | 0), y1 = Math.min(H, o.cy + o.r + 1 | 0);
    const w = x1 - x0, hh = y1 - y0; if (w < 2 || hh < 2) continue;
    const srcD = x.getImageData(x0, y0, w, hh), s = srcD.data, dst = new ImageData(new Uint8ClampedArray(s), w, hh), d = dst.data, r2 = o.r * o.r;
    for (let yy = 0; yy < hh; yy++) for (let xx = 0; xx < w; xx++) {
      const px = xx + x0, py = yy + y0, dx = px - o.cx, dy = py - o.cy, dd = dx * dx + dy * dy; if (dd >= r2) continue;
      let sx, sy;
      if (o.t === 'mag') { const q = 1 - o.k * (1 - dd / r2); sx = o.cx + dx * q; sy = o.cy + dy * q; }
      else { const e = (r2 - dd) / r2, f2 = e * e; sx = px - o.dx * f2; sy = py - o.dy * f2; }
      sx -= x0; sy -= y0; const ix = Math.floor(sx), iy = Math.floor(sy); if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= hh - 1) continue;
      const fx = sx - ix, fy = sy - iy, i00 = (iy * w + ix) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4, o4 = (yy * w + xx) * 4;
      for (let c = 0; c < 3; c++) d[o4 + c] = (s[i00 + c] * (1 - fx) + s[i10 + c] * fx) * (1 - fy) + (s[i01 + c] * (1 - fx) + s[i11 + c] * fx) * fy;
    }
    x.putImageData(dst, x0, y0);
  }
}
function apply() { S.out = process(); C.show(S.out); C.compare(S.src); }
let raf = 0;
function schedule() { cancelAnimationFrame(raf); raf = requestAnimationFrame(apply); }
function ui() {
  const sl = {};
  const mk = (k, label) => (sl[k] = C.slider(label, 0, 100, P[k], v => { P[k] = v; schedule(); }));
  const pre = C.h('div', { class: 'chips' }, Object.keys(PRESETS).map(n => C.h('button', { class: 'chip2', onclick: () => { Object.assign(P, PRESETS[n]); for (const k in sl) sl[k].set(P[k]); schedule(); } }, n)));
  C.setPanel(
    C.h('div', { class: 'sec' }, C.h('h3', {}, '一鍵風格'), pre),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '細部調整', C.h('small', {}, `偵測到 ${S.faces.length} 張臉`)),
      mk('smooth', '磨皮'), mk('white', '提亮'), mk('rosy', '紅潤'), mk('eyes', '大眼'), mk('slim', '瘦臉')),
    C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri full', onclick: () => C.keep(S.out, 'portrait', '美顏') }, '儲存照片')),
    C.h('p', { class: 'tiny' }, '拖曳畫面中間的線，比較原圖與美顏後。只會修飾臉部皮膚，背景、眼睛、嘴唇和頭髮保持清晰。'));
}
export default {
  id: 'portrait', name: '人像', chip: '人像美顏', camera: 'user',
  samples: [{ src: 'samples/portrait_1.jpg', label: '人像 1' }, { src: 'samples/portrait_2.jpg', label: '人像 2' }, { src: 'samples/portrait_3.jpg', label: '人像 3' }],
  chapters: '第 2 章 空域濾波（雙邊濾波＝保留邊緣的平滑，用來磨皮）、第 1 章 灰階變換曲線（提亮）、第 11 章 座標變換（大眼/瘦臉的局部變形）。臉部 478 個特徵點用 Google MediaPipe Face Landmarker（書外延伸，書上沒有人臉章節）。',
  help: `<p>自動找到臉（可以多人），只修飾皮膚：磨皮、提亮、紅潤，還有大眼、瘦臉。眼睛、眉毛、嘴唇會被保護不糊掉。</p><ul><li>按快門開前鏡頭自拍，拍下後就能調整。</li><li>「一鍵風格」快速套用，再用滑桿微調。</li><li>拖曳畫面中間的線比較前後差異。</li></ul>`,
  async enter() { cv = await C.busy('載入影像引擎…', () => loadCV()); await C.busy('載入人臉模型…', () => mpTask('face', 'IMAGE')); },
  leave() { cancelAnimationFrame(raf); },
  async onPhoto(cnv) {
    S.src = cnv; C.show(cnv); C.setHud();
    await C.busy('找臉、建立皮膚遮罩…', async () => { await C.nextFrame(); await analyze(cnv); });
    if (!S.faces.length) {
      C.compare(null); S.out = cnv;
      C.setHud(C.pill('這張照片裡沒有找到臉', 'warn'));
      C.setPanel(C.h('p', { class: 'muted' }, '人像模式需要清楚的正面或側面人臉（臉不要太小、不要被遮住）。可以換一張，或按「範例」看效果。'));
      return;
    }
    apply(); ui(); C.setHud(C.pill(`✓ 偵測到 ${S.faces.length} 張臉`, 'ok'));
  },
  async liveStart() { S.vid = await mpTask('face', 'VIDEO'); C.setPanel(C.h('p', { class: 'muted' }, '對準臉後按快門，拍下後就能調整磨皮、提亮、大眼、瘦臉。')); },
  async liveFrame(v, t) {
    const r = S.vid.detectForVideo(v, t); const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height);
    const n = r.faceLandmarks?.length || 0;
    for (const lm of r.faceLandmarks || []) {
      x.beginPath(); OVAL.forEach((i, k) => { const p = lm[i]; const px = (C.video.classList.contains('mirror') ? 1 - p.x : p.x) * o.width, py = p.y * o.height; k ? x.lineTo(px, py) : x.moveTo(px, py); });
      x.closePath(); x.strokeStyle = 'rgba(255,210,63,.8)'; x.lineWidth = Math.max(2, o.width / 300); x.setLineDash([8, 8]); x.stroke(); x.setLineDash([]);
    }
    C.setHud(C.pill(n ? `✓ 偵測到 ${n} 張臉，按快門拍下` : '把臉放進畫面…', n ? 'ok' : ''));
  },
};

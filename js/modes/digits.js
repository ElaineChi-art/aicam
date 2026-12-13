// 手寫數字：第7、19章 CNN（網路結構照書：conv5×5×32→pool→conv5×5×32→pool→FC1024→FC10；權重用完整 MNIST＋資料增強訓練，MNIST 測試 99.52%）
// 產品化：一次寫一整串數字 → 連通元件切成一個個數字（第5章分割的方法）→ 每個數字照 MNIST 的方式置中成 28×28 → 一次辨識
import * as C from '../core.js';
import { loadCV, loadORT, onnx } from '../libs.js';
import { grayOf, del } from '../cvutil.js';
let cv, ort, sess;
const S = { pad: null, ctx: null, last: null, drawn: false, t: 0, res: null };
const UNSURE = 0.7;

// 灰階圖 → 一組 28×28（白底黑字）＋位置
function segmentDigits(g) {
  const W = g.cols, H = g.rows, d = g.data; const border = [];
  for (let x = 0; x < W; x++) border.push(d[x], d[(H - 1) * W + x]); for (let y = 0; y < H; y++) border.push(d[y * W], d[y * W + W - 1]);
  border.sort((a, b) => a - b); const inv = border[border.length >> 1] < 128;
  const ink = new cv.Mat(H, W, cv.CV_8UC1); for (let i = 0; i < W * H; i++) ink.data[i] = inv ? d[i] : 255 - d[i];
  if (Math.min(W, H) > 60) cv.GaussianBlur(ink, ink, new cv.Size(3, 3), 0);
  const tmp = new cv.Mat(); let t = cv.threshold(ink, tmp, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU); t = Math.max(t, 40);
  const mask = new cv.Mat(); cv.threshold(ink, mask, t, 255, cv.THRESH_BINARY);
  const lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat(); const n = cv.connectedComponentsWithStats(mask, lab, st, ce, 8, cv.CV_32S);
  const comps = []; let amax = 0;
  for (let i = 1; i < n; i++) { const s = st.data32S.slice(i * 5, i * 5 + 5); comps.push({ id: i, x: s[0], y: s[1], w: s[2], h: s[3], a: s[4] }); amax = Math.max(amax, s[4]); }
  const keep = comps.filter(c => c.a >= Math.max(4, amax * 0.04) && c.h > H * 0.04);
  // x 範圍重疊的元件合成同一個數字（例如 5 的上橫、斷掉的 4）
  keep.sort((a, b) => a.x - b.x); const groups = [];
  for (const c of keep) {
    const g2 = groups.find(g => Math.min(g.x1, c.x + c.w) - Math.max(g.x0, c.x) > 0.35 * Math.min(c.w, g.x1 - g.x0));
    if (g2) { g2.ids.push(c.id); g2.x0 = Math.min(g2.x0, c.x); g2.x1 = Math.max(g2.x1, c.x + c.w); g2.y0 = Math.min(g2.y0, c.y); g2.y1 = Math.max(g2.y1, c.y + c.h); g2.a += c.a; }
    else groups.push({ ids: [c.id], x0: c.x, x1: c.x + c.w, y0: c.y, y1: c.y + c.h, a: c.a });
  }
  const big = Math.max(0, ...groups.map(g => g.y1 - g.y0)); const out = [];
  for (const g of groups.filter(g => (g.y1 - g.y0) > big * 0.3).sort((a, b) => a.x0 - b.x0)) {
    const w = g.x1 - g.x0, h = g.y1 - g.y0, crop = new cv.Mat(h, w, cv.CV_32FC1); let mx = 1; const L = lab.data32S, ids = new Set(g.ids);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y + g.y0) * W + x + g.x0; const v = ids.has(L[i]) ? ink.data[i] : 0; crop.data32F[y * w + x] = v; if (v > mx) mx = v; }
    const s = 20 / Math.max(w, h), nw = Math.max(1, Math.round(w * s)), nh = Math.max(1, Math.round(h * s)); const r = new cv.Mat(); cv.resize(crop, r, new cv.Size(nw, nh), 0, 0, cv.INTER_AREA);
    const o = new Float32Array(784), oy = (28 - nh) >> 1, ox = (28 - nw) >> 1; let m00 = 0, m10 = 0, m01 = 0;
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) { const v = r.data32F[y * nw + x] / mx * 255; o[(y + oy) * 28 + x + ox] = v; m00 += v; m10 += v * (x + ox); m01 += v * (y + oy); }
    // 依重心置中（MNIST 的作法）
    const dx = m00 ? Math.round(14 - m10 / m00) : 0, dy = m00 ? Math.round(14 - m01 / m00) : 0; const o2 = new Float32Array(784).fill(255);
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) { const sx = x - dx, sy = y - dy; if (sx >= 0 && sy >= 0 && sx < 28 && sy < 28) o2[y * 28 + x] = 255 - Math.min(255, o[sy * 28 + sx]); }
    out.push({ img: o2, box: { x: g.x0, y: g.y0, w, h } }); del(crop, r);
  }
  del(ink, tmp, mask, lab, st, ce); return out;
}
async function recognize(cnv) {
  const g = grayOf(cv, cnv); const digs = segmentDigits(g); g.delete(); if (!digs.length) return [];
  const x = new Float32Array(digs.length * 784); digs.forEach((d, i) => { for (let k = 0; k < 784; k++) x[i * 784 + k] = d.img[k] / 255; });
  const r = await sess.run({ x: new ort.Tensor('float32', x, [digs.length, 28, 28, 1]) }); const p = r.y.data;
  return digs.map((d, i) => { const pr = Array.from(p.slice(i * 10, i * 10 + 10)); const top = pr.map((v, k) => [k, v]).sort((a, b) => b[1] - a[1]).slice(0, 3); return { ...d, top }; });
}
function seenCanvas(img) { const c = C.canvasOf(28, 28), id = new ImageData(28, 28); for (let i = 0; i < 784; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = img[i]; id.data[i * 4 + 3] = 255; } c.getContext('2d').putImageData(id, 0, 0); c.style.cssText = 'width:42px;height:42px;image-rendering:pixelated;border-radius:6px;display:block;margin:0 auto 4px'; return c; }
function results(res, el) {
  el.innerHTML = '';
  if (!res.length) { el.append(C.h('p', { class: 'muted' }, '還沒有寫字。用手指或滑鼠在白板上寫數字（可以一次寫好幾個）。')); return; }
  const num = res.map(r => r.top[0][0]).join(''); const unsure = res.filter(r => r.top[0][1] < UNSURE).length;
  el.append(C.h('div', { class: 'card' }, C.h('div', { class: 'big-result' }, num, unsure ? C.h('small', { class: 'warn', style: { fontSize: '13px' } }, `有 ${unsure} 個字不太確定`) : C.h('small', { class: 'ok', style: { fontSize: '13px' } }, '✓')),
    C.h('div', { class: 'chars', style: { marginTop: '10px', flexWrap: 'wrap' } }, res.map(r => C.h('div', { class: 'c' + (r.top[0][1] < UNSURE ? ' low' : ''), style: { minWidth: '64px', flex: '0 0 auto', padding: '6px' } }, seenCanvas(r.img),
      C.h('b', {}, r.top[0][0]), C.h('small', {}, Math.round(r.top[0][1] * 100) + '%'), C.h('small', { style: { display: 'block', color: 'var(--t3)' } }, r.top.slice(1).map(t => `${t[0]}：${Math.round(t[1] * 100)}%`).join("・"))))),
    C.h('p', { class: 'tiny', style: { margin: '8px 0 0' } }, '每格上方是 AI 實際看到的 28×28 圖；下方灰字是第 2、3 名。')));
}
function padUI(autoDemo = false) {
  C.hideView(); C.setHud(C.pill('用手指或滑鼠在白板上寫數字，寫完會自動辨識'));
  const pad = C.h('canvas', { class: 'pad', width: 840, height: 420, style: { aspectRatio: '2 / 1', maxWidth: '100%' } }); S.pad = pad; const x = pad.getContext('2d'); S.ctx = x;
  x.fillStyle = '#fff'; x.fillRect(0, 0, 840, 420); x.lineCap = x.lineJoin = 'round'; x.lineWidth = 26; x.strokeStyle = '#111';
  const pos = e => { const r = pad.getBoundingClientRect(); return { x: (e.clientX - r.left) * 840 / r.width, y: (e.clientY - r.top) * 420 / r.height }; };
  pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); S.last = pos(e); x.beginPath(); x.arc(S.last.x, S.last.y, 13, 0, 7); x.fillStyle = '#111'; x.fill(); clearTimeout(S.t); });
  pad.addEventListener('pointermove', e => { if (!S.last) return; const p = pos(e); x.beginPath(); x.moveTo(S.last.x, S.last.y); x.lineTo(p.x, p.y); x.stroke(); S.last = p; S.drawn = true; });
  const up = () => { if (!S.last) return; S.last = null; S.drawn = true; clearTimeout(S.t); S.t = setTimeout(go, 450); };
  pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
  const out = C.h('div', { id: 'digitOut' });
  const go = async () => { S.res = await recognize(pad); results(S.res, out); C.setHud(C.pill(S.res.length ? '讀到：' + S.res.map(r => r.top[0][0]).join('') : '用手指或滑鼠在白板上寫數字，寫完會自動辨識', S.res.length ? 'ok' : '')); };
  C.$('#padWrap')?.remove(); C.stage.append(C.h('div', { id: 'padWrap', class: 'pad-wrap' }, pad));
  C.setPanel(C.h('div', { class: 'sec' }, C.h('div', { class: 'btns' }, C.h('button', { class: 'btn full', onclick: () => { x.fillStyle = '#fff'; x.fillRect(0, 0, 840, 420); S.res = []; results([], out); } }, '清除白板'),
      C.h('button', { class: 'btn full', onclick: () => demo(x).then(go) }, '示範筆跡'))), C.h('div', { class: 'sec' }, out));
  results([], out);
  if (autoDemo) setTimeout(() => demo(x).then(go), 300);   // 第一次進來自動示範一次，馬上看得到效果
}
async function demo(x) {   // 用手寫風字型寫一串數字（示範用）
  x.fillStyle = '#fff'; x.fillRect(0, 0, 840, 420); x.fillStyle = '#111';
  const s = String(Math.floor(1000 + Math.random() * 9000)); x.font = `230px "Bradley Hand","Segoe Print","Comic Sans MS","Chalkboard SE",cursive`; x.textBaseline = 'middle';
  const gap = 46, ws = [...s].map(ch => x.measureText(ch).width), tot = ws.reduce((a, b) => a + b, 0) + gap * (s.length - 1);   // 一個字一個字寫、中間留空，才不會黏在一起
  let px = (840 - tot) / 2; [...s].forEach((ch, i) => { x.save(); x.translate(px + ws[i] / 2, 220); x.rotate((Math.random() - 0.5) * 0.12); x.fillText(ch, -ws[i] / 2, 0); x.restore(); px += ws[i] + gap; });
}
export default {
  id: 'digits', name: '數字', chip: '手寫數字辨識', camera: 'environment', mirror: false, noAutoSample: true,
  samples: [{ src: 'samples/digits_paper.jpg', label: '紙上的手寫數字' }],
  chapters: '第 7 章 CNN 原理、第 19 章 手寫數字辨識（網路結構完全照書；權重是本機版用完整 MNIST 6 萬張＋資料增強訓練的，MNIST 測試 99.52%，轉成 ONNX 在瀏覽器執行）；第 5 章 連通元件分割（一次切出多個數字）。',
  help: `<p>在白板上用手指寫數字，AI 會一個一個認出來（可以一次寫一整串，例如電話號碼）。也可以拍一張紙上寫的數字。</p><ul><li>每個數字下方有信心度；低於 70% 會標橘色。</li><li>數字之間留一點空隙，辨識最準。</li></ul>`,
  async enter() { await C.busy('載入手寫數字模型…', async () => { [cv, ort] = await Promise.all([loadCV(), loadORT()]); sess = await onnx('digits.onnx'); }); padUI(!S.demoed); S.demoed = true; },
  leave() { C.$('#padWrap')?.remove(); },
  async onPhoto(cnv) {
    C.$('#padWrap')?.remove(); C.show(cnv); const res = await C.busy('切出數字並辨識…', () => recognize(C.cloneCanvas(cnv, 1200)));
    const s = cnv.width / Math.min(cnv.width, 1200 * cnv.width / Math.max(cnv.width, cnv.height)); const o = C.overlay.getContext('2d'); o.lineWidth = Math.max(3, cnv.width / 300);
    o.font = `700 ${Math.max(20, cnv.width / 20)}px ${C.FONT}`;
    for (const r of res) { const b = r.box; o.strokeStyle = r.top[0][1] < UNSURE ? '#ffb347' : '#5be3a0'; o.strokeRect(b.x * s, b.y * s, b.w * s, b.h * s); o.fillStyle = o.strokeStyle; o.fillText(r.top[0][0], b.x * s, b.y * s - 8); }
    const out = C.h('div'); results(res, out);
    C.setHud(C.pill(res.length ? '讀到：' + res.map(r => r.top[0][0]).join('') : '沒有找到數字', res.length ? 'ok' : 'warn'));
    C.setPanel(C.h('div', { class: 'sec' }, C.h('button', { class: 'btn full', onclick: padUI }, '← 回到手寫白板')), C.h('div', { class: 'sec' }, out));
  },
};

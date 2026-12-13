// 實驗室：行車輔助（第4章 霍夫直線找車道＋第17章 YOLO 找車）、移動偵測監視器（第13章 背景相減）
import * as C from '../core.js';
import { loadCV, url } from '../libs.js';
import { rgbOf, del } from '../cvutil.js';
import { detect, drawBoxes, counts, ZH } from '../yolo.js';
let cv;
const S = { sub: 'lane', src: null, vid: false, mog: null, loop: 0, events: [], lastMove: 0, api: null, frameC: null };

// ---------- 車道偵測（書 4.1：顏色選擇＋ROI→Canny→HoughLinesP） ----------
function lanes(cnv) {
  const sc = Math.min(1, 960 / cnv.width), small = C.cloneCanvas(cnv, 960), W = small.width, H = small.height;
  const rgb = rgbOf(cv, small), hls = new cv.Mat(); cv.cvtColor(rgb, hls, cv.COLOR_RGB2HLS);
  const m = new cv.Mat(H, W, cv.CV_8UC1), d = hls.data;
  for (let i = 0; i < W * H; i++) { const h = d[i * 3], l = d[i * 3 + 1], s = d[i * 3 + 2]; m.data[i] = (l > 190 || (h >= 10 && h <= 40 && s > 90 && l > 90)) ? 255 : 0; }   // 白線、黃線
  const roi = cv.Mat.zeros(H, W, cv.CV_8UC1); const pts = cv.matFromArray(4, 1, cv.CV_32SC2, [W * 0.05, H, W * 0.45, H * 0.58, W * 0.55, H * 0.58, W * 0.95, H].map(Math.round));
  const mv = new cv.MatVector(); mv.push_back(pts); cv.fillPoly(roi, mv, new cv.Scalar(255)); cv.bitwise_and(m, roi, m);
  const e = new cv.Mat(); cv.GaussianBlur(m, m, new cv.Size(5, 5), 0); cv.Canny(m, e, 50, 150);
  const L = new cv.Mat(); cv.HoughLinesP(e, L, 1, Math.PI / 180, 20, Math.round(W / 40), Math.round(W / 4));
  const sides = { l: [], r: [] };
  for (let i = 0; i < L.rows; i++) {
    const [x1, y1, x2, y2] = L.data32S.slice(i * 4, i * 4 + 4); if (x1 === x2) continue; const k = (y2 - y1) / (x2 - x1), len = Math.hypot(x2 - x1, y2 - y1);
    if (Math.abs(k) < 0.4 || Math.abs(k) > 3) continue; const b = y1 - k * x1;
    if (k < 0 && Math.max(x1, x2) < W * 0.6) sides.l.push([k, b, len]); else if (k > 0 && Math.min(x1, x2) > W * 0.4) sides.r.push([k, b, len]);
  }
  const avg = a => { if (!a.length) return null; let t = 0, k = 0, b = 0; for (const [kk, bb, w] of a) { k += kk * w; b += bb * w; t += w; } k /= t; b /= t; const y1 = H, y2 = H * 0.62; return [(y1 - b) / k / sc, y1 / sc, (y2 - b) / k / sc, y2 / sc]; };
  const res = { left: avg(sides.l), right: avg(sides.r), n: L.rows };
  del(rgb, hls, m, roi, pts, e, L); mv.delete(); return res;
}
function drawLanes(x, ln, W, H, mirror = false) {
  const f = v => mirror ? W - v : v;
  if (ln.left && ln.right) {
    x.fillStyle = 'rgba(91,227,160,.28)'; x.beginPath(); x.moveTo(f(ln.left[0]), ln.left[1]); x.lineTo(f(ln.left[2]), ln.left[3]); x.lineTo(f(ln.right[2]), ln.right[3]); x.lineTo(f(ln.right[0]), ln.right[1]); x.closePath(); x.fill();
  }
  x.lineWidth = Math.max(4, W / 120); x.lineCap = 'round';
  for (const s of [ln.left, ln.right]) if (s) { x.strokeStyle = '#ffd23f'; x.beginPath(); x.moveTo(f(s[0]), s[1]); x.lineTo(f(s[2]), s[3]); x.stroke(); }
}
function laneMsg(ln, W) {
  if (!ln.left || !ln.right) return ['只找到' + (ln.left ? '左' : ln.right ? '右' : '0 ') + '條車道線', 'warn'];
  const mid = (ln.left[0] + ln.right[0]) / 2, off = (W / 2 - mid) / (ln.right[0] - ln.left[0]);
  if (Math.abs(off) < 0.12) return ['✓ 車在車道中央', 'ok'];
  return [`⚠ 偏${off > 0 ? '右' : '左'} ${Math.round(Math.abs(off) * 100)}%`, 'warn'];
}
async function lanePhoto(cnv) {
  C.show(cnv); const r = await C.busy('找車道線與車輛…', async () => { await C.nextFrame(); const ln = lanes(cnv); const y = await detect(cnv, 's', 0.35); return { ln, y }; });
  const x = C.overlay.getContext('2d'); drawLanes(x, r.ln, cnv.width, cnv.height);
  const cars = r.y.boxes.filter(b => [1, 2, 3, 5, 7, 0].includes(b.cls)); drawBoxes(x, cars, cnv.width, cnv.height, { scale: 0.8 });
  const [msg, cls] = laneMsg(r.ln, cnv.width); const cs = counts(cars).map(([k, n]) => `${ZH[k]} ${n}`).join('、');
  C.setHud(C.pill(msg, cls), C.pill(cs ? '前方：' + cs : '前方沒有車輛'));
  S.lastLane = { cnv, r, cars };
  laneUI();
}
function laneUI() {
  C.setPanel(C.h('div', { class: 'sec' }, subSeg()),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '行車輔助'), C.h('div', { class: 'card' }, C.h('p', { class: 'muted', style: { margin: 0 } }, '黃線＝偵測到的車道線、綠色＝目前車道、方框＝車輛與行人。把手機架在擋風玻璃前、按快門開鏡頭就能即時顯示。'),
      C.h('p', { class: 'tiny', style: { margin: '6px 0 0' } }, '這是教學示範，不能取代駕駛注意力；彎道、雨夜、標線不清楚時會找不到。'))),
    S.lastLane ? C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri full', onclick: () => { const c = C.cloneCanvas(S.lastLane.cnv), x = c.getContext('2d'); drawLanes(x, S.lastLane.r.ln, c.width, c.height); drawBoxes(x, S.lastLane.cars, c.width, c.height, { scale: .8 }); C.keep(c, 'lab', '行車輔助'); } }, '儲存結果')) : null);
}
// ---------- 移動偵測（書 13.2 背景差分：KNN/MOG 背景模型→二值化→形態學→輪廓） ----------
function motionInit() { del(S.mog); S.mog = new cv.BackgroundSubtractorMOG2(300, 24, true); S.events = []; S.frameN = 0; }
function motionStep(src, W, H, mirror) {
  const sw = 320, sh = Math.round(H * sw / W); S.frameC ||= C.canvasOf(sw, sh); if (S.frameC.height !== sh) { S.frameC.width = sw; S.frameC.height = sh; }
  const fx = S.frameC.getContext('2d', { willReadFrequently: true }); fx.drawImage(src, 0, 0, sw, sh);
  const fr = cv.matFromImageData(fx.getImageData(0, 0, sw, sh)), fg = new cv.Mat(); S.mog.apply(fr, fg); S.frameN++;
  cv.threshold(fg, fg, 200, 255, cv.THRESH_BINARY);   // 去掉陰影（灰色 127）
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3)); cv.morphologyEx(fg, fg, cv.MORPH_OPEN, k); cv.dilate(fg, fg, k, new cv.Point(-1, -1), 3);
  const cs = new cv.MatVector(), hi = new cv.Mat(); cv.findContours(fg, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE); const boxes = [];
  for (let i = 0; i < cs.size(); i++) { const c = cs.get(i); if (cv.contourArea(c) > sw * sh * 0.0025) { const r = cv.boundingRect(c); boxes.push({ x: r.x * W / sw, y: r.y * H / sh, w: r.width * W / sw, h: r.height * H / sh }); } c.delete(); }
  del(fr, fg, k, hi); cs.delete();
  const o = C.overlay, x = o.getContext('2d'); if (o.width !== W) { o.width = W; o.height = H; } x.clearRect(0, 0, W, H);
  if (S.frameN < 15) { C.setHud(C.pill('學習背景中…')); return; }
  x.lineWidth = Math.max(3, W / 200); x.strokeStyle = '#ff453a';
  for (const b of boxes) { const bx = mirror ? W - b.x - b.w : b.x; x.strokeRect(bx, b.y, b.w, b.h); }
  const t = performance.now();
  if (boxes.length && t - S.lastMove > 3000) { S.lastMove = t; S.events.unshift({ time: new Date().toLocaleTimeString('zh-TW', { hour12: false }), n: boxes.length, at: src.currentTime }); S.events.length = Math.min(S.events.length, 50); renderEvents(); }
  C.setHud(C.pill(boxes.length ? `● 偵測到 ${boxes.length} 個移動物體` : '畫面靜止', boxes.length ? 'bad' : 'ok'));
}
function renderEvents() {
  const el = C.$('#motionLog'); if (!el) return; el.innerHTML = '';
  if (!S.events.length) { el.append(C.h('p', { class: 'tiny' }, '還沒有移動事件。')); return; }
  for (const e of S.events.slice(0, 20)) el.append(C.h('div', { class: 'li' }, C.h('span', {}, '🔴 有東西在動'), C.h('small', {}, `${e.time}${e.at != null && !C.camera.stream ? `（影片 ${e.at.toFixed(1)} 秒）` : ''}・${e.n} 個`)));
}
function motionUI() {
  C.setPanel(C.h('div', { class: 'sec' }, subSeg()),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '移動偵測監視器'), C.h('div', { class: 'btns' },
      C.h('button', { class: 'btn full', onclick: () => playVideo(url('samples/walk.mp4')) }, '▶︎ 範例影片'),
      C.h('button', { class: 'btn full', onclick: () => S.api.pickFile('video/*') }, '選影片'),
      C.h('button', { class: 'btn pri full', onclick: () => { stopVideo(); S.api.startLive(); } }, '開鏡頭監看')),
      C.h('p', { class: 'tiny' }, '把手機固定不動，畫面中有人或東西移動就會用紅框標出並記錄時間。前幾秒在學習背景。')),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '事件紀錄'), C.h('div', { class: 'list', id: 'motionLog' })));
  renderEvents();
}
async function playVideo(src) {
  await S.api.stopLive(); stopVideo(); C.hideView(); motionInit();
  const v = C.video; v.srcObject = null; v.src = src; v.loop = true; v.muted = true; v.classList.add('on'); v.classList.remove('mirror');
  await v.play().catch(() => {}); if (!v.videoWidth) await new Promise(r => v.addEventListener('loadedmetadata', r, { once: true }));
  S.vid = true; motionUI();
  const tick = () => { if (!S.vid) return; if (v.readyState >= 2 && !v.paused) motionStep(v, v.videoWidth, v.videoHeight, false); S.loop = requestAnimationFrame(tick); };
  S.loop = requestAnimationFrame(tick);
}
function stopVideo() { if (!S.vid) return; S.vid = false; cancelAnimationFrame(S.loop); const v = C.video; v.pause(); v.removeAttribute('src'); v.load(); v.classList.remove('on'); C.clearOverlay(); }
function subSeg() { return C.seg([['lane', '🚗 行車輔助'], ['motion', '📹 移動偵測']], S.sub, async k => { S.sub = k; await S.api.stopLive(); stopVideo(); C.setHud(); if (k === 'lane') { S.lastLane = null; await S.api.loadSample(0); } else { C.hideView(); motionUI(); playVideo(url('samples/walk.mp4')); } }); }

export default {
  id: 'lab', name: '實驗室', chip: '行車輔助・移動偵測', camera: 'environment', mirror: false, accept: 'image/*,video/*',
  samples: [{ src: 'samples/road_1.jpg', label: '公路 1' }, { src: 'samples/road_2.jpg', label: '公路 2' }, { src: 'samples/road_3.jpg', label: '行車紀錄器' }],
  chapters: '第 4 章 霍夫變換：顏色選擇＋感興趣區域→Canny→HoughLinesP 找車道線（書上用的正是這組 Udacity 公路照片）；第 17 章 YOLO 找車輛行人；第 13 章 運動物件偵測：背景差分（OpenCV 的 MOG2 背景模型）＋形態學去雜點＋輪廓外框。',
  help: `<p>兩個實驗功能：</p><ul><li><b>行車輔助</b>：在行車畫面上找出車道線、判斷車子是否偏離車道中央，並框出前方車輛與行人。</li><li><b>移動偵測</b>：把手機當監視器，畫面中有東西移動就框出來並記錄時間；也可以分析一段影片。</li></ul>`,
  get noAutoSample() { return S.sub === 'motion'; },
  async enter(api) { S.api = api; cv = await C.busy('載入影像引擎…', () => loadCV()); if (S.sub === 'motion') { motionUI(); playVideo(url('samples/walk.mp4')); } },
  leave() { stopVideo(); del(S.mog); S.mog = null; },
  async onPhoto(cnv) { if (S.sub !== 'lane') { S.sub = 'lane'; stopVideo(); } await lanePhoto(cnv); },
  async onVideo(file) { S.sub = 'motion'; await playVideo(URL.createObjectURL(file)); },
  async liveStart() { if (S.sub === 'motion') { motionInit(); motionUI(); } else { await C.busy('載入即時模型…', () => detect(C.canvasOf(64, 64), 'nano', .9)); laneUI(); } },
  async liveFrame(v) {
    const W = v.videoWidth, H = v.videoHeight;
    if (S.sub === 'motion') return motionStep(v, W, H, C.video.classList.contains('mirror'));
    const f = C.grabFrame(false); const ln = lanes(f); const y = await detect(f, 'nano', 0.35);
    const x = C.overlay.getContext('2d'); x.clearRect(0, 0, W, H); drawLanes(x, ln, W, H); drawBoxes(x, y.boxes.filter(b => [0, 1, 2, 3, 5, 7].includes(b.cls)), W, H, { scale: .8 });
    const [msg, cls] = laneMsg(ln, W); C.setHud(C.pill(msg, cls));
  },
};

// 車牌辨識（書第5章＋第20章，網頁版）
// 由本機 Python 版 lpr_local.py / plate_ocr.py 逐行移植：
//   藍色像素統計定位（5.3）→ 透視拉正 440×140 → 「白色程度」Otsu 二值化 → GA36 國標 7 字格版型比對切字 → 三個字元 CNN（自己訓練，轉 ONNX）
// 瀏覽器與 Node 都能跑（cv＝OpenCV.js、ort＝onnxruntime-web 由外部傳入）
export const PROV = '京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼';
export const PROV_TW = '京津滬渝冀豫雲遼黑湘皖魯新蘇浙贛鄂桂甘晉蒙陝吉閩貴粵青藏川寧瓊';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ALNUM = '0123456789' + LETTERS;
const CLASSES = { prov: [...PROV], letter: [...LETTERS], alnum: [...ALNUM] };
const GA36_X = [15.5, 72.5, 151.5, 208.5, 265.5, 322.5, 379.5];
let cv, ort, S = {};

export async function initPlate(deps) {
  cv = deps.cv; ort = deps.ort;
  for (const k of ['prov', 'letter', 'alnum']) {
    if (!S[k]) S[k] = await ort.InferenceSession.create(deps.modelBase + `plate_${k}.onnx`, { executionProviders: ['wasm'] });
  }
}

// ---------- 小工具 ----------
function hsvOf(rgb) { const h = new cv.Mat(); cv.cvtColor(rgb, h, cv.COLOR_RGB2HSV); return h; }
function inRange(hsv, lo, hi) {
  const m = new cv.Mat(hsv.rows, hsv.cols, cv.CV_8UC1), d = hsv.data, o = m.data;
  for (let i = 0, j = 0; i < o.length; i++, j += 3)
    o[i] = (d[j] >= lo[0] && d[j] <= hi[0] && d[j + 1] >= lo[1] && d[j + 1] <= hi[1] && d[j + 2] >= lo[2] && d[j + 2] <= hi[2]) ? 255 : 0;
  return m;
}
function morph(src, op, kw, kh) {
  const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(kw, kh ?? kw)), dst = new cv.Mat();
  cv.morphologyEx(src, dst, op, k, new cv.Point(-1, -1), 1, cv.BORDER_CONSTANT, cv.morphologyDefaultBorderValue()); k.delete(); return dst;
}
function median(arr) { const a = Array.from(arr).sort((x, y) => x - y), n = a.length; return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2; }
function order(pts) {   // 左上、右上、右下、左下
  const s = pts.map(p => p.x + p.y), d = pts.map(p => p.y - p.x);
  const am = a => a.indexOf(Math.min(...a)), ax = a => a.indexOf(Math.max(...a));
  return [pts[am(s)], pts[am(d)], pts[ax(s)], pts[ax(d)]];
}
function ccStats(bin) {   // connectedComponentsWithStats → {n, labels(Int32Array), st:[[x,y,w,h,a]...]}
  const lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat();
  const n = cv.connectedComponentsWithStats(bin, lab, st, ce, 8, cv.CV_32S);
  const stats = []; for (let i = 0; i < n; i++) stats.push(Array.from(st.data32S.slice(i * 5, i * 5 + 5)));
  const L = new Int32Array(lab.data32S); lab.delete(); st.delete(); ce.delete();
  return { n, labels: L, st: stats };
}
function minAreaQuad(pointsMat) {
  const r = cv.minAreaRect(pointsMat);
  return order(cv.RotatedRect.points(r).map(p => ({ x: p.x, y: p.y })));
}
function warpTo(rgb, quad, W = 440, H = 140) {
  const src = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap(p => [p.x, p.y]));
  const dst = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W, 0, W, H, 0, H]);
  const M = cv.getPerspectiveTransform(src, dst), out = new cv.Mat();
  cv.warpPerspective(rgb, out, M, new cv.Size(W, H)); src.delete(); dst.delete(); M.delete(); return out;
}

// ---------- 定位：藍色車牌 ----------
function locate(rgb, topk = 3) {
  const hsv = hsvOf(rgb), H0 = hsv.rows, W0 = hsv.cols;
  let mask = inRange(hsv, [95, 120, 40], [135, 255, 255]);
  const m2 = morph(mask, cv.MORPH_CLOSE, Math.max(5, Math.floor(W0 / 40)), Math.max(3, Math.floor(H0 / 60))); mask.delete(); mask = m2;
  const cnts = new cv.MatVector(), hier = new cv.Mat();
  cv.findContours(mask, cnts, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  const cand = [];
  for (let i = 0; i < cnts.size(); i++) {
    const c = cnts.get(i); const rr = cv.minAreaRect(c); const w = rr.size.width, h = rr.size.height; const area = cv.contourArea(c);
    if (Math.min(w, h) < 10 || area < 0.001 * H0 * W0) { c.delete(); continue; }
    const r = Math.max(w, h) / Math.min(w, h), fill = area / (w * h);
    if (r > 2 && r < 6 && fill > 0.45) {
      const b = cv.boundingRect(c);
      if (b.width < 1.3 * b.height) { c.delete(); continue; }
      let wh = 0; const d = hsv.data;
      for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) { const j = (y * W0 + x) * 3; if (d[j + 1] < 90 && d[j + 2] > 120) wh++; }
      const whiteish = wh / (b.width * b.height);
      if (whiteish < 0.04) { c.delete(); continue; }
      const score = -2 * Math.abs(Math.log(r / 3.14)) + fill + (whiteish > 0.08 && whiteish < 0.5 ? 2 : 0) - 1.5 * Math.abs(whiteish - 0.25);
      cand.push({ score, b });
    }
    c.delete();
  }
  cnts.delete(); hier.delete(); mask.delete();
  cand.sort((a, b) => b.score - a.score);
  const outs = cand.slice(0, topk).map(c => refine(rgb, hsv, c.b, H0, W0)).filter(Boolean);
  hsv.delete(); return outs;
}
function refine(rgb, hsv, b, H0, W0) {
  const m = Math.floor(0.15 * b.height);
  const x0 = Math.max(0, b.x - m), y0 = Math.max(0, b.y - m), x1 = Math.min(W0, b.x + b.width + m), y1 = Math.min(H0, b.y + b.height + m);
  const roi = hsv.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0)); const sub0 = roi.clone(); roi.delete();
  let sub = inRange(sub0, [95, 150, 40], [135, 255, 255]); sub0.delete();
  const s2 = morph(sub, cv.MORPH_CLOSE, 3); sub.delete(); sub = s2;
  const cc = ccStats(sub); let pts;
  if (cc.n > 1) {
    let k = 1; for (let i = 2; i < cc.n; i++) if (cc.st[i][4] > cc.st[k][4]) k = i;
    const arr = []; const sw = sub.cols;
    for (let i = 0; i < cc.labels.length; i++) if (cc.labels[i] === k) arr.push((i % sw) + x0, Math.floor(i / sw) + y0);
    const pm = cv.matFromArray(arr.length / 2, 1, cv.CV_32SC2, arr), hull = new cv.Mat();
    cv.convexHull(pm, hull, false, true); pts = minAreaQuad(hull); pm.delete(); hull.delete();
  } else {
    pts = order([{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }]);
  }
  sub.delete();
  return { plate: warpTo(rgb, pts), quad: pts };
}

// ---------- 二值化：白字 ----------
function binarize(plate) {
  const hsv = hsvOf(plate), H = hsv.rows, W = hsv.cols, d = hsv.data;
  const blue = inRange(hsv, [95, 100, 40], [135, 255, 255]);
  const white = new cv.Mat(H, W, cv.CV_8UC1);
  for (let i = 0, j = 0; i < H * W; i++, j += 3) white.data[i] = Math.max(0, Math.min(255, d[j + 2] - d[j + 1] + 128));
  let th = new cv.Mat(); cv.threshold(white, th, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU); white.delete();
  let t2 = morph(th, cv.MORPH_CLOSE, 2); th.delete(); th = t2;
  const cc = ccStats(blue);
  if (cc.n > 1) {
    let k = 1; for (let i = 2; i < cc.n; i++) if (cc.st[i][4] > cc.st[k][4]) k = i;
    const arr = []; for (let i = 0; i < cc.labels.length; i++) if (cc.labels[i] === k) arr.push(i % W, Math.floor(i / W));
    const pm = cv.matFromArray(arr.length / 2, 1, cv.CV_32SC2, arr), hull = new cv.Mat(); cv.convexHull(pm, hull, false, true);
    const inner = cv.Mat.zeros(H, W, cv.CV_8UC1); const mv = new cv.MatVector(); mv.push_back(hull);
    cv.fillPoly(inner, mv, new cv.Scalar(255)); mv.delete(); pm.delete(); hull.delete();
    const k5 = cv.Mat.ones(5, 5, cv.CV_8U), inner2 = new cv.Mat(); cv.erode(inner, inner2, k5, new cv.Point(-1, -1), 1, cv.BORDER_CONSTANT, cv.morphologyDefaultBorderValue());
    const t3 = new cv.Mat(); cv.bitwise_and(th, inner2, t3); th.delete(); th = t3; inner.delete(); inner2.delete(); k5.delete();
  }
  blue.delete(); hsv.delete();
  const t = th.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (y < 8 || y >= H - 8 || x < 6 || x >= W - 6) t[y * W + x] = 0;
  const band_r = Math.floor(0.15 * H);
  for (let y = 0; y < H; y++) {
    if (y >= band_r && y < H - band_r) continue;
    let c = 0; for (let x = 0; x < W; x++) if (t[y * W + x]) c++;
    if (c / W > 0.55) for (let x = 0; x < W; x++) t[y * W + x] = 0;
  }
  const band = Math.floor(W * 0.06);
  for (let x = 0; x < W; x++) {
    if (x >= band && x < W - band) continue;
    let c = 0; for (let y = 0; y < H; y++) if (t[y * W + x]) c++;
    if (c / H > 0.6) for (let y = 0; y < H; y++) t[y * W + x] = 0;
  }
  const out = morph(th, cv.MORPH_OPEN, 2); th.delete(); return out;
}

// ---------- GA36 版型切字 ----------
function segmentSlots(plate, k = 3) {
  const th = binarize(plate), H = th.rows, W = th.cols, t = th.data;
  const col = new Float64Array(W); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (t[y * W + x]) col[x]++;
  const cum = new Float64Array(W + 1); for (let x = 0; x < W; x++) cum[x + 1] = cum[x] + col[x];
  const sum = (a, b) => { a = Math.trunc(a); b = Math.trunc(b); a = Math.max(0, Math.min(W, a)); b = Math.max(0, Math.min(W, b)); return b > a ? cum[b] - cum[a] : 0; };
  const fits = [];
  for (let i = 0; i < 28; i++) {
    const a = 0.85 + i * (0.27 / 27);
    const n = Math.ceil(0.16 * W);
    for (let j = 0; j < n; j++) {
      const b = -0.08 * W + j;
      const xs = GA36_X.map(x => b + a * x / 440 * W), cw = a * 45 / 440 * W;
      if (xs[0] < -0.03 * W || xs[6] + cw > 1.03 * W) continue;
      let ins = 0, gaps = 0;
      for (const x of xs) ins += sum(Math.max(0, x), Math.min(W, x + cw));
      for (let q = 0; q < 6; q++) gaps += sum(Math.max(0, xs[q] + cw), Math.min(W, xs[q + 1]));
      fits.push({ sc: ins - 3 * gaps, xs, cw });
    }
  }
  if (!fits.length) return { th, sets: [] };
  fits.sort((p, q) => q.sc - p.sc);
  const picks = [];
  for (const f of fits) {
    if (picks.every(g => Math.abs(f.xs[0] - g.xs[0]) > 0.3 * f.cw || Math.abs(f.cw - g.cw) > 0.08 * f.cw)) picks.push(f);
    if (picks.length === k) break;
  }
  return { th, sets: picks.map(p => slotChars(th, p.xs, p.cw)) };
}
// 一個字＝{w,h,data(Uint8Array 0/255)}
function slotChars(th, xs, cw) {
  const H = th.rows, W = th.cols, t = th.data, rows = new Float64Array(H);
  for (const x of xs.slice(1)) { const a = Math.trunc(Math.max(0, x)), b = Math.trunc(Math.min(W, x + cw)); for (let y = 0; y < H; y++) for (let q = a; q < b; q++) if (t[y * W + q]) rows[y]++; }
  const mx = Math.max(...rows); const on = []; for (let y = 0; y < H; y++) if (rows[y] > 0.15 * mx) on.push(y);
  let top = on.length ? on[0] : 0, bot = on.length ? on[on.length - 1] : H - 1;
  const pad = Math.trunc(0.04 * H); top = Math.max(0, top - pad); bot = Math.min(H, bot + pad + 1);
  const chars = [];
  for (const x of xs) {
    const x0 = Math.trunc(Math.max(0, x - 0.08 * cw)), x1 = Math.trunc(Math.min(W, x + 1.08 * cw));
    if (x1 - x0 < 3) { chars.push({ w: 3, h: H, data: new Uint8Array(3 * H) }); continue; }
    const [t0, b0] = chars.length === 0 ? [Math.max(0, top - Math.trunc(0.1 * H)), Math.min(H, bot + Math.trunc(0.1 * H))] : [top, bot];
    const sw = x1 - x0; const sub = cv.Mat.zeros(H, sw, cv.CV_8UC1);
    for (let y = t0; y < b0; y++) for (let q = 0; q < sw; q++) sub.data[y * sw + q] = t[y * W + x0 + q];
    const cc = ccStats(sub); sub.delete();
    const keep = new Uint8Array(H * sw);
    if (cc.n > 1) {
      let m = 1; for (let i = 2; i < cc.n; i++) if (cc.st[i][4] > cc.st[m][4]) m = i;
      const my0 = cc.st[m][1], my1 = cc.st[m][1] + cc.st[m][3]; const ok = new Uint8Array(cc.n);
      for (let i = 1; i < cc.n; i++) {
        const [x_, y_, w_, h_, a_] = cc.st[i];
        if (a_ < 0.04 * cc.st[m][4]) continue;
        const ov = Math.max(0, Math.min(y_ + h_, my1) - Math.max(y_, my0)) / Math.max(1, h_);
        const side = (x_ <= 1 || x_ + w_ >= sw - 1) && a_ < 0.3 * cc.st[m][4];
        if (i === m || (!side && (ov > 0.5 || (chars.length === 0 && top - 0.1 * H <= y_ && y_ + h_ <= bot + 0.1 * H)))) ok[i] = 1;
      }
      for (let i = 0; i < keep.length; i++) if (ok[cc.labels[i]]) keep[i] = 255;
    }
    chars.push({ w: sw, h: H, data: keep });
  }
  return chars;
}
function plateOk(chars, th, quad, H = 140) {
  let n = 0;
  for (const c of chars) {
    let y0 = -1, y1 = -1;
    for (let y = 0; y < c.h; y++) { let any = false; for (let x = 0; x < c.w; x++) if (c.data[y * c.w + x]) { any = true; break; } if (any) { if (y0 < 0) y0 = y; y1 = y; } }
    if (y0 >= 0 && y1 - y0 + 1 >= 0.35 * H) n++;
  }
  if (n < 6) return false;
  let on = 0; for (let i = 0; i < th.data.length; i++) if (th.data[i]) on++;
  const r = on / th.data.length; if (r < 0.12 || r > 0.38) return false;
  if (quad && Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y) < 60) return false;
  return true;
}
// raw48 → 32×64（與 plate_ocr.classify 相同）
function charInput(c) {
  let x0 = c.w, x1 = -1, y0 = c.h, y1 = -1;
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if (c.data[y * c.w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const out = new Float32Array(64 * 32);
  if (x1 < 0) return { x: out, img: null };
  const w = x1 - x0 + 1, h = y1 - y0 + 1, tw = Math.max(w, Math.floor(h / 2)), L = Math.floor((tw - w) / 2);
  const crop = cv.Mat.zeros(h, tw, cv.CV_8UC1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) crop.data[y * tw + L + x] = c.data[(y0 + y) * c.w + x0 + x];
  const r48 = new cv.Mat(), r32 = new cv.Mat();
  cv.resize(crop, r48, new cv.Size(48, 96), 0, 0, cv.INTER_AREA); cv.resize(r48, r32, new cv.Size(32, 64), 0, 0, cv.INTER_AREA);
  for (let i = 0; i < out.length; i++) out[i] = r32.data[i] / 255;
  const img = new Uint8Array(r48.data); crop.delete(); r48.delete(); r32.delete();
  return { x: out, img };
}
async function classify(kind, inputs) {
  const n = inputs.length; const x = new Float32Array(n * 64 * 32); inputs.forEach((v, i) => x.set(v, i * 2048));
  const r = await S[kind].run({ x: new ort.Tensor('float32', x, [n, 64, 32, 1]) });
  const y = r.y.data, C = CLASSES[kind].length, out = [];
  for (let i = 0; i < n; i++) { let b = 0; for (let j = 1; j < C; j++) if (y[i * C + j] > y[i * C + b]) b = j; out.push([CLASSES[kind][b], y[i * C + b]]); }
  return out;
}
async function readPlate(plate, quad, k = 3) {
  const { th, sets } = segmentSlots(plate, k); let best = null;
  for (const chars of sets) {
    if (!plateOk(chars, th, quad)) continue;
    const ins = chars.map(charInput);
    const p = await classify('prov', [ins[0].x]), l = await classify('letter', [ins[1].x]), a = await classify('alnum', ins.slice(2).map(v => v.x));
    const all = [...p, ...l, ...a]; const text = all.map(v => v[0]).join(''), conf = all.map(v => v[1]);
    const score = conf.reduce((s, c) => s + Math.log(Math.max(c, 1e-6)), 0);
    if (!best || score > best.score) best = { score, text, conf, chars: ins.map(v => v.img) };
  }
  th.delete(); return best;
}
function exposureVariants(rgb) {
  const vs = [rgb]; const hsv = hsvOf(rgb); const n = hsv.rows * hsv.cols, d = hsv.data;
  const V = new Uint8Array(n); for (let i = 0; i < n; i++) V[i] = d[i * 3 + 2];
  // 中位數（直方圖法）
  const hist = new Uint32Array(256); for (const v of V) hist[v]++;
  let acc = 0, m1 = -1, m2 = -1; for (let i = 0; i < 256; i++) { acc += hist[i]; if (m1 < 0 && acc >= Math.floor((n - 1) / 2) + 1) m1 = i; if (m2 < 0 && acc >= Math.floor(n / 2) + 1) { m2 = i; break; } }
  const v = (n % 2 ? m1 : (m1 + m2) / 2) / 255;
  if (v < 0.42 || v > 0.8) {
    const g = Math.log(0.5) / Math.log(Math.min(Math.max(v, 0.02), 0.98));
    const lut = new Uint8Array(256); for (let i = 0; i < 256; i++) lut[i] = Math.trunc(Math.pow(i / 255, g) * 255);
    const sf = Math.min(2, 0.42 / Math.max(v, 0.1));
    for (let i = 0; i < n; i++) { d[i * 3 + 2] = lut[d[i * 3 + 2]]; if (v < 0.42) d[i * 3 + 1] = Math.min(255, Math.trunc(d[i * 3 + 1] * sf)); }
    const out = new cv.Mat(); cv.cvtColor(hsv, out, cv.COLOR_HSV2RGB); vs.push(out);
  }
  hsv.delete(); return vs;
}
// 主函式：rgb＝cv.Mat CV_8UC3（RGB）。回傳 null 或 {text, conf, ok, agree, second, quad, plateRGBA, chars}
export async function findBest(rgb, minConf = 0.9, topk = 3) {
  let best = null; const orig = new Set(); const vars = exposureVariants(rgb);
  try {
    for (let vi = 0; vi < vars.length; vi++) {
      for (const { plate, quad } of locate(vars[vi], topk)) {
        const r = await readPlate(plate, quad);
        if (!r) { plate.delete(); continue; }
        if (vi === 0) orig.add(r.text);
        const cur = { text: r.text, conf: r.conf, chars: r.chars, quad, agree: true, second: null, plate: plate };
        if (vi > 0 && orig.size && !orig.has(r.text)) { cur.agree = false; cur.second = [...orig].sort()[0]; }
        cur.ok = Math.min(...cur.conf) >= minConf && cur.agree;
        if (cur.ok) { if (best) best.cur.plate.delete(); return finish(cur); }
        const key = [cur.agree ? 1 : 0, Math.min(...cur.conf)];
        if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && key[1] > best.key[1])) { if (best) best.cur.plate.delete(); best = { key, cur }; }
        else plate.delete();
      }
    }
    return best ? finish(best.cur) : null;
  } finally { for (let i = 1; i < vars.length; i++) vars[i].delete(); }
}
function finish(cur) {
  const p = cur.plate; const rgba = new Uint8ClampedArray(p.rows * p.cols * 4);
  for (let i = 0, j = 0; i < p.rows * p.cols; i++, j += 3) { rgba[i * 4] = p.data[j]; rgba[i * 4 + 1] = p.data[j + 1]; rgba[i * 4 + 2] = p.data[j + 2]; rgba[i * 4 + 3] = 255; }
  cur.plateRGBA = { w: p.cols, h: p.rows, data: rgba }; p.delete(); delete cur.plate; return cur;
}
export function toTW(text) { return text ? (PROV_TW[PROV.indexOf(text[0])] || text[0]) + text.slice(1) : text; }

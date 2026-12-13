// 濾鏡與修復：每個效果都對應書上的一種影像處理技術
import * as C from '../core.js';
import { loadCV } from '../libs.js';
import { rgbOf, toCanvas, del, blend } from '../cvutil.js';
let cv;
const S = { src: null, cur: 'dehaze', amt: 100, cache: {}, out: null };

function lab(fn) { return c => { const m = rgbOf(cv, c); const r = fn(m); const out = toCanvas(cv, r); del(m, r); return out; }; }
// 第1章 長條圖均衡化 → 自適應版（CLAHE）只作用在亮度
const auto = lab(m => {
  const L = new cv.Mat(); cv.cvtColor(m, L, cv.COLOR_RGB2Lab); const ch = new cv.MatVector(); cv.split(L, ch);
  const l0 = ch.get(0); const hist = new Uint32Array(256); for (const v of l0.data) hist[v]++; let acc = 0, med = 0; for (; med < 255 && (acc += hist[med]) < l0.data.length / 2; med++);
  const mm = Math.max(0.03, med / 255); if (mm < 0.42) { const g = Math.log(0.45) / Math.log(mm), lut = new Uint8Array(256); for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * Math.pow(i / 255, g)); for (let i = 0; i < l0.data.length; i++) l0.data[i] = lut[l0.data[i]]; }   // 暗照片先用 gamma 曲線整體提亮（第1章 灰階變換）
  const cl = new cv.CLAHE(mm < 0.42 ? 1.2 : 2.0, new cv.Size(8, 8)); const l1 = new cv.Mat(); cl.apply(l0, l1); if (mm < 0.42) { const l2 = new cv.Mat(); cv.bilateralFilter(l1, l2, 7, 18, 5); ch.set(0, l2); l2.delete(); } else { ch.set(0, l1); }
  const o = new cv.Mat(), r = new cv.Mat(); cv.merge(ch, o); cv.cvtColor(o, r, cv.COLOR_Lab2RGB); del(L, l0, l1, o); ch.delete(); cl.delete(); return r;
});
// 第2章 暗通道先驗去霧（何愷明）＋引導濾波細化透射率；ω、t 下限調得保守一點，天空才不會爆色塊
function dehaze(c) {
  const m = rgbOf(cv, c); const W = m.cols, H = m.rows, n = W * H, d = m.data;
  const I = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) I[i] = d[i] / 255;
  const patch = Math.max(5, Math.round(Math.min(W, H) / 50)) | 1;
  const mn = new cv.Mat(H, W, cv.CV_32FC1); for (let i = 0; i < n; i++) mn.data32F[i] = Math.min(I[i * 3], I[i * 3 + 1], I[i * 3 + 2]);
  const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(patch, patch)), dark = new cv.Mat(); cv.erode(mn, dark, k);
  // 大氣光 A：暗通道最亮的 0.1% 位置，取原圖平均
  const dk = dark.data32F; const hist = new Uint32Array(1001); for (let i = 0; i < n; i++) hist[Math.min(1000, dk[i] * 1000 | 0)]++;
  let need = Math.max(1, n / 1000 | 0), th = 1000; for (; th > 0 && need > 0; th--) need -= hist[th];
  const A = [0, 0, 0]; let cnt = 0; for (let i = 0; i < n; i++) if (dk[i] * 1000 >= th) { cnt++; for (let ch = 0; ch < 3; ch++) A[ch] += I[i * 3 + ch]; }
  for (let ch = 0; ch < 3; ch++) A[ch] = Math.min(0.95, Math.max(A[ch] / cnt, 0.3));
  const nm = new cv.Mat(H, W, cv.CV_32FC1); for (let i = 0; i < n; i++) nm.data32F[i] = Math.min(I[i * 3] / A[0], I[i * 3 + 1] / A[1], I[i * 3 + 2] / A[2]);
  const t0 = new cv.Mat(); cv.erode(nm, t0, k); for (let i = 0; i < n; i++) t0.data32F[i] = 1 - 0.88 * t0.data32F[i];
  const g = new cv.Mat(H, W, cv.CV_32FC1); for (let i = 0; i < n; i++) g.data32F[i] = 0.299 * I[i * 3] + 0.587 * I[i * 3 + 1] + 0.114 * I[i * 3 + 2];
  const t = guided(g, t0, patch * 4, 1e-3);
  const J = new Float32Array(n * 3), tt = t.data32F;
  for (let i = 0; i < n; i++) { const ti = Math.max(tt[i], 0.3); for (let ch = 0; ch < 3; ch++) J[i * 3 + ch] = (I[i * 3 + ch] - A[ch]) / ti + A[ch]; }
  // 去霧後整體偏暗 → 依亮度的 0.5%／99.5% 拉回 0～1
  const lum = new Uint32Array(1001); for (let i = 0; i < n; i++) { const v = 0.299 * J[i * 3] + 0.587 * J[i * 3 + 1] + 0.114 * J[i * 3 + 2]; lum[Math.max(0, Math.min(1000, v * 1000 | 0))]++; }
  let lo = 0, hi = 1000, a = 0; for (; lo < 1000 && (a += lum[lo]) < n * 0.005; lo++); a = 0; for (; hi > 0 && (a += lum[hi]) < n * 0.005; hi--);
  const L0 = lo / 1000, sc = 1 / Math.max(0.2, hi / 1000 - L0);
  const out = new cv.Mat(H, W, cv.CV_8UC3); const o = out.data;
  for (let i = 0; i < n * 3; i++) o[i] = Math.max(0, Math.min(255, (J[i] - L0) * sc * 255));
  const r = toCanvas(cv, out); del(m, mn, k, dark, nm, t0, g, t, out); return r;
}
function guided(I, p, r, eps) {
  const box = (src) => { const d = new cv.Mat(); cv.boxFilter(src, d, -1, new cv.Size(r, r)); return d; };
  const mul = (a, b) => { const d = new cv.Mat(); cv.multiply(a, b, d); return d; };
  const mI = box(I), mp = box(p), II = mul(I, I), Ip = mul(I, p), mII = box(II), mIp = box(Ip);
  const n = I.rows * I.cols, a = new cv.Mat(I.rows, I.cols, cv.CV_32FC1), b = new cv.Mat(I.rows, I.cols, cv.CV_32FC1);
  for (let i = 0; i < n; i++) { const vI = mII.data32F[i] - mI.data32F[i] ** 2, cIp = mIp.data32F[i] - mI.data32F[i] * mp.data32F[i]; const ai = cIp / (vI + eps); a.data32F[i] = ai; b.data32F[i] = mp.data32F[i] - ai * mI.data32F[i]; }
  const ma = box(a), mb = box(b), q = new cv.Mat(I.rows, I.cols, cv.CV_32FC1);
  for (let i = 0; i < n; i++) q.data32F[i] = ma.data32F[i] * I.data32F[i] + mb.data32F[i];
  del(mI, mp, II, Ip, mII, mIp, a, b, ma, mb); return q;
}
// 第9章 小波閾值去噪（哈爾小波 2 層、軟閾值；平移兩次取平均減少方塊感）
function haarDenoise(plane, W, H, strength) {
  const res = new Float32Array(W * H), cnt = new Float32Array(W * H);
  for (const sh of [0, 1]) {
    const w = (W - sh) & ~3, h = (H - sh) & ~3; if (w < 8 || h < 8) continue;
    let a = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = plane[(y + sh) * W + x + sh];
    const lv = []; let cw = w, ch = h;
    for (let L = 0; L < 2; L++) {
      const hw = cw / 2, hh = ch / 2, LL = new Float32Array(hw * hh), HL = new Float32Array(hw * hh), LH = new Float32Array(hw * hh), HH = new Float32Array(hw * hh);
      for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
        const p = a[(2 * y) * cw + 2 * x], q = a[(2 * y) * cw + 2 * x + 1], r = a[(2 * y + 1) * cw + 2 * x], s = a[(2 * y + 1) * cw + 2 * x + 1], i = y * hw + x;
        LL[i] = (p + q + r + s) / 2; HL[i] = (p - q + r - s) / 2; LH[i] = (p + q - r - s) / 2; HH[i] = (p - q - r + s) / 2;
      }
      lv.push({ HL, LH, HH, hw, hh }); a = LL; cw = hw; ch = hh;
    }
    const hh1 = lv[0].HH; const absv = Array.from(hh1, Math.abs).sort((x, y) => x - y); const sigma = absv[absv.length >> 1] / 0.6745;
    for (const b of lv) for (const sub of [b.HL, b.LH, b.HH]) {
      let v = 0; for (const x of sub) v += x * x; v /= sub.length; const sx = Math.sqrt(Math.max(v - sigma * sigma, 1e-6));
      const T = Math.min(strength * sigma * sigma / sx, 4 * sigma * strength);   // BayesShrink 閾值
      for (let i = 0; i < sub.length; i++) { const x = sub[i], m = Math.abs(x) - T; sub[i] = m > 0 ? Math.sign(x) * m : 0; }
    }
    for (let L = lv.length - 1; L >= 0; L--) {
      const { HL, LH, HH, hw, hh } = lv[L]; const nw = hw * 2, out = new Float32Array(nw * hh * 2);
      for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
        const i = y * hw + x, A = a[i], B = HL[i], Cc = LH[i], D = HH[i];
        out[(2 * y) * nw + 2 * x] = (A + B + Cc + D) / 2; out[(2 * y) * nw + 2 * x + 1] = (A - B + Cc - D) / 2;
        out[(2 * y + 1) * nw + 2 * x] = (A + B - Cc - D) / 2; out[(2 * y + 1) * nw + 2 * x + 1] = (A - B - Cc + D) / 2;
      }
      a = out;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y + sh) * W + x + sh; res[j] += a[y * w + x]; cnt[j]++; }
  }
  for (let i = 0; i < W * H; i++) res[i] = cnt[i] ? res[i] / cnt[i] : plane[i];
  return res;
}
function denoise(c) {
  const m = rgbOf(cv, c), y = new cv.Mat(); cv.cvtColor(m, y, cv.COLOR_RGB2YCrCb); const W = y.cols, H = y.rows, n = W * H, d = y.data;
  for (let ch = 0; ch < 3; ch++) {
    const pl = new Float32Array(n); for (let i = 0; i < n; i++) pl[i] = d[i * 3 + ch];
    const r = haarDenoise(pl, W, H, ch === 0 ? 1.0 : 2.0); for (let i = 0; i < n; i++) d[i * 3 + ch] = Math.max(0, Math.min(255, r[i]));
  }
  const o = new cv.Mat(); cv.cvtColor(y, o, cv.COLOR_YCrCb2RGB); const out = toCanvas(cv, o); del(m, y, o); return out;
}
// 第2章 非銳化掩蔽（原圖 − 模糊圖 = 細節，加回去）
const sharpen = lab(m => { const b = new cv.Mat(), o = new cv.Mat(); const s = Math.max(1.2, m.cols / 900); cv.GaussianBlur(m, b, new cv.Size(0, 0), s); cv.addWeighted(m, 1.9, b, -0.9, 0, o); b.delete(); return o; });
// 第10章 K-Means 色彩量化＋第2章 Canny 邊緣 → 插畫風
function illus(c) {
  const m = rgbOf(cv, c); const sm0 = new cv.Mat(); cv.bilateralFilter(m, sm0, 0, 40, Math.max(3, m.cols / 250));
  const small = new cv.Mat(); const s = Math.min(1, 300 / Math.max(m.cols, m.rows)); cv.resize(sm0, small, new cv.Size(Math.max(1, Math.round(m.cols * s)), Math.max(1, Math.round(m.rows * s))), 0, 0, cv.INTER_AREA);
  const N = small.rows * small.cols, samples = new cv.Mat(N, 3, cv.CV_32F); for (let i = 0; i < N * 3; i++) samples.data32F[i] = small.data[i];
  const labels = new cv.Mat(), centers = new cv.Mat(), K = 9;
  cv.kmeans(samples, K, labels, new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER, 12, 1), 2, cv.KMEANS_PP_CENTERS, centers);
  const cs = Array.from(centers.data32F); const d = sm0.data, n = sm0.rows * sm0.cols;
  for (let i = 0; i < n; i++) { let b = 0, bd = 1e9; for (let k = 0; k < K; k++) { const dr = d[i * 3] - cs[k * 3], dg = d[i * 3 + 1] - cs[k * 3 + 1], db = d[i * 3 + 2] - cs[k * 3 + 2], dd = dr * dr + dg * dg + db * db; if (dd < bd) { bd = dd; b = k; } } d[i * 3] = cs[b * 3]; d[i * 3 + 1] = cs[b * 3 + 1]; d[i * 3 + 2] = cs[b * 3 + 2]; }
  const g = new cv.Mat(), e = new cv.Mat(); cv.cvtColor(m, g, cv.COLOR_RGB2GRAY); cv.medianBlur(g, g, 5); cv.Canny(g, e, 40, 110);
  const k2 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(Math.max(2, Math.round(m.cols / 600)), Math.max(2, Math.round(m.cols / 600)))); cv.dilate(e, e, k2);
  for (let i = 0; i < n; i++) if (e.data[i]) { d[i * 3] *= 0.15; d[i * 3 + 1] *= 0.15; d[i * 3 + 2] *= 0.18; }
  const out = toCanvas(cv, sm0); del(m, sm0, small, samples, labels, centers, g, e, k2); return out;
}
// 素描：灰階 ÷ 反相模糊（減淡混合）
function sketch(c) {
  const g = new cv.Mat(), m = rgbOf(cv, c); cv.cvtColor(m, g, cv.COLOR_RGB2GRAY); const inv = new cv.Mat(); cv.bitwise_not(g, inv);
  const b = new cv.Mat(); cv.GaussianBlur(inv, b, new cv.Size(0, 0), Math.max(3, m.cols / 90)); const n = g.rows * g.cols, o = new cv.Mat(g.rows, g.cols, cv.CV_8UC1);
  for (let i = 0; i < n; i++) { const v = g.data[i] * 255 / Math.max(1, 255 - b.data[i]); o.data[i] = Math.min(255, v) ** 1.6 / 255 ** 0.6; }
  const out = toCanvas(cv, o); del(g, m, inv, b, o); return out;
}
function px(fn) { return c => { const o = C.cloneCanvas(c), x = o.getContext('2d', { willReadFrequently: true }), id = x.getImageData(0, 0, o.width, o.height); fn(id.data, o.width, o.height); x.putImageData(id, 0, 0); return o; }; }
const curve = v => 255 / (1 + Math.exp(-(v - 128) / 38));   // S 曲線
const bw = px(d => { for (let i = 0; i < d.length; i += 4) { const v = curve(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); d[i] = d[i + 1] = d[i + 2] = v; } });
const vintage = px((d, W, H) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2]; const dx = x / W - .5, dy = y / H - .5, vg = 1 - 0.9 * (dx * dx + dy * dy), n = (Math.random() - .5) * 14; d[i] = (r * .393 + g * .769 + b * .189) * .9 * vg + 18 + n; d[i + 1] = (r * .349 + g * .686 + b * .168) * .9 * vg + 10 + n; d[i + 2] = (r * .272 + g * .534 + b * .131) * .85 * vg + 6 + n; } });
const warm = px(d => { for (let i = 0; i < d.length; i += 4) { d[i] = d[i] * 1.08 + 10; d[i + 1] = d[i + 1] * 1.02 + 4; d[i + 2] = d[i + 2] * 0.88; } });
const cool = px(d => { for (let i = 0; i < d.length; i += 4) { d[i] = d[i] * 0.9; d[i + 1] = d[i + 1] * 1.0 + 2; d[i + 2] = d[i + 2] * 1.1 + 10; } });
const vivid = lab(m => { const h = new cv.Mat(); cv.cvtColor(m, h, cv.COLOR_RGB2HSV); for (let i = 1; i < h.data.length; i += 3) h.data[i] = Math.min(255, h.data[i] * 1.35); const o = new cv.Mat(); cv.cvtColor(h, o, cv.COLOR_HSV2RGB); h.delete(); return o; });

export const LIST = [
  ['dehaze', '去霧通透', dehaze, '第2章 暗通道先驗去霧'], ['auto', '自動提亮', auto, '第1章 長條圖均衡化（CLAHE）'], ['denoise', '降噪', denoise, '第9章 小波閾值去噪'],
  ['sharpen', '銳利', sharpen, '第2章 非銳化掩蔽'], ['illus', '插畫', illus, '第10章 K-Means 色彩量化＋Canny 描邊'], ['sketch', '素描', sketch, '灰階＋高斯模糊＋減淡'],
  ['vivid', '鮮豔', vivid, 'HSV 飽和度'], ['bw', '黑白', bw, '灰階＋S 曲線'], ['vintage', '復古', vintage, '色彩矩陣＋暗角＋顆粒'], ['warm', '暖陽', warm, '色彩平衡'], ['cool', '冷調', cool, '色彩平衡'],
];
async function run() {
  const e = LIST.find(x => x[0] === S.cur);
  if (!S.cache[S.cur]) S.cache[S.cur] = await C.busy(`套用「${e[1]}」…`, async () => { await C.nextFrame(); return e[2](S.src); });
  S.out = S.amt >= 100 ? S.cache[S.cur] : blend(S.src, S.cache[S.cur], S.amt / 100);
  C.show(S.out); C.compare(S.src);
  C.setHud(C.pill(`${e[1]}・${e[3]}`));
}
function ui() {
  const strip = C.h('div', { class: 'presets' });
  const tiny = C.cloneCanvas(S.src, 160);
  for (const [k, name, fn] of LIST) {
    const cnv = (() => { try { return fn(tiny); } catch (e) { return tiny; } })();
    const t = C.cloneCanvas(cnv, 160);
    strip.append(C.h('button', { class: 'preset' + (k === S.cur ? ' on' : ''), onclick: async () => { S.cur = k; S.amt = 100; ui(); await run(); } }, t, name));
  }
  C.setPanel(C.h('div', { class: 'sec' }, C.h('h3', {}, '選一個效果', C.h('small', {}, '左右滑動看更多')), strip),
    C.h('div', { class: 'sec' }, C.slider('強度', 0, 100, S.amt, (v, done) => { S.amt = v; if (S.cache[S.cur]) { S.out = blend(S.src, S.cache[S.cur], v / 100); C.show(S.out); C.compare(S.src); } }, v => v + '%')),
    C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri full', onclick: () => C.keep(S.out, 'filters', LIST.find(x => x[0] === S.cur)[1]) }, '儲存照片')));
  setTimeout(() => strip.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }), 50);
}
export { };
export const _cv = () => cv;
export async function _init() { cv = await loadCV(); }
export default {
  id: 'filters', name: '濾鏡', chip: '濾鏡與照片修復', camera: 'environment', maxSide: 2000,
  samples: [{ src: 'samples/castle_fog.jpg', label: '霧中城堡', look: 'dehaze' }, { src: 'samples/dark_room.jpg', label: '太暗的照片', look: 'auto' }, { src: 'samples/bird_noisy.jpg', label: '雜訊很多的照片', look: 'denoise' }, { src: 'samples/flower.jpg', label: '花', look: 'illus' }],
  chapters: '第 1 章 長條圖均衡化、第 2 章 暗通道去霧與非銳化掩蔽、第 9 章 小波去噪、第 10 章 K-Means 色彩量化。素描、復古、暖陽等是一般的色彩調整（書外）。',
  help: `<p>11 種效果，前 5 種是「修復」：霧霾天拍的照片變通透、太暗的照片自動提亮、夜拍雜訊變少、模糊照片變銳利；後面是風格濾鏡。</p><ul><li>點下方縮圖換效果，用「強度」滑桿調輕重。</li><li>拖曳畫面中間的線比較前後。</li></ul>`,
  async enter() { cv = await C.busy('載入影像引擎…', () => loadCV()); },
  async onPhoto(cnv, { sample } = {}) { S.src = cnv; S.cache = {}; S.amt = 100; if (sample?.look) S.cur = sample.look; C.show(cnv); ui(); await run(); },
};

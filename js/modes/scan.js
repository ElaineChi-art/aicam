// 文件掃描：找紙張四角（第2章 Canny、第4章 輪廓/直線、第12章 角點）→ 透視拉正（第11章 Homography）
// → 去陰影增強（第3章 形態學）→ 黑白（第15章 自適應閾值）→ 文字辨識（第8章 OCR／Tesseract）→ 多頁 PDF
import * as C from '../core.js';
import { loadCV, loadTess, url } from '../libs.js';
import { rgbOf, toCanvas, del } from '../cvutil.js';
const S = { src: null, quad: null, step: 'adjust', look: 'enhance', flat: null, out: null, pages: [], drag: -1, auto: false, lastDetect: 0, liveQuad: null };
let cv;

function order(p) {
  const s = p.map(q => q.x + q.y), d = p.map(q => q.y - q.x), mi = a => a.indexOf(Math.min(...a)), ma = a => a.indexOf(Math.max(...a));
  return [p[mi(s)], p[mi(d)], p[ma(s)], p[ma(d)]];
}
function area(q) { let a = 0; for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4]; a += p.x * n.y - n.x * p.y; } return Math.abs(a) / 2; }
// 找文件：邊緣法（Canny→輪廓→多邊形近似）＋亮區法（Otsu→閉運算），取面積最大的四邊形
export function detectQuad(cnv) {
  const sc = Math.min(1, 640 / Math.max(cnv.width, cnv.height));
  const small = C.cloneCanvas(cnv, 640); const rgb = rgbOf(cv, small), g = new cv.Mat(), b = new cv.Mat();
  cv.cvtColor(rgb, g, cv.COLOR_RGB2GRAY); cv.GaussianBlur(g, b, new cv.Size(5, 5), 0);
  const W = g.cols, H = g.rows, tot = W * H; const cands = [];
  const tryMask = (mask, tag) => {
    const cs = new cv.MatVector(), hi = new cv.Mat(); cv.findContours(mask, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < cs.size(); i++) {
      const c = cs.get(i); const a = cv.contourArea(c);
      if (a > 0.12 * tot) {
        const ap = new cv.Mat(); const peri = cv.arcLength(c, true);
        for (const eps of [0.02, 0.03, 0.05]) {
          cv.approxPolyDP(c, ap, eps * peri, true);
          if (ap.rows === 4 && cv.isContourConvex(ap)) { const pts = []; for (let k = 0; k < 4; k++) pts.push({ x: ap.data32S[k * 2], y: ap.data32S[k * 2 + 1] }); cands.push({ q: order(pts), a: area(pts), tag }); break; }
        }
        ap.delete();
      }
      c.delete();
    }
    cs.delete(); hi.delete();
  };
  const e = new cv.Mat(), k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  for (const [lo, hiT] of [[30, 120], [60, 180]]) { cv.Canny(b, e, lo, hiT); cv.dilate(e, e, k); tryMask(e, 'edge'); }
  const t = new cv.Mat(); cv.threshold(b, t, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
  const k2 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)); cv.morphologyEx(t, t, cv.MORPH_CLOSE, k2); tryMask(t, 'bright');
  // 評分：紙通常比桌面亮 → 「框內平均亮度 − 框外一圈平均亮度」越大越像；頂點貼著照片邊緣的（照片本身的邊、桌子木紋）扣分
  const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(Math.round(W / 25) | 1, Math.round(W / 25) | 1));
  for (const c of cands) {
    const m = cv.Mat.zeros(H, W, cv.CV_8UC1), pv = new cv.MatVector(), pm = cv.matFromArray(4, 1, cv.CV_32SC2, c.q.flatMap(p => [p.x, p.y]));
    pv.push_back(pm); cv.fillPoly(m, pv, new cv.Scalar(255)); const ring = new cv.Mat(); cv.dilate(m, ring, k3); cv.subtract(ring, m, ring);
    const mi = cv.mean(g, m)[0], mo = cv.countNonZero(ring) ? cv.mean(g, ring)[0] : mi;
    const edge = c.q.filter(p => p.x < W * 0.015 || p.y < H * 0.015 || p.x > W * 0.985 || p.y > H * 0.985).length;
    c.score = (c.a / tot) * Math.max(0.05, Math.min(2.5, (mi - mo) / 40)) * (edge ? Math.pow(0.35, edge) : 1);
    del(m, ring, pm); pv.delete();
  }
  del(rgb, g, b, e, k, t, k2, k3);
  const good = cands.filter(c => c.a < 0.985 * tot && c.score > 0.02).sort((p, q) => q.score - p.score);
  if (!good.length) return null;
  return good[0].q.map(p => ({ x: p.x / sc, y: p.y / sc }));
}
function defaultQuad(c) { const mx = c.width * 0.06, my = c.height * 0.06; return [{ x: mx, y: my }, { x: c.width - mx, y: my }, { x: c.width - mx, y: c.height - my }, { x: mx, y: c.height - my }]; }

function warp(cnv, q) {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let w = Math.max(d(q[0], q[1]), d(q[3], q[2])), hh = Math.max(d(q[0], q[3]), d(q[1], q[2]));
  const s = Math.min(1, 2400 / Math.max(w, hh)); w = Math.round(w * s); hh = Math.round(hh * s);
  const rgb = rgbOf(cv, cnv), out = new cv.Mat();
  const sp = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap(p => [p.x, p.y])), dp = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, hh, 0, hh]);
  const M = cv.getPerspectiveTransform(sp, dp); cv.warpPerspective(rgb, out, M, new cv.Size(w, hh), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
  const c = toCanvas(cv, out); del(rgb, out, sp, dp, M); return c;
}
// 去陰影：每個通道估計「紙的背景亮度」（縮小→膨脹→中值模糊→放大），原圖除以背景 → 紙變白、字保留
function flatten(rgb) {
  const ch = new cv.MatVector(); cv.split(rgb, ch); const outs = new cv.MatVector();
  const W = rgb.cols, H = rgb.rows, s = 0.25; const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
  for (let i = 0; i < 3; i++) {
    const p = ch.get(i), sm = new cv.Mat(), bg = new cv.Mat(), big = new cv.Mat();
    cv.resize(p, sm, new cv.Size(Math.max(8, Math.round(W * s)), Math.max(8, Math.round(H * s))), 0, 0, cv.INTER_AREA);
    cv.dilate(sm, sm, k); cv.medianBlur(sm, bg, 15); cv.resize(bg, big, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
    const pf = new cv.Mat(), bf = new cv.Mat(), r = new cv.Mat(); p.convertTo(pf, cv.CV_32F); big.convertTo(bf, cv.CV_32F, 1, 1);
    cv.divide(pf, bf, r, 255); const o = new cv.Mat(); r.convertTo(o, cv.CV_8U); outs.push_back(o);
    del(p, sm, bg, big, pf, bf, r, o);
  }
  const m = new cv.Mat(); cv.merge(outs, m); ch.delete(); outs.delete(); k.delete(); return m;
}
function render() {
  const rgb = rgbOf(cv, S.flat); let out;
  if (S.look === 'color') out = rgb.clone();
  else {
    const f = flatten(rgb);
    if (S.look === 'enhance') {   // 去陰影後再拉一點對比（暗字更黑）
      out = new cv.Mat(); f.convertTo(out, -1, 1.15, -30); f.delete();
    } else {
      const g = new cv.Mat(); cv.cvtColor(f, g, cv.COLOR_RGB2GRAY); f.delete();
      if (S.look === 'gray') { out = new cv.Mat(); g.convertTo(out, -1, 1.2, -40); g.delete(); }
      else { out = new cv.Mat(); const bs = Math.max(15, (Math.round(Math.min(g.cols, g.rows) / 40) | 1)); cv.adaptiveThreshold(g, out, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, bs, 14); g.delete(); }
    }
  }
  S.out = toCanvas(cv, out); del(rgb, out);
}

// ---------- 四角調整介面 ----------
function drawQuad(q = S.quad, live = false) {
  const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height); if (!q) return;
  const f = C.fitRect(live ? C.video : C.view); const u = 1 / f.s;   // 1 個螢幕像素在圖上的大小
  x.save(); x.fillStyle = 'rgba(0,0,0,.45)'; x.beginPath(); x.rect(0, 0, o.width, o.height); x.moveTo(q[0].x, q[0].y); for (let i = 3; i >= 0; i--) x.lineTo(q[i].x, q[i].y); x.closePath(); x.fill('evenodd');
  x.strokeStyle = '#ffd23f'; x.lineWidth = 2.5 * u; x.fillStyle = 'rgba(255,210,63,.10)'; x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath(); x.fill(); x.stroke();
  if (!live) for (const p of q) { x.beginPath(); x.arc(p.x, p.y, 13 * u, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 3 * u; x.strokeStyle = '#ffd23f'; x.stroke(); }
  x.restore();
}
function bindDrag(on) {
  const o = C.overlay; o.classList.toggle('interactive', on);
  o.onpointerdown = on ? e => {
    const p = C.toImage(e, C.view), f = C.fitRect(C.view); let best = -1, bd = 40 / f.s;
    S.quad.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) { S.drag = best; o.setPointerCapture(e.pointerId); e.preventDefault(); }
  } : null;
  o.onpointermove = on ? e => { if (S.drag < 0) return; const p = C.toImage(e, C.view); S.quad[S.drag] = { x: Math.min(C.view.width, Math.max(0, p.x)), y: Math.min(C.view.height, Math.max(0, p.y)) }; drawQuad(); } : null;
  o.onpointerup = o.onpointercancel = on ? () => { S.drag = -1; } : null;
}

function adjustUI() {
  S.step = 'adjust'; C.compare(null); C.show(S.src); drawQuad(); bindDrag(true);
  C.setHud(C.pill(S.auto ? '✓ 已自動找到文件，可拖曳四個角微調' : '沒找到明顯的紙張邊緣：請拖曳四個角對準文件', S.auto ? 'ok' : 'warn'));
  C.setPanel(
    C.h('div', { class: 'sec' }, C.h('h3', {}, '步驟 1／2：對準文件四個角', C.h('small', {}, S.pages.length ? `已掃 ${S.pages.length} 頁` : '')),
      C.h('div', { class: 'btns' },
        C.h('button', { class: 'btn pri full', onclick: finish }, '✓ 完成裁切'),
        C.h('button', { class: 'btn', onclick: () => { const q = detectQuad(S.src); S.auto = !!q; S.quad = q || defaultQuad(S.src); adjustUI(); } }, '自動偵測'),
        C.h('button', { class: 'btn', onclick: () => { S.quad = [{ x: 0, y: 0 }, { x: S.src.width, y: 0 }, { x: S.src.width, y: S.src.height }, { x: 0, y: S.src.height }]; drawQuad(); } }, '整張'))),
    C.h('p', { class: 'tiny' }, '小技巧：紙放在深色桌面上、整張入鏡，自動偵測最準。'));
}
async function finish() {
  bindDrag(false); C.clearOverlay();
  await C.busy('拉正並增強文件…', async () => { await C.nextFrame(); S.flat = warp(S.src, S.quad); render(); });
  resultUI();
}
function resultUI() {
  S.step = 'result'; C.show(S.out); C.compare(S.look === 'color' ? null : S.flat);
  C.setHud(C.pill('拖曳中間的線：比較「拉正後原色」與「增強後」'));
  const looks = C.seg([['enhance', '增強'], ['bw', '黑白'], ['gray', '灰階'], ['color', '原色']], S.look, async k => { S.look = k; await C.busy('套用中…', async () => render()); resultUI(); });
  C.setPanel(
    C.h('div', { class: 'sec' }, C.h('h3', {}, '步驟 2／2：選擇效果', C.h('small', {}, `${S.out.width}×${S.out.height}`)), looks),
    C.h('div', { class: 'sec' }, C.h('div', { class: 'btns' },
      C.h('button', { class: 'btn pri full', onclick: ocr }, '🔤 辨識文字'),
      C.h('button', { class: 'btn full', onclick: () => C.keep(S.out, 'scan', '掃描') }, '儲存圖片'))),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '多頁 PDF', C.h('small', {}, S.pages.length ? `已加入 ${S.pages.length} 頁` : '')),
      C.h('div', { class: 'btns' },
        C.h('button', { class: 'btn full', onclick: addPage }, '＋ 加入這頁，再掃下一頁'),
        C.h('button', { class: 'btn full', onclick: savePdf }, `存成 PDF（${S.pages.length + 1} 頁）`)),
      C.h('button', { class: 'btn ghost sm', style: { marginTop: '6px' }, onclick: adjustUI }, '← 重新調整四個角')),
    C.h('div', { id: 'ocrBox' }));
}
function addPage() { S.pages.push(C.cloneCanvas(S.out, 2000)); C.toast(`已加入第 ${S.pages.length} 頁。拍下一頁或選下一張照片吧！`); resultUI(); }
async function savePdf() {
  const pages = [...S.pages, S.out];
  const bytes = await C.busy('製作 PDF…', () => makePdf(pages));
  await C.addWork(await C.canvasBlob(S.out), 'scan', `PDF ${pages.length} 頁`);
  await C.saveBlob(new Blob([bytes], { type: 'application/pdf' }), `AI相機_掃描_${pages.length}頁.pdf`, { title: '掃描文件' });
  S.pages = []; resultUI();
}
// 極簡 PDF：每頁一張 JPEG（A4 寬，高度依比例）
async function makePdf(pages) {
  const enc = new TextEncoder(); const parts = []; const offs = []; let len = 0;
  const push = b => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length; const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  for (let i = 0; i < n; i++) {
    const p = pages[i]; const jpg = new Uint8Array(await (await C.canvasBlob(p, 'image/jpeg', 0.88)).arrayBuffer());
    const W = 595.28, H = +(W * p.height / p.width).toFixed(2), b = 3 + i * 3;
    obj(b, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${b + 1} 0 R >> >> /Contents ${b + 2} 0 R >>`);
    obj(b + 1, [`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
    const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`; obj(b + 2, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
  }
  const total = 3 + n * 3; const xref = len; let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}

let worker = null;
async function ocr() {
  const box = C.$('#ocrBox');
  try {
    const text = await C.busy('準備文字辨識（第一次要下載中文字庫約 5 MB）…', async (prog, msg) => {
      const T = await loadTess();
      if (!worker) worker = await T.createWorker(['chi_tra', 'eng'], 1, {
        workerPath: url('lib/tess/worker.min.js'), corePath: url('lib/tess/'), langPath: url('lib/tess/lang'), gzip: true,
        logger: m => { if (m.status === 'recognizing text') { msg('辨識文字中…'); prog(m.progress); } else if (/load|initializ/.test(m.status)) msg('載入中文＋英文字庫…'); } });
      const src = S.look === 'color' ? S.out : S.out;   // 增強/黑白版字最清楚
      const big = C.cloneCanvas(src, 2000);
      const r = await worker.recognize(big);
      return tidy(r.data.text);
    });
    const ta = C.h('textarea', { class: 'ocr', 'aria-label': '辨識出的文字' }); ta.value = text || '';
    box.innerHTML = ''; box.append(C.h('div', { class: 'sec' }, C.h('h3', {}, '辨識出的文字', C.h('small', {}, `${(text || '').replace(/\s/g, '').length} 字，可直接修改`)), ta,
      C.h('div', { class: 'btns', style: { marginTop: '8px' } },
        C.h('button', { class: 'btn pri', onclick: async () => { try { await navigator.clipboard.writeText(ta.value); C.toast('已複製'); } catch (e) { ta.select(); document.execCommand('copy'); C.toast('已複製'); } } }, '複製全部'),
        C.h('button', { class: 'btn', onclick: () => C.saveBlob(new Blob([ta.value], { type: 'text/plain' }), 'AI相機_文字.txt') }, '存成 .txt'))));
    if (!text.trim()) C.toast('沒有辨識到文字。請確認照片裡有清楚的印刷字。', 4000);
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { C.toast(C.errMsg(e), 4000); console.error(e); }
}
// 中文字之間不要空格；多餘空行合併
export function tidy(t) {
  const cjk = '\\u3000-\\u303f\\u3400-\\u9fff\\uff00-\\uffef';
  return (t || '').replace(new RegExp(`([${cjk}])[ \\t]+(?=[${cjk}])`, 'g'), '$1').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export default {
  id: 'scan', name: '掃描', chip: '文件掃描＋文字辨識', camera: 'environment', mirror: false,
  samples: [{ src: 'samples/doc_notes.jpg', label: '桌上的筆記' }, { src: 'samples/doc_receipt.jpg', label: '收據' }],
  chapters: '第 2 章 Canny 邊緣、第 4 章 輪廓與直線、第 11 章 透視變換（Homography）、第 3 章 形態學（估計紙張背景去陰影）、第 15 章 自適應閾值（黑白）、第 8 章 OCR（Tesseract，網頁版用 Tesseract.js＋繁中字庫）。',
  help: `<p>把紙本文件拍成「像掃描機掃的」：自動找到紙的四個角、拉正、去掉陰影，還能把字辨識成可複製的文字，或把多頁存成一份 PDF。</p>
  <ul><li>按快門開相機：畫面上會即時框出偵測到的紙張，對準後再按一次快門。</li><li>也可以按「照片」用相簿裡拍好的照片。</li><li>四個角不準時，直接用手指拖曳白色圓點。</li><li>效果：「增強」適合一般文件、「黑白」最像影印、「原色」保留照片顏色。</li></ul>`,
  async enter() { cv = await C.busy('載入影像引擎（第一次約 10 MB）…', () => loadCV()); },
  leave() { bindDrag(false); C.clearOverlay(); },
  async onPhoto(cnv, { camera } = {}) {
    S.src = cnv; S.look = 'enhance';
    const q = camera && S.liveQuad ? S.liveQuad.map(p => ({ x: p.x, y: p.y })) : detectQuad(cnv);
    S.auto = !!q; S.quad = q || defaultQuad(cnv); adjustUI();
  },
  liveStart() { S.liveQuad = null; C.setHud(C.pill('把整張紙放進畫面，對準後按快門')); C.setPanel(C.h('p', { class: 'muted' }, '偵測到紙張時會出現黃色框。光線充足、紙放在深色桌面上最準。')); },
  async liveFrame(v, t) {
    if (t - S.lastDetect < 250) return; S.lastDetect = t;
    const f = C.grabFrame(false); const q = detectQuad(f); S.liveQuad = q;
    drawQuad(q, true);
    C.setHud(C.pill(q ? '✓ 找到文件了，按快門拍下' : '把整張紙放進畫面…', q ? 'ok' : ''));
  },
  liveStop() { C.clearOverlay(); },
};

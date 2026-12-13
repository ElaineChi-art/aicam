// 共用介面工具：畫面、忙碌提示、前後對比、相機、存檔/分享、作品集
export const $ = s => document.querySelector(s);
export const view = $('#view'), overlay = $('#overlay'), video = $('#video'), stage = $('#stage');
export const panel = $('#panel'), hud = $('#hud');
export const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

// ---------- DOM 小工具 ----------
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}
export function slider(label, min, max, val, onInput, fmt = v => v) {
  const inp = h('input', { type: 'range', min, max, value: val, step: 1 }); const out = h('output', {}, fmt(val));
  const paint = () => inp.style.setProperty('--p', ((inp.value - min) / (max - min) * 100) + '%'); paint();
  inp.addEventListener('input', () => { out.textContent = fmt(+inp.value); paint(); onInput(+inp.value, false); });
  inp.addEventListener('change', () => onInput(+inp.value, true));
  const el = h('div', { class: 'slider' }, h('span', {}, label), inp, out);
  el.set = v => { inp.value = v; out.textContent = fmt(v); paint(); }; return el;
}
export function seg(options, cur, onPick) {
  const el = h('div', { class: 'seg', role: 'tablist' });
  const draw = () => { el.innerHTML = ''; for (const [k, label] of options) el.append(h('button', { class: k === cur ? 'on' : '', role: 'tab', onclick: () => { if (k === cur) return; cur = k; draw(); onPick(k); } }, label)); };
  draw(); el.set = k => { cur = k; draw(); }; return el;
}
export function setPanel(...nodes) { panel.innerHTML = ''; panel.append(...nodes.flat().filter(Boolean)); }
export function setHud(...nodes) { hud.innerHTML = ''; hud.append(...nodes.flat().filter(Boolean)); }
export const pill = (text, cls = '') => h('span', { class: 'pill ' + cls }, text);

// ---------- 提示 ----------
let toastT;
export function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
let busyN = 0;
export async function busy(msg, fn) {
  const b = $('#busy'); busyN++; b.hidden = false; $('#busyText').textContent = msg; $('#busyBar').parentElement.classList.remove('on');
  await nextFrame();
  try { return await fn(p => { const bar = $('#busyBar'); bar.parentElement.classList.add('on'); bar.style.width = Math.round(p * 100) + '%'; }, m => { $('#busyText').textContent = m; }); }
  finally { if (--busyN <= 0) { busyN = 0; b.hidden = true; } }
}
export function flash() { const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
export function errMsg(e) {
  const m = String(e && e.message || e);
  if (/memory|alloc/i.test(m)) return '記憶體不足：照片太大了，請換一張小一點的照片再試。';
  if (/fetch|下載失敗|network|Failed to load/i.test(m)) return '下載 AI 模型失敗，請確認網路連線後再試一次。';
  return m.length > 140 ? m.slice(0, 140) + '…' : m;
}
export function sheet(nodeOrHtml) {
  const w = $('#sheetWrap'), b = $('#sheetBody'); b.innerHTML = '';
  if (typeof nodeOrHtml === 'string') b.innerHTML = nodeOrHtml; else b.append(nodeOrHtml);
  w.hidden = false; $('#sheet').scrollTop = 0;
}
export function closeSheet() { $('#sheetWrap').hidden = true; }

// ---------- 畫布 ----------
export function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
export function cloneCanvas(src, maxSide = Infinity) {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height)); const c = canvasOf(src.width * s, src.height * s);
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c;
}
// 顯示一張圖（overlay 同尺寸，方便畫框）
let shown = null, before = null, cmpX = 0.5;
export function show(cnv) {
  shown = cnv; view.width = cnv.width; view.height = cnv.height; overlay.width = cnv.width; overlay.height = cnv.height;
  paint(); view.style.display = 'block';
}
export function shownCanvas() { return shown; }
function paint() {
  if (!shown) return; const x = view.getContext('2d'); x.clearRect(0, 0, view.width, view.height); x.drawImage(shown, 0, 0);
  if (before && !$('#compare').hidden) {
    const w = Math.round(view.width * cmpX); if (w > 0) x.drawImage(before, 0, 0, before.width * cmpX, before.height, 0, 0, w, view.height);
  }
}
export function clearOverlay() { overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height); }
// 畫面上 object-fit: contain 的實際位置（換算點擊座標用）
export function fitRect(el = view) {
  const r = el.getBoundingClientRect(), iw = el.width || el.videoWidth, ih = el.height || el.videoHeight, s = Math.min(r.width / iw, r.height / ih);
  return { x: r.left + (r.width - iw * s) / 2, y: r.top + (r.height - ih * s) / 2, s, w: iw * s, h: ih * s };
}
export function toImage(ev, el = view) { const f = fitRect(el); return { x: (ev.clientX - f.x) / f.s, y: (ev.clientY - f.y) / f.s }; }
// 前後對比（拖曳中間的線）
export function compare(beforeCnv) {
  before = beforeCnv; const c = $('#compare');
  if (!beforeCnv) { c.hidden = true; paint(); return; }
  c.hidden = false; cmpX = 0.5; placeLine(); paint();
}
function placeLine() { const f = fitRect(); const r = stage.getBoundingClientRect(); $('#cmpLine').style.left = (f.x - r.left + f.w * cmpX) + 'px'; }
{
  const c = $('#compare'); let drag = false;
  const mv = e => { const f = fitRect(); cmpX = Math.min(1, Math.max(0, (e.clientX - f.x) / f.w)); placeLine(); paint(); };
  c.addEventListener('pointerdown', e => { drag = true; c.setPointerCapture(e.pointerId); mv(e); });
  c.addEventListener('pointermove', e => drag && mv(e));
  c.addEventListener('pointerup', () => drag = false); c.addEventListener('pointercancel', () => drag = false);
  addEventListener('resize', () => { if (!c.hidden) placeLine(); });
}
export function hideView() { view.style.display = 'none'; clearOverlay(); compare(null); shown = null; }

// ---------- 讀照片 ----------
export async function fileToCanvas(file, maxSide = 2400, exact = false) {
  if (!file) throw new Error('沒有選到檔案');
  if (file.type && !file.type.startsWith('image/')) throw new Error('這不是圖片檔，請選 JPG、PNG 或 iPhone 照片（HEIC）。');
  let bmp;
  try { bmp = await createImageBitmap(file, exact ? { imageOrientation: 'from-image', colorSpaceConversion: 'none', premultiplyAlpha: 'none' } : { imageOrientation: 'from-image' }); }
  catch (e) {
    try { bmp = await new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = URL.createObjectURL(file); }); }
    catch (e2) { throw new Error(/heic|heif/i.test(file.type + file.name) ? '這個瀏覽器讀不了 HEIC（iPhone 原檔）。請用 iPhone 的 Safari 開，或先把照片轉成 JPG。' : '這張照片打不開（檔案可能損壞或格式不支援）。'); }
  }
  const w = bmp.width || bmp.naturalWidth, hh = bmp.height || bmp.naturalHeight;
  if (Math.min(w, hh) < 32) throw new Error('圖片太小了，請換一張大一點的照片。');
  const s = Math.min(1, maxSide / Math.max(w, hh)); const c = canvasOf(w * s, hh * s); const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  c.resized = s < 1; c.origW = w; c.origH = hh; return c;
}
export async function urlToCanvas(u, maxSide = 2400) {
  const r = await fetch(u); if (!r.ok) throw new Error('範例照片下載失敗'); return fileToCanvas(new File([await r.blob()], u.split('/').pop(), { type: r.headers.get('content-type') || 'image/jpeg' }), maxSide);
}

// ---------- 相機 ----------
export const camera = { stream: null, facing: 'environment', supported: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext };
export async function startCamera(facing = camera.facing, mirrorFront = true) {
  if (!camera.supported) throw new Error(window.isSecureContext ? '這個瀏覽器不支援相機。' : '這個網址不是 HTTPS，瀏覽器不允許開相機。請改用「照片」按鈕（iPhone 會讓你直接拍照）。');
  stopCamera(); camera.facing = facing;
  try {
    camera.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
  } catch (e) {
    if (e.name === 'NotAllowedError') throw new Error('相機權限被拒絕了。請到瀏覽器設定允許這個網站使用相機，或改用「照片」按鈕。');
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') throw new Error('找不到可用的相機。可以改用「照片」按鈕選一張照片。');
    throw e;
  }
  video.srcObject = camera.stream; video.classList.add('on'); video.classList.toggle('mirror', facing === 'user' && mirrorFront);
  const tmo = ms => new Promise(r => setTimeout(r, ms));
  await Promise.race([video.play().catch(() => {}), tmo(2500)]);   // 有些情況 play() 會一直不回應，不能卡住
  for (let i = 0; !video.videoWidth && i < 100; i++) await tmo(50);
  if (!video.videoWidth) throw new Error('相機開啟了但沒有畫面。請關掉其他正在用相機的 App 後再試一次。');
  return video;
}
export function stopCamera() {
  if (camera.stream) camera.stream.getTracks().forEach(t => t.stop());
  camera.stream = null; video.srcObject = null; video.classList.remove('on', 'mirror');
}
export function grabFrame(mirror = false) {
  const c = canvasOf(video.videoWidth, video.videoHeight); const x = c.getContext('2d');
  if (mirror) { x.translate(c.width, 0); x.scale(-1, 1); } x.drawImage(video, 0, 0); return c;
}

// ---------- 存檔 / 分享 / 作品集 ----------
export function canvasBlob(c, type = 'image/jpeg', q = 0.92) { return new Promise(r => c.toBlob(r, type, q)); }
export async function saveBlob(blob, name, { title } = {}) {
  const file = new File([blob], name, { type: blob.type });
  const mobile = matchMedia('(pointer:coarse)').matches;
  if (mobile && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: title || name }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancel'; }
  }
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000); toast('已下載：' + name); return 'download';
}
const DB = 'aicam', STORE = 'works';
function db() { return new Promise((ok, bad) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }); }
export async function addWork(blob, mode, title) {
  try {
    const d = await db(); const id = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    await new Promise((ok, bad) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put({ id, ts: Date.now(), mode, title, blob }); t.oncomplete = ok; t.onerror = () => bad(t.error); });
    const all = await listWorks(); for (const w of all.slice(60)) await delWork(w.id);   // 最多留 60 件
    updateBadge(); return id;
  } catch (e) { console.warn(e); }
}
export async function listWorks() {
  try { const d = await db(); return await new Promise((ok, bad) => { const r = d.transaction(STORE).objectStore(STORE).getAll(); r.onsuccess = () => ok(r.result.sort((a, b) => b.ts - a.ts)); r.onerror = () => bad(r.error); }); }
  catch (e) { return []; }
}
export async function delWork(id) { const d = await db(); await new Promise(ok => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(id); t.oncomplete = ok; }); updateBadge(); }
export async function updateBadge() { const n = (await listWorks()).length; const b = $('#galleryCount'); b.hidden = !n; b.textContent = n; }
// 存一張成果：放進作品集＋下載/分享
export async function keep(cnv, mode, title, { type = 'image/jpeg', name } = {}) {
  const blob = await canvasBlob(cnv, type, 0.93); await addWork(blob, mode, title);
  const ext = type === 'image/png' ? 'png' : 'jpg';
  const fn = name || `AI相機_${title}_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.${ext}`;
  return saveBlob(blob, fn, { title });
}
// 字型
export const FONT = '-apple-system,"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';

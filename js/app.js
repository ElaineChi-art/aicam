// AI 相機：外殼（模式切換、快門、相機、範例、作品集、說明）
import * as C from './core.js';
import scan from './modes/scan.js';
import portrait from './modes/portrait.js';
import filters from './modes/filters.js';
import detect from './modes/detect.js';
import plate from './modes/plate.js';
import gesture from './modes/gesture.js';
import guard from './modes/guard.js';
import digits from './modes/digits.js';
import lab from './modes/lab.js';
import { ABOUT } from './about.js';

const MODES = [scan, portrait, filters, detect, plate, gesture, guard, digits, lab];
const S = { mode: null, live: false, loop: 0, sample: {}, busyFrame: false, facing: {} };
window.__aicam = S;   // 測試用

const modesNav = C.$('#modes'), shutter = C.$('#shutter');
for (const m of MODES) modesNav.append(C.h('button', { 'data-id': m.id, onclick: () => select(m.id) }, m.name));

export function isLive() { return S.live; }
async function select(id, { keepSample = false } = {}) {
  const m = MODES.find(x => x.id === id) || MODES[0];
  if (S.mode === m) return;
  if (S.mode) { await stopLive(); try { S.mode.leave?.(); } catch (e) { console.warn(e); } }
  S.mode = m; history.replaceState(null, '', '#' + m.id);
  for (const b of modesNav.children) { const on = b.dataset.id === m.id; b.classList.toggle('on', on); if (on) b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }
  C.$('#modeChip').textContent = m.chip; C.setPanel(); C.setHud(); C.hideView(); C.$('#empty').hidden = true;
  C.$('#sampleBtn').hidden = !(m.samples && m.samples.length);
  refreshShutter();
  try { await m.enter?.(api); } catch (e) { C.toast(C.errMsg(e), 4000); console.error(e); }
  if (S.mode === m && !S.live && m.samples?.length && !m.noAutoSample) await loadSample(S.sample[m.id] || 0);
}
function refreshShutter() {
  const m = S.mode; shutter.className = 'shutter ' + (S.live ? 'go' : 'cam');
  shutter.setAttribute('aria-label', S.live ? (m.shutterLabel || '拍照') : (m.camera ? '開相機' : '選照片'));
  C.$('#flipBtn').hidden = !(S.live && m.camera);
  shutter.innerHTML = S.live ? '<i></i>' : '<i style="display:grid;place-items:center;background:#fff"><svg viewBox="0 0 24 24" style="color:#111;width:26px;height:26px"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></i>';
}
async function loadSample(i) {
  const m = S.mode; const list = m.samples; if (!list?.length) return;
  i = ((i % list.length) + list.length) % list.length; S.sample[m.id] = i;
  await stopLive();
  const s = list[i];
  try {
    const cnv = await C.busy('載入範例照片…', () => C.urlToCanvas(s.src, m.maxSide || 2400));
    if (S.mode !== m || S.live) return;
    await m.onPhoto(cnv, { sample: s, api });
  } catch (e) { C.toast(C.errMsg(e), 4000); console.error(e); }
}
async function startLive() {
  const m = S.mode; if (!m.camera) return;
  try {
    C.compare(null); C.setHud();
    await C.startCamera(S.facing[m.id] || m.camera, m.mirror !== false);
    if (S.mode !== m) { C.stopCamera(); return; }
    S.live = true; refreshShutter(); C.$('#view').style.display = 'none';
    C.overlay.width = C.video.videoWidth; C.overlay.height = C.video.videoHeight;
    await m.liveStart?.(api);
    const tick = async t => {
      if (!S.live || S.mode !== m) return;
      if (!S.busyFrame && m.liveFrame && C.video.readyState >= 2) {
        S.busyFrame = true;
        try { if (C.overlay.width !== C.video.videoWidth) { C.overlay.width = C.video.videoWidth; C.overlay.height = C.video.videoHeight; } await m.liveFrame(C.video, t, api); }
        catch (e) { console.warn(e); } finally { S.busyFrame = false; }
      }
      S.loop = requestAnimationFrame(tick);
    };
    S.loop = requestAnimationFrame(tick);
  } catch (e) {
    S.live = false; refreshShutter();
    C.sheet(C.h('div', {}, C.h('h2', {}, '沒辦法開相機'), C.h('p', {}, C.errMsg(e)),
      C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri', onclick: () => { C.closeSheet(); C.$('#file').click(); } }, '改用照片'), C.h('button', { class: 'btn', onclick: C.closeSheet }, '好'))));
  }
}
async function stopLive() {
  if (!S.live) return; S.live = false; cancelAnimationFrame(S.loop);
  try { await S.mode?.liveStop?.(api); } catch (e) { console.warn(e); }
  C.stopCamera(); C.clearOverlay(); refreshShutter();
}
const api = { startLive, stopLive, isLive: () => S.live, loadSample, refreshShutter, select, pickFile: (accept = 'image/*') => { const f = C.$('#file'); f.accept = accept; f.click(); } };

shutter.addEventListener('click', async () => {
  const m = S.mode; if (!m) return;
  if (S.live) {
    if (m.onShutterLive) return m.onShutterLive(api);
    const mirror = C.camera.facing === 'user' && m.mirror !== false;
    const frame = C.grabFrame(mirror); C.flash(); await stopLive(); C.$('#view').style.display = 'block';
    try { await m.onPhoto(frame, { camera: true, api }); } catch (e) { C.toast(C.errMsg(e), 4000); console.error(e); }
    return;
  }
  if (m.camera && C.camera.supported) return startLive();
  api.pickFile(m.accept || 'image/*');
});
C.$('#flipBtn').addEventListener('click', async () => { const m = S.mode; S.facing[m.id] = C.camera.facing === 'user' ? 'environment' : 'user'; await stopLive(); await startLive(); });
C.$('#pickBtn').addEventListener('click', () => api.pickFile(S.mode.accept || 'image/*'));
C.$('#sampleBtn').addEventListener('click', () => loadSample((S.sample[S.mode.id] || 0) + 1));
C.$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const m = S.mode; await stopLive();
  try {
    if (f.type.startsWith('video/')) { if (m.onVideo) await m.onVideo(f, api); else C.toast('這個模式只能用照片'); return; }
    const cnv = await C.busy('讀取照片…', () => C.fileToCanvas(f, m.maxSide || 2400, !!m.exactPixels));
    setPickThumb(cnv);
    await m.onPhoto(cnv, { file: f, api });
  } catch (err) { C.toast(C.errMsg(err), 4500); console.error(err); }
});
function setPickThumb(cnv) { const t = C.cloneCanvas(cnv, 120); const img = new Image(); img.src = t.toDataURL('image/jpeg', .8); const th = C.$('#pickThumb'); th.innerHTML = ''; th.append(img); }

// 模式列：滑動也能切換
let navT; modesNav.addEventListener('scroll', () => {
  clearTimeout(navT); navT = setTimeout(() => {
    const r = modesNav.getBoundingClientRect(), mid = r.left + r.width / 2; let best = null, bd = 1e9;
    for (const b of modesNav.children) { const br = b.getBoundingClientRect(), d = Math.abs(br.left + br.width / 2 - mid); if (d < bd) { bd = d; best = b; } }
    if (best && best.dataset.id !== S.mode?.id && matchMedia('(pointer:coarse)').matches) select(best.dataset.id);
  }, 160);
}, { passive: true });
addEventListener('keydown', e => {
  if (e.target.closest('input,textarea,select')) return;
  const i = MODES.indexOf(S.mode);
  if (e.key === 'ArrowRight' && e.altKey) select(MODES[(i + 1) % MODES.length].id);
  if (e.key === 'ArrowLeft' && e.altKey) select(MODES[(i - 1 + MODES.length) % MODES.length].id);
  if (e.key === 'Escape') C.closeSheet();
});

// 說明、關於、作品集
C.$('#helpBtn').addEventListener('click', () => C.sheet(`<h2>${S.mode.name}</h2>${S.mode.help}<h4>用到書上的哪些技術</h4><p>${S.mode.chapters}</p>`));
C.$('#aboutBtn').addEventListener('click', () => C.sheet(ABOUT));
C.$('#sheetClose').addEventListener('click', C.closeSheet);
C.$('#sheetWrap').addEventListener('click', e => { if (e.target.id === 'sheetWrap') C.closeSheet(); });
C.$('#galleryBtn').addEventListener('click', openGallery);
async function openGallery() {
  const works = await C.listWorks(); const box = C.h('div', {}, C.h('h2', {}, '我的作品'), C.h('p', {}, works.length ? `共 ${works.length} 件，存在這台裝置的瀏覽器裡（不會上傳）。點一下可以分享或下載。` : '還沒有作品。在任何模式按「儲存」，成果就會出現在這裡。'));
  const g = C.h('div', { class: 'gal' });
  for (const w of works) {
    const u = URL.createObjectURL(w.blob);
    g.append(C.h('figure', {}, C.h('img', { src: u, alt: w.title, onclick: () => openWork(w, u) }), C.h('figcaption', {}, `${w.title}・${new Date(w.ts).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`)));
  }
  box.append(g); C.sheet(box);
}
function openWork(w, u) {
  C.sheet(C.h('div', {}, C.h('h2', {}, w.title), C.h('img', { src: u, style: { width: '100%', borderRadius: '14px', marginTop: '8px' } }),
    C.h('div', { class: 'btns', style: { marginTop: '12px' } },
      C.h('button', { class: 'btn pri', onclick: () => C.saveBlob(w.blob, `AI相機_${w.title}.${w.blob.type.includes('png') ? 'png' : 'jpg'}`) }, '分享／下載'),
      C.h('button', { class: 'btn', onclick: async () => { await C.delWork(w.id); openGallery(); } }, '刪除'),
      C.h('button', { class: 'btn ghost', onclick: openGallery }, '回作品集'))));
}
C.updateBadge();

// 第一次打開：簡短介紹
if (!localStorage.getItem('aicam-intro')) {
  C.sheet(`<h2>歡迎使用 AI 相機</h2><p>九種相機模式都在下方，左右滑動切換。每個模式都放了範例照片，打開就能看效果；也可以按中間的快門開相機，或按左下「照片」用自己的照片。</p>
  <p>🔒 <b>所有運算都在你的裝置上完成</b>，照片不會上傳到任何伺服器。第一次用某個模式時要下載 AI 模型（幾 MB 到 30 多 MB），之後就快了。</p>
  <div class="btns"><button class="btn pri" onclick="document.getElementById('sheetWrap').hidden=true">開始使用</button></div>`);
  localStorage.setItem('aicam-intro', '1');
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
select((location.hash || '').slice(1) || 'scan');

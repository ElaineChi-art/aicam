// 需要時才載入的大型函式庫（第一次會下載，之後瀏覽器會快取）
const ROOT = new URL('../', import.meta.url).href;
export const url = p => ROOT + p;
const once = {};
function script(src) {
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = () => bad(new Error('下載失敗：' + src.split('/').pop())); document.head.appendChild(s); });
}
// 有進度的下載（給大檔用：模型）
export async function fetchBuf(path, onProg) {
  const r = await fetch(url(path)); if (!r.ok) throw new Error('下載失敗：' + path);
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !total || !onProg) return new Uint8Array(await r.arrayBuffer());
  const rd = r.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProg(got / total); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
export function loadCV() {
  return once.cv ??= (async () => {
    await script(url('lib/opencv.js'));
    let cv = window.cv;
    if (cv instanceof Promise) cv = await cv;
    // Emscripten 模組物件自己有 then()，不能直接 await（會無限遞迴卡死）→ 等到 cv.Mat 出現
    for (let i = 0; !cv.Mat && i < 600; i++) await new Promise(r => setTimeout(r, 50));
    if (!cv.Mat) throw new Error('影像引擎初始化失敗，請重新整理頁面');
    if (typeof cv.then === 'function') delete cv.then;
    window.cv = cv; return cv;
  })().catch(e => { once.cv = null; throw e; });
}
export function loadORT() {
  return once.ort ??= (async () => {
    await script(url('lib/ort/ort.wasm.min.js'));
    const ort = window.ort; ort.env.wasm.wasmPaths = url('lib/ort/'); ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
    return ort;
  })().catch(e => { once.ort = null; throw e; });
}
const sessions = {};
export async function onnx(name, onProg) {
  const ort = await loadORT();
  return sessions[name] ??= (async () => {
    const buf = await fetchBuf('models/' + name, onProg);
    return ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  })().catch(e => { delete sessions[name]; throw e; });
}
export function loadMP() {
  return once.mp ??= (async () => {
    const vision = await import(url('lib/mp/vision_bundle.mjs'));
    const files = await vision.FilesetResolver.forVisionTasks(url('lib/mp/wasm'));
    return { vision, files };
  })().catch(e => { once.mp = null; throw e; });
}
const mpTasks = {};
// kind: 'gesture' | 'face'；mode: 'IMAGE' | 'VIDEO'
export async function mpTask(kind, mode) {
  const key = kind + mode;
  return mpTasks[key] ??= (async () => {
    const { vision, files } = await loadMP();
    const make = async delegate => {
      if (kind === 'gesture') return vision.GestureRecognizer.createFromOptions(files, { baseOptions: { modelAssetPath: url('models/gesture_recognizer.task'), delegate }, runningMode: mode, numHands: 2 });
      return vision.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: url('models/face_landmarker.task'), delegate }, runningMode: mode, numFaces: 4, outputFaceBlendshapes: false });
    };
    // 實測：GPU 代理第一次推論要編譯著色器，Safari(Apple GPU) 卡 40 秒以上；CPU(XNNPACK) 首次約 0.3 秒、之後約 0.1 秒，所以一律用 CPU
    return await make('CPU');
  })().catch(e => { delete mpTasks[key]; throw e; });
}
export function loadTess() {
  return once.tess ??= (async () => {
    await script(url('lib/tess/tesseract.min.js'));
    return window.Tesseract;
  })().catch(e => { once.tess = null; throw e; });
}

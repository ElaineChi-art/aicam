// 離線快取：程式外殼「先上網、失敗用快取」；函式庫、模型、範例「先用快取」（很大，下載一次就好）
const V = 'aicam-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/core.js', 'js/libs.js', 'js/cvutil.js', 'js/about.js', 'js/yolo.js', 'js/plate.js',
  'js/modes/scan.js', 'js/modes/portrait.js', 'js/modes/filters.js', 'js/modes/detect.js', 'js/modes/plate.js', 'js/modes/gesture.js', 'js/modes/guard.js', 'js/modes/digits.js', 'js/modes/lab.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const heavy = /\/(lib|models|samples|game\/assets)\//.test(u.pathname);
  if (!heavy) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(ca => ca.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).then(res => { if (res.ok && res.status === 200) { const c = res.clone(); caches.open(V).then(ca => ca.put(e.request, c)); } return res; })));
});

// 照片防偽：易損浮水印（第14章 LSB 最低位元替換）
//  ‧ 藍色通道最低位元＝由「密語」產生的亂數 → 任何地方被改過，那一區的位元就對不上 → 標出竄改位置
//  ‧ 紅色通道最低位元＝版權文字＋時間（以密語加密、重複寫滿整張，多數決讀回）→ 驗證時不用再輸入版權文字
//  ‧ 肉眼完全看不出（每個像素最多差 1／255）；只能存 PNG，轉 JPEG／縮放／截圖都會讓浮水印失效（這正是易損浮水印的用途）
import * as C from '../core.js';
const S = { tab: 'embed', src: null, marked: null, text: '© 我的作品', key: '', checked: null, verify: null };
const enc = new TextEncoder(), dec = new TextDecoder();
async function sha(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? enc.encode(s) : s)); }
function sfc32(a, b, c, d) { return () => { a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0; let t = (a + b) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); d = (d + 1) | 0; t = (t + d) | 0; c = (c + t) | 0; return t >>> 0; }; }
async function stream(key, tag, n) {   // n 個亂數位元（0/1）
  const h = await sha('aicam-guard-v1|' + tag + '|' + key), v = new DataView(h.buffer); const r = sfc32(v.getUint32(0), v.getUint32(4), v.getUint32(8), v.getUint32(12));
  for (let i = 0; i < 12; i++) r(); const out = new Uint8Array(n); let w = 0;
  for (let i = 0; i < n; i++) { if ((i & 31) === 0) w = r(); out[i] = (w >>> (i & 31)) & 1; } return out;
}
async function frameBits(text) {   // [長度 2 bytes][內容][雜湊 4 bytes] → 位元
  const body = enc.encode(text).slice(0, 240); const h = (await sha(body)).slice(0, 4); const f = new Uint8Array(2 + body.length + 4);
  f[0] = body.length >> 8; f[1] = body.length & 255; f.set(body, 2); f.set(h, 2 + body.length);
  const bits = new Uint8Array(f.length * 8); for (let i = 0; i < bits.length; i++) bits[i] = (f[i >> 3] >> (7 - (i & 7))) & 1; return bits;
}
const px = c => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
async function embed(src, text, key) {
  const c = C.cloneCanvas(src), id = px(c), d = id.data, n = c.width * c.height;
  const kb = await stream(key, 'B', n), kr = await stream(key, 'R', n), fb = await frameBits(text);
  let diff = 0;
  for (let i = 0; i < n; i++) {
    const j = i * 4, nb = (d[j + 2] & 254) | kb[i], nr = (d[j] & 254) | (fb[i % fb.length] ^ kr[i]);
    diff += (nb - d[j + 2]) ** 2 + (nr - d[j]) ** 2; d[j + 2] = nb; d[j] = nr; d[j + 3] = 255;
  }
  c.getContext('2d').putImageData(id, 0, 0);
  const mse = diff / (n * 3); c.psnr = mse ? 10 * Math.log10(255 * 255 / mse) : 99; return c;
}
async function readPayload(d, n, kr) {   // 試每一種可能的長度，多數決取回文字
  const L = 1600 * 8; const votes = new Int32Array(Math.min(L, n)); const bits = new Uint8Array(n);
  for (let i = 0; i < n; i++) bits[i] = (d[i * 4] & 1) ^ kr[i];
  for (let len = 0; len <= 240; len++) {
    const FL = (2 + len + 4) * 8; if (FL * 3 > n) break;
    // 先只看前 16 位元（長度欄位）是否吻合，省時間
    const hdr = new Int32Array(16); for (let i = 0; i < n && i < FL * 400; i++) { const k = i % FL; if (k < 16) hdr[k] += bits[i] ? 1 : -1; }
    let lv = 0; for (let k = 0; k < 16; k++) lv = (lv << 1) | (hdr[k] > 0 ? 1 : 0); if (lv !== len) continue;
    const v = new Int32Array(FL); for (let i = 0; i < n; i++) v[i % FL] += bits[i] ? 1 : -1;
    const f = new Uint8Array(FL / 8); for (let k = 0; k < FL; k++) if (v[k] > 0) f[k >> 3] |= 1 << (7 - (k & 7));
    const body = f.slice(2, 2 + len), h = (await sha(body)).slice(0, 4);
    if (h.every((x, i) => x === f[2 + len + i])) return { text: dec.decode(body), FL, frame: f };
  }
  return null;
}
async function verify(cnv, key) {
  const id = px(cnv), d = id.data, W = cnv.width, H = cnv.height, n = W * H;
  const kb = await stream(key, 'B', n), kr = await stream(key, 'R', n);
  const pay = await readPayload(d, n, kr);
  let fb = null; if (pay) { fb = new Uint8Array(pay.FL); for (let k = 0; k < pay.FL; k++) fb[k] = (pay.frame[k >> 3] >> (7 - (k & 7))) & 1; }
  const B = 8, bw = Math.floor(W / B), bh = Math.floor(H / B), bad = new Uint8Array(bw * bh); let nb = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let e = 0, t = 0;
    for (let y = by * B; y < by * B + B; y++) for (let x = bx * B; x < bx * B + B; x++) {
      const i = y * W + x; e += ((d[i * 4 + 2] & 1) !== kb[i]) ? 1 : 0; t++;
      if (fb) { e += ((d[i * 4] & 1) !== (fb[i % fb.length] ^ kr[i])) ? 1 : 0; t++; }
    }
    if (e / t > 0.2) { bad[by * bw + bx] = 1; nb++; }
  }
  return { ratio: nb / (bw * bh), bad, bw, bh, B, payload: pay?.text || null };
}
function drawVerify(v) {
  const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height); if (!v || v.ratio > 0.9 || v.ratio === 0) return;
  x.fillStyle = 'rgba(255,60,60,.45)'; for (let by = 0; by < v.bh; by++) for (let bx = 0; bx < v.bw; bx++) if (v.bad[by * v.bw + bx]) x.fillRect(bx * v.B, by * v.B, v.B, v.B);
  // 紅框：把被改的區塊連成區域畫外框
  const seen = new Uint8Array(v.bad.length); x.strokeStyle = '#ff3b30'; x.lineWidth = Math.max(3, o.width / 300);
  for (let i = 0; i < v.bad.length; i++) {
    if (!v.bad[i] || seen[i]) continue; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const st = [i]; seen[i] = 1;
    while (st.length) { const k = st.pop(), bx = k % v.bw, by = (k / v.bw) | 0; x0 = Math.min(x0, bx); x1 = Math.max(x1, bx); y0 = Math.min(y0, by); y1 = Math.max(y1, by);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = bx + dx, ny = by + dy; if (nx < 0 || ny < 0 || nx >= v.bw || ny >= v.bh) continue; const q = ny * v.bw + nx; if (v.bad[q] && !seen[q]) { seen[q] = 1; st.push(q); } } }
    if ((x1 - x0 + 1) * (y1 - y0 + 1) >= 2) x.strokeRect(x0 * v.B - 4, y0 * v.B - 4, (x1 - x0 + 1) * v.B + 8, (y1 - y0 + 1) * v.B + 8);
  }
}
function tamper(c) {   // 示範：在圖上貼一塊「偽造」內容（把別處複製過來＋寫字）
  const t = C.cloneCanvas(c), x = t.getContext('2d'), W = t.width, H = t.height, s = Math.min(W, H);
  x.drawImage(c, W * 0.05, H * 0.55, s * 0.28, s * 0.2, W * 0.58, H * 0.18, s * 0.28, s * 0.2);
  x.font = `700 ${s / 14}px ${C.FONT}`; x.fillStyle = '#ffeb3b'; x.strokeStyle = '#000'; x.lineWidth = s / 160; x.strokeText('偽造 $999', W * 0.08, H * 0.88); x.fillText('偽造 $999', W * 0.08, H * 0.88);
  return t;
}
function keyField(onIn) { const i = C.h('input', { type: 'text', value: S.key, placeholder: '至少 4 個字（請記住它）', autocomplete: 'off', oninput: e => { S.key = e.target.value; onIn?.(); } }); return C.h('div', { class: 'field' }, C.h('label', {}, '密語（只有你知道；驗證時要用同一組）'), i); }
function tabs() { return C.seg([['embed', '🔏 加上防偽'], ['verify', '🔍 驗證照片']], S.tab, k => { S.tab = k; C.clearOverlay(); k === 'embed' ? embedUI() : verifyUI(); }); }
function embedUI() {
  C.show(S.marked || S.src); C.compare(S.marked ? S.src : null);
  const txt = C.h('input', { value: S.text, maxlength: 60, oninput: e => S.text = e.target.value });
  C.setHud(S.marked ? C.pill(`✓ 已加上隱形浮水印・PSNR ${S.marked.psnr.toFixed(1)} dB（肉眼看不出差別）`, 'ok') : C.pill('照片看起來不會有任何改變'));
  C.setPanel(C.h('div', { class: 'sec' }, tabs()),
    C.h('div', { class: 'sec' }, C.h('div', { class: 'field' }, C.h('label', {}, '版權文字（會藏在照片裡，驗證時讀得出來）'), txt), keyField(),
      C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri full', onclick: doEmbed }, '加上防偽浮水印'))),
    S.marked ? C.h('div', { class: 'sec' }, C.h('div', { class: 'btns' },
      C.h('button', { class: 'btn full', onclick: () => C.keep(S.marked, 'guard', '防偽', { type: 'image/png' }) }, '儲存 PNG'),
      C.h('button', { class: 'btn full', onclick: async () => { S.checked = tamper(S.marked); S.tab = 'verify'; await runVerify(); } }, '模擬有人竄改'),
      C.h('button', { class: 'btn full', onclick: async () => { S.checked = S.marked; S.tab = 'verify'; await runVerify(); } }, '驗證這張')),
      C.h('p', { class: 'tiny' }, '⚠️ 要保留浮水印，請存成 PNG 檔（iPhone 選「儲存到檔案」）。存進「照片」App、傳 LINE、轉 JPEG、裁切或縮放都會讓浮水印失效。')) : null);
}
async function doEmbed() {
  if (!S.text.trim()) return C.toast('請輸入版權文字');
  if (S.key.length < 4) return C.toast('密語至少 4 個字');
  S.marked = await C.busy('藏入浮水印…', async () => embed(S.src, `${S.text.trim()}\u0001${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, S.key));
  embedUI();
}
async function runVerify() {
  if (!S.checked) return verifyUI();
  if (S.key.length < 4) { C.toast('請先輸入密語（至少 4 個字）'); return verifyUI(); }
  S.verify = await C.busy('比對每個 8×8 區塊…', async () => verify(S.checked, S.key)); verifyUI();
}
function verifyUI() {
  if (S.checked) C.show(S.checked); else C.hideView(); C.compare(null); drawVerify(S.verify);
  const v = S.verify; let card = null;
  if (S.checked && v) {
    const [who, when] = (v.payload || '').split('\u0001');
    if (v.ratio > 0.9 || !v.payload && v.ratio > 0.5) { card = C.h('div', { class: 'card' }, C.h('p', { class: 'big-result bad' }, '✕ 無法驗證'), C.h('p', { class: 'muted' }, '讀不到這組密語的浮水印。可能是：密語不對；或這張不是原始 PNG（轉成 JPEG、存進相簿、傳 LINE、截圖、縮放都會讓浮水印消失）。')); C.setHud(C.pill('無法驗證', 'bad')); }
    else if (v.ratio === 0) { card = C.h('div', { class: 'card' }, C.h('p', { class: 'big-result ok' }, '✓ 完整、沒有被改過'), C.h('dl', { class: 'kv' }, C.h('dt', {}, '版權'), C.h('dd', {}, who || '—'), C.h('dt', {}, '加上時間'), C.h('dd', {}, when || '—'))); C.setHud(C.pill('✓ 完整，沒有被修改', 'ok')); }
    else { card = C.h('div', { class: 'card' }, C.h('p', { class: 'big-result warn' }, `⚠ 有 ${(v.ratio * 100).toFixed(1)}% 的區域被修改過`), C.h('p', { class: 'muted' }, '紅色區塊＝被改過的位置。'), C.h('dl', { class: 'kv' }, C.h('dt', {}, '原始版權'), C.h('dd', {}, who || '（讀不出來）'), C.h('dt', {}, '加上時間'), C.h('dd', {}, when || '—'))); C.setHud(C.pill('⚠ 偵測到竄改', 'warn')); }
  } else C.setHud(C.pill('選一張加過防偽浮水印的 PNG 照片'));
  C.setPanel(C.h('div', { class: 'sec' }, tabs()),
    C.h('div', { class: 'sec' }, keyField(),
      C.h('div', { class: 'btns' }, C.h('button', { class: 'btn full', onclick: () => S.api.pickFile('image/png,image/*') }, '選要驗證的照片'), C.h('button', { class: 'btn pri full', disabled: !S.checked, onclick: runVerify }, '驗證'))),
    card, C.h('p', { class: 'tiny' }, '原理：每個像素藍色與紅色的「最低位元」藏著用密語產生的密碼，任何修改都會讓那一區對不上。'));
}
export default {
  id: 'guard', name: '防偽', chip: '照片防偽浮水印', camera: 'environment', mirror: false, maxSide: 4096, exactPixels: true,
  samples: [{ src: 'samples/castle.jpg', label: '城堡' }, { src: 'samples/bird.jpg', label: '鳥' }],
  chapters: '第 14 章 數位浮水印：LSB（最低有效位元）易損浮水印——竄改後浮水印就對不上，正好能定位被改的地方；以密語產生亂數（金鑰），8×8 區塊比對錯誤率判定竄改。',
  help: `<p>替照片加上「看不見的防偽浮水印」，之後任何人改過照片（P 圖、改數字、貼東西），用同一組密語驗證就能找出被改的位置，還能讀回你的版權文字與時間。</p><ul><li>加浮水印：輸入版權文字和密語 → 儲存 PNG。</li><li>驗證：切到「驗證照片」→ 選照片 → 輸入密語。</li><li>想看效果：加完後按「模擬有人竄改」。</li><li>限制：只能用 PNG 原檔；轉成 JPEG、存進相簿、傳通訊軟體、縮放、截圖都會讓浮水印失效。</li></ul>`,
  async enter(api) { S.api = api; S.tab = 'embed'; S.key = S.key || '示範密語1234'; },
  leave() { C.clearOverlay(); },
  async onPhoto(cnv) {
    if (S.tab === 'verify') { S.checked = cnv; S.verify = null; return runVerify(); }
    if (cnv.resized) C.toast(`照片超過 4096 像素，已縮小成 ${cnv.width}×${cnv.height}`);
    S.src = cnv; S.marked = null; embedUI();
  },
};

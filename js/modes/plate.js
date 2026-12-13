// 車牌辨識＋停車場收費（第5章 車牌定位/分割/辨識、第20章 智慧停車場車牌辨識費率系統）
import * as C from '../core.js';
import { loadCV, loadORT, url } from '../libs.js';
import { rgbOf } from '../cvutil.js';
import { initPlate, findBest, toTW } from '../plate.js';
const MIN_CONF = 0.98;   // 網頁版只有 CNN 一個模型（本機版另有 HOG+SVC 第二意見）→ 門檻用 200 張壓力測試重新校準：接受 89%、接受中錯 1.1%
const KEY = 'aicam-parking';
const P = Object.assign({ rate: 30, total: 100, offset: 0, lot: [], log: [] }, JSON.parse(localStorage.getItem(KEY) || '{}'));
const saveP = () => localStorage.setItem(KEY, JSON.stringify(P));
const now = () => Date.now() + P.offset * 60000;
const S = { src: null, r: null };
const fmtT = t => new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const pretty = t => t ? toTW(t).slice(0, 2) + '・' + t.slice(2) : '';

function fee(inT, outT) {   // 書 20-61：停車時數無條件捨去、未滿 1 小時以 1 小時計，費率 × 時數
  const mins = Math.floor((outT - inT) / 60000), hrs = Math.max(1, Math.floor(mins / 60));
  return { mins, hrs, fee: hrs * P.rate, rule: mins < 60 ? '未滿 1 小時以 1 小時計' : `以 ${hrs} 小時計` };
}
function drawQuad() {
  const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height); if (!S.r) return;
  const q = S.r.quad, col = S.r.ok ? '#5be3a0' : '#ffb347', lw = Math.max(3, o.width / 250);
  x.lineWidth = lw; x.strokeStyle = col; x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath(); x.stroke();
}
function plateCanvas(r) { const c = C.canvasOf(r.plateRGBA.w, r.plateRGBA.h); c.getContext('2d').putImageData(new ImageData(r.plateRGBA.data, r.plateRGBA.w, r.plateRGBA.h), 0, 0); c.style.cssText = 'width:100%;border-radius:10px;display:block'; return c; }
function charCanvas(img) { const c = C.canvasOf(48, 96); if (img) { const id = new ImageData(48, 96); for (let i = 0; i < img.length; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = img[i]; id.data[i * 4 + 3] = 255; } c.getContext('2d').putImageData(id, 0, 0); } return c; }

function ui() {
  const r = S.r; const secs = [];
  if (!r) {
    C.setHud(C.pill('找不到可辨識的車牌', 'warn'));
    secs.push(C.h('div', { class: 'card' }, C.h('p', { class: 'muted', style: { margin: 0 } }, '目前支援中國大陸「藍底白字」小型車牌（書上第 5、20 章的資料）。請讓車牌在畫面中夠大、拍清楚。'), C.h('p', { class: 'tiny', style: { margin: '6px 0 0' } }, '台灣車牌（白底黑字）目前還不支援。')));
  } else {
    const plateTxt = pretty(r.text);
    C.setHud(C.pill(r.ok ? `✓ ${plateTxt}` : `看不太確定：${plateTxt}`, r.ok ? 'ok' : 'warn'));
    const chars = C.h('div', { class: 'chars' }, [...r.text].map((ch, i) => C.h('div', { class: 'c' + (r.conf[i] < MIN_CONF ? ' low' : '') }, charCanvas(r.chars[i]), C.h('b', {}, i === 0 ? toTW(ch)[0] : ch), C.h('small', {}, Math.round(r.conf[i] * 100) + '%'))));
    const inp = C.h('input', { value: r.text, 'aria-label': '車牌號碼（可修改）', style: { fontSize: '20px', letterSpacing: '2px', fontWeight: 700 } });
    secs.push(C.h('div', { class: 'sec' }, C.h('h3', {}, r.ok ? '辨識結果' : '看不太確定（請核對）', C.h('small', {}, r.ok ? '每個字信心都夠高' : '橘色的字信心較低')),
      C.h('div', { class: 'card' }, plateCanvas(r), C.h('div', { style: { height: '10px' } }), chars,
        !r.agree && r.second ? C.h('p', { class: 'tiny warn' }, `補光後讀成 ${pretty(r.second)}，兩次結果不同`) : null,
        C.h('div', { class: 'field' }, C.h('label', {}, '車牌號碼（認錯可以直接改）'), inp),
        C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri full', onclick: () => gate(inp.value.trim().toUpperCase(), r.ok) }, inLot(r.text) ? '結帳出場' : '登記進場')))));
  }
  secs.push(parkingUI());
  C.setPanel(secs);
}
const inLot = t => P.lot.some(c => c.plate === t);
function gate(t, sure) {
  if (!/^.[A-Z][A-Z0-9]{5}$/.test(t)) return C.toast('車牌格式不對：第 1 字是省份、第 2 字是英文、後面 5 碼英數字');
  const i = P.lot.findIndex(c => c.plate === t);
  if (i >= 0) {
    const c = P.lot[i], f = fee(c.in, now()); P.lot.splice(i, 1); P.log.unshift({ plate: t, in: c.in, out: now(), fee: f.fee, mins: f.mins }); saveP();
    C.sheet(C.h('div', {}, C.h('h2', {}, '🚗 出場：' + pretty(t)), C.h('p', { class: 'big-result ok', style: { fontSize: '34px' } }, `應收 ${f.fee} 元`),
      C.h('p', {}, `停 ${Math.floor(f.mins / 60)} 小時 ${f.mins % 60} 分，${f.rule}（每小時 ${P.rate} 元）`), C.h('p', {}, `進場 ${fmtT(c.in)}　出場 ${fmtT(now())}`), C.h('p', {}, '感謝光臨，祝您一路平安'),
      C.h('button', { class: 'btn pri', onclick: C.closeSheet }, '完成')));
  } else {
    const near = P.lot.find(c => c.plate.length === t.length && [...c.plate].filter((ch, k) => ch !== t[k]).length === 1);
    if (near && !confirm(`辨識為 ${pretty(t)}，但場內有 ${pretty(near.plate)}（只差一個字，可能認錯）。\n仍要當成新車進場嗎？`)) return;
    if (P.lot.length >= P.total) return C.toast('車位已滿！');
    P.lot.unshift({ plate: t, in: now() }); saveP(); C.toast(`✓ ${pretty(t)} 已進場（${fmtT(now())}）`);
  }
  ui();
}
function parkingUI() {
  const today = new Date(now()).toDateString(); const inc = P.log.filter(l => new Date(l.out).toDateString() === today).reduce((s, l) => s + l.fee, 0);
  const free = P.total - P.lot.length;
  return C.h('div', { class: 'sec' }, C.h('h3', {}, '🅿️ 停車場', C.h('small', {}, `每小時 ${P.rate} 元`)),
    C.h('div', { class: 'card' },
      C.h('dl', { class: 'kv' }, C.h('dt', {}, '剩餘車位'), C.h('dd', { class: free < 10 ? 'warn' : '' }, `${free} / ${P.total}${free < 10 ? '（快滿了）' : ''}`), C.h('dt', {}, '今日收入'), C.h('dd', {}, `${inc} 元`), C.h('dt', {}, '累計收入'), C.h('dd', {}, `${P.log.reduce((s, l) => s + l.fee, 0)} 元`), C.h('dt', {}, '現在時間'), C.h('dd', {}, fmtT(now()) + (P.offset ? `（已快轉 ${P.offset / 60} 小時）` : ''))),
      C.h('div', { class: 'btns', style: { marginTop: '10px' } },
        C.h('button', { class: 'btn sm', onclick: () => { P.offset += 60; saveP(); ui(); C.toast('時間快轉 1 小時（示範用）'); } }, '⏩ 時間快轉 1 小時'),
        C.h('button', { class: 'btn sm ghost', onclick: () => { if (confirm('清除所有停車紀錄？')) { P.lot = []; P.log = []; P.offset = 0; saveP(); ui(); } } }, '清除紀錄'))),
    C.h('h3', { style: { marginTop: '12px' } }, `場內車輛（${P.lot.length}）`),
    C.h('div', { class: 'list' }, P.lot.length ? P.lot.map(c => C.h('div', { class: 'li' }, C.h('b', {}, pretty(c.plate)), C.h('small', {}, `${fmtT(c.in)} 進場・已停 ${Math.floor((now() - c.in) / 3600000)} 小時 ${Math.floor((now() - c.in) / 60000) % 60} 分`))) : C.h('p', { class: 'tiny' }, '目前沒有車。辨識一張車牌後按「登記進場」。')),
    C.h('h3', { style: { marginTop: '12px' } }, '出場紀錄'),
    C.h('div', { class: 'list' }, P.log.length ? P.log.slice(0, 30).map(l => C.h('div', { class: 'li' }, C.h('span', {}, C.h('b', {}, pretty(l.plate)), C.h('br'), C.h('small', {}, `${fmtT(l.out)} 出場・停 ${Math.floor(l.mins / 60)}時${l.mins % 60}分`)), C.h('b', {}, `${l.fee} 元`))) : C.h('p', { class: 'tiny' }, '還沒有出場紀錄。')));
}
let ready = null;
export default {
  id: 'plate', name: '車牌', chip: '車牌辨識＋停車場收費', camera: 'environment', mirror: false,
  samples: [1, 2, 3, 4, 5, 6].map(i => ({ src: `samples/car_${i}.jpg`, label: '車 ' + i })),
  chapters: '第 5 章 車牌定位（藍色像素統計）、透視拉正、二值化、字元分割；第 7、19 章 CNN 字元辨識（自己用合成字元訓練的三個模型：省份、字母、英數字）；第 20 章 智慧停車場：進出場紀錄、費率計算（未滿 1 小時以 1 小時計）、車位與收入統計、只差一個字的防認錯提醒。',
  help: `<p>拍車頭或車尾，自動找出車牌、切出 7 個字、逐字辨識並顯示每個字的信心；接著可以登記進場、出場時自動算停車費。</p><ul><li>只支援中國大陸「藍底白字」小型車牌（書上的題目）；台灣車牌還不支援。</li><li>任何一個字信心不夠會標成橘色，請人工核對、可以直接修改號碼。</li><li>「時間快轉」是示範用：讓你不用真的等幾小時就能看到收費。</li><li>停車紀錄只存在這台裝置的瀏覽器裡。</li></ul>`,
  async enter() {
    await C.busy('載入車牌辨識模型…', async () => { const [cv, ort] = await Promise.all([loadCV(), loadORT()]); ready ??= initPlate({ cv, ort, modelBase: url('models/') }); await ready; });
  },
  async onPhoto(cnv) {
    S.src = C.cloneCanvas(cnv, 2000); C.show(S.src);
    S.r = await C.busy('找車牌、切字、辨識…', async () => { await C.nextFrame(); const m = rgbOf(window.cv, S.src); try { return await findBest(m, MIN_CONF); } finally { m.delete(); } });
    drawQuad(); ui();
  },
};

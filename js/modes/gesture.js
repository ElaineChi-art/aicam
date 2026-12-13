// 手勢：手勢快門（比讚拍照、比 YA 倒數自拍、張開手換濾鏡）＋ 用手勢玩「叢林突擊」（第20章遊戲）
// 手部 21 點與手勢分類用 MediaPipe Gesture Recognizer（書外延伸：書上沒有手勢章節）
import * as C from '../core.js';
import { mpTask, url } from '../libs.js';
const NAMES = { None: '—', Closed_Fist: '✊ 握拳', Open_Palm: '✋ 張開手', Pointing_Up: '☝️ 食指向上', Thumb_Down: '👎 倒讚', Thumb_Up: '👍 比讚', Victory: '✌️ 比 YA', ILoveYou: '🤟 我愛你' };
const LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
const LOOKS = [['原色', null], ['暖陽', [1.08, 1.02, .88, 10, 4, 0]], ['冷調', [.9, 1, 1.1, 0, 2, 10]], ['黑白', 'bw'], ['鮮豔', 'vivid']];
const CSSF = { 原色: 'none', 暖陽: 'sepia(.25) saturate(1.2) brightness(1.04)', 冷調: 'hue-rotate(-12deg) saturate(.9) brightness(1.02)', 黑白: 'grayscale(1) contrast(1.15)', 鮮豔: 'saturate(1.5)' };
const S = { sub: 'shutter', look: 0, hold: null, holdT: 0, cool: 0, counting: false, game: null, shots: 0, lastG: 'None' };

function drawHands(x, res, W, H, mirror) {
  for (const lm of res.landmarks || []) {
    const P = lm.map(p => ({ x: (mirror ? 1 - p.x : p.x) * W, y: p.y * H })); const lw = Math.max(2, Math.min(W, H) / 160);
    x.lineWidth = lw; x.strokeStyle = 'rgba(91,227,160,.9)'; x.lineCap = 'round';
    for (const [a, b] of LINKS) { x.beginPath(); x.moveTo(P[a].x, P[a].y); x.lineTo(P[b].x, P[b].y); x.stroke(); }
    for (const p of P) { x.beginPath(); x.arc(p.x, p.y, lw * 1.6, 0, 7); x.fillStyle = '#fff'; x.fill(); }
  }
}
function topGesture(res) {
  let best = { name: 'None', score: 0, i: -1 };
  (res.gestures || []).forEach((g, i) => { const c = g[0]; if (c && c.categoryName !== 'None' && c.score > best.score) best = { name: c.categoryName, score: c.score, i }; });
  return best;
}
function applyLook(cnv) {
  const L = LOOKS[S.look][1]; if (!L) return cnv; const x = cnv.getContext('2d', { willReadFrequently: true }), id = x.getImageData(0, 0, cnv.width, cnv.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    if (L === 'bw') { const v = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = 255 / (1 + Math.exp(-(v - 128) / 40)); }
    else if (L === 'vivid') { const m = (d[i] + d[i + 1] + d[i + 2]) / 3; for (let c = 0; c < 3; c++) d[i + c] = m + (d[i + c] - m) * 1.5; }
    else for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * L[c] + L[3 + c];
  }
  x.putImageData(id, 0, 0); return cnv;
}
async function takePhoto() {
  const f = applyLook(C.grabFrame(C.video.classList.contains('mirror'))); C.flash(); S.shots++;
  await C.addWork(await C.canvasBlob(f), 'gesture', '手勢自拍');
  const th = C.cloneCanvas(f, 120); const img = new Image(); img.src = th.toDataURL(); const t = C.$('#pickThumb'); t.innerHTML = ''; t.append(img);
  C.toast(`📸 已拍下第 ${S.shots} 張，存進「我的作品」`);
}
async function countdown() {
  if (S.counting) return; S.counting = true; const el = C.$('#countdown'); el.hidden = false;
  for (const n of [3, 2, 1]) { if (!S.counting) break; el.textContent = n; await new Promise(r => setTimeout(r, 900)); }
  el.hidden = true; if (S.counting) await takePhoto(); S.counting = false;
}
function act(name) {
  if (name === 'Thumb_Up') { takePhoto(); return true; }
  if (name === 'Victory') { countdown(); return true; }
  if (name === 'Open_Palm') { S.look = (S.look + 1) % LOOKS.length; C.video.style.filter = CSSF[LOOKS[S.look][0]]; C.toast('濾鏡：' + LOOKS[S.look][0]); return true; }
  if (name === 'Closed_Fist' && S.counting) { S.counting = false; C.$('#countdown').hidden = true; C.toast('已取消倒數'); return true; }
  return false;
}
function shutterPanel() {
  C.setPanel(C.h('div', { class: 'sec' }, subSeg()),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '用手勢拍照（不用碰手機）'),
      C.h('div', { class: 'card' }, C.h('dl', { class: 'kv' },
        C.h('dt', {}, '👍 比讚'), C.h('dd', {}, '立刻拍照'), C.h('dt', {}, '✌️ 比 YA'), C.h('dd', {}, '倒數 3 秒自拍'),
        C.h('dt', {}, '✋ 張開手'), C.h('dd', {}, '換濾鏡（原色→暖陽→冷調→黑白→鮮豔）'), C.h('dt', {}, '✊ 握拳'), C.h('dd', {}, '取消倒數')),
        C.h('p', { class: 'tiny', style: { margin: '8px 0 0' } }, '手勢要維持約半秒才會觸發，觸發後隔 2 秒才接受下一個。'))),
    C.h('p', { class: 'tiny' }, C.camera.supported ? '按快門開前鏡頭開始。' : '這個網址不能開即時相機，可以按「照片」選一張有手勢的照片辨識。'));
}
function gamePanel() {
  const hold = (k) => { const b = C.h('button', { class: 'btn full', style: { touchAction: 'none', userSelect: 'none' } }, { left: '◀︎', right: '▶︎', jump: '跳', fire: '開火' }[k]);
    const set = v => S.game?.setInput({ [k]: v }); b.addEventListener('pointerdown', e => { e.preventDefault(); set(true); }); for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => set(false)); return b; };
  C.setPanel(C.h('div', { class: 'sec' }, subSeg()),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '用手勢玩「叢林突擊」'),
      C.h('div', { class: 'card' }, C.h('dl', { class: 'kv' },
        C.h('dt', {}, '手往右／左'), C.h('dd', {}, '角色往右走／往左走（手在畫面中間＝停下）'), C.h('dt', {}, '✊ 握拳'), C.h('dd', {}, '開火（握著會連發）'),
        C.h('dt', {}, '✌️ 比 YA'), C.h('dd', {}, '跳'), C.h('dt', {}, '👍 比讚'), C.h('dd', {}, '開始遊戲／原地復活')))),
    C.h('div', { class: 'sec' }, C.h('h3', {}, '沒有鏡頭也能玩', C.h('small', {}, '按住按鈕或用鍵盤 ←→ 空白鍵 J')), C.h('div', { class: 'btns' }, hold('left'), hold('right'), hold('jump'), hold('fire'))),
    C.h('p', { class: 'tiny' }, '遊戲來自書上第 20 章（Python pygame 版移植到網頁）。'));
}
function subSeg() { return C.seg([['shutter', '✋ 手勢快門'], ['game', '🎮 手勢遊戲']], S.sub, k => setSub(k)); }
async function setSub(k) {
  S.sub = k; const api = S.api;
  if (k === 'game') {
    const mod = await C.busy('載入遊戲…', () => import(url('game/game.js')));
    let wrap = C.$('#gameWrap'); if (!wrap) { wrap = C.h('div', { class: 'game-wrap', id: 'gameWrap' }, C.h('canvas', { id: 'gameCanvas' })); C.stage.append(wrap); }
    if (!S.game) S.game = mod.createGame(C.$('#gameCanvas'), { hint: C.camera.supported ? '比讚開始・握拳開火・比 YA 跳・手往左右移動' : '按下方按鈕或點畫面開始', onEvent: (n, d) => { if (n === 'dead') C.toast(`陣亡！得分 ${d.score}。比讚可以原地復活`); } });
    S.game.start(); gamePanel();
    C.video.style.filter = '';
    if (C.camera.supported && !api.isLive()) await api.startLive();
    placePip();
  } else {
    S.game?.stop(); C.$('#gameWrap')?.remove(); S.game = null; unPip(); shutterPanel();
  }
}
// 遊戲時把鏡頭縮小放在右下角
function placePip() {
  if (S.sub !== 'game' || !C.camera.stream) return;
  const pip = C.$('#pip') || C.h('div', { class: 'pip', id: 'pip' }); C.stage.append(pip); pip.append(C.video, C.overlay); C.video.classList.add('on');
}
function unPip() { const pip = C.$('#pip'); if (!pip) return; C.stage.insertBefore(C.overlay, C.$('#compare')); C.stage.insertBefore(C.video, C.view); pip.remove(); }

export default {
  id: 'gesture', name: '手勢', chip: '手勢快門＋手勢遊戲', camera: 'user',
  samples: [{ src: 'samples/hand_thumb.jpg', label: '比讚' }, { src: 'samples/hand_v.jpg', label: '比 YA' }, { src: 'samples/hand_fist.jpg', label: '握拳' }],
  chapters: '第 20 章 遊戲（叢林突擊，從 pygame 移植）；手部偵測與手勢分類用 Google MediaPipe Gesture Recognizer（書外延伸，書上沒有手勢章節）。',
  help: `<p>不用碰手機就能拍照：比讚立刻拍、比 YA 倒數 3 秒自拍、張開手換濾鏡。切到「手勢遊戲」可以用手勢玩書上第 20 章的橫向射擊遊戲。</p><ul><li>需要即時相機（HTTPS 網址）。沒有相機時，可以用照片測試手勢辨識，或用按鈕玩遊戲。</li><li>光線充足、手完整入鏡、離鏡頭 40～100 公分最準。</li></ul>`,
  shutterLabel: '拍照',
  async enter(api) { S.api = api; S.sub = 'shutter'; await C.busy('載入手勢模型…', () => mpTask('gesture', 'IMAGE')); shutterPanel(); },
  leave() { S.counting = false; S.game?.stop(); S.game = null; C.$('#gameWrap')?.remove(); unPip(); C.video.style.filter = ''; },
  async onPhoto(cnv) {
    if (S.sub === 'game') await setSub('shutter');
    const g = await mpTask('gesture', 'IMAGE'); C.show(cnv);
    const r = g.recognize(cnv); const x = C.overlay.getContext('2d'); drawHands(x, r, cnv.width, cnv.height, false);
    const list = (r.gestures || []).map((gg, i) => ({ name: gg[0].categoryName, score: gg[0].score, hand: r.handedness?.[i]?.[0]?.categoryName }));
    const named = list.filter(v => v.name !== 'None'); C.setHud(C.pill(named.length ? named.map(v => NAMES[v.name] || v.name).join('　') : list.length ? '有手，但沒有比出手勢' : '沒有找到手', named.length ? 'ok' : 'warn'));
    shutterPanel();
    C.panel.append(C.h('div', { class: 'sec' }, C.h('h3', {}, '這張照片的辨識結果'), C.h('div', { class: 'card' },
      list.length ? C.h('div', { class: 'bars' }, list.map(v => C.h('div', { class: 'b', style: { gridTemplateColumns: '110px 1fr 44px' } }, C.h('b', {}, v.name === 'None' ? '🖐 沒比手勢' : (NAMES[v.name] || v.name)), C.h('span', {}, C.h('i', { style: { width: Math.round(v.score * 100) + '%' } })), C.h('small', {}, Math.round(v.score * 100) + '%'))))
        : C.h('p', { class: 'muted', style: { margin: 0 } }, '沒有偵測到手。手要完整入鏡、不要太小。'))));
  },
  async liveStart() { S.vid = await mpTask('gesture', 'VIDEO'); S.hold = null; S.cool = 0; if (S.sub === 'game') placePip(); },
  liveStop() { unPip(); S.counting = false; C.$('#countdown').hidden = true; C.video.style.filter = ''; },
  async onShutterLive() { if (S.sub === 'game') return C.toast('遊戲中用手勢操作；要離開請切回「手勢快門」'); await takePhoto(); },
  async liveFrame(v, t) {
    const r = S.vid.recognizeForVideo(v, t); const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height);
    const mirror = C.video.classList.contains('mirror'); drawHands(x, r, o.width, o.height, mirror);
    const g = topGesture(r); const label = NAMES[g.name] || g.name;
    if (S.sub === 'game' && S.game) {
      const hand = r.landmarks?.[g.i >= 0 ? g.i : 0]; let left = false, right = false;
      if (hand) { const cx = mirror ? 1 - hand[9].x : hand[9].x; right = cx > 0.6; left = cx < 0.4; }
      S.game.setInput({ left, right, fire: g.name === 'Closed_Fist' || g.name === 'Thumb_Up', jump: g.name === 'Victory' });
      return;
    }
    // 手勢快門：同一手勢維持 0.45 秒才觸發，觸發後冷卻 2 秒
    if (g.name !== S.hold) { S.hold = g.name; S.holdT = t; }
    const held = t - S.holdT, ready = t > S.cool;
    if (g.name !== 'None' && held > 450 && ready) { if (act(g.name)) S.cool = t + 2000; }
    const pct = g.name !== 'None' && ready ? Math.min(1, held / 450) : 0;
    C.setHud(C.pill(r.landmarks?.length ? label : '把手放進畫面…', 'big ' + (g.name !== 'None' ? 'ok' : '')), C.pill('濾鏡：' + LOOKS[S.look][0]), pct > 0 && pct < 1 ? C.pill('●'.repeat(Math.ceil(pct * 5)).padEnd(5, '○')) : null);
  },
};

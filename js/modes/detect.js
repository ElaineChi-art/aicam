// AI 辨識：YOLO 找出 80 類物件（第17章）
import * as C from '../core.js';
import { detect, drawBoxes, counts, ZH, color } from '../yolo.js';
const S = { src: null, boxes: [], conf: 35, hl: null, ms: 0, liveAt: 0, fps: 0 };

function draw() {
  const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height);
  const bs = S.boxes.filter(b => b.score * 100 >= S.conf); drawBoxes(x, bs, o.width, o.height, { highlight: S.hl }); return bs;
}
function ui() {
  const bs = draw(); const cs = counts(bs);
  C.setHud(C.pill(bs.length ? `找到 ${bs.length} 個物件` : '沒有找到 80 類中的物件', bs.length ? 'ok' : 'warn'), C.pill(`YOLOX-S・${Math.round(S.ms)} 毫秒`));
  const chips = C.h('div', { class: 'chips' },
    cs.map(([k, n]) => C.h('button', { class: 'chip2' + (S.hl === k ? ' on' : ''), onclick: () => { S.hl = S.hl === k ? null : k; ui(); } }, C.h('i', { style: { background: color(k) } }), `${ZH[k]} ${n}`)));
  C.setPanel(
    C.h('div', { class: 'sec' }, C.h('h3', {}, '辨識結果', C.h('small', {}, '點類別只看那一種')), cs.length ? chips : C.h('p', { class: 'muted' }, '照片裡沒有人、車、動物、日用品等 80 類常見物件，或物件太小。可以把「門檻」調低試試。')),
    C.h('div', { class: 'sec' }, C.slider('門檻', 15, 80, S.conf, v => { S.conf = v; ui(); }, v => v + '%'), C.h('p', { class: 'tiny' }, '門檻越低，找到越多但可能有誤認；越高越保守。')),
    C.h('div', { class: 'btns' }, C.h('button', { class: 'btn pri full', onclick: save }, '儲存標註照片')));
}
function save() {
  const c = C.cloneCanvas(S.src); drawBoxes(c.getContext('2d'), S.boxes.filter(b => b.score * 100 >= S.conf), c.width, c.height, { highlight: S.hl });
  return C.keep(c, 'detect', 'AI辨識');
}
export default {
  id: 'detect', name: '辨識', chip: 'AI 物件辨識（80 類）', camera: 'environment', mirror: true,
  samples: [{ src: 'samples/street.jpg', label: '街景' }, { src: 'samples/catdog.jpg', label: '貓狗' }, { src: 'samples/kitchen.jpg', label: '餐桌' }, { src: 'samples/highway.jpg', label: '高速公路' }],
  chapters: '第 17 章 物件辨識：YOLO 一階段偵測（網格直接預測框＋類別 → 置信度門檻 → 非極大抑制 NMS）。書上的 YOLOv3 權重 248 MB 放不進網頁，這裡改用同為 YOLO 家族、同樣 COCO 80 類的 YOLOX（照片用 S 版、鏡頭即時用 Nano 版），準確度不輸書上版本。',
  help: `<p>拍一張或選一張照片，AI 會框出人、車、動物、食物、家具、3C 等 80 類物件，並統計數量。</p><ul><li>按快門開相機：即時框出畫面中的東西（用較小的模型，速度優先）；再按一次拍下，用較準的模型分析。</li><li>點結果裡的類別，只顯示那一種。</li></ul>`,
  async enter() { await C.busy('下載 AI 物件辨識模型（第一次約 34 MB）…', p => detect(C.canvasOf(64, 64), 's', 0.9, p)); },
  async onPhoto(cnv) {
    S.src = cnv; S.hl = null; C.show(cnv);
    const r = await C.busy('AI 辨識中…', () => detect(cnv, 's', 0.15)); S.boxes = r.boxes; S.ms = r.ms; ui();
  },
  async liveStart() { await C.busy('載入即時模型…', p => detect(C.canvasOf(64, 64), 'nano', 0.9, p)); C.setPanel(C.h('p', { class: 'muted' }, '即時模式用較小的 YOLOX-Nano（速度優先）。按快門拍下，會改用較準的 YOLOX-S 重新分析。')); },
  async liveFrame(v, t) {
    const r = await detect(v, 'nano', 0.35); const o = C.overlay, x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height);
    const mirror = C.video.classList.contains('mirror'); drawBoxes(x, r.boxes, o.width, o.height, { mirror });
    const dt = t - (S.liveAt || t); S.liveAt = t; S.fps = dt ? S.fps * 0.8 + 200 / dt : 0;
    const cs = counts(r.boxes).slice(0, 4).map(([k, n]) => `${ZH[k]}×${n}`).join('　');
    C.setHud(C.pill(cs || '對準想辨識的東西…', cs ? 'ok' : ''), C.pill(`${S.fps.toFixed(1)} 張/秒`));
  },
};

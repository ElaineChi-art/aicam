// YOLO 物件偵測（第17章「只看一眼」一階段偵測器）
// 書上用 YOLOv3（248 MB，網頁放不下）；網頁版改用同家族、COCO 同樣 80 類的 YOLOX（Apache-2.0）：
//   照片用 YOLOX-S（34 MB，COCO mAP 40.5，比書上 YOLOv3-416 的 31 還高），即時鏡頭用 YOLOX-Nano（3.5 MB，速度快）
import { onnx, loadORT } from './libs.js';
import { canvasOf } from './core.js';
export const ZH = ('人 腳踏車 汽車 機車 飛機 公車 火車 貨車 船 紅綠燈 消防栓 停車標誌 停車計費器 長椅 鳥 貓 狗 馬 羊 牛 大象 熊 斑馬 長頸鹿 背包 雨傘 手提包 領帶 行李箱 飛盤 ' +
  '滑雪板 單板滑雪 球 風箏 球棒 棒球手套 滑板 衝浪板 網球拍 瓶子 酒杯 杯子 叉子 刀子 湯匙 碗 香蕉 蘋果 三明治 柳橙 花椰菜 紅蘿蔔 熱狗 披薩 甜甜圈 蛋糕 椅子 沙發 盆栽 床 ' +
  '餐桌 馬桶 電視 筆電 滑鼠 遙控器 鍵盤 手機 微波爐 烤箱 烤麵包機 水槽 冰箱 書 時鐘 花瓶 剪刀 泰迪熊 吹風機 牙刷').split(' ');
export const color = i => `hsl(${(i * 0.618 * 360) % 360} 85% 58%)`;
const MODELS = { s: ['yolox_s.onnx', 640], nano: ['yolox_nano.onnx', 416] };
export async function detect(src, which = 's', conf = 0.3, onProg) {
  const [file, S] = MODELS[which]; const ort = await loadORT(); const sess = await onnx(file, onProg);
  const W = src.videoWidth || src.width, H = src.videoHeight || src.height, r = Math.min(S / W, S / H);
  const c = canvasOf(S, S), x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = 'rgb(114,114,114)'; x.fillRect(0, 0, S, S);
  x.drawImage(src, 0, 0, Math.round(W * r), Math.round(H * r));
  const d = x.getImageData(0, 0, S, S).data, N = S * S, inp = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) { inp[i] = d[i * 4 + 2]; inp[N + i] = d[i * 4 + 1]; inp[2 * N + i] = d[i * 4]; }   // BGR、0~255（YOLOX 原版前處理）
  const t0 = performance.now();
  const out = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', inp, [1, 3, S, S]) });
  const ms = performance.now() - t0;
  const o = out[sess.outputNames[0]].data, K = 85; const boxes = [];
  let a = 0;
  for (const st of [8, 16, 32]) {
    const n = S / st;
    for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++, a++) {
      const b = a * K, obj = o[b + 4]; if (obj < conf) continue;
      let best = 0, bc = 0; for (let k = 0; k < 80; k++) { const v = o[b + 5 + k]; if (v > best) { best = v; bc = k; } }
      const sc = obj * best; if (sc < conf) continue;
      const cx = (o[b] + gx) * st, cy = (o[b + 1] + gy) * st, w = Math.exp(o[b + 2]) * st, h = Math.exp(o[b + 3]) * st;
      boxes.push({ x: (cx - w / 2) / r, y: (cy - h / 2) / r, w: w / r, h: h / r, score: sc, cls: bc });
    }
  }
  return { boxes: nms(boxes, 0.45), ms };
}
function iou(a, b) { const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h); const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1); return i / (a.w * a.h + b.w * b.h - i + 1e-9); }
function nms(bs, th) { bs.sort((p, q) => q.score - p.score); const keep = []; for (const b of bs) if (keep.every(k => k.cls !== b.cls || iou(k, b) < th)) keep.push(b); return keep; }
// 畫框＋中文標籤（字體依圖大小）
export function drawBoxes(x, boxes, W, H, { mirror = false, highlight = null, scale = 1 } = {}) {
  const s = Math.max(14, Math.min(W, H) / 32) * scale, lw = Math.max(2, Math.min(W, H) / 260) * scale;
  x.font = `600 ${s}px -apple-system,"PingFang TC","Noto Sans TC",sans-serif`; x.textBaseline = 'top';
  for (const b of boxes) {
    if (highlight != null && b.cls !== highlight) continue;
    const bx = mirror ? W - b.x - b.w : b.x, col = color(b.cls);
    x.lineWidth = lw; x.strokeStyle = col; x.beginPath(); x.roundRect ? x.roundRect(bx, b.y, b.w, b.h, lw * 2) : x.rect(bx, b.y, b.w, b.h); x.stroke();
    const t = `${ZH[b.cls]} ${Math.round(b.score * 100)}%`, tw = x.measureText(t).width + s * 0.6;
    const lx = Math.min(Math.max(0, bx), W - tw), ly = b.y - s * 1.35 >= 0 ? b.y - s * 1.35 : b.y;
    x.fillStyle = col; x.fillRect(lx, ly, tw, s * 1.35); x.fillStyle = '#0b0c10'; x.fillText(t, lx + s * 0.3, ly + s * 0.17);
  }
}
export function counts(boxes) { const m = new Map(); for (const b of boxes) m.set(b.cls, (m.get(b.cls) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); }

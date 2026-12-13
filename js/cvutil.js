// OpenCV.js ↔ 畫布 轉換
import { canvasOf } from './core.js';
export function rgbOf(cv, cnv) {   // 畫布 → RGB Mat（CV_8UC3）
  const x = cnv.getContext('2d', { willReadFrequently: true }); const id = x.getImageData(0, 0, cnv.width, cnv.height);
  const rgba = cv.matFromImageData(id), rgb = new cv.Mat(); cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); rgba.delete(); return rgb;
}
export function grayOf(cv, cnv) { const rgb = rgbOf(cv, cnv), g = new cv.Mat(); cv.cvtColor(rgb, g, cv.COLOR_RGB2GRAY); rgb.delete(); return g; }
export function toCanvas(cv, mat, cnv) {   // 1/3/4 通道 Mat → 畫布
  let rgba = new cv.Mat();
  if (mat.channels() === 1) cv.cvtColor(mat, rgba, cv.COLOR_GRAY2RGBA);
  else if (mat.channels() === 3) cv.cvtColor(mat, rgba, cv.COLOR_RGB2RGBA);
  else mat.copyTo(rgba);
  const c = cnv || canvasOf(mat.cols, mat.rows); c.width = mat.cols; c.height = mat.rows;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.data), mat.cols, mat.rows), 0, 0); rgba.delete(); return c;
}
export function del(...ms) { for (const m of ms) try { m && !m.isDeleted() && m.delete(); } catch (e) {} }
export function blend(cnvA, cnvB, t) {   // t=0 → A，t=1 → B
  const c = canvasOf(cnvA.width, cnvA.height), x = c.getContext('2d'); x.drawImage(cnvA, 0, 0); x.globalAlpha = t; x.drawImage(cnvB, 0, 0, c.width, c.height); return c;
}

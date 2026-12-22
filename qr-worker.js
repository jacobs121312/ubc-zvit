// Фоновий потік: шукає QR-код на фото чека (бібліотека jsQR, Apache-2.0, vendor/jsQR.js).
// Сторінка надсилає пікселі зображення, потік повертає текст коду (або null) і де він на зображенні. Фото нікуди не відправляється.
importScripts('vendor/jsQR.js');

self.onmessage = e => {
  const { id, data, width, height } = e.data;
  let text = null, box = null;
  try {
    const r = self.jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: 'dontInvert' });
    if (r && r.data) {
      text = r.data;
      const l = r.location, p = [l.topLeftCorner, l.topRightCorner, l.bottomLeftCorner, l.bottomRightCorner];
      const xs = p.map(c => c.x / width), ys = p.map(c => c.y / height);
      box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
  } catch (err) { /* нечитабельне зображення — просто без результату */ }
  self.postMessage({ id, text, box });
};

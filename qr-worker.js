// Фоновий потік: шукає QR-код на фото чека (бібліотека jsQR, Apache-2.0, vendor/jsQR.js).
// Сторінка надсилає пікселі зображення, потік повертає текст коду або null. Фото нікуди не відправляється.
importScripts('vendor/jsQR.js');

self.onmessage = e => {
  const { id, data, width, height } = e.data;
  let text = null;
  try {
    const r = self.jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: 'dontInvert' });
    if (r && r.data) text = r.data;
  } catch (err) { /* нечитабельне зображення — просто без результату */ }
  self.postMessage({ id, text });
};

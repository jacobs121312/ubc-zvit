// Службовий воркер «Звіту по витратах»: швидке відкриття і сторінка без інтернету.
// Кешується лише сама сторінка й іконки; дані (Google Apps Script, Google Диск) — ніколи.
const CACHE = 'zvit-v26';
const SHELL = ['./', 'index.html', 'privacy.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'qr-worker.js', 'vendor/jsQR.js']; // зчитування QR-коду чека працює й без інтернету

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Спершу мережа (оновлення сайту приходять одразу), без мережі — збережена копія.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => { // no-cache: завжди питати сервер, чи є нова версія
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});

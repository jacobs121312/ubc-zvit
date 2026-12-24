#!/usr/bin/env node
// Перевірка перед публікацією: чи можна подати витрату з телефона й з компʼютера.
//   node scripts/check-page.mjs [шлях до сторінки, типово index.html]
// Відкриває сторінку як є (разом із CSP) у прихованому Chrome, заповнює картку справжніми дотиками й клавіатурою,
// натискає «Надіслати» і дивиться, що пішло на сервер. Сервер підроблений: у справжній звіт нічого не потрапляє.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const page = resolve(process.argv[2] || join(root, 'index.html'));
const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(p => p && existsSync(p));
if (!CHROME) { console.error('Не знайдено Google Chrome (можна вказати шлях у змінній CHROME).'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = path === '/' || path === '/index.html' ? page : join(root, path);
  if (!file.startsWith(root) && file !== page || !existsSync(file) || !extname(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
});

const CAT = '3401 Події/заходи ';
function answer(fn) {
  switch (fn) {
    case 'getInitData': return { email: 'test@ubchurch.lviv.ua', isAdmin: false, ministries: [{ id: 'm1', name: 'Тестове служіння' }], order: null,
      minDate: '2020-10-01', maxDate: '2099-09-30', currencies: ['UAH', 'USD', 'EUR'], editWindowH: 24 };
    case 'getCategories': return { categories: [{ name: CAT, plan: 5000, spent: 0, left: 5000 }], balance: { amount: 0, month: 'Жовтень' }, months: [], ops: [] };
    case 'submitExpenses': return { results: [{ month: 'Жовтень', row: 0, id: 'op1', ids: ['op1'], receiptUrls: [] }] };
    default: return { ok: true };
  }
}

/** Мінімальний клієнт протоколу Chrome (без сторонніх бібліотек). */
async function connect(url) {
  const ws = new WebSocket(url), waits = new Map(), handlers = [];
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('Chrome не відповідає')); });
  let seq = 0;
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id) { const w = waits.get(m.id); waits.delete(m.id); if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); }
    else handlers.forEach(h => h(m));
  };
  return { on: h => handlers.push(h), send: (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = ++seq; waits.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId }));
  }) };
}

async function check(cdp, base, view) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => cdp.send(m, p, sessionId);
  const calls = [], problems = [];
  cdp.on(m => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') problems.push('помилка в коді: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
    if (m.method === 'Log.entryAdded' && /Content Security Policy/i.test(m.params.entry.text) && /script/i.test(m.params.entry.text)) problems.push('CSP блокує скрипт — запустіть scripts/update-csp.py');
    if (m.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = m.params;
    if (request.url.startsWith(base)) { send('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
    if (!/\.workers\.dev/.test(request.url)) { send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); return; }
    let body = {};
    try { body = JSON.parse(request.postData || '{}'); } catch (e) {}
    calls.push(body);
    send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify({ ok: true, result: answer(body.fn) })).toString('base64') }).catch(() => {});
  });
  const js = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, what) => {
    for (let i = 0; i < 100; i++) { if (await js(expression).catch(() => false)) return; await sleep(100); }
    throw new Error(what);
  };
  /** Центр елемента — лише якщо він справді видимий і нічим не закритий. */
  const point = async (sel, scroll) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
    if (${!!scroll}) e.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null;
    const x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y);
    return t && (t === e || e.contains(t)) ? { x, y } : null; })()`);
  const press = async (sel, what, scroll = true) => {
    step = what;
    let p = await point(sel, scroll);
    for (let i = 0; !p && i < 10; i++) { await sleep(100); p = await point(sel, scroll); } // блок може ще плавно розкриватися
    if (!p) throw new Error(`${what}: не видно або чимось закрито`);
    if (view.mobile) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
  };
  const type = async (sel, text, what) => {
    await press(sel, what);
    await until(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`, `${what}: поле не відкрилося`);
    await send('Input.insertText', { text });
  };

  let step = 'відкриття сторінки';
  const run = async () => {
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Log.enable'), send('Network.enable'),
      send('Network.setBypassServiceWorker', { bypass: true }), send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }),
      send('Emulation.setDeviceMetricsOverride', { width: view.w, height: view.h, deviceScaleFactor: view.mobile ? 2 : 1, mobile: !!view.mobile }),
      send('Emulation.setFocusEmulationEnabled', { enabled: true }),
      send('Emulation.setTouchEmulationEnabled', { enabled: !!view.mobile }),
      send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('auth', JSON.stringify({ kind: 'session', session: 'test', exp: Date.now() + 864e5 }));` })]);
    await send('Page.navigate', { url: base });
    await until(`!!document.querySelector('#cards .category option[value^="3401"]')`, 'форма не завантажилася');
    if (!(await js(`!!document.querySelector('#cards .dateText').value`))) throw new Error('дата не підставилася');

    if (view.mobile) { // перший екран: камера й «Без чека» видно без прокручування, далі відкривається форма
      if (!(await point('#cards .shoot'))) throw new Error('кнопку «Сфотографувати чек» не видно на першому екрані');
      await press('#cards .pickNone', 'кнопка «Без чека»', false);
    }
    await type('#cards .amount', '123,45', 'поле «Сума»');
    await press('#cards .cats button', 'плитка категорії');
    await type('#cards .description', 'перевірка сторінки', 'поле «Що це»');
    await type('#cards .vendor', 'Тест', 'поле «Постачальник»');
    if (!view.mobile) await js(`document.querySelector('#cards .noReceipt').click()`);
    await type('#cards .reason', 'автоматична перевірка', 'поле «Чому немає чека»');
    if (view.mobile) { // «Назад» веде на головну, а введене лишається
      step = 'кнопка «Назад»';
      await until(`history.state && history.state.form`, 'форма не стала окремим кроком в історії');
      await js(`history.back()`);
      await until(`document.querySelector('#resume').getClientRects().length > 0`, '«Назад» не повернуло на головну');
      await press('#resumeGo', 'кнопка «Продовжити»', false);
      await until(`document.querySelector('#cards .amount').getClientRects().length > 0 && !!document.querySelector('#cards .amount').value`, 'введене зникло після «Назад»');
    }
    await press('#submitAll', 'кнопка «Надіслати»', !view.mobile); // на телефоні вона має бути на екрані без прокручування
    await until(`document.querySelector('#toast').classList.contains('show')`, 'немає повідомлення «Записано»');

    const sent = calls.filter(c => c.fn === 'submitExpenses');
    const card = sent[0] && sent[0].args[1][0];
    if (sent.length !== 1 || !card || String(card.amount).replace(',', '.') !== '123.45' || card.category !== CAT || card.vendor !== 'Тест') throw new Error('на сервер пішло не те: ' + JSON.stringify(sent));
    if (!(await js(`document.querySelectorAll('#cards .card, #cards > *').length > 0 && !document.querySelector('#cards .amount').value`))) throw new Error('після подання форма не очистилася');
    if (view.mobile && !(await point('#cards .shoot'))) throw new Error('після подання не видно кнопку камери');
    await until(`!document.querySelector('.folding')`, 'анімація не завершилася');
    const bug = calls.find(c => c.fn === 'reportClient');
    if (bug) problems.push('сторінка сповістила про збій: ' + JSON.stringify(bug.args));
  };
  try {
    await Promise.race([run(), sleep(25000).then(() => { throw new Error(`зависло на кроці: ${step}`); })]);
  } catch (e) { problems.push(e.message); }
  await Promise.race([cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}), sleep(2000)]);
  console.log(`${problems.length ? '✗' : '✓'} ${view.name}${problems.map(p => '\n    ' + p).join('')}`);
  return !problems.length;
}

const profile = mkdtempSync(join(tmpdir(), 'zvit-check-'));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  // вкладки перевіряються одночасно: фонові не мають «засинати»
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let ok = false;
try {
  const url = await new Promise((res, rej) => {
    let log = '';
    chrome.stderr.on('data', d => { log += d; const m = log.match(/DevTools listening on (ws:\S+)/); if (m) res(m[1]); });
    chrome.on('exit', () => rej(new Error('Chrome не запустився: ' + log.slice(-300))));
    setTimeout(() => rej(new Error('Chrome не запустився за 20 с')), 20000).unref();
  });
  const cdp = await connect(url);
  const base = `http://localhost:${server.address().port}/`;
  const views = [{ name: 'телефон 375×812', w: 375, h: 812, mobile: true }, { name: 'малий телефон 320×568', w: 320, h: 568, mobile: true },
    { name: 'планшет 768×1024', w: 768, h: 1024, mobile: true }, { name: 'компʼютер 1280×800', w: 1280, h: 800 }];
  ok = (await Promise.all(views.map(v => check(cdp, base, v)))).every(Boolean);
} catch (e) { console.error('✗ ' + e.message); }
const gone = new Promise(r => chrome.on('exit', r));
chrome.kill(); server.close(); server.closeAllConnections();
await Promise.race([gone, sleep(3000)]);
try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch (e) {}
process.exit(ok ? 0 : 1);

// Этап 17г: одна и та же проверка игры в каждом найденном браузере (S17-4а, S17г-1а).
// Инструмент разработки: не входит в игру и в `npm test`.
//
//   npm run check:browsers [edge] [chrome] [firefox] [--out process/17g_shots]
//
// Edge и Chrome — по DevTools Protocol (cdp.mjs), Firefox — по WebDriver BiDi (bidi.mjs). Серверы проверка
// поднимает сама на своих портах (сборка 8095, исходники 8096, игровой сервер 8097) — серверам пользователя
// на 8080 / 8081 не мешает.
//
//   A. Сборка (dist/, как у игрока): экран загрузки → главное меню и версия; холст 640×360 с целым масштабом
//      и без сглаживания; service worker и кэш своей версии; запуск без сети; ошибок страницы нет.
//   B. Игра (исходники, ?debug=expose — доступ к game и net): «Новый магазин»; клавиатура — ходьба,
//      переход через дверь, E у компьютера, Esc — пауза; звук; сохранение и «Продолжить» после
//      перезагрузки; комната мультиплеера (WebSocket); ошибок страницы нет.
//
// Итог — таблица в консоли и <out>/browsers.json, снимки — <out>/<браузер>/. Код выхода 1 — что-то не прошло.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../build.mjs';
import { startServer as startGameServer } from '../../server/index.mjs';
import { launchBrowser, sleep } from './cdp.mjs';
import { DEFAULT_FIREFOX, launchFirefox } from './bidi.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const OUT = resolve(ROOT, option('out', 'process/17g_shots'));
const wanted = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));

const DIST_PORT = 8095;
const DEV_PORT = 8096;
const GAME_PORT = 8097;

const BROWSERS = [
  { id: 'edge', path: process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', kind: 'cdp', port: 9384 },
  { id: 'chrome', path: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', kind: 'cdp', port: 9385 },
  { id: 'firefox', path: process.env.FIREFOX || DEFAULT_FIREFOX, kind: 'bidi', port: 9445 },
];

const results = [];
function check(browser, part, name, ok, detail = '') {
  results.push({ browser, part, name, ok: Boolean(ok), detail: String(detail ?? '') });
  console.log(`${ok ? 'OK  ' : 'FAIL'} [${browser}] ${part}: ${name}${detail ? ` — ${detail}` : ''}`);
}

function startStatic(dir, port) {
  const proc = spawn(process.execPath, [join(ROOT, 'tools/dev-server.mjs'), '--dir', dir, '--port', String(port)], { env: { ...process.env, HOST: '127.0.0.1' } });
  return new Promise((done, reject) => {
    proc.stdout.on('data', (d) => {
      if (String(d).includes('localhost')) done(proc);
    });
    proc.once('exit', (code) => reject(new Error(`сервер страниц завершился: ${code}`)));
  });
}
const stopStatic = (proc) => new Promise((done) => {
  if (!proc || proc.exitCode !== null) return done();
  proc.removeAllListeners('exit');
  proc.once('exit', done);
  proc.kill();
});

/** Браузер Chromium (cdp.mjs) с тем же набором методов, что и Firefox (bidi.mjs). */
async function launchChromium(info) {
  const b = await launchBrowser({ port: info.port, browser: info.path });
  // Окно headless Chromium чуть ниже 720 — без этого масштаб 1, а в Firefox 2; снимки сравнимы при одном размере.
  await b.emulate({ width: 1280, height: 720 });
  const VK = { Escape: 27, Enter: 13, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
  return Object.assign(b, {
    name: info.id,
    async reload(waitMs = 1500) {
      await b.call('Page.reload', {});
      await sleep(waitMs);
    },
    async keyHold(code, ms) {
      const key = code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
      const base = { code, key, windowsVirtualKeyCode: VK[code] ?? key.toUpperCase().charCodeAt(0) };
      await b.call('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
      await sleep(ms);
      await b.call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async press(code) {
      await this.keyHold(code, 60);
    },
    async addInit(source) {
      const { identifier } = await b.call('Page.addScriptToEvaluateOnNewDocument', { source });
      return () => b.call('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    },
    async version() {
      return (await b.call('Browser.getVersion')).product.replace('HeadlessChrome', info.id === 'edge' ? 'Edge' : 'Chrome');
    },
  });
}

/** Вспомогательные функции страницы: видимость и нажатие кнопки по тексту. */
const H = `const vis = (el) => Boolean(el) && el.getClientRects().length > 0 && !el.closest('[hidden]');
  const button = (root, text) => [...document.querySelectorAll(root + ' button')].find((x) => vis(x) && x.textContent.trim().startsWith(text));`;
const page = (b, expr) => b.js(`(() => { ${H}; return (${expr}); })()`);
const waitPage = (b, expr, ms) => b.waitFor(`(() => { ${H}; return (${expr}); })()`, ms);

/** A. Сборка, как у игрока. */
async function checkBuild(b, id, distDir, shots) {
  const P = 'сборка';
  let server = await startStatic(distDir, DIST_PORT);
  try {
    await b.go(`http://localhost:${DIST_PORT}/`, 500);
    const ready = await waitPage(b, `document.getElementById('loading-screen').hidden && vis(document.getElementById('main-menu'))`, 15000);
    check(id, P, 'экран загрузки скрылся, главное меню', ready);
    const version = await page(b, `document.querySelector('.main-menu-version')?.textContent ?? ''`);
    check(id, P, 'версия сборки в главном меню', /^Версия [0-9a-f]{8}$/.test(version), version);
    const canvas = await page(b, `(() => { const c = document.getElementById('game-canvas'); const s = getComputedStyle(c);
      return { w: c.width, h: c.height, cssW: parseFloat(c.style.width), cssH: parseFloat(c.style.height), dpr: devicePixelRatio, rendering: s.imageRendering }; })()`);
    const scale = (canvas.cssW * canvas.dpr) / canvas.w;
    check(id, P, 'холст 640×360, масштаб целый', canvas.w === 640 && canvas.h === 360 && Number.isInteger(scale) && scale >= 1, `${canvas.w}×${canvas.h}, ${canvas.cssW}×${canvas.cssH} CSS, масштаб ${scale}`);
    check(id, P, 'без сглаживания (image-rendering)', ['pixelated', 'crisp-edges', '-moz-crisp-edges'].includes(canvas.rendering), canvas.rendering);
    await b.shot(join(shots, 'main-menu.png'));

    // Service worker: первая загрузка ставит его, после перезагрузки страница под ним.
    const swReady = await b.js(`Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))])`);
    await b.reload(500);
    await waitPage(b, `vis(document.getElementById('main-menu'))`, 15000);
    const controlled = await b.js('Boolean(navigator.serviceWorker.controller)');
    const keys = await b.js('caches.keys()');
    check(id, P, 'service worker установлен, страница под ним', swReady && controlled, `ready ${swReady}, controller ${controlled}`);
    check(id, P, 'кэш своей версии', keys.length === 1 && keys[0] === `supermarket-paradise-${version.slice(7)}`, JSON.stringify(keys));

    // Без сети: сервер страниц остановлен.
    await stopStatic(server);
    server = null;
    await b.reload(500);
    const offline = await waitPage(b, `document.getElementById('loading-screen').hidden && vis(document.getElementById('main-menu'))`, 15000);
    check(id, P, 'без сети: игра открывается из кэша', offline);
    if (offline) await b.shot(join(shots, 'offline.png'));
    check(id, P, 'ошибок страницы нет', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));

    // Старый браузер (S17г-2а): без structuredClone — сразу «Браузер не поддерживается», игра не запускается.
    const remove = await b.addInit('delete window.structuredClone;');
    await b.reload(1500);
    const old = await page(b, `({ text: document.querySelector('#loading-error p')?.textContent, shown: vis(document.getElementById('loading-error')),
      retry: vis(document.querySelector('[data-loading="retry"]')), menu: vis(document.getElementById('main-menu')) })`);
    check(id, P, 'старый браузер: «Браузер не поддерживается», без «Повторить», игра не запущена',
      old.shown && old.text === 'Браузер не поддерживается. Обновите Chrome, Firefox или Edge' && !old.retry && !old.menu, JSON.stringify(old));
    await b.shot(join(shots, 'unsupported.png'));
    await remove();
  } finally {
    await stopStatic(server);
  }
  b.errors.length = 0;
}

/** B. Игра на исходниках с доступом к game и net. */
async function checkGame(b, id, shots) {
  const P = 'игра';
  const url = `http://localhost:${DEV_PORT}/?debug=expose&server=ws://127.0.0.1:${GAME_PORT}`;
  await b.go(url, 500);
  await waitPage(b, `vis(document.getElementById('main-menu'))`, 15000);
  await page(b, `button('#main-menu', 'Новый магазин').click()`);
  const started = await waitPage(b, `!vis(document.getElementById('main-menu')) && game.day.day === 1`, 5000);
  check(id, P, '«Новый магазин» — игра, день 1', started);
  await sleep(500);
  await b.shot(join(shots, 'game.png'));

  // Ходьба: D — вправо, S — вниз (персонаж в кабинете на свободной клетке).
  await b.js(`(game.player.placeAtTile('office', 4, 6), 1)`);
  const p0 = await b.js('({ x: game.player.x, y: game.player.y })');
  await b.keyHold('KeyD', 400);
  const p1 = await b.js('({ x: game.player.x, y: game.player.y })');
  await b.keyHold('KeyS', 300);
  const p2 = await b.js('({ x: game.player.x, y: game.player.y })');
  check(id, P, 'клавиатура: D — вправо, S — вниз', p1.x > p0.x && p2.y > p1.y, `(${p0.x},${p0.y}) → (${p1.x},${p1.y}) → (${p2.x},${p2.y})`);

  // Дверь: встать рядом с дверью кабинета и идти в неё.
  const door = await b.js(`(() => { const d = game.scenes.get('office').doors[0]; return { col: d.col, row: d.row, to: d.toScene }; })()`);
  let moved = null;
  for (const [dc, dr, key] of [[0, 1, 'KeyW'], [0, -1, 'KeyS'], [1, 0, 'KeyA'], [-1, 0, 'KeyD']]) {
    await b.js(`(game.player.placeAtTile('office', ${door.col + dc}, ${door.row + dr}), 1)`);
    await b.keyHold(key, 600);
    const scene = await b.js('game.player.sceneId');
    if (scene !== 'office') {
      moved = scene;
      break;
    }
  }
  check(id, P, 'клавиатура: переход через дверь', moved === door.to, `кабинет → ${moved}`);

  // E у компьютера (кабинет, перед ним — клетка 4,4).
  await b.js(`(game.player.placeAtTile('office', 4, 4), 1)`);
  await sleep(200);
  await b.press('KeyE');
  const computer = await b.waitFor('game.computerOpen', 2000);
  check(id, P, 'E у компьютера — компьютер открыт', computer);
  if (computer) {
    await b.shot(join(shots, 'computer.png'));
    await page(b, `(document.getElementById('computer-close').click(), 1)`);
    await b.waitFor('!game.computerOpen', 2000);
  }

  // Esc — пауза и обратно.
  await b.press('Escape');
  const paused = await waitPage(b, `vis(document.getElementById('pause-menu'))`, 2000);
  if (paused) await b.shot(join(shots, 'pause.png'));
  await b.press('Escape');
  const resumed = await waitPage(b, `!vis(document.getElementById('pause-menu'))`, 2000);
  check(id, P, 'Esc — меню паузы и обратно', paused && resumed);

  // Звук: после нажатий клавиш AudioContext запущен.
  const audio = await b.js(`window.music?.hub?.ctx?.state ?? 'нет'`);
  check(id, P, 'звук: AudioContext запущен после нажатия', audio === 'running', audio);

  // Мультиплеер: открыть и закрыть комнату на своём игровом сервере.
  await b.press('Escape');
  await waitPage(b, `vis(document.getElementById('pause-menu'))`, 2000);
  await page(b, `button('#pause-menu', 'Мультиплеер').click()`);
  await waitPage(b, `vis(document.getElementById('room-screen'))`, 2000);
  await page(b, `(() => { const f = document.querySelector('#room-screen [data-field="nickname"]'); f.value = 'Проверка'; f.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await page(b, `document.querySelector('#room-screen [data-room="open"]').click()`);
  const opened = await b.waitFor('net.active && net.code', 6000);
  check(id, P, 'мультиплеер: комната открыта (WebSocket)', opened, opened ? `код ${await b.js('net.code')}` : await page(b, `document.getElementById('room-screen').textContent.slice(0, 200)`));
  if (opened) {
    await b.shot(join(shots, 'room.png'));
    await page(b, `button('#room-screen', 'Закрыть комнату').click()`);
    check(id, P, 'мультиплеер: комната закрыта', await b.waitFor('!net.active', 4000));
  }
  for (let i = 0; i < 3 && (await page(b, `vis(document.getElementById('pause-menu')) || vis(document.getElementById('room-screen'))`)); i += 1) {
    await b.press('Escape');
    await sleep(200);
  }

  // Сохранение: перезагрузка (сохраняет при уходе со страницы) → «Продолжить» → тот же магазин.
  // Деньги за пустую коробку (+$8) — у нового магазина баланс был бы другим.
  await b.js("(game.applyMoney('boxes', 800), 1)");
  await sleep(300);
  const before = await b.js(`({ day: game.day.day, balance: game.ledger.balanceCents, objects: [...game.scenes.values()].reduce((n, s) => n + s.objects.length, 0) })`);
  await b.reload(500);
  await waitPage(b, `vis(document.getElementById('main-menu'))`, 15000);
  const hasContinue = await page(b, `Boolean(button('#main-menu', 'Продолжить'))`);
  if (hasContinue) await page(b, `button('#main-menu', 'Продолжить').click()`);
  await waitPage(b, `!vis(document.getElementById('main-menu'))`, 3000);
  const after = await b.js(`({ day: game.day.day, balance: game.ledger.balanceCents, objects: [...game.scenes.values()].reduce((n, s) => n + s.objects.length, 0) })`);
  check(id, P, 'сохранение: после перезагрузки «Продолжить» — тот же магазин', hasContinue && JSON.stringify(before) === JSON.stringify(after), `${JSON.stringify(before)} → ${JSON.stringify(after)}`);

  check(id, P, 'Gamepad API есть', await b.js(`typeof navigator.getGamepads === 'function'`));
  check(id, P, 'ошибок страницы нет', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

const list = BROWSERS.filter((x) => (wanted.length === 0 || wanted.includes(x.id)));
const distDir = mkdtempSync(join(tmpdir(), 'sp-browsers-'));
const versions = {};
let dev = null;
let gameServer = null;
try {
  build({ outDir: distDir });
  dev = await startStatic(ROOT, DEV_PORT);
  gameServer = await startGameServer({ port: GAME_PORT, host: '127.0.0.1', dataDir: null, log: () => {} });
  for (const info of list) {
    if (!existsSync(info.path)) {
      console.log(`---- ${info.id}: не установлен (${info.path})`);
      check(info.id, 'запуск', 'браузер установлен', false, info.path);
      continue;
    }
    const shots = join(OUT, info.id);
    mkdirSync(shots, { recursive: true });
    let b = null;
    try {
      b = info.kind === 'cdp' ? await launchChromium(info) : await launchFirefox({ port: info.port, browser: info.path });
      versions[info.id] = await b.version();
      console.log(`---- ${versions[info.id]}`);
      await checkBuild(b, info.id, distDir, shots);
      await checkGame(b, info.id, shots);
    } catch (error) {
      check(info.id, 'запуск', 'проверка дошла до конца', false, error.message);
    } finally {
      await b?.close();
    }
  }
} finally {
  await stopStatic(dev);
  await gameServer?.close();
  await sleep(500);
  rmSync(distDir, { recursive: true, force: true });
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'browsers.json'), `${JSON.stringify({ at: new Date().toISOString(), versions, results }, null, 2)}\n`);
const failed = results.filter((r) => !r.ok);
console.log(`\nБраузеры: ${Object.values(versions).join(', ')}. Проверок ${results.length}, не прошло ${failed.length}.`);
process.exit(failed.length ? 1 : 0);

// Этап 17а: проверка PWA сборки в headless Edge (npm run check:pwa).
//   1. Сборка во временную папку, сервер сборки, первое посещение — service worker установлен, страница под ним.
//   2. Без сети (сервер остановлен) — игра запускается из кэша, главное меню на месте.
//   3. Новая версия (в сборке изменён файл и версия кэша) — в главном меню «Доступна новая версия»;
//      «Обновить» — страница перезагружена, кэш только новой версии, надписи больше нет.
// Снимок меню с предложением — process/17a_shots/update-offer.png.
// Этап 17б (перед шагом 1, в чистом профиле): код не загрузился — «Не удалось загрузить игру» и «Повторить»;
// загрузка остановлена на листе текстур — полоса и шаг «Текстуры»; конец загрузки — экран скрыт, в главном
// меню версия сборки. Снимки — process/17b_shots/ (loading-error.png, loading.png, main-menu.png).
// Инструмент разработки: не входит в игру.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../build.mjs';
import { launchBrowser, sleep } from './cdp.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PORT = 8093;
const URL_ = `http://localhost:${PORT}/`;
/** Снимок главного меню с предложением обновиться. */
const SHOTS = join(ROOT, 'process/17a_shots');
/** Снимки экрана загрузки и главного меню (этап 17б). */
const SHOTS_17B = join(ROOT, 'process/17b_shots');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function startServer(dir) {
  const proc = spawn(process.execPath, [join(ROOT, 'tools/dev-server.mjs'), '--dir', dir, '--port', String(PORT)], { env: { ...process.env, HOST: '127.0.0.1' } });
  return new Promise((resolveStart, reject) => {
    proc.stdout.on('data', (d) => {
      if (String(d).includes('localhost')) resolveStart(proc);
    });
    proc.once('exit', (code) => reject(new Error(`сервер сборки завершился: ${code}`)));
  });
}
const stopServer = (proc) => new Promise((done) => {
  proc.removeAllListeners('exit');
  proc.once('exit', done);
  proc.kill();
});

const out = mkdtempSync(join(tmpdir(), 'sp-pwa-'));
let server = null;
let browser = null;
try {
  const first = build({ outDir: out });
  server = await startServer(out);
  browser = await launchBrowser({ port: 9383 });
  mkdirSync(SHOTS_17B, { recursive: true });

  // 0а. Код игры не загрузился (запрос main.js оборван).
  await browser.call('Fetch.enable', { patterns: [{ urlPattern: '*client/src/main.js*' }] });
  let off = browser.on('Fetch.requestPaused', (p) => browser.call('Fetch.failRequest', { requestId: p.requestId, errorReason: 'Failed' }));
  await browser.go(URL_, 500);
  const failedShown = await browser.waitFor("!document.getElementById('loading-error').hidden && document.querySelector('[data-loading=\"retry\"]')", 5000);
  check('код не загрузился: «Не удалось загрузить игру» и «Повторить»', failedShown);
  if (failedShown) await browser.shot(join(SHOTS_17B, 'loading-error.png'));
  off();
  await browser.call('Fetch.disable');

  // 0б. Загрузка остановлена на листе текстур atlas.png.
  const paused = [];
  await browser.call('Fetch.enable', { patterns: [{ urlPattern: '*client/assets/sprites/atlas.png*' }] });
  off = browser.on('Fetch.requestPaused', (p) => paused.push(p.requestId));
  await browser.go(URL_, 300);
  const midway = await browser.waitFor("!document.getElementById('loading-screen').hidden && document.querySelector('.loading-step').textContent.startsWith('Текстуры')", 8000);
  const width = parseFloat(await browser.js("document.querySelector('.loading-fill').style.width")) || 0;
  check('загрузка: экран загрузки, шаг «Текстуры», полоса не пустая и не полная', midway && width > 0 && width < 100, `${await browser.js("document.querySelector('.loading-step').textContent")}, ${width}%`);
  if (midway) await browser.shot(join(SHOTS_17B, 'loading.png'));
  off();
  for (const requestId of paused) await browser.call('Fetch.continueRequest', { requestId });
  await browser.call('Fetch.disable');
  const loaded = await browser.waitFor(`document.getElementById('loading-screen').hidden && document.querySelector('.main-menu-version')?.textContent === 'Версия ${first.version}'`, 8000);
  check('конец загрузки: экран скрыт, в главном меню версия сборки', loaded, `«${await browser.js("document.querySelector('.main-menu-version')?.textContent ?? ''")}»`);
  if (loaded) await browser.shot(join(SHOTS_17B, 'main-menu.png'));

  // 1. Первое посещение.
  await browser.go(URL_, 2000);
  let controlled = await browser.waitFor('Boolean(navigator.serviceWorker.controller)', 10000);
  let swInfo = '';
  if (!controlled) {
    // Первая установка: страница могла открыться раньше, чем service worker стал активным, — тогда она под ним
    // со следующего открытия (как у игрока). Открываем ещё раз (17д).
    swInfo = `с первого открытия нет: ${JSON.stringify(await browser.js('navigator.serviceWorker.getRegistration().then((r) => r?.active?.state ?? null)'))}`;
    await browser.go(URL_, 2000);
    controlled = await browser.waitFor('Boolean(navigator.serviceWorker.controller)', 10000);
  }
  check('service worker установлен, страница под ним', controlled, swInfo);
  const keys1 = await browser.js('caches.keys()');
  check('кэш своей версии', JSON.stringify(keys1) === JSON.stringify([`supermarket-paradise-${first.version}`]), JSON.stringify(keys1));
  check('главное меню при запуске', await browser.waitFor("!document.getElementById('main-menu').hidden", 5000));
  check('надписи о новой версии нет', !(await browser.js("Boolean(document.querySelector('[data-main=\"update\"]'))")));
  check('отладочные параметры выключены', await (async () => {
    await browser.go(`${URL_}?debug=expose&start=shop`, 2000);
    return (await browser.js("typeof window.game === 'undefined' && !document.getElementById('main-menu').hidden")) === true;
  })());

  // 2. Без сети.
  await stopServer(server);
  server = null;
  await browser.go(URL_, 2500);
  check('без сети: игра запускается из кэша, главное меню', await browser.waitFor("!document.getElementById('main-menu').hidden && document.querySelectorAll('[data-main]').length > 0", 8000));

  // 3. Новая версия: изменён файл сборки и версия кэша.
  const swPath = join(out, 'service-worker.js');
  const nextVersion = 'test0002';
  writeFileSync(swPath, readFileSync(swPath, 'utf8').replace(/supermarket-paradise-[0-9a-f]{8}/, `supermarket-paradise-${nextVersion}`));
  const infoPath = join(out, 'client/src/core/build-info.js');
  writeFileSync(infoPath, readFileSync(infoPath, 'utf8').replace(first.version, nextVersion));
  server = await startServer(out);
  // Диагностика сбоя «Обновить» (17д, KNOWN_ISSUES): версии service worker глазами Chromium.
  const versions = new Map();
  browser.on('ServiceWorker.workerVersionUpdated', (p) => { for (const v of p.versions) versions.set(v.versionId, `${v.versionId}:${v.status}/${v.runningStatus}/clients=${v.controlledClients?.length ?? 0}`); });
  browser.on('ServiceWorker.workerErrorReported', (p) => versions.set('err', p.errorMessage?.errorMessage));
  await browser.call('ServiceWorker.enable');
  await browser.go(URL_, 2500);
  const offered = await browser.waitFor("Boolean(document.querySelector('[data-main=\"update\"]'))", 15000);
  check('новая версия: в главном меню «Доступна новая версия» и «Обновить»', offered);
  if (offered) {
    mkdirSync(SHOTS, { recursive: true });
    await browser.shot(join(SHOTS, 'update-offer.png'));
    // Диагностика сбоя «Обновить» (17д): состояние до нажатия, отправлено ли skip-waiting, сменился ли controller.
    const before = await browser.js(`(async () => {
      const log = (text) => sessionStorage.setItem('sp-diag', (sessionStorage.getItem('sp-diag') ?? '') + text + '; ');
      const send = ServiceWorker.prototype.postMessage;
      ServiceWorker.prototype.postMessage = function (message) {
        log('post ' + this.state + ' ' + JSON.stringify(message));
        return send.apply(this, arguments);
      };
      navigator.serviceWorker.addEventListener('controllerchange', () => log('controllerchange'));
      const r = await navigator.serviceWorker.getRegistration();
      return { waiting: r?.waiting?.state ?? null, installing: r?.installing?.state ?? null, active: r?.active?.state ?? null };
    })()`);
    before.versions = [...versions.values()];
    await browser.js("document.querySelector('[data-main=\"update\"]').click()");
    // Ждём перезагрузку и смену кэша до 15 с: фиксированных 3 с под нагрузкой не хватало (этап 17г).
    const want = JSON.stringify([`supermarket-paradise-${nextVersion}`]);
    let keys2 = null;
    for (const until = Date.now() + 15000; Date.now() < until; ) {
      await sleep(250);
      try {
        keys2 = await browser.js('caches.keys()');
      } catch {
        continue; // страница перезагружается
      }
      if (JSON.stringify(keys2) === want) break;
    }
    const swState = JSON.stringify(keys2) === want ? '' : await browser.js(
      "navigator.serviceWorker.getRegistration().then(async (r) => ({ active: r?.active?.state, waiting: r?.waiting?.state, installing: r?.installing?.state, controller: navigator.serviceWorker.controller?.state, update: Boolean(document.querySelector('[data-main=\"update\"]')), diag: sessionStorage.getItem('sp-diag') }))",
    ).catch((e) => String(e));
    check("после «Обновить»: кэш только новой версии", JSON.stringify(keys2) === want, `${JSON.stringify(keys2)} до: ${JSON.stringify(before)} после: ${JSON.stringify(swState)} версии: ${JSON.stringify([...versions.values()])}`);
    check('после «Обновить»: надписи нет, главное меню', await browser.waitFor("!document.getElementById('main-menu').hidden && !document.querySelector('[data-main=\"update\"]')", 10000));
  }
  check('ошибок страницы нет', browser.errors.length === 0, browser.errors.slice(0, 3).join(' | '));
} finally {
  await browser?.close();
  if (server) await stopServer(server);
  await sleep(500);
  rmSync(out, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nPWA: ${results.length - failed}/${results.length}`);
process.exit(failed > 0 ? 1 : 0);

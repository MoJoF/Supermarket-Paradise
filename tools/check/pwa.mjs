// Этап 17а: проверка PWA сборки в headless Edge (npm run check:pwa).
//   1. Сборка во временную папку, сервер сборки, первое посещение — service worker установлен, страница под ним.
//   2. Без сети (сервер остановлен) — игра запускается из кэша, главное меню на месте.
//   3. Новая версия (в сборке изменён файл и версия кэша) — в главном меню «Доступна новая версия»;
//      «Обновить» — страница перезагружена, кэш только новой версии, надписи больше нет.
// Снимок меню с предложением — process/17a_shots/update-offer.png.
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

  // 1. Первое посещение.
  await browser.go(URL_, 2000);
  const controlled = await browser.waitFor('Boolean(navigator.serviceWorker.controller)', 10000);
  check('service worker установлен, страница под ним', controlled);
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
  await browser.go(URL_, 2500);
  const offered = await browser.waitFor("Boolean(document.querySelector('[data-main=\"update\"]'))", 15000);
  check('новая версия: в главном меню «Доступна новая версия» и «Обновить»', offered);
  if (offered) {
    mkdirSync(SHOTS, { recursive: true });
    await browser.shot(join(SHOTS, 'update-offer.png'));
    await browser.js("document.querySelector('[data-main=\"update\"]').click()");
    await sleep(3000);
    const keys2 = await browser.js('caches.keys()');
    check('после «Обновить»: кэш только новой версии', JSON.stringify(keys2) === JSON.stringify([`supermarket-paradise-${nextVersion}`]), JSON.stringify(keys2));
    check('после «Обновить»: надписи нет, главное меню', await browser.waitFor("!document.getElementById('main-menu').hidden && !document.querySelector('[data-main=\"update\"]')", 5000));
  }
  check('ошибок страницы нет', browser.errors.length === 0, browser.errors.slice(0, 3).join(' | '));
} finally {
  browser?.close();
  if (server) await stopServer(server);
  await sleep(500);
  rmSync(out, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nPWA: ${results.length - failed}/${results.length}`);
process.exit(failed > 0 ? 1 : 0);

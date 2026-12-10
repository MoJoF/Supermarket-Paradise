// Проверка выкладки на Cloudflare Pages (этап 17д): игра в папке /supermarket/ общего сайта,
// рядом — другая игра со своим кэшем и localStorage. Сервер страниц ведёт себя как Pages: /папка → /папка/,
// /папка/ → index.html. Сборка — с адресом игрового сервера (как build:pages, но локальным).
//   npm run check:pages
// Проверяется: главное меню по адресу без «/» на конце; service worker только для своей папки; адрес сервера
// из сборки; подключение к серверу со своего сайта и отказ с чужого (S17д-4а); без сети; обновление удаляет
// только свои старые кэши — кэш и localStorage соседней игры остаются.
// Инструмент разработки: не входит в игру.

import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { build } from '../build.mjs';
import { startServer as startGameServer } from '../../server/index.mjs';
import { launchBrowser, sleep } from './cdp.mjs';

const PAGES_PORT = 8098;
const GAME_PORT = 8099;
const STRICT_PORT = 8100;
const FOLDER = 'supermarket'; // папка игры на minoyo-games (выложена пользователем 2026-12-10)
const SITE = `http://localhost:${PAGES_PORT}`;
const GAME_URL = `${SITE}/${FOLDER}/`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.ttf': 'font/ttf', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };

/** Сервер страниц «как Pages»: папка без «/» — перенаправление 308, папка — её index.html. */
function startPages(root) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, SITE).pathname);
    const file = resolve(join(root, normalize(path.endsWith('/') ? `${path}index.html` : path)));
    if (!file.startsWith(resolve(root))) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
    } catch (error) {
      if (error.code === 'EISDIR') return res.writeHead(308, { location: `${path}/` }).end();
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise((done) => server.listen(PAGES_PORT, '127.0.0.1', () => done(server)));
}
const stopPages = (server) => new Promise((done) => {
  server.closeAllConnections?.();
  server.close(() => done());
});

/** Соседняя игра: свой кэш и своя запись в localStorage. */
const NEIGHBOUR = `<!DOCTYPE html><title>Соседняя игра</title><script>
caches.open('arkanoid-v1').then((c) => c.put('/arkanoid/save', new Response('1'))).then(() => { localStorage.setItem('arkanoid-best', '5'); document.title = 'ready'; });
</script>`;

const root = mkdtempSync(join(tmpdir(), 'sp-pages-'));
const gameDir = join(root, FOLDER);
let pages = null;
let browser = null;
const servers = [];
try {
  writeFileSync(join(root, 'index.html'), '<!DOCTYPE html><title>Портал</title><a href="/supermarket-paradise">Игра</a>');
  mkdirSync(join(root, 'arkanoid'), { recursive: true });
  writeFileSync(join(root, 'arkanoid/index.html'), NEIGHBOUR);
  const first = build({ outDir: gameDir, server: `ws://127.0.0.1:${GAME_PORT}` });

  // Игровой сервер, который пускает только localhost (как Pages + localhost на настоящем), и «строгий» — только Pages.
  servers.push(await startGameServer({ port: GAME_PORT, host: '127.0.0.1', dataDir: null, log: () => {}, allowedOrigins: ['https://minoyo-games.pages.dev', 'http://localhost:*', 'http://127.0.0.1:*'] }));
  servers.push(await startGameServer({ port: STRICT_PORT, host: '127.0.0.1', dataDir: null, log: () => {}, allowedOrigins: ['https://minoyo-games.pages.dev'] }));
  pages = await startPages(root);
  browser = await launchBrowser({ port: 9386 });

  // 1. Соседняя игра заводит свой кэш.
  await browser.go(`${SITE}/arkanoid/`, 300);
  check('соседняя игра: свой кэш и localStorage', await browser.waitFor("document.title === 'ready'", 5000));

  // 2. Адрес без «/» на конце — как ссылка на портале.
  await browser.go(`${SITE}/${FOLDER}`, 2000);
  const href = await browser.js('location.href');
  check('адрес без «/»: перенаправление в папку', href === GAME_URL, href);
  const menu = await browser.waitFor(`!document.getElementById('main-menu').hidden && document.querySelector('.main-menu-version')?.textContent === 'Версия ${first.version}'`, 10000);
  check('главное меню и версия сборки', menu, first.version);
  const controlled = await browser.waitFor('Boolean(navigator.serviceWorker.controller)', 10000);
  const scope = await browser.js('navigator.serviceWorker.getRegistration().then((r) => r?.scope ?? "")');
  check('service worker только для своей папки', controlled && scope === GAME_URL, scope);
  const keys1 = await browser.js('caches.keys()');
  check('кэши: свой и соседней игры', JSON.stringify([...keys1].sort()) === JSON.stringify(['arkanoid-v1', `supermarket-paradise-${first.version}`].sort()), JSON.stringify(keys1));

  // 3. Адрес сервера из сборки; подключение со своего сайта и отказ с чужого.
  const server = await browser.js(`import('./client/src/core/build-info.js').then((m) => m.BUILD.server)`);
  check('адрес сервера из сборки', server === `ws://127.0.0.1:${GAME_PORT}`, server);
  const openWs = (url) => `new Promise((done) => { const ws = new WebSocket(${JSON.stringify(url)}); ws.onopen = () => { ws.close(); done('open'); }; ws.onerror = () => done('error'); setTimeout(() => done('timeout'), 4000); })`;
  check('сервер пускает страницу со своего сайта', (await browser.js(openWs(server))) === 'open');
  check('сервер не пускает чужой сайт (только Pages)', (await browser.js(openWs(`ws://127.0.0.1:${STRICT_PORT}`))) === 'error');

  // 4. Без сети: игра из кэша.
  await stopPages(pages);
  pages = null;
  await browser.go(GAME_URL, 2500);
  check('без сети: главное меню из кэша', await browser.waitFor("!document.getElementById('main-menu').hidden && document.querySelectorAll('[data-main]').length > 0", 8000));

  // 5. Новая версия: «Обновить» удаляет только свой старый кэш.
  const nextVersion = 'test0003';
  const swPath = join(gameDir, 'service-worker.js');
  writeFileSync(swPath, readFileSync(swPath, 'utf8').replace(/supermarket-paradise-[0-9a-f]{8}'/, `supermarket-paradise-${nextVersion}'`));
  const infoPath = join(gameDir, 'client/src/core/build-info.js');
  writeFileSync(infoPath, readFileSync(infoPath, 'utf8').replace(first.version, nextVersion));
  pages = await startPages(root);
  await browser.go(GAME_URL, 2500);
  const offered = await browser.waitFor("Boolean(document.querySelector('[data-main=\"update\"]'))", 15000);
  check('новая версия: «Обновить» в главном меню', offered);
  if (offered) {
    await browser.js("document.querySelector('[data-main=\"update\"]').click()");
    const want = JSON.stringify(['arkanoid-v1', `supermarket-paradise-${nextVersion}`]);
    let keys2 = null;
    for (const until = Date.now() + 15000; Date.now() < until; ) {
      await sleep(250);
      try {
        keys2 = [...(await browser.js('caches.keys()'))].sort();
      } catch {
        continue; // страница перезагружается
      }
      if (JSON.stringify(keys2) === want) break;
    }
    check('после «Обновить»: свой старый кэш удалён, кэш соседней игры на месте', JSON.stringify(keys2) === want, JSON.stringify(keys2));
  }
  check('localStorage соседней игры на месте', (await browser.js("localStorage.getItem('arkanoid-best')")) === '5');
  check('ошибок страницы нет', browser.errors.length === 0, browser.errors.slice(0, 3).join(' | '));
} finally {
  await browser?.close();
  if (pages) await stopPages(pages);
  for (const s of servers) await s.close();
  await sleep(300);
  rmSync(root, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nPages: ${results.length - failed}/${results.length}`);
process.exit(failed > 0 ? 1 : 0);

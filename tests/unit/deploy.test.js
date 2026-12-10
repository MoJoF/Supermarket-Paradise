// Этап 17д: клиент на Cloudflare Pages, сервер — отдельно. Адрес сервера и проверка сайта подключения.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { isAllowedOrigin, parseOrigins, startServer } from '../../server/index.mjs';
import { defaultServerUrl } from '../../client/src/net/net-client.js';

const PAGES = ['https://minoyo-games.pages.dev', 'http://localhost:*', 'http://127.0.0.1:*'];

test('адрес сервера: ?server= → адрес из сборки → тот же компьютер, порт 8081', () => {
  const page = { protocol: 'https:', hostname: 'minoyo-games.pages.dev' };
  const none = new URLSearchParams();
  assert.equal(defaultServerUrl(page, none, 'wss://market.example.store'), 'wss://market.example.store');
  assert.equal(defaultServerUrl(page, new URLSearchParams('server=ws://127.0.0.1:9000'), 'wss://market.example.store'), 'ws://127.0.0.1:9000');
  assert.equal(defaultServerUrl(page, none), 'wss://minoyo-games.pages.dev:8081');
  assert.equal(defaultServerUrl({ protocol: 'http:', hostname: 'localhost' }, none, ''), 'ws://localhost:8081');
});

test('сайты подключения: только из списка, localhost — любой порт, без Origin — можно', () => {
  assert.ok(isAllowedOrigin('https://minoyo-games.pages.dev', PAGES));
  assert.ok(isAllowedOrigin('http://localhost:8080', PAGES));
  assert.ok(isAllowedOrigin('http://localhost', PAGES));
  assert.ok(isAllowedOrigin('http://127.0.0.1:8095', PAGES));
  assert.ok(isAllowedOrigin(undefined, PAGES), 'не браузер');
  assert.ok(!isAllowedOrigin('https://evil.example', PAGES));
  assert.ok(!isAllowedOrigin('https://minoyo-games.pages.dev.evil.example', PAGES));
  assert.ok(!isAllowedOrigin('http://localhost.evil.example', PAGES));
  assert.ok(!isAllowedOrigin('http://localhost:80x', PAGES));
  assert.ok(!isAllowedOrigin('http://minoyo-games.pages.dev', PAGES), 'только https');
  assert.ok(isAllowedOrigin('https://anything.example', null), 'список не задан — любые');
  assert.deepEqual(parseOrigins(' https://minoyo-games.pages.dev/ , http://localhost:* '), ['https://minoyo-games.pages.dev', 'http://localhost:*']);
  assert.equal(parseOrigins(''), null);
  assert.equal(parseOrigins(undefined), null);
});

test('сервер: чужой сайт получает отказ, свой — подключается', async (t) => {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, allowedOrigins: PAGES });
  t.after(() => server.close());
  const tryOpen = (origin) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}`, { origin });
      ws.on('open', () => {
        ws.close();
        resolve('open');
      });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      ws.on('error', () => resolve('error'));
    });
  assert.equal(await tryOpen('https://minoyo-games.pages.dev'), 'open');
  assert.equal(await tryOpen('https://evil.example'), 403);
});

test('service worker удаляет только свои старые кэши (общий домен с другими играми)', () => {
  const sw = readFileSync(new URL('../../service-worker.js', import.meta.url), 'utf8');
  assert.match(sw, /const CACHE_PREFIX = 'supermarket-paradise-';/);
  assert.match(sw, /key\.startsWith\(CACHE_PREFIX\) && key !== CACHE_NAME/);
});

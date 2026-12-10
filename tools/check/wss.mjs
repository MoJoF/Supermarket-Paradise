// Проверка игрового сервера после выкладки (этап 17д):
//   node tools/check/wss.mjs wss://market.aurora-friend.store
// HTTPS отвечает; HTTP перенаправляет на HTTPS; WebSocket со страницы Pages — приветствие и ответ сервера;
// с чужого сайта — отказ 403 (S17д-4а). Для wss://localhost (проверка Docker на своём компьютере)
// сертификат Caddy свой, не Let's Encrypt, — проверка сертификата выключается.
// Инструмент разработки: не входит в игру.

import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import WebSocket from 'ws';
import { PROTOCOL_VERSION } from '../../client/src/net/protocol.js';

const url = process.argv[2] ?? 'wss://market.aurora-friend.store';
const host = new URL(url).host;
const local = new URL(url).hostname === 'localhost';
const PAGES = 'https://minoyo-games.pages.dev';

const results = [];
function check(name, ok, detail = '') {
  results.push(Boolean(ok));
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const request = (getter, target, options = {}) =>
  new Promise((done) => {
    const req = getter(target, { rejectUnauthorized: !local, ...options }, (res) => {
      let body = '';
      const cert = res.socket?.getPeerCertificate?.();
      res.on('data', (d) => (body += d));
      res.on('end', () => done({ status: res.statusCode, location: res.headers.location ?? '', body, cert }));
    });
    req.on('error', (e) => done({ status: 0, error: e.message }));
    req.setTimeout(8000, () => req.destroy(new Error('тайм-аут')));
  });

const tryOrigin = (origin) =>
  new Promise((done) => {
    const ws = new WebSocket(url, { origin, rejectUnauthorized: !local });
    const timer = setTimeout(() => done('тайм-аут'), 8000);
    const finish = (value) => {
      clearTimeout(timer);
      done(value);
    };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', v: PROTOCOL_VERSION, nickname: 'Проверка' })));
    ws.on('message', (data) => {
      ws.close();
      finish(`ответ ${JSON.parse(String(data)).type}`);
    });
    ws.on('unexpected-response', (_req, res) => finish(`HTTP ${res.statusCode}`));
    ws.on('error', (e) => finish(`ошибка ${e.message}`));
  });

const https = await request(httpsGet, `https://${host}/`);
check('HTTPS отвечает', https.status === 200 && https.body.startsWith('Supermarket Paradise server'), https.error ?? https.body.trim());
if (!local && https.cert?.valid_to) {
  const days = Math.round((new Date(https.cert.valid_to) - Date.now()) / 86400000);
  check('сертификат', days > 7, `${https.cert.issuer?.O ?? '?'}, действует ещё ${days} дн.`);
}
const http = await request(httpGet, `http://${host}/`);
check('HTTP → HTTPS', [301, 302, 307, 308].includes(http.status) && http.location.startsWith('https://'), `${http.status} ${http.location}`);
const own = await tryOrigin(PAGES);
check('WebSocket со страницы Pages: приветствие и ответ', own.startsWith('ответ'), own);
const foreign = await tryOrigin('https://evil.example');
check('WebSocket с чужого сайта: отказ', foreign === 'HTTP 403', foreign);

const failed = results.filter((ok) => !ok).length;
console.log(`\nСервер: ${results.length - failed}/${results.length}`);
process.exit(failed > 0 ? 1 : 0);

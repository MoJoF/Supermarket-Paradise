// Локальный статический сервер для разработки (без зависимостей).
// Нужен, потому что браузер не загружает ES-модули с file://.
// Это инструмент разработки, а не игровой сервер: серверный стек не выбран (ADR-006).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT) || 8080;
// Все сетевые интерфейсы: игру можно открыть с телефона, планшета и других компьютеров в локальной сети
// (просьба пользователя 2026-12-07). HOST=127.0.0.1 — только этот компьютер.
const HOST = process.env.HOST || '0.0.0.0';

/** IPv4-адреса компьютера в локальной сети. */
function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.'))
    .map((net) => net.address);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = resolve(join(ROOT, normalize(relative)));

    // Защита от выхода за пределы корня проекта.
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      res.writeHead(404).end('Not found');
      return;
    }
    console.error('Dev server error:', error);
    res.writeHead(500).end('Internal error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Dev server: http://localhost:${PORT}`);
  if (HOST !== '0.0.0.0') return;
  for (const address of lanAddresses()) console.log(`  в локальной сети: http://${address}:${PORT}`);
  // Браузеры разрешают геймпад, service worker (офлайн) и установку PWA только на localhost и https.
  console.log('  по адресу сети геймпад и офлайн-режим не работают (нужен localhost или https)');
});

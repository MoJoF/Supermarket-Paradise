// Локальный статический сервер для разработки (без зависимостей).
// Нужен, потому что браузер не загружает ES-модули с file://.
// Это инструмент разработки, а не игровой сервер.
// --dir dist — отдавать сборку (npm run serve:dist, этап 17а); --port N — порт (иначе PORT или 8080).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ROOT = resolve(PROJECT_ROOT, arg('--dir') ?? '.');
const PORT = Number(arg('--port')) || Number(process.env.PORT) || 8080;
// Все сетевые интерфейсы: игру можно открыть с телефона, планшета и других компьютеров в локальной сети
// (просьба пользователя 2026-12-07). HOST=127.0.0.1 — только этот компьютер.
const HOST = process.env.HOST || '0.0.0.0';

/** IPv4-адреса компьютера в локальной сети с названием подключения (Wi-Fi, Ethernet…). */
function lanAddresses() {
  return Object.entries(networkInterfaces()).flatMap(([name, nets]) =>
    (nets ?? [])
      .filter((net) => net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.'))
      .map((net) => ({ name, address: net.address })),
  );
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
  const line = '='.repeat(60);
  console.log(line);
  if (ROOT !== PROJECT_ROOT) console.log(`  Папка: ${ROOT}`);
  console.log(`  На этом компьютере:      http://localhost:${PORT}`);
  if (HOST !== '0.0.0.0') {
    console.log(`  Только этот компьютер (HOST=${HOST}).`);
    console.log(line);
    return;
  }
  const addresses = lanAddresses();
  if (addresses.length === 0) {
    console.log('  С другого устройства: нет подключения к локальной сети (Wi-Fi или кабель).');
  } else {
    console.log('  С другого устройства (телефон, планшет) в той же сети:');
    for (const { name, address } of addresses) console.log(`    http://${address}:${PORT}    (${name}, IP ${address}, порт ${PORT})`);
    console.log('  Адрес 0.0.0.0 не открывать — это «все подключения», а не адрес компьютера.');
    // Браузеры разрешают геймпад, service worker (офлайн) и установку PWA только на localhost и https.
    console.log('  По адресу сети не работают геймпад и офлайн-режим (нужен localhost или https).');
  }
  console.log(line);
});

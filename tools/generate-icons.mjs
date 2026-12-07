// Генерирует ВРЕМЕННЫЕ иконки PWA (заглушки: квадраты и круг, без внешних библиотек).
// Запуск: node tools/generate-icons.mjs
// Настоящие иконки появятся вместе с графикой (этап 15).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const OUT = resolve(fileURLToPath(new URL('..', import.meta.url)), 'client/assets/icons');
mkdirSync(OUT, { recursive: true });

const BG = [31, 42, 58];
const WALL = [107, 122, 143];
const ROOF = [196, 64, 64];
const DOOR = [138, 90, 43];
const SUN = [240, 200, 80];

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

/** @param {number} size  @param {number} margin доля безопасной зоны (для maskable больше) */
function makeIcon(size, margin) {
  const px = Buffer.alloc(size * size * 3);
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 3;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2];
  };
  const rect = (x0, y0, w, h, c) => {
    for (let y = Math.round(y0); y < Math.round(y0 + h); y += 1) {
      for (let x = Math.round(x0); x < Math.round(x0 + w); x += 1) set(x, y, c);
    }
  };

  rect(0, 0, size, size, BG);
  const inner = size * (1 - margin * 2);
  const o = size * margin;
  // Солнце — круг.
  const cx = o + inner * 0.8;
  const cy = o + inner * 0.2;
  const r = inner * 0.12;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y += 1) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(x, y, SUN);
    }
  }
  // Магазин — прямоугольники.
  rect(o + inner * 0.1, o + inner * 0.38, inner * 0.8, inner * 0.5, WALL);
  rect(o + inner * 0.05, o + inner * 0.26, inner * 0.9, inner * 0.16, ROOF);
  rect(o + inner * 0.42, o + inner * 0.6, inner * 0.16, inner * 0.28, DOOR);

  const rows = [];
  for (let y = 0; y < size; y += 1) {
    rows.push(Buffer.from([0]), px.subarray(y * size * 3, (y + 1) * size * 3));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 бит на канал
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync(resolve(OUT, 'icon-192.png'), makeIcon(192, 0.06));
writeFileSync(resolve(OUT, 'icon-512.png'), makeIcon(512, 0.06));
// Maskable: важное содержимое внутри центральных 80% (поля 10% с каждой стороны, берём 20%).
writeFileSync(resolve(OUT, 'icon-maskable-512.png'), makeIcon(512, 0.2));
console.log('Icons written to', OUT);

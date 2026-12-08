// Минимальные PNG-кодер и декодер без внешних библиотек (только node:zlib).
// Поддержка: 8 бит на канал, RGBA (тип 6) и RGB (тип 2), без чересстрочности — так сохранены листы проекта.
import { crc32, deflateSync, inflateSync } from 'node:zlib';

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

/**
 * @param {number} w
 * @param {number} h
 * @param {Uint8Array} rgba  w*h*4 байт
 * @returns {Buffer}
 */
export function encodePng(w, h, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8; // бит на канал
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 4 + 1)] = 0; // фильтр None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * @param {Buffer} buf
 * @returns {{ w: number, h: number, rgba: Uint8Array }}
 */
export function decodePng(buf) {
  if (buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('Not a PNG');
  let pos = 8;
  let w = 0;
  let h = 0;
  let type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const name = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      type = data[9];
      if (data[8] !== 8 || data[12] !== 0 || (type !== 6 && type !== 2)) throw new Error('Unsupported PNG format');
    } else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    pos += len + 12;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let p;
      if (filter === 0) p = 0;
      else if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`Bad PNG filter ${filter}`);
      out[y * stride + x] = (v + p) & 255;
    }
  }
  if (bpp === 4) return { w, h, rgba: out };
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    rgba.set(out.subarray(i * 3, i * 3 + 3), i * 4);
    rgba[i * 4 + 3] = 255;
  }
  return { w, h, rgba };
}

/** Цвета непрозрачных пикселей в виде '#rrggbb'. */
export function opaqueColors(image, rect = [0, 0, image.w, image.h]) {
  const [x0, y0, rw, rh] = rect;
  const colors = new Set();
  for (let y = y0; y < y0 + rh; y += 1) {
    for (let x = x0; x < x0 + rw; x += 1) {
      const i = (y * image.w + x) * 4;
      if (image.rgba[i + 3] === 0) continue;
      colors.add('#' + [0, 1, 2].map((k) => image.rgba[i + k].toString(16).padStart(2, '0')).join(''));
    }
  }
  return colors;
}

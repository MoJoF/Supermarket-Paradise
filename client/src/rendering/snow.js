// Снегопад над улицей (новогоднее обновление, решение пользователя НГ-3а 2026-12-08).
// Только вид: симуляция и мультиплеер не меняются. Снежинки — функция времени и номера (без состояния):
// мир покрыт повторяющимся квадратом SNOW_PERIOD × SNOW_PERIOD пикселей мира, в каждом — одни и те же
// SNOW_FLAKES снежинок; они падают и покачиваются вместе с миром (камера их сдвигает).
// Снежинка рисуется, только если она над клеткой улицы (тротуар, асфальт, разметка): над магазином снега нет.
// Выключено «Эффекты» в настройках графики — снега нет (main.js).
// ВРЕМЕННО: густота, скорость, размер и прозрачность.

/** Сторона повторяющегося квадрата, пикселей мира. ВРЕМЕННО. */
export const SNOW_PERIOD = 160;
/** Снежинок в квадрате. ВРЕМЕННО. */
export const SNOW_FLAKES = 28;
/** Скорость падения, пикселей мира в секунду. ВРЕМЕННО. */
const FALL_MIN = 12;
const FALL_MAX = 26;
/** Покачивание: размах, пикселей; частота, раз в секунду. ВРЕМЕННО. */
const SWAY_MIN = 2;
const SWAY_MAX = 6;
const SWAY_FREQ_MIN = 0.25;
const SWAY_FREQ_MAX = 0.6;
/** Доля крупных снежинок (2 пикселя текстуры, а не 1). ВРЕМЕННО. */
const BIG_SHARE = 0.25;
/** Один пиксель текстуры — 2 пикселя мира (SPRITE_SCALE): снег по той же сетке. */
const PIXEL = 2;
const COLOR = 'rgba(240, 246, 255, 0.9)';

/** Детерминированное «случайное» 0…1 по номеру снежинки и признаку. */
function hash(i, salt) {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

const lerp = (a, b, t) => a + (b - a) * t;
const mod = (v, m) => ((v % m) + m) % m;

/** Снежинки одного квадрата: свойства, не зависящие от времени. */
const FLAKES = Array.from({ length: SNOW_FLAKES }, (_, i) => ({
  x: hash(i, 1) * SNOW_PERIOD,
  y: hash(i, 2) * SNOW_PERIOD,
  fall: lerp(FALL_MIN, FALL_MAX, hash(i, 3)),
  sway: lerp(SWAY_MIN, SWAY_MAX, hash(i, 4)),
  freq: lerp(SWAY_FREQ_MIN, SWAY_FREQ_MAX, hash(i, 5)),
  phase: hash(i, 6) * Math.PI * 2,
  size: hash(i, 7) < BIG_SHARE ? PIXEL * 2 : PIXEL,
}));

/**
 * Снежинки в кадре: экранные координаты (пиксели мира, по сетке текстуры) только над клетками улицы.
 * @param {number} seconds  время, с
 * @param {{ x: number, y: number }} cam  левый верхний угол кадра в мире
 * @param {number} width  ширина кадра
 * @param {number} height  высота кадра
 * @param {number} ts  размер клетки
 * @param {(col: number, row: number) => boolean} isOutdoor  клетка — улица
 * @returns {{ x: number, y: number, size: number }[]}
 */
export function snowFlakes(seconds, cam, width, height, ts, isOutdoor) {
  const out = [];
  const offsets = FLAKES.map((f) => ({
    x: mod(f.x + Math.sin(seconds * f.freq * Math.PI * 2 + f.phase) * f.sway, SNOW_PERIOD),
    y: mod(f.y + seconds * f.fall, SNOW_PERIOD),
    size: f.size,
  }));
  const p0x = Math.floor(cam.x / SNOW_PERIOD) * SNOW_PERIOD;
  const p0y = Math.floor(cam.y / SNOW_PERIOD) * SNOW_PERIOD;
  for (let py = p0y; py < cam.y + height; py += SNOW_PERIOD) {
    for (let px = p0x; px < cam.x + width; px += SNOW_PERIOD) {
      for (const f of offsets) {
        const wx = px + f.x;
        const wy = py + f.y;
        const sx = Math.floor((wx - cam.x) / PIXEL) * PIXEL;
        const sy = Math.floor((wy - cam.y) / PIXEL) * PIXEL;
        if (sx < -f.size || sy < -f.size || sx >= width || sy >= height) continue;
        if (!isOutdoor(Math.floor(wx / ts), Math.floor(wy / ts))) continue;
        out.push({ x: sx, y: sy, size: f.size });
      }
    }
  }
  return out;
}

/** Рисует снежинки кадра (после сцены, до подсказок и HUD). */
export function drawSnow(ctx, seconds, cam, width, height, ts, isOutdoor) {
  const flakes = snowFlakes(seconds, cam, width, height, ts, isOutdoor);
  if (flakes.length === 0) return;
  ctx.fillStyle = COLOR;
  for (const f of flakes) ctx.fillRect(f.x, f.y, f.size, f.size);
}

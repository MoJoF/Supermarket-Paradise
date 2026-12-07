// Столкновения прямоугольника с тайловой картой. Движение по осям раздельно,
// поэтому игрок скользит вдоль стен, а не застревает.

const EPSILON = 1e-6;

/**
 * Сдвигает прямоугольник на (dx, dy) с учётом стен.
 * Большие сдвиги разбиваются на подшаги, чтобы не пролетать сквозь тайлы.
 *
 * @param {import('./tile-map.js').TileMap} map
 * @param {number} tileSize
 * @param {{ x: number, y: number, w: number, h: number }} box  левый верхний угол и размер
 * @returns {{ x: number, y: number }}
 */
export function moveBox(map, tileSize, box, dx, dy) {
  const maxStep = tileSize / 2;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / maxStep));
  let { x, y } = box;
  const { w, h } = box;

  for (let i = 0; i < steps; i += 1) {
    x = moveAxisX(map, tileSize, x, y, w, h, dx / steps);
    y = moveAxisY(map, tileSize, x, y, w, h, dy / steps);
  }
  return { x, y };
}

function moveAxisX(map, ts, x, y, w, h, dx) {
  if (dx === 0) return x;
  const newX = x + dx;
  const row0 = Math.floor(y / ts);
  const row1 = Math.floor((y + h - EPSILON) / ts);
  // Проверяется только та колонка, в которую входит ведущая грань.
  const col = dx > 0 ? Math.floor((newX + w - EPSILON) / ts) : Math.floor(newX / ts);

  for (let row = row0; row <= row1; row += 1) {
    if (map.isSolid(col, row)) {
      return dx > 0 ? col * ts - w : (col + 1) * ts;
    }
  }
  return newX;
}

function moveAxisY(map, ts, x, y, w, h, dy) {
  if (dy === 0) return y;
  const newY = y + dy;
  const col0 = Math.floor(x / ts);
  const col1 = Math.floor((x + w - EPSILON) / ts);
  const row = dy > 0 ? Math.floor((newY + h - EPSILON) / ts) : Math.floor(newY / ts);

  for (let col = col0; col <= col1; col += 1) {
    if (map.isSolid(col, row)) {
      return dy > 0 ? row * ts - h : (row + 1) * ts;
    }
  }
  return newY;
}

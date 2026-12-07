// Поиск пути покупателей по клеткам (docs/05 §4): A*, 4 направления.
// Стены и оборудование — препятствия; игроки и другие покупатели не мешают.
// Чистая логика без DOM и Canvas.

const key = (col, row) => `${col},${row}`;

/**
 * @param {(col: number, row: number) => boolean} passable  можно ли стоять на клетке
 * @param {{ col: number, row: number }} start
 * @param {{ col: number, row: number }[]} goals  любая из клеток-целей
 * @param {number} [maxNodes]  предел просмотренных клеток (защита от зависания)
 * @returns {{ col: number, row: number }[] | null}  клетки пути без стартовой; [] — уже на цели; null — пути нет
 */
export function findPath(passable, start, goals, maxNodes = 5000) {
  const goalKeys = new Set(goals.filter((g) => passable(g.col, g.row)).map((g) => key(g.col, g.row)));
  if (goalKeys.size === 0) return null;
  if (goalKeys.has(key(start.col, start.row))) return [];
  const targets = goals.filter((g) => goalKeys.has(key(g.col, g.row)));
  const h = (col, row) => Math.min(...targets.map((g) => Math.abs(g.col - col) + Math.abs(g.row - row)));

  const open = [{ col: start.col, row: start.row, g: 0, f: h(start.col, start.row) }];
  const cameFrom = new Map();
  const best = new Map([[key(start.col, start.row), 0]]);
  let visited = 0;
  while (open.length > 0 && visited < maxNodes) {
    // Карта небольшая: линейный поиск минимума проще кучи и детерминирован.
    let bestIndex = 0;
    for (let i = 1; i < open.length; i += 1) {
      if (open[i].f < open[bestIndex].f || (open[i].f === open[bestIndex].f && open[i].g > open[bestIndex].g)) bestIndex = i;
    }
    const node = open.splice(bestIndex, 1)[0];
    const nodeKey = key(node.col, node.row);
    if (node.g > best.get(nodeKey)) continue;
    visited += 1;
    if (goalKeys.has(nodeKey)) {
      const path = [];
      let k = nodeKey;
      while (k !== key(start.col, start.row)) {
        const [c, r] = k.split(',').map(Number);
        path.push({ col: c, row: r });
        k = cameFrom.get(k);
      }
      return path.reverse();
    }
    for (const [dc, dr] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const col = node.col + dc;
      const row = node.row + dr;
      if (!passable(col, row)) continue;
      const g = node.g + 1;
      const k = key(col, row);
      if (g >= (best.get(k) ?? Infinity)) continue;
      best.set(k, g);
      cameFrom.set(k, nodeKey);
      open.push({ col, row, g, f: g + h(col, row) });
    }
  }
  return null;
}

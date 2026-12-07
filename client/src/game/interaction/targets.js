// Поиск целей взаимодействия (docs/08 §5). Чистая логика, без DOM и Canvas.
//
// Цель: { id, sceneId, rect: {x, y, w, h} в пикселях сцены, kind: 'action' | 'pickup',
//         holdSeconds: 0, available: true, unavailableReason: '' }

/** Радиус взаимодействия — один тайл (docs/08 §1). */
export const INTERACT_RADIUS = 32;

/** Шаг проверки прямой видимости, px. Меньше половины тайла, чтобы не «перепрыгнуть» стену. */
const SIGHT_STEP = 4;

/** Порядок направлений при равном расстоянии: сверху, справа, снизу, слева (docs/08 §5). */
const DIRECTION_PRIORITY = { up: 0, right: 1, down: 2, left: 3 };

/** Ближайшая к точке точка прямоугольника. */
export function closestPointOnRect(px, py, rect) {
  return {
    x: Math.min(Math.max(px, rect.x), rect.x + rect.w),
    y: Math.min(Math.max(py, rect.y), rect.y + rect.h),
  };
}

export function distanceToRect(px, py, rect) {
  const p = closestPointOnRect(px, py, rect);
  return Math.hypot(px - p.x, py - p.y);
}

/** Сторона, с которой цель находится относительно игрока (по центру цели). */
export function directionToRect(px, py, rect) {
  const dx = rect.x + rect.w / 2 - px;
  const dy = rect.y + rect.h / 2 - py;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

/**
 * Стены и оборудование между игроком и целью блокируют выбор (docs/08 §5).
 * Клетки самой цели не считаются препятствием. Персонажи не блокируют.
 * @param {import('../world/tile-map.js').TileMap} map
 */
export function hasLineOfSight(map, tileSize, px, py, rect) {
  const end = closestPointOnRect(px, py, rect);
  const length = Math.hypot(end.x - px, end.y - py);
  const steps = Math.ceil(length / SIGHT_STEP);
  for (let i = 0; i <= steps; i += 1) {
    const t = steps === 0 ? 1 : i / steps;
    const x = px + (end.x - px) * t;
    const y = py + (end.y - py) * t;
    const insideTarget = x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
    if (insideTarget) continue;
    if (map.isSolid(Math.floor(x / tileSize), Math.floor(y / tileSize))) return false;
  }
  return true;
}

/**
 * Список целей, отсортированный по приоритету выбора.
 * Доступные цели идут первыми; недоступные попадают в список только если доступных нет
 * (ближайшая недоступная нужна, чтобы показать причину после нажатия — docs/08 §5).
 * @returns {object[]}
 */
export function findTargets({ px, py, sceneId, map, tileSize, targets, radius = INTERACT_RADIUS }) {
  const found = [];
  for (const target of targets) {
    if (target.sceneId !== sceneId) continue;
    const distance = distanceToRect(px, py, target.rect);
    if (distance > radius) continue;
    if (!hasLineOfSight(map, tileSize, px, py, target.rect)) continue;
    found.push({ target, distance, direction: directionToRect(px, py, target.rect) });
  }

  const compare = (a, b) =>
    // Расстояние сравниваем с точностью до сотой доли пикселя: так «равно» работает при float.
    Math.round((a.distance - b.distance) * 100) ||
    // Действия раньше подбора предметов (docs/08 §5; применено при равном расстоянии).
    (a.target.kind === b.target.kind ? 0 : a.target.kind === 'action' ? -1 : 1) ||
    DIRECTION_PRIORITY[a.direction] - DIRECTION_PRIORITY[b.direction] ||
    (a.target.id < b.target.id ? -1 : 1); // детерминированность при полном равенстве

  const available = found.filter((f) => f.target.available).sort(compare);
  if (available.length > 0) return available.map((f) => f.target);
  return found.sort(compare).slice(0, 1).map((f) => f.target);
}

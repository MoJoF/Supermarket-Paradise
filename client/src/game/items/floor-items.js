// Переносимые предметы на полу и в руках (этап 6, docs/08 §2–3, §12).
// Чистая логика, без DOM и Canvas.
//
// Предмет: { id, kind: 'box', productId: string | null, count: number, batches, x, y, order }
// (x, y) — точка на полу (как у ног персонажа); order — порядок сброса (больше — выше).

/** Смещение предметов в одной точке, px. ВРЕМЕННО: в docs «слегка смещаются», число не задано. */
export const STACK_OFFSET = 3;
/** Предметы ближе этого расстояния считаются лежащими «в одной точке», px. ВРЕМЕННО. */
export const SAME_POINT_DISTANCE = 8;
/** Размер области подбора предмета, px. ВРЕМЕННО. */
const PICKUP_SIZE = 20;

/** Начальный баланс (docs/04: $1,500 — решение пользователя 2026-12-07, было $15,000), в центах. */
export const STARTING_BALANCE_CENTS = 1500_00;
/** Награда за пустую коробку, выброшенную в мусорку (решение пользователя 2026-12-07): $8. */
export const EMPTY_BOX_REWARD_CENTS = 8_00;

/**
 * Коробка с товаром одного типа (docs/07 §8). Партии хранят себестоимость (FIFO).
 * @param {{ productId?: string|null, count?: number, unitCostCents?: number }} [contents]
 */
export function createBox(ids, { productId = null, count = 0, unitCostCents = 0 } = {}) {
  const batches = count > 0 ? [{ count, unitCostCents }] : [];
  return { id: ids.create(), kind: 'box', productId, count, batches, x: 0, y: 0, order: 0 };
}

export function isEmptyBox(item) {
  return item?.kind === 'box' && item.count === 0;
}

/**
 * Кладёт предмет на пол под ноги (docs/08 §2: «непосредственно под ноги»).
 * Наложение разрешено; предметы в одной точке слегка смещаются, последний сверху (§3).
 */
export function dropItem(scene, item, x, y) {
  scene.items ??= [];
  scene.itemOrder = (scene.itemOrder ?? 0) + 1;
  const under = scene.items.filter((o) => Math.hypot(o.x - x, o.y - y) <= SAME_POINT_DISTANCE).length;
  item.x = Math.round(x + under * STACK_OFFSET);
  item.y = Math.round(y - under * STACK_OFFSET);
  item.order = scene.itemOrder;
  scene.items.push(item);
  return item;
}

/** Убирает предмет с пола. */
export function takeItem(scene, id) {
  const index = (scene.items ?? []).findIndex((o) => o.id === id);
  if (index === -1) return null;
  return scene.items.splice(index, 1)[0];
}

/** Предметы ближе этого считаются одной стопкой: виден и подбирается только верхний. */
const COVER_DISTANCE = SAME_POINT_DISTANCE + STACK_OFFSET * 4;

/**
 * Цели подбора: из нескольких предметов в одной точке выбирается верхний (docs/08 §3).
 * @returns {object[]} цели для системы взаимодействия
 */
export function pickupTargets(scene) {
  const items = [...(scene.items ?? [])].sort((a, b) => b.order - a.order);
  const tops = [];
  // Сравнение только с верхними предметами из соседних ячеек сетки со стороной COVER_DISTANCE
  // (этап 16а: 500 коробок — раньше каждый с каждым). Результат тот же: накрывающий предмет
  // не дальше COVER_DISTANCE, значит, лежит в своей или соседней ячейке.
  const grid = new Map();
  const cellOf = (v) => Math.floor(v / COVER_DISTANCE);
  // Числовой ключ ячейки (строки заметно медленнее); координаты в пределах ±2^20 ячеек.
  const cellKey = (cx, cy) => cx * 2_097_152 + cy;
  for (const item of items) {
    const cx = cellOf(item.x);
    const cy = cellOf(item.y);
    let covered = false;
    for (let dx = -1; dx <= 1 && !covered; dx += 1) {
      for (let dy = -1; dy <= 1 && !covered; dy += 1) {
        covered = (grid.get(cellKey(cx + dx, cy + dy)) ?? []).some((t) => Math.hypot(t.x - item.x, t.y - item.y) <= COVER_DISTANCE);
      }
    }
    if (covered) continue;
    tops.push(item);
    const key = cellKey(cx, cy);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(item);
  }
  return tops.map((item) => ({
    id: item.id,
    sceneId: scene.id,
    rect: { x: item.x - PICKUP_SIZE / 2, y: item.y - PICKUP_SIZE, w: PICKUP_SIZE, h: PICKUP_SIZE },
    kind: 'pickup',
    holdSeconds: 0,
    available: true,
    unavailableReason: '',
  }));
}

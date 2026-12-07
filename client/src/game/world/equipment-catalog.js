// Каталог типов оборудования (этап 5, docs/07 §6, docs/04 §11).
// Заменяет временный props.js.
//
// Источники значений:
//   cost        — стоимости названы пользователем 2026-12-07; null — стоимость ещё не названа.
//   capacity    — вместимость слота стеллажа 16 (пользователь).
//   cols/rows   — клетки области на полу. ВРЕМЕННО: ширина считается по ширине текстуры
//                 (текстура ×2, округление вверх до тайла), глубина 1 клетка. Не утверждено.
//   slotCount   — число слотов: у торговых стеллажей 3 ряда по 2 товара = 6 (пользователь).
//   zones       — где можно ставить. Названо только для торговых и складских стеллажей.
//   fixed       — зафиксированные объекты: нельзя двигать и продавать (компьютер, почтовый ящик).
//   sellable    — false: можно двигать, но продажа не предусмотрена (мусорка).
//   mount       — 'wall': только на стене (нижний ряд стены «вид спереди»), на пол нельзя (пользователь).
//   againstWall — стеллажи можно ставить вплотную к стене (пользователь). Остальное оборудование —
//                 на пол и не вплотную к стенам (пользователь).

/** Вместимость одного слота стеллажа (docs/07 §7 пример «8 / 16», решение пользователя). */
export const SHELF_SLOT_CAPACITY = 16;

/** Доля стоимости, возвращаемая при продаже (docs/07 §6). */
export const SELL_REFUND_RATE = 0.75;

/**
 * @typedef {object} EquipmentType
 * @property {string} sprite  id спрайта в ATLAS_SPRITES
 * @property {number} cols
 * @property {number} rows
 * @property {'shelf'|'warehouse-shelf'|'checkout'|'fridge'|'storage'|'desk'|'trash'|'mailbox'|'coffee'|'camera'|'gate'} kind
 * @property {number | null} cost
 * @property {boolean} [fixed]
 * @property {boolean} [sellable]
 * @property {string[]} [zones]  id сцен, где разрешена установка
 * @property {'floor'|'sidewalk'} [surface]  по умолчанию 'floor'
 * @property {number} [slotCount]
 * @property {'wall'} [mount]
 * @property {boolean} [againstWall]  можно ставить вплотную к стене
 * @property {boolean} [passable]  через объект можно пройти (антикражные ворота)
 * @property {[number, number]} [cashierSpot]  касса: клетка кассира (смещение от опорной)
 * @property {[number, number]} [customerSpot]  касса: клетка обслуживаемого покупателя
 */

/** @type {Readonly<Record<string, EquipmentType>>} */
export const EQUIPMENT_TYPES = Object.freeze({
  // Торговые стеллажи: «стеллаж в зал — 200».
  // 3 ряда, на каждом 2 вида товара (пользователь): слоты 0–1 — верхний ряд, 2–3 — средний, 4–5 — нижний.
  'shelf-small': { sprite: 'shelf-small', cols: 3, rows: 1, kind: 'shelf', cost: 200, zones: ['hall'], slotCount: 6, againstWall: true },
  // Настенный стеллаж: только на стене, $200 (пользователь).
  'wall-shelf': { sprite: 'shelf-wide', cols: 3, rows: 1, kind: 'shelf', cost: 200, zones: ['hall'], slotCount: 6, mount: 'wall' },
  // Складской стеллаж: «стеллаж на склад — 300».
  'warehouse-rack': { sprite: 'warehouse-rack', cols: 3, rows: 1, kind: 'warehouse-shelf', cost: 300, zones: ['warehouse'], againstWall: true },
  // Касса: длинная лента слева (X +0…+1), касса с монитором (X +2), короткая лента (X +3); вид спереди — снизу.
  // cashierSpot — клетка кассира: за кассой, у стула (сидит на стуле — пользователь 2026-12-07), customerSpot —
  // первый в очереди (перед кассой); смещения от опорной клетки. Очередь тянется влево от customerSpot (пользователь 2026-12-07: «стоят перед кассой»).
  checkout: { sprite: 'checkout', cols: 4, rows: 1, kind: 'checkout', cost: 3000, zones: ['hall'], cashierSpot: [2, -1], customerSpot: [2, 1] },
  'storage-unit': { sprite: 'storage-unit', cols: 2, rows: 1, kind: 'storage', cost: 1000 },
  'coffee-machine': { sprite: 'coffee-machine', cols: 2, rows: 1, kind: 'coffee', cost: 10000 },
  // Холодильники: 500–1000 по размеру текстуры — маленький 500, большие 1000 (пользователь).
  'meat-fridge': { sprite: 'meat-fridge', cols: 3, rows: 1, kind: 'fridge', cost: 1000 },
  'meat-semi-fridge': { sprite: 'meat-semi-fridge', cols: 3, rows: 1, kind: 'fridge', cost: 1000 },
  'frozen-fridge': { sprite: 'frozen-fridge', cols: 3, rows: 1, kind: 'fridge', cost: 500 },
  'video-camera': { sprite: 'video-camera', cols: 1, rows: 1, kind: 'camera', cost: 500 },
  // Стеллаж для овощей с весами: 12 видов товара — 6 сверху, 6 снизу, $1200 (пользователь).
  'veg-rack-scales': { sprite: 'veg-rack-scales', cols: 5, rows: 1, kind: 'shelf', cost: 1200, zones: ['hall'], slotCount: 12 },
  // Одиночная корзинка для овощей: один вид товара, $100 (пользователь).
  'veg-basket': { sprite: 'veg-basket', cols: 1, rows: 1, kind: 'shelf', cost: 100, zones: ['hall'], slotCount: 1 },
  // Арка антикражных ворот: сканер у второго выхода, чтобы никто не украл. Уже стоит, купить нельзя (пользователь).
  // Через арку проходят: клетки не блокируются.
  'anti-theft-gate': { sprite: 'anti-theft-gate', cols: 1, rows: 1, kind: 'gate', cost: null, fixed: true, passable: true, zones: ['hall'] },
  // Постоянные объекты.
  'computer-desk': { sprite: 'computer-desk', cols: 2, rows: 1, kind: 'desk', cost: null, fixed: true },
  // Мусорка: у входа внутри зала, можно перемещать (пользователь). Продажа не названа.
  'trash-can': { sprite: 'trash-can', cols: 1, rows: 1, kind: 'trash', cost: null, sellable: false, zones: ['hall'] },
  mailbox: { sprite: 'mailbox', cols: 1, rows: 1, kind: 'mailbox', cost: null, fixed: true, surface: 'sidewalk', zones: ['hall'] },
});

/** Можно ли купить оборудование этого типа: есть стоимость и это не встроенный объект. */
export function isPurchasable(typeId) {
  const type = EQUIPMENT_TYPES[typeId];
  return Boolean(type) && !type.fixed && type.cost != null;
}

/** Клетки, занятые объектом. Опорная клетка (col, row) — левая нижняя. */
export function objectTiles(object) {
  const type = EQUIPMENT_TYPES[object.type];
  if (!type) throw new Error(`Unknown equipment type "${object.type}"`);
  const tiles = [];
  for (let dc = 0; dc < type.cols; dc += 1) {
    for (let dr = 0; dr < type.rows; dr += 1) {
      tiles.push({ col: object.col + dc, row: object.row - dr });
    }
  }
  return tiles;
}

/** Область объекта в пикселях сцены. */
export function objectRect(object, tileSize) {
  const type = EQUIPMENT_TYPES[object.type];
  return {
    x: object.col * tileSize,
    y: (object.row - type.rows + 1) * tileSize,
    w: type.cols * tileSize,
    h: type.rows * tileSize,
  };
}

/** Цена продажи: 75% первоначальной стоимости (docs/07 §6). null, если стоимость не определена. */
export function sellPrice(typeId) {
  const cost = EQUIPMENT_TYPES[typeId]?.cost;
  return cost == null ? null : cost * SELL_REFUND_RATE;
}

/**
 * Состояние заполненности: 0 — пуст, вместимость — заполнен, между ними — не полностью.
 * Пользователь назвал точки 16/16, 8/16 и 0/16; промежуточные значения отнесены к «не полностью»
 * (уточнить).
 * @returns {'empty'|'partial'|'full'}
 */
export function fillState(count, capacity = SHELF_SLOT_CAPACITY) {
  if (count <= 0) return 'empty';
  if (count >= capacity) return 'full';
  return 'partial';
}

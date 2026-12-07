// Каталог типов оборудования (этап 5, docs/07 §6, docs/04 §11).
// Заменяет временный props.js.
//
// Источники значений:
//   cost        — стоимости названы пользователем 2026-12-07; null — стоимость ещё не названа.
//   capacity    — вместимость слота стеллажа 16 (пользователь).
//   cols/rows   — клетки области на полу. ВРЕМЕННО: ширина считается по ширине текстуры
//                 (текстура ×2, округление вверх до тайла), глубина 1 клетка. Не утверждено.
//   slotCount   — число слотов стеллажа. ВРЕМЕННО: по одному на клетку ширины. Не утверждено.
//   zones       — где можно ставить. Названо только для торговых и складских стеллажей.
//   fixed       — зафиксированные объекты: нельзя двигать и продавать (кабинет, мусорка, почтовый ящик).

/** Вместимость одного слота стеллажа (docs/07 §7 пример «8 / 16», решение пользователя). */
export const SHELF_SLOT_CAPACITY = 16;

/** Доля стоимости, возвращаемая при продаже (docs/07 §6). */
export const SELL_REFUND_RATE = 0.75;

/**
 * @typedef {object} EquipmentType
 * @property {string} sprite  id спрайта в ATLAS_SPRITES
 * @property {number} cols
 * @property {number} rows
 * @property {'shelf'|'warehouse-shelf'|'checkout'|'fridge'|'storage'|'desk'|'trash'|'mailbox'|'coffee'} kind
 * @property {number | null} cost
 * @property {boolean} [fixed]
 * @property {string[]} [zones]  id сцен, где разрешена установка
 * @property {'floor'|'sidewalk'} [surface]  по умолчанию 'floor'
 * @property {number} [slotCount]
 */

/** @type {Readonly<Record<string, EquipmentType>>} */
export const EQUIPMENT_TYPES = Object.freeze({
  // Торговые стеллажи: «стеллаж в зал — 200».
  'shelf-small': { sprite: 'shelf-small', cols: 3, rows: 1, kind: 'shelf', cost: 200, zones: ['hall'], slotCount: 3 },
  'shelf-wide': { sprite: 'shelf-wide', cols: 3, rows: 1, kind: 'shelf', cost: 200, zones: ['hall'], slotCount: 3 },
  // Складской стеллаж: «стеллаж на склад — 300».
  'warehouse-rack': { sprite: 'warehouse-rack', cols: 3, rows: 1, kind: 'warehouse-shelf', cost: 300, zones: ['warehouse'] },
  checkout: { sprite: 'checkout', cols: 4, rows: 1, kind: 'checkout', cost: 3000 },
  'storage-unit-a': { sprite: 'storage-unit-a', cols: 2, rows: 1, kind: 'storage', cost: 1000 },
  'storage-unit-b': { sprite: 'storage-unit-b', cols: 2, rows: 1, kind: 'storage', cost: 1000 },
  'coffee-machine': { sprite: 'coffee-machine', cols: 2, rows: 1, kind: 'coffee', cost: 10000 },
  // Холодильники: «500–1000 в зависимости от размера текстуры» — какой стоит сколько, не определено.
  'meat-fridge': { sprite: 'meat-fridge', cols: 3, rows: 1, kind: 'fridge', cost: null },
  'meat-semi-fridge': { sprite: 'meat-semi-fridge', cols: 3, rows: 1, kind: 'fridge', cost: null },
  'frozen-fridge': { sprite: 'frozen-fridge', cols: 3, rows: 1, kind: 'fridge', cost: null },
  // Стеллаж для овощей с весами: стоимость и правила не названы.
  'veg-rack-scales': { sprite: 'veg-rack-scales', cols: 5, rows: 1, kind: 'shelf', cost: null, zones: ['hall'], slotCount: 5 },
  // Постоянные объекты.
  'computer-desk': { sprite: 'computer-desk', cols: 2, rows: 1, kind: 'desk', cost: null, fixed: true },
  'trash-can': { sprite: 'trash-can', cols: 1, rows: 1, kind: 'trash', cost: null, fixed: true, zones: ['hall'] },
  mailbox: { sprite: 'mailbox', cols: 1, rows: 1, kind: 'mailbox', cost: null, fixed: true, surface: 'sidewalk', zones: ['hall'] },
});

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

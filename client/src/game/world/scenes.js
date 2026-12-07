// Определения трёх сцен (docs/01, 07): торговый зал с улицей, кабинет, склад.
//
// Двери (решение пользователя, docs/07 §1):
//   - дверь из зала в кабинет — на ЛЕВОЙ стороне зала;
//   - дверь на склад — в кабинете, на ЛЕВОЙ стороне сцены.
//
// ВРЕМЕННО (НЕ УТВЕРЖДЕНО, см. process/02_BLOCKERS_AND_QUESTIONS.md):
//   - размеры помещений, положение входа в магазин с улицы;
//   - дверь кабинета в зал (справа) и дверь склада в кабинет (справа);
//   - автоматический переход при входе в клетку двери.

import { TileMap } from './tile-map.js';
import { ObjectIdGenerator, placeInitialObject } from './world-objects.js';

export const SCENE_ID = Object.freeze({
  HALL: 'hall',
  OFFICE: 'office',
  WAREHOUSE: 'warehouse',
});

// Стены: верхняя стена каждой комнаты — «вид спереди» (F), 3 клетки высотой, как текстура стены
// (48 px текстуры = 3 тайла). Боковые и нижние стены (#) рисуются тонкими: вид сбоку и сзади.
// Оборудование на полу не ставится вплотную к стенам (решение пользователя 2026-12-07).

// Зал: 18×9 клеток пола. Два проёма в правой стене (решение пользователя 2026-12-07):
//   - нижний (ряды 9–10) — первый выход: через него покупатели входят;
//   - верхний (ряды 4–5) — второй выход: через него покупатели выходят; перед ним антикражные ворота и касса.
// Улица — справа от зала: тротуар, асфальтовая дорога с разметкой. Под залом ничего нет.
// Улица — часть сцены зала (docs/07). ВРЕМЕННО: размеры не утверждены.
const HALL_ROWS = [
  '#FFFFFFFFFFFFFFFFFF#==~~:~~',
  '#FFFFFFFFFFFFFFFFFF#==~~:~~',
  '#FFFFFFFFFFFFFFFFFF#==~~:~~',
  '#..................#==~~:~~',
  '#...................==~~:~~', // второй выход: покупатели выходят
  '#...................==~~:~~',
  '#..................#==~~:~~',
  'D..................#==~~:~~', // дверь в кабинет (левая сторона)
  '#..................#==~~:~~',
  '#...................==~~:~~', // первый выход: покупатели входят
  '#...................==~~:~~',
  '#..................#==~~:~~',
  '####################==~~:~~',
];

const OFFICE_ROWS = [
  '#FFFFFFFF#',
  '#FFFFFFFF#',
  '#FFFFFFFF#',
  '#........#',
  '#........#',
  '#........#',
  'D........D', // слева — склад, справа — зал
  '#........#',
  '#........#',
  '##########',
];

// Склад 16×10 клеток пола: больше одного экрана, камера прокручивает.
// ВРЕМЕННО: размер не утверждён; склад будет расширяться (этап 11).
const WAREHOUSE_ROWS = [
  '#FFFFFFFFFFFFFFFF#',
  '#FFFFFFFFFFFFFFFF#',
  '#FFFFFFFFFFFFFFFF#',
  '#................#',
  '#................#',
  '#................#',
  '#................#',
  '#................#',
  '#................D', // дверь в кабинет
  '#................#',
  '#................#',
  '#................#',
  '#................#',
  '##################',
];

/**
 * Шаблоны расширения вниз (этап 11б, пользователь 2026-12-07): ряд пола и новая нижняя стена.
 * У зала улица продолжается вниз вместе с залом.
 */
export const EXPANSION_TEMPLATES = Object.freeze({
  [SCENE_ID.HALL]: { floor: '#..................#==~~:~~', wall: '####################==~~:~~' },
  [SCENE_ID.WAREHOUSE]: { floor: '#................#', wall: '##################' },
});

/**
 * @typedef {object} Door
 * @property {number} col
 * @property {number} row
 * @property {string} toScene
 * @property {number} spawnCol  клетка появления в целевой сцене (не дверь)
 * @property {number} spawnRow
 */

/**
 * ВРЕМЕННАЯ начальная расстановка (позиции не утверждены): по стартовому набору docs/01 §7 —
 * два торговых стеллажа и касса в зале, компьютер в кабинете, складские стеллажи на складе
 * («несколько» — взято 2). Мусорка в зале и почтовый ящик на улице — решение пользователя
 * 2026-12-07: мусорка у входа с внутренней стороны, почтовый ящик на улице (место не названо).
 */
const INITIAL_OBJECTS = {
  [SCENE_ID.HALL]: [
    { type: 'shelf-small', col: 3, row: 3 }, // к стене (пользователь)
    { type: 'wall-shelf', col: 9, row: 2 }, // на стене, X 9–11 (пользователь)
    // Позиции названы пользователем 2026-12-07 (X — колонка, Y — ряд).
    { type: 'checkout', col: 13, row: 4 }, // X 13–16, Y 4
    { type: 'anti-theft-gate', col: 18, row: 4 }, // перед вторым выходом, проходимые
    { type: 'anti-theft-gate', col: 18, row: 5 },
    { type: 'trash-can', col: 18, row: 8, wallContact: true }, // у стены по указанию пользователя
    { type: 'mailbox', col: 20, row: 8, wallContact: true }, // на тротуаре у стены
  ],
  [SCENE_ID.OFFICE]: [{ type: 'computer-desk', col: 4, row: 3, wallContact: true }], // Y 3 — у стены (пользователь)
  [SCENE_ID.WAREHOUSE]: [
    { type: 'warehouse-rack', col: 2, row: 3 }, // к стене (пользователь)
    { type: 'warehouse-rack', col: 6, row: 3 },
  ],
};

/**
 * Клетки перед выходами, которые нельзя занимать оборудованием: иначе покупатели не смогут
 * войти через первый выход или выйти через второй (проверка связности этого не ловит — выходов два).
 * Клетки перед дверями защищены правилом «не вплотную к стенам и дверям».
 */
const KEEP_CLEAR = {
  [SCENE_ID.HALL]: [[18, 4], [18, 5], [18, 9], [18, 10], [19, 4], [19, 5], [19, 9], [19, 10]],
};

/**
 * Маршрут покупателей (пользователь 2026-12-07): появляются на тротуаре у нижнего края, входят через
 * нижний проём (первый выход), выходят через верхний проём мимо антикражных ворот и уходят вверх по тротуару.
 * Клетки — [X, Y].
 */
const CUSTOMER_ROUTES = {
  [SCENE_ID.HALL]: {
    spawn: [20, 12],
    entrance: [[19, 9], [19, 10]],
    exit: [[19, 4], [19, 5]],
    despawn: [21, 0],
  },
};

function createScene(id, rows, doors, ids) {
  const map = TileMap.fromRows(rows);
  const keepClear = new Set((KEEP_CLEAR[id] ?? []).map(([c, r]) => `${c},${r}`));
  const scene = { id, map, doors, objects: [], keepClear };
  // Копия: расширение зала сдвигает точку появления покупателей вниз.
  if (CUSTOMER_ROUTES[id]) scene.customerRoutes = structuredClone(CUSTOMER_ROUTES[id]);
  for (const spec of INITIAL_OBJECTS[id] ?? []) {
    placeInitialObject(scene, ids, spec.type, spec.col, spec.row, { wallContact: spec.wallContact });
  }
  return scene;
}

/**
 * @param {ObjectIdGenerator} [ids]  общий генератор постоянных ID объектов
 * @returns {Map<string, { id: string, map: TileMap, doors: Door[], objects: object[] }>}
 */
export function createScenes(ids = new ObjectIdGenerator()) {
  const scenes = new Map();

  scenes.set(
    SCENE_ID.HALL,
    createScene(SCENE_ID.HALL, HALL_ROWS, [
      { col: 0, row: 7, toScene: SCENE_ID.OFFICE, spawnCol: 8, spawnRow: 6 },
    ], ids),
  );

  scenes.set(
    SCENE_ID.OFFICE,
    createScene(SCENE_ID.OFFICE, OFFICE_ROWS, [
      { col: 0, row: 6, toScene: SCENE_ID.WAREHOUSE, spawnCol: 16, spawnRow: 8 },
      { col: 9, row: 6, toScene: SCENE_ID.HALL, spawnCol: 1, spawnRow: 7 },
    ], ids),
  );

  scenes.set(
    SCENE_ID.WAREHOUSE,
    createScene(SCENE_ID.WAREHOUSE, WAREHOUSE_ROWS, [
      { col: 17, row: 8, toScene: SCENE_ID.OFFICE, spawnCol: 1, spawnRow: 6 },
    ], ids),
  );

  return scenes;
}

/** @returns {Door | undefined} */
export function findDoor(scene, col, row) {
  return scene.doors.find((door) => door.col === col && door.row === row);
}

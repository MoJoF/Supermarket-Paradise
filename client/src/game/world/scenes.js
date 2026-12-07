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

// Зал: 18×9 клеток пола. Выход на улицу — справа, 2 клетки (решение пользователя 2026-12-07).
// Снаружи: тротуар справа от зала и вдоль улицы, ниже — асфальтовая дорога с разметкой.
// Улица — часть сцены зала (docs/07). ВРЕМЕННО: размеры и положение выхода не утверждены.
const HALL_ROWS = [
  '#FFFFFFFFFFFFFFFFFF#==',
  '#FFFFFFFFFFFFFFFFFF#==',
  '#FFFFFFFFFFFFFFFFFF#==',
  '#..................#==',
  '#..................#==',
  '#..................#==',
  '#..................#==',
  'D..................#==', // дверь в кабинет (левая сторона)
  '#..................#==',
  '#...................==', // выход на улицу (правая сторона)
  '#...................==',
  '#..................#==',
  '####################==',
  '======================', // тротуар
  '======================',
  '~~~~~~~~~~~~~~~~~~~~~~', // дорога
  '::::::::::::::::::::::', // разметка
  '~~~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~~~',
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
    { type: 'shelf-small', col: 3, row: 5 }, // спрайт высокий: ряд 5, чтобы не касаться стены
    { type: 'wall-shelf', col: 12, row: 2 }, // на стене (нижний ряд стены)
    { type: 'checkout', col: 13, row: 10 },
    { type: 'trash-can', col: 11, row: 10 }, // у бывшего входа; от стены отступ в клетку
    { type: 'mailbox', col: 2, row: 14 },
  ],
  [SCENE_ID.OFFICE]: [{ type: 'computer-desk', col: 4, row: 5 }],
  [SCENE_ID.WAREHOUSE]: [
    { type: 'warehouse-rack', col: 2, row: 6 },
    { type: 'warehouse-rack', col: 6, row: 6 },
  ],
};

function createScene(id, rows, doors, ids) {
  const map = TileMap.fromRows(rows);
  const scene = { id, map, doors, objects: [] };
  for (const spec of INITIAL_OBJECTS[id] ?? []) placeInitialObject(scene, ids, spec.type, spec.col, spec.row);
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

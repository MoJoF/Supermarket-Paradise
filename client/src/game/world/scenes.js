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
import { propTiles } from './props.js';

export const SCENE_ID = Object.freeze({
  HALL: 'hall',
  OFFICE: 'office',
  WAREHOUSE: 'warehouse',
});

// Зал 20×11 тайлов внутри + улица ниже: 2 ряда тротуара и 4 ряда асфальтовой дороги
// с разметкой. Вход в магазин — 2 клетки в нижней стене. Улица — часть сцены зала (docs/07).
const HALL_ROWS = [
  '####################',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  'D..................#', // дверь в кабинет (левая сторона)
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#########..#########', // вход с улицы
  '====================', // тротуар
  '====================',
  '~~~~~~~~~~~~~~~~~~~~', // дорога
  '::::::::::::::::::::', // разметка
  '~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~',
];

const OFFICE_ROWS = [
  '##########',
  '#........#',
  '#........#',
  '#........#',
  'D........D', // слева — склад, справа — зал
  '#........#',
  '#........#',
  '##########',
];

const WAREHOUSE_ROWS = [
  '##########',
  '#........#',
  '#........#',
  '#........#',
  '#........D', // дверь в кабинет
  '#........#',
  '#........#',
  '##########',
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
 * ВРЕМЕННАЯ расстановка оборудования по стартовому набору docs/01 §7:
 * два торговых стеллажа и одна обычная касса в зале, компьютер в кабинете,
 * складские стеллажи на складе («несколько» — взято 2). Позиции не утверждены.
 */
const SCENE_PROPS = {
  [SCENE_ID.HALL]: [
    { type: 'shelf-small', col: 3, row: 2 },
    { type: 'shelf-wide', col: 12, row: 2 },
    { type: 'checkout', col: 13, row: 8 },
  ],
  [SCENE_ID.OFFICE]: [{ type: 'computer-desk', col: 4, row: 2 }],
  [SCENE_ID.WAREHOUSE]: [
    { type: 'warehouse-rack', col: 2, row: 3 },
    { type: 'warehouse-rack', col: 6, row: 3 },
  ],
};

function createScene(id, rows, doors) {
  const map = TileMap.fromRows(rows);
  const props = (SCENE_PROPS[id] ?? []).map((prop) => ({ ...prop }));
  for (const prop of props) {
    for (const { col, row } of propTiles(prop)) map.block(col, row);
  }
  return { id, map, doors, props };
}

/** @returns {Map<string, { id: string, map: TileMap, doors: Door[], props: object[] }>} */
export function createScenes() {
  const scenes = new Map();

  scenes.set(
    SCENE_ID.HALL,
    createScene(SCENE_ID.HALL, HALL_ROWS, [
      { col: 0, row: 5, toScene: SCENE_ID.OFFICE, spawnCol: 8, spawnRow: 4 },
    ]),
  );

  scenes.set(
    SCENE_ID.OFFICE,
    createScene(SCENE_ID.OFFICE, OFFICE_ROWS, [
      { col: 0, row: 4, toScene: SCENE_ID.WAREHOUSE, spawnCol: 8, spawnRow: 4 },
      { col: 9, row: 4, toScene: SCENE_ID.HALL, spawnCol: 1, spawnRow: 5 },
    ]),
  );

  scenes.set(
    SCENE_ID.WAREHOUSE,
    createScene(SCENE_ID.WAREHOUSE, WAREHOUSE_ROWS, [
      { col: 9, row: 4, toScene: SCENE_ID.OFFICE, spawnCol: 1, spawnRow: 4 },
    ]),
  );

  return scenes;
}

/** @returns {Door | undefined} */
export function findDoor(scene, col, row) {
  return scene.doors.find((door) => door.col === col && door.row === row);
}

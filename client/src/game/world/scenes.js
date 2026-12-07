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

/** @returns {Map<string, { id: string, map: TileMap, doors: Door[] }>} */
export function createScenes() {
  const scenes = new Map();

  scenes.set(SCENE_ID.HALL, {
    id: SCENE_ID.HALL,
    map: TileMap.fromRows(HALL_ROWS),
    doors: [{ col: 0, row: 5, toScene: SCENE_ID.OFFICE, spawnCol: 8, spawnRow: 4 }],
  });

  scenes.set(SCENE_ID.OFFICE, {
    id: SCENE_ID.OFFICE,
    map: TileMap.fromRows(OFFICE_ROWS),
    doors: [
      { col: 0, row: 4, toScene: SCENE_ID.WAREHOUSE, spawnCol: 8, spawnRow: 4 },
      { col: 9, row: 4, toScene: SCENE_ID.HALL, spawnCol: 1, spawnRow: 5 },
    ],
  });

  scenes.set(SCENE_ID.WAREHOUSE, {
    id: SCENE_ID.WAREHOUSE,
    map: TileMap.fromRows(WAREHOUSE_ROWS),
    doors: [{ col: 9, row: 4, toScene: SCENE_ID.OFFICE, spawnCol: 1, spawnRow: 4 }],
  });

  return scenes;
}

/** @returns {Door | undefined} */
export function findDoor(scene, col, row) {
  return scene.doors.find((door) => door.col === col && door.row === row);
}

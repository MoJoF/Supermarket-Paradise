import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TileMap } from '../../client/src/game/world/tile-map.js';
import { moveBox } from '../../client/src/game/world/collision.js';

const TS = 32;
const map = TileMap.fromRows([
  '#####',
  '#...#',
  '#.#.#',
  '#...#',
  '#####',
]);
const box = (x, y) => ({ x, y, w: 24, h: 16 });

test('свободное движение не меняется', () => {
  const r = moveBox(map, TS, box(40, 40), 5, 0);
  assert.deepEqual(r, { x: 45, y: 40 });
});

test('стена справа останавливает по её грани', () => {
  const r = moveBox(map, TS, box(100, 40), 20, 0);
  assert.equal(r.x, 4 * TS - 24); // грань колонки 4 минус ширина
  assert.equal(r.y, 40);
});

test('стена слева останавливает по её грани', () => {
  const r = moveBox(map, TS, box(40, 40), -20, 0);
  assert.equal(r.x, TS);
});

test('стена сверху и снизу', () => {
  assert.equal(moveBox(map, TS, box(40, 40), 0, -20).y, TS);
  assert.equal(moveBox(map, TS, box(40, 100), 0, 40).y, 4 * TS - 16);
});

test('при диагональном движении вдоль стены остаётся скольжение', () => {
  const r = moveBox(map, TS, box(40, 40), -10, 4);
  assert.equal(r.x, TS);
  assert.equal(r.y, 44);
});

test('внутренняя колонна блокирует движение', () => {
  // Колонна — клетка (2,2): x 64..96, y 64..96. Идём вправо по ряду 2.
  const r = moveBox(map, TS, box(36, 70), 40, 0);
  assert.equal(r.x, 2 * TS - 24);
});

test('большой сдвиг не пролетает сквозь стену', () => {
  const r = moveBox(map, TS, box(40, 40), 500, 0);
  assert.equal(r.x, 4 * TS - 24);
});

test('выход за границы карты невозможен', () => {
  const r = moveBox(map, TS, box(40, 40), -1000, -1000);
  assert.ok(r.x >= TS && r.y >= TS);
});

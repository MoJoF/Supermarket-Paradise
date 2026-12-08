// Новогоднее обновление (НГ-3а): снегопад над улицей.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SNOW_FLAKES, SNOW_PERIOD, drawSnow, snowFlakes } from '../../client/src/rendering/snow.js';

const TS = 16;
const W = 640;
const H = 360;

test('снег: только над клетками улицы, внутри кадра, по сетке пикселей текстуры', () => {
  // Улица — нижние 5 рядов клеток кадра.
  const outdoorFromRow = 18;
  const flakes = snowFlakes(3.7, { x: 0, y: 0 }, W, H, TS, (col, row) => row >= outdoorFromRow);
  assert.ok(flakes.length > 0);
  for (const f of flakes) {
    assert.ok(f.y + f.size > outdoorFromRow * TS - 2, `снежинка над магазином: y=${f.y}`);
    assert.ok(f.x >= -f.size && f.x < W && f.y < H);
    assert.equal(f.x % 2, 0);
    assert.equal(f.y % 2, 0);
  }
  assert.deepEqual(snowFlakes(3.7, { x: 0, y: 0 }, W, H, TS, () => false), []);
});

test('снег: падает со временем, одинаков при том же времени, густота по квадратам мира', () => {
  const all = () => true;
  assert.deepEqual(snowFlakes(5, { x: 0, y: 0 }, W, H, TS, all), snowFlakes(5, { x: 0, y: 0 }, W, H, TS, all));
  assert.notDeepEqual(snowFlakes(5, { x: 0, y: 0 }, W, H, TS, all), snowFlakes(5.5, { x: 0, y: 0 }, W, H, TS, all));
  // Один квадрат целиком в кадре — в нём ровно SNOW_FLAKES снежинок.
  const inside = snowFlakes(1, { x: 0, y: 0 }, SNOW_PERIOD, SNOW_PERIOD, TS, all);
  assert.equal(inside.length, SNOW_FLAKES);
});

test('снег: камера сдвигает снежинки вместе с миром', () => {
  const all = () => true;
  const a = snowFlakes(2, { x: 0, y: 0 }, SNOW_PERIOD * 2, SNOW_PERIOD * 2, TS, all);
  const b = snowFlakes(2, { x: 20, y: 0 }, SNOW_PERIOD * 2, SNOW_PERIOD * 2, TS, all);
  const keys = new Set(a.map((f) => `${f.x - 20},${f.y}`));
  const moved = b.filter((f) => keys.has(`${f.x},${f.y}`)).length;
  assert.ok(moved > b.length / 2, `${moved} из ${b.length}`);
});

test('снег: рисуется квадратами на холсте', () => {
  const rects = [];
  const ctx = { fillStyle: '', fillRect: (...r) => rects.push(r) };
  drawSnow(ctx, 1, { x: 0, y: 0 }, W, H, TS, () => true);
  assert.ok(rects.length > 0);
  assert.match(ctx.fillStyle, /rgba\(240, 246, 255/);
});

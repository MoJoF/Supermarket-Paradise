import test from 'node:test';
import assert from 'node:assert/strict';

import { PERF_WINDOW_MS, PerfProbe, heapMegabytes } from '../../client/src/core/perf-probe.js';

test('PerfProbe: среднее и максимум за последнюю секунду', () => {
  let now = 0;
  const probe = new PerfProbe(() => now);
  probe.record('sim', 2, 0);
  probe.record('sim', 4, 100);
  assert.deepEqual(probe.stats('sim'), { avg: 3, max: 4, count: 2 });
  probe.record('sim', 1, 100 + PERF_WINDOW_MS);
  assert.deepEqual(probe.stats('sim'), { avg: 2.5, max: 4, count: 2 }); // запись в момент 0 вышла из окна
  assert.deepEqual(probe.stats('draw'), { avg: 0, max: 0, count: 0 });
});

test('PerfProbe.time: возвращает результат и пишет время даже при ошибке', () => {
  let now = 0;
  const probe = new PerfProbe(() => now);
  assert.equal(probe.time('draw', () => { now += 5; return 7; }), 7);
  assert.throws(() => probe.time('draw', () => { now += 3; throw new Error('x'); }));
  assert.deepEqual(probe.snapshot(), { draw: { avg: 4, max: 5, count: 2 } });
});

test('heapMegabytes: только если браузер сообщает память', () => {
  assert.equal(heapMegabytes({}), null);
  assert.equal(heapMegabytes({ memory: { usedJSHeapSize: 3 * 1024 * 1024 } }), 3);
});

test('отсев по высоте: за кадром не рисуется, у края — рисуется (этап 16а)', async () => {
  const { CULL_ABOVE_PX, CULL_BELOW_PX, isRowVisible } = await import('../../client/src/rendering/scene-renderer.js');
  const camY = 320;
  const h = 360;
  assert.equal(isRowVisible(camY + 10, camY, h), true);
  assert.equal(isRowVisible(camY - CULL_BELOW_PX, camY, h), true); // тень ещё может быть видна
  assert.equal(isRowVisible(camY - CULL_BELOW_PX - 1, camY, h), false); // целиком выше кадра
  assert.equal(isRowVisible(camY + h + CULL_ABOVE_PX, camY, h), true); // верх высокого рисунка у нижнего края
  assert.equal(isRowVisible(camY + h + CULL_ABOVE_PX + 1, camY, h), false);
});

test('цели подбора: сетка даёт те же верхние предметы, что и сравнение каждого с каждым (этап 16а)', async () => {
  const { createBox, dropItem, pickupTargets, SAME_POINT_DISTANCE, STACK_OFFSET } = await import('../../client/src/game/items/floor-items.js');
  const { ObjectIdGenerator } = await import('../../client/src/game/world/world-objects.js');
  const ids = new ObjectIdGenerator();
  const scene = { id: 'warehouse' };
  let seed = 5;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 400; i += 1) dropItem(scene, createBox(ids), Math.round(rnd() * 600), Math.round(rnd() * 300));
  const reach = SAME_POINT_DISTANCE + STACK_OFFSET * 4;
  const expected = [];
  for (const item of [...scene.items].sort((a, b) => b.order - a.order)) {
    if (!expected.some((t) => Math.hypot(t.x - item.x, t.y - item.y) <= reach)) expected.push(item);
  }
  assert.deepEqual(pickupTargets(scene).map((t) => t.id), expected.map((t) => t.id));
});

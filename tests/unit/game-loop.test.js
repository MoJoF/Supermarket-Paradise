import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { GameLoop } from '../../client/src/core/game-loop.js';

function makeLoop(overrides = {}) {
  const calls = { update: 0, render: 0, lastAlpha: null };
  const loop = new GameLoop({
    update: () => { calls.update += 1; },
    render: (alpha) => { calls.render += 1; calls.lastAlpha = alpha; },
    stepHz: 20, // шаг 50 мс
    maxCatchUpSteps: 5,
    fpsLimit: null,
    schedule: () => 1,
    cancel: () => {},
    ...overrides,
  });
  return { loop, calls };
}

test('первый кадр только запоминает время', () => {
  const { loop, calls } = makeLoop();
  loop.tick(1000);
  assert.equal(calls.update, 0);
  assert.equal(calls.render, 0);
});

test('логика идёт с фиксированным шагом независимо от частоты кадров', () => {
  const fast = makeLoop();
  const slow = makeLoop();
  // 1 секунда реального времени: 100 кадров по 10 мс против 4 кадров по 250 мс.
  fast.loop.tick(0);
  for (let t = 10; t <= 1000; t += 10) fast.loop.tick(t);
  slow.loop.tick(0);
  for (let t = 250; t <= 1000; t += 250) slow.loop.tick(t);
  assert.equal(fast.calls.update, 20);
  assert.equal(slow.calls.update, 20);
});

test('catch-up ограничен: длинная пауза не вызывает лавину шагов', () => {
  const { loop, calls } = makeLoop();
  loop.tick(0);
  loop.tick(60_000); // минута без кадров
  assert.equal(calls.update, 5);
  assert.ok(loop.droppedMs > 0);
  // После пропуска симуляция не пытается догнать остаток.
  loop.tick(60_050);
  assert.equal(calls.update, 6);
});

test('лимит FPS пропускает лишние кадры отрисовки', () => {
  const { loop, calls } = makeLoop({ fpsLimit: 30 });
  loop.tick(0);
  for (let t = 8; t <= 1000; t += 8) loop.tick(t); // ~125 кадров/с
  // 30 кадров по такту + первый кадр при старте + допуск 1 мс на дрожание rAF.
  assert.ok(calls.render >= 30 && calls.render <= 32, `render=${calls.render}`);
});

test('без лимита FPS рисуется каждый кадр', () => {
  const { loop, calls } = makeLoop({ fpsLimit: null });
  loop.tick(0);
  for (let t = 8; t <= 80; t += 8) loop.tick(t);
  assert.equal(calls.render, 10);
});

test('ошибка в update не останавливает цикл и не мешает рендеру', () => {
  const errors = mock.method(console, 'error', () => {});
  let renders = 0;
  const loop = new GameLoop({
    update: () => { throw new Error('boom'); },
    render: () => { renders += 1; },
    stepHz: 20,
    maxCatchUpSteps: 5,
    schedule: () => 1,
    cancel: () => {},
  });
  loop.tick(0);
  loop.tick(50);
  loop.tick(100);
  assert.equal(renders, 2);
  assert.ok(errors.mock.callCount() >= 2);
  errors.mock.restore();
});

test('отрицательная разница времени игнорируется', () => {
  const { loop, calls } = makeLoop();
  loop.tick(1000);
  loop.tick(500);
  assert.equal(calls.update, 0);
});

test('stop отменяет запланированный кадр', () => {
  const cancelled = [];
  const loop = new GameLoop({
    update() {}, render() {}, stepHz: 20, maxCatchUpSteps: 5,
    schedule: () => 42,
    cancel: (h) => cancelled.push(h),
  });
  loop.start();
  loop.stop();
  assert.deepEqual(cancelled, [42]);
});

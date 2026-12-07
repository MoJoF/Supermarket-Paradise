import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joystickVector, JOYSTICK_DEAD_ZONE } from '../../client/src/input/touch-joystick.js';

test('в центре движения нет', () => {
  assert.deepEqual(joystickVector(0, 0, 60), { x: 0, y: 0 });
});

test('внутри мёртвой зоны движения нет', () => {
  const d = 60 * JOYSTICK_DEAD_ZONE * 0.9;
  assert.deepEqual(joystickVector(d, 0, 60), { x: 0, y: 0 });
});

test('сразу за мёртвой зоной движение начинается', () => {
  const v = joystickVector(60 * JOYSTICK_DEAD_ZONE * 1.1, 0, 60);
  assert.ok(v.x > 0 && v.y === 0);
});

test('направление сохраняется, длина не больше 1', () => {
  const v = joystickVector(300, -300, 60);
  assert.ok(Math.hypot(v.x, v.y) <= 1 + 1e-9);
  assert.ok(v.x > 0 && v.y < 0);
  assert.ok(Math.abs(v.x + v.y) < 1e-9); // 45°
});

test('нулевой или отрицательный радиус не даёт NaN', () => {
  assert.deepEqual(joystickVector(10, 10, 0), { x: 0, y: 0 });
  assert.deepEqual(joystickVector(10, 10, -5), { x: 0, y: 0 });
});

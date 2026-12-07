import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCamera } from '../../client/src/game/world/camera.js';

test('сцена меньше экрана центрируется', () => {
  // Кабинет 320×256 на экране 640×360.
  assert.deepEqual(computeCamera(100, 100, 640, 360, 320, 256), { x: -160, y: -52 });
});

test('сцена шире экрана: камера следует за целью', () => {
  const cam = computeCamera(500, 100, 640, 360, 1000, 360);
  assert.equal(cam.x, 180);
});

test('камера не выходит за левую/верхнюю границу', () => {
  const cam = computeCamera(10, 10, 640, 360, 1000, 800);
  assert.deepEqual(cam, { x: 0, y: 0 });
});

test('камера не выходит за правую/нижнюю границу', () => {
  const cam = computeCamera(990, 790, 640, 360, 1000, 800);
  assert.deepEqual(cam, { x: 360, y: 440 });
});

test('смещение всегда целое', () => {
  const cam = computeCamera(333.7, 211.3, 640, 360, 1000, 800);
  assert.ok(Number.isInteger(cam.x) && Number.isInteger(cam.y));
});

test('торговый зал 640×480: по горизонтали фиксирован, по вертикали следует', () => {
  const top = computeCamera(300, 50, 640, 360, 640, 480);
  const bottom = computeCamera(300, 470, 640, 360, 640, 480);
  assert.equal(top.x, 0);
  assert.equal(top.y, 0);
  assert.equal(bottom.y, 120);
});

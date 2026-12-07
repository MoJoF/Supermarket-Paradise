import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCanvasScale } from '../../client/src/rendering/canvas-scale.js';

const W = 640;
const H = 360;

test('точный размер окна даёт масштаб 1', () => {
  assert.deepEqual(computeCanvasScale(640, 360, W, H), { scale: 1, cssWidth: 640, cssHeight: 360 });
});

test('1920×1080 даёт целочисленный масштаб 3', () => {
  assert.deepEqual(computeCanvasScale(1920, 1080, W, H), { scale: 3, cssWidth: 1920, cssHeight: 1080 });
});

test('масштаб всегда целый, если окно не меньше базового', () => {
  const { scale } = computeCanvasScale(1900, 1000, W, H);
  assert.equal(scale, 2);
  assert.ok(Number.isInteger(scale));
});

test('ограничивающей стороной может быть высота', () => {
  assert.equal(computeCanvasScale(2560, 800, W, H).scale, 2);
});

test('окно меньше базового даёт дробный масштаб с сохранением пропорций', () => {
  const r = computeCanvasScale(320, 180, W, H);
  assert.equal(r.scale, 0.5);
  assert.equal(r.cssWidth, 320);
  assert.equal(r.cssHeight, 180);
});

test('нулевое окно не даёт отрицательных или NaN размеров', () => {
  const r = computeCanvasScale(0, 0, W, H);
  assert.equal(r.scale, 0);
  assert.equal(r.cssWidth, 0);
});

test('масштаб Windows 125%: целый масштаб считается в физических пикселях', () => {
  // Окно 1534×690 CSS px при devicePixelRatio 1.25 = 1918×862 физических px → масштаб 2.
  const r = computeCanvasScale(1534, 690, W, H, 1.25);
  assert.equal(r.scale, 2);
  assert.equal(r.cssWidth, 1024);
  assert.equal(r.cssHeight, 576);
});

test('devicePixelRatio 2: 1280×720 CSS px дают масштаб 4', () => {
  const r = computeCanvasScale(1280, 720, W, H, 2);
  assert.equal(r.scale, 4);
  assert.equal(r.cssWidth, 1280);
});

test('некорректный devicePixelRatio считается равным 1', () => {
  assert.equal(computeCanvasScale(1920, 1080, W, H, 0).scale, 3);
});

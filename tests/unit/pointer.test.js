import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PointerInput } from '../../client/src/input/pointer.js';

// Мышь без DOM: холст и окно — EventTarget, события — Event с нужными полями.
function setup() {
  globalThis.window = new EventTarget();
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360 });
  const pointer = new PointerInput(canvas, { width: 640, height: 360 });
  const fire = (target, type, fields) => {
    const e = new Event(type, { cancelable: true });
    Object.assign(e, { pointerType: 'mouse', clientX: 100, clientY: 50, ...fields });
    target.dispatchEvent(e);
    return e;
  };
  return { pointer, canvas, fire };
}

test('правая кнопка мыши: указывает полку для «забрать» и держится, пока зажата', () => {
  const { pointer, canvas, fire } = setup();
  fire(canvas, 'pointerdown', { button: 2 });
  const point = pointer.consume();
  assert.deepEqual(point, { x: 100, y: 50, click: false, take: true });
  pointer.startTakeHolding();
  assert.equal(pointer.isTakeHeld(), true);
  assert.equal(pointer.isHeld(), false, 'правая кнопка не удерживает E');
  // Отпустили левую — «забрать» продолжается; отпустили правую — остановилось.
  fire(window, 'pointerup', { button: 0 });
  assert.equal(pointer.isTakeHeld(), true);
  fire(window, 'pointerup', { button: 2 });
  assert.equal(pointer.isTakeHeld(), false);
});

test('левая кнопка мыши по-прежнему — E; контекстное меню над полем отключено', () => {
  const { pointer, canvas, fire } = setup();
  fire(canvas, 'pointerdown', { button: 0 });
  assert.deepEqual(pointer.consume(), { x: 100, y: 50, click: true, take: false });
  pointer.startHolding();
  assert.equal(pointer.isHeld(), true);
  assert.equal(pointer.isTakeHeld(), false);
  assert.equal(fire(canvas, 'contextmenu', {}).defaultPrevented, true);
});

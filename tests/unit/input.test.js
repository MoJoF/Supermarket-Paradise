import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KeyboardInput } from '../../client/src/input/keyboard.js';
import { GamepadInput, gamepadKind, readGamepad } from '../../client/src/input/gamepad.js';
import { InputManager } from '../../client/src/input/input-manager.js';

function fakeTarget() {
  const handlers = {};
  return {
    addEventListener: (type, fn) => (handlers[type] = fn),
    fire: (type, event = {}) => handlers[type]({ preventDefault() {}, ...event }),
  };
}

const pad = (over = {}) => ({
  connected: true,
  id: 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e)',
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  ...over,
});
const press = (p, index) => (p.buttons[index] = { pressed: true, value: 1 });

test('клавиатура: русская раскладка и стрелки дают движение по коду клавиши', () => {
  const target = fakeTarget();
  const kb = new KeyboardInput(target);
  target.fire('keydown', { code: 'KeyD' });
  target.fire('keydown', { code: 'ArrowUp' });
  assert.deepEqual(kb.getMoveVector(), { x: 1, y: -1 });
  target.fire('blur');
  assert.deepEqual(kb.getMoveVector(), { x: 0, y: 0 });
});

test('клавиатура: автоповтор E не считается новым нажатием', () => {
  const target = fakeTarget();
  const kb = new KeyboardInput(target);
  target.fire('keydown', { code: 'KeyE' });
  target.fire('keydown', { code: 'KeyE', repeat: true });
  assert.equal(kb.consumePress('KeyE'), true);
  assert.equal(kb.consumePress('KeyE'), false);
  target.fire('keydown', { code: 'KeyE', repeat: true });
  assert.equal(kb.consumePress('KeyE'), false);
});

test('клавиатура: в поле ввода буквы печатаются, а Esc срабатывает и убирает фокус из поля (закрыть компьютер)', () => {
  const target = fakeTarget();
  const kb = new KeyboardInput(target);
  let blurred = false;
  const field = { tagName: 'INPUT', type: 'number', blur: () => (blurred = true) };
  target.fire('keydown', { code: 'KeyQ', target: field });
  assert.equal(kb.consumePress('KeyQ'), false);
  target.fire('keydown', { code: 'Escape', target: field });
  assert.equal(kb.consumePress('Escape'), true);
  assert.equal(blurred, true);
});

test('геймпад: определение Xbox и PlayStation', () => {
  assert.equal(gamepadKind('Xbox Wireless Controller'), 'xbox');
  assert.equal(gamepadKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 'playstation');
  assert.equal(gamepadKind('DualSense Wireless Controller'), 'playstation');
  assert.equal(gamepadKind('Unknown pad'), 'generic');
});

test('геймпад: стик с мёртвой зоной, крестовина и кнопка взаимодействия (индекс 3)', () => {
  assert.deepEqual(readGamepad(pad({ axes: [0.1, -0.1] })).move, { x: 0, y: 0 });
  assert.equal(readGamepad(pad({ axes: [1, 0] })).move.x, 1);
  // Крестовина не двигает персонажа: она переключает цели (docs/08 §5).
  const p = pad();
  press(p, 14);
  assert.deepEqual(readGamepad(p).move, { x: 0, y: 0 });
  // Крестовина — направление по сетке стеллажа: влево/вправо — x, вверх/вниз — y.
  assert.deepEqual(readGamepad(p).nav, { x: -1, y: 0 });
  const down = pad();
  press(down, 13);
  assert.deepEqual(readGamepad(down).nav, { x: 0, y: 1 });
  const both = pad();
  press(both, 12);
  press(both, 13);
  assert.deepEqual(readGamepad(both).nav, { x: 0, y: 0 });
  const q = pad();
  press(q, 0);
  assert.equal(readGamepad(q).interact, true);
  assert.equal(readGamepad(q).active, true);
});

test('GamepadInput: без подключённого устройства возвращает null', () => {
  assert.equal(new GamepadInput(() => [null, { connected: false }]).poll(), null);
  assert.ok(new GamepadInput(() => [pad()]).poll());
});

function makeManager(pads = []) {
  const target = fakeTarget();
  const keyboard = new KeyboardInput(target);
  const touch = {
    v: { x: 0, y: 0 },
    tap: false,
    held: false,
    sw: 0,
    getMoveVector() { return this.v; },
    consumeInteract() { const t = this.tap; this.tap = false; return t; },
    isInteractHeld() { return this.held; },
    consumeSwitch() { const d = this.sw; this.sw = 0; return d; },
  };
  const manager = new InputManager({ keyboard, gamepad: new GamepadInput(() => pads), touch });
  return { target, manager, touch, pads };
}

test('менеджер: клавиатура и геймпад работают одновременно, подсказка — по последнему устройству', () => {
  const { target, manager, pads } = makeManager([pad()]);
  target.fire('keydown', { code: 'KeyE' });
  manager.poll();
  assert.equal(manager.lastDevice, 'keyboard');
  assert.equal(manager.getInteractLabel(), 'E');
  assert.equal(manager.consumeInteract(), true);

  press(pads[0], 0);
  manager.poll();
  assert.equal(manager.lastDevice, 'gamepad');
  assert.equal(manager.getInteractLabel(), 'A');
  assert.equal(manager.consumeInteract(), true);

  target.fire('keydown', { code: 'KeyW' });
  manager.poll();
  assert.equal(manager.lastDevice, 'keyboard');
});

test('менеджер: PlayStation показывает ×, удержание кнопки не повторяет взаимодействие', () => {
  const ps = pad({ id: 'DualSense Wireless Controller' });
  const { manager } = makeManager([ps]);
  press(ps, 0);
  manager.poll();
  assert.equal(manager.getInteractLabel(), 'CROSS');
  assert.equal(manager.consumeInteract(), true);
  manager.poll();
  manager.poll();
  assert.equal(manager.consumeInteract(), false);
});

test('менеджер: короткое нажатие между шагами не теряется; сенсор и его подсказка', () => {
  const { manager, touch } = makeManager();
  touch.tap = true;
  touch.onActivity();
  manager.poll();
  manager.poll();
  assert.equal(manager.lastDevice, 'touch');
  assert.equal(manager.consumeInteract(), true);
  touch.v = { x: 0.5, y: 0 };
  manager.poll();
  assert.deepEqual(manager.getMoveVector(), { x: 0.5, y: 0 });
});

test('менеджер: переключение цели — крестовина по фронту, колесо мыши и стрелки на экране', () => {
  const target = fakeTarget();
  const keyboard = new KeyboardInput(target);
  const wheel = { dir: 0, consumeSwitch() { const d = this.dir; this.dir = 0; return d; } };
  const pads = [pad()];
  const touch = { getMoveVector: () => ({ x: 0, y: 0 }), consumeInteract: () => false, isInteractHeld: () => false, sw: 0, consumeSwitch() { const d = this.sw; this.sw = 0; return d; } };
  const manager = new InputManager({ keyboard, gamepad: new GamepadInput(() => pads), touch, wheel });

  press(pads[0], 15);
  manager.poll();
  manager.poll(); // кнопка всё ещё зажата: второе переключение не должно появиться
  assert.deepEqual(manager.consumeNav(), { x: 1, y: 0 });
  assert.deepEqual(manager.consumeNav(), { x: 0, y: 0 });
  assert.equal(manager.consumeSwitch(), 0); // крестовина не крутит цели по кругу напрямую

  wheel.dir = -1;
  manager.poll();
  assert.equal(manager.consumeSwitch(), -1);

  touch.sw = 1;
  manager.poll();
  assert.equal(manager.consumeSwitch(), 1);
});

test('менеджер: удержание E с клавиатуры и с сенсорной кнопки', () => {
  const { target, manager, touch } = makeManager();
  target.fire('keydown', { code: 'KeyE' });
  manager.poll();
  assert.equal(manager.isInteractHeld(), true);
  target.fire('keyup', { code: 'KeyE' });
  manager.poll();
  assert.equal(manager.isInteractHeld(), false);
  touch.held = true;
  manager.poll();
  assert.equal(manager.isInteractHeld(), true);
});

test('менеджер: «забрать» — R, X / □ (кнопка 2), удержание; подписи R / X / SQUARE', () => {
  const { target, manager, pads } = makeManager([pad()]);
  target.fire('keydown', { code: 'KeyR' });
  manager.poll();
  assert.equal(manager.consumeTake(), true);
  assert.equal(manager.consumeTake(), false);
  assert.equal(manager.isTakeHeld(), true);
  assert.equal(manager.getTakeLabel(), 'R');
  target.fire('keyup', { code: 'KeyR' });
  manager.poll();
  assert.equal(manager.isTakeHeld(), false);
  press(pads[0], 2);
  manager.poll();
  manager.poll(); // зажата — второе нажатие не появляется
  assert.equal(manager.consumeTake(), true);
  assert.equal(manager.consumeTake(), false);
  assert.equal(manager.isTakeHeld(), true);
  assert.equal(manager.getTakeLabel(), 'X');
  manager.gamepadKind = 'playstation';
  assert.equal(manager.getTakeLabel(), 'SQUARE');
});

test('менеджер: Q — сброс (по нажатию), подписи Q / B / ○', () => {
  const { target, manager, pads } = makeManager([pad()]);
  target.fire('keydown', { code: 'KeyQ' });
  manager.poll();
  assert.equal(manager.consumeDrop(), true);
  assert.equal(manager.consumeDrop(), false);
  assert.equal(manager.getDropLabel(), 'Q');
  press(pads[0], 1);
  manager.poll();
  manager.poll();
  assert.equal(manager.consumeDrop(), true);
  assert.equal(manager.getDropLabel(), 'B');
});

test('?pad=: принудительные подписи геймпада не сбиваются клавиатурой', () => {
  const { target, manager } = makeManager([]);
  assert.equal(manager.getLabels().interact, 'E');
  manager.forcedPadKind = 'xbox';
  target.fire('keydown', { code: 'KeyE' });
  manager.poll();
  assert.equal(manager.lastDevice, 'keyboard');
  assert.deepEqual(manager.getLabels(), { interact: 'A', drop: 'B', take: 'X', undo: 'LB', redo: 'RB' });
  manager.forcedPadKind = 'playstation';
  assert.deepEqual(manager.getLabels(), { interact: 'CROSS', drop: 'CIRCLE', take: 'SQUARE', undo: 'L1', redo: 'R1' });
  assert.equal(manager.getInteractLabel(), 'CROSS');
});

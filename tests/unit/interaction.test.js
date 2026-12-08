import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TileMap } from '../../client/src/game/world/tile-map.js';
import {
  INTERACT_RADIUS,
  directionToRect,
  distanceToRect,
  findTargets,
  hasLineOfSight,
} from '../../client/src/game/interaction/targets.js';
import { InteractionController, MESSAGE_SECONDS } from '../../client/src/game/interaction/interaction-controller.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { createDemoTargets } from '../../client/src/game/interaction/demo-targets.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';

const TS = 32;
const open = () => TileMap.fromRows(Array.from({ length: 8 }, () => '..........'));

const target = (id, x, y, over = {}) => ({
  id,
  sceneId: 's',
  rect: { x, y, w: 32, h: 32 },
  kind: 'action',
  holdSeconds: 0,
  available: true,
  unavailableReason: '',
  ...over,
});

const find = (targets, px = 160, py = 160, map = open()) =>
  findTargets({ px, py, sceneId: 's', map, tileSize: TS, targets }).map((t) => t.id);

test('радиус взаимодействия — один тайл (32 px)', () => {
  assert.equal(INTERACT_RADIUS, 32);
  assert.deepEqual(find([target('near', 160, 160 + 20)]), ['near']); // 20 px
  assert.deepEqual(find([target('edge', 160 + 32, 128)], 160, 144), ['edge']); // ровно 32 px
  assert.deepEqual(find([target('far', 160 + 40, 160)]), []); // 40 px
});

test('расстояние считается до ближайшей точки прямоугольника', () => {
  const rect = { x: 100, y: 100, w: 96, h: 32 };
  assert.equal(distanceToRect(150, 90, rect), 10);
  assert.equal(distanceToRect(150, 120, rect), 0);
  assert.equal(distanceToRect(90, 90, rect), Math.hypot(10, 10));
});

test('цели отсортированы по расстоянию; цели из других сцен игнорируются', () => {
  const targets = [target('b', 160, 190), target('a', 160, 175), target('other', 160, 175, { sceneId: 'x' })];
  assert.deepEqual(find(targets), ['a', 'b']);
});

test('равное расстояние: сверху, справа, снизу, слева', () => {
  const p = 160;
  const targets = [
    target('left', p - 32 - 16, p - 16),
    target('down', p - 16, p + 16),
    target('right', p + 16, p - 16),
    target('up', p - 16, p - 48),
  ];
  assert.deepEqual(find(targets, p, p).slice(0, 4), ['up', 'right', 'down', 'left']);
});

test('равное расстояние: действие раньше подбора предмета', () => {
  const targets = [target('pickup', 160 + 16, 144, { kind: 'pickup' }), target('action', 160 - 48, 144)];
  assert.deepEqual(find(targets, 160, 160), ['action', 'pickup']);
});

test('направление цели относительно игрока', () => {
  const rect = { x: 100, y: 100, w: 32, h: 32 };
  assert.equal(directionToRect(116, 200, rect), 'up');
  assert.equal(directionToRect(116, 20, rect), 'down');
  assert.equal(directionToRect(300, 116, rect), 'left');
  assert.equal(directionToRect(10, 116, rect), 'right');
});

test('стена между игроком и целью блокирует выбор; клетки самой цели не мешают', () => {
  const map = open();
  map.block(5, 5); // стена на пути
  assert.equal(hasLineOfSight(map, TS, 5.5 * TS, 4.2 * TS, { x: 5 * TS, y: 6 * TS, w: 32, h: 32 }), false);
  assert.equal(hasLineOfSight(map, TS, 4.5 * TS, 4.2 * TS, { x: 4 * TS, y: 5 * TS, w: 32, h: 32 }), true);
  // Цель — само оборудование: его собственные клетки солидны, но видимость есть.
  const withProp = open();
  withProp.block(5, 5);
  assert.equal(hasLineOfSight(withProp, TS, 5.5 * TS, 6.3 * TS, { x: 5 * TS, y: 5 * TS, w: 32, h: 32 }), true);
});

test('недоступные цели не выбираются, пока есть доступные; иначе выбирается ближайшая недоступная', () => {
  const near = target('near-locked', 160, 175, { available: false, unavailableReason: 'нет' });
  const far = target('far-ok', 160, 190);
  assert.deepEqual(find([near, far]), ['far-ok']);
  assert.deepEqual(find([near, target('farther-locked', 160, 190, { available: false })]), ['near-locked']);
});

// ---------- контроллер ----------

function makeScene(targets) {
  const scene = { id: 's', map: open() };
  const player = { x: 160, y: 168, sceneId: 's', isMoving: false, footprintHeight: 16 }; // центр ног (160,160)
  const controller = new InteractionController();
  const run = (intent = {}, overrides = {}) =>
    controller.update({
      dt: 0.05,
      player: { ...player, ...overrides },
      scene,
      tileSize: TS,
      targets,
      intent: { pressed: false, held: false, switchDir: 0, ...intent },
    });
  return { controller, player, run };
}

test('выбирается ближайшая цель; рамка и подсказка только у доступной', () => {
  const { controller, run } = makeScene([target('a', 160, 175), target('b', 160, 190)]);
  run();
  assert.equal(controller.selected.id, 'a');
  assert.equal(controller.hintTarget.id, 'a');
  const locked = makeScene([target('x', 160, 175, { available: false })]);
  locked.run();
  assert.equal(locked.controller.selected.id, 'x');
  assert.equal(locked.controller.hintTarget, null);
});

test('нажатие E вызывает мгновенное действие один раз', () => {
  const { run } = makeScene([target('a', 160, 175)]);
  run();
  assert.deepEqual(run({ pressed: true, held: true }), [{ type: 'interact', targetId: 'a' }]);
  assert.deepEqual(run({ held: true }), []);
});

test('переключение циклическое; при одной цели ничего не меняет', () => {
  const { controller, run } = makeScene([target('a', 160, 170), target('b', 160, 180), target('c', 160, 190)]);
  run();
  run({ switchDir: 1 });
  assert.equal(controller.selected.id, 'b');
  run({ switchDir: 1 });
  run({ switchDir: 1 });
  assert.equal(controller.selected.id, 'a'); // по кругу
  run({ switchDir: -1 });
  assert.equal(controller.selected.id, 'c');
  run(); // без движения выбор не сбрасывается
  assert.equal(controller.selected.id, 'c');

  const single = makeScene([target('only', 160, 170)]);
  single.run();
  single.run({ switchDir: 1 });
  assert.equal(single.controller.selected.id, 'only');
});

test('при движении выбирается ближайшая цель заново', () => {
  const { controller, run } = makeScene([target('a', 160, 170), target('b', 160, 180)]);
  run();
  run({ switchDir: 1 });
  assert.equal(controller.selected.id, 'b');
  run({}, { isMoving: true });
  assert.equal(controller.selected.id, 'a');
});

test('одновременные переключение и E игнорируются; E работает на ходу', () => {
  const { controller, run } = makeScene([target('a', 160, 170), target('b', 160, 180)]);
  run();
  assert.deepEqual(run({ switchDir: 1, pressed: true, held: true }), []);
  assert.equal(controller.selected.id, 'b');
  // На ходу выбирается ближайшая цель, и нажатие E срабатывает (пользователь 2026-12-08).
  assert.deepEqual(run({ pressed: true, held: true }, { isMoving: true }), [{ type: 'interact', targetId: 'a' }]);
});

test('недоступная цель: причина показывается только после нажатия и исчезает по времени', () => {
  const { controller, run } = makeScene([target('x', 160, 175, { available: false, unavailableReason: 'Занято' })]);
  run();
  assert.equal(controller.message, null);
  const events = run({ pressed: true, held: true });
  assert.deepEqual(events, []);
  assert.equal(controller.message.text, 'Занято');
  for (let i = 0; i < MESSAGE_SECONDS / 0.05 + 2; i += 1) run();
  assert.equal(controller.message, null);
});

test('удержание: прогресс растёт, по завершении событие, повтор только после отпускания', () => {
  const { controller, run } = makeScene([target('a', 160, 175, { holdSeconds: 1 })]);
  run();
  assert.deepEqual(run({ pressed: true, held: true }), []);
  assert.equal(controller.isHolding, true);
  let events = [];
  for (let i = 0; i < 25 && events.length === 0; i += 1) events = run({ held: true });
  assert.deepEqual(events, [{ type: 'interact', targetId: 'a' }]);
  assert.equal(controller.isHolding, false);
  assert.deepEqual(run({ pressed: true, held: true }), []); // кнопка не отпускалась
  run();
  assert.deepEqual(run({ pressed: true, held: true }), []); // начало нового удержания
  assert.equal(controller.isHolding, true);
});

test('отпускание кнопки отменяет удержание и сбрасывает прогресс', () => {
  const { controller, run } = makeScene([target('a', 160, 175, { holdSeconds: 2 })]);
  run();
  run({ pressed: true, held: true });
  run({ held: true });
  run({ held: true });
  assert.ok(controller.hold.progress > 0);
  assert.deepEqual(run({ held: false }), [{ type: 'cancel', targetId: 'a' }]);
  assert.equal(controller.hold, null);
  run({ pressed: true, held: true });
  assert.equal(controller.hold.progress, 0);
});

test('цель стала недоступной во время удержания: действие отменяется', () => {
  const t = target('a', 160, 175, { holdSeconds: 2 });
  const { controller, run } = makeScene([t]);
  run();
  run({ pressed: true, held: true });
  t.available = false;
  assert.deepEqual(run({ held: true }), [{ type: 'cancel', targetId: 'a' }]);
  assert.equal(controller.hold, null);
});

test('смена сцены сбрасывает выбор и прерывает удержание', () => {
  const t = target('a', 160, 175, { holdSeconds: 2 });
  const { controller } = makeScene([t]);
  const scene = { id: 's', map: open() };
  const player = { x: 160, y: 168, sceneId: 's', isMoving: false, footprintHeight: 16 };
  const base = { dt: 0.05, player, tileSize: TS, targets: [t] };
  controller.update({ ...base, scene, intent: { pressed: false, held: false, switchDir: 0 } });
  controller.update({ ...base, scene, intent: { pressed: true, held: true, switchDir: 0 } });
  const events = controller.update({
    ...base,
    scene: { id: 'other', map: open() },
    intent: { pressed: false, held: true, switchDir: 0 },
  });
  assert.deepEqual(events, [{ type: 'cancel', targetId: 'a' }]);
  assert.equal(controller.selected, null);
});

// ---------- интеграция с игрой ----------

test('игра: компьютер выбирается рядом, E открывает его; персонаж стоит, пока он открыт', () => {
  const game = new Game();
  // Рядом со столом в кабинете (стол: клетки 4–5, ряд 3).
  game.player.placeAtTile(SCENE_ID.OFFICE, 4, 4);
  const idle = moveIntent({ x: 0, y: 0 });
  const desk = game.scenes.get(SCENE_ID.OFFICE).objects.find((o) => o.type === 'computer-desk');
  game.update(0.05, idle);
  assert.equal(game.interaction.selected?.id, desk.id);
  const events = game.update(0.05, { ...idle, interactPressed: true, interactHeld: true });
  assert.deepEqual(events, [{ type: 'interact', targetId: desk.id, computer: true }]);
  assert.equal(game.computerOpen, true);
  const before = { x: game.player.x, y: game.player.y };
  game.update(0.5, moveIntent({ x: 1, y: 0 }));
  assert.deepEqual({ x: game.player.x, y: game.player.y }, before);
  game.closeComputer();
  game.update(0.5, moveIntent({ x: 1, y: 0 }));
  assert.ok(game.player.x > before.x);
});

test('игра: действие с удержанием держит игрока на месте, пока кнопка зажата', () => {
  const game = new Game();
  // Касса с этапа 8 — настоящая цель; удержание проверяется на отдельной цели.
  game.targets = [{ id: 'demo-hold', sceneId: SCENE_ID.HALL, rect: { x: 8 * 32, y: 7 * 32, w: 32, h: 32 }, kind: 'action', holdSeconds: 2, available: true, unavailableReason: '' }];
  game.player.placeAtTile(SCENE_ID.HALL, 8, 8);
  const idle = moveIntent({ x: 0, y: 0 });
  game.update(0.05, idle);
  game.update(0.05, { ...idle, interactPressed: true, interactHeld: true });
  assert.equal(game.interaction.isHolding, true);
  const before = { x: game.player.x, y: game.player.y };
  game.update(0.05, { move: { x: -1, y: 0 }, interactPressed: false, interactHeld: true, switchDir: 0 });
  assert.deepEqual({ x: game.player.x, y: game.player.y }, before);
});

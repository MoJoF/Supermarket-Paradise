import test from 'node:test';
import assert from 'node:assert/strict';

import { Game, moveIntent } from '../../client/src/game/game.js';
import { CLEAN_SECONDS, MOP_HOME, addDirt, dirtOf } from '../../client/src/game/cleaning/dirt.js';
import { createBox, takeItem } from '../../client/src/game/items/floor-items.js';
import { TILE } from '../../client/src/game/world/tile-map.js';
import { tileOf } from '../../client/src/game/npc/walker.js';
import { memberStatus } from '../../client/src/ui/staff-panel.js';

const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true, interactHeld: true };
const hold = { ...idle, interactHeld: true };

function step(game, seconds, intent = idle) {
  for (let t = 0; t < seconds; t += 0.05) game.update(0.05, intent);
}

function stepUntil(game, seconds, done, intent = idle) {
  for (let t = 0; t < seconds; t += 0.05) {
    game.update(0.05, intent);
    if (done()) return true;
  }
  return false;
}

/** Открытый магазин без случайных покупателей, воров и пятен. */
function openGame() {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.startWorkDay();
  game.customers.plan.schedule = [];
  return game;
}

const office = (game) => game.scenes.get('office');
const mopOnFloor = (game, scene) => (scene.items ?? []).find((it) => it.kind === 'mop');

/** Швабра — в руки игроку. */
function giveMop(game) {
  game.carrying = takeItem(office(game), mopOnFloor(game, office(game)).id);
}

/** Игрок стоит на клетку ниже пятна. */
function standBelow(game, spot) {
  game.player.placeAtTile('hall', spot.col, spot.row + 1);
  game.update(0.05, idle);
}

test('пятна: покупатель оставляет пятно на полу зала (доля 1); с долей 0 пятен нет', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 1 });
  game.startWorkDay();
  game.customers.plan.schedule = [];
  const c = game.customers.spawn(game, game.hall);
  assert.ok(c.dirtIn !== null);
  assert.ok(stepUntil(game, 60, () => dirtOf(game.hall).length > 0), 'пятно появилось');
  const [spot] = dirtOf(game.hall);
  assert.equal(game.hall.map.kindAt(spot.col, spot.row), TILE.FLOOR);
  assert.equal(c.dirtIn, null); // один покупатель — одно пятно

  const clean = openGame();
  const d = clean.customers.spawn(clean, clean.hall);
  assert.equal(d.dirtIn, null);
});

test('пятно — только на полу помещения, одно на клетку', () => {
  const game = openGame();
  assert.ok(addDirt(game.hall, game.objectIds, 8, 7));
  assert.equal(addDirt(game.hall, game.objectIds, 8, 7), null);
  assert.equal(addDirt(game.hall, game.objectIds, 21, 7), null); // тротуар
  assert.equal(dirtOf(game.hall).length, 1);
});

test('швабра: одна, лежит в кабинете; берётся E, руки заняты', () => {
  const game = new Game();
  const mop = mopOnFloor(game, office(game));
  assert.ok(mop);
  assert.deepEqual(tileOf(mop), { col: MOP_HOME.col, row: MOP_HOME.row });
  game.player.placeAtTile('office', MOP_HOME.col, MOP_HOME.row);
  game.update(0.05, idle);
  game.update(0.05, { ...idle, interactPressed: true });
  assert.equal(game.carrying?.kind, 'mop');
  assert.equal(mopOnFloor(game, office(game)), undefined);
});

test('без швабры пятно не убрать: «Нужна швабра»', () => {
  const game = openGame();
  const spot = addDirt(game.hall, game.objectIds, 8, 7);
  standBelow(game, spot);
  game.update(0.05, press);
  assert.equal(game.interaction.message?.text, 'Нужна швабра');
  step(game, CLEAN_SECONDS + 0.5, hold);
  assert.equal(dirtOf(game.hall).length, 1);
});

test('со шваброй: удерживать E 3 с — пятно убрано; отпустил раньше — прогресс сброшен', () => {
  const game = openGame();
  giveMop(game);
  const spot = addDirt(game.hall, game.objectIds, 8, 7);
  standBelow(game, spot);
  // 2 с и отпустил: пятно на месте, прогресс сброшен.
  game.update(0.05, press);
  step(game, 2, hold);
  game.update(0.05, idle);
  assert.equal(dirtOf(game.hall).length, 1);
  assert.equal(game.interaction.isHolding, false);
  // Снова: ещё 2 с не хватает, нужно все 3.
  game.update(0.05, press);
  step(game, 2, hold);
  assert.equal(dirtOf(game.hall).length, 1);
  step(game, 1.1, hold);
  assert.equal(dirtOf(game.hall).length, 0);
  assert.equal(game.carrying?.kind, 'mop'); // швабра остаётся в руках
});

test('с коробкой в руках пятно — не цель', () => {
  const game = openGame();
  game.carrying = createBox(game.objectIds);
  const spot = addDirt(game.hall, game.objectIds, 8, 7);
  standBelow(game, spot);
  assert.equal(game.interaction.candidates.some((t) => t.id.startsWith('dirt:')), false);
});

test('конец дня: швабра возвращается в кабинет (из рук и с пола), пятна остаются', () => {
  const game = openGame();
  giveMop(game);
  addDirt(game.hall, game.objectIds, 8, 7);
  game.day.minutes = 22 * 60;
  assert.equal(game.endWorkDay().ok, true);
  assert.equal(game.carrying, null);
  assert.deepEqual(tileOf(mopOnFloor(game, office(game))), { col: MOP_HOME.col, row: MOP_HOME.row });
  assert.equal(dirtOf(game.hall).length, 1);

  // Брошенная в зале швабра тоже возвращается.
  const next = openGame();
  giveMop(next);
  next.player.placeAtTile('hall', 8, 8);
  next.update(0.05, { ...idle, dropPressed: true });
  assert.ok(mopOnFloor(next, next.hall));
  next.day.minutes = 22 * 60;
  assert.equal(next.endWorkDay().ok, true);
  assert.equal(mopOnFloor(next, next.hall), undefined);
  assert.ok(mopOnFloor(next, office(next)));
});

test('уборщик: идёт к пятну, убирает, +1% эффективности, потом ждёт в кабинете', () => {
  const game = openGame();
  const cleaner = game.staff.hire(game, 'cleaner').member;
  assert.equal(memberStatus(cleaner), 'ждёт в кабинете');
  addDirt(game.hall, game.objectIds, 8, 7);
  game.update(0.05, idle);
  assert.equal(cleaner.task?.type, 'clean');
  assert.ok(stepUntil(game, 60, () => dirtOf(game.hall).length === 0), 'пятно убрано');
  assert.equal(cleaner.efficiency, 101);
  assert.ok(stepUntil(game, 60, () => cleaner.sceneId === 'office' && !cleaner.isMoving));
});

test('уборщики: два уборщика — два разных пятна; пятно, которое моет уборщик, игроку недоступно', () => {
  const game = openGame();
  const a = game.staff.hire(game, 'cleaner').member;
  game.staff.slots.cleaner = 2;
  const b = game.staff.hire(game, 'cleaner').member;
  const s1 = addDirt(game.hall, game.objectIds, 8, 7);
  addDirt(game.hall, game.objectIds, 12, 9);
  game.update(0.05, idle);
  assert.notEqual(a.task.dirtId, b.task.dirtId);

  const first = [a, b].find((m) => m.task.dirtId === s1.id);
  assert.ok(stepUntil(game, 60, () => first.task?.timer > 0), 'уборщик моет');
  giveMop(game);
  standBelow(game, s1);
  game.update(0.05, press);
  assert.equal(game.interaction.isHolding, false);
  assert.equal(game.interaction.message?.text, 'Убирает уборщик');
});

test('уборщик не берёт пятно, которое убирает игрок, и бросает его, если игрок начал раньше', () => {
  const game = openGame();
  giveMop(game);
  const spot = addDirt(game.hall, game.objectIds, 8, 7);
  standBelow(game, spot);
  game.update(0.05, press);
  assert.equal(game.interaction.isHolding, true);
  const cleaner = game.staff.hire(game, 'cleaner').member;
  game.update(0.05, hold);
  assert.equal(cleaner.task, null); // единственное пятно убирает игрок
  step(game, CLEAN_SECONDS, hold);
  assert.equal(dirtOf(game.hall).length, 0);
  assert.equal(cleaner.efficiency, 100);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { Game, moveIntent } from '../../client/src/game/game.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import {
  GUARD_PATROL_ROUTE,
  GUARD_RADIUS_TILES,
  STEAL_MAX,
  STEAL_MIN,
  entranceCenter,
  inGuardRadius,
  isDetainable,
} from '../../client/src/game/security/theft.js';
import { tileOf } from '../../client/src/game/npc/walker.js';
import { TILE } from '../../client/src/game/world/tile-map.js';

const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true };

function step(game, seconds, intent = idle) {
  for (let t = 0; t < seconds; t += 0.05) game.update(0.05, intent);
}

/** Игра без случайных воров: воры появляются только в тесте. rng 0.3 → вор хочет украсть 5 шт. */
function openGame() {
  const game = new Game({ rng: () => 0.3, thiefChance: 0 });
  game.startWorkDay();
  game.customers.plan.schedule = [];
  return game;
}

function stockedShelf(game, count = 5) {
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', count);
  return shelf;
}

/** Все тексты уведомлений игры (на экране они гаснут). */
function recordNotes(game) {
  const texts = [];
  const push = game.notifications.push.bind(game.notifications);
  game.notifications.push = (text, type) => {
    texts.push(text);
    push(text, type);
  };
  return texts;
}

const goodsOnFloor = (game) => (game.hall.items ?? []).filter((it) => it.kind === 'goods');

/** Вести игру, пока условие не выполнится (не дольше seconds). */
function stepUntil(game, seconds, done, intent = idle) {
  for (let t = 0; t < seconds; t += 0.05) {
    game.update(0.05, intent);
    if (done()) return true;
  }
  return false;
}

test('вор: появляется вместе с покупателем по расписанию (доля воров), хочет украсть 1–15', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 1 });
  game.startWorkDay();
  game.customers.plan.schedule = [game.day.minutes];
  step(game, 0.1);
  assert.equal(game.customers.customers.length, 2);
  const [customer, thief] = game.customers.customers;
  assert.equal(customer.thief, false);
  assert.equal(thief.thief, true);
  assert.ok(thief.quota >= STEAL_MIN && thief.quota <= STEAL_MAX);
  assert.equal(game.customers.plan.spawned, 1); // в план засчитывается только покупатель
});

test('вор крадёт с полки, ворота срабатывают «Кража!», за картой украденное пропадает', () => {
  const game = openGame();
  const notes = recordNotes(game);
  const shelf = stockedShelf(game, 8);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  assert.equal(thief.quota, 5);
  assert.ok(stepUntil(game, 60, () => thief.state === 'fleeing'));
  assert.equal(thief.stolen.length, 5);
  assert.equal(shelf.slots[0].count, 3);
  assert.ok(stepUntil(game, 60, () => thief.state === 'escaping'));
  assert.ok(game.alarmSeconds > 0);
  assert.ok(notes.includes('Кража!'));
  assert.ok(stepUntil(game, 60, () => game.customers.customers.length === 0));
  assert.ok(notes.includes('Вор ушёл с товаром: 5 шт.'));
});

test('вор: на одном стеллаже кончилось — идёт к другому; больше нечего — убегает с тем, что есть', () => {
  const game = openGame();
  const [first, second] = game.hall.objects.filter((o) => o.slots);
  addToSlot(first, 0, 'bread', 2);
  addToSlot(second, 0, 'rice', 2);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 10;
  assert.ok(stepUntil(game, 90, () => thief.state === 'fleeing'));
  assert.deepEqual(thief.stolen.map((u) => u.productId).sort(), ['bread', 'bread', 'rice', 'rice']);
});

test('до первой кражи вора задержать нельзя: он не цель и detain не срабатывает', () => {
  const game = openGame();
  stockedShelf(game);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  assert.equal(isDetainable(thief), false);
  assert.equal(game.customers.detain(game, game.hall, thief), false);
  assert.equal(goodsOnFloor(game).length, 0);
});

test('игрок подошёл во время кражи — вор бросает кражу и убегает', () => {
  const game = openGame();
  stockedShelf(game, 16);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 15;
  assert.ok(stepUntil(game, 60, () => thief.stolen.length >= 2));
  game.player.placeAtTile('hall', tileOf(thief).col, tileOf(thief).row + 1);
  step(game, 0.1);
  assert.equal(thief.state, 'fleeing');
  assert.ok(thief.stolen.length < 15);
});

test('игрок: E рядом с вором — задержание; товар на полу, за каждый предмет — закупочная цена', () => {
  const game = openGame();
  const notes = recordNotes(game);
  stockedShelf(game, 8);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 3;
  assert.ok(stepUntil(game, 60, () => thief.state === 'fleeing'));
  // Догнал: стоит рядом с вором, E.
  game.player.placeAtTile('hall', tileOf(thief).col, tileOf(thief).row);
  thief.prevX = thief.x;
  game.update(0.05, press);
  assert.equal(thief.stolen.length, 0);
  assert.equal(isDetainable(thief), false);
  assert.equal(goodsOnFloor(game).length, 3);
  assert.ok(notes.includes('Вор задержан: бросил 3 шт.'));

  // Подобрать каждый предмет отдельно: стоять на нём и нажать E.
  const before = game.balanceCents;
  for (const goods of goodsOnFloor(game)) {
    game.player.x = goods.x;
    game.player.y = goods.y;
    game.update(0.05, idle);
    game.update(0.05, press);
  }
  assert.equal(goodsOnFloor(game).length, 0);
  assert.equal(game.balanceCents - before, 3 * game.market.purchasePrice('bread'));
  assert.equal(game.ledger.today.get('returns'), 3 * game.market.purchasePrice('bread'));
  assert.equal(game.carrying, null); // руки не заняты
});

test('неподобранный брошенный товар исчезает в конце дня', () => {
  const game = openGame();
  stockedShelf(game, 8);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 2;
  assert.ok(stepUntil(game, 60, () => thief.state === 'fleeing'));
  game.customers.detain(game, game.hall, thief);
  assert.equal(goodsOnFloor(game).length, 2);
  assert.ok(stepUntil(game, 120, () => game.customers.customers.length === 0));
  game.day.minutes = 22 * 60;
  assert.equal(game.endWorkDay().ok, true);
  assert.equal(goodsOnFloor(game).length, 0);
});

const atPatrolPoint = (guard, i) => {
  const t = tileOf(guard);
  return guard.sceneId === 'hall' && t.col === GUARD_PATROL_ROUTE[i].col && t.row === GUARD_PATROL_ROUTE[i].row;
};

test('охранник без задачи патрулирует снаружи: ходит между точками маршрута на тротуаре', () => {
  const game = openGame();
  const guard = game.staff.hire(game, 'guard').member;
  assert.ok(stepUntil(game, 40, () => atPatrolPoint(guard, 0)), 'дошёл до первой точки');
  assert.equal(game.hall.map.kindAt(tileOf(guard).col, tileOf(guard).row), TILE.SIDEWALK); // снаружи
  assert.ok(stepUntil(game, 20, () => atPatrolPoint(guard, 1)), 'дошёл до второй точки');
  assert.ok(stepUntil(game, 20, () => atPatrolPoint(guard, 0)), 'вернулся к первой');
  assert.equal(guard.task, null);
});

test('охранник: патрулирует, догоняет вора, задерживает и подбирает товар', () => {
  const game = openGame();
  stockedShelf(game, 8);
  const guard = game.staff.hire(game, 'guard').member;
  assert.ok(stepUntil(game, 40, () => atPatrolPoint(guard, 0)));
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  const before = game.balanceCents;
  assert.ok(stepUntil(game, 60, () => thief.stolen.length === 0 && thief.quota === 0), 'вор задержан');
  assert.equal(guard.efficiency, 101);
  assert.ok(stepUntil(game, 60, () => goodsOnFloor(game).length === 0), 'товар подобран');
  assert.equal(game.balanceCents - before, 5 * game.market.purchasePrice('bread'));
  assert.ok(stepUntil(game, 40, () => atPatrolPoint(guard, 0) || atPatrolPoint(guard, 1)), 'вернулся в патруль');
});

test('охранник: один вор — один охранник; второй берёт другого вора', () => {
  const game = openGame();
  stockedShelf(game, 16);
  const a = game.staff.hire(game, 'guard').member;
  game.staff.slots.guard = 2;
  const b = game.staff.hire(game, 'guard').member;
  const t1 = game.customers.spawn(game, game.hall, { thief: true });
  const t2 = game.customers.spawn(game, game.hall, { thief: true });
  t1.stolen = [{ productId: 'bread', unitCostCents: 100 }];
  t2.stolen = [{ productId: 'bread', unitCostCents: 100 }];
  step(game, 0.1);
  assert.equal(a.task?.type, 'chase');
  assert.equal(b.task?.type, 'chase');
  assert.notEqual(a.task.thiefId, b.task.thiefId);
});

test('радиус охраны — 20 м от входа', () => {
  const game = new Game({ thiefChance: 0 });
  const center = entranceCenter(game.hall);
  assert.equal(inGuardRadius(game.hall, { col: Math.round(center.col), row: Math.round(center.row) }), true);
  assert.equal(inGuardRadius(game.hall, { col: center.col - GUARD_RADIUS_TILES - 1, row: center.row }), false);
});

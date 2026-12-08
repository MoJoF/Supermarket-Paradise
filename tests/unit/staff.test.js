import test from 'node:test';
import assert from 'node:assert/strict';

import { Game, moveIntent } from '../../client/src/game/game.js';
import { StaffSystem, nextDoor, staffPassable } from '../../client/src/game/staff/staff.js';
import { ROLES, hireCostCents, raisedSalaryCents, taskSeconds, taskSpeed } from '../../client/src/game/staff/roles.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { placeOrder } from '../../client/src/game/economy/orders.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { removeFromSlot, takeFromSlot } from '../../client/src/game/items/stock.js';
import { tileOf } from '../../client/src/game/npc/walker.js';

const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true };

function step(game, seconds, intent = idle) {
  for (let t = 0; t < seconds; t += 0.05) game.update(0.05, intent);
}

function openGame() {
  const game = new Game({ rng: () => 0.3 });
  game.startWorkDay();
  game.customers.plan.schedule = []; // покупатели по расписанию не нужны
  return game;
}

const warehouse = (game) => game.scenes.get('warehouse');
const racks = (game) => warehouse(game).objects.filter((o) => o.cells);

// ---------- найм, зарплаты, эффективность ----------

test('найм: три дневные зарплаты, слот один на должность, сотрудник появляется в кабинете', () => {
  const game = new Game();
  const balance = game.balanceCents;
  assert.equal(hireCostCents('cashier'), 300_00);
  assert.equal(hireCostCents('technician'), 225_00);
  const result = game.staff.hire(game, 'cashier');
  assert.ok(result.ok);
  assert.equal(game.balanceCents, balance - 300_00);
  assert.equal(result.member.sceneId, 'office');
  assert.equal(result.member.efficiency, 100);
  assert.equal(result.member.salaryCents, 100_00);
  assert.deepEqual(game.staff.hire(game, 'cashier'), { ok: false, reason: 'Нет свободного слота' });
  game.balanceCents = 100_00;
  assert.deepEqual(game.staff.hire(game, 'loader'), { ok: false, reason: 'Недостаточно средств' });
});

test('зарплаты: со следующего дня, до открытия; не хватило — уволены нанятые позже', () => {
  const game = new Game();
  game.staff.hire(game, 'cashier');
  game.staff.hire(game, 'technician');
  game.startWorkDay();
  game.day.minutes = 22 * 60;
  game.balanceCents = 1000_00;
  assert.ok(game.endWorkDay().ok);
  const afterRent = game.balanceCents;
  step(game, 6); // итоги 5 с, затем новый день
  assert.equal(game.day.day, 2);
  assert.equal(game.balanceCents, afterRent - 175_00);
  assert.equal(game.ledger.today.get('salaries'), -175_00);

  // Денег хватает только на первого — второй (нанят позже) уволен.
  game.startWorkDay();
  game.day.minutes = 22 * 60;
  game.balanceCents = 100_00 + 150_00; // аренда $100 + $150
  assert.ok(game.endWorkDay().ok);
  step(game, 6);
  assert.deepEqual(game.staff.members.map((m) => m.role), ['cashier']);
  assert.equal(game.balanceCents, 50_00);
  assert.equal(game.notifications.visible[0]?.text ?? game.notifications.queue[0]?.text, 'Не хватило $25 на зарплаты. Уволено: 1');
});

test('зарплаты: при одном дне найма остаётся сотрудник с большей эффективностью', () => {
  const game = new Game();
  const a = game.staff.hire(game, 'loader').member;
  const b = game.staff.hire(game, 'seller').member;
  b.efficiency = 150;
  game.balanceCents = 100_00;
  const result = game.staff.paySalaries(game);
  assert.equal(result.fired, 1);
  assert.deepEqual(game.staff.members.map((m) => m.id), [b.id]);
  assert.equal(a.carrying, null);
});

test('повышение зарплаты: один раз, 200% оклада, +30% скорости; скорость не больше 200%', () => {
  const staff = new StaffSystem();
  const game = new Game();
  const m = staff.hire(game, 'technician').member;
  assert.equal(raisedSalaryCents(m), 150_00);
  assert.ok(staff.raiseSalary(m.id).ok);
  assert.equal(m.salaryCents, 150_00);
  assert.equal(StaffSystem.speedBonusPercent(m), 30);
  assert.deepEqual(staff.raiseSalary(m.id), { ok: false, reason: 'Зарплату уже повышали' });
  assert.equal(taskSpeed(m), 1.3);
  m.efficiency = 200;
  assert.equal(taskSpeed(m), 2);
  assert.equal(taskSeconds(m, 1), 0.5); // не меньше 50% обычного времени
});

test('смена должности: оклад и эффективность сохраняются; занятой слот — нельзя', () => {
  const game = new Game();
  const m = game.staff.hire(game, 'technician').member;
  game.staff.hire(game, 'loader');
  m.efficiency = 120;
  assert.deepEqual(game.staff.changeRole(m.id, 'loader'), { ok: false, reason: 'Нет свободного слота' });
  assert.ok(game.staff.changeRole(m.id, 'seller').ok);
  game.startWorkDay();
  game.customers.plan.schedule = [];
  step(game, 0.1);
  assert.equal(m.role, 'seller');
  assert.equal(m.salaryCents, ROLES.technician.salaryCents);
  assert.equal(m.efficiency, 120);
});

test('увольнение: сотрудник удаляется, коробка из рук остаётся на полу', () => {
  const game = new Game();
  const m = game.staff.hire(game, 'loader').member;
  m.carrying = createBox(game.objectIds, { productId: 'bread', count: 32, unitCostCents: 100 });
  assert.ok(game.staff.fire(game, m.id).ok);
  assert.equal(game.staff.members.length, 0);
  assert.equal(game.scenes.get('office').items.filter((it) => it.kind === 'box').length, 1); // швабра тоже лежит в кабинете
});

// ---------- переходы ----------

test('переходы: из зала на склад — через дверь кабинета; сотрудник ходит по тротуару', () => {
  const game = new Game();
  assert.equal(nextDoor(game.scenes, 'hall', 'warehouse').toScene, 'office');
  assert.equal(nextDoor(game.scenes, 'office', 'warehouse').toScene, 'warehouse');
  assert.equal(nextDoor(game.scenes, 'hall', 'hall'), null);
  const passable = staffPassable(game.hall);
  assert.equal(passable(21, 11), true); // тротуар
  assert.equal(passable(23, 11), false); // дорога
  assert.equal(passable(0, 7), true); // дверь
});

// ---------- работа ----------

test('без задачи сотрудник идёт в кабинет; во время итогов дня стоит', () => {
  const game = new Game();
  const m = game.staff.hire(game, 'technician').member;
  m.sceneId = 'hall';
  game.player.placeAtTile('hall', 8, 8);
  m.x = 8 * 32 + 16;
  m.y = 8 * 32 + 24;
  game.day.phase = 'summary';
  step(game, 2);
  assert.equal(m.sceneId, 'hall'); // итоги дня — стоит
  game.day.phase = 'closed';
  step(game, 30);
  assert.equal(m.sceneId, 'office');
  assert.deepEqual(tileOf(m), { col: 1, row: 8 });
});

test('кассир: садится за свободную кассу, обслуживает покупателя, +1% эффективности; игроку касса недоступна', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 5);
  const m = game.staff.hire(game, 'cashier').member;
  step(game, 25);
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  assert.equal(m.seatedAt, checkout.id);
  assert.deepEqual(tileOf(m), { col: 15, row: 3 });

  // Игрок не может встать за занятую кассу.
  game.player.placeAtTile('hall', 14, 5);
  game.update(0.05, idle);
  game.update(0.05, press);
  assert.equal(game.cashier, null);
  assert.equal(game.interaction.message?.text, 'Касса занята');

  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  const balance = game.balanceCents;
  step(game, 40);
  assert.equal(game.customers.plan.served, 1);
  assert.equal(game.balanceCents, balance + 100);
  assert.equal(m.efficiency, 101);
});

test('кассир: если игрок уже сидит за кассой, кассир ждёт в кабинете', () => {
  const game = openGame();
  game.player.placeAtTile('hall', 14, 5);
  game.update(0.05, idle);
  game.update(0.05, press);
  assert.ok(game.cashier);
  const m = game.staff.hire(game, 'cashier').member;
  step(game, 5);
  assert.equal(m.task, null);
  assert.equal(m.sceneId, 'office');
});

test('грузчик: несёт коробку с улицы на складской стеллаж, +1% за коробку', () => {
  const game = openGame();
  placeOrder(game, 'bread', 1);
  const m = game.staff.hire(game, 'loader').member;
  step(game, 60);
  assert.equal((game.hall.items ?? []).length, 0);
  const stored = racks(game).flatMap((r) => r.cells).filter(Boolean);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].productId, 'bread');
  assert.equal(m.efficiency, 101);
  assert.equal(m.carrying, null);
  assert.equal(m.sceneId, 'office'); // задач больше нет — в кабинет
});

test('грузчик работает и до открытия магазина', () => {
  const game = new Game();
  assert.equal(game.day.isOpen, false);
  placeOrder(game, 'bread', 1);
  game.staff.hire(game, 'loader');
  step(game, 60);
  assert.equal((game.hall.items ?? []).length, 0);
  assert.equal(racks(game).flatMap((r) => r.cells).filter(Boolean).length, 1);
});

test('грузчик: на складе нет места — коробку не берёт', () => {
  const game = openGame();
  for (const rack of racks(game)) rack.cells.fill(createBox(game.objectIds, { productId: 'rice', count: 32, unitCostCents: 100 }));
  placeOrder(game, 'bread', 1);
  const m = game.staff.hire(game, 'loader').member;
  step(game, 20);
  assert.equal(game.hall.items.length, 1);
  assert.equal(m.task, null);
});

test('продавец: пополняет слот тем же товаром со склада, пустую коробку выбрасывает (+$8)', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 16);
  removeFromSlot(shelf, 0, 16); // всё продано: слот пуст, ассортимент — хлеб
  assert.equal(shelf.slots[0].productId, null);
  assert.equal(shelf.slots[0].assignedProductId, 'bread');
  racks(game)[0].cells[0] = createBox(game.objectIds, { productId: 'bread', count: 10, unitCostCents: 100 });
  const m = game.staff.hire(game, 'seller').member;
  const balance = game.balanceCents;
  step(game, 90);
  assert.equal(shelf.slots[0].count, 10);
  assert.equal(shelf.slots[0].productId, 'bread');
  assert.equal(racks(game)[0].cells[0], null);
  assert.equal(m.efficiency, 101);
  assert.equal(m.carrying, null);
  assert.equal(game.balanceCents, balance + 8_00);
});

test('продавец: полку, с которой игрок сам забрал весь товар (R), пополняет тем же товаром (пользователь 2026-12-07)', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 2, 'bread', 16);
  const box = createBox(game.objectIds);
  assert.equal(takeFromSlot(shelf, 2, box, 16), 16); // игрок забрал всё в коробку
  assert.equal(shelf.slots[2].count, 0);
  assert.equal(shelf.slots[2].assignedProductId, 'bread'); // полка помнит хлеб
  racks(game)[0].cells[0] = box; // коробку с хлебом — на склад
  game.staff.hire(game, 'seller');
  step(game, 90);
  assert.equal(shelf.slots[2].count, 16);
  assert.equal(shelf.slots[2].productId, 'bread');
});

test('продавец берёт коробку только со склада: с улицы не берёт, её несёт грузчик (баг пользователя 2026-12-08)', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 4); // меньше половины — пора пополнять
  placeOrder(game, 'bread', 1); // коробка на улице
  const seller = game.staff.hire(game, 'seller').member;
  step(game, 30);
  assert.equal(seller.task, null); // на складе хлеба нет — ждёт
  assert.equal(seller.sceneId, 'office');
  assert.equal(shelf.slots[0].count, 4);
  game.staff.hire(game, 'loader'); // грузчик относит коробку на склад, продавец берёт её оттуда
  step(game, 120);
  assert.equal(shelf.slots[0].count, 16);
  assert.ok(game.hall.items.every((it) => it.kind !== 'box'));
});

test('продавец: остаток коробки возвращает на склад; слот без ассортимента не трогает', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 1, 'rice', 8); // половина — пора пополнять
  racks(game)[1].cells[4] = createBox(game.objectIds, { productId: 'rice', count: 32, unitCostCents: 150 });
  racks(game)[1].cells[5] = createBox(game.objectIds, { productId: 'sugar', count: 32, unitCostCents: 150 });
  game.staff.hire(game, 'seller');
  step(game, 120);
  assert.equal(shelf.slots[1].count, 16);
  const rice = racks(game).flatMap((r) => r.cells).filter((b) => b?.productId === 'rice');
  assert.equal(rice.length, 1);
  assert.equal(rice[0].count, 24);
  assert.ok(shelf.slots.every((s, i) => i === 1 || s.count === 0)); // сахар не выставлен
});

test('имя сотрудника: задаёт игрок, до 12 символов; пустое — над головой должность', async () => {
  const { staffLabel } = await import('../../client/src/game/staff/roles.js');
  const game = new Game();
  const m = game.staff.hire(game, 'loader').member;
  assert.equal(staffLabel(m), 'Грузчик');
  assert.ok(game.staff.rename(m.id, '  Вася   Пупкин  из склада ').ok);
  assert.equal(m.name, 'Вася Пупкин'); // обрезано до 12 символов, без пробела в конце
  game.staff.rename(m.id, 'Вася');
  assert.equal(staffLabel(m), 'Вася');
  game.staff.rename(m.id, '   ');
  assert.equal(staffLabel(m), 'Грузчик');
});

test('продавец пополняет слот, где не хватает хотя бы одного товара (пользователь 2026-12-08)', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 15); // не хватает одного
  racks(game)[0].cells[0] = createBox(game.objectIds, { productId: 'bread', count: 32, unitCostCents: 100 });
  game.staff.hire(game, 'seller');
  step(game, 90);
  assert.equal(shelf.slots[0].count, 16);
  const bread = racks(game).flatMap((r) => r.cells).filter((b) => b?.productId === 'bread');
  assert.equal(bread.length, 1);
  assert.equal(bread[0].count, 31); // остаток вернулся на склад
});

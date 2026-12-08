import test from 'node:test';
import assert from 'node:assert/strict';

import { findPath } from '../../client/src/game/customers/pathfinding.js';
import {
  MAX_CUSTOMERS_INSIDE,
  areaMultiplier,
  arrivalSchedule,
  dailyPlan,
  GROUP_GAP_MINUTES,
  groupMax,
  periodCounts,
  splitGroups,
  reputationMultiplier,
} from '../../client/src/game/customers/flow.js';
import {
  CUSTOMER_SKINS,
  createShoppingList,
  customerAreaM2,
  customerGroupMax,
  customerPassable,
  queueSpots,
  tileOf,
} from '../../client/src/game/customers/customers.js';
import { Notifications, NOTIFICATION_SECONDS } from '../../client/src/game/notifications.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { DAY_END_MINUTES } from '../../client/src/game/economy/day-cycle.js';

/** Детерминированный генератор случайных чисел (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true };

function step(game, seconds, intent = idle) {
  const events = [];
  for (let t = 0; t < seconds; t += 0.05) events.push(...game.update(0.05, intent));
  return events;
}

/** Покупатель с заданным списком на тротуаре. */
function spawnWith(game, list) {
  const c = game.customers.spawn(game, game.hall);
  c.list = [...list];
  c.pending = [...list];
  return c;
}

function stockedGame(seed = 1) {
  const game = new Game({ rng: seeded(seed) });
  game.startWorkDay();
  game.customers.plan.schedule = []; // приход по расписанию в этих тестах не нужен
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 5);
  addToSlot(shelf, 1, 'rice', 5);
  return { game, shelf };
}

// ---------- путь ----------

test('путь: обходит препятствие и не проходит сквозь стену', () => {
  const walls = new Set(['1,0', '1,1']);
  const passable = (c, r) => c >= 0 && r >= 0 && c < 3 && r < 3 && !walls.has(`${c},${r}`);
  const path = findPath(passable, { col: 0, row: 0 }, [{ col: 2, row: 0 }]);
  assert.deepEqual(path.at(-1), { col: 2, row: 0 });
  assert.ok(path.every((t) => passable(t.col, t.row)));
  assert.equal(path.length, 6); // вниз до ряда 2, вправо, вверх
  assert.deepEqual(findPath(passable, { col: 0, row: 0 }, [{ col: 0, row: 0 }]), []);
  const closed = (c, r) => passable(c, r) && !(c === 1 && r === 2);
  assert.equal(findPath(closed, { col: 0, row: 0 }, [{ col: 2, row: 0 }]), null);
});

// ---------- поток ----------

test('поток: множители репутации и площади по docs/04', () => {
  assert.equal(reputationMultiplier(0), 0.3);
  assert.equal(reputationMultiplier(19), 0.3);
  assert.equal(reputationMultiplier(20), 0.5);
  assert.equal(reputationMultiplier(59), 0.75);
  assert.equal(reputationMultiplier(79), 0.9);
  assert.equal(reputationMultiplier(100), 1);
  assert.equal(areaMultiplier(100), 1.05);
  assert.equal(areaMultiplier(400), 1.1);
});

test('поток: площадь зала без улицы и проёмов — 162 м² (1 клетка = 1 м)', () => {
  const game = new Game();
  assert.equal(customerAreaM2(game.hall), 162);
});

test('поток: план — округление вниз от базы 30–50 с отклонением и множителями (×2 чаще, ×2 больше — пользователь 2026-12-08)', () => {
  // rng 0 → база 30, отклонение −10% → 27; × 1 × 1.05 × 4 × S(100)=1.05 → 119.07 → 119.
  assert.equal(dailyPlan({ rng: () => 0, reputation: 100, categoriesOnShelves: 1, areaM2: 100 }), 119);
  // Нет товара на полках — без бонуса; репутация 10 → ×0.3: 27 × 0.3 × 4 × 1.05 = 34.02 → 34.
  assert.equal(dailyPlan({ rng: () => 0, reputation: 10, categoriesOnShelves: 0, areaM2: 100 }), 34);
  const rng = seeded(5);
  for (let i = 0; i < 200; i += 1) {
    const plan = dailyPlan({ rng, reputation: 100, categoriesOnShelves: 0, areaM2: 0 });
    assert.ok(plan >= 108 && plan <= 220, String(plan));
  }
});

test('поток: распределение 25% / 30% / остаток по отрезкам, приходы внутри своих отрезков', () => {
  assert.deepEqual(periodCounts(40), [10, 12, 18]);
  assert.deepEqual(periodCounts(7), [1, 2, 4]);
  const times = arrivalSchedule(40, seeded(2));
  assert.equal(times.length, 40);
  assert.equal(times.filter((t) => t < 720).length, 10);
  assert.equal(times.filter((t) => t >= 720 && t < 1020).length, 12);
  assert.ok(times.every((t, i) => t >= 480 && t < DAY_END_MINUTES && (i === 0 || t >= times[i - 1])));
});

test('группы: N = (4 + расширения + каждые 5 видов товара на полках, не больше 10) × 2', () => {
  assert.equal(groupMax(), 8);
  assert.equal(groupMax({ expansions: 2, productsOnShelves: 4 }), 12);
  assert.equal(groupMax({ expansions: 1, productsOnShelves: 10 }), 14);
  assert.equal(groupMax({ expansions: 5, productsOnShelves: 22 }), 20);
  const rng = seeded(7);
  for (let i = 0; i < 100; i += 1) {
    const sizes = splitGroups(37, 6, rng);
    assert.equal(sizes.reduce((a, b) => a + b, 0), 37);
    assert.ok(sizes.every((n) => n >= 1 && n <= 6));
  }
  assert.deepEqual(splitGroups(3, 1, rng), [1, 1, 1]);
});

test('группы: план тот же, приходы пачками внутри отрезков', () => {
  const times = arrivalSchedule(40, seeded(4), 4);
  assert.equal(times.length, 40);
  assert.equal(times.filter((t) => t < 720).length, 10);
  assert.equal(times.filter((t) => t >= 720 && t < 1020).length, 12);
  assert.ok(times.every((t, i) => t >= 480 && t < DAY_END_MINUTES && (i === 0 || t >= times[i - 1])));
  // Есть люди, пришедшие вслед за предыдущим через интервал группы.
  assert.ok(times.some((t, i) => i > 0 && Math.abs(t - times[i - 1] - GROUP_GAP_MINUTES) < 1e-9));
});

test('группы: размер растёт с товарами на полках и расширениями', () => {
  const game = new Game();
  const before = customerGroupMax(game, game.hall);
  game.expansions += 2;
  assert.equal(customerGroupMax(game, game.hall), Math.min(20, before + 4)); // ×2 (пользователь 2026-12-08)
});

// ---------- список ----------

test('список: 1–5 разных товаров; при скидках в нём есть скидочный', () => {
  const rng = seeded(3);
  for (let i = 0; i < 100; i += 1) {
    const list = createShoppingList(rng);
    assert.ok(list.length >= 1 && list.length <= 5);
    assert.equal(new Set(list).size, list.length);
    const withDiscount = createShoppingList(rng, ['salt']);
    assert.ok(withDiscount.includes('salt'));
    assert.equal(new Set(withDiscount).size, withDiscount.length);
  }
  assert.equal(CUSTOMER_SKINS.length, 10);
});

// ---------- уведомления ----------

test('уведомления: не больше 3 на экране по 3 с, остальные ждут; одинаковые не дублируются', () => {
  const n = new Notifications();
  for (const t of ['a', 'b', 'c', 'd', 'a']) n.push(t);
  n.update(0);
  assert.deepEqual(n.visible.map((v) => v.text), ['a', 'b', 'c']);
  assert.deepEqual(n.queue.map((v) => v.text), ['d']);
  n.update(NOTIFICATION_SECONDS);
  assert.deepEqual(n.visible.map((v) => v.text), ['d']);
});

test('уведомления: предупреждения обходят очередь и видны при открытом компьютере, обычные ждут', () => {
  const n = new Notifications();
  n.push('info');
  n.push('Нет товара: Хлеб', 'warning');
  n.update(0, true);
  assert.deepEqual(n.visible.map((v) => v.text), ['Нет товара: Хлеб']);
  n.update(0, false);
  assert.deepEqual(n.visible.map((v) => v.text), ['Нет товара: Хлеб', 'info']);
});

// ---------- покупатели в игре ----------

test('покупатель: входит снизу, берёт товар (FIFO), встаёт перед кассой; игрок сканирует, оплата', () => {
  const { game, shelf } = stockedGame();
  const c = spawnWith(game, ['bread', 'rice']);
  assert.deepEqual(tileOf(c), { col: 20, row: 12 });
  const balance = game.balanceCents;
  step(game, 40);
  assert.equal(c.state, 'at-register');
  assert.deepEqual(tileOf(c), { col: 15, row: 5 }); // перед кассой
  assert.equal(shelf.slots[0].count, 4);
  assert.equal(shelf.slots[1].count, 4);
  assert.equal(game.customersInside, 1);
  assert.equal(game.endWorkDay().ok, false);

  // Встать за кассу: E рядом с кассой.
  game.player.placeAtTile('hall', 14, 5); // перед длинной лентой
  game.update(0.05, idle);
  game.update(0.05, press);
  assert.deepEqual(game.cashier, { checkoutId: game.hall.objects.find((o) => o.type === 'checkout').id });
  assert.equal(Math.floor(game.player.x / 32), 15); // у стула за кассой, ряд 3
  game.update(0.05, idle);
  game.update(0.05, press); // 1-й товар
  assert.equal(c.scanned, 1);
  assert.equal(game.balanceCents, balance);
  game.update(0.05, idle);
  const events = game.update(0.05, press); // 2-й — последний: оплата
  assert.equal(events.at(-1).type, 'payment');
  // Розничная цена по умолчанию = себестоимость: хлеб $1 + рис $1.50.
  assert.equal(game.balanceCents, balance + 250);
  assert.equal(game.ledger.unitsSoldToday, 2);
  assert.equal(game.market.soldToday('bread'), 1);
  assert.equal(game.customers.plan.served, 1);
  assert.equal(c.state, 'leaving');

  // Уходит через верхний проём (ряды 4–5) и вверх по тротуару.
  let passedExit = false;
  for (let t = 0; t < 30 && game.customers.customers.length > 0; t += 0.05) {
    game.update(0.05, idle);
    const tile = tileOf(c);
    if (tile.col === 19 && (tile.row === 4 || tile.row === 5)) passedExit = true;
  }
  assert.ok(passedExit);
  assert.equal(game.customersInside, 0);
});

test('касса: Q — выйти из-за кассы; с коробкой в руках встать за кассу нельзя', () => {
  const { game } = stockedGame();
  game.player.placeAtTile('hall', 14, 5); // перед длинной лентой
  game.carrying = createBox(game.objectIds);
  game.update(0.05, idle);
  game.update(0.05, press);
  assert.equal(game.cashier, null);
  assert.equal(game.interaction.message?.text, 'Руки заняты');
  game.carrying = null;
  game.update(0.05, idle);
  game.update(0.05, press);
  assert.ok(game.cashier);
  // За кассой игрок не ходит; E без покупателя — «Нет покупателя».
  const x = game.player.x;
  game.update(0.05, { ...moveIntent({ x: -1, y: 0 }) });
  assert.equal(game.player.x, x);
  game.update(0.05, press);
  assert.equal(game.interaction.message?.text, 'Нет покупателя');
  game.update(0.05, { ...idle, dropPressed: true });
  assert.equal(game.cashier, null);
});

test('нет товара: уведомление «Нет товара: …», пропуск; ничего не нашёл — уходит без покупки', () => {
  const { game } = stockedGame();
  const pushed = [];
  const push = game.notifications.push.bind(game.notifications);
  game.notifications.push = (text, type) => {
    pushed.push({ text, type });
    push(text, type);
  };
  const c = spawnWith(game, ['salt']);
  step(game, 30);
  assert.deepEqual(pushed, [{ text: 'Нет товара: Соль', type: 'warning' }]);
  assert.deepEqual(c.skipped, ['salt']);
  assert.ok(['leaving', 'exiting', 'gone'].includes(c.state));
  assert.equal(c.basket.length, 0);
  assert.equal(game.customers.plan.leftEmpty, 1);
  assert.equal(game.customers.queueOf(game.hall.objects.find((o) => o.type === 'checkout').id).length, 0);
});

test('повторная проверка: пропущенный товар выставили — покупатель возвращается за ним перед кассой', () => {
  const { game, shelf } = stockedGame();
  const c = spawnWith(game, ['salt', 'bread']);
  c.pending = ['salt', 'bread'];
  // Ждём, пока соль пропущена.
  for (let t = 0; t < 30 && !c.skipped.includes('salt'); t += 0.05) game.update(0.05, idle);
  assert.ok(c.skipped.includes('salt'));
  addToSlot(shelf, 2, 'salt', 3);
  step(game, 30);
  assert.deepEqual(c.basket.map((b) => b.productId).sort(), ['bread', 'salt']);
  assert.equal(c.state, 'at-register');
});

test('очередь: второй встаёт за первым влево по ряду кассы и смотрит в её сторону', () => {
  const { game } = stockedGame();
  const a = spawnWith(game, ['bread']);
  step(game, 3);
  const b = spawnWith(game, ['rice']);
  step(game, 45);
  assert.equal(a.state, 'at-register');
  assert.equal(b.state, 'queued');
  assert.deepEqual(tileOf(b), { col: 14, row: 5 });
  assert.equal(b.direction, 'right');
});

test('очередь: места — перед кассой, затем влево по ряду', () => {
  const game = new Game();
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  const spots = queueSpots(customerPassable(game.hall, 'inside'), checkout, 4);
  assert.deepEqual(spots, [{ col: 15, row: 5 }, { col: 14, row: 5 }, { col: 13, row: 5 }, { col: 12, row: 5 }]);
});

test('очередь: места для меньшей очереди — начало мест для большей (этап 16а: места считаются раз за шаг)', () => {
  const game = new Game();
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  const passable = customerPassable(game.hall, 'inside');
  const all = queueSpots(passable, checkout, 100);
  assert.equal(all.length, 100); // длинная очередь уходит за пределы ряда (обход в ширину)
  for (const n of [1, 2, 5, 19, 20, 21, 60, 99]) assert.deepEqual(queueSpots(passable, checkout, n), all.slice(0, n));
});

test('приход: по расписанию, после 22:00 новые не появляются; внутри не больше 100', () => {
  const game = new Game({ rng: seeded(4) });
  game.startWorkDay();
  game.customers.plan.schedule = [480.5, 481, DAY_END_MINUTES + 1];
  step(game, 1.2);
  assert.equal(game.customers.customers.filter((c) => !c.thief).length, 2); // вор может прийти вместе с покупателем
  game.day.minutes = DAY_END_MINUTES;
  step(game, 2);
  assert.equal(game.customers.plan.spawned, 2);

  const crowd = new Game({ rng: seeded(6) });
  crowd.startWorkDay();
  crowd.customers.plan.schedule = [];
  for (let i = 0; i < MAX_CUSTOMERS_INSIDE + 3; i += 1) crowd.customers.spawn(crowd, crowd.hall);
  crowd.update(0.05, idle);
  assert.equal(crowd.customers.insideCount, MAX_CUSTOMERS_INSIDE);
  assert.equal(crowd.customers.customers.filter((c) => c.state === 'outside').length, 3);
});

test('путь перекрыт: покупатель ждёт и ищет путь снова', () => {
  const { game } = stockedGame();
  const c = spawnWith(game, ['bread']);
  // Перекрыть оба проёма входа.
  game.hall.map.block(19, 9);
  game.hall.map.block(19, 10);
  step(game, 5);
  assert.equal(c.state, 'entering');
  game.hall.map.unblock(19, 9);
  game.hall.map.unblock(19, 10);
  step(game, 5);
  assert.notEqual(c.state, 'entering');
});

test('день: план покупателей считается при «Начать рабочий день»', () => {
  const game = new Game({ rng: () => 0 });
  game.startWorkDay();
  // База 30 −10% = 27; нет товара на полках; репутация 100; ×4 (×2 чаще, ×2 больше); площадь 162 → S = 1.0636… → 114.
  assert.equal(game.customers.plan.total, 114);
  assert.equal(game.customers.plan.schedule.length, 114);
});

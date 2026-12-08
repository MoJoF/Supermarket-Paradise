import test from 'node:test';
import assert from 'node:assert/strict';

import { Game, moveIntent } from '../../client/src/game/game.js';
import {
  MISSING_PENALTY,
  PENALTY,
  QUEUE_WAIT_MINUTES,
  Reputation,
  recoveryFor,
  strongestReason,
} from '../../client/src/game/reputation/reputation.js';
import { addDirt, dirtOf } from '../../client/src/game/cleaning/dirt.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { summaryLines } from '../../client/src/rendering/hud.js';
import { getProduct } from '../../client/src/game/data/products.js';

const idle = moveIntent({ x: 0, y: 0 });

function step(game, seconds) {
  for (let t = 0; t < seconds; t += 0.05) game.update(0.05, idle);
}

function stepUntil(game, seconds, done) {
  for (let t = 0; t < seconds; t += 0.05) {
    game.update(0.05, idle);
    if (done()) return true;
  }
  return false;
}

/** Открытый магазин без случайных покупателей, воров и пятен; 08:00. */
function openGame() {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.startWorkDay();
  game.customers.plan.schedule = [];
  return game;
}

/** До следующего часа (08:59 → 09:00). */
function toNextHour(game) {
  const next = (Math.floor(game.day.minutes / 60) + 1) * 60;
  game.day.minutes = next - 0.5;
  step(game, 1);
}

function recordNotes(game) {
  const texts = [];
  const push = game.notifications.push.bind(game.notifications);
  game.notifications.push = (text, type) => {
    texts.push(text);
    push(text, type);
  };
  return texts;
}

function dirty(game, count) {
  const spots = [[5, 6], [9, 7], [12, 9], [15, 6]];
  for (let i = 0; i < count; i += 1) addDirt(game.hall, game.objectIds, ...spots[i]);
}

test('репутация: старт 100, границы 0–100', () => {
  const game = new Game();
  assert.equal(game.reputation, 100);
  const rep = new Reputation(2);
  assert.equal(rep.change(-5), -2);
  assert.equal(rep.value, 0);
  rep.value = 99;
  assert.equal(rep.change(2), 1);
  assert.equal(rep.value, 100);
});

test('самая сильная причина; при равной силе — очередь → грязь → цены; «нет товара» раз в час не штрафуется', () => {
  assert.deepEqual(PENALTY, { queue: 4, dirt: 3, price: 3 });
  assert.equal(MISSING_PENALTY, 1);
  assert.equal(strongestReason(new Set(['dirt', 'missing', 'queue'])), 'queue');
  assert.equal(strongestReason(new Set(['price', 'dirt'])), 'dirt');
  assert.equal(strongestReason(new Set(['price'])), 'price');
  assert.equal(strongestReason(new Set()), null);
});

test('грязь: 3 пятна в момент проверки — −3 раз в час с уведомлением; 2 пятна — без штрафа', () => {
  const game = openGame();
  const notes = recordNotes(game);
  dirty(game, 2);
  toNextHour(game);
  assert.equal(game.reputation, 100);
  dirty(game, 3);
  toNextHour(game);
  assert.equal(game.reputation, 97);
  assert.ok(notes.includes('Репутация -3: грязь'));
  // Пересчёт раз в час: внутри часа больше не снимается.
  step(game, 30);
  assert.equal(game.reputation, 97);
});

test('убранное до проверки не считается', () => {
  const game = openGame();
  dirty(game, 3);
  game.hall.dirt = [];
  assert.equal(dirtOf(game.hall).length, 0);
  toNextHour(game);
  assert.equal(game.reputation, 100);
});

test('несколько причин сразу — только сильнейшая: грязь и цены → −3', () => {
  const game = openGame();
  dirty(game, 3);
  game.rep.note('price');
  toNextHour(game);
  assert.equal(game.reputation, 97);
  // События часа после проверки забыты; грязь осталась — −3.
  toNextHour(game);
  assert.equal(game.reputation, 94);
});

/** Закрыть день в 22:00 (покупателей нет). */
function closeDay(game) {
  game.customers.customers = [];
  game.day.minutes = 22 * 60;
  step(game, 0.1);
  assert.equal(game.endWorkDay().ok, true);
}

test('нет товара (2026-12-08): уведомление сразу, репутация — только в конце дня, −1 за каждый товар', () => {
  const game = openGame();
  const notes = recordNotes(game);
  // Места на полке зала закреплены за товарами, но пусты (S16г-4а: штраф только за товары с местом).
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  shelf.slots[0].assignedProductId = 'corn-flakes';
  shelf.slots[1].assignedProductId = 'chocolate-flakes';
  const c = game.customers.spawn(game, game.hall);
  c.list = ['corn-flakes', 'chocolate-flakes', 'corn-flakes'];
  c.pending = [...c.list];
  assert.ok(stepUntil(game, 120, () => c.state === 'leaving'), 'ушёл без покупок');
  assert.ok(notes.some((t) => t.startsWith('Нет товара:')));
  assert.deepEqual([...game.rep.missing].sort(), ['chocolate-flakes', 'corn-flakes']);
  toNextHour(game);
  assert.equal(game.reputation, 100, 'в течение дня не снижается');
  closeDay(game);
  assert.equal(game.reputation, 98);
  assert.ok(notes.includes('Репутация -2: нет товара (2)'));
  // Штраф за день — восстановления нет; список очищен.
  assert.deepEqual(game.daySummary.reputation, { from: 100, to: 98 });
  assert.equal(game.rep.missing.size, 0);
});

test('нет товара: выставили на полку до закрытия — штрафа нет, восстановление есть', () => {
  const game = openGame();
  game.reputation = 60;
  game.rep.dayStartValue = 60;
  game.rep.noteMissing('corn-flakes');
  game.rep.noteMissing('rice');
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  shelf.slots[1].assignedProductId = 'corn-flakes';
  addToSlot(shelf, 0, 'rice', 5);
  step(game, 0.1);
  assert.deepEqual([...game.rep.missing], ['corn-flakes']);
  game.rep.missing.delete('corn-flakes');
  closeDay(game);
  assert.equal(game.reputation, 61);
});

test('нет товара: товар есть на полке — не попадает в список', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 5);
  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  assert.ok(stepUntil(game, 120, () => c.state === 'queued' || c.state === 'at-register'));
  assert.equal(game.rep.missing.size, 0);
});

test('нет товара (S16г-4а): товар без места на полке зала не штрафуется; место убрали — товар уходит из списка', () => {
  const game = openGame();
  const notes = recordNotes(game);
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  shelf.slots[0].assignedProductId = 'rice';
  const c = game.customers.spawn(game, game.hall);
  c.list = ['corn-flakes', 'rice'];
  c.pending = [...c.list];
  assert.ok(stepUntil(game, 120, () => c.state === 'leaving'), 'ушёл без покупок');
  assert.ok(notes.includes('Нет товара: ' + getProduct('corn-flakes').name), 'уведомление остаётся');
  assert.deepEqual([...game.rep.missing], ['rice']);
  shelf.slots[0].assignedProductId = null;
  step(game, 0.1);
  assert.equal(game.rep.missing.size, 0);
  closeDay(game);
  assert.equal(game.reputation, 100);
});

test('высокие цены: покупатель не купил из-за цены выше 200% — −3 в этом часу', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 5);
  game.market.isRetailAllowed = () => false;
  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  assert.ok(stepUntil(game, 120, () => c.state === 'leaving'));
  assert.ok(game.rep.hourEvents.has('price'));
  assert.equal(game.rep.missing.size, 0); // товар был — это не «нет товара»
  toNextHour(game);
  assert.equal(game.reputation, 97);
});

test('очередь: ждёт у кассы дольше 60 минут (S16г-5а) в момент проверки — −4; оплатил до проверки — не считается', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 5);
  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  assert.ok(stepUntil(game, 120, () => c.state === 'at-register'));
  assert.ok(c.queuedAt !== null);
  // Ждёт 61 минуту, затем час: −4.
  game.day.minutes = c.queuedAt + QUEUE_WAIT_MINUTES + 1;
  game.rep.checkedHour = Math.floor(game.day.minutes / 60) - 1;
  step(game, 0.1);
  assert.equal(game.reputation, 96);

  // Второй покупатель ждал долго, но его обслужили до проверки — штрафа нет.
  const next = openGame();
  addToSlot(next.hall.objects.find((o) => o.type === 'shelf-small'), 0, 'bread', 5);
  const d = next.customers.spawn(next, next.hall);
  d.list = ['bread'];
  d.pending = ['bread'];
  assert.ok(stepUntil(next, 120, () => d.state === 'at-register'));
  const checkoutId = d.checkoutId;
  next.day.minutes = d.queuedAt + QUEUE_WAIT_MINUTES + 1;
  while (next.customers.serviceAt(checkoutId)) next.customers.scan(next, checkoutId);
  next.rep.checkedHour = Math.floor(next.day.minutes / 60) - 1;
  step(next, 0.1);
  assert.equal(next.reputation, 100);
});

test('кражи репутацию не снижают', () => {
  const game = openGame();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 8);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 3;
  assert.ok(stepUntil(game, 120, () => game.customers.customers.length === 0));
  assert.equal(thief.stolen.length, 0);
  toNextHour(game);
  assert.equal(game.reputation, 100);
});

test('восстановление в конце дня без штрафов: +2 ниже 50, +1 от 50; и от 0', () => {
  assert.equal(recoveryFor(0), 2);
  assert.equal(recoveryFor(49), 2);
  assert.equal(recoveryFor(50), 1);

  for (const [start, expected] of [[40, 42], [70, 71], [0, 2], [100, 100]]) {
    const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
    game.reputation = start;
    game.startWorkDay();
    game.customers.plan.schedule = [];
    game.day.minutes = 22 * 60;
    assert.equal(game.endWorkDay().ok, true);
    assert.equal(game.reputation, expected, `с ${start}`);
  }
});

test('был штраф за день — восстановления нет; итоги дня показывают изменение за день', () => {
  const game = openGame();
  dirty(game, 3);
  toNextHour(game);
  assert.equal(game.reputation, 97);
  game.hall.dirt = [];
  game.day.minutes = 22 * 60;
  step(game, 0.1);
  assert.equal(game.endWorkDay().ok, true);
  assert.equal(game.reputation, 97);
  assert.deepEqual(game.daySummary.reputation, { from: 100, to: 97 });
  const line = summaryLines(game.daySummary.day, game.daySummary.stats, game.daySummary.reputation).at(-1);
  assert.equal(line.text, 'Репутация: 97/100 (-3)');
});

test('репутация влияет на поток следующего дня (множитель docs/04 §7), а не текущего', () => {
  const plan = (reputation) => {
    const game = new Game({ rng: () => 0.5, thiefChance: 0, dirtChance: 0 });
    game.reputation = reputation;
    game.startWorkDay();
    return game.customers.plan.total;
  };
  assert.ok(plan(10) < plan(100));
  const game = new Game({ rng: () => 0.5, thiefChance: 0, dirtChance: 0 });
  game.startWorkDay();
  const total = game.customers.plan.total;
  game.reputation = 10;
  assert.equal(game.customers.plan.total, total); // внутри дня план не пересчитывается
});

test('закрытый магазин и итоги: проверок нет', () => {
  const game = new Game({ thiefChance: 0, dirtChance: 0 });
  dirty(game, 3);
  game.day.minutes = 10 * 60;
  step(game, 1);
  assert.equal(game.reputation, 100);
});

test('нет товара: список отсутствующих сохраняется; старое сохранение без списка — пустой список', async () => {
  const { restoreGame, serializeGame } = await import('../../client/src/game/save/save-format.js');
  const game = openGame();
  game.rep.noteMissing('corn-flakes');
  const data = serializeGame(game);
  assert.deepEqual([...restoreGame(structuredClone(data)).rep.missing], ['corn-flakes']);
  delete data.reputation.missing;
  assert.equal(restoreGame(data).rep.missing.size, 0);
});

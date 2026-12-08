// Этап 16д: крайние случаи из плана (process/03 «16д») — ноль денег, полный склад, пустая полка при очереди,
// выход во время заказа, повреждённое и старое сохранение, лимиты. Сверка с docs/14 — process/16D_EDGE_REPORT.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { Game, moveIntent } from '../../client/src/game/game.js';
import { executeCommand } from '../../client/src/game/commands.js';
import { MAX_BOXES, MAX_ORDER_BOXES, boxesInWorld, placeCartOrder, placeOrder } from '../../client/src/game/economy/orders.js';
import { buyExpansion } from '../../client/src/game/building/expansion.js';
import { buildInteract, buildSell, previewAt } from '../../client/src/game/building/build-mode.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { createBox, dropItem } from '../../client/src/game/items/floor-items.js';
import { BOX_CAPACITY, removeFromSlot } from '../../client/src/game/items/stock.js';
import { SaveError, restoreGame, serializeGame } from '../../client/src/game/save/save-format.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });

function step(game, seconds) {
  for (let t = 0; t < seconds; t += DT) game.update(DT, idle);
}
function stepUntil(game, seconds, done) {
  for (let t = 0; t < seconds; t += DT) {
    game.update(DT, idle);
    if (done()) return true;
  }
  return false;
}
/** Доиграть рабочий день и закрыть его (итоги дня — до следующего утра). */
function finishDay(game) {
  assert.ok(stepUntil(game, 20 * 3600, () => game.day.afterHours && game.customersInside === 0), 'день заканчивается');
  const end = game.endWorkDay();
  assert.equal(end.ok, true, end.reason);
  while (game.day.phase === 'summary') game.update(DT, idle);
  return end;
}
/** Открытый магазин без случайных покупателей, воров и пятен. */
function quietOpen() {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.startWorkDay();
  game.customers.plan.schedule = [];
  return game;
}
const shelfOf = (game) => game.hall.objects.find((o) => o.type === 'shelf-small');
const roundTrip = (game) => restoreGame(JSON.parse(JSON.stringify(serializeGame(game))));

// ---------------------------------------------------------------- 1. Ноль денег

test('ноль денег: заказ, корзина, найм, стеллаж, расширение — отказ с причиной; баланс не уходит в минус', () => {
  const game = new Game({ rng: () => 0.3 });
  game.balanceCents = 0;
  assert.equal(placeOrder(game, 'bread', 1).reason, 'Недостаточно средств');
  assert.equal(placeCartOrder(game, [{ productId: 'bread', boxes: 1 }]).ok, false);
  assert.equal(game.staff.hire(game, 'cashier').reason, 'Недостаточно средств');
  assert.equal(buyExpansion(game, 'hall').reason, 'Не хватает денег');
  game.openComputer();
  assert.equal(game.enterBuild('hall', 'shelf-small').ok, true);
  game.build.cursor = { col: 7, row: 8 };
  assert.equal(previewAt(game, game.build).reason, 'Не хватает денег');
  assert.equal(buildInteract(game, game.build).ok, false);
  game.exitBuild();
  assert.equal(game.balanceCents, 0);
  assert.equal(game.staff.members.length, 0);
  assert.equal(boxesInWorld(game), 0);
});

test('ноль денег: цены меняются, пустая коробка в мусорку даёт +$8, продажа приносит деньги', () => {
  const game = quietOpen();
  game.balanceCents = 0;
  game.openComputer();
  const r = executeCommand(game, 'local', { commandId: 'c1', action: 'price.percent', payload: { productIds: ['bread'], percent: 150 } });
  assert.equal(r.ok, true, r.reason);
  game.closeComputer();
  game.applyMoney('boxes', 800);
  assert.equal(game.balanceCents, 800);
  addToSlot(shelfOf(game), 0, 'bread', 5);
  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  assert.ok(stepUntil(game, 120, () => c.state === 'at-register'));
  while (game.customers.serviceAt(c.checkoutId)) game.customers.scan(game, c.checkoutId);
  assert.ok(game.balanceCents > 800, 'продажа при нуле денег проходит');
  assert.ok(Number.isInteger(game.balanceCents));
});

test('ноль денег утром: зарплаты не хватает — сотрудники уволены, баланс не отрицательный; аренды не хватает — поражение', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.balanceCents = 100000;
  assert.equal(game.staff.hire(game, 'cashier').ok, true);
  game.startWorkDay();
  game.customers.plan.schedule = [];
  game.balanceCents = game.rentCents; // ровно на аренду, на зарплату не остаётся
  finishDay(game);
  assert.equal(game.balanceCents >= 0, true);
  assert.equal(game.staff.members.length, 0, 'не хватило на зарплату — уволен');
  game.startWorkDay();
  game.customers.plan.schedule = [];
  assert.equal(finishDay(game).defeat, true);
  assert.ok(game.defeat);
  assert.equal(game.balanceCents, 0);
});

// ---------------------------------------------------------------- 2. Полный склад

test('полный склад: все ячейки заняты, коробки на улице до лимита 500 — заказ отклонён, день идёт и заканчивается, лимит держится после загрузки', () => {
  const game = quietOpen();
  game.balanceCents = 10_000_000_00;
  const racks = game.scenes.get('warehouse').objects.filter((o) => o.cells);
  assert.ok(racks.length > 0);
  for (const rack of racks) for (let i = 0; i < rack.cells.length; i += 1) rack.cells[i] = createBox(game.objectIds, { productId: 'rice', count: BOX_CAPACITY, unitCostCents: 50 });
  assert.equal(game.staff.hire(game, 'loader').ok, true);
  const rest = MAX_BOXES - boxesInWorld(game);
  assert.equal(placeOrder(game, 'salt', rest).ok, true);
  assert.equal(boxesInWorld(game), MAX_BOXES);
  assert.equal(placeOrder(game, 'salt', 1).ok, false);
  step(game, 120); // грузчику некуда класть — коробки остаются на улице
  assert.equal(boxesInWorld(game), MAX_BOXES);
  finishDay(game);
  const loaded = roundTrip(game);
  assert.equal(boxesInWorld(loaded), MAX_BOXES);
  assert.equal(placeOrder(loaded, 'salt', 1).ok, false);
});

// ---------------------------------------------------------------- 3. Пустая полка при очереди

test('пустая полка при очереди: товар уже в корзине — оплата проходит; полку опустошили — остаток не уходит в минус', () => {
  const game = quietOpen();
  const shelf = shelfOf(game);
  addToSlot(shelf, 0, 'bread', 2);
  const customers = [0, 1].map(() => {
    const c = game.customers.spawn(game, game.hall);
    c.list = ['bread'];
    c.pending = ['bread'];
    return c;
  });
  assert.ok(stepUntil(game, 180, () => customers.every((c) => c.state === 'queued' || c.state === 'at-register')));
  assert.equal(shelf.slots[0].count, 0, 'всё разобрали');
  const before = game.balanceCents;
  const checkoutId = customers[0].checkoutId;
  for (let i = 0; i < 2; i += 1) {
    assert.ok(stepUntil(game, 60, () => game.customers.serviceAt(checkoutId)));
    while (game.customers.serviceAt(checkoutId)) game.customers.scan(game, checkoutId);
  }
  assert.ok(game.balanceCents > before);
  assert.equal(game.ledger.unitsSoldToday, 2);
});

test('пустая полка при очереди: покупатель шёл к полке, игрок забрал товар — «Нет товара», покупатель идёт дальше и уходит', () => {
  const game = quietOpen();
  const shelf = shelfOf(game);
  addToSlot(shelf, 0, 'bread', 3);
  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  assert.ok(stepUntil(game, 60, () => c.state === 'to-shelf'));
  removeFromSlot(shelf, 0, 3);
  assert.ok(stepUntil(game, 180, () => c.state === 'leaving' || c.state === 'exiting' || c.state === 'gone'));
  assert.equal(c.basket.length, 0);
  assert.ok(shelf.slots.every((s) => s.count >= 0));
});

// ---------------------------------------------------------------- 4. Выход во время заказа

test('выход во время заказа: компьютер открыт, заказ оплачен — после загрузки коробки на улице, деньги списаны один раз, компьютер закрыт', () => {
  const game = new Game({ rng: () => 0.3 });
  game.openComputer();
  const r = executeCommand(game, 'local', { commandId: 'o1', action: 'order.place', payload: { lines: [{ productId: 'bread', boxes: 2 }] } });
  assert.equal(r.ok, true, r.reason);
  const balance = game.balanceCents;
  const loaded = roundTrip(game);
  assert.equal(loaded.balanceCents, balance);
  assert.equal(boxesInWorld(loaded), 2);
  assert.equal(loaded.computerOpen, false);
  assert.equal(loaded.build, null);
});

test('выход во время строительства: стеллаж с товаром «в руках» перестановки — после загрузки он на прежнем месте с товаром', () => {
  const game = new Game({ rng: () => 0.3 });
  const shelf = shelfOf(game);
  addToSlot(shelf, 0, 'bread', 7);
  const from = { col: shelf.col, row: shelf.row };
  game.openComputer();
  assert.equal(game.enterBuild('hall', null).ok, true);
  game.build.cursor = { ...from };
  assert.equal(buildInteract(game, game.build).ok, true);
  assert.ok(game.build.held, 'стеллаж взят для переноса');
  const loaded = roundTrip(game);
  const again = loaded.hall.objects.find((o) => o.id === shelf.id);
  assert.deepEqual({ col: again.col, row: again.row }, from);
  assert.equal(again.slots[0].count, 7);
  assert.equal(loaded.build, null);
});

// ---------------------------------------------------------------- 5. Старое и повреждённое сохранение

const FIXTURES = fileURLToPath(new URL('../fixtures/saves/', import.meta.url));

test('старые сохранения (версии игры из истории git) загружаются, день доигрывается и закрывается, сохраняются снова', () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 3);
  for (const file of files) {
    const game = restoreGame(JSON.parse(readFileSync(FIXTURES + file, 'utf8')));
    assert.ok(game.carrying, `${file}: коробка в руках сохранена`);
    finishDay(game);
    assert.equal(game.day.day, 2, file);
    assert.ok(Number.isInteger(game.balanceCents) && game.balanceCents > 0, file);
    assert.equal(roundTrip(game).day.day, 2, file);
  }
});

/** Все пути к значениям JSON. */
function leafPaths(value, path = [], out = []) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) leafPaths(value[key], [...path, key], out);
    if (Object.keys(value).length === 0) out.push(path);
  } else out.push(path);
  return out;
}
function mutate(data, path, kind) {
  const copy = structuredClone(data);
  let parent = copy;
  for (const key of path.slice(0, -1)) parent = parent[key];
  const last = path.at(-1);
  if (kind === 'delete') delete parent[last];
  else if (kind === 'null') parent[last] = null;
  else if (kind === 'string') parent[last] = 'x';
  else if (kind === 'negative') parent[last] = typeof parent[last] === 'number' ? -1e9 : parent[last];
  else if (kind === 'nan') parent[last] = typeof parent[last] === 'number' ? Number.NaN : parent[last];
  return copy;
}

test('повреждённое сохранение: любое поле удалено или испорчено — либо понятный отказ (SaveError), либо игра идёт без исключений', () => {
  const source = JSON.parse(readFileSync(FIXTURES + readdirSync(FIXTURES).filter((f) => f.endsWith('.json')).sort().at(-1), 'utf8'));
  const crashes = [];
  let refused = 0;
  let loaded = 0;
  for (const path of leafPaths(source)) {
    for (const kind of ['delete', 'null', 'string', 'negative', 'nan']) {
      const data = mutate(source, path, kind);
      let game;
      try {
        game = restoreGame(JSON.parse(JSON.stringify(data)));
      } catch (error) {
        if (error instanceof SaveError) {
          refused += 1;
          continue;
        }
        crashes.push(`${path.join('.')} ${kind}: ${error.message}`);
        continue;
      }
      loaded += 1;
      try {
        for (let i = 0; i < 40; i += 1) game.update(DT, idle);
        serializeGame(game);
        if (!Number.isFinite(game.balanceCents)) crashes.push(`${path.join('.')} ${kind}: баланс ${game.balanceCents}`);
      } catch (error) {
        crashes.push(`${path.join('.')} ${kind}: после загрузки ${error.message}`);
      }
    }
  }
  assert.ok(refused > 0 && loaded > 0);
  assert.deepEqual(crashes.slice(0, 15), [], `${crashes.length} поломок`);
});

test('повреждённое сохранение: фаза «итоги дня» без итогов — отказ (иначе экран итогов не закончится)', () => {
  const game = quietOpen();
  finishDay(game); // день 2, утро
  game.startWorkDay();
  game.customers.plan.schedule = [];
  assert.ok(stepUntil(game, 20 * 3600, () => game.day.afterHours && game.customersInside === 0));
  assert.equal(game.endWorkDay().ok, true);
  const data = JSON.parse(JSON.stringify(serializeGame(game)));
  assert.equal(data.day.phase, 'summary');
  assert.ok(restoreGame(structuredClone(data)));
  delete data.daySummary;
  assert.throws(() => restoreGame(data), SaveError);
});

// ---------------------------------------------------------------- 6. Лимиты

test('лимиты: корзина — не больше 99 коробок товара; репутация 0–100; 10 расширений — карта, аренда, сохранение', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.balanceCents = 1_000_000_00;
  assert.equal(placeCartOrder(game, [{ productId: 'bread', boxes: MAX_ORDER_BOXES + 1 }]).reason, 'Неверное количество');
  game.rep.change(500);
  assert.equal(game.reputation, 100);
  game.rep.change(-500);
  assert.equal(game.reputation, 0);
  const rows = game.hall.map.rows;
  for (let i = 0; i < 10; i += 1) assert.equal(buyExpansion(game, 'hall').ok, true);
  assert.equal(game.hall.map.rows, rows + 20);
  assert.equal(game.rentCents, 100_00 + 10 * 40_00);
  const loaded = roundTrip(game);
  assert.equal(loaded.hall.map.rows, rows + 20);
  loaded.startWorkDay();
  finishDay(loaded);
  assert.equal(loaded.day.day, 2);
});

test('лимиты: стеллаж на краю расширенного зала — покупатели доходят до него', () => {
  const game = quietOpen();
  game.balanceCents = 1_000_000_00;
  for (let i = 0; i < 3; i += 1) buyExpansion(game, 'hall');
  game.closeComputer?.();
  game.openComputer();
  assert.equal(game.enterBuild('hall', 'shelf-small').ok, true);
  let placed = null;
  for (let row = game.hall.map.rows - 3; row > 5 && !placed; row -= 1) {
    for (const col of [3, 7, 11]) {
      game.build.cursor = { col, row };
      if (buildInteract(game, game.build).ok) {
        placed = game.hall.objects.at(-1);
        break;
      }
    }
  }
  game.exitBuild();
  game.closeComputer();
  assert.ok(placed, 'стеллаж поставлен в новых рядах');
  addToSlot(placed, 0, 'honey-flakes', 3);
  const c = game.customers.spawn(game, game.hall);
  c.list = ['honey-flakes'];
  c.pending = ['honey-flakes'];
  assert.ok(stepUntil(game, 240, () => c.state === 'queued' || c.state === 'at-register'));
  assert.equal(c.basket.length, 1);
});

test('сохранение с коробкой на улице: предмет не теряется и не удваивается', () => {
  const game = new Game({ rng: () => 0.3 });
  const box = dropItem(game.hall, createBox(game.objectIds, { productId: 'sugar', count: 3, unitCostCents: 80 }), 22 * 32, 10 * 32);
  const loaded = roundTrip(game);
  assert.equal(loaded.hall.items.filter((i) => i.id === box.id).length, 1);
});

// ---------------------------------------------------------------- docs/14 §7.1–7.2

test('касс нет: покупатель с товаром ждёт бесконечно, день не заканчивается; поставили кассу — обслужен (docs/14 §7.1)', () => {
  const game = quietOpen();
  game.balanceCents = 100_000_00;
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  const at = { col: checkout.col, row: checkout.row };
  game.openComputer();
  game.enterBuild('hall', null);
  game.build.cursor = { ...at };
  assert.equal(buildSell(game, game.build).ok, true);
  game.exitBuild();
  game.closeComputer();
  addToSlot(shelfOf(game), 0, 'bread', 2);
  const c = game.customers.spawn(game, game.hall);
  c.list = ['bread'];
  c.pending = ['bread'];
  game.day.minutes = 21 * 60 + 50;
  step(game, 20 * 60);
  assert.equal(c.state, 'to-checkout', 'ждёт кассу');
  assert.equal(c.basket.length, 1);
  assert.equal(game.endWorkDay().ok, false, 'день не закрывается');
  game.openComputer();
  game.enterBuild('hall', 'checkout');
  game.build.cursor = { ...at };
  assert.equal(buildInteract(game, game.build).ok, true);
  game.exitBuild();
  game.closeComputer();
  assert.ok(stepUntil(game, 120, () => c.state === 'at-register'));
  while (game.customers.serviceAt(c.checkoutId)) game.customers.scan(game, c.checkoutId);
  assert.ok(stepUntil(game, 120, () => game.customersInside === 0));
  assert.equal(game.endWorkDay().ok, true);
});

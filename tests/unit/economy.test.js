import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_RENT_CENTS, DAY_START_POINT, Game, RENT_PER_EXPANSION_CENTS, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { DAY_END_MINUTES, DAY_START_MINUTES, DAY_SUMMARY_SECONDS, DayCycle, formatClock } from '../../client/src/game/economy/day-cycle.js';
import { MAX_RETAIL_PERCENT, Market, markupPercent, nextPurchasePrice, parseDollars, parsePercent } from '../../client/src/game/economy/pricing.js';
import { DISCOUNT_PERCENTS, DiscountBook, discountLimit, discountedPrice } from '../../client/src/game/economy/discounts.js';
import { Ledger } from '../../client/src/game/economy/ledger.js';
import { MAX_LEVEL, Progression, levelForRevenue, levelThreshold } from '../../client/src/game/economy/progression.js';
import { sellFromSlot } from '../../client/src/game/economy/sales.js';
import { MAX_ORDER_BOXES, placeCartOrder, placeOrder } from '../../client/src/game/economy/orders.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { STARTING_BALANCE_CENTS } from '../../client/src/game/items/floor-items.js';
import { summaryLines } from '../../client/src/rendering/hud.js';

const idle = moveIntent({ x: 0, y: 0 });

/** Прогнать игру dt-шагами на seconds секунд. */
function run(game, seconds, dt = 0.5) {
  for (let t = 0; t < seconds; t += dt) game.update(dt, idle);
}

function shelfWith(game, productId, count) {
  const shelf = game.scenes.get(SCENE_ID.HALL).objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, productId, count);
  return shelf;
}

// ---------- День ----------

test('новый день: 08:00, магазин закрыт, время стоит', () => {
  const game = new Game();
  assert.equal(game.day.day, 1);
  assert.equal(formatClock(game.day.minutes), '08:00');
  assert.equal(game.day.isOpen, false);
  run(game, 30);
  assert.equal(formatClock(game.day.minutes), '08:00');
});

test('после «Начать рабочий день» 1 игровая минута = 1 секунда', () => {
  const game = new Game();
  assert.ok(game.startWorkDay().ok);
  assert.equal(game.day.isOpen, true);
  run(game, 60);
  assert.equal(formatClock(game.day.minutes), '09:00');
  assert.equal(game.startWorkDay().ok, false, 'второй раз начать нельзя');
});

test('в 22:00 время останавливается, магазин остаётся открытым', () => {
  const day = new DayCycle();
  day.start();
  day.update((DAY_END_MINUTES - DAY_START_MINUTES) + 500);
  assert.equal(day.minutes, DAY_END_MINUTES);
  assert.equal(day.afterHours, true);
  assert.equal(day.isOpen, true);
  day.update(100);
  assert.equal(formatClock(day.minutes), '22:00');
});

test('закончить рабочий день можно только после 22:00 и без покупателей', () => {
  const day = new DayCycle();
  assert.equal(day.endBlockReason(0), 'Рабочий день не начат');
  day.start();
  assert.equal(day.endBlockReason(0), 'Рабочий день идёт до 22:00');
  day.minutes = DAY_END_MINUTES;
  assert.equal(day.endBlockReason(3), 'В магазине есть покупатели');
  assert.equal(day.endBlockReason(0), '');
});

test('конец дня: аренда $200, 5 секунд итогов, затем день 2 в 08:00, игрок в торговом зале', () => {
  const game = new Game();
  game.startWorkDay();
  assert.equal(game.endWorkDay().ok, false, 'до 22:00 нельзя');
  game.day.minutes = DAY_END_MINUTES;
  const result = game.endWorkDay();
  assert.deepEqual(result, { ok: true, defeat: false });
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS - BASE_RENT_CENTS);
  assert.equal(game.daySummary.day, 1);
  assert.deepEqual(game.daySummary.stats.expenses, [{ category: 'rent', label: 'Аренда', cents: 10000 }]);
  assert.equal(game.day.isOpen, false, 'магазин закрыт');
  run(game, DAY_SUMMARY_SECONDS - 1);
  assert.equal(game.day.day, 1, 'итоги ещё на экране');
  run(game, 1.5);
  assert.equal(game.daySummary, null);
  assert.equal(game.day.day, 2);
  assert.equal(formatClock(game.day.minutes), '08:00');
  assert.equal(game.day.phase, 'closed');
  assert.equal(game.player.sceneId, DAY_START_POINT.sceneId);
  assert.equal(game.player.sceneId, SCENE_ID.HALL);
});

test('аренда растёт на $40 за каждое расширение', () => {
  const game = new Game();
  assert.equal(game.rentCents, 10000); // пользователь 2026-12-08
  game.expansions = 3;
  assert.equal(game.rentCents, BASE_RENT_CENTS + 3 * RENT_PER_EXPANSION_CENTS);
  assert.equal(game.rentCents, 22000);
});

test('не хватает денег на аренду — поражение, игра останавливается', () => {
  const game = new Game();
  game.balanceCents = BASE_RENT_CENTS - 1;
  game.startWorkDay();
  game.day.minutes = DAY_END_MINUTES;
  assert.deepEqual(game.endWorkDay(), { ok: true, defeat: true });
  assert.equal(game.defeat.reason, 'Не хватило денег на аренду');
  assert.equal(game.balanceCents, BASE_RENT_CENTS - 1, 'аренда не списана');
  assert.equal(game.day.phase, 'defeat');
  run(game, 10);
  assert.equal(game.day.day, 1);
});

test('ровно на аренду денег хватает: баланс $0 допустим', () => {
  const game = new Game();
  game.balanceCents = BASE_RENT_CENTS;
  game.startWorkDay();
  game.day.minutes = DAY_END_MINUTES;
  assert.deepEqual(game.endWorkDay(), { ok: true, defeat: false });
  assert.equal(game.balanceCents, 0);
});

// ---------- Цены ----------

test('закупочная цена: P × (1 + 0,01 + 0,0001 × N), без продаж не меняется, округление до цента', () => {
  assert.equal(nextPurchasePrice(100, 0), 100);
  assert.equal(nextPurchasePrice(100, 100), 102); // 100 × 1,02
  assert.equal(nextPurchasePrice(250, 10), 253); // 252,75 → 253
  assert.equal(nextPurchasePrice(150, 1), 152); // 151,515 → 152
});

test('розничная цена по умолчанию равна закупочной; ≤ 200% можно, выше — не покупают', () => {
  const market = new Market();
  assert.equal(market.retailPrice('bread'), market.purchasePrice('bread'));
  market.setRetailPercent(['bread'], MAX_RETAIL_PERCENT);
  assert.equal(market.retailPrice('bread'), 200);
  assert.equal(market.isRetailAllowed('bread'), true);
  market.setRetailPrice('bread', 201);
  assert.equal(market.isRetailAllowed('bread'), false);
  market.setRetailPercent(['bread', 'rice'], 195);
  assert.equal(market.retailPrice('bread'), 195);
  assert.equal(market.retailPrice('rice'), 293); // 150 × 1,95 = 292,5 → 293
});

test('пересчёт закупочной не меняет розничную; после роста цена может стать выше 200%', () => {
  const market = new Market();
  market.setRetailPercent(['bread'], 200);
  market.recordSale('bread', 100);
  market.recalcForNewDay();
  assert.equal(market.purchasePrice('bread'), 102);
  assert.equal(market.retailPrice('bread'), 200);
  assert.equal(market.isRetailAllowed('bread'), true); // 200 ≤ 204
  assert.equal(market.soldToday('bread'), 0);
  assert.equal(market.purchasePrice('rice'), 150, 'не продавался — не изменился');
});

test('заказ идёт по текущей закупочной цене, партия сохраняет себестоимость', () => {
  const game = new Game();
  game.market.recordSale('bread', 100);
  game.market.recalcForNewDay();
  const before = game.balanceCents;
  const result = placeOrder(game, 'bread', 1);
  assert.equal(result.costCents, 102 * 32);
  assert.equal(game.balanceCents, before - 102 * 32);
  assert.deepEqual(result.boxes[0].batches, [{ count: 32, unitCostCents: 102 }]);
  assert.deepEqual(game.ledger.dayStats().expenses, [{ category: 'purchases', label: 'Закупка товара', cents: 3264 }]);
});

// ---------- Скидки ----------

test('корзина: всё одной кнопкой по закупочной цене, коробки на улице', () => {
  const game = new Game();
  const before = game.balanceCents;
  const result = placeCartOrder(game, [{ productId: 'bread', boxes: 2 }, { productId: 'rice', boxes: 0 }, { productId: 'salt', boxes: 1 }]);
  assert.equal(result.ok, true);
  assert.equal(result.boxes, 3);
  const cost = (game.market.purchasePrice('bread') * 2 + game.market.purchasePrice('salt')) * 32;
  assert.equal(result.costCents, cost);
  assert.equal(game.balanceCents, before - cost);
  const street = (game.scenes.get(SCENE_ID.HALL).items ?? []).filter((i) => i.count > 0);
  assert.deepEqual(street.map((b) => b.productId).sort(), ['bread', 'bread', 'salt']);
});

test('корзина: не хватает на всю сумму — не покупается ничего; пустая и неверная отклоняются', () => {
  const game = new Game();
  game.balanceCents = game.market.purchasePrice('bread') * 32 * 2 - 1;
  const before = game.balanceCents;
  assert.deepEqual(placeCartOrder(game, [{ productId: 'bread', boxes: 1 }, { productId: 'bread', boxes: 1 }]), { ok: false, reason: 'Недостаточно средств' });
  assert.equal(game.balanceCents, before);
  assert.equal((game.scenes.get(SCENE_ID.HALL).items ?? []).length, 0);
  assert.equal(placeCartOrder(game, [{ productId: 'bread', boxes: 0 }]).reason, 'Корзина пуста');
  assert.equal(placeCartOrder(game, [{ productId: 'bread', boxes: MAX_ORDER_BOXES + 1 }]).reason, 'Неверное количество');
  assert.equal(placeCartOrder(game, [{ productId: 'nope', boxes: 1 }]).reason, 'Неизвестный товар');
});

test('ввод цены и процента: «1.5», «1,50», «$2»; наценка в процентах', () => {
  assert.equal(parseDollars('1.5'), 150);
  assert.equal(parseDollars('1,05'), 105);
  assert.equal(parseDollars('$2'), 200);
  assert.equal(parseDollars(' 0.99 '), 99);
  for (const bad of ['', '-1', '1.234', 'abc', '1.']) assert.equal(parseDollars(bad), null, bad);
  assert.equal(parsePercent('195'), 195);
  assert.equal(parsePercent('150,5%'), 150.5);
  assert.equal(parsePercent('-5'), null);
  assert.equal(markupPercent(195, 100), 195);
  assert.equal(markupPercent(100, 0), 0);
});

test('скидки: размеры 5–50%, лимит 3 (≤ 10 товаров) или 5, отменённую сегодня нельзя назначить снова', () => {
  assert.deepEqual(DISCOUNT_PERCENTS, [5, 10, 15, 20, 25, 50]);
  assert.equal(discountLimit(10), 3);
  assert.equal(discountLimit(11), 5);
  const book = new DiscountBook();
  assert.equal(book.apply('bread', 30, 5).ok, false);
  assert.ok(book.apply('bread', 50, 5).ok);
  assert.equal(book.apply('bread', 10, 5).ok, false, 'размер не меняется');
  assert.ok(book.apply('rice', 5, 5).ok);
  assert.ok(book.apply('salt', 5, 5).ok);
  assert.equal(book.apply('sugar', 5, 5).reason, 'Достигнут лимит скидок');
  assert.ok(book.apply('sugar', 5, 11).ok);
  assert.ok(book.cancel('bread').ok);
  assert.equal(book.apply('bread', 50, 11).reason, 'Скидку на этот товар сегодня уже отменили');
  book.newDay();
  assert.equal(book.active.size, 0);
  assert.ok(book.apply('bread', 50, 11).ok, 'на следующий день можно');
  assert.equal(discountedPrice(199, 50), 100); // 99,5 → 100
});

// ---------- Продажа ----------

test('продажа: выручка по розничной цене со скидкой, FIFO, учёт N и валовой выручки', () => {
  const game = new Game();
  const shelf = shelfWith(game, 'bread', 10);
  game.market.setRetailPercent(['bread'], 150);
  game.discounts.apply('bread', 10, 1);
  const before = game.balanceCents;
  const result = sellFromSlot(game, { shelf, slotIndex: 0, units: 3, commandId: 'c1' });
  assert.deepEqual(result, { ok: true, units: 3, revenueCents: 135 * 3, costCents: 300 });
  assert.equal(shelf.slots[0].count, 7);
  assert.equal(game.balanceCents, before + 405);
  assert.equal(game.ledger.grossRevenueCents, 405);
  assert.equal(game.market.soldToday('bread'), 3);
  assert.equal(game.ledger.dayStats().unitsSold, 3);
});

test('повтор команды продажи с тем же ID не продаёт второй раз', () => {
  const game = new Game();
  const shelf = shelfWith(game, 'bread', 10);
  const first = sellFromSlot(game, { shelf, slotIndex: 0, units: 2, commandId: 'same' });
  const again = sellFromSlot(game, { shelf, slotIndex: 0, units: 2, commandId: 'same' });
  assert.deepEqual(again, first);
  assert.equal(shelf.slots[0].count, 8);
  assert.equal(game.market.soldToday('bread'), 2);
});

test('продажа: товар дороже 200% и нехватка товара отклоняются, остаток не уходит в минус', () => {
  const game = new Game();
  const shelf = shelfWith(game, 'bread', 2);
  game.market.setRetailPrice('bread', 201);
  assert.equal(sellFromSlot(game, { shelf, slotIndex: 0, units: 1, commandId: 'a' }).ok, false);
  game.market.setRetailPrice('bread', 200);
  assert.equal(sellFromSlot(game, { shelf, slotIndex: 0, units: 3, commandId: 'b' }).reason, 'Недостаточно товара');
  assert.equal(shelf.slots[0].count, 2);
  assert.equal(sellFromSlot(game, { shelf, slotIndex: 0, units: 1, commandId: 'c' }).ok, true);
});

test('продажа ниже себестоимости разрешена', () => {
  const game = new Game();
  const shelf = shelfWith(game, 'bread', 4);
  game.market.setRetailPrice('bread', 10);
  const result = sellFromSlot(game, { shelf, slotIndex: 0, units: 4, commandId: 'x' });
  assert.equal(result.ok, true);
  assert.ok(result.revenueCents < result.costCents);
});

test('продажи прошлого дня поднимают закупочную цену в начале следующего', () => {
  const game = new Game();
  const shelf = shelfWith(game, 'bread', 16);
  game.startWorkDay();
  sellFromSlot(game, { shelf, slotIndex: 0, units: 10, commandId: 's' });
  assert.equal(game.market.purchasePrice('bread'), 100, 'внутри дня не меняется');
  game.day.minutes = DAY_END_MINUTES;
  game.endWorkDay();
  run(game, DAY_SUMMARY_SECONDS + 1);
  assert.equal(game.market.purchasePrice('bread'), 101); // 100 × 1,011 = 101,1 → 101
  assert.equal(game.market.purchasePrice('rice'), 150);
});

// ---------- Журнал и итоги ----------

test('итоги дня: выручка, расходы по статьям, прибыль, продано штук', () => {
  const ledger = new Ledger(100000);
  ledger.record('sales', 5000);
  ledger.unitsSoldToday = 12;
  ledger.record('boxes', 800);
  ledger.record('purchases', -3200);
  ledger.record('rent', -20000);
  const stats = ledger.dayStats();
  assert.equal(stats.revenueCents, 5000);
  assert.deepEqual(stats.expenses.map((e) => [e.label, e.cents]), [['Закупка товара', 3200], ['Аренда', 20000]]);
  assert.equal(stats.profitCents, 5000 + 800 - 3200 - 20000);
  assert.equal(stats.unitsSold, 12);
  assert.equal(ledger.grossRevenueCents, 5000, 'коробки — не выручка от покупателей');
  assert.throws(() => ledger.record('sales', 1.5));
  const lines = summaryLines(1, stats).map((l) => l.text);
  assert.deepEqual(lines, ['Итоги дня 1', 'Выручка: $50', 'Расходы:', '  Закупка товара: -$32', '  Аренда: -$200', 'Прибыль: -$174', 'Продано: 12 шт.']);
});

// ---------- Уровни ----------

test('уровни: первый — $10,000 выручки, каждый следующий на 20% дороже, максимум 100', () => {
  assert.equal(levelThreshold(1), 1_000_000);
  assert.equal(levelThreshold(2), 1_000_000 + 1_200_000);
  assert.equal(levelThreshold(3), 1_000_000 + 1_200_000 + 1_440_000);
  assert.equal(levelForRevenue(999_999), 0);
  assert.equal(levelForRevenue(1_000_000), 1);
  assert.equal(levelForRevenue(Number.MAX_SAFE_INTEGER), MAX_LEVEL);
});

test('несколько порогов за раз — все очки; выручка от продаж поднимает уровень', () => {
  const p = new Progression();
  assert.equal(p.update(levelThreshold(3)), 3);
  assert.deepEqual([p.level, p.points], [3, 3]);
  assert.equal(p.update(levelThreshold(3)), 0);

  const game = new Game();
  const shelf = shelfWith(game, 'bread', 16);
  game.market.setRetailPrice('bread', 1_000_000);
  game.market.entries.get('bread').purchasePriceCents = 1_000_000;
  sellFromSlot(game, { shelf, slotIndex: 0, units: 1, commandId: 'big' });
  assert.equal(game.progression.level, 1);
  assert.equal(game.progression.points, 1);
});

test('заказ: в магазине не больше 500 коробок; корзина — вся или ничего (S16а-1, пользователь 2026-12-08)', async () => {
  const { MAX_BOXES, BOX_LIMIT_REASON, boxesInWorld, placeCartOrder, placeOrder } = await import('../../client/src/game/economy/orders.js');
  const game = new Game();
  game.ledger.balanceCents = 1_000_000_00;
  const start = boxesInWorld(game);
  for (let left = MAX_BOXES - start; left > 0; left -= Math.min(99, left)) assert.ok(placeOrder(game, 'bread', Math.min(99, left)).ok);
  assert.equal(boxesInWorld(game), MAX_BOXES);
  const balance = game.balanceCents;
  assert.deepEqual(placeOrder(game, 'bread', 1), { ok: false, reason: BOX_LIMIT_REASON });
  assert.deepEqual(placeCartOrder(game, [{ productId: 'rice', boxes: 1 }]), { ok: false, reason: BOX_LIMIT_REASON });
  assert.equal(game.balanceCents, balance); // деньги не списаны
  game.carrying = game.hall.items.pop(); // коробка в руках тоже считается
  assert.equal(boxesInWorld(game), MAX_BOXES);
});

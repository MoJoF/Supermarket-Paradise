import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { createBox, dropItem, STARTING_BALANCE_CENTS } from '../../client/src/game/items/floor-items.js';
import {
  BOX_CAPACITY,
  DOUBLE_AFTER_SECONDS,
  TRANSFER_INTERVAL_SECONDS,
  TransferTimer,
  appendBatches,
  takeFifo,
} from '../../client/src/game/items/stock.js';
import { ORDER_DROP_POINT, orderCostCents, placeOrder } from '../../client/src/game/economy/orders.js';
import { CATEGORIES, PRODUCTS, canSellOn } from '../../client/src/game/data/products.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });

test('коробка вмещает 32 единицы', () => {
  assert.equal(BOX_CAPACITY, 32);
});

test('все 22 товара продаются на обычных и настенных стеллажах, и только на них', () => {
  assert.equal(PRODUCTS.length, 22);
  for (const p of PRODUCTS) {
    assert.ok(canSellOn(p.id, 'shelf-small'), p.id);
    assert.ok(canSellOn(p.id, 'wall-shelf'), p.id);
    assert.equal(canSellOn(p.id, 'veg-basket'), false);
    assert.ok(Number.isInteger(p.purchasePriceCents) && p.purchasePriceCents > 0, p.id);
  }
  assert.deepEqual(Object.keys(CATEGORIES), ['regular']);
});

test('FIFO: сначала расходуются старые партии', () => {
  const batches = [{ count: 3, unitCostCents: 100 }, { count: 5, unitCostCents: 120 }];
  assert.deepEqual(takeFifo(batches, 4), [{ count: 3, unitCostCents: 100 }, { count: 1, unitCostCents: 120 }]);
  assert.deepEqual(batches, [{ count: 4, unitCostCents: 120 }]);
  appendBatches(batches, [{ count: 2, unitCostCents: 120 }, { count: 1, unitCostCents: 90 }]);
  assert.deepEqual(batches, [{ count: 6, unitCostCents: 120 }, { count: 1, unitCostCents: 90 }]);
});

test('темп переноса: по 1 через интервал, после 2 секунд — по 2', () => {
  const timer = new TransferTimer(0);
  let total = 0;
  const perStep = [];
  for (let t = 0; t < 3; t += DT) {
    const u = timer.step(DT);
    total += u;
    if (u) perStep.push(u);
  }
  const onesBefore = Math.floor(DOUBLE_AFTER_SECONDS / TRANSFER_INTERVAL_SECONDS);
  assert.ok(perStep.slice(0, onesBefore).every((u) => u === 1), perStep.join());
  assert.ok(perStep.slice(onesBefore).every((u) => u === 2), perStep.join());
  assert.ok(total > perStep.length);
});

test('заказ: списывает деньги, коробки по 32 появляются на улице', () => {
  const game = new Game();
  const cost = orderCostCents(game, 'bread', 2);
  assert.equal(cost, 100 * 32 * 2);
  const result = placeOrder(game, 'bread', 2);
  assert.ok(result.ok);
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS - cost);
  const street = game.scenes.get(ORDER_DROP_POINT.sceneId);
  assert.equal(street.items.length, 2);
  for (const box of street.items) {
    assert.equal(box.productId, 'bread');
    assert.equal(box.count, 32);
    assert.deepEqual(box.batches, [{ count: 32, unitCostCents: 100 }]);
  }
});

test('заказ: недостаточно средств, неверные данные', () => {
  const game = new Game();
  game.balanceCents = 100;
  assert.equal(placeOrder(game, 'bread', 1).reason, 'Недостаточно средств');
  assert.equal(game.balanceCents, 100);
  assert.equal(placeOrder(game, 'nope', 1).reason, 'Неизвестный товар');
  assert.equal(placeOrder(game, 'bread', 0).reason, 'Неверное количество');
});

/** Игрок под стеллажом shelf-small (X 3–5, Y 3) с коробкой в руках. */
function atShelf(boxContents) {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 4, 4);
  const hall = game.scenes.get(SCENE_ID.HALL);
  const shelf = hall.objects.find((o) => o.type === 'shelf-small');
  game.carrying = createBox(game.objectIds, boxContents);
  game.update(DT, idle);
  return { game, hall, shelf };
}

const run = (game, intent, seconds) => {
  for (let t = 0; t < seconds - 1e-9; t += DT) game.update(DT, intent);
};

test('у стеллажа целью становится слот: ближайший к игроку, рамка у слота', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const target = game.interaction.hintTarget;
  assert.equal(target.slot.objectId, shelf.id);
  assert.ok([0, 1].includes(target.slot.index), 'верхний ряд выбирается первым');
  assert.equal(game.interaction.candidates.length, 6);
});

test('E с коробкой товара: в выбранный слот выкладывается всё, что помещается (16)', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const index = game.interaction.hintTarget.slot.index;
  const events = game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  assert.deepEqual(events.at(-1), { type: 'stock', targetId: `${shelf.id}#${index}`, count: 16 });
  assert.equal(shelf.slots[index].count, 16);
  assert.equal(game.carrying.count, 16);
  assert.deepEqual(shelf.slots[index].batches, [{ count: 16, unitCostCents: 100 }]);
  assert.deepEqual(game.popups.map((p) => p.text), ['+16']);
});

test('переключение слота и выкладка во второй слот', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const first = game.interaction.hintTarget.slot.index;
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  game.update(DT, idle);
  game.update(DT, { ...idle, switchDir: 1 });
  const second = game.interaction.hintTarget.slot.index;
  assert.notEqual(second, first);
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  assert.equal(shelf.slots[second].count, 16);
  assert.equal(game.carrying.count, 0);
});

test('в слот с другим товаром выложить нельзя: такой слот не является целью', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  Object.assign(shelf.slots[0], { productId: 'rice', count: 4, batches: [{ count: 4, unitCostCents: 150 }] });
  game.update(DT, idle);
  assert.ok(game.interaction.candidates.every((t) => t.slot.index !== 0));
});

// Забирает отдельная кнопка (R / X / □), пока зажата (решение пользователя 2026-12-07).
const take = { ...idle, takePressed: true, takeHeld: true };
const takeHold = { ...idle, takeHeld: true };

test('пустая коробка: удержание R забирает из выбранного слота по 1, после 2 с по 2', () => {
  const { game, shelf } = atShelf();
  Object.assign(shelf.slots[2], { productId: 'rice', count: 16, batches: [{ count: 16, unitCostCents: 150 }] });
  game.update(DT, idle);
  assert.equal(game.interaction.hintTarget.slot.index, 2);
  assert.deepEqual(game.interaction.hintTarget.actions, { put: false, take: true });
  game.update(DT, take);
  assert.equal(game.carrying.count, 1); // первый перенос сразу
  run(game, takeHold, 1.9);
  // Интервал 0,25 с (пользователь): за первые 2 с по 1 — 8 штук.
  const afterTwo = game.carrying.count;
  assert.ok(afterTwo >= 8 && afterTwo <= 9, `за 2 с: ${afterTwo}`);
  run(game, takeHold, 0.5);
  assert.ok(game.carrying.count - afterTwo >= 3, 'после 2 с по 2');
  assert.equal(game.carrying.productId, 'rice');
  assert.equal(game.carrying.count + shelf.slots[2].count, 16);
});

test('товар, положенный через addToSlot (как ?debug=stock), R переносит в коробку без потерь', () => {
  // Регрессия: слот без партий при сборе обнулялся, а коробка оставалась 0/32 — товар пропадал.
  const { game, shelf } = atShelf();
  assert.equal(addToSlot(shelf, 2, 'rice', 16), 16);
  assert.deepEqual(shelf.slots[2].batches, [{ count: 16, unitCostCents: 150 }]); // закупочная цена риса
  game.update(DT, idle);
  game.update(DT, take);
  run(game, takeHold, 1);
  assert.ok(game.carrying.count > 0, 'товар попал в коробку');
  assert.equal(game.carrying.productId, 'rice');
  assert.equal(game.carrying.count + shelf.slots[2].count, 16);
});

test('E с пустой коробкой у полки с товаром ничего не забирает', () => {
  const { game, shelf } = atShelf();
  Object.assign(shelf.slots[0], { productId: 'bread', count: 8, batches: [{ count: 8, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  run(game, { ...idle, interactHeld: true }, 1);
  assert.equal(game.carrying.count, 0);
  assert.equal(shelf.slots[0].count, 8);
});

test('сбор: отпустили R — остановился; слот опустел — «Слот пуст»', () => {
  const { game, shelf } = atShelf();
  Object.assign(shelf.slots[0], { productId: 'bread', count: 3, batches: [{ count: 3, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, take);
  run(game, idle, 1);
  assert.equal(game.carrying.count, 1);
  game.update(DT, take);
  run(game, takeHold, 2);
  assert.equal(shelf.slots[0].count, 0);
  assert.equal(game.carrying.count, 3);
  assert.equal(game.interaction.message?.text, 'Слот пуст');
});

test('сбор: коробка полная (32) — «Коробка полная»', () => {
  const { game, shelf } = atShelf();
  Object.assign(shelf.slots[0], { productId: 'bread', count: 16, batches: [{ count: 16, unitCostCents: 100 }] });
  Object.assign(shelf.slots[2], { productId: 'bread', count: 16, batches: [{ count: 16, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, take);
  for (let i = 0; i < 200 && game.transfer; i += 1) game.update(DT, takeHold);
  assert.equal(game.carrying.count, 16);
  // Переключаемся на слот 2 и добираем.
  game.update(DT, idle);
  for (let i = 0; i < 6 && game.interaction.hintTarget?.slot.index !== 2; i += 1) game.update(DT, { ...idle, switchDir: 1 });
  assert.equal(game.interaction.hintTarget.slot.index, 2);
  game.update(DT, take);
  for (let i = 0; i < 200 && game.transfer; i += 1) game.update(DT, takeHold);
  assert.equal(game.carrying.count, 32);
  assert.equal(game.interaction.message?.text, 'Коробка полная');
  // Полная коробка: R показывает причину.
  game.update(DT, idle);
  game.update(DT, take);
  assert.equal(game.interaction.message?.text, 'Коробка полная');
});

test('слот с тем же товаром: E — выложить, R — добрать в коробку', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 10, unitCostCents: 100 });
  Object.assign(shelf.slots[0], { productId: 'bread', count: 4, batches: [{ count: 4, unitCostCents: 100 }] });
  game.update(DT, idle);
  assert.equal(game.interaction.hintTarget.slot.index, 0);
  assert.deepEqual(game.interaction.hintTarget.actions, { put: true, take: true });
  // E — сразу выложить, даже если держать.
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  run(game, { ...idle, interactHeld: true }, 1);
  assert.equal(shelf.slots[0].count, 14);
  assert.equal(game.carrying.count, 0);
  // R с коробкой того же товара — добирает.
  Object.assign(game.carrying, { productId: 'bread', count: 2, batches: [{ count: 2, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, take);
  run(game, takeHold, 1);
  assert.ok(game.carrying.count > 2, `в коробке ${game.carrying.count}`);
  assert.equal(game.carrying.count + shelf.slots[0].count, 16);
});

test('R у свободной полки — «Слот пуст»; полка с чужим товаром не становится целью', () => {
  const { game, shelf } = atShelf({ productId: 'rice', count: 5, unitCostCents: 150 });
  Object.assign(shelf.slots[0], { productId: 'bread', count: 4, batches: [{ count: 4, unitCostCents: 100 }] });
  game.update(DT, idle);
  assert.ok(game.interaction.candidates.every((t) => t.slot?.index !== 0));
  game.update(DT, take);
  assert.equal(game.interaction.message?.text, 'Слот пуст');
  assert.equal(shelf.slots[0].count, 4);
  assert.equal(game.carrying.count, 5);
});

test('во время сбора игрок неподвижен', () => {
  const { game, shelf } = atShelf();
  Object.assign(shelf.slots[0], { productId: 'bread', count: 16, batches: [{ count: 16, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, take);
  const x = game.player.x;
  game.update(DT, { ...takeHold, move: { x: 1, y: 0 } });
  assert.equal(game.player.x, x);
});

test('Q только бросает: у стеллажа с пустой коробкой — коробка падает, товар не трогается', () => {
  const { game, hall, shelf } = atShelf();
  Object.assign(shelf.slots[0], { productId: 'bread', count: 8, batches: [{ count: 8, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, { ...idle, dropPressed: true, dropHeld: true });
  run(game, { ...idle, dropHeld: true }, 1);
  assert.equal(game.carrying, null);
  assert.equal(hall.items.length, 1);
  assert.equal(shelf.slots[0].count, 8);
});

test('полный слот с тем же товаром: короткое E ничего не забирает', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 5, unitCostCents: 100 });
  for (let i = 0; i < 6; i += 1) Object.assign(shelf.slots[i], { productId: 'bread', count: 16, batches: [{ count: 16, unitCostCents: 100 }] });
  game.update(DT, idle);
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  game.update(DT, idle);
  assert.equal(game.carrying.count, 5);
});

test('стеллаж пуст: E показывает причину', () => {
  const { game } = atShelf();
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  assert.equal(game.interaction.message?.text, 'Стеллаж пуст');
});

test('полный цикл: заказ → улица → взять → выложить на полку', () => {
  const game = new Game();
  placeOrder(game, 'sugar', 1);
  const hall = game.scenes.get(SCENE_ID.HALL);
  const box = hall.items[0];
  // Взять коробку на улице.
  game.player.placeAtTile(SCENE_ID.HALL, 21, 11);
  game.update(DT, idle);
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  assert.equal(game.carrying?.id, box.id);
  // К стеллажу и выложить одним нажатием.
  game.player.placeAtTile(SCENE_ID.HALL, 4, 4);
  game.update(DT, idle);
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  game.update(DT, idle);
  game.update(DT, { ...idle, switchDir: 1 }); // следующий слот
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  game.update(DT, idle);
  const shelf = hall.objects.find((o) => o.type === 'shelf-small');
  assert.equal(shelf.slots.filter((s) => s.productId === 'sugar').reduce((n, s) => n + s.count, 0), 32);
  assert.equal(game.carrying.count, 0);
});

test('настенный стеллаж: выкладка работает так же', () => {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 10, 3);
  const hall = game.scenes.get(SCENE_ID.HALL);
  const wall = hall.objects.find((o) => o.type === 'wall-shelf');
  game.carrying = createBox(game.objectIds, { productId: 'ketchup', count: 4, unitCostCents: 170 });
  game.update(DT, idle);
  assert.equal(game.interaction.hintTarget?.slot.objectId, wall.id);
  const index = game.interaction.hintTarget.slot.index;
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  assert.equal(wall.slots[index].count, 4);
});

test('без коробки стеллаж не является целью', () => {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 4, 4);
  game.update(DT, idle);
  assert.equal(game.interaction.selected, null);
  dropItem(game.scenes.get(SCENE_ID.HALL), createBox(game.objectIds), 0, 0);
});

test('выброс коробки показывает «+$8» у баланса, надпись исчезает через пару секунд', async () => {
  const { BALANCE_CHANGE_SECONDS } = await import('../../client/src/game/game.js');
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 17, 8);
  game.carrying = createBox(game.objectIds);
  game.update(DT, idle);
  game.update(DT, { ...idle, interactPressed: true, interactHeld: true });
  assert.deepEqual(game.balanceChanges.map((c) => c.cents), [800]);
  run(game, idle, BALANCE_CHANGE_SECONDS + 0.1);
  assert.deepEqual(game.balanceChanges, []);
});

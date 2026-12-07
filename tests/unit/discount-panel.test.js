// Скидки через компьютер (пользователь 2026-12-07: планшеты отменены, вкладка «Скидки»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../../client/src/game/game.js';
import { uniqueShelfProducts } from '../../client/src/game/economy/discounts.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { PRODUCTS } from '../../client/src/game/data/products.js';

/** Раскладывает count разных товаров по слотам торговых стеллажей зала. */
function stockDistinct(game, count) {
  const slots = game.hall.objects.filter((o) => o.slots).flatMap((o) => o.slots.map((_, i) => [o, i]));
  for (const [o] of slots) o.slots.forEach((s) => { s.count = 0; s.productId = null; s.batches = []; });
  for (let i = 0; i < count; i += 1) {
    const [shelf, index] = slots[i];
    addToSlot(shelf, index, PRODUCTS[i].id, 4);
  }
}

test('разные товары на полках: считаются по слотам с товаром, пустые и повторы — нет', () => {
  const game = new Game();
  stockDistinct(game, 3);
  assert.equal(uniqueShelfProducts(game.hall), 3);
  const shelf = game.hall.objects.find((o) => o.slots);
  addToSlot(shelf, shelf.slots.length - 1, PRODUCTS[0].id, 2); // тот же товар ещё в одном слоте
  assert.equal(uniqueShelfProducts(game.hall), 3);
});

test('скидки через компьютер: лимит 3 при ≤ 10 разных товарах на полках', () => {
  const game = new Game();
  stockDistinct(game, 4);
  assert.equal(game.discountLimit, 3);
  for (const p of PRODUCTS.slice(0, 3)) assert.ok(game.applyDiscount(p.id, 10).ok);
  const fourth = game.applyDiscount(PRODUCTS[3].id, 10);
  assert.equal(fourth.ok, false);
  assert.match(fourth.reason, /лимит/);
});

test('скидки через компьютер: отмена освобождает место, но этот товар сегодня снова нельзя', () => {
  const game = new Game();
  stockDistinct(game, 4);
  const id = PRODUCTS[0].id;
  assert.ok(game.applyDiscount(id, 20).ok);
  assert.equal(game.discounts.percentFor(id), 20);
  assert.equal(game.applyDiscount(id, 25).ok, false); // размер не меняется
  assert.ok(game.cancelDiscount(id).ok);
  assert.equal(game.discounts.percentFor(id), 0);
  assert.equal(game.applyDiscount(id, 20).ok, false);
  assert.ok(game.applyDiscount(PRODUCTS[1].id, 5).ok);
});

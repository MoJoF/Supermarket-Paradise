// Заказ товаров (docs/07 §8): коробки появляются на улице мгновенно, доставка бесплатная,
// лимита коробок на улице нет. Деньги списываются сразу. Заказ — корзиной во вкладке компьютера «Заказ»
// (пользователь 2026-12-07); полноценный интерфейс — этап 12.

import { getProduct } from '../data/products.js';
import { BOX_CAPACITY } from '../items/stock.js';
import { createBox, dropItem } from '../items/floor-items.js';

/**
 * Точка появления заказов на улице: тротуар у первого выхода (вход покупателей).
 * ВРЕМЕННО: место в docs не названо.
 */
export const ORDER_DROP_POINT = { sceneId: 'hall', x: 21 * 32 + 16, y: 11 * 32 + 24 };

/** Сколько коробок одного товара можно положить в корзину. ВРЕМЕННО: в docs лимита нет. */
export const MAX_ORDER_BOXES = 99;

/** Стоимость заказа в центах по текущей закупочной цене (docs/04 §3: внутри дня не меняется). */
export function orderCostCents(game, productId, boxes) {
  if (!getProduct(productId)) return null;
  return game.market.purchasePrice(productId) * BOX_CAPACITY * boxes;
}

/**
 * @param {import('../game.js').Game} game
 * @returns {{ ok: true, boxes: object[], costCents: number } | { ok: false, reason: string }}
 */
export function placeOrder(game, productId, boxes) {
  if (!Number.isInteger(boxes) || boxes <= 0) return { ok: false, reason: 'Неверное количество' };
  const cost = orderCostCents(game, productId, boxes);
  if (cost === null) return { ok: false, reason: 'Неизвестный товар' };
  if (game.balanceCents < cost) return { ok: false, reason: 'Недостаточно средств' };

  game.applyMoney('purchases', -cost);
  const scene = game.scenes.get(ORDER_DROP_POINT.sceneId);
  // Себестоимость партии — закупочная цена в момент заказа; дальше она не меняется (docs/04 §3).
  const unitCostCents = game.market.purchasePrice(productId);
  const created = [];
  for (let i = 0; i < boxes; i += 1) {
    const box = createBox(game.objectIds, { productId, count: BOX_CAPACITY, unitCostCents });
    created.push(dropItem(scene, box, ORDER_DROP_POINT.x, ORDER_DROP_POINT.y));
  }
  return { ok: true, boxes: created, costCents: cost };
}

/**
 * Корзина: несколько товаров одной кнопкой. Либо весь заказ, либо ничего — если на всю сумму
 * не хватает денег, не покупается ни одна коробка.
 * @param {{ productId: string, boxes: number }[]} lines  строки с нулём коробок пропускаются
 * @returns {{ ok: true, boxes: number, costCents: number } | { ok: false, reason: string }}
 */
export function placeCartOrder(game, lines) {
  const filled = lines.filter((line) => line.boxes !== 0);
  if (filled.length === 0) return { ok: false, reason: 'Корзина пуста' };
  let total = 0;
  let boxes = 0;
  for (const { productId, boxes: n } of filled) {
    if (!Number.isInteger(n) || n < 0 || n > MAX_ORDER_BOXES) return { ok: false, reason: 'Неверное количество' };
    const cost = orderCostCents(game, productId, n);
    if (cost === null) return { ok: false, reason: 'Неизвестный товар' };
    total += cost;
    boxes += n;
  }
  if (game.balanceCents < total) return { ok: false, reason: 'Недостаточно средств' };
  for (const { productId, boxes: n } of filled) placeOrder(game, productId, n);
  return { ok: true, boxes, costCents: total };
}

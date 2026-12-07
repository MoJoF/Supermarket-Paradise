// Заказ товаров (docs/07 §8): коробки появляются на улице мгновенно, доставка бесплатная,
// лимита коробок на улице нет. Деньги списываются сразу. Интерфейс заказа — компьютер (этап 12).

import { getProduct } from '../data/products.js';
import { BOX_CAPACITY } from '../items/stock.js';
import { createBox, dropItem } from '../items/floor-items.js';

/**
 * Точка появления заказов на улице: тротуар у первого выхода (вход покупателей).
 * ВРЕМЕННО: место в docs не названо.
 */
export const ORDER_DROP_POINT = { sceneId: 'hall', x: 21 * 32 + 16, y: 11 * 32 + 24 };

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

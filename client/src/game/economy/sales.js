// Продажа товара покупателю (docs/04 §3–5, §15).
//   sellFromSlot — продажа прямо со слота; sellItems — оплата корзины на кассе (этап 8: товар уже снят
//   с полки покупателем, здесь — деньги).
//
//   Цена — розничная цена товара со скидкой (если есть). Выше 200% закупочной товар не покупают.
//   Товар списывается со слота по FIFO, партии сохраняют себестоимость.
//   Продажа увеличивает баланс и валовую выручку, засчитывается в N для пересчёта закупочной цены
//   (скидочные — тоже). Повтор команды с тем же commandId не продаёт второй раз, а возвращает прежний результат.

import { removeFromSlot } from '../items/stock.js';
import { discountedPrice } from './discounts.js';

/**
 * @param {import('../game.js').Game} game
 * @param {{ shelf: object, slotIndex: number, units: number, commandId: string }} sale
 * @returns {{ ok: true, units: number, revenueCents: number, costCents: number } | { ok: false, reason: string }}
 */
export function sellFromSlot(game, { shelf, slotIndex, units, commandId }) {
  if (!commandId) return { ok: false, reason: 'Нет ID команды' };
  const done = game.processedCommands.get(commandId);
  if (done) return done;

  const result = sell(game, shelf, slotIndex, units);
  game.processedCommands.set(commandId, result);
  return result;
}

function sell(game, shelf, slotIndex, units) {
  const slot = shelf?.slots?.[slotIndex];
  if (!slot || slot.count === 0) return { ok: false, reason: 'Товара нет' };
  if (!Number.isInteger(units) || units <= 0) return { ok: false, reason: 'Неверное количество' };
  if (units > slot.count) return { ok: false, reason: 'Недостаточно товара' };
  const productId = slot.productId;
  if (!game.market.isRetailAllowed(productId)) return { ok: false, reason: 'Цена выше 200% закупочной' };

  const price = discountedPrice(game.market.retailPrice(productId), game.discounts.percentFor(productId));
  const batches = removeFromSlot(shelf, slotIndex, units);
  const costCents = batches.reduce((sum, b) => sum + b.count * b.unitCostCents, 0);
  const revenueCents = price * units;
  game.market.recordSale(productId, units);
  game.ledger.unitsSoldToday += units;
  game.ledger.unitsSoldTotal += units;
  game.applyMoney('sales', revenueCents);
  return { ok: true, units, revenueCents, costCents };
}

/**
 * Оплата корзины на кассе: цена — розничная со скидкой на момент оплаты; продажи засчитываются в N
 * (пересчёт закупочной цены) и в «продано штук».
 * @param {{ productId: string, unitCostCents: number }[]} items  по одной единице
 * @returns {{ revenueCents: number, costCents: number, units: number }}
 */
export function sellItems(game, items) {
  let revenueCents = 0;
  let costCents = 0;
  for (const item of items) {
    revenueCents += discountedPrice(game.market.retailPrice(item.productId), game.discounts.percentFor(item.productId));
    costCents += item.unitCostCents;
    game.market.recordSale(item.productId, 1);
  }
  game.ledger.unitsSoldToday += items.length;
  game.ledger.unitsSoldTotal += items.length;
  game.applyMoney('sales', revenueCents);
  return { revenueCents, costCents, units: items.length };
}

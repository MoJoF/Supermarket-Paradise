// Закупочные и розничные цены (docs/04 §3–4).
//
//   Закупочная цена пересчитывается раз в день, в начале нового дня, по продажам прошлого дня:
//     P_new = P_old × (1 + 0,01 + 0,0001 × N), N — продано единиц (скидочные продажи тоже считаются).
//     Если товар не продавался, цена не меняется. Результат округляется до цента (пользователь 2026-12-07).
//   Розничная цена задаётся игроком, одна на все стеллажи. По умолчанию равна закупочной
//   (пользователь 2026-12-07: «розничная цена = себестоимость»). При пересчёте закупочной не меняется.
//   Выше 200% текущей закупочной (включительно — можно) покупатели товар не покупают.
// Все суммы — в центах.

import { PRODUCTS } from '../data/products.js';

/** Максимальная розничная цена — 200% закупочной включительно. */
export const MAX_RETAIL_PERCENT = 200;

/**
 * Цена, которую ввёл игрок, в центах: «1.5», «1,50», «$2». Больше двух знаков после запятой,
 * отрицательные и пустые — null.
 */
export function parseDollars(text) {
  const match = /^\$?\s*(\d+)(?:[.,](\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'));
}

/** Процент, который ввёл игрок («195», «150,5»); неверный — null. */
export function parsePercent(text) {
  const match = /^(\d+)(?:[.,](\d+))?\s*%?$/.exec(String(text ?? '').trim());
  return match ? Number(`${match[1]}.${match[2] ?? '0'}`) : null;
}

/** Розничная цена в процентах от закупочной, с округлением до целого. */
export function markupPercent(retailCents, purchaseCents) {
  return purchaseCents > 0 ? Math.round((retailCents * 100) / purchaseCents) : 0;
}

/** Новая закупочная цена после дня, в котором продано sold единиц. */
export function nextPurchasePrice(priceCents, sold) {
  if (sold <= 0) return priceCents;
  return Math.round(priceCents * (1 + 0.01 + 0.0001 * sold));
}

export class Market {
  constructor() {
    /** @type {Map<string, { purchasePriceCents: number, retailPriceCents: number, soldToday: number }>} */
    this.entries = new Map(
      PRODUCTS.map((p) => [p.id, { purchasePriceCents: p.purchasePriceCents, retailPriceCents: p.purchasePriceCents, soldToday: 0 }]),
    );
  }

  #entry(productId) {
    const entry = this.entries.get(productId);
    if (!entry) throw new Error(`Неизвестный товар: ${productId}`);
    return entry;
  }

  purchasePrice(productId) {
    return this.#entry(productId).purchasePriceCents;
  }

  retailPrice(productId) {
    return this.#entry(productId).retailPriceCents;
  }

  soldToday(productId) {
    return this.#entry(productId).soldToday;
  }

  /** Покупатели берут товар, только если розничная цена ≤ 200% закупочной. */
  isRetailAllowed(productId) {
    const e = this.#entry(productId);
    return e.retailPriceCents * 100 <= e.purchasePriceCents * MAX_RETAIL_PERCENT;
  }

  /** Розничная цена игрока. Цену выше 200% поставить можно — товар просто не будут покупать. */
  setRetailPrice(productId, cents) {
    if (!Number.isInteger(cents) || cents < 0) return { ok: false, reason: 'Неверная цена' };
    this.#entry(productId).retailPriceCents = cents;
    return { ok: true };
  }

  /** Массовая установка: процент от текущей закупочной цены (docs/04 §4), с округлением до цента. */
  setRetailPercent(productIds, percent) {
    if (!(percent >= 0)) return { ok: false, reason: 'Неверный процент' };
    for (const id of productIds) {
      const e = this.#entry(id);
      e.retailPriceCents = Math.round((e.purchasePriceCents * percent) / 100);
    }
    return { ok: true };
  }

  recordSale(productId, units) {
    this.#entry(productId).soldToday += units;
  }

  /** Начало нового дня: пересчёт закупочных цен по продажам прошлого дня, обнуление счётчиков. */
  recalcForNewDay() {
    for (const e of this.entries.values()) {
      e.purchasePriceCents = nextPurchasePrice(e.purchasePriceCents, e.soldToday);
      e.soldToday = 0;
    }
  }
}

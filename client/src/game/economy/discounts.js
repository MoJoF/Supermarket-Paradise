// Скидки (docs/04 §5, TESTING_PLAN §9.3).
//
//   Размеры: 5, 10, 15, 20, 25, 50 %. Скидка действует на все стеллажи с товаром до конца игрового дня.
//   Размер после назначения не меняется. Досрочно отменённую скидку нельзя назначить этому товару в тот же день.
//   Лимит: не больше 3 товаров со скидкой, если уникальных товаров в магазине ≤ 10, иначе не больше 5.
//   Назначаются во вкладке компьютера «Скидки» (решение пользователя 2026-12-07: планшеты отменены).
//
// Подтверждено пользователем 2026-12-07: «уникальные товары в магазине» — разные товары на торговых стеллажах.

export const DISCOUNT_PERCENTS = Object.freeze([5, 10, 15, 20, 25, 50]);

/** Сколько товаров одновременно может быть со скидкой. */
export function discountLimit(uniqueProducts) {
  return uniqueProducts <= 10 ? 3 : 5;
}

/**
 * Сколько разных товаров лежит на торговых стеллажах (слоты с товаром), для лимита скидок.
 * @param {{ objects: { slots?: { productId: string | null, count: number }[] }[] }} hall  торговый зал
 */
export function uniqueShelfProducts(hall) {
  const ids = new Set();
  for (const object of hall.objects) {
    for (const slot of object.slots ?? []) {
      if (slot.count > 0 && slot.productId) ids.add(slot.productId);
    }
  }
  return ids.size;
}

/** Цена со скидкой, округлённая до цента. */
export function discountedPrice(retailCents, percent) {
  return Math.round((retailCents * (100 - percent)) / 100);
}

export class DiscountBook {
  constructor() {
    /** @type {Map<string, number>} товар → процент */
    this.active = new Map();
    /** Товары, у которых скидку сегодня отменили досрочно. */
    this.cancelledToday = new Set();
  }

  percentFor(productId) {
    return this.active.get(productId) ?? 0;
  }

  /** @param {number} uniqueProducts  разных товаров на торговых стеллажах */
  apply(productId, percent, uniqueProducts) {
    if (!DISCOUNT_PERCENTS.includes(percent)) return { ok: false, reason: 'Недопустимый размер скидки' };
    if (this.active.has(productId)) return { ok: false, reason: 'Скидка уже назначена' };
    if (this.cancelledToday.has(productId)) return { ok: false, reason: 'Скидку на этот товар сегодня уже отменили' };
    if (this.active.size >= discountLimit(uniqueProducts)) return { ok: false, reason: 'Достигнут лимит скидок' };
    this.active.set(productId, percent);
    return { ok: true };
  }

  cancel(productId) {
    if (!this.active.delete(productId)) return { ok: false, reason: 'Скидки нет' };
    this.cancelledToday.add(productId);
    return { ok: true };
  }

  /** Новый день: скидки прошлого дня закончились. */
  newDay() {
    this.active.clear();
    this.cancelledToday.clear();
  }
}

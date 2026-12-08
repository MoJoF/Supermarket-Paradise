// Репутация магазина (этап 10в; docs/04 §7, docs/05 §13, docs/15 §4, TESTING_PLAN §13, QA_CHECKLIST §11).
// Чистая логика без DOM и Canvas.
//
// Решения пользователя 2026-12-07:
//   - раз в игровой час — проверка; снимается штраф только за самую сильную причину;
//   - штрафы: очередь −4, грязь −3, высокие цены −3;
//   - при равной силе — приоритет: очередь → грязь → цены;
//   - когда причина считается проблемой («мягко»):
//       очередь   — в момент проверки кто-то ждёт у кассы дольше 60 игровых минут (S16г-5а, было 15);
//       грязь     — в момент проверки в зале 3 пятна и больше;
//       цены      — за час кто-то не купил товар из-за цены выше 200% закупочной;
//     исправленное до проверки не считается (пятна убраны, покупатель из очереди оплатил);
//   - восстановление в конце дня, если за день не было ни одного штрафа: +2 при репутации ниже 50, иначе +1.
//
// Нет товара (решения пользователя 2026-12-08, заменяют ежечасный штраф −5):
//   - покупатель не нашёл товар — уведомление сразу, товар попадает в список отсутствующих (missing);
//   - товар выставили на полку зала — он сразу убирается из списка (снова кончится и на него пожалуются — вернётся);
//   - в конце рабочего дня −1 за каждый товар списка; такой штраф тоже отменяет восстановление за день;
//   - после закрытия дня список очищается;
//   - только товары, у которых есть место на полке зала (слот с этим товаром или закреплённый за ним, S16г-4а):
//     товар, который магазин не продаёт, в список не попадает; место убрали за день — товар уходит из списка.
//   Список виден в компьютере, во вкладке «Заказ».
// Кражи репутацию не снижают (docs/05 §9). Поломки оборудования — когда появится оборудование (этап 11).

import { dirtOf } from '../cleaning/dirt.js';

export const REPUTATION_MIN = 0;
export const REPUTATION_MAX = 100;
/** Начальная репутация (docs/01). */
export const REPUTATION_START = 100;

/** Причины в порядке приоритета при равной силе (пользователь 2026-12-07). */
export const REASONS = Object.freeze(['queue', 'dirt', 'price']);

/** Штраф за час по причине (пользователь 2026-12-07; docs/15 §4: «серьёзная проблема −3…5»). */
export const PENALTY = Object.freeze({ queue: 4, dirt: 3, price: 3 });

/** Штраф в конце дня за каждый отсутствующий товар (пользователь 2026-12-08). */
export const MISSING_PENALTY = 1;

/** Текст причины в уведомлении. */
export const REASON_TEXT = Object.freeze({
  missing: 'нет товара',
  queue: 'очередь',
  dirt: 'грязь',
  price: 'высокие цены',
});

/** Очередь — проблема, если кто-то ждёт у кассы дольше этого (игровые минуты). */
export const QUEUE_WAIT_MINUTES = 60;
/** Грязь — проблема, если в зале столько пятен и больше. */
export const DIRT_SPOTS = 3;

/** Восстановление в конце дня без штрафов: ниже порога — больше. */
export const RECOVERY_LOW_THRESHOLD = 50;
export const RECOVERY_LOW = 2;
export const RECOVERY_HIGH = 1;

/** Сколько секунд у шкалы видна надпись «−5» / «+1». Как у баланса. */
export const REPUTATION_CHANGE_SECONDS = 2;

const clamp = (v) => Math.max(REPUTATION_MIN, Math.min(REPUTATION_MAX, v));

/** Восстановление за день без штрафов. */
export function recoveryFor(value) {
  return value < RECOVERY_LOW_THRESHOLD ? RECOVERY_LOW : RECOVERY_HIGH;
}

/** Самая сильная причина; при равной силе — по приоритету. @returns {string | null} */
export function strongestReason(reasons) {
  let best = null;
  for (const reason of REASONS) {
    if (!reasons.has(reason)) continue;
    if (best === null || PENALTY[reason] > PENALTY[best]) best = reason;
  }
  return best;
}

/** Товар лежит хотя бы на одной полке зала. */
export function onHallShelves(hall, productId) {
  return hall.objects.some((o) => o.slots?.some((s) => s.productId === productId && s.count > 0));
}

/** У товара есть место на полке зала: слот с ним или закреплённый за ним (S16г-4а). */
export function hasHallSlot(hall, productId) {
  return hall.objects.some((o) => o.slots?.some((s) => s.productId === productId || s.assignedProductId === productId));
}

/** Покупатели, которые ждут у кассы дольше порога. */
export function longWaiting(customers, minutes) {
  return customers.filter(
    (c) => (c.state === 'queued' || c.state === 'at-register') && c.queuedAt != null && minutes - c.queuedAt > QUEUE_WAIT_MINUTES,
  );
}

export class Reputation {
  constructor(value = REPUTATION_START) {
    this.value = clamp(value);
    /** Причины-события за текущий час (цены). */
    this.hourEvents = new Set();
    /** Час последней проверки (целые часы от полуночи). */
    this.checkedHour = null;
    /** За этот рабочий день уже был штраф — восстановления не будет. */
    this.penalizedToday = false;
    /** Репутация в начале рабочего дня (итоги дня показывают изменение за день). */
    this.dayStartValue = this.value;
    /** Отсутствующие товары, на которые жаловались покупатели за день (id товаров). */
    this.missing = new Set();
    /** Изменения для надписи у шкалы. Только отображение. */
    this.changes = [];
  }

  /** Событие за час: 'price'. */
  note(reason) {
    this.hourEvents.add(reason);
  }

  /** Покупатель не нашёл товар на полках. */
  noteMissing(productId) {
    this.missing.add(productId);
  }

  /** Начало рабочего дня: счёт часов с текущего времени, событий нет. */
  startDay(minutes) {
    this.checkedHour = Math.floor(minutes / 60);
    this.dayStartValue = this.value;
    this.hourEvents.clear();
    this.missing.clear();
    this.penalizedToday = false;
  }

  /** Причины, которые есть в момент проверки. */
  problems(game) {
    const reasons = new Set(this.hourEvents);
    if (longWaiting(game.customers.customers, game.day.minutes).length > 0) reasons.add('queue');
    if (dirtOf(game.hall).length >= DIRT_SPOTS) reasons.add('dirt');
    return reasons;
  }

  /**
   * Каждый шаг рабочего дня: наступил новый игровой час — проверка и штраф за самую сильную причину.
   * @returns {{ reason: string, amount: number } | null}
   */
  update(dt, game) {
    for (const c of this.changes) c.remaining -= dt;
    this.changes = this.changes.filter((c) => c.remaining > 0);
    // Выставленный на полку зала товар больше не отсутствует.
    // Места на полке зала у товара больше нет — магазин его не продаёт, штрафа нет (S16г-4а).
    for (const productId of this.missing) {
      if (onHallShelves(game.hall, productId) || !hasHallSlot(game.hall, productId)) this.missing.delete(productId);
    }
    if (!game.day.isOpen || this.checkedHour === null) return null;
    const hour = Math.floor(game.day.minutes / 60);
    if (hour <= this.checkedHour) return null;
    this.checkedHour = hour;
    const reason = strongestReason(this.problems(game));
    this.hourEvents.clear();
    if (!reason) return null;
    this.penalizedToday = true;
    const amount = this.change(-PENALTY[reason]);
    return { reason, amount };
  }

  /**
   * Конец дня: −1 за каждый отсутствующий товар; без штрафов за день — восстановление (и от 0).
   * @returns {{ missing: number, missingAmount: number, recovery: number }}  missing — товаров в списке,
   *   missingAmount и recovery — фактические изменения
   */
  endDay() {
    this.checkedHour = null;
    this.hourEvents.clear();
    const missing = this.missing.size;
    this.missing.clear();
    let missingAmount = 0;
    if (missing > 0) {
      this.penalizedToday = true;
      missingAmount = this.change(-MISSING_PENALTY * missing);
    }
    const recovery = this.penalizedToday ? 0 : this.change(recoveryFor(this.value));
    return { missing, missingAmount, recovery };
  }

  /** @returns {number} фактическое изменение с учётом границ 0–100 */
  change(delta) {
    const before = this.value;
    this.value = clamp(this.value + delta);
    const actual = this.value - before;
    if (actual !== 0) this.changes.push({ delta: actual, remaining: REPUTATION_CHANGE_SECONDS });
    return actual;
  }
}

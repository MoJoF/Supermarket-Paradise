// Репутация магазина (этап 10в; docs/04 §7, docs/05 §13, docs/15 §4, TESTING_PLAN §13, QA_CHECKLIST §11).
// Чистая логика без DOM и Canvas.
//
// Решения пользователя 2026-12-07:
//   - раз в игровой час — проверка; снимается штраф только за самую сильную причину;
//   - штрафы: нет товара −5, очередь −4, грязь −3, высокие цены −3;
//   - при равной силе — приоритет: товар → очередь → грязь → цены;
//   - когда причина считается проблемой («мягко»):
//       нет товара — за час хоть один покупатель не нашёл больше половины своего списка;
//       очередь   — в момент проверки кто-то ждёт у кассы дольше 15 игровых минут;
//       грязь     — в момент проверки в зале 3 пятна и больше;
//       цены      — за час кто-то не купил товар из-за цены выше 200% закупочной;
//     исправленное до проверки не считается (пятна убраны, покупатель из очереди оплатил);
//   - восстановление в конце дня, если за день не было ни одного штрафа: +2 при репутации ниже 50, иначе +1.
// Кражи репутацию не снижают (docs/05 §9). Поломки оборудования — когда появится оборудование (этап 11).

import { dirtOf } from '../cleaning/dirt.js';

export const REPUTATION_MIN = 0;
export const REPUTATION_MAX = 100;
/** Начальная репутация (docs/01). */
export const REPUTATION_START = 100;

/** Причины в порядке приоритета при равной силе (пользователь 2026-12-07). */
export const REASONS = Object.freeze(['missing', 'queue', 'dirt', 'price']);

/** Штраф за час по причине (пользователь 2026-12-07; docs/15 §4: «серьёзная проблема −3…5»). */
export const PENALTY = Object.freeze({ missing: 5, queue: 4, dirt: 3, price: 3 });

/** Текст причины в уведомлении. */
export const REASON_TEXT = Object.freeze({
  missing: 'нет товара',
  queue: 'очередь',
  dirt: 'грязь',
  price: 'высокие цены',
});

/** Очередь — проблема, если кто-то ждёт у кассы дольше этого (игровые минуты). */
export const QUEUE_WAIT_MINUTES = 15;
/** Грязь — проблема, если в зале столько пятен и больше. */
export const DIRT_SPOTS = 3;
/** Нет товара — проблема, если покупатель не нашёл больше этой доли своего списка. */
export const MISSING_SHARE = 0.5;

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

/** Покупатель не нашёл больше половины списка. */
export function missedTooMuch(customer) {
  return customer.list.length > 0 && customer.skipped.length > customer.list.length * MISSING_SHARE;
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
    /** Причины-события за текущий час (нет товара, цены). */
    this.hourEvents = new Set();
    /** Час последней проверки (целые часы от полуночи). */
    this.checkedHour = null;
    /** За этот рабочий день уже был штраф — восстановления не будет. */
    this.penalizedToday = false;
    /** Репутация в начале рабочего дня (итоги дня показывают изменение за день). */
    this.dayStartValue = this.value;
    /** Изменения для надписи у шкалы. Только отображение. */
    this.changes = [];
  }

  /** Событие за час: 'missing' или 'price'. */
  note(reason) {
    this.hourEvents.add(reason);
  }

  /** Начало рабочего дня: счёт часов с текущего времени, событий нет. */
  startDay(minutes) {
    this.checkedHour = Math.floor(minutes / 60);
    this.dayStartValue = this.value;
    this.hourEvents.clear();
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

  /** Конец дня: без штрафов — восстановление (и от 0). @returns {number} на сколько изменилась */
  endDay() {
    this.checkedHour = null;
    this.hourEvents.clear();
    if (this.penalizedToday) return 0;
    return this.change(recoveryFor(this.value));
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

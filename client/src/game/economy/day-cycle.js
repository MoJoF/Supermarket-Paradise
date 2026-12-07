// Игровой день (docs/04 §1, решения пользователя 2026-12-07).
//
//   08:00 — магазин закрыт, время стоит. Рабочий день начинает игрок кнопкой «Начать рабочий день»
//           (компьютер, вкладка «Рабочий день»).
//   Открыто — 1 игровая минута = 1 реальная секунда.
//   22:00 — время останавливается (пользователь: «после 22:00 время не идёт»), новые покупатели не создаются.
//           Магазин остаётся открытым: игрок может пополнить полки, убрать в зале и т. д.
//   Конец дня (= закрытие магазина) — кнопка «Закончить рабочий день», только после 22:00
//           и когда в магазине нет покупателей.
//   Итоги дня видны 5 секунд, затем начинается следующий день.
// Чистая логика без DOM и Canvas.

/** 08:00 в игровых минутах от полуночи. */
export const DAY_START_MINUTES = 8 * 60;
/** 22:00 в игровых минутах от полуночи. */
export const DAY_END_MINUTES = 22 * 60;
/** 1 игровая минута = 1 реальная секунда (docs/04 §1). */
export const GAME_MINUTES_PER_SECOND = 1;
/** Сколько секунд видны итоги дня (пользователь, 2026-12-07). */
export const DAY_SUMMARY_SECONDS = 5;

/** @typedef {'closed' | 'open' | 'summary' | 'defeat'} DayPhase */

export class DayCycle {
  constructor({ day = 1, minutes = DAY_START_MINUTES } = {}) {
    this.day = day;
    /** Игровое время, минуты от полуночи (дробные: время идёт плавно). */
    this.minutes = minutes;
    /** @type {DayPhase} */
    this.phase = 'closed';
  }

  /** Статус для HUD: «ОТКРЫТ» — от начала до конца рабочего дня, включая время после 22:00. */
  get isOpen() {
    return this.phase === 'open';
  }

  /** Наступило 22:00: новые покупатели не создаются, время стоит. */
  get afterHours() {
    return this.minutes >= DAY_END_MINUTES;
  }

  update(dt) {
    if (this.phase !== 'open') return;
    this.minutes = Math.min(DAY_END_MINUTES, this.minutes + dt * GAME_MINUTES_PER_SECOND);
  }

  /** @returns {string} причина, по которой начать день нельзя, или '' */
  startBlockReason() {
    if (this.phase === 'open') return 'Рабочий день уже идёт';
    if (this.phase !== 'closed') return 'Дождитесь начала следующего дня';
    return '';
  }

  /**
   * @param {number} customersInside  покупатели внутри магазина (этап 8; до него всегда 0)
   * @returns {string} причина, по которой закончить день нельзя, или ''
   */
  endBlockReason(customersInside) {
    if (this.phase !== 'open') return 'Рабочий день не начат';
    if (!this.afterHours) return 'Рабочий день идёт до 22:00';
    if (customersInside > 0) return 'В магазине есть покупатели';
    return '';
  }

  start() {
    const reason = this.startBlockReason();
    if (reason) return { ok: false, reason };
    this.phase = 'open';
    return { ok: true };
  }

  /** Следующий день: 08:00, магазин закрыт. */
  nextDay() {
    this.day += 1;
    this.minutes = DAY_START_MINUTES;
    this.phase = 'closed';
  }
}

/** «08:00» — 24-часовой формат (docs/09 §2). */
export function formatClock(minutes) {
  const whole = Math.floor(minutes);
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

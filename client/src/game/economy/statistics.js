// Статистика магазина для вкладки компьютера «Финансы и статистика» (этап 12г, решения пользователя 2026-12-07):
// итоги прошлых дней и показатели за всё время. Деньги за сегодня — в журнале (ledger.js).
// Чистая логика без DOM. Хранится в памяти; в сохранение войдёт на этапе 13.

/** Сколько прошлых дней показывать в таблице. */
export const RECENT_DAYS = 7;

export class ShopStats {
  constructor() {
    /** Итоги закрытых дней, по порядку: { day, revenueCents, expensesCents, profitCents, unitsSold, customers, reputation } */
    this.history = [];
    /** Обслужено покупателей (оплатили на кассе) — всего и сегодня. */
    this.customersServed = 0;
    this.servedToday = 0;
    /** Задержано воров (игроком и охранниками). */
    this.thievesCaught = 0;
    // Счётчики для достижений (docs/12; список — пользователь 2026-12-07). Действия сотрудников засчитываются.
    this.staffHired = 0;
    this.dirtCleaned = 0;
    this.boxesTrashed = 0;
    this.discountsApplied = 0;
  }

  customerServed() {
    this.customersServed += 1;
    this.servedToday += 1;
  }

  thiefCaught() {
    this.thievesCaught += 1;
  }

  /**
   * Конец рабочего дня: итоги дня — в историю.
   * @param {{ day: number, stats: { revenueCents: number, expensesCents: number, profitCents: number, unitsSold: number }, reputation: number }} summary
   */
  closeDay({ day, stats, reputation }) {
    this.history.push({
      day,
      revenueCents: stats.revenueCents,
      expensesCents: stats.expensesCents,
      profitCents: stats.profitCents,
      unitsSold: stats.unitsSold,
      customers: this.servedToday,
      reputation,
    });
  }

  newDay() {
    this.servedToday = 0;
  }

  /** Последние дни, новые сверху. */
  recentDays(count = RECENT_DAYS) {
    return this.history.slice(-count).reverse();
  }

  /** Лучшая прибыль за один закрытый день, в центах (0, если дней не было). */
  get bestDayProfitCents() {
    return this.history.reduce((best, d) => Math.max(best, d.profitCents), 0);
  }

  /** Лучшая репутация на конец закрытого дня. */
  get bestDayReputation() {
    return this.history.reduce((best, d) => Math.max(best, d.reputation), 0);
  }

  /** Закрытых рабочих дней. */
  get daysWorked() {
    return this.history.length;
  }
}

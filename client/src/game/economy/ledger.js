// Журнал денег магазина: баланс и все изменения с причиной (docs/04 §2).
// Из него строятся итоги дня (пользователь 2026-12-07: выручка, расходы по статьям, прибыль, продано штук)
// и валовая выручка для уровней развития (только продажи покупателям, закупки не вычитаются).
// Суммы — в центах.

/** Статьи: доходы (+) и расходы (−). Подписи — для итогов дня. */
export const LEDGER_CATEGORY = Object.freeze({
  sales: 'Выручка',
  boxes: 'Пустые коробки',
  returns: 'Возврат украденного',
  equipmentSale: 'Продажа оборудования',
  purchases: 'Закупка товара',
  rent: 'Аренда',
  salaries: 'Зарплаты',
  hiring: 'Найм',
  equipment: 'Оборудование',
  expansion: 'Расширение',
});

export class Ledger {
  constructor(balanceCents) {
    this.balanceCents = balanceCents;
    /** Валовая выручка за всё время (для уровней). */
    this.grossRevenueCents = 0;
    /** Продано штук за всё время (вкладка «Финансы и статистика»). */
    this.unitsSoldTotal = 0;
    this.#resetDay();
  }

  #resetDay() {
    /** @type {Map<string, number>} статья → сумма за день (доход +, расход −) */
    this.today = new Map();
    this.unitsSoldToday = 0;
  }

  /**
   * @param {keyof typeof LEDGER_CATEGORY} category
   * @param {number} cents  доход > 0, расход < 0
   */
  record(category, cents) {
    if (!(category in LEDGER_CATEGORY)) throw new Error(`Неизвестная статья: ${category}`);
    if (!Number.isInteger(cents)) throw new Error(`Сумма должна быть в целых центах: ${cents}`);
    this.balanceCents += cents;
    this.today.set(category, (this.today.get(category) ?? 0) + cents);
    if (category === 'sales') this.grossRevenueCents += cents;
  }

  canAfford(cents) {
    return this.balanceCents >= cents;
  }

  /** Итоги текущего дня. */
  dayStats() {
    const expenses = [];
    let incomeCents = 0;
    let expensesCents = 0;
    for (const [category, cents] of this.today) {
      if (cents < 0) {
        expenses.push({ category, label: LEDGER_CATEGORY[category], cents: -cents });
        expensesCents -= cents;
      } else incomeCents += cents;
    }
    return {
      revenueCents: this.today.get('sales') ?? 0,
      incomeCents,
      expenses,
      expensesCents,
      profitCents: incomeCents - expensesCents,
      unitsSold: this.unitsSoldToday,
    };
  }

  newDay() {
    this.#resetDay();
  }
}

// Уровни развития (docs/04 §13).
//
//   Уровень растёт автоматически по накопленной валовой выручке. Максимум — 100, за каждый уровень 1 очко.
//   Первый уровень — $10,000 выручки (пользователь 2026-12-07). Каждый следующий стоит на 20% больше
//   предыдущего (docs/04: «примерно на 20%»).
// Подтверждено пользователем 2026-12-07: стоимость уровня — дополнительная выручка сверх предыдущего порога
// (порог 2-го уровня = $10,000 + $12,000 = $22,000); стоимость округляется до цента.

export const MAX_LEVEL = 100;
export const FIRST_LEVEL_COST_CENTS = 10_000 * 100;
export const LEVEL_COST_GROWTH = 1.2;

/** Накопленная выручка, нужная для уровня level (1…100), в центах. */
const THRESHOLDS = (() => {
  const list = [0];
  let cost = FIRST_LEVEL_COST_CENTS;
  for (let level = 1; level <= MAX_LEVEL; level += 1) {
    list.push(list[level - 1] + Math.round(cost));
    cost *= LEVEL_COST_GROWTH;
  }
  return list;
})();

export function levelThreshold(level) {
  return THRESHOLDS[level];
}

/** Уровень при накопленной валовой выручке. */
export function levelForRevenue(grossRevenueCents) {
  let level = 0;
  while (level < MAX_LEVEL && grossRevenueCents >= THRESHOLDS[level + 1]) level += 1;
  return level;
}

export class Progression {
  constructor() {
    this.level = 0;
    /** Очки развития: 1 за уровень; тратятся на улучшения (эффекты и цены улучшений не заданы). */
    this.points = 0;
  }

  /**
   * Проверка после роста выручки: за несколько порогов сразу — все очки.
   * @returns {number} сколько уровней получено
   */
  update(grossRevenueCents) {
    const level = levelForRevenue(grossRevenueCents);
    const gained = level - this.level;
    if (gained > 0) {
      this.level = level;
      this.points += gained;
    }
    return Math.max(0, gained);
  }
}

// Дневной поток покупателей (docs/04 §6–12, docs/05 §2). Чистая логика без DOM и Canvas.
//
//   План = floor(база × (1 ± 10%) × репутация × (1 + 5% за категорию с товаром на полке + улучшения) × площадь).
//   База — случайное целое 30–50. Площадь: S = 1 + 0,05 × sqrt(A / 100), A — м² зоны покупателей.
//   Распределение: 08–12 — 25%, 12–17 — 30%, 17–22 — 45%. Внутри отрезка — равномерно с небольшим
//   случайным сдвигом (пользователь 2026-12-07).
// Решения пользователя 2026-12-07: 1 клетка = 1 м; A — клетки пола зала без улицы и проёмов.
// ВРЕМЕННО: сдвиг — до ±25% шага между покупателями; доли отрезков — floor(25%), floor(30%), остаток.

import { DAY_END_MINUTES, DAY_START_MINUTES } from '../economy/day-cycle.js';

export const BASE_FLOW_MIN = 30;
export const BASE_FLOW_MAX = 50;
export const FLOW_DEVIATION = 0.1;
export const CATEGORY_BONUS = 0.05;
export const MAX_CUSTOMERS_INSIDE = 100;
/** Сдвиг времени прихода — доля шага между покупателями в обе стороны. ВРЕМЕННО. */
export const ARRIVAL_JITTER = 0.25;

/** Отрезки дня и их доли (docs/04 §11). */
export const FLOW_PERIODS = Object.freeze([
  { from: DAY_START_MINUTES, to: 12 * 60, share: 0.25 },
  { from: 12 * 60, to: 17 * 60, share: 0.3 },
  { from: 17 * 60, to: DAY_END_MINUTES, share: 0.45 },
]);

/** Множитель потока по репутации (docs/04 §7). */
export function reputationMultiplier(reputation) {
  if (reputation < 20) return 0.3;
  if (reputation < 40) return 0.5;
  if (reputation < 60) return 0.75;
  if (reputation < 80) return 0.9;
  return 1;
}

/** Множитель площади (docs/04 §10). */
export function areaMultiplier(areaM2) {
  return 1 + 0.05 * Math.sqrt(areaM2 / 100);
}

/**
 * @param {object} p
 * @param {() => number} p.rng  случайное число 0..1
 * @param {number} p.reputation
 * @param {number} p.categoriesOnShelves  категорий, у которых хоть один товар на полке
 * @param {number} p.areaM2
 * @param {number} [p.upgradeBonus]  бонусы улучшений (доля; улучшения — позже)
 */
export function dailyPlan(params) {
  return dailyPlanParts(params).total;
}

/**
 * План и его множитель без площади (factor): при расширении зала в рабочий день
 * план = floor(factor × площадь(новая)) (docs/07 §3).
 */
export function dailyPlanParts({ rng, reputation, categoriesOnShelves, areaM2, upgradeBonus = 0 }) {
  const base = BASE_FLOW_MIN + Math.floor(rng() * (BASE_FLOW_MAX - BASE_FLOW_MIN + 1));
  const deviated = base * (1 + (rng() * 2 - 1) * FLOW_DEVIATION);
  const bonus = 1 + CATEGORY_BONUS * categoriesOnShelves + upgradeBonus;
  const factor = deviated * reputationMultiplier(reputation) * bonus;
  return { total: Math.max(0, Math.floor(factor * areaMultiplier(areaM2))), factor };
}

/** Сколько покупателей в каждом отрезке: floor(25%), floor(30%), остаток. */
export function periodCounts(total) {
  const first = Math.floor(total * FLOW_PERIODS[0].share);
  const second = Math.floor(total * FLOW_PERIODS[1].share);
  return [first, second, total - first - second];
}

/** Минуты прихода покупателей, по возрастанию. */
export function arrivalSchedule(total, rng) {
  const times = [];
  periodCounts(total).forEach((count, i) => {
    const { from, to } = FLOW_PERIODS[i];
    const step = (to - from) / Math.max(1, count);
    for (let k = 0; k < count; k += 1) {
      const jitter = (rng() * 2 - 1) * ARRIVAL_JITTER * step;
      times.push(Math.min(to - 0.01, Math.max(from, from + (k + 0.5) * step + jitter)));
    }
  });
  return times.sort((a, b) => a - b);
}

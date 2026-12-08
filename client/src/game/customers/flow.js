// Дневной поток покупателей (docs/04 §6–12, docs/05 §2). Чистая логика без DOM и Canvas.
//
//   План = floor(база × (1 ± 10%) × репутация × (1 + 5% за категорию с товаром на полке + улучшения) × площадь).
//   База — случайное целое 30–50. Площадь: S = 1 + 0,05 × sqrt(A / 100), A — м² зоны покупателей.
//   Распределение: 08–12 — 25%, 12–17 — 30%, 17–22 — 45%. Внутри отрезка — равномерно с небольшим
//   случайным сдвигом (пользователь 2026-12-07).
// Решения пользователя 2026-12-07: 1 клетка = 1 м; A — клетки пола зала без улицы и проёмов.
// ВРЕМЕННО: сдвиг — до ±25% шага между приходами; доли отрезков — floor(25%), floor(30%), остаток.
//
// Группы (пользователь 2026-12-08): покупатели приходят группами по 1–N человек, план дня тот же.
//   N = 4 + 1 за каждое купленное расширение + 1 за каждые 5 разных товаров на полках зала, не больше 10.
//   Люди группы идут друг за другом с интервалом GROUP_GAP_MINUTES (ВРЕМЕННО, предложено Claude).
//
// Поток ×4 (пользователь 2026-12-08): с самого начала игры группы приходят в 2 раза чаще
//   (ARRIVAL_RATE_FACTOR) и в 2 раза больше (GROUP_SIZE_FACTOR: наибольший размер группы ×2, до 20).
//   План дня умножается на оба множителя; лимит 100 человек внутри не меняется.

import { DAY_END_MINUTES, DAY_START_MINUTES } from '../economy/day-cycle.js';

export const BASE_FLOW_MIN = 30;
export const BASE_FLOW_MAX = 50;
export const FLOW_DEVIATION = 0.1;
export const CATEGORY_BONUS = 0.05;
export const MAX_CUSTOMERS_INSIDE = 100;
/** Сдвиг времени прихода — доля шага между покупателями в обе стороны. ВРЕМЕННО. */
export const ARRIVAL_JITTER = 0.25;

/** Размер группы: от 1 до N (пользователь 2026-12-08). */
export const GROUP_BASE_MAX = 4;
export const GROUP_PRODUCTS_STEP = 5;
export const GROUP_MAX_LIMIT = 10;
/** Группы приходят в 2 раза чаще (пользователь 2026-12-08). */
export const ARRIVAL_RATE_FACTOR = 2;
/** Группы в 2 раза больше (пользователь 2026-12-08). */
export const GROUP_SIZE_FACTOR = 2;
/** Интервал между людьми одной группы, игровых минут (0,5 с). ВРЕМЕННО. */
export const GROUP_GAP_MINUTES = 0.5;

/** Наибольший размер группы: (4 + расширения + каждые 5 видов товара на полках зала, не больше 10) × 2. */
export function groupMax({ expansions = 0, productsOnShelves = 0 } = {}) {
  return GROUP_SIZE_FACTOR * Math.min(GROUP_MAX_LIMIT, GROUP_BASE_MAX + expansions + Math.floor(productsOnShelves / GROUP_PRODUCTS_STEP));
}

/** Делит count человек на группы случайного размера 1..max (последняя может быть меньше). */
export function splitGroups(count, max, rng) {
  const sizes = [];
  let left = count;
  while (left > 0) {
    const size = max <= 1 ? 1 : Math.min(left, 1 + Math.floor(rng() * max));
    sizes.push(size);
    left -= size;
  }
  return sizes;
}

/**
 * Минуты прихода count человек группами на отрезке [from, to): группы — равномерно со сдвигом,
 * люди группы — друг за другом.
 */
export function groupTimes(count, from, to, max, rng, jitter = ARRIVAL_JITTER) {
  const sizes = splitGroups(count, max, rng);
  const step = (to - from) / Math.max(1, sizes.length);
  const times = [];
  sizes.forEach((size, k) => {
    const shift = jitter > 0 ? (rng() * 2 - 1) * jitter * step : 0;
    const start = Math.max(from, from + (k + 0.5) * step + shift);
    for (let m = 0; m < size; m += 1) times.push(Math.min(to - 0.01, start + m * GROUP_GAP_MINUTES));
  });
  return times;
}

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
  const factor = deviated * reputationMultiplier(reputation) * bonus * ARRIVAL_RATE_FACTOR * GROUP_SIZE_FACTOR;
  return { total: Math.max(0, Math.floor(factor * areaMultiplier(areaM2))), factor };
}

/** Сколько покупателей в каждом отрезке: floor(25%), floor(30%), остаток. */
export function periodCounts(total) {
  const first = Math.floor(total * FLOW_PERIODS[0].share);
  const second = Math.floor(total * FLOW_PERIODS[1].share);
  return [first, second, total - first - second];
}

/** Минуты прихода покупателей, по возрастанию; max — наибольший размер группы (1 — по одному). */
export function arrivalSchedule(total, rng, max = 1) {
  const times = [];
  periodCounts(total).forEach((count, i) => {
    const { from, to } = FLOW_PERIODS[i];
    times.push(...groupTimes(count, from, to, max, rng));
  });
  return times.sort((a, b) => a - b);
}

// Достижения (docs/12). Список утверждён пользователем 2026-12-07: 16 достижений, 40 карточек.
// Каждая ступень — отдельная карточка; достижения принадлежат магазину; действия сотрудников засчитываются;
// начисление — сразу при выполнении условия; после поражения не начисляются (docs/12 §10).
// Числа ступеней предложены Claude и утверждены пользователем. Чистая логика без DOM.
// Хранится в памяти; в сохранение войдёт на этапе 13.

import { ROLE_IDS } from '../staff/roles.js';

/** Сумма в центах из долларов. */
const usd = (dollars) => dollars * 100;
/** «$1,000» — без центов. */
const money = (cents) => `$${Math.floor(cents / 100).toLocaleString('en-US')}`;
/** «10 000». */
const count = (n) => n.toLocaleString('ru-RU');

/**
 * Достижения: id, название, описание ступени (по цели), ступени (цели), текущее значение.
 * value(game) >= цель ступени — карточка получена.
 */
export const ACHIEVEMENTS = Object.freeze([
  { id: 'first-day', name: 'Первый день', describe: () => 'Закончить первый рабочий день', steps: [1], value: (g) => g.stats.daysWorked },
  { id: 'days', name: 'Стаж', describe: (n) => `Отработать рабочих дней: ${n}`, steps: [7, 30, 100], value: (g) => g.stats.daysWorked },
  { id: 'revenue', name: 'Касса звенит', describe: (n) => `Валовая выручка ${money(n)}`, steps: [usd(1_000), usd(10_000), usd(100_000), usd(1_000_000)], value: (g) => g.ledger.grossRevenueCents },
  { id: 'units', name: 'Ходовой товар', describe: (n) => `Продать товара: ${count(n)} шт.`, steps: [100, 1_000, 10_000], value: (g) => g.ledger.unitsSoldTotal },
  { id: 'customers', name: 'Довольные покупатели', describe: (n) => `Обслужить покупателей: ${count(n)}`, steps: [50, 500, 5_000], value: (g) => g.stats.customersServed },
  { id: 'day-profit', name: 'Удачный день', describe: (n) => `Прибыль за один день ${money(n)}`, steps: [usd(500), usd(2_000), usd(5_000)], value: (g) => g.stats.bestDayProfitCents },
  { id: 'level', name: 'Рост', describe: (n) => `Достичь уровня ${n}`, steps: [5, 10, 25, 50], value: (g) => g.progression.level },
  { id: 'max-level', name: 'Вершина', describe: () => 'Достичь уровня 100', steps: [100], value: (g) => g.progression.level },
  { id: 'reputation', name: 'Репутация', describe: (n) => `Репутация на конец дня не ниже ${n}`, steps: [60, 80, 100], value: (g) => g.stats.bestDayReputation },
  { id: 'thieves', name: 'Стоп, вор!', describe: (n) => `Задержать воров: ${n}`, steps: [1, 10, 50], value: (g) => g.stats.thievesCaught },
  { id: 'hired', name: 'Команда', describe: (n) => `Нанять сотрудников: ${n}`, steps: [1, 5], value: (g) => g.stats.staffHired },
  {
    id: 'full-staff',
    name: 'Полный штат',
    describe: () => 'Одновременно работают все 6 должностей',
    steps: [ROLE_IDS.length],
    value: (g) => new Set(g.staff.members.map((m) => m.role)).size,
  },
  { id: 'expansions', name: 'Простор', describe: (n) => `Купить расширений зала или склада: ${n}`, steps: [1, 3], value: (g) => g.expansions },
  { id: 'clean', name: 'Чистота', describe: (n) => `Убрать пятен: ${n}`, steps: [10, 100], value: (g) => g.stats.dirtCleaned },
  { id: 'boxes', name: 'Ни одной лишней коробки', describe: (n) => `Выбросить пустых коробок: ${n}`, steps: [10, 100, 500], value: (g) => g.stats.boxesTrashed },
  { id: 'discounts', name: 'Распродажа', describe: (n) => `Назначить скидок: ${n}`, steps: [1, 20], value: (g) => g.stats.discountsApplied },
]);

/** Римская цифра ступени: I, II, III, IV. */
export function stepNumeral(step) {
  return ['I', 'II', 'III', 'IV', 'V'][step - 1] ?? String(step);
}

/** Все карточки: по одной на ступень. id карточки — «достижение:номер ступени». */
export const CARDS = Object.freeze(
  ACHIEVEMENTS.flatMap((a) =>
    a.steps.map((goal, i) => ({
      id: `${a.id}:${i + 1}`,
      achievement: a,
      goal,
      step: i + 1,
      name: a.steps.length > 1 ? `${a.name} ${stepNumeral(i + 1)}` : a.name,
      description: a.describe(goal),
    })),
  ),
);

/** Прогресс карточки 0…1 (без чисел на экране, docs/12 §5). */
export function cardProgress(card, game) {
  return Math.max(0, Math.min(1, card.achievement.value(game) / card.goal));
}

export class AchievementBook {
  constructor() {
    /** @type {Set<string>} полученные карточки */
    this.earned = new Set();
  }

  /** Общий процент завершения: полученные карточки от всех (docs/12 §6). */
  get percent() {
    return Math.floor((this.earned.size / CARDS.length) * 100);
  }

  get complete() {
    return this.earned.size === CARDS.length;
  }

  /**
   * Проверка условий: новые карточки начисляются сразу; если выполнено несколько ступеней — все.
   * @returns {object[]} новые карточки
   */
  check(game) {
    if (game.defeat) return [];
    const gained = [];
    for (const card of CARDS) {
      if (this.earned.has(card.id)) continue;
      if (card.achievement.value(game) >= card.goal) {
        this.earned.add(card.id);
        gained.push(card);
      }
    }
    return gained;
  }
}

// Вкладка компьютера «Развитие» (docs/04 §13, docs/09 §2 «прогресс до следующего уровня — в меню развития»;
// этап 12г, пользователь 2026-12-07: уровень, прогресс, очки и пять направлений с пометкой
// «улучшения пока не определены»). Только просмотр, пока улучшений нет.

import { MAX_LEVEL, levelThreshold } from '../game/economy/progression.js';
import { formatMoney } from '../rendering/hud.js';

/** Направления улучшений (docs/04 §13). */
const DIRECTIONS = ['Товары и категории', 'Персонал', 'Экономика', 'Оборудование', 'Обслуживание покупателей'];

export class DevelopmentPanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.renderedKey = '';
  }

  update(game) {
    const key = JSON.stringify([game.progression.level, game.progression.points, game.ledger.grossRevenueCents]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #html(game) {
    const { level, points } = game.progression;
    const revenue = game.ledger.grossRevenueCents;
    let progress;
    if (level >= MAX_LEVEL) {
      progress = '<p>Достигнут максимальный уровень.</p>';
    } else {
      // Прогресс внутри текущего уровня: от порога текущего до порога следующего.
      const from = levelThreshold(level);
      const to = levelThreshold(level + 1);
      const fill = Math.max(0, Math.min(100, Math.floor(((revenue - from) / (to - from)) * 100)));
      progress = `
        <p>До уровня ${level + 1}: <span class="efficiency-bar level-bar"><span style="width:${fill}%"></span></span> ${fill}%</p>
        <p>Валовая выручка: ${formatMoney(revenue)} из ${formatMoney(to)} <span class="staff-dim">(осталось ${formatMoney(to - revenue)})</span></p>`;
    }
    const directions = DIRECTIONS.map((name) => `<tr><td>${name}</td><td class="staff-dim">Улучшения пока не определены</td></tr>`).join('');
    return `
      <h3>Уровень ${level} <span class="staff-dim">из ${MAX_LEVEL}</span></h3>
      ${progress}
      <p>Очки развития: ${points} <span class="staff-dim">— 1 за уровень, тратятся на улучшения.</span></p>
      <h3>Направления</h3>
      <table class="panel-table"><tbody>${directions}</tbody></table>`;
  }
}

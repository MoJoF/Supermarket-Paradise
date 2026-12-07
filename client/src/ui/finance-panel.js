// Вкладка компьютера «Финансы и статистика» (этап 12г, пользователь 2026-12-07):
//   сегодня — доходы и расходы по статьям, прибыль, продано, покупатели;
//   прошлые дни — последние 7: выручка, расходы, прибыль, продано, покупатели, репутация;
//   за всё время — валовая выручка, продано, обслужено покупателей, задержано воров, рабочих дней.
// Только просмотр.

import { LEDGER_CATEGORY } from '../game/economy/ledger.js';
import { RECENT_DAYS } from '../game/economy/statistics.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml } from './html.js';

/** «+$12» / «-$5»: знак видно и у доходов (дефис: в пиксельном шрифте нет знака «−»). */
function signedMoney(cents) {
  return cents > 0 ? `+${formatMoney(cents)}` : cents < 0 ? `-${formatMoney(-cents)}` : formatMoney(0);
}

export class FinancePanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.renderedKey = '';
  }

  update(game) {
    const key = JSON.stringify([
      game.balanceCents,
      [...game.ledger.today],
      game.ledger.unitsSoldToday,
      game.stats.servedToday,
      game.stats.thievesCaught,
      game.stats.history.length,
      game.day.day,
    ]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #html(game) {
    const ledger = game.ledger;
    const stats = game.stats;
    const today = ledger.dayStats();
    // Статьи в порядке LEDGER_CATEGORY: сначала доходы, потом расходы.
    const lines = Object.keys(LEDGER_CATEGORY)
      .filter((category) => (ledger.today.get(category) ?? 0) !== 0)
      .map((category) => `<tr><td class="cell-wrap">${escapeHtml(LEDGER_CATEGORY[category])}</td><td>${signedMoney(ledger.today.get(category))}</td></tr>`)
      .join('');
    const days = stats.recentDays().map((d) => `<tr>
        <td>${d.day}</td><td>${formatMoney(d.revenueCents)}</td><td>${formatMoney(d.expensesCents)}</td>
        <td>${signedMoney(d.profitCents)}</td><td>${d.unitsSold}</td><td>${d.customers}</td><td>${d.reputation}</td>
      </tr>`).join('');
    return `
      <h3>Сегодня <span class="staff-dim">— день ${game.day.day}</span></h3>
      <p>Баланс: ${formatMoney(game.balanceCents)}</p>
      ${lines ? `<table class="panel-table"><tbody>${lines}</tbody></table>` : '<p class="staff-dim">Сегодня денег ещё не было.</p>'}
      <p>Доходы ${formatMoney(today.incomeCents)}, расходы ${formatMoney(today.expensesCents)}, прибыль ${signedMoney(today.profitCents)}.</p>
      <p>Продано: ${today.unitsSold} шт. Покупателей обслужено: ${stats.servedToday}.</p>
      <h3>Прошлые дни <span class="staff-dim">— последние ${RECENT_DAYS}</span></h3>
      ${days
        ? `<table class="panel-table">
            <thead><tr><th>День</th><th>Выручка</th><th>Расходы</th><th>Прибыль</th><th>Продано</th><th>Покупатели</th><th>Репутация</th></tr></thead>
            <tbody>${days}</tbody>
          </table>`
        : '<p class="staff-dim">Ни один рабочий день ещё не закончен.</p>'}
      <h3>За всё время</h3>
      <table class="panel-table"><tbody>
        <tr><td>Валовая выручка</td><td>${formatMoney(ledger.grossRevenueCents)}</td></tr>
        <tr><td>Продано</td><td>${ledger.unitsSoldTotal} шт.</td></tr>
        <tr><td>Обслужено покупателей</td><td>${stats.customersServed}</td></tr>
        <tr><td>Задержано воров</td><td>${stats.thievesCaught}</td></tr>
        <tr><td>Рабочих дней</td><td>${stats.daysWorked}</td></tr>
      </tbody></table>`;
  }
}

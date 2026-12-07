// Вкладка компьютера «Склад» (этап 12г, пользователь 2026-12-07: сводка по товарам).
// Сверху — места на складских стеллажах, пустые коробки и коробки с товаром вне склада (ещё не занесены);
// ниже — по каждому товару, сколько коробок и штук на складе (стеллажи и пол склада). Только просмотр.

import { PRODUCTS } from '../game/data/products.js';
import { warehouseSummary } from '../game/items/stock-summary.js';
import { escapeHtml } from './html.js';

export class WarehousePanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.renderedKey = '';
  }

  update(game) {
    const s = warehouseSummary(game);
    const key = JSON.stringify([[...s.products], s.cells, s.freeCells, s.emptyBoxes, s.outsideBoxes, s.outsideUnits]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(s);
  }

  #html(s) {
    const rows = PRODUCTS.filter((p) => s.products.has(p.id)).map((p) => {
      const { boxes, units } = s.products.get(p.id);
      return `<tr><td class="cell-wrap">${escapeHtml(p.name)}</td><td>${boxes}</td><td>${units}</td></tr>`;
    }).join('');
    const totalBoxes = [...s.products.values()].reduce((sum, e) => sum + e.boxes, 0);
    const totalUnits = [...s.products.values()].reduce((sum, e) => sum + e.units, 0);
    return `
      <p>Места на стеллажах: занято ${s.cells - s.freeCells} из ${s.cells}, свободно ${s.freeCells}.</p>
      <p>Пустых коробок на складе: ${s.emptyBoxes}.</p>
      <p>Не занесено на склад: ${s.outsideBoxes} кор. с товаром (${s.outsideUnits} шт.) <span class="staff-dim">— на улице, на полу, в руках.</span></p>
      <h3>Товар на складе <span class="staff-dim">— ${totalBoxes} кор., ${totalUnits} шт.</span></h3>
      ${rows
        ? `<table class="panel-table"><thead><tr><th>Товар</th><th>Коробок</th><th>Штук</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<p class="staff-dim">На складе нет коробок с товаром.</p>'}`;
  }
}

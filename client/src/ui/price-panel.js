// Вкладка компьютера «Цены» (docs/04 §4): розничная цена каждого товара в $, наценка в процентах,
// массовая установка процентом от закупочной для отмеченных товаров (пользователь 2026-12-07).
// Цена выше 200% закупочной допустима, но такой товар не покупают — это видно в строке.
// Скидки — во вкладке «Скидки» (пользователь 2026-12-07), здесь их нет. Простой вариант до интерфейса этапа 12.

import { PRODUCTS } from '../game/data/products.js';
import { MAX_RETAIL_PERCENT, markupPercent, parseDollars, parsePercent } from '../game/economy/pricing.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml, holdRenderWhilePressed, isEditing } from './html.js';
import { sendCommand } from '../net/command-bus.js';

/** Процент массовой установки, который предлагается по умолчанию (пример из docs/04 §4). */
const DEFAULT_BULK_PERCENT = 195;

export class PricePanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.game = null;
    /** Отмеченные товары для массовой установки. */
    this.selected = new Set();
    this.bulkPercent = String(DEFAULT_BULK_PERCENT);
    this.message = '';
    this.renderedKey = '';
    holdRenderWhilePressed(root);
    root.addEventListener('click', (event) => this.#onClick(event));
    root.addEventListener('change', (event) => this.#onChange(event));
  }

  #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const action = button.dataset.action;
    if (action === 'select-all') PRODUCTS.forEach((p) => this.selected.add(p.id));
    if (action === 'select-none') this.selected.clear();
    if (action === 'bulk') {
      const percent = parsePercent(this.bulkPercent);
      if (percent === null) this.message = 'Неверный процент';
      else if (this.selected.size === 0) this.message = 'Отметьте товары';
      else {
        const count = this.selected.size;
        sendCommand(game, 'price.percent', { productIds: [...this.selected], percent }).then((result) => {
          this.message = result.ok ? `Цена ${percent}% от закупочной: ${count} тов.` : result.reason;
          this.renderedKey = '';
        });
      }
    } else {
      this.message = '';
    }
    this.renderedKey = '';
  }

  #onChange(event) {
    const target = event.target;
    const game = this.game;
    if (!game) return;
    const { action, id } = target.dataset;
    if (action === 'pick') {
      if (target.checked) this.selected.add(id);
      else this.selected.delete(id);
      return;
    }
    if (action === 'percent') {
      this.bulkPercent = target.value;
      return;
    }
    if (action !== 'retail') return;
    const cents = parseDollars(target.value);
    if (cents === null) {
      this.message = 'Неверная цена: например, 1.50';
      target.value = (game.market.retailPrice(id) / 100).toFixed(2);
    } else {
      sendCommand(game, 'price.set', { productId: id, cents }).then((result) => {
        if (!result.ok) this.message = result.reason;
        this.renderedKey = '';
      });
      this.message = '';
      target.value = (cents / 100).toFixed(2);
    }
    // Поле ещё в фокусе — обновить наценку и пометку строки на месте.
    const cells = this.root.querySelector(`[data-dyn="${id}"]`);
    if (cells) cells.innerHTML = this.#status(game, id);
    this.root.querySelector('.staff-message').textContent = this.message;
  }

  #status(game, productId) {
    const markup = markupPercent(game.market.retailPrice(productId), game.market.purchasePrice(productId));
    const blocked = !game.market.isRetailAllowed(productId);
    return `<span class="${blocked ? 'price-blocked' : ''}">${markup}%${blocked ? ' — не покупают' : ''}</span>`;
  }

  update(game) {
    this.game = game;
    const m = game.market;
    const key = JSON.stringify([this.message, [...this.selected], PRODUCTS.map((p) => [m.purchasePrice(p.id), m.retailPrice(p.id), m.soldToday(p.id)])]);
    if (key === this.renderedKey || isEditing(this.root)) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #html(game) {
    const m = game.market;
    const rows = PRODUCTS.map((p) => `<tr>
        <td><input type="checkbox" data-action="pick" data-id="${p.id}" ${this.selected.has(p.id) ? 'checked' : ''} aria-label="Отметить: ${escapeHtml(p.name)}"></td>
        <td class="cell-wrap">${escapeHtml(p.name)}</td>
        <td>${formatMoney(m.purchasePrice(p.id))}</td>
        <td>$ <input type="text" inputmode="decimal" data-action="retail" data-id="${p.id}" value="${(m.retailPrice(p.id) / 100).toFixed(2)}" aria-label="Цена: ${escapeHtml(p.name)}"></td>
        <td data-dyn="${p.id}">${this.#status(game, p.id)}</td>
        <td class="staff-dim">${m.soldToday(p.id)}</td>
      </tr>`).join('');
    return `
      <p class="staff-dim">Одна цена на всех стеллажах. Выше ${MAX_RETAIL_PERCENT}% закупочной товар не покупают.</p>
      <div class="price-bulk">
        <button type="button" data-action="select-all">Отметить все</button>
        <button type="button" data-action="select-none">Снять</button>
        <input type="text" inputmode="decimal" data-action="percent" value="${escapeHtml(this.bulkPercent)}" aria-label="Процент от закупочной">%
        <button type="button" data-action="bulk">Применить к отмеченным</button>
      </div>
      <p class="staff-message" role="status">${escapeHtml(this.message)}</p>
      <table class="panel-table">
        <thead><tr><th></th><th>Товар</th><th>Закуп.</th><th>Цена</th><th>Наценка</th><th>Продано сегодня</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }
}

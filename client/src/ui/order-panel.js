// Вкладка компьютера «Заказ» (docs/07 §8): корзина из нескольких товаров, одна кнопка «Оформить заказ»
// (пользователь 2026-12-07). Коробки (32 шт.) сразу появляются на улице, деньги списываются сразу.
// Простой вариант до интерфейса этапа 12.

import { PRODUCTS } from '../game/data/products.js';
import { MAX_ORDER_BOXES, orderCostCents, placeCartOrder } from '../game/economy/orders.js';
import { BOX_CAPACITY } from '../game/items/stock.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml, holdRenderWhilePressed, isEditing } from './html.js';

export class OrderPanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.game = null;
    /** @type {Map<string, number>} товар → коробок в корзине */
    this.cart = new Map();
    this.message = '';
    this.renderedKey = '';
    holdRenderWhilePressed(root);
    root.addEventListener('click', (event) => this.#onClick(event));
    root.addEventListener('input', (event) => this.#onInput(event));
    root.addEventListener('change', () => { this.renderedKey = ''; });
  }

  #setBoxes(productId, boxes) {
    const n = Math.max(0, Math.min(MAX_ORDER_BOXES, Math.floor(boxes) || 0));
    if (n === 0) this.cart.delete(productId);
    else this.cart.set(productId, n);
  }

  #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const { action, id } = button.dataset;
    if (action === 'more') this.#setBoxes(id, (this.cart.get(id) ?? 0) + 1);
    if (action === 'less') this.#setBoxes(id, (this.cart.get(id) ?? 0) - 1);
    if (action === 'clear') this.cart.clear();
    if (action === 'checkout') {
      const result = placeCartOrder(game, [...this.cart].map(([productId, boxes]) => ({ productId, boxes })));
      if (result.ok) {
        this.cart.clear();
        this.message = `Заказано ${result.boxes} кор. на ${formatMoney(result.costCents)}. Коробки на улице у входа.`;
      } else {
        this.message = result.reason;
      }
    } else {
      this.message = '';
    }
    this.renderedKey = '';
  }

  /** Число в поле меняется — сумма строки и итог обновляются сразу, без перерисовки поля. */
  #onInput(event) {
    const input = event.target.closest('input[data-action="boxes"]');
    if (!input || !this.game) return;
    this.#setBoxes(input.dataset.id, Number(input.value));
    const line = this.root.querySelector(`[data-sum="${input.dataset.id}"]`);
    if (line) line.textContent = this.#lineSum(input.dataset.id);
    this.root.querySelector('.order-footer').innerHTML = this.#footer(this.game);
  }

  #lineSum(productId) {
    const boxes = this.cart.get(productId) ?? 0;
    return boxes ? formatMoney(orderCostCents(this.game, productId, boxes)) : '';
  }

  #totals(game) {
    let boxes = 0;
    let cost = 0;
    for (const [productId, n] of this.cart) {
      boxes += n;
      cost += orderCostCents(game, productId, n);
    }
    return { boxes, cost };
  }

  #footer(game) {
    const { boxes, cost } = this.#totals(game);
    const reason = boxes === 0 ? 'Корзина пуста' : game.balanceCents < cost ? 'Недостаточно средств' : '';
    return `<span>Итого: ${boxes} кор., ${formatMoney(cost)}. Баланс: ${formatMoney(game.balanceCents)}</span>
      <button type="button" data-action="checkout" ${reason ? 'disabled' : ''}>Оформить заказ</button>
      <button type="button" data-action="clear" ${boxes ? '' : 'disabled'}>Очистить</button>
      <span class="staff-dim">${escapeHtml(boxes ? reason : '')}</span>`;
  }

  /** Перерисовка только при изменении данных; пока вводится число — не перерисовывать. */
  update(game) {
    this.game = game;
    const key = JSON.stringify([this.message, game.balanceCents, [...this.cart], PRODUCTS.map((p) => game.market.purchasePrice(p.id))]);
    if (key === this.renderedKey || isEditing(this.root)) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #html(game) {
    const rows = PRODUCTS.map((p) => {
      const unit = game.market.purchasePrice(p.id);
      const boxes = this.cart.get(p.id) ?? 0;
      return `<tr>
        <td>${escapeHtml(p.name)}</td>
        <td>${formatMoney(unit)}</td>
        <td>${formatMoney(unit * BOX_CAPACITY)}</td>
        <td class="order-qty">
          <button type="button" data-action="less" data-id="${p.id}" aria-label="Меньше" ${boxes ? '' : 'disabled'}>−</button>
          <input type="number" data-action="boxes" data-id="${p.id}" min="0" max="${MAX_ORDER_BOXES}" value="${boxes}" aria-label="Коробок: ${escapeHtml(p.name)}">
          <button type="button" data-action="more" data-id="${p.id}" aria-label="Больше" ${boxes < MAX_ORDER_BOXES ? '' : 'disabled'}>+</button>
        </td>
        <td data-sum="${p.id}">${this.#lineSum(p.id)}</td>
      </tr>`;
    }).join('');
    return `
      <p class="staff-dim">В коробке ${BOX_CAPACITY} шт. Доставка бесплатная, коробки сразу появляются на улице.</p>
      <div class="order-footer">${this.#footer(game)}</div>
      <p class="staff-message" role="status">${escapeHtml(this.message)}</p>
      <table class="panel-table">
        <thead><tr><th>Товар</th><th>За шт.</th><th>Коробка</th><th>Коробок</th><th>Сумма</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }
}

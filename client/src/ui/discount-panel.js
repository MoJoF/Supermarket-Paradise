// Вкладка компьютера «Скидки» (docs/04 §5; решение пользователя 2026-12-07: планшеты отменены,
// скидки назначаются через компьютер, отдельной вкладкой).
//
// У каждого товара: розничная цена; без скидки — выбор размера (5–50%), новая цена и «Применить»;
// со скидкой — размер, новая цена и «Отменить». Досрочно отменённую сегодня снова назначить нельзя.
// Сверху — сколько скидок назначено из лимита (3 или 5 по числу разных товаров на полках).
// Правила — economy/discounts.js; здесь только интерфейс.

import { PRODUCTS } from '../game/data/products.js';
import { DISCOUNT_PERCENTS, discountedPrice } from '../game/economy/discounts.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml, holdRenderWhilePressed, isEditing } from './html.js';
import { sendCommand } from '../net/command-bus.js';

export class DiscountPanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.game = null;
    /** Выбранный размер скидки у товаров без скидки (по умолчанию — первый, 5%). */
    this.choice = new Map();
    this.message = '';
    this.renderedKey = '';
    holdRenderWhilePressed(root);
    root.addEventListener('click', (event) => this.#onClick(event));
    root.addEventListener('change', (event) => this.#onChange(event));
  }

  #percentOf(productId) {
    return this.choice.get(productId) ?? DISCOUNT_PERCENTS[0];
  }

  async #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const { action, id } = button.dataset;
    const name = PRODUCTS.find((p) => p.id === id)?.name ?? id;
    if (action === 'apply') {
      const percent = this.#percentOf(id);
      const result = await sendCommand(game, 'discount.apply', { productId: id, percent });
      this.message = result.ok ? `${name}: скидка ${percent}% до конца дня` : `${name}: ${result.reason}`;
    } else if (action === 'cancel') {
      const result = await sendCommand(game, 'discount.cancel', { productId: id });
      this.message = result.ok ? `${name}: скидка отменена (сегодня снова назначить нельзя)` : `${name}: ${result.reason}`;
    }
    this.renderedKey = '';
  }

  #onChange(event) {
    const target = event.target;
    if (target.dataset.action !== 'percent') return;
    this.choice.set(target.dataset.id, Number(target.value));
    // Список ещё в фокусе — новую цену обновить на месте, без перерисовки.
    const cell = this.root.querySelector(`[data-new-price="${target.dataset.id}"]`);
    if (cell && this.game) cell.textContent = formatMoney(discountedPrice(this.game.market.retailPrice(target.dataset.id), Number(target.value)));
  }

  update(game) {
    this.game = game;
    const d = game.discounts;
    const key = JSON.stringify([
      this.message,
      game.discountLimit,
      [...d.active],
      [...d.cancelledToday],
      [...this.choice],
      PRODUCTS.map((p) => game.market.retailPrice(p.id)),
    ]);
    if (key === this.renderedKey || isEditing(this.root)) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #row(game, product) {
    const d = game.discounts;
    const retail = game.market.retailPrice(product.id);
    const active = d.percentFor(product.id);
    const name = escapeHtml(product.name);
    if (active > 0) {
      return `<tr class="discount-on">
        <td class="cell-wrap">${name}</td><td><s>${formatMoney(retail)}</s></td>
        <td>-${active}%</td><td>${formatMoney(discountedPrice(retail, active))}</td>
        <td><button type="button" data-action="cancel" data-id="${product.id}">Отменить</button></td>
      </tr>`;
    }
    if (d.cancelledToday.has(product.id)) {
      return `<tr><td class="cell-wrap">${name}</td><td>${formatMoney(retail)}</td><td colspan="3" class="staff-dim cell-wrap">Отменена сегодня — завтра снова можно</td></tr>`;
    }
    const percent = this.#percentOf(product.id);
    const options = DISCOUNT_PERCENTS.map((p) => `<option value="${p}"${p === percent ? ' selected' : ''}>${p}%</option>`).join('');
    const full = d.active.size >= game.discountLimit;
    return `<tr>
      <td class="cell-wrap">${name}</td><td>${formatMoney(retail)}</td>
      <td><select data-action="percent" data-id="${product.id}" aria-label="Скидка: ${name}">${options}</select></td>
      <td data-new-price="${product.id}">${formatMoney(discountedPrice(retail, percent))}</td>
      <td><button type="button" data-action="apply" data-id="${product.id}"${full ? ' disabled' : ''}>Применить</button></td>
    </tr>`;
  }

  #html(game) {
    const d = game.discounts;
    const limit = game.discountLimit;
    // Товары со скидкой — наверху списка.
    const products = [...PRODUCTS].sort((a, b) => Number(d.active.has(b.id)) - Number(d.active.has(a.id)));
    return `
      <p class="staff-dim">Скидка действует на все стеллажи с товаром до конца дня. Размер после назначения не меняется.</p>
      <p>Скидок: ${d.active.size} из ${limit}${d.active.size >= limit ? ' — лимит' : ''}. <span class="staff-dim">Лимит 3, если на полках не больше 10 разных товаров, иначе 5.</span></p>
      <p class="staff-message" role="status">${escapeHtml(this.message)}</p>
      <table class="panel-table">
        <thead><tr><th>Товар</th><th>Цена</th><th>Скидка</th><th>Новая цена</th><th></th></tr></thead>
        <tbody>${products.map((p) => this.#row(game, p)).join('')}</tbody>
      </table>`;
  }
}

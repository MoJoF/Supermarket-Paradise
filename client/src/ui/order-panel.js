// Вкладка компьютера «Заказ» (docs/07 §8): корзина из нескольких товаров, одна кнопка «Оформить заказ»
// (пользователь 2026-12-07). Коробки (32 шт.) сразу появляются на улице, деньги списываются сразу.
// Простой вариант до интерфейса этапа 12.
// У каждого товара — сколько его уже есть: в зале, на складе, в остальных коробках (пользователь 2026-12-07).
// Сверху — отсутствующие товары, на которые жаловались покупатели (пользователь 2026-12-08): если не выставить
// их на полку до закрытия, в конце дня −1 к репутации за каждый. Строки таких товаров выделены.
// Слева — меню категорий (НГ-4а 2026-12-08): категории из CATEGORIES (пока одна — «Продукты»), справа — товары
// выбранной. Корзина, итог и жалобы — общие для всех категорий. Чтобы таблица помещалась рядом с меню,
// «− число +» — второй строкой под товаром, как кнопки у сотрудников (решение пользователя 2026-12-08).

import { CATEGORIES, PRODUCTS } from '../game/data/products.js';
import { MAX_ORDER_BOXES, orderCostCents } from '../game/economy/orders.js';
import { BOX_CAPACITY } from '../game/items/stock.js';
import { MISSING_PENALTY } from '../game/reputation/reputation.js';
import { stockSummary } from '../game/items/stock-summary.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml, holdRenderWhilePressed, isEditing } from './html.js';
import { sendCommand } from '../net/command-bus.js';

/** «в зале / на складе / в остальных коробках», шт. */
/** Категории, в которых есть товары, в порядке CATEGORIES. */
export function orderCategories() {
  return Object.entries(CATEGORIES)
    .filter(([id]) => PRODUCTS.some((p) => p.category === id))
    .map(([id, category]) => ({ id, name: category.name }));
}

function haveText(stock, productId) {
  const have = stock.get(productId) ?? { hall: 0, warehouse: 0, elsewhere: 0 };
  return `${have.hall} / ${have.warehouse} / ${have.elsewhere}`;
}

export class OrderPanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.game = null;
    /** @type {Map<string, number>} товар → коробок в корзине */
    this.cart = new Map();
    /** Выбранная категория (НГ-4а): по умолчанию первая. */
    this.category = orderCategories()[0]?.id ?? null;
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

  async #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const { action, id } = button.dataset;
    if (action === 'category') {
      this.category = id;
      this.renderedKey = '';
      return;
    }
    if (action === 'more') this.#setBoxes(id, (this.cart.get(id) ?? 0) + 1);
    if (action === 'less') this.#setBoxes(id, (this.cart.get(id) ?? 0) - 1);
    if (action === 'clear') this.cart.clear();
    if (action === 'checkout') {
      const lines = [...this.cart].map(([productId, boxes]) => ({ productId, boxes }));
      const result = await sendCommand(game, 'order.place', { lines });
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
    const stock = stockSummary(game);
    const key = JSON.stringify([this.category, this.message, game.balanceCents, [...this.cart], [...game.rep.missing], PRODUCTS.map((p) => game.market.purchasePrice(p.id)), [...stock]]);
    if (key === this.renderedKey) return;
    if (isEditing(this.root)) {
      // Пока вводится число, панель не перерисовывается — наличие обновить на месте.
      for (const cell of this.root.querySelectorAll('[data-have]')) cell.textContent = haveText(stock, cell.dataset.have);
      return;
    }
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game, stock);
  }

  #html(game, stock) {
    const missing = game.rep.missing;
    const categories = orderCategories();
    if (!categories.some((c) => c.id === this.category)) this.category = categories[0]?.id ?? null;
    const menu = categories.map((c) => {
      const active = c.id === this.category;
      return `<button type="button" class="order-category${active ? ' active' : ''}" data-action="category" data-id="${escapeHtml(c.id)}" aria-pressed="${active}">${escapeHtml(c.name)}</button>`;
    }).join('');
    const rows = PRODUCTS.filter((p) => p.category === this.category).map((p) => {
      const unit = game.market.purchasePrice(p.id);
      const boxes = this.cart.get(p.id) ?? 0;
      const missingClass = missing.has(p.id) ? ' order-missing-row' : '';
      return `<tr class="order-row${missingClass}">
        <td class="cell-wrap">${escapeHtml(p.name)}</td>
        <td class="order-have" data-have="${p.id}">${haveText(stock, p.id)}</td>
        <td>${formatMoney(unit)}</td>
        <td>${formatMoney(unit * BOX_CAPACITY)}</td>
        <td data-sum="${p.id}">${this.#lineSum(p.id)}</td>
      </tr>
      <tr class="order-qty-row${missingClass}">
        <td class="order-qty" colspan="5">
          <button type="button" data-action="less" data-id="${p.id}" aria-label="Меньше" ${boxes ? '' : 'disabled'}>-</button>
          <input type="number" data-action="boxes" data-id="${p.id}" min="0" max="${MAX_ORDER_BOXES}" value="${boxes}" aria-label="Коробок: ${escapeHtml(p.name)}">
          <button type="button" data-action="more" data-id="${p.id}" aria-label="Больше" ${boxes < MAX_ORDER_BOXES ? '' : 'disabled'}>+</button>
        </td>
      </tr>`;
    }).join('');
    const missingNames = PRODUCTS.filter((p) => missing.has(p.id)).map((p) => escapeHtml(p.name));
    const missingBlock = missingNames.length > 0
      ? `<p class="order-missing">Нет в наличии, жалуются покупатели: ${missingNames.join(', ')}. Не выставите на полку до закрытия — в конце дня -${MISSING_PENALTY} к репутации за каждый.</p>`
      : '<p class="staff-dim">Жалоб на отсутствующие товары нет.</p>';
    return `
      <div class="order-layout">
      <nav class="order-categories" aria-label="Категории товаров">${menu}</nav>
      <div class="order-main">
      ${missingBlock}
      <p class="staff-dim">В коробке ${BOX_CAPACITY} шт. Доставка бесплатная, коробки сразу появляются на улице.</p>
      <p class="staff-dim">«Есть», шт.: в зале на полках / в коробках на складе / в остальных коробках (улица, пол, в руках).</p>
      <div class="order-footer">${this.#footer(game)}</div>
      <p class="staff-message" role="status">${escapeHtml(this.message)}</p>
      <table class="panel-table order-table">
        <thead><tr><th>Товар</th><th title="в зале / на складе / в остальных коробках">Есть</th><th>За шт.</th><th>Коробка</th><th>Сумма</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
      </div>`;
  }
}

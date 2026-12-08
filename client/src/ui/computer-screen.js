// Экран компьютера (docs/09 §8): полноэкранный, заменяет HUD, мир продолжает симуляцию,
// закрывается только кнопкой X. Вкладка «Рабочий день» с кнопкой «Начать рабочий день» /
// «Закончить рабочий день» (пользователь 2026-12-07). Вкладки «Персонал» (этап 9), «Заказ» и «Цены»
// (пользователь 2026-12-07: простой вариант до этапа 12).
// «Скидки» (12б), «Склад», «Финансы и статистика», «Развитие» (12г). Вкладки — в две строки.
// ВРЕМЕННО: внешний вид.
// Управление — как в настройках (пользователь 2026-12-07): стрелки / крестовина / стик — пункты,
// E / A (×) — нажать, LB / RB (L1 / R1) — вкладки, B (○) / Esc / Q — закрыть (как кнопка X).
// Вкладки и X в выбор не входят; при открытии и смене вкладки фокус — на первом пункте.

import { formatClock } from '../game/economy/day-cycle.js';
import { closeMenuPicker, ensureFocus, focusItemAt, focusedIndex, handleMenuInput } from './menu-navigation.js';
import { formatMoney } from '../rendering/hud.js';
import { OrderPanel } from './order-panel.js';
import { PricePanel } from './price-panel.js';
import { StaffPanel } from './staff-panel.js';
import { BuildPanel } from './build-panel.js';
import { DiscountPanel } from './discount-panel.js';
import { WarehousePanel } from './warehouse-panel.js';
import { FinancePanel } from './finance-panel.js';
import { DevelopmentPanel } from './development-panel.js';
import { sendCommand } from '../net/command-bus.js';

export class ComputerScreen {
  /**
   * @param {HTMLElement} root  #computer-screen
   * @param {HTMLCanvasElement} canvas  экран повторяет положение и размер холста
   */
  constructor(root, canvas) {
    this.root = root;
    this.canvas = canvas;
    this.game = null;
    this.dayText = root.querySelector('#computer-day');
    this.timeText = root.querySelector('#computer-time');
    this.statusText = root.querySelector('#computer-status');
    this.rentText = root.querySelector('#computer-rent');
    this.customersText = root.querySelector('#computer-customers');
    this.button = root.querySelector('#workday-button');
    this.reasonText = root.querySelector('#workday-reason');
    this.message = '';
    this.wasOpen = false;
    this.tab = 'day';
    /** Вкладки с таблицами: перерисовываются, только пока открыты. */
    this.tabPanels = {
      staff: new StaffPanel(root.querySelector('[data-panel="staff"]')),
      order: new OrderPanel(root.querySelector('[data-panel="order"]')),
      prices: new PricePanel(root.querySelector('[data-panel="prices"]')),
      discounts: new DiscountPanel(root.querySelector('[data-panel="discounts"]')),
      build: new BuildPanel(root.querySelector('[data-panel="build"]')),
      warehouse: new WarehousePanel(root.querySelector('[data-panel="warehouse"]')),
      finance: new FinancePanel(root.querySelector('[data-panel="finance"]')),
      development: new DevelopmentPanel(root.querySelector('[data-panel="development"]')),
    };
    this.tabs = [...root.querySelectorAll('.computer-tab')];
    this.panels = [...root.querySelectorAll('[data-panel]')];
    for (const tab of this.tabs) tab.addEventListener('click', () => this.#showTab(tab.dataset.tab));

    root.querySelector('#computer-close').addEventListener('click', () => this.#close());
    this.button.addEventListener('click', async () => {
      const game = this.game;
      if (!game) return;
      const result = await sendCommand(game, 'day.toggle');
      this.message = result.ok ? '' : result.reason;
    });
  }

  /** Закрыть компьютер: сразу на экране, в мультиплеере — и на сервере. */
  #close() {
    const game = this.game;
    if (!game) return;
    game.closeComputer();
    sendCommand(game, 'computer.close');
  }

  /** Соседняя вкладка по кругу (LB / RB, L1 / R1). */
  switchTab(dir) {
    const names = this.tabs.map((tab) => tab.dataset.tab);
    const index = names.indexOf(this.tab);
    this.#showTab(names[(((index + dir) % names.length) + names.length) % names.length]);
  }

  /**
   * Ввод клавиатуры и геймпада на один шаг симуляции, пока компьютер открыт (main.js).
   * @param {{ nav:{x:number,y:number}, select:boolean, back:boolean, tab:number }} input
   */
  handleInput({ nav, select, back, tab }) {
    if (!this.game?.computerOpen) return;
    // Открытый выпадающий список закрывается первым (B — только он, не компьютер).
    if (back && closeMenuPicker()) return;
    if (back) {
      this.#close();
      return;
    }
    if (tab !== 0) {
      this.switchTab(tab);
      return;
    }
    handleMenuInput(this.root, { nav, select });
  }

  #showTab(name) {
    closeMenuPicker();
    this.tab = name;
    /** Фокус — на первый пункт новой вкладки, когда она отрисуется. */
    this.focusFirst = true;
    for (const tab of this.tabs) {
      const active = tab.dataset.tab === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    }
    for (const panel of this.panels) panel.hidden = panel.dataset.panel !== name;
  }

  /** Вызывается каждый кадр: показывает экран, пока компьютер открыт. */
  update(game) {
    this.game = game;
    const open = game.computerOpen;
    this.root.hidden = !open;
    if (!open) {
      if (this.wasOpen) closeMenuPicker();
      this.wasOpen = false;
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    Object.assign(this.root.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    if (!this.wasOpen) {
      this.wasOpen = true;
      this.message = '';
      this.focusFirst = true;
    }

    // Панели перерисовываются при изменении данных — выбранный пункт остаётся тем же по порядку.
    const focused = focusedIndex(this.root);
    this.tabPanels[this.tab]?.update(game);
    const day = game.day;
    this.dayText.textContent = `День ${day.day}`;
    this.timeText.textContent = `Время: ${formatClock(day.minutes)}`;
    this.statusText.textContent = day.isOpen ? 'Магазин ОТКРЫТ' : 'Магазин ЗАКРЫТ';
    this.statusText.className = day.isOpen ? 'status-open' : 'status-closed';
    this.rentText.textContent = `Аренда в конце дня: ${formatMoney(game.rentCents)}`;
    // План покупателей на день и сколько уже оплатили (docs/05 §2: засчитываются только оплатившие).
    const plan = game.customers.plan;
    this.customersText.textContent = day.phase === 'closed' ? '' : `Покупатели: оплатили ${plan.served} из ${plan.total}, в магазине ${game.customersInside}`;
    const starting = day.phase === 'closed';
    this.button.textContent = starting ? 'Начать рабочий день' : 'Закончить рабочий день';
    // Почему кнопка сейчас не сработает (до 22:00, покупатели внутри) — видно сразу, без нажатия.
    const blocked = starting ? day.startBlockReason() : day.endBlockReason(game.customersInside);
    this.button.disabled = Boolean(blocked);
    this.reasonText.textContent = blocked || this.message;

    if (this.focusFirst) {
      this.focusFirst = false;
      ensureFocus(this.root);
    } else if (focused >= 0 && focusedIndex(this.root) === -1) {
      focusItemAt(this.root, focused);
    }
  }
}

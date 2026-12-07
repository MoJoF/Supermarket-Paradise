// Экран компьютера (docs/09 §8): полноэкранный, заменяет HUD, мир продолжает симуляцию,
// закрывается только кнопкой X. Вкладка «Рабочий день» с кнопкой «Начать рабочий день» /
// «Закончить рабочий день» (пользователь 2026-12-07). Вкладки «Персонал» (этап 9), «Заказ» и «Цены»
// (пользователь 2026-12-07: простой вариант до этапа 12).
// ВРЕМЕННО: внешний вид и остальные вкладки (склад, строительство, развитие…) — этап 12;
// управление геймпадом — этап 12 (сейчас мышь, касание, Tab / Enter).

import { formatClock } from '../game/economy/day-cycle.js';
import { formatMoney } from '../rendering/hud.js';
import { OrderPanel } from './order-panel.js';
import { PricePanel } from './price-panel.js';
import { StaffPanel } from './staff-panel.js';
import { BuildPanel } from './build-panel.js';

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
      build: new BuildPanel(root.querySelector('[data-panel="build"]')),
    };
    this.tabs = [...root.querySelectorAll('.computer-tab')];
    this.panels = [...root.querySelectorAll('[data-panel]')];
    for (const tab of this.tabs) tab.addEventListener('click', () => this.#showTab(tab.dataset.tab));

    root.querySelector('#computer-close').addEventListener('click', () => this.game?.closeComputer());
    this.button.addEventListener('click', () => {
      const game = this.game;
      if (!game) return;
      const result = game.day.phase === 'closed' ? game.startWorkDay() : game.endWorkDay();
      this.message = result.ok ? '' : result.reason;
    });
  }

  #showTab(name) {
    this.tab = name;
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
      this.wasOpen = false;
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    Object.assign(this.root.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    if (!this.wasOpen) {
      this.wasOpen = true;
      this.message = '';
      this.button.focus();
    }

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
  }
}

// Главное меню (этап 13; решения пользователя 2026-12-07, S13): открывается при запуске игры и по
// «Выйти из супермаркета». Один магазин:
//   «Продолжить» — загрузить сохранённый магазин (есть сохранение);
//   «Новый магазин» — начать заново; если магазин есть — с подтверждением, старый удаляется;
//   «Удалить магазин» — с подтверждением (вместе с достижениями и статистикой, docs/12 §8).
// Управление как в меню паузы: стрелки / крестовина — пункт, E / A — нажать, Esc / B — «Нет» в подтверждении.

import { formatMoney } from '../rendering/hud.js';
import { ensureFocus, handleMenuInput } from './menu-navigation.js';

export class MainMenu {
  /**
   * @param {HTMLElement} root  #main-menu
   * @param {{ summary: () => ({ day: number|null, balanceCents: number|null, defeat: boolean } | null),
   *   onContinue: () => { ok: boolean, reason?: string }, onNew: () => void, onDelete: () => void }} actions
   */
  constructor(root, { summary, onContinue, onNew, onDelete }) {
    this.root = root;
    this.summary = summary;
    this.onContinue = onContinue;
    this.onNew = onNew;
    this.onDelete = onDelete;
    /** null | 'new' | 'delete' — ждём подтверждения. */
    this.confirm = null;
    this.message = '';
    root.addEventListener('click', (event) => this.#onClick(event.target.closest('[data-main]')?.dataset.main));
  }

  get isOpen() {
    return !this.root.hidden;
  }

  show(message = '') {
    this.confirm = null;
    this.message = message;
    this.root.hidden = false;
    this.render();
  }

  hide() {
    this.root.hidden = true;
    document.activeElement?.blur?.();
  }

  #onClick(action) {
    if (!action) return;
    if (action === 'continue') {
      const result = this.onContinue();
      if (result.ok) this.hide();
      else {
        this.message = result.reason;
        this.render();
      }
    } else if (action === 'new') {
      if (this.summary()) {
        this.confirm = 'new';
        this.render('no');
      } else {
        this.onNew();
        this.hide();
      }
    } else if (action === 'delete') {
      this.confirm = 'delete';
      this.render('no');
    } else if (action === 'yes') {
      const what = this.confirm;
      this.confirm = null;
      if (what === 'new') {
        this.onNew();
        this.hide();
      } else if (what === 'delete') {
        this.onDelete();
        this.message = 'Магазин удалён';
        this.render();
      }
    } else if (action === 'no') {
      const what = this.confirm;
      this.confirm = null;
      this.render(what);
    }
  }

  /** Ввод на шаг симуляции, пока меню открыто: назад — отменяет подтверждение. */
  handleInput({ nav, select, back }) {
    if (back && this.confirm) {
      this.#onClick('no');
      return;
    }
    handleMenuInput(this.root, { nav, select });
  }

  render(focusAction = null) {
    const save = this.summary();
    const about = save
      ? `<p class="menu-note">Магазин: день ${save.day ?? '?'}, ${save.balanceCents === null ? '?' : formatMoney(save.balanceCents)}${save.defeat ? ' — поражение' : ''}</p>`
      : '<p class="menu-note">Сохранённого магазина нет</p>';
    let buttons;
    if (this.confirm) {
      const question = this.confirm === 'new'
        ? 'Начать новый магазин? Текущий будет удалён безвозвратно — вместе с достижениями и статистикой.'
        : 'Удалить магазин? Это нельзя отменить — достижения и статистика тоже удалятся.';
      buttons = `<p class="main-menu-question">${question}</p>
        <button type="button" data-main="yes">Да</button>
        <button type="button" data-main="no">Нет</button>`;
    } else {
      buttons = `
        ${save ? '<button type="button" data-main="continue">Продолжить</button>' : ''}
        <button type="button" data-main="new">Новый магазин</button>
        ${save ? '<button type="button" data-main="delete">Удалить магазин</button>' : ''}`;
    }
    this.root.innerHTML = `
      <div class="menu-panel pause-panel main-menu-panel">
        <p class="menu-title">Supermarket Paradise</p>
        ${about}
        ${buttons}
        ${this.message ? `<p class="menu-note main-menu-message" role="status">${this.message}</p>` : ''}
      </div>`;
    const target = focusAction && this.root.querySelector(`[data-main="${focusAction}"]`);
    if (target) target.focus({ preventScroll: true });
    else ensureFocus(this.root);
  }

  /** Каждый кадр: меню повторяет положение и масштаб холста. */
  layout(canvasRect) {
    Object.assign(this.root.style, {
      left: `${canvasRect.left}px`,
      top: `${canvasRect.top}px`,
      width: `${canvasRect.width}px`,
      height: `${canvasRect.height}px`,
      fontSize: `${Math.max(6, (canvasRect.height / 360) * 8)}px`,
    });
  }
}

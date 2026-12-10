// Окно «Игра остановлена из-за ошибки» (этап 17в, S17в-1а): поверх всего, кнопка «Перезагрузить».
// Игровой цикл к этому моменту остановлен, поэтому ввод здесь свой: мышь и касание — кнопка,
// клавиатура — E / Enter / пробел, геймпад — A (×), опрос раз в 100 мс.

import { USER_MESSAGES } from './user-messages.js';

const PAD_POLL_MS = 100;

export class FatalErrorScreen {
  /**
   * @param {HTMLElement} root  #fatal-error
   * @param {{ reload: () => void, getGamepads?: () => (Gamepad | null)[], setInterval?: typeof setInterval, doc?: Document }} options
   */
  constructor(root, { reload, getGamepads = () => [], setInterval: every = setInterval, doc = document }) {
    this.root = root;
    this.reload = reload;
    this.getGamepads = getGamepads;
    this.every = every;
    this.doc = doc;
    this.isOpen = false;
    this.button = root.querySelector('[data-fatal="reload"]');
    root.querySelector('.fatal-title').textContent = USER_MESSAGES.internalFatalTitle;
    root.querySelector('.fatal-hint').textContent = USER_MESSAGES.internalFatalHint;
    this.button.textContent = USER_MESSAGES.reload;
    this.button.addEventListener('click', () => this.reload());
  }

  show() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.root.hidden = false;
    this.button.focus?.();
    this.doc.addEventListener('keydown', (event) => {
      if (event.code === 'KeyE' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.reload();
      }
    }, { capture: true });
    // A, нажатая заранее (например, в игре), не считается: нужно отпустить и нажать снова.
    let held = true;
    this.every(() => {
      const pressed = Array.from(this.getGamepads() ?? []).some((pad) => pad?.buttons?.[0]?.pressed);
      if (pressed && !held) this.reload();
      held = pressed;
    }, PAD_POLL_MS);
  }
}

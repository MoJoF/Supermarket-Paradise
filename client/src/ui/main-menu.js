// Главное меню (этап 13; решения пользователя 2026-12-07, S13): открывается при запуске игры и по
// «Выйти из супермаркета». Один магазин:
//   «Продолжить» — загрузить сохранённый магазин (есть сохранение);
//   «Новый магазин» — начать заново; если магазин есть — с подтверждением, старый удаляется;
//   «Удалить магазин» — с подтверждением (вместе с достижениями и статистикой, docs/12 §8).
//   «Присоединиться» (этап 14а) — никнейм и код комнаты; ждать, пока Host подтвердит вход.
//   «Вернуться в комнату <код>» (этап 14б, S14б-5) — первой кнопкой, пока сервер ждёт игрока (30 с после обрыва,
//   перезагрузки страницы или «Выйти» у Host); подтверждение Host не нужно.
//   «Найти комнату» (этап 14в, S14в-4) — экран списка публичных комнат (room-browser.js); в «Присоединиться» —
//   поле пароля. Исключённый из комнаты видит окно «Вас исключили из комнаты» с причиной (docs/09 §11).
// Управление как в меню паузы: стрелки / крестовина — пункт, E / A — нажать, Esc / B — «Нет» в подтверждении.

import { formatMoney } from '../rendering/hud.js';
import { ensureFocus, handleMenuInput } from './menu-navigation.js';
import { PASSWORD_MAX } from '../net/protocol.js';

/** Длина никнейма (server/protocol.mjs). ВРЕМЕННО. */
export const MAX_NICKNAME = 16;

const escape = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

export class MainMenu {
  /**
   * @param {HTMLElement} root  #main-menu
   * @param {{ summary: () => ({ day: number|null, balanceCents: number|null, defeat: boolean } | null),
   *   onContinue: () => { ok: boolean, reason?: string }, onNew: () => void, onDelete: () => void }} actions
   */
  constructor(root, { summary, onContinue, onNew, onDelete, onJoin = null, onCancelJoin = () => {}, nickname = () => '', resumable = () => null, onResume = null, onFind = null, updateReady = () => false, onUpdate = () => {}, version = '' }) {
    this.root = root;
    /** Новая версия игры скачана (этап 17а, S17а-1а): над кнопками — «Доступна новая версия» и «Обновить». */
    this.updateReady = updateReady;
    this.onUpdate = onUpdate;
    /** Версия игры в правом нижнем углу (этап 17б, S17б-3а): 8 знаков версии сборки, при разработке — «dev». */
    this.version = version;
    this.onFind = onFind;
    /** Причина исключения для окна «Вас исключили» (режим 'kicked'). */
    this.kickReason = '';
    this.resumable = resumable;
    this.onResume = onResume;
    /** Код комнаты, кнопка которой сейчас нарисована (перерисовка, когда ожидание сервера кончилось). */
    this.resumeShown = null;
    this.onJoin = onJoin;
    this.onCancelJoin = onCancelJoin;
    this.nickname = nickname;
    /** 'menu' | 'join' (ввод никнейма и кода) | 'waiting' (ждём решения Host) | 'resuming' (возвращаемся в комнату)
     *  | 'kicked' (окно «Вас исключили»). */
    this.mode = 'menu';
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
    this.mode = 'menu';
    this.message = message;
    this.root.hidden = false;
    this.render();
  }

  hide() {
    this.root.hidden = true;
    document.activeElement?.blur?.();
  }

  /** Большое окно «Вас исключили из комнаты» с причиной (docs/09 §11, ERROR_HANDLING §10.3). */
  showKicked(reason) {
    this.confirm = null;
    this.mode = 'kicked';
    this.kickReason = reason;
    this.message = '';
    this.root.hidden = false;
    this.render('kicked-ok');
  }

  async #join() {
    const nickname = this.root.querySelector('[data-field="nickname"]')?.value.trim() ?? '';
    const code = this.root.querySelector('[data-field="code"]')?.value.trim() ?? '';
    const password = this.root.querySelector('[data-field="password"]')?.value ?? '';
    if (!nickname || !code) {
      this.message = 'Введите никнейм и код комнаты';
      this.render();
      return;
    }
    await this.startJoin(nickname, code, password);
  }

  /**
   * Запрос на вход (из «Присоединиться» и «Найти комнату»): ждать решения Host; отказ — снова ввод кода.
   * @returns {Promise<void>}
   */
  async startJoin(nickname, code, password = '') {
    this.root.hidden = false;
    this.confirm = null;
    this.joinCode = code;
    this.mode = 'waiting';
    this.message = '';
    this.render('cancel-join');
    const result = await this.onJoin(nickname, code, password);
    if (this.mode !== 'waiting') return; // игрок отменил ожидание
    if (result.ok) this.hide();
    else {
      this.mode = 'join';
      this.message = result.reason;
      this.render();
    }
  }

  async #resume() {
    this.mode = 'resuming';
    this.message = '';
    this.render();
    const result = await this.onResume();
    if (this.mode !== 'resuming') return;
    this.mode = 'menu';
    if (result.ok) this.hide();
    else {
      this.message = result.reason;
      this.render();
    }
  }

  #onClick(action) {
    if (!action) return;
    if (action === 'update') {
      this.onUpdate();
    } else if (action === 'resume') {
      this.#resume();
    } else if (action === 'find') {
      this.onFind?.();
    } else if (action === 'kicked-ok') {
      this.mode = 'menu';
      this.render();
    } else if (action === 'join') {
      this.mode = 'join';
      this.message = '';
      this.render();
    } else if (action === 'join-go') {
      this.#join();
    } else if (action === 'join-back') {
      this.mode = 'menu';
      this.message = '';
      this.render('join');
    } else if (action === 'cancel-join') {
      this.mode = 'join';
      this.onCancelJoin();
      this.message = 'Ожидание отменено';
      this.render();
    } else if (action === 'continue') {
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
    if (back && this.mode !== 'menu') {
      this.#onClick(this.mode === 'waiting' ? 'cancel-join' : 'join-back');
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
    if (this.mode === 'join') {
      buttons = `
        <label class="room-field">Никнейм
          <input type="text" data-field="nickname" maxlength="${MAX_NICKNAME}" value="${escape(this.nickname())}" autocomplete="off">
        </label>
        <label class="room-field">Код комнаты
          <input type="text" data-field="code" maxlength="6" autocomplete="off" autocapitalize="characters" value="${escape(this.joinCode ?? '')}">
        </label>
        <label class="room-field">Пароль (если есть)
          <input type="text" data-field="password" maxlength="${PASSWORD_MAX}" autocomplete="off">
        </label>
        <button type="button" data-main="join-go">Войти</button>
        <button type="button" data-main="join-back">Назад</button>`;
    } else if (this.mode === 'kicked') {
      buttons = `<p class="main-menu-kicked">Вас исключили из комнаты</p>
        <p class="main-menu-question">Причина: ${escape(this.kickReason)}</p>
        <button type="button" data-main="kicked-ok">OK</button>`;
    } else if (this.mode === 'resuming') {
      buttons = '<p class="main-menu-question">Возвращаемся в комнату…</p>';
    } else if (this.mode === 'waiting') {
      buttons = `<p class="main-menu-question">Ждём, пока Host подтвердит вход…</p>
        <button type="button" data-main="cancel-join">Отмена</button>`;
    } else if (this.confirm) {
      const question = this.confirm === 'new'
        ? 'Начать новый магазин? Текущий будет удалён безвозвратно — вместе с достижениями и статистикой.'
        : 'Удалить магазин? Это нельзя отменить — достижения и статистика тоже удалятся.';
      buttons = `<p class="main-menu-question">${question}</p>
        <button type="button" data-main="yes">Да</button>
        <button type="button" data-main="no">Нет</button>`;
    } else {
      const room = this.onResume ? this.resumable() : null;
      this.resumeShown = room?.code ?? null;
      const update = this.updateReady()
        ? '<p class="menu-note">Доступна новая версия</p><button type="button" data-main="update">Обновить</button>'
        : '';
      buttons = `
        ${update}
        ${room ? `<button type="button" data-main="resume">Вернуться в комнату ${escape(room.code)}</button>` : ''}
        ${save ? '<button type="button" data-main="continue">Продолжить</button>' : ''}
        <button type="button" data-main="new">Новый магазин</button>
        ${save ? '<button type="button" data-main="delete">Удалить магазин</button>' : ''}
        ${this.onFind ? '<button type="button" data-main="find">Найти комнату</button>' : ''}
        ${this.onJoin ? '<button type="button" data-main="join">Присоединиться</button>' : ''}`;
    }
    this.root.innerHTML = `
      <div class="menu-panel pause-panel main-menu-panel">
        <p class="menu-title">Supermarket Paradise</p>
        ${about}
        ${buttons}
        ${this.message ? `<p class="menu-note main-menu-message" role="status">${escape(this.message)}</p>` : ''}
      </div>
      ${this.version ? `<p class="main-menu-version">Версия ${escape(this.version)}</p>` : ''}`;
    const target = focusAction && this.root.querySelector(`[data-main="${focusAction}"]`);
    if (target) target.focus({ preventScroll: true });
    else ensureFocus(this.root);
  }

  /** Каждый кадр: меню повторяет положение и масштаб холста. */
  layout(canvasRect) {
    // Сервер перестал ждать — кнопка «Вернуться в комнату» исчезает.
    if (this.isOpen && this.mode === 'menu' && !this.confirm && this.onResume && (this.resumable()?.code ?? null) !== this.resumeShown) this.render();
    Object.assign(this.root.style, {
      left: `${canvasRect.left}px`,
      top: `${canvasRect.top}px`,
      width: `${canvasRect.width}px`,
      height: `${canvasRect.height}px`,
      fontSize: `${Math.max(6, (canvasRect.height / 360) * 8)}px`,
    });
  }
}

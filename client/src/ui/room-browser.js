// Экран «Найти комнату» (этап 14в; docs/03 §4, решение пользователя S14в-4): открывается из главного меню.
//   Список публичных комнат, которые принимают новых игроков: название, Host, игроки N/8, день, замок.
//   Поиск по названию и Host, «Есть свободные места», сортировка по игрокам или дню; обновление раз в 5 с
//   (ВРЕМЕННО) и кнопкой «Обновить». Комната с замком — сначала пароль; дальше — как «Присоединиться»
//   (ждать, пока Host подтвердит вход).
// Список приходит по отдельному соединению без входа (NetClient.listRooms), пока экран открыт.
// Управление как в меню: стрелки / крестовина — пункт, E / A — нажать, Esc / B — назад.

import { ensureFocus, handleMenuInput } from './menu-navigation.js';
import { MAX_NICKNAME } from './main-menu.js';
import { LOCK_MARK } from './room-screen.js';
import { PASSWORD_MAX, ROOM_LIST_INTERVAL_SECONDS, ROOM_LIST_REFRESH_SECONDS } from '../net/protocol.js';

const escape = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** Пауза перед поиском после ввода в поле. ВРЕМЕННО. */
const SEARCH_DELAY_MS = 300;

/** Строка комнаты: «Название — Host · 3/8 · день 5 [пароль]». */
export function roomRowText(room) {
  return `${room.name} — ${room.host} · ${room.players}/${room.max} · день ${room.day}${room.locked ? ` ${LOCK_MARK}` : ''}`;
}

export class RoomBrowser {
  /**
   * @param {HTMLElement} root  #room-browser
   * @param {{ net: import('../net/net-client.js').NetClient, onJoin: (nickname: string, code: string, password: string) => void,
   *   onBack: () => void }} options
   */
  constructor(root, { net, onJoin, onBack }) {
    this.root = root;
    this.net = net;
    this.onJoin = onJoin;
    this.onBack = onBack;
    this.rooms = [];
    this.message = '';
    /** Ввод пароля для комнаты с замком: строка списка или null. */
    this.asking = null;
    this.timer = null;
    this.searchTimer = null;
    this.loading = false;
    root.addEventListener('click', (event) => this.#onClick(event.target.closest('[data-browse]')));
    root.addEventListener('input', (event) => {
      if (event.target.dataset.field !== 'query') return;
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.refresh(), SEARCH_DELAY_MS);
    });
    root.addEventListener('change', (event) => {
      if (event.target.dataset.field === 'free' || event.target.dataset.field === 'sort') this.refresh();
    });
  }

  get isOpen() {
    return !this.root.hidden;
  }

  open() {
    this.root.hidden = false;
    this.asking = null;
    this.message = '';
    this.rooms = [];
    this.#renderAll();
    this.refresh();
    this.timer = setInterval(() => {
      if (!this.asking) this.refresh();
    }, ROOM_LIST_REFRESH_SECONDS * 1000);
  }

  close() {
    this.root.hidden = true;
    clearInterval(this.timer);
    clearTimeout(this.searchTimer);
    this.timer = null;
    this.net.closeList();
    document.activeElement?.blur?.();
  }

  #field(name) {
    return this.root.querySelector(`[data-field="${name}"]`);
  }

  /** Запросить список с текущими поиском и фильтрами. */
  async refresh() {
    if (!this.isOpen) return;
    if (this.loading) {
      this.again = true;
      return;
    }
    this.loading = true;
    const result = await this.net.listRooms({
      query: this.#field('query')?.value ?? '',
      freeOnly: Boolean(this.#field('free')?.checked),
      sort: this.#field('sort')?.value === 'day' ? 'day' : 'players',
    });
    this.loading = false;
    if (!this.isOpen) return;
    if (result.ok) {
      this.rooms = result.rooms;
      this.message = this.rooms.length === 0 ? 'Публичных комнат не найдено' : '';
    } else if (result.busy) {
      // Сервер отвечает не чаще раза в секунду: повторить чуть позже.
      setTimeout(() => this.refresh(), ROOM_LIST_INTERVAL_SECONDS * 1000);
      return;
    } else {
      this.rooms = [];
      this.message = result.reason;
    }
    this.#renderList();
    if (this.again) {
      this.again = false;
      this.refresh();
    }
  }

  #onClick(button) {
    if (!button) return;
    const action = button.dataset.browse;
    if (action === 'back') this.back();
    else if (action === 'refresh') this.refresh();
    else if (action === 'room') {
      const room = this.rooms.find((r) => r.code === button.dataset.code);
      if (!room) return;
      const nickname = this.#nickname();
      if (!nickname) return;
      if (room.locked) {
        this.asking = room;
        this.#renderAll('password');
      } else {
        this.#join(nickname, room.code, '');
      }
    } else if (action === 'password-go' && this.asking) {
      const password = this.#field('password')?.value ?? '';
      if (!password) {
        this.message = 'Введите пароль';
        this.#renderMessage();
        return;
      }
      this.#join(this.nickname, this.asking.code, password);
    } else if (action === 'password-back') {
      this.asking = null;
      this.#renderAll();
    }
  }

  #nickname() {
    const nickname = this.#field('nickname')?.value.trim() ?? this.nickname ?? '';
    if (!nickname) {
      this.message = 'Введите никнейм';
      this.#renderMessage();
      this.#field('nickname')?.focus({ preventScroll: true });
      return '';
    }
    this.nickname = nickname;
    return nickname;
  }

  #join(nickname, code, password) {
    this.close();
    this.onJoin(nickname, code, password);
  }

  back() {
    if (this.asking) {
      this.asking = null;
      this.#renderAll();
      return;
    }
    this.close();
    this.onBack();
  }

  handleInput({ nav, select, back }) {
    if (back) {
      this.back();
      return;
    }
    handleMenuInput(this.root, { nav, select });
  }

  /** Весь экран: поля, список, сообщение. Поля перерисовываются только здесь — ввод не теряется. */
  #renderAll(focus = null) {
    const body = this.asking
      ? `
        <p class="main-menu-question">Пароль для «${escape(this.asking.name)}»</p>
        <label class="room-field">Пароль
          <input type="text" data-field="password" maxlength="${PASSWORD_MAX}" autocomplete="off">
        </label>
        <button type="button" data-browse="password-go">Войти</button>
        <button type="button" data-browse="password-back">Назад к списку</button>`
      : `
        <label class="room-field">Никнейм
          <input type="text" data-field="nickname" maxlength="${MAX_NICKNAME}" value="${escape(this.nickname ?? this.net.nickname)}" autocomplete="off">
        </label>
        <label class="room-field">Поиск по названию и Host
          <input type="text" data-field="query" maxlength="40" value="${escape(this.query ?? '')}" autocomplete="off">
        </label>
        <div class="browser-filters">
          <label class="room-check"><input type="checkbox" data-field="free" ${this.free ? 'checked' : ''}> Есть свободные места</label>
          <label class="room-field">Сортировка
            <select data-field="sort">
              <option value="players" ${this.sort !== 'day' ? 'selected' : ''}>По игрокам</option>
              <option value="day" ${this.sort === 'day' ? 'selected' : ''}>По дню</option>
            </select>
          </label>
        </div>
        <button type="button" data-browse="refresh">Обновить</button>
        <div class="browser-list" role="list"></div>
        <button type="button" data-browse="back">Назад</button>`;
    this.#keepFilters();
    this.root.innerHTML = `
      <div class="menu-panel pause-panel room-panel browser-panel">
        <p class="menu-title">Найти комнату</p>
        ${body}
        <p class="menu-note main-menu-message" role="status"></p>
      </div>`;
    this.#renderList();
    this.#renderMessage();
    const target = focus && this.#field(focus);
    if (target) target.focus({ preventScroll: true });
    else ensureFocus(this.root);
  }

  /** Запомнить поиск и фильтры: экран пароля их стирает, а после «Назад к списку» они нужны снова. */
  #keepFilters() {
    const query = this.#field('query');
    if (!query) return;
    this.query = query.value;
    this.free = Boolean(this.#field('free')?.checked);
    this.sort = this.#field('sort')?.value;
    this.nickname = this.#field('nickname')?.value.trim() || this.nickname;
  }

  #renderList() {
    const list = this.root.querySelector('.browser-list');
    if (!list) return;
    const focusedCode = document.activeElement?.dataset?.browse === 'room' ? document.activeElement.dataset.code : null;
    list.innerHTML = this.rooms.map((r) => {
      const full = r.players >= r.max;
      return `<button type="button" role="listitem" data-browse="room" data-code="${escape(r.code)}" ${full ? 'disabled' : ''}>${escape(roomRowText(r))}${full ? ' — мест нет' : ''}</button>`;
    }).join('');
    if (focusedCode) list.querySelector(`[data-code="${CSS.escape(focusedCode)}"]`)?.focus({ preventScroll: true });
    this.#renderMessage();
  }

  #renderMessage() {
    const note = this.root.querySelector('.main-menu-message');
    if (!note) return;
    note.textContent = this.message;
    note.hidden = !this.message;
  }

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

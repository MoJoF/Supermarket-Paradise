// Раздел «Мультиплеер» в меню паузы (этап 14а; решение пользователя 2026-12-08: комната — из меню паузы).
//
//   Вне комнаты: никнейм и «Открыть комнату» — магазин уходит на сервер, игрок становится Host.
//   Host: код комнаты, игроки, запросы на вход «Принять / Отклонить», «Закрыть комнату» (магазин остаётся у Host).
//   Гость: код комнаты, игроки, «Выйти из комнаты».
// Этап 14б: у каждого игрока — ping (деления и мс; Host видит ping игроков, docs/03 §16) или «нет связи».
// Управление как в меню паузы: стрелки / крестовина — пункт, E / A — нажать, Esc / B — назад.

import { ensureFocus, handleMenuInput } from './menu-navigation.js';
import { MAX_NICKNAME } from './main-menu.js';
import { pingBars } from '../net/protocol.js';

const escape = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** Ping игрока для списка: мс, цвет — по делениям индикатора; «нет связи» — сервер его ждёт. */
function pingText(session) {
  if (session.offline) return '<span class="room-ping" data-bars="0">нет связи</span>';
  if (session.ping === null || session.ping === undefined) return '';
  return `<span class="room-ping" data-bars="${pingBars(session.ping)}">${session.ping} мс</span>`;
}

export class RoomScreen {
  /**
   * @param {HTMLElement} root  #room-screen
   * @param {{ net: import('../net/net-client.js').NetClient, game: import('../game/game.js').Game,
   *   onOpen: (nickname: string) => Promise<{ ok: boolean, reason?: string }>, onLeave: () => void, onBack?: () => void }} options
   */
  constructor(root, { net, game, onOpen, onLeave, onBack = () => {} }) {
    this.root = root;
    this.net = net;
    this.game = game;
    this.onOpen = onOpen;
    this.onLeave = onLeave;
    this.onBack = onBack;
    this.message = '';
    this.busy = false;
    this.renderedKey = '';
    root.addEventListener('click', (event) => this.#onClick(event.target.closest('[data-room]')));
  }

  get visible() {
    return !this.root.hidden;
  }

  show() {
    this.message = '';
    this.root.hidden = false;
    this.renderedKey = '';
    this.update();
  }

  hide() {
    this.root.hidden = true;
  }

  back() {
    this.onBack();
  }

  async #onClick(button) {
    if (!button || this.busy) return;
    const action = button.dataset.room;
    if (action === 'back') this.back();
    if (action === 'open') {
      const input = this.root.querySelector('[data-field="nickname"]');
      const nickname = input?.value.trim() ?? '';
      if (!nickname) {
        this.message = 'Введите никнейм';
      } else {
        this.busy = true;
        this.message = 'Подключение…';
        this.#render();
        const result = await this.onOpen(nickname);
        this.busy = false;
        this.message = result.ok ? '' : result.reason;
      }
    }
    if (action === 'accept' || action === 'reject') this.net.answer(button.dataset.id, action === 'accept');
    if (action === 'leave') this.onLeave();
    this.renderedKey = '';
    this.update();
  }

  handleInput({ nav, select }) {
    handleMenuInput(this.root, { nav, select });
  }

  /** Перерисовка только при изменении: иначе поле никнейма теряло бы ввод. */
  update() {
    if (!this.visible) return;
    const net = this.net;
    const key = JSON.stringify([net.status, net.link, net.code, net.requests, this.game.sessionList.map((s) => [s.nickname, s.offline, s.ping]), this.message, this.busy]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.#render();
  }

  #render() {
    const net = this.net;
    let body;
    if (!net.active) {
      body = `
        <p class="menu-note">Откройте комнату — до 8 игроков смогут вместе управлять этим магазином. Входят по коду, каждый вход подтверждаете вы.</p>
        <label class="room-field">Никнейм
          <input type="text" data-field="nickname" maxlength="${MAX_NICKNAME}" value="${escape(net.nickname)}" autocomplete="off">
        </label>
        <button type="button" data-room="open" ${this.busy ? 'disabled' : ''}>Открыть комнату</button>`;
    } else {
      const host = net.role === 'host';
      const players = this.game.sessionList.map((s, i) => `<li>${escape(s.nickname)}${i === 0 ? ' (Host)' : ''}${s.id === net.playerId ? ' — вы' : ''} ${pingText(s)}</li>`).join('');
      const requests = host && net.requests.length > 0
        ? `<p class="menu-note">Просятся войти:</p>${net.requests.map((r) => `
            <div class="room-request"><span>${escape(r.nickname)}</span>
              <button type="button" data-room="accept" data-id="${escape(r.requestId)}">Принять</button>
              <button type="button" data-room="reject" data-id="${escape(r.requestId)}">Отклонить</button>
            </div>`).join('')}`
        : '';
      body = `
        <p class="room-code">Код комнаты: <b>${escape(net.code)}</b></p>
        <p class="menu-note">Игроки (${this.game.sessionList.length} / 8):</p>
        <ul class="room-players">${players}</ul>
        ${requests}
        <button type="button" data-room="leave">${host ? 'Закрыть комнату' : 'Выйти из комнаты'}</button>`;
    }
    const focusedRoom = document.activeElement?.dataset?.room;
    this.root.innerHTML = `
      <div class="menu-panel pause-panel room-panel">
        <p class="menu-title">Мультиплеер</p>
        ${body}
        ${this.message ? `<p class="menu-note main-menu-message" role="status">${escape(this.message)}</p>` : ''}
        <button type="button" data-room="back">Назад</button>
      </div>`;
    const again = focusedRoom && this.root.querySelector(`[data-room="${focusedRoom}"]`);
    if (again) again.focus({ preventScroll: true });
    else ensureFocus(this.root);
  }

  layout(canvasRect) {
    this.update();
    Object.assign(this.root.style, {
      left: `${canvasRect.left}px`,
      top: `${canvasRect.top}px`,
      width: `${canvasRect.width}px`,
      height: `${canvasRect.height}px`,
      fontSize: `${Math.max(6, (canvasRect.height / 360) * 8)}px`,
    });
  }
}

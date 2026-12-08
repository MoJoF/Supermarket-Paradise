// Раздел «Мультиплеер» в меню паузы (этап 14а; решение пользователя 2026-12-08: комната — из меню паузы).
//
//   Вне комнаты: никнейм, название магазина, видимость, пароль и «Открыть комнату» — магазин уходит на сервер,
//   игрок становится Host.
//   Host: код и название комнаты, настройки доступа (меняются без закрытия, docs/03 §3), игроки с «Исключить»,
//   запросы на вход «Принять / Отклонить», «Закрыть комнату» (магазин остаётся у Host).
//   Гость: код и название комнаты, игроки, «Выйти из комнаты».
// Этап 14б: у каждого игрока — ping (деления и мс; Host видит ping игроков, docs/03 §16) или «нет связи».
// Этап 14в (S14в): название (по умолчанию «Магазин <никнейм>»), приватная по умолчанию, пароль для любой
//   комнаты, «Принимать новых игроков», исключение с причиной из списка или своей — с подтверждением.
// Этап 14г (S14г-3): комната восстанавливается сама — форма открытия показывает прежнюю видимость, а при прежнем
//   пароле — «Оставить прежний пароль» (пароль не отправляется — сервер оставит свой хеш).
// Управление как в меню паузы: стрелки / крестовина — пункт, E / A — нажать, Esc / B — назад.

import { ensureFocus, handleMenuInput } from './menu-navigation.js';
import { MAX_NICKNAME } from './main-menu.js';
import { KICK_REASONS, MAX_KICK_REASON, MAX_SHOP_NAME, PASSWORD_MAX, defaultShopName, pingBars } from '../net/protocol.js';

const escape = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** Своя причина исключения — последний вариант списка. */
const OWN_REASON = 'own';

/** Ping игрока для списка: мс, цвет — по делениям индикатора; «нет связи» — сервер его ждёт. */
function pingText(session) {
  if (session.offline) return '<span class="room-ping" data-bars="0">нет связи</span>';
  if (session.ping === null || session.ping === undefined) return '';
  return `<span class="room-ping" data-bars="${pingBars(session.ping)}">${session.ping} мс</span>`;
}

/** Замок у комнаты с паролем. ВРЕМЕННО: текстом до графики этапа 15. */
export const LOCK_MARK = '[пароль]';

export class RoomScreen {
  /**
   * @param {HTMLElement} root  #room-screen
   * @param {{ net: import('../net/net-client.js').NetClient, game: import('../game/game.js').Game,
   *   onOpen: (nickname: string, settings: object) => Promise<{ ok: boolean, reason?: string }>,
   *   onLeave: () => void, onBack?: () => void }} options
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
    /** Окно исключения: { playerId, nickname } или null. */
    this.kicking = null;
    root.addEventListener('click', (event) => this.#onClick(event.target.closest('[data-room]')));
    root.addEventListener('change', (event) => this.#onChange(event.target));
  }

  get visible() {
    return !this.root.hidden;
  }

  show() {
    this.message = '';
    this.kicking = null;
    this.root.hidden = false;
    this.renderedKey = '';
    this.update();
  }

  hide() {
    this.root.hidden = true;
  }

  back() {
    // Открыто окно исключения — «назад» его закрывает.
    if (this.kicking) {
      this.kicking = null;
      this.renderedKey = '';
      this.update();
      return;
    }
    this.onBack();
  }

  #field(name) {
    return this.root.querySelector(`[data-field="${name}"]`);
  }

  async #settings(settings, done) {
    this.busy = true;
    this.#render();
    const result = await this.net.setSettings(settings);
    this.busy = false;
    this.message = result.ok ? done : result.reason;
    this.renderedKey = '';
    this.update();
  }

  async #onClick(button) {
    if (!button || this.busy) return;
    const action = button.dataset.room;
    if (action === 'back') this.back();
    if (action === 'open') {
      const nickname = this.#field('nickname')?.value.trim() ?? '';
      if (!nickname) {
        this.message = 'Введите никнейм';
      } else {
        // Поля — до перерисовки «Подключение…».
        const typed = this.#field('password')?.value ?? '';
        const settings = {
          name: this.#field('name')?.value.trim() ?? '',
          visibility: this.#field('visibility')?.value === 'public' ? 'public' : 'private',
          // Новый пароль — задать; пусто и «Оставить прежний» — не отправлять (останется прежний); иначе — без пароля.
          password: typed || (this.#field('keep-password')?.checked ? undefined : null),
        };
        this.busy = true;
        this.message = 'Подключение…';
        this.#render();
        const result = await this.onOpen(nickname, settings);
        this.busy = false;
        this.message = result.ok ? '' : result.reason;
        // Пароль не остаётся в поле (иначе перерисовка перенесёт его в «Задать пароль» и в форму после закрытия).
        const passwordInput = this.#field('password');
        if (result.ok && passwordInput) passwordInput.value = '';
      }
    }
    if (action === 'accept' || action === 'reject') this.net.answer(button.dataset.id, action === 'accept');
    if (action === 'leave') this.onLeave();
    if (action === 'name') {
      await this.#settings({ name: this.#field('name')?.value.trim() ?? '' }, 'Название изменено');
      return;
    }
    if (action === 'password') {
      const password = this.#field('password')?.value ?? '';
      if (!password) this.message = 'Введите пароль';
      else {
        await this.#settings({ password }, 'Пароль задан');
        const input = this.#field('password');
        if (input) input.value = '';
        return;
      }
    }
    if (action === 'no-password') {
      await this.#settings({ password: null }, 'Пароль убран');
      return;
    }
    if (action === 'kick') {
      this.kicking = { playerId: button.dataset.id, nickname: button.dataset.nickname };
      this.message = '';
    }
    if (action === 'kick-cancel') this.kicking = null;
    if (action === 'kick-go' && this.kicking) {
      const choice = this.#field('kick-reason')?.value;
      const reason = choice === OWN_REASON ? this.#field('kick-text')?.value.trim() ?? '' : choice;
      this.net.kick(this.kicking.playerId, reason || KICK_REASONS[0]);
      this.kicking = null;
    }
    this.renderedKey = '';
    this.update();
  }

  /** Видимость и «Принимать новых» применяются сразу. */
  async #onChange(el) {
    if (!this.net.active || this.net.role !== 'host' || this.busy) return;
    if (el.dataset.field === 'visibility') {
      await this.#settings({ visibility: el.value === 'public' ? 'public' : 'private' }, el.value === 'public' ? 'Комната видна в списке' : 'Комната скрыта из списка');
    } else if (el.dataset.field === 'accepting') {
      await this.#settings({ accepting: el.checked }, el.checked ? 'Новые игроки могут проситься' : 'Новые игроки не принимаются');
    }
  }

  handleInput({ nav, select }) {
    handleMenuInput(this.root, { nav, select });
  }

  /** Перерисовка только при изменении. Введённый текст и фокус сохраняются (ping меняется каждую секунду). */
  update() {
    if (!this.visible) return;
    const net = this.net;
    const key = JSON.stringify([
      net.status, net.link, net.code, net.role, net.requests, net.settings,
      this.game.sessionList.map((s) => [s.id, s.nickname, s.offline, s.ping]),
      this.message, this.busy, this.kicking,
    ]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.#render();
  }

  #openForm() {
    const net = this.net;
    const nickname = net.nickname;
    const last = net.lastRoomSettings();
    const visibility = last?.visibility ?? 'private';
    return `
      <p class="menu-note">Откройте комнату — до 8 игроков смогут вместе управлять этим магазином. Каждый вход подтверждаете вы.</p>
      <label class="room-field">Никнейм
        <input type="text" data-field="nickname" maxlength="${MAX_NICKNAME}" value="${escape(nickname)}" autocomplete="off">
      </label>
      <label class="room-field">Название магазина
        <input type="text" data-field="name" maxlength="${MAX_SHOP_NAME}" value="${escape(this.game.shopName ?? '')}"
          placeholder="${escape(defaultShopName(nickname || '…'))}" autocomplete="off">
      </label>
      <label class="room-field">Видимость
        <select data-field="visibility">
          <option value="private" ${visibility === 'private' ? 'selected' : ''}>Приватная — вход по коду</option>
          <option value="public" ${visibility === 'public' ? 'selected' : ''}>Публичная — видна в списке</option>
        </select>
      </label>
      <label class="room-field">${last?.hasPassword ? 'Новый пароль (необязательно)' : 'Пароль (необязательно)'}
        <input type="text" data-field="password" maxlength="${PASSWORD_MAX}" autocomplete="off">
      </label>
      ${last?.hasPassword ? '<label class="room-check"><input type="checkbox" data-field="keep-password" checked> Оставить прежний пароль</label>' : ''}
      <button type="button" data-room="open" ${this.busy ? 'disabled' : ''}>Открыть комнату</button>`;
  }

  #kickForm() {
    const { nickname } = this.kicking;
    return `
      <p class="main-menu-question">Исключить ${escape(nickname)} из комнаты? Вернуться он не сможет, пока комната открыта.</p>
      <label class="room-field">Причина
        <select data-field="kick-reason">
          ${KICK_REASONS.map((r) => `<option value="${escape(r)}">${escape(r)}</option>`).join('')}
          <option value="${OWN_REASON}">Своя причина…</option>
        </select>
      </label>
      <label class="room-field">Своя причина
        <input type="text" data-field="kick-text" maxlength="${MAX_KICK_REASON}" autocomplete="off">
      </label>
      <button type="button" data-room="kick-go">Исключить</button>
      <button type="button" data-room="kick-cancel">Отмена</button>`;
  }

  #roomView() {
    const net = this.net;
    const host = net.role === 'host';
    const s = net.settings;
    const players = this.game.sessionList.map((p, i) => {
      const kick = host && p.id !== net.playerId
        ? ` <button type="button" class="room-kick" data-room="kick" data-id="${escape(p.id)}" data-nickname="${escape(p.nickname)}">Исключить</button>`
        : '';
      return `<li>${escape(p.nickname)}${i === 0 ? ' (Host)' : ''}${p.id === net.playerId ? ' — вы' : ''} ${pingText(p)}${kick}</li>`;
    }).join('');
    const requests = host && net.requests.length > 0
      ? `<p class="menu-note">Просятся войти:</p>${net.requests.map((r) => `
          <div class="room-request"><span>${escape(r.nickname)}</span>
            <button type="button" data-room="accept" data-id="${escape(r.requestId)}">Принять</button>
            <button type="button" data-room="reject" data-id="${escape(r.requestId)}">Отклонить</button>
          </div>`).join('')}`
      : '';
    const title = s ? `<p class="room-name">${escape(s.name)}${s.hasPassword ? ` ${LOCK_MARK}` : ''}</p>` : '';
    const access = host && s
      ? `
        <label class="room-field">Название магазина
          <input type="text" data-field="name" maxlength="${MAX_SHOP_NAME}" value="${escape(s.customName ?? '')}"
            placeholder="${escape(s.name)}" autocomplete="off">
        </label>
        <button type="button" data-room="name">Сохранить название</button>
        <label class="room-field">Видимость
          <select data-field="visibility">
            <option value="private" ${s.visibility === 'private' ? 'selected' : ''}>Приватная — вход по коду</option>
            <option value="public" ${s.visibility === 'public' ? 'selected' : ''}>Публичная — видна в списке</option>
          </select>
        </label>
        <label class="room-check"><input type="checkbox" data-field="accepting" ${s.accepting ? 'checked' : ''}> Принимать новых игроков</label>
        <label class="room-field">${s.hasPassword ? 'Новый пароль' : 'Пароль'}
          <input type="text" data-field="password" maxlength="${PASSWORD_MAX}" autocomplete="off">
        </label>
        <button type="button" data-room="password">Задать пароль</button>
        ${s.hasPassword ? '<button type="button" data-room="no-password">Убрать пароль</button>' : ''}`
      : '';
    return `
      ${title}
      <p class="room-code">Код комнаты: <b>${escape(net.code)}</b></p>
      <p class="menu-note">Игроки (${this.game.sessionList.length} / 8):</p>
      <ul class="room-players">${players}</ul>
      ${requests}
      ${access}
      <button type="button" data-room="leave">${host ? 'Закрыть комнату' : 'Выйти из комнаты'}</button>`;
  }

  #render() {
    const net = this.net;
    let body;
    if (!net.active) body = this.#openForm();
    else if (this.kicking && net.role === 'host') body = this.#kickForm();
    else body = this.#roomView();
    // Перерисовка не должна стирать то, что игрок печатает или выбрал (причина исключения), и сбивать фокус.
    const typed = new Map([...this.root.querySelectorAll('input[type="text"][data-field], select[data-field]')].map((el) => [el.dataset.field, el.value]));
    // «Оставить прежний пароль» — выбор игрока, тоже не сбрасывается («Принимать новых» — от сервера).
    const keep = this.#field('keep-password')?.checked;
    const active = document.activeElement;
    const focusedRoom = active?.dataset?.room;
    const focusedId = active?.dataset?.id;
    const focusedField = active?.dataset?.field;
    this.root.innerHTML = `
      <div class="menu-panel pause-panel room-panel">
        <p class="menu-title">Мультиплеер</p>
        ${body}
        ${this.message ? `<p class="menu-note main-menu-message" role="status">${escape(this.message)}</p>` : ''}
        <button type="button" data-room="back">Назад</button>
      </div>`;
    for (const [field, value] of typed) {
      const el = this.#field(field);
      if (el && (el.type === 'text' || el.tagName === 'SELECT')) el.value = value;
    }
    const keepBox = this.#field('keep-password');
    if (keepBox && keep !== undefined) keepBox.checked = keep;
    const again = (focusedField && this.#field(focusedField))
      || (focusedRoom && this.root.querySelector(`[data-room="${focusedRoom}"]${focusedId ? `[data-id="${CSS.escape(focusedId)}"]` : ''}`));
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

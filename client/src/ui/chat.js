// Чат комнаты (этап 14в; docs/03 §20, docs/09 §11–12, решения пользователя S14в-7).
//
//   - Левый нижний угол, над репутацией; поверх компьютера и меню паузы. Только в комнате.
//   - Закрыт: последние 10 сообщений, каждое видно 10 с и гаснет (ВРЕМЕННО); нажатия проходят насквозь.
//   - Открыт (Enter или кнопка «Чат»): поле ввода и вся история (до 100) с прокруткой. Enter — отправить и закрыть,
//     Esc — закрыть. Если игрок прокрутил вверх, новые сообщения его не сдвигают (docs/09 §12 «История»).
//   - У сообщения — время ЧЧ:ММ; системные — другим цветом и без никнейма; текст можно выделить и скопировать.
//   - Текст — только через textContent (SECURITY: пользовательский текст).
// ВРЕМЕННО: вид — до графики этапа 15.

import { CHAT_FADE_SECONDS, CHAT_VISIBLE, MAX_CHAT_LENGTH } from '../net/protocol.js';

/** Низ чата: столько пикселей мира от нижнего края холста. ВРЕМЕННО. */
const CHAT_BOTTOM = 68;

/** Последняя секунда показа — угасание. */
const FADE_OUT_SECONDS = 1;

/** Время сообщения: часы и минуты (docs/09 §12). */
export function chatTime(at) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Прозрачность сообщения в закрытом чате: 1 — видно, 0 — погасло.
 * @param {number} ageSeconds  сколько секунд назад получено
 */
export function chatOpacity(ageSeconds) {
  if (ageSeconds >= CHAT_FADE_SECONDS) return 0;
  return Math.min(1, (CHAT_FADE_SECONDS - ageSeconds) / FADE_OUT_SECONDS);
}

/** Прокручено до конца (с допуском в пару пикселей): тогда новые сообщения прокручивают вниз. */
const atBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4;

export class ChatBox {
  /**
   * @param {HTMLElement} root  #chat
   * @param {HTMLButtonElement} button  #chat-button
   * @param {{ net: import('../net/net-client.js').NetClient, onOpenChange?: (open: boolean) => void }} options
   *   Время — часы сети (net.now): по ним отмечено получение сообщений.
   */
  constructor(root, button, { net, onOpenChange = () => {} }) {
    this.root = root;
    this.button = button;
    this.net = net;
    this.now = () => net.now();
    this.onOpenChange = onOpenChange;
    this.open = false;
    this.renderedKey = '';
    this.renderedOpen = null;

    root.innerHTML = `
      <ol class="chat-log" aria-live="polite"></ol>
      <form class="chat-form" hidden>
        <input type="text" class="chat-input" maxlength="${MAX_CHAT_LENGTH}" autocomplete="off" enterkeyhint="send"
          aria-label="Сообщение в чат" placeholder="Сообщение…">
      </form>`;
    this.log = root.querySelector('.chat-log');
    this.form = root.querySelector('.chat-form');
    this.input = root.querySelector('.chat-input');

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#submit();
    });
    // Esc закрывает чат, а не открывает паузу: событие не доходит до клавиатуры игры.
    this.input.addEventListener('keydown', (event) => {
      if (event.code === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    });
    button.addEventListener('click', () => {
      button.blur();
      if (this.open) this.close();
      else this.show();
    });
  }

  /** Можно ли открыть чат: только в комнате. */
  get available() {
    return this.net.active;
  }

  show() {
    if (!this.available || this.open) return;
    this.open = true;
    this.form.hidden = false;
    this.root.classList.add('chat-open');
    this.update();
    this.log.scrollTop = this.log.scrollHeight;
    this.input.focus({ preventScroll: true });
    this.onOpenChange(true);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.form.hidden = true;
    this.root.classList.remove('chat-open');
    this.input.blur();
    this.update();
    this.onOpenChange(false);
  }

  #submit() {
    const text = this.input.value;
    if (text.trim() === '') {
      this.close();
      return;
    }
    const result = this.net.sendChat(text);
    if (!result.ok) {
      // Текст остаётся в поле: его можно исправить.
      this.input.setCustomValidity(result.reason);
      this.input.reportValidity?.();
      this.input.setCustomValidity('');
      return;
    }
    this.input.value = '';
    this.close();
  }

  /** Сообщения, которые показываются сейчас: открыт — вся история; закрыт — последние 10, ещё не погасшие. */
  #visible() {
    const chat = this.net.chat;
    if (this.open) return chat;
    const now = this.now();
    return chat.slice(-CHAT_VISIBLE).filter((m) => chatOpacity((now - m.receivedAt) / 1000) > 0);
  }

  #item(m) {
    const li = document.createElement('li');
    li.className = `chat-${m.kind}`;
    li.dataset.received = String(m.receivedAt);
    const time = document.createElement('span');
    time.className = 'chat-time';
    time.textContent = chatTime(m.at);
    li.append(time, ' ');
    if (m.kind === 'player') {
      const name = document.createElement('b');
      name.className = 'chat-name';
      name.textContent = `${m.nickname}:`;
      li.append(name, ' ');
    }
    li.append(document.createTextNode(m.text));
    return li;
  }

  /** Каждый кадр: перестроить список при новых сообщениях, обновить угасание. */
  update() {
    if (!this.available && this.open) this.close();
    const visible = this.#visible();
    const key = `${this.net.chatVersion}:${this.open}:${visible.length}:${visible[0]?.id ?? ''}`;
    if (key !== this.renderedKey) {
      const stick = !this.open || this.renderedOpen !== this.open || atBottom(this.log);
      this.renderedKey = key;
      this.renderedOpen = this.open;
      this.log.replaceChildren(...visible.map((m) => this.#item(m)));
      // Читает старые сообщения — позиция сохраняется (docs/09 §12).
      if (stick) this.log.scrollTop = this.log.scrollHeight;
    }
    if (!this.open) {
      const now = this.now();
      for (const li of this.log.children) li.style.opacity = String(chatOpacity((now - Number(li.dataset.received)) / 1000));
    } else {
      for (const li of this.log.children) li.style.opacity = '';
    }
  }

  /**
   * Положение: левый нижний угол холста над репутацией; кнопка «Чат» — справа от панели уровня.
   * @param {DOMRect} canvasRect
   * @param {{ x: number, y: number, w: number, h: number }} buttonBox  кнопка в пикселях мира
   * @param {number} worldWidth
   * @param {number} worldHeight
   * @param {boolean} hidden  главное меню и т. п.
   */
  layout(canvasRect, buttonBox, worldWidth, worldHeight, hidden) {
    const k = canvasRect.width / worldWidth;
    const off = hidden || !this.available;
    this.root.hidden = off;
    this.button.hidden = off;
    if (off) return;
    this.update();
    // Низ чата — над панелью репутации, её изменениями и подписью сцены (до 66 пикселей мира от низа,
    // hud.js, scene-renderer.js); ширина — 45% экрана.
    Object.assign(this.root.style, {
      left: `${canvasRect.left + 6 * k}px`,
      bottom: `${window.innerHeight - (canvasRect.top + (worldHeight - CHAT_BOTTOM) * k)}px`,
      width: `${worldWidth * 0.45 * k}px`,
      maxHeight: `${(worldHeight * 0.75 - CHAT_BOTTOM) * k}px`,
      fontSize: `${Math.max(6, 8 * k)}px`,
    });
    Object.assign(this.button.style, {
      left: `${canvasRect.left + buttonBox.x * k}px`,
      top: `${canvasRect.top + buttonBox.y * k}px`,
      height: `${buttonBox.h * k}px`,
      fontSize: `${Math.max(6, 8 * k)}px`,
    });
  }
}

/**
 * Клавиша Enter вне полей ввода — открыть чат (docs/10: «Отправить сообщение в чат — Enter»). На кнопке тоже:
 * чат работает поверх компьютера и меню (docs/09 §12), а пункты там нажимаются E / A.
 */
export function isChatOpenKey(event) {
  if (event.code !== 'Enter' && event.code !== 'NumpadEnter') return false;
  const tag = event.target?.tagName;
  return !(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable);
}

// Клиент мультиплеера (этапы 14а–14б, docs/03 §7–16). Сервер авторитетен: клиент шлёт намерения и команды,
// а его Game — только копия для рисования (applyNetState).
//
//   - Своё движение предсказывается сразу (docs/03 §9) и поправляется по последнему обработанному
//     сервером вводу (inputSeq): позиция сервера + повтор неподтверждённых шагов.
//   - Чужие персонажи, покупатели и сотрудники плавно идут к присланной позиции (интерполяция).
//   - Уведомления: новые с сервера добавляются в свои (свои — например, «запрос на вход» — не пропадают).
//   - 14б: состояние приходит изменениями с номером (delta.js); пропуск — один запрос полного.
//     Ping раз в секунду, потери — по последним замерам. Обрыв или 10 с тишины — переподключение:
//     попытки через 1, 2, 4, 8 с, потом каждые 8 с, пока сервер ждёт (30 с). Неподтверждённые команды
//     после возвращения уходят снова с тем же commandId. Комната запоминается: после перезагрузки страницы
//     можно вернуться (resumeInfo).

import { applyNetState } from '../game/save/net-state.js';
import { setCommandTransport } from './command-bus.js';
import { patch } from './delta.js';
import {
  PING_INTERVAL_SECONDS,
  PING_LOST_SECONDS,
  PING_WINDOW,
  PROTOCOL_VERSION,
  RECONNECT_WAIT_SECONDS,
  SERVER_WAIT_SECONDS,
  SILENCE_RECONNECT_SECONDS,
  reconnectDelay,
} from './protocol.js';

/** За сколько секунд чужие фигурки доходят до присланной позиции: интервал состояния 10 Гц. ВРЕМЕННО. */
export const INTERPOLATION_SECONDS = 0.1;
/** Дальше этого фигурка не «едет», а сразу ставится (переход между сценами, появление). ВРЕМЕННО. */
const SNAP_DISTANCE = 96;
/** Порт сервера по умолчанию (server/index.mjs). ВРЕМЕННО. */
export const DEFAULT_SERVER_PORT = 8081;

const TOKEN_KEY = 'supermarket-paradise-net-token';
const NICKNAME_KEY = 'supermarket-paradise-nickname';
/** Комната, в которой игрок был: { code, playerId, role, at } — at обновляется, пока связь есть. */
const ROOM_KEY = 'supermarket-paradise-net-room';

/** Сроки соединения, с. Тесты передают меньшие. */
const DEFAULT_TIMING = {
  reconnectWait: RECONNECT_WAIT_SECONDS,
  serverWait: SERVER_WAIT_SECONDS,
  silence: SILENCE_RECONNECT_SECONDS,
  ping: PING_INTERVAL_SECONDS,
  pingLost: PING_LOST_SECONDS,
  delay: reconnectDelay,
};

/** Адрес сервера: ?server=ws://… или тот же компьютер, что отдал страницу, порт 8081. */
export function defaultServerUrl(location, params) {
  const custom = params.get('server');
  if (custom) return custom;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.hostname}:${DEFAULT_SERVER_PORT}`;
}

/** Игрок может идти сам: не за компьютером, меню, кассой, строительством и действием с удержанием. */
function canPredict(session) {
  return !session.computerOpen && !session.menuOpen && !session.build && !session.cashier && !session.transfer && !session.interaction.isHolding;
}

export class NetClient {
  /**
   * @param {{ game: import('../game/game.js').Game, storage: Storage | null, url: string,
   *   WebSocketImpl?: typeof WebSocket, events?: object, timing?: Partial<typeof DEFAULT_TIMING>, now?: () => number }} options
   *   events: onRequest(request), onPlayersChanged(), onClosed(reason, role) — комната закрыта или вернуться не удалось
   */
  constructor({ game, storage, url, WebSocketImpl = globalThis.WebSocket, events = {}, timing = {}, now = () => Date.now() }) {
    this.game = game;
    this.storage = storage;
    this.url = url;
    this.WebSocketImpl = WebSocketImpl;
    this.events = events;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.now = now;
    this.ws = null;
    /** 'offline' | 'connecting' | 'ready' | 'pending' | 'room' */
    this.status = 'offline';
    /** Связь в комнате: 'online' | 'reconnecting'. */
    this.link = 'online';
    /** Переподключение: { since, attempt, timer }. */
    this.reconnect = null;
    /** 'host' | 'guest' | null */
    this.role = null;
    this.code = null;
    this.playerId = null;
    /** Запросы на вход, которые ждут решения Host. @type {{ requestId: string, nickname: string }[]} */
    this.requests = [];
    this.seq = 0;
    /** Шаги ввода, ещё не обработанные сервером: { seq, move, dt }. */
    this.pending = [];
    /** Неподтверждённые команды: commandId → { command, resolve }. Повторяются после возвращения. */
    this.commands = new Map();
    this.tracks = new Map();
    this.serverNotices = new Set();
    /** Компьютер закрыт здесь, а сервер ещё не ответил: не открывать его снова запоздавшим состоянием. */
    this.closingComputer = false;
    this.waiters = [];
    /** Последнее полное состояние (с применёнными изменениями) и его номер; ждём полное — изменения пропускаются. */
    this.base = null;
    this.stateSeq = null;
    this.awaitingFull = false;
    /** Ping: последний замер, мс (null — нет ответа), доля потерь 0…1, отправленные без ответа. */
    this.ping = null;
    this.loss = 0;
    this.pingResults = [];
    this.pings = new Map();
    this.nextPing = 1;
    this.lastPingAt = 0;
    this.lastMessageAt = 0;
    /** Host без связи: до какого времени сервер его ждёт (мс по this.now) или null. */
    this.hostAwayUntil = null;
    this.timer = null;
  }

  get active() {
    return this.status === 'room';
  }

  get isGuest() {
    return this.active && this.role === 'guest';
  }

  get nickname() {
    return this.#read(NICKNAME_KEY) ?? '';
  }

  /** Связь есть, но сервер молчит дольше 3 с: «Ожидание ответа сервера» (docs/03 §12). */
  get waiting() {
    return this.active && this.link === 'online' && this.now() - this.lastMessageAt > this.timing.serverWait * 1000;
  }

  /** Сколько секунд сервер ещё ждёт Host (для надписи у гостей) или null. */
  get hostAwaySeconds() {
    if (this.hostAwayUntil === null) return null;
    return Math.max(0, Math.ceil((this.hostAwayUntil - this.now()) / 1000));
  }

  /**
   * Комната, в которую можно вернуться (после перезагрузки страницы или «Выйти»), пока сервер ждёт.
   * @returns {{ code: string, playerId: string, role: string } | null}
   */
  resumeInfo() {
    if (this.status !== 'offline') return null;
    try {
      const info = JSON.parse(this.#read(ROOM_KEY) ?? 'null');
      if (!info || typeof info.code !== 'string' || typeof info.playerId !== 'string') return null;
      return this.now() - info.at < this.timing.reconnectWait * 1000 ? info : null;
    } catch {
      return null;
    }
  }

  forgetRoom() {
    try {
      this.storage?.removeItem(ROOM_KEY);
    } catch {
      // хранилище недоступно
    }
  }

  #rememberRoom() {
    if (this.code && this.playerId) this.#write(ROOM_KEY, JSON.stringify({ code: this.code, playerId: this.playerId, role: this.role, at: this.now() }));
  }

  #read(key) {
    try {
      return this.storage?.getItem(key) ?? null;
    } catch {
      return null; // хранилище недоступно — живём без него
    }
  }

  #write(key, value) {
    try {
      this.storage?.setItem(key, value);
    } catch (error) {
      console.warn('Не удалось сохранить', key, error);
    }
  }

  #send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }

  /** Ждать сообщения одного из типов (ответ на запрос). */
  #wait(types, ms = 10000) {
    return new Promise((resolve) => {
      const waiter = { types, resolve };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve({ type: 'error', message: 'Сервер не отвечает' });
      }, ms);
      waiter.resolve = (m) => {
        clearTimeout(timer);
        resolve(m);
      };
      this.waiters.push(waiter);
    });
  }

  /** Открыть соединение и представиться. @returns {Promise<{ ok: boolean, reason?: string, ws?: WebSocket }>} */
  async #open(nickname) {
    const ws = new this.WebSocketImpl(this.url);
    this.ws = ws;
    const opened = await new Promise((resolve) => {
      ws.onopen = () => resolve(true);
      ws.onerror = () => resolve(false);
      ws.onclose = () => resolve(false);
    });
    if (!opened || this.ws !== ws) {
      if (this.ws === ws) this.ws = null;
      return { ok: false, reason: `Нет связи с сервером (${this.url})` };
    }
    ws.onmessage = (event) => this.#onMessage(ws, JSON.parse(event.data));
    ws.onclose = () => this.#onClose(ws);
    this.lastMessageAt = this.now();
    this.#startTimer();
    this.#send({ type: 'hello', v: PROTOCOL_VERSION, nickname, token: this.#read(TOKEN_KEY) ?? undefined });
    const reply = await this.#wait(['welcome', 'error']);
    if (this.ws !== ws) return { ok: false, reason: 'Соединение закрыто' };
    if (reply.type !== 'welcome') return { ok: false, reason: reply.message ?? 'Сервер отказал' };
    this.#write(TOKEN_KEY, reply.token);
    this.#write(NICKNAME_KEY, reply.nickname);
    return { ok: true, ws };
  }

  /**
   * Подключиться и представиться. @returns {Promise<{ ok: boolean, reason?: string }>}
   * @param {string} nickname
   */
  async connect(nickname) {
    if (this.ws) this.disconnect();
    this.status = 'connecting';
    const result = await this.#open(nickname);
    if (!result.ok) {
      this.disconnect();
      return result;
    }
    this.status = 'ready';
    return { ok: true };
  }

  /** Host: открыть комнату со своим магазином (снимок save-format). */
  async openRoom(nickname, save) {
    const connected = await this.connect(nickname);
    if (!connected.ok) return connected;
    this.#send({ type: 'room.open', save });
    const reply = await this.#wait(['room.opened', 'error']);
    if (reply.type !== 'room.opened') {
      this.disconnect();
      return { ok: false, reason: reply.message ?? 'Комната не открылась' };
    }
    this.role = 'host';
    this.#enterRoom(reply);
    return { ok: true, code: reply.code };
  }

  /** Гость: попросить вход по коду; ответ — после решения Host. */
  async join(nickname, code) {
    const connected = await this.connect(nickname);
    if (!connected.ok) return connected;
    this.#send({ type: 'room.join', code });
    const first = await this.#wait(['join.pending', 'join.rejected', 'error']);
    if (first.type !== 'join.pending') {
      this.disconnect();
      return { ok: false, reason: first.reason ?? first.message ?? 'Вход не удался' };
    }
    this.status = 'pending';
    this.code = first.code;
    // Решения Host ждём без ограничения: игрок может отменить ожидание.
    const reply = await this.#wait(['join.accepted', 'join.rejected', 'closed'], 24 * 3600 * 1000);
    if (reply.type !== 'join.accepted') {
      this.disconnect();
      return { ok: false, reason: reply.reason ?? 'Вход не удался' };
    }
    this.role = 'guest';
    this.#enterRoom(reply);
    return { ok: true, code: reply.code };
  }

  /** Вернуться в комнату из главного меню (после перезагрузки страницы или «Выйти»), без подтверждения Host. */
  async resume(nickname, info = this.resumeInfo()) {
    if (!info) return { ok: false, reason: 'Комната уже закрыта' };
    const connected = await this.connect(nickname);
    if (!connected.ok) return connected;
    this.#send({ type: 'room.resume', code: info.code, playerId: info.playerId });
    const reply = await this.#wait(['room.resumed', 'resume.rejected', 'error']);
    if (reply.type !== 'room.resumed') {
      this.disconnect();
      this.forgetRoom();
      return { ok: false, reason: reply.reason ?? reply.message ?? 'Вернуться не удалось' };
    }
    this.role = reply.role;
    this.#enterRoom(reply);
    return { ok: true, code: reply.code };
  }

  /** Host: принять или отклонить запрос на вход. */
  answer(requestId, accept) {
    this.requests = this.requests.filter((r) => r.requestId !== requestId);
    this.#send({ type: 'join.answer', requestId, accept });
    this.events.onPlayersChanged?.();
  }

  /** Выйти из комнаты сразу (гость — уходит, Host — комната закрывается) и отключиться. */
  leave() {
    this.#send({ type: 'room.leave' });
    this.forgetRoom();
    this.disconnect();
  }

  /**
   * Отключиться, не выходя: сервер ждёт 30 с, в главном меню — «Вернуться в комнату» (Host — «Выйти», S14б-4).
   */
  suspend() {
    this.#rememberRoom();
    this.disconnect();
  }

  disconnect() {
    const ws = this.ws;
    this.ws = null;
    this.#reset();
    if (ws) ws.close();
  }

  #reset() {
    this.status = 'offline';
    this.link = 'online';
    if (this.reconnect) clearTimeout(this.reconnect.timer);
    this.reconnect = null;
    this.role = null;
    this.code = null;
    this.playerId = null;
    this.requests = [];
    this.pending = [];
    this.tracks.clear();
    this.serverNotices.clear();
    for (const { resolve } of this.commands.values()) resolve({ ok: false, code: 'OFFLINE', reason: 'Нет соединения с сервером' });
    this.commands.clear();
    for (const w of this.waiters) w.resolve({ type: 'closed', reason: 'Соединение закрыто' });
    this.waiters = [];
    this.base = null;
    this.stateSeq = null;
    this.awaitingFull = false;
    this.ping = null;
    this.loss = 0;
    this.pingResults = [];
    this.pings.clear();
    this.hostAwayUntil = null;
    this.closingComputer = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    setCommandTransport(null);
  }

  /** Связь оборвалась сама. В комнате — переподключение; иначе — как раньше, конец. */
  #onClose(ws) {
    if (this.ws !== ws) return; // закрыли сами
    this.ws = null;
    if (this.active) {
      this.#lost();
      return;
    }
    // Ожидание входа или подключение: ждущий ответа (join, connect) получит «Соединение закрыто».
    this.#reset();
  }

  // ---------- переподключение (docs/03 §12) ----------

  /** Начать переподключение: мир затемнён, команды ждут, попытки по расписанию. */
  #lost() {
    if (this.link === 'reconnecting') return;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.link = 'reconnecting';
    this.reconnect = { since: this.now(), attempt: 0, timer: null };
    for (const p of this.pings.keys()) this.pings.delete(p);
    this.ping = null;
    this.#scheduleAttempt();
    this.events.onPlayersChanged?.();
  }

  #scheduleAttempt() {
    const r = this.reconnect;
    if (!r) return;
    r.attempt += 1;
    const delay = this.timing.delay(r.attempt) * 1000;
    const left = this.timing.reconnectWait * 1000 - (this.now() - r.since);
    if (left <= 0) {
      this.#giveUp('Связь с комнатой потеряна');
      return;
    }
    r.timer = setTimeout(() => this.#attempt(), Math.min(delay, left));
  }

  async #attempt() {
    const r = this.reconnect;
    if (!r || this.link !== 'reconnecting') return;
    if (this.now() - r.since >= this.timing.reconnectWait * 1000) {
      this.#giveUp('Связь с комнатой потеряна');
      return;
    }
    const opened = await this.#open(this.nickname);
    if (this.reconnect !== r) return;
    if (!opened.ok) {
      if (this.ws) {
        const ws = this.ws;
        this.ws = null;
        ws.onclose = null;
        ws.close();
      }
      this.#scheduleAttempt();
      return;
    }
    this.#send({ type: 'room.resume', code: this.code, playerId: this.playerId });
    const reply = await this.#wait(['room.resumed', 'resume.rejected', 'room.closed', 'error']);
    if (this.reconnect !== r) return;
    if (reply.type === 'room.resumed') {
      this.link = 'online';
      this.reconnect = null;
      this.#enterRoom(reply);
      // Неподтверждённые команды — снова, с теми же ID: выполненные сервер не повторит (docs/03 §10).
      for (const { command } of this.commands.values()) this.#send({ type: 'command', ...command });
      return;
    }
    if (reply.type === 'error' && reply.message === 'Сервер не отвечает') {
      this.#scheduleAttempt();
      return;
    }
    this.#giveUp(reply.reason ?? reply.message ?? 'Связь с комнатой потеряна');
  }

  #giveUp(reason) {
    const role = this.role;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.forgetRoom();
    this.#reset();
    this.events.onClosed?.(reason, role);
  }

  // ---------- ping и тишина ----------

  #startTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => this.#tick(), 250);
  }

  #tick() {
    if (!this.ws || this.link !== 'online') return;
    const now = this.now();
    // Ответа нет дольше PING_LOST_SECONDS — пакет потерян.
    for (const [id, sentAt] of this.pings) {
      if (now - sentAt > this.timing.pingLost * 1000) {
        this.pings.delete(id);
        this.#pingResult(false);
        this.ping = null;
      }
    }
    if (now - this.lastPingAt >= this.timing.ping * 1000) {
      this.lastPingAt = now;
      const id = this.nextPing;
      this.nextPing += 1;
      this.pings.set(id, now);
      this.#send({ type: 'ping', id, rtt: this.ping ?? undefined });
    }
    if (this.active) {
      this.#rememberRoom();
      if (now - this.lastMessageAt > this.timing.silence * 1000) this.#lost();
    }
  }

  #pingResult(ok) {
    this.pingResults.push(ok);
    if (this.pingResults.length > PING_WINDOW) this.pingResults.shift();
    this.loss = this.pingResults.filter((x) => !x).length / this.pingResults.length;
  }

  // ---------- комната ----------

  #enterRoom(reply) {
    this.status = 'room';
    this.link = 'online';
    this.code = reply.code;
    this.playerId = reply.playerId;
    this.pending = [];
    this.tracks.clear();
    // Первое состояние — для показа сразу; изменения начнутся после полного, которое сервер пришлёт следом.
    this.base = null;
    this.stateSeq = null;
    this.awaitingFull = true;
    this.#applyState(reply.state);
    this.hostAwayUntil = reply.hostAwaySeconds ? this.now() + reply.hostAwaySeconds * 1000 : null;
    this.#rememberRoom();
    setCommandTransport((command) => this.#command(command));
    this.events.onPlayersChanged?.();
  }

  #command(command) {
    if (command.action === 'computer.close') this.closingComputer = true;
    return new Promise((resolve) => {
      if (!this.active) {
        resolve({ ok: false, code: 'OFFLINE', reason: 'Нет соединения с сервером' });
        return;
      }
      // Без связи команда ждёт возвращения и уйдёт тогда (docs/03 §12: очередь неподтверждённых команд).
      this.commands.set(command.commandId, {
        command,
        resolve: (result) => {
          if (command.action === 'computer.close') this.closingComputer = false;
          resolve(result);
        },
      });
      if (this.link === 'online') this.#send({ type: 'command', ...command });
    });
  }

  #onMessage(ws, m) {
    if (ws !== this.ws) return;
    this.lastMessageAt = this.now();
    const waiter = this.waiters.find((w) => w.types.includes(m.type));
    if (waiter) {
      this.waiters = this.waiters.filter((w) => w !== waiter);
      waiter.resolve(m);
      return;
    }
    switch (m.type) {
      case 'pong': {
        const sentAt = this.pings.get(m.id);
        if (sentAt !== undefined) {
          this.pings.delete(m.id);
          this.ping = Math.round(this.now() - sentAt);
          this.#pingResult(true);
        }
        break;
      }
      case 'state':
        if (this.active) this.#onState(m);
        break;
      case 'command.result': {
        const entry = this.commands.get(m.commandId);
        this.commands.delete(m.commandId);
        entry?.resolve(m.result);
        break;
      }
      case 'join.request':
        if (this.requests.some((r) => r.requestId === m.requestId)) break;
        this.requests.push({ requestId: m.requestId, nickname: m.nickname });
        this.events.onRequest?.(m);
        break;
      case 'join.cancelled':
        this.requests = this.requests.filter((r) => r.requestId !== m.requestId);
        this.events.onPlayersChanged?.();
        break;
      // ВРЕМЕННО: уведомлениями, пока нет чата (S14б-7; в 14в — в чат, docs/09 §11).
      case 'player.joined':
        this.game.notifications.push(`${m.nickname} вошёл в комнату`, 'info');
        this.events.onPlayersChanged?.();
        break;
      case 'player.left':
        this.game.notifications.push(m.reason === 'timeout' ? `${m.nickname} не вернулся` : `${m.nickname} вышел из комнаты`, 'info');
        this.events.onPlayersChanged?.();
        break;
      case 'player.offline':
        if (m.host) this.hostAwayUntil = this.now() + m.seconds * 1000;
        this.game.notifications.push(`${m.nickname}: связь потеряна`, 'warning');
        this.events.onPlayersChanged?.();
        break;
      case 'player.online':
        if (m.host) this.hostAwayUntil = null;
        this.game.notifications.push(`${m.nickname} восстановил соединение`, 'info');
        this.events.onPlayersChanged?.();
        break;
      case 'room.closed': {
        const role = this.role;
        this.ws = null;
        this.forgetRoom();
        this.#reset();
        ws.close();
        this.events.onClosed?.(m.reason, role);
        break;
      }
      case 'error':
        console.warn('Сервер:', m.code, m.message);
        break;
      default:
        break;
    }
  }

  /** Состояние: полное — новая база; изменение — к базе, если номер подряд; иначе один запрос полного (docs/03 §11). */
  #onState(m) {
    if (m.full) {
      this.base = m.full;
      this.stateSeq = m.seq;
      this.awaitingFull = false;
      this.#applyState(this.base);
      return;
    }
    if (this.awaitingFull) return;
    if (m.base !== this.stateSeq) {
      this.awaitingFull = true;
      this.#send({ type: 'state.full' });
      return;
    }
    this.base = patch(this.base, m.delta);
    this.stateSeq = m.seq;
    this.#applyState(this.base);
  }

  // ---------- состояние ----------

  /** Позиции фигурок, которые рисуются сейчас: от них начинается плавный ход к новой. */
  #figures() {
    const game = this.game;
    const list = [];
    for (const s of game.sessionList) if (s.id !== this.playerId) list.push([`p:${s.id}`, s.player]);
    for (const c of game.customers.customers) list.push([`c:${c.id}`, c]);
    for (const m of game.staff.members) list.push([`s:${m.id}`, m]);
    return list;
  }

  #applyState(state) {
    const game = this.game;
    const before = new Map(this.#figures().map(([key, f]) => [key, { x: f.x, y: f.y, sceneId: f.sceneId }]));
    const known = new Set(game.sessions.keys());
    applyNetState(game, state, { ownId: this.playerId });
    this.#mergeNotices(state.notifications);

    // Чужие фигурки: от нарисованной позиции к присланной за INTERPOLATION_SECONDS.
    this.tracks.clear();
    for (const [key, figure] of this.#figures()) {
      const was = before.get(key);
      const far = !was || was.sceneId !== figure.sceneId || Math.hypot(was.x - figure.x, was.y - figure.y) > SNAP_DISTANCE;
      if (far) {
        figure.prevX = figure.x;
        figure.prevY = figure.y;
        continue;
      }
      this.tracks.set(key, { figure, sx: was.x, sy: was.y, tx: figure.x, ty: figure.y, t: 0 });
      figure.x = was.x;
      figure.y = was.y;
      figure.prevX = was.x;
      figure.prevY = was.y;
    }

    // Свой персонаж: позиция сервера + повтор шагов, которые сервер ещё не обработал.
    const own = game.sessions.get(this.playerId);
    if (!own) return;
    if (this.closingComputer) own.computerOpen = false;
    const server = own.serverPlayer;
    this.pending = this.pending.filter((p) => p.seq > own.inputSeq);
    const p = own.player;
    const fresh = !known.has(own.id);
    if (fresh || !canPredict(own)) {
      Object.assign(p, server);
      p.prevX = p.x;
      p.prevY = p.y;
      return;
    }
    const shownX = p.x;
    const shownY = p.y;
    Object.assign(p, { sceneId: server.sceneId, x: server.x, y: server.y });
    for (const step of this.pending) p.update(step.dt, step.move, game.scenes);
    // Рисуется от прежней позиции: поправка не дёргает персонажа, если сцена та же.
    if (Math.hypot(p.x - shownX, p.y - shownY) < SNAP_DISTANCE) {
      p.prevX = shownX;
      p.prevY = shownY;
    } else {
      p.prevX = p.x;
      p.prevY = p.y;
    }
  }

  /** Уведомления сервера: новые (которых на сервере не было на прошлом состоянии) — в свои. */
  #mergeNotices(data) {
    if (!data) return;
    const now = new Set([...(data.visible ?? []), ...(data.queue ?? [])].map((n) => `${n.type}\u0000${n.text}`));
    for (const n of [...(data.visible ?? []), ...(data.queue ?? [])]) {
      const key = `${n.type}\u0000${n.text}`;
      if (!this.serverNotices.has(key)) this.game.notifications.push(n.text, n.type);
    }
    this.serverNotices = now;
  }

  // ---------- шаг клиента ----------

  /**
   * Шаг клиента в комнате (вместо game.update): ввод — серверу, своё движение — сразу, чужие — плавно.
   * @param {number} dt
   * @param {object} intent  то же намерение, что game.update
   */
  step(dt, intent) {
    const game = this.game;
    this.seq += 1;
    const online = this.link === 'online';
    if (online) this.#send({ type: 'input', seq: this.seq, intent });
    const own = game.sessions.get(this.playerId);
    // Без связи свой персонаж стоит: сервер ввод не получит.
    if (own && online && canPredict(own)) {
      const move = { x: intent.move.x, y: intent.move.y };
      this.pending.push({ seq: this.seq, move, dt });
      game.asSession(own.id, () => own.player.update(dt, move, game.scenes));
    } else if (own) {
      own.player.prevX = own.player.x;
      own.player.prevY = own.player.y;
    }
    for (const track of this.tracks.values()) {
      const { figure } = track;
      track.t = Math.min(1, track.t + dt / INTERPOLATION_SECONDS);
      figure.prevX = figure.x;
      figure.prevY = figure.y;
      figure.x = track.sx + (track.tx - track.sx) * track.t;
      figure.y = track.sy + (track.ty - track.sy) * track.t;
    }
    game.notifications.update(dt, game.computerOpen);
  }
}

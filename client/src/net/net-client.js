// Клиент мультиплеера (этап 14а, docs/03 §7–12). Сервер авторитетен: клиент шлёт намерения и команды,
// а его Game — только копия для рисования (applyNetState).
//
//   - Своё движение предсказывается сразу (docs/03 §9) и поправляется по последнему обработанному
//     сервером вводу (inputSeq): позиция сервера + повтор неподтверждённых шагов.
//   - Чужие персонажи, покупатели и сотрудники плавно идут к присланной позиции (интерполяция).
//   - Уведомления: новые с сервера добавляются в свои (свои — например, «запрос на вход» — не пропадают).
// ВРЕМЕННО (этап 14б): нет ping, переподключения, повтора команд, ожидания 30 с, дельт.

import { applyNetState } from '../game/save/net-state.js';
import { setCommandTransport } from './command-bus.js';

/** За сколько секунд чужие фигурки доходят до присланной позиции: интервал состояния 10 Гц. ВРЕМЕННО. */
export const INTERPOLATION_SECONDS = 0.1;
/** Дальше этого фигурка не «едет», а сразу ставится (переход между сценами, появление). ВРЕМЕННО. */
const SNAP_DISTANCE = 96;
/** Порт сервера по умолчанию (server/index.mjs). ВРЕМЕННО. */
export const DEFAULT_SERVER_PORT = 8081;

const TOKEN_KEY = 'supermarket-paradise-net-token';
const NICKNAME_KEY = 'supermarket-paradise-nickname';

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
   *   WebSocketImpl?: typeof WebSocket, events?: object }} options
   *   events: onRequest(request), onPlayersChanged(), onClosed(reason, role) — комната закрыта или связь потеряна
   */
  constructor({ game, storage, url, WebSocketImpl = globalThis.WebSocket, events = {} }) {
    this.game = game;
    this.storage = storage;
    this.url = url;
    this.WebSocketImpl = WebSocketImpl;
    this.events = events;
    this.ws = null;
    /** 'offline' | 'connecting' | 'ready' | 'pending' | 'room' */
    this.status = 'offline';
    /** 'host' | 'guest' | null */
    this.role = null;
    this.code = null;
    this.playerId = null;
    /** Запросы на вход, которые ждут решения Host. @type {{ requestId: string, nickname: string }[]} */
    this.requests = [];
    this.seq = 0;
    /** Шаги ввода, ещё не обработанные сервером: { seq, move, dt }. */
    this.pending = [];
    this.commands = new Map();
    this.tracks = new Map();
    this.serverNotices = new Set();
    /** Компьютер закрыт здесь, а сервер ещё не ответил: не открывать его снова запоздавшим состоянием. */
    this.closingComputer = false;
    this.waiters = [];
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

  /**
   * Подключиться и представиться. @returns {Promise<{ ok: boolean, reason?: string }>}
   * @param {string} nickname
   */
  async connect(nickname) {
    if (this.ws) this.disconnect();
    this.status = 'connecting';
    const ws = new this.WebSocketImpl(this.url);
    this.ws = ws;
    const opened = await new Promise((resolve) => {
      ws.onopen = () => resolve(true);
      ws.onerror = () => resolve(false);
    });
    if (!opened || this.ws !== ws) {
      this.status = 'offline';
      this.ws = null;
      return { ok: false, reason: `Нет связи с сервером (${this.url})` };
    }
    ws.onmessage = (event) => this.#onMessage(JSON.parse(event.data));
    ws.onclose = () => this.#onClose(ws);
    this.#send({ type: 'hello', nickname, token: this.#read(TOKEN_KEY) ?? undefined });
    const reply = await this.#wait(['welcome', 'error']);
    if (reply.type !== 'welcome') {
      this.disconnect();
      return { ok: false, reason: reply.message ?? 'Сервер отказал' };
    }
    this.#write(TOKEN_KEY, reply.token);
    this.#write(NICKNAME_KEY, reply.nickname);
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

  /** Host: принять или отклонить запрос на вход. */
  answer(requestId, accept) {
    this.requests = this.requests.filter((r) => r.requestId !== requestId);
    this.#send({ type: 'join.answer', requestId, accept });
    this.events.onPlayersChanged?.();
  }

  /** Выйти из комнаты (Host — комната закрывается) и отключиться. */
  leave() {
    this.#send({ type: 'room.leave' });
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
    this.role = null;
    this.code = null;
    this.playerId = null;
    this.requests = [];
    this.pending = [];
    this.tracks.clear();
    this.serverNotices.clear();
    for (const resolve of this.commands.values()) resolve({ ok: false, code: 'OFFLINE', reason: 'Нет соединения с сервером' });
    this.commands.clear();
    for (const w of this.waiters) w.resolve({ type: 'closed', reason: 'Соединение закрыто' });
    this.waiters = [];
    setCommandTransport(null);
  }

  #onClose(ws) {
    if (this.ws !== ws) return; // закрыли сами
    const wasActive = this.active;
    const role = this.role;
    this.ws = null;
    this.#reset();
    if (wasActive) this.events.onClosed?.('Соединение с сервером потеряно', role);
  }

  #enterRoom(reply) {
    this.status = 'room';
    this.code = reply.code;
    this.playerId = reply.playerId;
    this.pending = [];
    this.#applyState(reply.state);
    setCommandTransport((command) => this.#command(command));
    this.events.onPlayersChanged?.();
  }

  #command(command) {
    if (command.action === 'computer.close') this.closingComputer = true;
    return new Promise((resolve) => {
      if (!this.ws) {
        resolve({ ok: false, code: 'OFFLINE', reason: 'Нет соединения с сервером' });
        return;
      }
      this.commands.set(command.commandId, (result) => {
        if (command.action === 'computer.close') this.closingComputer = false;
        resolve(result);
      });
      this.#send({ type: 'command', ...command });
    });
  }

  #onMessage(m) {
    const waiter = this.waiters.find((w) => w.types.includes(m.type));
    if (waiter) {
      this.waiters = this.waiters.filter((w) => w !== waiter);
      waiter.resolve(m);
      return;
    }
    switch (m.type) {
      case 'state':
        if (this.active) this.#applyState(m.state);
        break;
      case 'command.result': {
        const resolve = this.commands.get(m.commandId);
        this.commands.delete(m.commandId);
        resolve?.(m.result);
        break;
      }
      case 'join.request':
        this.requests.push({ requestId: m.requestId, nickname: m.nickname });
        this.events.onRequest?.(m);
        break;
      case 'join.cancelled':
        this.requests = this.requests.filter((r) => r.requestId !== m.requestId);
        this.events.onPlayersChanged?.();
        break;
      case 'player.joined':
        this.game.notifications.push(`${m.nickname} вошёл в комнату`, 'info');
        this.events.onPlayersChanged?.();
        break;
      case 'player.left':
        this.game.notifications.push(`${m.nickname} вышел из комнаты`, 'info');
        this.events.onPlayersChanged?.();
        break;
      case 'room.closed': {
        const ws = this.ws;
        const role = this.role;
        this.ws = null;
        this.#reset();
        ws?.close();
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
    this.#send({ type: 'input', seq: this.seq, intent });
    const own = game.sessions.get(this.playerId);
    if (own && canPredict(own)) {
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

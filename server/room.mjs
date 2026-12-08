// Комната мультиплеера (этап 14а, docs/03): общий магазин Host, до 8 игроков, авторитетная симуляция 20 Гц.
// Сетевого кода здесь нет: участник — объект с send(message); соединения держит index.mjs.

import { executeCommand } from '../client/src/game/commands.js';
import { LOCAL_SESSION_ID, moveIntent } from '../client/src/game/game.js';
import { encodeNetState } from '../client/src/game/save/net-state.js';
import { restoreGame } from '../client/src/game/save/save-format.js';

/** Шаг симуляции сервера: 20 Гц (ADR-007). */
export const TICK_SECONDS = 1 / 20;
/** Ограниченный catch-up: не больше шагов за один вызов таймера (ADR-007). ВРЕМЕННО 5, как на клиенте. */
export const MAX_CATCH_UP_STEPS = 5;
/** Состояние уходит игрокам каждый N-й шаг: 10 раз в секунду. ВРЕМЕННО (дельты — этап 14б). */
export const STATE_EVERY_TICKS = 2;
/** Игроков в комнате (docs/01: 8, настраивается сервером). */
export const MAX_PLAYERS = 8;
/** Очередь ввода игрока: при переполнении старые шаги сливаются. ВРЕМЕННО. */
export const MAX_QUEUED_INPUTS = 10;

/** Слить два намерения: движение — последнее, нажатия не теряются. */
function mergeIntent(older, newer) {
  return {
    ...newer,
    interactPressed: older.interactPressed || newer.interactPressed,
    takePressed: older.takePressed || newer.takePressed,
    dropPressed: older.dropPressed || newer.dropPressed,
    pointClick: older.pointClick || newer.pointClick,
    undoPressed: older.undoPressed || newer.undoPressed,
    redoPressed: older.redoPressed || newer.redoPressed,
    switchDir: newer.switchDir || older.switchDir,
  };
}

/** Удержание кнопок продолжается, нажатия — нет: так шагает игрок, чей ввод на шаг не успел. */
const continued = (intent) => ({
  ...intent,
  interactPressed: false,
  takePressed: false,
  dropPressed: false,
  pointClick: false,
  undoPressed: false,
  redoPressed: false,
  switchDir: 0,
  nav: { x: 0, y: 0 },
  buildTile: null,
});

export class Room {
  /**
   * @param {{ code: string, save: object, host: { nickname: string, send: (m: object) => void } }} options
   *   save — снимок магазина Host (save-format); при ошибке — SaveError из restoreGame
   */
  constructor({ code, save, host }) {
    this.code = code;
    this.game = restoreGame(save);
    this.closed = false;
    this.tick = 0;
    this.nextSession = 1;
    /** Участники по ID сессии; первый — Host. @type {Map<string, { sessionId: string, nickname: string, send: Function, inputs: object[], last: object }>} */
    this.members = new Map();
    /** Запросы на вход, ждущие решения Host. @type {Map<string, { nickname: string, send: Function, onAccept: Function }>} */
    this.requests = new Map();
    this.nextRequest = 1;

    // Сессия одиночной игры становится сессией Host.
    const hostSession = this.game.sessions.get(LOCAL_SESSION_ID);
    this.game.sessions.delete(LOCAL_SESSION_ID);
    hostSession.id = this.#newSessionId();
    hostSession.nickname = host.nickname;
    this.game.sessions.set(hostSession.id, hostSession);
    this.game.focusId = hostSession.id;
    this.hostId = hostSession.id;
    this.#addMember(hostSession.id, host);
  }

  #newSessionId() {
    const id = `p${this.nextSession}`;
    this.nextSession += 1;
    return id;
  }

  #addMember(sessionId, { nickname, send }) {
    const member = { sessionId, nickname, send, inputs: [], last: moveIntent({ x: 0, y: 0 }) };
    this.members.set(sessionId, member);
    return member;
  }

  get playerCount() {
    return this.members.size;
  }

  get isFull() {
    return this.members.size >= MAX_PLAYERS;
  }

  broadcast(message, exceptId = null) {
    for (const m of this.members.values()) if (m.sessionId !== exceptId) m.send(message);
  }

  state() {
    return encodeNetState(this.game);
  }

  // ---------- вход ----------

  /**
   * Запрос на вход: даже публичное подключение подтверждает Host (docs/03 §3).
   * @param {{ nickname: string, send: Function, onAccept: (sessionId: string) => void }} guest
   * @returns {{ ok: boolean, code?: string, reason?: string, requestId?: string }}
   */
  requestJoin(guest) {
    if (this.closed) return { ok: false, code: 'CLOSED', reason: 'Комната закрыта' };
    if (this.isFull) return { ok: false, code: 'FULL', reason: 'Комната заполнена' };
    const requestId = `r${this.nextRequest}`;
    this.nextRequest += 1;
    this.requests.set(requestId, guest);
    this.members.get(this.hostId).send({ type: 'join.request', requestId, nickname: guest.nickname });
    return { ok: true, requestId };
  }

  /** Гость передумал или отключился, пока ждал. */
  cancelRequest(requestId) {
    if (!this.requests.delete(requestId)) return;
    this.members.get(this.hostId)?.send({ type: 'join.cancelled', requestId });
  }

  /**
   * Решение Host по запросу. Проверку «это Host» делает вызывающий (по соединению).
   * @returns {{ ok: boolean, reason?: string }}
   */
  answerJoin(requestId, accept) {
    const guest = this.requests.get(requestId);
    if (!guest) return { ok: false, reason: 'Запрос уже не действует' };
    this.requests.delete(requestId);
    if (!accept) {
      guest.send({ type: 'join.rejected', reason: 'Host отклонил запрос' });
      return { ok: true };
    }
    if (this.isFull) {
      guest.send({ type: 'join.rejected', reason: 'Комната заполнена' });
      return { ok: false, reason: 'Комната заполнена' };
    }
    const sessionId = this.#newSessionId();
    // Внешность — по порядку входа (пользователь 2026-12-08): номер — сколько игроков уже входило.
    this.game.addSession({ id: sessionId, nickname: guest.nickname, order: this.nextSession - 2 });
    this.#addMember(sessionId, guest);
    guest.onAccept(sessionId);
    guest.send({ type: 'join.accepted', code: this.code, playerId: sessionId, state: this.state() });
    this.broadcast({ type: 'player.joined', nickname: guest.nickname }, sessionId);
    return { ok: true };
  }

  // ---------- игра ----------

  /** Ввод игрока на шаг; seq — номер для поправки предсказания движения. */
  pushInput(sessionId, seq, intent) {
    const member = this.members.get(sessionId);
    if (!member || !Number.isInteger(seq)) return;
    member.inputs.push({ seq, intent });
    while (member.inputs.length > MAX_QUEUED_INPUTS) {
      const [a, b] = member.inputs.splice(0, 2);
      member.inputs.unshift({ seq: b.seq, intent: mergeIntent(a.intent, b.intent) });
    }
  }

  /** Команда выполняется сразу, в порядке прихода: первый допустимый запрос побеждает (docs/03 §8). */
  command(sessionId, command) {
    return executeCommand(this.game, sessionId, command);
  }

  /** Один шаг симуляции 20 Гц. */
  step() {
    if (this.closed) return;
    const intents = new Map();
    for (const member of this.members.values()) {
      const next = member.inputs.shift();
      if (next) {
        member.last = next.intent;
        intents.set(member.sessionId, next.intent);
        this.game.sessions.get(member.sessionId).inputSeq = next.seq;
      } else {
        intents.set(member.sessionId, continued(member.last));
      }
    }
    this.game.update(TICK_SECONDS, intents);
    this.tick += 1;
    if (this.tick % STATE_EVERY_TICKS === 0) {
      const message = { type: 'state', state: this.state() };
      this.broadcast(message);
    }
  }

  // ---------- выход ----------

  /**
   * Игрок вышел. Гость: персонаж исчезает, коробка — на пол, швабра — в кабинет (docs/03 §13).
   * Host: комната закрывается, остальные отключаются (ожидание 30 с — этап 14б).
   * @returns {boolean} комната закрыта
   */
  leave(sessionId) {
    const member = this.members.get(sessionId);
    if (!member) return this.closed;
    if (sessionId === this.hostId) {
      this.close('Host закрыл комнату', { notifyHost: false });
      return true;
    }
    this.members.delete(sessionId);
    this.game.removeSession(sessionId);
    this.broadcast({ type: 'player.left', nickname: member.nickname });
    return false;
  }

  /** Закрыть комнату: ждущим входа — отказ, игрокам — «комната закрыта» (Host — если он не сам вышел). */
  close(reason, { notifyHost = true } = {}) {
    if (this.closed) return;
    this.closed = true;
    for (const guest of this.requests.values()) guest.send({ type: 'join.rejected', reason });
    this.requests.clear();
    for (const m of this.members.values()) if (notifyHost || m.sessionId !== this.hostId) m.send({ type: 'room.closed', reason });
  }
}

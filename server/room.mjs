// Комната мультиплеера (этапы 14а–14б, docs/03): общий магазин Host, до 8 игроков, авторитетная симуляция 20 Гц.
// Сетевого кода здесь нет: участник — объект с send(message | string); соединения держит index.mjs.
//
// 14б: обрыв связи не удаляет игрока — сервер ждёт его 30 с (Host — тоже, потом комната закрывается).
// Состояние уходит изменениями (net/delta.js) с номером; полное — периодически, при входе и по запросу.
//
// 14в: название, видимость, пароль и «Принимать новых» (меняет только Host, без закрытия комнаты); исключение
// с запретом повторного входа до закрытия комнаты; чат с историей и системными сообщениями сервера.
//
// 14г: комната восстанавливается из room.json магазина (shop-store.mjs) — прежние ID, настройки, чат;
// прежние игроки — «места» на 5 мин (входят без запроса Host); после перезапуска Host тоже без связи, а комната
// на паузе, пока он не вернётся. Пауза при перегрузке. Игроки узнаются по хешу токена (сам токен не хранится).

import { createHash, timingSafeEqual } from 'node:crypto';
import { executeCommand } from '../client/src/game/commands.js';
import { LOCAL_SESSION_ID, moveIntent } from '../client/src/game/game.js';
import { encodeNetState } from '../client/src/game/save/net-state.js';
import { restoreGame } from '../client/src/game/save/save-format.js';
import { diff } from '../client/src/net/delta.js';
import {
  CHAT_HISTORY,
  CHAT_INTERVAL_SECONDS,
  KICK_REASONS,
  MAX_CHAT_LENGTH,
  MAX_KICK_REASON,
  MAX_SHOP_NAME,
  OVERLOAD_PAUSE_SECONDS,
  OVERLOAD_STEP_MS,
  OVERLOAD_WINDOW_SECONDS,
  PASSWORD_ATTEMPTS,
  PASSWORD_LOCK_SECONDS,
  PASSWORD_MAX,
  PASSWORD_MIN,
  RECONNECT_WAIT_SECONDS,
  RESTORE_WAIT_SECONDS,
  cleanText,
  defaultShopName,
} from '../client/src/net/protocol.js';

const hashPassword = (password) => createHash('sha256').update(password, 'utf8').digest();

/**
 * Настройки комнаты от клиента (room.open, room.settings): только известные поля, проверенные.
 * name: строка (пустая — название по умолчанию); password: строка — задать, null — убрать.
 * @returns {{ ok: true, settings: object } | { ok: false, reason: string }}
 */
export function cleanSettings(raw) {
  if (!raw || typeof raw !== 'object') return { ok: true, settings: {} };
  const settings = {};
  if (raw.name !== undefined) {
    if (typeof raw.name === 'string' && raw.name.trim() === '') settings.name = null;
    else {
      const name = cleanText(raw.name, { max: MAX_SHOP_NAME });
      if (name === null) return { ok: false, reason: `Название — до ${MAX_SHOP_NAME} символов, обычный текст` };
      settings.name = name;
    }
  }
  if (raw.visibility !== undefined) {
    if (raw.visibility !== 'public' && raw.visibility !== 'private') return { ok: false, reason: 'Неверная видимость' };
    settings.visibility = raw.visibility;
  }
  if (raw.password !== undefined) {
    if (raw.password === null || raw.password === '') settings.password = null;
    else {
      const password = cleanText(raw.password, { min: PASSWORD_MIN, max: PASSWORD_MAX, trim: false });
      if (password === null) return { ok: false, reason: `Пароль — от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов` };
      settings.password = password;
    }
  }
  if (raw.accepting !== undefined) {
    if (typeof raw.accepting !== 'boolean') return { ok: false, reason: 'Неверная настройка' };
    settings.accepting = raw.accepting;
  }
  return { ok: true, settings };
}

/** Шаг симуляции сервера: 20 Гц (ADR-007). */
export const TICK_SECONDS = 1 / 20;
/** Ограниченный catch-up: не больше шагов за один вызов таймера (ADR-007). ВРЕМЕННО 5, как на клиенте. */
export const MAX_CATCH_UP_STEPS = 5;
/** Состояние уходит игрокам каждый N-й шаг: 10 раз в секунду. ВРЕМЕННО. */
export const STATE_EVERY_TICKS = 2;
/** Каждое N-е состояние — полное (раз в 30 с при 10 в секунду, docs/03 §9 «периодические полные снимки»). Решение пользователя S16б-4. */
export const FULL_STATE_EVERY = 300;
/** Игроков в комнате (docs/01: 8, настраивается сервером). */
export const MAX_PLAYERS = 8;
/** Очередь ввода игрока: при переполнении старые шаги сливаются. ВРЕМЕННО. */
export const MAX_QUEUED_INPUTS = 10;
/** Сколько шагов без ввода (продолжение) засчитывается за опоздавший ввод. ВРЕМЕННО (этап 16б). */
export const MAX_OWED_STEPS = 5;
/** Шагов в окне замера перегрузки (S14г-7). */
const OVERLOAD_WINDOW_TICKS = Math.round(OVERLOAD_WINDOW_SECONDS / (1 / 20));

const SESSION_ID = /^p[1-9][0-9]{0,5}$/;
const TOKEN_HASH = /^[0-9a-f]{64}$/;

/** Системные тексты паузы (docs/03 §18–19). */
const PAUSE_TEXTS = {
  host: { on: 'Сервер перезапущен: ждём Host', off: 'Host вернулся, игра продолжается' },
  overload: { on: 'Сервер перегружен, комната на паузе', off: 'Комната продолжает работу' },
};

/**
 * Прежние данные комнаты из room.json (shop-store.mjs), проверенные: файл свой, но мог испортиться.
 * @returns {{ hostId: string, nextSession: number, visibility: string, passwordHash: Buffer | null, accepting: boolean,
 *   guests: { playerId: string, nickname: string, tokenHash: string, order: number }[], chat: object[], nextChat: number } | null}
 */
export function cleanRestore(meta) {
  if (!meta || typeof meta !== 'object' || !SESSION_ID.test(meta.hostId) || !Number.isInteger(meta.nextSession)) return null;
  const guests = [];
  const ids = new Set([meta.hostId]);
  for (const g of Array.isArray(meta.guests) ? meta.guests : []) {
    if (guests.length >= MAX_PLAYERS - 1) break;
    if (!g || !SESSION_ID.test(g.playerId) || ids.has(g.playerId) || !TOKEN_HASH.test(g.tokenHash) || typeof g.nickname !== 'string') continue;
    ids.add(g.playerId);
    guests.push({ playerId: g.playerId, nickname: g.nickname.slice(0, 40), tokenHash: g.tokenHash, order: Number.isInteger(g.order) ? g.order : 0 });
  }
  const maxId = Math.max(...[...ids].map((id) => Number(id.slice(1))));
  const chat = (Array.isArray(meta.chat) ? meta.chat : [])
    .filter((m) => m && Number.isInteger(m.id) && typeof m.text === 'string' && (m.kind === 'player' || m.kind === 'system'))
    .slice(-CHAT_HISTORY);
  return {
    hostId: meta.hostId,
    nextSession: Math.max(meta.nextSession, maxId + 1),
    visibility: meta.visibility === 'public' ? 'public' : 'private',
    passwordHash: typeof meta.passwordHash === 'string' && /^[0-9a-f]{64}$/.test(meta.passwordHash) ? Buffer.from(meta.passwordHash, 'hex') : null,
    accepting: meta.accepting !== false,
    guests,
    chat,
    nextChat: Math.max(Number.isInteger(meta.nextChat) ? meta.nextChat : 1, ...chat.map((m) => m.id + 1)),
  };
}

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
   * @param {{ code: string, save: object, host: { nickname: string, tokenHash: string, send: ((m: object | string) => void) | null },
   *   settings?: object, reconnectSeconds?: number, now?: () => number, clock?: () => number }} options
   *   save — снимок магазина Host (save-format); при ошибке — SaveError из restoreGame.
   *   settings — проверенные cleanSettings: название, видимость (по умолчанию приватная, S14в-2), пароль.
   *   reconnectSeconds — сколько ждать отключившегося (тесты — меньше); now — часы в мс (тесты);
   *   clock — настоящее время сообщений чата (мс с 1970).
   *   host: { nickname, tokenHash, send } — send null: Host без связи (комната поднята после перезапуска, S14г-5).
   *   restore — прежние данные комнаты (room.json, 14г): ID игроков, настройки, чат, прежние игроки; settings — поверх.
   *   restoreSeconds — сколько держатся места прежних игроков и ждут Host после перезапуска (тесты — меньше).
   */
  constructor({
    code,
    save,
    host,
    settings = {},
    restore = null,
    reconnectSeconds = RECONNECT_WAIT_SECONDS,
    restoreSeconds = RESTORE_WAIT_SECONDS,
    now = () => performance.now(),
    clock = () => Date.now(),
  }) {
    this.code = code;
    this.game = restoreGame(save);
    this.closed = false;
    /** Закрыта из-за критической ошибки: состояние не пишется в снимки (S14г-8). */
    this.broken = false;
    /** Пауза: { reason: 'host' | 'overload', until: number | null } или null (docs/03 §18–19). */
    this.paused = null;
    /** Время последних шагов, мс (перегрузка, S14г-7). */
    this.stepTimes = [];
    this.stepTotal = 0;
    this.tick = 0;
    this.nextSession = 1;
    this.reconnectSeconds = reconnectSeconds;
    this.restoreSeconds = restoreSeconds;
    this.now = now;
    /** Номер последнего разосланного состояния и оно само (база для изменений). */
    this.stateSeq = 0;
    this.lastState = null;
    /** Участники по ID сессии; первый — Host. */
    this.members = new Map();
    /** Запросы на вход, ждущие решения Host. @type {Map<string, { nickname: string, tokenHash: string, send: Function, onAccept: Function }>} */
    this.requests = new Map();
    this.nextRequest = 1;
    this.clock = clock;
    /** Доступ (docs/03 §3): видимость, пароль (только его хеш), приём новых игроков. */
    this.visibility = 'private';
    this.passwordHash = null;
    this.accepting = true;
    /** Неверные пароли по адресу: { fails, until } (S14в-3). */
    this.attempts = new Map();
    /** Хеши токенов исключённых: не могут проситься снова, пока комната открыта (S14в-5). */
    this.banned = new Set();
    /** История чата: последние CHAT_HISTORY сообщений (docs/09 §12, S14в-7). */
    this.chat = [];
    this.nextChat = 1;

    // Сессия одиночной игры становится сессией Host (после восстановления — с прежним ID).
    const hostSession = this.game.sessions.get(LOCAL_SESSION_ID);
    this.game.sessions.delete(LOCAL_SESSION_ID);
    if (restore) this.nextSession = restore.nextSession;
    hostSession.id = restore ? restore.hostId : this.#newSessionId();
    hostSession.nickname = host.nickname;
    this.game.sessions.set(hostSession.id, hostSession);
    this.game.focusId = hostSession.id;
    this.hostId = hostSession.id;
    const hostMember = this.#addMember(hostSession.id, { ...host, send: host.send ?? (() => {}) });
    if (restore) {
      this.visibility = restore.visibility;
      this.passwordHash = restore.passwordHash;
      this.accepting = restore.accepting;
      this.chat = restore.chat;
      this.nextChat = restore.nextChat;
      // Прежние игроки: место держится restoreSeconds, персонаж появится, когда игрок вернётся (S14г-4).
      for (const g of restore.guests) {
        const member = this.#addMember(g.playerId, { nickname: g.nickname, tokenHash: g.tokenHash, send: () => {}, order: g.order });
        member.offline = true;
        member.offlineAt = now();
        member.wait = restoreSeconds;
        member.reserved = true;
      }
    }
    if (!host.send) {
      // Поднята после перезапуска: Host без связи, время стоит, пока он не вернётся (S14г-5).
      hostMember.offline = true;
      hostMember.offlineAt = now();
      hostMember.wait = restoreSeconds;
      this.game.setSessionOffline(this.hostId, true);
      this.pause('host');
    }
    this.#applySettings(settings);
  }

  #applySettings({ name, visibility, password, accepting }) {
    if (name !== undefined) this.game.shopName = name;
    if (visibility !== undefined) this.visibility = visibility;
    if (password !== undefined) this.passwordHash = password === null ? null : hashPassword(password);
    if (accepting !== undefined) this.accepting = accepting;
  }

  /** Название для списка и экрана «Мультиплеер»: своё или «Магазин <никнейм Host>». */
  get name() {
    return this.game.shopName ?? defaultShopName(this.host.nickname);
  }

  /** Настройки для игроков: пароль не уходит никому — только «есть пароль». */
  settings() {
    return { name: this.name, customName: this.game.shopName, visibility: this.visibility, hasPassword: this.passwordHash !== null, accepting: this.accepting };
  }

  /**
   * Host меняет настройки без закрытия комнаты (docs/03 §3). Проверку «это Host» делает вызывающий.
   * @param {object} settings  проверенные cleanSettings
   */
  updateSettings(settings) {
    this.#applySettings(settings);
    this.broadcast({ type: 'room.settings', settings: this.settings() });
  }

  /** Строка списка комнат или null — комната не показывается (приватная, закрыта для новых, docs/03 §3–4). */
  listing() {
    if (this.closed || this.visibility !== 'public' || !this.accepting) return null;
    return {
      code: this.code,
      name: this.name,
      host: this.host.nickname,
      players: this.playerCount,
      max: MAX_PLAYERS,
      day: this.game.day.day,
      locked: this.passwordHash !== null,
    };
  }

  /** Пароль верен? Сравнение хешей за постоянное время; 5 ошибок — минута ожидания (S14в-3). */
  #checkPassword(password, address) {
    if (this.passwordHash === null) return { ok: true };
    const now = this.now();
    const entry = this.attempts.get(address);
    if (entry && entry.until > now) return { ok: false, code: 'PASSWORD_LOCKED', reason: 'Слишком много попыток, подождите минуту' };
    const ok = typeof password === 'string' && password.length <= PASSWORD_MAX * 2 && timingSafeEqual(hashPassword(password), this.passwordHash);
    if (ok) {
      this.attempts.delete(address);
      return { ok: true };
    }
    // Ожидание прошло (until в прошлом) — счёт заново.
    const lockPassed = entry && entry.until !== 0;
    const fails = (lockPassed ? 0 : entry?.fails ?? 0) + 1;
    if (fails >= PASSWORD_ATTEMPTS) {
      this.attempts.set(address, { fails: 0, until: now + PASSWORD_LOCK_SECONDS * 1000 });
      return { ok: false, code: 'PASSWORD_LOCKED', reason: 'Слишком много попыток, подождите минуту' };
    }
    this.attempts.set(address, { fails, until: 0 });
    return { ok: false, code: 'PASSWORD', reason: password ? 'Неверный пароль' : 'Нужен пароль' };
  }

  #newSessionId() {
    const id = `p${this.nextSession}`;
    this.nextSession += 1;
    return id;
  }

  #addMember(sessionId, { nickname, tokenHash, send, order = 0 }) {
    const member = {
      sessionId,
      nickname,
      tokenHash,
      send,
      /** Порядок входа — внешность персонажа (пользователь 2026-12-08); сохраняется для восстановления. */
      order,
      /** Сколько ждать, если без связи, с (undefined — reconnectSeconds). */
      wait: undefined,
      /** Место прежнего игрока восстановленной комнаты: персонажа ещё нет (S14г-4). */
      reserved: false,
      inputs: [],
      last: moveIntent({ x: 0, y: 0 }),
      /** Шаги, сделанные продолжением без ввода: опоздавший ввод засчитывается за них (этап 16б). */
      owed: 0,
      /** Связь потеряна; offlineAt — когда (по this.now). */
      offline: false,
      offlineAt: 0,
      /** Следующее состояние этому игроку — полное. */
      needFull: true,
    };
    this.members.set(sessionId, member);
    return member;
  }

  get playerCount() {
    return this.members.size;
  }

  get isFull() {
    return this.members.size >= MAX_PLAYERS;
  }

  get host() {
    return this.members.get(this.hostId);
  }

  /** Хеш токена Host: по нему магазин хранится на диске (shop-store.mjs). */
  get hostTokenHash() {
    return this.host.tokenHash;
  }

  broadcast(message, exceptId = null) {
    for (const m of this.members.values()) if (m.sessionId !== exceptId && !m.offline) m.send(message);
  }

  state() {
    return encodeNetState(this.game);
  }

  // ---------- вход ----------

  /**
   * Запрос на вход: даже публичное подключение подтверждает Host (docs/03 §3).
   * Порядок проверок (14в): исключён → не принимает новых → мест нет → пароль.
   * 14г: прежний игрок восстановленной комнаты (его место ещё держится) входит сразу — без Host и пароля (S14г-4).
   * @param {{ nickname: string, tokenHash: string, send: Function, onAccept: (sessionId: string) => void,
   *   password?: string, address?: string }} guest
   * @returns {{ ok: boolean, code?: string, reason?: string, requestId?: string, accepted?: boolean }}
   */
  requestJoin(guest) {
    if (this.closed) return { ok: false, code: 'CLOSED', reason: 'Комната закрыта' };
    if (this.banned.has(guest.tokenHash)) return { ok: false, code: 'BANNED', reason: 'Вас исключили из этой комнаты' };
    const seat = [...this.members.values()].find((m) => m.reserved && m.tokenHash === guest.tokenHash);
    if (seat) {
      seat.nickname = guest.nickname;
      this.#online(seat, guest.send);
      guest.onAccept(seat.sessionId);
      guest.send({ type: 'join.accepted', code: this.code, playerId: seat.sessionId, ...this.#roomInfo() });
      this.broadcast({ type: 'player.joined', playerId: seat.sessionId, nickname: seat.nickname }, seat.sessionId);
      this.#system(`${seat.nickname} вернулся в комнату`);
      return { ok: true, accepted: true };
    }
    if (!this.accepting) return { ok: false, code: 'NOT_ACCEPTING', reason: 'Комната закрыта для новых игроков' };
    if (this.isFull) return { ok: false, code: 'FULL', reason: 'Комната заполнена' };
    const password = this.#checkPassword(guest.password, guest.address ?? '?');
    if (!password.ok) return password;
    const requestId = `r${this.nextRequest}`;
    this.nextRequest += 1;
    this.requests.set(requestId, guest);
    // Host без связи увидит запрос, когда вернётся (resume).
    if (!this.host.offline) this.host.send({ type: 'join.request', requestId, nickname: guest.nickname });
    return { ok: true, requestId };
  }

  /** Гость передумал или отключился, пока ждал. */
  cancelRequest(requestId) {
    if (!this.requests.delete(requestId)) return;
    if (!this.host.offline) this.host.send({ type: 'join.cancelled', requestId });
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
    const order = this.nextSession - 2;
    this.game.addSession({ id: sessionId, nickname: guest.nickname, order });
    this.#addMember(sessionId, { ...guest, order });
    guest.onAccept(sessionId);
    guest.send({ type: 'join.accepted', code: this.code, playerId: sessionId, ...this.#roomInfo() });
    this.broadcast({ type: 'player.joined', playerId: sessionId, nickname: guest.nickname }, sessionId);
    this.#system(`${guest.nickname} вошёл в комнату`);
    return { ok: true };
  }

  // ---------- соединение (этап 14б) ----------

  /**
   * Связь с игроком потеряна: он остаётся в комнате, сервер ждёт reconnectSeconds (docs/03 §13–14).
   * send — функция того соединения, которое оборвалось: если игрок уже вернулся по новому, ничего не делать.
   */
  disconnect(sessionId, send) {
    const member = this.members.get(sessionId);
    if (!member || member.offline || this.closed || (send && member.send !== send)) return;
    member.offline = true;
    member.offlineAt = this.now();
    member.wait = undefined;
    member.inputs = [];
    member.last = moveIntent({ x: 0, y: 0 });
    member.owed = 0;
    member.send = () => {};
    this.game.setSessionOffline(sessionId, true);
    this.game.sessions.get(sessionId).ping = null;
    const isHost = sessionId === this.hostId;
    // Host отключился — компьютер у гостей закрывается сразу (docs/03 §15).
    if (isHost) for (const id of this.members.keys()) if (id !== this.hostId) this.game.closeComputerOf(id);
    this.broadcast({ type: 'player.offline', playerId: sessionId, nickname: member.nickname, host: isHost, seconds: this.reconnectSeconds });
    this.#system(isHost ? `Host ${member.nickname}: связь потеряна, ожидание ${this.reconnectSeconds} с` : `${member.nickname}: связь потеряна`);
  }

  /**
   * Игрок вернулся (room.resume): токен должен быть его. Прежнее соединение, если сервер ещё считал его живым,
   * заменяется новым (kick закрывает старое).
   * 14г: и после перезапуска сервера — место прежнего игрока получает персонажа; вернулся Host — пауза снимается.
   * @param {{ tokenHash: string, playerId: string, send: Function, kick?: (send: Function) => void }} who
   * @returns {{ ok: boolean, reason?: string, message?: object }}
   */
  resume({ tokenHash, playerId, send, kick }) {
    if (this.closed) return { ok: false, reason: 'Комната закрыта' };
    const member = this.members.get(playerId);
    if (!member || member.tokenHash !== tokenHash) return { ok: false, reason: 'Вас нет в этой комнате' };
    const wasOffline = member.offline;
    if (!wasOffline) kick?.(member.send);
    this.#online(member, send);
    const isHost = playerId === this.hostId;
    if (wasOffline) {
      this.broadcast({ type: 'player.online', playerId, nickname: member.nickname, host: isHost }, playerId);
      this.#system(`${member.nickname} восстановил соединение`, playerId);
    }
    if (isHost && this.paused?.reason === 'host') this.unpause();
    const host = this.host;
    const message = {
      type: 'room.resumed',
      code: this.code,
      playerId,
      role: isHost ? 'host' : 'guest',
      hostAwaySeconds: host.offline ? Math.max(0, (host.wait ?? this.reconnectSeconds) - (this.now() - host.offlineAt) / 1000) : null,
      ...this.#roomInfo(),
    };
    send(message);
    // Вернувшийся Host снова видит запросы на вход.
    if (isHost) for (const [requestId, guest] of this.requests) send({ type: 'join.request', requestId, nickname: guest.nickname });
    return { ok: true };
  }

  /** Игрок снова на связи. Место прежнего игрока получает персонажа — в зале, как у нового (S14г-4). */
  #online(member, send) {
    member.send = send;
    member.offline = false;
    member.wait = undefined;
    member.inputs = [];
    member.last = moveIntent({ x: 0, y: 0 });
    member.owed = 0;
    member.needFull = true;
    if (member.reserved) {
      member.reserved = false;
      this.game.addSession({ id: member.sessionId, nickname: member.nickname, order: member.order });
    } else {
      this.game.setSessionOffline(member.sessionId, false);
    }
  }

  /** Общее для входа и возвращения: состояние, настройки, чат, пауза. */
  #roomInfo() {
    return { state: this.state(), settings: this.settings(), chat: this.chat, paused: this.paused?.reason ?? null };
  }

  // ---------- пауза, перегрузка, снимок (этап 14г) ----------

  /**
   * Остановить время комнаты (docs/03 §18–19): 'host' — до возвращения Host, 'overload' — на seconds.
   * Ввод игроков принимается (номера подтверждаются), но не двигает мир.
   */
  pause(reason, seconds = null) {
    if (this.paused) return;
    this.paused = { reason, until: seconds === null ? null : this.now() + seconds * 1000 };
    this.broadcast({ type: 'room.paused', reason });
    this.#system(PAUSE_TEXTS[reason]?.on ?? 'Комната на паузе');
  }

  unpause() {
    if (!this.paused) return;
    const { reason } = this.paused;
    this.paused = null;
    this.stepTimes = [];
    this.stepTotal = 0;
    this.broadcast({ type: 'room.unpaused' });
    this.#system(PAUSE_TEXTS[reason]?.off ?? 'Комната продолжает работу');
  }

  /**
   * Время одного шага, мс (меряет index.mjs). В среднем дольше OVERLOAD_STEP_MS за окно — пауза (S14г-7).
   * @returns {boolean} комната только что встала на паузу
   */
  noteStepTime(ms) {
    if (this.paused) return false;
    this.stepTimes.push(ms);
    this.stepTotal += ms;
    if (this.stepTimes.length > OVERLOAD_WINDOW_TICKS) this.stepTotal -= this.stepTimes.shift();
    if (this.stepTimes.length < OVERLOAD_WINDOW_TICKS || this.stepTotal / this.stepTimes.length <= OVERLOAD_STEP_MS) return false;
    this.pause('overload', OVERLOAD_PAUSE_SECONDS);
    return true;
  }

  /**
   * Прежние данные комнаты для room.json (shop-store.mjs): ID, настройки (пароль — только хеш), прежние игроки, чат.
   * Хранится хеш токена, не сам токен.
   */
  meta() {
    return {
      code: this.code,
      hostNickname: this.host.nickname,
      hostId: this.hostId,
      nextSession: this.nextSession,
      visibility: this.visibility,
      passwordHash: this.passwordHash ? this.passwordHash.toString('hex') : null,
      accepting: this.accepting,
      guests: [...this.members.values()]
        .filter((m) => m.sessionId !== this.hostId)
        .map((m) => ({ playerId: m.sessionId, nickname: m.nickname, tokenHash: m.tokenHash, order: m.order })),
      chat: this.chat,
      nextChat: this.nextChat,
    };
  }

  /** Сообщение в чат от сервера (восстановление магазина и т. п.). */
  systemMessage(text) {
    this.#system(text);
  }

  /** Клиент пропустил изменение — следующее состояние ему полное (docs/03 §11). */
  requestFull(sessionId) {
    const member = this.members.get(sessionId);
    if (member) member.needFull = true;
  }

  /** Ping игрока по его же замеру: виден Host в списке игроков (docs/03 §16). */
  setPing(sessionId, ms) {
    const session = this.game.sessions.get(sessionId);
    if (session && !session.offline) session.ping = ms;
  }

  // ---------- чат (docs/03 §20, docs/09 §12, API_CONTRACTS §13) ----------

  #pushChat(message) {
    this.chat.push(message);
    if (this.chat.length > CHAT_HISTORY) this.chat.shift();
    return message;
  }

  /** Системное сообщение: формирует только сервер, без никнейма (docs/09 §11–12). exceptId — ему не слать. */
  #system(text, exceptId = null) {
    const message = this.#pushChat({ id: this.nextChat++, kind: 'system', text, at: this.clock() });
    this.broadcast({ type: 'chat', message }, exceptId);
  }

  /**
   * Сообщение игрока: член комнаты, 1–300 символов, обычный текст, не чаще раза в секунду.
   * @returns {{ ok: boolean, reason?: string }}
   */
  sendChat(sessionId, raw) {
    const member = this.members.get(sessionId);
    if (!member || member.offline) return { ok: false, reason: 'Вы не в комнате' };
    if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, reason: 'Пустое сообщение' };
    const text = cleanText(raw, { max: MAX_CHAT_LENGTH });
    if (text === null) return { ok: false, reason: `Сообщение — до ${MAX_CHAT_LENGTH} символов, обычный текст` };
    const now = this.now();
    if (member.lastChatAt !== undefined && now - member.lastChatAt < CHAT_INTERVAL_SECONDS * 1000) {
      return { ok: false, reason: 'Не чаще одного сообщения в секунду' };
    }
    member.lastChatAt = now;
    const message = this.#pushChat({ id: this.nextChat++, kind: 'player', playerId: sessionId, nickname: member.nickname, text, at: this.clock() });
    this.broadcast({ type: 'chat', message });
    return { ok: true };
  }

  // ---------- исключение (docs/03 §5, ERROR_HANDLING §10.3) ----------

  /**
   * Host исключает игрока (и того, кто без связи, — docs/11, 14). Проверку «это Host» делает вызывающий.
   * Исключённый получает окно с причиной и не может проситься снова, пока комната открыта (S14в-5).
   * @returns {{ ok: boolean, reason?: string }}
   */
  kick(playerId, rawReason) {
    if (playerId === this.hostId) return { ok: false, reason: 'Себя исключить нельзя' };
    const member = this.members.get(playerId);
    if (!member) return { ok: false, reason: 'Такого игрока нет в комнате' };
    let reason = KICK_REASONS[0];
    if (rawReason !== undefined && rawReason !== null && !(typeof rawReason === 'string' && rawReason.trim() === '')) {
      reason = cleanText(rawReason, { max: MAX_KICK_REASON });
      if (reason === null) return { ok: false, reason: `Причина — до ${MAX_KICK_REASON} символов, обычный текст` };
    }
    this.banned.add(member.tokenHash);
    if (!member.offline) member.send({ type: 'room.kicked', reason });
    this.#remove(playerId, 'kicked');
    return { ok: true };
  }

  /** Игрок ещё в комнате (исключённого соединение отпускает). */
  hasMember(sessionId) {
    return this.members.has(sessionId);
  }

  // ---------- игра ----------

  /** Ввод игрока на шаг; seq — номер для поправки предсказания движения. */
  pushInput(sessionId, seq, intent) {
    const member = this.members.get(sessionId);
    if (!member || member.offline || !Number.isInteger(seq)) return;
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
    this.#expireOffline();
    if (this.closed) return;
    if (this.paused?.until !== null && this.paused?.until !== undefined && this.now() >= this.paused.until) this.unpause();
    if (this.paused) {
      // Время стоит (docs/03 §18–19): ввод только подтверждается, чтобы предсказание у игрока не копилось;
      // состояние уходит как обычно — игроки видят, что связь есть.
      for (const member of this.members.values()) {
        const latest = member.inputs.at(-1);
        if (latest && !member.reserved) this.game.sessions.get(member.sessionId).inputSeq = latest.seq;
        member.inputs = [];
        member.owed = 0;
      }
      this.tick += 1;
      if (this.tick % STATE_EVERY_TICKS === 0) this.#sendState();
      return;
    }
    const intents = new Map();
    for (const member of this.members.values()) {
      if (member.reserved) continue;
      let next = member.inputs.shift();
      // Шаг без ввода уже сделан продолжением прежнего движения: опоздавший ввод засчитывается за него
      // (этап 16б). Иначе сервер уходил на шаг вперёд предсказания клиента — у игрока при обычной
      // неровности таймеров были поправки ~2 раза в секунду.
      if (next && member.owed > 0) {
        member.owed -= 1;
        const after = member.inputs.shift();
        if (after) {
          next = { seq: after.seq, intent: mergeIntent(next.intent, after.intent) };
        } else {
          // Его движение уже сделано: сейчас — только нажатия, без шага.
          member.last = next.intent;
          intents.set(member.sessionId, { ...next.intent, move: { x: 0, y: 0 } });
          this.game.sessions.get(member.sessionId).inputSeq = next.seq;
          continue;
        }
      }
      if (next) {
        member.last = next.intent;
        intents.set(member.sessionId, next.intent);
        this.game.sessions.get(member.sessionId).inputSeq = next.seq;
      } else {
        intents.set(member.sessionId, continued(member.last));
        member.owed = Math.min(MAX_OWED_STEPS, member.owed + 1);
      }
    }
    // Клиенту: сколько его будущих вводов уже сделано продолжением — их не повторять при поправке.
    for (const member of this.members.values()) {
      if (!member.reserved) this.game.sessions.get(member.sessionId).inputOwed = member.owed;
    }
    this.game.update(TICK_SECONDS, intents);
    this.tick += 1;
    if (this.tick % STATE_EVERY_TICKS === 0) this.#sendState();
  }

  /** Не вернулся за отведённое время: гость уходит, Host — комната закрывается (docs/03 §13–14). */
  #expireOffline() {
    const now = this.now();
    const expired = (m) => m.offline && now - m.offlineAt >= (m.wait ?? this.reconnectSeconds) * 1000;
    if (expired(this.host)) {
      this.close('Host не вернулся');
      return;
    }
    for (const member of [...this.members.values()]) {
      if (expired(member)) this.#remove(member.sessionId, 'timeout');
    }
  }

  /**
   * Состояние с номером: изменения относительно прошлого всем, кто в курсе; полное — вошедшим, вернувшимся,
   * запросившим и всем раз в FULL_STATE_EVERY (docs/03 §9, §11). Текст собирается один раз на всех.
   */
  #sendState() {
    const text = JSON.stringify(this.state());
    const state = JSON.parse(text); // ровно то, что получит клиент: база изменений совпадает у обоих
    const previous = this.lastState;
    this.stateSeq += 1;
    const seq = this.stateSeq;
    this.lastState = state;
    const periodic = seq % FULL_STATE_EVERY === 0 || !previous;
    let deltaText = null;
    if (!periodic) deltaText = JSON.stringify({ type: 'state', seq, base: seq - 1, delta: diff(previous, state) ?? { $o: {} } });
    let fullText = null;
    for (const member of this.members.values()) {
      if (member.offline) continue;
      if (periodic || member.needFull) {
        fullText ??= `{"type":"state","seq":${seq},"full":${text}}`;
        member.send(fullText);
        member.needFull = false;
      } else {
        member.send(deltaText);
      }
    }
  }

  // ---------- выход ----------

  /** Гость уходит (reason: left | timeout | kicked): персонаж исчезает, коробка — на пол, швабра — в кабинет (docs/03 §13). */
  #remove(sessionId, reason) {
    const member = this.members.get(sessionId);
    if (!member) return;
    this.members.delete(sessionId);
    // У места прежнего игрока персонажа ещё нет (S14г-4).
    if (!member.reserved) this.game.removeSession(sessionId);
    this.broadcast({ type: 'player.left', playerId: sessionId, nickname: member.nickname, reason });
    const texts = { left: 'вышел из комнаты', timeout: 'не вернулся', kicked: 'исключён из комнаты' };
    this.#system(`${member.nickname} ${texts[reason] ?? 'вышел из комнаты'}`);
  }

  /**
   * Игрок сам вышел из комнаты. Гость — сразу. Host («Закрыть комнату») — комната закрывается сразу
   * (решение пользователя 2026-12-08, S14б-4); обрыв и «Выйти» в главное меню — disconnect, 30 с.
   * @returns {boolean} комната закрыта
   */
  leave(sessionId) {
    if (!this.members.has(sessionId)) return this.closed;
    if (sessionId === this.hostId) {
      this.close('Host закрыл комнату', { notifyHost: false });
      return true;
    }
    this.#remove(sessionId, 'left');
    return false;
  }

  /**
   * Закрыть комнату: ждущим входа — отказ, игрокам — «комната закрыта» (Host — если он не сам вышел).
   * broken — критическая ошибка (S14г-8): состояние не пишется в снимки, Host не переносит его в одиночную игру.
   */
  close(reason, { notifyHost = true, broken = false } = {}) {
    if (this.closed) return;
    this.closed = true;
    this.broken = broken;
    for (const guest of this.requests.values()) guest.send({ type: 'join.rejected', reason });
    this.requests.clear();
    for (const m of this.members.values()) {
      if (!m.offline && (notifyHost || m.sessionId !== this.hostId)) m.send({ type: 'room.closed', reason, broken: broken || undefined });
    }
  }
}

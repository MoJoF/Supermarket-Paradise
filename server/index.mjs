// Игровой сервер мультиплеера (этапы 14а–14б, ADR-006: Node.js + ws). Запуск: npm run server [-- --port 8081].
// Соединения, игроки (никнейм + токен, SECURITY §16), реестр комнат по коду и шаг всех комнат 20 Гц.
// 14б: версия протокола в hello, ping, возвращение в комнату (room.resume), обрыв = 30 с ожидания.
// 14в: список комнат (rooms.list, можно до hello), настройки (room.settings), пароль, исключение (room.kick), чат.
// 14г: снимки магазинов на диск (shop-store.mjs) раз в 30 с, при закрытии и остановке; восстановление при открытии
// комнаты Host (новее — снимок или локальное); остановка сервера (Ctrl+C, SIGTERM) — снимки и server.restart, запуск —
// комнаты поднимаются и ждут Host; перегрузка — пауза комнаты; критическая ошибка — диагностика и закрытие (S14г).

import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAX_MESSAGE_BYTES, cleanIntent, cleanNickname, parseMessage } from './protocol.mjs';
import { MAX_CATCH_UP_STEPS, Room, TICK_SECONDS, cleanRestore, cleanSettings } from './room.mjs';
import { ShopStore, hashToken } from './shop-store.mjs';
import { restoreGame } from '../client/src/game/save/save-format.js';
import { makeRecord, parseRecord } from '../client/src/game/save/save-store.js';
import { USER_MESSAGES } from '../client/src/core/user-messages.js';
import {
  OVERLOAD_PAUSE_SECONDS,
  PROTOCOL_VERSION,
  RECONNECT_WAIT_SECONDS,
  RESTORE_WAIT_SECONDS,
  ROOM_LIST_INTERVAL_SECONDS,
  ROOM_LIST_LIMIT,
  SILENCE_RECONNECT_SECONDS,
  SNAPSHOT_INTERVAL_SECONDS,
  TOKEN_PATTERN,
} from '../client/src/net/protocol.js';

/** Порт по умолчанию. ВРЕМЕННО. */
export const DEFAULT_PORT = 8081;
/** Код комнаты: 6 символов без похожих (0/O, 1/I). ВРЕМЕННО. */
export const ROOM_CODE_LENGTH = 6;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Сколько неверных сообщений подряд терпит сервер, потом отключает (docs/03 §17). ВРЕМЕННО. */
export const MAX_BAD_MESSAGES = 20;

const newToken = () => randomBytes(24).toString('base64url');
/** Очистка старых снимков — раз в час (S14г-2). */
const CLEANUP_INTERVAL_MS = 3600 * 1000;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/**
 * Список публичных комнат (docs/03 §4, S14в-4): поиск по названию и Host без учёта регистра,
 * «Есть свободные места», сортировка по игрокам или дню (больше — выше).
 * @param {Iterable<Room>} rooms
 * @param {{ query?: unknown, freeOnly?: unknown, sort?: unknown }} params
 */
export function listRooms(rooms, { query, freeOnly, sort } = {}) {
  const q = typeof query === 'string' ? query.trim().toLowerCase().slice(0, 40) : '';
  const list = [];
  for (const room of rooms) {
    const row = room.listing();
    if (!row) continue;
    if (freeOnly === true && row.players >= row.max) continue;
    if (q && !row.name.toLowerCase().includes(q) && !row.host.toLowerCase().includes(q)) continue;
    list.push(row);
  }
  const key = sort === 'day' ? 'day' : 'players';
  list.sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
  return list.slice(0, ROOM_LIST_LIMIT);
}

function newCode(rooms) {
  for (;;) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
}

/**
 * Можно ли подключиться со страницы этого сайта (17д, S17д-4а: только Cloudflare Pages и localhost).
 * allowed — список адресов сайтов; 'http://localhost:*' — любой порт. null — без проверки (разработка, тесты).
 * Без заголовка Origin (не браузер: боты замеров) — пускаем: подделать Origin может любая программа,
 * проверка защищает от чужих сайтов, которые открыли бы игру с этим сервером в браузере игрока.
 * @param {string | undefined} origin
 * @param {string[] | null} allowed
 */
export function isAllowedOrigin(origin, allowed) {
  if (!allowed || !origin) return true;
  return allowed.some((rule) => {
    if (rule.endsWith(':*')) {
      const base = rule.slice(0, -2);
      return origin === base || (origin.startsWith(`${base}:`) && /^\d+$/.test(origin.slice(base.length + 1)));
    }
    return origin === rule;
  });
}

/** Список сайтов из строки «адрес,адрес» (переменная ALLOWED_ORIGINS, --origins); пусто — без проверки. */
export function parseOrigins(text) {
  const list = String(text ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return list.length ? list : null;
}

/**
 * @param {{ port?: number, host?: string, log?: (text: string) => void, reconnectSeconds?: number, silenceSeconds?: number,
 *   dataDir?: string | null, restoreSeconds?: number, snapshotSeconds?: number, clock?: () => number, measure?: () => number }} [options]
 *   port 0 — любой свободный (тесты); reconnectSeconds, silenceSeconds, restoreSeconds, snapshotSeconds — меньше в тестах;
 *   dataDir — папка снимков (null — без снимков); clock — время записи снимков (мс с 1970); measure — часы замера шага;
 *   allowedOrigins — с каких сайтов можно подключаться (isAllowedOrigin), null — с любых.
 * @returns {Promise<{ port: number, close: () => Promise<void>, shutdown: () => Promise<void>, rooms: Map<string, Room>,
 *   store: ShopStore | null, snapshotAll: () => Promise<unknown> }>}
 */
export function startServer({
  port = DEFAULT_PORT,
  host = '0.0.0.0',
  log = console.log,
  reconnectSeconds = RECONNECT_WAIT_SECONDS,
  silenceSeconds = SILENCE_RECONNECT_SECONDS,
  dataDir = null,
  restoreSeconds = RESTORE_WAIT_SECONDS,
  snapshotSeconds = SNAPSHOT_INTERVAL_SECONDS,
  clock = () => Date.now(),
  measure = () => performance.now(),
  allowedOrigins = null,
} = {}) {
  /** @type {Map<string, Room>} */
  const rooms = new Map();
  const store = dataDir ? new ShopStore(dataDir, { log }) : null;

  /**
   * Снимок комнаты (S14г-1): магазин проверяется так же, как при загрузке (отрицательные остатки и т. п.);
   * не прошёл — критическая ошибка, в снимки не пишется. open — комната продолжает работать.
   * Комната ждёт Host после перезапуска — магазин не меняется, пишется только room.json.
   */
  function snapshot(room, open) {
    if (!store || room.broken) return Promise.resolve(false);
    const meta = { ...room.meta(), open, closedAt: open ? null : clock() };
    if (room.paused?.reason === 'host') return store.save(room.hostTokenHash, { meta });
    let record;
    try {
      record = makeRecord(room.game, clock());
      restoreGame(parseRecord(record));
    } catch (error) {
      crash(room, error, 'снимок не прошёл проверку');
      return Promise.resolve(false);
    }
    return store.save(room.hostTokenHash, { record, meta });
  }

  /** Комната закрыта: убрать из реестра; последний снимок — если она не сломана (S14г-8). */
  function finish(room) {
    if (room.finished) return;
    room.finished = true;
    if (rooms.get(room.code) === room) rooms.delete(room.code);
    log(`Комната ${room.code} закрыта`);
    if (!store) return;
    if (room.broken) store.save(room.hostTokenHash, { meta: { ...room.meta(), open: false, closedAt: clock() } });
    else snapshot(room, false);
  }

  /**
   * Критическая ошибка комнаты (ERROR_HANDLING §8, S14г-8): остальные работают; состояние — в диагностику,
   * не в снимки; комната закрывается «Ошибка сервера», Host восстановит её из последнего целого снимка.
   */
  function crash(room, error, what = 'ошибка симуляции') {
    log(`Комната ${room.code}: ${what}: ${error?.stack ?? error}`);
    let state;
    try {
      state = room.state();
    } catch (stateError) {
      state = { unavailable: String(stateError) };
    }
    const file = store?.writeDiagnostic(room.code, { code: room.code, at: clock(), what, error: String(error?.stack ?? error), state }, clock());
    if (file) log(`Диагностика: ${file}`);
    room.broken = true;
    room.close('Ошибка сервера', { broken: true });
    finish(room);
  }

  // Запуск: комнаты, открытые при остановке или падении сервера, поднимаются из снимков и ждут Host (S14г-5).
  if (store) {
    const removed = store.cleanup(clock());
    if (removed) log(`Удалены старые снимки: ${removed}`);
    for (const { hash, meta } of store.openShops()) {
      const snap = store.readSnapshot(hash);
      const restore = cleanRestore(meta);
      const code = CODE_PATTERN.test(meta.code) && !rooms.has(meta.code) ? meta.code : newCode(rooms);
      try {
        if (!snap || !restore) throw new Error(snap ? 'room.json повреждён' : 'нет целого снимка');
        const room = new Room({
          code,
          save: snap.data,
          host: { nickname: cleanNickname(meta.hostNickname) ?? 'Host', tokenHash: hash, send: null },
          restore,
          reconnectSeconds,
          restoreSeconds,
        });
        rooms.set(code, room);
        log(`Комната ${code} восстановлена после перезапуска (день ${room.game.day.day}), ждём Host`);
      } catch (error) {
        log(`Комната ${meta.code ?? '?'} не восстановлена: ${error.message}`);
        store.save(hash, { meta: { ...meta, open: false, closedAt: clock() } });
      }
    }
  }

  const http = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(`Supermarket Paradise server: ${rooms.size} rooms\n`);
  });
  const wss = new WebSocketServer({
    server: http,
    maxPayload: MAX_MESSAGE_BYTES,
    // Чужой сайт — отказ 403 до соединения (S17д-4а).
    verifyClient: ({ origin }, done) => {
      const ok = isAllowedOrigin(origin, allowedOrigins);
      if (!ok) log(`Отказ: подключение с сайта ${origin}`);
      done(ok, 403, 'Forbidden');
    },
  });
  /** Соединение → его состояние (для проверки тишины). */
  const conns = new Map();
  /** send соединения → закрыть его (когда игрок вернулся по новому, а старое ещё числится живым). */
  const kickers = new WeakMap();

  wss.on('connection', (ws, req) => {
    /** Состояние соединения: кто это и где; address — для лимита неверных паролей (S14в-3). */
    const conn = {
      token: null,
      nickname: null,
      room: null,
      sessionId: null,
      request: null,
      bad: 0,
      lastMessageAt: performance.now(),
      lastListAt: -Infinity,
      address: req?.socket?.remoteAddress ?? '?',
    };
    conns.set(ws, conn);
    /** Сообщение — объект или готовый текст (состояние собирается один раз на всю комнату). */
    const send = (message) => {
      if (ws.readyState === ws.OPEN) ws.send(typeof message === 'string' ? message : JSON.stringify(message));
    };
    kickers.set(send, () => ws.terminate());
    const fail = (code, message) => {
      send({ type: 'error', code, message });
      conn.bad += 1;
      if (conn.bad >= MAX_BAD_MESSAGES) {
        log(`Отключён за неверные сообщения: ${conn.nickname ?? '?'}`);
        ws.close(1008, 'Too many bad messages');
      }
    };

    const leaveRoom = () => {
      if (conn.request) {
        conn.request.room.cancelRequest(conn.request.id);
        conn.request = null;
      }
      const room = conn.room;
      if (!room) return;
      const closed = room.leave(conn.sessionId);
      conn.room = null;
      conn.sessionId = null;
      if (closed) finish(room);
    };

    /**
     * Открыть комнату Host с восстановлением (docs/11 §10–11, S14г-3): новейший целый серверный снимок этого Host
     * против его локального сохранения — берётся более новое; повреждённое не используется. Возраст локального
     * сохранения (saveAgeMs) клиент считает сам — так часы устройства не важны. Прежние код, настройки, чат,
     * места прежних игроков — из room.json; настройки формы — поверх (пароль не задан — прежний остаётся).
     */
    const openRoom = (m, settings) => {
      const hash = conn.tokenHash;
      let server = null;
      let meta = store?.readMeta(hash) ?? null;
      // Своя комната ещё ждёт Host (после перезапуска или обрыва): она закрывается, её магазин — кандидат.
      for (const other of rooms.values()) {
        if (other.closed || other.hostTokenHash !== hash) continue;
        if (!other.host.offline) return { ok: false, code: 'HOST_BUSY', message: 'У вас уже открыта комната (другая вкладка)' };
        if (other.paused?.reason !== 'host') {
          try {
            const record = makeRecord(other.game, clock());
            server = { data: parseRecord(record), savedAt: clock() };
            restoreGame(server.data);
          } catch (error) {
            log(`Комната ${other.code}: магазин не прошёл проверку: ${error.message}`);
            server = null;
          }
        }
        meta = other.meta();
        other.close('Host открыл комнату заново');
        finish(other);
      }
      server ??= store?.readSnapshot(hash) ?? null;
      const localAt = Number.isFinite(m.saveAgeMs) && m.saveAgeMs >= 0 ? clock() - m.saveAgeMs : null;
      const candidates = [];
      if (server && (localAt === null || server.savedAt > localAt)) candidates.push(['server', server.data], ['local', m.save]);
      else candidates.push(['local', m.save], ...(server ? [['server', server.data]] : []));
      const restore = meta ? cleanRestore(meta) : null;
      if (restore) restore.guests = restore.guests.filter((g) => g.tokenHash !== hash);
      const code = restore && CODE_PATTERN.test(meta.code) && !rooms.has(meta.code) ? meta.code : newCode(rooms);
      let lastError = null;
      for (const [source, save] of candidates) {
        try {
          const room = new Room({
            code,
            save,
            host: { nickname: conn.nickname, tokenHash: hash, send },
            settings,
            restore,
            reconnectSeconds,
            restoreSeconds,
          });
          rooms.set(code, room);
          const restored = server || meta ? { source, day: room.game.day.day } : null;
          if (restored) {
            room.systemMessage(`Магазин восстановлен: ${source === 'server' ? 'серверный снимок' : 'локальное сохранение'}, день ${restored.day}`);
          }
          return { ok: true, room, restored };
        } catch (error) {
          lastError = error;
          if (source === 'server') log(`Снимок магазина ${hash.slice(0, 8)} не загрузился: ${error.message}`);
        }
      }
      // Причина — в журнал сервера, игроку — понятный текст (этап 17в, ERROR_HANDLING §2.4).
      log(`Магазин не принят: ${lastError?.message ?? 'нет данных'}`);
      return { ok: false, bad: true, code: 'BAD_SAVE', message: USER_MESSAGES.serverBadSave };
    };

    ws.on('message', (data) => {
      conn.lastMessageAt = performance.now();
      // Комната закрылась или игрока исключили — соединение больше не в ней.
      if (conn.room && (conn.room.closed || !conn.room.hasMember(conn.sessionId))) {
        conn.room = null;
        conn.sessionId = null;
      }
      const parsed = parseMessage(data);
      if (!parsed.ok) return fail(parsed.code, 'Неверное сообщение');
      const m = parsed.message;
      if (m.type === 'ping') {
        // Ответ сразу; свой ping клиент сообщает сам (rtt) — его видит Host (docs/03 §16).
        if (Number.isFinite(m.rtt) && conn.room) conn.room.setPing(conn.sessionId, Math.max(0, Math.min(60000, Math.round(m.rtt))));
        if (Number.isInteger(m.id)) send({ type: 'pong', id: m.id });
        return undefined;
      }
      if (m.type === 'rooms.list') {
        // Список можно смотреть до входа: в нём только публичные данные (S14в-4).
        const now = performance.now();
        if (now - conn.lastListAt < ROOM_LIST_INTERVAL_SECONDS * 1000) return send({ type: 'rooms.list', rooms: null, reason: 'Слишком часто' });
        conn.lastListAt = now;
        return send({ type: 'rooms.list', rooms: listRooms(rooms.values(), m) });
      }
      if (m.type === 'hello') {
        if (m.v !== PROTOCOL_VERSION) {
          send({ type: 'error', code: 'VERSION', message: 'Версия игры не совпадает с сервером. Обновите страницу' });
          return ws.close(1008, 'Protocol version');
        }
        const nickname = cleanNickname(m.nickname);
        if (!nickname) return fail('BAD_NICKNAME', 'Неверный никнейм');
        // Свой прежний токен клиент предъявляет снова — и после перезапуска сервера (14г: по нему узнаются Host и
        // прежние игроки). Токен случайный, 192 бита: чужой не подобрать. Неверного вида — выдаётся новый.
        conn.token = typeof m.token === 'string' && TOKEN_PATTERN.test(m.token) ? m.token : newToken();
        conn.tokenHash = hashToken(conn.token);
        conn.nickname = nickname;
        return send({ type: 'welcome', token: conn.token, nickname });
      }
      if (!conn.token) return fail('NO_HELLO', 'Сначала hello');

      switch (m.type) {
        case 'room.open': {
          if (conn.room || conn.request) return fail('IN_ROOM', 'Уже в комнате');
          const settings = cleanSettings(m.settings);
          if (!settings.ok) return send({ type: 'error', code: 'BAD_SETTINGS', message: settings.reason });
          const opened = openRoom(m, settings.settings);
          if (!opened.ok) return opened.bad ? fail(opened.code, opened.message) : send({ type: 'error', code: opened.code, message: opened.message });
          const { room, restored } = opened;
          conn.room = room;
          conn.sessionId = room.hostId;
          log(`Комната ${room.code} открыта (${conn.nickname})${restored ? `: восстановлена, ${restored.source === 'server' ? 'серверный снимок' : 'локальное сохранение'}` : ''}`);
          send({ type: 'room.opened', code: room.code, playerId: room.hostId, state: room.state(), settings: room.settings(), chat: room.chat, paused: null, restored });
          snapshot(room, true);
          return undefined;
        }
        case 'room.join': {
          if (conn.room || conn.request) return fail('IN_ROOM', 'Уже в комнате');
          const code = typeof m.code === 'string' ? m.code.trim().toUpperCase() : '';
          const room = rooms.get(code);
          if (!room) return send({ type: 'join.rejected', reason: 'Комната не найдена' });
          const result = room.requestJoin({
            nickname: conn.nickname,
            tokenHash: conn.tokenHash,
            password: m.password,
            address: conn.address,
            send,
            onAccept: (sessionId) => {
              conn.request = null;
              conn.room = room;
              conn.sessionId = sessionId;
            },
          });
          if (!result.ok) return send({ type: 'join.rejected', code: result.code, reason: result.reason });
          // Прежний игрок восстановленной комнаты уже вошёл (S14г-4).
          if (result.accepted) return undefined;
          conn.request = { room, id: result.requestId };
          return send({ type: 'join.pending', code });
        }
        case 'room.resume': {
          // Возвращение после обрыва или перезагрузки страницы: подтверждение Host не нужно (S14б-5).
          if (conn.room || conn.request) return fail('IN_ROOM', 'Уже в комнате');
          const code = typeof m.code === 'string' ? m.code.trim().toUpperCase() : '';
          const room = rooms.get(code);
          if (!room || typeof m.playerId !== 'string') return send({ type: 'resume.rejected', reason: 'Комната закрыта' });
          const result = room.resume({ tokenHash: conn.tokenHash, playerId: m.playerId, send, kick: (old) => kickers.get(old)?.() });
          if (!result.ok) return send({ type: 'resume.rejected', reason: result.reason });
          conn.room = room;
          conn.sessionId = m.playerId;
          log(`Комната ${room.code}: ${conn.nickname} вернулся`);
          return undefined;
        }
        case 'state.full':
          if (conn.room) conn.room.requestFull(conn.sessionId);
          return undefined;
        case 'join.answer': {
          const room = conn.room;
          if (!room || conn.sessionId !== room.hostId) return fail('NOT_HOST', 'Только Host');
          if (typeof m.requestId !== 'string' || typeof m.accept !== 'boolean') return fail('BAD_MESSAGE', 'Неверный ответ');
          const result = room.answerJoin(m.requestId, m.accept);
          if (!result.ok) send({ type: 'error', code: 'JOIN', message: result.reason });
          return undefined;
        }
        case 'room.settings': {
          const room = conn.room;
          if (!room || conn.sessionId !== room.hostId) return fail('NOT_HOST', 'Только Host');
          const settings = cleanSettings(m.settings);
          if (!settings.ok) return send({ type: 'settings.rejected', reason: settings.reason });
          room.updateSettings(settings.settings);
          return undefined;
        }
        case 'room.kick': {
          const room = conn.room;
          if (!room || conn.sessionId !== room.hostId) return fail('NOT_HOST', 'Только Host');
          if (typeof m.playerId !== 'string') return fail('BAD_MESSAGE', 'Неверное исключение');
          const result = room.kick(m.playerId, m.reason);
          if (!result.ok) return send({ type: 'kick.rejected', reason: result.reason });
          log(`Комната ${room.code}: игрок ${m.playerId} исключён`);
          return undefined;
        }
        case 'chat.send': {
          if (!conn.room) return send({ type: 'chat.rejected', reason: 'Вы не в комнате' });
          const result = conn.room.sendChat(conn.sessionId, m.text);
          if (!result.ok) return send({ type: 'chat.rejected', reason: result.reason });
          return undefined;
        }
        case 'input': {
          if (!conn.room) return undefined; // ввод после выхода — не ошибка, просто опоздал
          const intent = cleanIntent(m.intent);
          if (!intent || !Number.isInteger(m.seq)) return fail('BAD_INPUT', 'Неверный ввод');
          conn.room.pushInput(conn.sessionId, m.seq, intent);
          return undefined;
        }
        case 'command': {
          if (!conn.room) return fail('NO_ROOM', 'Не в комнате');
          const result = conn.room.command(conn.sessionId, { commandId: m.commandId, action: m.action, payload: m.payload });
          if (result.code === 'BAD_COMMAND') conn.bad += 1;
          return send({ type: 'command.result', commandId: m.commandId, result });
        }
        case 'room.leave':
          leaveRoom();
          return undefined;
        default:
          return fail('UNKNOWN', 'Неизвестный тип сообщения');
      }
    });

    // Обрыв — не выход: сервер ждёт игрока 30 с (docs/03 §13–14). Ждущий решения Host просто уходит.
    ws.on('close', () => {
      conns.delete(ws);
      if (conn.request) {
        conn.request.room.cancelRequest(conn.request.id);
        conn.request = null;
      }
      if (conn.room && !conn.room.closed) {
        conn.room.disconnect(conn.sessionId, send);
        log(`Комната ${conn.room.code}: связь с ${conn.nickname} потеряна`);
      }
      conn.room = null;
    });
    ws.on('error', (error) => log(`Ошибка соединения: ${error.message}`));
  });

  // Тишина: соединение, от которого silenceSeconds нет сообщений (клиент шлёт ping раз в секунду), — обрыв.
  const silenceTimer = setInterval(() => {
    const now = performance.now();
    for (const [ws, conn] of conns) if (now - conn.lastMessageAt > silenceSeconds * 1000) ws.terminate();
  }, 250);

  // Шаг всех комнат: фиксированный 20 Гц с ограниченным catch-up (ADR-007).
  let last = performance.now();
  let acc = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    acc += (now - last) / 1000;
    last = now;
    let steps = 0;
    while (acc >= TICK_SECONDS && steps < MAX_CATCH_UP_STEPS) {
      for (const room of rooms.values()) {
        const started = measure();
        try {
          room.step();
        } catch (error) {
          // Ошибка одной комнаты не роняет остальные (docs/03 §18): диагностика, комната закрывается (S14г-8).
          crash(room, error);
          continue;
        }
        if (room.noteStepTime(measure() - started)) {
          // Уведомление администратора — журнал сервера (до этапа 17, S14г-7).
          log(`ПЕРЕГРУЗКА: комната ${room.code} на паузе ${OVERLOAD_PAUSE_SECONDS} с`);
        }
      }
      acc -= TICK_SECONDS;
      steps += 1;
    }
    // Комнаты, закрытые сами (Host не вернулся): последний снимок.
    for (const room of [...rooms.values()]) if (room.closed) finish(room);
    if (steps === MAX_CATCH_UP_STEPS) acc = 0;
  }, TICK_SECONDS * 1000);

  // Снимки открытых комнат — каждые snapshotSeconds (S14г-1); очистка старых — раз в час (S14г-2).
  const snapshotAll = () => Promise.all([...rooms.values()].filter((room) => !room.closed).map((room) => snapshot(room, true)));
  const snapshotTimer = store ? setInterval(snapshotAll, snapshotSeconds * 1000) : null;
  const cleanupTimer = store
    ? setInterval(() => {
        const removed = store.cleanup(clock());
        if (removed) log(`Удалены старые снимки: ${removed}`);
      }, CLEANUP_INTERVAL_MS)
    : null;

  const stopTimers = () => {
    clearInterval(timer);
    clearInterval(silenceTimer);
    if (snapshotTimer) clearInterval(snapshotTimer);
    if (cleanupTimer) clearInterval(cleanupTimer);
  };
  const closeSockets = (code, reason) =>
    new Promise((done) => {
      for (const ws of wss.clients) {
        if (code) ws.close(code, reason);
        else ws.terminate();
      }
      // Закрытие с кодом ждёт ответа клиента; не ответил за секунду — обрыв.
      const force = setTimeout(() => {
        for (const ws of wss.clients) ws.terminate();
      }, 1000);
      wss.close(() => http.close(() => {
        clearTimeout(force);
        done();
      }));
    });

  /**
   * Технический перезапуск (docs/03 §19, docs/11 §9, S14г-5): шаг всех комнат останавливается, игрокам —
   * server.restart, снимки с open: true; соединения закрываются кодом 1012 (Service Restart). После запуска
   * комнаты поднимаются из снимков.
   */
  const shutdown = async () => {
    stopTimers();
    const writes = [];
    for (const room of rooms.values()) {
      if (room.closed) continue;
      room.broadcast({ type: 'server.restart' });
      writes.push(snapshot(room, true));
    }
    await Promise.all(writes);
    await store?.flush();
    log(`Сервер остановлен: снимков комнат — ${writes.length}`);
    await closeSockets(1012, 'Server restart');
  };

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, host, () => {
      const actual = http.address().port;
      resolve({
        port: actual,
        rooms,
        store,
        snapshotAll,
        shutdown,
        // Закрыть без снимков (тесты).
        close: async () => {
          stopTimers();
          await closeSockets(null);
          await store?.flush();
        },
      });
    });
  });
}

// Запуск из командной строки.
// Данные — server/data (или --data <папка>). Ctrl+C / SIGTERM — технический перезапуск: снимки, потом выход.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name) => {
    const index = process.argv.indexOf(name);
    return index > 0 ? process.argv[index + 1] : undefined;
  };
  const port = arg('--port') !== undefined ? Number(arg('--port')) : DEFAULT_PORT;
  const dataDir = arg('--data') ?? fileURLToPath(new URL('./data', import.meta.url));
  // Сайты, с которых можно подключаться (17д): --origins или ALLOWED_ORIGINS; не заданы — с любых.
  const allowedOrigins = parseOrigins(arg('--origins') ?? process.env.ALLOWED_ORIGINS);
  startServer({ port, dataDir, allowedOrigins }).then((server) => {
    console.log(`Сервер Supermarket Paradise: ws://localhost:${server.port} (данные: ${dataDir})`);
    console.log(`Сайты: ${allowedOrigins ? allowedOrigins.join(', ') : 'любые'}`);
    let stopping = false;
    const stop = (signal) => {
      // Второй сигнал — выйти сразу, не дожидаясь снимков.
      if (stopping) process.exit(1);
      stopping = true;
      console.log(`${signal}: технический перезапуск — сохраняю комнаты…`);
      server.shutdown().then(
        () => process.exit(0),
        (error) => {
          console.error(`Остановка с ошибкой: ${error.stack ?? error}`);
          process.exit(1);
        },
      );
    };
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
  });
}

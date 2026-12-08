// Игровой сервер мультиплеера (этапы 14а–14б, ADR-006: Node.js + ws). Запуск: npm run server [-- --port 8081].
// Соединения, игроки (никнейм + токен, SECURITY §16), реестр комнат по коду и шаг всех комнат 20 Гц.
// 14б: версия протокола в hello, ping, возвращение в комнату (room.resume), обрыв = 30 с ожидания.
// 14в: список комнат (rooms.list, можно до hello), настройки (room.settings), пароль, исключение (room.kick), чат.

import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAX_MESSAGE_BYTES, cleanIntent, cleanNickname, parseMessage } from './protocol.mjs';
import { MAX_CATCH_UP_STEPS, Room, TICK_SECONDS, cleanSettings } from './room.mjs';
import {
  PROTOCOL_VERSION,
  RECONNECT_WAIT_SECONDS,
  ROOM_LIST_INTERVAL_SECONDS,
  ROOM_LIST_LIMIT,
  SILENCE_RECONNECT_SECONDS,
} from '../client/src/net/protocol.js';

/** Порт по умолчанию. ВРЕМЕННО. */
export const DEFAULT_PORT = 8081;
/** Код комнаты: 6 символов без похожих (0/O, 1/I). ВРЕМЕННО. */
export const ROOM_CODE_LENGTH = 6;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Сколько неверных сообщений подряд терпит сервер, потом отключает (docs/03 §17). ВРЕМЕННО. */
export const MAX_BAD_MESSAGES = 20;

const newToken = () => randomBytes(24).toString('base64url');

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
 * @param {{ port?: number, host?: string, log?: (text: string) => void, reconnectSeconds?: number, silenceSeconds?: number }} [options]
 *   port 0 — любой свободный (тесты); reconnectSeconds, silenceSeconds — меньше в тестах
 * @returns {Promise<{ port: number, close: () => Promise<void>, rooms: Map<string, Room> }>}
 */
export function startServer({
  port = DEFAULT_PORT,
  host = '0.0.0.0',
  log = console.log,
  reconnectSeconds = RECONNECT_WAIT_SECONDS,
  silenceSeconds = SILENCE_RECONNECT_SECONDS,
} = {}) {
  /** @type {Map<string, Room>} */
  const rooms = new Map();
  /** Игроки по токену: никнейм; токен знает только его владелец. */
  const players = new Map();

  const http = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(`Supermarket Paradise server: ${rooms.size} rooms\n`);
  });
  const wss = new WebSocketServer({ server: http, maxPayload: MAX_MESSAGE_BYTES });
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
      if (closed) {
        rooms.delete(room.code);
        log(`Комната ${room.code} закрыта`);
      }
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
        // Свой прежний токен клиент предъявляет снова; чужой или неизвестный — выдаётся новый.
        conn.token = typeof m.token === 'string' && players.has(m.token) ? m.token : newToken();
        conn.nickname = nickname;
        players.set(conn.token, { nickname });
        return send({ type: 'welcome', token: conn.token, nickname });
      }
      if (!conn.token) return fail('NO_HELLO', 'Сначала hello');

      switch (m.type) {
        case 'room.open': {
          if (conn.room || conn.request) return fail('IN_ROOM', 'Уже в комнате');
          const settings = cleanSettings(m.settings);
          if (!settings.ok) return send({ type: 'error', code: 'BAD_SETTINGS', message: settings.reason });
          let room;
          try {
            room = new Room({ code: newCode(rooms), save: m.save, host: { nickname: conn.nickname, token: conn.token, send }, settings: settings.settings, reconnectSeconds });
          } catch (error) {
            return fail('BAD_SAVE', `Магазин не принят: ${error.message}`);
          }
          rooms.set(room.code, room);
          conn.room = room;
          conn.sessionId = room.hostId;
          log(`Комната ${room.code} открыта (${conn.nickname})`);
          return send({ type: 'room.opened', code: room.code, playerId: room.hostId, state: room.state(), settings: room.settings(), chat: room.chat });
        }
        case 'room.join': {
          if (conn.room || conn.request) return fail('IN_ROOM', 'Уже в комнате');
          const code = typeof m.code === 'string' ? m.code.trim().toUpperCase() : '';
          const room = rooms.get(code);
          if (!room) return send({ type: 'join.rejected', reason: 'Комната не найдена' });
          const result = room.requestJoin({
            nickname: conn.nickname,
            token: conn.token,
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
          conn.request = { room, id: result.requestId };
          return send({ type: 'join.pending', code });
        }
        case 'room.resume': {
          // Возвращение после обрыва или перезагрузки страницы: подтверждение Host не нужно (S14б-5).
          if (conn.room || conn.request) return fail('IN_ROOM', 'Уже в комнате');
          const code = typeof m.code === 'string' ? m.code.trim().toUpperCase() : '';
          const room = rooms.get(code);
          if (!room || typeof m.playerId !== 'string') return send({ type: 'resume.rejected', reason: 'Комната закрыта' });
          const result = room.resume({ token: conn.token, playerId: m.playerId, send, kick: (old) => kickers.get(old)?.() });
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
        try {
          room.step();
        } catch (error) {
          // Ошибка одной комнаты не роняет остальные (docs/03 §18): комната закрывается.
          log(`Комната ${room.code}: ошибка симуляции: ${error.stack ?? error}`);
          room.close('Ошибка сервера');
          rooms.delete(room.code);
        }
      }
      acc -= TICK_SECONDS;
      steps += 1;
    }
    // Комнаты, закрытые сами (Host не вернулся).
    for (const [code, room] of rooms) {
      if (room.closed) {
        rooms.delete(code);
        log(`Комната ${code} закрыта`);
      }
    }
    if (steps === MAX_CATCH_UP_STEPS) acc = 0;
  }, TICK_SECONDS * 1000);

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, host, () => {
      const actual = http.address().port;
      resolve({
        port: actual,
        rooms,
        close: () =>
          new Promise((done) => {
            clearInterval(timer);
            clearInterval(silenceTimer);
            for (const ws of wss.clients) ws.terminate();
            wss.close(() => http.close(() => done()));
          }),
      });
    });
  });
}

// Запуск из командной строки.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const index = process.argv.indexOf('--port');
  const port = index > 0 ? Number(process.argv[index + 1]) : DEFAULT_PORT;
  startServer({ port }).then(({ port: actual }) => {
    console.log(`Сервер Supermarket Paradise: ws://localhost:${actual}`);
  });
}

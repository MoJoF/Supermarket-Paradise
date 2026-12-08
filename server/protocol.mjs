// Сетевой протокол (этапы 14а–14г, docs/03, API_CONTRACTS §3–4, §14–19). Сообщения — JSON { type, ...поля }.
//
// Клиент → сервер:
//   hello        { v, nickname, token? }         — представиться (v — PROTOCOL_VERSION); ответ welcome { token }
//   ping         { id, rtt? }                    — раз в секунду; ответ pong { id }; rtt — свой прошлый замер, мс
//   rooms.list   { query?, freeOnly?, sort? }     — список публичных комнат (можно до hello); ответ rooms.list { rooms }
//   room.open    { save, saveAgeMs?, settings? } — Host открывает комнату со своим магазином (снимок save-format);
//                                                  settings { name?, visibility?, password? (не задан — прежний) };
//                                                  saveAgeMs — сколько мс назад записано локальное сохранение
//                                                  (14г: сервер берёт его или свой снимок — что новее)
//   room.join    { code, password? }             — запрос на вход; ждать решения Host (прежний игрок
//                                                  восстановленной комнаты — сразу join.accepted)
//   room.settings { settings }                   — Host: { name?, visibility?, password? (null — убрать), accepting? }
//   room.kick    { playerId, reason? }           — Host исключает игрока
//   chat.send    { text }                        — сообщение в чат
//   room.resume  { code, playerId }              — вернуться после обрыва или перезапуска сервера (токен из hello
//                                                  должен быть этого игрока)
//   join.answer  { requestId, accept }           — Host принимает или отклоняет запрос
//   input        { seq, intent }                 — намерение игрока на шаг (движение, кнопки)
//   command      { commandId, action, payload }  — команда интерфейса (game/commands.js)
//   state.full   {}                              — пропущено изменение: прислать полное состояние
//   room.leave   {}                              — выйти (Host — комната закрывается сразу)
//
// Сервер → клиент:
//   welcome, pong, error { code, message }, room.opened { code, playerId, state, settings, chat, paused, restored },
//   restored { source: server | local, day } | null, join.pending,
//   join.request { requestId, nickname }, join.accepted { code, playerId, state, settings, chat, paused },
//   join.rejected { code?, reason }, join.cancelled { requestId },
//   room.resumed { code, playerId, role, state, hostAwaySeconds, settings, chat, paused: host | overload | null },
//   resume.rejected { reason }, state { seq, full } | { seq, base, delta } (net/delta.js),
//   command.result { commandId, result }, player.joined / player.online { playerId, nickname, host? },
//   player.offline { playerId, nickname, host, seconds }, player.left { playerId, nickname, reason: left | timeout | kicked },
//   room.closed { reason, broken? } (broken — критическая ошибка, S14г-8), room.settings { settings { name, customName, visibility, hasPassword, accepting } },
//   room.kicked { reason }, chat { message { id, kind: player | system, playerId?, nickname?, text, at } },
//   rooms.list { rooms: [{ code, name, host, players, max, day, locked }] | null, reason? },
//   chat.rejected / settings.rejected / kick.rejected { reason },
//   room.paused { reason: host | overload } / room.unpaused {} — время комнаты стоит (14г),
//   server.restart {} — сервер перезапускается, соединение закроется кодом 1012 (14г)
//
// Сервер не доверяет полям клиента: игрок и комната определяются соединением.

/** Наибольшее сообщение клиента, байт. ВРЕМЕННО: снимок магазина Host с запасом. */
export const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
/** Наибольшее обычное сообщение (всё, кроме room.open), байт. ВРЕМЕННО. */
export const MAX_SMALL_MESSAGE_BYTES = 16 * 1024;
/** Длина никнейма. ВРЕМЕННО (в docs не задана). */
export const MAX_NICKNAME_LENGTH = 16;

const isBool = (v) => typeof v === 'boolean';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v, max) => typeof v === 'string' && v.length <= max;

/** Проверенный никнейм или null: обрезаются пробелы, управляющие символы запрещены. */
export function cleanNickname(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_NICKNAME_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/**
 * Намерение игрока из сообщения: только известные поля нужных типов, остальное отбрасывается.
 * @returns {object | null}
 */
export function cleanIntent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const move = raw.move;
  if (!move || !isNum(move.x) || !isNum(move.y)) return null;
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  const nav = raw.nav && isNum(raw.nav.x) && isNum(raw.nav.y) ? { x: Math.sign(raw.nav.x), y: Math.sign(raw.nav.y) } : { x: 0, y: 0 };
  const tile = raw.buildTile && Number.isInteger(raw.buildTile.col) && Number.isInteger(raw.buildTile.row) ? { col: raw.buildTile.col, row: raw.buildTile.row } : null;
  const flag = (name) => isBool(raw[name]) && raw[name];
  return {
    move: { x: clamp(move.x), y: clamp(move.y) },
    interactPressed: flag('interactPressed'),
    interactHeld: flag('interactHeld'),
    switchDir: isNum(raw.switchDir) ? Math.sign(raw.switchDir) : 0,
    takePressed: flag('takePressed'),
    takeHeld: flag('takeHeld'),
    nav,
    pointId: isStr(raw.pointId, 80) ? raw.pointId : null,
    pointClick: flag('pointClick'),
    dropPressed: flag('dropPressed'),
    dropHeld: flag('dropHeld'),
    undoPressed: flag('undoPressed'),
    redoPressed: flag('redoPressed'),
    buildTile: tile,
  };
}

/**
 * Разбор сообщения клиента. @returns {{ ok: true, message: object } | { ok: false, code: string }}
 * @param {string | Buffer} data
 */
export function parseMessage(data) {
  const text = typeof data === 'string' ? data : data.toString('utf8');
  if (text.length > MAX_MESSAGE_BYTES) return { ok: false, code: 'TOO_LARGE' };
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return { ok: false, code: 'BAD_JSON' };
  }
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') return { ok: false, code: 'BAD_MESSAGE' };
  if (message.type !== 'room.open' && text.length > MAX_SMALL_MESSAGE_BYTES) return { ok: false, code: 'TOO_LARGE' };
  return { ok: true, message };
}

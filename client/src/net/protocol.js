// Общие для клиента и сервера правила соединения (этап 14б, docs/03 §10–16, API_CONTRACTS §17, §19)
// и комнаты (этап 14в: название, пароль, исключение, чат — docs/03 §3–5, §20, docs/09 §12, S14в),
// снимки и восстановление (этап 14г: docs/03 §14, §18–19, docs/11 §9–12, S14г).

/** Версия протокола: клиент и сервер разных версий не играют вместе (API_CONTRACTS §19). */
export const PROTOCOL_VERSION = 4;

/** Сколько сервер ждёт отключившегося игрока или Host (docs/03 §13–14). */
export const RECONNECT_WAIT_SECONDS = 30;

/** Паузы между попытками переподключения (docs/03 §12); после последней — она же, пока сервер ждёт (S14б). */
export const RECONNECT_DELAYS_SECONDS = [1, 2, 4, 8];

/** Нет сообщений от сервера столько секунд — «Ожидание ответа сервера» (docs/03 §12). */
export const SERVER_WAIT_SECONDS = 3;

/** Нет сообщений столько секунд — переподключение (клиент) и «нет связи» (сервер) (docs/03 §12). */
export const SILENCE_RECONNECT_SECONDS = 10;

/** Как часто клиент меряет ping. ВРЕМЕННО (в docs не задано). */
export const PING_INTERVAL_SECONDS = 1;

/** Ответ на ping позже этого — потерянный пакет. ВРЕМЕННО. */
export const PING_LOST_SECONDS = 2;

/** По скольким последним замерам считаются потери. ВРЕМЕННО. */
export const PING_WINDOW = 20;

/** Деления индикатора ping (решение пользователя 2026-12-08): до 150 мс — 5, до 300 — 4, до 600 — 3, до 1000 — 2, больше — 1. */
const PING_STEPS_MS = [150, 300, 600, 1000];

/**
 * Сколько делений показывает индикатор.
 * @param {number | null} ms  null — ответа нет
 * @returns {number} 0 (нет ответа, красный крестик) … 5
 */
export function pingBars(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 0;
  const index = PING_STEPS_MS.findIndex((limit) => ms < limit);
  return index === -1 ? 1 : 5 - index;
}

/** Пауза перед попыткой переподключения номер attempt (с 1). */
export function reconnectDelay(attempt) {
  return RECONNECT_DELAYS_SECONDS[Math.min(attempt, RECONNECT_DELAYS_SECONDS.length) - 1];
}

// ---------- комната и чат (этап 14в) ----------

/** Длина названия магазина (S14в-1). ВРЕМЕННО. */
export const MAX_SHOP_NAME = 24;
/** Длина пароля комнаты (S14в-3). ВРЕМЕННО. */
export const PASSWORD_MIN = 4;
export const PASSWORD_MAX = 20;
/** Неверных паролей подряд с одного адреса в одну комнату — и ожидание (S14в-3). ВРЕМЕННО. */
export const PASSWORD_ATTEMPTS = 5;
export const PASSWORD_LOCK_SECONDS = 60;
/** Причина исключения: готовые и своя до 100 символов (S14в-6). ВРЕМЕННО: длина. */
export const KICK_REASONS = ['Без причины', 'Нарушение правил', 'Неактивность'];
export const MAX_KICK_REASON = 100;
/** Чат (docs/09 §12): 300 символов, одно сообщение в секунду. */
export const MAX_CHAT_LENGTH = 300;
export const CHAT_INTERVAL_SECONDS = 1;
/** История чата в комнате и в открытом чате (S14в-7). ВРЕМЕННО. */
export const CHAT_HISTORY = 100;
/** Закрытый чат: последние 10 сообщений (docs/09 §12), каждое гаснет через 10 с (S14в-7, ВРЕМЕННО). */
export const CHAT_VISIBLE = 10;
export const CHAT_FADE_SECONDS = 10;
/** Облачко над отправителем (docs/09 §12). */
export const CHAT_BUBBLE_SECONDS = 3;
/** Список комнат: строк в ответе, обновление экрана, частота запросов (S14в-4). ВРЕМЕННО. */
export const ROOM_LIST_LIMIT = 50;
export const ROOM_LIST_REFRESH_SECONDS = 5;
export const ROOM_LIST_INTERVAL_SECONDS = 1;

/**
 * Пользовательский текст (SECURITY: любой текст — потенциально опасный): строка без управляющих символов,
 * длина в символах (не в единицах UTF-16) в пределах. Запрещены и разделители строк U+2028–2029, и знаки
 * направления текста U+202A–202E (ими можно перевернуть чужой текст в чате). Фильтра слов нет (S14в-8).
 * @param {unknown} value
 * @param {{ min?: number, max: number, trim?: boolean }} limits
 * @returns {string | null}
 */
export function cleanText(value, { min = 1, max, trim = true }) {
  if (typeof value !== 'string') return null;
  const text = trim ? value.trim() : value;
  const length = [...text].length;
  if (length < min || length > max) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u2028-\u202e]/.test(text)) return null;
  return text;
}

/** Название по умолчанию (S14в-1). */
export function defaultShopName(hostNickname) {
  return `Магазин ${hostNickname}`;
}

// ---------- снимки, восстановление, перезапуск, перегрузка (этап 14г, S14г) ----------

/** Снимок магазина открытой комнаты пишется так часто (а также при закрытии и перед перезапуском). ВРЕМЕННО (S14г-1). */
export const SNAPSHOT_INTERVAL_SECONDS = 30;

/** Сколько последних снимков магазина хранит сервер (S14г-2). ВРЕМЕННО. */
export const SNAPSHOT_KEEP = 3;

/** Сколько дней после закрытия комнаты хранятся её снимки (S14г-2). ВРЕМЕННО. */
export const SNAPSHOT_KEEP_DAYS = 7;

/** Восстановленная комната ждёт прежних игроков и (после перезапуска) Host столько секунд (S14г-4, S14г-5). ВРЕМЕННО. */
export const RESTORE_WAIT_SECONDS = 300;

/** Перезапуск сервера: клиент пробует вернуться с такой паузой и столько всего (S14г-6). ВРЕМЕННО. */
export const RESTART_RETRY_SECONDS = 3;
export const RESTART_WAIT_SECONDS = 300;

/** Перегрузка (S14г-7): шаг комнаты в среднем дольше OVERLOAD_STEP_MS за OVERLOAD_WINDOW_SECONDS — пауза на OVERLOAD_PAUSE_SECONDS. ВРЕМЕННО. */
export const OVERLOAD_STEP_MS = 50;
export const OVERLOAD_WINDOW_SECONDS = 10;
export const OVERLOAD_PAUSE_SECONDS = 10;

/** Ключ игрока (токен), который выдаёт сервер: 24 случайных байта в base64url. Прежний принимается и после перезапуска. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

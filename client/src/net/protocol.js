// Общие для клиента и сервера правила соединения (этап 14б, docs/03 §10–16, API_CONTRACTS §17, §19).

/** Версия протокола: клиент и сервер разных версий не играют вместе (API_CONTRACTS §19). */
export const PROTOCOL_VERSION = 2;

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

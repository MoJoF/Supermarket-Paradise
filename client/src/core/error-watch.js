// Счёт неожиданных ошибок в коде игры (этап 17в, S17в-1а).
// Отдельная ошибка — уведомление не чаще раза в NOTICE_INTERVAL_MS; ошибки без перерыва FATAL_AFTER_MS —
// игра остановлена (окно «Игра остановлена из-за ошибки»). Чистый модуль: время передаётся снаружи.

/** Уведомление «Что-то пошло не так» — не чаще раза в 30 с. ВРЕМЕННО (S17в-1а). */
export const NOTICE_INTERVAL_MS = 30000;
/** Ошибки идут без перерыва столько — игра остановлена. ВРЕМЕННО (S17в-1а). */
export const FATAL_AFTER_MS = 3000;
/** «Без перерыва»: между ошибками не больше этого (ошибка каждый кадр или шаг — 16–50 мс). ВРЕМЕННО. */
export const STREAK_GAP_MS = 500;

/** Источники reportError, которые считаются неожиданной ошибкой кода (остальные — сохранение, настройки, загрузка — со своими сообщениями). */
export const UNEXPECTED_SOURCES = new Set(['update', 'render', 'window', 'promise']);

export class ErrorWatch {
  constructor({ noticeIntervalMs = NOTICE_INTERVAL_MS, fatalAfterMs = FATAL_AFTER_MS, gapMs = STREAK_GAP_MS } = {}) {
    this.noticeIntervalMs = noticeIntervalMs;
    this.fatalAfterMs = fatalAfterMs;
    this.gapMs = gapMs;
    this.lastNoticeAt = null;
    this.streakStart = null;
    this.lastErrorAt = null;
    this.fatal = false;
  }

  /**
   * Учитывает ошибку в момент now (мс).
   * @returns {'notice' | 'fatal' | null} что показать игроку; после 'fatal' — всегда null
   */
  record(now) {
    if (this.fatal) return null;
    if (this.lastErrorAt === null || now - this.lastErrorAt > this.gapMs) this.streakStart = now;
    this.lastErrorAt = now;
    if (now - this.streakStart >= this.fatalAfterMs) {
      this.fatal = true;
      return 'fatal';
    }
    if (this.lastNoticeAt === null || now - this.lastNoticeAt >= this.noticeIntervalMs) {
      this.lastNoticeAt = now;
      return 'notice';
    }
    return null;
  }
}

/** Отказы браузера, а не ошибки кода: звук без действия игрока (NotAllowedError), прерванная загрузка (AbortError). */
const BROWSER_REFUSALS = new Set(['NotAllowedError', 'AbortError']);

/**
 * Неожиданная ли это ошибка кода. Событие окна без объекта ошибки (например, предупреждение ResizeObserver) — нет;
 * отклонённое обещание — только с объектом ошибки и не отказ браузера.
 */
export function isUnexpectedError(source, error) {
  if (!UNEXPECTED_SOURCES.has(source)) return false;
  if (source === 'window' || source === 'promise') return error instanceof Error && !BROWSER_REFUSALS.has(error.name);
  return true;
}

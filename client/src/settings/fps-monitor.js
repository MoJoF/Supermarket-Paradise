// Счётчик кадров и предупреждение о низкой производительности (docs/10 §4, §6).
//
// Решение пользователя 2026-12-07 (S12а-6), значения ВРЕМЕННЫЕ:
//   средний FPS ниже 30 за 5 секунд → предупреждение, не чаще раза в минуту;
//   при ограничении 30 FPS проверка не выполняется (дрожание около лимита давало бы ложные предупреждения).
// Настройки автоматически не меняются (docs/10 §4, ADR-045): игрок решает сам.

export const LOW_FPS_THRESHOLD = 30;
export const LOW_FPS_WINDOW_SECONDS = 5;
export const LOW_FPS_COOLDOWN_SECONDS = 60;
/** Перерыв между кадрами дольше этого (вкладка была скрыта, мир стоял) — замер начинается заново. */
const GAP_RESET_MS = 1000;

export class FpsMonitor {
  constructor() {
    /** @type {number[]} моменты кадров за последние 5 с, мс */
    this.frames = [];
    this.windowStart = null;
    this.lastWarningAt = -Infinity;
    /** FPS за последнюю секунду — для показа на экране. */
    this.current = 0;
  }

  reset() {
    this.frames = [];
    this.windowStart = null;
  }

  /**
   * Отмечает отрисованный кадр.
   * @param {number} now  мс (performance.now)
   * @param {number | null} fpsLimit  текущее ограничение FPS
   * @returns {number | null} средний FPS, если пора показать предупреждение, иначе null
   */
  frame(now, fpsLimit) {
    const last = this.frames[this.frames.length - 1];
    if (last !== undefined && now - last > GAP_RESET_MS) this.reset();
    if (this.windowStart === null) this.windowStart = now;
    this.frames.push(now);

    const windowMs = LOW_FPS_WINDOW_SECONDS * 1000;
    while (this.frames.length > 0 && this.frames[0] < now - windowMs) this.frames.shift();
    this.current = this.frames.filter((t) => t >= now - 1000).length;

    if (fpsLimit === LOW_FPS_THRESHOLD) return null;
    if (now - this.windowStart < windowMs) return null;
    const average = (this.frames.length * 1000) / windowMs;
    if (average >= LOW_FPS_THRESHOLD) return null;
    if (now - this.lastWarningAt < LOW_FPS_COOLDOWN_SECONDS * 1000) return null;
    this.lastWarningAt = now;
    return Math.round(average);
  }
}

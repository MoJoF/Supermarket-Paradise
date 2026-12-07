// Игровой цикл с фиксированным шагом симуляции.
// Логика (update) не зависит от частоты кадров; рендер вызывается отдельно
// и может быть ограничен лимитом FPS (ADR-007, ADR-044).

import { reportError } from './error-reporter.js';

export class GameLoop {
  /**
   * @param {object} options
   * @param {(stepSeconds: number) => void} options.update  один шаг симуляции
   * @param {(alpha: number) => void} options.render  alpha — доля до следующего шага (0..1)
   * @param {number} options.stepHz  частота шагов симуляции
   * @param {number} options.maxCatchUpSteps  максимум шагов за кадр
   * @param {number|null} [options.fpsLimit]  лимит FPS; null — без ограничения
   * @param {(cb: (timestamp: number) => void) => unknown} options.schedule  аналог requestAnimationFrame
   * @param {(handle: unknown) => void} options.cancel  аналог cancelAnimationFrame
   */
  constructor({ update, render, stepHz, maxCatchUpSteps, fpsLimit = null, schedule, cancel }) {
    this.update = update;
    this.render = render;
    this.stepMs = 1000 / stepHz;
    this.maxCatchUpSteps = maxCatchUpSteps;
    this.fpsLimit = fpsLimit;
    this.schedule = schedule;
    this.cancel = cancel;

    this.accumulatorMs = 0;
    this.lastTimestamp = null;
    this.lastRenderTimestamp = null;
    this.handle = null;
    this.running = false;
    /** Суммарное время, отброшенное из-за ограничения catch-up (для диагностики). */
    this.droppedMs = 0;
    this.stepCount = 0;
  }

  setFpsLimit(limit) {
    this.fpsLimit = limit;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTimestamp = null;
    this.handle = this.schedule((timestamp) => this.#frame(timestamp));
  }

  stop() {
    this.running = false;
    if (this.handle !== null) this.cancel(this.handle);
    this.handle = null;
  }

  /** Обрабатывает один кадр. Публичен для тестов. */
  tick(timestamp) {
    if (this.lastTimestamp === null) {
      this.lastTimestamp = timestamp;
      return;
    }

    this.accumulatorMs += Math.max(0, timestamp - this.lastTimestamp);
    this.lastTimestamp = timestamp;

    let steps = 0;
    while (this.accumulatorMs >= this.stepMs && steps < this.maxCatchUpSteps) {
      this.#safeCall('update', () => this.update(this.stepMs / 1000));
      this.accumulatorMs -= this.stepMs;
      this.stepCount += 1;
      steps += 1;
    }

    // Ограниченный catch-up: остаток сверх лимита отбрасываем,
    // чтобы не было бесконечного ускорения симуляции.
    if (this.accumulatorMs >= this.stepMs) {
      const excess = this.accumulatorMs - (this.accumulatorMs % this.stepMs);
      this.droppedMs += excess;
      this.accumulatorMs -= excess;
    }

    if (this.#shouldRender(timestamp)) {
      this.#markRendered(timestamp);
      const alpha = this.accumulatorMs / this.stepMs;
      this.#safeCall('render', () => this.render(alpha));
    }
  }

  #frame(timestamp) {
    if (!this.running) return;
    this.tick(timestamp);
    this.handle = this.schedule((next) => this.#frame(next));
  }

  #shouldRender(timestamp) {
    if (this.fpsLimit === null || this.lastRenderTimestamp === null) return true;
    const minIntervalMs = 1000 / this.fpsLimit;
    // Допуск 1 мс: requestAnimationFrame приходит с дрожанием около vsync.
    return timestamp - this.lastRenderTimestamp >= minIntervalMs - 1;
  }

  // Сохраняем такт лимитера: без этого интервал каждый раз округляется
  // вверх до кратного длительности кадра и реальный FPS оказывается ниже лимита.
  #markRendered(timestamp) {
    if (this.fpsLimit === null || this.lastRenderTimestamp === null) {
      this.lastRenderTimestamp = timestamp;
      return;
    }
    const interval = 1000 / this.fpsLimit;
    const late = (timestamp - this.lastRenderTimestamp) % interval;
    // Если пауза была длинной (больше двух интервалов), такт не догоняем.
    this.lastRenderTimestamp = timestamp - Math.min(late, interval);
  }

  // Ошибка в одном обновлении или отрисовке не должна останавливать цикл.
  #safeCall(source, fn) {
    try {
      fn();
    } catch (error) {
      reportError(source, error);
    }
  }
}

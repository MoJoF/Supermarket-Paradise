// Замер времени шага симуляции и отрисовки (этап 16а, ?debug=perf; docs/PERFORMANCE_BUDGET §13).
// Только диагностика: на игру не влияет. Итоги — за последнюю секунду (среднее и максимум).

export const PERF_WINDOW_MS = 1000;

export class PerfProbe {
  /** @param {() => number} [now]  часы, мс (тесты задают свои) */
  constructor(now = () => performance.now()) {
    this.now = now;
    /** @type {Map<string, { samples: { at: number, ms: number }[] }>} */
    this.channels = new Map();
  }

  /** Выполняет fn и записывает её время в канал name. */
  time(name, fn) {
    const start = this.now();
    try {
      return fn();
    } finally {
      this.record(name, this.now() - start, start);
    }
  }

  record(name, ms, at = this.now()) {
    let channel = this.channels.get(name);
    if (!channel) {
      channel = { samples: [] };
      this.channels.set(name, channel);
    }
    channel.samples.push({ at, ms });
    const from = at - PERF_WINDOW_MS;
    let drop = 0;
    while (drop < channel.samples.length && channel.samples[drop].at < from) drop += 1;
    if (drop > 0) channel.samples.splice(0, drop);
  }

  /** @returns {{ avg: number, max: number, count: number }} за последнюю секунду */
  stats(name) {
    const samples = this.channels.get(name)?.samples ?? [];
    if (samples.length === 0) return { avg: 0, max: 0, count: 0 };
    let sum = 0;
    let max = 0;
    for (const s of samples) {
      sum += s.ms;
      if (s.ms > max) max = s.ms;
    }
    return { avg: sum / samples.length, max, count: samples.length };
  }

  /** Все каналы — для чтения из консоли и скриптов замера. */
  snapshot() {
    return Object.fromEntries([...this.channels.keys()].map((name) => [name, this.stats(name)]));
  }
}

/** Память JS-кучи, МБ (только Chromium: performance.memory); null — браузер не сообщает. */
export function heapMegabytes(perf = globalThis.performance) {
  const used = perf?.memory?.usedJSHeapSize;
  return typeof used === 'number' ? used / 1024 / 1024 : null;
}

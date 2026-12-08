// Этап 16б: посредник между игроками и сервером — плохая связь (docs/PERFORMANCE_BUDGET §13.1).
// Инструмент разработки: не входит в игру.
//
//   delayMs  — добавочный ping (туда и обратно): каждое сообщение задерживается на delayMs / 2 в своём направлении;
//   jitterMs — случайная добавка 0…jitterMs / 2 к каждому сообщению;
//   lossRate — доля потерянных пакетов. WebSocket работает поверх TCP: потерянный пакет не пропадает,
//              а приходит заново через rtoMs, и все сообщения за ним ждут (порядок сохраняется). Так и
//              имитируется: сообщение с «потерей» задерживается ещё на rtoMs, следующие — не раньше него.
// Обрыв: dropAll() рвёт все соединения без закрытия (как пропавшая сеть) — клиент переподключается сам.

import { WebSocket, WebSocketServer } from 'ws';

/** Повтор потерянного пакета TCP, мс: минимальный RTO Linux — 200 мс. ВРЕМЕННО (для замера). */
export const DEFAULT_RTO_MS = 200;

/**
 * @param {{ port?: number, target: string, delayMs?: number, jitterMs?: number, lossRate?: number, rtoMs?: number, rng?: () => number }} options
 * @returns {Promise<{ port: number, url: string, close: () => Promise<void>, dropAll: () => void, stats: { messages: number, lost: number } }>}
 */
export function startProxy({ port = 0, target, delayMs = 0, jitterMs = 0, lossRate = 0, rtoMs = DEFAULT_RTO_MS, rng = Math.random }) {
  const stats = { messages: 0, lost: 0 };
  const pairs = new Set();
  const server = new WebSocketServer({ port, host: '127.0.0.1' });

  /**
   * Пересылка в одну сторону с задержкой. Порядок сохраняется очередью с одним таймером: отдельные
   * setTimeout на каждое сообщение при одинаковом сроке могли сработать не по порядку (округление до мс).
   */
  function pipe(from, to, pending) {
    const queue = [];
    let timer = null;
    let last = 0;
    const deliver = (data, isBinary) => {
      if (to.readyState === WebSocket.OPEN) to.send(data, { binary: isBinary });
      else if (to.readyState === WebSocket.CONNECTING) pending.push([data, isBinary]);
    };
    const flush = () => {
      timer = null;
      const now = performance.now();
      while (queue.length > 0 && queue[0].at <= now + 0.5) {
        const item = queue.shift();
        deliver(item.data, item.isBinary);
      }
      if (queue.length > 0) timer = setTimeout(flush, Math.max(0, queue[0].at - performance.now()));
    };
    from.on('message', (data, isBinary) => {
      stats.messages += 1;
      let at = performance.now() + delayMs / 2 + rng() * (jitterMs / 2);
      if (lossRate > 0 && rng() < lossRate) {
        stats.lost += 1;
        at += rtoMs;
      }
      at = Math.max(at, last);
      last = at;
      queue.push({ at, data, isBinary });
      if (!timer) timer = setTimeout(flush, Math.max(0, queue[0].at - performance.now()));
    });
  }

  server.on('connection', (client) => {
    const upstream = new WebSocket(target);
    const pair = { client, upstream };
    pairs.add(pair);
    const queued = [];
    upstream.on('open', () => {
      for (const [data, isBinary] of queued.splice(0)) upstream.send(data, { binary: isBinary });
    });
    pipe(client, upstream, queued);
    pipe(upstream, client, []);
    // Закрытие с одной стороны — закрытие с другой (тем же кодом, если его можно передать).
    const closeOther = (other) => (code) => {
      pairs.delete(pair);
      const valid = code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006;
      if (other.readyState === WebSocket.OPEN) other.close(valid ? code : 1000);
      else if (other.readyState === WebSocket.CONNECTING) other.terminate();
    };
    client.on('close', closeOther(upstream));
    upstream.on('close', closeOther(client));
    client.on('error', () => {});
    upstream.on('error', () => {});
  });

  return new Promise((resolve) => {
    server.on('listening', () => {
      const actual = server.address().port;
      resolve({
        port: actual,
        url: `ws://127.0.0.1:${actual}`,
        stats,
        dropAll() {
          for (const { client, upstream } of pairs) {
            client.terminate();
            upstream.terminate();
          }
          pairs.clear();
        },
        close: () =>
          new Promise((done) => {
            for (const { client, upstream } of pairs) {
              client.terminate();
              upstream.terminate();
            }
            server.close(() => done());
          }),
      });
    });
  });
}

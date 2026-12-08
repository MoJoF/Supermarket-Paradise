// Этап 16б: игровой сервер с замерами — запускается отдельным процессом из bench-net.mjs (fork, IPC),
// чтобы нагрузка ботов не смешивалась с нагрузкой сервера. Инструмент разработки: не входит в игру.
//
// Меряется: процессор процесса (% одного ядра), память, время шага комнаты (симуляция + сборка и
// рассылка состояния), отправленные байты и сообщения. Команды по IPC:
//   { type: 'stress', code, scenario } — нагрузить мир комнаты сценарием tools/perf/stress.mjs;
//   { type: 'sample' }                 — итоги с прошлого замера: ответ { type: 'sample', ... }.

import { WebSocket } from 'ws';
import { startServer } from '../../server/index.mjs';
import { Room } from '../../server/room.mjs';
import { SCENARIOS } from './stress.mjs';

let sentBytes = 0;
let sentMessages = 0;
const originalSend = WebSocket.prototype.send;
WebSocket.prototype.send = function send(data, ...rest) {
  sentBytes += typeof data === 'string' ? Buffer.byteLength(data) : data.length;
  sentMessages += 1;
  return originalSend.call(this, data, ...rest);
};

let stepTimes = [];
const originalStep = Room.prototype.step;
Room.prototype.step = function step(...args) {
  const t0 = performance.now();
  try {
    return originalStep.apply(this, args);
  } finally {
    stepTimes.push(performance.now() - t0);
  }
};

const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {} });

let lastAt = performance.now();
let lastCpu = process.cpuUsage();

function sample() {
  const now = performance.now();
  const cpu = process.cpuUsage(lastCpu);
  const seconds = (now - lastAt) / 1000;
  const sorted = [...stepTimes].sort((a, b) => a - b);
  const pick = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
  const memory = process.memoryUsage();
  const result = {
    type: 'sample',
    seconds,
    cpuPercent: ((cpu.user + cpu.system) / 1000 / (seconds * 1000)) * 100,
    rssMB: memory.rss / 1024 / 1024,
    heapMB: memory.heapUsed / 1024 / 1024,
    rooms: server.rooms.size,
    players: [...server.rooms.values()].reduce((n, r) => n + r.members.size, 0),
    steps: sorted.length,
    stepAvg: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0,
    stepP95: pick(0.95),
    stepMax: sorted.at(-1) ?? 0,
    sentKBps: sentBytes / 1024 / seconds,
    sentPerSecond: sentMessages / seconds,
  };
  lastAt = now;
  lastCpu = process.cpuUsage();
  stepTimes = [];
  sentBytes = 0;
  sentMessages = 0;
  return result;
}

process.on('message', (m) => {
  if (m.type === 'stress') {
    const room = server.rooms.get(m.code);
    SCENARIOS[m.scenario].setup(room.game);
    process.send({ type: 'stressed', code: m.code });
  }
  if (m.type === 'sample') process.send(sample());
  if (m.type === 'stop') server.close().then(() => process.exit(0));
});

process.send({ type: 'ready', port: server.port });

// Этап 16б: замер сети — боты-игроки (настоящий NetClient: предсказание, поправки, изменения состояния)
// в комнатах сервера, при необходимости через посредника с задержкой и потерями (net-proxy.mjs).
// Инструмент разработки: не входит в игру.
//
//   node tools/perf/bench-net.mjs                          все замеры (нагрузка + плохая связь), ~8 мин
//   node tools/perf/bench-net.mjs one --players 8 --scenario max --delay 200 --loss 0.02 --seconds 45
//   node tools/perf/bench-net.mjs one --rooms 4 --players 8 --scenario max
//   --turn N — боты меняют направление раз в ~N с (по умолчанию 2)
//
// Сервер — отдельный процесс (net-server.mjs): его процессор и память не смешиваются с ботами.

import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { serializeGame } from '../../client/src/game/save/save-format.js';
import { NetClient } from '../../client/src/net/net-client.js';
import { startProxy } from './net-proxy.mjs';

const STEP_SECONDS = 1 / 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
function pct(list, p) {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

/** WebSocket, который считает байты и время приёма состояния для одного бота. */
function countingSocket(stats) {
  return class CountingSocket extends WebSocket {
    set onmessage(fn) {
      // Как в браузере: каждое сообщение — отдельная задача (ws в Node отдаёт несколько подряд в одной,
      // и NetClient не успевал начать ждать join.accepted после join.pending).
      super.onmessage = (event) => setImmediate(() => {
        const text = String(event.data);
        stats.bytesIn += Buffer.byteLength(text);
        const isState = text.startsWith('{"type":"state"');
        const t0 = performance.now();
        fn(event);
        if (isState) {
          const now = performance.now();
          stats.applyMs.push(now - t0);
          if (stats.lastStateAt) stats.stateGaps.push(now - stats.lastStateAt);
          stats.lastStateAt = now;
          if (text.startsWith('{"type":"state","seq":') && text.includes(',"full":')) stats.fullStates += 1;
          else stats.deltaStates += 1;
        }
      });
    }

    get onmessage() {
      return super.onmessage;
    }

    send(data, ...rest) {
      stats.bytesOut += Buffer.byteLength(String(data));
      if (String(data).includes('"type":"state.full"')) stats.fullRequests += 1;
      return super.send(data, ...rest);
    }
  };
}

function newStats() {
  return { bytesIn: 0, bytesOut: 0, applyMs: [], stateGaps: [], lastStateAt: 0, fullStates: 0, deltaStates: 0, fullRequests: 0, pings: [], ackMs: [], corrections: [], reconnects: 0 };
}

/** Бот: ходит в случайную сторону 1–3 с, иногда стоит. */
class Bot {
  constructor(url, nickname, rng, turnSeconds = 2) {
    this.turnSeconds = turnSeconds;
    this.stats = newStats();
    this.nickname = nickname;
    this.rng = rng;
    this.client = new NetClient({ game: new Game(), storage: memoryStorage(), url, WebSocketImpl: countingSocket(this.stats) });
    this.move = { x: 0, y: 0 };
    this.turnIn = 0;
    this.shown = null;
  }

  tick() {
    const client = this.client;
    if (!client.active) return;
    const own = client.game.sessions.get(client.playerId);
    // Поправка предсказания: сдвиг своей фигурки между шагами — от пришедшего состояния.
    if (own && this.shown && own.player.sceneId === this.shown.sceneId) {
      const jump = Math.hypot(own.player.x - this.shown.x, own.player.y - this.shown.y);
      if (jump > 0.5) this.stats.corrections.push(jump);
    }
    this.turnIn -= STEP_SECONDS;
    if (this.turnIn <= 0) {
      this.turnIn = this.turnSeconds * (0.5 + this.rng());
      const angle = this.rng() * Math.PI * 2;
      this.move = this.rng() < 0.2 ? { x: 0, y: 0 } : { x: Math.cos(angle), y: Math.sin(angle) };
    }
    client.step(STEP_SECONDS, moveIntent(this.move));
    if (own) {
      this.shown = { sceneId: own.player.sceneId, x: own.player.x, y: own.player.y };
      // Подтверждение ввода: сколько шагов сервер ещё не обработал.
      if (client.link === 'online') this.stats.ackMs.push((client.seq - own.inputSeq) * STEP_SECONDS * 1000);
    }
  }

  samplePing() {
    if (this.client.active && this.client.ping !== null) this.stats.pings.push(this.client.ping);
  }

  resetStats() {
    const keep = this.stats.lastStateAt;
    Object.assign(this.stats, newStats(), { lastStateAt: keep });
  }
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Сервер в отдельном процессе. */
async function startServerProcess() {
  const child = fork(fileURLToPath(new URL('./net-server.mjs', import.meta.url)), [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const waiters = [];
  child.on('message', (m) => {
    const i = waiters.findIndex((w) => w.type === m.type);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
  });
  const next = (type) => new Promise((resolve) => waiters.push({ type, resolve }));
  const ready = await next('ready');
  return {
    port: ready.port,
    async stress(code, scenario) {
      child.send({ type: 'stress', code, scenario });
      await next('stressed');
    },
    async sample() {
      child.send({ type: 'sample' });
      return next('sample');
    },
    stop: () => new Promise((resolve) => {
      child.once('exit', resolve);
      child.send({ type: 'stop' });
    }),
  };
}

/** Комната: Host + гости (все — боты). */
async function openRoom(url, players, index, rng, turn) {
  const host = new Bot(url, `Host${index}`, rng, turn);
  host.client.events.onRequest = (request) => host.client.answer(request.requestId, true);
  const opened = await host.client.openRoom(host.nickname, serializeGame(new Game()));
  if (!opened.ok) throw new Error(`комната не открылась: ${opened.reason}`);
  const bots = [host];
  for (let i = 1; i < players; i += 1) {
    const guest = new Bot(url, `Bot${index}-${i}`, rng, turn);
    const joined = await guest.client.join(guest.nickname, opened.code);
    if (!joined.ok) throw new Error(`гость не вошёл: ${joined.reason}`);
    bots.push(guest);
  }
  return { code: opened.code, bots };
}

/**
 * Один замер. @returns {object} строка отчёта
 * @param {{ rooms?: number, players?: number, scenario?: string | null, delay?: number, jitter?: number, loss?: number, seconds?: number, label?: string }} options
 */
export async function runOne({ rooms = 1, players = 8, scenario = null, delay = 0, jitter = 0, loss = 0, seconds = 45, label = '', turn = 2 } = {}) {
  const server = await startServerProcess();
  const direct = `ws://127.0.0.1:${server.port}`;
  const proxy = delay || jitter || loss ? await startProxy({ target: direct, delayMs: delay, jitterMs: jitter, lossRate: loss, rng: seeded(99) }) : null;
  const url = proxy?.url ?? direct;
  const rng = seeded(7);
  const all = [];
  const opened = [];
  for (let r = 0; r < rooms; r += 1) {
    const room = await openRoom(url, players, r + 1, rng, turn);
    if (scenario) await server.stress(room.code, scenario);
    opened.push(room);
    all.push(...room.bots);
  }
  // Шаги по реальному времени, как игровой цикл браузера (core/game-loop.js): таймер Windows неровный,
  // а шаг на каждый вызов давал бы больше 20 вводов в секунду.
  let last = performance.now();
  let acc = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    acc += (now - last) / 1000;
    last = now;
    let steps = 0;
    while (acc >= STEP_SECONDS && steps < 5) {
      for (const bot of all) bot.tick();
      acc -= STEP_SECONDS;
      steps += 1;
    }
    if (steps === 5) acc = 0;
  }, 10);
  const pinger = setInterval(() => {
    for (const bot of all) bot.samplePing();
  }, 1000);
  // Разгон: покупатели заходят, первые полные состояния.
  await sleep(10_000);
  for (const bot of all) bot.resetStats();
  await server.sample();
  const botCpu0 = process.cpuUsage();
  const t0 = performance.now();
  await sleep(seconds * 1000);
  const serverSample = await server.sample();
  const botCpu = process.cpuUsage(botCpu0);
  const elapsed = (performance.now() - t0) / 1000;
  clearInterval(loop);
  clearInterval(pinger);
  const stats = all.map((b) => b.stats);
  const flat = (key) => stats.flatMap((s) => s[key]);
  const result = {
    label,
    rooms,
    players: rooms * players,
    scenario: scenario ?? 'empty',
    delay,
    loss,
    serverCpu: serverSample.cpuPercent,
    serverRssMB: serverSample.rssMB,
    stepAvg: serverSample.stepAvg,
    stepP95: serverSample.stepP95,
    stepMax: serverSample.stepMax,
    sentKBps: serverSample.sentKBps,
    inKBpsPerPlayer: avg(stats.map((s) => s.bytesIn)) / 1024 / elapsed,
    outKBpsPerPlayer: avg(stats.map((s) => s.bytesOut)) / 1024 / elapsed,
    fullShare: avg(stats.map((s) => s.fullStates / Math.max(1, s.fullStates + s.deltaStates))),
    fullRequests: stats.reduce((n, s) => n + s.fullRequests, 0),
    gapP95: pct(flat('stateGaps'), 0.95),
    gapMax: Math.max(0, ...flat('stateGaps')),
    pingAvg: avg(flat('pings')),
    pingMax: Math.max(0, ...flat('pings')),
    ackAvg: avg(flat('ackMs')),
    ackP95: pct(flat('ackMs'), 0.95),
    corrPerMin: flat('corrections').length / all.length / (elapsed / 60),
    corrP95: pct(flat('corrections'), 0.95),
    corrMax: Math.max(0, ...flat('corrections')),
    applyAvg: avg(flat('applyMs')),
    applyMax: Math.max(0, ...flat('applyMs')),
    botsCpuPerBot: ((botCpu.user + botCpu.system) / 1000 / (elapsed * 1000)) * 100 / all.length,
    lostPackets: proxy?.stats.lost ?? 0,
  };
  for (const bot of all) bot.client.leave();
  await sleep(300);
  await proxy?.close();
  await server.stop();
  return result;
}

const fmt = (v, d = 1) => (typeof v === 'number' ? v.toFixed(d) : v);

function print(rows) {
  console.table(
    rows.map((r) => ({
      замер: r.label,
      игроков: r.players,
      мир: r.scenario,
      'ping+': r.delay,
      потери: `${Math.round(r.loss * 100)}%`,
      'CPU серв %': fmt(r.serverCpu),
      'RSS МБ': fmt(r.serverRssMB, 0),
      'шаг ср/95/макс мс': `${fmt(r.stepAvg, 2)}/${fmt(r.stepP95, 2)}/${fmt(r.stepMax, 1)}`,
      'исх КБ/с': fmt(r.sentKBps),
      'игроку КБ/с': fmt(r.inKBpsPerPlayer, 2),
      'от игрока КБ/с': fmt(r.outKBpsPerPlayer, 2),
      'ping ср/макс': `${fmt(r.pingAvg, 0)}/${fmt(r.pingMax, 0)}`,
      'ввод ср/95 мс': `${fmt(r.ackAvg, 0)}/${fmt(r.ackP95, 0)}`,
      'интервал 95/макс мс': `${fmt(r.gapP95, 0)}/${fmt(r.gapMax, 0)}`,
      'поправки /мин, 95%/макс px': `${fmt(r.corrPerMin, 1)}, ${fmt(r.corrP95, 1)}/${fmt(r.corrMax, 0)}`,
      'запр. полного': r.fullRequests,
      'приём ср/макс мс': `${fmt(r.applyAvg, 2)}/${fmt(r.applyMax, 1)}`,
    })),
  );
}

/** Все замеры 16б. */
const PLAN = [
  { label: '1 игрок, пусто', players: 1 },
  { label: '8 игроков, пусто', players: 8 },
  { label: '8 игроков, все лимиты', players: 8, scenario: 'max' },
  { label: '4 комнаты × 8, все лимиты', rooms: 4, players: 8, scenario: 'max' },
  { label: '+100 мс', players: 8, scenario: 'crowd', delay: 100 },
  { label: '+200 мс', players: 8, scenario: 'crowd', delay: 200 },
  { label: '+300 мс', players: 8, scenario: 'crowd', delay: 300 },
  { label: '+100 мс, 2% потерь', players: 8, scenario: 'crowd', delay: 100, jitter: 20, loss: 0.02 },
  { label: '+200 мс, 5% потерь', players: 8, scenario: 'crowd', delay: 200, jitter: 40, loss: 0.05 },
];

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const rows = [];
  if (args[0] === 'one') {
    rows.push(
      await runOne({
        label: 'замер',
        rooms: Number(arg('rooms', 1)),
        players: Number(arg('players', 8)),
        scenario: arg('scenario', null),
        delay: Number(arg('delay', 0)),
        jitter: Number(arg('jitter', 0)),
        loss: Number(arg('loss', 0)),
        seconds: Number(arg('seconds', 45)),
        turn: Number(arg('turn', 2)),
      }),
    );
  } else {
    const seconds = Number(arg('seconds', 45));
    for (const plan of PLAN) {
      console.log(`… ${plan.label}`);
      rows.push(await runOne({ ...plan, seconds }));
    }
  }
  print(rows);
  if (args.includes('--json')) console.log(JSON.stringify(rows));
  process.exit(0);
}

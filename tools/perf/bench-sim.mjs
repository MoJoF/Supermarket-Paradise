// Этап 16а: замер симуляции (один шаг Game.update) по сценариям docs/PERFORMANCE_BUDGET §13.1.
// Тот же код мира выполняет сервер комнаты (20 шагов в секунду), поэтому замер относится и к нему.
//
//   node --expose-gc tools/perf/bench-sim.mjs            все сценарии
//   node --expose-gc tools/perf/bench-sim.mjs crowd max  выбранные
//   node --expose-gc tools/perf/bench-sim.mjs long 30    долгая сессия: 30 игровых дней, память по дням

import { performance } from 'node:perf_hooks';
import { Game } from '../../client/src/game/game.js';
import { GAME_CONFIG } from '../../client/src/core/config.js';
import { SCENARIOS, boxCount, equipmentCount, hireStaff, placePlayer, seededRng, stockShelves } from './stress.mjs';

const DT = 1 / GAME_CONFIG.simulationHz;
const IDLE = { move: { x: 0, y: 0 } };
const WARMUP_STEPS = 60 * GAME_CONFIG.simulationHz; // минута игры: покупатели успевают зайти
const MEASURE_STEPS = 60 * GAME_CONFIG.simulationHz;

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
const heap = () => {
  globalThis.gc?.();
  return process.memoryUsage().heapUsed;
};

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function measure(name) {
  const scenario = SCENARIOS[name];
  const game = new Game({ rng: seededRng(7) });
  scenario.setup(game);
  placePlayer(game, scenario);
  for (let i = 0; i < WARMUP_STEPS; i += 1) game.update(DT, IDLE);
  const heapBefore = heap();
  const times = [];
  let peakInside = 0;
  for (let i = 0; i < MEASURE_STEPS; i += 1) {
    const t0 = performance.now();
    game.update(DT, IDLE);
    times.push(performance.now() - t0);
    peakInside = Math.max(peakInside, game.customers.insideCount);
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    scenario: name,
    label: scenario.label,
    avgMs: avg.toFixed(3),
    p95Ms: percentile(times, 0.95).toFixed(3),
    maxMs: times[times.length - 1].toFixed(3),
    customers: game.customers.activeCount,
    inside: peakInside,
    staff: game.staff.members.length,
    equipment: equipmentCount(game),
    boxes: boxCount(game),
    heapMB: mb(heapBefore),
    heapGrowMB: mb(heap() - heapBefore),
  };
}

/** Долгая сессия: дни подряд без игрока (по одному сотруднику на должность, полки пополняются утром), память после сборки мусора. */
function longSession(days) {
  const game = new Game({ rng: seededRng(11) });
  hireStaff(game, 1);
  const rows = [];
  const start = heap();
  const t0 = performance.now();
  let steps = 0;
  const step = () => {
    game.update(DT, IDLE);
    steps += 1;
  };
  for (let d = 0; d < days && !game.defeat; d += 1) {
    game.ledger.balanceCents = Math.max(game.ledger.balanceCents, 100_000_00); // аренда не прерывает замер
    stockShelves(game);
    game.startWorkDay();
    let guard = 0;
    // До 22:00 и пока внутри есть покупатели; затем «Закончить день» и 5 с итогов.
    while (guard < 400_000 && !(game.day.afterHours && game.endWorkDay().ok)) {
      step();
      guard += 1;
    }
    while (game.day.phase === 'summary') step();
    rows.push({
      day: game.day.day - 1,
      heapMB: mb(heap()),
      served: game.stats.customersServed,
      customers: game.customers.nextId - 1,
      ids: game.objectIds.next ?? '',
      commands: game.commandResults.size + game.processedCommands.size,
      stuck: guard >= 400_000 ? 'да' : '',
    });
  }
  console.table(rows);
  const seconds = (performance.now() - t0) / 1000;
  console.log(`Шагов: ${steps} (${(steps / GAME_CONFIG.simulationHz / 3600).toFixed(1)} ч игры), ${seconds.toFixed(1)} с, ${((seconds * 1000) / steps).toFixed(3)} мс/шаг`);
  console.log(`Память: в начале ${mb(start)} МБ, в конце ${mb(heap())} МБ`);
}

const args = process.argv.slice(2);
if (!globalThis.gc) console.log('Подсказка: node --expose-gc — точнее замер памяти.');
if (args[0] === 'long') {
  longSession(Number(args[1] ?? 10));
} else {
  const names = args.length ? args : Object.keys(SCENARIOS);
  console.table(names.map(measure));
}

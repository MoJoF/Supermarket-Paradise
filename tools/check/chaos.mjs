// Этап 16д (S16д-2а): хаос-бот — случайные команды компьютера, случайные нажатия игрока, строительство,
// сохранение и загрузка посреди дня. После каждой игровой минуты — проверки (инварианты). Инструмент разработки.
//   node tools/check/chaos.mjs [--seeds 20] [--days 5] [--out process/16d_chaos]
// Нашёл нарушение — пишет его с последними действиями в <out>/chaos.json, код выхода 1.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { GAME_CONFIG } from '../../client/src/core/config.js';
import { executeCommand } from '../../client/src/game/commands.js';
import { PRODUCTS } from '../../client/src/game/data/products.js';
import { ROLES } from '../../client/src/game/staff/roles.js';
import { EQUIPMENT_TYPES } from '../../client/src/game/world/equipment-catalog.js';
import { buildInteract, buildRedo, buildSell, buildUndo } from '../../client/src/game/building/build-mode.js';
import { MAX_BOXES, boxesInWorld } from '../../client/src/game/economy/orders.js';
import { REPUTATION_MAX, REPUTATION_MIN } from '../../client/src/game/reputation/reputation.js';
import { restoreGame, serializeGame, validateSave } from '../../client/src/game/save/save-format.js';
import { seededRng } from '../perf/stress.mjs';
import { checkoutSpot } from '../../client/src/game/customers/customers.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DT = 1 / GAME_CONFIG.simulationHz;
const STEPS_PER_MINUTE = Math.round(GAME_CONFIG.simulationHz); // 1 игровая минута = 1 с
/** После 22:00 магазин должен опустеть за это число шагов (с кассиром-ботом); иначе — «день не заканчивается». */
const AFTER_HOURS_STEPS = 20 * 60 * 20;
const STATES = new Set(['outside', 'entering', 'shopping', 'to-shelf', 'browsing', 'to-checkout', 'queued', 'at-register', 'leaving', 'exiting', 'gone', 'fleeing', 'stealing', 'escaping', 'thief-decide', 'thief-to-shelf']);
const BUILD_TYPES = Object.keys(EQUIPMENT_TYPES).filter((t) => EQUIPMENT_TYPES[t].cost > 0);
const ROLE_IDS = Object.keys(ROLES);

class Chaos {
  constructor(seed) {
    this.seed = seed;
    this.rng = seededRng(seed * 7919 + 13);
    this.game = new Game({ rng: seededRng(seed) });
    if (this.rng() < 0.5) this.game.balanceCents = Math.floor(this.rng() * 50_000_00);
    this.log = [];
    this.n = 0;
    this.saves = 0;
    this.actions = 0;
    /** Итоги команд: действие → { ok, refused }. */
    this.stats = {};
  }

  count(action, ok) {
    const s = (this.stats[action] ??= { ok: 0, refused: 0 });
    s[ok ? 'ok' : 'refused'] += 1;
  }

  pick(list) {
    return list[Math.floor(this.rng() * list.length)];
  }
  int(max) {
    return Math.floor(this.rng() * max);
  }
  note(text) {
    this.log.push(`d${this.game.day.day} ${Math.floor(this.game.day.minutes / 60)}:${String(Math.floor(this.game.day.minutes % 60)).padStart(2, '0')} ${text}`);
    if (this.log.length > 30) this.log.shift();
  }

  cmd(action, payload = {}) {
    const g = this.game;
    if (!g.computerOpen && !g.build) g.openComputer();
    this.n += 1;
    const r = executeCommand(g, 'local', { commandId: `x${this.n}`, action, payload });
    this.note(`${action} ${JSON.stringify(payload)} → ${r.ok ? 'ok' : r.reason}`);
    this.count(action, r.ok);
    return r;
  }

  /** Случайное действие компьютера (в том числе заведомо неверное). */
  computerAction() {
    const g = this.game;
    const product = this.pick(PRODUCTS).id;
    const member = g.staff.members.length ? this.pick(g.staff.members).id : 'staff-999999';
    const actions = [
      () => this.cmd('order.place', { lines: [{ productId: product, boxes: this.int(6) - 1 }, { productId: this.pick(PRODUCTS).id, boxes: this.int(4) }] }),
      () => this.cmd('price.set', { productId: product, cents: this.int(5000) - 100 }),
      () => this.cmd('price.percent', { productIds: [product], percent: this.int(400) - 20 }),
      () => this.cmd('discount.apply', { productId: product, percent: this.pick([5, 10, 25, 50, 0, 60, -5]) }),
      () => this.cmd('discount.cancel', { productId: product }),
      () => this.cmd('staff.hire', { role: this.pick(ROLE_IDS) }),
      () => this.cmd('staff.fire', { id: member }),
      () => this.cmd('staff.raise', { id: member }),
      () => this.cmd('staff.rename', { id: member, name: this.pick(['', 'Ира', 'очень-длинное-имя-сотрудника', '‮зло']) }),
      () => this.cmd('staff.role', { id: member, role: this.pick(ROLE_IDS) }),
      () => this.cmd('expansion.buy', { sceneId: this.pick(['hall', 'warehouse']) }),
      () => this.build(),
      () => g.closeComputer(),
    ];
    this.pick(actions)();
  }

  /** Строительство: купить, переставить, продать, отменить — в случайных клетках. */
  build() {
    const g = this.game;
    const sceneId = this.pick(['hall', 'warehouse']);
    const typeId = this.rng() < 0.5 ? this.pick(BUILD_TYPES) : null;
    const r = this.cmd('build.enter', { sceneId, typeId });
    if (!r.ok || !g.build) return;
    const scene = g.scenes.get(sceneId);
    const floor = () => {
      for (let k = 0; k < 40; k += 1) {
        const col = 1 + this.int(scene.map.cols - 2);
        const row = 1 + this.int(scene.map.rows - 2);
        if (!scene.map.isSolid(col, row)) return { col, row };
      }
      return { col: 1, row: 1 };
    };
    // Часть покупок — вплотную к кассам: там клетки кассира и покупателя (ошибка автоигры 16г).
    const nearCheckout = () => {
      const o = this.pick(scene.objects.filter((x) => EQUIPMENT_TYPES[x.type].kind === 'checkout'));
      return o ? { col: o.col - 2 + this.int(7), row: o.row - 2 + this.int(5) } : floor();
    };
    const onObject = () => {
      const o = this.pick(scene.objects);
      return o ? { col: o.col, row: o.row } : floor();
    };
    for (let i = 0; i < 1 + this.int(4); i += 1) {
      const what = this.int(10);
      // Покупка — несколько попыток в клетках пола; перестановка и продажа — по стоящему объекту.
      let res;
      if (what < 6) {
        const tries = g.build.typeId || g.build.held ? 15 : 1;
        for (let k = 0; k < tries && !res?.ok; k += 1) {
          g.build.cursor = g.build.typeId || g.build.held ? (this.rng() < 0.3 ? nearCheckout() : floor()) : onObject();
          res = buildInteract(g, g.build);
        }
      } else if (what < 8) {
        g.build.cursor = onObject();
        res = buildSell(g, g.build);
      } else if (what < 9) res = buildUndo(g, g.build);
      else res = buildRedo(g, g.build);
      const label = ['E', 'E', 'E', 'E', 'E', 'E', 'sell', 'sell', 'undo', 'redo'][what];
      this.count(`build.${label}${typeId ? '' : '-move'}`, Boolean(res?.ok));
      this.note(`  build ${label} ${typeId ?? 'move'} @${g.build?.cursor?.col},${g.build?.cursor?.row} → ${res?.ok ? 'ok' : res?.reason}`);
      if (!g.build) return;
    }
    if (this.rng() < 0.8) g.exitBuild();
  }

  /** Случайные нажатия игрока несколько шагов; иногда — перенос в случайную клетку пола. */
  playerAction() {
    const g = this.game;
    if (this.rng() < 0.3 && !g.build) {
      const scene = this.pick([...g.scenes.values()]);
      const object = this.rng() < 0.6 ? this.pick(scene.objects) : null;
      if (object) {
        // Под объектом: отсюда он в радиусе взаимодействия.
        const col = object.col + this.int(EQUIPMENT_TYPES[object.type].cols);
        const row = object.row + EQUIPMENT_TYPES[object.type].rows;
        if (!scene.map.isSolid(col, row)) {
          g.player.placeAtTile(scene.id, col, row);
          this.note(`player → ${scene.id} ${col},${row} у ${object.type}`);
        }
      }
      for (let i = 0; i < 20 && !object; i += 1) {
        const col = this.int(scene.map.cols);
        const row = this.int(scene.map.rows);
        if (!scene.map.isSolid(col, row)) {
          g.player.placeAtTile(scene.id, col, row);
          this.note(`player → ${scene.id} ${col},${row}`);
          break;
        }
      }
    }
    const intent = moveIntent({ x: this.int(3) - 1, y: this.int(3) - 1 });
    const key = this.int(6);
    if (key === 0) intent.interactPressed = intent.interactHeld = true;
    if (key === 1) intent.interactHeld = true;
    if (key === 2) intent.takePressed = intent.takeHeld = true;
    if (key === 3) intent.dropPressed = intent.dropHeld = true;
    if (key === 4) intent.switchDir = this.pick([-1, 1]);
    const steps = 1 + this.int(60);
    this.note(`player keys ${['E', 'E-hold', 'R', 'Q', 'switch', 'move'][key]} × ${steps}`);
    for (let i = 0; i < steps; i += 1) {
      this.step(intent);
      intent.interactPressed = intent.takePressed = intent.dropPressed = false;
      intent.switchDir = 0;
    }
  }

  /** Сохранить и загрузить посреди дня: загрузка повторяема, деньги не меняются. */
  saveLoad() {
    const g = this.game;
    const data = JSON.parse(JSON.stringify(serializeGame(g)));
    const loaded = restoreGame(data);
    const once = JSON.stringify(serializeGame(loaded));
    const twice = JSON.stringify(serializeGame(restoreGame(JSON.parse(once))));
    if (once !== twice) this.fail('сохранение → загрузка → сохранение даёт другое', firstDiff(once, twice));
    if (loaded.balanceCents !== g.balanceCents) this.fail('деньги изменились при загрузке', `${g.balanceCents} → ${loaded.balanceCents}`);
    this.game = loaded;
    this.saves += 1;
    this.note('save → load');
  }

  /** Кассир-бот: пока нет кассира, «игрок» сканирует по товару в секунду на каждой кассе. */
  cashier() {
    const g = this.game;
    if (g.staff.countRole('cashier') > 0) return;
    for (const o of g.hall.objects) if (EQUIPMENT_TYPES[o.type].kind === 'checkout') g.customers.scan(g, o.id);
  }

  step(intent = moveIntent({ x: 0, y: 0 })) {
    this.game.update(DT, intent);
  }

  fail(what, detail = '') {
    throw Object.assign(new Error(what), { chaos: { what, detail: String(detail).slice(0, 600) } });
  }

  /** Проверки состояния. */
  check() {
    const g = this.game;
    try {
      validateSave(JSON.parse(JSON.stringify(serializeGame(g))));
    } catch (error) {
      this.fail('состояние не проходит проверку сохранения', error.message);
    }
    if (!Number.isInteger(g.balanceCents)) this.fail('баланс не целый', g.balanceCents);
    if (g.balanceCents < 0) this.fail('баланс отрицательный', g.balanceCents);
    if (!(g.reputation >= REPUTATION_MIN && g.reputation <= REPUTATION_MAX)) this.fail('репутация вне 0–100', g.reputation);
    if (boxesInWorld(g) > MAX_BOXES) this.fail('коробок больше лимита', boxesInWorld(g));
    const agents = [...g.sessionList.map((s) => s.player), ...g.staff.members, ...g.customers.customers];
    for (const a of agents) if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) this.fail('координаты не числа', JSON.stringify({ id: a.id, x: a.x, y: a.y }));
    for (const c of g.customers.customers) if (!STATES.has(c.state)) this.fail('неизвестное состояние покупателя', c.state);
    const ids = new Set(g.customers.customers.map((c) => c.id));
    const queued = new Set();
    for (const [checkoutId, queue] of g.customers.queues) {
      for (const id of queue) {
        if (!ids.has(id)) this.fail('в очереди несуществующий покупатель', `${checkoutId} ${id}`);
        if (queued.has(id)) this.fail('покупатель в двух очередях', id);
        queued.add(id);
      }
    }
    // У каждой кассы клетки кассира и покупателя — свободный пол (иначе очередь встанет навсегда).
    for (const o of g.hall.objects) {
      if (EQUIPMENT_TYPES[o.type].kind !== 'checkout') continue;
      for (const spot of ['cashierSpot', 'customerSpot']) {
        const t = checkoutSpot(o, spot);
        if (g.hall.map.isSolid(t.col, t.row)) this.fail('клетка у кассы занята', `${o.id} ${spot} ${t.col},${t.row}`);
      }
    }
    for (const scene of g.scenes.values()) {
      for (const item of scene.items ?? []) {
        const tile = { col: Math.floor(item.x / 32), row: Math.floor(item.y / 32) };
        if (!scene.map.inBounds(tile.col, tile.row)) this.fail('предмет за пределами сцены', `${scene.id} ${item.id} ${item.x},${item.y}`);
      }
    }
  }

  /** Один рабочий день с хаосом; конец дня — когда можно. */
  day() {
    const g0 = this.game;
    if (g0.day.phase === 'closed') this.cmd('day.toggle');
    let afterHours = 0;
    let minute = 0;
    while (!this.game.defeat) {
      const g = this.game;
      if (g.day.phase === 'summary') {
        this.step();
        continue;
      }
      if (g.day.phase === 'closed') return 'next';
      // Действие раз в несколько игровых минут.
      if (this.rng() < 0.02) {
        this.actions += 1;
        const what = this.rng();
        if (what < 0.45) this.computerAction();
        else if (what < 0.9) this.playerAction();
        else this.saveLoad();
      }
      this.step();
      minute += 1;
      if (minute % STEPS_PER_MINUTE === 0) {
        this.cashier();
        this.check();
      }
      if (this.game.day.afterHours) {
        afterHours += 1;
        if (this.game.customersInside === 0) {
          // Хаос проверяет механику, а не экономику: обычно бот докладывает денег на аренду и зарплаты.
          const need = this.game.rentCents + this.game.staff.members.reduce((s, m) => s + m.salaryCents, 0);
          if (this.game.balanceCents < need && this.rng() < 0.85) {
            this.game.balanceCents = need + this.int(5000_00);
            this.note('пополнение денег');
          }
          const r = this.cmd('day.toggle');
          if (!r.ok) this.fail('день не закрывается при пустом магазине', r.reason);
        }
        if (afterHours > AFTER_HOURS_STEPS) {
          const c = this.game.customers.customers;
          const states = {};
          for (const x of c) states[x.state] = (states[x.state] ?? 0) + 1;
          const checkouts = this.game.hall.objects.filter((o) => EQUIPMENT_TYPES[o.type].kind === 'checkout').length;
          // Касс нет — покупатель ждёт бесконечно (docs/14 §7.1): это правило, а не ошибка; бот ставит кассу.
          if (checkouts === 0) {
            this.note('касс нет — покупатели ждут (docs/14 §7.1); ставлю кассу');
            this.rescueCheckout();
            afterHours = 0;
            continue;
          }
          this.fail('после 22:00 магазин не пустеет', JSON.stringify({ inside: this.game.customersInside, states, checkouts }));
        }
      }
    }
    return 'defeat';
  }

  rescueCheckout() {
    const g = this.game;
    g.balanceCents += 10_000_00;
    if (!g.computerOpen) g.openComputer();
    g.enterBuild('hall', 'checkout');
    for (let row = 3; row < g.hall.map.rows && g.build; row += 1) {
      for (let col = 2; col < g.hall.map.cols; col += 1) {
        g.build.cursor = { col, row };
        if (buildInteract(g, g.build).ok) {
          g.exitBuild();
          break;
        }
      }
    }
    g.exitBuild?.();
    g.closeComputer();
  }
}

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  return `…${a.slice(Math.max(0, i - 120), i + 120)}… ≠ …${b.slice(Math.max(0, i - 120), i + 120)}…`;
}

export function runChaos(seed, days) {
  const bot = new Chaos(seed);
  const result = { seed, days: 0, actions: 0, saves: 0, defeat: false, problem: null };
  try {
    for (let d = 0; d < days; d += 1) {
      const r = bot.day();
      result.days += 1;
      if (r === 'defeat') {
        result.defeat = true;
        break;
      }
    }
  } catch (error) {
    result.problem = error.chaos ?? { what: 'исключение', detail: String(error.stack).slice(0, 1200) };
    result.log = bot.log;
  }
  result.actions = bot.actions;
  result.saves = bot.saves;
  result.stats = bot.stats;
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const seeds = Number(option('seeds', 20));
  const days = Number(option('days', 5));
  const first = Number(option('from', 1));
  const out = resolve(ROOT, option('out', 'process/16d_chaos'));
  mkdirSync(out, { recursive: true });
  const results = [];
  const started = Date.now();
  for (let seed = first; seed < first + seeds; seed += 1) {
    const r = runChaos(seed, days);
    results.push(r);
    console.log(`#${seed}: ${r.days} дн., действий ${r.actions}, сохранений ${r.saves}${r.defeat ? ', поражение' : ''}${r.problem ? ` — ПРОБЛЕМА: ${r.problem.what}: ${r.problem.detail.split('\n')[0]}` : ''}`);
  }
  writeFileSync(join(out, 'chaos.json'), JSON.stringify(results, null, 1));
  const bad = results.filter((r) => r.problem);
  const total = {};
  for (const r of results) for (const [k, v] of Object.entries(r.stats ?? {})) {
    total[k] ??= { ok: 0, refused: 0 };
    total[k].ok += v.ok;
    total[k].refused += v.refused;
  }
  console.table(total);
  console.log(`Сидов: ${results.length}, проблем: ${bad.length}; ${Math.round((Date.now() - started) / 1000)} с`);
  process.exitCode = bad.length ? 1 : 0;
}

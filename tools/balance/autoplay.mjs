// Этап 16г: автоигра для проверки баланса (решения пользователя S16г-1а, 2а, 3а).
// Инструмент разработки: не входит в игру. Значения игры не меняет — только играет и записывает итоги дней.
//
//   node tools/balance/autoplay.mjs [стратегии] [--days 30] [--runs 5] [--out process/16g_balance]
//   стратегии: cautious, greedy, growth, idle (по умолчанию — все)
//
// Как играет бот (S16г-1а): всё, что игрок делает за компьютером, — настоящими командами игры (executeCommand:
// цены, заказ, найм, расширение, «Купить и поставить» + постановка в режиме строительства). Покупатели, касса,
// зарплаты, аренда, репутация, воры и грязь — обычная симуляция. Упрощено только перемещение: бот выкладывает
// товар из коробок на полки сразу (той же функцией, что и E у полки) и сразу выбрасывает пустые коробки
// в мусорку (+$8, как у игрока). Пока кассира нет, на кассе стоит сам игрок: сканирует 1 товар в секунду —
// как кассир со 100% эффективности (SCAN_SECONDS). Пятна в зале игрок-бот моет шваброй раз в 30 игровых минут
// (сразу, removeDirt — как швабра), пока нет уборщика; без этого репутация уходит в 0 за 2 дня (прогон no-clean).
//
// Настройки стратегий ниже — параметры бота, а не игры (ВРЕМЕННО, для отчёта).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../../client/src/game/game.js';
import { GAME_CONFIG } from '../../client/src/core/config.js';
import { executeCommand } from '../../client/src/game/commands.js';
import { PRODUCTS } from '../../client/src/game/data/products.js';
import { EMPTY_BOX_REWARD_CENTS } from '../../client/src/game/items/floor-items.js';
import { BOX_CAPACITY, stockToSlot } from '../../client/src/game/items/stock.js';
import { SHELF_SLOT_CAPACITY, EQUIPMENT_TYPES } from '../../client/src/game/world/equipment-catalog.js';
import { buildInteract } from '../../client/src/game/building/build-mode.js';
import { EXPANSION_COST_CENTS } from '../../client/src/game/building/expansion.js';
import { ROLES, hireCostCents } from '../../client/src/game/staff/roles.js';
import { SCAN_SECONDS } from '../../client/src/game/staff/staff.js';
import { MAX_ORDER_BOXES } from '../../client/src/game/economy/orders.js';
import { dirtOf, removeDirt } from '../../client/src/game/cleaning/dirt.js';
import { seededRng } from '../perf/stress.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DT = 1 / GAME_CONFIG.simulationHz;
const IDLE = { move: { x: 0, y: 0 } };
/** Предел шагов на день (рабочий день ≈ 17 тыс. шагов): больше — день «застрял», прогон идёт дальше. */
const MAX_DAY_STEPS = 100_000;

const byPrice = [...PRODUCTS].sort((a, b) => a.purchasePriceCents - b.purchasePriceCents).map((p) => p.id);

/** Стратегии (S16г-2а). Параметры — бота, ВРЕМЕННО. */
export const STRATEGIES = {
  cautious: {
    label: 'Осторожная',
    text: 'наценка 130%, 12 самых дешёвых товаров, без найма и строительства, игрок на кассе',
    markup: 130,
    assortment: byPrice.slice(0, 12),
    trade: true,
  },
  greedy: {
    label: 'Жадная',
    text: 'наценка 200% (наибольшая, при которой покупают), 12 самых дорогих товаров, без найма, игрок на кассе',
    markup: 200,
    assortment: byPrice.slice(-12),
    trade: true,
  },
  growth: {
    label: 'Развитие',
    text: 'наценка 150%, все 22 товара; кассир, охранник, уборщик; новые стеллажи и расширения зала, когда хватает денег',
    markup: 150,
    assortment: PRODUCTS.map((p) => p.id),
    trade: true,
    hire: ['cashier', 'guard', 'cleaner'],
    shelves: true,
    expansions: 4,
  },
  // Дополнительный прогон (не из четырёх стратегий): «Осторожная» без уборки — сколько стоит грязь.
  'no-clean': {
    label: 'Осторожная без уборки',
    text: 'как «Осторожная», но игрок не моет пол',
    markup: 130,
    assortment: byPrice.slice(0, 12),
    trade: true,
    noClean: true,
  },
  idle: {
    label: 'Бездействие',
    text: 'магазин открывается каждый день, товар не заказывается',
    markup: null,
    assortment: [],
    trade: false,
  },
};

/** Сколько держать товара каждого вида: полки + столько же в коробках (ВРЕМЕННО, параметр бота). */
const STOCK_FACTOR = 2;
/** Когда бот выкладывает товар и проверяет заказ: каждые N игровых минут. ВРЕМЕННО. */
const RESTOCK_EVERY_MINUTES = 30;
/** Резерв денег, который бот не тратит: аренда и зарплаты завтра + запас. ВРЕМЕННО. */
const RESERVE_EXTRA_CENTS = 200_00;

class Bot {
  constructor(game, strategy) {
    this.game = game;
    this.s = strategy;
    this.commandNo = 0;
    this.scanTimer = 0;
    this.restockAt = 0;
    this.refused = new Map();
  }

  /** Команда как с компьютера. Компьютер открыт на время команды. */
  cmd(action, payload = {}) {
    const g = this.game;
    const wasOpen = g.computerOpen || Boolean(g.build);
    if (!wasOpen) g.openComputer();
    this.commandNo += 1;
    const result = executeCommand(g, g.focusId, { commandId: `bot-${this.commandNo}`, action, payload });
    if (!wasOpen && g.computerOpen) g.closeComputer();
    if (!result.ok) this.refused.set(`${action}: ${result.reason}`, (this.refused.get(`${action}: ${result.reason}`) ?? 0) + 1);
    return result;
  }

  reserveCents() {
    const g = this.game;
    const salaries = g.staff.members.reduce((s, m) => s + m.salaryCents, 0);
    return g.rentCents + salaries + RESERVE_EXTRA_CENTS;
  }

  canSpend(cents) {
    return this.game.balanceCents - cents >= this.reserveCents();
  }

  hallShelves() {
    return this.game.hall.objects.filter((o) => o.slots && EQUIPMENT_TYPES[o.type].kind === 'shelf');
  }

  /** Какой товар в каком слоте: ассортимент по кругу. */
  slotPlan() {
    const plan = [];
    let i = 0;
    for (const shelf of this.hallShelves()) {
      shelf.slots.forEach((slot, index) => {
        if (this.s.assortment.length === 0) return;
        plan.push({ shelf, index, productId: this.s.assortment[i % this.s.assortment.length] });
        i += 1;
      });
    }
    return plan;
  }

  /** Все коробки с товаром: пол и улица, складские стеллажи. */
  *boxes() {
    for (const scene of this.game.scenes.values()) {
      for (const item of scene.items ?? []) if (item.kind === 'box') yield { scene, box: item, rack: null };
      for (const o of scene.objects) {
        if (!o.cells) continue;
        for (let c = 0; c < o.cells.length; c += 1) if (o.cells[c]) yield { scene, box: o.cells[c], rack: { o, c } };
      }
    }
  }

  /** Выложить товар (как E у полки) и выбросить пустые коробки (как E у мусорки, +$8). */
  restock() {
    for (const { shelf, index, productId } of this.slotPlan()) {
      for (const { box } of this.boxes()) {
        if (shelf.slots[index].count >= SHELF_SLOT_CAPACITY) break;
        if (box.productId === productId && box.count > 0) stockToSlot(shelf, index, box);
      }
    }
    for (const { scene, box, rack } of [...this.boxes()]) {
      if (box.count > 0) continue;
      if (rack) rack.o.cells[rack.c] = null;
      else scene.items.splice(scene.items.indexOf(box), 1);
      this.game.applyMoney('boxes', EMPTY_BOX_REWARD_CENTS);
    }
  }

  /** Заказ до запаса STOCK_FACTOR × место на полках, пока хватает денег сверх резерва. */
  order() {
    const g = this.game;
    const need = new Map();
    for (const { productId } of this.slotPlan()) need.set(productId, (need.get(productId) ?? 0) + SHELF_SLOT_CAPACITY * STOCK_FACTOR);
    const have = new Map();
    for (const shelf of this.hallShelves()) for (const slot of shelf.slots) if (slot.productId) have.set(slot.productId, (have.get(slot.productId) ?? 0) + slot.count);
    for (const { box } of this.boxes()) if (box.productId) have.set(box.productId, (have.get(box.productId) ?? 0) + box.count);
    const lines = [];
    let total = 0;
    for (const [productId, units] of need) {
      const missing = units - (have.get(productId) ?? 0);
      if (missing <= 0) continue;
      let boxes = Math.min(MAX_ORDER_BOXES, Math.ceil(missing / BOX_CAPACITY));
      const boxCost = g.market.purchasePrice(productId) * BOX_CAPACITY;
      while (boxes > 0 && !this.canSpend(total + boxes * boxCost)) boxes -= 1;
      if (boxes === 0) continue;
      lines.push({ productId, boxes });
      total += boxes * boxCost;
    }
    if (lines.length) this.cmd('order.place', { lines });
  }

  prices() {
    if (this.s.markup === null) return;
    this.cmd('price.percent', { productIds: this.s.assortment, percent: this.s.markup });
  }

  hire() {
    for (const role of this.s.hire ?? []) {
      if (this.game.staff.countRole(role) > 0) continue;
      if (!this.canSpend(hireCostCents(role) + ROLES[role].salaryCents * 3)) return; // по очереди: сначала кассир
      this.cmd('staff.hire', { role });
    }
  }

  /** Стеллаж: «Купить и поставить», затем E в свободной клетке (ряды через ряд, как в tools/perf/stress.mjs). */
  buyShelf() {
    const g = this.game;
    if (!this.canSpend(EQUIPMENT_TYPES['shelf-small'].cost * 100)) return false;
    if (!this.cmd('build.enter', { sceneId: 'hall', typeId: 'shelf-small' }).ok) return false;
    const build = g.build;
    const scene = g.hall;
    let placed = false;
    for (let row = 5; row < scene.map.rows - 3 && !placed; row += 3) {
      for (const col of [3, 7, 11, 15]) {
        build.cursor = { col, row };
        if (buildInteract(g, build).ok) {
          placed = true;
          break;
        }
      }
    }
    g.exitBuild();
    g.closeComputer();
    return placed;
  }

  develop() {
    const s = this.s;
    if (s.shelves) {
      // Стеллажей — чтобы у каждого товара был слот, потом по одному в день (до 2 слотов на товар).
      const slots = this.hallShelves().reduce((n, o) => n + o.slots.length, 0);
      if (slots < s.assortment.length * 2) this.buyShelf();
    }
    if (s.expansions && this.game.expansionsBy.hall < s.expansions && this.canSpend(EXPANSION_COST_CENTS * 2)) {
      this.cmd('expansion.buy', { sceneId: 'hall' });
    }
  }

  /** Утро: цены, найм, развитие, заказ, выкладка, открыть магазин. */
  morning() {
    if (this.s.trade) {
      // Сначала товар на полки, на оставшиеся деньги — развитие (так играл бы осторожный игрок).
      this.prices();
      this.order();
      this.restock();
      this.develop();
      this.hire();
      this.order();
      this.restock();
    }
    this.cmd('day.toggle');
    this.restockAt = this.game.day.minutes + RESTOCK_EVERY_MINUTES;
  }

  /** Каждый шаг рабочего дня. */
  tick(dt) {
    const g = this.game;
    if (this.s.trade && g.day.minutes >= this.restockAt) {
      this.restock();
      this.order();
      this.restock();
      if (!this.s.noClean && g.staff.countRole('cleaner') === 0) for (const spot of [...dirtOf(g.hall)]) removeDirt(g.hall, spot.id);
      this.restockAt += RESTOCK_EVERY_MINUTES;
    }
    // Игрок на кассе, пока нет кассира.
    if (g.staff.countRole('cashier') === 0) {
      this.scanTimer += dt;
      if (this.scanTimer >= SCAN_SECONDS) {
        this.scanTimer = 0;
        const checkout = g.hall.objects.find((o) => o.type === 'checkout');
        if (checkout) g.customers.scan(g, checkout.id);
      }
    }
  }
}

/** Один прогон: days дней или до поражения. */
export function playRun(strategyId, seed, days) {
  const strategy = STRATEGIES[strategyId];
  const game = new Game({ rng: seededRng(seed) });
  const bot = new Bot(game, strategy);
  // Причины изменения репутации за день: ежечасные штрафы и «нет товара» в конце дня (только запись).
  let rep = { queue: 0, dirt: 0, price: 0, missing: 0, recovery: 0 };
  const repUpdate = game.rep.update.bind(game.rep);
  game.rep.update = (...a) => {
    const r = repUpdate(...a);
    if (r) rep[r.reason] += r.amount;
    return r;
  };
  const repEndDay = game.rep.endDay.bind(game.rep);
  game.rep.endDay = (...a) => {
    const r = repEndDay(...a);
    rep.missing += r.missingAmount;
    rep.recovery += r.recovery;
    return r;
  };
  const rows = [];
  for (let d = 0; d < days && !game.defeat; d += 1) {
    const balanceStart = game.balanceCents;
    bot.morning();
    let guard = 0;
    while (guard < MAX_DAY_STEPS) {
      game.update(DT, IDLE);
      bot.tick(DT);
      guard += 1;
      if (game.day.afterHours && game.customersInside === 0) break;
    }
    const plan = { ...game.customers.plan };
    const end = game.endWorkDay();
    const history = game.stats.history.at(-1);
    rows.push({
      day: game.day.day,
      balanceStart,
      revenue: history?.revenueCents ?? 0,
      expenses: history?.expensesCents ?? 0,
      profit: history?.profitCents ?? 0,
      planned: plan.total,
      served: plan.served,
      leftEmpty: plan.leftEmpty,
      reputation: game.reputation,
      level: game.progression.level,
      staff: game.staff.members.length,
      shelves: bot.hallShelves().length,
      expansions: game.expansionsBy.hall,
      stuck: guard >= MAX_DAY_STEPS || !end.ok,
      defeat: Boolean(game.defeat),
      rep,
      thieves: game.customers.customers.filter((c) => c.thief).length,
    });
    rep = { queue: 0, dirt: 0, price: 0, missing: 0, recovery: 0 };
    while (game.day.phase === 'summary') game.update(DT, IDLE);
    rows.at(-1).balanceEnd = game.balanceCents; // после зарплат следующего утра
  }
  return { strategy: strategyId, seed, rows, defeatDay: game.defeat?.day ?? null, refused: Object.fromEntries(bot.refused) };
}

// ---------------------------------------------------------------- запуск из командной строки

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const days = Number(option('days', 30));
  const runs = Number(option('runs', 5));
  const out = resolve(ROOT, option('out', 'process/16g_balance'));
  const names = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const chosen = names.length ? names : Object.keys(STRATEGIES);
  mkdirSync(out, { recursive: true });
  for (const id of chosen) {
    const t0 = Date.now();
    const results = [];
    for (let seed = 1; seed <= runs; seed += 1) {
      results.push(playRun(id, seed, days));
      const last = results.at(-1);
      console.log(`${id} #${seed}: ${last.rows.length} дн., баланс $${((last.rows.at(-1)?.balanceEnd ?? 0) / 100).toFixed(0)}${last.defeatDay ? `, поражение на день ${last.defeatDay}` : ''}`);
    }
    writeFileSync(join(out, `${id}.json`), JSON.stringify({ strategy: id, label: STRATEGIES[id].label, text: STRATEGIES[id].text, days, results }, null, 1));
    console.log(`${id}: ${Math.round((Date.now() - t0) / 1000)} с`);
  }
}

// Покупатели (этап 8, docs/05 §2–8, docs/04 §6–12). Чистая логика без DOM и Canvas.
//
// Жизнь покупателя: появляется на тротуаре → входит через первый выход → обходит нужные стеллажи
// в случайном порядке и берёт товар (FIFO) → нет товара: уведомление, пропуск → перед кассой ещё раз
// проверяет пропущенные товары, если их выставили (пользователь 2026-12-07) → самая короткая очередь
// (при равенстве — случайная), очередь не меняет → игрок сканирует товары, оплата → выход через второй
// выход мимо ворот. Ничего не нашёл — уходит без покупки, в план не засчитывается (пользователь).
// Покупатели не телепортируются, обходят стены и оборудование; игроки и покупатели друг другу не мешают.
// Нет пути — ждёт и периодически ищет снова (docs/05 §4).
//
// ВРЕМЕННО (не задано в docs): список покупок — 1–5 разных товаров по 1 шт. из всех; при скидках один
// товар списка — случайный скидочный (пользователь: «пока не знаю»). Время у стеллажа — 1 с,
// повторный поиск пути — раз в 1 с. Если товар не выставлен нигде, покупатель идёт к случайному стеллажу
// его категории и там обнаруживает отсутствие.
//
// Воры (этап 10а, docs/05 §9) — те же покупатели с флагом thief и своими состояниями:
// thief-decide → thief-to-shelf → stealing → fleeing (к выходу мимо ворот) → escaping (по тротуару прочь).
// Константы и подбор брошенного товара — security/theft.js.

import { PLAYER_CONFIG } from '../../core/config.js';
import { PRODUCTS, canSellOn, getProduct } from '../data/products.js';
import { EQUIPMENT_TYPES, objectTiles } from '../world/equipment-catalog.js';
import { TILE } from '../world/tile-map.js';
import { removeFromSlot } from '../items/stock.js';
import { sellItems } from '../economy/sales.js';
import { DAY_END_MINUTES, DAY_START_MINUTES } from '../economy/day-cycle.js';
import { facingFromVector } from '../player/walk-animation.js';
import { placeAt, tileOf, walkTo } from '../npc/walker.js';
import { MAX_CUSTOMERS_INSIDE, areaMultiplier, arrivalSchedule, dailyPlanParts, groupMax, groupTimes } from './flow.js';
import {
  ALARM_SECONDS,
  SCATTER_RADIUS,
  SPOT_RADIUS,
  STEAL_MAX,
  STEAL_MIN,
  STEAL_SECONDS,
  THIEF_CHANCE,
  THIEF_FLEE_SPEED,
  createGoods,
  isDetainable,
} from '../security/theft.js';
import { dropItem } from '../items/floor-items.js';
import { DIRT_CHANCE, DIRT_DELAY_MAX, addDirt, canDirty } from '../cleaning/dirt.js';
import { hasHallSlot } from '../reputation/reputation.js';

/** 80% скорости игрока (пользователь 2026-12-07, как у сотрудников в docs/06). */
export const CUSTOMER_SPEED = PLAYER_CONFIG.speed * 0.8;
export const BROWSE_SECONDS = 1;
export { REPATH_SECONDS, tileOf } from '../npc/walker.js';
export const LIST_MIN = 1;
export const LIST_MAX = 5;

/** Внешность: 10 персонажей из листов ходьбы (docs/05 §7: выбирается случайно). */
export const CUSTOMER_SKINS = Object.freeze([
  ...[0, 1, 2, 3, 4].map((index) => ({ sheet: 'male', index })),
  ...[0, 1, 2, 3, 4].map((index) => ({ sheet: 'female', index })),
]);

const key = (col, row) => `${col},${row}`;
const toTiles = (list) => list.map(([col, row]) => ({ col, row }));

/** Список покупок: 1–5 разных товаров; при скидках один из них — случайный скидочный. ВРЕМЕННО. */
export function createShoppingList(rng, discountedIds = []) {
  const count = LIST_MIN + Math.floor(rng() * (LIST_MAX - LIST_MIN + 1));
  const pool = PRODUCTS.map((p) => p.id);
  const list = [];
  while (list.length < count && pool.length > 0) list.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  if (discountedIds.length > 0 && !list.some((id) => discountedIds.includes(id))) {
    list[Math.floor(rng() * list.length)] = discountedIds[Math.floor(rng() * discountedIds.length)];
  }
  return list;
}

/** Площадь зоны покупателей, м²: клетки пола зала без улицы и проёмов (1 клетка = 1 м², пользователь). */
export function customerAreaM2(scene) {
  const routes = scene.customerRoutes;
  const openings = new Set([...(routes?.entrance ?? []), ...(routes?.exit ?? [])].map(([c, r]) => key(c, r)));
  let area = 0;
  for (let row = 0; row < scene.map.rows; row += 1) {
    for (let col = 0; col < scene.map.cols; col += 1) {
      if (scene.map.kindAt(col, row) === TILE.FLOOR && !openings.has(key(col, row))) area += 1;
    }
  }
  return area;
}

/** Категорий, у которых хоть один товар выставлен на полку (docs/04 §8). */
export function categoriesOnShelves(scene) {
  const categories = new Set();
  for (const object of scene.objects) {
    for (const slot of object.slots ?? []) {
      if (slot.count > 0) categories.add(getProduct(slot.productId)?.category);
    }
  }
  categories.delete(undefined);
  return categories.size;
}

/** Разных товаров, выставленных на полки (размер групп покупателей, пользователь 2026-12-08). */
export function productsOnShelves(scene) {
  const products = new Set();
  for (const object of scene.objects) {
    for (const slot of object.slots ?? []) {
      if (slot.count > 0 && slot.productId) products.add(slot.productId);
    }
  }
  return products.size;
}

/** Наибольший размер группы покупателей сейчас. */
export function customerGroupMax(game, hall) {
  return groupMax({ expansions: game.expansions ?? 0, productsOnShelves: productsOnShelves(hall) });
}

/** Где можно стоять покупателю: 'inside' — пол зала; 'in' / 'out' — тротуар и проём входа / выхода. */
export function customerPassable(scene, mode) {
  const { map } = scene;
  const routes = scene.customerRoutes;
  const opening = new Set(toTiles(mode === 'in' ? routes.entrance : mode === 'out' ? routes.exit : []).map((t) => key(t.col, t.row)));
  return (col, row) => {
    if (map.isSolid(col, row)) return false;
    const kind = map.kindAt(col, row);
    if (mode === 'inside') return kind === TILE.FLOOR;
    return kind === TILE.SIDEWALK || opening.has(key(col, row));
  };
}

/** Клетки, с которых покупатель берёт товар: перед стеллажом (ниже), иначе любая соседняя. */
export function shelfStandTiles(object) {
  const tiles = objectTiles(object);
  const own = new Set(tiles.map((t) => key(t.col, t.row)));
  const bottom = Math.max(...tiles.map((t) => t.row));
  const front = tiles.filter((t) => t.row === bottom).map((t) => ({ col: t.col, row: t.row + 1 }));
  const around = [];
  for (const t of tiles) {
    for (const [dc, dr] of [[-1, 0], [1, 0], [0, -1]]) {
      const n = { col: t.col + dc, row: t.row + dr };
      if (!own.has(key(n.col, n.row))) around.push(n);
    }
  }
  return { front, around };
}

/** Клетка кассы по смещению из каталога (cashierSpot / customerSpot). */
export function checkoutSpot(checkout, spot) {
  const [dc, dr] = EQUIPMENT_TYPES[checkout.type][spot];
  return { col: checkout.col + dc, row: checkout.row + dr };
}

/**
 * Места очереди: первое — перед кассой, дальше влево по тому же ряду; если ряд кончился —
 * ближайшие свободные клетки (обход в ширину).
 */
export function queueSpots(passable, checkout, count) {
  const front = checkoutSpot(checkout, 'customerSpot');
  const spots = [front];
  const used = new Set([key(front.col, front.row)]);
  for (let col = front.col - 1; spots.length < count && passable(col, front.row); col -= 1) {
    spots.push({ col, row: front.row });
    used.add(key(col, front.row));
  }
  const frontier = [...spots];
  // Указатель вместо shift(): очередь до 100 человек (этап 16а).
  for (let head = 0; spots.length < count && head < frontier.length; head += 1) {
    const t = frontier[head];
    for (const [dc, dr] of [[-1, 0], [0, 1], [1, 0], [0, -1]]) {
      const n = { col: t.col + dc, row: t.row + dr };
      const k = key(n.col, n.row);
      if (used.has(k) || !passable(n.col, n.row)) continue;
      used.add(k);
      spots.push(n);
      frontier.push(n);
      if (spots.length >= count) break;
    }
  }
  return spots;
}

export class CustomerSystem {
  /**
   * @param {{ rng?: () => number, thiefChance?: number, dirtChance?: number }} [options]
   *   thiefChance — доля воров, dirtChance — доля покупателей, оставляющих пятно (тесты задают 0 или 1)
   */
  constructor({ rng = Math.random, thiefChance = THIEF_CHANCE, dirtChance = DIRT_CHANCE } = {}) {
    this.rng = rng;
    this.thiefChance = thiefChance;
    this.dirtChance = dirtChance;
    /** @type {object[]} */
    this.customers = [];
    this.nextId = 1;
    /** План дня: сколько придёт, когда, сколько уже пришло и оплатило. */
    this.plan = { total: 0, schedule: [], spawned: 0, served: 0, leftEmpty: 0 };
    /** Очереди касс: id кассы → id покупателей по порядку. */
    this.queues = new Map();
  }

  /** Покупатели в мире (снаружи по пути в магазин, внутри, по пути к выходу) — день не закончится. */
  get activeCount() {
    return this.customers.length;
  }

  /** Внутри магазина (лимит 100, docs/05 §2): все, кто уже пошёл ко входу и ещё не вышел. */
  get insideCount() {
    return this.customers.filter((c) => c.inside).length;
  }

  /** План дня — при «Начать рабочий день». */
  startDay(game, hall) {
    const { total, factor } = dailyPlanParts({
      rng: this.rng,
      reputation: game.reputation,
      categoriesOnShelves: categoriesOnShelves(hall),
      areaM2: customerAreaM2(hall),
    });
    const groupMax = customerGroupMax(game, hall);
    this.plan = { total, schedule: arrivalSchedule(total, this.rng, groupMax), spawned: 0, served: 0, leftEmpty: 0, factor, groupMax };
  }

  /**
   * Площадь зала изменилась в рабочий день (docs/07 §3): план пересчитывается сразу с новой площадью
   * (остальные множители — как утром). Добавка распределяется равномерно до 22:00; пришедшие не исчезают.
   * Добавка приходит группами; размер групп пересчитывается (расширение добавляет +1).
   */
  replanArea(game, hall) {
    const plan = this.plan;
    if (!plan.factor) return;
    const total = Math.max(0, Math.floor(plan.factor * areaMultiplier(customerAreaM2(hall))));
    plan.groupMax = customerGroupMax(game, hall);
    const extra = total - plan.total;
    if (extra <= 0) return;
    const from = Math.min(DAY_END_MINUTES, Math.max(game.day.minutes, DAY_START_MINUTES));
    plan.schedule.push(...groupTimes(extra, from, DAY_END_MINUTES, plan.groupMax, this.rng, 0));
    // Ещё не пришедшие — по времени; пришедшие (первые spawned) не трогаются.
    const pending = plan.schedule.splice(plan.spawned).sort((a, b) => a - b);
    plan.schedule.push(...pending);
    plan.total = total;
  }

  /** Приходы до этой минуты пропускаются (отладка ?time=). */
  skipArrivalsBefore(minutes) {
    while (this.plan.spawned < this.plan.schedule.length && this.plan.schedule[this.plan.spawned] < minutes) this.plan.spawned += 1;
  }

  /** Воры, которые сейчас в мире. */
  get thieves() {
    return this.customers.filter((c) => c.thief);
  }

  /** Новый покупатель на тротуаре (точка появления маршрута). thief — вор (внешне такой же, docs/05 §9). */
  spawn(game, hall, { thief = false } = {}) {
    const [col, row] = hall.customerRoutes.spawn;
    const discounted = [...game.discounts.active.keys()];
    const customer = {
      id: `cust-${String(this.nextId).padStart(6, '0')}`,
      skin: CUSTOMER_SKINS[Math.floor(this.rng() * CUSTOMER_SKINS.length)],
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      direction: 'up',
      isMoving: false,
      walkDistance: 0,
      state: 'outside',
      inside: false,
      /** Список, зафиксированный при входе (docs/05 §3). */
      list: createShoppingList(this.rng, discounted),
      pending: [],
      skipped: [],
      rechecked: false,
      basket: [],
      scanned: 0,
      shelfId: null,
      shelfTries: 0,
      checkoutId: null,
      timer: 0,
      walk: null,
      thief,
      /** Украденное: { productId, unitCostCents } по одной единице. */
      stolen: [],
      /** Сколько единиц вор хочет украсть (1–15). */
      quota: thief ? STEAL_MIN + Math.floor(this.rng() * (STEAL_MAX - STEAL_MIN + 1)) : 0,
      /** Ворота уже сработали на этого вора. */
      alarmed: false,
      /** Через сколько секунд в зале оставит пятно (docs/05 §12); null — не оставит. */
      dirtIn: null,
      /** Игровая минута, когда встал в очередь (репутация: ждёт дольше 15 мин). */
      queuedAt: null,
    };
    // Пятно оставляет примерно каждый десятый покупатель там, где идёт по залу (пользователь 2026-12-07).
    if (this.dirtChance > 0 && this.rng() < this.dirtChance) customer.dirtIn = this.rng() * DIRT_DELAY_MAX;
    this.nextId += 1;
    if (thief) customer.list = [];
    // Обход в случайном порядке (docs/05 §4).
    customer.pending = shuffle([...customer.list], this.rng);
    placeAt(customer, col, row);
    this.customers.push(customer);
    return customer;
  }

  /**
   * @param {number} dt
   * @param {import('../game.js').Game} game
   * @param {object} hall  сцена торгового зала
   */
  update(dt, game, hall) {
    // Приход по расписанию; после 22:00 новые не создаются (docs/04 §1).
    if (game.day.isOpen) {
      while (
        this.plan.spawned < this.plan.schedule.length &&
        this.plan.schedule[this.plan.spawned] <= game.day.minutes &&
        game.day.minutes < DAY_END_MINUTES
      ) {
        this.spawn(game, hall);
        this.plan.spawned += 1;
        // Вместе с покупателем иногда приходит вор (docs/05 §9: «один на десять»).
        if (this.thiefChance > 0 && this.rng() < this.thiefChance) this.spawn(game, hall, { thief: true });
      }
    }
    this.#queueSpotCache.clear();
    for (const c of this.customers) this.#updateCustomer(dt, c, game, hall);
    this.customers = this.customers.filter((c) => c.state !== 'gone');
  }

  /**
   * Места очереди кассы, посчитанные один раз за шаг (этап 16а: раньше каждый в очереди строил её
   * заново до себя — при 100 покупателях это было 70% времени шага). Список мест для меньшей очереди —
   * начало списка для большей, поэтому места те же, что и раньше.
   */
  #queueSpotCache = new Map();

  #queueSpotsFor(hall, checkout, count) {
    const cached = this.#queueSpotCache.get(checkout.id);
    if (cached && cached.count >= count) return cached.spots;
    const spots = queueSpots(customerPassable(hall, 'inside'), checkout, count);
    this.#queueSpotCache.set(checkout.id, { count, spots });
    return spots;
  }

  /** Покупатель у кассы, которого сейчас можно обслужить (стоит перед кассой). */
  serviceAt(checkoutId) {
    const id = this.queues.get(checkoutId)?.[0];
    const c = id && this.customers.find((x) => x.id === id);
    return c && c.state === 'at-register' ? c : null;
  }

  /** Покупатели в очереди кассы (для отрисовки и тестов). */
  queueOf(checkoutId) {
    return this.queues.get(checkoutId) ?? [];
  }

  /**
   * Сканирование одного товара (E у кассы, пользователь 2026-12-07). После последнего — оплата сама.
   * @returns {{ ok: false, reason: string } | { ok: true, done: boolean, revenueCents?: number }}
   */
  scan(game, checkoutId) {
    const c = this.serviceAt(checkoutId);
    if (!c) return { ok: false, reason: 'Нет покупателя' };
    c.scanned += 1;
    if (c.scanned < c.basket.length) return { ok: true, done: false };
    const sale = sellItems(game, c.basket);
    this.queues.get(checkoutId).shift();
    this.plan.served += 1;
    game.stats?.customerServed();
    c.basket = [];
    c.scanned = 0;
    c.checkoutId = null;
    this.#setState(c, 'leaving');
    return { ok: true, done: true, revenueCents: sale.revenueCents };
  }

  /**
   * Задержание (игрок — E рядом с вором; охранник — догнав). Вор бросает украденное на пол
   * и убегает без него (docs/05 §9). До первой кражи задержать нельзя.
   * @returns {boolean} задержан
   */
  detain(game, hall, c) {
    if (!isDetainable(c)) return false;
    c.stolen.forEach((unit, i) => {
      const angle = (i / c.stolen.length) * Math.PI * 2;
      const r = c.stolen.length > 1 ? SCATTER_RADIUS : 0;
      const goods = createGoods(game.objectIds, unit.productId, unit.unitCostCents);
      dropItem(hall, goods, c.x + Math.cos(angle) * r, c.y + Math.sin(angle) * r * 0.6);
    });
    const count = c.stolen.length;
    game.stats?.thiefCaught();
    c.stolen = [];
    c.quota = 0;
    game.notifications.push(`Вор задержан: бросил ${count} шт.`, 'info');
    if (c.state !== 'escaping' && c.state !== 'fleeing') this.#setState(c, 'fleeing');
    return true;
  }

  #updateThief(dt, c, game, hall) {
    const routes = hall.customerRoutes;
    switch (c.state) {
      case 'thief-decide': {
        // Ближайший стеллаж, где есть хоть что-то (любые товары, docs/05 §9).
        const shelf = nearest(hall.objects.filter((o) => o.slots?.some((s) => s.count > 0)), c);
        if (shelf) {
          c.shelfId = shelf.id;
          this.#setState(c, 'thief-to-shelf');
        } else {
          // Уже украл — убегает; ничего не нашёл — уходит как обычный посетитель.
          this.#setState(c, c.stolen.length > 0 ? 'fleeing' : 'leaving');
        }
        break;
      }
      case 'thief-to-shelf': {
        const shelf = hall.objects.find((o) => o.id === c.shelfId);
        if (!shelf) {
          this.#setState(c, 'thief-decide');
          break;
        }
        if (this.#walk(dt, c, hall, 'inside', standGoals(shelf, customerPassable(hall, 'inside')), shelf.id)) {
          c.direction = 'up';
          this.#setState(c, 'stealing');
        }
        break;
      }
      case 'stealing': {
        // Игрок подошёл во время кражи — бросает кражу и убегает (docs/05 §9).
        // Любой игрок (этап 14а).
        const near = (game.sessionList?.map((s) => s.player) ?? [game.player]).some(
          (player) => player.sceneId === hall.id && Math.hypot(player.x - c.x, player.y - c.y) <= SPOT_RADIUS,
        );
        if (near) {
          this.#setState(c, c.stolen.length > 0 ? 'fleeing' : 'leaving');
          break;
        }
        c.timer += dt;
        if (c.timer < STEAL_SECONDS) break;
        c.timer = 0;
        const shelf = hall.objects.find((o) => o.id === c.shelfId);
        const index = shelf?.slots?.findIndex((s) => s.count > 0) ?? -1;
        if (index < 0) {
          this.#setState(c, 'thief-decide'); // здесь кончилось — другой стеллаж
          break;
        }
        const productId = shelf.slots[index].productId; // при нуле слот забывает товар — запомнить до кражи
        const [batch] = removeFromSlot(shelf, index, 1);
        c.stolen.push({ productId, unitCostCents: batch.unitCostCents });
        if (c.stolen.length >= c.quota) this.#setState(c, 'fleeing');
        break;
      }
      case 'fleeing':
        if (walkTo(c, dt, customerPassable(hall, 'inside'), toTiles(routes.exit), 'flee', THIEF_FLEE_SPEED)) {
          // Проход через антикражные ворота с товаром: ворота мигают, уведомление (пользователь 2026-12-07).
          if (c.stolen.length > 0 && !c.alarmed) {
            c.alarmed = true;
            game.alarmSeconds = ALARM_SECONDS;
            game.notifications.push('Кража!', 'error');
          }
          c.inside = false;
          this.#setState(c, 'escaping');
        }
        break;
      case 'escaping':
        if (walkTo(c, dt, customerPassable(hall, 'out'), toTiles([routes.despawn]), 'escape', THIEF_FLEE_SPEED)) {
          // За картой украденное исчезает (docs/05 §9).
          if (c.stolen.length > 0) game.notifications.push(`Вор ушёл с товаром: ${c.stolen.length} шт.`, 'warning');
          c.stolen = [];
          c.state = 'gone';
        }
        break;
      default:
        break;
    }
  }

  #setState(c, state) {
    c.state = state;
    c.walk = null;
    c.timer = 0;
  }

  #updateCustomer(dt, c, game, hall) {
    c.prevX = c.x;
    c.prevY = c.y;
    c.isMoving = false;
    this.#leaveDirt(dt, c, game, hall);
    const routes = hall.customerRoutes;
    switch (c.state) {
      case 'outside':
        // Внутри не больше 100: остальные ждут снаружи (docs/05 §2).
        if (this.insideCount < MAX_CUSTOMERS_INSIDE) {
          c.inside = true;
          this.#setState(c, 'entering');
        }
        break;
      case 'entering':
        if (this.#walk(dt, c, hall, 'in', toTiles(routes.entrance))) this.#setState(c, c.thief ? 'thief-decide' : 'shopping');
        break;
      case 'thief-decide':
      case 'thief-to-shelf':
      case 'stealing':
      case 'fleeing':
      case 'escaping':
        this.#updateThief(dt, c, game, hall);
        break;
      case 'shopping':
        this.#decide(c, game, hall);
        break;
      case 'to-shelf': {
        const shelf = hall.objects.find((o) => o.id === c.shelfId);
        if (!shelf) {
          this.#setState(c, 'shopping'); // стеллаж убрали — выбрать заново
          break;
        }
        if (this.#walk(dt, c, hall, 'inside', standGoals(shelf, customerPassable(hall, 'inside')), shelf.id)) {
          c.direction = 'up';
          this.#setState(c, 'browsing');
        }
        break;
      }
      case 'browsing':
        c.timer += dt;
        if (c.timer >= BROWSE_SECONDS) this.#takeProduct(c, game, hall);
        break;
      case 'to-checkout':
        this.#joinQueue(c, game, hall);
        break;
      case 'queued':
        this.#walkQueue(dt, c, hall);
        break;
      case 'at-register':
        c.direction = 'up';
        break;
      case 'leaving':
        if (this.#walk(dt, c, hall, 'inside', toTiles(routes.exit))) {
          c.inside = false;
          this.#setState(c, 'exiting');
        }
        break;
      case 'exiting':
        if (this.#walk(dt, c, hall, 'out', toTiles([routes.despawn]))) c.state = 'gone';
        break;
      default:
        break;
    }
  }

  /** Пятно под покупателем: когда пройдёт время и он стоит на полу зала (не в проёме и не на чужом пятне). */
  #leaveDirt(dt, c, game, hall) {
    if (c.dirtIn === null || !c.inside) return;
    c.dirtIn = Math.max(0, c.dirtIn - dt);
    if (c.dirtIn > 0) return;
    const { col, row } = tileOf(c);
    if (!canDirty(hall, col, row)) return;
    addDirt(hall, game.objectIds, col, row);
    c.dirtIn = null;
  }

  /** Следующий шаг покупок: следующий товар списка, повторная проверка, касса или уход. */
  #decide(c, game, hall) {
    if (c.pending.length === 0 && !c.rechecked && c.skipped.length > 0) {
      // Перед кассой — ещё раз к пропущенным товарам, если их выставили (пользователь 2026-12-07).
      c.rechecked = true;
      c.pending = c.skipped.filter((id) => stockedShelves(hall, id).length > 0);
      c.skipped = c.skipped.filter((id) => !c.pending.includes(id));
    }
    if (c.pending.length === 0) {
      if (c.basket.length === 0) {
        this.plan.leftEmpty += 1;
        this.#setState(c, 'leaving'); // ничего не нашёл — уходит без покупки
      } else {
        this.#setState(c, 'to-checkout');
      }
      return;
    }
    const productId = c.pending[0];
    const stocked = stockedShelves(hall, productId);
    let shelf = nearest(stocked, c);
    if (!shelf) {
      // Товара нет на полках: покупатель идёт к стеллажу его категории и там обнаруживает отсутствие.
      const shelves = hall.objects.filter((o) => o.slots && canSellOn(productId, o.type));
      shelf = shelves[Math.floor(this.rng() * shelves.length)];
    }
    if (!shelf) {
      this.#missing(c, game, productId);
      return;
    }
    c.shelfId = shelf.id;
    this.#setState(c, 'to-shelf');
  }

  #takeProduct(c, game, hall) {
    const productId = c.pending[0];
    const shelf = hall.objects.find((o) => o.id === c.shelfId);
    const index = shelf?.slots?.findIndex((s) => s.productId === productId && s.count > 0) ?? -1;
    if (index >= 0 && game.market.isRetailAllowed(productId)) {
      const [batch] = removeFromSlot(shelf, index, 1);
      c.basket.push({ productId, unitCostCents: batch.unitCostCents });
      c.pending.shift();
      c.shelfTries = 0;
      this.#setState(c, 'shopping');
      return;
    }
    // Пока шёл, товар закончился здесь, но есть на другом стеллаже — один раз идёт туда.
    if (index < 0 && c.shelfTries === 0 && stockedShelves(hall, productId).length > 0) {
      c.shelfTries = 1;
      this.#setState(c, 'shopping');
      return;
    }
    if (index >= 0) {
      // Цена выше 200% закупочной — не покупает (docs/04 §4), без уведомления «нет товара».
      // Для репутации — проблема «высокие цены» в этом часу (пользователь 2026-12-07).
      game.rep.note('price');
      c.pending.shift();
      c.shelfTries = 0;
      this.#setState(c, 'shopping');
      return;
    }
    this.#missing(c, game, productId);
  }

  #missing(c, game, productId) {
    game.notifications.push(`Нет товара: ${getProduct(productId)?.name ?? productId}`, 'warning');
    // В список отсутствующих: −1 к репутации в конце дня, если не выставить (пользователь 2026-12-08).
    // Только товар, у которого есть место на полке зала (S16г-4а).
    if (hasHallSlot(game.hall, productId)) game.rep.noteMissing(productId);
    c.pending.shift();
    c.skipped.push(productId);
    c.shelfTries = 0;
    this.#setState(c, 'shopping');
  }

  /** Самая короткая очередь; при равенстве — случайная; выбранную не меняет (docs/05 §8). */
  #joinQueue(c, game, hall) {
    const checkouts = hall.objects.filter((o) => EQUIPMENT_TYPES[o.type].kind === 'checkout');
    if (checkouts.length === 0) return; // касс нет — ждёт (docs/05 §8)
    const shortest = Math.min(...checkouts.map((o) => this.queueOf(o.id).length));
    const options = checkouts.filter((o) => this.queueOf(o.id).length === shortest);
    const checkout = options[Math.floor(this.rng() * options.length)];
    if (!this.queues.has(checkout.id)) this.queues.set(checkout.id, []);
    this.queues.get(checkout.id).push(c.id);
    c.checkoutId = checkout.id;
    // Начало ожидания у кассы (для репутации); при переходе к другой кассе не сбрасывается.
    c.queuedAt ??= game.day.minutes;
    this.#setState(c, 'queued');
  }

  #walkQueue(dt, c, hall) {
    const checkout = hall.objects.find((o) => o.id === c.checkoutId);
    const queue = this.queues.get(c.checkoutId) ?? [];
    const index = queue.indexOf(c.id);
    if (!checkout || index < 0) {
      // Кассу убрали: встать в другую (docs/05 §4: «ищет другую доступную кассу»).
      if (index >= 0) queue.splice(index, 1);
      this.#setState(c, 'to-checkout');
      return;
    }
    const spots = this.#queueSpotsFor(hall, checkout, queue.length);
    const spot = spots[index];
    if (!spot) return;
    if (this.#walk(dt, c, hall, 'inside', [spot], `${checkout.id}:${index}`)) {
      if (index === 0) {
        this.#setState(c, 'at-register');
        c.direction = 'up';
      } else {
        // Лицом к кассе: к впереди стоящему.
        const ahead = spots[index - 1];
        c.direction = facingFromVector({ x: ahead.col - spot.col, y: ahead.row - spot.row }, c.direction);
      }
    }
  }

  /** Шаг к одной из клеток goals (общая ходьба NPC). @returns {boolean} дошёл */
  #walk(dt, c, hall, mode, goals, routeId = '') {
    return walkTo(c, dt, customerPassable(hall, mode), goals, `${mode}|${routeId}`, CUSTOMER_SPEED);
  }
}

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** Стеллажи, где этот товар сейчас есть. */
function stockedShelves(hall, productId) {
  return hall.objects.filter((o) => o.slots?.some((s) => s.productId === productId && s.count > 0));
}

function nearest(objects, c) {
  const here = tileOf(c);
  let best = null;
  let bestD = Infinity;
  for (const o of objects) {
    const d = Math.abs(o.col + 1 - here.col) + Math.abs(o.row - here.row);
    if (d < bestD) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

function standGoals(shelf, passable) {
  const { front, around } = shelfStandTiles(shelf);
  const usable = front.filter((t) => passable(t.col, t.row));
  return usable.length > 0 ? usable : around;
}

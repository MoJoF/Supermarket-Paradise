// Персонал (этап 9, docs/06). Чистая логика без DOM и Canvas.
//
// Сотрудники работают, пока идёт рабочий день (магазин открыт, docs/06 §16): в остальное время стоят на месте,
// незаконченная задача продолжается на следующий день. Нет задачи — идут в кабинет (пользователь 2026-12-07).
// Ходят между залом, кабинетом и складом через двери; по клеткам, обходя стены и оборудование.
//
//   Кассир   — занимает свободную кассу (не ту, за которой игрок или другой кассир), сидит на стуле,
//              сканирует товары покупателя перед кассой; оплата — как у игрока. Задача — один покупатель.
//   Грузчик  — ближайшую коробку с товаром на улице несёт на свободное место складского стеллажа.
//              Мест нет — не берёт (ждёт в кабинете); место заняли по дороге — другое, иначе ставит рядом.
//   Продавец — по порядку стеллажей и слотов: слот, где осталось ≤ половины, пополняет тем же товаром
//              (ассортимент не меняет) из коробки со склада, иначе с пола или улицы. Пустую коробку выбрасывает
//              в мусорку (+$8), непустую возвращает на склад.
//   Охранник — этап 10а, docs/05 §10: ближайший вор с товаром, не назначенный другому охраннику; преследует
//              только в радиусе 20 м от входа, вне радиуса патрулирует; догнал — задержал.
//              Воров нет — подбирает брошенный товар в радиусе (закупочная цена на баланс); иначе патрулирует
//              снаружи тротуар перед магазином (пользователь 2026-12-07).
//   Уборщик  — этап 10б, docs/06 §15: ближайшее пятно, которое не убирает другой уборщик и не убирает игрок;
//              своя невидимая швабра; уборка — CLEAN_SECONDS, делённое на скорость задач.
//   Техник   — задач пока нет (поломок нет).
//
// ВРЕМЕННО (в docs не задано): длительности действий (PICK, STOCK, SCAN, TRASH), порог пополнения слота
// (половина), места ожидания в кабинете. Скорость задач (эффективность, повышение) делит длительность действия;
// скорость ходьбы — 80% игрока, грузчика с коробкой — 120% (docs/06 §6).

import { PLAYER_CONFIG } from '../../core/config.js';
import { SCENE_ID } from '../world/scenes.js';
import { TILE } from '../world/tile-map.js';
import { EQUIPMENT_TYPES, SHELF_SLOT_CAPACITY } from '../world/equipment-catalog.js';
import { dropItem, takeItem, EMPTY_BOX_REWARD_CENTS } from '../items/floor-items.js';
import { canStockSlot, stockToSlot } from '../items/stock.js';
import { putBox, takeBoxFromCell } from '../items/rack.js';
import { CUSTOMER_SKINS, checkoutSpot, shelfStandTiles } from '../customers/customers.js';
import { placeAt, tileOf, walkTo } from '../npc/walker.js';
import { CLEAN_SECONDS, allDirt, removeDirt } from '../cleaning/dirt.js';
import {
  CATCH_DISTANCE,
  GUARD_CHASE_SPEED,
  GUARD_PATROL_PAUSE,
  GUARD_PATROL_ROUTE,
  inGuardRadius,
  isDetainable,
  returnGoods,
} from '../security/theft.js';
import {
  EFFICIENCY_PER_TASK,
  INITIAL_SLOTS_PER_ROLE,
  MAX_EFFICIENCY,
  MAX_STAFF_NAME_LENGTH,
  RAISE_SPEED_BONUS,
  ROLES,
  START_EFFICIENCY,
  hireCostCents,
  raisedSalaryCents,
  taskSeconds,
} from './roles.js';

/** NPC ходят на 20% медленнее игрока; грузчик с коробкой — на 20% быстрее (docs/06 §6). */
export const STAFF_SPEED = PLAYER_CONFIG.speed * 0.8;
export const LOADER_CARRY_SPEED = PLAYER_CONFIG.speed * 1.2;

/** Взять или поставить коробку, с. ВРЕМЕННО. */
export const PICK_SECONDS = 0.5;
/** Выложить товар из коробки на стеллаж, с. ВРЕМЕННО. */
export const STOCK_SECONDS = 1;
/** Сканировать один товар покупателя, с. ВРЕМЕННО. */
export const SCAN_SECONDS = 1;
/** Выбросить коробку в мусорку, с. ВРЕМЕННО. */
export const TRASH_SECONDS = 0.5;
/**
 * Продавец пополняет слот, в котором не хватает хотя бы одного товара (меньше 16 из 16), если товар есть
 * на складе (решение пользователя 2026-12-08; раньше — при половине и меньше).
 */
export const RESTOCK_AT = SHELF_SLOT_CAPACITY - 1;

/** Места ожидания в кабинете (сотрудник без задачи). ВРЕМЕННО: нижние ряды кабинета. */
export const OFFICE_WAIT_TILES = Object.freeze([
  [1, 8], [2, 8], [3, 8], [6, 8], [7, 8], [8, 8], [1, 7], [2, 7], [7, 7], [8, 7], [3, 7], [6, 7],
]);

/** Где может стоять сотрудник: пол, двери (переход между помещениями), тротуар. */
export function staffPassable(scene) {
  const { map } = scene;
  return (col, row) => {
    if (map.isSolid(col, row)) return false;
    const kind = map.kindAt(col, row);
    return kind === TILE.FLOOR || kind === TILE.DOOR || kind === TILE.SIDEWALK;
  };
}

/** Дверь текущей сцены, через которую ближе всего (по числу переходов) попасть в сцену target. */
export function nextDoor(scenes, fromId, targetId) {
  const queue = [[fromId, null]];
  const seen = new Set([fromId]);
  while (queue.length > 0) {
    const [id, firstDoor] = queue.shift();
    if (id === targetId) return firstDoor;
    for (const door of scenes.get(id).doors) {
      if (seen.has(door.toScene)) continue;
      seen.add(door.toScene);
      queue.push([door.toScene, firstDoor ?? door]);
    }
  }
  return null;
}

/** Клетки у объекта, с которых с ним работают: перед ним (ниже), иначе любая соседняя проходимая. */
function standGoals(scene, object) {
  const passable = staffPassable(scene);
  const { front, around } = shelfStandTiles(object);
  const usable = front.filter((t) => passable(t.col, t.row));
  return usable.length > 0 ? usable : around;
}

/** Клетка предмета на полу и соседние: встать рядом. */
function itemGoals(item) {
  const t = tileOf(item);
  return [t, { col: t.col, row: t.row + 1 }, { col: t.col - 1, row: t.row }, { col: t.col + 1, row: t.row }, { col: t.col, row: t.row - 1 }];
}

function isStreet(scene, item) {
  const t = tileOf(item);
  return scene.map.kindAt(t.col, t.row) === TILE.SIDEWALK;
}

const distance = (a, b) => Math.abs(a.col - b.col) + Math.abs(a.row - b.row);

/** За кассой стоит игрок (любой; простые объекты в тестах — game.cashier). */
const playerAt = (game, checkoutId) =>
  game.playerAtCheckout ? game.playerAtCheckout(checkoutId) : game.cashier?.checkoutId === checkoutId;

export class StaffSystem {
  constructor({ rng = Math.random } = {}) {
    this.rng = rng;
    /** @type {object[]} */
    this.members = [];
    this.nextId = 1;
    /** Кадровые слоты по должностям (docs/06 §2). Дополнительные — улучшения (позже). */
    this.slots = Object.fromEntries(Object.keys(ROLES).map((role) => [role, INITIAL_SLOTS_PER_ROLE]));
  }

  /** Сотрудники должности (с учётом тех, кто переходит на неё после текущей задачи). */
  countRole(role) {
    return this.members.filter((m) => (m.pendingRole ?? m.role) === role).length;
  }

  /** Сумма ежедневных зарплат. */
  get dailySalaryCents() {
    return this.members.reduce((sum, m) => sum + m.salaryCents, 0);
  }

  /** @returns {string} почему нанять нельзя, или '' */
  hireBlockReason(game, role) {
    if (!ROLES[role]) return 'Нет такой должности';
    if (this.countRole(role) >= this.slots[role]) return 'Нет свободного слота';
    if (!game.ledger.canAfford(hireCostCents(role))) return 'Недостаточно средств';
    return '';
  }

  /**
   * Найм: платный (три дневные зарплаты), сотрудник появляется в кабинете. Первая зарплата — со следующего дня.
   * @returns {{ ok: true, member: object } | { ok: false, reason: string }}
   */
  hire(game, role) {
    const reason = this.hireBlockReason(game, role);
    if (reason) return { ok: false, reason };
    game.applyMoney('hiring', -hireCostCents(role));
    const member = {
      id: `staff-${String(this.nextId).padStart(6, '0')}`,
      role,
      /** Имя от игрока; пустое — над головой должность. */
      name: '',
      pendingRole: null,
      skin: CUSTOMER_SKINS[Math.floor(this.rng() * CUSTOMER_SKINS.length)],
      salaryCents: ROLES[role].salaryCents,
      raised: false,
      efficiency: START_EFFICIENCY,
      hiredDay: game.day.day,
      hireSeq: this.nextId,
      sceneId: SCENE_ID.OFFICE,
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      direction: 'down',
      isMoving: false,
      walkDistance: 0,
      walk: null,
      carrying: null,
      task: null,
      seatedAt: null,
    };
    this.nextId += 1;
    const [col, row] = this.#waitTile(this.members.length);
    placeAt(member, col, row);
    this.members.push(member);
    if (game.stats) game.stats.staffHired += 1;
    return { ok: true, member };
  }

  /** Увольнение (docs/06 §9): удаляется из штата, коробка из рук остаётся на полу. */
  fire(game, memberId) {
    const index = this.members.findIndex((m) => m.id === memberId);
    if (index < 0) return { ok: false, reason: 'Нет такого сотрудника' };
    const [member] = this.members.splice(index, 1);
    this.#dropCarried(game, member);
    return { ok: true };
  }

  /** Смена должности: сразу, если сотрудник свободен, иначе после текущей неделимой задачи (docs/06 §9). */
  changeRole(memberId, role) {
    const member = this.members.find((m) => m.id === memberId);
    if (!member || !ROLES[role]) return { ok: false, reason: 'Нет такой должности' };
    if ((member.pendingRole ?? member.role) === role) return { ok: true };
    if (role !== member.role && this.countRole(role) >= this.slots[role]) return { ok: false, reason: 'Нет свободного слота' };
    member.pendingRole = role === member.role ? null : role;
    return { ok: true };
  }

  /** Имя сотрудника (пользователь 2026-12-07). Пустое — над головой показывается должность. */
  rename(memberId, name) {
    const member = this.members.find((m) => m.id === memberId);
    if (!member) return { ok: false, reason: 'Нет такого сотрудника' };
    member.name = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_STAFF_NAME_LENGTH).trim();
    return { ok: true };
  }

  /** Повышение зарплаты: один раз за жизнь сотрудника (docs/06 §7). */
  raiseSalary(memberId) {
    const member = this.members.find((m) => m.id === memberId);
    if (!member) return { ok: false, reason: 'Нет такого сотрудника' };
    if (member.raised) return { ok: false, reason: 'Зарплату уже повышали' };
    member.salaryCents = raisedSalaryCents(member);
    member.raised = true;
    return { ok: true };
  }

  /** Бонус скорости от зарплаты, % (показывается точно, docs/06 §17). */
  static speedBonusPercent(member) {
    return member.raised ? Math.round(RAISE_SPEED_BONUS * 100) : 0;
  }

  /**
   * Зарплаты в начале дня (docs/06 §4): платятся по порядку найма (раньше нанятые — первыми; при одном дне
   * найма — с большей эффективностью). Кому не хватило — увольняется вместе со всеми нанятыми позже.
   * @returns {{ paidCents: number, deficitCents: number, fired: number }}
   */
  paySalaries(game) {
    const order = [...this.members].sort((a, b) => a.hiredDay - b.hiredDay || b.efficiency - a.efficiency || a.hireSeq - b.hireSeq);
    let paid = 0;
    let balance = game.balanceCents;
    const unpaid = [];
    for (const member of order) {
      if (unpaid.length === 0 && balance >= member.salaryCents) {
        balance -= member.salaryCents;
        paid += member.salaryCents;
      } else unpaid.push(member);
    }
    if (paid > 0) game.applyMoney('salaries', -paid);
    const deficit = unpaid.reduce((sum, m) => sum + m.salaryCents, 0) - Math.max(0, balance);
    for (const member of unpaid) this.fire(game, member.id);
    return { paidCents: paid, deficitCents: unpaid.length > 0 ? deficit : 0, fired: unpaid.length };
  }

  /** Объекты, с которыми сейчас работает сотрудник: игрок с ними взаимодействовать не может (docs/06 §8). */
  busyObjectIds() {
    const ids = new Set();
    for (const m of this.members) {
      const t = m.task;
      if (!t) continue;
      if (t.type === 'checkout') ids.add(t.checkoutId);
      else if (t.timer > 0 && t.objectId) ids.add(t.objectId);
    }
    return ids;
  }

  /** Пятна, которые уборщик уже убирает (стоит и моет): игрок их убирать не может (docs/08 §8). */
  cleaningDirtIds() {
    return new Set(this.members.filter((m) => m.task?.type === 'clean' && m.task.timer > 0).map((m) => m.task.dirtId));
  }

  /** Касса занята кассиром-NPC (сидит или идёт к ней). */
  checkoutTaken(checkoutId) {
    return this.members.some((m) => m.task?.type === 'checkout' && m.task.checkoutId === checkoutId);
  }

  update(dt, game) {
    for (const m of this.members) {
      m.prevX = m.x;
      m.prevY = m.y;
      m.isMoving = false;
      // Сотрудники работают и до открытия магазина, и после 22:00 (пользователь 2026-12-07).
      // Стоят только во время итогов дня и после поражения.
      if (game.day.phase !== 'open' && game.day.phase !== 'closed') continue;
      this.#updateMember(dt, m, game);
    }
  }

  // ---------- задачи ----------

  #updateMember(dt, m, game) {
    if (m.pendingRole && this.#canSwitchRole(m)) {
      m.role = m.pendingRole;
      m.pendingRole = null;
      this.#release(m);
    }
    if (!m.task) m.task = this.#chooseTask(m, game);
    if (!m.task) {
      // Охранник без задачи патрулирует снаружи (пользователь 2026-12-07), остальные — в кабинете.
      if (m.role === 'guard') this.#patrol(dt, m, game);
      else this.#goWait(dt, m, game);
      return;
    }
    const done = {
      cashier: () => this.#cashier(dt, m, game),
      loader: () => this.#loader(dt, m, game),
      seller: () => this.#seller(dt, m, game),
      guard: () => this.#guard(dt, m, game),
      cleaner: () => this.#cleaner(dt, m, game),
    };
    done[m.role]?.();
  }

  /** Неделимую задачу сотрудник доделывает: с коробкой в руках, во время действия, во время оплаты. */
  #canSwitchRole(m) {
    if (!m.task) return true;
    if (m.carrying || m.task.timer > 0) return false;
    if (m.task.type === 'checkout') return !m.task.serving;
    return true;
  }

  /** Кассу переставили или продали (этап 11): кассир встаёт и выбирает задачу заново. */
  releaseCheckout(checkoutId) {
    for (const m of this.members) {
      if (m.seatedAt === checkoutId || (m.task?.type === 'checkout' && m.task.checkoutId === checkoutId)) this.#release(m);
    }
  }

  #release(m) {
    m.task = null;
    m.seatedAt = null;
    m.walk = null;
  }

  #chooseTask(m, game) {
    if (m.role === 'cashier') return this.#chooseCheckout(game);
    if (m.role === 'loader') return this.#chooseDelivery(m, game);
    if (m.role === 'seller') return this.#chooseRestock(game);
    if (m.role === 'guard') return this.#chooseGuardTask(m, game);
    if (m.role === 'cleaner') return this.#chooseClean(m, game);
    return null;
  }

  // ---------- уборщик ----------

  /** Пятна, которые игроки сейчас убирают (держат E со шваброй). */
  #playerCleaning(game) {
    const ids = new Set();
    for (const { interaction } of game.sessionList ?? [game]) {
      const id = interaction.hold?.target.id;
      if (id?.startsWith('dirt:')) ids.add(id.slice('dirt:'.length));
    }
    return ids;
  }

  /**
   * Ближайшее пятно, которое не убирает другой уборщик и не убирает игрок (docs/06 §15).
   * ВРЕМЕННО: «фиксированный порядок выбора» в docs не раскрыт — ближайшее к уборщику, при равенстве — старшее.
   */
  #chooseClean(m, game) {
    const taken = new Set(this.members.filter((o) => o.task?.type === 'clean').map((o) => o.task.dirtId));
    const byPlayer = this.#playerCleaning(game);
    const free = allDirt(game.scenes).filter(({ spot }) => !taken.has(spot.id) && !byPlayer.has(spot.id));
    if (free.length === 0) return null;
    const here = tileOf(m);
    const cost = ({ scene, spot }) => (scene.id === m.sceneId ? distance(spot, here) : 1000 + distance(spot, here));
    const best = free.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    return { type: 'clean', dirtId: best.spot.id, sceneId: best.scene.id, step: 'walk', timer: 0 };
  }

  #cleaner(dt, m, game) {
    const task = m.task;
    const scene = game.scenes.get(task.sceneId);
    const spot = scene.dirt?.find((d) => d.id === task.dirtId);
    // Пятно убрал игрок, или игрок начал его убирать, пока уборщик шёл, — выбрать другое (docs/06 §15).
    if (!spot || (task.step === 'walk' && this.#playerCleaning(game).has(spot.id))) {
      this.#release(m);
      return;
    }
    if (task.step === 'walk') {
      // На пятно или рядом с ним (пятно может быть занято покупателем).
      const { col, row } = spot;
      const goals = [{ col, row }, { col, row: row + 1 }, { col: col - 1, row }, { col: col + 1, row }, { col, row: row - 1 }];
      if (this.#goTo(dt, m, game, task.sceneId, goals, `dirt:${spot.id}`, STAFF_SPEED)) this.#startAction(m, 'clean', CLEAN_SECONDS);
      return;
    }
    if (!this.#tickAction(dt, m)) return;
    // Уборка сотрудником засчитывается в достижение «Чистота» (docs/12: действия NPC учитываются).
    if (removeDirt(scene, spot.id) && game.stats) game.stats.dirtCleaned += 1;
    this.#completed(m); // убрал одно загрязнение (docs/06 §5)
    this.#release(m);
  }

  // ---------- охранник ----------

  /**
   * Ближайший вор с товаром, которого не преследует другой охранник (docs/05 §10: один вор — один охранник).
   * Видит воров и вне радиуса. Воров нет — брошенный товар в радиусе 20 м от входа.
   */
  #chooseGuardTask(m, game) {
    const hall = game.hall;
    const here = m.sceneId === SCENE_ID.HALL ? tileOf(m) : GUARD_PATROL_ROUTE[0];
    const chased = new Set(this.members.filter((o) => o.task?.type === 'chase').map((o) => o.task.thiefId));
    const thieves = game.customers.thieves.filter((c) => isDetainable(c) && !chased.has(c.id));
    if (thieves.length > 0) {
      const thief = thieves.reduce((best, c) => (distance(tileOf(c), here) < distance(tileOf(best), here) ? c : best));
      return { type: 'chase', thiefId: thief.id, step: 'chase', timer: 0 };
    }
    const taken = new Set(this.members.filter((o) => o.task?.type === 'collect').map((o) => o.task.itemId));
    const goods = (hall.items ?? []).filter((it) => it.kind === 'goods' && !taken.has(it.id) && inGuardRadius(hall, tileOf(it)));
    if (goods.length === 0) return null;
    const item = goods.reduce((best, it) => (distance(tileOf(it), here) < distance(tileOf(best), here) ? it : best));
    return { type: 'collect', itemId: item.id, step: 'walk', timer: 0 };
  }

  #guard(dt, m, game) {
    const task = m.task;
    const hall = game.hall;
    if (task.type === 'collect') {
      const item = (hall.items ?? []).find((it) => it.id === task.itemId);
      if (!item) {
        this.#release(m); // подобрал кто-то другой
        return;
      }
      if (this.#goTo(dt, m, game, SCENE_ID.HALL, itemGoals(item), `goods:${item.id}`, STAFF_SPEED)) {
        returnGoods(game, hall, item);
        this.#release(m);
      }
      return;
    }
    const thief = game.customers.customers.find((c) => c.id === task.thiefId);
    if (!thief || !isDetainable(thief)) {
      this.#release(m); // задержал игрок или вор ушёл — выбрать следующего
      return;
    }
    const target = tileOf(thief);
    if (!inGuardRadius(hall, target)) {
      // Вне радиуса не преследует: патрулирует и ждёт (docs/05 §10).
      this.#patrol(dt, m, game);
      return;
    }
    if (m.sceneId === SCENE_ID.HALL && Math.hypot(thief.x - m.x, thief.y - m.y) <= CATCH_DISTANCE) {
      game.customers.detain(game, hall, thief);
      this.#completed(m);
      this.#release(m);
      return;
    }
    this.#goTo(dt, m, game, SCENE_ID.HALL, [target], `chase:${thief.id}`, GUARD_CHASE_SPEED);
  }

  /** Патруль снаружи: от точки к точке маршрута, у каждой — пауза лицом к магазину. */
  #patrol(dt, m, game) {
    m.seatedAt = null;
    const p = (m.patrol ??= { index: 0, pause: 0 });
    if (p.pause > 0) {
      p.pause = Math.max(0, p.pause - dt);
      if (p.pause === 0) p.index = (p.index + 1) % GUARD_PATROL_ROUTE.length;
      return;
    }
    if (this.#goTo(dt, m, game, SCENE_ID.HALL, [GUARD_PATROL_ROUTE[p.index]], `patrol:${p.index}`, STAFF_SPEED)) {
      m.direction = 'left';
      p.pause = GUARD_PATROL_PAUSE;
    }
  }

  /** Кассир без кассы ждёт в кабинете (docs/06 §10: «ожидает освобождения кассы»). */
  #chooseCheckout(game) {
    const hall = game.hall;
    const free = hall.objects.find(
      (o) => EQUIPMENT_TYPES[o.type].kind === 'checkout' && !playerAt(game, o.id) && !this.checkoutTaken(o.id),
    );
    return free ? { type: 'checkout', checkoutId: free.id, step: 'walk', timer: 0, serving: false } : null;
  }

  #cashier(dt, m, game) {
    const task = m.task;
    const checkout = game.hall.objects.find((o) => o.id === task.checkoutId);
    if (!checkout) {
      this.#release(m); // кассу убрали — искать другую
      return;
    }
    if (task.step === 'walk') {
      // Игрок сел за эту кассу раньше — найти другую.
      if (playerAt(game, checkout.id)) {
        this.#release(m);
        return;
      }
      const spot = checkoutSpot(checkout, 'cashierSpot');
      if (this.#goTo(dt, m, game, SCENE_ID.HALL, [spot], `seat:${checkout.id}`, STAFF_SPEED)) {
        task.step = 'work';
        m.seatedAt = checkout.id;
        m.direction = 'down';
      }
      return;
    }
    m.direction = 'down';
    const customer = game.customers.serviceAt(checkout.id);
    if (!customer) {
      task.serving = false;
      task.timer = 0;
      return;
    }
    task.serving = true;
    task.timer += dt;
    if (task.timer < taskSeconds(m, SCAN_SECONDS)) return;
    task.timer = 0;
    const result = game.customers.scan(game, checkout.id);
    if (result.ok && result.done) {
      task.serving = false;
      this.#completed(m); // обслужил одного покупателя
    }
  }

  // ---------- грузчик ----------

  #chooseDelivery(m, game) {
    const hall = game.hall;
    const cell = this.#freeCell(game, null);
    if (!cell) return null; // на складе нет места — ждать
    const taken = this.#reservedBoxIds();
    const from = m.sceneId === SCENE_ID.HALL ? tileOf(m) : hall.doors[0];
    const boxes = (hall.items ?? []).filter((it) => it.kind === 'box' && it.count > 0 && !taken.has(it.id) && isStreet(hall, it));
    if (boxes.length === 0) return null;
    boxes.sort((a, b) => distance(tileOf(a), from) - distance(tileOf(b), from));
    return { type: 'deliver', boxId: boxes[0].id, cell, step: 'to-box', timer: 0, objectId: null };
  }

  #loader(dt, m, game) {
    const task = m.task;
    if (task.step === 'to-box' || task.step === 'pick') {
      const hall = game.hall;
      const box = (hall.items ?? []).find((it) => it.id === task.boxId);
      if (!box) {
        this.#release(m); // коробку уже забрали — новая задача
        return;
      }
      if (task.step === 'to-box') {
        if (this.#goTo(dt, m, game, SCENE_ID.HALL, itemGoals(box), `box:${box.id}`, STAFF_SPEED)) this.#startAction(m, 'pick', PICK_SECONDS);
        return;
      }
      if (!this.#tickAction(dt, m)) return;
      m.carrying = takeItem(hall, box.id);
      task.step = 'to-rack';
      return;
    }
    this.#carryToRack(dt, m, game, LOADER_CARRY_SPEED, () => this.#completed(m));
  }

  // ---------- продавец ----------

  #chooseRestock(game) {
    const hall = game.hall;
    const busy = new Set(this.members.filter((x) => x.task?.type === 'restock').map((x) => `${x.task.shelfId}|${x.task.productId}`));
    // Стеллаж в переносе у игрока — не цель (docs/14 §4.5, S16д-5а).
    const moving = game.movingObjectIds?.() ?? new Set();
    for (const shelf of hall.objects) {
      if (!shelf.slots || !EQUIPMENT_TYPES[shelf.type].slotCount || moving.has(shelf.id)) continue;
      for (const slot of shelf.slots) {
        const productId = slot.assignedProductId;
        if (!productId || slot.count > RESTOCK_AT) continue;
        if (slot.count > 0 && slot.productId !== productId) continue;
        if (busy.has(`${shelf.id}|${productId}`)) continue;
        const source = this.#findBox(game, productId);
        if (!source) continue; // товара нет — другая задача
        return { type: 'restock', shelfId: shelf.id, productId, source, step: 'to-source', timer: 0, objectId: null, stocked: false };
      }
    }
    return null;
  }

  /**
   * Коробка с товаром только на складе: сначала на складском стеллаже, потом на полу склада.
   * С улицы коробки носит грузчик, не продавец (пользователь 2026-12-08, баг: продавец шёл за коробкой на улицу).
   */
  #findBox(game, productId) {
    const taken = this.#reservedBoxIds();
    const warehouse = game.scenes.get(SCENE_ID.WAREHOUSE);
    for (const rack of warehouse.objects) {
      if (!rack.cells) continue;
      const index = rack.cells.findIndex((b) => b && b.productId === productId && b.count > 0 && !taken.has(b.id));
      if (index >= 0) return { kind: 'cell', sceneId: SCENE_ID.WAREHOUSE, rackId: rack.id, index, boxId: rack.cells[index].id };
    }
    const item = (warehouse.items ?? []).find((it) => it.kind === 'box' && it.productId === productId && it.count > 0 && !taken.has(it.id));
    return item ? { kind: 'floor', sceneId: SCENE_ID.WAREHOUSE, boxId: item.id } : null;
  }

  #seller(dt, m, game) {
    const task = m.task;
    if (task.step === 'to-source' || task.step === 'pick') {
      if (!this.#takeSource(dt, m, game)) return;
      task.step = 'to-shelf';
      return;
    }
    if (task.step === 'to-shelf' || task.step === 'stock') {
      const shelf = game.hall.objects.find((o) => o.id === task.shelfId);
      if (!shelf) {
        task.step = 'dispose'; // стеллаж убрали — коробку убрать
        return;
      }
      if (task.step === 'to-shelf') {
        if (this.#goTo(dt, m, game, SCENE_ID.HALL, standGoals(game.hall, shelf), `shelf:${shelf.id}`, STAFF_SPEED)) {
          m.direction = 'up';
          this.#startAction(m, 'stock', STOCK_SECONDS, shelf.id);
        }
        return;
      }
      // Стеллаж начали переносить — продавец ждёт, пока его поставят (docs/14 §4.5).
      if (game.movingObjectIds?.().has(shelf.id)) return;
      if (!this.#tickAction(dt, m)) return;
      // Только в слоты с тем же товаром ассортимента: ассортимент не меняется (docs/06 §13).
      let moved = 0;
      shelf.slots.forEach((slot, index) => {
        if (slot.assignedProductId === task.productId && canStockSlot(shelf, index, m.carrying)) moved += stockToSlot(shelf, index, m.carrying);
      });
      if (moved > 0) {
        game.popups.push({ sceneId: SCENE_ID.HALL, objectId: shelf.id, slot: shelf.slots.findIndex((s) => s.productId === task.productId), text: '+' + moved, remaining: 1 });
        this.#completed(m); // пополнил один стеллаж
      }
      task.step = 'dispose';
      return;
    }
    // Пустую коробку — в мусорку (+$8), с товаром — обратно на склад.
    if (task.step === 'dispose') task.step = m.carrying?.count > 0 ? 'to-rack' : 'to-trash';
    if (task.step === 'to-trash' || task.step === 'trash') {
      const trash = game.hall.objects.find((o) => o.type === 'trash-can');
      if (!trash) {
        this.#dropCarried(game, m);
        this.#release(m);
        return;
      }
      if (task.step === 'to-trash') {
        if (this.#goTo(dt, m, game, SCENE_ID.HALL, standGoals(game.hall, trash), `trash:${trash.id}`, STAFF_SPEED)) this.#startAction(m, 'trash', TRASH_SECONDS, trash.id);
        return;
      }
      if (!this.#tickAction(dt, m)) return;
      m.carrying = null;
      game.applyMoney('boxes', EMPTY_BOX_REWARD_CENTS);
      this.#release(m);
      return;
    }
    this.#carryToRack(dt, m, game, STAFF_SPEED, () => {});
  }

  /** Дойти до коробки-источника и взять её. @returns {boolean} коробка в руках */
  #takeSource(dt, m, game) {
    const task = m.task;
    const { source } = task;
    const scene = game.scenes.get(source.sceneId);
    if (source.kind === 'cell') {
      const rack = scene.objects.find((o) => o.id === source.rackId);
      if (!rack || rack.cells[source.index]?.id !== source.boxId) {
        this.#release(m); // коробку забрали — новая задача
        return false;
      }
      if (task.step === 'to-source') {
        if (this.#goTo(dt, m, game, source.sceneId, standGoals(scene, rack), `rack:${rack.id}`, STAFF_SPEED)) {
          m.direction = 'up';
          this.#startAction(m, 'pick', PICK_SECONDS, rack.id);
        }
        return false;
      }
      if (!this.#tickAction(dt, m)) return false;
      m.carrying = takeBoxFromCell(rack, source.index);
      return true;
    }
    const item = (scene.items ?? []).find((it) => it.id === source.boxId);
    if (!item) {
      this.#release(m);
      return false;
    }
    if (task.step === 'to-source') {
      if (this.#goTo(dt, m, game, source.sceneId, itemGoals(item), `box:${item.id}`, STAFF_SPEED)) this.#startAction(m, 'pick', PICK_SECONDS);
      return false;
    }
    if (!this.#tickAction(dt, m)) return false;
    m.carrying = takeItem(scene, item.id);
    return true;
  }

  /**
   * Отнести коробку из рук на место складского стеллажа (task.cell). Место заняли — другое свободное;
   * свободных нет — оставить коробку на полу рядом (docs/06 §12).
   */
  #carryToRack(dt, m, game, speed, onDone) {
    const task = m.task;
    const warehouse = game.scenes.get(SCENE_ID.WAREHOUSE);
    if (task.step === 'to-rack' || task.step === 'put') {
      let rack = task.cell && warehouse.objects.find((o) => o.id === task.cell.rackId);
      if (!rack || rack.cells[task.cell.index] !== null) {
        task.cell = this.#freeCell(game, m);
        rack = task.cell && warehouse.objects.find((o) => o.id === task.cell.rackId);
        task.timer = 0;
        task.step = 'to-rack';
      }
      if (!rack) {
        // Склад заполнен: коробка остаётся у стеллажей (или где сотрудник стоит).
        if (m.sceneId !== SCENE_ID.WAREHOUSE) {
          const anyRack = warehouse.objects.find((o) => o.cells);
          if (anyRack && !this.#goTo(dt, m, game, SCENE_ID.WAREHOUSE, standGoals(warehouse, anyRack), 'rack-full', speed)) return;
        }
        this.#dropCarried(game, m);
        onDone();
        this.#release(m);
        return;
      }
      if (task.step === 'to-rack') {
        if (this.#goTo(dt, m, game, SCENE_ID.WAREHOUSE, standGoals(warehouse, rack), `rack:${rack.id}`, speed)) {
          m.direction = 'up';
          this.#startAction(m, 'put', PICK_SECONDS, rack.id);
        }
        return;
      }
      if (!this.#tickAction(dt, m)) return;
      putBox(rack, task.cell.index, m.carrying);
      m.carrying = null;
      onDone();
      this.#release(m);
    }
  }

  /** Свободное место складского стеллажа, не обещанное другому сотруднику. */
  #freeCell(game, self) {
    const reserved = new Set(this.members.filter((x) => x !== self && x.task?.cell).map((x) => `${x.task.cell.rackId}@${x.task.cell.index}`));
    const warehouse = game.scenes.get(SCENE_ID.WAREHOUSE);
    for (const rack of warehouse.objects) {
      if (!rack.cells) continue;
      const index = rack.cells.findIndex((b, i) => b === null && !reserved.has(`${rack.id}@${i}`));
      if (index >= 0) return { rackId: rack.id, index };
    }
    return null;
  }

  /** Коробки, за которыми уже идёт другой сотрудник. */
  #reservedBoxIds() {
    const ids = new Set();
    for (const x of this.members) {
      if (x.task?.boxId) ids.add(x.task.boxId);
      if (x.task?.source?.boxId) ids.add(x.task.source.boxId);
    }
    return ids;
  }

  // ---------- общее ----------

  /** Действие на месте: длительность делится на скорость, скорость берётся при начале действия (docs/06 §7). */
  #startAction(m, step, baseSeconds, objectId = null) {
    m.task.step = step;
    m.task.timer = taskSeconds(m, baseSeconds);
    m.task.objectId = objectId;
  }

  /** @returns {boolean} действие закончилось */
  #tickAction(dt, m) {
    m.task.timer -= dt;
    if (m.task.timer > 0) return false;
    m.task.timer = 0;
    m.task.objectId = null;
    return true;
  }

  /** Завершённая задача: +1% эффективности, не больше 200% (docs/06 §5). */
  #completed(m) {
    m.efficiency = Math.min(MAX_EFFICIENCY, m.efficiency + EFFICIENCY_PER_TASK);
  }

  #dropCarried(game, m) {
    if (!m.carrying) return;
    dropItem(game.scenes.get(m.sceneId), m.carrying, m.x, m.y);
    m.carrying = null;
  }

  #waitTile(index) {
    return OFFICE_WAIT_TILES[index % OFFICE_WAIT_TILES.length];
  }

  /** Без задачи — в кабинет, на своё место ожидания (пользователь 2026-12-07). */
  #goWait(dt, m, game) {
    m.seatedAt = null;
    const [col, row] = this.#waitTile(this.members.indexOf(m));
    if (this.#goTo(dt, m, game, SCENE_ID.OFFICE, [{ col, row }], 'wait', STAFF_SPEED)) m.direction = 'down';
  }

  /**
   * Дойти до клеток goals в сцене sceneId: в другой сцене — сначала к двери, через неё (как игрок),
   * дальше по месту. @returns {boolean} дошёл
   */
  #goTo(dt, m, game, sceneId, goals, routeId, speed) {
    const scene = game.scenes.get(m.sceneId);
    if (m.sceneId !== sceneId) {
      const door = nextDoor(game.scenes, m.sceneId, sceneId);
      if (!door) return false;
      if (walkTo(m, dt, staffPassable(scene), [{ col: door.col, row: door.row }], `door:${m.sceneId}:${door.toScene}`, speed)) {
        m.sceneId = door.toScene;
        placeAt(m, door.spawnCol, door.spawnRow);
      }
      return false;
    }
    return walkTo(m, dt, staffPassable(scene), goals, routeId, speed);
  }
}


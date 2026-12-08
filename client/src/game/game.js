// Корневой объект игрового состояния. Не знает про DOM и Canvas.

import { GAME_CONFIG } from '../core/config.js';
import { createScenes, SCENE_ID } from './world/scenes.js';
import { ObjectIdGenerator } from './world/world-objects.js';
import { PlayerSession } from './player/player-session.js';
import {
  EMPTY_BOX_REWARD_CENTS,
  STARTING_BALANCE_CENTS,
  dropItem,
  isEmptyBox,
  pickupTargets,
  takeItem,
} from './items/floor-items.js';
import {
  BOX_CAPACITY,
  TransferTimer,
  canStockSlot,
  canTakeSlot,
  stockToSlot,
  takeFromSlot,
} from './items/stock.js';
import { RACK_COLUMNS, putBox, takeBoxFromCell } from './items/rack.js';
import { objectRect } from './world/equipment-catalog.js';
import { DAY_SUMMARY_SECONDS, DayCycle } from './economy/day-cycle.js';
import { Ledger } from './economy/ledger.js';
import { Market } from './economy/pricing.js';
import { DiscountBook, discountLimit, uniqueShelfProducts } from './economy/discounts.js';
import { Progression } from './economy/progression.js';
import { ShopStats } from './economy/statistics.js';
import { AchievementBook } from './achievements/achievements.js';
import { CustomerSystem, checkoutSpot } from './customers/customers.js';
import { Notifications } from './notifications.js';
import { StaffSystem } from './staff/staff.js';
import { clearGoods, isDetainable, returnGoods } from './security/theft.js';
import { INTERACT_RADIUS, distanceToRect } from './interaction/targets.js';
import { CLEAN_SECONDS, dirtOf, placeMop, removeDirt, returnMop } from './cleaning/dirt.js';
import { REASON_TEXT, Reputation } from './reputation/reputation.js';
import {
  BUILD_CATALOG,
  BUILD_SCENES,
  BuildMode,
  buildCancel,
  buildInteract,
  buildRedo,
  buildSell,
  buildUndo,
  updateCursor,
} from './building/build-mode.js';

/** Намерение игрока, в котором есть только движение (для тестов и простых вызовов). */
export const moveIntent = (move) => ({
  move,
  interactPressed: false,
  interactHeld: false,
  switchDir: 0,
  takePressed: false,
  takeHeld: false,
  nav: { x: 0, y: 0 },
  pointId: null,
  pointClick: false,
  dropPressed: false,
  dropHeld: false,
  undoPressed: false,
  redoPressed: false,
  buildTile: null,
});

/** Сколько секунд видно «+$8» у баланса (пользователь: «пару секунд»). */
export const BALANCE_CHANGE_SECONDS = 2;
/** Сколько секунд видна надпись над слотом. ВРЕМЕННО. */
export const POPUP_SECONDS = 1;

/** Аренда: $200 в день, +$40 за каждое купленное расширение зала или склада (пользователь 2026-12-07). */
export const BASE_RENT_CENTS = 100 * 100; // пользователь 2026-12-08 (было $200)
export const RENT_PER_EXPANSION_CENTS = 40 * 100;

/**
 * Где игрок оказывается в начале нового дня: торговый зал (пользователь 2026-12-07),
 * у двери в кабинет, клетка (1, 7) — подтверждено пользователем 2026-12-07.
 */
export const DAY_START_POINT = Object.freeze({ sceneId: SCENE_ID.HALL, col: 1, row: 7 });
/** Как часто проверять условия достижений, с. */
const ACHIEVEMENT_CHECK_SECONDS = 0.5;

/** ID сессии игрока одиночной игры (и Host до открытия комнаты). */
export const LOCAL_SESSION_ID = 'local';

/** Стоящий на месте игрок без нажатий: так шагают игроки, от которых на этом шаге нет намерения. */
const IDLE_INTENT = Object.freeze(moveIntent({ x: 0, y: 0 }));

/** Стеллажи, с которыми игрок перекладывает товар. */
const SHELF_TYPES = new Set(['shelf-small', 'wall-shelf']);

export class Game {
  /**
   * @param {{ rng?: () => number, thiefChance?: number, dirtChance?: number }} [options]  rng — случайные числа
   *   покупателей (тесты задают свой); thiefChance — доля воров (по умолчанию docs/05 §9, тесты задают 0);
   *   dirtChance — доля покупателей, оставляющих пятно (по умолчанию docs/05 §12)
   */
  constructor({ rng = Math.random, thiefChance, dirtChance } = {}) {
    /** Генератор постоянных ID объектов; его счётчик сохраняется вместе с миром. */
    this.objectIds = new ObjectIdGenerator();
    this.scenes = createScenes(this.objectIds);
    // Одна швабра лежит в кабинете (пользователь 2026-12-07).
    placeMop(this.scenes, this.objectIds, GAME_CONFIG.tileSize);
    /**
     * Игроки (этап 14а): ключ — ID сессии, порядок вставки — порядок входа. Первая сессия — Host
     * (в одиночной игре — единственный игрок). Поля game.player, game.carrying и т. п. относятся
     * к текущей сессии (#active): во время шага игрока — к нему, в остальное время — к focusId.
     * @type {Map<string, PlayerSession>}
     */
    this.sessions = new Map();
    /** Чья сессия «своя» для чтения game.player и т. п. (клиент — свой игрок, сервер — Host). */
    this.focusId = LOCAL_SESSION_ID;
    const first = new PlayerSession({ id: LOCAL_SESSION_ID });
    this.sessions.set(first.id, first);
    // Новая игра начинается в кабинете (docs/04 §1: «Игрок находится в кабинете»).
    first.player.placeAtTile(SCENE_ID.OFFICE, 4, 6);
    /** Дополнительные цели (демо `?debug=targets`). Остальные цели строятся каждый шаг. */
    this.targets = [];
    /** Деньги магазина: баланс, статьи за день, валовая выручка (docs/04: стартовый $1,500). */
    this.ledger = new Ledger(STARTING_BALANCE_CENTS);
    /** Закупочные и розничные цены товаров. */
    this.market = new Market();
    this.discounts = new DiscountBook();
    this.progression = new Progression();
    /** Итоги прошлых дней и показатели за всё время (вкладка «Финансы и статистика», этап 12г). */
    this.stats = new ShopStats();
    /** Достижения магазина (docs/12). */
    this.achievements = new AchievementBook();
    this.achievementTimer = 0;
    /** Репутация магазина (docs/01: старт 100): штрафы раз в игровой час, восстановление в конце дня (этап 10в). */
    this.rep = new Reputation();
    this.day = new DayCycle();
    /** Купленные расширения зала и склада (этап 11) — от них растёт аренда. */
    this.expansions = 0;
    /** Расширения по помещениям (этап 11б). */
    this.expansionsBy = { hall: 0, warehouse: 0 };
    /** Сотрудники (этап 9, docs/06): найм на компьютере, зарплаты в начале дня, работа в рабочий день. */
    this.staff = new StaffSystem({ rng });
    /** Результаты выполненных команд по commandId: повтор не выполняется второй раз (docs/03). */
    this.processedCommands = new Map();
    /** Результаты команд игроков (commands.js) по «игрок + commandId» — для повторов (docs/03 §10). */
    this.commandResults = new Map();
    /** Итоги закончившегося дня, пока они на экране. @type {{ day: number, stats: object, remaining: number } | null} */
    this.daySummary = null;
    /** Поражение: денег не хватило на аренду (docs/04 §2). @type {{ day: number, reason: string, stats: object } | null} */
    this.defeat = null;
    /** Название магазина (этап 14в, S14в-1): задаёт Host при открытии комнаты; null — «Магазин <никнейм Host>». */
    this.shopName = null;
    /** Покупатели, план дня и очереди касс (этап 8). */
    this.customers = new CustomerSystem({ rng, thiefChance, dirtChance });
    /** Сколько ещё секунд мигают антикражные ворота (вор с товаром прошёл через них). */
    this.alarmSeconds = 0;
    /** Уведомления справа снизу (docs/09 §10). */
    this.notifications = new Notifications();
    /** Изменения баланса для всплывающего текста у баланса («+$8»). Только отображение. */
    this.balanceChanges = [];
    /** Всплывающие надписи над слотами («+16», «−1»). Только отображение. */
    this.popups = [];
  }

  // ---------- Игроки (этап 14а) ----------

  /** Сессия, к которой сейчас относятся game.player, game.carrying и т. п. */
  get #active() {
    return this.#stepping ?? this.sessions.get(this.focusId) ?? this.sessions.values().next().value;
  }

  /** Сессия, чей шаг сейчас выполняется (update); null — вне шага игрока. */
  #stepping = null;

  /** Сессия «своего» игрока: клиент — тот, кто играет на этом устройстве; сервер — Host. */
  get focusSession() {
    return this.#active;
  }

  get sessionList() {
    return [...this.sessions.values()];
  }

  /**
   * Новый игрок комнаты появляется в торговом зале у двери в кабинет — точке начала дня (пользователь 2026-12-08).
   * @returns {PlayerSession}
   */
  addSession({ id, nickname = '', order = this.sessions.size }) {
    if (this.sessions.has(id)) return this.sessions.get(id);
    const session = new PlayerSession({ id, nickname, order });
    session.player.placeAtTile(DAY_START_POINT.sceneId, DAY_START_POINT.col, DAY_START_POINT.row);
    this.sessions.set(id, session);
    return session;
  }

  /**
   * Связь с игроком потеряна или восстановлена (этап 14б, docs/03 §13). Пока сервер ждёт (30 с), персонаж стоит.
   * При обрыве сразу: швабра — в кабинет, оплата на его кассе отменяется (14_EDGE_CASES §7.4), касса свободна,
   * перекладывание прерывается. Компьютер остаётся за ним (docs/09 §8); коробка — в руках.
   * @returns {boolean} сессия есть
   */
  setSessionOffline(id, offline) {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.offline = offline;
    if (!offline) return true;
    if (session.carrying?.kind === 'mop') {
      const mop = session.carrying;
      session.carrying = null;
      this.#withSession(session, () => {
        this.carrying = mop;
        returnMop(this, GAME_CONFIG.tileSize);
      });
    }
    if (session.cashier) {
      const customer = this.customers.serviceAt(session.cashier.checkoutId);
      if (customer) customer.scanned = 0;
      session.cashier = null;
    }
    // Удержание E прерывается само: без связи ввод пустой, кнопка «отпущена».
    session.transfer = null;
    return true;
  }

  /** Закрыть компьютер и строительство у игрока (гостям — при отключении Host, docs/03 §15). */
  closeComputerOf(id) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.computerOpen = false;
    session.build = null;
  }

  /**
   * Игрок ушёл (docs/03 §13): швабра сразу возвращается в кабинет, коробка остаётся на полу под ним.
   * Host (первую сессию) удалить нельзя.
   */
  removeSession(id) {
    const session = this.sessions.get(id);
    if (!session || session === this.sessionList[0]) return false;
    const item = session.carrying;
    session.carrying = null;
    if (item?.kind === 'mop') {
      this.#withSession(session, () => {
        this.carrying = item;
        returnMop(this, GAME_CONFIG.tileSize);
      });
    } else if (item) dropItem(this.scenes.get(session.player.sceneId), item, session.player.x, session.player.y);
    this.sessions.delete(id);
    return true;
  }

  /** Выполнить fn так, будто game.player и т. п. — поля этой сессии. */
  #withSession(session, fn) {
    const previous = this.#stepping;
    this.#stepping = session;
    try {
      return fn();
    } finally {
      this.#stepping = previous;
    }
  }

  /** Выполнить действие от имени игрока (команды сервера, этап 14а). */
  asSession(sessionId, fn) {
    const session = this.sessions.get(sessionId);
    if (!session) return { ok: false, code: 'NO_PLAYER', reason: 'Игрок не в комнате' };
    return this.#withSession(session, fn);
  }

  /** За этой кассой стоит игрок (любой). */
  playerAtCheckout(checkoutId) {
    return this.sessionList.some((s) => s.cashier?.checkoutId === checkoutId);
  }

  /**
   * Оборудование, которое сейчас переносят в режиме строительства: с ним взаимодействовать нельзя
   * (docs/14 §4.5, решение пользователя S16д-5а 2026-12-08).
   * @returns {Set<string>}
   */
  movingObjectIds() {
    const ids = new Set();
    for (const s of this.sessions.values()) if (s.build?.held) ids.add(s.build.held.id);
    return ids;
  }

  /** Компьютером пользуется другой игрок (компьютер — один пользователь, docs/09 §8). */
  computerTakenByOther() {
    const me = this.#active;
    return this.sessionList.some((s) => s !== me && (s.computerOpen || s.build));
  }

  // Поля текущего игрока (#active): персонаж, взаимодействие, руки, касса, компьютер, строительство, меню.
  get player() {
    return this.#active.player;
  }

  set player(value) {
    this.#active.player = value;
  }

  get interaction() {
    return this.#active.interaction;
  }

  set interaction(value) {
    this.#active.interaction = value;
  }

  get carrying() {
    return this.#active.carrying;
  }

  set carrying(value) {
    this.#active.carrying = value;
  }

  get transfer() {
    return this.#active.transfer;
  }

  set transfer(value) {
    this.#active.transfer = value;
  }

  get cashier() {
    return this.#active.cashier;
  }

  set cashier(value) {
    this.#active.cashier = value;
  }

  get computerOpen() {
    return this.#active.computerOpen;
  }

  set computerOpen(value) {
    this.#active.computerOpen = value;
  }

  get build() {
    return this.#active.build;
  }

  set build(value) {
    this.#active.build = value;
  }

  get menuOpen() {
    return this.#active.menuOpen;
  }

  set menuOpen(value) {
    this.#active.menuOpen = value;
  }

  get lastInteractionEvent() {
    return this.#active.lastInteractionEvent;
  }

  set lastInteractionEvent(value) {
    this.#active.lastInteractionEvent = value;
  }

  /** Баланс в центах. Меняется только через applyMoney (журнал); запись — для отладки и тестов. */
  get balanceCents() {
    return this.ledger.balanceCents;
  }

  set balanceCents(cents) {
    this.ledger.balanceCents = cents;
  }

  /** Покупатели в магазине и по пути в него или из него: пока они есть, день не заканчивается. */
  get customersInside() {
    return this.customers.activeCount;
  }

  get hall() {
    return this.scenes.get(SCENE_ID.HALL);
  }

  /** Репутация 0–100 (влияет на поток следующего дня, docs/04 §7). */
  get reputation() {
    return this.rep.value;
  }

  set reputation(value) {
    this.rep.value = Math.max(0, Math.min(100, value));
  }

  /** Аренда за день. */
  get rentCents() {
    return BASE_RENT_CENTS + RENT_PER_EXPANSION_CENTS * this.expansions;
  }

  /** Изменение баланса со статьёй; у баланса на пару секунд всплывает «+$N» / «−$N». */
  applyMoney(category, cents) {
    if (cents === 0) return;
    this.ledger.record(category, cents);
    this.balanceChanges.push({ cents, remaining: BALANCE_CHANGE_SECONDS });
    if (category === 'sales') this.progression.update(this.ledger.grossRevenueCents);
    // Награда за пустую коробку в мусорке — одна коробка (игрок или продавец).
    if (category === 'boxes' && cents > 0) this.stats.boxesTrashed += 1;
  }

  // ---------- Рабочий день (компьютер, вкладка «Рабочий день»; пользователь 2026-12-07) ----------

  /** Компьютер — один пользователь (docs/09 §8): занятый другим игроком не открывается. */
  openComputer() {
    if (this.computerTakenByOther()) {
      this.interaction.showMessage('Компьютер занят');
      return { ok: false, code: 'BUSY', reason: 'Компьютер занят' };
    }
    this.computerOpen = true;
    this.transfer = null;
    return { ok: true };
  }

  /**
   * Вкладка «Строительство»: компьютер скрывается, на сцене — курсор (пользователь 2026-12-07).
   * @param {string} sceneId  'hall' или 'warehouse'
   * @param {string | null} typeId  что покупается; null — «Переставить / продать»
   */
  enterBuild(sceneId, typeId = null) {
    if (!BUILD_SCENES.includes(sceneId)) return { ok: false, reason: 'Здесь строить нельзя' };
    if (typeId && !BUILD_CATALOG[sceneId].includes(typeId)) return { ok: false, reason: 'Это оборудование здесь не продаётся' };
    this.build = new BuildMode(sceneId, this.scenes.get(sceneId), typeId);
    this.computerOpen = false;
    this.transfer = null;
    return { ok: true };
  }

  /** Выход из режима строительства — обратно к компьютеру; история отмены сбрасывается. */
  exitBuild() {
    if (!this.build) return;
    this.build = null;
    this.computerOpen = true;
  }

  /** Компьютер закрывается только кнопкой X (docs/09 §8). */
  closeComputer() {
    this.computerOpen = false;
  }

  // ---------- Скидки (docs/04 §5): вкладка компьютера «Скидки» (пользователь 2026-12-07, планшеты отменены) ----------

  /** Сколько товаров сейчас может быть со скидкой: 3 или 5 по числу разных товаров на полках. */
  get discountLimit() {
    return discountLimit(uniqueShelfProducts(this.hall));
  }

  /** @returns {{ ok: boolean, reason?: string }} */
  applyDiscount(productId, percent) {
    const result = this.discounts.apply(productId, percent, uniqueShelfProducts(this.hall));
    if (result.ok) this.stats.discountsApplied += 1;
    return result;
  }

  /** Досрочная отмена: снова назначить скидку этому товару сегодня нельзя. */
  cancelDiscount(productId) {
    return this.discounts.cancel(productId);
  }

  // ---------- Меню паузы (docs/09 §7, этап 12а) ----------

  /**
   * Почему меню паузы сейчас открыть нельзя; null — можно.
   * Нельзя во время ремонта и уборки (удержание действия, docs/09 §7). ВРЕМЕННО: также при открытом
   * компьютере, в режиме строительства и после поражения — у них свои кнопки выхода.
   */
  menuBlockReason() {
    if (this.interaction.isHolding) return 'Сначала закончите действие';
    if (this.computerOpen || this.build) return 'Сначала закройте компьютер';
    if (this.defeat) return 'Игра окончена';
    return null;
  }

  /**
   * @param {{ force?: boolean }} [options]  force — открыть в любом случае (возврат на вкладку, docs/10 §5)
   * @returns {{ ok: boolean, reason?: string }}
   */
  openMenu({ force = false } = {}) {
    const reason = force ? null : this.menuBlockReason();
    if (reason) return { ok: false, reason };
    this.menuOpen = true;
    return { ok: true };
  }

  closeMenu() {
    this.menuOpen = false;
  }

  /** «Начать рабочий день»: магазин открывается, часы идут с 08:00. */
  startWorkDay() {
    const result = this.day.start();
    if (result.ok) {
      this.customers.startDay(this, this.hall);
      this.rep.startDay(this.day.minutes);
    }
    return result;
  }

  /**
   * «Закончить рабочий день» (= закрытие магазина): после 22:00 и без покупателей внутри.
   * Списывается аренда; если на неё не хватает денег — поражение. Затем 5 секунд итогов и следующий день.
   */
  endWorkDay() {
    const reason = this.day.endBlockReason(this.customersInside);
    if (reason) return { ok: false, reason };
    const rent = this.rentCents;
    if (!this.ledger.canAfford(rent)) {
      this.day.phase = 'defeat';
      this.#closeAllComputers();
      this.defeat = { day: this.day.day, reason: 'Не хватило денег на аренду', stats: this.ledger.dayStats() };
      return { ok: true, defeat: true };
    }
    this.applyMoney('rent', -rent);
    // Неподобранный брошенный ворами товар исчезает в конце дня (docs/05 §9).
    clearGoods(this.scenes);
    // Швабра возвращается в кабинет (docs/08 §11); пятна остаются (пользователь 2026-12-07).
    returnMop(this, GAME_CONFIG.tileSize);
    // Коробка в руках остаётся на полу под игроком (docs/14 §8.3, решение пользователя S16д-4а 2026-12-08).
    for (const s of this.sessions.values()) {
      if (s.carrying?.kind !== 'box') continue;
      const box = s.carrying;
      s.carrying = null;
      s.transfer = null;
      dropItem(this.scenes.get(s.player.sceneId), box, s.player.x, s.player.y);
    }
    // −1 за каждый отсутствующий товар (пользователь 2026-12-08); без штрафов за день — восстановление.
    const rep = this.rep.endDay();
    if (rep.missingAmount !== 0) this.notifications.push(`Репутация ${rep.missingAmount}: ${REASON_TEXT.missing} (${rep.missing})`, 'warning');
    this.day.phase = 'summary';
    this.#closeAllComputers();
    this.stats.closeDay({ day: this.day.day, stats: this.ledger.dayStats(), reputation: this.reputation });
    this.#checkAchievements(0, true);
    this.daySummary = {
      day: this.day.day,
      stats: this.ledger.dayStats(),
      reputation: { from: this.rep.dayStartValue, to: this.reputation },
      remaining: DAY_SUMMARY_SECONDS,
    };
    return { ok: true, defeat: false };
  }

  /** Итоги дня и поражение закрывают компьютер и строительство у всех игроков. */
  #closeAllComputers() {
    for (const s of this.sessions.values()) {
      s.computerOpen = false;
      s.build = null;
    }
  }

  /**
   * Начало следующего дня (docs/04 §3, PROJECT_SPEC §7): пересчёт закупочных цен по продажам прошлого дня,
   * скидки прошлого дня заканчиваются, зарплаты списываются до открытия; игрок — в торговом зале.
   */
  #beginNextDay() {
    this.daySummary = null;
    this.day.nextDay();
    this.ledger.newDay();
    this.stats.newDay();
    this.market.recalcForNewDay();
    this.discounts.newDay();
    // Зарплаты; на кого не хватило — уволен (docs/06 §4). Host видит только общую сумму дефицита.
    const pay = this.staff.paySalaries(this);
    if (pay.fired > 0) {
      const deficit = Math.ceil(pay.deficitCents / 100);
      this.notifications.push('Не хватило $' + deficit + ' на зарплаты. Уволено: ' + pay.fired, 'error');
    }
    for (const s of this.sessions.values()) {
      s.transfer = null;
      s.cashier = null;
      s.player.placeAtTile(DAY_START_POINT.sceneId, DAY_START_POINT.col, DAY_START_POINT.row);
    }
  }

  get currentScene() {
    return this.scenes.get(this.player.sceneId);
  }

  /**
   * Торговый стеллаж рядом с игроком, у которого пустые руки: над ним — список товара на полках
   * (пользователь 2026-12-07). С коробкой в руках — подпись выбранной полки, как раньше.
   * @returns {object | null}
   */
  get inspectedShelf() {
    if (this.carrying || this.cashier || this.computerOpen || this.build || this.menuOpen) return null;
    const scene = this.currentScene;
    if (scene !== this.hall) return null;
    const ts = GAME_CONFIG.tileSize;
    let best = null;
    let bestDistance = INTERACT_RADIUS;
    for (const object of scene.objects) {
      if (!object.slots) continue;
      const distance = distanceToRect(this.player.x, this.player.y, objectRect(object, ts));
      if (distance <= bestDistance) {
        best = object;
        bestDistance = distance;
      }
    }
    return best;
  }

  /**
   * Шаг симуляции: общий мир один раз, затем каждый игрок по порядку входа — так при споре за один
   * предмет, компьютер или кассу побеждает первый зарегистрированный запрос (docs/03 §8).
   * @param {number} dt секунды
   * @param {object | Map<string, object>} intent  намерение своего игрока (focusId) или намерения по ID сессий;
   *   игрок без намерения на этом шаге стоит
   * @returns {object[]} события взаимодействия своего игрока (при Map — всех игроков, с полем sessionId)
   */
  update(dt, intent) {
    const intents = intent instanceof Map ? intent : new Map([[this.focusSession.id, intent]]);
    if (!this.#updateWorld(dt)) return [];
    this.#detainAttempts = [];
    const stepped = [];
    for (const session of this.sessionList) {
      // Игрок без связи стоит (этап 14б): его ввод не приходит, сервер ждёт возвращения.
      const own = session.offline ? IDLE_INTENT : intents.get(session.id) ?? IDLE_INTENT;
      stepped.push([session, this.#withSession(session, () => this.#updateSession(dt, own))]);
    }
    this.#resolveDetains();
    const all = [];
    for (const [session, events] of stepped) {
      if (intent instanceof Map) for (const e of events) all.push({ ...e, sessionId: session.id });
      else if (session === this.focusSession) all.push(...events);
    }
    return all;
  }

  /** Попытки задержать вора за текущий шаг: { session, thiefId, distance, events }. */
  #detainAttempts = [];

  /**
   * Несколько игроков за один шаг задерживают одного вора — задерживает ближайший (docs/14 §4.4,
   * решение пользователя S16д-6а 2026-12-08); при равенстве — первый по порядку входа.
   */
  #resolveDetains() {
    const winners = new Map();
    for (const attempt of this.#detainAttempts) {
      const best = winners.get(attempt.thiefId);
      if (!best || attempt.distance < best.distance) winners.set(attempt.thiefId, attempt);
    }
    this.#detainAttempts = [];
    for (const { session, thiefId, events } of winners.values()) {
      const thief = this.customers.customers.find((c) => c.id === thiefId);
      if (!thief) continue;
      this.#withSession(session, () => {
        if (!this.customers.detain(this, this.hall, thief)) return;
        const event = { type: 'detain', targetId: thief.id };
        events.push(event);
        this.lastInteractionEvent = event;
      });
    }
  }

  /** Общий мир за шаг. @returns {boolean} false — игра стоит (поражение) */
  #updateWorld(dt) {
    // Поражение: игра стоит до новой игры. Итоги дня — 5 секунд, затем следующий день.
    if (this.defeat) return false;
    if (this.daySummary) {
      this.daySummary.remaining -= dt;
      if (this.daySummary.remaining <= 0) this.#beginNextDay();
    }
    this.day.update(dt);
    this.#tickDisplay(dt);
    this.#checkAchievements(dt);
    // Раз в игровой час — штраф за самую сильную проблему (пользователь 2026-12-07).
    const penalty = this.rep.update(dt, this);
    if (penalty && penalty.amount !== 0) {
      this.notifications.push(`Репутация ${penalty.amount}: ${REASON_TEXT[penalty.reason]}`, 'warning');
    }
    // Покупатели живут независимо от того, где игрок и открыт ли компьютер.
    this.customers.update(dt, this, this.hall);
    this.staff.update(dt, this);
    this.notifications.update(dt, this.computerOpen);
    return true;
  }

  /** Шаг одного игрока: game.player и т. п. здесь — его поля. */
  #updateSession(dt, intent) {
    if (this.computerOpen || this.menuOpen) {
      // Персонаж неподвижно стоит перед компьютером (docs/09 §8) или пока открыто меню паузы (docs/09 §7);
      // мир продолжает симуляцию.
      this.player.update(dt, { x: 0, y: 0 }, this.scenes);
      return [];
    }
    if (this.build) return this.#updateBuild(dt, intent);
    if (this.cashier) return this.#updateCashier(dt, intent);
    // Во время действия с удержанием и перекладывания игрок неподвижен (docs/08 §7).
    const busy = this.interaction.isHolding || this.transfer !== null;
    this.player.update(dt, busy ? { x: 0, y: 0 } : intent.move, this.scenes);

    const scene = this.currentScene;
    const events = this.interaction.update({
      dt,
      player: {
        x: this.player.x,
        y: this.player.y,
        sceneId: this.player.sceneId,
        isMoving: this.player.isMoving,
        footprintHeight: this.player.config.footprintHeight,
      },
      scene,
      tileSize: GAME_CONFIG.tileSize,
      targets: this.#thiefTargetsNear(scene) ?? [...this.targets, ...pickupTargets(scene), ...this.#objectTargets(scene), ...this.#dirtTargets(scene)],
      intent: {
        pressed: intent.interactPressed,
        held: intent.interactHeld,
        switchDir: intent.switchDir,
        nav: intent.nav,
        pointId: intent.pointId,
        pointClick: intent.pointClick,
      },
    });
    for (const event of events) this.#handleInteraction(scene, event, events);
    if (intent.dropPressed && !this.transfer) this.#onDropPressed(scene, events);
    if (intent.takePressed && !this.transfer) this.#onTakePressed();
    this.#updateTransfer(dt, scene, intent, events);
    if (events.length > 0) this.lastInteractionEvent = events[events.length - 1];
    return events;
  }

  /**
   * Режим строительства: игрок стоит у компьютера, управляется курсор (пользователь 2026-12-07).
   * E / клик — купить и поставить, взять или поставить объект; R — продать пустой; Q — отменить перенос или выйти;
   * Z / X (LB / RB, кнопки на экране) — отменить и повторить.
   */
  #updateBuild(dt, intent) {
    const build = this.build;
    this.player.update(dt, { x: 0, y: 0 }, this.scenes);
    updateCursor(dt, this, build, intent);
    const events = [];
    if (intent.undoPressed) buildUndo(this, build);
    else if (intent.redoPressed) buildRedo(this, build);
    else if (intent.interactPressed) {
      const result = buildInteract(this, build);
      events.push({ type: result.ok ? 'build' : 'build-refused', reason: result.reason });
    } else if (intent.takePressed) buildSell(this, build);
    else if (intent.dropPressed && !buildCancel(build)) this.exitBuild();
    return events;
  }

  /**
   * За кассой игрок стоит неподвижно: E сканирует один товар покупателя перед кассой, после последнего
   * оплата проходит сама; Q — выйти из-за кассы (пользователь 2026-12-07).
   */
  #updateCashier(dt, intent) {
    const events = [];
    this.player.update(dt, { x: 0, y: 0 }, this.scenes);
    // Цели не нужны: выбор и рамка сбрасываются, сообщения продолжают гаснуть.
    this.interaction.update({
      dt,
      player: { x: this.player.x, y: this.player.y, sceneId: this.player.sceneId, isMoving: false, footprintHeight: this.player.config.footprintHeight },
      scene: this.currentScene,
      tileSize: GAME_CONFIG.tileSize,
      targets: [],
      intent: { pressed: false, held: false, switchDir: 0, nav: { x: 0, y: 0 }, pointId: null, pointClick: false },
    });
    const checkoutId = this.cashier.checkoutId;
    if (intent.dropPressed) {
      this.cashier = null;
      events.push({ type: 'leave-checkout', targetId: checkoutId });
    } else if (intent.interactPressed || intent.pointClick) {
      const result = this.customers.scan(this, checkoutId);
      if (!result.ok) this.interaction.showMessage(result.reason);
      else events.push({ type: result.done ? 'payment' : 'scan', targetId: checkoutId, revenueCents: result.revenueCents });
    }
    if (events.length > 0) this.lastInteractionEvent = events[events.length - 1];
    return events;
  }

  /** E у кассы: встать за неё (с пустыми руками — ВРЕМЕННО, в docs не задано). */
  #enterCheckout(scene, checkout, event) {
    const spot = checkoutSpot(checkout, 'cashierSpot');
    this.transfer = null;
    this.player.placeAtTile(scene.id, spot.col, spot.row);
    this.player.direction = 'down';
    this.cashier = { checkoutId: checkout.id };
    event.checkout = checkout.id;
  }

  /**
   * Достижения проверяются дважды в секунду: новые карточки — уведомлением, каждая отдельно (docs/12 §4).
   * Конец дня проверяется сразу (endWorkDay): итоги дня останавливают время не всегда.
   */
  #checkAchievements(dt, force = false) {
    this.achievementTimer -= dt;
    if (!force && this.achievementTimer > 0) return;
    this.achievementTimer = ACHIEVEMENT_CHECK_SECONDS;
    const wasComplete = this.achievements.complete;
    for (const card of this.achievements.check(this)) this.notifications.push(`Достижение: ${card.name}`, 'success');
    if (!wasComplete && this.achievements.complete) this.notifications.push('Все достижения получены!', 'success');
  }

  /** Всплывающие надписи у баланса и над слотами гаснут со временем. */
  #tickDisplay(dt) {
    for (const change of this.balanceChanges) change.remaining -= dt;
    this.balanceChanges = this.balanceChanges.filter((c) => c.remaining > 0);
    this.alarmSeconds = Math.max(0, this.alarmSeconds - dt);
    for (const popup of this.popups) popup.remaining -= dt;
    this.popups = this.popups.filter((p) => p.remaining > 0);
  }

  /**
   * Цели оборудования, актуальные для того, что в руках.
   * У стеллажа целью становится отдельный слот (решение пользователя 2026-12-07): id «стеллаж#слот».
   */
  #objectTargets(scene) {
    const box = this.carrying?.kind === 'box' ? this.carrying : null;
    const ts = GAME_CONFIG.tileSize;
    const targets = [];
    // С объектом, который обслуживает сотрудник, игрок взаимодействовать не может (docs/06 §8).
    const busy = this.staff.busyObjectIds();
    const moving = this.movingObjectIds();
    for (const object of scene.objects) {
      const rect = objectRect(object, ts);
      const base = { sceneId: scene.id, kind: 'action', holdSeconds: 0, hintKey: 'interact' };
      if (moving.has(object.id)) {
        const reason = object.slots || object.cells ? 'Стеллаж переносят' : 'Оборудование переносят';
        targets.push({ ...base, id: object.id, rect, available: false, unavailableReason: reason });
        continue;
      }
      if (busy.has(object.id)) {
        const reason = object.type === 'checkout' ? 'Касса занята' : 'Занято сотрудником';
        targets.push({ ...base, id: object.id, rect, available: false, unavailableReason: reason });
        continue;
      }
      if (object.cells) {
        targets.push(...this.#rackTargets(scene, object, rect, base));
        continue;
      }
      if (object.type === 'computer-desk') {
        // Компьютер: управление рабочим днём (пользователь 2026-12-07).
        const taken = this.computerTakenByOther();
        targets.push({ ...base, id: object.id, rect, available: !taken, unavailableReason: taken ? 'Компьютер занят' : '', computer: true });
        continue;
      }
      if (object.type === 'checkout') {
        // Касса: встать за неё и обслуживать покупателей. Занятая кассиром-NPC — выше.
        // За кассой стоит другой игрок — занята (docs/03 §8).
        const other = !this.cashier && this.playerAtCheckout(object.id);
        const free = !this.carrying && !other;
        const reason = other ? 'Касса занята' : 'Руки заняты';
        targets.push({ ...base, id: object.id, rect, available: free, unavailableReason: free ? '' : reason, checkout: true });
        continue;
      }
      if (!box) continue;
      if (object.type === 'trash-can') {
        // Пустая коробка выбрасывается в мусорку кнопкой E (решение пользователя).
        const empty = isEmptyBox(box);
        targets.push({ ...base, id: object.id, rect, available: empty, unavailableReason: empty ? '' : 'Выбросить можно только пустую коробку' });
        continue;
      }
      if (!SHELF_TYPES.has(object.type)) continue;
      const slotTargets = [];
      object.slots.forEach((slot, index) => {
        // С товаром: выложить (или добрать тот же товар); пустая коробка: забрать.
        // put — E выкладывает; take — кнопка «забрать» (R / X / □) забирает (решение пользователя 2026-12-07).
        const actions = { put: canStockSlot(object, index, box), take: canTakeSlot(object, index, box) };
        if (!actions.put && !actions.take) return;
        // Левая или правая половина стеллажа: ближайший к игроку слот выбирается первым.
        const half = rect.w / 2;
        const slotRect = { x: rect.x + (index % 2) * half, y: rect.y, w: half, h: rect.h };
        // Первый выбор (решение пользователя 2026-12-07): с товаром — сначала полка с тем же товаром,
        // потом свободная; с пустой коробкой в цели попадают только полки с товаром.
        // Опустевшая полка, где стоял этот же товар, — как полка с ним (пользователь 2026-12-07).
        const target = object.slots[index];
        const sameAssortment = target.count === 0 && target.assignedProductId === box.productId;
        const priority = box.count > 0 && target.count === 0 && !sameAssortment ? 1 : 0;
        const grid = { group: object.id, row: Math.floor(index / 2), col: index % 2, priority };
        slotTargets.push({ ...base, id: `${object.id}#${index}`, rect: slotRect, available: true, unavailableReason: '', slot: { objectId: object.id, index }, grid, actions });
      });
      if (slotTargets.length > 0) targets.push(...slotTargets);
      else {
        const reason = box.count > 0 ? 'Нет места для этого товара' : 'Стеллаж пуст';
        targets.push({ ...base, id: object.id, rect, available: false, unavailableReason: reason });
      }
    }
    return targets;
  }

  /**
   * Ячейки складского стеллажа (id «стеллаж@ячейка»): с коробкой в руках — свободные (положить),
   * с пустыми руками — занятые (взять). Столбец ячейки — треть ширины стеллажа: ближайшая выбирается первой.
   */
  #rackTargets(scene, rack, rect, base) {
    const holding = this.carrying?.kind === 'box';
    if (this.carrying && !holding) return [];
    const third = rect.w / RACK_COLUMNS;
    const targets = [];
    rack.cells.forEach((cell, index) => {
      if (holding ? cell !== null : cell === null) return;
      const cellRect = { x: rect.x + (index % RACK_COLUMNS) * third, y: rect.y, w: third, h: rect.h };
      const grid = { group: rack.id, row: Math.floor(index / RACK_COLUMNS), col: index % RACK_COLUMNS, priority: 0 };
      targets.push({ ...base, id: `${rack.id}@${index}`, rect: cellRect, available: true, unavailableReason: '', cell: { objectId: rack.id, index }, grid });
    });
    if (targets.length === 0 && holding) {
      targets.push({ ...base, id: rack.id, rect, available: false, unavailableReason: 'На стеллаже нет места' });
    }
    return targets;
  }

  /**
   * Вор с товаром рядом — единственная цель: E задерживает его (пользователь 2026-12-07), стеллажи
   * и коробки рядом не мешают. До первой кражи вор — обычный покупатель, целью не бывает (docs/05 §9).
   * @returns {object[] | null} цели-воры или null, если рядом таких нет
   */
  #thiefTargetsNear(scene) {
    if (scene !== this.hall) return null;
    const ts = GAME_CONFIG.tileSize;
    const targets = this.customers.thieves.filter(isDetainable).map((c) => ({
      id: `thief:${c.id}`,
      sceneId: scene.id,
      rect: { x: c.x - ts * 0.4, y: c.y - ts * 1.4, w: ts * 0.8, h: ts * 1.4 },
      kind: 'action',
      holdSeconds: 0,
      hintKey: 'interact',
      available: true,
      unavailableReason: '',
      thief: true,
    }));
    const near = targets.filter((t) => distanceToRect(this.player.x, this.player.y, t.rect) <= INTERACT_RADIUS);
    return near.length > 0 ? near : null;
  }

  /**
   * Пятна: со шваброй в руках — удерживать E 3 с (docs/08 §8). С пустыми руками пятно — недоступная цель
   * («Нужна швабра»); с другим предметом в руках пятна не цели. Пятно, которое уже убирает уборщик, недоступно.
   */
  #dirtTargets(scene) {
    const mop = this.carrying?.kind === 'mop';
    if (this.carrying && !mop) return [];
    const ts = GAME_CONFIG.tileSize;
    const cleaning = this.staff.cleaningDirtIds();
    return dirtOf(scene).map((spot) => {
      const busy = cleaning.has(spot.id);
      const available = mop && !busy;
      return {
        id: `dirt:${spot.id}`,
        sceneId: scene.id,
        rect: { x: spot.col * ts + 4, y: spot.row * ts + 4, w: ts - 8, h: ts - 8 },
        kind: 'action',
        holdSeconds: CLEAN_SECONDS,
        hintKey: 'interact',
        available,
        unavailableReason: available ? '' : busy ? 'Убирает уборщик' : 'Нужна швабра',
        dirt: true,
      };
    });
  }

  #handleInteraction(scene, event, events) {
    if (event.type !== 'interact') return;
    if (event.targetId.startsWith('dirt:')) {
      // Удержание закончилось: пятно убрано.
      const id = event.targetId.slice('dirt:'.length);
      if (this.carrying?.kind === 'mop' && removeDirt(scene, id)) {
        this.stats.dirtCleaned += 1;
        events.push({ type: 'clean', targetId: id });
      }
      return;
    }
    if (event.targetId.startsWith('thief:')) {
      // Задержание — после шагов всех игроков: побеждает ближайший (#resolveDetains, docs/14 §4.4).
      const thief = this.customers.customers.find((c) => `thief:${c.id}` === event.targetId);
      if (thief && isDetainable(thief)) {
        const distance = Math.hypot(this.player.x - thief.x, this.player.y - thief.y);
        this.#detainAttempts.push({ session: this.#active, thiefId: thief.id, distance, events });
      }
      return;
    }
    if (event.targetId.includes('@')) {
      this.#rackInteraction(scene, event, events);
      return;
    }
    const item = (scene.items ?? []).find((o) => o.id === event.targetId);
    if (item?.kind === 'goods') {
      // Брошенный вором товар: сразу закупочная цена на баланс, предмет исчезает (пользователь 2026-12-07).
      const cents = returnGoods(this, scene, item);
      events.push({ type: 'return-goods', targetId: item.id, cents });
      return;
    }
    if (item) {
      // Игрок держит только один предмет (docs/08 §2).
      if (this.carrying) {
        this.interaction.showMessage('Руки заняты');
        return;
      }
      this.carrying = takeItem(scene, item.id);
      event.pickedUp = item.id;
      return;
    }
    const [objectId, slotText] = event.targetId.split('#');
    const object = scene.objects.find((o) => o.id === objectId);
    if (!object) return;
    if (object.type === 'computer-desk') {
      this.openComputer();
      event.computer = true;
      return;
    }
    if (object.type === 'checkout') {
      if (!this.carrying && !this.staff.checkoutTaken(object.id) && !this.playerAtCheckout(object.id)) this.#enterCheckout(scene, object, event);
      return;
    }
    if (!this.carrying) return;
    if (object.type === 'trash-can' && isEmptyBox(this.carrying)) {
      // Предмет в мусорке пропадает навсегда, без подтверждения; +$8 за пустую коробку.
      events.push({ type: 'discard', targetId: this.carrying.id });
      this.carrying = null;
      this.applyMoney('boxes', EMPTY_BOX_REWARD_CENTS);
      return;
    }
    if (slotText === undefined || !SHELF_TYPES.has(object.type)) return;
    const index = Number(slotText);
    // E только выкладывает; забирает отдельная кнопка (решение пользователя 2026-12-07).
    if (canStockSlot(object, index, this.carrying)) this.#stock(scene, object, index, events);
  }

  /**
   * Кнопка «забрать» (R / X / □): пока зажата, товар из выбранного слота переходит в коробку —
   * по 1, после 2 секунд по 2. Работает с пустой коробкой и с коробкой того же товара.
   */
  #onTakePressed() {
    const target = this.interaction.hintTarget;
    if (!target?.slot || this.player.isMoving || this.interaction.isHolding) return;
    const box = this.carrying;
    if (box?.kind !== 'box') return;
    if (!target.actions?.take) {
      // Полка с чужим товаром целью не бывает: остаются полная коробка или пустой слот.
      this.interaction.showMessage(box.count >= BOX_CAPACITY ? 'Коробка полная' : 'Слот пуст');
      return;
    }
    this.transfer = { shelfId: target.slot.objectId, slot: target.slot.index, timer: new TransferTimer(0) };
  }

  /** E у ячейки складского стеллажа: положить коробку или взять её (мгновенно, как подбор). */
  #rackInteraction(scene, event, events) {
    const [rackId, cellText] = event.targetId.split('@');
    const rack = scene.objects.find((o) => o.id === rackId);
    const index = Number(cellText);
    if (!rack) return;
    if (this.carrying) {
      if (putBox(rack, index, this.carrying)) {
        events.push({ type: 'store', targetId: event.targetId, boxId: this.carrying.id });
        this.carrying = null;
      }
      return;
    }
    const box = takeBoxFromCell(rack, index);
    if (box) {
      this.carrying = box;
      events.push({ type: 'unstore', targetId: event.targetId, boxId: box.id });
    }
  }

  /** Выложить в слот всё, что помещается. */
  #stock(scene, object, index, events) {
    const moved = stockToSlot(object, index, this.carrying);
    if (moved > 0) {
      events.push({ type: 'stock', targetId: `${object.id}#${index}`, count: moved });
      this.#popup(scene, object, index, '+' + moved);
    }
  }

  /** Всплывающая надпись над слотом («+16», «−1»). Только отображение. */
  #popup(scene, object, slot, text) {
    this.popups.push({ sceneId: scene.id, objectId: object.id, slot, text, remaining: POPUP_SECONDS });
  }

  /** Q / B / ○ — только бросить предмет под ноги (решение пользователя 2026-12-07). */
  #onDropPressed(scene, events) {
    // Пока выполняется действие, сброс невозможен (docs/08 §2).
    if (!this.carrying || this.interaction.isHolding) return;
    this.#dropCarried(scene, events);
  }

  #dropCarried(scene, events) {
    const item = this.carrying;
    this.carrying = null;
    dropItem(scene, item, this.player.x, this.player.y);
    events.push({ type: 'drop', targetId: item.id });
  }

  #updateTransfer(dt, scene, intent, events) {
    const transfer = this.transfer;
    if (!transfer) return;
    const shelf = scene.objects.find((o) => o.id === transfer.shelfId);
    const box = this.carrying;
    // Стеллаж начали переносить — забирать с него нельзя (docs/14 §4.5).
    if (!intent.takeHeld || !shelf || !box || this.movingObjectIds().has(shelf.id)) {
      this.transfer = null;
      return;
    }
    const units = this.transfer.timer.step(dt);
    if (units === 0) return;
    const moved = takeFromSlot(shelf, transfer.slot, box, units);
    this.transfer.timer.moved += moved;
    if (moved > 0) {
      events.push({ type: 'take', targetId: `${shelf.id}#${transfer.slot}`, count: moved });
      this.#popup(scene, shelf, transfer.slot, '-' + moved);
    }
    // Сбор останавливается сам: коробка полная или слот пуст.
    if (box.count >= BOX_CAPACITY) {
      this.interaction.showMessage('Коробка полная');
      this.transfer = null;
    } else if (!canTakeSlot(shelf, transfer.slot, box)) {
      this.interaction.showMessage('Слот пуст');
      this.transfer = null;
    }
  }
}

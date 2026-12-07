// Корневой объект игрового состояния. Не знает про DOM и Canvas.

import { GAME_CONFIG, PLAYER_CONFIG } from '../core/config.js';
import { createScenes, SCENE_ID } from './world/scenes.js';
import { ObjectIdGenerator } from './world/world-objects.js';
import { Player } from './player/player.js';
import { InteractionController } from './interaction/interaction-controller.js';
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

/** Намерение игрока, в котором есть только движение (для тестов и простых вызовов). */
export const moveIntent = (move) => ({
  move,
  interactPressed: false,
  interactHeld: false,
  switchDir: 0,
  nav: { x: 0, y: 0 },
  pointId: null,
  pointClick: false,
  dropPressed: false,
  dropHeld: false,
});

/** Сколько секунд видно «+$8» у баланса (пользователь: «пару секунд»). */
export const BALANCE_CHANGE_SECONDS = 2;
/** Сколько секунд видна надпись над слотом. ВРЕМЕННО. */
export const POPUP_SECONDS = 1;
/**
 * У слота с тем же товаром E различает нажатие (выложить) и удержание (добрать в коробку).
 * Порог удержания, с. ВРЕМЕННО.
 */
export const HOLD_THRESHOLD_SECONDS = 0.3;

/** Стеллажи, с которыми игрок перекладывает товар. */
const SHELF_TYPES = new Set(['shelf-small', 'wall-shelf']);

export class Game {
  constructor() {
    /** Генератор постоянных ID объектов; его счётчик сохраняется вместе с миром. */
    this.objectIds = new ObjectIdGenerator();
    this.scenes = createScenes(this.objectIds);
    this.player = new Player({
      sceneId: SCENE_ID.OFFICE,
      x: 0,
      y: 0,
      config: PLAYER_CONFIG,
      tileSize: GAME_CONFIG.tileSize,
    });
    // Новая игра начинается в кабинете (docs/04 §1: «Игрок находится в кабинете»).
    this.player.placeAtTile(SCENE_ID.OFFICE, 4, 6);
    this.interaction = new InteractionController();
    /** Дополнительные цели (демо `?debug=targets`). Остальные цели строятся каждый шаг. */
    this.targets = [];
    /** Баланс магазина в центах (docs/04: стартовый $15,000). Остальная экономика — этап 7. */
    this.balanceCents = STARTING_BALANCE_CENTS;
    /** Предмет в руках игрока (docs/08: только один). */
    this.carrying = null;
    /**
     * Сбор товара из выбранного слота в пустую коробку при удержании E.
     * pending — E нажата у слота с тем же товаром, ещё не ясно: нажатие или удержание.
     * @type {{ mode: 'take', shelfId: string, slot: number, timer: TransferTimer }
     *      | { mode: 'pending', shelfId: string, slot: number, elapsed: number } | null}
     */
    this.transfer = null;
    /** Изменения баланса для всплывающего текста у баланса («+$8»). Только отображение. */
    this.balanceChanges = [];
    /** Всплывающие надписи над слотами («+16», «−1»). Только отображение. */
    this.popups = [];
    /** Последнее событие взаимодействия (для отладки). */
    this.lastInteractionEvent = null;
  }

  get currentScene() {
    return this.scenes.get(this.player.sceneId);
  }

  /**
   * @param {number} dt секунды
   * @param {{ move: {x:number,y:number}, interactPressed: boolean, interactHeld: boolean,
   *           switchDir: number, dropPressed: boolean, dropHeld: boolean }} intent
   * @returns {object[]} события взаимодействия
   */
  update(dt, intent) {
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
      targets: [...this.targets, ...pickupTargets(scene), ...this.#objectTargets(scene)],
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
    this.#updateTransfer(dt, scene, intent, events);
    for (const change of this.balanceChanges) change.remaining -= dt;
    this.balanceChanges = this.balanceChanges.filter((c) => c.remaining > 0);
    for (const popup of this.popups) popup.remaining -= dt;
    this.popups = this.popups.filter((p) => p.remaining > 0);
    if (events.length > 0) this.lastInteractionEvent = events[events.length - 1];
    return events;
  }

  /**
   * Цели оборудования, актуальные для того, что в руках.
   * У стеллажа целью становится отдельный слот (решение пользователя 2026-12-07): id «стеллаж#слот».
   */
  #objectTargets(scene) {
    const box = this.carrying?.kind === 'box' ? this.carrying : null;
    const ts = GAME_CONFIG.tileSize;
    const targets = [];
    for (const object of scene.objects) {
      const rect = objectRect(object, ts);
      const base = { sceneId: scene.id, kind: 'action', holdSeconds: 0, hintKey: 'interact' };
      if (object.cells) {
        targets.push(...this.#rackTargets(scene, object, rect, base));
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
        const usable = canStockSlot(object, index, box) || canTakeSlot(object, index, box);
        if (!usable) return;
        // Левая или правая половина стеллажа: ближайший к игроку слот выбирается первым.
        const half = rect.w / 2;
        const slotRect = { x: rect.x + (index % 2) * half, y: rect.y, w: half, h: rect.h };
        // Первый выбор (решение пользователя 2026-12-07): с товаром — сначала полка с тем же товаром,
        // потом свободная; с пустой коробкой в цели попадают только полки с товаром.
        const priority = box.count > 0 && object.slots[index].count === 0 ? 1 : 0;
        const grid = { group: object.id, row: Math.floor(index / 2), col: index % 2, priority };
        slotTargets.push({ ...base, id: `${object.id}#${index}`, rect: slotRect, available: true, unavailableReason: '', slot: { objectId: object.id, index }, grid });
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

  #handleInteraction(scene, event, events) {
    if (event.type !== 'interact') return;
    if (event.targetId.includes('@')) {
      this.#rackInteraction(scene, event, events);
      return;
    }
    const item = (scene.items ?? []).find((o) => o.id === event.targetId);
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
    if (!this.carrying) return;

    const [objectId, slotText] = event.targetId.split('#');
    const object = scene.objects.find((o) => o.id === objectId);
    if (!object) return;
    if (object.type === 'trash-can' && isEmptyBox(this.carrying)) {
      // Предмет в мусорке пропадает навсегда, без подтверждения; +$8 за пустую коробку.
      events.push({ type: 'discard', targetId: this.carrying.id });
      this.carrying = null;
      this.#changeBalance(EMPTY_BOX_REWARD_CENTS);
      return;
    }
    if (slotText === undefined || !SHELF_TYPES.has(object.type)) return;
    const index = Number(slotText);
    const canPut = canStockSlot(object, index, this.carrying);
    const canGet = canTakeSlot(object, index, this.carrying);
    if (canGet && this.carrying.count > 0) {
      // Слот с тем же товаром: нажать — выложить, удержать — добрать в коробку. Решение — по времени удержания.
      this.transfer = { mode: 'pending', shelfId: object.id, slot: index, elapsed: 0 };
    } else if (canPut) {
      this.#stock(scene, object, index, events);
    } else if (canGet) {
      // Удержание E забирает из слота — по 1, после 2 секунд по 2.
      this.transfer = { mode: 'take', shelfId: object.id, slot: index, timer: new TransferTimer(0) };
    }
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

  /** Меняет баланс и показывает изменение у баланса на пару секунд. */
  #changeBalance(cents) {
    this.balanceCents += cents;
    this.balanceChanges.push({ cents, remaining: BALANCE_CHANGE_SECONDS });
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
    if (transfer.mode === 'pending') {
      transfer.elapsed += dt;
      if (shelf && box && !intent.interactHeld) {
        // Короткое нажатие — выложить (если в слоте есть место).
        this.transfer = null;
        if (canStockSlot(shelf, transfer.slot, box)) this.#stock(scene, shelf, transfer.slot, events);
        return;
      }
      if (!shelf || !box || transfer.elapsed < HOLD_THRESHOLD_SECONDS) {
        if (!shelf || !box) this.transfer = null;
        return;
      }
      // Держат дольше порога — добирать из слота.
      this.transfer = { mode: 'take', shelfId: transfer.shelfId, slot: transfer.slot, timer: new TransferTimer(0) };
    }
    if (!intent.interactHeld || !shelf || !box) {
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

// Режим строительства (этап 11а, docs/07 §9–12, docs/14 §5). Чистая логика без DOM и Canvas.
//
// Решения пользователя 2026-12-07:
//   - вход — вкладка компьютера «Строительство»: выбрать зал или склад, затем «Купить» (каталог) или
//     «Переставить / продать»; компьютер скрывается, на сцене — рамка-курсор по сетке, камера за ней;
//     выход — обратно к компьютеру;
//   - управление: мышь — наведение и клик; клавиатура — стрелки / WASD, E — поставить / взять, Q — отмена / выход;
//     геймпад — стик и крестовина, Y и B; касание — тап по клетке, кнопка E; зелёная рамка — можно, красная — нельзя с причиной;
//   - отмена (Undo) — полный возврат: отмена покупки возвращает 100% цены, отмена продажи возвращает объект
//     и забирает полученные 75%, отмена перемещения — объект на прежнем месте; нет денег или места — отказ с причиной;
//   - стеллаж двигается вместе с товаром; продать можно только пустой («Сначала уберите товар»);
//   - поворот отложен до текстур повёрнутых объектов; расширения — этап 11б.
// Сервер подтверждает строительство с этапа 14 (ADR-009); сейчас всё проверяется здесь же.

import { EQUIPMENT_TYPES, objectTiles, sellPrice } from '../world/equipment-catalog.js';
import {
  canPlace,
  findObject,
  isObjectEmpty,
  moveObject,
  placeObject,
  removeObject,
  restoreObject,
  sellObject,
} from '../world/world-objects.js';
import { TILE } from '../world/tile-map.js';
import { placeAt, tileOf } from '../npc/walker.js';
import { dropItem } from '../items/floor-items.js';

/** Сцены, где строят: торговый зал и склад (кабинет фиксирован, docs/07 §1). */
export const BUILD_SCENES = Object.freeze(['hall', 'warehouse']);

/**
 * Что можно купить в каждой сцене. ВРЕМЕННО: только оборудование, у которого уже есть механика;
 * холодильники, кофейный аппарат, камера хранения, видеокамера, робот-пылесос — когда появится их механика.
 */
export const BUILD_CATALOG = Object.freeze({
  hall: Object.freeze(['shelf-small', 'wall-shelf', 'veg-rack-scales', 'veg-basket', 'checkout']),
  warehouse: Object.freeze(['warehouse-rack']),
});

/** Названия оборудования для интерфейса (docs/07 §7). */
export const EQUIPMENT_NAMES = Object.freeze({
  'shelf-small': 'Стеллаж',
  'wall-shelf': 'Настенный стеллаж',
  'veg-rack-scales': 'Стеллаж для овощей с весами',
  'veg-basket': 'Корзинка для овощей',
  checkout: 'Касса',
  'warehouse-rack': 'Складской стеллаж',
  'trash-can': 'Мусорка',
  'anti-theft-gate': 'Антикражные ворота',
  mailbox: 'Почтовый ящик',
});

/** Названия сцен строительства. */
export const BUILD_SCENE_NAMES = Object.freeze({ hall: 'Торговый зал', warehouse: 'Склад' });

/** История отмены — до 20 действий; при выходе из режима сбрасывается. ВРЕМЕННО. */
export const BUILD_HISTORY_LIMIT = 20;
/** Курсор при зажатом направлении сдвигается на клетку раз в это время, с. ВРЕМЕННО. */
export const CURSOR_REPEAT_SECONDS = 0.15;
/** Оборудование и стеллажи — не больше 150 на комнату (docs/07 §13). */
export const MAX_EQUIPMENT = 150;

const cents = (dollars) => Math.round(dollars * 100);
const keyOf = (col, row) => `${col},${row}`;

/** Состояние режима строительства. */
export class BuildMode {
  /**
   * @param {string} sceneId
   * @param {{ map: { cols: number, rows: number } }} scene
   * @param {string | null} typeId  что покупается; null — «Переставить / продать»
   */
  constructor(sceneId, scene, typeId = null) {
    this.sceneId = sceneId;
    this.typeId = typeId;
    /** Объект, который сейчас переносится (его ID и откуда взят). */
    this.held = null;
    this.cursor = { col: Math.floor(scene.map.cols / 2), row: Math.floor(scene.map.rows / 2) };
    this.repeat = 0;
    this.undoStack = [];
    this.redoStack = [];
    /** Последний отказ или итог действия — для панели режима. */
    this.message = '';
  }

  /** Что показывает курсор: тип объекта под ним (покупка или перенос) или null — одна клетка. */
  get ghostType() {
    return this.typeId ?? this.held?.typeId ?? null;
  }
}

/** Всё оборудование всех сцен (лимит 150). */
function equipmentCount(game) {
  let n = 0;
  for (const scene of game.scenes.values()) n += scene.objects.length;
  return n;
}

/** Объект, занимающий клетку (для «Переставить / продать»). */
export function objectAt(scene, col, row) {
  return scene.objects.find((o) => objectTiles(o).some((t) => t.col === col && t.row === row)) ?? null;
}

/**
 * Касса занята: очередь или игрок за ней — двигать и продавать нельзя.
 * Кассир-сотрудник не мешает: он встаёт и потом садится за кассу на новом месте.
 */
function checkoutBusy(game, object) {
  if (EQUIPMENT_TYPES[object.type].kind !== 'checkout') return false;
  if (game.customers.queueOf(object.id).length > 0) return true;
  return game.playerAtCheckout(object.id);
}

/**
 * Проверка клетки под курсором (предпросмотр не меняет мир, docs/07 §9).
 * @returns {{ ok: boolean, reason?: string, action: 'buy' | 'put' | 'pick' | 'none', price?: number }}
 */
export function previewAt(game, build) {
  const scene = game.scenes.get(build.sceneId);
  const { col, row } = build.cursor;
  if (build.typeId) {
    const type = EQUIPMENT_TYPES[build.typeId];
    if (equipmentCount(game) >= MAX_EQUIPMENT) return { ok: false, action: 'buy', reason: 'Достигнут лимит оборудования' };
    if (!game.ledger.canAfford(cents(type.cost))) return { ok: false, action: 'buy', reason: 'Не хватает денег' };
    return { ...canPlace(scene, build.typeId, col, row), action: 'buy', price: type.cost };
  }
  if (build.held) {
    const object = findObject(scene, build.held.id);
    if (!object) return { ok: false, action: 'put', reason: 'Объект больше недоступен' };
    const wallContact = object.wallContactAt?.col === col && object.wallContactAt?.row === row;
    return { ...canPlace(scene, object.type, col, row, { ignoreId: object.id, wallContact }), action: 'put' };
  }
  const object = objectAt(scene, col, row);
  if (!object) return { ok: false, action: 'none', reason: '' };
  const type = EQUIPMENT_TYPES[object.type];
  if (type.fixed) return { ok: false, action: 'pick', reason: 'Этот объект нельзя перемещать' };
  if (checkoutBusy(game, object)) return { ok: false, action: 'pick', reason: 'Касса занята' };
  return { ok: true, action: 'pick' };
}

/** Продать объект под курсором: можно ли и почему нет. */
export function sellCheck(game, build) {
  if (build.typeId || build.held) return { ok: false, reason: '' };
  const scene = game.scenes.get(build.sceneId);
  const object = objectAt(scene, build.cursor.col, build.cursor.row);
  if (!object) return { ok: false, reason: '' };
  const type = EQUIPMENT_TYPES[object.type];
  if (type.fixed || type.sellable === false || sellPrice(object.type) === null) return { ok: false, reason: 'Этот объект нельзя продать' };
  if (!isObjectEmpty(object)) return { ok: false, reason: 'Сначала уберите товар' };
  if (checkoutBusy(game, object)) return { ok: false, reason: 'Касса занята' };
  return { ok: true, object, refund: sellPrice(object.type) };
}

function remember(build, entry) {
  build.undoStack.push(entry);
  if (build.undoStack.length > BUILD_HISTORY_LIMIT) build.undoStack.shift();
  build.redoStack = [];
}

/** Копия объекта для отмены продажи и повтора покупки (содержимое пустого стеллажа тоже копируется). */
const snapshot = (object) => structuredClone(object);

/**
 * E / клик: купить и поставить, взять объект или поставить взятый.
 * @returns {{ ok: boolean, reason?: string }}
 */
export function buildInteract(game, build) {
  const scene = game.scenes.get(build.sceneId);
  const preview = previewAt(game, build);
  if (!preview.ok) {
    build.message = preview.reason ?? '';
    return { ok: false, reason: preview.reason };
  }
  const { col, row } = build.cursor;
  if (preview.action === 'buy') {
    const result = placeObject(scene, game.objectIds, build.typeId, col, row);
    if (!result.ok) return fail(build, result.reason);
    const cost = cents(EQUIPMENT_TYPES[build.typeId].cost);
    game.applyMoney('equipment', -cost);
    afterLayoutChange(game, scene, result.object);
    remember(build, { kind: 'buy', sceneId: scene.id, object: snapshot(result.object), cost });
    build.message = '';
    return { ok: true };
  }
  if (preview.action === 'pick') {
    const object = objectAt(scene, col, row);
    build.held = { id: object.id, typeId: object.type, from: { col: object.col, row: object.row } };
    build.cursor = { col: object.col, row: object.row };
    build.message = '';
    return { ok: true };
  }
  // put
  const { id, from } = build.held;
  if (from.col === col && from.row === row) {
    build.held = null; // поставил на то же место — ничего не изменилось
    return { ok: true };
  }
  const result = moveObject(scene, id, col, row);
  if (!result.ok) return fail(build, result.reason);
  afterLayoutChange(game, scene, result.object);
  remember(build, { kind: 'move', sceneId: scene.id, id, from, to: { col, row } });
  build.held = null;
  build.message = '';
  return { ok: true };
}

function fail(build, reason) {
  build.message = reason;
  return { ok: false, reason };
}

/** R / X / □: продать пустой объект под курсором за 75%. */
export function buildSell(game, build) {
  const check = sellCheck(game, build);
  if (!check.ok) return fail(build, check.reason || 'Здесь нечего продать');
  const scene = game.scenes.get(build.sceneId);
  const copy = snapshot(check.object);
  const result = sellObject(scene, check.object.id);
  if (!result.ok) return fail(build, result.reason);
  if (EQUIPMENT_TYPES[copy.type].kind === 'checkout') game.staff.releaseCheckout(copy.id);
  const refund = cents(result.refund);
  game.applyMoney('equipmentSale', refund);
  remember(build, { kind: 'sell', sceneId: scene.id, object: copy, refund });
  build.message = '';
  return { ok: true };
}

/** Q / B: перенос — объект остаётся на месте; иначе выход из режима (решает вызывающий). @returns {boolean} отменён перенос */
export function buildCancel(build) {
  if (!build.held) return false;
  build.cursor = { ...build.held.from };
  build.held = null;
  build.message = '';
  return true;
}

/** Отменить последнее действие: полный возврат (пользователь 2026-12-07). */
export function buildUndo(game, build) {
  const entry = build.undoStack.at(-1);
  if (!entry) return fail(build, 'Нечего отменять');
  const result = applyEntry(game, entry, 'undo');
  if (!result.ok) return fail(build, result.reason);
  build.undoStack.pop();
  build.redoStack.push(entry);
  build.message = '';
  return result;
}

/** Повторить отменённое, если это по-прежнему допустимо (docs/07 §9). */
export function buildRedo(game, build) {
  const entry = build.redoStack.at(-1);
  if (!entry) return fail(build, 'Нечего повторять');
  const result = applyEntry(game, entry, 'redo');
  if (!result.ok) return fail(build, result.reason);
  build.redoStack.pop();
  build.undoStack.push(entry);
  build.message = '';
  return result;
}

/** Убрать объект, поставленный покупкой (отмена покупки / повтор продажи). */
function takeBack(game, scene, id) {
  const object = findObject(scene, id);
  if (!object) return { ok: false, reason: 'Объект больше недоступен' };
  if (!isObjectEmpty(object)) return { ok: false, reason: 'Сначала уберите товар' };
  if (checkoutBusy(game, object)) return { ok: false, reason: 'Касса занята' };
  removeObject(scene, id);
  if (EQUIPMENT_TYPES[object.type].kind === 'checkout') game.staff.releaseCheckout(id);
  return { ok: true };
}

/** Поставить объект обратно с тем же ID (отмена продажи / повтор покупки). */
function putBack(game, scene, object, priceCents) {
  if (!game.ledger.canAfford(priceCents)) return { ok: false, reason: 'Не хватает денег' };
  if (equipmentCount(game) >= MAX_EQUIPMENT) return { ok: false, reason: 'Достигнут лимит оборудования' };
  const result = restoreObject(scene, snapshot(object));
  if (!result.ok) return result;
  afterLayoutChange(game, scene, result.object);
  return { ok: true };
}

function applyEntry(game, entry, direction) {
  const scene = game.scenes.get(entry.sceneId);
  const undo = direction === 'undo';
  if (entry.kind === 'move') {
    const to = undo ? entry.from : entry.to;
    const object = findObject(scene, entry.id);
    if (!object) return { ok: false, reason: 'Объект больше недоступен' };
    if (checkoutBusy(game, object)) return { ok: false, reason: 'Касса занята' };
    const result = moveObject(scene, entry.id, to.col, to.row);
    if (result.ok) afterLayoutChange(game, scene, result.object);
    return result;
  }
  // Покупка: отмена — объект убран, цена вернулась полностью; повтор — снова куплен.
  // Продажа: отмена — объект вернулся, полученные 75% списаны; повтор — снова продан.
  const removing = (entry.kind === 'buy') === undo;
  if (removing) {
    const result = takeBack(game, scene, entry.object.id);
    if (!result.ok) return result;
    if (entry.kind === 'buy') game.applyMoney('equipment', entry.cost);
    else game.applyMoney('equipmentSale', entry.refund);
    return result;
  }
  const price = entry.kind === 'buy' ? entry.cost : entry.refund;
  const result = putBack(game, scene, entry.object, price);
  if (!result.ok) return result;
  if (entry.kind === 'buy') game.applyMoney('equipment', -entry.cost);
  else game.applyMoney('equipmentSale', -entry.refund);
  return result;
}

/** Курсор: сдвиг на клетку в пределах сцены. */
export function moveCursor(game, build, dc, dr) {
  const { map } = game.scenes.get(build.sceneId);
  build.message = '';
  build.cursor = {
    col: Math.max(0, Math.min(map.cols - 1, build.cursor.col + dc)),
    row: Math.max(0, Math.min(map.rows - 1, build.cursor.row + dr)),
  };
}

/**
 * Шаг ввода режима: движение (с повтором при удержании), крестовина, указание мышью или касанием.
 * @param {{ move: {x:number,y:number}, nav?: {x:number,y:number}, buildTile?: {col:number,row:number} | null }} intent
 */
export function updateCursor(dt, game, build, intent) {
  if (intent.buildTile) {
    const { map } = game.scenes.get(build.sceneId);
    const { col, row } = intent.buildTile;
    if (map.inBounds(col, row) && (col !== build.cursor.col || row !== build.cursor.row)) {
      build.cursor = { col, row };
      build.message = '';
    }
  }
  const nav = intent.nav ?? { x: 0, y: 0 };
  if (nav.x !== 0 || nav.y !== 0) moveCursor(game, build, nav.x, nav.y);
  const dx = Math.abs(intent.move.x) >= 0.5 ? Math.sign(intent.move.x) : 0;
  const dy = Math.abs(intent.move.y) >= 0.5 ? Math.sign(intent.move.y) : 0;
  if (dx === 0 && dy === 0) {
    build.repeat = 0;
    return;
  }
  build.repeat -= dt;
  if (build.repeat > 0) return;
  moveCursor(game, build, dx, dy);
  build.repeat = CURSOR_REPEAT_SECONDS;
}

// ---------- После изменения планировки ----------

/** Ближайшая свободная клетка пола (поиск в ширину от клетки). */
export function nearestFreeTile(scene, from, isFree) {
  const seen = new Set([keyOf(from.col, from.row)]);
  const queue = [from];
  while (queue.length > 0) {
    const t = queue.shift();
    if (isFree(t.col, t.row)) return t;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { col: t.col + dc, row: t.row + dr };
      const k = keyOf(n.col, n.row);
      if (seen.has(k) || !scene.map.inBounds(n.col, n.row)) continue;
      seen.add(k);
      queue.push(n);
    }
  }
  return null;
}

/**
 * Объект встал на новые клетки (docs/07 §10, docs/14 §5.4, §6.4):
 *   - люди (игрок, покупатели, сотрудники), оказавшиеся в его клетках, переносятся в ближайшую свободную клетку;
 *   - предметы на полу — в ближайшую свободную точку, нет её — в кабинет;
 *   - пятно под объектом — в ближайшую свободную клетку (ВРЕМЕННО: в docs не задано);
 * маршруты пересчитываются сами: путь сбрасывается, если на нём появилось препятствие.
 */
export function afterLayoutChange(game, scene, object) {
  const type = EQUIPMENT_TYPES[object.type];
  if (type.kind === 'checkout') game.staff.releaseCheckout(object.id);
  if (type.passable) return;
  const covered = new Set(objectTiles(object).map((t) => keyOf(t.col, t.row)));
  const freeFloor = (col, row) =>
    !covered.has(keyOf(col, row)) && !scene.map.isBlocked(col, row) && scene.map.kindAt(col, row) === TILE.FLOOR;
  const inside = (t) => covered.has(keyOf(t.col, t.row));

  const agents = [];
  if (scene.id === game.hall.id) agents.push(...game.customers.customers);
  agents.push(...game.staff.members.filter((m) => m.sceneId === scene.id));
  for (const agent of agents) {
    const here = tileOf(agent);
    if (!inside(here)) continue;
    const to = nearestFreeTile(scene, here, freeFloor);
    if (to) placeAt(agent, to.col, to.row);
  }
  for (const { player } of game.sessionList) {
    if (player.sceneId !== scene.id) continue;
    const here = tileOf(player);
    if (!inside(here)) continue;
    const to = nearestFreeTile(scene, here, freeFloor);
    if (to) player.placeAtTile(scene.id, to.col, to.row);
  }

  const ts = 32;
  for (const item of [...(scene.items ?? [])]) {
    const here = tileOf(item);
    if (!inside(here)) continue;
    const to = nearestFreeTile(scene, here, freeFloor);
    if (to) {
      item.x = to.col * ts + ts / 2;
      item.y = to.row * ts + ts / 2;
    } else {
      // Свободной точки нет — предмет возвращается в кабинет (docs/07 §10). ВРЕМЕННО: клетка (4, 6) — где игрок начинает.
      scene.items.splice(scene.items.indexOf(item), 1);
      dropItem(game.scenes.get('office'), item, 4 * ts + ts / 2, 6 * ts + ts / 2);
    }
  }

  for (const spot of scene.dirt ?? []) {
    if (!inside(spot)) continue;
    const to = nearestFreeTile(scene, spot, (c, r) => freeFloor(c, r) && !(scene.dirt ?? []).some((d) => d.col === c && d.row === r));
    if (to) {
      spot.col = to.col;
      spot.row = to.row;
    }
  }
}

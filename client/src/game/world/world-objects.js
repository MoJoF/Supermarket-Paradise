// Игровые объекты мира (этап 5): постоянные ID, размещение, перемещение, продажа.
// Чистая логика без DOM и Canvas. Правила проверки позже повторяет сервер (docs/07 §9, ADR-009).
//
// Не реализовано (нет решений): поворот (текстуры только в одной ориентации), интерфейс Build Mode (этап 11),
// деньги (этап 7: здесь только вычисляется возврат).

import { TILE } from './tile-map.js';
import { EQUIPMENT_TYPES, SHELF_SLOT_CAPACITY, objectTiles, sellPrice } from './equipment-catalog.js';
import { createCells } from '../items/rack.js';
import { getProduct } from '../data/products.js';

/** Постоянные ID объектов: уникальны и не переиспользуются. Счётчик сохраняется вместе с миром. */
export class ObjectIdGenerator {
  constructor(next = 1) {
    this.next = next;
  }

  create() {
    const id = `obj-${String(this.next).padStart(6, '0')}`;
    this.next += 1;
    return id;
  }
}

const PASSABLE = new Set([TILE.FLOOR, TILE.DOOR, TILE.SIDEWALK, TILE.ASPHALT, TILE.ROAD_MARK]);

/** Число связных областей проходимых клеток; extraBlocked — клетки "col,row", считаемые занятыми. */
function countRegions(map, extraBlocked = new Set(), freed = new Set()) {
  const seen = new Set();
  let regions = 0;
  const free = (col, row) => {
    const key = `${col},${row}`;
    if (!map.inBounds(col, row) || !PASSABLE.has(map.kindAt(col, row))) return false;
    if (extraBlocked.has(key)) return false;
    return !map.isBlocked(col, row) || freed.has(key);
  };
  for (let row = 0; row < map.rows; row += 1) {
    for (let col = 0; col < map.cols; col += 1) {
      const key = `${col},${row}`;
      if (seen.has(key) || !free(col, row)) continue;
      regions += 1;
      const stack = [[col, row]];
      seen.add(key);
      while (stack.length) {
        const [c, r] = stack.pop();
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = `${c + dc},${r + dr}`;
          if (!seen.has(nk) && free(c + dc, r + dr)) {
            seen.add(nk);
            stack.push([c + dc, r + dr]);
          }
        }
      }
    }
  }
  return regions;
}

const tileKeys = (tiles) => new Set(tiles.map((t) => `${t.col},${t.row}`));

/**
 * Можно ли поставить объект типа `typeId` с опорной клеткой (col, row).
 * @param {{ id: string, map: import('./tile-map.js').TileMap, objects: object[] }} scene
 * @param {{ ignoreId?: string }} [options]  при перемещении свой объект не мешает сам себе
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function canPlace(scene, typeId, col, row, { ignoreId, wallContact = false } = {}) {
  const type = EQUIPMENT_TYPES[typeId];
  if (!type) return { ok: false, reason: 'Неизвестный тип оборудования' };
  if (type.zones && !type.zones.includes(scene.id)) return { ok: false, reason: 'Здесь это оборудование ставить нельзя' };

  const tiles = objectTiles({ type: typeId, col, row });
  const ignored = ignoreId ? scene.objects.find((o) => o.id === ignoreId) : null;
  const ownTiles = ignored ? tileKeys(objectTiles(ignored)) : new Set();
  const { map } = scene;

  // Проходимые объекты (ворота) не блокируют карту, но клетку занимают.
  const passableTiles = new Set(
    scene.objects
      .filter((o) => o.id !== ignoreId && EQUIPMENT_TYPES[o.type].passable)
      .flatMap((o) => objectTiles(o).map((t) => `${t.col},${t.row}`)),
  );
  for (const t of tiles) {
    if (!map.inBounds(t.col, t.row)) return { ok: false, reason: 'За пределами помещения' };
    const key = `${t.col},${t.row}`;
    if (scene.keepClear?.has(key) && !type.passable) return { ok: false, reason: 'Нельзя загораживать выход' };
    if ((map.isBlocked(t.col, t.row) && !ownTiles.has(key)) || passableTiles.has(key)) {
      return { ok: false, reason: 'Клетка занята' };
    }
  }

  if (type.mount === 'wall') {
    // Только нижний ряд стены «вид спереди», под ним пол (стеллаж висит на стене).
    const onWall = tiles.every(
      (t) => map.kindAt(t.col, t.row) === TILE.WALL_FACE && map.kindAt(t.col, t.row + 1) === TILE.FLOOR,
    );
    return onWall ? { ok: true } : { ok: false, reason: 'Этот стеллаж вешается только на стену' };
  }

  const wanted = type.surface === 'sidewalk' ? TILE.SIDEWALK : TILE.FLOOR;
  for (const t of tiles) {
    if (map.kindAt(t.col, t.row) !== wanted) return { ok: false, reason: 'Нельзя ставить на эту клетку' };
    // Не вплотную к стенам и дверям (решение пользователя 2026-12-07).
    // wallContact — позиция, явно указанная пользователем (начальная расстановка).
    if (wallContact) continue;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const kind = map.kindAt(t.col + dc, t.row + dr);
      const wall = kind === TILE.WALL || kind === TILE.WALL_FACE;
      if ((wall && !type.againstWall) || kind === TILE.DOOR) {
        return { ok: false, reason: 'Нельзя ставить вплотную к стене' };
      }
    }
  }

  // Касса: клетки кассира (за кассой) и покупателя (перед ней) должны быть свободным полом (этап 11).
  if (type.cashierSpot) {
    for (const spot of [type.cashierSpot, type.customerSpot]) {
      const c = col + spot[0];
      const r = row + spot[1];
      if (map.kindAt(c, r) !== TILE.FLOOR || (map.isBlocked(c, r) && !ownTiles.has(`${c},${r}`))) {
        return { ok: false, reason: 'Нужно место для кассира и покупателя' };
      }
    }
  }

  if (type.passable) return { ok: true };

  // Клетки кассира и покупателя у стоящих касс тоже нельзя занимать: иначе очередь не дойдёт до кассы
  // и день не закончится (найдено автоигрой 16г, 2026-12-08).
  for (const o of scene.objects) {
    const spots = o.id !== ignoreId && EQUIPMENT_TYPES[o.type].cashierSpot ? [EQUIPMENT_TYPES[o.type].cashierSpot, EQUIPMENT_TYPES[o.type].customerSpot] : [];
    for (const spot of spots) {
      const key = `${o.col + spot[0]},${o.row + spot[1]}`;
      if (tiles.some((t) => `${t.col},${t.row}` === key)) return { ok: false, reason: 'Нужно место для кассира и покупателя' };
    }
  }

  // Проходы должны сохраняться (docs/07 §9, §12): новое оборудование не должно разрезать помещение.
  const before = countRegions(scene.map);
  const after = countRegions(scene.map, tileKeys(tiles), ownTiles);
  if (after > before) return { ok: false, reason: 'Нужно оставить проход' };

  return { ok: true };
}

function newSlots(type) {
  if (!type.slotCount) return undefined;
  return Array.from({ length: type.slotCount }, () => ({ productId: null, assignedProductId: null, count: 0, batches: [] }));
}

function occupy(scene, object) {
  if (EQUIPMENT_TYPES[object.type].passable) return;
  for (const t of objectTiles(object)) scene.map.block(t.col, t.row);
}

function release(scene, object) {
  if (EQUIPMENT_TYPES[object.type].passable) return;
  for (const t of objectTiles(object)) scene.map.unblock(t.col, t.row);
}

/**
 * Ставит новый объект. Возвращает объект или причину отказа.
 * @param {object} scene
 * @param {ObjectIdGenerator} ids
 */
export function placeObject(scene, ids, typeId, col, row, options = {}) {
  const check = canPlace(scene, typeId, col, row, options);
  if (!check.ok) return check;
  const object = { id: ids.create(), type: typeId, col, row };
  // Позиция у стены, указанная пользователем: туда объект можно вернуть и после перемещения (этап 11).
  if (options.wallContact) object.wallContactAt = { col, row };
  const slots = newSlots(EQUIPMENT_TYPES[typeId]);
  if (slots) object.slots = slots;
  // Складской стеллаж: 12 мест для коробок, 4 ряда по 3 (docs/07 §8).
  if (EQUIPMENT_TYPES[typeId].kind === 'warehouse-shelf') object.cells = createCells();
  scene.objects.push(object);
  occupy(scene, object);
  return { ok: true, object };
}

/** Постоянное оборудование сцены: ставится без проверки покупки, но с проверкой клеток. */
export function placeInitialObject(scene, ids, typeId, col, row, options = {}) {
  const result = placeObject(scene, ids, typeId, col, row, options);
  if (!result.ok) throw new Error(`Начальный объект ${typeId} в ${scene.id} (${col},${row}): ${result.reason}`);
  return result.object;
}

export function findObject(scene, id) {
  return scene.objects.find((o) => o.id === id) ?? null;
}

/** Переставляет объект; ID сохраняется, содержимое тоже. */
export function moveObject(scene, id, col, row) {
  const object = findObject(scene, id);
  if (!object) return { ok: false, reason: 'Объект больше недоступен' };
  if (EQUIPMENT_TYPES[object.type].fixed) return { ok: false, reason: 'Этот объект нельзя перемещать' };
  const check = canPlace(scene, object.type, col, row, { ignoreId: id, wallContact: isWallContactSpot(object, col, row) });
  if (!check.ok) return check;
  release(scene, object);
  object.col = col;
  object.row = row;
  occupy(scene, object);
  return { ok: true, object };
}

/** Начальная позиция у стены, указанная пользователем. */
function isWallContactSpot(object, col, row) {
  return Boolean(object.wallContactAt) && object.wallContactAt.col === col && object.wallContactAt.row === row;
}

/** На стеллаже нет товара, на складском — коробок (продать можно только пустой, пользователь 2026-12-07). */
export function isObjectEmpty(object) {
  if (object.slots?.some((s) => s.count > 0)) return false;
  if (object.cells?.some((c) => c)) return false;
  return true;
}

/** Убирает объект без денег (отмена покупки, этап 11). @returns {object | null} убранный объект */
export function removeObject(scene, id) {
  const object = findObject(scene, id);
  if (!object) return null;
  release(scene, object);
  scene.objects.splice(scene.objects.indexOf(object), 1);
  return object;
}

/**
 * Возвращает убранный объект с тем же ID и содержимым (отмена продажи, повтор покупки).
 * @returns {{ ok: true, object: object } | { ok: false, reason: string }}
 */
export function restoreObject(scene, object) {
  if (findObject(scene, object.id)) return { ok: false, reason: 'Объект уже стоит' };
  const check = canPlace(scene, object.type, object.col, object.row, { wallContact: isWallContactSpot(object, object.col, object.row) });
  if (!check.ok) return check;
  scene.objects.push(object);
  occupy(scene, object);
  return { ok: true, object };
}

/**
 * Продаёт объект и возвращает сумму: 75% первоначальной стоимости (docs/07 §6), не зависит от состояния.
 * Деньги начислит экономика (этап 7).
 */
export function sellObject(scene, id) {
  const object = findObject(scene, id);
  if (!object) return { ok: false, reason: 'Объект больше недоступен' };
  const type = EQUIPMENT_TYPES[object.type];
  if (type.fixed || type.sellable === false) return { ok: false, reason: 'Этот объект нельзя продать' };
  const refund = sellPrice(object.type);
  if (refund === null) return { ok: false, reason: 'Стоимость не определена' };
  release(scene, object);
  scene.objects.splice(scene.objects.indexOf(object), 1);
  return { ok: true, refund, object };
}

/**
 * Количество товара в слоте не выходит за 0..16; возвращает фактически принятое количество.
 * Товар добавляется партией (FIFO, себестоимость партии; по умолчанию — текущая закупочная цена товара):
 * без партий перенос в коробку (stock.js) потерял бы товар.
 */
export function addToSlot(object, slotIndex, productId, amount, unitCostCents = getProduct(productId).purchasePriceCents) {
  const slot = object.slots?.[slotIndex];
  if (!slot) throw new Error('Нет такого слота');
  if (slot.productId !== null && slot.productId !== productId && slot.count > 0) return 0;
  const accepted = Math.max(0, Math.min(amount, SHELF_SLOT_CAPACITY - slot.count));
  if (accepted > 0) {
    slot.productId = productId;
    slot.assignedProductId = productId;
    slot.count += accepted;
    slot.batches ??= [];
    const last = slot.batches[slot.batches.length - 1];
    if (last && last.unitCostCents === unitCostCents) last.count += accepted;
    else slot.batches.push({ count: accepted, unitCostCents });
  }
  return accepted;
}

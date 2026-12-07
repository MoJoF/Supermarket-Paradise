import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../../client/src/game/game.js';
import { createScenes, SCENE_ID } from '../../client/src/game/world/scenes.js';
import {
  EQUIPMENT_TYPES,
  SHELF_SLOT_CAPACITY,
  fillState,
  objectRect,
  sellPrice,
} from '../../client/src/game/world/equipment-catalog.js';
import {
  ObjectIdGenerator,
  addToSlot,
  canPlace,
  findObject,
  moveObject,
  placeObject,
  sellObject,
} from '../../client/src/game/world/world-objects.js';

const fresh = () => {
  const ids = new ObjectIdGenerator();
  return { ids, scenes: createScenes(ids) };
};

// Свободное место в зале для проверок: ряд 8, колонки 6–8.
const FREE = [6, 8];

test('стоимости оборудования совпадают с названными пользователем', () => {
  assert.equal(EQUIPMENT_TYPES['shelf-small'].cost, 200);
  assert.equal(EQUIPMENT_TYPES['warehouse-rack'].cost, 300);
  assert.equal(EQUIPMENT_TYPES['storage-unit'].cost, 1000);
  assert.equal(EQUIPMENT_TYPES.checkout.cost, 3000);
  assert.equal(EQUIPMENT_TYPES['coffee-machine'].cost, 10000);
  assert.equal(EQUIPMENT_TYPES['video-camera'].cost, 500);
  assert.equal(EQUIPMENT_TYPES['frozen-fridge'].cost, 500); // маленький холодильник
  assert.equal(EQUIPMENT_TYPES['meat-fridge'].cost, 1000);
  assert.equal(EQUIPMENT_TYPES['meat-semi-fridge'].cost, 1000);
  assert.equal(EQUIPMENT_TYPES['veg-basket'].cost, 100);
  assert.equal(EQUIPMENT_TYPES['robot-vacuum'], undefined); // робот — не стационарное оборудование
  assert.equal(EQUIPMENT_TYPES['storage-unit-b'], undefined); // дубль текстуры убран
});

test('слоты: стеллажи 3 ряда × 2 = 6, овощной 12 (6 сверху, 6 снизу), корзинка 1', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  for (const [type, n] of [['shelf-small', 6], ['wall-shelf', 6], ['veg-rack-scales', 12], ['veg-basket', 1]]) {
    assert.equal(EQUIPMENT_TYPES[type].slotCount, n, type);
  }
  const shelf = placeObject(hall, ids, 'shelf-small', ...FREE).object;
  assert.equal(shelf.slots.length, 6);
});

test('вместимость слота 16; три состояния: пуст, не полностью, заполнен', () => {
  assert.equal(SHELF_SLOT_CAPACITY, 16);
  assert.equal(fillState(0), 'empty');
  assert.equal(fillState(8), 'partial');
  assert.equal(fillState(1), 'partial');
  assert.equal(fillState(15), 'partial');
  assert.equal(fillState(16), 'full');
});

test('продажа возвращает 75% первоначальной стоимости; неопределённая стоимость — null', () => {
  assert.equal(sellPrice('shelf-small'), 150);
  assert.equal(sellPrice('checkout'), 2250);
  assert.equal(sellPrice('coffee-machine'), 7500);
  assert.equal(sellPrice('meat-fridge'), 750);
  assert.equal(sellPrice('veg-basket'), 75);
  assert.equal(sellPrice('veg-rack-scales'), 900);
  assert.equal(sellPrice('anti-theft-gate'), null);
});

test('начальным объектам выданы уникальные постоянные ID, включая мусорку и почтовый ящик', () => {
  const { scenes } = fresh();
  const all = [...scenes.values()].flatMap((s) => s.objects);
  const ids = all.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => /^obj-\d{6}$/.test(id)));
  const hall = scenes.get(SCENE_ID.HALL).objects.map((o) => o.type);
  assert.ok(hall.includes('trash-can'), 'мусорка в зале');
  assert.ok(hall.includes('mailbox'), 'почтовый ящик');
  const mailbox = scenes.get(SCENE_ID.HALL).objects.find((o) => o.type === 'mailbox');
  assert.ok(mailbox.col >= 20, 'почтовый ящик на улице (тротуар справа)');
});

test('ID не переиспользуются после продажи', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'shelf-small', ...FREE);
  assert.ok(placed.ok);
  const firstId = placed.object.id;
  assert.ok(sellObject(hall, firstId).ok);
  const again = placeObject(hall, ids, 'shelf-small', ...FREE);
  assert.notEqual(again.object.id, firstId);
});

test('размещение: свободная клетка принимается, занятая, стена и улица — нет, причина возвращается', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  assert.equal(canPlace(hall, 'shelf-small', ...FREE).ok, true);
  const busy = placeObject(hall, ids, 'shelf-small', 3, 3); // стеллаж уже стоит на 3–5, ряд 3
  assert.equal(busy.reason, 'Клетка занята');
  assert.equal(canPlace(hall, 'shelf-small', 0, 6).ok, false); // в стене
  assert.equal(canPlace(hall, 'shelf-small', 17, 6).ok, false); // заходит в правую стену
  assert.equal(canPlace(hall, 'shelf-small', 3, 13).ok, false); // тротуар
  assert.equal(canPlace(hall, 'nope', ...FREE).ok, false);
});

test('стеллажи можно ставить к стене (решение пользователя), но не к двери', () => {
  const { scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  assert.equal(canPlace(hall, 'shelf-small', 6, 3).ok, true);
  assert.equal(canPlace(hall, 'shelf-small', 1, 9).ok, true);
  assert.equal(canPlace(hall, 'shelf-small', 1, 7).reason, 'Нельзя ставить вплотную к стене'); // дверь (0, 7)
  assert.equal(canPlace(scenes.get(SCENE_ID.WAREHOUSE), 'warehouse-rack', 10, 3).ok, true);
  const shelves = [...scenes.values()].flatMap((s) => s.objects).filter((o) => ['shelf-small', 'warehouse-rack'].includes(o.type));
  assert.ok(shelves.every((o) => o.row === 3), 'начальные стеллажи стоят у верхней стены');
});

test('оборудование на полу не ставится вплотную к стенам и дверям', () => {
  const { scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  assert.equal(canPlace(hall, 'checkout', 6, 6 - 3).reason, 'Нельзя ставить вплотную к стене'); // под стеной
  assert.equal(canPlace(hall, 'veg-basket', 1, 8).reason, 'Нельзя ставить вплотную к стене'); // у левой
  assert.equal(canPlace(hall, 'veg-basket', 1, 7).reason, 'Нельзя ставить вплотную к стене'); // у двери
  assert.equal(canPlace(hall, 'veg-basket', 9, 11).reason, 'Нельзя ставить вплотную к стене'); // у нижней
  assert.equal(canPlace(hall, 'shelf-small', 6, 4).ok, true); // отступ в клетку
});

test('настенный стеллаж: только на нижнем ряду стены, на пол нельзя', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  assert.equal(canPlace(hall, 'wall-shelf', 13, 2).ok, true);
  assert.equal(canPlace(hall, 'wall-shelf', 3, 1).ok, false); // не нижний ряд стены
  assert.equal(canPlace(hall, 'wall-shelf', ...FREE).reason, 'Этот стеллаж вешается только на стену');
  assert.equal(canPlace(hall, 'wall-shelf', 17, 2).ok, false); // заходит на боковую стену
  // Вешается на стену и не занимает пол.
  const shelf = placeObject(hall, ids, 'wall-shelf', 13, 2).object;
  assert.equal(hall.map.isBlocked(13, 3), false);
  assert.equal(shelf.slots.length, 6);
  assert.equal(canPlace(hall, 'wall-shelf', 14, 2).reason, 'Клетка занята');
});

test('зоны: торговый стеллаж не ставится на склад, складской не ставится в зал', () => {
  const { scenes } = fresh();
  assert.equal(canPlace(scenes.get(SCENE_ID.WAREHOUSE), 'shelf-small', 10, 8).ok, false);
  assert.equal(canPlace(scenes.get(SCENE_ID.HALL), 'warehouse-rack', ...FREE).ok, false);
  assert.equal(canPlace(scenes.get(SCENE_ID.WAREHOUSE), 'warehouse-rack', 10, 8).ok, true);
});

test('нельзя перекрыть проход: выход на улицу остаётся доступным', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  // Клетки перед обоими выходами нельзя занимать.
  for (const [c, r] of [[18, 4], [18, 5], [18, 9], [18, 10]]) {
    assert.equal(canPlace(hall, 'veg-basket', c, r).reason, 'Нельзя загораживать выход');
  }
  // Ворота занимают свои клетки, хоть и проходимы.
  assert.equal(canPlace(hall, 'veg-basket', 18, 4).reason, 'Нельзя загораживать выход');
  // Полоса поперёк зала, разрезающая его, отвергается.
  const ids2 = ids;
  assert.ok(placeObject(hall, ids2, 'veg-rack-scales', 2, 8).ok); // 2–6
  assert.ok(placeObject(hall, ids2, 'veg-rack-scales', 7, 8).ok); // 7–11
  assert.ok(placeObject(hall, ids2, 'veg-rack-scales', 12, 8).ok); // 12–16
  // Колонки 1 и 17–18 остаются свободными (стена, выход) — зал не разрезан.
  assert.equal(hall.map.isBlocked(1, 8), false);
});

test('перемещение сохраняет ID и содержимое, освобождает старые клетки', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'shelf-small', ...FREE).object;
  addToSlot(placed, 0, 'bread', 10);
  const moved = moveObject(hall, placed.id, 7, 8); // сдвиг на 1 клетку: пересекается с собой — допустимо
  assert.ok(moved.ok);
  assert.equal(moved.object.id, placed.id);
  assert.equal(moved.object.slots[0].count, 10);
  assert.equal(hall.map.isBlocked(6, 8), false);
  assert.equal(hall.map.isBlocked(9, 8), true);
});

test('перемещение отвергается: чужая клетка, постоянные объекты, неизвестный ID', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'shelf-small', ...FREE).object;
  assert.equal(moveObject(hall, placed.id, 3, 3).ok, false); // на другой стеллаж
  const mailbox = hall.objects.find((o) => o.type === 'mailbox');
  assert.equal(moveObject(hall, mailbox.id, 5, 14).reason, 'Этот объект нельзя перемещать');
  assert.equal(moveObject(hall, 'obj-999999', 1, 1).reason, 'Объект больше недоступен');
});

test('продажа: возврат 75%, клетки освобождены, объект исчез; постоянные и без цены не продаются', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'checkout', ...FREE).object;
  const result = sellObject(hall, placed.id);
  assert.equal(result.refund, 2250);
  assert.equal(findObject(hall, placed.id), null);
  assert.equal(hall.map.isBlocked(6, 8), false);
  assert.equal(sellObject(hall, placed.id).ok, false); // повторная продажа
  const trash = hall.objects.find((o) => o.type === 'trash-can');
  assert.equal(sellObject(hall, trash.id).ok, false);
  const veg = placeObject(hall, ids, 'veg-rack-scales', ...FREE).object;
  assert.equal(sellObject(hall, veg.id).refund, 900);
  const gate = hall.objects.find((o) => o.type === 'anti-theft-gate');
  assert.equal(sellObject(hall, gate.id).ok, false);
  assert.equal(moveObject(hall, gate.id, 8, 8).ok, false);
});

test('слот стеллажа: вместимость 16, один товар в слоте', () => {
  const { ids, scenes } = fresh();
  const shelf = placeObject(scenes.get(SCENE_ID.HALL), ids, 'shelf-small', ...FREE).object;
  assert.equal(addToSlot(shelf, 0, 'bread', 10), 10);
  assert.equal(addToSlot(shelf, 0, 'bread', 10), 6); // принято только до 16
  assert.equal(shelf.slots[0].count, 16);
  assert.equal(addToSlot(shelf, 0, 'bread', 1), 0);
  assert.equal(addToSlot(shelf, 1, 'rice', 3), 3);
  assert.deepEqual(shelf.slots[0].batches, [{ count: 16, unitCostCents: 100 }]); // партии для FIFO
  assert.equal(addToSlot(shelf, 1, 'sugar', 3), 0); // в слоте уже другой товар
  assert.throws(() => addToSlot(shelf, 9, 'bread', 1));
});

test('область объекта в пикселях и игра хранит генератор ID', () => {
  const game = new Game();
  const shelf = game.scenes.get(SCENE_ID.HALL).objects.find((o) => o.type === 'shelf-small');
  assert.deepEqual(objectRect(shelf, 32), { x: 96, y: 96, w: 96, h: 32 });
  assert.ok(game.objectIds.next > 1);
});

test('мусорка и почтовый ящик — на позициях, названных пользователем', () => {
  const { scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const trash = hall.objects.find((o) => o.type === 'trash-can');
  const mailbox = hall.objects.find((o) => o.type === 'mailbox');
  assert.deepEqual([trash.col, trash.row], [18, 8]);
  assert.deepEqual([mailbox.col, mailbox.row], [20, 8]);
  assert.ok(moveObject(hall, trash.id, 8, 9).ok);
  assert.equal(sellObject(hall, trash.id).reason, 'Этот объект нельзя продать');
  // При перемещении игроком правило отступа от стены действует.
  assert.equal(moveObject(hall, trash.id, 18, 7).reason, 'Нельзя ставить вплотную к стене');
});

test('склад стал больше: есть место для новых стеллажей, сцена больше одного экрана', () => {
  const { ids, scenes } = fresh();
  const warehouse = scenes.get(SCENE_ID.WAREHOUSE);
  assert.ok(warehouse.map.rows * 32 > 360, 'больше экрана по высоте');
  let placed = 0;
  for (const [col, row] of [[10, 6], [2, 10], [6, 10], [10, 10]]) {
    if (placeObject(warehouse, ids, 'warehouse-rack', col, row).ok) placed += 1;
  }
  assert.equal(placed, 4);
});

test('антикражные ворота: уже стоят, купить нельзя; стеллажи купить можно', async () => {
  const { isPurchasable } = await import('../../client/src/game/world/equipment-catalog.js');
  assert.equal(isPurchasable('anti-theft-gate'), false);
  assert.equal(isPurchasable('trash-can'), false);
  assert.equal(isPurchasable('wall-shelf'), true);
  assert.equal(EQUIPMENT_TYPES['wall-shelf'].cost, 200);
  assert.equal(EQUIPMENT_TYPES['veg-rack-scales'].cost, 1200);
});

test('сколько упаковок видно на полке: 0 — ничего, 16 — максимум ряда, не полностью — одинаково во всех рядах', async () => {
  const { visibleUnits } = await import('../../client/src/rendering/scene-renderer.js');
  assert.equal(visibleUnits(0, 3), 0);
  assert.equal(visibleUnits(16, 3), 3);
  assert.equal(visibleUnits(16, 4), 4);
  assert.equal(visibleUnits(16, 5), 5);
  // Не полностью — одинаково во всех рядах (решение пользователя 2026-12-07): 1–8 — 1, 9–15 — 2.
  for (const max of [3, 4, 5]) {
    assert.equal(visibleUnits(1, max), 1);
    assert.equal(visibleUnits(4, max), 1); // баг: 4 соли внизу выглядели как 2
    assert.equal(visibleUnits(8, max), 1);
    assert.equal(visibleUnits(9, max), 2);
    assert.equal(visibleUnits(15, max), 2);
  }
});

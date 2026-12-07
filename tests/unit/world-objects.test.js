import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../../client/src/game/game.js';
import { createScenes, SCENE_ID } from '../../client/src/game/world/scenes.js';
import { TileMap } from '../../client/src/game/world/tile-map.js';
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

test('стоимости оборудования совпадают с названными пользователем', () => {
  assert.equal(EQUIPMENT_TYPES['shelf-small'].cost, 200);
  assert.equal(EQUIPMENT_TYPES['shelf-wide'].cost, 200);
  assert.equal(EQUIPMENT_TYPES['warehouse-rack'].cost, 300);
  assert.equal(EQUIPMENT_TYPES['storage-unit-a'].cost, 1000);
  assert.equal(EQUIPMENT_TYPES.checkout.cost, 3000);
  assert.equal(EQUIPMENT_TYPES['coffee-machine'].cost, 10000);
  assert.equal(EQUIPMENT_TYPES['video-camera'].cost, 500);
  assert.equal(EQUIPMENT_TYPES['frozen-fridge'].cost, 500); // маленький холодильник
  assert.equal(EQUIPMENT_TYPES['meat-fridge'].cost, 1000);
  assert.equal(EQUIPMENT_TYPES['meat-semi-fridge'].cost, 1000);
  assert.equal(EQUIPMENT_TYPES['robot-vacuum'], undefined); // робот — не стационарное оборудование
});

test('торговый стеллаж: 3 ряда по 2 вида товара = 6 слотов', () => {
  const { ids, scenes } = fresh();
  for (const type of ['shelf-small', 'shelf-wide']) {
    assert.equal(EQUIPMENT_TYPES[type].slotCount, 6);
    const shelf = placeObject(scenes.get(SCENE_ID.HALL), ids, type, 3, 6).object;
    assert.equal(shelf.slots.length, 6);
    sellObject(scenes.get(SCENE_ID.HALL), shelf.id);
  }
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
  assert.equal(sellPrice('veg-rack-scales'), null);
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
  assert.ok(mailbox.row >= 11, 'почтовый ящик на улице (тротуар)');
});

test('ID не переиспользуются после продажи', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'shelf-small', 3, 6);
  assert.ok(placed.ok);
  const firstId = placed.object.id;
  assert.ok(sellObject(hall, firstId).ok);
  const again = placeObject(hall, ids, 'shelf-small', 3, 6);
  assert.notEqual(again.object.id, firstId);
});

test('размещение: свободная клетка принимается, занятая и стена — нет, причина возвращается', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  assert.equal(canPlace(hall, 'shelf-small', 3, 6).ok, true);
  const busy = placeObject(hall, ids, 'shelf-small', 3, 2); // стеллаж уже стоит на 3–5, ряд 2
  assert.equal(busy.ok, false);
  assert.equal(busy.reason, 'Клетка занята');
  assert.equal(canPlace(hall, 'shelf-small', 0, 3).ok, false); // стена слева
  assert.equal(canPlace(hall, 'shelf-small', 18, 3).ok, false); // выходит за правую стену
  assert.equal(canPlace(hall, 'shelf-small', 3, 11).ok, false); // тротуар
  assert.equal(canPlace(hall, 'nope', 3, 6).ok, false);
});

test('зоны: торговый стеллаж не ставится на склад, складской не ставится в зал', () => {
  const { scenes } = fresh();
  assert.equal(canPlace(scenes.get(SCENE_ID.WAREHOUSE), 'shelf-small', 2, 6).ok, false);
  assert.equal(canPlace(scenes.get(SCENE_ID.HALL), 'warehouse-rack', 3, 6).ok, false);
  assert.equal(canPlace(scenes.get(SCENE_ID.WAREHOUSE), 'warehouse-rack', 2, 6).ok, true);
});

test('нельзя разрезать помещение: проход должен сохраняться', () => {
  const ids = new ObjectIdGenerator();
  const scene = {
    id: 'warehouse',
    map: TileMap.fromRows(['#####', '#...#', '#...#', '#...#', '#####']),
    doors: [],
    objects: [],
  };
  // Стеллаж на всю ширину посреди комнаты отделил бы верхний ряд от нижнего.
  const cut = placeObject(scene, ids, 'warehouse-rack', 1, 2);
  assert.equal(cut.ok, false);
  assert.equal(cut.reason, 'Нужно оставить проход');
  // У стены он не мешает проходу.
  assert.equal(placeObject(scene, ids, 'warehouse-rack', 1, 1).ok, true);
});

test('вход в магазин оборудованием перекрыть нельзя', () => {
  const { scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  assert.equal(canPlace(hall, 'checkout', 8, 10).ok, false); // клетки входа — не пол
});

test('перемещение сохраняет ID и содержимое, освобождает старые клетки', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'shelf-small', 3, 6).object;
  addToSlot(placed, 0, 'bread', 10);
  const moved = moveObject(hall, placed.id, 4, 6); // сдвиг на 1 клетку: пересекается с собой — допустимо
  assert.ok(moved.ok);
  assert.equal(moved.object.id, placed.id);
  assert.equal(moved.object.slots[0].count, 10);
  assert.equal(hall.map.isBlocked(3, 6), false);
  assert.equal(hall.map.isBlocked(6, 6), true);
});

test('перемещение отвергается: чужая клетка, постоянные объекты, неизвестный ID', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'shelf-small', 3, 6).object;
  assert.equal(moveObject(hall, placed.id, 3, 2).ok, false); // на другой стеллаж
  const mailbox = hall.objects.find((o) => o.type === 'mailbox');
  assert.equal(moveObject(hall, mailbox.id, 3, 11).reason, 'Этот объект нельзя перемещать');
  assert.equal(moveObject(hall, 'obj-999999', 1, 1).reason, 'Объект больше недоступен');
});

test('продажа: возврат 75%, клетки освобождены, объект исчез; постоянные и без цены не продаются', () => {
  const { ids, scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const placed = placeObject(hall, ids, 'checkout', 4, 6).object;
  const result = sellObject(hall, placed.id);
  assert.equal(result.refund, 2250);
  assert.equal(findObject(hall, placed.id), null);
  assert.equal(hall.map.isBlocked(4, 6), false);
  assert.equal(sellObject(hall, placed.id).ok, false); // повторная продажа
  const trash = hall.objects.find((o) => o.type === 'trash-can');
  assert.equal(sellObject(hall, trash.id).ok, false);
  const veg = placeObject(hall, ids, 'veg-rack-scales', 4, 6).object;
  assert.equal(sellObject(hall, veg.id).reason, 'Стоимость не определена');
});

test('слот стеллажа: вместимость 16, один товар в слоте', () => {
  const { ids, scenes } = fresh();
  const shelf = placeObject(scenes.get(SCENE_ID.HALL), ids, 'shelf-small', 3, 6).object;
  assert.equal(addToSlot(shelf, 0, 'bread', 10), 10);
  assert.equal(addToSlot(shelf, 0, 'bread', 10), 6); // принято только до 16
  assert.equal(shelf.slots[0].count, 16);
  assert.equal(addToSlot(shelf, 0, 'bread', 1), 0);
  assert.equal(addToSlot(shelf, 1, 'rice', 3), 3);
  assert.equal(addToSlot(shelf, 1, 'sugar', 3), 0); // в слоте уже другой товар
  assert.throws(() => addToSlot(shelf, 9, 'bread', 1));
});

test('область объекта в пикселях и игра хранит генератор ID', () => {
  const game = new Game();
  const shelf = game.scenes.get(SCENE_ID.HALL).objects.find((o) => o.type === 'shelf-small');
  assert.deepEqual(objectRect(shelf, 32), { x: 96, y: 64, w: 96, h: 32 });
  assert.ok(game.objectIds.next > 1);
});

test('мусорка стоит у входа в магазин с внутренней стороны; её можно перемещать, но не продавать', () => {
  const { scenes } = fresh();
  const hall = scenes.get(SCENE_ID.HALL);
  const trash = hall.objects.find((o) => o.type === 'trash-can');
  // Вход — клетки 9–10 в ряду 10; внутренняя сторона — ряд 9, рядом со входом.
  assert.equal(trash.row, 9);
  assert.ok(Math.abs(trash.col - 9.5) <= 2, `колонка ${trash.col}`);
  assert.equal(hall.map.isBlocked(9, 9), false);
  assert.equal(hall.map.isBlocked(10, 9), false);
  assert.ok(moveObject(hall, trash.id, 15, 4).ok);
  assert.equal(sellObject(hall, trash.id).reason, 'Этот объект нельзя продать');
});

test('склад стал больше: есть место для новых стеллажей, сцена больше одного экрана', () => {
  const { ids, scenes } = fresh();
  const warehouse = scenes.get(SCENE_ID.WAREHOUSE);
  assert.ok(warehouse.map.rows * 32 > 360, 'больше экрана по высоте');
  let placed = 0;
  for (const [col, row] of [[10, 3], [2, 9], [6, 9], [10, 9]]) {
    if (placeObject(warehouse, ids, 'warehouse-rack', col, row).ok) placed += 1;
  }
  assert.equal(placed, 4);
});

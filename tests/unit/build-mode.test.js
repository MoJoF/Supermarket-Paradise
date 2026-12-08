import test from 'node:test';
import assert from 'node:assert/strict';

import { Game, moveIntent } from '../../client/src/game/game.js';
import {
  BUILD_HISTORY_LIMIT,
  buildInteract,
  buildRedo,
  buildSell,
  buildUndo,
  objectAt,
  previewAt,
  sellCheck,
} from '../../client/src/game/building/build-mode.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { addDirt, dirtOf } from '../../client/src/game/cleaning/dirt.js';
import { tileOf } from '../../client/src/game/npc/walker.js';
import { objectTiles } from '../../client/src/game/world/equipment-catalog.js';

const idle = moveIntent({ x: 0, y: 0 });
const press = (extra) => ({ ...idle, ...extra });

/** Зал: режим покупки стеллажа (или «переставить», если typeId null). */
function building(typeId = 'shelf-small', sceneId = 'hall') {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.balanceCents = 15000_00; // денег хватает на серию покупок (старт — $1,500)
  game.openComputer();
  assert.equal(game.enterBuild(sceneId, typeId).ok, true);
  return game;
}

const at = (game, col, row) => {
  game.build.cursor = { col, row };
};

test('вход из компьютера: компьютер скрывается; Q — выход обратно к компьютеру', () => {
  const game = building();
  assert.equal(game.computerOpen, false);
  assert.ok(game.build);
  game.update(0.05, press({ dropPressed: true }));
  assert.equal(game.build, null);
  assert.equal(game.computerOpen, true);
  // В кабинете строить нельзя; на складе торговые стеллажи не продаются.
  assert.equal(game.enterBuild('office').ok, false);
  assert.equal(game.enterBuild('warehouse', 'shelf-small').ok, false);
});

test('покупка: E ставит стеллаж в клетку курсора и списывает $200; красная рамка — с причиной', () => {
  const game = building();
  const before = game.balanceCents;
  at(game, 8, 7);
  assert.equal(previewAt(game, game.build).ok, true);
  game.update(0.05, press({ interactPressed: true }));
  const shelf = objectAt(game.hall, 8, 7);
  assert.equal(shelf?.type, 'shelf-small');
  assert.equal(before - game.balanceCents, 200 * 100);
  assert.equal(game.ledger.today.get('equipment'), -20000);
  // На то же место — нельзя.
  const preview = previewAt(game, game.build);
  assert.equal(preview.ok, false);
  assert.equal(preview.reason, 'Клетка занята');
  // Денег нет — нельзя.
  at(game, 8, 10);
  game.balanceCents = 100;
  assert.equal(previewAt(game, game.build).reason, 'Не хватает денег');
});

test('курсор: стрелки сдвигают на клетку, удержание — с повтором; не выходит за сцену', () => {
  const game = building();
  at(game, 5, 5);
  game.update(0.05, press({ move: { x: 1, y: 0 } }));
  assert.deepEqual(game.build.cursor, { col: 6, row: 5 });
  game.update(0.05, press({ move: { x: 1, y: 0 } }));
  assert.deepEqual(game.build.cursor, { col: 6, row: 5 }); // повтор — не сразу
  for (let i = 0; i < 4; i += 1) game.update(0.05, press({ move: { x: 1, y: 0 } }));
  assert.equal(game.build.cursor.col, 7);
  game.update(0.05, press({ nav: { x: 0, y: -1 } }));
  assert.equal(game.build.cursor.row, 4);
  at(game, 0, 0);
  game.update(0.05, press({ move: { x: -1, y: -1 } }));
  assert.deepEqual(game.build.cursor, { col: 0, row: 0 });
  game.update(0.05, press({ buildTile: { col: 12, row: 9 } }));
  assert.deepEqual(game.build.cursor, { col: 12, row: 9 });
});

test('перестановка: E берёт стеллаж с товаром, E ставит — товар на месте; Q отменяет перенос', () => {
  const game = building(null);
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 5);
  at(game, shelf.col + 1, shelf.row);
  game.update(0.05, press({ interactPressed: true }));
  assert.equal(game.build.held.id, shelf.id);
  at(game, 8, 8);
  game.update(0.05, press({ interactPressed: true }));
  assert.equal(game.build.held, null);
  assert.deepEqual([shelf.col, shelf.row], [8, 8]);
  assert.equal(shelf.slots[0].count, 5);
  assert.equal(objectAt(game.hall, 3, 3), null);

  // Взял и передумал: Q — стеллаж остался, режим не закрылся.
  at(game, 9, 8);
  game.update(0.05, press({ interactPressed: true }));
  at(game, 12, 10);
  game.update(0.05, press({ dropPressed: true }));
  assert.equal(game.build.held, null);
  assert.ok(game.build);
  assert.deepEqual([shelf.col, shelf.row], [8, 8]);
});

test('неподвижное нельзя взять; мусорку можно двигать, но не продавать', () => {
  const game = building(null);
  const gate = game.hall.objects.find((o) => o.type === 'anti-theft-gate');
  at(game, gate.col, gate.row);
  assert.equal(previewAt(game, game.build).reason, 'Этот объект нельзя перемещать');
  const trash = game.hall.objects.find((o) => o.type === 'trash-can');
  at(game, trash.col, trash.row);
  assert.equal(previewAt(game, game.build).ok, true);
  assert.equal(sellCheck(game, game.build).reason, 'Этот объект нельзя продать');
});

test('продажа: только пустой стеллаж, 75%; с товаром — «Сначала уберите товар»', () => {
  const game = building(null);
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 1);
  at(game, shelf.col, shelf.row);
  game.update(0.05, press({ takePressed: true }));
  assert.equal(game.build.message, 'Сначала уберите товар');
  assert.ok(objectAt(game.hall, shelf.col, shelf.row));

  shelf.slots[0] = { productId: null, assignedProductId: null, count: 0, batches: [] };
  const before = game.balanceCents;
  game.update(0.05, press({ takePressed: true }));
  assert.equal(objectAt(game.hall, 3, 3), null);
  assert.equal(game.balanceCents - before, 150 * 100);

  // Складской стеллаж с коробкой — тоже нельзя.
  const wh = building(null, 'warehouse');
  const rack = wh.scenes.get('warehouse').objects.find((o) => o.cells);
  rack.cells[0] = createBox(wh.objectIds);
  at(wh, rack.col, rack.row);
  assert.equal(sellCheck(wh, wh.build).reason, 'Сначала уберите товар');
});

test('Undo/Redo: покупка — полный возврат; продажа — объект вернулся, 75% списаны; перенос — на прежнее место', () => {
  const game = building();
  const start = game.balanceCents;
  at(game, 8, 7);
  buildInteract(game, game.build);
  const id = objectAt(game.hall, 8, 7).id;
  game.update(0.05, press({ undoPressed: true }));
  assert.equal(objectAt(game.hall, 8, 7), null);
  assert.equal(game.balanceCents, start); // 100% назад
  game.update(0.05, press({ redoPressed: true }));
  assert.equal(objectAt(game.hall, 8, 7).id, id); // тот же ID
  assert.equal(game.balanceCents, start - 20000);

  // Перенос и его отмена.
  game.build.typeId = null;
  at(game, 9, 7);
  buildInteract(game, game.build);
  at(game, 8, 10);
  buildInteract(game, game.build);
  assert.equal(objectAt(game.hall, 9, 10).id, id);
  buildUndo(game, game.build);
  assert.equal(objectAt(game.hall, 9, 7).id, id);
  buildRedo(game, game.build);
  assert.equal(objectAt(game.hall, 9, 10).id, id);

  // Продажа и её отмена.
  at(game, 8, 10);
  const beforeSell = game.balanceCents;
  buildSell(game, game.build);
  assert.equal(game.balanceCents - beforeSell, 15000);
  buildUndo(game, game.build);
  assert.equal(objectAt(game.hall, 8, 10).id, id);
  assert.equal(game.balanceCents, beforeSell);
});

test('Undo отказывает с причиной: товар на купленном стеллаже, нет денег на отмену продажи, место занято', () => {
  const game = building();
  at(game, 8, 7);
  buildInteract(game, game.build);
  addToSlot(objectAt(game.hall, 8, 7), 0, 'bread', 1);
  assert.equal(buildUndo(game, game.build).reason, 'Сначала уберите товар');

  const g2 = building(null);
  at(g2, 3, 3);
  buildSell(g2, g2.build);
  g2.balanceCents = 0;
  assert.equal(buildUndo(g2, g2.build).reason, 'Не хватает денег');
  g2.balanceCents = 100000;
  // Место заняли новым стеллажом — вернуть нельзя.
  g2.build.typeId = 'shelf-small';
  at(g2, 4, 3);
  buildInteract(g2, g2.build);
  g2.build.undoStack.pop(); // оставить в истории только продажу
  assert.equal(buildUndo(g2, g2.build).reason, 'Клетка занята');
});

test('история — до 20 действий; новое действие очищает Redo; выход сбрасывает историю', () => {
  const game = building('veg-basket');
  let n = 0;
  for (let row = 4; row <= 10 && n < BUILD_HISTORY_LIMIT + 2; row += 2) {
    for (let col = 2; col <= 16 && n < BUILD_HISTORY_LIMIT + 2; col += 2) {
      at(game, col, row);
      if (buildInteract(game, game.build).ok) n += 1;
    }
  }
  assert.equal(n, BUILD_HISTORY_LIMIT + 2);
  assert.equal(game.build.undoStack.length, BUILD_HISTORY_LIMIT);
  buildUndo(game, game.build);
  assert.equal(game.build.redoStack.length, 1);
  at(game, 16, 10);
  buildInteract(game, game.build);
  assert.equal(game.build.redoStack.length, 0);
  game.exitBuild();
  game.enterBuild('hall', 'veg-basket');
  assert.equal(game.build.undoStack.length, 0);
});

test('нельзя перекрыть проход и загородить выход; касса требует места для кассира и покупателя', () => {
  const game = building();
  at(game, 17, 9); // клетки перед входом
  assert.equal(previewAt(game, game.build).ok, false);
  const checkoutBuild = building('checkout');
  at(checkoutBuild, 5, 8);
  assert.equal(previewAt(checkoutBuild, checkoutBuild.build).ok, true);
  checkoutBuild.hall.map.block(7, 9); // на месте покупателя что-то стоит
  assert.equal(previewAt(checkoutBuild, checkoutBuild.build).reason, 'Нужно место для кассира и покупателя');
});

test('стеллаж нельзя поставить на клетку покупателя или кассира у стоящей кассы (автоигра 16г: очередь вставала навсегда)', () => {
  const game = building();
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  // Клетка покупателя — перед кассой (+2, +1), кассира — за кассой (+2, −1); стеллаж 2×1 опорной клеткой на неё.
  at(game, checkout.col + 2, checkout.row + 1);
  assert.equal(previewAt(game, game.build).reason, 'Нужно место для кассира и покупателя');
  at(game, checkout.col + 1, checkout.row + 1); // правой клеткой на место покупателя
  assert.equal(previewAt(game, game.build).reason, 'Нужно место для кассира и покупателя');
});

test('касса с очередью — занята: двигать и продавать нельзя', () => {
  const game = building(null);
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  game.customers.queues.set(checkout.id, ['cust-1']);
  at(game, checkout.col, checkout.row);
  assert.equal(previewAt(game, game.build).reason, 'Касса занята');
  assert.equal(sellCheck(game, game.build).reason, 'Касса занята');
});

test('объект встал на людей, предметы и пятно — их переносит в ближайшую свободную клетку', () => {
  const game = building();
  game.day.phase = 'open';
  game.customers.plan.schedule = [];
  const c = game.customers.spawn(game, game.hall);
  c.state = 'shopping';
  c.inside = true;
  c.x = 9 * 32 + 16;
  c.y = 7 * 32 + 16 + 8;
  const box = createBox(game.objectIds);
  game.hall.items = [box];
  box.x = 10 * 32 + 16;
  box.y = 7 * 32 + 16;
  addDirt(game.hall, game.objectIds, 8, 7);
  at(game, 8, 7);
  assert.equal(buildInteract(game, game.build).ok, true);
  const covered = objectTiles(objectAt(game.hall, 8, 7)).map((t) => `${t.col},${t.row}`);
  const t = tileOf(c);
  assert.equal(covered.includes(`${t.col},${t.row}`), false);
  const b = tileOf(box);
  assert.equal(covered.includes(`${b.col},${b.row}`), false);
  const [spot] = dirtOf(game.hall);
  assert.equal(covered.includes(`${spot.col},${spot.row}`), false);
});

test('во время строительства мир идёт: часы и покупатели', () => {
  const game = building();
  game.closeComputer();
  game.startWorkDay();
  game.customers.plan.schedule = [];
  const minutes = game.day.minutes;
  for (let i = 0; i < 20; i += 1) game.update(0.05, idle);
  assert.ok(game.day.minutes > minutes);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { RACK_CELLS, boxCount, putBox, takeBoxFromCell } from '../../client/src/game/items/rack.js';
import { placeObject } from '../../client/src/game/world/world-objects.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true, interactHeld: true };

/** Игрок на складе под стеллажом (X 2–4, Y 3). */
function atRack(box) {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.WAREHOUSE, 3, 4);
  const warehouse = game.scenes.get(SCENE_ID.WAREHOUSE);
  const rack = warehouse.objects.find((o) => o.type === 'warehouse-rack' && o.col === 2);
  if (box) game.carrying = createBox(game.objectIds, box);
  game.update(DT, idle);
  return { game, warehouse, rack };
}

test('складской стеллаж: 4 ряда по 3 коробки = 12 мест, новые стеллажи тоже', () => {
  assert.equal(RACK_CELLS, 12);
  const game = new Game();
  const warehouse = game.scenes.get(SCENE_ID.WAREHOUSE);
  for (const rack of warehouse.objects.filter((o) => o.type === 'warehouse-rack')) {
    assert.deepEqual(rack.cells, Array(12).fill(null));
  }
  const placed = placeObject(warehouse, game.objectIds, 'warehouse-rack', 10, 8).object;
  assert.equal(placed.cells.length, 12);
});

test('ячейка хранит одну коробку', () => {
  const game = new Game();
  const rack = game.scenes.get(SCENE_ID.WAREHOUSE).objects.find((o) => o.type === 'warehouse-rack');
  const a = createBox(game.objectIds, { productId: 'bread', count: 32, unitCostCents: 100 });
  const b = createBox(game.objectIds);
  assert.equal(putBox(rack, 0, a), true);
  assert.equal(putBox(rack, 0, b), false);
  assert.equal(boxCount(rack), 1);
  assert.equal(takeBoxFromCell(rack, 0), a);
  assert.equal(takeBoxFromCell(rack, 0), null);
});

test('с коробкой у стеллажа целью становится свободная ячейка; E кладёт коробку', () => {
  const { game, rack } = atRack({ productId: 'rice', count: 32, unitCostCents: 150 });
  const hint = game.interaction.hintTarget;
  assert.equal(hint.cell.objectId, rack.id);
  assert.equal(game.interaction.candidates.length, 12);
  const index = hint.cell.index;
  const box = game.carrying;
  game.update(DT, press);
  assert.equal(game.carrying, null);
  assert.equal(rack.cells[index], box);
  assert.equal(box.count, 32); // содержимое и партии сохраняются
});

test('с пустыми руками целью становится ячейка с коробкой; E берёт коробку', () => {
  const { game, rack } = atRack();
  assert.equal(game.interaction.hintTarget, null);
  const box = createBox(game.objectIds, { productId: 'sugar', count: 10, unitCostCents: 110 });
  putBox(rack, 4, box);
  game.update(DT, idle);
  assert.equal(game.interaction.hintTarget.cell.index, 4);
  game.update(DT, press);
  assert.equal(game.carrying, box);
  assert.equal(rack.cells[4], null);
});

test('переключение ячеек и заполнение: занятая ячейка больше не цель для коробки', () => {
  const { game, rack } = atRack({ productId: 'rice', count: 32, unitCostCents: 150 });
  const first = game.interaction.hintTarget.cell.index;
  game.update(DT, press);
  game.carrying = createBox(game.objectIds, { productId: 'bread', count: 32, unitCostCents: 100 });
  game.update(DT, idle);
  assert.ok(game.interaction.candidates.every((t) => t.cell.index !== first));
  assert.equal(game.interaction.candidates.length, 11);
  assert.equal(boxCount(rack), 1);
});

test('стеллаж полон: E показывает «На стеллаже нет места»', () => {
  const { game, rack } = atRack({ productId: 'rice', count: 32, unitCostCents: 150 });
  for (let i = 0; i < 12; i += 1) putBox(rack, i, createBox(game.objectIds));
  game.update(DT, idle);
  game.update(DT, press);
  assert.equal(game.interaction.message?.text, 'На стеллаже нет места');
  assert.ok(game.carrying);
});

test('пустая коробка тоже хранится на стеллаже', () => {
  const { game, rack } = atRack({});
  game.update(DT, press);
  assert.equal(boxCount(rack), 1);
});

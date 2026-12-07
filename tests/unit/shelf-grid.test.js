// Выбор полки стеллажа (решение пользователя 2026-12-07): умный первый выбор,
// перебор колесом по столбцам, крестовина по сетке, указание мышью/касанием.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { cycleOrder, gridStep } from '../../client/src/game/interaction/interaction-controller.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true, interactHeld: true };

function fill(slot, productId, count) {
  Object.assign(slot, { productId, count, batches: count ? [{ count, unitCostCents: 100 }] : [] });
}

/** Игрок под стеллажом shelf-small (X 3–5, Y 3). Слоты: 0/1 — верх, 2/3 — середина, 4/5 — низ. */
function atShelf(box, setup = () => {}) {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 4, 4);
  const shelf = game.scenes.get(SCENE_ID.HALL).objects.find((o) => o.type === 'shelf-small');
  setup(shelf);
  game.carrying = createBox(game.objectIds, box);
  game.update(DT, idle);
  return { game, shelf };
}

const selectedIndex = (game) => game.interaction.selected?.slot?.index;

test('первый выбор с товаром: полка с тем же товаром раньше свободной, даже если она ниже', () => {
  const { game } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 }, (shelf) => {
    fill(shelf.slots[4], 'bread', 8);
    fill(shelf.slots[1], 'rice', 16); // чужой полный товар — не цель
  });
  assert.equal(selectedIndex(game), 4);
});

test('первый выбор с товаром: раскупленная полка, где стоял этот товар, раньше свободной (пользователь 2026-12-07)', () => {
  const { game } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 }, (shelf) => {
    fill(shelf.slots[4], null, 0);
    shelf.slots[4].assignedProductId = 'bread'; // хлеб раскупили — полка помнит товар
  });
  assert.equal(selectedIndex(game), 4);
});

test('на раскупленную полку можно поставить другой товар — она начинает помнить его', () => {
  const { game, shelf } = atShelf({ productId: 'rice', count: 32, unitCostCents: 100 }, (sh) => {
    for (const slot of sh.slots) {
      fill(slot, 'salt', 16);
      slot.assignedProductId = 'salt';
    }
    fill(sh.slots[4], null, 0);
    sh.slots[4].assignedProductId = 'bread';
  });
  assert.equal(selectedIndex(game), 4);
  game.update(DT, press);
  game.update(DT, idle);
  assert.equal(shelf.slots[4].productId, 'rice');
  assert.equal(shelf.slots[4].assignedProductId, 'rice');
});

test('первый выбор с пустой коробкой: полка с товаром (нижняя, если товар только внизу)', () => {
  const { game } = atShelf({}, (shelf) => {
    fill(shelf.slots[5], 'rice', 6);
  });
  assert.equal(selectedIndex(game), 5);
  game.update(DT, { ...idle, takePressed: true, takeHeld: true });
  game.update(DT, idle);
  assert.ok(game.carrying.count > 0); // забрал с нижней полки кнопкой «забрать»
});

test('без подходящей полки с тем же товаром — свободная, при равенстве верхняя', () => {
  const { game } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  assert.equal(game.interaction.selected.grid.row, 0);
});

test('колесо: полки стеллажа сверху вниз, затем следующий столбец', () => {
  const { game } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const start = selectedIndex(game);
  const seen = [start];
  for (let i = 0; i < 5; i += 1) {
    game.update(DT, { ...idle, switchDir: 1 });
    seen.push(selectedIndex(game));
  }
  const col = start % 2;
  const expected = [col, col + 2, col + 4, 1 - col, 1 - col + 2, 1 - col + 4];
  assert.deepEqual(seen, expected);
});

test('крестовина: вниз/вверх — полка в том же столбце, вправо/влево — соседний столбец', () => {
  const { game } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const col = selectedIndex(game) % 2;
  game.update(DT, { ...idle, nav: { x: 0, y: 1 } });
  assert.equal(selectedIndex(game), col + 2);
  game.update(DT, { ...idle, nav: { x: 0, y: 1 } });
  assert.equal(selectedIndex(game), col + 4);
  game.update(DT, { ...idle, nav: { x: col === 0 ? 1 : -1, y: 0 } });
  assert.equal(selectedIndex(game), 1 - col + 4); // тот же ряд в соседнем столбце
  game.update(DT, { ...idle, nav: { x: 0, y: -1 } });
  assert.equal(selectedIndex(game), 1 - col + 2);
});

test('указание мышью/касанием выбирает полку; клик мышью выкладывает в неё', () => {
  const { game, shelf } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const id = `${shelf.id}#5`;
  game.update(DT, { ...idle, pointId: id }); // касание или наведение — только выбор
  assert.equal(selectedIndex(game), 5);
  assert.equal(shelf.slots[5].count, 0);
  game.update(DT, { ...idle, pointId: id, pointClick: true, interactHeld: true });
  game.update(DT, idle);
  assert.equal(shelf.slots[5].count, 16);
});

test('указание на полку, которая не цель (далеко или не подходит), ничего не меняет', () => {
  const { game } = atShelf({ productId: 'bread', count: 32, unitCostCents: 100 });
  const before = game.interaction.selected;
  game.update(DT, { ...idle, pointId: 'obj-999999#0', pointClick: true });
  assert.equal(game.interaction.selected.id, before.id);
});

test('сетка: порядок перебора и шаг за край', () => {
  const t = (id, group, row, col) => ({ id, grid: group ? { group, row, col, priority: 0 } : undefined });
  const a0 = t('a0', 'A', 0, 0);
  const a1 = t('a1', 'A', 0, 1);
  const a2 = t('a2', 'A', 1, 0);
  const trash = t('trash');
  assert.deepEqual(cycleOrder([a1, trash, a0, a2]).map((x) => x.id), ['a0', 'a2', 'a1', 'trash']);
  assert.equal(gridStep([a0, a1, a2], a0, { x: 0, y: 1 }), a2);
  assert.equal(gridStep([a0, a1, a2], a2, { x: 0, y: 1 }), null); // ниже полок нет
  assert.equal(gridStep([a0, a1, a2], a2, { x: 1, y: 0 }), a1); // ближайшая полка соседнего столбца
});

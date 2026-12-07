import test from 'node:test';
import assert from 'node:assert/strict';

import { Game, moveIntent } from '../../client/src/game/game.js';
import { EXPANSION_COST_CENTS, EXPANSION_ROWS, buyExpansion, expansionCheck } from '../../client/src/game/building/expansion.js';
import { customerAreaM2 } from '../../client/src/game/customers/customers.js';
import { TILE } from '../../client/src/game/world/tile-map.js';
import { canPlace } from '../../client/src/game/world/world-objects.js';

const idle = moveIntent({ x: 0, y: 0 });

function rich() {
  const game = new Game({ rng: () => 0.5, thiefChance: 0, dirtChance: 0 });
  game.balanceCents = 10000_00;
  return game;
}

test('расширение: +2 ряда пола снизу, $2000, аренда +$40; двери, выходы и улица на месте', () => {
  assert.equal(EXPANSION_ROWS, 2);
  assert.equal(EXPANSION_COST_CENTS, 2000_00);
  const game = rich();
  const hall = game.hall;
  const before = { rows: hall.map.rows, kinds: hall.map.kinds.slice(0, (hall.map.rows - 1) * hall.map.cols), rent: game.rentCents };
  const area = customerAreaM2(hall);
  const result = buyExpansion(game, 'hall');
  assert.equal(result.ok, true);
  assert.equal(hall.map.rows, before.rows + 2);
  assert.equal(game.balanceCents, 8000_00);
  assert.equal(game.rentCents, before.rent + 40_00);
  assert.equal(game.ledger.today.get('expansion'), -2000_00);
  // Всё выше старой нижней стены не изменилось.
  assert.deepEqual(hall.map.kinds.slice(0, before.kinds.length), before.kinds);
  // Старая нижняя стена стала полом; новая стена внизу; улица продолжается.
  assert.equal(hall.map.kindAt(5, before.rows - 1), TILE.FLOOR);
  assert.equal(hall.map.kindAt(5, hall.map.rows - 1), TILE.WALL);
  assert.equal(hall.map.kindAt(20, hall.map.rows - 1), TILE.SIDEWALK);
  assert.equal(hall.map.kindAt(19, before.rows), TILE.WALL); // правая стена зала
  // Площадь +18×2 м²; покупатели появляются у нового нижнего края тротуара.
  assert.equal(customerAreaM2(hall), area + 36);
  assert.deepEqual(hall.customerRoutes.spawn, [20, hall.map.rows - 1]);
  // На новом полу можно ставить оборудование.
  assert.equal(canPlace(hall, 'shelf-small', 5, before.rows).ok, true);
});

test('оборудование на месте: занятость клеток переносится в новую карту', () => {
  const game = rich();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  assert.equal(game.hall.map.isBlocked(shelf.col, shelf.row), true);
  buyExpansion(game, 'hall');
  assert.equal(game.hall.map.isBlocked(shelf.col, shelf.row), true);
});

test('склад расширяется отдельно; предела нет; без денег — отказ', () => {
  const game = rich();
  const rows = game.scenes.get('warehouse').map.rows;
  const hallRows = game.hall.map.rows;
  for (let i = 0; i < 4; i += 1) assert.equal(buyExpansion(game, 'warehouse').ok, true);
  assert.equal(game.scenes.get('warehouse').map.rows, rows + 8);
  assert.equal(game.hall.map.rows, hallRows);
  assert.deepEqual(game.expansionsBy, { hall: 0, warehouse: 4 });
  assert.equal(game.expansions, 4);
  assert.equal(game.balanceCents, 2000_00);
  assert.equal(buyExpansion(game, 'warehouse').ok, true);
  assert.deepEqual(expansionCheck(game, 'warehouse'), { ok: false, reason: 'Не хватает денег' });
  assert.equal(expansionCheck(game, 'office').ok, false);
});

test('по новому полу можно ходить: игрок проходит в новые ряды склада', () => {
  const game = rich();
  buyExpansion(game, 'warehouse');
  const map = game.scenes.get('warehouse').map;
  game.player.placeAtTile('warehouse', 10, map.rows - 4);
  const down = moveIntent({ x: 0, y: 1 });
  for (let t = 0; t < 3; t += 0.05) game.update(0.05, down);
  const row = Math.floor((game.player.y - 1) / 32); // y — низ ступней, у самой стены
  assert.equal(row, map.rows - 2); // упёрся в новую нижнюю стену
});

test('в рабочий день расширение зала сразу пересчитывает план; добавка — до 22:00, пришедшие не исчезают', () => {
  const game = rich();
  game.startWorkDay();
  game.day.minutes = 15 * 60;
  const plan = game.customers.plan;
  const total = plan.total;
  plan.spawned = 10;
  const arrived = plan.schedule.slice(0, 10);
  for (let i = 0; i < 6; i += 1) buyExpansion(game, 'hall');
  assert.ok(plan.total > total, `${plan.total} > ${total}`);
  assert.equal(plan.schedule.length, plan.total);
  assert.deepEqual(plan.schedule.slice(0, 10), arrived);
  const added = plan.schedule.slice(10);
  assert.ok(added.every((m, i) => i === 0 || m >= added[i - 1]), 'по времени');
  assert.ok(plan.schedule.filter((m) => m >= 15 * 60).length >= plan.total - total);
  assert.ok(plan.schedule.every((m) => m < 22 * 60));
  game.update(0.05, idle);
});

test('закрытый магазин: план не меняется', () => {
  const game = rich();
  buyExpansion(game, 'hall');
  assert.equal(game.customers.plan.total, 0);
});

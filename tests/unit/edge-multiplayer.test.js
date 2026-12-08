// Этап 16д (S16д-3а): конфликты двух игроков в одной симуляции (docs/14 §2.2, §4). Переподключение — 16б.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { objectTiles } from '../../client/src/game/world/equipment-catalog.js';
import { buildInteract } from '../../client/src/game/building/build-mode.js';
import { isDetainable } from '../../client/src/game/security/theft.js';
import { tileOf } from '../../client/src/game/npc/walker.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true, interactHeld: true };
const take = { ...idle, takePressed: true, takeHeld: true };

function twoPlayers() {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  const guest = game.addSession({ id: 'p2', nickname: 'Гость' });
  return { game, host: game.sessions.get('local'), guest };
}
const both = (game, a, b = a) => game.update(DT, new Map([['local', a], ['p2', b]]));

/** Оба игрока под левой половиной первого торгового стеллажа (цель — один и тот же слот). */
function atShelf(game, host, guest) {
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  const tiles = objectTiles(shelf);
  const row = Math.max(...tiles.map((t) => t.row)) + 1;
  host.player.placeAtTile(SCENE_ID.HALL, tiles[0].col, row);
  guest.player.placeAtTile(SCENE_ID.HALL, tiles[0].col, row);
  both(game, idle);
  return shelf;
}
const onShelf = (shelf, productId) => shelf.slots.filter((s) => s.productId === productId).reduce((n, s) => n + s.count, 0);

test('два игрока выкладывают в один слот одновременно: товар не теряется и не удваивается, слот не больше 16', () => {
  const { game, host, guest } = twoPlayers();
  const shelf = atShelf(game, host, guest);
  host.carrying = createBox(game.objectIds, { productId: 'bread', count: 10, unitCostCents: 100 });
  guest.carrying = createBox(game.objectIds, { productId: 'bread', count: 10, unitCostCents: 100 });
  both(game, idle);
  both(game, press);
  for (let i = 0; i < 40; i += 1) both(game, idle);
  const inBoxes = (host.carrying?.count ?? 0) + (guest.carrying?.count ?? 0);
  assert.equal(onShelf(shelf, 'bread') + inBoxes, 20);
  assert.ok(shelf.slots.every((s) => s.count >= 0 && s.count <= 16));
});

test('два игрока забирают R из одного слота одновременно: сумма сохраняется, остаток не отрицательный', () => {
  const { game, host, guest } = twoPlayers();
  const shelf = atShelf(game, host, guest);
  addToSlot(shelf, 0, 'rice', 5);
  host.carrying = createBox(game.objectIds);
  guest.carrying = createBox(game.objectIds);
  both(game, idle);
  for (let i = 0; i < 100; i += 1) both(game, take);
  both(game, idle);
  assert.equal(onShelf(shelf, 'rice') + host.carrying.count + guest.carrying.count, 5);
  assert.ok(shelf.slots.every((s) => s.count >= 0));
});

test('два игрока задерживают одного вора одновременно: задержан один раз, брошенного товара — сколько украл', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  const guest = game.addSession({ id: 'p2', nickname: 'Гость' });
  const host = game.sessions.get('local');
  game.startWorkDay();
  game.customers.plan.schedule = [];
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 8);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 3;
  for (let t = 0; t < 60 && thief.state !== 'fleeing'; t += DT) both(game, idle);
  assert.equal(thief.state, 'fleeing');
  const { col, row } = tileOf(thief);
  host.player.placeAtTile('hall', col, row);
  guest.player.placeAtTile('hall', col, row);
  thief.prevX = thief.x;
  const caught = game.stats.thievesCaught;
  const balance = game.balanceCents;
  assert.equal(thief.stolen.length, 3);
  both(game, press);
  assert.equal(isDetainable(thief), false);
  assert.equal(game.stats.thievesCaught - caught, 1);
  // Второй игрок в том же шаге может сразу подобрать брошенное — оно оплачивается по закупочной цене.
  const returned = (game.balanceCents - balance) / game.market.purchasePrice('bread');
  assert.equal(game.hall.items.filter((i) => i.kind === 'goods').length + returned, 3);
});

test('два игрока берут коробку из одной ячейки складского стеллажа: достаётся одному, коробка не удваивается', () => {
  const { game, host, guest } = twoPlayers();
  const warehouse = game.scenes.get(SCENE_ID.WAREHOUSE);
  const rack = warehouse.objects.find((o) => o.cells);
  rack.cells.fill(null);
  const box = createBox(game.objectIds, { productId: 'salt', count: 32, unitCostCents: 50 });
  rack.cells[rack.cells.length - 1] = box; // нижний ряд
  const tiles = objectTiles(rack);
  const row = Math.max(...tiles.map((t) => t.row)) + 1;
  host.player.placeAtTile(SCENE_ID.WAREHOUSE, tiles.at(-1).col, row);
  guest.player.placeAtTile(SCENE_ID.WAREHOUSE, tiles.at(-1).col, row);
  for (let i = 0; i < 3; i += 1) both(game, idle);
  const reachable = host.interaction.selected?.id?.includes('@');
  both(game, press);
  const holders = [host.carrying, guest.carrying].filter((c) => c?.id === box.id).length;
  const inRack = rack.cells.filter((c) => c?.id === box.id).length;
  assert.equal(holders + inRack, 1, 'коробка в одном месте');
  if (reachable) assert.equal(holders, 1, 'первый игрок взял коробку');
});

// Стеллаж, который Host держит в переносе, — недоступная цель для гостя.
// docs/14 §4.5: «взаимодействие с оборудованием во время его перемещения недоступно» (S16д-5а).
test('стеллаж в переносе у Host: гость не может выложить на него товар (docs/14 §4.5)', () => {
  const { game, host, guest } = twoPlayers();
  const shelf = atShelf(game, host, guest);
  host.player.placeAtTile(SCENE_ID.OFFICE, 2, 6);
  game.asSession('local', () => {
    game.openComputer();
    game.enterBuild('hall', null);
    game.build.cursor = { col: shelf.col, row: shelf.row };
    assert.equal(buildInteract(game, game.build).ok, true);
  });
  assert.ok(host.build.held);
  guest.carrying = createBox(game.objectIds, { productId: 'bread', count: 10, unitCostCents: 100 });
  both(game, idle);
  both(game, idle, press);
  for (let i = 0; i < 20; i += 1) both(game, idle);
  assert.equal(onShelf(shelf, 'bread'), 0, 'на стеллаж в переносе не выложено');
  assert.equal(guest.carrying.count, 10);
});

// docs/14 §4.4 (S16д-6а): задерживают одновременно — задерживает ближайший, даже если он позже по порядку входа.
test('два игрока задерживают одного вора: задерживает ближайший (гость ближе Host)', () => {
  const { game, host, guest } = twoPlayers();
  game.startWorkDay();
  game.customers.plan.schedule = [];
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 8);
  const thief = game.customers.spawn(game, game.hall, { thief: true });
  thief.quota = 2;
  for (let t = 0; t < 60 && thief.state !== 'fleeing'; t += DT) both(game, idle);
  assert.equal(thief.state, 'fleeing');
  // Оба в радиусе задержания, гость ближе.
  host.player.x = thief.x + 20;
  host.player.y = thief.y;
  host.player.sceneId = SCENE_ID.HALL;
  guest.player.x = thief.x + 6;
  guest.player.y = thief.y;
  guest.player.sceneId = SCENE_ID.HALL;
  const events = both(game, press);
  const detains = events.filter((e) => e.type === 'detain');
  assert.equal(detains.length, 1, 'задержан один раз');
  assert.equal(detains[0].sessionId, 'p2', 'задержал ближайший — гость');
  assert.equal(isDetainable(thief), false);
});

// docs/14 §8.3 (S16д-4а): переносимая коробка при закрытии магазина остаётся на полу под игроком.
test('конец дня: коробка в руках у каждого игрока падает на пол под ним', () => {
  const { game, host, guest } = twoPlayers();
  game.startWorkDay();
  game.customers.plan.schedule = [];
  host.player.placeAtTile(SCENE_ID.HALL, 6, 6);
  guest.player.placeAtTile(SCENE_ID.WAREHOUSE, 3, 4);
  const a = createBox(game.objectIds, { productId: 'bread', count: 5, unitCostCents: 100 });
  const b = createBox(game.objectIds, { productId: 'salt', count: 7, unitCostCents: 50 });
  host.carrying = a;
  guest.carrying = b;
  const hostAt = { x: host.player.x, y: host.player.y };
  game.day.minutes = 22 * 60;
  assert.equal(game.endWorkDay().ok, true);
  assert.equal(host.carrying, null);
  assert.equal(guest.carrying, null);
  const onFloorA = game.hall.items.find((i) => i.id === a.id);
  const onFloorB = game.scenes.get(SCENE_ID.WAREHOUSE).items.find((i) => i.id === b.id);
  assert.ok(onFloorA && onFloorB, 'обе коробки на полу своей сцены');
  assert.ok(Math.hypot(onFloorA.x - hostAt.x, onFloorA.y - hostAt.y) < 8, 'под игроком');
  assert.equal(onFloorA.count + onFloorB.count, 12, 'товар не потерян');
});

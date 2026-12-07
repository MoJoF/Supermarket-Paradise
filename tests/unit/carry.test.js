import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import {
  EMPTY_BOX_REWARD_CENTS,
  STARTING_BALANCE_CENTS,
  createBox,
  dropItem,
  isEmptyBox,
  pickupTargets,
} from '../../client/src/game/items/floor-items.js';
import { readGamepad } from '../../client/src/input/gamepad.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true, interactHeld: true };
const drop = { ...idle, dropPressed: true };

/** Игрок в зале на клетке (col, row); коробка у его ног. */
function setup(col = 8, row = 8) {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, col, row);
  const hall = game.scenes.get(SCENE_ID.HALL);
  const box = dropItem(hall, createBox(game.objectIds), game.player.x, game.player.y + 4);
  game.update(DT, idle);
  return { game, hall, box };
}

test('стартовый баланс $1,500 (пользователь 2026-12-07), награда за пустую коробку $8', () => {
  assert.equal(new Game().balanceCents, STARTING_BALANCE_CENTS);
  assert.equal(STARTING_BALANCE_CENTS, 150000);
  assert.equal(EMPTY_BOX_REWARD_CENTS, 800);
});

test('подбор мгновенный: E на коробке — она в руках и исчезла с пола', () => {
  const { game, hall, box } = setup();
  assert.equal(game.interaction.selected?.id, box.id);
  game.update(DT, press);
  assert.equal(game.carrying?.id, box.id);
  assert.equal(hall.items.length, 0);
});

test('подбор на ходу: движение не мешает (в отличие от других действий)', () => {
  const { game, box } = setup();
  game.update(DT, { ...press, move: { x: 1, y: 0 } });
  assert.equal(game.carrying?.id, box.id);
});

test('в руках только один предмет: второй — «Руки заняты»', () => {
  const { game, hall } = setup();
  game.update(DT, press);
  const second = dropItem(hall, createBox(game.objectIds), game.player.x, game.player.y + 4);
  game.update(DT, idle);
  game.update(DT, press);
  assert.notEqual(game.carrying.id, second.id);
  assert.equal(game.interaction.message?.text, 'Руки заняты');
  assert.equal(hall.items.length, 1);
});

test('Q: предмет падает под ноги', () => {
  const { game, hall, box } = setup();
  game.update(DT, press);
  game.update(DT, drop);
  assert.equal(game.carrying, null);
  assert.equal(hall.items[0].id, box.id);
  assert.ok(Math.hypot(hall.items[0].x - game.player.x, hall.items[0].y - game.player.y) < 1);
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS);
});

test('Q с пустыми руками ничего не делает', () => {
  const { game } = setup();
  const events = game.update(DT, drop);
  assert.deepEqual(events.filter((e) => e.type === 'drop' || e.type === 'discard'), []);
});

test('наложение: предметы в одной точке слегка смещены, последний сверху и подбирается первым', () => {
  const game = new Game();
  const hall = game.scenes.get(SCENE_ID.HALL);
  const a = dropItem(hall, createBox(game.objectIds), 300, 300);
  const b = dropItem(hall, createBox(game.objectIds), 300, 300);
  assert.notDeepEqual([a.x, a.y], [b.x, b.y]);
  assert.ok(b.order > a.order);
  const targets = pickupTargets(hall);
  assert.deepEqual(targets.map((t) => t.id), [b.id]);
});

test('пустая коробка в мусорку — кнопкой E: пропадает навсегда, баланс +$8', () => {
  // Мусорка: X 18, Y 8. Встаём рядом слева.
  const { game, hall, box } = setup(17, 8);
  game.update(DT, press);
  const trash = hall.objects.find((o) => o.type === 'trash-can');
  game.update(DT, idle);
  assert.equal(game.interaction.hintTarget?.id, trash.id);
  const events = game.update(DT, press);
  assert.deepEqual(events.at(-1), { type: 'discard', targetId: box.id });
  assert.equal(game.carrying, null);
  assert.equal(hall.items.length, 0);
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS + 800);
});

test('Q у мусорки просто бросает коробку под ноги', () => {
  const { game, hall } = setup(17, 8);
  game.update(DT, press);
  game.update(DT, drop);
  assert.equal(hall.items.length, 1);
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS);
});

test('коробку с товаром в мусорку не выбросить: причина после нажатия E', () => {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 17, 8);
  const hall = game.scenes.get(SCENE_ID.HALL);
  const full = dropItem(hall, createBox(game.objectIds, { productId: 'bread', count: 5 }), game.player.x, game.player.y + 4);
  assert.equal(isEmptyBox(full), false);
  game.update(DT, idle);
  game.update(DT, press);
  game.update(DT, idle);
  game.update(DT, press);
  assert.equal(game.carrying?.id, full.id);
  assert.equal(game.interaction.message?.text, 'Выбросить можно только пустую коробку');
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS);
});

test('вдали от мусорки пустая коробка просто падает под ноги', () => {
  const { game, hall } = setup(5, 8);
  game.update(DT, press);
  game.update(DT, drop);
  assert.equal(hall.items.length, 1);
  assert.equal(game.balanceCents, STARTING_BALANCE_CENTS);
});

test('предмет остаётся в руках при переходе между сценами', () => {
  const { game } = setup(1, 7);
  game.update(DT, press);
  for (let i = 0; i < 40 && game.player.sceneId === SCENE_ID.HALL; i += 1) {
    game.update(DT, moveIntent({ x: -1, y: 0 }));
  }
  assert.equal(game.player.sceneId, SCENE_ID.OFFICE);
  assert.ok(game.carrying);
});

test('геймпад: кнопка сброса — B / ○ (индекс 1)', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  buttons[1] = { pressed: true, value: 1 };
  assert.equal(readGamepad({ id: 'Xbox', axes: [0, 0], buttons }).drop, true);
});

test('у стеллажа с пустыми руками виден его товар; с коробкой, вдали и в компьютере — нет', () => {
  const game = new Game();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  game.player.placeAtTile(SCENE_ID.HALL, shelf.col + 1, shelf.row + 1);
  assert.equal(game.inspectedShelf, shelf);
  game.carrying = { kind: 'box', productId: null, count: 0, batches: [] };
  assert.equal(game.inspectedShelf, null);
  game.carrying = null;
  game.computerOpen = true;
  assert.equal(game.inspectedShelf, null);
  game.computerOpen = false;
  game.player.placeAtTile(SCENE_ID.HALL, shelf.col + 1, shelf.row + 6);
  assert.equal(game.inspectedShelf, null);
});

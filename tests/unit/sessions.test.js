// Этап 14а: несколько игроков в одной симуляции (docs/03 §8 — первый зарегистрированный запрос побеждает).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY_START_POINT, Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { createBox, dropItem } from '../../client/src/game/items/floor-items.js';
import { objectTiles } from '../../client/src/game/world/equipment-catalog.js';
import { playerSkin } from '../../client/src/game/player/player-session.js';
import { serializeGame, restoreGame } from '../../client/src/game/save/save-format.js';
import { applyNetState, encodeNetState } from '../../client/src/game/save/net-state.js';

const DT = 0.05;
const idle = moveIntent({ x: 0, y: 0 });
const press = { ...idle, interactPressed: true, interactHeld: true };

/** Игра с двумя игроками: 'local' (Host) и 'p2'. */
function twoPlayers() {
  const game = new Game();
  const guest = game.addSession({ id: 'p2', nickname: 'Гость' });
  return { game, host: game.sessions.get('local'), guest };
}

/** Клетка под объектом сцены (с которой он в радиусе взаимодействия). */
function tileBelow(game, sceneId, type) {
  const object = game.scenes.get(sceneId).objects.find((o) => o.type === type);
  const tiles = objectTiles(object);
  const col = tiles[0].col;
  const row = Math.max(...tiles.map((t) => t.row)) + 1;
  return { object, col, row };
}

test('гость появляется в зале у двери в кабинет; внешность — по порядку входа', () => {
  const { game, guest } = twoPlayers();
  assert.equal(guest.player.sceneId, DAY_START_POINT.sceneId);
  assert.deepEqual(guest.player.skin, playerSkin(1));
  assert.deepEqual(game.sessions.get('local').player.skin, playerSkin(0));
  assert.deepEqual(playerSkin(5), playerSkin(0), 'по кругу из 5');
});

test('одиночная игра: game.player и game.carrying — поля единственного игрока', () => {
  const game = new Game();
  assert.equal(game.sessionList.length, 1);
  assert.equal(game.player, game.sessions.get('local').player);
  game.carrying = { kind: 'box', id: 'x', count: 0, batches: [] };
  assert.equal(game.sessions.get('local').carrying.id, 'x');
});

test('два игрока тянутся к одной коробке: достаётся первому по порядку, второй — с пустыми руками', () => {
  const { game, host, guest } = twoPlayers();
  host.player.placeAtTile(SCENE_ID.HALL, 8, 8);
  guest.player.placeAtTile(SCENE_ID.HALL, 8, 8);
  const hall = game.hall;
  const box = dropItem(hall, createBox(game.objectIds), host.player.x, host.player.y + 4);
  game.update(DT, new Map([['local', idle], ['p2', idle]]));
  game.update(DT, new Map([['local', press], ['p2', press]]));
  assert.equal(host.carrying?.id, box.id);
  assert.equal(guest.carrying, null);
  assert.equal((hall.items ?? []).some((i) => i.id === box.id), false);
});

test('компьютер — один пользователь: занят у второго игрока, освобождается после закрытия', () => {
  const { game, host, guest } = twoPlayers();
  const { col, row } = tileBelow(game, SCENE_ID.OFFICE, 'computer-desk');
  host.player.placeAtTile(SCENE_ID.OFFICE, col, row);
  guest.player.placeAtTile(SCENE_ID.OFFICE, col, row);
  game.update(DT, new Map([['local', idle], ['p2', idle]]));
  game.update(DT, new Map([['local', press], ['p2', press]]));
  assert.equal(host.computerOpen, true);
  assert.equal(guest.computerOpen, false);
  game.update(DT, new Map([['local', idle], ['p2', idle]]));
  assert.equal(guest.interaction.selected?.unavailableReason, 'Компьютер занят');

  game.asSession('local', () => game.closeComputer());
  game.update(DT, new Map([['p2', idle]]));
  game.update(DT, new Map([['p2', { ...press }]]));
  assert.equal(guest.computerOpen, true);
});

test('за одну кассу встаёт только один игрок', () => {
  const { game, host, guest } = twoPlayers();
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  game.asSession('local', () => {
    game.cashier = { checkoutId: checkout.id };
  });
  assert.equal(game.playerAtCheckout(checkout.id), true);
  assert.equal(guest.cashier, null);
  assert.equal(host.cashier.checkoutId, checkout.id);
});

test('гость ушёл: коробка остаётся на полу под ним, швабра сразу в кабинете; Host удалить нельзя', () => {
  const { game, guest } = twoPlayers();
  guest.player.placeAtTile(SCENE_ID.HALL, 10, 8);
  guest.carrying = createBox(game.objectIds);
  const boxId = guest.carrying.id;
  assert.equal(game.removeSession('p2'), true);
  assert.equal(game.sessions.has('p2'), false);
  assert.ok(game.hall.items.some((i) => i.id === boxId));

  const g2 = game.addSession({ id: 'p3' });
  const office = game.scenes.get(SCENE_ID.OFFICE);
  const mop = office.items.find((i) => i.kind === 'mop');
  office.items = office.items.filter((i) => i !== mop);
  g2.carrying = mop;
  game.removeSession('p3');
  assert.ok(office.items.some((i) => i.kind === 'mop'));
  assert.equal(game.removeSession('local'), false);
});

test('конец дня: все игроки — в точке начала дня', () => {
  const { game, guest } = twoPlayers();
  guest.player.placeAtTile(SCENE_ID.WAREHOUSE, 3, 3);
  game.startWorkDay();
  game.day.minutes = 22 * 60;
  assert.equal(game.endWorkDay().ok, true);
  for (let i = 0; i < 200; i += 1) game.update(DT, new Map());
  assert.equal(game.day.day, 2);
  assert.equal(guest.player.sceneId, DAY_START_POINT.sceneId);
});

test('сохранение с гостем: сохраняется игрок Host, коробка гостя — на полу', () => {
  const { game, guest } = twoPlayers();
  guest.carrying = createBox(game.objectIds);
  const id = guest.carrying.id;
  const data = JSON.parse(JSON.stringify(serializeGame(game)));
  assert.equal(data.player.sceneId, SCENE_ID.OFFICE);
  const restored = restoreGame(data);
  assert.equal(restored.sessionList.length, 1);
  assert.ok(restored.scenes.get(guest.player.sceneId).items.some((i) => i.id === id));
});

test('сетевое состояние: копия клиента видит игроков, деньги, товар на полках и покупателей', () => {
  const { game, guest } = twoPlayers();
  game.startWorkDay();
  game.customers.spawn(game, game.hall);
  guest.carrying = createBox(game.objectIds);
  game.applyMoney('sales', 1234);
  const state = JSON.parse(JSON.stringify(encodeNetState(game)));

  const mirror = new Game();
  applyNetState(mirror, state, { ownId: 'p2' });
  assert.deepEqual([...mirror.sessions.keys()], ['local', 'p2']);
  assert.equal(mirror.focusSession.id, 'p2');
  assert.equal(mirror.carrying.id, guest.carrying.id, 'game.carrying — свой игрок');
  assert.equal(mirror.balanceCents, game.balanceCents);
  assert.equal(mirror.day.isOpen, true);
  assert.equal(mirror.customers.customers.length, game.customers.customers.length);
  assert.equal(mirror.market.retailPrice('bread'), game.market.retailPrice('bread'));
  assert.deepEqual(mirror.hall.objects.map((o) => o.id), game.hall.objects.map((o) => o.id));
});

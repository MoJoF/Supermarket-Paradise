// Этап 16б: сеть — поправки предсказания при неровной доставке ввода, переподключение в рабочий день,
// во время строительства и с коробкой в руках (NetClient с настоящим сервером), посредник плохой связи.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../../server/index.mjs';
import { Room } from '../../server/room.mjs';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { serializeGame } from '../../client/src/game/save/save-format.js';
import { NetClient } from '../../client/src/net/net-client.js';
import { startProxy } from '../../tools/perf/net-proxy.mjs';

test('ввод опоздал: шаг продолжением засчитывается за него — сервер не уходит вперёд предсказания', () => {
  const room = new Room({ code: 'TEST16', save: serializeGame(new Game()), host: { nickname: 'H', tokenHash: 'h'.repeat(64), send: () => {} } });
  const id = room.hostId;
  const player = room.game.sessions.get(id).player;
  player.placeAtTile('hall', 3, 7);
  const right = { move: { x: 1, y: 0 } };
  // Эталон: те же вводы подряд, по одному на шаг.
  const reference = new Game();
  reference.player.placeAtTile('hall', 3, 7);
  // Доставка неровная: сколько вводов пришло перед каждым шагом.
  const arrivals = [1, 0, 2, 1, 0, 0, 3, 1, 1, 0, 2, 1];
  let seq = 0;
  for (const count of arrivals) {
    for (let i = 0; i < count; i += 1) {
      seq += 1;
      room.pushInput(id, seq, right);
      reference.update(1 / 20, moveIntent(right.move));
    }
    room.step();
  }
  assert.equal(room.game.sessions.get(id).inputSeq, seq, 'все вводы подтверждены');
  assert.ok(Math.abs(player.x - reference.player.x) < 1e-6, `сервер ${player.x}, клиент ${reference.player.x}`);
});

// ---------- переподключение (3а) ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail('условие не выполнилось');
}
function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

/**
 * Сервер, Host и гость — настоящие NetClient. Гость — через посредника: proxy.dropAll() обрывает только его сеть
 * (обрыв Host закрывает гостям компьютер и строительство — docs/03 §15, это другой случай).
 */
async function roomViaProxy(t, { reconnectSeconds = 3, delayMs = 0 } = {}) {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, reconnectSeconds });
  const proxy = await startProxy({ target: `ws://127.0.0.1:${server.port}`, delayMs });
  const timing = { delay: () => 0.05, ping: 0.1 };
  const host = new NetClient({ game: new Game(), storage: memoryStorage(), url: `ws://127.0.0.1:${server.port}`, WebSocketImpl: WebSocket, timing });
  host.events.onRequest = (r) => host.answer(r.requestId, true);
  const shop = new Game();
  shop.ledger.balanceCents = 10_000_00;
  const opened = await host.openRoom('Хозяин', serializeGame(shop));
  assert.ok(opened.ok);
  const guest = new NetClient({ game: new Game(), storage: memoryStorage(), url: proxy.url, WebSocketImpl: WebSocket, timing });
  assert.ok((await guest.join('Гость', opened.code)).ok);
  const room = server.rooms.get(opened.code);
  // Шаги клиентов (как игровой цикл): ввод уходит серверу.
  const loop = setInterval(() => {
    for (const c of [host, guest]) if (c.active) c.step(0.05, moveIntent({ x: 0, y: 0 }));
  }, 50);
  t.after(() => {
    clearInterval(loop);
    host.disconnect();
    guest.disconnect();
  });
  t.after(async () => {
    await proxy.close();
    await server.close();
  });
  return { server, proxy, room, host, guest, guestId: guest.playerId };
}

test('обрыв сети в рабочий день: игрок тот же, мир шёл, состояние у клиента совпадает с сервером', async (t) => {
  const { room, proxy, guest, guestId } = await roomViaProxy(t);
  room.game.startWorkDay();
  for (let i = 0; i < 5; i += 1) room.game.customers.spawn(room.game, room.game.hall);
  await until(() => guest.game.customers.customers.length >= 5);
  const minutesBefore = room.game.day.minutes;
  proxy.dropAll();
  await until(() => guest.link === 'reconnecting', 2000);
  await until(() => room.members.get(guestId)?.offline === true);
  await until(() => guest.link === 'online' && guest.active, 5000);
  assert.equal(guest.playerId, guestId);
  assert.ok(room.game.day.minutes > minutesBefore, 'время дня шло');
  room.game.ledger.balanceCents += 777;
  await until(() => guest.game.balanceCents === room.game.balanceCents && guest.game.day.day === room.game.day.day);
  await until(() => guest.game.customers.customers.length === room.game.customers.customers.length);
});

test('обрыв во время строительства: режим и перенос объекта остаются; вернулся — ставит; не вернулся — объект на месте', async (t) => {
  const { room, proxy, guest, guestId } = await roomViaProxy(t, { reconnectSeconds: 1.5 });
  const { BuildMode, buildInteract } = await import('../../client/src/game/building/build-mode.js');
  const session = room.game.sessions.get(guestId);
  const shelf = room.game.hall.objects.find((o) => o.type === 'shelf-small');
  const from = { col: shelf.col, row: shelf.row };
  // Гость в строительстве держит стеллаж (команды строительства — через сервер, как у игрока).
  room.game.asSession(guestId, () => {
    session.build = new BuildMode('hall', room.game.hall);
    session.build.cursor = { ...from };
    assert.ok(buildInteract(room.game, session.build).ok);
  });
  assert.equal(session.build.held.id, shelf.id);
  await until(() => guest.game.sessions.get(guestId)?.build?.held?.id === shelf.id);
  proxy.dropAll();
  await until(() => room.members.get(guestId)?.offline === true);
  assert.equal(session.build?.held?.id, shelf.id, 'пока сервер ждёт — режим за игроком');
  await until(() => guest.link === 'online' && guest.active, 5000);
  await until(() => guest.game.sessions.get(guestId)?.build?.held?.id === shelf.id);
  // Вернулся — ставит на свободное место.
  room.game.asSession(guestId, () => {
    session.build.cursor = { col: from.col, row: from.row + 2 };
    assert.ok(buildInteract(room.game, session.build).ok);
  });
  assert.equal(shelf.row, from.row + 2);
  // Снова держит и пропадает насовсем: стеллаж остаётся на месте, им можно пользоваться.
  room.game.asSession(guestId, () => {
    session.build.cursor = { col: shelf.col, row: shelf.row };
    assert.ok(buildInteract(room.game, session.build).ok);
  });
  guest.disconnect(); // пропал без «Выйти»: сервер ждёт, потом убирает игрока
  await until(() => !room.members.has(guestId), 5000);
  assert.equal(room.game.sessions.has(guestId), false);
  assert.deepEqual({ col: shelf.col, row: shelf.row }, { col: from.col, row: from.row + 2 });
  assert.ok(room.game.hall.objects.includes(shelf));
});

test('обрыв с коробкой в руках: пока ждём — коробка в руках; вернулся — в руках; не вернулся — на полу', async (t) => {
  const { room, proxy, guest, guestId } = await roomViaProxy(t, { reconnectSeconds: 1.5 });
  const { createBox } = await import('../../client/src/game/items/floor-items.js');
  const session = room.game.sessions.get(guestId);
  const box = createBox(room.game.objectIds, { productId: 'bread', count: 32, unitCostCents: 100 });
  session.carrying = box;
  await until(() => guest.game.sessions.get(guestId)?.carrying?.id === box.id);
  proxy.dropAll();
  await until(() => room.members.get(guestId)?.offline === true);
  assert.equal(session.carrying?.id, box.id);
  await until(() => guest.link === 'online' && guest.active, 5000);
  assert.equal(room.game.sessions.get(guestId).carrying?.id, box.id);
  await until(() => guest.game.sessions.get(guestId)?.carrying?.id === box.id);
  // Пропал насовсем: коробка на полу там, где стоял, с тем же товаром.
  guest.disconnect();
  await until(() => !room.members.has(guestId), 5000);
  const dropped = room.game.scenes.get(session.player.sceneId).items.find((it) => it.id === box.id);
  assert.ok(dropped);
  assert.equal(dropped.count, 32);
});

test('вход: join.pending и join.accepted пришли одной порцией — гость входит, а не ждёт Host бесконечно', async (t) => {
  const { WebSocketServer } = await import('ws');
  const { encodeNetState } = await import('../../client/src/game/save/net-state.js');
  const game = new Game();
  game.addSession({ id: 'p2', nickname: 'Гость' });
  const fake = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  fake.on('connection', (ws) =>
    ws.on('message', (data) => {
      const m = JSON.parse(data.toString());
      if (m.type === 'hello') ws.send(JSON.stringify({ type: 'welcome', token: 't'.repeat(32), nickname: m.nickname }));
      if (m.type === 'room.join') {
        // Оба ответа подряд: в Node они приходят клиенту в одном обработчике.
        ws.send(JSON.stringify({ type: 'join.pending', code: 'ABCDEF' }));
        ws.send(JSON.stringify({ type: 'join.accepted', code: 'ABCDEF', playerId: 'p2', state: encodeNetState(game), settings: null, chat: [], paused: null }));
      }
    }),
  );
  await new Promise((r) => fake.on('listening', r));
  const guest = new NetClient({ game: new Game(), storage: memoryStorage(), url: `ws://127.0.0.1:${fake.address().port}`, WebSocketImpl: WebSocket });
  t.after(async () => {
    guest.disconnect();
    await new Promise((r) => fake.close(r));
  });
  const joined = await Promise.race([guest.join('Гость', 'ABCDEF'), sleep(3000).then(() => 'завис')]);
  assert.deepEqual(joined, { ok: true, code: 'ABCDEF' });
  assert.equal(guest.playerId, 'p2');
});

test('посредник: задержка и «потери» (повтор TCP) сохраняют порядок сообщений', async (t) => {
  const echo = new (await import('ws')).WebSocketServer({ port: 0, host: '127.0.0.1' });
  echo.on('connection', (ws) => ws.on('message', (d) => ws.send(d.toString())));
  await new Promise((r) => echo.on('listening', r));
  let flip = 0;
  const proxy = await startProxy({ target: `ws://127.0.0.1:${echo.address().port}`, delayMs: 40, jitterMs: 30, lossRate: 0.3, rtoMs: 60, rng: () => ((flip = (flip * 7 + 3) % 10) / 10) });
  t.after(async () => {
    await proxy.close();
    await new Promise((r) => echo.close(r));
  });
  const ws = new WebSocket(proxy.url);
  await new Promise((r) => ws.once('open', r));
  const got = [];
  ws.on('message', (d) => got.push(Number(d.toString())));
  const t0 = Date.now();
  for (let i = 0; i < 30; i += 1) ws.send(String(i));
  await until(() => got.length === 30, 5000);
  assert.deepEqual(got, [...Array(30).keys()]);
  assert.ok(Date.now() - t0 >= 40, 'задержка есть');
  assert.ok(proxy.stats.lost > 0);
  ws.close();
});

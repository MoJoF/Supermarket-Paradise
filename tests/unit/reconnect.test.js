// Этап 14б: обрыв связи, 30 с ожидания (в тестах — доли секунды), возвращение, Host без связи,
// повтор команды после возвращения, NetClient с настоящим сервером.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../../server/index.mjs';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { serializeGame } from '../../client/src/game/save/save-format.js';
import { NetClient } from '../../client/src/net/net-client.js';
import { PROTOCOL_VERSION } from '../../client/src/net/protocol.js';
import { patch } from '../../client/src/net/delta.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail('условие не выполнилось');
}

/** Клиент-тест: ждёт сообщения нужного типа; состояние собирает из полного и изменений. */
async function connect(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  const waiters = [];
  const client = {
    ws,
    state: null,
    send: (m) => ws.send(JSON.stringify(m)),
    next(type, ms = 3000) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`нет сообщения ${type}`)), ms);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
  };
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.type === 'state') {
      if (m.full) client.state = m.full;
      else if (client.state) client.state = patch(client.state, m.delta);
      return;
    }
    const i = waiters.findIndex((w) => w.type === m.type);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else inbox.push(m);
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return client;
}

async function hello(client, nickname, token) {
  client.send({ type: 'hello', v: PROTOCOL_VERSION, nickname, token });
  return (await client.next('welcome')).token;
}

/** Сервер с короткими сроками, комната Host и вошедший гость. */
async function roomWithGuest(t, { reconnectSeconds = 0.6 } = {}) {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, reconnectSeconds });
  t.after(() => server.close());
  const host = await connect(server.port);
  const guest = await connect(server.port);
  const hostToken = await hello(host, 'Хозяин');
  const guestToken = await hello(guest, 'Гость');
  host.send({ type: 'room.open', save: serializeGame(new Game()) });
  const { code } = await host.next('room.opened');
  guest.send({ type: 'room.join', code });
  const request = await host.next('join.request');
  host.send({ type: 'join.answer', requestId: request.requestId, accept: true });
  const accepted = await guest.next('join.accepted');
  await host.next('player.joined');
  return { server, room: server.rooms.get(code), code, host, guest, hostToken, guestToken, guestId: accepted.playerId };
}

test('игра: игрок без связи — швабра в кабинет, оплата на его кассе отменена, касса свободна, персонаж стоит', () => {
  const game = new Game();
  const guest = game.addSession({ id: 'p2', nickname: 'Гость' });
  const office = game.scenes.get('office');
  const mop = office.items.find((i) => i.kind === 'mop');
  office.items = office.items.filter((i) => i !== mop);
  guest.carrying = mop;
  const checkout = game.hall.objects.find((o) => o.type === 'checkout');
  guest.cashier = { checkoutId: checkout.id };
  const customer = { scanned: 2 };
  game.customers.serviceAt = (id) => (id === checkout.id ? customer : null);
  guest.computerOpen = true;

  assert.equal(game.setSessionOffline('p2', true), true);
  assert.equal(guest.offline, true);
  assert.equal(guest.carrying, null);
  assert.ok(office.items.some((i) => i.kind === 'mop'), 'швабра вернулась сразу');
  assert.equal(guest.cashier, null);
  assert.equal(customer.scanned, 0, 'отсканированное вернулось на ленту');
  assert.equal(game.playerAtCheckout(checkout.id), false);
  assert.equal(guest.computerOpen, true, 'компьютер остаётся за ним до конца ожидания');
  guest.computerOpen = false; // иначе персонаж стоит у компьютера и без обрыва

  const x = guest.player.x;
  game.update(0.5, new Map([['p2', moveIntent({ x: 1, y: 0 })]]));
  assert.equal(guest.player.x, x, 'ввод игрока без связи не двигает');
  game.setSessionOffline('p2', false);
  game.update(0.5, new Map([['p2', moveIntent({ x: 1, y: 0 })]]));
  assert.ok(guest.player.x > x);
});

test('обрыв гостя: «нет связи» у всех, возвращение по токену — тот же игрок, чужой токен не входит', async (t) => {
  const { server, room, code, host, guest, guestToken, guestId } = await roomWithGuest(t, { reconnectSeconds: 5 });
  guest.ws.terminate();
  const offline = await host.next('player.offline');
  assert.deepEqual([offline.playerId, offline.nickname, offline.host, offline.seconds], [guestId, 'Гость', false, 5]);
  assert.equal(room.game.sessions.get(guestId).offline, true);
  await until(() => host.state?.sessions.find((s) => s.id === guestId)?.offline === true);

  // Чужой (или новый) токен не возвращает в комнату.
  const stranger = await connect(server.port);
  await hello(stranger, 'Чужой');
  stranger.send({ type: 'room.resume', code, playerId: guestId });
  assert.equal((await stranger.next('resume.rejected')).reason, 'Вас нет в этой комнате');
  stranger.ws.close();

  const back = await connect(server.port);
  assert.equal(await hello(back, 'Гость', guestToken), guestToken);
  back.send({ type: 'room.resume', code, playerId: guestId });
  const resumed = await back.next('room.resumed');
  assert.equal(resumed.playerId, guestId);
  assert.equal(resumed.role, 'guest');
  assert.equal(resumed.hostAwaySeconds, null);
  assert.equal((await host.next('player.online')).nickname, 'Гость');
  assert.equal(room.game.sessions.get(guestId).offline, false);
  // После возвращения — полное состояние, затем изменения.
  await until(() => back.state?.sessions.length === 2);
  host.ws.close();
  back.ws.close();
});

test('гость не вернулся за отведённое время: уходит, коробка на полу', async (t) => {
  const { room, host, guest, guestId } = await roomWithGuest(t, { reconnectSeconds: 0.3 });
  const box = { kind: 'box', id: 'box-test', productId: 'bread', units: [] };
  room.game.sessions.get(guestId).carrying = box;
  guest.ws.terminate();
  await host.next('player.offline');
  const left = await host.next('player.left');
  assert.equal(left.reason, 'timeout');
  assert.equal(room.game.sessions.has(guestId), false);
  assert.ok(room.game.hall.items.some((i) => i.id === 'box-test'), 'коробка осталась на полу');
  host.ws.close();
});

test('Host без связи: у гостя компьютер закрыт сразу, отсчёт; Host не вернулся — комната закрыта', async (t) => {
  const { server, room, code, host, guest, guestId } = await roomWithGuest(t, { reconnectSeconds: 0.5 });
  room.game.sessions.get(guestId).computerOpen = true;
  host.ws.terminate();
  const offline = await guest.next('player.offline');
  assert.equal(offline.host, true);
  assert.equal(room.game.sessions.get(guestId).computerOpen, false);
  assert.equal((await guest.next('room.closed', 3000)).reason, 'Host не вернулся');
  await until(() => !server.rooms.has(code));
  guest.ws.close();
});

test('Host вернулся вовремя: игра продолжается, ждущие запросы на вход приходят снова', async (t) => {
  const { server, room, code, host, guest, hostToken } = await roomWithGuest(t, { reconnectSeconds: 5 });
  host.ws.terminate();
  await guest.next('player.offline');
  const late = await connect(server.port);
  await hello(late, 'Опоздавший');
  late.send({ type: 'room.join', code });
  await late.next('join.pending');

  const back = await connect(server.port);
  await hello(back, 'Хозяин', hostToken);
  back.send({ type: 'room.resume', code, playerId: room.hostId });
  const resumed = await back.next('room.resumed');
  assert.equal(resumed.role, 'host');
  assert.equal((await back.next('join.request')).nickname, 'Опоздавший');
  assert.equal((await guest.next('player.online')).host, true);
  assert.equal(room.closed, false);
  back.ws.close();
  guest.ws.close();
  late.ws.close();
});

test('повтор команды после возвращения не выполняет её второй раз; «Закрыть комнату» — сразу', async (t) => {
  const { server, room, code, host, guest, guestToken, guestId } = await roomWithGuest(t, { reconnectSeconds: 5 });
  guest.send({ type: 'command', commandId: 'c-1', action: 'menu.open', payload: {} });
  const first = await guest.next('command.result');
  assert.equal(first.result.ok, true);
  guest.ws.terminate();
  await host.next('player.offline');
  const back = await connect(server.port);
  await hello(back, 'Гость', guestToken);
  back.send({ type: 'room.resume', code, playerId: guestId });
  await back.next('room.resumed');
  back.send({ type: 'command', commandId: 'c-1', action: 'menu.open', payload: {} });
  const again = await back.next('command.result');
  assert.equal(again.result.repeated, true);

  host.send({ type: 'room.leave' });
  assert.equal((await back.next('room.closed')).reason, 'Host закрыл комнату');
  assert.equal(room.closed, true);
  host.ws.close();
  back.ws.close();
});

test('сервер: другая версия протокола — отказ; тишина — обрыв', async (t) => {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, silenceSeconds: 0.3 });
  t.after(() => server.close());
  const old = await connect(server.port);
  old.send({ type: 'hello', v: PROTOCOL_VERSION - 1, nickname: 'Старый' });
  assert.equal((await old.next('error')).code, 'VERSION');
  const quiet = await connect(server.port);
  const closed = new Promise((resolve) => quiet.ws.once('close', resolve));
  await closed;
});

/** Хранилище в памяти вместо localStorage. */
function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

test('NetClient: обрыв → переподключение к тому же игроку, ping, изменения состояния; «Выйти» Host — вернуться можно', async (t) => {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, reconnectSeconds: 3 });
  t.after(() => server.close());
  const url = `ws://127.0.0.1:${server.port}`;
  const timing = { delay: () => 0.05, ping: 0.05 };
  const hostGame = new Game();
  const host = new NetClient({ game: hostGame, storage: memoryStorage(), url, WebSocketImpl: WebSocket, timing });
  const requests = [];
  host.events.onRequest = (r) => requests.push(r);
  const opened = await host.openRoom('Хозяин', serializeGame(new Game()));
  assert.equal(opened.ok, true);

  const guestStorage = memoryStorage();
  const guest = new NetClient({ game: new Game(), storage: guestStorage, url, WebSocketImpl: WebSocket, timing });
  const joining = guest.join('Гость', opened.code);
  await until(() => requests.length === 1);
  host.answer(requests[0].requestId, true);
  assert.equal((await joining).ok, true);
  const guestId = guest.playerId;

  // Ping меряется, изменения применяются: деньги на сервере видны у гостя.
  await until(() => guest.ping !== null && guest.stateSeq !== null);
  const room = server.rooms.get(opened.code);
  room.game.balanceCents += 12345;
  await until(() => guest.game.balanceCents === room.game.balanceCents);
  await until(() => host.game.sessionList.find((s) => s.id === guestId)?.ping !== null);

  // Обрыв: клиент переподключается сам, игрок тот же.
  guest.ws.close();
  await until(() => guest.link === 'reconnecting', 1000);
  await until(() => guest.link === 'online' && guest.active, 3000);
  assert.equal(guest.playerId, guestId);
  room.game.balanceCents += 1;
  await until(() => guest.game.balanceCents === room.game.balanceCents);

  // «Выйти» у Host: комната ждёт, в главном меню можно вернуться.
  const hostStorageInfo = () => host.resumeInfo();
  host.suspend();
  assert.equal(hostStorageInfo()?.code, opened.code);
  await until(() => guest.hostAwaySeconds !== null);
  const back = await host.resume('Хозяин');
  assert.equal(back.ok, true);
  assert.equal(host.role, 'host');
  await until(() => guest.hostAwaySeconds === null);

  // Гость выходит сам — сразу и без «вернуться».
  guest.leave();
  assert.equal(guest.resumeInfo(), null);
  await until(() => room.members.size === 1);
  host.leave();
});

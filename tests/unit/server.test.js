// Этап 14а: настоящий сервер на свободном порту и два ws-клиента — вход, подтверждение Host, команда, состояние.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../../server/index.mjs';
import { Game } from '../../client/src/game/game.js';
import { serializeGame } from '../../client/src/game/save/save-format.js';
import { cleanIntent, cleanNickname } from '../../server/protocol.mjs';
import { PROTOCOL_VERSION } from '../../client/src/net/protocol.js';

/** Клиент-тест: ждёт сообщения нужного типа. */
async function connect(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    const i = waiters.findIndex((w) => w.type === m.type);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else inbox.push(m);
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return {
    ws,
    send: (m) => ws.send(JSON.stringify(m)),
    next(type, ms = 3000) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`нет сообщения ${type}`)), ms);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
    drop: (type) => {
      for (let i = inbox.length - 1; i >= 0; i -= 1) if (inbox[i].type === type) inbox.splice(i, 1);
    },
  };
}

async function hello(client, nickname) {
  client.send({ type: 'hello', v: PROTOCOL_VERSION, nickname });
  return client.next('welcome');
}

test('Host открывает комнату, гость входит после подтверждения, оба видят друг друга и общие деньги', async (t) => {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {} });
  t.after(() => server.close());
  const host = await connect(server.port);
  const guest = await connect(server.port);
  const welcome = await hello(host, 'Хозяин');
  assert.ok(welcome.token.length >= 20);
  await hello(guest, 'Гость');

  const shop = new Game();
  shop.balanceCents = 777700;
  host.send({ type: 'room.open', save: serializeGame(shop) });
  const opened = await host.next('room.opened');
  assert.match(opened.code, /^[A-Z2-9]{6}$/);
  assert.equal(opened.state.ledger.balanceCents, 777700);

  guest.send({ type: 'room.join', code: opened.code.toLowerCase() });
  await guest.next('join.pending');
  const request = await host.next('join.request');
  assert.equal(request.nickname, 'Гость');

  // Гость не может сам себя впустить: только Host.
  guest.send({ type: 'join.answer', requestId: request.requestId, accept: true });
  assert.equal((await guest.next('error')).code, 'NOT_HOST');

  host.send({ type: 'join.answer', requestId: request.requestId, accept: true });
  const accepted = await guest.next('join.accepted');
  assert.equal(accepted.playerId, 'p2');
  assert.deepEqual(accepted.state.sessions.map((s) => s.nickname), ['Хозяин', 'Гость']);
  assert.equal((await host.next('player.joined')).nickname, 'Гость');

  // Команда без открытого компьютера — отказ; деньги общие и не меняются.
  guest.send({ type: 'command', commandId: 'x1', action: 'staff.hire', payload: { role: 'cashier' } });
  const refused = await guest.next('command.result');
  assert.equal(refused.result.code, 'NOT_ALLOWED');

  // Ввод гостя двигает его персонажа на сервере; состояние приходит обоим.
  const room = server.rooms.get(opened.code);
  const startX = room.game.sessions.get('p2').player.x;
  for (let seq = 1; seq <= 6; seq += 1) guest.send({ type: 'input', seq, intent: { move: { x: 1, y: 0 } } });
  await new Promise((r) => setTimeout(r, 500));
  // Изменения применяются к полному состоянию; полное — по запросу state.full.
  guest.send({ type: 'state.full' });
  guest.drop('state');
  let full;
  do full = await guest.next('state'); while (!full.full);
  const state = full.full;
  const me = state.sessions.find((s) => s.id === 'p2');
  assert.ok(me.player.x > startX, 'гость сдвинулся вправо');
  assert.equal(me.inputSeq, 6);
  assert.equal(state.ledger.balanceCents, 777700);

  // Host уходит — комната закрывается, гость получает сообщение.
  host.send({ type: 'room.leave' });
  assert.equal((await guest.next('room.closed')).reason, 'Host закрыл комнату');
  assert.equal(server.rooms.size, 0);
  host.ws.close();
  guest.ws.close();
});

test('отказ Host, несуществующий код, сообщения без hello и неверный магазин', async (t) => {
  const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {} });
  t.after(() => server.close());
  const host = await connect(server.port);
  const guest = await connect(server.port);

  host.send({ type: 'room.open', save: {} });
  assert.equal((await host.next('error')).code, 'NO_HELLO');
  await hello(host, 'H');
  host.send({ type: 'room.open', save: { version: 1 } });
  assert.equal((await host.next('error')).code, 'BAD_SAVE');
  host.send({ type: 'room.open', save: serializeGame(new Game()) });
  const { code } = await host.next('room.opened');

  await hello(guest, 'G');
  guest.send({ type: 'room.join', code: 'ZZZZZZ' });
  assert.equal((await guest.next('join.rejected')).reason, 'Комната не найдена');
  guest.send({ type: 'room.join', code });
  const request = await host.next('join.request');
  host.send({ type: 'join.answer', requestId: request.requestId, accept: false });
  assert.equal((await guest.next('join.rejected')).reason, 'Host отклонил запрос');
  assert.equal(server.rooms.get(code).playerCount, 1);
  host.ws.close();
  guest.ws.close();
});

test('протокол: никнейм и намерение проверяются, лишние поля отбрасываются', () => {
  assert.equal(cleanNickname('  Аня '), 'Аня');
  assert.equal(cleanNickname(''), null);
  assert.equal(cleanNickname('a'.repeat(17)), null);
  assert.equal(cleanNickname('bad\nname'), null);
  assert.equal(cleanIntent({}), null);
  const intent = cleanIntent({ move: { x: 5, y: -0.5 }, interactPressed: 'yes', money: 1e9, nav: { x: 3, y: 0 } });
  assert.deepEqual(intent.move, { x: 1, y: -0.5 });
  assert.equal(intent.interactPressed, false);
  assert.equal(intent.money, undefined);
  assert.deepEqual(intent.nav, { x: 1, y: 0 });
});

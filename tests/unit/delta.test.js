// Этап 14б: изменения состояния (net/delta.js) и правила соединения (net/protocol.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff, patch } from '../../client/src/net/delta.js';
import { pingBars, reconnectDelay } from '../../client/src/net/protocol.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { encodeNetState } from '../../client/src/game/save/net-state.js';

const json = (value) => JSON.parse(JSON.stringify(value));

test('изменения: туда и обратно на простых данных', () => {
  const before = { a: 1, b: { c: [1, 2, 3], d: 'x' }, gone: true, list: [1, 2] };
  const after = { a: 1, b: { c: [1, 5, 3], d: 'y' }, added: { z: null }, list: [1, 2, 3] };
  const d = diff(before, after);
  assert.deepEqual(patch(json(before), json(d)), after);
  assert.deepEqual(d.$x, ['gone']);
  assert.deepEqual(d.$o.list, { $v: [1, 2, 3] }, 'массив другой длины заменяется целиком');
  assert.deepEqual(d.$o.b.$o.c, { $a: [[1, { $v: 5 }]] }, 'массив той же длины — по элементам');
  assert.equal(diff(json(after), json(after)), undefined, 'нет изменений — undefined');
  assert.equal(patch(5, { $v: null }), null);
});

test('изменения: подмена прототипа и неверные узлы отбрасываются', () => {
  const target = { a: 1 };
  patch(target, JSON.parse('{"$o":{"__proto__":{"$v":{"polluted":true}}}}'));
  assert.equal({}.polluted, undefined);
  assert.equal(target.polluted, undefined);
  assert.throws(() => patch(1, { $o: { a: { $v: 1 } } }));
  assert.throws(() => patch({}, { $a: [] }));
  assert.throws(() => patch({}, {}));
});

test('изменения настоящего состояния комнаты: клиент собирает то же, что у сервера, и они меньше полного', () => {
  const game = new Game();
  game.addSession({ id: 'p2', nickname: 'Гость' });
  game.startWorkDay();
  const step = () => game.update(1 / 20, new Map([['local', moveIntent({ x: 1, y: 0 })], ['p2', moveIntent({ x: 0, y: 1 })]]));
  for (let i = 0; i < 20 * 60; i += 1) step();
  let server = json(encodeNetState(game));
  const client = json(server);
  let fullBytes = 0;
  let deltaBytes = 0;
  let base = client;
  for (let i = 0; i < 100; i += 1) {
    step();
    step();
    const next = json(encodeNetState(game));
    const d = diff(server, next);
    if (d) base = patch(base, json(d));
    server = next;
    fullBytes += JSON.stringify(next).length;
    deltaBytes += JSON.stringify(d ?? {}).length;
  }
  assert.deepEqual(base, server);
  assert.ok(deltaBytes < fullBytes / 3, `изменения ${deltaBytes} Б против полного ${fullBytes} Б`);
});

test('ping: 5 делений по границам 150 / 300 / 600 / 1000 мс, без ответа — 0; паузы переподключения', () => {
  assert.equal(pingBars(null), 0);
  assert.equal(pingBars(0), 5);
  assert.equal(pingBars(149), 5);
  assert.equal(pingBars(150), 4);
  assert.equal(pingBars(299), 4);
  assert.equal(pingBars(599), 3);
  assert.equal(pingBars(999), 2);
  assert.equal(pingBars(1000), 1);
  assert.equal(pingBars(5000), 1);
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(reconnectDelay), [1, 2, 4, 8, 8, 8]);
});

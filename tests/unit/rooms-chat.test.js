// Этап 14в: название и настройки комнаты, пароль, список и поиск, исключение, чат.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { listRooms, startServer } from '../../server/index.mjs';
import { Room, cleanSettings } from '../../server/room.mjs';
import { Game } from '../../client/src/game/game.js';
import { restoreGame, serializeGame } from '../../client/src/game/save/save-format.js';
import { encodeNetState, applyNetState } from '../../client/src/game/save/net-state.js';
import { NetClient } from '../../client/src/net/net-client.js';
import { PROTOCOL_VERSION, cleanText } from '../../client/src/net/protocol.js';
import { wrapBubble } from '../../client/src/rendering/scene-renderer.js';
import { chatOpacity } from '../../client/src/ui/chat.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail('условие не выполнилось');
}

/** Клиент-тест: ждёт сообщения нужного типа (состояния пропускает). */
async function connect(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  const waiters = [];
  const client = {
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
    /** Сообщения этого типа, пришедшие и не разобранные. */
    taken(type) {
      return inbox.filter((m) => m.type === type);
    },
  };
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.type === 'state') return;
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

async function server(t) {
  const s = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, reconnectSeconds: 0.6 });
  t.after(() => s.close());
  return s;
}

/** Host открывает комнату с настройками. */
async function openRoom(s, nickname = 'Хозяин', settings = {}) {
  const host = await connect(s.port);
  await hello(host, nickname);
  host.send({ type: 'room.open', save: serializeGame(new Game()), settings });
  const opened = await host.next('room.opened');
  return { host, code: opened.code, opened, room: s.rooms.get(opened.code) };
}

/** Гость просится и Host принимает. */
async function joinGuest(s, host, code, nickname = 'Гость', { password, token } = {}) {
  const guest = await connect(s.port);
  const guestToken = await hello(guest, nickname, token);
  guest.send({ type: 'room.join', code, password });
  const request = await host.next('join.request');
  host.send({ type: 'join.answer', requestId: request.requestId, accept: true });
  const accepted = await guest.next('join.accepted');
  return { guest, guestToken, accepted, guestId: accepted.playerId };
}

test('текст: управляющие символы, разделители строк и знаки направления запрещены; длина — в символах', () => {
  assert.equal(cleanText('  Привет  ', { max: 10 }), 'Привет');
  assert.equal(cleanText('a\nb', { max: 10 }), null);
  assert.equal(cleanText('a‮b', { max: 10 }), null, 'переворот текста');
  assert.equal(cleanText('a b', { max: 10 }), null);
  assert.equal(cleanText('😀'.repeat(3), { max: 3 }), '😀😀😀', 'эмодзи — один символ');
  assert.equal(cleanText('', { max: 3 }), null);
  assert.equal(cleanText(5, { max: 3 }), null);
  assert.equal(cleanText(' пароль ', { min: 4, max: 20, trim: false }), ' пароль ');
});

test('настройки комнаты: проверка полей; облачко и угасание чата', () => {
  assert.deepEqual(cleanSettings({ name: '  ', visibility: 'public', password: '', accepting: false }).settings, { name: null, visibility: 'public', password: null, accepting: false });
  assert.equal(cleanSettings({ name: 'x'.repeat(25) }).ok, false);
  assert.equal(cleanSettings({ password: 'abc' }).ok, false, 'пароль короче 4');
  assert.equal(cleanSettings({ password: 'x'.repeat(21) }).ok, false);
  assert.equal(cleanSettings({ visibility: 'all' }).ok, false);
  assert.equal(cleanSettings({ accepting: 'да' }).ok, false);
  assert.deepEqual(cleanSettings(null).settings, {});

  assert.deepEqual(wrapBubble('Привет всем'), ['Привет всем']);
  assert.deepEqual(wrapBubble('один два три', 8), ['один два', 'три']);
  assert.deepEqual(wrapBubble('ааааааааааа', 5), ['ааааа', 'ааааа', 'а']);
  const long = wrapBubble('слово '.repeat(30), 10, 3);
  assert.equal(long.length, 3);
  assert.ok(long[2].endsWith('…'));

  assert.equal(chatOpacity(0), 1);
  assert.equal(chatOpacity(8.9), 1);
  assert.ok(chatOpacity(9.5) > 0 && chatOpacity(9.5) < 1);
  assert.equal(chatOpacity(10), 0);
});

test('название магазина сохраняется и уходит в состоянии сети; старое сохранение без него загружается', () => {
  const game = new Game();
  game.shopName = 'Ромашка';
  const data = serializeGame(game);
  assert.equal(restoreGame(data).shopName, 'Ромашка');
  delete data.shopName;
  assert.equal(restoreGame(data).shopName, null);
  const copy = new Game();
  applyNetState(copy, JSON.parse(JSON.stringify(encodeNetState(game))), { ownId: 'local' });
  assert.equal(copy.shopName, 'Ромашка');
});

test('список: только публичные и принимающие; поиск, свободные места, сортировка; можно до hello', async (t) => {
  const s = await server(t);
  const a = await openRoom(s, 'Анна', { name: 'Ромашка', visibility: 'public' });
  const b = await openRoom(s, 'Борис', { visibility: 'public', password: 'секрет' });
  await openRoom(s, 'Вера'); // приватная по умолчанию (S14в-2)
  b.room.game.day.day = 7;

  const viewer = await connect(s.port);
  viewer.send({ type: 'rooms.list' });
  let list = (await viewer.next('rooms.list')).rooms;
  assert.deepEqual(list.map((r) => r.name).sort(), ['Магазин Борис', 'Ромашка']);
  const boris = list.find((r) => r.host === 'Борис');
  assert.equal(boris.locked, true);
  assert.equal(boris.players, 1);
  assert.equal(boris.max, 8);

  // Чаще раза в секунду — отказ без списка.
  viewer.send({ type: 'rooms.list' });
  assert.equal((await viewer.next('rooms.list')).rooms, null);

  // Поиск по Host без учёта регистра, по названию; сортировка по дню.
  assert.deepEqual(listRooms(s.rooms.values(), { query: 'анн' }).map((r) => r.host), ['Анна']);
  assert.deepEqual(listRooms(s.rooms.values(), { query: 'РОМАШ' }).map((r) => r.host), ['Анна']);
  assert.deepEqual(listRooms(s.rooms.values(), { sort: 'day' }).map((r) => r.host), ['Борис', 'Анна']);

  // Гость в комнате Анны: по игрокам она выше; заполненная скрывается фильтром «Есть свободные места».
  await joinGuest(s, a.host, a.code);
  assert.deepEqual(listRooms(s.rooms.values(), { sort: 'players' }).map((r) => r.host), ['Анна', 'Борис']);
  const fake = (host, players) => ({ listing: () => ({ code: host, name: host, host, players, max: 8, day: 1, locked: false }) });
  assert.deepEqual(listRooms([fake('Полная', 8), fake('Свободная', 7)], { freeOnly: true }).map((r) => r.host), ['Свободная']);
  assert.equal(listRooms([fake('Полная', 8)], {}).length, 1, 'без фильтра заполненная видна');

  // «Не принимать новых» — комната исчезает из списка (docs/03 §3); приватная — тоже.
  a.host.send({ type: 'room.settings', settings: { accepting: false } });
  await a.host.next('room.settings');
  b.host.send({ type: 'room.settings', settings: { visibility: 'private' } });
  await b.host.next('room.settings');
  assert.deepEqual(listRooms(s.rooms.values(), {}), []);
});

test('пароль: без него и неверный — отказ; 5 ошибок — минута ожидания; верный — запрос Host', async (t) => {
  const s = await server(t);
  const { host, code } = await openRoom(s, 'Хозяин', { password: 'ключ1' });
  const guest = await connect(s.port);
  await hello(guest, 'Гость');
  guest.send({ type: 'room.join', code });
  assert.equal((await guest.next('join.rejected')).reason, 'Нужен пароль');
  guest.send({ type: 'room.join', code, password: 'ключ2' });
  assert.equal((await guest.next('join.rejected')).reason, 'Неверный пароль');
  guest.send({ type: 'room.join', code, password: 'ключ1' });
  assert.equal((await guest.next('join.pending')).code, code);
  assert.equal((await host.next('join.request')).nickname, 'Гость');

  // Лимит попыток — на Room со своими часами.
  let now = 0;
  const room = new Room({ code: 'TEST01', save: serializeGame(new Game()), host: { nickname: 'H', tokenHash: 't', send: () => {} }, settings: { password: 'ключ1' }, now: () => now });
  const ask = (password, address = '1.1.1.1') => room.requestJoin({ nickname: 'G', tokenHash: 'g', send: () => {}, onAccept: () => {}, password, address });
  for (let i = 0; i < 4; i += 1) assert.equal(ask('нет').code, 'PASSWORD');
  assert.equal(ask('нет').code, 'PASSWORD_LOCKED');
  assert.equal(ask('ключ1').code, 'PASSWORD_LOCKED', 'и верный пароль ждёт минуту');
  assert.equal(ask('ключ1', '2.2.2.2').ok, true, 'другой адрес не заблокирован');
  now += 60_000;
  assert.equal(ask('нет').code, 'PASSWORD', 'после минуты — снова попытки');
  assert.equal(ask('ключ1').ok, true);
});

test('настройки меняет только Host; пароль никому не уходит; «Не принимать» — отказ новым', async (t) => {
  const s = await server(t);
  const { host, code, opened } = await openRoom(s, 'Хозяин', { name: 'Ромашка' });
  assert.deepEqual(opened.settings, { name: 'Ромашка', customName: 'Ромашка', visibility: 'private', hasPassword: false, accepting: true });
  const { guest } = await joinGuest(s, host, code);

  guest.send({ type: 'room.settings', settings: { visibility: 'public' } });
  assert.equal((await guest.next('error')).code, 'NOT_HOST');

  host.send({ type: 'room.settings', settings: { password: 'тайна', name: '' } });
  const seen = await guest.next('room.settings');
  assert.equal(seen.settings.hasPassword, true);
  assert.equal(seen.settings.name, 'Магазин Хозяин', 'пустое название — по умолчанию');
  assert.ok(!JSON.stringify(seen).includes('тайна'), 'пароль не уходит игрокам');

  host.send({ type: 'room.settings', settings: { name: 'x'.repeat(30) } });
  assert.match((await host.next('settings.rejected')).reason, /Название/);

  host.send({ type: 'room.settings', settings: { accepting: false } });
  await host.next('room.settings');
  const late = await connect(s.port);
  await hello(late, 'Поздний');
  late.send({ type: 'room.join', code, password: 'тайна' });
  assert.equal((await late.next('join.rejected')).reason, 'Комната закрыта для новых игроков');
});

test('исключение: окно с причиной, системное сообщение, повторный вход запрещён; и игрок без связи', async (t) => {
  const s = await server(t);
  const { host, code, room } = await openRoom(s);
  const { guest, guestToken, guestId } = await joinGuest(s, host, code);

  host.send({ type: 'room.kick', playerId: room.hostId });
  assert.equal((await host.next('kick.rejected')).reason, 'Себя исключить нельзя');
  host.send({ type: 'room.kick', playerId: guestId, reason: 'x'.repeat(101) });
  assert.match((await host.next('kick.rejected')).reason, /Причина/);
  guest.send({ type: 'room.kick', playerId: room.hostId });
  assert.equal((await guest.next('error')).code, 'NOT_HOST');

  host.send({ type: 'room.kick', playerId: guestId, reason: 'Неактивность' });
  assert.equal((await guest.next('room.kicked')).reason, 'Неактивность');
  assert.equal((await host.next('player.left')).reason, 'kicked');
  await until(() => room.chat.some((m) => m.kind === 'system' && m.text === 'Гость исключён из комнаты'));
  assert.equal(room.game.sessions.has(guestId), false);

  // Снова проситься нельзя — ни по старому соединению, ни по новому с тем же токеном.
  guest.send({ type: 'room.join', code });
  assert.equal((await guest.next('join.rejected')).reason, 'Вас исключили из этой комнаты');
  const again = await connect(s.port);
  await hello(again, 'Гость', guestToken);
  again.send({ type: 'room.join', code });
  assert.equal((await again.next('join.rejected')).reason, 'Вас исключили из этой комнаты');

  // Игрока без связи тоже можно исключить (docs/11, docs/14).
  const second = await joinGuest(s, host, code, 'Второй');
  second.guest.ws.terminate();
  await until(() => room.game.sessions.get(second.guestId)?.offline === true);
  host.send({ type: 'room.kick', playerId: second.guestId });
  await until(() => !room.game.sessions.has(second.guestId));
});

test('чат: всем, проверки длины и пустоты, раз в секунду, системные — только сервер, история при входе', async (t) => {
  const s = await server(t);
  const { host, code, room } = await openRoom(s);
  const { guest, accepted } = await joinGuest(s, host, code);
  assert.deepEqual(accepted.chat, [], 'история до входа гостя пуста');
  const joinedMessage = await host.next('chat');
  assert.equal(joinedMessage.message.kind, 'system');
  assert.equal(joinedMessage.message.text, 'Гость вошёл в комнату');
  assert.equal((await guest.next('chat')).message.text, 'Гость вошёл в комнату', 'и сам вошедший видит');

  guest.send({ type: 'chat.send', text: '  Привет!  ' });
  const [toHost, toGuest] = await Promise.all([host.next('chat'), guest.next('chat')]);
  assert.equal(toHost.message.text, 'Привет!');
  assert.equal(toHost.message.nickname, 'Гость');
  assert.equal(toHost.message.kind, 'player');
  assert.deepEqual(toGuest.message, toHost.message);

  guest.send({ type: 'chat.send', text: 'Ещё' });
  assert.equal((await guest.next('chat.rejected')).reason, 'Не чаще одного сообщения в секунду');
  host.send({ type: 'chat.send', text: '   ' });
  assert.equal((await host.next('chat.rejected')).reason, 'Пустое сообщение');
  await sleep(1050);
  host.send({ type: 'chat.send', text: 'я'.repeat(301) });
  assert.match((await host.next('chat.rejected')).reason, /300/);
  host.send({ type: 'chat.send', text: 'a\u0007b' });
  assert.match((await host.next('chat.rejected')).reason, /обычный текст/);
  host.send({ type: 'chat.send', text: 'я'.repeat(300) });
  assert.equal((await guest.next('chat')).message.text.length, 300);

  // Системное сообщение клиентом не подделать: такого сообщения клиента нет.
  guest.send({ type: 'chat', message: { kind: 'system', text: 'Host закрыл комнату' } });
  assert.equal((await guest.next('error')).code, 'UNKNOWN');

  // Новый игрок получает историю; сообщения ушедшего остаются (docs/09 §12).
  guest.send({ type: 'room.leave' });
  await until(() => room.chat.some((m) => m.text === 'Гость вышел из комнаты'));
  const late = await joinGuest(s, host, code, 'Третий');
  const texts = late.accepted.chat.map((m) => m.text);
  assert.ok(texts.includes('Привет!'));
  assert.ok(texts.includes('Гость вышел из комнаты'));
});

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

test('NetClient: комната с настройками, вход с паролем из списка, чат и облачко, исключение', async (t) => {
  const s = await server(t);
  const url = `ws://127.0.0.1:${s.port}`;
  const host = new NetClient({ game: new Game(), storage: memoryStorage(), url, WebSocketImpl: WebSocket });
  t.after(() => host.disconnect());
  const requests = [];
  host.events.onRequest = (r) => requests.push(r);
  const opened = await host.openRoom('Хозяин', serializeGame(new Game()), { name: 'Ромашка', visibility: 'public', password: 'ключ1' });
  assert.equal(opened.ok, true);
  assert.equal(host.settings.name, 'Ромашка');

  const guest = new NetClient({ game: new Game(), storage: memoryStorage(), url, WebSocketImpl: WebSocket });
  t.after(() => guest.disconnect());
  const list = await guest.listRooms({ query: 'ромаш' });
  assert.equal(list.ok, true);
  assert.deepEqual(list.rooms.map((r) => [r.code, r.locked]), [[opened.code, true]]);
  guest.closeList();

  assert.equal((await guest.join('Гость', opened.code, 'не тот')).reason, 'Неверный пароль');
  const joining = guest.join('Гость', opened.code, 'ключ1');
  await until(() => requests.length === 1);
  host.answer(requests[0].requestId, true);
  assert.equal((await joining).ok, true);
  assert.equal(guest.settings.hasPassword, true);

  // Чат: проверка на клиенте, сообщение у обоих, облачко над отправителем 3 с.
  assert.equal(guest.sendChat('').ok, false);
  assert.equal(guest.sendChat('Привет').ok, true);
  assert.equal(guest.sendChat('Ещё').reason, 'Не чаще одного сообщения в секунду');
  await until(() => host.chat.some((m) => m.text === 'Привет'));
  assert.equal(host.bubbleFor(guest.playerId), 'Привет');
  assert.equal(host.chat.some((m) => m.kind === 'system' && m.text === 'Гость вошёл в комнату'), true);

  // Host меняет название — гость видит.
  assert.equal((await host.setSettings({ name: 'Лютик' })).ok, true);
  await until(() => guest.settings?.name === 'Лютик');

  // Исключение: у гостя — onKicked с причиной, комната забыта, история чата очищена.
  let kicked = null;
  guest.events.onKicked = (reason) => {
    kicked = reason;
  };
  host.kick(guest.playerId, 'Нарушение правил');
  await until(() => kicked !== null);
  assert.equal(kicked, 'Нарушение правил');
  assert.equal(guest.active, false);
  assert.equal(guest.resumeInfo(), null);
  assert.deepEqual(guest.chat, []);
  await until(() => host.chat.some((m) => m.text === 'Гость исключён из комнаты'));
});

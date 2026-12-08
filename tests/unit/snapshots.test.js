// Этап 14г: серверные снимки, восстановление закрытой комнаты, технический перезапуск, перегрузка, критическая ошибка.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../../server/index.mjs';
import { Room, cleanRestore } from '../../server/room.mjs';
import { ShopStore, hashToken } from '../../server/shop-store.mjs';
import { Game } from '../../client/src/game/game.js';
import { serializeGame } from '../../client/src/game/save/save-format.js';
import { makeRecord } from '../../client/src/game/save/save-store.js';
import { NetClient } from '../../client/src/net/net-client.js';
import { OVERLOAD_PAUSE_SECONDS, OVERLOAD_WINDOW_SECONDS, PROTOCOL_VERSION } from '../../client/src/net/protocol.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY_MS = 24 * 3600 * 1000;

async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail('условие не выполнилось');
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-snapshots-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function gameOnDay(day) {
  const game = new Game();
  game.day.day = day;
  return game;
}

/** Клиент-тест: ждёт сообщения нужного типа (состояния пропускает); помнит код закрытия. */
async function connect(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  const waiters = [];
  const client = {
    ws,
    closeCode: null,
    send: (m) => ws.send(JSON.stringify(m)),
    next(type, ms = 3000) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`нет сообщения ${type}`)), ms);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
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
  ws.on('close', (code) => {
    client.closeCode = code;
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

async function server(t, dataDir, options = {}) {
  const s = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, reconnectSeconds: 0.6, dataDir, ...options });
  t.after(() => s.close());
  return s;
}

/** Host (с токеном или новый) открывает комнату. */
async function openRoom(s, { token, save = serializeGame(new Game()), saveAgeMs, settings = {}, nickname = 'Хозяин' } = {}) {
  const host = await connect(s.port);
  const hostToken = await hello(host, nickname, token);
  host.send({ type: 'room.open', save, saveAgeMs, settings });
  const opened = await host.next('room.opened');
  return { host, hostToken, opened, code: opened.code, room: s.rooms.get(opened.code) };
}

async function joinGuest(s, host, code, nickname = 'Гость', { token, password } = {}) {
  const guest = await connect(s.port);
  const guestToken = await hello(guest, nickname, token);
  guest.send({ type: 'room.join', code, password });
  const request = await host.next('join.request');
  host.send({ type: 'join.answer', requestId: request.requestId, accept: true });
  const accepted = await guest.next('join.accepted');
  return { guest, guestToken, guestId: accepted.playerId };
}

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

test('хранилище: 3 последних снимка, повреждённый пропускается, обрыв записи не портит прежний, очистка через 7 дней', async (t) => {
  const dir = tempDir(t);
  const store = new ShopStore(dir);
  const hash = hashToken('токен-host');
  assert.equal(hash.length, 64);
  assert.equal(store.readSnapshot(hash) ?? null, null, 'снимков ещё нет');
  for (const day of [1, 2, 3, 4]) await store.save(hash, { record: makeRecord(gameOnDay(day), 1000 * day), meta: { code: 'ABCDEF', open: true } });
  const shop = join(dir, 'shops', hash);
  assert.deepEqual(readdirSync(shop).filter((f) => f.startsWith('snapshot-')).sort(), ['snapshot-1.json', 'snapshot-2.json', 'snapshot-3.json']);
  let snap = store.readSnapshot(hash);
  assert.equal(snap.data.day.day, 4);
  assert.equal(snap.savedAt, 4000);

  // Новейший повреждён (обрезан) — берётся предыдущий целый.
  const newest = join(shop, 'snapshot-1.json');
  writeFileSync(newest, readFileSync(newest, 'utf8').slice(0, 200));
  snap = store.readSnapshot(hash);
  assert.equal(snap.index, 2);
  assert.equal(snap.data.day.day, 3);
  // Обрыв посреди записи: остался только временный файл — снимки на месте.
  writeFileSync(join(shop, 'snapshot.tmp'), '{"обрыв');
  assert.equal(store.readSnapshot(hash).data.day.day, 3);
  // Испорченные данные с верной контрольной суммой не проходят проверку restoreGame.
  const bad = serializeGame(gameOnDay(5));
  bad.expansions = 99;
  for (const i of [1, 2, 3]) writeFileSync(join(shop, `snapshot-${i}.json`), JSON.stringify({ data: bad, checksum: 'x' }));
  assert.equal(store.readSnapshot(hash), null);

  // Очистка: закрытый 8 дней назад — удалён; закрытый вчера и открытый — остаются.
  const now = 100 * DAY_MS;
  const old = hashToken('старый');
  const fresh = hashToken('свежий');
  await store.save(old, { meta: { open: false, closedAt: now - 8 * DAY_MS } });
  await store.save(fresh, { meta: { open: false, closedAt: now - DAY_MS } });
  await store.save(hash, { meta: { open: true, closedAt: null } });
  assert.equal(store.cleanup(now), 1);
  assert.equal(existsSync(join(dir, 'shops', old)), false);
  assert.equal(existsSync(join(dir, 'shops', fresh)), true);
  assert.deepEqual(store.openShops().map((s) => s.hash), [hash]);
});

test('восстановление при открытии: новее — снимок или локальное; прежний код, видимость и пароль; чужой Host — нет', async (t) => {
  const dir = tempDir(t);
  const s = await server(t, dir);
  const first = await openRoom(s, { settings: { visibility: 'public', password: 'ключ1' } });
  first.room.game.day.day = 5; // на сервере магазин ушёл вперёд
  first.host.send({ type: 'room.leave' });
  await until(() => s.rooms.size === 0);
  await s.store.flush();
  const hash = hashToken(first.hostToken);
  assert.equal(s.store.readMeta(hash).open, false);
  assert.equal(s.store.readSnapshot(hash).data.day.day, 5);

  // Локальное сохранение старее снимка (записано час назад) — серверный снимок, день 5.
  const a = await openRoom(s, { token: first.hostToken, save: serializeGame(gameOnDay(2)), saveAgeMs: 3600_000, settings: { visibility: 'public' } });
  assert.deepEqual(a.opened.restored, { source: 'server', day: 5 });
  assert.equal(a.code, first.code, 'прежний код');
  assert.equal(a.opened.settings.hasPassword, true, 'пароль не задан в форме — прежний остался');
  assert.equal(a.room.game.day.day, 5);
  assert.match(a.opened.chat.at(-1).text, /Магазин восстановлен: серверный снимок, день 5/);
  a.host.send({ type: 'room.leave' });
  await until(() => s.rooms.size === 0);
  await s.store.flush();

  // Локальное новее (только что записано) — оно; пароль убран в форме.
  const b = await openRoom(s, { token: first.hostToken, save: serializeGame(gameOnDay(9)), saveAgeMs: 0, settings: { password: null } });
  assert.deepEqual(b.opened.restored, { source: 'local', day: 9 });
  assert.equal(b.opened.settings.hasPassword, false);
  b.host.send({ type: 'room.leave' });
  await until(() => s.rooms.size === 0);
  await s.store.flush();

  // Снимки повреждены — целое локальное, даже если оно старее (docs/11 §11).
  for (const f of readdirSync(join(dir, 'shops', hash))) if (f.startsWith('snapshot-')) writeFileSync(join(dir, 'shops', hash, f), 'испорчен');
  const c = await openRoom(s, { token: first.hostToken, save: serializeGame(gameOnDay(3)), saveAgeMs: 99 * DAY_MS });
  assert.equal(c.opened.restored.source, 'local');
  assert.equal(c.room.game.day.day, 3);

  // Другой игрок (другой токен) чужой магазин не получает.
  const other = await openRoom(s, { save: serializeGame(gameOnDay(1)), saveAgeMs: 99 * DAY_MS });
  assert.equal(other.opened.restored, null);
  assert.notEqual(other.code, first.code);

  // Токен неверного вида не принимается — выдаётся новый.
  const odd = await connect(s.port);
  assert.notEqual(await hello(odd, 'X', 'короткий'), 'короткий');
});

test('прежние игроки: входят без Host и пароля, место держится и освобождается; новые — через Host', async (t) => {
  const dir = tempDir(t);
  const s = await server(t, dir, { restoreSeconds: 0.8 });
  const first = await openRoom(s, { settings: { password: 'ключ1' } });
  const g1 = await joinGuest(s, first.host, first.code, 'Аня', { password: 'ключ1' });
  const g2 = await joinGuest(s, first.host, first.code, 'Боря', { password: 'ключ1' });
  first.host.send({ type: 'room.leave' });
  await g1.guest.next('room.closed');
  await until(() => s.rooms.size === 0);
  await s.store.flush();

  const again = await openRoom(s, { token: first.hostToken, saveAgeMs: 0 });
  assert.equal(again.code, first.code);
  assert.equal(again.room.playerCount, 3, 'места Ани и Бори держатся');
  assert.deepEqual(again.room.game.sessionList.map((x) => x.id), [again.opened.playerId], 'персонажей у мест ещё нет');

  // Аня возвращается по коду: без запроса Host и без пароля, с прежним ID.
  const back = await connect(s.port);
  await hello(back, 'Аня', g1.guestToken);
  back.send({ type: 'room.join', code: again.code });
  const accepted = await back.next('join.accepted');
  assert.equal(accepted.playerId, g1.guestId);
  assert.equal(again.host.taken('join.request').length, 0);
  assert.ok(again.room.game.sessions.has(g1.guestId), 'персонаж появился');
  await until(() => again.host.taken('chat').some((m) => m.message.text === 'Аня вернулся в комнату'));

  // Новый игрок — как обычно, через Host и с паролем.
  const stranger = await connect(s.port);
  await hello(stranger, 'Новый');
  stranger.send({ type: 'room.join', code: again.code, password: 'ключ1' });
  await stranger.next('join.pending');

  // Боря не вернулся — место освобождается.
  await until(() => again.room.playerCount === 2, 3000);
  assert.ok(again.room.chat.some((m) => m.text === 'Боря не вернулся'));
  assert.equal(again.room.hasMember(g2.guestId), false);
});

test('прежнее место можно исключить, пока игрок не вернулся; cleanRestore отбрасывает испорченное', async () => {
  const restore = cleanRestore({
    hostId: 'p1',
    nextSession: 2,
    guests: [
      { playerId: 'p2', nickname: 'А', tokenHash: 'a'.repeat(64), order: 0 },
      { playerId: 'p1', nickname: 'дубль Host', tokenHash: 'b'.repeat(64) },
      { playerId: 'zz', nickname: 'плохой ID', tokenHash: 'c'.repeat(64) },
      { playerId: 'p3', nickname: 'без хеша' },
    ],
    chat: [{ id: 4, kind: 'system', text: 'было' }, { id: 'x', kind: 'player', text: 'плохое' }],
    passwordHash: 'не хеш',
  });
  assert.deepEqual(restore.guests.map((g) => g.playerId), ['p2']);
  assert.equal(restore.nextSession, 3, 'новые ID не совпадут с прежними');
  assert.equal(restore.nextChat, 5);
  assert.equal(restore.passwordHash, null);
  assert.equal(cleanRestore({ hostId: 'Host' }), null);

  const sent = [];
  const room = new Room({ code: 'TEST01', save: serializeGame(new Game()), host: { nickname: 'H', tokenHash: 'h'.repeat(64), send: (m) => sent.push(m) }, restore });
  assert.equal(room.hostId, 'p1');
  assert.equal(room.kick('p2', 'Неактивность').ok, true);
  assert.equal(room.playerCount, 1);
  const ask = room.requestJoin({ nickname: 'А', tokenHash: 'a'.repeat(64), send: () => {}, onAccept: () => {} });
  assert.equal(ask.code, 'BANNED');
});

test('перезапуск: снимки и server.restart, код 1012; после запуска комната на паузе ждёт Host, гость и Host возвращаются', async (t) => {
  const dir = tempDir(t);
  const a = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, dataDir: dir });
  const { host, hostToken, code, opened, room } = await openRoom(a, { settings: { visibility: 'public', name: 'Ромашка' } });
  const { guest, guestToken, guestId } = await joinGuest(a, host, code);
  room.game.day.day = 7;
  room.game.day.minutes = 600;
  await a.shutdown();
  assert.ok(host.taken('server.restart').length + guest.taken('server.restart').length === 2);
  await until(() => host.closeCode === 1012 && guest.closeCode === 1012);

  const b = await server(t, dir, { restoreSeconds: 5 });
  const restored = b.rooms.get(code);
  assert.ok(restored, 'комната поднята с прежним кодом');
  assert.equal(restored.game.day.day, 7);
  assert.equal(restored.paused.reason, 'host');
  assert.equal(restored.name, 'Ромашка');
  assert.equal(restored.listing().players, 2);
  await sleep(300);
  assert.equal(restored.game.day.minutes, 600, 'время стоит, пока нет Host');

  // Гость вернулся первым — комната всё ещё на паузе.
  const g = await connect(b.port);
  await hello(g, 'Гость', guestToken);
  g.send({ type: 'room.resume', code, playerId: guestId });
  const resumed = await g.next('room.resumed');
  assert.equal(resumed.paused, 'host');
  assert.ok(restored.game.sessions.has(guestId));

  // Host вернулся — пауза снята.
  const h = await connect(b.port);
  await hello(h, 'Хозяин', hostToken);
  h.send({ type: 'room.resume', code, playerId: opened.playerId });
  assert.equal((await h.next('room.resumed')).paused, null);
  await g.next('room.unpaused');
  assert.equal(restored.paused, null);
});

test('перезапуск: Host не вернулся — комната закрывается, снимок остаётся для восстановления', async (t) => {
  const dir = tempDir(t);
  const a = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, dataDir: dir });
  const { hostToken, code, room } = await openRoom(a);
  room.game.day.day = 4;
  await a.shutdown();
  const b = await server(t, dir, { restoreSeconds: 0.3 });
  assert.ok(b.rooms.has(code));
  await until(() => !b.rooms.has(code));
  await b.store.flush();
  const hash = hashToken(hostToken);
  assert.equal(b.store.readMeta(hash).open, false);
  assert.equal(b.store.readSnapshot(hash).data.day.day, 4);
  // И восстановить её можно, открыв заново.
  const again = await openRoom(b, { token: hostToken, saveAgeMs: 3600_000 });
  assert.deepEqual(again.opened.restored, { source: 'server', day: 4 });
  assert.equal(again.code, code);
});

test('перегрузка: шаг дольше 50 мс в среднем за 10 с — пауза 10 с, время стоит, потом комната продолжает', () => {
  let now = 0;
  const sent = [];
  const room = new Room({ code: 'TEST01', save: serializeGame(new Game()), host: { nickname: 'H', tokenHash: 'h'.repeat(64), send: (m) => sent.push(typeof m === 'string' ? JSON.parse(m) : m) }, now: () => now });
  room.game.startWorkDay();
  const ticks = OVERLOAD_WINDOW_SECONDS * 20;
  for (let i = 0; i < ticks - 1; i += 1) assert.equal(room.noteStepTime(80), false, 'окно ещё не набрано');
  // Короткие всплески среднее не поднимают выше порога — а здесь ровно 80 мс все 10 с.
  assert.equal(room.noteStepTime(80), true);
  assert.equal(room.paused.reason, 'overload');
  assert.ok(sent.some((m) => m.type === 'room.paused' && m.reason === 'overload'));
  assert.ok(room.chat.some((m) => m.text === 'Сервер перегружен, комната на паузе'));
  const minutes = room.game.day.minutes;
  for (let i = 0; i < 40; i += 1) room.step();
  assert.equal(room.game.day.minutes, minutes, 'время стоит');
  now += OVERLOAD_PAUSE_SECONDS * 1000;
  room.step();
  assert.equal(room.paused, null);
  assert.ok(sent.some((m) => m.type === 'room.unpaused'));
  for (let i = 0; i < 400; i += 1) room.step();
  assert.ok(room.game.day.minutes > minutes, 'время снова идёт');
  // Нормальные шаги паузы не вызывают.
  for (let i = 0; i < ticks; i += 1) assert.equal(room.noteStepTime(5), false);
});

test('критическая ошибка: диагностика, комната закрыта с broken, снимок не перезаписан; другие комнаты работают', async (t) => {
  const dir = tempDir(t);
  const s = await server(t, dir);
  const one = await openRoom(s);
  const two = await openRoom(s);
  await s.snapshotAll();
  const hash = hashToken(one.hostToken);
  const before = s.store.readSnapshot(hash).savedAt;

  one.room.step = () => {
    throw new Error('бум');
  };
  const closed = await one.host.next('room.closed');
  assert.equal(closed.reason, 'Ошибка сервера');
  assert.equal(closed.broken, true);
  assert.equal(s.rooms.has(one.code), false);
  assert.equal(s.rooms.has(two.code), true, 'другая комната работает');
  await s.store.flush();
  assert.equal(s.store.readSnapshot(hash).savedAt, before, 'сломанное состояние в снимки не попало');
  assert.equal(s.store.readMeta(hash).open, false);
  const diagnostics = readdirSync(join(dir, 'diagnostics'));
  assert.equal(diagnostics.length, 1);
  assert.match(readFileSync(join(dir, 'diagnostics', diagnostics[0]), 'utf8'), /бум/);

  // Проверка перед снимком не прошла (число расширений не сходится) — тоже критическая ошибка.
  two.room.game.expansions = 99;
  await s.snapshotAll();
  assert.equal((await two.host.next('room.closed')).broken, true);
  assert.equal(readdirSync(join(dir, 'diagnostics')).length, 2);
});

test('NetClient: перезапуск сервера — окно ожидания, возвращение в ту же комнату; прежние настройки комнаты помнятся', async (t) => {
  const dir = tempDir(t);
  const a = await startServer({ port: 0, host: '127.0.0.1', log: () => {}, dataDir: dir });
  const url = `ws://127.0.0.1:${a.port}`;
  const timing = { restartRetry: 0.1, restartWait: 10 };
  const storage = memoryStorage();
  const host = new NetClient({ game: new Game(), storage, url, WebSocketImpl: WebSocket, timing });
  t.after(() => host.disconnect());
  const requests = [];
  host.events.onRequest = (r) => requests.push(r);
  const opened = await host.openRoom('Хозяин', serializeGame(new Game()), { visibility: 'public', password: 'ключ1' }, 0);
  assert.equal(opened.ok, true);
  assert.equal(opened.restored, null, 'первая комната — восстанавливать нечего');
  assert.deepEqual(host.lastRoomSettings(), { visibility: 'public', hasPassword: true });

  const guest = new NetClient({ game: new Game(), storage: memoryStorage(), url, WebSocketImpl: WebSocket, timing });
  t.after(() => guest.disconnect());
  const joining = guest.join('Гость', opened.code, 'ключ1');
  await until(() => requests.length === 1);
  host.answer(requests[0].requestId, true);
  assert.equal((await joining).ok, true);

  await a.shutdown();
  await until(() => host.restarting && guest.restarting && host.link === 'reconnecting');
  assert.ok(host.restartSecondsLeft > 0);
  await sleep(300); // сервера нет — попытки идут

  const b = await startServer({ port: a.port, host: '127.0.0.1', log: () => {}, dataDir: dir });
  t.after(() => b.close());
  await until(() => host.link === 'online' && guest.link === 'online' && host.active && guest.active, 5000);
  assert.equal(host.code, opened.code);
  assert.equal(host.restarting, false);
  await until(() => host.paused === null && guest.paused === null);
  assert.equal(b.rooms.get(opened.code).playerCount, 2);
});

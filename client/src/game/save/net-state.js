// Состояние мира для сети (этап 14а, docs/03 §9). В отличие от сохранения (save-format.js) здесь всё,
// что видит игрок: покупатели и воры, сотрудники с задачами, все игроки, уведомления, всплывающие надписи.
//
//   encodeNetState(game) — сервер: обычные данные для JSON (Map и Set упакованы);
//   applyNetState(game, state, { ownId }) — клиент: переносит данные в свою копию Game, которая только рисуется.
//
// Сервер шлёт изменения этих данных (net/delta.js), полное состояние — периодически и по запросу (этап 14б).

import { EQUIPMENT_TYPES, objectTiles } from '../world/equipment-catalog.js';
import { growScene } from '../building/expansion.js';
import { BuildMode } from '../building/build-mode.js';

/** Версия формата сетевого состояния: клиент и сервер разных версий не играют вместе. */
export const NET_STATE_VERSION = 1;

/** Системы Game, которые переносятся целиком (свои поля экземпляра). */
const SYSTEMS = ['ledger', 'market', 'discounts', 'progression', 'stats', 'achievements', 'rep', 'day', 'staff', 'customers'];
/** Простые поля Game. */
const FIELDS = ['daySummary', 'defeat', 'shopName', 'alarmSeconds', 'balanceChanges', 'popups', 'expansions', 'expansionsBy'];
/**
 * Поля, которые не передаются: функции и настройки сервера; prevX / prevY фигурок — клиент сам задаёт,
 * откуда рисовать плавный ход (net-client.js), а в изменениях они удваивали объём координат (этап 16б).
 */
const SKIP = new Set(['rng', 'thiefChance', 'dirtChance', 'prevX', 'prevY']);

/**
 * Дробные числа в сети — до сотых (этап 16б): координаты вроде 460.4799999999998 занимали в изменениях
 * больше половины байтов. Сотая пикселя и сотая игровой минуты на экране не видны. Свой персонаж
 * (encodeSession) передаётся точно — по нему поправляется предсказание движения.
 */
const roundNet = (v) => (Number.isInteger(v) || !Number.isFinite(v) ? v : Math.round(v * 100) / 100);

/** Map, Set и экземпляры классов → обычные данные JSON. Функции и undefined пропускаются. */
export function pack(value) {
  if (typeof value === 'number') return roundNet(value);
  if (value === null || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
  if (value instanceof Map) return { $m: [...value].map(([k, v]) => [k, pack(v)]) };
  if (value instanceof Set) return { $s: [...value].map(pack) };
  if (Array.isArray(value)) return value.map(pack);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SKIP.has(k)) continue;
    const packed = pack(v);
    if (packed !== undefined) out[k] = packed;
  }
  return out;
}

export function unpack(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(unpack);
  if (value.$m) return new Map(value.$m.map(([k, v]) => [k, unpack(v)]));
  if (value.$s) return new Set(value.$s.map(unpack));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = unpack(v);
  return out;
}

function encodeSession(s) {
  const p = s.player;
  return {
    id: s.id,
    nickname: s.nickname,
    order: s.order,
    player: { sceneId: p.sceneId, x: p.x, y: p.y, direction: p.direction, isMoving: p.isMoving, walkDistance: p.walkDistance },
    carrying: pack(s.carrying),
    transfer: s.transfer ? { shelfId: s.transfer.shelfId, slot: s.transfer.slot } : null,
    cashier: pack(s.cashier),
    computerOpen: s.computerOpen,
    build: pack(s.build),
    menuOpen: s.menuOpen,
    interaction: pack(s.interaction),
    /** Последний обработанный ввод этого игрока — для поправки предсказания движения. */
    inputSeq: s.inputSeq ?? 0,
    /** Шаги, сделанные сервером продолжением без ввода (этап 16б): клиент не повторяет столько своих шагов. */
    inputOwed: s.inputOwed ?? 0,
    /** Связь потеряна, сервер ждёт (этап 14б). */
    offline: s.offline === true,
    /** Ping игрока, мс (сообщает его клиент); null — неизвестен. */
    ping: s.ping ?? null,
  };
}

/** @returns {object} данные для JSON */
export function encodeNetState(game) {
  const state = { v: NET_STATE_VERSION, objectIdsNext: game.objectIds.next, scenes: {}, sessions: game.sessionList.map(encodeSession) };
  for (const [id, scene] of game.scenes) {
    state.scenes[id] = pack({ objects: scene.objects, items: scene.items ?? [], itemOrder: scene.itemOrder ?? 0, dirt: scene.dirt ?? [] });
  }
  for (const name of SYSTEMS) state[name] = pack(game[name]);
  for (const name of FIELDS) state[name] = pack(game[name]);
  // Уведомления клиент не заменяет, а добавляет новые к своим (net-client.js).
  state.notifications = pack(game.notifications);
  return state;
}

/** Оборудование сцены: занятые клетки карты пересчитываются (по ним клиент предсказывает движение). */
function syncObjects(scene, objects) {
  for (const o of scene.objects) {
    if (!EQUIPMENT_TYPES[o.type]?.passable) for (const t of objectTiles(o)) scene.map.unblock(t.col, t.row);
  }
  for (const o of objects) {
    if (!EQUIPMENT_TYPES[o.type]?.passable) for (const t of objectTiles(o)) if (scene.map.inBounds(t.col, t.row)) scene.map.block(t.col, t.row);
  }
  scene.objects = objects;
}

function applySession(game, data, own) {
  let session = game.sessions.get(data.id) ?? game.addSession({ id: data.id, nickname: data.nickname, order: data.order });
  session.nickname = data.nickname;
  // Своё движение клиент предсказывает сам; позицию поправляет net-client по inputSeq.
  // Копии: клиент меняет присланные данные на месте, применяя изменения (net/delta.js).
  if (!own) Object.assign(session.player, data.player);
  session.serverPlayer = { ...data.player };
  session.inputSeq = data.inputSeq;
  session.inputOwed = data.inputOwed ?? 0;
  session.offline = data.offline === true;
  session.ping = data.ping ?? null;
  session.carrying = unpack(data.carrying);
  session.transfer = data.transfer ? { ...data.transfer } : null;
  session.cashier = unpack(data.cashier);
  session.computerOpen = data.computerOpen;
  session.build = data.build ? Object.assign(Object.create(BuildMode.prototype), unpack(data.build)) : null;
  // Меню паузы своего игрока — забота этого клиента (иначе запоздавшее состояние закрывало бы его).
  if (!own) session.menuOpen = data.menuOpen;
  Object.assign(session.interaction, unpack(data.interaction));
  return session;
}

/**
 * Перенести сетевое состояние в копию Game клиента.
 * @param {import('../game.js').Game} game
 * @param {object} state  encodeNetState
 * @param {{ ownId: string }} options  ID своего игрока
 */
export function applyNetState(game, state, { ownId }) {
  if (state.v !== NET_STATE_VERSION) throw new Error(`Версия сетевого состояния ${state.v}, нужна ${NET_STATE_VERSION}`);
  game.objectIds.next = state.objectIdsNext;
  const expansionsBy = state.expansionsBy ?? {};
  for (const [id, scene] of game.scenes) {
    while ((game.expansionsBy[id] ?? 0) < (expansionsBy[id] ?? 0)) {
      growScene(scene, id);
      game.expansionsBy[id] = (game.expansionsBy[id] ?? 0) + 1;
    }
    const data = unpack(state.scenes[id]);
    if (!data) continue;
    syncObjects(scene, data.objects);
    scene.items = data.items;
    scene.itemOrder = data.itemOrder;
    scene.dirt = data.dirt;
  }
  for (const name of SYSTEMS) Object.assign(game[name], unpack(state[name]));
  for (const name of FIELDS) game[name] = unpack(state[name]);

  const present = new Set(state.sessions.map((s) => s.id));
  for (const id of [...game.sessions.keys()]) if (!present.has(id)) game.sessions.delete(id);
  for (const data of state.sessions) applySession(game, data, data.id === ownId);
  // Порядок сессий — порядок входа, как на сервере.
  const ordered = state.sessions.map((s) => [s.id, game.sessions.get(s.id)]);
  game.sessions.clear();
  for (const [id, s] of ordered) game.sessions.set(id, s);
  game.focusId = ownId;
}

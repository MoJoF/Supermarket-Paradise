// Сохранения (этап 13, docs/11; решения пользователя 2026-12-07 — S13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../../client/src/game/game.js';
import { SaveError, restoreGame, serializeGame, validateSave } from '../../client/src/game/save/save-format.js';
import { SAVE_KEYS, deleteSave, hasSave, readSave, saveSummary, writeSave } from '../../client/src/game/save/save-store.js';
import { addToSlot } from '../../client/src/game/world/world-objects.js';
import { createBox } from '../../client/src/game/items/floor-items.js';
import { buyExpansion } from '../../client/src/game/building/expansion.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

const roundtrip = (game) => restoreGame(JSON.parse(JSON.stringify(serializeGame(game))));

function playedGame() {
  const game = new Game({ rng: () => 0.3 });
  game.ledger.balanceCents = 50_000_00;
  buyExpansion(game, 'hall');
  buyExpansion(game, 'warehouse');
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 0, 'bread', 12);
  game.market.setRetailPrice?.('bread', 150);
  game.discounts.apply('bread', 20, 1);
  game.staff.hire(game, 'seller');
  game.stats.thievesCaught = 3;
  game.startWorkDay();
  game.update(0.6, { move: { x: 0, y: 0 } });
  game.day.minutes = 12 * 60 + 30;
  return { game, shelf };
}

test('сохранение: магазин после загрузки тот же — сцены, деньги, товар, скидки, сотрудники, день, статистика, достижения', () => {
  const { game } = playedGame();
  const loaded = roundtrip(game);
  assert.equal(loaded.balanceCents, game.balanceCents);
  assert.equal(loaded.expansions, 2);
  assert.equal(loaded.hall.map.rows, game.hall.map.rows);
  assert.equal(loaded.scenes.get('warehouse').map.rows, game.scenes.get('warehouse').map.rows);
  assert.deepEqual(loaded.hall.customerRoutes.spawn, game.hall.customerRoutes.spawn);
  const shelf = loaded.hall.objects.find((o) => o.type === 'shelf-small');
  assert.equal(shelf.slots[0].count, 12);
  assert.equal(shelf.slots[0].productId, 'bread');
  assert.equal(loaded.discounts.percentFor('bread'), 20);
  assert.equal(loaded.staff.members.length, 1);
  assert.equal(loaded.staff.members[0].role, 'seller');
  assert.equal(loaded.day.phase, 'open');
  assert.equal(loaded.day.minutes, 12 * 60 + 30);
  assert.equal(loaded.stats.thievesCaught, 3);
  assert.ok(loaded.achievements.earned.has('thieves:1'));
  assert.equal(loaded.objectIds.next, game.objectIds.next);
  // Клетки под оборудованием заняты, как были.
  for (const o of game.hall.objects) {
    assert.ok(loaded.hall.objects.some((x) => x.id === o.id && x.col === o.col && x.row === o.row));
  }
  assert.equal(JSON.stringify(serializeGame(loaded)), JSON.stringify(serializeGame(roundtrip(loaded))));
});

test('сохранение: коробка в руках сотрудника — на полу под ним, задача начинается заново (S13-3)', () => {
  const game = new Game();
  const m = game.staff.hire(game, 'loader').member;
  m.carrying = createBox(game.objectIds, { productId: 'rice', count: 32, unitCostCents: 150 });
  m.task = { type: 'carry' };
  const loaded = roundtrip(game);
  const member = loaded.staff.members[0];
  assert.equal(member.carrying, null);
  assert.equal(member.task, null);
  const box = loaded.scenes.get(m.sceneId).items.find((i) => i.id === m.carrying.id);
  assert.equal(box.count, 32);
  assert.equal(box.x, Math.round(m.x));
});

test('сохранение: покупателей нет, их неоплаченный товар — снова на полке (S13-3)', () => {
  const game = new Game();
  const shelf = game.hall.objects.find((o) => o.type === 'shelf-small');
  addToSlot(shelf, 1, 'salt', 10);
  game.customers.customers.push({ id: 'c1', inside: true, basket: [{ productId: 'salt', unitCostCents: 50 }, { productId: 'salt', unitCostCents: 50 }], stolen: [] });
  game.customers.customers.push({ id: 'c2', inside: true, basket: [], stolen: [{ productId: 'salt', unitCostCents: 50 }] });
  const loaded = roundtrip(game);
  assert.equal(loaded.customers.customers.length, 0);
  assert.equal(loaded.hall.objects.find((o) => o.id === shelf.id).slots[1].count, 13);
});

test('сохранение: повреждённые данные не загружаются — количество, повтор ID, наложение оборудования', () => {
  const base = serializeGame(new Game());
  const bad1 = structuredClone(base);
  bad1.scenes.hall.objects.find((o) => o.slots).slots[0] = { productId: 'bread', assignedProductId: 'bread', count: -1, batches: [] };
  assert.throws(() => validateSave(bad1), SaveError);
  const bad2 = structuredClone(base);
  bad2.scenes.office.objects.push(structuredClone(bad2.scenes.hall.objects[0]));
  assert.throws(() => validateSave(bad2), SaveError);
  const bad3 = structuredClone(base);
  const shelf = bad3.scenes.hall.objects.find((o) => o.type === 'shelf-small');
  bad3.scenes.hall.objects.push({ ...structuredClone(shelf), id: 'obj-999999' });
  assert.throws(() => restoreGame(bad3), SaveError);
  const bad4 = structuredClone(base);
  bad4.version = 99;
  assert.throws(() => validateSave(bad4), SaveError);
});

test('хранилище: основное повреждено — загружается резервная копия на начало дня; копии сдвигаются', () => {
  const storage = memoryStorage();
  const game = new Game();
  assert.equal(hasSave(storage), false);
  assert.deepEqual(writeSave(storage, game), { ok: true });
  game.ledger.balanceCents = 777_00;
  assert.deepEqual(writeSave(storage, game, { rotate: true }), { ok: true });
  assert.ok(storage.getItem(SAVE_KEYS.backups[0]));
  assert.equal(saveSummary(storage).balanceCents, 777_00);
  assert.equal(readSave(storage).game.balanceCents, 777_00);
  // Испорченная запись: контрольная сумма не совпадёт.
  storage.setItem(SAVE_KEYS.main, storage.getItem(SAVE_KEYS.main).replaceAll('77700', '99999'));
  const result = readSave(storage);
  assert.equal(result.source, 'backup');
  assert.equal(result.backupIndex, 1);
  assert.equal(result.game.balanceCents, 777_00); // копия на начало дня — то, что записано при сдвиге
  assert.match(result.problems[0], /Основное сохранение/);
  deleteSave(storage);
  assert.equal(hasSave(storage), false);
  assert.equal(readSave(storage).empty, true);
});

// docs/11, docs/12 (S16д-8а): полученные достижения не откатываются вместе с резервной копией;
// удаляются вместе с магазином (docs/12 §8).
test('достижения: откат на резервную копию их сохраняет; удаление магазина удаляет и их', () => {
  const storage = memoryStorage();
  const game = new Game({ rng: () => 0.3 });
  writeSave(storage, game, { rotate: true }); // копия без достижений
  game.achievements.earned.add('first-day:1');
  writeSave(storage, game);
  storage.setItem(SAVE_KEYS.main, '{испорчено');
  const loaded = readSave(storage);
  assert.equal(loaded.source, 'backup');
  assert.ok(loaded.game.achievements.earned.has('first-day:1'), 'достижение осталось после отката');
  // Повреждённая отдельная запись — не мешает загрузке.
  storage.setItem(SAVE_KEYS.achievements, '{испорчено');
  assert.ok(readSave(storage).game);
  deleteSave(storage);
  assert.equal(storage.getItem(SAVE_KEYS.achievements), null);
  assert.equal(hasSave(storage), false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShopStats, RECENT_DAYS } from '../../client/src/game/economy/statistics.js';
import { warehouseSummary } from '../../client/src/game/items/stock-summary.js';
import { Game } from '../../client/src/game/game.js';

const dayStats = (revenueCents) => ({ revenueCents, expensesCents: 100, profitCents: revenueCents - 100, unitsSold: 3 });

test('статистика: покупатели за день и всего, история дней — последние 7, новые сверху', () => {
  const stats = new ShopStats();
  stats.customerServed();
  stats.customerServed();
  stats.thiefCaught();
  stats.closeDay({ day: 1, stats: dayStats(500), reputation: 51 });
  stats.newDay();
  assert.equal(stats.servedToday, 0);
  assert.equal(stats.customersServed, 2);
  assert.equal(stats.thievesCaught, 1);
  assert.deepEqual(stats.history[0], { day: 1, revenueCents: 500, expensesCents: 100, profitCents: 400, unitsSold: 3, customers: 2, reputation: 51 });
  for (let day = 2; day <= 10; day += 1) stats.closeDay({ day, stats: dayStats(day), reputation: 50 });
  const recent = stats.recentDays();
  assert.equal(recent.length, RECENT_DAYS);
  assert.deepEqual(recent.map((d) => d.day), [10, 9, 8, 7, 6, 5, 4]);
  assert.equal(stats.daysWorked, 10);
});

test('вкладка «Склад»: товар на складе по товарам, свободные места, пустые коробки, не занесённые коробки', () => {
  const box = (productId, count) => ({ kind: 'box', productId, count });
  const game = {
    scenes: new Map([
      ['warehouse', { objects: [{ cells: [box('bread', 32), null, box('bread', 10), box(null, 0)] }], items: [box('milk', 5), box(null, 0)] }],
      ['hall', { objects: [{ slots: [{ productId: 'bread', count: 4 }] }], items: [box('rice', 32)] }],
    ]),
    carrying: box('rice', 7),
    staff: { members: [] },
  };
  const s = warehouseSummary(game);
  assert.deepEqual(s.products.get('bread'), { boxes: 2, units: 42 });
  assert.deepEqual(s.products.get('milk'), { boxes: 1, units: 5 });
  assert.equal(s.cells, 4);
  assert.equal(s.freeCells, 1);
  assert.equal(s.emptyBoxes, 2);
  assert.equal(s.outsideBoxes, 2);
  assert.equal(s.outsideUnits, 39);
});

test('игра: у новой игры статистика пустая, продажи за всё время считаются', () => {
  const game = new Game();
  assert.equal(game.stats.daysWorked, 0);
  assert.equal(game.ledger.unitsSoldTotal, 0);
});

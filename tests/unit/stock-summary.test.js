import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockSummary } from '../../client/src/game/items/stock-summary.js';

const box = (productId, count) => ({ kind: 'box', productId, count });

test('вкладка «Заказ»: товар в зале, на складе и в остальных коробках считается раздельно', () => {
  const game = {
    scenes: new Map([
      ['hall', {
        objects: [{ slots: [{ productId: 'bread', count: 10 }, { productId: null, count: 0 }, { productId: 'bread', count: 6 }] }],
        items: [box('bread', 32), { kind: 'goods', productId: 'bread' }],
      }],
      ['warehouse', {
        objects: [{ cells: [box('bread', 32), null, box('milk', 20)] }],
        items: [box('bread', 5), box(null, 0)],
      }],
      ['office', { objects: [], items: [box('milk', 3)] }],
    ]),
    carrying: box('bread', 7),
    staff: { members: [{ carrying: box('milk', 1) }, { carrying: null }] },
  };
  const s = stockSummary(game);
  assert.deepEqual(s.get('bread'), { hall: 16, warehouse: 37, elsewhere: 39 });
  assert.deepEqual(s.get('milk'), { hall: 0, warehouse: 20, elsewhere: 4 });
  assert.equal(s.has('cheese'), false);
});

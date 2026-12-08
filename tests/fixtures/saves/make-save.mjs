// Этап 16д: сохранение середины рабочего дня старой версией игры — для теста «старые сохранения загружаются»
// (tests/unit/edge-cases.test.js). Использует только то, что есть во всех версиях с сохранениями (с bd68797).
//   git worktree add --detach <папка> <коммит>
//   node tests/fixtures/saves/make-save.mjs <папка> tests/fixtures/saves/save-<коммит>.json
//   git worktree remove <папка>
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const m = (p) => import(pathToFileURL(`${root}/client/src/game/${p}`).href);
const { Game } = await m('game.js');
const { serializeGame } = await m('save/save-format.js');
const { placeOrder } = await m('economy/orders.js');
const { buyExpansion } = await m('building/expansion.js');
const { addToSlot } = await m('world/world-objects.js');
const { createBox } = await m('items/floor-items.js');
let seed = 7;
const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const game = new Game({ rng });
game.balanceCents = 20000_00;
buyExpansion(game, 'hall');
placeOrder(game, 'corn-flakes', 2);
game.staff.hire(game, 'cashier');
game.staff.hire(game, 'cleaner');
const shelves = game.hall.objects.filter((o) => o.slots);
const products = ['bread', 'rice', 'butter', 'salt', 'corn-flakes', 'eggs'];
let i = 0;
for (const s of shelves) for (let k = 0; k < s.slots.length; k += 1) addToSlot(s, k, products[i++ % products.length], 10);
game.applyDiscount?.('bread', 10);
game.carrying = createBox(game.objectIds, { productId: 'sugar', count: 5, unitCostCents: 100 });
game.startWorkDay();
const idle = { move: { x: 0, y: 0 } };
for (let t = 0; t < 20 * 60 * 3; t += 1) game.update(0.05, idle); // 3 игровых часа
const data = serializeGame(game);
writeFileSync(process.argv[3], JSON.stringify(data));
console.log('ok', process.argv[3], 'customers', game.customers.customers.length, 'balance', game.balanceCents, 'day', game.day.minutes);

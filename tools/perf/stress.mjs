// Этап 16а: нагрузочные сценарии для замеров (docs/PERFORMANCE_BUDGET §13.1).
// Инструмент разработки: не входит в игру. Работает и в Node (tools/perf/bench-sim.mjs),
// и в браузере (import('/tools/perf/stress.mjs') при ?debug=expose) — модули игры те же.
//
// Сценарии собирают мир напрямую (без покупок через компьютер): цель — нагрузка, а не экономика.

import { addToSlot, placeObject } from '../../client/src/game/world/world-objects.js';
import { createBox, dropItem } from '../../client/src/game/items/floor-items.js';
import { buyExpansion } from '../../client/src/game/building/expansion.js';
import { PRODUCTS } from '../../client/src/game/data/products.js';
import { ROLES } from '../../client/src/game/staff/roles.js';

const TILE = 32;
/** Лимиты docs/PERFORMANCE_BUDGET §14. */
export const LIMITS = Object.freeze({ customers: 100, equipment: 150, boxes: 500, staffPerRole: 2 });

/** Предсказуемые случайные числа: одинаковый сценарий при каждом запуске. */
export function seededRng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const richer = (game) => {
  game.ledger.balanceCents = Math.max(game.ledger.balanceCents, 10_000_000_00);
};

export function equipmentCount(game) {
  let n = 0;
  for (const scene of game.scenes.values()) n += scene.objects.length;
  return n;
}

export function boxCount(game) {
  let n = 0;
  for (const scene of game.scenes.values()) {
    n += (scene.items ?? []).filter((it) => it.kind === 'box').length;
    for (const o of scene.objects) if (o.cells) n += o.cells.filter(Boolean).length;
  }
  return n;
}

/** Все торговые полки зала заполнены до 16 из 16 (пустые — разными товарами). */
export function stockShelves(game) {
  let p = 0;
  for (const shelf of game.hall.objects.filter((o) => o.slots)) {
    shelf.slots.forEach((slot, i) => {
      const productId = slot.productId ?? PRODUCTS[p % PRODUCTS.length].id;
      const missing = 16 - (slot.productId ? slot.count : 0);
      if (missing > 0) addToSlot(shelf, i, productId, missing);
      p += 1;
    });
  }
}

function expand(game, sceneId, times) {
  richer(game);
  for (let i = 0; i < times; i += 1) buyExpansion(game, sceneId);
}

/**
 * Ряды оборудования через ряд (проходы между ними) и с поперечными проходами (колонки 8 и 15+),
 * чтобы покупатели доходили до всех полок.
 */
function fillScene(game, sceneId, typeId, limit) {
  const scene = game.scenes.get(sceneId);
  for (let row = 4; row < scene.map.rows - 2 && equipmentCount(game) < limit; row += 2) {
    for (const col of [2, 5, 9, 12]) {
      if (equipmentCount(game) >= limit) break;
      placeObject(scene, game.objectIds, typeId, col, row);
    }
  }
}

export function fillEquipment(game, limit = LIMITS.equipment) {
  expand(game, 'hall', 14);
  expand(game, 'warehouse', 14);
  fillScene(game, 'hall', 'shelf-small', limit - 30);
  fillScene(game, 'warehouse', 'warehouse-rack', limit);
  fillScene(game, 'hall', 'shelf-small', limit);
  stockShelves(game);
}

/** Коробки с товаром на полу: половина на складе, половина в зале (наложение разрешено, docs/08 §3). */
export function fillBoxes(game, total = LIMITS.boxes) {
  let made = boxCount(game);
  const scenes = [game.scenes.get('warehouse'), game.hall];
  let i = 0;
  while (made < total) {
    const scene = scenes[i % 2];
    const n = Math.floor(i / 2);
    const col = 1 + (n % 15);
    const row = 3 + (Math.floor(n / 15) % Math.max(1, scene.map.rows - 5));
    const product = PRODUCTS[i % PRODUCTS.length];
    dropItem(scene, createBox(game.objectIds, { productId: product.id, count: 32, unitCostCents: product.purchasePriceCents }), col * TILE + 16, row * TILE + 24);
    made += 1;
    i += 1;
  }
}

export function hireStaff(game, perRole = LIMITS.staffPerRole) {
  richer(game);
  for (const role of Object.keys(ROLES)) {
    game.staff.slots[role] = Math.max(game.staff.slots[role], perRole);
    for (let i = game.staff.countRole(role); i < perRole; i += 1) game.staff.hire(game, role);
  }
}

export function spawnCustomers(game, count) {
  if (game.day.phase === 'closed') game.startWorkDay();
  for (let i = 0; i < count; i += 1) game.customers.spawn(game, game.hall);
}

/** Игрок в клетке сценария (view: [сцена, колонка, ряд]; по умолчанию — середина зала): цели взаимодействия рядом с ним тоже считаются. */
export function placePlayer(game, scenario) {
  const [sceneId, col, row] = scenario.view ?? ['hall', 12, 8];
  const p = game.player;
  p.sceneId = sceneId;
  p.x = col * TILE;
  p.prevX = p.x;
  p.y = row * TILE;
  p.prevY = p.y;
}

/** Сценарии §13.1 (кроме сетевых — они в 16б). */
export const SCENARIOS = Object.freeze({
  empty: { label: 'Пустой магазин', setup() {} },
  few: {
    label: 'Несколько покупателей',
    setup(game) {
      stockShelves(game);
      spawnCustomers(game, 6);
    },
  },
  crowd: {
    label: '100 покупателей',
    setup(game) {
      expand(game, 'hall', 4);
      fillScene(game, 'hall', 'shelf-small', 40);
      stockShelves(game);
      spawnCustomers(game, LIMITS.customers);
    },
  },
  staff: {
    label: 'Сотрудники (по 2 на должность)',
    setup(game) {
      stockShelves(game);
      hireStaff(game);
      spawnCustomers(game, 10);
    },
  },
  equipment: { label: '150 единиц оборудования', setup: (game) => fillEquipment(game), view: ['hall', 9, 14] },
  boxes: { label: '500 коробок', setup: (game) => fillBoxes(game), view: ['warehouse', 6, 8] },
  max: {
    label: 'Все лимиты сразу',
    setup(game) {
      fillEquipment(game);
      fillBoxes(game);
      hireStaff(game);
      spawnCustomers(game, LIMITS.customers);
    },
  },
});

// Сколько товара уже есть у магазина — для вкладки «Заказ» (пользователь 2026-12-07).
// Чистая логика без DOM.
//
//   hall      — на полках торгового зала (слоты стеллажей и холодильников);
//   warehouse — в коробках на складе: на складских стеллажах и на полу склада;
//   elsewhere — в остальных коробках: на улице, на полу зала и кабинета, в руках игрока и сотрудников.
// Товар в корзинах покупателей и выпавший у воров (не в коробке) не считается.

import { SCENE_ID } from '../world/scenes.js';

/**
 * @param {{ scenes: Map<string, { objects?: object[], items?: object[] }>, carrying?: object|null,
 *   staff?: { members: { carrying?: object|null }[] } }} game
 * @returns {Map<string, { hall: number, warehouse: number, elsewhere: number }>} товар → количество
 */
export function stockSummary(game) {
  const result = new Map();
  const add = (productId, place, count) => {
    if (!productId || !(count > 0)) return;
    if (!result.has(productId)) result.set(productId, { hall: 0, warehouse: 0, elsewhere: 0 });
    result.get(productId)[place] += count;
  };
  const addBox = (box, place) => {
    if (box?.kind === 'box') add(box.productId, place, box.count);
  };

  for (const [sceneId, scene] of game.scenes) {
    const inWarehouse = sceneId === SCENE_ID.WAREHOUSE;
    for (const object of scene.objects ?? []) {
      if (sceneId === SCENE_ID.HALL) for (const slot of object.slots ?? []) add(slot.productId, 'hall', slot.count);
      for (const box of object.cells ?? []) addBox(box, inWarehouse ? 'warehouse' : 'elsewhere');
    }
    for (const item of scene.items ?? []) addBox(item, inWarehouse ? 'warehouse' : 'elsewhere');
  }
  for (const holder of game.sessionList ?? [game]) addBox(holder.carrying, 'elsewhere');
  for (const member of game.staff?.members ?? []) addBox(member.carrying, 'elsewhere');
  return result;
}

/**
 * Сводка для вкладки «Склад» (этап 12г, пользователь 2026-12-07): товар в коробках на складе
 * (стеллажи и пол склада), свободные места на стеллажах, пустые коробки, коробки с товаром вне склада.
 * @returns {{ products: Map<string, { boxes: number, units: number }>, cells: number, freeCells: number,
 *   emptyBoxes: number, outsideBoxes: number, outsideUnits: number }}
 */
export function warehouseSummary(game) {
  const products = new Map();
  let cells = 0;
  let freeCells = 0;
  let emptyBoxes = 0;
  let outsideBoxes = 0;
  let outsideUnits = 0;
  const inWarehouse = (box) => {
    if (box?.kind !== 'box') return;
    if (box.count === 0 || !box.productId) {
      emptyBoxes += 1;
      return;
    }
    const entry = products.get(box.productId) ?? { boxes: 0, units: 0 };
    entry.boxes += 1;
    entry.units += box.count;
    products.set(box.productId, entry);
  };
  const outside = (box) => {
    if (box?.kind !== 'box' || !(box.count > 0)) return;
    outsideBoxes += 1;
    outsideUnits += box.count;
  };
  for (const [sceneId, scene] of game.scenes) {
    const here = sceneId === SCENE_ID.WAREHOUSE;
    for (const object of scene.objects ?? []) {
      if (!object.cells) continue;
      for (const box of object.cells) {
        if (here) {
          cells += 1;
          if (!box) freeCells += 1;
          inWarehouse(box);
        } else outside(box);
      }
    }
    for (const item of scene.items ?? []) (here ? inWarehouse : outside)(item);
  }
  for (const holder of game.sessionList ?? [game]) outside(holder.carrying);
  for (const member of game.staff?.members ?? []) outside(member.carrying);
  return { products, cells, freeCells, emptyBoxes, outsideBoxes, outsideUnits };
}

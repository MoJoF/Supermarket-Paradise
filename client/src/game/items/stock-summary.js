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
  addBox(game.carrying, 'elsewhere');
  for (const member of game.staff?.members ?? []) addBox(member.carrying, 'elsewhere');
  return result;
}

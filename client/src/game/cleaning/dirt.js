// Загрязнения и швабра (этап 10б, docs/05 §12, docs/08 §8, §11, docs/06 §15). Чистая логика без DOM и Canvas.
//
// Решения пользователя 2026-12-07:
//   - пятно оставляет покупатель там, где идёт по залу (примерно один из 10 покупателей);
//   - неубранные пятна остаются и на следующий день;
//   - швабра одна, лежит в кабинете; берётся E, как коробка (руки заняты), бросается Q;
//   - текстур нет: пятно и швабра нарисованы простыми фигурами.
// Уборка: со шваброй в руках удерживать E 3 с (docs/08 §8); отпустил — прогресс сброшен.
// В конце дня швабра возвращается в кабинет (docs/08 §11).

import { SCENE_ID } from '../world/scenes.js';
import { TILE } from '../world/tile-map.js';
import { dropItem, takeItem } from '../items/floor-items.js';

/** Покупатель оставляет пятно с вероятностью 10% («примерно на каждых 10 покупателей»). ВРЕМЕННО: способ отсчёта. */
export const DIRT_CHANCE = 0.1;
/** Через сколько секунд в зале (случайно, от 0 до этого числа) покупатель оставляет пятно. ВРЕМЕННО. */
export const DIRT_DELAY_MAX = 20;
/** Уборка одного пятна игроком — 3 с (docs/08 §8). Уборщику — столько же, делённое на скорость задач. ВРЕМЕННО для уборщика. */
export const CLEAN_SECONDS = 3;
/** Место швабры в кабинете (клетка). ВРЕМЕННО: в docs «в кабинете», клетка не задана. */
export const MOP_HOME = Object.freeze({ sceneId: SCENE_ID.OFFICE, col: 8, row: 4 });

/** Пятна сцены (массив создаётся при первом пятне). */
export function dirtOf(scene) {
  return scene.dirt ?? [];
}

export function dirtAt(scene, col, row) {
  return dirtOf(scene).find((d) => d.col === col && d.row === row) ?? null;
}

/** Пятно можно оставить только на полу помещения, не на тротуаре и не в проёме; одно на клетку. */
export function canDirty(scene, col, row) {
  return scene.map.kindAt(col, row) === TILE.FLOOR && !dirtAt(scene, col, row);
}

/** @returns {{ id: string, col: number, row: number } | null} */
export function addDirt(scene, ids, col, row) {
  if (!canDirty(scene, col, row)) return null;
  const spot = { id: ids.create(), col, row };
  scene.dirt ??= [];
  scene.dirt.push(spot);
  return spot;
}

export function removeDirt(scene, id) {
  const index = dirtOf(scene).findIndex((d) => d.id === id);
  if (index < 0) return false;
  scene.dirt.splice(index, 1);
  return true;
}

/** Все пятна во всех сценах: [{ scene, spot }]. */
export function allDirt(scenes) {
  const list = [];
  for (const scene of scenes.values()) for (const spot of dirtOf(scene)) list.push({ scene, spot });
  return list;
}

export function createMop(ids) {
  return { id: ids.create(), kind: 'mop', x: 0, y: 0, order: 0 };
}

/** Точка на полу в центре клетки (как ноги персонажа). */
function homePoint(ts) {
  return { x: MOP_HOME.col * ts + ts / 2, y: MOP_HOME.row * ts + ts / 2 };
}

/** Новая игра: швабра лежит на своём месте в кабинете. */
export function placeMop(scenes, ids, ts) {
  const mop = createMop(ids);
  const { x, y } = homePoint(ts);
  dropItem(scenes.get(MOP_HOME.sceneId), mop, x, y);
  return mop;
}

/**
 * Конец дня: швабра возвращается на место в кабинете (docs/08 §11) — с пола любой сцены или из рук игрока.
 * @returns {boolean} швабру пришлось вернуть
 */
export function returnMop(game, ts) {
  let mop = null;
  // Швабра у любого игрока (этап 14а); без сессий (простые объекты в тестах) — game.carrying.
  const holders = game.sessionList ?? [game];
  const holder = holders.find((h) => h.carrying?.kind === 'mop');
  if (holder) {
    mop = holder.carrying;
    holder.carrying = null;
  } else {
    for (const scene of game.scenes.values()) {
      const item = (scene.items ?? []).find((it) => it.kind === 'mop');
      if (item) {
        mop = takeItem(scene, item.id);
        break;
      }
    }
  }
  if (!mop) return false;
  const { x, y } = homePoint(ts);
  dropItem(game.scenes.get(MOP_HOME.sceneId), mop, x, y);
  return true;
}

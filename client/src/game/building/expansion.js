// Расширения торгового зала и склада (этап 11б, решения пользователя 2026-12-07):
//   - зал и склад расширяются вниз: нижняя стена опускается, двери, выходы и улица остаются на месте;
//   - одно расширение — +2 ряда пола;
//   - цена фиксированная, $2000 за каждое (зал и склад одинаково, не дорожает);
//   - предела площади нет;
//   - аренда +$40 за каждое расширение (docs/04 §2).
// Покупка — во вкладке компьютера «Строительство». В рабочий день расширение зала сразу пересчитывает
// план покупателей (docs/07 §3).

import { TileMap } from '../world/tile-map.js';
import { SCENE_ID, EXPANSION_TEMPLATES } from '../world/scenes.js';

export const EXPANSION_ROWS = 2;
export const EXPANSION_COST_CENTS = 2000_00;
/** Какие помещения расширяются. */
export const EXPANDABLE_SCENES = Object.freeze([SCENE_ID.HALL, SCENE_ID.WAREHOUSE]);

/**
 * Новая карта: все ряды, кроме нижней стены, затем addRows рядов пола по шаблону и нижняя стена.
 * Занятость клеток оборудованием переносится.
 * @param {TileMap} map
 * @param {{ floor: string, wall: string }} template
 */
export function expandedMap(map, template, addRows = EXPANSION_ROWS) {
  const floor = TileMap.fromRows([template.floor]).kinds;
  const wall = TileMap.fromRows([template.wall]).kinds;
  if (floor.length !== map.cols || wall.length !== map.cols) throw new Error('Шаблон расширения не по ширине сцены');
  const keep = (map.rows - 1) * map.cols;
  const rows = map.rows + addRows;
  const kinds = new Uint8Array(rows * map.cols);
  kinds.set(map.kinds.subarray(0, keep));
  for (let r = 0; r < addRows; r += 1) kinds.set(floor, keep + r * map.cols);
  kinds.set(wall, (rows - 1) * map.cols);
  const next = new TileMap(map.cols, rows, kinds);
  next.blocked.set(map.blocked.subarray(0, keep));
  return next;
}

/** Сцена становится на +2 ряда ниже (покупка расширения и загрузка сохранения, этап 13). */
export function growScene(scene, sceneId) {
  scene.map = expandedMap(scene.map, EXPANSION_TEMPLATES[sceneId]);
  // Покупатели появляются на тротуаре у нижнего края сцены (пользователь 2026-12-07).
  if (scene.customerRoutes) scene.customerRoutes.spawn = [scene.customerRoutes.spawn[0], scene.map.rows - 1];
}

/** Можно ли купить расширение. */
export function expansionCheck(game, sceneId) {
  if (!EXPANDABLE_SCENES.includes(sceneId)) return { ok: false, reason: 'Это помещение не расширяется' };
  if (!game.ledger.canAfford(EXPANSION_COST_CENTS)) return { ok: false, reason: 'Не хватает денег' };
  return { ok: true };
}

/**
 * Покупка расширения: −$2000, +2 ряда пола снизу, аренда растёт на $40.
 * @returns {{ ok: true, rows: number } | { ok: false, reason: string }}
 */
export function buyExpansion(game, sceneId) {
  const check = expansionCheck(game, sceneId);
  if (!check.ok) return check;
  const scene = game.scenes.get(sceneId);
  growScene(scene, sceneId);
  game.applyMoney('expansion', -EXPANSION_COST_CENTS);
  game.expansions += 1;
  game.expansionsBy[sceneId] += 1;
  if (sceneId === SCENE_ID.HALL && game.day.isOpen) game.customers.replanArea(game, scene);
  return { ok: true, rows: scene.map.rows };
}

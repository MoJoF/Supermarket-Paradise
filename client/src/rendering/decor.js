// Декор (этап 15в, решения пользователя 2026-12-08): только отображение.
// Не входит в симуляцию, сохранения и сеть, не мешает ходить, выключается настройкой «Декор» (docs/10 §3).
// Места фиксированные. ВРЕМЕННО: места и рисунки предложены Claude и одобрены пользователем 2026-12-08.
//
// wall: true — плакат на верхней стене (вид спереди), рисуется сразу после пола. Если на этой колонке стены
// висит оборудование (настенная полка), плакат не рисуется — иначе полка закрывала бы его наполовину.
// Остальное стоит на полу и сортируется по нижнему краю вместе с персонажами и оборудованием;
// если в клетке стоит оборудование, предмет декора не рисуется.

import { TILE } from '../game/world/tile-map.js';
import { objectTiles } from '../game/world/equipment-catalog.js';
import { EXTRA_SPRITES, SPRITE_SCALE } from './sprite-catalog.js';
import { drawSheetRect } from './sprite-draw.js';

/** Нижний край предмета на полу — чуть выше нижнего края клетки. */
const GROUND_INSET = 2;

/** id сцены -> предметы декора. col, row — клетка; dx — сдвиг по X в пикселях игры. */
export const DECOR = Object.freeze({
  hall: Object.freeze([
    // Плакаты на верхней стене зала (настенная полка начальной расстановки — колонки 9–11).
    { sprite: 'poster-sale', col: 6, row: 1, wall: true },
    { sprite: 'poster-fruit', col: 15, row: 1, wall: true },
    // Тротуар: растения у проёмов, вывеска между выходами (почтовый ящик — в ряду 8), фонари у дороги.
    { sprite: 'plant', col: 20, row: 3 },
    { sprite: 'plant', col: 20, row: 11 },
    { sprite: 'sign', col: 20, row: 6 },
    { sprite: 'lamp', col: 21, row: 2, dx: 8 },
    { sprite: 'lamp', col: 21, row: 7, dx: 8 },
    { sprite: 'lamp', col: 21, row: 12, dx: 8 },
  ]),
  office: Object.freeze([
    { sprite: 'poster-fruit', col: 7, row: 1, wall: true },
    { sprite: 'plant', col: 1, row: 3 },
    { sprite: 'plant', col: 8, row: 3 },
  ]),
});

/** Видим ли предмет: место существует и не занято оборудованием. */
export function decorVisible(item, scene) {
  const { map } = scene;
  if (item.col < 0 || item.row < 0 || item.col >= map.cols || item.row >= map.rows) return false;
  for (const object of scene.objects) {
    for (const tile of objectTiles(object)) {
      if (item.wall ? tile.col === item.col && map.kindAt(tile.col, tile.row) === TILE.WALL_FACE : tile.col === item.col && tile.row === item.row) {
        return false;
      }
    }
  }
  return true;
}

/** Видимые предметы декора сцены. */
export function sceneDecor(scene) {
  return (DECOR[scene.id] ?? []).filter((item) => decorVisible(item, scene));
}

function spriteSize(item) {
  const rect = EXTRA_SPRITES[item.sprite];
  return { rect, w: rect[2] * SPRITE_SCALE, h: rect[3] * SPRITE_SCALE };
}

/** Плакаты на стене: рисуются после пола, под всем остальным. */
export function drawWallDecor(ctx, assets, items, cam, ts) {
  for (const item of items) {
    if (!item.wall) continue;
    const { rect, w, h } = spriteSize(item);
    drawSheetRect(ctx, assets.extra, rect, Math.round(item.col * ts + (ts - w) / 2 - cam.x), Math.round(item.row * ts + (ts - h) / 2 - cam.y));
  }
}

/** Предметы на полу — элементы сортировки по глубине (как оборудование в scene-renderer.js). */
export function groundDecorDrawables(items, ts) {
  return items
    .filter((item) => !item.wall)
    .map((item) => {
      const { rect, w, h } = spriteSize(item);
      const bottom = (item.row + 1) * ts - GROUND_INSET;
      return {
        sortY: bottom,
        draw: (ctx, assets, cam) => {
          drawSheetRect(ctx, assets.extra, rect, Math.round(item.col * ts + (ts - w) / 2 + (item.dx ?? 0) - cam.x), bottom - h - cam.y);
        },
      };
    });
}

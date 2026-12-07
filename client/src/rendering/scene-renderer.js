// Отрисовка сцены. Только отображает состояние, ничего не меняет.
// Есть текстуры: пол, оборудование, персонаж, тень. Пока заглушками остаются:
// стены (сплошной цвет из текстур), двери, тротуар и асфальт.

import { GAME_CONFIG } from '../core/config.js';
import { TILE } from '../game/world/tile-map.js';
import { EQUIPMENT_TYPES, SHELF_SLOT_CAPACITY, fillState } from '../game/world/equipment-catalog.js';
import { getProduct } from '../game/data/products.js';
import { computeCamera } from '../game/world/camera.js';
import { walkFrame } from '../game/player/walk-animation.js';
import { drawPixelText } from './pixel-shapes.js';
import { ATLAS_SPRITES, SPRITE_SCALE } from './sprite-catalog.js';
import { drawInteraction } from './interaction-renderer.js';
import { atlasSpriteSize, drawAtlasSprite, drawCharacter, drawGoodsSprite, drawSheetRect, goodsSpriteSize } from './sprite-draw.js';

const DOOR_COLOR = '#8a5a2b';
const SIDEWALK_A = '#c9c9c4';
const SIDEWALK_B = '#bdbdb8';
const ASPHALT_COLOR = '#4a4d55';
const ROAD_MARK_DASH = '#e8d44d';

// ВРЕМЕННО: подпись сцены для отладки. Настоящий HUD — этап 12.
const SCENE_LABELS = { hall: 'ТОРГОВЫЙ ЗАЛ', office: 'КАБИНЕТ', warehouse: 'СКЛАД' };

/** Тень под персонажем: нижний край тени чуть ниже линии ног. */
const SHADOW_OFFSET_Y = 10;

/** @param {{ interactLabel?: string }} [ui] */
export function renderScene(ctx, game, alpha, assets, ui = {}) {
  const { width, height, tileSize: ts } = GAME_CONFIG;
  const scene = game.currentScene;
  const { map } = scene;
  const player = game.player;

  const px = player.prevX + (player.x - player.prevX) * alpha;
  const py = player.prevY + (player.y - player.prevY) * alpha;
  // Камера следует за серединой спрайта, а не за ногами.
  const cam = computeCamera(px, py - ts, width, height, map.cols * ts, map.rows * ts);

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  drawTiles(ctx, assets, map, cam, width, height, ts);

  // Оборудование и персонаж сортируются по нижнему краю: кто ниже, тот ближе к зрителю.
  const drawables = scene.objects.map((object) => objectDrawable(object, ts));
  drawables.push({
    sortY: py,
    draw: () => drawPlayer(ctx, assets, player, px, py, cam),
  });
  drawables.sort((a, b) => a.sortY - b.sortY);
  for (const item of drawables) item.draw(ctx, assets, cam);

  drawInteraction(
    ctx,
    game.interaction,
    { footX: Math.round(px) - cam.x, footY: Math.round(py) - cam.y },
    cam,
    ui.interactLabel ?? 'E',
    drawPixelText,
  );

  drawPixelText(ctx, SCENE_LABELS[scene.id], 6, 6);
}

function drawTiles(ctx, assets, map, cam, width, height, ts) {
  const col0 = Math.max(0, Math.floor(cam.x / ts));
  const col1 = Math.min(map.cols - 1, Math.floor((cam.x + width - 1) / ts));
  const row0 = Math.max(0, Math.floor(cam.y / ts));
  const row1 = Math.min(map.rows - 1, Math.floor((cam.y + height - 1) / ts));

  for (let row = row0; row <= row1; row += 1) {
    for (let col = col0; col <= col1; col += 1) {
      drawTile(ctx, assets, map, map.kindAt(col, row), col, row, col * ts - cam.x, row * ts - cam.y, ts);
    }
  }
}

function drawTile(ctx, assets, map, kind, col, row, x, y, ts) {
  switch (kind) {
    case TILE.WALL:
      drawWall(ctx, assets, map, col, row, x, y, ts);
      break;
    case TILE.WALL_FACE:
      drawWallFace(ctx, assets, map, col, row, x, y);
      break;
    case TILE.DOOR:
      ctx.fillStyle = DOOR_COLOR;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.SIDEWALK:
      ctx.fillStyle = (col + row) % 2 === 0 ? SIDEWALK_A : SIDEWALK_B;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.ASPHALT:
      ctx.fillStyle = ASPHALT_COLOR;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.ROAD_MARK:
      ctx.fillStyle = ASPHALT_COLOR;
      ctx.fillRect(x, y, ts, ts);
      if (col % 2 === 0) {
        ctx.fillStyle = ROAD_MARK_DASH;
        ctx.fillRect(x + 4, y + ts / 2 - 2, ts - 8, 4);
      }
      break;
    default:
      drawFloor(ctx, assets, col, row, x, y);
  }
}

const OUTDOOR = new Set([TILE.SIDEWALK, TILE.ASPHALT, TILE.ROAD_MARK]);
const INTERIOR = new Set([TILE.FLOOR, TILE.DOOR, TILE.WALL_FACE]);
/** Толщина тонкой стены (вид сбоку и сзади): 6 px текстуры ×2. */
const BAR = 12;

/**
 * Стена «вид спереди»: срез текстуры wall-panel (48×48 = 3×3 тайла по 16 px).
 * Ряд среза — номер клетки стены сверху (0..2), столбец — левый край, середина или правый край.
 */
function drawWallFace(ctx, assets, map, col, row, x, y) {
  let level = 0;
  while (level < 2 && map.kindAt(col, row - level - 1) === TILE.WALL_FACE) level += 1;
  const leftEdge = map.kindAt(col - 1, row) !== TILE.WALL_FACE;
  const rightEdge = map.kindAt(col + 1, row) !== TILE.WALL_FACE;
  const third = leftEdge ? 0 : rightEdge ? 2 : 1;
  const [px, py] = ATLAS_SPRITES['wall-panel'];
  drawSheetRect(ctx, assets.atlas, [px + third * 16, py + level * 16, 16, 16], x, y);
}

/**
 * Тонкая стена: вид сбоку (вертикальная полоса) или сзади (горизонтальная) со стороны помещения.
 * Остальная часть клетки — то, что снаружи: тротуар у улицы или пустота.
 */
function drawWall(ctx, assets, map, col, row, x, y, ts) {
  const at = (dc, dr) => map.kindAt(col + dc, row + dr);
  const outdoor = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => OUTDOOR.has(at(dc, dr)));
  if (outdoor) {
    ctx.fillStyle = (col + row) % 2 === 0 ? SIDEWALK_A : SIDEWALK_B;
  } else {
    ctx.fillStyle = '#000';
  }
  ctx.fillRect(x, y, ts, ts);

  const [vx, vy] = ATLAS_SPRITES['wall-bar-v'];
  const [hx, hy] = ATLAS_SPRITES['wall-bar-h'];
  const inside = (dc, dr) => INTERIOR.has(at(dc, dr));
  const vertical = [vx, vy, 6, 16];
  const horizontal = [hx, hy, 16, 6];
  if (inside(-1, 0)) drawSheetRect(ctx, assets.atlas, vertical, x, y);
  if (inside(1, 0)) drawSheetRect(ctx, assets.atlas, vertical, x + ts - BAR, y);
  if (inside(0, -1)) drawSheetRect(ctx, assets.atlas, horizontal, x, y);
  if (inside(0, 1)) drawSheetRect(ctx, assets.atlas, horizontal, x, y + ts - BAR);
  // Внешние углы: помещение только по диагонали.
  const corner = [hx, hy, 6, 6];
  for (const [dc, dr] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    if (inside(dc, dr) && !inside(dc, 0) && !inside(0, dr)) {
      drawSheetRect(ctx, assets.atlas, corner, dc < 0 ? x : x + ts - BAR, dr < 0 ? y : y + ts - BAR);
    }
  }
}

/** Блок пола 32×32 исходника покрывает 2×2 тайла игры: берём нужную четверть. */
function drawFloor(ctx, assets, col, row, x, y) {
  const [bx, by] = ATLAS_SPRITES['floor-tile'];
  const quarter = 16;
  drawSheetRect(
    ctx,
    assets.atlas,
    [bx + (col % 2) * quarter, by + (row % 2) * quarter, quarter, quarter],
    x,
    y,
  );
}

/**
 * Геометрия полок в пикселях исходной текстуры (измерено по атласу):
 * boards — линии полок, на которых стоит товар (сверху вниз, 3 ряда);
 * left/right — внутренние границы между стойками. Каждый ряд делится пополам: 2 вида товара.
 */
const SHELF_LAYOUTS = {
  'shelf-small': { boards: [12, 21, 27], left: 3, right: 45 },
  'shelf-wide': { boards: [10, 18, 26], left: 1, right: 47 },
};

/**
 * Ряды торгового стеллажа (сверху вниз) по эскизу пользователя (Screenshot_2.png):
 * чем ниже ряд, тем мельче товар и тем больше упаковок помещается.
 * scale — масштаб текстуры товара, lift — подъём над линией полки (px экрана), max — упаковок при 16/16.
 */
const SHELF_ROWS = [
  { scale: 0.75, lift: 6, max: 3, gap: 2 },
  { scale: 0.5, lift: 5, max: 4, gap: 2 },
  { scale: 0.4, lift: 2, max: 5, gap: 1 },
];

/** Сколько упаковок показать: пусто — 0, заполнен — max, не полностью — пропорционально, от 1 до max−1. */
export function visibleUnits(count, max) {
  const state = fillState(count);
  if (state === 'empty') return 0;
  if (state === 'full') return max;
  return Math.min(max - 1, Math.max(1, Math.ceil((count / SHELF_SLOT_CAPACITY) * max)));
}

function objectDrawable(object, ts) {
  const type = EQUIPMENT_TYPES[object.type];
  const { w, h } = atlasSpriteSize(type.sprite);
  const bottom = (object.row + 1) * ts;
  return {
    sortY: bottom,
    draw: (ctx, assets, cam) => {
      const dx = object.col * ts + (type.cols * ts - w) / 2 - cam.x;
      const dy = bottom - h - cam.y;
      drawAtlasSprite(ctx, assets, type.sprite, dx, dy);
      if (object.slots) drawShelfGoods(ctx, assets, object, type.sprite, dx, dy);
    },
  };
}

function drawShelfGoods(ctx, assets, object, sprite, spriteX, spriteY) {
  const layout = SHELF_LAYOUTS[sprite];
  if (!layout) return;
  const half = ((layout.right - layout.left) * SPRITE_SCALE) / 2;
  object.slots.forEach((slot, i) => {
    const level = Math.floor(i / 2);
    const board = layout.boards[level];
    const rowStyle = SHELF_ROWS[level];
    if (board === undefined || !rowStyle || !getProduct(slot.productId)) return;
    const units = visibleUnits(slot.count, rowStyle.max);
    if (units === 0) return;
    const goods = goodsSpriteSize(slot.productId, rowStyle.scale);
    const regionX = spriteX + layout.left * SPRITE_SCALE + (i % 2) * half;
    const total = units * goods.w + (units - 1) * rowStyle.gap;
    const startX = Math.round(regionX + (half - total) / 2);
    const y = Math.round(spriteY + board * SPRITE_SCALE - rowStyle.lift - goods.h);
    for (let u = 0; u < units; u += 1) {
      drawGoodsSprite(ctx, assets, slot.productId, startX + u * (goods.w + rowStyle.gap), y, rowStyle.scale);
    }
  });
}

function drawPlayer(ctx, assets, player, px, py, cam) {
  const footX = Math.round(px) - cam.x;
  const footY = Math.round(py) - cam.y;
  const shadow = atlasSpriteSize('shadow');
  drawAtlasSprite(ctx, assets, 'shadow', footX - shadow.w / 2, footY - SHADOW_OFFSET_Y);
  drawCharacter(
    ctx,
    assets,
    player.skin,
    player.direction,
    walkFrame(player.walkDistance, player.isMoving),
    footX,
    footY,
  );
}

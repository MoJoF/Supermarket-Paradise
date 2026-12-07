// Отрисовка сцены. Только отображает состояние, ничего не меняет.
// Есть текстуры: пол, оборудование, персонаж, тень. Пока заглушками остаются:
// стены (сплошной цвет из текстур), двери, тротуар и асфальт.

import { GAME_CONFIG } from '../core/config.js';
import { TILE } from '../game/world/tile-map.js';
import { EQUIPMENT_TYPES, fillState } from '../game/world/equipment-catalog.js';
import { getProduct } from '../game/data/products.js';
import { computeCamera } from '../game/world/camera.js';
import { walkFrame } from '../game/player/walk-animation.js';
import { drawPixelText } from './pixel-shapes.js';
import { ATLAS_SPRITES, WALL_COLOR } from './sprite-catalog.js';
import { drawInteraction } from './interaction-renderer.js';
import { atlasSpriteSize, drawAtlasSprite, drawCharacter, drawGoodsSprite, drawSheetRect } from './sprite-draw.js';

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
      drawTile(ctx, assets, map.kindAt(col, row), col, row, col * ts - cam.x, row * ts - cam.y, ts);
    }
  }
}

function drawTile(ctx, assets, kind, col, row, x, y, ts) {
  switch (kind) {
    case TILE.WALL:
      ctx.fillStyle = WALL_COLOR;
      ctx.fillRect(x, y, ts, ts);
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

/** Товары на полке: пустой слот — ничего, не полностью — один товар, заполнен — два (с наложением). */
const SHELF_ROW_OFFSETS = { partial: [8], full: [8, 26] };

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
      if (object.slots) drawShelfGoods(ctx, assets, object, ts, cam, bottom);
    },
  };
}

function drawShelfGoods(ctx, assets, object, ts, cam, bottom) {
  object.slots.forEach((slot, i) => {
    const state = fillState(slot.count);
    if (state === 'empty' || !getProduct(slot.productId)) return;
    const goods = atlasSpriteSize(slot.productId, true);
    for (const offset of SHELF_ROW_OFFSETS[state]) {
      const gx = (object.col + i) * ts + (ts - goods.w) / 2 - cam.x;
      drawGoodsSprite(ctx, assets, slot.productId, gx, bottom - cam.y - offset - goods.h);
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

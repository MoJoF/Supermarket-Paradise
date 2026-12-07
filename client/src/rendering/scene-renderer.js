// Отрисовка сцены и игрока. Только отображает состояние, ничего не меняет.
// ВРЕМЕННО: цветные квадраты, прямоугольники и круги вместо спрайтов (графика — этап 15).

import { GAME_CONFIG } from '../core/config.js';
import { TILE } from '../game/world/tile-map.js';
import { computeCamera } from '../game/world/camera.js';
import { drawPixelText, fillPixelCircle } from './pixel-shapes.js';

const THEMES = {
  hall: { floorA: '#e6efe0', floorB: '#d8e4d0', wall: '#6b7a8f' },
  office: { floorA: '#d9b98a', floorB: '#cfae7e', wall: '#6e5a45' },
  warehouse: { floorA: '#b9bcc2', floorB: '#aeb1b8', wall: '#4f5560' },
};
const DOOR_COLOR = '#8a5a2b';
const SIDEWALK_A = '#c9c9c4';
const SIDEWALK_B = '#bdbdb8';
const ASPHALT_COLOR = '#4a4d55';
const ROAD_MARK_BASE = '#4a4d55';
const ROAD_MARK_DASH = '#e8d44d';

// ВРЕМЕННО: подпись сцены для отладки. Настоящий HUD — этап 12.
const SCENE_LABELS = { hall: 'ТОРГОВЫЙ ЗАЛ', office: 'КАБИНЕТ', warehouse: 'СКЛАД' };

export function renderScene(ctx, game, alpha) {
  const { width, height, tileSize: ts, characterHeight } = GAME_CONFIG;
  const scene = game.currentScene;
  const { map } = scene;
  const theme = THEMES[scene.id];
  const player = game.player;

  const px = player.prevX + (player.x - player.prevX) * alpha;
  const py = player.prevY + (player.y - player.prevY) * alpha;
  const cam = computeCamera(px, py - characterHeight / 2, width, height, map.cols * ts, map.rows * ts);

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  const col0 = Math.max(0, Math.floor(cam.x / ts));
  const col1 = Math.min(map.cols - 1, Math.floor((cam.x + width - 1) / ts));
  const row0 = Math.max(0, Math.floor(cam.y / ts));
  const row1 = Math.min(map.rows - 1, Math.floor((cam.y + height - 1) / ts));

  for (let row = row0; row <= row1; row += 1) {
    for (let col = col0; col <= col1; col += 1) {
      drawTile(ctx, map.kindAt(col, row), theme, col, row, col * ts - cam.x, row * ts - cam.y, ts);
    }
  }

  drawPlaceholderCharacter(ctx, Math.round(px) - cam.x, Math.round(py) - cam.y);
  drawPixelText(ctx, SCENE_LABELS[scene.id], 6, 6);
}

function drawTile(ctx, kind, theme, col, row, x, y, ts) {
  const alt = (col + row) % 2 === 0;
  switch (kind) {
    case TILE.WALL:
      ctx.fillStyle = theme.wall;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.DOOR:
      ctx.fillStyle = DOOR_COLOR;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.SIDEWALK:
      ctx.fillStyle = alt ? SIDEWALK_A : SIDEWALK_B;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.ASPHALT:
      ctx.fillStyle = ASPHALT_COLOR;
      ctx.fillRect(x, y, ts, ts);
      break;
    case TILE.ROAD_MARK:
      ctx.fillStyle = ROAD_MARK_BASE;
      ctx.fillRect(x, y, ts, ts);
      if (col % 2 === 0) {
        ctx.fillStyle = ROAD_MARK_DASH;
        ctx.fillRect(x + 4, y + ts / 2 - 2, ts - 8, 4);
      }
      break;
    default:
      ctx.fillStyle = alt ? theme.floorA : theme.floorB;
      ctx.fillRect(x, y, ts, ts);
  }
}

/** Заглушка персонажа 32×48: тело — прямоугольник, голова — круг. (x, y) — точка у ног. */
function drawPlaceholderCharacter(ctx, x, y) {
  ctx.fillStyle = '#2a3a8c';
  ctx.fillRect(x - 10, y - 26, 20, 26); // тело
  ctx.fillStyle = '#f0c8a0';
  fillPixelCircle(ctx, x, y - 36, 10); // голова
}

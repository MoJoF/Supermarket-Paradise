// Ходьба NPC (покупатели и сотрудники) по клеткам сцены: путь A* к одной из клеток-целей,
// движение от центра клетки к центру следующей. Нет пути — ждать и искать снова (docs/05 §4, docs/06 §8).
// Чистая логика без DOM и Canvas.
//
// Позиция NPC (x, y) — точка у ног, как у игрока. Состояние ходьбы — в agent.walk; сбросить его
// (agent.walk = null) — значит начать путь заново.

import { PLAYER_CONFIG } from '../../core/config.js';
import { facingFromVector } from '../player/walk-animation.js';
import { findPath } from '../customers/pathfinding.js';

/** Размер клетки, px (совпадает с GAME_CONFIG.tileSize). */
export const TILE_PX = 32;
/** Повторный поиск пути, если его нет, — раз в 1 с. ВРЕМЕННО: в docs «периодически». */
export const REPATH_SECONDS = 1;

const FOOT = PLAYER_CONFIG.footprintHeight;
const key = (col, row) => `${col},${row}`;

/** Поставить NPC в центр клетки без интерполяции. */
export function placeAt(agent, col, row) {
  agent.x = (col + 0.5) * TILE_PX;
  agent.y = (row + 0.5) * TILE_PX + FOOT / 2;
  agent.prevX = agent.x;
  agent.prevY = agent.y;
  agent.walk = null;
}

/** Клетка, в которой стоит NPC. */
export function tileOf(agent) {
  return { col: Math.floor(agent.x / TILE_PX), row: Math.floor((agent.y - FOOT / 2) / TILE_PX) };
}

/**
 * Шаг к одной из клеток goals. Путь ищется заново, если сменилась цель (routeId или клетки),
 * на пути появилось препятствие или пути не было (не чаще раза в REPATH_SECONDS).
 * @param {object} agent  { x, y, direction, isMoving, walkDistance, walk }
 * @param {(col: number, row: number) => boolean} passable
 * @param {{ col: number, row: number }[]} goals
 * @param {string} routeId  смена значения — новый путь даже к тем же клеткам
 * @param {number} speed  px в секунду
 * @returns {boolean} дошёл
 */
export function walkTo(agent, dt, passable, goals, routeId, speed) {
  const routeKey = `${routeId}|${goals.map((g) => key(g.col, g.row)).join(';')}`;
  if (agent.walk?.key !== routeKey) agent.walk = { key: routeKey, path: null, wait: 0 };
  const walk = agent.walk;
  if (walk.path && walk.path.length > 0 && !passable(walk.path[0].col, walk.path[0].row)) walk.path = null;
  if (!walk.path) {
    walk.wait -= dt;
    if (walk.wait > 0) return false;
    const here = tileOf(agent);
    const found = findPath(passable, here, goals);
    if (!found) {
      walk.wait = REPATH_SECONDS; // нет пути: ждать и искать снова
      return false;
    }
    // Сначала — в центр текущей клетки, потом по клеткам.
    walk.path = [here, ...found];
  }
  let budget = speed * dt;
  while (budget > 0 && walk.path.length > 0) {
    const next = walk.path[0];
    const tx = (next.col + 0.5) * TILE_PX;
    const ty = (next.row + 0.5) * TILE_PX + FOOT / 2;
    const dx = tx - agent.x;
    const dy = ty - agent.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= budget) {
      agent.x = tx;
      agent.y = ty;
      budget -= dist;
      walk.path.shift();
      if (dist > 0) {
        agent.isMoving = true;
        agent.walkDistance += dist;
        agent.direction = facingFromVector({ x: dx, y: dy }, agent.direction);
      }
    } else {
      agent.x += (dx / dist) * budget;
      agent.y += (dy / dist) * budget;
      agent.isMoving = true;
      agent.walkDistance += budget;
      agent.direction = facingFromVector({ x: dx, y: dy }, agent.direction);
      budget = 0;
    }
  }
  return walk.path.length === 0;
}

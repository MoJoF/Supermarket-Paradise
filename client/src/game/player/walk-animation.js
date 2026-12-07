// Анимация ходьбы: чистые функции. Кадры в листах: 0 и 2 — шаги, 1 — стойка.
// Цикл: стойка, шаг, стойка, шаг (1, 0, 1, 2).

import { WALK_STEP_LENGTH } from '../../core/config.js';

export const WALK_CYCLE = Object.freeze([1, 0, 1, 2]);
export const IDLE_FRAME = 1;

/**
 * Кадр по пройденному пути. Привязка к расстоянию, а не ко времени:
 * анимация не идёт, пока персонаж упирается в стену, и детерминирована
 * (подходит для синхронизации по сети).
 */
export function walkFrame(walkDistance, isMoving) {
  if (!isMoving) return IDLE_FRAME;
  return WALK_CYCLE[Math.floor(walkDistance / WALK_STEP_LENGTH) % WALK_CYCLE.length];
}

/**
 * Направление взгляда по вектору движения. Побеждает ось с большей длиной;
 * при равенстве (клавиатурная диагональ) побеждает горизонталь.
 * Нулевой вектор оставляет прежнее направление.
 */
export function facingFromVector(move, previous) {
  if (move.x === 0 && move.y === 0) return previous;
  if (Math.abs(move.x) >= Math.abs(move.y)) return move.x > 0 ? 'right' : 'left';
  return move.y > 0 ? 'down' : 'up';
}

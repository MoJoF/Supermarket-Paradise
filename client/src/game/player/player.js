// Игрок (этап 2–3: перемещение, направление, анимация ходьбы, переходы между сценами).
// Позиция (x, y) — точка у ног, по центру спрайта.
// Физическая область — прямоугольник footprintWidth × footprintHeight над этой точкой.

import { TILE } from '../world/tile-map.js';
import { findDoor } from '../world/scenes.js';
import { moveBox } from '../world/collision.js';
import { facingFromVector } from './walk-animation.js';

export class Player {
  /**
   * @param {object} options
   * @param {string} options.sceneId
   * @param {number} options.x
   * @param {number} options.y
   * @param {{ speed: number, footprintWidth: number, footprintHeight: number }} options.config
   * @param {number} options.tileSize
   * @param {{ sheet: 'male'|'female', index: number }} [options.skin]
   */
  constructor({ sceneId, x, y, config, tileSize, skin = { sheet: 'male', index: 0 } }) {
    this.sceneId = sceneId;
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.config = config;
    this.tileSize = tileSize;
    this.skin = skin;
    /** 'down' | 'left' | 'up' | 'right' */
    this.direction = 'down';
    /** Сдвинулся ли игрок на последнем шаге (упор в стену не считается). */
    this.isMoving = false;
    /** Пройденный путь, px; определяет кадр анимации ходьбы. */
    this.walkDistance = 0;
  }

  /** Ставит игрока в центр клетки сцены без интерполяции. */
  placeAtTile(sceneId, col, row) {
    const ts = this.tileSize;
    this.sceneId = sceneId;
    this.x = (col + 0.5) * ts;
    // Центр физической области совпадает с центром клетки.
    this.y = (row + 0.5) * ts + this.config.footprintHeight / 2;
    this.prevX = this.x;
    this.prevY = this.y;
  }

  /**
   * @param {number} dt  секунды
   * @param {{ x: number, y: number }} move  вектор намерения, компоненты -1..1
   * @param {Map<string, { map: import('../world/tile-map.js').TileMap, doors: object[] }>} scenes
   */
  update(dt, move, scenes) {
    this.prevX = this.x;
    this.prevY = this.y;
    this.isMoving = false;

    const length = Math.hypot(move.x, move.y);
    if (length > 0) {
      // Игрок смотрит туда, куда хочет идти, даже если упёрся в стену.
      this.direction = facingFromVector(move, this.direction);

      // Диагональ не быстрее прямого движения; скорость постоянная.
      const step = this.config.speed * dt;
      const { footprintWidth: w, footprintHeight: h } = this.config;
      const box = { x: this.x - w / 2, y: this.y - h, w, h };
      const moved = moveBox(
        scenes.get(this.sceneId).map,
        this.tileSize,
        box,
        (move.x / length) * step,
        (move.y / length) * step,
      );
      const newX = moved.x + w / 2;
      const newY = moved.y + h;
      const travelled = Math.hypot(newX - this.x, newY - this.y);
      if (travelled > 1e-6) {
        this.isMoving = true;
        this.walkDistance += travelled;
      }
      this.x = newX;
      this.y = newY;
    }

    this.#checkDoor(scenes);
  }

  #checkDoor(scenes) {
    const scene = scenes.get(this.sceneId);
    const ts = this.tileSize;
    const col = Math.floor(this.x / ts);
    const row = Math.floor((this.y - this.config.footprintHeight / 2) / ts);
    if (scene.map.kindAt(col, row) !== TILE.DOOR) return;

    const door = findDoor(scene, col, row);
    if (door) this.placeAtTile(door.toScene, door.spawnCol, door.spawnRow);
  }
}

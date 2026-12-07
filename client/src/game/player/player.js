// Игрок (этап 2: только перемещение и переходы между сценами).
// Позиция (x, y) — точка у ног, по центру спрайта 32×48.
// Физическая область — прямоугольник footprintWidth × footprintHeight над этой точкой.

import { TILE } from '../world/tile-map.js';
import { findDoor } from '../world/scenes.js';
import { moveBox } from '../world/collision.js';

export class Player {
  /**
   * @param {object} options
   * @param {string} options.sceneId
   * @param {number} options.x
   * @param {number} options.y
   * @param {{ speed: number, footprintWidth: number, footprintHeight: number }} options.config
   * @param {number} options.tileSize
   */
  constructor({ sceneId, x, y, config, tileSize }) {
    this.sceneId = sceneId;
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.config = config;
    this.tileSize = tileSize;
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

    const length = Math.hypot(move.x, move.y);
    if (length > 0) {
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
      this.x = moved.x + w / 2;
      this.y = moved.y + h;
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

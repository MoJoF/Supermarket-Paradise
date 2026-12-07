// Корневой объект игрового состояния. Не знает про DOM и Canvas.

import { GAME_CONFIG, PLAYER_CONFIG } from '../core/config.js';
import { createScenes, SCENE_ID } from './world/scenes.js';
import { Player } from './player/player.js';

export class Game {
  constructor() {
    this.scenes = createScenes();
    this.player = new Player({
      sceneId: SCENE_ID.OFFICE,
      x: 0,
      y: 0,
      config: PLAYER_CONFIG,
      tileSize: GAME_CONFIG.tileSize,
    });
    // Новая игра начинается в кабинете (docs/04 §1: «Игрок находится в кабинете»).
    this.player.placeAtTile(SCENE_ID.OFFICE, 4, 4);
  }

  get currentScene() {
    return this.scenes.get(this.player.sceneId);
  }

  /** @param {number} dt секунды  @param {{x:number,y:number}} move */
  update(dt, move) {
    this.player.update(dt, move, this.scenes);
  }
}

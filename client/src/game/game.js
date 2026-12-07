// Корневой объект игрового состояния. Не знает про DOM и Canvas.

import { GAME_CONFIG, PLAYER_CONFIG } from '../core/config.js';
import { createScenes, SCENE_ID } from './world/scenes.js';
import { ObjectIdGenerator } from './world/world-objects.js';
import { Player } from './player/player.js';
import { InteractionController } from './interaction/interaction-controller.js';

/** Намерение игрока, в котором есть только движение (для тестов и простых вызовов). */
export const moveIntent = (move) => ({ move, interactPressed: false, interactHeld: false, switchDir: 0 });

export class Game {
  constructor() {
    /** Генератор постоянных ID объектов; его счётчик сохраняется вместе с миром. */
    this.objectIds = new ObjectIdGenerator();
    this.scenes = createScenes(this.objectIds);
    this.player = new Player({
      sceneId: SCENE_ID.OFFICE,
      x: 0,
      y: 0,
      config: PLAYER_CONFIG,
      tileSize: GAME_CONFIG.tileSize,
    });
    // Новая игра начинается в кабинете (docs/04 §1: «Игрок находится в кабинете»).
    this.player.placeAtTile(SCENE_ID.OFFICE, 4, 6);
    this.interaction = new InteractionController();
    /** Цели взаимодействия всех сцен. Пока пусто: объекты появятся на этапе 5. */
    this.targets = [];
    /** Последнее событие взаимодействия (для отладки; обработка — этап 5). */
    this.lastInteractionEvent = null;
  }

  get currentScene() {
    return this.scenes.get(this.player.sceneId);
  }

  /**
   * @param {number} dt секунды
   * @param {{ move: {x:number,y:number}, interactPressed: boolean, interactHeld: boolean, switchDir: number }} intent
   * @returns {object[]} события взаимодействия
   */
  update(dt, intent) {
    // Во время действия с удержанием игрок неподвижен (docs/08 §7).
    const move = this.interaction.isHolding ? { x: 0, y: 0 } : intent.move;
    this.player.update(dt, move, this.scenes);

    const events = this.interaction.update({
      dt,
      player: {
        x: this.player.x,
        y: this.player.y,
        sceneId: this.player.sceneId,
        isMoving: this.player.isMoving,
        footprintHeight: this.player.config.footprintHeight,
      },
      scene: this.currentScene,
      tileSize: GAME_CONFIG.tileSize,
      targets: this.targets,
      intent: { pressed: intent.interactPressed, held: intent.interactHeld, switchDir: intent.switchDir },
    });
    if (events.length > 0) this.lastInteractionEvent = events[events.length - 1];
    return events;
  }
}

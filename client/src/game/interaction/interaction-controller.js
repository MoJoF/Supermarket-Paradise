// Универсальная система взаимодействия (этап 4, docs/08 §1, §5, §6).
// Хранит выбранную цель и удержание. Не знает про DOM, Canvas и конкретные объекты.
// Результат действий — события; их обрабатывает игровая логика (этапы 5+).
//
// Клиентский вариант до появления сервера (ADR: клиент не считает действие успешным сам).
// Когда появится сервер, события 'interact' станут запросами, а подтверждение придёт обратно.

import { findTargets } from './targets.js';

/** Сколько секунд показывается сообщение о причине отказа. ВРЕМЕННО, в docs не задано. */
export const MESSAGE_SECONDS = 2;

export class InteractionController {
  constructor() {
    this.sceneId = null;
    /** Цели в радиусе, ближайшая первой. */
    this.candidates = [];
    this.selected = null;
    /** @type {{ target: object, progress: number } | null} */
    this.hold = null;
    /** @type {{ text: string, remaining: number } | null} */
    this.message = null;
    this.requireRelease = false;
  }

  get isHolding() {
    return this.hold !== null;
  }

  /** Подсказка и рамка показываются только для доступной цели (docs/08 §5). */
  get hintTarget() {
    return this.selected?.available ? this.selected : null;
  }

  /**
   * @param {object} frame
   * @param {number} frame.dt  секунды
   * @param {{ x:number, y:number, sceneId:string, isMoving:boolean, footprintHeight:number }} frame.player
   * @param {{ id: string, map: object }} frame.scene
   * @param {number} frame.tileSize
   * @param {object[]} frame.targets
   * @param {{ pressed: boolean, held: boolean, switchDir: number }} frame.intent
   * @returns {{ type: 'interact' | 'cancel', targetId: string }[]}
   */
  update({ dt, player, scene, tileSize, targets, intent }) {
    const events = [];

    // Смена сцены сбрасывает выбор и прерывает действие (docs/08 §14).
    if (this.sceneId !== scene.id) {
      if (this.hold) events.push({ type: 'cancel', targetId: this.hold.target.id });
      this.sceneId = scene.id;
      this.selected = null;
      this.hold = null;
    }

    if (this.message) {
      this.message.remaining -= dt;
      if (this.message.remaining <= 0) this.message = null;
    }

    this.candidates = findTargets({
      px: player.x,
      py: player.y - player.footprintHeight / 2,
      sceneId: scene.id,
      map: scene.map,
      tileSize,
      targets,
    });

    if (this.hold) {
      this.#updateHold(dt, intent, events);
      return events;
    }

    if (!intent.held) this.requireRelease = false;

    const switched = this.#updateSelection(player, intent.switchDir);

    if (intent.pressed && !this.requireRelease) {
      // Одновременное переключение и нажатие E игнорируются (docs/08 §6).
      // Нажатие E во время движения тоже игнорируется.
      if (!switched && !player.isMoving) this.#press(events);
    }
    return events;
  }

  #updateSelection(player, switchDir) {
    const ids = this.candidates.map((t) => t.id);
    const currentIndex = this.selected ? ids.indexOf(this.selected.id) : -1;

    if (currentIndex === -1 || player.isMoving) {
      // Цель исчезла или игрок идёт: выбирается ближайшая актуальная (docs/08 §5).
      this.selected = this.candidates[0] ?? null;
      return false;
    }

    // Объект мог измениться (доступность): берём свежую ссылку.
    this.selected = this.candidates[currentIndex];

    // Переключение циклическое; при единственной цели ничего не меняет.
    if (switchDir !== 0 && this.candidates.length > 1) {
      const n = this.candidates.length;
      this.selected = this.candidates[(currentIndex + (switchDir > 0 ? 1 : -1) + n) % n];
      return true;
    }
    return false;
  }

  #press(events) {
    const target = this.selected;
    if (!target) return;
    if (!target.available) {
      // Причина недоступности показывается только после нажатия (docs/08 §5).
      this.message = { text: target.unavailableReason || 'Недоступно', remaining: MESSAGE_SECONDS };
      return;
    }
    if (target.holdSeconds > 0) {
      this.hold = { target, progress: 0 };
      return;
    }
    events.push({ type: 'interact', targetId: target.id });
  }

  #updateHold(dt, intent, events) {
    const { target } = this.hold;
    const stillValid = this.candidates.some((t) => t.id === target.id && t.available);
    // Отпускание кнопки или потеря цели отменяет действие, прогресс сбрасывается (docs/08 §6).
    if (!intent.held || !stillValid) {
      events.push({ type: 'cancel', targetId: target.id });
      this.hold = null;
      return;
    }
    this.hold.progress += dt / target.holdSeconds;
    if (this.hold.progress >= 1) {
      events.push({ type: 'interact', targetId: target.id });
      this.hold = null;
      this.requireRelease = true; // не начинать заново, пока кнопка не отпущена
    }
  }
}

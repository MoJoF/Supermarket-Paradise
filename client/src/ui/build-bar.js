// Панель режима строительства поверх игры (этап 11а): что выбрано, цена, причина отказа
// и кнопки «Отменить», «Повторить», «Продать», «Готово» — для мыши и касания (клавиши: Z, X, R, Q).

import { EQUIPMENT_TYPES } from '../game/world/equipment-catalog.js';
import { BUILD_SCENE_NAMES, EQUIPMENT_NAMES, objectAt, previewAt, sellCheck } from '../game/building/build-mode.js';
import { formatMoney } from '../rendering/hud.js';

export class BuildBar {
  /**
   * @param {HTMLElement} root  #build-bar
   * @param {HTMLCanvasElement} canvas  панель — по верхнему краю холста
   */
  constructor(root, canvas) {
    this.root = root;
    this.canvas = canvas;
    this.text = root.querySelector('#build-text');
    this.reason = root.querySelector('#build-reason');
    this.buttons = Object.fromEntries([...root.querySelectorAll('button[data-build]')].map((b) => [b.dataset.build, b]));
    /** Нажатия кнопок, ещё не переданные игре. */
    this.pressed = new Set();
    for (const [name, button] of Object.entries(this.buttons)) {
      button.addEventListener('click', () => this.pressed.add(name));
    }
  }

  /** true один раз на нажатие кнопки панели. */
  consume(name) {
    return this.pressed.delete(name);
  }

  /** @param {{interact:string, drop:string, take:string}} [keys]  подписи кнопок устройства */
  update(game, keys = { interact: 'E', drop: 'Q', take: 'R' }) {
    const build = game.build;
    this.root.hidden = !build;
    if (!build) {
      this.pressed.clear();
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    // Под верхней строкой HUD (баланс, день, время): 28 px холста из 360.
    Object.assign(this.root.style, { left: `${rect.left}px`, top: `${rect.top + (rect.height * 28) / 360}px`, width: `${rect.width}px` });

    const scene = game.scenes.get(build.sceneId);
    const preview = previewAt(game, build);
    let text;
    if (build.typeId) {
      text = `${EQUIPMENT_NAMES[build.typeId]} ${formatMoney(EQUIPMENT_TYPES[build.typeId].cost * 100)} — ${keys.interact} поставить`;
    } else if (build.held) {
      text = `${EQUIPMENT_NAMES[build.held.typeId] ?? ''}: ${keys.interact} поставить, ${keys.drop} отменить`;
    } else {
      const object = objectAt(scene, build.cursor.col, build.cursor.row);
      const sell = sellCheck(game, build);
      text = object
        ? `${EQUIPMENT_NAMES[object.type] ?? ''}: ${keys.interact} взять${sell.ok ? `, ${keys.take} продать +${formatMoney(sell.refund * 100)}` : ''}`
        : 'Наведите на объект';
    }
    this.text.textContent = `${BUILD_SCENE_NAMES[build.sceneId]}. ${text}`;
    this.reason.textContent = build.message || (preview.ok ? '' : preview.reason ?? '');
    this.buttons.undo.disabled = build.undoStack.length === 0;
    this.buttons.redo.disabled = build.redoStack.length === 0;
    this.buttons.sell.hidden = Boolean(build.typeId || build.held);
    this.buttons.done.textContent = build.held ? 'Отмена' : 'Готово';
  }
}

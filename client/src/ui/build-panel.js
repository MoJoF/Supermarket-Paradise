// Вкладка компьютера «Строительство» (этап 11а, пользователь 2026-12-07): выбрать зал или склад,
// затем «Купить и поставить» (каталог с ценами) или «Переставить / продать». Компьютер скрывается,
// дальше — режим строительства на сцене. Простой вариант до интерфейса этапа 12.

import { EQUIPMENT_TYPES } from '../game/world/equipment-catalog.js';
import { BUILD_CATALOG, BUILD_SCENES, BUILD_SCENE_NAMES, EQUIPMENT_NAMES } from '../game/building/build-mode.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml as escape, holdRenderWhilePressed } from './html.js';

export class BuildPanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.game = null;
    this.sceneId = 'hall';
    this.message = '';
    this.renderedKey = '';
    holdRenderWhilePressed(root);
    root.addEventListener('click', (event) => this.#onClick(event));
  }

  #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const { action, scene, type } = button.dataset;
    if (action === 'scene') this.sceneId = scene;
    if (action === 'buy' || action === 'edit') {
      const result = game.enterBuild(this.sceneId, action === 'buy' ? type : null);
      this.message = result.ok ? '' : result.reason;
    }
    this.renderedKey = '';
  }

  update(game) {
    this.game = game;
    const key = JSON.stringify([this.sceneId, this.message, game.balanceCents]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #html(game) {
    const scenes = BUILD_SCENES.map(
      (id) => `<button type="button" data-action="scene" data-scene="${id}" class="${id === this.sceneId ? 'build-scene active' : 'build-scene'}">${escape(BUILD_SCENE_NAMES[id])}</button>`,
    ).join(' ');
    const rows = BUILD_CATALOG[this.sceneId].map((typeId) => {
      const type = EQUIPMENT_TYPES[typeId];
      const price = type.cost * 100;
      const afford = game.ledger.canAfford(price);
      return `<tr>
        <td>${escape(EQUIPMENT_NAMES[typeId] ?? typeId)}</td>
        <td>${type.cols}×${type.rows}</td>
        <td>${formatMoney(price)}</td>
        <td>${afford ? `<button type="button" data-action="buy" data-type="${typeId}">Купить и поставить</button>` : '<span class="staff-dim">Не хватает денег</span>'}</td>
      </tr>`;
    }).join('');
    return `
      <p>${scenes}</p>
      <h3>Купить</h3>
      <table class="panel-table">${rows}</table>
      <p><button type="button" data-action="edit">Переставить / продать</button></p>
      <p class="staff-dim">Курсор — мышь, стрелки / WASD, стик, касание. E — поставить / взять, R — продать пустой (75%),
        Q — отменить перенос / выйти, Z — отменить, X — повторить (геймпад: Y, X, B, LB, RB).</p>
      <p class="staff-message" role="status">${escape(this.message)}</p>`;
  }
}

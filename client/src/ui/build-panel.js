// Вкладка компьютера «Строительство» (этап 11а, пользователь 2026-12-07): выбрать зал или склад,
// затем «Купить и поставить» (каталог с ценами) или «Переставить / продать». Компьютер скрывается,
// дальше — режим строительства на сцене. Простой вариант до интерфейса этапа 12.

import { EQUIPMENT_TYPES } from '../game/world/equipment-catalog.js';
import { BUILD_CATALOG, BUILD_SCENES, BUILD_SCENE_NAMES, EQUIPMENT_NAMES } from '../game/building/build-mode.js';
import { EXPANSION_COST_CENTS, EXPANSION_ROWS } from '../game/building/expansion.js';
import { TILE } from '../game/world/tile-map.js';
import { formatMoney } from '../rendering/hud.js';

/** Размер пола помещения: ширина — по нижнему ряду пола (без проёмов выходов), высота — ряды с полом. */
function floorSize(map) {
  const floorIn = (row) => {
    let n = 0;
    for (let col = 0; col < map.cols; col += 1) if (map.kindAt(col, row) === TILE.FLOOR) n += 1;
    return n;
  };
  let rows = 0;
  for (let row = 0; row < map.rows; row += 1) if (floorIn(row) > 0) rows += 1;
  return { cols: floorIn(map.rows - 2), rows };
}
import { escapeHtml as escape, holdRenderWhilePressed } from './html.js';
import { sendCommand } from '../net/command-bus.js';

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

  async #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const { action, scene, type } = button.dataset;
    if (action === 'scene') this.sceneId = scene;
    if (action === 'expand') {
      const result = await sendCommand(game, 'expansion.buy', { sceneId: this.sceneId });
      const size = floorSize(game.scenes.get(this.sceneId).map);
      this.message = result.ok
        ? `${BUILD_SCENE_NAMES[this.sceneId]} расширен: пол ${size.cols}×${size.rows}. Аренда теперь ${formatMoney(game.rentCents)} в день.`
        : result.reason;
    }
    if (action === 'buy' || action === 'edit') {
      const result = await sendCommand(game, 'build.enter', { sceneId: this.sceneId, typeId: action === 'buy' ? type : null });
      this.message = result.ok ? '' : result.reason;
    }
    this.renderedKey = '';
  }

  update(game) {
    this.game = game;
    const key = JSON.stringify([this.sceneId, this.message, game.balanceCents, game.expansions]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #expansionHtml(game) {
    const size = floorSize(game.scenes.get(this.sceneId).map);
    const afford = game.ledger.canAfford(EXPANSION_COST_CENTS);
    const done = game.expansionsBy[this.sceneId];
    return `
      <h3>Расширение</h3>
      <p>Пол ${size.cols}×${size.rows}${done ? `, расширений: ${done}` : ''}. Вниз на ${EXPANSION_ROWS} ряда — ${formatMoney(EXPANSION_COST_CENTS)},
        аренда +$40 в день (сейчас ${formatMoney(game.rentCents)}).
        ${afford ? '<button type="button" data-action="expand">Расширить</button>' : '<span class="staff-dim">Не хватает денег</span>'}</p>`;
  }

  #html(game) {
    const scenes = BUILD_SCENES.map(
      (id) => `<button type="button" data-action="scene" data-scene="${id}" class="${id === this.sceneId ? 'build-scene active' : 'build-scene'}" aria-pressed="${id === this.sceneId}">${escape(BUILD_SCENE_NAMES[id])}</button>`,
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
      ${this.#expansionHtml(game)}
      <p class="staff-dim">Курсор — мышь, стрелки / WASD, стик, касание. E — поставить / взять, R — продать пустой (75%),
        Q — отменить перенос / выйти, Z — отменить, X — повторить (геймпад по умолчанию: A, X, B, LB, RB).</p>
      <p class="staff-message" role="status">${escape(this.message)}</p>`;
  }
}

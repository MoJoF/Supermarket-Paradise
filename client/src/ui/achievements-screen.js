// Раздел «Достижения» в меню паузы (docs/12 §5–6; список утверждён пользователем 2026-12-07).
//
//   Две вкладки: «Полученные» и «Незавершённые»; сверху — «N% завершено» (по карточкам, каждая ступень —
//   отдельная карточка). Карточка: иконка, название, описание, шкала прогресса без чисел.
//   Полученные — яркая иконка и цветная рамка. Редкости нет.
//   Управление как в настройках: пункты — стрелки / крестовина, вкладки — LB / RB, назад — B / Esc / X.
// ВРЕМЕННО: иконка — простой пиксельный кубок одного вида (текстур достижений нет).

import { CARDS, cardProgress } from '../game/achievements/achievements.js';
import { ensureFocus, focusItemAt, focusedIndex } from './menu-navigation.js';

const TABS = [
  ['earned', 'Полученные'],
  ['open', 'Незавершённые'],
];

const escape = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** Пиксельный кубок 8×8 (SVG без сглаживания). */
function trophy(earned) {
  const gold = earned ? '#f5d76e' : '#5b6b70';
  const dark = earned ? '#b8902e' : '#3b464d';
  return `<svg class="ach-icon" viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <rect x="1" y="0" width="6" height="1" fill="${gold}"/>
    <rect x="0" y="1" width="1" height="2" fill="${dark}"/><rect x="7" y="1" width="1" height="2" fill="${dark}"/>
    <rect x="1" y="1" width="6" height="3" fill="${gold}"/>
    <rect x="2" y="4" width="4" height="1" fill="${dark}"/>
    <rect x="3" y="5" width="2" height="1" fill="${gold}"/>
    <rect x="2" y="6" width="4" height="2" fill="${dark}"/>
  </svg>`;
}

export class AchievementsScreen {
  /**
   * @param {HTMLElement} root  #achievements-screen
   * @param {{ game: import('../game/game.js').Game, onBack?: () => void }} options
   */
  constructor(root, { game, onBack = () => {} }) {
    this.root = root;
    this.game = game;
    this.onBack = onBack;
    this.tab = 'earned';
    this.renderedKey = '';
    root.addEventListener('click', (event) => {
      const key = event.target.closest('[data-key]')?.dataset.key;
      if (!key) return;
      if (key === 'close') this.onBack();
      else if (key.startsWith('tab:')) this.#setTab(key.slice(4));
    });
  }

  get visible() {
    return !this.root.hidden;
  }

  show() {
    // Есть полученные — сначала они; иначе сразу «Незавершённые».
    this.tab = this.game.achievements.earned.size > 0 ? 'earned' : 'open';
    this.root.hidden = false;
    this.renderedKey = '';
    this.update(true);
  }

  hide() {
    this.root.hidden = true;
  }

  back() {
    this.onBack();
  }

  /** Соседняя вкладка (LB / RB). */
  switchTab(dir) {
    const ids = TABS.map(([id]) => id);
    this.#setTab(ids[(((ids.indexOf(this.tab) + dir) % ids.length) + ids.length) % ids.length]);
  }

  #setTab(id) {
    this.tab = id;
    this.renderedKey = '';
    this.update(true);
  }

  /** Каждый кадр, пока раздел открыт: перерисовка при новых карточках или изменении прогресса. */
  update(focusFirst = false) {
    if (!this.visible) return;
    const game = this.game;
    const earned = game.achievements.earned;
    const cards = CARDS.filter((card) => earned.has(card.id) === (this.tab === 'earned'));
    // Прогресс — с шагом в 1%: чаще перерисовывать незачем.
    const key = JSON.stringify([this.tab, earned.size, cards.map((card) => Math.floor(cardProgress(card, game) * 100))]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    const focused = focusedIndex(this.root);
    this.root.innerHTML = this.#html(cards);
    if (focusFirst || focused < 0) ensureFocus(this.root);
    else focusItemAt(this.root, focused);
  }

  #html(cards) {
    const game = this.game;
    const earned = game.achievements.earned;
    const tabs = TABS.map(([id, text]) => `<button type="button" class="settings-tab${id === this.tab ? ' active' : ''}" data-key="tab:${id}" aria-selected="${id === this.tab}">${text}</button>`).join('');
    const list = cards.map((card) => {
      const done = earned.has(card.id);
      const fill = Math.floor(cardProgress(card, game) * 100);
      // Карточка — кнопка без действия: на неё можно перейти стрелками / крестовиной, список прокручивается.
      return `<button type="button" class="ach-card${done ? ' earned' : ''}">
        ${trophy(done)}
        <span class="ach-text">
          <span class="ach-name">${escape(card.name)}</span>
          <span class="ach-desc">${escape(card.description)}</span>
          <span class="ach-bar"><span style="width:${fill}%"></span></span>
        </span>
      </button>`;
    }).join('');
    const empty = this.tab === 'earned' ? 'Пока нет полученных достижений.' : 'Все достижения получены!';
    return `
      <div class="menu-panel settings-panel">
        <div class="settings-header">
          <span class="menu-title">Достижения</span>
          <div class="settings-tabs" role="tablist" data-nav-skip>${tabs}</div>
          <button type="button" class="menu-close" data-key="close" aria-label="Назад" data-nav-skip>X</button>
        </div>
        <div class="settings-body">
          <p class="ach-percent">${game.achievements.percent}% завершено</p>
          ${list || `<p class="settings-note">${empty}</p>`}
        </div>
      </div>`;
  }
}

// Экран загрузки (этап 17б; решения пользователя S17б-1а, 2а, 4а): разметка — в index.html (видна сразу,
// до загрузки кода), вид — как главное меню. Полоса прогресса и подпись шага:
//   «Код игры» → «Шрифт» → «Текстуры k/N». Каждый шаг — один файл (код целиком — один шаг).
// Файл, который не загрузился (шрифт, лист текстур), тоже завершает шаг: игра рисует заглушку
// (ASSET_PIPELINE §15). Ошибку загрузки кода и отсчёт времени ведёт loading-boot.js.

export class LoadingProgress {
  /** @param {number} sheets  сколько листов текстур */
  constructor(sheets) {
    this.sheets = sheets;
    this.code = false;
    this.font = false;
    this.sheetsDone = 0;
  }

  get total() {
    return 2 + this.sheets;
  }

  get done() {
    return (this.code ? 1 : 0) + (this.font ? 1 : 0) + Math.min(this.sheetsDone, this.sheets);
  }

  /** 0…1 */
  get fraction() {
    return this.total > 0 ? this.done / this.total : 1;
  }

  /** Шаг, который сейчас загружается. Шрифт и текстуры грузятся одновременно — сначала показывается шрифт. */
  get label() {
    if (!this.code) return 'Код игры';
    if (!this.font) return 'Шрифт';
    return `Текстуры ${Math.min(this.sheetsDone + 1, this.sheets)}/${this.sheets}`;
  }
}

export class LoadingScreen {
  /**
   * Создаётся, когда код игры уже загружен (из main.js): шаг «Код игры» сразу завершён.
   * @param {HTMLElement|null} root  #loading-screen
   * @param {{ sheets: number, win?: { spLoadingTimer?: unknown, spLoadingFail?: () => void },
   *   clearTimer?: (id: unknown) => void }} options
   */
  constructor(root, { sheets, win = globalThis, clearTimer = (id) => clearTimeout(id) }) {
    this.root = root;
    this.win = win;
    this.clearTimer = clearTimer;
    this.progress = new LoadingProgress(sheets);
    this.progress.code = true;
    this.render();
  }

  get isOpen() {
    return Boolean(this.root && !this.root.hidden);
  }

  fontLoaded() {
    this.progress.font = true;
    this.render();
  }

  sheetLoaded() {
    this.progress.sheetsDone += 1;
    this.render();
  }

  /** Игра не запустилась: «Не удалось загрузить игру» и «Повторить». */
  fail() {
    const error = this.root?.querySelector('#loading-error');
    if (error) error.hidden = false;
  }

  /** Загрузка закончена: экран скрывается, отсчёт времени loading-boot.js больше не нужен. */
  finish() {
    if (this.win.spLoadingTimer !== undefined) this.clearTimer(this.win.spLoadingTimer);
    this.win.spLoadingTimer = undefined;
    if (this.root) this.root.hidden = true;
  }

  render() {
    if (!this.root) return;
    const fill = this.root.querySelector('.loading-fill');
    const step = this.root.querySelector('.loading-step');
    const bar = this.root.querySelector('.loading-bar');
    const percent = Math.round(this.progress.fraction * 100);
    if (fill) fill.style.width = `${percent}%`;
    if (step) step.textContent = this.progress.label;
    bar?.setAttribute?.('aria-valuenow', String(percent));
  }
}

// Мышь и касание по игровому полю (решение пользователя 2026-12-07):
//   мышь — навёл на полку стеллажа → она выбрана; клик левой кнопкой — то же, что E
//          (удержание кнопки мыши — то же, что удержание E);
//   касание — выбрать полку, действие — кнопкой взаимодействия.
// Модуль только переводит координаты в пиксели холста; какую полку указали, решает рендерер.

export class PointerInput {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ width: number, height: number }} size  внутреннее разрешение холста
   */
  constructor(canvas, size) {
    this.canvas = canvas;
    this.size = size;
    /** @type {{ x: number, y: number, click: boolean } | null} */
    this.pending = null;
    this.buttonDown = false;
    this.holding = false;

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.#point(e, false);
    });
    canvas.addEventListener('pointerdown', (e) => {
      const mouse = e.pointerType === 'mouse';
      if (mouse && e.button !== 0) return;
      if (mouse) this.buttonDown = true;
      this.#point(e, mouse);
    });
    const release = (e) => {
      if (e.pointerType !== 'mouse') return;
      this.buttonDown = false;
      this.holding = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
  }

  #point(e, click) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((e.clientX - rect.left) * this.size.width) / rect.width;
    const y = ((e.clientY - rect.top) * this.size.height) / rect.height;
    // Клик не теряется, если после него мышь сдвинулась до шага симуляции.
    this.pending = { x, y, click: click || Boolean(this.pending?.click) };
  }

  /** Последнее указание с прошлого вызова (координаты холста) или null. */
  consume() {
    const p = this.pending;
    this.pending = null;
    return p;
  }

  /** Клик попал в полку: удержание кнопки мыши считается удержанием E, пока кнопка зажата. */
  startHolding() {
    if (this.buttonDown) this.holding = true;
  }

  isHeld() {
    return this.holding && this.buttonDown;
  }
}

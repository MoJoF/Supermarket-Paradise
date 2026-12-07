// Мышь и касание по игровому полю (решение пользователя 2026-12-07):
//   мышь — навёл на полку стеллажа → она выбрана; клик левой кнопкой — то же, что E
//          (удержание кнопки мыши — то же, что удержание E);
//          правая кнопка — «забрать» (как R): выбирает полку под курсором и забирает, пока зажата
//          (решение пользователя 2026-12-07, вопрос N6);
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
    /** @type {{ x: number, y: number, click: boolean, take: boolean } | null} */
    this.pending = null;
    this.buttonDown = false;
    this.holding = false;
    this.takeDown = false;
    this.takeHolding = false;

    // Правая кнопка — игровое действие, контекстное меню браузера над полем не нужно.
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.#point(e, false, false);
    });
    canvas.addEventListener('pointerdown', (e) => {
      const mouse = e.pointerType === 'mouse';
      if (mouse && e.button === 2) {
        this.takeDown = true;
        this.#point(e, false, true);
        return;
      }
      if (mouse && e.button !== 0) return;
      if (mouse) this.buttonDown = true;
      this.#point(e, mouse, false);
    });
    const release = (e) => {
      if (e.pointerType !== 'mouse') return;
      // pointercancel отпускает обе кнопки; pointerup — ту, что отпустили.
      if (e.type === 'pointercancel' || e.button === 0) {
        this.buttonDown = false;
        this.holding = false;
      }
      if (e.type === 'pointercancel' || e.button === 2) {
        this.takeDown = false;
        this.takeHolding = false;
      }
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
  }

  #point(e, click, take) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((e.clientX - rect.left) * this.size.width) / rect.width;
    const y = ((e.clientY - rect.top) * this.size.height) / rect.height;
    // Клик не теряется, если после него мышь сдвинулась до шага симуляции.
    this.pending = { x, y, click: click || Boolean(this.pending?.click), take: take || Boolean(this.pending?.take) };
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

  /** Правый клик попал в полку: «забрать» продолжается, пока правая кнопка зажата. */
  startTakeHolding() {
    if (this.takeDown) this.takeHolding = true;
  }

  isTakeHeld() {
    return this.takeHolding && this.takeDown;
  }
}

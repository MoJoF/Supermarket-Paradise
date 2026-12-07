// Холст игрового мира: фиксированное внутреннее разрешение + масштаб через CSS.

import { computeCanvasScale } from './canvas-scale.js';

export class CanvasView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ width: number, height: number }} size  внутреннее разрешение
   */
  constructor(canvas, size) {
    this.canvas = canvas;
    this.width = size.width;
    this.height = size.height;

    canvas.width = this.width;
    canvas.height = this.height;

    // alpha:false включает LCD-сглаживание текста (цветная окантовка), поэтому оставляем прозрачный холст.
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available');
    this.ctx = ctx;
    this.#disableSmoothing();

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const { cssWidth, cssHeight } = computeCanvasScale(
      window.innerWidth,
      window.innerHeight,
      this.width,
      this.height,
    );
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
    // Смена размеров может сбросить состояние контекста.
    this.#disableSmoothing();
  }

  #disableSmoothing() {
    this.ctx.imageSmoothingEnabled = false;
  }
}

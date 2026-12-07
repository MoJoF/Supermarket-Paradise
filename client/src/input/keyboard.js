// Клавиатура. Использует event.code (физическая клавиша), поэтому
// русская раскладка ЦФЫВ работает так же, как WASD (docs/01 §6).
// ВРЕМЕННО: на этапе 3 заменится полноценной системой ввода.

const LEFT = ['KeyA', 'ArrowLeft'];
const RIGHT = ['KeyD', 'ArrowRight'];
const UP = ['KeyW', 'ArrowUp'];
const DOWN = ['KeyS', 'ArrowDown'];

export class KeyboardInput {
  /** @param {EventTarget} target */
  constructor(target) {
    this.pressed = new Set();
    target.addEventListener('keydown', (e) => this.pressed.add(e.code));
    target.addEventListener('keyup', (e) => this.pressed.delete(e.code));
    // Потеря фокуса не должна оставлять движение зажатым (TESTING_PLAN §5.1).
    target.addEventListener('blur', () => this.pressed.clear());
  }

  #any(codes) {
    return codes.some((code) => this.pressed.has(code));
  }

  /** @returns {{ x: number, y: number }} компоненты -1, 0 или 1 */
  getMoveVector() {
    return {
      x: (this.#any(RIGHT) ? 1 : 0) - (this.#any(LEFT) ? 1 : 0),
      y: (this.#any(DOWN) ? 1 : 0) - (this.#any(UP) ? 1 : 0),
    };
  }
}

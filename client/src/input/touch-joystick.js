// Виртуальный джойстик (слева, docs/01 §6). Чувствительность фиксированная.
// Положение и размер настраиваются позже (этап 12, настройки).
// Кнопка взаимодействия и управление Q на мобильных устройствах пока не определены.

/** Радиус мёртвой зоны как доля радиуса. ВРЕМЕННО, в docs не задан. */
export const JOYSTICK_DEAD_ZONE = 0.25;

/**
 * Преобразует смещение пальца от центра в вектор движения.
 * @param {number} dx
 * @param {number} dy
 * @param {number} maxRadius  радиус хода рукоятки, px
 * @param {number} deadZone  доля радиуса, внутри которой движения нет
 * @returns {{ x: number, y: number }} длина не больше 1
 */
export function joystickVector(dx, dy, maxRadius, deadZone = JOYSTICK_DEAD_ZONE) {
  const length = Math.hypot(dx, dy);
  if (length === 0 || maxRadius <= 0) return { x: 0, y: 0 };
  const ratio = Math.min(length / maxRadius, 1);
  if (ratio < deadZone) return { x: 0, y: 0 };
  return { x: (dx / length) * ratio, y: (dy / length) * ratio };
}

export class TouchJoystick {
  /**
   * @param {HTMLElement} base  круглая подложка
   * @param {HTMLElement} knob  рукоятка внутри подложки
   */
  constructor(base, knob) {
    this.base = base;
    this.knob = knob;
    this.pointerId = null;
    this.vector = { x: 0, y: 0 };

    base.addEventListener('pointerdown', (e) => this.#start(e));
    base.addEventListener('pointermove', (e) => this.#move(e));
    base.addEventListener('pointerup', (e) => this.#end(e));
    base.addEventListener('pointercancel', (e) => this.#end(e));
    base.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  getMoveVector() {
    return this.vector;
  }

  #start(e) {
    if (this.pointerId !== null) return; // только один палец управляет джойстиком
    this.pointerId = e.pointerId;
    this.base.setPointerCapture(e.pointerId);
    this.#update(e);
    e.preventDefault();
  }

  #move(e) {
    if (e.pointerId === this.pointerId) this.#update(e);
  }

  #end(e) {
    if (e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.vector = { x: 0, y: 0 };
    this.knob.style.transform = 'translate(-50%, -50%)';
  }

  #update(e) {
    const rect = this.base.getBoundingClientRect();
    const radius = rect.width / 2;
    const dx = e.clientX - (rect.left + radius);
    const dy = e.clientY - (rect.top + radius);
    this.vector = joystickVector(dx, dy, radius);

    // Рукоятка не выходит за подложку.
    const length = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(length, radius);
    const kx = (dx / length) * clamped;
    const ky = (dy / length) * clamped;
    this.knob.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;
  }
}

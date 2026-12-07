// Виртуальный джойстик (слева, docs/01 §6). Чувствительность фиксированная.
// Положение и размер настраиваются позже (этап 12, настройки).
// Кнопка взаимодействия (справа): TouchInteractButton ниже. Управление Q на мобильных не определено.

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
    /** Вызывается при касании (определение последнего устройства). */
    this.onActivity = null;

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
    this.onActivity?.();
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

/** Кнопка взаимодействия справа (docs/01 §6, ADR-037). Каждое касание — одно нажатие. */
export class TouchInteractButton {
  /** @param {HTMLElement} element */
  constructor(element) {
    this.element = element;
    this.latched = false;
    this.held = false;
    this.onActivity = null;
    element.addEventListener('pointerdown', (e) => {
      this.latched = true;
      this.held = true;
      element.setPointerCapture?.(e.pointerId);
      element.classList.add('pressed');
      this.onActivity?.();
      e.preventDefault();
    });
    const release = () => {
      this.held = false;
      element.classList.remove('pressed');
    };
    element.addEventListener('pointerup', release);
    element.addEventListener('pointercancel', release);
    element.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  consumePress() {
    const was = this.latched;
    this.latched = false;
    return was;
  }
}

/** Стрелки переключения цели (docs/08 §5): «назад» и «вперёд». Показываются, когда целей больше одной. */
export class TouchSwitchButtons {
  /** @param {HTMLElement} prev  @param {HTMLElement} next */
  constructor(prev, next) {
    this.latched = 0;
    this.onActivity = null;
    for (const [element, dir] of [[prev, -1], [next, 1]]) {
      element.addEventListener('pointerdown', (e) => {
        this.latched = dir;
        this.onActivity?.();
        e.preventDefault();
      });
      element.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  consumeSwitch() {
    const dir = this.latched;
    this.latched = 0;
    return dir;
  }
}

/** Объединяет джойстик и кнопку в один источник ввода для InputManager. */
export class TouchControls {
  /**
   * @param {TouchJoystick} joystick
   * @param {TouchInteractButton} interactButton
   * @param {TouchSwitchButtons} switchButtons
   * @param {TouchInteractButton} [dropButton]  кнопка Q (видна, когда в руках предмет)
   * @param {TouchInteractButton} [takeButton]  кнопка «забрать» (видна, когда с полки можно забрать)
   */
  constructor(joystick, interactButton, switchButtons, dropButton = null, takeButton = null) {
    this.joystick = joystick;
    this.interactButton = interactButton;
    this.switchButtons = switchButtons;
    this.dropButton = dropButton;
    this.takeButton = takeButton;
  }

  set onActivity(fn) {
    this.joystick.onActivity = fn;
    this.interactButton.onActivity = fn;
    this.switchButtons.onActivity = fn;
    if (this.dropButton) this.dropButton.onActivity = fn;
    if (this.takeButton) this.takeButton.onActivity = fn;
  }

  consumeTake() {
    return this.takeButton?.consumePress() ?? false;
  }

  isTakeHeld() {
    return Boolean(this.takeButton?.held);
  }

  consumeDrop() {
    return this.dropButton?.consumePress() ?? false;
  }

  isDropHeld() {
    return Boolean(this.dropButton?.held);
  }

  isInteractHeld() {
    return this.interactButton.held;
  }

  consumeSwitch() {
    return this.switchButtons.consumeSwitch();
  }

  getMoveVector() {
    return this.joystick.getMoveVector();
  }

  consumeInteract() {
    return this.interactButton.consumePress();
  }
}

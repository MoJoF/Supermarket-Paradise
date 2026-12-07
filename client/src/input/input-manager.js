// Единая система ввода: клавиатура, геймпад и сенсорное управление работают одновременно
// (docs/10 §7). Менеджер запоминает последнее использованное устройство, чтобы подсказки
// управления показывали правильные кнопки (docs/01 §6).

/** Подписи кнопки взаимодействия по устройствам. Иконки рисуются в UI позже (этап 12). */
export const INTERACT_LABELS = Object.freeze({
  keyboard: 'E',
  touch: 'E',
  xbox: 'Y',
  generic: 'Y',
  playstation: 'TRIANGLE', // △
});

/** Подписи кнопки «забрать товар с полки» (решение пользователя 2026-12-07). */
export const TAKE_LABELS = Object.freeze({
  keyboard: 'R',
  touch: 'R',
  xbox: 'X',
  generic: 'X',
  playstation: 'SQUARE', // □
});

/** Подписи кнопки сброса (Q). */
export const DROP_LABELS = Object.freeze({
  keyboard: 'Q',
  touch: 'Q',
  xbox: 'B',
  generic: 'B',
  playstation: 'CIRCLE', // ○
});

/** Подписи «отменить» / «повторить» режима строительства (этап 11а). */
export const UNDO_LABELS = Object.freeze({ keyboard: 'Z', touch: 'Z', xbox: 'LB', generic: 'LB', playstation: 'L1' });
export const REDO_LABELS = Object.freeze({ keyboard: 'X', touch: 'X', xbox: 'RB', generic: 'RB', playstation: 'R1' });

/** Значения ?pad= для принудительных подписей геймпада. */
export const PAD_KINDS = Object.freeze(['xbox', 'playstation', 'generic']);

export class InputManager {
  /**
   * @param {{ keyboard: import('./keyboard.js').KeyboardInput,
   *           gamepad?: import('./gamepad.js').GamepadInput | null,
   *           touch?: { getMoveVector(): {x:number,y:number}, consumeInteract(): boolean,
   *                     isInteractHeld(): boolean, consumeSwitch(): number } | null,
   *           wheel?: { consumeSwitch(): number } | null }} devices
   */
  constructor({ keyboard, gamepad = null, touch = null, wheel = null }) {
    this.keyboard = keyboard;
    this.gamepad = gamepad;
    this.touch = touch;
    this.wheel = wheel;
    this.interactHeld = false;
    this.switchLatched = 0;
    this.dropLatched = false;
    this.takeLatched = false;
    this.takeHeld = false;
    this.#padTakeWasDown = false;
    this.#padDropWasDown = false;
    this.#padSwitchWasDir = '0,0';
    this.navLatched = { x: 0, y: 0 };
    this.undoLatched = false;
    this.redoLatched = false;
    this.padUndoWasDown = false;
    this.padRedoWasDown = false;
    this.lastDevice = 'keyboard';
    this.gamepadKind = 'generic';
    /** ?pad=xbox|playstation — подсказки всегда с кнопками этого геймпада (проверка без геймпада). */
    this.forcedPadKind = null;
    this.move = { x: 0, y: 0 };
    this.interactLatched = false;
    this.#padInteractWasDown = false;

    keyboard.onActivity = () => {
      this.lastDevice = 'keyboard';
    };
    if (touch) {
      touch.onActivity = () => {
        this.lastDevice = 'touch';
      };
    }
  }

  #padInteractWasDown;
  #padSwitchWasDir;
  #padDropWasDown;
  #padTakeWasDown;
  #padSignature = '';

  /**
   * Обновляет состояние. Вызывается каждый кадр и каждый шаг симуляции: повторный вызов безопасен,
   * короткое нажатие не теряется между шагами (шаг 20 Гц, кадр чаще).
   */
  poll() {
    const kbMove = this.keyboard.getMoveVector();
    const touchMove = this.touch?.getMoveVector() ?? { x: 0, y: 0 };
    const pad = this.gamepad?.poll() ?? null;
    const padMove = pad?.move ?? { x: 0, y: 0 };

    if (pad) this.gamepadKind = pad.kind;
    // Геймпад становится «последним» только при изменении ввода: зажатая кнопка не перебивает
    // клавиатуру, которой игрок пользуется после неё.
    const signature = pad?.active ? `${pad.move.x},${pad.move.y},${pad.interact},${pad.drop},${pad.take}` : '';
    if (signature && signature !== this.#padSignature) this.lastDevice = 'gamepad';
    this.#padSignature = signature;

    // Приоритет: тот, кто сейчас даёт движение; сначала сенсор, потом геймпад, потом клавиатура.
    this.move = [touchMove, padMove, kbMove].find((v) => v.x !== 0 || v.y !== 0) ?? { x: 0, y: 0 };

    // Взаимодействие — нажатие (фронт), удержание не повторяет действие.
    if (this.keyboard.consumePress('KeyE')) this.interactLatched = true;
    if (this.touch?.consumeInteract()) this.interactLatched = true;
    const padDown = Boolean(pad?.interact);
    if (padDown && !this.#padInteractWasDown) this.interactLatched = true;
    this.#padInteractWasDown = padDown;

    // Сброс (Q) — нажатие.
    if (this.keyboard.consumePress('KeyQ')) this.dropLatched = true;
    if (this.touch?.consumeDrop?.()) this.dropLatched = true;
    const padDrop = Boolean(pad?.drop);
    if (padDrop && !this.#padDropWasDown) this.dropLatched = true;
    this.#padDropWasDown = padDrop;
    // Забрать товар с полки — R / X / □ / экранная кнопка; работает, пока зажата.
    if (this.keyboard.consumePress('KeyR')) this.takeLatched = true;
    if (this.touch?.consumeTake?.()) this.takeLatched = true;
    const padTake = Boolean(pad?.take);
    if (padTake && !this.#padTakeWasDown) this.takeLatched = true;
    this.#padTakeWasDown = padTake;
    this.takeHeld = this.keyboard.pressed.has('KeyR') || padTake || Boolean(this.touch?.isTakeHeld?.());

    this.dropHeld = this.keyboard.pressed.has('KeyQ') || padDrop || Boolean(this.touch?.isDropHeld?.());
    this.interactHeld = this.keyboard.pressed.has('KeyE') || padDown || Boolean(this.touch?.isInteractHeld());

    // Отменить / повторить в режиме строительства: Z / X, LB / RB (этап 11а).
    if (this.keyboard.consumePress('KeyZ')) this.undoLatched = true;
    if (this.keyboard.consumePress('KeyX')) this.redoLatched = true;
    const padUndo = Boolean(pad?.undo);
    const padRedo = Boolean(pad?.redo);
    if (padUndo && !this.padUndoWasDown) this.undoLatched = true;
    if (padRedo && !this.padRedoWasDown) this.redoLatched = true;
    this.padUndoWasDown = padUndo;
    this.padRedoWasDown = padRedo;

    // Переключение цели: колесо мыши, стрелки на экране — по кругу; крестовина (по фронту) — по сетке стеллажа.
    const padNav = pad?.nav ?? { x: 0, y: 0 };
    const navKey = `${padNav.x},${padNav.y}`;
    if ((padNav.x !== 0 || padNav.y !== 0) && navKey !== this.#padSwitchWasDir) this.navLatched = { ...padNav };
    this.#padSwitchWasDir = navKey;
    this.#addSwitch(this.wheel?.consumeSwitch() ?? 0);
    this.#addSwitch(this.touch?.consumeSwitch() ?? 0);
  }

  #addSwitch(dir) {
    if (dir !== 0) this.switchLatched = dir;
  }

  /** Направление переключения цели (-1, 0, 1) с прошлого вызова. */
  consumeSwitch() {
    const dir = this.switchLatched;
    this.switchLatched = 0;
    return dir;
  }

  /** Направление крестовины ({x, y}, каждое -1/0/1) с прошлого вызова. */
  consumeNav() {
    const nav = this.navLatched;
    this.navLatched = { x: 0, y: 0 };
    return nav;
  }

  /** true один раз на нажатие «отменить» (Z / LB). */
  consumeUndo() {
    const was = this.undoLatched;
    this.undoLatched = false;
    return was;
  }

  /** true один раз на нажатие «повторить» (X / RB). */
  consumeRedo() {
    const was = this.redoLatched;
    this.redoLatched = false;
    return was;
  }

  /** true один раз на каждое нажатие кнопки «забрать». */
  consumeTake() {
    const was = this.takeLatched;
    this.takeLatched = false;
    return was;
  }

  isTakeHeld() {
    return this.takeHeld;
  }

  /** Ключ таблицы подписей: принудительный геймпад, иначе последнее устройство. */
  labelDevice() {
    if (this.forcedPadKind) return this.forcedPadKind;
    return this.lastDevice === 'gamepad' ? this.gamepadKind : this.lastDevice;
  }

  getTakeLabel() {
    return TAKE_LABELS[this.labelDevice()];
  }

  /** Все подписи кнопок для подсказок. */
  getLabels() {
    const device = this.labelDevice();
    return {
      interact: INTERACT_LABELS[device],
      drop: DROP_LABELS[device],
      take: TAKE_LABELS[device],
      undo: UNDO_LABELS[device],
      redo: REDO_LABELS[device],
    };
  }

  /** true один раз на каждое нажатие кнопки сброса. */
  consumeDrop() {
    const was = this.dropLatched;
    this.dropLatched = false;
    return was;
  }

  /** Кнопка сброса сейчас зажата (удержание Q — забрать товар с полки). */
  isDropHeld() {
    return Boolean(this.dropHeld);
  }

  getDropLabel() {
    return DROP_LABELS[this.labelDevice()];
  }

  /** Кнопка взаимодействия сейчас зажата (для действий с удержанием). */
  isInteractHeld() {
    return this.interactHeld;
  }

  /** @returns {{x:number,y:number}} */
  getMoveVector() {
    return this.move;
  }

  /** true один раз на каждое нажатие кнопки взаимодействия. */
  consumeInteract() {
    const was = this.interactLatched;
    this.interactLatched = false;
    return was;
  }

  /** Подпись кнопки взаимодействия для последнего использованного устройства. */
  getInteractLabel() {
    return INTERACT_LABELS[this.labelDevice()];
  }
}

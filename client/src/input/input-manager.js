// Единая система ввода: клавиатура, геймпад и сенсорное управление работают одновременно
// (docs/10 §7). Менеджер запоминает последнее использованное устройство, чтобы подсказки
// управления показывали правильные кнопки (docs/01 §6).
// Этап 12а: пауза (Esc / кнопка паузы геймпада), выбор пунктов меню, подписи по раскладке геймпада.

import { padKeyLabel } from './gamepad.js';

/** Клавиши выбора пунктов меню: стрелки и WASD / ЦФЫВ. */
const MENU_NAV_KEYS = Object.freeze({
  ArrowUp: { x: 0, y: -1 },
  KeyW: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  KeyS: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  KeyA: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  KeyD: { x: 1, y: 0 },
});

/** Подписи кнопки взаимодействия по устройствам. Иконки рисуются в UI позже (этап 12). */
export const INTERACT_LABELS = Object.freeze({
  keyboard: 'E',
  touch: 'E',
  xbox: 'A', // решение пользователя 2026-12-07 (было Y)
  generic: 'A',
  playstation: 'CROSS', // ×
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
    /** Пауза: Esc или кнопка паузы геймпада (этап 12а). */
    this.pauseLatched = false;
    /** Шаг выбора пункта меню: стрелки / WASD и стик (крестовина — consumeNav). */
    this.menuNavLatched = { x: 0, y: 0 };
    /** Кнопки геймпада, нажатые с прошлого consumePadPresses (переназначение в настройках). */
    this.padPresses = [];
    /**
     * Меню (пауза, настройки): «выбрать» — E / экранная E / A (×); «назад» — Q / экранная Q / B (○);
     * вкладки — LB / RB (L1 / R1). Кнопки геймпада в меню фиксированы (решение пользователя 2026-12-07).
     */
    this.menuSelectLatched = false;
    this.menuBackLatched = false;
    this.menuTabLatched = 0;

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
  #padPauseWasDown = false;
  #padMenuWas = { confirm: false, back: false, prevTab: false, nextTab: false };
  #padStickWas = '0,0';
  #padPressedWas = new Set();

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
    const signature = pad?.active ? `${pad.move.x},${pad.move.y},${(pad.pressed ?? []).join('.')}` : '';
    if (signature && signature !== this.#padSignature) this.lastDevice = 'gamepad';
    this.#padSignature = signature;

    // Приоритет: тот, кто сейчас даёт движение; сначала сенсор, потом геймпад, потом клавиатура.
    this.move = [touchMove, padMove, kbMove].find((v) => v.x !== 0 || v.y !== 0) ?? { x: 0, y: 0 };

    // Взаимодействие — нажатие (фронт), удержание не повторяет действие.
    // E и экранная E в меню тоже «выбрать»; у геймпада в меню — своя кнопка A (×).
    if (this.keyboard.consumePress('KeyE')) this.interactLatched = this.menuSelectLatched = true;
    if (this.touch?.consumeInteract()) this.interactLatched = this.menuSelectLatched = true;
    const padDown = Boolean(pad?.interact);
    if (padDown && !this.#padInteractWasDown) this.interactLatched = true;
    this.#padInteractWasDown = padDown;

    // Сброс (Q) — нажатие. Q и экранная Q в меню — «назад».
    if (this.keyboard.consumePress('KeyQ')) this.dropLatched = this.menuBackLatched = true;
    if (this.touch?.consumeDrop?.()) this.dropLatched = this.menuBackLatched = true;
    // Кнопки меню геймпада (фиксированные): A / ×, B / ○, LB / RB.
    const menu = pad?.menu ?? { confirm: false, back: false, prevTab: false, nextTab: false };
    const was = this.#padMenuWas;
    if (menu.confirm && !was.confirm) this.menuSelectLatched = true;
    if (menu.back && !was.back) this.menuBackLatched = true;
    if (menu.prevTab && !was.prevTab) this.menuTabLatched = -1;
    if (menu.nextTab && !was.nextTab) this.menuTabLatched = 1;
    this.#padMenuWas = { ...menu };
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

    // Пауза — по фронту нажатия.
    if (this.keyboard.consumePress('Escape')) this.pauseLatched = true;
    const padPause = Boolean(pad?.pause);
    if (padPause && !this.#padPauseWasDown) this.pauseLatched = true;
    this.#padPauseWasDown = padPause;

    // Меню: стрелки / WASD (каждое нажатие) и стик (по выходу из центра).
    for (const [code, dir] of Object.entries(MENU_NAV_KEYS)) {
      if (this.keyboard.consumePress(code)) this.menuNavLatched = { ...dir };
    }
    const stick = pad?.stickNav ?? { x: 0, y: 0 };
    const stickKey = `${stick.x},${stick.y}`;
    if ((stick.x !== 0 || stick.y !== 0) && stickKey !== this.#padStickWas) this.menuNavLatched = { ...stick };
    this.#padStickWas = stickKey;

    // Новые нажатия кнопок геймпада — для «Нажмите кнопку…» в настройках.
    const pressedNow = new Set(pad?.pressed ?? []);
    for (const index of pressedNow) {
      if (!this.#padPressedWas.has(index)) this.padPresses.push(index);
    }
    this.#padPressedWas = pressedNow;
  }

  /** true один раз на нажатие Esc или кнопки паузы геймпада. */
  consumePause() {
    const was = this.pauseLatched;
    this.pauseLatched = false;
    return was;
  }

  /** Шаг выбора в меню ({x, y}, каждое -1/0/1) с прошлого вызова. */
  consumeMenuNav() {
    const nav = this.menuNavLatched;
    this.menuNavLatched = { x: 0, y: 0 };
    return nav;
  }

  /** «Выбрать» в меню: E, экранная E, A (×). */
  consumeMenuSelect() {
    const was = this.menuSelectLatched;
    this.menuSelectLatched = false;
    return was;
  }

  /** «Назад» в меню: Q, экранная Q, B (○). Esc и кнопка паузы — consumePause. */
  consumeMenuBack() {
    const was = this.menuBackLatched;
    this.menuBackLatched = false;
    return was;
  }

  /** Соседняя вкладка меню: LB / L1 = -1, RB / R1 = 1, иначе 0. */
  consumeMenuTab() {
    const dir = this.menuTabLatched;
    this.menuTabLatched = 0;
    return dir;
  }

  /** Индексы кнопок геймпада, нажатых с прошлого вызова. */
  consumePadPresses() {
    const presses = this.padPresses;
    this.padPresses = [];
    return presses;
  }

  /** Сбрасывает все защёлкнутые нажатия (открытие и закрытие меню: старое нажатие не срабатывает позже). */
  clearLatches() {
    this.interactLatched = false;
    this.dropLatched = false;
    this.takeLatched = false;
    this.undoLatched = false;
    this.redoLatched = false;
    this.switchLatched = 0;
    this.navLatched = { x: 0, y: 0 };
    this.menuNavLatched = { x: 0, y: 0 };
    this.pauseLatched = false;
    this.menuSelectLatched = false;
    this.menuBackLatched = false;
    this.menuTabLatched = 0;
    this.padPresses = [];
  }

  /**
   * После смены раскладки геймпада: кнопка, которую сейчас держат (только что назначенная), не должна
   * сработать как новое нажатие своего нового действия. Отпущенные кнопки сбросятся следующим опросом.
   */
  holdPadActions() {
    this.#padInteractWasDown = true;
    this.#padDropWasDown = true;
    this.#padTakeWasDown = true;
    this.#padPauseWasDown = true;
    this.padUndoWasDown = true;
    this.padRedoWasDown = true;
    this.#padMenuWas = { confirm: true, back: true, prevTab: true, nextTab: true };
    this.clearLatches();
  }

  /** Семейство геймпада для подписей: принудительное (?pad=) или подключённое. */
  get padKind() {
    return this.forcedPadKind ?? this.gamepadKind;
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

  /** Подпись действия: у геймпада — по текущей раскладке (кнопки могут быть переназначены, этап 12а). */
  #label(table, action) {
    const device = this.labelDevice();
    const button = this.gamepad?.bindings?.[action];
    if (PAD_KINDS.includes(device) && button !== undefined) return padKeyLabel(device, button);
    return table[device];
  }

  getTakeLabel() {
    return this.#label(TAKE_LABELS, 'take');
  }

  /** Все подписи кнопок для подсказок. */
  getLabels() {
    return {
      interact: this.#label(INTERACT_LABELS, 'interact'),
      drop: this.#label(DROP_LABELS, 'drop'),
      take: this.#label(TAKE_LABELS, 'take'),
      undo: this.#label(UNDO_LABELS, 'undo'),
      redo: this.#label(REDO_LABELS, 'redo'),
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
    return this.#label(DROP_LABELS, 'drop');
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
    return this.#label(INTERACT_LABELS, 'interact');
  }
}

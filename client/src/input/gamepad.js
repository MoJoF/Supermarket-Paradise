// Геймпад (Gamepad API). Поддерживаются Xbox и PlayStation (docs/01 §6, ADR-036).
// Раскладка «standard» одинакова у обоих: кнопка с индексом 0 — A на Xbox и × на PlayStation.
// Действия переназначаются в настройках (этап 12а, docs/10 §7): один общий профиль для всех моделей.
// Левый стик (движение) и крестовина (выбор полки, меню) фиксированы.

import { joystickVector } from './touch-joystick.js';
import { DEFAULT_GAMEPAD_BINDINGS } from '../settings/settings-store.js';

/** Индексы кнопок раскладки «standard». Действия — по умолчанию (настройки могут переназначить). */
export const GAMEPAD_BUTTON = Object.freeze({
  INTERACT: DEFAULT_GAMEPAD_BINDINGS.interact, // Xbox — A, PlayStation — × (решение пользователя 2026-12-07; было Y / △, ADR-036)
  DROP: DEFAULT_GAMEPAD_BINDINGS.drop, // Xbox — B, PlayStation — ○ (решение пользователя 2026-12-07)
  TAKE: DEFAULT_GAMEPAD_BINDINGS.take, // Xbox — X, PlayStation — □: забрать товар с полки
  UNDO: DEFAULT_GAMEPAD_BINDINGS.undo, // LB / L1: отменить в режиме строительства (этап 11а)
  REDO: DEFAULT_GAMEPAD_BINDINGS.redo, // RB / R1: повторить
  PAUSE: DEFAULT_GAMEPAD_BINDINGS.pause, // Menu / Options: меню паузы (этап 12а)
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
});

/**
 * Подписи кнопок для подсказок над головой (рисуются ui-container.drawUiKey: не длиннее 2 символов,
 * TRIANGLE / CIRCLE / SQUARE / CROSS — значки PlayStation).
 */
const PAD_KEY_LABELS = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'VW', 'MN', 'LS', 'RS', '', '', '', '', 'XB'],
  playstation: ['CROSS', 'CIRCLE', 'SQUARE', 'TRIANGLE', 'L1', 'R1', 'L2', 'R2', 'SH', 'OP', 'L3', 'R3', '', '', '', '', 'PS'],
};

/**
 * Кнопки меню (пауза, настройки) — фиксированные, переназначение их не меняет
 * (решение пользователя 2026-12-07): A / × — выбрать, B / ○ — назад, LB / RB (L1 / R1) — вкладки.
 */
export const MENU_BUTTONS = Object.freeze({ CONFIRM: 0, BACK: 1, PREV_TAB: 4, NEXT_TAB: 5 });

/** Полные названия кнопок для экрана настроек. */
const PAD_BUTTON_NAMES = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L-стик', 'R-стик', '', '', '', '', 'Xbox'],
  playstation: ['×', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '', '', '', '', 'PS'],
};

const familyOf = (kind) => (kind === 'playstation' ? 'playstation' : 'xbox');

/** Подпись кнопки над головой персонажа. */
export function padKeyLabel(kind, index) {
  return PAD_KEY_LABELS[familyOf(kind)][index] || `${index}`;
}

/** Название кнопки на экране настроек. */
export function padButtonName(kind, index) {
  return PAD_BUTTON_NAMES[familyOf(kind)][index] || `Кнопка ${index}`;
}

/** Мёртвая зона стика. ВРЕМЕННО, в docs не задана. */
export const GAMEPAD_STICK_DEAD_ZONE = 0.25;

/** Отклонение стика, которое в меню считается шагом выбора. ВРЕМЕННО. */
const MENU_STICK_THRESHOLD = 0.6;

/** Порог для кнопок-триггеров, которые отдают аналоговое значение. */
const PRESSED_THRESHOLD = 0.5;

/**
 * Определяет семейство геймпада по строке id.
 * @param {string} id
 * @returns {'xbox' | 'playstation' | 'generic'}
 */
export function gamepadKind(id = '') {
  const text = id.toLowerCase();
  if (/playstation|dualshock|dualsense|sony|054c/.test(text)) return 'playstation';
  if (/xbox|xinput|microsoft|045e/.test(text)) return 'xbox';
  return 'generic';
}

function isDown(button) {
  if (!button) return false;
  return typeof button === 'object' ? button.pressed || button.value > PRESSED_THRESHOLD : Boolean(button);
}

/**
 * Читает одно устройство.
 * @param {{ id?: string, axes: readonly number[], buttons: readonly any[] }} pad
 * @param {Record<string, number>} [bindings]  действие → индекс кнопки
 */
export function readGamepad(pad, bindings = DEFAULT_GAMEPAD_BINDINGS) {
  const buttons = pad.buttons ?? [];
  // Движение — только левый стик: крестовина переключает цели взаимодействия (docs/08 §5).
  const move = joystickVector(pad.axes?.[0] ?? 0, pad.axes?.[1] ?? 0, 1, GAMEPAD_STICK_DEAD_ZONE);
  // Крестовина: вверх/вниз — полка стеллажа, влево/вправо — столбец (решение пользователя 2026-12-07);
  // не у стеллажа — переключение по кругу. Обе стороны оси одновременно — 0. Вертикаль важнее.
  const axis = (minus, plus) => {
    const a = isDown(buttons[minus]);
    const b = isDown(buttons[plus]);
    return a === b ? 0 : b ? 1 : -1;
  };
  const navY = axis(GAMEPAD_BUTTON.DPAD_UP, GAMEPAD_BUTTON.DPAD_DOWN);
  const nav = { x: navY !== 0 ? 0 : axis(GAMEPAD_BUTTON.DPAD_LEFT, GAMEPAD_BUTTON.DPAD_RIGHT), y: navY };
  // Стик в меню: шаг по выраженной оси.
  const sx = pad.axes?.[0] ?? 0;
  const sy = pad.axes?.[1] ?? 0;
  const stickNav = Math.abs(sy) >= MENU_STICK_THRESHOLD && Math.abs(sy) >= Math.abs(sx)
    ? { x: 0, y: Math.sign(sy) }
    : Math.abs(sx) >= MENU_STICK_THRESHOLD ? { x: Math.sign(sx), y: 0 } : { x: 0, y: 0 };
  const held = (action) => isDown(buttons[bindings[action]]);
  /** Индексы всех нажатых кнопок (переназначение в настройках). */
  const pressed = [];
  buttons.forEach((button, index) => {
    if (isDown(button)) pressed.push(index);
  });
  const active = move.x !== 0 || move.y !== 0 || pressed.length > 0;
  return {
    move,
    interact: held('interact'),
    drop: held('drop'),
    take: held('take'),
    undo: held('undo'),
    redo: held('redo'),
    pause: held('pause'),
    menu: {
      confirm: isDown(buttons[MENU_BUTTONS.CONFIRM]),
      back: isDown(buttons[MENU_BUTTONS.BACK]),
      prevTab: isDown(buttons[MENU_BUTTONS.PREV_TAB]),
      nextTab: isDown(buttons[MENU_BUTTONS.NEXT_TAB]),
    },
    nav,
    stickNav,
    pressed,
    active,
    kind: gamepadKind(pad.id),
  };
}

export class GamepadInput {
  /** @param {() => ArrayLike<any>} getPads  обычно () => navigator.getGamepads() */
  constructor(getPads) {
    this.getPads = getPads;
    /** Раскладка действий; меняется экраном настроек. */
    this.bindings = { ...DEFAULT_GAMEPAD_BINDINGS };
  }

  /** Опрашивает первый подключённый геймпад. null — геймпада нет. */
  poll() {
    const pads = this.getPads?.() ?? [];
    for (const pad of Array.from(pads)) {
      if (pad?.connected) return readGamepad(pad, this.bindings);
    }
    return null;
  }
}

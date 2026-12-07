// Геймпад (Gamepad API). Поддерживаются Xbox и PlayStation (docs/01 §6, ADR-036).
// Раскладка «standard» одинакова у обоих: кнопка с индексом 3 — Y на Xbox и △ на PlayStation.
// Переназначение кнопок появится вместе с экраном настроек (этап 12).

import { joystickVector } from './touch-joystick.js';

/** Индексы кнопок раскладки «standard». */
export const GAMEPAD_BUTTON = Object.freeze({
  INTERACT: 3, // Xbox — Y, PlayStation — △ (ADR-036)
  DROP: 1, // Xbox — B, PlayStation — ○ (решение пользователя 2026-12-07)
  TAKE: 2, // Xbox — X, PlayStation — □: забрать товар с полки (решение пользователя 2026-12-07)
  UNDO: 4, // LB / L1: отменить в режиме строительства (этап 11а)
  REDO: 5, // RB / R1: повторить
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
});

/** Мёртвая зона стика. ВРЕМЕННО, в docs не задана. */
export const GAMEPAD_STICK_DEAD_ZONE = 0.25;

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
 * @returns {{ move: {x:number,y:number}, interact: boolean, drop: boolean, take: boolean, nav: {x:number,y:number}, active: boolean, kind: string }}
 */
export function readGamepad(pad) {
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
  const interact = isDown(buttons[GAMEPAD_BUTTON.INTERACT]);
  const drop = isDown(buttons[GAMEPAD_BUTTON.DROP]);
  const take = isDown(buttons[GAMEPAD_BUTTON.TAKE]);
  const undo = isDown(buttons[GAMEPAD_BUTTON.UNDO]);
  const redo = isDown(buttons[GAMEPAD_BUTTON.REDO]);
  const active = move.x !== 0 || move.y !== 0 || buttons.some(isDown);
  return { move, interact, drop, take, undo, redo, nav, active, kind: gamepadKind(pad.id) };
}

export class GamepadInput {
  /** @param {() => ArrayLike<any>} getPads  обычно () => navigator.getGamepads() */
  constructor(getPads) {
    this.getPads = getPads;
  }

  /** Опрашивает первый подключённый геймпад. null — геймпада нет. */
  poll() {
    const pads = this.getPads?.() ?? [];
    for (const pad of Array.from(pads)) {
      if (pad?.connected) return readGamepad(pad);
    }
    return null;
  }
}

// Подсказки и надписи интерфейса в UI-текстурах атласа («элементы интерфейса», Screenshot_1.png).
// Пользователь: «помести все подсказки в текстуру UI контейнера» (2026-12-07).
//   ui-button-wide  — растягиваемая панель с текстом (края сохраняются, середина повторяется);
//   ui-button-small — квадратная кнопка с буквой клавиши (E / Y / △).
// ВРЕМЕННО: полноценный HUD — этап 12.

import { ATLAS_SPRITES } from './sprite-catalog.js';
import { drawSheetRect } from './sprite-draw.js';
import { drawPixelText } from './pixel-shapes.js';

/** Тёмный текст на светло-зелёной панели. */
export const UI_TEXT_COLOR = '#2f3b2f';
/** Текст отказа («Коробка полная»…) на панели. */
export const UI_WARNING_COLOR = '#8a2a2a';

/** Столбцы края ui-button-wide, которые не растягиваются. */
const EDGE = 5;
/** Ширина символа пиксельного шрифта. */
const CHAR_W = 8;

/** Размер панели под текст шириной textW при масштабе scale. */
export function uiPanelSize(textW, scale = 1) {
  const [, , , sh] = ATLAS_SPRITES['ui-button-wide'];
  const middle = Math.max(0, Math.ceil((textW + 6 * scale - EDGE * 2 * scale) / scale));
  return { w: (EDGE * 2 + middle) * scale, h: sh * scale, middle };
}

/** Панель ui-button-wide с текстом по центру; x, y — левый верхний угол. */
export function drawUiPanel(ctx, atlas, text, x, y, { scale = 1, color = UI_TEXT_COLOR } = {}) {
  const [sx, sy, sw, sh] = ATLAS_SPRITES['ui-button-wide'];
  const textW = text.length * CHAR_W;
  const { w, h, middle } = uiPanelSize(textW, scale);
  drawSheetRect(ctx, atlas, [sx, sy, EDGE, sh], x, y, false, scale);
  for (let i = 0; i < middle; i += 1) drawSheetRect(ctx, atlas, [sx + EDGE, sy, 1, sh], x + (EDGE + i) * scale, y, false, scale);
  drawSheetRect(ctx, atlas, [sx + sw - EDGE, sy, EDGE, sh], x + (EDGE + middle) * scale, y, false, scale);
  drawPixelText(ctx, text, x + Math.round((w - textW) / 2), y + Math.round((h - 8) / 2) - scale, color, null);
  return { x, y, w, h };
}

/**
 * Подсказка-панель по центру centerX, нижний край — bottomY; не выходит за края экрана.
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function drawUiLabel(ctx, atlas, text, centerX, bottomY, screenWidth, color = UI_TEXT_COLOR) {
  const { w, h } = uiPanelSize(text.length * CHAR_W);
  const x = Math.max(2, Math.min(screenWidth - w - 2, Math.round(centerX - w / 2)));
  const y = Math.max(2, Math.round(bottomY - h));
  return drawUiPanel(ctx, atlas, text, x, y, { color });
}

/** Треугольник △ построчно: в шрифте нет такого знака, а ctx.fill даёт сглаживание. */
function drawTriangle(ctx, cx, top, size) {
  for (let i = 0; i < size; i += 1) {
    const half = Math.floor((i * (size / 2)) / size);
    ctx.fillRect(cx - half, top + i, half * 2 + 1, 1);
  }
}

/** Кнопка ui-button-small с буквой клавиши: E, Q, Y, B или △ (TRIANGLE) / ○ (CIRCLE). */
export function drawUiKey(ctx, atlas, label, centerX, bottomY) {
  const [, , sw, sh] = ATLAS_SPRITES['ui-button-small'];
  const x = Math.round(centerX - sw / 2);
  const y = Math.round(bottomY - sh);
  drawSheetRect(ctx, atlas, ATLAS_SPRITES['ui-button-small'], x, y, false, 1);
  ctx.fillStyle = UI_TEXT_COLOR;
  if (label === 'TRIANGLE') {
    drawTriangle(ctx, Math.floor(x + sw / 2), y + 4, 8);
    return;
  }
  if (label === 'SQUARE') {
    // □ — рамка 8×8 по центру.
    const left = Math.floor(x + sw / 2) - 4;
    const top = y + 4;
    ctx.fillRect(left, top, 8, 1);
    ctx.fillRect(left, top + 7, 8, 1);
    ctx.fillRect(left, top, 1, 8);
    ctx.fillRect(left + 7, top, 1, 8);
    return;
  }
  if (label === 'CROSS') {
    // × — две диагонали 8×8 (кнопка PlayStation после переназначения, этап 12а).
    const left = Math.floor(x + sw / 2) - 4;
    const top = y + 4;
    for (let i = 0; i < 8; i += 1) {
      ctx.fillRect(left + i, top + i, 1, 1);
      ctx.fillRect(left + 7 - i, top + i, 1, 1);
    }
    return;
  }
  const text = label === 'CIRCLE' ? 'O' : label;
  drawPixelText(ctx, text, x + Math.round((sw - text.length * CHAR_W) / 2), y + 4, UI_TEXT_COLOR, null);
}

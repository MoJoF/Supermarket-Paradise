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
/** FPS и отладочная информация (пользователь 2026-12-08). */
export const UI_DEBUG_COLOR = '#7D7390';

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

/** Место под иконку слева от текста в панели (иконка 8–9 px + отступ), px. */
export const UI_ICON_SPACE = 11;

/** Ширина содержимого панели: текст и, если есть, иконка. */
export function uiContentWidth(text, withIcon = false) {
  return text.length * CHAR_W + (withIcon ? UI_ICON_SPACE : 0);
}

/**
 * Панель ui-button-wide с текстом по центру; x, y — левый верхний угол.
 * icon — иконка слева от текста: { image, rect } (лист extra.png, масштаб 1).
 */
export function drawUiPanel(ctx, atlas, text, x, y, { scale = 1, color = UI_TEXT_COLOR, icon = null } = {}) {
  const [sx, sy, sw, sh] = ATLAS_SPRITES['ui-button-wide'];
  const contentW = uiContentWidth(text, Boolean(icon));
  const { w, h, middle } = uiPanelSize(contentW, scale);
  drawSheetRect(ctx, atlas, [sx, sy, EDGE, sh], x, y, false, scale);
  for (let i = 0; i < middle; i += 1) drawSheetRect(ctx, atlas, [sx + EDGE, sy, 1, sh], x + (EDGE + i) * scale, y, false, scale);
  drawSheetRect(ctx, atlas, [sx + sw - EDGE, sy, EDGE, sh], x + (EDGE + middle) * scale, y, false, scale);
  let textX = x + Math.round((w - contentW) / 2);
  const textY = y + Math.round((h - 8) / 2) - scale;
  if (icon) {
    const iconH = icon.rect[3];
    drawSheetRect(ctx, icon.image, icon.rect, textX, textY + Math.floor((8 - iconH) / 2), false, 1);
    textX += UI_ICON_SPACE;
  }
  drawPixelText(ctx, text, textX, textY, color, null);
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

/** Край ui-panel, который не растягивается (рамка и уголки). */
const BOX_EDGE = 6;

/**
 * Панель ui-panel любого размера (рамка не растягивается, середина — растягивается).
 * x, y, w, h — в пикселях экрана.
 */
export function drawUiBox(ctx, atlas, x, y, w, h) {
  const [sx, sy, sw, sh] = ATLAS_SPRITES['ui-panel'];
  const e = BOX_EDGE;
  const midX = sx + Math.floor(sw / 2);
  const midY = sy + Math.floor(sh / 2);
  const innerW = Math.max(0, w - 2 * e);
  const innerH = Math.max(0, h - 2 * e);
  if (!atlas) {
    ctx.fillStyle = '#c9dcbc';
    ctx.fillRect(x, y, w, h);
    return;
  }
  const part = (srcX, srcY, srcW, srcH, dx, dy, dw, dh) => {
    if (dw > 0 && dh > 0) ctx.drawImage(atlas, srcX, srcY, srcW, srcH, dx, dy, dw, dh);
  };
  // Уголки.
  part(sx, sy, e, e, x, y, e, e);
  part(sx + sw - e, sy, e, e, x + w - e, y, e, e);
  part(sx, sy + sh - e, e, e, x, y + h - e, e, e);
  part(sx + sw - e, sy + sh - e, e, e, x + w - e, y + h - e, e, e);
  // Края — из одного столбца / строки середины текстуры.
  part(midX, sy, 1, e, x + e, y, innerW, e);
  part(midX, sy + sh - e, 1, e, x + e, y + h - e, innerW, e);
  part(sx, midY, e, 1, x, y + e, e, innerH);
  part(sx + sw - e, midY, e, 1, x + w - e, y + e, e, innerH);
  // Середина.
  part(midX, midY, 1, 1, x + e, y + e, innerW, innerH);
}

/** Отступ текста от края ui-panel и шаг строк блока отладки, px. */
const BLOCK_PAD = 6;
const BLOCK_LINE = 10;

/**
 * Несколько строк отладки (?debug=perf / pad / input / coords) в панели ui-panel (пользователь 2026-12-08:
 * FPS и отладочная информация — цветом UI_DEBUG_COLOR в текстуре UI-контейнера). x, y — левый верхний угол.
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function drawUiTextBlock(ctx, atlas, lines, x, y, { color = UI_DEBUG_COLOR, maxWidth = Infinity } = {}) {
  const w = Math.min(maxWidth, Math.max(0, ...lines.map((line) => line.length * CHAR_W)) + BLOCK_PAD * 2);
  const h = lines.length * BLOCK_LINE + BLOCK_PAD * 2 - 2;
  drawUiBox(ctx, atlas, x, y, w, h);
  lines.forEach((line, i) => drawPixelText(ctx, line, x + BLOCK_PAD, y + BLOCK_PAD + i * BLOCK_LINE, color, null));
  return { x, y, w, h };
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

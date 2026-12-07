// Заглушки для графики: фигуры без сглаживания.
// ctx.arc даёт антиалиасинг и размытые края, что запрещено (ADR-005),
// поэтому круг рисуется построчно прямоугольниками.

/** Закрашенный круг из целых пикселей. */
export function fillPixelCircle(ctx, cx, cy, radius) {
  for (let dy = -radius; dy <= radius; dy += 1) {
    const half = Math.floor(Math.sqrt(radius * radius - dy * dy + radius * 0.5));
    ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
  }
}

export const PIXEL_FONT = '8px "Press Start 2P", monospace';

/**
 * Текст пиксельным шрифтом с тенью. Координаты округляются до целых.
 * Шрифт рисуется в своём родном размере (8 px), чтобы края не плыли.
 */
export function drawPixelText(ctx, text, x, y, color = '#fff', shadow = '#000') {
  ctx.font = PIXEL_FONT;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  if (shadow) {
    ctx.fillStyle = shadow;
    ctx.fillText(text, Math.round(x) + 1, Math.round(y) + 1);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, Math.round(x), Math.round(y));
}

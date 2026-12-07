// Рисование спрайтов с масштабом SPRITE_SCALE и без сглаживания.
// Если ресурса нет, рисуется пурпурная заглушка того же размера (контролируемая обработка).

import { reportError } from '../core/error-reporter.js';
import { ATLAS_SPRITES, GOODS_SPRITES, SPRITE_SCALE, characterFrame } from './sprite-catalog.js';

const MISSING_COLOR = '#ff00ff';
const reportedMissing = new Set();

function reportOnce(key, message) {
  if (reportedMissing.has(key)) return;
  reportedMissing.add(key);
  reportError('sprites', new Error(message));
}

/** Размер спрайта атласа на экране, px. */
export function atlasSpriteSize(id) {
  const rect = ATLAS_SPRITES[id];
  if (!rect) return { w: 0, h: 0 };
  return { w: rect[2] * SPRITE_SCALE, h: rect[3] * SPRITE_SCALE };
}

/** Размер товара на полке, px (товары на полках рисуются в масштабе ×1, чтобы не перекрываться). */
export function goodsSpriteSize(productId, scale = 1) {
  const rect = GOODS_SPRITES[productId];
  if (!rect) return { w: 0, h: 0 };
  return { w: Math.round(rect[2] * scale), h: Math.round(rect[3] * scale) };
}

/** Рисует произвольный прямоугольник листа. (dx, dy) — левый верхний угол на экране. */
export function drawSheetRect(ctx, image, rect, dx, dy, flip = false, scale = SPRITE_SCALE) {
  const [sx, sy, sw, sh] = rect;
  // Дробный масштаб (товары на полках) округляется до целых пикселей; сглаживание выключено.
  const w = Math.round(sw * scale);
  const h = Math.round(sh * scale);
  if (!image) {
    ctx.fillStyle = MISSING_COLOR;
    ctx.fillRect(dx, dy, w, h);
    return;
  }
  if (flip) {
    ctx.save();
    ctx.translate(dx + w, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(image, sx, sy, sw, sh, dx, dy, w, h);
  }
}

/** Спрайт атласа по id. */
export function drawAtlasSprite(ctx, assets, id, dx, dy) {
  const rect = ATLAS_SPRITES[id];
  if (!rect) {
    reportOnce(id, `Unknown atlas sprite "${id}"`);
    return;
  }
  drawSheetRect(ctx, assets.atlas, rect, dx, dy);
}

/** Спрайт товара по id товара. */
export function drawGoodsSprite(ctx, assets, productId, dx, dy, scale = 1) {
  const rect = GOODS_SPRITES[productId];
  if (!rect) {
    reportOnce(productId, `Unknown goods sprite "${productId}"`);
    return;
  }
  drawSheetRect(ctx, assets.atlas, rect, dx, dy, false, scale);
}

/**
 * Кадр персонажа. (footX, footY) — точка у ног: нижний край кадра по центру.
 */
export function drawCharacter(ctx, assets, skin, direction, frame, footX, footY) {
  const f = characterFrame(skin, direction, frame);
  const dx = Math.round(footX) - (f.sw * SPRITE_SCALE) / 2;
  const dy = Math.round(footY) - f.sh * SPRITE_SCALE;
  drawSheetRect(ctx, assets[f.asset], [f.sx, f.sy, f.sw, f.sh], dx, dy, f.flip);
}

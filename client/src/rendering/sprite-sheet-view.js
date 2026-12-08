// Отладочный контрольный лист спрайтов (?sprites=goods|equipment|extra|characters).
// Нужен, чтобы проверить координаты каталога глазами и дать имена предметам.
// Под каждым спрайтом — его номер (порядок в sprite-catalog.js).

import { PRODUCTS } from '../game/data/products.js';
import { ATLAS_SPRITES, CHARACTER_SHEETS, EXTRA_SPRITES, GOODS_SPRITES } from './sprite-catalog.js';
import { drawCharacter } from './sprite-draw.js';
import { drawPixelText } from './pixel-shapes.js';

const GROUPS = {
  // Товары мелкие: рисуем в масштабе 2, оборудование — в масштабе 1, чтобы поместилось.
  goods: {
    scale: 2,
    items: () => PRODUCTS.map((product, i) => ({ label: String(i + 1), rect: GOODS_SPRITES[product.id] })),
  },
  equipment: {
    scale: 1,
    items: () => Object.values(ATLAS_SPRITES).map((rect, i) => ({ label: String(i + 1), rect })),
  },
  // Лист extra.png (этап 15б): мелкие спрайты — масштаб 3; подпись — номер в EXTRA_SPRITES.
  extra: {
    scale: 3,
    asset: 'extra',
    items: () => Object.values(EXTRA_SPRITES).map((rect, i) => ({ label: String(i + 1), rect })),
  },
};

export function renderSpriteSheet(ctx, assets, group, width, height) {
  ctx.fillStyle = '#e8e8f0';
  ctx.fillRect(0, 0, width, height);
  drawPixelText(ctx, `ЛИСТ: ${group.toUpperCase()}`, 4, 4, '#222');

  if (group === 'characters') {
    renderCharacters(ctx, assets);
    return;
  }

  const { scale, items, asset = 'atlas' } = GROUPS[group];
  let x = 4;
  let y = 20;
  let rowH = 0;
  for (const item of items()) {
    const [sx, sy, sw, sh] = item.rect;
    const w = sw * scale;
    const h = sh * scale;
    if (x + w > width - 4) {
      x = 4;
      y += rowH + 12;
      rowH = 0;
    }
    ctx.fillStyle = '#cfd2e0';
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    if (assets[asset]) ctx.drawImage(assets[asset], sx, sy, sw, sh, x, y, w, h);
    drawPixelText(ctx, item.label, x, y + h + 2, '#222');
    x += Math.max(w, item.label.length * 8) + 6;
    rowH = Math.max(rowH, h);
  }
  if (y + rowH > height) console.warn('[sprite-sheet] content does not fit the screen');
}

function renderCharacters(ctx, assets) {
  const y = 10;
  let cx = 4;
  for (const [sheetName, sheet] of Object.entries(CHARACTER_SHEETS)) {
    for (let index = 0; index < sheet.count; index += 1) {
      const skin = { sheet: sheetName, index };
      drawCharacter(ctx, assets, skin, 'down', 1, cx + 20, y + 70);
      drawCharacter(ctx, assets, skin, 'left', 1, cx + 20, y + 130);
      drawCharacter(ctx, assets, skin, 'right', 1, cx + 20, y + 190);
      drawCharacter(ctx, assets, skin, 'up', 1, cx + 20, y + 250);
      drawPixelText(ctx, `${sheetName[0].toUpperCase()}${index}`, cx + 6, y + 262, '#222');
      cx += 62;
    }
  }
}

// Отрисовка взаимодействия: жёлтая рамка активной цели, подсказка над головой, прогресс удержания,
// сообщение об отказе (docs/08 §5, docs/09 §3). Только отображает состояние.

const FRAME_COLOR = '#ffd83a';
const HINT_BG = '#1f2a3a';
const HINT_BORDER = '#ffffff';
const PROGRESS_BG = '#1f2a3a';
const PROGRESS_FILL = '#ffd83a';

/** Размер подсказки в пикселях холста. */
const HINT_SIZE = 14;
/** Высота персонажа над ногами, чтобы подсказка встала над головой. */
export const HEAD_OFFSET = 54;

/** Тонкая (1 px) рамка. */
export function drawFrame(ctx, x, y, w, h, color = FRAME_COLOR) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
}

/** Треугольник △ построчно: в шрифте нет такого знака, а ctx.fill даёт сглаживание. */
function drawTriangle(ctx, cx, top, size) {
  for (let i = 0; i < size; i += 1) {
    const half = Math.floor((i * (size / 2)) / size);
    ctx.fillRect(cx - half, top + i, half * 2 + 1, 1);
  }
}

/** Клавиша/кнопка в рамке: E, Y или △. */
export function drawHint(ctx, label, centerX, bottomY) {
  const x = Math.round(centerX - HINT_SIZE / 2);
  const y = Math.round(bottomY - HINT_SIZE);
  ctx.fillStyle = HINT_BORDER;
  ctx.fillRect(x, y, HINT_SIZE, HINT_SIZE);
  ctx.fillStyle = HINT_BG;
  ctx.fillRect(x + 1, y + 1, HINT_SIZE - 2, HINT_SIZE - 2);
  ctx.fillStyle = '#fff';
  if (label === 'TRIANGLE') {
    drawTriangle(ctx, x + HINT_SIZE / 2, y + 3, 8);
    return;
  }
  ctx.font = '8px "Press Start 2P", monospace';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + HINT_SIZE / 2 + 0.5, y + 3);
  ctx.textAlign = 'left';
}

export function drawProgress(ctx, progress, centerX, y, width = 24) {
  const x = Math.round(centerX - width / 2);
  ctx.fillStyle = PROGRESS_BG;
  ctx.fillRect(x - 1, y - 1, width + 2, 6);
  ctx.fillStyle = PROGRESS_FILL;
  ctx.fillRect(x, y, Math.round(width * Math.min(Math.max(progress, 0), 1)), 4);
}

/**
 * @param {import('../game/interaction/interaction-controller.js').InteractionController} interaction
 * @param {{ footX: number, footY: number }} foot  позиция ног игрока на холсте
 * @param {{ x: number, y: number }} cam
 * @param {string} interactLabel  подпись кнопки по последнему устройству
 * @param {(ctx, text, x, y) => void} drawText
 */
export function drawInteraction(ctx, interaction, foot, cam, interactLabel, drawText, hintOffsetX = 0, frameRect = null) {
  const target = interaction.hintTarget;
  if (frameRect) {
    // Рамка уже в координатах экрана (например, вокруг слота стеллажа).
    drawFrame(ctx, frameRect.x, frameRect.y, frameRect.w, frameRect.h);
  } else if (target) {
    const { x, y, w, h } = target.rect;
    drawFrame(ctx, x - cam.x, y - cam.y, w, h);
  }

  const headY = foot.footY - HEAD_OFFSET;
  if (interaction.hold) {
    drawProgress(ctx, interaction.hold.progress, foot.footX, headY - 8);
  } else if (target) {
    drawHint(ctx, interactLabel, foot.footX + hintOffsetX, headY);
  }

  if (interaction.message) {
    drawText(ctx, interaction.message.text, Math.max(4, foot.footX - 60), headY - 26, '#ffb3b3');
  }
}

// HUD (docs/09 §2): всегда на экране, скрыть нельзя.
//   слева сверху — баланс и «День N»;
//   справа сверху — время (24 ч; пока магазин закрыт — 08:00) и статус «ОТКРЫТ» (зелёный) / «ЗАКРЫТ» (красный);
//   слева снизу — репутация (значение и шкала) и «Уровень N»; на сенсорном экране — в верхнем ряду после «День N»,
//   иначе их закрывает джойстик (этап 15г, решение пользователя 2026-12-08);
//   справа снизу — уведомления (docs/09 §10). Ping — этап 14.
// Плюс итоги дня (5 с) и экран поражения поверх мира.
// Иконки монеты, календаря, часов, звезды и типов уведомлений — лист extra.png (этап 15б, ВРЕМЕННО нарисованы Claude).
// ВРЕМЕННО: цвета шкалы репутации.

import { formatClock } from '../game/economy/day-cycle.js';
import { drawPixelText } from './pixel-shapes.js';
import { EXTRA_SPRITES } from './sprite-catalog.js';
import { UI_TEXT_COLOR, UI_WARNING_COLOR, drawUiPanel, uiContentWidth, uiPanelSize } from './ui-container.js';

const MARGIN = 6;
const GAP = 4;
const CHAR_W = 8;
const OPEN_COLOR = '#2e7d32';
const CLOSED_COLOR = '#b3261e';
const PLUS_COLOR = '#9be37a';
const MINUS_COLOR = '#ff9a9a';

/** Денежный формат: $15000 или $14964.80. */
export function formatMoney(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rest = abs % 100;
  return sign + '$' + dollars + (rest ? '.' + String(rest).padStart(2, '0') : '');
}

/** Цвет шкалы репутации по диапазону (диапазоны — как множители потока, docs/04 §7). ВРЕМЕННО: цвета. */
export function reputationColor(value) {
  if (value < 20) return '#d64541';
  if (value < 40) return '#e8873a';
  if (value < 60) return '#e8d44d';
  if (value < 80) return '#9bd45a';
  return '#4caf50';
}

/**
 * Где панель «Уровень N»: справа от репутации — внизу слева, а на сенсорном экране — в верхнем ряду после «День N».
 * Нужна кнопке «Чат» (main.js), которая стоит справа от этой панели.
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function levelPanelBox(game, height, { touch = false } = {}) {
  const rep = Math.max(0, Math.min(100, Math.round(game.reputation)));
  const panelW = (text, withIcon) => uiPanelSize(uiContentWidth(text, withIcon)).w;
  const repX = touch
    ? MARGIN + panelW(formatMoney(game.balanceCents), true) + GAP + panelW(`День ${game.day.day}`, true) + GAP
    : MARGIN;
  const size = uiPanelSize(uiContentWidth(`Уровень ${game.progression.level}`));
  return { x: repX + panelW(`${rep}/100`, true) + GAP, y: touch ? MARGIN : height - MARGIN - 22 - 6, w: size.w, h: size.h };
}

/** Иконка листа extra.png для панели HUD. */
const icon = (assets, id) => ({ image: assets.extra, rect: EXTRA_SPRITES[id] });

/**
 * Левый край панели часов справа сверху (статус «ОТКРЫТ»/«ЗАКРЫТ» — 6 знаков, часы — 5 знаков с иконкой):
 * FPS и индикатор связи ставятся левее (пользователь 2026-12-08: FPS не должен налезать на часы).
 */
export function hudClockLeft(width) {
  const statusW = uiPanelSize(6 * CHAR_W).w;
  const clockW = uiPanelSize(uiContentWidth('00:00', true)).w;
  return width - MARGIN - statusW - GAP - clockW;
}

/**
 * @param {{ touch?: boolean }} [options]  touch — сенсорное управление: репутация и уровень в верхнем ряду
 * @returns {number} нижний край HUD слева сверху (под ним — отладочные строки)
 */
export function drawHud(ctx, assets, game, width, height, { touch = false } = {}) {
  const atlas = assets.atlas;
  // Слева сверху: баланс и день.
  const balance = drawUiPanel(ctx, atlas, formatMoney(game.balanceCents), MARGIN, MARGIN, { icon: icon(assets, 'icon-coin') });
  const dayPanel = drawUiPanel(ctx, atlas, `День ${game.day.day}`, balance.x + balance.w + GAP, MARGIN, { icon: icon(assets, 'icon-calendar') });
  // Каждое изменение баланса — отдельной строкой под ним (docs/09 §2), гаснет через пару секунд.
  let y = MARGIN + balance.h + 2;
  for (const change of game.balanceChanges) {
    const label = (change.cents >= 0 ? '+' : '') + formatMoney(change.cents);
    drawPixelText(ctx, label, MARGIN + 4, y, change.cents >= 0 ? PLUS_COLOR : MINUS_COLOR);
    y += 11;
  }

  // Справа сверху: время и статус.
  const status = game.day.isOpen ? 'ОТКРЫТ' : 'ЗАКРЫТ';
  const statusW = uiPanelSize(status.length * CHAR_W).w;
  const statusPanel = drawUiPanel(ctx, atlas, status, width - MARGIN - statusW, MARGIN, { color: game.day.isOpen ? OPEN_COLOR : CLOSED_COLOR });
  const clock = formatClock(game.day.minutes);
  const clockW = uiPanelSize(uiContentWidth(clock, true)).w;
  drawUiPanel(ctx, atlas, clock, statusPanel.x - GAP - clockW, MARGIN, { icon: icon(assets, 'icon-clock') });

  // Слева снизу: репутация со шкалой и уровень.
  const rep = Math.max(0, Math.min(100, Math.round(game.reputation)));
  const repX = touch ? dayPanel.x + dayPanel.w + GAP : MARGIN;
  const repPanel = drawUiPanel(ctx, atlas, `${rep}/100`, repX, touch ? MARGIN : height - MARGIN - 22 - 6, { icon: icon(assets, 'icon-star') });
  const barW = repPanel.w;
  ctx.fillStyle = '#1b1f26';
  ctx.fillRect(repX, repPanel.y + repPanel.h + 1, barW, 4);
  ctx.fillStyle = reputationColor(rep);
  ctx.fillRect(repX + 1, repPanel.y + repPanel.h + 2, Math.round(((barW - 2) * rep) / 100), 2);
  drawUiPanel(ctx, atlas, `Уровень ${game.progression.level}`, repPanel.x + repPanel.w + GAP, repPanel.y);
  // Изменение репутации — короткая надпись у шкалы (docs/09 §5), гаснет через пару секунд:
  // над панелью, а в верхнем ряду — под шкалой.
  let repY = touch ? repPanel.y + repPanel.h + 7 : repPanel.y - 11;
  for (const change of game.rep?.changes ?? []) {
    const label = (change.delta > 0 ? '+' : '') + change.delta;
    drawPixelText(ctx, label, repX + 4, repY, change.delta > 0 ? PLUS_COLOR : MINUS_COLOR);
    repY += touch ? 11 : -11;
  }

  return y;
}

/** Тип уведомления различается цветом текста и иконкой (docs/09 §10). */
const NOTIFICATION_COLORS = { info: UI_TEXT_COLOR, success: OPEN_COLOR, warning: UI_WARNING_COLOR, error: CLOSED_COLOR };
const NOTIFICATION_ICONS = { info: 'icon-info', success: 'icon-success', warning: 'icon-warning', error: 'icon-error' };

/** Уведомления справа снизу: новые — снизу, старые — выше. */
export function drawNotifications(ctx, assets, notifications, width, height) {
  let bottom = height - MARGIN;
  for (let i = notifications.visible.length - 1; i >= 0; i -= 1) {
    const n = notifications.visible[i];
    const size = uiPanelSize(uiContentWidth(n.text, true));
    const iconId = NOTIFICATION_ICONS[n.type] ?? NOTIFICATION_ICONS.info;
    drawUiPanel(ctx, assets.atlas, n.text, width - MARGIN - size.w, bottom - size.h, { color: NOTIFICATION_COLORS[n.type], icon: icon(assets, iconId) });
    bottom -= size.h + GAP;
  }
}

/** Затемнение и рамка для итогов и поражения. */
function drawDialog(ctx, width, height, lines) {
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(0, 0, width, height);
  const w = Math.max(...lines.map((l) => l.text.length)) * CHAR_W + 32;
  const h = lines.length * 14 + 24;
  const x = Math.round((width - w) / 2);
  const y = Math.round((height - h) / 2);
  ctx.fillStyle = '#e9f1d8';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#5b6b4f';
  ctx.fillRect(x, y, w, 2);
  ctx.fillRect(x, y + h - 2, w, 2);
  ctx.fillRect(x, y, 2, h);
  ctx.fillRect(x + w - 2, y, 2, h);
  lines.forEach((line, i) => {
    const tx = line.center ? Math.round(x + (w - line.text.length * CHAR_W) / 2) : x + 16;
    drawPixelText(ctx, line.text, tx, y + 12 + i * 14, line.color ?? UI_TEXT_COLOR, null);
  });
}

/** Строки итогов: выручка, расходы по статьям, прибыль, продано штук (пользователь 2026-12-07). */
export function summaryLines(day, stats, reputation = null) {
  const lines = [
    { text: `Итоги дня ${day}`, center: true },
    { text: `Выручка: ${formatMoney(stats.revenueCents)}` },
    { text: 'Расходы:' },
  ];
  if (stats.expenses.length === 0) lines.push({ text: '  нет' });
  for (const e of stats.expenses) lines.push({ text: `  ${e.label}: -${formatMoney(e.cents)}`, color: CLOSED_COLOR });
  lines.push({ text: `Прибыль: ${formatMoney(stats.profitCents)}`, color: stats.profitCents >= 0 ? OPEN_COLOR : CLOSED_COLOR });
  lines.push({ text: `Продано: ${stats.unitsSold} шт.` });
  if (reputation) {
    const delta = reputation.to - reputation.from;
    const sign = delta > 0 ? '+' : '';
    lines.push({
      text: `Репутация: ${reputation.to}/100 (${sign}${delta})`,
      color: delta > 0 ? OPEN_COLOR : delta < 0 ? CLOSED_COLOR : UI_TEXT_COLOR,
    });
  }
  return lines;
}

export function drawDaySummary(ctx, summary, width, height) {
  drawDialog(ctx, width, height, summaryLines(summary.day, summary.stats, summary.reputation));
}

export function drawDefeat(ctx, defeat, width, height) {
  drawDialog(ctx, width, height, [
    { text: 'ПОРАЖЕНИЕ', center: true, color: CLOSED_COLOR },
    { text: `${defeat.reason}.` },
    { text: `День ${defeat.day}` },
    ...summaryLines(defeat.day, defeat.stats).slice(1),
  ]);
}

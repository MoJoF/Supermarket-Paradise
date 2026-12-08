// Соединение с сервером на экране (этап 14б, docs/03 §12, §16, docs/09 §2 «Соединение»).
//   - Индикатор ping рядом с часами — 5 делений (S14б-6), без ответа — красный крестик; нажатие — подробности.
//   - Переподключение: мир затемнён, «Переподключение…» (docs/03 §12).
//   - Сервер молчит 3 с — «Ожидание ответа сервера»; Host без связи — «Host отключился, ожидание N с» (S14б-2).
//   - 14г: перезапуск сервера — «Сервер перезапускается, переподключение…» и сколько ещё пробовать (S14г-6);
//     время комнаты стоит — «Пауза: ждём Host» / «Пауза: сервер перегружен» (docs/03 §18–19).
// Рисуется на верхнем холсте (поверх меню и компьютера). ВРЕМЕННО: вид делений и цвета — до графики этапа 15.

import { pingBars } from '../net/protocol.js';
import { drawPixelText } from '../rendering/pixel-shapes.js';
import { drawUiPanel, uiPanelSize } from '../rendering/ui-container.js';

/** Размер индикатора в пикселях мира. */
export const INDICATOR_SIZE = { w: 18, h: 14 };

const BAR_ON = '#4caf50';
const BAR_OFF = '#3a4150';
const CROSS = '#d64541';
const BACK = '#1b1f26';

/** Деления: 5 столбиков растущей высоты; 0 — красный крестик. */
export function drawPingIndicator(ctx, ping, x, y) {
  const { w, h } = INDICATOR_SIZE;
  ctx.fillStyle = BACK;
  ctx.fillRect(x, y, w, h);
  const bars = pingBars(ping);
  if (bars === 0) {
    ctx.fillStyle = CROSS;
    for (let i = 0; i < 8; i += 1) {
      ctx.fillRect(x + 5 + i, y + 3 + i, 1, 1);
      ctx.fillRect(x + 12 - i, y + 3 + i, 1, 1);
    }
    return;
  }
  for (let i = 0; i < 5; i += 1) {
    const barH = 2 + i * 2;
    ctx.fillStyle = i < bars ? BAR_ON : BAR_OFF;
    ctx.fillRect(x + 2 + i * 3, y + h - 2 - barH, 2, barH);
  }
}

/** Подробности под индикатором: ping, потери, состояние (docs/03 §16). */
export function drawConnectionDetails(ctx, atlas, net, right, top) {
  const lines = [
    `Ping: ${net.ping === null ? 'нет ответа' : `${net.ping} мс`}`,
    `Потери: ${Math.round(net.loss * 100)}%`,
    `Связь: ${net.link === 'reconnecting' ? 'переподключение' : net.waiting ? 'ожидание' : 'есть'}`,
  ];
  let y = top;
  for (const text of lines) {
    const size = uiPanelSize(text.length * 8);
    drawUiPanel(ctx, atlas, text, right - size.w, y);
    y += size.h + 2;
  }
}

/** Где под надписью перезапуска стоит кнопка «В главное меню», пиксели мира от верха. */
export const RESTART_BUTTON_Y = 22;

/** Надпись по центру сверху. */
function banner(ctx, atlas, text, width, y) {
  const size = uiPanelSize(text.length * 8);
  drawUiPanel(ctx, atlas, text, Math.round((width - size.w) / 2), y, { color: '#b3261e' });
}

/**
 * Затемнение и надписи соединения.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} atlas
 * @param {import('../net/net-client.js').NetClient} net
 */
export function drawConnectionState(ctx, atlas, net, width, height) {
  if (net.link === 'reconnecting') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(0, 0, width, height);
    const lines = net.restarting
      ? ['Сервер перезапускается, переподключение…', `Ещё до ${net.restartSecondsLeft ?? 0} с`]
      : ['Переподключение…'];
    if (net.restarting) {
      // Окно перезапуска — плашка под текстом и кнопкой «В главное меню» (она DOM, RESTART_BUTTON_Y ниже центра):
      // надпись читается и поверх меню паузы.
      const w = Math.max(...lines.map((t) => t.length * 8)) + 24;
      ctx.fillStyle = 'rgba(16, 20, 26, 0.92)';
      ctx.fillRect(Math.round((width - w) / 2), Math.round(height / 2) - 26, w, RESTART_BUTTON_Y + 50);
    }
    lines.forEach((text, i) => {
      drawPixelText(ctx, text, Math.round((width - text.length * 8) / 2), Math.round(height / 2) - 4 - (lines.length - 1) * 6 + i * 12, '#ffffff', null);
    });
    return;
  }
  // Ниже подробностей ping (они справа сверху под индикатором) и кнопки «||».
  let y = 104;
  if (net.waiting) {
    banner(ctx, atlas, 'Ожидание ответа сервера', width, y);
    y += 26;
  }
  const away = net.role === 'guest' ? net.hostAwaySeconds : null;
  if (away !== null) {
    banner(ctx, atlas, `Host отключился, ожидание ${away} с`, width, y);
    y += 26;
  }
  if (net.paused) banner(ctx, atlas, net.paused === 'host' ? 'Пауза: ждём Host' : 'Пауза: сервер перегружен', width, y);
}

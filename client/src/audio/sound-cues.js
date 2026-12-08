// Когда звучат эффекты (этап 15а): раз в кадр снимается «звуковое состояние» игры и сравнивается с прошлым
// кадром. Один способ для одиночной игры и мультиплеера — сервер и так присылает всё нужное (docs/03 §11).
// Звуки кассы и тревоги — только если игрок в торговом зале (иначе кассы звенели бы на складе).
// Сменилась игра или комната (загрузка, вход, выход) — первый кадр ничего не играет.

import { SCENE_ID } from '../game/world/scenes.js';

/**
 * @param {import('../game/game.js').Game} game
 * @param {{ room?: string, panel?: string }} [ui]  room — комната мультиплеера (или 'solo'), panel — экран меню паузы
 */
export function captureSoundState(game, { room = 'solo', panel = 'closed' } = {}) {
  const carrying = game.carrying;
  const scans = new Map();
  for (const c of game.customers.customers) if (c.scanned > 0) scans.set(c.id, c.scanned);
  return {
    game,
    room,
    sceneId: game.player?.sceneId ?? null,
    carried: carrying ? { id: carrying.id, count: carrying.count ?? 0 } : null,
    scans,
    revenue: game.ledger.grossRevenueCents,
    purchases: game.ledger.today.get('purchases') ?? 0,
    alarm: game.alarmSeconds > 0,
    summary: Boolean(game.daySummary),
    notices: [...game.notifications.visible],
    panel,
    computer: Boolean(game.computerOpen),
  };
}

/** Звук уведомления по типу; из нескольких новых за кадр — самый важный. */
const NOTICE_SOUNDS = { error: 'error', warning: 'error', success: 'success', info: 'notify' };
const NOTICE_ORDER = ['error', 'success', 'notify'];

/** Открытие / закрытие экрана: closed → что-то — open; что-то → closed — close; смена экрана — open. */
function panelCue(before, after) {
  if (before === after) return null;
  return after === 'closed' ? 'close' : 'open';
}

/**
 * Какие звуки сыграть при переходе prev → next.
 * @returns {string[]} имена звуков из SOUND_RECIPES, без повторов
 */
export function soundCues(prev, next) {
  if (!prev || prev.game !== next.game || prev.room !== next.room) return [];
  const cues = new Set();

  // Свои руки.
  const a = prev.carried;
  const b = next.carried;
  if (!a && b) cues.add('pickup');
  else if (a && !b) cues.add('putdown');
  else if (a && b && a.id !== b.id) cues.add('pickup');
  else if (a && b && b.count > a.count) cues.add('pickup');
  else if (a && b && b.count < a.count) cues.add('putdown');

  // Касса и тревога — слышны в торговом зале.
  if (next.sceneId === SCENE_ID.HALL) {
    for (const [id, scanned] of next.scans) if (scanned > (prev.scans.get(id) ?? 0)) cues.add('scan');
    if (next.revenue > prev.revenue) cues.add('payment');
    if (next.alarm && !prev.alarm) cues.add('alarm');
  }

  // Заказ: вырос расход на закупки (коробки сразу на улице, docs/07 §8). Новый день обнуляет — не звук.
  if (next.purchases < prev.purchases) cues.add('delivery');
  if (next.summary && !prev.summary) cues.add('day-end');

  // Новые уведомления на экране.
  const shown = new Set(prev.notices);
  const fresh = next.notices.filter((n) => !shown.has(n)).map((n) => NOTICE_SOUNDS[n.type] ?? 'notify');
  const notice = NOTICE_ORDER.find((name) => fresh.includes(name));
  if (notice) cues.add(notice);

  // Экраны: меню паузы (и его разделы), компьютер.
  const panel = panelCue(prev.panel, next.panel) ?? panelCue(prev.computer ? 'computer' : 'closed', next.computer ? 'computer' : 'closed');
  if (panel) cues.add(panel);

  return [...cues];
}

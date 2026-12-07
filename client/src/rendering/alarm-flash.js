// Мигание антикражных ворот с учётом настройки «Вспышки и мигание» (docs/10 §10).
// Решение пользователя 2026-12-07 (S12а-7):
//   normal  — 4 раза в секунду, полная подсветка;
//   reduced — 1 раз в секунду, подсветка бледнее (ВРЕМЕННО: половина яркости);
//   off     — без мигания: подсветка горит ровно, пока идёт тревога.
// Уведомление «Кража!» от настройки не зависит.

/**
 * @param {number} alarmSeconds  сколько ещё длится тревога
 * @param {'normal' | 'reduced' | 'off'} mode
 * @returns {number} непрозрачность подсветки ворот: 0 — не рисовать
 */
export function alarmFlashAlpha(alarmSeconds, mode = 'normal') {
  if (!(alarmSeconds > 0)) return 0;
  if (mode === 'off') return 1;
  if (mode === 'reduced') return Math.floor(alarmSeconds) % 2 === 0 ? 0.5 : 0;
  return Math.floor(alarmSeconds * 4) % 2 === 0 ? 1 : 0;
}

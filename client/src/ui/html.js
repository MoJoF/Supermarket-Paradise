// Общие мелочи для панелей компьютера.

/** Экранирует текст для вставки в HTML. */
export const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** Панели, над которыми сейчас зажата кнопка мыши или палец. */
const pressedPanels = new Set();

/**
 * Пока кнопка зажата над панелью, её нельзя перерисовывать: при нажатии поле ввода теряет фокус,
 * данные меняются, и если заменить кнопку до отпускания, клик пропадает (первый «Оформить заказ»
 * не срабатывал). Вызывается один раз в конструкторе панели.
 */
export function holdRenderWhilePressed(root) {
  root.addEventListener('pointerdown', () => pressedPanels.add(root));
  const release = () => pressedPanels.delete(root);
  // click приходит после pointerup: снимать блок после него, чтобы обработчик клика увидел ту же кнопку.
  window.addEventListener('pointerup', () => setTimeout(release, 0));
  window.addEventListener('pointercancel', release);
}

/**
 * Поле ввода в фокусе: пока игрок печатает или открыт список, панель не перерисовывается —
 * иначе пропали бы фокус и текст. Галочки и кнопки перерисовке не мешают.
 */
export function isEditing(root) {
  if (pressedPanels.has(root)) return true;
  const active = document.activeElement;
  if (!root.contains(active)) return false;
  return active.tagName === 'SELECT' || (active.tagName === 'INPUT' && active.type !== 'checkbox');
}

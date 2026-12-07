// Выбор пунктов меню клавиатурой и геймпадом (этап 12а): меню паузы, настройки, компьютер.
// Стрелки / WASD / крестовина / стик двигают фокус, E / A (×) нажимает. Мышь и касание нажимают напрямую.
//   Вверх / вниз — предыдущий / следующий пункт (по кругу).
//   Влево / вправо — у ползунка и числового поля меняют значение, у выпадающего списка и переключателя
//   с вариантами — вариант; у обычной кнопки — соседний пункт.
// Вкладки и кнопка закрытия (data-nav-skip) в выбор не входят: вкладки — LB / RB, закрыть — B / Esc
// (решение пользователя 2026-12-07). Фокус при открытии — сразу на первом пункте содержимого.

/** Шаг ползунка при выборе влево / вправо. ВРЕМЕННО. */
export const RANGE_STEP = 10;

/** Следующий индекс по кругу. count = 0 → -1. */
export function stepIndex(index, count, dir) {
  if (count <= 0) return -1;
  if (index < 0) return dir < 0 ? count - 1 : 0;
  return (((index + dir) % count) + count) % count;
}

const FOCUSABLE = 'button, input:not([type="hidden"]), select';

/** Видимые и доступные пункты меню в порядке документа (без вкладок и кнопки закрытия). */
export function focusableItems(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter(
    (el) => !el.disabled && !el.closest('[hidden]') && !el.closest('[data-nav-skip]') && el.getClientRects().length > 0,
  );
}

/** Ставит фокус на первый пункт, если фокус не на пункте этого меню. */
export function ensureFocus(root) {
  const items = focusableItems(root);
  if (items.length > 0 && !items.includes(root.ownerDocument.activeElement)) items[0].focus({ preventScroll: true });
}

/** Ставит фокус на пункт с номером index (после перерисовки панели: тот же пункт по порядку). */
export function focusItemAt(root, index) {
  const items = focusableItems(root);
  if (items.length === 0) return;
  const item = items[Math.min(Math.max(index, 0), items.length - 1)];
  item.focus({ preventScroll: true });
  item.scrollIntoView?.({ block: 'nearest' });
}

/** Номер пункта в фокусе; -1 — фокус не на пункте. */
export function focusedIndex(root) {
  return focusableItems(root).indexOf(root.ownerDocument.activeElement);
}

function moveFocus(root, dir) {
  const items = focusableItems(root);
  const next = items[stepIndex(items.indexOf(root.ownerDocument.activeElement), items.length, dir)];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView?.({ block: 'nearest' });
}

function fire(el, ...types) {
  for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true }));
}

/** Меняет значение пункта влево / вправо. @returns {boolean} пункт умеет менять значение */
function adjust(el, dir) {
  if (el.tagName === 'SELECT') {
    const index = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + dir));
    if (index !== el.selectedIndex) {
      el.selectedIndex = index;
      fire(el, 'input', 'change');
    }
    return true;
  }
  if (el.type === 'range' || el.type === 'number') {
    const step = el.type === 'range' ? RANGE_STEP : Number(el.step) || 1;
    const min = el.min === '' ? -Infinity : Number(el.min);
    const max = el.max === '' ? Infinity : Number(el.max);
    const value = Math.min(max, Math.max(min, (Number(el.value) || 0) + dir * step));
    el.value = String(value);
    fire(el, 'input', 'change');
    return true;
  }
  if (el.dataset.cycle !== undefined) {
    el.dispatchEvent(new CustomEvent('menu-cycle', { detail: dir, bubbles: true }));
    return true;
  }
  return false;
}

/**
 * Обрабатывает один шаг ввода меню.
 * @param {HTMLElement} root
 * @param {{ nav: {x:number,y:number}, select: boolean }} input
 */
export function handleMenuInput(root, { nav, select }) {
  const active = root.ownerDocument.activeElement;
  const focused = focusableItems(root).includes(active) ? active : null;
  if (!focused && (nav.x !== 0 || nav.y !== 0 || select)) {
    // Фокуса нет (после перерисовки или щелчка мимо) — первый шаг только ставит его на первый пункт.
    ensureFocus(root);
    return;
  }
  if (nav.y !== 0) moveFocus(root, nav.y);
  else if (nav.x !== 0 && !adjust(focused, nav.x)) moveFocus(root, nav.x);
  if (select) {
    // Кнопка и галочка нажимаются; у полей и списков значение меняется влево / вправо.
    if (focused.tagName === 'BUTTON' || focused.type === 'checkbox') focused.click();
  }
}

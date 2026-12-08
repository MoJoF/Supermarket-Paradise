// Выбор пунктов меню клавиатурой и геймпадом (этап 12а): меню паузы, настройки, компьютер.
// Стрелки / WASD / крестовина / стик двигают фокус, E / A (×) нажимает. Мышь и касание нажимают напрямую.
//   Вверх / вниз — предыдущий / следующий пункт (по кругу).
//   Влево / вправо — у ползунка и числового поля меняют значение, у выпадающего списка и переключателя
//   с вариантами — вариант; у обычной кнопки — соседний пункт.
// Вкладки и кнопка закрытия (data-nav-skip) в выбор не входят: вкладки — LB / RB, закрыть — B / Esc
// (решение пользователя 2026-12-07). Фокус при открытии — сразу на первом пункте содержимого.
// Выпадающий список: E / A открывает свой список вариантов (системный список браузера геймпаду
// недоступен; пользователь 2026-12-07), вверх / вниз — вариант, E / A — выбрать, B / Esc / Q — закрыть.

/** Шаг ползунка при выборе влево / вправо. ВРЕМЕННО. */
export const RANGE_STEP = 10;

/** Следующий индекс по кругу. count = 0 → -1. */
export function stepIndex(index, count, dir) {
  if (count <= 0) return -1;
  if (index < 0) return dir < 0 ? count - 1 : 0;
  return (((index + dir) % count) + count) % count;
}

const FOCUSABLE = 'button, input:not([type="hidden"]), select';

/** Кто слушает перемещение выбора (звук интерфейса, этап 15а). */
let moveListener = () => {};

/** @param {() => void} listener  вызывается, когда выбор в меню или в списке вариантов сдвинулся */
export function onMenuMove(listener) {
  moveListener = listener;
}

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
  if (next && next !== root.ownerDocument.activeElement) moveListener();
  next?.focus({ preventScroll: true });
  next?.scrollIntoView?.({ block: 'nearest' });
}

function fire(el, ...types) {
  for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true }));
}

/** Меняет значение пункта влево / вправо. @returns {boolean} пункт умеет менять значение */
function adjust(el, dir) {
  if (el.tagName === 'SELECT') {
    // Неактивные варианты (например, должность без слота) пропускаются.
    let index = el.selectedIndex + dir;
    while (index >= 0 && index < el.options.length && el.options[index].disabled) index += dir;
    if (index >= 0 && index < el.options.length && index !== el.selectedIndex) {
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

// ---------- свой выпадающий список ----------

/** @type {{ select: HTMLSelectElement, box: HTMLElement, index: number } | null} */
let picker = null;
let outsideListener = null;

/** Открыт ли список вариантов. */
export function menuPickerOpen() {
  return picker !== null;
}

/** Закрывает список вариантов. @returns {boolean} был открыт */
export function closeMenuPicker() {
  if (!picker) return false;
  picker.box.remove();
  const { select } = picker;
  picker = null;
  if (select.isConnected) select.focus({ preventScroll: true });
  return true;
}

function nextEnabled(options, index, dir) {
  let i = index + dir;
  while (i >= 0 && i < options.length && options[i].disabled) i += dir;
  return i >= 0 && i < options.length ? i : index;
}

function highlightPicker() {
  [...picker.box.children].forEach((item, i) => item.classList.toggle('active', i === picker.index));
  picker.box.children[picker.index]?.scrollIntoView?.({ block: 'nearest' });
}

function choosePicker(index) {
  const { select } = picker;
  closeMenuPicker();
  if (index === select.selectedIndex || select.options[index]?.disabled) return;
  select.selectedIndex = index;
  fire(select, 'input', 'change');
}

/**
 * Открывает список вариантов под выпадающим списком (поверх меню, в его шрифте), не выходя за меню.
 * @param {HTMLSelectElement} select
 * @param {HTMLElement} [bounds]  меню, в границах которого показывать список
 */
export function openMenuPicker(select, bounds = select.ownerDocument.body) {
  closeMenuPicker();
  const doc = select.ownerDocument;
  const box = doc.createElement('div');
  box.className = 'menu-picker';
  box.setAttribute('role', 'listbox');
  [...select.options].forEach((option, i) => {
    const item = doc.createElement('div');
    item.className = 'menu-picker-item';
    item.setAttribute('role', 'option');
    item.textContent = option.textContent;
    if (option.disabled) item.classList.add('disabled');
    // Мышь и касание тоже выбирают; pointerdown не забирает фокус у списка.
    item.addEventListener('pointerdown', (event) => event.preventDefault());
    item.addEventListener('click', () => {
      if (!option.disabled && picker) choosePicker(i);
    });
    box.append(item);
  });
  const rect = select.getBoundingClientRect();
  const style = doc.defaultView.getComputedStyle(select);
  Object.assign(box.style, { left: `${rect.left}px`, minWidth: `${rect.width}px`, fontSize: style.fontSize, fontFamily: style.fontFamily });
  doc.body.append(box);
  if (!outsideListener) {
    // Щелчок мимо списка закрывает его.
    outsideListener = (event) => {
      if (picker && !picker.box.contains(event.target)) closeMenuPicker();
    };
    doc.addEventListener('pointerdown', outsideListener, true);
  }
  // Не помещается снизу — открыть вверх; не помещается и вверх — прижать к нижнему краю меню.
  const area = bounds.getBoundingClientRect();
  box.style.maxHeight = `${area.height}px`;
  const height = box.getBoundingClientRect().height;
  let top = rect.bottom;
  if (top + height > area.bottom) top = rect.top - height >= area.top ? rect.top - height : Math.max(area.top, area.bottom - height);
  box.style.top = `${top}px`;
  picker = { select, box, index: Math.max(0, select.selectedIndex) };
  highlightPicker();
}

/** Ввод, пока список открыт: вверх / вниз — вариант, выбор — подтвердить. */
function pickerInput({ nav, select }) {
  // Список исчез (панель перерисовалась, вкладку сменили) — закрыть.
  if (!picker.select.isConnected || picker.select.getClientRects().length === 0) {
    closeMenuPicker();
    return;
  }
  const dir = nav.y || nav.x;
  if (dir !== 0) {
    const index = nextEnabled(picker.select.options, picker.index, dir);
    if (index !== picker.index) moveListener();
    picker.index = index;
    highlightPicker();
  }
  if (select) choosePicker(picker.index);
}

/**
 * Обрабатывает один шаг ввода меню.
 * @param {HTMLElement} root
 * @param {{ nav: {x:number,y:number}, select: boolean }} input
 */
export function handleMenuInput(root, { nav, select }) {
  if (picker) {
    pickerInput({ nav, select });
    return;
  }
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
    // Кнопка и галочка нажимаются; выпадающий список открывается; у полей значение меняется влево / вправо.
    if (focused.tagName === 'BUTTON' || focused.type === 'checkbox') focused.click();
    else if (focused.tagName === 'SELECT') openMenuPicker(focused, root);
  }
}

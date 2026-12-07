// Положение и размер сенсорного управления (docs/10 §7; решение пользователя 2026-12-07, S12а-4).
// Режим расстановки: джойстик и кнопка E перетаскиваются пальцем, размер — ползунками;
// кнопки Q, R и «< >» двигаются и масштабируются вместе с E. «Готово» сохраняет, «По умолчанию» — сброс.
//
// Положение хранится как смещение от места по умолчанию в долях окна (dx, dy), размер — множитель
// (settings-store: TOUCH_SCALE_MIN … TOUCH_SCALE_MAX). Смещение применяется CSS-свойством translate,
// поэтому разметка и getBoundingClientRect джойстика продолжают работать как раньше.

import { TOUCH_SCALE_MAX, TOUCH_SCALE_MIN } from '../settings/settings-store.js';

/**
 * Применяет расположение к элементам.
 * @param {{ joystick: {dx:number,dy:number,scale:number}, action: {dx:number,dy:number,scale:number} }} layout
 * @param {{ root: HTMLElement, joystick: HTMLElement[], action: HTMLElement[] }} elements
 * @param {{ innerWidth: number, innerHeight: number }} win
 */
export function applyTouchLayout(layout, elements, win) {
  elements.root.style.setProperty('--joystick-scale', String(layout.joystick.scale));
  elements.root.style.setProperty('--action-scale', String(layout.action.scale));
  for (const group of ['joystick', 'action']) {
    const { dx, dy } = layout[group];
    const value = dx === 0 && dy === 0 ? '' : `${Math.round(dx * win.innerWidth)}px ${Math.round(dy * win.innerHeight)}px`;
    for (const el of elements[group]) el.style.translate = value;
  }
}

/**
 * Смещение группы после перетаскивания так, чтобы её центр остался в окне.
 * @param {{ left:number, top:number, width:number, height:number }} baseRect  прямоугольник без смещения, px
 * @param {number} dxPx  желаемое смещение, px
 * @param {number} dyPx
 * @returns {{ dx: number, dy: number }} доли окна
 */
export function clampOffset(baseRect, dxPx, dyPx, win) {
  const cx = baseRect.left + baseRect.width / 2;
  const cy = baseRect.top + baseRect.height / 2;
  const x = Math.min(win.innerWidth, Math.max(0, cx + dxPx)) - cx;
  const y = Math.min(win.innerHeight, Math.max(0, cy + dyPx)) - cy;
  return { dx: x / win.innerWidth, dy: y / win.innerHeight };
}

export class TouchLayoutEditor {
  /**
   * @param {HTMLElement} panel  #touch-editor
   * @param {{ root: HTMLElement, joystick: HTMLElement[], action: HTMLElement[] }} elements
   * @param {object} options
   * @param {() => object} options.getLayout  текущее расположение (settings.touch)
   * @param {() => void} options.onChange  применить и сохранить
   * @param {() => void} options.onDone
   * @param {() => object} options.defaults
   */
  constructor(panel, elements, { getLayout, onChange, onDone, defaults }) {
    this.panel = panel;
    this.elements = elements;
    this.getLayout = getLayout;
    this.onChange = onChange;
    this.onDone = onDone;
    this.defaults = defaults;
    this.active = false;
    this.drag = null;
    this.onPointerDown = (e) => this.#pointerDown(e);
    this.onPointerMove = (e) => this.#pointerMove(e);
    this.onPointerUp = (e) => this.#pointerUp(e);
    panel.addEventListener('click', (e) => this.#onClick(e));
    panel.addEventListener('input', (e) => this.#onInput(e));
  }

  start() {
    this.active = true;
    this.elements.root.classList.add('touch-editing');
    this.panel.hidden = false;
    this.#render();
    // Захват до обработчиков джойстика и кнопок: в режиме расстановки они не срабатывают.
    document.addEventListener('pointerdown', this.onPointerDown, true);
    document.addEventListener('pointermove', this.onPointerMove, true);
    document.addEventListener('pointerup', this.onPointerUp, true);
    document.addEventListener('pointercancel', this.onPointerUp, true);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.drag = null;
    this.elements.root.classList.remove('touch-editing');
    this.panel.hidden = true;
    document.removeEventListener('pointerdown', this.onPointerDown, true);
    document.removeEventListener('pointermove', this.onPointerMove, true);
    document.removeEventListener('pointerup', this.onPointerUp, true);
    document.removeEventListener('pointercancel', this.onPointerUp, true);
  }

  #render() {
    const layout = this.getLayout();
    const slider = (group, label) => {
      const percent = Math.round(layout[group].scale * 100);
      return `<label class="touch-editor-row"><span>${label}</span>
        <input type="range" min="${TOUCH_SCALE_MIN * 100}" max="${TOUCH_SCALE_MAX * 100}" step="5" value="${percent}" data-scale="${group}">
        <span data-scale-label="${group}">${percent}%</span></label>`;
    };
    this.panel.innerHTML = `
      <p class="touch-editor-title">Перетащите джойстик и кнопки</p>
      ${slider('joystick', 'Джойстик')}
      ${slider('action', 'Кнопки')}
      <div class="touch-editor-buttons">
        <button type="button" data-touch="default">По умолчанию</button>
        <button type="button" data-touch="done">Готово</button>
      </div>`;
  }

  #onClick(e) {
    const action = e.target.closest('[data-touch]')?.dataset.touch;
    if (action === 'default') {
      Object.assign(this.getLayout(), this.defaults());
      this.onChange();
      this.#render();
    } else if (action === 'done') {
      this.onDone();
    }
  }

  #onInput(e) {
    const group = e.target.dataset.scale;
    if (!group) return;
    this.getLayout()[group].scale = Number(e.target.value) / 100;
    const label = this.panel.querySelector(`[data-scale-label="${group}"]`);
    if (label) label.textContent = `${e.target.value}%`;
    this.onChange();
  }

  #groupOf(target) {
    for (const group of ['joystick', 'action']) {
      if (this.elements[group].some((el) => el.contains(target))) return group;
    }
    return null;
  }

  #pointerDown(e) {
    if (this.panel.contains(e.target)) return;
    const group = this.#groupOf(e.target);
    if (!group) return;
    e.stopPropagation();
    e.preventDefault();
    const item = this.getLayout()[group];
    // Прямоугольник главного элемента группы без смещения — чтобы центр не ушёл за край окна.
    const main = this.elements[group][0];
    const rect = main.getBoundingClientRect();
    const base = {
      left: rect.left - item.dx * window.innerWidth,
      top: rect.top - item.dy * window.innerHeight,
      width: rect.width,
      height: rect.height,
    };
    this.drag = { group, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, startDx: item.dx, startDy: item.dy, base };
  }

  #pointerMove(e) {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    const dxPx = drag.startDx * window.innerWidth + (e.clientX - drag.startX);
    const dyPx = drag.startDy * window.innerHeight + (e.clientY - drag.startY);
    Object.assign(this.getLayout()[drag.group], clampOffset(drag.base, dxPx, dyPx, window));
    applyTouchLayout(this.getLayout(), this.elements, window);
  }

  #pointerUp(e) {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.stopPropagation();
    this.drag = null;
    this.onChange();
  }
}

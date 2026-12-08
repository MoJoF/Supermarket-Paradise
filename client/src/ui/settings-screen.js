// Экран настроек (docs/10; этап 12а). Открывается из меню паузы и полностью его заменяет;
// Esc / X / кнопка «назад» геймпада — возврат к паузе (docs/09 §7).
//
// Разделы (решения пользователя 2026-12-07, S12а):
//   Графика — качество (пресет: Низкие / Средние / Высокие / Своя), ограничение FPS, тени, декор,
//             визуальные эффекты, показ FPS, тряска экрана, вспышки; сброс графики (этап 15в).
//             Дальность отображения не делается (решение пользователя 2026-12-08).
//   Звук    — музыка / эффекты / интерфейс: громкость и выключатель. Музыка — lofi (audio/lofi-music.js);
//             эффекты и интерфейс — audio/sound-effects.js (этап 15а).
//   Управление — просмотр клавиатуры (раскладка фиксирована), переназначение геймпада,
//             «Настроить расположение» сенсорных кнопок.
// Изменения применяются и сохраняются сразу (onChange).

import { FPS_LIMITS } from '../core/config.js';
import { FLASH_MODES, GAMEPAD_ACTIONS, SOUND_CHANNELS, DEFAULT_GAMEPAD_BINDINGS, rebind, resetGraphics } from '../settings/settings-store.js';
import { GRAPHICS_PRESETS, PRESET_TEXT, applyPreset, matchPreset } from '../settings/graphics-presets.js';
import { MENU_BUTTONS, padButtonName } from '../input/gamepad.js';
import { escapeHtml as escape } from './html.js';
import { ensureFocus } from './menu-navigation.js';

const TABS = [
  ['graphics', 'Графика'],
  ['sound', 'Звук'],
  ['controls', 'Управление'],
];

const FPS_TEXT = (limit) => (limit === null ? 'Без ограничения' : String(limit));
const FLASH_TEXT = { normal: 'Обычно', reduced: 'Уменьшить', off: 'Выкл' };
const SOUND_TEXT = { music: 'Музыка', sfx: 'Эффекты', ui: 'Интерфейс' };
const ACTION_TEXT = {
  interact: 'Взаимодействие',
  drop: 'Бросить',
  take: 'Забрать с полки',
  undo: 'Отменить (строительство)',
  redo: 'Повторить (строительство)',
  pause: 'Пауза',
};

/** Клавиатура фиксирована (docs/10 §7): только просмотр. Карта (M) и чат (Enter) — с этапами 12в и 14. */
const KEYBOARD_ROWS = [
  ['Движение', 'W A S D / Ц Ф Ы В / стрелки'],
  ['Взаимодействие', 'E'],
  ['Бросить предмет', 'Q'],
  ['Забрать с полки', 'R (удерживать)'],
  ['Переключить цель', 'колесо мыши'],
  ['Отменить / повторить', 'Z / X (строительство)'],
  ['Пауза', 'Esc'],
];

const onOff = (value) => (value ? 'Вкл' : 'Выкл');

export class SettingsScreen {
  /**
   * @param {HTMLElement} root  #settings-screen
   * @param {object} options
   * @param {ReturnType<import('../settings/settings-store.js').defaultSettings>} options.settings
   * @param {(profile: 'general' | 'gamepad' | 'touch') => void} options.onChange  применить и сохранить
   * @param {() => void} options.onBack
   * @param {() => void} options.onEditTouch  «Настроить расположение»
   * @param {() => boolean} options.isTouch  есть ли сенсорное управление
   * @param {() => string} options.padKind  семейство геймпада для названий кнопок
   * @param {'low' | 'medium' | 'high'} [options.autoPreset]  автоподбор этого устройства: к нему ведёт «Сбросить графику»
   */
  constructor(root, { settings, onChange, onBack, onEditTouch, isTouch, padKind, autoPreset = 'high' }) {
    this.autoPreset = autoPreset;
    this.root = root;
    this.settings = settings;
    this.onChange = onChange;
    this.onBack = onBack;
    this.onEditTouch = onEditTouch;
    this.isTouch = isTouch;
    this.padKind = padKind;
    this.tab = 'graphics';
    /** Действие геймпада, для которого ждём кнопку. */
    this.capturing = null;
    this.confirmReset = false;
    this.message = '';
    root.addEventListener('click', (event) => this.#onClick(event));
    root.addEventListener('input', (event) => this.#onInput(event));
    root.addEventListener('menu-cycle', (event) => this.#cycle(event.target.closest('[data-key]')?.dataset.key, event.detail));
  }

  show() {
    this.tab = 'graphics';
    this.capturing = null;
    this.confirmReset = false;
    this.message = '';
    this.root.hidden = false;
    this.render();
  }

  hide() {
    this.capturing = null;
    this.root.hidden = true;
  }

  /** Назад: сначала отменяет ожидание кнопки или подтверждение сброса, потом — к паузе. */
  back() {
    if (this.capturing) {
      this.capturing = null;
      this.message = 'Отменено';
      this.render(`pad:${GAMEPAD_ACTIONS[0]}`);
      return;
    }
    if (this.confirmReset) {
      this.confirmReset = false;
      this.render('reset');
      return;
    }
    this.onBack();
  }

  /** Соседняя вкладка по кругу (LB / RB, L1 / R1); фокус — на первый пункт вкладки. */
  switchTab(dir) {
    const ids = TABS.map(([id]) => id);
    const next = ids[(((ids.indexOf(this.tab) + dir) % ids.length) + ids.length) % ids.length];
    this.tab = next;
    this.capturing = null;
    this.confirmReset = false;
    this.message = '';
    this.render();
  }

  /** Новая нажатая кнопка геймпада, пока ждём назначения. @returns {boolean} кнопка использована */
  padPressed(index) {
    if (!this.capturing) return false;
    const action = this.capturing;
    const result = rebind(this.settings.gamepad.bindings, action, index);
    if (!result.ok) {
      this.message = result.reason;
      this.render(`pad:${action}`);
      return true;
    }
    this.settings.gamepad.bindings = result.bindings;
    this.capturing = null;
    const name = padButtonName(this.padKind(), index);
    this.message = result.swappedWith
      ? `${name} — ${ACTION_TEXT[action]}; «${ACTION_TEXT[result.swappedWith]}» получило прежнюю кнопку`
      : `${name} — ${ACTION_TEXT[action]}`;
    this.onChange('gamepad');
    this.render(`pad:${action}`);
    return true;
  }

  #onClick(event) {
    const el = event.target.closest('[data-key]');
    if (!el || !this.root.contains(el)) return;
    const key = el.dataset.key;
    const [kind, name] = key.split(':');
    if (kind === 'tab') {
      this.tab = name;
      this.capturing = null;
      this.confirmReset = false;
      this.message = '';
      this.render();
    } else if (kind === 'close') {
      this.back();
    } else if (kind === 'toggle' || kind === 'cycle') {
      this.#cycle(key, 1);
    } else if (kind === 'mute') {
      this.settings.sound[name].on = !this.settings.sound[name].on;
      this.onChange('general');
      this.render(key);
    } else if (key === 'reset') {
      this.confirmReset = true;
      this.render('reset-no');
    } else if (key === 'reset-yes') {
      resetGraphics(this.settings, this.autoPreset);
      this.confirmReset = false;
      this.message = 'Графика сброшена';
      this.onChange('general');
      this.render('reset');
    } else if (key === 'reset-no') {
      this.confirmReset = false;
      this.render('reset');
    } else if (kind === 'pad') {
      this.capturing = name;
      this.message = '';
      this.render(key);
    } else if (key === 'pad-default') {
      this.settings.gamepad.bindings = { ...DEFAULT_GAMEPAD_BINDINGS };
      this.capturing = null;
      this.message = 'Кнопки геймпада по умолчанию';
      this.onChange('gamepad');
      this.render(key);
    } else if (key === 'touch-edit') {
      this.onEditTouch();
    }
  }

  #onInput(event) {
    const key = event.target.dataset.key ?? '';
    const [kind, name] = key.split(':');
    if (kind !== 'volume') return;
    this.settings.sound[name].volume = Number(event.target.value);
    this.onChange('general');
    // Перерисовка не нужна: ползунок уже показывает значение; подпись с числом — обновить на месте.
    const label = this.root.querySelector(`[data-volume-label="${name}"]`);
    if (label) label.textContent = `${event.target.value}%`;
  }

  /** Переключатель или выбор из вариантов; dir — вперёд (1) или назад (-1). */
  #cycle(key, dir) {
    if (!key) return;
    const graphics = this.settings.graphics;
    const pick = (list, current) => list[(((list.indexOf(current) + dir) % list.length) + list.length) % list.length];
    // «Своя» в списке пресетов не выбирается: из неё шаг ведёт к ближайшему готовому пресету.
    if (key === 'cycle:preset') applyPreset(graphics, pick(GRAPHICS_PRESETS, matchPreset(graphics)));
    else if (key === 'cycle:fps') graphics.fpsLimit = pick(FPS_LIMITS, graphics.fpsLimit);
    else if (key === 'cycle:flashes') graphics.flashes = pick(FLASH_MODES, graphics.flashes);
    else if (key.startsWith('toggle:')) graphics[key.slice(7)] = !graphics[key.slice(7)];
    else return;
    this.message = '';
    this.onChange('general');
    this.render(key);
  }

  /** Перерисовывает экран и возвращает фокус на пункт с ключом focusKey. */
  render(focusKey = null) {
    const tabs = TABS.map(([id, text]) => `<button type="button" class="settings-tab${id === this.tab ? ' active' : ''}" data-key="tab:${id}" aria-selected="${id === this.tab}">${text}</button>`).join('');
    const body = { graphics: () => this.#graphicsHtml(), sound: () => this.#soundHtml(), controls: () => this.#controlsHtml() }[this.tab]();
    const message = this.message ? `<p class="settings-message" role="status">${escape(this.message)}</p>` : '';
    this.root.innerHTML = `
      <div class="menu-panel settings-panel">
        <div class="settings-header">
          <span class="menu-title">Настройки</span>
          <div class="settings-tabs" role="tablist" data-nav-skip>${tabs}</div>
          <button type="button" class="menu-close" data-key="close" aria-label="Назад" data-nav-skip>X</button>
        </div>
        <div class="settings-body">${body}${message}</div>
      </div>`;
    const target = focusKey && this.root.querySelector(`[data-key="${focusKey}"]`);
    if (target && !target.disabled) target.focus();
    else ensureFocus(this.root);
  }

  #graphicsHtml() {
    const g = this.settings.graphics;
    // Предупреждение при настройке, которая может снизить производительность (docs/10 §12): не блокирует.
    const heavy = g.fpsLimit === null || g.fpsLimit === 120;
    const reset = this.confirmReset
      ? `<div class="settings-row"><span>Сбросить графику?</span><span class="settings-buttons"><button type="button" data-key="reset-yes">Да</button><button type="button" data-key="reset-no">Нет</button></span></div>`
      : `<button type="button" class="settings-wide" data-key="reset">Сбросить графику</button>`;
    return `
      ${this.#optionRow('cycle:preset', 'Качество', PRESET_TEXT[matchPreset(g)])}
      ${this.#optionRow('cycle:fps', 'Ограничение FPS', FPS_TEXT(g.fpsLimit))}
      ${heavy ? '<p class="settings-warning">Может снизить производительность</p>' : ''}
      ${this.#optionRow('toggle:shadows', 'Тени', onOff(g.shadows))}
      ${this.#optionRow('toggle:decor', 'Декор', onOff(g.decor))}
      ${this.#optionRow('toggle:effects', 'Визуальные эффекты', onOff(g.effects))}
      ${this.#optionRow('toggle:showFps', 'Показывать FPS', onOff(g.showFps))}
      ${this.#optionRow('toggle:screenShake', 'Тряска экрана', onOff(g.screenShake))}
      ${this.#optionRow('cycle:flashes', 'Вспышки и мигание', FLASH_TEXT[g.flashes])}
      ${reset}
      <p class="settings-note">Качество меняет тени, декор, визуальные эффекты и ограничение FPS. Тряски и визуальных эффектов в игре пока нет.</p>`;
  }

  #optionRow(key, label, value) {
    return `<button type="button" class="settings-option" data-key="${key}" data-cycle><span>${label}</span><span class="settings-value">&lt; ${escape(value)} &gt;</span></button>`;
  }

  #soundHtml() {
    const rows = SOUND_CHANNELS.map((channel) => {
      const item = this.settings.sound[channel];
      return `
        <div class="settings-row">
          <button type="button" class="settings-option settings-mute" data-key="mute:${channel}"><span>${SOUND_TEXT[channel]}</span><span class="settings-value">${onOff(item.on)}</span></button>
          <input type="range" min="0" max="100" step="1" value="${item.volume}" data-key="volume:${channel}" aria-label="${SOUND_TEXT[channel]}: громкость"${item.on ? '' : ' class="muted"'}>
          <span class="settings-volume" data-volume-label="${channel}">${item.volume}%</span>
        </div>`;
    }).join('');
    return `${rows}<p class="settings-note">Музыка — фоновая lofi. Эффекты — касса, товары, доставка, тревога, конец дня. Интерфейс — меню, уведомления, чат.</p>`;
  }

  #controlsHtml() {
    const keyboard = KEYBOARD_ROWS.map(([action, keys]) => `<tr><td>${action}</td><td>${keys}</td></tr>`).join('');
    const kind = this.padKind();
    const bindings = this.settings.gamepad.bindings;
    const pad = GAMEPAD_ACTIONS.map((action) => {
      const waiting = this.capturing === action;
      const value = waiting ? 'Нажмите кнопку…' : padButtonName(kind, bindings[action]);
      return `<button type="button" class="settings-option${waiting ? ' waiting' : ''}" data-key="pad:${action}"><span>${ACTION_TEXT[action]}</span><span class="settings-value">${escape(value)}</span></button>`;
    }).join('');
    const waitingNote = this.capturing ? '<p class="settings-note">Нажмите кнопку на геймпаде. Esc — отмена.</p>' : '';
    const touch = this.isTouch()
      ? `<h3>Сенсорное управление</h3><button type="button" class="settings-wide" data-key="touch-edit">Настроить расположение</button>`
      : '';
    return `
      <h3>Клавиатура</h3>
      <table class="settings-keys">${keyboard}</table>
      <h3>Геймпад</h3>
      ${pad}
      ${waitingNote}
      <button type="button" class="settings-wide" data-key="pad-default">По умолчанию</button>
      <p class="settings-note">Не переназначаются: стик, крестовина и кнопки меню — ${escape(padButtonName(kind, MENU_BUTTONS.CONFIRM))} выбрать, ${escape(padButtonName(kind, MENU_BUTTONS.BACK))} назад, ${escape(padButtonName(kind, MENU_BUTTONS.PREV_TAB))} / ${escape(padButtonName(kind, MENU_BUTTONS.NEXT_TAB))} вкладки.</p>
      ${touch}`;
  }
}

// Настройки устройства (docs/10): хранятся локально в браузере, не относятся к магазину
// и не синхронизируются между магазинами (docs/10 §1, §13).
//
// Профили (docs/10 §8; решение пользователя 2026-12-07, S12а-9):
//   general — графика и звук (звук общий для браузера, не зависит от устройства ввода);
//   gamepad — переназначение кнопок (один общий профиль для всех моделей, docs/10 §7);
//   touch   — положение и размер сенсорного джойстика и кнопок.
// Клавиатура фиксирована (docs/10 §7) — для неё сохранять нечего.
//
// Каждая запись хранится как { version, ...данные }. Повреждённые или чужие данные
// заменяются значениями по умолчанию; о проблеме сообщается вызывающему (без пустых catch).

import { FPS_LIMITS, DEFAULT_FPS_LIMIT } from '../core/config.js';
import { applyPreset } from './graphics-presets.js';

export const SETTINGS_VERSION = 1;

export const STORAGE_KEYS = Object.freeze({
  general: 'supermarket-paradise.settings.general',
  gamepad: 'supermarket-paradise.settings.gamepad',
  touch: 'supermarket-paradise.settings.touch',
});

/** Режимы вспышек и мигания (docs/10 §10; решение пользователя 2026-12-07). */
export const FLASH_MODES = Object.freeze(['normal', 'reduced', 'off']);

export const SOUND_CHANNELS = Object.freeze(['music', 'sfx', 'ui']);

/** Действия геймпада, которые можно переназначить (S12а-5). Стик и крестовина фиксированы. */
export const GAMEPAD_ACTIONS = Object.freeze(['interact', 'drop', 'take', 'undo', 'redo', 'pause']);

/**
 * Раскладка «standard» по умолчанию: взаимодействие A/× (решение пользователя 2026-12-07, было Y/△),
 * бросить B/○, забрать X/□, отменить LB/L1, повторить RB/R1, пауза Menu/Options.
 */
export const DEFAULT_GAMEPAD_BINDINGS = Object.freeze({ interact: 0, drop: 1, take: 2, undo: 4, redo: 5, pause: 9 });

/**
 * Прежняя раскладка по умолчанию (взаимодействие на Y). Запись без отметки layout = GAMEPAD_LAYOUT, совпадающая
 * с ней, сохранена до смены раскладки и переводится на новую. Новые записи отмечаются, поэтому
 * осознанно назначенное Y больше не сбрасывается.
 */
export const GAMEPAD_LAYOUT = 2;
const OLD_DEFAULT_BINDINGS = Object.freeze({ interact: 3, drop: 1, take: 2, undo: 4, redo: 5, pause: 9 });

/** Кнопки, которые можно назначить: всё, кроме крестовины (12–15). */
export const BINDABLE_BUTTONS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16]);

/** Границы размера сенсорных элементов относительно размера по умолчанию. ВРЕМЕННО. */
export const TOUCH_SCALE_MIN = 0.6;
export const TOUCH_SCALE_MAX = 1.6;

function defaultTouchItem() {
  // dx, dy — смещение от места по умолчанию в долях окна; scale — множитель размера.
  return { dx: 0, dy: 0, scale: 1 };
}

/**
 * Графика по умолчанию — значения пресета (этап 15в). preset — результат автоподбора при первом запуске
 * (graphics-presets.js detectPreset); без него — «Высокие».
 */
export function defaultGraphics(preset = 'high') {
  const graphics = { fpsLimit: DEFAULT_FPS_LIMIT, showFps: false, screenShake: true, effects: true, shadows: true, decor: true, flashes: 'normal' };
  return applyPreset(graphics, preset);
}

export function defaultSettings(preset = 'high') {
  return {
    graphics: defaultGraphics(preset),
    sound: Object.fromEntries(SOUND_CHANNELS.map((channel) => [channel, { volume: 100, on: true }])),
    gamepad: { bindings: { ...DEFAULT_GAMEPAD_BINDINGS } },
    touch: { joystick: defaultTouchItem(), action: defaultTouchItem() },
  };
}

const isBool = (v) => typeof v === 'boolean';
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * Недостающие поля берутся из автоподбора: записи до этапа 15в без теней и декора получают их
 * от пресета устройства, остальное остаётся как было сохранено.
 */
function cleanGraphics(raw, problems, preset) {
  const result = defaultGraphics(preset);
  if (!raw || typeof raw !== 'object') return result;
  if (FPS_LIMITS.includes(raw.fpsLimit)) result.fpsLimit = raw.fpsLimit;
  else if (raw.fpsLimit !== undefined) problems.push('graphics.fpsLimit');
  for (const key of ['showFps', 'screenShake', 'effects', 'shadows', 'decor']) {
    if (isBool(raw[key])) result[key] = raw[key];
    else if (raw[key] !== undefined) problems.push(`graphics.${key}`);
  }
  if (FLASH_MODES.includes(raw.flashes)) result.flashes = raw.flashes;
  else if (raw.flashes !== undefined) problems.push('graphics.flashes');
  return result;
}

function cleanSound(raw, problems) {
  const result = defaultSettings().sound;
  if (!raw || typeof raw !== 'object') return result;
  for (const channel of SOUND_CHANNELS) {
    const item = raw[channel];
    if (!item || typeof item !== 'object') continue;
    if (isFiniteNumber(item.volume)) result[channel].volume = Math.round(clamp(item.volume, 0, 100));
    else if (item.volume !== undefined) problems.push(`sound.${channel}.volume`);
    if (isBool(item.on)) result[channel].on = item.on;
    else if (item.on !== undefined) problems.push(`sound.${channel}.on`);
  }
  return result;
}

/** Раскладка допустима, если у каждого действия своя разрешённая кнопка. */
export function validBindings(bindings) {
  if (!bindings || typeof bindings !== 'object') return false;
  const used = new Set();
  for (const action of GAMEPAD_ACTIONS) {
    const button = bindings[action];
    if (!BINDABLE_BUTTONS.includes(button) || used.has(button)) return false;
    used.add(button);
  }
  return true;
}

function cleanTouchItem(raw, problems, name) {
  const result = defaultTouchItem();
  if (!raw || typeof raw !== 'object') return result;
  for (const key of ['dx', 'dy']) {
    if (isFiniteNumber(raw[key])) result[key] = clamp(raw[key], -1, 1);
    else if (raw[key] !== undefined) problems.push(`touch.${name}.${key}`);
  }
  if (isFiniteNumber(raw.scale)) result.scale = clamp(raw.scale, TOUCH_SCALE_MIN, TOUCH_SCALE_MAX);
  else if (raw.scale !== undefined) problems.push(`touch.${name}.scale`);
  return result;
}

/**
 * Читает одну запись. Нет записи — null без проблемы; повреждена — null и описание проблемы.
 * @param {Storage} storage
 */
function readRecord(storage, key, problems) {
  let text;
  try {
    text = storage.getItem(key);
  } catch (error) {
    problems.push(`${key}: хранилище недоступно (${error?.message ?? error})`);
    return null;
  }
  if (text === null) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    problems.push(`${key}: повреждённый JSON (${error.message})`);
    return null;
  }
  if (!data || typeof data !== 'object' || data.version !== SETTINGS_VERSION) {
    problems.push(`${key}: неизвестная версия ${data?.version}`);
    return null;
  }
  return data;
}

/**
 * Загружает настройки. Ошибки не бросаются: недопустимые значения заменяются значениями по умолчанию.
 * @param {Storage | null} storage  обычно window.localStorage
 * @param {{ preset?: 'low' | 'medium' | 'high' }} [options]  preset — автоподбор графики для первого запуска
 * @returns {{ settings: ReturnType<typeof defaultSettings>, problems: string[] }}
 */
export function loadSettings(storage, { preset = 'high' } = {}) {
  const problems = [];
  const settings = defaultSettings(preset);
  if (!storage) return { settings, problems };

  const general = readRecord(storage, STORAGE_KEYS.general, problems);
  if (general) {
    settings.graphics = cleanGraphics(general.graphics, problems, preset);
    settings.sound = cleanSound(general.sound, problems);
  }
  const gamepad = readRecord(storage, STORAGE_KEYS.gamepad, problems);
  if (gamepad) {
    const oldDefault = gamepad.layout !== GAMEPAD_LAYOUT && GAMEPAD_ACTIONS.every((a) => gamepad.bindings?.[a] === OLD_DEFAULT_BINDINGS[a]);
    if (oldDefault) {
      // Игрок раскладку не менял — действует новая раскладка по умолчанию.
      settings.gamepad.bindings = { ...DEFAULT_GAMEPAD_BINDINGS };
    } else if (validBindings(gamepad.bindings)) {
      settings.gamepad.bindings = Object.fromEntries(GAMEPAD_ACTIONS.map((a) => [a, gamepad.bindings[a]]));
    } else {
      problems.push('gamepad.bindings');
    }
  }
  const touch = readRecord(storage, STORAGE_KEYS.touch, problems);
  if (touch) {
    settings.touch.joystick = cleanTouchItem(touch.joystick, problems, 'joystick');
    settings.touch.action = cleanTouchItem(touch.action, problems, 'action');
  }
  return { settings, problems };
}

/**
 * Сохраняет один профиль.
 * @param {Storage | null} storage
 * @param {'general' | 'gamepad' | 'touch'} profile
 * @returns {{ ok: boolean, reason?: string }}
 */
export function saveProfile(storage, settings, profile) {
  if (!storage) return { ok: false, reason: 'хранилище недоступно' };
  const data = {
    general: { graphics: settings.graphics, sound: settings.sound },
    gamepad: { layout: GAMEPAD_LAYOUT, bindings: settings.gamepad.bindings },
    touch: settings.touch,
  }[profile];
  if (!data) return { ok: false, reason: `неизвестный профиль ${profile}` };
  try {
    storage.setItem(STORAGE_KEYS[profile], JSON.stringify({ version: SETTINGS_VERSION, ...data }));
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error?.message ?? String(error) };
  }
}

/**
 * Сброс графики (docs/10 §11): только графика; звук, управление и магазины не меняются.
 * preset — пресет автоподбора этого устройства (этап 15в).
 */
export function resetGraphics(settings, preset = 'high') {
  settings.graphics = defaultGraphics(preset);
  return settings;
}

/**
 * Назначает кнопку действию. Если кнопка занята другим действием, они меняются кнопками (S12а-5).
 * @returns {{ ok: boolean, bindings: object, swappedWith?: string, reason?: string }}
 */
export function rebind(bindings, action, button) {
  if (!GAMEPAD_ACTIONS.includes(action)) return { ok: false, bindings, reason: 'Неизвестное действие' };
  if (!BINDABLE_BUTTONS.includes(button)) return { ok: false, bindings, reason: 'Эту кнопку назначить нельзя' };
  const next = { ...bindings };
  const owner = GAMEPAD_ACTIONS.find((a) => a !== action && next[a] === button);
  if (owner) next[owner] = next[action];
  next[action] = button;
  return { ok: true, bindings: next, swappedWith: owner };
}

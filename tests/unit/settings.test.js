// Этап 12а: настройки, переназначение геймпада, монитор FPS, вспышки, меню паузы.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_GAMEPAD_BINDINGS,
  STORAGE_KEYS,
  SETTINGS_VERSION,
  defaultSettings,
  loadSettings,
  rebind,
  resetGraphics,
  saveProfile,
  validBindings,
} from '../../client/src/settings/settings-store.js';
import { FpsMonitor } from '../../client/src/settings/fps-monitor.js';
import { alarmFlashAlpha } from '../../client/src/rendering/alarm-flash.js';
import { stepIndex } from '../../client/src/ui/menu-navigation.js';
import { clampOffset } from '../../client/src/ui/touch-layout-editor.js';
import { KeyboardInput } from '../../client/src/input/keyboard.js';
import { GamepadInput, padButtonName, padKeyLabel, readGamepad } from '../../client/src/input/gamepad.js';
import { InputManager } from '../../client/src/input/input-manager.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { takeItem } from '../../client/src/game/items/floor-items.js';
import { addDirt as addSpot } from '../../client/src/game/cleaning/dirt.js';

/** Хранилище в памяти с интерфейсом localStorage. */
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    data,
  };
}

// ---------- Хранилище ----------

test('настройки: без записей — значения по умолчанию без проблем', () => {
  const { settings, problems } = loadSettings(memoryStorage());
  assert.deepEqual(settings, defaultSettings());
  assert.deepEqual(problems, []);
  assert.equal(settings.graphics.fpsLimit, 60);
  assert.equal(settings.graphics.flashes, 'normal');
});

test('настройки: сохранение и загрузка трёх профилей', () => {
  const storage = memoryStorage();
  const settings = defaultSettings();
  settings.graphics.fpsLimit = null;
  settings.graphics.showFps = true;
  settings.graphics.flashes = 'off';
  settings.sound.music = { volume: 35, on: false };
  settings.gamepad.bindings = rebind(settings.gamepad.bindings, 'interact', 3).bindings;
  settings.touch.joystick = { dx: 0.1, dy: -0.2, scale: 1.3 };
  for (const profile of ['general', 'gamepad', 'touch']) assert.ok(saveProfile(storage, settings, profile).ok);
  assert.equal(storage.data.size, 3);
  const { settings: loaded, problems } = loadSettings(storage);
  assert.deepEqual(problems, []);
  assert.deepEqual(loaded, settings);
});

test('настройки: повреждённый JSON и чужая версия — значения по умолчанию и описание проблемы', () => {
  const storage = memoryStorage({
    [STORAGE_KEYS.general]: '{не json',
    [STORAGE_KEYS.gamepad]: JSON.stringify({ version: SETTINGS_VERSION + 1, bindings: {} }),
  });
  const { settings, problems } = loadSettings(storage);
  assert.deepEqual(settings, defaultSettings());
  assert.equal(problems.length, 2);
});

test('настройки: недопустимые поля заменяются по одному, допустимые остаются', () => {
  const storage = memoryStorage({
    [STORAGE_KEYS.general]: JSON.stringify({
      version: SETTINGS_VERSION,
      graphics: { fpsLimit: 75, showFps: true, flashes: 'disco' },
      sound: { sfx: { volume: 250, on: 'yes' } },
    }),
    [STORAGE_KEYS.touch]: JSON.stringify({ version: SETTINGS_VERSION, joystick: { dx: 5, dy: 0, scale: 9 } }),
  });
  const { settings, problems } = loadSettings(storage);
  assert.equal(settings.graphics.fpsLimit, 60);
  assert.equal(settings.graphics.showFps, true);
  assert.equal(settings.graphics.flashes, 'normal');
  assert.equal(settings.sound.sfx.volume, 100); // ограничено 0–100
  assert.equal(settings.sound.sfx.on, true);
  assert.deepEqual(settings.touch.joystick, { dx: 1, dy: 0, scale: 1.6 });
  assert.deepEqual(problems.sort(), ['graphics.fpsLimit', 'graphics.flashes', 'sound.sfx.on'].sort());
});

test('настройки: недоступное хранилище не ломает загрузку и сохранение', () => {
  const broken = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceeded'); } };
  const { settings, problems } = loadSettings(broken);
  assert.deepEqual(settings, defaultSettings());
  assert.equal(problems.length, 3);
  const saved = saveProfile(broken, settings, 'general');
  assert.equal(saved.ok, false);
  assert.match(saved.reason, /QuotaExceeded/);
  assert.equal(saveProfile(null, settings, 'general').ok, false);
});

test('сброс графики не трогает звук, геймпад и сенсор (docs/10 §11)', () => {
  const settings = defaultSettings();
  settings.graphics.fpsLimit = 30;
  settings.graphics.flashes = 'off';
  settings.sound.ui.volume = 10;
  settings.gamepad.bindings = rebind(settings.gamepad.bindings, 'drop', 0).bindings;
  settings.touch.action.scale = 0.8;
  resetGraphics(settings);
  assert.deepEqual(settings.graphics, defaultSettings().graphics);
  assert.equal(settings.sound.ui.volume, 10);
  assert.equal(settings.gamepad.bindings.drop, 0);
  assert.equal(settings.touch.action.scale, 0.8);
});

// ---------- Переназначение геймпада ----------

test('переназначение: свободная кнопка просто назначается', () => {
  const result = rebind(DEFAULT_GAMEPAD_BINDINGS, 'interact', 3); // Y свободна
  assert.ok(result.ok);
  assert.equal(result.bindings.interact, 3);
  assert.equal(result.swappedWith, undefined);
  assert.ok(validBindings(result.bindings));
  assert.equal(DEFAULT_GAMEPAD_BINDINGS.interact, 0); // исходная раскладка не изменилась: A (пользователь 2026-12-07)
});

test('переназначение: занятая кнопка — действия меняются местами (S12а-5)', () => {
  const result = rebind(DEFAULT_GAMEPAD_BINDINGS, 'interact', 1); // B занята «бросить»
  assert.ok(result.ok);
  assert.equal(result.bindings.interact, 1);
  assert.equal(result.bindings.drop, 0);
  assert.equal(result.swappedWith, 'drop');
  assert.ok(validBindings(result.bindings));
});

test('переназначение: крестовину и неизвестные действия назначить нельзя', () => {
  assert.equal(rebind(DEFAULT_GAMEPAD_BINDINGS, 'interact', 12).ok, false);
  assert.equal(rebind(DEFAULT_GAMEPAD_BINDINGS, 'jump', 0).ok, false);
  assert.equal(validBindings({ ...DEFAULT_GAMEPAD_BINDINGS, drop: 0 }), false); // две на одной кнопке
});

const pad = (pressed = [], axes = [0, 0, 0, 0]) => ({
  connected: true,
  id: 'Xbox Wireless Controller (045e)',
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })),
});

test('геймпад: действия читаются по раскладке; пауза — Menu (9)', () => {
  assert.equal(readGamepad(pad([0])).interact, true); // по умолчанию A
  const bindings = rebind(DEFAULT_GAMEPAD_BINDINGS, 'interact', 3).bindings;
  assert.equal(readGamepad(pad([3]), bindings).interact, true);
  assert.equal(readGamepad(pad([0]), bindings).interact, false);
  assert.equal(readGamepad(pad([9])).pause, true);
  assert.deepEqual(readGamepad(pad([0, 9])).pressed, [0, 9]);
});

test('геймпад: подписи кнопок для подсказок и для настроек', () => {
  assert.equal(padKeyLabel('xbox', 3), 'Y');
  assert.equal(padKeyLabel('playstation', 0), 'CROSS');
  assert.equal(padKeyLabel('generic', 1), 'B');
  assert.equal(padButtonName('playstation', 3), '△');
  assert.equal(padButtonName('xbox', 9), 'Menu');
});

function fakeTarget() {
  const handlers = {};
  return {
    addEventListener: (type, fn) => (handlers[type] = fn),
    fire: (type, event = {}) => handlers[type]({ preventDefault() {}, ...event }),
  };
}

function manager(pads = []) {
  const target = fakeTarget();
  const gamepad = new GamepadInput(() => pads);
  const input = new InputManager({ keyboard: new KeyboardInput(target), gamepad });
  return { input, target, gamepad, pads };
}

test('ввод: Esc и кнопка паузы геймпада — по одному нажатию', () => {
  const { input, target, pads } = manager();
  target.fire('keydown', { code: 'Escape' });
  input.poll();
  assert.equal(input.consumePause(), true);
  assert.equal(input.consumePause(), false);
  pads.push(pad([9]));
  input.poll();
  input.poll(); // удержание не повторяет
  assert.equal(input.consumePause(), true);
  assert.equal(input.consumePause(), false);
});

test('ввод: стрелки и стик дают шаги меню; новые кнопки геймпада запоминаются', () => {
  const { input, target, pads } = manager();
  target.fire('keydown', { code: 'ArrowDown' });
  input.poll();
  assert.deepEqual(input.consumeMenuNav(), { x: 0, y: 1 });
  assert.deepEqual(input.consumeMenuNav(), { x: 0, y: 0 });
  pads.push(pad([], [0, -0.9, 0, 0]));
  input.poll();
  assert.deepEqual(input.consumeMenuNav(), { x: 0, y: -1 });
  input.poll(); // стик держится — повтора нет
  assert.deepEqual(input.consumeMenuNav(), { x: 0, y: 0 });
  pads[0] = pad([2]);
  input.poll();
  input.poll();
  assert.deepEqual(input.consumePadPresses(), [2]);
});

test('ввод: подписи геймпада следуют раскладке; clearLatches сбрасывает нажатия', () => {
  const { input, gamepad, target } = manager();
  input.forcedPadKind = 'xbox';
  assert.equal(input.getInteractLabel(), 'A');
  gamepad.bindings = rebind(gamepad.bindings, 'interact', 3).bindings;
  assert.equal(input.getInteractLabel(), 'Y');
  input.forcedPadKind = 'playstation';
  assert.equal(input.getLabels().interact, 'TRIANGLE');
  input.forcedPadKind = null;
  assert.equal(input.getInteractLabel(), 'E'); // клавиатура не переназначается
  target.fire('keydown', { code: 'KeyE' });
  input.poll();
  input.clearLatches();
  assert.equal(input.consumeInteract(), false);
});

// ---------- FPS ----------

/** Кадры с шагом stepMs в течение seconds; возвращает все предупреждения. */
function run(monitor, start, seconds, stepMs, limit = 60) {
  const warnings = [];
  for (let t = start; t <= start + seconds * 1000; t += stepMs) {
    const w = monitor.frame(t, limit);
    if (w !== null) warnings.push({ t, w });
  }
  return warnings;
}

test('FPS: ниже 30 в течение 5 с — одно предупреждение, повтор не раньше чем через минуту', () => {
  const monitor = new FpsMonitor();
  const first = run(monitor, 0, 20, 50); // 20 FPS 20 секунд
  assert.equal(first.length, 1);
  assert.ok(first[0].t >= 5000);
  assert.equal(first[0].w, 20);
  const later = run(monitor, 20050, 50, 50);
  assert.equal(later.length, 1);
  assert.ok(later[0].t - first[0].t >= 60000);
});

test('FPS: 60 FPS не предупреждает; при лимите 30 проверки нет; current — кадры за секунду', () => {
  const smooth = new FpsMonitor();
  assert.equal(run(smooth, 0, 10, 1000 / 60).length, 0);
  assert.ok(smooth.current >= 59 && smooth.current <= 61);
  const limited = new FpsMonitor();
  assert.equal(run(limited, 0, 10, 50, 30).length, 0);
});

test('FPS: перерыв дольше секунды (вкладка скрыта) начинает замер заново', () => {
  const monitor = new FpsMonitor();
  assert.equal(run(monitor, 0, 4, 50).length, 0);
  // 4 секунды при 20 FPS, потом пауза 10 с — новый отсчёт 5 секунд.
  assert.equal(run(monitor, 14000, 4, 50).length, 0);
  assert.equal(run(monitor, 18050, 2, 50).length, 1);
});

// ---------- Вспышки ----------

test('вспышки: обычно 4 раза в секунду, «уменьшить» — раз в секунду бледнее, «выкл» — ровно', () => {
  // Выборка каждые 0,25 с: при 4 миганиях в секунду состояние меняется на каждом шаге.
  const samples = (mode) => Array.from({ length: 8 }, (_, i) => alarmFlashAlpha(3 - i * 0.25, mode));
  assert.deepEqual(samples('normal'), [1, 0, 1, 0, 1, 0, 1, 0]);
  const reduced = samples('reduced');
  assert.ok(reduced.every((a) => a === 0 || a === 0.5));
  assert.ok(reduced.includes(0.5));
  assert.deepEqual(samples('off'), [1, 1, 1, 1, 1, 1, 1, 1]);
  for (const mode of ['normal', 'reduced', 'off']) assert.equal(alarmFlashAlpha(0, mode), 0);
});

// ---------- Меню и расстановка ----------

test('меню: выбор пункта по кругу', () => {
  assert.equal(stepIndex(-1, 3, 1), 0);
  assert.equal(stepIndex(-1, 3, -1), 2);
  assert.equal(stepIndex(2, 3, 1), 0);
  assert.equal(stepIndex(0, 3, -1), 2);
  assert.equal(stepIndex(0, 0, 1), -1);
});

test('расстановка: центр кнопки не уходит за край окна', () => {
  const win = { innerWidth: 1000, innerHeight: 500 };
  const rect = { left: 800, top: 300, width: 100, height: 100 }; // центр (850, 350)
  assert.deepEqual(clampOffset(rect, -100, -50, win), { dx: -0.1, dy: -0.1 });
  assert.deepEqual(clampOffset(rect, 500, 500, win), { dx: 0.15, dy: 0.3 });
});

// ---------- Меню паузы в симуляции ----------

const idle = moveIntent({ x: 0, y: 0 });
const walkRight = moveIntent({ x: 1, y: 0 });

test('пауза: мир идёт, персонаж стоит и не двигается от ввода (docs/09 §7)', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.startWorkDay();
  game.player.placeAtTile('hall', 8, 8);
  assert.ok(game.openMenu().ok);
  const x = game.player.x;
  const minutes = game.day.minutes;
  for (let i = 0; i < 40; i += 1) game.update(0.05, walkRight);
  assert.equal(game.player.x, x);
  assert.ok(game.day.minutes > minutes, 'время идёт');
  game.closeMenu();
  for (let i = 0; i < 10; i += 1) game.update(0.05, walkRight);
  assert.ok(game.player.x > x);
});

test('пауза: не открывается во время уборки и при открытом компьютере; принудительно — открывается', () => {
  const game = new Game({ rng: () => 0.3, thiefChance: 0, dirtChance: 0 });
  game.startWorkDay();
  const office = game.scenes.get('office');
  game.carrying = takeItem(office, office.items.find((it) => it.kind === 'mop').id);
  const spot = addSpot(game.hall, game.objectIds, 8, 7);
  game.player.placeAtTile('hall', spot.col, spot.row + 1);
  game.update(0.05, idle);
  game.update(0.05, { ...idle, interactPressed: true, interactHeld: true });
  assert.ok(game.interaction.isHolding, 'идёт уборка');
  assert.equal(game.openMenu().ok, false);
  assert.equal(game.menuOpen, false);

  const other = new Game();
  other.openComputer();
  assert.equal(other.openMenu().ok, false);
  assert.ok(other.openMenu({ force: true }).ok); // возврат на вкладку
  assert.equal(other.menuOpen, true);
});

test('ввод: только что назначенная и ещё зажатая кнопка не срабатывает как новое действие', () => {
  const { input, gamepad, pads } = manager();
  pads.push(pad([1])); // B зажата — это «бросить»
  input.poll();
  input.clearLatches();
  gamepad.bindings = rebind(gamepad.bindings, 'interact', 1).bindings; // B стала «взаимодействием»
  input.holdPadActions();
  input.poll();
  assert.equal(input.consumeInteract(), false);
  pads[0] = pad([]);
  input.poll();
  pads[0] = pad([1]);
  input.poll();
  assert.equal(input.consumeInteract(), true);
});

test('меню: A (×) — выбрать, B (○) — назад, LB / RB — вкладки; Y в меню не выбирает (пользователь 2026-12-07)', () => {
  const { input, pads } = manager();
  pads.push(pad([3])); // Y
  input.poll();
  assert.equal(input.consumeMenuSelect(), false);
  pads[0] = pad([0]); // A
  input.poll();
  assert.equal(input.consumeMenuSelect(), true);
  assert.equal(input.consumeInteract(), true); // в игре A — взаимодействие
  pads[0] = pad([1]); // B
  input.poll();
  assert.equal(input.consumeMenuBack(), true);
  pads[0] = pad([5]); // RB
  input.poll();
  assert.equal(input.consumeMenuTab(), 1);
  pads[0] = pad([4]); // LB
  input.poll();
  assert.equal(input.consumeMenuTab(), -1);
  pads[0] = pad([4]);
  input.poll(); // удержание не повторяет
  assert.equal(input.consumeMenuTab(), 0);
});

test('меню: кнопки меню не зависят от переназначения действий', () => {
  const { input, gamepad, pads } = manager();
  gamepad.bindings = rebind(gamepad.bindings, 'interact', 3).bindings; // взаимодействие перенесено на Y
  pads.push(pad([3]));
  input.poll();
  assert.equal(input.consumeMenuSelect(), false);
  pads[0] = pad([0]);
  input.poll();
  assert.equal(input.consumeMenuSelect(), true);
});

test('меню: E и Q с клавиатуры — выбрать и назад', () => {
  const { input, target } = manager();
  target.fire('keydown', { code: 'KeyE' });
  target.fire('keydown', { code: 'KeyQ' });
  input.poll();
  assert.equal(input.consumeMenuSelect(), true);
  assert.equal(input.consumeMenuBack(), true);
});

test('настройки: сохранённая старая раскладка по умолчанию (Y) переводится на новую (A); изменённая — остаётся', () => {
  const old = { interact: 3, drop: 1, take: 2, undo: 4, redo: 5, pause: 9 };
  const record = (bindings) => memoryStorage({ [STORAGE_KEYS.gamepad]: JSON.stringify({ version: SETTINGS_VERSION, bindings }) });
  assert.equal(loadSettings(record(old)).settings.gamepad.bindings.interact, 0);
  // Новая запись (с отметкой раскладки): игрок сам вернул взаимодействие на Y — не сбрасывается.
  const storage = memoryStorage();
  const settings = defaultSettings();
  settings.gamepad.bindings = { ...old };
  saveProfile(storage, settings, 'gamepad');
  assert.equal(loadSettings(storage).settings.gamepad.bindings.interact, 3);
  const custom = { ...old, take: 6 };
  assert.deepEqual(loadSettings(record(custom)).settings.gamepad.bindings, custom);
});

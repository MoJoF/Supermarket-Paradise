import { GAME_CONFIG } from './core/config.js';
import { GameLoop } from './core/game-loop.js';
import { installGlobalErrorHandlers, onError, reportError } from './core/error-reporter.js';
import { ErrorWatch, isUnexpectedError } from './core/error-watch.js';
import { FatalErrorScreen } from './core/fatal-error-screen.js';
import { USER_MESSAGES } from './core/user-messages.js';
import { applyUpdate, registerServiceWorker } from './core/service-worker-register.js';
import { BUILD } from './core/build-info.js';
import { LoadingScreen } from './core/loading-screen.js';
import { Game } from './game/game.js';
import { GamepadInput } from './input/gamepad.js';
import { InputManager, PAD_KINDS } from './input/input-manager.js';
import { KeyboardInput } from './input/keyboard.js';
import { WheelSwitchInput } from './input/wheel.js';
import { PRODUCTS } from './game/data/products.js';
import { createBox, dropItem, takeItem } from './game/items/floor-items.js';
import { addDirt } from './game/cleaning/dirt.js';
import { placeOrder } from './game/economy/orders.js';
import { addToSlot } from './game/world/world-objects.js';
import { createDemoTargets } from './game/interaction/demo-targets.js';
import { TouchControls, TouchInteractButton, TouchJoystick, TouchSwitchButtons } from './input/touch-joystick.js';
import { loadAssets } from './rendering/assets.js';
import { CanvasView } from './rendering/canvas-view.js';
import { pickShelfTargetAt, renderScene } from './rendering/scene-renderer.js';
import { PointerInput } from './input/pointer.js';
import { renderSpriteSheet } from './rendering/sprite-sheet-view.js';
import { PIXEL_FONT } from './rendering/pixel-shapes.js';
import { ComputerScreen } from './ui/computer-screen.js';
import { BuildBar } from './ui/build-bar.js';
import { EXPANSION_COST_CENTS, buyExpansion } from './game/building/expansion.js';
import { DAY_END_MINUTES, DAY_START_MINUTES } from './game/economy/day-cycle.js';
import { defaultSettings, loadSettings, saveProfile } from './settings/settings-store.js';
import { FpsMonitor } from './settings/fps-monitor.js';
import { PerfProbe, heapMegabytes } from './core/perf-probe.js';
import { browserDevice, detectPreset } from './settings/graphics-presets.js';
import { drawNotifications, hudClockLeft, levelPanelBox } from './rendering/hud.js';
import { UI_DEBUG_COLOR, drawUiPanel, drawUiTextBlock, uiPanelSize } from './rendering/ui-container.js';
import { EXTRA_SHEET_SIZE, EXTRA_SPRITES, SHEET_FILES } from './rendering/sprite-catalog.js';
import { PauseMenu } from './ui/pause-menu.js';
import { AchievementsScreen } from './ui/achievements-screen.js';
import { MainMenu } from './ui/main-menu.js';
import { AUTOSAVE_INTERVAL_MS, deleteSave, readSave, saveSummary, writeSave } from './game/save/save-store.js';
import { SettingsScreen } from './ui/settings-screen.js';
import { TouchLayoutEditor, applyTouchLayout } from './ui/touch-layout-editor.js';
import { AudioHub } from './audio/audio-context.js';
import { LofiMusic } from './audio/lofi-music.js';
import { SoundEffects } from './audio/sound-effects.js';
import { captureSoundState, soundCues } from './audio/sound-cues.js';
import { onMenuMove } from './ui/menu-navigation.js';
import { NetClient, defaultServerUrl } from './net/net-client.js';
import { sendCommand } from './net/command-bus.js';
import { RoomScreen } from './ui/room-screen.js';
import { RoomBrowser } from './ui/room-browser.js';
import { ChatBox, isChatOpenKey } from './ui/chat.js';
import { INDICATOR_SIZE, RESTART_BUTTON_Y, drawConnectionDetails, drawConnectionState, drawPingIndicator } from './ui/connection-indicator.js';
import { restoreGame, serializeGame } from './game/save/save-format.js';

// Старый браузер (S17г-2а): loading-boot.js уже показал «Браузер не поддерживается» — игру не запускать.
if (window.spBrowserUnsupported) throw new Error('Браузер не поддерживается');

installGlobalErrorHandlers(window);

// ---------- Неожиданные ошибки кода (этап 17в, S17в-1а) ----------
// Отдельная ошибка — уведомление не чаще раза в 30 с, игра идёт; ошибки без перерыва 3 с — игра остановлена:
// цикл стоит, автосохранение не пишет (магазин мог испортиться), окно с «Перезагрузить» — последнее целое сохранение.
const errorWatch = new ErrorWatch();
/** Игра остановлена из-за ошибки: цикл и автосохранение больше не запускаются. */
let fatalStopped = false;
const fatalScreen = new FatalErrorScreen(document.getElementById('fatal-error'), {
  reload: () => window.location.reload(),
  getGamepads: () => navigator.getGamepads?.() ?? [],
});
onError((source, error) => {
  if (!isUnexpectedError(source, error)) return;
  const verdict = errorWatch.record(performance.now());
  if (verdict === 'notice') game.notifications.push(USER_MESSAGES.internalNotice, 'error');
  if (verdict === 'fatal') stopOnFatalError();
});
function stopOnFatalError() {
  fatalStopped = true;
  loop?.stop();
  audio.setHidden(true);
  loading.finish();
  fatalScreen.show();
}

// Экран загрузки (этап 17б): код уже загружен, дальше — шрифт и листы текстур.
const loading = new LoadingScreen(document.getElementById('loading-screen'), { sheets: Object.keys(SHEET_FILES).length });

// В сборке (dist) отладка выключена: работают только ?pad= и ?server= (решение пользователя S17а-2а 2026-12-08).
const RELEASE_PARAMS = new Set(['pad', 'server']);
const urlParams = new URLSearchParams(window.location.search);
const params = BUILD.release ? new URLSearchParams([...urlParams].filter(([key]) => RELEASE_PARAMS.has(key))) : urlParams;
/** Новая версия игры скачана и ждёт «Обновить» в главном меню (только в сборке). */
let updateReady = false;
// ?debug=a,b — несколько отладочных режимов через запятую.
const debug = new Set((params.get('debug') ?? '').split(',').filter(Boolean));

// ?touch=1 показывает сенсорное управление на компьютере (для проверки).
if (params.has('touch')) document.documentElement.classList.add('force-touch');

const view = new CanvasView(document.getElementById('game-canvas'), GAME_CONFIG);
const joystick = new TouchJoystick(
  document.getElementById('joystick-base'),
  document.getElementById('joystick-knob'),
);
const interactButton = new TouchInteractButton(document.getElementById('interact-button'));
const gamepadInput = new GamepadInput(() => navigator.getGamepads?.() ?? []);
const input = new InputManager({
  keyboard: new KeyboardInput(window),
  gamepad: gamepadInput,
  touch: new TouchControls(
    joystick,
    interactButton,
    new TouchSwitchButtons(document.getElementById('switch-prev'), document.getElementById('switch-next')),
    new TouchInteractButton(document.getElementById('drop-button')),
    new TouchInteractButton(document.getElementById('take-button')),
  ),
  wheel: new WheelSwitchInput(window),
});
// ?pad=xbox | ?pad=playstation — подсказки показывают кнопки геймпада без подключённого геймпада.
if (PAD_KINDS.includes(params.get('pad'))) input.forcedPadKind = params.get('pad');

// ---------- Настройки устройства (docs/10, этап 12а): хранятся в браузере, не в магазине ----------
/** localStorage может быть недоступен (приватный режим, запрет сайта): тогда настройки живут до перезагрузки. */
function settingsStorage() {
  try {
    return window.localStorage;
  } catch (error) {
    reportError('settings', error);
    return null;
  }
}
const storage = settingsStorage();
// Автоподбор графики (этап 15в): сенсорный экран или слабое устройство — «Низкие», иначе — «Высокие».
// Действует при первом запуске и для параметров, которых нет в сохранённой записи; к нему ведёт сброс графики.
const autoPreset = detectPreset(browserDevice(window));
const { settings, problems: settingsProblems } = loadSettings(storage, { preset: autoPreset });
if (settingsProblems.length > 0) reportError('settings', new Error(`Настройки заменены значениями по умолчанию: ${settingsProblems.join('; ')}`));
gamepadInput.bindings = settings.gamepad.bindings;
const touchElements = {
  root: document.documentElement,
  joystick: [document.getElementById('joystick-base')],
  // Q, R и «< >» двигаются и масштабируются вместе с E (S12а-4).
  action: ['interact-button', 'drop-button', 'take-button', 'switch-buttons'].map((id) => document.getElementById(id)),
};
applyTouchLayout(settings.touch, touchElements, window);
window.addEventListener('resize', () => applyTouchLayout(settings.touch, touchElements, window));
const isTouchUi = () => window.matchMedia?.('(pointer: coarse)').matches || document.documentElement.classList.contains('force-touch');
/** Игровой цикл: появляется в start(); нужен, чтобы применить ограничение FPS. */
let loop = null;

// Звук: фоновая музыка lofi (пользователь 2026-12-07) и эффекты (этап 15а) — один контекст, громкость —
// «Настройки → Звук». Браузер разрешает звук только после действия игрока — нажатие клавиши, мыши или касание.
// Safari на iPhone засчитывает касание только при отпускании пальца (touchend / click), не при touchstart.
const audio = new AudioHub();
const music = new LofiMusic({ hub: audio });
const sfx = new SoundEffects({ hub: audio });
function applySound() {
  music.setVolume(settings.sound.music.volume, settings.sound.music.on);
  sfx.setChannel('sfx', settings.sound.sfx.volume, settings.sound.sfx.on);
  sfx.setChannel('ui', settings.sound.ui.volume, settings.sound.ui.on);
}
applySound();
const unlockAudio = () => audio.unlock();
for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchstart', 'touchend', 'click']) {
  window.addEventListener(type, unlockAudio, { capture: true, passive: true });
}
// Нажатие кнопки меню — звук интерфейса (мышь, касание; клавиатура и геймпад нажимают через click()).
// Игровые сенсорные кнопки и кнопки, которые открывают / закрывают экран (у них свой звук), — без щелчка.
const SILENT_BUTTONS = '#touch-controls, #pause-button, #computer-close, #chat-button';
document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('button, .menu-picker-item') : null;
  if (button && !button.closest(SILENT_BUTTONS)) sfx.play('click');
}, { capture: true });
onMenuMove(() => sfx.play('move'));
/** Звуковое состояние прошлого кадра (audio/sound-cues.js). */
let lastSoundState = null;

/** Применяет изменённый профиль и сохраняет его. */
function applySettings(profile) {
  loop?.setFpsLimit(settings.graphics.fpsLimit);
  applySound();
  if (gamepadInput.bindings !== settings.gamepad.bindings) {
    gamepadInput.bindings = settings.gamepad.bindings;
    input.holdPadActions();
  }
  applyTouchLayout(settings.touch, touchElements, window);
  const saved = saveProfile(storage, settings, profile);
  if (saved.ok) return;
  reportError('settings', new Error(`Не удалось сохранить настройки (${profile}): ${saved.reason}`));
  // Один раз за запуск (S17в-4а).
  if (!settingsWarningShown) game.notifications.push(USER_MESSAGES.settingsNotSaved, 'warning');
  settingsWarningShown = true;
}
let settingsWarningShown = false;

const pointer = new PointerInput(view.canvas, GAME_CONFIG);
/** Камера последнего кадра: по ней мышь и касание находят полку на экране. */
let lastCam = null;
/**
 * Игра. При загрузке сохранения и новом магазине объект не заменяется — в него переносится новое состояние
 * (replaceGame): меню и панели держат ссылку на этот объект.
 */
const game = new Game();
// Отладочные параметры (?debug, ?start, ?time, ?sprites…): без главного меню и без автосохранения —
// проверки не затирают настоящий магазин (этап 13). ?pad= (подписи кнопок), ?debug=expose (доступ из консоли),
// ?debug=coords (подпись сцены и клетки игрока)
// и ?server= (адрес сервера мультиплеера) мир не меняют — с ними игра обычная.
const NORMAL_PARAMS = new Set(['pad', 'debug', 'server']);
const NORMAL_DEBUG = new Set(['expose', 'coords', 'perf']);
const devSession = [...params.keys()].some((key) => !NORMAL_PARAMS.has(key)) || [...debug].some((flag) => !NORMAL_DEBUG.has(flag));

// Dev-параметры для проверки:
//   ?start=street|shop|warehouse — игрок на тротуаре, в зале или на складе;
//   ?sprites=goods|equipment|extra|characters — контрольный лист текстур вместо игры.
const START_POINTS = {
  street: ['hall', 21, 8],
  shop: ['hall', 8, 8],
  shelves: ['hall', 8, 4],
  shelf: ['hall', 4, 4],
  checkout: ['hall', 13, 6],
  cashier: ['hall', 14, 5], // перед кассой: E — встать за неё
  warehouse: ['warehouse', 5, 8],
  rack: ['warehouse', 3, 4],
  computer: ['office', 4, 4],
};
// ?debug=targets включает демонстрационные цели взаимодействия (не игровые механики).
if (debug.has('targets')) game.targets = createDemoTargets(game.scenes);
// ?debug=boxes — пустые коробки на тротуаре и в зале; ?debug=order — заказ: 2 коробки хлеба и 1 риса.
if (debug.has('boxes')) {
  const hall = game.scenes.get('hall');
  for (const [x, y] of [[21 * 32 + 16, 9 * 32 + 24], [21 * 32 + 16, 9 * 32 + 24], [16 * 32 + 16, 9 * 32 + 24]]) {
    dropItem(hall, createBox(game.objectIds), x, y);
  }
}
if (debug.has('order')) {
  placeOrder(game, 'bread', 2);
  placeOrder(game, 'rice', 1);
}

// ?debug=stock раскладывает товары по торговым стеллажам зала: все три состояния (0, 8, 16 из 16).
if (debug.has('stock')) {
  const counts = [16, 8, 16, 4, 16, 0];
  const shelves = game.scenes.get('hall').objects.filter((o) => o.slots);
  let p = 0;
  for (const shelf of shelves) {
    shelf.slots.forEach((slot, i) => {
      // Через addToSlot: товар кладётся партией, иначе кнопка «забрать» теряла бы его.
      if (counts[i] > 0) addToSlot(shelf, i, PRODUCTS[p % PRODUCTS.length].id, counts[i]);
      p += 1;
    });
  }
}
const dropButton = document.getElementById('drop-button');
const takeButton = document.getElementById('take-button');
// ?debug=carry — в руках коробка хлеба (32 шт.), для проверки выкладки.
if (debug.has('carry')) {
  game.carrying = createBox(game.objectIds, { productId: 'bread', count: 32, unitCostCents: 100 });
}
// ?debug=empty — пустая коробка в руках, для проверки сбора с полки (кнопка «забрать»).
if (debug.has('empty')) game.carrying = createBox(game.objectIds);
// ?debug=rack — на складском стеллаже несколько коробок (проверка вида).
if (debug.has('rack')) {
  const rack = game.scenes.get('warehouse').objects.find((o) => o.cells);
  ['bread', 'rice', null, 'sugar', 'pasta'].forEach((productId, i) => {
    rack.cells[(i * 2) % rack.cells.length] =createBox(game.objectIds, productId ? { productId, count: 32, unitCostCents: 100 } : {});
  });
}
// ?rep=40 — репутация на старте, до начала дня — план покупателей считается от неё (проверка шкалы, восстановления и потока; этап 10в).
if (params.has('rep')) game.reputation = Number(params.get('rep'));
// ?debug=open — рабочий день уже начат; ?time=21:58 — начат и часы стоят на этом времени (проверка 22:00).
const timeParam = /^(\d{1,2}):(\d{2})$/.exec(params.get('time') ?? '');
if (debug.has('open') || timeParam) game.startWorkDay();
if (timeParam) {
  const minutes = Number(timeParam[1]) * 60 + Number(timeParam[2]);
  game.day.minutes = Math.max(DAY_START_MINUTES, Math.min(DAY_END_MINUTES, minutes));
  // Покупатели, которые по плану пришли бы раньше, не появляются толпой.
  game.customers.skipArrivalsBefore(game.day.minutes);
  // Пропущенные часы репутация не проверяет: первая проверка — в следующий целый час.
  game.rep.startDay(game.day.minutes);
}
// ?debug=customers — рабочий день начат и сразу на тротуаре появляются покупатели (?customers=N, по умолчанию 6).
if (debug.has('customers')) {
  if (game.day.phase === 'closed') game.startWorkDay();
  const count = Number(params.get('customers') ?? 6);
  for (let i = 0; i < count; i += 1) game.customers.spawn(game, game.hall);
}
// ?debug=staff — наняты кассир, грузчик и продавец (?staff=cashier,loader — свой набор должностей).
if (debug.has('staff')) {
  for (const role of (params.get('staff') ?? 'cashier,loader,seller').split(',')) game.staff.hire(game, role);
}
// ?debug=thief — сразу входит вор (полезно вместе со stock): над ним «!» после первой кражи.
if (debug.has('thief')) game.customers.spawn(game, game.hall, { thief: true });
// ?debug=dirt — в зале несколько пятен; ?debug=mop — швабра сразу в руках (этап 10б).
if (debug.has('dirt')) {
  for (const [col, row] of [[5, 6], [9, 7], [12, 9], [15, 6]]) addDirt(game.hall, game.objectIds, col, row);
}
if (debug.has('mop')) {
  const office = game.scenes.get('office');
  const mop = office.items.find((it) => it.kind === 'mop');
  game.carrying = takeItem(office, mop.id);
}
// ?debug=build — сразу режим строительства в зале (?buy=shelf-small — покупка; ?build=warehouse — склад). Этап 11а.
if (debug.has('build')) {
  game.player.placeAtTile('office', 4, 4);
  game.enterBuild(params.get('build') ?? 'hall', params.get('buy'));
}
// ?expand=2 — зал расширен 2 раза, ?expandWarehouse=1 — склад (этап 11б; деньги не списываются).
for (const [param, sceneId] of [['expand', 'hall'], ['expandWarehouse', 'warehouse']]) {
  for (let i = 0; i < Number(params.get(param) ?? 0); i += 1) {
    game.balanceCents += EXPANSION_COST_CENTS;
    buyExpansion(game, sceneId);
  }
}
game.ledger.today.delete('expansion');
game.balanceChanges = [];
// ---------- Мультиплеер (этап 14а): сервер авторитетен, game в комнате — копия для рисования ----------
const net = new NetClient({
  game,
  storage,
  url: defaultServerUrl(window.location, params, BUILD.server),
  events: {
    onRequest: (request) => game.notifications.push(`Просится войти: ${request.nickname} (Пауза → Мультиплеер)`, 'info'),
    // Чужое сообщение или сообщение сервера — звук интерфейса (этап 15а); своё и свои ошибки — без звука.
    onChat: (message) => {
      if (message.kind === 'system' || (message.kind === 'player' && message.playerId !== net.playerId)) sfx.play('chat');
    },
    // Исключён Host-ом (этап 14в): большое окно с причиной, меню паузы и компьютер закрываются (docs/09 §3, §11).
    onKicked: (reason) => {
      pauseMenu.close();
      replaceGame(new Game());
      mainMenu.showKicked(reason);
    },
    onClosed: (reason, role, { broken = false } = {}) => {
      if (role === 'host' && broken) {
        // Критическая ошибка комнаты (14г, S14г-8): присланное состояние могло испортиться — не переносится и не
        // сохраняется; загружается последнее локальное сохранение Host.
        restoreLocalSave();
        game.notifications.push(`${reason}. Загружено последнее сохранение`, 'warning');
      } else if (role === 'host') {
        // Связь потеряна или сервер закрыл комнату: магазин Host продолжается в одиночной игре.
        toSolo();
        game.notifications.push(`${reason}. Игра продолжается без комнаты`, 'warning');
      } else {
        leaveAsGuest(reason);
      }
    },
  },
});

/**
 * Host без комнаты: копия магазина из комнаты становится одиночной игрой (через формат сохранения —
 * покупатели не переносятся, их товар возвращается на полки, как при загрузке сохранения, S13-3).
 */
function toSolo() {
  let next;
  try {
    next = restoreGame(serializeGame(game));
  } catch (error) {
    // Копия комнаты не прошла проверку целостности — последнее сохранение Host.
    reportError('save', error);
    next = readSave(storage).game ?? new Game();
  }
  replaceGame(next);
  // Меню паузы могло остаться открытым: персонаж стоит, пока оно на экране.
  if (pauseMenu.isOpen) game.openMenu({ force: true });
  saveNow();
}

/** Host после «Ошибки сервера»: своё последнее целое сохранение (повреждённое не загружается, docs/11 §11). */
function restoreLocalSave() {
  const result = readSave(storage);
  if (!result.game) reportError('save', new Error(`Сохранение не загружается: ${result.problems.join('; ')}`));
  replaceGame(result.game ?? new Game());
  if (pauseMenu.isOpen) game.openMenu({ force: true });
}

/** «В главное меню» во время перезапуска сервера (S14г-6): не ждать; Host — магазин в одиночную игру. */
function leaveRestartWait() {
  if (net.isGuest) {
    net.leave();
    leaveAsGuest('Вы вышли из комнаты');
    return;
  }
  net.leave();
  toSolo();
  pauseMenu.close();
  mainMenu.show('Магазин сохранён');
}

/** Гость вышел или комната закрылась: у гостя ничего не сохраняется (пользователь 2026-12-08). */
function leaveAsGuest(reason) {
  pauseMenu.close();
  replaceGame(new Game());
  mainMenu.show(reason);
}

// ?debug=expose — игра и музыка доступны из консоли как window.game и window.music (проверки в браузере).
if (debug.has('expose')) {
  window.game = game;
  window.music = music;
  window.sfx = sfx;
  window.net = net;
  // Проверка геймпада и подписей кнопок в Edge (этап 16в, tools/check/devices.mjs).
  window.input = input;
}
const computerScreen = new ComputerScreen(document.getElementById('computer-screen'), view.canvas);
const buildBar = new BuildBar(document.getElementById('build-bar'), view.canvas);
// ---------- Меню паузы и настройки (docs/09 §7, docs/10; этап 12а) ----------
const settingsScreen = new SettingsScreen(document.getElementById('settings-screen'), {
  settings,
  onChange: applySettings,
  onBack: () => {},
  onEditTouch: () => {},
  isTouch: isTouchUi,
  padKind: () => input.padKind,
  autoPreset,
});
const touchEditor = new TouchLayoutEditor(document.getElementById('touch-editor'), touchElements, {
  getLayout: () => settings.touch,
  onChange: () => applySettings('touch'),
  onDone: () => {},
  defaults: () => defaultSettings().touch,
});
const pauseMenu = new PauseMenu({
  root: document.getElementById('pause-menu'),
  settings: settingsScreen,
  touchEditor,
  achievements: new AchievementsScreen(document.getElementById('achievements-screen'), { game }),
  room: new RoomScreen(document.getElementById('room-screen'), {
    net,
    game,
    onOpen: async (nickname, roomSettings) => {
      // Возраст локального сохранения — до записи: сервер сравнит его со своим снимком (14г, docs/11 §11).
      const savedAt = saveSummary(storage).savedAt;
      const saveAgeMs = Number.isFinite(savedAt) ? Math.max(0, Date.now() - savedAt) : null;
      saveNow();
      const result = await net.openRoom(nickname, serializeGame(game), roomSettings, saveAgeMs);
      // Меню паузы открыто: персонаж стоит и на сервере.
      if (result.ok) sendCommand(game, 'menu.open');
      return result;
    },
    onLeave: () => {
      if (net.isGuest) {
        net.leave();
        leaveAsGuest('Вы вышли из комнаты');
        return;
      }
      net.leave();
      toSolo();
    },
  }),
  game,
  notify: (text) => game.notifications.push(text, 'error'),
  // Нажатия, сделанные в меню (например, Y, пока мир стоял), не должны сработать в игре после закрытия.
  onClose: () => input.clearLatches(),
  // Под вопросом «Выйти в главное меню?» — что будет при выходе (docs/09 «Выход», S17г-5а).
  exitNote: () => (net.isGuest ? 'Вы выйдете из комнаты' : net.active ? 'Магазин сохранится. Комната подождёт вас 30 с' : 'Магазин сохранится'),
  // «Выйти из супермаркета» после «Да»: сохранить и в главное меню (этап 13, S13-4).
  onExit: () => {
    if (net.isGuest) {
      net.leave();
      leaveAsGuest('Вы вышли из комнаты');
      return;
    }
    if (net.active) {
      // «Выйти» у Host — не закрытие: сервер ждёт 30 с, в главном меню — «Вернуться в комнату» (docs/03 §14, S14б-4).
      net.suspend();
      toSolo();
    }
    saveNow();
    pauseMenu.close();
    mainMenu.show('Магазин сохранён');
  },
});

// ---------- Сохранения (этап 13, docs/11; решения пользователя 2026-12-07 — S13) ----------
// Автосохранение: в конце дня (с резервной копией), раз в 30 с, при скрытии и закрытии вкладки.
let lastSaveAt = performance.now();
let savedDay = game.day.day;
let savedDefeat = false;
let saveErrorShown = false;

/** Сохраняет магазин; ошибка — уведомление (один раз подряд) и запись в журнал ошибок. */
function saveNow({ rotate = false } = {}) {
  // Гость мультиплеера ничего не сохраняет; Host сохраняет присланное сервером (пользователь 2026-12-08).
  if (devSession || fatalStopped || net.isGuest || net.status === 'pending') return;
  lastSaveAt = performance.now();
  const result = writeSave(storage, game, { rotate });
  if (result.ok) {
    saveErrorShown = false;
    return;
  }
  reportError('save', new Error(`Не удалось сохранить: ${result.reason}`));
  if (!saveErrorShown) game.notifications.push(result.message, 'error');
  saveErrorShown = true;
}

/** Переносит состояние другой игры (загрузка, новый магазин) в общий объект game. */
function replaceGame(next) {
  Object.assign(game, next);
  savedDay = game.day.day;
  savedDefeat = Boolean(game.defeat);
  lastCam = null;
  input.clearLatches();
}

/** Новый магазин: прежнее сохранение удаляется (с подтверждением в главном меню). */
function startNewShop() {
  if (net.active || net.status !== 'offline') net.leave();
  deleteSave(storage);
  replaceGame(new Game());
  saveNow();
}

const mainMenu = new MainMenu(document.getElementById('main-menu'), {
  summary: () => saveSummary(storage),
  onContinue: () => {
    const result = readSave(storage);
    if (!result.game) {
      reportError('save', new Error(`Сохранение не загружается: ${result.problems.join('; ')}`));
      return { ok: false, reason: 'Сохранение повреждено и не загружается. Можно начать новый магазин.' };
    }
    replaceGame(result.game);
    if (result.source === 'backup') {
      // Основное повреждено — загружена последняя целая резервная копия (docs/11 §15).
      reportError('save', new Error(`Загружена резервная копия ${result.backupIndex}: ${result.problems.join('; ')}`));
      game.notifications.push('Сохранение было повреждено — загружена резервная копия', 'warning');
      saveNow();
    }
    return { ok: true };
  },
  onNew: startNewShop,
  onDelete: () => deleteSave(storage),
  // «Присоединиться» (этап 14а): копия магазина комнаты рисуется в чистой игре.
  nickname: () => net.nickname,
  onJoin: (nickname, code, password) => {
    replaceGame(new Game());
    return net.join(nickname, code, password);
  },
  // «Найти комнату» (этап 14в): экран списка поверх главного меню.
  onFind: () => roomBrowser.open(),
  // Новая версия скачана (сборка, S17а-1а): «Обновить» включает её и перезагружает страницу.
  updateReady: () => updateReady,
  version: BUILD.version,
  onUpdate: () => {
    saveNow();
    applyUpdate();
  },
  onCancelJoin: () => net.disconnect(),
  // «Вернуться в комнату» (этап 14б): пока сервер ждёт; состояние комнаты придёт от сервера.
  resumable: () => net.resumeInfo(),
  // Сохранять здесь нечего: Host сохранил магазин при «Выйти», у гостя сохранения нет.
  onResume: async () => {
    replaceGame(new Game());
    const result = await net.resume(net.nickname);
    if (!result.ok) {
      // Не вышло — прежний магазин (у Host — сохранённый) снова на месте.
      const saved = readSave(storage).game;
      replaceGame(saved ?? new Game());
    }
    return result;
  },
});
const roomBrowser = new RoomBrowser(document.getElementById('room-browser'), {
  net,
  onJoin: (nickname, code, password) => mainMenu.startJoin(nickname, code, password),
  onBack: () => mainMenu.render('find'),
});

// ---------- Чат комнаты (этап 14в, docs/09 §12) ----------
const chatBox = new ChatBox(document.getElementById('chat'), document.getElementById('chat-button'), {
  net,
  // Пока чат открыт, клавиши игры не работают (поле ввода), нажатия не должны сработать после него.
  onOpenChange: () => input.clearLatches(),
});
// Enter — открыть чат (docs/10 §7): в комнате, вне главного меню и не в поле ввода или на кнопке.
window.addEventListener('keydown', (event) => {
  if (!isChatOpenKey(event) || !net.active || mainMenu.isOpen || chatBox.open) return;
  event.preventDefault();
  chatBox.show();
});
/** Кнопка «Чат» в пикселях мира: справа от панели уровня (на сенсорном экране она в верхнем ряду, hud.js). */
function chatButtonBox() {
  const level = levelPanelBox(game, GAME_CONFIG.height, { touch: isTouchUi() });
  return { x: level.x + level.w + 4, y: level.y, w: 0, h: level.h };
}

/** Открывает паузу; старые нажатия не должны сработать в меню или после него. */
/** Открыт компьютер, режим строительства, итоги дня, экран поражения или меню паузы. */
function anyMenuOpen() {
  return mainMenu.isOpen || pauseMenu.isOpen || game.computerOpen || Boolean(game.build) || Boolean(game.defeat) || game.day.phase === 'summary';
}

function openPause(options) {
  if (pauseMenu.open(options)) input.clearLatches();
}
const pauseButton = document.getElementById('pause-button');
pauseButton.addEventListener('click', () => {
  pauseButton.blur();
  openPause();
});
/** Кнопка паузы в пикселях мира: справа сверху, под временем (ВРЕМЕННО, S12а-1). Вид — спрайт pause-button листа extra.png. */
const PAUSE_SPRITE = EXTRA_SPRITES['pause-button'];
const PAUSE_BUTTON = { x: GAME_CONFIG.width - 6 - PAUSE_SPRITE[2], y: 32, size: PAUSE_SPRITE[2] };
pauseButton.style.backgroundImage = `url("${SHEET_FILES.extra}")`;
const overlayCanvas = document.getElementById('overlay-canvas');
overlayCanvas.width = GAME_CONFIG.width;
overlayCanvas.height = GAME_CONFIG.height;
const overlayCtx = overlayCanvas.getContext('2d');
overlayCtx.imageSmoothingEnabled = false;
const fpsMonitor = new FpsMonitor();
// ?debug=perf — время шага симуляции и отрисовки, память, число объектов (этап 16а). Обычная игра, не отладка:
// можно включить на телефоне с настоящим магазином. window.perfProbe — для скриптов замера.
const perfProbe = debug.has('perf') ? new PerfProbe() : null;
if (perfProbe) window.perfProbe = perfProbe;
const computerClose = document.getElementById('computer-close');

// Индикатор соединения (этап 14б): слева от часов; нажатие — подробности (docs/03 §16).
const pingButton = document.getElementById('ping-button');
let showConnectionDetails = false;
pingButton.addEventListener('click', () => {
  pingButton.blur();
  showConnectionDetails = !showConnectionDetails;
});

// Перезапуск сервера (этап 14г, S14г-6): «В главное меню», не дожидаясь возвращения сервера.
const restartButton = document.getElementById('restart-menu-button');
restartButton.addEventListener('click', () => {
  restartButton.blur();
  leaveRestartWait();
});

/** Место индикатора в пикселях мира: слева от часов (ширины панелей часов и статуса — как в hud.js). */
function indicatorBox() {
  const clockLeft = hudClockLeft(GAME_CONFIG.width);
  const panelH = uiPanelSize(5 * 8).h;
  return { x: clockLeft - 4 - INDICATOR_SIZE.w, y: 6 + Math.round((panelH - INDICATOR_SIZE.h) / 2), ...INDICATOR_SIZE };
}

/** Каждый кадр: меню, верхний холст и кнопка паузы повторяют положение и масштаб холста мира. */
function layoutOverlays() {
  const rect = view.canvas.getBoundingClientRect();
  pauseMenu.layout(rect);
  mainMenu.layout(rect);
  roomBrowser.layout(rect);
  chatBox.layout(rect, chatButtonBox(), GAME_CONFIG.width, GAME_CONFIG.height, mainMenu.isOpen);
  Object.assign(overlayCanvas.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  const k = rect.width / GAME_CONFIG.width;
  Object.assign(pauseButton.style, {
    left: `${rect.left + PAUSE_BUTTON.x * k}px`,
    top: `${rect.top + PAUSE_BUTTON.y * k}px`,
    width: `${PAUSE_BUTTON.size * k}px`,
    height: `${PAUSE_BUTTON.size * k}px`,
    // Спрайт кнопки из листа: лист масштабируется вместе с холстом, сдвиг — на место спрайта.
    backgroundSize: `${EXTRA_SHEET_SIZE.w * k}px ${EXTRA_SHEET_SIZE.h * k}px`,
    backgroundPosition: `${-PAUSE_SPRITE[0] * k}px ${-PAUSE_SPRITE[1] * k}px`,
  });
  pauseButton.hidden = anyMenuOpen();
  const box = indicatorBox();
  Object.assign(pingButton.style, {
    left: `${rect.left + box.x * k}px`,
    top: `${rect.top + box.y * k}px`,
    width: `${box.w * k}px`,
    height: `${box.h * k}px`,
  });
  pingButton.hidden = !net.active || game.computerOpen || mainMenu.isOpen;
  if (!net.active) showConnectionDetails = false;
  restartButton.hidden = !(net.active && net.restarting && net.link === 'reconnecting');
  if (!restartButton.hidden) {
    Object.assign(restartButton.style, {
      left: `${rect.left + (GAME_CONFIG.width / 2) * k}px`,
      top: `${rect.top + (GAME_CONFIG.height / 2 + RESTART_BUTTON_Y) * k}px`,
      fontSize: `${8 * k}px`,
    });
  }
}

/** Уведомления и FPS — на верхнем холсте: видны поверх меню паузы и компьютера (docs/09 §10). */
/** Звуки событий кадра (этап 15а): сравнение с прошлым кадром — одинаково в одиночной игре и в комнате. */
function playSoundCues() {
  const state = captureSoundState(game, {
    room: net.active ? `${net.code}:${net.playerId}` : 'solo',
    panel: pauseMenu.state,
  });
  for (const cue of soundCues(lastSoundState, state)) sfx.play(cue);
  lastSoundState = state;
}

function drawOverlay(assets) {
  overlayCtx.clearRect(0, 0, GAME_CONFIG.width, GAME_CONFIG.height);
  drawNotifications(overlayCtx, assets, game.notifications, GAME_CONFIG.width, GAME_CONFIG.height);
  if (settings.graphics.showFps) {
    // Слева от часов в верхней полосе HUD: не перекрывается меню и настройками.
    // Ширины панелей часов (5 знаков) и статуса (6 знаков) — как в hud.js.
    const text = `${fpsMonitor.current} FPS`;
    let right = hudClockLeft(GAME_CONFIG.width) - 4;
    if (net.active) right = indicatorBox().x - 4;
    // В панели UI-контейнера, цветом отладки (пользователь 2026-12-08); на одной линии с часами.
    const panel = uiPanelSize(text.length * 8);
    let y = 6;
    if (game.computerOpen) {
      // Компьютер занимает весь холст: FPS — в его заголовке, вплотную слева от кнопки X.
      const canvasRect = view.canvas.getBoundingClientRect();
      const close = computerClose.getBoundingClientRect();
      const k = canvasRect.width / GAME_CONFIG.width;
      right = (close.left - canvasRect.left) / k - 4;
      y = Math.round((close.top - canvasRect.top) / k + (close.height / k - panel.h) / 2);
    }
    drawUiPanel(overlayCtx, assets.atlas, text, Math.round(right - panel.w), y, { color: UI_DEBUG_COLOR });
  }
  if (net.active) {
    // Соединение (этап 14б): затемнение при переподключении, надписи, ping у часов (поверх компьютера — нет:
    // там своя верхняя полоса).
    drawConnectionState(overlayCtx, assets.atlas, net, GAME_CONFIG.width, GAME_CONFIG.height);
    if (!game.computerOpen) {
      const box = indicatorBox();
      drawPingIndicator(overlayCtx, net.link === 'online' ? net.ping : null, box.x, box.y);
      if (showConnectionDetails) drawConnectionDetails(overlayCtx, assets.atlas, net, box.x + box.w, box.y + box.h + 4);
    }
  }
  if (debug.has('pad')) drawPadDebug(assets);
  // Поверх компьютера не рисуется: закрывал бы вкладки (FPS остаётся в заголовке).
  if (perfProbe && !game.computerOpen) drawPerf(assets);
}

/** Счётчики ?debug=perf: слева, под верхней полосой HUD. Среднее / максимум за секунду. */
function drawPerf(assets) {
  const sim = perfProbe.stats('sim');
  const draw = perfProbe.stats('draw');
  const frame = perfProbe.stats('frame');
  const heapMb = heapMegabytes();
  let objects = 0;
  let boxes = 0;
  for (const scene of game.scenes.values()) {
    objects += scene.objects.length;
    for (const item of scene.items ?? []) if (item.kind === 'box') boxes += 1;
    for (const o of scene.objects) if (o.cells) for (const cell of o.cells) if (cell) boxes += 1;
  }
  const npc = game.customers.activeCount + game.staff.members.length;
  const lines = [
    `${fpsMonitor.current} FPS`,
    `SIM ${sim.avg.toFixed(2)}/${sim.max.toFixed(1)} MS`,
    `DRAW ${draw.avg.toFixed(2)}/${draw.max.toFixed(1)} MS`,
    `FRAME ${frame.avg.toFixed(2)}/${frame.max.toFixed(1)} MS`,
    `MEM ${heapMb === null ? '-' : heapMb.toFixed(0)} MB`,
    `NPC ${npc} OBJ ${objects} BOX ${boxes}`,
  ];
  // В панели UI-контейнера (пользователь 2026-12-08): читается поверх стеллажей и толпы.
  drawUiTextBlock(overlayCtx, assets.atlas, lines, 4, 32);
}

// ?debug=pad — что браузер отдаёт игре о геймпадах (поиск причины «геймпад не реагирует»).
// Gamepad API работает только в защищённом контексте (https или localhost) и показывает геймпад
// после первого нажатия кнопки на открытой вкладке.
const padEvents = [];
window.addEventListener('gamepadconnected', (e) => padEvents.push(`+ ${e.gamepad.index}: ${e.gamepad.id}`));
window.addEventListener('gamepaddisconnected', (e) => padEvents.push(`- ${e.gamepad.index}: ${e.gamepad.id}`));

function drawPadDebug(assets) {
  const lines = [
    `SECURE: ${window.isSecureContext ? 'да' : 'НЕТ (нужен localhost или https)'}`,
    `API: ${typeof navigator.getGamepads === 'function' ? 'есть' : 'НЕТ'}`,
    `ВВОД: ${input.lastDevice}  ПОДПИСИ: ${input.labelDevice()}`,
    ...padEvents.slice(-2),
  ];
  let pads = [];
  try {
    pads = Array.from(navigator.getGamepads?.() ?? []);
  } catch (error) {
    lines.push(`ОШИБКА: ${error.message}`);
  }
  if (!pads.some(Boolean)) lines.push('ГЕЙМПАДОВ НЕТ: нажмите любую кнопку');
  for (const pad of pads) {
    if (!pad) continue;
    const pressed = pad.buttons.map((b, i) => (b.pressed || b.value > 0.5 ? i : null)).filter((i) => i !== null);
    lines.push(`#${pad.index} ${pad.connected ? 'connected' : 'off'} map=${pad.mapping || '-'}`);
    lines.push(pad.id.slice(0, 70));
    lines.push(`axes ${pad.axes.map((a) => a.toFixed(2)).join(' ')}`);
    lines.push(`buttons ${pressed.join(',') || '-'}`);
  }
  drawUiTextBlock(overlayCtx, assets.atlas, lines.map((line) => line.slice(0, 74)), 4, 60, { maxWidth: GAME_CONFIG.width - 8 });
}

const newGameButton = document.getElementById('new-game-button');
// Новая игра после поражения: сохранение удаляется, начинается новый магазин (этап 13).
newGameButton.addEventListener('click', () => {
  newGameButton.blur();
  if (devSession) window.location.reload();
  else startNewShop();
});
const switchButtons = document.getElementById('switch-buttons');
const startPoint = START_POINTS[params.get('start')];
if (startPoint) game.player.placeAtTile(...startPoint);
const spriteSheetGroup = params.get('sprites');

// ?debug=input показывает последнее устройство и подпись кнопки взаимодействия (временно, до HUD этапа 12).
const showInputDebug = debug.has('input');

async function start() {
  // Шрифт и текстуры нужно дождаться до первой отрисовки.
  const [assets] = await Promise.all([
    loadAssets({ onProgress: () => loading.sheetLoaded() }),
    document.fonts.load(PIXEL_FONT, 'ТОРГОВЫЙ ЗАЛ')
      .catch((error) => reportError('font', error))
      .finally(() => loading.fontLoaded()),
  ]);

  loop = new GameLoop({
    update: (dt) => {
      input.poll();
      // Кнопка геймпада — тоже действие игрока: попробовать включить музыку (Chrome может не разрешить).
      if (input.lastDevice === 'gamepad' && audio.ctx?.state !== 'running') audio.unlock();
      // Главное меню: мир стоит; выбор пункта тем же нажатием не должен сработать в игре.
      if (mainMenu.isOpen) {
        const keyNav = input.consumeMenuNav();
        const padNav = input.consumeNav();
        (roomBrowser.isOpen ? roomBrowser : mainMenu).handleInput({
          nav: keyNav.x !== 0 || keyNav.y !== 0 ? keyNav : padNav,
          select: input.consumeMenuSelect(),
          back: input.consumePause() || input.consumeMenuBack(),
        });
        input.consumeMenuTab();
        input.consumePadPresses();
        if (!mainMenu.isOpen) input.clearLatches();
        return;
      }
      // Меню паузы (этап 12а): пока оно открыто, стрелки / крестовина / стик выбирают пункт,
      // E / A (×) — нажимает, Esc / Q / B (○) / кнопка паузы — назад, LB / RB (L1 / R1) — вкладки.
      if (pauseMenu.isOpen) {
        const keyNav = input.consumeMenuNav();
        const padNav = input.consumeNav();
        pauseMenu.handleInput({
          nav: keyNav.x !== 0 || keyNav.y !== 0 ? keyNav : padNav,
          select: input.consumeMenuSelect(),
          back: input.consumePause() || input.consumeMenuBack(),
          tab: input.consumeMenuTab(),
          padPresses: input.consumePadPresses(),
        });
      } else if (game.computerOpen) {
        // Компьютер управляется так же, как настройки (пользователь 2026-12-07); B / Esc / Q — как кнопка X.
        const keyNav = input.consumeMenuNav();
        const padNav = input.consumeNav();
        const back = input.consumePause() || input.consumeMenuBack();
        computerScreen.handleInput({
          nav: keyNav.x !== 0 || keyNav.y !== 0 ? keyNav : padNav,
          select: input.consumeMenuSelect(),
          back,
          tab: input.consumeMenuTab(),
        });
        input.consumePadPresses();
        // Компьютер закрыт (B / Esc / Q) или нажатый пункт увёл из него («Купить и поставить» включает
        // строительство): то же нажатие A / E не должно сработать в игре как «взаимодействие» —
        // иначе стеллаж ставился сразу после покупки (баг, пользователь 2026-12-07).
        if (!game.computerOpen) input.clearLatches();
      } else {
        // Вне меню эти нажатия не нужны: сбрасываем, чтобы они не сработали при открытии.
        input.consumeMenuNav();
        input.consumeMenuSelect();
        input.consumeMenuBack();
        input.consumeMenuTab();
        input.consumePadPresses();
        if (input.consumePause()) openPause();
      }
      // После возврата на вкладку мир стоит, пока игрок не нажмёт «Продолжить» (docs/10 §5).
      if (pauseMenu.frozen) return;
      // Мышь/касание по полке стеллажа: какую полку указали — по последней отрисованной камере.
      const point = pointer.consume();
      // Режим строительства: мышь и касание двигают курсор по клеткам, клик мыши — как E (этап 11а).
      const building = Boolean(game.build);
      const buildTile = building && point && lastCam
        ? { col: Math.floor((point.x + lastCam.x) / GAME_CONFIG.tileSize), row: Math.floor((point.y + lastCam.y) / GAME_CONFIG.tileSize) }
        : null;
      const buildClick = Boolean(buildTile && point.click);
      const pointId = !building && point && lastCam ? pickShelfTargetAt(game, point.x, point.y, lastCam) : null;
      const pointClick = Boolean(point?.click && pointId);
      if (pointClick) pointer.startHolding();
      // Правая кнопка мыши по полке — «забрать», как R (решение пользователя 2026-12-07).
      const pointTake = Boolean(point?.take && pointId);
      if (pointTake) pointer.startTakeHolding();
      // Нажатия и переключения «защёлкнуты» менеджером и снимаются здесь, один раз на шаг.
      // В комнате мультиплеера намерение уходит на сервер, а мир приходит от него (этап 14а).
      const step = net.active ? (d, intent) => net.step(d, intent) : (d, intent) => game.update(d, intent);
      const intent = {
        move: input.getMoveVector(),
        interactPressed: input.consumeInteract() || buildClick,
        interactHeld: input.isInteractHeld() || pointer.isHeld(),
        switchDir: input.consumeSwitch(),
        nav: input.consumeNav(),
        pointId,
        pointClick,
        takePressed: input.consumeTake() || pointTake || buildBar.consume('sell'),
        takeHeld: input.isTakeHeld() || pointer.isTakeHeld(),
        dropPressed: input.consumeDrop() || buildBar.consume('done'),
        dropHeld: input.isDropHeld(),
        undoPressed: input.consumeUndo() || buildBar.consume('undo'),
        redoPressed: input.consumeRedo() || buildBar.consume('redo'),
        buildTile,
      };
      if (perfProbe) perfProbe.time('sim', () => step(dt, intent));
      else step(dt, intent);
      // Автосохранение: новый день — с резервной копией; поражение — сразу; иначе раз в 30 с.
      if (game.day.day !== savedDay) {
        savedDay = game.day.day;
        saveNow({ rotate: true });
      } else if (Boolean(game.defeat) !== savedDefeat) {
        savedDefeat = Boolean(game.defeat);
        saveNow();
      } else if (performance.now() - lastSaveAt >= AUTOSAVE_INTERVAL_MS) {
        saveNow();
      }
    },
    render: (alpha) => {
      const frameStart = perfProbe ? performance.now() : 0;
      input.poll(); // кадры чаще шагов симуляции: короткие нажатия не теряются
      // Меню паузы (с настройками, достижениями, мультиплеером) или компьютер — музыка тише и «за стеной» (НГ-2а).
      music.setMuffled(pauseMenu.isOpen || game.computerOpen);
      // Средний FPS ниже 30 за 5 с — предупреждение, не чаще раза в минуту (S12а-6, ВРЕМЕННО).
      const lowFps = fpsMonitor.frame(performance.now(), loop.fpsLimit);
      if (lowFps !== null && !spriteSheetGroup) game.notifications.push(`Низкая производительность: ${lowFps} FPS`, 'warning');
      if (spriteSheetGroup) {
        renderSpriteSheet(view.ctx, assets, spriteSheetGroup, GAME_CONFIG.width, GAME_CONFIG.height);
      } else {
        layoutOverlays();
        switchButtons.hidden = game.interaction.candidates.length < 2;
        // Кнопка Q видна, только когда в руках предмет (решение пользователя).
        // За кассой та же кнопка — выйти из-за кассы (пользователь 2026-12-07).
        dropButton.hidden = !game.carrying && !game.cashier;
        // Кнопка «забрать» видна, только когда с выбранной полки можно забрать товар (или сбор идёт).
        takeButton.hidden = !(game.interaction.hintTarget?.actions?.take || game.transfer);
        computerScreen.update(game);
        buildBar.update(game, input.getLabels());
        newGameButton.hidden = !game.defeat || mainMenu.isOpen;
        const sceneOptions = {
          interactLabel: input.getInteractLabel(),
          dropLabel: input.getDropLabel(),
          takeLabel: input.getTakeLabel(),
          flashes: settings.graphics.flashes,
          // Тени под персонажами и декор (этап 15в): только отображение, симуляцию не меняют (docs/10 §3).
          shadows: settings.graphics.shadows,
          decor: settings.graphics.decor,
          // Снегопад над улицей (НГ-3а) — только с включёнными «Эффектами»; время — для движения снежинок.
          snow: settings.graphics.effects,
          time: performance.now() / 1000,
          // Сенсорное управление: репутация и уровень — в верхнем ряду HUD (этап 15г).
          touch: isTouchUi(),
          // ?debug=coords — подпись сцены и клетки игрока (этап 15г; раньше была видна всегда).
          debugCoords: debug.has('coords'),
          // Облачко чата над отправителем на 3 с (этап 14в).
          bubbleFor: net.active ? (id) => net.bubbleFor(id) : null,
        };
        lastCam = perfProbe
          ? perfProbe.time('draw', () => renderScene(view.ctx, game, alpha, assets, sceneOptions))
          : renderScene(view.ctx, game, alpha, assets, sceneOptions);
        drawOverlay(assets);
        playSoundCues();
        if (showInputDebug) {
          const last = game.lastInteractionEvent;
          const lines = [`INPUT: ${input.lastDevice}`, `INTERACT: ${input.getInteractLabel()}`];
          if (last) lines.push(`EVENT: ${last.type} ${last.targetId}`);
          drawUiTextBlock(view.ctx, assets.atlas, lines, 4, 60);
        }
      }
      // Весь кадр: отрисовка мира, интерфейс поверх, кнопки, звуки (без шагов симуляции).
      if (perfProbe) perfProbe.record('frame', performance.now() - frameStart, frameStart);
    },
    stepHz: GAME_CONFIG.simulationHz,
    maxCatchUpSteps: GAME_CONFIG.maxCatchUpSteps,
    fpsLimit: settings.graphics.fpsLimit,
    schedule: (cb) => requestAnimationFrame(cb),
    cancel: (handle) => cancelAnimationFrame(handle),
  });
  // Главное меню при запуске (этап 13): «Продолжить» / «Новый магазин» / «Удалить магазин».
  if (!devSession) mainMenu.show();
  loading.finish();
  loop.start();
  // Закрытие или перезагрузка вкладки — сохранить (S13-2).
  window.addEventListener('pagehide', () => {
    if (!mainMenu.isOpen) saveNow();
  });
  // Одиночная игра: при смене вкладки симуляция останавливается; после возвращения — меню паузы,
  // мир стоит до «Продолжить» (docs/10 §5; решение пользователя 2026-12-07, S12а-8).
  document.addEventListener('visibilitychange', () => {
    if (fatalStopped) return;
    audio.setHidden(document.hidden);
    if (document.hidden) {
      if (!mainMenu.isOpen) saveNow();
      loop.stop();
      return;
    }
    fpsMonitor.reset();
    // Мультиплеер: мир на сервере не стоит — меню паузы при возврате не нужно (docs/10 §5 — одиночная игра).
    if (net.active) {
      loop.start();
      return;
    }
    // Меню паузы — только из обычной игры: поверх компьютера, строительства, итогов дня, поражения
    // и уже открытого меню оно не появляется (пользователь 2026-12-07).
    if (!spriteSheetGroup && !anyMenuOpen()) openPause({ frozen: true });
    loop.start();
  });
}

start().catch((error) => {
  reportError('start', error);
  loading.fail();
});
registerServiceWorker({
  onUpdateReady: () => {
    updateReady = true;
    if (mainMenu.isOpen) mainMenu.render();
  },
});

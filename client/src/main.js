import { GAME_CONFIG, DEFAULT_FPS_LIMIT } from './core/config.js';
import { GameLoop } from './core/game-loop.js';
import { installGlobalErrorHandlers, reportError } from './core/error-reporter.js';
import { registerServiceWorker } from './core/service-worker-register.js';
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
import { PIXEL_FONT, drawPixelText } from './rendering/pixel-shapes.js';
import { ComputerScreen } from './ui/computer-screen.js';
import { BuildBar } from './ui/build-bar.js';
import { EXPANSION_COST_CENTS, buyExpansion } from './game/building/expansion.js';
import { DAY_END_MINUTES, DAY_START_MINUTES } from './game/economy/day-cycle.js';

installGlobalErrorHandlers(window);

const params = new URLSearchParams(window.location.search);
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
const input = new InputManager({
  keyboard: new KeyboardInput(window),
  gamepad: new GamepadInput(() => navigator.getGamepads?.() ?? []),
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
const pointer = new PointerInput(view.canvas, GAME_CONFIG);
/** Камера последнего кадра: по ней мышь и касание находят полку на экране. */
let lastCam = null;
const game = new Game();

// Dev-параметры для проверки:
//   ?start=street|shop|warehouse — игрок на тротуаре, в зале или на складе;
//   ?sprites=goods|equipment|characters — контрольный лист текстур вместо игры.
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
// ?debug=expose — игра доступна из консоли как window.game (проверки в браузере).
if (debug.has('expose')) window.game = game;
const computerScreen = new ComputerScreen(document.getElementById('computer-screen'), view.canvas);
const buildBar = new BuildBar(document.getElementById('build-bar'), view.canvas);
const newGameButton = document.getElementById('new-game-button');
// Новая игра после поражения: загрузка сохранений — этап 13.
newGameButton.addEventListener('click', () => window.location.reload());
const switchButtons = document.getElementById('switch-buttons');
const startPoint = START_POINTS[params.get('start')];
if (startPoint) game.player.placeAtTile(...startPoint);
const spriteSheetGroup = params.get('sprites');

// ?debug=input показывает последнее устройство и подпись кнопки взаимодействия (временно, до HUD этапа 12).
const showInputDebug = debug.has('input');

async function start() {
  // Шрифт и текстуры нужно дождаться до первой отрисовки.
  const [assets] = await Promise.all([
    loadAssets(),
    document.fonts.load(PIXEL_FONT, 'ТОРГОВЫЙ ЗАЛ').catch((error) => reportError('font', error)),
  ]);

  const loop = new GameLoop({
    update: (dt) => {
      input.poll();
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
      game.update(dt, {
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
      });
    },
    render: (alpha) => {
      input.poll(); // кадры чаще шагов симуляции: короткие нажатия не теряются
      if (spriteSheetGroup) {
        renderSpriteSheet(view.ctx, assets, spriteSheetGroup, GAME_CONFIG.width, GAME_CONFIG.height);
      } else {
        switchButtons.hidden = game.interaction.candidates.length < 2;
        // Кнопка Q видна, только когда в руках предмет (решение пользователя).
        // За кассой та же кнопка — выйти из-за кассы (пользователь 2026-12-07).
        dropButton.hidden = !game.carrying && !game.cashier;
        // Кнопка «забрать» видна, только когда с выбранной полки можно забрать товар (или сбор идёт).
        takeButton.hidden = !(game.interaction.hintTarget?.actions?.take || game.transfer);
        computerScreen.update(game);
        buildBar.update(game, input.getLabels());
        newGameButton.hidden = !game.defeat;
        lastCam = renderScene(view.ctx, game, alpha, assets, { interactLabel: input.getInteractLabel(), dropLabel: input.getDropLabel(), takeLabel: input.getTakeLabel() });
        if (showInputDebug) {
          drawPixelText(view.ctx, `INPUT: ${input.lastDevice}`, 4, 60);
          drawPixelText(view.ctx, `INTERACT: ${input.getInteractLabel()}`, 4, 72);
          const last = game.lastInteractionEvent;
          if (last) drawPixelText(view.ctx, `EVENT: ${last.type} ${last.targetId}`, 4, 84);
        }
      }
    },
    stepHz: GAME_CONFIG.simulationHz,
    maxCatchUpSteps: GAME_CONFIG.maxCatchUpSteps,
    fpsLimit: DEFAULT_FPS_LIMIT,
    schedule: (cb) => requestAnimationFrame(cb),
    cancel: (handle) => cancelAnimationFrame(handle),
  });
  loop.start();
  // Одиночная игра: при смене вкладки симуляция останавливается (docs/09).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) loop.stop();
    else loop.start();
  });
}

start().catch((error) => reportError('start', error));
registerServiceWorker();

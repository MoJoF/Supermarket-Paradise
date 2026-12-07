import { GAME_CONFIG, DEFAULT_FPS_LIMIT } from './core/config.js';
import { GameLoop } from './core/game-loop.js';
import { installGlobalErrorHandlers, reportError } from './core/error-reporter.js';
import { registerServiceWorker } from './core/service-worker-register.js';
import { Game } from './game/game.js';
import { GamepadInput } from './input/gamepad.js';
import { InputManager } from './input/input-manager.js';
import { KeyboardInput } from './input/keyboard.js';
import { WheelSwitchInput } from './input/wheel.js';
import { PRODUCTS } from './game/data/products.js';
import { createDemoTargets } from './game/interaction/demo-targets.js';
import { TouchControls, TouchInteractButton, TouchJoystick, TouchSwitchButtons } from './input/touch-joystick.js';
import { loadAssets } from './rendering/assets.js';
import { CanvasView } from './rendering/canvas-view.js';
import { renderScene } from './rendering/scene-renderer.js';
import { renderSpriteSheet } from './rendering/sprite-sheet-view.js';
import { PIXEL_FONT, drawPixelText } from './rendering/pixel-shapes.js';

installGlobalErrorHandlers(window);

const params = new URLSearchParams(window.location.search);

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
  ),
  wheel: new WheelSwitchInput(window),
});
const game = new Game();

// Dev-параметры для проверки:
//   ?start=street|shop|warehouse — игрок на тротуаре, в зале или на складе;
//   ?sprites=goods|equipment|characters — контрольный лист текстур вместо игры.
const START_POINTS = {
  street: ['hall', 20, 13],
  shop: ['hall', 8, 8],
  shelves: ['hall', 8, 4],
  checkout: ['hall', 14, 11],
  warehouse: ['warehouse', 5, 8],
};
// ?debug=targets включает демонстрационные цели взаимодействия (не игровые механики).
if (params.get('debug') === 'targets') game.targets = createDemoTargets(game.scenes);
// ?debug=stock раскладывает товары по торговым стеллажам зала: все три состояния (0, 8, 16 из 16).
if (params.get('debug') === 'stock') {
  const counts = [16, 8, 16, 4, 16, 0];
  const shelves = game.scenes.get('hall').objects.filter((o) => o.slots);
  let p = 0;
  for (const shelf of shelves) {
    shelf.slots.forEach((slot, i) => {
      Object.assign(slot, { productId: PRODUCTS[p % PRODUCTS.length].id, count: counts[i] });
      p += 1;
    });
  }
}
const switchButtons = document.getElementById('switch-buttons');
const startPoint = START_POINTS[params.get('start')];
if (startPoint) game.player.placeAtTile(...startPoint);
const spriteSheetGroup = params.get('sprites');

// ?debug=input показывает последнее устройство и подпись кнопки взаимодействия (временно, до HUD этапа 12).
const showInputDebug = params.get('debug') === 'input';

async function start() {
  // Шрифт и текстуры нужно дождаться до первой отрисовки.
  const [assets] = await Promise.all([
    loadAssets(),
    document.fonts.load(PIXEL_FONT, 'ТОРГОВЫЙ ЗАЛ').catch((error) => reportError('font', error)),
  ]);

  const loop = new GameLoop({
    update: (dt) => {
      input.poll();
      // Нажатия и переключения «защёлкнуты» менеджером и снимаются здесь, один раз на шаг.
      game.update(dt, {
        move: input.getMoveVector(),
        interactPressed: input.consumeInteract(),
        interactHeld: input.isInteractHeld(),
        switchDir: input.consumeSwitch(),
      });
    },
    render: (alpha) => {
      input.poll(); // кадры чаще шагов симуляции: короткие нажатия не теряются
      if (spriteSheetGroup) {
        renderSpriteSheet(view.ctx, assets, spriteSheetGroup, GAME_CONFIG.width, GAME_CONFIG.height);
      } else {
        switchButtons.hidden = game.interaction.candidates.length < 2;
        renderScene(view.ctx, game, alpha, assets, { interactLabel: input.getInteractLabel() });
        if (showInputDebug) {
          drawPixelText(view.ctx, `INPUT: ${input.lastDevice}`, 4, 24);
          drawPixelText(view.ctx, `INTERACT: ${input.getInteractLabel()}`, 4, 36);
          const last = game.lastInteractionEvent;
          if (last) drawPixelText(view.ctx, `EVENT: ${last.type} ${last.targetId}`, 4, 48);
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
}

start().catch((error) => reportError('start', error));
registerServiceWorker();

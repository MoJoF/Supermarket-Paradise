import { GAME_CONFIG, DEFAULT_FPS_LIMIT } from './core/config.js';
import { GameLoop } from './core/game-loop.js';
import { installGlobalErrorHandlers, reportError } from './core/error-reporter.js';
import { registerServiceWorker } from './core/service-worker-register.js';
import { Game } from './game/game.js';
import { KeyboardInput } from './input/keyboard.js';
import { TouchJoystick } from './input/touch-joystick.js';
import { loadAssets } from './rendering/assets.js';
import { CanvasView } from './rendering/canvas-view.js';
import { renderScene } from './rendering/scene-renderer.js';
import { renderSpriteSheet } from './rendering/sprite-sheet-view.js';
import { PIXEL_FONT } from './rendering/pixel-shapes.js';

installGlobalErrorHandlers(window);

const params = new URLSearchParams(window.location.search);

// ?touch=1 показывает сенсорное управление на компьютере (для проверки).
if (params.has('touch')) document.documentElement.classList.add('force-touch');

const view = new CanvasView(document.getElementById('game-canvas'), GAME_CONFIG);
const keyboard = new KeyboardInput(window);
const joystick = new TouchJoystick(
  document.getElementById('joystick-base'),
  document.getElementById('joystick-knob'),
);
const game = new Game();

// Dev-параметры для проверки:
//   ?start=street|shop|warehouse — игрок на тротуаре, в зале или на складе;
//   ?sprites=goods|equipment|characters — контрольный лист текстур вместо игры.
const START_POINTS = { street: ['hall', 10, 11], shop: ['hall', 8, 6], warehouse: ['warehouse', 5, 5] };
const startPoint = START_POINTS[params.get('start')];
if (startPoint) game.player.placeAtTile(...startPoint);
const spriteSheetGroup = params.get('sprites');

/** Клавиатура и джойстик могут работать одновременно; приоритет у того, кто даёт движение. */
function readMove() {
  const touch = joystick.getMoveVector();
  return touch.x !== 0 || touch.y !== 0 ? touch : keyboard.getMoveVector();
}

async function start() {
  // Шрифт и текстуры нужно дождаться до первой отрисовки.
  const [assets] = await Promise.all([
    loadAssets(),
    document.fonts.load(PIXEL_FONT, 'ТОРГОВЫЙ ЗАЛ').catch((error) => reportError('font', error)),
  ]);

  const loop = new GameLoop({
    update: (dt) => game.update(dt, readMove()),
    render: (alpha) => {
      if (spriteSheetGroup) {
        renderSpriteSheet(view.ctx, assets, spriteSheetGroup, GAME_CONFIG.width, GAME_CONFIG.height);
      } else {
        renderScene(view.ctx, game, alpha, assets);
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

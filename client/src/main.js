import { GAME_CONFIG, DEFAULT_FPS_LIMIT } from './core/config.js';
import { GameLoop } from './core/game-loop.js';
import { installGlobalErrorHandlers, reportError } from './core/error-reporter.js';
import { registerServiceWorker } from './core/service-worker-register.js';
import { Game } from './game/game.js';
import { KeyboardInput } from './input/keyboard.js';
import { TouchJoystick } from './input/touch-joystick.js';
import { CanvasView } from './rendering/canvas-view.js';
import { renderScene } from './rendering/scene-renderer.js';
import { PIXEL_FONT } from './rendering/pixel-shapes.js';

installGlobalErrorHandlers(window);

// ?touch=1 показывает сенсорное управление на компьютере (для проверки).
if (new URLSearchParams(window.location.search).has('touch')) {
  document.documentElement.classList.add('force-touch');
}

const view = new CanvasView(document.getElementById('game-canvas'), GAME_CONFIG);
const keyboard = new KeyboardInput(window);
const joystick = new TouchJoystick(
  document.getElementById('joystick-base'),
  document.getElementById('joystick-knob'),
);
const game = new Game();

// Dev-параметр для проверки: ?start=hall ставит игрока на тротуар у входа в магазин.
if (new URLSearchParams(window.location.search).get('start') === 'hall') {
  game.player.placeAtTile('hall', 10, 11);
}

/** Клавиатура и джойстик могут работать одновременно; приоритет у того, кто даёт движение. */
function readMove() {
  const touch = joystick.getMoveVector();
  return touch.x !== 0 || touch.y !== 0 ? touch : keyboard.getMoveVector();
}

const loop = new GameLoop({
  update: (dt) => game.update(dt, readMove()),
  render: (alpha) => renderScene(view.ctx, game, alpha),
  stepHz: GAME_CONFIG.simulationHz,
  maxCatchUpSteps: GAME_CONFIG.maxCatchUpSteps,
  fpsLimit: DEFAULT_FPS_LIMIT,
  schedule: (cb) => requestAnimationFrame(cb),
  cancel: (handle) => cancelAnimationFrame(handle),
});

// Шрифт нужно дождаться до первой отрисовки, иначе первые кадры будут чужим шрифтом.
document.fonts
  .load(PIXEL_FONT, 'ТОРГОВЫЙ ЗАЛ')
  .catch((error) => reportError('font', error))
  .finally(() => loop.start());

registerServiceWorker();

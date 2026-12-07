import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONFIG, PLAYER_CONFIG } from '../../client/src/core/config.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';
import { KeyboardInput } from '../../client/src/input/keyboard.js';

const DT = 1 / GAME_CONFIG.simulationHz;

function walk(game, move, steps) {
  for (let i = 0; i < steps; i += 1) game.update(DT, moveIntent(move));
}

function walkUntilScene(game, move, sceneId, maxSteps = 200) {
  for (let i = 0; i < maxSteps; i += 1) {
    game.update(DT, moveIntent(move));
    if (game.player.sceneId === sceneId) return true;
  }
  return false;
}

test('новая игра начинается в кабинете', () => {
  assert.equal(new Game().player.sceneId, SCENE_ID.OFFICE);
});

test('стены не пускают игрока за пределы сцены', () => {
  const game = new Game();
  walk(game, { x: 0, y: -1 }, 200);
  const top = game.player.y - PLAYER_CONFIG.footprintHeight;
  // Верхняя стена «вид спереди» — 3 клетки.
  assert.ok(top >= 3 * GAME_CONFIG.tileSize - 1e-6, `top=${top}`);
  assert.equal(game.player.sceneId, SCENE_ID.OFFICE);
});

test('диагональ не быстрее прямого движения', () => {
  const a = new Game();
  const b = new Game();
  walk(a, { x: 1, y: 0 }, 5);
  walk(b, { x: 1, y: 1 }, 5);
  const da = Math.hypot(a.player.x - 4.5 * 32, a.player.y - (6.5 * 32 + 8));
  const db = Math.hypot(b.player.x - 4.5 * 32, b.player.y - (6.5 * 32 + 8));
  assert.ok(Math.abs(da - db) < 1e-6, `${da} vs ${db}`);
  assert.ok(Math.abs(da - PLAYER_CONFIG.speed * DT * 5) < 1e-6);
});

test('игрок проходит кабинет → склад → кабинет → зал → кабинет', () => {
  const game = new Game();
  assert.ok(walkUntilScene(game, { x: -1, y: 0 }, SCENE_ID.WAREHOUSE), 'в склад');
  assert.ok(walkUntilScene(game, { x: 1, y: 0 }, SCENE_ID.OFFICE), 'из склада в кабинет');
  assert.ok(walkUntilScene(game, { x: 1, y: 0 }, SCENE_ID.HALL), 'из кабинета в зал');
  assert.ok(walkUntilScene(game, { x: -1, y: 0 }, SCENE_ID.OFFICE), 'из зала в кабинет (левая дверь)');
});

test('после перехода игрок не прыгает обратно сам', () => {
  const game = new Game();
  walkUntilScene(game, { x: -1, y: 0 }, SCENE_ID.WAREHOUSE);
  walk(game, { x: 0, y: 0 }, 50);
  assert.equal(game.player.sceneId, SCENE_ID.WAREHOUSE);
});

test('после перехода интерполяция сброшена (нет «размазывания»)', () => {
  const game = new Game();
  walkUntilScene(game, { x: -1, y: 0 }, SCENE_ID.WAREHOUSE);
  assert.equal(game.player.prevX, game.player.x);
  assert.equal(game.player.prevY, game.player.y);
});

/** Из кабинета в зал, затем к выходу справа (ряды 9–10) и наружу. */
function walkOutside(game) {
  walkUntilScene(game, { x: 1, y: 0 }, SCENE_ID.HALL);
  const exitY = 9 * 32 + 24; // центр ряда 9 по линии ног (ряд 10 у выхода занят мусоркой и кассой)
  let guard = 0;
  while (Math.abs(game.player.y - exitY) > 2 && guard++ < 300) {
    game.update(DT, moveIntent({ x: 0, y: game.player.y < exitY ? 1 : -1 }));
  }
  walk(game, { x: 1, y: 0 }, 140);
}

test('из зала можно выйти на улицу через выход справа', () => {
  const game = new Game();
  walkOutside(game);
  assert.ok(game.player.x > 20 * 32, `x=${game.player.x}`);
  assert.equal(game.player.sceneId, SCENE_ID.HALL);
});

test('игрок может выйти на улицу, дойти до дороги и вернуться в магазин', () => {
  const game = new Game();
  walkOutside(game);
  walk(game, { x: 0, y: 1 }, 120); // вниз по тротуару до дороги (ряд 15 начинается на y = 480)
  assert.ok(game.player.y > 15 * 32, `y=${game.player.y}`);
  walk(game, { x: 0, y: -1 }, 200); // обратно вверх вдоль правого тротуара
  const exitY = 9 * 32 + 24;
  let guard = 0;
  while (Math.abs(game.player.y - exitY) > 2 && guard++ < 300) {
    game.update(DT, moveIntent({ x: 0, y: game.player.y < exitY ? 1 : -1 }));
  }
  walk(game, { x: -1, y: 0 }, 60);
  assert.ok(game.player.x < 19 * 32, `x=${game.player.x}`);
  assert.equal(game.player.sceneId, SCENE_ID.HALL);
});

test('нижняя стена зала сплошная: изнутри на улицу вниз не выйти', () => {
  const game = new Game();
  walkUntilScene(game, { x: 1, y: 0 }, SCENE_ID.HALL);
  walk(game, { x: 0, y: 1 }, 160);
  assert.ok(game.player.y <= 12 * 32 + 1e-6, `y=${game.player.y}`);
});

test('клавиатура: WASD, стрелки и русская раскладка (по физической клавише)', () => {
  const target = new EventTarget();
  const kb = new KeyboardInput(target);
  const press = (type, code) => {
    const e = new Event(type);
    e.code = code;
    target.dispatchEvent(e);
  };

  press('keydown', 'KeyW');
  assert.deepEqual(kb.getMoveVector(), { x: 0, y: -1 });
  press('keydown', 'ArrowRight');
  assert.deepEqual(kb.getMoveVector(), { x: 1, y: -1 });
  press('keyup', 'KeyW');
  press('keyup', 'ArrowRight');
  assert.deepEqual(kb.getMoveVector(), { x: 0, y: 0 });

  press('keydown', 'KeyA');
  press('keydown', 'ArrowLeft'); // две клавиши одного направления не усиливают его
  assert.deepEqual(kb.getMoveVector(), { x: -1, y: 0 });
});

test('клавиатура: противоположные клавиши гасят друг друга, потеря фокуса отпускает всё', () => {
  const target = new EventTarget();
  const kb = new KeyboardInput(target);
  const key = (type, code) => {
    const e = new Event(type);
    e.code = code;
    target.dispatchEvent(e);
  };
  key('keydown', 'KeyA');
  key('keydown', 'KeyD');
  assert.equal(kb.getMoveVector().x, 0);
  key('keyup', 'KeyD');
  assert.equal(kb.getMoveVector().x, -1);
  target.dispatchEvent(new Event('blur'));
  assert.deepEqual(kb.getMoveVector(), { x: 0, y: 0 });
});

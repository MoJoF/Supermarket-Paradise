import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WALK_STEP_LENGTH, GAME_CONFIG } from '../../client/src/core/config.js';
import { IDLE_FRAME, WALK_CYCLE, facingFromVector, walkFrame } from '../../client/src/game/player/walk-animation.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { SCENE_ID } from '../../client/src/game/world/scenes.js';

const DT = 1 / GAME_CONFIG.simulationHz;

test('стоящий персонаж показывает кадр стойки', () => {
  assert.equal(walkFrame(0, false), IDLE_FRAME);
  assert.equal(walkFrame(9999, false), IDLE_FRAME);
});

test('цикл ходьбы: стойка, шаг, стойка, шаг', () => {
  assert.deepEqual(WALK_CYCLE, [1, 0, 1, 2]);
  const frames = [0, 1, 2, 3, 4].map((i) => walkFrame(i * WALK_STEP_LENGTH + 1, true));
  assert.deepEqual(frames, [1, 0, 1, 2, 1]);
});

test('направление: побеждает большая ось, при равенстве горизонталь', () => {
  assert.equal(facingFromVector({ x: 1, y: 0 }, 'down'), 'right');
  assert.equal(facingFromVector({ x: -1, y: 0 }, 'down'), 'left');
  assert.equal(facingFromVector({ x: 0, y: 1 }, 'left'), 'down');
  assert.equal(facingFromVector({ x: 0, y: -1 }, 'left'), 'up');
  assert.equal(facingFromVector({ x: 0.3, y: -0.9 }, 'left'), 'up');
  assert.equal(facingFromVector({ x: 1, y: 1 }, 'up'), 'right');
});

test('без движения направление не меняется', () => {
  assert.equal(facingFromVector({ x: 0, y: 0 }, 'up'), 'up');
});

test('игрок поворачивается и копит путь при ходьбе', () => {
  const game = new Game();
  assert.equal(game.player.direction, 'down');
  game.update(DT, moveIntent({ x: -1, y: 0 }));
  assert.equal(game.player.direction, 'left');
  assert.equal(game.player.isMoving, true);
  assert.ok(game.player.walkDistance > 0);
});

test('упор в стену: игрок смотрит в её сторону, но не «шагает на месте»', () => {
  const game = new Game();
  for (let i = 0; i < 200; i += 1) game.update(DT, moveIntent({ x: 0, y: -1 })); // вверх до стены кабинета
  const before = game.player.walkDistance;
  game.update(DT, moveIntent({ x: 0, y: -1 }));
  assert.equal(game.player.direction, 'up');
  assert.equal(game.player.isMoving, false);
  assert.equal(game.player.walkDistance, before);
});

test('отпустили кнопки: isMoving сбрасывается, направление остаётся', () => {
  const game = new Game();
  game.update(DT, moveIntent({ x: 1, y: 0 }));
  game.update(DT, moveIntent({ x: 0, y: 0 }));
  assert.equal(game.player.isMoving, false);
  assert.equal(game.player.direction, 'right');
});

test('переход между сценами не ломает направление и путь', () => {
  const game = new Game();
  for (let i = 0; i < 200 && game.player.sceneId === SCENE_ID.OFFICE; i += 1) game.update(DT, moveIntent({ x: -1, y: 0 }));
  assert.equal(game.player.sceneId, SCENE_ID.WAREHOUSE);
  assert.equal(game.player.direction, 'left');
});

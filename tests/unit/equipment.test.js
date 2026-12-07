import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONFIG, PLAYER_CONFIG } from '../../client/src/core/config.js';
import { Game, moveIntent } from '../../client/src/game/game.js';
import { EQUIPMENT_TYPES, objectTiles } from '../../client/src/game/world/equipment-catalog.js';
import { createScenes, SCENE_ID } from '../../client/src/game/world/scenes.js';
import { TILE } from '../../client/src/game/world/tile-map.js';
import { ATLAS_SPRITES, SPRITE_SCALE } from '../../client/src/rendering/sprite-catalog.js';

const DT = 1 / GAME_CONFIG.simulationHz;
const scenes = createScenes();

test('у каждого типа оборудования есть спрайт в каталоге', () => {
  for (const [name, type] of Object.entries(EQUIPMENT_TYPES)) {
    assert.ok(ATLAS_SPRITES[type.sprite], name);
  }
});

test('ширина области оборудования не меньше ширины спрайта (спрайт не торчит в стороны)', () => {
  for (const [name, type] of Object.entries(EQUIPMENT_TYPES)) {
    const spriteWidth = ATLAS_SPRITES[type.sprite][2] * SPRITE_SCALE;
    assert.ok(type.cols * GAME_CONFIG.tileSize >= spriteWidth, name);
  }
});

test('стартовый набор: 2 торговых стеллажа и касса в зале, компьютер в кабинете, стеллажи на складе', () => {
  const count = (scene, type) => scenes.get(scene).objects.filter((p) => p.type === type).length;
  assert.equal(count(SCENE_ID.HALL, 'shelf-small') + count(SCENE_ID.HALL, 'wall-shelf'), 2);
  assert.equal(count(SCENE_ID.HALL, 'checkout'), 1);
  assert.equal(count(SCENE_ID.OFFICE, 'computer-desk'), 1);
  assert.ok(count(SCENE_ID.WAREHOUSE, 'warehouse-rack') >= 1);
});

test('оборудование стоит на полу: не в стенах, дверях и вне карты, и не пересекается друг с другом', () => {
  for (const scene of scenes.values()) {
    const used = new Set();
    for (const prop of scene.objects) {
      for (const { col, row } of objectTiles(prop)) {
        assert.ok(scene.map.inBounds(col, row), `${scene.id} ${prop.type} вне карты`);
        const type = EQUIPMENT_TYPES[prop.type];
        const wanted = type.mount === 'wall' ? TILE.WALL_FACE : type.surface === 'sidewalk' ? TILE.SIDEWALK : TILE.FLOOR;
        assert.equal(scene.map.kindAt(col, row), wanted, `${scene.id} ${prop.type} на ${col},${row}`);
        assert.equal(scene.map.isBlocked(col, row), !type.passable, `${prop.type} блокировка`);
        const key = `${col},${row}`;
        assert.equal(used.has(key), false, `${scene.id}: пересечение на ${key}`);
        used.add(key);
      }
    }
  }
});

test('оборудование не перекрывает двери, их точки появления и вход в магазин', () => {
  for (const scene of scenes.values()) {
    for (const door of scene.doors) {
      const target = scenes.get(door.toScene);
      assert.equal(target.map.isBlocked(door.spawnCol, door.spawnRow), false);
      assert.equal(scene.map.isBlocked(door.col, door.row), false);
    }
  }
  const hall = scenes.get(SCENE_ID.HALL).map;
  for (const [c, r] of [[19, 9], [19, 10], [18, 9], [18, 10]]) assert.equal(hall.isBlocked(c, r), false);
});

test('неизвестный тип оборудования отвергается', () => {
  assert.throws(() => objectTiles({ type: 'spaceship', col: 0, row: 0 }));
});

test('игрок не проходит сквозь стеллаж, а упирается в нижнюю грань его области', () => {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 4, 7); // под стеллажом shelf-small (колонки 3–5, ряд 3)
  for (let i = 0; i < 100; i += 1) game.update(DT, moveIntent({ x: 0, y: -1 }));
  const feetTop = game.player.y - PLAYER_CONFIG.footprintHeight;
  assert.ok(Math.abs(feetTop - 4 * GAME_CONFIG.tileSize) < 1e-6, `top=${feetTop}`);
});

test('игрок не проходит сквозь кассу', () => {
  const game = new Game();
  game.player.placeAtTile(SCENE_ID.HALL, 14, 3); // над кассой (колонки 13–16, ряд 4)
  for (let i = 0; i < 200; i += 1) game.update(DT, moveIntent({ x: 0, y: 1 }));
  const feetBottom = game.player.y;
  assert.ok(feetBottom <= 4 * GAME_CONFIG.tileSize + 1e-6, `y=${feetBottom}`);
});

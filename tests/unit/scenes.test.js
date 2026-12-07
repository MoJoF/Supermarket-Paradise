import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TileMap, TILE } from '../../client/src/game/world/tile-map.js';
import { createScenes, SCENE_ID } from '../../client/src/game/world/scenes.js';

const scenes = createScenes();

test('TileMap отвергает строки разной длины и неизвестные символы', () => {
  assert.throws(() => TileMap.fromRows(['##', '#']));
  assert.throws(() => TileMap.fromRows(['#?']));
});

test('вне карты — стена', () => {
  const map = scenes.get(SCENE_ID.OFFICE).map;
  assert.equal(map.isSolid(-1, 0), true);
  assert.equal(map.isSolid(0, 999), true);
});

test('существуют ровно три сцены', () => {
  assert.deepEqual([...scenes.keys()].sort(), ['hall', 'office', 'warehouse']);
});

test('дверь из зала в кабинет — на левой стороне зала', () => {
  const hall = scenes.get(SCENE_ID.HALL);
  const door = hall.doors.find((d) => d.toScene === SCENE_ID.OFFICE);
  assert.ok(door);
  assert.equal(door.col, 0);
});

test('дверь на склад находится в кабинете на левой стороне', () => {
  const office = scenes.get(SCENE_ID.OFFICE);
  const door = office.doors.find((d) => d.toScene === SCENE_ID.WAREHOUSE);
  assert.ok(door);
  assert.equal(door.col, 0);
  assert.equal(scenes.get(SCENE_ID.HALL).doors.some((d) => d.toScene === SCENE_ID.WAREHOUSE), false);
});

test('каждая клетка DOOR описана в doors и наоборот', () => {
  for (const scene of scenes.values()) {
    const doorTiles = [];
    for (let r = 0; r < scene.map.rows; r += 1) {
      for (let c = 0; c < scene.map.cols; c += 1) {
        if (scene.map.kindAt(c, r) === TILE.DOOR) doorTiles.push(`${c},${r}`);
      }
    }
    const described = scene.doors.map((d) => `${d.col},${d.row}`);
    assert.deepEqual(doorTiles.sort(), described.sort(), scene.id);
  }
});

test('точки появления существуют, проходимы и не являются дверями', () => {
  for (const scene of scenes.values()) {
    for (const door of scene.doors) {
      const target = scenes.get(door.toScene);
      assert.ok(target, `${scene.id} -> ${door.toScene}`);
      const kind = target.map.kindAt(door.spawnCol, door.spawnRow);
      assert.ok(kind === TILE.FLOOR, `${scene.id} spawn kind ${kind}`);
    }
  }
});

test('у каждой двери есть обратная дверь', () => {
  for (const scene of scenes.values()) {
    for (const door of scene.doors) {
      const back = scenes.get(door.toScene).doors.some((d) => d.toScene === scene.id);
      assert.ok(back, `${scene.id} -> ${door.toScene} без возврата`);
    }
  }
});

test('все проходимые клетки каждой сцены связаны между собой', () => {
  for (const scene of scenes.values()) {
    const { map } = scene;
    const open = [];
    for (let r = 0; r < map.rows; r += 1) {
      for (let c = 0; c < map.cols; c += 1) if (!map.isSolid(c, r)) open.push([c, r]);
    }
    const seen = new Set([open[0].join()]);
    const queue = [open[0]];
    while (queue.length) {
      const [c, r] = queue.pop();
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const key = `${c + dc},${r + dr}`;
        if (!seen.has(key) && !map.isSolid(c + dc, r + dr)) {
          seen.add(key);
          queue.push([c + dc, r + dr]);
        }
      }
    }
    assert.equal(seen.size, open.length, `${scene.id}: недостижимые клетки`);
  }
});

test('улица — часть сцены зала: тротуар, асфальтовая дорога с разметкой', () => {
  const { map } = scenes.get(SCENE_ID.HALL);
  assert.equal(map.kindAt(0, 11), TILE.SIDEWALK);
  assert.equal(map.kindAt(5, 13), TILE.ASPHALT);
  assert.equal(map.kindAt(5, 14), TILE.ROAD_MARK);
  assert.equal(map.kindAt(19, 16), TILE.ASPHALT);
});

test('вход в магазин — проём в нижней стене между залом и тротуаром', () => {
  const { map } = scenes.get(SCENE_ID.HALL);
  assert.equal(map.kindAt(9, 10), TILE.FLOOR);
  assert.equal(map.kindAt(10, 10), TILE.FLOOR);
  assert.equal(map.kindAt(8, 10), TILE.WALL);
  assert.equal(map.kindAt(11, 10), TILE.WALL);
  assert.equal(map.kindAt(9, 9), TILE.FLOOR);
  assert.equal(map.kindAt(9, 11), TILE.SIDEWALK);
});

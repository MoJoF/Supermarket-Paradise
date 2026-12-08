// Этап 15в: пресеты графики, автоподбор, миграция старых записей, декор.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GRAPHICS_PRESETS, PRESET_VALUES, applyPreset, detectPreset, matchPreset } from '../../client/src/settings/graphics-presets.js';
import { STORAGE_KEYS, SETTINGS_VERSION, defaultGraphics, loadSettings, resetGraphics, defaultSettings } from '../../client/src/settings/settings-store.js';
import { DECOR, decorVisible, sceneDecor } from '../../client/src/rendering/decor.js';
import { EXTRA_SPRITES } from '../../client/src/rendering/sprite-catalog.js';
import { createScenes } from '../../client/src/game/world/scenes.js';
import { placeInitialObject, ObjectIdGenerator } from '../../client/src/game/world/world-objects.js';
import { TILE } from '../../client/src/game/world/tile-map.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (key) => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), data };
}

test('пресеты: значения и определение пресета по настройкам; ручное изменение — «Своя»', () => {
  for (const preset of GRAPHICS_PRESETS) assert.equal(matchPreset(defaultGraphics(preset)), preset);
  assert.deepEqual(PRESET_VALUES.low, { shadows: false, decor: false, effects: false, fpsLimit: 30 });
  assert.deepEqual(PRESET_VALUES.medium, { shadows: true, decor: false, effects: true, fpsLimit: 60 });
  assert.deepEqual(PRESET_VALUES.high, { shadows: true, decor: true, effects: true, fpsLimit: 60 });
  const g = defaultGraphics('high');
  g.shadows = false;
  assert.equal(matchPreset(g), 'custom');
  // Параметры вне пресета («Показывать FPS», вспышки, тряска) пресет не меняют.
  const h = defaultGraphics('high');
  h.showFps = true;
  h.flashes = 'off';
  h.screenShake = false;
  assert.equal(matchPreset(h), 'high');
  applyPreset(g, 'medium');
  assert.equal(matchPreset(g), 'medium');
  assert.throws(() => applyPreset(g, 'ultra'));
});

test('автоподбор: сенсорный экран или слабое устройство — «Низкие», иначе «Высокие»', () => {
  assert.equal(detectPreset({ coarse: true, cores: 16, memoryGb: 16 }), 'low');
  assert.equal(detectPreset({ cores: 4, memoryGb: 16 }), 'low');
  assert.equal(detectPreset({ cores: 8, memoryGb: 4 }), 'low');
  assert.equal(detectPreset({ cores: 8, memoryGb: 8 }), 'high');
  // Браузер не сообщает ядра и память — устройство не считается слабым.
  assert.equal(detectPreset({}), 'high');
});

test('первый запуск получает пресет автоподбора; сброс графики возвращает к нему', () => {
  const { settings } = loadSettings(memoryStorage(), { preset: 'low' });
  assert.equal(matchPreset(settings.graphics), 'low');
  assert.equal(settings.graphics.fpsLimit, 30);
  settings.graphics.decor = true;
  resetGraphics(settings, 'low');
  assert.deepEqual(settings.graphics, defaultGraphics('low'));
  // По умолчанию — «Высокие» с 60 FPS.
  assert.equal(matchPreset(defaultSettings().graphics), 'high');
});

test('запись до этапа 15в: тени и декор — от автоподбора, остальное как сохранено', () => {
  const old = { version: SETTINGS_VERSION, graphics: { fpsLimit: 120, showFps: true, screenShake: false, effects: true, flashes: 'reduced' } };
  const storage = memoryStorage({ [STORAGE_KEYS.general]: JSON.stringify(old) });
  const { settings, problems } = loadSettings(storage, { preset: 'low' });
  assert.deepEqual(problems, []);
  assert.equal(settings.graphics.shadows, false);
  assert.equal(settings.graphics.decor, false);
  assert.equal(settings.graphics.fpsLimit, 120);
  assert.equal(settings.graphics.effects, true);
  assert.equal(settings.graphics.flashes, 'reduced');
  // Недопустимое значение — по умолчанию и описание проблемы.
  const bad = memoryStorage({ [STORAGE_KEYS.general]: JSON.stringify({ version: SETTINGS_VERSION, graphics: { decor: 'yes' } }) });
  const loaded = loadSettings(bad, { preset: 'high' });
  assert.equal(loaded.settings.graphics.decor, true);
  assert.deepEqual(loaded.problems, ['graphics.decor']);
});

test('декор: спрайты есть в листе, места — внутри карты, на полу — не на стенах', () => {
  const scenes = createScenes();
  for (const [sceneId, items] of Object.entries(DECOR)) {
    const scene = scenes.get(sceneId);
    assert.ok(scene, sceneId);
    for (const item of items) {
      assert.ok(EXTRA_SPRITES[item.sprite], item.sprite);
      const kind = scene.map.kindAt(item.col, item.row);
      if (item.wall) assert.equal(kind, TILE.WALL_FACE, `${sceneId} ${item.sprite}`);
      else assert.ok(!scene.map.isSolid?.(item.col, item.row) && kind !== TILE.WALL && kind !== TILE.WALL_FACE, `${sceneId} ${item.sprite}`);
      // В начальной расстановке весь декор виден.
      assert.ok(decorVisible(item, scene), `${sceneId} ${item.sprite} ${item.col},${item.row}`);
    }
  }
  assert.equal(sceneDecor(scenes.get('warehouse')).length, 0);
});

test('декор: оборудование в клетке или настенная полка на колонке плаката скрывают предмет', () => {
  const scenes = createScenes();
  const hall = scenes.get('hall');
  const poster = DECOR.hall.find((item) => item.wall);
  const before = sceneDecor(hall).length;
  placeInitialObject(hall, new ObjectIdGenerator(), 'wall-shelf', poster.col - 1, 2);
  assert.equal(decorVisible(poster, hall), false);
  assert.equal(sceneDecor(hall).length, before - 1);
});

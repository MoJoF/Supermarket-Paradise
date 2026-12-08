import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioHub } from '../../client/src/audio/audio-context.js';
import { LofiMusic } from '../../client/src/audio/lofi-music.js';
import { MAX_VOICES, REPEAT_GAP_MS, SOUND_RECIPES, SoundEffects, recipeSeconds } from '../../client/src/audio/sound-effects.js';
import { captureSoundState, soundCues } from '../../client/src/audio/sound-cues.js';
import { Game } from '../../client/src/game/game.js';

/** Упрощённый AudioContext: узлы ничего не звучат, состояние running / suspended меняется. */
function fakeContext() {
  const param = () => ({
    value: 0,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  });
  const node = (extra = {}) => ({
    gain: param(), frequency: param(), detune: param(), Q: param(),
    connect(target) { return target; },
    disconnect() {},
    start() {},
    stop() {},
    ...extra,
  });
  const ctx = {
    state: 'suspended',
    currentTime: 0,
    sampleRate: 8000,
    destination: node(),
    created: 0,
    createGain() { ctx.created += 1; return node(); },
    createOscillator() { ctx.created += 1; return node(); },
    createBufferSource() { ctx.created += 1; return node(); },
    createBiquadFilter() { return node(); },
    createBuffer(channels, length) { const data = new Float32Array(length); return { getChannelData: () => data }; },
    resume() { ctx.state = 'running'; return Promise.resolve(); },
    suspend() { ctx.state = 'suspended'; return Promise.resolve(); },
  };
  return ctx;
}

test('звуки: у каждого канал sfx или ui, части внутри разумной длины, громкость ≤ 0.5', () => {
  const names = Object.keys(SOUND_RECIPES);
  for (const name of ['scan', 'payment', 'pickup', 'putdown', 'delivery', 'alarm', 'day-end']) assert.equal(SOUND_RECIPES[name].channel, 'sfx', name);
  for (const name of ['click', 'move', 'open', 'close', 'notify', 'success', 'error', 'chat']) assert.equal(SOUND_RECIPES[name].channel, 'ui', name);
  assert.equal(names.length, 15);
  for (const name of names) {
    const recipe = SOUND_RECIPES[name];
    assert.ok(recipe.parts.length > 0, name);
    assert.ok(recipeSeconds(recipe) > 0 && recipeSeconds(recipe) <= 1, name);
    for (const part of recipe.parts) {
      assert.ok(part.level > 0 && part.level <= 0.5, name);
      assert.ok(part.attack < part.dur, name);
      if (part.wave === 'noise') assert.ok(part.filter.frequency > 0, name);
      else assert.ok(part.freq.every((f) => f >= 20 && f <= 8000), name);
    }
  }
});

test('звуки: тот же звук не чаще 80 мс, другой — сразу; не больше 8 одновременно', () => {
  let now = 1000;
  const ctx = fakeContext();
  const hub = new AudioHub({ createContext: () => ctx });
  const sfx = new SoundEffects({ hub, now: () => now });
  hub.unlock();
  assert.equal(ctx.state, 'running');
  assert.equal(sfx.play('scan'), true);
  assert.equal(sfx.play('scan'), false);
  assert.equal(sfx.play('click'), true);
  now += REPEAT_GAP_MS;
  assert.equal(sfx.play('scan'), true);
  assert.equal(sfx.played, 3);
  const names = Object.keys(SOUND_RECIPES).filter((n) => n !== 'scan' && n !== 'click');
  for (const name of names) sfx.play(name);
  assert.equal(sfx.played, MAX_VOICES, 'больше 8 не звучит');
  ctx.currentTime = 5; // все отзвучали
  now += 5000;
  assert.equal(sfx.play('alarm'), true);
  assert.equal(sfx.play('nope'), false, 'неизвестный звук');
});

test('звуки: выключенный канал или громкость 0 — тишина только этого канала; скрытая вкладка — тишина', () => {
  let now = 0;
  const ctx = fakeContext();
  const hub = new AudioHub({ createContext: () => ctx });
  const sfx = new SoundEffects({ hub, now: () => (now += 1000) });
  hub.unlock();
  sfx.setChannel('sfx', 50, false);
  assert.equal(sfx.play('payment'), false);
  assert.equal(sfx.play('click'), true);
  sfx.setChannel('ui', 0, true);
  assert.equal(sfx.play('click'), false);
  assert.equal(sfx.buses.ui.gain.value, 0);
  sfx.setChannel('sfx', 50, true);
  assert.equal(sfx.buses.sfx.gain.value, 0.25);
  assert.equal(sfx.play('payment'), true);
  hub.setHidden(true);
  assert.equal(ctx.state, 'suspended');
  assert.equal(sfx.play('scan'), false);
  hub.setHidden(false);
  assert.equal(ctx.state, 'running');
});

test('звук: общий контекст — выключенная музыка не глушит эффекты, всё выключено — контекст стоит', () => {
  const ctx = fakeContext();
  let made = 0;
  const hub = new AudioHub({ createContext: () => { made += 1; return ctx; } });
  const music = new LofiMusic({ hub });
  const sfx = new SoundEffects({ hub, now: () => 0 });
  music.setVolume(100, false);
  hub.unlock();
  hub.unlock();
  assert.equal(made, 1, 'один контекст на всех');
  assert.equal(music.ctx, ctx);
  assert.equal(sfx.ctx, ctx);
  assert.equal(ctx.state, 'running', 'эффекты включены');
  assert.equal(music.timer, null, 'музыка не играет');
  sfx.setChannel('sfx', 100, false);
  sfx.setChannel('ui', 100, false);
  assert.equal(ctx.state, 'suspended');
  music.setVolume(40, true);
  assert.equal(ctx.state, 'running');
  assert.notEqual(music.timer, null);
  music.setVolume(40, false);
  assert.equal(music.timer, null);
});

/** Звуковое состояние вручную: всё пусто, поля можно заменить. */
function state(fields = {}) {
  return {
    game: 'g', room: 'solo', sceneId: 'hall', carried: null, scans: new Map(), revenue: 0, purchases: 0,
    alarm: false, summary: false, notices: [], panel: 'closed', computer: false, ...fields,
  };
}

test('события: руки — взять, положить, больше / меньше в руках', () => {
  const box = (id, count) => ({ id, count });
  assert.deepEqual(soundCues(state(), state({ carried: box(1, 4) })), ['pickup']);
  assert.deepEqual(soundCues(state({ carried: box(1, 4) }), state()), ['putdown']);
  assert.deepEqual(soundCues(state({ carried: box(1, 4) }), state({ carried: box(1, 5) })), ['pickup']);
  assert.deepEqual(soundCues(state({ carried: box(1, 4) }), state({ carried: box(1, 3) })), ['putdown']);
  assert.deepEqual(soundCues(state({ carried: box(1, 4) }), state({ carried: box(2, 4) })), ['pickup']);
  assert.deepEqual(soundCues(state({ carried: box(1, 4) }), state({ carried: box(1, 4) })), []);
});

test('события: касса и тревога — только в торговом зале; доставка и конец дня — везде', () => {
  const before = state({ scans: new Map([[7, 1]]), revenue: 100 });
  assert.deepEqual(soundCues(before, state({ scans: new Map([[7, 2]]), revenue: 100 })), ['scan']);
  assert.deepEqual(soundCues(before, state({ scans: new Map(), revenue: 300 })), ['payment'], 'последний товар — оплата');
  assert.deepEqual(soundCues(state(), state({ alarm: true })), ['alarm']);
  assert.deepEqual(soundCues(state({ alarm: true }), state({ alarm: true })), [], 'вся тревога — один сигнал');
  const away = { sceneId: 'warehouse' };
  assert.deepEqual(soundCues(state({ ...away, ...before }), state({ ...away, scans: new Map([[7, 2]]), revenue: 300, alarm: true })), []);
  assert.deepEqual(soundCues(state({ ...away, purchases: -500 }), state({ ...away, purchases: -900 })), ['delivery']);
  assert.deepEqual(soundCues(state({ purchases: -900 }), state({ purchases: 0 })), [], 'новый день обнулил расходы');
  assert.deepEqual(soundCues(state(away), state({ ...away, summary: true })), ['day-end']);
});

test('события: уведомления — самое важное из новых; экраны — открыть / закрыть', () => {
  const info = { type: 'info' };
  const win = { type: 'success' };
  const warn = { type: 'warning' };
  assert.deepEqual(soundCues(state(), state({ notices: [info] })), ['notify']);
  assert.deepEqual(soundCues(state({ notices: [info] }), state({ notices: [info] })), [], 'то же на экране — тишина');
  assert.deepEqual(soundCues(state({ notices: [info] }), state({ notices: [info, win] })), ['success']);
  assert.deepEqual(soundCues(state(), state({ notices: [info, warn, win] })), ['error']);
  assert.deepEqual(soundCues(state(), state({ panel: 'pause' })), ['open']);
  assert.deepEqual(soundCues(state({ panel: 'pause' }), state({ panel: 'settings' })), ['open']);
  assert.deepEqual(soundCues(state({ panel: 'settings' }), state({ panel: 'closed' })), ['close']);
  assert.deepEqual(soundCues(state(), state({ computer: true })), ['open']);
  assert.deepEqual(soundCues(state({ computer: true }), state()), ['close']);
});

test('события: другая игра или комната (загрузка, вход в комнату) и первый кадр — тишина', () => {
  const busy = state({ carried: { id: 1, count: 1 }, revenue: 999, summary: true, notices: [{ type: 'info' }], panel: 'pause' });
  assert.deepEqual(soundCues(null, busy), []);
  assert.deepEqual(soundCues(state({ game: 'old' }), busy), []);
  assert.deepEqual(soundCues(state({ room: 'solo' }), { ...busy, room: 'ABC:p2' }), []);
});

test('события: снимок настоящей игры — продажа и уведомление дают звук', () => {
  const game = new Game();
  game.player.sceneId = 'hall'; // игра начинается в кабинете; оплата слышна в зале
  const a = captureSoundState(game);
  assert.equal(a.sceneId, 'hall');
  game.applyMoney('sales', 250);
  game.notifications.push('Проверка', 'info');
  game.notifications.update(0);
  const b = captureSoundState(game);
  assert.deepEqual(soundCues(a, b).sort(), ['notify', 'payment']);
  assert.deepEqual(soundCues(b, captureSoundState(game)), []);
});

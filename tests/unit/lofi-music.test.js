import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROGRESSIONS, SWING, barEvents, midiToFrequency, stepBeat, LofiMusic } from '../../client/src/audio/lofi-music.js';

test('lofi: частоты нот, свинг, такт одинаков при повторе', () => {
  assert.equal(midiToFrequency(69), 440);
  assert.ok(Math.abs(midiToFrequency(60) - 261.63) < 0.01);
  assert.equal(stepBeat(0), 0);
  assert.equal(stepBeat(1), SWING * 0.5);
  assert.equal(stepBeat(2), 0.5);
  assert.deepEqual(barEvents(5), barEvents(5));
});

test('lofi: в каждом такте аккорд и бас текущей последовательности, малый на 2 и 4, всё внутри такта', () => {
  for (let bar = 0; bar < 32; bar += 1) {
    const events = barEvents(bar);
    const { bass, chord } = PROGRESSIONS[Math.floor(bar / 4) % PROGRESSIONS.length][bar % 4];
    assert.deepEqual(events.find((e) => e.type === 'chord' && e.beat === 0).midi, chord);
    assert.equal(events.find((e) => e.type === 'bass' && e.beat === 0).midi, bass);
    assert.deepEqual(events.filter((e) => e.type === 'snare').map((e) => e.beat), [1, 3]);
    for (const e of events) assert.ok(e.beat >= 0 && e.beat < 4, `${e.type} @ ${e.beat}`);
  }
});

test('lofi: без Web Audio (тесты, старый браузер) музыка молча ничего не делает', () => {
  const music = new LofiMusic({ createContext: () => null });
  music.setVolume(50, true);
  music.unlock();
  music.setHidden(true);
  assert.equal(music.ctx, null);
  assert.equal(music.volume, 0.5);
});

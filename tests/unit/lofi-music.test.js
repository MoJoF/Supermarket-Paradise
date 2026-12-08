import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CELESTA_NOTES, MUFFLE_CUTOFF_HZ, MUFFLE_LEVEL, OPEN_CUTOFF_HZ, PROGRESSIONS, SWING, TEMPO_BPM, barEvents, midiToFrequency, stepBeat, LofiMusic } from '../../client/src/audio/lofi-music.js';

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

test('зимний lofi (НГ-1а): бубенцы на восьмых (на 2 и 4 сильнее), челеста по пентатонике плавными шагами, без хэта', () => {
  assert.equal(TEMPO_BPM, 80);
  let celestaBars = 0;
  for (let bar = 0; bar < 64; bar += 1) {
    const events = barEvents(bar);
    assert.ok(!events.some((e) => e.type === 'hat' || e.type === 'melody'));
    const bells = events.filter((e) => e.type === 'bell');
    for (let step = 0; step < 16; step += 2) assert.ok(bells.some((e) => e.beat === stepBeat(step)), `такт ${bar}, восьмая ${step}`);
    assert.ok(bells.find((e) => e.beat === 1).velocity > bells.find((e) => e.beat === 0.5).velocity);
    const melody = events.filter((e) => e.type === 'celesta' && !e.sparkle);
    for (const note of melody) assert.ok(CELESTA_NOTES.includes(note.midi), String(note.midi));
    if (melody.length > 0) celestaBars += 1;
    for (let i = 1; i < melody.length; i += 1) {
      const step = Math.abs(CELESTA_NOTES.indexOf(melody[i].midi) - CELESTA_NOTES.indexOf(melody[i - 1].midi));
      assert.ok(step <= 2, `такт ${bar}: скачок ${step}`);
    }
    // Конец фразы — «искры»: аккорд на две октавы выше.
    if (bar % 4 === 3) {
      const { chord } = PROGRESSIONS[Math.floor(bar / 4) % PROGRESSIONS.length][bar % 4];
      for (const midi of chord) assert.ok(events.some((e) => e.sparkle && e.midi === midi + 24));
    }
  }
  assert.ok(celestaBars >= 40, `челеста в ${celestaBars} тактах из 64`);
});

/** Поддельный Web Audio: узлы запоминают запланированные значения параметров. */
function fakeAudioContext() {
  const param = (value = 0) => ({ value, targets: [], cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v, t, c) { this.targets.push([v, c]); } });
  const node = (extra = {}) => ({ connect(next) { return next; }, disconnect() {}, start() {}, stop() {}, ...extra });
  return {
    currentTime: 0,
    sampleRate: 8000,
    state: 'running',
    destination: node(),
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ type: '', frequency: param(350), Q: param(1) }),
    createOscillator: () => node({ type: '', frequency: param(440), detune: param(0) }),
    createBufferSource: () => node({ buffer: null, loop: false }),
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    resume: async () => {},
  };
}

test('приглушение (НГ-2а): тише и срез верхов плавно, обратно — так же; повторный вызов ничего не меняет', () => {
  const music = new LofiMusic({ createContext: () => null });
  music.attach(fakeAudioContext());
  assert.equal(music.duck.gain.value, 1);
  assert.equal(music.muffle.frequency.value, OPEN_CUTOFF_HZ);
  music.setMuffled(true);
  assert.deepEqual(music.duck.gain.targets.at(-1)[0], MUFFLE_LEVEL);
  assert.deepEqual(music.muffle.frequency.targets.at(-1)[0], MUFFLE_CUTOFF_HZ);
  music.setMuffled(true);
  assert.equal(music.duck.gain.targets.length, 1);
  music.setMuffled(false);
  assert.equal(music.duck.gain.targets.at(-1)[0], 1);
  assert.equal(music.muffle.frequency.targets.at(-1)[0], OPEN_CUTOFF_HZ);
  clearInterval(music.timer);
});

test('приглушение до появления звука: граф строится уже приглушённым', () => {
  const music = new LofiMusic({ createContext: () => null });
  music.setMuffled(true);
  music.attach(fakeAudioContext());
  assert.equal(music.duck.gain.value, MUFFLE_LEVEL);
  assert.equal(music.muffle.frequency.value, MUFFLE_CUTOFF_HZ);
  clearInterval(music.timer);
});

test('lofi: без Web Audio (тесты, старый браузер) музыка молча ничего не делает', () => {
  const music = new LofiMusic({ createContext: () => null });
  music.setVolume(50, true);
  music.unlock();
  music.setHidden(true);
  assert.equal(music.ctx, null);
  assert.equal(music.volume, 0.5);
});

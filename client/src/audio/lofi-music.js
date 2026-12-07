// Фоновая музыка в стиле lofi (просьба пользователя 2026-12-07). Готовых треков в проекте нет,
// поэтому музыка собирается на лету через Web Audio: джазовые аккорды электропиано, бас, мягкие
// барабаны со свингом, редкая мелодия, треск винила, всё — через тёплый фильтр.
// ВРЕМЕННО: до этапа 15 (графика и звук) — темп, аккорды, громкость подобраны на слух.
//
// Ноты одного такта — чистая функция barEvents() (проверяется тестами); LofiMusic только проигрывает их.
// Браузер разрешает звук только после действия игрока: unlock() вызывается на первом нажатии.

/** Темп, ударов в минуту. ВРЕМЕННО. */
export const TEMPO_BPM = 74;
/** Свинг: доля восьмой, на которую сдвигается вторая шестнадцатая пары (0.5 — ровно). ВРЕМЕННО. */
export const SWING = 0.62;
/** Громкость музыки при 100% в настройках. ВРЕМЕННО. */
export const MUSIC_LEVEL = 0.32;

/**
 * Две последовательности аккордов по 4 такта, по очереди: бас (MIDI) и голоса аккорда (MIDI).
 * Dm9 – G13 – Cmaj9 – Am9, затем Fmaj7 – Em7 – Dm7 – G7sus.
 */
export const PROGRESSIONS = Object.freeze([
  [
    { bass: 38, chord: [53, 57, 60, 64] },
    { bass: 43, chord: [53, 59, 64, 69] },
    { bass: 36, chord: [52, 55, 59, 62] },
    { bass: 45, chord: [55, 59, 60, 64] },
  ],
  [
    { bass: 41, chord: [52, 57, 60, 64] },
    { bass: 40, chord: [50, 55, 59, 62] },
    { bass: 38, chord: [53, 57, 60, 62] },
    { bass: 43, chord: [53, 57, 60, 65] },
  ],
]);

/** Ноты мелодии: до-мажорная пентатоника во второй октаве. */
const MELODY_NOTES = [72, 74, 76, 79, 81, 84];

export function midiToFrequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Детерминированный генератор случайных чисел (mulberry32): тот же такт звучит одинаково. */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Время шестнадцатой step (0…15) от начала такта, в долях удара, со свингом. */
export function stepBeat(step) {
  const pair = Math.floor(step / 2);
  return pair * 0.5 + (step % 2 ? SWING * 0.5 : 0);
}

/**
 * Ноты такта number. Событие: { type, beat (от начала такта), midi?, velocity, length? (в ударах) }.
 * type: chord | bass | melody | kick | snare | hat.
 */
export function barEvents(number) {
  const rng = seededRandom(number * 7919 + 17);
  const progression = PROGRESSIONS[Math.floor(number / 4) % PROGRESSIONS.length];
  const { bass, chord } = progression[number % 4];
  const events = [];
  // Аккорд — на первую долю, иногда ещё раз «подтолкнуть» на 2 и «и».
  events.push({ type: 'chord', beat: 0, midi: chord, velocity: 0.75, length: 3.6 });
  if (rng() < 0.45) events.push({ type: 'chord', beat: stepBeat(11), midi: chord, velocity: 0.45, length: 1.2 });
  // Бас: 1 и 3, иногда подход на «и» четвёртой.
  events.push({ type: 'bass', beat: 0, midi: bass, velocity: 0.9, length: 1.6 });
  events.push({ type: 'bass', beat: 2, midi: rng() < 0.5 ? bass : bass + 7, velocity: 0.75, length: 1.4 });
  if (rng() < 0.3) events.push({ type: 'bass', beat: stepBeat(15), midi: bass + 12, velocity: 0.5, length: 0.4 });
  // Бочка: 1, «и» второй, иногда третья.
  events.push({ type: 'kick', beat: 0, velocity: 1 });
  events.push({ type: 'kick', beat: stepBeat(7), velocity: 0.7 });
  if (rng() < 0.5) events.push({ type: 'kick', beat: stepBeat(10), velocity: 0.6 });
  // Малый: 2 и 4.
  events.push({ type: 'snare', beat: 1, velocity: 0.8 });
  events.push({ type: 'snare', beat: 3, velocity: 0.8 });
  // Хэт: восьмые со свингом, разная сила.
  for (let step = 0; step < 16; step += 2) {
    events.push({ type: 'hat', beat: stepBeat(step), velocity: 0.35 + rng() * 0.3 });
    if (rng() < 0.15) events.push({ type: 'hat', beat: stepBeat(step + 1), velocity: 0.2 });
  }
  // Мелодия — редко: не в каждом такте, 1–3 ноты.
  if (number % 8 >= 4 && rng() < 0.7) {
    const count = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i += 1) {
      const step = Math.floor(rng() * 8) * 2;
      events.push({ type: 'melody', beat: stepBeat(step), midi: MELODY_NOTES[Math.floor(rng() * MELODY_NOTES.length)], velocity: 0.5, length: 1 });
    }
  }
  return events;
}

/** Сколько секунд вперёд планируются ноты и как часто проверять, с. */
const LOOKAHEAD_SECONDS = 0.3;
const SCHEDULE_INTERVAL_MS = 50;

export class LofiMusic {
  /** @param {{ createContext?: () => AudioContext | null }} [options] */
  constructor({ createContext } = {}) {
    this.createContext = createContext ?? (() => {
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      return Context ? new Context() : null;
    });
    this.ctx = null;
    this.volume = 1;
    this.enabled = true;
    this.hidden = false;
    this.bar = 0;
    this.nextBarTime = 0;
    this.timer = null;
  }

  /** Громкость 0…100 и выключатель из настроек («Музыка»). */
  setVolume(volume, on) {
    this.volume = Math.max(0, Math.min(100, volume)) / 100;
    this.enabled = on;
    this.#applyGain();
    this.#updateRunning();
  }

  /**
   * Действие игрока: браузер разрешает звук. Вызывается на каждом нажатии — если звук ещё не пошёл
   * (Safari не засчитал жест, звонок прервал звук), следующее нажатие включит его.
   */
  unlock() {
    if (!this.ctx) {
      // iPhone: без этого переключатель «Без звука» на корпусе глушит музыку (Safari iOS 17+).
      try {
        if (globalThis.navigator?.audioSession) globalThis.navigator.audioSession.type = 'playback';
      } catch (error) {
        console.warn('audioSession недоступен', error);
      }
      this.ctx = this.createContext();
      if (!this.ctx) return;
      this.#buildGraph();
    }
    if (this.ctx.state === 'running' && this.timer) return;
    this.#updateRunning();
  }

  /** Вкладка браузера скрыта — тишина; вернулась — играет дальше. */
  setHidden(hidden) {
    this.hidden = hidden;
    this.#updateRunning();
  }

  #buildGraph() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    // Тёплый звук: срезать верх, как у старой записи.
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 2600;
    this.tone.Q.value = 0.3;
    this.tone.connect(this.master);
    /** Подключена ли музыка к динамикам: выключенная — отключена полностью (см. #updateRunning). */
    this.connected = false;
    // «Плавание» плёнки: медленное колебание высоты всех нот.
    this.wobble = ctx.createOscillator();
    this.wobble.frequency.value = 0.35;
    this.wobbleDepth = ctx.createGain();
    this.wobbleDepth.gain.value = 6; // центов
    this.wobble.connect(this.wobbleDepth);
    this.wobble.start();
    this.noise = this.#noiseBuffer(2);
    this.#startVinyl();
    this.#applyGain();
  }

  #applyGain() {
    if (!this.master) return;
    const now = this.ctx.currentTime;
    const target = this.enabled ? this.volume * MUSIC_LEVEL : 0;
    this.master.gain.cancelScheduledValues(now);
    // Выключение — сразу тишина; изменение громкости — плавно, без щелчка.
    if (target === 0) this.master.gain.setValueAtTime(0, now);
    else this.master.gain.setTargetAtTime(target, now, 0.1);
  }

  /** Подключить музыку к динамикам или отключить полностью. */
  #connect(on) {
    if (on === this.connected) return;
    if (on) this.master.connect(this.ctx.destination);
    else this.master.disconnect();
    this.connected = on;
  }

  #updateRunning() {
    if (!this.ctx) return;
    const play = this.enabled && this.volume > 0 && !this.hidden;
    // Выключенная музыка отключается от динамиков: приостановки звука мало — Safari на iPhone после
    // звонка или уведомления может сам возобновить звук (пользователь 2026-12-07: «выключение не отключает»).
    this.#connect(play);
    if (play) {
      // suspended — ещё не разрешён или остановлен нами; interrupted — Safari прервал (звонок, другое приложение).
      if (this.ctx.state !== 'running') this.ctx.resume().catch((error) => console.warn('Музыка: звук не включён', error));
      if (!this.timer) {
        this.nextBarTime = Math.max(this.nextBarTime, this.ctx.currentTime + 0.1);
        this.timer = setInterval(() => this.#schedule(), SCHEDULE_INTERVAL_MS);
      }
    } else {
      clearInterval(this.timer);
      this.timer = null;
      if (this.ctx.state === 'running') this.ctx.suspend();
    }
  }

  #schedule() {
    const ctx = this.ctx;
    const beatSeconds = 60 / TEMPO_BPM;
    // После долгой паузы не догонять пропущенное — начать с ближайшего такта.
    if (this.nextBarTime < ctx.currentTime) this.nextBarTime = ctx.currentTime + 0.05;
    while (this.nextBarTime < ctx.currentTime + LOOKAHEAD_SECONDS) {
      for (const event of barEvents(this.bar)) this.#play(event, this.nextBarTime + event.beat * beatSeconds, beatSeconds);
      this.bar += 1;
      this.nextBarTime += 4 * beatSeconds;
    }
  }

  #play(event, time, beatSeconds) {
    const length = (event.length ?? 0.25) * beatSeconds;
    switch (event.type) {
      case 'chord':
        event.midi.forEach((midi, i) => this.#keys(midi, time + i * 0.012, length, event.velocity * 0.16));
        break;
      case 'bass':
        this.#bass(event.midi, time, length, event.velocity * 0.32);
        break;
      case 'melody':
        this.#keys(event.midi, time, length, event.velocity * 0.12);
        break;
      case 'kick':
        this.#kick(time, event.velocity * 0.6);
        break;
      case 'snare':
        this.#snare(time, event.velocity * 0.22);
        break;
      case 'hat':
        this.#hat(time, event.velocity * 0.07);
        break;
      default:
        break;
    }
  }

  /** Электропиано: синус с тихим треугольником октавой выше, мягкая атака и долгое затухание. */
  #keys(midi, time, length, level) {
    const ctx = this.ctx;
    const freq = midiToFrequency(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.02);
    gain.gain.setTargetAtTime(level * 0.5, time + 0.05, 0.4);
    gain.gain.setTargetAtTime(0, time + length, 0.25);
    gain.connect(this.tone);
    for (const [type, mult, amount] of [['sine', 1, 1], ['triangle', 2, 0.18]]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq * mult;
      this.wobbleDepth.connect(osc.detune);
      const g = ctx.createGain();
      g.gain.value = amount;
      osc.connect(g).connect(gain);
      osc.start(time);
      osc.stop(time + length + 1.5);
      osc.onended = () => this.wobbleDepth.disconnect(osc.detune);
    }
  }

  #bass(midi, time, length, level) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = midiToFrequency(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.015);
    gain.gain.setTargetAtTime(0, time + length * 0.7, 0.12);
    osc.connect(gain).connect(this.tone);
    osc.start(time);
    osc.stop(time + length + 0.6);
  }

  #kick(time, level) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(110, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.12);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.35);
    osc.connect(gain).connect(this.tone);
    osc.start(time);
    osc.stop(time + 0.4);
  }

  #noiseHit(time, level, filterType, frequency, decay) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
    source.connect(filter).connect(gain).connect(this.tone);
    source.start(time, Math.random() * 1.5);
    source.stop(time + decay + 0.05);
  }

  #snare(time, level) {
    this.#noiseHit(time, level, 'bandpass', 1800, 0.18);
  }

  #hat(time, level) {
    this.#noiseHit(time, level, 'highpass', 7000, 0.05);
  }

  /** Треск винила: тихое шипение и редкие щелчки, по кругу. */
  #startVinyl() {
    const ctx = this.ctx;
    const seconds = 4;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rng = seededRandom(42);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (rng() * 2 - 1) * 0.012;
      if (rng() < 0.00025) data[i] += (rng() * 2 - 1) * 0.5;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 3000;
    filter.Q.value = 0.5;
    source.connect(filter).connect(this.master);
    source.start();
  }

  #noiseBuffer(seconds) {
    const ctx = this.ctx;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
}

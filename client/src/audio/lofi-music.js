// Фоновая музыка в стиле lofi (просьба пользователя 2026-12-07). Готовых треков в проекте нет,
// поэтому музыка собирается на лету через Web Audio: аккорды электропиано, бас, мягкие барабаны со свингом,
// мелодия, треск винила; аккорды и бас — через тёплый фильтр.
// Зимний lofi (новогоднее обновление, решение пользователя НГ-1а 2026-12-08): светлые мажорные аккорды,
// бубенцы вместо хэта, мелодия челестой (чаще, плавными шагами), темп быстрее, винил тише. Своя гармония
// и мелодия, без известных песен. ВРЕМЕННО: темп, аккорды, громкости подобраны на слух.
// Приглушение (НГ-2а): setMuffled — тише и «за стеной», пока открыты меню паузы или компьютер.
//
// Ноты одного такта — чистая функция barEvents() (проверяется тестами); LofiMusic только проигрывает их.
// Контекст звука общий с эффектами (audio-context.js, этап 15а); разрешение звука — там же.

import { AudioHub } from './audio-context.js';

/** Темп, ударов в минуту. ВРЕМЕННО. */
export const TEMPO_BPM = 80;
/** Свинг: доля восьмой, на которую сдвигается вторая шестнадцатая пары (0.5 — ровно). ВРЕМЕННО. */
export const SWING = 0.6;
/** Громкость музыки при 100% в настройках. ВРЕМЕННО. */
export const MUSIC_LEVEL = 0.32;
/** Приглушение (НГ-2а): доля громкости и срез верхов фильтром, Гц; постоянная времени перехода, с (~0,3 с до цели). ВРЕМЕННО. */
export const MUFFLE_LEVEL = 0.4;
export const MUFFLE_CUTOFF_HZ = 700;
export const OPEN_CUTOFF_HZ = 20000;
export const MUFFLE_TIME_CONSTANT = 0.1;

/**
 * Две последовательности аккордов по 4 такта, по очереди: бас (MIDI) и голоса аккорда (MIDI).
 * Cmaj9 – Am9 – Dm9 – G13, затем Fmaj9 – Em7 – A7 – G11 (светлый мажор, зимний lofi).
 */
export const PROGRESSIONS = Object.freeze([
  [
    { bass: 36, chord: [52, 55, 59, 62] },
    { bass: 45, chord: [55, 59, 60, 64] },
    { bass: 38, chord: [53, 57, 60, 64] },
    { bass: 43, chord: [53, 59, 64, 69] },
  ],
  [
    { bass: 41, chord: [57, 60, 64, 67] },
    { bass: 40, chord: [55, 59, 62, 64] },
    { bass: 45, chord: [55, 61, 64, 67] },
    { bass: 43, chord: [53, 57, 60, 65] },
  ],
]);

/** Ноты челесты: до-мажорная пентатоника, две октавы над аккордами. Мелодия ходит по ним шагами. */
export const CELESTA_NOTES = Object.freeze([72, 74, 76, 79, 81, 84, 86, 88]);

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
 * type: chord | bass | celesta | kick | snare | bell.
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
  // Бубенцы вместо хэта: восьмые со свингом, на 2 и 4 — сильнее (встряхнуть), иногда шестнадцатая.
  for (let step = 0; step < 16; step += 2) {
    const accent = step === 4 || step === 12;
    events.push({ type: 'bell', beat: stepBeat(step), velocity: accent ? 0.8 : 0.3 + rng() * 0.25 });
    if (rng() < 0.2) events.push({ type: 'bell', beat: stepBeat(step + 1), velocity: 0.2 });
  }
  // Челеста: в большинстве тактов 2–4 ноты по пентатонике плавными шагами (не дальше двух ступеней).
  if (rng() < 0.8) {
    const count = 2 + Math.floor(rng() * 3);
    let index = 2 + Math.floor(rng() * 4);
    let step = Math.floor(rng() * 3) * 2;
    for (let i = 0; i < count && step < 16; i += 1) {
      events.push({ type: 'celesta', beat: stepBeat(step), midi: CELESTA_NOTES[index], velocity: 0.55 + rng() * 0.2, length: 1 });
      index = Math.max(0, Math.min(CELESTA_NOTES.length - 1, index + Math.floor(rng() * 5) - 2));
      step += 2 + Math.floor(rng() * 3) * 2;
    }
  }
  // Конец каждой четвёртой фразы — «искры»: аккорд вверх на октаву выше, шестнадцатыми.
  if (number % 4 === 3) {
    chord.forEach((midi, i) => events.push({ type: 'celesta', beat: stepBeat(12 + i), midi: midi + 24, velocity: 0.3, length: 0.5, sparkle: true }));
  }
  return events;
}

/** Сколько секунд вперёд планируются ноты и как часто проверять, с. */
const LOOKAHEAD_SECONDS = 0.3;
const SCHEDULE_INTERVAL_MS = 50;

export class LofiMusic {
  /** @param {{ hub?: AudioHub, createContext?: () => AudioContext | null }} [options] */
  constructor({ hub, createContext } = {}) {
    this.ctx = null;
    this.volume = 1;
    this.enabled = true;
    this.hidden = false;
    this.bar = 0;
    this.nextBarTime = 0;
    this.timer = null;
    /** Приглушена (меню паузы, компьютер — НГ-2а). */
    this.muffled = false;
    this.hub = hub ?? new AudioHub({ createContext });
    this.hub.add(this);
  }

  /** Громкость 0…100 и выключатель из настроек («Музыка»). */
  setVolume(volume, on) {
    this.volume = Math.max(0, Math.min(100, volume)) / 100;
    this.enabled = on;
    this.#applyGain();
    this.#updateRunning();
  }

  /** Действие игрока: браузер разрешает звук (см. AudioHub.unlock). */
  unlock() {
    this.hub.unlock();
  }

  /**
   * Приглушить (меню паузы или компьютер открыты) или вернуть: громкость MUFFLE_LEVEL и срез верхов,
   * плавно. Вызывается каждый кадр — меняется только при смене состояния.
   */
  setMuffled(on) {
    if (on === this.muffled) return;
    this.muffled = on;
    this.#applyMuffle();
  }

  #applyMuffle() {
    if (!this.duck) return;
    const now = this.ctx.currentTime;
    this.duck.gain.cancelScheduledValues(now);
    this.duck.gain.setTargetAtTime(this.muffled ? MUFFLE_LEVEL : 1, now, MUFFLE_TIME_CONSTANT);
    this.muffle.frequency.cancelScheduledValues(now);
    this.muffle.frequency.setTargetAtTime(this.muffled ? MUFFLE_CUTOFF_HZ : OPEN_CUTOFF_HZ, now, MUFFLE_TIME_CONSTANT);
  }

  /** Вкладка браузера скрыта — тишина; вернулась — играет дальше. */
  setHidden(hidden) {
    this.hub.setHidden(hidden);
  }

  // ---------- слушатель AudioHub ----------

  attach(ctx) {
    this.ctx = ctx;
    this.#buildGraph();
    this.#updateRunning();
  }

  wantsAudio() {
    return this.enabled && this.volume > 0;
  }

  onHidden(hidden) {
    this.hidden = hidden;
    this.#updateRunning();
  }

  #buildGraph() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    // Приглушение (НГ-2а): громкость и фильтр после общей громкости, перед динамиками.
    this.duck = ctx.createGain();
    this.duck.gain.value = this.muffled ? MUFFLE_LEVEL : 1;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = this.muffled ? MUFFLE_CUTOFF_HZ : OPEN_CUTOFF_HZ;
    this.muffle.Q.value = 0.5;
    this.master.connect(this.duck).connect(this.muffle);
    // Челеста и бубенцы — мимо тёплого фильтра: звенят.
    this.bright = ctx.createGain();
    this.bright.connect(this.master);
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
    if (on) this.muffle.connect(this.ctx.destination);
    else this.muffle.disconnect();
    this.connected = on;
  }

  #updateRunning() {
    if (!this.ctx) return;
    const play = this.enabled && this.volume > 0 && !this.hidden;
    // Выключенная музыка отключается от динамиков: приостановки звука мало — Safari на iPhone после
    // звонка или уведомления может сам возобновить звук (пользователь 2026-12-07: «выключение не отключает»).
    // Сам контекст остаётся работать, если звучат эффекты (AudioHub.refresh).
    this.#connect(play);
    if (play && !this.timer) {
      this.nextBarTime = Math.max(this.nextBarTime, this.ctx.currentTime + 0.1);
      this.timer = setInterval(() => this.#schedule(), SCHEDULE_INTERVAL_MS);
    } else if (!play) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.hub.refresh();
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
      case 'celesta':
        this.#celesta(event.midi, time, event.velocity * 0.1);
        break;
      case 'kick':
        this.#kick(time, event.velocity * 0.6);
        break;
      case 'snare':
        this.#snare(time, event.velocity * 0.22);
        break;
      case 'bell':
        this.#bell(time, event.velocity * 0.05);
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

  /** Челеста: чистый тон и тихий звонкий обертон, мгновенная атака, долгое затухание. */
  #celesta(midi, time, level) {
    const ctx = this.ctx;
    const freq = midiToFrequency(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.004);
    gain.gain.setTargetAtTime(0, time + 0.004, 0.45);
    gain.connect(this.bright);
    for (const [mult, amount] of [[1, 1], [4, 0.12], [6.8, 0.04]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * mult;
      const g = ctx.createGain();
      g.gain.value = amount;
      osc.connect(g).connect(gain);
      osc.start(time);
      osc.stop(time + 2.5);
    }
  }

  /** Бубенцы: высокий узкий шум и два негармоничных звона, быстро гаснут. */
  #bell(time, level) {
    this.#noiseHit(time, level, 'bandpass', 8000, 0.09, this.bright, 4);
    const ctx = this.ctx;
    for (const freq of [5300, 7900]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * (0.98 + Math.random() * 0.04);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(level * 0.5, time);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
      osc.connect(gain).connect(this.bright);
      osc.start(time);
      osc.stop(time + 0.15);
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

  #noiseHit(time, level, filterType, frequency, decay, output = this.tone, q = 1) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
    source.connect(filter).connect(gain).connect(output);
    source.start(time, Math.random() * 1.5);
    source.stop(time + decay + 0.05);
  }

  #snare(time, level) {
    this.#noiseHit(time, level, 'bandpass', 1800, 0.18);
  }

  /** Треск винила: тихое шипение и редкие щелчки, по кругу. */
  #startVinyl() {
    const ctx = this.ctx;
    const seconds = 4;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rng = seededRandom(42);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (rng() * 2 - 1) * 0.006;
      if (rng() < 0.00012) data[i] += (rng() * 2 - 1) * 0.35;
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

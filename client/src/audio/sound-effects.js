// Звуковые эффекты и звуки интерфейса (этап 15а, S15-2…3): синтез в коде через Web Audio, без файлов.
// ВРЕМЕННО: тембры, высоты, длительности и громкости подобраны на слух — до настоящих звуков.
//
// Звук — набор частей (SOUND_RECIPES, данные, проверяются тестами). Часть — тон (square / triangle / sine /
// sawtooth) или шум, с короткой атакой и затуханием; высота может скользить от freq[0] к freq[1]; у шума — фильтр.
// Каналы — «Эффекты» (sfx) и «Интерфейс» (ui) из настроек звука, у каждого своя громкость и выключатель.

/** Громкость канала при 100% в настройках. ВРЕМЕННО. */
export const EFFECTS_LEVEL = 0.5;
/** Один и тот же звук — не чаще, мс (S15а). ВРЕМЕННО. */
export const REPEAT_GAP_MS = 80;
/** Одновременно звучит не больше. ВРЕМЕННО. */
export const MAX_VOICES = 8;

/** Часть звука: тон или шум. start, dur, attack — секунды. */
const tone = (wave, freq, start, dur, level, attack = 0.005) => ({ wave, freq, start, dur, level, attack });
const noise = (filter, start, dur, level, attack = 0.002) => ({ wave: 'noise', filter, start, dur, level, attack });

/** @type {Readonly<Record<string, { channel: 'sfx' | 'ui', parts: object[] }>>} */
export const SOUND_RECIPES = Object.freeze({
  // ----- Эффекты -----
  /** Сканер кассы: короткий высокий писк. */
  scan: { channel: 'sfx', parts: [tone('square', [1800, 1800], 0, 0.06, 0.18)] },
  /** Оплата: монетка — две ноты вверх (си, ми). */
  payment: { channel: 'sfx', parts: [tone('square', [988, 988], 0, 0.07, 0.16), tone('square', [1319, 1319], 0.07, 0.3, 0.16)] },
  /** Взять: короткое скольжение вверх. */
  pickup: { channel: 'sfx', parts: [tone('triangle', [300, 620], 0, 0.08, 0.35)] },
  /** Положить: скольжение вниз и глухой стук. */
  putdown: { channel: 'sfx', parts: [tone('triangle', [520, 240], 0, 0.09, 0.32), noise({ type: 'lowpass', frequency: 800 }, 0.02, 0.06, 0.25)] },
  /** Доставка: две коробки упали на тротуар. */
  delivery: {
    channel: 'sfx',
    parts: [
      noise({ type: 'lowpass', frequency: 420 }, 0, 0.16, 0.5),
      tone('sine', [95, 55], 0, 0.18, 0.45),
      noise({ type: 'lowpass', frequency: 420 }, 0.14, 0.16, 0.4),
      tone('sine', [90, 50], 0.14, 0.18, 0.35),
    ],
  },
  /** Тревога ворот: четыре чередующихся сигнала. */
  alarm: {
    channel: 'sfx',
    parts: [0, 1, 2, 3].map((i) => tone('square', i % 2 ? [660, 660] : [880, 880], i * 0.16, 0.14, 0.14, 0.01)),
  },
  /** Конец дня: восходящее арпеджио до мажора. */
  'day-end': {
    channel: 'sfx',
    parts: [523, 659, 784, 1047].map((f, i) => tone('triangle', [f, f], i * 0.12, i === 3 ? 0.5 : 0.16, 0.3, 0.01)),
  },

  // ----- Интерфейс -----
  /** Нажатие кнопки меню. */
  click: { channel: 'ui', parts: [tone('square', [1000, 1000], 0, 0.025, 0.1, 0.002)] },
  /** Выбор в меню сдвинулся. */
  move: { channel: 'ui', parts: [tone('triangle', [660, 660], 0, 0.03, 0.18, 0.002)] },
  /** Панель открылась. */
  open: { channel: 'ui', parts: [tone('triangle', [440, 880], 0, 0.09, 0.28)] },
  /** Панель закрылась. */
  close: { channel: 'ui', parts: [tone('triangle', [880, 440], 0, 0.09, 0.28)] },
  /** Обычное уведомление. */
  notify: { channel: 'ui', parts: [tone('sine', [880, 880], 0, 0.08, 0.3), tone('sine', [1175, 1175], 0.08, 0.14, 0.3)] },
  /** Успех (достижение). */
  success: {
    channel: 'ui',
    parts: [784, 988, 1319].map((f, i) => tone('triangle', [f, f], i * 0.07, i === 2 ? 0.25 : 0.08, 0.3)),
  },
  /** Предупреждение или ошибка: два низких сигнала. */
  error: { channel: 'ui', parts: [tone('square', [220, 190], 0, 0.09, 0.14), tone('square', [220, 190], 0.12, 0.09, 0.14)] },
  /** Сообщение чата. */
  chat: { channel: 'ui', parts: [tone('sine', [1320, 1320], 0, 0.05, 0.25), tone('sine', [1760, 1760], 0.05, 0.08, 0.25)] },
});

/** Длительность звука, с. */
export function recipeSeconds(recipe) {
  return Math.max(...recipe.parts.map((part) => part.start + part.dur));
}

export class SoundEffects {
  /** @param {{ hub: import('./audio-context.js').AudioHub, now?: () => number }} options  now — мс */
  constructor({ hub, now = () => globalThis.performance?.now() ?? Date.now() }) {
    this.hub = hub;
    this.now = now;
    this.ctx = null;
    this.hidden = false;
    /** Громкость 0…1 и выключатель каналов. */
    this.channels = { sfx: { volume: 1, on: true }, ui: { volume: 1, on: true } };
    /** Когда звук играл в последний раз, мс. */
    this.lastPlayed = new Map();
    /** Когда закончатся звучащие сейчас звуки (время контекста). */
    this.voiceEnds = [];
    /** Сколько звуков запущено (проверка в браузере: ?debug=expose → window.sfx.played). */
    this.played = 0;
    this.buses = null;
    hub.add(this);
  }

  /** Громкость 0…100 и выключатель канала из настроек. */
  setChannel(channel, volume, on) {
    const item = this.channels[channel];
    if (!item) return;
    item.volume = Math.max(0, Math.min(100, volume)) / 100;
    item.on = on;
    this.#applyGain(channel);
    this.hub.refresh();
  }

  /**
   * Можно ли сейчас начать звук name: канал включён, громкость не 0, вкладка видна,
   * тот же звук не звучал последние REPEAT_GAP_MS и звучит меньше MAX_VOICES.
   */
  canPlay(name, nowMs = this.now(), ctxTime = this.ctx?.currentTime ?? 0) {
    const recipe = SOUND_RECIPES[name];
    if (!recipe || this.hidden) return false;
    const channel = this.channels[recipe.channel];
    if (!channel.on || channel.volume <= 0) return false;
    const last = this.lastPlayed.get(name);
    if (last !== undefined && nowMs - last < REPEAT_GAP_MS) return false;
    this.voiceEnds = this.voiceEnds.filter((end) => end > ctxTime);
    return this.voiceEnds.length < MAX_VOICES;
  }

  /** Сыграть звук. @returns {boolean} запущен */
  play(name) {
    if (!this.ctx || !this.hub.audible) return false;
    const nowMs = this.now();
    const time = this.ctx.currentTime;
    if (!this.canPlay(name, nowMs, time)) return false;
    const recipe = SOUND_RECIPES[name];
    this.lastPlayed.set(name, nowMs);
    this.voiceEnds.push(time + recipeSeconds(recipe));
    this.played += 1;
    const start = time + 0.005;
    for (const part of recipe.parts) this.#part(part, start, this.buses[recipe.channel]);
    return true;
  }

  // ---------- слушатель AudioHub ----------

  attach(ctx) {
    this.ctx = ctx;
    this.buses = {};
    for (const channel of Object.keys(this.channels)) {
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      this.buses[channel] = gain;
      this.#applyGain(channel);
    }
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }

  wantsAudio() {
    return Object.values(this.channels).some((c) => c.on && c.volume > 0);
  }

  onHidden(hidden) {
    this.hidden = hidden;
  }

  #applyGain(channel) {
    const bus = this.buses?.[channel];
    if (!bus) return;
    const { volume, on } = this.channels[channel];
    bus.gain.setValueAtTime(on ? volume * EFFECTS_LEVEL : 0, this.ctx.currentTime);
  }

  #part(part, time, bus) {
    const ctx = this.ctx;
    const begin = time + part.start;
    const end = begin + part.dur;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, begin);
    gain.gain.linearRampToValueAtTime(part.level, begin + part.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    gain.connect(bus);
    let source;
    if (part.wave === 'noise') {
      source = ctx.createBufferSource();
      source.buffer = this.noise;
      const filter = ctx.createBiquadFilter();
      filter.type = part.filter.type;
      filter.frequency.value = part.filter.frequency;
      source.connect(filter).connect(gain);
    } else {
      source = ctx.createOscillator();
      source.type = part.wave;
      source.frequency.setValueAtTime(part.freq[0], begin);
      if (part.freq[1] !== part.freq[0]) source.frequency.exponentialRampToValueAtTime(part.freq[1], end);
      source.connect(gain);
    }
    source.start(begin);
    source.stop(end + 0.02);
    source.onended = () => gain.disconnect();
  }
}

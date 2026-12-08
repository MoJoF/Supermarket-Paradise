// Общий звук игры (этап 15а): один AudioContext на музыку и звуковые эффекты.
// Браузер разрешает звук только после действия игрока: unlock() вызывается на каждом нажатии — если звук ещё
// не пошёл (Safari не засчитал жест, звонок прервал звук), следующее нажатие включит его.
// Контекст работает, пока хоть кто-то из слушателей хочет звук и вкладка видна; иначе приостанавливается.

/**
 * Слушатель звука (музыка, эффекты).
 * @typedef {{ attach: (ctx: AudioContext) => void, wantsAudio: () => boolean, onHidden?: (hidden: boolean) => void }} AudioUser
 */

function defaultContext() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Context ? new Context() : null;
}

export class AudioHub {
  /** @param {{ createContext?: () => AudioContext | null }} [options] */
  constructor({ createContext = defaultContext } = {}) {
    this.createContext = createContext;
    /** @type {AudioContext | null} */
    this.ctx = null;
    this.hidden = false;
    /** @type {AudioUser[]} */
    this.users = [];
  }

  /** @param {AudioUser} user */
  add(user) {
    this.users.push(user);
    if (this.ctx) user.attach(this.ctx);
  }

  /** Действие игрока: создать контекст (один раз) и включить звук, если он нужен. */
  unlock() {
    if (!this.ctx) {
      // iPhone: без этого переключатель «Без звука» на корпусе глушит звук (Safari iOS 17+).
      try {
        if (globalThis.navigator?.audioSession) globalThis.navigator.audioSession.type = 'playback';
      } catch (error) {
        console.warn('audioSession недоступен', error);
      }
      this.ctx = this.createContext();
      if (!this.ctx) return;
      for (const user of this.users) user.attach(this.ctx);
    }
    this.refresh();
  }

  /** Вкладка браузера скрыта — тишина; вернулась — звук продолжается. */
  setHidden(hidden) {
    this.hidden = hidden;
    for (const user of this.users) user.onHidden?.(hidden);
    this.refresh();
  }

  /** Звук сейчас может звучать. */
  get audible() {
    return Boolean(this.ctx) && !this.hidden && this.ctx.state === 'running';
  }

  /** Запустить или приостановить контекст по желанию слушателей. */
  refresh() {
    const ctx = this.ctx;
    if (!ctx) return;
    const want = !this.hidden && this.users.some((user) => user.wantsAudio());
    // suspended — ещё не разрешён или остановлен нами; interrupted — Safari прервал (звонок, другое приложение).
    if (want && ctx.state !== 'running') ctx.resume().catch((error) => console.warn('Звук не включён', error));
    else if (!want && ctx.state === 'running') ctx.suspend();
  }
}

// Колесо мыши переключает цель взаимодействия (docs/08 §5).

export class WheelSwitchInput {
  /** @param {EventTarget} target */
  constructor(target) {
    this.dir = 0;
    target.addEventListener('wheel', (e) => {
      if (e.deltaY !== 0) this.dir = Math.sign(e.deltaY);
      e.preventDefault?.();
    }, { passive: false });
  }

  consumeSwitch() {
    const dir = this.dir;
    this.dir = 0;
    return dir;
  }
}

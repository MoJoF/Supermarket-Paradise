// Уведомления (docs/09 §10): справа снизу, одновременно не больше 3, каждое 3 секунды, остальные ждут в очереди.
// Закрыть вручную нельзя. Предупреждения и ошибки — критические: обходят очередь и видны при открытом компьютере;
// информационные и успешные при открытом компьютере откладываются.
// Одинаковое уведомление, которое уже на экране или в очереди, не дублируется (иначе десяток покупателей
// заполнит очередь одним «Нет товара: Хлеб») — ВРЕМЕННО, в docs не задано.
// Звуки и иконки типов — позже (этап 15).

export const NOTIFICATION_SECONDS = 3;
export const MAX_VISIBLE_NOTIFICATIONS = 3;

/** @typedef {'info' | 'success' | 'warning' | 'error'} NotificationType */

const CRITICAL = new Set(['warning', 'error']);

export class Notifications {
  constructor() {
    /** @type {{ text: string, type: NotificationType, remaining: number }[]} */
    this.visible = [];
    /** @type {{ text: string, type: NotificationType }[]} */
    this.queue = [];
  }

  /** @param {NotificationType} [type] */
  push(text, type = 'info') {
    const shown = this.visible.find((n) => n.text === text);
    if (shown) {
      shown.remaining = NOTIFICATION_SECONDS;
      return;
    }
    if (this.queue.some((n) => n.text === text)) return;
    const item = { text, type };
    if (CRITICAL.has(type)) {
      const firstNormal = this.queue.findIndex((n) => !CRITICAL.has(n.type));
      this.queue.splice(firstNormal === -1 ? this.queue.length : firstNormal, 0, item);
    } else {
      this.queue.push(item);
    }
  }

  /** @param {boolean} computerOpen  при открытом компьютере показываются только критические */
  update(dt, computerOpen = false) {
    for (const n of this.visible) n.remaining -= dt;
    this.visible = this.visible.filter((n) => n.remaining > 0);
    while (this.visible.length < MAX_VISIBLE_NOTIFICATIONS) {
      const index = this.queue.findIndex((n) => !computerOpen || CRITICAL.has(n.type));
      if (index === -1) break;
      const [next] = this.queue.splice(index, 1);
      this.visible.push({ ...next, remaining: NOTIFICATION_SECONDS });
    }
  }
}

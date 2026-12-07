// Универсальная система взаимодействия (этап 4, docs/08 §1, §5, §6).
// Хранит выбранную цель и удержание. Не знает про DOM, Canvas и конкретные объекты.
// Результат действий — события; их обрабатывает игровая логика (этапы 5+).
//
// Клиентский вариант до появления сервера (ADR: клиент не считает действие успешным сам).
// Когда появится сервер, события 'interact' станут запросами, а подтверждение придёт обратно.

import { findTargets } from './targets.js';

/** Сколько секунд показывается сообщение о причине отказа. ВРЕМЕННО, в docs не задано. */
export const MESSAGE_SECONDS = 2;

// ---------- Сетка стеллажа (решение пользователя 2026-12-07) ----------
// Цели-полки и цели-места несут grid: { group: id стеллажа, row (0 — верх), col, priority (меньше — лучше) }.

/**
 * Первый выбор: ближайшая цель; если это полка стеллажа — лучшая полка того же стеллажа
 * (меньший priority, затем ближе к игроку, затем выше).
 */
export function preferredTarget(candidates) {
  const first = candidates[0] ?? null;
  if (!first?.grid) return first;
  let best = first;
  for (const t of candidates) {
    if (t.grid?.group !== first.grid.group) continue;
    if (t.grid.priority < best.grid.priority) best = t;
  }
  return best; // candidates уже отсортированы по расстоянию, при равенстве — верхняя полка раньше
}

/** Порядок перебора: полки одного стеллажа идут подряд — сверху вниз, затем следующий столбец. */
export function cycleOrder(candidates) {
  const order = [];
  const seen = new Set();
  for (const t of candidates) {
    if (!t.grid) {
      order.push(t);
      continue;
    }
    if (seen.has(t.grid.group)) continue;
    seen.add(t.grid.group);
    const mates = candidates.filter((c) => c.grid?.group === t.grid.group);
    order.push(...mates.sort((a, b) => a.grid.col - b.grid.col || a.grid.row - b.grid.row));
  }
  return order;
}

/** Шаг по сетке стеллажа в направлении nav. null — в этом направлении полок нет. */
export function gridStep(candidates, current, nav) {
  if (!current?.grid) return null;
  const { group, row, col } = current.grid;
  let best = null;
  let bestCost = Infinity;
  for (const t of candidates) {
    if (t === current || t.grid?.group !== group) continue;
    const dr = t.grid.row - row;
    const dc = t.grid.col - col;
    let cost;
    if (nav.y !== 0) {
      if (dc !== 0 || Math.sign(dr) !== Math.sign(nav.y)) continue;
      cost = Math.abs(dr);
    } else {
      if (Math.sign(dc) !== Math.sign(nav.x)) continue;
      cost = Math.abs(dc) * 10 + Math.abs(dr); // сначала ближайший столбец, в нём — ближайшая полка
    }
    if (cost < bestCost) {
      best = t;
      bestCost = cost;
    }
  }
  return best;
}

export class InteractionController {
  constructor() {
    this.sceneId = null;
    /** Цели в радиусе, ближайшая первой. */
    this.candidates = [];
    this.selected = null;
    /** @type {{ target: object, progress: number } | null} */
    this.hold = null;
    /** @type {{ text: string, remaining: number } | null} */
    this.message = null;
    this.requireRelease = false;
  }

  get isHolding() {
    return this.hold !== null;
  }

  /** Подсказка и рамка показываются только для доступной цели (docs/08 §5). */
  get hintTarget() {
    return this.selected?.available ? this.selected : null;
  }

  /**
   * @param {object} frame
   * @param {number} frame.dt  секунды
   * @param {{ x:number, y:number, sceneId:string, isMoving:boolean, footprintHeight:number }} frame.player
   * @param {{ id: string, map: object }} frame.scene
   * @param {number} frame.tileSize
   * @param {object[]} frame.targets
   * @param {{ pressed: boolean, held: boolean, switchDir: number }} frame.intent
   * @returns {{ type: 'interact' | 'cancel', targetId: string }[]}
   */
  update({ dt, player, scene, tileSize, targets, intent }) {
    const events = [];

    // Смена сцены сбрасывает выбор и прерывает действие (docs/08 §14).
    if (this.sceneId !== scene.id) {
      if (this.hold) events.push({ type: 'cancel', targetId: this.hold.target.id });
      this.sceneId = scene.id;
      this.selected = null;
      this.hold = null;
    }

    if (this.message) {
      this.message.remaining -= dt;
      if (this.message.remaining <= 0) this.message = null;
    }

    this.candidates = findTargets({
      px: player.x,
      py: player.y - player.footprintHeight / 2,
      sceneId: scene.id,
      map: scene.map,
      tileSize,
      targets,
    });

    if (this.hold) {
      this.#updateHold(dt, intent, events);
      return events;
    }

    if (!intent.held) this.requireRelease = false;

    const switched = this.#updateSelection(player, intent.switchDir, intent.nav);
    // Мышь или касание указали на полку: выбрать её; клик мышью — то же, что нажатие E.
    const pointed = intent.pointId ? this.candidates.find((t) => t.id === intent.pointId) : null;
    if (pointed) this.selected = pointed;
    const pressed = intent.pressed || Boolean(pointed && intent.pointClick);

    if (pressed && !this.requireRelease) {
      // Одновременное переключение и нажатие E игнорируются (docs/08 §6).
      // Нажатие E во время движения игнорируется, кроме подбора: «предмет можно подобрать на ходу» (§2).
      const onTheMove = player.isMoving && this.selected?.kind !== 'pickup';
      if (!switched && !onTheMove) this.#press(events);
    }
    return events;
  }

  /** Короткое сообщение над игроком (например, «Руки заняты»). */
  showMessage(text) {
    this.message = { text, remaining: MESSAGE_SECONDS };
  }

  #updateSelection(player, switchDir, nav = { x: 0, y: 0 }) {
    const ids = this.candidates.map((t) => t.id);
    const currentIndex = this.selected ? ids.indexOf(this.selected.id) : -1;

    if (currentIndex === -1 || player.isMoving) {
      // Цель исчезла или игрок идёт: выбирается ближайшая актуальная (docs/08 §5),
      // у стеллажа — самая подходящая полка его сетки.
      this.selected = preferredTarget(this.candidates);
      return false;
    }

    // Объект мог измениться (доступность): берём свежую ссылку.
    this.selected = this.candidates[currentIndex];
    if (this.candidates.length < 2) return false; // при единственной цели переключение ничего не меняет

    // Крестовина: вверх/вниз — полка, влево/вправо — столбец стеллажа.
    if (nav.x !== 0 || nav.y !== 0) {
      const step = gridStep(this.candidates, this.selected, nav);
      if (step) {
        this.selected = step;
        return true;
      }
      switchDir = nav.x || nav.y; // за краем сетки или не у стеллажа — следующая цель по кругу
      return this.#cycle(switchDir, true);
    }
    // Колесо и стрелки на экране: по кругу, полки стеллажа — сверху вниз, затем следующий столбец.
    if (switchDir !== 0) return this.#cycle(switchDir, false);
    return false;
  }

  /** Циклический переход. leaveGroup — сразу к первой цели за пределами текущего стеллажа. */
  #cycle(dir, leaveGroup) {
    const order = cycleOrder(this.candidates);
    const n = order.length;
    const step = dir > 0 ? 1 : -1;
    let index = order.indexOf(this.selected);
    const group = this.selected.grid?.group;
    for (let i = 0; i < n; i += 1) {
      index = (index + step + n) % n;
      if (!leaveGroup || !group || order[index].grid?.group !== group) break;
    }
    if (order[index] === this.selected) return false;
    this.selected = order[index];
    return true;
  }

  #press(events) {
    const target = this.selected;
    if (!target) return;
    if (!target.available) {
      // Причина недоступности показывается только после нажатия (docs/08 §5).
      this.message = { text: target.unavailableReason || 'Недоступно', remaining: MESSAGE_SECONDS };
      return;
    }
    if (target.holdSeconds > 0) {
      this.hold = { target, progress: 0 };
      return;
    }
    events.push({ type: 'interact', targetId: target.id });
  }

  #updateHold(dt, intent, events) {
    const { target } = this.hold;
    const stillValid = this.candidates.some((t) => t.id === target.id && t.available);
    // Отпускание кнопки или потеря цели отменяет действие, прогресс сбрасывается (docs/08 §6).
    if (!intent.held || !stillValid) {
      events.push({ type: 'cancel', targetId: target.id });
      this.hold = null;
      return;
    }
    this.hold.progress += dt / target.holdSeconds;
    if (this.hold.progress >= 1) {
      events.push({ type: 'interact', targetId: target.id });
      this.hold = null;
      this.requireRelease = true; // не начинать заново, пока кнопка не отпущена
    }
  }
}

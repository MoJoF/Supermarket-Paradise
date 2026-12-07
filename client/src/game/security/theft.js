// Воры и охрана (этап 10а, docs/05 §9–11). Константы и общие действия. Чистая логика без DOM и Canvas.
//
// Вор внешне не отличается от покупателя. Ворует 1–15 единиц любых товаров с одного или нескольких
// стеллажей; после первой кражи над ним значок, и только тогда его можно задержать. Задержанный вор бросает
// товар на пол и убегает без него. Каждый брошенный предмет подбирается отдельно: на баланс — закупочная
// цена, предмет исчезает (пользователь 2026-12-07). Неподобранное исчезает в конце дня. Ушёл за карту —
// украденное пропало. Антикражные ворота при проходе вора с товаром мигают, уведомление «Кража!»
// (пользователь 2026-12-07); на вора они не влияют.

import { PLAYER_CONFIG } from '../../core/config.js';

/**
 * «Один вор на десять покупателей» (docs/05 §9): с каждым покупателем по расписанию с вероятностью 10%
 * приходит ещё и вор. ВРЕМЕННО: способ отсчёта в docs не задан. Воры в план дня не засчитываются (docs/04 §12).
 */
export const THIEF_CHANCE = 0.1;
/** Сколько единиц вор хочет украсть: от 1 до 15 (docs/05 §9). Уровень охраны пока не влияет (§11 не определён). */
export const STEAL_MIN = 1;
export const STEAL_MAX = 15;
/** Одна единица товара с полки, с. ВРЕМЕННО. */
export const STEAL_SECONDS = 0.5;
/** Игрок ближе этого во время кражи — вор бросает кражу и убегает (docs/05 §9), px. ВРЕМЕННО: 2 клетки. */
export const SPOT_RADIUS = 64;
/** Скорость убегающего вора: 90% игрока — игрок может догнать. ВРЕМЕННО. */
export const THIEF_FLEE_SPEED = PLAYER_CONFIG.speed * 0.9;

/** Охранник преследует вора только в радиусе 20 м от входа (docs/05 §10); 1 клетка = 1 м. */
export const GUARD_RADIUS_TILES = 20;
/** Скорость охранника в погоне — как у игрока, быстрее убегающего вора. ВРЕМЕННО (docs/15 §5.2). */
export const GUARD_CHASE_SPEED = PLAYER_CONFIG.speed;
/** Охранник задерживает вора, подойдя на это расстояние, px. ВРЕМЕННО. */
export const CATCH_DISTANCE = 24;
/**
 * Охранник без задачи — снаружи, патрулирует тротуар перед магазином (пользователь 2026-12-07; docs/05 §10:
 * «патрулирует и ждёт»). Ходит между точками маршрута по внешнему краю тротуара мимо обоих проёмов, у каждой
 * точки стоит GUARD_PATROL_PAUSE с. ВРЕМЕННО: точки маршрута и пауза не заданы.
 */
export const GUARD_PATROL_ROUTE = Object.freeze([Object.freeze({ col: 21, row: 3 }), Object.freeze({ col: 21, row: 11 })]);
export const GUARD_PATROL_PAUSE = 2;

/** Сколько секунд мигают ворота. ВРЕМЕННО. */
export const ALARM_SECONDS = 3;
/** Брошенный товар разлетается вокруг вора, px. ВРЕМЕННО. */
export const SCATTER_RADIUS = 14;

/** Вора можно задержать: уже украл и ещё несёт товар (docs/05 §9). */
export function isDetainable(c) {
  return Boolean(c.thief && c.stolen.length > 0 && c.state !== 'gone');
}

/** Центр входа покупателей (клетки), от которого считается радиус охраны. */
export function entranceCenter(hall) {
  const tiles = hall.customerRoutes.entrance;
  return {
    col: tiles.reduce((s, [c]) => s + c, 0) / tiles.length,
    row: tiles.reduce((s, [, r]) => s + r, 0) / tiles.length,
  };
}

/** Клетка в радиусе охраны от входа. */
export function inGuardRadius(hall, tile) {
  const center = entranceCenter(hall);
  return Math.hypot(tile.col - center.col, tile.row - center.row) <= GUARD_RADIUS_TILES;
}

/**
 * Брошенный вором предмет на полу: одна единица товара.
 * @returns {{ id: string, kind: 'goods', productId: string, unitCostCents: number }}
 */
export function createGoods(ids, productId, unitCostCents) {
  return { id: ids.create(), kind: 'goods', productId, unitCostCents, x: 0, y: 0, order: 0 };
}

/** Подбор брошенного товара: на баланс — текущая закупочная цена (docs/05 §9), предмет исчезает. */
export function returnGoods(game, scene, item) {
  const index = (scene.items ?? []).indexOf(item);
  if (index < 0) return 0;
  scene.items.splice(index, 1);
  const cents = game.market.purchasePrice(item.productId);
  game.applyMoney('returns', cents);
  return cents;
}

/** Конец дня: неподобранный брошенный товар исчезает (docs/05 §9). */
export function clearGoods(scenes) {
  for (const scene of scenes.values()) {
    if (scene.items) scene.items = scene.items.filter((it) => it.kind !== 'goods');
  }
}

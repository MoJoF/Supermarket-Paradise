// Складской стеллаж: 4 ряда по 3 коробки, всего 12 мест (docs/07 §8; 4 ряда — пользователь 2026-12-07).
// Ячейка хранит коробку целиком (с товаром и партиями) или null. Чистая логика.
//
// Ячейки нумеруются слева направо, сверху вниз: 0–2 — верхний ряд, …, 9–11 — нижний.

export const RACK_ROWS = 4;
export const RACK_COLUMNS = 3;
export const RACK_CELLS = RACK_ROWS * RACK_COLUMNS;

export function createCells() {
  return Array.from({ length: RACK_CELLS }, () => null);
}

/** Положить коробку в пустую ячейку. */
export function putBox(rack, index, box) {
  if (!rack.cells || rack.cells[index] !== null || box?.kind !== 'box') return false;
  rack.cells[index] = box;
  return true;
}

/** Забрать коробку из ячейки. Возвращает коробку или null. */
export function takeBoxFromCell(rack, index) {
  const box = rack.cells?.[index] ?? null;
  if (box) rack.cells[index] = null;
  return box;
}

/** Сколько коробок на стеллаже (для проверки вместимости и компьютера). */
export function boxCount(rack) {
  return (rack.cells ?? []).filter(Boolean).length;
}

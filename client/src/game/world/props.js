// Неподвижное оборудование сцены (ВРЕМЕННО, до системы оборудования этапа 5).
// Тип описывает спрайт и занятые клетки; размещение задаётся в сценах.
//
// Опорная клетка размещения (col, row) — левая нижняя клетка занимаемой области.
// Спрайт рисуется так, что его нижний край совпадает с нижним краем области.

/**
 * @typedef {object} PropType
 * @property {string} sprite  id спрайта в ATLAS_SPRITES
 * @property {number} cols  ширина занимаемой области, клетки
 * @property {number} rows  глубина занимаемой области, клетки
 */

/** @type {Readonly<Record<string, PropType>>} */
export const PROP_TYPES = Object.freeze({
  'shelf-small': { sprite: 'shelf-small', cols: 3, rows: 1 },
  'shelf-wide': { sprite: 'shelf-wide', cols: 3, rows: 1 },
  checkout: { sprite: 'checkout', cols: 4, rows: 1 },
  'computer-desk': { sprite: 'computer-desk', cols: 2, rows: 1 },
  'warehouse-rack': { sprite: 'warehouse-rack', cols: 3, rows: 1 },
});

/**
 * Занятые клетки реквизита.
 * @returns {{ col: number, row: number }[]}
 */
export function propTiles(prop) {
  const type = PROP_TYPES[prop.type];
  if (!type) throw new Error(`Unknown prop type "${prop.type}"`);
  const tiles = [];
  for (let dc = 0; dc < type.cols; dc += 1) {
    for (let dr = 0; dr < type.rows; dr += 1) {
      tiles.push({ col: prop.col + dc, row: prop.row - dr });
    }
  }
  return tiles;
}

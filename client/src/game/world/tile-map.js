// Тайловая карта одной сцены. Чистые данные, без DOM и Canvas.
// Позже должна использоваться и серверной симуляцией (единая симуляция, ADR-009).

export const TILE = Object.freeze({
  FLOOR: 0,
  WALL: 1,
  SIDEWALK: 2,
  DOOR: 3,
  ASPHALT: 4,
  /** Разметка дороги: проходима, как и асфальт. */
  ROAD_MARK: 5,
  /** Стена «вид спереди» (верхняя стена комнаты, 3 клетки высотой). Непроходима; на неё вешаются настенные стеллажи. */
  WALL_FACE: 6,
});

const LEGEND = Object.freeze({
  '.': TILE.FLOOR,
  '#': TILE.WALL,
  '=': TILE.SIDEWALK,
  D: TILE.DOOR,
  '~': TILE.ASPHALT,
  ':': TILE.ROAD_MARK,
  F: TILE.WALL_FACE,
});

export class TileMap {
  /**
   * @param {number} cols
   * @param {number} rows
   * @param {Uint8Array} kinds  cols*rows значений TILE
   */
  constructor(cols, rows, kinds) {
    if (kinds.length !== cols * rows) {
      throw new Error(`TileMap: expected ${cols * rows} tiles, got ${kinds.length}`);
    }
    this.cols = cols;
    this.rows = rows;
    this.kinds = kinds;
    /** Клетки, занятые оборудованием (реквизитом сцены). */
    this.blocked = new Uint8Array(cols * rows);
  }

  /** Помечает клетку занятой оборудованием. */
  block(col, row) {
    if (!this.inBounds(col, row)) throw new Error(`TileMap: block out of bounds ${col},${row}`);
    this.blocked[row * this.cols + col] = 1;
  }

  unblock(col, row) {
    if (!this.inBounds(col, row)) throw new Error(`TileMap: unblock out of bounds ${col},${row}`);
    this.blocked[row * this.cols + col] = 0;
  }

  isBlocked(col, row) {
    return this.inBounds(col, row) && this.blocked[row * this.cols + col] === 1;
  }

  /** @param {string[]} lines  строки одинаковой длины, символы из LEGEND */
  static fromRows(lines) {
    const rows = lines.length;
    const cols = lines[0].length;
    const kinds = new Uint8Array(cols * rows);
    lines.forEach((line, row) => {
      if (line.length !== cols) {
        throw new Error(`TileMap: row ${row} has length ${line.length}, expected ${cols}`);
      }
      for (let col = 0; col < cols; col += 1) {
        const kind = LEGEND[line[col]];
        if (kind === undefined) {
          throw new Error(`TileMap: unknown symbol "${line[col]}" at ${col},${row}`);
        }
        kinds[row * cols + col] = kind;
      }
    });
    return new TileMap(cols, rows, kinds);
  }

  inBounds(col, row) {
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows;
  }

  /** Вне карты считается стеной. */
  kindAt(col, row) {
    return this.inBounds(col, row) ? this.kinds[row * this.cols + col] : TILE.WALL;
  }

  /** Стена любого вида (вне карты тоже стена). */
  isWall(col, row) {
    const kind = this.kindAt(col, row);
    return kind === TILE.WALL || kind === TILE.WALL_FACE;
  }

  /** Непроходимо: стена, граница карты или оборудование. */
  isSolid(col, row) {
    return this.isWall(col, row) || this.isBlocked(col, row);
  }
}

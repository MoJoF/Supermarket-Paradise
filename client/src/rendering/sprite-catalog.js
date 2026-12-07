// Каталог текстур: координаты спрайтов в листах (client/assets/sprites/).
// Источник: client/assets/textures/ (исходники пользователя). Координаты получены
// автоматическим разбором атласа на связные области и проверены визуально.
//
// Размеры в исходниках рассчитаны на сетку 16 px; в игре рисуются с масштабом
// SPRITE_SCALE = 2, что даёт утверждённый тайл 32×32 px (ADR-003).
//
// ВНИМАНИЕ: идентификаторы ниже ВРЕМЕННЫЕ, названы по внешнему виду.
// Часть предметов не опознана точно (помечены «?»), см. process/05_TEXTURES.md.

export const SPRITE_SCALE = 2;

/** Файлы листов. Ключ — идентификатор ресурса в загрузчике. */
export const SHEET_FILES = Object.freeze({
  atlas: 'client/assets/sprites/atlas.png',
  maleWalk: 'client/assets/sprites/characters-male-walk.png',
  femaleWalk: 'client/assets/sprites/characters-female-walk.png',
  uiBox: 'client/assets/sprites/ui-box.png',
});

/** Спрайты атласа: id -> [x, y, w, h] в пикселях исходника. */
export const ATLAS_SPRITES = Object.freeze({
  // Оборудование («ХРАНЕНИЕ»)
  fridge: [206, 156, 47, 38],
  freezer: [254, 158, 48, 36],
  'rack-terminal': [303, 159, 76, 35], // стеллаж с ячейками + терминал (?)
  tablet: [380, 180, 10, 14],
  'display-case': [206, 196, 45, 21],
  'shelf-small': [252, 196, 48, 33],
  'shelf-wide': [301, 196, 48, 27],
  'locker-a': [206, 230, 31, 21], // (?)
  'locker-b': [206, 252, 31, 22], // (?)
  checkout: [238, 235, 64, 39],
  'cart-stand': [303, 245, 16, 28], // (?)
  'trash-can': [322, 243, 10, 14],
  'bin-white': [322, 258, 10, 15],
  mop: [335, 244, 13, 16],
  'round-object': [335, 262, 14, 15], // (?)
  'vending-machine': [206, 275, 23, 48],
  'bottle-brown': [232, 276, 6, 13], // (?) возможно чемодан
  'computer-desk': [230, 290, 26, 33],
  // Склад
  'warehouse-box': [206, 94, 16, 22],
  'warehouse-rack': [223, 94, 48, 47],
  // Окружение
  'floor-tile': [205, 324, 32, 32], // блок 32×32 (2×2 тайла игры), повторяется без швов
  'wall-panel': [238, 324, 48, 48], // (?)
  'wall-bar-h': [287, 324, 48, 6],
  'wall-bar-v': [287, 331, 6, 48],
  // Тень персонажа
  shadow: [208, 61, 12, 6],
  // UI
  'ui-button-small': [206, 401, 17, 17],
  'ui-button-wide': [224, 396, 40, 22],
  'ui-panel': [265, 396, 47, 33],
});

/** Товары: 22 спрайта, порядок слева направо, верхний ряд, затем нижний. Названий пока нет. */
export const GOODS_SPRITES = Object.freeze([
  // верхний ряд
  [1, 7, 16, 20], [18, 8, 14, 19], [36, 12, 10, 15], [53, 9, 9, 18], [67, 10, 12, 17],
  [83, 7, 12, 20], [100, 10, 10, 17], [117, 7, 7, 20], [131, 15, 12, 12], [149, 8, 7, 19],
  [162, 8, 14, 19],
  // нижний ряд
  [2, 29, 14, 19], [18, 29, 14, 19], [36, 28, 10, 20], [50, 34, 14, 14], [66, 40, 14, 8],
  [83, 28, 12, 20], [100, 31, 10, 17], [117, 29, 7, 19], [133, 29, 7, 19], [146, 29, 14, 19],
  [162, 29, 14, 19],
]);

/** Цвет стен и контуров, взятый из текстур (полоса стены атласа). */
export const WALL_COLOR = '#7d7390';

/**
 * Листы анимации ходьбы. 5 персонажей на лист, по 3 строки на персонажа
 * (вниз, влево, вверх), по 3 кадра в строке: [шаг, стойка, шаг].
 * Вправо — зеркало «влево». Опорная точка — нижний край кадра по центру.
 */
export const CHARACTER_SHEETS = Object.freeze({
  male: { asset: 'maleWalk', frameW: 14, frameH: 22, count: 5 },
  female: { asset: 'femaleWalk', frameW: 16, frameH: 27, count: 5 },
});

export const DIRECTION_ROW = Object.freeze({ down: 0, left: 1, up: 2, right: 1 });

/**
 * Прямоугольник кадра персонажа в листе.
 * @param {{ sheet: 'male'|'female', index: number }} skin
 * @param {'down'|'left'|'up'|'right'} direction
 * @param {0|1|2} frame  0 и 2 — шаги, 1 — стойка
 * @returns {{ asset: string, sx: number, sy: number, sw: number, sh: number, flip: boolean }}
 */
export function characterFrame(skin, direction, frame) {
  const sheet = CHARACTER_SHEETS[skin.sheet];
  if (!sheet) throw new Error(`Unknown character sheet "${skin.sheet}"`);
  if (!Number.isInteger(skin.index) || skin.index < 0 || skin.index >= sheet.count) {
    throw new Error(`Skin index ${skin.index} out of range for "${skin.sheet}"`);
  }
  const row = DIRECTION_ROW[direction];
  if (row === undefined) throw new Error(`Unknown direction "${direction}"`);
  if (!Number.isInteger(frame) || frame < 0 || frame > 2) throw new Error(`Bad frame ${frame}`);

  return {
    asset: sheet.asset,
    sx: frame * sheet.frameW,
    sy: (skin.index * 3 + row) * sheet.frameH,
    sw: sheet.frameW,
    sh: sheet.frameH,
    flip: direction === 'right',
  };
}

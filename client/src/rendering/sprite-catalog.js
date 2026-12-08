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
  extra: 'client/assets/sprites/extra.png',
});

/**
 * Недостающие текстуры (этап 15б): лист extra.png рисует tools/draw-extra-sprites.mjs
 * цветами палитры atlas.png. ВРЕМЕННО: нарисованы Claude, пользователь может заменить лист
 * своим с теми же координатами. id -> [x, y, w, h].
 *   sidewalk, asphalt — блоки 32×32 = 2×2 тайла игры (как пол), рисуются ×2;
 *   door — дверь в тонкой стене (вид сбоку), ×2; road-dash-* — штрих разметки, ×2;
 *   dirt-* — пятна грязи, ×2; thief-mark — значок вора, ×2;
 *   mop-floor, mop-held — швабра на полу и в руках, ×2 (пользователь 2026-12-08);
 *   icon-* — иконки HUD и уведомлений 8×8 (звезда и предупреждение 9 px), ×1;
 *   pause-button — кнопка паузы целиком 20×20 (фон DOM-кнопки #pause-button), ×1 игрового пикселя;
 *   poster-*, sign, plant, lamp — декор (этап 15в, rendering/decor.js), ×2.
 */
export const EXTRA_SPRITES = Object.freeze({
  sidewalk: [0, 0, 32, 32],
  asphalt: [32, 0, 32, 32],
  door: [64, 0, 6, 16],
  'road-dash-v': [72, 0, 2, 12],
  'road-dash-h': [76, 0, 12, 2],
  'thief-mark': [100, 0, 9, 13],
  'dirt-1': [64, 16, 12, 8],
  'dirt-2': [78, 16, 12, 8],
  'dirt-3': [92, 16, 12, 8],
  'mop-floor': [64, 26, 22, 8],
  'mop-held': [88, 26, 10, 20],
  'icon-coin': [0, 48, 8, 8],
  'icon-calendar': [10, 48, 8, 8],
  'icon-clock': [20, 48, 8, 8],
  'icon-star': [30, 48, 9, 9],
  'icon-info': [41, 48, 8, 8],
  'icon-success': [51, 48, 8, 8],
  'icon-warning': [61, 48, 9, 8],
  'icon-error': [72, 48, 8, 8],
  'pause-button': [106, 16, 20, 20],
  'poster-sale': [0, 64, 12, 14],
  'poster-fruit': [14, 64, 12, 14],
  sign: [28, 64, 14, 18],
  plant: [44, 64, 12, 20],
  lamp: [58, 64, 8, 40],
});

/** Размер листа extra.png. */
export const EXTRA_SHEET_SIZE = Object.freeze({ w: 128, h: 112 });

/** Спрайты атласа: id -> [x, y, w, h] в пикселях исходника. */
export const ATLAS_SPRITES = Object.freeze({
  // Оборудование («ХРАНЕНИЕ»)
  'meat-fridge': [205, 156, 48, 38],
  'meat-semi-fridge': [254, 158, 48, 36],
  'veg-rack-scales': [303, 159, 76, 35], // стеллаж для овощей с весами
  'veg-basket': [380, 180, 10, 14],
  'frozen-fridge': [205, 196, 46, 21],
  'shelf-small': [252, 196, 48, 33],
  'shelf-wide': [301, 196, 48, 27],
  'storage-unit': [205, 230, 32, 21], // камера хранения (вторая копия в атласе не используется)
  checkout: [238, 235, 64, 39],
  'anti-theft-gate': [303, 245, 16, 28], // арка антикражных ворот
  'trash-can': [322, 243, 10, 14],
  mailbox: [322, 258, 10, 15],
  'video-camera': [335, 244, 13, 16], // камера видеонаблюдения
  'robot-vacuum': [335, 262, 14, 15],
  'coffee-machine': [205, 275, 24, 48],
  bag: [232, 276, 6, 13], // пакет: появляется на кассе при сканировании
  'computer-desk': [230, 290, 26, 33],
  // Склад
  'warehouse-box': [205, 94, 17, 22], // пустая коробка
  'warehouse-rack': [223, 94, 48, 47],
  // Окружение
  'floor-tile': [205, 324, 32, 32], // блок 32×32 (2×2 тайла игры), повторяется без швов
  'wall-panel': [238, 324, 48, 48], // стена, вид спереди
  'wall-bar-h': [287, 324, 48, 6], // стена, вид сзади
  'wall-bar-v': [287, 331, 6, 48], // стена, вид сбоку
  // Тень персонажа
  shadow: [208, 61, 12, 6],
  // UI
  'ui-button-small': [205, 401, 18, 17],
  'ui-button-wide': [224, 396, 40, 22],
  'ui-panel': [265, 396, 47, 33],
});

/**
 * Спрайты товаров: id товара (game/data/products.js) -> [x, y, w, h] в атласе.
 * Порядок слева направо, верхний ряд, затем нижний.
 */
export const GOODS_SPRITES = Object.freeze({
  // верхний ряд
  bread: [1, 7, 16, 20],
  rice: [18, 8, 14, 19],
  butter: [36, 12, 10, 15],
  salt: [53, 9, 9, 18],
  'baking-soda': [67, 10, 12, 17],
  'pearl-barley': [83, 7, 12, 20],
  mayonnaise: [100, 10, 10, 17],
  'apple-juice': [117, 7, 7, 20],
  'tuna-pate': [131, 15, 12, 12],
  eggs: [149, 8, 7, 19],
  'corn-flakes': [162, 8, 14, 19],
  // нижний ряд
  buckwheat: [2, 29, 14, 19],
  pasta: [18, 29, 14, 19],
  'sunflower-oil': [36, 28, 10, 20],
  sugar: [50, 34, 14, 14],
  margarine: [66, 40, 14, 8],
  'egg-noodles': [83, 28, 12, 20],
  ketchup: [100, 31, 10, 17],
  'bbq-sauce': [117, 29, 7, 19],
  mustard: [133, 29, 7, 19],
  'honey-flakes': [146, 29, 14, 19],
  'chocolate-flakes': [162, 29, 14, 19],
});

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

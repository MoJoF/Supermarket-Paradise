// Рисует лист недостающих текстур client/assets/sprites/extra.png (этап 15б).
// Запуск: node tools/draw-extra-sprites.mjs
//
// ВРЕМЕННО: текстуры нарисованы Claude по решению пользователя (S15 п.4) — только цветами
// палитры atlas.png. Пользователь может заменить extra.png своим листом с теми же координатами
// (EXTRA_SPRITES в client/src/rendering/sprite-catalog.js — единственное место с координатами).
//
// Спрайты заданы текстом: одна буква — один пиксель, «.» — прозрачный. Буквы — цвета палитры ниже.
// Тротуар и асфальт — блоки 32×32 с детерминированным «шумом» (одинаковые при каждом запуске).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRA_SHEET_SIZE, EXTRA_SPRITES, SHEET_FILES } from '../client/src/rendering/sprite-catalog.js';
import { decodePng, encodePng, opaqueColors } from './png.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Палитра: только цвета, которые есть в atlas.png (проверяется ниже). */
const PALETTE = {
  O: '#595b7d', // тёмный контур
  W: '#7d7390', // стена
  G: '#8b8fb0',
  g: '#ada3b9',
  L: '#cbbfcf',
  l: '#e5d9e1',
  w: '#fff7f0', // белый
  B: '#a36637', // коричневый
  b: '#8d5931', // тёмно-коричневый
  d: '#815534',
  Y: '#ffe5ba', // светло-жёлтый
  R: '#f0abab', // розово-красный
  N: '#97c4aa', // зелёный
  U: '#97abd4', // голубой
  n: '#c8dcbe', // светло-зелёный (кнопки UI атласа)
  C: '#a0cac2',
  E: '#87afbb',
};

const ART = {
  // Дверь в тонкой стене, вид сбоку: косяки сверху и снизу, полотно, ручки с обеих сторон.
  door: [
    'OOOOOO',
    'OWWWWO',
    'ObBBbO',
    'ObBBbO',
    'ObBdbO',
    'ObBBbO',
    'ObBBbO',
    'YbBBbY',
    'YbBBbY',
    'ObBBbO',
    'ObBBbO',
    'ObBdbO',
    'ObBBbO',
    'ObBBbO',
    'OWWWWO',
    'OOOOOO',
  ],
  'road-dash-v': Array(12).fill('YY'),
  'road-dash-h': ['YYYYYYYYYYYY', 'YYYYYYYYYYYY'],
  'thief-mark': [
    '.OOOOOOO.',
    'ORRRRRRRO',
    'ORRwwwRRO',
    'ORRwwwRRO',
    'ORRwwwRRO',
    'ORRwwwRRO',
    'ORRRwRRRO',
    'ORRRRRRRO',
    'ORRwwwRRO',
    'ORRRRRRRO',
    '.OOOROOO.',
    '...ORO...',
    '....O....',
  ],
  'dirt-1': [
    '...bbbb.....',
    '.bbBBBBbb...',
    'bBBdBBBBBb..',
    'bBBBBBdBBBb.',
    '.bBBBBBBBb..',
    '..bbBBBbb.bb',
    '....bbb...bb',
    '............',
  ],
  'dirt-2': [
    '.....bbb....',
    '..bbbBBBbb..',
    '.bBBBBBdBBb.',
    'bBBdBBBBBBb.',
    'bBBBBBBBBb..',
    '.bbBBBBbb...',
    '...bbbb..bb.',
    '.........bb.',
  ],
  'dirt-3': [
    'bb..........',
    'bb..bbbbb...',
    '..bbBBBBBbb.',
    '.bBBBdBBBBBb',
    '.bBBBBBBdBBb',
    '..bBBBBBBBb.',
    '...bbbBBbb..',
    '......bb....',
  ],
  // Швабра на полу: ручка слева, головка и тряпичные пряди справа.
  'mop-floor': [
    '..............GG.wLwLw',
    '..............GgGwLwLw',
    '..............GgGLwLwL',
    'bBBBBBBBBBBBBBGgGwLwLw',
    'bbbbbbbbbbbbbbGgGLwLwL',
    '..............GgGwLwLw',
    '..............GgGLwLwL',
    '..............GG.wLwLw',
  ],
  // Швабра в руках (над головой): ручка вверх, головка и пряди снизу.
  'mop-held': [
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '....Bb....',
    '.GGGGGGGG.',
    'GggggggggG',
    'GGGGGGGGGG',
    'wLwLwLwLwL',
    'LwLwLwLwLw',
    'wLwLwLwLwL',
  ],
  'icon-coin': [
    '..bbbb..',
    '.bYYYYb.',
    'bYwYYYBb',
    'bYYYYYBb',
    'bYYYYYBb',
    'bYYYYBBb',
    '.bBBBBb.',
    '..bbbb..',
  ],
  'icon-calendar': [
    '.O....O.',
    'OOOOOOOO',
    'ORRRRRRO',
    'OwwwwwwO',
    'OwOwOwwO',
    'OwwwwwwO',
    'OwOwOwwO',
    'OOOOOOOO',
  ],
  'icon-clock': [
    '..OOOO..',
    '.OwwwwO.',
    'OwwOwwwO',
    'OwwOwwwO',
    'OwwOOOwO',
    'OwwwwwwO',
    '.OwwwwO.',
    '..OOOO..',
  ],
  'icon-star': [
    '....b....',
    '...bYb...',
    'bbbbYbbbb',
    'bYYYYYYYb',
    '.bYYYYYb.',
    '..bYYYb..',
    '.bYYbYYb.',
    '.bYb.bYb.',
    '.bb...bb.',
  ],
  'icon-info': [
    '..OOOO..',
    '.OUUUUO.',
    'OUUwwUUO',
    'OUUUUUUO',
    'OUUwwUUO',
    'OUUwwUUO',
    '.OUwwUO.',
    '..OOOO..',
  ],
  'icon-success': [
    '..OOOO..',
    '.ONNNNO.',
    'ONNNNONO',
    'ONONONNO',
    'ONNONNNO',
    'ONNNNNNO',
    '.ONNNNO.',
    '..OOOO..',
  ],
  'icon-warning': [
    '....O....',
    '...OYO...',
    '..OYOYO..',
    '..OYOYO..',
    '.OYYOYYO.',
    '.OYYYYYO.',
    'OYYYOYYYO',
    'OOOOOOOOO',
  ],
  // Кнопка паузы: светло-зелёная кнопка как ui-button-small атласа, две тёмные полоски.
  'pause-button': [
    '..WWWWWWWWWWWWWWWW..',
    '.WEnnnnnnnnnnnnnnEW.',
    'WEnnnnnnnnnnnnnnnnEW',
    'WEnnnnnnnnnnnnnnnnEW',
    'WCnnnnnnnnnnnnnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnOOnnnnOOnnnnEW',
    'WCnnnnnnnnnnnnnnnnEW',
    'WCnnnnnnnnnnnnnnnnEW',
    'WGCwwwwwwwwwwwwwwCGW',
    'WEGGGGGGGGGGGGGGGGEW',
    '.WECCCCCCCCCCCCCCEW.',
    '..WWWWWWWWWWWWWWWW..',
  ],
  'icon-error': [
    '..OOOO..',
    '.ORRRRO.',
    'ORORRORO',
    'ORROORRO',
    'ORROORRO',
    'ORORRORO',
    '.ORRRRO.',
    '..OOOO..',
  ],
  // Декор (этап 15в). Плакат «скидка %» на стене зала.
  'poster-sale': [
    'OOOOOOOOOOOO',
    'ORRRRRRRRRRO',
    'ORwwRRRRRwRO',
    'ORwwRRRRwRRO',
    'ORRRRRRwRRRO',
    'ORRRRRwRRRRO',
    'ORRRRwRRRRRO',
    'ORRRwRRRwwRO',
    'ORRwRRRRwwRO',
    'ORRRRRRRRRRO',
    'OllllllllllO',
    'OlGGGGGGGGlO',
    'OllllllllllO',
    'OOOOOOOOOOOO',
  ],
  // Плакат с яблоком.
  'poster-fruit': [
    'OOOOOOOOOOOO',
    'OYYYYYYYYYYO',
    'OYYYYYbNYYYO',
    'OYYYYbNNYYYO',
    'OYYRRbRRYYYO',
    'OYRRwRRRRYYO',
    'OYRwRRRRRYYO',
    'OYRRRRRRRYYO',
    'OYRRRRRRRYYO',
    'OYYRRRRRYYYO',
    'OYYYRRRYYYYO',
    'OYYYYYYYYYYO',
    'OYYYYYYYYYYO',
    'OOOOOOOOOOOO',
  ],
  // Вывеска-стойка (штендер) на тротуаре.
  sign: [
    '..OOOOOOOOOO..',
    '.OwwwwwwwwwwO.',
    '.OwRRwRRRwRwO.',
    '.OwwwwwwwwwwO.',
    '.OwOOOOOOOwwO.',
    '.OwwwwwwwwwwO.',
    '.OwOOOOOwwwwO.',
    '.OwwwwwwwwwwO.',
    '.OwNNNNwwwwwO.',
    '.OwwwwwwwwwwO.',
    '..OOOOOOOOOO..',
    '..bB......Bb..',
    '..bB......Bb..',
    '.bB........Bb.',
    '.bB........Bb.',
    '.bB........Bb.',
    'bB..........Bb',
    'bb..........bb',
  ],
  // Растение в горшке.
  plant: [
    '....N..N....',
    '...NC.NCN...',
    '..NCN.CNEN..',
    '.NCCNNCNCEN.',
    'NCNNCNNCNNEN',
    'NCCNECNNCNEN',
    '.NNCNNECNNE.',
    'NNCNNCNNCNEN',
    '.ENNCNNNCNE.',
    '..EENNNNEE..',
    '...EEEEEE...',
    '.OOOOOOOOOO.',
    '.ObBBBBBBbO.',
    '..OBBBBBBO..',
    '..ObBBBBbO..',
    '..ObBBBBbO..',
    '..ObBdBBbO..',
    '...ObBBbO...',
    '...ObbbbO...',
    '....OOOO....',
  ],
  // Уличный фонарь: плафон сверху, тонкий столб, основание.
  lamp: [
    '..OOOO..',
    '.OWWWWO.',
    'OWWWWWWO',
    'OYYYYYYO',
    'OYwwYYYO',
    'OYwYYYYO',
    'OYYYYYYO',
    '.OWWWWO.',
    '..OWWO..',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '...OW...',
    '..OWWO..',
    '.OWWWWO.',
    'OOOOOOOO',
  ],
};

/** Детерминированный генератор случайных чисел (LCG): лист одинаковый при каждом запуске. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Тротуар: 4 плиты 16×16 со швами и светлым краем, редкие крапинки. */
function sidewalk() {
  const rnd = random(15);
  const rows = [];
  for (let y = 0; y < 32; y += 1) {
    let row = '';
    for (let x = 0; x < 32; x += 1) {
      const sx = x % 16;
      const sy = y % 16;
      if (sx === 15 || sy === 15) row += 'G';
      else if (sx === 0 || sy === 0) row += 'l';
      else row += rnd() < 0.06 ? 'g' : 'L';
    }
    rows.push(row);
  }
  return rows;
}

/** Асфальт: тёмная основа с крапинками. */
function asphalt() {
  const rnd = random(42);
  const rows = [];
  for (let y = 0; y < 32; y += 1) {
    let row = '';
    for (let x = 0; x < 32; x += 1) {
      const r = rnd();
      row += r < 0.01 ? 'G' : r < 0.07 ? 'W' : 'O';
    }
    rows.push(row);
  }
  return rows;
}

ART.sidewalk = sidewalk();
ART.asphalt = asphalt();

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

// Палитра обязана совпадать с атласом пользователя.
const atlas = decodePng(readFileSync(resolve(ROOT, SHEET_FILES.atlas)));
const atlasColors = opaqueColors(atlas);
for (const [letter, color] of Object.entries(PALETTE)) {
  if (!atlasColors.has(color)) throw new Error(`Цвет ${letter} ${color} отсутствует в atlas.png`);
}

const { w, h } = EXTRA_SHEET_SIZE;
const rgba = new Uint8Array(w * h * 4);
for (const [id, rect] of Object.entries(EXTRA_SPRITES)) {
  const art = ART[id];
  if (!art) throw new Error(`Нет рисунка для ${id}`);
  const [x0, y0, rw, rh] = rect;
  if (art.length !== rh || art.some((row) => row.length !== rw)) throw new Error(`Размер рисунка ${id} не равен ${rw}×${rh}`);
  art.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      const color = PALETTE[ch];
      if (!color) throw new Error(`Неизвестная буква «${ch}» в ${id}`);
      const i = ((y0 + y) * w + x0 + x) * 4;
      rgba.set([...hex(color), 255], i);
    });
  });
}
for (const id of Object.keys(ART)) if (!EXTRA_SPRITES[id]) throw new Error(`Рисунок ${id} без координат в каталоге`);

const out = resolve(ROOT, SHEET_FILES.extra);
writeFileSync(out, encodePng(w, h, rgba));
console.log(`OK: ${out} (${w}×${h}, спрайтов: ${Object.keys(EXTRA_SPRITES).length})`);

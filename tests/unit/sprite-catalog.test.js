import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, opaqueColors } from '../../tools/png.mjs';
import { PRODUCTS, getProduct } from '../../client/src/game/data/products.js';
import {
  ATLAS_SPRITES,
  CHARACTER_SHEETS,
  EXTRA_SHEET_SIZE,
  EXTRA_SPRITES,
  GOODS_SPRITES,
  SHEET_FILES,
  characterFrame,
} from '../../client/src/rendering/sprite-catalog.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** Размер PNG из заголовка IHDR. */
function pngSize(relativePath) {
  const b = readFileSync(join(ROOT, relativePath));
  assert.equal(b.toString('ascii', 1, 4), 'PNG', relativePath);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

const overlaps = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

test('все файлы листов существуют и являются PNG', () => {
  for (const file of Object.values(SHEET_FILES)) pngSize(file);
});

test('спрайты атласа и товары лежат внутри картинки атласа', () => {
  const { w, h } = pngSize(SHEET_FILES.atlas);
  for (const [id, r] of Object.entries(ATLAS_SPRITES)) {
    assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= w && r[1] + r[3] <= h, id);
    assert.ok(r[2] > 0 && r[3] > 0, id);
  }
  for (const r of Object.values(GOODS_SPRITES)) assert.ok(r[0] + r[2] <= w && r[1] + r[3] <= h);
});

test('спрайты атласа и товары не пересекаются между собой', () => {
  const all = [
    ...Object.entries(ATLAS_SPRITES),
    ...Object.entries(GOODS_SPRITES).map(([id, r]) => [`goods-${id}`, r]),
  ];
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      assert.equal(overlaps(all[i][1], all[j][1]), false, `${all[i][0]} x ${all[j][0]}`);
    }
  }
});

test('товаров 22, у каждого есть спрайт, и наоборот', () => {
  assert.equal(PRODUCTS.length, 22);
  assert.equal(Object.keys(GOODS_SPRITES).length, 22);
  for (const product of PRODUCTS) assert.ok(GOODS_SPRITES[product.id], product.id);
  for (const id of Object.keys(GOODS_SPRITES)) assert.ok(getProduct(id), id);
});

test('названия товаров утверждены пользователем и стоят в порядке текстуры', () => {
  assert.deepEqual(
    PRODUCTS.slice(0, 11).map((p) => p.name),
    ['Хлеб', 'Рис', 'Масло сливочное', 'Соль', 'Сода', 'Перловая крупа', 'Майонез',
      'Яблочный сок', 'Паштет из тунца', 'Яйца', 'Хлопья кукурузные'],
  );
  assert.deepEqual(
    PRODUCTS.slice(11).map((p) => p.name),
    ['Гречка', 'Макароны', 'Подсолнечное масло', 'Сахар', 'Маргарин', 'Яичная лапша',
      'Кетчуп', 'Соус барбекю', 'Горчица', 'Медовые хлопья', 'Шоколадные хлопья'],
  );
});

test('идентификаторы товаров уникальны, в kebab-case, без дублей названий', () => {
  const ids = PRODUCTS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(PRODUCTS.map((p) => p.name)).size, PRODUCTS.length);
  for (const id of ids) assert.match(id, /^[a-z]+(-[a-z]+)*$/);
});

test('у товара только поля: id, название, категория, закупочная цена', () => {
  for (const product of PRODUCTS) {
    assert.deepEqual(Object.keys(product).sort(), ['category', 'id', 'name', 'purchasePriceCents']);
  }
});

test('размеры листов персонажей соответствуют сетке 5 персонажей × 3 направления × 3 кадра', () => {
  for (const sheet of Object.values(CHARACTER_SHEETS)) {
    const file = Object.entries(SHEET_FILES).find(([key]) => key === sheet.asset)[1];
    const { w, h } = pngSize(file);
    assert.equal(w, sheet.frameW * 3, file);
    assert.equal(h, sheet.frameH * 3 * sheet.count, file);
  }
});

test('кадр персонажа: координаты и зеркалирование', () => {
  const down = characterFrame({ sheet: 'male', index: 0 }, 'down', 1);
  assert.deepEqual(down, { asset: 'maleWalk', sx: 14, sy: 0, sw: 14, sh: 22, flip: false });

  const left = characterFrame({ sheet: 'male', index: 1 }, 'left', 2);
  assert.deepEqual(left, { asset: 'maleWalk', sx: 28, sy: (1 * 3 + 1) * 22, sw: 14, sh: 22, flip: false });

  const right = characterFrame({ sheet: 'male', index: 1 }, 'right', 2);
  assert.equal(right.sy, left.sy); // вправо — та же строка, что влево, но зеркально
  assert.equal(right.flip, true);

  const up = characterFrame({ sheet: 'female', index: 4 }, 'up', 0);
  assert.deepEqual(up, { asset: 'femaleWalk', sx: 0, sy: (4 * 3 + 2) * 27, sw: 16, sh: 27, flip: false });
});

test('кадр персонажа: некорректные аргументы отвергаются', () => {
  assert.throws(() => characterFrame({ sheet: 'robot', index: 0 }, 'down', 0));
  assert.throws(() => characterFrame({ sheet: 'male', index: 5 }, 'down', 0));
  assert.throws(() => characterFrame({ sheet: 'male', index: -1 }, 'down', 0));
  assert.throws(() => characterFrame({ sheet: 'male', index: 0 }, 'diagonal', 0));
  assert.throws(() => characterFrame({ sheet: 'male', index: 0 }, 'down', 3));
});

test('последний кадр последнего персонажа не выходит за лист', () => {
  for (const [name, sheet] of Object.entries(CHARACTER_SHEETS)) {
    const f = characterFrame({ sheet: name, index: sheet.count - 1 }, 'up', 2);
    const { w, h } = pngSize(SHEET_FILES[sheet.asset]);
    assert.equal(f.sx + f.sw, w);
    assert.equal(f.sy + f.sh, h);
  }
});

test('лист extra.png (15б): размер, спрайты внутри листа, не пересекаются, не пустые', () => {
  const sheet = decodePng(readFileSync(join(ROOT, SHEET_FILES.extra)));
  assert.deepEqual({ w: sheet.w, h: sheet.h }, EXTRA_SHEET_SIZE);
  const all = Object.entries(EXTRA_SPRITES);
  for (const [id, r] of all) {
    assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= sheet.w && r[1] + r[3] <= sheet.h, id);
    assert.ok(opaqueColors(sheet, r).size > 0, `${id} пустой`);
  }
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) assert.equal(overlaps(all[i][1], all[j][1]), false, `${all[i][0]} x ${all[j][0]}`);
  }
  for (const id of ['sidewalk', 'asphalt']) assert.deepEqual(EXTRA_SPRITES[id].slice(2), [32, 32], `${id} — блок 2×2 тайла`);
  for (const type of ['info', 'success', 'warning', 'error']) assert.ok(EXTRA_SPRITES[`icon-${type}`], type);
});

test('лист extra.png нарисован только цветами палитры atlas.png', () => {
  const atlasColors = opaqueColors(decodePng(readFileSync(join(ROOT, SHEET_FILES.atlas))));
  const extraColors = opaqueColors(decodePng(readFileSync(join(ROOT, SHEET_FILES.extra))));
  for (const color of extraColors) assert.ok(atlasColors.has(color), color);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ATLAS_SPRITES,
  CHARACTER_SHEETS,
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
  for (const r of GOODS_SPRITES) assert.ok(r[0] + r[2] <= w && r[1] + r[3] <= h);
});

test('спрайты атласа и товары не пересекаются между собой', () => {
  const all = [
    ...Object.entries(ATLAS_SPRITES),
    ...GOODS_SPRITES.map((r, i) => [`goods-${i + 1}`, r]),
  ];
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      assert.equal(overlaps(all[i][1], all[j][1]), false, `${all[i][0]} x ${all[j][0]}`);
    }
  }
});

test('товаров 22', () => {
  assert.equal(GOODS_SPRITES.length, 22);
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

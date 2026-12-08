// Новогоднее обновление (НГ-4а): во вкладке «Заказ» слева — меню категорий, пока одна — «Продукты».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, PRODUCTS } from '../../client/src/game/data/products.js';
import { Game } from '../../client/src/game/game.js';

// Панель трогает window и document (html.js) — для теста хватит заглушек.
globalThis.window ??= { addEventListener() {} };
globalThis.document ??= { activeElement: null };
const { OrderPanel, orderCategories } = await import('../../client/src/ui/order-panel.js');

function fakeRoot() {
  const listeners = {};
  return {
    innerHTML: '',
    listeners,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}

/** Нажать кнопку панели с data-action и data-id. */
async function click(root, action, id) {
  const button = { dataset: { action, id } };
  await root.listeners.click({ target: { closest: (s) => (s === 'button[data-action]' ? button : null) } });
}

test('категория товаров «Продукты» (было «Обычные товары»), в ней все текущие товары', () => {
  assert.equal(CATEGORIES.regular.name, 'Продукты');
  assert.deepEqual(orderCategories(), [{ id: 'regular', name: 'Продукты' }]);
  assert.equal(PRODUCTS.filter((p) => p.category === 'regular').length, PRODUCTS.length);
});

test('«Заказ»: слева меню категорий (выбрана первая), справа — все товары категории', () => {
  const root = fakeRoot();
  const panel = new OrderPanel(root);
  panel.update(new Game());
  const html = root.innerHTML;
  assert.ok(html.indexOf('class="order-categories"') < html.indexOf('order-table'));
  assert.match(html, /<button type="button" class="order-category active" data-action="category" data-id="regular" aria-pressed="true">Продукты<\/button>/);
  for (const p of PRODUCTS) assert.ok(html.includes(`data-have="${p.id}"`), p.id);
});

test('«Заказ»: выбор категории перерисовывает панель, корзина сохраняется', async () => {
  const root = fakeRoot();
  const panel = new OrderPanel(root);
  const game = new Game();
  panel.update(game);
  await click(root, 'more', 'bread');
  await click(root, 'category', 'regular');
  assert.equal(panel.category, 'regular');
  assert.equal(panel.cart.get('bread'), 1);
  root.innerHTML = '';
  panel.update(game);
  assert.match(root.innerHTML, /Итого: 1 кор\./);
  // Неизвестная категория (например, из старой версии) — снова первая.
  panel.category = 'missing';
  panel.renderedKey = '';
  panel.update(game);
  assert.equal(panel.category, 'regular');
});

// Каталог товаров. Названия утверждены пользователем 2026-12-07 (по файлу «Товары 1.png»).
//
// Категория: все 22 товара продаются на обычных и настенных стеллажах (решение пользователя 2026-12-07).
// Категория — она же раздел меню во вкладке «Заказ» (НГ-4а 2026-12-08): `regular` называется «Продукты»
// (было «Обычные товары»; id прежний — сохранения не затронуты). Новая категория появится в меню сама.
// Начальные закупочные цены за единицу придуманы по поручению пользователя («придумай сам»),
// в центах, чтобы не было ошибок округления. Цена меняется по формуле docs/04 — этап 7.
// Размеры товаров и розничные цены не заданы. Спрайты — rendering/sprite-catalog.js под теми же id.

/** Категории товаров и стеллажи, на которых их можно продавать. */
export const CATEGORIES = Object.freeze({
  regular: { name: 'Продукты', equipment: ['shelf-small', 'wall-shelf'] },
});

/**
 * @typedef {object} Product
 * @property {string} id  постоянный идентификатор
 * @property {string} name  название для игрока
 * @property {string} category  id из CATEGORIES
 * @property {number} purchasePriceCents  начальная закупочная цена за единицу, центы
 */

const p = (id, name, purchasePriceCents) => ({ id, name, category: 'regular', purchasePriceCents });

/** @type {readonly Product[]} В порядке расположения на текстуре: верхний ряд, затем нижний. */
export const PRODUCTS = Object.freeze([
  // верхний ряд
  p('bread', 'Хлеб', 100),
  p('rice', 'Рис', 150),
  p('butter', 'Масло сливочное', 250),
  p('salt', 'Соль', 50),
  p('baking-soda', 'Сода', 80),
  p('pearl-barley', 'Перловая крупа', 100),
  p('mayonnaise', 'Майонез', 180),
  p('apple-juice', 'Яблочный сок', 160),
  p('tuna-pate', 'Паштет из тунца', 220),
  p('eggs', 'Яйца', 200),
  p('corn-flakes', 'Хлопья кукурузные', 240),
  // нижний ряд
  p('buckwheat', 'Гречка', 140),
  p('pasta', 'Макароны', 120),
  p('sunflower-oil', 'Подсолнечное масло', 260),
  p('sugar', 'Сахар', 110),
  p('margarine', 'Маргарин', 130),
  p('egg-noodles', 'Яичная лапша', 150),
  p('ketchup', 'Кетчуп', 170),
  p('bbq-sauce', 'Соус барбекю', 210),
  p('mustard', 'Горчица', 120),
  p('honey-flakes', 'Медовые хлопья', 280),
  p('chocolate-flakes', 'Шоколадные хлопья', 300),
]);

const BY_ID = new Map(PRODUCTS.map((product) => [product.id, product]));

/** @returns {Product | undefined} */
export function getProduct(id) {
  return BY_ID.get(id);
}

/** Можно ли продавать товар на оборудовании этого типа. */
export function canSellOn(productId, equipmentType) {
  const product = getProduct(productId);
  return Boolean(product) && CATEGORIES[product.category].equipment.includes(equipmentType);
}

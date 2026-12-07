// Каталог товаров. Источник: названия утверждены пользователем 2026-12-07 (по файлу «Товары 1.png»).
//
// ВНИМАНИЕ: категории, закупочные и розничные цены, размеры и совместимость со стеллажами
// в docs НЕ ОПРЕДЕЛЕНЫ (docs/15 §3.1, §7.1) и здесь намеренно не заданы.
// Спрайты товаров лежат в rendering/sprite-catalog.js под теми же id.

/**
 * @typedef {object} Product
 * @property {string} id  постоянный идентификатор
 * @property {string} name  название для игрока
 */

/** @type {readonly Product[]} В порядке расположения на текстуре: верхний ряд, затем нижний. */
export const PRODUCTS = Object.freeze([
  // верхний ряд
  { id: 'bread', name: 'Хлеб' },
  { id: 'rice', name: 'Рис' },
  { id: 'butter', name: 'Масло сливочное' },
  { id: 'salt', name: 'Соль' },
  { id: 'baking-soda', name: 'Сода' },
  { id: 'pearl-barley', name: 'Перловая крупа' },
  { id: 'mayonnaise', name: 'Майонез' },
  { id: 'apple-juice', name: 'Яблочный сок' },
  { id: 'tuna-pate', name: 'Паштет из тунца' },
  { id: 'eggs', name: 'Яйца' },
  { id: 'corn-flakes', name: 'Хлопья кукурузные' },
  // нижний ряд
  { id: 'buckwheat', name: 'Гречка' },
  { id: 'pasta', name: 'Макароны' },
  { id: 'sunflower-oil', name: 'Подсолнечное масло' },
  { id: 'sugar', name: 'Сахар' },
  { id: 'margarine', name: 'Маргарин' },
  { id: 'egg-noodles', name: 'Яичная лапша' },
  { id: 'ketchup', name: 'Кетчуп' },
  { id: 'bbq-sauce', name: 'Соус барбекю' },
  { id: 'mustard', name: 'Горчица' },
  { id: 'honey-flakes', name: 'Медовые хлопья' },
  { id: 'chocolate-flakes', name: 'Шоколадные хлопья' },
]);

const BY_ID = new Map(PRODUCTS.map((product) => [product.id, product]));

/** @returns {Product | undefined} */
export function getProduct(id) {
  return BY_ID.get(id);
}

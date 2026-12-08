// Изменения состояния (этап 14б, docs/03 §9 «delta updates»): сервер шлёт не всё состояние, а разницу
// с прошлым. Работает с обычными данными JSON (после pack из net-state.js) — и на сервере, и в браузере.
//
// Узел изменения — один из:
//   { $v: значение }                        — заменить целиком;
//   { $o: { ключ: узел }, $x?: [ключи] }    — объект: изменённые ключи и удалённые ($x);
//   { $a: [[индекс, узел], …] }             — массив той же длины: изменённые элементы.
// Нет изменений — undefined.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Разница между прошлым и новым состоянием.
 * @param {unknown} before
 * @param {unknown} after
 * @returns {object | undefined}
 */
export function diff(before, after) {
  if (before === after) return undefined;
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    const changes = [];
    for (let i = 0; i < after.length; i += 1) {
      const d = diff(before[i], after[i]);
      if (d !== undefined) changes.push([i, d]);
    }
    return changes.length > 0 ? { $a: changes } : undefined;
  }
  if (isObject(before) && isObject(after)) {
    let changed = null;
    let removed = null;
    for (const key of Object.keys(after)) {
      const d = Object.hasOwn(before, key) ? diff(before[key], after[key]) : { $v: after[key] };
      if (d !== undefined) (changed ??= {})[key] = d;
    }
    for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) (removed ??= []).push(key);
    if (!changed && !removed) return undefined;
    const node = { $o: changed ?? {} };
    if (removed) node.$x = removed;
    return node;
  }
  return { $v: after };
}

/**
 * Применить изменение к прошлому состоянию. Прошлое меняется на месте (клиент держит одну копию).
 * @returns {unknown} новое состояние
 */
export function patch(before, node) {
  if (node === undefined) return before;
  if (Object.hasOwn(node, '$v')) return node.$v;
  if (node.$a) {
    if (!Array.isArray(before)) throw new Error('Изменение массива для не-массива');
    for (const [i, d] of node.$a) before[i] = patch(before[i], d);
    return before;
  }
  if (node.$o) {
    if (!isObject(before)) throw new Error('Изменение объекта для не-объекта');
    for (const [key, d] of Object.entries(node.$o)) {
      if (key === '__proto__') continue; // защита от подмены прототипа
      before[key] = patch(before[key], d);
    }
    for (const key of node.$x ?? []) delete before[key];
    return before;
  }
  throw new Error('Неверное изменение состояния');
}

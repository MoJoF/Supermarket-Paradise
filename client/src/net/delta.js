// Изменения состояния (этап 14б, docs/03 §9 «delta updates»): сервер шлёт не всё состояние, а разницу
// с прошлым. Работает с обычными данными JSON (после pack из net-state.js) — и на сервере, и в браузере.
//
// Узел изменения — один из:
//   { $v: значение }                        — заменить целиком;
//   { $o: { ключ: узел }, $x?: [ключи] }    — объект: изменённые ключи и удалённые ($x);
//   { $a: [[индекс, узел], …] }             — массив той же длины: изменённые элементы;
//   { $k: [[id, узел], …], $d?: [id, …], $ids?: [id, …] }
//                                           — массив объектов с разными строковыми id, состав или порядок
//                                             которых изменился (покупатели пришли и ушли): изменения по id,
//                                             $d — удалённые, новые ($v) — в конец по порядку $k; если порядок
//                                             другой — $ids, новый порядок целиком (этап 16б: раньше такой
//                                             массив уходил целиком — при 100 покупателях 23 КБ 10 раз в секунду).
// Нет изменений — undefined.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** id элементов массива, если все элементы — объекты с разными строковыми id; иначе null. */
function idsOf(list) {
  const ids = [];
  const seen = new Set();
  for (const item of list) {
    if (!isObject(item) || typeof item.id !== 'string' || seen.has(item.id)) return null;
    seen.add(item.id);
    ids.push(item.id);
  }
  return ids;
}

const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Разница между прошлым и новым состоянием.
 * @param {unknown} before
 * @param {unknown} after
 * @returns {object | undefined}
 */
export function diff(before, after) {
  if (before === after) return undefined;
  if (Array.isArray(before) && Array.isArray(after)) {
    const beforeIds = idsOf(before);
    const afterIds = beforeIds && after.length > 0 ? idsOf(after) : null;
    if (beforeIds && afterIds && !sameList(beforeIds, afterIds)) {
      const old = new Map(before.map((item) => [item.id, item]));
      const now = new Set(afterIds);
      const changes = [];
      for (const item of after) {
        const d = old.has(item.id) ? diff(old.get(item.id), item) : { $v: item };
        if (d !== undefined) changes.push([item.id, d]);
      }
      const removed = beforeIds.filter((id) => !now.has(id));
      const node = { $k: changes };
      if (removed.length) node.$d = removed;
      // Оставшиеся в прежнем порядке, новые — в конце: порядок восстанавливается без $ids.
      const kept = beforeIds.filter((id) => now.has(id));
      const added = afterIds.filter((id) => !old.has(id));
      if (!sameList([...kept, ...added], afterIds)) node.$ids = afterIds;
      return node;
    }
  }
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
  if (node.$k) {
    if (!Array.isArray(before)) throw new Error('Изменение массива для не-массива');
    const byId = new Map(before.map((item) => [item.id, item]));
    for (const id of node.$d ?? []) byId.delete(id);
    for (const [id, d] of node.$k) byId.set(id, patch(byId.get(id), d));
    // Без $ids: Map хранит порядок вставки — прежние (без удалённых), затем новые по порядку $k.
    const order = node.$ids ?? [...byId.keys()];
    return order.map((id) => {
      if (!byId.has(id)) throw new Error('Неверное изменение состояния');
      return byId.get(id);
    });
  }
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

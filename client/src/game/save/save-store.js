// Хранилище сохранения магазина в браузере (этап 13, docs/11 §2, §4, §15–16).
//
// Решения пользователя 2026-12-07 (S13): один магазин; автосохранение — в конце дня, раз в 30 с, при скрытии
// и закрытии вкладки. Настройки устройства хранятся отдельно (settings-store.js).
//
//   main      — основное сохранение;
//   backup.1…3 — резервные копии на начало трёх последних дней: в начале нового дня (конец прошлого) старые
//               сдвигаются, backup.1 — копия только что записанного основного. Повреждено основное — теряется
//               не больше текущего дня.
// Запись: { format, savedAt, day, balanceCents, checksum, data }. Контрольная сумма ловит обрезанную или
// испорченную запись. Загрузка: основное → резервные по порядку; первое целое и проверенное — загружается
// (docs/11 §15: «последний доступный целый источник»).

import { SAVE_VERSION, SaveError, restoreGame, serializeGame } from './save-format.js';

export const SAVE_KEYS = Object.freeze({
  main: 'supermarket-paradise.save.main',
  backups: ['supermarket-paradise.save.backup.1', 'supermarket-paradise.save.backup.2', 'supermarket-paradise.save.backup.3'],
});

/** Интервал автосохранения, мс (S13-2). */
export const AUTOSAVE_INTERVAL_MS = 30_000;

/** Контрольная сумма строки: FNV-1a, 32 бита. */
export function checksum(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Переводит данные старой версии в текущую (docs/11 §16). Пока версия одна. */
export function migrate(data) {
  if (data?.version === SAVE_VERSION) return data;
  throw new SaveError(`Сохранение версии ${data?.version} не поддерживается`);
}

/** Запись хранилища → данные; ошибка — SaveError. */
export function parseRecord(text) {
  if (!text) throw new SaveError('Пусто');
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new SaveError('Запись повреждена');
  }
  if (!record || typeof record.data !== 'object') throw new SaveError('Нет данных');
  if (checksum(JSON.stringify(record.data)) !== record.checksum) throw new SaveError('Контрольная сумма не совпадает');
  return migrate(record.data);
}

/** Запись для хранилища. */
export function makeRecord(game, now = Date.now()) {
  const data = serializeGame(game);
  return JSON.stringify({
    format: 'supermarket-paradise-save',
    savedAt: now,
    day: game.day.day,
    balanceCents: game.ledger.balanceCents,
    checksum: checksum(JSON.stringify(data)),
    data,
  });
}

/**
 * Сохраняет магазин. rotate — начало нового дня: резервные копии сдвигаются, backup.1 — это сохранение.
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function writeSave(storage, game, { rotate = false, now } = {}) {
  if (!storage) return { ok: false, reason: 'Хранилище браузера недоступно' };
  try {
    const record = makeRecord(game, now);
    storage.setItem(SAVE_KEYS.main, record);
    if (rotate) {
      const keys = SAVE_KEYS.backups;
      for (let i = keys.length - 1; i > 0; i -= 1) {
        const previous = storage.getItem(keys[i - 1]);
        if (previous) storage.setItem(keys[i], previous);
      }
      storage.setItem(keys[0], record);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error?.name === 'QuotaExceededError' ? 'Не хватает места в браузере' : String(error?.message ?? error) };
  }
}

/**
 * Загружает магазин: основное сохранение, при повреждении — резервные по порядку.
 * @returns {{ game: import('../game.js').Game, source: 'main' | 'backup', backupIndex?: number, problems: string[] } | { game: null, problems: string[], empty: boolean }}
 */
export function readSave(storage) {
  const problems = [];
  if (!storage) return { game: null, problems: ['Хранилище браузера недоступно'], empty: true };
  const keys = [SAVE_KEYS.main, ...SAVE_KEYS.backups];
  let any = false;
  for (let i = 0; i < keys.length; i += 1) {
    const text = storage.getItem(keys[i]);
    if (!text) continue;
    any = true;
    try {
      const game = restoreGame(parseRecord(text));
      return i === 0 ? { game, source: 'main', problems } : { game, source: 'backup', backupIndex: i, problems };
    } catch (error) {
      problems.push(`${i === 0 ? 'Основное сохранение' : `Резервная копия ${i}`}: ${error.message}`);
    }
  }
  return { game: null, problems, empty: !any };
}

/** Краткие сведения для главного меню без полной загрузки: день, баланс, время сохранения. */
export function saveSummary(storage) {
  const text = storage?.getItem(SAVE_KEYS.main) ?? storage?.getItem(SAVE_KEYS.backups[0]);
  if (!text) return null;
  try {
    const record = JSON.parse(text);
    return { day: record.day, balanceCents: record.balanceCents, savedAt: record.savedAt, defeat: Boolean(record.data?.defeat) };
  } catch {
    return { day: null, balanceCents: null, savedAt: null, defeat: false };
  }
}

/** Есть ли сохранённый магазин (основное или резервное). */
export function hasSave(storage) {
  if (!storage) return false;
  return [SAVE_KEYS.main, ...SAVE_KEYS.backups].some((key) => storage.getItem(key));
}

/** Удаляет магазин целиком: основное и резервные (docs/12 §8: вместе с достижениями и статистикой). */
export function deleteSave(storage) {
  if (!storage) return;
  for (const key of [SAVE_KEYS.main, ...SAVE_KEYS.backups]) storage.removeItem(key);
}

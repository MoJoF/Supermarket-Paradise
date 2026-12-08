// Серверные снимки магазинов (этап 14г, docs/11 §9–12, BACKUP_POLICY §6–11, ADR-006: JSON-файлы на диске).
//
// Магазин Host — папка по хешу его токена (SHA-256; сам токен на диск не пишется):
//   snapshot-1.json … snapshot-3.json — последние снимки, 1 — новейший (S14г-2). Формат — как у локального
//     сохранения (save-store.js: версия, время записи, контрольная сумма, данные), так что проверка одна и та же.
//   room.json — комната: код, никнейм Host, видимость, хеш пароля, «Принимать новых», прежние игроки, чат,
//     open (комната открыта — после перезапуска её надо поднять) и closedAt.
// diagnostics/ — состояние комнаты, упавшей с критической ошибкой (ERROR_HANDLING §8): не в снимки.
//
// Запись — во временный файл и переименованием: обрыв посреди записи не портит прежний снимок. Записи одного
// магазина идут по очереди. Чтение — новейший целый снимок; повреждённый пропускается (docs/11 §11, BACKUP_POLICY §11).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { restoreGame } from '../client/src/game/save/save-format.js';
import { parseRecord } from '../client/src/game/save/save-store.js';
import { SNAPSHOT_KEEP, SNAPSHOT_KEEP_DAYS } from '../client/src/net/protocol.js';

/** Хеш токена игрока: по нему сервер узнаёт Host и прежних игроков, не храня сам токен. */
export function hashToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

const HASH = /^[0-9a-f]{64}$/;
const snapshotName = (i) => `snapshot-${i}.json`;
const DAY_MS = 24 * 3600 * 1000;

export class ShopStore {
  /**
   * @param {string} dir  папка данных сервера
   * @param {{ log?: (text: string) => void, keep?: number }} [options]
   */
  constructor(dir, { log = () => {}, keep = SNAPSHOT_KEEP } = {}) {
    this.dir = dir;
    this.log = log;
    this.keep = keep;
    this.shops = join(dir, 'shops');
    this.diagnostics = join(dir, 'diagnostics');
    mkdirSync(this.shops, { recursive: true });
    /** Очередь записей по магазину: следующая начинается после предыдущей. */
    this.queues = new Map();
  }

  #shopDir(hash) {
    if (!HASH.test(hash)) throw new Error('Неверный хеш магазина');
    return join(this.shops, hash);
  }

  /**
   * Записать снимок и/или комнату магазина. Снимки сдвигаются: 1 → 2 → 3, самый старый удаляется.
   * @param {string} hash
   * @param {{ record?: string | null, meta?: object | null }} what  record — готовая запись (makeRecord)
   * @returns {Promise<boolean>} записано
   */
  save(hash, { record = null, meta = null }) {
    const dir = this.#shopDir(hash);
    const previous = this.queues.get(hash) ?? Promise.resolve();
    const task = previous.then(async () => {
      try {
        await mkdir(dir, { recursive: true });
        if (record !== null) {
          const tmp = join(dir, 'snapshot.tmp');
          await writeFile(tmp, record, 'utf8');
          await rm(join(dir, snapshotName(this.keep)), { force: true });
          for (let i = this.keep - 1; i >= 1; i -= 1) {
            const from = join(dir, snapshotName(i));
            if (existsSync(from)) await rename(from, join(dir, snapshotName(i + 1)));
          }
          await rename(tmp, join(dir, snapshotName(1)));
        }
        if (meta !== null) {
          const tmp = join(dir, 'room.tmp');
          await writeFile(tmp, JSON.stringify(meta), 'utf8');
          await rename(tmp, join(dir, 'room.json'));
        }
        return true;
      } catch (error) {
        this.log(`Снимок магазина не записан: ${error.message}`);
        return false;
      }
    });
    this.queues.set(hash, task);
    task.then(() => {
      if (this.queues.get(hash) === task) this.queues.delete(hash);
    });
    return task;
  }

  /** Дождаться всех начатых записей (перед остановкой сервера). */
  flush() {
    return Promise.all([...this.queues.values()]);
  }

  /**
   * Новейший целый снимок: контрольная сумма и полная проверка restoreGame (docs/11 §15).
   * @returns {{ data: object, savedAt: number, index: number } | null}
   */
  readSnapshot(hash) {
    const dir = this.#shopDir(hash);
    for (let i = 1; i <= this.keep; i += 1) {
      const file = join(dir, snapshotName(i));
      if (!existsSync(file)) continue;
      try {
        const text = readFileSync(file, 'utf8');
        const data = parseRecord(text);
        restoreGame(data);
        const savedAt = JSON.parse(text).savedAt;
        if (!Number.isFinite(savedAt)) throw new Error('Нет времени записи');
        return { data, savedAt, index: i };
      } catch (error) {
        this.log(`Снимок ${hash.slice(0, 8)}/${snapshotName(i)} повреждён: ${error.message}`);
      }
    }
    return null;
  }

  /** Комната магазина (room.json) или null. */
  readMeta(hash) {
    const file = join(this.#shopDir(hash), 'room.json');
    if (!existsSync(file)) return null;
    try {
      const meta = JSON.parse(readFileSync(file, 'utf8'));
      return meta && typeof meta === 'object' ? meta : null;
    } catch (error) {
      this.log(`Комната магазина ${hash.slice(0, 8)} повреждена: ${error.message}`);
      return null;
    }
  }

  /** Магазины, чьи комнаты были открыты при остановке или падении сервера. */
  openShops() {
    const list = [];
    for (const hash of readdirSync(this.shops)) {
      if (!HASH.test(hash)) continue;
      const meta = this.readMeta(hash);
      if (meta?.open === true) list.push({ hash, meta });
    }
    return list;
  }

  /**
   * Удалить магазины, закрытые дольше SNAPSHOT_KEEP_DAYS назад, и старую диагностику (S14г-2).
   * Открытые не трогаются. Без room.json — по времени изменения папки.
   * @returns {number} сколько магазинов удалено
   */
  cleanup(now = Date.now(), days = SNAPSHOT_KEEP_DAYS) {
    const limit = now - days * DAY_MS;
    let removed = 0;
    for (const hash of readdirSync(this.shops)) {
      if (!HASH.test(hash) || this.queues.has(hash)) continue;
      const dir = join(this.shops, hash);
      const meta = this.readMeta(hash);
      if (meta?.open === true) continue;
      const closedAt = Number.isFinite(meta?.closedAt) ? meta.closedAt : statSync(dir).mtimeMs;
      if (closedAt < limit) {
        rmSync(dir, { recursive: true, force: true });
        removed += 1;
      }
    }
    if (existsSync(this.diagnostics)) {
      for (const name of readdirSync(this.diagnostics)) {
        const file = join(this.diagnostics, name);
        if (statSync(file).mtimeMs < limit) rmSync(file, { force: true });
      }
    }
    return removed;
  }

  /**
   * Диагностика упавшей комнаты: текст ошибки и всё, что удалось снять с состояния. Не снимок — для разбора.
   * @returns {string | null} путь к файлу
   */
  writeDiagnostic(code, info, now = Date.now()) {
    try {
      mkdirSync(this.diagnostics, { recursive: true });
      const file = join(this.diagnostics, `${new Date(now).toISOString().replace(/[:.]/g, '-')}-${code}.json`);
      writeFileSync(file, JSON.stringify(info), 'utf8');
      return file;
    } catch (error) {
      this.log(`Диагностика не записана: ${error.message}`);
      return null;
    }
  }
}

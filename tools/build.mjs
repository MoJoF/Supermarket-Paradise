// Production-сборка (этап 17а; решения пользователя S17-2а, S17а-1а, S17а-2а 2026-12-08).
//
// Без сборщика и новых зависимостей: в dist/ копируются только файлы из списка кэша service worker
// (PRECACHE) — tools, tests, docs, process, server и исходные картинки в сборку не попадают.
//   - версия = хеш содержимого файлов (8 знаков): изменился любой файл — новая версия кэша, ручной подъём не нужен;
//   - dist/service-worker.js: CACHE_NAME = supermarket-paradise-<версия>, RELEASE = true («сначала кэш»);
//   - dist/client/src/core/build-info.js: release: true, version — отладочные параметры адреса выключены.
// Проверки: каждый файл кэша существует; каждый модуль client/src есть в кэше; каждый import ведёт на файл
// из кэша. Ошибка — сборка останавливается с понятным сообщением.
//
//   npm run build                 — в dist/
//   node tools/build.mjs --out <папка>
//   npm run build:pages           — для Cloudflare Pages: адрес сервера wss://market.aurora-friend.store (17д)
//   node tools/build.mjs --server wss://… — адрес игрового сервера в build-info.js (и в версии)

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SW_FILE = 'service-worker.js';
const BUILD_INFO = 'client/src/core/build-info.js';

export class BuildError extends Error {}

/** Список кэша из service-worker.js: пути без './'; './' (корень) пропускается. */
export function precacheList(swSource) {
  const block = /const PRECACHE = \[([\s\S]*?)\];/.exec(swSource);
  if (!block) throw new BuildError(`${SW_FILE}: не найден список PRECACHE`);
  return [...block[1].matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
}

function listFiles(root, dir) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const rel = posix.join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) out.push(...listFiles(root, rel));
    else out.push(rel);
  }
  return out;
}

/** Статические import / export … from с относительным путём (import() в комментариях JSDoc не считаются). */
function relativeImports(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1] ?? m[2]);
}

/** Проверки состава: ошибки — массив строк. */
export function checkFiles(root, files) {
  const errors = [];
  const set = new Set(files);
  for (const file of files) if (!existsSync(join(root, file))) errors.push(`нет файла из кэша: ${file}`);
  for (const file of listFiles(root, 'client/src')) if (!set.has(file)) errors.push(`модуль не в кэше service worker: ${file}`);
  // Ссылки страницы и манифеста (стили, шрифт, иконки, главный модуль).
  const pageRefs = existsSync(join(root, 'index.html'))
    ? [...readFileSync(join(root, 'index.html'), 'utf8').matchAll(/(?:src|href)="(?!https?:|data:|#)\.?\/?([^"]+)"/g)].map((m) => m[1])
    : [];
  const manifestRefs = existsSync(join(root, 'manifest.json'))
    ? (JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).icons ?? []).map((icon) => icon.src.replace(/^\.\//, ''))
    : [];
  for (const ref of [...pageRefs, ...manifestRefs]) if (!set.has(ref)) errors.push(`ссылка не в кэше service worker: ${ref}`);
  for (const file of files.filter((f) => f.endsWith('.js') && existsSync(join(root, f)))) {
    for (const spec of relativeImports(readFileSync(join(root, file), 'utf8'))) {
      const target = posix.normalize(posix.join(posix.dirname(file), spec));
      if (!set.has(target)) errors.push(`${file}: import '${spec}' — ${existsSync(join(root, target)) ? 'файл не в кэше' : 'нет файла'}`);
    }
  }
  return errors;
}

/** Версия — хеш путей и содержимого всех файлов сборки (порядок не важен). */
export function contentVersion(root, files, server = '') {
  const hash = createHash('sha256');
  // Адрес сервера тоже часть версии: другой адрес — другой build-info.js у игроков (17д).
  if (server) hash.update('server:').update(server).update('\0');
  for (const file of [...files, SW_FILE].sort()) {
    hash.update(file).update('\0').update(readFileSync(join(root, file))).update('\0');
  }
  return hash.digest('hex').slice(0, 8);
}

function replaceOnce(text, pattern, replacement, what) {
  if (!pattern.test(text)) throw new BuildError(`не найдено для замены: ${what}`);
  return text.replace(pattern, replacement);
}

/**
 * Собирает игру в outDir (папка очищается).
 * @returns {{ version: string, files: string[], bytes: number }}
 */
export function build({ root = PROJECT_ROOT, outDir = join(PROJECT_ROOT, 'dist'), server = '' } = {}) {
  // Адрес игрового сервера (17д): клиент на Cloudflare Pages, сервер — на своём домене.
  if (server && !/^wss?:\/\/[^\s'\\]+$/.test(server)) throw new BuildError(`адрес сервера должен начинаться с ws:// или wss://: ${server}`);
  const out = resolve(outDir);
  if (out === resolve(root) || resolve(root).startsWith(out + '\\') || resolve(root).startsWith(out + '/')) {
    throw new BuildError(`папка сборки не может быть корнем проекта: ${out}`);
  }
  const swSource = readFileSync(join(root, SW_FILE), 'utf8');
  const files = precacheList(swSource);
  const errors = checkFiles(root, files);
  if (errors.length > 0) throw new BuildError(`сборка остановлена:\n  ${errors.join('\n  ')}`);
  const version = contentVersion(root, files, server);

  rmSync(out, { recursive: true, force: true });
  let bytes = 0;
  for (const file of files) {
    mkdirSync(dirname(join(out, file)), { recursive: true });
    cpSync(join(root, file), join(out, file));
    bytes += statSync(join(root, file)).size;
  }

  let sw = replaceOnce(swSource, /const CACHE_NAME = '[^']*';/, `const CACHE_NAME = 'supermarket-paradise-${version}';`, 'CACHE_NAME');
  sw = replaceOnce(sw, /const RELEASE = false;/, 'const RELEASE = true;', 'RELEASE = false');
  writeFileSync(join(out, SW_FILE), sw);
  bytes += Buffer.byteLength(sw);

  const info = readFileSync(join(root, BUILD_INFO), 'utf8');
  writeFileSync(
    join(out, BUILD_INFO),
    replaceOnce(info, /export const BUILD = Object\.freeze\(\{[^}]*\}\);/, `export const BUILD = Object.freeze({ release: true, version: '${version}', server: '${server}' });`, 'BUILD в build-info.js'),
  );
  return { version, files: [...files, SW_FILE], bytes, server };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outIndex = process.argv.indexOf('--out');
  const outDir = outIndex > 0 ? resolve(process.argv[outIndex + 1]) : join(PROJECT_ROOT, 'dist');
  const serverIndex = process.argv.indexOf('--server');
  const server = serverIndex > 0 ? process.argv[serverIndex + 1] ?? '' : '';
  try {
    const result = build({ outDir, server });
    console.log(`Сборка ${result.version}: ${result.files.length} файлов, ${(result.bytes / 1024).toFixed(0)} КБ → ${relative(process.cwd(), outDir) || outDir}`);
    console.log(`Сервер: ${result.server || 'тот же компьютер, порт 8081'}`);
  } catch (error) {
    console.error(error instanceof BuildError ? `Ошибка сборки: ${error.message}` : error);
    process.exit(1);
  }
}

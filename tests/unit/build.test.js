// Этап 17а: production-сборка (tools/build.mjs; решения пользователя S17-2а, S17а-1а, S17а-2а).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { BuildError, build, precacheList } from '../../tools/build.mjs';

const tempDir = () => mkdtempSync(join(tmpdir(), 'sp-build-'));

function listFiles(root, dir = '') {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const rel = dir ? posix.join(dir, name) : name;
    if (statSync(join(root, rel)).isDirectory()) out.push(...listFiles(root, rel));
    else out.push(rel);
  }
  return out;
}

/** Маленький «проект»: страница, два модуля, build-info и service worker со списком кэша. */
function miniProject(files = {}) {
  const root = tempDir();
  const all = {
    'index.html': '<script type="module" src="client/src/main.js"></script>',
    'client/src/main.js': "import { BUILD } from './core/build-info.js';\nimport { a } from './a.js';\nconsole.log(BUILD, a);\n",
    'client/src/a.js': 'export const a = 1;\n',
    'client/src/core/build-info.js': "export const BUILD = Object.freeze({ release: false, version: 'dev' });\n",
    'service-worker.js': "const CACHE_NAME = 'sp-v1';\nconst RELEASE = false;\nconst PRECACHE = [\n  './',\n  './index.html',\n  './client/src/main.js',\n  './client/src/a.js',\n  './client/src/core/build-info.js',\n];\n",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

test('сборка проекта: в dist только файлы кэша, service worker — «сначала кэш» с версией по содержимому, отладка выключена', () => {
  const out = tempDir();
  try {
    const result = build({ outDir: out });
    const sw = readFileSync(join(out, 'service-worker.js'), 'utf8');
    const expected = [...precacheList(sw), 'service-worker.js'].sort();
    assert.deepEqual(listFiles(out).sort(), expected, 'состав dist = список кэша');
    assert.ok(!listFiles(out).some((f) => /^(tools|tests|docs|process|server)\//.test(f) || f.startsWith('client/assets/textures/')));
    assert.match(result.version, /^[0-9a-f]{8}$/);
    assert.match(sw, new RegExp(`const CACHE_NAME = 'supermarket-paradise-${result.version}';`));
    assert.match(sw, /const RELEASE = true;/);
    assert.match(readFileSync(join(out, 'client/src/core/build-info.js'), 'utf8'), new RegExp(`release: true, version: '${result.version}'`));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('версия: без изменений та же, изменился любой файл — другая', () => {
  const root = miniProject();
  try {
    const first = build({ root, outDir: join(root, 'dist') }).version;
    assert.equal(build({ root, outDir: join(root, 'dist') }).version, first);
    writeFileSync(join(root, 'client/src/a.js'), 'export const a = 2;\n');
    assert.notEqual(build({ root, outDir: join(root, 'dist') }).version, first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('сборка останавливается: модуль не в кэше, import на несуществующий файл, нет файла из кэша', () => {
  const cases = [
    [{ 'client/src/extra.js': 'export {};\n' }, /модуль не в кэше service worker: client\/src\/extra\.js/],
    [{ 'client/src/a.js': "import { b } from './b.js';\nexport const a = b;\n" }, /import '\.\/b\.js' — нет файла/],
    [{ 'client/src/a.js': null }, /нет файла из кэша: client\/src\/a\.js/],
  ];
  for (const [files, message] of cases) {
    const root = miniProject(files);
    try {
      assert.throws(() => build({ root, outDir: join(root, 'dist') }), (error) => error instanceof BuildError && message.test(error.message));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('папка сборки не может быть корнем проекта или выше него', () => {
  const root = miniProject();
  try {
    assert.throws(() => build({ root, outDir: root }), BuildError);
    assert.throws(() => build({ root, outDir: dirname(root) }), BuildError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('17д: адрес сервера в build-info и в версии; неверный адрес — ошибка сборки', () => {
  const root = miniProject();
  try {
    const plain = build({ root, outDir: join(root, 'dist') });
    assert.match(readFileSync(join(root, 'dist/client/src/core/build-info.js'), 'utf8'), /server: ''/);
    const pages = build({ root, outDir: join(root, 'dist'), server: 'wss://market.example.store' });
    assert.match(readFileSync(join(root, 'dist/client/src/core/build-info.js'), 'utf8'), /server: 'wss:\/\/market\.example\.store'/);
    assert.notEqual(pages.version, plain.version, 'другой адрес — другая версия кэша');
    assert.throws(() => build({ root, outDir: join(root, 'dist'), server: 'https://market.example.store' }), BuildError);
    assert.throws(() => build({ root, outDir: join(root, 'dist'), server: "wss://x'+alert(1)+'" }), BuildError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

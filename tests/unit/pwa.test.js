import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...listFiles(rel));
    else out.push(rel);
  }
  return out;
}

const swSource = read('service-worker.js');
const precache = [...swSource.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);

test('манифест PWA: альбомная ориентация и иконки', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.orientation, 'landscape');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.start_url);
  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  for (const icon of manifest.icons) assert.ok(existsSync(join(ROOT, icon.src)), icon.src);
});

test('все файлы из списка кэша существуют', () => {
  for (const file of precache) assert.ok(existsSync(join(ROOT, file)), file);
});

test('в кэш попали все модули клиента, шрифт и иконки', () => {
  const required = [
    ...listFiles('client/src'),
    ...listFiles('client/assets/icons'),
    ...listFiles('client/assets/sprites'),
    'client/assets/fonts/PressStart2P-Regular.ttf',
    'client/styles/main.css',
    'index.html',
    'manifest.json',
  ];
  for (const file of required) assert.ok(precache.includes(file), `не в кэше: ${file}`);
});

test('index.html подключает манифест и просьбу повернуть устройство', () => {
  const html = read('index.html');
  assert.match(html, /rel="manifest"/);
  assert.match(html, /id="rotate-overlay"/);
  assert.match(html, /ПОВЕРНИТЕ УСТРОЙСТВО/);
});

test('просьба повернуть устройство — только вертикаль на устройствах с тачскрином', () => {
  const css = read('client/styles/main.css');
  assert.match(css, /@media \(orientation: portrait\) and \(pointer: coarse\)/);
});

test('шрифт пиксельный, подключён локально и лицензия приложена', () => {
  const css = read('client/styles/main.css');
  assert.match(css, /font-family: 'Press Start 2P'/);
  assert.match(css, /PressStart2P-Regular\.ttf/);
  assert.ok(existsSync(join(ROOT, 'client/assets/fonts/OFL.txt')));
});

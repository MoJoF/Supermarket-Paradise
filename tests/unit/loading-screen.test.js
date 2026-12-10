// Этап 17б: экран загрузки (прогресс, ошибка, «Повторить») и версия в главном меню.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { LoadingProgress, LoadingScreen } from '../../client/src/core/loading-screen.js';
import { MainMenu } from '../../client/src/ui/main-menu.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/** Разметка экрана загрузки без браузера: элементы по селектору. */
function fakeLoadingRoot() {
  const el = () => ({ hidden: false, style: {}, textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const parts = { '.loading-fill': el(), '.loading-step': el(), '.loading-bar': el(), '#loading-error': { ...el(), hidden: true } };
  return { hidden: false, parts, querySelector: (selector) => parts[selector] ?? null };
}

test('прогресс: шаги «Код игры» → «Шрифт» → «Текстуры k/N», доля по файлам', () => {
  const p = new LoadingProgress(5);
  assert.equal(p.total, 7);
  assert.equal(p.fraction, 0);
  assert.equal(p.label, 'Код игры');
  p.code = true;
  assert.equal(p.label, 'Шрифт');
  p.sheetsDone = 2; // текстуры грузятся одновременно со шрифтом
  assert.equal(p.label, 'Шрифт');
  assert.equal(p.done, 3);
  p.font = true;
  assert.equal(p.label, 'Текстуры 3/5');
  p.sheetsDone = 5;
  assert.equal(p.label, 'Текстуры 5/5');
  assert.equal(p.fraction, 1);
  p.sheetsDone = 9; // лишние вызовы не уводят за 100%
  assert.equal(p.fraction, 1);
});

test('экран загрузки: код загружен сразу, полоса и подпись идут за файлами, конец — экран скрыт, отсчёт снят', () => {
  const root = fakeLoadingRoot();
  const cleared = [];
  const win = { spLoadingTimer: 42 };
  const screen = new LoadingScreen(root, { sheets: 5, win, clearTimer: (id) => cleared.push(id) });
  assert.equal(root.parts['.loading-fill'].style.width, '14%'); // 1 из 7
  assert.equal(root.parts['.loading-step'].textContent, 'Шрифт');
  screen.sheetLoaded();
  screen.fontLoaded();
  assert.equal(root.parts['.loading-step'].textContent, 'Текстуры 2/5');
  assert.equal(root.parts['.loading-fill'].style.width, '43%');
  assert.equal(root.parts['.loading-bar'].attrs['aria-valuenow'], '43');
  for (let i = 0; i < 4; i += 1) screen.sheetLoaded();
  assert.equal(root.parts['.loading-fill'].style.width, '100%');
  assert.equal(screen.isOpen, true);
  screen.finish();
  assert.equal(root.hidden, true);
  assert.deepEqual(cleared, [42]);
  assert.equal(win.spLoadingTimer, undefined);
});

test('экран загрузки: игра не запустилась — «Не удалось загрузить игру» и «Повторить»', () => {
  const root = fakeLoadingRoot();
  const screen = new LoadingScreen(root, { sheets: 5, win: {} });
  assert.equal(root.parts['#loading-error'].hidden, true);
  screen.fail();
  assert.equal(root.parts['#loading-error'].hidden, false);
});

test('index.html: экран загрузки виден сразу, текст ошибки и «Повторить»; запасной скрипт — до модуля игры', () => {
  const html = read('index.html');
  assert.match(html, /<div id="loading-screen">/);
  assert.match(html, /<div id="loading-error" hidden>/);
  assert.match(html, /Не удалось загрузить игру\. Проверьте подключение к интернету/);
  assert.match(html, /data-loading="retry">Повторить</);
  const boot = html.indexOf('<script src="client/src/core/loading-boot.js"></script>');
  const main = html.indexOf('<script type="module" src="client/src/main.js"></script>');
  assert.ok(boot > 0 && boot < main);
  assert.ok(html.indexOf('id="loading-screen"') < html.indexOf('id="game-canvas"'));
});

/**
 * Запускает loading-boot.js с поддельными window и document.
 * missing — чего нет у «браузера»: 'modules', 'structuredClone' (этап 17г, S17г-2а).
 */
function runBoot({ missing = [] } = {}) {
  const listeners = { window: {}, document: {} };
  const timers = [];
  const loadingRoot = { hidden: false };
  const errorText = { textContent: 'Не удалось загрузить игру. Проверьте подключение к интернету' };
  const retryButton = { hidden: false };
  const errorBox = { hidden: true, querySelector: (s) => ({ p: errorText, '[data-loading="retry"]': retryButton })[s] ?? null };
  let reloaded = 0;
  class ErrorEvent {}
  const window = {
    addEventListener: (type, fn) => { listeners.window[type] = fn; },
    location: { reload: () => { reloaded += 1; } },
  };
  const document = {
    getElementById: (id) => ({ 'loading-screen': loadingRoot, 'loading-error': errorBox })[id] ?? null,
    addEventListener: (type, fn) => { listeners.document[type] = fn; },
    createElement: () => (missing.includes('modules') ? {} : { noModule: false }),
  };
  const globals = { window, document, ErrorEvent, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } };
  if (!missing.includes('structuredClone')) globals.structuredClone = structuredClone;
  const context = vm.createContext(globals);
  vm.runInContext(read('client/src/core/loading-boot.js'), context);
  return { window, listeners, timers, loadingRoot, errorBox, errorText, retryButton, ErrorEvent, reloads: () => reloaded };
}

test('старый браузер: сразу «Браузер не поддерживается», без «Повторить» и отсчёта; ошибки загрузки не перебивают текст (S17г-2а)', () => {
  const ok = runBoot();
  assert.equal(ok.window.spBrowserUnsupported, false);
  assert.equal(ok.errorBox.hidden, true);
  for (const missing of [['structuredClone'], ['modules']]) {
    const old = runBoot({ missing });
    assert.equal(old.window.spBrowserUnsupported, true, missing[0]);
    assert.equal(old.errorBox.hidden, false);
    assert.equal(old.errorText.textContent, 'Браузер не поддерживается. Обновите Chrome, Firefox или Edge');
    assert.equal(old.retryButton.hidden, true);
    assert.equal(old.timers.length, 0);
    assert.equal(old.listeners.window.error, undefined);
  }
});

test('main.js не запускается в неподдерживаемом браузере', () => {
  const source = read('client/src/main.js');
  const guard = source.indexOf('if (window.spBrowserUnsupported) throw');
  assert.ok(guard > 0 && guard < source.indexOf('installGlobalErrorHandlers(window);'));
});

test('запасной скрипт: не загрузился скрипт или ошибка в коде — сообщение; картинка — нет', () => {
  const boot = runBoot();
  boot.listeners.window.error({ target: { tagName: 'IMG' } });
  assert.equal(boot.errorBox.hidden, true);
  boot.listeners.window.error({ target: { tagName: 'SCRIPT' } });
  assert.equal(boot.errorBox.hidden, false);

  const boot2 = runBoot();
  boot2.listeners.window.error(Object.assign(new boot2.ErrorEvent(), { target: boot2.window }));
  assert.equal(boot2.errorBox.hidden, false);
});

test('запасной скрипт: игра не запустилась за 30 с — сообщение; уже запустилась — ничего', () => {
  const boot = runBoot();
  assert.equal(boot.timers.length, 1);
  assert.equal(boot.timers[0].ms, 30000);
  assert.equal(boot.window.spLoadingTimer, 1);
  boot.loadingRoot.hidden = true; // экран уже скрыт: игра запустилась
  boot.timers[0].fn();
  assert.equal(boot.errorBox.hidden, true);
  boot.loadingRoot.hidden = false;
  boot.timers[0].fn();
  assert.equal(boot.errorBox.hidden, false);
});

test('запасной скрипт: «Повторить» перезагружает страницу', () => {
  const boot = runBoot();
  boot.listeners.document.click({ target: { closest: (s) => (s === '[data-loading="retry"]' ? {} : null) } });
  assert.equal(boot.reloads(), 1);
  boot.listeners.document.click({ target: { closest: () => null } });
  assert.equal(boot.reloads(), 1);
});

function fakeMenuRoot() {
  return { hidden: true, innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], ownerDocument: { activeElement: null } };
}

test('главное меню: версия в углу («Версия …»), без версии — строки нет', () => {
  const base = { summary: () => null, onContinue: () => ({ ok: true }), onNew() {}, onDelete() {} };
  const root = fakeMenuRoot();
  const menu = new MainMenu(root, { ...base, version: '1a2b3c4d' });
  menu.show();
  assert.match(root.innerHTML, /<p class="main-menu-version">Версия 1a2b3c4d<\/p>/);
  menu.mode = 'join';
  menu.render();
  assert.match(root.innerHTML, /Версия 1a2b3c4d/);

  const plain = fakeMenuRoot();
  new MainMenu(plain, base).show();
  assert.doesNotMatch(plain.innerHTML, /main-menu-version/);
});

test('main.js: версия из сборки в главном меню, экран загрузки закрывается после запуска', () => {
  const main = read('client/src/main.js');
  assert.match(main, /version: BUILD\.version/);
  assert.match(main, /loadAssets\(\{ onProgress: \(\) => loading\.sheetLoaded\(\) \}\)/);
  assert.match(main, /if \(!devSession\) mainMenu\.show\(\);\s*loading\.finish\(\);/);
  assert.match(main, /reportError\('start', error\);\s*loading\.fail\(\);/);
});

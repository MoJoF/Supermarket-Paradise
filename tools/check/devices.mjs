// Этап 16в: проверка телефона, планшета и геймпада в headless Edge (решения пользователя 1а, 2а, 4а).
// Инструмент разработки: не входит в игру и в `npm test` (нужны Edge и запущенные серверы).
//
//   node tools/check/devices.mjs [screens] [pad] [perf] [--url http://localhost:8080] [--out process/16v_shots]
//
// Нужны: `npm start` (страницы игры, 8080) и `npm run server` (мультиплеер, 8081) — для проверки комнаты геймпадом.
//
//   screens — три горизонтальных экрана (маленький и большой телефон, планшет) с сенсором: главное меню,
//             джойстик, кнопки, компьютер, пауза, настройки, строительство; размеры кнопок, выход за экран,
//             наложение элементов, обрезанный текст. Снимки — в папку --out.
//   pad     — имитация геймпада Xbox / PlayStation (navigator.getGamepads подменяется до запуска игры):
//             всё проходится без мыши и клавиатуры; подписи кнопок меняются по последнему устройству.
//   perf    — FPS и время кадра на каждом экране при «Низких» и «Высоких», процессор замедлен в 4 раза,
//             сценарии «100 покупателей и 40 стеллажей» и «все лимиты» (tools/perf/stress.mjs).
//
// Итог — таблицы в консоли и <out>/devices.json. Выход с кодом 1, если хоть одна проверка не прошла.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, sleep } from './cdp.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = option('url', 'http://localhost:8080');
const OUT = resolve(ROOT, option('out', 'process/16v_shots'));
const parts = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const run = new Set(parts.length ? parts : ['screens', 'pad', 'perf']);
mkdirSync(OUT, { recursive: true });

/** Экраны в горизонтали, CSS-пиксели (решение пользователя 1а). */
export const SCREENS = [
  { name: 'phone-small', label: 'Маленький телефон 640×360', width: 640, height: 360, dpr: 3 },
  { name: 'phone-large', label: 'Большой телефон 915×412', width: 915, height: 412, dpr: 2.625 },
  { name: 'tablet', label: 'Планшет 1024×768', width: 1024, height: 768, dpr: 2 },
];

/** Рекомендованный размер цели касания: Apple — 44 pt, Google — 48 dp. Для отчёта, не правило игры. */
const TOUCH_TARGET_APPLE = 44;

const SETTINGS_KEY = 'supermarket-paradise.settings.general';
const PRESETS = {
  low: { shadows: false, decor: false, effects: false, fpsLimit: 30 },
  high: { shadows: true, decor: true, effects: true, fpsLimit: 60 },
};

/** Помощники в странице: видимость, кнопки по тексту, осмотр интерфейса. */
const PAGE_HELPERS = `
window.__vis = (el) => Boolean(el) && el.getClientRects().length > 0 && !el.closest('[hidden]')
  && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
window.__byText = (root, text) => [...document.querySelectorAll((root || 'body') + ' button')]
  .find((b) => __vis(b) && b.textContent.trim().startsWith(text)) || null;
window.__rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
window.__audit = (rootSel) => {
  const root = document.querySelector(rootSel);
  const vw = innerWidth, vh = innerHeight;
  const buttons = [...root.querySelectorAll('button, input, select')].filter(__vis).map((b) => {
    const r = b.getBoundingClientRect();
    // Кнопка внутри прокручиваемой панели может быть ниже края: доступна прокруткой.
    let scroller = b.parentElement;
    while (scroller && scroller !== root.parentElement) {
      const s = getComputedStyle(scroller);
      if (/(auto|scroll)/.test(s.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
      scroller = scroller.parentElement;
    }
    const scrollable = Boolean(scroller && scroller !== root.parentElement);
    return {
      text: (b.textContent.trim() || b.getAttribute('aria-label') || b.value || b.tagName).slice(0, 30),
      w: Math.round(r.width), h: Math.round(r.height),
      outX: r.left < -1 || r.right > vw + 1,
      outY: !scrollable && (r.top < -1 || r.bottom > vh + 1),
      clipped: b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 1,
    };
  });
  const wide = [root, ...root.querySelectorAll('*')].filter((el) => __vis(el) && el.scrollWidth > el.clientWidth + 1
    && /(auto|scroll|hidden)/.test(getComputedStyle(el).overflowX) && el.tagName !== 'BUTTON' && el.tagName !== 'INPUT' && el.tagName !== 'SELECT')
    .map((el) => (el.className || el.id || el.tagName).toString().slice(0, 40));
  return { buttons, wide };
};
`;

/** Подменённый геймпад: стандартная раскладка, 17 кнопок, 4 оси. Меняется из Node через __padSet / __padAxes. */
const FAKE_PAD = `
(() => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons };
  window.__pad = pad;
  window.__padSet = (i, down) => { buttons[i].pressed = down; buttons[i].value = down ? 1 : 0; pad.timestamp = performance.now(); };
  window.__padAxes = (x, y) => { pad.axes[0] = x; pad.axes[1] = y; pad.timestamp = performance.now(); };
  Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] });
})();
`;

const results = [];
function check(part, name, ok, detail = '') {
  results.push({ part, name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} [${part}] ${name}${detail ? ` — ${detail}` : ''}`);
}

/** Пересекаются ли прямоугольники (с допуском 1 px). */
function overlap(a, b) {
  return a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h;
}

/** Чистый профиль игры: сохранение, настройки и никнейм удаляются; графика — пресет. */
async function freshStart(b, url, preset) {
  await b.go(`${BASE}/manifest.json`, 300);
  await b.js(`(() => { localStorage.clear(); ${preset ? `localStorage.setItem('${SETTINGS_KEY}', JSON.stringify({ version: 1, graphics: ${JSON.stringify({ ...PRESETS[preset], showFps: true })} }));` : ''} return 1; })()`);
  await b.go(url, 1500);
  await b.waitFor('window.game && document.fonts.status === "loaded"', 5000);
}

// ---------------------------------------------------------------- экраны и касание (1а)

const sizeLog = [];

async function audit(b, screen, place, rootSel) {
  const a = await b.js(`__audit(${JSON.stringify(rootSel)})`);
  for (const btn of a.buttons) sizeLog.push({ screen: screen.name, place, ...btn });
  const out = a.buttons.filter((x) => x.outX || x.outY);
  const clipped = a.buttons.filter((x) => x.clipped);
  check('screens', `${screen.label}: ${place} — всё на экране`, out.length === 0, out.map((x) => x.text).join(', '));
  check('screens', `${screen.label}: ${place} — текст кнопок не обрезан`, clipped.length === 0, clipped.map((x) => x.text).join(', '));
  check('screens', `${screen.label}: ${place} — нет сдвига вбок`, a.wide.length === 0, a.wide.join(', '));
  return a;
}

async function tapEl(b, expr) {
  const r = await b.js(`(() => { const el = ${expr}; return el && __vis(el) ? __rect(el) : null; })()`);
  if (!r) return false;
  await b.touch(r.x + r.w / 2, r.y + r.h / 2);
  await sleep(250);
  return true;
}

async function controlsOverlap(b, screen, place) {
  const ids = ['joystick-base', 'interact-button', 'drop-button', 'take-button', 'switch-buttons', 'pause-button', 'chat-button', 'build-bar'];
  const boxes = await b.js(`(${JSON.stringify(ids)}).map((id) => { const el = document.getElementById(id); return __vis(el) ? { id, ...__rect(el) } : null; }).filter(Boolean)`);
  const vw = screen.width;
  const vh = screen.height;
  const outside = boxes.filter((r) => r.x < -1 || r.y < -1 || r.x + r.w > vw + 1 || r.y + r.h > vh + 1).map((r) => r.id);
  const pairs = [];
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) if (overlap(boxes[i], boxes[j])) pairs.push(`${boxes[i].id} × ${boxes[j].id}`);
  check('screens', `${screen.label}: ${place} — кнопки управления на экране`, outside.length === 0, outside.join(', '));
  check('screens', `${screen.label}: ${place} — кнопки не накладываются`, pairs.length === 0, pairs.join('; '));
  for (const r of boxes) sizeLog.push({ screen: screen.name, place, text: r.id, w: Math.round(r.w), h: Math.round(r.h) });
  return boxes;
}

async function screensPart() {
  const b = await launchBrowser({ port: 9382 });
  try {
    await b.onNewDocument(PAGE_HELPERS);
    for (const screen of SCREENS) {
      await b.emulate({ width: screen.width, height: screen.height, dpr: screen.dpr, mobile: true, touch: true });
      await freshStart(b, `${BASE}/?debug=expose`, null);
      const shot = (name) => b.shot(join(OUT, `${screen.name}-${name}.png`));
      check('screens', `${screen.label}: сенсорный экран определён`, await b.js(`matchMedia('(pointer: coarse)').matches`));

      // Главное меню.
      await b.waitFor(`__vis(document.getElementById('main-menu'))`, 3000);
      await audit(b, screen, 'главное меню', '#main-menu');
      await shot('main-menu');
      await tapEl(b, `__byText('#main-menu', 'Новый магазин')`);
      check('screens', `${screen.label}: касание «Новый магазин» начинает игру`, await b.waitFor(`!__vis(document.getElementById('main-menu'))`, 2000));
      check('screens', `${screen.label}: автоподбор графики — «Низкие» на сенсорном экране`,
        await b.js(`!JSON.parse(localStorage.getItem('${SETTINGS_KEY}') ?? '{"graphics":{"shadows":false}}').graphics?.shadows`));
      await sleep(400);
      await controlsOverlap(b, screen, 'игра');
      await shot('game');

      // Джойстик: палец в центре, сдвиг вправо, удержание.
      const joy = await b.js(`__rect(document.getElementById('joystick-base'))`);
      const x0 = await b.js('game.player.x');
      await b.touch(joy.x + joy.w / 2, joy.y + joy.h / 2, { moveTo: { x: joy.x + joy.w, y: joy.y + joy.h / 2 }, holdMs: 700 });
      const x1 = await b.js('game.player.x');
      check('screens', `${screen.label}: джойстик двигает персонажа`, x1 > x0 + 8, `${Math.round(x0)} → ${Math.round(x1)}`);

      // В руках коробка: видна кнопка Q; у полки с товаром — R и стрелки выбора.
      await b.js(`(async () => {
        const items = await import('/client/src/game/items/floor-items.js');
        const world = await import('/client/src/game/world/world-objects.js');
        const shelves = game.scenes.get('hall').objects.filter((o) => o.slots);
        for (const shelf of shelves) shelf.slots.forEach((_, i) => world.addToSlot(shelf, i, 'bread', 8));
        game.carrying = items.createBox(game.objectIds);
        game.player.placeAtTile('hall', shelves[0].col + 1, shelves[0].row + 1);
        return 1; })()`);
      await sleep(500);
      await controlsOverlap(b, screen, 'у полки с коробкой (E, Q, R, < >)');
      await shot('shelf');
      const before = await b.js('game.carrying?.count ?? 0');
      const take = await b.js(`__vis(document.getElementById('take-button')) ? __rect(document.getElementById('take-button')) : null`);
      if (take) await b.touch(take.x + take.w / 2, take.y + take.h / 2, { holdMs: 1200 });
      const after = await b.js('game.carrying?.count ?? 0');
      check('screens', `${screen.label}: кнопка R (удержание) забирает товар в коробку`, take && after > before, `${before} → ${after}`);
      await b.waitFor('!game.transfer', 1500); // перенос товара после R заканчивается не сразу
      await tapEl(b, `document.getElementById('drop-button')`);
      check('screens', `${screen.label}: кнопка Q бросает коробку`, await b.waitFor('!game.carrying', 1500));

      // Компьютер: E у компьютера, все вкладки.
      await b.js(`game.player.placeAtTile('office', 4, 4), 1`);
      await sleep(400);
      await tapEl(b, `document.getElementById('interact-button')`);
      const computer = await b.waitFor('game.computerOpen', 2000);
      check('screens', `${screen.label}: E у компьютера открывает компьютер`, computer);
      if (computer) {
        const tabs = await b.js(`[...document.querySelectorAll('.computer-tab')].map((t) => t.dataset.tab)`);
        for (const tab of tabs) {
          await tapEl(b, `document.querySelector('.computer-tab[data-tab="${tab}"]')`);
          const shown = await b.js(`__vis(document.querySelector('.computer-body[data-panel="${tab}"]'))`);
          check('screens', `${screen.label}: компьютер, вкладка ${tab} открывается касанием`, shown);
          await audit(b, screen, `компьютер / ${tab}`, '#computer-screen');
          if (['day', 'order', 'build', 'finance'].includes(tab)) await shot(`computer-${tab}`);
        }
        // Строительство из компьютера: «Купить и поставить».
        await tapEl(b, `document.querySelector('.computer-tab[data-tab="build"]')`);
        await tapEl(b, `__byText('#computer-screen', 'Купить и поставить')`);
        const build = await b.waitFor('game.build && !game.computerOpen', 2000);
        check('screens', `${screen.label}: «Купить и поставить» включает строительство`, build);
        if (build) {
          await sleep(300);
          await controlsOverlap(b, screen, 'строительство');
          await audit(b, screen, 'строительство', '#build-bar');
          await shot('build');
          await tapEl(b, `__byText('#build-bar', 'Готово')`);
          await tapEl(b, `__byText('#build-bar', 'Готово')`);
          check('screens', `${screen.label}: «Готово» выходит из строительства`, await b.waitFor('!game.build', 1500));
        }
        if (await b.js('game.computerOpen')) await tapEl(b, `document.getElementById('computer-close')`);
      }

      // Пауза и настройки.
      await tapEl(b, `document.getElementById('pause-button')`);
      const pause = await b.waitFor(`__vis(document.getElementById('pause-menu'))`, 1500);
      check('screens', `${screen.label}: кнопка паузы открывает меню`, pause);
      if (pause) {
        await audit(b, screen, 'меню паузы', '#pause-menu');
        await shot('pause');
        await tapEl(b, `__byText('#pause-menu', 'Настройки')`);
        const settings = await b.waitFor(`__vis(document.getElementById('settings-screen'))`, 1500);
        check('screens', `${screen.label}: «Настройки» открываются касанием`, settings);
        if (settings) {
          const tabs = await b.js(`[...document.querySelectorAll('#settings-screen .settings-tab')].map((t) => t.dataset.key)`);
          for (const key of tabs) {
            await tapEl(b, `document.querySelector('#settings-screen [data-key="${key}"]')`);
            await audit(b, screen, `настройки / ${key.slice(4)}`, '#settings-screen');
            await shot(`settings-${key.slice(4)}`);
          }
          await tapEl(b, `__byText('#settings-screen', 'Назад')`);
        }
        await tapEl(b, `__byText('#pause-menu', 'Продолжить')`);
        check('screens', `${screen.label}: «Продолжить» закрывает меню`, await b.waitFor(`!__vis(document.getElementById('pause-menu'))`, 1500));
      }
    }

    // Вертикальный телефон: просьба повернуть экран.
    await b.emulate({ width: 360, height: 640, dpr: 3, mobile: true, touch: true });
    await sleep(500);
    check('screens', 'Телефон вертикально: просьба повернуть', await b.js(`__vis(document.getElementById('rotate-overlay'))`));
    await b.shot(join(OUT, 'phone-portrait.png'));
    check('screens', 'Ошибок страницы нет', b.errors.length === 0, b.errors.slice(0, 5).join(' | '));
  } finally {
    await b.close();
  }
}

// ---------------------------------------------------------------- геймпад (2а)

async function padPart() {
  const b = await launchBrowser({ port: 9383 });
  try {
    await b.onNewDocument(PAGE_HELPERS + FAKE_PAD);
    await b.emulate({ width: 1280, height: 720, dpr: 1, mobile: false, touch: false });
    await freshStart(b, `${BASE}/?debug=expose`, null);
    const press = async (i, holdMs = 120) => {
      await b.js(`__padSet(${i}, true)`);
      await sleep(holdMs);
      await b.js(`__padSet(${i}, false)`);
      await sleep(180);
    };
    const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
    const focused = () => b.js(`(document.activeElement?.textContent ?? '').trim()`);
    /** Крестовина вниз, пока выбранный пункт не начнётся с text. */
    const focusOn = async (text, max = 40) => {
      for (let i = 0; i < max; i += 1) {
        if ((await focused()).startsWith(text)) return true;
        await press(B.DOWN, 80);
      }
      return (await focused()).startsWith(text);
    };
    const shot = (name) => b.shot(join(OUT, `pad-${name}.png`));

    // 1. Главное меню.
    await b.waitFor(`__vis(document.getElementById('main-menu'))`, 3000);
    check('pad', 'Главное меню: выбор сразу на первом пункте', (await focused()).startsWith('Новый магазин'), await focused());
    await press(B.A);
    check('pad', 'Главное меню: A — «Новый магазин»', await b.waitFor(`!__vis(document.getElementById('main-menu'))`, 2000));

    // 2. Подписи кнопок по последнему устройству.
    check('pad', 'Подписи: после кнопки геймпада Xbox — кнопки Xbox', (await b.js('input.labelDevice()')) === 'xbox', await b.js('input.labelDevice()'));
    await b.key('KeyW', 'w');
    await sleep(150);
    check('pad', 'Подписи: после клавиатуры — клавиши', (await b.js('input.labelDevice()')) === 'keyboard', await b.js('input.labelDevice()'));
    await b.js(`__pad.id = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'`);
    await press(B.Y);
    check('pad', 'Подписи: геймпад PlayStation — значки PlayStation', (await b.js('input.labelDevice()')) === 'playstation', await b.js('input.labelDevice()'));
    await b.js(`__pad.id = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)'`);
    await press(B.Y);

    // 3. Движение: левый стик двигает, крестовина — нет.
    let x0 = await b.js('game.player.x');
    await b.js('__padAxes(1, 0)');
    await sleep(700);
    await b.js('__padAxes(0, 0)');
    await sleep(150);
    let x1 = await b.js('game.player.x');
    check('pad', 'Левый стик двигает персонажа', x1 > x0 + 8, `${Math.round(x0)} → ${Math.round(x1)}`);
    x0 = x1;
    await press(B.RIGHT, 400);
    x1 = await b.js('game.player.x');
    check('pad', 'Крестовина персонажа не двигает', Math.abs(x1 - x0) < 1);

    // 4. Пауза и настройки.
    await press(B.MENU);
    check('pad', 'Menu открывает паузу', await b.waitFor(`__vis(document.getElementById('pause-menu'))`, 1500));
    check('pad', 'Пауза: выбор на «Продолжить»', (await focused()).startsWith('Продолжить'), await focused());
    await press(B.DOWN);
    await press(B.A);
    check('pad', 'Пауза: вниз + A — «Настройки»', await b.waitFor(`__vis(document.getElementById('settings-screen'))`, 1500));
    const tab0 = await b.js(`document.querySelector('#settings-screen .settings-tab.active')?.textContent`);
    await press(B.RB);
    const tab1 = await b.js(`document.querySelector('#settings-screen .settings-tab.active')?.textContent`);
    await press(B.RB);
    const tab2 = await b.js(`document.querySelector('#settings-screen .settings-tab.active')?.textContent`);
    check('pad', 'Настройки: RB — следующая вкладка', tab0 !== tab1 && tab1 !== tab2, `${tab0} → ${tab1} → ${tab2}`);
    await shot('settings-controls');
    await press(B.LB);
    await press(B.LB);
    // Ползунок: влево / вправо меняют значение (вкладка «Графика» не имеет ползунков — «Звук»).
    await press(B.RB);
    const volume0 = await b.js(`document.activeElement?.type === 'range' ? Number(document.activeElement.value) : (document.querySelector('#settings-screen input[type=range]') ? 'не в фокусе' : 'нет')`);
    let volume1 = volume0;
    if (typeof volume0 === 'number') {
      await press(B.LEFT);
      volume1 = await b.js(`Number(document.activeElement.value)`);
      await press(B.RIGHT);
    } else {
      for (let i = 0; i < 6 && !(await b.js(`document.activeElement?.type === 'range'`)); i += 1) await press(B.DOWN, 80);
      const v0 = await b.js(`Number(document.activeElement.value)`);
      await press(B.LEFT);
      volume1 = await b.js(`Number(document.activeElement.value)`);
      await press(B.RIGHT);
      check('pad', 'Настройки «Звук»: влево меняет ползунок', volume1 !== v0, `${v0} → ${volume1}`);
    }
    if (typeof volume0 === 'number') check('pad', 'Настройки «Звук»: влево меняет ползунок', volume1 !== volume0, `${volume0} → ${volume1}`);
    await press(B.LB);
    await press(B.B);
    check('pad', 'B — назад из настроек в паузу', await b.waitFor(`__vis(document.getElementById('pause-menu')) && !__vis(document.getElementById('settings-screen'))`, 1500));
    await press(B.B);
    check('pad', 'B — закрыть паузу', await b.waitFor(`!__vis(document.getElementById('pause-menu'))`, 1500));

    // 5. Компьютер: открыть магазин, вкладки, заказ, строительство.
    await b.js(`game.player.placeAtTile('office', 4, 4), 1`);
    await sleep(300);
    await press(B.A);
    check('pad', 'A у компьютера открывает компьютер', await b.waitFor('game.computerOpen', 1500));
    check('pad', 'Компьютер: выбор на кнопке рабочего дня', (await focused()).length > 0, await focused());
    await press(B.A);
    check('pad', 'Компьютер: A — открыть магазин', await b.waitFor(`game.day.phase !== 'closed'`, 1500), await b.js('game.day.phase'));
    const seen = [];
    for (let i = 0; i < 9; i += 1) {
      const info = await b.js(`(() => { const tab = document.querySelector('.computer-tab.active')?.dataset.tab;
        const panel = document.querySelector('.computer-body[data-panel="' + tab + '"]');
        const items = [...panel.querySelectorAll('button, input, select')].filter((e) => __vis(e) && !e.disabled).length;
        return { tab, items, focus: panel.contains(document.activeElement) }; })()`);
      seen.push(info);
      await press(B.RB);
    }
    const tabs = new Set(seen.map((s) => s.tab));
    check('pad', 'Компьютер: RB проходит все 9 вкладок', tabs.size === 9, [...tabs].join(', '));
    const lost = seen.filter((s) => s.items > 0 && !s.focus).map((s) => s.tab);
    check('pad', 'Компьютер: на каждой вкладке с пунктами выбор сразу на пункте', lost.length === 0, lost.join(', '));
    // Заказ: вправо на поле количества, затем «Оформить заказ».
    while ((await b.js(`document.querySelector('.computer-tab.active')?.dataset.tab`)) !== 'order') await press(B.RB);
    const balance0 = await b.js('game.ledger.balanceCents');
    await focusOn('', 1);
    const onNumber = await b.js(`document.activeElement?.type === 'number'`);
    if (!onNumber) for (let i = 0; i < 6 && !(await b.js(`document.activeElement?.type === 'number'`)); i += 1) await press(B.DOWN, 80);
    await press(B.RIGHT);
    const boxes = await b.js(`Number(document.activeElement?.value ?? 0)`);
    check('pad', 'Заказ: вправо на поле — +1 коробка', boxes === 1, String(boxes));
    await shot('computer-order');
    const toCheckout = await focusOn('Оформить заказ', 60);
    if (toCheckout) await press(B.A);
    const balance1 = await b.js('game.ledger.balanceCents');
    check('pad', 'Заказ: «Оформить заказ» кнопкой A', toCheckout && balance1 < balance0, `${balance0 / 100} → ${balance1 / 100}`);
    while ((await b.js(`document.querySelector('.computer-tab.active')?.dataset.tab`)) !== 'build') await press(B.RB);
    const toBuy = await focusOn('Купить и поставить', 30);
    if (toBuy) await press(B.A);
    check('pad', 'Строительство: «Купить и поставить» кнопкой A', await b.waitFor('game.build && !game.computerOpen', 1500));

    // 6. Строительство: стик — курсор, A — поставить, LB / RB — отменить / повторить, B — готово.
    if (await b.js('Boolean(game.build)')) {
      const c0 = await b.js('JSON.stringify(game.build.cursor)');
      await b.js('__padAxes(0, 1)');
      await sleep(400);
      await b.js('__padAxes(0, 0)');
      await sleep(150);
      check('pad', 'Строительство: стик двигает курсор', (await b.js('JSON.stringify(game.build.cursor)')) !== c0);
      const objects0 = await b.js(`game.scenes.get(game.build.sceneId).objects.length`);
      let placed = false;
      for (let i = 0; i < 12 && !placed; i += 1) {
        await press(B.A);
        placed = (await b.js(`game.scenes.get(game.build.sceneId).objects.length`)) > objects0 && (await b.js('!game.build.held'));
        if (!placed) await press(i % 2 ? B.RIGHT : B.DOWN);
        if (!placed) {
          await b.js('__padAxes(0.8, 0)');
          await sleep(220);
          await b.js('__padAxes(0, 0)');
          await sleep(100);
        }
      }
      check('pad', 'Строительство: A ставит стеллаж', placed, await b.js('game.build.message'));
      await shot('build');
      const undo0 = await b.js('game.build.undoStack.length');
      await press(B.LB);
      const undo1 = await b.js('game.build.undoStack.length');
      await press(B.RB);
      const undo2 = await b.js('game.build.undoStack.length');
      check('pad', 'Строительство: LB — отменить, RB — повторить', undo1 < undo0 && undo2 === undo0, `${undo0} → ${undo1} → ${undo2}`);
      await press(B.B);
      if (await b.js('Boolean(game.build)')) await press(B.B);
      check('pad', 'Строительство: B — готово', await b.waitFor('!game.build', 1500));
    }
    // После строительства снова открыт компьютер (как и при входе из него): B — закрыть.
    if (await b.js('game.computerOpen')) await press(B.B);
    check('pad', 'B закрывает компьютер', await b.waitFor('!game.computerOpen', 1500));

    // 7. Полки: крестовина — выбор полки, X (удержание) — забрать, B — бросить.
    await b.js(`(async () => {
      const items = await import('/client/src/game/items/floor-items.js');
      const world = await import('/client/src/game/world/world-objects.js');
        const shelves = game.scenes.get('hall').objects.filter((o) => o.slots);
        for (const shelf of shelves) shelf.slots.forEach((_, i) => world.addToSlot(shelf, i, 'bread', 8));
        game.carrying = items.createBox(game.objectIds);
        game.player.placeAtTile('hall', shelves[0].col + 1, shelves[0].row + 1);
      return 1; })()`);
    await sleep(500);
    const sel0 = await b.js('game.interaction.selected?.id ?? null');
    await press(B.DOWN);
    const sel1 = await b.js('game.interaction.selected?.id ?? null');
    await press(B.UP);
    check('pad', 'Полки: крестовина меняет выбранную полку', sel0 && sel1 && sel0 !== sel1, `${sel0} → ${sel1}`);
    const count0 = await b.js('game.carrying?.count ?? 0');
    await press(B.X, 1300);
    const count1 = await b.js('game.carrying?.count ?? 0');
    check('pad', 'Полки: X (удержание) забирает товар', count1 > count0, `${count0} → ${count1}`);
    await b.waitFor('!game.transfer', 1500);
    await press(B.B);
    check('pad', 'B бросает коробку', await b.waitFor('!game.carrying', 1500));

    // 8. Мультиплеер: открыть и закрыть комнату (сервер 8081).
    await press(B.MENU);
    await b.waitFor(`__vis(document.getElementById('pause-menu'))`, 1500);
    await focusOn('Мультиплеер', 10);
    await press(B.A);
    check('pad', 'Пауза: «Мультиплеер» кнопкой A', await b.waitFor(`__vis(document.getElementById('room-screen'))`, 1500));
    await focusOn('Открыть комнату', 20);
    await press(B.A);
    await sleep(600);
    const noNick = await b.js(`({ active: net.active, text: document.querySelector('#room-screen [role=status], #room-screen .room-error, #room-screen .menu-error')?.textContent ?? '' })`);
    check('pad', 'Комната без никнейма: геймпад не может ввести никнейм (ожидаемо — нужна клавиатура)', !noNick.active, noNick.text);
    await b.js(`(() => { const f = document.querySelector('#room-screen [data-field="nickname"]'); f.value = 'Геймпад'; return 1; })()`);
    await focusOn('Открыть комнату', 20);
    await press(B.A);
    const opened = await b.waitFor('net.active', 5000);
    check('pad', 'Комната открывается кнопкой A (никнейм уже введён)', opened, opened ? await b.js('net.code') : 'сервер 8081 запущен?');
    if (opened) {
      await shot('room');
      const toClose = await focusOn('Закрыть комнату', 40);
      if (toClose) await press(B.A);
      check('pad', 'Комната закрывается кнопкой A', toClose && (await b.waitFor('!net.active', 3000)));
    }
    for (let i = 0; i < 3 && (await b.js(`__vis(document.getElementById('pause-menu')) || __vis(document.getElementById('room-screen'))`)); i += 1) await press(B.B);

    // 9. Выйти в главное меню и вернуться.
    await press(B.MENU);
    await b.waitFor(`__vis(document.getElementById('pause-menu'))`, 1500);
    await focusOn('Выйти из супермаркета', 10);
    await press(B.A);
    // Подтверждение выхода (S17г-5а): фокус на «Нет», B — назад к паузе, «Да» — главное меню.
    check('pad', 'Выход: вопрос «Выйти в главное меню?», выбор на «Нет»', (await b.waitFor(`__vis(document.querySelector('#pause-menu [data-menu="exit-yes"]'))`, 1500)) && (await focused()).startsWith('Нет'), await focused());
    await press(B.B);
    check('pad', 'Выход: B — назад к паузе, выбор на «Выйти из супермаркета»', (await b.waitFor(`__vis(document.querySelector('#pause-menu [data-menu="continue"]'))`, 1500)) && (await focused()).startsWith('Выйти из супермаркета'), await focused());
    await press(B.A);
    await b.waitFor(`__vis(document.querySelector('#pause-menu [data-menu="exit-yes"]'))`, 1500);
    await focusOn('Да', 4);
    await press(B.A);
    check('pad', 'Пауза: «Выйти из супермаркета» → «Да» — главное меню', await b.waitFor(`__vis(document.getElementById('main-menu'))`, 2000));
    await focusOn('Продолжить', 10);
    await press(B.A);
    check('pad', 'Главное меню: «Продолжить» кнопкой A', await b.waitFor(`!__vis(document.getElementById('main-menu'))`, 2000));
    check('pad', 'Ошибок страницы нет', b.errors.length === 0, b.errors.slice(0, 5).join(' | '));
  } finally {
    await b.close();
  }
}

// ---------------------------------------------------------------- FPS (4а)

const perfRows = [];

async function perfPart() {
  const b = await launchBrowser({ port: 9384 });
  const scenarios = option('scenarios', 'crowd,max').split(',');
  try {
    await b.onNewDocument(PAGE_HELPERS);
    for (const screen of SCREENS) {
      for (const preset of ['low', 'high']) {
        for (const scenario of scenarios) {
          await b.throttle(1);
          await b.emulate({ width: screen.width, height: screen.height, dpr: screen.dpr, mobile: true, touch: true });
          await freshStart(b, `${BASE}/?debug=expose,perf&bench=1`, preset);
          await b.js(`(async () => {
            const m = await import('/tools/perf/stress.mjs');
            m.SCENARIOS['${scenario}'].setup(game);
            game.player.placeAtTile('hall', 12, 8);
            return 1; })()`);
          await sleep(25000); // покупатели успевают зайти в зал
          await b.throttle(4);
          await sleep(1500);
          const samples = [];
          for (let i = 0; i < 5; i += 1) {
            await sleep(1000);
            samples.push(await b.js(`new Promise((done) => { let n = 0; const t0 = performance.now();
              const f = () => { n += 1; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else done({ fps: n, ...perfProbe.snapshot(), inside: game.customers.insideCount }); };
              requestAnimationFrame(f); })`));
          }
          await b.shot(join(OUT, `perf-${screen.name}-${preset}-${scenario}.png`));
          const avg = (f) => samples.reduce((s, x) => s + f(x), 0) / samples.length;
          const row = {
            screen: screen.name,
            preset,
            scenario,
            fps: Math.round(avg((x) => x.fps)),
            frameAvg: +avg((x) => x.frame?.avg ?? 0).toFixed(2),
            drawAvg: +avg((x) => x.draw?.avg ?? 0).toFixed(2),
            drawMax: +Math.max(...samples.map((x) => x.draw?.max ?? 0)).toFixed(1),
            simAvg: +avg((x) => x.sim?.avg ?? 0).toFixed(2),
            inside: samples.at(-1).inside,
          };
          // Работа JS за 1 / 30 с: кадр + шаги симуляции, приходящиеся на один кадр при 30 FPS (20 шагов в секунду).
          row.jsPerFrame30 = +(row.frameAvg + (row.simAvg * 20) / 30).toFixed(2);
          perfRows.push(row);
          console.log(JSON.stringify(row));
        }
      }
    }
    await b.throttle(1);
    check('perf', 'Ошибок страницы нет', b.errors.length === 0, b.errors.slice(0, 5).join(' | '));
  } finally {
    await b.close();
  }
}

const started = Date.now();
try {
  if (run.has('screens')) await screensPart();
  if (run.has('pad')) await padPart();
  if (run.has('perf')) await perfPart();
} catch (error) {
  check('tool', 'Инструмент отработал без сбоя', false, error.stack?.split('\n').slice(0, 3).join(' '));
}
const small = sizeLog.filter((s) => Math.min(s.w, s.h) < TOUCH_TARGET_APPLE);
writeFileSync(join(OUT, 'devices.json'), JSON.stringify({ date: new Date().toISOString(), results, perf: perfRows, sizes: sizeLog }, null, 2));
console.log(`\nПроверок: ${results.length}, не прошло: ${results.filter((r) => !r.ok).length}; ${Math.round((Date.now() - started) / 1000)} с`);
if (perfRows.length) console.table(perfRows);
if (small.length) {
  const byKey = new Map();
  for (const s of small) byKey.set(`${s.screen}|${s.text}`, s);
  console.log(`Кнопки меньше ${TOUCH_TARGET_APPLE} px по меньшей стороне: ${byKey.size} (подробно — devices.json, sizes)`);
}
process.exitCode = results.some((r) => !r.ok) ? 1 : 0;

// Управление headless Edge (Chromium) по DevTools Protocol для проверок этапа 16в.
// Инструмент разработки: не входит в игру. Путь к браузеру — переменная EDGE (по умолчанию Edge в Windows).

import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DEFAULT_EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

/**
 * Запускает браузер с чистым профилем.
 * @param {{ port?: number, browser?: string }} [options]
 */
export async function launchBrowser({ port = 9381, browser = process.env.EDGE || DEFAULT_EDGE } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'sp-devices-'));
  const proc = spawn(browser, [
    '--headless',
    '--disable-gpu',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--window-size=1280,720',
    'about:blank',
  ]);
  let targets = [];
  for (let i = 0; i < 75 && !targets.some((t) => t.type === 'page'); i += 1) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    } catch {
      // Браузер ещё запускается.
    }
    if (!targets.some((t) => t.type === 'page')) await sleep(200);
  }
  const page = targets.find((t) => t.type === 'page');
  if (!page) {
    proc.kill();
    throw new Error(`Браузер не запустился: ${browser}`);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  let id = 0;
  const pending = new Map();
  /** Ошибки страницы: исключения и console.error. */
  const errors = [];
  /** Подписки на события протокола: метод → обработчики. */
  const handlers = new Map();
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.method) for (const fn of handlers.get(m.method) ?? []) fn(m.params);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push(`исключение: ${d.exception?.description ?? d.text}`.slice(0, 400));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`.slice(0, 400));
    }
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      id += 1;
      pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  await call('Runtime.enable');
  await call('Page.enable');

  const api = {
    call,
    errors,
    /** Подписка на событие протокола (например, Fetch.requestPaused). @returns {() => void} отписка */
    on(method, fn) {
      if (!handlers.has(method)) handlers.set(method, new Set());
      handlers.get(method).add(fn);
      return () => handlers.get(method).delete(fn);
    },
    /** Открывает адрес и ждёт загрузки. */
    async go(url, waitMs = 1500) {
      await call('Page.navigate', { url });
      await sleep(waitMs);
    },
    /** Выполняет выражение в странице (можно async) и возвращает значение. */
    async js(expression) {
      const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`js: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`.slice(0, 600));
      return r.result?.value;
    },
    /** Ждёт, пока выражение станет истинным. @returns {Promise<boolean>} */
    async waitFor(expression, timeoutMs = 3000) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        if (await api.js(`Boolean(${expression})`)) return true;
        await sleep(50);
      }
      return false;
    },
    /** Скрипт, который выполняется в каждой новой странице до её кода. */
    async onNewDocument(source) {
      await call('Page.addScriptToEvaluateOnNewDocument', { source });
    },
    /** Экран устройства: размер в CSS-пикселях, плотность, сенсор. */
    async emulate({ width, height, dpr = 1, mobile = false, touch = false }) {
      await call('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: dpr,
        mobile,
        screenOrientation: width >= height ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 },
      });
      await call('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    },
    /** Замедление процессора (1 — без замедления). */
    async throttle(rate) {
      await call('Emulation.setCPUThrottlingRate', { rate });
    },
    /** Касание пальцем: нажать, (сдвинуть), отпустить. */
    async touch(x, y, { holdMs = 60, moveTo = null } = {}) {
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      if (moveTo) {
        const steps = 4;
        for (let i = 1; i <= steps; i += 1) {
          await call('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: x + ((moveTo.x - x) * i) / steps, y: y + ((moveTo.y - y) * i) / steps, id: 1 }],
          });
        }
      }
      await sleep(holdMs);
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    /** Клавиша клавиатуры. */
    async key(code, key = code) {
      const base = { code, key, windowsVirtualKeyCode: { Enter: 13, Escape: 27 }[key] ?? key.toUpperCase().charCodeAt(0) };
      await call('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
      await sleep(40);
      await call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async shot(file) {
      const r = await call('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async close() {
      // В Windows proc.kill() не закрывает Edge (запущенный процесс передаёт работу другому): оставшийся браузер
      // держал порт отладки, и следующий прогон подключался к нему со старым кэшем (17в). Просим браузер закрыться сам.
      await Promise.race([call('Browser.close').catch(() => {}), sleep(2000)]);
      ws.close();
      proc.kill();
      setTimeout(() => {
        try {
          rmSync(profile, { recursive: true, force: true });
        } catch {
          // Профиль может быть ещё занят браузером — временная папка, не страшно.
        }
      }, 1000);
    },
  };
  return api;
}

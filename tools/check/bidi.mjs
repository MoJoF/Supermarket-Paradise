// Управление headless Firefox по WebDriver BiDi (этап 17г, S17г-1а). Без новых пакетов: только ws.
// Инструмент разработки: не входит в игру. Путь к браузеру — переменная FIREFOX.
// Интерфейс совпадает с браузером из cdp.mjs в той части, что нужна check:browsers:
// go, js, waitFor, keyHold, press, shot, errors, close.

import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_FIREFOX = 'C:/Program Files/Mozilla Firefox/firefox.exe';

/** event.code → значение клавиши WebDriver (спецклавиши — символы из диапазона U+E000). */
const WD_KEYS = {
  Escape: '\uE00C',
  Enter: '\uE007',
  ArrowUp: '\uE013',
  ArrowDown: '\uE015',
  ArrowLeft: '\uE012',
  ArrowRight: '\uE014',
  Space: ' ',
};
const wdKey = (code) => WD_KEYS[code] ?? (code.startsWith('Key') ? code.slice(3).toLowerCase() : code);

/**
 * Запускает Firefox с чистым профилем.
 * @param {{ port?: number, browser?: string, width?: number, height?: number }} [options]
 */
export async function launchFirefox({ port = 9445, browser = process.env.FIREFOX || DEFAULT_FIREFOX, width = 1280, height = 720 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'sp-firefox-'));
  // Без окна «Firefox по умолчанию», без обновлений и телеметрии во время проверки.
  writeFileSync(join(profile, 'user.js'), [
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("app.update.disabledForTesting", true);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
  ].join('\n'));
  const proc = spawn(browser, ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', String(port), 'about:blank']);
  let ws = null;
  for (let i = 0; i < 100 && !ws; i += 1) {
    try {
      ws = await new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}/session`, { maxPayload: 256 * 1024 * 1024 });
        socket.once('open', () => resolve(socket));
        socket.once('error', reject);
      });
    } catch {
      // Браузер ещё запускается.
      await sleep(200);
    }
  }
  if (!ws) {
    proc.kill();
    throw new Error(`Firefox не запустился: ${browser}`);
  }

  let id = 0;
  const pending = new Map();
  /** Ошибки страницы: исключения и console.error. */
  const errors = [];
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'log.entryAdded' && m.params.level === 'error') {
      errors.push(`${m.params.type === 'javascript' ? 'исключение' : 'console.error'}: ${m.params.text}`.slice(0, 400));
    }
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      id += 1;
      pending.set(id, (m) => (m.type === 'error' ? reject(new Error(`${method}: ${m.error} ${m.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });

  await call('session.new', { capabilities: {} });
  const tree = await call('browsingContext.getTree', {});
  const context = tree.contexts[0].context;
  await call('browsingContext.setViewport', { context, viewport: { width, height } });
  await call('session.subscribe', { events: ['log.entryAdded'] });

  const api = {
    name: 'firefox',
    errors,
    async go(url, waitMs = 1500) {
      await call('browsingContext.navigate', { context, url, wait: 'complete' });
      await sleep(waitMs);
    },
    async reload(waitMs = 1500) {
      await call('browsingContext.reload', { context, wait: 'complete' });
      await sleep(waitMs);
    },
    /** Выполняет выражение в странице (можно с await) и возвращает значение (через JSON). */
    async js(expression) {
      const r = await call('script.evaluate', {
        expression: `(async () => JSON.stringify(await (${expression})))()`,
        target: { context },
        awaitPromise: true,
        resultOwnership: 'none',
      });
      if (r.type === 'exception') throw new Error(`js: ${r.exceptionDetails.text}`.slice(0, 600));
      return r.result.type === 'string' ? JSON.parse(r.result.value) : undefined;
    },
    async waitFor(expression, timeoutMs = 3000) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        if (await api.js(`Boolean(${expression})`)) return true;
        await sleep(50);
      }
      return false;
    },
    /** Держит клавишу (event.code) ms миллисекунд. */
    async keyHold(code, ms) {
      const value = wdKey(code);
      await call('input.performActions', {
        context,
        actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value }, { type: 'pause', duration: ms }, { type: 'keyUp', value }] }],
      });
      await call('input.releaseActions', { context });
    },
    async press(code) {
      await api.keyHold(code, 60);
    },
    /** Скрипт до кода каждой новой страницы. @returns {Promise<() => Promise<void>>} снять */
    async addInit(source) {
      const { script } = await call('script.addPreloadScript', { functionDeclaration: `() => { ${source} }` });
      return () => call('script.removePreloadScript', { script });
    },
    async shot(file) {
      const r = await call('browsingContext.captureScreenshot', { context });
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async version() {
      return `Firefox ${await api.js('navigator.userAgent.match(/Firefox\\/([\\d.]+)/)?.[1] ?? "?"')}`;
    },
    async close() {
      await Promise.race([call('browser.close').catch(() => {}), sleep(3000)]);
      ws.close();
      proc.kill();
      setTimeout(() => {
        try {
          rmSync(profile, { recursive: true, force: true });
        } catch {
          // Профиль может быть ещё занят браузером — временная папка, не страшно.
        }
      }, 1500);
    },
  };
  return api;
}

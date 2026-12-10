// Этап 17в, S17в-1а: неожиданные ошибки — уведомление не чаще раза в 30 с, без перерыва 3 с — игра остановлена.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ErrorWatch, FATAL_AFTER_MS, NOTICE_INTERVAL_MS, isUnexpectedError } from '../../client/src/core/error-watch.js';
import { FatalErrorScreen } from '../../client/src/core/fatal-error-screen.js';
import { USER_MESSAGES } from '../../client/src/core/user-messages.js';

test('одиночная ошибка — уведомление, следующее — не раньше чем через 30 с', () => {
  const watch = new ErrorWatch();
  assert.equal(watch.record(1000), 'notice');
  assert.equal(watch.record(5000), null);
  assert.equal(watch.record(1000 + NOTICE_INTERVAL_MS - 1), null);
  assert.equal(watch.record(1000 + NOTICE_INTERVAL_MS), 'notice');
  assert.equal(watch.fatal, false);
});

test('ошибки каждый кадр 3 с — игра остановлена, потом молчание', () => {
  const watch = new ErrorWatch();
  const verdicts = [];
  for (let t = 0; t <= FATAL_AFTER_MS + 100; t += 16) verdicts.push(watch.record(t));
  assert.equal(verdicts[0], 'notice');
  assert.equal(verdicts.filter((v) => v === 'fatal').length, 1);
  assert.ok(verdicts.indexOf('fatal') * 16 >= FATAL_AFTER_MS);
  assert.equal(watch.fatal, true);
  assert.equal(watch.record(10000), null);
});

test('ошибки с перерывами — игра не останавливается', () => {
  const watch = new ErrorWatch();
  for (let t = 0; t < 20000; t += 1000) assert.notEqual(watch.record(t), 'fatal');
  // Серия 2 с, перерыв, снова 2 с — счёт начинается заново.
  const watch2 = new ErrorWatch();
  for (let t = 0; t < 2000; t += 20) watch2.record(t);
  for (let t = 4000; t < 6000; t += 20) assert.notEqual(watch2.record(t), 'fatal');
});

test('что считается неожиданной ошибкой', () => {
  assert.equal(isUnexpectedError('update', new Error('x')), true);
  assert.equal(isUnexpectedError('render', 'строка'), true);
  assert.equal(isUnexpectedError('window', new TypeError('x')), true);
  assert.equal(isUnexpectedError('window', 'ResizeObserver loop completed with undelivered notifications.'), false);
  assert.equal(isUnexpectedError('promise', new Error('x')), true);
  const refused = new Error('play() failed');
  refused.name = 'NotAllowedError';
  assert.equal(isUnexpectedError('promise', refused), false);
  assert.equal(isUnexpectedError('promise', undefined), false);
  for (const source of ['save', 'settings', 'assets', 'sprites', 'font', 'service-worker', 'start']) {
    assert.equal(isUnexpectedError(source, new Error('x')), false, source);
  }
});

/** Разметка окна без браузера. */
function fakeRoot() {
  const el = () => ({ textContent: '', listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, focus() { this.focused = true; } });
  const parts = { '.fatal-title': el(), '.fatal-hint': el(), '[data-fatal="reload"]': el() };
  return { hidden: true, parts, querySelector: (s) => parts[s] };
}

test('окно «Игра остановлена»: тексты, кнопка, клавиша E, кнопка A геймпада после отпускания', () => {
  const root = fakeRoot();
  let reloads = 0;
  const docListeners = {};
  let poll = null;
  let pads = [{ buttons: [{ pressed: true }] }]; // A удерживается с игры
  const screen = new FatalErrorScreen(root, {
    reload: () => { reloads += 1; },
    getGamepads: () => pads,
    setInterval: (fn) => { poll = fn; },
    doc: { addEventListener: (type, fn) => { docListeners[type] = fn; } },
  });
  assert.equal(root.parts['.fatal-title'].textContent, USER_MESSAGES.internalFatalTitle);
  assert.equal(root.parts['[data-fatal="reload"]'].textContent, USER_MESSAGES.reload);
  screen.show();
  assert.equal(root.hidden, false);
  assert.equal(root.parts['[data-fatal="reload"]'].focused, true);

  root.parts['[data-fatal="reload"]'].listeners.click();
  assert.equal(reloads, 1);
  docListeners.keydown({ code: 'KeyE', key: 'e', preventDefault() {} });
  assert.equal(reloads, 2);
  docListeners.keydown({ code: 'KeyW', key: 'w', preventDefault() {} });
  assert.equal(reloads, 2);

  poll(); // A всё ещё удерживается — не считается
  assert.equal(reloads, 2);
  pads = [{ buttons: [{ pressed: false }] }];
  poll();
  pads = [{ buttons: [{ pressed: true }] }];
  poll();
  assert.equal(reloads, 3);
});

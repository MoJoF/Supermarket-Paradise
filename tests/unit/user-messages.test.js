// Этап 17в: тексты ошибок для игрока — понятные, без технических подробностей (ERROR_HANDLING §2.4, S17в-2а).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USER_MESSAGES, storageFailureText } from '../../client/src/core/user-messages.js';
import { writeSave } from '../../client/src/game/save/save-store.js';
import { saveProfile, defaultSettings } from '../../client/src/settings/settings-store.js';
import { Game } from '../../client/src/game/game.js';
import { NetClient } from '../../client/src/net/net-client.js';

/** Признаки технического текста: адрес, исключение, пустое значение, код. */
const TECHNICAL = [/wss?:\/\//i, /https?:\/\//i, /Error\b/, /undefined/, /null/, /\[object/, /\bat \S+:\d+/, /[A-Z]{2,}_[A-Z]{2,}/];

function assertPlayerText(text) {
  assert.equal(typeof text, 'string');
  assert.ok(text.length > 0);
  for (const pattern of TECHNICAL) assert.doesNotMatch(text, pattern, `технический текст: ${text}`);
}

test('справочник: все тексты понятные, без технических подробностей', () => {
  for (const text of Object.values(USER_MESSAGES)) assertPlayerText(text);
});

test('ошибка хранилища: нехватка места и запрет браузера — разные тексты', () => {
  const quota = new Error('The quota has been exceeded.');
  quota.name = 'QuotaExceededError';
  assert.equal(storageFailureText(quota), USER_MESSAGES.saveQuota);
  const denied = new Error('Access is denied for this document.');
  denied.name = 'SecurityError';
  assert.equal(storageFailureText(denied), USER_MESSAGES.saveBlocked);
  assert.equal(storageFailureText(undefined), USER_MESSAGES.saveBlocked);
});

test('сохранение не записалось: игроку — текст из справочника, причина — для журнала', () => {
  const broken = {
    getItem: () => null,
    setItem: () => {
      const error = new Error('Access is denied for this document.');
      error.name = 'SecurityError';
      throw error;
    },
    removeItem: () => {},
  };
  const result = writeSave(broken, new Game());
  assert.equal(result.ok, false);
  assert.equal(result.message, USER_MESSAGES.saveBlocked);
  assert.match(result.reason, /SecurityError/);
  assertPlayerText(result.message);

  const none = writeSave(null, new Game());
  assert.equal(none.message, USER_MESSAGES.saveBlocked);
});

test('настройки не записались: отказ с причиной (предупреждение игроку — в main.js, S17в-4а)', () => {
  const broken = { getItem: () => null, setItem: () => { throw new Error('denied'); } };
  assert.equal(saveProfile(broken, defaultSettings(), 'general').ok, false);
  assert.equal(saveProfile(null, defaultSettings(), 'general').ok, false);
});

test('нет связи с сервером: текст без адреса сервера', async () => {
  class FailingSocket {
    constructor() {
      setTimeout(() => this.onerror?.(), 0);
    }
    close() {}
  }
  const client = new NetClient({ game: new Game(), storage: null, url: 'ws://192.0.2.1:8081', WebSocketImpl: FailingSocket });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const result = await client.connect('Игрок');
    assert.equal(result.ok, false);
    assert.equal(result.reason, USER_MESSAGES.serverUnreachable);
    assertPlayerText(result.reason);
  } finally {
    console.warn = warn;
    client.disconnect();
  }
});

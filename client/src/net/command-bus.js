// Отправка команд интерфейса (этап 14а). Панели компьютера не меняют магазин сами: они вызывают sendCommand.
// Одиночная игра — команда выполняется сразу в локальной симуляции; мультиплеер — уходит на сервер
// (транспорт ставит net-client), ответ приходит позже. Результат всегда — Promise.

import { executeCommand } from '../game/commands.js';

/** @type {((command: object) => Promise<object>) | null} */
let transport = null;
let counter = 0;

/** Транспорт мультиплеера; null — одиночная игра. */
export function setCommandTransport(fn) {
  transport = fn;
}

export const isNetworked = () => transport !== null;

/**
 * Уникальный ID команды. crypto.randomUUID есть только в защищённом контексте (https / localhost),
 * а игра по локальной сети открывается по http — поэтому запасной вариант.
 */
export function newCommandId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  counter += 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * @param {import('../game/game.js').Game} game
 * @param {string} action  см. COMMAND_ACTIONS
 * @param {object} [payload]
 * @returns {Promise<{ ok: boolean, code: string, reason?: string }>}
 */
export function sendCommand(game, action, payload = {}) {
  const command = { commandId: newCommandId(), action, payload };
  if (transport) return transport(command);
  return Promise.resolve(executeCommand(game, game.focusSession.id, command));
}

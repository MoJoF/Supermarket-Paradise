// Этап 14а: команды интерфейса (game/commands.js) — проверка прав и параметров, повтор по commandId (docs/03 §10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../../client/src/game/game.js';
import { executeCommand, COMMAND_HISTORY_LIMIT } from '../../client/src/game/commands.js';
import { sendCommand } from '../../client/src/net/command-bus.js';

/** Игра, где у Host ('local') открыт компьютер. */
function withComputer() {
  const game = new Game();
  game.openComputer();
  return game;
}

let n = 0;
const cmd = (action, payload = {}, commandId = `c${(n += 1)}`) => ({ commandId, action, payload });

test('повтор команды с тем же ID не списывает деньги второй раз и возвращает прежний результат', () => {
  const game = withComputer();
  const before = game.balanceCents;
  const command = cmd('staff.hire', { role: 'cashier' });
  const first = executeCommand(game, 'local', command);
  assert.equal(first.ok, true);
  const afterFirst = game.balanceCents;
  assert.ok(afterFirst < before);
  const again = executeCommand(game, 'local', command);
  assert.equal(again.repeated, true);
  assert.equal(again.memberId, first.memberId);
  assert.equal(game.balanceCents, afterFirst);
  assert.equal(game.staff.members.length, 1);
});

test('команды компьютера — только тому, у кого он открыт', () => {
  const game = new Game();
  game.addSession({ id: 'p2' });
  const result = executeCommand(game, 'p2', cmd('day.toggle'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NOT_ALLOWED');
  assert.equal(game.day.phase, 'closed');
  game.openComputer();
  assert.equal(executeCommand(game, 'local', cmd('day.toggle')).ok, true);
  assert.equal(game.day.phase, 'open');
});

test('неизвестный игрок, неизвестная команда, неверные параметры — отказ без изменений', () => {
  const game = withComputer();
  const balance = game.balanceCents;
  assert.equal(executeCommand(game, 'nobody', cmd('day.toggle')).code, 'NO_PLAYER');
  assert.equal(executeCommand(game, 'local', cmd('money.add', { cents: 1e9 })).code, 'BAD_COMMAND');
  assert.equal(executeCommand(game, 'local', cmd('price.set', { productId: 'bread', cents: 1.5 })).code, 'BAD_COMMAND');
  assert.equal(executeCommand(game, 'local', cmd('price.set', { productId: 'gold', cents: 100 })).code, 'BAD_COMMAND');
  assert.equal(executeCommand(game, 'local', cmd('order.place', { lines: 'all' })).code, 'BAD_COMMAND');
  assert.equal(executeCommand(game, 'local', cmd('staff.hire', { role: '__proto__' })).code, 'BAD_COMMAND');
  assert.equal(executeCommand(game, 'local', { action: 'day.toggle' }).code, 'BAD_COMMAND');
  assert.equal(executeCommand(game, 'local', cmd('constructor')).code, 'BAD_COMMAND');
  assert.equal(game.balanceCents, balance);
  assert.equal(game.day.phase, 'closed');
});

test('отказ правил игры запоминается: повтор не выполняется заново', () => {
  const game = withComputer();
  game.balanceCents = 0;
  const command = cmd('expansion.buy', { sceneId: 'hall' });
  const first = executeCommand(game, 'local', command);
  assert.equal(first.ok, false);
  assert.equal(first.code, 'REFUSED');
  game.balanceCents = 1_000_000;
  assert.equal(executeCommand(game, 'local', command).ok, false, 'повтор — прежний результат');
  assert.equal(game.expansions, 0);
});

test('commandId у каждого игрока свой; история ограничена', () => {
  const game = withComputer();
  game.addSession({ id: 'p2' });
  const a = executeCommand(game, 'local', cmd('menu.open', {}, 'same'));
  const b = executeCommand(game, 'p2', cmd('menu.open', {}, 'same'));
  assert.equal(a.repeated, undefined);
  assert.equal(b.repeated, undefined);
  for (let i = 0; i < COMMAND_HISTORY_LIMIT + 10; i += 1) executeCommand(game, 'local', cmd('menu.close'));
  assert.ok(game.commandResults.size <= COMMAND_HISTORY_LIMIT);
});

test('заказ и цены через команды; одиночная игра — sendCommand выполняет сразу', async () => {
  const game = withComputer();
  const order = await sendCommand(game, 'order.place', { lines: [{ productId: 'bread', boxes: 1 }] });
  assert.equal(order.ok, true);
  assert.equal(order.boxes, 1);
  const price = await sendCommand(game, 'price.set', { productId: 'bread', cents: 250 });
  assert.equal(price.ok, true);
  assert.equal(game.market.retailPrice('bread'), 250);
});

// Достижения (docs/12; список утверждён пользователем 2026-12-07).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, AchievementBook, CARDS, cardProgress } from '../../client/src/game/achievements/achievements.js';
import { Game } from '../../client/src/game/game.js';

test('достижения: 16 достижений, 40 карточек — каждая ступень отдельно, id не повторяются', () => {
  assert.equal(ACHIEVEMENTS.length, 16);
  assert.equal(CARDS.length, 40);
  assert.equal(new Set(CARDS.map((c) => c.id)).size, 40);
  assert.equal(CARDS.find((c) => c.id === 'revenue:4').name, 'Касса звенит IV');
  assert.equal(CARDS.find((c) => c.id === 'first-day:1').name, 'Первый день');
});

test('достижения: несколько ступеней сразу начисляются все; повторно — нет; процент по карточкам', () => {
  const game = new Game();
  game.ledger.grossRevenueCents = 150_000_00; // $150 000 — ступени I, II, III
  const book = new AchievementBook();
  const gained = book.check(game).map((c) => c.id);
  assert.deepEqual(gained.filter((id) => id.startsWith('revenue')), ['revenue:1', 'revenue:2', 'revenue:3']);
  assert.deepEqual(book.check(game), []);
  assert.equal(book.percent, Math.floor((book.earned.size / 40) * 100));
  const fourth = CARDS.find((c) => c.id === 'revenue:4');
  assert.equal(cardProgress(fourth, game), 0.15);
});

test('достижения: после поражения не начисляются (docs/12 §10)', () => {
  const game = new Game();
  game.stats.thievesCaught = 5;
  game.defeat = { day: 1, reason: 'Аренда', stats: {} };
  assert.deepEqual(new AchievementBook().check(game), []);
});

test('игра: найм, скидка и пустая коробка считаются; новое достижение — уведомлением', () => {
  const game = new Game();
  game.staff.hire(game, 'loader');
  assert.equal(game.stats.staffHired, 1);
  game.applyMoney('boxes', 8_00);
  assert.equal(game.stats.boxesTrashed, 1);
  game.update(0.6, { move: { x: 0, y: 0 } });
  assert.ok(game.achievements.earned.has('hired:1'));
  assert.ok(game.notifications.queue.some((n) => n.text === 'Достижение: Команда I') || game.notifications.visible.some((n) => n.text === 'Достижение: Команда I'));
});

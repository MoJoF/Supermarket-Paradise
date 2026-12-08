// Этап 16г: сводка автоигры (tools/balance/autoplay.mjs) — таблицы Markdown для отчёта.
//   node tools/balance/summary.mjs [--out process/16g_balance]  → <out>/summary.md

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const args = process.argv.slice(2);
const i = args.indexOf('--out');
const dir = resolve(ROOT, i >= 0 ? args[i + 1] : 'process/16g_balance');
const ORDER = ['cautious', 'greedy', 'growth', 'idle', 'no-clean'];
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => ORDER.indexOf(a.slice(0, -5)) - ORDER.indexOf(b.slice(0, -5)));
const $ = (cents) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const stat = (values, f = (x) => x) => {
  if (values.length === 0) return '—';
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? f(avg) : `${f(avg)} (${f(min)}…${f(max)})`;
};
const lines = ['# Автоигра 16г — сводка', '', 'Среднее по прогонам, в скобках — худший…лучший.', ''];

lines.push('| Стратегия | Дней прожито | Поражение | Баланс в конце | Выручка за всё время | Уровень | Репутация в конце | Покупателей в день (1 / 10 / последний) |');
lines.push('|---|---|---|---|---|---|---|---|');
const all = {};
for (const file of files) {
  const data = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  all[data.strategy] = data;
  const runs = data.results;
  const defeats = runs.filter((r) => r.defeatDay);
  const dayServed = (n) => runs.map((r) => r.rows[Math.min(n, r.rows.length) - 1]?.served ?? 0);
  lines.push(
    `| ${data.label} | ${stat(runs.map((r) => r.rows.length), Math.round)} | ${defeats.length ? `${defeats.length} из ${runs.length}, день ${stat(defeats.map((r) => r.defeatDay), Math.round)}` : 'нет'} | ${stat(runs.map((r) => r.rows.at(-1).balanceEnd ?? 0), $)} | ${stat(runs.map((r) => r.rows.reduce((s, x) => s + x.revenue, 0)), $)} | ${stat(runs.map((r) => r.rows.at(-1).level), Math.round)} | ${stat(runs.map((r) => r.rows.at(-1).reputation), Math.round)} | ${Math.round(avgOf(dayServed(1)))} / ${Math.round(avgOf(dayServed(10)))} / ${Math.round(avgOf(runs.map((r) => r.rows.at(-1).served)))} |`,
  );
}
function avgOf(v) {
  return v.reduce((a, b) => a + b, 0) / v.length;
}

for (const data of Object.values(all)) {
  lines.push('', `## ${data.label}`, '', data.text, '');
  lines.push('| День | Баланс утром след. дня | Выручка | Расходы | Прибыль | Пришло / обслужено / ушли ни с чем | Репутация | Штрафы: очередь / грязь / нет товара | Восст. | Стеллажей / сотрудников / расширений |');
  lines.push('|---:|---|---|---|---|---|---|---|---|---|');
  const days = Math.max(...data.results.map((r) => r.rows.length));
  for (let d = 0; d < days; d += 1) {
    const rows = data.results.map((r) => r.rows[d]).filter(Boolean);
    if (rows.length === 0) continue;
    const a = (f) => avgOf(rows.map(f));
    const alive = rows.length < data.results.length ? ` (${rows.length} из ${data.results.length})` : '';
    lines.push(
      `| ${d + 1}${alive} | ${$(a((r) => r.balanceEnd ?? 0))} | ${$(a((r) => r.revenue))} | ${$(a((r) => r.expenses))} | ${$(a((r) => r.profit))} | ${Math.round(a((r) => r.planned))} / ${Math.round(a((r) => r.served))} / ${Math.round(a((r) => r.leftEmpty))} | ${Math.round(a((r) => r.reputation))} | ${a((r) => r.rep.queue).toFixed(1)} / ${a((r) => r.rep.dirt).toFixed(1)} / ${a((r) => r.rep.missing).toFixed(1)} | ${a((r) => r.rep.recovery).toFixed(1)} | ${a((r) => r.shelves).toFixed(1)} / ${a((r) => r.staff).toFixed(1)} / ${a((r) => r.expansions).toFixed(1)} |`,
    );
  }
  const refused = {};
  for (const r of data.results) for (const [k, v] of Object.entries(r.refused)) refused[k] = (refused[k] ?? 0) + v;
  if (Object.keys(refused).length) lines.push('', `Отказы команд бота: ${Object.entries(refused).map(([k, v]) => `${k} — ${v}`).join('; ')}.`);
}
writeFileSync(join(dir, 'summary.md'), lines.join('\n') + '\n');
console.log(lines.slice(0, 12).join('\n'));

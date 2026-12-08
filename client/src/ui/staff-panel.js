// Вкладка компьютера «Персонал» (docs/06 §3–9, §17): найм с прогнозом расходов, список сотрудников,
// смена должности, повышение зарплаты, увольнение. Простой вариант до интерфейса этапа 12 (пользователь 2026-12-07).
// Эффективность — полоской без точного процента; бонус скорости от зарплаты и зарплата — точно (docs/06 §17).

import { MAX_EFFICIENCY, MAX_STAFF_NAME_LENGTH, ROLES, ROLE_IDS, ROLES_WITHOUT_TASKS, hireCostCents, raisedSalaryCents } from '../game/staff/roles.js';
import { StaffSystem } from '../game/staff/staff.js';
import { formatMoney } from '../rendering/hud.js';
import { escapeHtml as escape, holdRenderWhilePressed, isEditing } from './html.js';
import { sendCommand } from '../net/command-bus.js';

/** Чем занят сотрудник — для списка. */
export function memberStatus(member) {
  if (ROLES_WITHOUT_TASKS.has(member.role)) return 'нет задач';
  const task = member.task;
  if (!task) return member.role === 'guard' ? 'патрулирует снаружи' : 'ждёт в кабинете';
  if (task.type === 'chase') return 'преследует вора';
  if (task.type === 'collect') return 'подбирает товар';
  if (task.type === 'clean') return task.timer > 0 ? 'убирает пятно' : 'идёт к пятну';
  if (task.type === 'checkout') return member.seatedAt ? 'за кассой' : 'идёт к кассе';
  if (task.type === 'deliver') return member.carrying ? 'несёт коробку на склад' : 'идёт за коробкой';
  if (task.type === 'restock') return member.carrying ? 'пополняет стеллаж' : 'идёт за товаром';
  return '';
}

export class StaffPanel {
  /** @param {HTMLElement} root  панель вкладки */
  constructor(root) {
    this.root = root;
    this.game = null;
    this.message = '';
    this.renderedKey = '';
    holdRenderWhilePressed(root);
    root.addEventListener('click', (event) => this.#onClick(event));
    root.addEventListener('change', (event) => this.#onChange(event));
  }

  async #onClick(event) {
    const button = event.target.closest('button[data-action]');
    const game = this.game;
    if (!button || !game) return;
    const { action, role, id } = button.dataset;
    let result = { ok: true };
    if (action === 'hire') result = await sendCommand(game, 'staff.hire', { role });
    if (action === 'raise') result = await sendCommand(game, 'staff.raise', { id });
    if (action === 'fire') result = await sendCommand(game, 'staff.fire', { id });
    this.message = result.ok ? '' : result.reason;
    this.renderedKey = '';
  }

  async #onChange(event) {
    const input = event.target.closest('input[data-action="name"]');
    if (input && this.game) {
      await sendCommand(this.game, 'staff.rename', { id: input.dataset.id, name: input.value });
      this.renderedKey = '';
      return;
    }
    const select = event.target.closest('select[data-action="role"]');
    if (!select || !this.game) return;
    const result = await sendCommand(this.game, 'staff.role', { id: select.dataset.id, role: select.value });
    this.message = result.ok ? '' : result.reason;
    if (!result.ok) {
      // Отказ виден сразу: пока список в фокусе, панель не перерисовывается — вернуть прежнюю должность
      // и показать причину на месте (баг пользователя 2026-12-07: смена «молча» не происходила).
      const member = this.game.staff.members.find((m) => m.id === select.dataset.id);
      if (member) select.value = member.pendingRole ?? member.role;
      const status = this.root.querySelector('.staff-message');
      if (status) status.textContent = result.reason;
    }
    this.renderedKey = '';
  }

  /** Перерисовка только при изменении данных: иначе клики и выбор в списке сбивались бы каждый кадр. */
  update(game) {
    this.game = game;
    const staff = game.staff;
    const key = JSON.stringify([
      this.message,
      game.balanceCents,
      staff.slots,
      staff.members.map((m) => [m.id, m.name, m.role, m.pendingRole, m.salaryCents, m.raised, Math.floor(m.efficiency / 10), memberStatus(m)]),
    ]);
    if (key === this.renderedKey || isEditing(this.root)) return;
    this.renderedKey = key;
    this.root.innerHTML = this.#html(game);
  }

  #html(game) {
    const staff = game.staff;
    const perRole = ROLE_IDS.filter((role) => staff.members.some((m) => m.role === role)).map((role) => {
      const list = staff.members.filter((m) => m.role === role);
      const sum = list.reduce((s, m) => s + m.salaryCents, 0);
      return `${ROLES[role].name}: ${list.length} — ${formatMoney(sum)}`;
    });
    const hireRows = ROLE_IDS.map((role) => {
      const reason = staff.hireBlockReason(game, role);
      const after = staff.dailySalaryCents + ROLES[role].salaryCents;
      return `<tr>
        <td class="cell-wrap">${ROLES[role].name}${ROLES_WITHOUT_TASKS.has(role) ? ' <span class="staff-dim">(нет задач)</span>' : ''}</td>
        <td>${formatMoney(ROLES[role].salaryCents)}/д</td>
        <td>найм ${formatMoney(hireCostCents(role))}, итого ${formatMoney(after)}/д</td>
        <td class="cell-wrap">${reason ? `<span class="staff-dim">${escape(reason)}</span>` : `<button type="button" data-action="hire" data-role="${role}">Нанять</button>`}</td>
      </tr>`;
    }).join('');
    const memberRows = staff.members.map((m) => {
      // Должность без свободного слота выбрать нельзя — она видна, но неактивна.
      const options = ROLE_IDS.map((role) => {
        const current = (m.pendingRole ?? m.role) === role;
        const full = !current && role !== m.role && staff.countRole(role) >= staff.slots[role];
        return `<option value="${role}"${current ? ' selected' : ''}${full ? ' disabled' : ''}>${ROLES[role].name}${full ? ' (нет слота)' : ''}</option>`;
      }).join('');
      const pending = m.pendingRole ? ` → ${ROLES[m.pendingRole].name} после задачи` : '';
      const bonus = StaffSystem.speedBonusPercent(m);
      const fill = Math.round((m.efficiency / MAX_EFFICIENCY) * 100);
      const raise = m.raised
        ? `<span class="staff-note">скорость +${bonus}%</span>`
        : `<button type="button" data-action="raise" data-id="${m.id}">Повысить: ${formatMoney(raisedSalaryCents(m))}/д, +30%</button>`;
      return `<tr>
        <td><input type="text" data-action="name" data-id="${m.id}" maxlength="${MAX_STAFF_NAME_LENGTH}" value="${escape(m.name)}" placeholder="${escape(ROLES[m.role].name)}" aria-label="Имя сотрудника"></td>
        <td><select data-action="role" data-id="${m.id}" aria-label="Должность">${options}</select>${escape(pending)}</td>
        <td><span class="efficiency-bar" title="Эффективность"><span style="width:${fill}%"></span></span></td>
        <td class="cell-wrap">${escape(memberStatus(m))}</td>
        <td>${formatMoney(m.salaryCents)}/д</td>
      </tr>
      <tr class="staff-actions">
        <td></td>
        <td colspan="4">${raise} <button type="button" data-action="fire" data-id="${m.id}">Уволить</button></td>
      </tr>`;
    }).join('');
    return `
      <p>Зарплаты в день: ${formatMoney(staff.dailySalaryCents)}${perRole.length ? ' (' + perRole.map(escape).join('; ') + ')' : ''}</p>
      <h3>Найм <span class="staff-dim">— сразу 3 зарплаты; зарплата списывается с завтрашнего утра</span></h3>
      <table class="panel-table">${hireRows}</table>
      <h3>Сотрудники</h3>
      ${staff.members.length ? `<table class="panel-table">${memberRows}</table>` : '<p>Сотрудников нет</p>'}
      <p class="staff-message" role="status">${escape(this.message)}</p>`;
  }
}

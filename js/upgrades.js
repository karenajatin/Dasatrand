/* ==========================================================================
   DASATREND — Upgrade Department (+100% Task Doubling)
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  function countAffordable(state) {
    let count = 0;
    C.TASK_ORDER.forEach((id) => {
      const cost = C.getTaskUpgradeCost(id, state.taskUpgrades[id] || 0);
      if (cost !== null && state.cash >= cost) count += 1;
    });
    return count;
  }

  function buyTaskUpgrade(app, taskId) {
    const state = app.state;
    const def = C.TASK_DEPARTMENTS[taskId];
    if (!def) return;
    const lv = state.taskUpgrades[taskId] || 0;
    const cost = C.getTaskUpgradeCost(taskId, lv);
    if (cost === null) return;
    if (state.cash < cost) {
      U.showToast('Insufficient Funds', `Need ${U.formatMoney(cost - state.cash)} more.`, 'error');
      U.playSound('error');
      return;
    }

    state.cash = C.roundMoney(Math.max(0, state.cash - cost));
    state.taskUpgrades[taskId] = lv + 1;
    state.lastUndo = {
      kind: 'upgrade',
      taskId,
      prevLevel: lv,
      newLevel: lv + 1,
      cost,
      createdAt: Date.now()
    };
    const newReward = C.getTaskReward(taskId, lv + 1);

    S.addLedgerEntry(state, 'upgrade', `Upgraded ${def.deptName}`, `Lv ${lv} → Lv ${lv + 1} (${U.formatMoney(newReward)}/task)`, -cost);
    S.recordHistorySnapshot(state, true);

    U.playSound('upgrade');
    U.showCashFloat(-cost);
    U.showToast('Upgraded!', `${def.name} Lv ${lv + 1} · ${U.formatMoney(newReward)}/task`, 'success');
    app.onStateChanged();
  }

  function undoLastUpgrade(app) {
    const state = app.state;
    const u = state.lastUndo;
    if (!u || u.kind !== 'upgrade') return false;
    const def = C.TASK_DEPARTMENTS[u.taskId];
    if (!def || state.taskUpgrades[u.taskId] !== u.newLevel) {
      state.lastUndo = null;
      app.onStateChanged();
      return false;
    }

    state.taskUpgrades[u.taskId] = u.prevLevel;
    state.cash = C.roundMoney(state.cash + u.cost);
    state.lastUndo = null;

    S.addLedgerEntry(state, 'upgrade', `Undo: ${def.name}`, `Lv ${u.newLevel} → Lv ${u.prevLevel}`, u.cost);
    S.recordHistorySnapshot(state, true);

    U.playSound('click');
    U.showCashFloat(u.cost);
    U.showToast('Undone', `${def.name} → Lv ${u.prevLevel} · +${U.formatMoney(u.cost)}`, 'info');
    app.onStateChanged();
    return true;
  }

  function renderTaskUpgradeCard(state, id) {
    const def = C.TASK_DEPARTMENTS[id];
    const lv = state.taskUpgrades[id] || 0;
    const max = def.maxLevel;
    const currReward = C.getTaskReward(id, lv);
    const nextReward = lv < max ? C.getTaskReward(id, lv + 1) : currReward;
    const cost = C.getTaskUpgradeCost(id, lv);
    const affordable = cost !== null && state.cash >= cost;
    const shortfall = cost !== null ? Math.max(0, C.roundMoney(cost - state.cash)) : 0;
    const pips = Array.from({ length: max }, (_, i) => `<span class="step-pip ${i < lv ? 'filled' : ''}"></span>`).join('');

    return `
      <div class="card upgrade-card" style="--upg-accent:${def.accent}">
        <div class="upgrade-head">
          <div style="display:flex;gap:12px;align-items:flex-start;">
            <div class="upgrade-icon">${U.icon(def.icon)}</div>
            <div>
              <h3 style="font-size:15px;font-weight:700;">${U.escapeHtml(def.name)}</h3>
              <p style="font-size:12px;color:var(--text-muted);">${U.escapeHtml(def.deptName)} · +100% per level</p>
            </div>
          </div>
          <span class="tag ${lv === max ? 'tag-purple' : lv > 0 ? 'tag-green' : 'tag-muted'} tabular">Lv ${lv} / ${max}</span>
        </div>

        <div class="step-pips" aria-label="Level ${lv} of ${max}">${pips}</div>

        <div class="upgrade-preview">
          <div class="preview-col">
            <span class="preview-label">Current</span>
            <span class="preview-val tabular">${U.formatMoney(currReward)}</span>
          </div>
          <div class="preview-arrow">${U.icon('arrowRight')}</div>
          <div class="preview-col" style="text-align:right;">
            <span class="preview-label">${lv < max ? `Lv ${lv + 1} (2×)` : 'Max'}</span>
            <span class="preview-val tabular ${lv < max ? 'text-green' : 'text-purple'}">${lv < max ? U.formatMoney(nextReward) : 'MAXED'}</span>
          </div>
        </div>

        ${lv < max ? `
          <button type="button" class="btn ${affordable ? 'btn-primary' : 'btn-secondary'} btn-block" data-upgrade-task="${id}" ${affordable ? '' : 'disabled'}>
            ${affordable ? `${U.icon('upgrades')} Upgrade · ${U.formatMoney(cost)}` : `Need ${U.formatMoney(shortfall)} (${U.formatMoney(cost)})`}
          </button>
        ` : `<button type="button" class="btn btn-secondary btn-block" disabled>${U.icon('check')} Max</button>`}
      </div>
    `;
  }

  function render(app) {
    const container = document.getElementById('view-upgrades');
    if (!container) return;
    const state = app.state;

    const u = state.lastUndo;
    const undoBtnHtml = u && u.kind === 'upgrade' && C.TASK_DEPARTMENTS[u.taskId]
      ? `<button type="button" class="btn btn-sm btn-secondary" id="upg-undo-btn">${U.icon('refresh')} Undo ${U.escapeHtml(C.TASK_DEPARTMENTS[u.taskId].name)} (+${U.formatMoney(u.cost)})</button>`
      : '';

    container.innerHTML = `
      <div class="stack-lg">
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
            <h3 style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-secondary);">Departments</h3>
            ${undoBtnHtml}
          </div>
          <div class="grid-2">${C.TASK_ORDER.map((id) => renderTaskUpgradeCard(state, id)).join('')}</div>
        </div>
      </div>
    `;

    const undoBtn = document.getElementById('upg-undo-btn');
    if (undoBtn) undoBtn.addEventListener('click', () => undoLastUpgrade(app));

    container.querySelectorAll('[data-upgrade-task]').forEach((btn) => {
      btn.addEventListener('click', () => buyTaskUpgrade(app, btn.getAttribute('data-upgrade-task')));
    });
  }

  global.DTUpgrades = { countAffordable, buyTaskUpgrade, undoLastUpgrade, render };
})(window);

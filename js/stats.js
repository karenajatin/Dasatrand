/* ==========================================================================
   DASATREND — Statistics & Activity Ledger
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  let activeFilter = 'all';

  function render(app) {
    const container = document.getElementById('view-stats');
    if (!container) return;
    const state = app.state;

    const totalCompleted = S.getTotalTasksCompleted(state);
    const totalAttempts = C.TASK_ORDER.reduce((sum, id) => sum + ((state.taskStats[id] && state.taskStats[id].attempts) || 0), 0);
    const overallAcc = totalAttempts > 0 ? Math.round((totalCompleted / totalAttempts) * 100) : 0;

    const taskRows = C.TASK_ORDER.map((id) => {
      const def = C.TASK_DEPARTMENTS[id];
      const st = state.taskStats[id];
      const acc = st.attempts > 0 ? Math.round((st.completed / st.attempts) * 100) : 0;
      const avg = st.completed > 0 ? st.earned / st.completed : 0;
      return `
        <tr>
          <td><strong>${U.escapeHtml(def.name)}</strong><div class="text-muted" style="font-size:11.5px;">${U.escapeHtml(def.deptName)} · Lv ${state.taskUpgrades[id] || 0}</div></td>
          <td class="num">${st.completed}</td>
          <td class="num">${st.failed}</td>
          <td class="num"><span class="tag ${acc >= 80 ? 'tag-green' : acc >= 50 ? 'tag-amber' : 'tag-muted'}">${acc}%</span></td>
          <td class="num">${st.bestStreak}</td>
          <td class="num">${U.formatMoney(avg)}</td>
          <td class="num text-green"><strong>${U.formatMoney(st.earned)}</strong></td>
        </tr>
      `;
    }).join('');

    const filtered = state.ledger.filter((e) => activeFilter === 'all' || e.type === activeFilter).slice(0, 40);
    const ledgerRows = filtered.length === 0
      ? `<tr><td colspan="4" class="empty-state">No transactions match this filter yet.</td></tr>`
      : filtered.map((e) => {
          const isRem = e.currency === 'rem';
          const amtText = isRem ? U.formatRem(e.amount, true) : U.formatMoney(e.amount, true);
          const amtClass = e.amount >= 0 ? (isRem ? 'text-amber' : 'text-green') : 'text-red';
          const tagClass = isRem ? 'tag-amber' : (e.type === 'task' ? 'tag-purple' : 'tag-blue');
          return `
          <tr>
            <td class="mono text-muted" style="white-space:nowrap;font-size:11.5px;">${U.formatTime(e.t)}</td>
            <td><span class="tag ${tagClass}">${isRem ? 'REM' : e.type}</span></td>
            <td><strong>${U.escapeHtml(e.title)}</strong><div class="text-muted" style="font-size:11.5px;">${U.escapeHtml(e.detail)}</div></td>
            <td class="num ${amtClass}"><strong>${amtText}</strong></td>
          </tr>
        `;
        }).join('');

    container.innerHTML = `
      <div class="stack-lg">
        <div class="grid-kpi">
          <div class="kpi-card" style="--kpi-accent:var(--green-400)">
            <div class="kpi-top"><span class="kpi-label">Cash</span><span class="kpi-icon">${U.icon('wallet')}</span></div>
            <div class="kpi-value tabular text-green">${U.formatMoney(state.cash)}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:var(--blue-400)">
            <div class="kpi-top"><span class="kpi-label">Lifetime</span><span class="kpi-icon">${U.icon('award')}</span></div>
            <div class="kpi-value tabular">${U.formatMoney(state.lifetimeEarnings)}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:var(--purple-400)">
            <div class="kpi-top"><span class="kpi-label">Accuracy</span><span class="kpi-icon">${U.icon('check')}</span></div>
            <div class="kpi-value tabular">${overallAcc}%</div>
            <div class="kpi-meta">${totalCompleted} / ${totalAttempts}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:var(--amber-400)">
            <div class="kpi-top"><span class="kpi-label">Upgrades</span><span class="kpi-icon">${U.icon('upgrades')}</span></div>
            <div class="kpi-value tabular">${S.getTotalUpgradesOwned(state)}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${U.icon('tasks')} Tasks</h3>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Task</th><th class="num">Completed</th><th class="num">Failed</th><th class="num">Accuracy</th><th class="num">Best Streak</th><th class="num">Avg Payout</th><th class="num">Total Earned</th></tr></thead>
              <tbody>${taskRows}</tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header" style="flex-wrap:wrap;">
            <h3 class="card-title">${U.icon('clock')} Ledger</h3>
            <div class="tabs">
              ${['all', 'task', 'upgrade'].map((f) => `
                <button type="button" class="tab-btn ${activeFilter === f ? 'active' : ''}" data-ledger-filter="${f}">
                  ${f[0].toUpperCase() + f.slice(1)}
                </button>
              `).join('')}
            </div>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Time</th><th>Type</th><th>Description</th><th class="num">Amount</th></tr></thead>
              <tbody>${ledgerRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-ledger-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = btn.getAttribute('data-ledger-filter');
        render(app);
      });
    });
  }

  global.DTStats = { render };
})(window);

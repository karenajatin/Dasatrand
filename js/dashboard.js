/* ==========================================================================
   DASATREND — Dashboard (Animated Cash Card, Separate Actions, Level Ring)
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  function niceStep(range, targetTicks) {
    const rough = Math.max(1, range / Math.max(1, targetTicks));
    const exp = Math.floor(Math.log10(rough));
    const frac = rough / Math.pow(10, exp);
    let nice = 1;
    if (frac <= 1) nice = 1;
    else if (frac <= 2) nice = 2;
    else if (frac <= 2.5) nice = 2.5;
    else if (frac <= 5) nice = 5;
    else nice = 10;
    return nice * Math.pow(10, exp);
  }

  function buildGrowthChartSvg(history) {
    const pts = (history && history.length > 0)
      ? history
      : [{ t: Date.now(), cash: 0, lifetime: 0 }];

    const hasActivity = pts.some((d) => (d.lifetime || 0) > 0 || (d.cash || 0) > 0);
    const data = pts.length === 1 ? [pts[0], { ...pts[0], t: pts[0].t + 1000 }] : pts;

    const W = 680;
    const H = 225;
    const padL = 56;
    const padR = 20;
    const padT = 18;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    let rawMax = hasActivity ? 10 : 20;
    data.forEach((d) => {
      rawMax = Math.max(rawMax, d.lifetime || 0, d.cash || 0);
    });

    const step = niceStep(Math.max(4, rawMax), 4);
    const minVal = 0;
    const maxVal = Math.max(step * 4, Math.ceil(rawMax / step) * step);
    const range = maxVal - minVal;

    const xOf = (i) => padL + (i / (data.length - 1)) * plotW;
    const yOf = (v) => padT + plotH - ((v - minVal) / range) * plotH;

    let gridHtml = '';
    const tickCount = Math.min(6, Math.max(2, Math.round(range / step)));
    for (let g = 0; g <= tickCount; g++) {
      const val = minVal + (range * g) / tickCount;
      const y = yOf(val).toFixed(1);
      const lbl = Math.abs(val) >= 1000 ? U.formatCompactMoney(val) : `$${Math.round(val)}`;
      gridHtml += `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="${val === 0 ? '' : '3 5'}" />
        <text x="${padL - 10}" y="${Number(y) + 4}" text-anchor="end" fill="#8496b0" font-size="11" font-family="ui-monospace, Menlo, monospace">${lbl}</text>
      `;
    }

    const makePath = (key) => data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(d[key] || 0).toFixed(1)}`).join(' ');
    const lifetimeLine = makePath('lifetime');
    const cashLine = makePath('cash');
    const zeroY = yOf(0).toFixed(1);
    const lifetimeArea = `${lifetimeLine} L ${xOf(data.length - 1).toFixed(1)} ${zeroY} L ${xOf(0).toFixed(1)} ${zeroY} Z`;

    const last = data[data.length - 1];
    const startLbl = pts.length <= 1 ? 'Start' : U.formatTime(data[0].t);
    const endLbl = pts.length <= 1 ? 'Now' : U.formatTime(data[data.length - 1].t);

    return `
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Growth chart">
        <defs>
          <linearGradient id="dtAreaGreen" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#10b981" stop-opacity="0.38" />
            <stop offset="100%" stop-color="#10b981" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${gridHtml}
        ${hasActivity ? `
          <path d="${lifetimeArea}" fill="url(#dtAreaGreen)" />
          <path d="${lifetimeLine}" fill="none" stroke="#34d399" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />
          <path d="${cashLine}" fill="none" stroke="#38bdf8" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" />
          <circle cx="${xOf(data.length - 1).toFixed(1)}" cy="${yOf(last.lifetime || 0).toFixed(1)}" r="4.5" fill="#34d399" stroke="#060912" stroke-width="2" />
          <circle cx="${xOf(data.length - 1).toFixed(1)}" cy="${yOf(last.cash || 0).toFixed(1)}" r="3.5" fill="#38bdf8" stroke="#060912" stroke-width="1.5" />
        ` : `
          <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="rgba(52,211,153,0.45)" stroke-width="2" stroke-dasharray="6 5" />
          <circle cx="${padL}" cy="${zeroY}" r="4.5" fill="#34d399" />
          <text x="${padL + plotW / 2}" y="${padT + plotH / 2 + 4}" text-anchor="middle" fill="#b6c5da" font-size="13" font-weight="600">Complete 1 task to plot growth</text>
        `}
        <text x="${padL}" y="${H - 8}" fill="#8496b0" font-size="11">${startLbl}</text>
        <text x="${W - padR}" y="${H - 8}" text-anchor="end" fill="#8496b0" font-size="11">${endLbl}</text>
      </svg>
      <div class="chart-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#34d399"></span>Lifetime (${U.formatMoney(last.lifetime || 0)})</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#38bdf8"></span>Cash (${U.formatMoney(last.cash || 0)})</span>
      </div>
    `;
  }

  function buildTaskDonutSvg(state) {
    const items = C.TASK_ORDER.map((id) => ({
      color: C.TASK_DEPARTMENTS[id].accent,
      val: (state.taskStats[id] && state.taskStats[id].earned) || 0
    }));
    const total = items.reduce((s, x) => s + x.val, 0);
    const r = 56;
    const circ = 2 * Math.PI * r;
    if (total <= 0) {
      return `
        <div class="donut-box">
          <svg viewBox="0 0 140 140">
            <circle cx="70" cy="70" r="${r}" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="14" />
          </svg>
          <div class="donut-center">
            <span class="donut-center-val tabular">$0</span>
            <span class="donut-center-lbl">Earned</span>
          </div>
        </div>
      `;
    }

    let offset = 0;
    const circles = items.map((seg) => {
      if (seg.val <= 0) return '';
      const dash = (seg.val / total) * circ;
      const html = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${seg.color}" stroke-width="14" stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" />`;
      offset += dash;
      return html;
    }).join('');

    return `
      <div class="donut-box">
        <svg viewBox="0 0 140 140">
          <circle cx="70" cy="70" r="${r}" fill="none" stroke="rgba(148,163,184,0.10)" stroke-width="14" />
          ${circles}
        </svg>
        <div class="donut-center">
          <span class="donut-center-val tabular">${U.formatCompactMoney(total)}</span>
          <span class="donut-center-lbl">Earned</span>
        </div>
      </div>
    `;
  }

  function buildLevelRingSvg(level, pct, color) {
    const r = 40;
    const circ = 2 * Math.PI * r;
    const clamped = Math.max(0, Math.min(100, pct));
    const dash = (clamped / 100) * circ;
    return `
      <div class="ring-gauge">
        <svg viewBox="0 0 96 96">
          <circle cx="48" cy="48" r="${r}" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="8" />
          <circle cx="48" cy="48" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}" />
        </svg>
        <div class="ring-gauge-label">
          <span class="ring-gauge-pct tabular">Lv ${level}</span>
          <span class="ring-gauge-sub">${Math.round(clamped)}%</span>
        </div>
      </div>
    `;
  }

  function isMilestoneComplete(state, m) {
    if (m.type === 'tasks') return S.getTotalTasksCompleted(state) >= m.target;
    if (m.type === 'lifetime') return state.lifetimeEarnings >= m.target;
    if (m.type === 'upgrades') return S.getTotalUpgradesOwned(state) >= m.target;
    return false;
  }

  function render(app) {
    const container = document.getElementById('view-dashboard');
    if (!container) return;
    const state = app.state;

    const totalTasks = S.getTotalTasksCompleted(state);
    const affordableUpgrades = global.DTUpgrades.countAffordable(state);
    const totalTaskEarned = Math.max(1, state.taskIncome);
    const lvInfo = C.getPlayerLevelInfo(state.lifetimeEarnings);
    const lvColor = lvInfo.level > 0 ? '#34d399' : '#fbbf24';

    const breakdownRows = C.TASK_ORDER.map((id) => {
      const def = C.TASK_DEPARTMENTS[id];
      const earned = (state.taskStats[id] && state.taskStats[id].earned) || 0;
      const pct = state.taskIncome > 0 ? Math.min(100, (earned / totalTaskEarned) * 100) : 0;
      return `
        <div class="breakdown-row">
          <div class="breakdown-head"><span class="text-secondary">${U.escapeHtml(def.name)}</span><strong class="tabular" style="color:${def.accent}">${U.formatMoney(earned)}</strong></div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct.toFixed(1)}%;background:${def.accent}"></div></div>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div class="stack-lg">
        <!-- Redesigned Animated Cash Balance Card (with Integrated Animated Level Strip) -->
        <div class="cash-hero-card">
          <div class="cash-hero-sheen" aria-hidden="true"></div>
          <div class="cash-hero-top">
            <span class="cash-hero-badge">
              <span class="cash-pulse-dot" aria-hidden="true"></span>
              Cash Balance
            </span>
            <span class="cash-chip-icon" aria-hidden="true">${U.icon('wallet')}</span>
          </div>
          <div class="cash-hero-mid">
            <div class="cash-hero-left">
              <div class="cash-hero-amount tabular">${U.formatMoney(state.cash)}</div>
            </div>
            <div class="cash-level-side">
              <div class="cash-level-ring">
                ${buildLevelRingSvg(lvInfo.level, lvInfo.progressPct, lvColor)}
              </div>
              <div class="cash-level-side-meta tabular">
                <span class="cash-lv-title">Level ${lvInfo.level}</span>
                <span class="cash-need-lbl">Need <strong>${U.formatMoney(lvInfo.remaining)}</strong></span>
                <span class="cash-ratio-lbl">${U.formatCompactMoney(state.lifetimeEarnings)} / ${U.formatCompactMoney(lvInfo.nextThreshold)}</span>
                <div class="cash-side-bar"><div class="cash-level-bar-fill" style="width:${lvInfo.progressPct}%"></div></div>
              </div>
            </div>
          </div>

          <div class="cash-hero-foot">
            <div class="cash-stat-chip">
              <span class="cash-stat-lbl">Total Earned</span>
              <strong class="tabular">${U.formatMoney(state.lifetimeEarnings)}</strong>
            </div>
            <div class="cash-stat-divider" aria-hidden="true"></div>
            <div class="cash-stat-chip">
              <span class="cash-stat-lbl">Tasks Done</span>
              <strong class="tabular">${totalTasks}</strong>
            </div>
          </div>
        </div>

        <!-- Separate Action Button Below Cash Card -->
        <div class="dash-action-row" style="grid-template-columns:1fr;">
          <button type="button" class="btn btn-primary btn-lg dash-action-btn" data-goto="tasks" style="width:100%;">
            ${U.icon('tasks')} Open Task Center
          </button>
        </div>

        <!-- Global Property Loan Card (above Business / Stocks / Real Estate / Finance) -->
        ${(() => {
          const summary = global.DTLoans && global.DTLoans.getLoanSummary
            ? global.DTLoans.getLoanSummary(state)
            : { activeCount: 0, totalOwed: 0, monthlyEmiTotal: 0, loanReserve: 0 };
          const hasReserve = summary.loanReserve > 0;
          const subText = summary.activeCount > 0
            ? `${summary.activeCount} active · Due ${U.formatSmartMoney(summary.totalOwed)}${summary.monthlyEmiTotal > 0 ? ` · EMI ${U.formatSmartMoney(summary.monthlyEmiTotal)}` : ''}${hasReserve ? ` · Locked ${U.formatSmartMoney(summary.loanReserve)}` : ''}`
            : '8% Bank EMI · Up to 90% · 1–5 yrs';
          return `
            <div class="card" style="padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-color:${summary.activeCount > 0 ? 'rgba(245,158,11,0.45)' : 'var(--border-subtle)'};">
              <div>
                <strong style="font-size:14px;">Loans</strong>
                <div class="text-muted tabular" style="font-size:12px;">${subText}</div>
              </div>
              <button type="button" class="btn btn-sm ${summary.activeCount > 0 ? 'btn-secondary' : 'btn-primary'}" id="dash-get-loan-btn">
                ${summary.activeCount > 0 ? 'Manage' : 'Get Loan'}
              </button>
            </div>
          `;
        })()}

        <!-- 4 Highlighted Empire Modules (2x2 Grid above Growth Graph) -->
        <div class="empire-hub-grid" aria-label="Main modules">
          <button type="button" class="empire-hub-btn hub-business" data-hub="Business">
            <span class="hub-icon">${U.icon('business')}</span>
            <span class="hub-label">Business</span>
          </button>
          <button type="button" class="empire-hub-btn hub-stocks" data-hub="Stocks">
            <span class="hub-icon">${U.icon('trendingUp')}</span>
            <span class="hub-label">Stocks</span>
          </button>
          <button type="button" class="empire-hub-btn hub-realestate" data-hub="Real Estate">
            <span class="hub-icon">${U.icon('home')}</span>
            <span class="hub-label">Real Estate</span>
          </button>
          <button type="button" class="empire-hub-btn hub-finance" data-hub="Finance">
            <span class="hub-icon">${U.icon('dollar')}</span>
            <span class="hub-label">Finance</span>
          </button>
          <button type="button" class="empire-hub-btn hub-farming" data-hub="Farming">
            <span class="hub-icon">${U.icon('sprout')}</span>
            <span class="hub-label">Farming</span>
          </button>
        </div>

        <!-- Growth & Breakdown -->
        <div class="grid-2-uneven">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">${U.icon('stats')} Growth</h3>
              <span class="tag tag-green">Live</span>
            </div>
            <div class="chart-wrap">${buildGrowthChartSvg(state.history)}</div>
          </div>

          <div class="card">
            <div class="card-header" style="margin-bottom:8px;">
              <h3 class="card-title">${U.icon('layers')} Task Breakdown</h3>
            </div>
            <div class="donut-wrap">${buildTaskDonutSvg(state)}</div>
            <div class="breakdown-list">${breakdownRows}</div>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => app.navigate(btn.getAttribute('data-goto')));
    });

    const dashLoanBtn = container.querySelector('#dash-get-loan-btn');
    if (dashLoanBtn) dashLoanBtn.addEventListener('click', () => app.showLoanModal());

    container.querySelectorAll('[data-hub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-hub');
        U.playSound('click');
        if (name === 'Business') {
          app.navigate('business');
        } else if (name === 'Real Estate') {
          app.navigate('realestate');
        } else if (name === 'Farming') {
          app.navigate('farming');
        } else if (name === 'Finance') {
          app.showFinanceModal();
        } else {
          U.showToast(name, 'Coming next', 'info');
        }
      });
    });
  }

  global.DTDashboard = { isMilestoneComplete, render };
})(window);

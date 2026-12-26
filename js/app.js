/* ==========================================================================
   DASATREND — App Controller, Router, Auto-Save & Boot
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  const VIEW_META = {
    dashboard: { title: 'Dashboard', subtitle: 'Cash & Level' },
    tasks: { title: 'Task Center', subtitle: '4 mini-games' },
    upgrades: { title: 'Upgrades', subtitle: '2× per level' },
    stats: { title: 'Statistics', subtitle: 'Stats & ledger' },
    settings: { title: 'Settings', subtitle: 'Save & options' }
  };

  const VIEW_ORDER = ['dashboard', 'tasks', 'upgrades', 'stats', 'settings'];

  const app = {
    state: null,
    activeView: 'dashboard',
    saveInterval: null,
    lastKnownLevel: 0,

    init() {
      this.state = S.loadState();
      this.lastKnownLevel = C.getPlayerLevelInfo(this.state.lifetimeEarnings).level;
      this.injectStaticIcons();
      document.body.classList.toggle('reduce-motion', !this.state.settings.animationsEnabled);

      this.bindNavigation();
      this.bindGlobalKeys();
      this.checkMilestones(true);

      this.updateHud();
      this.renderActiveView();
      this.startLoops();
    },

    injectStaticIcons() {
      document.querySelectorAll('[data-icon]').forEach((el) => {
        el.innerHTML = U.icon(el.getAttribute('data-icon'));
      });
      const menuBtn = document.getElementById('menu-toggle-btn');
      if (menuBtn) menuBtn.innerHTML = U.icon('menu');
      const closeBtn = document.getElementById('sidebar-close-btn');
      if (closeBtn) closeBtn.innerHTML = U.icon('x');
    },

    bindNavigation() {
      const sidebar = document.getElementById('sidebar');
      const backdrop = document.getElementById('sidebar-backdrop');
      const closeDrawer = () => {
        sidebar.classList.remove('open');
        backdrop.classList.remove('open');
      };

      document.getElementById('menu-toggle-btn').addEventListener('click', () => {
        sidebar.classList.add('open');
        backdrop.classList.add('open');
      });
      const headerUndo = document.getElementById('header-undo-btn');
      if (headerUndo) {
        headerUndo.addEventListener('click', () => global.DTUpgrades.undoLastUpgrade(this));
      }
      document.getElementById('sidebar-close-btn').addEventListener('click', closeDrawer);
      backdrop.addEventListener('click', closeDrawer);

      document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.navigate(btn.getAttribute('data-view'));
          closeDrawer();
        });
      });
    },

    bindGlobalKeys() {
      document.addEventListener('keydown', (e) => {
        global.DTTasks.handleKeyDown(e, this);
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
        const idx = Number(e.key) - 1;
        if (e.key >= '1' && e.key <= '5' && VIEW_ORDER[idx]) {
          this.navigate(VIEW_ORDER[idx]);
        }
      });

      window.addEventListener('beforeunload', () => {
        if (this.state) S.saveState(this.state);
      });
    },

    navigate(viewId) {
      if (!VIEW_META[viewId]) return;
      if (viewId !== this.activeView) global.DTTasks.clearTimers();
      this.activeView = viewId;

      document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-view') === viewId);
      });
      document.querySelectorAll('.view[data-view]').forEach((sec) => {
        sec.classList.toggle('active', sec.getAttribute('data-view') === viewId);
      });

      document.getElementById('page-title').textContent = VIEW_META[viewId].title;
      document.getElementById('page-subtitle').textContent = VIEW_META[viewId].subtitle;

      this.renderActiveView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },

    renderActiveView() {
      if (this.activeView === 'dashboard') global.DTDashboard.render(this);
      else if (this.activeView === 'tasks') global.DTTasks.render(this);
      else if (this.activeView === 'upgrades') global.DTUpgrades.render(this);
      else if (this.activeView === 'stats') global.DTStats.render(this);
      else if (this.activeView === 'settings') global.DTSettings.render(this);
    },

    updateHud() {
      const s = this.state;
      const cashEl = document.getElementById('header-cash');
      if (cashEl) cashEl.textContent = U.formatMoney(s.cash);

      const undoBtn = document.getElementById('header-undo-btn');
      if (undoBtn) {
        const u = s.lastUndo;
        const canUndo = u && u.kind === 'upgrade' && C.TASK_DEPARTMENTS[u.taskId];
        undoBtn.classList.toggle('hidden', !canUndo);
        if (canUndo) {
          undoBtn.innerHTML = `${U.icon('refresh')} Undo`;
          undoBtn.title = `Undo ${C.TASK_DEPARTMENTS[u.taskId].name} Lv ${u.newLevel} (+${U.formatMoney(u.cost)})`;
        }
      }

      const aff = global.DTUpgrades.countAffordable(s);
      const upgBadge = document.getElementById('nav-badge-upgrades');
      if (upgBadge) {
        upgBadge.textContent = aff;
        upgBadge.classList.toggle('hidden', aff === 0);
      }

      const saveText = document.getElementById('save-indicator-text');
      if (saveText) saveText.textContent = `Saved ${U.formatRelativeTime(s.lastSavedAt)}`;
    },

    checkMilestones(silent) {
      const s = this.state;

      // Automatic Level Up notification (Lv 1 at $100, Lv 2 at $200, Lv 3 at $400...)
      const currLv = C.getPlayerLevelInfo(s.lifetimeEarnings).level;
      if (!silent && currLv > this.lastKnownLevel) {
        U.playSound('milestone');
        U.showToast(`Level Up! Level ${currLv}`, `Reached ${U.formatMoney(s.lifetimeEarnings)} lifetime earnings!`, 'milestone');
      }
      this.lastKnownLevel = currLv;

      C.MILESTONES.forEach((m) => {
        if (s.unlockedMilestones.includes(m.id)) return;
        if (global.DTDashboard.isMilestoneComplete(s, m)) {
          s.unlockedMilestones.push(m.id);
          if (!silent) {
            U.playSound('milestone');
            U.showToast(`Milestone: ${m.label}`, m.desc, 'milestone');
          }
        }
      });
    },

    onStateChanged(opts) {
      this.checkMilestones(false);
      S.saveState(this.state);
      this.updateHud();
      if (!opts || !opts.skipViewRender) this.renderActiveView();
    },

    replaceState(newState) {
      global.DTTasks.resetAllRounds(newState);
      this.state = newState;
      this.lastKnownLevel = C.getPlayerLevelInfo(newState.lifetimeEarnings).level;
      document.body.classList.toggle('reduce-motion', !this.state.settings.animationsEnabled);
      S.saveState(this.state);
      this.updateHud();
      this.renderActiveView();
    },

    startLoops() {
      if (this.saveInterval) clearInterval(this.saveInterval);
      this.saveInterval = setInterval(() => {
        S.recordHistorySnapshot(this.state, false);
        S.saveState(this.state);
        const saveText = document.getElementById('save-indicator-text');
        if (saveText) saveText.textContent = `Saved ${U.formatRelativeTime(this.state.lastSavedAt)}`;
      }, 10000);
    }
  };

  global.DTApp = app;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => app.init());
  } else {
    app.init();
  }
})(window);

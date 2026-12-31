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
    business: { title: 'Business', subtitle: 'Cloth & Shoe' },
    stocks: { title: 'Stock Market', subtitle: '21 live companies · $2 to $10M' },
    realestate: { title: 'Real Estate', subtitle: '1,000 properties · 300 India · 700 Global' },
    farming: { title: 'Farming', subtitle: 'Ready for setup' },
    stats: { title: 'Statistics', subtitle: 'Stats & ledger' },
    settings: { title: 'Settings', subtitle: 'Save & options' }
  };

  const VIEW_ORDER = ['dashboard', 'tasks', 'business', 'stocks', 'realestate', 'farming', 'stats', 'settings'];
  const ROUTE_STORAGE_KEY = 'dt_last_route';

  function saveLastRoute(view, business) {
    try {
      localStorage.setItem(ROUTE_STORAGE_KEY, JSON.stringify({ view: view || 'dashboard', business: business || null }));
    } catch (_) {}
  }

  function loadLastRoute() {
    try {
      const raw = localStorage.getItem(ROUTE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && VIEW_META[parsed.view]) {
          const safeView = parsed.view === 'upgrades' ? 'tasks' : parsed.view;
          return {
            view: safeView,
            business: parsed.business === 'cloth' || parsed.business === 'shoe' ? parsed.business : null
          };
        }
      }
    } catch (_) {}
    const hash = (window.location.hash || '').replace(/^#/, '');
    if (VIEW_META[hash]) return { view: hash, business: null };
    return { view: 'dashboard', business: null };
  }

  const app = {
    state: null,
    activeView: 'dashboard',
    activeBusiness: null,
    viewHistory: [],
    saveInterval: null,
    lastKnownLevel: 0,

    init() {
      this.state = S.loadState();
      this.lastKnownLevel = C.getPlayerLevelInfo(this.state.lifetimeEarnings).level;
      this.injectStaticIcons();
      document.body.classList.toggle('reduce-motion', !this.state.settings.animationsEnabled);

      const savedRoute = loadLastRoute();
      this.activeView = savedRoute.view;
      this.activeBusiness = savedRoute.view === 'business' ? savedRoute.business : null;

      this.bindNavigation();
      this.bindGlobalKeys();
      this.bindHistoryBack();
      this.bindZoomLock();
      this.runOfflineCatchUp();
      this.checkMilestones(true);

      this.updateHud();
      this.navigate(this.activeView, { skipHistory: true, preserveBusiness: true });
      this.startLoops();

      if (!this.state.account) {
        this.showOnboarding();
      }
    },

    bindZoomLock() {
      const isGlobeCanvas = (target) => Boolean(target && target.closest && target.closest('canvas'));
      document.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length > 1 && !isGlobeCanvas(e.target)) {
          e.preventDefault();
        }
      }, { passive: false });
      document.addEventListener('touchmove', (e) => {
        if (e.touches && e.touches.length > 1 && !isGlobeCanvas(e.target)) {
          e.preventDefault();
        }
      }, { passive: false });
      ['gesturestart', 'gesturechange', 'gestureend'].forEach((evt) => {
        document.addEventListener(evt, (e) => {
          if (!isGlobeCanvas(e.target)) e.preventDefault();
        }, { passive: false });
      });
      document.addEventListener('wheel', (e) => {
        if (e.ctrlKey && !isGlobeCanvas(e.target)) e.preventDefault();
      }, { passive: false });
    },

    showOnboarding() {
      const root = document.getElementById('onboarding-root');
      if (!root) return;
      root.classList.remove('hidden');

      const renderWelcome = () => {
        root.innerHTML = `
          <div class="onboarding-card">
            <div class="onboarding-logo" aria-hidden="true">
              <svg viewBox="0 0 32 32" fill="none">
                <rect x="2" y="2" width="28" height="28" rx="8" fill="url(#obLogoGrad)" />
                <path d="M9 21L14 15.5L18 18.5L23.5 11" stroke="#04130d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M19.5 11H23.5V15" stroke="#04130d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
                <defs>
                  <linearGradient id="obLogoGrad" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
                    <stop stop-color="#34d399" />
                    <stop offset="1" stop-color="#059669" />
                  </linearGradient>
                </defs>
              </svg>
            </div>
            <h1 class="onboarding-title">DASATREND</h1>
            <p class="onboarding-sub">Start from $0 · 10 min = 1 day</p>
            <button type="button" class="btn-google" id="ob-google-btn">
              <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
                <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
                <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
                <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C41.2 35.2 44 30 44 24c0-1.3-.1-2.6-.4-3.9z"/>
              </svg>
              Continue with Google
            </button>
          </div>
        `;
        document.getElementById('ob-google-btn').addEventListener('click', () => {
          U.playSound('click');
          renderForm();
        });
      };

      const renderForm = () => {
        const opts = C.COUNTRIES.map((c) => `<option value="${U.escapeHtml(c)}">${U.escapeHtml(c)}</option>`).join('');
        root.innerHTML = `
          <div class="onboarding-card" style="text-align:left;">
            <h2 style="font-size:20px;font-weight:800;margin-bottom:4px;">Create Account</h2>
            <p class="form-hint" style="margin-bottom:16px;">Time starts on confirm (10 min = 1 day)</p>
            <form id="ob-profile-form" class="stack-md">
              <div class="form-group">
                <label class="form-label" for="ob-name">Name</label>
                <input id="ob-name" class="input" type="text" maxlength="32" placeholder="Your name" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="ob-age">Age</label>
                <input id="ob-age" class="input tabular" type="number" min="10" max="100" placeholder="18" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="ob-country">Country</label>
                <select id="ob-country" class="select" required>${opts}</select>
              </div>
              <div id="ob-err" class="form-error hidden"></div>
              <button type="submit" class="btn btn-primary btn-lg btn-block">Confirm &amp; Start</button>
            </form>
          </div>
        `;
        document.getElementById('ob-name').focus();
        document.getElementById('ob-profile-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const name = (document.getElementById('ob-name').value || '').trim().replace(/\s+/g, ' ');
          const age = Math.floor(Number(document.getElementById('ob-age').value));
          const country = document.getElementById('ob-country').value;
          const errEl = document.getElementById('ob-err');

          if (name.length < 2) {
            errEl.textContent = 'Enter a valid name (2+ chars).';
            errEl.classList.remove('hidden');
            return;
          }
          if (!Number.isFinite(age) || age < 10 || age > 100) {
            errEl.textContent = 'Enter age between 10 and 100.';
            errEl.classList.remove('hidden');
            return;
          }

          this.state.account = {
            name,
            age,
            country,
            provider: 'google',
            createdAt: Date.now()
          };
          S.saveState(this.state);
          root.classList.add('hidden');
          root.innerHTML = '';
          U.playSound('milestone');
          U.showToast(`Welcome, ${name}!`, 'Day 1 started', 'success');
          this.updateHud();
          this.renderActiveView();
        });
      };

      renderWelcome();
    },

    injectStaticIcons() {
      document.querySelectorAll('[data-icon]').forEach((el) => {
        el.innerHTML = U.icon(el.getAttribute('data-icon'));
      });
      const menuBtn = document.getElementById('menu-toggle-btn');
      if (menuBtn) menuBtn.innerHTML = U.icon('menu');
      const backBtn = document.getElementById('header-back-btn');
      if (backBtn) backBtn.innerHTML = `${U.icon('arrowLeft')}<span class="back-btn-label">Back</span>`;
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
      const headerBack = document.getElementById('header-back-btn');
      if (headerBack) {
        headerBack.addEventListener('click', () => this.goBack());
      }
      const headerUndo = document.getElementById('header-undo-btn');
      if (headerUndo) {
        headerUndo.addEventListener('click', () => global.DTUpgrades.undoLastUpgrade(this));
      }
      const headerProfile = document.getElementById('header-profile-btn');
      if (headerProfile) {
        headerProfile.addEventListener('click', () => this.showProfileModal());
      }
      const sidebarProfile = document.getElementById('sidebar-profile-card');
      if (sidebarProfile) {
        sidebarProfile.addEventListener('click', () => {
          closeDrawer();
          this.showProfileModal();
        });
      }
      document.getElementById('sidebar-close-btn').addEventListener('click', closeDrawer);
      backdrop.addEventListener('click', closeDrawer);

      document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.navigate(btn.getAttribute('data-view'));
          closeDrawer();
        });
      });

      const navFinance = document.getElementById('nav-finance-btn');
      if (navFinance) {
        navFinance.addEventListener('click', () => {
          closeDrawer();
          this.showFinanceModal();
        });
      }

      const navLoan = document.getElementById('nav-loan-btn');
      if (navLoan) {
        navLoan.addEventListener('click', () => {
          closeDrawer();
          this.showLoanModal();
        });
      }

      document.querySelectorAll('.nav-item[data-nav-soon]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.getAttribute('data-nav-soon');
          closeDrawer();
          const root = document.getElementById('modal-root');
          if (!root) return;
          const backdrop = document.createElement('div');
          backdrop.className = 'modal-backdrop';
          backdrop.innerHTML = `
            <div class="modal-card" role="dialog" aria-modal="true" aria-label="${U.escapeHtml(name)}">
              <div class="modal-header">
                <h3>${U.escapeHtml(name)}</h3>
                <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
              </div>
              <div class="modal-body">
                <p class="text-secondary" style="font-size:14px;">${U.escapeHtml(name)} module is coming next.</p>
              </div>
            </div>
          `;
          const close = () => backdrop.remove();
          backdrop.querySelector('[data-close]').addEventListener('click', close);
          backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
          root.innerHTML = '';
          root.appendChild(backdrop);
        });
      });
    },

    bindGlobalKeys() {
      document.addEventListener('keydown', (e) => {
        global.DTTasks.handleKeyDown(e, this);
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
        const idx = Number(e.key) - 1;
        if (e.key >= '1' && e.key <= '7' && VIEW_ORDER[idx]) {
          this.navigate(VIEW_ORDER[idx]);
        }
      });

      const saveNow = () => {
        if (this.state) {
          this.state.lastActiveAt = Date.now();
          S.saveState(this.state);
        }
      };
      const wakeCatchUp = () => {
        if (this.runOfflineCatchUp()) {
          this.updateHud();
          this.renderActiveView();
        }
      };

      window.addEventListener('beforeunload', saveNow);
      window.addEventListener('pagehide', saveNow);
      window.addEventListener('pageshow', wakeCatchUp);
      window.addEventListener('focus', wakeCatchUp);

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) saveNow();
        else wakeCatchUp();
      });
    },

    runOfflineCatchUp() {
      if (!this.state) return false;
      const now = Date.now();
      const last = Number(this.state.lastActiveAt) || 0;
      if (last <= 0) {
        this.state.lastActiveAt = now;
        return false;
      }
      const elapsedSec = Math.min(30 * 24 * 3600, Math.floor((now - last) / 1000));
      if (elapsedSec < 3) return false;
      this.state.lastActiveAt = now;
      let changed = false;
      if (global.DTFactory && global.DTFactory.tick(this, elapsedSec)) changed = true;
      if (global.DTShoe && global.DTShoe.tick(this, elapsedSec)) changed = true;
      if (global.DTRealEstate && global.DTRealEstate.tick(this, elapsedSec)) changed = true;
      if (global.DTFarming && typeof global.DTFarming.tick === 'function' && global.DTFarming.tick(this, elapsedSec)) changed = true;
      if (global.DTLoans && typeof global.DTLoans.tickLending === 'function' && global.DTLoans.tickLending(this, elapsedSec)) changed = true;
      if (global.DTStocks && typeof global.DTStocks.tick === 'function') global.DTStocks.tick(this, now);
      if (this.checkLoans()) changed = true;
      S.saveState(this.state);
      return changed;
    },

    bindHistoryBack() {
      if (!window.history || !window.history.pushState) return;
      try {
        window.history.replaceState({ view: this.activeView || 'dashboard', taskOpen: false }, '', `#${this.activeView || 'dashboard'}`);
      } catch (_) {}

      window.addEventListener('popstate', (e) => {
        const st = e.state;
        // Close open modal first if present
        const modalRoot = document.getElementById('modal-root');
        if (modalRoot && modalRoot.children.length > 0) {
          modalRoot.innerHTML = '';
        }
        // Close mobile drawer if open
        const sidebar = document.getElementById('sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        if (sidebar && sidebar.classList.contains('open')) {
          sidebar.classList.remove('open');
          if (backdrop) backdrop.classList.remove('open');
        }

        if (st && VIEW_META[st.view]) {
          if (st.view === 'tasks') {
            global.DTTasks.setMobileTaskOpen(Boolean(st.taskOpen));
          } else {
            global.DTTasks.closeMobileTask();
          }
          this.navigate(st.view, { skipHistory: true });
        } else {
          // Fallback: always land safely back on Dashboard instead of exiting
          global.DTTasks.closeMobileTask();
          this.navigate('dashboard', { skipHistory: true });
        }
      });
    },

    updateBackButton() {
      const btn = document.getElementById('header-back-btn');
      if (!btn) return;
      const inTaskDetail = this.activeView === 'tasks' && global.DTTasks && typeof global.DTTasks.isMobileTaskOpen === 'function' && global.DTTasks.isMobileTaskOpen();
      const inSubBusiness = this.activeView === 'business' && Boolean(this.activeBusiness);
      const show = this.activeView !== 'dashboard' || inTaskDetail || inSubBusiness;
      btn.classList.toggle('hidden', !show);
      if (!show) return;
      const labelEl = btn.querySelector('.back-btn-label');
      if (inTaskDetail) {
        btn.setAttribute('aria-label', 'Back to Task Center');
        btn.title = 'Back to Task Center';
        if (labelEl) labelEl.textContent = 'Tasks';
      } else if (inSubBusiness) {
        btn.setAttribute('aria-label', 'Back to Businesses');
        btn.title = 'Back to Businesses';
        if (labelEl) labelEl.textContent = 'Businesses';
      } else {
        const prev = this.viewHistory.length > 0 ? this.viewHistory[this.viewHistory.length - 1] : 'dashboard';
        const prevTitle = (VIEW_META[prev] && VIEW_META[prev].title) || 'Dashboard';
        btn.setAttribute('aria-label', `Back to ${prevTitle}`);
        btn.title = `Back to ${prevTitle}`;
        if (labelEl) labelEl.textContent = 'Back';
      }
    },

    goBack() {
      const modalRoot = document.getElementById('modal-root');
      if (modalRoot && modalRoot.children.length > 0) {
        modalRoot.innerHTML = '';
        U.playSound('click');
        return;
      }
      if (this.activeView === 'tasks' && global.DTTasks && typeof global.DTTasks.isMobileTaskOpen === 'function' && global.DTTasks.isMobileTaskOpen()) {
        const taskBack = document.getElementById('task-back-btn');
        if (taskBack) {
          taskBack.click();
        } else {
          global.DTTasks.closeMobileTask();
          global.DTTasks.render(this);
        }
        this.updateBackButton();
        return;
      }
      if (this.activeView === 'business' && this.activeBusiness) {
        this.activeBusiness = null;
        saveLastRoute(this.activeView, this.activeBusiness);
        U.playSound('click');
        this.renderBusinessView();
        this.updateBackButton();
        return;
      }
      while (this.viewHistory.length > 0) {
        const prev = this.viewHistory.pop();
        if (prev && VIEW_META[prev] && prev !== this.activeView) {
          U.playSound('click');
          this.navigate(prev, { skipHistory: true, isBack: true });
          return;
        }
      }
      if (this.activeView !== 'dashboard') {
        U.playSound('click');
        this.navigate('dashboard', { isBack: true });
      }
    },

    navigate(viewId, opts) {
      if (!VIEW_META[viewId]) return;
      const skipHistory = opts && opts.skipHistory;
      const preserveBusiness = opts && opts.preserveBusiness;
      const isBack = opts && opts.isBack;
      const prevView = this.activeView;
      if (prevView && prevView !== viewId && !skipHistory && !isBack) {
        if (this.viewHistory[this.viewHistory.length - 1] !== prevView) {
          this.viewHistory.push(prevView);
          if (this.viewHistory.length > 25) this.viewHistory.shift();
        }
      }
      if (viewId !== this.activeView) global.DTTasks.clearTimers();
      if (viewId === 'tasks' && !skipHistory) global.DTTasks.closeMobileTask();
      if (viewId === 'business' && !skipHistory && !preserveBusiness) this.activeBusiness = null;
      this.activeView = viewId;
      saveLastRoute(this.activeView, this.activeBusiness);

      if (!skipHistory && window.history && window.history.pushState) {
        const cur = window.history.state;
        if (!cur || cur.view !== viewId || cur.taskOpen) {
          try {
            window.history.pushState({ view: viewId, taskOpen: false }, '', `#${viewId}`);
          } catch (_) {}
        }
      }

      document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-view') === viewId);
      });
      document.querySelectorAll('.view[data-view]').forEach((sec) => {
        sec.classList.toggle('active', sec.getAttribute('data-view') === viewId);
      });

      document.getElementById('page-title').textContent = VIEW_META[viewId].title;
      document.getElementById('page-subtitle').textContent = VIEW_META[viewId].subtitle;

      if (viewId !== 'realestate' && global.DTGlobe && typeof global.DTGlobe.unmount === 'function') {
        global.DTGlobe.unmount();
      }
      const remPillNav = document.getElementById('header-rem-pill');
      if (remPillNav) remPillNav.classList.toggle('hidden', viewId !== 'realestate');
      this.renderActiveView();
      this.updateBackButton();
      window.scrollTo(0, 0);
    },

    renderActiveView() {
      if (this.activeView === 'dashboard') global.DTDashboard.render(this);
      else if (this.activeView === 'tasks') global.DTTasks.render(this);
      else if (this.activeView === 'upgrades') global.DTUpgrades.render(this);
      else if (this.activeView === 'business') this.renderBusinessView();
      else if (this.activeView === 'stocks' && global.DTStocks) global.DTStocks.render(this);
      else if (this.activeView === 'realestate' && global.DTRealEstate) global.DTRealEstate.render(this);
      else if (this.activeView === 'farming' && global.DTFarming) global.DTFarming.render(this);
      else if (this.activeView === 'stats') global.DTStats.render(this);
      else if (this.activeView === 'settings') global.DTSettings.render(this);
    },

    renderBusinessView() {
      const container = document.getElementById('view-business');
      if (!container) return;

      const cf = global.DTFactory ? global.DTFactory.ensureFactory(this.state) : null;
      const cr = cf ? global.DTFactory.getRates(cf) : { isRunning: false };
      const sf = global.DTShoe ? global.DTShoe.ensureShoe(this.state) : null;
      const sr = sf ? global.DTShoe.getRates(sf) : { isRunning: false };

      const businesses = [
        {
          id: 'cloth',
          name: 'Cloth Factory',
          sub: '22 tiers · Tailors & Looms',
          icon: 'layers',
          accent: '#10b981',
          isRunning: Boolean(cr.isRunning),
          revenue: Number(cf && cf.totalRevenue) || 0,
          started: Boolean(cf && (cf.spaceTier > 0 || (cf.totalRevenue || 0) > 0))
        },
        {
          id: 'shoe',
          name: 'Shoe Company',
          sub: '25 tiers · 4-Stage Line',
          icon: 'briefcase',
          accent: '#38bdf8',
          isRunning: Boolean(sr.isRunning),
          revenue: Number(sf && sf.totalRevenue) || 0,
          started: Boolean(sf && (sf.spaceTier > 0 || (sf.totalRevenue || 0) > 0))
        }
      ];

      // Active / earning businesses always stay first at the top
      businesses.sort((a, b) => {
        const scoreA = (a.isRunning ? 1000000000000 : 0) + (a.started ? 1000000000 : 0) + a.revenue;
        const scoreB = (b.isRunning ? 1000000000000 : 0) + (b.started ? 1000000000 : 0) + b.revenue;
        return scoreB - scoreA;
      });

      // Business button hub (sorted active/earning cards; Loan button lives on main Dashboard)
      if (!this.activeBusiness) {
        container.innerHTML = `
          <div class="stack-md">
            <div class="grid-2" style="gap:12px;">
              ${businesses.map((biz) => {
                const badge = biz.isRunning
                  ? `<span class="tag tag-green">Active</span>`
                  : biz.revenue > 0
                    ? `<span class="tag tag-blue">Earning</span>`
                    : biz.started
                      ? `<span class="tag tag-amber">Setup</span>`
                      : `<span class="tag tag-muted">Start</span>`;
                return `
                  <button type="button" class="card" data-biz-open="${biz.id}" style="text-align:left;cursor:pointer;padding:16px;display:flex;flex-direction:column;gap:12px;border-color:${biz.isRunning ? 'rgba(16,185,129,0.55)' : 'var(--border-subtle)'};">
                    <div style="display:flex;align-items:center;justify-content:space-between;width:100%;">
                      <span class="kpi-icon ${biz.isRunning ? 'green' : 'blue'}" style="width:40px;height:40px;">${U.icon(biz.icon)}</span>
                      ${badge}
                    </div>
                    <div>
                      <div style="font-size:16px;font-weight:800;color:var(--text-primary);">${biz.name}</div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">${biz.sub}</div>
                    </div>
                    <div style="display:flex;align-items:center;justify-content:space-between;width:100%;padding-top:8px;border-top:1px solid var(--border-subtle);font-size:12px;">
                      <span class="text-muted">Earned</span>
                      <strong class="tabular" style="color:${biz.revenue > 0 ? 'var(--accent-green)' : 'var(--text-primary)'};">${U.formatMoney(biz.revenue)}</strong>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;
        container.querySelectorAll('[data-biz-open]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.activeBusiness = btn.getAttribute('data-biz-open');
            saveLastRoute(this.activeView, this.activeBusiness);
            this.renderBusinessView();
            this.updateBackButton();
            window.scrollTo(0, 0);
          });
        });
        this.updateBackButton();
        return;
      }

      const isCloth = this.activeBusiness === 'cloth';
      container.innerHTML = `
        <div class="stack-md">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-secondary" id="biz-back-btn">← Businesses</button>
            <div class="filter-bar">
              ${businesses.map((biz) => `
                <button type="button" class="filter-pill ${this.activeBusiness === biz.id ? 'active' : ''}" data-biz-switch="${biz.id}">
                  ${biz.isRunning ? '● ' : ''}${biz.name}
                </button>
              `).join('')}
            </div>
          </div>
          <div id="biz-content"></div>
        </div>
      `;

      const backBtn = container.querySelector('#biz-back-btn');
      if (backBtn) backBtn.addEventListener('click', () => {
        this.activeBusiness = null;
        saveLastRoute(this.activeView, this.activeBusiness);
        this.renderBusinessView();
        this.updateBackButton();
      });
      container.querySelectorAll('[data-biz-switch]').forEach((b) => {
        b.addEventListener('click', () => {
          this.activeBusiness = b.getAttribute('data-biz-switch');
          saveLastRoute(this.activeView, this.activeBusiness);
          this.renderBusinessView();
        });
      });

      const inner = container.querySelector('#biz-content');
      if (isCloth && global.DTFactory) {
        const oldId = container.id;
        container.id = 'view-business-outer';
        inner.id = 'view-business';
        global.DTFactory.render(this);
        inner.id = 'biz-content';
        container.id = oldId;
      } else if (global.DTShoe) {
        inner.innerHTML = global.DTShoe.renderHtml(this);
        global.DTShoe.bindEvents(inner, this);
      }
    },

    checkLoans() {
      if (global.DTLoans && typeof global.DTLoans.checkLoans === 'function') {
        return global.DTLoans.checkLoans(this);
      }
      return false;
    },

    showLoanModal(initialTab) {
      if (global.DTLoans && typeof global.DTLoans.showLoanModal === 'function') {
        global.DTLoans.showLoanModal(this, initialTab);
      }
    },

    showFinanceModal() {
      if (global.DTLoans && typeof global.DTLoans.showFinanceModal === 'function') {
        global.DTLoans.showFinanceModal(this);
      }
    },

    showProfileModal() {
      const s = this.state;
      const acc = s.account;
      if (!acc) return;
      const root = document.getElementById('modal-root');
      if (!root) return;
      const clock = C.getGameClock(acc.createdAt);
      const lvInfo = C.getPlayerLevelInfo(s.lifetimeEarnings);
      const initial = (acc.name || '?').trim().charAt(0).toUpperCase();

      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="Profile">
          <div class="modal-header">
            <h3>Profile</h3>
            <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
          </div>
          <div class="modal-body stack-md">
            <div class="profile-modal-head">
              <span class="profile-avatar profile-avatar-lg">${U.escapeHtml(initial)}</span>
              <div>
                <div class="profile-modal-name">${U.escapeHtml(acc.name)}</div>
                <div class="profile-modal-sub">${U.escapeHtml(acc.country)} · Age ${acc.age}</div>
              </div>
              <span class="tag tag-blue tabular" style="margin-left:auto;">${C.formatGameDate(clock.day)}</span>
            </div>
            <div class="product-stats-row">
              <div><div class="pstat-label">Cash</div><div class="pstat-val tabular text-green">${U.formatMoney(s.cash)}</div></div>
              <div><div class="pstat-label">Level</div><div class="pstat-val tabular">Lv ${lvInfo.level}</div></div>
              <div><div class="pstat-label">Tasks</div><div class="pstat-val tabular">${S.getTotalTasksCompleted(s)}</div></div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-open-settings>${U.icon('settings')} Settings</button>
            <button type="button" class="btn btn-primary" data-close>Done</button>
          </div>
        </div>
      `;
      const close = () => backdrop.remove();
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
      backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
      backdrop.querySelector('[data-open-settings]').addEventListener('click', () => {
        close();
        this.navigate('settings');
      });
      root.appendChild(backdrop);
    },

    updateHud() {
      const s = this.state;
      const cashEl = document.getElementById('header-cash');
      if (cashEl) cashEl.textContent = U.formatMoney(s.cash);

      const remPill = document.getElementById('header-rem-pill');
      const remEl = document.getElementById('header-rem');
      if (remPill) remPill.classList.toggle('hidden', this.activeView !== 'realestate');
      if (remEl) remEl.textContent = U.formatRem(s.rem || 0);

      const dayPill = document.getElementById('header-day-pill');
      const dayEl = document.getElementById('header-day');
      const profBtn = document.getElementById('header-profile-btn');
      const profAv = document.getElementById('header-profile-avatar');
      const sbProf = document.getElementById('sidebar-profile-card');
      const sbAv = document.getElementById('sidebar-profile-avatar');
      const sbName = document.getElementById('sidebar-profile-name');
      const sbSub = document.getElementById('sidebar-profile-sub');
      if (dayPill && dayEl) {
        if (s.account) {
          const clock = C.getGameClock(s.account.createdAt);
          const minsLeft = Math.floor(clock.nextDayInSec / 60);
          const secsLeft = String(clock.nextDayInSec % 60).padStart(2, '0');
          const initial = (s.account.name || '?').trim().charAt(0).toUpperCase();
          dayEl.textContent = C.formatGameDate(clock.day);
          dayPill.title = `10 real min = 1 day · Next day in ${minsLeft}:${secsLeft}`;
          dayPill.classList.remove('hidden');
          if (profBtn && profAv) {
            profAv.textContent = initial;
            profBtn.title = `${s.account.name} (${s.account.country})`;
            profBtn.classList.remove('hidden');
          }
          if (sbProf && sbAv && sbName && sbSub) {
            sbAv.textContent = initial;
            sbName.textContent = s.account.name;
            sbSub.textContent = `${s.account.country} · ${C.formatGameDate(clock.day)}`;
            sbProf.classList.remove('hidden');
          }
        } else {
          dayPill.classList.add('hidden');
          if (profBtn) profBtn.classList.add('hidden');
          if (sbProf) sbProf.classList.add('hidden');
        }
      }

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
      if (!this.state.account) {
        this.showOnboarding();
      }
    },

    startLoops() {
      if (this.saveInterval) clearInterval(this.saveInterval);
      if (this.factoryInterval) clearInterval(this.factoryInterval);

      this.factoryInterval = setInterval(() => {
        if (document.hidden) return;
        let bizChanged = false;
        let reChanged = false;
        let farmChanged = false;
        let loanChanged = false;
        let shoeLive = false;
        const now = Date.now();
        const last = this.state ? (Number(this.state.lastActiveAt) || 0) : 0;
        const gapSec = last > 0 ? Math.min(30 * 24 * 3600, Math.floor((now - last) / 1000)) : 1;
        const stepSec = gapSec >= 3 ? gapSec : 1;
        if (this.state) this.state.lastActiveAt = now;

        if (global.DTFactory) {
          if (global.DTFactory.tick(this, stepSec)) bizChanged = true;
        }
        if (global.DTShoe) {
          if (global.DTShoe.tick(this, stepSec)) bizChanged = true;
          shoeLive = this.activeBusiness === 'shoe' && global.DTShoe.hasActiveWork(this.state);
        }
        if (global.DTRealEstate) {
          if (global.DTRealEstate.tick(this, stepSec)) reChanged = true;
        }
        if (global.DTFarming && typeof global.DTFarming.tick === 'function') {
          if (global.DTFarming.tick(this, stepSec)) farmChanged = true;
        }
        if (global.DTLoans && typeof global.DTLoans.tickLending === 'function') {
          if (global.DTLoans.tickLending(this, stepSec)) loanChanged = true;
        }
        let stocksTicked = false;
        if (global.DTStocks && typeof global.DTStocks.tick === 'function') {
          stocksTicked = global.DTStocks.tick(this, now);
        }
        if (this.checkLoans()) loanChanged = true;

        const changed = bizChanged || reChanged || farmChanged || loanChanged;
        const hasTraining = this.state.factory && Array.isArray(this.state.factory.tailors) && this.state.factory.tailors.some((t) => t.training);
        const modalRoot = document.getElementById('modal-root');
        const hasModalOpen = Boolean(modalRoot && modalRoot.children.length > 0);

        if (changed) {
          this.checkMilestones(false);
          this.updateHud();
        }

        const activeEl = document.activeElement;
        const interactingWithInput = activeEl && (activeEl.tagName === 'SELECT' || activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') && activeEl.closest && (activeEl.closest('#view-business') || activeEl.closest('#view-realestate') || activeEl.closest('#view-stocks'));

        if (this.activeView === 'dashboard' && changed) {
          this.renderActiveView();
        } else if (this.activeView === 'business' && !interactingWithInput && (bizChanged || loanChanged || hasTraining || shoeLive)) {
          this.renderActiveView();
        } else if (this.activeView === 'realestate' && !interactingWithInput && (reChanged || loanChanged)) {
          this.renderActiveView();
        } else if (this.activeView === 'farming') {
          if (farmChanged) this.renderActiveView();
          else if (global.DTFarming && typeof global.DTFarming.updateProgress === 'function') global.DTFarming.updateProgress(this);
        } else if (this.activeView === 'stocks' && !interactingWithInput && !hasModalOpen && (stocksTicked || changed)) {
          this.renderActiveView();
        }
      }, 1000);

      this.saveInterval = setInterval(() => {
        S.recordHistorySnapshot(this.state, false);
        S.saveState(this.state);
        this.updateHud();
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

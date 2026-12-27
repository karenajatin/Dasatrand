/* ==========================================================================
   DASATREND — Persistent State Engine (localStorage)
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const MAX_HISTORY_POINTS = 60;
  const MAX_LEDGER_ITEMS = 140;

  function createEmptyTaskStat() {
    return { attempts: 0, completed: 0, failed: 0, earned: 0, streak: 0, bestStreak: 0 };
  }

  function createDefaultState() {
    const now = Date.now();
    return {
      version: C.SAVE_VERSION,
      createdAt: now,
      lastSavedAt: now,

      // Strictly starts at $0, no upgrades, no account yet
      account: null, // { name, age, country, provider: 'google', createdAt }
      cash: 0,
      lifetimeEarnings: 0,
      taskIncome: 0,

      taskUpgrades: { puzzle: 0, math: 0, memory: 0, captcha: 0 },
      taskStats: {
        puzzle: createEmptyTaskStat(),
        math: createEmptyTaskStat(),
        memory: createEmptyTaskStat(),
        captcha: createEmptyTaskStat()
      },

      unlockedMilestones: [],
      lastUndo: null,
      factory: null,
      history: [{ t: now, cash: 0, lifetime: 0, taskIncome: 0 }],
      ledger: [],

      settings: {
        soundEnabled: true,
        animationsEnabled: true
      }
    };
  }

  function sanitizeNumber(val, fallback, min) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return C.roundMoney(min !== undefined ? Math.max(min, n) : n);
  }

  function sanitizeInt(val, fallback, min, max) {
    let n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return fallback;
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    return n;
  }

  function sanitizeState(raw) {
    const s = createDefaultState();
    if (!raw || typeof raw !== 'object') return s;

    s.createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : s.createdAt;
    s.lastSavedAt = Number.isFinite(Number(raw.lastSavedAt)) ? Number(raw.lastSavedAt) : Date.now();

    if (raw.account && typeof raw.account === 'object') {
      const name = String(raw.account.name || '').trim().slice(0, 32);
      const age = sanitizeInt(raw.account.age, 0, 10, 100);
      const country = String(raw.account.country || '').trim().slice(0, 40);
      const createdAt = Number(raw.account.createdAt);
      if (name.length >= 2 && age >= 10 && country && Number.isFinite(createdAt) && createdAt > 0) {
        s.account = {
          name,
          age,
          country,
          provider: 'google',
          createdAt
        };
      }
    }

    s.cash = sanitizeNumber(raw.cash, 0, 0);
    s.taskIncome = sanitizeNumber(raw.taskIncome, 0, 0);
    s.lifetimeEarnings = sanitizeNumber(Math.max(Number(raw.lifetimeEarnings) || 0, s.taskIncome), 0, 0);

    C.TASK_ORDER.forEach((id) => {
      const maxLv = C.TASK_DEPARTMENTS[id].maxLevel;
      s.taskUpgrades[id] = sanitizeInt(raw.taskUpgrades && raw.taskUpgrades[id], 0, 0, maxLv);
      const src = raw.taskStats && raw.taskStats[id];
      if (src && typeof src === 'object') {
        s.taskStats[id] = {
          attempts: sanitizeInt(src.attempts, 0, 0),
          completed: sanitizeInt(src.completed, 0, 0),
          failed: sanitizeInt(src.failed, 0, 0),
          earned: sanitizeNumber(src.earned, 0, 0),
          streak: sanitizeInt(src.streak, 0, 0),
          bestStreak: sanitizeInt(src.bestStreak, 0, 0)
        };
      }
    });

    if (Array.isArray(raw.unlockedMilestones)) {
      s.unlockedMilestones = raw.unlockedMilestones.filter((id) => typeof id === 'string');
    }

    if (
      raw.lastUndo &&
      typeof raw.lastUndo === 'object' &&
      raw.lastUndo.kind === 'upgrade' &&
      C.TASK_DEPARTMENTS[raw.lastUndo.taskId]
    ) {
      const tid = raw.lastUndo.taskId;
      const prevLv = sanitizeInt(raw.lastUndo.prevLevel, 0, 0, C.TASK_DEPARTMENTS[tid].maxLevel);
      const newLv = sanitizeInt(raw.lastUndo.newLevel, 0, 0, C.TASK_DEPARTMENTS[tid].maxLevel);
      const cost = sanitizeNumber(raw.lastUndo.cost, 0, 0);
      if (newLv === prevLv + 1 && s.taskUpgrades[tid] === newLv && cost > 0) {
        s.lastUndo = {
          kind: 'upgrade',
          taskId: tid,
          prevLevel: prevLv,
          newLevel: newLv,
          cost,
          createdAt: Number.isFinite(Number(raw.lastUndo.createdAt)) ? Number(raw.lastUndo.createdAt) : Date.now()
        };
      }
    }

    if (Array.isArray(raw.history) && raw.history.length > 0) {
      s.history = raw.history.slice(-MAX_HISTORY_POINTS).map((h) => ({
        t: Number.isFinite(Number(h.t)) ? Number(h.t) : Date.now(),
        cash: sanitizeNumber(h.cash, 0, 0),
        lifetime: sanitizeNumber(h.lifetime, 0, 0),
        taskIncome: sanitizeNumber(h.taskIncome, 0, 0)
      }));
    }

    if (Array.isArray(raw.ledger)) {
      s.ledger = raw.ledger
        .filter((e) => e && typeof e === 'object' && (e.type === 'task' || e.type === 'upgrade'))
        .slice(0, MAX_LEDGER_ITEMS)
        .map((e) => ({
          id: String(e.id || Math.random().toString(36).slice(2, 10)),
          t: Number.isFinite(Number(e.t)) ? Number(e.t) : Date.now(),
          type: e.type,
          title: String(e.title || '').slice(0, 80),
          detail: String(e.detail || '').slice(0, 120),
          amount: C.roundMoney(Number(e.amount) || 0)
        }));
    }

    if (raw.factory && typeof raw.factory === 'object') {
      s.factory = raw.factory;
    }

    if (raw.shoeFactory && typeof raw.shoeFactory === 'object') {
      s.shoeFactory = raw.shoeFactory;
    }

    if (Array.isArray(raw.loans)) {
      s.loans = raw.loans;
    }

    if (Number.isFinite(Number(raw.lastActiveAt)) && Number(raw.lastActiveAt) > 0) {
      s.lastActiveAt = Number(raw.lastActiveAt);
    }

    if (raw.settings && typeof raw.settings === 'object') {
      s.settings = {
        soundEnabled: raw.settings.soundEnabled !== false,
        animationsEnabled: raw.settings.animationsEnabled !== false
      };
    }

    return s;
  }

  function getTotalUpgradesOwned(state) {
    return C.TASK_ORDER.reduce((sum, id) => sum + (state.taskUpgrades[id] || 0), 0);
  }

  function getTotalTasksCompleted(state) {
    return C.TASK_ORDER.reduce((sum, id) => sum + ((state.taskStats[id] && state.taskStats[id].completed) || 0), 0);
  }

  function getBestStreak(state) {
    return C.TASK_ORDER.reduce((best, id) => Math.max(best, (state.taskStats[id] && state.taskStats[id].bestStreak) || 0), 0);
  }

  function addLedgerEntry(state, type, title, detail, amount) {
    state.ledger.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      t: Date.now(),
      type,
      title,
      detail,
      amount: C.roundMoney(amount)
    });
    if (state.ledger.length > MAX_LEDGER_ITEMS) state.ledger.length = MAX_LEDGER_ITEMS;
  }

  function recordHistorySnapshot(state, force) {
    const now = Date.now();
    const last = state.history[state.history.length - 1];
    if (!force && last && now - last.t < 15000 && last.cash === state.cash && last.lifetime === state.lifetimeEarnings) {
      return;
    }
    if (!force && last && now - last.t < 4000) {
      last.t = now;
      last.cash = state.cash;
      last.lifetime = state.lifetimeEarnings;
      last.taskIncome = state.taskIncome;
      return;
    }
    state.history.push({ t: now, cash: state.cash, lifetime: state.lifetimeEarnings, taskIncome: state.taskIncome });
    if (state.history.length > MAX_HISTORY_POINTS) state.history.shift();
  }

  function loadState() {
    try {
      let raw = global.localStorage.getItem(C.STORAGE_KEY);
      if (!raw) {
        for (const legacyKey of C.LEGACY_STORAGE_KEYS) {
          raw = global.localStorage.getItem(legacyKey);
          if (raw) {
            const migrated = sanitizeState(JSON.parse(raw));
            saveState(migrated);
            return migrated;
          }
        }
      }
      if (!raw) return createDefaultState();
      return sanitizeState(JSON.parse(raw));
    } catch (err) {
      console.warn('Could not load saved state, starting fresh.', err);
      return createDefaultState();
    }
  }

  function saveState(state) {
    try {
      state.lastSavedAt = Date.now();
      global.localStorage.setItem(C.STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      console.warn('Failed to save game state:', err);
      return false;
    }
  }

  function clearSavedState() {
    try {
      global.localStorage.removeItem(C.STORAGE_KEY);
      C.LEGACY_STORAGE_KEYS.forEach((k) => global.localStorage.removeItem(k));
      return true;
    } catch (_) {
      return false;
    }
  }

  function exportStateJson(state) {
    return JSON.stringify(state, null, 2);
  }

  function parseImportedJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.cash === 'undefined') {
      throw new Error('Invalid DASATREND save file format.');
    }
    return sanitizeState(parsed);
  }

  global.DTState = {
    createDefaultState,
    sanitizeState,
    getTotalUpgradesOwned,
    getTotalTasksCompleted,
    getBestStreak,
    addLedgerEntry,
    recordHistorySnapshot,
    loadState,
    saveState,
    clearSavedState,
    exportStateJson,
    parseImportedJson
  };
})(window);

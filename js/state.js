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
      rem: 0, // Real Estate Money (earned from rent; required for Rare estates)
      loanReserve: 0, // Locked excess proceeds from forced loan property sales (non-withdrawable until debt-free)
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
      realEstate: null,
      loans: [],
      lending: { notes: [], totalInterestEarned: 0 },
      stocks: null,
      farming: null,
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
    s.rem = sanitizeNumber(raw.rem, 0, 0);
    s.loanReserve = sanitizeNumber(raw.loanReserve, 0, 0);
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
        .filter((e) => e && typeof e === 'object' && (e.type === 'task' || e.type === 'upgrade' || e.type === 'farm'))
        .slice(0, MAX_LEDGER_ITEMS)
        .map((e) => ({
          id: String(e.id || Math.random().toString(36).slice(2, 10)),
          t: Number.isFinite(Number(e.t)) ? Number(e.t) : Date.now(),
          type: e.type,
          title: String(e.title || '').slice(0, 80),
          detail: String(e.detail || '').slice(0, 120),
          amount: C.roundMoney(Number(e.amount) || 0),
          currency: e.currency === 'rem' ? 'rem' : 'usd'
        }));
    }

    if (raw.factory && typeof raw.factory === 'object') {
      s.factory = raw.factory;
    }

    if (raw.shoeFactory && typeof raw.shoeFactory === 'object') {
      s.shoeFactory = raw.shoeFactory;
    }

    if (raw.realEstate && typeof raw.realEstate === 'object') {
      s.realEstate = raw.realEstate;
    }

    if (Array.isArray(raw.loans)) {
      s.loans = raw.loans;
    }

    if (raw.lending && typeof raw.lending === 'object') {
      s.lending = {
        notes: Array.isArray(raw.lending.notes) ? raw.lending.notes : [],
        totalInterestEarned: sanitizeNumber(raw.lending.totalInterestEarned, 0, 0)
      };
    }

    if (raw.stocks && typeof raw.stocks === 'object') {
      s.stocks = raw.stocks;
    }

    if (raw.farming && typeof raw.farming === 'object') {
      s.farming = raw.farming;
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

  function addLedgerEntry(state, type, title, detail, amount, currency) {
    state.ledger.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      t: Date.now(),
      type,
      title,
      detail,
      amount: C.roundMoney(amount),
      currency: currency === 'rem' ? 'rem' : 'usd'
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

  const CLOTH_TYPES = ['stitcher', 'auto_sew', 'loom'];
  const SHOE_TYPES = ['cutting', 'stitching', 'soling', 'finishing'];

  function packSpaceLots(lots) {
    if (!Array.isArray(lots)) return [];
    return lots.map((l) => (Array.isArray(l) ? l : [l.tier || 1, l.buyCost || 0, l.boughtDay || 1]));
  }

  function unpackSpaceLots(lots) {
    if (!Array.isArray(lots)) return [];
    return lots.map((l) => (Array.isArray(l) ? { tier: l[0] || 1, buyCost: l[1] || 0, boughtDay: l[2] || 1 } : l));
  }

  function packFactory(f, types, isShoe) {
    if (!f || typeof f !== 'object') return f;
    const workersKey = isShoe ? 'employees' : 'tailors';
    const slotAssignKey = isShoe ? 'assignedEmployeeId' : 'assignedTailorId';
    const slots = Array.isArray(f.machineSlots) ? f.machineSlots : [];
    const workers = Array.isArray(f[workersKey]) ? f[workersKey] : [];

    const slotIdxMap = new Map();
    slots.forEach((s, i) => slotIdxMap.set(s.id, i));
    const workerIdxMap = new Map();
    workers.forEach((w, i) => workerIdxMap.set(w.id, i));

    const pSlots = slots.map((s) => {
      const tIdx = Math.max(0, types.indexOf(s.type));
      const wIdx = s[slotAssignKey] && workerIdxMap.has(s[slotAssignKey]) ? workerIdxMap.get(s[slotAssignKey]) : -1;
      const flags = (s.needsRenew ? 1 : 0) | (s.broken ? 2 : 0);
      return [tIdx, wIdx, s.workingDays || 0, flags, s.repairCost || 0, s.lastWearDay || 1];
    });

    const pWorkers = workers.map((w) => {
      const sIdx = w.assignedMachineId && slotIdxMap.has(w.assignedMachineId) ? slotIdxMap.get(w.assignedMachineId) : -1;
      if (isShoe) {
        const sk = w.skills || {};
        const arr = [w.name || 'Staff', [sk.cutting || 1, sk.stitching || 1, sk.soling || 1, sk.design || 1], sIdx];
        if (w.training) arr.push(w.training);
        return arr;
      }
      const lv = w.level || w.speedLv || 1;
      const arr = [w.name || 'Tailor', lv, sIdx];
      if (w.training) arr.push(w.training);
      return arr;
    });

    const copy = Object.assign({}, f);
    copy._p = 1;
    copy.spaceLots = packSpaceLots(f.spaceLots);
    copy.machineSlots = pSlots;
    copy[workersKey] = pWorkers;
    return copy;
  }

  function unpackFactory(f, types, isShoe) {
    if (!f || typeof f !== 'object' || f._p !== 1) return f;
    const workersKey = isShoe ? 'employees' : 'tailors';
    const slotAssignKey = isShoe ? 'assignedEmployeeId' : 'assignedTailorId';
    const sPrefix = isShoe ? 'ss_' : 'ms_';
    const wPrefix = isShoe ? 'em_' : 'tl_';
    const pSlots = Array.isArray(f.machineSlots) ? f.machineSlots : [];
    const pWorkers = Array.isArray(f[workersKey]) ? f[workersKey] : [];

    const slots = pSlots.map((a, i) => {
      if (!Array.isArray(a)) return a;
      const wIdx = a[1];
      const obj = {
        id: sPrefix + i,
        num: i + 1,
        type: types[a[0]] || types[0],
        workingDays: a[2] || 0,
        needsRenew: Boolean((a[3] || 0) & 1),
        broken: Boolean((a[3] || 0) & 2),
        repairCost: a[4] || 0,
        lastWearDay: a[5] || 1
      };
      obj[slotAssignKey] = wIdx >= 0 && wIdx < pWorkers.length ? wPrefix + wIdx : null;
      return obj;
    });

    const workers = pWorkers.map((a, i) => {
      if (!Array.isArray(a)) return a;
      const sIdx = a[2];
      const assignedMachineId = sIdx >= 0 && sIdx < pSlots.length ? sPrefix + sIdx : null;
      if (isShoe) {
        const sk = Array.isArray(a[1]) ? a[1] : [1, 1, 1, 1];
        return {
          id: wPrefix + i,
          name: a[0] || 'Staff',
          skills: { cutting: sk[0] || 1, stitching: sk[1] || 1, soling: sk[2] || 1, design: sk[3] || 1 },
          assignedMachineId,
          training: a[3] || null
        };
      }
      const lv = a[1] || 1;
      return {
        id: wPrefix + i,
        name: a[0] || 'Tailor',
        level: lv,
        speedLv: lv,
        qualityLv: lv,
        assignedMachineId,
        training: a[3] || null
      };
    });

    const copy = Object.assign({}, f);
    delete copy._p;
    copy.spaceLots = unpackSpaceLots(f.spaceLots);
    copy.machineSlots = slots;
    copy[workersKey] = workers;
    return copy;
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
      const parsed = JSON.parse(raw);
      if (parsed && parsed.factory) parsed.factory = unpackFactory(parsed.factory, CLOTH_TYPES, false);
      if (parsed && parsed.shoeFactory) parsed.shoeFactory = unpackFactory(parsed.shoeFactory, SHOE_TYPES, true);
      return sanitizeState(parsed);
    } catch (err) {
      console.warn('Could not load saved state, starting fresh.', err);
      return createDefaultState();
    }
  }

  function saveState(state) {
    try {
      state.lastSavedAt = Date.now();
      const out = Object.assign({}, state);
      if (state.factory) out.factory = packFactory(state.factory, CLOTH_TYPES, false);
      if (state.shoeFactory) out.shoeFactory = packFactory(state.shoeFactory, SHOE_TYPES, true);
      global.localStorage.setItem(C.STORAGE_KEY, JSON.stringify(out));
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

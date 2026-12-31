/* ==========================================================================
   DASATREND — Cloth Making Factory Module
   Space (22 tiers), Infrastructure, Modular Machines (1.15^n),
   Tailors (Speed & Quality training), Raw Materials (4 tiers),
   and Time-Based Production Loop with Arcade Economy (~1.2–1.3 ratio).
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  // 22 scalable factory space tiers (exponential buy/rent scaling)
  const SPACE_NAMES = [
    'Tiny Corner', 'Home Room', 'Small Garage', 'Backyard Shed', 'Lane Workshop',
    'Mini Unit', 'Corner Shopfloor', 'Local Mill', 'Annex Hall', 'Town Factory',
    'Industrial Bay', 'Block Plant', 'Textile Wing', 'East Compound', 'Metro Mill',
    'Twin Hangar', 'Zone Factory', 'Regional Hub', 'Central Complex', 'National Plant',
    'Mega Facility', 'Global Textile Empire'
  ];

  const SPACE_BUY_PRICES = [
    100, 200, 300, 450, 680, 1000, 1500, 2300, 4000, 7000, 12000,
    21000, 37000, 65000, 110000, 200000, 350000, 610000, 1100000, 1900000, 3300000, 5800000
  ];

  const BILLING_PERIOD_DAYS = 30; // Monthly billing (1 game month = 30 game days = 5 real hours)

  const SPACE_TIERS = SPACE_NAMES.map((name, i) => {
    const tier = i + 1;
    const maxMachines = Math.min(90, 1 + i * 2 + Math.floor(i * i * 0.12));
    const maxTailors = Math.min(95, 1 + i * 2 + Math.floor(i * i * 0.14));
    const buyCost = SPACE_BUY_PRICES[i];
    const rentPerPeriod = Math.round(buyCost * 0.08); // 8% per game month
    return { tier, name, buyCost, rentPerPeriod, maxMachines, maxTailors };
  });

  const INFRA_ITEMS = {
    electricity: { id: 'electricity', name: 'Electricity Line', baseCost: 60, perMachineCost: 100, countKey: 'elecMachines', icon: 'zap' },
    wiring: { id: 'wiring', name: 'Basic Wiring', baseCost: 40, perMachineCost: 60, countKey: 'wiredMachines', icon: 'cpu' }
  };

  // Modular machinery (FIXED base price — 5x scaled; repair & renew auto-scale with baseCost)
  const MACHINES = {
    stitcher: { id: 'stitcher', name: 'Manual Stitcher', baseCost: 400, growth: 1.0, speedPerMin: 8, size: 1, unlockTier: 1, elecPerMonth: 150, trainMult: 1, icon: 'edit' },
    auto_sew: { id: 'auto_sew', name: 'Auto Sewing Machine', baseCost: 1400, growth: 1.0, speedPerMin: 28, size: 2, unlockTier: 3, elecPerMonth: 450, trainMult: 3.5, icon: 'settings' },
    loom: { id: 'loom', name: 'Industrial Loom', baseCost: 4400, growth: 1.0, speedPerMin: 88, size: 4, unlockTier: 7, elecPerMonth: 1200, trainMult: 11, icon: 'layers' }
  };
  const MACHINE_ORDER = ['stitcher', 'auto_sew', 'loom'];
  const ELEC_BILL_DAYS = 30; // Monthly electricity rate basis (charged 1/30 daily while working)

  // 5 Fabric Types x 4 Quality Grades = 20 materials (exact PDF deep-detailing plan)
  const FABRIC_TYPES = {
    cotton: { id: 'cotton', name: 'Cotton', unlockTier: 1, baseBuy: 8, baseSell: 11, baseTimeSec: 15, accent: '#94a3b8' },
    denim: { id: 'denim', name: 'Denim', unlockTier: 2, baseBuy: 18, baseSell: 25, baseTimeSec: 35, accent: '#38bdf8' },
    linen: { id: 'linen', name: 'Linen', unlockTier: 4, baseBuy: 30, baseSell: 42, baseTimeSec: 25, accent: '#34d399' },
    wool: { id: 'wool', name: 'Wool', unlockTier: 7, baseBuy: 55, baseSell: 78, baseTimeSec: 50, accent: '#a78bfa' },
    silk: { id: 'silk', name: 'Silk', unlockTier: 12, baseBuy: 120, baseSell: 170, baseTimeSec: 70, accent: '#fbbf24' }
  };
  const FABRIC_TYPE_ORDER = ['cotton', 'denim', 'linen', 'wool', 'silk'];
  const FABRIC_GRADES = {
    weak: { id: 'weak', name: 'Weak', buyMult: 1.0, sellMult: 1.0, timeMult: 1.0 },
    average: { id: 'average', name: 'Average', buyMult: 1.8, sellMult: 2.3, timeMult: 1.1 },
    best: { id: 'best', name: 'Best', buyMult: 3.2, sellMult: 4.8, timeMult: 1.25 },
    royal: { id: 'royal', name: 'Royal', buyMult: 6.0, sellMult: 10.0, timeMult: 1.45 }
  };
  const FABRIC_GRADE_ORDER = ['weak', 'average', 'best', 'royal'];

  const CLOTH_SELL_PRICE_MULT = 1.15; // +15% cloth selling price across all fabrics & grades
  const MATERIALS = {};
  const MATERIAL_ORDER = [];
  FABRIC_TYPE_ORDER.forEach((tId) => {
    const t = FABRIC_TYPES[tId];
    FABRIC_GRADE_ORDER.forEach((gId) => {
      const g = FABRIC_GRADES[gId];
      const id = `${tId}_${gId}`;
      MATERIALS[id] = {
        id,
        typeId: tId,
        gradeId: gId,
        typeName: t.name,
        gradeName: g.name,
        name: `${t.name} · ${g.name}`,
        buyCost: Math.round(t.baseBuy * g.buyMult + 1e-9),
        sellValue: Math.round(t.baseSell * g.sellMult * CLOTH_SELL_PRICE_MULT + 1e-9),
        processTimeSec: Math.round(t.baseTimeSec * g.timeMult * 10) / 10,
        unlockTier: t.unlockTier,
        unlockCost: 0,
        qualityLabel: `${g.name} · ${Math.round(t.baseTimeSec * g.timeMult)}s`,
        accent: t.accent
      };
      MATERIAL_ORDER.push(id);
    });
  });
  let selectedMatType = 'cotton';

  const TAILOR_NAMES = [
    'Aarav', 'Priya', 'Rohan', 'Meera', 'Kabir', 'Neha', 'Vikram', 'Ananya',
    'Dev', 'Riya', 'Karan', 'Isha', 'Arjun', 'Kavya', 'Siddharth', 'Tara'
  ];
  const TAILOR_BASE_COST = 0; // Free to hire — paid monthly salary instead
  const TAILOR_WAGE_PER_MONTH = 200; // billed 1/30 daily while working
  const MAX_SKILL_LEVEL = 10;

  const TAB_STORAGE_KEY = 'dt_factory_tab';
  const VALID_TABS = ['overview', 'floor', 'space', 'power', 'machines', 'tailors', 'materials'];
  let activeTab = (() => {
    try {
      const saved = localStorage.getItem(TAB_STORAGE_KEY);
      return VALID_TABS.includes(saved) ? saved : 'overview';
    } catch (_) {
      return 'overview';
    }
  })();
  let floorFilter = 'all'; // 'all' | 'active' | 'empty' | 'broken' | 'renew'
  let floorTypeFilter = 'all'; // 'all' | 'stitcher' | 'auto_sew' | 'loom'
  let floorShowLimit = 25; // Pagination cap for smooth 1000+ machine rendering
  let tailorsShowLimit = 40; // Pagination cap for smooth 1000+ tailor rendering

  const ELEC_BASE_COST = 100; // Base $100/month + per-machine electricity (no per-tailor fee, no factory seal)

  function createDefaultFactoryState() {
    return {
      spaceTier: 0,           // highest tier acquired (legacy compat)
      spaceMode: null,        // 'rent' | 'buy' | null
      spaces: {},             // { [tier]: { rent: count, buy: count } }
      spaceLots: [],          // [{ tier, buyCost, boughtDay }] for +1%/day appreciation
      electricity: false,
      wiring: false,
      elecMachines: 0,
      wiredMachines: 0,
      autoPayElec: true,
      powerOn: true,
      unpaidElecDays: 0,
      owedElec: 0,
      sealed: false,
      lastElecDay: 1,
      machines: { stitcher: 0, auto_sew: 0, loom: 0 },
      machineSlots: [],       // [{ id, type, assignedTailorId }]
      tailors: [],            // [{ id, name, speedLv, qualityLv, assignedMachineId, training }]
      materials: MATERIAL_ORDER.reduce((acc, id) => { acc[id] = 0; return acc; }, {}),
      activeMaterial: 'cotton_weak',
      clothStock: 0,
      clothValue: 0,
      autoSell: true,
      progress: 0,            // fractional cloth generated toward next unit
      totalProduced: 0,
      totalSold: 0,
      totalRevenue: 0,
      totalExpenses: 0,
      lastBilledDay: 1
    };
  }

  function syncMachineSlots(f) {
    if (!Array.isArray(f.machineSlots)) f.machineSlots = [];
    // Ensure counts match f.machines
    MACHINE_ORDER.forEach((type) => {
      const target = Math.max(0, Math.floor(Number(f.machines[type]) || 0));
      const existing = f.machineSlots.filter((s) => s.type === type);
      if (existing.length < target) {
        const toAdd = target - existing.length;
        for (let i = 0; i < toAdd; i++) {
          const nextNum = f.machineSlots.length + 1;
          f.machineSlots.push({
            id: `m_${type}_${Date.now().toString(36)}_${nextNum}_${Math.random().toString(36).slice(2, 5)}`,
            num: nextNum,
            type,
            assignedTailorId: null
          });
        }
      } else if (existing.length > target) {
        const extra = existing.slice(target);
        const extraIds = new Set(extra.map((s) => s.id));
        extra.forEach((s) => {
          if (s.assignedTailorId) {
            const t = f.tailors.find((x) => x.id === s.assignedTailorId);
            if (t) t.assignedMachineId = null;
          }
        });
        f.machineSlots = f.machineSlots.filter((s) => !extraIds.has(s.id));
      }
    });
    // Renumber cleanly and fix dangling tailor/slot pointers (O(N) using Maps)
    const slotById = new Map();
    const tailorById = new Map();
    f.tailors.forEach((t) => tailorById.set(t.id, t));
    // Ensure slot wear / breakdown fields exist
    f.machineSlots.forEach((s, idx) => {
      s.num = idx + 1;
      slotById.set(s.id, s);
      if (!Number.isFinite(Number(s.workingDays))) s.workingDays = 0;
      if (s.needsRenew === undefined) s.needsRenew = false;
      if (s.broken === undefined) s.broken = false;
      if (!Number.isFinite(Number(s.repairCost))) s.repairCost = 0;
      if (!Number.isFinite(Number(s.lastWearDay))) s.lastWearDay = 1;
      if (s.assignedTailorId && !tailorById.has(s.assignedTailorId)) {
        s.assignedTailorId = null;
      }
    });
    f.tailors.forEach((t) => {
      if (t.assignedMachineId === undefined) t.assignedMachineId = null;
      if (t.assignedMachineId) {
        const slot = slotById.get(t.assignedMachineId);
        if (!slot || slot.assignedTailorId !== t.id) {
          t.assignedMachineId = null;
        }
      }
    });
  }

  function ensureFactory(state) {
    if (!state.factory || typeof state.factory !== 'object') {
      state.factory = createDefaultFactoryState();
    }
    const f = state.factory;
    if (!f.machines) f.machines = { stitcher: 0, auto_sew: 0, loom: 0 };
    if (!Array.isArray(f.tailors)) f.tailors = [];
    if (!f.materials || typeof f.materials !== 'object') f.materials = {};
    // Migrate legacy 4-tier material keys cleanly into Type x Grade keys
    const legacyMap = { cotton: 'cotton_weak', combed: 'cotton_best', silk: 'silk_weak', royal: 'silk_royal' };
    Object.keys(legacyMap).forEach((oldKey) => {
      if (f.materials[oldKey] > 0) {
        const newKey = legacyMap[oldKey];
        f.materials[newKey] = (f.materials[newKey] || 0) + f.materials[oldKey];
        delete f.materials[oldKey];
      }
      if (f.activeMaterial === oldKey) f.activeMaterial = legacyMap[oldKey];
    });
    MATERIAL_ORDER.forEach((id) => {
      if (!Number.isFinite(Number(f.materials[id]))) f.materials[id] = 0;
    });
    if (!MATERIALS[f.activeMaterial]) f.activeMaterial = 'cotton_weak';
    if (f.powerOn === undefined) f.powerOn = true;
    if (f.autoPayElec === undefined) f.autoPayElec = true;
    if (f.sealed === undefined) f.sealed = false;
    if (!Number.isFinite(Number(f.unpaidElecDays))) f.unpaidElecDays = 0;
    if (!Number.isFinite(Number(f.owedElec))) f.owedElec = 0;
    if (!Number.isFinite(Number(f.lastElecDay))) {
      f.lastElecDay = state.account ? C.getGameClock(state.account.createdAt).day : 1;
    }
    if (!f.spaces || typeof f.spaces !== 'object') f.spaces = {};
    // Migrate legacy single-space state cleanly into multi-space map
    if (f.spaceTier > 0 && Object.keys(f.spaces).length === 0) {
      f.spaces[f.spaceTier] = {
        rent: f.spaceMode === 'rent' ? 1 : 0,
        buy: f.spaceMode === 'buy' ? 1 : 0
      };
    }
    if (!Array.isArray(f.spaceLots)) f.spaceLots = [];
    // Backfill spaceLots if bought spaces exist without lot dates
    const curDay = state.account ? C.getGameClock(state.account.createdAt).day : 1;
    SPACE_TIERS.forEach((t) => {
      const bought = (f.spaces[t.tier] && f.spaces[t.tier].buy) || 0;
      const existing = f.spaceLots.filter((l) => l.tier === t.tier).length;
      for (let i = existing; i < bought; i++) {
        f.spaceLots.push({ tier: t.tier, buyCost: t.buyCost, boughtDay: curDay });
      }
    });
    if (f.elecMachines === undefined) {
      f.elecMachines = f.electricity ? Math.max(1, getTotalMachines(f)) : 0;
    }
    if (f.wiredMachines === undefined) {
      f.wiredMachines = f.wiring ? Math.max(1, getTotalMachines(f)) : 0;
    }
    f.electricity = Number(f.elecMachines) > 0;
    f.wiring = Number(f.wiredMachines) > 0;
    syncMachineSlots(f);
    return f;
  }

  function getInfraUpgradeInfo(f, infraId) {
    const def = INFRA_ITEMS[infraId];
    if (!def) return { installed: 0, needed: 1, missing: 0, cost: 0, covered: true };
    const totalMachines = getTotalMachines(f);
    const needed = Math.max(1, totalMachines);
    const installed = Math.max(0, Math.floor(Number(f[def.countKey]) || 0));
    const missing = Math.max(0, needed - installed);
    let cost = 0;
    if (missing > 0) {
      if (installed === 0) {
        cost = def.baseCost + Math.max(0, missing - 1) * def.perMachineCost;
      } else {
        cost = missing * def.perMachineCost;
      }
    }
    return { installed, needed, missing, cost, covered: missing === 0 && installed > 0 };
  }

  function getTotalSpaceCapacity(f) {
    if (!f || !f.spaces) return { maxUnits: 0, maxTailors: 0, totalCount: 0, monthlyRent: 0 };
    let maxUnits = 0;
    let maxTailors = 0;
    let totalCount = 0;
    let monthlyRent = 0;
    SPACE_TIERS.forEach((t) => {
      const entry = f.spaces[t.tier];
      if (!entry) return;
      const bought = Math.max(0, Math.floor(Number(entry.buy) || 0));
      const rented = Math.max(0, Math.floor(Number(entry.rent) || 0));
      const count = bought + rented;
      if (count > 0) {
        maxUnits += count * t.maxMachines;
        maxTailors += count * t.maxTailors;
        totalCount += count;
        monthlyRent += rented * t.rentPerPeriod;
      }
    });
    return { maxUnits, maxTailors, totalCount, monthlyRent };
  }

  function getUsedSpaceUnits(f) {
    return MACHINE_ORDER.reduce((sum, id) => sum + (f.machines[id] || 0) * ((MACHINES[id] && MACHINES[id].size) || 1), 0);
  }

  function getResaleValue(f, currentDay) {
    if (!f) return 0;
    const day = Number.isFinite(Number(currentDay)) ? Number(currentDay) : (f.lastElecDay || 1);
    let total = 0;
    // Land appreciates +1% per game month (30 days), capped at +25%, resale = 80% * appreciation
    if (Array.isArray(f.spaceLots) && f.spaceLots.length > 0) {
      f.spaceLots.forEach((lot) => {
        const monthsOwned = Math.min(25, Math.floor(Math.max(0, day - (lot.boughtDay || day)) / 30));
        total += Math.round((lot.buyCost || 0) * 0.8 * (100 + monthsOwned) / 100);
      });
    } else if (f.spaces && typeof f.spaces === 'object') {
      SPACE_TIERS.forEach((t) => {
        const entry = f.spaces[t.tier];
        const bought = entry ? Math.max(0, Math.floor(Number(entry.buy) || 0)) : 0;
        if (bought > 0) total += Math.round(t.buyCost * bought * 0.8);
      });
    }
    // Machines depreciate -1% per working game day (min 40% floor)
    if (Array.isArray(f.machineSlots) && f.machineSlots.length > 0) {
      f.machineSlots.forEach((slot) => {
        const base = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 0;
        const pct = Math.max(40, 100 - Math.min(100, Math.floor(slot.workingDays || 0)));
        total += Math.round(base * pct / 100);
      });
    } else {
      MACHINE_ORDER.forEach((id) => {
        const cnt = f.machines[id] || 0;
        for (let i = 0; i < cnt; i++) {
          total += getMachineCost(id, i);
        }
      });
    }
    // Raw materials resell at 90%
    MATERIAL_ORDER.forEach((id) => {
      total += Math.round((f.materials[id] || 0) * MATERIALS[id].buyCost * 0.9);
    });
    // Finished cloth stock at 100%
    total += Math.round(f.clothValue || 0);
    return Math.max(0, Math.round(total));
  }

  function liquidateFactory(app, silent) {
    const f = ensureFactory(app.state);
    if (
      global.DTLoans &&
      global.DTLoans.isMachinePledged &&
      (f.machineSlots || []).some((s) => global.DTLoans.isMachinePledged(app.state, 'cloth', s.id))
    ) {
      if (!silent) {
        U.playSound('error');
        if (U.showToast) U.showToast('Cannot Close', 'Repay pledged machine loan first', 'warning');
      }
      return 0;
    }
    const gross = getResaleValue(f);
    const owed = Math.round(f.owedElec || 0);
    const net = Math.max(0, gross - owed);
    if (net > 0) {
      app.state.cash = Math.round(app.state.cash + net);
      app.state.lifetimeEarnings = Math.round(app.state.lifetimeEarnings + net);
      S.addLedgerEntry(app.state, 'task', 'Cloth Factory Closed', `Sold all assets (net after $${owed} bill)`, net);
    }
    app.state.factory = createDefaultFactoryState();
    if (!silent) {
      U.playSound('success');
      U.showToast('Factory Closed', `Sold all assets · +${U.formatMoney(net)}`, 'info');
      app.onStateChanged();
    }
    return net;
  }

  function getDailyElectricityCost(f) {
    // Returns monthly electricity cost: $100 base + only powered & wired machines' monthly electricity
    if (!f || !f.electricity || f.spaceTier < 1) return 0;
    const limit = Math.min(
      Math.max(0, Math.floor(Number(f.elecMachines) || 0)),
      Math.max(0, Math.floor(Number(f.wiredMachines) || 0))
    );
    if (limit <= 0) return 0;
    if (Array.isArray(f.machineSlots) && f.machineSlots.length > 0) {
      let machineElec = 0;
      const count = Math.min(limit, f.machineSlots.length);
      for (let i = 0; i < count; i++) {
        const m = MACHINES[f.machineSlots[i].type];
        if (m) machineElec += m.elecPerMonth || 0;
      }
      return ELEC_BASE_COST + machineElec;
    }
    const machineElec = MACHINE_ORDER.reduce((sum, id) => sum + (f.machines[id] || 0) * (MACHINES[id].elecPerMonth || 0), 0);
    return ELEC_BASE_COST + machineElec;
  }

  function getSpaceDef(f) {
    if (!f || f.spaceTier < 1) return null;
    return SPACE_TIERS[Math.min(SPACE_TIERS.length - 1, f.spaceTier - 1)];
  }

  function getTotalMachines(f) {
    return MACHINE_ORDER.reduce((sum, id) => sum + (f.machines[id] || 0), 0);
  }

  // Pre-Trained Tailors (Level 1–25: Speed 100%–220%, Quality 1.00x–1.96x)
  const TAILOR_SALARY_TABLE = [
    200, 310, 430, 580, 740, 910, 1100, 1300, 1600, 1800, 2100, 2500, 2800,
    3200, 3600, 4000, 4500, 4900, 5500, 6000, 6600, 7200, 7900, 8600, 9300
  ];
  const TAILOR_HIRE_FEE_TABLE = [
    0, 160, 220, 290, 370, 460, 550, 650, 800, 900, 1000, 1200, 1400,
    1600, 1800, 2000, 2200, 2400, 2800, 3000, 3300, 3600, 4000, 4300, 4600
  ];
  const TAILOR_LEVELS = TAILOR_SALARY_TABLE.map((salary, idx) => {
    const level = idx + 1;
    const speedPct = 100 + idx * 5;
    const qualityMult = Number((1 + idx * 0.04).toFixed(2));
    const hireFee = TAILOR_HIRE_FEE_TABLE[idx];
    const unlockTier = level <= 4 ? 1 : level - 3;
    return { level, speedPct, speedMult: speedPct / 100, qualityMult, salary, hireFee, unlockTier };
  });
  let selectedHireLevel = 1;

  function getTailorLevelDef(level) {
    const lv = Math.max(1, Math.min(25, Math.floor(Number(level) || 1)));
    return TAILOR_LEVELS[lv - 1];
  }

  function getTailorSalary(t) {
    const def = getTailorLevelDef(t.level || t.speedLv || 1);
    return def.salary;
  }

  function getMachineCost(id) {
    // Fixed price per machine — does NOT increase when buying more
    const def = MACHINES[id];
    return def ? def.baseCost : 0;
  }

  function getTailorHireCost() {
    // Flat hiring cost — stays the same for every tailor
    return TAILOR_BASE_COST;
  }

  function getSkillTrainCost(currentLv) {
    if (global.DTMath && global.DTMath.production) {
      return global.DTMath.production.skillTrainCost(40, 1.6, currentLv);
    }
    return Math.round(40 * Math.pow(1.6, Math.max(0, (currentLv || 1) - 1)));
  }

  function getSkillTrainSec(currentLv) {
    if (global.DTMath && global.DTMath.production) {
      return global.DTMath.production.skillTrainSec(30, currentLv);
    }
    // Doubles every skill level: 30s, 1m, 2m, 4m, 8m, ...
    return 30 * Math.pow(2, Math.max(0, (currentLv || 1) - 1));
  }

  function formatTrainTime(totalSec) {
    const s = Math.max(0, Math.round(totalSec || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  }

  function getRates(f) {
    const space = getSpaceDef(f);
    const spaceCap = getTotalSpaceCapacity(f);
    const totalMachines = getTotalMachines(f);
    const mat = MATERIALS[f.activeMaterial] || MATERIALS.cotton_weak;
    const matStock = f.materials[mat.id] || 0;
    const elecInfo = getInfraUpgradeInfo(f, 'electricity');
    const wireInfo = getInfraUpgradeInfo(f, 'wiring');
    const gridOn = elecInfo.installed > 0 && f.powerOn !== false && !f.sealed;
    const wiringOn = wireInfo.installed > 0;
    const poweredLimit = gridOn ? Math.min(elecInfo.installed, wireInfo.installed) : 0;
    const dailyElectricity = getDailyElectricityCost(f);

    // Track per-slot power & wiring so newly bought unpowered machines NEVER stop existing running machines
    const elecSlotIds = new Set();
    const wireSlotIds = new Set();
    const poweredSlotIds = new Set();
    const slots = f.machineSlots || [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (i < elecInfo.installed) elecSlotIds.add(s.id);
      if (i < wireInfo.installed) wireSlotIds.add(s.id);
      if (i < poweredLimit) poweredSlotIds.add(s.id);
    }

    // Single pass over tailors: build lookup map, active/idle counts, and daily salary together
    const tailorById = new Map();
    let activeTailorCount = 0;
    let idleTailorCount = 0;
    let dailySalary = 0;
    for (let i = 0; i < f.tailors.length; i++) {
      const t = f.tailors[i];
      tailorById.set(t.id, t);
      dailySalary += getTailorSalary(t);
      if (!t.training) {
        activeTailorCount++;
        if (!t.assignedMachineId) idleTailorCount++;
      }
    }

    // Production ONLY runs on powered, wired, non-broken, non-expired machine slots with an assigned tailor who is NOT training (O(N))
    let workingSlots = 0;
    let unitsPerMinRaw = 0;
    let qualitySum = 0;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!poweredSlotIds.has(slot.id)) continue;
      if (!slot.assignedTailorId || slot.broken || slot.needsRenew) continue;
      const tailor = tailorById.get(slot.assignedTailorId);
      if (!tailor || tailor.training) continue;
      const mDef = MACHINES[slot.type];
      if (!mDef) continue;
      workingSlots += 1;
      const tLv = getTailorLevelDef(tailor.level || tailor.speedLv || 1);
      unitsPerMinRaw += mDef.speedPerMin * tLv.speedMult;
      qualitySum += tLv.qualityMult - 1;
    }

    const unpoweredSlots = Math.max(0, totalMachines - Math.min(elecInfo.installed, wireInfo.installed));
    const infraAllCovered = elecInfo.covered && wireInfo.covered;

    const checks = {
      space: Boolean(space),
      electricity: gridOn,
      wiring: wiringOn,
      machines: totalMachines > 0,
      tailors: workingSlots > 0,
      materials: matStock > 0
    };
    const isRunning = checks.space && checks.electricity && checks.wiring && checks.machines && checks.tailors && checks.materials;

    const avgQualityBonus = workingSlots > 0 ? qualitySum / workingSlots : 0;
    const speedFactor = 15 / Math.max(5, Number(mat.processTimeSec) || 15);
    const unitsPerMin = isRunning ? unitsPerMinRaw * speedFactor : 0;
    const unitsPerHour = unitsPerMin * (10 / 24); // 1 game hour = 10 real min / 24 = 25 real sec
    const profitBase = Math.max(0, mat.sellValue - mat.buyCost);
    const unitSellPrice = Math.max(1, Math.round(mat.buyCost + profitBase * (1 + avgQualityBonus)));
    const avgQualityMult = mat.sellValue > 0 ? unitSellPrice / mat.sellValue : 1;
    const incomePerMin = Math.round(unitsPerMin * unitSellPrice);
    const incomePerHour = Math.round(unitsPerHour * unitSellPrice);

    return {
      space,
      spaceCap,
      tailorById,
      dailySalary,
      totalMachines,
      activeTailors: activeTailorCount,
      workingSlots,
      idleTailors: idleTailorCount,
      dailyElectricity,
      powerActive: gridOn,
      elecInfo,
      wireInfo,
      poweredLimit,
      elecSlotIds,
      wireSlotIds,
      poweredSlotIds,
      unpoweredSlots,
      infraAllCovered,
      mat,
      matStock,
      checks,
      isRunning,
      unitsPerMin,
      unitsPerHour,
      unitSellPrice,
      incomePerMin,
      incomePerHour,
      avgQualityMult
    };
  }

  // Called once per second from app loop
  function tick(app, dtSec) {
    const state = app.state;
    const f = ensureFactory(state);
    const now = Date.now();
    let changed = false;

    // 1. Finish completed tailor trainings
    f.tailors.forEach((t) => {
      if (t.training && now >= t.training.endsAt) {
        if (t.training.skill === 'speed') t.speedLv = Math.min(MAX_SKILL_LEVEL, t.speedLv + 1);
        else t.qualityLv = Math.min(MAX_SKILL_LEVEL, t.qualityLv + 1);
        const label = t.training.skill === 'speed' ? 'Sewing Speed' : 'Quality';
        t.training = null;
        changed = true;
        U.showToast('Training Done', `${t.name} · ${label} up!`, 'success');
      }
    });

    // 2. Continuous Electricity Bill Accrual (same 25s game-hour cycle as Salary & Rent)
    const r = getRates(f);
    if (f.electricity && f.spaceTier > 0 && dtSec > 0 && r && r.isRunning) {
      const elecPerRealSec = r.dailyElectricity / (30 * 24 * 25);
      f.accruedElec = (Number(f.accruedElec) || 0) + elecPerRealSec * dtSec;
      const wholeElec = Math.floor(f.accruedElec);
      if (wholeElec >= 1) {
        f.accruedElec -= wholeElec;
        const paidElec = Math.min(state.cash, wholeElec);
        if (paidElec > 0) {
          state.cash = Math.max(0, Math.round(state.cash - paidElec));
          f.totalExpenses = Math.round((f.totalExpenses || 0) + paidElec);
          f.powerOn = true;
          f.unpaidElecDays = 0;
          changed = true;
        }
        if (wholeElec > paidElec) {
          f.owedElec = Math.round((f.owedElec || 0) + (wholeElec - paidElec));
          changed = true;
        }
      }
    }

    // 2b. Hourly Tailor Salary (reuses r.dailySalary computed in single pass)
    if (f.tailors.length > 0 && dtSec > 0) {
      const salaryPerRealSec = r.dailySalary / (24 * 25); // full daily salary every 10 real min (24 * 25s)
      f.accruedWages = (Number(f.accruedWages) || 0) + salaryPerRealSec * dtSec;
      const wholePay = Math.floor(f.accruedWages);
      if (wholePay >= 1) {
        f.accruedWages -= wholePay;
        const paid = Math.min(state.cash, wholePay);
        if (paid > 0) {
          state.cash = Math.max(0, Math.round(state.cash - paid));
          f.totalExpenses = Math.round((f.totalExpenses || 0) + paid);
          changed = true;
        }
      }
    }

    // 3. Hourly Space Rent Accrual (reuses r.spaceCap)
    const rentCap = r.spaceCap;
    if (rentCap.monthlyRent > 0 && dtSec > 0) {
      const rentPerRealSec = rentCap.monthlyRent / (30 * 24 * 25);
      f.accruedRent = (Number(f.accruedRent) || 0) + rentPerRealSec * dtSec;
      const wholeRent = Math.floor(f.accruedRent);
      if (wholeRent >= 1) {
        f.accruedRent -= wholeRent;
        const paidRent = Math.min(state.cash, wholeRent);
        if (paidRent > 0) {
          state.cash = Math.max(0, Math.round(state.cash - paidRent));
          f.totalExpenses = Math.round((f.totalExpenses || 0) + paidRent);
          changed = true;
        }
      }
    }

    // 3b. Daily machine wear & breakdown (reuses r.tailorById — zero duplicate Map)
    if (state.account) {
      const clock = C.getGameClock(state.account.createdAt);
      const wearTailorById = r.tailorById;
      for (let i = 0; i < f.machineSlots.length; i++) {
        const slot = f.machineSlots[i];
        const t = slot.assignedTailorId ? wearTailorById.get(slot.assignedTailorId) : null;
        const slotPowered = r && r.poweredSlotIds ? r.poweredSlotIds.has(slot.id) : false;
        const slotRunning = Boolean(r && r.isRunning && slotPowered && t && !t.training && !slot.broken && !slot.needsRenew);
        if (!slotRunning) {
          // Keep lastWearDay synced while stopped so idle/unpowered days NEVER accumulate wear or breakdown chance
          slot.lastWearDay = clock.day;
          return;
        }
        if (!Number.isFinite(Number(slot.lastWearDay))) slot.lastWearDay = clock.day;
        if (clock.day > slot.lastWearDay) {
          const daysWorked = Math.min(10, clock.day - slot.lastWearDay);
          slot.lastWearDay = clock.day;
          slot.workingDays = Math.min(100, (slot.workingDays || 0) + daysWorked);
          const baseCost = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 100;
          if (slot.workingDays >= 100) {
            slot.needsRenew = true;
            changed = true;
          } else if (Math.random() < 0.005 * daysWorked) {
            slot.broken = true;
            slot.repairCost = Math.round(baseCost * (0.05 + Math.random() * 0.15));
            changed = true;
          }
        }
      }
    }

    // 4. Production Loop (whole units added every second when >= 1, accumulated smoothly when < 1)
    if (r.isRunning && r.unitsPerMin > 0) {
      const unitsPerSec = r.unitsPerMin / 60;
      f.progress = (Number(f.progress) || 0) + unitsPerSec * Math.max(0, dtSec);
      let makeCount = Math.floor(f.progress + 1e-9);
      if (makeCount > r.matStock) makeCount = r.matStock;
      if (makeCount > 0) {
        f.progress = Math.max(0, f.progress - makeCount);
        if (r.matStock - makeCount <= 0) f.progress = 0;
        f.materials[r.mat.id] -= makeCount;
        f.totalProduced = (f.totalProduced || 0) + makeCount;
        const batchValue = makeCount * r.unitSellPrice;
        changed = true;

        if (f.autoSell) {
          let netBatch = batchValue;
          if ((f.owedElec || 0) > 0) {
            const payOwed = Math.min(netBatch, f.owedElec);
            f.owedElec = Math.max(0, Math.round(f.owedElec - payOwed));
            netBatch -= payOwed;
          }
          f.totalSold = (f.totalSold || 0) + makeCount;
          f.totalRevenue = Math.round((f.totalRevenue || 0) + batchValue);
          state.cash = Math.round(state.cash + netBatch);
          state.lifetimeEarnings = Math.round(state.lifetimeEarnings + netBatch);
        } else {
          f.clothStock = (f.clothStock || 0) + makeCount;
          f.clothValue = Math.round((f.clothValue || 0) + batchValue);
        }
      }
    }

    return changed;
  }

  // ---- Actions ----
  function spend(state, factory, cost, title, detail) {
    const clean = Math.round(cost);
    if (state.cash < clean) {
      U.showToast('Low Cash', `Need ${U.formatMoney(clean - state.cash)} more`, 'error');
      U.playSound('error');
      return false;
    }
    state.cash = Math.max(0, Math.round(state.cash - clean));
    factory.totalExpenses = Math.round((factory.totalExpenses || 0) + clean);
    S.addLedgerEntry(state, 'upgrade', title, detail, -clean);
    S.recordHistorySnapshot(state, true);
    U.showCashFloat(-clean);
    return true;
  }

  function acquireSpace(app, tier, mode) {
    const f = ensureFactory(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def) return;
    if (!f.spaces[tier]) f.spaces[tier] = { rent: 0, buy: 0 };
    if (mode === 'rent') {
      if (!spend(app.state, f, def.rentPerPeriod, `Rent: ${def.name}`, `Tier ${tier} (6-month term)`)) return;
      f.spaces[tier].rent = (f.spaces[tier].rent || 0) + 1;
      if (tier > (f.spaceTier || 0)) { f.spaceTier = tier; f.spaceMode = 'rent'; }
      if (app.state.account && !f.lastBilledDay) f.lastBilledDay = C.getGameClock(app.state.account.createdAt).day;
    } else {
      if (!spend(app.state, f, def.buyCost, `Buy: ${def.name}`, `Tier ${tier} owned`)) return;
      f.spaces[tier].buy = (f.spaces[tier].buy || 0) + 1;
      const curDay = app.state.account ? C.getGameClock(app.state.account.createdAt).day : 1;
      if (!Array.isArray(f.spaceLots)) f.spaceLots = [];
      f.spaceLots.push({ tier, buyCost: def.buyCost, boughtDay: curDay });
      if (tier >= (f.spaceTier || 0)) { f.spaceTier = tier; f.spaceMode = 'buy'; }
    }
    U.playSound('upgrade');
    app.onStateChanged();
  }

  function buyInfra(app, infraId) {
    const f = ensureFactory(app.state);
    const def = INFRA_ITEMS[infraId];
    if (!def) return;
    const info = getInfraUpgradeInfo(f, infraId);
    if (info.missing <= 0) return;
    if (!spend(app.state, f, info.cost, `Power: ${def.name}`, `Covered ${info.needed} machine(s)`)) return;
    f[def.countKey] = info.needed;
    f[infraId] = true;
    U.playSound('upgrade');
    app.onStateChanged();
  }

  function openLiveQtyModal(title, unitPrice, maxQty, currentQty, onConfirm) {
    const root = document.getElementById('modal-root');
    if (!root) return;
    const initVal = Math.max(1, Math.min(maxQty > 0 ? maxQty : 999999, Math.floor(Number(currentQty) || 10)));
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="${U.escapeHtml(title)}">
        <div class="modal-header">
          <h3>${U.escapeHtml(title)}</h3>
          <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
        </div>
        <div class="modal-body stack-md">
          <div style="display:flex;gap:10px;align-items:center;">
            <input type="number" class="input tabular" id="live-qty-input" min="1" value="${initVal}" style="flex:1;" />
            <div style="min-width:120px;text-align:right;">
              <div class="text-muted" style="font-size:11px;">Total Price</div>
              <strong class="tabular" id="live-qty-total" style="font-size:16px;color:var(--green-400);">${U.formatMoney(initVal * unitPrice)}</strong>
            </div>
          </div>
          <div class="text-muted tabular" style="font-size:12px;">
            Unit: ${U.formatMoney(unitPrice)} · Max fits/affordable: ${maxQty}
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="btn btn-sm btn-secondary" data-close>Cancel</button>
            <button type="button" class="btn btn-sm btn-primary" id="live-qty-ok">Save &amp; Buy</button>
          </div>
        </div>
      </div>
    `;
    const inputEl = backdrop.querySelector('#live-qty-input');
    const totalEl = backdrop.querySelector('#live-qty-total');
    const close = () => backdrop.remove();
    inputEl.addEventListener('input', () => {
      const q = Math.max(0, Math.floor(Number(inputEl.value) || 0));
      totalEl.textContent = U.formatMoney(q * unitPrice);
      totalEl.style.color = q > maxQty ? '#f87171' : 'var(--green-400)';
    });
    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('#live-qty-ok').addEventListener('click', () => {
      const q = Math.floor(Number(inputEl.value) || 0);
      if (Number.isFinite(q) && q > 0) onConfirm(q);
      close();
    });
    root.innerHTML = '';
    root.appendChild(backdrop);
    inputEl.focus();
  }

  function buyMachine(app, machineId, qty) {
    const f = ensureFactory(app.state);
    const cap = getTotalSpaceCapacity(f);
    if (cap.totalCount <= 0) return;
    const def = MACHINES[machineId];
    const usedUnits = getUsedSpaceUnits(f);
    const freeUnits = Math.max(0, cap.maxUnits - usedUnits);
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    const unitCost = getMachineCost(machineId);
    const maxBySpace = Math.floor(freeUnits / def.size);
    const maxByCash = Math.floor(app.state.cash / unitCost);
    const buyCount = Math.min(count, maxBySpace, maxByCash);
    if (buyCount <= 0) return;
    const totalCost = unitCost * buyCount;
    if (!spend(app.state, f, totalCost, `Machine: ${def.name} ×${buyCount}`, `+${def.speedPerMin * buyCount} cloth/min`)) return;
    f.machines[machineId] = (f.machines[machineId] || 0) + buyCount;
    U.playSound('upgrade');
    app.onStateChanged();
  }

  function hireTailor(app, level) {
    const f = ensureFactory(app.state);
    const cap = getTotalSpaceCapacity(f);
    if (cap.totalCount <= 0) return;
    if (f.tailors.length >= cap.maxTailors) return;
    const def = getTailorLevelDef(level || selectedHireLevel || 1);
    if (def.hireFee > 0 && !spend(app.state, f, def.hireFee, `Hired Lv ${def.level} Tailor`, `Salary $${def.salary}/day`)) return;
    const name = TAILOR_NAMES[f.tailors.length % TAILOR_NAMES.length] + (f.tailors.length >= TAILOR_NAMES.length ? ` ${f.tailors.length + 1}` : '');
    if (def.hireFee === 0) S.addLedgerEntry(app.state, 'upgrade', `Hired ${name} (Lv ${def.level})`, `Salary $${def.salary}/day`, 0);
    f.tailors.push({
      id: 't_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name,
      level: def.level,
      speedLv: def.level,
      qualityLv: def.level,
      assignedMachineId: null,
      training: null
    });
    U.playSound('upgrade');
    app.onStateChanged();
  }

  function fireTailor(app, tailorId) {
    const f = ensureFactory(app.state);
    const t = f.tailors.find((x) => x.id === tailorId);
    if (!t) return;
    // Settle any pending accrued salary immediately so nobody can unhire to dodge pay
    const pending = Math.ceil(Number(f.accruedWages) || 0);
    if (pending > 0 && app.state.cash > 0) {
      const paid = Math.min(app.state.cash, pending);
      app.state.cash = Math.max(0, Math.round(app.state.cash - paid));
      f.totalExpenses = Math.round((f.totalExpenses || 0) + paid);
      f.accruedWages = 0;
      S.addLedgerEntry(app.state, 'upgrade', `Final Salary: ${t.name}`, 'Settled on unhire', -paid);
    }
    if (t.assignedMachineId) {
      const slot = f.machineSlots.find((s) => s.id === t.assignedMachineId);
      if (slot) slot.assignedTailorId = null;
    }
    f.tailors = f.tailors.filter((x) => x.id !== tailorId);
    S.addLedgerEntry(app.state, 'task', `Unhired ${t.name}`, 'Tailor freed', 0);
    U.playSound('click');
    app.onStateChanged();
  }

  function trainTailor(app, tailorId, skill) {
    const f = ensureFactory(app.state);
    const t = f.tailors.find((x) => x.id === tailorId);
    if (!t || t.training) return;
    const lv = skill === 'speed' ? t.speedLv : t.qualityLv;
    if (lv >= MAX_SKILL_LEVEL) return;
    const cost = getSkillTrainCost(lv);
    const sec = getSkillTrainSec(lv);
    if (!spend(app.state, f, cost, `Train: ${t.name}`, `${skill} Lv ${lv + 1} (${formatTrainTime(sec)})`)) return;
    t.training = { skill, endsAt: Date.now() + sec * 1000 };
    U.playSound('click');
    U.showToast('Training Started', `${t.name} · ${formatTrainTime(sec)}`, 'info');
    app.onStateChanged();
  }

  function buyMaterial(app, matId, qty) {
    const f = ensureFactory(app.state);
    const mat = MATERIALS[matId];
    if (!mat) return;
    const cost = mat.buyCost * qty;
    if (!spend(app.state, f, cost, `Buy: ${mat.name}`, `${qty} units`)) return;
    f.materials[matId] = (f.materials[matId] || 0) + qty;
    f.activeMaterial = matId;
    U.playSound('click');
    U.showToast('Stocked', `+${qty} ${mat.name}`, 'success');
    app.onStateChanged();
  }

  function sellMaterial(app, matId, qty) {
    const f = ensureFactory(app.state);
    const mat = MATERIALS[matId];
    if (!mat) return;
    const stock = Math.max(0, Math.floor(Number(f.materials[matId]) || 0));
    if (stock <= 0) return;
    const sellQty = qty === 'all' ? stock : Math.min(stock, Math.max(1, Math.floor(Number(qty) || 0)));
    if (sellQty <= 0) return;
    const refund = Math.round(mat.buyCost * sellQty * 0.9);
    f.materials[matId] = Math.max(0, stock - sellQty);
    if (f.materials[matId] <= 0 && f.activeMaterial === matId) f.progressSec = 0;
    app.state.cash = Math.round(app.state.cash + refund);
    app.state.lifetimeEarnings = Math.round(app.state.lifetimeEarnings + refund);
    S.addLedgerEntry(app.state, 'task', `Sold Material: ${mat.name}`, `×${sellQty} (90% resale)`, refund);
    U.playSound('success');
    U.showCashFloat(refund);
    U.showToast('Sold Material', `-${sellQty} ${mat.name} · +${U.formatMoney(refund)}`, 'success');
    app.onStateChanged();
  }

  function sellClothStock(app) {
    const f = ensureFactory(app.state);
    if ((f.clothStock || 0) <= 0) return;
    const count = f.clothStock;
    const val = Math.round(f.clothValue || 0);
    f.clothStock = 0;
    f.clothValue = 0;
    f.totalSold = (f.totalSold || 0) + count;
    f.totalRevenue = Math.round((f.totalRevenue || 0) + val);
    app.state.cash = Math.round(app.state.cash + val);
    app.state.lifetimeEarnings = Math.round(app.state.lifetimeEarnings + val);
    S.addLedgerEntry(app.state, 'task', 'Cloth Sold', `${count} units`, val);
    U.playSound('success');
    U.showCashFloat(val);
    U.showToast('Sold', `${count} cloth · +${U.formatMoney(val)}`, 'success');
    app.onStateChanged();
  }

  function assignTailorToMachine(app, slotId, tailorId) {
    const f = ensureFactory(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    const tailor = f.tailors.find((t) => t.id === tailorId);
    if (!slot || !tailor) return;
    if (tailor.training) {
      U.showToast('Busy', `${tailor.name} is training`, 'warning');
      return;
    }
    // Remove tailor from previous machine if reassigned
    if (tailor.assignedMachineId) {
      const prev = f.machineSlots.find((s) => s.id === tailor.assignedMachineId);
      if (prev) prev.assignedTailorId = null;
    }
    // Free previous tailor on this slot if occupied
    if (slot.assignedTailorId) {
      const oldT = f.tailors.find((t) => t.id === slot.assignedTailorId);
      if (oldT) oldT.assignedMachineId = null;
    }
    slot.assignedTailorId = tailor.id;
    tailor.assignedMachineId = slot.id;
    const mDef = MACHINES[slot.type];
    U.playSound('click');
    U.showToast('Assigned', `${tailor.name} → ${mDef ? mDef.name : slot.type}`, 'success');
    app.onStateChanged();
  }

  function removeTailorFromMachine(app, slotId) {
    const f = ensureFactory(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot || !slot.assignedTailorId) return;
    const tailor = f.tailors.find((t) => t.id === slot.assignedTailorId);
    if (tailor) tailor.assignedMachineId = null;
    slot.assignedTailorId = null;
    U.playSound('click');
    U.showToast('Removed', `${tailor ? tailor.name : 'Tailor'} is now Idle`, 'info');
    app.onStateChanged();
  }

  function repairMachineSlot(app, slotId) {
    const f = ensureFactory(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot || !slot.broken) return;
    const cost = Math.max(1, Math.round(slot.repairCost || 0));
    if (!spend(app.state, f, cost, `Repair ${MACHINES[slot.type].name}`, 'Breakdown fixed')) return;
    slot.broken = false;
    slot.repairCost = 0;
    U.playSound('success');
    app.onStateChanged();
  }

  function renewMachineSlot(app, slotId) {
    const f = ensureFactory(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot || !slot.needsRenew) return;
    const base = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 100;
    const cost = Math.round(base * 0.2);
    if (!spend(app.state, f, cost, `Renew ${MACHINES[slot.type].name}`, '100-day renewal (20%)')) return;
    slot.workingDays = 0;
    slot.needsRenew = false;
    U.playSound('success');
    app.onStateChanged();
  }

  function getMachineSlotValue(slot) {
    if (!slot) return 0;
    const base = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 0;
    const pct = Math.max(40, 100 - Math.min(100, Math.floor(slot.workingDays || 0)));
    return Math.max(0, Math.round(base * pct / 100));
  }

  function getLoanableMachineList(state) {
    const f = ensureFactory(state);
    return (f.machineSlots || []).map((slot) => {
      const mDef = MACHINES[slot.type];
      return {
        key: `cloth:${slot.id}`,
        factoryType: 'cloth',
        factoryLabel: 'Cloth Factory',
        slotId: slot.id,
        type: slot.type,
        name: mDef ? mDef.name : slot.type,
        workingDays: Math.floor(slot.workingDays || 0),
        value: getMachineSlotValue(slot),
        broken: Boolean(slot.broken),
        needsRenew: Boolean(slot.needsRenew)
      };
    });
  }

  // Force-sells a single Cloth Factory machine for loan EMI recovery without crediting state.cash.
  function forceSellMachineForLoan(state, slotId, reason) {
    const f = ensureFactory(state);
    const slot = (f.machineSlots || []).find((s) => s.id === slotId);
    if (!slot) return { ok: false, salePrice: 0 };
    const mDef = MACHINES[slot.type];
    const name = mDef ? mDef.name : slot.type;
    const salePrice = getMachineSlotValue(slot);
    if (slot.assignedTailorId) {
      const t = (f.tailors || []).find((x) => x.id === slot.assignedTailorId);
      if (t) t.assignedMachineId = null;
    }
    f.machines[slot.type] = Math.max(0, (f.machines[slot.type] || 0) - 1);
    f.machineSlots = f.machineSlots.filter((s) => s.id !== slotId);
    S.addLedgerEntry(
      state,
      'upgrade',
      'Forced Machine Sale (Loan)',
      `Cloth · ${name}${reason ? ` · ${reason}` : ''}`,
      salePrice,
      'usd'
    );
    S.recordHistorySnapshot(state, true);
    return { ok: true, key: `cloth:${slotId}`, slotId, name, salePrice };
  }

  function sellMachineSlot(app, slotId) {
    const f = ensureFactory(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot) return;
    if (global.DTLoans && global.DTLoans.isMachinePledged && global.DTLoans.isMachinePledged(app.state, 'cloth', slotId)) {
      U.playSound('error');
      if (U.showToast) U.showToast('Machine Pledged', 'Repay its loan before selling this machine', 'warning');
      return;
    }
    const pct = Math.max(40, 100 - Math.min(100, Math.floor(slot.workingDays || 0)));
    const refund = getMachineSlotValue(slot);
    if (slot.assignedTailorId) {
      const t = f.tailors.find((x) => x.id === slot.assignedTailorId);
      if (t) t.assignedMachineId = null;
    }
    f.machines[slot.type] = Math.max(0, (f.machines[slot.type] || 0) - 1);
    f.machineSlots = f.machineSlots.filter((s) => s.id !== slotId);
    app.state.cash = Math.round(app.state.cash + refund);
    app.state.lifetimeEarnings = Math.round(app.state.lifetimeEarnings + refund);
    S.addLedgerEntry(app.state, 'task', `Sold ${MACHINES[slot.type].name}`, `${pct}% value (${slot.workingDays || 0}d worn)`, refund);
    U.playSound('success');
    app.onStateChanged();
  }

  function sellSpaceCopy(app, tier) {
    const f = ensureFactory(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def || !f.spaces[tier] || (f.spaces[tier].buy || 0) <= 0) return;
    const cap = getTotalSpaceCapacity(f);
    const usedUnits = getUsedSpaceUnits(f);
    if (cap.maxUnits - def.maxMachines < usedUnits || cap.maxTailors - def.maxTailors < f.tailors.length) {
      return;
    }
    const curDay = app.state.account ? C.getGameClock(app.state.account.createdAt).day : 1;
    let lotIdx = -1;
    if (Array.isArray(f.spaceLots)) {
      lotIdx = f.spaceLots.findIndex((l) => l.tier === tier);
    }
    let refund = def.buyCost;
    let daysOwned = 0;
    if (lotIdx >= 0) {
      const lot = f.spaceLots[lotIdx];
      daysOwned = Math.max(0, curDay - (lot.boughtDay || curDay));
      refund = Math.round((lot.buyCost || def.buyCost) * (100 + daysOwned) / 100);
      f.spaceLots.splice(lotIdx, 1);
    }
    f.spaces[tier].buy = Math.max(0, (f.spaces[tier].buy || 0) - 1);
    app.state.cash = Math.round(app.state.cash + refund);
    app.state.lifetimeEarnings = Math.round(app.state.lifetimeEarnings + refund);
    S.addLedgerEntry(app.state, 'task', `Sold ${def.name}`, `+${daysOwned}% (${daysOwned}d owned)`, refund);
    U.playSound('success');
    app.onStateChanged();
  }

  function recalcSpaceTier(f) {
    let highest = 0;
    let mode = 'rent';
    SPACE_TIERS.forEach((t) => {
      const e = f.spaces && f.spaces[t.tier];
      if (!e) return;
      const b = Math.max(0, Math.floor(Number(e.buy) || 0));
      const rn = Math.max(0, Math.floor(Number(e.rent) || 0));
      if (b + rn > 0) {
        highest = t.tier;
        mode = b > 0 ? 'buy' : 'rent';
      }
    });
    f.spaceTier = highest;
    f.spaceMode = highest > 0 ? mode : 'none';
  }

  function endRentSpaceCopy(app, tier) {
    const f = ensureFactory(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def || !f.spaces[tier] || (f.spaces[tier].rent || 0) <= 0) return;
    const cap = getTotalSpaceCapacity(f);
    const usedUnits = getUsedSpaceUnits(f);
    if (cap.maxUnits - def.maxMachines < usedUnits || cap.maxTailors - def.maxTailors < f.tailors.length) {
      U.showToast('Space in use', 'Remove extra machines or tailors first', 'error');
      return;
    }
    f.spaces[tier].rent = Math.max(0, (f.spaces[tier].rent || 0) - 1);
    recalcSpaceTier(f);
    S.addLedgerEntry(app.state, 'task', `Ended Rent: ${def.name}`, `Stopped ${U.formatMoney(def.rentPerPeriod)}/6m`, 0);
    U.playSound('click');
    U.showToast('Rent Ended', `${def.name} closed · future rent stopped`, 'info');
    app.onStateChanged();
  }

  function payElectricityBill(app) {
    const f = ensureFactory(app.state);
    const owed = Math.round(f.owedElec || 0);
    if (owed <= 0) return;
    if (!spend(app.state, f, owed, 'Electricity Arrears', 'Power restored')) return;
    f.owedElec = 0;
    f.unpaidElecDays = 0;
    f.powerOn = true;
    f.sealed = false;
    U.playSound('success');
    U.showToast('Power Restored', 'Factory is open again!', 'success');
    app.onStateChanged();
  }

  // ---- UI Rendering ----
  function renderOverview(f, r) {
    const elecPartial = r.checks.electricity && r.elecInfo && !r.elecInfo.covered;
    const wirePartial = r.checks.wiring && r.wireInfo && !r.wireInfo.covered;
    const gateHtml = [
      { label: 'Space', ok: r.checks.space, partial: false, tab: 'space' },
      { label: elecPartial ? `Power (${r.elecInfo.installed}/${r.elecInfo.needed})` : 'Power', ok: r.checks.electricity && !elecPartial, partial: elecPartial, tab: f.owedElec > 0 ? 'overview' : 'power' },
      { label: wirePartial ? `Wiring (${r.wireInfo.installed}/${r.wireInfo.needed})` : 'Wiring', ok: r.checks.wiring && !wirePartial, partial: wirePartial, tab: 'power' },
      { label: 'Machine', ok: r.checks.machines, partial: false, tab: 'machines' },
      { label: 'Assigned', ok: r.checks.tailors, partial: false, tab: 'floor' },
      { label: 'Material', ok: r.checks.materials, partial: false, tab: 'materials' }
    ].map((g) => `<button type="button" class="tag ${g.ok ? 'tag-green' : 'tag-amber'}" data-ftab="${g.tab}" style="cursor:pointer;">${g.ok ? '✓' : g.partial ? '◐' : '!'} ${g.label}</button>`).join('');

    const progPct = Math.round((f.progress || 0) * 100);
    const profit = Math.round((f.totalRevenue || 0) - (f.totalExpenses || 0));
    const powerBanner = (f.owedElec || 0) > 0
      ? `<div style="padding:10px 12px;border-radius:10px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.45);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <span style="font-size:13px;font-weight:700;color:#fcd34d;">Bill Due: ${U.formatMoney(f.owedElec || 0)} (auto-deducts from sales)</span>
          <button type="button" class="btn btn-sm btn-primary" id="fac-pay-elec-btn">Pay Bill</button>
        </div>`
      : '';

    return `
      <div class="stack-md">
        <div class="card">
          <div class="card-header" style="margin-bottom:12px;">
            <div>
              <h3 class="card-title">${U.icon('layers')} Cloth Making Factory</h3>
            </div>
            <span class="tag ${r.isRunning ? 'tag-green' : f.sealed ? 'tag-red' : 'tag-amber'}">${f.sealed ? 'Sealed' : r.isRunning ? '● Running' : 'Paused'}</span>
          </div>

          ${powerBanner}

          <div class="product-stats-row" style="margin-bottom:12px;">
            <div><div class="pstat-label">Output</div><div class="pstat-val tabular text-green">${(r.unitsPerHour / 25).toFixed(2)}</div></div>
            <div><div class="pstat-label">Active Slots</div><div class="pstat-val tabular">${r.workingSlots}/${r.totalMachines}</div></div>
            <div><div class="pstat-label">Power/Mo</div><div class="pstat-val tabular text-amber">${U.formatMoney(r.dailyElectricity)}</div></div>
          </div>
          <div class="text-muted tabular" style="font-size:11px;margin-bottom:10px;">
            Electricity: $${ELEC_BASE_COST}/mo base + machines (charged 1/30 daily while working) · Salaries: ${U.formatMoney(f.tailors.reduce((s, t) => s + getTailorSalary(t), 0))}/day
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">${gateHtml}<span class="tag tag-blue tabular">Rent Day ${(f.lastBilledDay || 1) + BILLING_PERIOD_DAYS}</span></div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--border-subtle);">
            <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;">
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;cursor:pointer;">
                <input type="checkbox" id="fac-autosell" ${f.autoSell ? 'checked' : ''} /> Auto-Sell
              </label>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;cursor:pointer;">
                <input type="checkbox" id="fac-autopay-elec" ${f.autoPayElec !== false ? 'checked' : ''} /> Auto-Pay Bill
              </label>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="fac-sell-btn" ${f.clothStock > 0 ? '' : 'disabled'}>
                Sell ${f.clothStock || 0} (${U.formatMoney(f.clothValue || 0)})
              </button>
            </div>
          </div>
        </div>

        <div class="grid-kpi-3">
          <div class="kpi-card" style="--kpi-accent:var(--green-400)">
            <div class="kpi-label">Produced</div>
            <div class="kpi-value tabular">${f.totalProduced || 0}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:var(--blue-400)">
            <div class="kpi-label">Revenue</div>
            <div class="kpi-value tabular">${U.formatMoney(f.totalRevenue || 0)}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:${profit >= 0 ? 'var(--green-400)' : 'var(--red-400)'}">
            <div class="kpi-label">Net Profit</div>
            <div class="kpi-value tabular ${profit > 0 ? 'text-green' : profit < 0 ? 'text-red' : ''}">${U.formatMoney(profit, profit !== 0)}</div>
          </div>
        </div>
      </div>
    `;
  }

  function renderPower(state, f, r) {
    const totalMachines = getTotalMachines(f);
    const infraHtml = Object.values(INFRA_ITEMS).map((item) => {
      const info = getInfraUpgradeInfo(f, item.id);
      const can = state.cash >= info.cost;
      const statusText = info.covered
        ? `Covered ${info.installed}/${info.needed} machine${info.needed === 1 ? '' : 's'}`
        : `Covered ${info.installed}/${info.needed} · +${info.missing} needed (${U.formatMoney(item.perMachineCost)}/extra machine)`;
      const btnLabel = info.installed === 0
        ? `Install ${U.formatMoney(info.cost)}`
        : `Upgrade +${info.missing} · ${U.formatMoney(info.cost)}`;
      return `
        <div class="card" style="padding:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-color:${info.covered ? 'rgba(52,211,153,0.45)' : 'rgba(245,158,11,0.45)'};">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="color:${info.covered ? 'var(--green-400)' : 'var(--amber-400)'};">${U.icon(item.icon)}</span>
            <div>
              <strong style="font-size:14px;">${item.name}</strong>
              <div class="text-muted tabular" style="font-size:12px;">${statusText}</div>
              <div class="text-muted tabular" style="font-size:11px;">Base: ${U.formatMoney(item.baseCost)} (1st machine) · +${U.formatMoney(item.perMachineCost)} per extra machine</div>
            </div>
          </div>
          ${info.covered
            ? `<span class="tag tag-green">ON (${info.installed}/${info.needed})</span>`
            : `<button type="button" class="btn btn-sm btn-primary" data-buy-infra="${item.id}" ${can ? '' : 'disabled'}>${btnLabel}</button>`
          }
        </div>
      `;
    }).join('');

    const connectedCount = Math.min(r.elecInfo ? r.elecInfo.installed : 0, r.wireInfo ? r.wireInfo.installed : 0, totalMachines);
    const powerBadgeLabel = r.infraAllCovered
      ? 'Fully Powered'
      : (r.checks.electricity && r.checks.wiring && connectedCount > 0)
        ? `Partial (${connectedCount}/${totalMachines} Running)`
        : 'Setup Required';
    const powerNoteHtml = (!r.infraAllCovered && r.checks.electricity && r.checks.wiring && connectedCount > 0)
      ? `<div class="text-muted" style="font-size:12px;margin-top:4px;">${connectedCount} connected machine${connectedCount === 1 ? '' : 's'} keep running. Upgrade to power ${r.unpoweredSlots} new machine${r.unpoweredSlots === 1 ? '' : 's'}.</div>`
      : '';

    return `
      <div class="stack-md">
        <div class="card" style="padding:13px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <strong style="font-size:14px;">Power &amp; Wiring Department</strong>
            <div class="text-muted tabular" style="font-size:12px;">Total machines: ${totalMachines} · Connected: ${connectedCount} · Monthly bill: ${U.formatMoney(r.dailyElectricity)}/mo</div>
            ${powerNoteHtml}
          </div>
          <span class="tag ${r.infraAllCovered ? 'tag-green' : 'tag-amber'}">${powerBadgeLabel}</span>
        </div>
        <div class="stack-md">${infraHtml}</div>
      </div>
    `;
  }

  function renderSpace(state, f) {
    const cap = getTotalSpaceCapacity(f);
    const usedUnits = getUsedSpaceUnits(f);
    const curDay = state.account ? C.getGameClock(state.account.createdAt).day : 1;
    const tiersHtml = SPACE_TIERS.map((t) => {
      const entry = (f.spaces && f.spaces[t.tier]) || { rent: 0, buy: 0 };
      const count = (entry.buy || 0) + (entry.rent || 0);
      const bought = entry.buy || 0;
      const rented = entry.rent || 0;
      const hasCapacityRoom = (cap.maxUnits - t.maxMachines >= usedUnits) && (cap.maxTailors - t.maxTailors >= f.tailors.length);
      const canSell = bought > 0 && hasCapacityRoom;
      const canEndRent = rented > 0 && hasCapacityRoom;
      let sellPrice = t.buyCost;
      if (bought > 0 && Array.isArray(f.spaceLots)) {
        const lot = f.spaceLots.find((l) => l.tier === t.tier);
        if (lot) {
          const daysOwned = Math.max(0, curDay - (lot.boughtDay || curDay));
          sellPrice = Math.round((lot.buyCost || t.buyCost) * (100 + daysOwned) / 100);
        }
      }
      return `
        <div class="card" style="padding:13px;border-color:${count > 0 ? 'rgba(52,211,153,0.45)' : 'var(--border-subtle)'};">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
            <strong>T${t.tier} · ${t.name}</strong>
            ${count > 0 ? `<span class="tag tag-green tabular">Owned ${bought} · Rented ${rented}</span>` : ''}
          </div>
          <div class="text-muted" style="font-size:12px;margin-bottom:8px;">Capacity: ${t.maxMachines} machine units · ${t.maxTailors} tailors</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-secondary" data-space="${t.tier}:rent" ${state.cash < t.rentPerPeriod ? 'disabled' : ''}>
              Rent +1 · ${U.formatMoney(t.rentPerPeriod)}/6m
            </button>
            <button type="button" class="btn btn-sm btn-primary" data-space="${t.tier}:buy" ${state.cash < t.buyCost ? 'disabled' : ''}>
              Buy +1 · ${U.formatMoney(t.buyCost)}
            </button>
            ${rented > 0 ? `<button type="button" class="btn btn-sm btn-danger" data-end-rent-space="${t.tier}" ${canEndRent ? '' : 'disabled'} title="${canEndRent ? 'Close 1 rented space and stop future rent' : 'Remove extra machines or tailors first'}">End Rent 1</button>` : ''}
            ${bought > 0 ? `<button type="button" class="btn btn-sm btn-danger" data-sell-space="${t.tier}" ${canSell ? '' : 'disabled'}>Sell 1 · ${U.formatMoney(sellPrice)}</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="stack-md">
        <div class="tag tag-blue tabular" style="align-self:flex-start;">Total Capacity: ${cap.maxUnits} units · ${cap.maxTailors} tailors (${cap.totalCount} spaces)</div>
        <div class="grid-2">${tiersHtml}</div>
      </div>
    `;
  }

  function bulkUnhireFree(app) {
    const f = ensureFactory(app.state);
    const freeCount = f.tailors.filter((t) => !t.training && !t.assignedMachineId).length;
    if (freeCount <= 0) return;
    const pending = Math.ceil(Number(f.accruedWages) || 0);
    if (pending > 0 && app.state.cash > 0) {
      const paid = Math.min(app.state.cash, pending);
      app.state.cash = Math.max(0, Math.round(app.state.cash - paid));
      f.totalExpenses = Math.round((f.totalExpenses || 0) + paid);
      f.accruedWages = 0;
    }
    f.tailors = f.tailors.filter((t) => t.training || t.assignedMachineId);
    S.addLedgerEntry(app.state, 'task', `Unhired ${freeCount} Free Tailors`, 'Bulk release', 0);
    U.playSound('click');
    app.onStateChanged();
  }

  function renderMachines(state, f, r) {
    const cap = getTotalSpaceCapacity(f);
    const maxUnits = cap.maxUnits;
    const usedUnits = getUsedSpaceUnits(f);
    const freeUnits = Math.max(0, maxUnits - usedUnits);
    const customMachQty = Math.max(1, Math.floor(Number(f.customMachQty) || 10));
    const cards = MACHINE_ORDER.map((id) => {
      const m = MACHINES[id];
      const owned = f.machines[id] || 0;
      const cost = getMachineCost(id);
      const maxFit = Math.floor(freeUnits / m.size);
      const can1 = cap.totalCount > 0 && maxFit >= 1 && state.cash >= cost;
      const can10 = cap.totalCount > 0 && maxFit >= 10 && state.cash >= cost * 10;
      const can100 = cap.totalCount > 0 && maxFit >= 100 && state.cash >= cost * 100;
      const canCust = cap.totalCount > 0 && maxFit >= customMachQty && state.cash >= cost * customMachQty;
      return `
        <div class="card stack-md" style="padding:15px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="upgrade-icon" style="width:38px;height:38px;color:var(--blue-400);">${U.icon(m.icon)}</span>
              <div>
                <strong>${m.name}</strong>
                <div class="text-muted" style="font-size:12px;">+${(m.speedPerMin * (10 / 24)).toFixed(1)} cloth/hr · Size: ${m.size}u · ${U.formatMoney(cost)}/each</div>
              </div>
            </div>
            <span class="tag tag-blue tabular">Owned: ${owned}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" data-buy-machine="${id}:1" ${can1 ? '' : 'disabled'}>+1 (${U.formatMoney(cost)})</button>
            <button type="button" class="btn btn-sm btn-primary" data-buy-machine="${id}:10" ${can10 ? '' : 'disabled'}>+10 (${U.formatMoney(cost * 10)})</button>
            <button type="button" class="btn btn-sm btn-primary" data-buy-machine="${id}:100" ${can100 ? '' : 'disabled'}>+100 (${U.formatMoney(cost * 100)})</button>
            <button type="button" class="btn btn-sm btn-primary" data-buy-machine="${id}:${customMachQty}" ${canCust ? '' : 'disabled'}>+${customMachQty} (${U.formatMoney(cost * customMachQty)})</button>
            <button type="button" class="btn btn-sm btn-secondary" data-mach-custom="${id}">Custom</button>
          </div>
        </div>
      `;
    }).join('');
    return `
      <div class="stack-md">
        <div class="tag tag-muted tabular" style="align-self:flex-start;">Space Used: ${usedUnits} / ${maxUnits} units (${freeUnits} free)</div>
        <div class="grid-3">${cards}</div>
      </div>
    `;
  }

  function renderTailors(state, f) {
    const cap = getTotalSpaceCapacity(f);
    const maxT = cap.maxTailors;
    const totalSalary = f.tailors.reduce((sum, t) => sum + getTailorSalary(t), 0);
    const selDef = getTailorLevelDef(selectedHireLevel);
    const unlocked = (f.spaceTier || 1) >= selDef.unlockTier;
    const canHire = cap.totalCount > 0 && f.tailors.length < maxT && unlocked && state.cash >= selDef.hireFee;

    const lvOptions = TAILOR_LEVELS.map((d) => {
      const ok = (f.spaceTier || 1) >= d.unlockTier;
      return `<option value="${d.level}" ${d.level === selDef.level ? 'selected' : ''}>Lv ${d.level} · ${d.speedPct}% Spd · ${d.qualityMult.toFixed(2)}× Qual · ${U.formatMoney(d.salary)}/day ${d.hireFee > 0 ? `(Fee ${U.formatMoney(d.hireFee)})` : '(Free)'}${ok ? '' : ` [Need T${d.unlockTier}]`}</option>`;
    }).join('');

    const visibleTailors = f.tailors.slice(0, tailorsShowLimit);
    const listHtml = f.tailors.length === 0
      ? `<div class="card empty-state">No tailors hired yet.</div>`
      : visibleTailors.map((t) => {
          const def = getTailorLevelDef(t.level || t.speedLv || 1);
          return `
            <div class="card stack-md" style="padding:14px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <div>
                  <strong>${U.escapeHtml(t.name)}</strong>
                  <div class="text-muted tabular" style="font-size:12px;">Lv ${def.level} · Speed ${def.speedPct}% · Quality ${def.qualityMult.toFixed(2)}× · ${U.formatMoney(def.salary)}/day</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  ${t.assignedMachineId ? `<span class="tag tag-green">Working</span>` : `<span class="tag tag-amber">Free</span>`}
                  <button type="button" class="btn btn-sm btn-danger" data-fire-tailor="${t.id}" style="min-height:28px;padding:4px 10px;font-size:11px;">Unhire</button>
                </div>
              </div>
            </div>
          `;
        }).join('');

    const freeTailorCount = f.tailors.filter((t) => !t.training && !t.assignedMachineId).length;
    return `
      <div class="stack-md">
        <div class="card stack-md" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:14px;">Hire Trained Tailor</strong>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <span class="tag tag-muted tabular">${f.tailors.length}/${maxT} · Total ${U.formatMoney(totalSalary)}/day</span>
              ${freeTailorCount > 0 ? `<button type="button" class="btn btn-sm btn-danger" id="fac-unhire-free-btn">Unhire All Free (${freeTailorCount})</button>` : ''}
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <select class="select" id="fac-hire-level" style="flex:1;min-width:190px;">${lvOptions}</select>
            <button type="button" class="btn btn-primary" id="fac-hire-btn" ${canHire ? '' : 'disabled'}>
              Hire Lv ${selDef.level}${selDef.hireFee > 0 ? ` · ${U.formatMoney(selDef.hireFee)}` : ' (Free)'}
            </button>
          </div>
        </div>
        <div class="grid-2">${listHtml}</div>
        ${f.tailors.length > visibleTailors.length ? `<button type="button" class="btn btn-secondary btn-block" id="fac-tailors-more">Show More (${f.tailors.length - visibleTailors.length} remaining)</button>` : ''}
      </div>
    `;
  }

  function renderMaterials(state, f) {
    const activeTier = Math.max(1, Number(f.spaceTier) || 1);
    const totalStock = MATERIAL_ORDER.reduce((sum, id) => sum + Math.max(0, Math.floor(Number(f.materials[id]) || 0)), 0);
    const typePills = FABRIC_TYPE_ORDER.map((tId) => {
      const t = FABRIC_TYPES[tId];
      const unlocked = activeTier >= t.unlockTier;
      const tStock = FABRIC_GRADE_ORDER.reduce((s, gId) => s + Math.max(0, Math.floor(Number(f.materials[`${tId}_${gId}`]) || 0)), 0);
      return `<button type="button" class="filter-pill ${selectedMatType === tId ? 'active' : ''}" data-mat-type="${tId}">
        ${t.name}${tStock > 0 ? ` (${tStock})` : ''}${unlocked ? '' : ` · T${t.unlockTier}`}
      </button>`;
    }).join('');

    const curType = FABRIC_TYPES[selectedMatType] || FABRIC_TYPES.cotton;
    const typeUnlocked = activeTier >= curType.unlockTier;
    const customQty = Math.max(1, Math.floor(Number(f.customMatQty) || 250));
    const cards = FABRIC_GRADE_ORDER.map((gId) => {
      const id = `${curType.id}_${gId}`;
      const m = MATERIALS[id];
      const stock = Math.max(0, Math.floor(Number(f.materials[id]) || 0));
      const isActive = f.activeMaterial === id;
      const profit = m.sellValue - m.buyCost;
      const canUse = typeUnlocked && !isActive;
      return `
        <div class="card stack-md" style="padding:14px;border-color:${isActive ? m.accent : 'var(--border-subtle)'};opacity:${typeUnlocked ? '1' : '0.68'};">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div>
              <strong>${m.typeName} · ${m.gradeName}</strong>
              <div class="text-muted tabular" style="font-size:12px;">Buy ${U.formatMoney(m.buyCost)} → Sell ${U.formatMoney(m.sellValue)} · Profit ${U.formatMoney(profit)} · ${m.processTimeSec}s · Resell raw 90% (${U.formatMoney(Math.round(m.buyCost * 0.9))}/u)</div>
            </div>
            <span class="tag ${stock > 0 ? 'tag-green' : 'tag-red'} tabular">Qty: ${stock}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${[10, 100, 1000].map((q) => `
              <button type="button" class="btn btn-sm btn-primary" data-buy-mat="${id}:${q}" ${typeUnlocked && state.cash >= m.buyCost * q ? '' : 'disabled'}>
                +${q} (${U.formatMoney(m.buyCost * q)})
              </button>
            `).join('')}
            <button type="button" class="btn btn-sm btn-primary" data-buy-mat="${id}:${customQty}" ${typeUnlocked && state.cash >= m.buyCost * customQty ? '' : 'disabled'}>
              +${customQty} (${U.formatMoney(m.buyCost * customQty)})
            </button>
            <button type="button" class="btn btn-sm btn-secondary" data-set-custom-qty="${id}" ${typeUnlocked ? '' : 'disabled'}>Set</button>
            <button type="button" class="btn btn-sm ${isActive ? 'btn-secondary' : 'btn-ghost'}" data-use-mat="${id}" style="margin-left:auto;" ${canUse ? '' : (isActive ? '' : 'disabled')}>
              ${isActive ? 'Active' : typeUnlocked ? 'Use' : `Need T${curType.unlockTier}`}
            </button>
          </div>
          ${stock > 0 ? `
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding-top:8px;border-top:1px solid var(--border-subtle);">
              <span class="text-muted" style="font-size:11px;margin-right:2px;">Sell at 90%:</span>
              ${stock >= 10 ? `<button type="button" class="btn btn-sm btn-danger" data-sell-mat="${id}:10">Sell 10 · ${U.formatMoney(Math.round(m.buyCost * 10 * 0.9))}</button>` : ''}
              ${stock >= 100 ? `<button type="button" class="btn btn-sm btn-danger" data-sell-mat="${id}:100">Sell 100 · ${U.formatMoney(Math.round(m.buyCost * 100 * 0.9))}</button>` : ''}
              <button type="button" class="btn btn-sm btn-danger" data-sell-mat="${id}:all">Sell All (${stock}) · ${U.formatMoney(Math.round(m.buyCost * stock * 0.9))}</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    return `
      <div class="stack-md">
        <div class="card" style="padding:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <strong style="font-size:13px;">Fabric Materials (5 Types × 4 Grades)</strong>
            <div class="text-muted tabular" style="font-size:12px;">Active: ${(MATERIALS[f.activeMaterial] || MATERIALS.cotton_weak).name}</div>
          </div>
          <span class="tag tag-blue tabular">Total Stock: ${totalStock}</span>
        </div>
        <div class="filter-bar">${typePills}</div>
        <div class="grid-2">${cards}</div>
      </div>
    `;
  }

  function bulkAutoAssign(app) {
    const f = ensureFactory(app.state);
    // Prioritize highest-level free tailors onto fastest/biggest empty machines first
    const freeTailors = f.tailors
      .filter((t) => !t.training && !t.assignedMachineId)
      .sort((a, b) => (b.level || b.speedLv || 1) - (a.level || a.speedLv || 1));
    const r = getRates(f);
    const emptySlots = f.machineSlots
      .filter((s) => !s.assignedTailorId && !s.broken && !s.needsRenew)
      .sort((a, b) => {
        const pDiff = (r.poweredSlotIds.has(b.id) ? 1 : 0) - (r.poweredSlotIds.has(a.id) ? 1 : 0);
        if (pDiff !== 0) return pDiff;
        return ((MACHINES[b.type] && MACHINES[b.type].speedPerMin) || 0) - ((MACHINES[a.type] && MACHINES[a.type].speedPerMin) || 0);
      });
    const pairs = Math.min(freeTailors.length, emptySlots.length);
    for (let i = 0; i < pairs; i++) {
      emptySlots[i].assignedTailorId = freeTailors[i].id;
      freeTailors[i].assignedMachineId = emptySlots[i].id;
    }
    if (pairs > 0) {
      U.playSound('success');
      app.onStateChanged();
    }
  }

  function bulkRemoveAll(app) {
    const f = ensureFactory(app.state);
    f.machineSlots.forEach((s) => { s.assignedTailorId = null; });
    f.tailors.forEach((t) => { t.assignedMachineId = null; });
    U.playSound('click');
    app.onStateChanged();
  }

  function bulkRepairAll(app) {
    const f = ensureFactory(app.state);
    let fixed = 0;
    f.machineSlots.forEach((s) => {
      if (!s.broken) return;
      const cost = Math.max(1, Math.round(s.repairCost || 0));
      if (app.state.cash >= cost) {
        app.state.cash = Math.round(app.state.cash - cost);
        f.totalExpenses = Math.round((f.totalExpenses || 0) + cost);
        s.broken = false;
        s.repairCost = 0;
        fixed++;
      }
    });
    if (fixed > 0) {
      U.playSound('success');
      app.onStateChanged();
    }
  }

  function bulkRenewAll(app) {
    const f = ensureFactory(app.state);
    let renewed = 0;
    f.machineSlots.forEach((s) => {
      if (!s.needsRenew) return;
      const base = (MACHINES[s.type] && MACHINES[s.type].baseCost) || 100;
      const cost = Math.round(base * 0.2);
      if (app.state.cash >= cost) {
        app.state.cash = Math.round(app.state.cash - cost);
        f.totalExpenses = Math.round((f.totalExpenses || 0) + cost);
        s.workingDays = 0;
        s.needsRenew = false;
        renewed++;
      }
    });
    if (renewed > 0) {
      U.playSound('success');
      app.onStateChanged();
    }
  }

  function bulkHireAndFill(app, level) {
    const f = ensureFactory(app.state);
    const cap = getTotalSpaceCapacity(f);
    const def = getTailorLevelDef(level || selectedHireLevel || 1);
    const emptySlots = f.machineSlots
      .filter((s) => !s.assignedTailorId && !s.broken && !s.needsRenew)
      .sort((a, b) => ((MACHINES[b.type] && MACHINES[b.type].speedPerMin) || 0) - ((MACHINES[a.type] && MACHINES[a.type].speedPerMin) || 0));
    let hired = 0;
    for (let i = 0; i < emptySlots.length; i++) {
      if (f.tailors.length >= cap.maxTailors) break;
      if (def.hireFee > 0 && app.state.cash < def.hireFee) break;
      if (def.hireFee > 0) {
        app.state.cash = Math.round(app.state.cash - def.hireFee);
        f.totalExpenses = Math.round((f.totalExpenses || 0) + def.hireFee);
      }
      const name = TAILOR_NAMES[f.tailors.length % TAILOR_NAMES.length] + (f.tailors.length >= TAILOR_NAMES.length ? ` ${f.tailors.length + 1}` : '');
      const t = {
        id: 't_' + Date.now().toString(36) + '_' + i + '_' + Math.random().toString(36).slice(2, 5),
        name,
        level: def.level,
        speedLv: def.level,
        qualityLv: def.level,
        assignedMachineId: emptySlots[i].id,
        training: null
      };
      f.tailors.push(t);
      emptySlots[i].assignedTailorId = t.id;
      hired++;
    }
    if (hired > 0) {
      U.playSound('success');
      app.onStateChanged();
    }
  }

  function renderFloor(state, f, r) {
    const idleTailors = f.tailors.filter((t) => !t.training && !t.assignedMachineId);
    const brokenSlots = f.machineSlots.filter((s) => s.broken);
    const renewSlots = f.machineSlots.filter((s) => s.needsRenew);
    const emptySlots = f.machineSlots.filter((s) => !s.assignedTailorId);
    const repairTotal = brokenSlots.reduce((sum, s) => sum + Math.max(1, Math.round(s.repairCost || 0)), 0);
    const renewTotal = renewSlots.reduce((sum, s) => sum + Math.round(((MACHINES[s.type] && MACHINES[s.type].baseCost) || 100) * 0.2), 0);
    const dailyPayroll = f.tailors.reduce((sum, t) => sum + getTailorSalary(t), 0);
    const lowCashWarn = dailyPayroll > 0 && state.cash < dailyPayroll;

    const filtered = f.machineSlots.filter((slot) => {
      if (floorTypeFilter !== 'all' && slot.type !== floorTypeFilter) return false;
      if (floorFilter === 'active') return Boolean(r.poweredSlotIds.has(slot.id) && slot.assignedTailorId && !slot.broken && !slot.needsRenew);
      if (floorFilter === 'empty') return !slot.assignedTailorId;
      if (floorFilter === 'broken') return Boolean(slot.broken);
      if (floorFilter === 'renew') return Boolean(slot.needsRenew);
      return true;
    });
    const visibleSlots = filtered.slice(0, floorShowLimit);

    const filterPills = [
      { id: 'all', label: `All (${f.machineSlots.length})` },
      { id: 'active', label: `Active (${r.workingSlots})` },
      { id: 'empty', label: `Empty (${emptySlots.length})` },
      { id: 'broken', label: `Broken (${brokenSlots.length})` },
      { id: 'renew', label: `Renew (${renewSlots.length})` }
    ].map((p) => `<button type="button" class="filter-pill ${floorFilter === p.id ? 'active' : ''}" data-floor-filter="${p.id}">${p.label}</button>`).join('');

    const typePills = [
      { id: 'all', label: 'All Types' },
      { id: 'stitcher', label: 'Manual' },
      { id: 'auto_sew', label: 'Auto' },
      { id: 'loom', label: 'Loom' }
    ].map((p) => `<button type="button" class="filter-pill ${floorTypeFilter === p.id ? 'active' : ''}" data-floor-type="${p.id}">${p.label}</button>`).join('');

    const tailorById = new Map();
    f.tailors.forEach((t) => tailorById.set(t.id, t));
    const idleSample = idleTailors.slice(0, 40);
    const idleSelectOptionsHtml = idleSample.map((t) => `<option value="${t.id}">${U.escapeHtml(t.name)} (Spd ${t.speedLv}, Qly ${t.qualityLv})</option>`).join('');
    const idleHtml = idleTailors.length === 0
      ? `<span class="text-muted" style="font-size:12px;">All available tailors are assigned.</span>`
      : idleSample.map((t) => `<span class="tag tag-amber">${U.escapeHtml(t.name)} (Idle)</span>`).join('')
        + (idleTailors.length > idleSample.length ? ` <span class="tag tag-muted">+${idleTailors.length - idleSample.length} more</span>` : '');

    const tableRows = visibleSlots.map((slot) => {
      const mDef = MACHINES[slot.type];
      const assigned = slot.assignedTailorId ? tailorById.get(slot.assignedTailorId) : null;
      const hasElec = r.elecSlotIds.has(slot.id);
      const hasWire = r.wireSlotIds.has(slot.id);
      const slotPowered = r.poweredSlotIds.has(slot.id);
      const isWorking = Boolean(assigned && !assigned.training && !slot.broken && !slot.needsRenew && slotPowered && r.matStock > 0);
      const mBase = (mDef && mDef.baseCost) || 100;
      const renewCost = Math.round(mBase * 0.2);
      const sellVal = Math.round(mBase * Math.max(40, 100 - Math.min(100, Math.floor(slot.workingDays || 0))) / 100);
      const noInfraLabel = (!hasElec && !hasWire) ? 'No Power/Wire' : !hasElec ? 'No Power' : 'No Wire';
      const statusTag = slot.broken
        ? `<span class="tag tag-red">Broken</span>`
        : slot.needsRenew
          ? `<span class="tag tag-red">Renew (100d)</span>`
          : (!hasElec || !hasWire)
            ? `<span class="tag tag-amber">${noInfraLabel}</span>`
            : assigned
              ? (assigned.training ? `<span class="tag tag-amber">Training</span>` : isWorking ? `<span class="tag tag-green">Active</span>` : `<span class="tag tag-amber">Off</span>`)
              : `<span class="tag tag-red">Empty</span>`;

      const maintenanceHtml = slot.broken
        ? `<button type="button" class="btn btn-sm btn-danger" data-repair-slot="${slot.id}" ${state.cash >= slot.repairCost ? '' : 'disabled'}>Repair · ${U.formatMoney(slot.repairCost)}</button>`
        : slot.needsRenew
          ? `<button type="button" class="btn btn-sm btn-danger" data-renew-slot="${slot.id}" ${state.cash >= renewCost ? '' : 'disabled'}>Renew 20% · ${U.formatMoney(renewCost)}</button>`
          : '';

      const actionHtml = maintenanceHtml || (assigned
        ? `<button type="button" class="btn btn-sm btn-secondary" data-unassign-slot="${slot.id}">Remove Tailor</button>`
        : idleTailors.length > 0
          ? `<div style="display:flex;gap:6px;align-items:center;flex-wrap:nowrap;">
              <select class="select" data-assign-select="${slot.id}" style="min-width:135px;padding:4px 6px;font-size:11px;">
                ${idleSelectOptionsHtml}
              </select>
              <button type="button" class="btn btn-sm btn-primary" data-assign-slot="${slot.id}" style="padding:4px 8px;font-size:11px;">Assign</button>
            </div>`
          : `<span class="text-muted" style="font-size:11px;">No idle tailor</span>`);

      return `<tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
        <td style="padding:8px 6px;min-width:140px;">
          <div style="font-weight:700;">${mDef ? mDef.name : slot.type}</div>
          <div class="text-muted tabular" style="font-size:11px;">${(mDef ? mDef.speedPerMin * (10 / 24) : 0).toFixed(1)} cloth/hr</div>
        </td>
        <td style="padding:8px 6px;min-width:130px;">
          ${assigned
            ? `<div style="font-weight:600;">${U.escapeHtml(assigned.name)}</div><div class="text-muted" style="font-size:11px;">Speed Lv ${assigned.speedLv} · Quality Lv ${assigned.qualityLv}</div>`
            : `<span class="text-muted" style="font-size:11px;">Empty slot</span>`}
        </td>
        <td style="padding:8px 6px;white-space:nowrap;" class="tabular">${slot.workingDays || 0}/100d</td>
        <td style="padding:8px 6px;white-space:nowrap;">${statusTag}</td>
        <td style="padding:8px 6px;min-width:220px;">
          <div style="display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:wrap;">
            ${actionHtml}
            ${(global.DTLoans && global.DTLoans.isMachinePledged && global.DTLoans.isMachinePledged(state, 'cloth', slot.id))
              ? `<span class="tag tag-amber" style="font-size:11px;">${U.icon('lock')} Pledged</span>`
              : `<button type="button" class="btn btn-sm btn-danger" data-sell-slot="${slot.id}" style="padding:4px 8px;font-size:11px;">Sell · ${U.formatMoney(sellVal)}</button>`}
          </div>
        </td>
      </tr>`;
    }).join('');

    const tableHtml = visibleSlots.length === 0
      ? `<div class="card empty-state">${f.machineSlots.length === 0 ? 'Buy a machine first to see floor slots.' : 'No machines match this filter.'}</div>`
      : `<div class="card" style="padding:10px;overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;">
            <thead>
              <tr style="border-bottom:1px solid var(--border-subtle);text-align:left;color:var(--text-secondary);">
                <th style="padding:8px 6px;">Machine</th>
                <th style="padding:8px 6px;">Tailor</th>
                <th style="padding:8px 6px;">Wear</th>
                <th style="padding:8px 6px;">Status</th>
                <th style="padding:8px 6px;text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;

    return `
      <div class="stack-md">
        <div class="card" style="padding:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;border-color:${lowCashWarn ? 'rgba(245,158,11,0.55)' : 'var(--border-subtle)'};">
          <div>
            <strong style="font-size:13px;">Payroll Summary</strong>
            <div class="text-muted tabular" style="font-size:12px;">${f.tailors.length} tailors · ${U.formatMoney(dailyPayroll)}/day</div>
          </div>
          ${lowCashWarn ? `<span class="tag tag-amber">Low cash for payroll!</span>` : `<span class="tag tag-green">Payroll covered</span>`}
        </div>

        <div class="card stack-md" style="padding:12px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-sm btn-primary" id="fac-bulk-assign" ${idleTailors.length > 0 && emptySlots.length > 0 ? '' : 'disabled'}>Auto-Assign Free</button>
            <select class="select" id="fac-fill-level" style="padding:5px 8px;font-size:12px;max-width:130px;">
              ${TAILOR_LEVELS.map((d) => `<option value="${d.level}" ${d.level === selectedHireLevel ? 'selected' : ''}>Lv ${d.level} (${U.formatMoney(d.hireFee)})</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm btn-primary" id="fac-bulk-hirefill" ${emptySlots.length > 0 ? '' : 'disabled'}>Hire &amp; Fill Empty</button>
            <button type="button" class="btn btn-sm btn-secondary" id="fac-bulk-remove" ${r.workingSlots > 0 ? '' : 'disabled'}>Remove All</button>
            ${brokenSlots.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" id="fac-bulk-repair">Repair All (${U.formatMoney(repairTotal)})</button>` : ''}
            ${renewSlots.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" id="fac-bulk-renew">Renew All (${U.formatMoney(renewTotal)})</button>` : ''}
            ${f.machineSlots.length > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="fac-machine-loan-btn">${U.icon('lock')} Machine Loan</button>` : ''}
          </div>
          <div class="filter-bar">${filterPills}</div>
          <div class="filter-bar">${typePills}</div>
        </div>
        ${tableHtml}
        ${filtered.length > visibleSlots.length ? `<button type="button" class="btn btn-secondary btn-block" id="fac-floor-more">Show More (${filtered.length - visibleSlots.length} remaining)</button>` : ''}
        <div class="card" style="padding:12px;">
          <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:8px;">Free Tailors (${idleTailors.length})</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${idleHtml}</div>
        </div>
      </div>
    `;
  }

  function render(app) {
    const container = document.getElementById('view-business');
    if (!container) return;
    const f = ensureFactory(app.state);
    const r = getRates(f);

    const topRowHtml = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm ${activeTab === 'overview' ? 'btn-primary' : 'btn-secondary'}" data-ftab="overview" style="flex:1;border-color:${activeTab === 'overview' ? 'rgba(110,231,183,0.6)' : 'rgba(56,189,248,0.45)'};">
          ${U.icon('layers')} Overview
        </button>
        <button type="button" class="btn btn-sm ${activeTab === 'floor' ? 'btn-primary' : 'btn-secondary'}" data-ftab="floor" style="flex:1;border-color:${activeTab === 'floor' ? 'rgba(110,231,183,0.6)' : 'rgba(56,189,248,0.45)'};">
          ${U.icon('settings')} Management
        </button>
      </div>
    `;
    const tabs = [
      { id: 'space', label: 'Space' },
      { id: 'power', label: 'Power' },
      { id: 'machines', label: 'Machines' },
      { id: 'tailors', label: 'Tailors' },
      { id: 'materials', label: 'Materials' }
    ].map((t) => `<button type="button" class="tab-btn ${activeTab === t.id ? 'active' : ''}" data-ftab="${t.id}">${t.label}</button>`).join('');

    let body = '';
    if (activeTab === 'overview') body = renderOverview(f, r);
    else if (activeTab === 'floor') body = renderFloor(app.state, f, r);
    else if (activeTab === 'space') body = renderSpace(app.state, f);
    else if (activeTab === 'power') body = renderPower(app.state, f, r);
    else if (activeTab === 'machines') body = renderMachines(app.state, f, r);
    else if (activeTab === 'tailors') body = renderTailors(app.state, f, r);
    else if (activeTab === 'materials') body = renderMaterials(app.state, f);

    const curDay = app.state.account ? C.getGameClock(app.state.account.createdAt).day : 1;
    const resaleVal = getResaleValue(f, curDay);
    const hasAssets = f.spaceTier > 0 || r.totalMachines > 0 || resaleVal > 0;
    const closeCardHtml = hasAssets ? `
      <div class="card" style="padding:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-color:rgba(244,63,94,0.45);margin-top:8px;">
        <div>
          <strong style="font-size:14px;color:#fda4af;">Close Cloth Factory</strong>
          <div class="text-muted" style="font-size:12px;">Land: 80% + (months)% · Machines: -(working days)% (min 40%) · Materials: 90% · Stock: 100%</div>
        </div>
        <button type="button" class="btn btn-sm btn-danger" id="fac-close-btn">
          Close &amp; Sell All (${U.formatMoney(resaleVal)})
        </button>
      </div>
    ` : '';

    container.innerHTML = `
      <div class="stack-md">
        <div class="biz-sticky-nav">
          ${topRowHtml}
          <div class="tabs">${tabs}</div>
        </div>
        ${body}
        ${closeCardHtml}
      </div>
    `;

    container.querySelectorAll('[data-ftab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.getAttribute('data-ftab');
        try { localStorage.setItem(TAB_STORAGE_KEY, activeTab); } catch (_) {}
        render(app);
      });
    });
    const payElecBtn = document.getElementById('fac-pay-elec-btn');
    if (payElecBtn) payElecBtn.addEventListener('click', () => payElectricityBill(app));
    const autoSell = document.getElementById('fac-autosell');
    if (autoSell) autoSell.addEventListener('change', (e) => { f.autoSell = e.target.checked; S.saveState(app.state); });
    const autoPayElec = document.getElementById('fac-autopay-elec');
    if (autoPayElec) autoPayElec.addEventListener('change', (e) => { f.autoPayElec = e.target.checked; S.saveState(app.state); });
    const sellBtn = document.getElementById('fac-sell-btn');
    if (sellBtn) sellBtn.addEventListener('click', () => sellClothStock(app));
    const closeBtn = document.getElementById('fac-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => {
      liquidateFactory(app, false);
    });
    container.querySelectorAll('[data-assign-slot]').forEach((b) => {
      b.addEventListener('click', () => {
        const slotId = b.getAttribute('data-assign-slot');
        const sel = container.querySelector(`[data-assign-select="${slotId}"]`);
        if (sel && sel.value) assignTailorToMachine(app, slotId, sel.value);
      });
    });
    container.querySelectorAll('[data-unassign-slot]').forEach((b) => {
      b.addEventListener('click', () => removeTailorFromMachine(app, b.getAttribute('data-unassign-slot')));
    });
    container.querySelectorAll('[data-repair-slot]').forEach((b) => {
      b.addEventListener('click', () => repairMachineSlot(app, b.getAttribute('data-repair-slot')));
    });
    container.querySelectorAll('[data-renew-slot]').forEach((b) => {
      b.addEventListener('click', () => renewMachineSlot(app, b.getAttribute('data-renew-slot')));
    });
    container.querySelectorAll('[data-floor-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        floorFilter = b.getAttribute('data-floor-filter');
        floorShowLimit = 25;
        render(app);
      });
    });
    container.querySelectorAll('[data-floor-type]').forEach((b) => {
      b.addEventListener('click', () => {
        floorTypeFilter = b.getAttribute('data-floor-type');
        floorShowLimit = 25;
        render(app);
      });
    });
    const bulkHireFill = document.getElementById('fac-bulk-hirefill');
    if (bulkHireFill) bulkHireFill.addEventListener('click', () => bulkHireAndFill(app, selectedHireLevel));
    const bulkAssign = document.getElementById('fac-bulk-assign');
    if (bulkAssign) bulkAssign.addEventListener('click', () => bulkAutoAssign(app));
    const bulkRemove = document.getElementById('fac-bulk-remove');
    if (bulkRemove) bulkRemove.addEventListener('click', () => bulkRemoveAll(app));
    const bulkRepair = document.getElementById('fac-bulk-repair');
    if (bulkRepair) bulkRepair.addEventListener('click', () => bulkRepairAll(app));
    const bulkRenew = document.getElementById('fac-bulk-renew');
    if (bulkRenew) bulkRenew.addEventListener('click', () => bulkRenewAll(app));
    const facLoanBtn = document.getElementById('fac-machine-loan-btn');
    if (facLoanBtn) facLoanBtn.addEventListener('click', () => {
      if (typeof app.showLoanModal === 'function') app.showLoanModal('machines');
    });
    const floorMore = document.getElementById('fac-floor-more');
    if (floorMore) floorMore.addEventListener('click', () => { floorShowLimit += 25; render(app); });
    const tailorsMore = document.getElementById('fac-tailors-more');
    if (tailorsMore) tailorsMore.addEventListener('click', () => { tailorsShowLimit += 40; render(app); });
    container.querySelectorAll('[data-buy-infra]').forEach((b) => b.addEventListener('click', () => buyInfra(app, b.getAttribute('data-buy-infra'))));
    container.querySelectorAll('[data-space]').forEach((b) => {
      b.addEventListener('click', () => {
        const [tier, mode] = b.getAttribute('data-space').split(':');
        acquireSpace(app, Number(tier), mode);
      });
    });
    container.querySelectorAll('[data-buy-machine]').forEach((b) => b.addEventListener('click', () => {
      const [id, q] = b.getAttribute('data-buy-machine').split(':');
      buyMachine(app, id, Number(q) || 1);
    }));
    container.querySelectorAll('[data-mach-custom]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.getAttribute('data-mach-custom');
        const m = MACHINES[id];
        if (!m) return;
        const cap = getTotalSpaceCapacity(f);
        const freeUnits = Math.max(0, cap.maxUnits - getUsedSpaceUnits(f));
        const unitCost = getMachineCost(id);
        const maxQty = Math.min(Math.floor(freeUnits / m.size), Math.floor(app.state.cash / unitCost));
        openLiveQtyModal(`Buy ${m.name}`, unitCost, maxQty, f.customMachQty || 10, (qty) => {
          f.customMachQty = qty;
          S.saveState(app.state);
          buyMachine(app, id, qty);
        });
      });
    });
    const unhireFreeBtn = document.getElementById('fac-unhire-free-btn');
    if (unhireFreeBtn) unhireFreeBtn.addEventListener('click', () => bulkUnhireFree(app));
    const fillLvSel = document.getElementById('fac-fill-level');
    if (fillLvSel) fillLvSel.addEventListener('change', (e) => { selectedHireLevel = Number(e.target.value) || 1; });
    const hireLvSel = document.getElementById('fac-hire-level');
    if (hireLvSel) hireLvSel.addEventListener('change', (e) => {
      selectedHireLevel = Number(e.target.value) || 1;
      render(app);
    });
    const hireBtn = document.getElementById('fac-hire-btn');
    if (hireBtn) hireBtn.addEventListener('click', () => hireTailor(app, selectedHireLevel));
    container.querySelectorAll('[data-fire-tailor]').forEach((b) => {
      b.addEventListener('click', () => {
        fireTailor(app, b.getAttribute('data-fire-tailor'));
      });
    });
    container.querySelectorAll('[data-train]').forEach((b) => {
      b.addEventListener('click', () => {
        const [tid, skill] = b.getAttribute('data-train').split(':');
        trainTailor(app, tid, skill);
      });
    });
    container.querySelectorAll('[data-buy-mat]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, q] = b.getAttribute('data-buy-mat').split(':');
        buyMaterial(app, mid, Number(q));
      });
    });
    container.querySelectorAll('[data-sell-mat]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, q] = b.getAttribute('data-sell-mat').split(':');
        sellMaterial(app, mid, q === 'all' ? 'all' : Number(q));
      });
    });
    container.querySelectorAll('[data-sell-slot]').forEach((b) => {
      b.addEventListener('click', () => sellMachineSlot(app, b.getAttribute('data-sell-slot')));
    });
    container.querySelectorAll('[data-sell-space]').forEach((b) => {
      b.addEventListener('click', () => sellSpaceCopy(app, Number(b.getAttribute('data-sell-space'))));
    });
    container.querySelectorAll('[data-end-rent-space]').forEach((b) => {
      b.addEventListener('click', () => endRentSpaceCopy(app, Number(b.getAttribute('data-end-rent-space'))));
    });
    container.querySelectorAll('[data-set-custom-qty]').forEach((b) => {
      b.addEventListener('click', () => {
        const mid = b.getAttribute('data-set-custom-qty');
        const m = MATERIALS[mid];
        if (!m) return;
        const maxAfford = Math.floor(app.state.cash / m.buyCost);
        openLiveQtyModal(`Custom ${m.name}`, m.buyCost, maxAfford, f.customMatQty || 250, (qty) => {
          f.customMatQty = qty;
          S.saveState(app.state);
          buyMaterial(app, mid, qty);
        });
      });
    });
    container.querySelectorAll('[data-mat-type]').forEach((b) => {
      b.addEventListener('click', () => {
        selectedMatType = b.getAttribute('data-mat-type');
        render(app);
      });
    });
    container.querySelectorAll('[data-use-mat]').forEach((b) => {
      b.addEventListener('click', () => {
        f.activeMaterial = b.getAttribute('data-use-mat');
        S.saveState(app.state);
        render(app);
      });
    });
  }

  global.DTFactory = {
    SPACE_TIERS,
    MACHINES,
    MATERIALS,
    createDefaultFactoryState,
    ensureFactory,
    getMachineCost,
    getTailorHireCost,
    getDailyElectricityCost,
    getTotalSpaceCapacity,
    getUsedSpaceUnits,
    getResaleValue,
    getLoanableMachineList,
    forceSellMachineForLoan,
    liquidateFactory,
    getRates,
    assignTailorToMachine,
    removeTailorFromMachine,
    repairMachineSlot,
    renewMachineSlot,
    payElectricityBill,
    tick,
    render
  };
})(window);

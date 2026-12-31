/* ==========================================================================
   DASATREND — Shoe Making Company Module
   Space (25 tiers, 1.25x growth), Infrastructure, 4 Modular Machines (1.15^n),
   4 Raw Material Grades, Employees (4 Skills Lv 1-10, 2x training time),
   and 4-Stage Production Loop (Cutting -> Stitching -> Soling -> Finishing).
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  const SPACE_NAMES = [
    'Shoe Stall', 'Backroom Bench', 'Corner Cobbler', 'Home Workshop', 'Small Garage',
    'Street Unit', 'Mini Floor', 'Annex Shed', 'Local Studio', 'Lane Plant',
    'Town Workshop', 'Block Factory', 'Leather Wing', 'Craft Bay', 'Industrial Unit',
    'East Compound', 'Metro Plant', 'Twin Hangar', 'Zone Factory', 'Regional Hub',
    'Central Complex', 'National Mill', 'Apex Facility', 'Mega Footwear Plant', 'Global Shoe Empire'
  ];

  const BILLING_PERIOD_DAYS = 180; // 6 months for space rent (1 day = 10 real min)
  const MAX_DAILY_INCOME = 250000;
  const BASE_PAIR_SELL_PRICE = 900; // Halved ($1,800 -> $900) to balance profit
  const BASE_STAGE_SECS = {
    cutting: 6,     // 6 sec
    stitching: 9,   // 9 sec
    soling: 6,      // 6 sec
    finishing: 3    // 3 sec
  };
  const PAIRS_PER_CYCLE = 4; // 4x production quantity per completed cycle
  const TOTAL_BASE_SEC = 24; // 24 real sec base cycle -> 4 pairs / 24s = 1 pair every 6s (Lv 1, 1 line)

  const SPACE_TIERS = SPACE_NAMES.map((name, i) => {
    const tier = i + 1;
    const maxMachines = Math.min(100, 4 + i * 3);
    const maxEmployees = Math.min(60, 4 + i * 2);
    // Exponential cost growth (~4.5%/tier) so late tiers scale slower than capacity
    const costPerUnit = Math.round(1250 * Math.pow(1.045, i));
    const buyCost = Math.round(maxMachines * costPerUnit);
    const rentPerPeriod = Math.round(buyCost * 0.25); // per 6 months (180 days)
    return { tier, name, buyCost, rentPerPeriod, maxMachines, maxEmployees };
  });

  const INFRA_ITEMS = {
    electricity: { id: 'electricity', name: 'Electricity Line', baseCost: 1000, perMachineCost: 200, countKey: 'elecMachines', icon: 'zap' },
    wiring: { id: 'wiring', name: 'Basic Wiring', baseCost: 500, perMachineCost: 120, countKey: 'wiredMachines', icon: 'cpu' }
  };

  // 4 Modular Machines (5x scaled; repair & renew auto-scale with baseCost)
  const MACHINES = {
    cutting: { id: 'cutting', name: 'Cutting Machine', desc: 'Prepares raw materials (6s)', baseCost: 12000, growth: 1.15, size: 1, icon: 'scissors' },
    stitching: { id: 'stitching', name: 'Stitching Machine', desc: 'Creates shoe upper body (9s)', baseCost: 18000, growth: 1.15, size: 2, icon: 'edit' },
    soling: { id: 'soling', name: 'Soling Machine', desc: 'Attaches soles (6s)', baseCost: 12000, growth: 1.15, size: 3, icon: 'layers' },
    finishing: { id: 'finishing', name: 'Finishing Machine', desc: 'Polishing & packaging (3s)', baseCost: 6000, growth: 1.15, size: 1, icon: 'sparkles' }
  };
  const MACHINE_ORDER = ['cutting', 'stitching', 'soling', 'finishing'];
  const ELEC_BILL_DAYS = 30; // Monthly electricity bill (30 game days)

  // 4 Raw Material Grades
  const MATERIALS = {
    basic: { id: 'basic', name: 'Basic', buyCost: 100, sellMult: 1.35, qualityLabel: '1.35× sell', accent: '#94a3b8' },
    standard: { id: 'standard', name: 'Standard', buyCost: 250, sellMult: 2.5, qualityLabel: '2.5× sell', accent: '#38bdf8' },
    premium: { id: 'premium', name: 'Premium', buyCost: 600, sellMult: 5, qualityLabel: '5× sell', accent: '#a78bfa' },
    luxury: { id: 'luxury', name: 'Luxury', buyCost: 1500, sellMult: 12, qualityLabel: '12× sell', accent: '#fbbf24' }
  };
  const MATERIAL_ORDER = ['basic', 'standard', 'premium', 'luxury'];

  // 4 Specialist Staff Types — 10 Pre-Trained Levels Each (No Training System)
  const STAFF_TYPES = {
    cutting: { id: 'cutting', name: 'Cutter', desc: 'Reduces waste', skillKey: 'cutting', baseSalary: 90 },
    stitching: { id: 'stitching', name: 'Stitcher', desc: 'Increases speed', skillKey: 'stitching', baseSalary: 110 },
    soling: { id: 'soling', name: 'Soler', desc: 'Improves quality', skillKey: 'soling', baseSalary: 95 },
    finishing: { id: 'finishing', name: 'Finisher', desc: 'Boosts sell price', skillKey: 'design', baseSalary: 125 }
  };
  const STAFF_TYPE_ORDER = ['cutting', 'stitching', 'soling', 'finishing'];
  const MAX_STAFF_LEVEL = 10;
  const HIRE_FEES = [0, 600, 1400, 2600, 4200, 6500, 9500, 13500, 18500, 25000];
  const SALARY_MULTS = [1, 1.15, 1.30, 1.45, 1.60, 1.75, 1.90, 2.05, 2.20, 2.35];
  const UNLOCK_TIERS = [1, 1, 2, 3, 5, 7, 9, 12, 15, 18];

  function getStaffLevelDef(typeId, level) {
    const tDef = STAFF_TYPES[typeId] || STAFF_TYPES.cutting;
    const lv = Math.max(1, Math.min(MAX_STAFF_LEVEL, Math.floor(Number(level) || 1)));
    return {
      type: tDef.id,
      typeName: tDef.name,
      desc: tDef.desc,
      skillKey: tDef.skillKey,
      level: lv,
      hireFee: HIRE_FEES[lv - 1],
      salary: Math.round(tDef.baseSalary * SALARY_MULTS[lv - 1]),
      unlockTier: UNLOCK_TIERS[lv - 1],
      bonusPct: (lv - 1) * 15
    };
  }

  function inferEmployeeMeta(e) {
    if (e && STAFF_TYPES[e.type] && Number.isFinite(Number(e.level))) {
      return { type: e.type, level: Math.max(1, Math.min(MAX_STAFF_LEVEL, Math.floor(Number(e.level)))) };
    }
    const sk = (e && e.skills) || {};
    let bestType = 'cutting';
    let bestLv = Math.max(1, Number(sk.cutting) || 1);
    if ((Number(sk.stitching) || 1) > bestLv) { bestType = 'stitching'; bestLv = Number(sk.stitching); }
    if ((Number(sk.soling) || 1) > bestLv) { bestType = 'soling'; bestLv = Number(sk.soling); }
    if ((Number(sk.design) || 1) > bestLv) { bestType = 'finishing'; bestLv = Number(sk.design); }
    return { type: bestType, level: Math.max(1, Math.min(MAX_STAFF_LEVEL, Math.floor(bestLv))) };
  }

  function getEmployeeSalary(e) {
    const meta = inferEmployeeMeta(e);
    return getStaffLevelDef(meta.type, meta.level).salary;
  }

  // Legacy alias so external references stay safe
  const SKILLS = STAFF_TYPES;

  const EMPLOYEE_NAMES = [
    'Arjun', 'Kavita', 'Nikhil', 'Pooja', 'Rahul', 'Sneha', 'Manish', 'Divya',
    'Ramesh', 'Komal', 'Sagar', 'Nisha', 'Deepak', 'Asha', 'Vivek', 'Rekha'
  ];
  const EMPLOYEE_DAILY_SALARY = 200;
  const ELEC_BASE_COST = 500;
  const ELEC_PER_MACHINE = 100;
  const ELEC_PER_EMPLOYEE = 20;
  const MAX_UNPAID_ELEC_DAYS = 3;

  const TAB_STORAGE_KEY = 'dt_shoe_tab';
  const VALID_TABS = ['overview', 'floor', 'space', 'power', 'machines', 'materials', 'employees'];
  let activeTab = (() => {
    try {
      const saved = localStorage.getItem(TAB_STORAGE_KEY);
      return VALID_TABS.includes(saved) ? saved : 'overview';
    } catch (_) {
      return 'overview';
    }
  })();
  let floorFilter = 'all'; // 'all' | 'active' | 'empty' | 'broken' | 'renew'
  let floorTypeFilter = 'all'; // 'all' | 'cutting' | 'stitching' | 'soling' | 'finishing'
  let floorShowLimit = 25;
  let employeesShowLimit = 40;
  let selectedStaffType = 'cutting';
  let selectedStaffLevel = 1;

  function createDefaultShoeState() {
    return {
      spaceTier: 0, // highest tier acquired (legacy compat)
      spaceMode: null, // 'rent' | 'buy' | null
      spaces: {}, // { [tier]: { rent: count, buy: count } }
      spaceLots: [], // [{ tier, buyCost, boughtDay }] for +1%/day appreciation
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
      machines: { cutting: 0, stitching: 0, soling: 0, finishing: 0 },
      machineSlots: [], // [{ id, num, type, assignedEmployeeId }]
      employees: [], // [{ id, name, skills: { cutting, stitching, soling, design }, assignedMachineId, training }]
      materials: { basic: 0, standard: 0, premium: 0, luxury: 0 },
      activeMaterial: 'basic',
      shoeStock: 0,
      shoeValue: 0,
      autoSell: true,
      progressSec: 0, // seconds into current pair production
      totalProduced: 0,
      totalSold: 0,
      totalRevenue: 0,
      totalExpenses: 0,
      dailyRevenue: 0,
      dailyExpenses: 0,
      lastDailyDay: 1,
      lastRentDay: 1
    };
  }

  function syncMachineSlots(f) {
    if (!Array.isArray(f.machineSlots)) f.machineSlots = [];
    MACHINE_ORDER.forEach((type) => {
      const target = Math.max(0, Math.floor(Number(f.machines[type]) || 0));
      const existing = f.machineSlots.filter((s) => s.type === type);
      if (existing.length < target) {
        const toAdd = target - existing.length;
        for (let i = 0; i < toAdd; i++) {
          const nextNum = f.machineSlots.length + 1;
          f.machineSlots.push({
            id: `sm_${type}_${Date.now().toString(36)}_${nextNum}_${Math.random().toString(36).slice(2, 5)}`,
            num: nextNum,
            type,
            assignedEmployeeId: null
          });
        }
      } else if (existing.length > target) {
        const extraIds = new Set(existing.slice(target).map((s) => s.id));
        existing.slice(target).forEach((s) => {
          if (s.assignedEmployeeId) {
            const emp = f.employees.find((e) => e.id === s.assignedEmployeeId);
            if (emp) emp.assignedMachineId = null;
          }
        });
        f.machineSlots = f.machineSlots.filter((s) => !extraIds.has(s.id));
      }
    });
    // O(N) pointer validation using Maps
    const slotById = new Map();
    const empById = new Map();
    f.employees.forEach((e) => empById.set(e.id, e));
    f.machineSlots.forEach((s, idx) => {
      s.num = idx + 1;
      slotById.set(s.id, s);
      if (!Number.isFinite(Number(s.workingDays))) s.workingDays = 0;
      if (s.needsRenew === undefined) s.needsRenew = false;
      if (s.broken === undefined) s.broken = false;
      if (!Number.isFinite(Number(s.repairCost))) s.repairCost = 0;
      if (!Number.isFinite(Number(s.lastWearDay))) s.lastWearDay = 1;
      if (s.assignedEmployeeId && !empById.has(s.assignedEmployeeId)) {
        s.assignedEmployeeId = null;
      }
    });
    f.employees.forEach((e) => {
      if (e.training) e.training = null;
      const meta = inferEmployeeMeta(e);
      e.type = meta.type;
      e.level = meta.level;
      if (e.assignedMachineId === undefined) e.assignedMachineId = null;
      if (e.assignedMachineId) {
        const slot = slotById.get(e.assignedMachineId);
        if (!slot || slot.assignedEmployeeId !== e.id) {
          e.assignedMachineId = null;
        }
      }
    });
  }

  function ensureShoe(state) {
    if (!state.shoeFactory || typeof state.shoeFactory !== 'object') {
      state.shoeFactory = createDefaultShoeState();
    }
    const f = state.shoeFactory;
    if (!f.machines) f.machines = { cutting: 0, stitching: 0, soling: 0, finishing: 0 };
    MACHINE_ORDER.forEach((id) => {
      if (!Number.isFinite(Number(f.machines[id]))) f.machines[id] = 0;
    });
    if (!Array.isArray(f.employees)) f.employees = [];
    if (!f.materials) f.materials = { basic: 0, standard: 0, premium: 0, luxury: 0 };
    MATERIAL_ORDER.forEach((id) => {
      if (!Number.isFinite(Number(f.materials[id]))) f.materials[id] = 0;
    });
    if (!MATERIALS[f.activeMaterial]) f.activeMaterial = 'basic';
    if (f.powerOn === undefined) f.powerOn = true;
    if (f.autoPayElec === undefined) f.autoPayElec = true;
    if (f.sealed === undefined) f.sealed = false;
    if (!Number.isFinite(Number(f.lastElecDay))) f.lastElecDay = 1;
    if (!Number.isFinite(Number(f.unpaidElecDays))) f.unpaidElecDays = 0;
    if (!Number.isFinite(Number(f.owedElec))) f.owedElec = 0;
    if (!Number.isFinite(Number(f.lastDailyDay))) f.lastDailyDay = 1;
    if (!Number.isFinite(Number(f.lastRentDay))) f.lastRentDay = 1;
    if (!f.spaces || typeof f.spaces !== 'object') f.spaces = {};
    if (f.spaceTier > 0 && Object.keys(f.spaces).length === 0) {
      f.spaces[f.spaceTier] = {
        rent: f.spaceMode === 'rent' ? 1 : 0,
        buy: f.spaceMode === 'buy' ? 1 : 0
      };
    }
    if (!Array.isArray(f.spaceLots)) f.spaceLots = [];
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
    if (!f || !f.spaces) return { maxUnits: 0, maxEmployees: 0, totalCount: 0, rentTotal: 0 };
    let maxUnits = 0;
    let maxEmployees = 0;
    let totalCount = 0;
    let rentTotal = 0;
    SPACE_TIERS.forEach((t) => {
      const entry = f.spaces[t.tier];
      if (!entry) return;
      const bought = Math.max(0, Math.floor(Number(entry.buy) || 0));
      const rented = Math.max(0, Math.floor(Number(entry.rent) || 0));
      const count = bought + rented;
      if (count > 0) {
        maxUnits += count * t.maxMachines;
        maxEmployees += count * t.maxEmployees;
        totalCount += count;
        rentTotal += rented * t.rentPerPeriod;
      }
    });
    return { maxUnits, maxEmployees, totalCount, rentTotal };
  }

  function getUsedSpaceUnits(f) {
    return MACHINE_ORDER.reduce((sum, id) => sum + (f.machines[id] || 0) * ((MACHINES[id] && MACHINES[id].size) || 1), 0);
  }

  function getResaleValue(f, currentDay) {
    if (!f) return 0;
    const day = Number.isFinite(Number(currentDay)) ? Number(currentDay) : (f.lastElecDay || 1);
    let total = 0;
    // Land appreciates +1% per game day owned (e.g. 5 days = 105%)
    if (Array.isArray(f.spaceLots) && f.spaceLots.length > 0) {
      f.spaceLots.forEach((lot) => {
        const daysOwned = Math.max(0, day - (lot.boughtDay || day));
        total += Math.round((lot.buyCost || 0) * (100 + daysOwned) / 100);
      });
    } else if (f.spaces && typeof f.spaces === 'object') {
      SPACE_TIERS.forEach((t) => {
        const entry = f.spaces[t.tier];
        const bought = entry ? Math.max(0, Math.floor(Number(entry.buy) || 0)) : 0;
        if (bought > 0) total += Math.round(t.buyCost * bought);
      });
    }
    // Machines depreciate -1% per working game day (min 10% floor)
    if (Array.isArray(f.machineSlots) && f.machineSlots.length > 0) {
      f.machineSlots.forEach((slot) => {
        const base = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 0;
        const pct = Math.max(10, 100 - Math.min(100, Math.floor(slot.workingDays || 0)));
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
    total += Math.round(f.shoeValue || 0);
    return Math.max(0, Math.round(total));
  }

  function liquidateShoe(app, silent) {
    const f = ensureShoe(app.state);
    if (
      global.DTLoans &&
      global.DTLoans.isMachinePledged &&
      (f.machineSlots || []).some((s) => global.DTLoans.isMachinePledged(app.state, 'shoe', s.id))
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
      app.state.cash = C.roundMoney(app.state.cash + net);
      app.state.lifetimeEarnings = C.roundMoney(app.state.lifetimeEarnings + net);
      S.addLedgerEntry(app.state, 'task', 'Shoe Company Closed', `Sold all assets (net after $${owed} bill)`, net);
    }
    app.state.shoeFactory = createDefaultShoeState();
    if (!silent) {
      U.playSound('success');
      U.showToast('Shoe Company Closed', `Sold all assets · +${U.formatMoney(net)}`, 'info');
      app.onStateChanged();
    }
    return net;
  }

  function getDailyElectricityCost(f) {
    if (!f || !f.electricity || f.spaceTier < 1) return 0;
    const limit = Math.min(
      Math.max(0, Math.floor(Number(f.elecMachines) || 0)),
      Math.max(0, Math.floor(Number(f.wiredMachines) || 0))
    );
    const poweredCount = Math.min(getTotalMachines(f), limit);
    if (poweredCount <= 0) return 0;
    return ELEC_BASE_COST + poweredCount * ELEC_PER_MACHINE + f.employees.length * ELEC_PER_EMPLOYEE;
  }

  function getSpaceDef(f) {
    if (!f || f.spaceTier < 1) return null;
    return SPACE_TIERS[Math.min(SPACE_TIERS.length - 1, f.spaceTier - 1)];
  }

  function getTotalMachines(f) {
    return MACHINE_ORDER.reduce((sum, id) => sum + (f.machines[id] || 0), 0);
  }

  function hasAllMachineTypes(f) {
    return MACHINE_ORDER.every((id) => (f.machines[id] || 0) >= 1);
  }

  function getMachineCost(id) {
    // Fixed price per machine — does NOT increase when buying more
    const def = MACHINES[id];
    return def ? def.baseCost : 0;
  }

  function getEmployeeHireCost() {
    return EMPLOYEE_HIRE_COST;
  }

  function getSkillTrainCost(skillId) {
    return SKILLS[skillId] ? SKILLS[skillId].trainCost : 500;
  }

  function getSkillTrainSec(currentLv) {
    if (global.DTMath && global.DTMath.production) {
      return global.DTMath.production.skillTrainSec(6, currentLv);
    }
    // Doubles every level: 6s, 12s, 24s, 48s, 96s, ...
    return 6 * Math.pow(2, Math.max(0, (currentLv || 1) - 1));
  }

  function formatTrainTime(totalSec) {
    const s = Math.max(0, Math.round(totalSec || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  }

  function getStageInfo(progressSec, totalSec) {
    const p = Math.max(0, Math.min(1, totalSec > 0 ? progressSec / totalSec : 0));
    const cEnd = BASE_STAGE_SECS.cutting / TOTAL_BASE_SEC;
    const stEnd = cEnd + BASE_STAGE_SECS.stitching / TOTAL_BASE_SEC;
    const soEnd = stEnd + BASE_STAGE_SECS.soling / TOTAL_BASE_SEC;
    let stage = 'Cutting';
    if (p >= soEnd) stage = 'Finishing';
    else if (p >= stEnd) stage = 'Soling';
    else if (p >= cEnd) stage = 'Stitching';
    return { stage, pct: Math.round(p * 100) };
  }

  function getRates(f) {
    const space = getSpaceDef(f);
    const spaceCap = getTotalSpaceCapacity(f);
    const totalMachines = getTotalMachines(f);
    const allTypes = hasAllMachineTypes(f);
    const mat = MATERIALS[f.activeMaterial] || MATERIALS.basic;
    const elecInfo = getInfraUpgradeInfo(f, 'electricity');
    const wireInfo = getInfraUpgradeInfo(f, 'wiring');
    const gridOn = elecInfo.installed > 0 && f.powerOn !== false && !f.sealed;
    const wiringOn = wireInfo.installed > 0;
    const poweredLimit = gridOn ? Math.min(elecInfo.installed, wireInfo.installed) : 0;

    // Track per-slot power & wiring so newly bought unpowered machines NEVER stop existing running lines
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

    // Single pass over employees: build lookup map, idle count, and daily salary together
    const empById = new Map();
    let idleEmployees = 0;
    let dailySalary = 0;
    for (let i = 0; i < f.employees.length; i++) {
      const e = f.employees[i];
      empById.set(e.id, e);
      dailySalary += getEmployeeSalary(e);
      if (!e.training && !e.assignedMachineId) idleEmployees++;
    }

    // Count actively staffed (assigned, powered, wired & NOT training) slots per stage (O(N))
    const activeByStage = { cutting: 0, stitching: 0, soling: 0, finishing: 0 };
    const workingEmps = [];
    let workingSlots = 0;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!poweredSlotIds.has(slot.id)) continue;
      if (!slot.assignedEmployeeId || slot.broken || slot.needsRenew) continue;
      const emp = empById.get(slot.assignedEmployeeId);
      if (!emp || emp.training) continue;
      activeByStage[slot.type] = (activeByStage[slot.type] || 0) + 1;
      workingSlots += 1;
      workingEmps.push({ emp, stage: slot.type });
    }

    const unpoweredSlots = Math.max(0, totalMachines - Math.min(elecInfo.installed, wireInfo.installed));
    const infraAllCovered = elecInfo.covered && wireInfo.covered;

    // Shoe 4-stage line requires at least 1 actively staffed powered+wired machine in EACH stage
    const allStagesStaffed = activeByStage.cutting >= 1 && activeByStage.stitching >= 1 && activeByStage.soling >= 1 && activeByStage.finishing >= 1;

    const checks = {
      space: Boolean(space),
      electricity: gridOn,
      wiring: wiringOn,
      machines: allTypes,
      employees: allStagesStaffed,
      materials: (f.materials[mat.id] || 0) >= 1
    };

    let cutLv = 1, stitchLv = 1, solingLv = 1, designLv = 1;
    if (global.DTMath && global.DTMath.production) {
      const avgs = global.DTMath.production.avgShoeSkills(workingEmps);
      cutLv = avgs.cutLv;
      stitchLv = avgs.stitchLv;
      solingLv = avgs.solingLv;
      designLv = avgs.designLv;
    } else {
      const avgSkillFor = (key, stageFilter) => {
        const list = stageFilter ? workingEmps.filter((x) => x.stage === stageFilter).map((x) => x.emp) : workingEmps.map((x) => x.emp);
        if (list.length === 0) return 1;
        return list.reduce((sum, e) => sum + ((e.skills && e.skills[key]) || 1), 0) / list.length;
      };
      cutLv = avgSkillFor('cutting', 'cutting');
      stitchLv = avgSkillFor('stitching', 'stitching');
      solingLv = avgSkillFor('soling', 'soling');
      designLv = avgSkillFor('design', null);
    }

    // Production rate scales linearly with full 4-stage lines (so big factories NEVER lose money vs linear salaries!)
    const minStaffed = allStagesStaffed
      ? Math.min(activeByStage.cutting, activeByStage.stitching, activeByStage.soling, activeByStage.finishing)
      : 0;
    const extraStaffed = Math.max(0, workingSlots - minStaffed * 4);
    const effectiveMachines = Math.max(1, minStaffed + extraStaffed * 0.25);
    const skillSpeedMult = 1 + (stitchLv - 1) * 0.15;
    const pairsPerSec = allStagesStaffed
      ? (effectiveMachines * skillSpeedMult * PAIRS_PER_CYCLE) / TOTAL_BASE_SEC
      : 0;
    const prodTimeSec = pairsPerSec > 0 ? (1 / pairsPerSec) : (TOTAL_BASE_SEC / PAIRS_PER_CYCLE);

    // Cutting reduces waste, Soling improves quality, Design boosts sell price
    const wasteSavePct = Math.min(35, Math.round((cutLv - 1) * 3.8));
    const qualityMult = 1 + (solingLv - 1) * 0.05;
    const designMult = 1 + (designLv - 1) * 0.08;
    const rawSellPrice = Math.round(BASE_PAIR_SELL_PRICE * mat.sellMult * qualityMult * designMult);
    const unitSellPrice = Math.max(1, rawSellPrice);

    const dailyElectricity = getDailyElectricityCost(f);
    const dailyOperatingCost = dailySalary + dailyElectricity;

    const isRunning = checks.space && checks.electricity && checks.wiring && checks.machines && checks.employees && checks.materials;
    const stageInfo = getStageInfo((f.progressSec || 0) * prodTimeSec, prodTimeSec);

    return {
      space,
      spaceCap,
      empById,
      mat,
      checks,
      isRunning,
      powerActive: gridOn,
      elecInfo,
      wireInfo,
      poweredLimit,
      elecSlotIds,
      wireSlotIds,
      poweredSlotIds,
      unpoweredSlots,
      infraAllCovered,
      totalMachines,
      workingSlots,
      idleEmployees,
      activeByStage,
      pairsPerSec,
      prodTimeSec,
      wasteSavePct,
      unitSellPrice,
      dailySalary,
      dailyElectricity,
      dailyOperatingCost,
      stageInfo
    };
  }

  function spend(state, f, amount, title, detail) {
    const cost = C.roundMoney(amount);
    if (cost < 0 || state.cash < cost) return false;
    state.cash = C.roundMoney(state.cash - cost);
    f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + cost);
    f.dailyExpenses = C.roundMoney((f.dailyExpenses || 0) + cost);
    S.addLedgerEntry(state, 'upgrade', title, detail || 'Shoe Company', -cost);
    return true;
  }

  function earn(state, f, amount, title, detail) {
    const finalAmt = C.roundMoney(amount);
    if (finalAmt <= 0) return;
    state.cash = C.roundMoney(state.cash + finalAmt);
    state.lifetimeEarnings = C.roundMoney(state.lifetimeEarnings + finalAmt);
    f.totalRevenue = C.roundMoney((f.totalRevenue || 0) + finalAmt);
    f.dailyRevenue = C.roundMoney((f.dailyRevenue || 0) + finalAmt);
    S.addLedgerEntry(state, 'task', title, detail || 'Shoe Company sale', finalAmt);
  }

  function tick(app, dtSec) {
    const f = ensureShoe(app.state);
    let changed = false;

    const clock = app.state.account ? C.getGameClock(app.state.account.createdAt) : { day: 1 };

    // 2. Continuous Electricity Bill Accrual (reuses r.dailyElectricity)
    const r = getRates(f);
    if (f.electricity && f.spaceTier > 0 && dtSec > 0 && r && r.isRunning) {
      const elecPerRealSec = r.dailyElectricity / (30 * 24 * 25);
      f.accruedElec = (Number(f.accruedElec) || 0) + elecPerRealSec * dtSec;
      const wholeElec = Math.floor(f.accruedElec);
      if (wholeElec >= 1) {
        f.accruedElec -= wholeElec;
        const paidElec = Math.min(app.state.cash, wholeElec);
        if (paidElec > 0) {
          app.state.cash = Math.max(0, C.roundMoney(app.state.cash - paidElec));
          f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + paidElec);
          f.dailyExpenses = C.roundMoney((f.dailyExpenses || 0) + paidElec);
          f.powerOn = true;
          f.unpaidElecDays = 0;
          changed = true;
        }
        if (wholeElec > paidElec) {
          f.owedElec = C.roundMoney((f.owedElec || 0) + (wholeElec - paidElec));
          changed = true;
        }
      }
    }

    // 3. Daily reset (salaries are accrued hourly in step 2b below — no daily lump-sum double-charge)
    if (clock.day > f.lastDailyDay) {
      f.lastDailyDay = clock.day;
      f.dailyRevenue = 0;
      f.dailyExpenses = 0;
      changed = true;
    }

    // 3. Hourly Space Rent Accrual (reuses r.spaceCap)
    const rentCap = r.spaceCap;
    if (rentCap.rentTotal > 0 && dtSec > 0) {
      const rentPerRealSec = rentCap.rentTotal / (BILLING_PERIOD_DAYS * 24 * 25);
      f.accruedRent = (Number(f.accruedRent) || 0) + rentPerRealSec * dtSec;
      const wholeRent = Math.floor(f.accruedRent);
      if (wholeRent >= 1) {
        f.accruedRent -= wholeRent;
        const paidRent = Math.min(app.state.cash, wholeRent);
        if (paidRent > 0) {
          app.state.cash = Math.max(0, C.roundMoney(app.state.cash - paidRent));
          f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + paidRent);
          f.dailyExpenses = C.roundMoney((f.dailyExpenses || 0) + paidRent);
          changed = true;
        }
      }
    }

    // 2b. Hourly Staff Salary Accrual: Daily Salary / 24 per game hour (1 game hour = 10 min / 24 = 25 real sec)
    if (f.employees.length > 0 && dtSec > 0) {
      const salaryPerRealSec = r.dailySalary / (24 * 25);
      f.accruedWages = (Number(f.accruedWages) || 0) + salaryPerRealSec * dtSec;
      const wholePay = Math.floor(f.accruedWages);
      if (wholePay >= 1) {
        f.accruedWages -= wholePay;
        const paid = Math.min(app.state.cash, wholePay);
        if (paid > 0) {
          app.state.cash = Math.max(0, C.roundMoney(app.state.cash - paid));
          f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + paid);
          f.dailyExpenses = C.roundMoney((f.dailyExpenses || 0) + paid);
          changed = true;
        }
      }
    }

    // 4. 4-Stage Production Loop + Daily Machine Wear (reuses r.empById — zero duplicate Map)
    if (app.state.account) {
      const wearEmpById = r.empById;
      for (let i = 0; i < f.machineSlots.length; i++) {
        const slot = f.machineSlots[i];
        const e = slot.assignedEmployeeId ? wearEmpById.get(slot.assignedEmployeeId) : null;
        const slotPowered = r && r.poweredSlotIds ? r.poweredSlotIds.has(slot.id) : false;
        const slotRunning = Boolean(r && r.isRunning && slotPowered && e && !e.training && !slot.broken && !slot.needsRenew);
        if (!slotRunning) {
          slot.lastWearDay = clock.day;
          return;
        }
        if (!Number.isFinite(Number(slot.lastWearDay))) slot.lastWearDay = clock.day;
        if (clock.day > slot.lastWearDay) {
          const daysWorked = Math.min(10, clock.day - slot.lastWearDay);
          slot.lastWearDay = clock.day;
          slot.workingDays = Math.min(100, (slot.workingDays || 0) + daysWorked);
          const baseCost = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 2000;
          if (slot.workingDays >= 100) {
            slot.needsRenew = true;
            changed = true;
          } else if (Math.random() < 0.005 * daysWorked) {
            slot.broken = true;
            slot.repairCost = Math.round(baseCost * (0.10 + Math.random() * 0.70));
            changed = true;
          }
        }
      }
    }
    if (!r.isRunning || !(r.pairsPerSec > 0)) return changed;

    // Exact fractional pair accrual (NO 1-pair/sec cap — scales smoothly for 1 to 100,000+ lines!)
    f.progressSec = (Number(f.progressSec) || 0) + r.pairsPerSec * Math.max(0, dtSec);
    if (f.progressSec >= 1) {
      const mat = r.mat;
      const matStock = Math.max(0, Math.floor(f.materials[mat.id] || 0));
      const possiblePairs = Math.floor(f.progressSec + 1e-9);
      const makePairs = Math.min(possiblePairs, matStock);
      if (makePairs > 0) {
        f.progressSec = Math.max(0, f.progressSec - makePairs);
        // Cutting skill chance to save raw materials across the batch
        const avgSaved = r.wasteSavePct > 0 ? Math.floor(makePairs * (r.wasteSavePct / 100)) : 0;
        const usedMat = Math.max(1, makePairs - avgSaved);
        f.materials[mat.id] = Math.max(0, matStock - usedMat);
        if (f.materials[mat.id] <= 0) f.progressSec = 0;

        const totalVal = makePairs * r.unitSellPrice;
        f.totalProduced = (f.totalProduced || 0) + makePairs;
        if (f.autoSell) {
          earn(app.state, f, totalVal, 'Shoes Sold', `${makePairs} pair${makePairs > 1 ? 's' : ''} ${mat.name}`);
          f.totalSold = (f.totalSold || 0) + makePairs;
        } else {
          f.shoeStock = (f.shoeStock || 0) + makePairs;
          f.shoeValue = C.roundMoney((f.shoeValue || 0) + totalVal);
        }
        changed = true;
      } else {
        f.progressSec = 0;
      }
    }
    return changed;
  }

  function acquireSpace(app, tier, mode) {
    const f = ensureShoe(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def) return;
    if (!f.spaces[tier]) f.spaces[tier] = { rent: 0, buy: 0 };

    const cost = mode === 'buy' ? def.buyCost : def.rentPerPeriod;
    const label = mode === 'buy' ? `Buy Shoe Space T${tier}` : `Rent Shoe Space T${tier}`;
    if (!spend(app.state, f, cost, label, def.name)) return;
    f.spaces[tier][mode] = (f.spaces[tier][mode] || 0) + 1;
    if (mode === 'buy') {
      const curDay = app.state.account ? C.getGameClock(app.state.account.createdAt).day : 1;
      if (!Array.isArray(f.spaceLots)) f.spaceLots = [];
      f.spaceLots.push({ tier, buyCost: def.buyCost, boughtDay: curDay });
    }
    if (tier >= (f.spaceTier || 0)) {
      f.spaceTier = tier;
      f.spaceMode = mode;
    }
    U.playSound('success');
    app.onStateChanged();
  }

  function buyInfra(app, infraId) {
    const f = ensureShoe(app.state);
    const def = INFRA_ITEMS[infraId];
    if (!def) return;
    const info = getInfraUpgradeInfo(f, infraId);
    if (info.missing <= 0) return;
    if (!spend(app.state, f, info.cost, `Power: ${def.name}`, `Covered ${info.needed} machine(s)`)) return;
    f[def.countKey] = info.needed;
    f[infraId] = true;
    U.playSound('success');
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
    const f = ensureShoe(app.state);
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
    if (!spend(app.state, f, totalCost, `Buy ${def.name} ×${buyCount}`, `Size ${def.size * buyCount} units`)) return;
    f.machines[machineId] = (f.machines[machineId] || 0) + buyCount;
    U.playSound('success');
    app.onStateChanged();
  }

  function buildEmployeeObj(typeId, level, idx, assignedMachineId) {
    const def = getStaffLevelDef(typeId, level);
    const name = EMPLOYEE_NAMES[idx % EMPLOYEE_NAMES.length] + (idx >= EMPLOYEE_NAMES.length ? ` ${idx + 1}` : '');
    const skills = { cutting: 1, stitching: 1, soling: 1, design: 1 };
    skills[def.skillKey] = def.level;
    return {
      id: 'emp_' + Date.now().toString(36) + '_' + idx + '_' + Math.random().toString(36).slice(2, 5),
      name,
      type: def.type,
      level: def.level,
      skills,
      assignedMachineId: assignedMachineId || null,
      training: null
    };
  }

  function hireEmployee(app, typeId, level) {
    const f = ensureShoe(app.state);
    const cap = getTotalSpaceCapacity(f);
    if (cap.totalCount <= 0 || f.employees.length >= cap.maxEmployees) return;
    const def = getStaffLevelDef(typeId || selectedStaffType, level || selectedStaffLevel);
    if ((f.spaceTier || 1) < def.unlockTier) return;
    if (def.hireFee > 0 && !spend(app.state, f, def.hireFee, `Hire ${def.typeName} Lv ${def.level}`, `Salary $${def.salary}/day`)) return;
    const emp = buildEmployeeObj(def.type, def.level, f.employees.length, null);
    f.employees.push(emp);
    if (def.hireFee <= 0) {
      S.addLedgerEntry(app.state, 'upgrade', `Hired ${emp.name}`, `${def.typeName} Lv ${def.level} · $${def.salary}/day`, 0);
    }
    U.playSound('success');
    app.onStateChanged();
  }

  function fireEmployee(app, empId) {
    const f = ensureShoe(app.state);
    const e = f.employees.find((x) => x.id === empId);
    if (!e) return;
    // Settle any pending accrued salary immediately so nobody can unhire to dodge pay
    const pending = Math.ceil(Number(f.accruedWages) || 0);
    if (pending > 0 && app.state.cash > 0) {
      const paid = Math.min(app.state.cash, pending);
      app.state.cash = Math.max(0, C.roundMoney(app.state.cash - paid));
      f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + paid);
      f.accruedWages = 0;
      S.addLedgerEntry(app.state, 'upgrade', `Final Salary: ${e.name}`, 'Settled on unhire', -paid);
    }
    if (e.assignedMachineId) {
      const slot = f.machineSlots.find((s) => s.id === e.assignedMachineId);
      if (slot) slot.assignedEmployeeId = null;
    }
    f.employees = f.employees.filter((x) => x.id !== empId);
    S.addLedgerEntry(app.state, 'task', `Unhired ${e.name}`, 'Staff freed', 0);
    U.playSound('click');
    app.onStateChanged();
  }

  function trainEmployee(app, empId, skillId) {
    const f = ensureShoe(app.state);
    const emp = f.employees.find((e) => e.id === empId);
    const sk = SKILLS[skillId];
    if (!emp || !sk || emp.training) return;
    const lv = (emp.skills && emp.skills[skillId]) || 1;
    if (lv >= MAX_SKILL_LEVEL) return;
    const cost = getSkillTrainCost(skillId);
    const sec = getSkillTrainSec(lv);
    if (!spend(app.state, f, cost, `Train: ${emp.name}`, `${sk.name} Lv ${lv + 1} (${formatTrainTime(sec)})`)) return;
    emp.training = { skill: skillId, endsAt: Date.now() + sec * 1000 };
    U.playSound('click');
    U.showToast('Training Started', `${emp.name} · ${sk.name} · ${formatTrainTime(sec)}`, 'info');
    app.onStateChanged();
  }

  function buyMaterial(app, matId, qty) {
    const f = ensureShoe(app.state);
    const mat = MATERIALS[matId];
    if (!mat) return;
    const totalCost = mat.buyCost * qty;
    if (!spend(app.state, f, totalCost, `Buy ${mat.name}`, `×${qty} raw material`)) return;
    f.materials[matId] = (f.materials[matId] || 0) + qty;
    f.activeMaterial = matId;
    U.playSound('click');
    U.showToast('Stocked', `+${qty} ${mat.name}`, 'success');
    app.onStateChanged();
  }

  function sellMaterial(app, matId, qty) {
    const f = ensureShoe(app.state);
    const mat = MATERIALS[matId];
    if (!mat) return;
    const stock = Math.max(0, Math.floor(Number(f.materials[matId]) || 0));
    if (stock <= 0) return;
    const sellQty = qty === 'all' ? stock : Math.min(stock, Math.max(1, Math.floor(Number(qty) || 0)));
    if (sellQty <= 0) return;
    const refund = Math.round(mat.buyCost * sellQty * 0.9);
    f.materials[matId] = Math.max(0, stock - sellQty);
    if (f.materials[matId] <= 0 && f.activeMaterial === matId) f.progressSec = 0;
    app.state.cash = C.roundMoney(app.state.cash + refund);
    app.state.lifetimeEarnings = C.roundMoney(app.state.lifetimeEarnings + refund);
    S.addLedgerEntry(app.state, 'task', `Sold ${mat.name}`, `×${sellQty} raw material (90% resale)`, refund);
    U.playSound('success');
    U.showCashFloat(refund);
    U.showToast('Sold Material', `-${sellQty} ${mat.name} · +${U.formatMoney(refund)}`, 'success');
    app.onStateChanged();
  }

  function sellStock(app) {
    const f = ensureShoe(app.state);
    if (f.shoeStock <= 0) return;
    const qty = f.shoeStock;
    const val = f.shoeValue;
    f.shoeStock = 0;
    f.shoeValue = 0;
    f.totalSold = (f.totalSold || 0) + qty;
    earn(app.state, f, val, 'Shoes Sold', `${qty} pairs`);
    U.playSound('success');
    U.showToast('Sold!', `+${U.formatMoney(val)}`, 'success');
    app.onStateChanged();
  }

  function assignEmployeeToMachine(app, slotId, empId) {
    const f = ensureShoe(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    const emp = f.employees.find((e) => e.id === empId);
    if (!slot || !emp) return;
    if (emp.training) {
      U.showToast('Busy', `${emp.name} is training`, 'warning');
      return;
    }
    if (emp.assignedMachineId) {
      const prev = f.machineSlots.find((s) => s.id === emp.assignedMachineId);
      if (prev) prev.assignedEmployeeId = null;
    }
    if (slot.assignedEmployeeId) {
      const oldE = f.employees.find((e) => e.id === slot.assignedEmployeeId);
      if (oldE) oldE.assignedMachineId = null;
    }
    slot.assignedEmployeeId = emp.id;
    emp.assignedMachineId = slot.id;
    const mDef = MACHINES[slot.type];
    U.playSound('click');
    U.showToast('Assigned', `${emp.name} → ${mDef ? mDef.name : slot.type}`, 'success');
    app.onStateChanged();
  }

  function removeEmployeeFromMachine(app, slotId) {
    const f = ensureShoe(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot || !slot.assignedEmployeeId) return;
    const emp = f.employees.find((e) => e.id === slot.assignedEmployeeId);
    if (emp) emp.assignedMachineId = null;
    slot.assignedEmployeeId = null;
    U.playSound('click');
    U.showToast('Removed', `${emp ? emp.name : 'Staff'} is now Idle`, 'info');
    app.onStateChanged();
  }

  function repairMachineSlot(app, slotId) {
    const f = ensureShoe(app.state);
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
    const f = ensureShoe(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot || !slot.needsRenew) return;
    const base = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 2000;
    const cost = Math.round(base * 0.5);
    if (!spend(app.state, f, cost, `Renew ${MACHINES[slot.type].name}`, '100-day renewal (50%)')) return;
    slot.workingDays = 0;
    slot.needsRenew = false;
    U.playSound('success');
    app.onStateChanged();
  }

  function getMachineSlotValue(slot) {
    if (!slot) return 0;
    const base = (MACHINES[slot.type] && MACHINES[slot.type].baseCost) || 0;
    const pct = Math.max(10, 100 - Math.min(100, Math.floor(slot.workingDays || 0)));
    return Math.max(0, Math.round(base * pct / 100));
  }

  function getLoanableMachineList(state) {
    const f = ensureShoe(state);
    return (f.machineSlots || []).map((slot) => {
      const mDef = MACHINES[slot.type];
      return {
        key: `shoe:${slot.id}`,
        factoryType: 'shoe',
        factoryLabel: 'Shoe Company',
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

  // Force-sells a single Shoe Company machine for loan EMI recovery without crediting state.cash.
  function forceSellMachineForLoan(state, slotId, reason) {
    const f = ensureShoe(state);
    const slot = (f.machineSlots || []).find((s) => s.id === slotId);
    if (!slot) return { ok: false, salePrice: 0 };
    const mDef = MACHINES[slot.type];
    const name = mDef ? mDef.name : slot.type;
    const salePrice = getMachineSlotValue(slot);
    if (slot.assignedEmployeeId) {
      const e = (f.employees || []).find((x) => x.id === slot.assignedEmployeeId);
      if (e) e.assignedMachineId = null;
    }
    f.machines[slot.type] = Math.max(0, (f.machines[slot.type] || 0) - 1);
    f.machineSlots = f.machineSlots.filter((s) => s.id !== slotId);
    S.addLedgerEntry(
      state,
      'upgrade',
      'Forced Machine Sale (Loan)',
      `Shoe · ${name}${reason ? ` · ${reason}` : ''}`,
      salePrice,
      'usd'
    );
    S.recordHistorySnapshot(state, true);
    return { ok: true, key: `shoe:${slotId}`, slotId, name, salePrice };
  }

  function sellMachineSlot(app, slotId) {
    const f = ensureShoe(app.state);
    const slot = f.machineSlots.find((s) => s.id === slotId);
    if (!slot) return;
    if (global.DTLoans && global.DTLoans.isMachinePledged && global.DTLoans.isMachinePledged(app.state, 'shoe', slotId)) {
      U.playSound('error');
      if (U.showToast) U.showToast('Machine Pledged', 'Repay its loan before selling this machine', 'warning');
      return;
    }
    const pct = Math.max(10, 100 - Math.min(100, Math.floor(slot.workingDays || 0)));
    const refund = getMachineSlotValue(slot);
    if (slot.assignedEmployeeId) {
      const e = f.employees.find((x) => x.id === slot.assignedEmployeeId);
      if (e) e.assignedMachineId = null;
    }
    f.machines[slot.type] = Math.max(0, (f.machines[slot.type] || 0) - 1);
    f.machineSlots = f.machineSlots.filter((s) => s.id !== slotId);
    app.state.cash = C.roundMoney(app.state.cash + refund);
    app.state.lifetimeEarnings = C.roundMoney(app.state.lifetimeEarnings + refund);
    S.addLedgerEntry(app.state, 'task', `Sold ${MACHINES[slot.type].name}`, `${pct}% value (${slot.workingDays || 0}d worn)`, refund);
    U.playSound('success');
    app.onStateChanged();
  }

  function sellSpaceCopy(app, tier) {
    const f = ensureShoe(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def || !f.spaces[tier] || (f.spaces[tier].buy || 0) <= 0) return;
    const cap = getTotalSpaceCapacity(f);
    const usedUnits = getUsedSpaceUnits(f);
    if (cap.maxUnits - def.maxMachines < usedUnits || cap.maxEmployees - def.maxEmployees < f.employees.length) {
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
    app.state.cash = C.roundMoney(app.state.cash + refund);
    app.state.lifetimeEarnings = C.roundMoney(app.state.lifetimeEarnings + refund);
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
    const f = ensureShoe(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def || !f.spaces[tier] || (f.spaces[tier].rent || 0) <= 0) return;
    const cap = getTotalSpaceCapacity(f);
    const usedUnits = getUsedSpaceUnits(f);
    if (cap.maxUnits - def.maxMachines < usedUnits || cap.maxEmployees - def.maxEmployees < f.employees.length) {
      U.showToast('Space in use', 'Remove extra machines or staff first', 'error');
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
    const f = ensureShoe(app.state);
    const owed = Math.round(f.owedElec || 0);
    if (owed <= 0) return;
    if (!spend(app.state, f, owed, 'Shoe Electricity Arrears', 'Power restored')) return;
    f.owedElec = 0;
    f.unpaidElecDays = 0;
    f.powerOn = true;
    f.sealed = false;
    U.playSound('success');
    U.showToast('Power Restored', 'Shoe Company is open again!', 'success');
    app.onStateChanged();
  }

  function renderHeaderSummary(f, r) {
    const netProfit = C.roundMoney((f.totalRevenue || 0) - (f.totalExpenses || 0));
    const powerPartial = r.checks.electricity && r.checks.wiring && !r.infraAllCovered;
    const connectedCount = Math.min(r.elecInfo ? r.elecInfo.installed : 0, r.wireInfo ? r.wireInfo.installed : 0, r.totalMachines || 0);
    const chips = [
      { label: 'Space', ok: r.checks.space, partial: false, tab: 'space' },
      { label: powerPartial ? `Power (${connectedCount}/${r.totalMachines})` : 'Power', ok: r.checks.electricity && r.checks.wiring && !powerPartial, partial: powerPartial, tab: 'power' },
      { label: '4 Machines', ok: r.checks.machines, partial: false, tab: 'machines' },
      { label: '4 Stages Staffed', ok: r.checks.employees, partial: false, tab: 'floor' },
      { label: 'Material', ok: r.checks.materials, partial: false, tab: 'materials' }
    ].map((c) => `
      <button type="button" class="tag ${c.ok ? 'tag-green' : 'tag-amber'}" data-shoe-tab="${c.tab}" style="cursor:pointer;">
        ${c.ok ? '✓' : c.partial ? '◐' : '•'} ${c.label}
      </button>
    `).join('');

    const powerBanner = f.sealed
      ? `<div style="padding:10px 12px;border-radius:10px;background:rgba(244,63,94,0.16);border:1px solid rgba(244,63,94,0.45);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:13px;font-weight:700;color:#fda4af;">Factory Sealed · Owed ${U.formatMoney(f.owedElec || 0)}</span>
          <button type="button" class="btn btn-sm btn-danger" id="shoe-pay-elec-btn">Pay &amp; Reopen</button>
        </div>`
      : (!f.powerOn && (f.owedElec || 0) > 0)
        ? `<div style="padding:10px 12px;border-radius:10px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.45);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:13px;font-weight:700;color:#fcd34d;">Power Cut (${f.unpaidElecDays}/${MAX_UNPAID_ELEC_DAYS}d) · Owed ${U.formatMoney(f.owedElec || 0)}</span>
            <button type="button" class="btn btn-sm btn-primary" id="shoe-pay-elec-btn">Pay Bill</button>
          </div>`
        : '';

    return `
      <div class="card stack-md" style="padding:14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;">
            <strong style="font-size:16px;">Shoe Making Company</strong>
            <span class="tag ${f.sealed ? 'tag-red' : r.isRunning ? 'tag-green' : 'tag-amber'}">${f.sealed ? 'Sealed' : r.isRunning ? r.stageInfo.stage : 'Idle'}</span>
          </div>
          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;">
              <input type="checkbox" id="shoe-autosell" ${f.autoSell ? 'checked' : ''} />
              Auto-Sell
            </label>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;">
              <input type="checkbox" id="shoe-autopay-elec" ${f.autoPayElec !== false ? 'checked' : ''} />
              Auto-Pay Bill
            </label>
          </div>
        </div>

        ${powerBanner}

        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-secondary);" class="tabular">
          <span>${r.stageInfo.stage} · ${r.stageInfo.pct}% (${r.pairsPerSec >= 1 ? `${r.pairsPerSec.toFixed(1)} pairs/s` : `${formatTrainTime(r.prodTimeSec)}/pair`})</span>
          <span>Power ${U.formatMoney(r.dailyElectricity)}/mo · Pair ${U.formatMoney(r.unitSellPrice)}</span>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;">${chips}</div>

        <div class="grid-kpi-3">
          <div class="kpi-card" style="--kpi-accent:var(--green-400)">
            <div class="kpi-label">Produced</div>
            <div class="kpi-value tabular">${f.totalProduced || 0}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:var(--blue-400)">
            <div class="kpi-label">Revenue</div>
            <div class="kpi-value tabular">${U.formatMoney(f.totalRevenue || 0)}</div>
          </div>
          <div class="kpi-card" style="--kpi-accent:${netProfit >= 0 ? 'var(--green-400)' : 'var(--red-400)'}">
            <div class="kpi-label">Net Profit</div>
            <div class="kpi-value tabular ${netProfit > 0 ? 'text-green' : netProfit < 0 ? 'text-red' : ''}">${U.formatMoney(netProfit, netProfit !== 0)}</div>
          </div>
        </div>

        ${f.shoeStock > 0 ? `
          <button type="button" class="btn btn-primary btn-sm" id="shoe-sell-btn">
            Sell ${f.shoeStock} pairs · ${U.formatMoney(f.shoeValue)}
          </button>
        ` : ''}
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
        <div class="card" style="padding:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-color:${info.covered ? 'rgba(16,185,129,0.5)' : 'rgba(245,158,11,0.45)'};">
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="kpi-icon ${info.covered ? 'green' : 'amber'}" style="width:34px;height:34px;">${U.icon(item.icon)}</span>
            <div>
              <strong style="font-size:14px;">${item.name}</strong>
              <div class="text-muted tabular" style="font-size:12px;">${statusText}</div>
              <div class="text-muted tabular" style="font-size:11px;">Base: ${U.formatMoney(item.baseCost)} (1st machine) · +${U.formatMoney(item.perMachineCost)} per extra machine</div>
            </div>
          </div>
          ${info.covered
            ? `<span class="tag tag-green">ON (${info.installed}/${info.needed})</span>`
            : `<button type="button" class="btn btn-sm btn-primary" data-shoe-infra="${item.id}" ${can ? '' : 'disabled'}>${btnLabel}</button>`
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
            <div class="text-muted tabular" style="font-size:12px;">Total machines: ${totalMachines} · Connected: ${connectedCount} · Daily bill: ${U.formatMoney(r.dailyElectricity)}/d</div>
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
      const hasCapacityRoom = (cap.maxUnits - t.maxMachines >= usedUnits) && (cap.maxEmployees - t.maxEmployees >= f.employees.length);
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
        <div class="card" style="padding:12px;${count > 0 ? 'border-color:rgba(16,185,129,0.5);' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
            <strong style="font-size:13px;">T${t.tier} · ${t.name}</strong>
            ${count > 0 ? `<span class="tag tag-green tabular">Owned ${bought} · Rented ${rented}</span>` : ''}
          </div>
          <div class="text-muted" style="font-size:12px;margin-bottom:8px;">Capacity: ${t.maxMachines} machine units · ${t.maxEmployees} staff</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-space="${t.tier}:rent" ${state.cash < t.rentPerPeriod ? 'disabled' : ''} style="flex:1;">
              Rent +1 · ${U.formatMoney(t.rentPerPeriod)}/6m
            </button>
            <button type="button" class="btn btn-sm btn-primary" data-shoe-space="${t.tier}:buy" ${state.cash < t.buyCost ? 'disabled' : ''} style="flex:1;">
              Buy +1 · ${U.formatMoney(t.buyCost)}
            </button>
            ${rented > 0 ? `<button type="button" class="btn btn-sm btn-danger" data-shoe-end-rent-space="${t.tier}" ${canEndRent ? '' : 'disabled'} title="${canEndRent ? 'Close 1 rented space and stop future rent' : 'Remove extra machines or staff first'}">End Rent 1</button>` : ''}
            ${bought > 0 ? `<button type="button" class="btn btn-sm btn-danger" data-shoe-sell-space="${t.tier}" ${canSell ? '' : 'disabled'}>Sell 1 · ${U.formatMoney(sellPrice)}</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="stack-md">
        <div class="tag tag-blue tabular" style="align-self:flex-start;">Total Capacity: ${cap.maxUnits} units · ${cap.maxEmployees} staff (${cap.totalCount} spaces)</div>
        <div class="grid-2">${tiersHtml}</div>
      </div>
    `;
  }

  function bulkUnhireFreeShoe(app) {
    const f = ensureShoe(app.state);
    const freeCount = f.employees.filter((e) => !e.training && !e.assignedMachineId).length;
    if (freeCount <= 0) return;
    const pending = Math.ceil(Number(f.accruedWages) || 0);
    if (pending > 0 && app.state.cash > 0) {
      const paid = Math.min(app.state.cash, pending);
      app.state.cash = Math.max(0, C.roundMoney(app.state.cash - paid));
      f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + paid);
      f.accruedWages = 0;
    }
    f.employees = f.employees.filter((e) => e.training || e.assignedMachineId);
    S.addLedgerEntry(app.state, 'task', `Unhired ${freeCount} Free Staff`, 'Bulk release', 0);
    U.playSound('click');
    app.onStateChanged();
  }

  function bulkAutoAssignShoe(app) {
    const f = ensureShoe(app.state);
    const freeEmps = f.employees
      .filter((e) => !e.assignedMachineId)
      .sort((a, b) => inferEmployeeMeta(b).level - inferEmployeeMeta(a).level);
    const r = getRates(f);
    const emptySlots = f.machineSlots
      .filter((s) => !s.assignedEmployeeId && !s.broken && !s.needsRenew)
      .sort((a, b) => (r.poweredSlotIds.has(b.id) ? 1 : 0) - (r.poweredSlotIds.has(a.id) ? 1 : 0));
    const used = new Set();
    let pairs = 0;
    // Pass 1: Match specialist role to machine stage
    emptySlots.forEach((slot) => {
      const idx = freeEmps.findIndex((e) => !used.has(e.id) && inferEmployeeMeta(e).type === slot.type);
      if (idx >= 0) {
        const e = freeEmps[idx];
        used.add(e.id);
        slot.assignedEmployeeId = e.id;
        e.assignedMachineId = slot.id;
        pairs++;
      }
    });
    // Pass 2: Fill remaining slots with any leftover free staff
    const remainingSlots = emptySlots.filter((s) => !s.assignedEmployeeId);
    const remainingEmps = freeEmps.filter((e) => !used.has(e.id));
    const extra = Math.min(remainingSlots.length, remainingEmps.length);
    for (let i = 0; i < extra; i++) {
      remainingSlots[i].assignedEmployeeId = remainingEmps[i].id;
      remainingEmps[i].assignedMachineId = remainingSlots[i].id;
      pairs++;
    }
    if (pairs > 0) { U.playSound('success'); app.onStateChanged(); }
  }

  function bulkHireAndFillShoe(app, level) {
    const f = ensureShoe(app.state);
    const cap = getTotalSpaceCapacity(f);
    const lv = Math.max(1, Math.min(MAX_STAFF_LEVEL, Math.floor(Number(level || selectedStaffLevel) || 1)));
    const emptySlots = f.machineSlots.filter((s) => !s.assignedEmployeeId && !s.broken && !s.needsRenew);
    let hired = 0;
    for (let i = 0; i < emptySlots.length; i++) {
      if (f.employees.length >= cap.maxEmployees) break;
      const slot = emptySlots[i];
      const def = getStaffLevelDef(slot.type, lv);
      if (def.hireFee > 0 && app.state.cash < def.hireFee) break;
      if (def.hireFee > 0) {
        app.state.cash = C.roundMoney(app.state.cash - def.hireFee);
        f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + def.hireFee);
      }
      const emp = buildEmployeeObj(slot.type, def.level, f.employees.length, slot.id);
      f.employees.push(emp);
      slot.assignedEmployeeId = emp.id;
      hired++;
    }
    if (hired > 0) { U.playSound('success'); app.onStateChanged(); }
  }

  function bulkRemoveAllShoe(app) {
    const f = ensureShoe(app.state);
    f.machineSlots.forEach((s) => { s.assignedEmployeeId = null; });
    f.employees.forEach((e) => { e.assignedMachineId = null; });
    U.playSound('click');
    app.onStateChanged();
  }

  function bulkRepairAllShoe(app) {
    const f = ensureShoe(app.state);
    let fixed = 0;
    f.machineSlots.forEach((s) => {
      if (!s.broken) return;
      const cost = Math.max(1, Math.round(s.repairCost || 0));
      if (app.state.cash >= cost) {
        app.state.cash = C.roundMoney(app.state.cash - cost);
        f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + cost);
        s.broken = false; s.repairCost = 0; fixed++;
      }
    });
    if (fixed > 0) { U.playSound('success'); app.onStateChanged(); }
  }

  function bulkRenewAllShoe(app) {
    const f = ensureShoe(app.state);
    let renewed = 0;
    f.machineSlots.forEach((s) => {
      if (!s.needsRenew) return;
      const base = (MACHINES[s.type] && MACHINES[s.type].baseCost) || 2000;
      const cost = Math.round(base * 0.5);
      if (app.state.cash >= cost) {
        app.state.cash = C.roundMoney(app.state.cash - cost);
        f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + cost);
        s.workingDays = 0; s.needsRenew = false; renewed++;
      }
    });
    if (renewed > 0) { U.playSound('success'); app.onStateChanged(); }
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
        <div class="card stack-md" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${m.name}</strong>
              <div style="font-size:12px;color:var(--text-secondary);">${m.desc} · Size: ${m.size}u · ${U.formatMoney(cost)}/each</div>
            </div>
            <span class="tag tag-blue tabular">×${owned}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" data-shoe-machine="${id}:1" ${can1 ? '' : 'disabled'}>+1 (${U.formatMoney(cost)})</button>
            <button type="button" class="btn btn-primary btn-sm" data-shoe-machine="${id}:10" ${can10 ? '' : 'disabled'}>+10 (${U.formatMoney(cost * 10)})</button>
            <button type="button" class="btn btn-primary btn-sm" data-shoe-machine="${id}:100" ${can100 ? '' : 'disabled'}>+100 (${U.formatMoney(cost * 100)})</button>
            <button type="button" class="btn btn-primary btn-sm" data-shoe-machine="${id}:${customMachQty}" ${canCust ? '' : 'disabled'}>+${customMachQty} (${U.formatMoney(cost * customMachQty)})</button>
            <button type="button" class="btn btn-secondary btn-sm" data-shoe-mach-custom="${id}">Custom</button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="stack-md">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <span class="tag tag-muted tabular">Space Used: ${usedUnits} / ${maxUnits} units (${freeUnits} free)</span>
          <span class="tag tag-amber tabular">Power: ${U.formatMoney(r.dailyElectricity)}/mo</span>
        </div>
        <div class="grid-2">${cards}</div>
      </div>
    `;
  }

  function renderMaterials(state, f) {
    const cards = MATERIAL_ORDER.map((id) => {
      const m = MATERIALS[id];
      const stock = f.materials[id] || 0;
      const active = f.activeMaterial === id;
      const customQty = Math.max(1, Math.floor(Number(f.customMatQty) || 250));
      return `
        <div class="card stack-md" style="padding:14px;${active ? 'border-color:' + m.accent + ';' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${m.name}</strong>
              <div style="font-size:12px;color:var(--text-secondary);">${m.qualityLabel} · ${U.formatMoney(m.buyCost)}/unit · Resell 90% (${U.formatMoney(Math.round(m.buyCost * 0.9))}/u)</div>
            </div>
            <span class="tag ${active ? 'tag-green' : 'tag-muted'} tabular">${stock}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-mat-buy="${id}:10" ${state.cash < m.buyCost * 10 ? 'disabled' : ''}>+10</button>
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-mat-buy="${id}:100" ${state.cash < m.buyCost * 100 ? 'disabled' : ''}>+100</button>
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-mat-buy="${id}:1000" ${state.cash < m.buyCost * 1000 ? 'disabled' : ''}>+1000</button>
            <button type="button" class="btn btn-sm btn-primary" data-shoe-mat-buy="${id}:${customQty}" ${state.cash < m.buyCost * customQty ? 'disabled' : ''}>+${customQty}</button>
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-set-custom="${id}">Set</button>
            ${!active ? `<button type="button" class="btn btn-sm btn-primary" data-shoe-mat-use="${id}">Use</button>` : `<span class="tag tag-green">Active</span>`}
          </div>
          ${stock > 0 ? `
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding-top:8px;border-top:1px solid var(--border-subtle);">
              <span style="font-size:11px;color:var(--text-secondary);margin-right:2px;">Sell at 90%:</span>
              ${stock >= 10 ? `<button type="button" class="btn btn-sm btn-danger" data-shoe-mat-sell="${id}:10">Sell 10 · ${U.formatMoney(Math.round(m.buyCost * 10 * 0.9))}</button>` : ''}
              ${stock >= 100 ? `<button type="button" class="btn btn-sm btn-danger" data-shoe-mat-sell="${id}:100">Sell 100 · ${U.formatMoney(Math.round(m.buyCost * 100 * 0.9))}</button>` : ''}
              <button type="button" class="btn btn-sm btn-danger" data-shoe-mat-sell="${id}:all">Sell All (${stock}) · ${U.formatMoney(Math.round(m.buyCost * stock * 0.9))}</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
    return `<div class="grid-2">${cards}</div>`;
  }

  function renderEmployees(state, f, r) {
    const cap = getTotalSpaceCapacity(f);
    const maxE = cap.maxEmployees;
    const totalSalary = r.dailySalary;
    const selDef = getStaffLevelDef(selectedStaffType, selectedStaffLevel);
    const unlocked = (f.spaceTier || 1) >= selDef.unlockTier;
    const canHire = cap.totalCount > 0 && f.employees.length < maxE && unlocked && state.cash >= selDef.hireFee;

    const typeOptions = STAFF_TYPE_ORDER.map((id) => {
      const t = STAFF_TYPES[id];
      return `<option value="${id}" ${id === selectedStaffType ? 'selected' : ''}>${t.name} · ${t.desc}</option>`;
    }).join('');
    const lvOptions = Array.from({ length: MAX_STAFF_LEVEL }, (_, i) => i + 1).map((lv) => {
      const d = getStaffLevelDef(selectedStaffType, lv);
      const ok = (f.spaceTier || 1) >= d.unlockTier;
      return `<option value="${lv}" ${lv === selectedStaffLevel ? 'selected' : ''}>Lv ${lv} · +${d.bonusPct}% · ${U.formatMoney(d.salary)}/day ${d.hireFee > 0 ? `(Fee ${U.formatMoney(d.hireFee)})` : '(Free)'}${ok ? '' : ` [Need T${d.unlockTier}]`}</option>`;
    }).join('');

    const visibleEmps = f.employees.slice(0, employeesShowLimit);
    const listHtml = f.employees.length === 0
      ? `<div class="card empty-state">No craftsmen hired yet.</div>`
      : visibleEmps.map((e) => {
          const meta = inferEmployeeMeta(e);
          const def = getStaffLevelDef(meta.type, meta.level);
          return `
            <div class="card stack-md" style="padding:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <div>
                  <strong>${U.escapeHtml(e.name)}</strong>
                  <div class="text-muted tabular" style="font-size:12px;">${def.typeName} Lv ${def.level} · +${def.bonusPct}% · ${U.formatMoney(def.salary)}/day</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  ${e.assignedMachineId ? `<span class="tag tag-green">Working</span>` : `<span class="tag tag-amber">Free</span>`}
                  <button type="button" class="btn btn-sm btn-danger" data-shoe-fire="${e.id}" style="min-height:28px;padding:4px 10px;font-size:11px;">Unhire</button>
                </div>
              </div>
            </div>
          `;
        }).join('');

    const freeStaffCount = f.employees.filter((e) => !e.assignedMachineId).length;
    return `
      <div class="stack-md">
        <div class="card stack-md" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:14px;">Hire Specialist Staff (Lv 1–10)</strong>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <span class="tag tag-muted tabular">${f.employees.length}/${maxE} · Total ${U.formatMoney(totalSalary)}/day</span>
              ${freeStaffCount > 0 ? `<button type="button" class="btn btn-danger btn-sm" id="shoe-unhire-free-btn">Unhire All Free (${freeStaffCount})</button>` : ''}
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <select class="select" id="shoe-hire-type" style="flex:1;min-width:150px;">${typeOptions}</select>
            <select class="select" id="shoe-hire-level" style="flex:1;min-width:190px;">${lvOptions}</select>
            <button type="button" class="btn btn-primary" id="shoe-hire-btn" ${canHire ? '' : 'disabled'}>
              Hire ${selDef.typeName} Lv ${selDef.level}${selDef.hireFee > 0 ? ` · ${U.formatMoney(selDef.hireFee)}` : ' (Free)'}
            </button>
          </div>
        </div>
        <div class="grid-2">${listHtml}</div>
        ${f.employees.length > visibleEmps.length ? `<button type="button" class="btn btn-secondary btn-block" id="shoe-emps-more">Show More (${f.employees.length - visibleEmps.length} remaining)</button>` : ''}
      </div>
    `;
  }

  function renderFloor(state, f, r) {
    const idleStaff = f.employees.filter((e) => !e.training && !e.assignedMachineId);
    const brokenSlots = f.machineSlots.filter((s) => s.broken);
    const renewSlots = f.machineSlots.filter((s) => s.needsRenew);
    const emptySlots = f.machineSlots.filter((s) => !s.assignedEmployeeId);
    const repairTotal = brokenSlots.reduce((sum, s) => sum + Math.max(1, Math.round(s.repairCost || 0)), 0);
    const renewTotal = renewSlots.reduce((sum, s) => sum + Math.round(((MACHINES[s.type] && MACHINES[s.type].baseCost) || 2000) * 0.5), 0);
    const dailyPayroll = r.dailySalary;
    const lowCashWarn = dailyPayroll > 0 && state.cash < dailyPayroll;

    const filtered = f.machineSlots.filter((slot) => {
      if (floorTypeFilter !== 'all' && slot.type !== floorTypeFilter) return false;
      if (floorFilter === 'active') return Boolean(r.poweredSlotIds.has(slot.id) && slot.assignedEmployeeId && !slot.broken && !slot.needsRenew);
      if (floorFilter === 'empty') return !slot.assignedEmployeeId;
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
    ].map((p) => `<button type="button" class="filter-pill ${floorFilter === p.id ? 'active' : ''}" data-shoe-floor-filter="${p.id}">${p.label}</button>`).join('');

    const typePills = [
      { id: 'all', label: 'All Types' },
      { id: 'cutting', label: 'Cutting' },
      { id: 'stitching', label: 'Stitching' },
      { id: 'soling', label: 'Soling' },
      { id: 'finishing', label: 'Finishing' }
    ].map((p) => `<button type="button" class="filter-pill ${floorTypeFilter === p.id ? 'active' : ''}" data-shoe-floor-type="${p.id}">${p.label}</button>`).join('');

    const empById = new Map();
    f.employees.forEach((e) => empById.set(e.id, e));
    const idleSample = idleStaff.slice(0, 40);
    const idleSelectOptionsHtml = idleSample.map((e) => `<option value="${e.id}">${U.escapeHtml(e.name)} (C${e.skills.cutting} S${e.skills.stitching} So${e.skills.soling} D${e.skills.design})</option>`).join('');
    const idleHtml = idleStaff.length === 0
      ? `<span class="text-muted" style="font-size:12px;">All available staff are assigned.</span>`
      : idleSample.map((e) => `<span class="tag tag-amber">${U.escapeHtml(e.name)} (Idle)</span>`).join('')
        + (idleStaff.length > idleSample.length ? ` <span class="tag tag-muted">+${idleStaff.length - idleSample.length} more</span>` : '');

    const tableRows = visibleSlots.map((slot) => {
      const mDef = MACHINES[slot.type];
      const assigned = slot.assignedEmployeeId ? empById.get(slot.assignedEmployeeId) : null;
      const hasElec = r.elecSlotIds.has(slot.id);
      const hasWire = r.wireSlotIds.has(slot.id);
      const slotPowered = r.poweredSlotIds.has(slot.id);
      const isWorking = Boolean(assigned && !assigned.training && !slot.broken && !slot.needsRenew && slotPowered && (f.materials[r.mat.id] || 0) >= 1);
      const mBase = (mDef && mDef.baseCost) || 2000;
      const renewCost = Math.round(mBase * 0.5);
      const sellVal = Math.round(mBase * Math.max(10, 100 - Math.min(100, Math.floor(slot.workingDays || 0))) / 100);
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
        ? `<button type="button" class="btn btn-sm btn-danger" data-shoe-repair="${slot.id}" ${state.cash >= slot.repairCost ? '' : 'disabled'}>Repair · ${U.formatMoney(slot.repairCost)}</button>`
        : slot.needsRenew
          ? `<button type="button" class="btn btn-sm btn-danger" data-shoe-renew="${slot.id}" ${state.cash >= renewCost ? '' : 'disabled'}>Renew 50% · ${U.formatMoney(renewCost)}</button>`
          : '';

      const actionHtml = maintenanceHtml || (assigned
        ? `<button type="button" class="btn btn-sm btn-secondary" data-shoe-unassign="${slot.id}">Remove Staff</button>`
        : idleStaff.length > 0
          ? `<div style="display:flex;gap:6px;align-items:center;flex-wrap:nowrap;">
              <select class="select" data-shoe-assign-sel="${slot.id}" style="min-width:140px;padding:4px 6px;font-size:11px;">
                ${idleSelectOptionsHtml}
              </select>
              <button type="button" class="btn btn-sm btn-primary" data-shoe-assign="${slot.id}" style="padding:4px 8px;font-size:11px;">Assign</button>
            </div>`
          : `<span class="text-muted" style="font-size:11px;">No idle staff</span>`);

      return `<tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
        <td style="padding:8px 6px;min-width:145px;">
          <div style="font-weight:700;">${mDef ? mDef.name : slot.type}</div>
          <div class="text-muted" style="font-size:11px;">${mDef ? mDef.desc : slot.type}</div>
        </td>
        <td style="padding:8px 6px;min-width:145px;">
          ${assigned
            ? `<div style="font-weight:600;">${U.escapeHtml(assigned.name)}</div><div class="text-muted" style="font-size:11px;">Cut ${assigned.skills.cutting} · Stitch ${assigned.skills.stitching} · Sole ${assigned.skills.soling} · Design ${assigned.skills.design}</div>`
            : `<span class="text-muted" style="font-size:11px;">Empty slot</span>`}
        </td>
        <td style="padding:8px 6px;white-space:nowrap;" class="tabular">${slot.workingDays || 0}/100d</td>
        <td style="padding:8px 6px;white-space:nowrap;">${statusTag}</td>
        <td style="padding:8px 6px;min-width:225px;">
          <div style="display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:wrap;">
            ${actionHtml}
            ${(global.DTLoans && global.DTLoans.isMachinePledged && global.DTLoans.isMachinePledged(state, 'shoe', slot.id))
              ? `<span class="tag tag-amber" style="font-size:11px;">${U.icon('lock')} Pledged</span>`
              : `<button type="button" class="btn btn-sm btn-danger" data-shoe-sell-slot="${slot.id}" style="padding:4px 8px;font-size:11px;">Sell · ${U.formatMoney(sellVal)}</button>`}
          </div>
        </td>
      </tr>`;
    }).join('');

    const tableHtml = visibleSlots.length === 0
      ? `<div class="card empty-state">${f.machineSlots.length === 0 ? 'Buy machines first to assign craftsmen on the floor.' : 'No machines match this filter.'}</div>`
      : `<div class="card" style="padding:10px;overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;">
            <thead>
              <tr style="border-bottom:1px solid var(--border-subtle);text-align:left;color:var(--text-secondary);">
                <th style="padding:8px 6px;">Machine</th>
                <th style="padding:8px 6px;">Staff</th>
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
            <div class="text-muted tabular" style="font-size:12px;">${f.employees.length} staff · ${U.formatMoney(dailyPayroll)}/day</div>
          </div>
          ${lowCashWarn ? `<span class="tag tag-amber">Low cash for payroll!</span>` : `<span class="tag tag-green">Payroll covered</span>`}
        </div>
        <div class="card stack-md" style="padding:12px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-sm btn-primary" id="shoe-bulk-assign" ${idleStaff.length > 0 && emptySlots.length > 0 ? '' : 'disabled'}>Auto-Assign Free</button>
            <select class="select" id="shoe-fill-level" style="padding:5px 8px;font-size:12px;max-width:130px;">
              ${Array.from({ length: MAX_STAFF_LEVEL }, (_, i) => i + 1).map((lv) => `<option value="${lv}" ${lv === selectedStaffLevel ? 'selected' : ''}>Lv ${lv} (${U.formatMoney(HIRE_FEES[lv - 1])})</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm btn-primary" id="shoe-bulk-hirefill" ${emptySlots.length > 0 ? '' : 'disabled'}>Hire &amp; Fill Empty</button>
            <button type="button" class="btn btn-sm btn-secondary" id="shoe-bulk-remove" ${r.workingSlots > 0 ? '' : 'disabled'}>Remove All</button>
            ${brokenSlots.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" id="shoe-bulk-repair">Repair All (${U.formatMoney(repairTotal)})</button>` : ''}
            ${renewSlots.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" id="shoe-bulk-renew">Renew All (${U.formatMoney(renewTotal)})</button>` : ''}
            ${f.machineSlots.length > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="shoe-machine-loan-btn">${U.icon('lock')} Machine Loan</button>` : ''}
          </div>
          <div class="filter-bar">${filterPills}</div>
          <div class="filter-bar">${typePills}</div>
        </div>
        ${tableHtml}
        ${filtered.length > visibleSlots.length ? `<button type="button" class="btn btn-secondary btn-block" id="shoe-floor-more">Show More (${filtered.length - visibleSlots.length} remaining)</button>` : ''}
        <div class="card" style="padding:12px;">
          <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:8px;">Free Staff (${idleStaff.length})</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${idleHtml}</div>
        </div>
      </div>
    `;
  }

  function renderHtml(app) {
    const f = ensureShoe(app.state);
    const r = getRates(f);
    const tabs = [
      { id: 'space', label: 'Space' },
      { id: 'power', label: 'Power' },
      { id: 'machines', label: 'Machinery' },
      { id: 'materials', label: 'Raw Materials' },
      { id: 'employees', label: 'Employees' }
    ];
    const topRowHtml = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm ${activeTab === 'overview' ? 'btn-primary' : 'btn-secondary'}" data-shoe-tab="overview" style="flex:1;border-color:${activeTab === 'overview' ? 'rgba(110,231,183,0.6)' : 'rgba(56,189,248,0.45)'};">
          ${U.icon('layers')} Overview
        </button>
        <button type="button" class="btn btn-sm ${activeTab === 'floor' ? 'btn-primary' : 'btn-secondary'}" data-shoe-tab="floor" style="flex:1;border-color:${activeTab === 'floor' ? 'rgba(110,231,183,0.6)' : 'rgba(56,189,248,0.45)'};">
          ${U.icon('settings')} Management
        </button>
      </div>
    `;
    let body = '';
    if (activeTab === 'overview') body = renderHeaderSummary(f, r);
    else if (activeTab === 'floor') body = renderFloor(app.state, f, r);
    else if (activeTab === 'space') body = renderSpace(app.state, f);
    else if (activeTab === 'power') body = renderPower(app.state, f, r);
    else if (activeTab === 'machines') body = renderMachines(app.state, f, r);
    else if (activeTab === 'materials') body = renderMaterials(app.state, f);
    else if (activeTab === 'employees') body = renderEmployees(app.state, f, r);

    const curDay = app.state.account ? C.getGameClock(app.state.account.createdAt).day : 1;
    const resaleVal = getResaleValue(f, curDay);
    const hasAssets = f.spaceTier > 0 || r.totalMachines > 0 || resaleVal > 0;
    const closeCardHtml = hasAssets ? `
      <div class="card" style="padding:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-color:rgba(244,63,94,0.45);margin-top:8px;">
        <div>
          <strong style="font-size:14px;color:#fda4af;">Close Shoe Company</strong>
          <div class="text-muted" style="font-size:12px;">Land: +(days)% · Machines: -(working days)% · Materials: 90% · Stock: 100%</div>
        </div>
        <button type="button" class="btn btn-sm btn-danger" id="shoe-close-btn">
          Close &amp; Sell All (${U.formatMoney(resaleVal)})
        </button>
      </div>
    ` : '';

    return `
      <div class="stack-md">
        <div class="biz-sticky-nav">
          ${topRowHtml}
          <div class="filter-bar">
            ${tabs.map((t) => `<button type="button" class="filter-pill ${activeTab === t.id ? 'active' : ''}" data-shoe-tab="${t.id}">${t.label}</button>`).join('')}
          </div>
        </div>
        ${body}
        ${closeCardHtml}
      </div>
    `;
  }

  function bindEvents(container, app) {
    container.querySelectorAll('[data-shoe-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.getAttribute('data-shoe-tab');
        try { localStorage.setItem(TAB_STORAGE_KEY, activeTab); } catch (_) {}
        app.renderActiveView();
      });
    });
    const payElec = container.querySelector('#shoe-pay-elec-btn');
    if (payElec) payElec.addEventListener('click', () => payElectricityBill(app));
    container.querySelectorAll('[data-shoe-assign]').forEach((b) => {
      b.addEventListener('click', () => {
        const slotId = b.getAttribute('data-shoe-assign');
        const sel = container.querySelector(`[data-shoe-assign-sel="${slotId}"]`);
        if (sel && sel.value) assignEmployeeToMachine(app, slotId, sel.value);
      });
    });
    container.querySelectorAll('[data-shoe-unassign]').forEach((b) => {
      b.addEventListener('click', () => removeEmployeeFromMachine(app, b.getAttribute('data-shoe-unassign')));
    });
    container.querySelectorAll('[data-shoe-repair]').forEach((b) => {
      b.addEventListener('click', () => repairMachineSlot(app, b.getAttribute('data-shoe-repair')));
    });
    container.querySelectorAll('[data-shoe-renew]').forEach((b) => {
      b.addEventListener('click', () => renewMachineSlot(app, b.getAttribute('data-shoe-renew')));
    });
    container.querySelectorAll('[data-shoe-floor-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        floorFilter = b.getAttribute('data-shoe-floor-filter');
        floorShowLimit = 25;
        app.renderActiveView();
      });
    });
    container.querySelectorAll('[data-shoe-floor-type]').forEach((b) => {
      b.addEventListener('click', () => {
        floorTypeFilter = b.getAttribute('data-shoe-floor-type');
        floorShowLimit = 25;
        app.renderActiveView();
      });
    });
    const fillLvSel = container.querySelector('#shoe-fill-level');
    if (fillLvSel) fillLvSel.addEventListener('change', (e) => {
      selectedStaffLevel = Number(e.target.value) || 1;
      app.renderActiveView();
    });
    const bAssign = container.querySelector('#shoe-bulk-assign');
    if (bAssign) bAssign.addEventListener('click', () => bulkAutoAssignShoe(app));
    const bHireFill = container.querySelector('#shoe-bulk-hirefill');
    if (bHireFill) bHireFill.addEventListener('click', () => bulkHireAndFillShoe(app, selectedStaffLevel));
    const bRemove = container.querySelector('#shoe-bulk-remove');
    if (bRemove) bRemove.addEventListener('click', () => bulkRemoveAllShoe(app));
    const bRepair = container.querySelector('#shoe-bulk-repair');
    if (bRepair) bRepair.addEventListener('click', () => bulkRepairAllShoe(app));
    const bRenew = container.querySelector('#shoe-bulk-renew');
    if (bRenew) bRenew.addEventListener('click', () => bulkRenewAllShoe(app));
    const bMore = container.querySelector('#shoe-floor-more');
    if (bMore) bMore.addEventListener('click', () => { floorShowLimit += 25; app.renderActiveView(); });
    const auto = container.querySelector('#shoe-autosell');
    if (auto) auto.addEventListener('change', () => {
      const f = ensureShoe(app.state);
      f.autoSell = auto.checked;
      S.saveState(app.state);
    });
    const autoPay = container.querySelector('#shoe-autopay-elec');
    if (autoPay) autoPay.addEventListener('change', () => {
      const f = ensureShoe(app.state);
      f.autoPayElec = autoPay.checked;
      S.saveState(app.state);
    });
    const closeBtn = container.querySelector('#shoe-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => {
      liquidateShoe(app, false);
    });
    const sellBtn = container.querySelector('#shoe-sell-btn');
    if (sellBtn) sellBtn.addEventListener('click', () => sellStock(app));

    container.querySelectorAll('[data-shoe-infra]').forEach((b) => {
      b.addEventListener('click', () => buyInfra(app, b.getAttribute('data-shoe-infra')));
    });
    container.querySelectorAll('[data-shoe-space]').forEach((b) => {
      b.addEventListener('click', () => {
        const [tier, mode] = b.getAttribute('data-shoe-space').split(':');
        acquireSpace(app, Number(tier), mode);
      });
    });
    container.querySelectorAll('[data-shoe-machine]').forEach((b) => {
      b.addEventListener('click', () => {
        const [id, q] = b.getAttribute('data-shoe-machine').split(':');
        buyMachine(app, id, Number(q) || 1);
      });
    });
    container.querySelectorAll('[data-shoe-mach-custom]').forEach((b) => {
      b.addEventListener('click', () => {
        const f = ensureShoe(app.state);
        const id = b.getAttribute('data-shoe-mach-custom');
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
    const hireTypeSel = container.querySelector('#shoe-hire-type');
    if (hireTypeSel) hireTypeSel.addEventListener('change', (e) => {
      selectedStaffType = e.target.value;
      app.renderActiveView();
    });
    const hireLvSel = container.querySelector('#shoe-hire-level');
    if (hireLvSel) hireLvSel.addEventListener('change', (e) => {
      selectedStaffLevel = Number(e.target.value) || 1;
      app.renderActiveView();
    });
    const empsMore = container.querySelector('#shoe-emps-more');
    if (empsMore) empsMore.addEventListener('click', () => { employeesShowLimit += 40; app.renderActiveView(); });
    const unhireFreeShoe = container.querySelector('#shoe-unhire-free-btn');
    if (unhireFreeShoe) unhireFreeShoe.addEventListener('click', () => bulkUnhireFreeShoe(app));
    const hireBtn = container.querySelector('#shoe-hire-btn');
    if (hireBtn) hireBtn.addEventListener('click', () => hireEmployee(app, selectedStaffType, selectedStaffLevel));
    container.querySelectorAll('[data-shoe-fire]').forEach((b) => {
      b.addEventListener('click', () => {
        fireEmployee(app, b.getAttribute('data-shoe-fire'));
      });
    });
    container.querySelectorAll('[data-shoe-mat-buy]').forEach((b) => {
      b.addEventListener('click', () => {
        const [id, qty] = b.getAttribute('data-shoe-mat-buy').split(':');
        buyMaterial(app, id, Number(qty));
      });
    });
    container.querySelectorAll('[data-shoe-mat-sell]').forEach((b) => {
      b.addEventListener('click', () => {
        const [id, qty] = b.getAttribute('data-shoe-mat-sell').split(':');
        sellMaterial(app, id, qty === 'all' ? 'all' : Number(qty));
      });
    });
    const shoeLoanBtn = container.querySelector('#shoe-machine-loan-btn');
    if (shoeLoanBtn) shoeLoanBtn.addEventListener('click', () => {
      if (typeof app.showLoanModal === 'function') app.showLoanModal('machines');
    });
    container.querySelectorAll('[data-shoe-sell-slot]').forEach((b) => {
      b.addEventListener('click', () => sellMachineSlot(app, b.getAttribute('data-shoe-sell-slot')));
    });
    container.querySelectorAll('[data-shoe-sell-space]').forEach((b) => {
      b.addEventListener('click', () => sellSpaceCopy(app, Number(b.getAttribute('data-shoe-sell-space'))));
    });
    container.querySelectorAll('[data-shoe-end-rent-space]').forEach((b) => {
      b.addEventListener('click', () => endRentSpaceCopy(app, Number(b.getAttribute('data-shoe-end-rent-space'))));
    });
    container.querySelectorAll('[data-shoe-set-custom]').forEach((b) => {
      b.addEventListener('click', () => {
        const f = ensureShoe(app.state);
        const id = b.getAttribute('data-shoe-set-custom');
        const m = MATERIALS[id];
        if (!m) return;
        const maxAfford = Math.floor(app.state.cash / m.buyCost);
        openLiveQtyModal(`Custom ${m.name}`, m.buyCost, maxAfford, f.customMatQty || 250, (qty) => {
          f.customMatQty = qty;
          S.saveState(app.state);
          buyMaterial(app, id, qty);
        });
      });
    });
    container.querySelectorAll('[data-shoe-mat-use]').forEach((b) => {
      b.addEventListener('click', () => {
        const f = ensureShoe(app.state);
        f.activeMaterial = b.getAttribute('data-shoe-mat-use');
        app.renderActiveView();
      });
    });
  }

  function hasActiveWork(state) {
    if (!state || !state.shoeFactory) return false;
    const f = state.shoeFactory;
    const busy = Array.isArray(f.employees) && f.employees.some((e) => e.training);
    return busy || getRates(f).isRunning;
  }

  global.DTShoe = {
    SPACE_TIERS,
    MACHINES,
    MATERIALS,
    SKILLS,
    createDefaultShoeState,
    ensureShoe,
    getMachineCost,
    getEmployeeHireCost,
    getDailyElectricityCost,
    getTotalSpaceCapacity,
    getUsedSpaceUnits,
    getResaleValue,
    getLoanableMachineList,
    forceSellMachineForLoan,
    liquidateShoe,
    getSkillTrainSec,
    getRates,
    assignEmployeeToMachine,
    removeEmployeeFromMachine,
    repairMachineSlot,
    renewMachineSlot,
    payElectricityBill,
    tick,
    renderHtml,
    bindEvents,
    hasActiveWork
  };
})(window);

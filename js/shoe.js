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
  const MAX_DAILY_INCOME = 50000;
  const BASE_PAIR_SELL_PRICE = 180;
  const BASE_STAGE_SECS = {
    cutting: 120,   // 2 min
    stitching: 180, // 3 min
    soling: 120,    // 2 min
    finishing: 60   // 1 min
  };
  const TOTAL_BASE_SEC = 480; // 8 min total per pair

  const SPACE_TIERS = SPACE_NAMES.map((name, i) => {
    const tier = i + 1;
    const buyCost = Math.round(5000 * Math.pow(1.25, i));
    const rentPerPeriod = Math.round(buyCost * 0.25); // per 6 months (180 days)
    const maxMachines = Math.min(100, 4 + i * 3);
    const maxEmployees = Math.min(60, 2 + i * 2);
    return { tier, name, buyCost, rentPerPeriod, maxMachines, maxEmployees };
  });

  const INFRA_ITEMS = {
    electricity: { id: 'electricity', name: 'Electricity Line', cost: 1000, icon: 'zap' },
    wiring: { id: 'wiring', name: 'Basic Wiring', cost: 500, icon: 'cpu' }
  };

  // 4 Modular Machines (Next Cost = Base * 1.15^Owned)
  const MACHINES = {
    cutting: { id: 'cutting', name: 'Cutting Machine', desc: 'Prepares raw materials', baseCost: 2000, growth: 1.15, icon: 'scissors' },
    stitching: { id: 'stitching', name: 'Stitching Machine', desc: 'Creates shoe upper body', baseCost: 3500, growth: 1.15, icon: 'edit' },
    soling: { id: 'soling', name: 'Soling Machine', desc: 'Attaches soles', baseCost: 4000, growth: 1.15, icon: 'layers' },
    finishing: { id: 'finishing', name: 'Finishing Machine', desc: 'Polishing & packaging', baseCost: 2500, growth: 1.15, icon: 'sparkles' }
  };
  const MACHINE_ORDER = ['cutting', 'stitching', 'soling', 'finishing'];

  // 4 Raw Material Grades
  const MATERIALS = {
    basic: { id: 'basic', name: 'Basic', buyCost: 100, sellMult: 1, qualityLabel: '1× sell', accent: '#94a3b8' },
    standard: { id: 'standard', name: 'Standard', buyCost: 250, sellMult: 2.5, qualityLabel: '2.5× sell', accent: '#38bdf8' },
    premium: { id: 'premium', name: 'Premium', buyCost: 600, sellMult: 5, qualityLabel: '5× sell', accent: '#a78bfa' },
    luxury: { id: 'luxury', name: 'Luxury', buyCost: 1500, sellMult: 12, qualityLabel: '12× sell', accent: '#fbbf24' }
  };
  const MATERIAL_ORDER = ['basic', 'standard', 'premium', 'luxury'];

  // Employee Skills (Max Level 10 per skill, doubling training time per level)
  const SKILLS = {
    cutting: { id: 'cutting', name: 'Cutting', desc: 'Reduces waste', trainCost: 500 },
    stitching: { id: 'stitching', name: 'Stitching', desc: 'Increases speed', trainCost: 700 },
    soling: { id: 'soling', name: 'Soling', desc: 'Improves quality', trainCost: 600 },
    design: { id: 'design', name: 'Design', desc: 'Boosts sell price', trainCost: 1000 }
  };
  const SKILL_ORDER = ['cutting', 'stitching', 'soling', 'design'];
  const MAX_SKILL_LEVEL = 10;

  const EMPLOYEE_NAMES = [
    'Arjun', 'Kavita', 'Nikhil', 'Pooja', 'Rahul', 'Sneha', 'Manish', 'Divya',
    'Ramesh', 'Komal', 'Sagar', 'Nisha', 'Deepak', 'Asha', 'Vivek', 'Rekha'
  ];
  const EMPLOYEE_HIRE_COST = 120; // flat hire cost
  const EMPLOYEE_DAILY_SALARY = 200;
  const DAILY_ELEC_PER_MACHINE = 25;

  let activeTab = 'space'; // 'space' | 'machines' | 'materials' | 'employees'

  function createDefaultShoeState() {
    return {
      spaceTier: 0, // 0 = none, 1..25
      spaceMode: null, // 'rent' | 'buy' | null
      electricity: false,
      wiring: false,
      machines: { cutting: 0, stitching: 0, soling: 0, finishing: 0 },
      employees: [], // [{ id, name, skills: { cutting, stitching, soling, design }, training: { skill, endsAt } | null }]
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
    if (!Number.isFinite(Number(f.lastDailyDay))) f.lastDailyDay = 1;
    if (!Number.isFinite(Number(f.lastRentDay))) f.lastRentDay = 1;
    return f;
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

  function getMachineCost(id, owned) {
    const def = MACHINES[id];
    return Math.round(def.baseCost * Math.pow(def.growth, Math.max(0, owned || 0)));
  }

  function getEmployeeHireCost() {
    return EMPLOYEE_HIRE_COST;
  }

  function getSkillTrainCost(skillId) {
    return SKILLS[skillId] ? SKILLS[skillId].trainCost : 500;
  }

  function getSkillTrainSec(currentLv) {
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
    const totalMachines = getTotalMachines(f);
    const allTypes = hasAllMachineTypes(f);
    const activeEmployees = f.employees.filter((e) => !e.training);
    const mat = MATERIALS[f.activeMaterial] || MATERIALS.basic;

    const checks = {
      space: Boolean(space),
      electricity: Boolean(f.electricity),
      wiring: Boolean(f.wiring),
      machines: allTypes,
      employees: activeEmployees.length > 0,
      materials: (f.materials[mat.id] || 0) >= 1
    };

    const avgSkill = (key) => {
      if (f.employees.length === 0) return 1;
      const list = key === 'stitching' ? activeEmployees : f.employees;
      if (list.length === 0) return 1;
      return list.reduce((sum, e) => sum + ((e.skills && e.skills[key]) || 1), 0) / list.length;
    };

    const cutLv = avgSkill('cutting');
    const stitchLv = avgSkill('stitching');
    const solingLv = avgSkill('soling');
    const designLv = avgSkill('design');

    // Production time = Base Time / (Effective Machine Count * Employee Skill Multiplier)
    const minStageCount = Math.max(1, Math.min(...MACHINE_ORDER.map((id) => f.machines[id] || 0)));
    const extraMachines = Math.max(0, totalMachines - minStageCount * 4);
    const effectiveMachines = Math.max(1, minStageCount + extraMachines * 0.25);
    const skillSpeedMult = 1 + (stitchLv - 1) * 0.15;
    const prodTimeSec = allTypes && activeEmployees.length > 0
      ? Math.max(12, Math.round(TOTAL_BASE_SEC / (effectiveMachines * skillSpeedMult)))
      : TOTAL_BASE_SEC;

    // Cutting skill reduces raw material waste (up to 35% refund/efficiency chance)
    const wasteSavePct = Math.min(35, Math.round((cutLv - 1) * 3.8));
    // Soling improves quality multiplier, Design boosts sell price
    const qualityMult = 1 + (solingLv - 1) * 0.05;
    const designMult = 1 + (designLv - 1) * 0.08;
    const rawSellPrice = Math.round(BASE_PAIR_SELL_PRICE * mat.sellMult * qualityMult * designMult);
    const unitSellPrice = Math.max(1, Math.min(MAX_DAILY_INCOME, rawSellPrice));

    const dailySalary = f.employees.length * EMPLOYEE_DAILY_SALARY;
    const dailyElectricity = f.electricity ? totalMachines * DAILY_ELEC_PER_MACHINE : 0;
    const dailyOperatingCost = dailySalary + dailyElectricity;

    const isRunning = Object.values(checks).every(Boolean);
    const stageInfo = getStageInfo(f.progressSec || 0, prodTimeSec);

    return {
      space,
      mat,
      checks,
      isRunning,
      totalMachines,
      activeEmployees: activeEmployees.length,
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
    const amt = C.roundMoney(amount);
    if (amt <= 0) return;
    // Cap daily revenue cleanly at Tier 25 max daily income ($50,000)
    const allowed = Math.max(0, MAX_DAILY_INCOME - (f.dailyRevenue || 0));
    const finalAmt = Math.min(amt, allowed);
    if (finalAmt <= 0) return;
    state.cash = C.roundMoney(state.cash + finalAmt);
    state.lifetimeEarnings = C.roundMoney(state.lifetimeEarnings + finalAmt);
    f.totalRevenue = C.roundMoney((f.totalRevenue || 0) + finalAmt);
    f.dailyRevenue = C.roundMoney((f.dailyRevenue || 0) + finalAmt);
    S.addLedgerEntry(state, 'task', title, detail || 'Shoe Company sale', finalAmt);
  }

  function tick(app, dtSec) {
    const f = ensureShoe(app.state);
    const now = Date.now();
    let changed = false;

    // 1. Finish completed employee trainings
    f.employees.forEach((e) => {
      if (e.training && now >= e.training.endsAt) {
        const sk = e.training.skill;
        e.skills[sk] = Math.min(MAX_SKILL_LEVEL, (e.skills[sk] || 1) + 1);
        e.training = null;
        changed = true;
        U.showToast('Training Done', `${e.name} · ${SKILLS[sk].name} Lv ${e.skills[sk]}`, 'success');
      }
    });

    const clock = app.state.account ? C.getGameClock(app.state.account.createdAt) : { day: 1 };

    // 2. Daily reset + daily electricity & salaries (10 real min = 1 game day)
    if (clock.day > f.lastDailyDay) {
      const daysPassed = Math.min(30, clock.day - f.lastDailyDay);
      f.lastDailyDay = clock.day;
      f.dailyRevenue = 0;
      f.dailyExpenses = 0;
      const r0 = getRates(f);
      const totalDailyCost = r0.dailyOperatingCost * daysPassed;
      if (totalDailyCost > 0) {
        const paid = Math.min(app.state.cash, totalDailyCost);
        if (paid > 0) {
          app.state.cash = C.roundMoney(app.state.cash - paid);
          f.totalExpenses = C.roundMoney((f.totalExpenses || 0) + paid);
          f.dailyExpenses = C.roundMoney((f.dailyExpenses || 0) + paid);
          S.addLedgerEntry(app.state, 'upgrade', 'Shoe Daily Costs', `Salaries & power (${daysPassed}d)`, -paid);
        }
        changed = true;
      }
    }

    // 3. 6-month rent billing (every 180 game days)
    if (f.spaceMode === 'rent' && f.spaceTier > 0 && clock.day >= f.lastRentDay + BILLING_PERIOD_DAYS) {
      const space = getSpaceDef(f);
      f.lastRentDay = clock.day;
      if (space && app.state.cash >= space.rentPerPeriod) {
        spend(app.state, f, space.rentPerPeriod, 'Shoe Space Rent', `6-month · Tier ${space.tier}`);
        changed = true;
      }
    }

    // 4. 4-Stage Production Loop
    const r = getRates(f);
    if (!r.isRunning) return changed;

    f.progressSec = (Number(f.progressSec) || 0) + Math.max(0, dtSec);
    if (f.progressSec >= r.prodTimeSec) {
      f.progressSec -= r.prodTimeSec;
      const mat = r.mat;
      if ((f.materials[mat.id] || 0) >= 1) {
        // Cutting skill chance to save raw material
        const saved = Math.random() * 100 < r.wasteSavePct;
        if (!saved) f.materials[mat.id] -= 1;

        f.totalProduced = (f.totalProduced || 0) + 1;
        if (f.autoSell) {
          earn(app.state, f, r.unitSellPrice, 'Shoe Sold', `1 pair ${mat.name}`);
          f.totalSold = (f.totalSold || 0) + 1;
        } else {
          f.shoeStock = (f.shoeStock || 0) + 1;
          f.shoeValue = C.roundMoney((f.shoeValue || 0) + r.unitSellPrice);
        }
        changed = true;
      }
    }
    return changed;
  }

  function acquireSpace(app, tier, mode) {
    const f = ensureShoe(app.state);
    const def = SPACE_TIERS[tier - 1];
    if (!def) return;
    if (f.spaceTier > tier) return;
    if (f.spaceTier === tier && f.spaceMode === 'buy') return;
    if (f.spaceTier === tier && f.spaceMode === mode) return;

    const cost = mode === 'buy' ? def.buyCost : def.rentPerPeriod;
    const label = mode === 'buy' ? `Buy Shoe Space T${tier}` : `Rent Shoe Space T${tier}`;
    if (!spend(app.state, f, cost, label, def.name)) return;
    f.spaceTier = tier;
    f.spaceMode = mode;
    if (mode === 'rent' && app.state.account) {
      f.lastRentDay = C.getGameClock(app.state.account.createdAt).day;
    }
    U.playSound('success');
    U.showToast(mode === 'buy' ? 'Space Bought' : 'Space Rented', `Tier ${tier} · ${def.name}`, 'success');
    app.onStateChanged();
  }

  function buyInfra(app, infraId) {
    const f = ensureShoe(app.state);
    const def = INFRA_ITEMS[infraId];
    if (!def || f[infraId]) return;
    if (!spend(app.state, f, def.cost, def.name, 'Shoe setup')) return;
    f[infraId] = true;
    U.playSound('success');
    U.showToast('Setup Done', def.name, 'success');
    app.onStateChanged();
  }

  function buyMachine(app, machineId) {
    const f = ensureShoe(app.state);
    const space = getSpaceDef(f);
    if (!space) {
      U.showToast('No Space', 'Rent or buy space first', 'warning');
      return;
    }
    if (getTotalMachines(f) >= space.maxMachines) {
      U.showToast('Space Full', `Max ${space.maxMachines} machines`, 'warning');
      return;
    }
    const owned = f.machines[machineId] || 0;
    const cost = getMachineCost(machineId, owned);
    const def = MACHINES[machineId];
    if (!spend(app.state, f, cost, `Buy ${def.name}`, `#${owned + 1}`)) return;
    f.machines[machineId] = owned + 1;
    U.playSound('success');
    U.showToast('Machine Added', `${def.name} #${owned + 1}`, 'success');
    app.onStateChanged();
  }

  function hireEmployee(app) {
    const f = ensureShoe(app.state);
    const space = getSpaceDef(f);
    if (!space) {
      U.showToast('No Space', 'Rent or buy space first', 'warning');
      return;
    }
    if (f.employees.length >= space.maxEmployees) {
      U.showToast('Space Full', `Max ${space.maxEmployees} employees`, 'warning');
      return;
    }
    const cost = getEmployeeHireCost();
    const idx = f.employees.length;
    const name = EMPLOYEE_NAMES[idx % EMPLOYEE_NAMES.length] + (idx >= EMPLOYEE_NAMES.length ? ` ${idx + 1}` : '');
    if (!spend(app.state, f, cost, `Hired ${name}`, `Salary $${EMPLOYEE_DAILY_SALARY}/day`)) return;
    f.employees.push({
      id: 'emp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      skills: { cutting: 1, stitching: 1, soling: 1, design: 1 },
      training: null
    });
    U.playSound('success');
    U.showToast('Hired', name, 'success');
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

  function renderHeaderSummary(f, r) {
    const dailyProfit = C.roundMoney((f.dailyRevenue || 0) - (f.dailyExpenses || 0));
    const chips = [
      { label: 'Space', ok: r.checks.space, tab: 'space' },
      { label: 'Power', ok: r.checks.electricity && r.checks.wiring, tab: 'space' },
      { label: '4 Machines', ok: r.checks.machines, tab: 'machines' },
      { label: 'Staff', ok: r.checks.employees, tab: 'employees' },
      { label: 'Material', ok: r.checks.materials, tab: 'materials' }
    ].map((c) => `
      <button type="button" class="tag ${c.ok ? 'tag-green' : 'tag-amber'}" data-shoe-tab="${c.tab}" style="cursor:pointer;">
        ${c.ok ? '✓' : '•'} ${c.label}
      </button>
    `).join('');

    return `
      <div class="card stack-md" style="padding:14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;">
            <strong style="font-size:16px;">Shoe Making Company</strong>
            <span class="tag ${r.isRunning ? 'tag-green' : 'tag-amber'}">${r.isRunning ? r.stageInfo.stage : 'Idle'}</span>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;">
            <input type="checkbox" id="shoe-autosell" ${f.autoSell ? 'checked' : ''} />
            Auto-Sell
          </label>
        </div>

        <div class="progress-track" style="height:10px;">
          <div class="progress-fill" style="width:${r.isRunning ? r.stageInfo.pct : 0}%;transition:width 0.3s ease;"></div>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-secondary);" class="tabular">
          <span>${r.stageInfo.stage} · ${r.stageInfo.pct}% (${formatTrainTime(r.prodTimeSec)}/pair)</span>
          <span>Pair: ${U.formatMoney(r.unitSellPrice)}</span>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;">${chips}</div>

        <div class="grid-3" style="gap:8px;">
          <div style="padding:8px 10px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--border-subtle);">
            <div style="font-size:10px;color:var(--text-muted);text-transform:uppercase;">Daily Rev</div>
            <div class="tabular" style="font-size:15px;font-weight:800;color:var(--accent-green);">${U.formatMoney(f.dailyRevenue || 0)}</div>
          </div>
          <div style="padding:8px 10px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--border-subtle);">
            <div style="font-size:10px;color:var(--text-muted);text-transform:uppercase;">Daily Exp</div>
            <div class="tabular" style="font-size:15px;font-weight:800;color:var(--text-primary);">${U.formatMoney(f.dailyExpenses || 0)}</div>
          </div>
          <div style="padding:8px 10px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--border-subtle);">
            <div style="font-size:10px;color:var(--text-muted);text-transform:uppercase;">Daily P/L</div>
            <div class="tabular" style="font-size:15px;font-weight:800;color:${dailyProfit >= 0 ? 'var(--accent-green)' : '#f87171'};">${U.formatMoney(dailyProfit)}</div>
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

  function renderSpace(state, f) {
    const infraHtml = Object.values(INFRA_ITEMS).map((item) => {
      const done = Boolean(f[item.id]);
      return `
        <div class="card" style="padding:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="kpi-icon ${done ? 'green' : 'amber'}" style="width:32px;height:32px;">${U.icon(item.icon)}</span>
            <div>
              <strong style="font-size:13px;">${item.name}</strong>
              <div style="font-size:11px;color:var(--text-muted);">${done ? 'Installed' : U.formatMoney(item.cost)}</div>
            </div>
          </div>
          ${done
            ? `<span class="tag tag-green">Done</span>`
            : `<button type="button" class="btn btn-sm btn-primary" data-shoe-infra="${item.id}" ${state.cash < item.cost ? 'disabled' : ''}>Setup</button>`
          }
        </div>
      `;
    }).join('');

    const tiersHtml = SPACE_TIERS.map((t) => {
      const isCurrent = f.spaceTier === t.tier;
      const isLower = f.spaceTier > t.tier;
      const isOwned = isCurrent && f.spaceMode === 'buy';
      return `
        <div class="card" style="padding:12px;${isCurrent ? 'border-color:rgba(16,185,129,0.5);' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
            <strong style="font-size:13px;">T${t.tier} · ${t.name}</strong>
            ${isCurrent ? `<span class="tag tag-green">${f.spaceMode === 'buy' ? 'Owned' : 'Rented'}</span>` : `<span class="tag tag-muted">${t.maxMachines}M / ${t.maxEmployees}E</span>`}
          </div>
          ${isLower || isOwned
            ? `<span class="text-muted" style="font-size:11px;">${isOwned ? 'Owned' : 'Unlocked'}</span>`
            : `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-secondary" data-shoe-space="${t.tier}:rent" ${state.cash < t.rentPerPeriod || (isCurrent && f.spaceMode === 'rent') ? 'disabled' : ''} style="flex:1;">
                  Rent ${U.formatMoney(t.rentPerPeriod)}/6m
                </button>
                <button type="button" class="btn btn-sm btn-primary" data-shoe-space="${t.tier}:buy" ${state.cash < t.buyCost ? 'disabled' : ''} style="flex:1;">
                  Buy ${U.formatMoney(t.buyCost)}
                </button>
              </div>`
          }
        </div>
      `;
    }).join('');

    return `
      <div class="stack-md">
        <div class="grid-2">${infraHtml}</div>
        <div class="grid-2">${tiersHtml}</div>
      </div>
    `;
  }

  function renderMachines(state, f, r) {
    const maxM = r.space ? r.space.maxMachines : 0;
    const cards = MACHINE_ORDER.map((id) => {
      const m = MACHINES[id];
      const owned = f.machines[id] || 0;
      const cost = getMachineCost(id, owned);
      const canBuy = r.space && r.totalMachines < maxM && state.cash >= cost;
      return `
        <div class="card stack-md" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${m.name}</strong>
              <div style="font-size:12px;color:var(--text-secondary);">${m.desc}</div>
            </div>
            <span class="tag tag-blue tabular">×${owned}</span>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-shoe-machine="${id}" ${canBuy ? '' : 'disabled'}>
            Buy · ${U.formatMoney(cost)}
          </button>
        </div>
      `;
    }).join('');

    return `
      <div class="stack-md">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <span class="tag tag-muted tabular">Machines: ${r.totalMachines} / ${maxM}</span>
          <span class="tag tag-amber tabular">Power: ${U.formatMoney(r.dailyElectricity)}/day</span>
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
      return `
        <div class="card stack-md" style="padding:14px;${active ? 'border-color:' + m.accent + ';' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${m.name}</strong>
              <div style="font-size:12px;color:var(--text-secondary);">${m.qualityLabel} · ${U.formatMoney(m.buyCost)}/unit</div>
            </div>
            <span class="tag ${active ? 'tag-green' : 'tag-muted'} tabular">${stock}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-mat-buy="${id}:1" ${state.cash < m.buyCost ? 'disabled' : ''}>+1</button>
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-mat-buy="${id}:10" ${state.cash < m.buyCost * 10 ? 'disabled' : ''}>+10</button>
            <button type="button" class="btn btn-sm btn-secondary" data-shoe-mat-buy="${id}:50" ${state.cash < m.buyCost * 50 ? 'disabled' : ''}>+50</button>
            ${!active ? `<button type="button" class="btn btn-sm btn-primary" data-shoe-mat-use="${id}">Use</button>` : `<span class="tag tag-green">Active</span>`}
          </div>
        </div>
      `;
    }).join('');
    return `<div class="grid-2">${cards}</div>`;
  }

  function renderEmployees(state, f, r) {
    const maxE = r.space ? r.space.maxEmployees : 0;
    const hireCost = getEmployeeHireCost();
    const canHire = r.space && f.employees.length < maxE && state.cash >= hireCost;
    const now = Date.now();

    const listHtml = f.employees.length === 0
      ? `<div class="card empty-state">No craftsmen hired yet.</div>`
      : f.employees.map((e) => {
          const busy = Boolean(e.training);
          const leftSec = busy ? Math.max(1, Math.ceil((e.training.endsAt - now) / 1000)) : 0;
          const skillBtns = SKILL_ORDER.map((skId) => {
            const sk = SKILLS[skId];
            const lv = (e.skills && e.skills[skId]) || 1;
            const cost = sk.trainCost;
            const sec = getSkillTrainSec(lv);
            const dis = busy || lv >= MAX_SKILL_LEVEL || state.cash < cost;
            return `
              <button type="button" class="btn btn-sm btn-secondary" data-shoe-train="${e.id}:${skId}" ${dis ? 'disabled' : ''} style="flex:1 1 46%;font-size:11px;padding:6px 8px;">
                ${sk.name} Lv${lv} ${lv < MAX_SKILL_LEVEL ? `· ${U.formatMoney(cost)} · ${formatTrainTime(sec)}` : '· MAX'}
              </button>
            `;
          }).join('');
          return `
            <div class="card stack-md" style="padding:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>${U.escapeHtml(e.name)}</strong>
                ${busy ? `<span class="tag tag-amber tabular">${SKILLS[e.training.skill].name} ${formatTrainTime(leftSec)}</span>` : `<span class="tag tag-green">Active</span>`}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">${skillBtns}</div>
            </div>
          `;
        }).join('');

    return `
      <div class="stack-md">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="tag tag-muted tabular">Staff: ${f.employees.length} / ${maxE} · Salary ${U.formatMoney(EMPLOYEE_DAILY_SALARY)}/day</span>
          <button type="button" class="btn btn-primary btn-sm" id="shoe-hire-btn" ${canHire ? '' : 'disabled'}>
            Hire · ${U.formatMoney(hireCost)}
          </button>
        </div>
        <div class="grid-2">${listHtml}</div>
      </div>
    `;
  }

  function renderHtml(app) {
    const f = ensureShoe(app.state);
    const r = getRates(f);
    const tabs = [
      { id: 'space', label: 'Space' },
      { id: 'machines', label: 'Machinery' },
      { id: 'materials', label: 'Raw Materials' },
      { id: 'employees', label: 'Employees' }
    ];
    let body = '';
    if (activeTab === 'space') body = renderSpace(app.state, f);
    else if (activeTab === 'machines') body = renderMachines(app.state, f, r);
    else if (activeTab === 'materials') body = renderMaterials(app.state, f);
    else if (activeTab === 'employees') body = renderEmployees(app.state, f, r);

    return `
      <div class="stack-md">
        ${renderHeaderSummary(f, r)}
        <div class="filter-bar">
          ${tabs.map((t) => `<button type="button" class="filter-pill ${activeTab === t.id ? 'active' : ''}" data-shoe-tab="${t.id}">${t.label}</button>`).join('')}
        </div>
        ${body}
      </div>
    `;
  }

  function bindEvents(container, app) {
    container.querySelectorAll('[data-shoe-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.getAttribute('data-shoe-tab');
        app.renderActiveView();
      });
    });
    const auto = container.querySelector('#shoe-autosell');
    if (auto) auto.addEventListener('change', () => {
      const f = ensureShoe(app.state);
      f.autoSell = auto.checked;
      S.saveState(app.state);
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
      b.addEventListener('click', () => buyMachine(app, b.getAttribute('data-shoe-machine')));
    });
    const hireBtn = container.querySelector('#shoe-hire-btn');
    if (hireBtn) hireBtn.addEventListener('click', () => hireEmployee(app));
    container.querySelectorAll('[data-shoe-train]').forEach((b) => {
      b.addEventListener('click', () => {
        const [empId, skId] = b.getAttribute('data-shoe-train').split(':');
        trainEmployee(app, empId, skId);
      });
    });
    container.querySelectorAll('[data-shoe-mat-buy]').forEach((b) => {
      b.addEventListener('click', () => {
        const [id, qty] = b.getAttribute('data-shoe-mat-buy').split(':');
        buyMaterial(app, id, Number(qty));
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
    getSkillTrainSec,
    getRates,
    tick,
    renderHtml,
    bindEvents,
    hasActiveWork
  };
})(window);

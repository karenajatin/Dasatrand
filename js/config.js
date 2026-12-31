/* ==========================================================================
   DASATREND — Game Configuration & Task Economy
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_KEY = 'dasatrend_save_v3';
  const LEGACY_STORAGE_KEYS = ['dasatrend_save_v2', 'dasatrend_save_v1', 'digital_tycoon_save_v1'];
  const SAVE_VERSION = 3;

  // Exact upgrade cost ladder for all 4 task departments (Lv 0 -> Lv 9 max)
  const TASK_UPGRADE_COSTS = [50, 200, 800, 2000, 10000, 50000, 200000, 1000000, 5000000];

  // Exact order: 1. Word Typing, 2. Quick Math, 3. Memory Test, 4. CAPTCHA
  const TASK_ORDER = ['puzzle', 'math', 'memory', 'captcha'];

  const TASK_DEPARTMENTS = {
    puzzle: {
      id: 'puzzle',
      name: 'Word Typing',
      deptName: 'Typing Desk',
      shortDesc: 'Paragraph · Exact case',
      upgradeDesc: '2× per level',
      icon: 'edit',
      accent: '#f59e0b',
      baseReward: 1.00,
      rewardGrowth: 2.0,
      upgradeCosts: TASK_UPGRADE_COSTS,
      maxLevel: TASK_UPGRADE_COSTS.length,
      estTime: 'Continuous'
    },
    math: {
      id: 'math',
      name: 'Quick Math',
      deptName: 'Arithmetic',
      shortDesc: '+, −, × problems',
      upgradeDesc: '2× per level',
      icon: 'calculator',
      accent: '#10b981',
      baseReward: 2.00,
      rewardGrowth: 2.0,
      upgradeCosts: TASK_UPGRADE_COSTS,
      maxLevel: TASK_UPGRADE_COSTS.length,
      estTime: '5-10s'
    },
    memory: {
      id: 'memory',
      name: 'Memory Test',
      deptName: 'Recall Matrix',
      shortDesc: 'Digit recall',
      upgradeDesc: '2× per level',
      icon: 'brain',
      accent: '#a78bfa',
      baseReward: 2.00,
      rewardGrowth: 2.0,
      upgradeCosts: TASK_UPGRADE_COSTS,
      maxLevel: TASK_UPGRADE_COSTS.length,
      estTime: '10-15s'
    },
    captcha: {
      id: 'captcha',
      name: 'CAPTCHA Challenge',
      deptName: 'Verification',
      shortDesc: 'Security code',
      upgradeDesc: '2× per level',
      icon: 'shield',
      accent: '#38bdf8',
      baseReward: 2.00,
      rewardGrowth: 2.0,
      upgradeCosts: TASK_UPGRADE_COSTS,
      maxLevel: TASK_UPGRADE_COSTS.length,
      estTime: '8-12s'
    }
  };

  const MILESTONES = [
    { id: 'first_dollar', label: 'First Dollar', desc: '1 task', target: 1, type: 'tasks' },
    { id: 'earn_25', label: 'Starter Cash', desc: '$25 earned', target: 25, type: 'lifetime' },
    { id: 'first_upgrade', label: 'First Upgrade', desc: '1 upgrade', target: 1, type: 'upgrades' },
    { id: 'earn_150', label: 'Growing', desc: '$150 earned', target: 150, type: 'lifetime' },
    { id: 'upgrades_4', label: 'Scaled Up', desc: '4 upgrades', target: 4, type: 'upgrades' },
    { id: 'earn_1000', label: 'Four Figures', desc: '$1K earned', target: 1000, type: 'lifetime' },
    { id: 'tasks_100', label: 'Speed Worker', desc: '100 tasks', target: 100, type: 'tasks' },
    { id: 'earn_5000', label: 'Rising Founder', desc: '$5K earned', target: 5000, type: 'lifetime' }
  ];

  function roundMoney(value) {
    if (global.DTMath && global.DTMath.core) return global.DTMath.core.roundMoney(value);
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num);
  }

  function getTaskReward(taskId, level) {
    const def = TASK_DEPARTMENTS[taskId];
    if (!def) return 0;
    const lv = Math.max(0, Math.min(def.maxLevel, Math.floor(Number(level) || 0)));
    const mult = (global.DTMath && global.DTMath.core)
      ? global.DTMath.core.powCached(def.rewardGrowth, lv)
      : Math.pow(def.rewardGrowth, lv);
    return roundMoney(def.baseReward * mult);
  }

  function getTaskUpgradeCost(taskId, currentLevel) {
    const def = TASK_DEPARTMENTS[taskId];
    if (!def) return Infinity;
    const lv = Math.max(0, Math.floor(Number(currentLevel) || 0));
    if (lv >= def.maxLevel) return null;
    return def.upgradeCosts[lv] ?? null;
  }

  // Automatic player level progression: Lv 1 at $100, Lv 2 at $200, Lv 3 at $400 (x2 each level)
  function getPlayerLevelInfo(lifetimeEarnings) {
    if (global.DTMath && global.DTMath.core) {
      return global.DTMath.core.getPlayerLevelInfo(lifetimeEarnings);
    }
    const earned = Math.max(0, Number(lifetimeEarnings) || 0);
    let level = 0;
    if (earned >= 100) {
      level = Math.floor(Math.log2(earned / 100)) + 1;
      while (earned >= 100 * Math.pow(2, level)) level += 1;
      while (level > 0 && earned < 100 * Math.pow(2, level - 1)) level -= 1;
    }
    const currentThreshold = level === 0 ? 0 : 100 * Math.pow(2, level - 1);
    const nextThreshold = level === 0 ? 100 : currentThreshold * 2;
    const span = Math.max(1, nextThreshold - currentThreshold);
    const rawPct = ((earned - currentThreshold) / span) * 100;
    const progressPct = Math.max(0, Math.min(99.9, Math.floor(rawPct * 10) / 10));
    return {
      level,
      currentThreshold,
      nextLevel: level + 1,
      nextThreshold,
      remaining: roundMoney(Math.max(0, nextThreshold - earned)),
      progressPct
    };
  }

  // Time factor: 10 real minutes = 1 game day (always running since account creation)
  const MS_PER_GAME_DAY = 10 * 60 * 1000;

  const COUNTRIES = [
    'India',
    'United States',
    'United Kingdom',
    'Canada',
    'Australia',
    'United Arab Emirates',
    'Singapore',
    'Germany',
    'France',
    'Japan',
    'South Korea',
    'Brazil',
    'South Africa',
    'Other'
  ];

  function getGameClock(accountCreatedAt) {
    const start = Number(accountCreatedAt);
    if (!Number.isFinite(start) || start <= 0) {
      return { day: 1, elapsedDays: 0, dayProgressPct: 0, nextDayInSec: 600 };
    }
    const elapsedMs = Math.max(0, Date.now() - start);
    const completedDays = Math.floor(elapsedMs / MS_PER_GAME_DAY);
    const msIntoDay = elapsedMs % MS_PER_GAME_DAY;
    return {
      day: completedDays + 1,
      elapsedDays: completedDays,
      dayProgressPct: Math.round((msIntoDay / MS_PER_GAME_DAY) * 100),
      nextDayInSec: Math.ceil((MS_PER_GAME_DAY - msIntoDay) / 1000)
    };
  }

  function formatGameDate(dayNumber) {
    const d = Math.max(1, Math.floor(Number(dayNumber) || 1));
    const zeroIdx = d - 1;
    const years = Math.floor(zeroIdx / 360);
    const months = Math.floor((zeroIdx % 360) / 30) + 1;
    const days = (zeroIdx % 30) + 1;
    if (years > 0) return `Y${years} M${months} D${days}`;
    if (months > 1) return `M${months} D${days}`;
    return `Day ${days}`;
  }

  global.DTConfig = {
    STORAGE_KEY,
    LEGACY_STORAGE_KEYS,
    SAVE_VERSION,
    MS_PER_GAME_DAY,
    COUNTRIES,
    TASK_UPGRADE_COSTS,
    TASK_ORDER,
    TASK_DEPARTMENTS,
    MILESTONES,
    roundMoney,
    getTaskReward,
    getTaskUpgradeCost,
    getPlayerLevelInfo,
    getGameClock,
    formatGameDate
  };
})(window);

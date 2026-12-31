/* ==========================================================================
   DASATREND — Real Estate Module
   1,000 Slots (300 India · 700 Global) · 12 Types · $100K to $100Q
   No automatic rent · +4%/game-month appreciation · Optional 5% random lease
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;
  const D = global.DTRealEstateData;

  const PAGE_SIZE = 10;          // 10 properties per set
  const INITIAL_IMAGE_LOAD = 5;  // Load only the first 5 images initially
  const SCROLL_LOAD_GAP = 3;     // Keep a 3-image lookahead buffer while scrolling

  const MAX_PROPERTY_LEVEL = 5;
  const UPGRADE_RENT_BONUS = 0.25;
  const GAME_DAYS_PER_MONTH = 30;
  const MONTHLY_APPRECIATION_RATE = 0.04; // +4% per game month after purchase
  const RENT_CHANCE = 0.05;               // 5% chance per game day to get a tenant
  const RENT_VALUE_RATE = 0.05;           // 5% of current appreciated property value per day (paid in REM)
  const MIN_LEASE_DAYS = 2;               // balanced range around 5.0-day average (e.g. 3, 4, 8 => avg 5)
  const MAX_LEASE_DAYS = 8;
  const TARGET_AVG_LEASE_DAYS = 5;

  const loadedImageUrls = new Set();
  let scrollObserver = null;
  let currentMaxUnlockedIdx = INITIAL_IMAGE_LOAD - 1;
  let currentPageKey = '';
  let lastSlideDir = ''; // 'next' | 'prev' | ''

  const TOP_INDIA_STATES = [
    'Gujarat',
    'Maharashtra',
    'Rajasthan',
    'Tamil Nadu',
    'Karnataka',
    'Kerala',
    'Uttar Pradesh',
    'Uttarakhand',
    'West Bengal',
    'Himachal Pradesh'
  ];

  const TOP_GLOBAL_COUNTRIES = [
    'USA',
    'France',
    'Italy',
    'Switzerland',
    'Canada',
    'Spain',
    'Japan',
    'Australia',
    'Germany',
    'UK',
    'Greece',
    'Thailand'
  ];

  const TOP_INDIA_STATE_SET = new Set(TOP_INDIA_STATES);
  const TOP_GLOBAL_COUNTRY_SET = new Set(TOP_GLOBAL_COUNTRIES);

  const SORT_OPTIONS = [
    { id: 'price_asc', label: 'Price ↑' },
    { id: 'price_desc', label: 'Price ↓' },
    { id: 'sqft_desc', label: 'Area ↓' },
    { id: 'slot_asc', label: 'Slot #' }
  ];

  const OWNED_SORT_OPTIONS = [
    { id: 'value_desc', label: 'Value ↓' },
    { id: 'value_asc', label: 'Value ↑' },
    { id: 'profit_desc', label: 'Profit ↓' },
    { id: 'rent_desc', label: 'Rent ↓' },
    { id: 'level_desc', label: 'Level ↓' },
    { id: 'slot_asc', label: 'Slot #' }
  ];

  const ui = {
    section: 'map', // 'map' | 'explore' | 'my'
    tab: 'all', // 'all' | 'rare' | 'vip' | 'india' | 'state:<name>' | 'state:__other__' | 'country:<name>' | 'country:__other__'
    search: '',
    category: 'all',
    sort: 'price_asc',
    page: 1,
    ownedTab: 'all', // 'all' | 'rented' | 'listed' | 'vacant' | 'rare' | 'vip' | 'india' | 'global'
    ownedSearch: '',
    ownedCategory: 'all',
    ownedSort: 'value_desc',
    ownedPage: 1
  };

  function getCurrentGameDay(state) {
    if (state && state.account && state.account.createdAt) {
      return C.getGameClock(state.account.createdAt).day;
    }
    return 1;
  }

  function isRareProperty(prop) {
    return Boolean(prop && prop.tier === 'rare');
  }

  function formatPropertyMoney(prop, value, showSign) {
    return isRareProperty(prop) ? U.formatRem(value, showSign) : U.formatSmartMoney(value, showSign);
  }

  function getPropertyBalance(state, prop) {
    return isRareProperty(prop) ? Number(state.rem) || 0 : Number(state.cash) || 0;
  }

  function ensureRealEstate(state) {
    if (!Number.isFinite(Number(state.rem)) || Number(state.rem) < 0) {
      state.rem = 0;
    }
    if (!state.realEstate || typeof state.realEstate !== 'object') {
      state.realEstate = {
        owned: {},
        totalRentCollected: 0,
        totalRemCollected: 0,
        totalInvested: 0,
        leaseCount: 0,
        leaseTotalDays: 0
      };
    }
    if (!state.realEstate.owned || typeof state.realEstate.owned !== 'object') {
      state.realEstate.owned = {};
    }
    if (!Number.isFinite(Number(state.realEstate.totalRentCollected))) {
      state.realEstate.totalRentCollected = 0;
    }
    if (!Number.isFinite(Number(state.realEstate.totalRemCollected))) {
      state.realEstate.totalRemCollected = 0;
    }
    if (!Number.isFinite(Number(state.realEstate.totalInvested))) {
      state.realEstate.totalInvested = 0;
    }
    if (!Number.isFinite(Number(state.realEstate.leaseCount)) || state.realEstate.leaseCount < 0) {
      state.realEstate.leaseCount = 0;
    }
    if (!Number.isFinite(Number(state.realEstate.leaseTotalDays)) || state.realEstate.leaseTotalDays < 0) {
      state.realEstate.leaseTotalDays = 0;
    }
    return state.realEstate;
  }

  function getLevelMultiplier(level) {
    const lv = Math.max(1, Math.min(MAX_PROPERTY_LEVEL, Number(level) || 1));
    return 1 + (lv - 1) * UPGRADE_RENT_BONUS;
  }

  // Rent = 5% of current appreciated value per day (paid in REM)
  function getEffectiveLeaseRentPerDay(prop, ownedEntry, currentDay) {
    const day = Number.isFinite(Number(currentDay)) ? Number(currentDay) : 1;
    const appInfo = getAppreciationInfo(prop, ownedEntry, day);
    return Math.max(1, Math.round(appInfo.currentValue * RENT_VALUE_RATE));
  }

  function getUpgradeCost(prop, ownedEntry) {
    const lv = ownedEntry ? ownedEntry.level || 1 : 1;
    if (lv >= MAX_PROPERTY_LEVEL) return null;
    const base = getBasePrice(prop, ownedEntry);
    return Math.round(base * (0.35 * lv));
  }

  function getBasePrice(prop, ownedEntry) {
    const bought = ownedEntry && Number(ownedEntry.boughtPrice) > 0 ? Number(ownedEntry.boughtPrice) : prop.price;
    return bought;
  }

  function getInvestedTotal(prop, ownedEntry) {
    if (!ownedEntry) return prop.price;
    if (Number(ownedEntry.upgradeSpent) > 0) {
      return getBasePrice(prop, ownedEntry) + Number(ownedEntry.upgradeSpent);
    }
    const lv = Math.max(1, Number(ownedEntry.level) || 1);
    if (global.DTMath && global.DTMath.realestate) {
      return global.DTMath.realestate.investedTotal(getBasePrice(prop, ownedEntry), lv);
    }
    let total = getBasePrice(prop, ownedEntry);
    for (let i = 1; i < lv; i++) {
      total += Math.round(getBasePrice(prop, ownedEntry) * (0.35 * i));
    }
    return total;
  }

  function getAppreciationInfo(prop, ownedEntry, currentDay) {
    const baseInvested = getInvestedTotal(prop, ownedEntry);
    if (!ownedEntry) {
      return {
        baseInvested: prop.price,
        currentValue: prop.price,
        gain: 0,
        gainPct: 0,
        monthsHeld: 0,
        daysHeld: 0,
        daysToNextMonth: GAME_DAYS_PER_MONTH
      };
    }
    const boughtDay = Math.max(1, Math.floor(Number(ownedEntry.boughtDay) || currentDay));
    const daysHeld = Math.max(0, currentDay - boughtDay);
    const monthsHeld = Math.floor(daysHeld / GAME_DAYS_PER_MONTH);
    const factor = (global.DTMath && global.DTMath.realestate)
      ? global.DTMath.realestate.appreciationFactor(monthsHeld, MONTHLY_APPRECIATION_RATE)
      : Math.pow(1 + MONTHLY_APPRECIATION_RATE, monthsHeld);
    const currentValue = Math.round(baseInvested * factor);
    const gain = Math.max(0, currentValue - baseInvested);
    const gainPct = baseInvested > 0 ? Math.round(((currentValue - baseInvested) / baseInvested) * 1000) / 10 : 0;
    const daysIntoMonth = daysHeld % GAME_DAYS_PER_MONTH;
    const daysToNextMonth = GAME_DAYS_PER_MONTH - daysIntoMonth;
    return {
      baseInvested,
      currentValue,
      gain,
      gainPct,
      monthsHeld,
      daysHeld,
      daysToNextMonth
    };
  }

  function isLeaseActive(entry, currentDay) {
    return Boolean(entry && Number(entry.rentedUntilDay) > currentDay);
  }

  // Rolling average-5-day balancer: e.g. 3d + 4d + 8d => exact 5.0d average
  function pickBalancedLeaseDuration(re) {
    const count = Math.floor(Number(re.leaseCount) || 0);
    const totalDays = Math.floor(Number(re.leaseTotalDays) || 0);
    const targetNext = (count + 1) * TARGET_AVG_LEASE_DAYS - totalDays;
    let duration;
    if (Math.abs(targetNext - TARGET_AVG_LEASE_DAYS) >= 2) {
      duration = targetNext;
    } else {
      const jitter = Math.floor(Math.random() * 5) - 2; // -2..+2 around target
      duration = targetNext + jitter;
    }
    duration = Math.max(MIN_LEASE_DAYS, Math.min(MAX_LEASE_DAYS, Math.round(duration)));
    re.leaseCount = count + 1;
    re.leaseTotalDays = totalDays + duration;
    return duration;
  }

  function rollTenantLease(re, entry, rollDay) {
    entry.lastRentRollDay = rollDay;
    if (Math.random() < RENT_CHANCE) {
      const duration = pickBalancedLeaseDuration(re);
      entry.rentedUntilDay = rollDay + duration;
      entry.leaseDurationDays = duration;
      entry.leaseStartedDay = rollDay;
      return duration;
    }
    return 0;
  }

  function getPortfolioStats(state) {
    const re = ensureRealEstate(state);
    const currentDay = getCurrentGameDay(state);
    const ids = Object.keys(re.owned);
    let ownedCount = 0;
    let portfolioValue = 0;
    let rarePortfolioValue = 0;
    let pendingRent = 0;
    let activeLeases = 0;
    let listedCount = 0;

    ids.forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active') return;
      ownedCount += 1;
      const val = getAppreciationInfo(prop, entry, currentDay).currentValue;
      if (isRareProperty(prop)) rarePortfolioValue += val;
      else portfolioValue += val;
      pendingRent += Math.floor(Number(entry.accruedRent) || 0);
      if (isLeaseActive(entry, currentDay)) activeLeases += 1;
      else if (entry.listedForRent) listedCount += 1;
    });

    const leaseCount = Math.floor(Number(re.leaseCount) || 0);
    const avgLeaseDays = leaseCount > 0 ? Math.round((re.leaseTotalDays / leaseCount) * 10) / 10 : TARGET_AVG_LEASE_DAYS;

    return {
      ownedCount,
      portfolioValue,
      rarePortfolioValue,
      remBalance: Math.round(Number(state.rem) || 0),
      pendingRent: 0,
      activeLeases,
      listedCount,
      leaseCount,
      avgLeaseDays,
      totalRentCollected: Math.round(re.totalRemCollected || re.totalRentCollected || 0)
    };
  }

  function getTotalAssetValue(state) {
    return getPortfolioStats(state).portfolioValue;
  }

  // Standard USD owned active properties only (Rare REM-only estates are excluded & protected)
  function getLoanablePropertyList(state) {
    const re = ensureRealEstate(state);
    const currentDay = getCurrentGameDay(state);
    const list = [];
    Object.keys(re.owned).forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active' || isRareProperty(prop)) return;
      const appInfo = getAppreciationInfo(prop, entry, currentDay);
      list.push({
        id,
        prop,
        entry,
        currentValue: Math.max(0, Math.round(appInfo.currentValue))
      });
    });
    list.sort((a, b) => a.currentValue - b.currentValue);
    return list;
  }

  // Removes a standard USD property for loan EMI recovery without putting sale proceeds into cash.
  // Caller applies proceeds to EMI and locks any leftover inside state.loanReserve.
  function forceSellPropertyForLoan(state, propId, reason) {
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    const entry = re.owned[propId];
    if (!prop || !entry || isRareProperty(prop)) return { ok: false, salePrice: 0, pendingRem: 0 };

    const currentDay = getCurrentGameDay(state);
    const pendingRem = Math.floor(Number(entry.accruedRent) || 0);
    const appInfo = getAppreciationInfo(prop, entry, currentDay);
    const salePrice = Math.max(0, Math.round(appInfo.currentValue));

    delete re.owned[propId];
    if (pendingRem > 0) {
      state.rem = C.roundMoney((Number(state.rem) || 0) + pendingRem);
      re.totalRemCollected = C.roundMoney((re.totalRemCollected || 0) + pendingRem);
      S.addLedgerEntry(state, 'task', 'Lease Rent Collected', `${prop.name} (before loan sale)`, pendingRem, 'rem');
    }
    S.addLedgerEntry(
      state,
      'upgrade',
      'Forced Property Sale (Loan)',
      `${prop.name}${reason ? ` · ${reason}` : ''}`,
      salePrice,
      'usd'
    );
    S.recordHistorySnapshot(state, true);
    return { ok: true, id: propId, name: prop.name, salePrice, pendingRem };
  }

  function tick(app, elapsedSec) {
    if (!app || !app.state || elapsedSec <= 0) return false;
    const re = ensureRealEstate(app.state);
    const ids = Object.keys(re.owned);
    if (ids.length === 0) return false;

    const currentDay = getCurrentGameDay(app.state);
    const secondsPerDay = (C.MS_PER_GAME_DAY || 600000) / 1000;
    const dayFraction = Math.min(30, elapsedSec / secondsPerDay);
    let structuralChanged = false;
    let remAddedTotal = 0;
    let remPropCount = 0;

    ids.forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active') return;

      let propEarnedNow = 0;

      // Track monthly appreciation transition so UI refreshes when +4% kicks in
      const monthsNow = Math.floor(Math.max(0, currentDay - (Number(entry.boughtDay) || currentDay)) / GAME_DAYS_PER_MONTH);
      if (entry._lastMonthSeen !== monthsNow) {
        entry._lastMonthSeen = monthsNow;
        structuralChanged = true;
      }

      // Stream rent live every second directly into REM when a lease is active
      if (isLeaseActive(entry, currentDay)) {
        const daysLeft = Math.max(0, Number(entry.rentedUntilDay) - currentDay);
        const billableFraction = Math.min(dayFraction, daysLeft);
        if (billableFraction > 0) {
          const gain = getEffectiveLeaseRentPerDay(prop, entry, currentDay) * billableFraction;
          entry.accruedRent = (Number(entry.accruedRent) || 0) + gain;
        }
      } else if (entry.rentedUntilDay && currentDay >= entry.rentedUntilDay) {
        // Lease finished cleanly
        entry.rentedUntilDay = 0;
        entry.leaseDurationDays = 0;
        structuralChanged = true;
      }

      // If listed for rent and currently vacant, roll 5% chance once per new game day
      if (entry.listedForRent && !isLeaseActive(entry, currentDay)) {
        const lastRoll = Math.floor(Number(entry.lastRentRollDay) || 0);
        if (currentDay > lastRoll) {
          const startRoll = lastRoll > 0 ? Math.max(lastRoll + 1, currentDay - 60) : currentDay;
          for (let d = startRoll; d <= currentDay; d++) {
            const wonDays = rollTenantLease(re, entry, d);
            if (wonDays > 0) {
              // If lease caught up partially offline, credit elapsed whole days inside that lease
              const completedInLease = Math.min(wonDays, Math.max(0, currentDay - d));
              if (completedInLease > 0) {
                const caughtUp = getEffectiveLeaseRentPerDay(prop, entry, d) * completedInLease;
                entry.accruedRent = (Number(entry.accruedRent) || 0) + caughtUp;
              }
              if (currentDay >= entry.rentedUntilDay) {
                entry.rentedUntilDay = 0;
                entry.leaseDurationDays = 0;
              } else {
                break;
              }
            }
          }
          structuralChanged = true;
        }
      }

      // Flush every whole REM unit immediately (including any legacy accruedRent from old saves)
      const whole = Math.floor(Number(entry.accruedRent) || 0);
      if (whole >= 1) {
        entry.accruedRent = Math.max(0, entry.accruedRent - whole);
        entry.totalRentEarned = (Number(entry.totalRentEarned) || 0) + whole;
        propEarnedNow = whole;
        remAddedTotal += whole;
        remPropCount += 1;
      }

      if (propEarnedNow > 0 && typeof document !== 'undefined') {
        const earnedEl = document.getElementById('re-modal-earned');
        if (earnedEl && earnedEl.getAttribute('data-prop-id') === id) {
          earnedEl.textContent = `Earned: ${U.formatRem(entry.totalRentEarned || 0)}`;
        }
      }
    });

    if (remAddedTotal > 0) {
      app.state.rem = C.roundMoney((Number(app.state.rem) || 0) + remAddedTotal);
      re.totalRemCollected = C.roundMoney((re.totalRemCollected || 0) + remAddedTotal);

      // Keep ledger clean: only log offline catch-up batches (>= 30s elapsed)
      if (elapsedSec >= 30) {
        S.addLedgerEntry(
          app.state,
          'task',
          'Live Lease Rent',
          `${remPropCount} propert${remPropCount === 1 ? 'y' : 'ies'}`,
          remAddedTotal,
          'rem'
        );
        S.recordHistorySnapshot(app.state, false);
        if (U.showRemFloat) U.showRemFloat(remAddedTotal);
        structuralChanged = true;
      }

      // Update header & hero REM counters directly without full HUD/layout recalculation
      if (typeof document !== 'undefined') {
        const remText = U.formatRem(Math.round(Number(app.state.rem) || 0));
        const remEl = document.getElementById('header-rem');
        if (remEl) remEl.textContent = remText;
        const heroRemEl = document.getElementById('re-hero-rem-value');
        if (heroRemEl) heroRemEl.textContent = remText;
      }
    }

    return structuralChanged;
  }

  function offerAllForRent(app) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const currentDay = getCurrentGameDay(state);
    let listedAdded = 0;
    let rentedNow = 0;

    Object.keys(re.owned).forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active') return;
      if (isLeaseActive(entry, currentDay) || entry.listedForRent) return;

      entry.listedForRent = true;
      listedAdded += 1;
      const lastRoll = Math.floor(Number(entry.lastRentRollDay) || 0);
      if (currentDay > lastRoll) {
        const wonDays = rollTenantLease(re, entry, currentDay);
        if (wonDays > 0) rentedNow += 1;
      }
    });

    if (listedAdded === 0) {
      if (U.showToast) U.showToast('All vacant properties are already listed for rent.', 'info');
      return { listedAdded: 0, rentedNow: 0 };
    }

    U.playSound(rentedNow > 0 ? 'success' : 'click');
    if (U.showToast) {
      U.showToast(
        rentedNow > 0
          ? `Listed ${listedAdded} propert${listedAdded === 1 ? 'y' : 'ies'} (${rentedNow} rented now!)`
          : `Listed ${listedAdded} propert${listedAdded === 1 ? 'y' : 'ies'} for rent.`,
        rentedNow > 0 ? 'success' : 'info'
      );
    }
    app.onStateChanged();
    return { listedAdded, rentedNow };
  }

  function stopAllListings(app) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const currentDay = getCurrentGameDay(state);
    let stopped = 0;

    Object.keys(re.owned).forEach((id) => {
      const entry = re.owned[id];
      if (!entry || isLeaseActive(entry, currentDay) || !entry.listedForRent) return;
      entry.listedForRent = false;
      stopped += 1;
    });

    if (stopped === 0) return 0;
    U.playSound('click');
    if (U.showToast) U.showToast(`Stopped ${stopped} rent listing${stopped === 1 ? '' : 's'}.`, 'info');
    app.onStateChanged();
    return stopped;
  }

  function toggleRentListing(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    const entry = re.owned[propId];
    if (!prop || !entry) return { ok: false };

    const currentDay = getCurrentGameDay(state);
    if (isLeaseActive(entry, currentDay)) {
      return { ok: false, reason: 'already_rented' };
    }

    if (entry.listedForRent) {
      entry.listedForRent = false;
      app.onStateChanged();
      return { ok: true, listed: false, wonDays: 0 };
    }

    entry.listedForRent = true;
    let wonDays = 0;
    const lastRoll = Math.floor(Number(entry.lastRentRollDay) || 0);
    if (currentDay > lastRoll) {
      wonDays = rollTenantLease(re, entry, currentDay);
      if (wonDays > 0) {
        U.playSound('success');
      } else {
        U.playSound('click');
      }
    } else {
      U.playSound('click');
    }

    app.onStateChanged();
    return { ok: true, listed: true, wonDays };
  }

  function buyProperty(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    if (!prop || prop.status !== 'active') return false;
    if (re.owned[propId]) return false;

    const rare = isRareProperty(prop);
    if (getPropertyBalance(state, prop) < prop.price) {
      U.playSound('error');
      return false;
    }

    const currentDay = getCurrentGameDay(state);
    if (rare) {
      state.rem = C.roundMoney((Number(state.rem) || 0) - prop.price);
    } else {
      state.cash = C.roundMoney(state.cash - prop.price);
      re.totalInvested = C.roundMoney((re.totalInvested || 0) + prop.price);
    }
    re.owned[propId] = {
      boughtDay: currentDay,
      boughtPrice: prop.price,
      currency: rare ? 'rem' : 'usd',
      upgradeSpent: 0,
      level: 1,
      listedForRent: false,
      rentedUntilDay: 0,
      leaseDurationDays: 0,
      lastRentRollDay: 0,
      accruedRent: 0,
      totalRentEarned: 0,
      _lastMonthSeen: 0
    };
    S.addLedgerEntry(
      state,
      'upgrade',
      rare ? 'Rare Estate Purchased' : 'Property Purchased',
      `${D.formatSlotNumber(prop.slot)} · ${prop.name}`,
      -prop.price,
      rare ? 'rem' : 'usd'
    );
    S.recordHistorySnapshot(state, true);
    U.playSound('upgrade');
    if (rare && U.showRemFloat) U.showRemFloat(-prop.price);
    else U.showCashFloat(-prop.price);
    app.onStateChanged();
    return true;
  }

  function upgradeProperty(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    const entry = re.owned[propId];
    if (!prop || !entry) return false;

    const rare = isRareProperty(prop);
    const cost = getUpgradeCost(prop, entry);
    if (cost === null || getPropertyBalance(state, prop) < cost) {
      U.playSound('error');
      return false;
    }

    if (rare) {
      state.rem = C.roundMoney((Number(state.rem) || 0) - cost);
    } else {
      state.cash = C.roundMoney(state.cash - cost);
      re.totalInvested = C.roundMoney((re.totalInvested || 0) + cost);
    }
    entry.level = (entry.level || 1) + 1;
    entry.upgradeSpent = (Number(entry.upgradeSpent) || 0) + cost;
    S.addLedgerEntry(state, 'upgrade', 'Property Upgraded', `${prop.name} → Lv ${entry.level}`, -cost, rare ? 'rem' : 'usd');
    S.recordHistorySnapshot(state, false);
    U.playSound('upgrade');
    if (rare && U.showRemFloat) U.showRemFloat(-cost);
    else U.showCashFloat(-cost);
    app.onStateChanged();
    return true;
  }

  function sellProperty(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    const entry = re.owned[propId];
    if (!prop || !entry) return false;

    const rare = isRareProperty(prop);
    const currentDay = getCurrentGameDay(state);
    const pending = Math.floor(Number(entry.accruedRent) || 0);
    const appInfo = getAppreciationInfo(prop, entry, currentDay);
    const salePrice = appInfo.currentValue;

    delete re.owned[propId];
    if (rare) {
      const totalRem = salePrice + pending;
      state.rem = C.roundMoney((Number(state.rem) || 0) + totalRem);
      if (pending > 0) re.totalRemCollected = C.roundMoney((re.totalRemCollected || 0) + pending);
      S.addLedgerEntry(
        state,
        'task',
        'Rare Estate Sold',
        `${prop.name}${appInfo.gain > 0 ? ` (+${appInfo.gainPct}% value)` : ''}${pending > 0 ? ` + lease rent` : ''}`,
        totalRem,
        'rem'
      );
      if (U.showRemFloat) U.showRemFloat(totalRem);
    } else {
      state.cash = C.roundMoney(state.cash + salePrice);
      if (pending > 0) {
        state.rem = C.roundMoney((Number(state.rem) || 0) + pending);
        re.totalRemCollected = C.roundMoney((re.totalRemCollected || 0) + pending);
        S.addLedgerEntry(state, 'task', 'Lease Rent Collected', `${prop.name} (on sale)`, pending, 'rem');
      }
      S.addLedgerEntry(
        state,
        'task',
        'Property Sold',
        `${prop.name}${appInfo.gain > 0 ? ` (+${appInfo.gainPct}% value)` : ''}`,
        salePrice,
        'usd'
      );
      U.showCashFloat(salePrice);
      if (pending > 0 && U.showRemFloat) U.showRemFloat(pending);
    }
    S.recordHistorySnapshot(state, true);
    U.playSound('sale');
    app.onStateChanged();
    return true;
  }

  function preventImageZoom(rootEl) {
    if (!rootEl || rootEl.dataset.zoomGuardBound === '1') return;
    rootEl.dataset.zoomGuardBound = '1';
    rootEl.addEventListener('contextmenu', (e) => {
      if (e.target && (e.target.tagName === 'IMG' || (e.target.closest && e.target.closest('.re-media')))) {
        e.preventDefault();
      }
    });
    rootEl.addEventListener('dragstart', (e) => {
      if (e.target && e.target.tagName === 'IMG') {
        e.preventDefault();
      }
    });
    rootEl.addEventListener('gesturestart', (e) => {
      if (e.target && e.target.closest && e.target.closest('.re-media')) {
        e.preventDefault();
      }
    }, { passive: false });
    rootEl.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length > 1 && e.target && e.target.closest && e.target.closest('.re-media')) {
        e.preventDefault();
      }
    }, { passive: false });
  }

  function hydrateImageEl(img) {
    if (!img) return;
    const src = img.getAttribute('data-src');
    if (!src) return;
    img.setAttribute('src', src);
    img.removeAttribute('data-src');
    if (img.complete && img.naturalWidth > 0) {
      img.classList.add('is-loaded');
      loadedImageUrls.add(src);
    }
  }

  function unlockImagesUpTo(container, targetIdx) {
    if (targetIdx <= currentMaxUnlockedIdx) return;
    currentMaxUnlockedIdx = targetIdx;
    container.querySelectorAll('img[data-src]').forEach((img) => {
      const idx = Number(img.getAttribute('data-re-idx'));
      if (Number.isFinite(idx) && idx <= targetIdx) {
        hydrateImageEl(img);
      }
    });
  }

  function setupScrollLazyLoader(container) {
    if (scrollObserver) {
      scrollObserver.disconnect();
      scrollObserver = null;
    }

    container.querySelectorAll('img.re-photo-img').forEach((img) => {
      img.addEventListener('load', () => {
        const s = img.getAttribute('src');
        if (s) loadedImageUrls.add(s);
        img.classList.add('is-loaded');
      });
      img.addEventListener('error', () => {
        img.style.display = 'none';
        const fb = img.nextElementSibling;
        if (fb) fb.classList.remove('hidden');
      });
      if (img.getAttribute('src') && img.complete && img.naturalWidth > 0) {
        img.classList.add('is-loaded');
      }
    });

    const cards = container.querySelectorAll('[data-re-card-idx]');
    if (!cards.length || !('IntersectionObserver' in window)) return;

    scrollObserver = new IntersectionObserver(
      (entries) => {
        let maxVisible = -1;
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const idx = Number(entry.target.getAttribute('data-re-card-idx'));
          if (Number.isFinite(idx) && idx > maxVisible) {
            maxVisible = idx;
          }
        });
        if (maxVisible >= 0) {
          unlockImagesUpTo(container, maxVisible + SCROLL_LOAD_GAP);
        }
      },
      {
        root: null,
        rootMargin: '80px 0px',
        threshold: 0.05
      }
    );

    cards.forEach((card) => scrollObserver.observe(card));
  }

  function renderMediaMarkup(prop, opts) {
    const extraClass = (opts && opts.extraClass) || '';
    const isModal = Boolean(opts && opts.isModal);
    const cardIdx = opts && typeof opts.cardIdx === 'number' ? opts.cardIdx : 0;
    const cls = extraClass ? ` ${extraClass}` : '';

    const tierBadge = prop.tier === 'rare'
      ? '<span class="re-tier-tag rare">Rare</span>'
      : prop.tier === 'vip'
        ? '<span class="re-tier-tag vip">VIP</span>'
        : '';
    const locLabel = prop.slotScope === 'Global' ? prop.country : prop.city;

    if (prop.image) {
      const shouldLoadNow = isModal || cardIdx <= currentMaxUnlockedIdx || loadedImageUrls.has(prop.image);
      const isAlreadyLoaded = loadedImageUrls.has(prop.image);
      const srcAttr = shouldLoadNow
        ? `src="${U.escapeHtml(prop.image)}"`
        : `data-src="${U.escapeHtml(prop.image)}"`;
      const priorityAttr = cardIdx < INITIAL_IMAGE_LOAD && !isModal ? ' fetchpriority="high"' : '';

      return `
        <div class="re-media${cls}">
          <div class="re-photo-shimmer" aria-hidden="true"></div>
          <img
            class="re-photo-img${isAlreadyLoaded ? ' is-loaded' : ''}"
            ${srcAttr}
            data-re-idx="${cardIdx}"
            alt="${U.escapeHtml(prop.name)}, ${U.escapeHtml(prop.city)}"
            width="640"
            height="480"
            draggable="false"
            decoding="async"
            referrerpolicy="no-referrer"${priorityAttr}
          />
          <div class="re-media-fallback re-media-pending hidden">
            <span class="re-pending-slot tabular">${D.formatSlotNumber(prop.slot)}</span>
            <span class="re-pending-city">${U.escapeHtml(locLabel)}</span>
          </div>
          ${tierBadge}
          <div class="re-media-scrim"></div>
          <span class="re-media-label tabular">${D.formatSlotNumber(prop.slot)} · ${U.escapeHtml(locLabel)}</span>
        </div>
      `;
    }

    const tierCls = prop.tier === 'rare' ? ' is-rare' : prop.tier === 'vip' ? ' is-vip' : '';
    return `
      <div class="re-media re-media-pending${tierCls}${cls}">
        ${tierBadge}
        <div class="re-pending-content">
          <span class="re-pending-slot tabular">${D.formatSlotNumber(prop.slot)}</span>
          <span class="re-pending-city">${U.escapeHtml(prop.city)}, ${U.escapeHtml(prop.country)}</span>
        </div>
      </div>
    `;
  }

  function getLocationShortcutCounts(state) {
    const re = ensureRealEstate(state);
    const stateCounts = {};
    const countryCounts = {};
    let exploreTotal = 0;
    let rareCount = 0;
    let vipCount = 0;
    let indiaCount = 0;
    let otherIndiaCount = 0;
    let otherCountryCount = 0;

    D.ALL_SLOTS.forEach((p) => {
      if (re.owned[p.id]) return;
      exploreTotal += 1;
      if (p.tier === 'rare') rareCount += 1;
      else if (p.tier === 'vip') vipCount += 1;

      if (p.country === 'India') {
        indiaCount += 1;
        if (TOP_INDIA_STATE_SET.has(p.state)) {
          stateCounts[p.state] = (stateCounts[p.state] || 0) + 1;
        } else {
          otherIndiaCount += 1;
        }
      } else if (TOP_GLOBAL_COUNTRY_SET.has(p.country)) {
        countryCounts[p.country] = (countryCounts[p.country] || 0) + 1;
      } else {
        otherCountryCount += 1;
      }
    });

    return {
      exploreTotal,
      rareCount,
      vipCount,
      indiaCount,
      stateCounts,
      otherIndiaCount,
      countryCounts,
      otherCountryCount
    };
  }

  function getOwnedShortcutCounts(state, currentDay) {
    const re = ensureRealEstate(state);
    const counts = {
      all: 0,
      rented: 0,
      listed: 0,
      vacant: 0,
      rare: 0,
      vip: 0,
      india: 0,
      global: 0
    };

    Object.keys(re.owned).forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active') return;
      counts.all += 1;
      if (isLeaseActive(entry, currentDay)) counts.rented += 1;
      else if (entry.listedForRent) counts.listed += 1;
      else counts.vacant += 1;

      if (prop.tier === 'rare') counts.rare += 1;
      else if (prop.tier === 'vip') counts.vip += 1;

      if (prop.country === 'India') counts.india += 1;
      else counts.global += 1;
    });

    return counts;
  }

  function matchesSearch(p, q) {
    if (global.DTMath && global.DTMath.realestate) {
      return global.DTMath.realestate.getSearchText(p, D.formatSlotNumber).includes(q);
    }
    const slotStr = D.formatSlotNumber(p.slot).toLowerCase();
    return (
      slotStr.includes(q) ||
      String(p.slot) === q ||
      p.name.toLowerCase().includes(q) ||
      p.city.toLowerCase().includes(q) ||
      p.state.toLowerCase().includes(q) ||
      p.landmark.toLowerCase().includes(q) ||
      p.country.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    );
  }

  function getFilteredItems(state) {
    const re = ensureRealEstate(state);
    const q = ui.search.trim().toLowerCase();

    const build = () => {
      let list = D.ALL_SLOTS.filter((p) => {
        if (re.owned[p.id]) return false;
        if (ui.tab === 'rare') return p.tier === 'rare';
        if (ui.tab === 'vip') return p.tier === 'vip';
        if (ui.tab === 'india') return p.country === 'India';
        if (ui.tab.startsWith('state:')) {
          const target = ui.tab.slice(6);
          if (p.country !== 'India') return false;
          if (target === '__other__') return !TOP_INDIA_STATE_SET.has(p.state);
          return p.state === target;
        }
        if (ui.tab.startsWith('country:')) {
          const target = ui.tab.slice(8);
          if (p.country === 'India') return false;
          if (target === '__other__') return !TOP_GLOBAL_COUNTRY_SET.has(p.country);
          return p.country === target;
        }
        return true;
      });

      if (ui.category !== 'all') {
        list = list.filter((p) => p.category === ui.category);
      }

      if (q) {
        list = list.filter((p) => matchesSearch(p, q));
      }

      list = list.slice();
      if (ui.sort === 'price_asc') {
        list.sort((a, b) => a.price - b.price || a.slot - b.slot);
      } else if (ui.sort === 'price_desc') {
        list.sort((a, b) => b.price - a.price || a.slot - b.slot);
      } else if (ui.sort === 'sqft_desc') {
        list.sort((a, b) => (b.sqft || 0) - (a.sqft || 0) || a.slot - b.slot);
      } else {
        list.sort((a, b) => a.slot - b.slot);
      }
      return list;
    };

    if (global.DTMath && global.DTMath.realestate) {
      const ownedIds = Object.keys(re.owned);
      const ownedSig = ownedIds.length === 0 ? '0' : ownedIds.length + ':' + ownedIds.join(',');
      const cacheKey = ui.tab + '|' + ui.category + '|' + ui.sort + '|' + q;
      return global.DTMath.realestate.getCachedMarketList(cacheKey, ownedSig, build);
    }
    return build();
  }

  function getFilteredOwnedItems(state, currentDay) {
    const re = ensureRealEstate(state);
    const q = ui.ownedSearch.trim().toLowerCase();

    let list = Object.keys(re.owned)
      .map((id) => D.PROPERTY_MAP.get(id))
      .filter((p) => p && p.status === 'active' && re.owned[p.id]);

    list = list.filter((p) => {
      const entry = re.owned[p.id];
      if (ui.ownedTab === 'rented') return isLeaseActive(entry, currentDay);
      if (ui.ownedTab === 'listed') return !isLeaseActive(entry, currentDay) && Boolean(entry.listedForRent);
      if (ui.ownedTab === 'vacant') return !isLeaseActive(entry, currentDay) && !entry.listedForRent;
      if (ui.ownedTab === 'rare') return p.tier === 'rare';
      if (ui.ownedTab === 'vip') return p.tier === 'vip';
      if (ui.ownedTab === 'india') return p.country === 'India';
      if (ui.ownedTab === 'global') return p.country !== 'India';
      return true;
    });

    if (ui.ownedCategory !== 'all') {
      list = list.filter((p) => p.category === ui.ownedCategory);
    }

    if (q) {
      list = list.filter((p) => matchesSearch(p, q));
    }

    const appCache = new Map();
    const getApp = (p) => {
      if (!appCache.has(p.id)) {
        appCache.set(p.id, getAppreciationInfo(p, re.owned[p.id], currentDay));
      }
      return appCache.get(p.id);
    };

    list = list.slice();
    if (ui.ownedSort === 'value_desc') {
      list.sort((a, b) => getApp(b).currentValue - getApp(a).currentValue || a.slot - b.slot);
    } else if (ui.ownedSort === 'value_asc') {
      list.sort((a, b) => getApp(a).currentValue - getApp(b).currentValue || a.slot - b.slot);
    } else if (ui.ownedSort === 'profit_desc') {
      list.sort((a, b) => getApp(b).gain - getApp(a).gain || getApp(b).currentValue - getApp(a).currentValue || a.slot - b.slot);
    } else if (ui.ownedSort === 'rent_desc') {
      list.sort((a, b) => {
        const ea = re.owned[a.id];
        const eb = re.owned[b.id];
        const pa = Math.floor(Number(ea.accruedRent) || 0);
        const pb = Math.floor(Number(eb.accruedRent) || 0);
        if (pb !== pa) return pb - pa;
        const ra = isLeaseActive(ea, currentDay) ? getEffectiveLeaseRentPerDay(a, ea, currentDay) : 0;
        const rb = isLeaseActive(eb, currentDay) ? getEffectiveLeaseRentPerDay(b, eb, currentDay) : 0;
        if (rb !== ra) return rb - ra;
        return getEffectiveLeaseRentPerDay(b, eb, currentDay) - getEffectiveLeaseRentPerDay(a, ea, currentDay) || a.slot - b.slot;
      });
    } else if (ui.ownedSort === 'level_desc') {
      list.sort((a, b) => (re.owned[b.id].level || 1) - (re.owned[a.id].level || 1) || getApp(b).currentValue - getApp(a).currentValue || a.slot - b.slot);
    } else {
      list.sort((a, b) => a.slot - b.slot);
    }

    return list;
  }

  function openPropertyModal(app, propId) {
    const root = document.getElementById('modal-root');
    if (!root) return;
    const prop = D.PROPERTY_MAP.get(propId);
    if (!prop) return;

    const state = app.state;
    const re = ensureRealEstate(state);
    const entry = re.owned[propId] || null;
    const currentDay = getCurrentGameDay(state);
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const close = () => {
      backdrop.classList.add('modal-closing');
      setTimeout(() => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      }, 160);
    };

    const rare = isRareProperty(prop);
    const appInfo = getAppreciationInfo(prop, entry, currentDay);
    const leaseRent = getEffectiveLeaseRentPerDay(prop, entry, currentDay);
    const upgCost = entry ? getUpgradeCost(prop, entry) : null;
    const pending = entry ? Math.floor(Number(entry.accruedRent) || 0) : 0;
    const activeLease = isLeaseActive(entry, currentDay);
    const leaseDaysLeft = activeLease ? Math.max(0, Number(entry.rentedUntilDay) - currentDay) : 0;
    const balance = getPropertyBalance(state, prop);
    const canBuy = !entry && balance >= prop.price;
    const canUpgrade = entry && upgCost !== null && balance >= upgCost;

    let rentBoxHtml = '';
    if (entry) {
      if (activeLease) {
        rentBoxHtml = `
          <div class="re-rent-note is-active tabular">
            Tenant active · <strong>${leaseDaysLeft} game day${leaseDaysLeft === 1 ? '' : 's'} left</strong> (of ${entry.leaseDurationDays || leaseDaysLeft}d lease) · Pays <strong>${U.formatRem(leaseRent)}</strong>/day (5% of value)
          </div>
        `;
      } else if (entry.listedForRent) {
        rentBoxHtml = `
          <div class="re-rent-note is-listed tabular">
            Listed for rent · <strong>5% chance</strong> each game day for a balanced ~5d lease (2–8d). Pays <strong>${U.formatRem(leaseRent)}</strong>/day (5% of current value).
          </div>
        `;
      } else {
        rentBoxHtml = `
          <div class="re-rent-note tabular">
            Value grows <strong>+4% every game month</strong>. Offer for rent anytime: 5% chance for an avg 5-day lease (2–8d) paying <strong>5% of current value in REM</strong>.
          </div>
        `;
      }
    }

    const displayVal = entry ? appInfo.currentValue : prop.price;
    const displayValStr = formatPropertyMoney(prop, displayVal);
    const fullPriceLine = displayVal >= 1e9 ? ` title="${displayValStr}"` : '';

    backdrop.innerHTML = `
      <div class="modal-card re-modal-card" role="dialog" aria-modal="true" aria-label="${U.escapeHtml(prop.name)}">
        <div class="modal-header">
          <div style="min-width:0;">
            <h3 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${U.escapeHtml(prop.name)}</h3>
            <div class="re-modal-meta" style="margin-top:2px;">
              <span class="tabular">${D.formatSlotNumber(prop.slot)}</span>
              <span>·</span>
              <span>${U.escapeHtml(prop.city)}, ${U.escapeHtml(prop.slotScope === 'Global' ? prop.country : prop.state)}</span>
            </div>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
        </div>
        <div class="modal-body stack-md">
          ${renderMediaMarkup(prop, { extraClass: 're-media-modal', isModal: true })}
          <div class="re-modal-meta">
            <span>${U.escapeHtml(prop.landmark)}</span>
            <span>·</span>
            <span>${U.escapeHtml(prop.category)}</span>
            <span>·</span>
            <span class="tabular">${prop.sqft.toLocaleString('en-US')} sq ft</span>
          </div>
          <div class="re-modal-stats">
            <div>
              <div class="pstat-label">${entry ? `Current Value${rare ? ' (REM)' : ''}` : `Price${rare ? ' (REM Only)' : ''}`}</div>
              <div class="pstat-val tabular${rare ? ' text-amber' : ''}"${fullPriceLine}>${displayValStr}</div>
            </div>
            <div>
              <div class="pstat-label">Lease Rent / Day</div>
              <div class="pstat-val tabular text-amber">${U.formatRem(leaseRent)}</div>
            </div>
            <div>
              <div class="pstat-label">${entry ? `Level ${entry.level}/${MAX_PROPERTY_LEVEL}` : 'Rent Chance'}</div>
              <div class="pstat-val tabular">${entry ? (appInfo.gain > 0 ? `+${appInfo.gainPct}%` : `${appInfo.daysToNextMonth}d left`) : '5% (avg 5d)'}</div>
            </div>
          </div>
          ${entry ? `
            <div class="re-owned-actions">
              ${rentBoxHtml}
              <div class="re-owned-row">
                <div>
                  <div class="form-label">Tenant Lease (REM Rent · 5% of Value)</div>
                  <div class="form-hint tabular" id="re-modal-earned" data-prop-id="${U.escapeHtml(prop.id)}">${activeLease ? `Earned: ${U.formatRem(entry.totalRentEarned || 0)}` : `Potential rent: ${U.formatRem(leaseRent)}/day`}</div>
                </div>
                <div class="btn-row">
                  ${activeLease ? '' : `<button type="button" class="btn btn-sm ${entry.listedForRent ? 'btn-secondary' : 'btn-primary'}" id="re-modal-toggle-rent">${entry.listedForRent ? 'Stop Listing' : 'Offer for Rent'}</button>`}
                </div>
              </div>
              <div class="re-owned-row">
                <div>
                  <div class="form-label">${upgCost !== null ? `Upgrade to Lv ${entry.level + 1} (raises value & 5% REM rent)` : 'Max Level Reached'}</div>
                  <div class="form-hint tabular">${upgCost !== null ? `Cost: ${formatPropertyMoney(prop, upgCost)}` : 'Max value tier active'}</div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" id="re-modal-upgrade" ${canUpgrade ? '' : 'disabled'}>${upgCost !== null ? 'Upgrade' : 'Maxed'}</button>
              </div>
            </div>
          ` : `
            <div class="form-hint tabular${rare ? ' text-amber' : ''}">
              ${rare
                ? (canBuy
                  ? `Rare Estate — purchase with REM coins only. Earns ${U.formatRem(leaseRent)}/day (5% of value) when rented (5% daily chance, avg 5d lease).`
                  : `Rare Estate (REM only). Need ${U.formatRem(prop.price - balance)} more REM coins from property rent.`)
                : (canBuy
                  ? `Value grows +4% every game month. Optional rent pays ${U.formatRem(leaseRent)}/day (5% of current value) in REM coins (5% chance, avg 5d lease).`
                  : `Need ${U.formatSmartMoney(prop.price - balance)} more cash. Earns ${U.formatRem(leaseRent)}/day in REM when rented.`)}
            </div>
          `}
        </div>
        <div class="modal-footer">
          ${entry ? `
            <button type="button" class="btn btn-danger" id="re-modal-sell" style="margin-right:auto;">Sell (${formatPropertyMoney(prop, appInfo.currentValue)})</button>
            <button type="button" class="btn btn-secondary" data-close>Close</button>
          ` : `
            <button type="button" class="btn btn-secondary" data-close>Cancel</button>
            <button type="button" class="btn ${rare ? 'btn-rem' : 'btn-primary'}" id="re-modal-buy" ${canBuy ? '' : 'disabled'}>Buy (${formatPropertyMoney(prop, prop.price)})</button>
          `}
        </div>
      </div>
    `;

    preventImageZoom(backdrop);

    backdrop.querySelectorAll('img.re-photo-img').forEach((img) => {
      img.addEventListener('load', () => {
        const s = img.getAttribute('src');
        if (s) loadedImageUrls.add(s);
        img.classList.add('is-loaded');
      });
      img.addEventListener('error', () => {
        img.style.display = 'none';
        const fb = img.nextElementSibling;
        if (fb) fb.classList.remove('hidden');
      });
      if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
    });

    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

    const buyBtn = backdrop.querySelector('#re-modal-buy');
    if (buyBtn) {
      buyBtn.addEventListener('click', () => {
        if (buyProperty(app, propId)) {
          close();
          openPropertyModal(app, propId);
        }
      });
    }

    const toggleRentBtn = backdrop.querySelector('#re-modal-toggle-rent');
    if (toggleRentBtn) {
      toggleRentBtn.addEventListener('click', () => {
        toggleRentListing(app, propId);
        close();
        openPropertyModal(app, propId);
      });
    }

    const upgBtn = backdrop.querySelector('#re-modal-upgrade');
    if (upgBtn) {
      upgBtn.addEventListener('click', () => {
        if (upgradeProperty(app, propId)) {
          close();
          openPropertyModal(app, propId);
        }
      });
    }

    const sellBtn = backdrop.querySelector('#re-modal-sell');
    if (sellBtn) {
      sellBtn.addEventListener('click', () => {
        close();
        U.showConfirmModal({
          title: `Sell ${prop.name}?`,
          message: `You will receive ${formatPropertyMoney(prop, appInfo.currentValue)}${appInfo.gain > 0 ? ` (includes +${formatPropertyMoney(prop, appInfo.gain)} growth)` : ''}${pending > 0 ? ` plus ${U.formatRem(pending)} lease rent` : ''}.`,
          confirmText: 'Sell Property',
          danger: true,
          onConfirm: () => sellProperty(app, propId)
        });
      });
    }

    root.innerHTML = '';
    root.appendChild(backdrop);
  }

  function openCityPropertiesModal(app, locationInfo) {
    const root = document.getElementById('modal-root');
    if (!root || !locationInfo || !Array.isArray(locationInfo.props) || !locationInfo.props.length) return;

    const state = app.state;
    const re = ensureRealEstate(state);
    const props = locationInfo.props;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const close = () => {
      backdrop.classList.add('modal-closing');
      setTimeout(() => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      }, 160);
    };

    const rowsHtml = props.map((prop) => {
      const owned = Boolean(re.owned[prop.id]);
      const tierClass = owned ? 'is-owned' : prop.tier === 'rare' ? 'is-rare' : prop.tier === 'vip' ? 'is-vip' : 'is-standard';
      const tierLabel = owned ? 'Owned' : prop.tier === 'rare' ? 'Rare' : prop.tier === 'vip' ? 'VIP' : 'Standard';
      const priceLabel = formatPropertyMoney(prop, prop.price);
      return `
        <button type="button" class="re-city-row ${tierClass}" data-city-prop-id="${U.escapeHtml(prop.id)}">
          <span class="re-city-dot" aria-hidden="true"></span>
          <span class="re-city-info">
            <span class="re-city-name">${U.escapeHtml(prop.name)}</span>
            <span class="re-city-meta tabular">${D.formatSlotNumber(prop.slot)} · ${U.escapeHtml(prop.category)} · ${prop.sqft.toLocaleString('en-US')} sq ft</span>
          </span>
          <span class="re-city-right tabular">
            <span class="re-city-tier">${tierLabel}</span>
            <span class="re-city-price">${U.escapeHtml(priceLabel)}</span>
          </span>
        </button>
      `;
    }).join('');

    backdrop.innerHTML = `
      <div class="modal-card re-modal-card" role="dialog" aria-modal="true" aria-label="${U.escapeHtml(locationInfo.city)} properties">
        <div class="modal-header">
          <div style="min-width:0;">
            <h3>${U.escapeHtml(locationInfo.city)}, ${U.escapeHtml(locationInfo.country)}</h3>
            <div class="re-modal-meta tabular" style="margin-top:2px;">
              <span>${props.length} properties at this location</span>
            </div>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
        </div>
        <div class="modal-body">
          <div class="re-city-list">${rowsHtml}</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Close</button>
        </div>
      </div>
    `;

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-close]')) close();
    });

    backdrop.querySelectorAll('[data-city-prop-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.getAttribute('data-city-prop-id');
        if (!pid) return;
        close();
        openPropertyModal(app, pid);
      });
    });

    root.innerHTML = '';
    root.appendChild(backdrop);
  }

  function renderCard(prop, entry, state, cardIdx, currentDay) {
    const rare = isRareProperty(prop);
    const balance = getPropertyBalance(state, prop);
    const canAfford = !entry && balance >= prop.price;
    const tierClass = rare ? ' re-card-rare' : prop.tier === 'vip' ? ' re-card-vip' : '';
    const kickerRegion = prop.slotScope === 'Global' ? prop.country : prop.state;

    const appInfo = entry ? getAppreciationInfo(prop, entry, currentDay) : null;
    const activeLease = entry ? isLeaseActive(entry, currentDay) : false;
    const pending = entry ? Math.floor(Number(entry.accruedRent) || 0) : 0;
    const leaseDaysLeft = activeLease ? Math.max(0, Number(entry.rentedUntilDay) - currentDay) : 0;
    const leaseRent = entry ? getEffectiveLeaseRentPerDay(prop, entry, currentDay) : 0;

    let statusText = rare
      ? (canAfford ? 'REM Ready' : 'REM Only')
      : (canAfford ? 'Affordable' : `${prop.sqft.toLocaleString('en-US')} sq ft`);
    let statusClass = rare ? 'text-amber' : (canAfford ? 'text-secondary' : 'text-muted');
    if (entry) {
      if (activeLease) {
        statusText = `Rented · ${leaseDaysLeft}d`;
        statusClass = 'text-green';
      } else if (entry.listedForRent) {
        statusText = 'Listed';
        statusClass = 'text-amber';
      } else {
        statusText = 'Vacant';
        statusClass = 'text-muted';
      }
    }

    const displayVal = entry ? appInfo.currentValue : prop.price;
    const formattedVal = formatPropertyMoney(prop, displayVal);
    const isLongVal = formattedVal.length > 15;
    const formattedRent = entry ? U.formatRem(leaseRent) : '';
    const isLongRent = formattedRent.length > 15;

    if (entry) {
      return `
        <article class="re-card${tierClass} re-card-owned" data-re-open="${U.escapeHtml(prop.id)}" data-re-card-idx="${cardIdx}" tabindex="0" role="button" aria-label="View ${U.escapeHtml(prop.name)}">
          ${renderMediaMarkup(prop, { cardIdx })}
          <div class="re-card-body re-card-body-compact">
            <div class="re-card-kicker">
              <span>${U.escapeHtml(kickerRegion)}</span>
              <span aria-hidden="true">·</span>
              <span class="tabular">Lv ${entry.level}</span>
            </div>
            <h3 class="re-card-title">${U.escapeHtml(prop.name)}</h3>
            <div class="re-card-metrics re-card-metrics-compact tabular">
              <div style="min-width:0;">
                <span class="re-metric-lbl">Value</span>
                <strong class="re-metric-val${isLongVal ? ' is-long-val' : ''}${rare ? ' is-rem' : ''}">${formattedVal}</strong>
              </div>
              <div style="min-width:0;">
                <span class="re-metric-lbl">Rent / day</span>
                <strong class="re-metric-val is-rem${isLongRent ? ' is-long-val' : ''}">${formattedRent}</strong>
              </div>
            </div>
            <div class="re-card-foot">
              <span class="tabular ${statusClass}">${statusText}</span>
              <button
                type="button"
                class="btn btn-sm btn-secondary"
                data-re-action="open"
                data-re-id="${U.escapeHtml(prop.id)}"
              >Manage</button>
            </div>
          </div>
        </article>
      `;
    }

    return `
      <article class="re-card${tierClass}" data-re-open="${U.escapeHtml(prop.id)}" data-re-card-idx="${cardIdx}" tabindex="0" role="button" aria-label="View ${U.escapeHtml(prop.name)}">
        ${renderMediaMarkup(prop, { cardIdx })}
        <div class="re-card-body">
          <div class="re-card-kicker">
            <span>${U.escapeHtml(kickerRegion)}</span>
            <span aria-hidden="true">·</span>
            <span>${U.escapeHtml(prop.category)}</span>
          </div>
          <h3 class="re-card-title">${U.escapeHtml(prop.name)}</h3>
          <div class="re-card-sub">${U.escapeHtml(prop.landmark)}</div>
          <div class="re-card-metrics re-card-metrics-solo tabular">
            <div style="min-width:0;width:100%;">
              <span class="re-metric-lbl">Price</span>
              <strong class="re-metric-val${isLongVal ? ' is-long-val' : ''}${rare ? ' is-rem' : ''}">${formattedVal}</strong>
            </div>
          </div>
          <div class="re-card-foot">
            <span class="tabular ${statusClass}">${statusText}</span>
            <button
              type="button"
              class="btn btn-sm ${canAfford ? (rare ? 'btn-rem' : 'btn-primary') : 'btn-secondary'}"
              data-re-action="buy"
              data-re-id="${U.escapeHtml(prop.id)}"
              ${!canAfford ? 'disabled' : ''}
            >${rare ? 'Buy REM' : 'Buy'}</button>
          </div>
        </div>
      </article>
    `;
  }

  function setupSwipePager(swipeZone, totalSets, app) {
    if (!swipeZone || totalSets <= 1) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;

    swipeZone.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) {
        tracking = false;
        return;
      }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });

    swipeZone.addEventListener('touchend', (e) => {
      if (!tracking || !e.changedTouches || !e.changedTouches.length) return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < 55 || Math.abs(dy) > Math.abs(dx) * 0.75) return;

      // Support smooth horizontal page switching (swipe left -> next set, swipe right -> prev set)
      const pageKey = ui.section === 'my' ? 'ownedPage' : 'page';
      if (dx < 0 && ui[pageKey] < totalSets) {
        ui[pageKey] += 1;
        lastSlideDir = 'next';
        render(app);
        window.scrollTo(0, 0);
      } else if (dx > 0 && ui[pageKey] > 1) {
        ui[pageKey] -= 1;
        lastSlideDir = 'prev';
        render(app);
        window.scrollTo(0, 0);
      }
    }, { passive: true });
  }

  function render(app) {
    const container = document.getElementById('view-realestate');
    if (!container) return;
    const state = app.state;
    const re = ensureRealEstate(state);
    const currentDay = getCurrentGameDay(state);
    const stats = getPortfolioStats(state);
    const isMySection = ui.section === 'my';
    const isMapSection = ui.section === 'map';

    // Keep live 3D WebGL globe intact during background ticks/purchases (update counters & markers in place)
    if (isMapSection && container.querySelector('#re-globe-root')) {
      const statsLive = getPortfolioStats(state);
      const locLive = getLocationShortcutCounts(state);
      const ownedLive = getOwnedShortcutCounts(state, currentDay);
      const valEl = container.querySelector('#re-hero-val-value');
      const pillEl = container.querySelector('#re-hero-owned-pill');
      const remEl = container.querySelector('#re-hero-rem-value');
      const expCnt = container.querySelector('#re-sec-count-explore');
      const myCnt = container.querySelector('#re-sec-count-my');
      if (valEl) valEl.textContent = U.formatSmartMoney(statsLive.portfolioValue);
      if (pillEl) pillEl.textContent = `${statsLive.ownedCount} owned · +4%/month (30 game days)`;
      if (remEl) remEl.textContent = U.formatRem(statsLive.remBalance);
      if (expCnt) expCnt.textContent = locLive.exploreTotal.toLocaleString('en-US');
      if (myCnt) myCnt.textContent = ownedLive.all.toLocaleString('en-US');
      if (global.DTGlobe && typeof global.DTGlobe.refresh === 'function') {
        global.DTGlobe.refresh();
      }
      return;
    }

    if (!isMapSection && global.DTGlobe && typeof global.DTGlobe.unmount === 'function') {
      global.DTGlobe.unmount();
    }

    const locCounts = getLocationShortcutCounts(state);
    const ownedCounts = getOwnedShortcutCounts(state, currentDay);
    const filtered = isMySection
      ? getFilteredOwnedItems(state, currentDay)
      : getFilteredItems(state);

    const activePageKey = isMySection ? 'ownedPage' : 'page';
    const totalSets = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (ui[activePageKey] > totalSets) ui[activePageKey] = totalSets;
    if (ui[activePageKey] < 1) ui[activePageKey] = 1;
    const activePage = ui[activePageKey];
    const startIdx = (activePage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    const nextPageKey = isMySection
      ? `my|${ui.ownedTab}|${activePage}|${ui.ownedSearch}|${ui.ownedCategory}|${ui.ownedSort}`
      : `explore|${ui.tab}|${activePage}|${ui.search}|${ui.category}|${ui.sort}`;
    if (nextPageKey !== currentPageKey) {
      currentPageKey = nextPageKey;
      currentMaxUnlockedIdx = INITIAL_IMAGE_LOAD - 1;
    }

    const slideCls = lastSlideDir === 'next' ? ' is-slide-next' : lastSlideDir === 'prev' ? ' is-slide-prev' : '';
    lastSlideDir = '';

    const categories = ['all', ...D.CATEGORIES];
    const isIndiaSelected = ui.tab === 'india' || ui.tab.startsWith('state:');

    const pagerActionsHtml = totalSets > 1 ? `
      <div class="re-page-actions">
        <button type="button" class="btn btn-sm btn-secondary re-pager-btn" data-re-page="${activePage - 1}" ${activePage <= 1 ? 'disabled' : ''}>‹ Prev</button>
        <span class="re-page-indicator tabular">${activePage}/${totalSets}</span>
        <button type="button" class="btn btn-sm btn-secondary re-pager-btn" data-re-page="${activePage + 1}" ${activePage >= totalSets ? 'disabled' : ''}>Next ›</button>
      </div>
    ` : '';

    const exploreToolbarHtml = `
      <section class="re-toolbar re-toolbar-compact">
        <div class="re-seg-tabs re-seg-tabs-compact" role="tablist" aria-label="Explore shortcuts">
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'all' ? ' active' : ''}" data-re-tab="all">All (${locCounts.exploreTotal})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'rare' ? ' active' : ''}" data-re-tab="rare">Rare (${locCounts.rareCount})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'vip' ? ' active' : ''}" data-re-tab="vip">VIP (${locCounts.vipCount})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${isIndiaSelected ? ' active' : ''}" data-re-tab="india">India (${locCounts.indiaCount})</button>
          ${TOP_GLOBAL_COUNTRIES.map((country) => {
            const key = `country:${country}`;
            const cnt = locCounts.countryCounts[country] || 0;
            return `<button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === key ? ' active' : ''}" data-re-tab="${U.escapeHtml(key)}">${U.escapeHtml(country)} (${cnt})</button>`;
          }).join('')}
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'country:__other__' ? ' active' : ''}" data-re-tab="country:__other__">Other (${locCounts.otherCountryCount})</button>
        </div>

        ${isIndiaSelected ? `
          <div class="re-seg-tabs re-seg-tabs-compact re-state-strip" role="tablist" aria-label="Indian states">
            <button type="button" class="re-seg-btn re-seg-btn-xs${ui.tab === 'india' ? ' active' : ''}" data-re-tab="india">All India (${locCounts.indiaCount})</button>
            ${TOP_INDIA_STATES.map((st) => {
              const key = `state:${st}`;
              const cnt = locCounts.stateCounts[st] || 0;
              return `<button type="button" class="re-seg-btn re-seg-btn-xs${ui.tab === key ? ' active' : ''}" data-re-tab="${U.escapeHtml(key)}">${U.escapeHtml(st)} (${cnt})</button>`;
            }).join('')}
            <button type="button" class="re-seg-btn re-seg-btn-xs${ui.tab === 'state:__other__' ? ' active' : ''}" data-re-tab="state:__other__">Other (${locCounts.otherIndiaCount})</button>
          </div>
        ` : ''}

        <div class="re-controls-compact">
          <input
            type="search"
            id="re-search-input"
            class="input re-search re-input-sm"
            placeholder="Search unowned city, name, #slot..."
            value="${U.escapeHtml(ui.search)}"
            aria-label="Search unowned real estate listings"
          />
          <select id="re-category-select" class="select re-select re-input-sm" aria-label="Filter by type">
            ${categories.map((cat) => `<option value="${U.escapeHtml(cat)}"${ui.category === cat ? ' selected' : ''}>${cat === 'all' ? 'All Types (12)' : U.escapeHtml(cat)}</option>`).join('')}
          </select>
        </div>

        <div class="re-sort-row" role="group" aria-label="Sort explore properties">
          ${SORT_OPTIONS.map((opt) => `<button type="button" class="re-sort-btn${ui.sort === opt.id ? ' active' : ''}" data-re-sort="${opt.id}">${opt.label}</button>`).join('')}
          <span class="re-result-count tabular">${filtered.length.toLocaleString('en-US')} left</span>
        </div>
      </section>
    `;

    const myToolbarHtml = `
      <section class="re-toolbar re-toolbar-compact">
        <div class="re-seg-tabs re-seg-tabs-compact re-owned-tabs" role="tablist" aria-label="My property filters">
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'all' ? ' active' : ''}" data-re-owned-tab="all">All (${ownedCounts.all})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'rare' ? ' active' : ''}" data-re-owned-tab="rare">Rare (${ownedCounts.rare})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'vip' ? ' active' : ''}" data-re-owned-tab="vip">VIP (${ownedCounts.vip})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'rented' ? ' active' : ''}" data-re-owned-tab="rented">On Rent (${ownedCounts.rented})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'listed' ? ' active' : ''}" data-re-owned-tab="listed">Listed (${ownedCounts.listed})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'vacant' ? ' active' : ''}" data-re-owned-tab="vacant">Not Listed (${ownedCounts.vacant})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'india' ? ' active' : ''}" data-re-owned-tab="india">India (${ownedCounts.india})</button>
          <button type="button" class="re-seg-btn re-seg-btn-sm${ui.ownedTab === 'global' ? ' active' : ''}" data-re-owned-tab="global">Global (${ownedCounts.global})</button>
        </div>

        <div class="re-controls-compact">
          <input
            type="search"
            id="re-owned-search-input"
            class="input re-search re-input-sm"
            placeholder="Search my properties..."
            value="${U.escapeHtml(ui.ownedSearch)}"
            aria-label="Search my properties"
          />
          <select id="re-owned-category-select" class="select re-select re-input-sm" aria-label="Filter owned by type">
            ${categories.map((cat) => `<option value="${U.escapeHtml(cat)}"${ui.ownedCategory === cat ? ' selected' : ''}>${cat === 'all' ? 'All Types (12)' : U.escapeHtml(cat)}</option>`).join('')}
          </select>
        </div>

        <div class="re-sort-row" role="group" aria-label="Sort my properties">
          ${OWNED_SORT_OPTIONS.map((opt) => `<button type="button" class="re-sort-btn${ui.ownedSort === opt.id ? ' active' : ''}" data-re-owned-sort="${opt.id}">${opt.label}</button>`).join('')}
          <span class="re-result-count tabular">${filtered.length.toLocaleString('en-US')} owned</span>
        </div>

        ${ownedCounts.all > 0 ? `
          <div class="re-bulk-bar">
            <div class="re-bulk-actions">
              <button type="button" class="btn btn-sm btn-rem" id="re-offer-all-btn" ${ownedCounts.vacant === 0 ? 'disabled' : ''}>
                Rent All${ownedCounts.vacant > 0 ? ` (${ownedCounts.vacant})` : ''}
              </button>
              ${ownedCounts.listed > 0 ? `
                <button type="button" class="btn btn-sm btn-secondary" id="re-stop-all-btn">
                  Stop (${ownedCounts.listed})
                </button>
              ` : ''}
              <button type="button" class="btn btn-sm btn-secondary" id="re-loan-btn">
                ${U.icon('lock')} Loan
              </button>
            </div>
            <span class="re-auto-badge tabular">Live · /sec</span>
          </div>
        ` : ''}
      </section>
    `;

    const emptyHtml = isMySection
      ? (ownedCounts.all === 0
        ? `
          <div class="card re-empty">
            <h3>No properties owned yet</h3>
            <p class="text-secondary">Buy properties from Explore and they will move here to manage.</p>
            <button type="button" class="btn btn-primary btn-sm" id="re-go-explore">Go to Explore</button>
          </div>
        `
        : `
          <div class="card re-empty">
            <h3>No matching owned properties</h3>
            <p class="text-secondary">Try switching your status filter or clearing the search box.</p>
            <button type="button" class="btn btn-primary btn-sm" id="re-reset-owned-filters">Show All Owned</button>
          </div>
        `)
      : (locCounts.exploreTotal === 0
        ? `
          <div class="card re-empty">
            <h3>You own all 1,000 properties</h3>
            <p class="text-secondary">Every slot has moved into My Property.</p>
            <button type="button" class="btn btn-primary btn-sm" id="re-go-my">Open My Property</button>
          </div>
        `
        : `
          <div class="card re-empty">
            <h3>No unowned slots left here</h3>
            <p class="text-secondary">Try clearing your search or choosing another Explore shortcut.</p>
            <button type="button" class="btn btn-primary btn-sm" id="re-reset-filters">Reset Filters</button>
          </div>
        `);

    container.innerHTML = `
      <div class="stack-sm re-shell">
        <section class="re-hero re-hero-compact card">
          <div class="re-hero-balances">
            <div class="re-hero-left">
              <span class="re-stat-label">Owned Value</span>
              <div class="re-hero-val-row tabular">
                <strong class="re-stat-value" id="re-hero-val-value">${U.formatSmartMoney(stats.portfolioValue)}</strong>
                <span class="re-hero-pill" id="re-hero-owned-pill">${stats.ownedCount} owned · +4%/month (30 game days)</span>
              </div>
            </div>
            <div class="re-hero-rem">
              <span class="re-stat-label re-rem-label">REM Balance</span>
              <div class="re-hero-val-row tabular">
                <strong class="re-stat-value text-amber" id="re-hero-rem-value">${U.formatRem(stats.remBalance)}</strong>
                <span class="re-hero-rem-note">Rent · Rare Only</span>
              </div>
            </div>
          </div>
        </section>

        <nav class="re-section-switch" role="tablist" aria-label="Real Estate sections">
          <button type="button" class="re-section-btn${isMapSection ? ' active' : ''}" data-re-section="map" role="tab" aria-selected="${isMapSection}">
            <span>World 3D</span>
            <span class="re-section-count tabular">1,000</span>
          </button>
          <button type="button" class="re-section-btn${!isMySection && !isMapSection ? ' active' : ''}" data-re-section="explore" role="tab" aria-selected="${!isMySection && !isMapSection}">
            <span>Explore</span>
            <span class="re-section-count tabular" id="re-sec-count-explore">${locCounts.exploreTotal.toLocaleString('en-US')}</span>
          </button>
          <button type="button" class="re-section-btn${isMySection ? ' active' : ''}" data-re-section="my" role="tab" aria-selected="${isMySection}">
            <span>My Property</span>
            <span class="re-section-count tabular" id="re-sec-count-my">${ownedCounts.all.toLocaleString('en-US')}</span>
          </button>
        </nav>

        ${isMapSection ? `
          <div id="re-globe-root" class="re-globe-root"></div>
        ` : `
          ${isMySection ? myToolbarHtml : exploreToolbarHtml}

          ${totalSets > 1 ? `
            <div class="re-pager-bar tabular">
              <span class="text-secondary re-swipe-copy">${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString('en-US')} · ←→</span>
              ${pagerActionsHtml}
            </div>
          ` : ''}

          <div id="re-swipe-zone" class="re-swipe-zone">
            ${pageItems.length === 0 ? emptyHtml : `
              <div class="re-grid${slideCls}">
                ${pageItems.map((prop, idx) => renderCard(prop, re.owned[prop.id] || null, state, idx, currentDay)).join('')}
              </div>
            `}
          </div>

          ${totalSets > 1 ? `
            <div class="re-pager-bar re-pager-bar-bottom tabular">
              <span class="text-secondary re-swipe-copy">${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString('en-US')}</span>
              ${pagerActionsHtml}
            </div>
          ` : ''}
        `}
      </div>
    `;

    if (isMapSection) {
      const globeRoot = container.querySelector('#re-globe-root');
      if (globeRoot && global.DTGlobe && typeof global.DTGlobe.mount === 'function') {
        global.DTGlobe.mount(globeRoot, {
          app,
          initialFilter: 'all',
          onSelectProperty: (propId) => openPropertyModal(app, propId),
          onSelectLocation: (locInfo) => openCityPropertiesModal(app, locInfo),
          getOwnedMap: () => ensureRealEstate(app.state).owned,
          formatPrice: (prop) => formatPropertyMoney(prop, prop.price)
        });
      }
    } else {
      preventImageZoom(container);
      setupScrollLazyLoader(container);
      setupSwipePager(container.querySelector('#re-swipe-zone'), totalSets, app);
    }

    const offerAllBtn = container.querySelector('#re-offer-all-btn');
    if (offerAllBtn) {
      offerAllBtn.addEventListener('click', () => offerAllForRent(app));
    }

    const stopAllBtn = container.querySelector('#re-stop-all-btn');
    if (stopAllBtn) {
      stopAllBtn.addEventListener('click', () => stopAllListings(app));
    }

    const loanBtn = container.querySelector('#re-loan-btn');
    if (loanBtn) {
      loanBtn.addEventListener('click', () => {
        if (typeof app.showLoanModal === 'function') app.showLoanModal();
      });
    }

    container.querySelectorAll('[data-re-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSec = btn.getAttribute('data-re-section');
        if (nextSec && nextSec !== ui.section) {
          ui.section = nextSec;
          render(app);
          window.scrollTo(0, 0);
        }
      });
    });

    container.querySelectorAll('[data-re-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.tab = btn.getAttribute('data-re-tab');
        ui.page = 1;
        render(app);
      });
    });

    container.querySelectorAll('[data-re-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.sort = btn.getAttribute('data-re-sort');
        ui.page = 1;
        render(app);
      });
    });

    container.querySelectorAll('[data-re-owned-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.ownedTab = btn.getAttribute('data-re-owned-tab');
        ui.ownedPage = 1;
        render(app);
      });
    });

    container.querySelectorAll('[data-re-owned-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.ownedSort = btn.getAttribute('data-re-owned-sort');
        ui.ownedPage = 1;
        render(app);
      });
    });

    const searchInput = container.querySelector('#re-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        ui.search = e.target.value;
        ui.page = 1;
        const pos = e.target.selectionStart;
        render(app);
        const ref = document.getElementById('re-search-input');
        if (ref) {
          ref.focus();
          try { ref.setSelectionRange(pos, pos); } catch (_) {}
        }
      });
    }

    const ownedSearchInput = container.querySelector('#re-owned-search-input');
    if (ownedSearchInput) {
      ownedSearchInput.addEventListener('input', (e) => {
        ui.ownedSearch = e.target.value;
        ui.ownedPage = 1;
        const pos = e.target.selectionStart;
        render(app);
        const ref = document.getElementById('re-owned-search-input');
        if (ref) {
          ref.focus();
          try { ref.setSelectionRange(pos, pos); } catch (_) {}
        }
      });
    }

    const catSelect = container.querySelector('#re-category-select');
    if (catSelect) {
      catSelect.addEventListener('change', (e) => {
        ui.category = e.target.value;
        ui.page = 1;
        render(app);
      });
    }

    const ownedCatSelect = container.querySelector('#re-owned-category-select');
    if (ownedCatSelect) {
      ownedCatSelect.addEventListener('change', (e) => {
        ui.ownedCategory = e.target.value;
        ui.ownedPage = 1;
        render(app);
      });
    }

    const resetBtn = container.querySelector('#re-reset-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        ui.tab = 'rare';
        ui.search = '';
        ui.category = 'all';
        ui.sort = 'price_asc';
        ui.page = 1;
        render(app);
      });
    }

    const resetOwnedBtn = container.querySelector('#re-reset-owned-filters');
    if (resetOwnedBtn) {
      resetOwnedBtn.addEventListener('click', () => {
        ui.ownedTab = 'all';
        ui.ownedSearch = '';
        ui.ownedCategory = 'all';
        ui.ownedSort = 'value_desc';
        ui.ownedPage = 1;
        render(app);
      });
    }

    const goExploreBtn = container.querySelector('#re-go-explore');
    if (goExploreBtn) {
      goExploreBtn.addEventListener('click', () => {
        ui.section = 'explore';
        render(app);
      });
    }

    const goMyBtn = container.querySelector('#re-go-my');
    if (goMyBtn) {
      goMyBtn.addEventListener('click', () => {
        ui.section = 'my';
        render(app);
      });
    }

    container.querySelectorAll('[data-re-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPage = Number(btn.getAttribute('data-re-page'));
        if (nextPage >= 1 && nextPage <= totalSets) {
          lastSlideDir = nextPage > ui[activePageKey] ? 'next' : 'prev';
          ui[activePageKey] = nextPage;
          render(app);
          window.scrollTo(0, 0);
        }
      });
    });

    container.querySelectorAll('[data-re-action="buy"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        buyProperty(app, btn.getAttribute('data-re-id'));
      });
    });

    container.querySelectorAll('[data-re-action="open"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openPropertyModal(app, btn.getAttribute('data-re-id'));
      });
    });

    container.querySelectorAll('[data-re-open]').forEach((el) => {
      const open = () => openPropertyModal(app, el.getAttribute('data-re-open'));
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    });
  }

  global.DTRealEstate = {
    ensureRealEstate,
    getPortfolioStats,
    getTotalAssetValue,
    getLoanablePropertyList,
    forceSellPropertyForLoan,
    tick,
    toggleRentListing,
    offerAllForRent,
    stopAllListings,
    buyProperty,
    upgradeProperty,
    sellProperty,
    openPropertyModal,
    render
  };
})(window);

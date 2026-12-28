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
  const RENT_CHANCE = 0.05;               // 5% chance to get a tenant
  const MIN_LEASE_DAYS = 3;               // random short lease centered around 5 days
  const MAX_LEASE_DAYS = 7;               // 3, 4, 5, 6, or 7 game days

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

  const ui = {
    tab: 'rare', // 'rare' | 'vip' | 'owned' | 'all' | 'india' | 'state:<name>' | 'state:__other__' | 'country:<name>' | 'country:__other__'
    search: '',
    category: 'all',
    sort: 'price_asc',
    page: 1
  };

  function getCurrentGameDay(state) {
    if (state && state.account && state.account.createdAt) {
      return C.getGameClock(state.account.createdAt).day;
    }
    return 1;
  }

  function ensureRealEstate(state) {
    if (!state.realEstate || typeof state.realEstate !== 'object') {
      state.realEstate = {
        owned: {},
        totalRentCollected: 0,
        totalInvested: 0
      };
    }
    if (!state.realEstate.owned || typeof state.realEstate.owned !== 'object') {
      state.realEstate.owned = {};
    }
    if (!Number.isFinite(Number(state.realEstate.totalRentCollected))) {
      state.realEstate.totalRentCollected = 0;
    }
    if (!Number.isFinite(Number(state.realEstate.totalInvested))) {
      state.realEstate.totalInvested = 0;
    }
    return state.realEstate;
  }

  function getLevelMultiplier(level) {
    const lv = Math.max(1, Math.min(MAX_PROPERTY_LEVEL, Number(level) || 1));
    return 1 + (lv - 1) * UPGRADE_RENT_BONUS;
  }

  function getEffectiveLeaseRentPerDay(prop, ownedEntry) {
    const lv = ownedEntry ? ownedEntry.level || 1 : 1;
    return Math.max(500, Math.round(prop.rentPerDay * getLevelMultiplier(lv)));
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
    const currentValue = Math.round(baseInvested * Math.pow(1 + MONTHLY_APPRECIATION_RATE, monthsHeld));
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

  function rollTenantLease(entry, rollDay) {
    entry.lastRentRollDay = rollDay;
    if (Math.random() < RENT_CHANCE) {
      const span = MAX_LEASE_DAYS - MIN_LEASE_DAYS + 1;
      const duration = MIN_LEASE_DAYS + Math.floor(Math.random() * span); // 3..7 random days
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
    let pendingRent = 0;
    let activeLeases = 0;
    let listedCount = 0;

    ids.forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active') return;
      ownedCount += 1;
      portfolioValue += getAppreciationInfo(prop, entry, currentDay).currentValue;
      pendingRent += Math.floor(Number(entry.accruedRent) || 0);
      if (isLeaseActive(entry, currentDay)) activeLeases += 1;
      else if (entry.listedForRent) listedCount += 1;
    });

    return {
      ownedCount,
      portfolioValue,
      pendingRent,
      activeLeases,
      listedCount,
      totalRentCollected: Math.round(re.totalRentCollected || 0)
    };
  }

  function getTotalAssetValue(state) {
    return getPortfolioStats(state).portfolioValue;
  }

  function tick(app, elapsedSec) {
    if (!app || !app.state || elapsedSec <= 0) return false;
    const re = ensureRealEstate(app.state);
    const ids = Object.keys(re.owned);
    if (ids.length === 0) return false;

    const currentDay = getCurrentGameDay(app.state);
    const secondsPerDay = (C.MS_PER_GAME_DAY || 600000) / 1000;
    const dayFraction = Math.min(30, elapsedSec / secondsPerDay);
    let changed = false;

    ids.forEach((id) => {
      const prop = D.PROPERTY_MAP.get(id);
      const entry = re.owned[id];
      if (!prop || !entry || prop.status !== 'active') return;

      // Track monthly appreciation transition so UI refreshes when +4% kicks in
      const monthsNow = Math.floor(Math.max(0, currentDay - (Number(entry.boughtDay) || currentDay)) / GAME_DAYS_PER_MONTH);
      if (entry._lastMonthSeen !== monthsNow) {
        entry._lastMonthSeen = monthsNow;
        changed = true;
      }

      // Accrue rent ONLY when an active random tenant lease is running
      if (isLeaseActive(entry, currentDay)) {
        const before = Math.floor(Number(entry.accruedRent) || 0);
        const daysLeft = Math.max(0, Number(entry.rentedUntilDay) - currentDay);
        const billableFraction = Math.min(dayFraction, daysLeft);
        if (billableFraction > 0) {
          const gain = getEffectiveLeaseRentPerDay(prop, entry) * billableFraction;
          entry.accruedRent = (Number(entry.accruedRent) || 0) + gain;
          const after = Math.floor(entry.accruedRent);
          if (after > before) changed = true;
        }
      } else if (entry.rentedUntilDay && currentDay >= entry.rentedUntilDay) {
        // Lease finished cleanly
        entry.rentedUntilDay = 0;
        entry.leaseDurationDays = 0;
        changed = true;
      }

      // If listed for rent and currently vacant, roll 5% chance once per new game day
      if (entry.listedForRent && !isLeaseActive(entry, currentDay)) {
        const lastRoll = Math.floor(Number(entry.lastRentRollDay) || 0);
        if (currentDay > lastRoll) {
          const startRoll = lastRoll > 0 ? Math.max(lastRoll + 1, currentDay - 60) : currentDay;
          for (let d = startRoll; d <= currentDay; d++) {
            const wonDays = rollTenantLease(entry, d);
            if (wonDays > 0) {
              // If lease caught up partially offline, credit elapsed whole days inside that lease
              const completedInLease = Math.min(wonDays, Math.max(0, currentDay - d));
              if (completedInLease > 0) {
                const caughtUp = getEffectiveLeaseRentPerDay(prop, entry) * completedInLease;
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
          changed = true;
        }
      }
    });

    return changed;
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
      wonDays = rollTenantLease(entry, currentDay);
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

  function collectAllRent(app) {
    const state = app.state;
    const re = ensureRealEstate(state);
    let collected = 0;
    let propCount = 0;

    Object.keys(re.owned).forEach((id) => {
      const entry = re.owned[id];
      const whole = Math.floor(Number(entry && entry.accruedRent) || 0);
      if (whole >= 1) {
        entry.accruedRent = Math.max(0, entry.accruedRent - whole);
        entry.totalRentEarned = (Number(entry.totalRentEarned) || 0) + whole;
        collected += whole;
        propCount += 1;
      }
    });

    if (collected <= 0) return;

    state.cash = C.roundMoney(state.cash + collected);
    state.lifetimeEarnings = C.roundMoney(state.lifetimeEarnings + collected);
    re.totalRentCollected = C.roundMoney((re.totalRentCollected || 0) + collected);
    S.addLedgerEntry(state, 'task', 'Lease Rent Collected', `${propCount} propert${propCount === 1 ? 'y' : 'ies'}`, collected);
    S.recordHistorySnapshot(state, false);
    U.playSound('sale');
    U.showCashFloat(collected);
    app.onStateChanged();
  }

  function buyProperty(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    if (!prop || prop.status !== 'active') return false;
    if (re.owned[propId]) return false;
    if (state.cash < prop.price) {
      U.playSound('error');
      return false;
    }

    const currentDay = getCurrentGameDay(state);
    state.cash = C.roundMoney(state.cash - prop.price);
    re.owned[propId] = {
      boughtDay: currentDay,
      boughtPrice: prop.price,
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
    re.totalInvested = C.roundMoney((re.totalInvested || 0) + prop.price);
    S.addLedgerEntry(state, 'upgrade', 'Property Purchased', `${D.formatSlotNumber(prop.slot)} · ${prop.name}`, -prop.price);
    S.recordHistorySnapshot(state, true);
    U.playSound('upgrade');
    U.showCashFloat(-prop.price);
    app.onStateChanged();
    return true;
  }

  function upgradeProperty(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    const entry = re.owned[propId];
    if (!prop || !entry) return false;

    const cost = getUpgradeCost(prop, entry);
    if (cost === null || state.cash < cost) {
      U.playSound('error');
      return false;
    }

    state.cash = C.roundMoney(state.cash - cost);
    entry.level = (entry.level || 1) + 1;
    entry.upgradeSpent = (Number(entry.upgradeSpent) || 0) + cost;
    re.totalInvested = C.roundMoney((re.totalInvested || 0) + cost);
    S.addLedgerEntry(state, 'upgrade', 'Property Upgraded', `${prop.name} → Lv ${entry.level}`, -cost);
    S.recordHistorySnapshot(state, false);
    U.playSound('upgrade');
    U.showCashFloat(-cost);
    app.onStateChanged();
    return true;
  }

  function sellProperty(app, propId) {
    const state = app.state;
    const re = ensureRealEstate(state);
    const prop = D.PROPERTY_MAP.get(propId);
    const entry = re.owned[propId];
    if (!prop || !entry) return false;

    const currentDay = getCurrentGameDay(state);
    const pending = Math.floor(Number(entry.accruedRent) || 0);
    const appInfo = getAppreciationInfo(prop, entry, currentDay);
    const salePrice = appInfo.currentValue;
    const totalPayout = salePrice + pending;

    delete re.owned[propId];
    state.cash = C.roundMoney(state.cash + totalPayout);
    if (pending > 0) {
      state.lifetimeEarnings = C.roundMoney(state.lifetimeEarnings + pending);
      re.totalRentCollected = C.roundMoney((re.totalRentCollected || 0) + pending);
    }
    S.addLedgerEntry(
      state,
      'task',
      'Property Sold',
      `${prop.name}${appInfo.gain > 0 ? ` (+${appInfo.gainPct}% value)` : ''}${pending > 0 ? ` + lease rent` : ''}`,
      totalPayout
    );
    S.recordHistorySnapshot(state, true);
    U.playSound('sale');
    U.showCashFloat(totalPayout);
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

  function getLocationShortcutCounts() {
    const stateCounts = {};
    const countryCounts = {};
    let otherIndiaCount = 0;
    let otherCountryCount = 0;

    D.ALL_SLOTS.forEach((p) => {
      if (p.country === 'India') {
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

    return { stateCounts, otherIndiaCount, countryCounts, otherCountryCount };
  }

  function getFilteredItems(state) {
    const re = ensureRealEstate(state);
    const q = ui.search.trim().toLowerCase();

    let list = D.ALL_SLOTS.filter((p) => {
      if (ui.tab === 'rare') return p.tier === 'rare';
      if (ui.tab === 'vip') return p.tier === 'vip';
      if (ui.tab === 'owned') return Boolean(re.owned[p.id]);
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
      list = list.filter((p) => {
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
      });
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

    const appInfo = getAppreciationInfo(prop, entry, currentDay);
    const leaseRent = getEffectiveLeaseRentPerDay(prop, entry);
    const upgCost = entry ? getUpgradeCost(prop, entry) : null;
    const pending = entry ? Math.floor(Number(entry.accruedRent) || 0) : 0;
    const activeLease = isLeaseActive(entry, currentDay);
    const leaseDaysLeft = activeLease ? Math.max(0, Number(entry.rentedUntilDay) - currentDay) : 0;
    const canBuy = !entry && state.cash >= prop.price;
    const canUpgrade = entry && upgCost !== null && state.cash >= upgCost;

    let rentBoxHtml = '';
    if (entry) {
      if (activeLease) {
        rentBoxHtml = `
          <div class="re-rent-note is-active tabular">
            Tenant active · <strong>${leaseDaysLeft} game day${leaseDaysLeft === 1 ? '' : 's'} left</strong> (of ${entry.leaseDurationDays || leaseDaysLeft}d lease) · Pays ${U.formatSmartMoney(leaseRent)}/day
          </div>
        `;
      } else if (entry.listedForRent) {
        rentBoxHtml = `
          <div class="re-rent-note is-listed tabular">
            Listed for rent · <strong>5% chance</strong> each game day for a random 3–7 day lease (${U.formatSmartMoney(leaseRent)}/day if rented).
          </div>
        `;
      } else {
        rentBoxHtml = `
          <div class="re-rent-note tabular">
            No automatic rent. Property value grows <strong>+4% every game month</strong>. You can offer it for rent anytime (5% chance for a ~5-day lease).
          </div>
        `;
      }
    }

    const fullPriceLine = prop.price >= 1e9 ? ` title="$${Math.round(prop.price).toLocaleString('en-US')}"` : '';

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
              <div class="pstat-label">${entry ? 'Current Value' : 'Purchase Price'}</div>
              <div class="pstat-val tabular"${fullPriceLine}>${U.formatSmartMoney(entry ? appInfo.currentValue : prop.price)}</div>
            </div>
            <div>
              <div class="pstat-label">${entry ? 'Monthly Growth' : 'Value Growth'}</div>
              <div class="pstat-val tabular text-green">+4% / mo</div>
            </div>
            <div>
              <div class="pstat-label">${entry ? `Level ${entry.level}/${MAX_PROPERTY_LEVEL}` : 'Rent Chance'}</div>
              <div class="pstat-val tabular">${entry ? (appInfo.gain > 0 ? `+${appInfo.gainPct}%` : `${appInfo.daysToNextMonth}d left`) : '5% (~5d)'}</div>
            </div>
          </div>
          ${entry ? `
            <div class="re-owned-actions">
              ${rentBoxHtml}
              <div class="re-owned-row">
                <div>
                  <div class="form-label">Tenant Lease (Optional)</div>
                  <div class="form-hint tabular">${activeLease ? `Earned so far: ${U.formatSmartMoney(entry.totalRentEarned || 0)}` : `Potential rent: ${U.formatSmartMoney(leaseRent)}/day`}</div>
                </div>
                <div class="btn-row">
                  ${pending >= 1 ? `<button type="button" class="btn btn-primary btn-sm" id="re-modal-collect">Collect ${U.formatSmartMoney(pending)}</button>` : ''}
                  ${activeLease ? '' : `<button type="button" class="btn btn-sm ${entry.listedForRent ? 'btn-secondary' : 'btn-primary'}" id="re-modal-toggle-rent">${entry.listedForRent ? 'Stop Listing' : 'Offer for Rent'}</button>`}
                </div>
              </div>
              <div class="re-owned-row">
                <div>
                  <div class="form-label">${upgCost !== null ? `Upgrade to Lv ${entry.level + 1} (raises value & lease rent)` : 'Max Level Reached'}</div>
                  <div class="form-hint tabular">${upgCost !== null ? `Cost: ${U.formatSmartMoney(upgCost)}` : '+100% lease rent bonus active'}</div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" id="re-modal-upgrade" ${canUpgrade ? '' : 'disabled'}>${upgCost !== null ? 'Upgrade' : 'Maxed'}</button>
              </div>
            </div>
          ` : `
            <div class="form-hint tabular">
              ${canBuy
                ? `Value grows +4% every game month after purchase. Optional rent listing gives a 5% chance for a random 3–7 day lease (${U.formatSmartMoney(leaseRent)}/day).`
                : `Need ${U.formatSmartMoney(prop.price - state.cash)} more cash. Value grows +4% every game month after purchase.`}
            </div>
          `}
        </div>
        <div class="modal-footer">
          ${entry ? `
            <button type="button" class="btn btn-danger" id="re-modal-sell" style="margin-right:auto;">Sell (${U.formatSmartMoney(appInfo.currentValue)})</button>
            <button type="button" class="btn btn-secondary" data-close>Close</button>
          ` : `
            <button type="button" class="btn btn-secondary" data-close>Cancel</button>
            <button type="button" class="btn btn-primary" id="re-modal-buy" ${canBuy ? '' : 'disabled'}>Buy (${U.formatSmartMoney(prop.price)})</button>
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

    const collectBtn = backdrop.querySelector('#re-modal-collect');
    if (collectBtn) {
      collectBtn.addEventListener('click', () => {
        collectAllRent(app);
        close();
        openPropertyModal(app, propId);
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
          message: `You will receive ${U.formatSmartMoney(appInfo.currentValue)}${appInfo.gain > 0 ? ` (includes +${U.formatSmartMoney(appInfo.gain)} growth)` : ''}${pending > 0 ? ` plus ${U.formatSmartMoney(pending)} lease rent` : ''}.`,
          confirmText: 'Sell Property',
          danger: true,
          onConfirm: () => sellProperty(app, propId)
        });
      });
    }

    root.innerHTML = '';
    root.appendChild(backdrop);
  }

  function renderCard(prop, entry, cash, cardIdx, currentDay) {
    const canAfford = !entry && cash >= prop.price;
    const tierClass = prop.tier === 'rare' ? ' re-card-rare' : prop.tier === 'vip' ? ' re-card-vip' : '';
    const kickerRegion = prop.slotScope === 'Global' ? prop.country : prop.state;

    const appInfo = entry ? getAppreciationInfo(prop, entry, currentDay) : null;
    const activeLease = entry ? isLeaseActive(entry, currentDay) : false;
    const pending = entry ? Math.floor(Number(entry.accruedRent) || 0) : 0;
    const leaseDaysLeft = activeLease ? Math.max(0, Number(entry.rentedUntilDay) - currentDay) : 0;

    let statusText = canAfford ? 'Affordable' : `${prop.sqft.toLocaleString('en-US')} sq ft`;
    let statusClass = canAfford ? 'text-secondary' : 'text-muted';
    if (entry) {
      if (pending >= 1) {
        statusText = `+${U.formatSmartMoney(pending)} ready`;
        statusClass = 'text-green';
      } else if (activeLease) {
        statusText = `Rented · ${leaseDaysLeft}d left`;
        statusClass = 'text-green';
      } else if (entry.listedForRent) {
        statusText = 'Listed (5% chance)';
        statusClass = 'text-secondary';
      } else if (appInfo.gain > 0) {
        statusText = `+${appInfo.gainPct}% value`;
        statusClass = 'text-green';
      } else {
        statusText = `Lv ${entry.level} · Owned`;
        statusClass = 'text-muted';
      }
    }

    const displayVal = entry ? appInfo.currentValue : prop.price;
    const formattedVal = U.formatSmartMoney(displayVal);
    const isLongVal = formattedVal.length > 15;

    return `
      <article class="re-card${tierClass}${entry ? ' re-card-owned' : ''}" data-re-open="${U.escapeHtml(prop.id)}" data-re-card-idx="${cardIdx}" tabindex="0" role="button" aria-label="View ${U.escapeHtml(prop.name)}">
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
              <span class="re-metric-lbl">${entry ? 'Current Value' : 'Price'}</span>
              <strong class="re-metric-val${isLongVal ? ' is-long-val' : ''}">${formattedVal}</strong>
            </div>
          </div>
          <div class="re-card-foot">
            <span class="tabular ${statusClass}">${statusText}</span>
            <button
              type="button"
              class="btn btn-sm ${entry ? 'btn-secondary' : canAfford ? 'btn-primary' : 'btn-secondary'}"
              data-re-action="${entry ? 'open' : 'buy'}"
              data-re-id="${U.escapeHtml(prop.id)}"
              ${!entry && !canAfford ? 'disabled' : ''}
            >${entry ? 'Manage' : 'Buy'}</button>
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
      if (dx < 0 && ui.page < totalSets) {
        ui.page += 1;
        lastSlideDir = 'next';
        render(app);
        window.scrollTo(0, 0);
      } else if (dx > 0 && ui.page > 1) {
        ui.page -= 1;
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
    const filtered = getFilteredItems(state);

    const totalSets = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (ui.page > totalSets) ui.page = totalSets;
    if (ui.page < 1) ui.page = 1;
    const startIdx = (ui.page - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    const nextPageKey = `${ui.tab}|${ui.page}|${ui.search}|${ui.category}|${ui.sort}`;
    if (nextPageKey !== currentPageKey) {
      currentPageKey = nextPageKey;
      currentMaxUnlockedIdx = INITIAL_IMAGE_LOAD - 1;
    }

    const slideCls = lastSlideDir === 'next' ? ' is-slide-next' : lastSlideDir === 'prev' ? ' is-slide-prev' : '';
    lastSlideDir = '';

    const indiaPct = ((D.ACTIVE_INDIA_COUNT / D.TOTAL_SLOTS) * 100).toFixed(0);
    const globalPct = ((D.ACTIVE_GLOBAL_COUNT / D.TOTAL_SLOTS) * 100).toFixed(0);

    const categories = ['all', ...D.CATEGORIES];
    const locCounts = getLocationShortcutCounts();
    const isIndiaSelected = ui.tab === 'india' || ui.tab.startsWith('state:');

    const pagerActionsHtml = totalSets > 1 ? `
      <div class="re-page-actions">
        <button type="button" class="btn btn-sm btn-secondary re-pager-btn" data-re-page="${ui.page - 1}" ${ui.page <= 1 ? 'disabled' : ''}>‹ Prev</button>
        <span class="re-page-indicator tabular">${ui.page}/${totalSets}</span>
        <button type="button" class="btn btn-sm btn-secondary re-pager-btn" data-re-page="${ui.page + 1}" ${ui.page >= totalSets ? 'disabled' : ''}>Next ›</button>
      </div>
    ` : '';

    container.innerHTML = `
      <div class="stack-sm re-shell">
        <section class="re-hero re-hero-compact card">
          <div class="re-hero-left">
            <span class="re-stat-label">Owned Value</span>
            <div class="re-hero-val-row tabular">
              <strong class="re-stat-value">${U.formatSmartMoney(stats.portfolioValue)}</strong>
              <span class="re-hero-pill">${stats.ownedCount} owned · +4%/month (30 game days)</span>
            </div>
          </div>
          ${stats.pendingRent >= 1 ? `
            <button type="button" class="btn btn-primary btn-sm" id="re-collect-all-btn">
              ${U.icon('wallet')} Collect ${U.formatSmartMoney(stats.pendingRent)}
            </button>
          ` : ''}
        </section>

        <section class="re-toolbar re-toolbar-compact">
          <div class="re-seg-tabs re-seg-tabs-compact" role="tablist" aria-label="Primary shortcuts">
            <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'rare' ? ' active' : ''}" data-re-tab="rare">Rare (${D.RARE_COUNT})</button>
            <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'vip' ? ' active' : ''}" data-re-tab="vip">VIP (${D.VIP_COUNT})</button>
            <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'owned' ? ' active' : ''}" data-re-tab="owned">Owned (${stats.ownedCount})</button>
            <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'all' ? ' active' : ''}" data-re-tab="all">All</button>
            <button type="button" class="re-seg-btn re-seg-btn-sm${isIndiaSelected ? ' active' : ''}" data-re-tab="india">India (${D.ACTIVE_INDIA_COUNT})</button>
            ${TOP_GLOBAL_COUNTRIES.map((country) => {
              const key = `country:${country}`;
              const cnt = locCounts.countryCounts[country] || 0;
              return `<button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === key ? ' active' : ''}" data-re-tab="${U.escapeHtml(key)}">${U.escapeHtml(country)} (${cnt})</button>`;
            }).join('')}
            <button type="button" class="re-seg-btn re-seg-btn-sm${ui.tab === 'country:__other__' ? ' active' : ''}" data-re-tab="country:__other__">Other (${locCounts.otherCountryCount})</button>
          </div>

          ${isIndiaSelected ? `
            <div class="re-seg-tabs re-seg-tabs-compact re-state-strip" role="tablist" aria-label="Indian states">
              <button type="button" class="re-seg-btn re-seg-btn-xs${ui.tab === 'india' ? ' active' : ''}" data-re-tab="india">All India (${D.ACTIVE_INDIA_COUNT})</button>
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
              placeholder="Search city, name, #slot..."
              value="${U.escapeHtml(ui.search)}"
              aria-label="Search real estate listings"
            />
            <select id="re-category-select" class="select re-select re-input-sm" aria-label="Filter by type">
              ${categories.map((cat) => `<option value="${U.escapeHtml(cat)}"${ui.category === cat ? ' selected' : ''}>${cat === 'all' ? 'All Types (12)' : U.escapeHtml(cat)}</option>`).join('')}
            </select>
          </div>

          <div class="re-sort-row" role="group" aria-label="Sort properties">
            ${SORT_OPTIONS.map((opt) => `<button type="button" class="re-sort-btn${ui.sort === opt.id ? ' active' : ''}" data-re-sort="${opt.id}">${opt.label}</button>`).join('')}
            <span class="re-result-count tabular">${filtered.length.toLocaleString('en-US')} found</span>
          </div>
        </section>

        ${totalSets > 1 ? `
          <div class="re-pager-bar tabular">
            <span class="text-secondary re-swipe-copy">${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString('en-US')} · ←→</span>
            ${pagerActionsHtml}
          </div>
        ` : ''}

        <div id="re-swipe-zone" class="re-swipe-zone">
          ${pageItems.length === 0 ? `
            <div class="card re-empty">
              <h3>${ui.tab === 'owned' ? 'No properties owned yet' : 'No matching slots found'}</h3>
              <p class="text-secondary">${ui.tab === 'owned' ? 'Start from $100K apartments & plots and grow +4% every game month.' : 'Try clearing your search query or switching shortcuts.'}</p>
              <button type="button" class="btn btn-primary btn-sm" id="re-reset-filters">${ui.tab === 'owned' ? 'Browse Rare' : 'Reset Filters'}</button>
            </div>
          ` : `
            <div class="re-grid${slideCls}">
              ${pageItems.map((prop, idx) => renderCard(prop, re.owned[prop.id] || null, state.cash, idx, currentDay)).join('')}
            </div>
          `}
        </div>

        ${totalSets > 1 ? `
          <div class="re-pager-bar re-pager-bar-bottom tabular">
            <span class="text-secondary re-swipe-copy">${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString('en-US')}</span>
            ${pagerActionsHtml}
          </div>
        ` : ''}
      </div>
    `;

    preventImageZoom(container);
    setupScrollLazyLoader(container);
    setupSwipePager(container.querySelector('#re-swipe-zone'), totalSets, app);

    const collectBtn = container.querySelector('#re-collect-all-btn');
    if (collectBtn) {
      collectBtn.addEventListener('click', () => collectAllRent(app));
    }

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

    const catSelect = container.querySelector('#re-category-select');
    if (catSelect) {
      catSelect.addEventListener('change', (e) => {
        ui.category = e.target.value;
        ui.page = 1;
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

    container.querySelectorAll('[data-re-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPage = Number(btn.getAttribute('data-re-page'));
        if (nextPage >= 1 && nextPage <= totalSets) {
          lastSlideDir = nextPage > ui.page ? 'next' : 'prev';
          ui.page = nextPage;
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
    tick,
    toggleRentListing,
    collectAllRent,
    buyProperty,
    upgradeProperty,
    sellProperty,
    render
  };
})(window);

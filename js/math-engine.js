/* ==========================================================================
   DASATREND — Modular Math & Performance Engine
   Divides heavy economy calculations into cached, single-pass sub-modules:
   core · format · finance · realestate · production · stocks
   ========================================================================== */

(function (global) {
  'use strict';

  const MAX_CACHE_ENTRIES = 2000;

  function setBounded(map, key, value, maxSize) {
    const limit = maxSize || MAX_CACHE_ENTRIES;
    if (map.size >= limit) {
      // Drop oldest entry (Map preserves insertion order)
      const firstKey = map.keys().next().value;
      if (firstKey !== undefined) map.delete(firstKey);
    }
    map.set(key, value);
    return value;
  }

  /* ------------------------------------------------------------------------
     1. CORE MATH — safe rounding, clamping, cached powers
     ------------------------------------------------------------------------ */
  const pow2Table = new Float64Array(64);
  for (let i = 0; i < 64; i++) {
    pow2Table[i] = Math.pow(2, i);
  }
  const powCache = new Map();

  function roundMoney(value) {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(num) : 0;
  }

  function round2(value) {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
  }

  function round6(value) {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(num * 1e6) / 1e6 : 0;
  }

  function roundMicro(value) {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(num * 1e8) / 1e8 : 0;
  }

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function pow2(exp) {
    const n = Math.floor(Number(exp) || 0);
    if (n >= 0 && n < 64) return pow2Table[n];
    return Math.pow(2, n);
  }

  function powCached(base, exp) {
    const b = Number(base);
    const e = Number(exp);
    if (!Number.isFinite(b) || !Number.isFinite(e)) return 1;
    if (b === 2 && e >= 0 && e < 64 && Math.floor(e) === e) return pow2Table[e];
    const key = b + '^' + e;
    const hit = powCache.get(key);
    if (hit !== undefined) return hit;
    return setBounded(powCache, key, Math.pow(b, e), 1024);
  }

  // Exact O(1) player level calculation using precomputed 2^k table
  function getPlayerLevelInfo(lifetimeEarnings) {
    const earned = Math.max(0, Number(lifetimeEarnings) || 0);
    let level = 0;
    if (earned >= 100) {
      level = Math.floor(Math.log2(earned / 100)) + 1;
      while (earned >= 100 * pow2(level)) level += 1;
      while (level > 0 && earned < 100 * pow2(level - 1)) level -= 1;
    }
    const currentThreshold = level === 0 ? 0 : 100 * pow2(level - 1);
    const nextThreshold = level === 0 ? 100 : currentThreshold * 2;
    const span = Math.max(1, nextThreshold - currentThreshold);
    const rawPct = ((earned - currentThreshold) / span) * 100;
    const progressPct = clamp(Math.floor(rawPct * 10) / 10, 0, 99.9);
    return {
      level,
      currentThreshold,
      nextLevel: level + 1,
      nextThreshold,
      remaining: roundMoney(Math.max(0, nextThreshold - earned)),
      progressPct
    };
  }

  /* ------------------------------------------------------------------------
     2. FORMATTER — shared Intl.NumberFormat + bounded integer cache
     ------------------------------------------------------------------------ */
  const intFormatter = typeof Intl !== 'undefined' && Intl.NumberFormat
    ? new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    : null;
  const intStringCache = new Map();

  function formatInt(absRounded) {
    if (absRounded < 1000) return String(absRounded);
    const hit = intStringCache.get(absRounded);
    if (hit !== undefined) return hit;
    const formatted = intFormatter
      ? intFormatter.format(absRounded)
      : absRounded.toLocaleString('en-US');
    return setBounded(intStringCache, absRounded, formatted, MAX_CACHE_ENTRIES);
  }

  function formatMoney(value, showSign) {
    const n = Math.round(Number(value) || 0);
    const formatted = formatInt(n < 0 ? -n : n);
    if (n < 0) return '-$' + formatted;
    if (showSign && n > 0) return '+$' + formatted;
    return '$' + formatted;
  }

  function formatRem(value, showSign) {
    const n = Math.round(Number(value) || 0);
    const formatted = formatInt(n < 0 ? -n : n);
    if (n < 0) return '-' + formatted + ' REM';
    if (showSign && n > 0) return '+' + formatted + ' REM';
    return formatted + ' REM';
  }

  /* ------------------------------------------------------------------------
     3. FINANCE & EMI — cached compound factors + exact reducing-balance math
     ------------------------------------------------------------------------ */
  const pow1pCache = new Map();
  const emiFactorCache = new Map();
  const reducingCache = new Map();

  function pow1p(rate, n) {
    const r = Number(rate) || 0;
    const exp = Number(n) || 0;
    if (exp === 0 || r === 0) return 1;
    const key = r + '|' + exp;
    const hit = pow1pCache.get(key);
    if (hit !== undefined) return hit;
    return setBounded(pow1pCache, key, Math.pow(1 + r, exp), 1024);
  }

  function emiFactor(monthlyRate, termMonths) {
    const r = Number(monthlyRate) || 0;
    const m = Math.max(1, Math.floor(Number(termMonths) || 1));
    if (r === 0) return 1 / m;
    const key = r + '|' + m;
    const hit = emiFactorCache.get(key);
    if (hit !== undefined) return hit;
    const p = pow1p(r, m);
    return setBounded(emiFactorCache, key, (r * p) / (p - 1), 512);
  }

  function calcEmi(principal, termMonths, annualRate) {
    const cleanP = Math.max(0, Math.round(Number(principal) || 0));
    const m = Math.max(1, Math.floor(Number(termMonths) || 1));
    const rate = Number(annualRate) || 0;
    const monthlyRate = rate / 12;
    if (cleanP <= 0) {
      return {
        principal: 0,
        termMonths: m,
        annualRate: rate,
        monthlyRate,
        monthlyEmi: 0,
        totalInterest: 0,
        totalReturn: 0
      };
    }
    const monthlyEmi = Math.max(1, Math.round(cleanP * emiFactor(monthlyRate, m)));
    const totalReturn = monthlyEmi * m;
    const totalInterest = Math.max(0, totalReturn - cleanP);
    return {
      principal: cleanP,
      termMonths: m,
      annualRate: rate,
      monthlyRate,
      monthlyEmi,
      totalInterest,
      totalReturn
    };
  }

  function calcReducingTotals(principal, monthlyRate, termMonths) {
    const cleanP = Math.max(0, Math.round(Number(principal) || 0));
    const m = Math.max(1, Math.floor(Number(termMonths) || 1));
    const r = Number(monthlyRate) || 0;
    if (cleanP <= 0) return { monthlyEmi: 0, totalPayable: 0, totalInterest: 0 };

    const key = cleanP + '|' + r + '|' + m;
    const hit = reducingCache.get(key);
    if (hit !== undefined) return hit;

    const monthlyEmi = Math.round(cleanP * emiFactor(r, m));
    let balance = cleanP;
    let totalPayable = 0;
    for (let i = 1; i <= m; i++) {
      const interest = balance * r;
      if (i === m) {
        totalPayable += balance + interest;
        balance = 0;
      } else {
        const payment = Math.min(monthlyEmi, balance + interest);
        totalPayable += payment;
        balance = Math.max(0, balance - (payment - interest));
      }
    }
    const roundedPayable = Math.round(totalPayable);
    const result = {
      monthlyEmi,
      totalPayable: roundedPayable,
      totalInterest: Math.max(0, roundedPayable - cleanP)
    };
    return setBounded(reducingCache, key, result, 512);
  }

  function calcRemainingPrincipal(emi, monthlyRate, remMonths, fallbackBalance) {
    const r = Number(monthlyRate) || 0;
    const m = Math.max(0, Math.floor(Number(remMonths) || 0));
    const bal = Math.max(0, Math.round(Number(fallbackBalance) || 0));
    if (m === 0 || bal === 0) return 0;
    const cleanEmi = Math.max(0, Number(emi) || 0);
    if (cleanEmi <= 0 || r <= 0) return bal;
    const pv = Math.round(cleanEmi * ((1 - pow1p(r, -m)) / r));
    return Math.min(bal, Math.max(0, pv));
  }

  /* ------------------------------------------------------------------------
     4. REAL ESTATE — cached appreciation, invested total, search index & filter
     ------------------------------------------------------------------------ */
  const investedCache = new Map();
  const reAppFactorCache = new Map();
  const reSearchIndex = new WeakMap();
  const reFilterCache = {
    key: '',
    ownedRef: null,
    ownedVersion: -1,
    result: null
  };

  // Exact integer parity with iterative loop: total += Math.round(base * (0.35 * i))
  function investedTotal(basePrice, level) {
    const base = Math.max(0, Math.round(Number(basePrice) || 0));
    const lv = Math.max(1, Math.floor(Number(level) || 1));
    if (lv <= 1) return base;
    const key = base + '|' + lv;
    const hit = investedCache.get(key);
    if (hit !== undefined) return hit;

    let total = base;
    for (let i = 1; i < lv; i++) {
      total += Math.round(base * (0.35 * i));
    }
    return setBounded(investedCache, key, total, 1024);
  }

  function appreciationFactor(monthsHeld, monthlyRate) {
    const m = Math.max(0, Math.floor(Number(monthsHeld) || 0));
    if (m === 0) return 1;
    const r = Number(monthlyRate) || 0.04;
    const key = r + '|' + m;
    const hit = reAppFactorCache.get(key);
    if (hit !== undefined) return hit;
    return setBounded(reAppFactorCache, key, pow1p(r, m), 512);
  }

  function getSearchText(prop, formatSlotFn) {
    if (!prop) return '';
    let text = reSearchIndex.get(prop);
    if (text === undefined) {
      const slotFormatted = formatSlotFn ? formatSlotFn(prop.slot).toLowerCase() : String(prop.slot);
      text = (
        slotFormatted + '\n' +
        prop.slot + '\n' +
        (prop.name || '') + '\n' +
        (prop.city || '') + '\n' +
        (prop.state || '') + '\n' +
        (prop.landmark || '') + '\n' +
        (prop.country || '') + '\n' +
        (prop.category || '')
      ).toLowerCase();
      reSearchIndex.set(prop, text);
    }
    return text;
  }

  function getCachedMarketList(cacheKey, ownedVersion, buildFn) {
    if (reFilterCache.key === cacheKey && reFilterCache.ownedVersion === ownedVersion && reFilterCache.result) {
      return reFilterCache.result;
    }
    const list = buildFn();
    reFilterCache.key = cacheKey;
    reFilterCache.ownedVersion = ownedVersion;
    reFilterCache.result = list;
    return list;
  }

  function invalidateMarketCache() {
    reFilterCache.key = '';
    reFilterCache.result = null;
  }

  /* ------------------------------------------------------------------------
     5. PRODUCTION (CLOTH & SHOE) — lookup tables & single-pass averaging
     ------------------------------------------------------------------------ */
  const trainCostCache = new Map();
  const trainSecCache = new Map();

  function skillTrainCost(base, growth, currentLv) {
    const lv = Math.max(0, Math.floor(Number(currentLv) || 1) - 1);
    const key = base + '|' + growth + '|' + lv;
    const hit = trainCostCache.get(key);
    if (hit !== undefined) return hit;
    return setBounded(trainCostCache, key, Math.round(base * Math.pow(growth, lv)), 256);
  }

  function skillTrainSec(baseSec, currentLv) {
    const lv = Math.max(0, Math.floor(Number(currentLv) || 1) - 1);
    const key = baseSec + '|' + lv;
    const hit = trainSecCache.get(key);
    if (hit !== undefined) return hit;
    return setBounded(trainSecCache, key, baseSec * pow2(lv), 256);
  }

  // Computes cutting/stitching/soling/design averages in ONE single pass (zero filter/map/reduce allocations)
  function avgShoeSkills(workingEmps) {
    let cutSum = 0, cutN = 0;
    let stitchSum = 0, stitchN = 0;
    let solingSum = 0, solingN = 0;
    let designSum = 0, designN = 0;

    for (let i = 0; i < workingEmps.length; i++) {
      const item = workingEmps[i];
      const sk = item.emp.skills;
      const stage = item.stage;
      designSum += (sk && sk.design) || 1;
      designN++;
      if (stage === 'cutting') {
        cutSum += (sk && sk.cutting) || 1;
        cutN++;
      } else if (stage === 'stitching') {
        stitchSum += (sk && sk.stitching) || 1;
        stitchN++;
      } else if (stage === 'soling') {
        solingSum += (sk && sk.soling) || 1;
        solingN++;
      }
    }

    return {
      cutLv: cutN > 0 ? cutSum / cutN : 1,
      stitchLv: stitchN > 0 ? stitchSum / stitchN : 1,
      solingLv: solingN > 0 ? solingSum / solingN : 1,
      designLv: designN > 0 ? designSum / designN : 1
    };
  }

  // Clean integer accrual step used across wages, rent, electricity & production
  function accrueWhole(currentAccrued, ratePerSec, dtSec) {
    const next = (Number(currentAccrued) || 0) + ratePerSec * dtSec;
    const whole = Math.floor(next);
    return {
      whole: whole >= 1 ? whole : 0,
      remainder: whole >= 1 ? next - whole : next
    };
  }

  /* ------------------------------------------------------------------------
     6. STOCKS — O(1) rolling high/low & allocation-free portfolio summary
     ------------------------------------------------------------------------ */
  function rollingHighLow(candles, prevHi, prevLo, evicted, added) {
    let hi = prevHi;
    let lo = prevLo;
    const validPrev = Number.isFinite(hi) && Number.isFinite(lo) && hi > 0 && lo > 0;
    const needFullScan = !validPrev || (evicted && (evicted.h >= hi || evicted.l <= lo));

    if (needFullScan) {
      hi = added.h;
      lo = added.l;
      for (let i = 0; i < candles.length; i++) {
        const k = candles[i];
        if (k.h > hi) hi = k.h;
        if (k.l < lo) lo = k.l;
      }
      return { hi, lo };
    }

    if (added.h > hi) hi = added.h;
    if (added.l < lo) lo = added.l;
    return { hi, lo };
  }

  function summarizeStocks(companies, prices, holdings, decimalBalance, realizedPnl, buyingPower) {
    let totalValue = 0;
    let totalInvested = 0;
    let ownedCount = 0;
    let gainers = 0;
    let losers = 0;
    let moveSum = 0;
    const len = companies.length;

    for (let i = 0; i < len; i++) {
      const c = companies[i];
      const sym = c.symbol;
      const base = c.basePrice;
      const price = Number(prices[sym]) || base;
      const changePct = base > 0 ? ((price - base) / base) * 100 : 0;
      moveSum += changePct;
      if (changePct >= 0) gainers++;
      else losers++;

      const pos = holdings[sym];
      if (pos) {
        const rawShares = Number(pos.shares) || 0;
        if (rawShares > 0.000000005) {
          ownedCount++;
          const shares = round6(rawShares);
          totalValue += roundMicro(shares * price);
          totalInvested += roundMicro(pos.totalCost);
        }
      }
    }

    const avgMove = len > 0 ? moveSum / len : 0;
    const rVal = roundMicro(totalValue);
    const rInv = roundMicro(totalInvested);
    const unrealizedPnl = roundMicro(rVal - rInv);
    const unrealizedPct = rInv > 0 ? (unrealizedPnl / rInv) * 100 : 0;
    const sentiment = avgMove > 1.5 ? 'Bullish' : avgMove < -1.5 ? 'Bearish' : gainers >= losers ? 'Steady' : 'Choppy';

    return {
      totalValue: rVal,
      totalInvested: rInv,
      decimalBalance: roundMicro(decimalBalance || 0),
      buyingPower,
      unrealizedPnl,
      unrealizedPct,
      realizedPnl: roundMicro(realizedPnl || 0),
      ownedCount,
      gainers,
      losers,
      sentiment,
      avgMove
    };
  }

  global.DTMath = {
    core: {
      roundMoney,
      round2,
      round6,
      roundMicro,
      clamp,
      pow2,
      powCached,
      getPlayerLevelInfo
    },
    format: {
      formatInt,
      formatMoney,
      formatRem
    },
    finance: {
      pow1p,
      emiFactor,
      calcEmi,
      calcReducingTotals,
      calcRemainingPrincipal
    },
    realestate: {
      investedTotal,
      appreciationFactor,
      getSearchText,
      getCachedMarketList,
      invalidateMarketCache
    },
    production: {
      skillTrainCost,
      skillTrainSec,
      avgShoeSkills,
      accrueWhole
    },
    stocks: {
      rollingHighLow,
      summarizeStocks
    }
  };
})(window);

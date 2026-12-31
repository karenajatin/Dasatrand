/* ==========================================================================
   DASATREND — Stock Market Module (21 Companies · $2 to $10,000,000)
   Default Graph (Line) + Candle (OHLC) toggle, mean-reverting random market
   Flexible % slider (like Finance loans) with fractional & custom share orders
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  const TICK_INTERVAL_MS = 3000;
  const CANDLE_LIMIT = 36;
  const GLOBAL_MIN_PRICE = 2.00;
  const GLOBAL_MAX_PRICE = 10000000.00;
  const MIN_ORDER_USD = 1.00; // Real-life fractional broker minimum ($1.00)

  // Ordered from very high price (~$10,000,000) down to ~$2–$3
  // Prices oscillate symmetrically around basePrice so they never drift away endlessly
  const COMPANIES = [
    // Flagship top tier (very high prices, anchored near $10M max)
    { symbol: 'DTND', name: 'Dasatrand', sector: 'Empire', basePrice: 9500000, minPrice: 9000000, maxPrice: GLOBAL_MAX_PRICE, volatility: 0.018 },
    { symbol: 'DSRM', name: 'Dasaram', sector: 'Conglomerate', basePrice: 8200000, minPrice: 7200000, maxPrice: 9200000, volatility: 0.022 },
    { symbol: 'DSVA', name: 'Daseva', sector: 'Services', basePrice: 6900000, minPrice: 6000000, maxPrice: 7800000, volatility: 0.022 },
    { symbol: 'BHGR', name: 'Bhagirath', sector: 'Infra', basePrice: 5400000, minPrice: 4700000, maxPrice: 6100000, volatility: 0.024 },
    { symbol: 'SAGR', name: 'Sagar', sector: 'Maritime', basePrice: 4100000, minPrice: 3550000, maxPrice: 4650000, volatility: 0.024 },
    { symbol: 'KRNA', name: 'Karena', sector: 'Holdings', basePrice: 3200000, minPrice: 2800000, maxPrice: 3600000, volatility: 0.023 },
    { symbol: 'KSTR', name: 'Ksatrita', sector: 'Defense', basePrice: 2350000, minPrice: 2050000, maxPrice: 2650000, volatility: 0.025 },
    { symbol: 'GURU', name: 'Guru', sector: 'Education', basePrice: 1650000, minPrice: 1450000, maxPrice: 1850000, volatility: 0.021 },
    { symbol: 'DSPC', name: 'Dasaspace', sector: 'Aerospace', basePrice: 1120000, minPrice: 960000, maxPrice: 1280000, volatility: 0.028 },
    { symbol: 'LLMN', name: 'Lifelemon', sector: 'Lifestyle', basePrice: 540000, minPrice: 470000, maxPrice: 610000, volatility: 0.025 },
    { symbol: 'RCHD', name: 'Richwiard', sector: 'Finance', basePrice: 215000, minPrice: 188000, maxPrice: 242000, volatility: 0.024 },

    // Additional English companies stepping smoothly down to $2–$3
    { symbol: 'APXC', name: 'ApexCore', sector: 'Tech', basePrice: 48500, minPrice: 42000, maxPrice: 55000, volatility: 0.026 },
    { symbol: 'SLVK', name: 'SilverOak', sector: 'Energy', basePrice: 12400, minPrice: 10800, maxPrice: 14000, volatility: 0.022 },
    { symbol: 'NSTR', name: 'NorthStar', sector: 'Logistics', basePrice: 3650, minPrice: 3180, maxPrice: 4120, volatility: 0.022 },
    { symbol: 'BRLF', name: 'BrightLeaf', sector: 'Health', basePrice: 840, minPrice: 730, maxPrice: 950, volatility: 0.024 },
    { symbol: 'BLWV', name: 'BlueWave', sector: 'Media', basePrice: 195, minPrice: 170, maxPrice: 220, volatility: 0.025 },
    { symbol: 'IRGT', name: 'IronGate', sector: 'Metals', basePrice: 58.50, minPrice: 51, maxPrice: 66, volatility: 0.022 },
    { symbol: 'SWCT', name: 'SwiftCart', sector: 'Retail', basePrice: 18.40, minPrice: 16, maxPrice: 20.80, volatility: 0.024 },
    { symbol: 'MNTP', name: 'MintPulse', sector: 'Consumer', basePrice: 7.20, minPrice: 6.25, maxPrice: 8.15, volatility: 0.026 },
    { symbol: 'PSPK', name: 'PennySpark', sector: 'Gaming', basePrice: 3.10, minPrice: 2.65, maxPrice: 3.55, volatility: 0.028 },
    { symbol: 'CLDP', name: 'CloudDrop', sector: 'Apps', basePrice: 2.35, minPrice: 2.02, maxPrice: 2.68, volatility: 0.028 }
  ];

  const COMPANY_MAP = new Map(COMPANIES.map((c) => [c.symbol, c]));

  const ui = {
    filter: 'all', // all | owned | gainers | losers
    chartType: 'line', // line (Graph - default) | candle
    search: '',
    openSymbol: null,
    tradeMode: 'buy',
    tradePct: 50,
    tradeQty: 0,
    inputSource: 'pct' // pct | shares
  };

  let activeModalRef = null;

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function roundMicro(n) {
    return Math.round((Number(n) || 0) * 1000000) / 1000000;
  }

  function round6(n) {
    return Math.round((Number(n) || 0) * 100000000) / 100000000;
  }

  function floor6(n) {
    return Math.floor((Number(n) || 0) * 100000000) / 100000000;
  }

  function getBuyingPower(state) {
    const st = state.stocks;
    const dec = st && Number.isFinite(Number(st.decimalBalance)) ? Math.max(0, Number(st.decimalBalance)) : 0;
    return roundMicro((Number(state.cash) || 0) + dec);
  }

  function applyCashTotal(state, totalAmount) {
    const st = ensureStocks(state);
    const clamped = Math.max(0, roundMicro(totalAmount));
    let whole = Math.floor(clamped + 1e-9);
    let dec = roundMicro(Math.max(0, clamped - whole));
    if (dec >= 0.9999995) {
      whole += 1;
      dec = 0;
    }
    state.cash = C.roundMoney(whole);
    st.decimalBalance = dec;
    return { cash: state.cash, decimalBalance: dec, total: roundMicro(whole + dec) };
  }

  function qtyToInputStr(val) {
    const n = round6(val);
    if (n <= 0) return '0';
    return n.toFixed(8).replace(/\.?0+$/, '');
  }

  function getSymmetricBand(company) {
    const base = company.basePrice;
    const lowRoom = (base - Math.max(GLOBAL_MIN_PRICE, company.minPrice || GLOBAL_MIN_PRICE)) / base;
    const highRoom = (Math.min(GLOBAL_MAX_PRICE, company.maxPrice || GLOBAL_MAX_PRICE) - base) / base;
    return Math.max(0.02, Math.min(0.14, lowRoom, highRoom));
  }

  function clampPrice(company, val) {
    const base = company.basePrice;
    const band = getSymmetricBand(company);
    const lo = Math.max(GLOBAL_MIN_PRICE, round2(base * (1 - band)));
    const hi = Math.min(GLOBAL_MAX_PRICE, round2(base * (1 + band)));
    return round2(Math.max(lo, Math.min(hi, val)));
  }

  function formatPriceExact(val) {
    const n = Number(val) || 0;
    return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function formatPriceCompact(val) {
    const n = Number(val) || 0;
    if (n >= 1000000) return `$${(n / 1000000).toFixed(2)}M`;
    if (n >= 100000) return `$${(n / 1000).toFixed(1)}K`;
    if (n >= 10000) return `$${Math.round(n).toLocaleString('en-US')}`;
    return formatPriceExact(n);
  }

  function formatShares(val) {
    const n = round6(val);
    if (n <= 0) return '0';
    if (Math.abs(n - Math.round(n)) < 0.00000001) return Math.round(n).toLocaleString('en-US');
    if (n < 0.01) return n.toFixed(8).replace(/0+$/, '');
    return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }

  function formatSubDollar(n) {
    if (n >= 0.01) {
      const s = n.toFixed(4).replace(/0+$/, '');
      const parts = s.split('.');
      return parts[1] && parts[1].length >= 2 ? `$${s}` : `$${n.toFixed(2)}`;
    }
    return `$${n.toFixed(6).replace(/0+$/, '')}`;
  }

  function formatDecimalMoney(val) {
    const n = roundMicro(Math.abs(Number(val) || 0));
    if (n < 0.0000005) return '$0.00';
    if (n >= 1000000) return `$${(n / 1000000).toFixed(2)}M`;
    if (n >= 10000) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (n >= 1) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return formatSubDollar(n);
  }

  function formatDecimalWallet(val) {
    const n = roundMicro(Math.max(0, Number(val) || 0));
    if (n < 0.0000005) return '$0.00';
    return formatSubDollar(n);
  }

  function formatSignedMoney(val) {
    const n = roundMicro(val);
    if (Math.abs(n) < 0.0000005) return '$0.00';
    const sign = n > 0 ? '+' : '-';
    return `${sign}${formatDecimalMoney(Math.abs(n))}`;
  }

  function formatSignedPct(val) {
    const n = Number(val) || 0;
    const sign = n > 0 ? '+' : '';
    return `${sign}${n.toFixed(2)}%`;
  }

  // Symmetric mean-reverting random step anchored tightly around company.basePrice
  function makeRandomCandle(company, prevClose, marketWave) {
    const base = company.basePrice;
    const band = getSymmetricBand(company);
    const o = clampPrice(company, prevClose);
    const rel = (o - base) / base;

    // Strong pull back toward starting price (basePrice) prevents endless upward or downward drift
    const pull = -rel * 0.30;
    const noise = (Math.random() - 0.5) * 2 * company.volatility;
    const spike = Math.random() < 0.08 ? (Math.random() - 0.5) * 2 * company.volatility * 1.4 : 0;
    let nextRel = rel + pull + noise + spike + marketWave * 0.35;
    if (nextRel > band) nextRel = band - Math.random() * company.volatility * 0.5;
    if (nextRel < -band) nextRel = -band + Math.random() * company.volatility * 0.5;
    const c = clampPrice(company, base * (1 + nextRel));

    const wickScale = Math.max(0.003, company.volatility * (0.28 + Math.random() * 0.65));
    const h = clampPrice(company, Math.max(o, c) * (1 + Math.random() * wickScale));
    const l = clampPrice(company, Math.min(o, c) * (1 - Math.random() * wickScale));
    return { o, h, l, c };
  }

  function seedCandles(company) {
    const candles = [];
    const band = getSymmetricBand(company);
    let prev = clampPrice(company, company.basePrice * (1 + (Math.random() - 0.5) * band * 0.6));
    for (let i = 0; i < 24; i++) {
      const candle = makeRandomCandle(company, prev, (Math.random() - 0.5) * 0.012);
      candles.push(candle);
      prev = candle.c;
    }
    return candles;
  }

  function ensureStocks(state) {
    if (!state.stocks || typeof state.stocks !== 'object') {
      state.stocks = {
        prices: {},
        history: {},
        candles: {},
        openPrices: {},
        highs: {},
        lows: {},
        holdings: {},
        decimalBalance: 0,
        lifetimeWholeCredited: 0,
        quickBuyAmount: 10,
        realizedPnl: 0,
        totalTrades: 0,
        lastTickAt: Date.now()
      };
    }
    const st = state.stocks;
    if (!st.prices || typeof st.prices !== 'object') st.prices = {};
    if (!st.history || typeof st.history !== 'object') st.history = {};
    if (!st.candles || typeof st.candles !== 'object') st.candles = {};
    if (!st.openPrices || typeof st.openPrices !== 'object') st.openPrices = {};
    if (!st.highs || typeof st.highs !== 'object') st.highs = {};
    if (!st.lows || typeof st.lows !== 'object') st.lows = {};
    if (!st.holdings || typeof st.holdings !== 'object') st.holdings = {};
    if (!Number.isFinite(Number(st.decimalBalance)) || Number(st.decimalBalance) < 0) st.decimalBalance = 0;
    st.decimalBalance = roundMicro(st.decimalBalance);
    if (!Number.isFinite(Number(st.quickBuyAmount)) || Number(st.quickBuyAmount) < MIN_ORDER_USD) {
      st.quickBuyAmount = 10;
    }
    st.quickBuyAmount = round2(st.quickBuyAmount);
    if (!Number.isFinite(Number(st.realizedPnl))) st.realizedPnl = 0;
    if (!Number.isFinite(Number(st.lifetimeWholeCredited))) {
      st.lifetimeWholeCredited = Math.max(0, Math.floor(Number(st.realizedPnl) || 0));
    }
    if (!Number.isFinite(Number(st.totalTrades))) st.totalTrades = 0;
    if (!Number.isFinite(Number(st.lastTickAt))) st.lastTickAt = Date.now();

    COMPANIES.forEach((c) => {
      const existing = st.candles[c.symbol];
      const band = getSymmetricBand(c);
      const loBound = c.basePrice * (1 - band - 0.01);
      const hiBound = c.basePrice * (1 + band + 0.01);
      const valid = Array.isArray(existing)
        && existing.length >= 2
        && existing[0]
        && typeof existing[0].o === 'number'
        && existing[existing.length - 1].c >= loBound
        && existing[existing.length - 1].c <= hiBound;

      // Always keep reference starting price anchored to basePrice
      st.openPrices[c.symbol] = c.basePrice;

      if (!valid) {
        const candles = seedCandles(c);
        st.candles[c.symbol] = candles;
        st.history[c.symbol] = candles.map((k) => k.c);
        st.prices[c.symbol] = candles[candles.length - 1].c;
        st.highs[c.symbol] = Math.max(...candles.map((k) => k.h));
        st.lows[c.symbol] = Math.min(...candles.map((k) => k.l));
      } else {
        const last = existing[existing.length - 1];
        st.prices[c.symbol] = clampPrice(c, Number(st.prices[c.symbol]) || last.c);
        if (!Array.isArray(st.history[c.symbol]) || st.history[c.symbol].length !== existing.length) {
          st.history[c.symbol] = existing.map((k) => k.c);
        }
        st.highs[c.symbol] = Math.max(...existing.map((k) => k.h));
        st.lows[c.symbol] = Math.min(...existing.map((k) => k.l));
      }
    });

    return st;
  }

  function stepMarketOnce(st) {
    const marketWave = (Math.random() - 0.5) * 0.016;
    COMPANIES.forEach((c) => {
      const candles = st.candles[c.symbol];
      const prev = Number(st.prices[c.symbol]) || c.basePrice;
      const nextCandle = makeRandomCandle(c, prev, marketWave);

      candles.push(nextCandle);
      const evicted = candles.length > CANDLE_LIMIT ? candles.shift() : null;

      st.prices[c.symbol] = nextCandle.c;
      const hist = st.history[c.symbol];
      hist.push(nextCandle.c);
      if (hist.length > CANDLE_LIMIT) hist.shift();

      st.openPrices[c.symbol] = c.basePrice;
      if (global.DTMath && global.DTMath.stocks) {
        const hl = global.DTMath.stocks.rollingHighLow(
          candles,
          Number(st.highs[c.symbol]),
          Number(st.lows[c.symbol]),
          evicted,
          nextCandle
        );
        st.highs[c.symbol] = hl.hi;
        st.lows[c.symbol] = hl.lo;
      } else {
        let hi = nextCandle.h;
        let lo = nextCandle.l;
        for (let i = 0; i < candles.length; i++) {
          if (candles[i].h > hi) hi = candles[i].h;
          if (candles[i].l < lo) lo = candles[i].l;
        }
        st.highs[c.symbol] = hi;
        st.lows[c.symbol] = lo;
      }
    });
  }

  function tick(app, nowMs) {
    if (!app || !app.state) return false;
    const st = ensureStocks(app.state);
    const now = nowMs || Date.now();
    const elapsed = now - (Number(st.lastTickAt) || 0);
    if (elapsed < TICK_INTERVAL_MS) return false;

    const steps = Math.max(1, Math.min(10, Math.floor(elapsed / TICK_INTERVAL_MS)));
    for (let i = 0; i < steps; i++) stepMarketOnce(st);
    st.lastTickAt = now;

    if (activeModalRef && ui.openSymbol) {
      updateTradeModalLive(app);
    }
    return true;
  }

  function getStockMetrics(st, symbol) {
    const company = COMPANY_MAP.get(symbol);
    const price = Number(st.prices[symbol]) || company.basePrice;
    const candles = st.candles[symbol] || [{ o: price, h: price, l: price, c: price }];
    const hist = st.history[symbol] || candles.map((k) => k.c);
    const basePrice = company.basePrice;
    const open = basePrice;
    const changeAbs = round2(price - open);
    const changePct = open > 0 ? ((price - open) / open) * 100 : 0;
    const pos = st.holdings[symbol] && Number(st.holdings[symbol].shares) > 0.000000005 ? st.holdings[symbol] : null;
    const shares = pos ? round6(pos.shares) : 0;
    const avgCost = pos ? Number(pos.avgCost) || 0 : 0;
    const marketValue = roundMicro(shares * price);
    const costBasis = pos ? roundMicro(pos.totalCost) : 0;
    const unrealizedPnl = pos ? roundMicro(marketValue - costBasis) : 0;
    const unrealizedPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;

    return {
      company,
      price,
      basePrice,
      open,
      high: Number(st.highs[symbol]) || price,
      low: Number(st.lows[symbol]) || price,
      candles,
      hist,
      changeAbs,
      changePct,
      shares,
      avgCost,
      marketValue,
      costBasis,
      unrealizedPnl,
      unrealizedPct
    };
  }

  function getPortfolioSummary(state) {
    const st = ensureStocks(state);
    if (global.DTMath && global.DTMath.stocks) {
      return global.DTMath.stocks.summarizeStocks(
        COMPANIES,
        st.prices,
        st.holdings,
        st.decimalBalance,
        st.realizedPnl,
        getBuyingPower(state)
      );
    }
    let totalValue = 0;
    let totalInvested = 0;
    let ownedCount = 0;
    let gainers = 0;
    let losers = 0;
    let avgMove = 0;

    COMPANIES.forEach((c) => {
      const m = getStockMetrics(st, c.symbol);
      avgMove += m.changePct;
      if (m.changePct >= 0) gainers++;
      else losers++;
      if (m.shares > 0) {
        ownedCount++;
        totalValue += m.marketValue;
        totalInvested += m.costBasis;
      }
    });

    avgMove /= COMPANIES.length;
    const unrealizedPnl = roundMicro(totalValue - totalInvested);
    const unrealizedPct = totalInvested > 0 ? (unrealizedPnl / totalInvested) * 100 : 0;
    const sentiment = avgMove > 1.5 ? 'Bullish' : avgMove < -1.5 ? 'Bearish' : gainers >= losers ? 'Steady' : 'Choppy';

    return {
      totalValue: roundMicro(totalValue),
      totalInvested: roundMicro(totalInvested),
      decimalBalance: roundMicro(st.decimalBalance || 0),
      buyingPower: getBuyingPower(state),
      unrealizedPnl,
      unrealizedPct,
      realizedPnl: roundMicro(st.realizedPnl || 0),
      ownedCount,
      gainers,
      losers,
      sentiment,
      avgMove
    };
  }

  function buyShares(app, symbol, rawQty) {
    if (!app || !app.state) return { ok: false };
    const state = app.state;
    const st = ensureStocks(state);
    const company = COMPANY_MAP.get(symbol);
    if (!company) return { ok: false };
    const qty = round6(Number(rawQty) || 0);
    if (qty <= 0) return { ok: false };

    const price = Number(st.prices[symbol]) || company.basePrice;
    const availFunds = getBuyingPower(state);
    let cost = roundMicro(price * qty);
    if (cost > availFunds && cost - availFunds <= 0.0005) cost = availFunds;
    if (cost < MIN_ORDER_USD - 0.000001) {
      if (U.showToast) {
        U.showToast('Minimum Order', `Minimum buy order is $${MIN_ORDER_USD.toFixed(2)}`, 'warning');
      }
      return { ok: false, reason: 'below_min' };
    }
    if (cost > availFunds) return { ok: false, reason: 'insufficient_cash' };

    const split = applyCashTotal(state, availFunds - cost);
    const cur = st.holdings[symbol] || { shares: 0, avgCost: 0, totalCost: 0 };
    const nextShares = round6((Number(cur.shares) || 0) + qty);
    const nextCost = roundMicro((Number(cur.totalCost) || 0) + cost);
    st.holdings[symbol] = {
      shares: nextShares,
      totalCost: nextCost,
      avgCost: roundMicro(nextCost / nextShares)
    };
    st.totalTrades = (Number(st.totalTrades) || 0) + 1;

    S.addLedgerEntry(state, 'upgrade', `Bought ${company.name}`, `${formatShares(qty)} sh @ ${formatPriceCompact(price)} · Dec ${formatDecimalWallet(split.decimalBalance)}`, -cost, 'usd');
    U.playSound('success');
    if (U.showToast) {
      U.showToast(`Bought ${formatShares(qty)} ${symbol}`, `${formatDecimalMoney(cost)} · Dec Wallet ${formatDecimalWallet(split.decimalBalance)}`, 'success');
    }
    S.recordHistorySnapshot(state, true);
    app.onStateChanged({ skipViewRender: true });
    return { ok: true, qty, cost, decimalBalance: split.decimalBalance };
  }

  function setQuickBuyAmount(app, rawUsd) {
    if (!app || !app.state) return { ok: false };
    const st = ensureStocks(app.state);
    const parsed = round2(Number(rawUsd) || 0);
    if (!Number.isFinite(parsed) || parsed < MIN_ORDER_USD) {
      if (U.showToast) {
        U.showToast('Minimum $1.00', `Quick buy must be at least $${MIN_ORDER_USD.toFixed(2)}`, 'warning');
      }
      return { ok: false, reason: 'below_min' };
    }
    st.quickBuyAmount = parsed;
    app.onStateChanged({ skipViewRender: true });
    return { ok: true, amount: parsed };
  }

  function buyByAmount(app, symbol, rawUsd) {
    if (!app || !app.state) return { ok: false };
    const state = app.state;
    const st = ensureStocks(state);
    const company = COMPANY_MAP.get(symbol);
    if (!company) return { ok: false };
    const target = roundMicro(Number(rawUsd) || st.quickBuyAmount || 10);
    if (target < MIN_ORDER_USD - 0.000001) return { ok: false, reason: 'below_min' };
    const availFunds = getBuyingPower(state);
    if (target > availFunds + 0.0005) return { ok: false, reason: 'insufficient_cash' };
    const price = Number(st.prices[symbol]) || company.basePrice;
    let qty = round6(target / price);
    if (roundMicro(qty * price) > availFunds) qty = floor6(availFunds / price);
    if (qty <= 0) return { ok: false, reason: 'below_min' };
    return buyShares(app, symbol, qty);
  }

  function sellByAmount(app, symbol, rawUsd) {
    if (!app || !app.state) return { ok: false };
    const state = app.state;
    const st = ensureStocks(state);
    const company = COMPANY_MAP.get(symbol);
    if (!company) return { ok: false };
    const pos = st.holdings[symbol];
    const owned = pos ? round6(pos.shares) : 0;
    if (!pos || owned <= 0) return { ok: false, reason: 'no_shares' };
    const target = roundMicro(Number(rawUsd) || st.quickBuyAmount || 10);
    if (target < MIN_ORDER_USD - 0.000001) return { ok: false, reason: 'below_min' };
    const price = Number(st.prices[symbol]) || company.basePrice;
    const maxVal = roundMicro(owned * price);
    if (target > maxVal + 0.0005) return { ok: false, reason: 'insufficient_shares' };
    let qty = round6(target / price);
    if (qty >= owned - 0.00000001 || roundMicro(qty * price) > maxVal) qty = owned;
    if (qty <= 0) return { ok: false, reason: 'below_min' };
    return sellShares(app, symbol, qty);
  }

  function sellShares(app, symbol, rawQty) {
    if (!app || !app.state) return { ok: false };
    const state = app.state;
    const st = ensureStocks(state);
    const company = COMPANY_MAP.get(symbol);
    if (!company) return { ok: false };
    const pos = st.holdings[symbol];
    const owned = pos ? round6(pos.shares) : 0;
    if (!pos || owned <= 0) return { ok: false };

    const requested = round6(Number(rawQty) || 0);
    if (requested <= 0) return { ok: false };
    const isFull = requested >= owned - 0.00000001;
    const qty = isFull ? owned : Math.min(owned, requested);

    const price = Number(st.prices[symbol]) || company.basePrice;
    const proceeds = roundMicro(price * qty);
    if (!isFull && proceeds < MIN_ORDER_USD - 0.000001) {
      if (U.showToast) {
        U.showToast('Minimum Order', `Partial sell must be at least $${MIN_ORDER_USD.toFixed(2)} (or sell 100%)`, 'warning');
      }
      return { ok: false, reason: 'below_min' };
    }
    const costPortion = isFull ? roundMicro(pos.totalCost) : roundMicro((pos.totalCost / owned) * qty);
    const pnl = roundMicro(proceeds - costPortion);

    const split = applyCashTotal(state, getBuyingPower(state) + proceeds);
    st.realizedPnl = roundMicro((Number(st.realizedPnl) || 0) + pnl);
    // Credit whole dollars earned from accumulated stock profits to lifetimeEarnings cleanly
    const nextWhole = Math.max(0, Math.floor(st.realizedPnl));
    const credited = Math.max(0, Number(st.lifetimeWholeCredited) || 0);
    if (nextWhole > credited) {
      state.lifetimeEarnings = C.roundMoney((Number(state.lifetimeEarnings) || 0) + (nextWhole - credited));
      st.lifetimeWholeCredited = nextWhole;
    }
    st.totalTrades = (Number(st.totalTrades) || 0) + 1;

    const remShares = isFull ? 0 : round6(owned - qty);
    if (remShares <= 0.000000005) {
      delete st.holdings[symbol];
    } else {
      const remCost = Math.max(0, roundMicro(pos.totalCost - costPortion));
      st.holdings[symbol] = {
        shares: remShares,
        totalCost: remCost,
        avgCost: roundMicro(remCost / remShares)
      };
    }

    S.addLedgerEntry(
      state,
      'task',
      `Sold ${company.name}`,
      `${formatShares(qty)} sh @ ${formatPriceCompact(price)} (${formatSignedMoney(pnl)}) · Dec ${formatDecimalWallet(split.decimalBalance)}`,
      proceeds,
      'usd'
    );
    U.playSound(pnl >= 0 ? 'success' : 'error');
    if (U.showToast) {
      U.showToast(
        `Sold ${formatShares(qty)} ${symbol}`,
        `${formatDecimalMoney(proceeds)} · P&L ${formatSignedMoney(pnl)} · Dec ${formatDecimalWallet(split.decimalBalance)}`,
        pnl >= 0 ? 'success' : 'warning'
      );
    }
    S.recordHistorySnapshot(state, true);
    app.onStateChanged({ skipViewRender: true });
    return { ok: true, qty, proceeds, pnl, decimalBalance: split.decimalBalance };
  }

  function renderCandleSvg(candles, basePrice, width, height, isLarge) {
    if (!candles || candles.length < 2) return '';
    const slice = isLarge ? candles : candles.slice(-22);
    let min = basePrice;
    let max = basePrice;
    for (let i = 0; i < slice.length; i++) {
      if (slice[i].l < min) min = slice[i].l;
      if (slice[i].h > max) max = slice[i].h;
    }
    const span = Math.max(0.01, max - min);
    const padX = isLarge ? 6 : 2;
    const padY = isLarge ? 10 : 4;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;
    const step = innerW / slice.length;
    const bodyW = Math.max(isLarge ? 3.5 : 2.8, step * 0.62);
    const yOf = (v) => padY + (1 - (v - min) / span) * innerH;

    let grid = '';
    if (isLarge) {
      for (let g = 1; g <= 3; g++) {
        const gy = (padY + (innerH * g) / 4).toFixed(1);
        grid += `<line x1="${padX}" y1="${gy}" x2="${width - padX}" y2="${gy}" stroke="rgba(255,255,255,0.06)" stroke-width="1" />`;
      }
    }
    const baseY = yOf(basePrice).toFixed(1);
    const refLine = `<line x1="${padX}" y1="${baseY}" x2="${width - padX}" y2="${baseY}" stroke="rgba(148,163,184,0.35)" stroke-width="1" stroke-dasharray="3,3" />`;

    const shapes = slice.map((k, i) => {
      const cx = padX + i * step + step * 0.5;
      const isBull = k.c >= k.o;
      const color = isBull ? '#34d399' : '#f87171';
      const yHigh = yOf(k.h);
      const yLow = yOf(k.l);
      const yOpen = yOf(k.o);
      const yClose = yOf(k.c);
      const top = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.6, Math.abs(yClose - yOpen));
      return `<line x1="${cx.toFixed(1)}" y1="${yHigh.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yLow.toFixed(1)}" stroke="${color}" stroke-width="${isLarge ? 1.4 : 1.1}" />`
        + `<rect x="${(cx - bodyW * 0.5).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="0.8" fill="${color}" />`;
    }).join('');

    return `
      <svg viewBox="0 0 ${width} ${height}" class="stk-chart-svg" preserveAspectRatio="none" aria-hidden="true">
        ${grid}
        ${refLine}
        ${shapes}
      </svg>
    `;
  }

  function renderLineSvg(hist, basePrice, isUp, width, height, isLarge) {
    if (!hist || hist.length < 2) return '';
    const min = Math.min(basePrice, ...hist);
    const max = Math.max(basePrice, ...hist);
    const span = Math.max(0.01, max - min);
    const padX = isLarge ? 6 : 2;
    const padY = isLarge ? 10 : 6;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;
    const stroke = isUp ? '#34d399' : '#f87171';
    const fill = isUp ? 'rgba(52, 211, 153, 0.14)' : 'rgba(248, 113, 113, 0.14)';

    const yOf = (v) => padY + (1 - (v - min) / span) * innerH;
    const pts = hist.map((v, i) => {
      const x = padX + (i / (hist.length - 1)) * innerW;
      const y = yOf(v);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const linePath = `M${pts.join(' L')}`;
    const lastPt = pts[pts.length - 1].split(',');
    const areaPath = `<path d="${linePath} L${(width - padX).toFixed(1)},${height} L${padX},${height} Z" fill="${fill}" />`;
    const baseY = yOf(basePrice).toFixed(1);
    const refLine = `<line x1="${padX}" y1="${baseY}" x2="${width - padX}" y2="${baseY}" stroke="rgba(148,163,184,0.35)" stroke-width="1" stroke-dasharray="3,3" />`;

    let grid = '';
    if (isLarge) {
      for (let g = 1; g <= 3; g++) {
        const gy = (padY + (innerH * g) / 4).toFixed(1);
        grid += `<line x1="${padX}" y1="${gy}" x2="${width - padX}" y2="${gy}" stroke="rgba(255,255,255,0.06)" stroke-width="1" />`;
      }
    }

    return `
      <svg viewBox="0 0 ${width} ${height}" class="stk-chart-svg" preserveAspectRatio="none" aria-hidden="true">
        ${grid}
        ${refLine}
        ${areaPath}
        <path d="${linePath}" fill="none" stroke="${stroke}" stroke-width="${isLarge ? 2.4 : 2}" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="${isLarge ? 3.5 : 2.5}" fill="${stroke}" />
      </svg>
    `;
  }

  function renderActiveChart(m, width, height, isLarge) {
    if (ui.chartType === 'candle') {
      return renderCandleSvg(m.candles, m.basePrice, width, height, isLarge);
    }
    return renderLineSvg(m.hist, m.basePrice, m.changePct >= 0, width, height, isLarge);
  }

  function calcQtyFromPct(mode, pct, price, availFunds, ownedShares) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    if (mode === 'buy') {
      if (price <= 0 || availFunds <= 0 || p <= 0) return 0;
      const targetAmt = p >= 100 ? availFunds : roundMicro(availFunds * (p / 100));
      const qty = floor6(targetAmt / price);
      if (qty * price > availFunds) return floor6(availFunds / price);
      return qty;
    }
    if (ownedShares <= 0 || p <= 0) return 0;
    return p >= 100 ? ownedShares : round6(ownedShares * (p / 100));
  }

  function syncTradeModalOrder(backdrop, app) {
    const symbol = ui.openSymbol;
    if (!symbol) return;
    const st = ensureStocks(app.state);
    const m = getStockMetrics(st, symbol);
    const qtyInput = backdrop.querySelector('#stk-qty-input');
    const rangeInput = backdrop.querySelector('#stk-pct-range');
    const pctLabel = backdrop.querySelector('#stk-pct-label');
    const totalEl = backdrop.querySelector('#stk-order-total');
    const sharesOutEl = backdrop.querySelector('#stk-order-shares');
    const submitBtn = backdrop.querySelector('#stk-order-submit');
    const hintEl = backdrop.querySelector('#stk-order-hint');
    if (!qtyInput || !submitBtn) return;

    const decBal = roundMicro(st.decimalBalance || 0);
    const availCash = getBuyingPower(app.state);
    const maxBuyQty = m.price > 0 ? floor6(availCash / m.price) : 0;

    let qty = 0;
    let pct = 0;
    if (ui.inputSource === 'pct') {
      pct = Math.max(0, Math.min(100, Math.round(Number(ui.tradePct) || 0)));
      qty = calcQtyFromPct(ui.tradeMode, pct, m.price, availCash, m.shares);
      ui.tradeQty = qty;
      if (document.activeElement !== qtyInput) {
        qtyInput.value = qtyToInputStr(qty);
      }
      if (rangeInput) rangeInput.value = String(pct);
    } else {
      qty = Math.max(0, round6(Number(qtyInput.value) || 0));
      ui.tradeQty = qty;
      if (ui.tradeMode === 'buy') {
        pct = availCash > 0 ? Math.min(100, Math.round(((qty * m.price) / availCash) * 100)) : 0;
      } else {
        pct = m.shares > 0 ? Math.min(100, Math.round((qty / m.shares) * 100)) : 0;
      }
      ui.tradePct = pct;
      if (rangeInput) rangeInput.value = String(pct);
    }

    const total = roundMicro(qty * m.price);
    const isBuy = ui.tradeMode === 'buy';

    if (rangeInput) {
      rangeInput.disabled = isBuy ? availCash < MIN_ORDER_USD : m.shares <= 0;
    }
    if (pctLabel) {
      pctLabel.textContent = isBuy ? `Buy · ${pct}%` : `Sell · ${pct}%`;
    }
    if (totalEl) totalEl.textContent = formatDecimalMoney(total);
    if (sharesOutEl) sharesOutEl.textContent = `${formatShares(qty)} sh`;

    if (isBuy) {
      const belowMin = qty > 0 && total < MIN_ORDER_USD - 0.000001;
      const valid = qty > 0 && total >= MIN_ORDER_USD - 0.000001 && total <= availCash + 0.0005;
      submitBtn.disabled = !valid;
      submitBtn.className = 'btn btn-primary btn-lg btn-block';
      submitBtn.textContent = valid
        ? `Buy ${formatShares(qty)} sh · ${formatDecimalMoney(total)}`
        : (availCash < MIN_ORDER_USD
            ? `Min $${MIN_ORDER_USD.toFixed(2)}`
            : (belowMin ? `Min $${MIN_ORDER_USD.toFixed(2)}` : 'Buy'));
      if (hintEl) hintEl.textContent = `${formatDecimalMoney(availCash)}${decBal > 0 ? ` · Dec ${formatDecimalWallet(decBal)}` : ''}`;
    } else {
      const isFull = qty >= m.shares - 0.00000001 && m.shares > 0;
      const belowMin = qty > 0 && !isFull && total < MIN_ORDER_USD - 0.000001;
      const valid = qty > 0 && qty <= m.shares + 0.00000001 && m.shares > 0 && (isFull || total >= MIN_ORDER_USD - 0.000001);
      submitBtn.disabled = !valid;
      submitBtn.className = 'btn btn-danger btn-lg btn-block';
      submitBtn.textContent = valid
        ? `Sell ${formatShares(Math.min(m.shares, qty))} sh · ${formatDecimalMoney(total)}`
        : (m.shares <= 0
            ? 'No Shares'
            : (belowMin ? `Min $${MIN_ORDER_USD.toFixed(2)} or 100%` : 'Sell'));
      if (hintEl) hintEl.textContent = `${formatShares(m.shares)} sh${decBal > 0 ? ` · Dec ${formatDecimalWallet(decBal)}` : ''}`;
    }

    const moneyBtn = backdrop.querySelector('#stk-money-btn');
    if (moneyBtn) {
      const qbAmt = round2(Number(st.quickBuyAmount) || 10);
      moneyBtn.classList.toggle('is-sell', !isBuy);
      if (isBuy) {
        moneyBtn.textContent = `Buy ${formatDecimalMoney(qbAmt)}`;
        moneyBtn.disabled = availCash + 0.0005 < qbAmt;
      } else {
        moneyBtn.textContent = `Sell ${formatDecimalMoney(qbAmt)}`;
        moneyBtn.disabled = m.shares <= 0 || m.marketValue + 0.0005 < qbAmt;
      }
    }
  }

  function updateTradeModalLive(app) {
    if (!activeModalRef || !ui.openSymbol) return;
    if (!activeModalRef.isConnected) {
      activeModalRef = null;
      ui.openSymbol = null;
      return;
    }
    const st = ensureStocks(app.state);
    const m = getStockMetrics(st, ui.openSymbol);
    const isUp = m.changePct >= 0;

    const pEl = activeModalRef.querySelector('#stk-modal-price');
    const cEl = activeModalRef.querySelector('#stk-modal-change');
    const hiEl = activeModalRef.querySelector('#stk-modal-high');
    const loEl = activeModalRef.querySelector('#stk-modal-low');
    const chartEl = activeModalRef.querySelector('#stk-modal-chart');
    const posEl = activeModalRef.querySelector('#stk-modal-pos');

    if (pEl) pEl.textContent = formatPriceExact(m.price);
    if (cEl) {
      cEl.textContent = formatSignedPct(m.changePct);
      cEl.className = `stk-change-pill tabular ${isUp ? 'is-up' : 'is-down'}`;
    }
    if (hiEl) hiEl.textContent = formatPriceCompact(m.high);
    if (loEl) loEl.textContent = formatPriceCompact(m.low);
    if (chartEl) chartEl.innerHTML = renderActiveChart(m, 420, 148, true);
    if (posEl) {
      if (m.shares > 0) {
        const pnlCls = m.unrealizedPnl > 0.0000005 ? 'is-profit' : m.unrealizedPnl < -0.0000005 ? 'is-loss' : 'is-flat';
        const txtCls = m.unrealizedPnl > 0.0000005 ? 'text-green' : m.unrealizedPnl < -0.0000005 ? 'text-red' : '';
        posEl.className = `stk-pnl-hero tabular ${pnlCls}`;
        posEl.innerHTML = `
          <div class="stk-pnl-hero-top">
            <span class="stk-pnl-hero-lbl">${m.unrealizedPnl >= 0 ? 'Profit' : 'Loss'}</span>
            <span class="stk-change-pill ${m.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}">${formatSignedPct(m.unrealizedPct)}</span>
          </div>
          <strong class="stk-pnl-hero-val ${txtCls}">${formatSignedMoney(m.unrealizedPnl)}</strong>
          <span class="stk-pnl-hero-sub">Buy ${formatPriceCompact(m.avgCost)} · Now ${formatPriceCompact(m.price)} · ${formatShares(m.shares)} sh</span>
        `;
      } else {
        posEl.className = 'stk-pnl-hero is-hidden';
        posEl.innerHTML = '';
      }
    }
    syncTradeModalOrder(activeModalRef, app);
  }

  function openTradeModal(app, symbol) {
    const root = document.getElementById('modal-root');
    if (!root || !COMPANY_MAP.has(symbol)) return;
    ui.openSymbol = symbol;
    ui.tradeMode = 'buy';
    ui.tradePct = 50;
    ui.inputSource = 'pct';

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    activeModalRef = backdrop;

    const close = () => {
      ui.openSymbol = null;
      activeModalRef = null;
      backdrop.remove();
      render(app);
    };

    const st = ensureStocks(app.state);
    const m = getStockMetrics(st, symbol);
    const isUp = m.changePct >= 0;

    backdrop.innerHTML = `
      <div class="modal-card stk-modal-card" role="dialog" aria-modal="true" aria-label="${U.escapeHtml(m.company.name)}">
        <div class="modal-header stk-modal-head">
          <div class="stk-modal-title">
            <h3>${U.escapeHtml(m.company.name)}</h3>
            <span class="stk-ticker-muted">${U.escapeHtml(m.company.symbol)}</span>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
        </div>
        <div class="modal-body stk-modal-body">
          <div class="stk-modal-price-bar">
            <div class="stk-modal-price-row">
              <strong class="stk-modal-price tabular" id="stk-modal-price">${formatPriceExact(m.price)}</strong>
              <span class="stk-change-pill tabular ${isUp ? 'is-up' : 'is-down'}" id="stk-modal-change">${formatSignedPct(m.changePct)}</span>
            </div>
            <div class="stk-chart-toggle" role="tablist" aria-label="Chart type">
              <button type="button" class="stk-toggle-btn${ui.chartType === 'line' ? ' active' : ''}" data-stk-chart="line">Graph</button>
              <button type="button" class="stk-toggle-btn${ui.chartType === 'candle' ? ' active' : ''}" data-stk-chart="candle">Candle</button>
            </div>
          </div>

          <div class="stk-pnl-hero is-hidden tabular" id="stk-modal-pos"></div>

          <div class="stk-modal-chart-wrap" id="stk-modal-chart">
            ${renderActiveChart(m, 420, 148, true)}
          </div>

          <div class="stk-range-row tabular">
            <span>L <strong id="stk-modal-low">${formatPriceCompact(m.low)}</strong></span>
            <span>Base <strong>${formatPriceCompact(m.basePrice)}</strong></span>
            <span>H <strong id="stk-modal-high">${formatPriceCompact(m.high)}</strong></span>
          </div>

          <div class="stack-sm">
            <div class="loan-lbl-row">
              <span class="loan-lbl" id="stk-pct-label">Buy · 50%</span>
              <span class="stk-hint-mini tabular" id="stk-order-hint"></span>
            </div>
            <input type="number" id="stk-qty-input" class="input tabular" min="0" step="any" value="0" placeholder="Shares" />
            <input type="range" id="stk-pct-range" class="loan-slider" min="0" max="100" step="1" value="50" />
            <div class="loan-quick-row">
              <button type="button" class="loan-chip" data-stk-pct="25">25%</button>
              <button type="button" class="loan-chip" data-stk-pct="50">50%</button>
              <button type="button" class="loan-chip" data-stk-pct="75">75%</button>
              <button type="button" class="loan-chip" data-stk-pct="100">Max</button>
            </div>
            <button type="button" class="btn btn-primary btn-lg btn-block" id="stk-order-submit">Buy</button>
          </div>

          <div class="stk-mode-swipe is-buy" id="stk-mode-switch" role="tablist" aria-label="Swipe Buy or Sell">
            <span class="stk-mode-thumb" aria-hidden="true"></span>
            <button type="button" class="stk-mode-opt active" data-stk-mode="buy">Buy</button>
            <button type="button" class="stk-mode-opt" data-stk-mode="sell">Sell</button>
          </div>

          <div class="stk-quick-money-wrap">
            <div class="stk-quick-money">
              <button type="button" class="stk-money-btn tabular" id="stk-money-btn">Buy ${formatDecimalMoney(st.quickBuyAmount)}</button>
              <button type="button" class="icon-btn stk-money-edit" id="stk-money-edit" aria-label="Set quick buy amount" title="Set amount">${U.icon('edit')}</button>
            </div>
            <div class="stk-money-editor hidden" id="stk-money-editor">
              <span class="stk-money-prefix">$</span>
              <input type="number" id="stk-money-input" class="input tabular stk-money-input" min="1" step="any" value="${st.quickBuyAmount}" placeholder="Amount" />
              <button type="button" class="btn btn-primary btn-sm" id="stk-money-save">Set</button>
            </div>
          </div>
        </div>
      </div>
    `;

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-close]')) close();
    });

    backdrop.querySelectorAll('[data-stk-chart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-stk-chart') === 'candle' ? 'candle' : 'line';
        ui.chartType = next;
        backdrop.querySelectorAll('[data-stk-chart]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-stk-chart') === next));
        updateTradeModalLive(app);
      });
    });

    const modeSwitch = backdrop.querySelector('#stk-mode-switch');
    const modeThumb = modeSwitch ? modeSwitch.querySelector('.stk-mode-thumb') : null;
    const setTradeMode = (nextMode) => {
      const next = nextMode === 'sell' ? 'sell' : 'buy';
      const changed = ui.tradeMode !== next;
      ui.tradeMode = next;
      if (modeSwitch) {
        modeSwitch.classList.toggle('is-sell', next === 'sell');
        modeSwitch.classList.toggle('is-buy', next === 'buy');
      }
      backdrop.querySelectorAll('[data-stk-mode]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-stk-mode') === next));
      if (changed) {
        ui.inputSource = 'pct';
        ui.tradePct = next === 'sell' ? 100 : 50;
        syncTradeModalOrder(backdrop, app);
      }
    };

    let suppressModeClick = false;
    backdrop.querySelectorAll('[data-stk-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (suppressModeClick) {
          suppressModeClick = false;
          return;
        }
        setTradeMode(btn.getAttribute('data-stk-mode'));
      });
    });

    if (modeSwitch && modeThumb) {
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startPos = 0;
      let halfW = 1;
      let lastT = 0;

      const onDown = (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        dragging = true;
        moved = false;
        startX = e.clientX;
        startPos = ui.tradeMode === 'sell' ? 1 : 0;
        lastT = startPos;
        halfW = Math.max(40, (modeSwitch.clientWidth - 8) / 2);
        modeSwitch.classList.add('is-dragging');
        if (modeSwitch.setPointerCapture && e.pointerId !== undefined) {
          try { modeSwitch.setPointerCapture(e.pointerId); } catch (_) {}
        }
      };

      const onMove = (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        if (Math.abs(dx) > 6) moved = true;
        if (!moved) return;
        const t = Math.max(0, Math.min(1, startPos + dx / halfW));
        lastT = t;
        modeThumb.style.transform = `translateX(${(t * 100).toFixed(2)}%)`;
        modeSwitch.classList.toggle('is-sell', t >= 0.5);
        modeSwitch.classList.toggle('is-buy', t < 0.5);
      };

      const onUp = (e) => {
        if (!dragging) return;
        dragging = false;
        modeSwitch.classList.remove('is-dragging');
        modeThumb.style.transform = '';
        if (moved) {
          const dx = e.clientX - startX;
          let target = lastT >= 0.5 ? 'sell' : 'buy';
          if (dx >= 18) target = 'sell';
          else if (dx <= -18) target = 'buy';
          suppressModeClick = true;
          setTimeout(() => { suppressModeClick = false; }, 120);
          setTradeMode(target);
        }
      };

      modeSwitch.addEventListener('pointerdown', onDown);
      modeSwitch.addEventListener('pointermove', onMove);
      modeSwitch.addEventListener('pointerup', onUp);
      modeSwitch.addEventListener('pointercancel', onUp);
    }

    const qtyInput = backdrop.querySelector('#stk-qty-input');
    const rangeInput = backdrop.querySelector('#stk-pct-range');

    qtyInput.addEventListener('input', () => {
      ui.inputSource = 'shares';
      syncTradeModalOrder(backdrop, app);
    });

    rangeInput.addEventListener('input', () => {
      ui.inputSource = 'pct';
      ui.tradePct = Number(rangeInput.value) || 0;
      syncTradeModalOrder(backdrop, app);
    });

    backdrop.querySelectorAll('[data-stk-pct]').forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.inputSource = 'pct';
        ui.tradePct = Math.max(0, Math.min(100, Number(chip.getAttribute('data-stk-pct')) || 0));
        syncTradeModalOrder(backdrop, app);
      });
    });

    backdrop.querySelector('#stk-order-submit').addEventListener('click', () => {
      const qty = round6(ui.tradeQty);
      const res = ui.tradeMode === 'buy'
        ? buyShares(app, symbol, qty)
        : sellShares(app, symbol, qty);
      if (res.ok) {
        ui.inputSource = 'pct';
        if (ui.tradeMode === 'sell') {
          const cur = ensureStocks(app.state).holdings[symbol];
          if (!cur || cur.shares <= 0) ui.tradePct = 0;
        }
        updateTradeModalLive(app);
      }
    });

    const moneyBtn = backdrop.querySelector('#stk-money-btn');
    const moneyEditBtn = backdrop.querySelector('#stk-money-edit');
    const moneyEditor = backdrop.querySelector('#stk-money-editor');
    const moneyInput = backdrop.querySelector('#stk-money-input');
    const moneySaveBtn = backdrop.querySelector('#stk-money-save');

    const saveQuickAmount = () => {
      if (!moneyInput) return;
      const res = setQuickBuyAmount(app, moneyInput.value);
      if (res.ok) {
        moneyInput.value = String(res.amount);
        if (moneyEditor) moneyEditor.classList.add('hidden');
        syncTradeModalOrder(backdrop, app);
      }
    };

    if (moneyBtn) {
      moneyBtn.addEventListener('click', () => {
        const curSt = ensureStocks(app.state);
        const res = ui.tradeMode === 'sell'
          ? sellByAmount(app, symbol, curSt.quickBuyAmount)
          : buyByAmount(app, symbol, curSt.quickBuyAmount);
        if (res.ok) {
          if (ui.tradeMode === 'sell') {
            const cur = ensureStocks(app.state).holdings[symbol];
            if (!cur || cur.shares <= 0) ui.tradePct = 0;
          }
          updateTradeModalLive(app);
        }
      });
    }

    if (moneyEditBtn && moneyEditor) {
      moneyEditBtn.addEventListener('click', () => {
        const isHidden = moneyEditor.classList.toggle('hidden');
        if (!isHidden && moneyInput) {
          moneyInput.value = String(ensureStocks(app.state).quickBuyAmount || 10);
          moneyInput.focus();
          try { moneyInput.select(); } catch (_) {}
        }
      });
    }

    if (moneySaveBtn) moneySaveBtn.addEventListener('click', saveQuickAmount);
    if (moneyInput) {
      moneyInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveQuickAmount();
        }
      });
    }

    root.innerHTML = '';
    root.appendChild(backdrop);
    updateTradeModalLive(app);
  }

  function render(app) {
    const container = document.getElementById('view-stocks');
    if (!container || !app || !app.state) return;

    const st = ensureStocks(app.state);
    const summary = getPortfolioSummary(app.state);
    const q = ui.search.trim().toLowerCase();

    const rows = COMPANIES.map((c) => getStockMetrics(st, c.symbol)).filter((m) => {
      if (ui.filter === 'owned' && m.shares <= 0) return false;
      if (ui.filter === 'gainers' && m.changePct < 0) return false;
      if (ui.filter === 'losers' && m.changePct >= 0) return false;
      if (q && !m.company.symbol.toLowerCase().includes(q) && !m.company.name.toLowerCase().includes(q) && !m.company.sector.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const renderOwnedCard = (m) => {
      const isProfit = m.unrealizedPnl > 0.0000005;
      const isLoss = m.unrealizedPnl < -0.0000005;
      const toneCls = isProfit ? 'is-profit' : isLoss ? 'is-loss' : 'is-flat';
      const txtCls = isProfit ? 'text-green' : isLoss ? 'text-red' : '';
      return `
        <button type="button" class="stk-card is-owned ${toneCls}" data-open-stock="${U.escapeHtml(m.company.symbol)}">
          <div class="stk-card-top">
            <span class="stk-name-main">${U.escapeHtml(m.company.name)}</span>
            <span class="stk-ticker-muted">${U.escapeHtml(m.company.symbol)}</span>
          </div>
          <div class="stk-owned-hero tabular">
            <strong class="stk-owned-pnl ${txtCls}">${formatSignedMoney(m.unrealizedPnl)}</strong>
            <span class="stk-change-pill ${m.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}">${formatSignedPct(m.unrealizedPct)}</span>
          </div>
          <div class="stk-spark-wrap is-compact">
            ${renderActiveChart(m, 180, 38, false)}
          </div>
          <div class="stk-owned-meta tabular">
            <span>Buy ${formatPriceCompact(m.avgCost)}</span>
            <span>Now ${formatPriceCompact(m.price)}</span>
            <span>${formatShares(m.shares)} sh</span>
          </div>
        </button>
      `;
    };

    const renderMarketCard = (m) => {
      const isUp = m.changePct >= 0;
      return `
        <button type="button" class="stk-card" data-open-stock="${U.escapeHtml(m.company.symbol)}">
          <div class="stk-card-top">
            <span class="stk-name-main">${U.escapeHtml(m.company.name)}</span>
            <span class="stk-change-pill tabular ${isUp ? 'is-up' : 'is-down'}">${formatSignedPct(m.changePct)}</span>
          </div>
          <div class="stk-spark-wrap">
            ${renderActiveChart(m, 180, 46, false)}
          </div>
          <div class="stk-card-bottom tabular">
            <strong class="stk-price" title="${formatPriceExact(m.price)}">${formatPriceCompact(m.price)}</strong>
            <span class="stk-ticker-muted">${U.escapeHtml(m.company.symbol)}</span>
          </div>
        </button>
      `;
    };

    const renderCard = (m) => (m.shares > 0 ? renderOwnedCard(m) : renderMarketCard(m));

    let gridsHtml = '';
    if (rows.length === 0) {
      gridsHtml = `<div class="stk-grid"><div class="stk-empty">No stocks</div></div>`;
    } else if (ui.filter === 'all') {
      const ownedRows = rows.filter((m) => m.shares > 0);
      const otherRows = rows.filter((m) => m.shares <= 0);
      if (ownedRows.length > 0) {
        gridsHtml += `
          <div class="stk-section">
            <div class="stk-section-head tabular">
              <span class="stk-section-title">Your Holdings (${ownedRows.length})</span>
              <strong class="stk-section-pnl ${summary.unrealizedPnl >= 0 ? 'text-green' : 'text-red'}">${formatSignedMoney(summary.unrealizedPnl)}</strong>
            </div>
            <div class="stk-grid">${ownedRows.map(renderOwnedCard).join('')}</div>
          </div>
        `;
      }
      if (otherRows.length > 0) {
        gridsHtml += `
          <div class="stk-section">
            ${ownedRows.length > 0 ? `
              <div class="stk-section-head">
                <span class="stk-section-title">Market (${otherRows.length})</span>
              </div>
            ` : ''}
            <div class="stk-grid">${otherRows.map(renderMarketCard).join('')}</div>
          </div>
        `;
      }
    } else {
      const sorted = rows.slice().sort((a, b) => (b.shares > 0 ? 1 : 0) - (a.shares > 0 ? 1 : 0));
      gridsHtml = `<div class="stk-grid">${sorted.map(renderCard).join('')}</div>`;
    }

    const totalTone = summary.unrealizedPnl > 0.0000005 ? 'is-profit' : summary.unrealizedPnl < -0.0000005 ? 'is-loss' : '';
    const totalTxt = summary.unrealizedPnl > 0.0000005 ? 'text-green' : summary.unrealizedPnl < -0.0000005 ? 'text-red' : '';

    container.innerHTML = `
      <div class="stk-wrap">
        <div class="stk-summary tabular">
          <div class="card stk-hero-kpi ${totalTone}">
            <div class="stk-hero-top">
              <span class="stk-hero-label">Profit / Loss</span>
              ${summary.ownedCount > 0 ? `<span class="stk-change-pill ${summary.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}">${formatSignedPct(summary.unrealizedPct)}</span>` : ''}
            </div>
            <strong class="stk-hero-val ${totalTxt}">${formatSignedMoney(summary.unrealizedPnl)}</strong>
            <span class="stk-hero-sub">${summary.ownedCount > 0 ? `Cost ${formatDecimalMoney(summary.totalInvested)} · Now ${formatDecimalMoney(summary.totalValue)}` : 'No holdings yet'}</span>
          </div>
          <div class="stk-mini-stats">
            <div class="card stk-mini-card">
              <span class="stk-mini-lbl">Value</span>
              <strong class="stk-mini-val">${formatDecimalMoney(summary.totalValue)}</strong>
            </div>
            <div class="card stk-mini-card">
              <span class="stk-mini-lbl">Booked</span>
              <strong class="stk-mini-val ${summary.realizedPnl > 0.0000005 ? 'text-green' : summary.realizedPnl < -0.0000005 ? 'text-red' : ''}">${formatSignedMoney(summary.realizedPnl)}</strong>
            </div>
            <div class="card stk-mini-card is-decimal">
              <span class="stk-mini-lbl">Decimal</span>
              <strong class="stk-mini-val">${formatDecimalWallet(summary.decimalBalance)}</strong>
            </div>
          </div>
        </div>

        <div class="stk-toolbar">
          <div class="stk-filter-row">
            <button type="button" class="filter-pill${ui.filter === 'all' ? ' active' : ''}" data-stk-filter="all">All</button>
            <button type="button" class="filter-pill${ui.filter === 'owned' ? ' active' : ''}" data-stk-filter="owned">Owned${summary.ownedCount > 0 ? ` (${summary.ownedCount})` : ''}</button>
            <button type="button" class="filter-pill${ui.filter === 'gainers' ? ' active' : ''}" data-stk-filter="gainers">Up</button>
            <button type="button" class="filter-pill${ui.filter === 'losers' ? ' active' : ''}" data-stk-filter="losers">Down</button>
          </div>
          <div class="stk-toolbar-right">
            <div class="stk-chart-toggle" role="tablist" aria-label="Chart type">
              <button type="button" class="stk-toggle-btn${ui.chartType === 'line' ? ' active' : ''}" data-stk-chart-view="line">Graph</button>
              <button type="button" class="stk-toggle-btn${ui.chartType === 'candle' ? ' active' : ''}" data-stk-chart-view="candle">Candle</button>
            </div>
            <input type="search" id="stk-search-input" class="input stk-search" placeholder="Search..." value="${U.escapeHtml(ui.search)}" />
          </div>
        </div>

        ${gridsHtml}
      </div>
    `;

    container.querySelectorAll('[data-stk-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.filter = btn.getAttribute('data-stk-filter') || 'all';
        render(app);
      });
    });

    container.querySelectorAll('[data-stk-chart-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.chartType = btn.getAttribute('data-stk-chart-view') === 'candle' ? 'candle' : 'line';
        render(app);
      });
    });

    const searchInput = container.querySelector('#stk-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        ui.search = searchInput.value || '';
        const caret = searchInput.selectionStart;
        render(app);
        const ref = container.querySelector('#stk-search-input');
        if (ref) {
          ref.focus();
          try { ref.setSelectionRange(caret, caret); } catch (_) {}
        }
      });
    }

    container.querySelectorAll('[data-open-stock]').forEach((card) => {
      card.addEventListener('click', () => {
        openTradeModal(app, card.getAttribute('data-open-stock'));
      });
    });
  }

  global.DTStocks = {
    COMPANIES,
    ensureStocks,
    tick,
    getPortfolioSummary,
    buyShares,
    buyByAmount,
    sellByAmount,
    setQuickBuyAmount,
    sellShares,
    openTradeModal,
    render
  };
})(window);

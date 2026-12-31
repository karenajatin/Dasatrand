/* ==========================================================================
   DASATREND — Bank EMI Loan Module (8% p.a. Reducing Balance)
   Collateral:
     1. Real Estate (standard USD properties · Rare REM protected)
     2. Factory Machines (selectable Cloth Factory & Shoe Company slots)
   Max LTV: 90% · Duration choice: 1, 2, 3, or 5 years (12 / 24 / 36 / 60 mo)
   Auto-EMI Waterfall: Cash -> Locked Reserve -> Auto-Sell lowest collateral
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  const ANNUAL_RATE = 0.08;        // 8% p.a. reducing balance (real banking EMI)
  const MONTHLY_RATE = ANNUAL_RATE / 12;
  const TERM_OPTIONS = [1, 2, 3, 5]; // years
  const DEFAULT_TERM_YEARS = 3;
  const DAYS_PER_MONTH = 30;       // 1 game month = 30 game days
  const MAX_LTV = 0.90;            // Up to 90% of collateral value
  const MIN_PROPERTY_LOAN = 1000;
  const MIN_MACHINE_LOAN = 100;
  const MAX_CATCHUP_MONTHS = 120;

  // Finance — Player acts as a finance company, lending cash to others for monthly EMI
  const LEND_ANNUAL_RATE = 0.08;
  const FINANCE_RATE_OPTIONS = [0.08];
  const LEND_MIN_AMOUNT = 100;
  const FINANCE_TERM_MONTHS = [6, 12, 24, 36]; // game months (30 game days each)
  const DEFAULT_FINANCE_MONTHS = 12;
  const LEND_TERMS_DAYS = FINANCE_TERM_MONTHS.map((m) => m * DAYS_PER_MONTH);
  const DEFAULT_LEND_DAYS = DEFAULT_FINANCE_MONTHS * DAYS_PER_MONTH;
  const LEND_BORROWERS = [
    'Apex Traders',
    'Mehta Textiles',
    'Orbit Logistics',
    'Nova Retail',
    'Solis Farms',
    'Veridian Tech',
    'Kiran Motors',
    'Harbor Foods',
    'Crestline Builders',
    'Zenith Solar'
  ];

  function getCurrentGameDay(state) {
    if (state && state.account && state.account.createdAt) {
      return C.getGameClock(state.account.createdAt).day;
    }
    return 1;
  }

  function calcFinanceEmi(rawAmount, rawMonths, rawRate) {
    const principal = Math.max(0, Math.round(Number(rawAmount) || 0));
    const termMonths = FINANCE_TERM_MONTHS.includes(Number(rawMonths)) ? Number(rawMonths) : DEFAULT_FINANCE_MONTHS;
    const annualRate = FINANCE_RATE_OPTIONS.includes(Number(rawRate)) ? Number(rawRate) : LEND_ANNUAL_RATE;
    const monthlyRate = annualRate / 12;
    if (principal <= 0) {
      return {
        principal: 0,
        termMonths,
        termDays: termMonths * DAYS_PER_MONTH,
        annualRate,
        monthlyEmi: 0,
        totalInterest: 0,
        totalReturn: 0
      };
    }
    if (global.DTMath && global.DTMath.finance) {
      const calc = global.DTMath.finance.calcEmi(principal, termMonths, annualRate);
      return {
        principal: calc.principal,
        termMonths: calc.termMonths,
        termDays: calc.termMonths * DAYS_PER_MONTH,
        annualRate: calc.annualRate,
        monthlyEmi: calc.monthlyEmi,
        totalInterest: calc.totalInterest,
        totalReturn: calc.totalReturn
      };
    }
    const pow = Math.pow(1 + monthlyRate, termMonths);
    const monthlyEmi = Math.max(1, Math.round((principal * monthlyRate * pow) / (pow - 1)));
    const totalReturn = monthlyEmi * termMonths;
    const totalInterest = Math.max(0, totalReturn - principal);
    return {
      principal,
      termMonths,
      termDays: termMonths * DAYS_PER_MONTH,
      annualRate,
      monthlyEmi,
      totalInterest,
      totalReturn
    };
  }

  function ensureLoanState(state) {
    if (!Array.isArray(state.loans)) state.loans = [];
    if (!Number.isFinite(Number(state.loanReserve)) || Number(state.loanReserve) < 0) {
      state.loanReserve = 0;
    }
    state.loanReserve = C.roundMoney(state.loanReserve);
    if (!state.lending || typeof state.lending !== 'object') {
      state.lending = { notes: [], totalInterestEarned: 0 };
    }
    if (!Array.isArray(state.lending.notes)) state.lending.notes = [];
    if (!Number.isFinite(Number(state.lending.totalInterestEarned)) || Number(state.lending.totalInterestEarned) < 0) {
      state.lending.totalInterestEarned = 0;
    }
    // Migrate legacy interest-only lending notes into EMI finance loans seamlessly
    state.lending.notes.forEach((n) => {
      if (!n || n.isEmi) return;
      const principal = Math.max(0, C.roundMoney(n.principal || 0));
      const oldInterest = Math.max(0, Math.floor(Number(n.accruedInterest) || 0));
      if (oldInterest > 0) {
        state.cash = C.roundMoney((Number(state.cash) || 0) + oldInterest);
        state.lifetimeEarnings = C.roundMoney((Number(state.lifetimeEarnings) || 0) + oldInterest);
        state.lending.totalInterestEarned = C.roundMoney((Number(state.lending.totalInterestEarned) || 0) + oldInterest);
      }
      const rate = FINANCE_RATE_OPTIONS.includes(Number(n.annualRate)) ? Number(n.annualRate) : 0.08;
      const estMonths = Math.max(6, Math.round((Number(n.termDays) || 90) / DAYS_PER_MONTH));
      const termMonths = FINANCE_TERM_MONTHS.includes(estMonths) ? estMonths : DEFAULT_FINANCE_MONTHS;
      const calc = calcFinanceEmi(principal, termMonths, rate);
      n.isEmi = true;
      n.annualRate = rate;
      n.termMonths = termMonths;
      n.termDays = termMonths * DAYS_PER_MONTH;
      n.remainingPrincipal = principal;
      n.monthlyEmi = calc.monthlyEmi;
      n.totalReturn = calc.totalReturn;
      n.totalInterest = calc.totalInterest;
      n.paidMonths = 0;
      n.totalReceived = 0;
      n.collectedInterest = C.roundMoney((Number(n.collectedInterest) || 0) + oldInterest);
      n.accruedInterest = 0;
      n.elapsedSec = 0;
    });
  }

  function calcLendingPreview(rawAmount, rawDaysOrMonths, rawRate) {
    const num = Number(rawDaysOrMonths) || DEFAULT_FINANCE_MONTHS;
    const months = num >= 30 ? Math.round(num / DAYS_PER_MONTH) : num;
    const calc = calcFinanceEmi(rawAmount, months, rawRate);
    return {
      principal: calc.principal,
      termDays: calc.termDays,
      termMonths: calc.termMonths,
      annualRate: calc.annualRate,
      monthlyEmi: calc.monthlyEmi,
      monthlyInterest: Math.round(calc.totalInterest / Math.max(1, calc.termMonths)),
      totalInterest: calc.totalInterest,
      maturityTotal: calc.totalReturn
    };
  }

  function getLendingSummary(state) {
    ensureLoanState(state);
    let totalLent = 0;
    let remainingPrincipal = 0;
    let monthlyEmiIncome = 0;
    state.lending.notes.forEach((n) => {
      totalLent += Number(n.principal) || 0;
      remainingPrincipal += Math.max(0, Number(n.remainingPrincipal != null ? n.remainingPrincipal : n.principal) || 0);
      monthlyEmiIncome += Math.max(0, Number(n.monthlyEmi) || 0);
    });
    return {
      count: state.lending.notes.length,
      totalLent: C.roundMoney(totalLent),
      remainingPrincipal: C.roundMoney(remainingPrincipal),
      monthlyIncome: C.roundMoney(monthlyEmiIncome),
      monthlyEmiIncome: C.roundMoney(monthlyEmiIncome),
      totalInterestEarned: C.roundMoney(state.lending.totalInterestEarned || 0)
    };
  }

  function lendCash(app, rawAmount, rawMonths, rawRate) {
    if (!app || !app.state) return { ok: false, reason: 'no_state' };
    const state = app.state;
    ensureLoanState(state);
    const amount = Math.round(Number(rawAmount) || 0);
    if (!Number.isFinite(amount) || amount < LEND_MIN_AMOUNT) return { ok: false, reason: 'below_min' };
    if (amount > (Number(state.cash) || 0)) return { ok: false, reason: 'insufficient_cash' };

    const num = Number(rawMonths) || DEFAULT_FINANCE_MONTHS;
    const termMonths = FINANCE_TERM_MONTHS.includes(num >= 30 ? Math.round(num / DAYS_PER_MONTH) : num)
      ? (num >= 30 ? Math.round(num / DAYS_PER_MONTH) : num)
      : DEFAULT_FINANCE_MONTHS;
    const annualRate = FINANCE_RATE_OPTIONS.includes(Number(rawRate)) ? Number(rawRate) : LEND_ANNUAL_RATE;
    const calc = calcFinanceEmi(amount, termMonths, annualRate);
    const currentDay = getCurrentGameDay(state);
    const borrower = LEND_BORROWERS[Math.floor(Math.random() * LEND_BORROWERS.length)];

    state.cash = C.roundMoney(state.cash - amount);
    const note = {
      id: 'fin_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      isEmi: true,
      borrower,
      principal: amount,
      remainingPrincipal: amount,
      annualRate,
      termMonths,
      termDays: termMonths * DAYS_PER_MONTH,
      monthlyEmi: calc.monthlyEmi,
      totalInterest: calc.totalInterest,
      totalReturn: calc.totalReturn,
      paidMonths: 0,
      totalReceived: 0,
      collectedInterest: 0,
      startDay: currentDay,
      maturityDay: currentDay + termMonths * DAYS_PER_MONTH,
      elapsedSec: 0,
      createdAt: Date.now()
    };
    state.lending.notes.unshift(note);

    const ratePct = Math.round(annualRate * 100);
    S.addLedgerEntry(state, 'upgrade', 'Finance Loan Given', `${borrower} · ${termMonths}m @ ${ratePct}% · EMI ${U.formatSmartMoney(calc.monthlyEmi)}`, -amount, 'usd');
    U.playSound('success');
    if (U.showToast) {
      U.showToast('Finance Loan Given', `${U.formatSmartMoney(amount)} to ${borrower} · EMI ${U.formatSmartMoney(calc.monthlyEmi)}/mo`, 'success');
    }
    S.recordHistorySnapshot(state, true);
    app.onStateChanged();
    return { ok: true, note };
  }

  function collectLendingInterest(app, noteId) {
    // Kept for backward compatibility; EMI loans auto-pay monthly into cash
    void app; void noteId;
    return { ok: false };
  }

  function withdrawLendingNote(app, noteId) {
    if (!app || !app.state) return { ok: false };
    const state = app.state;
    ensureLoanState(state);
    const idx = state.lending.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return { ok: false };
    const note = state.lending.notes[idx];
    state.lending.notes.splice(idx, 1);

    const principalBack = Math.max(0, C.roundMoney(note.remainingPrincipal != null ? note.remainingPrincipal : note.principal));
    state.cash = C.roundMoney(state.cash + principalBack);

    S.addLedgerEntry(
      state,
      'task',
      'Finance Loan Closed',
      `${note.borrower} · ${note.paidMonths || 0}/${note.termMonths || 12} EMI paid`,
      principalBack,
      'usd'
    );
    U.playSound('success');
    if (U.showToast) {
      U.showToast('Loan Closed Early', `+${U.formatSmartMoney(principalBack)} principal returned`, 'success');
    }
    S.recordHistorySnapshot(state, true);
    app.onStateChanged();
    return { ok: true, total: principalBack, interest: 0 };
  }

  function tickLending(app, elapsedSec) {
    if (!app || !app.state || elapsedSec <= 0) return false;
    const state = app.state;
    ensureLoanState(state);
    if (state.lending.notes.length === 0) return false;

    const secondsPerDay = (C.MS_PER_GAME_DAY || 600000) / 1000;
    const monthSec = DAYS_PER_MONTH * secondsPerDay;
    const active = [];
    let changed = false;
    let totalEmisPaid = 0;
    let totalCashIn = 0;
    let completedCount = 0;

    state.lending.notes.forEach((n) => {
      const termMonths = Math.max(1, Number(n.termMonths) || DEFAULT_FINANCE_MONTHS);
      const monthlyRate = (Number(n.annualRate) || LEND_ANNUAL_RATE) / 12;
      const totalTermSec = termMonths * monthSec;
      const prevElapsed = Math.max(0, Number(n.elapsedSec) || 0);
      n.elapsedSec = Math.min(totalTermSec, prevElapsed + elapsedSec);

      let safety = 0;
      while (
        n.paidMonths < termMonths &&
        n.elapsedSec + 0.001 >= (n.paidMonths + 1) * monthSec &&
        safety < MAX_CATCHUP_MONTHS
      ) {
        safety++;
        const remP = Math.max(0, Number(n.remainingPrincipal) || 0);
        const isLast = (n.paidMonths + 1) >= termMonths;
        const interestPart = Math.max(0, Math.round(remP * monthlyRate));
        let emiPay = Math.max(1, Number(n.monthlyEmi) || Math.round(remP + interestPart));
        let principalPart;
        if (isLast) {
          principalPart = remP;
          emiPay = Math.max(1, Math.round(remP + interestPart));
        } else {
          principalPart = Math.min(remP, Math.max(0, emiPay - interestPart));
          if (principalPart >= remP) emiPay = Math.round(remP + interestPart);
        }

        n.remainingPrincipal = Math.max(0, C.roundMoney(remP - principalPart));
        n.paidMonths = (Number(n.paidMonths) || 0) + 1;
        n.totalReceived = C.roundMoney((Number(n.totalReceived) || 0) + emiPay);
        n.collectedInterest = C.roundMoney((Number(n.collectedInterest) || 0) + interestPart);

        state.cash = C.roundMoney((Number(state.cash) || 0) + emiPay);
        if (interestPart > 0) {
          state.lifetimeEarnings = C.roundMoney((Number(state.lifetimeEarnings) || 0) + interestPart);
          state.lending.totalInterestEarned = C.roundMoney((Number(state.lending.totalInterestEarned) || 0) + interestPart);
        }

        S.addLedgerEntry(
          state,
          'task',
          'EMI Received',
          `${n.borrower} · ${n.paidMonths}/${termMonths} (+${U.formatSmartMoney(interestPart)} profit)`,
          emiPay,
          'usd'
        );
        totalEmisPaid++;
        totalCashIn += emiPay;
        changed = true;
      }

      if (n.paidMonths >= termMonths || n.remainingPrincipal <= 0) {
        completedCount++;
        changed = true;
      } else {
        active.push(n);
      }
    });

    state.lending.notes = active;
    if (totalEmisPaid > 0 && U.showToast) {
      U.showToast(
        completedCount > 0 ? 'Finance Loan Completed!' : 'EMI Received!',
        `+${U.formatSmartMoney(totalCashIn)} (${totalEmisPaid} EMI${totalEmisPaid > 1 ? 's' : ''})`,
        'success'
      );
      U.playSound(completedCount > 0 ? 'milestone' : 'success');
    }
    return changed;
  }

  function isPropertyLoan(loan) {
    return Boolean(loan && loan.kind === 'property');
  }

  function isMachineLoan(loan) {
    return Boolean(loan && loan.kind === 'machine');
  }

  function isBankLoan(loan) {
    return isPropertyLoan(loan) || isMachineLoan(loan);
  }

  // Real banking reducing-balance EMI formula:
  // EMI = P * r * (1 + r)^n / ((1 + r)^n - 1), where r = annualRate / 12
  function calculateLoan(rawPrincipal, rawYears) {
    const principal = Math.max(0, Math.round(Number(rawPrincipal) || 0));
    const years = TERM_OPTIONS.includes(Number(rawYears)) ? Number(rawYears) : DEFAULT_TERM_YEARS;
    const termMonths = years * 12;
    if (principal <= 0) {
      return {
        principal: 0,
        annualRate: ANNUAL_RATE,
        termYears: years,
        termMonths,
        totalInterest: 0,
        totalPayable: 0,
        monthlyEmi: 0
      };
    }

    const r = MONTHLY_RATE;
    let monthlyEmi, totalPayable, totalInterest;
    if (global.DTMath && global.DTMath.finance) {
      const tot = global.DTMath.finance.calcReducingTotals(principal, r, termMonths);
      monthlyEmi = tot.monthlyEmi;
      totalPayable = tot.totalPayable;
      totalInterest = tot.totalInterest;
    } else {
      const factor = Math.pow(1 + r, termMonths);
      monthlyEmi = Math.round((principal * r * factor) / (factor - 1));
      let balance = principal;
      let sumPay = 0;
      for (let m = 1; m <= termMonths; m++) {
        const interest = balance * r;
        if (m === termMonths) {
          sumPay += balance + interest;
          balance = 0;
        } else {
          const payment = Math.min(monthlyEmi, balance + interest);
          sumPay += payment;
          balance = Math.max(0, balance - (payment - interest));
        }
      }
      totalPayable = Math.round(sumPay);
      totalInterest = Math.max(0, totalPayable - principal);
    }

    return {
      principal,
      annualRate: ANNUAL_RATE,
      termYears: years,
      termMonths,
      totalInterest,
      totalPayable,
      monthlyEmi
    };
  }

  // Exact outstanding principal using stored value or reducing-balance PV fallback for older saves
  function getRemainingPrincipal(loan) {
    if (!loan || !isBankLoan(loan)) return 0;
    if (Number.isFinite(Number(loan.remainingPrincipal)) && Number(loan.remainingPrincipal) >= 0) {
      return Math.round(Number(loan.remainingPrincipal));
    }
    const remM = Math.max(0, (loan.termMonths || 36) - (loan.paidMonths || 0));
    const remBal = Math.max(0, Math.round(loan.remainingBalance || 0));
    if (remM === 0 || remBal === 0) return 0;
    const emi = Math.max(0, Number(loan.monthlyEmi) || 0);
    if (global.DTMath && global.DTMath.finance) {
      return global.DTMath.finance.calcRemainingPrincipal(emi, MONTHLY_RATE, remM, remBal);
    }
    const pv = emi > 0 ? Math.round(emi * ((1 - Math.pow(1 + MONTHLY_RATE, -remM)) / MONTHLY_RATE)) : remBal;
    return Math.min(remBal, Math.max(0, pv));
  }

  // Max additional Top-Up amount allowed by 90% LTV on that loan's collateral
  function getMaxTopUp(state, loan) {
    if (!state || !loan || !isBankLoan(loan)) return 0;
    if (isPropertyLoan(loan)) {
      return getLoanSummary(state).availableToBorrow;
    }
    if (isMachineLoan(loan) && Array.isArray(loan.pledgedMachines)) {
      const liveMap = new Map();
      getAllFactoryMachines(state).forEach((m) => liveMap.set(m.key, m));
      let collateralValue = 0;
      loan.pledgedMachines.forEach((pm) => {
        const m = liveMap.get(pm.key || `${pm.factoryType}:${pm.slotId}`);
        if (m) collateralValue += m.value;
      });
      const maxTotal = Math.floor(collateralValue * MAX_LTV);
      return Math.max(0, maxTotal - getRemainingPrincipal(loan));
    }
    return 0;
  }

  function topUpLoan(app, loanId, rawAddAmount, rawYears) {
    if (!app || !app.state) return { ok: false, reason: 'no_state' };
    const state = app.state;
    ensureLoanState(state);
    const loan = state.loans.find((l) => l.id === loanId);
    if (!loan || !isBankLoan(loan)) return { ok: false, reason: 'not_found' };

    const addAmount = Math.round(Number(rawAddAmount) || 0);
    const minAdd = isMachineLoan(loan) ? MIN_MACHINE_LOAN : MIN_PROPERTY_LOAN;
    const maxTopUp = getMaxTopUp(state, loan);
    if (!Number.isFinite(addAmount) || addAmount < minAdd) return { ok: false, reason: 'below_min' };
    if (addAmount > maxTopUp) return { ok: false, reason: 'above_limit' };

    const oldRemPrincipal = getRemainingPrincipal(loan);
    const newPrincipal = oldRemPrincipal + addAmount;
    const calc = calculateLoan(newPrincipal, rawYears);
    const currentDay = getCurrentGameDay(state);

    loan.principal = Math.round((loan.principal || 0) + addAmount);
    loan.remainingPrincipal = newPrincipal;
    loan.annualRate = ANNUAL_RATE;
    loan.termYears = calc.termYears;
    loan.termMonths = calc.termMonths;
    loan.paidMonths = 0;
    loan.totalInterest = calc.totalInterest;
    loan.totalPayable = calc.totalPayable;
    loan.remainingBalance = calc.totalPayable;
    loan.monthlyEmi = calc.monthlyEmi;
    loan.nextDueDay = currentDay + DAYS_PER_MONTH;
    loan.overdue = false;
    loan.topUpCount = (loan.topUpCount || 0) + 1;

    state.cash = C.roundMoney((Number(state.cash) || 0) + addAmount);
    S.addLedgerEntry(
      state,
      'task',
      'Loan Top-Up',
      `+${U.formatSmartMoney(addAmount)} · ${calc.termYears}y · EMI ${U.formatSmartMoney(calc.monthlyEmi)}/mo`,
      addAmount,
      'usd'
    );
    S.recordHistorySnapshot(state, true);
    U.playSound('success');
    if (U.showCashFloat) U.showCashFloat(addAmount);
    if (U.showToast) U.showToast('Top-Up Added', `+${U.formatSmartMoney(addAmount)} → Cash`, 'success');
    app.onStateChanged();
    return { ok: true, loan, calc };
  }

  function getAllFactoryMachines(state) {
    const cloth = global.DTFactory && global.DTFactory.getLoanableMachineList
      ? global.DTFactory.getLoanableMachineList(state)
      : [];
    const shoe = global.DTShoe && global.DTShoe.getLoanableMachineList
      ? global.DTShoe.getLoanableMachineList(state)
      : [];
    return cloth.concat(shoe);
  }

  function getPledgedMachineKeySet(state) {
    ensureLoanState(state);
    const set = new Set();
    state.loans.forEach((l) => {
      if (!isMachineLoan(l) || !Array.isArray(l.pledgedMachines)) return;
      l.pledgedMachines.forEach((pm) => {
        if (pm && pm.key) set.add(pm.key);
        else if (pm && pm.factoryType && pm.slotId) set.add(`${pm.factoryType}:${pm.slotId}`);
      });
    });
    return set;
  }

  function isMachinePledged(state, factoryType, slotId) {
    if (!state || !Array.isArray(state.loans) || !slotId) return false;
    const target = `${factoryType}:${slotId}`;
    return state.loans.some((l) => {
      if (!isMachineLoan(l) || !Array.isArray(l.pledgedMachines)) return false;
      return l.pledgedMachines.some((pm) => pm && (pm.key === target || (pm.factoryType === factoryType && pm.slotId === slotId)));
    });
  }

  function getAvailableMachines(state) {
    const pledged = getPledgedMachineKeySet(state);
    return getAllFactoryMachines(state)
      .filter((m) => m.value > 0 && !pledged.has(m.key))
      .sort((a, b) => b.value - a.value);
  }

  function getLoanSummary(state) {
    ensureLoanState(state);
    const propertyLoans = state.loans.filter(isPropertyLoan);
    const machineLoans = state.loans.filter(isMachineLoan);
    const bankLoans = state.loans.filter(isBankLoan);
    const legacyLoans = state.loans.filter((l) => !isBankLoan(l));

    const activePropertyPrincipal = propertyLoans.reduce((sum, l) => sum + getRemainingPrincipal(l), 0);
    const bankRemaining = bankLoans.reduce((sum, l) => sum + Math.max(0, Math.round(l.remainingBalance || 0)), 0);
    const legacyDue = legacyLoans.reduce((sum, l) => sum + Math.max(0, Math.round(l.totalDue || 0)), 0);
    const monthlyEmiTotal = bankLoans.reduce((sum, l) => sum + Math.max(0, Math.round(l.monthlyEmi || 0)), 0);

    const loanableProps = global.DTRealEstate && global.DTRealEstate.getLoanablePropertyList
      ? global.DTRealEstate.getLoanablePropertyList(state)
      : [];
    const totalUsdPropertyValue = loanableProps.reduce((sum, item) => sum + item.currentValue, 0);
    const maxTotalLoan = Math.floor(totalUsdPropertyValue * MAX_LTV);
    const availableToBorrow = Math.max(0, maxTotalLoan - activePropertyPrincipal);

    const availableMachines = getAvailableMachines(state);
    const availableMachineValue = availableMachines.reduce((sum, m) => sum + m.value, 0);
    const pledgedMachineCount = getPledgedMachineKeySet(state).size;

    return {
      propertyLoans,
      machineLoans,
      bankLoans,
      legacyLoans,
      activeCount: state.loans.length,
      propertyLoanCount: propertyLoans.length,
      machineLoanCount: machineLoans.length,
      activePropertyPrincipal,
      totalOwed: bankRemaining + legacyDue,
      bankRemaining,
      legacyDue,
      monthlyEmiTotal,
      loanReserve: state.loanReserve,
      loanableProps,
      totalUsdPropertyValue,
      maxTotalLoan,
      availableToBorrow,
      availableMachines,
      availableMachineValue,
      pledgedMachineCount
    };
  }

  function releaseReserveIfDebtFree(state, opts) {
    ensureLoanState(state);
    const hasBankLoans = state.loans.some(isBankLoan);
    if (hasBankLoans || state.loanReserve <= 0) return 0;

    const released = C.roundMoney(state.loanReserve);
    state.loanReserve = 0;
    state.cash = C.roundMoney((Number(state.cash) || 0) + released);
    S.addLedgerEntry(state, 'task', 'Locked Reserve Released', 'All loans paid', released, 'usd');
    S.recordHistorySnapshot(state, true);
    if (!opts || !opts.silent) {
      if (U.showCashFloat) U.showCashFloat(released);
      if (U.showToast) U.showToast('Reserve Unlocked', `${U.formatSmartMoney(released)} → Cash`, 'success');
    }
    return released;
  }

  function takePropertyLoan(app, rawPrincipal, rawYears) {
    if (!app || !app.state) return { ok: false, reason: 'no_state' };
    const state = app.state;
    const summary = getLoanSummary(state);
    const principal = Math.round(Number(rawPrincipal) || 0);

    if (summary.loanableProps.length === 0) return { ok: false, reason: 'no_properties' };
    if (!Number.isFinite(principal) || principal < MIN_PROPERTY_LOAN) return { ok: false, reason: 'below_min' };
    if (principal > summary.availableToBorrow) return { ok: false, reason: 'above_limit' };

    const calc = calculateLoan(principal, rawYears);
    const currentDay = getCurrentGameDay(state);
    const loan = {
      id: 'ln_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
      kind: 'property',
      mode: 'bank_emi',
      collateral: 'realestate',
      collateralName: 'Property',
      principal: calc.principal,
      remainingPrincipal: calc.principal,
      annualRate: ANNUAL_RATE,
      termYears: calc.termYears,
      termMonths: calc.termMonths,
      totalInterest: calc.totalInterest,
      totalPayable: calc.totalPayable,
      remainingBalance: calc.totalPayable,
      monthlyEmi: calc.monthlyEmi,
      paidMonths: 0,
      nextDueDay: currentDay + DAYS_PER_MONTH,
      createdDay: currentDay
    };

    state.loans.push(loan);
    state.cash = C.roundMoney((Number(state.cash) || 0) + calc.principal);
    S.addLedgerEntry(
      state,
      'task',
      'Property Loan',
      `${calc.termYears}y · 8% EMI ${U.formatSmartMoney(calc.monthlyEmi)}/mo`,
      calc.principal,
      'usd'
    );
    S.recordHistorySnapshot(state, true);
    U.playSound('success');
    if (U.showCashFloat) U.showCashFloat(calc.principal);
    if (U.showToast) U.showToast('Loan Approved', `+${U.formatSmartMoney(calc.principal)}`, 'success');
    app.onStateChanged();
    return { ok: true, loan };
  }

  function takeMachineLoan(app, selectedKeys, rawPrincipal, rawYears) {
    if (!app || !app.state) return { ok: false, reason: 'no_state' };
    const state = app.state;
    ensureLoanState(state);

    const uniqueKeys = Array.from(new Set(Array.isArray(selectedKeys) ? selectedKeys : []));
    if (uniqueKeys.length === 0) return { ok: false, reason: 'no_selection' };

    const availMap = new Map();
    getAvailableMachines(state).forEach((m) => availMap.set(m.key, m));
    const chosen = uniqueKeys.map((k) => availMap.get(k)).filter(Boolean);
    if (chosen.length === 0) return { ok: false, reason: 'unavailable' };

    const collateralValue = chosen.reduce((sum, m) => sum + m.value, 0);
    const maxLoan = Math.floor(collateralValue * MAX_LTV);
    const principal = Math.round(Number(rawPrincipal) || 0);
    if (maxLoan < MIN_MACHINE_LOAN) return { ok: false, reason: 'value_too_low' };
    if (!Number.isFinite(principal) || principal < MIN_MACHINE_LOAN) return { ok: false, reason: 'below_min' };
    if (principal > maxLoan) return { ok: false, reason: 'above_limit' };

    const calc = calculateLoan(principal, rawYears);
    const currentDay = getCurrentGameDay(state);
    const pledgedMachines = chosen.map((m) => ({
      key: m.key,
      factoryType: m.factoryType,
      slotId: m.slotId,
      name: m.name
    }));

    const loan = {
      id: 'lnm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
      kind: 'machine',
      mode: 'bank_emi',
      collateral: 'machines',
      collateralName: `${chosen.length} Machine${chosen.length === 1 ? '' : 's'}`,
      pledgedMachines,
      principal: calc.principal,
      remainingPrincipal: calc.principal,
      annualRate: ANNUAL_RATE,
      termYears: calc.termYears,
      termMonths: calc.termMonths,
      totalInterest: calc.totalInterest,
      totalPayable: calc.totalPayable,
      remainingBalance: calc.totalPayable,
      monthlyEmi: calc.monthlyEmi,
      paidMonths: 0,
      nextDueDay: currentDay + DAYS_PER_MONTH,
      createdDay: currentDay
    };

    state.loans.push(loan);
    state.cash = C.roundMoney((Number(state.cash) || 0) + calc.principal);
    S.addLedgerEntry(
      state,
      'task',
      'Machine Loan',
      `${chosen.length} pledged · ${calc.termYears}y · 8% EMI`,
      calc.principal,
      'usd'
    );
    S.recordHistorySnapshot(state, true);
    U.playSound('success');
    if (U.showCashFloat) U.showCashFloat(calc.principal);
    if (U.showToast) U.showToast('Loan Approved', `+${U.formatSmartMoney(calc.principal)}`, 'success');
    app.onStateChanged();
    return { ok: true, loan };
  }

  function payDueFromWaterfall(state, loan, dueAmount, currentDay) {
    let stillOwed = Math.max(0, Math.round(dueAmount));
    let cashUsed = 0;
    let reserveUsed = 0;
    const soldAssets = [];
    let reserveAdded = 0;

    // 1. Cash first
    const availableCash = Math.max(0, Number(state.cash) || 0);
    if (availableCash > 0 && stillOwed > 0) {
      cashUsed = C.roundMoney(Math.min(availableCash, stillOwed));
      state.cash = C.roundMoney(availableCash - cashUsed);
      stillOwed = Math.max(0, Math.round(stillOwed - cashUsed));
    }

    // 2. Locked Loan Reserve second
    if (state.loanReserve > 0 && stillOwed > 0) {
      reserveUsed = C.roundMoney(Math.min(state.loanReserve, stillOwed));
      state.loanReserve = C.roundMoney(state.loanReserve - reserveUsed);
      stillOwed = Math.max(0, Math.round(stillOwed - reserveUsed));
    }

    // 3. Auto-sell lowest collateral
    if (isPropertyLoan(loan)) {
      while (stillOwed > 0 && global.DTRealEstate && global.DTRealEstate.getLoanablePropertyList) {
        const list = global.DTRealEstate.getLoanablePropertyList(state);
        if (!list.length) break;
        const sale = global.DTRealEstate.forceSellPropertyForLoan(state, list[0].id, `Day ${currentDay} EMI`);
        if (!sale.ok) break;
        soldAssets.push({ kind: 'property', ...sale });
        if (sale.salePrice >= stillOwed) {
          const excess = C.roundMoney(sale.salePrice - stillOwed);
          stillOwed = 0;
          if (excess > 0) {
            state.loanReserve = C.roundMoney(state.loanReserve + excess);
            reserveAdded = C.roundMoney(reserveAdded + excess);
          }
        } else {
          stillOwed = Math.max(0, Math.round(stillOwed - sale.salePrice));
        }
      }
    } else if (isMachineLoan(loan) && Array.isArray(loan.pledgedMachines)) {
      while (stillOwed > 0 && loan.pledgedMachines.length > 0) {
        const liveMap = new Map();
        getAllFactoryMachines(state).forEach((m) => liveMap.set(m.key, m));
        const livePledged = loan.pledgedMachines
          .map((pm) => liveMap.get(pm.key || `${pm.factoryType}:${pm.slotId}`))
          .filter(Boolean)
          .sort((a, b) => a.value - b.value);
        if (livePledged.length === 0) {
          loan.pledgedMachines = [];
          break;
        }
        const victim = livePledged[0];
        const mod = victim.factoryType === 'cloth' ? global.DTFactory : global.DTShoe;
        if (!mod || !mod.forceSellMachineForLoan) break;
        const sale = mod.forceSellMachineForLoan(state, victim.slotId, `Day ${currentDay} EMI`);
        loan.pledgedMachines = loan.pledgedMachines.filter(
          (pm) => (pm.key || `${pm.factoryType}:${pm.slotId}`) !== victim.key
        );
        if (!sale.ok) continue;
        soldAssets.push({ kind: 'machine', ...sale });
        if (sale.salePrice >= stillOwed) {
          const excess = C.roundMoney(sale.salePrice - stillOwed);
          stillOwed = 0;
          if (excess > 0) {
            state.loanReserve = C.roundMoney(state.loanReserve + excess);
            reserveAdded = C.roundMoney(reserveAdded + excess);
          }
        } else {
          stillOwed = Math.max(0, Math.round(stillOwed - sale.salePrice));
        }
      }
    }

    const paidNow = Math.max(0, Math.round(dueAmount - stillOwed));
    return { paidNow, stillOwed, cashUsed, reserveUsed, soldAssets, reserveAdded };
  }

  function checkLoans(app, opts) {
    if (!app || !app.state) return false;
    const state = app.state;
    ensureLoanState(state);
    if (state.loans.length === 0) {
      return releaseReserveIfDebtFree(state, opts) > 0;
    }

    const currentDay = getCurrentGameDay(state);
    let changed = false;
    let totalSold = 0;
    let totalReserveAdded = 0;
    let overdueWarn = false;
    const remaining = [];

    state.loans.forEach((loan) => {
      if (!isBankLoan(loan)) {
        if (currentDay >= (loan.dueDay || Infinity)) {
          changed = true;
          if (state.cash >= loan.totalDue) {
            state.cash = C.roundMoney(state.cash - loan.totalDue);
            S.addLedgerEntry(state, 'upgrade', 'Loan Auto-Repaid', `${loan.collateralName}`, -loan.totalDue, 'usd');
          } else {
            loan.garnishing = true;
            remaining.push(loan);
          }
        } else {
          remaining.push(loan);
        }
        return;
      }

      let safety = 0;
      while (currentDay >= loan.nextDueDay && loan.remainingBalance > 0 && safety < MAX_CATCHUP_MONTHS) {
        safety += 1;
        const termM = loan.termMonths || 36;
        const isLast = (loan.paidMonths + 1) >= termM;
        const dueAmount = isLast
          ? Math.round(loan.remainingBalance)
          : Math.min(Math.round(loan.monthlyEmi), Math.round(loan.remainingBalance));

        const res = payDueFromWaterfall(state, loan, dueAmount, currentDay);
        changed = true;
        totalSold += res.soldAssets.length;
        if (res.reserveAdded > 0) totalReserveAdded = C.roundMoney(totalReserveAdded + res.reserveAdded);

        if (res.paidNow > 0) {
          const prevPrin = getRemainingPrincipal(loan);
          const interestPart = Math.round(prevPrin * MONTHLY_RATE);
          const principalPart = Math.max(0, res.paidNow - interestPart);
          loan.remainingBalance = Math.max(0, Math.round(loan.remainingBalance - res.paidNow));
          loan.remainingPrincipal = (isLast && res.stillOwed === 0) || loan.remainingBalance === 0
            ? 0
            : Math.max(0, prevPrin - principalPart);
          const d = [];
          if (res.cashUsed > 0) d.push(`Cash ${U.formatSmartMoney(res.cashUsed)}`);
          if (res.reserveUsed > 0) d.push(`Locked ${U.formatSmartMoney(res.reserveUsed)}`);
          if (res.soldAssets.length > 0) d.push(`${res.soldAssets.length} sold`);
          if (res.reserveAdded > 0) d.push(`+${U.formatSmartMoney(res.reserveAdded)} locked`);
          S.addLedgerEntry(
            state,
            'upgrade',
            `EMI ${Math.min(loan.paidMonths + 1, termM)}/${termM}`,
            d.join(' · '),
            -res.paidNow,
            'usd'
          );
        }

        if (res.stillOwed === 0 || loan.remainingBalance === 0) {
          loan.paidMonths = Math.min(termM, (loan.paidMonths || 0) + 1);
          loan.nextDueDay += DAYS_PER_MONTH;
          loan.overdue = false;
        } else {
          loan.overdue = true;
          overdueWarn = true;
          break;
        }
      }

      if (loan.remainingBalance > 0) {
        remaining.push(loan);
      } else {
        changed = true;
        if ((!opts || !opts.silent) && U.showToast) {
          U.showToast('Loan Closed', isMachineLoan(loan) ? 'Machines unlocked' : 'Property loan paid', 'success');
        }
      }
    });

    state.loans = remaining;
    if (releaseReserveIfDebtFree(state, opts) > 0) changed = true;

    if (changed && (!opts || !opts.silent) && U.showToast) {
      if (totalSold > 0) {
        U.showToast(
          'Auto-Sold for EMI',
          `${totalSold} sold${totalReserveAdded > 0 ? ` · ${U.formatSmartMoney(totalReserveAdded)} locked` : ''}`,
          'warning'
        );
      } else if (overdueWarn) {
        U.showToast('EMI Overdue', 'Low Cash & collateral', 'error');
      }
    }

    return changed;
  }

  function repayLoanFull(app, loanId) {
    if (!app || !app.state) return false;
    const state = app.state;
    ensureLoanState(state);
    const loan = state.loans.find((l) => l.id === loanId);
    if (!loan) return false;

    if (!isBankLoan(loan)) {
      if (state.cash < loan.totalDue) return false;
      state.cash = C.roundMoney(state.cash - loan.totalDue);
      state.loans = state.loans.filter((l) => l.id !== loanId);
      S.addLedgerEntry(state, 'upgrade', 'Loan Repaid', `${loan.collateralName}`, -loan.totalDue, 'usd');
      U.playSound('success');
      app.onStateChanged();
      return true;
    }

    const due = Math.round(loan.remainingBalance || 0);
    if ((state.loanReserve + (Number(state.cash) || 0)) < due) return false;

    const reserveUsed = C.roundMoney(Math.min(state.loanReserve, due));
    const cashUsed = C.roundMoney(due - reserveUsed);
    state.loanReserve = C.roundMoney(state.loanReserve - reserveUsed);
    state.cash = C.roundMoney(state.cash - cashUsed);
    state.loans = state.loans.filter((l) => l.id !== loanId);

    S.addLedgerEntry(
      state,
      'upgrade',
      'Loan Paid Off',
      reserveUsed > 0 ? `Locked ${U.formatSmartMoney(reserveUsed)} + Cash ${U.formatSmartMoney(cashUsed)}` : 'Cash',
      -due,
      'usd'
    );
    const released = releaseReserveIfDebtFree(state, { silent: false });
    if (released === 0 && U.showToast) {
      U.showToast('Loan Closed', isMachineLoan(loan) ? 'Machines unlocked' : 'Paid off', 'success');
    }
    U.playSound('success');
    S.recordHistorySnapshot(state, true);
    app.onStateChanged();
    return true;
  }

  function showFinanceModal(app) {
    const root = document.getElementById('modal-root');
    if (!root || !app || !app.state) return;

    const state = app.state;
    ensureLoanState(state);
    let selectedMonths = DEFAULT_FINANCE_MONTHS;
    let selectedRate = LEND_ANNUAL_RATE;

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    root.innerHTML = '';
    root.appendChild(backdrop);

    const renderFinance = () => {
      const finSummary = getLendingSummary(state);
      const availCash = Math.max(0, Math.floor(Number(state.cash) || 0));
      const canLend = availCash >= LEND_MIN_AMOUNT;
      const defaultAmt = canLend ? availCash : 0;
      const secondsPerDay = (C.MS_PER_GAME_DAY || 600000) / 1000;
      const monthSec = DAYS_PER_MONTH * secondsPerDay;

      const notesHtml = state.lending.notes.length === 0
        ? `<div class="loan-empty">No active loans given yet. Lend cash to earn monthly EMI payments.</div>`
        : state.lending.notes.map((n) => {
            const termM = Math.max(1, Number(n.termMonths) || DEFAULT_FINANCE_MONTHS);
            const paidM = Math.min(termM, Number(n.paidMonths) || 0);
            const pct = Math.min(100, Math.round((paidM / termM) * 100));
            const nextDueSec = (paidM + 1) * monthSec;
            const daysLeft = Math.max(0, Math.ceil((nextDueSec - (Number(n.elapsedSec) || 0)) / secondsPerDay));
            const remP = Math.max(0, Math.round(n.remainingPrincipal != null ? n.remainingPrincipal : n.principal));
            const ratePct = Math.round((Number(n.annualRate) || LEND_ANNUAL_RATE) * 100);
            return `
              <div class="loan-active-card is-lending">
                <div class="loan-active-top">
                  <div class="loan-active-meta">
                    <strong>${U.escapeHtml(n.borrower)} · ${paidM}/${termM} EMI</strong>
                    <span class="text-muted tabular">EMI ${U.formatSmartMoney(n.monthlyEmi)} · ${ratePct}% · Next ${daysLeft}d · Left ${U.formatSmartMoney(remP)}</span>
                  </div>
                  <div class="loan-active-btns">
                    <button type="button" class="btn btn-sm btn-secondary" data-fin-close="${U.escapeHtml(n.id)}">
                      Close (${U.formatSmartMoney(remP)})
                    </button>
                  </div>
                </div>
                <div class="loan-progress is-lend"><span style="width:${pct}%"></span></div>
              </div>
            `;
          }).join('');

      backdrop.innerHTML = `
        <div class="modal-card loan-modal-card" role="dialog" aria-modal="true" aria-label="Finance">
          <div class="modal-header">
            <div class="loan-head-title">
              <h3>Finance</h3>
              <span class="loan-rate-tag">8% EMI Lending</span>
            </div>
            <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
          </div>
          <div class="modal-body stack-md">
            <div class="loan-kpi-3 tabular">
              <div class="loan-kpi">
                <span>Lent Out</span>
                <strong>${U.formatSmartMoney(finSummary.remainingPrincipal)}</strong>
              </div>
              <div class="loan-kpi">
                <span>EMI / mo</span>
                <strong class="text-green">+${U.formatSmartMoney(finSummary.monthlyEmiIncome)}</strong>
              </div>
              <div class="loan-kpi">
                <span>Profit</span>
                <strong class="text-green">+${U.formatSmartMoney(finSummary.totalInterestEarned)}</strong>
              </div>
            </div>

            <div class="stack-sm">
              <div class="loan-lbl">Active Given Loans (${finSummary.count})</div>
              ${notesHtml}
            </div>

            <div class="stack-sm">
              <div class="loan-lbl-row">
                <span class="loan-lbl">Lend Amount</span>
                <span class="text-muted tabular" style="font-size:11px;">Cash ${U.formatSmartMoney(availCash)}</span>
              </div>
              <input type="number" id="fin-amount-input" class="input tabular" min="${LEND_MIN_AMOUNT}" max="${availCash}" step="50" value="${defaultAmt}" ${canLend ? '' : 'disabled'} />
              <input type="range" id="fin-amount-range" class="loan-slider" min="${canLend ? LEND_MIN_AMOUNT : 0}" max="${availCash}" step="${Math.max(10, Math.floor((availCash - LEND_MIN_AMOUNT) / 100) || 1)}" value="${defaultAmt}" ${canLend ? '' : 'disabled'} />
              <div class="loan-quick-row">
                <button type="button" class="loan-chip" data-fin-pct="0.25" ${canLend ? '' : 'disabled'}>25%</button>
                <button type="button" class="loan-chip" data-fin-pct="0.5" ${canLend ? '' : 'disabled'}>50%</button>
                <button type="button" class="loan-chip" data-fin-pct="0.75" ${canLend ? '' : 'disabled'}>75%</button>
                <button type="button" class="loan-chip" data-fin-pct="1" ${canLend ? '' : 'disabled'}>Max</button>
              </div>

              <div class="loan-lbl-row">
                <span class="loan-lbl">Tenure</span>
                <span class="text-muted tabular" style="font-size:11px;">${selectedMonths} EMIs · 30d each</span>
              </div>
              <div class="loan-quick-row">
                ${FINANCE_TERM_MONTHS.map((m) => `<button type="button" class="loan-chip${selectedMonths === m ? ' active' : ''}" data-fin-months="${m}">${m} mo</button>`).join('')}
              </div>

              <div class="loan-summary-strip tabular">
                <div class="is-emi"><span>EMI / mo</span><strong class="text-green" id="fin-calc-emi">$0</strong></div>
                <div><span>Profit</span><strong class="text-amber" id="fin-calc-int">$0</strong></div>
                <div><span>Total Return</span><strong class="text-green" id="fin-calc-total">$0</strong></div>
              </div>

              <button type="button" class="btn btn-primary btn-lg btn-block" id="fin-submit-btn" ${canLend ? '' : 'disabled'}>
                ${canLend ? `Give Loan ${U.formatSmartMoney(defaultAmt)}` : `Need ${U.formatSmartMoney(LEND_MIN_AMOUNT)}+ Cash`}
              </button>
            </div>
          </div>
        </div>
      `;

      backdrop.querySelector('[data-close]').addEventListener('click', () => backdrop.remove());

      const amtInput = backdrop.querySelector('#fin-amount-input');
      const amtRange = backdrop.querySelector('#fin-amount-range');
      const submitBtn = backdrop.querySelector('#fin-submit-btn');

      const syncFin = (rawVal) => {
        const amt = canLend ? Math.max(0, Math.min(availCash, Math.round(Number(rawVal) || 0))) : 0;
        const calc = calcFinanceEmi(amt, selectedMonths, selectedRate);
        const eEl = backdrop.querySelector('#fin-calc-emi');
        const iEl = backdrop.querySelector('#fin-calc-int');
        const tEl = backdrop.querySelector('#fin-calc-total');
        if (eEl) eEl.textContent = `+${U.formatSmartMoney(calc.monthlyEmi)}`;
        if (iEl) iEl.textContent = `+${U.formatSmartMoney(calc.totalInterest)}`;
        if (tEl) tEl.textContent = U.formatSmartMoney(calc.totalReturn);
        const valid = amt >= LEND_MIN_AMOUNT && amt <= availCash;
        if (submitBtn) {
          submitBtn.disabled = !valid;
          submitBtn.textContent = valid ? `Give Loan ${U.formatSmartMoney(amt)}` : `Need ${U.formatSmartMoney(LEND_MIN_AMOUNT)}+ Cash`;
        }
      };

      if (amtInput && amtRange) {
        syncFin(amtInput.value);
        amtInput.addEventListener('input', () => {
          const v = Number(amtInput.value) || 0;
          if (canLend) amtRange.value = String(Math.max(LEND_MIN_AMOUNT, Math.min(availCash, v)));
          syncFin(v);
        });
        amtRange.addEventListener('input', () => {
          amtInput.value = amtRange.value;
          syncFin(amtRange.value);
        });
        backdrop.querySelectorAll('[data-fin-pct]').forEach((chip) => {
          chip.addEventListener('click', () => {
            if (!canLend) return;
            const v = Math.max(LEND_MIN_AMOUNT, Math.floor(availCash * (Number(chip.getAttribute('data-fin-pct')) || 0)));
            amtInput.value = String(v);
            amtRange.value = String(v);
            syncFin(v);
          });
        });
      }

      backdrop.querySelectorAll('[data-fin-months]').forEach((b) => {
        b.addEventListener('click', () => {
          selectedMonths = Number(b.getAttribute('data-fin-months')) || DEFAULT_FINANCE_MONTHS;
          backdrop.querySelectorAll('[data-fin-months]').forEach((x) => x.classList.toggle('active', Number(x.getAttribute('data-fin-months')) === selectedMonths));
          backdrop.querySelectorAll('.loan-lbl-row').forEach((row) => {
            const lbl = row.querySelector('.loan-lbl');
            const val = row.querySelector('span:last-child');
            if (lbl && val && lbl.textContent.includes('Tenure')) val.textContent = `${selectedMonths} EMIs · 30d each`;
          });
          syncFin(amtInput ? amtInput.value : 0);
        });
      });

      backdrop.querySelectorAll('[data-fin-close]').forEach((b) => {
        b.addEventListener('click', () => {
          const res = withdrawLendingNote(app, b.getAttribute('data-fin-close'));
          if (res.ok) renderFinance();
        });
      });

      if (submitBtn && amtInput) {
        submitBtn.addEventListener('click', () => {
          const res = lendCash(app, amtInput.value, selectedMonths, selectedRate);
          if (res.ok) renderFinance();
        });
      }
    };

    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    renderFinance();
  }

  function showLoanModal(app, initialTab) {
    const root = document.getElementById('modal-root');
    if (!root || !app || !app.state) return;

    if (initialTab === 'lend') {
      showFinanceModal(app);
      return;
    }

    const state = app.state;
    const summary = getLoanSummary(state);
    const currentDay = getCurrentGameDay(state);

    let activeTab = initialTab === 'machines' ? 'machines' : 'property';
    let selectedYears = DEFAULT_TERM_YEARS;
    let machineFilter = 'all';
    const selectedMachineKeys = new Set();
    let topUpLoanId = null;
    let topUpYears = DEFAULT_TERM_YEARS;

    const buildActiveHtml = () => {
      if (state.loans.length === 0) return '';
      const cards = state.loans.map((l) => {
        if (!isBankLoan(l)) {
          const due = Math.round(l.totalDue || 0);
          return `
            <div class="loan-row-card">
              <div>
                <strong>${U.escapeHtml(l.collateralName || 'Loan')}</strong>
                <span class="tabular text-muted">${U.formatSmartMoney(due)}</span>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" data-repay-loan="${U.escapeHtml(l.id)}" ${state.cash >= due ? '' : 'disabled'}>Pay</button>
            </div>
          `;
        }
        const isMach = isMachineLoan(l);
        const termM = l.termMonths || 36;
        const due = Math.round(l.remainingBalance || 0);
        const daysLeft = Math.max(0, l.nextDueDay - currentDay);
        const canPay = (state.loanReserve + (Number(state.cash) || 0)) >= due;
        const pct = Math.min(100, Math.round(((l.paidMonths || 0) / termM) * 100));
        const maxTopUp = getMaxTopUp(state, l);
        const minTopUp = isMach ? MIN_MACHINE_LOAN : MIN_PROPERTY_LOAN;
        const canTopUp = maxTopUp >= minTopUp;
        const isTopUpOpen = topUpLoanId === l.id && canTopUp;
        const defTopUp = canTopUp ? maxTopUp : 0;

        const topUpPanelHtml = isTopUpOpen ? `
          <div class="loan-topup-panel stack-sm">
            <div class="loan-lbl-row">
              <span class="loan-lbl">Top-Up Amount</span>
              <span class="text-muted tabular" style="font-size:11px;">Max ${U.formatSmartMoney(maxTopUp)}</span>
            </div>
            <input type="number" id="loan-topup-input" class="input tabular" min="${minTopUp}" max="${maxTopUp}" step="${isMach ? 50 : 100}" value="${defTopUp}" />
            <input type="range" id="loan-topup-range" class="loan-slider" min="${minTopUp}" max="${maxTopUp}" step="${Math.max(10, Math.floor((maxTopUp - minTopUp) / 100) || 1)}" value="${defTopUp}" />
            <div class="loan-quick-row">
              <button type="button" class="loan-chip" data-topup-pct="0.25">25%</button>
              <button type="button" class="loan-chip" data-topup-pct="0.5">50%</button>
              <button type="button" class="loan-chip" data-topup-pct="0.75">75%</button>
              <button type="button" class="loan-chip" data-topup-pct="1">Max</button>
            </div>
            <div class="loan-quick-row">
              ${TERM_OPTIONS.map((yr) => `<button type="button" class="loan-chip${topUpYears === yr ? ' active' : ''}" data-topup-yr="${yr}">${yr} yr${yr > 1 ? 's' : ''}</button>`).join('')}
            </div>
            <div class="loan-summary-strip tabular">
              <div><span>New Loan</span><strong id="tu-new-prin">$0</strong></div>
              <div><span>New Total</span><strong id="tu-new-total">$0</strong></div>
              <div class="is-emi"><span>New EMI</span><strong id="tu-new-emi">$0</strong></div>
            </div>
            <div class="loan-topup-actions">
              <button type="button" class="btn btn-sm btn-secondary" id="loan-topup-cancel">Cancel</button>
              <button type="button" class="btn btn-sm btn-primary" id="loan-topup-confirm">Add Top-Up</button>
            </div>
          </div>
        ` : '';

        return `
          <div class="loan-active-card${l.overdue ? ' is-overdue' : ''}">
            <div class="loan-active-top">
              <div class="loan-active-meta">
                <strong>${isMach ? `Machines (${(l.pledgedMachines || []).length})` : 'Property'} · ${l.paidMonths || 0}/${termM}m</strong>
                <span class="text-muted tabular">EMI ${U.formatSmartMoney(l.monthlyEmi)} · ${l.overdue ? 'Overdue' : `${daysLeft}d`}</span>
              </div>
              <div class="loan-active-btns">
                ${canTopUp ? `<button type="button" class="btn btn-sm btn-primary" data-open-topup="${U.escapeHtml(l.id)}">+ Top-Up</button>` : ''}
                <button type="button" class="btn btn-sm btn-secondary" data-repay-loan="${U.escapeHtml(l.id)}" ${canPay ? '' : 'disabled'}>
                  Pay ${U.formatSmartMoney(due)}
                </button>
              </div>
            </div>
            <div class="loan-progress"><span style="width:${pct}%"></span></div>
            ${topUpPanelHtml}
          </div>
        `;
      }).join('');
      return `<div class="stack-sm"><div class="loan-lbl">Active (${state.loans.length})</div>${cards}</div>`;
    };

    const buildDurationHtml = () => `
      <div class="loan-lbl-row">
        <span class="loan-lbl">Duration</span>
        <span class="text-muted tabular" style="font-size:11px;">${selectedYears * 12} mo</span>
      </div>
      <div class="loan-quick-row">
        ${TERM_OPTIONS.map((yr) => `<button type="button" class="loan-chip${selectedYears === yr ? ' active' : ''}" data-loan-yr="${yr}">${yr} yr${yr > 1 ? 's' : ''}</button>`).join('')}
      </div>
    `;

    const buildCalcAndDisclaimer = (isMach) => `
      <div class="loan-summary-strip tabular">
        <div><span>Interest (8%)</span><strong id="loan-calc-si">$0</strong></div>
        <div><span>Total</span><strong id="loan-calc-total">$0</strong></div>
        <div class="is-emi"><span>EMI / mo</span><strong id="loan-calc-emi">$0</strong></div>
      </div>

      <div class="loan-disclaimer-mini" role="note" aria-label="Disclaimer">
        <div class="loan-disclaimer-head">${U.icon('alert')} Disclaimer</div>
        <div class="loan-disclaimer-points">
          <span>• 8% bank EMI · Auto-pay every 30d</span>
          <span>• Order: Cash → Locked → Auto-sell ${isMach ? 'machine' : 'USD property'}</span>
          <span>• Leftover cash stays locked until repaid</span>
        </div>
        <label class="loan-accept-row" for="loan-accept-disclaimer">
          <input type="checkbox" id="loan-accept-disclaimer" />
          <span>I accept the <strong>Disclaimer</strong></span>
        </label>
      </div>
    `;

    const buildPropertyForm = () => {
      if (summary.loanableProps.length === 0 || summary.availableToBorrow < MIN_PROPERTY_LOAN) {
        return `<div class="loan-empty">${summary.loanableProps.length === 0 ? 'Buy a USD property first.' : `Limit reached (90% max: ${U.formatSmartMoney(summary.maxTotalLoan)}).`}</div>`;
      }
      const defAmt = summary.availableToBorrow;
      return `
        <div class="stack-sm">
          <div class="loan-lbl-row">
            <span class="loan-lbl">Amount</span>
            <span class="text-muted tabular" style="font-size:11.5px;">Max ${U.formatSmartMoney(summary.availableToBorrow)} (90%)</span>
          </div>
          <input type="number" id="loan-amount-input" class="input tabular" min="${MIN_PROPERTY_LOAN}" max="${summary.availableToBorrow}" step="100" value="${defAmt}" />
          <input type="range" id="loan-amount-range" class="loan-slider" min="${MIN_PROPERTY_LOAN}" max="${summary.availableToBorrow}" step="${Math.max(100, Math.floor((summary.availableToBorrow - MIN_PROPERTY_LOAN) / 100) || 1)}" value="${defAmt}" />
          <div class="loan-quick-row">
            <button type="button" class="loan-chip" data-loan-pct="0.25">25%</button>
            <button type="button" class="loan-chip" data-loan-pct="0.5">50%</button>
            <button type="button" class="loan-chip" data-loan-pct="0.75">75%</button>
            <button type="button" class="loan-chip" data-loan-pct="1">Max</button>
          </div>
          ${buildDurationHtml()}
          ${buildCalcAndDisclaimer(false)}
          <button type="button" class="btn btn-primary btn-lg btn-block" id="loan-submit-btn" disabled>Take Loan</button>
        </div>
      `;
    };

    const buildMachineForm = () => {
      const avail = summary.availableMachines;
      if (avail.length === 0) {
        return `<div class="loan-empty">${summary.pledgedMachineCount > 0 ? 'All machines are pledged.' : 'Buy factory machines first.'}</div>`;
      }
      const filtered = avail.filter((m) => machineFilter === 'all' || m.factoryType === machineFilter);
      const listHtml = filtered.length === 0
        ? `<div class="loan-empty">No machines here.</div>`
        : filtered.map((m) => {
            const on = selectedMachineKeys.has(m.key);
            return `
              <label class="loan-machine-item${on ? ' is-selected' : ''}">
                <input type="checkbox" data-pick-machine="${U.escapeHtml(m.key)}" ${on ? 'checked' : ''} />
                <div class="loan-machine-info">
                  <strong>${U.escapeHtml(m.name)}</strong>
                  <span class="loan-machine-sub">
                    <span class="loan-factory-tag ${m.factoryType === 'shoe' ? 'is-shoe' : 'is-cloth'}">${m.factoryType === 'shoe' ? 'Shoe' : 'Cloth'}</span>
                    ${m.workingDays}d
                  </span>
                </div>
                <strong class="loan-machine-val tabular">${U.formatSmartMoney(m.value)}</strong>
              </label>
            `;
          }).join('');

      return `
        <div class="stack-sm">
          <div class="loan-machine-toolbar">
            <div class="loan-filter-group">
              <button type="button" class="loan-filter-chip${machineFilter === 'all' ? ' active' : ''}" data-mach-filter="all">All</button>
              <button type="button" class="loan-filter-chip${machineFilter === 'cloth' ? ' active' : ''}" data-mach-filter="cloth">Cloth</button>
              <button type="button" class="loan-filter-chip${machineFilter === 'shoe' ? ' active' : ''}" data-mach-filter="shoe">Shoe</button>
            </div>
            <div class="loan-filter-group">
              <button type="button" class="loan-filter-chip" id="loan-mach-select-all">Select All</button>
              <button type="button" class="loan-filter-chip" id="loan-mach-clear">Clear</button>
            </div>
          </div>

          <div class="loan-machine-list">${listHtml}</div>

          <div class="loan-sel-bar tabular">
            <span>Picked: <strong id="loan-sel-count">0</strong></span>
            <span>Max (90%): <strong class="text-green" id="loan-sel-max">$0</strong></span>
          </div>

          <input type="number" id="loan-amount-input" class="input tabular" min="${MIN_MACHINE_LOAN}" max="0" step="50" value="0" disabled />
          <input type="range" id="loan-amount-range" class="loan-slider" min="0" max="0" step="50" value="0" disabled />
          <div class="loan-quick-row">
            <button type="button" class="loan-chip" data-loan-pct="0.25" disabled>25%</button>
            <button type="button" class="loan-chip" data-loan-pct="0.5" disabled>50%</button>
            <button type="button" class="loan-chip" data-loan-pct="0.75" disabled>75%</button>
            <button type="button" class="loan-chip" data-loan-pct="1" disabled>Max</button>
          </div>
          ${buildDurationHtml()}
          ${buildCalcAndDisclaimer(true)}
          <button type="button" class="btn btn-primary btn-lg btn-block" id="loan-submit-btn" disabled>Select Machines</button>
        </div>
      `;
    };


    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    root.innerHTML = '';
    root.appendChild(backdrop);

    const renderModal = () => {
      backdrop.innerHTML = `
        <div class="modal-card loan-modal-card" role="dialog" aria-modal="true" aria-label="Get Loan">
          <div class="modal-header">
            <div class="loan-head-title">
              <h3>Get Loan</h3>
              <span class="loan-rate-tag">8% Bank EMI</span>
            </div>
            <button type="button" class="icon-btn" data-close aria-label="Close">${U.icon('x')}</button>
          </div>
          <div class="modal-body stack-md">
            <div class="loan-kpi-3 tabular">
              <div class="loan-kpi">
                <span>Due</span>
                <strong class="${summary.totalOwed > 0 ? 'text-amber' : ''}">${U.formatSmartMoney(summary.totalOwed)}</strong>
              </div>
              <div class="loan-kpi">
                <span>EMI / mo</span>
                <strong>${U.formatSmartMoney(summary.monthlyEmiTotal)}</strong>
              </div>
              <div class="loan-kpi is-locked">
                <span>${U.icon('lock')} Locked</span>
                <strong>${U.formatSmartMoney(summary.loanReserve)}</strong>
              </div>
            </div>

            ${buildActiveHtml()}

            <div class="stack-sm">
              <div class="loan-tab-switch" role="tablist">
                <button type="button" class="loan-tab-btn${activeTab === 'property' ? ' active' : ''}" data-loan-tab="property">
                  ${U.icon('home')} Property
                </button>
                <button type="button" class="loan-tab-btn${activeTab === 'machines' ? ' active' : ''}" data-loan-tab="machines">
                  ${U.icon('lock')} Machines
                </button>
              </div>
              ${activeTab === 'property' ? buildPropertyForm() : buildMachineForm()}
            </div>
          </div>
        </div>
      `;

      backdrop.querySelector('[data-close]').addEventListener('click', () => backdrop.remove());

      backdrop.querySelectorAll('[data-loan-tab]').forEach((b) => {
        b.addEventListener('click', () => {
          const next = b.getAttribute('data-loan-tab');
          if (next && next !== activeTab) {
            activeTab = next;
            renderModal();
          }
        });
      });

      backdrop.querySelectorAll('[data-repay-loan]').forEach((b) => {
        b.addEventListener('click', () => {
          if (repayLoanFull(app, b.getAttribute('data-repay-loan'))) showLoanModal(app, activeTab);
        });
      });

      backdrop.querySelectorAll('[data-open-topup]').forEach((b) => {
        b.addEventListener('click', () => {
          const lid = b.getAttribute('data-open-topup');
          topUpLoanId = topUpLoanId === lid ? null : lid;
          const targetLoan = state.loans.find((x) => x.id === lid);
          if (targetLoan && targetLoan.termYears) {
            topUpYears = TERM_OPTIONS.includes(targetLoan.termYears) ? targetLoan.termYears : DEFAULT_TERM_YEARS;
          }
          renderModal();
        });
      });

      if (topUpLoanId) {
        const tuLoan = state.loans.find((x) => x.id === topUpLoanId);
        const tuInput = backdrop.querySelector('#loan-topup-input');
        const tuRange = backdrop.querySelector('#loan-topup-range');
        const tuCancel = backdrop.querySelector('#loan-topup-cancel');
        const tuConfirm = backdrop.querySelector('#loan-topup-confirm');
        if (tuLoan && tuInput && tuRange && tuConfirm) {
          const maxTU = getMaxTopUp(state, tuLoan);
          const minTU = isMachineLoan(tuLoan) ? MIN_MACHINE_LOAN : MIN_PROPERTY_LOAN;
          const basePrin = getRemainingPrincipal(tuLoan);

          const syncTU = (rawVal) => {
            const addAmt = Math.max(0, Math.min(maxTU, Math.round(Number(rawVal) || 0)));
            const calc = calculateLoan(basePrin + addAmt, topUpYears);
            const pEl = backdrop.querySelector('#tu-new-prin');
            const tEl = backdrop.querySelector('#tu-new-total');
            const eEl = backdrop.querySelector('#tu-new-emi');
            if (pEl) pEl.textContent = U.formatSmartMoney(calc.principal);
            if (tEl) tEl.textContent = U.formatSmartMoney(calc.totalPayable);
            if (eEl) eEl.textContent = U.formatSmartMoney(calc.monthlyEmi);
            const valid = addAmt >= minTU && addAmt <= maxTU;
            tuConfirm.disabled = !valid;
            tuConfirm.textContent = valid ? `Add +${U.formatSmartMoney(addAmt)}` : 'Add Top-Up';
          };

          syncTU(tuInput.value);
          tuInput.addEventListener('input', () => {
            const v = Number(tuInput.value) || 0;
            tuRange.value = String(Math.max(minTU, Math.min(maxTU, v)));
            syncTU(v);
          });
          tuRange.addEventListener('input', () => {
            tuInput.value = tuRange.value;
            syncTU(tuRange.value);
          });
          backdrop.querySelectorAll('[data-topup-pct]').forEach((chip) => {
            chip.addEventListener('click', () => {
              const v = Math.max(minTU, Math.floor(maxTU * (Number(chip.getAttribute('data-topup-pct')) || 0)));
              tuInput.value = String(v);
              tuRange.value = String(v);
              syncTU(v);
            });
          });
          backdrop.querySelectorAll('[data-topup-yr]').forEach((chip) => {
            chip.addEventListener('click', () => {
              topUpYears = Number(chip.getAttribute('data-topup-yr')) || DEFAULT_TERM_YEARS;
              backdrop.querySelectorAll('[data-topup-yr]').forEach((x) => x.classList.toggle('active', Number(x.getAttribute('data-topup-yr')) === topUpYears));
              syncTU(tuInput.value);
            });
          });
          if (tuCancel) {
            tuCancel.addEventListener('click', () => {
              topUpLoanId = null;
              renderModal();
            });
          }
          tuConfirm.addEventListener('click', () => {
            const res = topUpLoan(app, topUpLoanId, tuInput.value, topUpYears);
            if (res.ok) showLoanModal(app, activeTab);
          });
        }
      }

      const amountInput = backdrop.querySelector('#loan-amount-input');
      const amountRange = backdrop.querySelector('#loan-amount-range');
      const acceptChk = backdrop.querySelector('#loan-accept-disclaimer');
      const submitBtn = backdrop.querySelector('#loan-submit-btn');

      let currentMaxLoan = activeTab === 'property' ? summary.availableToBorrow : 0;
      const minLoan = activeTab === 'property' ? MIN_PROPERTY_LOAN : MIN_MACHINE_LOAN;

      const syncCalc = (rawVal) => {
        const clamped = currentMaxLoan > 0
          ? Math.max(0, Math.min(currentMaxLoan, Math.round(Number(rawVal) || 0)))
          : 0;
        const calc = calculateLoan(clamped, selectedYears);
        const siEl = backdrop.querySelector('#loan-calc-si');
        const tEl = backdrop.querySelector('#loan-calc-total');
        const eEl = backdrop.querySelector('#loan-calc-emi');
        if (siEl) siEl.textContent = U.formatSmartMoney(calc.totalInterest);
        if (tEl) tEl.textContent = U.formatSmartMoney(calc.totalPayable);
        if (eEl) eEl.textContent = U.formatSmartMoney(calc.monthlyEmi);

        const valid = clamped >= minLoan && clamped <= currentMaxLoan;
        if (submitBtn) {
          submitBtn.disabled = !(valid && acceptChk && acceptChk.checked);
          submitBtn.textContent = activeTab === 'machines' && selectedMachineKeys.size === 0
            ? 'Select Machines'
            : (valid ? `Take Loan ${U.formatSmartMoney(clamped)}` : 'Take Loan');
        }
      };

      const syncMachines = (autoFill) => {
        if (activeTab !== 'machines') return;
        const map = new Map();
        summary.availableMachines.forEach((m) => map.set(m.key, m));
        let selVal = 0;
        let selCount = 0;
        selectedMachineKeys.forEach((k) => {
          const m = map.get(k);
          if (m) {
            selVal += m.value;
            selCount += 1;
          }
        });
        currentMaxLoan = Math.floor(selVal * MAX_LTV);
        const cEl = backdrop.querySelector('#loan-sel-count');
        const mEl = backdrop.querySelector('#loan-sel-max');
        if (cEl) cEl.textContent = String(selCount);
        if (mEl) mEl.textContent = U.formatSmartMoney(currentMaxLoan);

        const ok = currentMaxLoan >= MIN_MACHINE_LOAN;
        if (amountInput && amountRange) {
          amountInput.disabled = !ok;
          amountRange.disabled = !ok;
          amountInput.max = String(currentMaxLoan);
          amountRange.min = ok ? String(MIN_MACHINE_LOAN) : '0';
          amountRange.max = String(currentMaxLoan);
          amountRange.step = String(Math.max(10, Math.floor((currentMaxLoan - MIN_MACHINE_LOAN) / 100) || 1));
          const cur = Number(amountInput.value) || 0;
          const next = !ok ? 0 : (autoFill || cur < MIN_MACHINE_LOAN || cur > currentMaxLoan ? currentMaxLoan : cur);
          amountInput.value = String(next);
          amountRange.value = String(next);
          syncCalc(next);
        }
        backdrop.querySelectorAll('[data-loan-pct]').forEach((c) => { c.disabled = !ok; });
      };

      backdrop.querySelectorAll('[data-loan-yr]').forEach((b) => {
        b.addEventListener('click', () => {
          selectedYears = Number(b.getAttribute('data-loan-yr')) || DEFAULT_TERM_YEARS;
          backdrop.querySelectorAll('[data-loan-yr]').forEach((x) => x.classList.toggle('active', Number(x.getAttribute('data-loan-yr')) === selectedYears));
          const lbl = backdrop.querySelector('.loan-lbl-row .text-muted');
          if (lbl && lbl.textContent.endsWith('mo')) lbl.textContent = `${selectedYears * 12} mo`;
          // Update exact mo label
          backdrop.querySelectorAll('.loan-lbl-row').forEach((row) => {
            const s = row.querySelector('span:last-child');
            if (s && s.textContent.endsWith('mo')) s.textContent = `${selectedYears * 12} mo`;
          });
          syncCalc(amountInput ? amountInput.value : 0);
        });
      });

      if (activeTab === 'property' && amountInput && amountRange) syncCalc(amountInput.value);

      if (activeTab === 'machines') {
        syncMachines(false);
        backdrop.querySelectorAll('[data-mach-filter]').forEach((b) => {
          b.addEventListener('click', () => {
            machineFilter = b.getAttribute('data-mach-filter') || 'all';
            renderModal();
          });
        });
        backdrop.querySelectorAll('[data-pick-machine]').forEach((chk) => {
          chk.addEventListener('change', () => {
            const k = chk.getAttribute('data-pick-machine');
            if (chk.checked) selectedMachineKeys.add(k);
            else selectedMachineKeys.delete(k);
            const row = chk.closest('.loan-machine-item');
            if (row) row.classList.toggle('is-selected', chk.checked);
            syncMachines(selectedMachineKeys.size === 1 && chk.checked);
          });
        });
        const selAll = backdrop.querySelector('#loan-mach-select-all');
        if (selAll) {
          selAll.addEventListener('click', () => {
            summary.availableMachines.forEach((m) => {
              if (machineFilter === 'all' || m.factoryType === machineFilter) selectedMachineKeys.add(m.key);
            });
            backdrop.querySelectorAll('[data-pick-machine]').forEach((chk) => {
              const on = selectedMachineKeys.has(chk.getAttribute('data-pick-machine'));
              chk.checked = on;
              const row = chk.closest('.loan-machine-item');
              if (row) row.classList.toggle('is-selected', on);
            });
            syncMachines(true);
          });
        }
        const clr = backdrop.querySelector('#loan-mach-clear');
        if (clr) {
          clr.addEventListener('click', () => {
            selectedMachineKeys.clear();
            backdrop.querySelectorAll('[data-pick-machine]').forEach((chk) => {
              chk.checked = false;
              const row = chk.closest('.loan-machine-item');
              if (row) row.classList.remove('is-selected');
            });
            syncMachines(false);
          });
        }
      }

      if (amountInput && amountRange) {
        amountInput.addEventListener('input', () => {
          const val = Number(amountInput.value) || 0;
          if (currentMaxLoan >= minLoan) amountRange.value = String(Math.max(minLoan, Math.min(currentMaxLoan, val)));
          syncCalc(val);
        });
        amountRange.addEventListener('input', () => {
          amountInput.value = amountRange.value;
          syncCalc(amountRange.value);
        });
        backdrop.querySelectorAll('[data-loan-pct]').forEach((chip) => {
          chip.addEventListener('click', () => {
            if (currentMaxLoan < minLoan) return;
            const val = Math.max(minLoan, Math.floor(currentMaxLoan * (Number(chip.getAttribute('data-loan-pct')) || 0)));
            amountInput.value = String(val);
            amountRange.value = String(val);
            syncCalc(val);
          });
        });
      }

      if (acceptChk) {
        acceptChk.addEventListener('change', () => syncCalc(amountInput ? amountInput.value : 0));
      }


      if (submitBtn && amountInput) {
        submitBtn.addEventListener('click', () => {
          if (!acceptChk || !acceptChk.checked) return;
          const res = activeTab === 'machines'
            ? takeMachineLoan(app, Array.from(selectedMachineKeys), amountInput.value, selectedYears)
            : takePropertyLoan(app, amountInput.value, selectedYears);
          if (res.ok) showLoanModal(app, activeTab);
        });
      }
    };

    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    renderModal();
  }

  global.DTLoans = {
    ANNUAL_RATE,
    MONTHLY_RATE,
    TERM_OPTIONS,
    DEFAULT_TERM_YEARS,
    DAYS_PER_MONTH,
    MAX_LTV,
    MIN_PROPERTY_LOAN,
    MIN_MACHINE_LOAN,
    calculateLoan,
    getLoanSummary,
    getAvailableMachines,
    isMachinePledged,
    takePropertyLoan,
    takeMachineLoan,
    getRemainingPrincipal,
    getMaxTopUp,
    topUpLoan,
    checkLoans,
    repayLoanFull,
    showLoanModal,
    showFinanceModal,
    // Finance (EMI Lending) exports
    LEND_ANNUAL_RATE,
    FINANCE_RATE_OPTIONS,
    FINANCE_TERM_MONTHS,
    LEND_MIN_AMOUNT,
    LEND_TERMS_DAYS,
    calcFinanceEmi,
    calcLendingPreview,
    getLendingSummary,
    lendCash,
    collectLendingInterest,
    withdrawLendingNote,
    tickLending
  };
})(window);

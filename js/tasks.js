/* ==========================================================================
   DASATREND — Task Center (4 Fully Playable Mini-Games)
   Anti-abuse: every round uses a single-use token (solved = true locks payout).
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  const CAPTCHA_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const TYPING_PARAGRAPHS = [
    'Every great digital business begins with one small step and steady daily effort. Start with simple tasks, save your earnings wisely, and invest in better tools to grow faster.',
    'Smart founders track revenue, control expenses, and focus on real customer value. When your shop stays stocked with fairly priced goods, steady orders will flow in every minute.',
    'Online commerce rewards consistency and clear planning. Test different selling prices, study product demand closely, and upgrade your growth marketing to turn a tiny store into a thriving brand.',
    'Building wealth takes patience, focus, and smart reinvestment. Complete tasks accurately, unlock new departments early, and reinvest profits into higher margin products.',
    'A strong store runs smoothly even while you focus on strategy. Optimize your checkout flow, negotiate better supplier costs, and expand inventory so every customer finds something worth buying.',
    'Great products solve everyday problems quickly and reliably. Listen to what sells fastest, keep popular items well stocked, and never price above the value your customers actually receive.',
    'Success rarely happens overnight, yet small gains compound rapidly over time. Each task you finish adds capital, every upgrade boosts your speed, and every profitable sale moves you forward.',
    'Modern digital teams move fast, measure results honestly, and improve every week. Keep your cash balance healthy, avoid unnecessary spending, and celebrate every milestone on your journey to mastery.'
  ];
  let lastParagraphIdx = -1;
  let sessionParagraphs = 0;
  let sessionWords = 0;
  let sessionTypingStartedAt = 0;

  let activeTask = 'puzzle';
  let mobileTaskOpen = false;
  let feedback = null; // { type: 'success'|'error'|'info', text: string }
  let cooldownTimer = null;
  let memoryTimer = null;

  // Per-game runtime rounds (ephemeral, never grant rewards twice)
  const rounds = {
    captcha: null,
    math: null,
    memory: null,
    puzzle: null
  };
  // Background pre-generated next rounds for instant 0ms transitions (no UI change)
  const nextRounds = {
    captcha: null,
    math: null,
    memory: null,
    puzzle: null
  };

  function makeNextCaptchaObj(state) {
    const lv = (state.taskUpgrades.captcha) || 0;
    const length = lv >= 5 ? 6 : 5;
    let code = '';
    for (let i = 0; i < length; i++) {
      code += CAPTCHA_CHARS[Math.floor(Math.random() * CAPTCHA_CHARS.length)];
    }
    return { token: makeToken(), code, startedAt: Date.now(), solved: false, locked: false };
  }

  function promoteNextRound(state, taskId) {
    if (taskId === 'captcha') {
      rounds.captcha = nextRounds.captcha || makeNextCaptchaObj(state);
      nextRounds.captcha = makeNextCaptchaObj(state);
    } else if (taskId === 'math') {
      if (nextRounds.math) {
        rounds.math = nextRounds.math;
        generateMathRound(state, true); // refill nextRounds.math
      } else {
        generateMathRound(state);
        generateMathRound(state, true);
      }
    } else if (taskId === 'memory') {
      if (nextRounds.memory) {
        rounds.memory = nextRounds.memory;
        generateMemoryIdle(state, true);
      } else {
        generateMemoryIdle(state);
        generateMemoryIdle(state, true);
      }
    } else if (taskId === 'puzzle') {
      if (nextRounds.puzzle) {
        rounds.puzzle = nextRounds.puzzle;
        generatePuzzleRound(state, true);
      } else {
        generatePuzzleRound(state);
        generatePuzzleRound(state, true);
      }
    }
  }

  function makeToken() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function calculatePayout(state, taskId) {
    return C.getTaskReward(taskId, state.taskUpgrades[taskId] || 0);
  }

  function clearTimers() {
    if (cooldownTimer) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
    if (memoryTimer) {
      clearTimeout(memoryTimer);
      memoryTimer = null;
    }
  }

  // ---- CAPTCHA Generator ----
  function generateCaptchaRound(state) {
    const lv = (state.taskUpgrades.captcha) || 0;
    const length = lv >= 5 ? 6 : 5;
    let code = '';
    for (let i = 0; i < length; i++) {
      code += CAPTCHA_CHARS[Math.floor(Math.random() * CAPTCHA_CHARS.length)];
    }
    rounds.captcha = {
      token: makeToken(),
      code,
      startedAt: Date.now(),
      solved: false,
      locked: false
    };
  }

  function drawCaptchaCanvas(code) {
    const canvas = document.getElementById('captcha-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#09111f');
    bg.addColorStop(1, '#122038');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Interference curves
    const lineColors = ['rgba(56,189,248,0.28)', 'rgba(16,185,129,0.25)', 'rgba(167,139,250,0.22)'];
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = lineColors[i % lineColors.length];
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, Math.random() * h);
      ctx.bezierCurveTo(
        w * 0.3, Math.random() * h,
        w * 0.7, Math.random() * h,
        w, Math.random() * h
      );
      ctx.stroke();
    }

    // Noise dots
    for (let i = 0; i < 55; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(148,163,184,0.25)' : 'rgba(52,211,153,0.22)';
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Characters with slight rotation and vertical offset
    const spacing = w / (code.length + 1);
    const charPalette = ['#e2e8f0', '#7dd3fc', '#6ee7b7', '#c4b5fd', '#fde68a'];
    for (let i = 0; i < code.length; i++) {
      const ch = code[i];
      const x = spacing * (i + 1) + (Math.random() - 0.5) * 8;
      const y = h / 2 + (Math.random() - 0.5) * 14;
      const angle = (Math.random() - 0.5) * 0.42;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.font = `800 ${28 + Math.floor(Math.random() * 5)}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = charPalette[i % charPalette.length];
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    }
  }

  // ---- Quick Math Generator ----
  function generateMathRound(state, intoNext) {
    const lv = (state.taskUpgrades.math) || 0;
    const ops = ['+', '-', '×'];
    const op = ops[Math.floor(Math.random() * ops.length)];
    let a, b, answer;

    if (op === '+') {
      const max = 25 + lv * 10;
      a = 6 + Math.floor(Math.random() * max);
      b = 5 + Math.floor(Math.random() * max);
      answer = a + b;
    } else if (op === '-') {
      const max = 30 + lv * 10;
      a = 15 + Math.floor(Math.random() * max);
      b = 4 + Math.floor(Math.random() * Math.max(5, a - 4));
      answer = a - b;
    } else {
      const maxA = 6 + Math.min(8, Math.floor(lv / 1.5));
      const maxB = 6 + Math.min(7, Math.floor(lv / 2));
      a = 3 + Math.floor(Math.random() * maxA);
      b = 3 + Math.floor(Math.random() * maxB);
      answer = a * b;
    }

    const roundObj = {
      token: makeToken(),
      question: `${a} ${op} ${b}`,
      answer,
      startedAt: Date.now(),
      solved: false,
      locked: false
    };
    if (intoNext) nextRounds.math = roundObj;
    else rounds.math = roundObj;
  }

  // ---- Memory Test Generator ----
  function generateMemoryIdle(state, intoNext) {
    if (!intoNext && memoryTimer) {
      clearTimeout(memoryTimer);
      memoryTimer = null;
    }
    const lv = (state.taskUpgrades.memory) || 0;
    const len = lv >= 6 ? 6 : lv >= 3 ? 5 : 4;
    const roundObj = {
      token: makeToken(),
      phase: 'idle', // 'idle' | 'showing' | 'input' | 'done'
      sequence: '',
      length: len,
      input: '',
      showMs: 2400 + len * 260,
      solved: false,
      locked: false
    };
    if (intoNext) nextRounds.memory = roundObj;
    else rounds.memory = roundObj;
  }

  function startMemoryRound(app) {
    const round = rounds.memory;
    if (!round || round.phase === 'showing' || round.locked) return;
    let seq = '';
    for (let i = 0; i < round.length; i++) {
      seq += Math.floor(Math.random() * 10);
    }
    round.token = makeToken();
    round.sequence = seq;
    round.input = '';
    round.phase = 'showing';
    round.solved = false;
    feedback = { type: 'info', text: 'Memorize the digits before the timer ends!' };
    U.playSound('click');
    render(app);

    // Kick off countdown bar animation (double rAF guarantees paint before transition)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const bar = document.getElementById('memory-countdown-fill');
        if (bar) {
          bar.style.transitionDuration = `${round.showMs}ms`;
          bar.style.width = '0%';
        }
      });
    });

    if (memoryTimer) clearTimeout(memoryTimer);
    memoryTimer = setTimeout(() => {
      memoryTimer = null;
      if (rounds.memory && rounds.memory.token === round.token && round.phase === 'showing') {
        round.phase = 'input';
        feedback = { type: 'info', text: `Enter the ${round.length}-digit sequence you just saw.` };
        render(app);
        const inp = document.getElementById('memory-input');
        if (inp) inp.focus();
      }
    }, round.showMs);
  }

  // ---- Paragraph Typing Mini-Game Generator ----
  function pickParagraphWords() {
    let idx = Math.floor(Math.random() * TYPING_PARAGRAPHS.length);
    if (TYPING_PARAGRAPHS.length > 1 && idx === lastParagraphIdx) {
      idx = (idx + 1) % TYPING_PARAGRAPHS.length;
    }
    lastParagraphIdx = idx;
    const rawText = TYPING_PARAGRAPHS[idx];
    // Strip punctuation so typing feels effortless and fast
    return rawText
      .replace(/[.,!?;:"'()]/g, '')
      .split(/\s+/)
      .filter(Boolean);
  }

  function generatePuzzleRound(_state, intoNext) {
    const words = pickParagraphWords();
    const roundObj = {
      token: makeToken(),
      words,
      statuses: Array(words.length).fill('pending'), // 'pending' | 'correct' | 'wrong'
      wordIndex: 0,
      committedText: '', // locked prefix of already-scored words including trailing spaces
      currentTyped: '',  // active word currently being typed
      startedAt: Date.now(),
      solved: false,
      locked: false
    };
    if (intoNext) nextRounds.puzzle = roundObj;
    else rounds.puzzle = roundObj;
  }

  // Record a skipped/incorrect word with $0 payout and move on to the next word
  function recordWrongTypedWord(app, targetWord, typedWord) {
    const state = app.state;
    const stat = state.taskStats.puzzle;
    stat.attempts += 1;
    stat.failed += 1;
    stat.streak = 0;

    S.addLedgerEntry(
      state,
      'task',
      'Word Typing (Missed)',
      `Expected "${targetWord}", typed "${typedWord || '—'}" ($0)`,
      0
    );
    U.playSound('error');
    app.onStateChanged({ skipViewRender: true });
  }

  // Instant single-word payout without resetting or blocking typing focus
  function awardTypedWord(app, completedWord) {
    const state = app.state;
    const stat = state.taskStats.puzzle;
    const payout = calculatePayout(state, 'puzzle');

    stat.attempts += 1;
    stat.completed += 1;
    stat.streak += 1;
    if (stat.streak > stat.bestStreak) stat.bestStreak = stat.streak;
    stat.earned = C.roundMoney(stat.earned + payout);

    state.cash = C.roundMoney(state.cash + payout);
    state.taskIncome = C.roundMoney(state.taskIncome + payout);
    state.lifetimeEarnings = C.roundMoney(state.lifetimeEarnings + payout);

    // Lock upgrade permanently once you earn money using that upgraded task
    if (state.lastUndo && state.lastUndo.kind === 'upgrade' && state.lastUndo.taskId === 'puzzle') {
      state.lastUndo = null;
    }

    sessionWords += 1;
    if (!sessionTypingStartedAt) sessionTypingStartedAt = Date.now();

    S.addLedgerEntry(
      state,
      'task',
      'Word Typing',
      `Typed "${completedWord}"`,
      payout
    );
    S.recordHistorySnapshot(state, false);

    U.playSound('click');
    U.showCashFloat(payout);

    app.onStateChanged({ skipViewRender: true });
    return { payout };
  }

  // ---- Shared Reward & Failure Recording ----
  function completeTask(app, taskId, detail) {
    const state = app.state;
    const round = rounds[taskId];
    if (!round || round.solved) return; // Hard guard against duplicate reward
    round.solved = true;
    round.locked = true;

    const stat = state.taskStats[taskId];
    const payout = calculatePayout(state, taskId);

    stat.attempts += 1;
    stat.completed += 1;
    stat.streak += 1;
    if (stat.streak > stat.bestStreak) stat.bestStreak = stat.streak;
    stat.earned = C.roundMoney(stat.earned + payout);

    state.cash = C.roundMoney(state.cash + payout);
    state.taskIncome = C.roundMoney(state.taskIncome + payout);
    state.lifetimeEarnings = C.roundMoney(state.lifetimeEarnings + payout);

    // Lock upgrade permanently once you earn money using that upgraded task
    if (state.lastUndo && state.lastUndo.kind === 'upgrade' && state.lastUndo.taskId === taskId) {
      state.lastUndo = null;
    }

    const def = C.TASK_DEPARTMENTS[taskId];
    S.addLedgerEntry(state, 'task', def.name, detail || 'Task completed', payout);
    S.recordHistorySnapshot(state, false);

    U.playSound('success');
    U.showCashFloat(payout);
    U.showToast(
      `+${U.formatMoney(payout)} Earned!`,
      `${def.name} completed`,
      'success'
    );

    feedback = {
      type: 'success',
      text: `Correct! Earned ${U.formatMoney(payout)}`
    };

    // Instant 0ms swap to pre-generated background round (no 950ms delay)
    if (cooldownTimer) { clearTimeout(cooldownTimer); cooldownTimer = null; }
    promoteNextRound(state, taskId);
    app.onStateChanged({ skipViewRender: true });
    render(app);
  }

  function failTask(app, taskId, msg, regen) {
    const state = app.state;
    const stat = state.taskStats[taskId];
    stat.attempts += 1;
    stat.failed += 1;
    stat.streak = 0;

    U.playSound('error');
    feedback = { type: 'error', text: msg };
    app.onStateChanged({ skipViewRender: true });

    if (regen) {
      if (taskId === 'captcha') generateCaptchaRound(state);
      else if (taskId === 'math') generateMathRound(state);
      else if (taskId === 'memory') generateMemoryIdle(state);
    }
    render(app);

    const arena = document.querySelector('.task-arena');
    if (arena && state.settings.animationsEnabled) {
      arena.classList.remove('shake');
      void arena.offsetWidth;
      arena.classList.add('shake');
    }
  }

  function ensureRounds(state) {
    if (!rounds.captcha) generateCaptchaRound(state);
    if (!nextRounds.captcha) nextRounds.captcha = makeNextCaptchaObj(state);
    if (!rounds.math) generateMathRound(state);
    if (!nextRounds.math) generateMathRound(state, true);
    if (!rounds.memory) generateMemoryIdle(state);
    if (!nextRounds.memory) generateMemoryIdle(state, true);
    if (!rounds.puzzle) generatePuzzleRound(state);
    if (!nextRounds.puzzle) generatePuzzleRound(state, true);
  }

  // ---- View Rendering ----
  function render(app) {
    const container = document.getElementById('view-tasks');
    if (!container) return;
    const state = app.state;
    ensureRounds(state);

    const selectorHtml = C.TASK_ORDER.map((id) => {
      const def = C.TASK_DEPARTMENTS[id];
      const lv = state.taskUpgrades[id] || 0;
      const reward = C.getTaskReward(id, lv);
      const stat = state.taskStats[id];
      const isActive = activeTask === id;
      return `
        <button type="button" class="task-selector-card ${isActive ? 'active' : ''}" data-select-task="${id}" style="--task-accent: ${def.accent}">
          <div class="task-sel-top">
            <div class="task-sel-icon">${U.icon(def.icon)}</div>
            <span class="tag ${lv > 0 ? 'tag-green' : 'tag-muted'}">Lv ${lv}</span>
          </div>
          <div>
            <div class="task-sel-title">${U.escapeHtml(def.name)}</div>
            <div class="task-sel-desc">${U.escapeHtml(def.shortDesc)}</div>
          </div>
          <div class="task-sel-footer">
            <span class="text-green tabular" style="font-weight:700">${U.formatMoney(reward)} / task</span>
            <span class="text-muted tabular">${stat.completed} done</span>
          </div>
        </button>
      `;
    }).join('');

    const def = C.TASK_DEPARTMENTS[activeTask];
    const lv = state.taskUpgrades[activeTask] || 0;
    const stat = state.taskStats[activeTask];
    const baseReward = C.getTaskReward(activeTask, lv);
    const nextPayout = calculatePayout(state, activeTask);

    let bodyHtml = '';
    if (activeTask === 'captcha') bodyHtml = renderCaptchaBody(rounds.captcha);
    else if (activeTask === 'math') bodyHtml = renderMathBody(rounds.math);
    else if (activeTask === 'memory') bodyHtml = renderMemoryBody(rounds.memory);
    else if (activeTask === 'puzzle') bodyHtml = renderPuzzleBody(rounds.puzzle);

    const feedbackHtml = feedback
      ? `<div class="task-feedback ${feedback.type}">${U.icon(feedback.type === 'success' ? 'check' : feedback.type === 'error' ? 'alert' : 'info')}<span>${U.escapeHtml(feedback.text)}</span></div>`
      : '';

    const isMobile = window.matchMedia && window.matchMedia('(max-width: 920px)').matches;
    const showListOnly = isMobile && !mobileTaskOpen;
    const showArenaOnly = isMobile && mobileTaskOpen;

    container.innerHTML = `
      <div class="stack-lg">
        ${!showArenaOnly ? `
          <div class="task-selector-grid">
            ${selectorHtml}
          </div>
        ` : ''}

        ${!showListOnly ? `
        <div class="card task-arena">
          ${showArenaOnly ? `
            <button type="button" class="btn btn-sm btn-secondary" id="task-back-btn" style="margin-bottom:14px;">
              ← Back to Tasks
            </button>
          ` : ''}
          <div class="card-header">
            <div>
              <h2 class="card-title" style="font-size:18px;">
                <span style="color:${def.accent};display:inline-flex;">${U.icon(def.icon)}</span>
                ${U.escapeHtml(def.name)}
              </h2>
              <p class="card-subtitle">${U.escapeHtml(def.deptName)} · ${U.escapeHtml(def.estTime)} est. · Lv ${lv}/${def.maxLevel}</p>
            </div>
            ${(() => {
              const upgCost = C.getTaskUpgradeCost(activeTask, lv);
              if (upgCost === null) return `<span class="tag tag-green">MAX Lv ${def.maxLevel}</span>`;
              const nextRw = C.getTaskReward(activeTask, lv + 1);
              return `<button type="button" class="btn btn-sm ${state.cash >= upgCost ? 'btn-primary' : 'btn-secondary'}" id="task-inline-upgrade-btn" data-upgrade-task="${activeTask}" ${state.cash >= upgCost ? '' : 'disabled'}>
                ${U.icon('upgrades')} Upgrade ${U.formatMoney(upgCost)} → ${U.formatMoney(nextRw)}
              </button>`;
            })()}
          </div>

          <div class="arena-meta">
            <span class="tag tag-green tabular" id="arena-payout">${U.icon('dollar')} Payout: ${U.formatMoney(nextPayout)}</span>
            <span class="tag tag-blue tabular" id="arena-streak">${U.icon('flame')} Streak: ${stat.streak} (Best ${stat.bestStreak})</span>
            <span class="tag tag-muted tabular">Base: ${U.formatMoney(baseReward)}</span>
            <span class="tag tag-muted tabular" id="arena-earned">Earned: ${U.formatMoney(stat.earned)}</span>
          </div>

          ${bodyHtml}
          ${feedbackHtml}
        </div>
        ` : ''}
      </div>
    `;

    bindEvents(container, app);

    if (activeTask === 'captcha' && rounds.captcha) {
      drawCaptchaCanvas(rounds.captcha.code);
      const inp = document.getElementById('captcha-input');
      if (inp && !rounds.captcha.locked) inp.focus();
    } else if (activeTask === 'math' && rounds.math) {
      const inp = document.getElementById('math-input');
      if (inp && !rounds.math.locked) inp.focus();
    } else if (activeTask === 'puzzle' && rounds.puzzle) {
      const inp = document.getElementById('typing-input');
      if (inp && !rounds.puzzle.locked) inp.focus();
    }
  }

  function renderCaptchaBody(round) {
    return `
      <div class="captcha-stage">
        <canvas id="captcha-canvas" class="captcha-canvas" width="290" height="84" aria-label="CAPTCHA verification image"></canvas>
        <button type="button" class="icon-btn" id="captcha-refresh-btn" title="New CAPTCHA" aria-label="Generate new CAPTCHA" ${round.locked ? 'disabled' : ''}>
          ${U.icon('refresh')}
        </button>
      </div>
      <form id="captcha-form" autocomplete="off">
        <label class="form-label" for="captcha-input" style="display:block;margin-bottom:6px;">Type ${round.code.length} chars</label>
        <div class="task-form-row">
          <input id="captcha-input" class="input mono" type="text" maxlength="${round.code.length + 2}" placeholder="Code..." style="text-transform:uppercase;letter-spacing:0.16em;" ${round.locked ? 'disabled' : ''} />
          <button type="submit" class="btn btn-primary btn-lg" ${round.locked ? 'disabled' : ''}>${U.icon('check')} Verify</button>
        </div>
      </form>
    `;
  }

  function renderMathBody(round) {
    return `
      <div class="math-equation tabular">${U.escapeHtml(round.question)} = ?</div>
      <form id="math-form" autocomplete="off">
        <label class="form-label" for="math-input" style="display:block;margin-bottom:6px;">Answer</label>
        <div class="task-form-row">
          <input id="math-input" class="input tabular mono" type="number" step="1" inputmode="numeric" placeholder="0" ${round.locked ? 'disabled' : ''} />
          <button type="submit" class="btn btn-primary btn-lg" ${round.locked ? 'disabled' : ''}>${U.icon('check')} Submit</button>
          <button type="button" class="btn btn-secondary" id="math-skip-btn" title="New Question" ${round.locked ? 'disabled' : ''}>${U.icon('refresh')}</button>
        </div>
      </form>
    `;
  }

  function renderMemoryBody(round) {
    if (round.phase === 'idle') {
      const placeholders = Array(round.length).fill('<span class="memory-tile hidden-tile">?</span>').join('');
      return `
        <div class="memory-display">
          <div class="memory-tiles">${placeholders}</div>
          <p class="text-secondary" style="font-size:13px;">${round.length} digits · ${(round.showMs / 1000).toFixed(1)}s</p>
        </div>
        <button type="button" class="btn btn-primary btn-lg btn-block" id="memory-start-btn">
          ${U.icon('play')} Start
        </button>
      `;
    }
    if (round.phase === 'showing') {
      const tiles = round.sequence.split('').map((ch) => `<span class="memory-tile">${ch}</span>`).join('');
      return `
        <div class="memory-display">
          <div class="memory-tiles">${tiles}</div>
          <div class="memory-countdown"><div class="memory-countdown-fill" id="memory-countdown-fill"></div></div>
        </div>
        <button type="button" class="btn btn-secondary btn-lg btn-block" disabled>Memorizing...</button>
      `;
    }
    const masked = Array(round.length).fill(0).map((_, i) => {
      const ch = round.input[i];
      return `<span class="memory-tile ${ch === undefined ? 'hidden-tile' : ''}">${ch === undefined ? '•' : ch}</span>`;
    }).join('');
    const keypad = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) =>
      `<button type="button" class="keypad-btn" data-mem-digit="${d}" ${round.locked ? 'disabled' : ''}>${d}</button>`
    ).join('');
    return `
      <div class="memory-display">
        <div class="memory-tiles">${masked}</div>
      </div>
      <form id="memory-form" autocomplete="off">
        <div class="task-form-row">
          <input id="memory-input" class="input mono tabular" type="text" inputmode="numeric" maxlength="${round.length}" value="${U.escapeHtml(round.input)}" placeholder="Enter ${round.length} digits..." style="letter-spacing:0.25em;text-align:center;" ${round.locked ? 'disabled' : ''} />
          <button type="submit" class="btn btn-primary btn-lg" ${round.locked ? 'disabled' : ''}>${U.icon('check')} Submit</button>
          <button type="button" class="btn btn-secondary" id="memory-clear-btn" ${round.locked ? 'disabled' : ''}>Clear</button>
        </div>
      </form>
      <div class="keypad-grid">${keypad}</div>
    `;
  }

  function buildActiveWordCharsHtml(word, typed) {
    const rawTyped = typed || '';
    return word.split('').map((ch, i) => {
      let cls = 'pending';
      if (i < rawTyped.length) {
        cls = rawTyped[i] === ch ? 'match' : 'miss';
      } else if (i === rawTyped.length) {
        cls = 'current';
      }
      return `<span class="typing-char ${cls}">${U.escapeHtml(ch)}</span>`;
    }).join('');
  }

  function buildParagraphHtml(round) {
    return round.words.map((w, idx) => {
      if (idx < round.wordIndex) {
        const st = round.statuses[idx] === 'wrong' ? 'wrong' : 'done';
        return `<span class="para-word ${st}">${U.escapeHtml(w)}</span>`;
      }
      if (idx === round.wordIndex) {
        return `<span class="para-word active" id="active-para-word">${buildActiveWordCharsHtml(w, round.currentTyped)}</span>`;
      }
      return `<span class="para-word upcoming">${U.escapeHtml(w)}</span>`;
    }).join(' ');
  }

  function getTypingWpm() {
    if (!sessionTypingStartedAt || sessionWords < 1) return 0;
    const elapsedMin = Math.max(1 / 60, (Date.now() - sessionTypingStartedAt) / 60000);
    return Math.round(sessionWords / elapsedMin);
  }

  function renderPuzzleBody(round) {
    const remaining = Math.max(0, round.words.length - round.wordIndex);
    const activeWord = round.words[round.wordIndex] || '';
    const progressPct = Math.round((round.wordIndex / Math.max(1, round.words.length)) * 100);
    const correctCount = round.statuses.filter((s) => s === 'correct').length;
    const wrongCount = round.statuses.filter((s) => s === 'wrong').length;
    const fullInputValue = round.committedText + round.currentTyped;
    return `
      <div class="typing-stats-strip">
        <span class="tag tag-green tabular" id="typing-progress-tag">${round.wordIndex} / ${round.words.length} words</span>
        <span class="tag tag-green tabular" id="typing-ok-tag">✓ ${correctCount}</span>
        <span class="tag tag-red tabular" id="typing-miss-tag">✕ ${wrongCount}</span>
        <span class="tag tag-blue tabular" id="typing-para-tag">Paragraphs: ${sessionParagraphs}</span>
        <span class="tag tag-amber tabular" id="typing-wpm-tag">${getTypingWpm()} WPM</span>
        <span class="tag tag-muted tabular" id="typing-left-tag">${remaining} left</span>
        <button type="button" class="btn btn-sm btn-secondary" id="typing-skip-btn" title="New Paragraph" style="margin-left:auto;">${U.icon('refresh')} Skip</button>
      </div>

      <div class="progress-bar" style="margin-bottom:14px;">
        <div class="progress-fill" id="typing-progress-fill" style="width:${progressPct}%"></div>
      </div>

      <div class="typing-paragraph-stage" aria-label="Paragraph to type">
        <div id="typing-paragraph" class="typing-paragraph-text">${buildParagraphHtml(round)}</div>
      </div>

      <div class="typing-input-wrap">
        <label class="form-label" for="typing-input" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <span>Next: <strong class="mono text-amber" id="typing-current-hint">${U.escapeHtml(activeWord)}</strong></span>
          <span class="form-hint" style="margin:0;">Exact case · Space to check</span>
        </label>
        <textarea id="typing-input" class="input mono typing-textarea" rows="3" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="Start typing...">${U.escapeHtml(fullInputValue)}</textarea>
      </div>
      <div id="typing-inline-status" class="typing-inline-status"></div>
    `;
  }

  // ---- Event Binding ----
  function bindEvents(container, app) {
    const backBtn = document.getElementById('task-back-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        clearTimers();
        if (rounds.memory && rounds.memory.phase === 'showing') {
          generateMemoryIdle(app.state);
        }
        if (window.history && window.history.state && window.history.state.taskOpen) {
          window.history.back();
          return;
        }
        mobileTaskOpen = false;
        feedback = null;
        U.playSound('click');
        render(app);
        if (app && typeof app.updateBackButton === 'function') app.updateBackButton();
      });
    }

    container.querySelectorAll('[data-select-task]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-select-task');
        const isMobileClick = window.matchMedia && window.matchMedia('(max-width: 920px)').matches;
        if (next === activeTask && !isMobileClick) return;
        clearTimers();
        if (rounds.memory && rounds.memory.phase === 'showing') {
          generateMemoryIdle(app.state);
        }
        activeTask = next;
        if (isMobileClick) {
          mobileTaskOpen = true;
          if (window.history && window.history.pushState) {
            try {
              window.history.pushState({ view: 'tasks', taskOpen: true }, '', `#tasks/${next}`);
            } catch (_) {}
          }
        }
        feedback = null;
        U.playSound('click');
        render(app);
        if (app && typeof app.updateBackButton === 'function') app.updateBackButton();
        if (isMobileClick) window.scrollTo(0, 0);
      });
    });

    container.querySelectorAll('[data-upgrade-task]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (global.DTUpgrades && global.DTUpgrades.buyTaskUpgrade) {
          global.DTUpgrades.buyTaskUpgrade(app, btn.getAttribute('data-upgrade-task'));
        }
      });
    });

    container.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => app.navigate(btn.getAttribute('data-goto')));
    });

    // CAPTCHA events
    const capRefresh = document.getElementById('captcha-refresh-btn');
    if (capRefresh) {
      capRefresh.addEventListener('click', () => {
        generateCaptchaRound(app.state);
        feedback = null;
        render(app);
      });
    }
    const capInput = document.getElementById('captcha-input');
    if (capInput) {
      capInput.addEventListener('input', () => {
        const round = rounds.captcha;
        if (!round || round.locked || round.solved) return;
        const val = capInput.value.trim().toUpperCase();
        if (val.length === round.code.length && val === round.code.toUpperCase()) {
          completeTask(app, 'captcha', `Verified code ${round.code}`);
        }
      });
    }
    const capForm = document.getElementById('captcha-form');
    if (capForm) {
      capForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const round = rounds.captcha;
        if (!round || round.locked || round.solved) return;
        const val = (document.getElementById('captcha-input').value || '').trim().toUpperCase();
        if (!val) {
          feedback = { type: 'error', text: 'Please type the CAPTCHA characters first.' };
          render(app);
          return;
        }
        if (val === round.code.toUpperCase()) {
          completeTask(app, 'captcha', `Verified code ${round.code}`);
        } else {
          failTask(app, 'captcha', `Incorrect code (you entered "${val}"). A fresh challenge is ready.`, true);
        }
      });
    }

    // Quick Math events
    const mathSkip = document.getElementById('math-skip-btn');
    if (mathSkip) {
      mathSkip.addEventListener('click', () => {
        generateMathRound(app.state);
        feedback = null;
        render(app);
      });
    }
    const mathInput = document.getElementById('math-input');
    if (mathInput) {
      mathInput.addEventListener('input', () => {
        const round = rounds.math;
        if (!round || round.locked || round.solved) return;
        const raw = mathInput.value.trim();
        if (raw === '' || Number.isNaN(Number(raw))) return;
        if (Number(raw) === round.answer) {
          completeTask(app, 'math', `Solved ${round.question} = ${round.answer}`);
        }
      });
    }
    const mathForm = document.getElementById('math-form');
    if (mathForm) {
      mathForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const round = rounds.math;
        if (!round || round.locked || round.solved) return;
        const raw = (document.getElementById('math-input').value || '').trim();
        if (raw === '' || Number.isNaN(Number(raw))) {
          feedback = { type: 'error', text: 'Please enter a valid number.' };
          render(app);
          return;
        }
        const userAns = Number(raw);
        if (userAns === round.answer) {
          completeTask(app, 'math', `Solved ${round.question} = ${round.answer}`);
        } else {
          failTask(app, 'math', `Not quite! ${round.question} = ${round.answer}. Try the next question.`, true);
        }
      });
    }

    // Memory Test events
    const memStart = document.getElementById('memory-start-btn');
    if (memStart) {
      memStart.addEventListener('click', () => startMemoryRound(app));
    }
    const memInput = document.getElementById('memory-input');
    if (memInput) {
      memInput.addEventListener('input', () => {
        const round = rounds.memory;
        if (!round || round.locked || round.solved) return;
        round.input = memInput.value.replace(/\D/g, '').slice(0, round.length);
        memInput.value = round.input;
        const tilesWrap = container.querySelector('.memory-tiles');
        if (tilesWrap) {
          tilesWrap.innerHTML = Array(round.length).fill(0).map((_, i) => {
            const ch = round.input[i];
            return `<span class="memory-tile ${ch === undefined ? 'hidden-tile' : ''}">${ch === undefined ? '•' : ch}</span>`;
          }).join('');
        }
        // Auto-complete the instant the full matching sequence is entered
        if (round.phase === 'input' && round.input.length === round.length && round.input === round.sequence) {
          completeTask(app, 'memory', `Recalled ${round.length}-digit code`);
        }
      });
    }
    container.querySelectorAll('[data-mem-digit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const round = rounds.memory;
        if (!round || round.phase !== 'input' || round.locked) return;
        if (round.input.length >= round.length) return;
        round.input += btn.getAttribute('data-mem-digit');
        const inp = document.getElementById('memory-input');
        if (inp) {
          inp.value = round.input;
          inp.dispatchEvent(new Event('input'));
        }
      });
    });
    const memClear = document.getElementById('memory-clear-btn');
    if (memClear) {
      memClear.addEventListener('click', () => {
        if (!rounds.memory) return;
        rounds.memory.input = '';
        render(app);
      });
    }
    const memForm = document.getElementById('memory-form');
    if (memForm) {
      memForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const round = rounds.memory;
        if (!round || round.phase !== 'input' || round.locked || round.solved) return;
        if (round.input.length !== round.length) {
          feedback = { type: 'error', text: `Please enter all ${round.length} digits.` };
          render(app);
          return;
        }
        if (round.input === round.sequence) {
          completeTask(app, 'memory', `Recalled ${round.length}-digit code`);
        } else {
          failTask(app, 'memory', `Mismatch! The sequence was ${round.sequence} (you entered ${round.input}).`, true);
        }
      });
    }

    // Paragraph Word Typing events (type full paragraph with spaces, no Enter needed)
    const typingSkip = document.getElementById('typing-skip-btn');
    if (typingSkip) {
      typingSkip.addEventListener('click', () => {
        generatePuzzleRound(app.state);
        feedback = null;
        render(app);
      });
    }
    const typingInput = document.getElementById('typing-input');
    if (typingInput) {
      typingInput.addEventListener('paste', (e) => {
        e.preventDefault();
        U.showToast('No Pasting', 'Type the paragraph manually to earn cash.', 'warning');
      });
      typingInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') e.preventDefault(); // Keep paragraph single-line flow with spaces only
      });

      const refreshTypingDom = (statusText, isError) => {
        const activeRound = rounds.puzzle;
        const paraEl = document.getElementById('typing-paragraph');
        if (paraEl) paraEl.innerHTML = buildParagraphHtml(activeRound);

        const progTag = document.getElementById('typing-progress-tag');
        if (progTag) progTag.textContent = `${activeRound.wordIndex} / ${activeRound.words.length} words`;

        const okTag = document.getElementById('typing-ok-tag');
        if (okTag) okTag.textContent = `✓ ${activeRound.statuses.filter((s) => s === 'correct').length}`;

        const missTag = document.getElementById('typing-miss-tag');
        if (missTag) missTag.textContent = `✕ ${activeRound.statuses.filter((s) => s === 'wrong').length}`;

        const leftTag = document.getElementById('typing-left-tag');
        if (leftTag) leftTag.textContent = `${Math.max(0, activeRound.words.length - activeRound.wordIndex)} left`;

        const paraTag = document.getElementById('typing-para-tag');
        if (paraTag) paraTag.textContent = `Paragraphs: ${sessionParagraphs}`;

        const wpmTag = document.getElementById('typing-wpm-tag');
        if (wpmTag) wpmTag.textContent = `${getTypingWpm()} WPM`;

        const progFill = document.getElementById('typing-progress-fill');
        if (progFill) progFill.style.width = `${Math.round((activeRound.wordIndex / Math.max(1, activeRound.words.length)) * 100)}%`;

        const hintEl = document.getElementById('typing-current-hint');
        if (hintEl) hintEl.textContent = activeRound.words[activeRound.wordIndex] || '';

        const stat = app.state.taskStats.puzzle;
        const nextPayout = calculatePayout(app.state, 'puzzle');
        const payoutTag = document.getElementById('arena-payout');
        if (payoutTag) payoutTag.innerHTML = `${U.icon('dollar')} Payout: ${U.formatMoney(nextPayout)}`;
        const streakTag = document.getElementById('arena-streak');
        if (streakTag) streakTag.innerHTML = `${U.icon('flame')} Streak: ${stat.streak} (Best ${stat.bestStreak})`;
        const earnedTag = document.getElementById('arena-earned');
        if (earnedTag) earnedTag.textContent = `Earned: ${U.formatMoney(stat.earned)}`;

        const selCard = container.querySelector('[data-select-task="puzzle"] .task-sel-footer .text-muted');
        if (selCard) selCard.textContent = `${stat.completed} done`;

        const inlineStatus = document.getElementById('typing-inline-status');
        if (inlineStatus && statusText) {
          inlineStatus.textContent = statusText;
          inlineStatus.className = `typing-inline-status flash ${isError ? 'err' : ''}`;
        }
      };

      typingInput.addEventListener('input', () => {
        const round = rounds.puzzle;
        if (!round || round.locked) return;

        // Protect already-scored prefix so backspacing cannot undo or re-claim old words
        let val = typingInput.value.replace(/\r?\n/g, '');
        if (!val.startsWith(round.committedText)) {
          val = round.committedText + round.currentTyped;
          typingInput.value = val;
          return;
        }

        const tail = val.slice(round.committedText.length);
        let statusMsg = '';
        let statusErr = false;
        let advanced = false;

        // Prevent accidental leading double-space right after a word was checked
        if (tail === ' ') {
          typingInput.value = round.committedText;
          round.currentTyped = '';
          return;
        }

        // Check completed word when a space is typed
        if (tail.includes(' ')) {
          const spaceIdx = tail.indexOf(' ');
          const submittedWord = tail.slice(0, spaceIdx);
          const remainder = tail.slice(spaceIdx + 1);
          const targetWord = round.words[round.wordIndex] || '';

          if (submittedWord.length === 0) {
            typingInput.value = round.committedText + remainder;
            round.currentTyped = remainder;
            return;
          }

          if (submittedWord === targetWord) {
            const { payout } = awardTypedWord(app, targetWord);
            round.statuses[round.wordIndex] = 'correct';
            statusMsg = `✓ "${targetWord}" +${U.formatMoney(payout)}`;
            statusErr = false;
          } else {
            recordWrongTypedWord(app, targetWord, submittedWord);
            round.statuses[round.wordIndex] = 'wrong';
            statusMsg = `✕ "${submittedWord}" skipped (expected exact "${targetWord}") — $0`;
            statusErr = true;
          }

          round.committedText += `${submittedWord} `;
          round.currentTyped = remainder;
          round.wordIndex += 1;
          advanced = true;
          typingInput.value = round.committedText + round.currentTyped;
        } else {
          round.currentTyped = tail;
          // Auto-finish the VERY LAST word of the paragraph as soon as it matches exactly (case-sensitive)
          const isLastWord = round.wordIndex === round.words.length - 1;
          const targetWord = round.words[round.wordIndex] || '';
          if (isLastWord && targetWord && tail === targetWord) {
            const { payout } = awardTypedWord(app, targetWord);
            round.statuses[round.wordIndex] = 'correct';
            round.wordIndex += 1;
            statusMsg = `Paragraph complete! "${targetWord}" +${U.formatMoney(payout)} — new paragraph ready!`;
            statusErr = false;
            advanced = true;
          }
        }

        // Load fresh paragraph seamlessly when all words are evaluated
        if (round.wordIndex >= round.words.length) {
          sessionParagraphs += 1;
          const okTotal = round.statuses.filter((s) => s === 'correct').length;
          const missTotal = round.statuses.filter((s) => s === 'wrong').length;
          U.playSound('success');
          U.showToast(
            'Paragraph Completed!',
            `${okTotal} correct${missTotal > 0 ? `, ${missTotal} missed` : ''} · Fresh paragraph loaded!`,
            'success'
          );
          promoteNextRound(app.state, 'puzzle');
          typingInput.value = '';
          refreshTypingDom(statusMsg || 'New paragraph loaded — keep typing!', false);
          return;
        }

        if (advanced) {
          refreshTypingDom(statusMsg, statusErr);
        } else {
          // Live character-by-character match/miss highlighting on the active word
          const activeSpan = document.getElementById('active-para-word');
          const targetWord = round.words[round.wordIndex] || '';
          if (activeSpan && targetWord) {
            activeSpan.innerHTML = buildActiveWordCharsHtml(targetWord, round.currentTyped);
          }
        }
      });
    }
  }

  function handleKeyDown() {
    // Reserved for future keyboard shortcuts
  }

  function resetAllRounds(state) {
    clearTimers();
    rounds.captcha = null;
    rounds.math = null;
    rounds.memory = null;
    rounds.puzzle = null;
    nextRounds.captcha = null;
    nextRounds.math = null;
    nextRounds.memory = null;
    nextRounds.puzzle = null;
    feedback = null;
    ensureRounds(state);
  }

  function closeMobileTask() {
    mobileTaskOpen = false;
    feedback = null;
    clearTimers();
  }

  function setMobileTaskOpen(open) {
    mobileTaskOpen = Boolean(open);
    feedback = null;
    clearTimers();
  }

  function isMobileTaskOpen() {
    return Boolean(mobileTaskOpen && window.matchMedia && window.matchMedia('(max-width: 920px)').matches);
  }

  global.DTTasks = {
    render,
    handleKeyDown,
    resetAllRounds,
    clearTimers,
    closeMobileTask,
    setMobileTaskOpen,
    isMobileTaskOpen
  };
})(window);

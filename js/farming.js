/* ==========================================================================
   DASATREND — Farming Section (Clean shell awaiting custom rules)
   ========================================================================== */

(function (global) {
  'use strict';

  const U = global.DTUtils;

  function render() {
    const container = document.getElementById('view-farming');
    if (!container) return;
    container.innerHTML = `
      <div class="card" style="padding:36px 24px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
        <span class="kpi-icon green" style="width:48px;height:48px;">${U.icon('sprout')}</span>
        <h2 style="font-size:18px;font-weight:800;margin:0;">Farming</h2>
        <p class="text-muted" style="font-size:13.5px;max-width:360px;margin:0;">Ready to be built exactly as you design it.</p>
      </div>
    `;
  }

  global.DTFarming = {
    getSummary: () => null,
    tick: () => false,
    updateProgress: () => {},
    render
  };
})(window);

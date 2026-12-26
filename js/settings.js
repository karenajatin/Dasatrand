/* ==========================================================================
   DASATREND — Settings, Save Management & Hard Reset
   ========================================================================== */

(function (global) {
  'use strict';

  const C = global.DTConfig;
  const S = global.DTState;
  const U = global.DTUtils;

  function render(app) {
    const container = document.getElementById('view-settings');
    if (!container) return;
    const state = app.state;
    const sets = state.settings;
    const acc = state.account;
    const clock = acc ? C.getGameClock(acc.createdAt) : null;

    container.innerHTML = `
      <div class="stack-lg" style="max-width:780px;">
        ${acc ? `
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">${U.icon('award')} Account</h3>
              <span class="tag tag-blue tabular">Day ${clock.day}</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;">
              <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:10px 12px;">
                <div class="pstat-label">Name</div>
                <div class="pstat-val">${U.escapeHtml(acc.name)}</div>
              </div>
              <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:10px 12px;">
                <div class="pstat-label">Age</div>
                <div class="pstat-val tabular">${acc.age}</div>
              </div>
              <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:10px 12px;">
                <div class="pstat-label">Country</div>
                <div class="pstat-val">${U.escapeHtml(acc.country)}</div>
              </div>
            </div>
          </div>
        ` : ''}

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${U.icon('settings')} Preferences</h3>
          </div>

          <div class="setting-row">
            <div style="font-weight:600;">Sound</div>
            <label class="switch">
              <input type="checkbox" id="opt-sound" ${sets.soundEnabled ? 'checked' : ''} />
              <span class="switch-slider"></span>
            </label>
          </div>

          <div class="setting-row">
            <div style="font-weight:600;">Animations</div>
            <label class="switch">
              <input type="checkbox" id="opt-anim" ${sets.animationsEnabled ? 'checked' : ''} />
              <span class="switch-slider"></span>
            </label>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${U.icon('save')} Save Data</h3>
            <span class="tag tag-green">Saved ${U.formatRelativeTime(state.lastSavedAt)}</span>
          </div>

          <div class="stack-md">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;">
              <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:12px;">
                <div class="pstat-label">Started Playing</div>
                <div class="pstat-val">${U.formatDate(state.createdAt)}</div>
              </div>
              <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:12px;">
                <div class="pstat-label">Save Version</div>
                <div class="pstat-val mono">v${state.version}</div>
              </div>
              <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:12px;">
                <div class="pstat-label">Ledger Entries</div>
                <div class="pstat-val tabular">${state.ledger.length}</div>
              </div>
            </div>

            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="btn-save-now">${U.icon('save')} Save Now</button>
              <button type="button" class="btn btn-secondary" id="btn-export-save">${U.icon('download')} Export Save (JSON)</button>
              <label class="btn btn-secondary" style="cursor:pointer;">
                ${U.icon('upload')} Import Save
                <input type="file" id="input-import-save" accept=".json,application/json" style="display:none;" />
              </label>
            </div>
          </div>
        </div>

        <div class="card" style="border-color:rgba(244,63,94,0.28);">
          <div class="card-header">
            <h3 class="card-title" style="color:var(--red-400);">${U.icon('trash')} Reset</h3>
          </div>
          <button type="button" class="btn btn-danger" id="btn-reset-game">${U.icon('trash')} Reset to $0</button>
        </div>

        <div class="card">
          <div class="card-header" style="margin-bottom:6px;">
            <h3 class="card-title">${U.icon('info')} About</h3>
          </div>
          <p class="text-secondary" style="font-size:13px;">Single-player · Local save · Keys <strong>1–5</strong></p>
        </div>
      </div>
    `;

    // Bind toggles
    document.getElementById('opt-sound').addEventListener('change', (e) => {
      sets.soundEnabled = e.target.checked;
      S.saveState(state);
      if (sets.soundEnabled) U.playSound('click');
      U.showToast('Sound Updated', sets.soundEnabled ? 'Sound effects enabled.' : 'Sound effects muted.', 'info');
    });

    document.getElementById('opt-anim').addEventListener('change', (e) => {
      sets.animationsEnabled = e.target.checked;
      document.body.classList.toggle('reduce-motion', !sets.animationsEnabled);
      S.saveState(state);
    });

    // Save Now
    document.getElementById('btn-save-now').addEventListener('click', () => {
      if (S.saveState(state)) {
        U.playSound('click');
        U.showToast('Game Saved', 'Progress saved to localStorage.', 'success');
        app.updateHud();
        render(app);
      }
    });

    // Export JSON
    document.getElementById('btn-export-save').addEventListener('click', () => {
      const json = S.exportStateJson(state);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dasatrend-save-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      U.showToast('Backup Exported', 'JSON save file downloaded.', 'success');
    });

    // Import JSON
    document.getElementById('input-import-save').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = S.parseImportedJson(String(reader.result));
          U.showConfirmModal({
            title: 'Import Save Backup?',
            message: `This will replace your current progress with the backup (Cash: ${U.formatMoney(imported.cash)}, Lifetime: ${U.formatMoney(imported.lifetimeEarnings)}).`,
            confirmText: 'Replace & Load',
            onConfirm: () => {
              app.replaceState(imported);
              U.showToast('Save Imported', 'Your backup has been loaded.', 'success');
            }
          });
        } catch (err) {
          U.showToast('Import Failed', err.message || 'Could not parse save file.', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Reset Progress
    document.getElementById('btn-reset-game').addEventListener('click', () => {
      U.showConfirmModal({
        title: 'Reset All Progress?',
        message: 'Are you sure you want to start over from $0? Your cash, upgrades, online shop, inventory, and statistics will be permanently cleared.',
        confirmText: 'Reset to $0',
        danger: true,
        onConfirm: () => {
          S.clearSavedState();
          app.replaceState(S.createDefaultState());
          U.showToast('Game Reset', 'Fresh start! Balance is $0.00.', 'info');
          app.navigate('dashboard');
        }
      });
    });
  }

  global.DTSettings = { render };
})(window);

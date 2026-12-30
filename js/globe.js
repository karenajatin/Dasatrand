/* ==========================================================================
   DASATREND — High-Clarity Black & Gold 3D-Projected Earth Globe
   • Real 23.4° axial tilt + slow auto-rotation until user interacts
   • Matte obsidian black Earth + razor-sharp metallic gold vector borders (231 countries)
   • Small, clear constant screen-space dots with subtle glow (NEVER scale on zoom!)
   • Deeper zoom (up to 28x) + 1:1 pixel-locked drag sensitivity + 2-finger pinch zoom
   • True fullscreen mode (CSS viewport + native Fullscreen API fallback + ESC)
   • Exact Rare (#fbbf24) / VIP (#a78bfa) / Owned (#34d399) / Std (#38bdf8) colors
   • Tap any dot to open full Real Estate property modal
   ========================================================================== */

const MIN_ZOOM = 0.72;
const MAX_ZOOM = 28.0;
const INITIAL_ZOOM = 1.12;
const BASE_SPHERE_FACTOR = 0.36;
const DEG = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

// Real Earth axial tilt (23.4°) & calm rotation speed (degrees / second)
const EARTH_TILT_RAD = 23.4 * DEG;
const TILT_COS = Math.cos(EARTH_TILT_RAD);
const TILT_SIN = Math.sin(EARTH_TILT_RAD);
const AUTO_ROTATE_DPS = 2.8;

// Exact tier colors synced with Real Estate cards & legend swatches
const TIER_COLORS = {
  rare: '#fbbf24',     // Amber Gold
  vip: '#a78bfa',      // Royal Violet
  owned: '#34d399',    // Emerald Green
  standard: '#38bdf8'  // Sky Blue
};

// Small, crisp constant screen-space dot sizes (CSS px — NEVER scale on zoom!)
const DOT_SIZES_PX = {
  owned: 9.8,
  rare: 8.8,
  vip: 8.0,
  standard: 6.2
};

const CAMERA_PRESETS = [
  { id: 'world', label: 'World', lat: 18, lng: 76, zoom: 1.12 },
  { id: 'india', label: 'India', lat: 21.5, lng: 78.5, zoom: 2.5 },
  { id: 'mideast', label: 'Dubai', lat: 25.2, lng: 54.0, zoom: 3.4 },
  { id: 'europe', label: 'Europe', lat: 47.0, lng: 10.0, zoom: 2.6 },
  { id: 'usa', label: 'USA', lat: 37.5, lng: -97.0, zoom: 2.3 },
  { id: 'asia', label: 'Asia', lat: 22.0, lng: 118.0, zoom: 2.2 }
];

const dataCache = {
  worldGeo: null,
  locations: null,
  polys: null,
  promise: null
};

function clamp(v, min, max) {
  return v < min ? min : (v > max ? max : v);
}

function wrapLng(lng) {
  while (lng > 180) lng -= 360;
  while (lng < -180) lng += 360;
  return lng;
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function precomputePolygons(worldGeo) {
  const polys = [];
  const pushPoly = (rings, isIndia) => {
    const projRings = [];
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      if (!ring || ring.length < 3) continue;
      const pts = new Float32Array(ring.length * 3);
      for (let i = 0; i < ring.length; i++) {
        const lng = ring[i][0] * DEG;
        const lat = ring[i][1] * DEG;
        const cl = Math.cos(lat);
        pts[i * 3] = cl * Math.sin(lng);
        pts[i * 3 + 1] = Math.sin(lat);
        pts[i * 3 + 2] = cl * Math.cos(lng);
      }
      projRings.push(pts);
    }
    if (projRings.length) polys.push({ rings: projRings, isIndia });
  };

  for (const f of worldGeo.features) {
    const isIndia = f.id === '356' || (f.properties && f.properties.n === 'India');
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') {
      pushPoly(g.coordinates, isIndia);
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) pushPoly(poly, isIndia);
    }
  }
  return polys;
}

function loadGeoJsonData() {
  if (dataCache.worldGeo && dataCache.locations && dataCache.polys) {
    return Promise.resolve(dataCache);
  }
  if (!dataCache.promise) {
    dataCache.promise = Promise.all([
      fetch('assets/data/world-geo.json?v=3').then((r) => {
        if (!r.ok) throw new Error('Failed to load world map JSON');
        return r.json();
      }),
      fetch('assets/data/re-locations.json?v=1').then((r) => {
        if (!r.ok) throw new Error('Failed to load locations JSON');
        return r.json();
      })
    ]).then(([worldGeo, locations]) => {
      dataCache.worldGeo = worldGeo;
      dataCache.locations = locations;
      dataCache.polys = precomputePolygons(worldGeo);
      return dataCache;
    }).catch((err) => {
      dataCache.promise = null;
      throw err;
    });
  }
  return dataCache.promise;
}

// Tight golden-angle cluster around exact city GPS coords (~2–11 km, zero ocean drift!)
function buildPropertyPoints(slots, locations) {
  const byCity = new Map();
  for (const p of slots) {
    const key = `${p.city}|${p.country}`;
    if (!byCity.has(key)) byCity.set(key, []);
    byCity.get(key).push(p);
  }

  const points = [];
  for (const [key, list] of byCity.entries()) {
    const coords = locations[key];
    if (!coords) continue;
    const [baseLat, baseLng] = coords;
    const cosLat = Math.max(0.28, Math.cos(baseLat * DEG));
    const n = list.length;

    const sorted = list.slice().sort((a, b) => {
      const rank = (x) => (x.tier === 'rare' ? 0 : x.tier === 'vip' ? 1 : 2);
      return rank(a) - rank(b) || a.slot - b.slot;
    });

    for (let i = 0; i < n; i++) {
      let lat = baseLat;
      let lng = baseLng;
      if (n > 1 && i > 0) {
        const ringRadiusDeg = 0.022 + Math.sqrt(i) * 0.026;
        const angle = i * GOLDEN_ANGLE;
        lat = clamp(baseLat + Math.sin(angle) * ringRadiusDeg, -84, 84);
        lng = wrapLng(baseLng + (Math.cos(angle) * ringRadiusDeg) / cosLat);
      }
      const latR = lat * DEG;
      const lngR = lng * DEG;
      const cl = Math.cos(latR);
      points.push({
        prop: sorted[i],
        lat,
        lng,
        vx: cl * Math.sin(lngR),
        vy: Math.sin(latR),
        vz: cl * Math.cos(lngR)
      });
    }
  }
  return points;
}

class GlobeController {
  constructor(mountEl, options) {
    this.mountEl = mountEl;
    this.app = options.app;
    this.onSelectProperty = options.onSelectProperty;
    this.getOwnedMap = options.getOwnedMap;
    this.formatPrice = options.formatPrice;
    this.initialFilter = options.initialFilter || 'all';

    this.disposed = false;
    this.filter = this.initialFilter;
    this.dockOpen = true;
    this.activePreset = 'world';
    this.isFullscreen = false;
    this.isFlying = false;
    this.autoRotate = true;
    this.restartAutoAfterFly = false;
    this.lastFrameTime = 0;

    this.hoveredIdx = -1;
    this.allPoints = [];
    this.visiblePoints = [];
    this.screenDots = [];
    this.dotSprites = new Map();
    this.polys = [];

    // Start showing India & Asia on tilted axis, gently spinning
    this.view = { lat: 18, lng: 76, zoom: INITIAL_ZOOM };
    this.target = { lat: 18, lng: 76, zoom: INITIAL_ZOOM };
    this.size = { w: 800, h: 560, dpr: 1 };

    this.frameId = 0;
    this.renderQueued = false;
    this.lastHoverCheck = 0;
    this.pointers = new Map();
    this.dragging = false;
    this.pointerMoved = false;
    this.pointerDownPos = { x: 0, y: 0 };
    this.lastPt = { x: 0, y: 0 };
    this.pinchStartDist = 0;
    this.pinchStartZoom = 1;
    this.prevBodyOverflow = '';

    this._buildStars();
    this._buildShell();
    this._init();
  }

  _buildStars() {
    this.stars = [];
    let seed = 9187;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 240; i++) {
      this.stars.push({
        x: rand(),
        y: rand(),
        r: 0.5 + rand() * 1.1,
        a: 0.14 + rand() * 0.40
      });
    }
  }

  _buildShell() {
    this.mountEl.innerHTML = `
      <div class="re-globe-stage" id="re-globe-stage">
        <div class="re-globe-canvas-mount" id="re-globe-canvas-mount"></div>

        <div class="re-globe-top-hud">
          <div class="re-globe-title-block">
            <span class="re-globe-kicker">World 3D Map</span>
            <span class="re-globe-sub tabular" id="re-globe-count-text">Loading HD globe…</span>
          </div>
          <div class="re-globe-top-actions">
            <button type="button" class="re-globe-icon-btn" id="re-globe-zoom-in" aria-label="Zoom in" title="Zoom in">+</button>
            <button type="button" class="re-globe-icon-btn" id="re-globe-zoom-out" aria-label="Zoom out" title="Zoom out">−</button>
            <button type="button" class="re-globe-icon-btn" id="re-globe-reset-btn" aria-label="Reset globe view" title="Reset view">↺</button>
            <button type="button" class="re-globe-icon-btn" id="re-globe-fullscreen-btn" aria-label="Full screen" title="Full screen">⤢</button>
          </div>
        </div>

        <div class="re-globe-legend" aria-label="Map color key">
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.rare};"></i>Rare</span>
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.vip};"></i>VIP</span>
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.owned};"></i>Owned</span>
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.standard};"></i>Std</span>
        </div>

        <div class="re-globe-tooltip hidden" id="re-globe-tooltip" role="status" aria-live="polite"></div>

        <div class="re-globe-loading" id="re-globe-loading">
          <div class="re-globe-loader-ring" aria-hidden="true"></div>
          <span>Loading HD Black &amp; Gold Earth…</span>
        </div>

        <div class="re-globe-dock-wrap" id="re-globe-dock-wrap">
          <button type="button" class="re-globe-dock-toggle" id="re-globe-dock-toggle" aria-expanded="true">
            <span id="re-globe-dock-toggle-label">▾ Controls</span>
          </button>
          <div class="re-globe-dock" id="re-globe-dock">
            <div class="re-globe-dock-row" role="group" aria-label="Filter markers">
              <button type="button" class="re-globe-chip${this.filter === 'all' ? ' active' : ''}" data-globe-filter="all">All</button>
              <button type="button" class="re-globe-chip is-rare${this.filter === 'rare' ? ' active' : ''}" data-globe-filter="rare">Rare</button>
              <button type="button" class="re-globe-chip is-vip${this.filter === 'vip' ? ' active' : ''}" data-globe-filter="vip">VIP</button>
              <button type="button" class="re-globe-chip is-owned${this.filter === 'owned' ? ' active' : ''}" data-globe-filter="owned">Owned</button>
            </div>
            <div class="re-globe-dock-divider" aria-hidden="true"></div>
            <div class="re-globe-dock-row" role="group" aria-label="Jump to region">
              ${CAMERA_PRESETS.map((p) => `<button type="button" class="re-globe-chip${p.id === this.activePreset ? ' active' : ''}" data-globe-preset="${p.id}">${p.label}</button>`).join('')}
            </div>
          </div>
        </div>
      </div>
    `;

    this.stageEl = this.mountEl.querySelector('#re-globe-stage');
    this.canvasMountEl = this.mountEl.querySelector('#re-globe-canvas-mount');
    this.loadingEl = this.mountEl.querySelector('#re-globe-loading');
    this.tooltipEl = this.mountEl.querySelector('#re-globe-tooltip');
    this.countEl = this.mountEl.querySelector('#re-globe-count-text');
    this.dockWrapEl = this.mountEl.querySelector('#re-globe-dock-wrap');
    this.dockToggleBtn = this.mountEl.querySelector('#re-globe-dock-toggle');
    this.dockToggleLabel = this.mountEl.querySelector('#re-globe-dock-toggle-label');
    this.fullscreenBtn = this.mountEl.querySelector('#re-globe-fullscreen-btn');
  }

  async _init() {
    try {
      const { polys, locations } = await loadGeoJsonData();
      if (this.disposed) return;

      this.polys = polys;
      const slots = (globalThis.DTRealEstateData && globalThis.DTRealEstateData.ALL_SLOTS) || [];
      this.allPoints = buildPropertyPoints(slots, locations);

      this._setupCanvas();
      this._bindUiEvents();
      this.updateMarkers();

      if (this.loadingEl) this.loadingEl.classList.add('hidden');
      this.lastFrameTime = performance.now();
      this._render();
      this._startAnimLoop();
    } catch (err) {
      if (this.disposed) return;
      if (this.loadingEl) {
        this.loadingEl.innerHTML = `<span style="color:#fb7185;">Could not load Earth map data.</span>`;
      }
      console.error('Globe init error:', err);
    }
  }

  _stopAutoRotate() {
    this.autoRotate = false;
    this.restartAutoAfterFly = false;
  }

  _setupCanvas() {
    const w = Math.max(260, this.canvasMountEl.clientWidth || 800);
    const h = Math.max(320, this.canvasMountEl.clientHeight || 560);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.backgroundColor = '#010205';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    this.canvasMountEl.appendChild(canvas);

    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.size = { w, h, dpr };

    this._onResize = () => this._handleResize();
    window.addEventListener('resize', this._onResize);
    if ('ResizeObserver' in window) {
      this.resizeObs = new ResizeObserver(() => this._handleResize());
      this.resizeObs.observe(this.canvasMountEl);
    }

    this._onKeyDown = (e) => {
      if (e.key === 'Escape' && this.isFullscreen) {
        this._setFullscreen(false);
      }
    };
    window.addEventListener('keydown', this._onKeyDown);

    this._onFsChange = () => {
      const nativeActive = document.fullscreenElement === this.stageEl;
      if (!nativeActive && this.isFullscreen && this._enteredNativeFs) {
        this._enteredNativeFs = false;
        this._setFullscreen(false, true);
      }
    };
    document.addEventListener('fullscreenchange', this._onFsChange);

    this._onPointerDown = (e) => {
      this.isFlying = false;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
      if (this.pointers.size === 2) {
        this._stopAutoRotate();
        const pts = Array.from(this.pointers.values());
        this.pinchStartDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        this.pinchStartZoom = this.view.zoom;
        this.dragging = false;
        this.pointerMoved = true;
        return;
      }
      this.dragging = true;
      this.pointerMoved = false;
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
      this.lastPt.x = e.clientX;
      this.lastPt.y = e.clientY;
      canvas.style.cursor = 'grabbing';
    };

    this._onPointerMove = (e) => {
      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      // Smooth 2-finger touch pinch zoom
      if (this.pointers.size === 2 && this.pinchStartDist > 0) {
        this._stopAutoRotate();
        const pts = Array.from(this.pointers.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const nextZoom = clamp(this.pinchStartZoom * (dist / this.pinchStartDist), MIN_ZOOM, MAX_ZOOM);
        this.view.zoom = nextZoom;
        this.target.zoom = nextZoom;
        this.requestRender();
        return;
      }
      const dxTotal = e.clientX - this.pointerDownPos.x;
      const dyTotal = e.clientY - this.pointerDownPos.y;
      if (this.dragging && dxTotal * dxTotal + dyTotal * dyTotal > 25) {
        this.pointerMoved = true;
        this._stopAutoRotate();
      }
      if (this.dragging && this.pointerMoved) {
        const dx = e.clientX - this.lastPt.x;
        const dy = e.clientY - this.lastPt.y;
        this.lastPt.x = e.clientX;
        this.lastPt.y = e.clientY;
        // Un-rotate drag vector by -23.4° tilt so dragging tracks the tilted globe naturally!
        const udx = dx * TILT_COS + dy * TILT_SIN;
        const udy = -dx * TILT_SIN + dy * TILT_COS;
        // Exact 1:1 pixel-locked orthographic surface sensitivity at EVERY zoom level!
        const R = Math.max(80, Math.min(this.size.w, this.size.h) * BASE_SPHERE_FACTOR * this.view.zoom);
        const degPerPx = RAD_TO_DEG / R;
        const cosLat = Math.max(0.30, Math.cos(this.view.lat * DEG));
        this.view.lng = wrapLng(this.view.lng - (udx * degPerPx) / cosLat);
        this.view.lat = clamp(this.view.lat + udy * degPerPx, -82, 82);
        this.target.lng = this.view.lng;
        this.target.lat = this.view.lat;
        this._hideTooltip();
        this.requestRender();
      } else if (e.pointerType === 'mouse' && !this.dragging) {
        this._handleHover(e);
      }
    };

    this._onPointerUp = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 1) {
        const [rem] = this.pointers.values();
        this.lastPt.x = rem.x;
        this.lastPt.y = rem.y;
        this.dragging = true;
        return;
      }
      const wasTap = !this.pointerMoved;
      this.dragging = false;
      this.pinchStartDist = 0;
      canvas.style.cursor = this.hoveredIdx >= 0 ? 'pointer' : 'grab';
      if (wasTap) this._handleTap(e);
    };

    this._onPointerCancel = (e) => {
      this.pointers.delete(e.pointerId);
      this.dragging = false;
      this.pinchStartDist = 0;
    };

    this._onPointerLeave = () => {
      if (this.pointers.size === 0) {
        this.dragging = false;
        this._setHovered(-1);
        this._hideTooltip();
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      this.isFlying = false;
      this._stopAutoRotate();
      const dy = clamp(e.deltaY, -140, 140);
      const factor = Math.exp(-dy * 0.0020);
      const z = clamp(this.view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      this.view.zoom = z;
      this.target.zoom = z;
      this.requestRender();
    };

    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointercancel', this._onPointerCancel);
    canvas.addEventListener('pointerleave', this._onPointerLeave);
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
  }

  _getPinColorHex(prop, isOwned) {
    if (isOwned) return TIER_COLORS.owned;
    if (prop.tier === 'rare') return TIER_COLORS.rare;
    if (prop.tier === 'vip') return TIER_COLORS.vip;
    return TIER_COLORS.standard;
  }

  _getPinBaseSizePx(prop, isOwned) {
    if (isOwned) return DOT_SIZES_PX.owned;
    if (prop.tier === 'rare') return DOT_SIZES_PX.rare;
    if (prop.tier === 'vip') return DOT_SIZES_PX.vip;
    return DOT_SIZES_PX.standard;
  }

  // Tight, crisp jewel dot with subtle restrained glow (zero big blurry halo!)
  _getDotSprite(color, isHover) {
    const key = `${color}_${isHover ? 1 : 0}`;
    if (this.dotSprites.has(key)) return this.dotSprites.get(key);

    const S = 48;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const gctx = c.getContext('2d');
    const mid = S * 0.5;

    // Delicate tight micro-glow
    const dg = gctx.createRadialGradient(mid, mid, mid * 0.25, mid, mid, mid * 0.72);
    dg.addColorStop(0, `${color}55`);
    dg.addColorStop(1, `${color}00`);
    gctx.fillStyle = dg;
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.72, 0, Math.PI * 2);
    gctx.fill();

    // Crisp solid jewel disc
    gctx.fillStyle = color;
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.42, 0, Math.PI * 2);
    gctx.fill();

    // Pin-sharp bright center highlight
    gctx.fillStyle = 'rgba(255,255,255,0.88)';
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.16, 0, Math.PI * 2);
    gctx.fill();

    if (isHover) {
      gctx.strokeStyle = '#ffffff';
      gctx.lineWidth = 2.6;
      gctx.beginPath();
      gctx.arc(mid, mid, mid * 0.74, 0, Math.PI * 2);
      gctx.stroke();
    }

    this.dotSprites.set(key, c);
    return c;
  }

  _render() {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;

    const { w, h, dpr } = this.size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Deep obsidian space
    ctx.fillStyle = '#010205';
    ctx.fillRect(0, 0, w, h);

    // Subtle background stars
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      ctx.fillStyle = `rgba(254, 243, 199, ${s.a})`;
      ctx.fillRect(s.x * w, s.y * h, s.r, s.r);
    }

    const cx = w * 0.5;
    const cy = h * 0.5;
    const R = Math.min(w, h) * BASE_SPHERE_FACTOR * this.view.zoom;

    // Subtle golden outer limb halo
    const halo = ctx.createRadialGradient(cx, cy, R * 0.94, cx, cy, R * 1.15);
    halo.addColorStop(0, 'rgba(245, 196, 81, 0.30)');
    halo.addColorStop(0.45, 'rgba(180, 125, 28, 0.11)');
    halo.addColorStop(1, 'rgba(1, 2, 5, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2);
    ctx.fill();

    // Delicate tilted 23.4° polar axis rod visible when zoomed out (luxury desk-globe touch)
    if (this.view.zoom < 1.9) {
      const axisAlpha = clamp((1.9 - this.view.zoom) / 0.78, 0, 1) * 0.32;
      const axisLen = R * 1.11;
      const axX = axisLen * TILT_SIN;
      const axY = -axisLen * TILT_COS;
      ctx.save();
      ctx.strokeStyle = `rgba(245, 196, 81, ${axisAlpha})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx + axX, cy + axY);
      ctx.lineTo(cx - axX, cy - axY);
      ctx.stroke();
      ctx.restore();
    }

    // Matte obsidian black 3D sphere body
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    const sphereGrad = ctx.createRadialGradient(cx - R * 0.34, cy - R * 0.30, R * 0.06, cx, cy, R * 1.05);
    sphereGrad.addColorStop(0, '#0d1220');
    sphereGrad.addColorStop(0.50, '#04060c');
    sphereGrad.addColorStop(1, '#010204');
    ctx.fillStyle = sphereGrad;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // Apply real 23.4° axial tilt to graticule and country boundaries
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(EARTH_TILT_RAD);

    const lat0 = this.view.lat * DEG;
    const lng0 = this.view.lng * DEG;
    const sinLat0 = Math.sin(lat0);
    const cosLat0 = Math.cos(lat0);
    const sinLng0 = Math.sin(lng0);
    const cosLng0 = Math.cos(lng0);

    // Subtle golden latitude/longitude graticule
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.075)';
    ctx.lineWidth = 0.8;
    for (let lat = -60; lat <= 60; lat += 30) {
      ctx.beginPath();
      const lr = lat * DEG;
      const sl = Math.sin(lr);
      const cl = Math.cos(lr);
      let drawing = false;
      for (let lng = -180; lng <= 180; lng += 5) {
        const dLng = lng * DEG - lng0;
        const zz = sinLat0 * sl + cosLat0 * cl * Math.cos(dLng);
        if (zz > 0) {
          const sx = cl * Math.sin(dLng) * R;
          const sy = -(cosLat0 * sl - sinLat0 * cl * Math.cos(dLng)) * R;
          if (!drawing) { ctx.moveTo(sx, sy); drawing = true; }
          else ctx.lineTo(sx, sy);
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
    }
    for (let lng = -180; lng < 180; lng += 30) {
      ctx.beginPath();
      const dLng = lng * DEG - lng0;
      const sinD = Math.sin(dLng);
      const cosD = Math.cos(dLng);
      let drawing = false;
      for (let lat = -85; lat <= 85; lat += 5) {
        const lr = lat * DEG;
        const sl = Math.sin(lr);
        const cl = Math.cos(lr);
        const zz = sinLat0 * sl + cosLat0 * cl * cosD;
        if (zz > 0) {
          const sx = cl * sinD * R;
          const sy = -(cosLat0 * sl - sinLat0 * cl * cosD) * R;
          if (!drawing) { ctx.moveTo(sx, sy); drawing = true; }
          else ctx.lineTo(sx, sy);
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
    }

    // Crisp HiDPI vector country polygons (matte black + razor-sharp golden borders)
    const borderW = clamp(0.75 + Math.log2(this.view.zoom + 1) * 0.14, 0.75, 1.38);
    for (let pi = 0; pi < this.polys.length; pi++) {
      const poly = this.polys[pi];
      ctx.beginPath();
      for (let ri = 0; ri < poly.rings.length; ri++) {
        const pts = poly.rings[ri];
        let drawing = false;
        for (let i = 0; i < pts.length; i += 3) {
          const vx = pts[i];
          const vy = pts[i + 1];
          const vz = pts[i + 2];
          const rx = vx * cosLng0 - vz * sinLng0;
          const rz1 = vx * sinLng0 + vz * cosLng0;
          const zz = sinLat0 * vy + cosLat0 * rz1;
          if (zz > -0.025) {
            const sx = rx * R;
            const sy = -(cosLat0 * vy - sinLat0 * rz1) * R;
            if (!drawing) { ctx.moveTo(sx, sy); drawing = true; }
            else ctx.lineTo(sx, sy);
          } else {
            drawing = false;
          }
        }
      }
      ctx.fillStyle = poly.isIndia ? 'rgba(34, 27, 15, 0.96)' : '#0c0f16';
      ctx.fill('evenodd');
      ctx.strokeStyle = poly.isIndia ? 'rgba(245, 196, 81, 0.96)' : 'rgba(245, 196, 81, 0.74)';
      ctx.lineWidth = poly.isIndia ? borderW * 1.32 : borderW;
      ctx.stroke();
    }
    ctx.restore();

    // Subtle specular rim on the obsidian sphere edge
    const rim = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R);
    rim.addColorStop(0, 'rgba(245, 196, 81, 0)');
    rim.addColorStop(1, 'rgba(245, 196, 81, 0.22)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Small, crisp constant screen-space dots rotated cleanly with Earth's 23.4° axial tilt
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};
    this.screenDots = [];
    for (let i = 0; i < this.visiblePoints.length; i++) {
      const pt = this.visiblePoints[i];
      const rx = pt.vx * cosLng0 - pt.vz * sinLng0;
      const rz1 = pt.vx * sinLng0 + pt.vz * cosLng0;
      const zz = sinLat0 * pt.vy + cosLat0 * rz1;
      if (zz <= 0.05) continue;

      const dx0 = rx * R;
      const dy0 = -(cosLat0 * pt.vy - sinLat0 * rz1) * R;
      const sx = cx + dx0 * TILT_COS - dy0 * TILT_SIN;
      const sy = cy + dx0 * TILT_SIN + dy0 * TILT_COS;
      if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;

      const prop = pt.prop;
      const isOwned = Boolean(ownedMap[prop.id]);
      const color = this._getPinColorHex(prop, isOwned);
      const isHover = i === this.hoveredIdx;
      // FIXED CSS pixel size — NEVER increases or decreases when zooming!
      const sizePx = this._getPinBaseSizePx(prop, isOwned) + (isHover ? 4 : 0);
      const drawSize = sizePx * 1.65;
      const sprite = this._getDotSprite(color, isHover);

      const limbAlpha = clamp((zz - 0.05) / 0.18, 0, 1);
      ctx.globalAlpha = limbAlpha;
      ctx.drawImage(sprite, sx - drawSize * 0.5, sy - drawSize * 0.5, drawSize, drawSize);
      this.screenDots.push({ idx: i, x: sx, y: sy });
    }
    ctx.globalAlpha = 1;
  }

  updateMarkers() {
    if (!this.allPoints.length) return;
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};

    let countRare = 0;
    let countVip = 0;
    let countOwned = 0;

    // Draw order: Standard first, then VIP, then Rare, then Owned on top (never hidden!)
    const filtered = this.allPoints.filter((pt) => {
      const isOwned = Boolean(ownedMap[pt.prop.id]);
      if (isOwned) countOwned++;
      if (pt.prop.tier === 'rare') countRare++;
      if (pt.prop.tier === 'vip') countVip++;

      if (this.filter === 'rare') return pt.prop.tier === 'rare';
      if (this.filter === 'vip') return pt.prop.tier === 'vip';
      if (this.filter === 'owned') return isOwned;
      return true;
    }).sort((a, b) => {
      const rank = (pt) => {
        if (ownedMap[pt.prop.id]) return 3;
        if (pt.prop.tier === 'rare') return 2;
        if (pt.prop.tier === 'vip') return 1;
        return 0;
      };
      return rank(a) - rank(b);
    });

    this.visiblePoints = filtered;
    if (this.countEl) {
      this.countEl.textContent = this.filter === 'all'
        ? `${filtered.length} properties · ${countRare} Rare · ${countVip} VIP · ${countOwned} owned`
        : `${filtered.length} ${this.filter} shown`;
    }
    this.requestRender();
  }

  _setHovered(idx) {
    if (idx === this.hoveredIdx) return;
    this.hoveredIdx = idx;
    this.requestRender();
  }

  _pickMarker(clientX, clientY, isTouch) {
    if (!this.canvas || !this.screenDots.length) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const threshold = isTouch ? 20 : 13;
    const threshSq = threshold * threshold;
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};

    let bestIdx = -1;
    let bestScore = Infinity;

    for (let k = 0; k < this.screenDots.length; k++) {
      const d = this.screenDots[k];
      const dx = d.x - px;
      const dy = d.y - py;
      const distSq = dx * dx + dy * dy;
      if (distSq > threshSq) continue;

      const prop = this.visiblePoints[d.idx].prop;
      const isOwned = Boolean(ownedMap[prop.id]);
      const bonus = isOwned ? -3.0 : prop.tier === 'rare' ? -2.2 : prop.tier === 'vip' ? -1.4 : 0;
      const score = distSq + bonus * 4.0;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = d.idx;
      }
    }
    return bestIdx;
  }

  _handleHover(e) {
    const now = performance.now();
    if (now - this.lastHoverCheck < 35) return;
    this.lastHoverCheck = now;

    const idx = this._pickMarker(e.clientX, e.clientY, false);
    this._setHovered(idx);
    if (idx >= 0) {
      if (this.canvas) this.canvas.style.cursor = 'pointer';
      this._showTooltip(this.visiblePoints[idx].prop, e.clientX, e.clientY);
    } else {
      if (this.canvas) this.canvas.style.cursor = 'grab';
      this._hideTooltip();
    }
  }

  _handleTap(e) {
    const isTouch = e.pointerType === 'touch';
    const idx = this._pickMarker(e.clientX, e.clientY, isTouch);
    if (idx >= 0 && this.visiblePoints[idx]) {
      const prop = this.visiblePoints[idx].prop;
      this._setHovered(idx);
      this._hideTooltip();
      if (typeof this.onSelectProperty === 'function') {
        this.onSelectProperty(prop.id);
      }
    }
  }

  _showTooltip(prop, clientX, clientY) {
    if (!this.tooltipEl || !this.stageEl) return;
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};
    const isOwned = Boolean(ownedMap[prop.id]);
    const color = this._getPinColorHex(prop, isOwned);
    const tierText = isOwned ? 'Owned' : prop.tier === 'rare' ? 'Rare' : prop.tier === 'vip' ? 'VIP' : 'Standard';
    const priceText = this.formatPrice ? this.formatPrice(prop) : '';

    this.tooltipEl.innerHTML = `
      <div class="re-globe-tt-head">
        <span class="re-globe-dot" style="background:${color};"></span>
        <strong>${escapeHtml(prop.name)}</strong>
      </div>
      <div class="re-globe-tt-meta tabular">
        <span>${escapeHtml(prop.city)}, ${escapeHtml(prop.country)}</span>
        <span>·</span>
        <span style="color:${color};font-weight:700;">${tierText}</span>
        ${priceText ? `<span>·</span><span>${escapeHtml(priceText)}</span>` : ''}
      </div>
      <div class="re-globe-tt-hint">Tap to open full card</div>
    `;

    const rect = this.stageEl.getBoundingClientRect();
    let left = clientX - rect.left + 14;
    let top = clientY - rect.top - 12;
    this.tooltipEl.classList.remove('hidden');
    const tw = this.tooltipEl.offsetWidth || 210;
    const th = this.tooltipEl.offsetHeight || 64;
    if (left + tw > rect.width - 12) left = Math.max(12, clientX - rect.left - tw - 14);
    if (top + th > rect.height - 12) top = Math.max(12, rect.height - th - 12);
    if (top < 12) top = 12;
    this.tooltipEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  _hideTooltip() {
    if (this.tooltipEl) this.tooltipEl.classList.add('hidden');
  }

  _flyToPreset(presetId, instant = false, restartAuto = false) {
    const preset = CAMERA_PRESETS.find((p) => p.id === presetId) || CAMERA_PRESETS[0];
    this.activePreset = preset.id;
    this.mountEl.querySelectorAll('[data-globe-preset]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-globe-preset') === preset.id);
    });

    this.target = { lat: preset.lat, lng: preset.lng, zoom: preset.zoom };
    if (instant) {
      this.view = { lat: preset.lat, lng: preset.lng, zoom: preset.zoom };
      this.isFlying = false;
      if (restartAuto) this.autoRotate = true;
    } else {
      this.isFlying = true;
      this.autoRotate = false;
      this.restartAutoAfterFly = restartAuto;
    }
    this._startAnimLoop();
  }

  _zoomBy(multiplier) {
    this.isFlying = false;
    this._stopAutoRotate();
    const z = clamp(this.view.zoom * multiplier, MIN_ZOOM, MAX_ZOOM);
    this.view.zoom = z;
    this.target.zoom = z;
    this.requestRender();
  }

  _setFullscreen(enable, fromNativeExit = false) {
    if (!this.stageEl) return;
    this.isFullscreen = Boolean(enable);
    this.stageEl.classList.toggle('is-fullscreen', this.isFullscreen);

    if (this.isFullscreen) {
      this.prevBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      if (this.stageEl.requestFullscreen && !document.fullscreenElement) {
        try {
          const p = this.stageEl.requestFullscreen();
          this._enteredNativeFs = true;
          if (p && typeof p.catch === 'function') p.catch(() => { this._enteredNativeFs = false; });
        } catch (_) {
          this._enteredNativeFs = false;
        }
      }
    } else {
      document.body.style.overflow = this.prevBodyOverflow || '';
      if (!fromNativeExit && document.fullscreenElement === this.stageEl && document.exitFullscreen) {
        try {
          const p = document.exitFullscreen();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
      this._enteredNativeFs = false;
    }

    if (this.fullscreenBtn) {
      this.fullscreenBtn.textContent = this.isFullscreen ? '✕' : '⤢';
      this.fullscreenBtn.title = this.isFullscreen ? 'Exit full screen' : 'Full screen';
      this.fullscreenBtn.setAttribute('aria-label', this.isFullscreen ? 'Exit full screen' : 'Full screen');
      this.fullscreenBtn.classList.toggle('is-active', this.isFullscreen);
    }

    setTimeout(() => this._handleResize(), 40);
    setTimeout(() => this._handleResize(), 160);
  }

  _bindUiEvents() {
    this.mountEl.querySelectorAll('[data-globe-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = btn.getAttribute('data-globe-filter') || 'all';
        this.mountEl.querySelectorAll('[data-globe-filter]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-globe-filter') === this.filter);
        });
        this._setHovered(-1);
        this._hideTooltip();
        this.updateMarkers();
      });
    });

    this.mountEl.querySelectorAll('[data-globe-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._flyToPreset(btn.getAttribute('data-globe-preset'), false, false);
      });
    });

    const zoomIn = this.mountEl.querySelector('#re-globe-zoom-in');
    const zoomOut = this.mountEl.querySelector('#re-globe-zoom-out');
    const resetBtn = this.mountEl.querySelector('#re-globe-reset-btn');

    if (zoomIn) zoomIn.addEventListener('click', () => this._zoomBy(1.38));
    if (zoomOut) zoomOut.addEventListener('click', () => this._zoomBy(0.72));
    if (resetBtn) resetBtn.addEventListener('click', () => this._flyToPreset('world', false, true));
    if (this.fullscreenBtn) {
      this.fullscreenBtn.addEventListener('click', () => this._setFullscreen(!this.isFullscreen));
    }

    if (this.dockToggleBtn) {
      this.dockToggleBtn.addEventListener('click', () => {
        this.dockOpen = !this.dockOpen;
        this.dockWrapEl.classList.toggle('is-collapsed', !this.dockOpen);
        this.dockToggleBtn.setAttribute('aria-expanded', String(this.dockOpen));
        this.dockToggleLabel.textContent = this.dockOpen ? '▾ Controls' : '▴ Controls';
      });
    }
  }

  _handleResize() {
    if (this.disposed || !this.canvasMountEl || !this.canvas) return;
    const w = Math.max(260, this.canvasMountEl.clientWidth);
    const h = Math.max(320, this.canvasMountEl.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.size = { w, h, dpr };
    this.requestRender();
  }

  _startAnimLoop() {
    if (this.disposed || this.renderQueued) return;
    this.lastFrameTime = performance.now();
    this.requestRender();
  }

  requestRender() {
    if (this.disposed || this.renderQueued) return;
    this.renderQueued = true;
    this.frameId = requestAnimationFrame((now) => {
      this.renderQueued = false;
      if (this.disposed) return;

      const dt = clamp((now - (this.lastFrameTime || now)) / 1000, 0, 0.05);
      this.lastFrameTime = now;

      if (this.isFlying) {
        let dLng = this.target.lng - this.view.lng;
        while (dLng > 180) dLng -= 360;
        while (dLng < -180) dLng += 360;
        const dLat = this.target.lat - this.view.lat;
        const dZoom = this.target.zoom - this.view.zoom;
        this.view.lng = wrapLng(this.view.lng + dLng * 0.18);
        this.view.lat += dLat * 0.18;
        this.view.zoom += dZoom * 0.18;
        if (Math.abs(dLng) < 0.12 && Math.abs(dLat) < 0.12 && Math.abs(dZoom) < 0.01) {
          this.view = { ...this.target };
          this.isFlying = false;
          if (this.restartAutoAfterFly) {
            this.autoRotate = true;
            this.restartAutoAfterFly = false;
          }
        }
      } else if (this.autoRotate && !this.dragging) {
        // Gentle real-Earth eastward spin until user moves/zooms the globe
        this.view.lng = wrapLng(this.view.lng - AUTO_ROTATE_DPS * dt);
        this.target.lng = this.view.lng;
      }

      this._render();
      if (this.isFlying || this.autoRotate) {
        this.requestRender();
      }
    });
  }

  dispose() {
    this.disposed = true;
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
    this._hideTooltip();

    if (this.isFullscreen) {
      document.body.style.overflow = this.prevBodyOverflow || '';
      if (document.fullscreenElement === this.stageEl && document.exitFullscreen) {
        try {
          const p = document.exitFullscreen();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
      this.isFullscreen = false;
    }

    if (this._onResize) window.removeEventListener('resize', this._onResize);
    if (this._onKeyDown) window.removeEventListener('keydown', this._onKeyDown);
    if (this._onFsChange) document.removeEventListener('fullscreenchange', this._onFsChange);
    if (this.resizeObs) {
      this.resizeObs.disconnect();
      this.resizeObs = null;
    }
    if (this.canvas) {
      const c = this.canvas;
      if (this._onPointerDown) c.removeEventListener('pointerdown', this._onPointerDown);
      if (this._onPointerMove) c.removeEventListener('pointermove', this._onPointerMove);
      if (this._onPointerUp) c.removeEventListener('pointerup', this._onPointerUp);
      if (this._onPointerCancel) c.removeEventListener('pointercancel', this._onPointerCancel);
      if (this._onPointerLeave) c.removeEventListener('pointerleave', this._onPointerLeave);
      if (this._onWheel) c.removeEventListener('wheel', this._onWheel);
      if (c.parentNode) c.parentNode.removeChild(c);
      this.canvas = null;
      this.ctx = null;
    }
    this.dotSprites.clear();
  }
}

let activeInstance = null;

function mount(mountEl, options) {
  unmount();
  if (!mountEl) return null;
  activeInstance = new GlobeController(mountEl, options || {});
  return activeInstance;
}

function refresh() {
  if (activeInstance && !activeInstance.disposed) {
    activeInstance.updateMarkers();
  }
}

function unmount() {
  if (activeInstance) {
    activeInstance.dispose();
    activeInstance = null;
  }
}

globalThis.DTGlobe = {
  mount,
  refresh,
  unmount
};

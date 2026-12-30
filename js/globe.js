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

// Earth axial tilt (-23.4° counter-clockwise = North Pole tilted cleanly to the LEFT)
const REST_TILT_RAD = -23.4 * DEG;
const REST_LAT = 18;
const MAX_TILT_RAD = 58 * DEG;
const AUTO_ROTATE_DPS = 2.8;
const RETURN_DELAY_MS = 900;

// Exact tier colors synced with Real Estate cards & legend swatches
const TIER_COLORS = {
  rare: '#fbbf24',     // Amber Gold
  vip: '#a78bfa',      // Royal Violet
  owned: '#34d399',    // Emerald Green
  standard: '#38bdf8'  // Sky Blue
};

// Crisp, clear constant screen-space dot sizes (CSS px — NEVER scale on zoom!)
const DOT_SIZES_PX = {
  owned: 8.6,
  rare: 8.0,
  vip: 7.4,
  standard: 6.0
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
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let count = 0;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      if (!ring || ring.length < 3) continue;
      const pts = new Float32Array(ring.length * 3);
      for (let i = 0; i < ring.length; i++) {
        const lng = ring[i][0] * DEG;
        const lat = ring[i][1] * DEG;
        const cl = Math.cos(lat);
        const x = cl * Math.sin(lng);
        const y = Math.sin(lat);
        const z = cl * Math.cos(lng);
        pts[i * 3] = x;
        pts[i * 3 + 1] = y;
        pts[i * 3 + 2] = z;
        sumX += x;
        sumY += y;
        sumZ += z;
        count++;
      }
      projRings.push(pts);
    }
    if (!projRings.length || !count) return;

    // Bounding-sphere normal + safe culling threshold (spherical triangle inequality)
    const mag = Math.hypot(sumX, sumY, sumZ);
    let cx = 0;
    let cy = 0;
    let cz = 1;
    let cullThreshold = -2; // -2 disables culling (always check)
    if (mag > 0.001) {
      cx = sumX / mag;
      cy = sumY / mag;
      cz = sumZ / mag;
      let minDot = 1;
      for (let r = 0; r < projRings.length; r++) {
        const pts = projRings[r];
        for (let i = 0; i < pts.length; i += 3) {
          const d = pts[i] * cx + pts[i + 1] * cy + pts[i + 2] * cz;
          if (d < minDot) minDot = d;
        }
      }
      const maxAng = Math.acos(clamp(minDot, -1, 1));
      if (maxAng < Math.PI * 0.5 - 0.08) {
        cullThreshold = -Math.sin(maxAng + 0.05);
      }
    }
    polys.push({ rings: projRings, isIndia, cx, cy, cz, cullThreshold });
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

// Exactly ONE dot per unique location coordinate (no overlapping clusters!)
function buildPropertyPoints(slots, locations) {
  const byCoord = new Map();
  for (const p of slots) {
    const key = `${p.city}|${p.country}`;
    const coords = locations[key];
    if (!coords) continue;
    const [baseLat, baseLng] = coords;
    const coordKey = `${baseLat.toFixed(3)},${baseLng.toFixed(3)}`;
    if (!byCoord.has(coordKey)) {
      byCoord.set(coordKey, {
        coordKey,
        city: p.city,
        country: p.country,
        lat: baseLat,
        lng: baseLng,
        props: []
      });
    }
    byCoord.get(coordKey).props.push(p);
  }

  const rankTier = (x) => (x.tier === 'rare' ? 0 : x.tier === 'vip' ? 1 : 2);
  const points = [];
  for (const loc of byCoord.values()) {
    loc.props.sort((a, b) => rankTier(a) - rankTier(b) || a.slot - b.slot);
    const latR = loc.lat * DEG;
    const lngR = loc.lng * DEG;
    const cl = Math.cos(latR);
    points.push({
      coordKey: loc.coordKey,
      city: loc.city,
      country: loc.country,
      lat: loc.lat,
      lng: loc.lng,
      vx: cl * Math.sin(lngR),
      vy: Math.sin(latR),
      vz: cl * Math.cos(lngR),
      props: loc.props,
      // Active slice & lead property updated in updateMarkers()
      activeProps: loc.props,
      prop: loc.props[0],
      hasOwned: false
    });
  }
  return points;
}

class GlobeController {
  constructor(mountEl, options) {
    this.mountEl = mountEl;
    this.app = options.app;
    this.onSelectProperty = options.onSelectProperty;
    this.onSelectLocation = options.onSelectLocation;
    this.getOwnedMap = options.getOwnedMap;
    this.formatPrice = options.formatPrice;
    this.initialFilter = options.initialFilter || 'all';

    this.disposed = false;
    this.filter = this.initialFilter;
    this.dockOpen = true;
    this.activePreset = 'world';
    this.isFullscreen = false;
    this.isFlying = false;
    this.isReturning = false;
    this.returnTimer = 0;
    this.autoRotate = true;
    this.restartAutoAfterFly = false;
    this.lastFrameTime = 0;
    this.tiltRad = REST_TILT_RAD;

    this.hoveredIdx = -1;
    this.allPoints = [];
    this.visiblePoints = [];
    this.screenDots = [];
    this.dotSprites = new Map();
    this.polys = [];
    this.gradCacheKey = '';
    this.gradCache = null;

    // Start showing India & Asia tilted to the left, gently spinning
    this.view = { lat: REST_LAT, lng: 76, zoom: INITIAL_ZOOM };
    this.target = { lat: REST_LAT, lng: 76, zoom: INITIAL_ZOOM };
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

  _cancelReturn() {
    if (this.returnTimer) {
      clearTimeout(this.returnTimer);
      this.returnTimer = 0;
    }
    this.isReturning = false;
  }

  _scheduleReturn(delayMs = RETURN_DELAY_MS) {
    this._cancelReturn();
    this.returnTimer = setTimeout(() => {
      this.returnTimer = 0;
      if (this.disposed || this.dragging || this.pointers.size > 0) return;
      this.isFlying = false;
      this.isReturning = true;
      this._startAnimLoop();
    }, delayMs);
  }

  _stopAutoRotate() {
    this._cancelReturn();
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
      this._cancelReturn();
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
        const prevX = this.lastPt.x;
        const prevY = this.lastPt.y;
        this.lastPt.x = e.clientX;
        this.lastPt.y = e.clientY;

        const tiltCos = Math.cos(this.tiltRad);
        const tiltSin = Math.sin(this.tiltRad);
        // Un-rotate drag vector by current axis tilt so dragging tracks the tilted globe naturally!
        const udx = dx * tiltCos + dy * tiltSin;
        const udy = -dx * tiltSin + dy * tiltCos;

        // Exact 1:1 pixel-locked orthographic surface sensitivity at EVERY zoom level!
        const R = Math.max(80, Math.min(this.size.w, this.size.h) * BASE_SPHERE_FACTOR * this.view.zoom);
        const degPerPx = RAD_TO_DEG / R;
        const cosLat = Math.max(0.30, Math.cos(this.view.lat * DEG));
        this.view.lng = wrapLng(this.view.lng - (udx * degPerPx) / cosLat);
        this.view.lat = clamp(this.view.lat + udy * degPerPx, -82, 82);

        // Physically twist/lean the polar axis itself as the user moves the Earth
        const rect = canvas.getBoundingClientRect();
        const rdx = prevX - (rect.left + this.size.w * 0.5);
        const rdy = prevY - (rect.top + this.size.h * 0.5);
        const twistRad = (rdx * dy - rdy * dx) / (R * R * 1.15 + rdx * rdx + rdy * rdy);
        this.tiltRad = clamp(this.tiltRad + twistRad * 1.35 + (dx / Math.max(120, R)) * 0.16, -MAX_TILT_RAD, MAX_TILT_RAD);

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
      if (wasTap) {
        this._handleTap(e);
      } else {
        this._scheduleReturn(RETURN_DELAY_MS);
      }
    };

    this._onPointerCancel = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) {
        this.dragging = false;
        this.pinchStartDist = 0;
        this._scheduleReturn(RETURN_DELAY_MS);
      }
    };

    this._onPointerLeave = () => {
      if (this.pointers.size === 0) {
        if (this.dragging && this.pointerMoved) {
          this._scheduleReturn(RETURN_DELAY_MS);
        }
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
      this._scheduleReturn(1400);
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

  // Ultra-crisp, low-glow dot sprite with dark hairline rim for maximum clarity
  _getDotSprite(color, isHover) {
    const key = `${color}_${isHover ? 1 : 0}`;
    if (this.dotSprites.has(key)) return this.dotSprites.get(key);

    const S = 64;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const gctx = c.getContext('2d');
    const mid = S * 0.5;

    // Soft, restrained tight micro-glow (no big fuzzy halo)
    const glowR = mid * (isHover ? 0.82 : 0.72);
    const dg = gctx.createRadialGradient(mid, mid, mid * 0.40, mid, mid, glowR);
    dg.addColorStop(0, `${color}${isHover ? '38' : '24'}`);
    dg.addColorStop(1, `${color}00`);
    gctx.fillStyle = dg;
    gctx.beginPath();
    gctx.arc(mid, mid, glowR, 0, Math.PI * 2);
    gctx.fill();

    // Dark hairline border so the dot stays razor-sharp over gold borders & lines
    gctx.fillStyle = 'rgba(4, 6, 12, 0.85)';
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.51, 0, Math.PI * 2);
    gctx.fill();

    // Crisp solid jewel disc
    gctx.fillStyle = color;
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.44, 0, Math.PI * 2);
    gctx.fill();

    // Subtle sharp inner highlight
    gctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.14, 0, Math.PI * 2);
    gctx.fill();

    if (isHover) {
      gctx.strokeStyle = '#ffffff';
      gctx.lineWidth = 2.6;
      gctx.beginPath();
      gctx.arc(mid, mid, mid * 0.78, 0, Math.PI * 2);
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

    // Cache radial gradients per canvas size & sphere radius
    const gradKey = `${w}|${h}|${R.toFixed(1)}`;
    if (this.gradCacheKey !== gradKey || !this.gradCache) {
      const halo = ctx.createRadialGradient(cx, cy, R * 0.94, cx, cy, R * 1.15);
      halo.addColorStop(0, 'rgba(245, 196, 81, 0.30)');
      halo.addColorStop(0.45, 'rgba(180, 125, 28, 0.11)');
      halo.addColorStop(1, 'rgba(1, 2, 5, 0)');

      const sphereGrad = ctx.createRadialGradient(cx - R * 0.34, cy - R * 0.30, R * 0.06, cx, cy, R * 1.05);
      sphereGrad.addColorStop(0, '#0d1220');
      sphereGrad.addColorStop(0.50, '#04060c');
      sphereGrad.addColorStop(1, '#010204');

      const rim = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R);
      rim.addColorStop(0, 'rgba(245, 196, 81, 0)');
      rim.addColorStop(1, 'rgba(245, 196, 81, 0.22)');

      this.gradCacheKey = gradKey;
      this.gradCache = { halo, sphereGrad, rim };
    }

    // Subtle golden outer limb halo
    ctx.fillStyle = this.gradCache.halo;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2);
    ctx.fill();

    const lat0 = this.view.lat * DEG;
    const lng0 = this.view.lng * DEG;
    const sinLat0 = Math.sin(lat0);
    const cosLat0 = Math.cos(lat0);
    const sinLng0 = Math.sin(lng0);
    const cosLng0 = Math.cos(lng0);
    const tiltCos = Math.cos(this.tiltRad);
    const tiltSin = Math.sin(this.tiltRad);

    // Real 3D polar axis endpoints (North = +Y, South = -Y) projected with current lat & tilt
    const axisAlpha = this.view.zoom < 2.6
      ? clamp((2.6 - this.view.zoom) / 0.9, 0, 1) * 0.42
      : 0;
    const drawAxisPole = (sign, frontPass) => {
      if (axisAlpha <= 0.01) return;
      const poleZ = sign * sinLat0;
      const isFront = poleZ > 0;
      if (isFront !== frontPass) return;

      const pyUnit = -sign * cosLat0;
      const rStart = R * 1.0;
      const rEnd = R * 1.16;
      const x0 = cx - (pyUnit * rStart) * tiltSin;
      const y0 = cy + (pyUnit * rStart) * tiltCos;
      const x1 = cx - (pyUnit * rEnd) * tiltSin;
      const y1 = cy + (pyUnit * rEnd) * tiltCos;

      ctx.save();
      ctx.strokeStyle = isFront
        ? `rgba(245, 196, 81, ${Math.min(0.72, axisAlpha * 1.45)})`
        : `rgba(245, 196, 81, ${axisAlpha * 0.85})`;
      ctx.lineWidth = isFront ? 1.5 : 1.1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      // Surface pole anchor dot when facing camera
      if (isFront) {
        ctx.fillStyle = `rgba(245, 196, 81, ${Math.min(0.85, axisAlpha * 1.6)})`;
        ctx.beginPath();
        ctx.arc(x0, y0, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Finial tip dot (North slightly larger than South)
      ctx.fillStyle = `rgba(245, 196, 81, ${Math.min(0.9, axisAlpha * (sign > 0 ? 1.8 : 1.25))})`;
      ctx.beginPath();
      ctx.arc(x1, y1, sign > 0 ? 2.6 : 2.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Draw far-side polar axis segment behind the Earth sphere
    drawAxisPole(1, false);
    drawAxisPole(-1, false);

    // Matte obsidian black 3D sphere body
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = this.gradCache.sphereGrad;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // Apply live axial tilt (defaults to -23.4° LEFT) to graticule & country borders
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.tiltRad);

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
    const minSegSq = this.view.zoom < 4.5 ? 0.85 : 0;
    for (let pi = 0; pi < this.polys.length; pi++) {
      const poly = this.polys[pi];
      // Fast O(1) back-face polygon skip
      if (poly.cullThreshold > -1.5) {
        const crz1 = poly.cx * sinLng0 + poly.cz * cosLng0;
        const czz = sinLat0 * poly.cy + cosLat0 * crz1;
        if (czz < poly.cullThreshold) continue;
      }

      ctx.beginPath();
      let hasDraw = false;
      for (let ri = 0; ri < poly.rings.length; ri++) {
        const pts = poly.rings[ri];
        const lastIdx = pts.length - 3;
        let drawing = false;
        let lastX = 0;
        let lastY = 0;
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
            if (!drawing) {
              ctx.moveTo(sx, sy);
              drawing = true;
              hasDraw = true;
              lastX = sx;
              lastY = sy;
            } else {
              const dx = sx - lastX;
              const dy = sy - lastY;
              if (minSegSq === 0 || i === lastIdx || dx * dx + dy * dy >= minSegSq) {
                ctx.lineTo(sx, sy);
                lastX = sx;
                lastY = sy;
              }
            }
          } else {
            drawing = false;
          }
        }
      }
      if (!hasDraw) continue;
      ctx.fillStyle = poly.isIndia ? 'rgba(34, 27, 15, 0.96)' : '#0c0f16';
      ctx.fill('evenodd');
      ctx.strokeStyle = poly.isIndia ? 'rgba(245, 196, 81, 0.96)' : 'rgba(245, 196, 81, 0.74)';
      ctx.lineWidth = poly.isIndia ? borderW * 1.32 : borderW;
      ctx.stroke();
    }
    ctx.restore();

    // Subtle specular rim on the obsidian sphere edge
    ctx.fillStyle = this.gradCache.rim;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Draw near-side polar axis pin in front of the sphere so it physically moves with the Earth
    drawAxisPole(1, true);
    drawAxisPole(-1, true);

    // Small, crisp constant screen-space dots rotated cleanly with the live axial tilt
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
      const sx = cx + dx0 * tiltCos - dy0 * tiltSin;
      const sy = cy + dx0 * tiltSin + dy0 * tiltCos;
      if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;

      const prop = pt.prop;
      const isOwned = Boolean(pt.hasOwned);
      const color = this._getPinColorHex(prop, isOwned);
      const isHover = i === this.hoveredIdx;
      // FIXED CSS pixel size — NEVER increases or decreases when zooming!
      const sizePx = this._getPinBaseSizePx(prop, isOwned) + (isHover ? 3.2 : 0);
      const drawSize = sizePx * 1.48;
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

    let totalProps = 0;
    let totalRare = 0;
    let totalVip = 0;
    let totalOwned = 0;

    const visible = [];
    for (let i = 0; i < this.allPoints.length; i++) {
      const loc = this.allPoints[i];
      const matched = [];
      for (let j = 0; j < loc.props.length; j++) {
        const p = loc.props[j];
        const isOwned = Boolean(ownedMap[p.id]);
        totalProps++;
        if (isOwned) totalOwned++;
        if (p.tier === 'rare') totalRare++;
        if (p.tier === 'vip') totalVip++;

        if (this.filter === 'rare' && p.tier !== 'rare') continue;
        if (this.filter === 'vip' && p.tier !== 'vip') continue;
        if (this.filter === 'owned' && !isOwned) continue;
        matched.push(p);
      }
      if (!matched.length) continue;

      // Sort: Owned first, then Rare, then VIP, then Standard, then slot
      matched.sort((a, b) => {
        const rank = (p) => (ownedMap[p.id] ? 0 : p.tier === 'rare' ? 1 : p.tier === 'vip' ? 2 : 3);
        return rank(a) - rank(b) || a.slot - b.slot;
      });
      loc.activeProps = matched;
      loc.prop = matched[0];
      loc.hasOwned = Boolean(ownedMap[matched[0].id]);
      visible.push(loc);
    }

    // Draw order: Standard first, then VIP, then Rare, then Owned on top (never hidden!)
    visible.sort((a, b) => {
      const rank = (loc) => {
        if (loc.hasOwned) return 3;
        if (loc.prop.tier === 'rare') return 2;
        if (loc.prop.tier === 'vip') return 1;
        return 0;
      };
      return rank(a) - rank(b);
    });

    this.visiblePoints = visible;
    if (this.countEl) {
      if (this.filter === 'all') {
        this.countEl.textContent = `${visible.length} cities · ${totalProps} properties · ${totalOwned} owned`;
      } else {
        const matchedCount = visible.reduce((sum, loc) => sum + loc.activeProps.length, 0);
        this.countEl.textContent = `${visible.length} cities · ${matchedCount} ${this.filter}`;
      }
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

      const pt = this.visiblePoints[d.idx];
      const isOwned = Boolean(pt.hasOwned);
      const bonus = isOwned ? -3.0 : pt.prop.tier === 'rare' ? -2.2 : pt.prop.tier === 'vip' ? -1.4 : 0;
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
      this._showTooltip(this.visiblePoints[idx], e.clientX, e.clientY);
    } else {
      if (this.canvas) this.canvas.style.cursor = 'grab';
      this._hideTooltip();
    }
  }

  _handleTap(e) {
    const isTouch = e.pointerType === 'touch';
    const idx = this._pickMarker(e.clientX, e.clientY, isTouch);
    if (idx >= 0 && this.visiblePoints[idx]) {
      const loc = this.visiblePoints[idx];
      const list = loc.activeProps || [loc.prop];
      this._setHovered(idx);
      this._hideTooltip();
      if (list.length > 1 && typeof this.onSelectLocation === 'function') {
        this.onSelectLocation({ city: loc.city, country: loc.country, props: list });
      } else if (typeof this.onSelectProperty === 'function' && list[0]) {
        this.onSelectProperty(list[0].id);
      }
    }
  }

  _showTooltip(loc, clientX, clientY) {
    if (!this.tooltipEl || !this.stageEl) return;
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};
    const list = loc.activeProps || [loc.prop];
    const lead = loc.prop;
    const isOwned = Boolean(loc.hasOwned);
    const color = this._getPinColorHex(lead, isOwned);

    if (list.length > 1) {
      let cRare = 0;
      let cVip = 0;
      let cOwned = 0;
      for (let i = 0; i < list.length; i++) {
        if (ownedMap[list[i].id]) cOwned++;
        if (list[i].tier === 'rare') cRare++;
        else if (list[i].tier === 'vip') cVip++;
      }
      const parts = [];
      if (cRare) parts.push(`${cRare} Rare`);
      if (cVip) parts.push(`${cVip} VIP`);
      if (cOwned) parts.push(`${cOwned} Owned`);
      const summary = parts.length ? parts.join(' · ') : `${list.length} properties`;

      this.tooltipEl.innerHTML = `
        <div class="re-globe-tt-head">
          <span class="re-globe-dot" style="background:${color};"></span>
          <strong>${escapeHtml(loc.city)}, ${escapeHtml(loc.country)}</strong>
        </div>
        <div class="re-globe-tt-meta tabular">
          <span>${list.length} properties</span>
          <span>·</span>
          <span style="color:${color};font-weight:700;">${escapeHtml(summary)}</span>
        </div>
        <div class="re-globe-tt-hint">Tap to browse properties</div>
      `;
    } else {
      const tierText = isOwned ? 'Owned' : lead.tier === 'rare' ? 'Rare' : lead.tier === 'vip' ? 'VIP' : 'Standard';
      const priceText = this.formatPrice ? this.formatPrice(lead) : '';

      this.tooltipEl.innerHTML = `
        <div class="re-globe-tt-head">
          <span class="re-globe-dot" style="background:${color};"></span>
          <strong>${escapeHtml(lead.name)}</strong>
        </div>
        <div class="re-globe-tt-meta tabular">
          <span>${escapeHtml(loc.city)}, ${escapeHtml(loc.country)}</span>
          <span>·</span>
          <span style="color:${color};font-weight:700;">${tierText}</span>
          ${priceText ? `<span>·</span><span>${escapeHtml(priceText)}</span>` : ''}
        </div>
        <div class="re-globe-tt-hint">Tap to open full card</div>
      `;
    }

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
    this._cancelReturn();
    const preset = CAMERA_PRESETS.find((p) => p.id === presetId) || CAMERA_PRESETS[0];
    this.activePreset = preset.id;
    this.mountEl.querySelectorAll('[data-globe-preset]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-globe-preset') === preset.id);
    });

    this.target = { lat: preset.lat, lng: preset.lng, zoom: preset.zoom };
    if (instant) {
      this.view = { lat: preset.lat, lng: preset.lng, zoom: preset.zoom };
      this.tiltRad = REST_TILT_RAD;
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
        const dTilt = REST_TILT_RAD - this.tiltRad;
        this.view.lng = wrapLng(this.view.lng + dLng * 0.18);
        this.view.lat += dLat * 0.18;
        this.view.zoom += dZoom * 0.18;
        this.tiltRad += dTilt * 0.18;
        if (Math.abs(dLng) < 0.12 && Math.abs(dLat) < 0.12 && Math.abs(dZoom) < 0.01 && Math.abs(dTilt) < 0.002) {
          this.view = { ...this.target };
          this.tiltRad = REST_TILT_RAD;
          this.isFlying = false;
          if (this.restartAutoAfterFly) {
            this.autoRotate = true;
            this.restartAutoAfterFly = false;
          }
        }
      } else if (this.isReturning && !this.dragging) {
        // Smoothly glide axis & latitude back to left-tilted resting pose, then resume rotation
        const ease = Math.min(1, dt * 6.5);
        const dTilt = REST_TILT_RAD - this.tiltRad;
        const dLat = REST_LAT - this.view.lat;
        this.tiltRad += dTilt * ease;
        this.view.lat += dLat * ease;
        this.target.lat = this.view.lat;
        if (Math.abs(dTilt) < 0.0025 && Math.abs(dLat) < 0.15) {
          this.tiltRad = REST_TILT_RAD;
          this.view.lat = REST_LAT;
          this.target.lat = REST_LAT;
          this.isReturning = false;
          this.autoRotate = true;
        }
      } else if (this.autoRotate && !this.dragging) {
        // Gentle real-Earth eastward spin on left-tilted axis
        this.view.lng = wrapLng(this.view.lng - AUTO_ROTATE_DPS * dt);
        this.target.lng = this.view.lng;
      }

      if (!document.hidden) {
        this._render();
      }
      if (this.isFlying || this.isReturning || this.autoRotate) {
        this.requestRender();
      }
    });
  }

  dispose() {
    this.disposed = true;
    this._cancelReturn();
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
    this.gradCache = null;
    this.gradCacheKey = '';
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

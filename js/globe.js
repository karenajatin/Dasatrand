/* ==========================================================================
   DASATREND — Black & Gold HD 3D Earth Globe (Three.js + Real HD GeoJSON)
   • Matte obsidian black Earth + crisp metallic gold 3D vector boundaries
   • Constant screen-space pixel-size glowing dots (NEVER grow when zooming!)
   • Exact Rare (#fbbf24) / VIP (#a78bfa) / Owned (#34d399) / Std (#38bdf8)
   • Exact pixel-distance picking -> opens full Real Estate property modal
   ========================================================================== */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const EARTH_RADIUS = 2.0;
const BORDER_RADIUS = 2.0012;
const DOT_RADIUS = 2.0020;
const ATMO_INNER_RADIUS = 2.022;
const ATMO_OUTER_RADIUS = 2.18;
const MIN_CAM_DIST = 2.12;
const MAX_CAM_DIST = 7.2;
const DEFAULT_CAM_DIST = 4.95;

// Exact tier colors synced with Real Estate cards & legend swatches
const TIER_COLORS = {
  rare: '#fbbf24',     // Amber Gold (matches .re-swatch.rare / .re-tier-tag.rare)
  vip: '#a78bfa',      // Royal Violet (matches .re-swatch.vip / .re-tier-tag.vip)
  owned: '#34d399',    // Emerald Green (matches --green-400)
  standard: '#38bdf8'  // Sky Blue (matches .re-swatch.india / --blue-400)
};

// Small, razor-sharp constant screen-space dot sizes (CSS px — never scale on zoom!)
const DOT_SIZES_PX = {
  owned: 11.5,
  rare: 10.5,
  vip: 9.5,
  standard: 7.5
};

const CAMERA_PRESETS = [
  { id: 'world', label: 'World', lat: 20, lng: 35, dist: 4.95 },
  { id: 'india', label: 'India', lat: 21.5, lng: 78.5, dist: 2.86 },
  { id: 'mideast', label: 'Dubai', lat: 25.2, lng: 54.0, dist: 2.66 },
  { id: 'europe', label: 'Europe', lat: 47.0, lng: 10.0, dist: 2.88 },
  { id: 'usa', label: 'USA', lat: 37.5, lng: -97.0, dist: 3.08 },
  { id: 'asia', label: 'Asia', lat: 22.0, lng: 118.0, dist: 3.12 }
];

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

// Reusable scratch math objects (zero GC pressure)
const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _color = new THREE.Color();
const _sphCurrent = new THREE.Spherical();
const _sphTarget = new THREE.Spherical();

const dataCache = {
  worldGeo: null,
  locations: null,
  promise: null
};

const glCache = {
  isSoftwareGl: null,
  webglUnavailable: false
};

// NEVER create throwaway WebGL contexts or call WEBGL_lose_context.loseContext(),
// because Chromium blocks WebGL creation for the page ("Web page caused context loss").
function detectSoftwareGlFromContext(gl) {
  if (glCache.isSoftwareGl !== null) return glCache.isSoftwareGl;
  try {
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    glCache.isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return glCache.isSoftwareGl;
  } catch (_) {
    return false;
  }
}

function createSafeWebGLRenderer() {
  if (glCache.webglUnavailable) return null;
  const testCanvas = document.createElement('canvas');
  const wantAA = glCache.isSoftwareGl !== true;
  const attrs = { antialias: wantAA, alpha: false, depth: true, stencil: false, failIfMajorPerformanceCaveat: false, powerPreference: 'default' };
  let probeGl = null;
  try {
    probeGl = testCanvas.getContext('webgl2', attrs) || testCanvas.getContext('webgl', attrs);
  } catch (_) {
    probeGl = null;
  }
  if (!probeGl || (typeof probeGl.isContextLost === 'function' && probeGl.isContextLost())) {
    glCache.webglUnavailable = true;
    return null;
  }

  // Reuse the EXACT same canvas & context for Three.js so zero extra WebGL contexts are created!
  const isSoft = detectSoftwareGlFromContext(probeGl);
  try {
    const renderer = new THREE.WebGLRenderer({
      canvas: testCanvas,
      context: probeGl,
      antialias: !isSoft,
      alpha: false
    });
    const activeGl = renderer.getContext();
    if (!activeGl || (typeof activeGl.isContextLost === 'function' && activeGl.isContextLost())) {
      renderer.dispose();
      glCache.webglUnavailable = true;
      return null;
    }
    return { renderer, isSoftwareGl: isSoft };
  } catch (_) {
    glCache.webglUnavailable = true;
    return null;
  }
}

// Exact Three.js r188 SphereGeometry UV-to-XYZ mapping (East=right, West=left, North=up)
function latLngToVec3(lat, lng, radius, out = new THREE.Vector3()) {
  const phi = (lng + 180) * (Math.PI / 180);
  const theta = (90 - lat) * (Math.PI / 180);
  const sinTheta = Math.sin(theta);
  out.set(
    -radius * sinTheta * Math.cos(phi),
    radius * Math.cos(theta),
    radius * sinTheta * Math.sin(phi)
  );
  return out;
}

function loadGeoJsonData() {
  if (dataCache.worldGeo && dataCache.locations) {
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
      return dataCache;
    }).catch((err) => {
      dataCache.promise = null;
      throw err;
    });
  }
  return dataCache.promise;
}

function traceRing(ctx, ring, w, h) {
  if (!ring || ring.length < 2) return;
  let prevLng = ring[0][0];
  ctx.moveTo(((prevLng + 180) / 360) * w, ((90 - ring[0][1]) / 180) * h);
  for (let i = 1; i < ring.length; i++) {
    const lng = ring[i][0];
    const lat = ring[i][1];
    const x = ((lng + 180) / 360) * w;
    const y = ((90 - lat) / 180) * h;
    if (Math.abs(lng - prevLng) > 180) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
    prevLng = lng;
  }
}

function traceFeature(ctx, geom, w, h) {
  if (!geom) return;
  if (geom.type === 'Polygon') {
    for (const ring of geom.coordinates) traceRing(ctx, ring, w, h);
  } else if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates) {
      for (const ring of poly) traceRing(ctx, ring, w, h);
    }
  }
}

// Crisp obsidian-black Earth + metallic gold boundary texture (VRAM-safe; 3D vector lines stay razor sharp!)
function createBlackGoldTextures(worldGeo, maxAnisotropy) {
  const W = 2048;
  const H = 1024;
  const lwScale = 0.72;

  // --- Albedo Canvas ---
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = W;
  albedoCanvas.height = H;
  const ctx = albedoCanvas.getContext('2d');

  // Deep obsidian black oceans
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, H);
  oceanGrad.addColorStop(0.00, '#040509');
  oceanGrad.addColorStop(0.25, '#020306');
  oceanGrad.addColorStop(0.50, '#030408');
  oceanGrad.addColorStop(0.75, '#020306');
  oceanGrad.addColorStop(1.00, '#05060b');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, W, H);

  // Ultra-subtle golden latitude/longitude graticule lines
  ctx.save();
  ctx.lineWidth = 1.0 * lwScale;
  ctx.strokeStyle = 'rgba(212, 162, 76, 0.065)';
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = ((90 - lat) / 180) * H;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  for (let lng = -165; lng <= 180; lng += 15) {
    const x = ((lng + 180) / 360) * W;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(245, 196, 81, 0.13)';
  ctx.beginPath();
  ctx.moveTo(0, H * 0.5);
  ctx.lineTo(W, H * 0.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W * 0.5, 0);
  ctx.lineTo(W * 0.5, H);
  ctx.stroke();
  ctx.restore();

  // Soft warm gold coastal ambient rim on oceans
  ctx.save();
  ctx.beginPath();
  for (const f of worldGeo.features) traceFeature(ctx, f.geometry, W, H);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(217, 155, 42, 0.14)';
  ctx.lineWidth = 12 * lwScale;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(245, 196, 81, 0.22)';
  ctx.lineWidth = 4.5 * lwScale;
  ctx.stroke();
  ctx.restore();

  // Sleek matte charcoal-black continents (subtle relief contrast vs glossy black oceans)
  ctx.save();
  ctx.beginPath();
  for (const f of worldGeo.features) traceFeature(ctx, f.geometry, W, H);
  ctx.fillStyle = '#0d1017';
  ctx.fill('evenodd');

  // Very subtle warm bronze elevation sheen on India
  for (const f of worldGeo.features) {
    if (f.id === '356' || (f.properties && f.properties.n === 'India')) {
      ctx.beginPath();
      traceFeature(ctx, f.geometry, W, H);
      ctx.fillStyle = 'rgba(245, 196, 81, 0.065)';
      ctx.fill('evenodd');
      break;
    }
  }

  // Crisp metallic gold borders baked into the HD texture
  ctx.beginPath();
  for (const f of worldGeo.features) traceFeature(ctx, f.geometry, W, H);
  ctx.strokeStyle = 'rgba(245, 196, 81, 0.62)';
  ctx.lineWidth = 1.6 * lwScale;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  const albedoTex = new THREE.CanvasTexture(albedoCanvas);
  albedoTex.colorSpace = THREE.SRGBColorSpace;
  albedoTex.anisotropy = maxAnisotropy;
  albedoTex.wrapS = THREE.RepeatWrapping;
  albedoTex.wrapT = THREE.ClampToEdgeWrapping;
  albedoTex.generateMipmaps = true;
  albedoTex.minFilter = THREE.LinearMipmapLinearFilter;
  albedoTex.magFilter = THREE.LinearFilter;
  albedoTex.needsUpdate = true;

  // --- Roughness Mask (linear, compact 1024×512): satin obsidian water vs matte black continents ---
  const RW = 1024;
  const RH = 512;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = RW;
  roughCanvas.height = RH;
  const rctx = roughCanvas.getContext('2d');
  rctx.fillStyle = 'rgb(92, 92, 92)';
  rctx.fillRect(0, 0, RW, RH);
  rctx.beginPath();
  for (const f of worldGeo.features) traceFeature(rctx, f.geometry, RW, RH);
  rctx.fillStyle = 'rgb(232, 232, 232)';
  rctx.fill('evenodd');

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.colorSpace = THREE.NoColorSpace;
  roughTex.anisotropy = maxAnisotropy;
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.ClampToEdgeWrapping;
  roughTex.needsUpdate = true;

  return { albedoTex, roughTex };
}

function createStarSpriteTexture() {
  const S = 32;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(253,230,138,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Infinitely crisp 3D golden vector country border lines from HD world-geo.json
function buildGoldenBorderLines(worldGeo, radius) {
  const positions = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  const pushRing = (ring) => {
    if (!ring || ring.length < 2) return;
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      if (Math.abs(a[0] - b[0]) > 180) continue;
      latLngToVec3(a[1], a[0], radius, pA);
      latLngToVec3(b[1], b[0], radius, pB);
      positions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
    }
  };

  for (const f of worldGeo.features) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') {
      for (const ring of g.coordinates) pushRing(ring);
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) {
        for (const ring of poly) pushRing(ring);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xf5c451,
    transparent: true,
    opacity: 0.90,
    depthWrite: false
  });
  return new THREE.LineSegments(geo, mat);
}

// Spreads properties sharing the exact same city cleanly in a tiny golden-angle cluster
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
    const cosLat = Math.max(0.25, Math.cos((baseLat * Math.PI) / 180));
    const n = list.length;

    const sorted = list.slice().sort((a, b) => {
      const rank = (x) => (x.tier === 'rare' ? 0 : x.tier === 'vip' ? 1 : 2);
      return rank(a) - rank(b) || a.slot - b.slot;
    });

    for (let i = 0; i < n; i++) {
      let lat = baseLat;
      let lng = baseLng;
      if (n > 1) {
        // Tight city-scale cluster (~2–11 km) so dots NEVER drift into oceans or wrong cities!
        const ringRadiusDeg = i === 0 ? 0 : (0.022 + Math.sqrt(i) * 0.026);
        const angle = i * GOLDEN_ANGLE;
        lat = Math.max(-84, Math.min(84, baseLat + Math.sin(angle) * ringRadiusDeg));
        lng = baseLng + (Math.cos(angle) * ringRadiusDeg) / cosLat;
        if (lng > 180) lng -= 360;
        if (lng < -180) lng += 360;
      }
      const pos = latLngToVec3(lat, lng, DOT_RADIUS, new THREE.Vector3());
      const normal = pos.clone().normalize();
      points.push({ prop: sorted[i], lat, lng, pos, normal });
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
    this.use2DFallback = false;
    this.isSoftwareGl = false;
    this.filter = this.initialFilter;
    this.dockOpen = true;
    this.frameId = 0;
    this.renderBusy = false;
    this.renderDirty = false;
    this.lastHoverRaycast = 0;
    this.lastTime = performance.now();
    this.activePreset = 'india';
    this.isFlying = false;
    this.flyTargetPos = new THREE.Vector3();
    this.hoveredIdx = -1;
    this.visiblePoints = [];
    this.allPoints = [];
    this.pointerDownPos = { x: 0, y: 0 };
    this.pointerMoved = false;
    this.dotPoints = null;
    this.dotMat = null;

    this._buildShell();
    this._init();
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
            <button type="button" class="re-globe-icon-btn" id="re-globe-expand-btn" aria-label="Toggle tall view" title="Expand">⤢</button>
          </div>
        </div>

        <div class="re-globe-legend" aria-label="Map color key">
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.rare};box-shadow:0 0 6px ${TIER_COLORS.rare};"></i>Rare</span>
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.vip};box-shadow:0 0 6px ${TIER_COLORS.vip};"></i>VIP</span>
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.owned};box-shadow:0 0 6px ${TIER_COLORS.owned};"></i>Owned</span>
          <span class="re-globe-leg-item"><i class="re-globe-dot" style="background:${TIER_COLORS.standard};box-shadow:0 0 6px ${TIER_COLORS.standard};"></i>Std</span>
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
  }

  async _init() {
    try {
      const { worldGeo, locations } = await loadGeoJsonData();
      if (this.disposed) return;

      this.worldGeo = worldGeo;
      const slots = (globalThis.DTRealEstateData && globalThis.DTRealEstateData.ALL_SLOTS) || [];
      this.allPoints = buildPropertyPoints(slots, locations);

      const glSetup = createSafeWebGLRenderer();
      if (glSetup && glSetup.renderer) {
        try {
          this.renderer = glSetup.renderer;
          this.isSoftwareGl = glSetup.isSoftwareGl;
          this._setupScene(worldGeo);
        } catch (glErr) {
          this._teardownWebGL();
          glCache.webglUnavailable = true;
          this.use2DFallback = true;
          this._setupCanvas2DFallback(worldGeo);
        }
      } else {
        this.use2DFallback = true;
        this._setupCanvas2DFallback(worldGeo);
      }

      this._bindUiEvents();
      this.updateMarkers();

      if (this.loadingEl) this.loadingEl.classList.add('hidden');
      this._flyToPreset('india', true);
      if (this.use2DFallback) {
        this._render2DFallback();
      } else if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
      this._startLoop();
    } catch (err) {
      if (this.disposed) return;
      if (this.loadingEl) {
        this.loadingEl.innerHTML = `<span style="color:#fb7185;">Could not load 3D Earth map data.</span>`;
      }
      console.error('Globe init error:', err);
    }
  }

  _switchTo2DFallbackLive() {
    if (this.disposed || this.use2DFallback || !this.worldGeo) return;
    this._stopLoop();
    this._teardownWebGL();
    glCache.webglUnavailable = true;
    this.use2DFallback = true;
    this._setupCanvas2DFallback(this.worldGeo);
    this.updateMarkers();
    this._flyToPreset(this.activePreset || 'india', true);
    this._render2DFallback();
  }

  _setupScene(worldGeo) {
    const w = Math.max(280, this.canvasMountEl.clientWidth || 800);
    const h = Math.max(360, this.canvasMountEl.clientHeight || 560);
    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x010205, 1);
    this.canvasMountEl.appendChild(this.renderer.domElement);

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.backgroundColor = '#010205';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';

    this._onContextLost = (e) => {
      e.preventDefault();
      this._switchTo2DFallbackLive();
    };
    this._onContextRestored = () => { this.requestRender(); };
    canvas.addEventListener('webglcontextlost', this._onContextLost);
    canvas.addEventListener('webglcontextrestored', this._onContextRestored);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x010205);

    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.04, 100);
    latLngToVec3(21.5, 78.5, 2.86, this.camera.position);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.enableRotate = true;
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = MIN_CAM_DIST;
    this.controls.maxDistance = MAX_CAM_DIST;
    this.controls.zoomSpeed = 0.85;
    this.controls.rotateSpeed = 0.55;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI - 0.12;
    this.controls.target.set(0, 0, 0);

    this.controls.addEventListener('start', () => {
      this.isFlying = false;
      canvas.style.cursor = 'grabbing';
    });
    this.controls.addEventListener('end', () => {
      canvas.style.cursor = this.hoveredIdx >= 0 ? 'pointer' : 'grab';
    });
    this.controls.addEventListener('change', () => {
      this._syncCameraSensitivity();
      this.requestRender();
    });
    this._syncCameraSensitivity();

    // Refined warm-gold key + cool subtle shadow rim lighting
    const hemi = new THREE.HemisphereLight(0xfef3c7, 0x05070e, 0.55);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1cc, 1.85);
    keyLight.position.set(-5.8, 3.8, 5.4);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xf5c451, 1.05);
    rimLight.position.set(5.2, -1.8, -5.0);
    this.scene.add(rimLight);

    // Subtle deep-space dust stars (kept restrained so black & gold Earth stays dominant)
    this._buildStarfield();

    // Crisp 2048×1024 obsidian black + gold Earth sphere (with razor-sharp 3D vector borders on top)
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    const { albedoTex, roughTex } = createBlackGoldTextures(worldGeo, maxAniso);
    this.earthTextures = [albedoTex, roughTex];

    const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 96, 64);
    const earthMat = new THREE.MeshStandardMaterial({
      map: albedoTex,
      roughnessMap: roughTex,
      roughness: 0.92,
      metalness: 0.16
    });
    this.earthMesh = new THREE.Mesh(earthGeo, earthMat);
    this.scene.add(this.earthMesh);

    // Razor-sharp 3D metallic gold vector borders (stays crisp at max zoom!)
    this.borderLines = buildGoldenBorderLines(worldGeo, BORDER_RADIUS);
    this.borderLines.renderOrder = 2;
    this.scene.add(this.borderLines);

    // Subtle warm brushed-gold Fresnel rim separating black Earth from pitch-black space
    const innerAtmoGeo = new THREE.SphereGeometry(ATMO_INNER_RADIUS, 96, 64);
    const innerAtmoMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        glowColor: { value: new THREE.Color(0xd4a24c) }
      },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 glowColor;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float fresnel = pow(1.0 - max(0.0, dot(vNormalW, vViewDir)), 4.2);
          gl_FragColor = vec4(glowColor, fresnel * 0.34);
        }
      `
    });
    this.innerAtmo = new THREE.Mesh(innerAtmoGeo, innerAtmoMat);
    this.innerAtmo.renderOrder = 3;
    this.scene.add(this.innerAtmo);

    // Smoothly feathered golden-amber outer limb halo (zero hard outer edge)
    const outerAtmoGeo = new THREE.SphereGeometry(ATMO_OUTER_RADIUS, 96, 64);
    const outerAtmoMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        outerCol: { value: new THREE.Color(0x926015) },
        innerCol: { value: new THREE.Color(0xf5c451) }
      },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 outerCol;
        uniform vec3 innerCol;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float intensity = pow(clamp(dot(-vNormalW, vViewDir) * 0.94, 0.0, 1.0), 4.2);
          vec3 col = mix(outerCol, innerCol, clamp(intensity * 1.4, 0.0, 1.0));
          gl_FragColor = vec4(col, intensity * 0.52);
        }
      `
    });
    this.outerAtmo = new THREE.Mesh(outerAtmoGeo, outerAtmoMat);
    this.outerAtmo.renderOrder = 0;
    this.scene.add(this.outerAtmo);

    // Constant screen-space pixel-size glowing jewel dots (GPU ShaderMaterial)
    this._buildConstantSizeDotLayer(dpr);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this._onResize = () => this._handleResize();
    window.addEventListener('resize', this._onResize);
    if ('ResizeObserver' in window) {
      this.resizeObs = new ResizeObserver(() => this._handleResize());
      this.resizeObs.observe(this.canvasMountEl);
    }

    this._onPointerDown = (e) => {
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
      this.pointerMoved = false;
    };
    this._onPointerMove = (e) => {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (dx * dx + dy * dy > 49) this.pointerMoved = true;
      if (e.pointerType === 'mouse' && !this.pointerMoved) {
        this._handleHover(e);
      }
    };
    this._onPointerUp = (e) => {
      if (this.pointerMoved) return;
      this._handleTap(e);
    };
    this._onPointerLeave = () => {
      this._setHovered(-1);
      this._hideTooltip();
    };
    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointerleave', this._onPointerLeave);
  }

  _buildStarfield() {
    const count = 1400;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    let seed = 9187;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const palette = [
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xffffff),
      new THREE.Color(0xdbeafe)
    ];

    for (let i = 0; i < count; i++) {
      const u = rand();
      const v = rand();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = 26 + rand() * 34;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const c = palette[Math.floor(rand() * palette.length)];
      const bright = 0.25 + rand() * 0.45;
      colors[i * 3] = c.r * bright;
      colors[i * 3 + 1] = c.g * bright;
      colors[i * 3 + 2] = c.b * bright;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.starTex = createStarSpriteTexture();
    const mat = new THREE.PointsMaterial({
      size: 0.14,
      map: this.starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.stars = new THREE.Points(geo, mat);
    this.scene.add(this.stars);
  }

  _buildConstantSizeDotLayer(dpr) {
    const geo = new THREE.BufferGeometry();
    this.dotMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uPixelRatio: { value: dpr }
      },
      vertexShader: `
        attribute vec3 aNormal;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aHover;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vFacing;
        varying float vHover;

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vec3 wn = normalize(mat3(modelMatrix) * aNormal);
          vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
          vFacing = dot(wn, viewDir);
          vColor = aColor;
          vHover = aHover;

          gl_Position = projectionMatrix * viewMatrix * worldPos;
          // Constant screen-space size — NEVER enlarges or shrinks when zooming!
          float px = aSize + (aHover * 5.0);
          gl_PointSize = px * uPixelRatio;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vFacing;
        varying float vHover;

        void main() {
          // Hide back-side dots cleanly behind Earth horizon
          if (vFacing < 0.06) discard;
          float limbFade = smoothstep(0.06, 0.24, vFacing);

          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv) * 2.0; // 0 = center, 1 = point edge
          if (d > 1.0) discard;

          // Layer 1: Soft outer luminous aura
          float halo = exp(-d * d * 5.2) * (0.48 + vHover * 0.30);

          // Layer 2: Crisp jewel disc with sharp anti-aliased edge
          float disc = 1.0 - smoothstep(0.36, 0.54, d);

          // Layer 3: Subtle bright ring highlight around the dot
          float ringEdge = smoothstep(0.46, 0.58, d) * (1.0 - smoothstep(0.58, 0.72, d));
          float hoverRing = smoothstep(0.72, 0.84, d) * (1.0 - smoothstep(0.84, 0.96, d)) * vHover;

          // Layer 4: Pin-sharp luminous center core so dots pop sharply on black & gold
          float core = 1.0 - smoothstep(0.0, 0.28, d);

          vec3 coreColor = mix(vColor, vec3(1.0), 0.72);
          vec3 rgb = vColor * (halo + disc * 1.15 + ringEdge * 0.75)
                   + coreColor * core * 0.95
                   + vec3(1.0) * hoverRing * 0.95;

          float alpha = clamp(halo + disc * 0.98 + ringEdge * 0.65 + hoverRing * 0.95, 0.0, 1.0) * limbFade;
          gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), alpha);
          #include <colorspace_fragment>
        }
      `
    });

    this.dotPoints = new THREE.Points(geo, this.dotMat);
    this.dotPoints.renderOrder = 6;
    this.dotPoints.frustumCulled = false;
    this.scene.add(this.dotPoints);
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

  // --- Interactive HD 2D Canvas Orthographic Globe Fallback (zero WebGL needed) ---
  _setupCanvas2DFallback(worldGeo) {
    const w = Math.max(280, this.canvasMountEl.clientWidth || 800);
    const h = Math.max(360, this.canvasMountEl.clientHeight || 560);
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

    this.c2dCanvas = canvas;
    this.c2dCtx = canvas.getContext('2d');
    this.c2dDotSprites = new Map();
    this.c2dSize = { w, h, dpr };
    this.c2dView = { lat: 21.5, lng: 78.5, zoom: 1.55 };
    this.c2dTarget = { lat: 21.5, lng: 78.5, zoom: 1.55 };
    this.c2dDragging = false;
    this.c2dLastPt = { x: 0, y: 0 };

    // Pre-generate faint deterministic starfield in normalized screen space
    this.c2dStars = [];
    let seed = 4219;
    const rand = () => { seed = (seed * 48271) % 2147483647; return (seed - 1) / 2147483646; };
    for (let i = 0; i < 220; i++) {
      this.c2dStars.push({ x: rand(), y: rand(), r: 0.4 + rand() * 1.1, a: 0.15 + rand() * 0.45 });
    }

    // Precompute 3D unit vectors for HD country borders so panning/zooming is silky smooth
    this.c2dPolys = [];
    const DEG = Math.PI / 180;
    const pushPoly = (rings, isIndia) => {
      const projRings = rings.map((ring) => {
        const pts = new Float32Array(ring.length * 3);
        for (let i = 0; i < ring.length; i++) {
          const lng = ring[i][0] * DEG;
          const lat = ring[i][1] * DEG;
          const cl = Math.cos(lat);
          pts[i * 3] = cl * Math.sin(lng);
          pts[i * 3 + 1] = Math.sin(lat);
          pts[i * 3 + 2] = cl * Math.cos(lng);
        }
        return pts;
      });
      this.c2dPolys.push({ rings: projRings, isIndia });
    };
    for (const f of worldGeo.features) {
      const isIndia = f.id === '356' || (f.properties && f.properties.n === 'India');
      const g = f.geometry;
      if (!g) continue;
      if (g.type === 'Polygon') pushPoly(g.coordinates, isIndia);
      else if (g.type === 'MultiPolygon') {
        for (const poly of g.coordinates) pushPoly(poly, isIndia);
      }
    }

    this._onResize = () => this._handleResize();
    window.addEventListener('resize', this._onResize);
    if ('ResizeObserver' in window) {
      this.resizeObs = new ResizeObserver(() => this._handleResize());
      this.resizeObs.observe(this.canvasMountEl);
    }

    this.c2dPointers = new Map();
    this.c2dPinchStartDist = 0;
    this.c2dPinchStartZoom = 1;

    this._onPointerDown = (e) => {
      this.isFlying = false;
      this.c2dPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
      if (this.c2dPointers.size === 2) {
        const pts = Array.from(this.c2dPointers.values());
        this.c2dPinchStartDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        this.c2dPinchStartZoom = this.c2dView.zoom;
        this.c2dDragging = false;
        this.pointerMoved = true;
        return;
      }
      this.c2dDragging = true;
      this.pointerMoved = false;
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
      this.c2dLastPt.x = e.clientX;
      this.c2dLastPt.y = e.clientY;
      canvas.style.cursor = 'grabbing';
    };
    this._onPointerMove = (e) => {
      if (this.c2dPointers.has(e.pointerId)) {
        this.c2dPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      // Smooth 2-finger pinch zoom on touch screens
      if (this.c2dPointers.size === 2 && this.c2dPinchStartDist > 0) {
        const pts = Array.from(this.c2dPointers.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const nextZoom = THREE.MathUtils.clamp(this.c2dPinchStartZoom * (dist / this.c2dPinchStartDist), 0.75, 10.0);
        this.c2dView.zoom = nextZoom;
        this.c2dTarget.zoom = nextZoom;
        this.requestRender();
        return;
      }
      const dxTotal = e.clientX - this.pointerDownPos.x;
      const dyTotal = e.clientY - this.pointerDownPos.y;
      if (this.c2dDragging && dxTotal * dxTotal + dyTotal * dyTotal > 25) {
        this.pointerMoved = true;
      }
      if (this.c2dDragging && this.pointerMoved) {
        const dx = e.clientX - this.c2dLastPt.x;
        const dy = e.clientY - this.c2dLastPt.y;
        this.c2dLastPt.x = e.clientX;
        this.c2dLastPt.y = e.clientY;
        // Exact 1:1 pixel-locked orthographic surface sensitivity at EVERY zoom level!
        const w = (this.c2dSize && this.c2dSize.w) || 800;
        const h = (this.c2dSize && this.c2dSize.h) || 560;
        const R = Math.max(80, Math.min(w, h) * 0.37 * this.c2dView.zoom);
        const degPerPx = 57.2957795 / R;
        const cosLat = Math.max(0.30, Math.cos((this.c2dView.lat * Math.PI) / 180));
        this.c2dView.lng = this._wrapLng(this.c2dView.lng - (dx * degPerPx) / cosLat);
        this.c2dView.lat = Math.max(-82, Math.min(82, this.c2dView.lat + dy * degPerPx));
        this.c2dTarget.lng = this.c2dView.lng;
        this.c2dTarget.lat = this.c2dView.lat;
        this.requestRender();
      } else if (e.pointerType === 'mouse' && !this.c2dDragging) {
        this._handleHover(e);
      }
    };
    this._onPointerUp = (e) => {
      this.c2dPointers.delete(e.pointerId);
      if (this.c2dPointers.size === 1) {
        const [rem] = this.c2dPointers.values();
        this.c2dLastPt.x = rem.x;
        this.c2dLastPt.y = rem.y;
        this.c2dDragging = true;
        return;
      }
      const wasTap = !this.pointerMoved;
      this.c2dDragging = false;
      this.c2dPinchStartDist = 0;
      canvas.style.cursor = this.hoveredIdx >= 0 ? 'pointer' : 'grab';
      if (wasTap) this._handleTap(e);
    };
    this._onPointerCancel = (e) => {
      this.c2dPointers.delete(e.pointerId);
      this.c2dDragging = false;
      this.c2dPinchStartDist = 0;
    };
    this._onPointerLeave = () => {
      if (this.c2dPointers.size === 0) {
        this.c2dDragging = false;
        this._setHovered(-1);
        this._hideTooltip();
      }
    };
    this._onWheel2D = (e) => {
      e.preventDefault();
      this.isFlying = false;
      // Smooth exponential wheel/trackpad zoom scaled calmly near high zoom
      const dy = THREE.MathUtils.clamp(e.deltaY, -140, 140);
      const factor = Math.exp(-dy * 0.0018);
      const z = THREE.MathUtils.clamp(this.c2dView.zoom * factor, 0.75, 10.0);
      this.c2dView.zoom = z;
      this.c2dTarget.zoom = z;
      this.requestRender();
    };

    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointercancel', this._onPointerCancel);
    canvas.addEventListener('pointerleave', this._onPointerLeave);
    canvas.addEventListener('wheel', this._onWheel2D, { passive: false });
  }

  _wrapLng(lng) {
    while (lng > 180) lng -= 360;
    while (lng < -180) lng += 360;
    return lng;
  }

  _project2D(latDeg, lngDeg, sinLat0, cosLat0, lng0Rad, cx, cy, R) {
    const DEG = Math.PI / 180;
    const lat = latDeg * DEG;
    const lng = lngDeg * DEG;
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    const dLng = lng - lng0Rad;
    const cd = Math.cos(dLng);
    const z = sinLat0 * sl + cosLat0 * cl * cd;
    if (z <= 0.04) return null;
    const x = cl * Math.sin(dLng);
    const y = cosLat0 * sl - sinLat0 * cl * cd;
    return { x: cx + x * R, y: cy - y * R, z };
  }

  _render2DFallback() {
    const ctx = this.c2dCtx;
    if (!ctx || !this.c2dSize) return;
    const { w, h, dpr } = this.c2dSize;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Deep obsidian space
    ctx.fillStyle = '#010205';
    ctx.fillRect(0, 0, w, h);

    // Faint stars
    for (let i = 0; i < this.c2dStars.length; i++) {
      const s = this.c2dStars[i];
      ctx.fillStyle = `rgba(254, 243, 199, ${s.a})`;
      ctx.fillRect(s.x * w, s.y * h, s.r, s.r);
    }

    const cx = w * 0.5;
    const cy = h * 0.5;
    const R = Math.min(w, h) * 0.37 * this.c2dView.zoom;

    // Soft feathered golden outer limb halo
    const halo = ctx.createRadialGradient(cx, cy, R * 0.94, cx, cy, R * 1.15);
    halo.addColorStop(0, 'rgba(245, 196, 81, 0.30)');
    halo.addColorStop(0.45, 'rgba(180, 125, 28, 0.12)');
    halo.addColorStop(1, 'rgba(1, 2, 5, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2);
    ctx.fill();

    // Matte obsidian black sphere body
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    const sphereGrad = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.32, R * 0.08, cx, cy, R);
    sphereGrad.addColorStop(0, '#0a0e18');
    sphereGrad.addColorStop(0.55, '#030408');
    sphereGrad.addColorStop(1, '#010204');
    ctx.fillStyle = sphereGrad;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    const DEG = Math.PI / 180;
    const lat0 = this.c2dView.lat * DEG;
    const lng0 = this.c2dView.lng * DEG;
    const sinLat0 = Math.sin(lat0);
    const cosLat0 = Math.cos(lat0);
    const sinLng0 = Math.sin(lng0);
    const cosLng0 = Math.cos(lng0);

    // Subtle golden latitude/longitude graticule
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.07)';
    ctx.lineWidth = 0.8;
    for (let lat = -60; lat <= 60; lat += 30) {
      ctx.beginPath();
      let started = false;
      for (let lng = -180; lng <= 180; lng += 6) {
        const p = this._project2D(lat, lng, sinLat0, cosLat0, lng0, cx, cy, R);
        if (p) {
          if (!started) { ctx.moveTo(p.x, p.y); started = true; }
          else ctx.lineTo(p.x, p.y);
        } else { started = false; }
      }
      ctx.stroke();
    }

    // HD countries (charcoal-black land + crisp metallic gold boundaries)
    for (let pi = 0; pi < this.c2dPolys.length; pi++) {
      const poly = this.c2dPolys[pi];
      ctx.beginPath();
      for (let ri = 0; ri < poly.rings.length; ri++) {
        const pts = poly.rings[ri];
        let drawing = false;
        for (let i = 0; i < pts.length; i += 3) {
          const vx = pts[i], vy = pts[i + 1], vz = pts[i + 2];
          // Rotate by -lng0 around Y, then by -lat0 around X
          const rx = vx * cosLng0 - vz * sinLng0;
          const rz1 = vx * sinLng0 + vz * cosLng0;
          const zz = sinLat0 * vy + cosLat0 * rz1;
          if (zz > -0.02) {
            const sx = cx + rx * R;
            const sy = cy - (cosLat0 * vy - sinLat0 * rz1) * R;
            if (!drawing) { ctx.moveTo(sx, sy); drawing = true; }
            else ctx.lineTo(sx, sy);
          } else {
            drawing = false;
          }
        }
      }
      ctx.fillStyle = poly.isIndia ? 'rgba(42, 34, 20, 0.96)' : '#0d1017';
      ctx.fill('evenodd');
      ctx.strokeStyle = poly.isIndia ? 'rgba(245, 196, 81, 0.95)' : 'rgba(245, 196, 81, 0.72)';
      ctx.lineWidth = poly.isIndia ? 1.25 : 0.85;
      ctx.stroke();
    }

    // Subtle rim highlight on black sphere edge
    const rim = ctx.createRadialGradient(cx, cy, R * 0.86, cx, cy, R);
    rim.addColorStop(0, 'rgba(245, 196, 81, 0)');
    rim.addColorStop(1, 'rgba(245, 196, 81, 0.22)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Constant screen-space pixel-size glowing jewel dots (cached sprites = blazing 60fps!)
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};
    this.c2dScreenDots = [];
    for (let i = 0; i < this.visiblePoints.length; i++) {
      const pt = this.visiblePoints[i];
      const p = this._project2D(pt.lat, pt.lng, sinLat0, cosLat0, lng0, cx, cy, R);
      if (!p) continue;
      const prop = pt.prop;
      const isOwned = Boolean(ownedMap[prop.id]);
      const color = this._getPinColorHex(prop, isOwned);
      const isHover = i === this.hoveredIdx;
      const sizePx = this._getPinBaseSizePx(prop, isOwned) + (isHover ? 5 : 0);
      const sprite = this._get2DDotSprite(color, isHover);
      const drawSize = sizePx * 2.2;

      this.c2dScreenDots.push({ idx: i, x: p.x, y: p.y });
      ctx.drawImage(sprite, p.x - drawSize * 0.5, p.y - drawSize * 0.5, drawSize, drawSize);
    }
  }

  _get2DDotSprite(color, isHover) {
    const key = `${color}_${isHover ? 1 : 0}`;
    if (this.c2dDotSprites && this.c2dDotSprites.has(key)) {
      return this.c2dDotSprites.get(key);
    }
    const S = 64;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const gctx = c.getContext('2d');
    const mid = S / 2;

    const dg = gctx.createRadialGradient(mid, mid, 0, mid, mid, mid * 0.92);
    dg.addColorStop(0, color);
    dg.addColorStop(0.42, `${color}88`);
    dg.addColorStop(1, `${color}00`);
    gctx.fillStyle = dg;
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.92, 0, Math.PI * 2);
    gctx.fill();

    gctx.fillStyle = color;
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.30, 0, Math.PI * 2);
    gctx.fill();

    gctx.fillStyle = 'rgba(255,255,255,0.92)';
    gctx.beginPath();
    gctx.arc(mid, mid, mid * 0.13, 0, Math.PI * 2);
    gctx.fill();

    if (isHover) {
      gctx.strokeStyle = '#ffffff';
      gctx.lineWidth = 3.2;
      gctx.beginPath();
      gctx.arc(mid, mid, mid * 0.56, 0, Math.PI * 2);
      gctx.stroke();
    }
    if (this.c2dDotSprites) this.c2dDotSprites.set(key, c);
    return c;
  }

  updateMarkers() {
    if (!this.allPoints.length) return;
    if (!this.use2DFallback && !this.dotPoints) return;
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};

    let countRare = 0;
    let countVip = 0;
    let countOwned = 0;

    // Sort draw order: Standard first, then VIP, then Rare, then Owned on top (never hidden!)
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
    const n = filtered.length;

    if (!this.use2DFallback) {
      const positions = new Float32Array(n * 3);
      const normals = new Float32Array(n * 3);
      const colors = new Float32Array(n * 3);
      const sizes = new Float32Array(n);
      const hovers = new Float32Array(n);

      for (let i = 0; i < n; i++) {
        const pt = filtered[i];
        const prop = pt.prop;
        const isOwned = Boolean(ownedMap[prop.id]);
        _color.set(this._getPinColorHex(prop, isOwned));

        positions[i * 3] = pt.pos.x;
        positions[i * 3 + 1] = pt.pos.y;
        positions[i * 3 + 2] = pt.pos.z;

        normals[i * 3] = pt.normal.x;
        normals[i * 3 + 1] = pt.normal.y;
        normals[i * 3 + 2] = pt.normal.z;

        colors[i * 3] = _color.r;
        colors[i * 3 + 1] = _color.g;
        colors[i * 3 + 2] = _color.b;

        sizes[i] = this._getPinBaseSizePx(prop, isOwned);
        hovers[i] = i === this.hoveredIdx ? 1.0 : 0.0;
      }

      const oldGeo = this.dotPoints.geometry;
      const newGeo = new THREE.BufferGeometry();
      newGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      newGeo.setAttribute('aNormal', new THREE.BufferAttribute(normals, 3));
      newGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      newGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      this.hoverAttr = new THREE.BufferAttribute(hovers, 1);
      newGeo.setAttribute('aHover', this.hoverAttr);
      newGeo.computeBoundingSphere();

      this.dotPoints.geometry = newGeo;
      if (oldGeo) oldGeo.dispose();
    }

    if (this.countEl) {
      const label = this.filter === 'all'
        ? `${n} properties · ${countRare} Rare · ${countVip} VIP · ${countOwned} owned`
        : `${n} ${this.filter} shown`;
      this.countEl.textContent = label;
    }

    this.requestRender();
  }

  _setHovered(idx) {
    if (idx === this.hoveredIdx) return;
    if (this.use2DFallback) {
      this.hoveredIdx = idx;
      this.requestRender();
      return;
    }
    if (this.hoverAttr) {
      if (this.hoveredIdx >= 0 && this.hoveredIdx < this.hoverAttr.count) {
        this.hoverAttr.setX(this.hoveredIdx, 0.0);
      }
      if (idx >= 0 && idx < this.hoverAttr.count) {
        this.hoverAttr.setX(idx, 1.0);
      }
      this.hoverAttr.needsUpdate = true;
      this.requestRender();
    }
    this.hoveredIdx = idx;
  }

  // Ultra-accurate constant screen-pixel picking (never misses small dots at any zoom!)
  _pickMarker(clientX, clientY, isTouch) {
    if (!this.visiblePoints.length) return -1;
    const ownedMap = (this.getOwnedMap && this.getOwnedMap()) || {};
    const threshold = isTouch ? 22 : 14;
    const threshSq = threshold * threshold;

    if (this.use2DFallback) {
      if (!this.c2dCanvas || !this.c2dScreenDots) return -1;
      const rect = this.c2dCanvas.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      let bestIdx = -1;
      let bestScore = Infinity;
      for (let k = 0; k < this.c2dScreenDots.length; k++) {
        const d = this.c2dScreenDots[k];
        const dx = d.x - px;
        const dy = d.y - py;
        const distSq = dx * dx + dy * dy;
        if (distSq > threshSq) continue;
        const prop = this.visiblePoints[d.idx].prop;
        const isOwned = Boolean(ownedMap[prop.id]);
        const bonus = isOwned ? -3.0 : prop.tier === 'rare' ? -2.2 : prop.tier === 'vip' ? -1.4 : 0;
        const score = distSq + bonus * 4.0;
        if (score < bestScore) { bestScore = score; bestIdx = d.idx; }
      }
      return bestIdx;
    }

    if (!this.camera || !this.renderer) return -1;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    _v3B.copy(this.camera.position).normalize();

    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < this.visiblePoints.length; i++) {
      const pt = this.visiblePoints[i];
      if (pt.normal.dot(_v3B) < 0.08) continue;

      _v3A.copy(pt.pos).project(this.camera);
      if (_v3A.z < -1 || _v3A.z > 1) continue;

      const sx = (_v3A.x * 0.5 + 0.5) * rect.width;
      const sy = (-_v3A.y * 0.5 + 0.5) * rect.height;
      const dx = sx - px;
      const dy = sy - py;
      const distSq = dx * dx + dy * dy;
      if (distSq > threshSq) continue;

      const isOwned = Boolean(ownedMap[pt.prop.id]);
      const bonus = isOwned ? -3.0 : pt.prop.tier === 'rare' ? -2.2 : pt.prop.tier === 'vip' ? -1.4 : 0;
      const score = distSq + bonus * 4.0;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _handleHover(e) {
    const now = performance.now();
    if (now - this.lastHoverRaycast < 35) return;
    this.lastHoverRaycast = now;

    const idx = this._pickMarker(e.clientX, e.clientY, false);
    this._setHovered(idx);
    const canvas = this.use2DFallback ? this.c2dCanvas : (this.renderer && this.renderer.domElement);
    if (idx >= 0) {
      if (canvas) canvas.style.cursor = 'pointer';
      this._showTooltip(this.visiblePoints[idx].prop, e.clientX, e.clientY);
    } else {
      if (canvas) canvas.style.cursor = 'grab';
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
        <span class="re-globe-dot" style="background:${color};box-shadow:0 0 6px ${color};"></span>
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

  _flyToPreset(presetId, instant = false) {
    const preset = CAMERA_PRESETS.find((p) => p.id === presetId) || CAMERA_PRESETS[0];
    this.activePreset = preset.id;
    this.mountEl.querySelectorAll('[data-globe-preset]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-globe-preset') === preset.id);
    });

    if (this.use2DFallback) {
      const targetZoom = THREE.MathUtils.clamp(DEFAULT_CAM_DIST / preset.dist, 0.85, 3.6);
      this.c2dTarget = { lat: preset.lat, lng: preset.lng, zoom: targetZoom };
      if (instant) {
        this.c2dView = { lat: preset.lat, lng: preset.lng, zoom: targetZoom };
        this.isFlying = false;
      } else {
        this.isFlying = true;
      }
      this.requestRender();
      return;
    }

    latLngToVec3(preset.lat, preset.lng, preset.dist, this.flyTargetPos);
    if (instant || this.isSoftwareGl) {
      this.isFlying = false;
      this.camera.position.copy(this.flyTargetPos);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
      this.requestRender();
    } else {
      this.isFlying = true;
      this.requestRender();
    }
  }

  _syncCameraSensitivity() {
    if (!this.camera || !this.controls) return;
    const dist = this.camera.position.length();
    const alt = Math.max(0.03, dist - EARTH_RADIUS);
    // Surface-locked angular sensitivity: dragging moves consistently across Earth at ALL zoom levels!
    this.controls.rotateSpeed = THREE.MathUtils.clamp(alt * 0.24, 0.022, 0.72);
    this.controls.zoomSpeed = THREE.MathUtils.clamp(0.20 + (alt / (MAX_CAM_DIST - EARTH_RADIUS)) * 0.72, 0.20, 0.90);
  }

  _zoomBy(factor) {
    if (this.use2DFallback) {
      this.isFlying = false;
      const z = THREE.MathUtils.clamp(this.c2dView.zoom / factor, 0.75, 10.0);
      this.c2dView.zoom = z;
      this.c2dTarget.zoom = z;
      this.requestRender();
      return;
    }
    if (!this.camera || !this.controls) return;
    this.isFlying = false;
    const dist = this.camera.position.length();
    const alt = Math.max(0.03, dist - EARTH_RADIUS);
    const nextAlt = THREE.MathUtils.clamp(
      alt * (factor < 1 ? 0.66 : 1.48),
      MIN_CAM_DIST - EARTH_RADIUS,
      MAX_CAM_DIST - EARTH_RADIUS
    );
    this.camera.position.setLength(EARTH_RADIUS + nextAlt);
    this._syncCameraSensitivity();
    this.controls.update();
    this.requestRender();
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
        this._flyToPreset(btn.getAttribute('data-globe-preset'));
      });
    });

    const zoomIn = this.mountEl.querySelector('#re-globe-zoom-in');
    const zoomOut = this.mountEl.querySelector('#re-globe-zoom-out');
    const resetBtn = this.mountEl.querySelector('#re-globe-reset-btn');
    const expandBtn = this.mountEl.querySelector('#re-globe-expand-btn');

    if (zoomIn) zoomIn.addEventListener('click', () => this._zoomBy(0.76));
    if (zoomOut) zoomOut.addEventListener('click', () => this._zoomBy(1.32));
    if (resetBtn) resetBtn.addEventListener('click', () => this._flyToPreset('world'));
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        this.stageEl.classList.toggle('is-expanded');
        expandBtn.textContent = this.stageEl.classList.contains('is-expanded') ? '⤡' : '⤢';
        setTimeout(() => this._handleResize(), 60);
      });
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
    if (this.disposed || !this.canvasMountEl) return;
    const w = Math.max(260, this.canvasMountEl.clientWidth);
    const h = Math.max(320, this.canvasMountEl.clientHeight);
    if (this.use2DFallback) {
      if (!this.c2dCanvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.c2dCanvas.width = Math.round(w * dpr);
      this.c2dCanvas.height = Math.round(h * dpr);
      this.c2dSize = { w, h, dpr };
      this.requestRender();
      return;
    }
    if (!this.renderer || !this.camera) return;
    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    if (this.dotMat) this.dotMat.uniforms.uPixelRatio.value = dpr;
    this.requestRender();
  }

  _afterDraw(cb) {
    const gl = this.renderer && this.renderer.getContext();
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  _stepScene(dt) {
    if (this.isFlying) {
      _sphCurrent.setFromVector3(this.camera.position);
      _sphTarget.setFromVector3(this.flyTargetPos);
      let dTheta = _sphTarget.theta - _sphCurrent.theta;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      const alpha = 1 - Math.exp(-5.8 * dt);
      _sphCurrent.radius = THREE.MathUtils.lerp(_sphCurrent.radius, _sphTarget.radius, alpha);
      _sphCurrent.phi = THREE.MathUtils.lerp(_sphCurrent.phi, _sphTarget.phi, alpha);
      _sphCurrent.theta += dTheta * alpha;
      this.camera.position.setFromSpherical(_sphCurrent);

      _v3C.copy(this.camera.position).sub(this.flyTargetPos);
      if (_v3C.lengthSq() < 0.0005) {
        this.camera.position.copy(this.flyTargetPos);
        this.isFlying = false;
      }
    }

    if (this.controls) {
      this.controls.update();
    }
  }

  requestRender() {
    if (this.disposed) return;
    if (this.use2DFallback) {
      if (this.renderBusy) {
        this.renderDirty = true;
        return;
      }
      this.renderBusy = true;
      this.frameId = requestAnimationFrame(() => {
        if (this.disposed) return;
        this.renderDirty = false;
        this.renderBusy = false;
        if (this.isFlying) {
          let dLng = this.c2dTarget.lng - this.c2dView.lng;
          while (dLng > 180) dLng -= 360;
          while (dLng < -180) dLng += 360;
          const dLat = this.c2dTarget.lat - this.c2dView.lat;
          const dZoom = this.c2dTarget.zoom - this.c2dView.zoom;
          this.c2dView.lng = this._wrapLng(this.c2dView.lng + dLng * 0.16);
          this.c2dView.lat += dLat * 0.16;
          this.c2dView.zoom += dZoom * 0.16;
          if (Math.abs(dLng) < 0.15 && Math.abs(dLat) < 0.15 && Math.abs(dZoom) < 0.01) {
            this.c2dView = { ...this.c2dTarget };
            this.isFlying = false;
          }
        }
        this._render2DFallback();
        if (this.renderDirty || this.isFlying) this.requestRender();
      });
      return;
    }

    if (!this.renderer || !this.scene || !this.camera) return;
    if (this.isSoftwareGl) {
      if (this.renderBusy) {
        this.renderDirty = true;
        return;
      }
      this.renderBusy = true;
      this.frameId = requestAnimationFrame(() => {
        if (this.disposed) return;
        this.renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.1, (now - this.lastTime) / 1000);
        this.lastTime = now;
        this._stepScene(dt);
        this.renderer.render(this.scene, this.camera);
        this._afterDraw(() => {
          this.renderBusy = false;
          if (this.renderDirty || this.isFlying) this.requestRender();
        });
      });
    }
  }

  _startLoop() {
    if (this.use2DFallback || this.isSoftwareGl) {
      this.requestRender();
      return;
    }
    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      this._stepScene(dt);
      this.renderer.render(this.scene, this.camera);
      this.frameId = requestAnimationFrame(tick);
    };
    this.lastTime = performance.now();
    this.frameId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.frameId = 0;
    }
  }

  _teardownWebGL() {
    if (this.controls) {
      this.controls.dispose();
      this.controls = null;
    }
    if (this.renderer && this.renderer.domElement) {
      const c = this.renderer.domElement;
      if (this._onContextLost) c.removeEventListener('webglcontextlost', this._onContextLost);
      if (this._onContextRestored) c.removeEventListener('webglcontextrestored', this._onContextRestored);
      if (this._onPointerDown) c.removeEventListener('pointerdown', this._onPointerDown);
      if (this._onPointerMove) c.removeEventListener('pointermove', this._onPointerMove);
      if (this._onPointerUp) c.removeEventListener('pointerup', this._onPointerUp);
      if (this._onPointerLeave) c.removeEventListener('pointerleave', this._onPointerLeave);
    }
    if (this.scene) {
      this.scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      this.scene = null;
    }
    if (this.earthTextures) {
      this.earthTextures.forEach((t) => t.dispose());
      this.earthTextures = null;
    }
    if (this.starTex) {
      this.starTex.dispose();
      this.starTex = null;
    }
    if (this.renderer) {
      try { this.renderer.dispose(); } catch (_) {}
      if (this.renderer.domElement && this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
    this.dotPoints = null;
    this.dotMat = null;
  }

  dispose() {
    this.disposed = true;
    this._stopLoop();
    this._hideTooltip();

    if (this._onResize) window.removeEventListener('resize', this._onResize);
    if (this.resizeObs) {
      this.resizeObs.disconnect();
      this.resizeObs = null;
    }

    if (this.c2dCanvas) {
      const c = this.c2dCanvas;
      if (this._onPointerDown) c.removeEventListener('pointerdown', this._onPointerDown);
      if (this._onPointerMove) c.removeEventListener('pointermove', this._onPointerMove);
      if (this._onPointerUp) c.removeEventListener('pointerup', this._onPointerUp);
      if (this._onPointerCancel) c.removeEventListener('pointercancel', this._onPointerCancel);
      if (this._onPointerLeave) c.removeEventListener('pointerleave', this._onPointerLeave);
      if (this._onWheel2D) c.removeEventListener('wheel', this._onWheel2D);
      if (c.parentNode) c.parentNode.removeChild(c);
      this.c2dCanvas = null;
      this.c2dCtx = null;
      if (this.c2dDotSprites) this.c2dDotSprites.clear();
    }

    this._teardownWebGL();
  }
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

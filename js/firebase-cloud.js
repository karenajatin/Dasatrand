/* ==========================================================================
   DASATREND — Firebase Auth & Firestore Cloud Save (Zero-Build CDN ESM)
   - Loads firebase-applet-config.json & passes firestoreDatabaseId explicitly
   - Google Sign-In via signInWithPopup only
   - Structured handleFirestoreError(error, operationType, path)
   - Compact native Firestore Map snapshots (zero nested arrays, zero JSON strings)
   - Quota-safe: zero tick writes, explicit Save/Load + optional 60s dirty sync
   ========================================================================== */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

const MAX_LEDGER_CLOUD = 40;
const MAX_HISTORY_CLOUD = 40;
const MAX_MILESTONES_CLOUD = 30;
const AUTO_SYNC_INTERVAL_MS = 60000;

let firebaseApp = null;
let auth = null;
let db = null;
let googleProvider = null;
let currentUser = null;
let authReady = false;
let initPromise = null;
let lastCloudSyncedAt = null;
let lastCloudDigest = '';
let cloudBusy = false;
let lastCloudError = '';
let autoSyncTimer = null;
let listeners = [];

function notifyListeners() {
  const snapshot = getStatus();
  for (let i = 0; i < listeners.length; i++) {
    try {
      listeners[i](snapshot);
    } catch (_) {
      // Ignore UI callback errors
    }
  }
}

function handleFirestoreError(error, operationType, path) {
  const user = auth ? auth.currentUser : null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: user ? user.uid : null,
      email: user ? user.email : null,
      emailVerified: user ? user.emailVerified : null,
      isAnonymous: user ? user.isAnonymous : null,
      tenantId: user ? user.tenantId : null,
      providerInfo: user && Array.isArray(user.providerData)
        ? user.providerData.map((p) => ({
            providerId: p.providerId,
            email: p.email
          }))
        : []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Firestore forbids nested arrays (arrays directly inside arrays) and undefined values.
// Recursively convert values into clean native Firestore Maps/Lists/primitives.
function toFirestoreSafe(value, inArray, depth) {
  const d = depth || 0;
  if (d > 10) return null;
  if (value === null || value === undefined) return null;
  const t = typeof value;
  if (t === 'boolean' || t === 'string') return value;
  if (t === 'number') return Number.isFinite(value) ? value : 0;
  if (Array.isArray(value)) {
    const clean = [];
    const cap = Math.min(value.length, 400);
    for (let i = 0; i < cap; i++) {
      const item = value[i];
      if (Array.isArray(item)) {
        // Wrap nested array as a map to satisfy Firestore's no-nested-arrays rule
        const obj = {};
        for (let j = 0; j < item.length; j++) {
          obj['i' + j] = toFirestoreSafe(item[j], false, d + 1);
        }
        clean.push(obj);
      } else {
        clean.push(toFirestoreSafe(item, true, d + 1));
      }
    }
    if (inArray) {
      return { items: clean };
    }
    return clean;
  }
  if (t === 'object') {
    const out = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = value[k];
      if (v === undefined || typeof v === 'function') continue;
      if (k.startsWith('_')) continue; // skip transient internal cache fields
      out[k] = toFirestoreSafe(v, false, d + 1);
    }
    return out;
  }
  return null;
}

function buildCompactSnapshot(state) {
  const safe = state || {};
  const acc = safe.account || null;
  const gameDay = window.DTConfig && acc ? window.DTConfig.getGameClock(acc.createdAt).day : 1;
  const raw = {
    version: Math.min(20, Math.max(1, Math.floor(Number(safe.version) || 3))),
    createdAt: Number.isFinite(Number(safe.createdAt)) ? Number(safe.createdAt) : Date.now(),
    lastSavedAt: Date.now(),
    account: acc
      ? {
          name: String(acc.name || '').trim().slice(0, 32),
          age: Math.min(100, Math.max(10, Math.floor(Number(acc.age) || 18))),
          country: String(acc.country || '').trim().slice(0, 40),
          provider: 'google',
          createdAt: Number(acc.createdAt) || Date.now()
        }
      : null,
    cash: Math.max(0, Math.round(Number(safe.cash) || 0)),
    rem: Math.max(0, Math.round(Number(safe.rem) || 0)),
    loanReserve: Math.max(0, Math.round(Number(safe.loanReserve) || 0)),
    lifetimeEarnings: Math.max(0, Math.round(Number(safe.lifetimeEarnings) || 0)),
    taskIncome: Math.max(0, Math.round(Number(safe.taskIncome) || 0)),
    taskUpgrades: safe.taskUpgrades || { puzzle: 0, math: 0, memory: 0, captcha: 0 },
    taskStats: safe.taskStats || {},
    unlockedMilestones: Array.isArray(safe.unlockedMilestones)
      ? safe.unlockedMilestones.slice(0, MAX_MILESTONES_CLOUD)
      : [],
    factory: safe.factory || null,
    shoeFactory: safe.shoeFactory || null,
    realEstate: safe.realEstate || null,
    loans: Array.isArray(safe.loans) ? safe.loans.slice(0, 50) : [],
    lending: safe.lending || { notes: [], totalInterestEarned: 0 },
    stocks: safe.stocks || null,
    farming: safe.farming || null,
    history: Array.isArray(safe.history) ? safe.history.slice(-MAX_HISTORY_CLOUD) : [],
    ledger: Array.isArray(safe.ledger) ? safe.ledger.slice(0, MAX_LEDGER_CLOUD) : [],
    settings: safe.settings || { soundEnabled: true, animationsEnabled: true },
    lastActiveAt: Date.now()
  };

  return {
    schemaVersion: raw.version,
    playerName: acc ? String(acc.name || '').trim().slice(0, 40) : '',
    country: acc ? String(acc.country || '').trim().slice(0, 48) : '',
    cash: raw.cash,
    rem: raw.rem,
    lifetimeEarnings: raw.lifetimeEarnings,
    gameDay: Math.max(1, Math.floor(Number(gameDay) || 1)),
    snapshot: toFirestoreSafe(raw, false, 0)
  };
}

function computeStateDigest(state) {
  if (!state) return '';
  const f = state.factory;
  const sf = state.shoeFactory;
  const re = state.realEstate;
  const ownedCount = re && re.owned ? Object.keys(re.owned).length : 0;
  return [
    Math.round(Number(state.cash) || 0),
    Math.round(Number(state.rem) || 0),
    Math.round(Number(state.lifetimeEarnings) || 0),
    f ? Math.round(Number(f.totalProduced) || 0) : 0,
    sf ? Math.round(Number(sf.totalProduced) || 0) : 0,
    ownedCount,
    Array.isArray(state.loans) ? state.loans.length : 0,
    state.ledger ? state.ledger.length : 0
  ].join('|');
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

async function ensureUserProfile(user) {
  if (!db || !user || !user.uid) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = String(user.displayName || '').trim().slice(0, 80);
  const email = String(user.email || '').trim().slice(0, 160);
  const photoURL = String(user.photoURL || '').trim().slice(0, 300);

  let existsSnap = null;
  try {
    existsSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!existsSnap.exists()) {
    const payload = {
      uid: user.uid,
      displayName,
      email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    if (photoURL) payload.photoURL = photoURL;
    try {
      await setDoc(ref, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    const patch = {
      displayName,
      email,
      updatedAt: serverTimestamp()
    };
    if (photoURL) patch.photoURL = photoURL;
    try {
      await updateDoc(ref, patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

function initFirebase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const res = await fetch('./firebase-applet-config.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('Firebase config unavailable');
      const cfg = await res.json();
      firebaseApp = initializeApp(cfg);
      auth = getAuth(firebaseApp);
      // CRITICAL: Pass explicit firestoreDatabaseId (never rely on '(default)')
      db = getFirestore(firebaseApp, cfg.firestoreDatabaseId);
      googleProvider = new GoogleAuthProvider();
      googleProvider.setCustomParameters({ prompt: 'select_account' });

      if (typeof window !== 'undefined') {
        testConnection();
      }

      onAuthStateChanged(auth, async (user) => {
        currentUser = user || null;
        authReady = true;
        lastCloudError = '';
        if (currentUser && currentUser.emailVerified) {
          try {
            await ensureUserProfile(currentUser);
            const meta = await getCloudSaveMeta();
            if (meta && meta.updatedAtMs) lastCloudSyncedAt = meta.updatedAtMs;
          } catch (err) {
            lastCloudError = err instanceof Error ? err.message : String(err);
          }
          startAutoSync();
        } else {
          stopAutoSync();
          lastCloudSyncedAt = null;
          lastCloudDigest = '';
        }
        notifyListeners();
      });
    } catch (err) {
      authReady = true;
      lastCloudError = err instanceof Error ? err.message : 'Firebase init failed';
      notifyListeners();
    }
  })();
  return initPromise;
}

function startAutoSync() {
  stopAutoSync();
  autoSyncTimer = setInterval(() => {
    if (document.hidden || !currentUser || !currentUser.emailVerified) return;
    if (!window.DTApp || !window.DTApp.state) return;
    const digest = computeStateDigest(window.DTApp.state);
    if (!digest || digest === lastCloudDigest) return;
    saveToCloud(window.DTApp.state, { silent: true }).catch(() => {});
  }, AUTO_SYNC_INTERVAL_MS);
}

function stopAutoSync() {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}

async function signInWithGoogle() {
  await initFirebase();
  if (!auth || !googleProvider) {
    throw new Error('Firebase Auth is not ready.');
  }
  cloudBusy = true;
  lastCloudError = '';
  notifyListeners();
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    currentUser = cred.user || null;
    if (currentUser && !currentUser.emailVerified) {
      throw new Error('Please verify your Google email address to use Cloud Save.');
    }
    return currentUser;
  } catch (err) {
    lastCloudError = err instanceof Error ? err.message : 'Google sign-in failed.';
    throw err;
  } finally {
    cloudBusy = false;
    notifyListeners();
  }
}

async function signOutGoogle() {
  await initFirebase();
  if (!auth) return;
  stopAutoSync();
  cloudBusy = true;
  lastCloudError = '';
  notifyListeners();
  try {
    await signOut(auth);
  } finally {
    cloudBusy = false;
    notifyListeners();
  }
}

async function getCloudSaveMeta() {
  if (!db || !currentUser || !currentUser.emailVerified) return null;
  const path = `saves/${currentUser.uid}`;
  try {
    const snap = await getDoc(doc(db, 'saves', currentUser.uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      cash: Number(data.cash) || 0,
      rem: Number(data.rem) || 0,
      lifetimeEarnings: Number(data.lifetimeEarnings) || 0,
      gameDay: Number(data.gameDay) || 1,
      playerName: data.playerName || '',
      updatedAtMs: data.updatedAt && typeof data.updatedAt.toMillis === 'function'
        ? data.updatedAt.toMillis()
        : null
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function saveToCloud(state, opts) {
  await initFirebase();
  if (!db || !currentUser || !currentUser.emailVerified) {
    throw new Error('Sign in with Google first.');
  }
  const silent = Boolean(opts && opts.silent);
  const path = `saves/${currentUser.uid}`;
  const ref = doc(db, 'saves', currentUser.uid);

  if (!silent) {
    cloudBusy = true;
    lastCloudError = '';
    notifyListeners();
  }

  try {
    const built = buildCompactSnapshot(state);
    let existsSnap = null;
    try {
      existsSnap = await getDoc(ref);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (!existsSnap.exists()) {
      const payload = {
        ownerId: currentUser.uid,
        schemaVersion: built.schemaVersion,
        playerName: built.playerName,
        country: built.country,
        cash: built.cash,
        rem: built.rem,
        lifetimeEarnings: built.lifetimeEarnings,
        gameDay: built.gameDay,
        snapshot: built.snapshot,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      try {
        await setDoc(ref, payload);
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    } else {
      const patch = {
        schemaVersion: built.schemaVersion,
        playerName: built.playerName,
        country: built.country,
        cash: built.cash,
        rem: built.rem,
        lifetimeEarnings: built.lifetimeEarnings,
        gameDay: built.gameDay,
        snapshot: built.snapshot,
        updatedAt: serverTimestamp()
      };
      try {
        await updateDoc(ref, patch);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    }

    lastCloudSyncedAt = Date.now();
    lastCloudDigest = computeStateDigest(state);
    return { ok: true, syncedAt: lastCloudSyncedAt };
  } catch (err) {
    lastCloudError = err instanceof Error ? err.message : 'Cloud save failed.';
    throw err;
  } finally {
    if (!silent) cloudBusy = false;
    notifyListeners();
  }
}

async function loadFromCloud() {
  await initFirebase();
  if (!db || !currentUser || !currentUser.emailVerified) {
    throw new Error('Sign in with Google first.');
  }
  const path = `saves/${currentUser.uid}`;
  cloudBusy = true;
  lastCloudError = '';
  notifyListeners();

  try {
    let snap = null;
    try {
      snap = await getDoc(doc(db, 'saves', currentUser.uid));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    if (!snap || !snap.exists()) {
      return null;
    }
    const data = snap.data();
    if (!data || typeof data.snapshot !== 'object' || !data.snapshot) {
      return null;
    }
    const updatedAtMs = data.updatedAt && typeof data.updatedAt.toMillis === 'function'
      ? data.updatedAt.toMillis()
      : Date.now();
    lastCloudSyncedAt = updatedAtMs;
    const sanitized = window.DTState
      ? window.DTState.sanitizeState(data.snapshot)
      : data.snapshot;
    lastCloudDigest = computeStateDigest(sanitized);
    return {
      state: sanitized,
      updatedAtMs,
      cash: Number(data.cash) || 0,
      lifetimeEarnings: Number(data.lifetimeEarnings) || 0,
      gameDay: Number(data.gameDay) || 1
    };
  } catch (err) {
    lastCloudError = err instanceof Error ? err.message : 'Cloud load failed.';
    throw err;
  } finally {
    cloudBusy = false;
    notifyListeners();
  }
}

async function deleteCloudSave() {
  await initFirebase();
  if (!db || !currentUser || !currentUser.emailVerified) return false;
  const path = `saves/${currentUser.uid}`;
  cloudBusy = true;
  lastCloudError = '';
  notifyListeners();
  try {
    await deleteDoc(doc(db, 'saves', currentUser.uid));
    lastCloudSyncedAt = null;
    lastCloudDigest = '';
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  } finally {
    cloudBusy = false;
    notifyListeners();
  }
}

function getStatus() {
  return {
    authReady,
    signedIn: Boolean(currentUser && currentUser.emailVerified),
    user: currentUser
      ? {
          uid: currentUser.uid,
          displayName: currentUser.displayName || 'Player',
          email: currentUser.email || '',
          photoURL: currentUser.photoURL || ''
        }
      : null,
    lastSyncedAt: lastCloudSyncedAt,
    busy: cloudBusy,
    error: lastCloudError
  };
}

function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.push(fn);
  return () => {
    listeners = listeners.filter((item) => item !== fn);
  };
}

window.DTFirebase = {
  init: initFirebase,
  getStatus,
  subscribe,
  signInWithGoogle,
  signOutGoogle,
  getCloudSaveMeta,
  saveToCloud,
  loadFromCloud,
  deleteCloudSave,
  OperationType
};

// Boot non-blocking in the background once DOM is ready
if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { initFirebase(); });
  } else {
    initFirebase();
  }
}

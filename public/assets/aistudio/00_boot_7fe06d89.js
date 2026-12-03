// Core City Configuration, Zero-GC ScratchPool, SaveSystem & Utilities

const CITY_CFG = {
  aveSpacingX: 104,    // Grand Ave X=0, Side Avenues X=±104, ±208
  streetSpacingZ: 120, // Cross streets at Z = 240, 120, 0, -120, -240
  aveWidth: 32,        // 32m roadway + 6m sidewalks on each side
  sidewalkW: 6,
  harborEdgeZ: -315,
  bridgeStartZ: -315,
  bridgeEndZ: -565,
  bridgeDeckY: 30,
  waterfrontCenter: { x: 0, z: -640 }
};

const GAME = {
  mode: 'manual',       // 'manual' (Default Free Play + Missions!) | 'auto' (Auto Patrol Showcase)
  firstPerson: false,
  atmosphere: 'golden', // 'golden' | 'neon' | 'noon'
  quality: 'HIGH',      // 'LOW' | 'HIGH' | 'ULTRA'
  photoMode: false,
  audioMuted: false,
  audioUnlocked: false,
  contextLost: false,
  time: 0,
  timeScale: 1.0,
  slowMoTimer: 0,
  hitStopTimer: 0,
  score: 0,
  xp: 0,
  level: 1,
  combo: 1,
  comboTimer: 0,
  comboMaxTime: 5.5,
  hp: 100,
  maxHp: 100,
  energy: 100,
  maxEnergy: 100,
  upgrades: {
    power: 1,    // +20% combat/superpower dmg per level
    agility: 1,  // +10% swing & sprint speed per level
    vitality: 1  // +25 max HP & faster surge regen per level
  },
  activeMissionIdx: 0,
  completedMissions: [false, false, false],
  crimesStopped: 0,
  fps: 60,
  drawCalls: 0,
  isMobile: ('ontouchstart' in window) || (navigator.maxTouchPoints > 0) || window.innerWidth < 820
};

const SAVE_KEY = 'the_amazing_cel_save_v2';

const SaveSystem = {
  save(heroPos = null) {
    try {
      const payload = {
        version: 2,
        score: GAME.score,
        xp: GAME.xp,
        level: GAME.level,
        hp: GAME.hp,
        energy: GAME.energy,
        upgrades: { ...GAME.upgrades },
        activeMissionIdx: GAME.activeMissionIdx,
        completedMissions: [...GAME.completedMissions],
        crimesStopped: GAME.crimesStopped,
        atmosphere: GAME.atmosphere,
        quality: GAME.quality,
        firstPerson: GAME.firstPerson,
        pos: heroPos ? { x: heroPos.x, y: heroPos.y, z: heroPos.z } : null,
        savedAt: Date.now()
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
      return true;
    } catch (err) {
      console.warn('Save failed:', err);
      return false;
    }
  },
  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || data.version !== 2) return null;
      GAME.score = data.score || 0;
      GAME.xp = data.xp || 0;
      GAME.level = data.level || 1;
      GAME.upgrades = { power: 1, agility: 1, vitality: 1, ...(data.upgrades || {}) };
      GAME.maxHp = 100 + (GAME.upgrades.vitality - 1) * 25;
      GAME.maxEnergy = 100 + (GAME.upgrades.vitality - 1) * 20;
      GAME.hp = Math.min(GAME.maxHp, data.hp || GAME.maxHp);
      GAME.energy = Math.min(GAME.maxEnergy, data.energy || GAME.maxEnergy);
      GAME.activeMissionIdx = data.activeMissionIdx || 0;
      GAME.completedMissions = Array.isArray(data.completedMissions) ? data.completedMissions : [false, false, false];
      GAME.crimesStopped = data.crimesStopped || 0;
      GAME.atmosphere = data.atmosphere || 'golden';
      GAME.quality = data.quality || 'HIGH';
      GAME.firstPerson = !!data.firstPerson;
      return data;
    } catch (err) {
      console.warn('Load failed:', err);
      return null;
    }
  },
  clear() {
    try { localStorage.removeItem(SAVE_KEY); } catch (_) {}
  }
};

// Zero-GC Pre-allocated Scratch Pool
const Scratch = {
  v: Array.from({ length: 48 }, () => new THREE.Vector3()),
  v2: Array.from({ length: 8 }, () => new THREE.Vector2()),
  q: Array.from({ length: 16 }, () => new THREE.Quaternion()),
  m: Array.from({ length: 12 }, () => new THREE.Matrix4()),
  e: Array.from({ length: 8 }, () => new THREE.Euler()),
  c: Array.from({ length: 8 }, () => new THREE.Color()),
  ray: new THREE.Raycaster(),
  box: new THREE.Box3(),
  dummy: new THREE.Object3D()
};

function createRng(seed = 808142) {
  let s = seed >>> 0;
  return function rand() {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function damp(a, b, lambda, dt) {
  return lerp(a, b, 1 - Math.exp(-lambda * dt));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function safeNormalize(vec, fx = 0, fy = 1, fz = 0) {
  const lenSq = vec.x * vec.x + vec.y * vec.y + vec.z * vec.z;
  if (lenSq < 1e-8 || !Number.isFinite(lenSq)) {
    vec.set(fx, fy, fz);
    return 0;
  }
  const len = Math.sqrt(lenSq);
  vec.divideScalar(len);
  return len;
}

function showDiagnosticError(title, detail) {
  const overlay = document.getElementById('error-overlay');
  const msgEl = document.getElementById('error-message');
  if (overlay && msgEl) {
    msgEl.textContent = `${title}\n\n${detail}`;
    overlay.classList.remove('hidden');
  }
  console.error(title, detail);
}

window.addEventListener('error', (ev) => {
  showDiagnosticError('Uncaught Runtime Error', `${ev.message} (${ev.filename}:${ev.lineno})`);
});
window.addEventListener('unhandledrejection', (ev) => {
  showDiagnosticError('Unhandled Promise Rejection', String(ev.reason));
});

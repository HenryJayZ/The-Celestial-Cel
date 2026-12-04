import {
  BossMechanicPhase,
  DEFAULT_KEYBINDS,
  DistrictId,
  EnemyKind,
  MissionDef,
  SaveData,
  UpgradeState,
} from './types';

export interface RoadSurface {
  y: number;
  pitchX: number; // slope rotation around X (for North/South roads)
  pitchZ: number; // slope rotation around Z (for East/West roads)
  onBridge: boolean;
  onLand: boolean;
  surfaceType: 'asphalt' | 'bridge' | 'sand' | 'grass' | 'water';
}

export interface BridgeSpec {
  id: string;
  axis: 'x' | 'z';
  halfWidth: number;
  startCoord: number;   // foot of ramp A (y = 0)
  deckStart: number;    // start of flat deck (y = deckY)
  deckEnd: number;      // end of flat deck (y = deckY)
  endCoord: number;     // foot of ramp B (y = 0)
  deckY: number;
  centerCross: number;  // coordinate on perpendicular axis
}

export const BRIDGES: BridgeSpec[] = [
  {
    id: 'east_vice_causeway',
    axis: 'x',
    halfWidth: 14,
    startCoord: 220,
    deckStart: 270,
    deckEnd: 330,
    endCoord: 380,
    deckY: 16,
    centerCross: 0,
  },
  {
    id: 'west_oakwood_arch',
    axis: 'x',
    halfWidth: 14,
    startCoord: -380,
    deckStart: -330,
    deckEnd: -270,
    endCoord: -220,
    deckY: 16,
    centerCross: 0,
  },
  {
    id: 'south_harbor_suspension',
    axis: 'z',
    halfWidth: 15,
    startCoord: 220,
    deckStart: 274,
    deckEnd: 326,
    endCoord: 380,
    deckY: 22,
    centerCross: 0,
  },
  {
    id: 'north_oldtown_bridge',
    axis: 'z',
    halfWidth: 14,
    startCoord: -380,
    deckStart: -330,
    deckEnd: -270,
    endCoord: -220,
    deckY: 16,
    centerCross: 0,
  },
];

export const ISLAND_BOUNDS = {
  midtown: { minX: -248, maxX: 248, minZ: -248, maxZ: 248 },
  vice: { minX: 350, maxX: 670, minZ: -225, maxZ: 225 },
  oakwood: { minX: -670, maxX: -350, minZ: -225, maxZ: 225 },
  harbor: { minX: -230, maxX: 230, minZ: 350, maxZ: 620 },
  oldtown: { minX: -240, maxX: 240, minZ: -670, maxZ: -350 },
} as const;

export const OCEAN_SURFACE_Y = -3.8;

/**
 * Deterministic PRNG (Mulberry32) for repeatable city layout & tests.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smoothstep cosine ramp height & derivative for seamless bridge approaches.
 * Returns { y, dyDc } where dyDc = d(height)/d(coordAlongBridge).
 */
export function evalBridgeProfile(spec: BridgeSpec, c: number): { y: number; dyDc: number } | null {
  if (c < spec.startCoord || c > spec.endCoord) return null;

  if (c >= spec.deckStart && c <= spec.deckEnd) {
    return { y: spec.deckY, dyDc: 0 };
  }

  if (c < spec.deckStart) {
    const len = spec.deckStart - spec.startCoord;
    const u = (c - spec.startCoord) / len; // 0..1
    const y = spec.deckY * 0.5 * (1 - Math.cos(Math.PI * u));
    const dyDc = (spec.deckY * 0.5 * Math.PI * Math.sin(Math.PI * u)) / len;
    return { y, dyDc };
  }

  const len = spec.endCoord - spec.deckEnd;
  const u = (c - spec.deckEnd) / len; // 0..1
  const y = spec.deckY * 0.5 * (1 + Math.cos(Math.PI * u));
  const dyDc = -(spec.deckY * 0.5 * Math.PI * Math.sin(Math.PI * u)) / len;
  return { y, dyDc };
}

/**
 * Organic rolling terrain height evaluator for non-square GTA III / Vice City geography:
 * - Rolling verdant hills in Oakwood Parklands & Midtown Coastal Headlands
 * - Smoothly flattens to y = 0 along all paved avenues, intersections, and building lots
 */
export function getTerrainHeight(x: number, z: number): number {
  // Smoothly flatten near Midtown avenues & downtown core
  if (
    x >= ISLAND_BOUNDS.midtown.minX && x <= ISLAND_BOUNDS.midtown.maxX &&
    z >= ISLAND_BOUNDS.midtown.minZ && z <= ISLAND_BOUNDS.midtown.maxZ
  ) {
    // Organic rolling Celestial Park hills in Midtown outer corners away from main roads
    const roadDistX = Math.min(Math.abs(x), Math.abs(x - 120), Math.abs(x + 120));
    const roadDistZ = Math.min(Math.abs(z), Math.abs(z - 120), Math.abs(z + 120));
    const clearOfRoads = Math.max(0, Math.min(1, (Math.min(roadDistX, roadDistZ) - 18) / 24));
    // Park headland mounds near north-west & north-east waterfront
    const parkMask = z < -155 ? Math.min(1, (-155 - z) / 38) : 0;
    const hill = (Math.sin(x * 0.038) * Math.cos(z * 0.042) * 0.5 + 0.5) * 6.5;
    return hill * clearOfRoads * parkMask;
  }

  // Oakwood Hills rolling suburban terrain (smoothly flattened along main roads X=-420, -560 & Z=0)
  if (
    x >= ISLAND_BOUNDS.oakwood.minX && x <= ISLAND_BOUNDS.oakwood.maxX &&
    z >= ISLAND_BOUNDS.oakwood.minZ && z <= ISLAND_BOUNDS.oakwood.maxZ
  ) {
    const roadDistX = Math.min(Math.abs(x + 420), Math.abs(x + 560));
    const roadDistZ = Math.abs(z);
    const roadBlend = Math.max(0, Math.min(1, (Math.min(roadDistX, roadDistZ) - 16) / 28));
    const edgeDist = Math.min(
      x - ISLAND_BOUNDS.oakwood.minX,
      ISLAND_BOUNDS.oakwood.maxX - x,
      z - ISLAND_BOUNDS.oakwood.minZ,
      ISLAND_BOUNDS.oakwood.maxZ - z,
    );
    const coastBlend = Math.max(0, Math.min(1, edgeDist / 26));
    const rawHill =
      1.6 +
      (Math.sin(x * 0.024 + 0.8) * Math.cos(z * 0.026) * 0.5 + 0.5) * 6.8 +
      (Math.sin((x + z) * 0.045) * 0.5 + 0.5) * 2.1;
    return rawHill * roadBlend * coastBlend;
  }

  return 0;
}

/**
 * Unified road & terrain height/slope evaluator used by vehicles, pedestrians,
 * bridges, and player physics so vehicles sit flush on every bridge ramp and hill.
 */
export function getRoadSurface(x: number, z: number): RoadSurface {
  // Check bridges first — bridges sit cleanly above water and meet island roads at y = 0.
  for (let i = 0; i < BRIDGES.length; i++) {
    const b = BRIDGES[i];
    const cross = b.axis === 'x' ? z - b.centerCross : x - b.centerCross;
    if (Math.abs(cross) <= b.halfWidth) {
      const coord = b.axis === 'x' ? x : z;
      const prof = evalBridgeProfile(b, coord);
      if (prof) {
        const slopeAngle = Math.atan(prof.dyDc);
        return {
          y: prof.y,
          pitchX: b.axis === 'z' ? -slopeAngle : 0,
          pitchZ: b.axis === 'x' ? slopeAngle : 0,
          onBridge: true,
          onLand: true,
          surfaceType: 'bridge',
        };
      }
    }
  }

  // Island ground planes + sculpted hills
  if (
    x >= ISLAND_BOUNDS.midtown.minX && x <= ISLAND_BOUNDS.midtown.maxX &&
    z >= ISLAND_BOUNDS.midtown.minZ && z <= ISLAND_BOUNDS.midtown.maxZ
  ) {
    const y = getTerrainHeight(x, z);
    return {
      y,
      pitchX: 0,
      pitchZ: 0,
      onBridge: false,
      onLand: true,
      surfaceType: y > 0.25 ? 'grass' : 'asphalt',
    };
  }

  if (
    x >= ISLAND_BOUNDS.vice.minX && x <= ISLAND_BOUNDS.vice.maxX &&
    z >= ISLAND_BOUNDS.vice.minZ && z <= ISLAND_BOUNDS.vice.maxZ
  ) {
    // Organic sinuous sandy coastline curving east of x = 612..624
    const beachStart = 616 + Math.sin(z * 0.022) * 8;
    if (x > beachStart) {
      const u = Math.min(1, (x - beachStart) / 54);
      const y = -u * 3.4;
      return {
        y,
        pitchX: 0,
        pitchZ: -Math.atan(3.4 / 54),
        onBridge: false,
        onLand: true,
        surfaceType: 'sand',
      };
    }
    return { y: 0, pitchX: 0, pitchZ: 0, onBridge: false, onLand: true, surfaceType: 'asphalt' };
  }

  if (
    x >= ISLAND_BOUNDS.oakwood.minX && x <= ISLAND_BOUNDS.oakwood.maxX &&
    z >= ISLAND_BOUNDS.oakwood.minZ && z <= ISLAND_BOUNDS.oakwood.maxZ
  ) {
    const y = getTerrainHeight(x, z);
    return { y, pitchX: 0, pitchZ: 0, onBridge: false, onLand: true, surfaceType: 'grass' };
  }

  if (
    x >= ISLAND_BOUNDS.harbor.minX && x <= ISLAND_BOUNDS.harbor.maxX &&
    z >= ISLAND_BOUNDS.harbor.minZ && z <= ISLAND_BOUNDS.harbor.maxZ
  ) {
    return { y: 0, pitchX: 0, pitchZ: 0, onBridge: false, onLand: true, surfaceType: 'asphalt' };
  }

  if (
    x >= ISLAND_BOUNDS.oldtown.minX && x <= ISLAND_BOUNDS.oldtown.maxX &&
    z >= ISLAND_BOUNDS.oldtown.minZ && z <= ISLAND_BOUNDS.oldtown.maxZ
  ) {
    const inFields = x < -176 || x > 176 || z < -612;
    return {
      y: 0,
      pitchX: 0,
      pitchZ: 0,
      onBridge: false,
      onLand: true,
      surfaceType: inFields ? 'grass' : 'asphalt',
    };
  }

  return {
    y: OCEAN_SURFACE_Y,
    pitchX: 0,
    pitchZ: 0,
    onBridge: false,
    onLand: false,
    surfaceType: 'water',
  };
}

export function getDistrictAt(x: number, z: number): DistrictId {
  if (
    x >= ISLAND_BOUNDS.vice.minX - 45 && x <= ISLAND_BOUNDS.vice.maxX + 45 &&
    z >= ISLAND_BOUNDS.vice.minZ - 35 && z <= ISLAND_BOUNDS.vice.maxZ + 35
  ) {
    return 'VICE STRIP';
  }
  if (
    x >= ISLAND_BOUNDS.oakwood.minX - 45 && x <= ISLAND_BOUNDS.oakwood.maxX + 45 &&
    z >= ISLAND_BOUNDS.oakwood.minZ - 35 && z <= ISLAND_BOUNDS.oakwood.maxZ + 35
  ) {
    return 'OAKWOOD SUBURBS';
  }
  if (
    x >= ISLAND_BOUNDS.harbor.minX - 35 && x <= ISLAND_BOUNDS.harbor.maxX + 35 &&
    z >= ISLAND_BOUNDS.harbor.minZ - 45 && z <= ISLAND_BOUNDS.harbor.maxZ + 45
  ) {
    return 'HARBOR DOCKS';
  }
  if (
    x >= ISLAND_BOUNDS.oldtown.minX - 35 && x <= ISLAND_BOUNDS.oldtown.maxX + 35 &&
    z >= ISLAND_BOUNDS.oldtown.minZ - 35 && z <= ISLAND_BOUNDS.oldtown.maxZ + 45
  ) {
    return 'OLD TOWN';
  }
  if (
    x >= ISLAND_BOUNDS.midtown.minX - 30 && x <= ISLAND_BOUNDS.midtown.maxX + 30 &&
    z >= ISLAND_BOUNDS.midtown.minZ - 30 && z <= ISLAND_BOUNDS.midtown.maxZ + 30
  ) {
    return 'MIDTOWN';
  }
  return 'OCEAN';
}

export const MISSIONS: MissionDef[] = [
  {
    id: 'midtown_titan',
    title: 'BREAK THE AEGI-TITAN',
    district: 'MIDTOWN',
    briefing: 'Hero Division deployed the Titan Breaker mech on Apex Plaza. Melt its front shield with Laser Eyes [E] or flank behind it to shatter its reactor.',
    bossKind: 'boss_titan',
    bossName: 'AEGIS TITAN-09',
    spawnX: 0,
    spawnZ: -95,
    rewardScore: 4500,
    completed: false,
  },
  {
    id: 'vice_valkyrie',
    title: 'BURN THE VICE VALKYRIE',
    district: 'VICE STRIP',
    briefing: 'Strike Gunship Valkyrie patrols the Neon Boardwalk. Fly up [R] and slice its twin turbines with Laser Eyes [E] or Tendrils [1].',
    bossKind: 'boss_valkyrie',
    bossName: 'VALKYRIE HARPY',
    spawnX: 490,
    spawnZ: 0,
    rewardScore: 5500,
    completed: false,
  },
  {
    id: 'oakwood_behemoth',
    title: 'CRUSH APEX BEHEMOTH',
    district: 'OAKWOOD SUBURBS',
    briefing: 'The Vanguard Juggernaut locked down Oakwood. Parry [F] its blue charge telegraph or unleash Bio-Slam [2] to stagger its armor.',
    bossKind: 'boss_behemoth',
    bossName: 'VANGUARD BEHEMOTH',
    spawnX: -485,
    spawnZ: 0,
    rewardScore: 6000,
    completed: false,
  },
  {
    id: 'harbor_eclipse',
    title: 'CONQUER HARBOR REACTOR',
    district: 'HARBOR DOCKS',
    briefing: 'Eclipse Core shields the Harbor Terminal. Destroy its 3 outer energy pylons with Laser Eyes [E] to expose the core and claim the city.',
    bossKind: 'boss_eclipse',
    bossName: 'ECLIPSE VORTEX',
    spawnX: 0,
    spawnZ: 485,
    rewardScore: 8000,
    completed: false,
  },
];

export interface DamageInput {
  baseDamage: number;
  attackKind: 'melee' | 'laser_eyes' | 'tendrils' | 'bio_slam' | 'devastator' | 'thrown_car' | 'parry_counter';
  targetKind: EnemyKind;
  bossPhase: BossMechanicPhase;
  isFlanking: boolean;
  activePylons: number;
  upgrades: UpgradeState;
}

export interface DamageOutput {
  hpDamage: number;
  shieldDamage: number;
  staggerApplied: boolean;
  feedbackHint: string;
}

/**
 * Pure combat & boss-mechanic resolution so every boss requires tactical villain counterplay.
 */
export function computeAttackDamage(input: DamageInput): DamageOutput {
  let mult = 1;
  if (input.attackKind === 'laser_eyes') {
    mult += input.upgrades.laserPower * 0.28;
  } else if (input.attackKind === 'bio_slam' || input.attackKind === 'devastator' || input.attackKind === 'tendrils') {
    mult += input.upgrades.bioDevastation * 0.25;
  }
  const scaled = Math.round(input.baseDamage * mult);

  // Eclipse Vortex requires shattering outer pylons before direct HP damage
  if (input.targetKind === 'boss_eclipse' && input.bossPhase === 'pylon_shield' && input.activePylons > 0) {
    return {
      hpDamage: Math.round(scaled * 0.12),
      shieldDamage: Math.round(scaled * 0.5),
      staggerApplied: false,
      feedbackHint: `SHATTER ${input.activePylons} OUTER PYLON${input.activePylons > 1 ? 'S' : ''} WITH LASER EYES`,
    };
  }

  // Titan Breaker front directional shield: Laser Eyes melts shield fast, flanking or Bio-Slam bypasses
  if (input.targetKind === 'boss_titan' && input.bossPhase === 'shielded') {
    if (input.isFlanking || input.attackKind === 'bio_slam' || input.attackKind === 'devastator' || input.attackKind === 'thrown_car') {
      return {
        hpDamage: Math.round(scaled * 1.15),
        shieldDamage: Math.round(scaled * 1.4),
        staggerApplied: input.attackKind === 'bio_slam' || input.attackKind === 'thrown_car',
        feedbackHint: 'SHIELD BYPASSED!',
      };
    }
    if (input.attackKind === 'laser_eyes') {
      return {
        hpDamage: Math.round(scaled * 0.35),
        shieldDamage: Math.round(scaled * 2.1),
        staggerApplied: false,
        feedbackHint: 'MELTING TITAN SHIELD',
      };
    }
    return {
      hpDamage: Math.round(scaled * 0.15),
      shieldDamage: Math.round(scaled * 0.4),
      staggerApplied: false,
      feedbackHint: 'SHIELDED — USE LASER EYES [E] OR FLANK!',
    };
  }

  // Valkyrie Harpy airborne gunship takes bonus damage from Laser Eyes, Tendrils & aerial attacks
  if (input.targetKind === 'boss_valkyrie' && input.bossPhase === 'airborne') {
    const antiAir = input.attackKind === 'laser_eyes' || input.attackKind === 'tendrils' || input.attackKind === 'thrown_car';
    return {
      hpDamage: Math.round(scaled * (antiAir ? 1.35 : 0.7)),
      shieldDamage: antiAir ? Math.round(scaled * 1.2) : 0,
      staggerApplied: input.attackKind === 'tendrils' || input.attackKind === 'thrown_car',
      feedbackHint: antiAir ? 'TURBINE CRITICAL!' : 'LASER EYES [E] OR TENDRILS [1] TO GROUND',
    };
  }

  // Behemoth rewards parries, bio-slams, and devastator
  if (input.targetKind === 'boss_behemoth') {
    if (input.bossPhase === 'staggered') {
      return {
        hpDamage: Math.round(scaled * 1.65),
        shieldDamage: 0,
        staggerApplied: false,
        feedbackHint: 'STAGGER CRITICAL!',
      };
    }
    if (input.attackKind === 'parry_counter' || input.attackKind === 'bio_slam' || input.attackKind === 'devastator') {
      return {
        hpDamage: Math.round(scaled * 1.2),
        shieldDamage: Math.round(scaled * 1.5),
        staggerApplied: true,
        feedbackHint: 'BEHEMOTH STAGGERED!',
      };
    }
  }

  return {
    hpDamage: scaled,
    shieldDamage: Math.round(scaled * 0.6),
    staggerApplied: input.attackKind === 'parry_counter' || input.attackKind === 'devastator',
    feedbackHint: '',
  };
}

export function computeNotorietyStars(chaosHeat: number): number {
  if (chaosHeat >= 90) return 5;
  if (chaosHeat >= 65) return 4;
  if (chaosHeat >= 40) return 3;
  if (chaosHeat >= 18) return 2;
  if (chaosHeat >= 5) return 1;
  return 0;
}

export function getUpgradeCost(currentLevel: number): number {
  return 600 + currentLevel * 750;
}

const SAVE_KEY = 'amazing_cel_villain_save_v1';

export function createDefaultSave(): SaveData {
  return {
    bestScore: 0,
    chaosPoints: 800,
    upgrades: {
      laserPower: 0,
      flightThrust: 0,
      armorPlating: 0,
      bioDevastation: 0,
    },
    completedMissions: [],
    keybinds: { ...DEFAULT_KEYBINDS },
    atmosphere: 'dusk',
    miniTaskBestTimes: {},
    miniTaskBestScores: {},
  };
}

export function loadSaveData(): SaveData {
  if (typeof window === 'undefined' || !window.localStorage) return createDefaultSave();
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return createDefaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const base = createDefaultSave();
    return {
      bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : base.bestScore,
      chaosPoints: typeof parsed.chaosPoints === 'number' ? parsed.chaosPoints : base.chaosPoints,
      upgrades: { ...base.upgrades, ...(parsed.upgrades ?? {}) },
      completedMissions: Array.isArray(parsed.completedMissions) ? parsed.completedMissions : [],
      keybinds: { ...DEFAULT_KEYBINDS, ...(parsed.keybinds ?? {}) },
      atmosphere: parsed.atmosphere ?? 'dusk',
      miniTaskBestTimes:
        parsed.miniTaskBestTimes && typeof parsed.miniTaskBestTimes === 'object'
          ? { ...parsed.miniTaskBestTimes }
          : {},
      miniTaskBestScores:
        parsed.miniTaskBestScores && typeof parsed.miniTaskBestScores === 'object'
          ? { ...parsed.miniTaskBestScores }
          : {},
    };
  } catch {
    return createDefaultSave();
  }
}

export function persistSaveData(data: SaveData): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors in sandboxed iframes
  }
}

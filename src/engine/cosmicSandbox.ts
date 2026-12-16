import * as THREE from 'three';
import { PlanetaryOpticsSpec, SpacePlanetLabel, SpaceWaypoint } from '../game/types';
import {
  computeBlackHoleGravitationalPull,
  computeDistantStarBillboardScale,
  computePlanetCutResistance,
  computeStarProximityGlare,
  COSMIC_SECTOR_SIZE,
  generateInfiniteCosmicSector,
} from '../game/worldMath';
import { BlackHoleLensScreenHole } from './renderer';

// NASA-inspired compressed display scale. True 1:1 scale would make every body
// a sub-pixel dot at gameplay distances, so the hierarchy is exaggerated while
// preserving the correct "gas giants are enormous, stars dwarf planets" read.
// Solar-system-like breathing room: authored orbit radii were visually
// compressed into a "marbles in a bowl" cluster. 54 stretches every orbit to
// real-system proportions (the old 5.4 let a 300x presentation globe grow
// larger than the gap to its neighbour, causing permanent screen-filling
// overlap). Sectors and the space far plane scale up alongside this value.
export const NASA_VISUAL_ORBIT_SCALE = 54;
export const NASA_VISUAL_RADIUS_SCALE = {
  star: 3.2,
  gas: 2.3,
  earth: 1.8,
  planet: 1.7,
  moon: 1.6,
} as const;
export const NASA_VISUAL_RING_SCALE = 2.3;

/**
 * CELESTIAL PRESENTATION MULTIPLIER
 * ---------------------------------------------------------------------------
 * Henny wants every celestial body to read as 100x more imposing. A *literal*
 * 100x radius is not survivable in this engine: sector stars are authored at
 * 620 base radius (620 * 3.2 = 1,984 world units) and orbit at 4,560 * 2.1 =
 * 9,576 units, so a 100x radius (198,400) would engulf its own orbit, the
 * neighbouring sector (COSMIC_SECTOR_SIZE = 32,000) and every tuned flight,
 * warp and camera value owned by gameEngine/renderer/worldMath.
 *
 * So this multiplier is applied to the RENDERED celestial presentation:
 *   - the body group (surface mesh, atmosphere, rings, clouds, corona),
 *   - label anchor height, frustum-culling sphere and the screen-space black
 *     hole lens radius.
 * It is intentionally NOT applied to `CosmicBody.radius` (gravity, landing,
 * raycast, orbit distances) so planets stay approachable/enterable and the
 * engine's tuned traversal still works. The visual scale is capped by camera
 * distance (see CELESTIAL_VISUAL_SAFE_FRACTION) so a planet can never grow
 * around the player and swallow the camera.
 */
export const CELESTIAL_SIZE_MULTIPLIER = 300;

/**
 * A body's rendered radius is clamped to this fraction of the camera distance.
 * 0.72 keeps the visible surface ~28% of the way out, so no planet can ever
 * engulf the camera while its presentation scale grows toward 100x.
 */
export const CELESTIAL_VISUAL_SAFE_FRACTION = 0.72;

/**
 * HARD ANTI-OVERLAP RULE
 * ---------------------------------------------------------------------------
 * A rendered globe may never grow past this fraction of the distance to its
 * nearest celestial neighbour. Even two 300x bodies in a tight orbit therefore
 * always keep a visible gap, which permanently kills the "two planets merge
 * into one blinding white wall" failure seen in deep space.
 */
export const NEIGHBOR_VISUAL_SAFE_FRACTION = 0.42;

/**
 * STELLAR SIZE HIERARCHY
 * ---------------------------------------------------------------------------
 * A star must always out-rank every gas giant on screen. The largest authored
 * gas giant is Jupiter (config radius 560 * NASA_VISUAL_RADIUS_SCALE.gas 2.3 =
 * 1,288 world units). Every non-galaxy star base radius is therefore clamped to
 * at least 1.35x that (1,738.8), and stars use a wider presentation safe
 * fraction (0.975 vs 0.72) so that even when the distance safety cap binds, a
 * star's apparent radius is at least 1.354x a gas giant at the same distance.
 * Combined with the base clamp this guarantees the ratio in every cap regime:
 * both uncapped -> 0.975d vs 0.72d; both capped -> base ratio 1.35.
 */
export const STAR_TO_GAS_VISUAL_RATIO = 1.35;
const MAX_GAS_GIANT_CONFIG_RADIUS = 560; // Jupiter, the largest authored gas giant
const MIN_STAR_VISUAL_BASE_RADIUS =
  MAX_GAS_GIANT_CONFIG_RADIUS * NASA_VISUAL_RADIUS_SCALE.gas * STAR_TO_GAS_VISUAL_RATIO; // 1,738.8
const STAR_PRESENTATION_SAFE_FRACTION = 0.975;
/** Sector galaxies render their luminous core 35% larger than the seed radius. */
const GALAXY_CORE_RADIUS_BIAS = 1.35;
/** Only true galaxies (not outer star systems tagged 'galaxy') get core worlds. */
const GALAXY_CORE_MIN_RADIUS = 4000;


// =========================================================================
// DETERMINISTIC CELESTIAL PALETTE SYSTEM (10 authored surface identities)
// =========================================================================
export type CelestialPaletteKind =
  | 'orange_desert'
  | 'crimson'
  | 'verdant'
  | 'icy'
  | 'toxic'
  | 'violet_crystal'
  | 'ocean'
  | 'volcanic'
  | 'golden'
  | 'pale_moon';

export interface CelestialPalette {
  kind: CelestialPaletteKind;
  label: string;
  /** Debris / orbit line / body identity color. */
  baseHex: number;
  /** Night-side tone. */
  deepHex: number;
  /** Mid albedo. */
  midHex: number;
  /** Highlights, dunes, frost, veins. */
  highlightHex: number;
  atmoHex: number;
  auroraHex: number;
  ringHex: number;
  cloudHex: number;
  /** Whether this surface earns drifting cloud wisps. */
  cloudy: boolean;
}

export const CELESTIAL_PALETTES: Record<CelestialPaletteKind, CelestialPalette> = {
  orange_desert: {
    kind: 'orange_desert',
    label: 'AMBER DUNES',
    baseHex: 0xd2621c,
    deepHex: 0x51240a,
    midHex: 0xb9501a,
    highlightHex: 0xf6b26b,
    atmoHex: 0xfb923c,
    auroraHex: 0xffd6a5,
    ringHex: 0xfbbf24,
    cloudHex: 0xffe0b8,
    cloudy: true,
  },
  crimson: {
    kind: 'crimson',
    label: 'CRIMSON WASTES',
    baseHex: 0xb91c1c,
    deepHex: 0x3f0a0a,
    midHex: 0x8f1717,
    highlightHex: 0xf97373,
    atmoHex: 0xf87171,
    auroraHex: 0xff9fb0,
    ringHex: 0xfb7185,
    cloudHex: 0xffc9c9,
    cloudy: false,
  },
  verdant: {
    kind: 'verdant',
    label: 'VERDANT WORLD',
    baseHex: 0x15803d,
    deepHex: 0x04240f,
    midHex: 0x166534,
    highlightHex: 0x86efac,
    atmoHex: 0x4ade80,
    auroraHex: 0xa7f3d0,
    ringHex: 0x34d399,
    cloudHex: 0xf0fff7,
    cloudy: true,
  },
  icy: {
    kind: 'icy',
    label: 'GLACIAL SHELL',
    baseHex: 0x67c8e8,
    deepHex: 0x083344,
    midHex: 0x0e7490,
    highlightHex: 0xe0f7ff,
    atmoHex: 0x7dd3fc,
    auroraHex: 0xbae6fd,
    ringHex: 0x93e6ff,
    cloudHex: 0xffffff,
    cloudy: true,
  },
  toxic: {
    kind: 'toxic',
    label: 'TOXIC BIOSPHERE',
    baseHex: 0x7c9a1b,
    deepHex: 0x1a2403,
    midHex: 0x4d7c0f,
    highlightHex: 0xd9f99d,
    atmoHex: 0xbef264,
    auroraHex: 0xf0ffb0,
    ringHex: 0xd9f99d,
    cloudHex: 0xf3ffd6,
    cloudy: true,
  },
  violet_crystal: {
    kind: 'violet_crystal',
    label: 'VIOLET CRYSTAL',
    baseHex: 0x7c3aed,
    deepHex: 0x1e1036,
    midHex: 0x5b21b6,
    highlightHex: 0xe9d5ff,
    atmoHex: 0xc084fc,
    auroraHex: 0xf5d0fe,
    ringHex: 0xd8b4fe,
    cloudHex: 0xfaf0ff,
    cloudy: false,
  },
  ocean: {
    kind: 'ocean',
    label: 'OCEAN WORLD',
    baseHex: 0x0e7490,
    deepHex: 0x052e42,
    midHex: 0x075985,
    highlightHex: 0x7dd3fc,
    atmoHex: 0x38bdf8,
    auroraHex: 0xa5f3fc,
    ringHex: 0x67e8f9,
    cloudHex: 0xffffff,
    cloudy: true,
  },
  volcanic: {
    kind: 'volcanic',
    label: 'VOLCANIC FORGE',
    baseHex: 0x9a3412,
    deepHex: 0x180d08,
    midHex: 0x7c2d12,
    highlightHex: 0xfb923c,
    atmoHex: 0xf97316,
    auroraHex: 0xffedd5,
    ringHex: 0xfb923c,
    cloudHex: 0xffc7a8,
    cloudy: false,
  },
  golden: {
    kind: 'golden',
    label: 'GILDED DESERT',
    baseHex: 0xd4a017,
    deepHex: 0x3b2a05,
    midHex: 0xa16207,
    highlightHex: 0xfef9c3,
    atmoHex: 0xfacc15,
    auroraHex: 0xfef08a,
    ringHex: 0xfde68a,
    cloudHex: 0xfff8d6,
    cloudy: true,
  },
  pale_moon: {
    kind: 'pale_moon',
    label: 'PALE MOON',
    baseHex: 0x94a3b8,
    deepHex: 0x1e293b,
    midHex: 0x64748b,
    highlightHex: 0xf8fafc,
    atmoHex: 0x94a3b8,
    auroraHex: 0xe2e8f0,
    ringHex: 0xcbd5e1,
    cloudHex: 0xffffff,
    cloudy: false,
  },
};

export const CELESTIAL_PALETTE_ORDER: CelestialPaletteKind[] = [
  'orange_desert',
  'crimson',
  'verdant',
  'icy',
  'toxic',
  'violet_crystal',
  'ocean',
  'volcanic',
  'golden',
  'pale_moon',
];

/**
 * Deterministic cross-platform FNV-style hash used for palette, ring, cloud and
 * aurora selection so the same body always renders identically every session.
 */
export function hashCelestialKey(key: string, salt = 0): number {
  let h = (2166136261 ^ Math.imul(salt + 1, 16777619)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function makeDeterministicRng(seedKey: string): () => number {
  let s = (Math.floor(hashCelestialKey(seedKey, 97) * 4294967296) >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const PALETTES_BY_TEX_KIND: Partial<Record<string, CelestialPaletteKind[]>> = {
  // Authored identities win over pure randomness so amber planets never turn
  // blue: Mars/Amber-Dusk is always warm, ocean worlds stay oceanic, etc.
  mars: ['orange_desert'],
  venus: ['golden', 'orange_desert', 'toxic'],
  titan: ['orange_desert', 'golden', 'crimson'],
  io: ['volcanic', 'toxic', 'golden'],
  pyros: ['volcanic'],
  neptune: ['ocean', 'verdant', 'icy'],
  uranus: ['icy', 'ocean', 'violet_crystal'],
  cryo: ['icy', 'violet_crystal', 'ocean'],
  europa: ['icy', 'pale_moon'],
  mercury: ['pale_moon', 'volcanic'],
  moon: ['pale_moon', 'crimson'],
  pluto: ['pale_moon', 'icy'],
};

/** Deterministic per-body palette selection with authored semantic hints. */
export function resolveCelestialPalette(
  id: string,
  texKind?: string | null,
): CelestialPaletteKind {
  const options = texKind ? PALETTES_BY_TEX_KIND[texKind] : undefined;
  if (options && options.length > 0) {
    const index = Math.floor(hashCelestialKey(id, 5) * options.length) % options.length;
    return options[index];
  }
  const index =
    Math.floor(hashCelestialKey(id, 5) * CELESTIAL_PALETTE_ORDER.length) %
    CELESTIAL_PALETTE_ORDER.length;
  return CELESTIAL_PALETTE_ORDER[index];
}

export interface GasGiantPalette {
  key: string;
  colA: number;
  colB: number;
  colC: number;
  aurora: number;
  hasStormSpot: boolean;
}

export const GAS_GIANT_PALETTES: GasGiantPalette[] = [
  { key: 'amber', colA: 0xd8b384, colB: 0x9b5a34, colC: 0xf2dfc2, aurora: 0xffb86b, hasStormSpot: true },
  { key: 'golden', colA: 0xe6d29c, colB: 0xb8965c, colC: 0xf6e8be, aurora: 0xfde68a, hasStormSpot: false },
  { key: 'emerald', colA: 0x9ad6b0, colB: 0x2f7d5b, colC: 0xe2fff0, aurora: 0x6ee7b7, hasStormSpot: false },
  { key: 'ocean', colA: 0x8fc7e8, colB: 0x1d5c9e, colC: 0xdff3ff, aurora: 0x7dd3fc, hasStormSpot: true },
  { key: 'crimson', colA: 0xd98f7a, colB: 0x8a2c2c, colC: 0xffd9c7, aurora: 0xfb7185, hasStormSpot: true },
  { key: 'violet', colA: 0xc4b5fd, colB: 0x6d28d9, colC: 0xf3e8ff, aurora: 0xe9d5ff, hasStormSpot: false },
  { key: 'ice', colA: 0xd6f0ff, colB: 0x5d8aa8, colC: 0xffffff, aurora: 0xbfe9ff, hasStormSpot: false },
  { key: 'toxic', colA: 0xd3e07e, colB: 0x5c7a12, colC: 0xf4ffd6, aurora: 0xd9f99d, hasStormSpot: false },
];

export function pickGasGiantPalette(id: string, texKind?: string | null): GasGiantPalette {
  switch (texKind) {
    case 'jupiter':
      return GAS_GIANT_PALETTES[0];
    case 'saturn':
      return GAS_GIANT_PALETTES[1];
    case 'neptune':
      return GAS_GIANT_PALETTES[3];
    case 'uranus':
      return GAS_GIANT_PALETTES[6];
    case 'titan':
    case 'venus':
      return GAS_GIANT_PALETTES[1];
    default: {
      const index = Math.floor(hashCelestialKey(id, 23) * GAS_GIANT_PALETTES.length) % GAS_GIANT_PALETTES.length;
      return GAS_GIANT_PALETTES[index];
    }
  }
}

export interface CosmicBody {
  id: string;
  name: string;
  subtitle: string;
  kind: 'earth' | 'rocky' | 'gas' | 'star' | 'blackhole';
  categoryTag?: 'star' | 'planet' | 'gas' | 'moon' | 'blackhole' | 'galaxy';
  isEarth: boolean;
  canLand: boolean;
  group: THREE.Group;
  mesh: THREE.Mesh | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  basePos: THREE.Vector3;
  radius: number;
  mass: number;
  spinRate: number;
  integrity: number; // 0..100
  sliced: boolean;
  shattered: boolean;
  canDestroy: boolean;
  baseVertices?: Float32Array;
  baseColor: THREE.Color;
  sliceProgress: number;
  implodeTimer: number;
  imploded: boolean;
  halfA?: THREE.Group;
  halfB?: THREE.Group;
  halfVelA?: THREE.Vector3;
  halfVelB?: THREE.Vector3;
  cutSweepAccum: number;
  lastHitLocal?: THREE.Vector3;
  lastHitWorld?: THREE.Vector3;
  lastSweepDir?: THREE.Vector3;
  // Keplerian orbital parameters
  parentId?: string;
  orbitA: number;
  orbitEcc: number;
  orbitInclination: number;
  orbitAngle: number;
  orbitSpeed: number;
  orbitLine?: THREE.LineLoop;
  ringMesh?: THREE.Mesh;
  gasShellMaterial?: THREE.ShaderMaterial;
  cloudShell?: THREE.Mesh;
  coreMesh?: THREE.Mesh;
  tkDetached?: boolean;
  starDirUniform?: { value: THREE.Vector3 };
  gasTimeUniform?: { value: number };
  atmoTimeUniform?: { value: number };
  /**
   * Rendered presentation scale (1 .. CELESTIAL_SIZE_MULTIPLIER). Physics,
   * gravity, landing and raycasts always use `radius`, never this value.
   */
  visualScale: number;
  /** radius * visualScale, used for labels, culling and screen-space lensing. */
  visualRadius: number;
  ownedMaterials?: THREE.Material[];
  flareSprite?: THREE.Sprite;
  farGlowSprite?: THREE.Sprite;
  blackHoleHalo?: THREE.Sprite;
  /** Ghostly materialization progress (0 = invisible, 1 = fully real). */
  reveal: number;
  /** Ghostly dissolution timer (-1 = not dissolving). */
  dissolve: number;
  /** Original material opacities so reveal can fade without losing authored values. */
  baseOpacities?: Map<THREE.Material, number>;
}

interface InteractiveStar {
  id: string;
  name: string;
  pos: THREE.Vector3;
  colorHex: number;
  seed: number;
  spawnedPlanets: boolean;
  mesh: THREE.Mesh;
  flareSprite?: THREE.Sprite;
}

interface OrbitingSatellite {
  group: THREE.Group;
  orbitAngle: number;
  orbitR: number;
  orbitSpeed: number;
  inclination: number;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  maxScale: number;
  life: number;
  maxLife: number;
}

interface CosmicExplosionFlash {
  group: THREE.Group;
  flash: THREE.Sprite;
  shell: THREE.Mesh;
  fireSprites: THREE.Sprite[];
  life: number;
  maxLife: number;
  /** Expanding heat-haze plasma ring (reuses the molten-crack explosion shader). */
  haze: THREE.Mesh | null;
  /** HDR additive ejecta sparks that bloom through the composer. */
  sparks: THREE.Points | null;
  sparkVel: Float32Array | null;
}

interface CosmicBlastWave {
  origin: THREE.Vector3;
  radius: number;
  previousRadius: number;
  maxRadius: number;
  speed: number;
  power: number;
  life: number;
  sourceId: string;
}

interface RoguePlanetoid {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  mass: number;
  life: number;
}

interface MicroSingularity {
  group: THREE.Group;
  disk: THREE.Mesh;
  pos: THREE.Vector3;
  mass: number;
  radius: number;
  life: number;
  /** Secondary counter-rotating accretion layer. */
  disk2?: THREE.Mesh;
  /** Tight photon-sphere ring hugging the event horizon. */
  photon?: THREE.Mesh;
  /** Boiling plasma sleeve around the photon sphere. */
  aura?: THREE.Mesh;
  /** Bloom-friendly additive halo sprite. */
  glow?: THREE.Sprite;
  jetTop?: THREE.Mesh;
  jetBot?: THREE.Mesh;
  /** Lensing shell that bends the procedural sky around the silhouette. */
  lens?: THREE.Mesh;
  /** Every per-frame ShaderMaterial owned by this singularity. */
  mats?: THREE.ShaderMaterial[];
  spin?: number;
}

interface SupernovaRemnant {
  group: THREE.Group;
  core: THREE.Mesh;
  coreGlow: THREE.Sprite;
  shell: THREE.Mesh;
  dust: THREE.Points;
  velocities: Float32Array;
  coreGeomRadius: number;
  life: number;
  maxLife: number;
  /** Dedicated fade clock for the smooth shock shell (it outlives nothing). */
  shellLife: number;
  shellMaxLife: number;
  shellAlive: boolean;
}

export interface SpaceGravitySample {
  gx: number;
  gy: number;
  gz: number;
  nearestBody: CosmicBody | null;
  surfaceAltitude: number;
  surfaceNormal: THREE.Vector3;
  onSurface: boolean;
  enteredEarthAtmosphere: boolean;
  pulledIntoBlackHole: boolean;
  enteredSingularityHorizon: boolean;
  nearestBlackHoleName: string;
  insideSun: boolean;
  nearestStarName: string;
  insideBlackHole: boolean;
  landingCandidate: CosmicBody | null;
}

export interface CosmicRaycastHit {
  body: CosmicBody;
  point: THREE.Vector3;
  distance: number;
  normal: THREE.Vector3;
}

export interface TargetedStarInfo {
  id: string;
  name: string;
  pos: THREE.Vector3;
  distance: number;
  category?: SpaceWaypoint['category'];
}

export interface CosmicDestructionEvent {
  kind: 'slice' | 'shatter';
  body: CosmicBody;
  starDestroyed: boolean;
  /** 0..1 screen-shake / trauma impulse the camera rig should consume. */
  shakeStrength?: number;
  /** 0..1 extra hitstop hint for heavy shatters. */
  hitstopSec?: number;
  /** World-space blast origin (already copied, safe to keep). */
  x?: number;
  y?: number;
  z?: number;
}

/** Fired for every celestial detonation with a ready-to-use shake strength. */
export interface CosmicExplosionEvent {
  bodyId: string;
  name: string;
  kind: CosmicBody['kind'];
  starDestroyed: boolean;
  x: number;
  y: number;
  z: number;
  radius: number;
  /** 0..1 — feed straight into `destructionFx.addTrauma(strength)` + camera trauma. */
  strength: number;
  /** Suggested hitstop seconds (0 for distant/small bodies). */
  hitstopSec: number;
}

export interface CosmicSandbox {
  root: THREE.Group;
  bodies: CosmicBody[];
  setVisible: (visible: boolean) => void;
  setShowOrbitLines: (visible: boolean) => void;
  setMaxViewDistance: (dist: number) => void;
  setOptimizedDestruction: (enabled: boolean) => void;
  setOnDestructionEvent: (cb: ((ev: CosmicDestructionEvent) => void) | null) => void;
  /** Real detonation hook: shake strength + hitstop for planet / star explosions. */
  setOnExplosion: (cb: ((ev: CosmicExplosionEvent) => void) | null) => void;
  getEarthSpawnPoint: () => THREE.Vector3;
  getBodyById: (id: string) => CosmicBody | null;
  getWaypoints: (playerPos: THREE.Vector3) => SpaceWaypoint[];
  getWaypointPosition: (id: string) => THREE.Vector3 | null;
  getHostStarDirection: (body: CosmicBody) => THREE.Vector3;
  activateStarSystem: (starId: string) => string | null;
  findTargetedStar: (origin: THREE.Vector3, dir: THREE.Vector3) => TargetedStarInfo | null;
  findTargetedWarpTarget: (origin: THREE.Vector3, dir: THREE.Vector3) => TargetedStarInfo | null;
  getBlackHoleScreenLensing: (camera: THREE.PerspectiveCamera) => BlackHoleLensScreenHole[];
  updateStarBloomGlare: (playerPos: THREE.Vector3, bloomIntensity: number) => { bloomBoost: number; exposureBoost: number };
  getSpaceOptics: (playerPos: THREE.Vector3, elapsed: number) => PlanetaryOpticsSpec | null;
  sampleGravityAndCollision: (px: number, py: number, pz: number) => SpaceGravitySample;
  raycastBodies: (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, radiusScale?: number) => CosmicRaycastHit | null;
  carvePlanetPolygon: (
    body: CosmicBody,
    hitWorld: THREE.Vector3,
    power: number,
    isDarkCel: boolean,
    beamDirWorld?: THREE.Vector3,
    isSuperBeam?: boolean,
  ) => { sliced: boolean; shattered: boolean; message?: string };
  slicePlanetInHalf: (
    body: CosmicBody,
    cutNormalWorld: THREE.Vector3,
    isDarkCel: boolean,
  ) => { sliced: boolean; shattered: boolean; message?: string };
  shatterPlanet: (body: CosmicBody) => void;
  spawnMicroBlackHole: (pos: THREE.Vector3) => void;
  spawnWhiteHole: (pos: THREE.Vector3) => void;
  getWhiteHole: () => { pos: THREE.Vector3; radius: number } | null;
  consumeWhiteHole: () => void;
  spawnGalaxyAt: (pos: THREE.Vector3) => void;
  spawnPlanetAt: (pos: THREE.Vector3) => CosmicBody | null;
  annihilateNearestBlackHole: (origin: THREE.Vector3, dir: THREE.Vector3) => string | null;
  realityObliterate: (origin: THREE.Vector3, isDarkCel: boolean) => { destroyed: number; names: string[] };
  triggerCosmicNova: (origin: THREE.Vector3, isDarkCel: boolean) => string;
  launchRogueMoon: (origin: THREE.Vector3, dir: THREE.Vector3, isDarkCel: boolean) => void;
  telekinesisHoldBody: (body: CosmicBody, targetWorld: THREE.Vector3, dt: number) => void;
  telekinesisThrowBody: (body: CosmicBody, throwVel: THREE.Vector3) => void;
  restoreAllPlanets: () => void;
  getDestroyedBodyIds: () => string[];
  getProjectedLabels: (camera: THREE.Camera, width: number, height: number, playerPos: THREE.Vector3) => SpacePlanetLabel[];
  update: (dt: number, elapsed: number, playerPos?: THREE.Vector3, frustum?: THREE.Frustum | null) => void;
  dispose: () => void;
}

// =========================================================================
// PROCEDURAL PLANET & MOLTEN CORE TEXTURES
// =========================================================================
function createPlanetTexture(
  kind:
    | 'earth'
    | 'moon'
    | 'mercury'
    | 'venus'
    | 'mars'
    | 'neptune'
    | 'uranus'
    | 'pluto'
    | 'titan'
    | 'europa'
    | 'io'
    | 'pyros'
    | 'cryo',
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  if (kind === 'earth') {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#dbeafe');
    grad.addColorStop(0.11, '#0b3b75');
    grad.addColorStop(0.5, '#072b5e');
    grad.addColorStop(0.89, '#0b3b75');
    grad.addColorStop(1, '#dbeafe');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    const landShapes = [
      [115, 92, 62, 34, '#2d7a47'],
      [148, 152, 36, 42, '#3d8b40'],
      [272, 86, 74, 30, '#367d49'],
      [285, 138, 44, 42, '#8a7a3f'],
      [392, 96, 68, 34, '#3e8446'],
      [422, 168, 34, 22, '#9c6e3b'],
    ] as const;
    for (const [x, y, rx, ry, col] of landShapes) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.38)';
    for (let i = 0; i < 36; i++) {
      const cx = (i * 53) % 512;
      const cy = 28 + ((i * 37) % 200);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 24 + (i % 4) * 14, 4 + (i % 3) * 3, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'moon' || kind === 'mercury' || kind === 'pluto') {
    ctx.fillStyle = kind === 'moon' ? '#a1a6af' : kind === 'pluto' ? '#c8b49d' : '#857d75';
    ctx.fillRect(0, 0, 512, 256);
    if (kind === 'pluto') {
      ctx.fillStyle = 'rgba(241, 229, 214, 0.65)';
      ctx.beginPath();
      ctx.ellipse(240, 128, 72, 54, -0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 110; i++) {
      const x = ((i * 97 + 19) * 3) % 512;
      const y = ((i * 59 + 11) * 3) % 256;
      const r = 3 + (i % 14);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(55,58,64,0.45)' : 'rgba(220,224,232,0.22)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245,248,255,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  } else if (kind === 'venus' || kind === 'titan') {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, kind === 'titan' ? '#e7b15c' : '#f5d89a');
    grad.addColorStop(0.5, kind === 'titan' ? '#c9802f' : '#e6b868');
    grad.addColorStop(1, kind === 'titan' ? '#b36b22' : '#c8883a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(255,244,212,0.22)';
    for (let i = 0; i < 24; i++) {
      ctx.fillRect(0, i * 11, 512, 3 + (i % 4));
    }
  } else if (kind === 'mars') {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#f1f5f9');
    grad.addColorStop(0.09, '#b84c2c');
    grad.addColorStop(0.5, '#cc5a33');
    grad.addColorStop(0.91, '#a64123');
    grad.addColorStop(1, '#f1f5f9');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 42; i++) {
      const x = (i * 73) % 512;
      const y = 30 + ((i * 41) % 196);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(92,30,15,0.42)' : 'rgba(235,140,95,0.24)';
      ctx.beginPath();
      ctx.ellipse(x, y, 16 + (i % 18), 8 + (i % 9), 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'uranus' || kind === 'cryo') {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#67e8f9');
    grad.addColorStop(0.5, kind === 'cryo' ? '#38bdf8' : '#7dd3fc');
    grad.addColorStop(1, '#0e7490');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    for (let i = 0; i < 14; i++) {
      ctx.fillRect(0, 14 + i * 17, 512, 2);
    }
  } else if (kind === 'europa') {
    ctx.fillStyle = '#dce6ef';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = 'rgba(130, 72, 48, 0.55)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 45; i++) {
      ctx.beginPath();
      ctx.moveTo((i * 47) % 512, (i * 23) % 256);
      ctx.lineTo(((i * 91) + 120) % 512, ((i * 61) + 80) % 256);
      ctx.stroke();
    }
  } else if (kind === 'io' || kind === 'pyros') {
    ctx.fillStyle = kind === 'pyros' ? '#450a0a' : '#eab308';
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 56; i++) {
      const x = (i * 71) % 512;
      const y = (i * 43) % 256;
      ctx.fillStyle = kind === 'pyros' ? '#ff5722' : i % 2 === 0 ? '#991b1b' : '#fef08a';
      ctx.beginPath();
      ctx.arc(x, y, 4 + (i % 10), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Neptune supersonic deep-blue storm bands
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#1e3a8a');
    grad.addColorStop(0.25, '#2563eb');
    grad.addColorStop(0.5, '#1d4ed8');
    grad.addColorStop(0.75, '#3b82f6');
    grad.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(186,230,253,0.28)';
    for (let i = 0; i < 18; i++) {
      ctx.fillRect(0, 18 + i * 13, 512, 2 + (i % 3));
    }
    ctx.fillStyle = 'rgba(15,23,66,0.62)';
    ctx.beginPath();
    ctx.ellipse(290, 148, 34, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Procedural surface map for the 10 authored palettes. Each palette gets a
 * distinct geology (dunes, maria, forests, ice cracks, acid pools, crystal
 * facets, oceans, lava veins, gilded ergs, cratered regolith) so no two
 * celestial bodies in a system read as the same gradient ball.
 */
function createPaletteSurfaceTexture(kind: CelestialPaletteKind): THREE.CanvasTexture {
  const pal = CELESTIAL_PALETTES[kind];
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rnd = makeDeterministicRng(`palette-surface:${kind}`);
  const css = (hex: number, a = 1) =>
    `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;
  const pick = (list: number[]) => list[Math.floor(rnd() * list.length) % list.length];
  const warm = [pal.baseHex, pal.midHex, pal.highlightHex, pal.deepHex];

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, css(pal.deepHex));
  bg.addColorStop(0.24, css(pal.midHex));
  bg.addColorStop(0.5, css(pal.baseHex));
  bg.addColorStop(0.78, css(pal.midHex));
  bg.addColorStop(1, css(pal.deepHex));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Broad tectonic albedo patches.
  for (let i = 0; i < 140; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const rx = 14 + rnd() * 92;
    const ry = 8 + rnd() * 46;
    ctx.fillStyle = css(pick(warm), 0.05 + rnd() * 0.17);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine regolith grain.
  for (let i = 0; i < 950; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const s = 0.7 + rnd() * 2.1;
    ctx.fillStyle = css(rnd() > 0.5 ? pal.highlightHex : pal.deepHex, 0.05 + rnd() * 0.12);
    ctx.fillRect(x, y, s, s);
  }

  if (kind === 'orange_desert' || kind === 'golden') {
    // Wind-carved dune arcs.
    for (let i = 0; i < 34; i++) {
      const y0 = (i / 34) * H + (rnd() - 0.5) * 10;
      ctx.strokeStyle = css(i % 3 === 0 ? pal.highlightHex : pal.deepHex, 0.12 + rnd() * 0.18);
      ctx.lineWidth = 1 + rnd() * 4;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 16) {
        const y = y0 + Math.sin(x * 0.026 + i * 1.7) * 9 + Math.sin(x * 0.009 + i) * 14;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // Dark canyon scars.
    for (let i = 0; i < 9; i++) {
      ctx.strokeStyle = css(pal.deepHex, 0.24);
      ctx.lineWidth = 2 + rnd() * 5;
      ctx.beginPath();
      ctx.moveTo(rnd() * W, rnd() * H);
      ctx.bezierCurveTo(rnd() * W, rnd() * H, rnd() * W, rnd() * H, rnd() * W, rnd() * H);
      ctx.stroke();
    }
  } else if (kind === 'crimson') {
    for (let i = 0; i < 16; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      ctx.fillStyle = css(pal.deepHex, 0.16 + rnd() * 0.2);
      ctx.beginPath();
      ctx.ellipse(x, y, 22 + rnd() * 74, 12 + rnd() * 36, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 22; i++) {
      ctx.strokeStyle = css(pal.highlightHex, 0.2 + rnd() * 0.2);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rnd() * W, rnd() * H);
      ctx.lineTo(rnd() * W, rnd() * H);
      ctx.stroke();
    }
  } else if (kind === 'verdant' || kind === 'ocean') {
    // Continents / archipelagos.
    const landHex = kind === 'verdant' ? pal.deepHex : 0x3f6212;
    for (let i = 0; i < 20; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      ctx.fillStyle = css(rnd() > 0.4 ? landHex : pal.midHex, 0.24 + rnd() * 0.24);
      ctx.beginPath();
      ctx.ellipse(x, y, 26 + rnd() * 70, 16 + rnd() * 40, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // River veins.
    for (let i = 0; i < 26; i++) {
      ctx.strokeStyle = css(pal.highlightHex, 0.18 + rnd() * 0.2);
      ctx.lineWidth = 1 + rnd() * 2;
      ctx.beginPath();
      ctx.moveTo(rnd() * W, rnd() * H);
      ctx.bezierCurveTo(rnd() * W, rnd() * H, rnd() * W, rnd() * H, rnd() * W, rnd() * H);
      ctx.stroke();
    }
  } else if (kind === 'icy') {
    for (let i = 0; i < 46; i++) {
      ctx.strokeStyle = css(i % 3 === 0 ? pal.highlightHex : pal.deepHex, 0.16 + rnd() * 0.24);
      ctx.lineWidth = 0.8 + rnd() * 2.4;
      ctx.beginPath();
      ctx.moveTo(rnd() * W, rnd() * H);
      ctx.lineTo(rnd() * W, rnd() * H);
      ctx.stroke();
    }
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = css(pal.highlightHex, 0.12 + rnd() * 0.16);
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 20 + rnd() * 60, 8 + rnd() * 26, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'toxic') {
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = css(pal.highlightHex, 0.1 + rnd() * 0.16);
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 14 + rnd() * 54, 9 + rnd() * 30, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 14; i++) {
      ctx.strokeStyle = css(pal.deepHex, 0.2);
      ctx.lineWidth = 2 + rnd() * 4;
      ctx.beginPath();
      ctx.arc(rnd() * W, rnd() * H, 14 + rnd() * 42, 0, Math.PI * 1.5);
      ctx.stroke();
    }
  } else if (kind === 'violet_crystal') {
    for (let i = 0; i < 120; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const s = 10 + rnd() * 36;
      ctx.fillStyle = css(pick([pal.baseHex, pal.midHex, pal.highlightHex, pal.deepHex]), 0.1 + rnd() * 0.2);
      ctx.strokeStyle = css(pal.highlightHex, 0.16 + rnd() * 0.2);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y - s * 0.6);
      ctx.lineTo(x + s * 0.55, y + s * 0.45);
      ctx.lineTo(x - s * 0.55, y + s * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  } else if (kind === 'volcanic') {
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = css(pal.deepHex, 0.2 + rnd() * 0.24);
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 24 + rnd() * 70, 14 + rnd() * 40, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 30; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      ctx.strokeStyle = css(pal.highlightHex, 0.35 + rnd() * 0.35);
      ctx.lineWidth = 1 + rnd() * 2.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + 30, y - 20, x - 20, y + 26, x + (rnd() - 0.5) * 90, y + (rnd() - 0.5) * 60);
      ctx.stroke();
    }
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = css(0xfff1d0, 0.35);
      ctx.beginPath();
      ctx.arc(rnd() * W, rnd() * H, 2 + rnd() * 5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'pale_moon') {
    for (let i = 0; i < 120; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const r = 2 + rnd() * 14;
      ctx.fillStyle = css(pal.deepHex, 0.12 + rnd() * 0.16);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = css(pal.highlightHex, 0.22);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.12, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Latitude haze bands shared by every palette.
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = css(i % 2 === 0 ? pal.highlightHex : pal.deepHex, 0.03 + rnd() * 0.04);
    ctx.fillRect(0, (i / 10) * H, W, 3 + rnd() * 9);
  }

  // Drifting cloud wisps for habitable / hazy palettes.
  if (pal.cloudy) {
    for (let i = 0; i < 46; i++) {
      const x = rnd() * W;
      const y = 18 + rnd() * (H - 36);
      ctx.fillStyle = css(pal.cloudHex, 0.06 + rnd() * 0.1);
      ctx.beginPath();
      ctx.ellipse(x, y, 26 + rnd() * 78, 4 + rnd() * 12, (rnd() - 0.5) * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ice caps on worlds that plausibly hold them.
  if (kind === 'ocean' || kind === 'verdant' || kind === 'icy' || kind === 'golden') {
    const capH = kind === 'icy' ? 44 : 22;
    const cap = ctx.createLinearGradient(0, 0, 0, capH);
    cap.addColorStop(0, css(0xffffff, kind === 'icy' ? 0.8 : 0.5));
    cap.addColorStop(1, css(0xffffff, 0));
    ctx.fillStyle = cap;
    ctx.fillRect(0, 0, W, capH);
    const capB = ctx.createLinearGradient(0, H, 0, H - capH);
    capB.addColorStop(0, css(0xffffff, kind === 'icy' ? 0.8 : 0.5));
    capB.addColorStop(1, css(0xffffff, 0));
    ctx.fillStyle = capB;
    ctx.fillRect(0, H - capH, W, capH);
  }

  // Longitude seam wrap guard: darken the extremes slightly so the texture
  // wrapping at 0/512 is never visible as a bright stripe.
  const seam = ctx.createLinearGradient(0, 0, W, 0);
  seam.addColorStop(0, 'rgba(0,0,0,0.16)');
  seam.addColorStop(0.06, 'rgba(0,0,0,0)');
  seam.addColorStop(0.94, 'rgba(0,0,0,0)');
  seam.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = seam;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createMoltenCoreTexture(): THREE.CanvasTexture {  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.2, '#fef08a');
  g.addColorStop(0.45, '#fb923c');
  g.addColorStop(0.74, '#dc2626');
  g.addColorStop(0.9, '#450a0a');
  g.addColorStop(1, '#1c1917');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(255, 240, 160, 0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(128, 128);
    ctx.lineTo(128 + Math.cos(a) * 116, 128 + Math.sin(a) * 116);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSaturnRingTexture(hueBias: 'gold' | 'ice' = 'gold'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  for (let x = 0; x < 512; x++) {
    const u = x / 512;
    const cassini = u > 0.58 && u < 0.65 ? 0.08 : 1.0;
    const band = (0.55 + 0.45 * Math.sin(u * 90) * Math.cos(u * 29)) * cassini;
    const edge = Math.sin(u * Math.PI);
    const alpha = Math.max(0, Math.min(0.92, band * edge * 0.92));
    if (hueBias === 'ice') {
      const r = Math.round(145 + u * 55);
      const g = Math.round(205 + Math.sin(u * 36) * 24);
      const b = Math.round(240);
      ctx.fillStyle = `rgba(${r},${g},${b},${alpha * 0.68})`;
    } else {
      const r = Math.round(215 + u * 28);
      const g = Math.round(188 + Math.sin(u * 40) * 18);
      const b = Math.round(145 + u * 20);
      ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
    }
    ctx.fillRect(x, 0, 1, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGasGiantShaderMaterial(
  colA: number,
  colB: number,
  colC: number,
  hasStormSpot: boolean,
  starDirUniform: { value: THREE.Vector3 },
  auroraHex = 0x7dd3fc,
  auroraStrength = 0.16,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColA: { value: new THREE.Color(colA) },
      uColB: { value: new THREE.Color(colB) },
      uColC: { value: new THREE.Color(colC) },
      uStorm: { value: hasStormSpot ? 1.0 : 0.0 },
      uStarDir: starDirUniform,
      uShellOpacity: { value: 1.0 },
      uAuroraCol: { value: new THREE.Color(auroraHex) },
      uAuroraStrength: { value: auroraStrength },
    },
    transparent: true,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      void main() {
        vUv = uv;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColA;
      uniform vec3 uColB;
      uniform vec3 uColC;
      uniform float uStorm;
      uniform vec3 uStarDir;
      uniform float uShellOpacity;
      uniform vec3 uAuroraCol;
      uniform float uAuroraStrength;
      varying vec2 vUv;
      varying vec3 vNormalW;
      void main() {
        float lat = vUv.y;
        float shear = sin(lat * 26.0) * 0.06;
        float lon = vUv.x + uTime * (0.015 + shear * 0.25);
        float band1 = sin(lat * 34.0 + sin(lon * 18.0 + lat * 12.0) * 0.45) * 0.5 + 0.5;
        float band2 = cos(lat * 64.0 - sin(lon * 28.0) * 0.35) * 0.5 + 0.5;
        vec3 col = mix(uColA, uColB, band1);
        col = mix(col, uColC, band2 * 0.42);
        float band3 = sin(lat * 13.0 + sin(lon * 7.0 + uTime * 0.08) * 1.7) * 0.5 + 0.5;
        col = mix(col, uColC, band3 * 0.2);
        if (uStorm > 0.5) {
          vec2 d = vec2(fract(lon - 0.32) - 0.5, (lat - 0.36) * 2.1);
          float spot = exp(-dot(d, d) * 180.0);
          col = mix(col, vec3(0.84, 0.28, 0.16), spot * 0.9);
        }
        float ndl = dot(normalize(vNormalW), normalize(uStarDir));
        float dayLit = smoothstep(-0.22, 0.26, ndl);
        float sunAmt = pow(smoothstep(-0.18, 0.92, ndl), 0.92);
        float termBand = exp(-pow((ndl + 0.02) * 6.5, 2.0));
        vec3 nightCol = col * 0.014;
        vec3 dayCol = col * (0.04 + sunAmt * 1.15 + max(ndl, 0.0) * 0.22);
        vec3 duskScatter = mix(vec3(0.95, 0.45, 0.18), uColC, 0.4) * col * termBand * 0.48;

        // Polar aurora curtains hug the magnetic poles and drift slowly.
        float latAbs = abs(lat - 0.5) * 2.0;
        float polar = smoothstep(0.72, 0.995, latAbs);
        float curtain = sin(lon * 46.0 + uTime * 0.55 + sin(lat * 24.0 + uTime * 0.3) * 2.2) * 0.5 + 0.5;
        vec3 aurora = uAuroraCol * polar * (0.22 + curtain * 1.05) * uAuroraStrength;
        dayCol += aurora;
        nightCol += aurora * 0.24;

        gl_FragColor = vec4(mix(nightCol, dayCol, dayLit) + duskScatter, uShellOpacity);
      }
    `,
  });
}

function createPlanetTerminatorMaterial(
  tex: THREE.Texture | undefined,
  isEarth: boolean,
  atmoColorHex: number | undefined,
  starDirUniform: { value: THREE.Vector3 },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    vertexColors: true,
    roughness: isEarth ? 0.56 : 0.8,
    metalness: 0.08,
  });
  const atmoColor = new THREE.Color(atmoColorHex ?? 0x38bdf8);
  const hasAtmoVal = atmoColorHex !== undefined ? 1.0 : 0.0;
  mat.customProgramCacheKey = () => 'cel-planet-terminator-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStarDir = starDirUniform;
    shader.uniforms.uTerminatorAtmo = { value: atmoColor };
    shader.uniforms.uHasAtmo = { value: hasAtmoVal };

    shader.vertexShader = shader.vertexShader
      .replace(
        'void main() {',
        'varying vec3 vPlanetWorldNormal;\nvarying vec3 vPlanetWorldPos;\nvoid main() {',
      )
      .replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nvPlanetWorldNormal = normalize(mat3(modelMatrix) * objectNormal);',
      )
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvPlanetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        'varying vec3 vViewPosition;',
        'uniform vec3 uStarDir;\nuniform vec3 uTerminatorAtmo;\nuniform float uHasAtmo;\nvarying vec3 vPlanetWorldNormal;\nvarying vec3 vPlanetWorldPos;\nvarying vec3 vViewPosition;',
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 pN = normalize(vPlanetWorldNormal);
        vec3 pL = normalize(uStarDir);
        vec3 pV = normalize(cameraPosition - vPlanetWorldPos);
        float pNdl = dot(pN, pL);
        float dayLit = smoothstep(-0.22, 0.24, pNdl);
        float softLit = pow(smoothstep(-0.18, 0.92, pNdl), 0.92);
        float lambert = max(pNdl, 0.0);
        float viewFresnel = pow(1.0 - max(dot(pN, pV), 0.0), 3.0);
        float termBand = exp(-pow((pNdl + 0.02) * 6.8, 2.0));
        vec3 duskTint = mix(vec3(0.95, 0.42, 0.16), uTerminatorAtmo, 0.55);
        vec3 albedo = diffuseColor.rgb;
        vec3 nightCol = albedo * 0.015;
        vec3 dayCol = albedo * (0.04 + 1.18 * softLit + 0.22 * lambert) + uTerminatorAtmo * (viewFresnel * dayLit * 0.22 * uHasAtmo);
        vec3 terminatorGlow = duskTint * albedo * termBand * (0.24 + 0.34 * uHasAtmo);
        float moltenHeat = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - 1.0;
        vec3 moltenGlow = albedo * max(0.0, moltenHeat) * 0.85;
        outgoingLight = mix(nightCol, dayCol, dayLit) + terminatorGlow + moltenGlow;
        #include <opaque_fragment>`,
      );
  };
  return mat;
}

function createPlanetAtmoMaterial(
  atmoColorHex: number,
  starDirUniform: { value: THREE.Vector3 },
  auroraColorHex?: number,
  timeUniform?: { value: number },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(atmoColorHex) },
      uStarDir: starDirUniform,
      uAuroraCol: { value: new THREE.Color(auroraColorHex ?? atmoColorHex) },
      uAurora: { value: auroraColorHex === undefined ? 0 : 1 },
      uTime: timeUniform ?? { value: 0 },
    },
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uStarDir;
      uniform vec3 uAuroraCol;
      uniform float uAurora;
      uniform float uTime;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vec3 pN = normalize(vNormalW);
        float ndl = dot(pN, normalize(uStarDir));
        float dayMask = smoothstep(-0.26, 0.35, ndl);
        float ndv = abs(dot(pN, normalize(cameraPosition - vWorldPos)));
        float limb = clamp(ndv * 2.3, 0.0, 1.0);
        vec3 duskCol = mix(uColor, vec3(1.0, 0.45, 0.16), smoothstep(0.32, -0.18, ndl) * 0.45);
        float alpha = (0.04 + 0.96 * dayMask) * limb * 0.32;

        // Aurora curtains near the poles, visible on the dark limb too.
        float latAbs = abs(vUv.y - 0.5) * 2.0;
        float polar = smoothstep(0.76, 0.995, latAbs);
        float curtain = sin(vUv.x * 44.0 + uTime * 0.6 + sin(vUv.y * 20.0 + uTime * 0.3) * 2.4) * 0.5 + 0.5;
        float auroraAmt = polar * (0.28 + curtain * 0.95) * uAurora;
        duskCol += uAuroraCol * auroraAmt * 0.8;
        alpha += auroraAmt * 0.2;

        gl_FragColor = vec4(duskCol, alpha);
      }
    `,
  });
}

function createSolarShaderMaterial(
  coreCol = 0xfff5d6,
  flareCol = 0xff6208,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCoreCol: { value: new THREE.Color(coreCol) },
      uFlareCol: { value: new THREE.Color(flareCol) },
      uGlareBoost: { value: 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: `
      varying vec3 vPos;
      varying vec3 vNormalW;
      void main() {
        vPos = position;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreCol;
      uniform vec3 uFlareCol;
      uniform float uGlareBoost;
      uniform float uOpacity;
      varying vec3 vPos;
      varying vec3 vNormalW;
      void main() {
        vec3 p = normalize(vPos) * 7.5;
        float g1 = sin(p.x * 2.2 + uTime * 1.1) * cos(p.y * 2.5 - uTime * 0.9) * sin(p.z * 2.1 + uTime * 0.8);
        float g2 = sin(p.x * 5.8 - uTime * 1.9 + p.y * 4.2) * cos(p.z * 5.4 + uTime * 1.5);
        float boil = clamp((g1 * 0.6 + g2 * 0.4) * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uFlareCol, uCoreCol, boil);
        col = mix(col, vec3(1.0), smoothstep(0.72, 0.97, boil) * 0.55);
        gl_FragColor = vec4(col * (1.45 + uGlareBoost * 1.15), uOpacity);
      }
    `,
  });
}

function createAccretionDiskMaterial(tint: 'kerr' | 'ultramassive' = 'kerr'): THREE.ShaderMaterial {
  const isUltra = tint === 'ultramassive';
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uHot: { value: new THREE.Color(isUltra ? 0xfff3d4 : 0xffebdb) },
      uMid: { value: new THREE.Color(isUltra ? 0xf97316 : 0xff3b73) },
      uOuter: { value: new THREE.Color(isUltra ? 0x9333ea : 0x6d28d9) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uHot;
      uniform vec3 uMid;
      uniform vec3 uOuter;
      varying vec2 vPos;
      void main() {
        float r = length(vPos);
        float angle = atan(vPos.y, vPos.x);
        float normR = clamp((r - 1.15) / 2.45, 0.0, 1.0);
        float spiral = sin(angle * 3.0 - uTime * 3.4 + r * 6.5) * 0.5 + 0.5;
        float spiral2 = cos(angle * 5.0 - uTime * 5.2 - r * 4.2) * 0.5 + 0.5;
        float doppler = 0.65 + 0.55 * sin(angle + 0.9);
        float innerGlow = exp(-pow((r - 1.28) * 3.2, 2.0)) * 1.4;
        float fade = smoothstep(1.12, 1.32, r) * (1.0 - smoothstep(2.9, 3.6, r));
        vec3 col = mix(uHot, uMid, smoothstep(0.0, 0.45, normR));
        col = mix(col, uOuter, smoothstep(0.42, 1.0, normR));
        float intensity = (0.45 + spiral * 0.38 + spiral2 * 0.28 + innerGlow) * doppler * fade;
        gl_FragColor = vec4(col * intensity * 1.4, clamp(intensity, 0.0, 0.95));
      }
    `,
  });
}

// ---------------------------------------------------------------------------
// CINEMATIC SINGULARITY SHADER FAMILY
// Reusable, self-contained shaders shared by Total Creation micro black holes
// and the violent white hole. They need no screen-space buffer or external
// texture, so they read correctly from every camera angle.
// ---------------------------------------------------------------------------
function createSingularityDiskMaterial(opts: {
  seed?: number;
  hot?: number;
  mid?: number;
  outer?: number;
  boost?: number;
  innerR?: number;
  outerR?: number;
  software?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FBMOCT: opts.software ? '2' : '4' },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: opts.seed ?? 1.37 },
      uOpacity: { value: 1 },
      uBoost: { value: opts.boost ?? 1 },
      uInnerR: { value: opts.innerR ?? 0.3 },
      uOuterR: { value: opts.outerR ?? 1 },
      uHot: { value: new THREE.Color(opts.hot ?? 0xfff7e6) },
      uMid: { value: new THREE.Color(opts.mid ?? 0xff9a3c) },
      uOuter: { value: new THREE.Color(opts.outer ?? 0x8b21d6) },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform float uBoost;
      uniform float uInnerR;
      uniform float uOuterR;
      uniform vec3 uHot;
      uniform vec3 uMid;
      uniform vec3 uOuter;
      varying vec2 vPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21) + uSeed);
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < FBMOCT; i++) {
          s += amp * vnoise(p);
          p = p * 2.03 + 11.7;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        float r = length(vPos);
        float nr = clamp((r - uInnerR) / max(0.0001, uOuterR - uInnerR), 0.0, 1.0);
        float ang = atan(vPos.y, vPos.x);

        // Keplerian shear: the inner annulus whips around faster than the rim.
        float shear = 1.15 / (0.32 + nr * 1.35);
        float a1 = ang - uTime * shear;
        float a2 = ang * 2.0 + uTime * shear * 0.62;
        vec2 s1 = vec2(cos(a1), sin(a1)) * (1.35 + nr * 4.6);
        vec2 s2 = vec2(cos(a2), sin(a2)) * (0.85 + nr * 6.4);
        float n1 = fbm(s1 + vec2(uSeed * 3.1, uSeed));
        float n2 = fbm(s2 - vec2(uSeed, uSeed * 2.7));
        float turbulence = pow(clamp(n1 * 0.66 + n2 * 0.5, 0.0, 1.0), 1.45);

        // Concentric plasma lanes + the white-hot inner accretion lip.
        float lanes = 0.58 + 0.42 * sin(nr * 52.0 - n1 * 9.0 + uTime * 1.7);
        float innerGlow = exp(-pow((nr - 0.015) * 11.0, 2.0));
        float outerFade = smoothstep(0.0, 0.055, nr) * (1.0 - smoothstep(0.68, 1.0, nr));

        // Relativistic Doppler beaming: the approaching limb is much brighter.
        float beam = cos(ang - 0.55);
        float doppler = 0.26 + 2.1 * pow(max(0.0, beam) * 0.5 + 0.5, 2.9);
        float beaming = pow(clamp(doppler, 0.05, 3.0), 1.55);

        vec3 col = mix(uHot, uMid, smoothstep(0.0, 0.42, nr));
        col = mix(col, uOuter, smoothstep(0.38, 1.0, nr));
        col += vec3(1.0, 0.92, 0.76) * innerGlow * 0.9;

        float intensity = (0.30 + turbulence * 1.5 + innerGlow * 2.3) * lanes * beaming * outerFade;
        vec3 outc = col * intensity * (1.55 * uBoost);
        gl_FragColor = vec4(outc, clamp(intensity, 0.0, 1.0) * uOpacity);
      }
    `,
  });
}

function createSingularityLensMaterial(opts: {
  seed?: number;
  rim?: number;
  halo?: number;
  sky?: number;
  software?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FBMOCT: opts.software ? '2' : '3' },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: opts.seed ?? 2.13 },
      uOpacity: { value: 1 },
      uRimCol: { value: new THREE.Color(opts.rim ?? 0xffe6bd) },
      uHaloCol: { value: new THREE.Color(opts.halo ?? 0xff5e9c) },
      uSkyCol: { value: new THREE.Color(opts.sky ?? 0x2a0f4a) },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform vec3 uRimCol;
      uniform vec3 uHaloCol;
      uniform vec3 uSkyCol;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7) + uSeed);
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < FBMOCT; i++) {
          s += amp * vnoise(p);
          p = p * 2.07 + 5.3;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        vec3 n = normalize(vNormalW);
        vec3 v = normalize(cameraPosition - vWorldPos);
        float facing = clamp(abs(dot(n, v)), 0.0, 1.0);
        float rim = pow(1.0 - facing, 3.0);
        float photon = pow(1.0 - facing, 11.0);

        // Bend the procedural sky around the silhouette: the closer to the
        // photon sphere, the harder the sampling direction is sheared outward.
        vec3 bend = normalize(n * (0.6 + rim * 1.6) + v * 0.4);
        vec2 skyUv = vec2(atan(bend.z, bend.x), asin(clamp(bend.y, -1.0, 1.0))) * 2.4;
        float neb = fbm(skyUv * 1.6 + vec2(uSeed + uTime * 0.02, -uSeed));
        float streaks = pow(fbm(skyUv * 4.5 + vec2(uTime * 0.07, uSeed)), 2.0);

        vec3 col = mix(uSkyCol, uHaloCol, neb);
        col = mix(col, uRimCol, rim * 0.85);
        col += uRimCol * photon * 2.4;

        float alpha = (rim * 0.55 + photon * 0.85 + streaks * rim * 0.35) * uOpacity;
        gl_FragColor = vec4(col * (1.25 + photon * 1.8), clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createPlasmaAuraMaterial(opts: {
  seed?: number;
  cool?: number;
  hot?: number;
  software?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FBMOCT: opts.software ? '2' : '3' },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: opts.seed ?? 4.61 },
      uOpacity: { value: 1 },
      uPulse: { value: 1 },
      uCool: { value: new THREE.Color(opts.cool ?? 0x5b21b6) },
      uHot: { value: new THREE.Color(opts.hot ?? 0xff8fb8) },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vLocal = position;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform float uPulse;
      uniform vec3 uCool;
      uniform vec3 uHot;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      float hash31(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419) + uSeed);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i);
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
      }
      float fbm3(vec3 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < FBMOCT; i++) {
          s += amp * vnoise3(p);
          p = p * 2.04 + 7.1;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        vec3 d = normalize(vLocal);
        float n1 = fbm3(d * 2.6 + vec3(0.0, uTime * 0.35, 0.0) + uSeed);
        float n2 = fbm3(d * 6.5 - vec3(uTime * 0.22, 0.0, uSeed * 1.7));
        float plasma = pow(clamp(n1 * 0.7 + n2 * 0.55, 0.0, 1.0), 1.6);

        vec3 v = normalize(cameraPosition - vWorldPos);
        float fres = pow(1.0 - clamp(abs(dot(normalize(vNormalW), v)), 0.0, 1.0), 2.0);
        vec3 col = mix(uCool, uHot, plasma);
        float alpha = (0.08 + plasma * 0.5 + fres * 0.55) * uOpacity * uPulse;
        gl_FragColor = vec4(col * (0.9 + plasma * 1.9), clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createSingularityJetMaterial(opts: {
  seed?: number;
  color?: number;
  core?: number;
  software?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FBMOCT: opts.software ? '2' : '3' },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: opts.seed ?? 8.17 },
      uOpacity: { value: 1 },
      uPulse: { value: 1 },
      uColor: { value: new THREE.Color(opts.color ?? 0xc084fc) },
      uCore: { value: new THREE.Color(opts.core ?? 0xf5f3ff) },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform float uPulse;
      uniform vec3 uColor;
      uniform vec3 uCore;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(113.7, 251.9) + uSeed);
        p += dot(p, p + 12.13);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < FBMOCT; i++) {
          s += amp * vnoise(p);
          p = p * 2.11 + 3.7;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        float axial = clamp(vUv.y, 0.0, 1.0);
        float streak = fbm(vec2(vUv.x * 14.0 + uSeed, axial * 6.0 - uTime * 2.2));
        float edge = pow(1.0 - abs(vUv.x - 0.5) * 2.0, 0.6);
        float intensity = pow(axial, 1.35) * (0.22 + streak * 1.55) * edge;
        vec3 col = mix(uCore, uColor, smoothstep(0.1, 0.95, streak));
        float pulse = 0.85 + uPulse * 0.3;
        gl_FragColor = vec4(col * intensity * 2.1 * pulse, clamp(intensity * uOpacity, 0.0, 1.0));
      }
    `,
  });
}

function createSupernovaShockMaterial(opts: {
  colorA?: number;
  colorB?: number;
  seed?: number;
  software?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FBMOCT: opts.software ? '2' : '3' },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: opts.seed ?? 6.31 },
      uOpacity: { value: 1 },
      uProgress: { value: 0 },
      uColorA: { value: new THREE.Color(opts.colorA ?? 0xbfe9ff) },
      uColorB: { value: new THREE.Color(opts.colorB ?? 0x7c5cff) },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vLocal = position;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform float uProgress;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      float hash31(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.41, 0.73, 0.19) + uSeed);
        p *= 19.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i);
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
      }
      float fbm3(vec3 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < FBMOCT; i++) {
          s += amp * vnoise3(p);
          p = p * 2.06 + 9.3;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        vec3 d = normalize(vLocal);
        float n1 = fbm3(d * 3.1 + vec3(0.0, 0.0, uTime * 0.12) + uSeed);
        float n2 = fbm3(d * 7.4 - vec3(uTime * 0.09, uSeed, 0.0));
        float filaments = pow(clamp(n1 * 0.72 + n2 * 0.5, 0.0, 1.0), 2.2);

        vec3 v = normalize(cameraPosition - vWorldPos);
        float fres = pow(1.0 - clamp(abs(dot(normalize(vNormalW), v)), 0.0, 1.0), 2.4);
        vec3 col = mix(uColorA, uColorB, filaments);
        col += uColorA * fres * 0.9;

        float fade = pow(1.0 - clamp(uProgress, 0.0, 1.0), 1.35);
        float alpha = fade * (0.06 + filaments * 0.55 + fres * 0.35) * uOpacity;
        gl_FragColor = vec4(col * (0.8 + filaments * 1.8 + fres * 1.2) * fade, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createWhiteHoleCoreMaterial(opts: { software?: boolean }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FBMOCT: opts.software ? '2' : '3' },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: 3.93 },
      uOpacity: { value: 1 },
      uPulse: { value: 1 },
      uHot: { value: new THREE.Color(0xffffff) },
      uCool: { value: new THREE.Color(0xbfe9ff) },
    },
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
    toneMapped: false,
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vLocal = position;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform float uPulse;
      uniform vec3 uHot;
      uniform vec3 uCool;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      float hash31(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.13, 0.57, 0.91) + uSeed);
        p *= 15.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i);
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
      }
      float fbm3(vec3 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < FBMOCT; i++) {
          s += amp * vnoise3(p);
          p = p * 2.02 + 4.7;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        vec3 d = normalize(vLocal);
        float n = fbm3(d * 4.2 + vec3(uTime * 0.25, -uTime * 0.18, uTime * 0.11));
        float bands = sin(d.y * 18.0 + n * 9.0 - uTime * 2.0) * 0.5 + 0.5;
        vec3 col = mix(uCool, uHot, clamp(n * 0.8 + bands * 0.45, 0.0, 1.0));
        vec3 v = normalize(cameraPosition - vWorldPos);
        float fres = pow(1.0 - clamp(abs(dot(normalize(vNormalW), v)), 0.0, 1.0), 2.6);
        col += vec3(1.0) * fres * 1.1;
        gl_FragColor = vec4(col * (1.8 + uPulse * 0.5), uOpacity);
      }
    `,
  });
}

function createOrbitLoop(
  radiusA: number,
  eccentricity: number,
  inclinationRad: number,
  colorHex: number,
  opacity = 0.28,
): THREE.LineLoop {
  const segs = 128;
  const pts: number[] = [];
  const b = radiusA * Math.sqrt(Math.max(0.2, 1 - eccentricity * eccentricity));
  for (let i = 0; i < segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const x = Math.cos(t) * radiusA;
    const z = Math.sin(t) * b;
    const y = Math.sin(t) * radiusA * Math.sin(inclinationRad);
    pts.push(x, y, z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  return new THREE.LineLoop(geo, mat);
}

function createGasCloudTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, 'rgba(255,244,212,0.9)');
  grad.addColorStop(0.3, 'rgba(255,220,160,0.55)');
  grad.addColorStop(0.55, 'rgba(238,190,136,0.72)');
  grad.addColorStop(0.8, 'rgba(255,232,188,0.58)');
  grad.addColorStop(1, 'rgba(196,145,98,0.82)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  for (let i = 0; i < 90; i++) {
    const y = (i * 37) % 512;
    const x = (i * 137) % 1024;
    const r = 42 + (i % 9) * 28;
    const puff = ctx.createRadialGradient(x, y, 0, x, y, r);
    const warm = i % 3 === 0;
    puff.addColorStop(0, warm ? 'rgba(255,238,196,0.34)' : 'rgba(150,95,62,0.22)');
    puff.addColorStop(0.6, warm ? 'rgba(255,226,170,0.14)' : 'rgba(120,78,58,0.1)');
    puff.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = puff;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (1.5 + (i % 4) * 0.35), r * 0.55, (i % 5) * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createBlackHoleRingTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.29, 'rgba(0,0,0,0)');
  g.addColorStop(0.31, 'rgba(255,244,212,0.03)');
  g.addColorStop(0.325, 'rgba(255,250,228,0.72)');
  g.addColorStop(0.35, 'rgba(255,190,96,0.56)');
  g.addColorStop(0.4, 'rgba(255,98,38,0.28)');
  g.addColorStop(0.52, 'rgba(160,50,190,0.1)');
  g.addColorStop(0.72, 'rgba(56,20,100,0.035)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const rr = size * (0.33 + (i % 5) * 0.004);
    const lens = ctx.createRadialGradient(
      cx + Math.cos(a) * rr,
      cy + Math.sin(a) * rr,
      0,
      cx + Math.cos(a) * rr,
      cy + Math.sin(a) * rr,
      size * 0.018,
    );
    lens.addColorStop(0, 'rgba(255,255,240,0.5)');
    lens.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = lens;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createExplosionFireTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2 + Math.sin(i * 3.1) * 0.35;
    const rr = size * (0.04 + (i % 7) * 0.038);
    const px = cx + Math.cos(a) * rr;
    const py = cy + Math.sin(a) * rr * 0.9;
    const rad = size * (0.08 + ((i * 13) % 11) * 0.013);
    const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
    const whiteHot = i % 5 < 2;
    g.addColorStop(0, whiteHot ? 'rgba(255,255,236,0.92)' : 'rgba(255,214,102,0.82)');
    g.addColorStop(0.28, whiteHot ? 'rgba(255,247,196,0.58)' : 'rgba(255,137,38,0.64)');
    g.addColorStop(0.64, 'rgba(224,63,12,0.25)');
    g.addColorStop(1, 'rgba(64,8,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
  core.addColorStop(0, 'rgba(255,255,250,1)');
  core.addColorStop(0.24, 'rgba(255,247,202,0.92)');
  core.addColorStop(0.55, 'rgba(255,158,56,0.48)');
  core.addColorStop(1, 'rgba(255,80,12,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createExplosionCrackMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uProgress;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          s += amp * vnoise(p);
          p = p * 2.05 + 7.3;
          amp *= 0.5;
        }
        return s;
      }

      void main() {
        // Molten fracture cells (voronoi) layered under a turbulent fire shell.
        vec2 p = vUv * vec2(9.0, 5.5);
        vec2 i = floor(p);
        vec2 f = fract(p);
        float d1 = 8.0;
        float d2 = 8.0;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y));
            vec2 o = vec2(hash21(i + g), hash21(i + g + 19.7));
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
          }
        }
        float edge = sqrt(d2) - sqrt(d1);
        float cracks = 1.0 - smoothstep(0.02 + uProgress * 0.05, 0.10 + uProgress * 0.13, edge);

        float fire = fbm(vUv * vec2(7.0, 5.0) + vec2(uTime * 0.35, -uTime * 0.22));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fres = pow(1.0 - clamp(abs(dot(normalize(vN), viewDir)), 0.0, 1.0), 2.4);

        vec3 fireCol = mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.86, 0.44), fire);
        vec3 col = fireCol * (0.55 + fire * 1.5 + fres * 2.4);
        col += vec3(1.0, 0.94, 0.72) * cracks * (1.4 + uProgress * 0.6);

        float fade = 1.0 - smoothstep(0.62, 1.0, uProgress);
        float alpha = fade * (0.10 + fire * 0.35 + cracks * 0.5 + fres * 0.45);
        gl_FragColor = vec4(col * fade, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createRadialRaysTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';

  // Blinding core bloom.
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.16, 'rgba(255,255,255,0.92)');
  core.addColorStop(0.42, 'rgba(196,244,255,0.42)');
  core.addColorStop(1, 'rgba(140,200,255,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  // 32 tapered light rays of varying reach, like a quasar's polar beacons.
  const rays = 32;
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2 + (i % 3) * 0.035;
    const reach = size * (0.28 + ((i * 37) % 11) * 0.021);
    const width = 0.012 + ((i * 17) % 7) * 0.0038;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const g = ctx.createLinearGradient(0, 0, reach, 0);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.35, `rgba(214,244,255,${0.34 + (i % 4) * 0.06})`);
    g.addColorStop(1, 'rgba(160,210,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -size * width * 0.5);
    ctx.lineTo(reach, 0);
    ctx.lineTo(0, size * width * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Faint halo band to keep the burst readable against bright nebulae.
  const halo = ctx.createRadialGradient(cx, cy, size * 0.18, cx, cy, size * 0.5);
  halo.addColorStop(0, 'rgba(255,255,255,0)');
  halo.addColorStop(0.55, 'rgba(220,245,255,0.16)');
  halo.addColorStop(1, 'rgba(180,225,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStarFlareTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  const coreGrad = ctx.createRadialGradient(half, half, 0, half, half, half);
  coreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  coreGrad.addColorStop(0.11, 'rgba(255, 250, 232, 0.96)');
  coreGrad.addColorStop(0.28, 'rgba(255, 230, 175, 0.56)');
  coreGrad.addColorStop(0.55, 'rgba(255, 195, 110, 0.16)');
  coreGrad.addColorStop(1.0, 'rgba(255, 160, 80, 0.0)');
  ctx.fillStyle = coreGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle 4-point optical diffraction rays so distant stars sparkle clearly in deep space
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const hRay = ctx.createLinearGradient(0, half, size, half);
  hRay.addColorStop(0, 'rgba(255,255,255,0)');
  hRay.addColorStop(0.5, 'rgba(255,250,235,0.42)');
  hRay.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hRay;
  ctx.fillRect(4, half - 1.5, size - 8, 3);

  const vRay = ctx.createLinearGradient(half, 0, half, size);
  vRay.addColorStop(0, 'rgba(255,255,255,0)');
  vRay.addColorStop(0.5, 'rgba(255,250,235,0.42)');
  vRay.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = vRay;
  ctx.fillRect(half - 1.5, 4, 3, size - 8);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =========================================================================
// MAIN COSMIC SANDBOX FACTORY
// =========================================================================
// TOTAL CREATION GALAXY & ENDGAME TEXTURES
// =========================================================================
function createCreatedGalaxyTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.24);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.2, 'rgba(255,241,205,0.95)');
  core.addColorStop(0.55, 'rgba(196,132,252,0.4)');
  core.addColorStop(1, 'rgba(20,8,40,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3200; i++) {
    const arm = i % 4;
    const t = Math.pow(Math.random(), 0.58);
    const radius = 10 + t * size * 0.47;
    const angle = (arm / 4) * Math.PI * 2 + t * 6.2 + (Math.random() - 0.5) * 0.5;
    const x = cx + Math.cos(angle) * radius + (Math.random() - 0.5) * 14;
    const y = cy + Math.sin(angle) * radius * 0.66 + (Math.random() - 0.5) * 14;
    const warm = Math.random() > 0.45;
    ctx.fillStyle = warm
      ? `rgba(255,${210 + Math.floor(Math.random() * 40)},${160 + Math.floor(Math.random() * 70)},${0.16 + Math.random() * 0.75})`
      : `rgba(${120 + Math.floor(Math.random() * 80)},${170 + Math.floor(Math.random() * 60)},255,${0.16 + Math.random() * 0.7})`;
    const s = Math.random() < 0.06 ? 2.6 : 0.7 + Math.random();
    ctx.fillRect(x, y, s, s);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =========================================================================
export function createCosmicSandbox(scene: THREE.Scene, isSoftwareGl: boolean): CosmicSandbox {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  const orbitLinesGroup = new THREE.Group();
  orbitLinesGroup.name = 'orbit_lines_root';
  root.add(orbitLinesGroup);

  const moltenCoreTex = createMoltenCoreTexture();
  const gasCloudTex = createGasCloudTexture();
  const explosionFireTex = createExplosionFireTexture();
  const blackHoleRingTex = createBlackHoleRingTexture();
  const saturnRingTex = createSaturnRingTexture('gold');
  const uranusRingTex = createSaturnRingTexture('ice');
  const earthTex = createPlanetTexture('earth');
  const moonTex = createPlanetTexture('moon');
  const mercuryTex = createPlanetTexture('mercury');
  const venusTex = createPlanetTexture('venus');
  const marsTex = createPlanetTexture('mars');
  const neptuneTex = createPlanetTexture('neptune');
  const uranusTex = createPlanetTexture('uranus');
  const plutoTex = createPlanetTexture('pluto');
  const titanTex = createPlanetTexture('titan');
  const europaTex = createPlanetTexture('europa');
  const ioTex = createPlanetTexture('io');
  const pyrosTex = createPlanetTexture('pyros');
  const cryoTex = createPlanetTexture('cryo');
  const starFlareTex = createStarFlareTexture();

  // Palette surfaces are generated once per palette and shared by every body,
  // so 10 authored geology maps cost 10 textures instead of one per planet.
  const paletteTextureCache = new Map<CelestialPaletteKind, THREE.CanvasTexture>();
  const getPaletteTexture = (kind: CelestialPaletteKind): THREE.CanvasTexture => {
    let tex = paletteTextureCache.get(kind);
    if (!tex) {
      tex = createPaletteSurfaceTexture(kind);
      paletteTextureCache.set(kind, tex);
    }
    return tex;
  };

  const solarMat = createSolarShaderMaterial(0xfff4c9, 0xff5a08);
  const blueStarMat = createSolarShaderMaterial(0xe0f2fe, 0x0284c7);
  const goldStarMat = createSolarShaderMaterial(0xfef9c3, 0xea580c);
  const accretionMat = createAccretionDiskMaterial('kerr');
  const ultraAccretionMat = createAccretionDiskMaterial('ultramassive');

  const bodies: CosmicBody[] = [];
  const debris: DebrisChunk[] = [];
  const shockRings: ShockRing[] = [];
  const explosionFlashes: CosmicExplosionFlash[] = [];
  const blastWaves: CosmicBlastWave[] = [];
  const rogueMoons: RoguePlanetoid[] = [];
  const microHoles: MicroSingularity[] = [];
  interface CreatedGalaxy {
    group: THREE.Group;
    spin: number;
    life: number;
    dust: THREE.Points;
  }
  interface WhiteHole {
    group: THREE.Group;
    pos: THREE.Vector3;
    radius: number;
    core: THREE.Mesh;
    halo: THREE.Sprite;
    rings: THREE.Mesh[];
    spin: number;
    /** Procedural radial light rays billboard. */
    rays?: THREE.Sprite;
    /** Lensing shell around the blinding core. */
    lens?: THREE.Mesh;
    /** Polar particle jets. */
    jetPoints?: THREE.Points;
    jetVel?: Float32Array;
    mats?: THREE.ShaderMaterial[];
    ownedTextures?: THREE.Texture[];
  }
  const createdGalaxies: CreatedGalaxy[] = [];
  const supernovaRemnants: SupernovaRemnant[] = [];
  let whiteHole: WhiteHole | null = null;
  let createdPlanetCounter = 0;
  const createdGalaxyTex = createCreatedGalaxyTexture();
  const satellites: OrbitingSatellite[] = [];
  const interactiveStars: InteractiveStar[] = [];

  let asteroidBeltMesh: THREE.InstancedMesh | null = null;
  let asteroidOrbitData: Float32Array | null = null;
  let kuiperBeltMesh: THREE.InstancedMesh | null = null;
  let kuiperOrbitData: Float32Array | null = null;
  let galaxyDustPoints: THREE.Points | null = null;

  let maxViewDistance = 900000;
  let showOrbitLines = true;
  let optimizedDestruction = false;
  let lastBloomIntensity = 0.34;
  let onDestructionEvent: ((ev: CosmicDestructionEvent) => void) | null = null;
  let onExplosion: ((ev: CosmicExplosionEvent) => void) | null = null;
  /** 0..1 transient screen-space heat distortion kicked by detonations. */
  let explosionHeatImpulse = 0;
  const shatteredIds = new Set<string>();

  interface LoadedSectorEntry {
    bodies: CosmicBody[];
    dust?: THREE.Points;
    starMats: THREE.ShaderMaterial[];
  }
  const loadedSectors = new Map<string, LoadedSectorEntry>();
  let lastSectorCheckKey = '';

  const debrisGeo = new THREE.DodecahedronGeometry(1, 0);
  const shockGeo = new THREE.RingGeometry(0.82, 1.0, 32);

  // Shared teardown for transient effect trees. Sprite geometry is a shared
  // module-level buffer in three.js, so it must never be disposed per-instance.
  const disposeObjectTree = (objRoot: THREE.Object3D) => {
    objRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const isSprite = (obj as unknown as { isSprite?: boolean }).isSprite === true;
      if (mesh.geometry && !isSprite) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
  };

  const spawnShockRing = (pos: THREE.Vector3, maxScale: number, colorHex: number, maxLife = 1.4) => {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(shockGeo, mat);
    mesh.position.copy(pos);
    mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
    root.add(mesh);
    shockRings.push({ mesh, maxScale, life: maxLife, maxLife });
  };

  const releaseOrbitingChildren = (parent: CosmicBody) => {
    for (const child of bodies) {
      if (child.parentId !== parent.id || child.shattered || child.tkDetached) continue;
      const dx = child.pos.x - parent.pos.x;
      const dz = child.pos.z - parent.pos.z;
      const tangent = new THREE.Vector3(-dz, 0.08, dx);
      if (tangent.lengthSq() < 1e-4) tangent.set(1, 0, 0);
      tangent.normalize();
      // Tangential escape velocity: visibly leaves the old orbit instead of hanging in place.
      const orbitalSpeed =
        Math.abs(child.orbitSpeed) * Math.max(120, child.orbitA) * 1.85 + 2.4;
      child.vel.addScaledVector(tangent, orbitalSpeed);
      child.tkDetached = true;
      if (child.orbitLine) child.orbitLine.visible = false;
      releaseOrbitingChildren(child);
    }
  };

  const spawnCosmicExplosion = (body: CosmicBody) => {
    if (explosionFlashes.length >= 4) {
      const old = explosionFlashes.shift();
      if (old) {
        root.remove(old.group);
        disposeObjectTree(old.group);
      }
    }
    const group = new THREE.Group();
    group.name = 'cosmic_multistage_explosion';
    group.position.copy(body.pos);
    const flashMat = new THREE.SpriteMaterial({
      map: starFlareTex,
      color: 0xfff4cf,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    const flash = new THREE.Sprite(flashMat);
    flash.scale.setScalar(body.radius * (isSoftwareGl ? 5.2 : 7.6));
    flash.frustumCulled = false;
    const shellMat = createExplosionCrackMaterial();
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(body.radius * 1.025, isSoftwareGl ? 36 : 64, isSoftwareGl ? 24 : 40),
      shellMat,
    );
    const fireSprites: THREE.Sprite[] = [];
    const fireCount = isSoftwareGl ? 2 : 4;
    for (let i = 0; i < fireCount; i++) {
      const fireMat = new THREE.SpriteMaterial({
        map: explosionFireTex,
        color: i === 0 ? 0xffffff : i % 2 === 0 ? 0xffe6a0 : 0xff9f3c,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        fog: false,
      });
      const fire = new THREE.Sprite(fireMat);
      const a = (i / fireCount) * Math.PI * 2;
      fire.position.set(
        Math.cos(a) * body.radius * 0.42,
        Math.sin(a * 1.6) * body.radius * 0.24,
        Math.sin(a) * body.radius * 0.42,
      );
      fire.scale.setScalar(body.radius * (1.15 + i * 0.22));
      fire.renderOrder = 7 + i;
      group.add(fire);
      fireSprites.push(fire);
    }

    // Heat-haze shock ring: the molten-crack explosion shader is reused verbatim,
    // squashed into a ground-parallel annulus that expands and fades out.
    const hazeMat = createExplosionCrackMaterial();
    const hazeGeo = new THREE.RingGeometry(0.72, 1.0, isSoftwareGl ? 24 : 44);
    hazeGeo.rotateX(-Math.PI / 2);
    const haze = new THREE.Mesh(hazeGeo, hazeMat);
    haze.scale.setScalar(body.radius * (isSoftwareGl ? 1.5 : 1.9));
    haze.rotation.y = Math.random() * Math.PI * 2;
    haze.renderOrder = 5;
    group.add(haze);

    // HDR additive ejecta sparks — values >1.0 push the bloom pass (threshold 1.32).
    const sparkCount = isSoftwareGl ? 90 : 240;
    const sparkPos = new Float32Array(sparkCount * 3);
    const sparkCol = new Float32Array(sparkCount * 3);
    const sparkVel = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      let dx = Math.random() * 2 - 1;
      let dy = Math.random() * 2 - 1;
      let dz = Math.random() * 2 - 1;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl;
      dy /= dl;
      dz /= dl;
      const birthR = body.radius * (0.34 + Math.random() * 0.52);
      const spd = body.radius * (0.22 + Math.random() * 0.95);
      const i3 = i * 3;
      sparkPos[i3] = dx * birthR;
      sparkPos[i3 + 1] = dy * birthR;
      sparkPos[i3 + 2] = dz * birthR;
      sparkVel[i3] = dx * spd;
      sparkVel[i3 + 1] = dy * spd;
      sparkVel[i3 + 2] = dz * spd;
      const whiteHot = i % 5 === 0;
      sparkCol[i3] = whiteHot ? 2.9 + Math.random() * 0.9 : 1.55 + Math.random() * 1.1;
      sparkCol[i3 + 1] = whiteHot ? 1.45 + Math.random() * 0.4 : 0.5 + Math.random() * 0.55;
      sparkCol[i3 + 2] = whiteHot ? 0.62 : 0.1 + Math.random() * 0.24;
    }
    const sparkGeo = new THREE.BufferGeometry();
    const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
    sparkPosAttr.setUsage(THREE.DynamicDrawUsage);
    const sparkColAttr = new THREE.BufferAttribute(sparkCol, 3);
    sparkColAttr.setUsage(THREE.DynamicDrawUsage);
    sparkGeo.setAttribute('position', sparkPosAttr);
    sparkGeo.setAttribute('color', sparkColAttr);
    const sparkMat = new THREE.PointsMaterial({
      size: Math.max(2.2, body.radius * 0.05),
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      toneMapped: false,
      fog: false,
    });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    sparks.frustumCulled = false;
    sparks.renderOrder = 8;

    group.add(shell, flash, haze, sparks);
    root.add(group);
    explosionFlashes.push({
      group,
      flash,
      shell,
      fireSprites,
      life: 2.9,
      maxLife: 2.9,
      haze,
      sparks,
      sparkVel,
    });
  };

  const spawnPolygonChunks = (
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    scaleBase: number,
    crustColor: THREE.Color,
    speed: number,
  ) => {
    const maxChunks = isSoftwareGl ? 60 : 150;
    for (let i = 0; i < count; i++) {
      if (debris.length >= maxChunks) {
        const old = debris.shift();
        if (old) {
          root.remove(old.mesh);
          (old.mesh.material as THREE.Material).dispose();
        }
      }
      const isMolten = i % 3 === 0;
      const mat = new THREE.MeshStandardMaterial({
        color: isMolten ? 0xff8a3c : crustColor,
        emissive: isMolten ? 0xff4a12 : 0x260904,
        emissiveIntensity: isMolten ? 3.8 : 0.35,
        roughness: 0.72,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(debrisGeo, mat);
      const sc = scaleBase * (0.45 + Math.random() * 1.15);
      mesh.scale.set(sc * (0.7 + Math.random() * 0.6), sc * (0.6 + Math.random() * 0.7), sc);
      const offset = new THREE.Vector3(
        (Math.random() - 0.5) * scaleBase * 3,
        (Math.random() - 0.5) * scaleBase * 3,
        (Math.random() - 0.5) * scaleBase * 3,
      );
      mesh.position.copy(origin).add(offset);
      root.add(mesh);

      const vel = normal
        .clone()
        .multiplyScalar(speed * (0.55 + Math.random() * 0.9))
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * speed * 0.9,
            (Math.random() - 0.5) * speed * 0.9,
            (Math.random() - 0.5) * speed * 0.9,
          ),
        );
      debris.push({
        mesh,
        pos: mesh.position.clone(),
        vel,
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4,
        ),
        life: 9 + Math.random() * 7,
      });
    }
  };

  const makeCarvableSphereGeometry = (radius: number) => {
    const segsW = isSoftwareGl ? 24 : 36;
    const segsH = isSoftwareGl ? 18 : 26;
    const geo = new THREE.SphereGeometry(radius, segsW, segsH);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    colors.fill(1.0);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  };

  const computeOrbitPos = (
    parentPos: THREE.Vector3,
    a: number,
    ecc: number,
    incl: number,
    angle: number,
    out: THREE.Vector3,
  ) => {
    if (a <= 0) return;
    const b = a * Math.sqrt(Math.max(0.2, 1 - ecc * ecc));
    out.set(
      parentPos.x + Math.cos(angle) * a,
      parentPos.y + Math.sin(angle) * a * Math.sin(incl),
      parentPos.z + Math.sin(angle) * b,
    );
  };

  const getBodyById = (id: string): CosmicBody | null => {
    for (let i = 0; i < bodies.length; i++) {
      if (bodies[i].id === id) return bodies[i];
    }
    return null;
  };

  const _hostStarTmp = new THREE.Vector3();
  const getHostStarPos = (body: CosmicBody, out: THREE.Vector3): THREE.Vector3 => {
    let cur: CosmicBody | null = body;
    for (let hop = 0; hop < 4 && cur?.parentId; hop++) {
      const p = getBodyById(cur.parentId);
      if (!p) break;
      if (p.kind === 'star' && !p.shattered) {
        return out.copy(p.pos);
      }
      cur = p;
    }
    let bestStar: CosmicBody | null = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < bodies.length; i++) {
      const s = bodies[i];
      if (s.kind !== 'star' || s.shattered) continue;
      const d2 = s.pos.distanceToSquared(body.pos);
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestStar = s;
      }
    }
    return bestStar ? out.copy(bestStar.pos) : out.set(0, 0, 0);
  };

  const getHostStarDirection = (body: CosmicBody): THREE.Vector3 => {
    const starPos = getHostStarPos(body, _hostStarTmp);
    const dir = starPos.clone().sub(body.pos);
    if (dir.lengthSq() < 1e-6) return new THREE.Vector3(-1, 0, 0);
    return dir.normalize();
  };

  const addRockyOrPlanet = (cfg: {
    id: string;
    name: string;
    subtitle: string;
    kind: 'earth' | 'rocky' | 'gas';
    categoryTag?: 'planet' | 'gas' | 'moon';
    isEarth: boolean;
    canLand: boolean;
    pos: [number, number, number];
    radius: number;
    mass: number;
    spinRate: number;
    tex?: THREE.Texture;
    mat?: THREE.Material;
    gasShader?: { colA: number; colB: number; colC: number; hasStormSpot: boolean };
    baseColorHex: number;
    canDestroy: boolean;
    atmoColor?: number;
    parentId?: string;
    orbitA?: number;
    orbitEcc?: number;
    orbitIncl?: number;
    orbitAngle?: number;
    orbitSpeed?: number;
    orbitColor?: number;
    ringTex?: THREE.Texture;
    ringInner?: number;
    ringOuter?: number;
    axialTiltRad?: number;
    /** Authored surface identity used for texture, atmosphere, aurora, clouds, rings. */
    palette?: CelestialPalette;
    /** Explicit ring tint override (e.g. an authored seed ring color). */
    ringTint?: number;
    /** Aurora color override; defaults to the palette aurora. */
    auroraColor?: number;
    /** Force a deterministic ring belt (used by galactic core worlds). */
    forceRing?: boolean;
  }): CosmicBody => {
    const palette = cfg.palette;
    if (!cfg.tex && !cfg.mat && !cfg.gasShader && palette) {
      cfg.tex = getPaletteTexture(palette.kind);
    }
    const resolvedAtmoHex = cfg.atmoColor ?? palette?.atmoHex;
    const resolvedAuroraHex = cfg.auroraColor ?? palette?.auroraHex;
    const radiusScale =
      cfg.categoryTag === 'moon'
        ? NASA_VISUAL_RADIUS_SCALE.moon
        : cfg.kind === 'gas'
          ? NASA_VISUAL_RADIUS_SCALE.gas
          : cfg.kind === 'earth'
            ? NASA_VISUAL_RADIUS_SCALE.earth
            : NASA_VISUAL_RADIUS_SCALE.planet;
    cfg.radius *= radiusScale;
    if (cfg.orbitA !== undefined) cfg.orbitA *= NASA_VISUAL_ORBIT_SCALE;
    if (cfg.ringInner !== undefined) cfg.ringInner *= NASA_VISUAL_RING_SCALE;
    if (cfg.ringOuter !== undefined) cfg.ringOuter *= NASA_VISUAL_RING_SCALE;
    const group = new THREE.Group();
    const orbitA = cfg.orbitA ?? 0;
    const orbitEcc = cfg.orbitEcc ?? 0.02;
    const orbitIncl = cfg.orbitIncl ?? 0;
    const orbitAngle = cfg.orbitAngle ?? 0;
    const orbitSpeed = cfg.orbitSpeed ?? 0;

    const parent = cfg.parentId ? getBodyById(cfg.parentId) : null;
    const initPos = new THREE.Vector3(...cfg.pos);
    if (orbitA > 0) {
      computeOrbitPos(parent ? parent.pos : new THREE.Vector3(0, 0, 0), orbitA, orbitEcc, orbitIncl, orbitAngle, initPos);
    }
    group.position.copy(initPos);

    const starDirUniform = { value: new THREE.Vector3(-1, 0, 0) };
    let gasTimeUniform: { value: number } | undefined;
    const ownedMaterials: THREE.Material[] = [];

    const geo = makeCarvableSphereGeometry(cfg.radius);
    const baseVertices = new Float32Array((geo.attributes.position as THREE.BufferAttribute).array);
    let mat: THREE.Material;
    if (cfg.mat) {
      mat = cfg.mat;
    } else if (cfg.gasShader) {
      const gMat = createGasGiantShaderMaterial(
        cfg.gasShader.colA,
        cfg.gasShader.colB,
        cfg.gasShader.colC,
        cfg.gasShader.hasStormSpot,
        starDirUniform,
        resolvedAuroraHex ?? 0x7dd3fc,
        palette ? 0.22 : 0.14,
      );
      gasTimeUniform = gMat.uniforms.uTime;
      ownedMaterials.push(gMat);
      mat = gMat;
    } else {
      const pMat = createPlanetTerminatorMaterial(cfg.tex, cfg.isEarth, resolvedAtmoHex, starDirUniform);
      ownedMaterials.push(pMat);
      mat = pMat;
    }
    const mesh = new THREE.Mesh(geo, mat);
    if (cfg.axialTiltRad) {
      mesh.rotation.z = cfg.axialTiltRad;
    }
    group.add(mesh);

    let atmoTimeUniform: { value: number } | undefined;
    if (resolvedAtmoHex !== undefined) {
      atmoTimeUniform = { value: 0 };
      const atmoMat = createPlanetAtmoMaterial(
        resolvedAtmoHex,
        starDirUniform,
        resolvedAuroraHex,
        atmoTimeUniform,
      );
      ownedMaterials.push(atmoMat);
      const atmo = new THREE.Mesh(
        new THREE.SphereGeometry(cfg.radius * 1.07, 24, 18),
        atmoMat,
      );
      group.add(atmo);
    }

    // Drifting cloud swirls for hazy palette worlds. Parented to the spinning
    // surface mesh so they inherit axial rotation for free (zero extra update).
    if (
      palette &&
      palette.cloudy &&
      cfg.kind !== 'gas' &&
      !isSoftwareGl &&
      hashCelestialKey(cfg.id, 61) > 0.4
    ) {
      const cloudMat = new THREE.MeshBasicMaterial({
        map: gasCloudTex,
        color: palette.cloudHex,
        transparent: true,
        opacity: 0.16,
        side: THREE.FrontSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const cloud = new THREE.Mesh(
        new THREE.SphereGeometry(cfg.radius * 1.014, 24, 16),
        cloudMat,
      );
      cloud.name = 'palette_cloud_swirls';
      cloud.renderOrder = 2;
      mesh.add(cloud);
      ownedMaterials.push(cloudMat);
    }

    let coreMesh: THREE.Mesh | undefined;
    let cloudShell: THREE.Mesh | undefined;
    if (cfg.kind === 'gas') {
      const coreMeshRadius = cfg.radius * 0.12;
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xff9a4c,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      coreMesh = new THREE.Mesh(new THREE.SphereGeometry(coreMeshRadius, 24, 16), coreMat);
      coreMesh.name = 'gas_giant_bright_core';
      ownedMaterials.push(coreMat);
      group.add(coreMesh);

      const coreGlowMat = new THREE.SpriteMaterial({
        map: starFlareTex,
        color: 0xffb86b,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const coreGlow = new THREE.Sprite(coreGlowMat);
      coreGlow.scale.setScalar(cfg.radius * 0.72);
      coreGlow.renderOrder = 3;
      ownedMaterials.push(coreGlowMat);
      group.add(coreGlow);

      const cloudMat = new THREE.MeshBasicMaterial({
        map: gasCloudTex,
        color: cfg.gasShader ? cfg.gasShader.colC : 0xf6e8be,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.NormalBlending,
        fog: false,
      });
      cloudShell = new THREE.Mesh(new THREE.SphereGeometry(cfg.radius * 0.79, 48, 28), cloudMat);
      cloudShell.name = 'gas_giant_massive_cloud_shell';
      cloudShell.renderOrder = 2;
      cloudShell.visible = false;
      ownedMaterials.push(cloudMat);
      group.add(cloudShell);
    }

    let ringMesh: THREE.Mesh | undefined;
    // Authored / deterministic ring belts for some planets, never all of them.
    let ringTex = cfg.ringTex;
    let ringInner = cfg.ringInner;
    let ringOuter = cfg.ringOuter;
    let ringTint = cfg.ringTint;
    if (
      !ringTex &&
      palette &&
      cfg.kind !== 'gas' &&
      (cfg.categoryTag === 'planet' || cfg.categoryTag === 'moon' || cfg.categoryTag === undefined) &&
      (cfg.forceRing === true || hashCelestialKey(cfg.id, 37) > 0.5)
    ) {
      ringTex = palette.kind === 'icy' ? uranusRingTex : saturnRingTex;
      ringInner = cfg.radius * 1.34;
      ringOuter = cfg.radius * 2.18;
      ringTint = palette.ringHex;
    }
    if (ringTex && ringInner && ringOuter) {
      const ringMat = new THREE.MeshBasicMaterial({
        map: ringTex,
        color: ringTint ?? 0xffffff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ownedMaterials.push(ringMat);
      ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(ringInner, ringOuter, 96),
        ringMat,
      );
      ringMesh.name = 'planet_ring_inner_view';
      ringMesh.renderOrder = 8;
      ringMat.opacity = 1.0;
      if (cfg.axialTiltRad) {
        // Uranus 97.8 deg tilt puts rings nearly vertical!
        ringMesh.rotation.y = Math.PI * 0.5;
        ringMesh.rotation.x = cfg.axialTiltRad - Math.PI * 0.5;
      } else {
        ringMesh.rotation.x = Math.PI / 2 - 0.36;
        ringMesh.rotation.y = 0.2;
      }
      group.add(ringMesh);
    }

    let orbitLine: THREE.LineLoop | undefined;
    if (orbitA > 0) {
      orbitLine = createOrbitLoop(
        orbitA,
        orbitEcc,
        orbitIncl,
        cfg.orbitColor ?? (cfg.categoryTag === 'moon' ? 0x94a3b8 : 0x38bdf8),
        cfg.categoryTag === 'moon' ? 0.22 : 0.3,
      );
      if (parent) {
        orbitLine.position.copy(parent.pos);
      }
      orbitLinesGroup.add(orbitLine);
    }

    root.add(group);
    const body: CosmicBody = {
      id: cfg.id,
      name: cfg.name,
      subtitle: cfg.subtitle,
      kind: cfg.kind,
      categoryTag: cfg.categoryTag ?? (cfg.kind === 'gas' ? 'gas' : 'planet'),
      isEarth: cfg.isEarth,
      canLand: cfg.kind === 'gas' ? false : cfg.canLand,
      group,
      mesh,
      pos: initPos.clone(),
      vel: new THREE.Vector3(),
      basePos: initPos.clone(),
      radius: cfg.radius,
      mass: cfg.mass,
      spinRate: cfg.spinRate,
      integrity: 100,
      sliced: false,
      shattered: false,
      canDestroy: cfg.canDestroy,
      baseVertices,
      baseColor: new THREE.Color(cfg.baseColorHex),
      sliceProgress: 0,
      implodeTimer: -1,
      imploded: false,
      cutSweepAccum: 0,
      parentId: cfg.parentId,
      orbitA,
      orbitEcc,
      orbitInclination: orbitIncl,
      orbitAngle,
      orbitSpeed,
      orbitLine,
      ringMesh,
      gasShellMaterial: gasTimeUniform ? (mesh.material as THREE.ShaderMaterial) : undefined,
      cloudShell,
      coreMesh,
      starDirUniform,
      gasTimeUniform,
      atmoTimeUniform,
      visualScale: 1,
      visualRadius: cfg.radius,
      ownedMaterials,
      reveal: 0,
      dissolve: -1,
    };
    const baseOpacities = new Map<THREE.Material, number>();
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (!material) return;
      const mats = Array.isArray(material) ? material : [material];
      for (const m of mats) {
        if (!baseOpacities.has(m)) {
          baseOpacities.set(m, typeof (m as THREE.MeshBasicMaterial).opacity === 'number'
            ? (m as THREE.MeshBasicMaterial).opacity
            : 1);
        }
      }
    });
    body.baseOpacities = baseOpacities;
    getHostStarPos(body, _hostStarTmp);
    starDirUniform.value.copy(_hostStarTmp).sub(body.pos);
    if (starDirUniform.value.lengthSq() < 1e-6) {
      starDirUniform.value.set(-1, 0, 0);
    } else {
      starDirUniform.value.normalize();
    }
    bodies.push(body);
    return body;
  };

  // Fills any galaxy (handcrafted or procedural) up to 5-8 orbital worlds.
  const populateGalaxyWorlds = (galaxy: CosmicBody, sink?: CosmicBody[]) => {
    if (
      galaxy.categoryTag !== 'galaxy' ||
      galaxy.shattered ||
      galaxy.radius < GALAXY_CORE_MIN_RADIUS
    ) {
      return;
    }
    let existing = 0;
    for (const b of bodies) {
      if (b.parentId === galaxy.id && !b.shattered) existing += 1;
    }
    const target = 5 + Math.floor(hashCelestialKey(galaxy.id, 71) * 4);
    if (existing >= target) return;
    const paletteOffset = Math.floor(hashCelestialKey(galaxy.id, 73) * CELESTIAL_PALETTE_ORDER.length);
    const orbitUnit = galaxy.radius / NASA_VISUAL_ORBIT_SCALE;
    for (let pi = existing; pi < target; pi++) {
      const paletteKind =
        CELESTIAL_PALETTE_ORDER[(paletteOffset + pi * 3) % CELESTIAL_PALETTE_ORDER.length];
      const palette = CELESTIAL_PALETTES[paletteKind];
      const isGas = hashCelestialKey(galaxy.id, 90 + pi) > 0.64;
      const radius = isGas
        ? 168 + hashCelestialKey(galaxy.id, 120 + pi) * 84
        : 80 + hashCelestialKey(galaxy.id, 120 + pi) * 58;
      // Galactic core worlds orbit well outside the luminous core so a 300x
      // presentation galaxy never swallows its own planets.
      const orbitA = orbitUnit * (2.2 + pi * 0.55 + hashCelestialKey(galaxy.id, 150 + pi) * 0.22);
      const gasPal = isGas ? pickGasGiantPalette(`${galaxy.id}_gw${pi}`, paletteKind) : null;
      const planet = addRockyOrPlanet({
        id: `${galaxy.id}_gw${pi + 1}`,
        name: `${galaxy.name} ${String.fromCharCode(98 + pi).toUpperCase()}`,
        subtitle: 'GALACTIC CORE SYSTEM · ORBITAL WORLD',
        kind: isGas ? 'gas' : 'rocky',
        categoryTag: 'planet',
        isEarth: false,
        canLand: !isGas && hashCelestialKey(galaxy.id, 180 + pi) > 0.28,
        pos: [galaxy.pos.x, galaxy.pos.y, galaxy.pos.z],
        radius,
        mass: isGas ? 15000 : 4600,
        spinRate: 0.028,
        palette,
        gasShader: gasPal
          ? {
              colA: gasPal.colA,
              colB: gasPal.colB,
              colC: gasPal.colC,
              hasStormSpot: gasPal.hasStormSpot,
            }
          : undefined,
        baseColorHex: palette.baseHex,
        atmoColor: palette.atmoHex,
        auroraColor: gasPal ? gasPal.aurora : palette.auroraHex,
        canDestroy: true,
        parentId: galaxy.id,
        orbitA,
        orbitEcc: 0.035,
        orbitIncl: (hashCelestialKey(galaxy.id, 210 + pi) - 0.5) * 0.16,
        orbitAngle: hashCelestialKey(galaxy.id, 240 + pi) * Math.PI * 2,
        orbitSpeed: 0.005 + hashCelestialKey(galaxy.id, 270 + pi) * 0.008,
        orbitColor: palette.ringHex,
        forceRing: pi % 3 === 0,
        ringTint: palette.ringHex,
      });
      if (sink) sink.push(planet);
    }
  };

  const addStarBody = (cfg: {
    id: string;
    name: string;
    subtitle: string;
    pos: [number, number, number];
    radius: number;
    mass: number;
    mat: THREE.Material;
    coronaHex: number;
    baseHex: number;
    parentId?: string;
    orbitA?: number;
    orbitAngle?: number;
    orbitSpeed?: number;
    categoryTag?: 'star' | 'galaxy';
  }): CosmicBody => {
    cfg.radius *= NASA_VISUAL_RADIUS_SCALE.star;
    if (cfg.categoryTag === 'galaxy' && cfg.radius >= GALAXY_CORE_MIN_RADIUS) {
      // True galactic cores are already enormous; make them read even larger.
      cfg.radius *= GALAXY_CORE_RADIUS_BIAS;
    } else {
      // Never let a star render smaller than the biggest gas giant.
      cfg.radius = Math.max(cfg.radius, MIN_STAR_VISUAL_BASE_RADIUS);
    }
    if (cfg.orbitA !== undefined) cfg.orbitA *= NASA_VISUAL_ORBIT_SCALE;
    const group = new THREE.Group();
    const orbitA = cfg.orbitA ?? 0;
    const orbitAngle = cfg.orbitAngle ?? 0;
    const parent = cfg.parentId ? getBodyById(cfg.parentId) : null;
    const initPos = new THREE.Vector3(...cfg.pos);
    if (orbitA > 0 && parent) {
      computeOrbitPos(parent.pos, orbitA, 0.04, 0.05, orbitAngle, initPos);
    }
    group.position.copy(initPos);

    const mesh = new THREE.Mesh(new THREE.SphereGeometry(cfg.radius, 32, 24), cfg.mat);
    const coronaMat = new THREE.MeshBasicMaterial({
      color: cfg.coronaHex,
      transparent: true,
      opacity: 0.24,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const corona = new THREE.Mesh(
      new THREE.SphereGeometry(cfg.radius * 1.24, 24, 18),
      coronaMat,
    );
    const flareColor = new THREE.Color(cfg.baseHex).lerp(new THREE.Color(cfg.coronaHex), 0.28);
    if (cfg.id === 'sun') {
      flareColor.lerp(new THREE.Color(0xffffff), 0.36);
    }
    const flareMat = new THREE.SpriteMaterial({
      map: starFlareTex,
      color: flareColor,
      transparent: true,
      opacity: cfg.id === 'sun' ? 0.9 : 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const flareSprite = new THREE.Sprite(flareMat);
    const initScale = computeDistantStarBillboardScale(
      cfg.radius * 4,
      cfg.radius,
      cfg.id === 'sun',
      lastBloomIntensity,
    ).spriteScale;
    flareSprite.scale.setScalar(initScale);
    flareSprite.frustumCulled = false;
    flareSprite.renderOrder = 2;

    // Extra white-hot corona overlay: at long range the surface detail is
    // completely veiled by glare, exactly like a real bright star.
    const farGlowMat = new THREE.SpriteMaterial({
      map: starFlareTex,
      color: 0xfff8e8,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const farGlowSprite = new THREE.Sprite(farGlowMat);
    farGlowSprite.scale.setScalar(initScale * 1.85);
    farGlowSprite.renderOrder = 3;
    farGlowSprite.frustumCulled = false;

    group.add(mesh, corona, flareSprite, farGlowSprite);
    root.add(group);

    let orbitLine: THREE.LineLoop | undefined;
    if (orbitA > 0 && parent) {
      orbitLine = createOrbitLoop(orbitA, 0.04, 0.05, cfg.coronaHex, 0.25);
      orbitLine.position.copy(parent.pos);
      orbitLinesGroup.add(orbitLine);
    }

    const body: CosmicBody = {
      id: cfg.id,
      name: cfg.name,
      subtitle: cfg.subtitle,
      kind: 'star',
      categoryTag: cfg.categoryTag ?? 'star',
      isEarth: false,
      canLand: false,
      group,
      mesh,
      pos: initPos.clone(),
      vel: new THREE.Vector3(),
      basePos: initPos.clone(),
      radius: cfg.radius,
      mass: cfg.mass,
      spinRate: 0.01,
      integrity: 100,
      sliced: false,
      shattered: false,
      canDestroy: true,
      baseColor: new THREE.Color(cfg.baseHex),
      sliceProgress: 0,
      implodeTimer: -1,
      imploded: false,
      cutSweepAccum: 0,
      parentId: cfg.parentId,
      orbitA,
      orbitEcc: 0.04,
      orbitInclination: 0.05,
      orbitAngle,
      reveal: 0,
      dissolve: -1,
      orbitSpeed: cfg.orbitSpeed ?? 0,
      orbitLine,
      ownedMaterials: [coronaMat, flareMat, farGlowMat],
      flareSprite,
      farGlowSprite,
      visualScale: 1,
      visualRadius: cfg.radius,
    };
    bodies.push(body);
    return body;
  };

  const addBlackHole = (cfg: {
    id: string;
    name: string;
    subtitle: string;
    pos: [number, number, number];
    radius: number;
    mass: number;
    ultra?: boolean;
  }) => {
    const group = new THREE.Group();
    group.position.set(...cfg.pos);
    const r = cfg.radius;
    const horizon = new THREE.Mesh(
      new THREE.SphereGeometry(r, 28, 22),
      new THREE.MeshBasicMaterial({ color: 0x000000 }),
    );
    const photonRing = new THREE.Mesh(
      new THREE.TorusGeometry(r * 1.18, Math.max(18, r * 0.048), 12, 56),
      new THREE.MeshBasicMaterial({
        color: cfg.ultra ? 0xfdba74 : 0xffd7a8,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const einsteinHalo = new THREE.Mesh(
      new THREE.RingGeometry(r * 1.16, r * 2.1, 56),
      new THREE.MeshBasicMaterial({
        color: cfg.ultra ? 0xf97316 : 0xff2b6a,
        transparent: true,
        opacity: 0.38,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const disk = new THREE.Mesh(
      new THREE.RingGeometry(1.12, 3.6, 64),
      cfg.ultra ? ultraAccretionMat : accretionMat,
    );
    disk.scale.setScalar(r);
    disk.rotation.x = Math.PI * 0.43;
    disk.rotation.y = 0.22;

    const jetGeo = new THREE.ConeGeometry(r * 0.22, r * 6.4, 14, 1, true);
    const jetMat = new THREE.MeshBasicMaterial({
      color: cfg.ultra ? 0xf59e0b : 0xc084fc,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const jetTop = new THREE.Mesh(jetGeo, jetMat);
    jetTop.position.y = r * 3.6;
    const jetBot = new THREE.Mesh(jetGeo, jetMat);
    jetBot.rotation.x = Math.PI;
    jetBot.position.y = -r * 3.6;

    const haloMat = new THREE.SpriteMaterial({
      map: blackHoleRingTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(r * 3.4);
    halo.renderOrder = 4;
    halo.frustumCulled = false;

    group.add(horizon, photonRing, einsteinHalo, disk, jetTop, jetBot, halo);
    root.add(group);
    bodies.push({
      id: cfg.id,
      name: cfg.name,
      subtitle: cfg.subtitle,
      kind: 'blackhole',
      categoryTag: 'blackhole',
      isEarth: false,
      canLand: false,
      group,
      mesh: horizon,
      pos: group.position.clone(),
      vel: new THREE.Vector3(),
      basePos: group.position.clone(),
      radius: r,
      mass: cfg.mass,
      spinRate: 0.14,
      integrity: 100,
      sliced: false,
      shattered: false,
      canDestroy: false,
      baseColor: new THREE.Color(0x180420),
      sliceProgress: 0,
      implodeTimer: -1,
      imploded: false,
      cutSweepAccum: 0,
      orbitA: 0,
      orbitEcc: 0,
      orbitInclination: 0,
      orbitAngle: 0,
      orbitSpeed: 0,
      blackHoleHalo: halo,
      reveal: 0,
      dissolve: -1,
      visualScale: 1,
      visualRadius: r,
    });
  };

  const buildOrbitalSatellites = (earthBody: CosmicBody) => {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.72, roughness: 0.28 });
    const panelMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, emissive: 0x0f172a, roughness: 0.2, metalness: 0.45 });
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    const satSpecs = [
      { r: earthBody.radius + 78 * NASA_VISUAL_ORBIT_SCALE, angle: 0.3, speed: 0.14, incl: 0.48 },
      { r: earthBody.radius + 115 * NASA_VISUAL_ORBIT_SCALE, angle: 2.2, speed: 0.1, incl: -0.62 },
      { r: earthBody.radius + 152 * NASA_VISUAL_ORBIT_SCALE, angle: 4.1, speed: 0.085, incl: 0.25 },
    ];
    for (const s of satSpecs) {
      const satGroup = new THREE.Group();
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 11, 10), bodyMat);
      hub.rotation.z = Math.PI / 2;
      const truss = new THREE.Mesh(new THREE.BoxGeometry(18, 0.8, 0.8), bodyMat);
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(11, 0.25, 4.2), panelMat);
      wingL.position.set(0, 0, 5.5);
      const wingR = new THREE.Mesh(new THREE.BoxGeometry(11, 0.25, 4.2), panelMat);
      wingR.position.set(0, 0, -5.5);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 8), beaconMat);
      beacon.position.y = 2.4;
      satGroup.add(hub, truss, wingL, wingR, beacon);
      root.add(satGroup);
      satellites.push({
        group: satGroup,
        orbitAngle: s.angle,
        orbitR: s.r,
        orbitSpeed: s.speed,
        inclination: s.incl,
      });
    }
  };

  const buildAsteroidAndKuiperBelts = () => {
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x8f877d, roughness: 0.88, flatShading: true });
    const count = isSoftwareGl ? 320 : 880;
    asteroidBeltMesh = new THREE.InstancedMesh(rockGeo, rockMat, count);
    asteroidBeltMesh.frustumCulled = false;
    asteroidOrbitData = new Float32Array(count * 5); // a, angle, speed, yOff, scale
    const dum = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = (6400 + Math.random() * 1900) * NASA_VISUAL_ORBIT_SCALE;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.0085 * Math.pow((6400 * NASA_VISUAL_ORBIT_SCALE) / a, 1.5);
      const yOff = (Math.random() - 0.5) * 320 * NASA_VISUAL_ORBIT_SCALE;
      const scale = (8 + Math.random() * 24) * 1.35;
      asteroidOrbitData[i * 5] = a;
      asteroidOrbitData[i * 5 + 1] = angle;
      asteroidOrbitData[i * 5 + 2] = speed;
      asteroidOrbitData[i * 5 + 3] = yOff;
      asteroidOrbitData[i * 5 + 4] = scale;
      dum.position.set(Math.cos(angle) * a, yOff, Math.sin(angle) * a);
      dum.rotation.set(i * 0.4, i * 0.7, 0);
      dum.scale.set(scale * 1.15, scale * 0.75, scale);
      dum.updateMatrix();
      asteroidBeltMesh.setMatrixAt(i, dum.matrix);
    }
    asteroidBeltMesh.instanceMatrix.needsUpdate = true;
    root.add(asteroidBeltMesh);

    const kMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.8, flatShading: true });
    const kCount = isSoftwareGl ? 220 : 540;
    kuiperBeltMesh = new THREE.InstancedMesh(rockGeo, kMat, kCount);
    kuiperBeltMesh.frustumCulled = false;
    kuiperOrbitData = new Float32Array(kCount * 5);
    for (let i = 0; i < kCount; i++) {
      const a = (24800 + Math.random() * 4400) * NASA_VISUAL_ORBIT_SCALE;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.0022 * Math.pow((24800 * NASA_VISUAL_ORBIT_SCALE) / a, 1.5);
      const yOff = (Math.random() - 0.5) * 650 * NASA_VISUAL_ORBIT_SCALE;
      const scale = (14 + Math.random() * 34) * 1.35;
      kuiperOrbitData[i * 5] = a;
      kuiperOrbitData[i * 5 + 1] = angle;
      kuiperOrbitData[i * 5 + 2] = speed;
      kuiperOrbitData[i * 5 + 3] = yOff;
      kuiperOrbitData[i * 5 + 4] = scale;
      dum.position.set(Math.cos(angle) * a, yOff, Math.sin(angle) * a);
      dum.rotation.set(i * 0.3, i * 0.8, 0);
      dum.scale.setScalar(scale);
      dum.updateMatrix();
      kuiperBeltMesh.setMatrixAt(i, dum.matrix);
    }
    kuiperBeltMesh.instanceMatrix.needsUpdate = true;
    root.add(kuiperBeltMesh);
  };

  const buildInteractiveStarField = () => {
    const colors = [0xffffff, 0x93c5fd, 0xfef08a, 0xfdba74, 0xf9a8d4];
    const starGeo = new THREE.SphereGeometry(240, 12, 10);
    for (let i = 0; i < 42; i++) {
      const theta = ((i * 137.508) % 360) * (Math.PI / 180);
      const phi = Math.acos(1 - (2 * ((i + 0.5) / 42)));
      const dist = 92000 + ((i * 29173) % 190000);
      const pos = new THREE.Vector3(
        dist * Math.sin(phi) * Math.cos(theta),
        dist * Math.cos(phi) * 0.55,
        dist * Math.sin(phi) * Math.sin(theta),
      );
      const col = colors[i % colors.length];
      const mesh = new THREE.Mesh(
        starGeo,
        new THREE.MeshBasicMaterial({ color: col, fog: false }),
      );
      mesh.position.copy(pos);
      const flareSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: starFlareTex,
          color: col,
          transparent: true,
          opacity: 0.82,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      );
      flareSprite.position.copy(pos);
      flareSprite.scale.setScalar(
        computeDistantStarBillboardScale(dist, 240, false, lastBloomIntensity).spriteScale,
      );
      flareSprite.frustumCulled = false;
      flareSprite.renderOrder = 2;
      root.add(mesh, flareSprite);
      interactiveStars.push({
        id: `star_${i + 1}`,
        name: `KEPLER-${110 + i * 7} STAR`,
        pos,
        colorHex: col,
        seed: i + 1,
        spawnedPlanets: false,
        mesh,
        flareSprite,
      });
    }

    // Subtle Andromeda Spiral Nebula / Deep Star Cluster Glow
    const ptsCount = isSoftwareGl ? 600 : 1800;
    const pArr = new Float32Array(ptsCount * 3);
    const cArr = new Float32Array(ptsCount * 3);
    const cTmp = new THREE.Color();
    const androCenter = new THREE.Vector3(145000, 22000, 118000);
    for (let i = 0; i < ptsCount; i++) {
      const arm = i % 2;
      const r = 1800 + Math.pow(Math.random(), 0.75) * 18500;
      const a = (arm * Math.PI) + r * 0.00034 + (Math.random() - 0.5) * 0.75;
      pArr[i * 3] = androCenter.x + Math.cos(a) * r;
      pArr[i * 3 + 1] = androCenter.y + (Math.random() - 0.5) * (2200 * (1 - r / 24000) + 400);
      pArr[i * 3 + 2] = androCenter.z + Math.sin(a) * r;
      cTmp.setHex(r < 5500 ? 0xfef3c7 : i % 3 === 0 ? 0x93c5fd : 0xe879f9);
      cArr[i * 3] = cTmp.r;
      cArr[i * 3 + 1] = cTmp.g;
      cArr[i * 3 + 2] = cTmp.b;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
    const pMat = new THREE.PointsMaterial({
      size: 260,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      sizeAttenuation: true,
    });
    galaxyDustPoints = new THREE.Points(pGeo, pMat);
    galaxyDustPoints.frustumCulled = false;
    root.add(galaxyDustPoints);
  };

  const buildAllBodies = () => {
    for (const b of bodies) {
      root.remove(b.group);
      if (b.ownedMaterials) {
        for (const m of b.ownedMaterials) m.dispose();
      }
    }
    bodies.length = 0;
    while (orbitLinesGroup.children.length > 0) {
      const ch = orbitLinesGroup.children[0] as THREE.LineLoop;
      orbitLinesGroup.remove(ch);
      ch.geometry.dispose();
    }
    for (const s of satellites) root.remove(s.group);
    satellites.length = 0;
    for (const is of interactiveStars) {
      root.remove(is.mesh);
      (is.mesh.material as THREE.Material).dispose();
      if (is.flareSprite) {
        root.remove(is.flareSprite);
        (is.flareSprite.material as THREE.Material).dispose();
      }
    }
    interactiveStars.length = 0;
    if (asteroidBeltMesh) {
      root.remove(asteroidBeltMesh);
      asteroidBeltMesh = null;
    }
    if (kuiperBeltMesh) {
      root.remove(kuiperBeltMesh);
      kuiperBeltMesh = null;
    }
    if (galaxyDustPoints) {
      root.remove(galaxyDustPoints);
      galaxyDustPoints = null;
    }

    // =====================================================================
    // 1. NASA-FAITHFUL HELIOCENTRIC SOLAR SYSTEM (Sun at 0, 0, 0)
    // =====================================================================
    addStarBody({
      id: 'sun',
      name: 'SOL (SUN)',
      subtitle: 'G2V MAIN SEQUENCE STAR · SOLAR SYSTEM CENTER',
      pos: [0, 0, 0],
      radius: 760,
      mass: 2400000,
      mat: solarMat,
      coronaHex: 0xff8c24,
      baseHex: 0xff9f1c,
    });

    // Mercury (0.39 AU -> 1650)
    addRockyOrPlanet({
      id: 'mercury',
      name: 'MERCURY',
      subtitle: '0.39 AU · SCORCHED CRATERED SILICATE WORLD',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [1650, 0, 0],
      radius: 72,
      mass: 4200,
      spinRate: 0.014,
      tex: mercuryTex,
      baseColorHex: 0x8d837a,
      canDestroy: true,
      orbitA: 1650,
      orbitEcc: 0.14,
      orbitIncl: 0.12,
      orbitAngle: 0.45,
      orbitSpeed: 0.032,
      orbitColor: 0xa8a29e,
    });

    // Venus (0.72 AU -> 2550)
    addRockyOrPlanet({
      id: 'venus',
      name: 'VENUS',
      subtitle: '0.72 AU · SUPERCRITICAL SULFURIC CLOUDS',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [2550, 0, 0],
      radius: 132,
      mass: 16500,
      spinRate: -0.008,
      tex: venusTex,
      baseColorHex: 0xe6b566,
      canDestroy: true,
      atmoColor: 0xfde047,
      orbitA: 2550,
      orbitEcc: 0.01,
      orbitIncl: 0.06,
      orbitAngle: 2.05,
      orbitSpeed: 0.019,
      orbitColor: 0xfacc15,
    });

    // Earth (1.00 AU -> 3650)
    const earth = addRockyOrPlanet({
      id: 'earth',
      name: 'EARTH',
      subtitle: '1.00 AU · DESCEND TO ENTER HORIZON CITY OR PROCEDURAL EARTH',
      kind: 'earth',
      isEarth: true,
      canLand: true,
      pos: [3650, 0, 0],
      radius: 210,
      mass: 26000,
      spinRate: 0.02,
      tex: earthTex,
      baseColorHex: 0x3b82f6,
      canDestroy: true,
      atmoColor: 0x38bdf8,
      orbitA: 3650,
      orbitEcc: 0.017,
      orbitIncl: 0.0,
      orbitAngle: 0.12,
      orbitSpeed: 0.012,
      orbitColor: 0x38bdf8,
    });

    // Earth's Moon + Orbiting Space Station / Satellites
    addRockyOrPlanet({
      id: 'moon',
      name: 'LUNA (MOON)',
      subtitle: 'EARTH SATELLITE · CRATERED HIGHLANDS · 0.16G',
      kind: 'rocky',
      categoryTag: 'moon',
      isEarth: false,
      canLand: true,
      pos: [4080, 0, 0],
      radius: 56,
      mass: 2800,
      spinRate: 0.022,
      tex: moonTex,
      baseColorHex: 0xa1a1aa,
      canDestroy: true,
      parentId: 'earth',
      orbitA: 460,
      orbitEcc: 0.05,
      orbitIncl: 0.09,
      orbitAngle: 1.15,
      orbitSpeed: 0.09,
      orbitColor: 0xcbd5e1,
    });
    buildOrbitalSatellites(earth);

    // Mars (1.52 AU -> 5100) + Phobos & Deimos
    addRockyOrPlanet({
      id: 'mars',
      name: 'MARS',
      subtitle: '1.52 AU · OLYMPUS MONS & FERRIC CANYONS · 0.38G',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [5100, 0, 0],
      radius: 120,
      mass: 9500,
      spinRate: 0.024,
      tex: marsTex,
      baseColorHex: 0xc85532,
      canDestroy: true,
      atmoColor: 0xfb923c,
      orbitA: 5100,
      orbitEcc: 0.09,
      orbitIncl: 0.032,
      orbitAngle: -0.68,
      orbitSpeed: 0.0085,
      orbitColor: 0xf97316,
    });
    addRockyOrPlanet({
      id: 'phobos',
      name: 'PHOBOS',
      subtitle: 'MARS INNER MOON · LOW GRAVITY RIDGE',
      kind: 'rocky',
      categoryTag: 'moon',
      isEarth: false,
      canLand: true,
      pos: [5320, 0, 0],
      radius: 24,
      mass: 650,
      spinRate: 0.04,
      tex: mercuryTex,
      baseColorHex: 0x78716c,
      canDestroy: true,
      parentId: 'mars',
      orbitA: 210,
      orbitEcc: 0.02,
      orbitIncl: 0.02,
      orbitAngle: 0.4,
      orbitSpeed: 0.16,
    });

    // Jupiter (5.20 AU -> 9400) + Galilean Moons
    addRockyOrPlanet({
      id: 'jupiter',
      name: 'JUPITER',
      subtitle: '5.20 AU · GAS GIANT CLOUD PLATFORMS · GREAT RED SPOT',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [9400, 0, 0],
      radius: 560,
      mass: 480000,
      spinRate: 0.045,
      gasShader: { colA: 0xd8b384, colB: 0x9b5a34, colC: 0xf2dfc2, hasStormSpot: true },
      baseColorHex: 0xc98a5b,
      canDestroy: true,
      orbitA: 9400,
      orbitEcc: 0.048,
      orbitIncl: 0.023,
      orbitAngle: 1.55,
      orbitSpeed: 0.0038,
      orbitColor: 0xfdba74,
    });
    addRockyOrPlanet({
      id: 'io',
      name: 'IO',
      subtitle: 'GALILEAN MOON · SULFUR VOLCANOES',
      kind: 'rocky',
      categoryTag: 'moon',
      isEarth: false,
      canLand: true,
      pos: [10250, 0, 0],
      radius: 46,
      mass: 2100,
      spinRate: 0.03,
      tex: ioTex,
      baseColorHex: 0xfacc15,
      canDestroy: true,
      parentId: 'jupiter',
      orbitA: 820,
      orbitEcc: 0.01,
      orbitIncl: 0.01,
      orbitAngle: 0.7,
      orbitSpeed: 0.095,
    });
    addRockyOrPlanet({
      id: 'europa',
      name: 'EUROPA',
      subtitle: 'GALILEAN MOON · FRACTURED ICE CRUST',
      kind: 'rocky',
      categoryTag: 'moon',
      isEarth: false,
      canLand: true,
      pos: [10550, 0, 0],
      radius: 42,
      mass: 1900,
      spinRate: 0.025,
      tex: europaTex,
      baseColorHex: 0xe2e8f0,
      canDestroy: true,
      parentId: 'jupiter',
      orbitA: 1050,
      orbitEcc: 0.01,
      orbitIncl: 0.02,
      orbitAngle: 2.8,
      orbitSpeed: 0.068,
    });

    // Saturn (9.58 AU -> 13800) + Cassini Rings + Titan
    addRockyOrPlanet({
      id: 'saturn',
      name: 'SATURN',
      subtitle: '9.58 AU · CASSINI RINGS · DIAMOND PRESSURES',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [13800, 0, 0],
      radius: 470,
      mass: 360000,
      spinRate: 0.04,
      gasShader: { colA: 0xe6d29c, colB: 0xb8965c, colC: 0xf6e8be, hasStormSpot: false },
      baseColorHex: 0xdcc28c,
      canDestroy: true,
      orbitA: 13800,
      orbitEcc: 0.054,
      orbitIncl: 0.043,
      orbitAngle: -2.25,
      orbitSpeed: 0.0024,
      orbitColor: 0xfde047,
      ringTex: saturnRingTex,
      ringInner: 620,
      ringOuter: 1120,
    });
    addRockyOrPlanet({
      id: 'titan',
      name: 'TITAN',
      subtitle: 'SATURN MOON · NITROGEN HAZE & METHANE SEAS',
      kind: 'rocky',
      categoryTag: 'moon',
      isEarth: false,
      canLand: true,
      pos: [15250, 0, 0],
      radius: 58,
      mass: 2800,
      spinRate: 0.02,
      tex: titanTex,
      baseColorHex: 0xd97706,
      canDestroy: true,
      atmoColor: 0xf59e0b,
      parentId: 'saturn',
      orbitA: 1380,
      orbitEcc: 0.03,
      orbitIncl: 0.04,
      orbitAngle: 0.9,
      orbitSpeed: 0.05,
    });

    // Uranus (19.2 AU -> 17800) — Authentic 97.8 deg axial tilt + vertical ice rings + Diamond Rain!
    addRockyOrPlanet({
      id: 'uranus',
      name: 'URANUS',
      subtitle: '19.2 AU · 97.8 DEG AXIAL TILT · DIAMOND RAIN STORMS',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [17800, 0, 0],
      radius: 310,
      mass: 145000,
      spinRate: -0.035,
      tex: uranusTex,
      baseColorHex: 0x67e8f9,
      canDestroy: true,
      atmoColor: 0x67e8f9,
      orbitA: 17800,
      orbitEcc: 0.046,
      orbitIncl: 0.015,
      orbitAngle: 3.1,
      orbitSpeed: 0.0015,
      orbitColor: 0x22d3ee,
      ringTex: uranusRingTex,
      ringInner: 430,
      ringOuter: 640,
      axialTiltRad: (97.8 * Math.PI) / 180,
    });

    // Neptune (30.1 AU -> 21800) — Deep azure ice giant + Diamond Rain! + Triton
    addRockyOrPlanet({
      id: 'neptune',
      name: 'NEPTUNE',
      subtitle: '30.1 AU · SUPERSONIC DIAMOND RAIN · 1.14G ICE MANTLE',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [21800, 0, 0],
      radius: 300,
      mass: 160000,
      spinRate: 0.042,
      tex: neptuneTex,
      baseColorHex: 0x2563eb,
      canDestroy: true,
      atmoColor: 0x60a5fa,
      orbitA: 21800,
      orbitEcc: 0.01,
      orbitIncl: 0.03,
      orbitAngle: 0.85,
      orbitSpeed: 0.001,
      orbitColor: 0x3b82f6,
    });
    addRockyOrPlanet({
      id: 'triton',
      name: 'TRITON',
      subtitle: 'NEPTUNE RETROGRADE MOON · CRYO-VOLCANOES',
      kind: 'rocky',
      categoryTag: 'moon',
      isEarth: false,
      canLand: true,
      pos: [22400, 0, 0],
      radius: 44,
      mass: 2200,
      spinRate: -0.025,
      tex: cryoTex,
      baseColorHex: 0xbae6fd,
      canDestroy: true,
      parentId: 'neptune',
      orbitA: 640,
      orbitEcc: 0.0,
      orbitIncl: 0.25,
      orbitAngle: 1.9,
      orbitSpeed: -0.06,
    });

    // Pluto (39.5 AU -> 25400, inclined 17 deg)
    addRockyOrPlanet({
      id: 'pluto',
      name: 'PLUTO',
      subtitle: '39.5 AU · KUIPER BELT DWARF · NITROGEN GLACIERS',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [25400, 0, 0],
      radius: 48,
      mass: 1600,
      spinRate: 0.015,
      tex: plutoTex,
      baseColorHex: 0xd6bfa9,
      canDestroy: true,
      orbitA: 25400,
      orbitEcc: 0.18,
      orbitIncl: 0.29,
      orbitAngle: -1.35,
      orbitSpeed: 0.00075,
      orbitColor: 0xc4b5fd,
    });

    // Asteroid Belt + Kuiper Belt
    buildAsteroidAndKuiperBelts();

    // =====================================================================
    // 2. MASSIVE RELATIVISTIC BLACK HOLES (Authentic Relative Scales!)
    // =====================================================================
    addBlackHole({
      id: 'sagittarius_a',
      name: 'SAGITTARIUS A*',
      subtitle: 'MILKY WAY CORE · 4.3M SOLAR MASSES',
      pos: [-36000, 4200, -28000],
      radius: 680,
      mass: 2400000,
    });
    addBlackHole({
      id: 'singularity',
      name: "CEL'S SINGULARITY",
      subtitle: 'KERR BLACK HOLE · RELATIVISTIC ACCRETION DISK',
      pos: [12000, 5800, -34000],
      radius: 860,
      mass: 3800000,
    });
    addBlackHole({
      id: 'phoenix_a',
      name: 'PHOENIX A*',
      subtitle: 'HYPERMASSIVE GALAXY CLUSTER CORE · 100B SOLAR MASSES',
      pos: [-68000, -9000, 56000],
      radius: 1950,
      mass: 14000000,
      ultra: true,
    });
    addBlackHole({
      id: 'ton_618',
      name: 'TON 618',
      subtitle: 'ULTRAMASSIVE QUASAR · 66B SOLAR MASSES · LARGEST KNOWN SINGULARITY',
      pos: [92000, 14000, -84000],
      radius: 3400,
      mass: 32000000,
      ultra: true,
    });

    // =====================================================================
    // 3. OUTER GALAXIES & STAR SYSTEMS (From Cel's Universe + Andromeda!)
    // =====================================================================
    // AURELIA BINARY SYSTEM
    addStarBody({
      id: 'aurelia_a',
      name: 'AURELIA-A',
      subtitle: 'AURELIA BINARY SYSTEM · PRIMARY YELLOW GIANT',
      pos: [58000, 8200, 62000],
      radius: 620,
      mass: 2100000,
      mat: goldStarMat,
      coronaHex: 0xf59e0b,
      baseHex: 0xfacc15,
      categoryTag: 'galaxy',
    });
    addStarBody({
      id: 'aurelia_b',
      name: 'AURELIA-B',
      subtitle: 'AURELIA BINARY COMPANION · ORANGE DWARF',
      pos: [60200, 8200, 62000],
      radius: 360,
      mass: 950000,
      mat: solarMat,
      coronaHex: 0xf97316,
      baseHex: 0xfb923c,
      parentId: 'aurelia_a',
      orbitA: 2100,
      orbitAngle: 0.4,
      orbitSpeed: 0.045,
    });
    addRockyOrPlanet({
      id: 'valkyrie',
      name: 'VALKYRIE',
      subtitle: 'AURELIA SYSTEM · TEMPERATE SUPER-EARTH',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [62000, 8200, 62000],
      radius: 170,
      mass: 19000,
      spinRate: 0.028,
      tex: earthTex,
      baseColorHex: 0x10b981,
      canDestroy: true,
      atmoColor: 0x34d399,
      parentId: 'aurelia_a',
      orbitA: 3900,
      orbitEcc: 0.03,
      orbitIncl: 0.04,
      orbitAngle: 1.9,
      orbitSpeed: 0.011,
      orbitColor: 0x34d399,
    });
    addRockyOrPlanet({
      id: 'pyros',
      name: 'PYROS',
      subtitle: 'AURELIA SYSTEM · MOLTEN MAGMA EXOPLANET',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [63500, 8200, 62000],
      radius: 190,
      mass: 22000,
      spinRate: 0.022,
      tex: pyrosTex,
      baseColorHex: 0xef4444,
      canDestroy: true,
      atmoColor: 0xff5722,
      parentId: 'aurelia_a',
      orbitA: 5300,
      orbitEcc: 0.05,
      orbitIncl: -0.06,
      orbitAngle: -1.1,
      orbitSpeed: 0.0075,
      orbitColor: 0xff5722,
    });

    // CRYO-NEXUS GALACTIC SECTOR
    addStarBody({
      id: 'nyx_star',
      name: 'NYX',
      subtitle: 'CRYO-NEXUS · BLUE HYPERGIANT STAR',
      pos: [-74000, 12000, -68000],
      radius: 680,
      mass: 2800000,
      mat: blueStarMat,
      coronaHex: 0x38bdf8,
      baseHex: 0x60a5fa,
      categoryTag: 'galaxy',
    });
    addRockyOrPlanet({
      id: 'cryo_prime',
      name: 'CRYO-PRIME',
      subtitle: 'CRYO-NEXUS · SAPPHIRE GLACIER WORLD',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [-71000, 12000, -68000],
      radius: 210,
      mass: 24000,
      spinRate: 0.03,
      tex: cryoTex,
      baseColorHex: 0x38bdf8,
      canDestroy: true,
      atmoColor: 0x7dd3fc,
      parentId: 'nyx_star',
      orbitA: 3400,
      orbitEcc: 0.02,
      orbitIncl: 0.08,
      orbitAngle: 0.5,
      orbitSpeed: 0.012,
      orbitColor: 0x38bdf8,
    });
    addRockyOrPlanet({
      id: 'kestrel',
      name: 'KESTREL',
      subtitle: 'CRYO-NEXUS · RINGED ICE GIANT · DIAMOND RAIN',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [-68500, 12000, -68000],
      radius: 340,
      mass: 150000,
      spinRate: 0.04,
      tex: uranusTex,
      baseColorHex: 0x818cf8,
      canDestroy: true,
      atmoColor: 0xa5b4fc,
      parentId: 'nyx_star',
      orbitA: 6200,
      orbitEcc: 0.04,
      orbitIncl: -0.05,
      orbitAngle: 2.7,
      orbitSpeed: 0.006,
      orbitColor: 0x818cf8,
      ringTex: uranusRingTex,
      ringInner: 450,
      ringOuter: 700,
    });

    // ANDROMEDA SPIRAL CLUSTER CORE
    addStarBody({
      id: 'andromeda_prime',
      name: 'ANDROMEDA CORE',
      subtitle: 'M31 GALACTIC NUCLEUS · EXTRAGALACTIC CLUSTER',
      pos: [145000, 22000, 118000],
      radius: 1350,
      mass: 8500000,
      mat: goldStarMat,
      coronaHex: 0xe879f9,
      baseHex: 0xf472b6,
      categoryTag: 'galaxy',
    });
    addRockyOrPlanet({
      id: 'elysium_9',
      name: 'ELYSIUM-9',
      subtitle: 'ANDROMEDA CLUSTER · CRYSTALLINE SUPER-EARTH',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [151000, 22000, 118000],
      radius: 260,
      mass: 32000,
      spinRate: 0.025,
      tex: cryoTex,
      baseColorHex: 0xc084fc,
      canDestroy: true,
      atmoColor: 0xe879f9,
      parentId: 'andromeda_prime',
      orbitA: 5800,
      orbitEcc: 0.03,
      orbitIncl: 0.06,
      orbitAngle: 1.2,
      orbitSpeed: 0.008,
      orbitColor: 0xe879f9,
    });

    // ALPHA CENTAURI TRIPLE SYSTEM (4.37 LY — Proxima b & Iron Exoplanet)
    addStarBody({
      id: 'alpha_cen_a',
      name: 'ALPHA CENTAURI A',
      subtitle: '4.37 LY · NEAREST TRIPLE STAR SYSTEM',
      pos: [-48000, 6200, 72000],
      radius: 560,
      mass: 1950000,
      mat: goldStarMat,
      coronaHex: 0xfde047,
      baseHex: 0xfef08a,
      categoryTag: 'star',
    });
    addStarBody({
      id: 'proxima_cen',
      name: 'PROXIMA CENTAURI',
      subtitle: 'RED DWARF FLARE STAR · HABITABLE EXOPLANET HOST',
      pos: [-45200, 6200, 72000],
      radius: 260,
      mass: 680000,
      mat: solarMat,
      coronaHex: 0xff5a1f,
      baseHex: 0xf97316,
      parentId: 'alpha_cen_a',
      orbitA: 2900,
      orbitAngle: 1.2,
      orbitSpeed: 0.03,
    });
    addRockyOrPlanet({
      id: 'proxima_b',
      name: 'PROXIMA b',
      subtitle: 'ALPHA CENTAURI · TEMPERATE EXO-EARTH',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [-44000, 6200, 72000],
      radius: 150,
      mass: 16500,
      spinRate: 0.022,
      tex: earthTex,
      baseColorHex: 0x34d399,
      canDestroy: true,
      atmoColor: 0x38bdf8,
      parentId: 'proxima_cen',
      orbitA: 1200,
      orbitEcc: 0.02,
      orbitIncl: 0.04,
      orbitAngle: 0.4,
      orbitSpeed: 0.045,
      orbitColor: 0x34d399,
    });

    // TRAPPIST-1 SEVEN-WORLD RESONANT EXOPLANET SYSTEM
    addStarBody({
      id: 'trappist_1',
      name: 'TRAPPIST-1',
      subtitle: 'AQUARIUS SECTOR · 7-PLANET RESONANT DWARF SYSTEM',
      pos: [108000, -11000, -48000],
      radius: 380,
      mass: 1150000,
      mat: solarMat,
      coronaHex: 0xf43f5e,
      baseHex: 0xfb7185,
      categoryTag: 'star',
    });
    const trappistTex = [pyrosTex, venusTex, earthTex, cryoTex, neptuneTex, marsTex, plutoTex];
    const trappistCols = [0xfb7185, 0xf59e0b, 0x38bdf8, 0x34d399, 0x60a5fa, 0xe879f9, 0xbae6fd];
    for (let ti = 0; ti < 7; ti++) {
      const letter = String.fromCharCode(98 + ti); // b..h
      addRockyOrPlanet({
        id: `trappist_1${letter}`,
        name: `TRAPPIST-1${letter}`,
        subtitle: `RESONANT EXOPLANET #${ti + 1} · LANDABLE WORLD`,
        kind: ti === 4 ? 'gas' : 'rocky',
        isEarth: false,
        canLand: true,
        pos: [108000 + 1350 + ti * 820, -11000, -48000],
        radius: 82 + (ti % 3) * 26,
        mass: 7500 + ti * 2400,
        spinRate: 0.028,
        tex: trappistTex[ti],
        baseColorHex: trappistCols[ti],
        canDestroy: true,
        atmoColor: trappistCols[ti],
        parentId: 'trappist_1',
        orbitA: 1350 + ti * 820,
        orbitEcc: 0.015,
        orbitIncl: (ti - 3) * 0.018,
        orbitAngle: ti * 0.95,
        orbitSpeed: 0.025 / (1 + ti * 0.35),
        orbitColor: trappistCols[ti],
      });
    }

    // SIRIUS BINARY SYSTEM (BRIGHTEST NIGHT STAR)
    addStarBody({
      id: 'sirius_a',
      name: 'SIRIUS A',
      subtitle: 'CANIS MAJOR · LUMINOUS A-TYPE BLUE-WHITE GIANT',
      pos: [-112000, 16000, -104000],
      radius: 760,
      mass: 3200000,
      mat: blueStarMat,
      coronaHex: 0xbae6fd,
      baseHex: 0xe0f2fe,
      categoryTag: 'star',
    });
    addRockyOrPlanet({
      id: 'sirius_prime',
      name: 'SIRIUS PRIME',
      subtitle: 'SIRIUS SYSTEM · DIAMOND VAPOR WORLD',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [-108000, 16000, -104000],
      radius: 320,
      mass: 165000,
      spinRate: 0.036,
      tex: neptuneTex,
      baseColorHex: 0x7dd3fc,
      canDestroy: true,
      atmoColor: 0xbae6fd,
      parentId: 'sirius_a',
      orbitA: 4200,
      orbitEcc: 0.03,
      orbitIncl: 0.05,
      orbitAngle: 2.2,
      orbitSpeed: 0.008,
      orbitColor: 0x7dd3fc,
      ringTex: uranusRingTex,
      ringInner: 430,
      ringOuter: 670,
    });

    // TRIANGULUM GALAXY (M33) BEYOND ANDROMEDA
    addStarBody({
      id: 'triangulum_core',
      name: 'TRIANGULUM CORE (M33)',
      subtitle: 'EXTRAGALACTIC SPIRAL · 2.7M LIGHT YEARS',
      pos: [188000, -18000, -148000],
      radius: 1450,
      mass: 9200000,
      mat: blueStarMat,
      coronaHex: 0x38bdf8,
      baseHex: 0x7dd3fc,
      categoryTag: 'galaxy',
    });
    addRockyOrPlanet({
      id: 'veridia_x',
      name: 'VERIDIA-X',
      subtitle: 'TRIANGULUM GALAXY · EMERALD BIOSPHERE WORLD',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [194000, -18000, -148000],
      radius: 250,
      mass: 31000,
      spinRate: 0.025,
      tex: earthTex,
      baseColorHex: 0x10b981,
      canDestroy: true,
      atmoColor: 0x34d399,
      parentId: 'triangulum_core',
      orbitA: 5600,
      orbitEcc: 0.03,
      orbitIncl: -0.05,
      orbitAngle: 0.7,
      orbitSpeed: 0.009,
      orbitColor: 0x10b981,
    });
    addRockyOrPlanet({
      id: 'thalassa_3',
      name: 'THALASSA-III',
      subtitle: 'TRIANGULUM GALAXY · DEEP AZURE SUPER-GIANT',
      kind: 'gas',
      categoryTag: 'gas',
      isEarth: false,
      canLand: true,
      pos: [197500, -18000, -148000],
      radius: 420,
      mass: 240000,
      spinRate: 0.032,
      tex: neptuneTex,
      baseColorHex: 0x3b82f6,
      canDestroy: true,
      atmoColor: 0x60a5fa,
      parentId: 'triangulum_core',
      orbitA: 9400,
      orbitEcc: 0.02,
      orbitIncl: 0.04,
      orbitAngle: 2.9,
      orbitSpeed: 0.005,
      orbitColor: 0x3b82f6,
      ringTex: saturnRingTex,
      ringInner: 560,
      ringOuter: 960,
    });

    // WHIRLPOOL GALAXY (M51) DEEP-COSMOS SUPER-CLUSTER
    addStarBody({
      id: 'whirlpool_core',
      name: 'WHIRLPOOL CORE (M51)',
      subtitle: 'GRAND DESIGN SPIRAL GALAXY · OUTER VOID FRONTIER',
      pos: [-192000, 26000, 165000],
      radius: 1550,
      mass: 11000000,
      mat: goldStarMat,
      coronaHex: 0xf472b6,
      baseHex: 0xfde047,
      categoryTag: 'galaxy',
    });
    addRockyOrPlanet({
      id: 'aether_5',
      name: 'AETHER-V',
      subtitle: 'WHIRLPOOL GALAXY · MOLTEN PRISM WORLD',
      kind: 'rocky',
      isEarth: false,
      canLand: true,
      pos: [-186000, 26000, 165000],
      radius: 280,
      mass: 36000,
      spinRate: 0.03,
      tex: pyrosTex,
      baseColorHex: 0xf97316,
      canDestroy: true,
      atmoColor: 0xfb923c,
      parentId: 'whirlpool_core',
      orbitA: 6200,
      orbitEcc: 0.04,
      orbitIncl: 0.07,
      orbitAngle: -1.4,
      orbitSpeed: 0.007,
      orbitColor: 0xfb923c,
    });

    buildInteractiveStarField();
  };

  buildAllBodies();

  // Every handcrafted galaxy gets the same 5-8 world treatment as the
  // procedurally streamed ones.
  for (const galaxyBody of bodies.filter((b) => b.categoryTag === 'galaxy' && !b.shattered)) {
    populateGalaxyWorlds(galaxyBody);
  }

  // Dynamically reveals orbiting exoplanets around any distant star Cel visits!
  const activateStarSystem = (starId: string): string | null => {
    const st = interactiveStars.find((s) => s.id === starId);
    if (!st) return null;
    if (st.spawnedPlanets) return st.name;
    st.spawnedPlanets = true;

    const starBody = addStarBody({
      id: `${st.id}_sun`,
      name: st.name,
      subtitle: 'DISCOVERED EXOPLANETARY STAR SYSTEM',
      pos: [st.pos.x, st.pos.y, st.pos.z],
      radius: 420,
      mass: 1600000,
      mat: st.colorHex === 0x93c5fd ? blueStarMat : goldStarMat,
      coronaHex: st.colorHex,
      baseHex: st.colorHex,
    });
    st.mesh.visible = false;
    if (st.flareSprite) st.flareSprite.visible = false;

    const texChoices = [pyrosTex, cryoTex, marsTex, earthTex, venusTex, neptuneTex];
    const count = 2 + (st.seed % 2);
    for (let k = 0; k < count; k++) {
      const orbitA = 1450 + k * 1350;
      const tex = texChoices[(st.seed + k) % texChoices.length];
      addRockyOrPlanet({
        id: `${st.id}_p${k + 1}`,
        name: `${st.name} ${['b', 'c', 'd'][k]}`,
        subtitle: 'DISCOVERED EXOPLANET · LANDABLE & CARVABLE',
        kind: k === 2 ? 'gas' : 'rocky',
        isEarth: false,
        canLand: true,
        pos: [starBody.pos.x + orbitA, starBody.pos.y, starBody.pos.z],
        radius: 95 + ((st.seed + k * 17) % 85),
        mass: 9000 + k * 4500,
        spinRate: 0.025,
        tex,
        baseColorHex: st.colorHex,
        canDestroy: true,
        atmoColor: st.colorHex,
        parentId: starBody.id,
        orbitA,
        orbitEcc: 0.03,
        orbitIncl: (k - 1) * 0.06,
        orbitAngle: (st.seed * 1.3 + k * 2.1) % (Math.PI * 2),
        orbitSpeed: 0.015 / (k + 1),
        orbitColor: st.colorHex,
      });
    }
    return `DISCOVERED EXOPLANETS ORBITING ${st.name}!`;
  };

  // =========================================================================
  // REAL 3D PLANET SLICING IN HALF (Aligned Along Exact Sweep Cut Plane!)
  // =========================================================================
  const slicePlanetInHalf = (
    body: CosmicBody,
    cutNormalWorld: THREE.Vector3,
    isDarkCel: boolean,
  ): { sliced: boolean; shattered: boolean; message?: string } => {
    if (!body.canDestroy || body.shattered) {
      return { sliced: false, shattered: false };
    }
    if (body.sliced) {
      shatterPlanet(body);
      return {
        sliced: true,
        shattered: true,
        message: `${body.name} OBLITERATED INTO STELLAR DEBRIS!`,
      };
    }

    body.sliced = true;
    body.integrity = Math.min(body.integrity, 55);
    body.implodeTimer = -1;
    body.imploded = false;

    const r = body.radius;
    const origMat = body.mesh ? (body.mesh.material as THREE.Material) : new THREE.MeshStandardMaterial({ color: body.baseColor });
    if (body.mesh) {
      body.mesh.visible = false;
    }

    const coreCapMat = new THREE.MeshBasicMaterial({
      map: moltenCoreTex,
      side: THREE.DoubleSide,
    });

    const buildHalf = (phiStart: number) => {
      const halfGroup = new THREE.Group();
      const hemiGeo = new THREE.SphereGeometry(r, 26, 18, phiStart, Math.PI);
      const hemiMesh = new THREE.Mesh(hemiGeo, origMat);
      halfGroup.add(hemiMesh);

      const capGeo = new THREE.CircleGeometry(r * 0.996, 32);
      const capMesh = new THREE.Mesh(capGeo, coreCapMat);
      capMesh.rotation.y = phiStart === 0 ? Math.PI : 0;
      halfGroup.add(capMesh);

      const coreRim = new THREE.Mesh(
        new THREE.RingGeometry(r * 0.94, r * 1.03, 32),
        new THREE.MeshBasicMaterial({
          color: 0xff6b2b,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      coreRim.rotation.y = capMesh.rotation.y;
      halfGroup.add(coreRim);

      return halfGroup;
    };

    body.group.updateWorldMatrix(true, false);
    const invWorldQ = new THREE.Quaternion().setFromRotationMatrix(body.group.matrixWorld).invert();
    const worldCutNormal = cutNormalWorld.clone().normalize();
    if (worldCutNormal.lengthSq() < 0.01) worldCutNormal.set(0, 1, 0);
    const localCutNormal = worldCutNormal.clone().applyQuaternion(invWorldQ).normalize();

    const alignQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), localCutNormal);

    const halfA = buildHalf(0);
    const halfB = buildHalf(Math.PI);
    halfA.quaternion.copy(alignQuat);
    halfB.quaternion.copy(alignQuat);
    body.group.add(halfA, halfB);
    body.halfA = halfA;
    body.halfB = halfB;

    const sepSpeed = (isDarkCel ? 16 : 9) + r * 0.08;
    body.halfVelA = localCutNormal.clone().multiplyScalar(sepSpeed);
    body.halfVelB = localCutNormal.clone().multiplyScalar(-sepSpeed);

    spawnShockRing(body.pos, r * 3.8, isDarkCel ? 0xff1e56 : 0x38bdf8, 1.8);
    spawnShockRing(body.pos, r * 2.5, 0xffae42, 1.3);
    spawnPolygonChunks(body.pos, worldCutNormal, isSoftwareGl ? 18 : 34, Math.max(2.2, r * 0.09), body.baseColor, 48);
    const sliceStrength = body.kind === 'star' ? 0.72 : 0.46;
    explosionHeatImpulse = Math.min(1, explosionHeatImpulse + sliceStrength * 0.6);
    onExplosion?.({
      bodyId: body.id,
      name: body.name,
      kind: body.kind,
      starDestroyed: body.kind === 'star',
      x: body.pos.x,
      y: body.pos.y,
      z: body.pos.z,
      radius: r,
      strength: sliceStrength,
      hitstopSec: 0.04,
    });
    onDestructionEvent?.({
      kind: 'slice',
      body,
      starDestroyed: body.kind === 'star',
      shakeStrength: sliceStrength,
      hitstopSec: 0.04,
      x: body.pos.x,
      y: body.pos.y,
      z: body.pos.z,
    });

    return {
      sliced: true,
      shattered: false,
      message: optimizedDestruction
        ? `${body.name} CLEAVED ALONG CUT PLANE — GRAVITATIONAL IMPLOSION IMMINENT!`
        : `${body.name} CLEAVED CLEANLY ALONG LASER CUT PLANE!`,
    };
  };

  // =========================================================================
  // SUPERNOVA REMNANTS — stars must leave matter behind, never vanish
  // =========================================================================
  const spawnSupernovaRemnant = (body: CosmicBody) => {
    const group = new THREE.Group();
    group.position.copy(body.pos);
    group.name = `${body.id}_supernova_remnant`;
    const coreR = Math.max(12, body.radius * 0.07);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(coreR, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xf8fbff }),
    );
    const coreGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: starFlareTex,
        color: 0xbfe8ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    coreGlow.scale.setScalar(body.radius * 3.2);
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(body.radius * 0.9, isSoftwareGl ? 26 : 48, isSoftwareGl ? 18 : 32),
      createSupernovaShockMaterial({
        colorA: 0xd8f4ff,
        colorB: 0x8b5cf6,
        seed: Math.random() * 20,
        software: isSoftwareGl,
      }),
    );
    shell.renderOrder = 6;
    const count = isSoftwareGl ? 520 : 1600;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
      ).normalize();
      const spread = body.radius * (0.12 + Math.random() * 0.22);
      positions[i * 3] = dir.x * spread;
      positions[i * 3 + 1] = dir.y * spread;
      positions[i * 3 + 2] = dir.z * spread;
      const speed = 90 + Math.random() * 340;
      velocities[i * 3] = dir.x * speed;
      velocities[i * 3 + 1] = dir.y * speed;
      velocities[i * 3 + 2] = dir.z * speed;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const dust = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0xdff4ff,
        size: 9,
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    group.add(core, coreGlow, shell, dust);
    root.add(group);
    supernovaRemnants.push({
      group,
      core,
      coreGlow,
      shell,
      dust,
      velocities,
      coreGeomRadius: coreR,
      life: 170,
      maxLife: 170,
      shellLife: 8.2,
      shellMaxLife: 8.2,
      shellAlive: true,
    });
    spawnShockRing(body.pos, body.radius * 6.5, 0xdff4ff, 2.8);
  };

  const ensureBaseOpacities = (body: CosmicBody) => {
    if (body.baseOpacities) return body.baseOpacities;
    const map = new Map<THREE.Material, number>();
    body.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (!material) return;
      const mats = Array.isArray(material) ? material : [material];
      for (const m of mats) {
        if (!map.has(m)) {
          map.set(m, typeof (m as THREE.MeshBasicMaterial).opacity === 'number'
            ? (m as THREE.MeshBasicMaterial).opacity
            : 1);
        }
      }
    });
    body.baseOpacities = map;
    return map;
  };

  const beginDissolve = (body: CosmicBody) => {
    ensureBaseOpacities(body);
    body.dissolve = 0;
  };

  const shatterPlanet = (body: CosmicBody) => {
    if (!body.canDestroy || body.shattered) return;
    body.shattered = true;
    body.sliced = true;
    body.integrity = 0;
    shatteredIds.add(body.id);
    if (body.kind === 'star') {
      releaseOrbitingChildren(body);
      spawnSupernovaRemnant(body);
    }
    spawnCosmicExplosion(body);
    const blastIsStar = body.kind === 'star';
    const blastMaxRadius = blastIsStar ? 80000 : body.radius * 30;
    const blastPower = blastIsStar ? 1.9 : 1.0;
    // Immediate momentum transfer along the shock front. This is the physical
    // impulse that visibly alters neighbouring orbits, independent of frame rate.
    for (const other of bodies) {
      if (other === body || other.shattered) continue;
      const dx = other.pos.x - body.pos.x;
      const dy = other.pos.y - body.pos.y;
      const dz = other.pos.z - body.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > blastMaxRadius || dist < 1e-3) continue;
      const falloff = Math.max(0, 1 - dist / blastMaxRadius);
      const massFactor = Math.max(0.3, Math.min(2.6, 26000 / Math.max(900, other.mass)));
      const impulse = blastPower * 4200 * falloff * falloff * massFactor;
      if (impulse < 1.2) continue;
      other.vel.x += (dx / dist) * impulse;
      other.vel.y += (dy / dist) * impulse * 0.7;
      other.vel.z += (dz / dist) * impulse;
      other.tkDetached = true;
      if (other.orbitLine) other.orbitLine.visible = false;
    }
    blastWaves.push({
      origin: body.pos.clone(),
      radius: body.radius * 0.7,
      previousRadius: 0,
      maxRadius: blastMaxRadius,
      speed: blastIsStar ? 15000 : Math.max(1800, body.radius * 5.2),
      power: blastPower,
      life: blastIsStar ? 5.2 : 3.6,
      sourceId: body.id,
    });
    spawnShockRing(body.pos, body.radius * 6.4, 0xff2b6a, 2.5);
    spawnShockRing(body.pos, body.radius * 4.1, 0xfef08a, 1.8);
    spawnShockRing(body.pos, body.radius * 2.3, 0xffffff, 1.1);
    beginDissolve(body);
    spawnPolygonChunks(
      body.pos,
      new THREE.Vector3(0, 1, 0),
      isSoftwareGl ? 36 : 78,
      Math.max(3.2, body.radius * 0.13),
      body.baseColor,
      94,
    );
    const blastStrength =
      body.kind === 'star'
        ? 1
        : Math.max(0.42, Math.min(0.95, 0.5 + Math.log10(1 + body.radius / 140) * 0.3));
    explosionHeatImpulse = Math.min(1, explosionHeatImpulse + blastStrength * 0.95);
    onExplosion?.({
      bodyId: body.id,
      name: body.name,
      kind: body.kind,
      starDestroyed: body.kind === 'star',
      x: body.pos.x,
      y: body.pos.y,
      z: body.pos.z,
      radius: body.radius,
      strength: blastStrength,
      hitstopSec: blastStrength >= 0.9 ? 0.075 : blastStrength >= 0.7 ? 0.055 : 0.035,
    });
    onDestructionEvent?.({
      kind: 'shatter',
      body,
      starDestroyed: body.kind === 'star',
      shakeStrength: blastStrength,
      hitstopSec: blastStrength >= 0.9 ? 0.075 : 0.045,
      x: body.pos.x,
      y: body.pos.y,
      z: body.pos.z,
    });
  };

  // =========================================================================
  // MASS-SCALED LASER CARVING & DYNAMIC SWEEP-PLANE SLICING
  // =========================================================================
  const _csUp = new THREE.Vector3(0, 1, 0);
  const _csZero = new THREE.Vector3(0, 0, 0);
  const _csV1 = new THREE.Vector3();
  const _csV2 = new THREE.Vector3();
  const _csV3 = new THREE.Vector3();
  const _csV4 = new THREE.Vector3();
  const _csV5 = new THREE.Vector3();
  const _csV6 = new THREE.Vector3();

  const carvePlanetPolygon = (
    body: CosmicBody,
    hitWorld: THREE.Vector3,
    power: number,
    isDarkCel: boolean,
    beamDirWorld?: THREE.Vector3,
    isSuperBeam = false,
  ): { sliced: boolean; shattered: boolean; message?: string } => {
    if (!body.canDestroy || body.shattered) {
      return { sliced: false, shattered: false };
    }

    const resist = computePlanetCutResistance(body.radius, body.mass);
    const superPowerMult = isSuperBeam ? 2.6 : 1.0;

    if (body.sliced) {
      if (isSuperBeam || body.sliceProgress > 0.35) {
        body.integrity = Math.max(
          0,
          body.integrity - power * superPowerMult * (isDarkCel ? 1.55 : 0.85) * resist.damageDampFactor,
        );
        if (body.integrity <= 0) {
          shatterPlanet(body);
          return { sliced: true, shattered: true, message: `${body.name} SUPERNOVA DETONATED!` };
        }
      }
      return { sliced: true, shattered: false };
    }

    const localHit = _csV1.copy(hitWorld);
    body.group.worldToLocal(localHit);
    const localNorm = _csV2.copy(localHit).normalize();
    const worldNorm = _csV3.copy(hitWorld).sub(body.pos).normalize();

    if (body.lastHitWorld) {
      const stepWorld = _csV4.copy(hitWorld).sub(body.lastHitWorld);
      const stepLen = stepWorld.length();
      if (stepLen > 0.4 && stepLen < body.radius * 1.4) {
        body.cutSweepAccum += stepLen * (isSuperBeam ? 1.65 : 1.0);
        if (!body.lastSweepDir) {
          body.lastSweepDir = stepWorld.clone().normalize();
        } else {
          body.lastSweepDir.lerp(stepWorld.divideScalar(stepLen), 0.35).normalize();
        }
      }
    } else if (isSuperBeam) {
      // Sustained Super ALT beam accumulates thermal shear along body equator/beam sweep
      body.cutSweepAccum += Math.max(8, body.radius * 0.16);
    }
    if (!body.lastHitLocal) body.lastHitLocal = localHit.clone();
    else body.lastHitLocal.copy(localHit);
    if (!body.lastHitWorld) body.lastHitWorld = hitWorld.clone();
    else body.lastHitWorld.copy(hitWorld);

    if (body.mesh && body.mesh.geometry.attributes.position && body.mesh.geometry.attributes.color) {
      const posAttr = body.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const colAttr = body.mesh.geometry.attributes.color as THREE.BufferAttribute;
      const carveRadius = body.radius * (isDarkCel ? 0.24 : 0.18) * (isSuperBeam ? 1.55 : 1.0);
      const carveDepth = body.radius * (isDarkCel ? 0.12 : 0.075) * (isSuperBeam ? 1.65 : 1.0);
      const sides = 6;

      const vTmp = _csV4;
      const rel = _csV5;
      const tangentA = _csV6.copy(_csUp).cross(localNorm);
      if (tangentA.lengthSq() < 0.01) tangentA.set(1, 0, 0).cross(localNorm);
      tangentA.normalize();
      const tangentB = new THREE.Vector3().crossVectors(localNorm, tangentA).normalize();

      for (let i = 0; i < posAttr.count; i++) {
        vTmp.fromBufferAttribute(posAttr, i);
        const dist = vTmp.distanceTo(localHit);
        if (dist < carveRadius) {
          const u = 1 - dist / carveRadius;
          rel.copy(vTmp).sub(localHit);
          const ang = Math.atan2(rel.dot(tangentB), rel.dot(tangentA));
          const polyMask = 0.72 + 0.28 * Math.cos(ang * sides);
          const indent = carveDepth * u * u * polyMask;
          const curLen = vTmp.length();
          const newLen = Math.max(body.radius * 0.48, curLen - indent);
          vTmp.setLength(newLen);
          posAttr.setXYZ(i, vTmp.x, vTmp.y, vTmp.z);

          const heat = Math.min(1, u * (isSuperBeam ? 1.85 : 1.35));
          colAttr.setXYZ(
            i,
            THREE.MathUtils.lerp(colAttr.getX(i), isSuperBeam ? 1.8 : 1.5, heat),
            THREE.MathUtils.lerp(colAttr.getY(i), isSuperBeam ? 0.45 : 0.38, heat),
            THREE.MathUtils.lerp(colAttr.getZ(i), isSuperBeam ? 0.25 : 0.12, heat),
          );
        }
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      body.mesh.geometry.computeVertexNormals();
    }

    const minIntegrityFloor = isSuperBeam ? 0 : 15;
    body.integrity = Math.max(
      minIntegrityFloor,
      body.integrity - power * superPowerMult * (isDarkCel ? 1.15 : 0.6) * resist.damageDampFactor,
    );
    spawnPolygonChunks(
      hitWorld,
      worldNorm,
      isSoftwareGl ? (isSuperBeam ? 6 : 4) : (isSuperBeam ? 12 : 8),
      Math.max(1.4, body.radius * (isSuperBeam ? 0.065 : 0.045)),
      body.baseColor,
      isSuperBeam ? 48 : 34,
    );

    const sweepNeeded = resist.requiredSweepDistance * (isDarkCel ? 0.72 : 1.0) * (isSuperBeam ? 0.52 : 1.0);
    if (body.cutSweepAccum >= sweepNeeded || (isSuperBeam && body.integrity <= 0)) {
      let cutNormal: THREE.Vector3;
      const beam = beamDirWorld ? beamDirWorld.clone().normalize() : worldNorm.clone().negate();
      if (body.lastSweepDir && body.lastSweepDir.lengthSq() > 0.05) {
        cutNormal = beam.clone().cross(body.lastSweepDir);
      } else {
        cutNormal = new THREE.Vector3(0, 1, 0).cross(beam);
      }
      if (cutNormal.lengthSq() < 0.01) {
        cutNormal.set(1, 0, 0).cross(beam);
      }
      const slicedRes = slicePlanetInHalf(body, cutNormal.normalize(), isDarkCel || isSuperBeam);
      if (isSuperBeam && body.integrity <= 0 && !slicedRes.shattered) {
        shatterPlanet(body);
        return { sliced: true, shattered: true, message: `${body.name} VAPORIZED BY SUPER BEAM!` };
      }
      return slicedRes;
    }

    return { sliced: false, shattered: false };
  };

  // =========================================================================
  // GOD POWERS: MICRO-SINGULARITY, COSMIC NOVA, ROGUE MOON LAUNCH
  // =========================================================================
  const buildCinematicSingularity = (radius: number, seed: number) => {
    const group = new THREE.Group();
    group.name = 'micro_singularity_visual';
    const widthSegs = isSoftwareGl ? 20 : 32;
    const heightSegs = isSoftwareGl ? 12 : 20;

    // 1. Event horizon: an actual black sphere so nothing bleeds through.
    const horizon = new THREE.Mesh(
      new THREE.SphereGeometry(radius, widthSegs, heightSegs),
      new THREE.MeshBasicMaterial({ color: 0x000000 }),
    );
    horizon.renderOrder = 2;

    // 2. Lensing shell: shears a procedural sky around the silhouette and
    //    paints the thin Einstein/photon ring.
    const lensMat = createSingularityLensMaterial({
      seed,
      rim: 0xffe6bd,
      halo: 0xff5e9c,
      sky: 0x2a0f4a,
      software: isSoftwareGl,
    });
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.62, widthSegs, heightSegs),
      lensMat,
    );
    lens.renderOrder = 3;

    // 3. Tight photon-sphere ring hugging the horizon, aligned with the disk.
    const photon = new THREE.Mesh(
      new THREE.TorusGeometry(
        radius * 1.06,
        Math.max(0.3, radius * 0.032),
        8,
        isSoftwareGl ? 32 : 64,
      ),
      new THREE.MeshBasicMaterial({
        color: 0xfff3d6,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    photon.rotation.set(Math.PI * 0.46, 0.18, 0);
    photon.renderOrder = 4;

    // 4. Counter-rotating accretion layers for parallax + Doppler shear.
    const diskGeo = new THREE.RingGeometry(0.3, 1.0, isSoftwareGl ? 48 : 112, 1);
    const diskMat = createSingularityDiskMaterial({
      seed,
      hot: 0xfff7e6,
      mid: 0xff8f3c,
      outer: 0x7a1fd0,
      software: isSoftwareGl,
    });
    const disk = new THREE.Mesh(diskGeo, diskMat);
    disk.scale.setScalar(radius * 4.5);
    disk.rotation.set(Math.PI * 0.46, 0.18, 0);
    disk.renderOrder = 5;

    const disk2Mat = createSingularityDiskMaterial({
      seed: seed + 17.31,
      hot: 0xffe9ff,
      mid: 0xd97bff,
      outer: 0x3b0f7a,
      boost: 0.55,
      software: isSoftwareGl,
    });
    const disk2 = new THREE.Mesh(diskGeo, disk2Mat);
    disk2.scale.setScalar(radius * 5.7);
    disk2.rotation.set(Math.PI * 0.535, -0.34, 0);
    disk2.renderOrder = 4;

    // 5. Turbulent plasma sleeve boiling around the photon sphere.
    const auraMat = createPlasmaAuraMaterial({
      seed,
      cool: 0x5b21b6,
      hot: 0xff8fb8,
      software: isSoftwareGl,
    });
    const aura = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 2.35, widthSegs, heightSegs),
      auraMat,
    );
    aura.renderOrder = 6;

    // 6. Twin relativistic jets with flowing plasma streaks.
    const jetMat = createSingularityJetMaterial({ seed, software: isSoftwareGl });
    const jetGeo = new THREE.ConeGeometry(
      radius * 0.2,
      radius * 6.2,
      isSoftwareGl ? 10 : 18,
      1,
      true,
    );
    const jetTop = new THREE.Mesh(jetGeo, jetMat);
    jetTop.rotation.x = Math.PI;
    jetTop.position.y = radius * 3.1;
    jetTop.renderOrder = 3;
    const jetBot = new THREE.Mesh(jetGeo, jetMat);
    jetBot.position.y = -radius * 3.1;
    jetBot.renderOrder = 3;

    // 7. Bloom-friendly halo: ring-shaped texture, depth-tested so the dark
    //    horizon occludes its center and only the halo rim survives.
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: blackHoleRingTex,
        color: 0xffd9f2,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        fog: false,
        toneMapped: false,
      }),
    );
    glow.scale.setScalar(radius * 9.5);
    glow.renderOrder = 1;
    glow.frustumCulled = false;

    group.add(horizon, lens, photon, disk, disk2, aura, jetTop, jetBot, glow);
    return {
      group,
      horizon,
      lens,
      photon,
      disk,
      disk2,
      aura,
      jetTop,
      jetBot,
      glow,
      mats: [lensMat, diskMat, disk2Mat, auraMat, jetMat],
    };
  };

  const spawnMicroBlackHole = (pos: THREE.Vector3) => {
    if (microHoles.length >= 4) {
      const old = microHoles.shift();
      if (old) {
        root.remove(old.group);
        disposeObjectTree(old.group);
      }
    }
    // Micro-singularities used to be 14 units wide and vanished against the
    // starfield. A 160-unit photon-ring core reads as a real black hole from
    // the creation distance without swallowing the whole screen.
    const visual = buildCinematicSingularity(160, Math.random() * 37 + 1);
    visual.group.position.copy(pos);
    root.add(visual.group);
    spawnShockRing(pos, 1650, 0xe879f9, 1.5);
    spawnShockRing(pos, 960, 0xffffff, 1.05);
    microHoles.push({
      group: visual.group,
      disk: visual.disk,
      pos: pos.clone(),
      mass: 95000,
      radius: 160,
      life: 28,
      disk2: visual.disk2,
      photon: visual.photon,
      aura: visual.aura,
      glow: visual.glow,
      jetTop: visual.jetTop,
      jetBot: visual.jetBot,
      lens: visual.lens,
      mats: visual.mats,
      spin: 0,
    });
  };

  const consumeWhiteHole = () => {
    if (!whiteHole) return;
    root.remove(whiteHole.group);
    disposeObjectTree(whiteHole.group);
    if (whiteHole.ownedTextures) {
      for (const tex of whiteHole.ownedTextures) tex.dispose();
    }
    whiteHole = null;
  };

  const spawnWhiteHole = (pos: THREE.Vector3) => {
    consumeWhiteHole();
    const group = new THREE.Group();
    group.position.copy(pos);
    group.name = 'violent_white_hole';
    const wSeg = isSoftwareGl ? 24 : 40;
    const hSeg = isSoftwareGl ? 16 : 28;

    // 1. Blinding boiling-plasma core.
    const coreMat = createWhiteHoleCoreMaterial({ software: isSoftwareGl });
    const core = new THREE.Mesh(new THREE.SphereGeometry(110, wSeg, hSeg), coreMat);
    core.renderOrder = 6;

    // 2. Lensing shell: hard white Einstein ring wrapping the core.
    const lensMat = createSingularityLensMaterial({
      seed: 7.19,
      rim: 0xffffff,
      halo: 0x9fe8ff,
      sky: 0xd7f4ff,
      software: isSoftwareGl,
    });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(430, wSeg, hSeg), lensMat);
    lens.renderOrder = 5;

    // 3. Huge additive halo sprite for the bloom pass to latch onto.
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: starFlareTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    halo.scale.setScalar(3200);
    halo.frustumCulled = false;

    // 4. Radial light rays baked into a canvas so they rotate as one sheet.
    const raysTex = createRadialRaysTexture();
    const rays = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: raysTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        fog: false,
        toneMapped: false,
      }),
    );
    rays.scale.setScalar(5400);
    rays.renderOrder = 7;
    rays.frustumCulled = false;

    // 5. Five independently precessing accretion rings.
    const rings: THREE.Mesh[] = [];
    const ringDefs = [
      { r: 205, tube: 12, color: 0xffffff, tilt: 0.0 },
      { r: 305, tube: 9.5, color: 0x9fe8ff, tilt: 0.42 },
      { r: 420, tube: 7.5, color: 0xfff1c2, tilt: -0.34 },
      { r: 555, tube: 5.5, color: 0xc7f9ff, tilt: 0.78 },
      { r: 700, tube: 4, color: 0xffffff, tilt: -0.6 },
    ];
    for (let i = 0; i < ringDefs.length; i++) {
      const def = ringDefs[i];
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(def.r, def.tube, 8, isSoftwareGl ? 60 : 128),
        new THREE.MeshBasicMaterial({
          color: def.color,
          transparent: true,
          opacity: 0.86 - i * 0.1,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      ring.rotation.set(Math.PI * 0.5 + def.tilt, i * 0.7, i * 0.4);
      ring.renderOrder = 4;
      group.add(ring);
      rings.push(ring);
    }

    // 6. Bipolar particle jets blasting away from the poles.
    const jetCount = isSoftwareGl ? 260 : 780;
    const jetPos = new Float32Array(jetCount * 3);
    const jetVel = new Float32Array(jetCount * 3);
    for (let i = 0; i < jetCount; i++) {
      const up = i % 2 === 0;
      const y = 130 + Math.random() * 1250;
      const spread = 26 + y * 0.09;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * spread;
      jetPos[i * 3] = Math.cos(a) * rr;
      jetPos[i * 3 + 1] = up ? y : -y;
      jetPos[i * 3 + 2] = Math.sin(a) * rr;
      const speed = 220 + Math.random() * 760;
      jetVel[i * 3] = Math.cos(a) * 26;
      jetVel[i * 3 + 1] = up ? speed : -speed;
      jetVel[i * 3 + 2] = Math.sin(a) * 26;
    }
    const jetGeo = new THREE.BufferGeometry();
    jetGeo.setAttribute('position', new THREE.BufferAttribute(jetPos, 3));
    const jetPoints = new THREE.Points(
      jetGeo,
      new THREE.PointsMaterial({
        color: 0xf2fbff,
        size: 30,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
        toneMapped: false,
      }),
    );
    jetPoints.frustumCulled = false;
    jetPoints.renderOrder = 6;

    group.add(core, lens, halo, rays, jetPoints);
    root.add(group);

    whiteHole = {
      group,
      pos: pos.clone(),
      radius: 260,
      core,
      halo,
      rings,
      spin: 0,
      rays,
      lens,
      jetPoints,
      jetVel,
      mats: [coreMat, lensMat],
      ownedTextures: [raysTex],
    };

    // 7. Layered expanding shockwave front.
    spawnShockRing(pos, 4600, 0xffffff, 3.8);
    spawnShockRing(pos, 3300, 0x9fe8ff, 3.0);
    spawnShockRing(pos, 2200, 0x7dd3fc, 2.3);
    spawnShockRing(pos, 1300, 0xfff1c2, 1.6);
    spawnShockRing(pos, 700, 0xffffff, 1.1);
  };

  const getWhiteHole = () =>
    whiteHole ? { pos: whiteHole.pos.clone(), radius: whiteHole.radius } : null;

  const spawnGalaxyAt = (pos: THREE.Vector3) => {
    if (createdGalaxies.length >= 6) {
      const old = createdGalaxies.shift();
      if (old) {
        root.remove(old.group);
        old.group.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.Material | undefined;
          if (mat) mat.dispose();
        });
      }
    }
    const group = new THREE.Group();
    group.position.copy(pos);
    group.name = 'total_creation_galaxy';
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createdGalaxyTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sprite.scale.setScalar(10200);
    const core = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: starFlareTex,
        color: 0xfff4d6,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    core.scale.setScalar(2000);
    group.add(sprite, core);

    // A sparse 3D halo of stars makes the galaxy feel volumetric, not a decal.
    const count = isSoftwareGl ? 340 : 1150;
    const pts = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const arm = i % 4;
      const t = Math.pow(Math.random(), 0.55);
      const a = (arm / 4) * Math.PI * 2 + t * 6.0;
      const r = 160 + t * 5400;
      pts[i * 3] = Math.cos(a) * r + (Math.random() - 0.5) * 340;
      pts[i * 3 + 1] = (Math.random() - 0.5) * 640;
      pts[i * 3 + 2] = Math.sin(a) * r * 0.55 + (Math.random() - 0.5) * 340;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const dust = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0xfff2d0,
        size: 22,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    group.add(dust);
    root.add(group);
    createdGalaxies.push({ group, spin: 0.045, life: Infinity, dust });
    spawnShockRing(pos, 3500, 0xc084fc, 2.4);
    spawnShockRing(pos, 2100, 0xffffff, 1.5);
  };

  const spawnPlanetAt = (pos: THREE.Vector3): CosmicBody | null => {
    createdPlanetCounter += 1;
    const body = addRockyOrPlanet({
      id: `created_world_${createdPlanetCounter}`,
      name: `CEL'S WORLD ${createdPlanetCounter}`,
      subtitle: 'TOTAL CREATION · A BRAND-NEW WORLD',
      kind: 'rocky',
      isEarth: false,
      canLand: false,
      pos: [pos.x, pos.y, pos.z],
      radius: 140,
      mass: 5200,
      spinRate: 0.06,
      tex: cryoTex,
      baseColorHex: 0x93c5fd,
      canDestroy: true,
      categoryTag: 'planet',
    });
    spawnShockRing(body.pos, 900, 0x7dd3fc, 1.8);
    spawnShockRing(body.pos, 500, 0xffffff, 1.2);
    return body;
  };

  const annihilateNearestBlackHole = (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
  ): string | null => {
    let best: CosmicBody | null = null;
    let bestScore = -Infinity;
    for (const b of bodies) {
      if (b.shattered || b.kind !== 'blackhole') continue;
      const dx = b.pos.x - origin.x;
      const dy = b.pos.y - origin.y;
      const dz = b.pos.z - origin.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
      if (dot < 0.05) continue;
      const score = dot * 100000 - dist;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (!best) return null;
    best.shattered = true;
    best.sliced = true;
    best.integrity = 0;
    beginDissolve(best);
    if (best.orbitLine) best.orbitLine.visible = false;
    shatteredIds.add(best.id);
    spawnShockRing(best.pos, best.radius * 5.2, 0xffffff, 3.2);
    spawnShockRing(best.pos, best.radius * 3.1, 0x7dd3fc, 2.2);
    spawnShockRing(best.pos, best.radius * 1.8, 0xc084fc, 1.4);
    spawnPolygonChunks(
      best.pos,
      new THREE.Vector3(0, 1, 0),
      isSoftwareGl ? 12 : 26,
      Math.max(6, best.radius * 0.08),
      new THREE.Color(0x9b7bd4),
      74,
    );
    return best.name;
  };

  const realityObliterate = (
    origin: THREE.Vector3,
    isDarkCel: boolean,
  ): { destroyed: number; names: string[] } => {
    let destroyed = 0;
    const names: string[] = [];
    for (const b of bodies) {
      if (b.shattered) continue;
      b.shattered = true;
      b.sliced = true;
      b.integrity = 0;
      shatteredIds.add(b.id);
      beginDissolve(b);
      destroyed += 1;
      names.push(b.name);
      if (b.orbitLine) b.orbitLine.visible = false;
      if (b.kind === 'star') spawnSupernovaRemnant(b);
      if (b.kind === 'blackhole') {
        spawnShockRing(b.pos, b.radius * 6.4, 0xffffff, 3.0);
        spawnShockRing(b.pos, b.radius * 4.2, 0x7dd3fc, 2.1);
        spawnShockRing(b.pos, b.radius * 2.3, 0xc084fc, 1.4);
      } else if (destroyed <= 24) {
        spawnCosmicExplosion(b);
        spawnShockRing(b.pos, b.radius * 5.2, isDarkCel ? 0xff1e56 : 0xff2b6a, 2.2);
        spawnShockRing(b.pos, b.radius * 3.1, 0xfef08a, 1.4);
        spawnPolygonChunks(
          b.pos,
          new THREE.Vector3(0, 1, 0),
          isSoftwareGl ? 8 : 18,
          Math.max(3, b.radius * 0.11),
          b.baseColor,
          92,
        );
      }
    }
    for (const mh of microHoles) {
      root.remove(mh.group);
      disposeObjectTree(mh.group);
    }
    microHoles.length = 0;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      spawnShockRing(
        new THREE.Vector3(
          origin.x + Math.cos(a) * 900,
          origin.y + (i % 3) * 180,
          origin.z + Math.sin(a) * 900,
        ),
        4200,
        i % 2 === 0 ? 0xffffff : 0xff2b6a,
        2.8,
      );
    }
    return { destroyed, names };
  };

  const triggerCosmicNova = (origin: THREE.Vector3, isDarkCel: boolean): string => {
    const blastR = isDarkCel ? 560 : 300;
    spawnShockRing(origin, blastR, isDarkCel ? 0xff1e56 : 0xa855f7, 1.7);
    spawnShockRing(origin, blastR * 0.65, 0xfef08a, 1.15);

    let hitCount = 0;
    for (const b of bodies) {
      if (b.shattered || !b.canDestroy) continue;
      const dist = b.pos.distanceTo(origin) - b.radius;
      if (dist < blastR) {
        hitCount++;
        const dir = b.pos.clone().sub(origin).normalize();
        const surfacePt = b.pos.clone().sub(dir.clone().multiplyScalar(b.radius));
        if (isDarkCel && dist < blastR * 0.45 && b.radius < 220) {
          slicePlanetInHalf(b, new THREE.Vector3(-dir.z, 0.25, dir.x).normalize(), true);
        } else {
          carvePlanetPolygon(b, surfacePt, isDarkCel ? 34 : 18, isDarkCel);
        }
      }
    }
    return hitCount > 0 ? `COSMIC NOVA STRUCK ${hitCount} CELESTIAL BODIES!` : 'COSMIC NOVA UNLEASHED!';
  };

  const launchRogueMoon = (origin: THREE.Vector3, dir: THREE.Vector3, isDarkCel: boolean) => {
    if (rogueMoons.length >= 6) {
      const old = rogueMoons.shift();
      if (old) {
        root.remove(old.mesh);
        (old.mesh.material as THREE.Material).dispose();
      }
    }
    const r = isDarkCel ? 16 : 10;
    const mesh = new THREE.Mesh(
      new THREE.DodecahedronGeometry(r, 1),
      new THREE.MeshStandardMaterial({
        map: moonTex,
        color: isDarkCel ? 0xffc8a2 : 0xd4d4d8,
        emissive: isDarkCel ? 0x9a3412 : 0x18181b,
        emissiveIntensity: isDarkCel ? 0.85 : 0.15,
        roughness: 0.78,
        flatShading: true,
      }),
    );
    const startPos = origin.clone().addScaledVector(dir, r + 14);
    mesh.position.copy(startPos);
    root.add(mesh);
    rogueMoons.push({
      mesh,
      pos: startPos,
      vel: dir.clone().normalize().multiplyScalar(isDarkCel ? 340 : 220),
      radius: r,
      mass: 240,
      life: 16,
    });
  };

  const unloadSectorEntry = (entry: LoadedSectorEntry) => {
    for (const b of entry.bodies) {
      root.remove(b.group);
      if (b.ownedMaterials) {
        for (const m of b.ownedMaterials) m.dispose();
      }
      if (b.orbitLine) {
        orbitLinesGroup.remove(b.orbitLine);
        b.orbitLine.geometry.dispose();
        (b.orbitLine.material as THREE.Material).dispose();
      }
      const idx = bodies.indexOf(b);
      if (idx >= 0) bodies.splice(idx, 1);
    }
    if (entry.dust) {
      root.remove(entry.dust);
      entry.dust.geometry.dispose();
      (entry.dust.material as THREE.Material).dispose();
    }
    for (const m of entry.starMats) m.dispose();
  };

  const spawnSectorIfNeeded = (sx: number, sy: number, sz: number) => {
    const key = `${sx},${sy},${sz}`;
    if (loadedSectors.has(key)) return;
    const sec = generateInfiniteCosmicSector(sx, sy, sz);
    if (sec.bodies.length === 0) {
      loadedSectors.set(key, { bodies: [], starMats: [] });
      return;
    }

    const spawnedBodies: CosmicBody[] = [];
    const starMats: THREE.ShaderMaterial[] = [];
    let primaryParentId: string | undefined;
    let dust: THREE.Points | undefined;

    for (const seed of sec.bodies) {
      if (shatteredIds.has(seed.id)) continue;
      const wx = sec.centerX + seed.offsetX;
      const wy = sec.centerY + seed.offsetY;
      const wz = sec.centerZ + seed.offsetZ;

      if (seed.category === 'star' || seed.category === 'galaxy') {
        const coreHex = new THREE.Color(seed.starColor ?? '#fff1c1').getHex();
        const flareHex = new THREE.Color(seed.starCoronaColor ?? '#ff7043').getHex();
        const starMat = createSolarShaderMaterial(coreHex, flareHex);
        starMats.push(starMat);
        const body = addStarBody({
          id: seed.id,
          name: seed.name,
          subtitle:
            seed.texKind === 'pulsar'
              ? 'MILLISECOND PULSAR · MAGNETOSPHERE STROBE'
              : seed.category === 'galaxy'
                ? 'EXTRAGALACTIC SPIRAL CLUSTER'
                : 'NASA EXOPLANET ARCHIVE · PROCEDURAL STAR',
          pos: [wx, wy, wz],
          radius: seed.radius,
          mass: seed.mass,
          mat: starMat,
          coronaHex: flareHex,
          baseHex: coreHex,
          categoryTag: seed.category === 'galaxy' ? 'galaxy' : 'star',
        });
        if (!primaryParentId) primaryParentId = body.id;
        spawnedBodies.push(body);

        if (seed.category === 'galaxy') {
          const ptsCount = isSoftwareGl ? 360 : 1000;
          const pArr = new Float32Array(ptsCount * 3);
          const cArr = new Float32Array(ptsCount * 3);
          const cTmp = new THREE.Color();
          for (let i = 0; i < ptsCount; i++) {
            const arm = i % 2;
            const r = seed.radius * 0.7 + Math.pow((i + 1) / ptsCount, 0.85) * seed.radius * 5.8;
            const a = arm * Math.PI + r * 0.00055 + ((i * 37) % 100) * 0.007;
            pArr[i * 3] = wx + Math.cos(a) * r;
            pArr[i * 3 + 1] = wy + (Math.sin(i * 1.9) * 0.5) * Math.max(180, seed.radius * 0.55);
            pArr[i * 3 + 2] = wz + Math.sin(a) * r;
            cTmp.setHex(r < seed.radius * 2 ? coreHex : flareHex);
            cArr[i * 3] = cTmp.r;
            cArr[i * 3 + 1] = cTmp.g;
            cArr[i * 3 + 2] = cTmp.b;
          }
          const pGeo = new THREE.BufferGeometry();
          pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
          pGeo.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
          dust = new THREE.Points(
            pGeo,
            new THREE.PointsMaterial({
              size: 240,
              vertexColors: true,
              transparent: true,
              opacity: 0.72,
              depthWrite: false,
              sizeAttenuation: true,
            }),
          );
          dust.frustumCulled = false;
          root.add(dust);
        }
      } else {
        const ringColorHex = seed.ringColor ? new THREE.Color(seed.ringColor).getHex() : undefined;
        const palette = CELESTIAL_PALETTES[resolveCelestialPalette(seed.id, seed.texKind)];
        const gasPalette =
          seed.category === 'gas' ? pickGasGiantPalette(seed.id, seed.texKind) : null;
        const body = addRockyOrPlanet({
          id: seed.id,
          name: seed.name,
          subtitle: 'DEEP-SPACE EXOPLANET ARCHIVE · LANDABLE & CARVABLE',
          kind: seed.category === 'gas' ? 'gas' : 'rocky',
          categoryTag: seed.category === 'moon' ? 'moon' : seed.category === 'gas' ? 'gas' : 'planet',
          isEarth: false,
          canLand: seed.isLandable,
          pos: [wx, wy, wz],
          radius: seed.radius,
          mass: seed.mass,
          spinRate: 0.024,
          palette,
          gasShader: gasPalette
            ? {
                colA: gasPalette.colA,
                colB: gasPalette.colB,
                colC: gasPalette.colC,
                hasStormSpot: gasPalette.hasStormSpot,
              }
            : undefined,
          baseColorHex: ringColorHex ?? palette.baseHex,
          canDestroy: true,
          atmoColor: ringColorHex ?? palette.atmoHex,
          auroraColor: gasPalette ? gasPalette.aurora : palette.auroraHex,
          parentId: seed.orbitRadius > 0 ? primaryParentId : undefined,
          orbitA: seed.orbitRadius > 0 ? seed.orbitRadius : 0,
          orbitEcc: 0.03,
          orbitIncl: 0.04,
          orbitAngle: seed.orbitPhase,
          orbitSpeed: seed.orbitSpeed,
          orbitColor: ringColorHex ?? palette.ringHex,
          // Authored seed rings are kept; every other world's ring is decided
          // deterministically inside addRockyOrPlanet (~50% of planets).
          ringTex: seed.ringColor
            ? seed.texKind === 'uranus' || seed.texKind === 'cryo'
              ? uranusRingTex
              : saturnRingTex
            : undefined,
          ringInner: seed.ringColor ? seed.radius * 1.36 : undefined,
          ringOuter: seed.ringColor ? seed.radius * 2.22 : undefined,
          ringTint: ringColorHex ?? palette.ringHex,
        });
        spawnedBodies.push(body);
      }
    }

    // Every true galaxy gets a 5-8 world core system. Population runs after the
    // seed loop so pre-generated core worlds count toward the total.
    const galaxyBodies = spawnedBodies.filter(
      (b) => b.categoryTag === 'galaxy' && b.radius >= GALAXY_CORE_MIN_RADIUS,
    );
    for (const galaxyBody of galaxyBodies) {
      populateGalaxyWorlds(galaxyBody, spawnedBodies);
    }

    loadedSectors.set(key, { bodies: spawnedBodies, dust, starMats });
  };

  const updateInfiniteSectors = (playerPos: THREE.Vector3) => {
    const half = COSMIC_SECTOR_SIZE * 0.5;
    const csx = Math.floor((playerPos.x + half) / COSMIC_SECTOR_SIZE);
    const csy = Math.floor((playerPos.y + half) / COSMIC_SECTOR_SIZE);
    const csz = Math.floor((playerPos.z + half) / COSMIC_SECTOR_SIZE);
    const key = `${csx},${csy},${csz}`;
    if (key === lastSectorCheckKey) return;
    lastSectorCheckKey = key;

    for (const [k, entry] of loadedSectors.entries()) {
      const parts = k.split(',').map((n) => Number.parseInt(n, 10));
      if (
        Math.abs(parts[0] - csx) > 2 ||
        Math.abs(parts[1] - csy) > 2 ||
        Math.abs(parts[2] - csz) > 2
      ) {
        unloadSectorEntry(entry);
        loadedSectors.delete(k);
      }
    }

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          spawnSectorIfNeeded(csx + dx, csy + dy, csz + dz);
        }
      }
    }
  };

  const restoreAllPlanets = () => {
    shatteredIds.clear();
    lastSectorCheckKey = '';
    for (const entry of loadedSectors.values()) {
      unloadSectorEntry(entry);
    }
    loadedSectors.clear();
    for (const d of debris) {
      root.remove(d.mesh);
      (d.mesh.material as THREE.Material).dispose();
    }
    debris.length = 0;
    for (const m of rogueMoons) {
      root.remove(m.mesh);
      (m.mesh.material as THREE.Material).dispose();
    }
    rogueMoons.length = 0;
    for (const h of microHoles) {
      root.remove(h.group);
      disposeObjectTree(h.group);
    }
    microHoles.length = 0;
    for (const rem of supernovaRemnants) {
      root.remove(rem.group);
      disposeObjectTree(rem.group);
    }
    supernovaRemnants.length = 0;
    consumeWhiteHole();
    for (const g of createdGalaxies) {
      root.remove(g.group);
      disposeObjectTree(g.group);
    }
    createdGalaxies.length = 0;
    buildAllBodies();
    for (const galaxyBody of bodies.filter((b) => b.categoryTag === 'galaxy' && !b.shattered)) {
      populateGalaxyWorlds(galaxyBody);
    }
  };

  // =========================================================================
  // RELATIVISTIC BLACK HOLE 1/r^2 PULL + PLANETARY LANDING DETECTION
  // =========================================================================
  const _surfNorm = new THREE.Vector3(0, 1, 0);
  const sampleGravityAndCollision = (px: number, py: number, pz: number): SpaceGravitySample => {
    let gx = 0;
    let gy = 0;
    let gz = 0;
    let nearestBody: CosmicBody | null = null;
    let bestAlt = Infinity;
    let enteredEarthAtmosphere = false;
    let pulledIntoBlackHole = false;
    let enteredSingularityHorizon = false;
    let nearestBlackHoleName = '';
    let insideSun = false;
    let nearestStarName = '';
    let insideBlackHole = false;
    let landingCandidate: CosmicBody | null = null;

    const G_SCALE = 36;
    for (const b of bodies) {
      if (b.shattered) continue;
      const dx = b.pos.x - px;
      const dy = b.pos.y - py;
      const dz = b.pos.z - pz;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const alt = dist - b.radius;

      if (b.kind === 'blackhole') {
        const accel = computeBlackHoleGravitationalPull(dist, b.mass, b.radius);
        if (accel > 0) {
          gx += (dx / dist) * accel;
          gy += (dy / dist) * accel;
          gz += (dz / dist) * accel;
        }
        if (alt < b.radius * 0.18) {
          pulledIntoBlackHole = true;
          insideBlackHole = true;
          nearestBlackHoleName = b.name;
          if (b.id === 'singularity') {
            enteredSingularityHorizon = true;
          }
        }
      } else {
        if (b.kind === 'star' && dist < b.radius * 1.08) {
          insideSun = true;
          nearestStarName = b.name;
        }
        if (dist < b.radius * 4.5 + 1600) {
          const effDist = Math.max(dist, b.radius * 0.95);
          const accel = Math.min(62, (G_SCALE * b.mass) / (effDist * effDist));
          gx += (dx / dist) * accel;
          gy += (dy / dist) * accel;
          gz += (dz / dist) * accel;
        }
      }

      if (alt < bestAlt) {
        bestAlt = alt;
        nearestBody = b;
        _surfNorm.set(-dx / dist, -dy / dist, -dz / dist);
      }

      // Approach bands are proportional to the interaction radius so they stay
      // correct even if the authored radius scale is changed again later.
      if (b.isEarth && alt < Math.max(18, b.radius * 0.0625)) {
        enteredEarthAtmosphere = true;
      } else if (b.canLand && !b.isEarth && !b.sliced && !b.shattered && alt < Math.max(15, b.radius * 0.052)) {
        landingCandidate = b;
      }
    }

    for (const st of interactiveStars) {
      if (st.spawnedPlanets) continue;
      const dist = Math.hypot(st.pos.x - px, st.pos.y - py, st.pos.z - pz) || 1;
      if (dist < 280) {
        insideSun = true;
        if (!nearestStarName) nearestStarName = st.name;
      }
    }

    for (const mh of microHoles) {
      const dx = mh.pos.x - px;
      const dy = mh.pos.y - py;
      const dz = mh.pos.z - pz;
      const dist = Math.hypot(dx, dy, dz) || 1;
      if (dist < mh.radius * 1.35) {
        insideBlackHole = true;
        if (!nearestBlackHoleName) nearestBlackHoleName = 'MICRO-SINGULARITY';
      }
      if (dist < 420) {
        const effDist = Math.max(dist, 24);
        const accel = Math.min(85, (G_SCALE * mh.mass) / (effDist * effDist));
        gx += (dx / dist) * accel;
        gy += (dy / dist) * accel;
        gz += (dz / dist) * accel;
      }
    }

    return {
      gx,
      gy,
      gz,
      nearestBody,
      surfaceAltitude: bestAlt,
      surfaceNormal: _surfNorm.clone(),
      onSurface:
        nearestBody !== null &&
        !nearestBody.sliced &&
        nearestBody.kind !== 'blackhole' &&
        nearestBody.kind !== 'gas' &&
        bestAlt <= Math.max(2.4, nearestBody.radius * 0.0084),
      enteredEarthAtmosphere,
      pulledIntoBlackHole,
      enteredSingularityHorizon,
      nearestBlackHoleName,
      insideSun,
      nearestStarName,
      insideBlackHole,
      landingCandidate,
    };
  };

  const raycastBodies = (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    radiusScale = 1,
  ): CosmicRaycastHit | null => {
    const unitDir = _csV1.copy(dir).normalize();
    let bestHit: CosmicRaycastHit | null = null;
    for (const b of bodies) {
      if (b.shattered) continue;
      const effR = b.radius * radiusScale;
      const oc = _csV2.copy(origin).sub(b.pos);
      const bCoef = oc.dot(unitDir);
      const cCoef = oc.dot(oc) - effR * effR;
      const disc = bCoef * bCoef - cCoef;
      if (disc < 0) continue;
      const t = -bCoef - Math.sqrt(disc);
      if (t > 1 && t < maxDist && (!bestHit || t < bestHit.distance)) {
        const pt = origin.clone().addScaledVector(unitDir, t);
        const norm = pt.clone().sub(b.pos).normalize();
        bestHit = { body: b, point: pt, distance: t, normal: norm };
      }
    }
    return bestHit;
  };

  const findTargetedWarpTarget = (origin: THREE.Vector3, dir: THREE.Vector3): TargetedStarInfo | null => {
    const u = _csV1.copy(dir).normalize();
    let best: TargetedStarInfo | null = null;
    let bestCos = 0.985;
    for (const b of bodies) {
      if (b.shattered) continue;
      const toBody = _csV2.copy(b.pos).sub(origin);
      const dist = toBody.length();
      if (dist < b.radius + 180 || dist > maxViewDistance * 2.5) continue;
      const cos = toBody.divideScalar(dist).dot(u);
      if (cos > bestCos) {
        bestCos = cos;
        const cat: SpaceWaypoint['category'] =
          b.categoryTag ?? (b.kind === 'blackhole' ? 'blackhole' : b.kind === 'star' ? 'star' : b.kind === 'gas' ? 'gas' : 'planet');
        best = {
          id: b.id,
          name: b.name,
          pos: b.pos.clone(),
          distance: Math.max(0, Math.round(dist - b.radius)),
          category: cat,
        };
      }
    }
    for (const st of interactiveStars) {
      if (st.spawnedPlanets) continue;
      const toStar = _csV2.copy(st.pos).sub(origin);
      const dist = toStar.length();
      if (dist < 450 || dist > maxViewDistance * 2.5) continue;
      const cos = toStar.divideScalar(dist).dot(u);
      if (cos > bestCos) {
        bestCos = cos;
        best = { id: st.id, name: st.name, pos: st.pos.clone(), distance: Math.round(dist), category: 'star' };
      }
    }
    return best;
  };

  const findTargetedStar = (origin: THREE.Vector3, dir: THREE.Vector3): TargetedStarInfo | null =>
    findTargetedWarpTarget(origin, dir);

  const updateStarBloomGlare = (
    playerPos: THREE.Vector3,
    bloomIntensity: number,
  ): { bloomBoost: number; exposureBoost: number } => {
    lastBloomIntensity = Number.isFinite(bloomIntensity) ? Math.max(0, bloomIntensity) : 0;
    let bestGlare = 0;
    let bestBloomBoost = 0;
    let bestExposureBoost = 0;

    if (bloomIntensity > 0.01) {
      for (const b of bodies) {
        if (b.shattered || b.kind !== 'star') continue;
        const distSurf = Math.max(0, b.pos.distanceTo(playerPos) - b.radius);
        const res = computeStarProximityGlare(distSurf, b.radius, bloomIntensity);
        if (res.glareFactor > bestGlare) bestGlare = res.glareFactor;
        if (res.bloomStrengthBoost > bestBloomBoost) bestBloomBoost = res.bloomStrengthBoost;
        if (res.exposureBoost > bestExposureBoost) bestExposureBoost = res.exposureBoost;
      }
      for (const st of interactiveStars) {
        if (st.spawnedPlanets) continue;
        const distSurf = Math.max(0, st.pos.distanceTo(playerPos) - 240);
        const res = computeStarProximityGlare(distSurf, 240, bloomIntensity);
        if (res.glareFactor > bestGlare) bestGlare = res.glareFactor;
        if (res.bloomStrengthBoost > bestBloomBoost) bestBloomBoost = res.bloomStrengthBoost;
        if (res.exposureBoost > bestExposureBoost) bestExposureBoost = res.exposureBoost;
      }
    }

    solarMat.uniforms.uGlareBoost.value = bestGlare;
    blueStarMat.uniforms.uGlareBoost.value = bestGlare;
    goldStarMat.uniforms.uGlareBoost.value = bestGlare;
    for (const entry of loadedSectors.values()) {
      for (const sm of entry.starMats) {
        if (sm.uniforms.uGlareBoost) sm.uniforms.uGlareBoost.value = bestGlare;
      }
    }
        // Detonations push a short HDR bloom / exposure flare through the composer.
    const explosionBloom = explosionHeatImpulse * 0.6;
    return {
      bloomBoost: bestBloomBoost + explosionBloom,
      exposureBoost: bestExposureBoost + explosionHeatImpulse * 0.16,
    };
  };
  const getSpaceOptics = (playerPos: THREE.Vector3, elapsed: number): PlanetaryOpticsSpec | null => {
    let bestPulsarProx = 0;
    let bestStarHeat = 0;
    for (const b of bodies) {
      if (b.shattered) continue;
      if (b.kind !== 'star') continue;
      const dist = b.pos.distanceTo(playerPos) - b.radius;
      const isPulsar = b.name.includes('PULSAR');
      if (isPulsar) {
        const reach = b.radius * 7 + 1800;
        if (dist < reach) {
          bestPulsarProx = Math.max(bestPulsarProx, 1 - Math.max(0, dist) / reach);
        }
      } else {
        const reach = b.radius * 3.4 + 1100;
        if (dist < reach) {
          bestStarHeat = Math.max(bestStarHeat, 1 - Math.max(0, dist) / reach);
        }
      }
    }

    // A celestial detonation injects a decaying heatwave rim (real lens-pass distortion).
    const withExplosionHeat = (base: PlanetaryOpticsSpec | null): PlanetaryOpticsSpec | null => {
      const h = explosionHeatImpulse;
      if (h <= 0.02) return base;
      if (!base) {
        return {
          fisheyeStrength: 0,
          hazeColorHex: '#fb923c',
          hazeDensity: 0.16 * h,
          heatShimmer: 0.78 * h,
          chromaticAberration: 0.14 * h,
          pulsarStrobeHz: 0,
          sunExposureBoost: 0.2 * h,
        };
      }
      base.heatShimmer = Math.min(1, base.heatShimmer + 0.78 * h);
      base.chromaticAberration = Math.min(1, base.chromaticAberration + 0.14 * h);
      base.hazeDensity = Math.min(0.65, base.hazeDensity + 0.16 * h);
      return base;
    };

    if (bestPulsarProx > 0.02) {
      const pulse = Math.pow(Math.max(0, Math.sin(elapsed * 26.0)), 8.0) * bestPulsarProx;
      return withExplosionHeat({
        fisheyeStrength: 0.14 * bestPulsarProx,
        hazeColorHex: '#a855f7',
        hazeDensity: 0.12 * bestPulsarProx,
        heatShimmer: 0.18 * bestPulsarProx,
        chromaticAberration: 0.48 * bestPulsarProx,
        pulsarStrobeHz: pulse * 0.72,
        sunExposureBoost: 0,
      });
    }
    if (bestStarHeat > 0.04) {
      return withExplosionHeat({
        fisheyeStrength: 0,
        hazeColorHex: '#fb923c',
        hazeDensity: 0.22 * bestStarHeat,
        heatShimmer: 0.56 * bestStarHeat,
        chromaticAberration: 0.16 * bestStarHeat,
        pulsarStrobeHz: 0,
        sunExposureBoost: 0.36 * bestStarHeat,
      });
    }
    return withExplosionHeat(null);
  };

  const getBlackHoleScreenLensing = (camera: THREE.PerspectiveCamera): BlackHoleLensScreenHole[] => {
    if (!root.visible) return [];
    const results: BlackHoleLensScreenHole[] = [];
    const tmp = _csV1;
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const tanHalf = Math.max(0.1, Math.tan(fovRad * 0.5));

    for (const b of bodies) {
      if (b.kind !== 'blackhole' || b.shattered) continue;
      const dist = b.pos.distanceTo(camera.position);
      if (dist > maxViewDistance) continue;
      tmp.copy(b.pos).project(camera);
      if (tmp.z >= 1 || tmp.z < -1) continue;
      const u = tmp.x * 0.5 + 0.5;
      // WebGL ShaderPass vUv has 0 at bottom and 1 at top (matching NDC +1 top / -1 bottom without inversion)
      const v = tmp.y * 0.5 + 0.5;
      if (u < -0.25 || u > 1.25 || v < -0.25 || v > 1.25) continue;
      const lensRadius = b.visualRadius > 0 ? b.visualRadius : b.radius;
      const angR = (lensRadius * 1.45) / (Math.max(10, dist) * tanHalf * 2.0);
      const radiusUv = THREE.MathUtils.clamp(angR, 0.014, 0.26);
      const strength = THREE.MathUtils.clamp(0.42 + radiusUv * 3.8, 0.25, 1.85);
      results.push({ u, v, radiusUv, strength });
    }

    // Micro-singularities forged by Total Creation also warp the frame.
    for (const mh of microHoles) {
      const dist = mh.pos.distanceTo(camera.position);
      if (dist > maxViewDistance) continue;
      tmp.copy(mh.pos).project(camera);
      if (tmp.z >= 1 || tmp.z < -1) continue;
      const u = tmp.x * 0.5 + 0.5;
      const v = tmp.y * 0.5 + 0.5;
      if (u < -0.25 || u > 1.25 || v < -0.25 || v > 1.25) continue;
      const angR = (mh.radius * 4.6) / (Math.max(10, dist) * tanHalf * 2.0);
      const radiusUv = THREE.MathUtils.clamp(angR, 0.014, 0.2);
      const strength = THREE.MathUtils.clamp(0.46 + radiusUv * 3.4, 0.28, 1.6);
      results.push({ u, v, radiusUv, strength });
    }
    results.sort((a, b) => b.radiusUv - a.radiusUv);
    return results.slice(0, 4);
  };

  const getEarthSpawnPoint = (): THREE.Vector3 => {
    const earth = getBodyById('earth');
    if (!earth) return new THREE.Vector3(3650, 320, 120);
    return new THREE.Vector3(earth.pos.x, earth.pos.y + earth.radius + 95, earth.pos.z + 115);
  };

  const getWaypoints = (playerPos: THREE.Vector3): SpaceWaypoint[] => {
    const list: SpaceWaypoint[] = [];
    for (const b of bodies) {
      if (b.shattered) continue;
      const category: SpaceWaypoint['category'] =
        b.categoryTag ?? (b.kind === 'blackhole' ? 'blackhole' : b.kind === 'star' ? 'star' : b.kind === 'gas' ? 'gas' : 'planet');
      list.push({
        id: b.id,
        name: b.name,
        category,
        distance: Math.max(0, Math.round(b.pos.distanceTo(playerPos) - b.radius)),
        x: b.pos.x,
        y: b.pos.y,
        z: b.pos.z,
      });
    }
    list.push({
      id: 'asteroid_belt',
      name: 'MAIN ASTEROID BELT',
      category: 'belt',
      distance: Math.max(
        0,
        Math.round(
          Math.abs(
            Math.hypot(playerPos.x, playerPos.z) - 7100 * NASA_VISUAL_ORBIT_SCALE,
          ),
        ),
      ),
      x: 7100 * NASA_VISUAL_ORBIT_SCALE,
      y: 260 * NASA_VISUAL_ORBIT_SCALE,
      z: 0,
    });
    const nearestStars = interactiveStars
      .filter((s) => !s.spawnedPlanets)
      .slice(0, 4);
    for (const st of nearestStars) {
      list.push({
        id: st.id,
        name: st.name,
        category: 'star',
        distance: Math.max(0, Math.round(st.pos.distanceTo(playerPos) - 240)),
        x: st.pos.x,
        y: st.pos.y,
        z: st.pos.z,
      });
    }
    return list;
  };

  const getWaypointPosition = (id: string): THREE.Vector3 | null => {
    if (id === 'asteroid_belt') {
      return new THREE.Vector3(
        7100 * NASA_VISUAL_ORBIT_SCALE,
        180 * NASA_VISUAL_ORBIT_SCALE,
        0,
      );
    }
    const b = getBodyById(id);
    if (b) {
      const offset = b.radius + Math.max(85, b.radius * 0.42);
      if (b.canLand) {
        const starDir = getHostStarDirection(b);
        const tangent = new THREE.Vector3(-starDir.z, 0.22, starDir.x);
        if (tangent.lengthSq() < 0.01) tangent.set(1, 0.22, 0);
        tangent.normalize();
        const viewAngle = 0.95; // ~55 deg off host star so warp always frames lit crescent + dark terminator
        const approachDir = starDir
          .clone()
          .multiplyScalar(Math.cos(viewAngle))
          .addScaledVector(tangent, Math.sin(viewAngle))
          .normalize();
        return new THREE.Vector3(
          b.pos.x + approachDir.x * offset,
          b.pos.y + b.radius * 0.24 + approachDir.y * offset,
          b.pos.z + approachDir.z * offset,
        );
      }
      return new THREE.Vector3(b.pos.x, b.pos.y + b.radius * 0.28, b.pos.z + offset);
    }
    const st = interactiveStars.find((s) => s.id === id);
    if (st) {
      activateStarSystem(st.id);
      return new THREE.Vector3(st.pos.x, st.pos.y + 180, st.pos.z + 920);
    }
    return null;
  };

  const _projVec = new THREE.Vector3();
  const getProjectedLabels = (
    camera: THREE.Camera,
    width: number,
    height: number,
    playerPos: THREE.Vector3,
  ): SpacePlanetLabel[] => {
    if (!root.visible) return [];
    const labels: SpacePlanetLabel[] = [];
    for (const b of bodies) {
      if (b.shattered) continue;
      const distCenter = b.pos.distanceTo(playerPos);
      if (distCenter > maxViewDistance + b.visualRadius) continue;
      _projVec.copy(b.pos);
      _projVec.y += b.radius * 0.72;
      _projVec.project(camera);
      if (_projVec.z >= 1 || _projVec.z < -1) continue;
      const sx = (_projVec.x * 0.5 + 0.5) * width;
      const sy = (-_projVec.y * 0.5 + 0.5) * height;
      if (sx < 40 || sx > width - 40 || sy < 50 || sy > height - 80) continue;
      const dist = Math.max(0, Math.round(distCenter - b.radius));
      const category: SpacePlanetLabel['category'] =
        b.categoryTag === 'galaxy'
          ? 'galaxy'
          : b.kind === 'star'
            ? 'star'
            : b.kind === 'blackhole'
              ? 'blackhole'
              : b.kind === 'gas'
                ? 'gas'
                : b.categoryTag === 'moon'
                  ? 'moon'
                  : 'planet';
      labels.push({
        id: b.id,
        name: b.name,
        x: Math.max(0, Math.min(1, sx / Math.max(1, width))),
        y: Math.max(0, Math.min(1, sy / Math.max(1, height))),
        distance: dist,
        integrity: Math.round(b.integrity),
        sliced: b.sliced,
        category,
        isLandable: b.canLand,
      });
    }
    return labels;
  };

  const telekinesisHoldBody = (body: CosmicBody, targetWorld: THREE.Vector3, dt: number) => {
    if (body.shattered) return;
    if (body.kind === 'star' && !body.tkDetached) {
      releaseOrbitingChildren(body);
    }
    body.tkDetached = true;
    if (body.orbitLine) body.orbitLine.visible = false;
    const pullRate = 1 - Math.exp(-5.5 * Math.max(0.001, dt));
    body.pos.lerp(targetWorld, pullRate);
    body.vel.multiplyScalar(Math.exp(-6.0 * dt));
    body.group.position.copy(body.pos);
  };

  const telekinesisThrowBody = (body: CosmicBody, throwVel: THREE.Vector3) => {
    if (body.shattered) return;
    body.tkDetached = true;
    body.vel.copy(throwVel);
    spawnShockRing(body.pos.clone(), Math.max(38, body.radius * 1.4), 0xc084fc, 1.0);
  };

  const _beltDum = new THREE.Object3D();
  const _csCullSphere = new THREE.Sphere();
  const _csCullCenter = new THREE.Vector3();
  let _cosmicFrameTick = 0;

  const update = (dt: number, elapsed: number, playerPos?: THREE.Vector3, frustum?: THREE.Frustum | null) => {
    if (!root.visible) return;
    _cosmicFrameTick = (_cosmicFrameTick + 1) & 1023;
    if (explosionHeatImpulse > 0) {
      explosionHeatImpulse = Math.max(0, explosionHeatImpulse - dt * (0.85 + explosionHeatImpulse * 1.3));
    }
    solarMat.uniforms.uTime.value = elapsed;
    blueStarMat.uniforms.uTime.value = elapsed;
    goldStarMat.uniforms.uTime.value = elapsed;
    accretionMat.uniforms.uTime.value = elapsed;
    ultraAccretionMat.uniforms.uTime.value = elapsed;

    // 1. Advance Keplerian orbits + Sodium frustum/distance visibility + spin + terminator direction
    for (const b of bodies) {
      // Ghostly dissolution: destroyed bodies fade out over 0.75s instead of
      // blinking away under the explosion.
      if (b.dissolve >= 0) {
        b.dissolve += dt;
        const fadeK = Math.max(0, 1 - b.dissolve / 0.75);
        if (b.baseOpacities) {
          for (const [mat, base] of b.baseOpacities) {
            const fadeMat = mat as THREE.MeshBasicMaterial;
            fadeMat.transparent = true;
            fadeMat.opacity = base * fadeK;
          }
        }
        if (b.mesh && b.mesh.material instanceof THREE.ShaderMaterial) {
          const uo = b.mesh.material.uniforms.uOpacity;
          if (uo) uo.value = fadeK;
        }
        if (fadeK <= 0) {
          b.group.visible = false;
          b.dissolve = -1;
        }
        continue;
      }
      if (b.shattered) continue;

      // Ghostly materialization: every body fades in instead of popping into
      // existence when a sector, exoplanet or Total Creation world is spawned.
      b.reveal = Math.min(1, b.reveal + dt * 1.55);
      if (b.reveal < 1 && b.baseOpacities) {
        for (const [mat, base] of b.baseOpacities) {
          const fadeMat = mat as THREE.MeshBasicMaterial;
          fadeMat.transparent = true;
          fadeMat.opacity = base * b.reveal;
        }
      }
      if (b.mesh && b.mesh.material instanceof THREE.ShaderMaterial) {
        const uo = b.mesh.material.uniforms.uOpacity;
        if (uo) uo.value = b.reveal;
      }

      if (b.orbitA > 0 && !b.tkDetached) {
        b.orbitAngle += b.orbitSpeed * dt;
        const parent = b.parentId ? getBodyById(b.parentId) : null;
        const center = parent ? parent.pos : _csZero;
        if (b.orbitLine && parent) {
          b.orbitLine.position.copy(parent.pos);
        }
        computeOrbitPos(center, b.orbitA, b.orbitEcc, b.orbitInclination, b.orbitAngle, b.pos);
        b.group.position.copy(b.pos);
      }

      // CELESTIAL PRESENTATION: grow the rendered globe up to 100x while it is
      // far away, shrinking smoothly to true physical scale as it is approached.
      // The safe fraction guarantees the visible surface is always ~28% of the
      // camera distance away, so the player can never be swallowed by a mesh
      // that physics does not know about. Landing/gravity keep using b.radius.
      const distToPlayer = playerPos ? b.pos.distanceTo(playerPos) : b.radius * CELESTIAL_SIZE_MULTIPLIER;
      // Stars get a wider safe fraction (0.975) than planets/gas giants (0.72)
      // so a capped star still out-scales a gas giant at the same distance.
      const safeFraction =
        b.kind === 'star' ? STAR_PRESENTATION_SAFE_FRACTION : CELESTIAL_VISUAL_SAFE_FRACTION;
      const safeScale = (distToPlayer * safeFraction) / Math.max(1, b.radius);
      // Nearest-neighbour gap: only bodies of comparable mass count, so tiny
      // satellites and debris never artificially shrink a planet.
      let nearestGap = Infinity;
      for (let oi = 0; oi < bodies.length; oi++) {
        const other = bodies[oi];
        if (other === b || other.shattered) continue;
        if (other.radius < b.radius * 0.15) continue;
        const dx = other.pos.x - b.pos.x;
        const dy = other.pos.y - b.pos.y;
        const dz = other.pos.z - b.pos.z;
        const gap = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (gap < nearestGap) nearestGap = gap;
      }
      const neighborCapScale = Number.isFinite(nearestGap)
        ? (nearestGap * NEIGHBOR_VISUAL_SAFE_FRACTION) / Math.max(1, b.radius)
        : Infinity;
      const scaleCeiling = Math.min(
        CELESTIAL_SIZE_MULTIPLIER,
        safeScale,
        neighborCapScale,
      );
      const wantedScale = THREE.MathUtils.clamp(scaleCeiling, 1, CELESTIAL_SIZE_MULTIPLIER);
      b.visualScale += (wantedScale - b.visualScale) * Math.min(1, dt * 3.2);
      // Hard-clamp to the current safe ceiling so a warp or a fast approach can
      // never leave the camera temporarily inside an oversized visual globe.
      b.visualScale = THREE.MathUtils.clamp(
        Math.min(b.visualScale, Math.max(1, scaleCeiling)),
        1,
        CELESTIAL_SIZE_MULTIPLIER,
      );
      b.visualRadius = b.radius * b.visualScale;
      b.group.scale.setScalar(b.visualScale);

      const distSq = playerPos ? b.pos.distanceToSquared(playerPos) : 0;
      const visualReach = maxViewDistance + b.visualRadius;
      const inFrustum =
        !frustum ||
        b.kind === 'star' ||
        b.id === 'earth' ||
        b.kind === 'blackhole' ||
        frustum.intersectsSphere(
          _csCullSphere.set(_csCullCenter.set(b.pos.x, b.pos.y, b.pos.z), b.visualRadius * 1.2 + 140),
        );
      const isVisible =
        b.kind === 'star' ||
        b.id === 'earth' ||
        b.kind === 'blackhole' ||
        (inFrustum && distSq <= visualReach * visualReach);
      b.group.visible = isVisible;

      if (!b.sliced && b.mesh && (isVisible || distSq < 6000 * 6000)) {
        b.mesh.rotation.y += b.spinRate * dt;
      }

      if (b.kind === 'star' && b.flareSprite) {
        const starDist = playerPos ? Math.sqrt(distSq) : Math.max(b.radius * 4, 24000);
        const flare = computeDistantStarBillboardScale(
          starDist,
          b.radius,
          b.id === 'sun',
          lastBloomIntensity,
        );
        const pulse = 1 + Math.sin(elapsed * 2.1 + b.pos.x * 0.001) * 0.035;
        // Sprite scales are authored in local (pre-visual-scale) units. Glare is
        // also damped as the star grows so a 100x photosphere cannot white out
        // the whole frame through its additive flare sprites.
        const glareDamp = THREE.MathUtils.lerp(
          1,
          0.4,
          THREE.MathUtils.clamp((b.visualScale - 1) / 40, 0, 1),
        );
        const flareLocal = Math.max(flare.spriteScale / b.visualScale, b.radius * 1.08);
        b.flareSprite.scale.setScalar(flareLocal * pulse);
        (b.flareSprite.material as THREE.SpriteMaterial).opacity =
          flare.opacity * b.reveal * glareDamp;
        if (b.farGlowSprite) {
          const farRatio = Math.min(1, starDist / Math.max(1, b.radius * 9));
          const farLocal = Math.max(
            (flare.spriteScale * (1.15 + farRatio * 0.85)) / b.visualScale,
            b.radius * 1.22,
          );
          b.farGlowSprite.scale.setScalar(farLocal * pulse);
          (b.farGlowSprite.material as THREE.SpriteMaterial).opacity =
            Math.min(0.96, 0.24 + farRatio * 0.68) * b.reveal * glareDamp;
          if (playerPos) {
            b.farGlowSprite.position
              .copy(playerPos)
              .sub(b.pos)
              .normalize()
              .multiplyScalar(b.radius * 1.06);
          }
        }
      }

      if (isVisible || distSq < 8000 * 8000) {
        if (b.gasTimeUniform) {
          b.gasTimeUniform.value = elapsed;
        }
        if (b.atmoTimeUniform) {
          b.atmoTimeUniform.value = elapsed;
        }
        if (b.kind === 'blackhole' && b.blackHoleHalo) {
          const haloMat = b.blackHoleHalo.material as THREE.SpriteMaterial;
          haloMat.rotation = elapsed * 0.08;
          haloMat.opacity = (0.54 + Math.sin(elapsed * 1.6 + b.pos.x * 0.001) * 0.06) * b.reveal;
          const pulse = 1 + Math.sin(elapsed * 0.75 + b.pos.z * 0.001) * 0.025;
          b.blackHoleHalo.scale.setScalar(b.radius * 3.4 * pulse);
        }
        if (b.kind === 'gas' && b.gasShellMaterial) {
          const playerDist = playerPos ? playerPos.distanceTo(b.pos) : b.radius * 4;
          const insideShell = playerDist < b.radius * 1.04;
          const targetOpacity = (insideShell ? 0.12 : 1.0) * b.reveal;
          const shell = b.gasShellMaterial.uniforms.uShellOpacity;
          shell.value += (targetOpacity - shell.value) * Math.min(1, dt * 2.8);
          if (b.cloudShell) {
            const inCloudDeck = playerDist < b.radius * 1.34;
            b.cloudShell.visible = inCloudDeck;
            if (inCloudDeck) {
              b.cloudShell.rotation.y += dt * 0.055;
              b.cloudShell.rotation.z = Math.sin(elapsed * 0.13) * 0.035;
              const cloudDepth = THREE.MathUtils.clamp(
                (b.radius * 1.34 - playerDist) / Math.max(1, b.radius * 0.48),
                0,
                1,
              );
              (b.cloudShell.material as THREE.MeshBasicMaterial).opacity =
                0.26 + cloudDepth * 0.46;
            }
          }
          if (b.coreMesh) {
            b.coreMesh.rotation.y += dt * 0.18;
            const pulse = 1 + Math.sin(elapsed * 3.4 + b.pos.x * 0.001) * 0.045;
            b.coreMesh.scale.setScalar(pulse);
            (b.coreMesh.material as THREE.MeshBasicMaterial).opacity =
              (insideShell ? 0.52 : 0.16) * b.reveal;
          }
        }
        if (b.starDirUniform) {
          getHostStarPos(b, _hostStarTmp);
          b.starDirUniform.value.copy(_hostStarTmp).sub(b.pos);
          if (b.starDirUniform.value.lengthSq() < 1e-6) {
            b.starDirUniform.value.set(-1, 0, 0);
          } else {
            b.starDirUniform.value.normalize();
          }
        }
      }

      // Free telekinesis velocity + planet collision check
      const speedSq = b.vel.lengthSq();
      if (speedSq > 0.25) {
        b.pos.addScaledVector(b.vel, dt);
        b.vel.multiplyScalar(Math.exp(-0.18 * dt));
        b.group.position.copy(b.pos);

        for (const other of bodies) {
          if (other === b || other.shattered) continue;
          const dist = b.pos.distanceTo(other.pos);
          if (dist < b.radius + other.radius * 0.92) {
            const mid = _csV1.copy(b.pos).lerp(other.pos, 0.5);
            spawnShockRing(mid, (b.radius + other.radius) * 1.35, 0xff4d6d, 1.4);
            if (other.canDestroy) {
              if (!other.sliced) {
                const cutNorm = _csV2.copy(b.vel).cross(_csUp).normalize();
                if (cutNorm.lengthSq() < 0.01) cutNorm.set(0, 1, 0);
                slicePlanetInHalf(other, cutNorm, true);
              } else {
                shatterPlanet(other);
              }
            }
            if (b.canDestroy && speedSq > 1600) {
              shatterPlanet(b);
            } else {
              b.vel.multiplyScalar(-0.35);
            }
            break;
          }
        }
      }

      if (b.sliced && b.halfA && b.halfB && b.halfVelA && b.halfVelB) {
        b.sliceProgress = Math.min(1, b.sliceProgress + dt * 0.24);
        if (optimizedDestruction) {
          if (b.sliceProgress < 0.42) {
            const drag = Math.exp(-0.22 * dt);
            b.halfVelA.multiplyScalar(drag);
            b.halfVelB.multiplyScalar(drag);
          } else {
            if (b.implodeTimer < 0) {
              b.implodeTimer = 2.4;
              spawnShockRing(b.pos, b.radius * 2.8, 0xfef08a, 1.1);
            }
            b.implodeTimer -= dt;
            const pullStr = (b.radius * 0.65 + 48) * dt;
            const toCenterA = _csV1.copy(b.halfA.position).negate();
            const toCenterB = _csV2.copy(b.halfB.position).negate();
            if (toCenterA.lengthSq() > 0.01) b.halfVelA.addScaledVector(toCenterA.normalize(), pullStr);
            if (toCenterB.lengthSq() > 0.01) b.halfVelB.addScaledVector(toCenterB.normalize(), pullStr);

            if (!b.imploded && (b.implodeTimer <= 0 || b.halfA.position.distanceToSquared(b.halfB.position) < Math.pow(b.radius * 0.35, 2))) {
              b.imploded = true;
              shatterPlanet(b);
            }
          }
          b.halfA.position.addScaledVector(b.halfVelA, dt);
          b.halfB.position.addScaledVector(b.halfVelB, dt);
        } else {
          // Persistent split mode: cleaved halves drift cleanly apart and stay suspended permanently!
          const maxOffset = b.radius * 1.45;
          const drag = Math.exp(-0.65 * dt);
          b.halfVelA.multiplyScalar(drag);
          b.halfVelB.multiplyScalar(drag);
          if (b.halfA.position.length() < maxOffset) {
            b.halfA.position.addScaledVector(b.halfVelA, dt);
            b.halfB.position.addScaledVector(b.halfVelB, dt);
          }
        }
        b.halfA.rotation.x += 0.045 * dt;
        b.halfA.rotation.y += 0.075 * dt;
        b.halfB.rotation.x -= 0.05 * dt;
        b.halfB.rotation.z += 0.065 * dt;
      }
    }

    if (playerPos) {
      updateInfiniteSectors(playerPos);
    }
    for (const entry of loadedSectors.values()) {
      for (const sm of entry.starMats) {
        if (sm.uniforms.uTime) sm.uniforms.uTime.value = elapsed;
      }
    }
    for (const st of interactiveStars) {
      if (st.spawnedPlanets || !st.flareSprite) continue;
      const dist = playerPos ? st.pos.distanceTo(playerPos) : 120000;
      const flare = computeDistantStarBillboardScale(dist, 240, false, lastBloomIntensity);
      st.flareSprite.scale.setScalar(flare.spriteScale);
      (st.flareSprite.material as THREE.SpriteMaterial).opacity = flare.opacity;
    }

    // 2. Orbit Earth Satellites / ISS cleanly around Earth's live position
    const earth = getBodyById('earth');
    if (earth && !earth.shattered) {
      for (const sat of satellites) {
        sat.orbitAngle += sat.orbitSpeed * dt;
        sat.group.position.set(
          earth.pos.x + Math.cos(sat.orbitAngle) * sat.orbitR,
          earth.pos.y + Math.sin(sat.orbitAngle) * sat.orbitR * Math.sin(sat.inclination),
          earth.pos.z + Math.sin(sat.orbitAngle) * sat.orbitR,
        );
        sat.group.rotation.y = -sat.orbitAngle;
      }
    }

    // 3. Orbit Main Asteroid Belt & Kuiper Belt
    if (asteroidBeltMesh && asteroidOrbitData) {
      const cnt = asteroidBeltMesh.count;
      for (let i = 0; i < cnt; i++) {
        const a = asteroidOrbitData[i * 5];
        let ang = asteroidOrbitData[i * 5 + 1] + asteroidOrbitData[i * 5 + 2] * dt;
        if (ang > Math.PI * 2) ang -= Math.PI * 2;
        asteroidOrbitData[i * 5 + 1] = ang;
        const yOff = asteroidOrbitData[i * 5 + 3];
        const sc = asteroidOrbitData[i * 5 + 4];
        _beltDum.position.set(Math.cos(ang) * a, yOff, Math.sin(ang) * a);
        _beltDum.rotation.set(i * 0.4 + elapsed * 0.3, i * 0.7 + elapsed * 0.2, 0);
        _beltDum.scale.set(sc * 1.15, sc * 0.75, sc);
        _beltDum.updateMatrix();
        asteroidBeltMesh.setMatrixAt(i, _beltDum.matrix);
      }
      asteroidBeltMesh.instanceMatrix.needsUpdate = true;
    }
    if (kuiperBeltMesh && kuiperOrbitData && (_cosmicFrameTick & 1) === 0) {
      const effBeltDt = dt * 2;
      const cnt = kuiperBeltMesh.count;
      for (let i = 0; i < cnt; i++) {
        const a = kuiperOrbitData[i * 5];
        let ang = kuiperOrbitData[i * 5 + 1] + kuiperOrbitData[i * 5 + 2] * effBeltDt;
        if (ang > Math.PI * 2) ang -= Math.PI * 2;
        kuiperOrbitData[i * 5 + 1] = ang;
        const yOff = kuiperOrbitData[i * 5 + 3];
        const sc = kuiperOrbitData[i * 5 + 4];
        _beltDum.position.set(Math.cos(ang) * a, yOff, Math.sin(ang) * a);
        _beltDum.rotation.set(i * 0.3 + elapsed * 0.2, i * 0.8, 0);
        _beltDum.scale.setScalar(sc);
        _beltDum.updateMatrix();
        kuiperBeltMesh.setMatrixAt(i, _beltDum.matrix);
      }
      kuiperBeltMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Reveal exoplanets automatically if Cel flies close to any bright distant star
    if (playerPos) {
      for (const st of interactiveStars) {
        if (!st.spawnedPlanets && st.pos.distanceToSquared(playerPos) < 6200 * 6200) {
          activateStarSystem(st.id);
        }
      }
    }

    // 4.5 Total Creation galaxies and the violent white hole forged by
    // colliding a hypermassive black hole with another singularity.
    if (whiteHole) {
      whiteHole.spin += dt;
      const pulse = 1 + Math.sin(elapsed * 3.4) * 0.06 + Math.sin(elapsed * 9.1) * 0.025;
      whiteHole.core.scale.setScalar(pulse);
      whiteHole.core.rotation.y += dt * 0.55;
      whiteHole.core.rotation.x = Math.sin(elapsed * 0.7) * 0.12;
      if (whiteHole.mats) {
        for (const m of whiteHole.mats) {
          const ut = m.uniforms.uTime;
          if (ut) ut.value = elapsed;
          const up = m.uniforms.uPulse;
          if (up) up.value = 0.8 + Math.sin(elapsed * 5.1) * 0.2;
        }
      }
      if (whiteHole.lens) {
        whiteHole.lens.rotation.y += dt * 0.12;
        whiteHole.lens.rotation.z += dt * 0.05;
      }
      whiteHole.halo.scale.setScalar(3000 + Math.sin(elapsed * 2.1) * 260);
      (whiteHole.halo.material as THREE.SpriteMaterial).opacity =
        0.82 + Math.sin(elapsed * 4.4) * 0.12;
      if (whiteHole.rays) {
        const rayMat = whiteHole.rays.material as THREE.SpriteMaterial;
        rayMat.rotation = elapsed * 0.24;
        rayMat.opacity = 0.72 + Math.sin(elapsed * 3.7) * 0.18;
        whiteHole.rays.scale.setScalar(5200 + Math.sin(elapsed * 1.7) * 420);
      }
      for (let i = 0; i < whiteHole.rings.length; i++) {
        const ring = whiteHole.rings[i];
        ring.rotation.x += dt * (0.62 + i * 0.21);
        ring.rotation.y += dt * (0.38 + i * 0.16);
        ring.rotation.z += dt * (0.24 + i * 0.1);
        ring.scale.setScalar(1 + Math.sin(elapsed * 1.8 + i * 0.9) * 0.075);
        (ring.material as THREE.MeshBasicMaterial).opacity =
          (0.86 - i * 0.1) * (0.72 + Math.sin(elapsed * 2.3 + i) * 0.24);
      }
      if (whiteHole.jetPoints && whiteHole.jetVel) {
        const jetAttr = whiteHole.jetPoints.geometry.attributes.position as THREE.BufferAttribute;
        const jetArr = jetAttr.array as Float32Array;
        const jetVel = whiteHole.jetVel;
        for (let p = 0; p < jetArr.length; p += 3) {
          jetArr[p] += jetVel[p] * dt;
          jetArr[p + 1] += jetVel[p + 1] * dt;
          jetArr[p + 2] += jetVel[p + 2] * dt;
          if (Math.abs(jetArr[p + 1]) > 1650) {
            jetArr[p + 1] = jetArr[p + 1] > 0 ? 150 : -150;
          }
        }
        jetAttr.needsUpdate = true;
        (whiteHole.jetPoints.material as THREE.PointsMaterial).opacity =
          0.74 + Math.sin(elapsed * 6.2) * 0.2;
      }
    }
    for (const g of createdGalaxies) {
      g.group.rotation.z += g.spin * dt;
      g.dust.rotation.y += dt * 0.09;
      g.dust.rotation.x += dt * 0.03;
    }

    // 4.6 Persistent supernova remnants: expanding glowing ejecta + dense core,
    // so a destroyed star leaves matter behind instead of blinking out of reality.
    for (let i = supernovaRemnants.length - 1; i >= 0; i--) {
      const rem = supernovaRemnants[i];
      rem.life -= dt;
      const age = 1 - Math.max(0, rem.life) / Math.max(1, rem.maxLife);
      const posAttr = rem.dust.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let p = 0; p < arr.length; p += 3) {
        arr[p] += rem.velocities[p] * dt;
        arr[p + 1] += rem.velocities[p + 1] * dt;
        arr[p + 2] += rem.velocities[p + 2] * dt;
      }
      posAttr.needsUpdate = true;
      rem.shellLife -= dt;
      const shellAge = THREE.MathUtils.clamp(1 - rem.shellLife / rem.shellMaxLife, 0, 1);
      if (rem.shellAlive) {
        const shellMat = rem.shell.material as THREE.ShaderMaterial;
        shellMat.uniforms.uTime.value += dt;
        shellMat.uniforms.uProgress.value = shellAge;
        shellMat.uniforms.uOpacity.value = Math.max(0, 1 - shellAge * shellAge);
        rem.shell.scale.setScalar(1 + shellAge * 5.4);
        if (rem.shellLife <= 0) {
          rem.shellAlive = false;
          rem.group.remove(rem.shell);
          rem.shell.geometry.dispose();
          (rem.shell.material as THREE.Material).dispose();
        }
      }
      (rem.dust.material as THREE.PointsMaterial).opacity = Math.max(0, 0.82 * (1 - age * 0.72));
      rem.core.rotation.y += dt * 1.5;
      const pulse = 1 + Math.sin(elapsed * 4.1) * 0.08;
      rem.core.scale.setScalar(pulse);
      rem.coreGlow.scale.setScalar(rem.coreGeomRadius * 46 * pulse);
      (rem.coreGlow.material as THREE.SpriteMaterial).opacity = Math.max(0.2, 0.9 - age * 0.5);
      if (rem.life <= 0) {
        root.remove(rem.group);
        disposeObjectTree(rem.group);
        supernovaRemnants.splice(i, 1);
      }
    }

    // 5. Micro-Singularities, Rogue Planetoids, Debris & Shockwaves
    // Two created black holes that slam together forge a violent white hole.
    // This is the "merge black holes" rule for Total-Creation singularities,
    // independent of the telekinesis forge path for named cosmic bodies.
    for (let i = 0; i < microHoles.length; i++) {
      for (let j = i + 1; j < microHoles.length; j++) {
        const a = microHoles[i];
        const b = microHoles[j];
        if (!a || !b) continue;
        const mergeDist = (a.radius + b.radius) * 3.4 + 46;
        if (a.pos.distanceTo(b.pos) > mergeDist) continue;
        const midpoint = a.pos.clone().add(b.pos).multiplyScalar(0.5);
        root.remove(a.group);
        disposeObjectTree(a.group);
        root.remove(b.group);
        disposeObjectTree(b.group);
        microHoles.splice(j, 1);
        microHoles.splice(i, 1);
        spawnWhiteHole(midpoint);
        spawnShockRing(midpoint, 2400, 0xffffff, 3.0);
        spawnShockRing(midpoint, 1400, 0x7dd3fc, 2.2);
        i = -1;
        break;
      }
    }

    for (let i = microHoles.length - 1; i >= 0; i--) {
      const mh = microHoles[i];
      mh.life -= dt;
      mh.spin = (mh.spin ?? 0) + dt;
      const fade = THREE.MathUtils.clamp(mh.life / 3, 0, 1);
      const pulse = 0.85 + Math.sin(elapsed * 3.1 + mh.radius) * 0.15 + Math.sin(elapsed * 7.7) * 0.08;
      if (mh.mats) {
        for (const m of mh.mats) {
          const ut = m.uniforms.uTime;
          if (ut) ut.value = elapsed;
          const uo = m.uniforms.uOpacity;
          if (uo) uo.value = fade;
          const up = m.uniforms.uPulse;
          if (up) up.value = pulse;
        }
      }
      mh.disk.rotation.z += dt * 1.85;
      if (mh.disk2) mh.disk2.rotation.z -= dt * 1.12;
      if (mh.photon) {
        const ringPulse = 1 + Math.sin(elapsed * 4.4 + mh.pos.x * 0.01) * 0.045;
        mh.photon.scale.setScalar(ringPulse);
        (mh.photon.material as THREE.MeshBasicMaterial).opacity =
          (0.72 + Math.sin(elapsed * 5.3) * 0.2) * fade;
      }
      if (mh.aura) {
        mh.aura.scale.setScalar(1 + Math.sin(elapsed * 2.6 + mh.pos.y * 0.01) * 0.06);
      }
      if (mh.glow) {
        const glowMat = mh.glow.material as THREE.SpriteMaterial;
        mh.glow.scale.setScalar(mh.radius * 9.5 * (1 + Math.sin(elapsed * 1.9) * 0.05));
        glowMat.opacity = (0.6 + Math.sin(elapsed * 2.7) * 0.12) * fade;
        glowMat.rotation = elapsed * 0.05;
      }
      if (mh.jetTop && mh.jetBot) {
        const js = 1 + Math.sin(elapsed * 2.2) * 0.06;
        mh.jetTop.scale.set(js, 1, js);
        mh.jetBot.scale.set(js, 1, js);
      }
      if (mh.lens) {
        mh.lens.rotation.y = mh.spin * 0.08;
      }
      for (const b of bodies) {
        if (b.shattered || !b.canDestroy) continue;
        const dist = b.pos.distanceTo(mh.pos);
        if (dist < b.radius + 95) {
          if (!b.sliced) {
            const cutNorm = _csV1.copy(mh.pos).sub(b.pos).cross(_csUp).normalize();
            slicePlanetInHalf(b, cutNorm, true);
          } else if (dist < b.radius + 50) {
            shatterPlanet(b);
          }
        }
      }
      if (mh.life <= 0) {
        root.remove(mh.group);
        disposeObjectTree(mh.group);
        microHoles.splice(i, 1);
      }
    }

    for (let i = rogueMoons.length - 1; i >= 0; i--) {
      const rm = rogueMoons[i];
      rm.life -= dt;
      for (const b of bodies) {
        if (b.shattered) continue;
        const dx = b.pos.x - rm.pos.x;
        const dy = b.pos.y - rm.pos.y;
        const dz = b.pos.z - rm.pos.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        if (dist < b.radius + rm.radius) {
          const hitPt = _csV1.copy(rm.pos);
          if (b.canDestroy) {
            if (!b.sliced && rm.radius >= 12) {
              const cutNorm = _csV2.copy(rm.vel).cross(_csUp).normalize();
              slicePlanetInHalf(b, cutNorm, true);
            } else {
              carvePlanetPolygon(b, hitPt, 42, true);
            }
          } else {
            spawnShockRing(hitPt, 55, 0x38bdf8, 1.1);
          }
          rm.life = 0;
          break;
        }
        const effD = Math.max(dist, b.radius);
        const accel = (32 * b.mass) / (effD * effD);
        rm.vel.x += (dx / dist) * accel * dt;
        rm.vel.y += (dy / dist) * accel * dt;
        rm.vel.z += (dz / dist) * accel * dt;
      }
      rm.pos.addScaledVector(rm.vel, dt);
      rm.mesh.position.copy(rm.pos);
      rm.mesh.rotation.x += dt * 1.6;
      rm.mesh.rotation.y += dt * 2.1;
      if (rm.life <= 0) {
        root.remove(rm.mesh);
        (rm.mesh.material as THREE.Material).dispose();
        rogueMoons.splice(i, 1);
      }
    }

    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life -= dt;
      for (const mh of microHoles) {
        const dx = mh.pos.x - d.pos.x;
        const dy = mh.pos.y - d.pos.y;
        const dz = mh.pos.z - d.pos.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        if (dist < 280) {
          const pull = (45000 / Math.max(250, dist * dist)) * dt;
          d.vel.x += (dx / dist) * pull;
          d.vel.y += (dy / dist) * pull;
          d.vel.z += (dz / dist) * pull;
        }
      }
      d.pos.addScaledVector(d.vel, dt);
      d.mesh.position.copy(d.pos);
      d.mesh.rotation.x += d.rotVel.x * dt;
      d.mesh.rotation.y += d.rotVel.y * dt;
      d.mesh.rotation.z += d.rotVel.z * dt;
      if (d.life <= 0) {
        root.remove(d.mesh);
        (d.mesh.material as THREE.Material).dispose();
        debris.splice(i, 1);
      }
    }

    for (let i = shockRings.length - 1; i >= 0; i--) {
      const sr = shockRings[i];
      sr.life -= dt;
      const u = 1 - Math.max(0, sr.life / sr.maxLife);
      sr.mesh.scale.setScalar(1 + u * sr.maxScale);
      (sr.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.85;
      if (sr.life <= 0) {
        root.remove(sr.mesh);
        (sr.mesh.material as THREE.Material).dispose();
        shockRings.splice(i, 1);
      }
    }

    // Multistage planet shatter: blinding photosphere flash, molten fracture shell,
    // pre-rendered fireball puffs, then shockwave/debris.
    for (let i = explosionFlashes.length - 1; i >= 0; i--) {
      const fx = explosionFlashes[i];
      fx.life -= dt;
      const u = 1 - Math.max(0, fx.life / fx.maxLife);
      const flashFade = Math.pow(Math.max(0, 1 - u * 1.75), 2.2);
      (fx.flash.material as THREE.SpriteMaterial).opacity = flashFade;
      fx.flash.scale.multiplyScalar(1 + dt * (1.1 + u * 1.6));
      const shellMat = fx.shell.material as THREE.ShaderMaterial;
      shellMat.uniforms.uTime.value += dt;
      shellMat.uniforms.uProgress.value = u;
      fx.shell.scale.setScalar(0.9 + u * 1.32);
      fx.shell.rotation.x += dt * 0.32;
      fx.shell.rotation.y += dt * 0.46;
      fx.fireSprites.forEach((fire, si) => {
        const mat = fire.material as THREE.SpriteMaterial;
        mat.opacity = Math.max(0, Math.pow(1 - u, 1.25)) * (0.92 - si * 0.1);
        fire.scale.multiplyScalar(1 + dt * (1.8 - si * 0.18));
        fire.material.rotation += dt * (0.18 + si * 0.11);
      });
      if (fx.haze) {
        const hMat = fx.haze.material as THREE.ShaderMaterial;
        hMat.uniforms.uTime.value += dt;
        hMat.uniforms.uProgress.value = Math.min(1, u * 1.3);
        fx.haze.scale.multiplyScalar(1 + dt * 0.85);
      }
      if (fx.sparks && fx.sparkVel) {
        const posAttr = fx.sparks.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const vel = fx.sparkVel;
        const drag = Math.exp(-0.9 * dt);
        for (let s = 0; s < arr.length; s += 3) {
          vel[s] *= drag;
          vel[s + 1] *= drag;
          vel[s + 2] *= drag;
          arr[s] += vel[s] * dt;
          arr[s + 1] += vel[s + 1] * dt;
          arr[s + 2] += vel[s + 2] * dt;
        }
        posAttr.needsUpdate = true;
        (fx.sparks.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - u * 1.2);
      }
      if (fx.life <= 0) {
        root.remove(fx.group);
        disposeObjectTree(fx.group);
        explosionFlashes.splice(i, 1);
      }
    }

    // Expanding physical shockwaves: hit each body once as the radius crosses it,
    // then impart a mass-scaled radial impulse so orbits visibly change.
    for (let wi = blastWaves.length - 1; wi >= 0; wi--) {
      const wave = blastWaves[wi];
      wave.life -= dt;
      wave.previousRadius = wave.radius;
      wave.radius = Math.min(wave.maxRadius, wave.radius + wave.speed * dt);
      for (const b of bodies) {
        if (b.shattered || b.tkDetached || b.id === wave.sourceId) continue;
        const dist = b.pos.distanceTo(wave.origin);
        if (dist < wave.previousRadius || dist > wave.radius) continue;
        const falloff = Math.max(0, 1 - dist / Math.max(1, wave.maxRadius));
        const massFactor = Math.max(0.35, Math.min(2.4, 26000 / Math.max(1200, b.mass)));
        const impulse = wave.power * 3400 * falloff * falloff * massFactor;
        if (impulse < 1.5) continue;
        const dir = _csV1.copy(b.pos).sub(wave.origin);
        if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
        dir.normalize();
        b.vel.addScaledVector(dir, impulse);
        b.tkDetached = true;
        if (b.orbitLine) b.orbitLine.visible = false;
      }
      if (wave.life <= 0 || wave.radius >= wave.maxRadius) {
        blastWaves.splice(wi, 1);
      }
    }
  };

  return {
    root,
    bodies,
    setVisible: (visible: boolean) => {
      root.visible = visible;
    },
    setShowOrbitLines: (visible: boolean) => {
      showOrbitLines = visible;
      orbitLinesGroup.visible = showOrbitLines;
    },
    setMaxViewDistance: (dist: number) => {
      maxViewDistance = Math.max(10000, dist);
    },
    setOptimizedDestruction: (enabled: boolean) => {
      optimizedDestruction = enabled;
    },
    setOnDestructionEvent: (cb: ((ev: CosmicDestructionEvent) => void) | null) => {
      onDestructionEvent = cb;
    },
    setOnExplosion: (cb: ((ev: CosmicExplosionEvent) => void) | null) => {
      onExplosion = cb;
    },
    getEarthSpawnPoint,
    getBodyById,
    getWaypoints,
    getWaypointPosition,
    getHostStarDirection,
    activateStarSystem,
    findTargetedStar,
    findTargetedWarpTarget,
    getBlackHoleScreenLensing,
    updateStarBloomGlare,
    getSpaceOptics,
    sampleGravityAndCollision,
    raycastBodies,
    carvePlanetPolygon,
    slicePlanetInHalf,
    shatterPlanet,
    spawnMicroBlackHole,
    spawnWhiteHole,
    getWhiteHole,
    consumeWhiteHole,
    spawnGalaxyAt,
    spawnPlanetAt,
    annihilateNearestBlackHole,
    realityObliterate,
    triggerCosmicNova,
    launchRogueMoon,
    telekinesisHoldBody,
    telekinesisThrowBody,
    restoreAllPlanets,
    getDestroyedBodyIds: () => Array.from(shatteredIds),
    getProjectedLabels,
    update,
    dispose: () => {
      scene.remove(root);
      for (const b of bodies) {
        if (b.ownedMaterials) {
          for (const m of b.ownedMaterials) m.dispose();
        }
      }
      for (const rem of supernovaRemnants) {
        disposeObjectTree(rem.group);
      }
      supernovaRemnants.length = 0;
      for (const mh of microHoles) {
        disposeObjectTree(mh.group);
      }
      microHoles.length = 0;
      consumeWhiteHole();
      for (const is of interactiveStars) {
        (is.mesh.material as THREE.Material).dispose();
        if (is.flareSprite) (is.flareSprite.material as THREE.Material).dispose();
      }
      starFlareTex.dispose();
      createdGalaxyTex.dispose();
      for (const tex of paletteTextureCache.values()) tex.dispose();
      paletteTextureCache.clear();
      moltenCoreTex.dispose();
      saturnRingTex.dispose();
      uranusRingTex.dispose();
      earthTex.dispose();
      moonTex.dispose();
      mercuryTex.dispose();
      venusTex.dispose();
      marsTex.dispose();
      neptuneTex.dispose();
      uranusTex.dispose();
      plutoTex.dispose();
      titanTex.dispose();
      europaTex.dispose();
      ioTex.dispose();
      pyrosTex.dispose();
      cryoTex.dispose();
      solarMat.dispose();
      blueStarMat.dispose();
      goldStarMat.dispose();
      accretionMat.dispose();
      ultraAccretionMat.dispose();
      debrisGeo.dispose();
      shockGeo.dispose();
    },
  };
}

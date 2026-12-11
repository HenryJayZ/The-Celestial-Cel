import * as THREE from 'three';
import { PlanetaryOpticsSpec } from '../game/types';
import { computeChunkGridRadius } from '../game/worldMath';
import { patchMaterialWithCraterClip } from './craterSystem';
import { CosmicBody } from './cosmicSandbox';

export type PlanetaryRainKind = 'diamond' | 'acid' | 'ash' | 'methane' | 'snow' | 'dust' | 'none';

export interface PlanetarySurfaceSpec {
  bodyId: string;
  name: string;
  subtitle: string;
  gravityFactor: number;
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  groundLow: number;
  groundMid: number;
  groundPeak: number;
  mountainScale: number;
  craterStrength: number;
  rainKind: PlanetaryRainKind;
  hasAtmosphere: boolean;
  optics: PlanetaryOpticsSpec;
}

interface PlanetaryChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  disposables: THREE.BufferGeometry[];
}

export interface PlanetaryWorld {
  root: THREE.Group;
  isActive: () => boolean;
  getSpec: () => PlanetarySurfaceSpec | null;
  getSourceBody: () => CosmicBody | null;
  setRenderDistance: (dist: number) => void;
  getGridRadius: () => number;
  enterPlanet: (body: CosmicBody) => PlanetarySurfaceSpec;
  exitPlanet: () => void;
  sampleHeight: (x: number, z: number) => number;
  update: (dt: number, elapsed: number, px: number, py: number, pz: number) => void;
  dispose: () => void;
}

const PLANET_CHUNK_SIZE = 160;

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hash2(ix: number, iz: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 0.013) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uz) + (c * (1 - ux) + d * ux) * uz;
}

function ridgedFbm(x: number, z: number, seed: number): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < 4; i++) {
    const n = noise2(x * freq, z * freq, seed + i * 17) * 2 - 1;
    const ridge = 1 - Math.abs(n);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.08;
  }
  return norm > 0 ? sum / norm : 0;
}

function buildPlanetarySpec(body: CosmicBody): PlanetarySurfaceSpec {
  const id = body.id.toLowerCase();
  const base: Record<string, Partial<PlanetarySurfaceSpec>> = {
    mercury: {
      gravityFactor: 0.38,
      skyTop: 0x020308,
      skyHorizon: 0x161922,
      skyBottom: 0x07080d,
      fogColor: 0x181a24,
      fogDensity: 0.00025,
      sunColor: 0xfff7e6,
      sunIntensity: 2.35,
      hemiSky: 0x6b7280,
      hemiGround: 0x1f2937,
      groundLow: 0x57534e,
      groundMid: 0x78716c,
      groundPeak: 0xa8a29e,
      mountainScale: 28,
      craterStrength: 1.05,
      rainKind: 'none',
      hasAtmosphere: false,
    },
    moon: {
      gravityFactor: 0.165,
      skyTop: 0x010206,
      skyHorizon: 0x0b0e18,
      skyBottom: 0x04050a,
      fogColor: 0x0b0e18,
      fogDensity: 0.00018,
      sunColor: 0xffffff,
      sunIntensity: 2.15,
      hemiSky: 0x9ca3af,
      hemiGround: 0x27272a,
      groundLow: 0x6b7280,
      groundMid: 0x9ca3af,
      groundPeak: 0xe5e7eb,
      mountainScale: 24,
      craterStrength: 1.25,
      rainKind: 'none',
      hasAtmosphere: false,
    },
    phobos: {
      gravityFactor: 0.06,
      skyTop: 0x020206,
      skyHorizon: 0x151118,
      skyBottom: 0x08070a,
      fogColor: 0x161218,
      fogDensity: 0.0002,
      sunColor: 0xffe8d6,
      sunIntensity: 1.95,
      hemiSky: 0x78716c,
      hemiGround: 0x292524,
      groundLow: 0x44403c,
      groundMid: 0x78716c,
      groundPeak: 0xa8a29e,
      mountainScale: 19,
      craterStrength: 1.15,
      rainKind: 'none',
      hasAtmosphere: false,
    },
    venus: {
      gravityFactor: 0.90,
      skyTop: 0x854d0e,
      skyHorizon: 0xf59e0b,
      skyBottom: 0x713f12,
      fogColor: 0xd97706,
      fogDensity: 0.0028,
      sunColor: 0xfef08a,
      sunIntensity: 1.35,
      hemiSky: 0xfacc15,
      hemiGround: 0x451a03,
      groundLow: 0x78350f,
      groundMid: 0xb45309,
      groundPeak: 0xd97706,
      mountainScale: 36,
      craterStrength: 0.35,
      rainKind: 'acid',
      hasAtmosphere: true,
    },
    mars: {
      gravityFactor: 0.38,
      skyTop: 0x5c2c1d,
      skyHorizon: 0xd97b52,
      skyBottom: 0x3b1a10,
      fogColor: 0xb85e3a,
      fogDensity: 0.00145,
      sunColor: 0xffd5b0,
      sunIntensity: 1.75,
      hemiSky: 0xfb923c,
      hemiGround: 0x451a0f,
      groundLow: 0x7c2d12,
      groundMid: 0xc2542d,
      groundPeak: 0xe68b5a,
      mountainScale: 54,
      craterStrength: 0.72,
      rainKind: 'dust',
      hasAtmosphere: true,
    },
    jupiter: {
      gravityFactor: 2.36,
      skyTop: 0x451a03,
      skyHorizon: 0xea9e5d,
      skyBottom: 0x7c2d12,
      fogColor: 0xc97b42,
      fogDensity: 0.0022,
      sunColor: 0xffe4bd,
      sunIntensity: 1.5,
      hemiSky: 0xfdba74,
      hemiGround: 0x7c2d12,
      groundLow: 0x9a3412,
      groundMid: 0xd97706,
      groundPeak: 0xfef3c7,
      mountainScale: 34,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    io: {
      gravityFactor: 0.183,
      skyTop: 0x050308,
      skyHorizon: 0x3f2c0b,
      skyBottom: 0x160c04,
      fogColor: 0x2b1f09,
      fogDensity: 0.00075,
      sunColor: 0xfde047,
      sunIntensity: 1.7,
      hemiSky: 0xeab308,
      hemiGround: 0x422006,
      groundLow: 0x422006,
      groundMid: 0xca8a04,
      groundPeak: 0xfef08a,
      mountainScale: 32,
      craterStrength: 0.65,
      rainKind: 'ash',
      hasAtmosphere: false,
    },
    europa: {
      gravityFactor: 0.134,
      skyTop: 0x020617,
      skyHorizon: 0x1e3a5f,
      skyBottom: 0x0f172a,
      fogColor: 0x162944,
      fogDensity: 0.00055,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.6,
      hemiSky: 0x93c5fd,
      hemiGround: 0x334155,
      groundLow: 0x64748b,
      groundMid: 0xcbd5e1,
      groundPeak: 0xf8fafc,
      mountainScale: 26,
      craterStrength: 0.35,
      rainKind: 'snow',
      hasAtmosphere: false,
    },
    saturn: {
      gravityFactor: 0.92,
      skyTop: 0x5c4720,
      skyHorizon: 0xe8d094,
      skyBottom: 0x785d2a,
      fogColor: 0xd1b676,
      fogDensity: 0.0021,
      sunColor: 0xfef3c7,
      sunIntensity: 1.4,
      hemiSky: 0xfde68a,
      hemiGround: 0x785a28,
      groundLow: 0x927138,
      groundMid: 0xcba967,
      groundPeak: 0xfef3c7,
      mountainScale: 30,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    titan: {
      gravityFactor: 0.138,
      skyTop: 0x78350f,
      skyHorizon: 0xd97706,
      skyBottom: 0x451a03,
      fogColor: 0xb45309,
      fogDensity: 0.0024,
      sunColor: 0xfbbf24,
      sunIntensity: 1.15,
      hemiSky: 0xf59e0b,
      hemiGround: 0x451a03,
      groundLow: 0x451a03,
      groundMid: 0x92400e,
      groundPeak: 0xd97706,
      mountainScale: 28,
      craterStrength: 0.3,
      rainKind: 'methane',
      hasAtmosphere: true,
    },
    uranus: {
      gravityFactor: 0.89,
      skyTop: 0x0c4a6e,
      skyHorizon: 0x67e8f9,
      skyBottom: 0x155e75,
      fogColor: 0x22d3ee,
      fogDensity: 0.0019,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.35,
      hemiSky: 0xa5f3fc,
      hemiGround: 0x164e63,
      groundLow: 0x0891b2,
      groundMid: 0x22d3ee,
      groundPeak: 0xe0f2fe,
      mountainScale: 38,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    neptune: {
      gravityFactor: 1.14,
      skyTop: 0x091540,
      skyHorizon: 0x3b82f6,
      skyBottom: 0x172554,
      fogColor: 0x1d4ed8,
      fogDensity: 0.0018,
      sunColor: 0xdbeafe,
      sunIntensity: 1.35,
      hemiSky: 0x93c5fd,
      hemiGround: 0x1e3a8a,
      groundLow: 0x172554,
      groundMid: 0x2563eb,
      groundPeak: 0xbfdbfe,
      mountainScale: 44,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    triton: {
      gravityFactor: 0.079,
      skyTop: 0x030712,
      skyHorizon: 0x334155,
      skyBottom: 0x0f172a,
      fogColor: 0x1e293b,
      fogDensity: 0.0006,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.45,
      hemiSky: 0xbae6fd,
      hemiGround: 0x334155,
      groundLow: 0x64748b,
      groundMid: 0x94a3b8,
      groundPeak: 0xf1f5f9,
      mountainScale: 29,
      craterStrength: 0.45,
      rainKind: 'snow',
      hasAtmosphere: false,
    },
    pluto: {
      gravityFactor: 0.063,
      skyTop: 0x020617,
      skyHorizon: 0x475569,
      skyBottom: 0x1e293b,
      fogColor: 0x334155,
      fogDensity: 0.00055,
      sunColor: 0xf8fafc,
      sunIntensity: 1.3,
      hemiSky: 0x93c5fd,
      hemiGround: 0x475569,
      groundLow: 0x785a4a,
      groundMid: 0xc2a896,
      groundPeak: 0xf8fafc,
      mountainScale: 36,
      craterStrength: 0.55,
      rainKind: 'snow',
      hasAtmosphere: false,
    },
    valkyrie: {
      gravityFactor: 1.05,
      skyTop: 0x064e3b,
      skyHorizon: 0x6ee7b7,
      skyBottom: 0x065f46,
      fogColor: 0x10b981,
      fogDensity: 0.001,
      sunColor: 0xfef3c7,
      sunIntensity: 1.85,
      hemiSky: 0xa7f3d0,
      hemiGround: 0x064e3b,
      groundLow: 0x065f46,
      groundMid: 0x10b981,
      groundPeak: 0xd1fae5,
      mountainScale: 42,
      craterStrength: 0.15,
      rainKind: 'snow',
      hasAtmosphere: true,
    },
    pyros: {
      gravityFactor: 1.28,
      skyTop: 0x450a0a,
      skyHorizon: 0xf97316,
      skyBottom: 0x2a0505,
      fogColor: 0x7c2d12,
      fogDensity: 0.0018,
      sunColor: 0xfef08a,
      sunIntensity: 1.9,
      hemiSky: 0xfb923c,
      hemiGround: 0x450a0a,
      groundLow: 0x290b08,
      groundMid: 0xb91c1c,
      groundPeak: 0xfbbf24,
      mountainScale: 48,
      craterStrength: 0.6,
      rainKind: 'ash',
      hasAtmosphere: true,
    },
    cryo_prime: {
      gravityFactor: 0.94,
      skyTop: 0x0c4a6e,
      skyHorizon: 0xbae6fd,
      skyBottom: 0x0369a1,
      fogColor: 0x38bdf8,
      fogDensity: 0.0013,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.75,
      hemiSky: 0x7dd3fc,
      hemiGround: 0x0c4a6e,
      groundLow: 0x0369a1,
      groundMid: 0x7dd3fc,
      groundPeak: 0xf8fafc,
      mountainScale: 46,
      craterStrength: 0.2,
      rainKind: 'snow',
      hasAtmosphere: true,
    },
    kestrel: {
      gravityFactor: 1.18,
      skyTop: 0x312e81,
      skyHorizon: 0x818cf8,
      skyBottom: 0x1e1b4b,
      fogColor: 0x4338ca,
      fogDensity: 0.0017,
      sunColor: 0xe0e7ff,
      sunIntensity: 1.5,
      hemiSky: 0xa5b4fc,
      hemiGround: 0x1e1b4b,
      groundLow: 0x1e1b4b,
      groundMid: 0x4f46e5,
      groundPeak: 0xe0e7ff,
      mountainScale: 42,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    elysium_9: {
      gravityFactor: 1.12,
      skyTop: 0x4a044e,
      skyHorizon: 0xe879f9,
      skyBottom: 0x2e1065,
      fogColor: 0x701a75,
      fogDensity: 0.00125,
      sunColor: 0xfdf4ff,
      sunIntensity: 1.7,
      hemiSky: 0xf0abfc,
      hemiGround: 0x4a044e,
      groundLow: 0x4a044e,
      groundMid: 0xa21caf,
      groundPeak: 0xf5d0fe,
      mountainScale: 52,
      craterStrength: 0.25,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
  };

  const presetOptics: Record<string, PlanetaryOpticsSpec> = {
    mercury: { fisheyeStrength: 0, hazeColor: '#000000', hazeDensity: 0, heatShimmer: 0.08, chromaticAberration: 0, pulsarStrobe: 0 },
    moon: { fisheyeStrength: 0, hazeColor: '#000000', hazeDensity: 0, heatShimmer: 0, chromaticAberration: 0, pulsarStrobe: 0 },
    phobos: { fisheyeStrength: 0, hazeColor: '#000000', hazeDensity: 0, heatShimmer: 0, chromaticAberration: 0, pulsarStrobe: 0 },
    venus: { fisheyeStrength: 0.28, hazeColor: '#eab308', hazeDensity: 0.34, heatShimmer: 0.24, chromaticAberration: 0.12, pulsarStrobe: 0 },
    mars: { fisheyeStrength: 0.02, hazeColor: '#c2542d', hazeDensity: 0.17, heatShimmer: 0.04, chromaticAberration: 0.04, pulsarStrobe: 0 },
    jupiter: { fisheyeStrength: 0.16, hazeColor: '#d97706', hazeDensity: 0.24, heatShimmer: 0.14, chromaticAberration: 0.24, pulsarStrobe: 0 },
    io: { fisheyeStrength: 0.04, hazeColor: '#f59e0b', hazeDensity: 0.12, heatShimmer: 0.42, chromaticAberration: 0.12, pulsarStrobe: 0 },
    europa: { fisheyeStrength: 0.02, hazeColor: '#7dd3fc', hazeDensity: 0.07, heatShimmer: 0, chromaticAberration: 0.12, pulsarStrobe: 0 },
    saturn: { fisheyeStrength: 0.15, hazeColor: '#ca8a04', hazeDensity: 0.22, heatShimmer: 0.12, chromaticAberration: 0.22, pulsarStrobe: 0 },
    titan: { fisheyeStrength: 0.23, hazeColor: '#d97706', hazeDensity: 0.32, heatShimmer: 0.05, chromaticAberration: 0.16, pulsarStrobe: 0 },
    uranus: { fisheyeStrength: 0.14, hazeColor: '#06b6d4', hazeDensity: 0.20, heatShimmer: 0.08, chromaticAberration: 0.26, pulsarStrobe: 0 },
    neptune: { fisheyeStrength: 0.16, hazeColor: '#1d4ed8', hazeDensity: 0.22, heatShimmer: 0.12, chromaticAberration: 0.28, pulsarStrobe: 0 },
    triton: { fisheyeStrength: 0, hazeColor: '#334155', hazeDensity: 0.04, heatShimmer: 0, chromaticAberration: 0.04, pulsarStrobe: 0 },
    pluto: { fisheyeStrength: 0, hazeColor: '#475569', hazeDensity: 0.03, heatShimmer: 0, chromaticAberration: 0.04, pulsarStrobe: 0 },
    valkyrie: { fisheyeStrength: 0.04, hazeColor: '#10b981', hazeDensity: 0.08, heatShimmer: 0, chromaticAberration: 0.06, pulsarStrobe: 0 },
    pyros: { fisheyeStrength: 0.08, hazeColor: '#ea580c', hazeDensity: 0.18, heatShimmer: 0.56, chromaticAberration: 0.18, pulsarStrobe: 0 },
    cryo_prime: { fisheyeStrength: 0.04, hazeColor: '#7dd3fc', hazeDensity: 0.10, heatShimmer: 0.03, chromaticAberration: 0.18, pulsarStrobe: 0 },
    kestrel: { fisheyeStrength: 0.14, hazeColor: '#6366f1', hazeDensity: 0.19, heatShimmer: 0.10, chromaticAberration: 0.26, pulsarStrobe: 0 },
    elysium_9: { fisheyeStrength: 0.06, hazeColor: '#d946ef', hazeDensity: 0.11, heatShimmer: 0.04, chromaticAberration: 0.16, pulsarStrobe: 0 },
  };

  const preset = base[id] ?? {};
  const col = body.baseColor ? body.baseColor.clone() : new THREE.Color(0x64748b);
  const lowFallback = col.clone().multiplyScalar(0.45).getHex();
  const midFallback = col.getHex();
  const peakFallback = col.clone().lerp(new THREE.Color(0xffffff), 0.55).getHex();
  const rainKind = preset.rainKind ?? (body.kind === 'gas' ? 'diamond' : 'dust');
  const hasAtmosphere = preset.hasAtmosphere ?? true;
  const fallbackOptics: PlanetaryOpticsSpec = presetOptics[id] ?? {
    fisheyeStrength: rainKind === 'acid' || rainKind === 'methane' ? 0.22 : body.kind === 'gas' ? 0.15 : hasAtmosphere ? 0.04 : 0,
    hazeColor: `#${col.getHexString()}`,
    hazeDensity: !hasAtmosphere ? 0.02 : rainKind === 'acid' || rainKind === 'methane' ? 0.28 : body.kind === 'gas' ? 0.2 : 0.1,
    heatShimmer: rainKind === 'ash' ? 0.45 : rainKind === 'acid' ? 0.2 : body.kind === 'gas' ? 0.1 : 0,
    chromaticAberration: body.kind === 'gas' ? 0.24 : rainKind === 'snow' ? 0.14 : hasAtmosphere ? 0.08 : 0,
    pulsarStrobe: 0,
  };

  return {
    bodyId: body.id,
    name: body.name,
    subtitle: body.subtitle,
    gravityFactor: preset.gravityFactor ?? (body.kind === 'gas' ? 1.15 : 0.72),
    skyTop: preset.skyTop ?? 0x0f172a,
    skyHorizon: preset.skyHorizon ?? midFallback,
    skyBottom: preset.skyBottom ?? lowFallback,
    fogColor: preset.fogColor ?? lowFallback,
    fogDensity: preset.fogDensity ?? 0.0011,
    sunColor: preset.sunColor ?? 0xfff5e0,
    sunIntensity: preset.sunIntensity ?? 1.7,
    hemiSky: preset.hemiSky ?? peakFallback,
    hemiGround: preset.hemiGround ?? lowFallback,
    groundLow: preset.groundLow ?? lowFallback,
    groundMid: preset.groundMid ?? midFallback,
    groundPeak: preset.groundPeak ?? peakFallback,
    mountainScale: preset.mountainScale ?? 38,
    craterStrength: preset.craterStrength ?? (body.kind === 'gas' ? 0 : 0.6),
    rainKind,
    hasAtmosphere,
    optics: fallbackOptics,
  };
}

export function createPlanetaryWorld(scene: THREE.Scene, isSoftwareGl: boolean): PlanetaryWorld {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  let active = false;
  let currentSpec: PlanetarySurfaceSpec | null = null;
  let sourceBody: CosmicBody | null = null;
  let seed = 101;
  let gridRadius = computeChunkGridRadius(960);

  const chunks = new Map<string, PlanetaryChunk>();
  const spireGeo = new THREE.ConeGeometry(1.4, 5.2, 6);
  spireGeo.translate(0, 2.5, 0);
  const rockGeo = new THREE.DodecahedronGeometry(1.3, 0);
  const propMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.72,
    metalness: 0.16,
  });

  const terrainMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.08,
      flatShading: false,
    }),
  );

  // Glittering Diamond / Acid / Ash / Snow Planetary Precipitation System
  const PRECIP_COUNT = isSoftwareGl ? 240 : 560;
  const diamondGeo = new THREE.OctahedronGeometry(0.24, 0);
  const precipMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.92,
  });
  const precipMesh = new THREE.InstancedMesh(diamondGeo, precipMat, PRECIP_COUNT);
  precipMesh.frustumCulled = false;
  precipMesh.visible = false;
  root.add(precipMesh);

  const precipOffsets = new Float32Array(PRECIP_COUNT * 4);
  for (let i = 0; i < PRECIP_COUNT; i++) {
    precipOffsets[i * 4] = (Math.random() - 0.5) * 90;
    precipOffsets[i * 4 + 1] = Math.random() * 55;
    precipOffsets[i * 4 + 2] = (Math.random() - 0.5) * 90;
    precipOffsets[i * 4 + 3] = 18 + Math.random() * 20;
  }

  // Deterministic infinite tiled crater field so any chunk out to infinity has seamless craters!
  const samplePlanetaryCraterDent = (x: number, z: number, strength: number): number => {
    if (strength <= 0.05) return 0;
    const cell = 210;
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    let totalDent = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const ix = gx + dx;
        const iz = gz + dz;
        if (hash2(ix, iz, seed + 41) < 0.38) continue;
        const cx = (ix + 0.25 + hash2(ix, iz, seed + 43) * 0.5) * cell;
        const cz = (iz + 0.25 + hash2(ix, iz, seed + 47) * 0.5) * cell;
        // Keep landing pad basin right around (0, 0) unobstructed
        if (cx * cx + cz * cz < 58 * 58) continue;
        const r = 24 + hash2(ix, iz, seed + 53) * 44;
        const d = Math.hypot(x - cx, z - cz);
        if (d < r * 1.45) {
          const depth = (5.5 + hash2(ix, iz, seed + 59) * 9.5) * strength;
          const u = d / r;
          if (u < 1.0) {
            totalDent -= (1 - u * u) * depth;
          } else {
            const rimU = 1 - (u - 1.0) / 0.45;
            totalDent += rimU * rimU * depth * 0.32;
          }
        }
      }
    }
    return totalDent;
  };

  const sampleHeight = (x: number, z: number): number => {
    if (!currentSpec) return 0;
    const ridge = ridgedFbm(x * 0.0085 + 2.3, z * 0.0085 - 4.1, seed);
    const broad =
      (noise2(x * 0.003 + 7.1, z * 0.003 + 1.9, seed + 5) * 2 - 1) * currentSpec.mountainScale * 0.35;
    const detail = (noise2(x * 0.032, z * 0.032, seed + 23) * 2 - 1) * 2.2;
    let h = ridge * currentSpec.mountainScale + broad + detail;

    const centerDist = Math.hypot(x, z);
    if (centerDist < 42) {
      const basinMask = 1 - centerDist / 42;
      h = h * (1 - basinMask * 0.72) + 1.5 * basinMask;
    }

    h += samplePlanetaryCraterDent(x, z, currentSpec.craterStrength);
    return h;
  };

  const cLow = new THREE.Color();
  const cMid = new THREE.Color();
  const cPeak = new THREE.Color();
  const workColor = new THREE.Color();

  const buildChunk = (cx: number, cz: number, isFarRing: boolean): PlanetaryChunk => {
    const key = `${cx},${cz}`;
    const group = new THREE.Group();
    const disposables: THREE.BufferGeometry[] = [];
    const segs = isFarRing ? (isSoftwareGl ? 10 : 12) : isSoftwareGl ? 20 : 28;
    const geo = new THREE.PlaneGeometry(PLANET_CHUNK_SIZE, PLANET_CHUNK_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const centerX = (cx + 0.5) * PLANET_CHUNK_SIZE;
    const centerZ = (cz + 0.5) * PLANET_CHUNK_SIZE;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colArr = new Float32Array(posAttr.count * 3);
    const mScale = currentSpec?.mountainScale ?? 36;

    const spires: Array<{ x: number; y: number; z: number; s: number; rot: number }> = [];
    const rocks: Array<{ x: number; y: number; z: number; s: number; rot: number }> = [];

    for (let i = 0; i < posAttr.count; i++) {
      const wx = centerX + posAttr.getX(i);
      const wz = centerZ + posAttr.getZ(i);
      const wy = sampleHeight(wx, wz);
      posAttr.setY(i, wy);

      const hNorm = THREE.MathUtils.clamp((wy + 8) / Math.max(12, mScale * 1.15), 0, 1);
      if (hNorm < 0.48) {
        workColor.copy(cLow).lerp(cMid, hNorm / 0.48);
      } else {
        workColor.copy(cMid).lerp(cPeak, (hNorm - 0.48) / 0.52);
      }
      colArr[i * 3] = workColor.r;
      colArr[i * 3 + 1] = workColor.g;
      colArr[i * 3 + 2] = workColor.b;

      if (!isFarRing && i % 29 === 0) {
        const hVal = hash2(Math.round(wx), Math.round(wz), seed + 99);
        if (hVal > 0.72) {
          spires.push({ x: wx, y: wy - 0.4, z: wz, s: 0.75 + hVal * 1.4, rot: hVal * Math.PI * 2 });
        } else if (hVal > 0.35 && hVal < 0.48) {
          rocks.push({ x: wx, y: wy - 0.3, z: wz, s: 0.8 + hVal * 1.8, rot: hVal * Math.PI });
        }
      }
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    geo.computeVertexNormals();
    disposables.push(geo);

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.position.set(centerX, 0, centerZ);
    mesh.receiveShadow = true;
    group.add(mesh);

    const dum = new THREE.Object3D();
    if (spires.length > 0) {
      const spireInst = new THREE.InstancedMesh(spireGeo, propMat, spires.length);
      for (let i = 0; i < spires.length; i++) {
        const sp = spires[i];
        dum.position.set(sp.x, sp.y, sp.z);
        dum.rotation.set((sp.rot % 0.3) - 0.15, sp.rot, ((sp.rot * 2) % 0.3) - 0.15);
        dum.scale.set(sp.s, sp.s * 1.3, sp.s);
        dum.updateMatrix();
        spireInst.setMatrixAt(i, dum.matrix);
      }
      spireInst.instanceMatrix.needsUpdate = true;
      group.add(spireInst);
    }

    if (rocks.length > 0) {
      const rockInst = new THREE.InstancedMesh(rockGeo, propMat, rocks.length);
      for (let i = 0; i < rocks.length; i++) {
        const r = rocks[i];
        dum.position.set(r.x, r.y, r.z);
        dum.rotation.set(r.rot, r.rot * 0.7, 0);
        dum.scale.set(r.s * 1.25, r.s * 0.75, r.s);
        dum.updateMatrix();
        rockInst.setMatrixAt(i, dum.matrix);
      }
      rockInst.instanceMatrix.needsUpdate = true;
      group.add(rockInst);
    }

    root.add(group);
    return { key, cx, cz, group, disposables };
  };

  const clearChunks = () => {
    for (const ch of chunks.values()) {
      root.remove(ch.group);
      for (const g of ch.disposables) g.dispose();
    }
    chunks.clear();
  };

  const streamChunksAround = (px: number, pz: number) => {
    const pCx = Math.floor(px / PLANET_CHUNK_SIZE);
    const pCz = Math.floor(pz / PLANET_CHUNK_SIZE);

    for (let dx = -gridRadius; dx <= gridRadius; dx++) {
      for (let dz = -gridRadius; dz <= gridRadius; dz++) {
        const cx = pCx + dx;
        const cz = pCz + dz;
        const key = `${cx},${cz}`;
        if (!chunks.has(key)) {
          const ringDist = Math.max(Math.abs(dx), Math.abs(dz));
          chunks.set(key, buildChunk(cx, cz, ringDist > 2));
        }
      }
    }

    for (const [key, ch] of chunks) {
      if (Math.abs(ch.cx - pCx) > gridRadius + 1 || Math.abs(ch.cz - pCz) > gridRadius + 1) {
        root.remove(ch.group);
        for (const g of ch.disposables) g.dispose();
        chunks.delete(key);
      }
    }
  };

  const setRenderDistance = (dist: number) => {
    gridRadius = computeChunkGridRadius(dist);
  };

  const enterPlanet = (body: CosmicBody): PlanetarySurfaceSpec => {
    clearChunks();
    sourceBody = body;
    currentSpec = buildPlanetarySpec(body);
    seed = hashStr(body.id);

    cLow.setHex(currentSpec.groundLow);
    cMid.setHex(currentSpec.groundMid);
    cPeak.setHex(currentSpec.groundPeak);
    propMat.color.setHex(currentSpec.groundPeak).lerp(cMid, 0.45);

    if (currentSpec.rainKind === 'diamond') {
      precipMesh.visible = true;
      precipMat.color.setHex(0xd8f8ff);
      precipMat.opacity = 0.94;
    } else if (currentSpec.rainKind === 'acid') {
      precipMesh.visible = true;
      precipMat.color.setHex(0xa3e635);
      precipMat.opacity = 0.78;
    } else if (currentSpec.rainKind === 'ash') {
      precipMesh.visible = true;
      precipMat.color.setHex(0xfb923c);
      precipMat.opacity = 0.76;
    } else if (currentSpec.rainKind === 'methane') {
      precipMesh.visible = true;
      precipMat.color.setHex(0xf59e0b);
      precipMat.opacity = 0.72;
    } else if (currentSpec.rainKind === 'snow') {
      precipMesh.visible = true;
      precipMat.color.setHex(0xf8fafc);
      precipMat.opacity = 0.85;
    } else if (currentSpec.rainKind === 'dust') {
      precipMesh.visible = true;
      precipMat.color.setHex(0xfdba74);
      precipMat.opacity = 0.62;
    } else {
      precipMesh.visible = false;
    }

    terrainMat.roughness = currentSpec.rainKind === 'diamond' || currentSpec.bodyId === 'europa' ? 0.35 : 0.86;
    terrainMat.metalness = currentSpec.rainKind === 'diamond' ? 0.25 : 0.08;

    active = true;
    root.visible = true;
    streamChunksAround(0, 0);
    return currentSpec;
  };

  const exitPlanet = () => {
    active = false;
    root.visible = false;
    precipMesh.visible = false;
    currentSpec = null;
    clearChunks();
  };

  const dummy = new THREE.Object3D();
  const update = (dt: number, elapsed: number, px: number, py: number, pz: number) => {
    if (!active || !currentSpec) return;

    streamChunksAround(px, pz);

    if (!precipMesh.visible) return;

    const isDiamond = currentSpec.rainKind === 'diamond';
    const isSnow = currentSpec.rainKind === 'snow' || currentSpec.rainKind === 'dust';
    const windX = isDiamond ? 8.5 : isSnow ? 3.2 : 4.6;
    const fallMult = isDiamond ? 1.55 : isSnow ? 0.45 : 1.05;

    for (let i = 0; i < PRECIP_COUNT; i++) {
      let ox = precipOffsets[i * 4] + windX * dt;
      let oy = precipOffsets[i * 4 + 1] - precipOffsets[i * 4 + 3] * fallMult * dt;
      let oz = precipOffsets[i * 4 + 2] - windX * 0.45 * dt;
      if (oy < -4) oy = 52 + Math.random() * 10;
      if (ox > 45) ox -= 90;
      if (ox < -45) ox += 90;
      if (oz > 45) oz -= 90;
      if (oz < -45) oz += 90;

      precipOffsets[i * 4] = ox;
      precipOffsets[i * 4 + 1] = oy;
      precipOffsets[i * 4 + 2] = oz;

      dummy.position.set(px + ox, Math.max(0, py - 4) + oy, pz + oz);
      if (isDiamond) {
        dummy.rotation.set(elapsed * 4.2 + i, elapsed * 5.8 + i * 0.7, elapsed * 2.1);
        const glint = 0.85 + Math.sin(elapsed * 12 + i * 1.7) * 0.32;
        dummy.scale.set(glint * 0.9, glint * 1.5, glint * 0.9);
      } else {
        dummy.rotation.set(0.18, 0, -0.14);
        dummy.scale.set(0.6, isSnow ? 0.6 : 1.8, 0.6);
      }
      dummy.updateMatrix();
      precipMesh.setMatrixAt(i, dummy.matrix);
    }
    precipMesh.instanceMatrix.needsUpdate = true;
  };

  return {
    root,
    isActive: () => active,
    getSpec: () => currentSpec,
    getSourceBody: () => sourceBody,
    setRenderDistance,
    getGridRadius: () => gridRadius,
    enterPlanet,
    exitPlanet,
    sampleHeight,
    update,
    dispose: () => {
      exitPlanet();
      scene.remove(root);
      terrainMat.dispose();
      propMat.dispose();
      spireGeo.dispose();
      rockGeo.dispose();
      diamondGeo.dispose();
      precipMat.dispose();
    },
  };
}

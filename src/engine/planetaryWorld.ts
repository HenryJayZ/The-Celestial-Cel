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
  daylightFactor?: number;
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
  enterPlanet: (body: CosmicBody, daylightFactor?: number) => PlanetarySurfaceSpec;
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

function fbm2(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, z * freq, seed + i * 29) * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.04;
  }
  return norm > 0 ? sum / norm : 0.5;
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

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createWindMistTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(236, 248, 255, 0.54)');
  g.addColorStop(0.45, 'rgba(206, 232, 250, 0.25)');
  g.addColorStop(1, 'rgba(180, 210, 240, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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
      groundLow: 0x44403c,
      groundMid: 0x78716c,
      groundPeak: 0xb8b2ac,
      mountainScale: 96,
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
      groundLow: 0x52525b,
      groundMid: 0x9ca3af,
      groundPeak: 0xe5e7eb,
      mountainScale: 92,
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
      groundLow: 0x3f3936,
      groundMid: 0x78716c,
      groundPeak: 0xa8a29e,
      mountainScale: 74,
      craterStrength: 1.15,
      rainKind: 'none',
      hasAtmosphere: false,
    },
    venus: {
      gravityFactor: 0.9,
      skyTop: 0x4a2906,
      skyHorizon: 0xe69c24,
      skyBottom: 0x5e340a,
      fogColor: 0xc27214,
      fogDensity: 0.0022,
      sunColor: 0xfef08a,
      sunIntensity: 1.45,
      hemiSky: 0xfacc15,
      hemiGround: 0x451a03,
      groundLow: 0x451a03,
      groundMid: 0xb45309,
      groundPeak: 0xfde047,
      mountainScale: 138,
      craterStrength: 0.35,
      rainKind: 'acid',
      hasAtmosphere: true,
    },
    mars: {
      gravityFactor: 0.38,
      skyTop: 0x2b140e,
      skyHorizon: 0xd97b52,
      skyBottom: 0x6b2f1d,
      fogColor: 0xa85535,
      fogDensity: 0.00145,
      sunColor: 0xffd5b0,
      sunIntensity: 1.86,
      hemiSky: 0xfb923c,
      hemiGround: 0x38150c,
      groundLow: 0x521d0c,
      groundMid: 0xb84c27,
      groundPeak: 0xeeb085,
      mountainScale: 215,
      craterStrength: 0.68,
      rainKind: 'dust',
      hasAtmosphere: true,
    },
    jupiter: {
      gravityFactor: 2.36,
      skyTop: 0x381604,
      skyHorizon: 0xea9e5d,
      skyBottom: 0x5c220c,
      fogColor: 0xb86d3b,
      fogDensity: 0.0019,
      sunColor: 0xffe4bd,
      sunIntensity: 1.58,
      hemiSky: 0xfdba74,
      hemiGround: 0x5c220c,
      groundLow: 0x6b240b,
      groundMid: 0xd97706,
      groundPeak: 0xfef3c7,
      mountainScale: 130,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    io: {
      gravityFactor: 0.183,
      skyTop: 0x050308,
      skyHorizon: 0x4d3409,
      skyBottom: 0x160c04,
      fogColor: 0x382509,
      fogDensity: 0.00075,
      sunColor: 0xfde047,
      sunIntensity: 1.78,
      hemiSky: 0xeab308,
      hemiGround: 0x2b1504,
      groundLow: 0x2e1706,
      groundMid: 0xca8a04,
      groundPeak: 0xfef08a,
      mountainScale: 128,
      craterStrength: 0.65,
      rainKind: 'ash',
      hasAtmosphere: false,
    },
    europa: {
      gravityFactor: 0.134,
      skyTop: 0x050e1c,
      skyHorizon: 0x458096,
      skyBottom: 0x0d1b2e,
      fogColor: 0x264863,
      fogDensity: 0.00085,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.72,
      hemiSky: 0x93c5fd,
      hemiGround: 0x1e293b,
      groundLow: 0x1d3b4d,
      groundMid: 0x76b0c4,
      groundPeak: 0xf1f5f9,
      mountainScale: 140,
      craterStrength: 0.25,
      rainKind: 'snow',
      hasAtmosphere: false,
    },
    saturn: {
      gravityFactor: 0.92,
      skyTop: 0x423216,
      skyHorizon: 0xe8d094,
      skyBottom: 0x5e4720,
      fogColor: 0xc2a564,
      fogDensity: 0.0018,
      sunColor: 0xfef3c7,
      sunIntensity: 1.5,
      hemiSky: 0xfde68a,
      hemiGround: 0x5e4720,
      groundLow: 0x6b5226,
      groundMid: 0xcba967,
      groundPeak: 0xfef3c7,
      mountainScale: 122,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    titan: {
      gravityFactor: 0.138,
      skyTop: 0x4f2409,
      skyHorizon: 0xd97706,
      skyBottom: 0x3b1502,
      fogColor: 0xa14908,
      fogDensity: 0.0019,
      sunColor: 0xfbbf24,
      sunIntensity: 1.32,
      hemiSky: 0xf59e0b,
      hemiGround: 0x3b1502,
      groundLow: 0x2e1204,
      groundMid: 0x92400e,
      groundPeak: 0xfcd34d,
      mountainScale: 136,
      craterStrength: 0.3,
      rainKind: 'methane',
      hasAtmosphere: true,
    },
    uranus: {
      gravityFactor: 0.89,
      skyTop: 0x0a1c2e,
      skyHorizon: 0x6bc7cb,
      skyBottom: 0x123845,
      fogColor: 0x3f8f99,
      fogDensity: 0.0013,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.55,
      hemiSky: 0xa5f3fc,
      hemiGround: 0x113647,
      groundLow: 0x143947,
      groundMid: 0x4fa3b5,
      groundPeak: 0xe6f7fa,
      mountainScale: 152,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    neptune: {
      gravityFactor: 1.14,
      skyTop: 0x081330,
      skyHorizon: 0x4d9de0,
      skyBottom: 0x112045,
      fogColor: 0x26599c,
      fogDensity: 0.00135,
      sunColor: 0xdbeafe,
      sunIntensity: 1.52,
      hemiSky: 0x93c5fd,
      hemiGround: 0x16295e,
      groundLow: 0x14224a,
      groundMid: 0x3b7dd8,
      groundPeak: 0xe0f2fe,
      mountainScale: 160,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    triton: {
      gravityFactor: 0.079,
      skyTop: 0x06101e,
      skyHorizon: 0x49657d,
      skyBottom: 0x0f172a,
      fogColor: 0x26394d,
      fogDensity: 0.00075,
      sunColor: 0xe0f2fe,
      sunIntensity: 1.55,
      hemiSky: 0xbae6fd,
      hemiGround: 0x273545,
      groundLow: 0x293b4d,
      groundMid: 0x7c9eb2,
      groundPeak: 0xf1f5f9,
      mountainScale: 118,
      craterStrength: 0.45,
      rainKind: 'snow',
      hasAtmosphere: false,
    },
    pluto: {
      gravityFactor: 0.063,
      skyTop: 0x050a14,
      skyHorizon: 0x526478,
      skyBottom: 0x1e293b,
      fogColor: 0x334155,
      fogDensity: 0.0007,
      sunColor: 0xf8fafc,
      sunIntensity: 1.45,
      hemiSky: 0x93c5fd,
      hemiGround: 0x364152,
      groundLow: 0x45352c,
      groundMid: 0xb09989,
      groundPeak: 0xf8fafc,
      mountainScale: 134,
      craterStrength: 0.55,
      rainKind: 'snow',
      hasAtmosphere: false,
    },
    valkyrie: {
      gravityFactor: 1.05,
      skyTop: 0x092424,
      skyHorizon: 0x64b8a6,
      skyBottom: 0x0b3833,
      fogColor: 0x2c786e,
      fogDensity: 0.00105,
      sunColor: 0xfef3c7,
      sunIntensity: 1.85,
      hemiSky: 0xa7f3d0,
      hemiGround: 0x0a2e28,
      groundLow: 0x0e3630,
      groundMid: 0x2c8c78,
      groundPeak: 0xdcfce7,
      mountainScale: 165,
      craterStrength: 0.15,
      rainKind: 'snow',
      hasAtmosphere: true,
    },
    pyros: {
      gravityFactor: 1.28,
      skyTop: 0x24070a,
      skyHorizon: 0xf26419,
      skyBottom: 0x1c0505,
      fogColor: 0x73230f,
      fogDensity: 0.00155,
      sunColor: 0xfef08a,
      sunIntensity: 1.95,
      hemiSky: 0xfb923c,
      hemiGround: 0x2b0808,
      groundLow: 0x1f0a0a,
      groundMid: 0xb91c1c,
      groundPeak: 0xfbbf24,
      mountainScale: 180,
      craterStrength: 0.55,
      rainKind: 'ash',
      hasAtmosphere: true,
    },
    cryo_prime: {
      gravityFactor: 0.94,
      skyTop: 0x0a212e,
      skyHorizon: 0x64b0ba,
      skyBottom: 0x2b626e,
      fogColor: 0x4b8f9c,
      fogDensity: 0.00142,
      sunColor: 0xffeccf,
      sunIntensity: 1.86,
      hemiSky: 0x7dd3e0,
      hemiGround: 0x0b2d3a,
      groundLow: 0x0b3a47,
      groundMid: 0x267485,
      groundPeak: 0xdff4f7,
      mountainScale: 224,
      craterStrength: 0.12,
      rainKind: 'snow',
      hasAtmosphere: true,
    },
    kestrel: {
      gravityFactor: 1.18,
      skyTop: 0x1b1945,
      skyHorizon: 0x818cf8,
      skyBottom: 0x141236,
      fogColor: 0x3a3299,
      fogDensity: 0.00145,
      sunColor: 0xe0e7ff,
      sunIntensity: 1.6,
      hemiSky: 0xa5b4fc,
      hemiGround: 0x17143d,
      groundLow: 0x181542,
      groundMid: 0x4f46e5,
      groundPeak: 0xe0e7ff,
      mountainScale: 155,
      craterStrength: 0.0,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
    elysium_9: {
      gravityFactor: 1.12,
      skyTop: 0x290736,
      skyHorizon: 0xe879f9,
      skyBottom: 0x1f0a42,
      fogColor: 0x63196e,
      fogDensity: 0.0012,
      sunColor: 0xfdf4ff,
      sunIntensity: 1.75,
      hemiSky: 0xf0abfc,
      hemiGround: 0x2e0836,
      groundLow: 0x2c0933,
      groundMid: 0xa21caf,
      groundPeak: 0xf5d0fe,
      mountainScale: 186,
      craterStrength: 0.25,
      rainKind: 'diamond',
      hasAtmosphere: true,
    },
  };

  const presetOptics: Record<string, PlanetaryOpticsSpec> = {
    mercury: { fisheyeStrength: 0, hazeColorHex: '#000000', hazeDensity: 0, heatShimmer: 0.08, chromaticAberration: 0, pulsarStrobeHz: 0, sunExposureBoost: 0.18 },
    moon: { fisheyeStrength: 0, hazeColorHex: '#000000', hazeDensity: 0, heatShimmer: 0, chromaticAberration: 0, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    phobos: { fisheyeStrength: 0, hazeColorHex: '#000000', hazeDensity: 0, heatShimmer: 0, chromaticAberration: 0, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    venus: { fisheyeStrength: 0.28, hazeColorHex: '#eab308', hazeDensity: 0.34, heatShimmer: 0.24, chromaticAberration: 0.12, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    mars: { fisheyeStrength: 0.02, hazeColorHex: '#c2542d', hazeDensity: 0.17, heatShimmer: 0.04, chromaticAberration: 0.04, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    jupiter: { fisheyeStrength: 0.16, hazeColorHex: '#d97706', hazeDensity: 0.24, heatShimmer: 0.14, chromaticAberration: 0.24, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    io: { fisheyeStrength: 0.04, hazeColorHex: '#f59e0b', hazeDensity: 0.12, heatShimmer: 0.42, chromaticAberration: 0.12, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    europa: { fisheyeStrength: 0.02, hazeColorHex: '#7dd3fc', hazeDensity: 0.07, heatShimmer: 0, chromaticAberration: 0.12, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    saturn: { fisheyeStrength: 0.15, hazeColorHex: '#ca8a04', hazeDensity: 0.22, heatShimmer: 0.12, chromaticAberration: 0.22, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    titan: { fisheyeStrength: 0.23, hazeColorHex: '#d97706', hazeDensity: 0.32, heatShimmer: 0.05, chromaticAberration: 0.16, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    uranus: { fisheyeStrength: 0.14, hazeColorHex: '#06b6d4', hazeDensity: 0.2, heatShimmer: 0.08, chromaticAberration: 0.26, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    neptune: { fisheyeStrength: 0.16, hazeColorHex: '#1d4ed8', hazeDensity: 0.22, heatShimmer: 0.12, chromaticAberration: 0.28, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    triton: { fisheyeStrength: 0, hazeColorHex: '#334155', hazeDensity: 0.04, heatShimmer: 0, chromaticAberration: 0.04, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    pluto: { fisheyeStrength: 0, hazeColorHex: '#475569', hazeDensity: 0.03, heatShimmer: 0, chromaticAberration: 0.04, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    valkyrie: { fisheyeStrength: 0.04, hazeColorHex: '#10b981', hazeDensity: 0.08, heatShimmer: 0, chromaticAberration: 0.06, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    pyros: { fisheyeStrength: 0.08, hazeColorHex: '#ea580c', hazeDensity: 0.18, heatShimmer: 0.56, chromaticAberration: 0.18, pulsarStrobeHz: 0, sunExposureBoost: 0.1 },
    cryo_prime: { fisheyeStrength: 0.04, hazeColorHex: '#7dd3fc', hazeDensity: 0.1, heatShimmer: 0.03, chromaticAberration: 0.18, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    kestrel: { fisheyeStrength: 0.14, hazeColorHex: '#6366f1', hazeDensity: 0.19, heatShimmer: 0.1, chromaticAberration: 0.26, pulsarStrobeHz: 0, sunExposureBoost: 0 },
    elysium_9: { fisheyeStrength: 0.06, hazeColorHex: '#d946ef', hazeDensity: 0.11, heatShimmer: 0.04, chromaticAberration: 0.16, pulsarStrobeHz: 0, sunExposureBoost: 0 },
  };

  const preset = base[id] ?? {};
  const col = body.baseColor ? body.baseColor.clone() : new THREE.Color(0x64748b);
  const lowFallback = col.clone().multiplyScalar(0.36).getHex();
  const midFallback = col.getHex();
  const peakFallback = col.clone().lerp(new THREE.Color(0xffffff), 0.62).getHex();
  const rainKind = preset.rainKind ?? (body.kind === 'gas' ? 'diamond' : 'dust');
  const hasAtmosphere = preset.hasAtmosphere ?? true;
  const fallbackOptics: PlanetaryOpticsSpec = presetOptics[id] ?? {
    fisheyeStrength: rainKind === 'acid' || rainKind === 'methane' ? 0.22 : body.kind === 'gas' ? 0.15 : hasAtmosphere ? 0.04 : 0,
    hazeColorHex: `#${col.getHexString()}`,
    hazeDensity: !hasAtmosphere ? 0.02 : rainKind === 'acid' || rainKind === 'methane' ? 0.28 : body.kind === 'gas' ? 0.2 : 0.1,
    heatShimmer: rainKind === 'ash' ? 0.45 : rainKind === 'acid' ? 0.2 : body.kind === 'gas' ? 0.1 : 0,
    chromaticAberration: body.kind === 'gas' ? 0.24 : rainKind === 'snow' ? 0.14 : hasAtmosphere ? 0.08 : 0,
    pulsarStrobeHz: 0,
    sunExposureBoost: 0,
  };

  return {
    bodyId: body.id,
    name: body.name,
    subtitle: body.subtitle,
    gravityFactor: preset.gravityFactor ?? (body.kind === 'gas' ? 1.15 : 0.72),
    skyTop: preset.skyTop ?? 0x0c192c,
    skyHorizon: preset.skyHorizon ?? midFallback,
    skyBottom: preset.skyBottom ?? lowFallback,
    fogColor: preset.fogColor ?? lowFallback,
    fogDensity: preset.fogDensity ?? 0.00105,
    sunColor: preset.sunColor ?? 0xfff5e0,
    sunIntensity: preset.sunIntensity ?? 1.75,
    hemiSky: preset.hemiSky ?? peakFallback,
    hemiGround: preset.hemiGround ?? lowFallback,
    groundLow: preset.groundLow ?? lowFallback,
    groundMid: preset.groundMid ?? midFallback,
    groundPeak: preset.groundPeak ?? peakFallback,
    mountainScale: preset.mountainScale ?? 145,
    craterStrength: preset.craterStrength ?? (body.kind === 'gas' ? 0 : 0.55),
    rainKind,
    hasAtmosphere,
    optics: fallbackOptics,
  };
}

function createCurvedBladeSpireGeometry(): THREE.BufferGeometry {
  // Jagged multi-faceted geological boulder/crag outcrop (grounded silhouette, never thin cones)
  const geo = new THREE.DodecahedronGeometry(2.1, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const shear = Math.max(0, y + 1.2) * 0.42;
    pos.setXYZ(i, x * 1.15 + shear, y * 0.82 + 0.9, z * 0.92);
  }
  geo.computeVertexNormals();
  return geo;
}

function createWindRibbonGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(16.5, 0.34, 10, 1);
  // Subtle horizontal aerodynamic S-curve ribbon lying flat along the wind stream
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const u = x / 16.5 + 0.5;
    const archY = Math.sin(u * Math.PI) * 0.45;
    const swayZ = Math.sin(u * Math.PI * 2.0) * 0.52;
    pos.setXYZ(i, x, pos.getY(i) + archY, pos.getZ(i) + swayZ);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createPlanetaryWorld(scene: THREE.Scene, isSoftwareGl: boolean): PlanetaryWorld {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  let active = false;
  let currentSpec: PlanetarySurfaceSpec | null = null;
  let sourceBody: CosmicBody | null = null;
  let seed = 101;
  let waveCos = 0.84;
  let waveSin = 0.54;
  let windAngle = 0.48;
  let gridRadius = Math.max(4, computeChunkGridRadius(960));

  const chunks = new Map<string, PlanetaryChunk>();
  const spireGeo = createCurvedBladeSpireGeometry();
  const rockGeo = new THREE.DodecahedronGeometry(1.45, 0);
  const propMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.1,
    flatShading: true,
  });

  const terrainMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.12,
      flatShading: false,
    }),
  );

  // =========================================================================
  // 1. PLANETARY SKY DIORAMA: HIGH ZENITH STARFIELD + ECLIPSED BLACK HOLE CORONA
  // =========================================================================
  const skyDioramaGroup = new THREE.Group();
  skyDioramaGroup.visible = false;
  root.add(skyDioramaGroup);

  const starCount = isSoftwareGl ? 320 : 680;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = hash2(i, 11, 77) * Math.PI * 2;
    const phi = Math.acos(0.10 + hash2(i, 23, 91) * 0.89); // Upper hemisphere
    const r = 248;
    starPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    starPos[i * 3 + 1] = Math.cos(phi) * r;
    starPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    const tint = hash2(i, 37, 53);
    const bright = 0.6 + tint * 0.45;
    starCol[i * 3] = bright * (tint > 0.75 ? 1.0 : 0.84);
    starCol[i * 3 + 1] = bright * 0.92;
    starCol[i * 3 + 2] = bright * (tint < 0.25 ? 0.82 : 1.0);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const starMat = new THREE.PointsMaterial({
    size: isSoftwareGl ? 1.9 : 1.5,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  starPoints.renderOrder = -9990;
  skyDioramaGroup.add(starPoints);

  const eclipseUniforms = {
    uTime: { value: 0 },
    uRingColor: { value: new THREE.Color(0xffb84d) },
    uHaloColor: { value: new THREE.Color(0x7dd3fc) },
  };
  const eclipseGeo = new THREE.PlaneGeometry(54, 54);
  const eclipseMat = new THREE.ShaderMaterial({
    uniforms: eclipseUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    fog: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uRingColor;
      uniform vec3 uHaloColor;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        if (r > 1.0) discard;
        float core = 1.0 - smoothstep(0.20, 0.245, r);
        float photonRing = exp(-pow((r - 0.245) * 26.0, 2.0));
        float flareAngle = atan(vUv.y, vUv.x);
        float coronaWave = 0.86 + 0.14 * sin(flareAngle * 5.0 + uTime * 1.4) * cos(flareAngle * 3.0 - uTime * 0.9);
        float outerGlow = exp(-max(0.0, r - 0.22) * 5.4) * coronaWave;
        float innerRingBand = smoothstep(0.06, 0.11, r) * (1.0 - smoothstep(0.11, 0.16, r)) * 0.35;
        vec3 col = mix(uRingColor, vec3(1.0, 0.96, 0.88), clamp(photonRing * 0.85, 0.0, 1.0));
        col += uHaloColor * outerGlow * 0.42;
        col += vec3(0.45, 0.75, 1.0) * innerRingBand;
        col *= (1.0 - core * 0.96);
        float alpha = clamp(core * 0.98 + photonRing * 1.15 + outerGlow * 0.82, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  eclipseMat.depthTest = true;
  const eclipseMesh = new THREE.Mesh(eclipseGeo, eclipseMat);
  eclipseMesh.position.set(14, 140, -214);
  eclipseMesh.frustumCulled = false;
  eclipseMesh.renderOrder = -9985;
  skyDioramaGroup.add(eclipseMesh);

  // Secondary crescent companion planet/moon silhouette in sky
  const companionUniforms = {
    uColor: { value: new THREE.Color(0x8bbad9) },
  };
  const companionGeo = new THREE.PlaneGeometry(34, 34);
  const companionMat = new THREE.ShaderMaterial({
    uniforms: companionUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    fog: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        if (r > 0.72) discard;
        float bodyMask = 1.0 - smoothstep(0.66, 0.72, r);
        float lit = smoothstep(-0.25, 0.55, vUv.x * 0.75 + vUv.y * 0.65);
        vec3 col = mix(vec3(0.03, 0.05, 0.09), uColor, lit * 0.82);
        gl_FragColor = vec4(col, bodyMask * (0.22 + lit * 0.55));
      }
    `,
  });
  companionMat.depthTest = true;
  const companionMesh = new THREE.Mesh(companionGeo, companionMat);
  companionMesh.position.set(-148, 86, -182);
  companionMesh.frustumCulled = false;
  companionMesh.renderOrder = -9986;
  skyDioramaGroup.add(companionMesh);

  // =========================================================================
  // 2. VOLUMETRIC-FEEL DRIFTING VALLEY MIST SHEETS
  // =========================================================================
  const valleyMistUniforms = {
    uTime: { value: 0 },
    uFocusOffset: { value: new THREE.Vector2(0, 0) },
    uMistColor: { value: new THREE.Color(0xbce0ea) },
    uShadowColor: { value: new THREE.Color(0x284e5c) },
    uOpacity: { value: 0.68 },
  };
  const valleyMistGeo = new THREE.PlaneGeometry(1900, 1900, 1, 1);
  valleyMistGeo.rotateX(-Math.PI / 2);
  const valleyMistMat = new THREE.ShaderMaterial({
    uniforms: valleyMistUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: `
      varying vec2 vLocalXZ;
      void main() {
        vLocalXZ = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec2 uFocusOffset;
      uniform vec3 uMistColor;
      uniform vec3 uShadowColor;
      uniform float uOpacity;
      varying vec2 vLocalXZ;

      float h21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float n2d(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
                   mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float mistFbm(vec2 p) {
        float s = 0.0;
        float a = 0.54;
        for (int i = 0; i < 4; i++) {
          s += n2d(p) * a;
          p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.1;
          a *= 0.48;
        }
        return s;
      }
      void main() {
        vec2 wp = (vLocalXZ + uFocusOffset) * 0.0072;
        vec2 drift = vec2(uTime * 0.055, uTime * 0.025);
        float warp = mistFbm(wp * 0.65 - drift * 0.45);
        float m = mistFbm(wp + drift + warp * 0.85);
        float dens = smoothstep(0.24, 0.72, m);
        if (dens < 0.02) discard;
        float distFade = 1.0 - smoothstep(320.0, 920.0, length(vLocalXZ));
        float nearHole = smoothstep(12.0, 52.0, length(vLocalXZ));
        vec3 col = mix(uShadowColor, uMistColor, smoothstep(0.28, 0.78, m));
        float alpha = dens * distFade * (0.28 + 0.72 * nearHole) * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
      }
    `,
  });
  const valleyMistLow = new THREE.Mesh(valleyMistGeo, valleyMistMat);
  valleyMistLow.position.y = 8.0;
  valleyMistLow.frustumCulled = false;
  valleyMistLow.renderOrder = 2;
  root.add(valleyMistLow);

  const valleyMistHigh = new THREE.Mesh(valleyMistGeo, valleyMistMat);
  valleyMistHigh.position.y = 19.5;
  valleyMistHigh.frustumCulled = false;
  valleyMistHigh.renderOrder = 2;
  root.add(valleyMistHigh);

  // =========================================================================
  // 3. VISIBLE SWEEPING ATMOSPHERIC WIND RIBBONS & SKIMMING GUST WISPS
  // =========================================================================
  const WIND_RIBBON_COUNT = isSoftwareGl ? 68 : 132;
  const windRibbonGeo = createWindRibbonGeometry();
  const windRibbonMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0xdcf4ff) },
      uOpacity: { value: 0.44 },
    },
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float along = sin(vUv.x * 3.14159265);
        float core = smoothstep(0.0, 0.45, along) * (1.0 - smoothstep(0.45, 1.0, abs(vUv.y - 0.5) * 2.0));
        float shimmer = 0.65 + 0.35 * sin(vUv.x * 10.0 - uTime * 7.5);
        float a = core * shimmer * uOpacity;
        if (a < 0.015) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const windRibbonMesh = new THREE.InstancedMesh(windRibbonGeo, windRibbonMat, WIND_RIBBON_COUNT);
  windRibbonMesh.frustumCulled = false;
  windRibbonMesh.visible = false;
  root.add(windRibbonMesh);

  const windRibbonData = new Float32Array(WIND_RIBBON_COUNT * 4); // ox, yOff, oz, speed
  for (let i = 0; i < WIND_RIBBON_COUNT; i++) {
    let ox = (Math.random() - 0.5) * 180;
    let oz = (Math.random() - 0.5) * 180;
    if (Math.hypot(ox, oz) < 12) {
      ox += ox >= 0 ? 18 : -18;
    }
    windRibbonData[i * 4] = ox;
    windRibbonData[i * 4 + 1] = 3.0 + Math.random() * 26;
    windRibbonData[i * 4 + 2] = oz;
    windRibbonData[i * 4 + 3] = 28 + Math.random() * 30;
  }

  const WIND_WISP_COUNT = isSoftwareGl ? 32 : 68;
  const windWispGeo = new THREE.PlaneGeometry(18, 6.5);
  const windWispTex = createWindMistTexture();
  const windWispMat = new THREE.MeshBasicMaterial({
    map: windWispTex,
    color: 0xdff4fc,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const windWispMesh = new THREE.InstancedMesh(windWispGeo, windWispMat, WIND_WISP_COUNT);
  windWispMesh.frustumCulled = false;
  windWispMesh.visible = false;
  root.add(windWispMesh);

  const windWispData = new Float32Array(WIND_WISP_COUNT * 4); // ox, yOff, oz, scale
  for (let i = 0; i < WIND_WISP_COUNT; i++) {
    windWispData[i * 4] = (Math.random() - 0.5) * 170;
    windWispData[i * 4 + 1] = 1.8 + Math.random() * 14;
    windWispData[i * 4 + 2] = (Math.random() - 0.5) * 170;
    windWispData[i * 4 + 3] = 0.75 + Math.random() * 1.15;
  }

  // =========================================================================
  // 4. PLANETARY PRECIPITATION (DIAMOND / ACID / ASH / SNOW / DUST)
  // =========================================================================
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

  // Deterministic infinite tiled crater field
  const samplePlanetaryCraterDent = (x: number, z: number, strength: number): number => {
    if (strength <= 0.05) return 0;
    const cell = 220;
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    let totalDent = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const ix = gx + dx;
        const iz = gz + dz;
        if (hash2(ix, iz, seed + 41) < 0.44) continue;
        const cx = (ix + 0.25 + hash2(ix, iz, seed + 43) * 0.5) * cell;
        const cz = (iz + 0.25 + hash2(ix, iz, seed + 47) * 0.5) * cell;
        if (cx * cx + cz * cz < 75 * 75) continue;
        const r = 24 + hash2(ix, iz, seed + 53) * 44;
        const d = Math.hypot(x - cx, z - cz);
        if (d < r * 1.45) {
          const depth = (5.0 + hash2(ix, iz, seed + 59) * 8.5) * strength;
          const u = d / r;
          if (u < 1.0) {
            totalDent -= (1 - u * u) * depth;
          } else {
            const rimU = 1 - (u - 1.0) / 0.45;
            totalDent += rimU * rimU * depth * 0.34;
          }
        }
      }
    }
    return totalDent;
  };

  // Rich sculptural macro landforms: monumental sweeping glacier/rock wave horns, deep misty valleys & terraced crags
  const sampleHeight = (x: number, z: number): number => {
    if (!currentSpec) return 0;
    const mScale = currentSpec.mountainScale;

    // Domain warp bends macro ridge spines into sweeping sweeping arcs (never choppy dunes)
    const warpX = (fbm2(x * 0.0014 + 3.1, z * 0.0014 - 1.7, seed + 3, 3) - 0.5) * 240;
    const warpZ = (fbm2(x * 0.0014 - 4.4, z * 0.0014 + 5.2, seed + 7, 3) - 0.5) * 240;
    const wx = x + warpX;
    const wz = z + warpZ;

    // Primary and secondary diagonal sweeping glacier/mountain wave coordinates
    const u = wx * waveCos + wz * waveSin;
    const v = -wx * waveSin + wz * waveCos;

    const phase = u * 0.0038 + Math.sin(v * 0.0024) * 1.15;
    const frac = phase - Math.floor(phase);
    const wave1 = frac < 0.78
      ? Math.pow(frac / 0.78, 2.35)
      : Math.pow((1.0 - frac) / 0.22, 0.48);

    const phase2 = v * 0.0046 - Math.cos(u * 0.0022) * 0.95;
    const frac2 = phase2 - Math.floor(phase2);
    const wave2 = frac2 < 0.76
      ? Math.pow(frac2 / 0.76, 2.15)
      : Math.pow((1.0 - frac2) / 0.24, 0.52);

    // Macro massif modulation opens wide mist-filled abyssal basins between colossal mountain ranges
    const massifNoise = fbm2(x * 0.00125 + 11.2, z * 0.00125 - 6.8, seed + 13, 3);
    const massifMask = 0.08 + smoothstep01(0.24, 0.72, massifNoise) * 1.42;

    // Secondary jagged crag spine + geological strata shelves
    const crag = ridgedFbm(wx * 0.0046 + 2.3, wz * 0.0046 - 4.1, seed + 19);
    const rawHeight = (Math.max(wave1, wave2 * 0.85) * 0.76 + crag * 0.36) * massifMask;
    const terraceStep = Math.floor(rawHeight * 7.0) / 7.0;
    const terraced = rawHeight * 0.88 + terraceStep * 0.12;

    // Micro rocky surface relief
    const micro = (noise2(x * 0.036, z * 0.036, seed + 31) * 2 - 1) * 2.4;
    let h = terraced * mScale * 1.56 + micro - 12.0;

    // Scenic vista framing near spawn (0, 12): foreground rocky overlook ledge -> misty chasm -> colossal twin alpine peaks framing the corona
    const dLanding = Math.hypot(x, z - 12);
    const dChasm = Math.hypot(x * 0.72, z + 96);
    if (dChasm < 175) {
      const chasmMask = smoothstep01(175, 64, dChasm);
      h = h * (1 - chasmMask * 0.86) + (-6.0 + micro * 0.8) * chasmMask;
    }
    if (dLanding < 38) {
      const ledgeMask = smoothstep01(38, 12, dLanding);
      const ledgeDetail = (noise2(x * 0.055, z * 0.055, seed + 61) - 0.5) * 2.8;
      h = h * (1 - ledgeMask * 0.92) + (15.5 + ledgeDetail) * ledgeMask;
    }
    // Colossal hero twin alpine massifs flanking the central chasm so the eclipsed corona shines above the saddle
    const dLeftPeak = Math.hypot((x + 225) * 0.68, z + 310);
    if (dLeftPeak < 225) {
      const pk = Math.pow(smoothstep01(225, 16, dLeftPeak), 1.45);
      h += pk * mScale * 1.28;
    }
    const dRightPeak = Math.hypot((x - 185) * 0.62 - (z + 295) * 0.34, z + 295);
    if (dRightPeak < 245) {
      const pk = Math.pow(smoothstep01(245, 20, dRightPeak), 1.42);
      h += pk * mScale * 1.42;
    }

    h += samplePlanetaryCraterDent(x, z, currentSpec.craterStrength);
    return h;
  };

  const cLow = new THREE.Color();
  const cMid = new THREE.Color();
  const cPeak = new THREE.Color();
  const cCliff = new THREE.Color();
  const cShadowTint = new THREE.Color(0x041219);
  const workColor = new THREE.Color();
  const strataColor = new THREE.Color();

  const buildChunk = (cx: number, cz: number, isFarRing: boolean): PlanetaryChunk => {
    const key = `${cx},${cz}`;
    const group = new THREE.Group();
    const disposables: THREE.BufferGeometry[] = [];
    const segs = isFarRing ? (isSoftwareGl ? 7 : 10) : isSoftwareGl ? 24 : 38;
    const geo = new THREE.PlaneGeometry(PLANET_CHUNK_SIZE, PLANET_CHUNK_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const centerX = (cx + 0.5) * PLANET_CHUNK_SIZE;
    const centerZ = (cz + 0.5) * PLANET_CHUNK_SIZE;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const mScale = currentSpec?.mountainScale ?? 50;

    const baseHeights = new Float32Array(posAttr.count);
    const leanDirX = waveCos * 0.86 - waveSin * 0.51;
    const leanDirZ = waveSin * 0.86 + waveCos * 0.51;

    // Pass 1: Displace vertices (height + dramatic asymmetrical glacier/wave horn overhang curl)
    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i);
      const lz = posAttr.getZ(i);
      const wx = centerX + lx;
      const wz = centerZ + lz;
      const wy = sampleHeight(wx, wz);
      baseHeights[i] = wy;

      const hNorm = THREE.MathUtils.clamp((wy + 12) / Math.max(40, mScale * 2.2), 0, 1);
      const centerProtect = Math.min(1, Math.hypot(wx, wz - 12) / 56);
      const leanDist = Math.pow(hNorm, 2.3) * 38.0 * centerProtect;
      posAttr.setXYZ(i, lx + leanDirX * leanDist, wy, lz + leanDirZ * leanDist);
    }

    geo.computeVertexNormals();
    const normAttr = geo.attributes.normal as THREE.BufferAttribute;
    const colArr = new Float32Array(posAttr.count * 3);

    const spires: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];
    const rocks: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];

    // Pass 2: Geological slope, rock strata & crevice-contrast vertex shading
    for (let i = 0; i < posAttr.count; i++) {
      const wx = centerX + posAttr.getX(i);
      const wy = baseHeights[i];
      const wz = centerZ + posAttr.getZ(i);
      const ny = THREE.MathUtils.clamp(normAttr.getY(i), 0, 1);

      const hNorm = THREE.MathUtils.clamp((wy + 8) / Math.max(36, mScale * 2.05), 0, 1);
      const steepness = THREE.MathUtils.clamp((1 - ny) * 2.25, 0, 1);

      // Base elevation blend
      if (hNorm < 0.42) {
        workColor.copy(cLow).lerp(cMid, hNorm / 0.42);
      } else {
        workColor.copy(cMid).lerp(cPeak, (hNorm - 0.42) / 0.58);
      }

      // Stratified mineral / glacial veins along slopes
      const strataBand = 0.5 + 0.5 * Math.sin(wy * 0.46 + fbm2(wx * 0.015, wz * 0.015, seed + 71, 2) * 5.0);
      strataColor.copy(cCliff).lerp(cMid, 0.35);
      workColor.lerp(strataColor, steepness * 0.38 * strataBand);

      // Darken sheer cliff overhangs & low valleys for rich dramatic lighting depth
      workColor.lerp(cCliff, steepness * 0.58);
      if (hNorm < 0.16) {
        workColor.lerp(cShadowTint, (0.16 - hNorm) * 1.8);
      }
      // Subtle sunlit frost/highlight on high windswept ridges
      if (hNorm > 0.65 && ny > 0.52) {
        workColor.lerp(cPeak, (hNorm - 0.65) * 1.1);
      }

      colArr[i * 3] = workColor.r;
      colArr[i * 3 + 1] = workColor.g;
      colArr[i * 3 + 2] = workColor.b;

      if (!isFarRing && i % 23 === 0) {
        const hVal = hash2(Math.round(wx), Math.round(wz), seed + 99);
        const keepClearPad = Math.hypot(wx, wz - 12) < 16;
        if (!keepClearPad) {
          if (hVal > 0.68 && (hNorm > 0.24 || steepness > 0.28)) {
            spires.push({
              x: wx,
              y: wy - 0.65,
              z: wz,
              s: 0.55 + hVal * 0.65,
              rot: windAngle + (hVal - 0.5) * 0.55,
              tint: hNorm,
            });
          } else if (hVal > 0.30 && hVal < 0.48) {
            rocks.push({
              x: wx,
              y: wy - 0.45,
              z: wz,
              s: 0.75 + hVal * 1.45,
              rot: hVal * Math.PI * 2,
              tint: hNorm,
            });
          }
        }
      }
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    disposables.push(geo);

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.position.set(centerX, 0, centerZ);
    mesh.receiveShadow = true;
    group.add(mesh);

    const dum = new THREE.Object3D();
    const instColor = new THREE.Color();
    if (spires.length > 0) {
      const spireInst = new THREE.InstancedMesh(spireGeo, propMat, spires.length);
      for (let i = 0; i < spires.length; i++) {
        const sp = spires[i];
        dum.position.set(sp.x, sp.y, sp.z);
        dum.rotation.set(0.18 * Math.sin(sp.rot), sp.rot, -0.22);
        dum.scale.set(sp.s * 1.35, sp.s * 0.85, sp.s * 1.15);
        dum.updateMatrix();
        spireInst.setMatrixAt(i, dum.matrix);
        instColor.copy(cCliff).lerp(cPeak, 0.22 + sp.tint * 0.5);
        spireInst.setColorAt(i, instColor);
      }
      spireInst.instanceMatrix.needsUpdate = true;
      if (spireInst.instanceColor) spireInst.instanceColor.needsUpdate = true;
      group.add(spireInst);
    }

    if (rocks.length > 0) {
      const rockInst = new THREE.InstancedMesh(rockGeo, propMat, rocks.length);
      for (let i = 0; i < rocks.length; i++) {
        const r = rocks[i];
        dum.position.set(r.x, r.y, r.z);
        dum.rotation.set(r.rot, r.rot * 0.7, 0);
        dum.scale.set(r.s * 1.35, r.s * 0.72, r.s * 1.1);
        dum.updateMatrix();
        rockInst.setMatrixAt(i, dum.matrix);
        instColor.copy(cCliff).lerp(cMid, 0.25 + r.tint * 0.45);
        rockInst.setColorAt(i, instColor);
      }
      rockInst.instanceMatrix.needsUpdate = true;
      if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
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
    gridRadius = Math.max(4, computeChunkGridRadius(dist));
  };

  const enterPlanet = (body: CosmicBody, daylightFactor = 1.0): PlanetarySurfaceSpec => {
    clearChunks();
    sourceBody = body;
    const rawSpec = buildPlanetarySpec(body);
    const day = THREE.MathUtils.clamp(daylightFactor, 0, 1);
    const nightCol = new THREE.Color(0x020308);
    const duskCol = new THREE.Color(0x090f1e);
    const skyTopCol = new THREE.Color(rawSpec.skyTop).lerp(nightCol, 1 - day);
    const skyHorCol = new THREE.Color(rawSpec.skyHorizon)
      .lerp(duskCol, (1 - day) * 0.65)
      .lerp(nightCol, Math.pow(1 - day, 1.8) * 0.92);
    const skyBotCol = new THREE.Color(rawSpec.skyBottom).lerp(nightCol, 1 - day);
    const fogCol = new THREE.Color(rawSpec.fogColor)
      .lerp(duskCol, (1 - day) * 0.6)
      .lerp(nightCol, Math.pow(1 - day, 1.8) * 0.92);
    const hemiSkyCol = new THREE.Color(rawSpec.hemiSky).lerp(new THREE.Color(0x090d1a), 1 - day);
    const hemiGndCol = new THREE.Color(rawSpec.hemiGround).lerp(nightCol, 1 - day);

    currentSpec = {
      ...rawSpec,
      skyTop: skyTopCol.getHex(),
      skyHorizon: skyHorCol.getHex(),
      skyBottom: skyBotCol.getHex(),
      fogColor: fogCol.getHex(),
      sunIntensity: 0.02 + rawSpec.sunIntensity * Math.pow(day, 1.15),
      hemiSky: hemiSkyCol.getHex(),
      hemiGround: hemiGndCol.getHex(),
      daylightFactor: day,
    };

    seed = hashStr(body.id);
    const waveAngle = 0.42 + (((seed % 180) / 180) - 0.5) * 0.72;
    waveCos = Math.cos(waveAngle);
    waveSin = Math.sin(waveAngle);
    windAngle = waveAngle + 0.35;

    cLow.setHex(currentSpec.groundLow);
    cMid.setHex(currentSpec.groundMid);
    cPeak.setHex(currentSpec.groundPeak);
    cCliff.copy(cLow).multiplyScalar(0.62).lerp(new THREE.Color(0x092430), 0.35);

    propMat.color.setHex(0xffffff);
    propMat.roughness = currentSpec.rainKind === 'diamond' || currentSpec.bodyId === 'europa' || currentSpec.bodyId === 'cryo_prime' ? 0.42 : 0.78;

    // Sky diorama configuration (bright overhead starfield when landing on night side)
    skyDioramaGroup.visible = true;
    const isWarmWorld = currentSpec.rainKind === 'ash' || currentSpec.rainKind === 'dust' || currentSpec.rainKind === 'acid' || currentSpec.rainKind === 'methane';
    eclipseUniforms.uRingColor.value.setHex(isWarmWorld ? 0xffb347 : 0xffc66d);
    eclipseUniforms.uHaloColor.value.setHex(currentSpec.skyHorizon);
    companionUniforms.uColor.value.setHex(currentSpec.skyHorizon).lerp(cPeak, 0.35).multiplyScalar(0.2 + 0.8 * day);
    companionMesh.visible = currentSpec.bodyId !== 'sun';
    const baseStarAlpha = currentSpec.hasAtmosphere ? 0.78 : 0.95;
    starMat.opacity = Math.min(1.0, baseStarAlpha + (1 - day) * 0.25);

    // Valley mist sheet configuration (dims gracefully with surface daylight)
    const mistActive = currentSpec.hasAtmosphere || currentSpec.rainKind === 'snow' || currentSpec.rainKind === 'ash';
    valleyMistLow.visible = mistActive;
    valleyMistHigh.visible = mistActive && currentSpec.mountainScale >= 38;
    const mistScale = 0.08 + 0.92 * day;
    valleyMistUniforms.uMistColor.value.setHex(currentSpec.skyHorizon).lerp(cPeak, 0.42).multiplyScalar(mistScale);
    valleyMistUniforms.uShadowColor.value.copy(cCliff).lerp(new THREE.Color(currentSpec.skyTop), 0.35).multiplyScalar(mistScale);
    valleyMistUniforms.uOpacity.value = (currentSpec.hasAtmosphere ? 0.68 : 0.32) * (0.28 + 0.72 * day);

    // Visible Atmospheric Wind Ribbons & Skimming Gust Wisps
    const windActive = currentSpec.hasAtmosphere || currentSpec.rainKind !== 'none';
    windRibbonMesh.visible = windActive;
    windWispMesh.visible = windActive;
    windRibbonMat.uniforms.uColor.value.setHex(currentSpec.skyHorizon).lerp(cPeak, 0.58).multiplyScalar(0.16 + 0.84 * day);
    windRibbonMat.uniforms.uOpacity.value = (currentSpec.hasAtmosphere ? 0.46 : 0.28) * (0.28 + 0.72 * day);
    windWispMat.color.setHex(currentSpec.skyHorizon).lerp(cPeak, 0.45).multiplyScalar(0.16 + 0.84 * day);
    windWispMat.opacity = (currentSpec.hasAtmosphere ? 0.38 : 0.22) * (0.28 + 0.72 * day);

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

    terrainMat.roughness = currentSpec.rainKind === 'diamond' || currentSpec.bodyId === 'europa' || currentSpec.bodyId === 'cryo_prime' ? 0.42 : 0.82;
    terrainMat.metalness = currentSpec.rainKind === 'diamond' ? 0.22 : 0.1;

    active = true;
    root.visible = true;
    streamChunksAround(0, 0);
    return currentSpec;
  };

  const exitPlanet = () => {
    active = false;
    root.visible = false;
    precipMesh.visible = false;
    windRibbonMesh.visible = false;
    windWispMesh.visible = false;
    skyDioramaGroup.visible = false;
    valleyMistLow.visible = false;
    valleyMistHigh.visible = false;
    currentSpec = null;
    clearChunks();
  };

  const dummy = new THREE.Object3D();
  const update = (dt: number, elapsed: number, px: number, py: number, pz: number) => {
    if (!active || !currentSpec) return;

    streamChunksAround(px, pz);

    // Keep sky dome & eclipsed singularity corona anchored to observer
    skyDioramaGroup.position.set(px, py, pz);
    eclipseUniforms.uTime.value = elapsed;
    eclipseMesh.lookAt(px, py, pz);
    companionMesh.lookAt(px, py, pz);

    // Update low-lying valley mist sheets
    if (valleyMistLow.visible) {
      valleyMistLow.position.set(px, 14.0 + Math.sin(elapsed * 0.28) * 1.6, pz);
      valleyMistHigh.position.set(px, 46.0 + Math.cos(elapsed * 0.22) * 2.4, pz);
      valleyMistUniforms.uTime.value = elapsed;
      valleyMistUniforms.uFocusOffset.value.set(px, pz);
    }

    // Animate sweeping visible wind ribbons & skimming ground wisps
    const gustStrength = (currentSpec.hasAtmosphere ? 1.0 : 0.55) * (0.78 + 0.35 * Math.sin(elapsed * 0.42));
    const dirX = Math.cos(windAngle);
    const dirZ = Math.sin(windAngle);

    if (windRibbonMesh.visible) {
      windRibbonMat.uniforms.uTime.value = elapsed;
      for (let i = 0; i < WIND_RIBBON_COUNT; i++) {
        const idx4 = i * 4;
        const spd = windRibbonData[idx4 + 3] * gustStrength;
        const swirl = Math.sin(elapsed * 1.2 + i * 0.41) * 4.5;
        let ox = windRibbonData[idx4] + (dirX * spd - dirZ * swirl) * dt;
        let oz = windRibbonData[idx4 + 2] + (dirZ * spd + dirX * swirl) * dt;
        if (ox > 90) ox -= 180;
        else if (ox < -90) ox += 180;
        if (oz > 90) oz -= 180;
        else if (oz < -90) oz += 180;
        if (Math.hypot(ox, oz) < 10) {
          ox += dirX * 14;
          oz += dirZ * 14;
        }
        windRibbonData[idx4] = ox;
        windRibbonData[idx4 + 2] = oz;

        const yBase = Math.max(6, py - 6) + windRibbonData[idx4 + 1] + Math.sin(elapsed * 2.2 + i) * 1.2;
        dummy.position.set(px + ox, yBase, pz + oz);
        dummy.rotation.set(0.08 * Math.sin(i), -windAngle, 0.06 * Math.cos(elapsed + i));
        const lenScale = 0.82 + gustStrength * 0.65;
        dummy.scale.set(lenScale, 1, 1);
        dummy.updateMatrix();
        windRibbonMesh.setMatrixAt(i, dummy.matrix);
      }
      windRibbonMesh.instanceMatrix.needsUpdate = true;
    }

    if (windWispMesh.visible) {
      for (let i = 0; i < WIND_WISP_COUNT; i++) {
        const idx4 = i * 4;
        const wSpd = (14 + (i % 7) * 2.8) * gustStrength;
        let ox = windWispData[idx4] + dirX * wSpd * dt;
        let oz = windWispData[idx4 + 2] + dirZ * wSpd * dt;
        if (ox > 85) ox -= 170;
        else if (ox < -85) ox += 170;
        if (oz > 85) oz -= 170;
        else if (oz < -85) oz += 170;
        windWispData[idx4] = ox;
        windWispData[idx4 + 2] = oz;

        const wx = px + ox;
        const wz = pz + oz;
        const sc = windWispData[idx4 + 3];
        dummy.position.set(wx, Math.max(3.5, py - 4) + windWispData[idx4 + 1], wz);
        dummy.rotation.set(0, -windAngle + Math.PI / 2, 0);
        dummy.scale.set(sc * 1.35, sc * 0.65, 1);
        dummy.updateMatrix();
        windWispMesh.setMatrixAt(i, dummy.matrix);
      }
      windWispMesh.instanceMatrix.needsUpdate = true;
    }

    if (!precipMesh.visible) return;

    const isDiamond = currentSpec.rainKind === 'diamond';
    const isSnow = currentSpec.rainKind === 'snow' || currentSpec.rainKind === 'dust';
    const windX = (isDiamond ? 12.5 : isSnow ? 7.8 : 9.2) * dirX;
    const windZ = (isDiamond ? 12.5 : isSnow ? 7.8 : 9.2) * dirZ;
    const fallMult = isDiamond ? 1.5 : isSnow ? 0.42 : 1.0;

    for (let i = 0; i < PRECIP_COUNT; i++) {
      let ox = precipOffsets[i * 4] + windX * dt;
      let oy = precipOffsets[i * 4 + 1] - precipOffsets[i * 4 + 3] * fallMult * dt;
      let oz = precipOffsets[i * 4 + 2] + windZ * dt;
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
        dummy.rotation.set(0.28, -windAngle, -0.24);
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
      starGeo.dispose();
      starMat.dispose();
      eclipseGeo.dispose();
      eclipseMat.dispose();
      companionGeo.dispose();
      companionMat.dispose();
      valleyMistGeo.dispose();
      valleyMistMat.dispose();
      windRibbonGeo.dispose();
      windRibbonMat.dispose();
      windWispGeo.dispose();
      windWispMat.dispose();
      windWispTex.dispose();
    },
  };
}

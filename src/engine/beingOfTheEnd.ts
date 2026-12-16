import * as THREE from 'three';
import { BossHudInfo, DifficultyMode } from '../game/types';
import {
  BEING_HAND_SIZE,
  BEING_MAX_HP_NORMAL,
  computeBeingMaxHp,
} from '../game/endgame';

/**
 * The Edge of the Universe and its sovereign, THE BEING OF THE END.
 *
 * Self-contained: the normal cosmic sandbox knows nothing about the endgame.
 * The engine owns the player, input and phase flow; this module owns the
 * colossal rig, throne, attack patterns, boss health, the multi-stage defeat
 * and the final "Mega Cel holding the universe" ascension tableau.
 *
 * Visual language
 *   - body / robe / veil / throne / Mega Cel all run custom ShaderMaterials
 *     (animated nebulae, energy veins, fresnel rim, emissive pulse) instead of
 *     flat MeshStandardMaterial.
 *   - every joint is wrapped in additive halo sprites, breathing rings and
 *     orbiting motes so the rig reads as a luminous celestial entity.
 *   - the rift behind the throne is a layered additive backdrop with light
 *     rays, a nebula wash and two counter-rotating bands.
 *
 * HDR: glow materials use linear-space colours above 1.0 so the engine's
 * UnrealBloomPass (threshold 1.34) blooms the hot cores. Without bloom the
 * values simply clamp to white, which still reads correctly.
 */

export const EDGE_OF_UNIVERSE_POS = new THREE.Vector3(0, 0, -198000);
export const EDGE_ARENA_RADIUS = 26000;
const MEGA_CEL_OFFSET = new THREE.Vector3(0, 0, -24000);

/** The Being's local rest transform inside the arena. */
const BEING_ORIGIN = new THREE.Vector3(0, 120, 10);
/** Arena-local position of the chest core (being origin + local chest). */
const CORE_LOCAL = new THREE.Vector3(0, 226, 34);

/** Attack timing constants, in seconds from the start of the pattern. */
const SLAM_IMPACT = 1.35;
const BH_THROW = 1.7;
const WAVE_START = 1.25;
const BEAM_FIRE = 1.7;
const BEAM_STOP = 2.75;
const CRASH_LAUNCH = 1.55;

type AttackKind =
  | 'planet_barrage'
  | 'blackhole'
  | 'hand_slam'
  | 'gravity_wave'
  | 'rift_beam'
  | 'world_crash';

interface BeingProjectile {
  group: THREE.Group;
  kind: 'blackhole' | 'planet' | 'captive';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  life: number;
  spin: number;
  damage: number;
  speed: number;
  orbit: number;
  ring: THREE.Mesh;
  halo: THREE.Sprite;
  trail: THREE.Line;
  trailArr: Float32Array;
  trailGeo: THREE.BufferGeometry;
}

interface GravityWave {
  group: THREE.Group;
  matA: THREE.MeshBasicMaterial;
  matB: THREE.MeshBasicMaterial;
  matShell: THREE.MeshBasicMaterial;
  radius: number;
  previous: number;
  max: number;
  life: number;
  damage: number;
  hitDone: boolean;
}

interface RingFx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  life: number;
  from: number;
  to: number;
  opacity: number;
  prevRadius: number;
  damage: number;
  yTol: number;
  hitDone: boolean;
}

interface SpritePulse {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  life: number;
  from: number;
  to: number;
  opacity: number;
  spin: number;
}

interface ParticleBurst {
  points: THREE.Points;
  mat: THREE.PointsMaterial;
  geo: THREE.BufferGeometry;
  pos: Float32Array;
  vel: Float32Array;
  age: number;
  life: number;
  drag: number;
}

interface RiftBeamState {
  group: THREE.Group;
  glow: THREE.Mesh;
  core: THREE.Mesh;
  ring: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  target: THREE.Vector3;
  age: number;
  hit: boolean;
}

interface AttackState {
  kind: AttackKind;
  age: number;
  duration: number;
  events: number;
  target: THREE.Vector3;
  targets: THREE.Vector3[];
  hitDone: boolean;
  side: 1 | -1;
  /** Damage resolved by a scripted impact (hand slam) and consumed by update(). */
  pendingDamage: number;
}

interface ThroneShard {
  mesh: THREE.Mesh;
  home: THREE.Vector3;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
}

export interface BeingUpdateResult {
  playerDamage: number;
  gameOver: boolean;
  message?: string;
}

export interface BeingOfTheEnd {
  root: THREE.Group;
  setVisible: (visible: boolean) => void;
  startFight: (difficulty: DifficultyMode) => void;
  endFight: () => void;
  isFighting: () => boolean;
  applyDamage: (amount: number) => { killed: boolean; hp: number; maxHp: number };
  update: (dt: number, elapsed: number, playerPos: THREE.Vector3) => BeingUpdateResult;
  getBossHud: () => BossHudInfo | null;
  getPlayerSpawn: () => THREE.Vector3;
  getArenaCenter: () => THREE.Vector3;
  getAimPoint: () => THREE.Vector3;
  raycast: (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => number | null;
  /** Destroy every non-blackhole world projectile crossed by a beam ray. */
  damageProjectilesAlongRay: (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    radius: number,
  ) => number;
  /** Destroy planet/captive projectiles inside a world-space impact radius. */
  damageProjectilesNear: (point: THREE.Vector3, radius: number) => number;
  startAscension: () => void;
  updateAscension: (progress: number, dt: number, elapsed: number) => void;
  applyAscensionCamera: (camera: THREE.PerspectiveCamera, progress: number) => void;
  endAscension: () => void;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Colour + material helpers
// ---------------------------------------------------------------------------

/** Linear-space HDR colour. Boost > ~1.4 crosses the bloom threshold. */
function hdrColor(hex: number, boost = 1): THREE.Color {
  return new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace).multiplyScalar(boost);
}

function glowSprite(
  tex: THREE.Texture,
  hex: number,
  opacity: number,
  boost = 1.8,
): THREE.Sprite {
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: tex,
      color: hdrColor(hex, boost),
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  sprite.material.fog = false;
  return sprite;
}

function additiveBasic(hex: number, opacity: number, boost = 1.6): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: hdrColor(hex, boost),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}

// ---------------------------------------------------------------------------
// Celestial ShaderMaterial (animated nebula + energy veins + fresnel rim)
// ---------------------------------------------------------------------------

const CELESTIAL_VERT = /* glsl */ `
varying vec3 vLocalPos;
varying vec3 vViewNormal;
varying vec3 vViewDir;
varying vec2 vUv;

void main() {
  vLocalPos = position;
  vUv = uv * 1.0;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
`;

function buildCelestialFragment(octaves: number): string {
  return /* glsl */ `
#define OCT ${octaves}
uniform float uTime;
uniform float uPulse;
uniform float uHit;
uniform float uRage;
uniform float uCrack;
uniform float uDissolve;
uniform float uAlpha;
uniform float uNoiseScale;
uniform float uVeinFreq;
uniform float uFlow;
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uHot;
uniform vec3 uRim;

varying vec3 vLocalPos;
varying vec3 vViewNormal;
varying vec3 vViewDir;
varying vec2 vUv;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}

float fbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.62;
  for (int i = 0; i < OCT; i++) {
    sum += amp * vnoise(p);
    p *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

void main() {
  float t = uTime;
  vec3 p = vLocalPos * uNoiseScale;
  float neb = fbm(p + vec3(0.0, t * 0.05 * uFlow, t * 0.032));
  float neb2 = fbm(p * 2.3 + vec3(t * 0.085, -t * 0.045, t * 0.02));
  float rim = pow(1.0 - clamp(dot(normalize(vViewNormal), normalize(vViewDir)), 0.0, 1.0), 2.1);

  float wA = sin(vLocalPos.x * uVeinFreq * 0.35) * 2.6;
  float wB = sin(vLocalPos.z * uVeinFreq * 0.45 - t * 0.7) * 2.1;
  float veinA = sin(vLocalPos.y * uVeinFreq - t * 1.15 + wA + wB);
  float veinB = sin(vLocalPos.x * uVeinFreq * 0.74 + t * 0.82 + vLocalPos.z * uVeinFreq * 0.25 + neb2 * 4.0);
  float veins = smoothstep(0.62, 1.0, abs(veinA * 0.62 + veinB * 0.38));

  vec3 col = mix(uDeep, uMid, clamp(neb * 1.35, 0.0, 1.0));
  col = mix(col, uHot, clamp(neb2 * 0.5 + veins * (0.28 + uPulse * 0.4), 0.0, 1.0) * 0.6);
  col += uRim * rim * (0.75 + uRage * 0.7 + uHit * 1.1 + uPulse * 0.35);
  col += uHot * veins * (0.3 + uRage * 0.7 + uHit * 0.9 + uPulse * 0.5);

  float ang = atan(vLocalPos.x, vLocalPos.z);
  float cracks = smoothstep(0.82, 1.0, abs(sin(ang * 5.0 + vLocalPos.y * uVeinFreq * 0.06 + t * 0.14)));
  cracks *= smoothstep(-30.0, 40.0, vLocalPos.y) * uCrack;
  col += vec3(2.4, 2.0, 1.4) * cracks;

  float alpha = uAlpha * (1.0 - clamp(uDissolve, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;
}

interface CelestialUniforms {
  uTime: { value: number };
  uPulse: { value: number };
  uHit: { value: number };
  uRage: { value: number };
  uCrack: { value: number };
  uDissolve: { value: number };
}

function makeCelestialUniforms(): CelestialUniforms {
  return {
    uTime: { value: 0 },
    uPulse: { value: 0.5 },
    uHit: { value: 0 },
    uRage: { value: 0 },
    uCrack: { value: 0 },
    uDissolve: { value: 0 },
  };
}

interface CelestialPalette {
  deep: number;
  mid: number;
  hot: number;
  rim: number;
  alpha?: number;
  noiseScale?: number;
  veinFreq?: number;
  flow?: number;
  octaves: number;
  side?: THREE.Side;
  transparent?: boolean;
  depthWrite?: boolean;
  additive?: boolean;
  boost?: number;
}

function makeCelestialMaterial(
  shared: CelestialUniforms,
  palette: CelestialPalette,
): THREE.ShaderMaterial {
  const boost = palette.boost ?? 1;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uPulse: shared.uPulse,
      uHit: shared.uHit,
      uRage: shared.uRage,
      uCrack: shared.uCrack,
      uDissolve: shared.uDissolve,
      uAlpha: { value: palette.alpha ?? 1 },
      uNoiseScale: { value: palette.noiseScale ?? 0.02 },
      uVeinFreq: { value: palette.veinFreq ?? 0.18 },
      uFlow: { value: palette.flow ?? 1 },
      uDeep: { value: hdrColor(palette.deep, boost) },
      uMid: { value: hdrColor(palette.mid, boost) },
      uHot: { value: hdrColor(palette.hot, boost) },
      uRim: { value: hdrColor(palette.rim, boost) },
    },
    vertexShader: CELESTIAL_VERT,
    fragmentShader: buildCelestialFragment(palette.octaves),
    transparent: palette.transparent ?? false,
    depthWrite: palette.depthWrite ?? true,
    side: palette.side ?? THREE.FrontSide,
    blending: palette.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: false,
  });
}

const ORB_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform float uOpacity;
uniform vec3 uTint;

varying vec3 vLocalPos;
varying vec3 vViewNormal;
varying vec3 vViewDir;
varying vec2 vUv;

void main() {
  float ang = uTime * 0.055;
  vec2 c = vUv - 0.5;
  vec2 uv = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * c + 0.5;
  uv = clamp(uv, 0.001, 0.999);
  vec3 galaxy = texture2D(uMap, uv).rgb;
  float swirl = sin(uv.y * 22.0 + uTime * 0.55) * 0.5 + 0.5;
  float band = smoothstep(0.15, 0.85, abs(uv.x - 0.5) * 2.0);
  vec3 col = galaxy * (1.15 + swirl * 0.45);
  col += uTint * band * 0.18;
  float rim = pow(1.0 - abs(dot(normalize(vViewNormal), normalize(vViewDir))), 2.0);
  col += vec3(1.35, 1.05, 0.62) * rim * 0.9;
  col += vec3(0.55, 0.32, 1.0) * pow(rim, 0.45) * 0.32;
  gl_FragColor = vec4(col, uOpacity);
}
`;

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

function createGlowTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.28, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Thin soft ring, used for the camera-facing "wave aura" pulses. */
function createHaloRingTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const g = ctx.createRadialGradient(cx, cx, size * 0.2, cx, cx, size * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.58, 'rgba(255,255,255,0)');
  g.addColorStop(0.68, 'rgba(255,240,214,0.55)');
  g.addColorStop(0.76, 'rgba(255,255,255,1)');
  g.addColorStop(0.84, 'rgba(226,180,255,0.5)');
  g.addColorStop(1, 'rgba(120,40,180,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Anamorphic streak used for the final lens flare. */
function createStreakTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  const core = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h * 0.5);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.25, 'rgba(255,246,224,0.9)');
  core.addColorStop(0.6, 'rgba(255,196,140,0.28)');
  core.addColorStop(1, 'rgba(160,60,200,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, w, h);
  const bar = ctx.createLinearGradient(0, 0, w, 0);
  bar.addColorStop(0, 'rgba(255,255,255,0)');
  bar.addColorStop(0.18, 'rgba(200,190,255,0.28)');
  bar.addColorStop(0.5, 'rgba(255,255,255,0.95)');
  bar.addColorStop(0.82, 'rgba(200,190,255,0.28)');
  bar.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = bar;
  ctx.fillRect(0, h * 0.42, w, h * 0.16);
  const spine = ctx.createLinearGradient(0, 0, 0, h);
  spine.addColorStop(0, 'rgba(255,255,255,0)');
  spine.addColorStop(0.5, 'rgba(255,255,255,0.8)');
  spine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = spine;
  ctx.fillRect(w / 2 - 3, 0, 6, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Radial god-rays sheet for the Mega Cel / rift. */
function createRayTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  const cx = size / 2;
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2 + Math.random() * 0.05;
    const len = size * (0.24 + Math.random() * 0.24);
    const width = 1.2 + Math.random() * 4.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * size * 0.03, cx + Math.sin(a) * size * 0.03);
    ctx.lineTo(
      cx + Math.cos(a - 0.02) * len,
      cx + Math.sin(a - 0.02) * len,
    );
    ctx.lineTo(
      cx + Math.cos(a + 0.02) * len,
      cx + Math.sin(a + 0.02) * len,
    );
    ctx.closePath();
    const alpha = 0.05 + Math.random() * 0.16;
    ctx.fillStyle = `rgba(255,${230 + Math.floor(Math.random() * 25)},${190 + Math.floor(Math.random() * 60)},${alpha})`;
    ctx.lineWidth = width;
    ctx.fill();
  }
  const fade = ctx.createRadialGradient(cx, cx, size * 0.1, cx, cx, size * 0.5);
  fade.addColorStop(0, 'rgba(255,255,255,0.22)');
  fade.addColorStop(0.55, 'rgba(255,230,190,0.06)');
  fade.addColorStop(1, 'rgba(80,20,160,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Four-point star mote for Points clouds. */
function createMoteTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,248,228,0.85)');
  g.addColorStop(0.55, 'rgba(210,170,255,0.22)');
  g.addColorStop(1, 'rgba(120,60,200,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(2, size / 2);
  ctx.lineTo(size - 2, size / 2);
  ctx.moveTo(size / 2, 2);
  ctx.lineTo(size / 2, size - 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGalaxyTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;

  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.12, 'rgba(255,246,220,0.98)');
  core.addColorStop(0.34, 'rgba(255,194,120,0.55)');
  core.addColorStop(0.7, 'rgba(168,85,247,0.2)');
  core.addColorStop(1, 'rgba(40,12,80,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  ctx.globalCompositeOperation = 'lighter';
  const arms = 4;
  for (let i = 0; i < 4200; i++) {
    const arm = i % arms;
    const t = Math.pow(Math.random(), 0.6);
    const radius = 10 + t * size * 0.47;
    const angle = (arm / arms) * Math.PI * 2 + t * 6.2 + (Math.random() - 0.5) * 0.5;
    const x = cx + Math.cos(angle) * radius + (Math.random() - 0.5) * 14;
    const y = cy + Math.sin(angle) * radius * 0.74 + (Math.random() - 0.5) * 14;
    const tint = Math.random();
    const r = tint > 0.72 ? 255 : tint > 0.36 ? 198 : 148;
    const gch = tint > 0.72 ? 240 : tint > 0.36 ? 176 : 130;
    const b = tint > 0.72 ? 206 : 255;
    const alpha = 0.12 + Math.random() * 0.74;
    ctx.fillStyle = `rgba(${r},${gch},${b},${alpha})`;
    const s = Math.random() < 0.07 ? 2.6 : 0.8 + Math.random() * 1.1;
    ctx.fillRect(x, y, s, s);
  }

  const dust = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
  dust.addColorStop(0, 'rgba(255,232,196,0.18)');
  dust.addColorStop(0.45, 'rgba(150,96,255,0.1)');
  dust.addColorStop(1, 'rgba(20,5,45,0)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createNebulaWashTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 30 + Math.random() * 130;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const hue = Math.random();
    g.addColorStop(0, hue > 0.6 ? 'rgba(120,90,255,0.14)' : 'rgba(255,150,90,0.1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createPlanetProjectileTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#fef3c7');
  grad.addColorStop(0.25, '#e07a3c');
  grad.addColorStop(0.5, '#8b3a2f');
  grad.addColorStop(0.76, '#3b1f2e');
  grad.addColorStop(1, '#120a1a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255,${140 + (i % 5) * 18},70,0.08)`;
    ctx.fillRect(0, (i * 6.3) % size, size, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRuneTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(255,214,150,0.9)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, size - 20, size - 20);
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const x = size / 2 + Math.cos(a) * 32;
    const y = size / 2 + Math.sin(a) * 32;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 12, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

export function createBeingOfTheEnd(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): BeingOfTheEnd {
  const root = new THREE.Group();
  root.name = 'edge_of_the_universe_root';
  root.visible = false;
  scene.add(root);

  const ownedTextures: THREE.Texture[] = [
    createGlowTexture('rgba(255,255,255,1)', 'rgba(255,204,138,0.45)', 'rgba(120,40,180,0)'),
    createHaloRingTexture(),
    createStreakTexture(),
    createRayTexture(),
    createMoteTexture(),
    createGalaxyTexture(),
    createNebulaWashTexture(),
    createPlanetProjectileTexture(),
    createRuneTexture(),
  ];
  const [glowTex, haloRingTex, streakTex, rayTex, moteTex, galaxyTex, nebulaTex, planetTex, runeTex] =
    ownedTextures;

  const octaves = isSoftwareGl ? 2 : 3;

  const shared = makeCelestialUniforms();
  const megaUniforms = makeCelestialUniforms();

  const bodyMat = makeCelestialMaterial(shared, {
    deep: 0x04030a,
    mid: 0x1a0a34,
    hot: 0x8b5cf6,
    rim: 0xffcf8a,
    noiseScale: 0.055,
    veinFreq: 0.5,
    octaves,
  });
  const robeMat = makeCelestialMaterial(shared, {
    deep: 0x06020e,
    mid: 0x2b0f58,
    hot: 0xb06bff,
    rim: 0x7dd3fc,
    alpha: 0.93,
    noiseScale: 0.034,
    veinFreq: 0.34,
    flow: 1.7,
    octaves,
    transparent: true,
    side: THREE.DoubleSide,
  });
  const veilMat = makeCelestialMaterial(shared, {
    deep: 0x000000,
    mid: 0x3b0f7a,
    hot: 0xd8b4fe,
    rim: 0xffe0a8,
    alpha: 0.16,
    noiseScale: 0.02,
    veinFreq: 0.18,
    flow: 2.4,
    octaves: 2,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    additive: true,
  });
  const throneMat = makeCelestialMaterial(shared, {
    deep: 0x020107,
    mid: 0x150a2e,
    hot: 0x6d28d9,
    rim: 0xd8b4fe,
    noiseScale: 0.006,
    veinFreq: 0.05,
    flow: 0.6,
    octaves: 2,
  });

  const goldMat = new THREE.MeshBasicMaterial({ color: hdrColor(0xffd39a, 1.7), fog: false });
  const eyeMat = new THREE.MeshBasicMaterial({ color: hdrColor(0xfff7e2, 2.6), fog: false });
  const hotWhiteMat = new THREE.MeshBasicMaterial({ color: hdrColor(0xffffff, 3.2), fog: false });
  const runeMat = new THREE.MeshBasicMaterial({
    map: runeTex,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });

  const arena = new THREE.Group();
  arena.position.copy(EDGE_OF_UNIVERSE_POS);
  root.add(arena);

  const addBox = (
    parent: THREE.Object3D,
    size: [number, number, number],
    pos: [number, number, number],
    mat: THREE.Material,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    mesh.position.set(...pos);
    parent.add(mesh);
    return mesh;
  };

  // ---------------------------------------------------------------------
  // Obsidian dais — gives the fight a readable stage for ground telegraphs.
  // ---------------------------------------------------------------------
  const dais = new THREE.Group();
  arena.add(dais);

  const daisFloor = new THREE.Mesh(
    new THREE.CircleGeometry(2900, isSoftwareGl ? 40 : 80),
    new THREE.MeshBasicMaterial({
      color: hdrColor(0x05020c, 1),
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  daisFloor.rotation.x = -Math.PI / 2;
  daisFloor.position.y = -150;
  dais.add(daisFloor);

  const daisRings: THREE.Mesh[] = [];
  const daisSpecs: [number, number, number, number][] = [
    [300, 336, 0xffcf8a, 0.5],
    [760, 800, 0xb98cff, 0.36],
    [1520, 1572, 0x7dd3fc, 0.28],
    [2660, 2720, 0xffd7a0, 0.34],
  ];
  for (const [inner, outer, hex, op] of daisSpecs) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(inner, outer, isSoftwareGl ? 48 : 128, 1),
      additiveBasic(hex, op, 1.5),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -148;
    dais.add(ring);
    daisRings.push(ring);
  }

  // ---------------------------------------------------------------------
  // Throne — deliberately oversized so even the Being looks like a guest.
  // ---------------------------------------------------------------------
  const throne = new THREE.Group();
  throne.position.set(0, 0, -185);
  arena.add(throne);

  addBox(throne, [520, 46, 340], [0, -108, 40], throneMat);
  addBox(throne, [380, 26, 220], [0, -80, 60], throneMat);
  addBox(throne, [300, 420, 34], [0, 120, -125], throneMat);
  const backRobe = new THREE.Mesh(new THREE.PlaneGeometry(260, 320), robeMat);
  backRobe.position.set(0, 96, -106);
  throne.add(backRobe);
  addBox(throne, [120, 34, 220], [-160, -18, 30], throneMat);
  addBox(throne, [120, 34, 220], [160, -18, 30], throneMat);
  addBox(throne, [42, 340, 42], [-205, 84, -96], throneMat);
  addBox(throne, [42, 340, 42], [205, 84, -96], throneMat);
  addBox(throne, [30, 220, 30], [-205, -36, 80], throneMat);
  addBox(throne, [30, 220, 30], [205, -36, 80], throneMat);

  // Rune bands wrapping the backrest.
  const runeBands: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(252, 7, 6),
      additiveBasic(0xffd7a0, 0.42, 1.7),
    );
    band.position.set(0, 30 + i * 74, -107);
    throne.add(band);
    runeBands.push(band);
  }

  const arch = new THREE.Mesh(
    new THREE.TorusGeometry(238, 8, 8, 72, Math.PI),
    goldMat,
  );
  arch.position.set(0, 318, -128);
  throne.add(arch);

  const archGlow = glowSprite(glowTex, 0xffd39a, 0.4, 1.9);
  archGlow.position.set(0, 318, -130);
  archGlow.scale.setScalar(640);
  throne.add(archGlow);

  const runePanels: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(32, 46), runeMat);
    panel.position.set(0, 250 - i * 46, -107);
    throne.add(panel);
    runePanels.push(panel);
  }

  // Light beams climbing out of the throne base.
  const beamCones: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const cone = new THREE.Mesh(
      new THREE.CylinderGeometry(6, 92, 620, 14, 1, true),
      additiveBasic(i === 0 ? 0xffd39a : 0x9b5cff, 0.1, 1.6),
    );
    cone.position.set(side * 168, 180, -40);
    throne.add(cone);
    beamCones.push(cone);
  }

  // Slow energy rings orbiting the throne.
  const throneRings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(300 + i * 46, 1.6 + i * 0.7, 6, isSoftwareGl ? 40 : 96),
      additiveBasic(i === 0 ? 0xffcf8a : i === 1 ? 0xb98cff : 0x7dd3fc, 0.32, 1.8),
    );
    ring.position.set(0, 40 + i * 90, -70);
    ring.rotation.set(Math.PI * 0.5 + i * 0.22, i * 0.4, 0);
    throne.add(ring);
    throneRings.push(ring);
  }

  // Broken shards of the last universe, floating around the throne.
  const shardMat = makeCelestialMaterial(shared, {
    deep: 0x0c0616,
    mid: 0x240a42,
    hot: 0x7c3aed,
    rim: 0xa78bfa,
    noiseScale: 0.05,
    veinFreq: 0.3,
    octaves: 2,
  });
  const shards: THREE.Mesh[] = [];
  const shardCount = isSoftwareGl ? 14 : 32;
  for (let i = 0; i < shardCount; i++) {
    const a = (i / shardCount) * Math.PI * 2;
    const r = 330 + (i % 7) * 46;
    const shard = new THREE.Mesh(
      new THREE.TetrahedronGeometry(13 + (i % 5) * 6, 0),
      shardMat,
    );
    shard.position.set(Math.cos(a) * r, -120 + (i % 9) * 36, Math.sin(a) * r - 40);
    shard.rotation.set(i * 0.7, a, i * 1.3);
    throne.add(shard);
    shards.push(shard);
    if (i % 4 === 0) {
      const shardGlow = glowSprite(glowTex, 0xbb8cff, 0.32, 1.5);
      shardGlow.scale.setScalar(96);
      shard.add(shardGlow);
    }
  }

  // ---------------------------------------------------------------------
  // The Being. Its hand is exactly nine Cel heights wide.
  // ---------------------------------------------------------------------
  const being = new THREE.Group();
  being.position.copy(BEING_ORIGIN);
  arena.add(being);

  const robe = new THREE.Mesh(new THREE.ConeGeometry(58, 132, 36, 1, true), robeMat);
  robe.position.y = 18;
  being.add(robe);

  const veilInner = new THREE.Mesh(new THREE.ConeGeometry(72, 150, 24, 1, true), veilMat);
  veilInner.position.y = 12;
  being.add(veilInner);

  const veilOuter = new THREE.Mesh(new THREE.ConeGeometry(94, 170, 20, 1, true), veilMat);
  veilOuter.position.y = 2;
  veilOuter.rotation.y = 0.6;
  being.add(veilOuter);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(25, 58, 8, 24), bodyMat);
  torso.position.y = 92;
  being.add(torso);

  addBox(being, [56, 16, 30], [0, 126, 0], bodyMat);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(16, 3), bodyMat);
  head.position.y = 158;
  being.add(head);

  const crown = new THREE.Mesh(new THREE.TorusGeometry(21, 2.4, 8, 48), goldMat);
  crown.position.y = 170;
  crown.rotation.x = Math.PI / 2;
  being.add(crown);

  const crownHalo = new THREE.Mesh(
    new THREE.TorusGeometry(31, 1.3, 6, 72),
    additiveBasic(0xffe0a8, 0.85, 2.6),
  );
  crownHalo.position.y = 170;
  crownHalo.rotation.x = Math.PI / 2 - 0.12;
  being.add(crownHalo);

  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(2.6, 16, 6), goldMat);
    spike.position.set(Math.cos(a) * 20, 180, Math.sin(a) * 20);
    spike.rotation.z = Math.cos(a) * 0.22;
    spike.rotation.x = Math.sin(a) * 0.22;
    being.add(spike);
  }

  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(2.5, 10, 8), eyeMat);
  eyeL.position.set(-6.5, 161, 13.4);
  being.add(eyeL);
  const eyeR = new THREE.Mesh(new THREE.SphereGeometry(2.5, 10, 8), eyeMat);
  eyeR.position.set(6.5, 161, 13.4);
  being.add(eyeR);

  const eyeGlowL = glowSprite(glowTex, 0xffffff, 0.75, 2.4);
  eyeGlowL.position.set(-6.5, 161, 16);
  eyeGlowL.scale.setScalar(26);
  being.add(eyeGlowL);
  const eyeGlowR = glowSprite(glowTex, 0xffffff, 0.75, 2.4);
  eyeGlowR.position.set(6.5, 161, 16);
  eyeGlowR.scale.setScalar(26);
  being.add(eyeGlowR);

  const chestCore = new THREE.Mesh(new THREE.SphereGeometry(7.5, 20, 16), eyeMat);
  chestCore.position.set(0, 106, 23);
  being.add(chestCore);

  const chestCoreHalo = glowSprite(glowTex, 0xffd7a0, 0.85, 2.2);
  chestCoreHalo.position.set(0, 106, 24);
  chestCoreHalo.scale.setScalar(68);
  being.add(chestCoreHalo);

  const chestRingA = new THREE.Mesh(
    new THREE.TorusGeometry(13, 0.8, 5, 48),
    additiveBasic(0xffd39a, 0.8, 2.0),
  );
  chestRingA.position.set(0, 106, 22);
  chestRingA.rotation.x = 0.4;
  being.add(chestRingA);
  const chestRingB = new THREE.Mesh(
    new THREE.TorusGeometry(17, 0.6, 5, 48),
    additiveBasic(0xc084fc, 0.65, 2.0),
  );
  chestRingB.position.set(0, 106, 22);
  chestRingB.rotation.set(Math.PI * 0.35, 0.5, 0);
  being.add(chestRingB);

  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 35, 128, 0);
    being.add(shoulder);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 7.5, 40, 12), bodyMat);
    upper.position.y = -20;
    shoulder.add(upper);

    const upperRing = new THREE.Mesh(
      new THREE.TorusGeometry(8.4, 0.6, 5, 32),
      additiveBasic(0xc084fc, 0.55, 1.9),
    );
    upperRing.position.y = -8;
    upperRing.rotation.x = Math.PI / 2;
    shoulder.add(upperRing);

    const elbow = new THREE.Group();
    elbow.position.y = -40;
    shoulder.add(elbow);
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 6, 34, 12), bodyMat);
    fore.position.y = -17;
    elbow.add(fore);

    const elbowGlow = glowSprite(glowTex, 0xc084fc, 0.55, 1.7);
    elbowGlow.position.set(0, 0, 0);
    elbowGlow.scale.setScalar(40);
    elbow.add(elbowGlow);

    const hand = new THREE.Group();
    hand.position.y = -35;
    elbow.add(hand);
    const palm = new THREE.Mesh(
      new THREE.BoxGeometry(BEING_HAND_SIZE, BEING_HAND_SIZE * 0.56, BEING_HAND_SIZE * 0.32),
      bodyMat,
    );
    hand.add(palm);
    for (let f = 0; f < 4; f++) {
      const finger = new THREE.Mesh(
        new THREE.BoxGeometry(
          BEING_HAND_SIZE * 0.15,
          BEING_HAND_SIZE * 0.48,
          BEING_HAND_SIZE * 0.15,
        ),
        bodyMat,
      );
      finger.position.set(
        -BEING_HAND_SIZE * 0.32 + f * BEING_HAND_SIZE * 0.21,
        -BEING_HAND_SIZE * 0.4,
        0,
      );
      hand.add(finger);
    }

    const handGlow = glowSprite(glowTex, 0xffd7a0, 0.5, 1.8);
    handGlow.position.set(0, -3, 2);
    handGlow.scale.setScalar(44);
    hand.add(handGlow);

    const castGlow = glowSprite(glowTex, 0xffb347, 0.0, 2.4);
    castGlow.position.set(0, -6, 6);
    castGlow.scale.setScalar(150);
    hand.add(castGlow);

    return { shoulder, elbow, hand, handGlow, castGlow, upperRing };
  };

  const rightArm = makeArm(1);
  const leftArm = makeArm(-1);
  rightArm.shoulder.rotation.z = -0.24;
  leftArm.shoulder.rotation.z = 0.24;
  rightArm.elbow.rotation.z = -0.35;
  leftArm.elbow.rotation.z = 0.35;

  // Layered aura: violet outer wash + gold inner bloom.
  const aura = glowSprite(glowTex, 0x9b5cff, 0.3, 1.4);
  aura.position.set(0, 110, -30);
  aura.scale.setScalar(300);
  being.add(aura);

  const innerAura = glowSprite(glowTex, 0xffcf8a, 0.2, 1.5);
  innerAura.position.set(0, 110, -10);
  innerAura.scale.setScalar(190);
  being.add(innerAura);

  // Halo behind the head, framed by a tilted luminous ring.
  const headHalo = glowSprite(glowTex, 0xffe6be, 0.55, 2.0);
  headHalo.position.set(0, 172, -26);
  headHalo.scale.setScalar(170);
  being.add(headHalo);

  const headHaloRing = new THREE.Mesh(
    new THREE.TorusGeometry(38, 1.2, 6, 72),
    additiveBasic(0xffe0a8, 0.75, 2.2),
  );
  headHaloRing.position.set(0, 170, -14);
  headHaloRing.rotation.x = 0.18;
  being.add(headHaloRing);

  // Orbiting energy rings around the whole body.
  const energyRings = new THREE.Group();
  energyRings.position.y = 96;
  being.add(energyRings);
  const bodyRings: THREE.Mesh[] = [];
  const bodyRingSpecs: [number, number, number][] = [
    [74, 1.5, 0],
    [96, 1.2, 1],
    [120, 1.0, 2],
  ];
  for (let i = 0; i < bodyRingSpecs.length; i++) {
    const [radius, tube, idx] = bodyRingSpecs[i];
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(radius, tube, 5, isSoftwareGl ? 40 : 84),
      additiveBasic(idx === 0 ? 0xffd39a : idx === 1 ? 0xc084fc : 0x7dd3fc, 0.4, 1.55),
    );
    ring.rotation.set(Math.PI * 0.5 + idx * 0.28, idx * 0.7, idx * 0.4);
    energyRings.add(ring);
    bodyRings.push(ring);
  }

  // Orbiting star motes (per-point colours, JS-animated orbits).
  const moteGroup = new THREE.Group();
  moteGroup.position.set(0, 250, -10);
  arena.add(moteGroup);
  const moteCount = isSoftwareGl ? 90 : 340;
  const moteGeo = new THREE.BufferGeometry();
  const motePos = new Float32Array(moteCount * 3);
  const moteCol = new Float32Array(moteCount * 3);
  const moteParams = new Float32Array(moteCount * 5);
  const motePalette = [hdrColor(0xffe6be, 1), hdrColor(0xc084fc, 1), hdrColor(0x7dd3fc, 1)];
  for (let i = 0; i < moteCount; i++) {
    moteParams[i * 5] = 150 + Math.random() * 280;
    moteParams[i * 5 + 1] = (0.14 + Math.random() * 0.46) * (Math.random() < 0.5 ? 1 : -1);
    moteParams[i * 5 + 2] = Math.random() * Math.PI * 2;
    moteParams[i * 5 + 3] = Math.random() * 0.55 - 0.25;
    moteParams[i * 5 + 4] = Math.random() * 260 - 80;
    const c = motePalette[i % motePalette.length];
    moteCol[i * 3] = c.r;
    moteCol[i * 3 + 1] = c.g;
    moteCol[i * 3 + 2] = c.b;
  }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('color', new THREE.BufferAttribute(moteCol, 3));
  const moteMat = new THREE.PointsMaterial({
    size: isSoftwareGl ? 26 : 19,
    map: moteTex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    sizeAttenuation: true,
    fog: false,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.frustumCulled = false;
  moteGroup.add(motes);

  // Drifting dust cloud hugging the throne (whole-group rotation, no JS per point).
  const dustGroup = new THREE.Group();
  dustGroup.position.set(0, 180, -60);
  arena.add(dustGroup);
  const dustCount = isSoftwareGl ? 130 : 520;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 220 + Math.random() * 900;
    dustPos[i * 3] = Math.cos(a) * r;
    dustPos[i * 3 + 1] = Math.random() * 700 - 160;
    dustPos[i * 3 + 2] = Math.sin(a) * r * 0.7 - 100;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    size: isSoftwareGl ? 18 : 13,
    map: moteTex,
    color: hdrColor(0xc9b6ff, 1),
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    fog: false,
  });
  dustGroup.add(new THREE.Points(dustGeo, dustMat));

  // Visible light strands / ribbons binding the Being to the throne and rift.
  const strandGroup = new THREE.Group();
  arena.add(strandGroup);
  const strands: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; opacity: number; phase: number; snap: boolean }[] = [];
  const addStrand = (
    a: [number, number, number],
    ctrl: [number, number, number],
    b: [number, number, number],
    hex: number,
    radius: number,
    opacity: number,
  ) => {
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(...a),
      new THREE.Vector3(...ctrl),
      new THREE.Vector3(...b),
    );
    const geo = new THREE.TubeGeometry(curve, isSoftwareGl ? 12 : 30, radius, 5, false);
    const mat = additiveBasic(hex, opacity, 1.9);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    strandGroup.add(mesh);
    strands.push({ mesh, mat, opacity, phase: Math.random() * Math.PI * 2, snap: false });
  };
  addStrand([35, 248, 10], [150, 300, -160], [205, 60, -105], 0xffcf8a, 1.7, 0.75);
  addStrand([-35, 248, 10], [-150, 300, -160], [-205, 60, -105], 0xffcf8a, 1.7, 0.75);
  addStrand([18, 292, 10], [90, 330, -180], [120, 300, -300], 0xd8b4fe, 1.2, 0.62);
  addStrand([-18, 292, 10], [-90, 330, -180], [-120, 300, -300], 0xd8b4fe, 1.2, 0.62);
  addStrand([0, 230, 24], [0, 320, -120], [0, 250, -310], 0xffffff, 1.0, 0.55);
  addStrand([0, 290, 0], [0, 1200, -16000], [0, 2200, -42000], 0x7dd3fc, 2.2, 0.4);
  addStrand([60, 240, 0], [2400, 1700, -22000], [4200, 2600, -40000], 0xc084fc, 1.6, 0.3);
  addStrand([-60, 240, 0], [-2400, 1700, -22000], [-4200, 2600, -40000], 0xc084fc, 1.6, 0.3);

  // A ring of captive worlds orbiting the throne.
  const captive = new THREE.Group();
  captive.position.set(0, 320, -80);
  arena.add(captive);
  const captiveBodies: {
    group: THREE.Group;
    mesh: THREE.Mesh;
    halo: THREE.Sprite;
    ring: THREE.Mesh | null;
    radius: number;
    speed: number;
    phase: number;
    yOffset: number;
  }[] = [];
  const captiveColors = [0x60a5fa, 0xf97316, 0xe879f9, 0x34d399, 0xfacc15];
  for (let i = 0; i < 5; i++) {
    const group = new THREE.Group();
    const size = 16 + (i % 3) * 7;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(size, 20, 14),
      new THREE.MeshBasicMaterial({
        map: planetTex,
        color: hdrColor(captiveColors[i], 0.62),
        fog: false,
      }),
    );
    const halo = glowSprite(glowTex, captiveColors[i], 0.3, 1.15);
    halo.scale.setScalar(size * 4);
    const ring = i % 2 === 0
      ? new THREE.Mesh(
          new THREE.TorusGeometry(size * 1.7, 0.9, 5, 44),
          additiveBasic(captiveColors[i], 0.6, 1.8),
        )
      : null;
    if (ring) {
      ring.rotation.set(1.1, 0.4 + i * 0.5, 0);
      group.add(ring);
    }
    group.add(mesh, halo);
    captive.add(group);
    captiveBodies.push({
      group,
      mesh,
      halo,
      ring,
      radius: 240 + i * 62,
      speed: 0.16 + i * 0.03,
      phase: (i / 5) * Math.PI * 2,
      yOffset: (i % 3) * 34 - 30,
    });
  }

  // The rift at the literal end of everything.
  const riftGroup = new THREE.Group();
  arena.add(riftGroup);

  const riftWash = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: nebulaTex,
      color: hdrColor(0x9b5cff, 1.2),
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  riftWash.position.set(0, 2400, -52000);
  riftWash.scale.setScalar(72000);
  riftGroup.add(riftWash);

  const riftRays = new THREE.Mesh(
    new THREE.PlaneGeometry(64000, 64000),
    new THREE.MeshBasicMaterial({
      map: rayTex,
      color: hdrColor(0xffe6be, 1.4),
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  riftRays.position.set(0, 2200, -46000);
  riftGroup.add(riftRays);

  const riftRays2 = new THREE.Mesh(
    new THREE.PlaneGeometry(40000, 40000),
    new THREE.MeshBasicMaterial({
      map: rayTex,
      color: hdrColor(0x7dd3fc, 1.6),
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  riftRays2.position.set(0, 2100, -44000);
  riftGroup.add(riftRays2);

  const rift = new THREE.Mesh(
    new THREE.RingGeometry(5200, 6200, isSoftwareGl ? 48 : 128),
    additiveBasic(0x7dd3fc, 0.18, 1.7),
  );
  rift.position.set(0, 1500, -42000);
  riftGroup.add(rift);

  const riftInner = new THREE.Mesh(
    new THREE.RingGeometry(3900, 4200, isSoftwareGl ? 48 : 128),
    additiveBasic(0xffffff, 0.26, 2.2),
  );
  riftInner.position.copy(rift.position);
  riftGroup.add(riftInner);

  const riftCore = glowSprite(glowTex, 0xdfe9ff, 0.26, 2.0);
  riftCore.position.set(0, 1500, -42000);
  riftCore.scale.setScalar(11000);
  riftGroup.add(riftCore);

  // Point lights (only live while the arena root is visible, so global cost is zero).
  const chestLight = new THREE.PointLight(0xffcf8a, 90000, 3200, 2);
  chestLight.position.set(0, 106, 30);
  being.add(chestLight);
  const crownLight = new THREE.PointLight(0xb98cff, 60000, 2600, 2);
  crownLight.position.set(0, 186, 0);
  being.add(crownLight);
  const riftLight = new THREE.PointLight(0x7dd3fc, 120000, 6000, 2);
  riftLight.position.set(0, 900, -1500);
  arena.add(riftLight);

  // ---------------------------------------------------------------------
  // VFX pools — expanding ground rings, camera-facing aura pulses, bursts
  // ---------------------------------------------------------------------
  const ringGroup = new THREE.Group();
  arena.add(ringGroup);
  const ringGeo = new THREE.RingGeometry(0.9, 1.0, isSoftwareGl ? 40 : 96, 1);
  const ringPool: RingFx[] = [];
  const MAX_RINGS = isSoftwareGl ? 12 : 26;

  const makeRingFx = (): RingFx => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    mesh.frustumCulled = false;
    ringGroup.add(mesh);
    const fx: RingFx = {
      mesh,
      mat,
      active: false,
      age: 0,
      life: 1,
      from: 0,
      to: 1,
      opacity: 0.7,
      prevRadius: 0,
      damage: 0,
      yTol: 170,
      hitDone: true,
    };
    ringPool.push(fx);
    return fx;
  };
  for (let i = 0; i < (isSoftwareGl ? 8 : 14); i++) makeRingFx();

  const spawnRingFx = (opts: {
    center: THREE.Vector3;
    from: number;
    to: number;
    life: number;
    hex: number;
    opacity?: number;
    damage?: number;
    yTol?: number;
    boost?: number;
  }) => {
    let fx = ringPool.find((r) => !r.active);
    if (!fx) {
      fx = ringPool.length < MAX_RINGS ? makeRingFx() : ringPool[0];
    }
    fx.active = true;
    fx.age = 0;
    fx.life = Math.max(0.05, opts.life);
    fx.from = Math.max(1, opts.from);
    fx.to = Math.max(fx.from + 1, opts.to);
    fx.opacity = opts.opacity ?? 0.7;
    fx.damage = opts.damage ?? 0;
    fx.yTol = opts.yTol ?? 170;
    fx.hitDone = fx.damage <= 0;
    fx.prevRadius = fx.from;
    fx.mesh.position.copy(opts.center);
    fx.mesh.scale.setScalar(fx.from);
    fx.mesh.visible = true;
    fx.mat.color.copy(hdrColor(opts.hex, opts.boost ?? 1.9));
    fx.mat.opacity = fx.opacity;
    return fx;
  };

  const updateRingFx = (dt: number, target: THREE.Vector3 | null): number => {
    let damage = 0;
    for (const fx of ringPool) {
      if (!fx.active) continue;
      fx.age += dt;
      const t = THREE.MathUtils.clamp(fx.age / fx.life, 0, 1);
      const eased = 1 - Math.pow(1 - t, 2.2);
      const radius = fx.from + (fx.to - fx.from) * eased;
      fx.mesh.scale.setScalar(radius);
      fx.mat.opacity = fx.opacity * Math.pow(1 - t, 1.35);
      if (target && fx.damage > 0 && !fx.hitDone) {
        const dx = target.x - fx.mesh.position.x;
        const dz = target.z - fx.mesh.position.z;
        const dy = Math.abs(target.y - fx.mesh.position.y);
        const hd = Math.hypot(dx, dz);
        if (dy <= fx.yTol && hd >= fx.prevRadius && hd <= radius) {
          damage += fx.damage;
          fx.hitDone = true;
        }
      }
      fx.prevRadius = radius;
      if (t >= 1) {
        fx.active = false;
        fx.mesh.visible = false;
      }
    }
    return damage;
  };

  const clearRingFx = () => {
    for (const fx of ringPool) {
      fx.active = false;
      fx.mesh.visible = false;
    }
  };

  const pulsePool: SpritePulse[] = [];
  const spawnSpritePulse = (
    parent: THREE.Object3D,
    position: THREE.Vector3,
    hex: number,
    from: number,
    to: number,
    life: number,
    opacity: number,
  ) => {
    let fx = pulsePool.find((p) => !p.active);
    if (!fx) {
      const mat = new THREE.SpriteMaterial({
        map: haloRingTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.frustumCulled = false;
      parent.add(sprite);
      fx = { sprite, mat, active: false, age: 0, life: 1, from: 1, to: 2, opacity: 0.6, spin: 0 };
      pulsePool.push(fx);
    }
    if (fx.sprite.parent !== parent) parent.add(fx.sprite);
    fx.active = true;
    fx.age = 0;
    fx.life = Math.max(0.05, life);
    fx.from = from;
    fx.to = to;
    fx.opacity = opacity;
    fx.spin = Math.random() * Math.PI;
    fx.sprite.position.copy(position);
    fx.sprite.scale.setScalar(from);
    fx.mat.color.copy(hdrColor(hex, 2.1));
    fx.mat.rotation = fx.spin;
    fx.mat.opacity = opacity;
    fx.sprite.visible = true;
  };

  const updateSpritePulses = (dt: number) => {
    for (const fx of pulsePool) {
      if (!fx.active) continue;
      fx.age += dt;
      const t = THREE.MathUtils.clamp(fx.age / fx.life, 0, 1);
      const eased = 1 - Math.pow(1 - t, 1.8);
      fx.sprite.scale.setScalar(fx.from + (fx.to - fx.from) * eased);
      fx.mat.rotation += dt * 0.5;
      fx.mat.opacity = fx.opacity * Math.pow(1 - t, 1.7);
      if (t >= 1) {
        fx.active = false;
        fx.sprite.visible = false;
      }
    }
  };

  const clearSpritePulses = () => {
    for (const fx of pulsePool) {
      fx.active = false;
      fx.sprite.visible = false;
    }
  };

  const bursts: ParticleBurst[] = [];
  const spawnBurst = (
    center: THREE.Vector3,
    hex: number,
    count: number,
    speed: number,
    life: number,
    size: number,
  ) => {
    const n = Math.max(6, Math.floor(isSoftwareGl ? count * 0.45 : count));
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
      ).normalize();
      const s = speed * (0.25 + Math.random() * 0.95);
      vel[i * 3] = v.x * s;
      vel[i * 3 + 1] = v.y * s;
      vel[i * 3 + 2] = v.z * s;
      pos[i * 3] = v.x * 4;
      pos[i * 3 + 1] = v.y * 4;
      pos[i * 3 + 2] = v.z * 4;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size,
      map: moteTex,
      color: hdrColor(hex, 2.2),
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false,
    });
    const points = new THREE.Points(geo, mat);
    points.position.copy(center);
    points.frustumCulled = false;
    arena.add(points);
    bursts.push({ points, mat, geo, pos, vel, age: 0, life, drag: 1.5 });
  };

  const updateBursts = (dt: number) => {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.age += dt;
      const damp = Math.max(0, 1 - b.drag * dt);
      for (let k = 0; k < b.pos.length; k += 3) {
        b.pos[k] += b.vel[k] * dt;
        b.pos[k + 1] += b.vel[k + 1] * dt;
        b.pos[k + 2] += b.vel[k + 2] * dt;
        b.vel[k] *= damp;
        b.vel[k + 1] *= damp;
        b.vel[k + 2] *= damp;
      }
      (b.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      const t = THREE.MathUtils.clamp(b.age / b.life, 0, 1);
      b.mat.opacity = Math.pow(1 - t, 1.6);
      b.mat.size = Math.max(1, b.mat.size * (1 - dt * 0.35));
      if (t >= 1) {
        arena.remove(b.points);
        b.geo.dispose();
        b.mat.dispose();
        bursts.splice(i, 1);
      }
    }
  };

  const clearBursts = () => {
    for (const b of bursts) {
      arena.remove(b.points);
      b.geo.dispose();
      b.mat.dispose();
    }
    bursts.length = 0;
  };

  // ---------------------------------------------------------------------
  // Projectiles, gravity waves and the rift beam
  // ---------------------------------------------------------------------
  const projectiles: BeingProjectile[] = [];
  const waves: GravityWave[] = [];
  let beam: RiftBeamState | null = null;

  // Tiny local audio hook: the engine's SoundEngine is not available here.
  // A no-op keeps the module isolated while leaving a clear extension point.
  const soundlessWhoosh = (_kind: string) => {};

  const makeTrail = (hex: number) => {
    const segs = isSoftwareGl ? 6 : 14;
    const arr = new Float32Array(segs * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.LineBasicMaterial({
      color: hdrColor(hex, 1.8),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    arena.add(line);
    return { arr, geo, line };
  };

  const spawnProjectile = (
    kind: 'blackhole' | 'planet' | 'captive',
    origin?: THREE.Vector3,
  ) => {
    const group = new THREE.Group();
    const localPos = new THREE.Vector3();
    if (origin) {
      localPos.copy(origin);
    } else {
      const source = throwSide > 0 ? rightArm.hand : leftArm.hand;
      source.getWorldPosition(localPos);
      arena.worldToLocal(localPos);
    }

    let radius = 14;
    let damage = 16;
    let speed = 160;
    let life = 12;
    let trailHex = 0xff8a4c;
    let halo: THREE.Sprite;
    let ring: THREE.Mesh;

    if (kind === 'blackhole') {
      radius = 22;
      damage = 0;
      speed = 210;
      life = 22;
      trailHex = 0xffb347;
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(9, 20, 14),
        new THREE.MeshBasicMaterial({ color: 0x000000, fog: false }),
      );
      ring = new THREE.Mesh(
        new THREE.TorusGeometry(12, 1.7, 6, 48),
        additiveBasic(0xffd7a0, 0.95, 2.3),
      );
      ring.rotation.x = Math.PI * 0.45;
      const ring2 = new THREE.Mesh(
        new THREE.TorusGeometry(18, 0.9, 5, 48),
        additiveBasic(0xc084fc, 0.7, 2.0),
      );
      ring2.rotation.set(Math.PI * 0.32, 0.6, 0);
      halo = glowSprite(glowTex, 0xffb347, 0.8, 2.0);
      halo.scale.setScalar(120);
      group.add(core, ring, ring2, halo);
    } else if (kind === 'captive') {
      radius = 20;
      damage = 22;
      speed = 215;
      life = 13;
      trailHex = 0x9b5cff;
      const tint = captiveColors[Math.floor(Math.random() * captiveColors.length)];
      const world = new THREE.Mesh(
        new THREE.SphereGeometry(18, 22, 16),
        new THREE.MeshBasicMaterial({ map: planetTex, color: hdrColor(tint, 1.1), fog: false }),
      );
      ring = new THREE.Mesh(
        new THREE.TorusGeometry(30, 1.4, 5, 52),
        additiveBasic(tint, 0.75, 2.1),
      );
      ring.rotation.set(1.1, 0.4, 0.2);
      halo = glowSprite(glowTex, tint, 0.7, 1.9);
      halo.scale.setScalar(140);
      group.add(world, ring, halo);
    } else {
      const world = new THREE.Mesh(
        new THREE.SphereGeometry(13, 22, 16),
        new THREE.MeshBasicMaterial({ map: planetTex, color: hdrColor(0xffd7b0, 1.0), fog: false }),
      );
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(15.5, 18, 12),
        new THREE.MeshBasicMaterial({
          color: hdrColor(0xff6a2a, 1.4),
          transparent: true,
          opacity: 0.22,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.BackSide,
          fog: false,
        }),
      );
      ring = new THREE.Mesh(
        new THREE.TorusGeometry(18, 0.8, 5, 40),
        additiveBasic(0xffb347, 0.55, 1.9),
      );
      ring.rotation.set(1.3, 0.2, 0);
      halo = glowSprite(glowTex, 0xff8a4c, 0.6, 1.8);
      halo.scale.setScalar(86);
      group.add(world, shell, ring, halo);
    }

    group.position.copy(localPos);
    arena.add(group);

    const trail = makeTrail(trailHex);
    for (let i = 0; i < trail.arr.length; i += 3) {
      trail.arr[i] = localPos.x;
      trail.arr[i + 1] = localPos.y;
      trail.arr[i + 2] = localPos.z;
    }
    (trail.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    projectiles.push({
      group,
      kind,
      pos: localPos.clone(),
      vel: new THREE.Vector3(0, 0, 1).multiplyScalar(speed * 0.25),
      radius,
      life,
      spin: (Math.random() - 0.5) * 2.4,
      damage,
      speed,
      orbit: kind === 'captive' ? 0.9 : 0,
      ring,
      halo,
      trail: trail.line,
      trailArr: trail.arr,
      trailGeo: trail.geo,
    });

    soundlessWhoosh(kind);
    if (!origin) throwSide = throwSide > 0 ? -1 : 1;
  };

  const disposeProjectile = (p: BeingProjectile) => {
    arena.remove(p.group);
    arena.remove(p.trail);
    p.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
    p.trailGeo.dispose();
    (p.trail.material as THREE.Material).dispose();
  };

  const destroyProjectileAt = (index: number) => {
    const p = projectiles[index];
    spawnBurst(
      p.pos.clone(),
      p.kind === 'captive' ? 0xc084fc : 0xff8a4c,
      42,
      380,
      0.72,
      14,
    );
    spawnRingFx({
      center: p.pos.clone(),
      from: 24,
      to: 220,
      life: 0.55,
      hex: 0xffd7a0,
      opacity: 0.7,
      boost: 2.0,
    });
    disposeProjectile(p);
    projectiles.splice(index, 1);
  };

  const damageProjectilesAlongRay = (
    originWorld: THREE.Vector3,
    dirWorld: THREE.Vector3,
    maxDist: number,
    radius: number,
  ) => {
    if (!active || projectiles.length === 0) return 0;
    arena.updateWorldMatrix(true, false);
    const localOrigin = arena.worldToLocal(originWorld.clone());
    const invQuat = new THREE.Quaternion();
    arena.getWorldQuaternion(invQuat);
    const localDir = dirWorld.clone().applyQuaternion(invQuat.invert()).normalize();
    const to = new THREE.Vector3();
    let destroyed = 0;
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      if (p.kind === 'blackhole') continue;
      to.copy(p.pos).sub(localOrigin);
      const t = THREE.MathUtils.clamp(to.dot(localDir), 0, maxDist);
      const closest = localOrigin.clone().addScaledVector(localDir, t);
      if (closest.distanceTo(p.pos) <= radius + p.radius) {
        destroyProjectileAt(i);
        destroyed++;
      }
    }
    return destroyed;
  };

  const damageProjectilesNear = (pointWorld: THREE.Vector3, radius: number) => {
    if (!active || projectiles.length === 0) return 0;
    arena.updateWorldMatrix(true, false);
    const local = arena.worldToLocal(pointWorld.clone());
    let destroyed = 0;
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      if (p.kind === 'blackhole') continue;
      if (local.distanceTo(p.pos) <= radius + p.radius) {
        destroyProjectileAt(i);
        destroyed++;
      }
    }
    return destroyed;
  };

  const clearProjectiles = () => {
    for (const p of projectiles) disposeProjectile(p);
    projectiles.length = 0;
    for (const w of waves) {
      arena.remove(w.group);
      w.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
    }
    waves.length = 0;
    removeBeam();
  };

  const spawnWave = (strong: boolean) => {
    const group = new THREE.Group();
    const matA = additiveBasic(0xffcf8a, 0.9, 2.1);
    const matB = additiveBasic(0x7dd3fc, 0.6, 1.9);
    const matShell = new THREE.MeshBasicMaterial({
      color: hdrColor(0xffd7a0, 1.1),
      transparent: true,
      opacity: 0.06,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
    });
    const ringA = new THREE.Mesh(
      new THREE.TorusGeometry(60, 5.5, 6, isSoftwareGl ? 44 : 112),
      matA,
    );
    ringA.rotation.x = Math.PI / 2;
    const ringB = new THREE.Mesh(
      new THREE.TorusGeometry(60, 2.2, 5, isSoftwareGl ? 44 : 112),
      matB,
    );
    ringB.rotation.set(Math.PI / 2 + 0.16, 0.12, 0);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(60, 24, 16), matShell);
    group.add(ringA, ringB, shell);
    group.position.set(0, 150, -20);
    arena.add(group);
    waves.push({
      group,
      matA,
      matB,
      matShell,
      radius: 60,
      previous: 0,
      max: strong ? 1500 : 1000,
      life: strong ? 4.2 : 3.4,
      damage: strong ? 22 : 18,
      hitDone: false,
    });
  };

  const removeBeam = () => {
    if (!beam) return;
    arena.remove(beam.group);
    beam.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | undefined;
      if (mat) mat.dispose();
    });
    beam = null;
  };

  const spawnBeam = (target: THREE.Vector3) => {
    removeBeam();
    const group = new THREE.Group();
    group.position.set(target.x, 0, target.z);
    arena.add(group);
    const coreMat = additiveBasic(0xffffff, 0, 3.4);
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(20, 32, 2800, 18, 1, true),
      coreMat,
    );
    core.position.y = 560;
    const glowMat = additiveBasic(0xffe6be, 0, 2.1);
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(70, 120, 2800, 22, 1, true),
      glowMat,
    );
    glow.position.y = 560;
    const ringMat = additiveBasic(0xffd7a0, 0, 2.4);
    const ring = new THREE.Mesh(new THREE.RingGeometry(60, 92, 72, 1), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -146;
    group.add(core, glow, ring);
    beam = {
      group,
      glow,
      core,
      ring,
      glowMat,
      coreMat,
      ringMat,
      target: target.clone(),
      age: 0,
      hit: false,
    };
  };

  // ---------------------------------------------------------------------
  // Fight state
  // ---------------------------------------------------------------------
  let active = false;
  let hp = BEING_MAX_HP_NORMAL;
  let maxHp = BEING_MAX_HP_NORMAL;
  let difficulty: DifficultyMode = 'normal';
  let phaseIndex = 1;
  let attack: AttackState | null = null;
  let lastAttack: AttackKind | null = null;
  let attackCooldown = 3.2;
  let throwSide: 1 | -1 = 1;
  let hitFlash = 0;
  let rageAmount = 0;
  let surge = 0;
  let rThrow = 0;
  let lThrow = 0;
  let elapsedLocal = 0;
  let ascending = false;
  let queuedMessage: string | null = null;
  let ambientPulseTimer = 2.2;

  // ---------------------------------------------------------------------
  // Death VFX (multi-stage defeat): crack -> implosion -> supernova
  // ---------------------------------------------------------------------
  const deathBody = new THREE.Group();
  deathBody.visible = false;
  arena.add(deathBody);

  const crackSparks: THREE.Mesh[] = [];
  const sparkMat = new THREE.MeshBasicMaterial({
    color: hdrColor(0xfff2cc, 3.4),
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const sparkCount = isSoftwareGl ? 6 : 12;
  for (let i = 0; i < sparkCount; i++) {
    const spark = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 44), sparkMat);
    spark.position.copy(CORE_LOCAL);
    deathBody.add(spark);
    crackSparks.push(spark);
  }

  const singularity = new THREE.Group();
  singularity.position.copy(CORE_LOCAL);
  singularity.visible = false;
  deathBody.add(singularity);

  const singCore = new THREE.Mesh(
    new THREE.SphereGeometry(18, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0x000000, fog: false }),
  );
  const singGlow = glowSprite(glowTex, 0xfff3d0, 0.9, 2.8);
  singGlow.scale.setScalar(180);
  const singRingA = new THREE.Mesh(
    new THREE.TorusGeometry(34, 2.4, 6, 64),
    additiveBasic(0xffe6be, 0.9, 2.4),
  );
  singRingA.rotation.x = 0.4;
  const singRingB = new THREE.Mesh(
    new THREE.TorusGeometry(52, 1.4, 6, 72),
    additiveBasic(0xc084fc, 0.8, 2.2),
  );
  singRingB.rotation.set(1.2, 0.5, 0);
  singularity.add(singCore, singGlow, singRingA, singRingB);

  const implCount = isSoftwareGl ? 120 : 380;
  const implGeo = new THREE.BufferGeometry();
  const implPos = new Float32Array(implCount * 3);
  const implDir = new Float32Array(implCount * 3);
  const implRad = new Float32Array(implCount);
  const implAng = new Float32Array(implCount);
  for (let i = 0; i < implCount; i++) {
    const v = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
    ).normalize();
    implDir[i * 3] = v.x;
    implDir[i * 3 + 1] = v.y;
    implDir[i * 3 + 2] = v.z;
    implRad[i] = 140 + Math.random() * 420;
    implAng[i] = Math.random() * Math.PI * 2;
  }
  implGeo.setAttribute('position', new THREE.BufferAttribute(implPos, 3));
  const implMat = new THREE.PointsMaterial({
    size: isSoftwareGl ? 30 : 24,
    map: moteTex,
    color: hdrColor(0xffe6be, 2.2),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    fog: false,
  });
  const implCloud = new THREE.Points(implGeo, implMat);
  implCloud.position.copy(CORE_LOCAL);
  implCloud.frustumCulled = false;
  implCloud.visible = false;
  deathBody.add(implCloud);

  // Throne shards that fly apart when the seat of the End is unmade.
  const throneShardGroup = new THREE.Group();
  arena.add(throneShardGroup);
  throneShardGroup.visible = false;
  const throneShardMat = new THREE.MeshBasicMaterial({
    color: hdrColor(0xb98cff, 1.6),
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const throneShards: ThroneShard[] = [];
  const throneShardCount = isSoftwareGl ? 14 : 34;
  for (let i = 0; i < throneShardCount; i++) {
    const mesh = new THREE.Mesh(
      new THREE.TetrahedronGeometry(14 + Math.random() * 26, 0),
      throneShardMat,
    );
    const a = Math.random() * Math.PI * 2;
    const r = 60 + Math.random() * 300;
    const home = new THREE.Vector3(
      Math.cos(a) * r,
      40 + Math.random() * 300,
      -185 + Math.sin(a) * r * 0.6,
    );
    mesh.position.copy(home);
    mesh.visible = false;
    throneShardGroup.add(mesh);
    const dir = home.clone().normalize();
    const vel = dir
      .multiplyScalar(700 + Math.random() * 1300)
      .add(new THREE.Vector3(0, 300 + Math.random() * 500, 0));
    throneShards.push({
      mesh,
      home,
      vel,
      spin: new THREE.Vector3(
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 6,
      ),
    });
  }

  // ---- Supernova / reveal stage ----
  const blast = new THREE.Group();
  blast.visible = false;
  arena.add(blast);
  const BLAST_CENTER = new THREE.Vector3(0, 2400, -20000);

  const supernovaBloom = glowSprite(glowTex, 0xfff4dc, 0, 3.2);
  supernovaBloom.position.copy(BLAST_CENTER);
  supernovaBloom.scale.setScalar(1000);
  blast.add(supernovaBloom);

  const supernovaCore = glowSprite(glowTex, 0xffffff, 0, 4.0);
  supernovaCore.position.copy(BLAST_CENTER);
  supernovaCore.scale.setScalar(400);
  blast.add(supernovaCore);

  const blastWash = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: nebulaTex,
      color: hdrColor(0xffd7a0, 1.6),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  blastWash.position.copy(BLAST_CENTER);
  blastWash.scale.setScalar(60000);
  blast.add(blastWash);

  const lensFlare = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: streakTex,
      color: hdrColor(0xfff6e0, 3.0),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  lensFlare.position.set(2500, 3150, -22680);
  lensFlare.scale.set(26000, 6500, 1);
  blast.add(lensFlare);

  const blastRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; offset: number; speed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const mat = additiveBasic(i === 0 ? 0xfff4dc : i === 1 ? 0xffd7a0 : 0xb98cff, 0, 2.4);
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(1000, 5 + i * 2, 6, isSoftwareGl ? 48 : 128),
      mat,
    );
    mesh.position.copy(BLAST_CENTER);
    mesh.rotation.set(Math.PI / 2 + i * 0.35, i * 0.5, 0);
    blast.add(mesh);
    blastRings.push({ mesh, mat, offset: i * 0.06, speed: 1 });
  }

  const blastBurstCount = isSoftwareGl ? 160 : 520;
  const blastGeo = new THREE.BufferGeometry();
  const blastPos = new Float32Array(blastBurstCount * 3);
  const blastVel = new Float32Array(blastBurstCount * 3);
  for (let i = 0; i < blastBurstCount; i++) {
    const v = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
    ).normalize();
    const s = 2400 + Math.random() * 9000;
    blastVel[i * 3] = v.x * s;
    blastVel[i * 3 + 1] = v.y * s;
    blastVel[i * 3 + 2] = v.z * s;
    blastPos[i * 3] = v.x * 200;
    blastPos[i * 3 + 1] = v.y * 200;
    blastPos[i * 3 + 2] = v.z * 200;
  }
  blastGeo.setAttribute('position', new THREE.BufferAttribute(blastPos, 3));
  const blastBurstMat = new THREE.PointsMaterial({
    size: isSoftwareGl ? 220 : 160,
    map: moteTex,
    color: hdrColor(0xfff0cc, 2.6),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    fog: false,
  });
  const blastBurst = new THREE.Points(blastGeo, blastBurstMat);
  blastBurst.position.copy(BLAST_CENTER);
  blastBurst.frustumCulled = false;
  blast.add(blastBurst);

  // ---------------------------------------------------------------------
  // Mega Cel ascension tableau (post-defeat cutscene)
  // ---------------------------------------------------------------------
  const mega = new THREE.Group();
  mega.name = 'mega_cel_ascension';
  mega.position.copy(EDGE_OF_UNIVERSE_POS).add(MEGA_CEL_OFFSET);
  mega.visible = false;
  root.add(mega);

  const megaBodyMat = makeCelestialMaterial(megaUniforms, {
    deep: 0x020106,
    mid: 0x140627,
    hot: 0xa855f7,
    rim: 0xffe0a8,
    noiseScale: 0.0016,
    veinFreq: 0.016,
    flow: 0.5,
    octaves: 2,
  });
  const megaRobeMat = makeCelestialMaterial(megaUniforms, {
    deep: 0x020008,
    mid: 0x1d0742,
    hot: 0xc084fc,
    rim: 0x7dd3fc,
    alpha: 0.92,
    noiseScale: 0.0009,
    veinFreq: 0.006,
    flow: 1.4,
    octaves: 2,
    transparent: true,
    side: THREE.DoubleSide,
  });
  const megaGold = new THREE.MeshBasicMaterial({ color: hdrColor(0xffe0a8, 2.0), fog: false });

  const megaRobe = new THREE.Mesh(
    new THREE.ConeGeometry(2100, 4200, 40, 1, true),
    megaRobeMat,
  );
  megaRobe.position.y = 1200;
  mega.add(megaRobe);

  const megaTorso = new THREE.Mesh(new THREE.CapsuleGeometry(760, 2200, 10, 26), megaBodyMat);
  megaTorso.position.y = 2800;
  mega.add(megaTorso);

  const megaHead = new THREE.Mesh(new THREE.IcosahedronGeometry(560, 4), megaBodyMat);
  megaHead.position.y = 5000;
  mega.add(megaHead);

  const megaCrown = new THREE.Mesh(new THREE.TorusGeometry(700, 58, 8, 84), megaGold);
  megaCrown.position.y = 5420;
  megaCrown.rotation.x = Math.PI / 2;
  mega.add(megaCrown);

  const megaCrownRing = new THREE.Mesh(
    new THREE.TorusGeometry(930, 12, 6, 96),
    additiveBasic(0xffe0a8, 0.7, 2.4),
  );
  megaCrownRing.position.y = 5460;
  megaCrownRing.rotation.x = Math.PI / 2 - 0.1;
  mega.add(megaCrownRing);

  const megaCrownRing2 = new THREE.Mesh(
    new THREE.TorusGeometry(1180, 8, 6, 96),
    additiveBasic(0xc084fc, 0.55, 2.2),
  );
  megaCrownRing2.position.y = 5520;
  megaCrownRing2.rotation.set(Math.PI / 2 - 0.22, 0.3, 0);
  mega.add(megaCrownRing2);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const gem = glowSprite(glowTex, i % 2 === 0 ? 0xffe6be : 0x9b5cff, 0.85, 2.4);
    gem.position.set(Math.cos(a) * 720, 5420, Math.sin(a) * 720);
    gem.scale.setScalar(420);
    mega.add(gem);
  }

  const megaHalo = new THREE.Mesh(
    new THREE.TorusGeometry(980, 34, 8, 96),
    additiveBasic(0xffd28a, 0.62, 2.1),
  );
  megaHalo.position.set(0, 5260, -420);
  megaHalo.rotation.x = 0.18;
  mega.add(megaHalo);

  const megaHalo2 = new THREE.Mesh(
    new THREE.TorusGeometry(1380, 16, 6, 96),
    additiveBasic(0xd8b4fe, 0.4, 2.0),
  );
  megaHalo2.position.set(0, 5320, -520);
  megaHalo2.rotation.set(0.28, 0.1, 0);
  mega.add(megaHalo2);

  const megaEyeL = new THREE.Mesh(new THREE.SphereGeometry(62, 14, 10), eyeMat);
  megaEyeL.position.set(-180, 5060, 470);
  mega.add(megaEyeL);
  const megaEyeR = new THREE.Mesh(new THREE.SphereGeometry(62, 14, 10), eyeMat);
  megaEyeR.position.set(180, 5060, 470);
  mega.add(megaEyeR);
  const megaEyeGlowL = glowSprite(glowTex, 0xffffff, 0.9, 2.6);
  megaEyeGlowL.position.set(-180, 5060, 540);
  megaEyeGlowL.scale.setScalar(520);
  mega.add(megaEyeGlowL);
  const megaEyeGlowR = glowSprite(glowTex, 0xffffff, 0.9, 2.6);
  megaEyeGlowR.position.set(180, 5060, 540);
  megaEyeGlowR.scale.setScalar(520);
  mega.add(megaEyeGlowR);

  const megaArmL = new THREE.Mesh(new THREE.CylinderGeometry(210, 300, 2200, 14), megaBodyMat);
  megaArmL.position.set(-1250, 3200, 220);
  megaArmL.rotation.z = 0.28;
  mega.add(megaArmL);
  const megaArmR = new THREE.Mesh(new THREE.CylinderGeometry(210, 300, 2600, 14), megaBodyMat);
  megaArmR.position.set(1720, 3050, 760);
  megaArmR.rotation.z = -0.95;
  megaArmR.rotation.x = 0.18;
  mega.add(megaArmR);

  const megaHand = new THREE.Mesh(new THREE.BoxGeometry(980, 540, 460), megaBodyMat);
  megaHand.position.set(2450, 2120, 1240);
  megaHand.rotation.z = -0.25;
  mega.add(megaHand);

  const megaPalmGlow = glowSprite(glowTex, 0xffe0a8, 0.4, 2.0);
  megaPalmGlow.position.set(2450, 2100, 1240);
  megaPalmGlow.scale.setScalar(2600);
  mega.add(megaPalmGlow);

  // Light rays erupting from behind the Mega Cel.
  const megaRays = new THREE.Mesh(
    new THREE.PlaneGeometry(15000, 15000),
    new THREE.MeshBasicMaterial({
      map: rayTex,
      color: hdrColor(0xffe6be, 1.25),
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  megaRays.position.set(0, 4300, -2400);
  mega.add(megaRays);

  const megaNebula = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: nebulaTex,
      color: hdrColor(0xa855f7, 1.4),
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  megaNebula.position.set(0, 3200, -3200);
  megaNebula.scale.setScalar(30000);
  mega.add(megaNebula);

  const orbUniforms = {
    uTime: { value: 0 },
    uMap: { value: galaxyTex as THREE.Texture },
    uOpacity: { value: 1 },
    uTint: { value: hdrColor(0xffc98a, 1.4) },
  };
  const universeOrb = new THREE.Mesh(
    new THREE.SphereGeometry(1150, isSoftwareGl ? 32 : 64, isSoftwareGl ? 20 : 48),
    new THREE.ShaderMaterial({
      uniforms: orbUniforms,
      vertexShader: CELESTIAL_VERT,
      fragmentShader: ORB_FRAGMENT,
      transparent: true,
      fog: false,
    }),
  );
  universeOrb.position.set(2500, 3150, 1320);
  mega.add(universeOrb);

  const universeGlow = glowSprite(glowTex, 0xffe6be, 0.5, 1.7);
  universeGlow.position.copy(universeOrb.position);
  universeGlow.scale.setScalar(3300);
  mega.add(universeGlow);

  const universeShell = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 18, 12),
    new THREE.MeshBasicMaterial({
      color: hdrColor(0x8b5cf6, 1.3),
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      wireframe: true,
      depthWrite: false,
      fog: false,
    }),
  );
  universeShell.position.copy(universeOrb.position);
  mega.add(universeShell);

  const universeShell2 = new THREE.Mesh(
    new THREE.SphereGeometry(1850, 40, 26),
    new THREE.MeshBasicMaterial({
      color: hdrColor(0xffd7a0, 1.5),
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
    }),
  );
  universeShell2.position.copy(universeOrb.position);
  mega.add(universeShell2);

  const universeDust = new THREE.Group();
  universeDust.position.copy(universeOrb.position);
  mega.add(universeDust);
  const dustGeo2 = new THREE.BufferGeometry();
  const dustCount2 = isSoftwareGl ? 320 : 1500;
  const dustPos2 = new Float32Array(dustCount2 * 3);
  for (let i = 0; i < dustCount2; i++) {
    const v = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
    ).normalize();
    const r = 1500 + Math.pow(Math.random(), 0.7) * 1500;
    dustPos2[i * 3] = v.x * r;
    dustPos2[i * 3 + 1] = v.y * r * 0.55;
    dustPos2[i * 3 + 2] = v.z * r;
  }
  dustGeo2.setAttribute('position', new THREE.BufferAttribute(dustPos2, 3));
  const dustMat2 = new THREE.PointsMaterial({
    color: hdrColor(0xfff3d6, 1),
    size: isSoftwareGl ? 26 : 20,
    map: moteTex,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    fog: false,
  });
  universeDust.add(new THREE.Points(dustGeo2, dustMat2));

  const universeStars = new THREE.Points(
    (() => {
      const n = isSoftwareGl ? 220 : 900;
      const g = new THREE.BufferGeometry();
      const arr = new Float32Array(n * 3);
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(
          Math.random() * 2 - 1,
          Math.random() * 2 - 1,
          Math.random() * 2 - 1,
        ).normalize();
        const r = 3000 + Math.random() * 9000;
        arr[i * 3] = v.x * r;
        arr[i * 3 + 1] = v.y * r;
        arr[i * 3 + 2] = v.z * r;
        const c = i % 3 === 0 ? hdrColor(0xbfd8ff, 1) : i % 3 === 1 ? hdrColor(0xffe6be, 1) : hdrColor(0xd8b4fe, 1);
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return g;
    })(),
    new THREE.PointsMaterial({
      size: isSoftwareGl ? 60 : 46,
      map: moteTex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      vertexColors: true,
      sizeAttenuation: true,
      fog: false,
    }),
  );
  universeStars.position.copy(universeOrb.position);
  universeStars.frustumCulled = false;
  mega.add(universeStars);

  const universeFlare = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: streakTex,
      color: hdrColor(0xfff6e0, 2.6),
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  universeFlare.position.set(2500, 3150, 1470);
  universeFlare.scale.set(4200, 1100, 1);
  mega.add(universeFlare);

  const megaAura = glowSprite(glowTex, 0xa855f7, 0.36, 1.5);
  megaAura.position.set(0, 3000, -900);
  megaAura.scale.setScalar(6500);
  mega.add(megaAura);

  // ---------------------------------------------------------------------
  // Ambient animation
  // ---------------------------------------------------------------------
  let deathEventMask = 0;

  const queueMessage = (text: string) => {
    queuedMessage = text;
  };

  const takeMessage = (): string | undefined => {
    const m = queuedMessage;
    queuedMessage = null;
    return m ?? undefined;
  };

  const poseArms = (dt: number, elapsed: number) => {
    let rX = Math.sin(elapsed * 0.7) * 0.06 - rThrow * 1.35;
    let rZ = -0.24;
    let rEX = -0.09;
    let lX = Math.sin(elapsed * 0.6 + 1.4) * 0.18 - lThrow * 1.35;
    let lZ = 0.24;
    let lEX = Math.sin(elapsed * 0.5) * 0.12;
    let speed = 3.4;

    if (attack) {
      switch (attack.kind) {
        case 'hand_slam': {
          if (attack.age < SLAM_IMPACT) {
            const t = Math.min(1, attack.age / SLAM_IMPACT);
            rX = -2.45 * Math.sin(t * Math.PI * 0.5);
            rZ = -0.55;
            rEX = -0.9;
            speed = 5.5;
          } else {
            rX = 0.9;
            rZ = -0.05;
            rEX = 0.06;
            speed = 22;
          }
          lZ = 0.55;
          lX = -0.3;
          break;
        }
        case 'blackhole': {
          const t = Math.min(1, attack.age / BH_THROW);
          rX = -1.7 * Math.sin(t * Math.PI * 0.5);
          rZ = -0.72;
          rEX = -0.5;
          speed = 4.6;
          break;
        }
        case 'planet_barrage': {
          rX = -1.05;
          rZ = -0.45;
          rEX = -0.4;
          speed = 7;
          break;
        }
        case 'gravity_wave': {
          const t = Math.min(1, attack.age / WAVE_START);
          const swing = Math.sin(t * Math.PI * 0.5);
          rX = -0.85 * swing;
          lX = -0.85 * swing;
          rZ = -0.9;
          lZ = 0.9;
          rEX = -0.4;
          lEX = -0.4;
          speed = 3.2;
          break;
        }
        case 'rift_beam': {
          rX = -0.6;
          lX = -0.6;
          rZ = -1.05;
          lZ = 1.05;
          rEX = -0.25;
          lEX = -0.25;
          speed = 3.6;
          break;
        }
        case 'world_crash': {
          lX = -1.5;
          lZ = 0.7;
          lEX = -0.6;
          rX = -0.22;
          speed = 4.4;
          break;
        }
      }
    }

    rightArm.shoulder.rotation.x = THREE.MathUtils.damp(rightArm.shoulder.rotation.x, rX, speed, dt);
    rightArm.shoulder.rotation.z = THREE.MathUtils.damp(rightArm.shoulder.rotation.z, rZ, speed, dt);
    rightArm.elbow.rotation.x = THREE.MathUtils.damp(rightArm.elbow.rotation.x, rEX, speed, dt);
    leftArm.shoulder.rotation.x = THREE.MathUtils.damp(leftArm.shoulder.rotation.x, lX, speed, dt);
    leftArm.shoulder.rotation.z = THREE.MathUtils.damp(leftArm.shoulder.rotation.z, lZ, speed, dt);
    leftArm.elbow.rotation.x = THREE.MathUtils.damp(leftArm.elbow.rotation.x, lEX, speed, dt);
  };

  const animateAmbient = (elapsed: number, dt: number) => {
    shared.uTime.value = elapsed;
    shared.uPulse.value = 0.4 + Math.sin(elapsed * 2.1) * 0.18 + hitFlash * 0.5 + surge * 0.5;
    shared.uRage.value = rageAmount;
    shared.uHit.value = hitFlash;

    const rage = rageAmount;

    if (!ascending) {
      being.position.y = BEING_ORIGIN.y + Math.sin(elapsed * 0.85) * 4.5;
      being.rotation.z = Math.sin(elapsed * 0.31) * 0.012;
    }
    torso.rotation.z = Math.sin(elapsed * 0.52) * 0.035;
    head.rotation.y = Math.sin(elapsed * 0.4) * 0.16;
    head.rotation.x = Math.sin(elapsed * 0.31) * 0.06;
    crown.rotation.z += dt * (0.28 + rage * 0.45);
    crownHalo.rotation.z -= dt * (0.2 + rage * 0.6);
    headHaloRing.rotation.z += dt * (0.18 + rage * 0.35);
    headHalo.material.opacity = 0.42 + Math.sin(elapsed * 1.7) * 0.12 + rage * 0.22 + hitFlash * 0.3;
    headHalo.scale.setScalar(170 + Math.sin(elapsed * 1.2) * 14);

    robe.rotation.y += dt * 0.06;
    veilInner.rotation.y -= dt * 0.12;
    veilOuter.rotation.y += dt * 0.08;

    aura.material.opacity = 0.2 + Math.sin(elapsed * 1.4) * 0.06 + rage * 0.14;
    aura.scale.setScalar(300 + Math.sin(elapsed * 1.1) * 16 + rage * 60);
    innerAura.material.opacity = 0.15 + Math.sin(elapsed * 2.3 + 1) * 0.05 + rage * 0.12;
    innerAura.scale.setScalar(190 + Math.sin(elapsed * 1.9) * 12 + rage * 40);

    chestCore.scale.setScalar(1 + Math.sin(elapsed * 4.2) * 0.1 + hitFlash * 0.35);
    chestCoreHalo.material.opacity = 0.68 + Math.sin(elapsed * 3.1) * 0.12 + rage * 0.18;
    chestCoreHalo.scale.setScalar(68 + Math.sin(elapsed * 2.7) * 6 + rage * 16);
    chestRingA.rotation.z += dt * (0.9 + rage * 1.4);
    chestRingA.rotation.y += dt * 0.4;
    chestRingB.rotation.z -= dt * (0.7 + rage * 1.1);
    chestRingB.rotation.x += dt * 0.3;

    eyeGlowL.material.opacity = 0.5 + Math.sin(elapsed * 5.4) * 0.16 + rage * 0.2;
    eyeGlowR.material.opacity = 0.5 + Math.sin(elapsed * 5.4 + 1.2) * 0.16 + rage * 0.2;

    rightArm.upperRing.rotation.z += dt * 1.4;
    leftArm.upperRing.rotation.z -= dt * 1.4;

    for (let i = 0; i < bodyRings.length; i++) {
      const ring = bodyRings[i];
      ring.rotation.z += dt * (0.25 + i * 0.18 + rage * 0.55);
      ring.rotation.y += dt * (0.12 + i * 0.1);
      (ring.material as THREE.MeshBasicMaterial).opacity =
        0.18 + Math.sin(elapsed * 1.4 + i) * 0.07 + rage * 0.22;
    }

    // -- Throne ------------------------------------------------------
    for (let i = 0; i < throneRings.length; i++) {
      const ring = throneRings[i];
      ring.rotation.z += dt * (0.1 + i * 0.06 + rage * 0.18);
      ring.rotation.y += dt * (0.05 + i * 0.03);
      (ring.material as THREE.MeshBasicMaterial).opacity =
        0.22 + Math.sin(elapsed * 0.9 + i) * 0.1 + rage * 0.16;
    }
    for (let i = 0; i < runeBands.length; i++) {
      (runeBands[i].material as THREE.MeshBasicMaterial).opacity =
        0.22 + (Math.sin(elapsed * 2.1 + i * 0.8) * 0.5 + 0.5) * 0.45 + rage * 0.2;
    }
    for (let i = 0; i < runePanels.length; i++) {
      (runePanels[i].material as THREE.MeshBasicMaterial).opacity =
        0.25 + (Math.sin(elapsed * 1.8 + i * 0.9) * 0.5 + 0.5) * 0.5;
    }
    for (let i = 0; i < beamCones.length; i++) {
      (beamCones[i].material as THREE.MeshBasicMaterial).opacity =
        0.06 + (Math.sin(elapsed * 1.1 + i * 1.3) * 0.5 + 0.5) * 0.08 + rage * 0.05;
    }
    for (let i = 0; i < daisRings.length; i++) {
      (daisRings[i].material as THREE.MeshBasicMaterial).opacity =
        daisSpecs[i][3] * (0.62 + Math.sin(elapsed * 1.3 + i * 1.1) * 0.3 + rage * 0.25);
    }
    for (const shard of shards) {
      shard.rotation.x += dt * 0.12;
      shard.rotation.y += dt * 0.08;
    }
    for (let i = 0; i < captiveBodies.length; i++) {
      const b = captiveBodies[i];
      const a = b.phase + elapsed * b.speed;
      b.group.position.set(
        Math.cos(a) * b.radius,
        b.yOffset + Math.sin(elapsed * 0.4 + i) * 12,
        Math.sin(a) * b.radius,
      );
      b.mesh.rotation.y += dt * (0.8 + rage * 0.6);
      if (b.ring) b.ring.rotation.z += dt * 0.6;
      b.halo.material.opacity = 0.26 + Math.sin(elapsed * 2.2 + i) * 0.09;
    }

    for (const st of strands) {
      st.mat.opacity = st.opacity * (0.45 + (Math.sin(elapsed * 2.4 + st.phase) * 0.5 + 0.5) * 1.15 + rage * 0.4);
    }

    // -- Motes -------------------------------------------------------
    for (let i = 0; i < moteCount; i++) {
      const radius = moteParams[i * 5];
      const speed = moteParams[i * 5 + 1] * (1 + rage * 0.55);
      const phase = moteParams[i * 5 + 2];
      const tilt = moteParams[i * 5 + 3];
      const yOff = moteParams[i * 5 + 4];
      const a = phase + elapsed * speed;
      motePos[i * 3] = Math.cos(a) * radius;
      motePos[i * 3 + 1] = yOff + Math.sin(a * 1.7 + tilt) * 40;
      motePos[i * 3 + 2] = Math.sin(a) * radius * 0.82;
    }
    (moteGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    dustGroup.rotation.y += dt * 0.035;
    dustMat.opacity = 0.36 + Math.sin(elapsed * 0.7) * 0.1 + rage * 0.16;

    // -- Rift --------------------------------------------------------
    rift.rotation.z += dt * 0.015;
    riftInner.rotation.z -= dt * 0.022;
    riftRays.rotation.z += dt * 0.01;
    riftRays2.rotation.z -= dt * 0.016;
    riftWash.material.rotation += dt * 0.006;
    (riftWash.material as THREE.SpriteMaterial).opacity = 0.4 + Math.sin(elapsed * 0.55) * 0.1 + rage * 0.16;
    (riftCore.material as THREE.SpriteMaterial).opacity = 0.22 + Math.sin(elapsed * 1.1) * 0.06 + rage * 0.1;

    chestLight.intensity = 70000 + Math.sin(elapsed * 3.4) * 14000 + hitFlash * 90000 + rage * 40000;
    crownLight.intensity = 45000 + Math.sin(elapsed * 2.1) * 9000 + rage * 26000;
    riftLight.intensity = 100000 + Math.sin(elapsed * 0.7) * 24000 + rage * 30000;

    // -- Arms --------------------------------------------------------
    rThrow = Math.max(0, rThrow - dt * 3.4);
    lThrow = Math.max(0, lThrow - dt * 3.4);
    if (!ascending) poseArms(dt, elapsed);

    const bhCharge = attack && attack.kind === 'blackhole' ? Math.min(1, attack.age / BH_THROW) : 0;
    const slamCharge = attack && attack.kind === 'hand_slam' ? Math.min(1, attack.age / SLAM_IMPACT) : 0;
    const crashCharge = attack && attack.kind === 'world_crash' ? Math.min(1, attack.age / CRASH_LAUNCH) : 0;
    rightArm.castGlow.material.opacity = Math.max(bhCharge * 0.95, slamCharge * 0.85, rThrow * 0.6);
    rightArm.castGlow.scale.setScalar(130 + bhCharge * 220 + slamCharge * 150);
    leftArm.castGlow.material.opacity = Math.max(crashCharge * 0.9, lThrow * 0.55);
    leftArm.castGlow.scale.setScalar(120 + crashCharge * 220);
    rightArm.handGlow.material.opacity = 0.35 + bhCharge * 0.5 + slamCharge * 0.4 + hitFlash * 0.2;
    leftArm.handGlow.material.opacity = 0.35 + crashCharge * 0.5;

    // -- Breathing aura pulses --------------------------------------
    ambientPulseTimer -= dt;
    if (ambientPulseTimer <= 0) {
      ambientPulseTimer = (isSoftwareGl ? 3.8 : 2.5) - rage * 0.9;
      spawnSpritePulse(being, new THREE.Vector3(0, 108, 10), 0xffcf8a, 90, 560 + rage * 240, 1.5, 0.44);
      if (!isSoftwareGl) {
        spawnSpritePulse(being, new THREE.Vector3(0, 168, -20), 0xb98cff, 120, 460, 1.9, 0.26);
      }
    }
  };

  // ---------------------------------------------------------------------
  // Attack patterns
  // ---------------------------------------------------------------------
  const ATTACK_HINTS: Record<AttackKind, string> = {
    planet_barrage: 'WORLD BARRAGE INBOUND',
    blackhole: 'SINGULARITY GATHERING',
    hand_slam: 'HAND SLAM CHARGING',
    gravity_wave: 'GRAVITY WAVE EXPANDING',
    rift_beam: 'RIFT BEAM SWEEPING',
    world_crash: 'CAPTIVE WORLDS FALLING',
  };

  const attackPool = (phase: number): AttackKind[] => {
    if (phase <= 1) return ['planet_barrage', 'blackhole', 'hand_slam'];
    if (phase === 2) return ['planet_barrage', 'blackhole', 'hand_slam', 'gravity_wave', 'rift_beam'];
    return [
      'planet_barrage',
      'blackhole',
      'hand_slam',
      'gravity_wave',
      'rift_beam',
      'world_crash',
    ];
  };

  const attackDuration = (kind: AttackKind): number => {
    switch (kind) {
      case 'planet_barrage':
        return 3.7;
      case 'blackhole':
        return 4.1;
      case 'hand_slam':
        return 3.9;
      case 'gravity_wave':
        return 4.3;
      case 'rift_beam':
        return 4.7;
      case 'world_crash':
        return 5.1;
    }
  };

  const pickAttack = (phase: number): AttackKind => {
    const pool = attackPool(phase).filter((k) => k !== lastAttack);
    const list = pool.length > 0 ? pool : attackPool(phase);
    return list[Math.floor(Math.random() * list.length)];
  };

  const beginAttack = (kind: AttackKind, playerLocal: THREE.Vector3) => {
    const target = new THREE.Vector3(
      THREE.MathUtils.clamp(playerLocal.x, -1900, 1900),
      THREE.MathUtils.clamp(playerLocal.y, -80, 760),
      THREE.MathUtils.clamp(playerLocal.z, -1900, 2400),
    );
    const targets = [target.clone()];
    if (kind === 'world_crash') {
      for (let i = 0; i < 2; i++) {
        targets.push(
          new THREE.Vector3(
            THREE.MathUtils.clamp(playerLocal.x + (Math.random() - 0.5) * 1000, -1900, 1900),
            THREE.MathUtils.clamp(playerLocal.y + (Math.random() - 0.5) * 520, -80, 900),
            THREE.MathUtils.clamp(playerLocal.z + (Math.random() - 0.5) * 1000, -1900, 2400),
          ),
        );
      }
    }
    attack = {
      kind,
      age: 0,
      duration: attackDuration(kind),
      events: 0,
      target,
      targets,
      hitDone: false,
      side: throwSide,
      pendingDamage: 0,
    };
    lastAttack = kind;

    switch (kind) {
      case 'planet_barrage':
        queueMessage('THE BEING UNMAKES WORLDS — DODGE THE BARRAGE');
        break;
      case 'blackhole':
        queueMessage('A SINGULARITY GATHERS IN THE BEING\'S PALM — MOVE CEL');
        break;
      case 'hand_slam':
        queueMessage('THE BEING RAISES ITS HAND — CLEAR THE SHOCKWAVE');
        spawnRingFx({
          center: target,
          from: 40,
          to: 300,
          life: SLAM_IMPACT,
          hex: 0xffb347,
          opacity: 0.85,
          boost: 2.1,
        });
        spawnRingFx({
          center: target,
          from: 20,
          to: 170,
          life: SLAM_IMPACT * 1.25,
          hex: 0xfff2cc,
          opacity: 0.55,
          boost: 2.3,
        });
        break;
      case 'gravity_wave':
        queueMessage('GRAVITY BENDS — RIDE THE WAVE OR BE CRUSHED');
        break;
      case 'rift_beam':
        queueMessage('THE RIFT OPENS — THE LIGHT OF THE END WILL SWEEP');
        spawnBeam(target);
        break;
      case 'world_crash':
        queueMessage('CAPTIVE WORLDS ARE HURLED FROM THE THRONE');
        for (const t of targets) {
          spawnRingFx({
            center: t,
            from: 30,
            to: 230,
            life: CRASH_LAUNCH,
            hex: 0xc084fc,
            opacity: 0.5,
            boost: 1.9,
          });
        }
        break;
    }
  };

  const runAttack = (dt: number, playerLocal: THREE.Vector3) => {
    if (!attack) return;
    attack.age += dt;
    const events = attack.events;

    switch (attack.kind) {
      case 'planet_barrage': {
        if (attack.age >= 1.05 && (events & 1) === 0) {
          attack.events |= 1;
          rThrow = 1;
          spawnProjectile('planet');
        }
        if (attack.age >= 1.45 && (events & 2) === 0) {
          attack.events |= 2;
          lThrow = 1;
          spawnProjectile('planet');
        }
        if (attack.age >= 1.85 && (events & 4) === 0) {
          attack.events |= 4;
          rThrow = 1;
          spawnProjectile('planet');
        }
        if (phaseIndex >= 3 && attack.age >= 2.25 && (events & 8) === 0) {
          attack.events |= 8;
          lThrow = 1;
          spawnProjectile('planet');
        }
        break;
      }
      case 'blackhole': {
        if (attack.age >= BH_THROW && (events & 1) === 0) {
          attack.events |= 1;
          rThrow = 1;
          spawnProjectile('blackhole');
        }
        break;
      }
      case 'hand_slam': {
        if (attack.age >= SLAM_IMPACT && (events & 1) === 0) {
          attack.events |= 1;
          const center = attack.target;
          const impactDist = playerLocal.distanceTo(center);
          if (impactDist < 330 && !attack.hitDone) {
            attack.hitDone = true;
            attack.pendingDamage += 30;
            queuedMessage = 'THE HAND OF THE END SLAMS CEL INTO THE VOID';
          }
          spawnRingFx({
            center,
            from: 90,
            to: 700,
            life: 1.15,
            hex: 0xffcf8a,
            opacity: 0.95,
            boost: 2.5,
          });
          spawnRingFx({
            center,
            from: 40,
            to: 360,
            life: 0.75,
            hex: 0xffffff,
            opacity: 0.85,
            boost: 2.7,
          });
          spawnRingFx({
            center: new THREE.Vector3(center.x, -120, center.z),
            from: 60,
            to: 1700,
            life: 1.9,
            hex: 0x7dd3fc,
            opacity: 0.38,
            boost: 1.8,
          });
          spawnBurst(center, 0xffd7a0, 96, 680, 1.15, isSoftwareGl ? 28 : 18);
          spawnSpritePulse(arena, center, 0xfff2cc, 140, 1300, 1.0, 0.6);
        }
        break;
      }
      case 'gravity_wave': {
        if (attack.age >= WAVE_START && (events & 1) === 0) {
          attack.events |= 1;
          spawnWave(phaseIndex >= 3);
          spawnSpritePulse(
            arena,
            new THREE.Vector3(0, 150, -20),
            0xffd7a0,
            220,
            1800,
            1.2,
            0.55,
          );
        }
        if (phaseIndex >= 3 && attack.age >= WAVE_START + 1.15 && (events & 2) === 0) {
          attack.events |= 2;
          spawnWave(true);
        }
        break;
      }
      case 'rift_beam': {
        if (attack.age >= BEAM_FIRE && (events & 1) === 0) {
          attack.events |= 1;
          spawnBurst(attack.target, 0x7dd3fc, 70, 460, 0.9, 20);
        }
        break;
      }
      case 'world_crash': {
        if (attack.age >= CRASH_LAUNCH && (events & 1) === 0) {
          attack.events |= 1;
          const n = phaseIndex >= 3 ? 3 : 2;
          for (let i = 0; i < n; i++) {
            const side = i % 2 === 0 ? 1 : -1;
            const origin = new THREE.Vector3(
              side * (380 + i * 70),
              620 + i * 90,
              -260 + i * 70,
            );
            spawnProjectile('captive', origin);
          }
          spawnBurst(new THREE.Vector3(0, 620, -220), 0xc084fc, 80, 560, 1.0, 22);
        }
        break;
      }
    }
  };

  const updateBeam = (dt: number, playerLocal: THREE.Vector3): number => {
    if (!beam) return 0;
    beam.age += dt;

    const track = beam.age < BEAM_FIRE ? 150 : 45;
    const dx = playerLocal.x - beam.target.x;
    const dz = playerLocal.z - beam.target.z;
    const d = Math.hypot(dx, dz);
    if (d > 1) {
      const step = Math.min(d, track * dt);
      beam.target.x += (dx / d) * step;
      beam.target.z += (dz / d) * step;
    }
    beam.group.position.set(beam.target.x, 0, beam.target.z);

    const charge = THREE.MathUtils.clamp(beam.age / BEAM_FIRE, 0, 1);
    const firing = beam.age >= BEAM_FIRE && beam.age < BEAM_STOP;
    const after = THREE.MathUtils.clamp((beam.age - BEAM_STOP) / 0.7, 0, 1);
    const width = firing ? 1 : 0.1 + charge * 0.1;
    const flicker = 0.85 + Math.sin(beam.age * 26) * 0.15;

    beam.core.scale.set(width, 1, width);
    beam.glow.scale.set(width * (firing ? 1.35 : 1), 1, width * (firing ? 1.35 : 1));
    beam.coreMat.opacity = (firing ? 0.95 : charge * 0.5) * (1 - after) * flicker;
    beam.glowMat.opacity = (firing ? 0.6 : charge * 0.28) * (1 - after);
    beam.ringMat.opacity = (firing ? 0.9 : 0.22 + charge * 0.55) * (1 - after);
    beam.ring.scale.setScalar(1 + charge * 0.55);
    beam.ring.rotation.z += dt * 0.8;

    if (firing && !beam.hit) {
      const hd = Math.hypot(playerLocal.x - beam.target.x, playerLocal.z - beam.target.z);
      if (hd < 105 && playerLocal.y > -400 && playerLocal.y < 2100) {
        beam.hit = true;
        return 32;
      }
    }
    return 0;
  };

  // ---------------------------------------------------------------------
  // Per-frame fight logic
  // ---------------------------------------------------------------------
  const playerLocal = new THREE.Vector3();
  const chestWorld = new THREE.Vector3();
  const headWorld = new THREE.Vector3();
  const aimWorld = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();

  const update = (
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
  ): BeingUpdateResult => {
    elapsedLocal += dt;
    if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - dt * 2.4);
    if (surge > 0) surge = Math.max(0, surge - dt * 1.1);

    const pct = hp / Math.max(1, maxHp);
    const rageTarget = active && pct <= 0.33 ? 1 : 0;
    rageAmount = THREE.MathUtils.damp(rageAmount, ascending ? 1 : rageTarget, 1.7, dt);

    animateAmbient(elapsed, dt);
    updateSpritePulses(dt);
    updateBursts(dt);

    arena.updateWorldMatrix(true, false);
    arena.worldToLocal(playerLocal.copy(playerPos));

    let totalDamage = updateRingFx(dt, active ? playerLocal : null);
    if (totalDamage > 0) queueMessage('THE SHOCKWAVE SLAMS CEL INTO THE VOID');

    if (!active) {
      if (beam) removeBeam();
      return { playerDamage: 0, gameOver: false, message: takeMessage() };
    }

    // --- Phase transitions -------------------------------------------
    const nextPhase = pct > 0.66 ? 1 : pct > 0.33 ? 2 : 3;
    if (nextPhase !== phaseIndex) {
      phaseIndex = nextPhase;
      surge = 1;
      queueMessage(
        nextPhase === 2
          ? 'THE THRONE AWAKENS — THE BEING CALLS THE RIFT'
          : 'FINAL HORIZON COLLAPSE — THE BEING IS ENRAGED',
      );
      spawnRingFx({
        center: CORE_LOCAL.clone(),
        from: 120,
        to: 950,
        life: 1.3,
        hex: nextPhase === 2 ? 0xb98cff : 0xffb347,
        opacity: 0.8,
        boost: 2.2,
      });
      spawnBurst(
        CORE_LOCAL.clone(),
        nextPhase === 2 ? 0xc084ff : 0xffcf8a,
        90,
        540,
        1.2,
        22,
      );
    }

    // --- Attack scheduler --------------------------------------------
    if (attack) {
      runAttack(dt, playerLocal);
      if (attack.pendingDamage > 0) {
        totalDamage += attack.pendingDamage;
        attack.pendingDamage = 0;
      }
      if (attack.age >= attack.duration) {
        attack = null;
        const cdBase = difficulty === 'insane' ? 1.85 : 2.7;
        const phaseCd = phaseIndex === 3 ? 0.55 : phaseIndex === 2 ? 0.8 : 1;
        attackCooldown = cdBase * phaseCd;
      }
    } else {
      if (beam) removeBeam();
      attackCooldown -= dt;
      if (attackCooldown <= 0) {
        beginAttack(pickAttack(phaseIndex), playerLocal);
      }
    }

    // --- Projectiles --------------------------------------------------
    let gameOver = false;
    const speedMul = (difficulty === 'insane' ? 1.32 : 1) * (phaseIndex >= 3 ? 1.18 : 1);
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.life -= dt;

      const dx = playerLocal.x - p.pos.x;
      const dy = playerLocal.y - p.pos.y;
      const dz = playerLocal.z - p.pos.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      tmpDir.set(dx / dist, dy / dist, dz / dist).multiplyScalar(p.speed * speedMul);

      if (p.orbit > 0) {
        p.orbit -= dt;
        const ang = dt * 2.6;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const vx = p.vel.x * cos - p.vel.z * sin;
        const vz = p.vel.x * sin + p.vel.z * cos;
        p.vel.set(vx, p.vel.y, vz).lerp(tmpDir, dt * 0.4);
      } else {
        p.vel.lerp(tmpDir, Math.min(1, dt * (p.kind === 'planet' ? 1.5 : 2.0)));
      }

      p.pos.addScaledVector(p.vel, dt);
      p.group.position.copy(p.pos);
      p.group.rotation.y += dt * p.spin;
      p.group.rotation.x += dt * p.spin * 0.6;
      p.ring.rotation.z += dt * 3.4;
      p.halo.material.opacity = 0.5 + Math.sin(p.life * 6) * 0.14;

      for (let k = p.trailArr.length - 3; k >= 3; k -= 3) {
        p.trailArr[k] = p.trailArr[k - 3];
        p.trailArr[k + 1] = p.trailArr[k - 2];
        p.trailArr[k + 2] = p.trailArr[k - 1];
      }
      p.trailArr[0] = p.pos.x;
      p.trailArr[1] = p.pos.y;
      p.trailArr[2] = p.pos.z;
      (p.trailGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

      if (dist < p.radius + 24) {
        if (p.kind === 'blackhole') {
          gameOver = true;
          queueMessage('THE BEING HURLS A SINGULARITY — CEL IS TRAPPED BEYOND TIME');
        } else {
          totalDamage += p.damage;
          queueMessage(
            p.kind === 'captive' ? 'A CAPTIVE WORLD CRUSHES CEL' : 'A THROWN WORLD SLAMS INTO CEL',
          );
        }
        spawnBurst(p.pos.clone(), p.kind === 'captive' ? 0xc084fc : 0xff8a4c, 54, 460, 0.8, 18);
        spawnRingFx({
          center: p.pos.clone(),
          from: 40,
          to: 340,
          life: 0.7,
          hex: 0xffd7a0,
          opacity: 0.6,
          boost: 1.9,
        });
        disposeProjectile(p);
        projectiles.splice(i, 1);
        continue;
      }
      if (p.life <= 0) {
        spawnRingFx({
          center: p.pos.clone(),
          from: 20,
          to: 170,
          life: 0.6,
          hex: 0x9b5cff,
          opacity: 0.28,
          boost: 1.6,
        });
        disposeProjectile(p);
        projectiles.splice(i, 1);
      }
    }

    // --- Gravity waves --------------------------------------------------
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      w.previous = w.radius;
      w.radius = Math.min(w.max, w.radius + dt * (w.damage > 18 ? 340 : 265));
      w.life -= dt;
      w.group.scale.setScalar(w.radius / 60);
      const fade = Math.max(0, 1 - w.radius / w.max);
      w.matA.opacity = fade * 0.95;
      w.matB.opacity = fade * 0.6;
      w.matShell.opacity = fade * 0.09;

      const d = Math.hypot(playerLocal.x, playerLocal.y - 150, playerLocal.z);
      if (!w.hitDone && d >= w.previous && d <= w.radius && d < w.max) {
        totalDamage += w.damage;
        w.hitDone = true;
        queueMessage('THE BEING\'S GRAVITY WAVE CRUSHES CEL');
      }
      if (w.life <= 0 || w.radius >= w.max) {
        arena.remove(w.group);
        w.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.Material | undefined;
          if (mat) mat.dispose();
        });
        waves.splice(i, 1);
      }
    }

    // --- Rift beam ------------------------------------------------------
    const beamDamage = updateBeam(dt, playerLocal);
    if (beamDamage > 0) {
      totalDamage += beamDamage;
      queueMessage('THE RIFT BEAM SEARS THROUGH CEL');
      spawnBurst(playerLocal.clone(), 0x7dd3fc, 44, 320, 0.7, 16);
    }

    return { playerDamage: totalDamage, gameOver, message: takeMessage() };
  };

  // ---------------------------------------------------------------------
  // Public behaviour
  // ---------------------------------------------------------------------
  const rigVisible = (beingVisible: boolean, throneVisible: boolean) => {
    being.visible = beingVisible;
    throne.visible = throneVisible;
    captive.visible = beingVisible;
    strandGroup.visible = beingVisible;
    moteGroup.visible = beingVisible;
    dustGroup.visible = beingVisible;
    dais.visible = throneVisible;
    riftGroup.visible = true;
    rift.visible = true;
    riftInner.visible = true;
    if (!beingVisible) {
      deathBody.visible = false;
      blast.visible = false;
      throneShardGroup.visible = false;
    }
  };

  const resetDeath = () => {
    deathBody.visible = false;
    blast.visible = false;
    throneShardGroup.visible = false;
    singularity.visible = false;
    implCloud.visible = false;
    implMat.opacity = 0;
    for (const spark of crackSparks) spark.visible = false;
    shared.uCrack.value = 0;
    shared.uDissolve.value = 0;

    for (const s of throneShards) {
      s.mesh.visible = false;
      s.mesh.position.copy(s.home);
      s.mesh.rotation.set(0, 0, 0);
    }
    throneShardMat.opacity = 1;

    for (const r of blastRings) r.mat.opacity = 0;
    (supernovaBloom.material as THREE.SpriteMaterial).opacity = 0;
    (supernovaCore.material as THREE.SpriteMaterial).opacity = 0;
    (blastWash.material as THREE.SpriteMaterial).opacity = 0;
    (lensFlare.material as THREE.SpriteMaterial).opacity = 0;
    blastBurstMat.opacity = 0;
    blastBurst.scale.setScalar(1);
    implCloud.scale.setScalar(1);
    singCore.scale.setScalar(1);
    singGlow.scale.setScalar(180);
    singRingA.scale.setScalar(1);
    singRingB.scale.setScalar(1);
    chestCore.scale.setScalar(1);
    chestCoreHalo.scale.setScalar(68);
    sparkMat.opacity = 0.95;

    being.scale.setScalar(1);
    being.position.copy(BEING_ORIGIN);
    being.rotation.set(0, 0, 0);
    energyRings.scale.setScalar(1);
    aura.scale.setScalar(500);
    innerAura.scale.setScalar(330);
    for (const st of strands) st.mesh.visible = true;

    deathEventMask = 0;
    mega.visible = false;
    mega.scale.setScalar(1);
    orbUniforms.uOpacity.value = 1;
    orbUniforms.uTime.value = 0;
    throne.visible = true;
  };

  const startFight = (mode: DifficultyMode) => {
    resetDeath();
    difficulty = mode;
    maxHp = computeBeingMaxHp(mode);
    hp = maxHp;
    active = true;
    ascending = false;
    phaseIndex = 1;
    attack = null;
    lastAttack = null;
    attackCooldown = 3.0;
    throwSide = 1;
    hitFlash = 0;
    rageAmount = 0;
    surge = 0;
    rThrow = 0;
    lThrow = 0;
    elapsedLocal = 0;
    queuedMessage = null;
    ambientPulseTimer = 2.2;
    being.visible = true;
    being.scale.setScalar(1);
    being.position.copy(BEING_ORIGIN);
    being.rotation.set(0, 0, 0);
    throne.visible = true;
    mega.visible = false;
    rigVisible(true, true);
    clearProjectiles();
    clearRingFx();
    clearSpritePulses();
    clearBursts();
    root.visible = true;
  };

  const endFight = () => {
    active = false;
    ascending = false;
    attack = null;
    clearProjectiles();
    clearRingFx();
    clearSpritePulses();
    clearBursts();
    mega.visible = false;
    root.visible = false;
  };

  const applyDamage = (amount: number) => {
    if (!active || hp <= 0 || !Number.isFinite(amount) || amount <= 0) {
      return { killed: false, hp, maxHp };
    }
    hp = Math.max(0, hp - amount);
    hitFlash = Math.min(1, hitFlash + Math.max(0.3, amount * 0.12));
    if (amount >= 2) {
      spawnSpritePulse(being, new THREE.Vector3(0, 108, 16), 0xfff2cc, 60, 420, 0.6, 0.55);
      spawnBurst(CORE_LOCAL.clone(), 0xffe6be, 40, 420, 0.6, 16);
    }
    if (hp <= 0) {
      active = false;
      return { killed: true, hp: 0, maxHp };
    }
    return { killed: false, hp, maxHp };
  };

  const getBossHud = (): BossHudInfo | null => {
    if (!active || hp <= 0) return null;
    const pct = (hp / Math.max(1, maxHp)) * 100;
    return {
      name: 'THE BEING OF THE END',
      title: 'SOVEREIGN OF THE FINAL HORIZON',
      hp,
      maxHp,
      shieldHp: 0,
      maxShieldHp: 0,
      phaseHint: attack
        ? ATTACK_HINTS[attack.kind]
        : pct > 66
          ? 'TOSSING SINGULARITIES'
          : pct > 33
            ? 'THE THRONE AWAKENS'
            : 'FINAL HORIZON COLLAPSE',
      telegraph: 'dodge_red',
    };
  };

  const getPlayerSpawn = () =>
    new THREE.Vector3(
      EDGE_OF_UNIVERSE_POS.x,
      EDGE_OF_UNIVERSE_POS.y + 190,
      EDGE_OF_UNIVERSE_POS.z + 320,
    );

  const getArenaCenter = () => EDGE_OF_UNIVERSE_POS.clone();

  const getAimPoint = () => {
    torso.getWorldPosition(aimWorld);
    return aimWorld.clone();
  };

  const sphereA = new THREE.Sphere();
  const sphereB = new THREE.Sphere();
  const ray = new THREE.Ray();
  const rayHit = new THREE.Vector3();

  const raycast = (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number | null => {
    if (!active && !ascending) return null;
    torso.getWorldPosition(chestWorld);
    head.getWorldPosition(headWorld);
    sphereA.center.copy(chestWorld);
    sphereA.radius = 105;
    sphereB.center.copy(headWorld);
    sphereB.radius = 34;
    ray.origin.copy(origin);
    ray.direction.copy(dir).normalize();
    let best: number | null = null;
    for (const sphere of [sphereA, sphereB]) {
      const hit = ray.intersectSphere(sphere, rayHit);
      if (!hit) continue;
      const dist = origin.distanceTo(hit);
      if (dist <= maxDist && (best === null || dist < best)) best = dist;
    }
    return best;
  };

  // ---------------------------------------------------------------------
  // Defeat sequence: crack -> implosion -> supernova reveal
  // ---------------------------------------------------------------------
  const startAscension = () => {
    active = false;
    ascending = true;
    attack = null;
    lastAttack = null;
    queuedMessage = null;
    clearProjectiles();
    clearRingFx();
    clearSpritePulses();
    clearBursts();
    resetDeath();
    ambientPulseTimer = 0.2;
    rageAmount = 1;
    being.visible = true;
    being.scale.setScalar(1);
    being.position.copy(BEING_ORIGIN);
    being.rotation.set(0, 0, 0);
    throne.visible = true;
    mega.visible = false;
    mega.scale.setScalar(1);
    orbUniforms.uOpacity.value = 1;
    rigVisible(true, true);
    root.visible = true;
  };

  const updateAscension = (progress: number, dt: number, elapsed: number) => {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    elapsedLocal += dt;
    if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - dt * 1.3);
    rageAmount = Math.min(1, rageAmount + dt * 2.5);

    animateAmbient(elapsed, dt);
    updateRingFx(dt, null);
    updateSpritePulses(dt);
    updateBursts(dt);

    const s1 = THREE.MathUtils.clamp(p / 0.22, 0, 1);
    const s2 = THREE.MathUtils.clamp((p - 0.22) / 0.23, 0, 1);
    const s3 = THREE.MathUtils.clamp((p - 0.45) / 0.55, 0, 1);

    shared.uCrack.value = p < 0.45 ? Math.min(1.25, s1 * 1.25) : 1.25;
    shared.uDissolve.value = p < 0.45 ? s2 : 1;

    if (p < 0.45) {
      // ---- STAGE 1: the chest core cracks, the body convulses ----
      being.visible = true;
      deathBody.visible = true;
      throneShardGroup.visible = false;
      blast.visible = false;

      const conv = Math.sin(elapsed * 27) * 0.05 * s1 * (1 - s2);
      // Scale pulses read as impact shake on the colossal body.
      const pulse = 1 + Math.sin(elapsed * 17.5) * 0.022 * s1 * (1 - s2);
      const suck = Math.pow(s2, 1.45);
      const sx = Math.max(0.03, (1 + conv) * pulse * (1 - suck * 0.97));
      const sy = Math.max(0.05, (1 - conv * 0.8) * (2 - pulse) * (1 - suck * 0.86));
      being.scale.set(
        sx,
        sy,
        Math.max(0.03, sx * (1 + Math.sin(elapsed * 9) * 0.05 * s1)),
      );
      being.position.set(
        Math.sin(elapsed * 23) * 3.2 * s1 * (1 - s2),
        BEING_ORIGIN.y + Math.sin(elapsed * 17) * 6 * s1 + s2 * 96,
        BEING_ORIGIN.z,
      );
      being.rotation.y += dt * (0.5 + s2 * 11);
      being.rotation.z = Math.sin(elapsed * 21) * 0.07 * s1 * (1 - s2);

      const armRaise = -1.55 * s1 * (1 - s2 * 0.55);
      rightArm.shoulder.rotation.x = THREE.MathUtils.damp(rightArm.shoulder.rotation.x, armRaise, 6, dt);
      leftArm.shoulder.rotation.x = THREE.MathUtils.damp(leftArm.shoulder.rotation.x, armRaise, 6, dt);
      rightArm.shoulder.rotation.z = THREE.MathUtils.damp(rightArm.shoulder.rotation.z, -0.62, 4, dt);
      leftArm.shoulder.rotation.z = THREE.MathUtils.damp(leftArm.shoulder.rotation.z, 0.62, 4, dt);
      rightArm.elbow.rotation.x = THREE.MathUtils.damp(rightArm.elbow.rotation.x, -0.5 * (1 - s2), 5, dt);
      leftArm.elbow.rotation.x = THREE.MathUtils.damp(leftArm.elbow.rotation.x, -0.5 * (1 - s2), 5, dt);

      // rings collapse inward while the aura blooms outward
      energyRings.scale.setScalar(Math.max(0.08, 1 - s1 * 0.6));
      aura.scale.setScalar(300 + s1 * 200 + Math.sin(elapsed * 5.5) * 16);
      innerAura.scale.setScalar(190 + s1 * 150);

      const crackGlow = s1 * (1 - s2 * 0.4);
      chestCore.scale.setScalar(1 + s1 * 2.8 + s2 * 4);
      (chestCoreHalo.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.72 + crackGlow * 0.6);
      chestCoreHalo.scale.setScalar(68 + s1 * 80 + s2 * 110);

      for (let i = 0; i < crackSparks.length; i++) {
        const spark = crackSparks[i];
        spark.visible = true;
        const a = (i / crackSparks.length) * Math.PI * 2 + elapsed * 0.5;
        const rr = 12 + s1 * 30;
        spark.position.set(
          CORE_LOCAL.x + Math.cos(a) * rr,
          CORE_LOCAL.y + Math.sin(a) * rr,
          CORE_LOCAL.z + 7,
        );
        spark.scale.set(0.5 + crackGlow * 1.4, 0.25 + crackGlow * 2.4, 1);
        spark.rotation.z = a - Math.PI / 2;
      }
      sparkMat.opacity = Math.min(1, 0.35 + crackGlow);

      for (const st of strands) {
        st.mesh.visible = s2 < 0.14;
        st.mat.opacity =
          (1 - s2) * (0.5 + Math.sin(elapsed * (8 + s1 * 14) + st.phase) * 0.4 + s1 * 0.7);
      }

      // ---- STAGE 2: implosion into a blinding singularity ----
      if (s2 > 0.001) {
        singularity.visible = true;
        singCore.visible = s2 < 0.99;
        singCore.scale.setScalar(0.4 + s2 * 1.9);
        singGlow.scale.setScalar(160 + s2 * 460 + Math.sin(elapsed * 13) * 18);
        (singGlow.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.45 + s2);
        singRingA.rotation.z += dt * (4 + s2 * 16);
        singRingA.scale.setScalar(0.5 + s2 * 1.2);
        singRingB.rotation.x += dt * (3 + s2 * 12);
        singRingB.scale.setScalar(0.5 + s2 * 1.5);

        implCloud.visible = true;
        for (let i = 0; i < implCount; i++) {
          const r = implRad[i] * (1 - Math.pow(s2, 0.85) * 0.95);
          const ang = implAng[i] + elapsed * (2 + s2 * 12);
          const dirX = implDir[i * 3];
          const dirZ = implDir[i * 3 + 2];
          implPos[i * 3] = dirX * r * Math.cos(ang) - dirZ * r * Math.sin(ang);
          implPos[i * 3 + 1] = implDir[i * 3 + 1] * r + Math.sin(ang * 2) * 20;
          implPos[i * 3 + 2] = dirX * r * Math.sin(ang) + dirZ * r * Math.cos(ang);
        }
        (implGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        implMat.opacity = Math.min(1, s2 * 2.2) * (1 - s2 * 0.25);
      } else {
        singularity.visible = false;
        implCloud.visible = false;
        implMat.opacity = 0;
      }

      // the throne shatters outward
      if (s2 > 0.04) {
        throne.visible = false;
        throneShardGroup.visible = true;
        const t = s2 * s2 * 3.2;
        for (const s of throneShards) {
          s.mesh.visible = true;
          s.mesh.position.copy(s.home).addScaledVector(s.vel, t);
          s.mesh.rotation.x += s.spin.x * dt;
          s.mesh.rotation.y += s.spin.y * dt;
          s.mesh.rotation.z += s.spin.z * dt;
        }
        throneShardMat.opacity = Math.max(0, 1 - s2 * 0.7);
      }

      // one-shot shockwave rings / bursts
      if (s1 > 0.55 && (deathEventMask & 1) === 0) {
        deathEventMask |= 1;
        spawnRingFx({
          center: CORE_LOCAL.clone(),
          from: 120,
          to: 1100,
          life: 1.4,
          hex: 0xfff2cc,
          opacity: 0.7,
          boost: 2.4,
        });
        spawnSpritePulse(being, new THREE.Vector3(0, 106, 20), 0xffffff, 120, 760, 0.9, 0.8);
      }
      // the light strands snap loose in the first instant of the implosion
      if (s2 > 0.03 && (deathEventMask & 8) === 0) {
        deathEventMask |= 8;
        spawnBurst(new THREE.Vector3(35, 248, 10), 0xffcf8a, 60, 520, 0.7, 16);
        spawnBurst(new THREE.Vector3(-35, 248, 10), 0xffcf8a, 60, 520, 0.7, 16);
        spawnBurst(new THREE.Vector3(0, 290, 0), 0x7dd3fc, 50, 620, 0.7, 18);
      }
      if (s2 > 0.35 && (deathEventMask & 2) === 0) {
        deathEventMask |= 2;
        spawnRingFx({
          center: CORE_LOCAL.clone(),
          from: 80,
          to: 900,
          life: 0.9,
          hex: 0xb98cff,
          opacity: 0.6,
          boost: 2.2,
        });
        spawnBurst(CORE_LOCAL.clone(), 0xffe6be, 110, 560, 1.0, 20);
      }
      if (s2 > 0.6 && (deathEventMask & 16) === 0) {
        deathEventMask |= 16;
        spawnRingFx({
          center: CORE_LOCAL.clone(),
          from: 40,
          to: 520,
          life: 0.8,
          hex: 0xfff2cc,
          opacity: 0.5,
          boost: 2.4,
        });
      }
      if (s2 > 0.82 && (deathEventMask & 4) === 0) {
        deathEventMask |= 4;
        spawnBurst(CORE_LOCAL.clone(), 0xffffff, 150, 940, 0.9, 24);
      }
    }

    // ---- STAGE 3: supernova bloom then the Mega Cel reveal ----
    if (p >= 0.45) {
      being.visible = false;
      throne.visible = false;
      blast.visible = true;
      throneShardGroup.visible = s3 < 0.55;
      if (s3 >= 0.55) {
        for (const s of throneShards) s.mesh.visible = false;
      } else {
        for (const s of throneShards) {
          s.mesh.position.addScaledVector(s.vel, dt * 0.55);
          s.mesh.rotation.x += s.spin.x * dt;
          s.mesh.rotation.y += s.spin.y * dt;
          s.mesh.rotation.z += s.spin.z * dt;
        }
      }

      const flashT = THREE.MathUtils.clamp((p - 0.45) / 0.24, 0, 1);
      const fadeT = THREE.MathUtils.clamp((p - 0.56) / 0.26, 0, 1);
      const revealT = THREE.MathUtils.clamp((p - 0.52) / 0.4, 0, 1);

      // The dying singularity flares once and hands its light to the bloom.
      if (p < 0.53) {
        const flare = THREE.MathUtils.clamp((p - 0.45) / 0.08, 0, 1);
        deathBody.visible = true;
        singCore.visible = false;
        singGlow.scale.setScalar(700 + flare * 9000);
        (singGlow.material as THREE.SpriteMaterial).opacity = (1 - flare) * 0.95;
        singRingA.scale.setScalar(1.6 + flare * 6);
        singRingB.scale.setScalar(1.9 + flare * 8);
        singRingA.rotation.z += dt * 22;
        singRingB.rotation.x += dt * 16;
        for (let i = 0; i < implCount; i++) {
          const r = implRad[i] * 0.05;
          const ang = implAng[i] + elapsed * 22;
          const dirX = implDir[i * 3];
          const dirZ = implDir[i * 3 + 2];
          implPos[i * 3] = dirX * r * Math.cos(ang) - dirZ * r * Math.sin(ang);
          implPos[i * 3 + 1] = implDir[i * 3 + 1] * r;
          implPos[i * 3 + 2] = dirX * r * Math.sin(ang) + dirZ * r * Math.cos(ang);
        }
        (implGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        implMat.opacity = (1 - flare) * 0.75;
      } else {
        deathBody.visible = false;
        implMat.opacity = 0;
      }

      supernovaBloom.scale.setScalar(1000 + Math.pow(flashT, 0.6) * 46000);
      (supernovaBloom.material as THREE.SpriteMaterial).opacity =
        Math.max(0, 1 - fadeT) * (0.45 + flashT * 0.5);
      supernovaCore.scale.setScalar(500 + flashT * 6000);
      (supernovaCore.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - fadeT) * 0.9;
      (blastWash.material as THREE.SpriteMaterial).opacity = Math.max(0, 0.5 - fadeT * 0.46);
      blastWash.scale.setScalar(30000 + flashT * 40000);

      for (const r of blastRings) {
        const t = THREE.MathUtils.clamp((p - 0.45 - r.offset) / 0.42, 0, 1);
        const eased = 1 - Math.pow(1 - t, 2.0);
        r.mesh.scale.setScalar(1 + eased * 22);
        r.mat.opacity = Math.max(0, (1 - t) * 0.4 * (1 - s3 * 0.3));
        r.mesh.rotation.z += dt * 0.25;
      }

      blastBurst.scale.setScalar(1 + flashT * 16);
      blastBurstMat.opacity = Math.max(0, (1 - fadeT) * 0.95);

      const flareT = THREE.MathUtils.clamp((p - 0.7) / 0.22, 0, 1);
      (lensFlare.material as THREE.SpriteMaterial).opacity = flareT * 0.55;
      lensFlare.scale.set(5000 + flareT * 4200, (5000 + flareT * 4200) * 0.24, 1);
      lensFlare.material.rotation = Math.sin(elapsed * 0.3) * 0.05;

      mega.visible = revealT > 0.001;
      const eased = revealT * revealT * (3 - 2 * revealT);
      mega.scale.setScalar(0.78 + eased * 0.22);
      mega.rotation.y = -0.32 + eased * 0.22 + Math.sin(elapsed * 0.12) * 0.02;

      orbUniforms.uTime.value = elapsed;
      orbUniforms.uOpacity.value = Math.min(1, revealT * 1.6);
      universeOrb.rotation.y += dt * 0.16;
      universeShell.rotation.y -= dt * 0.1;
      universeShell2.rotation.y += dt * 0.05;
      universeShell2.scale.setScalar(1 + Math.sin(elapsed * 0.9) * 0.06);
      universeDust.rotation.y += dt * 0.22;
      universeDust.rotation.x += dt * 0.05;
      universeStars.rotation.y += dt * 0.05;
      (universeGlow.material as THREE.SpriteMaterial).opacity =
        (0.5 + Math.sin(elapsed * 1.6) * 0.12) * Math.min(1, revealT * 2);
      universeGlow.scale.setScalar(3300 + Math.sin(elapsed * 1.1) * 220);
      (megaAura.material as THREE.SpriteMaterial).opacity = 0.3 + Math.sin(elapsed * 0.9) * 0.08;
      megaHalo.rotation.z += dt * 0.12;
      megaHalo.scale.setScalar(1 + Math.sin(elapsed * 0.8) * 0.04);
      megaHalo2.rotation.z -= dt * 0.09;
      megaCrownRing.rotation.z += dt * 0.3;
      megaCrownRing2.rotation.z -= dt * 0.2;
      megaRays.rotation.z += dt * 0.05;
      (megaRays.material as THREE.MeshBasicMaterial).opacity =
        0.2 + Math.sin(elapsed * 0.7) * 0.06;
      megaNebula.material.rotation += dt * 0.02;
      (universeFlare.material as THREE.SpriteMaterial).opacity =
        0.26 + Math.sin(elapsed * 1.4) * 0.08;
      universeFlare.scale.set(4200 + Math.sin(elapsed * 1.1) * 420, 1100, 1);
      megaUniforms.uTime.value = elapsed;
      megaUniforms.uPulse.value = 0.5 + Math.sin(elapsed * 1.3) * 0.25;
      megaUniforms.uDissolve.value = 0;
      megaUniforms.uCrack.value = 0;
    }
  };

  const cutsceneFrom = new THREE.Vector3();
  const cutsceneTo = new THREE.Vector3();
  const cutsceneLook = new THREE.Vector3();

  const applyAscensionCamera = (camera: THREE.PerspectiveCamera, progress: number) => {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    if (p < 0.42) {
      const t = p / 0.42;
      const orbit = Math.sin(t * Math.PI * 1.4) * 0.35;
      camera.position.set(
        EDGE_OF_UNIVERSE_POS.x + Math.sin(orbit) * 120,
        EDGE_OF_UNIVERSE_POS.y + 235 + t * 130 + Math.sin(t * Math.PI) * 40,
        EDGE_OF_UNIVERSE_POS.z + 560 - t * 300,
      );
      camera.lookAt(
        EDGE_OF_UNIVERSE_POS.x,
        EDGE_OF_UNIVERSE_POS.y + 235,
        EDGE_OF_UNIVERSE_POS.z,
      );
      return;
    }
    const t = THREE.MathUtils.clamp((p - 0.42) / 0.58, 0, 1);
    const eased = t * t * (3 - 2 * t);
    cutsceneFrom.set(
      EDGE_OF_UNIVERSE_POS.x,
      EDGE_OF_UNIVERSE_POS.y + 330,
      EDGE_OF_UNIVERSE_POS.z + 300,
    );
    cutsceneTo.set(
      EDGE_OF_UNIVERSE_POS.x + 2400,
      EDGE_OF_UNIVERSE_POS.y + 4700,
      EDGE_OF_UNIVERSE_POS.z - 14500,
    );
    camera.position.lerpVectors(cutsceneFrom, cutsceneTo, eased);
    cutsceneLook.set(
      EDGE_OF_UNIVERSE_POS.x + 400,
      EDGE_OF_UNIVERSE_POS.y + 3000,
      EDGE_OF_UNIVERSE_POS.z - 23800,
    );
    camera.lookAt(cutsceneLook);
  };

  const endAscension = () => {
    ascending = false;
    resetDeath();
    mega.visible = false;
    being.visible = false;
    throne.visible = false;
    root.visible = false;
    clearProjectiles();
    clearRingFx();
    clearSpritePulses();
    clearBursts();
  };

  const dispose = () => {
    clearProjectiles();
    clearRingFx();
    clearSpritePulses();
    clearBursts();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
    for (const tex of ownedTextures) tex.dispose();
    scene.remove(root);
  };

  return {
    root,
    setVisible: (visible: boolean) => {
      root.visible = visible;
    },
    startFight,
    endFight,
    isFighting: () => active,
    applyDamage,
    update,
    getBossHud,
    getPlayerSpawn,
    getArenaCenter,
    getAimPoint,
    raycast,
    damageProjectilesAlongRay,
    damageProjectilesNear,
    startAscension,
    updateAscension,
    applyAscensionCamera,
    endAscension,
    dispose,
  };
}

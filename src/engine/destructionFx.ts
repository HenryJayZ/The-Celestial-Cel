import * as THREE from 'three';

interface BlastLobe {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseScale: number;
  maxScale: number;
}

interface ShockwaveInstance {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  maxRadius: number;
}

interface DebrisBody {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  sx: number;
  sy: number;
  sz: number;
}

import type { DestructionPhysicsMode } from '../game/types';

interface RubbleChunk {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  sx: number;
  sy: number;
  sz: number;
  halfH: number;
  restitution: number;
  settled: boolean;
}

/** Pooled laser scorch decal record (soot body + molten rim share the matrix). */
interface LaserBurnRecord {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  radius: number;
  heat: number;
  seed: number;
  huge: boolean;
  /** Building whose facade carries this scorch (removed when it collapses). */
  buildingId?: string;
  /** 0..1 accumulated charring from repeated hits on the same patch. */
  char: number;
  /** Set once rubble has been spilled so sustained beams never spam new chunks. */
  spilled: boolean;
}

/** Rising heat-haze billboard that lingers over a super-laser burn. */
interface HeatHazeRecord {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  seed: number;
  alpha: number;
}

export interface LaserBurnOptions {
  /** Approx soot radius in metres (defaults: 1.9 small / 8.5 super). */
  radius?: number;
  /** Super / ALT laser burn: wider soot, molten rim, rubble spill + lingering heat haze. */
  huge?: boolean;
  /** Surface normal of the struck face (defaults to world up = flat ground). */
  normal?: THREE.Vector3 | null;
  /** Override fade lifetime (seconds). */
  life?: number;
  /** 0..1 initial rim heat (default 1). */
  intensity?: number;
  /** Attach the scorch to a building so it is cleared when that building falls. */
  buildingId?: string;
  /** 0..1 pre-charred amount (sustained beams build this up automatically). */
  char?: number;
}

/** One instanced decal layer (soot body or molten rim) + its instance buffers. */
interface BurnDecal {
  geo: THREE.PlaneGeometry;
  mesh: THREE.InstancedMesh;
  alpha: Float32Array;
  heat: Float32Array;
  seed: Float32Array;
  char: Float32Array;
  alphaAttr: THREE.InstancedBufferAttribute;
  heatAttr: THREE.InstancedBufferAttribute;
  charAttr: THREE.InstancedBufferAttribute;
}

export interface DestructionFxSystem {
  trauma: number;
  hitstopTimer: number;
  addTrauma: (amount: number, hitstopSec?: number) => void;
  setPhysicsMode: (mode: DestructionPhysicsMode) => void;
  setGroundHeightSampler: (fn: (x: number, z: number) => number) => void;
  setSoftwareGl: (software: boolean) => void;
  spawnExplosion: (x: number, y: number, z: number, power?: number, accentHex?: number) => void;
  spawnDebrisBurst: (x: number, y: number, z: number, count: number, colorHex: number, speedMult?: number) => void;
  spawnBuildingCollapseRubble: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colorHex: number,
  ) => void;
  spawnCarExplosionParts: (x: number, y: number, z: number, bodyColorHex: number) => void;
  /** Scorches any surface the laser touches: soot body + hot orange/red rim that fades. */
  spawnLaserBurn: (x: number, y: number, z: number, opts?: LaserBurnOptions) => void;
  /** Drops every pooled burn / haze instance (world reset). */
  clearLaserBurns: () => void;
  /** Drops only the scorches attached to a building that just collapsed. */
  clearBurnsForBuilding: (buildingId: string) => void;
  sampleCameraShake: (elapsed: number) => { ox: number; oy: number; oz: number; roll: number };
  update: (dt: number, frustum?: THREE.Frustum | null, playerPos?: THREE.Vector3) => void;
  dispose: () => void;
}

/** Burn decal pool caps — small laser eyes vs super/ALT laser. */
export const LASER_BURN_CAPS = { small: 64, large: 24, haze: 8, smallSoftware: 24, largeSoftware: 8, hazeSoftware: 3 };
const SMALL_BURN_LIFE = 9.5;
const LARGE_BURN_LIFE = 19.0;

const BURN_VERTEX_SHADER = `
  attribute float aAlpha;
  attribute float aHeat;
  attribute float aSeed;
  attribute float aChar;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vHeat;
  varying float vSeed;
  varying float vChar;
  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    vHeat = aHeat;
    vSeed = aSeed;
    vChar = aChar;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const BURN_NOISE_GLSL = `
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
`;

const BURN_SCORCH_FRAGMENT = `
  varying vec2 vUv;
  varying float vAlpha;
  varying float vHeat;
  varying float vSeed;
  varying float vChar;
  ${BURN_NOISE_GLSL}
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    // Anisotropic streaking: a beam sweep leaves a dragged, cracked scar, not
    // a perfect meteor circle.
    vec2 q = vec2(p.x * 1.15 + p.y * 0.32, p.y * 3.9);
    float n = vnoise(q * 2.6 + vSeed * 11.3) * 0.6 + vnoise(q * 7.4 - vSeed * 6.7) * 0.4;
    float edge = 0.68 + (n - 0.5) * 0.52;
    float body = 1.0 - smoothstep(edge * 0.18, edge, r * (0.86 + 0.22 * n));
    float fleck = smoothstep(0.38, 0.96, vnoise(q * 17.0 + vSeed * 31.0));
    float a = body * (0.7 + fleck * 0.3) * vAlpha;
    if (a < 0.004) discard;
    vec3 soot = mix(vec3(0.02, 0.017, 0.019), vec3(0.075, 0.06, 0.05), n);
    soot = mix(soot, vec3(0.17, 0.06, 0.022), vHeat * 0.38);
    // Repeated lasering chars the same patch toward pure black and raises opacity.
    soot = mix(soot, vec3(0.0035, 0.003, 0.004), vChar * 0.9);
    gl_FragColor = vec4(soot, a * (0.82 + vChar * 0.18));
  }
`;

const BURN_RIM_FRAGMENT = `
  uniform float uTime;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vHeat;
  varying float vSeed;
  varying float vChar;
  ${BURN_NOISE_GLSL}
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float n = vnoise(p * 4.2 + vSeed * 8.9) * 0.6 + vnoise(p * 11.0 - vSeed * 4.1) * 0.4;
    float ringR = 0.66 + (n - 0.5) * 0.24;
    float ring = 1.0 - smoothstep(0.0, 0.19, abs(r - ringR));
    // Break the molten ring into uneven embers instead of a clean donut.
    ring *= smoothstep(0.2, 0.72, vnoise(p * 6.4 + vSeed * 9.1));
    float inner = 1.0 - smoothstep(0.0, ringR, r);
    float flick = 0.82 + 0.18 * sin(uTime * 6.1 + vSeed * 27.0);
    float mask = max(ring, inner * inner * 0.55) * vAlpha * flick * (1.0 - vChar * 0.72);
    if (mask < 0.004) discard;
    vec3 hot = mix(vec3(1.0, 0.16, 0.03), vec3(1.0, 0.66, 0.2), vHeat);
    vec3 col = hot * (0.35 + vHeat * 2.6) + vec3(1.0, 0.92, 0.72) * ring * vHeat * 1.9;
    gl_FragColor = vec4(col * mask, mask);
  }
`;

const HEAT_HAZE_FRAGMENT = `
  uniform float uTime;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vHeat;
  varying float vSeed;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float rise = sin(p.y * 7.5 - uTime * 4.2 + vSeed * 12.0) * 0.5 + 0.5;
    float crossWave = sin(p.x * 9.0 + uTime * 3.1 + vSeed * 5.0) * 0.5 + 0.5;
    float wisp = pow(rise * crossWave, 1.8);
    float body = 1.0 - smoothstep(0.22, 1.0, r);
    float a = wisp * body * vAlpha * 0.2 * vHeat;
    if (a < 0.003) discard;
    vec3 col = vec3(1.0, 0.52, 0.18) * (0.9 + wisp);
    gl_FragColor = vec4(col * a * 2.4, a);
  }
`;

/**
 * Visceral multi-stage destruction engine:
 * - Crisp non-whiteout cinematic orange-crimson fireballs + bright amber detonation core
 * - Compact rising dark charcoal smoke plumes (never blinding the camera)
 * - Expanding glowing shockwave rings & warm amber dynamic blast light
 * - 160-pool physical tumbling concrete/steel/ember debris chunks with gravity & bounce
 * - Multi-frequency trauma^2 directional camera shake + roll + tactile hitstop
 */
export function createDestructionFx(scene: THREE.Scene, isSoftwareGl = false): DestructionFxSystem {
  let softwareGl = Boolean(isSoftwareGl);
  const MAX_CORES = 18;
  const MAX_FIRES = 64;
  const MAX_SMOKES = 36;
  const MAX_SHOCKWAVES = 16;
  const MAX_DEBRIS = 160;

  const sphereGeo = new THREE.IcosahedronGeometry(1.0, 1);

  // 1a. Bright Amber-Gold Detonation Core (Compact, never whiteout!)
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    fog: false,
  });
  const coreInst = new THREE.InstancedMesh(sphereGeo, coreMat, MAX_CORES);
  coreInst.frustumCulled = false;
  scene.add(coreInst);

  // 1b. Vivid Roaring Orange-Crimson Fireball Lobes (Normal alpha blend -> crisp fiery color, ZERO whiteout!)
  const fireMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    fog: false,
  });
  const fireInst = new THREE.InstancedMesh(sphereGeo, fireMat, MAX_FIRES);
  fireInst.frustumCulled = false;
  scene.add(fireInst);

  // 1c. Compact Translucent Rising Charcoal Smoke Plumes
  const smokeMat = new THREE.MeshBasicMaterial({
    color: 0x1e1b26,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });
  const smokeInst = new THREE.InstancedMesh(sphereGeo, smokeMat, MAX_SMOKES);
  smokeInst.frustumCulled = false;
  scene.add(smokeInst);

  const makeLobes = (n: number): BlastLobe[] =>
    Array.from({ length: n }, () => ({
      active: false,
      age: 0,
      life: 0.6,
      x: 0,
      y: -999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      baseScale: 0.5,
      maxScale: 1.8,
    }));

  const cores = makeLobes(MAX_CORES);
  const fires = makeLobes(MAX_FIRES);
  const smokes = makeLobes(MAX_SMOKES);
  let coreCursor = 0;
  let fireCursor = 0;
  let smokeCursor = 0;

  // 2. Expanding Supersonic Shockwave Rings
  const swGeo = new THREE.RingGeometry(0.76, 1.0, 32);
  swGeo.rotateX(-Math.PI / 2);
  const swMat = new THREE.MeshBasicMaterial({
    color: 0xff8c2b,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const swInst = new THREE.InstancedMesh(swGeo, swMat, MAX_SHOCKWAVES);
  swInst.frustumCulled = false;
  scene.add(swInst);

  const shockwaves: ShockwaveInstance[] = Array.from({ length: MAX_SHOCKWAVES }, () => ({
    active: false,
    age: 0,
    life: 0.48,
    x: 0,
    y: -999,
    z: 0,
    maxRadius: 12,
  }));
  let swCursor = 0;

  // 3. Physical Tumbling Concrete/Steel/Ember Debris Rigid-Body Pool
  const debGeo = new THREE.DodecahedronGeometry(0.36, 0);
  const debMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.8,
    metalness: 0.25,
    flatShading: true,
  });
  const debInst = new THREE.InstancedMesh(debGeo, debMat, MAX_DEBRIS);
  debInst.frustumCulled = false;
  scene.add(debInst);

  const debris: DebrisBody[] = Array.from({ length: MAX_DEBRIS }, () => ({
    active: false,
    age: 0,
    life: 2.0,
    x: 0,
    y: -999,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    vrx: 0,
    vry: 0,
    vrz: 0,
    sx: 1,
    sy: 1,
    sz: 1,
  }));
  let debCursor = 0;

  // 4. Heavy Physics Rubble Pool (Building concrete slabs/girders + Exploding Car Parts: hood/doors/chassis/wheels)
  const MAX_RUBBLE_BOXES = 240;
  const MAX_CAR_WHEELS = 72;
  const rubbleBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const rubbleBoxMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.28,
  });
  const rubbleBoxInst = new THREE.InstancedMesh(rubbleBoxGeo, rubbleBoxMat, MAX_RUBBLE_BOXES);
  rubbleBoxInst.frustumCulled = false;
  rubbleBoxInst.receiveShadow = true;
  scene.add(rubbleBoxInst);

  const carWheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.28, 12);
  carWheelGeo.rotateZ(Math.PI / 2);
  const carWheelMat = new THREE.MeshStandardMaterial({
    color: 0x181c24,
    roughness: 0.85,
    metalness: 0.2,
  });
  const carWheelInst = new THREE.InstancedMesh(carWheelGeo, carWheelMat, MAX_CAR_WHEELS);
  carWheelInst.frustumCulled = false;
  scene.add(carWheelInst);

  const makeRubblePool = (n: number): RubbleChunk[] =>
    Array.from({ length: n }, () => ({
      active: false,
      age: 0,
      life: 12,
      x: 0,
      y: -999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      vrx: 0,
      vry: 0,
      vrz: 0,
      sx: 1,
      sy: 1,
      sz: 1,
      halfH: 0.5,
      restitution: 0.34,
      settled: false,
    }));
  const rubbleBoxes = makeRubblePool(MAX_RUBBLE_BOXES);
  const carWheels = makeRubblePool(MAX_CAR_WHEELS);
  let rubbleBoxCursor = 0;
  let carWheelCursor = 0;

  let physicsMode: DestructionPhysicsMode = 'optimized';
  let sampleGroundHeight: (x: number, z: number) => number = () => 0;

  // Warm Cinematic Explosion PointLight (calibrated so walls glow amber without blinding whiteout!)
  const flashLight = new THREE.PointLight(0xff6b1a, 0, 42, 1.8);
  scene.add(flashLight);
  let flashIntensity = 0;

  const dummy = new THREE.Object3D();
  const workColor = new THREE.Color();
  const hiddenMat = new THREE.Matrix4().makeScale(0, 0, 0);

  // Initialize ALL matrices & instanceColors BEFORE first render/compile so USE_INSTANCING_COLOR compiles cleanly
  const initCoreCol = new THREE.Color(0xffe066);
  const initFireCol = new THREE.Color(0xff5214);
  const initDebCol = new THREE.Color(0x475569);
  for (let i = 0; i < MAX_CORES; i++) {
    coreInst.setMatrixAt(i, hiddenMat);
    coreInst.setColorAt(i, initCoreCol);
  }
  for (let i = 0; i < MAX_FIRES; i++) {
    fireInst.setMatrixAt(i, hiddenMat);
    fireInst.setColorAt(i, initFireCol);
  }
  for (let i = 0; i < MAX_SMOKES; i++) {
    smokeInst.setMatrixAt(i, hiddenMat);
  }
  for (let i = 0; i < MAX_SHOCKWAVES; i++) {
    swInst.setMatrixAt(i, hiddenMat);
  }
  for (let i = 0; i < MAX_DEBRIS; i++) {
    debInst.setMatrixAt(i, hiddenMat);
    debInst.setColorAt(i, initDebCol);
  }
  for (let i = 0; i < MAX_RUBBLE_BOXES; i++) {
    rubbleBoxInst.setMatrixAt(i, hiddenMat);
    rubbleBoxInst.setColorAt(i, initDebCol);
  }
  for (let i = 0; i < MAX_CAR_WHEELS; i++) {
    carWheelInst.setMatrixAt(i, hiddenMat);
  }
  coreInst.instanceMatrix.needsUpdate = true;
  if (coreInst.instanceColor) coreInst.instanceColor.needsUpdate = true;
  fireInst.instanceMatrix.needsUpdate = true;
  if (fireInst.instanceColor) fireInst.instanceColor.needsUpdate = true;
  smokeInst.instanceMatrix.needsUpdate = true;
  swInst.instanceMatrix.needsUpdate = true;
  debInst.instanceMatrix.needsUpdate = true;
  if (debInst.instanceColor) debInst.instanceColor.needsUpdate = true;
  rubbleBoxInst.instanceMatrix.needsUpdate = true;
  if (rubbleBoxInst.instanceColor) rubbleBoxInst.instanceColor.needsUpdate = true;
  carWheelInst.instanceMatrix.needsUpdate = true;

  // =====================================================================
  // 4b. POOLED LASER BURN DECALS (soot + molten rim + super-laser rubble)
  //     Four instanced draws total. Zero per-frame allocation: the pools,
  //     attribute arrays, quaternions and dummy transforms all live here.
  // =====================================================================
  const MAX_BURNS_SMALL = softwareGl ? LASER_BURN_CAPS.smallSoftware : LASER_BURN_CAPS.small;
  const MAX_BURNS_LARGE = softwareGl ? LASER_BURN_CAPS.largeSoftware : LASER_BURN_CAPS.large;
  const MAX_BURN_HAZE = softwareGl ? LASER_BURN_CAPS.hazeSoftware : LASER_BURN_CAPS.haze;
  const BURN_CULL_DIST = softwareGl ? 190 : 320;

  const makeBurnRecord = (huge: boolean): LaserBurnRecord => ({
    active: false,
    age: 0,
    life: huge ? LARGE_BURN_LIFE : SMALL_BURN_LIFE,
    x: 0,
    y: -9999,
    z: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    radius: huge ? 8.5 : 1.9,
    heat: 0,
    seed: Math.random() * 10,
    huge,
    buildingId: undefined,
    char: 0,
    spilled: false,
  });

  const burnsSmall: LaserBurnRecord[] = Array.from({ length: MAX_BURNS_SMALL }, () => makeBurnRecord(false));
  const burnsLarge: LaserBurnRecord[] = Array.from({ length: MAX_BURNS_LARGE }, () => makeBurnRecord(true));
  const burnHaze: HeatHazeRecord[] = Array.from({ length: MAX_BURN_HAZE }, () => ({
    active: false,
    age: 0,
    life: 6,
    x: 0,
    y: -9999,
    z: 0,
    radius: 1,
    seed: Math.random() * 10,
    alpha: 0,
  }));
  let burnSmallCursor = 0;
  let burnLargeCursor = 0;
  let burnHazeCursor = 0;

  const makeBurnDecal = (count: number, rim: boolean): BurnDecal => {
    const geo = new THREE.PlaneGeometry(1, 1);
    const alpha = new Float32Array(count);
    const heat = new Float32Array(count);
    const seed = new Float32Array(count);
    const char = new Float32Array(count);
    const alphaAttr = new THREE.InstancedBufferAttribute(alpha, 1);
    const heatAttr = new THREE.InstancedBufferAttribute(heat, 1);
    const seedAttr = new THREE.InstancedBufferAttribute(seed, 1);
    const charAttr = new THREE.InstancedBufferAttribute(char, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    heatAttr.setUsage(THREE.DynamicDrawUsage);
    charAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', alphaAttr);
    geo.setAttribute('aHeat', heatAttr);
    geo.setAttribute('aSeed', seedAttr);
    geo.setAttribute('aChar', charAttr);
    const mat = new THREE.ShaderMaterial({
      uniforms: rim ? { uTime: { value: 0 } } : {},
      vertexShader: BURN_VERTEX_SHADER,
      fragmentShader: rim ? BURN_RIM_FRAGMENT : BURN_SCORCH_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: rim ? THREE.AdditiveBlending : THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: rim ? -8 : -6,
      polygonOffsetUnits: rim ? -14 : -10,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.renderOrder = rim ? 4 : 3;
    for (let i = 0; i < count; i++) {
      mesh.setMatrixAt(i, hiddenMat);
      seed[i] = Math.random() * 10;
    }
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);
    return { geo, mesh, alpha, heat, seed, char, alphaAttr, heatAttr, charAttr };
  };

  const smallScorch = makeBurnDecal(MAX_BURNS_SMALL, false);
  const smallRim = makeBurnDecal(MAX_BURNS_SMALL, true);
  const largeScorch = makeBurnDecal(MAX_BURNS_LARGE, false);
  const largeRim = makeBurnDecal(MAX_BURNS_LARGE, true);

  const hazeGeo = new THREE.PlaneGeometry(1, 1);
  const hazeAlpha = new Float32Array(MAX_BURN_HAZE);
  const hazeHeat = new Float32Array(MAX_BURN_HAZE).fill(1);
  const hazeSeed = new Float32Array(MAX_BURN_HAZE);
  const hazeChar = new Float32Array(MAX_BURN_HAZE);
  const hazeAlphaAttr = new THREE.InstancedBufferAttribute(hazeAlpha, 1);
  const hazeHeatAttr = new THREE.InstancedBufferAttribute(hazeHeat, 1);
  const hazeSeedAttr = new THREE.InstancedBufferAttribute(hazeSeed, 1);
  const hazeCharAttr = new THREE.InstancedBufferAttribute(hazeChar, 1);
  hazeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  hazeHeatAttr.setUsage(THREE.DynamicDrawUsage);
  hazeCharAttr.setUsage(THREE.DynamicDrawUsage);
  hazeGeo.setAttribute('aAlpha', hazeAlphaAttr);
  hazeGeo.setAttribute('aHeat', hazeHeatAttr);
  hazeGeo.setAttribute('aSeed', hazeSeedAttr);
  hazeGeo.setAttribute('aChar', hazeCharAttr);
  const hazeMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: BURN_VERTEX_SHADER,
    fragmentShader: HEAT_HAZE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const hazeInst = new THREE.InstancedMesh(hazeGeo, hazeMat, MAX_BURN_HAZE);
  hazeInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  hazeInst.frustumCulled = false;
  hazeInst.renderOrder = 5;
  for (let i = 0; i < MAX_BURN_HAZE; i++) {
    hazeInst.setMatrixAt(i, hiddenMat);
    hazeSeed[i] = Math.random() * 10;
  }
  hazeInst.instanceMatrix.needsUpdate = true;
  scene.add(hazeInst);

  const _burnNormal = new THREE.Vector3(0, 1, 0);
  const _burnZ = new THREE.Vector3(0, 0, 1);
  const _burnOffset = new THREE.Vector3();
  const _burnQuat = new THREE.Quaternion();

  const spawnBurnHaze = (x: number, y: number, z: number, radius: number, life: number) => {
    const idx = burnHazeCursor;
    burnHazeCursor = (burnHazeCursor + 1) % MAX_BURN_HAZE;
    const h = burnHaze[idx];
    h.active = true;
    h.age = 0;
    h.life = life;
    h.x = x;
    h.y = y;
    h.z = z;
    h.radius = radius * 1.25;
    h.seed = Math.random() * 10;
    h.alpha = 1;
    hazeSeed[idx] = h.seed;
    hazeSeedAttr.needsUpdate = true;
  };

  const spillBurnRubble = (x: number, y: number, z: number, radius: number) => {
    const chunks = physicsMode === 'physics' ? (softwareGl ? 12 : 22) : softwareGl ? 5 : 12;
    const sootCols = [0x241f1c, 0x322a24, 0x1a1716, 0x3f342a];
    for (let i = 0; i < chunks; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = radius * (0.16 + Math.random() * 0.62);
      const px = x + Math.cos(a) * dist;
      const pz = z + Math.sin(a) * dist;
      const push = 2.4 + Math.random() * 7.2;
      const big = i % 6 === 0;
      const slabW = big ? 1.6 + Math.random() * 2.2 : 0.45 + Math.random() * 1.15;
      const slabH = big ? 0.28 + Math.random() * 0.3 : 0.3 + Math.random() * 0.62;
      const slabD = big ? 1.3 + Math.random() * 1.9 : 0.45 + Math.random() * 1.25;
      spawnRubbleBox(
        px,
        y + 0.5 + Math.random() * 1.2,
        pz,
        Math.cos(a) * push,
        3.4 + Math.random() * 6.4,
        Math.sin(a) * push,
        slabW,
        slabH,
        slabD,
        sootCols[i % sootCols.length],
        13 + Math.random() * 6,
        0.3,
      );
    }
    if (rubbleBoxInst.instanceColor) rubbleBoxInst.instanceColor.needsUpdate = true;
  };

  const spawnLaserBurn = (x: number, y: number, z: number, opts: LaserBurnOptions = {}) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const huge = opts.huge === true;
    const pool = huge ? burnsLarge : burnsSmall;
    const count = pool.length;
    const wantR = Math.max(
      huge ? 3.0 : 0.55,
      Math.min(huge ? 15.0 : 3.4, Number.isFinite(opts.radius as number) ? (opts.radius as number) : huge ? 8.5 : 1.9),
    );
    const intensity = Math.max(0.15, Math.min(1, Number.isFinite(opts.intensity as number) ? (opts.intensity as number) : 1));

    // Merge with the closest live burn so a sustained beam deepens one scorch
    // instead of filling the pool with a hundred stacked quads.
    let mergeIdx = -1;
    let mergeBest = Infinity;
    for (let i = 0; i < count; i++) {
      const b = pool[i];
      if (!b.active) continue;
      if (opts.buildingId && b.buildingId && b.buildingId !== opts.buildingId) continue;
      const dx = b.x - x;
      const dy = b.y - y;
      const dz = b.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < mergeBest) {
        mergeBest = d2;
        mergeIdx = i;
      }
    }
    const mergeR = wantR * (huge ? 1.05 : 0.8);
    if (mergeIdx >= 0 && mergeBest < mergeR * mergeR) {
      const b = pool[mergeIdx];
      b.age = Math.min(b.age, 0.35);
      b.radius = Math.min(huge ? 16 : 3.8, Math.max(b.radius, wantR * 0.94));
      b.heat = Math.max(b.heat, intensity);
      // Every repeat hit chars the patch darker and widens the soot slightly,
      // so a held beam visibly burns through instead of stamping one circle.
      b.char = Math.min(1, b.char + 0.16 + intensity * 0.14);
      b.radius = Math.min(huge ? 16 : 3.8, b.radius * 1.035);
      if (opts.buildingId) b.buildingId = opts.buildingId;
      b.life = opts.life ?? b.life;
      if (huge && !b.spilled) {
        b.spilled = true;
        spillBurnRubble(b.x, b.y, b.z, b.radius);
        const groundY = sampleGroundHeight(b.x, b.z);
        if (Math.abs(b.y - groundY) < 2.4) {
          spawnDebrisBurst(b.x, b.y + 0.35, b.z, softwareGl ? 5 : 10, 0x3a2f28, 0.7);
        }
      }
      return;
    }

    const idx = huge ? burnLargeCursor : burnSmallCursor;
    if (huge) burnLargeCursor = (burnLargeCursor + 1) % MAX_BURNS_LARGE;
    else burnSmallCursor = (burnSmallCursor + 1) % MAX_BURNS_SMALL;

    const b = pool[idx];
    b.active = true;
    b.age = 0;
    b.life = opts.life ?? (huge ? LARGE_BURN_LIFE : SMALL_BURN_LIFE);
    b.x = x;
    b.y = y;
    b.z = z;
    b.radius = wantR;
    b.heat = intensity;
    b.seed = Math.random() * 10;
    b.buildingId = opts.buildingId;
    b.char = THREE.MathUtils.clamp(opts.char ?? 0, 0, 1);
    b.spilled = false;

    const n = opts.normal;
    if (n && Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z)) {
      _burnNormal.set(n.x, n.y, n.z);
    } else {
      _burnNormal.set(0, 1, 0);
    }
    if (_burnNormal.lengthSq() < 1e-6) _burnNormal.set(0, 1, 0);
    _burnNormal.normalize();
    _burnQuat.setFromUnitVectors(_burnZ, _burnNormal);
    b.qx = _burnQuat.x;
    b.qy = _burnQuat.y;
    b.qz = _burnQuat.z;
    b.qw = _burnQuat.w;

    if (huge) {
      b.spilled = true;
      if (_burnNormal.y > 0.7) spillBurnRubble(x, y, z, wantR);
      spawnBurnHaze(x, y + wantR * 0.25, z, wantR, 7.5);
    }
  };

  const clearLaserBurns = () => {
    for (const pool of [burnsSmall, burnsLarge]) {
      for (let i = 0; i < pool.length; i++) {
        pool[i].active = false;
        pool[i].age = 0;
      }
    }
    for (let i = 0; i < MAX_BURNS_SMALL; i++) {
      smallScorch.mesh.setMatrixAt(i, hiddenMat);
      smallRim.mesh.setMatrixAt(i, hiddenMat);
      smallScorch.alpha[i] = 0;
      smallScorch.heat[i] = 0;
      smallScorch.char[i] = 0;
    }
    for (let i = 0; i < MAX_BURNS_LARGE; i++) {
      largeScorch.mesh.setMatrixAt(i, hiddenMat);
      largeRim.mesh.setMatrixAt(i, hiddenMat);
      largeScorch.alpha[i] = 0;
      largeScorch.heat[i] = 0;
      largeScorch.char[i] = 0;
    }
    for (let i = 0; i < MAX_BURN_HAZE; i++) {
      burnHaze[i].active = false;
      hazeInst.setMatrixAt(i, hiddenMat);
      hazeAlpha[i] = 0;
    }
    smallScorch.mesh.instanceMatrix.needsUpdate = true;
    smallRim.mesh.instanceMatrix.needsUpdate = true;
    largeScorch.mesh.instanceMatrix.needsUpdate = true;
    largeRim.mesh.instanceMatrix.needsUpdate = true;
    hazeInst.instanceMatrix.needsUpdate = true;
    smallScorch.alphaAttr.needsUpdate = true;
    smallScorch.heatAttr.needsUpdate = true;
    smallScorch.charAttr.needsUpdate = true;
    smallRim.alphaAttr.needsUpdate = true;
    smallRim.heatAttr.needsUpdate = true;
    smallRim.charAttr.needsUpdate = true;
    largeScorch.alphaAttr.needsUpdate = true;
    largeScorch.heatAttr.needsUpdate = true;
    largeScorch.charAttr.needsUpdate = true;
    largeRim.alphaAttr.needsUpdate = true;
    largeRim.heatAttr.needsUpdate = true;
    largeRim.charAttr.needsUpdate = true;
    hazeAlphaAttr.needsUpdate = true;
  };

  /**
   * Detach every scorch painted on a building the instant it collapses. The
   * decals live in world space, so without this they hang in mid-air exactly
   * where the facade used to be.
   */
  const clearBurnsForBuilding = (buildingId: string) => {
    if (!buildingId) return;
    const pools: Array<[LaserBurnRecord[], BurnDecal, BurnDecal]> = [
      [burnsSmall, smallScorch, smallRim],
      [burnsLarge, largeScorch, largeRim],
    ];
    for (const [pool, scorch, rim] of pools) {
      for (let i = 0; i < pool.length; i++) {
        const b = pool[i];
        if (!b.active || b.buildingId !== buildingId) continue;
        b.active = false;
        b.age = 0;
        b.buildingId = undefined;
        b.char = 0;
        scorch.mesh.setMatrixAt(i, hiddenMat);
        rim.mesh.setMatrixAt(i, hiddenMat);
        scorch.alpha[i] = 0;
        scorch.heat[i] = 0;
        scorch.char[i] = 0;
        rim.alpha[i] = 0;
        rim.heat[i] = 0;
        rim.char[i] = 0;
      }
    }
    smallScorch.mesh.instanceMatrix.needsUpdate = true;
    smallRim.mesh.instanceMatrix.needsUpdate = true;
    largeScorch.mesh.instanceMatrix.needsUpdate = true;
    largeRim.mesh.instanceMatrix.needsUpdate = true;
    smallScorch.alphaAttr.needsUpdate = true;
    smallScorch.heatAttr.needsUpdate = true;
    smallScorch.charAttr.needsUpdate = true;
    smallRim.alphaAttr.needsUpdate = true;
    smallRim.heatAttr.needsUpdate = true;
    smallRim.charAttr.needsUpdate = true;
    largeScorch.alphaAttr.needsUpdate = true;
    largeScorch.heatAttr.needsUpdate = true;
    largeScorch.charAttr.needsUpdate = true;
    largeRim.alphaAttr.needsUpdate = true;
    largeRim.heatAttr.needsUpdate = true;
    largeRim.charAttr.needsUpdate = true;
  };

  let trauma = 0;
  let hitstopTimer = 0;

  const setSoftwareGl = (soft: boolean) => {
    softwareGl = Boolean(soft);
  };

  /**
   * Advances one burn pool. Purely in-place: matrices, alpha and heat are
   * written straight into the preallocated instance buffers.
   */
  const stepBurnDecal = (
    poolArray: LaserBurnRecord[],
    scorch: BurnDecal,
    rim: BurnDecal,
    dt: number,
    playerPos?: THREE.Vector3,
  ) => {
    let dirty = false;
    const cullSq = BURN_CULL_DIST * BURN_CULL_DIST;
    for (let i = 0; i < poolArray.length; i++) {
      const b = poolArray[i];
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.life) {
        b.active = false;
        scorch.mesh.setMatrixAt(i, hiddenMat);
        rim.mesh.setMatrixAt(i, hiddenMat);
        scorch.alpha[i] = 0;
        scorch.heat[i] = 0;
        scorch.char[i] = 0;
        rim.alpha[i] = 0;
        rim.heat[i] = 0;
        rim.char[i] = 0;
        dirty = true;
        continue;
      }
      const u = b.age / b.life;
      const fade = u < 0.55 ? 1 : 1 - (u - 0.55) / 0.45;
      const heat = b.heat * Math.exp(-b.age * (b.huge ? 0.4 : 0.95));
      const alpha = fade * (b.huge ? 1 : 0.92);
      if (playerPos) {
        const dx = b.x - playerPos.x;
        const dz = b.z - playerPos.z;
        if (dx * dx + dz * dz > cullSq) {
          scorch.mesh.setMatrixAt(i, hiddenMat);
          rim.mesh.setMatrixAt(i, hiddenMat);
          scorch.alpha[i] = 0;
          rim.alpha[i] = 0;
          scorch.char[i] = 0;
          rim.char[i] = 0;
          dirty = true;
          continue;
        }
      }
      if (!b.active) continue;
      const lift = 0.035 + b.radius * 0.012;
      dummy.quaternion.set(b.qx, b.qy, b.qz, b.qw);
      // Offset along the recorded surface normal so decals never z-fight.
      _burnOffset.set(0, 0, 1).applyQuaternion(dummy.quaternion).multiplyScalar(lift);
      dummy.position.set(b.x + _burnOffset.x, b.y + _burnOffset.y, b.z + _burnOffset.z);
      dummy.scale.set(b.radius * 2, b.radius * 2, 1);
      dummy.updateMatrix();
      scorch.mesh.setMatrixAt(i, dummy.matrix);
      rim.mesh.setMatrixAt(i, dummy.matrix);
      scorch.alpha[i] = alpha;
      rim.alpha[i] = alpha;
      scorch.heat[i] = heat;
      rim.heat[i] = heat;
      scorch.char[i] = b.char;
      rim.char[i] = b.char;
      dirty = true;
    }
    if (dirty) {
      scorch.mesh.instanceMatrix.needsUpdate = true;
      rim.mesh.instanceMatrix.needsUpdate = true;
      scorch.alphaAttr.needsUpdate = true;
      scorch.heatAttr.needsUpdate = true;
      scorch.charAttr.needsUpdate = true;
      rim.alphaAttr.needsUpdate = true;
      rim.heatAttr.needsUpdate = true;
      rim.charAttr.needsUpdate = true;
    }
  };

  const stepBurnHaze = (dt: number, playerPos?: THREE.Vector3) => {
    let dirty = false;
    for (let i = 0; i < MAX_BURN_HAZE; i++) {
      const h = burnHaze[i];
      if (!h.active) continue;
      h.age += dt;
      if (h.age >= h.life) {
        h.active = false;
        hazeInst.setMatrixAt(i, hiddenMat);
        hazeAlpha[i] = 0;
        dirty = true;
        continue;
      }
      const u = h.age / h.life;
      if (!playerPos) {
        hazeInst.setMatrixAt(i, hiddenMat);
        hazeAlpha[i] = 0;
        dirty = true;
        continue;
      }
      const grow = 1 + u * 0.55;
      dummy.position.set(h.x, h.y + h.radius * 0.42 + u * h.radius * 0.3, h.z);
      dummy.lookAt(playerPos.x, dummy.position.y, playerPos.z);
      dummy.scale.set(h.radius * 2 * grow, h.radius * 1.7 * grow, 1);
      dummy.updateMatrix();
      hazeInst.setMatrixAt(i, dummy.matrix);
      hazeAlpha[i] = Math.max(0, 1 - u) * (u < 0.18 ? u / 0.18 : 1) * 0.95;
      dirty = true;
    }
    if (dirty) {
      hazeInst.instanceMatrix.needsUpdate = true;
      hazeAlphaAttr.needsUpdate = true;
    }
  };

  const setPhysicsMode = (mode: DestructionPhysicsMode) => {
    physicsMode = mode;
  };

  const setGroundHeightSampler = (fn: (x: number, z: number) => number) => {
    sampleGroundHeight = fn;
  };

  const addTrauma = (amount: number, hitstopSec = 0) => {
    trauma = Math.min(1.0, trauma + amount);
    if (hitstopSec > hitstopTimer) {
      hitstopTimer = Math.min(0.055, hitstopSec);
    }
  };

  const spawnRubbleBox = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    sx: number,
    sy: number,
    sz: number,
    colorHex: number,
    life: number,
    restitution: number,
  ) => {
    const idx = rubbleBoxCursor;
    const rb = rubbleBoxes[idx];
    rubbleBoxCursor = (rubbleBoxCursor + 1) % MAX_RUBBLE_BOXES;
    rb.active = true;
    rb.settled = false;
    rb.age = 0;
    rb.life = life;
    const groundY = sampleGroundHeight(x, z);
    const halfH = Math.max(0.16, Math.min(sx, sy, sz) * 0.52);
    rb.halfH = halfH;
    rb.x = x;
    rb.y = Math.max(groundY + halfH + 0.05, y);
    rb.z = z;
    rb.vx = vx;
    rb.vy = vy;
    rb.vz = vz;
    rb.rx = (Math.random() - 0.5) * 2.2;
    rb.ry = Math.random() * Math.PI * 2;
    rb.rz = (Math.random() - 0.5) * 2.2;
    rb.vrx = (Math.random() - 0.5) * 9;
    rb.vry = (Math.random() - 0.5) * 7;
    rb.vrz = (Math.random() - 0.5) * 9;
    rb.sx = sx;
    rb.sy = sy;
    rb.sz = sz;
    rb.restitution = restitution;
    workColor.setHex(colorHex);
    rubbleBoxInst.setColorAt(idx, workColor);
  };

  const spawnBuildingCollapseRubble = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colorHex: number,
  ) => {
    const count = physicsMode === 'physics' ? 44 : 10;
    const baseCol = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      const rx = x + (Math.random() - 0.5) * w * 0.92;
      const ry = y + 1.2 + Math.random() * Math.min(h * 0.92, 52);
      const rz = z + (Math.random() - 0.5) * d * 0.92;
      const outX = rx - x;
      const outZ = rz - z;
      const outLen = Math.hypot(outX, outZ) || 1;
      const push = (physicsMode === 'physics' ? 5.5 : 4.0) + Math.random() * 14.5;
      const isGirder = i % 5 === 0;
      const isGlass = i % 4 === 1;
      const sx = isGirder ? 0.55 : isGlass ? 2.4 + Math.random() * 1.8 : 1.4 + Math.random() * 2.4;
      const sy = isGirder ? 0.55 : isGlass ? 0.18 : 0.75 + Math.random() * 1.35;
      const sz = isGirder ? 3.8 + Math.random() * 2.8 : 1.4 + Math.random() * 2.2;
      const chunkCol = isGirder
        ? 0x3b4250
        : isGlass
          ? 0x67a8d4
          : baseCol.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.14).getHex();
      spawnRubbleBox(
        rx,
        ry,
        rz,
        (outX / outLen) * push + (Math.random() - 0.5) * 5,
        3.5 + Math.random() * 11,
        (outZ / outLen) * push + (Math.random() - 0.5) * 5,
        sx,
        sy,
        sz,
        chunkCol,
        physicsMode === 'physics' ? 14 + Math.random() * 5 : 4.5,
        0.26,
      );
    }
    if (rubbleBoxInst.instanceColor) rubbleBoxInst.instanceColor.needsUpdate = true;
  };

  const spawnCarExplosionParts = (x: number, y: number, z: number, bodyColorHex: number) => {
    if (physicsMode !== 'physics') return;
    const charred = new THREE.Color(bodyColorHex).multiplyScalar(0.55).getHex();
    const parts: Array<[number, number, number, number, number, number, number]> = [
      // [ox, oy, oz, sx, sy, sz, color]
      [0, 0.9, 1.5, 1.65, 0.18, 1.45, bodyColorHex], // Hood
      [0, 0.85, -1.6, 1.6, 0.2, 1.15, bodyColorHex], // Trunk lid
      [1.05, 0.75, 0.1, 0.16, 0.85, 1.35, bodyColorHex], // Right door
      [-1.05, 0.75, 0.1, 0.16, 0.85, 1.35, bodyColorHex], // Left door
      [0, 0.55, 0, 1.85, 0.45, 3.8, charred], // Charred chassis frame
      [0, 0.42, 2.1, 1.9, 0.34, 0.36, 0x262b36], // Front bumper
      [0, 0.42, -2.1, 1.9, 0.34, 0.36, 0x262b36], // Rear bumper
      [0, 1.38, -0.1, 1.55, 0.16, 1.75, charred], // Roof panel
    ];
    for (let i = 0; i < parts.length; i++) {
      const [ox, oy, oz, sx, sy, sz, col] = parts[i];
      const ang = Math.atan2(oz, ox) + (Math.random() - 0.5) * 0.9;
      const spd = 7 + Math.random() * 14;
      spawnRubbleBox(
        x + ox,
        y + oy,
        z + oz,
        Math.cos(ang) * spd,
        9.5 + Math.random() * 11.5,
        Math.sin(ang) * spd,
        sx,
        sy,
        sz,
        col,
        13 + Math.random() * 4,
        0.38,
      );
    }
    if (rubbleBoxInst.instanceColor) rubbleBoxInst.instanceColor.needsUpdate = true;

    // Launch all 4 tires bouncing down the street!
    const wheelOffsets: Array<[number, number]> = [
      [-1.0, 1.35],
      [1.0, 1.35],
      [-1.0, -1.35],
      [1.0, -1.35],
    ];
    for (const [wx, wz] of wheelOffsets) {
      const idx = carWheelCursor;
      const w = carWheels[idx];
      carWheelCursor = (carWheelCursor + 1) % MAX_CAR_WHEELS;
      w.active = true;
      w.settled = false;
      w.age = 0;
      w.life = 13 + Math.random() * 4;
      const gY = sampleGroundHeight(x + wx, z + wz);
      w.halfH = 0.42;
      w.x = x + wx;
      w.y = Math.max(gY + 0.45, y + 0.55);
      w.z = z + wz;
      const ang = Math.atan2(wz, wx) + (Math.random() - 0.5) * 0.7;
      const spd = 11 + Math.random() * 15;
      w.vx = Math.cos(ang) * spd;
      w.vy = 8.5 + Math.random() * 9.5;
      w.vz = Math.sin(ang) * spd;
      w.rx = Math.random() * 6;
      w.ry = Math.random() * 6;
      w.rz = Math.random() * 6;
      w.vrx = 12 + Math.random() * 12;
      w.vry = (Math.random() - 0.5) * 6;
      w.vrz = (Math.random() - 0.5) * 8;
      w.sx = 1;
      w.sy = 1;
      w.sz = 1;
      w.restitution = 0.54;
    }
  };

  const spawnDebrisBurst = (
    x: number,
    y: number,
    z: number,
    count: number,
    colorHex: number,
    speedMult = 1.0,
  ) => {
    for (let i = 0; i < count; i++) {
      const idx = debCursor;
      const d = debris[idx];
      debCursor = (debCursor + 1) % MAX_DEBRIS;
      const ang = Math.random() * Math.PI * 2;
      const spd = (8 + Math.random() * 19) * speedMult;
      d.active = true;
      d.age = 0;
      d.life = 1.5 + Math.random() * 1.3;
      d.x = x + (Math.random() - 0.5) * 1.8;
      d.y = Math.max(0.3, y + (Math.random() - 0.2) * 1.4);
      d.z = z + (Math.random() - 0.5) * 1.8;
      d.vx = Math.cos(ang) * spd;
      d.vy = (8 + Math.random() * 16) * speedMult;
      d.vz = Math.sin(ang) * spd;
      d.rx = Math.random() * 6;
      d.ry = Math.random() * 6;
      d.rz = Math.random() * 6;
      d.vrx = (Math.random() - 0.5) * 16;
      d.vry = (Math.random() - 0.5) * 16;
      d.vrz = (Math.random() - 0.5) * 16;
      const s = 0.45 + Math.random() * 1.1;
      d.sx = s * (0.65 + Math.random() * 0.9);
      d.sy = s * (0.45 + Math.random() * 0.75);
      d.sz = s * (0.65 + Math.random() * 0.9);
      workColor.setHex(i % 3 === 0 ? 0xff5a1f : i % 5 === 0 ? 0xf59e0b : colorHex);
      debInst.setColorAt(idx, workColor);
    }
    if (debInst.instanceColor) debInst.instanceColor.needsUpdate = true;
  };

  const spawnExplosion = (x: number, y: number, z: number, power = 1.0, accentHex = 0xff6a1a) => {
    const p = Math.max(0.45, Math.min(2.2, power));

    flashLight.position.set(x, Math.max(2.0, y + 1.8), z);
    flashLight.color.setHex(accentHex);
    flashIntensity = Math.min(6.2, Math.max(flashIntensity, 3.2 * p));

    // 1) Compact golden detonation core
    const c = cores[coreCursor];
    coreCursor = (coreCursor + 1) % MAX_CORES;
    c.active = true;
    c.age = 0;
    c.life = 0.28;
    c.x = x;
    c.y = y + 0.5;
    c.z = z;
    c.vx = 0;
    c.vy = 2.2 * p;
    c.vz = 0;
    c.baseScale = 0.55 * p;
    c.maxScale = 1.55 * p;

    // 2) Roaring fiery orange-crimson fireball lobes arranged in a crisp blast crown
    const fireCount = Math.round(6 + p * 3);
    for (let i = 0; i < fireCount; i++) {
      const f = fires[fireCursor];
      fireCursor = (fireCursor + 1) % MAX_FIRES;
      const a = (i / fireCount) * Math.PI * 2 + Math.random() * 0.45;
      const spd = (4.5 + Math.random() * 7.5) * p;
      f.active = true;
      f.age = 0;
      f.life = 0.42 + Math.random() * 0.28;
      f.x = x + Math.cos(a) * p * 0.95;
      f.y = y + 0.45 + Math.random() * 0.9 * p;
      f.z = z + Math.sin(a) * p * 0.95;
      f.vx = Math.cos(a) * spd;
      f.vy = (4.5 + Math.random() * 7.0) * p;
      f.vz = Math.sin(a) * spd;
      f.baseScale = 0.55 * p;
      f.maxScale = (1.25 + Math.random() * 0.95) * p;
    }

    // 3) Compact rising dark charcoal smoke plumes
    const smokeCount = Math.round(3 + p * 2);
    for (let i = 0; i < smokeCount; i++) {
      const sm = smokes[smokeCursor];
      smokeCursor = (smokeCursor + 1) % MAX_SMOKES;
      const a = Math.random() * Math.PI * 2;
      sm.active = true;
      sm.age = 0;
      sm.life = 0.95 + Math.random() * 0.45;
      sm.x = x + Math.cos(a) * p * 1.4;
      sm.y = y + 2.2 + Math.random() * 1.5 * p;
      sm.z = z + Math.sin(a) * p * 1.4;
      sm.vx = Math.cos(a) * 2.4 * p;
      sm.vy = (7.0 + Math.random() * 4.5) * p;
      sm.vz = Math.sin(a) * 2.4 * p;
      sm.baseScale = 0.65 * p;
      sm.maxScale = (1.55 + Math.random() * 0.85) * p;
    }

    // 4) Expanding ground shockwave ring
    const sw = shockwaves[swCursor];
    swCursor = (swCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.age = 0;
    sw.life = 0.42 + p * 0.1;
    sw.x = x;
    sw.y = Math.max(0.18, y);
    sw.z = z;
    sw.maxRadius = 11 * p;

    // 5) Physical tumbling concrete & glowing ember chunks
    spawnDebrisBurst(x, y + 0.65, z, Math.round(16 * p), 0x3f4756, 0.95 + p * 0.3);

    // 6) Heavy camera screen shake & micro hitstop
    addTrauma(Math.min(0.88, 0.4 * p), p >= 1.45 ? 0.038 : 0);
  };

  const sampleCameraShake = (elapsed: number) => {
    if (trauma <= 0.002) {
      return { ox: 0, oy: 0, oz: 0, roll: 0 };
    }
    const mag = trauma * trauma;
    const t = elapsed * 48;
    return {
      ox: (Math.sin(t * 1.13) + Math.cos(t * 2.41) * 0.5) * mag * 1.05,
      oy: (Math.cos(t * 1.37) + Math.sin(t * 2.83) * 0.5) * mag * 0.95,
      oz: Math.sin(t * 1.71) * mag * 0.55,
      roll: Math.sin(t * 1.29) * mag * 0.05,
    };
  };

  const _dfxCullSphere = new THREE.Sphere();
  const _dfxCullCenter = new THREE.Vector3();

  const updateDfx = (dt: number, frustum?: THREE.Frustum | null, playerPos?: THREE.Vector3) => {
    trauma = Math.max(0, trauma - dt * 1.65);
    if (hitstopTimer > 0) {
      hitstopTimer = Math.max(0, hitstopTimer - dt);
    }

    if (flashIntensity > 0.04) {
      flashIntensity *= Math.exp(-10.5 * dt);
      flashLight.intensity = flashIntensity;
    } else if (flashLight.intensity !== 0) {
      flashLight.intensity = 0;
    }

    // Update Golden Cores
    let coreDirty = false;
    for (let i = 0; i < MAX_CORES; i++) {
      const f = cores[i];
      if (!f.active) continue;
      coreDirty = true;
      f.age += dt;
      if (f.age >= f.life) {
        f.active = false;
        coreInst.setMatrixAt(i, hiddenMat);
        continue;
      }
      const u = f.age / f.life;
      f.y += f.vy * dt;
      const sc = (f.baseScale + (f.maxScale - f.baseScale) * Math.pow(u, 0.4)) * (1 - u * 0.85);
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(f.age * 2.1, f.age * 1.6, i);
      dummy.scale.setScalar(Math.max(0.01, sc));
      dummy.updateMatrix();
      coreInst.setMatrixAt(i, dummy.matrix);
      workColor.setRGB(1.0, Math.max(0.38, 0.88 - u * 0.5), Math.max(0.04, 0.35 - u * 0.32));
      coreInst.setColorAt(i, workColor);
    }
    if (coreDirty) {
      coreInst.instanceMatrix.needsUpdate = true;
      if (coreInst.instanceColor) coreInst.instanceColor.needsUpdate = true;
    }

    // Update Vivid Orange-Crimson Fireballs
    let fireDirty = false;
    for (let i = 0; i < MAX_FIRES; i++) {
      const f = fires[i];
      if (!f.active) continue;
      fireDirty = true;
      f.age += dt;
      if (f.age >= f.life) {
        f.active = false;
        fireInst.setMatrixAt(i, hiddenMat);
        continue;
      }
      const u = f.age / f.life;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      f.vx *= Math.exp(-3.4 * dt);
      f.vz *= Math.exp(-3.4 * dt);
      const sc = (f.baseScale + (f.maxScale - f.baseScale) * Math.pow(u, 0.45)) * (1 - u * u * 0.8);
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(f.age * 1.5 + i, f.age * 1.2, i * 0.4);
      dummy.scale.setScalar(Math.max(0.01, sc));
      dummy.updateMatrix();
      fireInst.setMatrixAt(i, dummy.matrix);
      // Deep fiery orange -> crimson ember gradient
      workColor.setRGB(Math.max(0.45, 0.98 - u * 0.45), Math.max(0.08, 0.44 - u * 0.38), Math.max(0.02, 0.08 - u * 0.06));
      fireInst.setColorAt(i, workColor);
    }
    if (fireDirty) {
      fireInst.instanceMatrix.needsUpdate = true;
      if (fireInst.instanceColor) fireInst.instanceColor.needsUpdate = true;
    }

    // Update Soft Charcoal Smoke Plumes
    let smokeDirty = false;
    for (let i = 0; i < MAX_SMOKES; i++) {
      const f = smokes[i];
      if (!f.active) continue;
      smokeDirty = true;
      f.age += dt;
      if (f.age >= f.life) {
        f.active = false;
        smokeInst.setMatrixAt(i, hiddenMat);
        continue;
      }
      const u = f.age / f.life;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      f.vx *= Math.exp(-2.4 * dt);
      f.vz *= Math.exp(-2.4 * dt);
      const sc = (f.baseScale + (f.maxScale - f.baseScale) * Math.pow(u, 0.5)) * (1 - u * u * 0.88);
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(f.age * 0.7 + i, f.age * 0.5, i);
      dummy.scale.setScalar(Math.max(0.01, sc));
      dummy.updateMatrix();
      smokeInst.setMatrixAt(i, dummy.matrix);
    }
    if (smokeDirty) {
      smokeInst.instanceMatrix.needsUpdate = true;
    }

    // Update Shockwaves
    let swDirty = false;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const s = shockwaves[i];
      if (!s.active) continue;
      swDirty = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        swInst.setMatrixAt(i, hiddenMat);
        continue;
      }
      const u = s.age / s.life;
      const rad = 0.8 + Math.pow(u, 0.52) * s.maxRadius;
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(rad, 1, rad);
      dummy.updateMatrix();
      swInst.setMatrixAt(i, dummy.matrix);
    }
    if (swDirty) {
      swInst.instanceMatrix.needsUpdate = true;
    }

    // Update Physical Tumbling Debris with gravity & asphalt bounce (Sodium off-screen skip for distant pieces)
    let debDirty = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = debris[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        debInst.setMatrixAt(i, hiddenMat);
        debDirty = true;
        continue;
      }
      const distSqP = playerPos
        ? (d.x - playerPos.x) * (d.x - playerPos.x) + (d.z - playerPos.z) * (d.z - playerPos.z)
        : 0;
      const inFrustum = !frustum || frustum.intersectsSphere(_dfxCullSphere.set(_dfxCullCenter.set(d.x, d.y, d.z), 2.0));
      if (!inFrustum && distSqP > 40 * 40) {
        d.age += dt;
        continue;
      }
      debDirty = true;
      d.vy -= 26 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      const gY = sampleGroundHeight(d.x, d.z) + Math.max(0.18, d.sy * 0.3);
      if (d.y < gY) {
        d.y = gY;
        d.vy = Math.abs(d.vy) * 0.42;
        d.vx *= 0.72;
        d.vz *= 0.72;
        d.vrx *= 0.7;
        d.vrz *= 0.7;
      }
      d.rx += d.vrx * dt;
      d.ry += d.vry * dt;
      d.rz += d.vrz * dt;
      const fade = d.age > d.life * 0.75 ? 1 - (d.age - d.life * 0.75) / (d.life * 0.25) : 1;
      dummy.position.set(d.x, d.y, d.z);
      dummy.rotation.set(d.rx, d.ry, d.rz);
      dummy.scale.set(d.sx * fade, d.sy * fade, d.sz * fade);
      dummy.updateMatrix();
      debInst.setMatrixAt(i, dummy.matrix);
    }
    if (debDirty) {
      debInst.instanceMatrix.needsUpdate = true;
    }

    // Update Heavy Physics Rubble (Building slabs/girders & Car Parts) — strictly rests on top of ground/crater!
    const stepRubblePool = (pool: RubbleChunk[], inst: THREE.InstancedMesh) => {
      let dirty = false;
      for (let i = 0; i < pool.length; i++) {
        const r = pool[i];
        if (!r.active) continue;
        const distSqR = playerPos
          ? (r.x - playerPos.x) * (r.x - playerPos.x) + (r.z - playerPos.z) * (r.z - playerPos.z)
          : 0;
        r.age += r.settled && physicsMode === 'optimized' && distSqR > 110 * 110 ? dt * 2.5 : dt;
        if (r.age >= r.life) {
          r.active = false;
          inst.setMatrixAt(i, hiddenMat);
          dirty = true;
          continue;
        }
        const isFading = r.age > r.life - 2.2;
        const inFrustum = !frustum || frustum.intersectsSphere(_dfxCullSphere.set(_dfxCullCenter.set(r.x, r.y, r.z), 2.5));
        if (r.settled && !isFading && (!inFrustum || distSqR > 125 * 125)) {
          continue;
        }
        const floorY = sampleGroundHeight(r.x, r.z) + r.halfH;
        if (r.settled && !isFading && r.y <= floorY + 0.08) {
          continue;
        }
        dirty = true;
        if (!r.settled) {
          r.vy -= 28 * dt;
          r.x += r.vx * dt;
          r.y += r.vy * dt;
          r.z += r.vz * dt;
          if (r.y <= floorY) {
            r.y = floorY;
            if (Math.abs(r.vy) < 1.35 && Math.hypot(r.vx, r.vz) < 0.85) {
              r.vy = 0;
              r.vx = 0;
              r.vz = 0;
              r.vrx = 0;
              r.vry = 0;
              r.vrz = 0;
              r.settled = true;
            } else {
              r.vy = Math.abs(r.vy) * r.restitution;
              r.vx *= 0.66;
              r.vz *= 0.66;
              r.vrx *= 0.58;
              r.vry *= 0.58;
              r.vrz *= 0.58;
            }
          }
          r.rx += r.vrx * dt;
          r.ry += r.vry * dt;
          r.rz += r.vrz * dt;
        } else if (r.y > floorY + 0.08) {
          // If a new crater opens beneath resting rubble, wake it up so it tumbles down into the pit!
          r.settled = false;
        }
        const fade = isFading ? Math.max(0.01, (r.life - r.age) / 2.2) : 1;
        dummy.position.set(r.x, Math.max(floorY, r.y), r.z);
        dummy.rotation.set(r.rx, r.ry, r.rz);
        dummy.scale.set(r.sx * fade, r.sy * fade, r.sz * fade);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      if (dirty) inst.instanceMatrix.needsUpdate = true;
    };
    stepRubblePool(rubbleBoxes, rubbleBoxInst);
    stepRubblePool(carWheels, carWheelInst);

    // Laser burn decals + lingering super-laser heat haze (fully pooled).
    const rimSmallMat = smallRim.mesh.material as THREE.ShaderMaterial;
    const rimLargeMat = largeRim.mesh.material as THREE.ShaderMaterial;
    rimSmallMat.uniforms.uTime.value += dt;
    rimLargeMat.uniforms.uTime.value += dt;
    hazeMat.uniforms.uTime.value += dt;
    stepBurnDecal(burnsSmall, smallScorch, smallRim, dt, playerPos);
    stepBurnDecal(burnsLarge, largeScorch, largeRim, dt, playerPos);
    stepBurnHaze(dt, playerPos);
  };

  return {
    get trauma() {
      return trauma;
    },
    get hitstopTimer() {
      return hitstopTimer;
    },
    addTrauma,
    setPhysicsMode,
    setGroundHeightSampler,
    setSoftwareGl,
    spawnExplosion,
    spawnDebrisBurst,
    spawnBuildingCollapseRubble,
    spawnCarExplosionParts,
    spawnLaserBurn,
    clearLaserBurns,
    clearBurnsForBuilding,
    sampleCameraShake,
    update: updateDfx,
    dispose: () => {
      scene.remove(
        coreInst,
        fireInst,
        smokeInst,
        swInst,
        debInst,
        rubbleBoxInst,
        carWheelInst,
        flashLight,
        smallScorch.mesh,
        smallRim.mesh,
        largeScorch.mesh,
        largeRim.mesh,
        hazeInst,
      );
      sphereGeo.dispose();
      coreMat.dispose();
      fireMat.dispose();
      smokeMat.dispose();
      swGeo.dispose();
      swMat.dispose();
      debGeo.dispose();
      debMat.dispose();
      rubbleBoxGeo.dispose();
      rubbleBoxMat.dispose();
      carWheelGeo.dispose();
      carWheelMat.dispose();
      for (const decal of [smallScorch, smallRim, largeScorch, largeRim]) {
        decal.geo.dispose();
        (decal.mesh.material as THREE.Material).dispose();
        decal.mesh.dispose();
      }
      hazeGeo.dispose();
      hazeMat.dispose();
      hazeInst.dispose();
    },
  };
}

import * as THREE from 'three';
import { PlanetaryOpticsSpec, SpacePlanetLabel, SpaceWaypoint } from '../game/types';
import {
  computeBlackHoleGravitationalPull,
  computeDistantStarBillboardScale,
  computePlanetCutResistance,
  computeStarProximityGlare,
  COSMIC_SECTOR_SIZE,
  generateInfiniteCosmicSector,
  InfiniteCosmicBodySeed,
} from '../game/worldMath';
import { BlackHoleLensScreenHole } from './renderer';

// NASA-inspired compressed display scale. True 1:1 scale would make every body
// a sub-pixel dot at gameplay distances, so the hierarchy is exaggerated while
// preserving the correct "gas giants are enormous, stars dwarf planets" read.
export const NASA_VISUAL_ORBIT_SCALE = 2.1;
export const NASA_VISUAL_RADIUS_SCALE = {
  star: 3.2,
  gas: 2.3,
  earth: 1.8,
  planet: 1.7,
  moon: 1.6,
} as const;
export const NASA_VISUAL_RING_SCALE = 2.3;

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
}

export interface CosmicSandbox {
  root: THREE.Group;
  bodies: CosmicBody[];
  setVisible: (visible: boolean) => void;
  setShowOrbitLines: (visible: boolean) => void;
  setMaxViewDistance: (dist: number) => void;
  setOptimizedDestruction: (enabled: boolean) => void;
  setOnDestructionEvent: (cb: ((ev: CosmicDestructionEvent) => void) | null) => void;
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

function createMoltenCoreTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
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
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(atmoColorHex) },
      uStarDir: starDirUniform,
    },
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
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
      uniform vec3 uColor;
      uniform vec3 uStarDir;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vec3 pN = normalize(vNormalW);
        float ndl = dot(pN, normalize(uStarDir));
        float dayMask = smoothstep(-0.26, 0.35, ndl);
        float ndv = abs(dot(pN, normalize(cameraPosition - vWorldPos)));
        float limb = clamp(ndv * 2.3, 0.0, 1.0);
        vec3 duskCol = mix(uColor, vec3(1.0, 0.45, 0.16), smoothstep(0.32, -0.18, ndl) * 0.45);
        float alpha = (0.04 + 0.96 * dayMask) * limb * 0.32;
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
    toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      void main() {
        vUv = uv;
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uProgress;
      varying vec2 vUv;
      varying vec3 vN;
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      void main() {
        vec2 p = vUv * vec2(11.0, 6.0);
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
        float cracks = 1.0 - smoothstep(0.018 + uProgress * 0.055, 0.075 + uProgress * 0.12, edge);
        float fissure = smoothstep(0.55, 0.98, sin((vUv.x + vUv.y) * 68.0 + uTime * 2.1) * 0.5 + 0.5);
        vec3 rock = mix(vec3(0.035, 0.018, 0.012), vec3(0.22, 0.07, 0.025), 0.55 + 0.45 * sin(vUv.y * 23.0));
        vec3 lava = mix(vec3(1.0, 0.16, 0.015), vec3(1.0, 0.88, 0.38), fissure);
        vec3 col = mix(rock, lava, cracks);
        col += lava * fissure * 0.32;
        float alpha = (1.0 - smoothstep(0.72, 1.0, uProgress)) * (0.25 + cracks * 0.75);
        gl_FragColor = vec4(col * 1.5, alpha);
      }
    `,
  });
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

  let maxViewDistance = 120000;
  let showOrbitLines = true;
  let optimizedDestruction = false;
  let lastBloomIntensity = 0.34;
  let onDestructionEvent: ((ev: CosmicDestructionEvent) => void) | null = null;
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
        old.shell.geometry.dispose();
        (old.shell.material as THREE.Material).dispose();
        (old.flash.material as THREE.Material).dispose();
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
    group.add(shell, flash);
    root.add(group);
    explosionFlashes.push({ group, flash, shell, fireSprites, life: 2.9, maxLife: 2.9 });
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
        color: isMolten ? 0xff7b29 : crustColor,
        emissive: isMolten ? 0xff3b1f : 0x260904,
        emissiveIntensity: isMolten ? 2.2 : 0.35,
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
  }): CosmicBody => {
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
      );
      gasTimeUniform = gMat.uniforms.uTime;
      ownedMaterials.push(gMat);
      mat = gMat;
    } else {
      const pMat = createPlanetTerminatorMaterial(cfg.tex, cfg.isEarth, cfg.atmoColor, starDirUniform);
      ownedMaterials.push(pMat);
      mat = pMat;
    }
    const mesh = new THREE.Mesh(geo, mat);
    if (cfg.axialTiltRad) {
      mesh.rotation.z = cfg.axialTiltRad;
    }
    group.add(mesh);

    if (cfg.atmoColor !== undefined) {
      const atmoMat = createPlanetAtmoMaterial(cfg.atmoColor, starDirUniform);
      ownedMaterials.push(atmoMat);
      const atmo = new THREE.Mesh(
        new THREE.SphereGeometry(cfg.radius * 1.07, 24, 18),
        atmoMat,
      );
      group.add(atmo);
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
    if (cfg.ringTex && cfg.ringInner && cfg.ringOuter) {
      const ringMat = new THREE.MeshBasicMaterial({
        map: cfg.ringTex,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ownedMaterials.push(ringMat);
      ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(cfg.ringInner, cfg.ringOuter, 96),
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
    onDestructionEvent?.({ kind: 'slice', body, starDestroyed: body.kind === 'star' });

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
      new THREE.SphereGeometry(body.radius * 0.9, 28, 18),
      new THREE.MeshBasicMaterial({
        color: 0x9bd7ff,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        wireframe: true,
      }),
    );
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
    onDestructionEvent?.({ kind: 'shatter', body, starDestroyed: body.kind === 'star' });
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
  const spawnMicroBlackHole = (pos: THREE.Vector3) => {
    if (microHoles.length >= 4) {
      const old = microHoles.shift();
      if (old) root.remove(old.group);
    }
    const group = new THREE.Group();
    group.position.copy(pos);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(11, 20, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000 }),
    );
    const disk = new THREE.Mesh(new THREE.RingGeometry(1.12, 3.6, 48), accretionMat);
    disk.scale.setScalar(12);
    disk.rotation.x = Math.PI * 0.42;
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(13.5, 1.2, 8, 32),
      new THREE.MeshBasicMaterial({
        color: 0xff2b6a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(core, disk, halo);
    root.add(group);
    spawnShockRing(pos, 75, 0xe879f9, 1.4);
    microHoles.push({ group, disk, pos: pos.clone(), mass: 9500, radius: 14, life: 28 });
  };

  const consumeWhiteHole = () => {
    if (!whiteHole) return;
    root.remove(whiteHole.group);
    whiteHole.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
    whiteHole = null;
  };

  const spawnWhiteHole = (pos: THREE.Vector3) => {
    consumeWhiteHole();
    const group = new THREE.Group();
    group.position.copy(pos);
    group.name = 'violent_white_hole';

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(112, 36, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: starFlareTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    halo.scale.setScalar(2900);
    group.add(core, halo);

    const rings: THREE.Mesh[] = [];
    const ringColors = [0xffffff, 0x7dd3fc, 0xfff1c2];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(190 + i * 105, 11 - i * 2, 8, 72),
        new THREE.MeshBasicMaterial({
          color: ringColors[i],
          transparent: true,
          opacity: 0.9 - i * 0.16,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.rotation.set(Math.PI * 0.5 + i * 0.3, i * 0.7, i * 0.4);
      group.add(ring);
      rings.push(ring);
    }

    root.add(group);
    whiteHole = {
      group,
      pos: pos.clone(),
      radius: 260,
      core,
      halo,
      rings,
      spin: 0,
    };
    spawnShockRing(pos, 3200, 0xffffff, 3.4);
    spawnShockRing(pos, 1800, 0x7dd3fc, 2.4);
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
    sprite.scale.setScalar(7200);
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
    core.scale.setScalar(1400);
    group.add(sprite, core);

    // A sparse 3D halo of stars makes the galaxy feel volumetric, not a decal.
    const count = isSoftwareGl ? 260 : 900;
    const pts = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const arm = i % 4;
      const t = Math.pow(Math.random(), 0.55);
      const a = (arm / 4) * Math.PI * 2 + t * 6.0;
      const r = 120 + t * 3600;
      pts[i * 3] = Math.cos(a) * r + (Math.random() - 0.5) * 260;
      pts[i * 3 + 1] = (Math.random() - 0.5) * 420;
      pts[i * 3 + 2] = Math.sin(a) * r * 0.55 + (Math.random() - 0.5) * 260;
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
    spawnShockRing(pos, 2600, 0xc084fc, 2.4);
    spawnShockRing(pos, 1500, 0xffffff, 1.5);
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
    for (const mh of microHoles) root.remove(mh.group);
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

  const resolveSeedTex = (kind: InfiniteCosmicBodySeed['texKind']): THREE.Texture => {
    switch (kind) {
      case 'mercury': return mercuryTex;
      case 'venus': return venusTex;
      case 'mars': return marsTex;
      case 'jupiter': return venusTex;
      case 'saturn': return titanTex;
      case 'uranus': return uranusTex;
      case 'neptune': return neptuneTex;
      case 'moon': return moonTex;
      case 'io': return ioTex;
      case 'europa': return europaTex;
      case 'titan': return titanTex;
      case 'pluto': return plutoTex;
      case 'pyros': return pyrosTex;
      case 'cryo': return cryoTex;
      default: return earthTex;
    }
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
          const ptsCount = isSoftwareGl ? 320 : 840;
          const pArr = new Float32Array(ptsCount * 3);
          const cArr = new Float32Array(ptsCount * 3);
          const cTmp = new THREE.Color();
          for (let i = 0; i < ptsCount; i++) {
            const arm = i % 2;
            const r = seed.radius * 0.7 + Math.pow((i + 1) / ptsCount, 0.85) * seed.radius * 4.5;
            const a = arm * Math.PI + r * 0.00055 + ((i * 37) % 100) * 0.007;
            pArr[i * 3] = wx + Math.cos(a) * r;
            pArr[i * 3 + 1] = wy + (Math.sin(i * 1.9) * 0.5) * Math.max(180, seed.radius * 0.45);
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
              size: 190,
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
          tex:
            seed.texKind === 'jupiter' || seed.texKind === 'saturn'
              ? undefined
              : resolveSeedTex(seed.texKind),
          gasShader:
            seed.texKind === 'jupiter'
              ? { colA: 0xd8b384, colB: 0x9b5a34, colC: 0xf2dfc2, hasStormSpot: true }
              : seed.texKind === 'saturn'
                ? { colA: 0xe6d29c, colB: 0xb8965c, colC: 0xf6e8be, hasStormSpot: false }
                : undefined,
          baseColorHex: ringColorHex ?? 0x38bdf8,
          canDestroy: true,
          atmoColor: ringColorHex ?? (seed.texKind === 'pyros' ? 0xff5722 : 0x38bdf8),
          parentId: seed.orbitRadius > 0 ? primaryParentId : undefined,
          orbitA: seed.orbitRadius > 0 ? seed.orbitRadius : 0,
          orbitEcc: 0.03,
          orbitIncl: 0.04,
          orbitAngle: seed.orbitPhase,
          orbitSpeed: seed.orbitSpeed,
          orbitColor: ringColorHex ?? 0x38bdf8,
          ringTex: seed.ringColor ? (seed.texKind === 'saturn' ? saturnRingTex : uranusRingTex) : undefined,
          ringInner: seed.ringColor ? seed.radius * 1.38 : undefined,
          ringOuter: seed.ringColor ? seed.radius * 2.25 : undefined,
        });
        spawnedBodies.push(body);
      }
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
    for (const h of microHoles) root.remove(h.group);
    microHoles.length = 0;
    for (const rem of supernovaRemnants) {
      root.remove(rem.group);
      rem.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
    }
    supernovaRemnants.length = 0;
    consumeWhiteHole();
    for (const g of createdGalaxies) {
      root.remove(g.group);
      g.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
    }
    createdGalaxies.length = 0;
    buildAllBodies();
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

      if (b.isEarth && alt < 18) {
        enteredEarthAtmosphere = true;
      } else if (b.canLand && !b.isEarth && !b.sliced && !b.shattered && alt < 15) {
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
        bestAlt <= 2.4,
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
    return { bloomBoost: bestBloomBoost, exposureBoost: bestExposureBoost };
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
    if (bestPulsarProx > 0.02) {
      const pulse = Math.pow(Math.max(0, Math.sin(elapsed * 26.0)), 8.0) * bestPulsarProx;
      return {
        fisheyeStrength: 0.14 * bestPulsarProx,
        hazeColorHex: '#a855f7',
        hazeDensity: 0.12 * bestPulsarProx,
        heatShimmer: 0.18 * bestPulsarProx,
        chromaticAberration: 0.48 * bestPulsarProx,
        pulsarStrobeHz: pulse * 0.72,
        sunExposureBoost: 0,
      };
    }
    if (bestStarHeat > 0.04) {
      return {
        fisheyeStrength: 0,
        hazeColorHex: '#fb923c',
        hazeDensity: 0.22 * bestStarHeat,
        heatShimmer: 0.56 * bestStarHeat,
        chromaticAberration: 0.16 * bestStarHeat,
        pulsarStrobeHz: 0,
        sunExposureBoost: 0.36 * bestStarHeat,
      };
    }
    return null;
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
      const angR = (b.radius * 1.45) / (Math.max(10, dist) * tanHalf * 2.0);
      const radiusUv = THREE.MathUtils.clamp(angR, 0.014, 0.26);
      const strength = THREE.MathUtils.clamp(0.42 + radiusUv * 3.8, 0.25, 1.85);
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
      if (distCenter > maxViewDistance) continue;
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
    solarMat.uniforms.uTime.value = elapsed;
    blueStarMat.uniforms.uTime.value = elapsed;
    goldStarMat.uniforms.uTime.value = elapsed;
    accretionMat.uniforms.uTime.value = elapsed;
    ultraAccretionMat.uniforms.uTime.value = elapsed;

    // 1. Advance Keplerian orbits + Sodium frustum/distance visibility + spin + terminator direction
    const maxVisDistSq = maxViewDistance * maxViewDistance;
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

      const distSq = playerPos ? b.pos.distanceToSquared(playerPos) : 0;
      const inFrustum =
        !frustum ||
        b.kind === 'star' ||
        b.id === 'earth' ||
        b.kind === 'blackhole' ||
        frustum.intersectsSphere(_csCullSphere.set(_csCullCenter.set(b.pos.x, b.pos.y, b.pos.z), b.radius * 1.45 + 140));
      const isVisible =
        b.kind === 'star' || b.id === 'earth' || b.kind === 'blackhole' || (inFrustum && distSq <= maxVisDistSq);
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
        b.flareSprite.scale.setScalar(flare.spriteScale * pulse);
        (b.flareSprite.material as THREE.SpriteMaterial).opacity = flare.opacity * b.reveal;
        if (b.farGlowSprite) {
          const farRatio = Math.min(1, starDist / Math.max(1, b.radius * 9));
          b.farGlowSprite.scale.setScalar(flare.spriteScale * (1.5 + farRatio * 1.15) * pulse);
          (b.farGlowSprite.material as THREE.SpriteMaterial).opacity =
            Math.min(0.96, 0.24 + farRatio * 0.68) * b.reveal;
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
      const pulse = 1 + Math.sin(elapsed * 3.4) * 0.06;
      whiteHole.core.scale.setScalar(pulse);
      whiteHole.halo.scale.setScalar(2700 + Math.sin(elapsed * 2.1) * 240);
      (whiteHole.halo.material as THREE.SpriteMaterial).opacity =
        0.84 + Math.sin(elapsed * 4.4) * 0.1;
      for (let i = 0; i < whiteHole.rings.length; i++) {
        const ring = whiteHole.rings[i];
        ring.rotation.x += dt * (0.7 + i * 0.22);
        ring.rotation.y += dt * (0.4 + i * 0.17);
        ring.rotation.z += dt * (0.26 + i * 0.11);
        ring.scale.setScalar(1 + Math.sin(elapsed * 1.8 + i) * 0.09);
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
      rem.shell.scale.setScalar(1 + age * 4.4);
      (rem.shell.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.26 * (1 - age * 0.8));
      (rem.dust.material as THREE.PointsMaterial).opacity = Math.max(0, 0.82 * (1 - age * 0.72));
      rem.core.rotation.y += dt * 1.5;
      const pulse = 1 + Math.sin(elapsed * 4.1) * 0.08;
      rem.core.scale.setScalar(pulse);
      rem.coreGlow.scale.setScalar(rem.coreGeomRadius * 46 * pulse);
      (rem.coreGlow.material as THREE.SpriteMaterial).opacity = Math.max(0.2, 0.9 - age * 0.5);
      if (rem.life <= 0) {
        root.remove(rem.group);
        rem.group.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.Material | undefined;
          if (mat) mat.dispose();
        });
        supernovaRemnants.splice(i, 1);
      }
    }

    // 5. Micro-Singularities, Rogue Planetoids, Debris & Shockwaves
    for (let i = microHoles.length - 1; i >= 0; i--) {
      const mh = microHoles[i];
      mh.life -= dt;
      mh.disk.rotation.z += dt * 2.2;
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
      if (fx.life <= 0) {
        root.remove(fx.group);
        fx.shell.geometry.dispose();
        (fx.shell.material as THREE.Material).dispose();
        (fx.flash.material as THREE.Material).dispose();
        fx.fireSprites.forEach((fire) => (fire.material as THREE.Material).dispose());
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
        rem.group.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.Material | undefined;
          if (mat) mat.dispose();
        });
      }
      supernovaRemnants.length = 0;
      for (const is of interactiveStars) {
        (is.mesh.material as THREE.Material).dispose();
        if (is.flareSprite) (is.flareSprite.material as THREE.Material).dispose();
      }
      starFlareTex.dispose();
      createdGalaxyTex.dispose();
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

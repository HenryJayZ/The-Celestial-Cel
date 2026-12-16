import * as THREE from 'three';

export interface CraterRecord {
  x: number;
  y: number;
  z: number;
  radius: number;
  depth: number;
  impacts: number;
  age: number;
  group: THREE.Group;
  pitGeo: THREE.BufferGeometry;
  pitMesh: THREE.Mesh;
  emberMesh: THREE.Mesh;
  emberMat: THREE.MeshBasicMaterial;
  scorchMesh: THREE.Mesh;
  puddleMesh: THREE.Mesh;
  puddleMat: THREE.MeshBasicMaterial;
}

export interface CraterSystem {
  craters: CraterRecord[];
  spawnCrater: (
    x: number,
    y: number,
    z: number,
    radius: number,
    depth: number,
    opts?: CraterSpawnOptions,
  ) => CraterSpawnResult;
  /**
   * Energy-driven impact: radius & depth grow with the kinetic/explosive energy,
   * so a meteor plunge tears a 15 m bowl while a hop barely cracks the asphalt.
   */
  spawnImpact: (
    x: number,
    y: number,
    z: number,
    energy: number,
    opts?: { radiusScale?: number; depthScale?: number },
  ) => CraterSpawnResult;
  sampleCraterDepth: (x: number, z: number) => number;
  /** 0..1 weather rain intensity; puddles only appear inside craters when wet. */
  setRainIntensity: (rain: number) => void;
  clearAll: () => void;
  update: (dt: number) => void;
  dispose: () => void;
}

export interface CraterSpawnResult {
  /** Final crater radius after merging/clamping (feed this into deformGroundAtCrater). */
  radius: number;
  depth: number;
  /** Suggested debris chunk count for the impact. */
  debris: number;
}

export interface CraterSpawnOptions {
  /** Impact energy (1 ≈ hand-grenade scale). Grows the crater when larger than radius/depth imply. */
  energy?: number;
}

/**
 * Maps an impact energy onto a physically-suggestive crater.
 * ~0.5 → skateboard tumble · ~3 → car bomb · ~20 → meteor plunge · >60 → planet-killer gouge.
 */
export function computeCraterFromImpactEnergy(energy: number): { radius: number; depth: number } {
  const e = Math.max(0.02, Math.min(1e6, Number.isFinite(energy) ? energy : 1));
  const radius = Math.max(1.55, Math.min(MAX_CRATER_RADIUS, 1.55 + 3.15 * Math.log2(1 + e)));
  const depth = Math.max(
    0.42,
    Math.min(MAX_CRATER_DEPTH, radius * (0.3 + Math.min(0.24, Math.log2(1 + e) * 0.036))),
  );
  return { radius, depth };
}

/** Explosion power (destructionFx `power`) → crater energy. */
export function computeExplosionImpactEnergy(power: number): number {
  const p = Number.isFinite(power) ? Math.max(0, power) : 0;
  return Math.min(400, Math.pow(p, 2.2));
}

/** Landing speed (m/s) + airtime → crater energy. */
export function computeLandingImpactEnergy(impactSpeed: number, fallDurationSec = 0): number {
  const s = Number.isFinite(impactSpeed) ? Math.max(0, Math.abs(impactSpeed)) : 0;
  const dur = Number.isFinite(fallDurationSec) ? Math.max(0, fallDurationSec) : 0;
  return Math.min(120, Math.pow(s / 34, 2.15) * 22 + Math.max(0, dur - 0.45) * 1.4);
}

/** Debris chunk count that reads as "the ground exploded" for a given crater radius. */
export function craterDebrisCount(radius: number): number {
  const r = Number.isFinite(radius) ? Math.max(0, radius) : 0;
  return Math.max(0, Math.min(40, Math.round(4 + r * 2.1)));
}

const MAX_CRATERS = 48;
export const MAX_CLIP_CRATERS = 32;
const MAX_CRATER_DEPTH = 14.0;
const MAX_CRATER_RADIUS = 19.0;
const RADIAL_SEGS = 40;
const RING_STEPS = 14;
const CRATER_PROFILE_POWER = 2.35;

// Shared GPU uniform block so flat roads, sidewalks, plazas, and chunk terrains
// discard fragments directly above sunken 3D crater openings cleanly from any angle.
const sharedCraterArray: THREE.Vector4[] = Array.from(
  { length: MAX_CLIP_CRATERS },
  () => new THREE.Vector4(0, -9999, 0, 0),
);
const sharedCraterCount = { value: 0 };

/**
 * Patches any ground, asphalt, sidewalk, or terrain MeshStandardMaterial so fragments
 * inside active impact crater openings are discarded on the GPU, revealing the deep pit below.
 */
export function patchMaterialWithCraterClip<T extends THREE.Material>(mat: T): T {
  const prevCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => 'cel_crater_clip_v1';
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(mat, shader, renderer);
    }
    shader.uniforms.uClipCraters = { value: sharedCraterArray };
    shader.uniforms.uClipCraterCount = sharedCraterCount;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCraterWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 celClipLocal = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  celClipLocal = batchingMatrix * celClipLocal;
#endif
#ifdef USE_INSTANCING
  celClipLocal = instanceMatrix * celClipLocal;
#endif
vCraterWorldPos = (modelMatrix * celClipLocal).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec4 uClipCraters[${MAX_CLIP_CRATERS}];
uniform int uClipCraterCount;
varying vec3 vCraterWorldPos;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
for (int ci = 0; ci < ${MAX_CLIP_CRATERS}; ci++) {
  if (ci >= uClipCraterCount) break;
  vec4 cr = uClipCraters[ci];
  // Discard the whole deformed ground sheet inside the bowl, not just the
  // shallow rim. Higher bridges/floors above the rim stay intact.
  if (cr.w > 0.1 && vCraterWorldPos.y <= cr.y + 1.35 && vCraterWorldPos.y >= cr.y - 24.0) {
    float cd = length(vCraterWorldPos.xz - cr.xz);
    if (cd < cr.w * 1.02) discard;
  }
}`,
      );
  };
  mat.needsUpdate = true;
  return mat;
}

function makeCraterScorchTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  // Outer radial shock-crack ring ONLY outside the inner crater hole (keep center 100% transparent!)
  const grad = ctx.createRadialGradient(cx, cy, size * 0.3, cx, cy, size * 0.49);
  grad.addColorStop(0, 'rgba(6, 5, 8, 0.0)');
  grad.addColorStop(0.16, 'rgba(8, 7, 12, 0.85)');
  grad.addColorStop(0.58, 'rgba(22, 20, 26, 0.68)');
  grad.addColorStop(0.86, 'rgba(36, 34, 38, 0.28)');
  grad.addColorStop(1, 'rgba(18, 18, 22, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
  ctx.fill();

  // Sharp radial concrete fracture lines radiating strictly outside the pit rim
  ctx.strokeStyle = 'rgba(5, 5, 8, 0.88)';
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + ((i * 7) % 5) * 0.05;
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.7;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (size * 0.31), cy + Math.sin(a) * (size * 0.31));
    let r = size * 0.34;
    let curA = a;
    while (r < size * 0.48) {
      curA += (((i * 13 + r) % 7) - 3) * 0.042;
      ctx.lineTo(cx + Math.cos(curA) * r, cy + Math.sin(curA) * r);
      r += 11;
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeEmberGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.46);
  grad.addColorStop(0, 'rgba(255, 204, 108, 0.96)');
  grad.addColorStop(0.4, 'rgba(255, 88, 24, 0.74)');
  grad.addColorStop(0.75, 'rgba(164, 24, 10, 0.2)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Pure cumulative crater digging formula (also testable in unit tests).
 * Repeated impacts inside the same hole dig deeper and widen the rim cleanly.
 */
export function computeCumulativeCraterDig(
  currentDepth: number,
  currentRadius: number,
  addDepth: number,
  addRadius: number,
): { depth: number; radius: number } {
  const curD = Math.max(0, Number.isFinite(currentDepth) ? currentDepth : 0);
  const curR = Math.max(1.2, Number.isFinite(currentRadius) ? currentRadius : 2.0);
  const incD = Math.max(0.15, Number.isFinite(addDepth) ? addDepth : 0.4);
  const incR = Math.max(0.2, Number.isFinite(addRadius) ? addRadius : 1.0);
  return {
    depth: Math.min(MAX_CRATER_DEPTH, curD + incD * 0.85),
    radius: Math.min(MAX_CRATER_RADIUS, Math.max(curR, incR) + Math.min(2.4, incR * 0.24)),
  };
}

/**
 * Builds or updates an inverted 3D sunken conical/parabolic crater pit mesh with
 * stratified earth/bedrock walls and a subtle natural outer lip (zero blocky rubble piles).
 */
function buildOrUpdateCraterPitGeometry(
  geo: THREE.BufferGeometry | null,
  radius: number,
  depth: number,
  seed: number,
): THREE.BufferGeometry {
  const vertCount = 1 + RING_STEPS * RADIAL_SEGS;
  const g = geo ?? new THREE.BufferGeometry();

  let posAttr = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  let colAttr = g.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count !== vertCount) {
    posAttr = new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3);
    colAttr = new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3);
    g.setAttribute('position', posAttr);
    g.setAttribute('color', colAttr);

    const indices: number[] = [];
    // Center fan
    for (let s = 0; s < RADIAL_SEGS; s++) {
      const next = (s + 1) % RADIAL_SEGS;
      indices.push(0, 1 + next, 1 + s);
    }
    // Concentric strata rings
    for (let r = 0; r < RING_STEPS - 1; r++) {
      const ringA = 1 + r * RADIAL_SEGS;
      const ringB = 1 + (r + 1) * RADIAL_SEGS;
      for (let s = 0; s < RADIAL_SEGS; s++) {
        const next = (s + 1) % RADIAL_SEGS;
        indices.push(ringA + s, ringA + next, ringB + next);
        indices.push(ringA + s, ringB + next, ringB + s);
      }
    }
    g.setIndex(indices);
  }

  const pos = posAttr.array as Float32Array;
  const col = colAttr!.array as Float32Array;

  // Vertex 0: deepest pit center
  pos[0] = 0;
  pos[1] = -depth;
  pos[2] = 0;
  const deepGlow = Math.min(1, Math.max(0, (depth - 1.5) / 6.5));
  col[0] = 0.045 + deepGlow * 0.18;
  col[1] = 0.028 + deepGlow * 0.055;
  col[2] = 0.02 + deepGlow * 0.018;

  const outerRadius = radius * 1.18;
  const lipHeight = Math.min(0.45, 0.1 + depth * 0.065);

  let vi = 1;
  for (let r = 1; r <= RING_STEPS; r++) {
    const t = r / RING_STEPS;
    const radialNorm = t * 1.18;
    for (let s = 0; s < RADIAL_SEGS; s++) {
      const angle = (s / RADIAL_SEGS) * Math.PI * 2;
      const jag =
        Math.sin(angle * 5 + seed * 3.1 + r * 0.7) * 0.055 +
        Math.cos(angle * 9 - seed * 1.7 + r * 1.2) * 0.035;
      const effR = outerRadius * t * (1 + jag * (t < 0.92 ? 1 : 0.25));

      let y = 0;
      let cr = 0.24;
      let cg = 0.22;
      let cb = 0.23;

      if (radialNorm <= 1.0) {
        // Steep walls + flat floor: a real impact bowl. The old curve rose
        // almost horizontally at the rim, which read as a convex gray lid.
        const bowl = 1 - Math.pow(radialNorm, CRATER_PROFILE_POWER);
        const strataStep =
          Math.sin(radialNorm * Math.PI * 7 + seed) * 0.05 * depth +
          Math.cos(angle * 6 + seed) * 0.02 * depth;
        y = -depth * bowl + strataStep * bowl;

        if (radialNorm < 0.32) {
          cr = 0.055 + deepGlow * 0.16;
          cg = 0.033 + deepGlow * 0.055;
          cb = 0.024;
        } else if (radialNorm < 0.72) {
          const band = 0.82 + 0.28 * Math.sin(radialNorm * 22);
          cr = 0.095 * band;
          cg = 0.062 * band;
          cb = 0.044 * band;
        } else {
          cr = 0.055;
          cg = 0.041;
          cb = 0.033;
        }
      } else {
        const lipT = (radialNorm - 1.0) / 0.18;
        y = lipHeight * Math.sin((1 - lipT) * Math.PI * 0.85) * (1 - lipT) * 0.28;
        if (r === RING_STEPS) y = -0.02;
        cr = 0.085;
        cg = 0.062;
        cb = 0.048;
      }

      pos[vi * 3] = Math.cos(angle) * effR;
      pos[vi * 3 + 1] = y;
      pos[vi * 3 + 2] = Math.sin(angle) * effR;

      col[vi * 3] = cr;
      col[vi * 3 + 1] = cg;
      col[vi * 3 + 2] = cb;
      vi++;
    }
  }

  posAttr.needsUpdate = true;
  colAttr!.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Manages permanent sunken 3D physical ground craters that dig realistically deeper
 * into the earth with every repeated impact in the same hole, matching Rapier3D physics
 * depression sampling and GPU-punching through streets/sidewalks so every crater is open & visible.
 */
export function createCraterSystem(scene: THREE.Scene): CraterSystem {
  const root = new THREE.Group();
  root.name = 'permanent_craters';
  scene.add(root);

  const craters: CraterRecord[] = [];
  let rainIntensity = 0;
  const scorchTex = makeCraterScorchTexture();
  const emberTex = makeEmberGlowTexture();

  const scorchMat = new THREE.MeshBasicMaterial({
    map: scorchTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const pitMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.08,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  // RingGeometry keeps the center completely OPEN & see-through from above!
  const scorchRingGeo = new THREE.RingGeometry(0.94, 1.54, 32);
  scorchRingGeo.rotateX(-Math.PI / 2);

  const discGeo = new THREE.CircleGeometry(1, 24);
  discGeo.rotateX(-Math.PI / 2);

  const syncClipUniforms = () => {
    const startIdx = Math.max(0, craters.length - MAX_CLIP_CRATERS);
    let n = 0;
    for (let i = startIdx; i < craters.length; i++) {
      const c = craters[i];
      sharedCraterArray[n].set(c.x, c.y, c.z, c.radius);
      n++;
    }
    sharedCraterCount.value = n;
  };

  const commitCrater = (
    x: number,
    y: number,
    z: number,
    safeR: number,
    safeD: number,
  ): CraterSpawnResult => {
    // Horizon City sits only ~3.8m above the surrounding ocean. Deeper pits
    // expose the ocean plane as a fake white "water floor" in the middle of a
    // crater, so keep dry land craters above sea level.
    safeD = Math.min(safeD, 3.3);
    for (let i = 0; i < craters.length; i++) {
      const existing = craters[i];
      const dist = Math.hypot(x - existing.x, z - existing.z);
      if (dist <= existing.radius * 0.78 && Math.abs(y - existing.y) < 3.5 + existing.radius * 0.25) {
        const next = computeCumulativeCraterDig(existing.depth, existing.radius, safeD, safeR);
        existing.depth = next.depth;
        existing.radius = next.radius;
        existing.impacts += 1;
        existing.age = 0;

        buildOrUpdateCraterPitGeometry(existing.pitGeo, existing.radius, existing.depth, i * 1.73 + 0.5);
        existing.scorchMesh.scale.setScalar(existing.radius);
        existing.emberMesh.position.y = -existing.depth + 0.08;
        existing.emberMesh.scale.setScalar(existing.radius * 0.52);
        existing.emberMat.opacity = 0.95;
        existing.puddleMesh.position.y = -existing.depth + 0.115;
        existing.puddleMesh.scale.setScalar(existing.radius * 0.76);
        syncClipUniforms();
        return {
          radius: existing.radius,
          depth: existing.depth,
          debris: craterDebrisCount(existing.radius),
        };
      }
    }

    if (craters.length >= MAX_CRATERS) {
      const oldest = craters.shift()!;
      root.remove(oldest.group);
      oldest.pitGeo.dispose();
      oldest.emberMat.dispose();
      oldest.puddleMat.dispose();
    }

    const group = new THREE.Group();
    group.position.set(x, y + 0.02, z);

    const seed = craters.length * 1.73 + (x * 0.13 + z * 0.07);
    const pitGeo = buildOrUpdateCraterPitGeometry(null, safeR, safeD, seed);
    const pitMesh = new THREE.Mesh(pitGeo, pitMat);
    pitMesh.receiveShadow = true;
    group.add(pitMesh);

    const scorchMesh = new THREE.Mesh(scorchRingGeo, scorchMat);
    scorchMesh.position.y = 0.03;
    scorchMesh.scale.setScalar(safeR);
    group.add(scorchMesh);

    const emberMat = new THREE.MeshBasicMaterial({
      map: emberTex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const emberMesh = new THREE.Mesh(discGeo, emberMat);
    emberMesh.position.y = -safeD + 0.08;
    emberMesh.scale.setScalar(safeR * 0.52);
    group.add(emberMesh);

    // Rain-only puddle: invisible in dry weather, reflective water when wet.
    const puddleMat = new THREE.MeshBasicMaterial({
      color: 0x1e5f86,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const puddleMesh = new THREE.Mesh(discGeo, puddleMat);
    puddleMesh.position.y = -safeD + 0.115;
    puddleMesh.scale.setScalar(safeR * 0.76);
    puddleMesh.visible = false;
    group.add(puddleMesh);

    root.add(group);
    craters.push({
      x,
      y,
      z,
      radius: safeR,
      depth: safeD,
      impacts: 1,
      age: 0,
      group,
      pitGeo,
      pitMesh,
      emberMesh,
      emberMat,
      scorchMesh,
      puddleMesh,
      puddleMat,
    });
    syncClipUniforms();
    return { radius: safeR, depth: safeD, debris: craterDebrisCount(safeR) };
  };

  const spawnCrater = (
    x: number,
    y: number,
    z: number,
    radius: number,
    depth: number,
    opts?: CraterSpawnOptions,
  ): CraterSpawnResult => {
    let safeR = Math.max(1.4, Math.min(MAX_CRATER_RADIUS, Number.isFinite(radius) ? radius : 2.8));
    let safeD = Math.max(0.55, Math.min(MAX_CRATER_DEPTH, Number.isFinite(depth) ? depth * 2.1 : 1.1));
    const energy = opts?.energy;
    if (typeof energy === 'number' && Number.isFinite(energy) && energy > 0) {
      const scaled = computeCraterFromImpactEnergy(energy);
      safeR = Math.max(safeR, scaled.radius);
      safeD = Math.max(safeD, scaled.depth);
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return { radius: 0, depth: 0, debris: 0 };
    }
    return commitCrater(x, y, z, safeR, safeD);
  };

  const spawnImpact = (
    x: number,
    y: number,
    z: number,
    energy: number,
    opts?: { radiusScale?: number; depthScale?: number },
  ): CraterSpawnResult => {
    const scaled = computeCraterFromImpactEnergy(energy);
    const rs = Number.isFinite(opts?.radiusScale) ? Math.max(0.2, opts!.radiusScale as number) : 1;
    const ds = Number.isFinite(opts?.depthScale) ? Math.max(0.2, opts!.depthScale as number) : 1;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return { radius: 0, depth: 0, debris: 0 };
    }
    const r = Math.max(1.4, Math.min(MAX_CRATER_RADIUS, scaled.radius * rs));
    const d = Math.max(0.55, Math.min(MAX_CRATER_DEPTH, scaled.depth * ds));
    return commitCrater(x, y, z, r, d);
  };

  const sampleCraterDepth = (x: number, z: number): number => {
    let maxDent = 0;
    for (let i = 0; i < craters.length; i++) {
      const c = craters[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const r2 = c.radius * c.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < r2) {
        const radialNorm = Math.min(1, Math.sqrt(d2) / c.radius);
        const dent = c.depth * (1 - Math.pow(radialNorm, CRATER_PROFILE_POWER));
        if (dent > maxDent) maxDent = dent;
      }
    }
    return maxDent;
  };

  const clearAll = () => {
    for (const c of craters) {
      root.remove(c.group);
      c.pitGeo.dispose();
      c.emberMat.dispose();
      c.puddleMat.dispose();
    }
    craters.length = 0;
    sharedCraterCount.value = 0;
  };

  const update = (dt: number) => {
    for (let i = 0; i < craters.length; i++) {
      const c = craters[i];
      const wet = Math.max(0, Math.min(1, (rainIntensity - 0.03) / 0.72));
      c.puddleMesh.visible = wet > 0.02;
      c.puddleMat.opacity = wet * 0.78;
      c.age += dt;
      const floorGlow = c.depth > 3.0 ? Math.min(0.45, (c.depth - 3.0) * 0.05) : 0.02;
      if (c.emberMat.opacity > floorGlow) {
        c.emberMat.opacity = Math.max(floorGlow, 0.9 * Math.exp(-c.age * 0.22));
      }
    }
  };

  return {
    craters,
    spawnCrater,
    spawnImpact,
    sampleCraterDepth,
    setRainIntensity: (rain: number) => {
      rainIntensity = Number.isFinite(rain) ? Math.max(0, Math.min(1, rain)) : 0;
    },
    clearAll,
    update,
    dispose: () => {
      clearAll();
      scene.remove(root);
      scorchTex.dispose();
      emberTex.dispose();
      scorchMat.dispose();
      pitMat.dispose();
      scorchRingGeo.dispose();
      discGeo.dispose();
    },
  };
}

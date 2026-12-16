import * as THREE from 'three';
import { QualityPreset } from '../game/types';
import { ProceduralEarthBiome } from '../game/worldMath';

/**
 * MOUNTAIN-SPECIFIC FOG BANKS
 *
 * Localized cloud banks that belong to procedural-Earth ridges and peaks — not
 * global weather. The field scans the existing procedural height/biome API for
 * ridge crests, then fills a pooled, hard-capped set of camera-facing fog quads
 * that hug those crests and drift slowly in the vertex shader.
 *
 * Performance contract:
 *  - One InstancedBufferGeometry, one draw call, one material, allocated once.
 *  - Rescans are throttled (~1.4 s) and bounded (small grid, early exits).
 *  - Per-frame work: uniform writes + an optional instance-count change.
 *  - No per-frame allocations; hidden & frozen whenever the caller reports that
 *    procedural mountainous terrain is not the active scene.
 *  - Distance fade + per-cluster frustum rejection + quality budgets.
 */

export interface MountainFogUpdateParams {
  dt: number;
  active: boolean;
  px: number;
  pz: number;
  quality: QualityPreset;
  renderDistance: number;
  camera: THREE.Camera;
  frustum?: THREE.Frustum | null;
  sampleHeight: (x: number, z: number) => number;
  biomeAt: (x: number, z: number) => ProceduralEarthBiome;
}

export interface MountainFog {
  root: THREE.Group;
  update: (params: MountainFogUpdateParams) => void;
  /** Live budgets for debugging/tests. */
  getBudget: () => { maxPuffs: number; activePuffs: number; clusters: number };
  dispose: () => void;
}

const PUFFS_PER_CLUSTER = 6;
const MAX_CLUSTERS = 16;
const MAX_PUFFS = MAX_CLUSTERS * PUFFS_PER_CLUSTER; // 96 pooled quads

/** Clusters rendered per preset. Low = fully disabled (no mountain clouds). */
const CLUSTER_BUDGET: Record<QualityPreset, number> = {
  low: 0,
  medium: 6,
  high: 10,
  ultra: 16,
  max: 16,
  custom: 10,
};

const SCAN_INTERVAL_SEC = 1.35;
const SCAN_STEP = 64;
const MIN_PEAK_HEIGHT = 44;
const CLUSTER_SPACING = 58;
const CLUSTER_RADIUS = 62;

const FOG_VERT = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec3 aSeed;
  attribute float aSize;
  attribute float aOpacity;
  uniform float uTime;
  uniform float uFadeStart;
  uniform float uFadeEnd;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec3 p = aCenter;
    // Subtle, slow ridge drift — mist creeps along the crest, never teleports.
    float drift = uTime * (0.1 + aSeed.x * 0.12);
    p.x += sin(drift * 1.35 + aSeed.y * 6.28318) * (1.8 + aSeed.z * 3.0);
    p.z += cos(drift * 1.12 + aSeed.z * 6.28318) * (1.8 + aSeed.y * 2.6);
    p.y += sin(drift * 0.78 + aSeed.x * 3.1) * (0.4 + aSeed.z * 0.7);

    vec4 viewCenter = viewMatrix * vec4(p, 1.0);
    float depth = max(0.01, -viewCenter.z);
    float nearFade = smoothstep(uFadeStart, uFadeStart + 70.0, depth);
    float farFade = 1.0 - smoothstep(uFadeEnd * 0.68, uFadeEnd, depth);
    vAlpha = aOpacity * nearFade * farFade;

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 world = p + (camRight * position.x + camUp * position.y) * aSize;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const FOG_FRAG = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec2 d = vUv - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float soft = pow(1.0 - r, 1.5);
    float core = pow(1.0 - r, 4.5);
    float alpha = soft * vAlpha * uOpacity;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(mix(uColorB, uColorA, core), alpha);
  }
`;

const hash01 = (a: number, b: number, salt: number): number => {
  const n = Math.sin(a * 127.1 + b * 311.7 + salt * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};

export function createMountainFog(scene: THREE.Scene): MountainFog {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  const geo = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  geo.index = plane.index;
  geo.setAttribute('position', plane.getAttribute('position'));
  geo.setAttribute('uv', plane.getAttribute('uv'));

  const centers = new Float32Array(MAX_PUFFS * 3);
  const seeds = new Float32Array(MAX_PUFFS * 3);
  const sizes = new Float32Array(MAX_PUFFS);
  const opacities = new Float32Array(MAX_PUFFS);
  for (let i = 0; i < MAX_PUFFS; i++) {
    seeds[i * 3] = hash01(i, 5, 1);
    seeds[i * 3 + 1] = hash01(i, 9, 2);
    seeds[i * 3 + 2] = hash01(i, 13, 3);
    sizes[i] = 26 + hash01(i, 17, 4) * 34;
    opacities[i] = 0.1 + hash01(i, 23, 5) * 0.14;
  }
  const centerAttr = new THREE.InstancedBufferAttribute(centers, 3);
  const seedAttr = new THREE.InstancedBufferAttribute(seeds, 3);
  const sizeAttr = new THREE.InstancedBufferAttribute(sizes, 1);
  const opacityAttr = new THREE.InstancedBufferAttribute(opacities, 1);
  geo.setAttribute('aCenter', centerAttr);
  geo.setAttribute('aSeed', seedAttr);
  geo.setAttribute('aSize', sizeAttr);
  geo.setAttribute('aOpacity', opacityAttr);
  geo.instanceCount = 0;

  const uniforms = {
    uTime: { value: 0 },
    uFadeStart: { value: 70 },
    uFadeEnd: { value: 620 },
    uOpacity: { value: 0 },
    uColorA: { value: new THREE.Color(0xf8fbff) },
    uColorB: { value: new THREE.Color(0xc3d3e8) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    vertexShader: FOG_VERT,
    fragmentShader: FOG_FRAG,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  root.add(mesh);

  // Preallocated scan scratch (no arrays are created while running).
  const clusterX = new Float32Array(MAX_CLUSTERS);
  const clusterY = new Float32Array(MAX_CLUSTERS);
  const clusterZ = new Float32Array(MAX_CLUSTERS);
  const clusterSphere = new THREE.Sphere(new THREE.Vector3(), CLUSTER_RADIUS);

  let scanTimer = 0;
  let activeClusters = 0;
  let activePuffs = 0;
  let appliedClusterBudget = -1;
  let signal = 0;
  let timeSec = 0;

  const writePuffs = () => {
    let index = 0;
    for (let c = 0; c < activeClusters; c++) {
      const cx = clusterX[c];
      const cy = clusterY[c];
      const cz = clusterZ[c];
      for (let i = 0; i < PUFFS_PER_CLUSTER; i++) {
        const seedA = hash01(c, i, 11);
        const seedB = hash01(c, i, 17);
        const seedC = hash01(c, i, 23);
        const seedD = hash01(c, i, 29);
        const spread = 18 + seedC * 26;
        const px = cx + (seedA - 0.5) * 2 * spread;
        const pz = cz + (seedB - 0.5) * 2 * spread;
        // Some puffs crest the ridge, others pool a little below the saddle.
        const py = cy + 2.4 + seedD * 7.6 - (i % 3 === 0 ? 3.4 : 0);
        centers[index * 3] = px;
        centers[index * 3 + 1] = py;
        centers[index * 3 + 2] = pz;
        sizes[index] = 24 + seedB * 40 + (i % 2 === 0 ? 12 : 0);
        opacities[index] = 0.1 + seedA * 0.15;
        index++;
      }
    }
    activePuffs = index;
    centerAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    opacityAttr.needsUpdate = true;
    geo.instanceCount = activePuffs;
  };

  const scan = (params: MountainFogUpdateParams, clusterBudget: number) => {
    activeClusters = 0;
    if (clusterBudget <= 0) {
      activePuffs = 0;
      geo.instanceCount = 0;
      return;
    }

    const radius = Math.min(560, Math.max(260, params.renderDistance * 0.45));
    const steps = Math.floor(radius / SCAN_STEP);
    const originX = Math.round(params.px / SCAN_STEP) * SCAN_STEP;
    const originZ = Math.round(params.pz / SCAN_STEP) * SCAN_STEP;
    const cameraY = params.camera.position.y;

    for (let dz = -steps; dz <= steps && activeClusters < clusterBudget; dz++) {
      for (let dx = -steps; dx <= steps && activeClusters < clusterBudget; dx++) {
        const x = originX + dx * SCAN_STEP;
        const z = originZ + dz * SCAN_STEP;
        const ddx = x - params.px;
        const ddz = z - params.pz;
        if (ddx * ddx + ddz * ddz > radius * radius) continue;
        if (params.biomeAt(x, z) !== 'mountains') continue;
        const h = params.sampleHeight(x, z);
        if (!Number.isFinite(h) || h < MIN_PEAK_HEIGHT) continue;
        // Ridge/peak test: only crests inside the field qualify, so the clouds
        // sit on the skyline instead of floating over every slope.
        if (
          h < params.sampleHeight(x + SCAN_STEP, z) ||
          h < params.sampleHeight(x - SCAN_STEP, z) ||
          h < params.sampleHeight(x, z + SCAN_STEP) ||
          h < params.sampleHeight(x, z - SCAN_STEP)
        ) {
          continue;
        }
        let tooClose = false;
        for (let c = 0; c < activeClusters; c++) {
          const sdx = x - clusterX[c];
          const sdz = z - clusterZ[c];
          if (sdx * sdx + sdz * sdz < CLUSTER_SPACING * CLUSTER_SPACING) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        clusterSphere.center.set(x, h + 4, z);
        if (params.frustum && !params.frustum.intersectsSphere(clusterSphere)) continue;
        // Keep a floor of clearance so the banks hug peaks, not the camera.
        if (cameraY > h + 220) continue;
        clusterX[activeClusters] = x;
        clusterY[activeClusters] = h;
        clusterZ[activeClusters] = z;
        activeClusters++;
      }
    }
    writePuffs();
  };

  const update = (params: MountainFogUpdateParams) => {
    if (!params.active) {
      root.visible = false;
      signal = 0;
      scanTimer = 0;
      return;
    }

    const clusterBudget = CLUSTER_BUDGET[params.quality] ?? CLUSTER_BUDGET.high;
    if (clusterBudget !== appliedClusterBudget) {
      appliedClusterBudget = clusterBudget;
      scanTimer = 0;
    }
    uniforms.uFadeEnd.value = Math.min(1400, Math.max(420, params.renderDistance * 0.85));
    uniforms.uFadeStart.value = 55;

    timeSec += params.dt;
    uniforms.uTime.value = timeSec;

    scanTimer -= params.dt;
    if (scanTimer <= 0) {
      scanTimer = SCAN_INTERVAL_SEC;
      scan(params, clusterBudget);
    }

    root.visible = activePuffs > 0;
    if (!root.visible) return;
    signal = Math.min(1, signal + params.dt * 1.6);
    uniforms.uOpacity.value = signal * 0.34;
  };

  const dispose = () => {
    scene.remove(root);
    geo.dispose();
    material.dispose();
  };

  return {
    root,
    update,
    getBudget: () => ({ maxPuffs: MAX_PUFFS, activePuffs, clusters: activeClusters }),
    dispose,
  };
}

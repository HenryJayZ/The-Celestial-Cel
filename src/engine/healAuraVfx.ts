import * as THREE from 'three';
import { QualityPreset } from '../game/types';

/**
 * HEALING SANCTUARY VFX — luminous emerald aura + drifting low fog.
 *
 * Why this module exists:
 *  - The old green "wall" around Cel was a plain open cylinder mesh that read as
 *    a giant flat wall from the third-person camera. Thick additive walls also
 *    looked like a low-quality prototype instead of a healing field.
 *  - This replacement is a silhouette-hugging aura (fresnel rim shader), a soft
 *    floor light pool, and layered billboarded green mist puffs.
 *
 * Performance contract:
 *  - Every buffer is allocated exactly once at creation.
 *  - Per-frame work is uniform/scalar writes plus two shell rotations.
 *  - Fog is one InstancedBufferGeometry draw call with a hard instance budget;
 *    quality only changes `instanceCount` (no reallocation, no material churn).
 *  - Nothing here allocates THREE objects or arrays inside `update`.
 */

export interface HealAuraUpdateParams {
  dt: number;
  elapsed: number;
  x: number;
  y: number;
  z: number;
  visible: boolean;
  /** Only an explicit Low preset keeps the legacy cheap cylinder wall. */
  quality: QualityPreset;
}

export interface HealAuraVfx {
  root: THREE.Group;
  /** Fog puff budget for the active quality preset (debug/tests). */
  getFogCount: () => number;
  update: (params: HealAuraUpdateParams) => void;
  dispose: () => void;
}

const MAX_FOG_PUFFS = 28;

/** Low gets a token mist; medium/high/ultra/max scale up to the pooled ceiling. */
const FOG_BUDGETS: Record<QualityPreset, number> = {
  low: 8,
  medium: 14,
  high: 20,
  ultra: 28,
  max: 28,
  custom: 20,
};

const HEAL_AURA_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFacing;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vFacing = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

const HEAL_AURA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  varying float vFacing;
  void main() {
    // Vertical taper: no flat top or bottom edge, so it can never read as a wall.
    float vertical = smoothstep(0.0, 0.26, vUv.y) * (1.0 - smoothstep(0.52, 1.0, vUv.y));
    // Fresnel rim hugs the silhouette instead of filling the volume.
    float rim = pow(1.0 - vFacing, 1.35);
    float swirl = 0.6 + 0.4 * sin(vUv.x * 18.849 + uTime * 2.35
      + sin(vUv.y * 5.0 - uTime * 1.7) * 1.65);
    float rising = 0.55 + 0.45 * sin(vUv.y * 9.0 - uTime * 3.1 + vUv.x * 6.283);
    float alpha = vertical * max(rim, 0.18) * swirl * rising * uOpacity;
    if (alpha < 0.004) discard;
    vec3 col = mix(uColorA, uColorB, clamp(vUv.y * 1.15, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

const FOG_VERT = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec3 aSeed;
  attribute float aSize;
  attribute float aOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec3 p = aCenter;
    float drift = uTime * (0.35 + aSeed.x * 0.55);
    p.x += sin(drift * 1.7 + aSeed.y * 6.28318) * (0.28 + aSeed.z * 0.42);
    p.z += cos(drift * 1.31 + aSeed.z * 6.28318) * (0.28 + aSeed.y * 0.38);
    p.y += sin(drift * 0.92 + aSeed.x * 3.1) * (0.05 + aSeed.z * 0.08);
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    // Local +Y + camera billboarding keeps the mist readable from every angle.
    vec3 world = (modelMatrix * vec4(p, 1.0)).xyz
      + (camRight * position.x + camUp * position.y) * aSize;
    vAlpha = aOpacity;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const FOG_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec2 d = vUv - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float soft = pow(1.0 - r, 1.55);
    float core = pow(1.0 - r, 5.0);
    float alpha = soft * vAlpha * uOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(mix(uColorB, uColorA, core), alpha);
  }
`;

const FLOOR_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    vec2 d = vUv - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float falloff = pow(1.0 - r, 2.2);
    float ripple = 0.72 + 0.28 * sin(r * 12.0 - uTime * 3.4);
    gl_FragColor = vec4(uColor, falloff * ripple * uOpacity);
  }
`;

const FLOOR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const hash01 = (a: number, b: number, salt: number): number => {
  const n = Math.sin(a * 127.1 + b * 311.7 + salt * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};

export function createHealAuraVfx(scene: THREE.Scene): HealAuraVfx {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  // --- Silhouette-hugging aura shells (outer emerald + inner mint) ----------
  const auraUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uColorA: { value: new THREE.Color(0x34d399) },
    uColorB: { value: new THREE.Color(0xa7f3d0) },
  };
  const auraMat = new THREE.ShaderMaterial({
    uniforms: auraUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: HEAL_AURA_VERT,
    fragmentShader: HEAL_AURA_FRAG,
  });
  const outerGeo = new THREE.CylinderGeometry(0.9, 1.12, 2.0, 30, 1, true);
  outerGeo.translate(0, 1.0, 0);
  const outerShell = new THREE.Mesh(outerGeo, auraMat);
  outerShell.renderOrder = 4;

  const innerUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uColorA: { value: new THREE.Color(0x6ee7b7) },
    uColorB: { value: new THREE.Color(0xecfdf5) },
  };
  const innerMat = new THREE.ShaderMaterial({
    uniforms: innerUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: HEAL_AURA_VERT,
    fragmentShader: HEAL_AURA_FRAG,
  });
  const innerGeo = new THREE.CylinderGeometry(0.62, 0.74, 1.72, 26, 1, true);
  innerGeo.translate(0, 0.92, 0);
  const innerShell = new THREE.Mesh(innerGeo, innerMat);
  innerShell.renderOrder = 5;

  // --- Ground light pool ----------------------------------------------------
  const floorUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uColor: { value: new THREE.Color(0x34d399) },
  };
  const floorMat = new THREE.ShaderMaterial({
    uniforms: floorUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: FLOOR_VERT,
    fragmentShader: FLOOR_FRAG,
  });
  const floorGeo = new THREE.PlaneGeometry(5.0, 5.0);
  const floorGlow = new THREE.Mesh(floorGeo, floorMat);
  floorGlow.rotation.x = -Math.PI / 2;
  floorGlow.position.y = 0.045;
  floorGlow.renderOrder = 3;

  // --- Low drifting healing mist (single instanced draw call) --------------
  const fogGeo = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  fogGeo.index = plane.index;
  fogGeo.setAttribute('position', plane.getAttribute('position'));
  fogGeo.setAttribute('uv', plane.getAttribute('uv'));

  const centers = new Float32Array(MAX_FOG_PUFFS * 3);
  const seeds = new Float32Array(MAX_FOG_PUFFS * 3);
  const sizes = new Float32Array(MAX_FOG_PUFFS);
  const opacities = new Float32Array(MAX_FOG_PUFFS);
  for (let i = 0; i < MAX_FOG_PUFFS; i++) {
    const angle = hash01(i, 3, 1) * Math.PI * 2;
    const radius = 1.15 + hash01(i, 7, 2) * 2.05;
    centers[i * 3] = Math.cos(angle) * radius;
    centers[i * 3 + 1] = 0.12 + hash01(i, 11, 3) * 0.78;
    centers[i * 3 + 2] = Math.sin(angle) * radius;
    seeds[i * 3] = hash01(i, 13, 4);
    seeds[i * 3 + 1] = hash01(i, 17, 5);
    seeds[i * 3 + 2] = hash01(i, 19, 6);
    sizes[i] = 0.95 + hash01(i, 23, 7) * 1.15;
    opacities[i] = 0.2 + hash01(i, 29, 8) * 0.26;
  }
  fogGeo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centers, 3));
  fogGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
  fogGeo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1));
  fogGeo.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(opacities, 1));
  fogGeo.instanceCount = FOG_BUDGETS.high;

  const fogUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uColorA: { value: new THREE.Color(0xa7f3d0) },
    uColorB: { value: new THREE.Color(0x22c55e) },
  };
  const fogMat = new THREE.ShaderMaterial({
    uniforms: fogUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: FOG_VERT,
    fragmentShader: FOG_FRAG,
  });
  const fog = new THREE.Mesh(fogGeo, fogMat);
  fog.frustumCulled = false;
  fog.renderOrder = 6;

  root.add(floorGlow, outerShell, innerShell, fog);

  let fogCount = FOG_BUDGETS.high;
  let appliedQuality: QualityPreset | null = null;
  let signal = 0;

  const setQuality = (quality: QualityPreset) => {
    if (quality === appliedQuality) return;
    appliedQuality = quality;
    fogCount = FOG_BUDGETS[quality] ?? FOG_BUDGETS.high;
    fogGeo.instanceCount = fogCount;
  };

  const update = (params: HealAuraUpdateParams) => {
    setQuality(params.quality);
    if (!params.visible) {
      // Fade out fast instead of popping; the group hides once the tail ends.
      signal = Math.max(0, signal - params.dt * 6.5);
      if (signal <= 0.002) {
        root.visible = false;
        auraUniforms.uOpacity.value = 0;
        innerUniforms.uOpacity.value = 0;
        floorUniforms.uOpacity.value = 0;
        fogUniforms.uOpacity.value = 0;
        return;
      }
    } else {
      root.visible = true;
      signal = Math.min(1, signal + params.dt * 5.0);
    }

    root.position.set(params.x, params.y, params.z);
    const t = params.elapsed;
    const pulse = 0.86 + Math.sin(t * 6.4) * 0.14;
    auraUniforms.uTime.value = t;
    auraUniforms.uOpacity.value = signal * 0.55 * pulse;
    innerUniforms.uTime.value = t * 1.35 + 4.2;
    innerUniforms.uOpacity.value = signal * 0.42;
    floorUniforms.uTime.value = t;
    floorUniforms.uOpacity.value = signal * 0.5;
    fogUniforms.uTime.value = t;
    fogUniforms.uOpacity.value = signal * 0.82;
    outerShell.rotation.y = t * 0.55;
    innerShell.rotation.y = -t * 0.82;
    outerShell.scale.setScalar(1 + Math.sin(t * 5.1) * 0.045);
    innerShell.scale.setScalar(1.04 - Math.sin(t * 6.8) * 0.05);
    floorGlow.scale.setScalar(1 + Math.sin(t * 4.2) * 0.08);
  };

  const dispose = () => {
    scene.remove(root);
    outerGeo.dispose();
    innerGeo.dispose();
    floorGeo.dispose();
    fogGeo.dispose();
    auraMat.dispose();
    innerMat.dispose();
    floorMat.dispose();
    fogMat.dispose();
  };

  return {
    root,
    getFogCount: () => fogCount,
    update,
    dispose,
  };
}

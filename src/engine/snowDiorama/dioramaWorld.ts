import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createBirdTexture,
  createGlowTexture,
  createIceTexture,
  createLighthouseTexture,
  createTowerFacadeTextures,
  mulberry32,
} from './dioramaTextures';

const TAU = Math.PI * 2;
const ISLAND_RADIUS = 24.4;
const CLEAR_BAND_INNER = 9.55;
const CLEAR_BAND_OUTER = 16.25;
const LAKE_X = 16.6;
const LAKE_Z = 7.0;
const LAKE_RX = 6.6;
const LAKE_RZ = 4.35;
const COTTAGE_COUNT = 54;

/** World-space helpers reused by every instance update — zero per-frame allocs. */
const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchVec = new THREE.Vector3();
const scratchColor = new THREE.Color();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function composeInto(
  mesh: THREE.InstancedMesh,
  index: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  sx: number,
  sy: number,
  sz: number,
): void {
  scratchPos.set(x, y, z);
  scratchQuat.setFromAxisAngle(Y_AXIS, yaw);
  scratchScale.set(sx, sy, sz);
  scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
  mesh.setMatrixAt(index, scratchMatrix);
}

function tintGeometry(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const color = new THREE.Color(hex);
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    colors[o] = color.r;
    colors[o + 1] = color.g;
    colors[o + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error('Snow diorama geometry merge failed');
  for (const part of parts) part.dispose();
  return merged;
}

function mergeWithGroups(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, true);
  if (!merged) throw new Error('Snow diorama grouped geometry merge failed');
  for (const part of parts) part.dispose();
  return merged;
}

function inLake(x: number, z: number, pad = 1): boolean {
  const dx = (x - LAKE_X) / (LAKE_RX * pad);
  const dz = (z - LAKE_Z) / (LAKE_RZ * pad);
  return dx * dx + dz * dz < 1;
}

export interface DioramaWorld {
  root: THREE.Group;
  /** x,z,radius collision discs (cottages, lighthouse, pylon bases). */
  obstacles: Float32Array;
  clearBandInner: number;
  clearBandOuter: number;
  setViewport: (bufferHeight: number) => void;
  update: (dt: number, time: number, clear: number, warmth: number, yaw: number) => void;
}

/**
 * Builds the miniature island: a snow-buried mountain town ringing a stylized
 * city core, with a frozen lake, lighthouse, cable car and all the tiny
 * "living tabletop" props. Every placement is seeded, every static set is
 * instanced, and the whole thing shares a tiny material palette.
 */
export function createDioramaWorld(maskTexture: THREE.Texture): DioramaWorld {
  const rng = mulberry32(0x5eed0216);
  const root = new THREE.Group();
  root.name = 'snow-diorama-world';

  const glowTex = createGlowTexture();
  const glowWorldMat = (color: number, opacity: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

  // ── Lights ────────────────────────────────────────────────────────────────
  const hemi = new THREE.HemisphereLight(0x8eb6e8, 0x1b2740, 1.05);
  root.add(hemi);
  const moonLight = new THREE.DirectionalLight(0xd6e6ff, 1.55);
  moonLight.position.set(30, 46, 24);
  root.add(moonLight);
  const windowWarmth = new THREE.DirectionalLight(0xffa46a, 0.32);
  windowWarmth.position.set(-22, 12, -18);
  root.add(windowWarmth);

  // ── Sky dome, stars, moon ────────────────────────────────────────────────
  // Screen-space dusk gradient. A world-space gradient samples the dome's
  // lower hemisphere from this tilted orthographic angle and goes black, so
  // this backdrop is keyed to the framebuffer instead: deep indigo crown,
  // dusty aurora horizon, then darkness beneath the island.
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uHeight: { value: 1000 },
      uTop: { value: new THREE.Color(0x03060f) },
      uHorizon: { value: new THREE.Color(0x3c5478) },
      uBottom: { value: new THREE.Color(0x070d1c) },
      uGlow: { value: new THREE.Color(0x8a577a) },
    },
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHeight;
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uBottom;
      uniform vec3 uGlow;
      void main() {
        float t = clamp(gl_FragCoord.y / max(1.0, uHeight), 0.0, 1.0);
        vec3 col = mix(uBottom, uHorizon, smoothstep(0.04, 0.43, t));
        col = mix(col, uTop, smoothstep(0.47, 0.93, t));
        float horizonBand = exp(-pow((t - 0.445) / 0.13, 2.0));
        col += uGlow * horizonBand * 0.52;
        float highHaze = exp(-pow((t - 0.7) / 0.24, 2.0));
        col += vec3(0.035, 0.06, 0.13) * highHaze;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(200, 48, 24), skyMat);
  skyDome.renderOrder = -10;
  skyDome.frustumCulled = false;
  root.add(skyDome);

  const starCount = 380;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const a = rng() * TAU;
    const y = 0.16 + rng() * 0.8;
    const r = Math.sqrt(Math.max(0.02, 1 - y * y)) * 188;
    starPositions[i * 3] = Math.cos(a) * r;
    starPositions[i * 3 + 1] = y * 188;
    starPositions[i * 3 + 2] = Math.sin(a) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xbfe0ff,
    size: 2.2,
    map: glowTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    fog: false,
    toneMapped: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  root.add(stars);

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(3.4, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff2d2, toneMapped: false }),
  );
  moon.position.set(44, 60, -54);
  root.add(moon);
  const moonGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffdfae,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  moonGlow.position.copy(moon.position);
  moonGlow.scale.setScalar(34);
  root.add(moonGlow);

  // Cloud sea beneath the floating island (single Points draw).
  const cloudRng = mulberry32(0xc10d5);
  const cloudCount = 46;
  const cloudPositions = new Float32Array(cloudCount * 3);
  for (let i = 0; i < cloudCount; i++) {
    const a = cloudRng() * TAU;
    const r = 9 + Math.sqrt(cloudRng()) * 32;
    cloudPositions[i * 3] = Math.cos(a) * r;
    cloudPositions[i * 3 + 1] = -6.5 - cloudRng() * 7.5;
    cloudPositions[i * 3 + 2] = Math.sin(a) * r;
  }
  const cloudGeo = new THREE.BufferGeometry();
  cloudGeo.setAttribute('position', new THREE.BufferAttribute(cloudPositions, 3));
  const cloudMat = new THREE.PointsMaterial({
    color: 0xaac8e8,
    size: 12,
    map: glowTex,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    fog: false,
    toneMapped: false,
  });
  const cloudSea = new THREE.Points(cloudGeo, cloudMat);
  cloudSea.frustumCulled = false;
  root.add(cloudSea);

  // ── Island base: snow lip, strata rock, floating underside ───────────────
  const baseParts: THREE.BufferGeometry[] = [];
  const lip = tintGeometry(new THREE.CylinderGeometry(24.9, 24.2, 0.9, 72, 1, false), 0xdfeefc);
  lip.translate(0, -0.45, 0);
  baseParts.push(lip);
  const upperRock = tintGeometry(new THREE.CylinderGeometry(24.25, 22.8, 2.6, 60, 1, false), 0x32435c);
  upperRock.translate(0, -2.2, 0);
  baseParts.push(upperRock);
  const lowerRock = tintGeometry(new THREE.CylinderGeometry(22.8, 17.5, 3.8, 52, 1, false), 0x27364d);
  lowerRock.translate(0, -5.4, 0);
  baseParts.push(lowerRock);
  const underside = tintGeometry(new THREE.ConeGeometry(17.5, 15, 40, 1, false), 0x1d2b3f);
  underside.rotateX(Math.PI);
  underside.translate(0, -14.6, 0);
  baseParts.push(underside);
  const islandBase = new THREE.Mesh(
    mergeParts(baseParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.02 }),
  );
  root.add(islandBase);

  // ── Snow ground (procedural clear mask) ──────────────────────────────────
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.02,
  });
  groundMat.customProgramCacheKey = () => 'snow-diorama-ground';
  groundMat.onBeforeCompile = (shader) => {
    shader.uniforms.uClearMap = { value: maskTexture };
    shader.uniforms.uClearBox = { value: new THREE.Vector4(-24.4, -24.4, 48.8, 48.8) };
    shader.uniforms.uSnowColor = { value: new THREE.Color(0xdcebfa) };
    shader.uniforms.uStoneColor = { value: new THREE.Color(0x5c6a7c) };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uClearBox;
        varying vec2 vMaskUv;
        varying vec3 vSnowWorld;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 snowWorldPos = modelMatrix * vec4(transformed, 1.0);
        vSnowWorld = snowWorldPos.xyz;
        vMaskUv = (snowWorldPos.xz - uClearBox.xy) / uClearBox.zw;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uClearMap;
        uniform vec3 uSnowColor;
        uniform vec3 uStoneColor;
        varying vec2 vMaskUv;
        varying vec3 vSnowWorld;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 snowCell = floor(vSnowWorld.xz * 2.2);
        float snowHash = fract(sin(dot(snowCell, vec2(127.1, 311.7))) * 43758.5453);
        float dune = sin(vSnowWorld.x * 0.52 + sin(vSnowWorld.z * 0.43) * 1.7) * 0.5 + 0.5;
        vec3 snowTone = uSnowColor * (0.955 + 0.045 * dune + snowHash * 0.035);
        vec3 stoneTone = uStoneColor * (0.8 + 0.36 * snowHash);
        float cleared = texture2D(uClearMap, vMaskUv).r;
        float clearMix = smoothstep(0.05, 0.5, cleared);
        diffuseColor.rgb = mix(snowTone, stoneTone, clearMix);
        float edge = smoothstep(0.0, 0.18, cleared) * (1.0 - smoothstep(0.24, 0.62, cleared));
        diffuseColor.rgb += vec3(0.2, 0.11, 0.05) * edge * 0.4;`,
      );
  };
  const groundGeo = new THREE.CircleGeometry(24.35, 144);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.y = 0.005;
  root.add(ground);

  const rim = new THREE.Mesh(
    new THREE.RingGeometry(23.7, 24.95, 144),
    new THREE.MeshStandardMaterial({ color: 0xe8f3ff, roughness: 0.88 }),
  );
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.02;
  root.add(rim);

  // Soft warmth ribbons pooling over the city and the town ring.
  const cityGlowMat = glowWorldMat(0x79a8ff, 0.07);
  const cityGlow = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), cityGlowMat);
  cityGlow.rotation.x = -Math.PI / 2;
  cityGlow.position.y = 0.06;
  cityGlow.renderOrder = 2;
  root.add(cityGlow);
  const townGlowMat = glowWorldMat(0xffa05c, 0.06);
  const townGlow = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), townGlowMat);
  townGlow.rotation.x = -Math.PI / 2;
  townGlow.position.y = 0.055;
  townGlow.renderOrder = 2;
  root.add(townGlow);

  // ── City plate, ring road, radial avenues ────────────────────────────────
  const plaza = new THREE.Mesh(
    new THREE.CircleGeometry(8.55, 80),
    new THREE.MeshStandardMaterial({ color: 0x1d2839, roughness: 0.92, metalness: 0.05 }),
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.y = 0.045;
  root.add(plaza);

  const roadParts: THREE.BufferGeometry[] = [];
  const ring = new THREE.RingGeometry(8.55, 9.5, 96);
  ring.rotateX(-Math.PI / 2);
  roadParts.push(ring);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.22;
    const avenue = new THREE.PlaneGeometry(0.62, 7.1);
    avenue.rotateX(-Math.PI / 2);
    avenue.rotateY(-a);
    avenue.translate(Math.cos(a) * 4.1, 0, Math.sin(a) * 4.1);
    roadParts.push(avenue);
  }
  const roads = new THREE.Mesh(
    mergeParts(roadParts),
    new THREE.MeshStandardMaterial({ color: 0x2a3648, roughness: 0.78, metalness: 0.08 }),
  );
  roads.position.y = 0.065;
  root.add(roads);

  const townRoad = new THREE.Mesh(
    new THREE.RingGeometry(9.5, 10.2, 128),
    new THREE.MeshStandardMaterial({ color: 0x3a4557, roughness: 0.82, metalness: 0.04 }),
  );
  townRoad.rotation.x = -Math.PI / 2;
  townRoad.position.y = 0.058;
  root.add(townRoad);

  // ── City towers (instanced, 3 silhouettes, shared window atlas) ──────────
  const facade = createTowerFacadeTextures();
  const towerHeights = [2.7, 4.5, 6.7];
  const towerWidths = [2.15, 1.85, 1.55];
  const towerGeos = towerHeights.map((h, i) => {
    const geo = new THREE.BoxGeometry(towerWidths[i], h, towerWidths[i]);
    geo.translate(0, h / 2, 0);
    return geo;
  });
  const towerMats = towerHeights.map((_, i) => {
    return new THREE.MeshStandardMaterial({
      map: facade.facade,
      emissive: new THREE.Color(0xffbd7d),
      emissiveMap: facade.windows,
      emissiveIntensity: 1.1 + i * 0.12,
      roughness: 0.72,
      metalness: 0.14,
      color: 0xd8e6ff,
    });
  });

  interface TowerSlot {
    variant: number;
    x: number;
    z: number;
    sx: number;
    sz: number;
    rot: number;
    tint: THREE.Color;
  }
  const towerSlots: TowerSlot[] = [];
  const placed: Array<{ x: number; z: number; r: number }> = [];
  let attempts = 0;
  while (towerSlots.length < 36 && attempts < 900) {
    attempts++;
    const angle = rng() * TAU;
    const radius = 2.75 + Math.sqrt(rng()) * 5.4;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (radius < 3.05) continue;
    let blocked = false;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const min = (p.r + 1.9) * 0.62;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < min * min) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    const variant = radius > 5.9 ? 0 : radius > 3.9 ? 1 : 2;
    const sx = 0.78 + rng() * 0.5;
    const sz = 0.78 + rng() * 0.5;
    const tint = new THREE.Color().setHSL(0.55 + rng() * 0.07, 0.16 + rng() * 0.12, 0.78 + rng() * 0.14);
    towerSlots.push({ variant, x, z, sx, sz, rot: Math.round(rng() * 4) * (Math.PI / 2), tint });
    placed.push({ x, z, r: Math.max(sx, sz) * towerWidths[variant] * 0.5 });
  }
  // Outskirts: low blocks hugging the ring road.
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * TAU + rng() * 0.12;
    const radius = 7.35 + rng() * 0.8;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const sx = 0.55 + rng() * 0.25;
    const sz = 0.55 + rng() * 0.25;
    const tint = new THREE.Color().setHSL(0.58, 0.12, 0.66 + rng() * 0.12);
    towerSlots.push({ variant: 0, x, z, sx, sz, rot: Math.round(rng() * 4) * (Math.PI / 2), tint });
  }

  const towerMeshes: THREE.InstancedMesh[] = [];
  const towerCapSlots: Array<{ x: number; z: number; y: number; sx: number; sz: number; rot: number }> = [];
  for (let v = 0; v < 3; v++) {
    const slots = towerSlots.filter((s) => s.variant === v);
    if (slots.length === 0) continue;
    const mesh = new THREE.InstancedMesh(towerGeos[v], towerMats[v], slots.length);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      composeInto(mesh, i, s.x, 0.07, s.z, s.rot, s.sx, 1, s.sz);
      mesh.setColorAt(i, s.tint);
      towerCapSlots.push({
        x: s.x,
        z: s.z,
        y: towerHeights[v] + 0.1,
        sx: towerWidths[v] * s.sx + 0.12,
        sz: towerWidths[v] * s.sz + 0.12,
        rot: s.rot,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    towerMeshes.push(mesh);
    root.add(mesh);
  }

  const towerCaps = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.16, 1),
    new THREE.MeshStandardMaterial({ color: 0xeaf4ff, roughness: 0.85 }),
    towerCapSlots.length,
  );
  for (let i = 0; i < towerCapSlots.length; i++) {
    const c = towerCapSlots[i];
    composeInto(towerCaps, i, c.x, c.y, c.z, c.rot, c.sx, 1, c.sz);
  }
  towerCaps.instanceMatrix.needsUpdate = true;
  root.add(towerCaps);

  // Central citadel: dark spire, emissive rings, crystal crown.
  const citadel = new THREE.Group();
  const citadelBase = new THREE.Mesh(
    new THREE.CylinderGeometry(2.15, 2.45, 0.7, 24),
    new THREE.MeshStandardMaterial({ color: 0x2a3852, roughness: 0.6, metalness: 0.25 }),
  );
  citadelBase.position.y = 0.4;
  citadel.add(citadelBase);
  const spire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 1.35, 7.4, 12),
    new THREE.MeshStandardMaterial({
      color: 0x34456a,
      roughness: 0.35,
      metalness: 0.55,
      emissive: 0x203a66,
      emissiveIntensity: 0.7,
    }),
  );
  spire.position.y = 4.5;
  citadel.add(spire);
  const ringParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.TorusGeometry(1.05 - i * 0.16, 0.045, 6, 32);
    r.rotateX(Math.PI / 2);
    r.translate(0, 3.2 + i * 1.5, 0);
    ringParts.push(r);
  }
  const citadelRings = new THREE.Mesh(
    mergeParts(ringParts),
    new THREE.MeshBasicMaterial({ color: 0x8fd6ff, transparent: true, opacity: 0.85, toneMapped: false }),
  );
  citadel.add(citadelRings);
  const crown = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.62),
    new THREE.MeshBasicMaterial({ color: 0xb9e6ff, transparent: true, opacity: 0.92, toneMapped: false }),
  );
  crown.position.y = 8.6;
  citadel.add(crown);
  const crownGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0x9bdcff,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  crownGlow.position.y = 8.6;
  crownGlow.scale.setScalar(5.5);
  citadel.add(crownGlow);
  root.add(citadel);

  // ── Snow drifts & coastal rocks ─────────────────────────────────────────
  const driftGeo = new THREE.IcosahedronGeometry(1, 1);
  const driftMat = new THREE.MeshStandardMaterial({ color: 0xe4f0fd, roughness: 0.9, flatShading: true });
  const driftCount = 96;
  const drifts = new THREE.InstancedMesh(driftGeo, driftMat, driftCount);
  for (let i = 0; i < driftCount; i++) {
    const angle = rng() * TAU;
    const radius = 10.4 + rng() * 6.6;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (inLake(x, z, 1.12)) {
      composeInto(drifts, i, x, -9, z, 0, 0, 0, 0);
      continue;
    }
    const s = 0.5 + rng() * 1.5;
    composeInto(drifts, i, x, -0.12, z, rng() * TAU, s, 0.22 + rng() * 0.2, s * (0.6 + rng() * 0.7));
  }
  drifts.instanceMatrix.needsUpdate = true;
  root.add(drifts);

  const rockCount = 34;
  const rocks = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x384a63, roughness: 0.95, flatShading: true }),
    rockCount,
  );
  for (let i = 0; i < rockCount; i++) {
    const angle = rng() * TAU;
    const radius = 22.2 + rng() * 2.4;
    const s = 0.45 + rng() * 1.35;
    composeInto(rocks, i, Math.cos(angle) * radius, -0.3 - rng() * 0.35, Math.sin(angle) * radius, rng() * TAU, s, s * 0.7, s);
  }
  rocks.instanceMatrix.needsUpdate = true;
  root.add(rocks);

  // ── Cottages (grouped body + warm windows, one instanced draw per group) ─
  interface Cottage {
    x: number;
    z: number;
    rot: number;
    scale: number;
    revealAt: number;
    chimneyX: number;
    chimneyY: number;
    chimneyZ: number;
  }
  const cottages: Cottage[] = [];
  const obstaclesList: number[] = [];
  for (let i = 0; i < COTTAGE_COUNT; i++) {
    const angle = (i / COTTAGE_COUNT) * TAU + (rng() - 0.5) * 0.07;
    const radius = 10.95 + (i % 3) * 1.5 + (rng() - 0.5) * 0.5;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (inLake(x, z, 1.28)) continue;
    if (Math.hypot(x - 19.8, z + 2.4) < 3.1) continue;
    const scale = 1.04 + rng() * 0.34;
    const rot = Math.atan2(-x, -z) + (rng() - 0.5) * 0.35;
    const cottage: Cottage = {
      x,
      z,
      rot,
      scale,
      revealAt: 0.02 + rng() * 0.4,
      chimneyX: 0,
      chimneyY: 0,
      chimneyZ: 0,
    };
    const cx = 0.42 * scale;
    const cz = -0.18 * scale;
    cottage.chimneyX = x + Math.cos(rot) * cx + Math.sin(rot) * cz;
    cottage.chimneyZ = z - Math.sin(rot) * cx + Math.cos(rot) * cz;
    cottage.chimneyY = 1.66 * scale;
    cottages.push(cottage);
    obstaclesList.push(x, z, 1.2 * scale);
  }
  const cottageCount = cottages.length;

  const cottageBodyParts: THREE.BufferGeometry[] = [];
  const base = new THREE.BoxGeometry(1.5, 0.95, 1.2);
  base.translate(0, 0.475, 0);
  cottageBodyParts.push(tintGeometry(base, 0x9b7458));
  const roof = new THREE.ConeGeometry(1.08, 0.78, 4);
  roof.rotateY(Math.PI / 4);
  roof.translate(0, 1.34, 0);
  cottageBodyParts.push(tintGeometry(roof, 0xedf6ff));
  const ridge = new THREE.BoxGeometry(0.86, 0.09, 0.86);
  ridge.translate(0, 1.74, 0);
  cottageBodyParts.push(tintGeometry(ridge, 0xf7fbff));
  const chimney = new THREE.BoxGeometry(0.17, 0.62, 0.17);
  chimney.translate(0.42, 1.5, -0.18);
  cottageBodyParts.push(tintGeometry(chimney, 0x3d3b46));
  const door = new THREE.BoxGeometry(0.3, 0.46, 0.05);
  door.translate(0, 0.28, 0.61);
  cottageBodyParts.push(tintGeometry(door, 0x3b2c22));
  const cottageBody = mergeParts(cottageBodyParts);

  const windowParts: THREE.BufferGeometry[] = [];
  const windowTints = [0xffc980, 0xffdca6, 0xffb469, 0xffd391];
  const addWindow = (x: number, y: number, z: number, flip: boolean, tint: number): void => {
    const w = new THREE.PlaneGeometry(0.28, 0.32);
    if (flip) w.rotateY(Math.PI);
    w.translate(x, y, z);
    windowParts.push(tintGeometry(w, tint));
  };
  addWindow(-0.34, 0.62, 0.606, false, windowTints[0]);
  addWindow(0.34, 0.62, 0.606, false, windowTints[1]);
  addWindow(-0.34, 0.62, -0.606, true, windowTints[2]);
  addWindow(0.34, 0.62, -0.606, true, windowTints[3]);
  const cottageWindows = mergeParts(windowParts);
  const cottageGeo = mergeWithGroups([cottageBody, cottageWindows]);

  const cottageBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02 });
  const cottageWindowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const cottageMesh = new THREE.InstancedMesh(cottageGeo, [cottageBodyMat, cottageWindowMat], cottageCount);
  const cottageGrow = new Float32Array(cottageCount);
  for (let i = 0; i < cottageCount; i++) {
    const c = cottages[i];
    const g = 0.82;
    cottageGrow[i] = g;
    composeInto(cottageMesh, i, c.x, -0.06 * (1 - g), c.z, c.rot, c.scale * g, c.scale * g, c.scale * g);
    const tint = 0.9 + rng() * 0.16;
    cottageMesh.setColorAt(i, scratchColor.setRGB(tint, tint * 0.98, tint * 0.94) );
  }
  cottageMesh.instanceMatrix.needsUpdate = true;
  if (cottageMesh.instanceColor) cottageMesh.instanceColor.needsUpdate = true;
  root.add(cottageMesh);

  // ── Lamp posts around the town ring ─────────────────────────────────────
  const lampCount = 34;
  const lampPositions: Array<{ x: number; z: number }> = [];
  const lampMetalParts: THREE.BufferGeometry[] = [];
  const pole = new THREE.CylinderGeometry(0.045, 0.065, 1.15, 6);
  pole.translate(0, 0.575, 0);
  lampMetalParts.push(tintGeometry(pole, 0x252c39));
  const arm = new THREE.BoxGeometry(0.3, 0.06, 0.06);
  arm.translate(0.12, 1.12, 0);
  lampMetalParts.push(tintGeometry(arm, 0x252c39));
  const cap = new THREE.ConeGeometry(0.16, 0.12, 6);
  cap.translate(0.24, 1.2, 0);
  lampMetalParts.push(tintGeometry(cap, 0xe8f2ff));
  const lampMetal = mergeParts(lampMetalParts);
  const lampGlass = new THREE.SphereGeometry(0.105, 8, 6);
  lampGlass.translate(0.24, 1.09, 0);
  const lampGeo = mergeWithGroups([lampMetal, tintGeometry(lampGlass, 0xffce86)]);
  const lampMesh = new THREE.InstancedMesh(
    lampGeo,
    [
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.35 }),
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    ],
    lampCount,
  );
  for (let i = 0; i < lampCount; i++) {
    const angle = (i / lampCount) * TAU + 0.05;
    const radius = 9.72;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    lampPositions.push({ x, z });
    composeInto(lampMesh, i, x, 0.02, z, angle + Math.PI / 2, 1, 1, 1);
  }
  lampMesh.instanceMatrix.needsUpdate = true;
  root.add(lampMesh);

  // ── Trees (single merged conifer mesh, instanced) ────────────────────────
  const treeParts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.07, 0.11, 0.55, 5);
  trunk.translate(0, 0.275, 0);
  treeParts.push(tintGeometry(trunk, 0x4a3a2e));
  const tierA = new THREE.ConeGeometry(0.62, 0.82, 7);
  tierA.translate(0, 0.82, 0);
  treeParts.push(tintGeometry(tierA, 0x2c5548));
  const tierB = new THREE.ConeGeometry(0.46, 0.66, 7);
  tierB.translate(0, 1.18, 0);
  treeParts.push(tintGeometry(tierB, 0x376857));
  const tierC = new THREE.ConeGeometry(0.3, 0.5, 7);
  tierC.translate(0, 1.47, 0);
  treeParts.push(tintGeometry(tierC, 0xe8f3ff));
  const treeGeo = mergeParts(treeParts);
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });

  interface Tree {
    x: number;
    z: number;
    scale: number;
    rot: number;
    revealAt: number;
  }
  const trees: Tree[] = [];
  for (let i = 0; i < 170; i++) {
    const band = i % 5;
    const angle = rng() * TAU;
    let radius = 0;
    if (band < 3) radius = 17.0 + rng() * 4.3;
    else if (band < 4) radius = 10.6 + rng() * 6.1;
    else radius = 19.6 + rng() * 3.2;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (inLake(x, z, 1.22)) continue;
    if (radius < 17 && Math.abs(Math.hypot(x, z) - 9.6) < 0.9) continue;
    let blocked = false;
    for (let c = 0; c < cottages.length; c++) {
      const cc = cottages[c];
      const dx = cc.x - x;
      const dz = cc.z - z;
      if (dx * dx + dz * dz < 1.6 * 1.6) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    if (Math.hypot(x - 19.8, z + 2.4) < 3.4) continue;
    if (Math.hypot(x + 14, z + 14) < 2.6 || Math.hypot(x - 6, z + 19) < 2.6) continue;
    trees.push({ x, z, scale: 0.75 + rng() * 0.85, rot: rng() * TAU, revealAt: 0.01 + rng() * 0.46 });
  }
  const treeCount = trees.length;
  const treeMesh = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
  const treeGrow = new Float32Array(treeCount);
  for (let i = 0; i < treeCount; i++) {
    const t = trees[i];
    const g = 0.62;
    treeGrow[i] = g;
    composeInto(treeMesh, i, t.x, 0, t.z, t.rot, t.scale * g, t.scale * g, t.scale * g);
    const shade = 0.86 + rng() * 0.24;
    treeMesh.setColorAt(i, scratchColor.setRGB(shade, shade, shade) );
  }
  treeMesh.instanceMatrix.needsUpdate = true;
  if (treeMesh.instanceColor) treeMesh.instanceColor.needsUpdate = true;
  root.add(treeMesh);

  // ── Mountain ring ────────────────────────────────────────────────────────
  const mountainParts: THREE.BufferGeometry[] = [];
  const mountainBody = new THREE.ConeGeometry(1, 1, 7);
  mountainBody.translate(0, 0.5, 0);
  mountainParts.push(tintGeometry(mountainBody, 0x3a4f6b));
  const mountainSnow = new THREE.ConeGeometry(0.62, 0.52, 7);
  mountainSnow.translate(0, 0.73, 0);
  mountainParts.push(tintGeometry(mountainSnow, 0xe9f3ff));
  const mountainGeo = mergeParts(mountainParts);
  const mountainCount = 15;
  const mountains = new THREE.InstancedMesh(
    mountainGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
    mountainCount,
  );
  let mi = 0;
  for (let i = 0; i < mountainCount; i++) {
    let angle = (i / mountainCount) * TAU + (rng() - 0.5) * 0.18;
    if (angle > -0.22 && angle < 0.98) angle += 0.45;
    const radius = 22.0 + rng() * 1.65;
    const sx = 2.15 + rng() * 1.35;
    const sz = 2.15 + rng() * 1.35;
    const sy = 3.3 + rng() * 3.1;
    composeInto(mountains, mi, Math.cos(angle) * radius, -0.3, Math.sin(angle) * radius, rng() * TAU, sx, sy, sz);
    mi++;
  }
  mountains.count = mi;
  mountains.instanceMatrix.needsUpdate = true;
  root.add(mountains);

  // ── Frozen lake, floes, boats ────────────────────────────────────────────
  const iceTex = createIceTexture();
  const lakeMat = new THREE.MeshStandardMaterial({
    map: iceTex,
    color: 0xd2ecf8,
    roughness: 0.22,
    metalness: 0.18,
    emissive: 0x2a6d8e,
    emissiveIntensity: 0.22,
  });
  const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 72), lakeMat);
  lake.scale.set(LAKE_RX, LAKE_RZ, 1);
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(LAKE_X, 0.075, LAKE_Z);
  root.add(lake);
  const lakeRim = new THREE.Mesh(
    new THREE.RingGeometry(0.96, 1.12, 72),
    new THREE.MeshStandardMaterial({ color: 0xeaf4ff, roughness: 0.9 }),
  );
  lakeRim.scale.set(LAKE_RX, LAKE_RZ, 1);
  lakeRim.rotation.x = -Math.PI / 2;
  lakeRim.position.set(LAKE_X, 0.08, LAKE_Z);
  root.add(lakeRim);

  const floeCount = 12;
  const floes = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 0.85, 0.12, 7),
    new THREE.MeshStandardMaterial({ color: 0xf0f8ff, roughness: 0.76, flatShading: true }),
    floeCount,
  );
  for (let i = 0; i < floeCount; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * 0.78;
    const x = LAKE_X + Math.cos(a) * r * LAKE_RX;
    const z = LAKE_Z + Math.sin(a) * r * LAKE_RZ;
    composeInto(floes, i, x, 0.12, z, rng() * TAU, 0.28 + rng() * 0.55, 1, 0.28 + rng() * 0.4);
  }
  floes.instanceMatrix.needsUpdate = true;
  root.add(floes);

  interface Boat {
    x: number;
    z: number;
    rot: number;
    phase: number;
    scale: number;
  }
  const boats: Boat[] = [
    { x: LAKE_X - 2.2, z: LAKE_Z - 0.9, rot: 1.15, phase: 0.2, scale: 1.05 },
    { x: LAKE_X + 1.9, z: LAKE_Z + 1.3, rot: 2.4, phase: 2.1, scale: 0.85 },
    { x: LAKE_X + 0.4, z: LAKE_Z - 2.1, rot: 3.9, phase: 4.2, scale: 0.75 },
  ];
  const hullParts: THREE.BufferGeometry[] = [];
  const hull = new THREE.BoxGeometry(1.55, 0.34, 0.68);
  hull.translate(0, 0.17, 0);
  hullParts.push(tintGeometry(hull, 0x5b3a2c));
  const bow = new THREE.ConeGeometry(0.34, 0.55, 4);
  bow.rotateX(Math.PI / 2);
  bow.rotateZ(Math.PI / 4);
  bow.translate(0.95, 0.17, 0);
  hullParts.push(tintGeometry(bow, 0x6b4634));
  const deckSnow = new THREE.BoxGeometry(1.2, 0.07, 0.5);
  deckSnow.translate(-0.15, 0.37, 0);
  hullParts.push(tintGeometry(deckSnow, 0xeef7ff));
  const boatHull = mergeParts(hullParts);
  const cabin = new THREE.BoxGeometry(0.5, 0.34, 0.44);
  cabin.translate(-0.42, 0.52, 0);
  const boatCabin = mergeWithGroups([
    boatHull,
    tintGeometry(cabin, 0xffc57e),
  ]);
  const boatMesh = new THREE.InstancedMesh(
    boatCabin,
    [
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }),
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    ],
    boats.length,
  );
  for (let i = 0; i < boats.length; i++) {
    const b = boats[i];
    composeInto(boatMesh, i, b.x, 0.16, b.z, b.rot, b.scale, b.scale, b.scale);
  }
  boatMesh.instanceMatrix.needsUpdate = true;
  root.add(boatMesh);

  // ── Lighthouse ──────────────────────────────────────────────────────────
  const lighthouse = new THREE.Group();
  lighthouse.position.set(19.8, 0, -2.4);
  const lhRock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(2.1, 0),
    new THREE.MeshStandardMaterial({ color: 0x354963, roughness: 0.96, flatShading: true }),
  );
  lhRock.scale.set(1.3, 0.55, 1.3);
  lhRock.position.y = -0.1;
  lighthouse.add(lhRock);
  const lhTower = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.94, 4.5, 14),
    new THREE.MeshStandardMaterial({ map: createLighthouseTexture(), roughness: 0.62 }),
  );
  lhTower.position.y = 2.4;
  lighthouse.add(lhTower);
  const gallery = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 0.9, 0.18, 14),
    new THREE.MeshStandardMaterial({ color: 0x252f3e, roughness: 0.6, metalness: 0.4 }),
  );
  gallery.position.y = 4.7;
  lighthouse.add(gallery);
  const lantern = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.58, 0.82, 12),
    new THREE.MeshBasicMaterial({ color: 0xffe9b5, toneMapped: false }),
  );
  lantern.position.y = 5.2;
  lighthouse.add(lantern);
  const lhRoof = new THREE.Mesh(
    new THREE.ConeGeometry(0.82, 0.72, 12),
    new THREE.MeshStandardMaterial({ color: 0x9f3535, roughness: 0.6 }),
  );
  lhRoof.position.y = 5.95;
  lighthouse.add(lhRoof);
  const beamGroup = new THREE.Group();
  beamGroup.position.y = 5.2;
  const beamGeoA = new THREE.ConeGeometry(1.9, 20, 20, 1, true);
  beamGeoA.rotateX(Math.PI / 2);
  beamGeoA.translate(0, 0, 10);
  const beamGeoB = beamGeoA.clone();
  beamGeoB.rotateY(Math.PI);
  const beamGeo = mergeParts([beamGeoA, beamGeoB]);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe0a0,
    transparent: true,
    opacity: 0.1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.rotation.x = 0.045;
  beamGroup.add(beam);
  lighthouse.add(beamGroup);
  const lanternGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffd89a,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  lanternGlow.position.y = 5.2;
  lanternGlow.scale.setScalar(7);
  lighthouse.add(lanternGlow);
  root.add(lighthouse);

  // ── Cable car ───────────────────────────────────────────────────────────
  const cableStart = new THREE.Vector3(-14, 7.6, -14);
  const cableEnd = new THREE.Vector3(6, 6.3, -19);
  const cableCurve = new THREE.CatmullRomCurve3([
    cableStart,
    new THREE.Vector3((cableStart.x + cableEnd.x) / 2, 5.1, (cableStart.z + cableEnd.z) / 2),
    cableEnd,
  ]);
  const cableMesh = new THREE.Mesh(
    new THREE.TubeGeometry(cableCurve, 42, 0.055, 4, false),
    new THREE.MeshStandardMaterial({ color: 0x8fa9c4, roughness: 0.45, metalness: 0.65 }),
  );
  root.add(cableMesh);

  const pylonParts: THREE.BufferGeometry[] = [];
  const pylonPostA = new THREE.CylinderGeometry(0.1, 0.2, 7.6, 6);
  pylonPostA.translate(0, 3.8, 0);
  pylonParts.push(tintGeometry(pylonPostA, 0x26313f));
  const pylonArmA = new THREE.BoxGeometry(1.6, 0.12, 0.12);
  pylonArmA.translate(0, 7.4, 0);
  pylonParts.push(tintGeometry(pylonArmA, 0x26313f));
  const pylonPostB = new THREE.CylinderGeometry(0.09, 0.18, 6.3, 6);
  pylonPostB.translate(0, 3.15, 0);
  pylonParts.push(tintGeometry(pylonPostB, 0x26313f));
  const pylonArmB = new THREE.BoxGeometry(1.4, 0.1, 0.1);
  pylonArmB.translate(0, 6.15, 0);
  pylonParts.push(tintGeometry(pylonArmB, 0x26313f));
  const pylonGeo = mergeParts(pylonParts);
  const pylons = new THREE.InstancedMesh(
    pylonGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.45 }),
    2,
  );
  composeInto(pylons, 0, cableStart.x, 0, cableStart.z, 0.35, 1, 1, 1);
  composeInto(pylons, 1, cableEnd.x, 0, cableEnd.z, -0.2, 1, 1, 1);
  pylons.instanceMatrix.needsUpdate = true;
  root.add(pylons);

  const cableCabin = new THREE.Group();
  const cabinBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.5, 0.56),
    new THREE.MeshStandardMaterial({ color: 0xb5433b, roughness: 0.52, metalness: 0.2 }),
  );
  cableCabin.add(cabinBody);
  const cabinWindows = new THREE.Mesh(
    new THREE.BoxGeometry(0.64, 0.18, 0.58),
    new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false }),
  );
  cabinWindows.position.y = 0.1;
  cableCabin.add(cabinWindows);
  const cabinHanger = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.4, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x252f3e, metalness: 0.5, roughness: 0.4 }),
  );
  cabinHanger.position.y = 0.45;
  cableCabin.add(cabinHanger);
  cableCabin.visible = false;
  root.add(cableCabin);

  // ── Warm glow points (windows + lamps) ──────────────────────────────────
  const glowPositions: number[] = [];
  for (let i = 0; i < cottageCount; i++) {
    const c = cottages[i];
    for (let s = -1; s <= 1; s += 2) {
      const lx = s * 0.34 * c.scale;
      const lz = 0.62 * c.scale;
      const wx = c.x + Math.cos(c.rot) * lx + Math.sin(c.rot) * lz;
      const wz = c.z - Math.sin(c.rot) * lx + Math.cos(c.rot) * lz;
      glowPositions.push(wx, 0.62 * c.scale, wz);
    }
  }
  for (let i = 0; i < lampPositions.length; i++) {
    glowPositions.push(lampPositions[i].x, 1.15, lampPositions[i].z);
  }
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(glowPositions), 3));
  const warmGlowMat = new THREE.PointsMaterial({
    color: 0xffb469,
    size: 1.65,
    map: glowTex,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const warmGlowPoints = new THREE.Points(glowGeo, warmGlowMat);
  warmGlowPoints.renderOrder = 3;
  root.add(warmGlowPoints);

  // ── Chimney smoke ───────────────────────────────────────────────────────
  const smokeCount = cottageCount;
  const smokePositions = new Float32Array(smokeCount * 3);
  const smokePhase = new Float32Array(smokeCount);
  const smokeBase = new Float32Array(smokeCount * 3);
  for (let i = 0; i < smokeCount; i++) {
    const c = cottages[i];
    smokePhase[i] = rng();
    smokeBase[i * 3] = c.chimneyX;
    smokeBase[i * 3 + 1] = c.chimneyY;
    smokeBase[i * 3 + 2] = c.chimneyZ;
    smokePositions[i * 3] = c.chimneyX;
    smokePositions[i * 3 + 1] = c.chimneyY;
    smokePositions[i * 3 + 2] = c.chimneyZ;
  }
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePositions, 3));
  const smokeMat = new THREE.PointsMaterial({
    color: 0xd7e4f2,
    size: 1.65,
    map: glowTex,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    blending: THREE.NormalBlending,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const smoke = new THREE.Points(smokeGeo, smokeMat);
  smoke.renderOrder = 4;
  root.add(smoke);

  // ── Tiny residents + lake skaters ───────────────────────────────────────
  const personParts: THREE.BufferGeometry[] = [];
  const body = new THREE.ConeGeometry(0.085, 0.27, 6);
  body.translate(0, 0.135, 0);
  personParts.push(tintGeometry(body, 0xb8443c));
  const head = new THREE.SphereGeometry(0.07, 6, 5);
  head.translate(0, 0.32, 0);
  personParts.push(tintGeometry(head, 0xe8b890));
  const hat = new THREE.ConeGeometry(0.08, 0.09, 6);
  hat.translate(0, 0.39, 0);
  personParts.push(tintGeometry(hat, 0x2e3b57));
  const personGeo = mergeParts(personParts);
  const personMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });

  const residentCount = 14;
  const residents = new THREE.InstancedMesh(personGeo, personMat, residentCount);
  residents.count = 0;
  const residentPhase = new Float32Array(residentCount);
  const residentSpeed = new Float32Array(residentCount);
  for (let i = 0; i < residentCount; i++) {
    residentPhase[i] = (i / residentCount) * TAU + rng() * 0.2;
    residentSpeed[i] = 0.045 + rng() * 0.03;
    const tint = 0.85 + rng() * 0.25;
    residents.setColorAt(i, scratchColor.setRGB(tint, tint, tint) );
  }
  if (residents.instanceColor) residents.instanceColor.needsUpdate = true;
  root.add(residents);

  const skaterCount = 6;
  const skaters = new THREE.InstancedMesh(personGeo, personMat, skaterCount);
  skaters.count = 0;
  const skaterPhase = new Float32Array(skaterCount);
  const skaterSpeed = new Float32Array(skaterCount);
  for (let i = 0; i < skaterCount; i++) {
    skaterPhase[i] = (i / skaterCount) * TAU;
    skaterSpeed[i] = 0.16 + rng() * 0.09;
    skaters.setColorAt(i, new THREE.Color().setHSL(0.56 + rng() * 0.05, 0.5, 0.7));
  }
  if (skaters.instanceColor) skaters.instanceColor.needsUpdate = true;
  root.add(skaters);

  // ── Bird flock ──────────────────────────────────────────────────────────
  const birdTexture = createBirdTexture();
  const birdCount = 14;
  const birdPositions = new Float32Array(birdCount * 3);
  for (let i = 0; i < birdCount; i++) {
    const a = (i / birdCount) * TAU;
    const r = 6.5 + rng() * 3.5;
    birdPositions[i * 3] = Math.cos(a) * r;
    birdPositions[i * 3 + 1] = (rng() - 0.5) * 1.2;
    birdPositions[i * 3 + 2] = Math.sin(a) * r;
  }
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute('position', new THREE.BufferAttribute(birdPositions, 3));
  const birdMat = new THREE.PointsMaterial({
    color: 0x0b1320,
    size: 1.15,
    map: birdTexture,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const birds = new THREE.Points(birdGeo, birdMat);
  birds.position.set(-2, 17, -4);
  birds.visible = false;
  root.add(birds);

  // ── Ground sparkle + contact shadows ────────────────────────────────────
  const sparkleCount = 240;
  const sparklePositions = new Float32Array(sparkleCount * 3);
  for (let i = 0; i < sparkleCount; i++) {
    const a = rng() * TAU;
    const r = 4 + Math.sqrt(rng()) * 19.5;
    sparklePositions[i * 3] = Math.cos(a) * r;
    sparklePositions[i * 3 + 1] = 0.12 + rng() * 0.05;
    sparklePositions[i * 3 + 2] = Math.sin(a) * r;
  }
  const sparkleGeo = new THREE.BufferGeometry();
  sparkleGeo.setAttribute('position', new THREE.BufferAttribute(sparklePositions, 3));
  const sparkleMat = new THREE.PointsMaterial({
    color: 0xbcdcff,
    size: 0.17,
    map: glowTex,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const sparkles = new THREE.Points(sparkleGeo, sparkleMat);
  root.add(sparkles);

  const shadowCount = towerSlots.length + cottageCount;
  const shadows = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0x000000,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.NormalBlending,
      toneMapped: false,
    }),
    shadowCount,
  );
  let shadowIndex = 0;
  for (const s of towerSlots) {
    const size = (s.variant === 0 ? 2.7 : s.variant === 1 ? 2.3 : 1.9) * Math.max(s.sx, s.sz);
    composeInto(shadows, shadowIndex++, s.x, 0.085, s.z, s.rot, size, 1, size);
  }
  for (const c of cottages) {
    composeInto(shadows, shadowIndex++, c.x, 0.084, c.z, c.rot, c.scale * 2.1, 1, c.scale * 2.1);
  }
  shadows.instanceMatrix.needsUpdate = true;
  shadows.renderOrder = 1;
  root.add(shadows);

  // ── Animated state ──────────────────────────────────────────────────────
  let smokeActive = -1;
  let residentActive = -1;
  let skaterActive = -1;
  let beamOpacity = -1;

  const update = (dt: number, time: number, clear: number, warmth: number, yaw: number): void => {
    starMat.opacity = 0.62 + 0.18 * Math.sin(time * 0.2);

    for (let i = 0; i < towerMats.length; i++) {
      towerMats[i].emissiveIntensity = 1.15 + warmth * 2.1;
    }
    warmGlowMat.opacity = 0.14 + warmth * 0.36;
    warmGlowMat.size = 1.45 + warmth * 0.5;
    townGlowMat.opacity = 0.035 + warmth * 0.08 + Math.sin(yaw * 2 + time * 0.25) * 0.012;
    cityGlowMat.opacity = 0.04 + warmth * 0.07;

    cottageWindowMat.opacity = 1;
    // The cottage body stays snow-lit; windows get a touch hotter with warmth.
    cottageWindowMat.color.setRGB(1, 0.94 + warmth * 0.06, 0.86 + warmth * 0.14);

    // Staggered cottage emergence.
    for (let i = 0; i < cottageCount; i++) {
      const target = clear >= cottages[i].revealAt ? 1 : 0.82;
      const g = cottageGrow[i];
      if (Math.abs(target - g) > 0.0006) {
        const next = g + Math.sign(target - g) * Math.min(Math.abs(target - g), dt * 0.7);
        cottageGrow[i] = next;
        const c = cottages[i];
        composeInto(
          cottageMesh,
          i,
          c.x,
          -0.06 * (1 - next),
          c.z,
          c.rot,
          c.scale * next,
          c.scale * next,
          c.scale * next,
        );
        cottageMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // Staggered tree emergence.
    for (let i = 0; i < treeCount; i++) {
      const target = clear >= trees[i].revealAt ? 1 : 0.62;
      const g = treeGrow[i];
      if (Math.abs(target - g) > 0.0006) {
        const next = g + Math.sign(target - g) * Math.min(Math.abs(target - g), dt * 1.1);
        treeGrow[i] = next;
        const t = trees[i];
        composeInto(treeMesh, i, t.x, 0, t.z, t.rot, t.scale * next, t.scale * next, t.scale * next);
        treeMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // Chimney smoke thins with cold, thickens with hearth warmth.
    const smokeTarget = Math.max(2, Math.round(smokeCount * (0.18 + warmth * 0.82)));
    if (smokeTarget !== smokeActive) {
      smokeActive = smokeTarget;
      smokeGeo.setDrawRange(0, smokeTarget);
    }
    const pos = smokeGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < smokeActive; i++) {
      const phase = (time * 0.11 + smokePhase[i]) % 1;
      const o = i * 3;
      pos[o] = smokeBase[o] + Math.sin(time * 0.6 + phase * 7.2 + i) * 0.16 + phase * 0.32;
      pos[o + 1] = smokeBase[o + 1] + phase * 2.5;
      pos[o + 2] = smokeBase[o + 2] + Math.cos(time * 0.5 + phase * 6.1) * 0.14;
    }
    smokeGeo.attributes.position.needsUpdate = true;
    smokeMat.opacity = 0.1 + warmth * 0.2;

    // Residents stroll the ring road once enough snow is cleared.
    const residentTarget = Math.min(residentCount, Math.floor(Math.max(0, clear - 0.06) / 0.5 * residentCount));
    if (residentTarget !== residentActive) {
      residentActive = residentTarget;
      residents.count = residentTarget;
    }
    for (let i = 0; i < residentActive; i++) {
      const a = residentPhase[i] + time * residentSpeed[i];
      const r = 9.32 + (i % 3) * 0.07;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const bob = Math.abs(Math.sin(time * 5.2 + i * 1.7)) * 0.035;
      composeInto(residents, i, x, 0.03 + bob, z, -a + Math.PI / 2, 1, 1, 1);
    }
    if (residentActive > 0) residents.instanceMatrix.needsUpdate = true;

    // Skaters appear when the lake has been "warmed" by cleared paths.
    const skaterTarget = clear > 0.16 ? Math.min(skaterCount, Math.floor((clear - 0.16) / 0.5 * skaterCount) + 1) : 0;
    if (skaterTarget !== skaterActive) {
      skaterActive = skaterTarget;
      skaters.count = skaterTarget;
    }
    for (let i = 0; i < skaterActive; i++) {
      const a = skaterPhase[i] + time * skaterSpeed[i];
      const x = LAKE_X + Math.cos(a) * LAKE_RX * 0.62;
      const z = LAKE_Z + Math.sin(a) * LAKE_RZ * 0.62;
      composeInto(skaters, i, x, 0.13, z, -a, 0.9, 0.9, 0.9);
    }
    if (skaterActive > 0) skaters.instanceMatrix.needsUpdate = true;

    // Boats stir and bob as the lake wakes up.
    const boatsAwake = clear > 0.1;
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      const bob = boatsAwake ? Math.sin(time * 1.15 + b.phase) * 0.045 : 0;
      composeInto(boatMesh, i, b.x, 0.16 + bob, b.z, b.rot + (boatsAwake ? Math.sin(time * 0.35 + b.phase) * 0.03 : 0), b.scale, b.scale, b.scale);
    }
    boatMesh.instanceMatrix.needsUpdate = true;

    // Lighthouse beam sweeps once its snow bank is cleared.
    beam.visible = clear > 0.13;
    beamGroup.rotation.y = time * 0.5;
    const nextBeam = clear > 0.13 ? Math.min(1, (clear - 0.13) / 0.22) : 0;
    if (Math.abs(nextBeam - beamOpacity) > 0.002) {
      beamOpacity = nextBeam;
      beamMat.opacity = 0.05 + beamOpacity * 0.09;
    }
    lanternGlow.material.opacity = 0.22 + warmth * 0.5 + Math.sin(time * 2.4) * 0.04;

    // Cable car wakes late: a little reward for a well-cleared town.
    if (clear > 0.3) {
      cableCabin.visible = true;
      const cycle = (time * 0.045 + 0.12) % 1;
      const t = cycle < 0.5 ? cycle * 2 : (1 - cycle) * 2;
      cableCurve.getPointAt(t, scratchPos);
      cableCabin.position.copy(scratchPos);
      cableCabin.position.y -= 0.7;
      cableCabin.rotation.y = Math.sin(time * 0.8) * 0.06;
    } else {
      cableCabin.visible = false;
    }

    // Birds rise with the cleared air.
    birds.visible = clear > 0.2;
    birdMat.opacity = clear > 0.2 ? Math.min(0.9, (clear - 0.2) / 0.25) : 0;
    birds.rotation.y = time * 0.09;
    birds.position.y = 16.5 + Math.sin(time * 0.37) * 0.8;

    // Thawed lake shines a little harder as the town warms.
    lakeMat.emissiveIntensity = 0.18 + warmth * 0.22;

    sparkleMat.opacity = 0.32 + Math.sin(time * 1.7) * 0.12 + warmth * 0.12;
  };

  // Build the collision list once. Lidar? No: tiny discs, sampled 40x/frame max.
  const obstacles = new Float32Array(obstaclesList);
  // Lighthouse + cable pylon bases also block the blade.
  const extraObstacles = [19.8, -2.4, 2.0, cableStart.x, cableStart.z, 0.7, cableEnd.x, cableEnd.z, 0.6];
  const allObstacles = new Float32Array(obstacles.length + extraObstacles.length);
  allObstacles.set(obstacles, 0);
  allObstacles.set(extraObstacles, obstacles.length);

  return {
    root,
    obstacles: allObstacles,
    clearBandInner: CLEAR_BAND_INNER,
    clearBandOuter: CLEAR_BAND_OUTER,
    setViewport: (bufferHeight: number) => {
      skyMat.uniforms.uHeight.value = Math.max(1, bufferHeight);
    },
    update,
  };
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CelestialForm, HeroAnimState, QualityPreset } from '../game/types';
import { clampCapeLocalVertex } from '../game/worldMath';
import { CityTextures } from './textures';
import { Scratch } from './scratch';
import { createHealAuraVfx } from './healAuraVfx';

/**
 * Cel's global VISUAL scale. Celestial bodies now read as 100x, so her whole
 * rendered rig (model + auras + beams + ground FX) is drawn at 50% relative
 * size. Purely cosmetic: root.position, collision math, camera control and the
 * exported VillainRig API are all untouched.
 *
 * NOTE for gameEngine: the third-person look target should follow the smaller
 * silhouette — 1.65 * CEL_VISUAL_SCALE ≈ 0.83 above `player.renderY`.
 */
export const CEL_VISUAL_SCALE = 1.0;

/**
 * SUPER BEAM FORM PALETTES
 *
 * The hold-Alt hyper-beam (and its charge orb / impact dome / body aura) always
 * wears Cel's current form identity:
 *  - base:      spectral white → cyan → violet (the classic Kamehameha read)
 *  - shadow:    near-black beam body, violet-black aura, restrained hot-white core
 *  - dark:      crimson/red aura over a red-black beam
 *  - celestial: layered gold → yellow → red → purple sovereign beam
 *
 * Colours are applied only when the form changes (never per frame) so no
 * materials or THREE.Color objects are allocated during gameplay.
 */
interface SuperBeamPalette {
  core: number;
  coreOpacity: number;
  mid: number;
  outer: number;
  halo: number;
  orb: number;
  aura: number;
  impact: number;
  ring: number;
  light: number;
}

const SUPER_BEAM_PALETTES: Record<CelestialForm, SuperBeamPalette> = {
  base: {
    core: 0xffffff,
    coreOpacity: 0.98,
    mid: 0x38bdf8,
    outer: 0xa855f7,
    halo: 0x6366f1,
    orb: 0x38bdf8,
    aura: 0x60a5fa,
    impact: 0x7dd3fc,
    ring: 0xe879f9,
    light: 0x38bdf8,
  },
  shadow: {
    // Void-black body, violet-black aura, restrained hot-white core for readability.
    core: 0xf3e8ff,
    coreOpacity: 0.6,
    mid: 0x05010a,
    outer: 0x2e1065,
    halo: 0x4c1d95,
    orb: 0x140a20,
    aura: 0x6d28d9,
    impact: 0x312e81,
    ring: 0x7c3aed,
    light: 0x6d28d9,
  },
  dark: {
    // Crimson aura with a red-black beam body.
    core: 0xffe4e8,
    coreOpacity: 0.8,
    mid: 0x8b1020,
    outer: 0x2b0308,
    halo: 0x450a12,
    orb: 0xb91c1c,
    aura: 0xff244c,
    impact: 0x7f1d1d,
    ring: 0xff244c,
    light: 0xff1e45,
  },
  celestial: {
    // Four visible layers: gold core, yellow band, red band, purple aura.
    core: 0xfff8e1,
    coreOpacity: 0.96,
    mid: 0xffc247,
    outer: 0xff2a3a,
    halo: 0xa855f7,
    orb: 0xffb347,
    aura: 0xc084fc,
    impact: 0xff7a3a,
    ring: 0xffd166,
    light: 0xff8a2a,
  },
};

export interface VillainRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  headGroup: THREE.Group;
  fpViewModel: THREE.Group;
  leftEyeWorld: THREE.Vector3;
  rightEyeWorld: THREE.Vector3;
  contactShadow: THREE.Mesh;
  chargeRing: THREE.Mesh;
  slipstreamGroup: THREE.Group;
  warpRing: THREE.Mesh;
  parryShield: THREE.Mesh;
  webLine: THREE.Line;
  laserActive: boolean;
  darkCelActive: boolean;
  celestialForm: CelestialForm;
  setDarkCelMode: (enabled: boolean) => void;
  setCelestialForm: (form: CelestialForm) => void;
  setSingularityTransform: (amount: number, time?: number) => void;
  setAbsorptionFx: (progress: number, sourcePos?: THREE.Vector3) => void;
  setLaserBeams: (active: boolean, targetPoint: THREE.Vector3, intensity: number) => void;
  setSuperLaser: (mode: 'off' | 'charge' | 'fire', targetPoint: THREE.Vector3, chargePct: number) => void;
  setWebAnchor: (active: boolean, anchor: THREE.Vector3, swingSide?: -1 | 1) => void;
  prewarmShaders: (renderer: THREE.WebGLRenderer, camera: THREE.Camera) => void;
  triggerWarpFlash: (x: number, y: number, z: number) => void;
  /** True while the throne is dissolving; player movement is locked. */
  isThroneDismissing: () => boolean;
  /** One-shot 0..1 impact strength for lightning-strike camera shake. */
  consumeThroneImpact: () => number;
  updateAnimation: (params: {
    dt: number;
    elapsed: number;
    animState: HeroAnimState;
    speed: number;
    vx: number;
    vy: number;
    vz: number;
    yaw: number;
    pitch: number;
    floorY: number;
    grounded: boolean;
    chargePct: number;
    isGliding: boolean;
    isSonicBoom: boolean;
    isFirstPerson: boolean;
    isDriving: boolean;
    parryActive: boolean;
    laserActive: boolean;
    meleeTimer: number;
    swingSide?: -1 | 1;
    isHealing?: boolean;
    /** Active quality preset: only an explicit Low keeps the legacy heal wall. */
    quality?: QualityPreset;
    telekinesisTarget?: THREE.Vector3 | null;
    inSpace?: boolean;
  }) => void;
  dispose: () => void;
}

/**
 * Builds the sleek, chill Royal Purple & Pearl White Cel heroine/anti-hero rig:
 * - Chill athletic Royal Purple & Deep Plum bodysuit + clean Pearl White gauntlets,
 *   articulated visible hands with glowing wrist emitters, boots, knee guards & belt
 * - Glowing Amethyst-Violet visor optics that flare crimson-hot during Twin Laser Eyes
 * - Curved 10-segment whip-web anchored directly to Cel's visible raised hand
 * - Coiled Prototype 2 crouch-charge animation that blends cleanly with running stride
 * - 7x8 collision-proof flowing royal-purple Verlet cloth cape
 */
export function createVillainRig(
  scene: THREE.Scene,
  textures: CityTextures,
  isSoftwareGl: boolean,
): VillainRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);
  scene.add(root);
  // Uniform visual downscale. Nothing reads root.scale for gameplay, and every
  // world-space anchor we care about (eyes, hands, cape, body spheres) is
  // derived from child world matrices — so the whole Cel rig, incl. the Dark /
  // Shadow / Celestial aura groups parented to root, shrinks together while
  // root.position (and therefore collision + world placement) stays exact.
  root.scale.setScalar(CEL_VISUAL_SCALE);

  // Chill signature palette inspired by classic Cel: Royal Purple, Deep Plum, crisp Pearl White & Amethyst glow
  const suitMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.villainSuitMap,
    normalMap: textures.villainSuitNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.48,
    metalness: 0.16,
  });

  const deepPlumMat = new THREE.MeshStandardMaterial({
    color: 0x2e1065,
    roughness: 0.36,
    metalness: 0.25,
  });

  const pearlWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf4f2f8,
    roughness: 0.26,
    metalness: 0.22,
  });

  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xe9c8b8,
    roughness: 0.62,
    metalness: 0.02,
  });

  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x221433,
    roughness: 0.46,
    metalness: 0.14,
  });

  const amethystGlowMat = new THREE.MeshStandardMaterial({
    color: 0xd8b4fe,
    emissive: 0xa855f7,
    emissiveIntensity: 1.85,
    roughness: 0.16,
    metalness: 0.12,
  });

  const normalizeStaticPart = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
    const out = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!out.getAttribute('normal')) {
      out.computeVertexNormals();
    }
    const posAttr = out.getAttribute('position');
    if (!out.getAttribute('uv') && posAttr) {
      out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
    }
    return out;
  };

  const mergeStaticParts = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    if (parts.length === 1) return parts[0];
    const normalized = parts.map(normalizeStaticPart);
    const merged = mergeGeometries(normalized, false);
    for (const g of normalized) g.dispose();
    for (const g of parts) g.dispose();
    return merged ?? normalized[0];
  };

  // =========================================================================
  // 1. SLEEK ATHLETIC TORSO, PEARL BELT & SCULPTED EMBLEM (Sodium-batched)
  // =========================================================================
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.96;
  bodyTilt.add(pelvis);

  const torsoProfile = [
    new THREE.Vector2(0.01, -0.06),
    new THREE.Vector2(0.165, -0.02),
    new THREE.Vector2(0.184, 0.03),
    new THREE.Vector2(0.156, 0.14),
    new THREE.Vector2(0.136, 0.23),
    new THREE.Vector2(0.152, 0.31),
    new THREE.Vector2(0.188, 0.43),
    new THREE.Vector2(0.214, 0.54),
    new THREE.Vector2(0.168, 0.595),
    new THREE.Vector2(0.098, 0.635),
    new THREE.Vector2(0.01, 0.65),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 24);
  torsoGeo.scale(1.04, 1.0, 0.78);
  const torsoMesh = new THREE.Mesh(torsoGeo, suitMat);
  torsoMesh.castShadow = !isSoftwareGl;
  pelvis.add(torsoMesh);

  // Sleek deep-plum athletic chest V-panel + shoulder deltoid caps merged into 1 static batch
  const chestShape = new THREE.Shape();
  chestShape.moveTo(0, 0.03);
  chestShape.lineTo(0.172, 0.16);
  chestShape.lineTo(0.162, 0.31);
  chestShape.lineTo(0.062, 0.345);
  chestShape.lineTo(0, 0.285);
  chestShape.lineTo(-0.062, 0.345);
  chestShape.lineTo(-0.162, 0.31);
  chestShape.lineTo(-0.172, 0.16);
  chestShape.closePath();
  const chestGeo = new THREE.ExtrudeGeometry(chestShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.013,
    bevelSegments: 3,
  });
  chestGeo.center();
  chestGeo.translate(0, 0.39, 0.12);

  const deepPlumParts: THREE.BufferGeometry[] = [chestGeo];
  for (const side of [-1, 1]) {
    const cap = new THREE.SphereGeometry(0.09, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56);
    cap.rotateZ(-side * 0.45);
    cap.translate(side * 0.23, 0.53, 0);
    deepPlumParts.push(cap);
  }
  const torsoPlumMesh = new THREE.Mesh(mergeStaticParts(deepPlumParts), deepPlumMat);
  pelvis.add(torsoPlumMesh);

  // Clean Pearl-White crest + contoured belt + collar + cape clasps merged into 1 batch
  const pearlParts: THREE.BufferGeometry[] = [];
  const crestGeo = new THREE.OctahedronGeometry(0.054, 1);
  crestGeo.scale(0.95, 1.25, 0.42);
  crestGeo.translate(0, 0.41, 0.164);
  pearlParts.push(crestGeo);

  const beltGeo = new THREE.CylinderGeometry(0.174, 0.186, 0.078, 22);
  beltGeo.scale(1.04, 1, 0.8);
  beltGeo.translate(0, 0.04, 0);
  pearlParts.push(beltGeo);

  const collarGeo = new THREE.TorusGeometry(0.122, 0.026, 10, 22);
  collarGeo.rotateX(Math.PI / 2 - 0.18);
  collarGeo.translate(0, 0.585, -0.01);
  pearlParts.push(collarGeo);

  for (const side of [-1, 1]) {
    const claspGeo = new THREE.SphereGeometry(0.029, 10, 10);
    claspGeo.translate(side * 0.12, 0.57, 0.06);
    pearlParts.push(claspGeo);
  }
  const torsoPearlMesh = new THREE.Mesh(mergeStaticParts(pearlParts), pearlWhiteMat);
  pelvis.add(torsoPearlMesh);

  // Glowing Amethyst crest core + belt buckle merged into 1 batch
  const crestCoreGeo = new THREE.OctahedronGeometry(0.028, 1);
  crestCoreGeo.scale(0.9, 1.2, 0.5);
  crestCoreGeo.translate(0, 0.41, 0.18);
  const buckleGeo = new THREE.BoxGeometry(0.08, 0.062, 0.044);
  buckleGeo.translate(0, 0.04, 0.145);
  const torsoGlowMesh = new THREE.Mesh(mergeStaticParts([crestCoreGeo, buckleGeo]), amethystGlowMat);
  pelvis.add(torsoGlowMesh);

  // Singularity Ending Cutscene Chest Spiral Galaxy & Crisp White Rim Ring
  const heroGalaxyMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float rot = uTime * 2.2;
        float s1 = sin(ang * 2.0 - r * 11.0 + rot);
        float s2 = cos(ang * 4.0 - r * 16.0 + rot * 1.4);
        float arm = smoothstep(0.05, 0.88, s1 * 0.65 + s2 * 0.35);
        float core = exp(-r * r * 14.0);
        float edge = smoothstep(1.0, 0.25, r);
        vec3 col = mix(vec3(0.45, 0.32, 0.98), vec3(0.85, 0.95, 1.0), arm) * arm + vec3(1.0) * core * 1.4;
        gl_FragColor = vec4(col * edge, clamp((arm * 0.85 + core) * edge * uOpacity, 0.0, 1.0));
      }
    `,
  });
  const heroGalaxyDisc = new THREE.Mesh(new THREE.CircleGeometry(0.145, 24), heroGalaxyMat);
  heroGalaxyDisc.position.set(0, 0.41, 0.19);
  heroGalaxyDisc.visible = false;
  pelvis.add(heroGalaxyDisc);

  const heroSingularityRim = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.45, 32),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  heroSingularityRim.position.set(0, 0.45, -0.08);
  heroSingularityRim.visible = false;
  pelvis.add(heroSingularityRim);

  // =========================================================================
  // 2. HEAD, CHILL MASK BAND, SCULPTED HAIR & AMETHYST -> LASER OPTICS
  // =========================================================================
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.65, 0.01);
  pelvis.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.105, 14), suitMat);
  neck.position.y = 0.02;
  headGroup.add(neck);

  const headProfile = [
    new THREE.Vector2(0.008, 0.0),
    new THREE.Vector2(0.068, 0.02),
    new THREE.Vector2(0.108, 0.068),
    new THREE.Vector2(0.128, 0.125),
    new THREE.Vector2(0.132, 0.175),
    new THREE.Vector2(0.114, 0.232),
    new THREE.Vector2(0.068, 0.272),
    new THREE.Vector2(0.006, 0.286),
  ];
  const craniumGeo = new THREE.LatheGeometry(headProfile, 24);
  craniumGeo.scale(0.92, 1.0, 0.98);
  const cranium = new THREE.Mesh(craniumGeo, skinMat);
  headGroup.add(cranium);

  // Chill domino eye mask (Deep Plum band with subtle Pearl-White brow line)
  const maskVisor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.133, 0.127, 0.068, 22, 1, true, -Math.PI * 0.38, Math.PI * 0.76),
    deepPlumMat,
  );
  maskVisor.position.set(0, 0.165, 0.008);
  headGroup.add(maskVisor);

  const maskTrim = new THREE.Mesh(
    new THREE.TorusGeometry(0.128, 0.008, 8, 24, Math.PI * 0.72),
    pearlWhiteMat,
  );
  maskTrim.rotation.set(Math.PI / 2, 0, -Math.PI * 0.36);
  maskTrim.position.set(0, 0.198, 0.01);
  headGroup.add(maskTrim);

  // Glowing vertical slit optics that flare crimson during Laser Eyes
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xe9d5ff,
    emissive: 0xc084fc,
    emissiveIntensity: 2.2,
    roughness: 0.12,
  });
  const eyeGeo = new THREE.BoxGeometry(0.011, 0.046, 0.016);
  const leftEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  leftEyeMesh.position.set(-0.044, 0.166, 0.124);
  headGroup.add(leftEyeMesh);

  const rightEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  rightEyeMesh.position.set(0.044, 0.166, 0.124);
  headGroup.add(rightEyeMesh);

  // Sleek layered hairstyle + batched swinging ponytail strands
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.64),
    hairMat,
  );
  hairCap.position.set(0, 0.162, -0.01);
  headGroup.add(hairCap);

  const hairTail = new THREE.Group();
  hairTail.position.set(0, 0.14, -0.115);
  headGroup.add(hairTail);
  const hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.012, 8, 16), pearlWhiteMat);
  hairTail.add(hairTie);
  const strandParts: THREE.BufferGeometry[] = [];
  for (let i = -2; i <= 2; i++) {
    const strand = new THREE.ConeGeometry(i === 0 ? 0.056 : 0.042, i === 0 ? 0.42 : 0.36, 10);
    strand.rotateX(Math.PI + 0.16);
    strand.translate(i * 0.026, -0.16 - (i === 0 ? 0.02 : 0), -0.024 - Math.abs(i) * 0.008);
    strandParts.push(strand);
  }
  const hairTailMesh = new THREE.Mesh(mergeStaticParts(strandParts), hairMat);
  hairTail.add(hairTailMesh);

  // =========================================================================
  // 3. ARTICULATED SCULPTED ARMS, PEARL-WHITE GAUNTLETS & HANDS (Sodium-batched)
  // =========================================================================
  const upperArmProfile = [
    new THREE.Vector2(0.006, 0.0),
    new THREE.Vector2(0.046, 0.02),
    new THREE.Vector2(0.053, 0.09),
    new THREE.Vector2(0.064, 0.2),
    new THREE.Vector2(0.068, 0.25),
    new THREE.Vector2(0.054, 0.285),
    new THREE.Vector2(0.006, 0.295),
  ];
  const upperArmGeo = new THREE.LatheGeometry(upperArmProfile, 14);
  upperArmGeo.translate(0, -0.285, 0);

  const forearmProfile = [
    new THREE.Vector2(0.006, 0.0),
    new THREE.Vector2(0.041, 0.018),
    new THREE.Vector2(0.052, 0.12),
    new THREE.Vector2(0.058, 0.235),
    new THREE.Vector2(0.054, 0.268),
    new THREE.Vector2(0.006, 0.28),
  ];
  const forearmGeo = new THREE.LatheGeometry(forearmProfile, 14);
  forearmGeo.translate(0, -0.275, 0);

  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.245, 0.51, 0);
    pelvis.add(shoulder);

    const upper = new THREE.Mesh(upperArmGeo, suitMat);
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.285;
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(forearmGeo, pearlWhiteMat);
    elbow.add(forearm);

    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.014, 8, 16), amethystGlowMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.23;
    elbow.add(cuff);

    const hand = new THREE.Group();
    hand.position.set(0, -0.285, 0);
    elbow.add(hand);

    const palmGeo = new THREE.BoxGeometry(0.07, 0.088, 0.048);
    palmGeo.translate(0, -0.015, 0.004);
    const fingersGeo = new THREE.CapsuleGeometry(0.028, 0.042, 6, 10);
    fingersGeo.rotateZ(Math.PI / 2);
    fingersGeo.translate(0, -0.06, 0.016);
    const thumbGeo = new THREE.CapsuleGeometry(0.018, 0.038, 6, 8);
    thumbGeo.rotateZ(side * 0.55);
    thumbGeo.translate(-side * 0.04, -0.02, 0.024);

    const handMesh = new THREE.Mesh(mergeStaticParts([palmGeo, fingersGeo, thumbGeo]), pearlWhiteMat);
    hand.add(handMesh);

    return { shoulder, elbow, hand };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  const thighProfile = [
    new THREE.Vector2(0.008, 0.0),
    new THREE.Vector2(0.062, 0.03),
    new THREE.Vector2(0.072, 0.16),
    new THREE.Vector2(0.086, 0.31),
    new THREE.Vector2(0.088, 0.4),
    new THREE.Vector2(0.068, 0.44),
    new THREE.Vector2(0.008, 0.45),
  ];
  const thighGeo = new THREE.LatheGeometry(thighProfile, 16);
  thighGeo.translate(0, -0.44, 0);

  const bootParts: THREE.BufferGeometry[] = [];
  const kneecapGeo = new THREE.SphereGeometry(0.058, 14, 12);
  kneecapGeo.scale(0.95, 1.05, 0.68);
  kneecapGeo.translate(0, 0.01, 0.056);
  bootParts.push(kneecapGeo);

  const bootProfile = [
    new THREE.Vector2(0.008, 0.0),
    new THREE.Vector2(0.056, 0.02),
    new THREE.Vector2(0.054, 0.12),
    new THREE.Vector2(0.069, 0.28),
    new THREE.Vector2(0.074, 0.39),
    new THREE.Vector2(0.078, 0.42),
    new THREE.Vector2(0.008, 0.425),
  ];
  const bootLatheGeo = new THREE.LatheGeometry(bootProfile, 16);
  bootLatheGeo.translate(0, -0.43, 0);
  bootParts.push(bootLatheGeo);
  const mergedBootGeo = mergeStaticParts(bootParts);

  const soleGeo = new THREE.BoxGeometry(0.106, 0.074, 0.225);
  soleGeo.translate(0, -0.44, 0.045);
  const toeGeo = new THREE.SphereGeometry(0.055, 12, 10);
  toeGeo.scale(0.96, 0.65, 1.15);
  toeGeo.translate(0, -0.435, 0.135);
  const mergedFootGeo = mergeStaticParts([soleGeo, toeGeo]);

  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.112, -0.02, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(thighGeo, suitMat);
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.44;
    hip.add(knee);

    const boot = new THREE.Mesh(mergedBootGeo, pearlWhiteMat);
    knee.add(boot);

    const bootTrim = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.013, 8, 16), amethystGlowMat);
    bootTrim.rotation.x = Math.PI / 2;
    bootTrim.position.y = -0.04;
    knee.add(bootTrim);

    const foot = new THREE.Mesh(mergedFootGeo, deepPlumMat);
    knee.add(foot);

    // Boot thruster flame (soft violet-magenta glow during flight/super-jump)
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.072, 0.52, 8),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    flame.rotation.x = Math.PI;
    flame.position.set(0, -0.71, 0);
    flame.visible = false;
    knee.add(flame);

    return { hip, knee, flame };
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // =========================================================================
  // 4. RETRACTABLE TRANSLUCENT WEB WINGS (Under-arm glide membranes)
  // =========================================================================
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.lineTo(0.85, 0.12);
  wingShape.lineTo(0.65, -0.58);
  wingShape.lineTo(0, -0.68);
  wingShape.closePath();
  const wingGeo = new THREE.ShapeGeometry(wingShape);
  const wingMat = new THREE.MeshBasicMaterial({
    color: 0xe9d5ff,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const leftWing = new THREE.Mesh(wingGeo, wingMat);
  leftWing.scale.x = -1;
  leftWing.position.set(-0.2, 0.48, -0.04);
  leftWing.visible = false;
  pelvis.add(leftWing);

  const rightWing = new THREE.Mesh(wingGeo, wingMat);
  rightWing.position.set(0.2, 0.48, -0.04);
  rightWing.visible = false;
  pelvis.add(rightWing);

  // =========================================================================
  // 5. COLLISION-PROOF 7x8 VERLET FLOWING ROYAL-PURPLE CAPE (Sleek Shoulder Taper!)
  // =========================================================================
  const CAPE_COLS = 7;
  const CAPE_ROWS = 8;
  const CAPE_W = 0.42;
  const CAPE_H = 1.12;
  const restX = CAPE_W / (CAPE_COLS - 1);
  const restY = CAPE_H / (CAPE_ROWS - 1);

  const capeCount = CAPE_COLS * CAPE_ROWS;
  const capePos: THREE.Vector3[] = [];
  const capePrev: THREE.Vector3[] = [];
  for (let r = 0; r < CAPE_ROWS; r++) {
    for (let c = 0; c < CAPE_COLS; c++) {
      const u = c / (CAPE_COLS - 1) - 0.5;
      const v = r / (CAPE_ROWS - 1);
      const p = new THREE.Vector3(u * CAPE_W * (0.78 + v * 0.52), 1.52 - v * CAPE_H, -0.17 - v * 0.28);
      capePos.push(p.clone());
      capePrev.push(p.clone());
    }
  }

  const capeGeo = new THREE.PlaneGeometry(CAPE_W, CAPE_H, CAPE_COLS - 1, CAPE_ROWS - 1);
  const capeMat = new THREE.MeshStandardMaterial({
    color: 0x581c87,
    emissive: 0x2e1065,
    emissiveIntensity: 0.42,
    roughness: 0.52,
    metalness: 0.18,
    side: THREE.DoubleSide,
  });
  const capeMesh = new THREE.Mesh(capeGeo, capeMat);
  capeMesh.frustumCulled = false;
  scene.add(capeMesh);

  // =========================================================================
  // 6. TWIN VOLUMETRIC LASER EYE BEAMS + IMPACT FLARE + DYNAMIC LIGHT
  // =========================================================================
  const beamCoreGeo = new THREE.CylinderGeometry(0.048, 0.056, 1, 8, 1, true);
  beamCoreGeo.translate(0, 0.5, 0);
  beamCoreGeo.rotateX(Math.PI / 2);

  const beamOuterGeo = new THREE.CylinderGeometry(0.135, 0.175, 1, 10, 1, true);
  beamOuterGeo.translate(0, 0.5, 0);
  beamOuterGeo.rotateX(Math.PI / 2);

  const beamCoreMat = new THREE.MeshBasicMaterial({
    color: 0xfff5f7,
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beamOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff1e56,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const makeBeamPair = () => {
    const group = new THREE.Group();
    const core = new THREE.Mesh(beamCoreGeo, beamCoreMat);
    const outer = new THREE.Mesh(beamOuterGeo, beamOuterMat);
    group.add(core, outer);
    group.visible = false;
    scene.add(group);
    return group;
  };
  const leftBeam = makeBeamPair();
  const rightBeam = makeBeamPair();

  const laserImpactGroup = new THREE.Group();
  const impactCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 12, 12),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const impactHalo = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.85, 18),
    new THREE.MeshBasicMaterial({
      color: 0xff2048,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  impactHalo.rotation.x = -Math.PI / 2;
  // CRITICAL: Keep impactLight directly on scene (visible=true ALWAYS, intensity=0 when idle)
  // so NUM_POINT_LIGHTS never changes when firing Laser Eyes (eliminates 5s first-fire shader stall!).
  const impactLight = new THREE.PointLight(0xff1e45, 0, 26, 1.5);
  scene.add(impactLight);
  laserImpactGroup.add(impactCore, impactHalo);
  laserImpactGroup.visible = false;
  scene.add(laserImpactGroup);

  // =========================================================================
  // 7. CONTACT SHADOW, PROTOTYPE 2 CHARGE RING, MACH CONE, WARP, PARRY & CURVED WEB LINE
  // =========================================================================
  const contactShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.72, 16),
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  scene.add(contactShadow);

  const chargeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 1.15, 28),
    new THREE.MeshBasicMaterial({
      color: 0xd8b4fe,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  chargeRing.rotation.x = -Math.PI / 2;
  chargeRing.visible = false;
  scene.add(chargeRing);

  const chargeInnerRing = new THREE.Mesh(
    new THREE.RingGeometry(0.18, 0.48, 24),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  chargeInnerRing.rotation.x = -Math.PI / 2;
  chargeInnerRing.visible = false;
  scene.add(chargeInnerRing);

  // Sleek aerodynamic slipstream rings & wingtip trails in WORLD space aligned strictly along flight velocity
  const slipstreamGroup = new THREE.Group();
  slipstreamGroup.visible = false;
  // Trailing rings/contrails are world-space, so their scale is baked in here.
  slipstreamGroup.scale.setScalar(CEL_VISUAL_SCALE);
  const slipRingMat = new THREE.MeshBasicMaterial({
    color: 0xc4b5fd,
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const slipRings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.58 + i * 0.18, 0.62 + i * 0.2, 28), slipRingMat);
    r.position.set(0, 0, -0.55 - i * 1.1);
    slipstreamGroup.add(r);
    slipRings.push(r);
  }
  const contrailMat = new THREE.MeshBasicMaterial({
    color: 0xd8b4fe,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const contrailGeo = new THREE.PlaneGeometry(0.028, 2.2);
  contrailGeo.rotateX(Math.PI / 2);
  const contrailL = new THREE.Mesh(contrailGeo, contrailMat);
  contrailL.position.set(-0.44, 0.12, -1.45);
  const contrailR = new THREE.Mesh(contrailGeo, contrailMat);
  contrailR.position.set(0.44, 0.12, -1.45);
  const contrailBootL = new THREE.Mesh(contrailGeo, contrailMat);
  contrailBootL.scale.set(0.65, 1, 0.7);
  contrailBootL.position.set(-0.16, -0.16, -1.35);
  const contrailBootR = new THREE.Mesh(contrailGeo, contrailMat);
  contrailBootR.scale.set(0.65, 1, 0.7);
  contrailBootR.position.set(0.16, -0.16, -1.35);
  slipstreamGroup.add(contrailL, contrailR, contrailBootL, contrailBootR);
  scene.add(slipstreamGroup);

  // Colossal Kamehameha Super Laser (Alt key) 3D VFX: cupped-hand energy orb + 3-layer hyper-beam + blast dome
  const superSphereGroup = new THREE.Group();
  const superCoreSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.48, 16, 14),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const superOuterSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.86, 16, 14),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const superChargeHalo = new THREE.Mesh(
    new THREE.TorusGeometry(1.05, 0.08, 8, 28),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  superSphereGroup.add(superCoreSphere, superOuterSphere, superChargeHalo);
  superSphereGroup.visible = false;
  scene.add(superSphereGroup);

  const superBeamGroup = new THREE.Group();
  const superBeamCoreGeo = new THREE.CylinderGeometry(0.42, 0.42, 1, 14, 1, true);
  superBeamCoreGeo.rotateX(Math.PI / 2);
  superBeamCoreGeo.translate(0, 0, 0.5);
  const superBeamMidGeo = new THREE.CylinderGeometry(0.95, 0.95, 1, 14, 1, true);
  superBeamMidGeo.rotateX(Math.PI / 2);
  superBeamMidGeo.translate(0, 0, 0.5);
  const superBeamOuterGeo = new THREE.CylinderGeometry(1.55, 1.55, 1, 14, 1, true);
  superBeamOuterGeo.rotateX(Math.PI / 2);
  superBeamOuterGeo.translate(0, 0, 0.5);

  const superBeamCore = new THREE.Mesh(
    superBeamCoreGeo,
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const superBeamMid = new THREE.Mesh(
    superBeamMidGeo,
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const superBeamOuter = new THREE.Mesh(
    superBeamOuterGeo,
    new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  // Outermost fourth band (purple sovereign aura / void halo / spectral fringe).
  const superBeamHaloGeo = new THREE.CylinderGeometry(2.25, 2.25, 1, 18, 1, true);
  superBeamHaloGeo.rotateX(Math.PI / 2);
  superBeamHaloGeo.translate(0, 0, 0.5);
  const superBeamHalo = new THREE.Mesh(
    superBeamHaloGeo,
    new THREE.MeshBasicMaterial({
      color: 0x6366f1,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  superBeamHalo.renderOrder = 0;
  superBeamOuter.renderOrder = 1;
  superBeamMid.renderOrder = 2;
  superBeamCore.renderOrder = 3;
  superBeamGroup.add(superBeamCore, superBeamMid, superBeamOuter, superBeamHalo);
  superBeamGroup.visible = false;
  scene.add(superBeamGroup);

  // Form-coloured body aura that wraps Cel while charging/firing the Super Beam.
  const superAuraGroup = new THREE.Group();
  const superAuraShell = new THREE.Mesh(
    new THREE.SphereGeometry(1.02, 18, 12),
    new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  superAuraShell.position.y = 1.02;
  const superAuraRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.16, 0.055, 8, 30),
    new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  superAuraRing.position.y = 1.16;
  superAuraRing.rotation.x = Math.PI / 2;
  superAuraGroup.add(superAuraShell, superAuraRing);
  superAuraGroup.visible = false;
  root.add(superAuraGroup);

  const superImpactGroup = new THREE.Group();
  const superImpactDome = new THREE.Mesh(
    new THREE.SphereGeometry(2.6, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const superImpactRing = new THREE.Mesh(
    new THREE.RingGeometry(2.1, 4.4, 28),
    new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  superImpactRing.rotation.x = -Math.PI / 2;
  superImpactGroup.add(superImpactDome, superImpactRing);
  superImpactGroup.visible = false;
  scene.add(superImpactGroup);

  const warpRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.95, 0.035, 8, 28),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  warpRing.rotation.x = Math.PI / 2;
  warpRing.visible = false;
  scene.add(warpRing);
  let warpTimer = 0;

  const parryShield = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.25, 1),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  parryShield.position.set(0, 1.1, 0);
  parryShield.visible = false;
  root.add(parryShield);

  const WEB_SEGS = 10;
  const webPositions = new Float32Array(WEB_SEGS * 3);
  const webGeo = new THREE.BufferGeometry();
  webGeo.setAttribute('position', new THREE.BufferAttribute(webPositions, 3));
  const webMat = new THREE.LineBasicMaterial({ color: 0xf5f3ff, linewidth: 2 });
  const webLine = new THREE.Line(webGeo, webMat);
  webLine.frustumCulled = false;
  webLine.visible = false;
  scene.add(webLine);

  // Articulated First-Person ViewModel Arms (forearm + gauntlet + sculpted fist + glowing palm emitter)
  const fpViewModel = new THREE.Group();
  const buildFpArm = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    const upperSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.056, 0.24, 10), suitMat);
    upperSleeve.rotation.x = Math.PI * 0.5;
    upperSleeve.position.set(0, -0.004, 0.14);
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.22, 10), pearlWhiteMat);
    forearm.rotation.x = Math.PI * 0.5;
    forearm.position.set(0, 0, -0.03);
    const sleeveBand = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.054, 0.055, 10), deepPlumMat);
    sleeveBand.rotation.x = Math.PI * 0.5;
    sleeveBand.position.set(0, 0, 0.075);
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.032, 0.2), amethystGlowMat);
    cuff.position.set(side * 0.046, 0.012, -0.04);
    const fist = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.078, 0.105), pearlWhiteMat);
    fist.position.set(0, 0.006, -0.165);
    const knuckles = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.032, 0.04), deepPlumMat);
    knuckles.position.set(0, 0.028, -0.212);
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.04, 0.068), pearlWhiteMat);
    thumb.position.set(-side * 0.048, 0.018, -0.155);
    thumb.rotation.y = side * 0.28;
    const palmOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.044, 12, 10),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    palmOrb.position.set(-side * 0.02, 0.01, -0.24);
    pivot.add(upperSleeve, forearm, sleeveBand, cuff, fist, knuckles, thumb, palmOrb);
    pivot.position.set(side * 0.28, -0.3, -0.42);
    pivot.rotation.set(0.12, -side * 0.18, 0);
    fpViewModel.add(pivot);
    return { pivot, palmOrb };
  };
  const fpLeftArm = buildFpArm(-1);
  const fpRightArm = buildFpArm(1);
  fpViewModel.visible = false;
  // First-person arms are a child of the camera at the eye origin, so a uniform
  // scale here halves them without changing their on-screen composition.
  fpViewModel.scale.setScalar(CEL_VISUAL_SCALE);

  // 3D Kneeling Healing Sanctuary VFX (emerald-violet double rings + rising sanctuary veil)
  const healRingGroup = new THREE.Group();
  const healOuterRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.55, 0.055, 10, 36),
    new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  healOuterRing.rotation.x = Math.PI / 2;
  const healInnerRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.02, 0.04, 10, 28),
    new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  healInnerRing.rotation.x = Math.PI / 2;
  const healAuraCylinder = new THREE.Mesh(
    new THREE.CylinderGeometry(1.18, 1.48, 2.35, 24, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  healAuraCylinder.position.y = 1.15;
  healRingGroup.add(healOuterRing, healInnerRing, healAuraCylinder);
  healRingGroup.visible = false;
  healRingGroup.scale.setScalar(CEL_VISUAL_SCALE);
  scene.add(healRingGroup);

  // Premium healing field: luminous silhouette aura + soft floor pool + low
  // drifting green mist. Replaces the old green cylinder "wall" on every preset
  // except an explicit Low fallback.
  const healVfx = createHealAuraVfx(scene);

  // Dark Cel Telekinesis Gravity Tether + Orbiting Crimson-Violet Target Halo
  const TK_SEGS = 12;
  const tkPositions = new Float32Array(TK_SEGS * 3);
  const tkGeo = new THREE.BufferGeometry();
  tkGeo.setAttribute('position', new THREE.BufferAttribute(tkPositions, 3));
  const tkLine = new THREE.Line(
    tkGeo,
    new THREE.LineBasicMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    }),
  );
  tkLine.frustumCulled = false;
  tkLine.visible = false;
  scene.add(tkLine);

  const tkHalo = new THREE.Mesh(
    new THREE.TorusGeometry(1.8, 0.09, 10, 32),
    new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  tkHalo.visible = false;
  scene.add(tkHalo);

  const leftEyeWorld = new THREE.Vector3();
  const rightEyeWorld = new THREE.Vector3();
  let laserActiveState = false;
  let darkCelState = false;
  let celestialCelState = false;
  let gaitPhase = 0;
  const leftHandWorld = new THREE.Vector3();
  const rightHandWorld = new THREE.Vector3();
  const superOriginWorld = new THREE.Vector3();
  let superLaserActiveState = false;

  // =========================================================================
  // 8. DARK CEL COSMIC GODHOOD AURA (Halo Crown + Orbiting Dark-Matter Rings)
  //    AND SHADOW ABSORPTION CUTSCENE SIPHON RIBBONS
  // =========================================================================
  const darkAuraGroup = new THREE.Group();
  const darkCrown = new THREE.Mesh(
    new THREE.TorusGeometry(0.28, 0.022, 10, 28),
    new THREE.MeshBasicMaterial({
      color: 0xff2b6a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  darkCrown.position.set(0, 1.94, -0.06);
  darkCrown.rotation.x = Math.PI * 0.44;
  const darkOrbit1 = new THREE.Mesh(
    new THREE.TorusGeometry(0.95, 0.022, 8, 36),
    new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  darkOrbit1.position.set(0, 1.12, 0);
  const darkOrbit2 = new THREE.Mesh(
    new THREE.TorusGeometry(1.18, 0.018, 8, 36),
    new THREE.MeshBasicMaterial({
      color: 0xff1e56,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  darkOrbit2.position.set(0, 1.12, 0);
  const darkCoreGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 14, 12),
    new THREE.MeshBasicMaterial({
      color: 0x9d174d,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  darkCoreGlow.position.set(0, 1.18, 0);
  darkAuraGroup.add(darkCrown, darkOrbit1, darkOrbit2, darkCoreGlow);
  darkAuraGroup.visible = false;
  root.add(darkAuraGroup);

  // Shadow Cel Absorption Cutscene 3D Siphon Ribbons + Implosion Core
  const SIPHON_COUNT = 8;
  const SIPHON_SEGS = 14;
  const siphonLines: THREE.Line[] = [];
  const siphonGeos: THREE.BufferGeometry[] = [];
  const siphonMat = new THREE.LineBasicMaterial({
    color: 0xff2b6a,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (let i = 0; i < SIPHON_COUNT; i++) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SIPHON_SEGS * 3), 3));
    const l = new THREE.Line(g, siphonMat);
    l.frustumCulled = false;
    l.visible = false;
    scene.add(l);
    siphonLines.push(l);
    siphonGeos.push(g);
  }
  const absorbOrb = new THREE.Mesh(
    new THREE.SphereGeometry(0.65, 18, 14),
    new THREE.MeshBasicMaterial({
      color: 0xff1e56,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  absorbOrb.visible = false;
  scene.add(absorbOrb);

  // =========================================================================
  // 8B. SHADOW CEL MIRROR HALO + DARK CEL OBSIDIAN KNIGHT COSTUME
  //     Shadow Cel: FULL BLACK mirror suit — black hair, dark skin, black
  //     boots/forearms/cape — where the only light is a faint crimson/violet
  //     bleed along the seams and a corrupted crimson halo. No white, no
  //     silver, no pearl anywhere. Dark Cel: a completely separate sharp
  //     obsidian plate silhouette with horns, pauldrons, gauntlets, greaves
  //     and tattered black ribbons — never a palette swap of the hero suit.
  // =========================================================================
  const shadowAuraGroup = new THREE.Group();
  const shadowHaloMat = new THREE.MeshBasicMaterial({
    color: 0xc2185b,
    transparent: true,
    opacity: 0.66,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const shadowArc1 = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.021, 8, 20, Math.PI * 1.15), shadowHaloMat);
  shadowArc1.position.set(0, 1.95, -0.05);
  shadowArc1.rotation.set(Math.PI * 0.42, 0.3, 0.5);
  const shadowArc2 = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.014, 8, 20, Math.PI * 1.35), shadowHaloMat);
  shadowArc2.position.set(0, 1.99, -0.05);
  shadowArc2.rotation.set(Math.PI * 0.48, -0.4, -0.9);
  const shadowRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.02, 0.02, 8, 40),
    new THREE.MeshBasicMaterial({
      color: 0x9d174d,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  shadowRing.position.set(0, 1.12, 0);
  shadowRing.rotation.x = 0.5;
  const shadowShardMat = new THREE.MeshStandardMaterial({
    color: 0x120a1a,
    emissive: 0x8b0f3a,
    emissiveIntensity: 0.85,
    metalness: 1,
    roughness: 0.08,
  });
  const shadowShards: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), shadowShardMat);
    shadowShards.push(shard);
    shadowAuraGroup.add(shard);
  }
  shadowAuraGroup.add(shadowArc1, shadowArc2, shadowRing);
  shadowAuraGroup.visible = false;
  root.add(shadowAuraGroup);

  const obsidianMat = new THREE.MeshStandardMaterial({
    color: 0x050506,
    roughness: 0.34,
    metalness: 0.92,
  });
  const obsidianEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x0b0509,
    emissive: 0x2a0308,
    emissiveIntensity: 0.55,
    roughness: 0.3,
    metalness: 0.96,
  });
  const bloodVisorMat = new THREE.MeshStandardMaterial({
    color: 0x2a0208,
    emissive: 0x7f1d1d,
    emissiveIntensity: 1.7,
    roughness: 0.2,
    metalness: 0.5,
  });
  const tatterMat = new THREE.MeshStandardMaterial({
    color: 0x030303,
    emissive: 0x1a0000,
    emissiveIntensity: 0.28,
    roughness: 0.82,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

  const knightParts: THREE.Object3D[] = [];

  const knightTorso = new THREE.Group();
  pelvis.add(knightTorso);
  knightParts.push(knightTorso);

  // Angular breastplate with a razor sternum ridge
  const plateShape = new THREE.Shape();
  plateShape.moveTo(0, 0.27);
  plateShape.lineTo(0.205, 0.185);
  plateShape.lineTo(0.235, 0.02);
  plateShape.lineTo(0.16, -0.225);
  plateShape.lineTo(0, -0.17);
  plateShape.lineTo(-0.16, -0.225);
  plateShape.lineTo(-0.235, 0.02);
  plateShape.lineTo(-0.205, 0.185);
  plateShape.closePath();
  const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.012,
    bevelSegments: 1,
  });
  plateGeo.translate(0, 0.39, 0.095);
  knightTorso.add(new THREE.Mesh(plateGeo, obsidianMat));

  const sternum = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.22, 4), obsidianEdgeMat);
  sternum.position.set(0, 0.36, 0.19);
  sternum.rotation.x = Math.PI;
  knightTorso.add(sternum);

  // Segmented abdominal ridges
  for (let i = 0; i < 3; i++) {
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.26 - i * 0.035, 0.045, 0.045), obsidianEdgeMat);
    ridge.position.set(0, 0.19 - i * 0.055, 0.15);
    ridge.rotation.x = -0.12;
    knightTorso.add(ridge);
  }

  // High-backed spiked collar
  for (const side of [-1, 1] as const) {
    const collarSpike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.42, 4), obsidianMat);
    collarSpike.position.set(side * 0.15, 0.64, -0.05);
    collarSpike.rotation.set(-0.28, 0, side * 0.42);
    knightTorso.add(collarSpike);
  }

  // Massive angular pauldrons with outward spikes (distinct silhouette)
  for (const side of [-1, 1] as const) {
    const pauldron = new THREE.Group();
    pauldron.position.set(side * 0.255, 0.535, 0);
    const shell = new THREE.Mesh(new THREE.ConeGeometry(0.185, 0.24, 4), obsidianMat);
    shell.rotation.set(Math.PI, 0, side * 0.32);
    shell.position.y = 0.055;
    shell.scale.set(1.25, 1, 1.55);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.24), obsidianEdgeMat);
    rim.position.set(side * 0.055, -0.035, 0);
    rim.rotation.z = side * 0.24;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.34, 4), obsidianEdgeMat);
    spike.position.set(side * 0.18, 0.14, -0.02);
    spike.rotation.z = side * -1.02;
    pauldron.add(shell, rim, spike);
    knightTorso.add(pauldron);
  }

  // Three jagged back-mantle blades
  for (let i = -1; i <= 1; i++) {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.46, 4), obsidianEdgeMat);
    blade.position.set(i * 0.14, 0.58, -0.12);
    blade.rotation.set(-0.55, 0, i * 0.22);
    knightTorso.add(blade);
  }

  // Tattered black ribbon-cape (5 jagged panels)
  for (let i = -2; i <= 2; i++) {
    const w = 0.22 - Math.abs(i) * 0.025;
    const len = 1.12 - Math.abs(i) * 0.1;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(w * 0.42, -len * 0.52);
    shape.lineTo(w * 0.2, -len);
    shape.lineTo(0, -len * 0.72);
    shape.lineTo(-w * 0.28, -len * 0.94);
    shape.lineTo(-w / 2, -len * 0.5);
    shape.closePath();
    const panel = new THREE.Mesh(new THREE.ShapeGeometry(shape), tatterMat);
    panel.position.set(i * 0.075, 0.58, -0.19 - Math.abs(i) * 0.02);
    panel.rotation.set(-0.12, i * 0.08, 0);
    knightTorso.add(panel);
  }

  // Obsidian gauntlets + wrist blades on each forearm
  for (const side of [-1, 1] as const) {
    const arm = side === -1 ? leftArm : rightArm;
    const gauntlet = new THREE.Group();
    const sleeve = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.31, 4), obsidianMat);
    sleeve.position.y = -0.115;
    sleeve.rotation.x = Math.PI;
    sleeve.scale.set(1.2, 1, 1.1);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.014, 6, 12), obsidianEdgeMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.23;
    const wristBlade = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.2, 4), obsidianEdgeMat);
    wristBlade.position.set(side * 0.055, -0.245, 0.03);
    wristBlade.rotation.z = side * -0.9;
    gauntlet.add(sleeve, cuff, wristBlade);
    arm.elbow.add(gauntlet);
    knightParts.push(gauntlet);
  }

  // Obsidian greaves + knee spikes
  for (const side of [-1, 1] as const) {
    const leg = side === -1 ? leftLeg : rightLeg;
    const greave = new THREE.Group();
    const shin = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.36, 4), obsidianMat);
    shin.position.y = -0.155;
    shin.rotation.x = Math.PI;
    shin.scale.set(1.05, 1, 1.15);
    const kneeSpike = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.18, 4), obsidianEdgeMat);
    kneeSpike.position.set(0, -0.02, 0.13);
    kneeSpike.rotation.x = Math.PI * 0.5;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.013, 6, 12), obsidianEdgeMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.28;
    greave.add(shin, kneeSpike, rim);
    leg.knee.add(greave);
    knightParts.push(greave);
  }

  // Helmet: angular obsidian faceplate, dim blood-red visor slit, twin horns
  const knightHelmet = new THREE.Group();
  headGroup.add(knightHelmet);
  knightParts.push(knightHelmet);
  const helmShell = new THREE.Mesh(new THREE.SphereGeometry(0.168, 16, 12), obsidianMat);
  helmShell.position.set(0, 0.168, -0.005);
  helmShell.scale.set(0.98, 1.16, 1.04);
  const helmFace = new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.19, 0.09), obsidianMat);
  helmFace.position.set(0, 0.148, 0.085);
  const helmJaw = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.16, 4), obsidianMat);
  helmJaw.position.set(0, 0.045, 0.06);
  helmJaw.rotation.x = Math.PI;
  const visorSlit = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.021, 0.035), bloodVisorMat);
  visorSlit.position.set(0, 0.162, 0.135);
  const visorBridge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.055, 0.03), obsidianEdgeMat);
  visorBridge.position.set(0, 0.15, 0.14);
  knightHelmet.add(helmShell, helmFace, helmJaw, visorSlit, visorBridge);
  for (const side of [-1, 1] as const) {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.32, 5), obsidianEdgeMat);
    horn.position.set(side * 0.095, 0.33, -0.01);
    horn.rotation.set(-0.22, 0, side * -0.38);
    knightHelmet.add(horn);
  }
  for (let i = -1; i <= 1; i++) {
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.12 + Math.abs(i) * -0.02, 4), obsidianEdgeMat);
    crown.position.set(i * 0.055, 0.36, -0.05);
    crown.rotation.z = i * 0.18;
    knightHelmet.add(crown);
  }

  // =========================================================================
  // 8C. CELESTIAL CEL — THE EARNED FINAL GODDESS FORM
  //     A crimson-blooded cosmic sovereign holding the universe: a warm-gold
  //     halo and trim, blood-red suit/armour/cape/hair, red energy ribbons and
  //     a burning red sun-core. Deliberately distinct from Dark Cel (black
  //     obsidian knight plates) and from Shadow Cel (pure black, all light
  //     gone): Celestial Cel is the one form that is RED and still radiant.
  //     Kept deliberately cheap: one merged halo+ticks draw, two tube ribbons,
  //     two additive wing planes, 7 tiny octahedron motes, one curved veil and
  //     two sprites — all hidden unless celestialCelState is true.
  // =========================================================================
  const makeCelestialGlowTexture = (): THREE.CanvasTexture => {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.16, 'rgba(255,248,220,0.95)');
      g.addColorStop(0.38, 'rgba(255,215,130,0.5)');
      g.addColorStop(0.68, 'rgba(255,199,100,0.16)');
      g.addColorStop(1, 'rgba(255,190,90,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const makeCelestialGalaxyTexture = (): THREE.CanvasTexture => {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      // Molten gold core bleeding into a crimson nebula
      const core = ctx.createRadialGradient(
        size * 0.5,
        size * 0.46,
        0,
        size * 0.5,
        size * 0.46,
        size * 0.5,
      );
      core.addColorStop(0, 'rgba(255,236,190,0.92)');
      core.addColorStop(0.2, 'rgba(255,150,90,0.44)');
      core.addColorStop(0.55, 'rgba(200,30,60,0.22)');
      core.addColorStop(1, 'rgba(90,10,30,0)');
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, size, size);

      // Twin spiral arms of molten gold bleeding into blood-red stardust
      ctx.globalCompositeOperation = 'lighter';
      for (let arm = 0; arm < 2; arm++) {
        for (let i = 0; i < 44; i++) {
          const t = i / 43;
          const a = arm * Math.PI + t * 2.6;
          const r = 6 + t * size * 0.46;
          const x = size * 0.5 + Math.cos(a) * r;
          const y = size * 0.46 + Math.sin(a) * r * 0.86;
          const rad = 5 + (1 - t) * 7;
          const grad = ctx.createRadialGradient(x, y, 0, x, y, rad);
          const green = 205 - Math.floor(t * 145);
          const blue = 96 - Math.floor(t * 62);
          grad.addColorStop(0, `rgba(255,${green},${blue},${0.22 * (1 - t * 0.55)})`);
          grad.addColorStop(1, 'rgba(140,20,50,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Deterministic starfield (never flickers between reloads)
      let seed = 1337;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 90; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 0.5 + rand() * 1.2;
        const warm = rand() > 0.35;
        ctx.fillStyle = warm
          ? `rgba(255,226,170,${0.35 + rand() * 0.5})`
          : `rgba(255,120,110,${0.25 + rand() * 0.4})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const celestialGlowTex = makeCelestialGlowTexture();
  const celestialGalaxyTex = makeCelestialGalaxyTexture();
  // Geometry disposal ledger so switching godhood forms never leaks GPU memory.
  const celestialBuildGeos: THREE.BufferGeometry[] = [];

  const celestialAuraGroup = new THREE.Group();
  celestialAuraGroup.visible = false;
  root.add(celestialAuraGroup);

  // --- Large warm-gold halo (torus ring + radial ticks so the spin reads) ---
  const celestialHaloMat = new THREE.MeshBasicMaterial({
    // HDR warm gold (≈2.6x) so UnrealBloomPass (threshold 1.32) catches the ring.
    color: new THREE.Color(0xffc04a).multiplyScalar(2.6),
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const celestialHaloGroup = new THREE.Group();
  celestialHaloGroup.position.set(0, 1.98, -0.1);
  celestialAuraGroup.add(celestialHaloGroup);

  const celestialHaloRingGeo = new THREE.TorusGeometry(0.34, 0.014, 8, 44);
  celestialBuildGeos.push(celestialHaloRingGeo);
  const celestialHaloRing = new THREE.Mesh(celestialHaloRingGeo, celestialHaloMat);
  const celestialHaloInnerGeo = new THREE.TorusGeometry(0.41, 0.006, 6, 40);
  celestialBuildGeos.push(celestialHaloInnerGeo);
  const celestialHaloInner = new THREE.Mesh(celestialHaloInnerGeo, celestialHaloMat);
  // Blue + purple companion rings: the head halo is a tri-colour 3D "O", not
  // a flat vertical ring that slices through her face.
  const celestialHaloBlueMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x4aa8ff).multiplyScalar(2.5),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const celestialHaloPurpleMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xa855f7).multiplyScalar(2.5),
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const celestialHaloBlueGeo = new THREE.TorusGeometry(0.385, 0.008, 6, 44);
  const celestialHaloPurpleGeo = new THREE.TorusGeometry(0.455, 0.006, 6, 44);
  celestialBuildGeos.push(celestialHaloBlueGeo, celestialHaloPurpleGeo);
  const celestialHaloBlue = new THREE.Mesh(celestialHaloBlueGeo, celestialHaloBlueMat);
  const celestialHaloPurple = new THREE.Mesh(celestialHaloPurpleGeo, celestialHaloPurpleMat);
  celestialHaloGroup.add(celestialHaloBlue, celestialHaloPurple);
  const haloTickParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const tick = new THREE.BoxGeometry(i % 5 === 0 ? 0.075 : 0.042, 0.009, 0.009);
    tick.rotateZ(a);
    tick.translate(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0);
    haloTickParts.push(tick);
  }
  const celestialHaloTicksGeo = mergeStaticParts(haloTickParts);
  celestialBuildGeos.push(celestialHaloTicksGeo);
  const celestialHaloTicks = new THREE.Mesh(celestialHaloTicksGeo, celestialHaloMat);
  celestialHaloGroup.add(celestialHaloRing, celestialHaloInner, celestialHaloTicks);

  const celestialHaloGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: celestialGlowTex,
      color: new THREE.Color(0xffb347).multiplyScalar(2.1),
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  celestialHaloGlow.position.set(0, 1.98, -0.18);
  celestialHaloGlow.scale.setScalar(1.5);
  celestialHaloGlow.renderOrder = 2;
  celestialAuraGroup.add(celestialHaloGlow);

  // --- Twin floating red-energy ribbons with additive wing membranes --------
  const celestialRibbonMat = new THREE.MeshBasicMaterial({
    color: 0xff3b30,
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const celestialWingMat = new THREE.MeshBasicMaterial({
    color: 0xff8a3a,
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const makeCelestialRibbon = (side: -1 | 1, lift: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.2, 1.6, -0.11);
    const curve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.3, 0.16 + lift, -0.1),
        new THREE.Vector3(side * 0.6, 0.1 + lift, -0.24),
        new THREE.Vector3(side * 0.76, -0.16, -0.28),
        new THREE.Vector3(side * 0.66, -0.46, -0.2),
        new THREE.Vector3(side * 0.4, -0.7, -0.1),
      ],
      false,
      'catmullrom',
      0.5,
    );
    const ribbonGeo = new THREE.TubeGeometry(curve, 20, 0.014, 4, false);
    celestialBuildGeos.push(ribbonGeo);
    const ribbon = new THREE.Mesh(ribbonGeo, celestialRibbonMat);
    ribbon.frustumCulled = false;

    const wing = new THREE.Mesh(wingGeo, celestialWingMat);
    wing.scale.set(side, 1, 1);
    wing.position.set(side * 0.14, 0.38 - lift * 0.5, -0.16);
    wing.rotation.z = side * 0.3;

    pivot.add(ribbon, wing);
    celestialAuraGroup.add(pivot);
    return pivot;
  };
  const celestialRibbonL = makeCelestialRibbon(-1, 0.02);
  const celestialRibbonR = makeCelestialRibbon(1, 0.1);

  // --- 7 orbiting crimson-gold star motes -----------------------------------
  const celestialMoteMat = new THREE.MeshStandardMaterial({
    color: 0xffe6c0,
    emissive: 0xff4a2a,
    emissiveIntensity: 2.6,
    metalness: 0.9,
    roughness: 0.18,
  });
  const celestialMoteGeo = new THREE.OctahedronGeometry(0.032, 0);
  celestialBuildGeos.push(celestialMoteGeo);
  const CELESTIAL_MOTES = 7;
  const celestialMotes: THREE.Mesh[] = [];
  for (let i = 0; i < CELESTIAL_MOTES; i++) {
    const mote = new THREE.Mesh(celestialMoteGeo, celestialMoteMat);
    mote.frustumCulled = false;
    celestialMotes.push(mote);
    celestialAuraGroup.add(mote);
  }

  // --- Soft galaxy cape veil wrapping behind the shoulders -----------------
  const celestialGalaxyGeo = new THREE.CylinderGeometry(
    0.56,
    0.86,
    1.95,
    18,
    1,
    true,
    Math.PI * 0.52,
    Math.PI * 0.96,
  );
  celestialBuildGeos.push(celestialGalaxyGeo);
  const celestialGalaxy = new THREE.Mesh(
    celestialGalaxyGeo,
    new THREE.MeshBasicMaterial({
      map: celestialGalaxyTex,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  celestialGalaxy.position.set(0, 1.02, -0.05);
  celestialAuraGroup.add(celestialGalaxy);

  // --- Chest sun-core glow --------------------------------------------------
  const celestialCoreGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: celestialGlowTex,
      color: 0xff3b30,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  celestialCoreGlow.position.set(0, 1.37, 0.2);
  celestialCoreGlow.scale.setScalar(0.62);
  celestialCoreGlow.renderOrder = 3;
  celestialAuraGroup.add(celestialCoreGlow);

  // --- Warm-gold crown circlet (hair & mask stay visible — never a helmet) --
  const celestialCrownMat = new THREE.MeshStandardMaterial({
    color: 0xffcf6a,
    emissive: 0xffb020,
    emissiveIntensity: 1.1,
    metalness: 0.85,
    roughness: 0.24,
  });
  const celestialCrown = new THREE.Group();
  celestialCrown.position.set(0, 0.232, -0.004);
  celestialCrown.visible = false;
  headGroup.add(celestialCrown);
  const crownBandGeo = new THREE.TorusGeometry(0.129, 0.0095, 6, 28);
  celestialBuildGeos.push(crownBandGeo);
  const crownBand = new THREE.Mesh(crownBandGeo, celestialCrownMat);
  crownBand.rotation.x = Math.PI / 2;
  const crownRayParts: THREE.BufferGeometry[] = [];
  for (let i = -2; i <= 2; i++) {
    const ray = new THREE.ConeGeometry(0.019, 0.07 + (2 - Math.abs(i)) * 0.028, 4);
    ray.rotateZ(i * 0.22);
    ray.translate(i * 0.044, 0.032, -0.018 + Math.abs(i) * 0.012);
    crownRayParts.push(ray);
  }
  const crownRaysGeo = mergeStaticParts(crownRayParts);
  celestialBuildGeos.push(crownRaysGeo);
  const crownRays = new THREE.Mesh(crownRaysGeo, celestialCrownMat);
  celestialCrown.add(crownBand, crownRays);

  // =========================================================================
  // 8D. CELESTIAL CEL — GLOWING FISTS, ANGEL WINGS & THE THRONE IDLE
  //     Celestial-only. Everything is parented to celestialAuraGroup (or to her
  //     hands), so it inherits CEL_VISUAL_SCALE, yaw and the first-person /
  //     driving hiding rules. Geometry is built once and merged; the per-frame
  //     code only writes transforms and opacities (zero allocations).
  // =========================================================================

  // --- Glowing fists: HDR additive glow sprite + emissive ring --------------
  const celestialFistGlowMat = new THREE.SpriteMaterial({
    map: celestialGlowTex,
    color: new THREE.Color(0xffb04a).multiplyScalar(2.4),
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const celestialFistRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xff6a2a).multiplyScalar(2.8),
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const makeCelestialFistGlow = (side: -1 | 1) => {
    const arm = side === -1 ? leftArm : rightArm;
    const group = new THREE.Group();
    group.position.set(0, -0.05, 0.012);
    group.visible = false;
    const glow = new THREE.Sprite(celestialFistGlowMat);
    glow.scale.setScalar(0.44);
    glow.renderOrder = 3;
    const ringGeo = new THREE.TorusGeometry(0.084, 0.0085, 6, 20);
    celestialBuildGeos.push(ringGeo);
    const ring = new THREE.Mesh(ringGeo, celestialFistRingMat);
    ring.rotation.x = Math.PI * 0.5;
    group.add(glow, ring);
    arm.hand.add(group);
    return { group };
  };
  const celestialFistGlowL = makeCelestialFistGlow(-1);
  const celestialFistGlowR = makeCelestialFistGlow(1);

  // --- Layered feathered angel wings (4 overlapping feather rows / wing) ----
  const celestialFeatherShape = new THREE.Shape();
  celestialFeatherShape.moveTo(0, 0);
  celestialFeatherShape.bezierCurveTo(0.052, 0.16, 0.034, 0.62, 0, 1);
  celestialFeatherShape.bezierCurveTo(-0.034, 0.62, -0.052, 0.16, 0, 0);

  const celestialWingRowBase = new THREE.Color(0xfff8e2); // white-gold quills
  const celestialWingRowTips = [
    new THREE.Color(0xfff0c4),
    new THREE.Color(0xffc06a),
    new THREE.Color(0xff7a3a),
    new THREE.Color(0xd8201c), // crimson trailing row
  ];

  const buildCelestialFeather = (
    length: number,
    width: number,
    tipColor: THREE.Color,
  ): THREE.BufferGeometry => {
    const geo = new THREE.ShapeGeometry(celestialFeatherShape, 4);
    geo.scale(width, length, 1);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = THREE.MathUtils.clamp(pos.getY(i) / length, 0, 1);
      colors[i * 3] = THREE.MathUtils.lerp(celestialWingRowBase.r, tipColor.r, t) * 1.12;
      colors[i * 3 + 1] = THREE.MathUtils.lerp(celestialWingRowBase.g, tipColor.g, t) * 1.12;
      colors[i * 3 + 2] = THREE.MathUtils.lerp(celestialWingRowBase.b, tipColor.b, t) * 1.12;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  };

  const celestialWingFeatherMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.12,
    emissive: 0xff5a2a,
    emissiveIntensity: 0.2,
    side: THREE.DoubleSide,
  });

  const CELESTIAL_WING_ROWS = 4;
  const buildCelestialWing = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.16, 1.5, -0.14);
    pivot.visible = false;
    const feathers: THREE.BufferGeometry[] = [];
    for (let row = 0; row < CELESTIAL_WING_ROWS; row++) {
      const count = 10 - row;
      const tip = celestialWingRowTips[row];
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : i / (count - 1);
        const ang = 0.5 - t * 0.95 - row * 0.14;
        const rootX = 0.1 + t * 1.0;
        const rootY = 0.2 + Math.sin(t * 2.4) * 0.14 - row * 0.075;
        const length =
          (0.5 + Math.sin(Math.PI * (0.2 + t * 0.8)) * 0.34) * (1 - row * 0.07) + row * 0.05;
        const width = 0.055 + (1 - t) * 0.02;
        const feather = buildCelestialFeather(length, width, tip);
        const theta = side > 0 ? ang : Math.PI - ang;
        feather.rotateZ(theta - Math.PI * 0.5);
        feather.rotateY(side * 0.18);
        feather.translate(side * rootX, rootY, -0.03 - row * 0.05 - t * 0.04);
        feathers.push(feather);
      }
    }
    const merged = mergeStaticParts(feathers);
    celestialBuildGeos.push(merged);
    const mesh = new THREE.Mesh(merged, celestialWingFeatherMat);
    mesh.frustumCulled = false;
    pivot.add(mesh);
    celestialAuraGroup.add(pivot);
    return pivot;
  };
  const celestialWingL = buildCelestialWing(-1);
  const celestialWingR = buildCelestialWing(1);

  // --- Dark-gold throne ----------------------------------------------------
  const celestialThroneMat = new THREE.MeshStandardMaterial({
    color: 0x241705,
    emissive: 0x2a1802,
    emissiveIntensity: 0.55,
    metalness: 0.92,
    roughness: 0.36,
  });
  const celestialThroneTrimMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffb020).multiplyScalar(2.2),
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const celestialThroneGroup = new THREE.Group();
  celestialThroneGroup.visible = false;
  celestialAuraGroup.add(celestialThroneGroup);

  const throneParts: THREE.BufferGeometry[] = [];
  const throneSeat = new THREE.BoxGeometry(0.54, 0.09, 0.46);
  throneSeat.translate(0, 0.54, -0.14);
  throneParts.push(throneSeat);
  const throneBack = new THREE.BoxGeometry(0.46, 0.98, 0.1);
  throneBack.rotateX(-0.1);
  throneBack.translate(0, 1.02, -0.44);
  throneParts.push(throneBack);
  const throneCrest = new THREE.ConeGeometry(0.15, 0.34, 4);
  throneCrest.rotateY(Math.PI * 0.25);
  throneCrest.translate(0, 1.62, -0.44);
  throneParts.push(throneCrest);
  for (const side of [-1, 1] as const) {
    const armrest = new THREE.BoxGeometry(0.1, 0.055, 0.4);
    armrest.translate(side * 0.3, 0.74, -0.24);
    throneParts.push(armrest);
    const armPost = new THREE.BoxGeometry(0.07, 0.3, 0.07);
    armPost.translate(side * 0.3, 0.6, -0.06);
    throneParts.push(armPost);
    for (const legZ of [-0.06, -0.4]) {
      const leg = new THREE.BoxGeometry(0.07, 0.5, 0.07);
      leg.translate(side * 0.21, 0.26, legZ);
      throneParts.push(leg);
    }
  }
  const throneBaseStep = new THREE.BoxGeometry(0.72, 0.07, 0.62);
  throneBaseStep.translate(0, 0.035, -0.22);
  throneParts.push(throneBaseStep);
  const throneMerged = mergeStaticParts(throneParts);
  celestialBuildGeos.push(throneMerged);
  celestialThroneGroup.add(new THREE.Mesh(throneMerged, celestialThroneMat));

  const throneTrimParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const bar = new THREE.BoxGeometry(0.026, 0.95, 0.026);
    bar.rotateX(-0.1);
    bar.translate(side * 0.2, 1.02, -0.4);
    throneTrimParts.push(bar);
  }
  const throneCrestBand = new THREE.BoxGeometry(0.48, 0.03, 0.05);
  throneCrestBand.rotateX(-0.1);
  throneCrestBand.translate(0, 1.43, -0.42);
  throneTrimParts.push(throneCrestBand);
  const throneSeatLip = new THREE.BoxGeometry(0.56, 0.024, 0.024);
  throneSeatLip.translate(0, 0.585, 0.08);
  throneTrimParts.push(throneSeatLip);
  const throneTrimMerged = mergeStaticParts(throneTrimParts);
  celestialBuildGeos.push(throneTrimMerged);
  celestialThroneGroup.add(new THREE.Mesh(throneTrimMerged, celestialThroneTrimMat));

  // --- Summoning lightning bolt + HDR bloom flash --------------------------
  const CELESTIAL_BOLT_SEGS = 12;
  const celestialBoltGeo = new THREE.BufferGeometry();
  const celestialBoltPositions = new Float32Array(CELESTIAL_BOLT_SEGS * 3);
  for (let i = 0; i < CELESTIAL_BOLT_SEGS; i++) {
    const t = i / (CELESTIAL_BOLT_SEGS - 1);
    const zig =
      i === 0 || i === CELESTIAL_BOLT_SEGS - 1 ? 0 : (i % 2 === 0 ? 1 : -1) * (0.055 + t * 0.03);
    celestialBoltPositions[i * 3] = zig;
    celestialBoltPositions[i * 3 + 1] = 4.3 - t * 3.9;
    celestialBoltPositions[i * 3 + 2] = -0.3 + zig * 0.6;
  }
  celestialBoltGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(celestialBoltPositions, 3),
  );
  celestialBuildGeos.push(celestialBoltGeo);
  const celestialBoltGroup = new THREE.Group();
  celestialBoltGroup.visible = false;
  const celestialBoltLine = new THREE.Line(
    celestialBoltGeo,
    new THREE.LineBasicMaterial({
      color: new THREE.Color(0xfff4d0).multiplyScalar(5),
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  celestialBoltLine.frustumCulled = false;
  const celestialBoltFlash = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: celestialGlowTex,
      color: new THREE.Color(0xfff6dc).multiplyScalar(6),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  celestialBoltFlash.position.set(0, 1.35, -0.26);
  celestialBoltFlash.scale.setScalar(2.6);
  celestialBoltFlash.renderOrder = 4;
  celestialBoltGroup.add(celestialBoltLine, celestialBoltFlash);
  celestialAuraGroup.add(celestialBoltGroup);

  // --- Throne shatter sparks (preallocated pool, no per-frame allocations) --
  const THRONE_SPARK_COUNT = 16;
  const celestialSparkGeo = new THREE.OctahedronGeometry(0.035, 0);
  celestialBuildGeos.push(celestialSparkGeo);
  const celestialSparkMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffb54a).multiplyScalar(3.2),
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const celestialSparks: THREE.Mesh[] = [];
  const celestialSparkVel: THREE.Vector3[] = [];
  for (let i = 0; i < THRONE_SPARK_COUNT; i++) {
    const spark = new THREE.Mesh(celestialSparkGeo, celestialSparkMat);
    spark.visible = false;
    spark.frustumCulled = false;
    celestialAuraGroup.add(spark);
    celestialSparks.push(spark);
    celestialSparkVel.push(new THREE.Vector3());
  }

  // --- Throne idle state machine -------------------------------------------
  const CELESTIAL_IDLE_MIN = 5;
  const CELESTIAL_IDLE_MAX = 10;
  const THRONE_SUMMON_TIME = 1.5;
  const THRONE_DISMISS_TIME = 1.15;
  let thronePhase: 'idle' | 'summon' | 'sit' | 'dismiss' = 'idle';
  let thronePhaseTime = 0;
  let thronePose = 0;
  let throneJitter = 0;
  let throneBoltTime = 0;
  let throneSparkTime = 0;
  let throneImpactPending = 0;
  let celestialIdleTime = 0;
  let celestialIdleDelay =
    CELESTIAL_IDLE_MIN + Math.random() * (CELESTIAL_IDLE_MAX - CELESTIAL_IDLE_MIN);
  let celestialWingOpen = 0;

  let celestialFormState: CelestialForm = 'base';
  let shadowCelState = false;

  const applyIdleEyePalette = () => {
    if (laserActiveState || superLaserActiveState) return;
    if (celestialFormState === 'dark') {
      // Dim blood-red visor glow — no bright hero white/pink.
      eyeMat.color.setHex(0xff5c72);
      eyeMat.emissive.setHex(0x7f1d1d);
      eyeMat.emissiveIntensity = 1.9;
    } else if (celestialFormState === 'shadow') {
      // Void-black suit: optics are the only light left — dim crimson-violet.
      eyeMat.color.setHex(0xe0607f);
      eyeMat.emissive.setHex(0x9d174d);
      eyeMat.emissiveIntensity = 3.6;
    } else if (celestialFormState === 'celestial') {
      // Crimson sovereign: molten gold optics burning over a blood-red suit.
      eyeMat.color.setHex(0xffdca8);
      eyeMat.emissive.setHex(0xffa726);
      eyeMat.emissiveIntensity = 3.8;
    } else {
      eyeMat.color.setHex(0xe9d5ff);
      eyeMat.emissive.setHex(0xc084fc);
      eyeMat.emissiveIntensity = 2.2;
    }
  };

  let superBeamPalette: SuperBeamPalette = SUPER_BEAM_PALETTES.base;

  /**
   * Repaints every Super Beam channel for the active form. Called only from
   * setCelestialForm, so the cost is paid on form swap — never per frame.
   */
  const applySuperBeamPalette = (form: CelestialForm) => {
    const pal = SUPER_BEAM_PALETTES[form] ?? SUPER_BEAM_PALETTES.base;
    superBeamPalette = pal;
    const coreMat = superBeamCore.material as THREE.MeshBasicMaterial;
    const midMat = superBeamMid.material as THREE.MeshBasicMaterial;
    coreMat.color.setHex(pal.core);
    coreMat.opacity = pal.coreOpacity;
    midMat.color.setHex(pal.mid);
    // A near-black beam body only reads if it actually occludes the sky, so
    // Shadow Cel's inner band switches to normal alpha blending.
    midMat.blending = form === 'shadow' ? THREE.NormalBlending : THREE.AdditiveBlending;
    midMat.opacity = form === 'shadow' ? 0.92 : 0.68;
    (superBeamOuter.material as THREE.MeshBasicMaterial).color.setHex(pal.outer);
    (superBeamHalo.material as THREE.MeshBasicMaterial).color.setHex(pal.halo);
    (superCoreSphere.material as THREE.MeshBasicMaterial).color.setHex(pal.core);
    (superOuterSphere.material as THREE.MeshBasicMaterial).color.setHex(pal.orb);
    (superChargeHalo.material as THREE.MeshBasicMaterial).color.setHex(pal.aura);
    (superImpactDome.material as THREE.MeshBasicMaterial).color.setHex(pal.impact);
    (superImpactRing.material as THREE.MeshBasicMaterial).color.setHex(pal.ring);
    (superAuraShell.material as THREE.MeshBasicMaterial).color.setHex(pal.aura);
    (superAuraRing.material as THREE.MeshBasicMaterial).color.setHex(pal.ring);
  };

  const setCelestialForm = (form: CelestialForm) => {
    celestialFormState = form;
    // Exactly one godhood state may ever be live at a time.
    darkCelState = form === 'dark';
    shadowCelState = form === 'shadow';
    celestialCelState = form === 'celestial';
    darkAuraGroup.visible = darkCelState;
    shadowAuraGroup.visible = shadowCelState;
    celestialAuraGroup.visible = celestialCelState;
    celestialCrown.visible = celestialCelState;
    celestialFistGlowL.group.visible = celestialCelState;
    celestialFistGlowR.group.visible = celestialCelState;
    celestialWingL.visible = celestialCelState;
    celestialWingR.visible = celestialCelState;
    if (celestialCelState) {
      // Every entry into the earned form gets a fresh randomized idle wait.
      celestialIdleTime = 0;
      celestialIdleDelay =
        CELESTIAL_IDLE_MIN + Math.random() * (CELESTIAL_IDLE_MAX - CELESTIAL_IDLE_MIN);
      thronePhase = 'idle';
      thronePhaseTime = 0;
      thronePose = 0;
      throneJitter = 0;
      throneBoltTime = 0;
      throneSparkTime = 0;
      celestialWingOpen = 0;
    } else {
      // Never leave throne / wing / fist VFX or a seated pose behind.
      celestialThroneGroup.visible = false;
      celestialThroneGroup.scale.setScalar(1);
      celestialThroneGroup.position.set(0, 0, 0);
      celestialThroneGroup.rotation.set(0, 0, 0);
      celestialBoltGroup.visible = false;
      for (let i = 0; i < celestialSparks.length; i++) celestialSparks[i].visible = false;
      thronePhase = 'idle';
      thronePhaseTime = 0;
      thronePose = 0;
      throneJitter = 0;
      throneBoltTime = 0;
      throneSparkTime = 0;
      celestialWingOpen = 0;
      bodyTilt.position.set(0, 0, 0);
      headGroup.rotation.z = 0;
      leftLeg.hip.rotation.z = 0;
      rightLeg.hip.rotation.z = 0;
    }
    for (const part of knightParts) part.visible = darkCelState;

    // Shared "heat" channels are reset first so leaving the radiant Celestial
    // form can never leak a gold glow into base / Shadow / Dark Cel.
    (impactHalo.material as THREE.MeshBasicMaterial).color.setHex(0xff2048);
    impactLight.color.setHex(0xff1e45);
    skinMat.emissive.setHex(0x000000);
    skinMat.emissiveIntensity = 0;
    hairMat.emissive.setHex(0x000000);
    hairMat.emissiveIntensity = 0;
    // Shared energy/FX channels also return to their hero defaults first.
    webMat.color.setHex(0xf5f3ff);
    wingMat.color.setHex(0xe9d5ff);

    // Dark Cel wears a helmet: hide the hero hair/mask so no white/pink hero
    // identity remains. Shadow Cel keeps Cel's silhouette but corrupts it.
    const helmeted = darkCelState;
    hairCap.visible = !helmeted;
    hairTail.visible = !helmeted;
    maskVisor.visible = !helmeted;
    maskTrim.visible = !helmeted;

    if (form === 'dark') {
      suitMat.color.setHex(0x040405);
      suitMat.emissive.setHex(0x000000);
      suitMat.emissiveIntensity = 0;
      suitMat.metalness = 0.88;
      suitMat.roughness = 0.32;
      deepPlumMat.color.setHex(0x000000);
      deepPlumMat.emissive.setHex(0x000000);
      deepPlumMat.emissiveIntensity = 0;
      // Repaint every pearl/white hero accent to blackened obsidian.
      pearlWhiteMat.color.setHex(0x0a0a0d);
      pearlWhiteMat.emissive.setHex(0x150205);
      pearlWhiteMat.emissiveIntensity = 0.22;
      pearlWhiteMat.metalness = 0.94;
      pearlWhiteMat.roughness = 0.24;
      amethystGlowMat.color.setHex(0x450a12);
      amethystGlowMat.emissive.setHex(0x7f1d1d);
      amethystGlowMat.emissiveIntensity = 1.15;
      capeMat.color.setHex(0x030303);
      capeMat.emissive.setHex(0x2a0000);
      capeMat.emissiveIntensity = 0.32;
      skinMat.color.setHex(0x1a1418);
      hairMat.color.setHex(0x050505);
      (leftLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0x5c0a14);
      (rightLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0x5c0a14);
      beamOuterMat.color.setHex(0x7f1d1d);
    } else if (form === 'shadow') {
      // FULL BLACK void mirror suit. Everything that was pearl-white, silver or
      // hero-violet is blackened; the ONLY colour is a faint crimson/violet
      // bleed along the seams. No white, no silver, no pearl — anywhere.
      webMat.color.setHex(0xb3123a);
      wingMat.color.setHex(0x8b1030);
      suitMat.color.setHex(0x050207);
      suitMat.emissive.setHex(0x2a0612);
      suitMat.emissiveIntensity = 0.3;
      suitMat.metalness = 0.7;
      suitMat.roughness = 0.16;
      deepPlumMat.color.setHex(0x030105);
      deepPlumMat.emissive.setHex(0x3d0416);
      deepPlumMat.emissiveIntensity = 0.42;
      // Gauntlets, boots, belt, collar, mask trim, hands & hair tie: all black.
      pearlWhiteMat.color.setHex(0x050208);
      pearlWhiteMat.emissive.setHex(0x33051a);
      pearlWhiteMat.emissiveIntensity = 0.2;
      pearlWhiteMat.metalness = 0.9;
      pearlWhiteMat.roughness = 0.12;
      amethystGlowMat.color.setHex(0x2b0410);
      amethystGlowMat.emissive.setHex(0x9d174d);
      amethystGlowMat.emissiveIntensity = 1.35;
      capeMat.color.setHex(0x030105);
      capeMat.emissive.setHex(0x3a0518);
      capeMat.emissiveIntensity = 0.3;
      skinMat.color.setHex(0x241b26); // dark, desaturated violet-grey skin
      hairMat.color.setHex(0x040106); // black hair
      (leftLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0x7a0e28);
      (rightLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0x7a0e28);
      beamOuterMat.color.setHex(0xa21c3c);
    } else if (form === 'celestial') {
      // RED sovereign: blood-red suit, armour shadow panels, cape and hair with
      // warm-GOLD halo/trim and a burning red energy core. Distinct from Dark
      // Cel's obsidian plates and from Shadow Cel's pure black.
      webMat.color.setHex(0xffb347);
      wingMat.color.setHex(0xff6a2a);
      suitMat.color.setHex(0xb0161f);
      suitMat.emissive.setHex(0x2c0408);
      suitMat.emissiveIntensity = 0.3;
      suitMat.metalness = 0.5;
      suitMat.roughness = 0.28;
      deepPlumMat.color.setHex(0x4a0209); // deep blood-red armour shadow panels
      deepPlumMat.emissive.setHex(0x7f1020);
      deepPlumMat.emissiveIntensity = 0.38;
      pearlWhiteMat.color.setHex(0xffc247); // warm gold regalia trim
      pearlWhiteMat.emissive.setHex(0x9a6a12);
      pearlWhiteMat.emissiveIntensity = 0.45;
      pearlWhiteMat.metalness = 0.7;
      pearlWhiteMat.roughness = 0.22;
      amethystGlowMat.color.setHex(0xff5a52); // red energy seams
      amethystGlowMat.emissive.setHex(0xd10f2a);
      amethystGlowMat.emissiveIntensity = 3.2;
      capeMat.color.setHex(0x5a0410);
      capeMat.emissive.setHex(0xff9d2e);
      capeMat.emissiveIntensity = 0.34;
      skinMat.color.setHex(0xf8d2c2);
      skinMat.emissive.setHex(0x3a0a08);
      skinMat.emissiveIntensity = 0.24;
      hairMat.color.setHex(0xc23a2a); // blood-red hair tint
      hairMat.emissive.setHex(0x6b1208);
      hairMat.emissiveIntensity = 0.32;
      (leftLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0xff5a2a);
      (rightLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0xff5a2a);
      beamOuterMat.color.setHex(0xff2a3a);
      (impactHalo.material as THREE.MeshBasicMaterial).color.setHex(0xff8a2a);
      impactLight.color.setHex(0xff5a1f);
    } else {
      suitMat.color.setHex(0xffffff);
      suitMat.emissive.setHex(0x000000);
      suitMat.emissiveIntensity = 0;
      suitMat.metalness = 0.16;
      suitMat.roughness = 0.48;
      deepPlumMat.color.setHex(0x2e1065);
      deepPlumMat.emissive.setHex(0x000000);
      deepPlumMat.emissiveIntensity = 0;
      pearlWhiteMat.color.setHex(0xf4f2f8);
      pearlWhiteMat.emissive.setHex(0x000000);
      pearlWhiteMat.emissiveIntensity = 0;
      pearlWhiteMat.metalness = 0.22;
      pearlWhiteMat.roughness = 0.26;
      amethystGlowMat.color.setHex(0xd8b4fe);
      amethystGlowMat.emissive.setHex(0xa855f7);
      amethystGlowMat.emissiveIntensity = 1.85;
      capeMat.color.setHex(0x581c87);
      capeMat.emissive.setHex(0x2e1065);
      capeMat.emissiveIntensity = 0.42;
      skinMat.color.setHex(0xe9c8b8);
      hairMat.color.setHex(0x221433);
      (leftLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0xc084fc);
      (rightLeg.flame.material as THREE.MeshBasicMaterial).color.setHex(0xc084fc);
      beamOuterMat.color.setHex(0xff1e56);
    }
    applySuperBeamPalette(form);
    applyIdleEyePalette();
  };

  const setDarkCelMode = (enabled: boolean) => {
    setCelestialForm(enabled ? 'dark' : 'base');
  };

  const setSingularityTransform = (amount: number, time = 0) => {
    const t = THREE.MathUtils.clamp(amount, 0, 1);
    if (t <= 0.01) {
      heroGalaxyDisc.visible = false;
      heroSingularityRim.visible = false;
      heroGalaxyMat.uniforms.uOpacity.value = 0;
      skinMat.color.setHex(0xe9c8b8);
      hairMat.color.setHex(0x221433);
      return;
    }
    heroGalaxyDisc.visible = t > 0.25;
    heroGalaxyMat.uniforms.uTime.value = time;
    heroGalaxyMat.uniforms.uOpacity.value = THREE.MathUtils.clamp((t - 0.25) / 0.75, 0, 1);
    heroSingularityRim.visible = t > 0.3;
    (heroSingularityRim.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp((t - 0.3) * 0.9, 0, 0.78);

    const blackFade = 1 - t;
    suitMat.color.setRGB(blackFade * 0.12, blackFade * 0.04, blackFade * 0.16);
    suitMat.emissive.setRGB(0, 0, 0);
    deepPlumMat.color.setRGB(0, 0, 0);
    pearlWhiteMat.color.setRGB(blackFade * 0.85, blackFade * 0.85, blackFade * 0.9);
    skinMat.color.setRGB(0.91 * blackFade, 0.78 * blackFade, 0.72 * blackFade);
    hairMat.color.setRGB(0.13 * blackFade, 0.08 * blackFade, 0.2 * blackFade);
    eyeMat.emissiveIntensity = Math.max(0, (1 - t * 1.4) * 3.5);
    capeMat.color.setRGB(blackFade * 0.08, 0, blackFade * 0.12);
    capeMat.emissiveIntensity = 0;
  };

  const setAbsorptionFx = (progress: number, sourcePos?: THREE.Vector3) => {
    const active = progress > 0 && progress < 1 && !!sourcePos;
    absorbOrb.visible = active;
    for (let i = 0; i < SIPHON_COUNT; i++) siphonLines[i].visible = active;
    if (!active || !sourcePos) return;

    const chestX = root.position.x;
    const chestY = root.position.y + 1.28 * CEL_VISUAL_SCALE;
    const chestZ = root.position.z;
    const tNow = performance.now() * 0.005;

    for (let i = 0; i < SIPHON_COUNT; i++) {
      const attr = siphonGeos[i].attributes.position as THREE.BufferAttribute;
      const phase = (i / SIPHON_COUNT) * Math.PI * 2 + tNow * (1.8 + progress * 2.6);
      for (let s = 0; s < SIPHON_SEGS; s++) {
        const u = s / (SIPHON_SEGS - 1);
        const spiralR = Math.sin(u * Math.PI) * (1.45 - progress * 0.85);
        const angle = phase + u * 6.5;
        const px = THREE.MathUtils.lerp(sourcePos.x, chestX, u) + Math.cos(angle) * spiralR;
        const py = THREE.MathUtils.lerp(sourcePos.y + 1.15, chestY, u) + Math.sin(angle * 1.2) * spiralR * 0.65;
        const pz = THREE.MathUtils.lerp(sourcePos.z, chestZ, u) + Math.sin(angle) * spiralR;
        attr.setXYZ(s, px, py, pz);
      }
      attr.needsUpdate = true;
    }

    absorbOrb.position.set(chestX, chestY, chestZ);
    const orbScale = progress < 0.72
      ? 0.25 + progress * 1.9 + Math.sin(tNow * 8) * 0.1
      : Math.max(0.05, (1 - (progress - 0.72) / 0.28) * 3.8);
    absorbOrb.scale.setScalar(orbScale * CEL_VISUAL_SCALE);
    (absorbOrb.material as THREE.MeshBasicMaterial).opacity = progress < 0.72 ? 0.55 + progress * 0.35 : (1 - progress) * 2.5;
  };

  const setLaserBeams = (active: boolean, targetPoint: THREE.Vector3, intensity: number) => {
    laserActiveState = active;
    leftBeam.visible = active;
    rightBeam.visible = active;
    laserImpactGroup.visible = active;
    if (!superLaserActiveState) {
      if (active) {
        eyeMat.color.setHex(
          darkCelState
            ? 0xff6b7f
            : shadowCelState
              ? 0xe0607f
              : celestialCelState
                ? 0xffd9a8
                : 0xff9bb3,
        );
        eyeMat.emissive.setHex(0xff1e4d);
        eyeMat.emissiveIntensity = darkCelState ? 9.5 : shadowCelState ? 8.5 : 7.5;
      } else {
        applyIdleEyePalette();
      }
    }
    impactLight.intensity = active ? 5.0 * intensity : superLaserActiveState ? 6.5 : 0;

    if (!active) return;

    // Force fresh world matrices so eye beams stay glued to Cel's face even at 200+ MPH flight/zoom!
    root.updateMatrixWorld(true);
    leftEyeMesh.getWorldPosition(leftEyeWorld);
    rightEyeMesh.getWorldPosition(rightEyeWorld);

    const updateOne = (beam: THREE.Group, origin: THREE.Vector3) => {
      beam.position.copy(origin);
      const dist = Math.max(0.5, origin.distanceTo(targetPoint));
      beam.lookAt(targetPoint);
      const pulse = 0.88 + Math.sin(performance.now() * 0.045) * 0.18;
      // Scale beam width slightly for ultra-long-range & cosmic planet-slicing legibility
      const darkMul = darkCelState ? 1.85 : shadowCelState ? 1.35 : celestialCelState ? 1.5 : 1.0;
      const longRangeScale = Math.min(4.8, (1 + dist * 0.0022) * darkMul);
      // Beam radius follows the rig scale; only the length tracks the real
      // world-space distance to the target.
      const beamRadius = pulse * intensity * longRangeScale * CEL_VISUAL_SCALE;
      beam.scale.set(beamRadius, beamRadius, dist);
    };
    updateOne(leftBeam, leftEyeWorld);
    updateOne(rightBeam, rightEyeWorld);

    laserImpactGroup.position.copy(targetPoint);
    impactLight.position.copy(targetPoint);
    const hitDist = leftEyeWorld.distanceTo(targetPoint);
    const farImpactScale = Math.min(
      6.0,
      (1 + hitDist * 0.004) * (darkCelState ? 1.6 : shadowCelState ? 1.25 : celestialCelState ? 1.4 : 1),
    );
    const s = (0.75 + Math.sin(performance.now() * 0.06) * 0.25) * farImpactScale;
    impactCore.scale.setScalar(s * intensity * CEL_VISUAL_SCALE);
    impactHalo.scale.setScalar(s * 1.25 * intensity * CEL_VISUAL_SCALE);
  };

  const setSuperLaser = (mode: 'off' | 'charge' | 'fire', targetPoint: THREE.Vector3, chargePct: number) => {
    superLaserActiveState = mode !== 'off';
    if (mode === 'off') {
      superSphereGroup.visible = false;
      superBeamGroup.visible = false;
      superImpactGroup.visible = false;
      superAuraGroup.visible = false;
      if (!laserActiveState) {
        applyIdleEyePalette();
        impactLight.intensity = 0;
      }
      return;
    }

    root.updateMatrixWorld(true);
    leftArm.hand.getWorldPosition(leftHandWorld);
    rightArm.hand.getWorldPosition(rightHandWorld);
    superOriginWorld.copy(leftHandWorld).add(rightHandWorld).multiplyScalar(0.5);

    const tNow = performance.now() * 0.01;
    const pal = superBeamPalette;
    eyeMat.color.setHex(pal.core);
    eyeMat.emissive.setHex(pal.light);
    eyeMat.emissiveIntensity = mode === 'fire' ? 8.5 : 4.0 + chargePct * 4.0;

    superSphereGroup.visible = true;
    superSphereGroup.position.copy(superOriginWorld);
    superChargeHalo.rotation.x = tNow * 1.4;
    superChargeHalo.rotation.y = tNow * 2.1;

    if (mode === 'charge') {
      const sc = 0.28 + chargePct * 1.15 + Math.sin(tNow * 6) * 0.08;
      superSphereGroup.scale.setScalar(sc * CEL_VISUAL_SCALE);
      superBeamGroup.visible = false;
      superImpactGroup.visible = false;
      impactLight.position.copy(superOriginWorld);
      impactLight.color.setHex(pal.light);
      impactLight.intensity = 2.5 + chargePct * 4.5;
      superAuraGroup.visible = true;
      superAuraGroup.scale.setScalar(0.92 + chargePct * 0.42);
      superAuraRing.rotation.z = tNow * 1.8;
      superAuraShell.rotation.y = tNow * 0.9;
      (superAuraShell.material as THREE.MeshBasicMaterial).opacity = 0.08 + chargePct * 0.16;
      (superAuraRing.material as THREE.MeshBasicMaterial).opacity = 0.2 + chargePct * 0.4;
      return;
    }

    // FULL KAMEHAMEHA HYPER-BEAM FIRE!
    const pulse = 1.0 + Math.sin(tNow * 8.5) * 0.16;
    superSphereGroup.scale.setScalar(1.35 * pulse * CEL_VISUAL_SCALE);
    superBeamGroup.visible = true;
    superBeamGroup.position.copy(superOriginWorld);
    const dist = Math.max(2.0, superOriginWorld.distanceTo(targetPoint));
    superBeamGroup.lookAt(targetPoint);
    superBeamGroup.scale.set(pulse * CEL_VISUAL_SCALE, pulse * CEL_VISUAL_SCALE, dist);
    superBeamOuter.rotation.z = tNow * 2.8;
    superBeamHalo.rotation.z = -tNow * 1.6;
    superBeamCore.rotation.z = tNow * 5.2;

    superImpactGroup.visible = true;
    superImpactGroup.position.copy(targetPoint);
    superImpactDome.scale.setScalar((1.0 + Math.sin(tNow * 7) * 0.22) * CEL_VISUAL_SCALE);
    superImpactRing.scale.setScalar((1.0 + Math.cos(tNow * 6) * 0.28) * CEL_VISUAL_SCALE);
    superAuraGroup.visible = true;
    superAuraGroup.scale.setScalar(1.14 + Math.sin(tNow * 7.2) * 0.08);
    superAuraRing.rotation.z = -tNow * 2.6;
    superAuraShell.rotation.y = tNow * 1.7;
    (superAuraShell.material as THREE.MeshBasicMaterial).opacity = 0.22;
    (superAuraRing.material as THREE.MeshBasicMaterial).opacity = 0.62;
    impactLight.position.copy(targetPoint);
    impactLight.color.setHex(pal.light);
    impactLight.intensity = 7.5;
  };

  const prewarmShaders = (renderer: THREE.WebGLRenderer, camera: THREE.Camera) => {
    // Briefly reveal all laser & superpower VFX meshes inside frustum so WebGL compiles every shader upfront!
    const targets = [
      leftBeam,
      rightBeam,
      laserImpactGroup,
      superSphereGroup,
      superBeamGroup,
      superImpactGroup,
      superAuraGroup,
      superBeamHalo,
      chargeRing,
      chargeInnerRing,
      slipstreamGroup,
      warpRing,
      parryShield,
      webLine,
      celestialAuraGroup,
      celestialCrown,
      celestialWingL,
      celestialWingR,
      celestialThroneGroup,
      celestialBoltGroup,
      celestialFistGlowL.group,
      celestialFistGlowR.group,
      leftLeg.flame,
      rightLeg.flame,
    ];
    const prevVis = targets.map((t) => t.visible);
    for (const t of targets) t.visible = true;
    leftBeam.position.set(0, 1.5, 80);
    leftBeam.scale.set(0.001, 0.001, 0.001);
    rightBeam.position.set(0, 1.5, 80);
    rightBeam.scale.set(0.001, 0.001, 0.001);
    laserImpactGroup.position.set(0, 1.5, 79);
    laserImpactGroup.scale.setScalar(0.001);
    superSphereGroup.position.set(0, 1.5, 79);
    superSphereGroup.scale.setScalar(0.001);
    superBeamGroup.position.set(0, 1.5, 79);
    superBeamGroup.scale.set(0.001, 0.001, 0.001);
    superImpactGroup.position.set(0, 1.5, 79);
    superImpactGroup.scale.setScalar(0.001);
    impactLight.intensity = 0.01;
    const restoreTargets = () => {
      impactLight.intensity = 0;
      laserImpactGroup.scale.setScalar(1);
      superSphereGroup.scale.setScalar(1);
      superBeamGroup.scale.setScalar(1);
      superImpactGroup.scale.setScalar(1);
      for (let i = 0; i < targets.length; i++) targets[i].visible = prevVis[i];
    };
    const rAny = renderer as THREE.WebGLRenderer & {
      compileAsync?: (s: THREE.Scene, c: THREE.Camera) => Promise<unknown>;
    };
    if (typeof rAny.compileAsync === 'function') {
      void rAny
        .compileAsync(scene, camera)
        .catch(() => undefined)
        .finally(restoreTargets);
    } else {
      renderer.compile(scene, camera);
      restoreTargets();
    }
  };

  const setWebAnchor = (active: boolean, anchor: THREE.Vector3, swingSide: -1 | 1 = 1) => {
    webLine.visible = active;
    if (!active) return;
    const activeArm = swingSide < 0 ? leftArm : rightArm;
    activeArm.hand.getWorldPosition(Scratch.v1);
    const attr = webGeo.attributes.position as THREE.BufferAttribute;
    const dist = Scratch.v1.distanceTo(anchor);
    const sag = Math.min(1.5, dist * 0.022);
    for (let i = 0; i < WEB_SEGS; i++) {
      const t = i / (WEB_SEGS - 1);
      const arc = Math.sin(t * Math.PI) * sag;
      const x = THREE.MathUtils.lerp(Scratch.v1.x, anchor.x, t);
      const y = THREE.MathUtils.lerp(Scratch.v1.y, anchor.y, t) - arc;
      const z = THREE.MathUtils.lerp(Scratch.v1.z, anchor.z, t);
      attr.setXYZ(i, x, y, z);
    }
    attr.needsUpdate = true;
  };

  const triggerWarpFlash = (x: number, y: number, z: number) => {
    warpRing.position.set(x, y + 0.9 * CEL_VISUAL_SCALE, z);
    warpRing.visible = true;
    warpTimer = 0.24;
  };

  // World-space cape collision spheres. Their radii are world units, so they
  // follow Cel's visual scale or the cloth would be pushed off a half-size body.
  const bodySpheres = [
    { local: new THREE.Vector3(0, 1.35, 0.02), r: 0.34 * CEL_VISUAL_SCALE, world: new THREE.Vector3() },
    { local: new THREE.Vector3(0, 0.96, 0.02), r: 0.31 * CEL_VISUAL_SCALE, world: new THREE.Vector3() },
    { local: new THREE.Vector3(0, 0.56, 0.02), r: 0.28 * CEL_VISUAL_SCALE, world: new THREE.Vector3() },
  ];

  const capeInvMat = new THREE.Matrix4();
  const capeLocal = new THREE.Vector3();

  const updateAnimation: VillainRig['updateAnimation'] = (p) => {
    const { dt, elapsed, animState, speed, vx, vy, vz, yaw, pitch, floorY, grounded } = p;
    const smooth = 1 - Math.exp(-15 * dt);
    const swingSide = p.swingSide ?? 1;

    root.visible = !p.isFirstPerson && !p.isDriving;
    capeMesh.visible = !p.isFirstPerson && !p.isDriving;
    fpViewModel.visible = p.isFirstPerson && !p.isDriving;

    const heightAbove = Math.max(0, root.position.y - floorY);
    contactShadow.position.set(root.position.x, floorY + 0.03, root.position.z);
    const shadowScale = Math.max(0.3, 1.2 - heightAbove * 0.035) * CEL_VISUAL_SCALE;
    contactShadow.scale.setScalar(shadowScale);
    (contactShadow.material as THREE.MeshBasicMaterial).opacity =
      p.isDriving ? 0 : Math.max(0.08, 0.62 - heightAbove * 0.022);

    const isCharging = p.chargePct > 0.04 && grounded;
    if (isCharging) {
      chargeRing.visible = true;
      chargeInnerRing.visible = true;
      chargeRing.position.set(root.position.x, floorY + 0.055, root.position.z);
      chargeInnerRing.position.set(root.position.x, floorY + 0.065, root.position.z);
      const pulse = 1 + Math.sin(elapsed * (10 + p.chargePct * 14)) * 0.08;
      chargeRing.scale.setScalar((0.85 + p.chargePct * 1.45) * pulse * CEL_VISUAL_SCALE);
      chargeInnerRing.scale.setScalar((1.6 - p.chargePct * 0.75) * pulse * CEL_VISUAL_SCALE);
      chargeRing.rotation.z = elapsed * (3.5 + p.chargePct * 6);
      chargeInnerRing.rotation.z = -elapsed * 5;
      (chargeRing.material as THREE.MeshBasicMaterial).opacity = 0.35 + p.chargePct * 0.6;
      (chargeInnerRing.material as THREE.MeshBasicMaterial).opacity = 0.45 + p.chargePct * 0.55;
    } else {
      chargeRing.visible = false;
      chargeInnerRing.visible = false;
    }

    if (warpTimer > 0) {
      warpTimer = Math.max(0, warpTimer - dt);
      const u = 1 - warpTimer / 0.24;
      warpRing.scale.setScalar((0.9 + u * 1.9) * CEL_VISUAL_SCALE);
      warpRing.rotation.z += dt * 11;
      (warpRing.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.45;
      if (warpTimer <= 0) warpRing.visible = false;
    }

    parryShield.visible = p.parryActive;
    if (p.parryActive) parryShield.rotation.y += dt * 7;

    if (superAuraGroup.visible) {
      superAuraRing.rotation.y = elapsed * 1.6;
      superAuraShell.rotation.y = -elapsed * 0.9;
    }

    const healActive = Boolean(p.isHealing || animState === 'kneel_heal');
    const healQuality = p.quality ?? 'high';
    const keepLegacyWall = healQuality === 'low';
    healRingGroup.visible = healActive && !p.isDriving;
    if (healRingGroup.visible) {
      healRingGroup.position.set(root.position.x, floorY + 0.06, root.position.z);
      healOuterRing.rotation.z = elapsed * 2.4;
      healInnerRing.rotation.z = -elapsed * 3.8;
      const hPulse = 1 + Math.sin(elapsed * 7.5) * 0.08;
      healOuterRing.scale.setScalar(hPulse);
      healInnerRing.scale.setScalar(1.06 - Math.sin(elapsed * 7.5) * 0.07);
      // The old flat green cylinder "wall" survives ONLY as the explicit Low
      // preset's cheap feedback. Medium and above use healVfx instead.
      healAuraCylinder.visible = keepLegacyWall;
      if (keepLegacyWall) {
        healAuraCylinder.rotation.y = elapsed * 1.4;
        (healAuraCylinder.material as THREE.MeshBasicMaterial).opacity =
          0.16 + Math.sin(elapsed * 6.0) * 0.07;
      }
    } else {
      healAuraCylinder.visible = false;
    }
    healVfx.update({
      dt,
      elapsed,
      x: root.position.x,
      y: floorY,
      z: root.position.z,
      visible: healActive && !p.isDriving,
      quality: healQuality,
    });

    const tkTarget = p.telekinesisTarget ?? null;
    if (tkTarget && !p.isDriving) {
      tkLine.visible = true;
      tkHalo.visible = true;
      tkHalo.position.copy(tkTarget);
      tkHalo.rotation.set(elapsed * 2.2, elapsed * 3.1, elapsed * 1.4);
      const haloPulse = 1 + Math.sin(elapsed * 9) * 0.12;
      tkHalo.scale.setScalar(haloPulse);
      const ox = root.position.x + Math.sin(yaw) * 0.65;
      const oy = root.position.y + 1.32 * CEL_VISUAL_SCALE;
      const oz = root.position.z + Math.cos(yaw) * 0.65;
      for (let i = 0; i < TK_SEGS; i++) {
        const u = i / (TK_SEGS - 1);
        const arc = Math.sin(u * Math.PI) * 0.55;
        const wave = Math.sin(elapsed * 14 + u * 8) * 0.14 * Math.sin(u * Math.PI);
        tkPositions[i * 3] = ox + (tkTarget.x - ox) * u + wave;
        tkPositions[i * 3 + 1] = oy + (tkTarget.y - oy) * u + arc;
        tkPositions[i * 3 + 2] = oz + (tkTarget.z - oz) * u - wave;
      }
      (tkGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else {
      tkLine.visible = false;
      tkHalo.visible = false;
    }

    if (darkCelState) {
      darkAuraGroup.visible = !p.isFirstPerson && !p.isDriving;
      darkCrown.rotation.z = elapsed * 2.2;
      darkCrown.position.y = 1.94 + Math.sin(elapsed * 3.2) * 0.035;
      darkOrbit1.rotation.set(0.65 + Math.sin(elapsed * 1.5) * 0.2, elapsed * 2.4, 0.35);
      darkOrbit2.rotation.set(-0.72, -elapsed * 1.9, 0.8 + Math.cos(elapsed * 1.3) * 0.2);
      const pulse = 1 + Math.sin(elapsed * 5.2) * 0.12;
      darkCoreGlow.scale.setScalar(pulse);
    }
    if (shadowCelState) {
      shadowAuraGroup.visible = !p.isFirstPerson && !p.isDriving;
      shadowArc1.rotation.z = elapsed * 1.35;
      shadowArc2.rotation.z = -elapsed * 1.1;
      shadowRing.rotation.z = elapsed * 0.85;
      for (let i = 0; i < shadowShards.length; i++) {
        const a = elapsed * 1.7 + (i / shadowShards.length) * Math.PI * 2;
        shadowShards[i].position.set(
          Math.cos(a) * 0.5,
          1.74 + Math.sin(elapsed * 2.1 + i * 1.4) * 0.16,
          Math.sin(a) * 0.5,
        );
        shadowShards[i].rotation.set(elapsed * 1.2 + i, elapsed * 1.9, 0);
      }
    }
    if (celestialCelState) {
      celestialAuraGroup.visible = !p.isFirstPerson && !p.isDriving;
      // Horizontal 3D "O" halo around the head (never through the face).
      celestialHaloGroup.rotation.z = elapsed * 0.55;
      celestialHaloGroup.rotation.x = Math.PI * 0.5 + Math.sin(elapsed * 0.8) * 0.05;
      celestialHaloBlue.rotation.z = -elapsed * 0.42;
      celestialHaloPurple.rotation.z = elapsed * 0.31;
      celestialHaloGroup.scale.setScalar(1 + Math.sin(elapsed * 1.9) * 0.045);
      celestialHaloGlow.scale.setScalar(1.46 + Math.sin(elapsed * 2.3) * 0.08);
      (celestialHaloGlow.material as THREE.SpriteMaterial).opacity = 0.4 + Math.sin(elapsed * 2.3) * 0.09;

      // Feathered angel wings replace the old thin ribbon/membrane silhouette.
      celestialRibbonL.visible = false;
      celestialRibbonR.visible = false;

      // Orbiting white-gold star motes
      for (let i = 0; i < celestialMotes.length; i++) {
        const a = elapsed * (1.15 + i * 0.05) + (i / celestialMotes.length) * Math.PI * 2;
        const radius = 0.56 + Math.sin(elapsed * 1.7 + i * 1.1) * 0.1;
        const mote = celestialMotes[i];
        mote.position.set(
          Math.cos(a) * radius,
          1.28 + Math.sin(a * 0.9 + i * 0.8) * 0.55,
          Math.sin(a) * radius,
        );
        mote.rotation.set(elapsed * 1.6 + i, elapsed * 2.1 + i * 0.6, a * 0.7);
        mote.scale.setScalar(0.85 + Math.sin(elapsed * 3.1 + i) * 0.2);
      }

      // Galaxy veil shimmer + sun-core heartbeat
      celestialGalaxy.rotation.y = Math.sin(elapsed * 0.4) * 0.08;
      (celestialGalaxy.material as THREE.MeshBasicMaterial).opacity =
        0.48 + Math.sin(elapsed * 1.5) * 0.07;
      const corePulse = 1 + Math.sin(elapsed * 4.2) * 0.13;
      celestialCoreGlow.scale.setScalar(0.6 * corePulse);
      (celestialCoreGlow.material as THREE.SpriteMaterial).opacity =
        0.68 + Math.sin(elapsed * 4.2) * 0.16;

      // --- Glowing fists: gentle pulse, huge flare on every punch ------------
      const punchGlow =
        p.meleeTimer > 0 ? Math.sin(Math.min(1, p.meleeTimer * 4.5) * Math.PI) : 0;
      const fistPulse = 0.92 + Math.sin(elapsed * 5.4) * 0.09 + punchGlow * 0.55;
      const fxVisible = !p.isFirstPerson && !p.isDriving;
      celestialFistGlowL.group.visible = fxVisible;
      celestialFistGlowR.group.visible = fxVisible;
      celestialFistGlowL.group.scale.setScalar(fistPulse);
      celestialFistGlowR.group.scale.setScalar(fistPulse);
      celestialFistRingMat.opacity = 0.7 + Math.sin(elapsed * 5.4) * 0.12 + punchGlow * 0.3;
      celestialFistGlowMat.opacity = 0.62 + Math.sin(elapsed * 5.4 + 0.7) * 0.1 + punchGlow * 0.35;

      // --- Angel wings: folded on the ground, spread + slow flap in flight ---
      const wingsSpread =
        !grounded ||
        speed > 1.4 ||
        p.isGliding ||
        animState === 'fly_hover' ||
        animState === 'fly_cruise' ||
        animState === 'fly_boost' ||
        animState === 'glide';
      celestialWingOpen +=
        ((wingsSpread ? 1 : 0) - celestialWingOpen) * (1 - Math.exp(-4.5 * dt));
      const wingFlap = Math.sin(elapsed * 2.6) * (0.05 + 0.11 * celestialWingOpen);
      const wingZ =
        THREE.MathUtils.lerp(-1.02, 0.06, celestialWingOpen) + wingFlap * celestialWingOpen;
      const wingY = THREE.MathUtils.lerp(1.16, -0.08, celestialWingOpen);
      celestialWingL.visible = fxVisible;
      celestialWingR.visible = fxVisible;
      celestialWingR.rotation.set(0, wingY, wingZ);
      celestialWingL.rotation.set(0, -wingY, -wingZ);

      // --- Throne idle: wait -> summon -> sit -> hold ------------------------
      const canThrone =
        grounded &&
        speed < 0.35 &&
        p.chargePct < 0.05 &&
        !p.isFirstPerson &&
        !p.isDriving &&
        (animState === 'idle' ||
          animState === 'idle_rotate_left' ||
          animState === 'idle_rotate_right');
      let dismissStarted = false;
      if (thronePhase === 'idle') {
        if (canThrone) {
          celestialIdleTime += dt;
          if (celestialIdleTime >= celestialIdleDelay) {
            // Summon: first lightning bolt + briefly shaken body
            thronePhase = 'summon';
            thronePhaseTime = 0;
            celestialIdleTime = 0;
            throneBoltTime = 0.34;
            throneJitter = 0.055;
            throneImpactPending = 1;
          }
        } else {
          celestialIdleTime = 0;
        }
      } else {
        thronePhaseTime += dt;
        if (thronePhase === 'summon') {
          if (!canThrone && thronePhaseTime > 0.45) {
            thronePhase = 'dismiss';
            thronePhaseTime = 0;
            dismissStarted = true;
          } else if (thronePhaseTime >= THRONE_SUMMON_TIME) {
            thronePhase = 'sit';
            thronePhaseTime = 0;
          }
        } else if (thronePhase === 'sit' && !canThrone) {
          thronePhase = 'dismiss';
          thronePhaseTime = 0;
          dismissStarted = true;
        }
      }
      if (dismissStarted) {
        // Second bolt shatters the throne into embers as she stands back up.
        throneBoltTime = 0.34;
        throneJitter = 0.06;
        throneSparkTime = 0.85;
        throneImpactPending = 1;
        for (let i = 0; i < celestialSparks.length; i++) {
          const a = (i / celestialSparks.length) * Math.PI * 2;
          const spark = celestialSparks[i];
          spark.visible = fxVisible;
          spark.scale.setScalar(1);
          spark.position.set(
            Math.cos(a) * 0.24,
            0.6 + (i % 4) * 0.2,
            -0.24 + Math.sin(a) * 0.24,
          );
          celestialSparkVel[i].set(
            Math.cos(a) * (0.9 + (i % 3) * 0.35),
            1.5 + (i % 5) * 0.28,
            Math.sin(a) * (0.9 + (i % 2) * 0.4),
          );
        }
      }
      if (thronePhase === 'dismiss' && thronePhaseTime >= THRONE_DISMISS_TIME) {
        thronePhase = 'idle';
        thronePhaseTime = 0;
        celestialIdleTime = 0;
        celestialIdleDelay =
          CELESTIAL_IDLE_MIN + Math.random() * (CELESTIAL_IDLE_MAX - CELESTIAL_IDLE_MIN);
        celestialThroneGroup.visible = false;
      }

      // Seated pose blend (0 = standing .. 1 = seated), consumed by the pose pass.
      const poseTarget =
        thronePhase === 'sit'
          ? 1
          : thronePhase === 'summon'
            ? THREE.MathUtils.clamp((thronePhaseTime - 0.35) / 0.7, 0, 1)
            : thronePhase === 'dismiss'
              ? THREE.MathUtils.clamp(1 - (thronePhaseTime - 0.12) / 0.6, 0, 1)
              : 0;
      thronePose += (poseTarget - thronePose) * (1 - Math.exp(-9 * dt));

      // Throne rise / shatter transform
      let throneScale = 1;
      let throneLift = 0;
      let throneSpin = 0;
      if (thronePhase === 'summon') {
        const a = THREE.MathUtils.clamp((thronePhaseTime - 0.16) / 0.6, 0, 1);
        const ease = a * a * (3 - 2 * a);
        throneScale = 0.72 + 0.28 * ease;
        throneLift = -0.36 * (1 - ease);
      } else if (thronePhase === 'dismiss') {
        const a = THREE.MathUtils.clamp((thronePhaseTime - 0.18) / 0.5, 0, 1);
        throneScale = Math.max(0.001, 1 - a);
        throneLift = -0.08 * a;
        throneSpin = a * 1.6;
      }
      celestialThroneGroup.scale.setScalar(throneScale);
      celestialThroneGroup.position.set(0, throneLift, 0);
      celestialThroneGroup.rotation.set(0, throneSpin, 0);
      celestialThroneGroup.visible =
        fxVisible &&
        (thronePhase === 'summon' ||
          thronePhase === 'sit' ||
          (thronePhase === 'dismiss' && thronePhaseTime < 0.78));

      // Lightning bolt + HDR bloom flash
      if (throneBoltTime > 0) {
        throneBoltTime = Math.max(0, throneBoltTime - dt);
        const k = throneBoltTime / 0.34;
        celestialBoltGroup.visible = fxVisible;
        (celestialBoltFlash.material as THREE.SpriteMaterial).opacity = k * k;
        celestialBoltFlash.scale.setScalar(3.4 + (1 - k) * 3.0);
        (celestialBoltLine.material as THREE.LineBasicMaterial).opacity = k;
      } else {
        celestialBoltGroup.visible = false;
      }

      // Throne shatter sparks
      if (throneSparkTime > 0) {
        throneSparkTime = Math.max(0, throneSparkTime - dt);
        const life = throneSparkTime / 0.85;
        for (let i = 0; i < celestialSparks.length; i++) {
          const spark = celestialSparks[i];
          const vel = celestialSparkVel[i];
          vel.y -= 5.4 * dt;
          spark.position.addScaledVector(vel, dt);
          spark.rotation.x += dt * 6;
          spark.rotation.y += dt * 4;
          spark.scale.setScalar(Math.max(0.001, life));
          spark.visible = life > 0.02 && fxVisible;
        }
      }

      // Screen-shake-like body jitter (visual only — root/world pos untouched)
      throneJitter *= Math.exp(-10 * dt);
      if (throneJitter < 0.0004) throneJitter = 0;
      bodyTilt.position.set(
        Math.sin(elapsed * 61) * throneJitter,
        Math.sin(elapsed * 83) * throneJitter * 0.6,
        Math.cos(elapsed * 47) * throneJitter * 0.5,
      );

      // Holding the pose dims the aura to a low-key glow.
      if (thronePose > 0.01) {
        (celestialHaloGlow.material as THREE.SpriteMaterial).opacity *= 1 - 0.35 * thronePose;
        (celestialCoreGlow.material as THREE.SpriteMaterial).opacity *= 1 - 0.3 * thronePose;
      }
    }

    if (grounded && speed > 0.4) {
      gaitPhase += dt * Math.min(18, speed * 0.95);
    }

    // Verified right-hand rule around +Z:
    // - Hanging arm (0,-1,0) rotated by Rz(rz) moves to (+sin(rz), -cos(rz), 0):
    //   * leftArm  (at -X) -> NEGATIVE lShoulderZ abducts OUTWARD away from torso!
    //   * rightArm (at +X) -> POSITIVE rShoulderZ abducts OUTWARD away from torso!
    // - Overhead raised arm (rx ~ -2.1 -> y1 > 0) rotated by Rz(rz) moves to (-y1*sin(rz), ...):
    //   * leftArm  (at -X) -> POSITIVE lShoulderZ abducts OUTWARD away from head!
    //   * rightArm (at +X) -> NEGATIVE rShoulderZ abducts OUTWARD away from head!
    let targetPelvisY = 0.96;
    let targetTiltX = 0;
    let targetTiltZ = 0;
    let lShoulderX = 0, lShoulderZ = -0.24;
    let rShoulderX = 0, rShoulderZ = 0.24;
    let lElbowX = -0.22, rElbowX = -0.22;
    let lHipX = 0, rHipX = 0;
    let lKneeX = 0.06, rKneeX = 0.06;
    let headPitch = 0;

    const isFlyingState = animState === 'fly_hover' || animState === 'fly_cruise' || animState === 'fly_boost';
    // Only show sleek boot plasma jets during active propulsion/boost/launch-kick (NEVER stiff cones on idle hover!)
    const showJets =
      animState === 'fly_boost' ||
      animState === 'fly_cruise' ||
      animState === 'jump_launch' ||
      animState === 'melee_launch_kick' ||
      animState === 'melee_dropkick';
    leftLeg.flame.visible = showJets;
    rightLeg.flame.visible = showJets;
    if (showJets) {
      const fScale =
        animState === 'fly_boost' || animState === 'melee_launch_kick'
          ? 1.45 + Math.sin(elapsed * 40) * 0.22
          : 0.78 + Math.sin(elapsed * 28) * 0.14;
      leftLeg.flame.scale.set(0.85, fScale, 0.85);
      rightLeg.flame.scale.set(0.85, fScale, 0.85);
    }

    // Sleek wingtip vapor trails + pulsing slipstream rings aligned cleanly along world flight velocity!
    const fastFlight = isFlyingState && !p.isFirstPerson && (p.speed > 20 || p.isSonicBoom);
    slipstreamGroup.visible = fastFlight;
    if (fastFlight) {
      const velLen = Math.hypot(vx, vy, vz);
      const dirX = velLen > 0.5 ? vx / velLen : Math.sin(yaw);
      const dirY = velLen > 0.5 ? vy / velLen : 0;
      const dirZ = velLen > 0.5 ? vz / velLen : Math.cos(yaw);
      slipstreamGroup.position.set(
        root.position.x,
        root.position.y + 1.05 * CEL_VISUAL_SCALE,
        root.position.z,
      );
      Scratch.v1.set(
        slipstreamGroup.position.x + dirX * 10,
        slipstreamGroup.position.y + dirY * 10,
        slipstreamGroup.position.z + dirZ * 10,
      );
      slipstreamGroup.lookAt(Scratch.v1);

      const intensity = p.isSonicBoom ? 1.0 : Math.min(0.7, (p.speed - 20) / 38);
      contrailMat.opacity = 0.08 + intensity * 0.14;
      contrailL.scale.z = 0.65 + intensity * 1.15;
      contrailR.scale.z = 0.65 + intensity * 1.15;
      contrailBootL.scale.z = 0.5 + intensity * 0.9;
      contrailBootR.scale.z = 0.5 + intensity * 0.9;
      slipRingMat.opacity = p.isSonicBoom ? 0.22 : intensity * 0.11;
      for (let i = 0; i < slipRings.length; i++) {
        const ring = slipRings[i];
        const phase = (elapsed * 3.8 + i * 0.33) % 1;
        ring.position.z = -0.35 - phase * 3.4;
        const sc = 0.62 + phase * (p.isSonicBoom ? 1.35 : 0.85);
        ring.scale.setScalar(sc);
        ring.visible = p.isSonicBoom || i === 0;
      }
    }

    // Feathered angel wings own the silhouette in the Celestial form, so the
    // old translucent glide membranes stay hidden there.
    leftWing.visible = p.isGliding && !celestialCelState;
    rightWing.visible = p.isGliding && !celestialCelState;

    if (animState === 'fallen') {
      // Dramatic GTA-style collapse pose
      targetPelvisY = 0.32;
      targetTiltX = 1.48;
      targetTiltZ = 0.28;
      lShoulderX = -0.6;
      rShoulderX = 0.45;
      lShoulderZ = -0.95;
      rShoulderZ = 0.82;
      lElbowX = -0.45;
      rElbowX = -0.35;
      lHipX = 0.22;
      rHipX = -0.32;
      lKneeX = 0.48;
      rKneeX = 0.65;
    } else if (animState === 'car_eject') {
      // High-G dramatic explosion ejection tumble & flail pose before slamming down!
      targetPelvisY = 0.88;
      targetTiltX = elapsed * 14.0;
      targetTiltZ = Math.sin(elapsed * 9.5) * 0.92;
      lShoulderX = -1.65 + Math.sin(elapsed * 22) * 0.45;
      rShoulderX = -1.25 - Math.cos(elapsed * 20) * 0.45;
      lShoulderZ = -1.15;
      rShoulderZ = 1.15;
      lElbowX = -0.35;
      rElbowX = -0.45;
      lHipX = -0.85 + Math.sin(elapsed * 18) * 0.35;
      rHipX = 0.45 - Math.cos(elapsed * 18) * 0.35;
      lKneeX = 1.1;
      rKneeX = 0.8;
    } else if (animState === 'kneel_heal') {
      // Vulnerable kneeling meditation pose absorbing emerald healing energy
      const pulse = Math.sin(elapsed * 4.5) * 0.03;
      targetPelvisY = 0.56 + pulse * 0.4;
      targetTiltX = 0.22;
      targetTiltZ = 0;
      lHipX = -1.18;
      lKneeX = 1.85;
      rHipX = -0.32;
      rKneeX = 1.65;
      lShoulderX = -0.88 + pulse;
      rShoulderX = -0.88 + pulse;
      lShoulderZ = 0.24;
      rShoulderZ = -0.24;
      lElbowX = -1.12;
      rElbowX = -1.12;
      headPitch = 0.32;
    } else if (animState === 'telekinesis') {
      // Dominant Dark Cel dual-palm psychic hold stance
      const hum = Math.sin(elapsed * 12) * 0.04;
      targetPelvisY = 0.98 + Math.sin(elapsed * 3.4) * 0.04;
      targetTiltX = -0.1;
      lShoulderX = -1.52 + hum;
      rShoulderX = -1.52 - hum;
      lShoulderZ = -0.22;
      rShoulderZ = 0.22;
      lElbowX = -0.22;
      rElbowX = -0.22;
      lHipX = -0.18;
      rHipX = 0.14;
      lKneeX = 0.24;
      rKneeX = 0.18;
    } else if (animState === 'super_laser_charge') {
      // Iconic Kamehameha cupped-hand hip charge stance!
      const tremble = Math.sin(elapsed * 38) * 0.04;
      targetPelvisY = 0.82;
      targetTiltX = 0.24;
      targetTiltZ = -0.26;
      lShoulderX = -0.95 + tremble;
      rShoulderX = -0.78 - tremble;
      lShoulderZ = 0.36;
      rShoulderZ = -0.48;
      lElbowX = -1.25;
      rElbowX = -1.35;
      lHipX = -0.52;
      rHipX = 0.32;
      lKneeX = 0.82;
      rKneeX = 0.45;
    } else if (animState === 'super_laser_fire') {
      // Full double-palm Kamehameha release!
      const recoil = Math.sin(elapsed * 34) * 0.05;
      targetPelvisY = 0.86;
      targetTiltX = -0.14 + recoil;
      lShoulderX = -1.58;
      rShoulderX = -1.58;
      lShoulderZ = 0.24;
      rShoulderZ = -0.24;
      lElbowX = -0.1;
      rElbowX = -0.1;
      lHipX = -0.42;
      rHipX = 0.38;
      lKneeX = 0.62;
      rKneeX = 0.36;
      headPitch = -0.12;
    } else if (animState === 'fly_boost' || animState === 'fly_cruise') {
      // Dynamic Superman/Celestial flight aligned cleanly with ascent/descent & banking into turns
      const horizSpeed = Math.max(1, Math.hypot(vx, vz));
      const climbAngle = THREE.MathUtils.clamp(Math.atan2(vy, horizSpeed), -0.68, 0.68);
      const flutter = Math.sin(elapsed * 9.5) * 0.045;
      const forwardX = Math.sin(yaw);
      const forwardZ = Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const lateralVel = vx * rightX + vz * rightZ;
      const bank = THREE.MathUtils.clamp(-lateralVel * 0.014, -0.45, 0.45);
      const forwardSign = vx * forwardX + vz * forwardZ >= -1 ? 1 : -1;

      targetTiltX = (animState === 'fly_boost' ? 1.24 : 0.96) - climbAngle * 0.62 * forwardSign;
      targetTiltZ = bank;
      targetPelvisY = 0.96 + Math.sin(elapsed * 5.2) * 0.03;
      headPitch = THREE.MathUtils.clamp(-targetTiltX * 0.72, -1.02, 0.4);
      rShoulderX = -2.82 + flutter;
      rShoulderZ = -0.16;
      rElbowX = -0.1;
      lShoulderX = animState === 'fly_boost' ? -2.72 - flutter : 0.42 + Math.sin(elapsed * 6) * 0.08;
      lShoulderZ = animState === 'fly_boost' ? 0.16 : -0.34;
      lElbowX = animState === 'fly_boost' ? -0.1 : -0.42;
      lHipX = 0.16 + Math.sin(elapsed * 6.4) * 0.07;
      rHipX = -0.12 - Math.sin(elapsed * 6.4) * 0.07;
      lKneeX = 0.24 + Math.cos(elapsed * 6.4) * 0.08;
      rKneeX = 0.12;
    } else if (animState === 'fly_hover') {
      // Expressive levitating hover: buoyant bob, subtle breathing arm sweep, relaxed staggered legs
      const breathe = Math.sin(elapsed * 2.6);
      const sway = Math.cos(elapsed * 1.9);
      targetTiltX = 0.06 + breathe * 0.03;
      targetTiltZ = sway * 0.05;
      targetPelvisY = 0.96 + breathe * 0.055;
      lShoulderZ = -0.38 - breathe * 0.06;
      rShoulderZ = 0.38 + breathe * 0.06;
      lShoulderX = 0.14 + sway * 0.08;
      rShoulderX = 0.14 - sway * 0.08;
      lElbowX = -0.3 + breathe * 0.06;
      rElbowX = -0.3 - breathe * 0.06;
      lHipX = -0.22 + breathe * 0.07;
      rHipX = 0.12 - breathe * 0.05;
      lKneeX = 0.46 + breathe * 0.1;
      rKneeX = 0.16 + sway * 0.06;
    } else if (animState === 'glide') {
      const glideSway = Math.sin(elapsed * 4.5) * 0.06;
      targetTiltX = 1.08;
      targetTiltZ = glideSway;
      headPitch = -0.75;
      lShoulderZ = -1.28;
      rShoulderZ = 1.28;
      lShoulderX = -0.22 + glideSway;
      rShoulderX = -0.22 - glideSway;
      lHipX = 0.15;
      rHipX = -0.08;
      lKneeX = 0.28;
      rKneeX = 0.14;
    } else if (animState === 'swing') {
      // Dynamic Spider-Man 2 pendulum pose: active arm reaches cleanly UP & OUTWARD outside head/cape
      // AND counterbalance arm flares wide outward so BOTH bright Pearl-White hands are 100% visible!
      targetTiltX = 0.22;
      targetTiltZ = -swingSide * 0.14;
      if (swingSide >= 0) {
        // rightArm (+X side) reaches UP & OUTWARD (+X) toward anchor; leftArm (-X side) flares outward (-X)
        rShoulderX = -2.18;
        rShoulderZ = -0.72;
        rElbowX = -0.14;
        lShoulderX = 0.15;
        lShoulderZ = -0.82;
        lElbowX = -0.42;
      } else {
        // leftArm (-X side) reaches UP & OUTWARD (-X) toward anchor; rightArm (+X side) flares outward (+X)
        lShoulderX = -2.18;
        lShoulderZ = 0.72;
        lElbowX = -0.14;
        rShoulderX = 0.15;
        rShoulderZ = 0.82;
        rElbowX = -0.42;
      }
      lHipX = -0.58;
      lKneeX = 0.95;
      rHipX = 0.22;
      rKneeX = 0.36;
    } else if (animState === 'wall_run') {
      targetTiltX = 0.32;
      const s = Math.sin(elapsed * 14);
      lHipX = s * 0.75;
      rHipX = -s * 0.75;
      lShoulderX = -s * 0.7;
      rShoulderX = s * 0.7;
      lShoulderZ = -0.26;
      rShoulderZ = 0.26;
    } else if (
      animState === 'melee_1' ||
      animState === 'melee_2' ||
      animState === 'melee_3' ||
      animState === 'melee_4_slam' ||
      animState === 'melee_dropkick' ||
      animState === 'melee_uppercut' ||
      animState === 'melee_launch_kick' ||
      animState === 'melee_charge'
    ) {
      const punch = Math.sin(Math.min(1, p.meleeTimer * 4.5) * Math.PI);
      if (animState === 'melee_dropkick') {
        // Dynamic mid-air twin-boot flying dropkick!
        targetTiltX = -0.96;
        targetPelvisY = 0.92;
        lHipX = -1.48;
        rHipX = -1.36;
        lKneeX = 0.08;
        rKneeX = 0.12;
        lShoulderX = 0.45;
        rShoulderX = 0.45;
        lShoulderZ = -1.05;
        rShoulderZ = 1.05;
        headPitch = 0.65;
      } else if (animState === 'melee_launch_kick') {
        // Prototype 2 supersonic homing missile kick!
        targetTiltX = -1.16;
        targetTiltZ = 0.18;
        rHipX = -1.55;
        rKneeX = 0.06;
        lHipX = -0.68;
        lKneeX = 1.45;
        lShoulderX = 0.52;
        rShoulderX = -0.35;
        lShoulderZ = -0.92;
        rShoulderZ = 0.88;
        headPitch = 0.75;
      } else if (animState === 'melee_uppercut') {
        // Blazing skyward rising uppercut!
        targetTiltX = -0.24;
        targetTiltZ = -0.18;
        rShoulderX = -2.95;
        rShoulderZ = -0.15;
        rElbowX = -0.12;
        lShoulderX = 0.55;
        lShoulderZ = -0.45;
        lElbowX = -1.25;
        rHipX = -0.62;
        rKneeX = 1.1;
        lHipX = 0.25;
        lKneeX = 0.2;
      } else if (animState === 'melee_4_slam') {
        // 4-hit combo finisher: leap high with both fists raised, then crash both fists down!
        const rising = p.meleeTimer > 0.26;
        if (rising) {
          targetTiltX = -0.18;
          lShoulderX = -2.85;
          rShoulderX = -2.85;
          lShoulderZ = 0.22;
          rShoulderZ = -0.22;
          lElbowX = -0.35;
          rElbowX = -0.35;
          lHipX = -0.58;
          rHipX = -0.48;
          lKneeX = 1.05;
          rKneeX = 0.95;
        } else {
          targetTiltX = 0.72;
          targetPelvisY = 0.74;
          lShoulderX = -1.22;
          rShoulderX = -1.22;
          lShoulderZ = -0.18;
          rShoulderZ = 0.18;
          lElbowX = -0.18;
          rElbowX = -0.18;
          lHipX = -0.68;
          rHipX = -0.42;
          lKneeX = 1.1;
          rKneeX = 0.88;
        }
      } else if (animState === 'melee_charge') {
        // Coiled bio-kinetic launch-kick charge stance!
        targetPelvisY = 0.74;
        targetTiltX = 0.34;
        lShoulderX = 0.65;
        rShoulderX = 0.65;
        lShoulderZ = -0.68;
        rShoulderZ = 0.68;
        lElbowX = -1.1;
        rElbowX = -1.1;
        lHipX = -0.68;
        rHipX = -0.48;
        lKneeX = 1.12;
        rKneeX = 0.92;
      } else {
        targetTiltX = 0.26 * punch;
        lShoulderZ = -0.24;
        rShoulderZ = 0.24;
        if (animState === 'melee_1') {
          rShoulderX = -1.75 * punch;
          rElbowX = -0.35;
        } else if (animState === 'melee_2') {
          lShoulderX = -1.85 * punch;
          lElbowX = -0.3;
        } else {
          rShoulderX = -2.1 * punch;
          lShoulderX = -2.1 * punch;
        }
      }
    } else if (animState === 'devastator') {
      targetTiltX = -0.2;
      lShoulderZ = -1.25;
      rShoulderZ = 1.25;
      lShoulderX = -0.65;
      rShoulderX = -0.65;
    } else if (animState === 'panic_cower') {
      // Mid-air panic tremble & curled defensive posture as darkness consumes Cel
      const shake = Math.sin(elapsed * 42) * 0.09;
      targetPelvisY = 0.88 + Math.sin(elapsed * 5) * 0.04;
      targetTiltX = 0.42 + shake * 0.5;
      targetTiltZ = Math.cos(elapsed * 31) * 0.08;
      headPitch = -0.35 + shake;
      headGroup.rotation.y = Math.sin(elapsed * 7.5) * 0.34;
      lShoulderX = -1.65;
      rShoulderX = -1.72;
      lShoulderZ = 0.42;
      rShoulderZ = -0.42;
      lElbowX = -1.78;
      rElbowX = -1.78;
      lHipX = -1.12;
      rHipX = -0.96;
      lKneeX = 1.68;
      rKneeX = 1.54;
    } else if (animState === 'roll') {
      // Full tucked combat dodge roll!
      targetPelvisY = 0.68;
      targetTiltX = ((elapsed * 16) % (Math.PI * 2));
      lHipX = -1.05;
      rHipX = -1.05;
      lKneeX = 1.65;
      rKneeX = 1.65;
      lShoulderX = -1.1;
      rShoulderX = -1.1;
      lElbowX = -1.2;
      rElbowX = -1.2;
    } else if (animState === 'land') {
      // Dynamic superhero landing shock-absorption squat
      targetPelvisY = 0.64;
      targetTiltX = 0.44;
      lHipX = -0.95;
      rHipX = -0.45;
      lKneeX = 1.42;
      rKneeX = 0.92;
      rShoulderX = -0.95;
      rShoulderZ = 0.32;
      lShoulderX = 0.58;
      lShoulderZ = -0.78;
      lElbowX = -0.4;
      rElbowX = -0.25;
    } else if (!grounded) {
      // Distinct, lively airborne animations: ascending jump, mid-air hang/fall, and terminal skydiving drop!
      const windWave = Math.sin(elapsed * 11.5);
      const windWave2 = Math.cos(elapsed * 9.2);
      if (animState === 'jump_launch' || vy > 5.5) {
        // Ascending superhero leap: one knee driven high, arms sweeping up/out
        targetTiltX = -0.14;
        lHipX = -0.82;
        lKneeX = 1.24;
        rHipX = 0.28;
        rKneeX = 0.22;
        lShoulderX = -1.45;
        rShoulderX = -0.65;
        lShoulderZ = -0.58;
        rShoulderZ = 0.72;
        lElbowX = -0.35;
        rElbowX = -0.55;
      } else if (animState === 'jump_fall_fast' || vy < -22) {
        // High-speed terminal skydiver/meteor freefall: arched torso, arms swept back in rushing wind, legs cycling
        targetTiltX = 0.56 + windWave2 * 0.06;
        targetTiltZ = windWave * 0.08;
        headPitch = -0.38;
        lShoulderX = 0.72 + windWave * 0.14;
        rShoulderX = 0.72 - windWave * 0.14;
        lShoulderZ = -0.92;
        rShoulderZ = 0.92;
        lElbowX = -0.68;
        rElbowX = -0.68;
        lHipX = -0.32 + windWave * 0.18;
        rHipX = -0.18 - windWave * 0.18;
        lKneeX = 1.05 + windWave2 * 0.16;
        rKneeX = 0.85 - windWave2 * 0.16;
      } else {
        // Expressive airborne fall / apex float: balancing arms + wind-buffeted kick posture
        targetTiltX = THREE.MathUtils.clamp(-vy * 0.015, -0.24, 0.34);
        targetTiltZ = windWave2 * 0.05;
        lHipX = -0.48 + windWave * 0.16;
        lKneeX = 0.88 + windWave2 * 0.12;
        rHipX = 0.22 - windWave * 0.14;
        rKneeX = 0.42 - windWave2 * 0.1;
        lShoulderZ = -0.76 - windWave * 0.12;
        rShoulderZ = 0.76 + windWave * 0.12;
        lShoulderX = -0.38 + windWave2 * 0.18;
        rShoulderX = -0.38 - windWave2 * 0.18;
        lElbowX = -0.52;
        rElbowX = -0.52;
      }
    } else if (speed > 0.6) {
      const stride = Math.sin(gaitPhase);
      const isRun = speed > 8.5;
      const amp = isRun ? 0.88 : 0.48;
      targetTiltX = isRun ? 0.2 : 0.07;
      lHipX = stride * amp;
      rHipX = -stride * amp;
      lKneeX = Math.max(0.05, -stride * amp * 1.05);
      rKneeX = Math.max(0.05, stride * amp * 1.05);
      lShoulderX = -stride * amp * 0.82;
      rShoulderX = stride * amp * 0.82;
      lShoulderZ = -0.24;
      rShoulderZ = 0.24;
      lElbowX = isRun ? -0.92 : -0.3;
      rElbowX = isRun ? -0.92 : -0.3;
      targetPelvisY = 0.96 + Math.abs(Math.cos(gaitPhase)) * (isRun ? 0.048 : 0.022);
    } else {
      // Chill heroic idle stance — arms clearly silhouetted outside sleek cape!
      targetPelvisY = 0.96 + Math.sin(elapsed * 2.0) * 0.014;
      lShoulderZ = -0.26;
      rShoulderZ = 0.26;
      lElbowX = -0.24;
      rElbowX = -0.24;
    }

    // Prototype 2 Coiled Crouch-Charge blend (arms flared clearly out!)
    if (isCharging) {
      const c = p.chargePct;
      targetPelvisY -= c * 0.27;
      targetTiltX += c * 0.36;
      lHipX = lHipX * (1 - c * 0.55) - c * 0.72;
      rHipX = rHipX * (1 - c * 0.55) - c * 0.58;
      lKneeX = Math.max(lKneeX, c * 1.15);
      rKneeX = Math.max(rKneeX, c * 1.05);
      lShoulderX = lShoulderX * (1 - c * 0.6) + c * 0.45;
      rShoulderX = rShoulderX * (1 - c * 0.6) + c * 0.45;
      lShoulderZ = Math.min(lShoulderZ, -0.38 - c * 0.32);
      rShoulderZ = Math.max(rShoulderZ, 0.38 + c * 0.32);
      lElbowX = -0.78;
      rElbowX = -0.78;
    }

    if (p.laserActive) {
      headPitch = THREE.MathUtils.clamp(-pitch * 0.85 - targetTiltX * 0.75, -1.1, 0.85);
      if (grounded && speed < 1.5 && !isCharging) {
        lShoulderZ = -0.44;
        rShoulderZ = 0.44;
        targetTiltX = -0.08;
      }
    }

    // --- Celestial throne pose: sit, cross legs, head on her RIGHT fist ------
    if (celestialCelState && thronePose > 0.001) {
      const w = thronePose;
      const inv = 1 - w;
      const breathe = Math.sin(elapsed * 1.3) * 0.012;
      targetPelvisY = targetPelvisY * inv + (0.63 + breathe) * w;
      targetTiltX = targetTiltX * inv + 0.04 * w;
      targetTiltZ = targetTiltZ * inv + 0.03 * w;
      headPitch = headPitch * inv + (0.18 + Math.sin(elapsed * 1.7) * 0.015) * w;
      // Left arm drapes along the armrest; right elbow plants on it with the
      // fist at her temple so her head can rest against the right arm.
      lShoulderX = lShoulderX * inv - 0.6 * w;
      lShoulderZ = lShoulderZ * inv - 0.4 * w;
      lElbowX = lElbowX * inv - 0.7 * w;
      rShoulderX = rShoulderX * inv - 0.45 * w;
      rShoulderZ = rShoulderZ * inv + 0.66 * w;
      rElbowX = rElbowX * inv - 1.85 * w;
      // Crossed legs: right shin tucked, left ankle laid over the right knee.
      lHipX = lHipX * inv - 1.34 * w;
      rHipX = rHipX * inv - 1.12 * w;
      lKneeX = lKneeX * inv + 0.55 * w;
      rKneeX = rKneeX * inv + 1.45 * w;
    }
    // Crossed-thigh spread + head tilt are throne-only channels.
    const thighCross = celestialCelState ? thronePose : 0;
    leftLeg.hip.rotation.z += (0.34 * thighCross - leftLeg.hip.rotation.z) * smooth;
    rightLeg.hip.rotation.z += (-0.22 * thighCross - rightLeg.hip.rotation.z) * smooth;
    headGroup.rotation.z += (-0.2 * thighCross - headGroup.rotation.z) * smooth;

    root.rotation.y = yaw;
    pelvis.position.y += (targetPelvisY - pelvis.position.y) * smooth;
    bodyTilt.rotation.x += (targetTiltX - bodyTilt.rotation.x) * smooth;
    bodyTilt.rotation.z += (targetTiltZ - bodyTilt.rotation.z) * smooth;
    headGroup.rotation.x += (headPitch - headGroup.rotation.x) * smooth;

    leftArm.shoulder.rotation.x += (lShoulderX - leftArm.shoulder.rotation.x) * smooth;
    leftArm.shoulder.rotation.z += (lShoulderZ - leftArm.shoulder.rotation.z) * smooth;
    rightArm.shoulder.rotation.x += (rShoulderX - rightArm.shoulder.rotation.x) * smooth;
    rightArm.shoulder.rotation.z += (rShoulderZ - rightArm.shoulder.rotation.z) * smooth;
    leftArm.elbow.rotation.x += (lElbowX - leftArm.elbow.rotation.x) * smooth;
    rightArm.elbow.rotation.x += (rElbowX - rightArm.elbow.rotation.x) * smooth;

    leftLeg.hip.rotation.x += (lHipX - leftLeg.hip.rotation.x) * smooth;
    rightLeg.hip.rotation.x += (rHipX - rightLeg.hip.rotation.x) * smooth;
    leftLeg.knee.rotation.x += (lKneeX - leftLeg.knee.rotation.x) * smooth;
    rightLeg.knee.rotation.x += (rKneeX - rightLeg.knee.rotation.x) * smooth;

    hairTail.rotation.x = Math.min(0.95, speed * 0.032) + Math.sin(elapsed * 8) * 0.05;

    if (fpViewModel.visible) {
      const fpSmooth = 1 - Math.exp(-18 * dt);
      const strideBobY = grounded && speed > 1 ? Math.sin(gaitPhase * 2) * 0.022 : Math.sin(elapsed * 2.3) * 0.006;
      const strideBobX = grounded && speed > 1 ? Math.cos(gaitPhase) * 0.016 : 0;
      const strideSwing = grounded && speed > 1 ? Math.sin(gaitPhase) * (speed > 8.5 ? 0.14 : 0.06) : 0;

      // Default neutral fighter guard targets (L / R)
      let lx = -0.3 + strideBobX, ly = -0.27 + strideBobY, lz = -0.44 + strideSwing * 0.25;
      let lrx = 0.12 - strideSwing * 0.6, lry = 0.18, lrz = 0;
      let rx = 0.3 + strideBobX, ry = -0.27 + strideBobY, rz = -0.44 - strideSwing * 0.25;
      let rrx = 0.12 + strideSwing * 0.6, rry = -0.18, rrz = 0;
      let orbColor = darkCelState
        ? 0xf43f5e
        : shadowCelState
          ? 0xa21c3c
          : celestialCelState
            ? 0xff7a2a
            : 0xc084fc;
      let orbOpacity = 0;

      const punchArc = Math.sin(Math.min(1, p.meleeTimer * 4.5) * Math.PI);

      if (animState === 'melee_1') {
        // Snappy right jab thrust straight into center crosshair
        rx = 0.3 - punchArc * 0.19;
        ry = -0.27 + punchArc * 0.11;
        rz = -0.44 - punchArc * 0.36;
        rrx = 0.12 + punchArc * 0.32;
        rry = -0.18 + punchArc * 0.36;
        lx = -0.34;
        lz = -0.38;
        orbOpacity = punchArc * 0.55;
      } else if (animState === 'melee_2') {
        // Snappy left cross hook
        lx = -0.3 + punchArc * 0.22;
        ly = -0.27 + punchArc * 0.12;
        lz = -0.44 - punchArc * 0.38;
        lrx = 0.12 + punchArc * 0.28;
        lry = 0.18 - punchArc * 0.42;
        rx = 0.35;
        rz = -0.38;
        orbOpacity = punchArc * 0.6;
      } else if (animState === 'melee_3') {
        // Twin-fist power burst
        lx = -0.3 + punchArc * 0.16;
        rx = 0.3 - punchArc * 0.16;
        ly = -0.24 + punchArc * 0.14;
        ry = -0.24 + punchArc * 0.14;
        lz = -0.44 - punchArc * 0.38;
        rz = -0.44 - punchArc * 0.38;
        orbOpacity = punchArc * 0.78;
      } else if (animState === 'melee_4_slam') {
        // Overhead raise followed by violent twin-fist ground slam
        const rising = p.meleeTimer > 0.26;
        if (rising) {
          lx = -0.22; rx = 0.22;
          ly = 0.08; ry = 0.08;
          lz = -0.42; rz = -0.42;
          lrx = 0.82; rrx = 0.82;
        } else {
          lx = -0.18; rx = 0.18;
          ly = -0.36; ry = -0.36;
          lz = -0.68; rz = -0.68;
          lrx = -0.78; rrx = -0.78;
        }
        orbOpacity = 0.85;
      } else if (animState === 'melee_uppercut') {
        // Explosive rising right uppercut
        rx = 0.16;
        ry = -0.28 + punchArc * 0.44;
        rz = -0.42 - punchArc * 0.28;
        rrx = 0.2 + punchArc * 0.95;
        rry = 0.22;
        lx = -0.36; ly = -0.32; lz = -0.36;
        orbOpacity = punchArc * 0.8;
      } else if (animState === 'melee_dropkick' || animState === 'melee_launch_kick') {
        // High-G braced recoil guard while boots fly forward
        lx = -0.38; rx = 0.38;
        ly = -0.18; ry = -0.18;
        lz = -0.34; rz = -0.34;
        lrx = 0.45; rrx = 0.45;
        lrz = 0.42; rrz = -0.42;
        orbOpacity = 0.45;
      } else if (animState === 'melee_charge') {
        // Coiled double-fist kinetic charge vibration
        const vib = Math.sin(elapsed * 42) * 0.015;
        lx = -0.24 + vib; rx = 0.24 - vib;
        ly = -0.32; ry = -0.32;
        lz = -0.34; rz = -0.34;
        lrx = 0.35; rrx = 0.35;
        orbOpacity = 0.72;
      } else if (animState === 'super_laser_charge') {
        // Cupped twin palms at right hip charging plasma sphere
        const vib = Math.sin(elapsed * 46) * 0.016;
        lx = 0.06 + vib; ly = -0.22 + vib; lz = -0.44;
        rx = 0.24 - vib; ry = -0.24 - vib; rz = -0.42;
        lrx = 0.22; lry = -0.58; lrz = -0.45;
        rrx = 0.22; rry = 0.48; rrz = 0.45;
        orbColor = 0x38bdf8;
        orbOpacity = 0.95;
      } else if (animState === 'super_laser_fire') {
        // Twin palms thrust straight ahead firing Kamehameha beam
        const recoil = Math.sin(elapsed * 42) * 0.02;
        lx = -0.11; rx = 0.11;
        ly = -0.14; ry = -0.14;
        lz = -0.66 + recoil; rz = -0.66 + recoil;
        lrx = 0.05; rrx = 0.05;
        lry = -0.18; rry = 0.18;
        orbColor = 0x7dd3fc;
        orbOpacity = 1.0;
      } else if (animState === 'telekinesis' || Boolean(tkTarget)) {
        // Dominant psychic outstretched dual-hand telekinesis
        const hum = Math.sin(elapsed * 11) * 0.014;
        lx = -0.22; rx = 0.22;
        ly = -0.12 + hum; ry = -0.12 - hum;
        lz = -0.62; rz = -0.62;
        lrx = 0.28; rrx = 0.28;
        lry = -0.16; rry = 0.16;
        lrz = -0.24; rrz = 0.24;
        orbColor = 0xf43f5e;
        orbOpacity = 0.9;
      } else if (animState === 'kneel_heal') {
        // Palms cupped low-center radiating emerald sanctuary light
        const pulse = Math.sin(elapsed * 5.5) * 0.018;
        lx = -0.11; rx = 0.11;
        ly = -0.26 + pulse; ry = -0.26 + pulse;
        lz = -0.48; rz = -0.48;
        lrx = 0.48; rrx = 0.48;
        lry = -0.42; rry = 0.42;
        orbColor = 0x34d399;
        orbOpacity = 0.9;
      } else if (p.parryActive) {
        // Crossed defensive forearm guard
        lx = -0.12; rx = 0.12;
        ly = -0.1; ry = -0.14;
        lz = -0.4; rz = -0.38;
        lrx = 0.55; rrx = 0.55;
        lrz = -0.78; rrz = 0.78;
        orbColor = 0x38bdf8;
        orbOpacity = 0.7;
      } else if (animState === 'swing') {
        // Active web-swinging arm reaches high forward gripping the web-line
        if (swingSide >= 0) {
          rx = 0.22; ry = 0.12; rz = -0.64; rrx = 0.72; rry = -0.1;
          lx = -0.36; ly = -0.28; lz = -0.38; lrx = -0.15;
        } else {
          lx = -0.22; ly = 0.12; lz = -0.64; lrx = 0.72; lry = 0.1;
          rx = 0.36; ry = -0.28; rz = -0.38; rrx = -0.15;
        }
      } else if (animState === 'fly_boost' || animState === 'fly_cruise') {
        // Supersonic flight pose: right fist thrust ahead, left arm braced in wind
        const tremor = Math.sin(elapsed * 28) * 0.012;
        rx = 0.24 + tremor; ry = -0.14 + tremor; rz = -0.64;
        rrx = 0.18; rry = -0.12;
        lx = animState === 'fly_boost' ? -0.24 - tremor : -0.38;
        ly = animState === 'fly_boost' ? -0.14 - tremor : -0.32;
        lz = animState === 'fly_boost' ? -0.6 : -0.36;
        lrx = animState === 'fly_boost' ? 0.18 : -0.22;
      } else if (animState === 'fly_hover' || animState === 'glide') {
        const hover = Math.sin(elapsed * 2.8) * 0.02;
        lx = -0.35; rx = 0.35;
        ly = -0.22 + hover; ry = -0.22 - hover;
        lz = -0.46; rz = -0.46;
        lrz = 0.22; rrz = -0.22;
      } else if (p.laserActive) {
        // Braced tense side guard with optic heat tremor
        const vib = Math.sin(elapsed * 45) * 0.008;
        lx = -0.36 + vib; rx = 0.36 - vib;
        ly = -0.24; ry = -0.24;
        lz = -0.42; rz = -0.42;
        orbColor = 0xff2b55;
        orbOpacity = 0.45;
      } else if (animState === 'devastator') {
        lx = -0.42; rx = 0.42;
        ly = -0.12; ry = -0.12;
        lz = -0.52; rz = -0.52;
        orbOpacity = 0.9;
      } else if (animState === 'land') {
        lx = -0.26; rx = 0.26;
        ly = -0.36; ry = -0.36;
        lz = -0.48; rz = -0.48;
        lrx = -0.45; rrx = -0.45;
      } else if (!grounded) {
        // Airborne wind-buffeted balance hands
        const w = Math.sin(elapsed * 9) * 0.02;
        lx = -0.36; rx = 0.36;
        ly = -0.19 + w; ry = -0.19 - w;
        lz = -0.45; rz = -0.45;
        lrx = 0.26; rrx = 0.26;
      }

      fpLeftArm.pivot.position.x += (lx - fpLeftArm.pivot.position.x) * fpSmooth;
      fpLeftArm.pivot.position.y += (ly - fpLeftArm.pivot.position.y) * fpSmooth;
      fpLeftArm.pivot.position.z += (lz - fpLeftArm.pivot.position.z) * fpSmooth;
      fpLeftArm.pivot.rotation.x += (lrx - fpLeftArm.pivot.rotation.x) * fpSmooth;
      fpLeftArm.pivot.rotation.y += (lry - fpLeftArm.pivot.rotation.y) * fpSmooth;
      fpLeftArm.pivot.rotation.z += (lrz - fpLeftArm.pivot.rotation.z) * fpSmooth;

      fpRightArm.pivot.position.x += (rx - fpRightArm.pivot.position.x) * fpSmooth;
      fpRightArm.pivot.position.y += (ry - fpRightArm.pivot.position.y) * fpSmooth;
      fpRightArm.pivot.position.z += (rz - fpRightArm.pivot.position.z) * fpSmooth;
      fpRightArm.pivot.rotation.x += (rrx - fpRightArm.pivot.rotation.x) * fpSmooth;
      fpRightArm.pivot.rotation.y += (rry - fpRightArm.pivot.rotation.y) * fpSmooth;
      fpRightArm.pivot.rotation.z += (rrz - fpRightArm.pivot.rotation.z) * fpSmooth;

      const lOrbMat = fpLeftArm.palmOrb.material as THREE.MeshBasicMaterial;
      const rOrbMat = fpRightArm.palmOrb.material as THREE.MeshBasicMaterial;
      lOrbMat.color.setHex(orbColor);
      rOrbMat.color.setHex(orbColor);
      lOrbMat.opacity += (orbOpacity - lOrbMat.opacity) * fpSmooth;
      rOrbMat.opacity += (orbOpacity - rOrbMat.opacity) * fpSmooth;
      const orbScale = 0.85 + Math.sin(elapsed * 18) * 0.18;
      fpLeftArm.palmOrb.scale.setScalar(orbScale);
      fpRightArm.palmOrb.scale.setScalar(orbScale);

      fpViewModel.position.set(0, 0, 0);
    }

    // =========================================================================
    // SLEEK COLLISION-PROOF VERLET CLOTH CAPE (Zero-gravity safe in Deep Space!)
    // =========================================================================
    const isInSpace = Boolean(p.inSpace);
    root.updateMatrixWorld(true);
    const bodyMatrix = bodyTilt.matrixWorld;

    for (let s = 0; s < bodySpheres.length; s++) {
      bodySpheres[s].world.copy(bodySpheres[s].local).applyMatrix4(bodyMatrix);
    }

    Scratch.v3.set(0, 0, -1).transformDirection(bodyMatrix).normalize();

    Scratch.v1.set(0, 1.52, -0.17).applyMatrix4(bodyMatrix);
    const collarCenter = capePos[Math.floor(CAPE_COLS / 2)];
    // Distance is world-space: the threshold scales with the squared scale.
    if (collarCenter.distanceToSquared(Scratch.v1) > 0.8 * CEL_VISUAL_SCALE * CEL_VISUAL_SCALE) {
      for (let r = 0; r < CAPE_ROWS; r++) {
        const v = r / (CAPE_ROWS - 1);
        for (let c = 0; c < CAPE_COLS; c++) {
          const u = c / (CAPE_COLS - 1) - 0.5;
          const idx = r * CAPE_COLS + c;
          Scratch.v2
            .set(u * CAPE_W * (0.72 + v * 0.5), 1.52 - v * CAPE_H, -0.18 - v * 0.28)
            .applyMatrix4(bodyMatrix);
          capePos[idx].copy(Scratch.v2);
          capePrev[idx].copy(Scratch.v2);
        }
      }
    }

    const stepDt = Math.min(dt, 0.022);
    // The cape grid is simulated in WORLD space while its rest layout above is
    // body-local, so every world-space force/clamp is expressed relative to
    // CEL_VISUAL_SCALE (otherwise a half-size cape would be flung 2x too far).
    const capeWind = 5.2 + Math.min(24, speed * 0.72 + Math.abs(vy) * 0.45);
    const windStrength = capeWind * CEL_VISUAL_SCALE;
    const capeGravityY = isInSpace ? 0 : -12.5 * CEL_VISUAL_SCALE;
    const capeRestX = restX * CEL_VISUAL_SCALE;
    const capeRestY = restY * CEL_VISUAL_SCALE;

    for (let r = 0; r < CAPE_ROWS; r++) {
      for (let c = 0; c < CAPE_COLS; c++) {
        const idx = r * CAPE_COLS + c;
        if (r === 0) {
          const u = c / (CAPE_COLS - 1) - 0.5;
          Scratch.v1.set(u * CAPE_W * 0.68, 1.52, -0.17).applyMatrix4(bodyMatrix);
          capePos[idx].copy(Scratch.v1);
          capePrev[idx].copy(Scratch.v1);
          continue;
        }
        const cur = capePos[idx];
        const prev = capePrev[idx];
        const dx = THREE.MathUtils.clamp(
          (cur.x - prev.x) * 0.82,
          -0.28 * CEL_VISUAL_SCALE,
          0.28 * CEL_VISUAL_SCALE,
        );
        const dy = THREE.MathUtils.clamp(
          (cur.y - prev.y) * 0.82,
          -0.28 * CEL_VISUAL_SCALE,
          0.28 * CEL_VISUAL_SCALE,
        );
        const dz = THREE.MathUtils.clamp(
          (cur.z - prev.z) * 0.82,
          -0.28 * CEL_VISUAL_SCALE,
          0.28 * CEL_VISUAL_SCALE,
        );
        prev.copy(cur);

        const flutter = Math.sin(elapsed * 6.5 + r * 0.8 + c * 1.1) * 1.3 * CEL_VISUAL_SCALE;
        cur.x +=
          dx +
          (Scratch.v3.x * windStrength - vx * 0.14 * CEL_VISUAL_SCALE + flutter * 0.22) *
            stepDt *
            stepDt;
        cur.y +=
          dy +
          (capeGravityY +
            Scratch.v3.y * windStrength -
            THREE.MathUtils.clamp(vy * 0.08, -1.2, 1.2) * CEL_VISUAL_SCALE) *
            stepDt *
            stepDt;
        cur.z +=
          dz +
          (Scratch.v3.z * windStrength - vz * 0.14 * CEL_VISUAL_SCALE + flutter * 0.22) *
            stepDt *
            stepDt;

        const capeFloor = floorY + 0.12 * CEL_VISUAL_SCALE;
        if (!isInSpace && cur.y < capeFloor) cur.y = capeFloor;
      }
    }

    for (let iter = 0; iter < 6; iter++) {
      for (let r = 0; r < CAPE_ROWS; r++) {
        for (let c = 0; c < CAPE_COLS; c++) {
          const idx = r * CAPE_COLS + c;
          const p1 = capePos[idx];

          if (r > 0) {
            const p0 = capePos[(r - 1) * CAPE_COLS + c];
            const dx = p1.x - p0.x;
            const dy = p1.y - p0.y;
            const dz = p1.z - p0.z;
            const dist = Math.hypot(dx, dy, dz) || 1e-5;
            const diff = (dist - capeRestY) / dist;
            if (r - 1 === 0) {
              p1.x -= dx * diff;
              p1.y -= dy * diff;
              p1.z -= dz * diff;
            } else {
              p0.x += dx * diff * 0.25;
              p0.y += dy * diff * 0.25;
              p0.z += dz * diff * 0.25;
              p1.x -= dx * diff * 0.75;
              p1.y -= dy * diff * 0.75;
              p1.z -= dz * diff * 0.75;
            }
          }

          if (c > 0 && r > 0) {
            const pL = capePos[r * CAPE_COLS + (c - 1)];
            const targetW = capeRestX * (0.72 + (r / CAPE_ROWS) * 0.48);
            const dx = p1.x - pL.x;
            const dy = p1.y - pL.y;
            const dz = p1.z - pL.z;
            const dist = Math.hypot(dx, dy, dz) || 1e-5;
            const diff = (dist - targetW) / dist;
            pL.x += dx * diff * 0.5;
            pL.y += dy * diff * 0.5;
            pL.z += dz * diff * 0.5;
            p1.x -= dx * diff * 0.5;
            p1.y -= dy * diff * 0.5;
            p1.z -= dz * diff * 0.5;
          }

          if (r > 0) {
            for (let s = 0; s < bodySpheres.length; s++) {
              const sp = bodySpheres[s];
              const ox = p1.x - sp.world.x;
              const oy = p1.y - sp.world.y;
              const oz = p1.z - sp.world.z;
              const dSq = ox * ox + oy * oy + oz * oz;
              if (dSq < sp.r * sp.r) {
                const d = Math.sqrt(dSq) || 0.001;
                const push = sp.r - d;
                p1.x += (ox / d) * push;
                p1.y += (oy / d) * push;
                p1.z += (oz / d) * push;
              }
            }
          }
        }
      }
    }

    // Clamp cape vertices strictly inside Cel's local rear hemisphere so high-speed flight never stretches
    capeInvMat.copy(bodyMatrix).invert();
    for (let r = 1; r < CAPE_ROWS; r++) {
      for (let c = 0; c < CAPE_COLS; c++) {
        const idx = r * CAPE_COLS + c;
        capeLocal.copy(capePos[idx]).applyMatrix4(capeInvMat);
        const clamped = clampCapeLocalVertex(
          capeLocal.x,
          capeLocal.y,
          capeLocal.z,
          0,
          1.52,
          -0.17,
          CAPE_H * 1.18,
          -0.14,
        );
        capeLocal.set(clamped.x, clamped.y, clamped.z).applyMatrix4(bodyMatrix);
        capePos[idx].copy(capeLocal);
      }
    }

    const posAttr = capeGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < capeCount; i++) {
      posAttr.setXYZ(i, capePos[i].x, capePos[i].y, capePos[i].z);
    }
    posAttr.needsUpdate = true;
    capeGeo.computeVertexNormals();
  };

  return {
    root,
    bodyTilt,
    headGroup,
    fpViewModel,
    leftEyeWorld,
    rightEyeWorld,
    contactShadow,
    chargeRing,
    slipstreamGroup,
    warpRing,
    parryShield,
    webLine,
    get laserActive() {
      return laserActiveState;
    },
    get darkCelActive() {
      return darkCelState;
    },
    get celestialForm() {
      return celestialFormState;
    },
    setDarkCelMode,
    setCelestialForm,
    isThroneDismissing: () => thronePhase === 'dismiss',
    consumeThroneImpact: () => {
      const impact = throneImpactPending;
      throneImpactPending = 0;
      return impact;
    },
    setSingularityTransform,
    setAbsorptionFx,
    setLaserBeams,
    setSuperLaser,
    setWebAnchor,
    prewarmShaders,
    triggerWarpFlash,
    updateAnimation,
    dispose: () => {
      scene.remove(
        root,
        capeMesh,
        leftBeam,
        rightBeam,
        laserImpactGroup,
        superSphereGroup,
        superBeamGroup,
        superImpactGroup,
        slipstreamGroup,
        impactLight,
        contactShadow,
        chargeRing,
        chargeInnerRing,
        warpRing,
        webLine,
        healRingGroup,
        tkLine,
        tkHalo,
        absorbOrb,
        ...siphonLines,
      );
      capeGeo.dispose();
      beamCoreGeo.dispose();
      beamOuterGeo.dispose();
      superBeamCoreGeo.dispose();
      superBeamMidGeo.dispose();
      superBeamOuterGeo.dispose();
      superBeamHaloGeo.dispose();
      healVfx.dispose();
      webGeo.dispose();
      tkGeo.dispose();
      for (const g of siphonGeos) g.dispose();
      for (const g of celestialBuildGeos) g.dispose();
      celestialGlowTex.dispose();
      celestialGalaxyTex.dispose();
    },
  };
}

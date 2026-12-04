import * as THREE from 'three';
import { HeroAnimState } from '../game/types';
import { CityTextures } from './textures';
import { Scratch } from './scratch';

export interface VillainRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  headGroup: THREE.Group;
  fpViewModel: THREE.Group;
  leftEyeWorld: THREE.Vector3;
  rightEyeWorld: THREE.Vector3;
  contactShadow: THREE.Mesh;
  chargeRing: THREE.Mesh;
  machCone: THREE.Mesh;
  warpRing: THREE.Mesh;
  parryShield: THREE.Mesh;
  webLine: THREE.Line;
  laserActive: boolean;
  setLaserBeams: (active: boolean, targetPoint: THREE.Vector3, intensity: number) => void;
  setWebAnchor: (active: boolean, anchor: THREE.Vector3, swingSide?: -1 | 1) => void;
  triggerWarpFlash: (x: number, y: number, z: number) => void;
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

  // =========================================================================
  // 1. SLEEK ATHLETIC TORSO, PEARL BELT & CHILL EMBLEM
  // =========================================================================
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.96;
  bodyTilt.add(pelvis);

  const torsoProfile = [
    new THREE.Vector2(0.01, -0.05),
    new THREE.Vector2(0.175, 0.0),
    new THREE.Vector2(0.148, 0.15),
    new THREE.Vector2(0.138, 0.25),
    new THREE.Vector2(0.185, 0.43),
    new THREE.Vector2(0.205, 0.56),
    new THREE.Vector2(0.105, 0.63),
    new THREE.Vector2(0.01, 0.64),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 16);
  const torsoMesh = new THREE.Mesh(torsoGeo, suitMat);
  torsoMesh.scale.set(1.04, 1.0, 0.78);
  torsoMesh.castShadow = !isSoftwareGl;
  pelvis.add(torsoMesh);

  // Sleek deep-plum athletic chest V-panel (chill, non-spiky)
  const chestShape = new THREE.Shape();
  chestShape.moveTo(0, 0.04);
  chestShape.lineTo(0.17, 0.16);
  chestShape.lineTo(0.16, 0.31);
  chestShape.lineTo(0.06, 0.34);
  chestShape.lineTo(0, 0.28);
  chestShape.lineTo(-0.06, 0.34);
  chestShape.lineTo(-0.16, 0.31);
  chestShape.lineTo(-0.17, 0.16);
  chestShape.closePath();
  const chestGeo = new THREE.ExtrudeGeometry(chestShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  chestGeo.center();
  const chestPanel = new THREE.Mesh(chestGeo, deepPlumMat);
  chestPanel.position.set(0, 0.39, 0.12);
  pelvis.add(chestPanel);

  // Clean Pearl-White + Amethyst star-diamond emblem on chest
  const crestMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), pearlWhiteMat);
  crestMesh.scale.set(0.95, 1.25, 0.42);
  crestMesh.position.set(0, 0.41, 0.162);
  pelvis.add(crestMesh);

  const crestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 0), amethystGlowMat);
  crestCore.scale.set(0.9, 1.2, 0.5);
  crestCore.position.set(0, 0.41, 0.178);
  pelvis.add(crestCore);

  // Crisp Pearl-White utility belt & amethyst buckle
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.174, 0.184, 0.075, 16), pearlWhiteMat);
  belt.scale.set(1.04, 1, 0.8);
  belt.position.set(0, 0.04, 0);
  pelvis.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.06, 0.042), amethystGlowMat);
  buckle.position.set(0, 0.04, 0.145);
  pelvis.add(buckle);

  // Smooth athletic shoulder caps (zero giant villain spikes)
  const capGeo = new THREE.SphereGeometry(0.088, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(capGeo, deepPlumMat);
    cap.position.set(side * 0.23, 0.53, 0);
    cap.rotation.z = -side * 0.45;
    pelvis.add(cap);
  }

  // Pearl-White collar & twin cape clasps
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.122, 0.026, 8, 16), pearlWhiteMat);
  collar.rotation.x = Math.PI / 2 - 0.18;
  collar.position.set(0, 0.585, -0.01);
  pelvis.add(collar);
  for (const side of [-1, 1]) {
    const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), pearlWhiteMat);
    clasp.position.set(side * 0.12, 0.57, 0.06);
    pelvis.add(clasp);
  }

  // =========================================================================
  // 2. HEAD, CHILL MASK BAND, PONYTAIL HAIR & AMETHYST -> LASER OPTICS
  // =========================================================================
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.65, 0.01);
  pelvis.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.066, 0.1, 10), suitMat);
  neck.position.y = 0.02;
  headGroup.add(neck);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.132, 18, 16), skinMat);
  cranium.scale.set(0.92, 1.08, 0.98);
  cranium.position.y = 0.145;
  headGroup.add(cranium);

  // Chill domino eye mask (Deep Plum band with subtle Pearl-White brow line — NO demon horns!)
  const maskVisor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.133, 0.127, 0.068, 16, 1, true, -Math.PI * 0.38, Math.PI * 0.76),
    deepPlumMat,
  );
  maskVisor.position.set(0, 0.165, 0.008);
  headGroup.add(maskVisor);

  const maskTrim = new THREE.Mesh(
    new THREE.TorusGeometry(0.128, 0.008, 6, 18, Math.PI * 0.72),
    pearlWhiteMat,
  );
  maskTrim.rotation.set(Math.PI / 2, 0, -Math.PI * 0.36);
  maskTrim.position.set(0, 0.198, 0.01);
  headGroup.add(maskTrim);

  // Glowing Amethyst-Violet optics (flare fiery crimson when Laser Eyes activate!)
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xe9d5ff,
    emissive: 0xc084fc,
    emissiveIntensity: 2.2,
    roughness: 0.12,
  });
  const eyeGeo = new THREE.SphereGeometry(0.022, 10, 10);
  const leftEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  leftEyeMesh.scale.set(1.25, 0.68, 0.65);
  leftEyeMesh.position.set(-0.045, 0.166, 0.118);
  headGroup.add(leftEyeMesh);

  const rightEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  rightEyeMesh.scale.set(1.25, 0.68, 0.65);
  rightEyeMesh.position.set(0.045, 0.166, 0.118);
  headGroup.add(rightEyeMesh);

  // Sleek hairstyle with high swinging ponytail
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.64),
    hairMat,
  );
  hairCap.position.set(0, 0.162, -0.01);
  headGroup.add(hairCap);

  const hairTail = new THREE.Group();
  hairTail.position.set(0, 0.14, -0.115);
  headGroup.add(hairTail);
  const hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.012, 6, 12), pearlWhiteMat);
  hairTail.add(hairTie);
  for (let i = -1; i <= 1; i++) {
    const strand = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.38, 8), hairMat);
    strand.position.set(i * 0.042, -0.16, -0.025);
    strand.rotation.x = Math.PI + 0.16;
    hairTail.add(strand);
  }

  // =========================================================================
  // 3. ARTICULATED ARMS, CRISP PEARL-WHITE GAUNTLETS & VISIBLE SCULPTED HANDS
  // =========================================================================
  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.245, 0.51, 0);
    pelvis.add(shoulder);

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.23, 6, 10), suitMat);
    upper.position.y = -0.145;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.285;
    shoulder.add(elbow);

    // Sleek Pearl-White athletic gauntlet forearm (high-contrast & always legible!)
    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.21, 6, 10), pearlWhiteMat);
    forearm.position.y = -0.135;
    elbow.add(forearm);

    // Amethyst wrist web-emitter cuff
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.014, 6, 14), amethystGlowMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.23;
    elbow.add(cuff);

    // Sculpted visible hand group (palm + fingers + thumb) — web line anchors directly here!
    const hand = new THREE.Group();
    hand.position.set(0, -0.285, 0);
    elbow.add(hand);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.088, 0.048), pearlWhiteMat);
    palm.position.set(0, -0.015, 0.004);
    hand.add(palm);

    const fingers = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.042, 4, 8), pearlWhiteMat);
    fingers.rotation.z = Math.PI / 2;
    fingers.position.set(0, -0.06, 0.016);
    hand.add(fingers);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.038, 4, 6), pearlWhiteMat);
    thumb.position.set(-side * 0.04, -0.02, 0.024);
    thumb.rotation.z = side * 0.55;
    hand.add(thumb);

    return { shoulder, elbow, hand };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.112, -0.02, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.078, 0.32, 6, 10), suitMat);
    thigh.position.y = -0.21;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.44;
    hip.add(knee);

    // Crisp Pearl-White knee guard
    const kneecap = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 10), pearlWhiteMat);
    kneecap.scale.set(0.95, 1.05, 0.65);
    kneecap.position.set(0, 0.01, 0.056);
    knee.add(kneecap);

    // Sleek Pearl-White hero boots with violet trim
    const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.056, 0.42, 12), pearlWhiteMat);
    boot.position.y = -0.22;
    knee.add(boot);

    const bootTrim = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.013, 6, 12), amethystGlowMat);
    bootTrim.rotation.x = Math.PI / 2;
    bootTrim.position.y = -0.04;
    knee.add(bootTrim);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.106, 0.078, 0.22), deepPlumMat);
    foot.position.set(0, -0.44, 0.045);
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
  const impactLight = new THREE.PointLight(0xff1e45, 0, 26, 1.5);
  laserImpactGroup.add(impactCore, impactHalo, impactLight);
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

  const machCone = new THREE.Mesh(
    new THREE.ConeGeometry(1.85, 3.2, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xe9d5ff,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  machCone.rotation.x = Math.PI / 2;
  machCone.position.set(0, 1.1, 0.9);
  machCone.visible = false;
  bodyTilt.add(machCone);

  const warpRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.14, 10, 24),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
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

  const fpViewModel = new THREE.Group();
  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.105, 0.42), pearlWhiteMat);
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.04, 0.34), amethystGlowMat);
    cuff.position.set(side * 0.058, 0.02, -0.05);
    g.add(arm, cuff);
    g.position.set(side * 0.32, -0.26, -0.45);
    g.rotation.set(0.12, -side * 0.18, 0);
    fpViewModel.add(g);
  }
  fpViewModel.visible = false;

  const leftEyeWorld = new THREE.Vector3();
  const rightEyeWorld = new THREE.Vector3();
  let laserActiveState = false;
  let gaitPhase = 0;

  const setLaserBeams = (active: boolean, targetPoint: THREE.Vector3, intensity: number) => {
    laserActiveState = active;
    leftBeam.visible = active;
    rightBeam.visible = active;
    laserImpactGroup.visible = active;
    eyeMat.color.setHex(active ? 0xff9bb3 : 0xe9d5ff);
    eyeMat.emissive.setHex(active ? 0xff1e4d : 0xc084fc);
    eyeMat.emissiveIntensity = active ? 8.5 : 2.2;
    impactLight.intensity = active ? 5.5 * intensity : 0;

    if (!active) return;

    leftEyeMesh.getWorldPosition(leftEyeWorld);
    rightEyeMesh.getWorldPosition(rightEyeWorld);

    const updateOne = (beam: THREE.Group, origin: THREE.Vector3) => {
      beam.position.copy(origin);
      const dist = Math.max(0.5, origin.distanceTo(targetPoint));
      beam.lookAt(targetPoint);
      const pulse = 0.88 + Math.sin(performance.now() * 0.045) * 0.18;
      beam.scale.set(pulse * intensity, pulse * intensity, dist);
    };
    updateOne(leftBeam, leftEyeWorld);
    updateOne(rightBeam, rightEyeWorld);

    laserImpactGroup.position.copy(targetPoint);
    const s = 0.75 + Math.sin(performance.now() * 0.06) * 0.25;
    impactCore.scale.setScalar(s * intensity);
    impactHalo.scale.setScalar(s * 1.25 * intensity);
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
    warpRing.position.set(x, y + 1.0, z);
    warpRing.visible = true;
    warpTimer = 0.42;
  };

  const bodySpheres = [
    { local: new THREE.Vector3(0, 1.35, 0.02), r: 0.34, world: new THREE.Vector3() },
    { local: new THREE.Vector3(0, 0.96, 0.02), r: 0.31, world: new THREE.Vector3() },
    { local: new THREE.Vector3(0, 0.56, 0.02), r: 0.28, world: new THREE.Vector3() },
  ];

  const updateAnimation: VillainRig['updateAnimation'] = (p) => {
    const { dt, elapsed, animState, speed, vx, vy, vz, yaw, pitch, floorY, grounded } = p;
    const smooth = 1 - Math.exp(-15 * dt);
    const swingSide = p.swingSide ?? 1;

    root.visible = !p.isFirstPerson && !p.isDriving;
    capeMesh.visible = !p.isFirstPerson && !p.isDriving;
    fpViewModel.visible = p.isFirstPerson && !p.isDriving;

    const heightAbove = Math.max(0, root.position.y - floorY);
    contactShadow.position.set(root.position.x, floorY + 0.03, root.position.z);
    const shadowScale = Math.max(0.3, 1.2 - heightAbove * 0.035);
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
      chargeRing.scale.setScalar((0.85 + p.chargePct * 1.45) * pulse);
      chargeInnerRing.scale.setScalar((1.6 - p.chargePct * 0.75) * pulse);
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
      const u = 1 - warpTimer / 0.42;
      warpRing.scale.setScalar(0.8 + u * 2.2);
      warpRing.rotation.y += dt * 9;
      (warpRing.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.85;
      if (warpTimer <= 0) warpRing.visible = false;
    }

    parryShield.visible = p.parryActive;
    if (p.parryActive) parryShield.rotation.y += dt * 7;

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
    // Only show sleek boot plasma jets during active propulsion/boost (NEVER stiff white cones on idle hover!)
    const showJets = animState === 'fly_boost' || animState === 'fly_cruise' || animState === 'jump_launch';
    leftLeg.flame.visible = showJets;
    rightLeg.flame.visible = showJets;
    if (showJets) {
      const fScale = animState === 'fly_boost' ? 1.4 + Math.sin(elapsed * 40) * 0.22 : 0.72 + Math.sin(elapsed * 28) * 0.14;
      leftLeg.flame.scale.set(0.85, fScale, 0.85);
      rightLeg.flame.scale.set(0.85, fScale, 0.85);
    }

    machCone.visible = p.isSonicBoom && isFlyingState;
    if (machCone.visible) {
      machCone.rotation.z = elapsed * 10;
    }

    leftWing.visible = p.isGliding;
    rightWing.visible = p.isGliding;

    if (animState === 'fly_boost' || animState === 'fly_cruise') {
      targetTiltX = animState === 'fly_boost' ? 1.32 : 1.04;
      headPitch = -0.88;
      rShoulderX = -2.85;
      rShoulderZ = -0.18;
      lShoulderX = animState === 'fly_boost' ? -2.75 : 0.35;
      lShoulderZ = animState === 'fly_boost' ? 0.18 : -0.28;
      lHipX = 0.18;
      rHipX = -0.1;
      lKneeX = 0.28;
      rKneeX = 0.12;
    } else if (animState === 'fly_hover') {
      targetTiltX = 0.06;
      targetPelvisY = 0.96 + Math.sin(elapsed * 2.8) * 0.04;
      lShoulderZ = -0.36;
      rShoulderZ = 0.36;
      lShoulderX = 0.12;
      rShoulderX = 0.12;
      lElbowX = -0.26;
      rElbowX = -0.26;
      lHipX = -0.14;
      rHipX = 0.1;
      lKneeX = 0.32;
      rKneeX = 0.12;
    } else if (animState === 'glide') {
      targetTiltX = 1.14;
      headPitch = -0.75;
      lShoulderZ = -1.28;
      rShoulderZ = 1.28;
      lShoulderX = -0.2;
      rShoulderX = -0.2;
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
    } else if (animState === 'melee_1' || animState === 'melee_2' || animState === 'melee_3') {
      const punch = Math.sin(Math.min(1, p.meleeTimer * 5) * Math.PI);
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
    } else if (animState === 'devastator') {
      targetTiltX = -0.2;
      lShoulderZ = -1.25;
      rShoulderZ = 1.25;
      lShoulderX = -0.65;
      rShoulderX = -0.65;
    } else if (!grounded) {
      targetTiltX = Math.max(-0.28, Math.min(0.36, -vy * 0.012));
      lHipX = -0.45;
      lKneeX = 0.85;
      rHipX = 0.24;
      rKneeX = 0.3;
      lShoulderZ = -0.64;
      rShoulderZ = 0.64;
      lShoulderX = -0.25;
      rShoulderX = -0.25;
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
      fpViewModel.position.y = Math.sin(gaitPhase * 2) * (grounded && speed > 1 ? 0.018 : 0.004);
      fpViewModel.position.z = p.meleeTimer > 0 ? -Math.sin(Math.min(1, p.meleeTimer * 6) * Math.PI) * 0.24 : 0;
    }

    // =========================================================================
    // SLEEK COLLISION-PROOF VERLET CLOTH CAPE (Flows backward cleanly; never a tube!)
    // =========================================================================
    root.updateMatrixWorld(true);
    const bodyMatrix = bodyTilt.matrixWorld;

    for (let s = 0; s < bodySpheres.length; s++) {
      bodySpheres[s].world.copy(bodySpheres[s].local).applyMatrix4(bodyMatrix);
    }

    Scratch.v3.set(0, 0, -1).transformDirection(bodyMatrix).normalize();

    Scratch.v1.set(0, 1.52, -0.17).applyMatrix4(bodyMatrix);
    const collarCenter = capePos[Math.floor(CAPE_COLS / 2)];
    if (collarCenter.distanceToSquared(Scratch.v1) > 0.8) {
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
    const windStrength = 5.2 + Math.min(24, speed * 0.72 + Math.abs(vy) * 0.45);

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
        const dx = THREE.MathUtils.clamp((cur.x - prev.x) * 0.82, -0.28, 0.28);
        const dy = THREE.MathUtils.clamp((cur.y - prev.y) * 0.82, -0.28, 0.28);
        const dz = THREE.MathUtils.clamp((cur.z - prev.z) * 0.82, -0.28, 0.28);
        prev.copy(cur);

        const flutter = Math.sin(elapsed * 6.5 + r * 0.8 + c * 1.1) * 1.3;
        cur.x += dx + (Scratch.v3.x * windStrength - vx * 0.14 + flutter * 0.22) * stepDt * stepDt;
        cur.y += dy + (-12.5 + Scratch.v3.y * windStrength - THREE.MathUtils.clamp(vy * 0.08, -1.2, 1.2)) * stepDt * stepDt;
        cur.z += dz + (Scratch.v3.z * windStrength - vz * 0.14 + flutter * 0.22) * stepDt * stepDt;

        if (cur.y < floorY + 0.12) cur.y = floorY + 0.12;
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
            const diff = (dist - restY) / dist;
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
            const targetW = restX * (0.72 + (r / CAPE_ROWS) * 0.48);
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
    machCone,
    warpRing,
    parryShield,
    webLine,
    get laserActive() {
      return laserActiveState;
    },
    setLaserBeams,
    setWebAnchor,
    triggerWarpFlash,
    updateAnimation,
    dispose: () => {
      scene.remove(
        root,
        capeMesh,
        leftBeam,
        rightBeam,
        laserImpactGroup,
        contactShadow,
        chargeRing,
        chargeInnerRing,
        warpRing,
        webLine,
      );
      capeGeo.dispose();
      beamCoreGeo.dispose();
      beamOuterGeo.dispose();
      webGeo.dispose();
    },
  };
}

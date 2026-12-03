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
  setWebAnchor: (active: boolean, anchor: THREE.Vector3) => void;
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
  }) => void;
  dispose: () => void;
}

/**
 * Builds the high-detail sculpted Cel Apex Villain rig with beveled armor,
 * glowing Twin Laser-Eye optics + volumetric beams, retractable Web Wings,
 * 7x8 collision-proof Verlet cloth cape, Mach cone, and 1st-person gauntlets.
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

  // Materials — high-contrast obsidian-carbon suit, pearl-titanium plates, crimson plasma optics
  const suitMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.villainSuitMap,
    normalMap: textures.villainSuitNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.42,
    metalness: 0.48,
  });

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0x1c162b,
    roughness: 0.24,
    metalness: 0.78,
  });

  const silverTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd9d2ea,
    roughness: 0.2,
    metalness: 0.88,
  });

  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xe6c4b3,
    roughness: 0.62,
    metalness: 0.02,
  });

  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x1a1026,
    roughness: 0.48,
    metalness: 0.18,
  });

  const crimsonGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff2b57,
    emissive: 0xff1e4d,
    emissiveIntensity: 2.2,
    roughness: 0.15,
    metalness: 0.1,
  });

  const violetGlowMat = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0xa855f7,
    emissiveIntensity: 1.9,
    roughness: 0.18,
    metalness: 0.15,
  });

  // =========================================================================
  // 1. SCULPTED TORSO, CARAPACE, PAULDRONS & BELT
  // =========================================================================
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.96;
  bodyTilt.add(pelvis);

  // Sculpted Lathe torso silhouette (tapered waist to athletic armored chest)
  const torsoProfile = [
    new THREE.Vector2(0.01, -0.05),
    new THREE.Vector2(0.18, 0.0),
    new THREE.Vector2(0.155, 0.14),
    new THREE.Vector2(0.14, 0.24),
    new THREE.Vector2(0.19, 0.42),
    new THREE.Vector2(0.22, 0.56),
    new THREE.Vector2(0.11, 0.63),
    new THREE.Vector2(0.01, 0.64),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 16);
  const torsoMesh = new THREE.Mesh(torsoGeo, suitMat);
  torsoMesh.scale.set(1.06, 1.0, 0.78);
  torsoMesh.castShadow = !isSoftwareGl;
  pelvis.add(torsoMesh);

  // Beveled ExtrudeGeometry villain chest plate
  const chestShape = new THREE.Shape();
  chestShape.moveTo(0, 0.02);
  chestShape.lineTo(0.21, 0.12);
  chestShape.lineTo(0.19, 0.34);
  chestShape.lineTo(0.08, 0.38);
  chestShape.lineTo(0, 0.32);
  chestShape.lineTo(-0.08, 0.38);
  chestShape.lineTo(-0.19, 0.34);
  chestShape.lineTo(-0.21, 0.12);
  chestShape.closePath();
  const chestGeo = new THREE.ExtrudeGeometry(chestShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  chestGeo.center();
  const chestPlate = new THREE.Mesh(chestGeo, armorMat);
  chestPlate.position.set(0, 0.39, 0.115);
  pelvis.add(chestPlate);

  // Glowing Apex Villain Core Crest on chest
  const crestMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.068, 0), crimsonGlowMat);
  crestMesh.scale.set(0.85, 1.35, 0.45);
  crestMesh.position.set(0, 0.41, 0.175);
  pelvis.add(crestMesh);

  // Armored utility belt & hip plates
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.185, 0.09, 14), armorMat);
  belt.scale.set(1.05, 1, 0.8);
  belt.position.set(0, 0.04, 0);
  pelvis.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.075, 0.05), crimsonGlowMat);
  buckle.position.set(0, 0.04, 0.145);
  pelvis.add(buckle);

  // Angular beveled shoulder pauldrons
  const pauldronShape = new THREE.Shape();
  pauldronShape.moveTo(0, 0);
  pauldronShape.lineTo(0.16, 0.03);
  pauldronShape.lineTo(0.2, -0.08);
  pauldronShape.lineTo(0.06, -0.14);
  pauldronShape.lineTo(-0.04, -0.07);
  pauldronShape.closePath();
  const pauldronGeo = new THREE.ExtrudeGeometry(pauldronShape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  pauldronGeo.center();

  const leftPauldron = new THREE.Mesh(pauldronGeo, armorMat);
  leftPauldron.position.set(-0.27, 0.54, 0);
  leftPauldron.rotation.z = 0.22;
  pelvis.add(leftPauldron);

  const rightPauldron = new THREE.Mesh(pauldronGeo, armorMat);
  rightPauldron.scale.x = -1;
  rightPauldron.position.set(0.27, 0.54, 0);
  rightPauldron.rotation.z = -0.22;
  pelvis.add(rightPauldron);

  // Collar & Cape Clasps
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.032, 8, 16), silverTrimMat);
  collar.rotation.x = Math.PI / 2 - 0.18;
  collar.position.set(0, 0.58, -0.01);
  pelvis.add(collar);

  // =========================================================================
  // 2. HEAD, VILLAIN CROWN, FLOWING HAIR & TWIN LASER-EYE OPTICS
  // =========================================================================
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.65, 0.01);
  pelvis.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.1, 10), suitMat);
  neck.position.y = 0.02;
  headGroup.add(neck);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.132, 18, 16), skinMat);
  cranium.scale.set(0.92, 1.08, 0.98);
  cranium.position.y = 0.145;
  headGroup.add(cranium);

  // Sleek obsidian villain half-visor / brow mask framing the glowing eyes
  const maskVisor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.134, 0.126, 0.085, 14, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
    armorMat,
  );
  maskVisor.position.set(0, 0.165, 0.008);
  headGroup.add(maskVisor);

  // Crowned Villain Crest (twin swept obsidian-violet horns)
  const hornGeo = new THREE.ConeGeometry(0.024, 0.14, 6);
  for (const side of [-1, 1]) {
    const horn = new THREE.Mesh(hornGeo, silverTrimMat);
    horn.position.set(side * 0.085, 0.27, 0.04);
    horn.rotation.set(-0.35, 0, -side * 0.45);
    headGroup.add(horn);
  }
  const crownGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 0), crimsonGlowMat);
  crownGem.position.set(0, 0.24, 0.125);
  headGroup.add(crownGem);

  // TWIN GLOWING LASER EYES (flare intensely during heat vision)
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xff5a7e,
    emissive: 0xff1e4d,
    emissiveIntensity: 2.5,
    roughness: 0.1,
  });
  const eyeGeo = new THREE.SphereGeometry(0.022, 10, 10);
  const leftEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  leftEyeMesh.scale.set(1.25, 0.65, 0.65);
  leftEyeMesh.position.set(-0.046, 0.165, 0.118);
  headGroup.add(leftEyeMesh);

  const rightEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  rightEyeMesh.scale.set(1.25, 0.65, 0.65);
  rightEyeMesh.position.set(0.046, 0.165, 0.118);
  headGroup.add(rightEyeMesh);

  // Flowing multi-strand villain hair
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65),
    hairMat,
  );
  hairCap.position.set(0, 0.16, -0.01);
  headGroup.add(hairCap);

  const hairTail = new THREE.Group();
  hairTail.position.set(0, 0.12, -0.11);
  headGroup.add(hairTail);
  for (let i = -1; i <= 1; i++) {
    const strand = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.36, 7), hairMat);
    strand.position.set(i * 0.055, -0.15, -0.02);
    strand.rotation.x = Math.PI + 0.18;
    hairTail.add(strand);
  }

  // =========================================================================
  // 3. ARTICULATED ARMS, GAUNTLETS, LEGS & THRUSTER BOOTS
  // =========================================================================
  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.26, 0.51, 0);
    pelvis.add(shoulder);

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.24, 6, 10), suitMat);
    upper.position.y = -0.15;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.3;
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.054, 0.22, 6, 10), armorMat);
    forearm.position.y = -0.14;
    elbow.add(forearm);

    const bracer = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.18, 0.09), violetGlowMat);
    bracer.position.set(side * 0.045, -0.15, 0);
    elbow.add(bracer);

    const fist = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 10), armorMat);
    fist.position.y = -0.29;
    elbow.add(fist);

    return { shoulder, elbow };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.115, -0.02, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.32, 6, 10), suitMat);
    thigh.position.y = -0.21;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.44;
    hip.add(knee);

    const kneecap = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), silverTrimMat);
    kneecap.position.set(0, 0, 0.065);
    knee.add(kneecap);

    const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.058, 0.42, 10), armorMat);
    boot.position.y = -0.22;
    knee.add(boot);

    const bootTrim = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.014, 6, 12), crimsonGlowMat);
    bootTrim.rotation.x = Math.PI / 2;
    bootTrim.position.y = -0.05;
    knee.add(bootTrim);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.22), armorMat);
    foot.position.set(0, -0.44, 0.045);
    knee.add(foot);

    // Boot jet thruster flame (visible in flight & boost)
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.075, 0.55, 8),
      new THREE.MeshBasicMaterial({
        color: 0xff3b7f,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    flame.rotation.x = Math.PI;
    flame.position.set(0, -0.72, 0);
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
    color: 0xc084fc,
    transparent: true,
    opacity: 0.45,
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
  // 5. COLLISION-PROOF 7x8 VERLET FLOWING VILLAIN CAPE (3-Sphere Repulsion)
  // =========================================================================
  const CAPE_COLS = 7;
  const CAPE_ROWS = 8;
  const CAPE_W = 0.58;
  const CAPE_H = 1.28;
  const restX = CAPE_W / (CAPE_COLS - 1);
  const restY = CAPE_H / (CAPE_ROWS - 1);

  const capeCount = CAPE_COLS * CAPE_ROWS;
  const capePos: THREE.Vector3[] = [];
  const capePrev: THREE.Vector3[] = [];
  for (let r = 0; r < CAPE_ROWS; r++) {
    for (let c = 0; c < CAPE_COLS; c++) {
      const u = c / (CAPE_COLS - 1) - 0.5;
      const v = r / (CAPE_ROWS - 1);
      const p = new THREE.Vector3(u * CAPE_W * (1 + v * 0.45), 1.54 - v * CAPE_H, -0.14 - v * 0.25);
      capePos.push(p.clone());
      capePrev.push(p.clone());
    }
  }

  const capeGeo = new THREE.PlaneGeometry(CAPE_W, CAPE_H, CAPE_COLS - 1, CAPE_ROWS - 1);
  const capeMat = new THREE.MeshStandardMaterial({
    color: 0x3b0b2e,
    emissive: 0x26041a,
    emissiveIntensity: 0.45,
    roughness: 0.55,
    metalness: 0.25,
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
    color: 0xff1138,
    transparent: true,
    opacity: 0.76,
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
  // 7. CONTACT SHADOW, CHARGE RING, MACH CONE, WARP PORTAL, PARRY & WEB LINE
  // =========================================================================
  const contactShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.72, 16),
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  scene.add(contactShadow);

  const chargeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.65, 1.15, 24),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc,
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

  // Prandtl-Glauert Supersonic Mach Cone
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

  // Shadow-Step Teleport Warp Portal Ring
  const warpRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.14, 10, 24),
    new THREE.MeshBasicMaterial({
      color: 0xd946ef,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  warpRing.visible = false;
  scene.add(warpRing);
  let warpTimer = 0;

  // Parry Sphere Flash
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

  // Bio-Tendril Swing Line
  const webPositions = new Float32Array(6);
  const webGeo = new THREE.BufferGeometry();
  webGeo.setAttribute('position', new THREE.BufferAttribute(webPositions, 3));
  const webMat = new THREE.LineBasicMaterial({ color: 0xf43f5e, linewidth: 2 });
  const webLine = new THREE.Line(webGeo, webMat);
  webLine.frustumCulled = false;
  webLine.visible = false;
  scene.add(webLine);

  // 1st-Person Armored Villain Gauntlets Viewmodel (attached to camera by engine)
  const fpViewModel = new THREE.Group();
  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.42), armorMat);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.34), crimsonGlowMat);
    blade.position.set(side * 0.06, 0.02, -0.05);
    g.add(arm, blade);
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
    eyeMat.emissiveIntensity = active ? 8.5 : 2.5;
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

  const setWebAnchor = (active: boolean, anchor: THREE.Vector3) => {
    webLine.visible = active;
    if (!active) return;
    rightArm.elbow.getWorldPosition(Scratch.v1);
    const attr = webGeo.attributes.position as THREE.BufferAttribute;
    attr.setXYZ(0, Scratch.v1.x, Scratch.v1.y, Scratch.v1.z);
    attr.setXYZ(1, anchor.x, anchor.y, anchor.z);
    attr.needsUpdate = true;
  };

  const triggerWarpFlash = (x: number, y: number, z: number) => {
    warpRing.position.set(x, y + 1.0, z);
    warpRing.visible = true;
    warpTimer = 0.42;
  };

  // Repulsion spheres updated from pelvis world transform each frame
  const bodySpheres = [
    { local: new THREE.Vector3(0, 1.35, 0.02), r: 0.34, world: new THREE.Vector3() },
    { local: new THREE.Vector3(0, 0.96, 0.02), r: 0.31, world: new THREE.Vector3() },
    { local: new THREE.Vector3(0, 0.56, 0.02), r: 0.28, world: new THREE.Vector3() },
  ];

  const updateAnimation: VillainRig['updateAnimation'] = (p) => {
    const { dt, elapsed, animState, speed, vx, vy, vz, yaw, pitch, floorY, grounded } = p;
    const smooth = 1 - Math.exp(-14 * dt);

    root.visible = !p.isFirstPerson && !p.isDriving;
    capeMesh.visible = !p.isFirstPerson && !p.isDriving;
    fpViewModel.visible = p.isFirstPerson && !p.isDriving;

    // Contact shadow always flush on ground below Cel
    const heightAbove = Math.max(0, root.position.y - floorY);
    contactShadow.position.set(root.position.x, floorY + 0.025, root.position.z);
    const shadowScale = Math.max(0.3, 1.15 - heightAbove * 0.035);
    contactShadow.scale.setScalar(shadowScale);
    (contactShadow.material as THREE.MeshBasicMaterial).opacity =
      p.isDriving ? 0 : Math.max(0.08, 0.55 - heightAbove * 0.022);

    // Super-Jump charge ring
    if (p.chargePct > 0.05 && grounded) {
      chargeRing.visible = true;
      chargeRing.position.set(root.position.x, floorY + 0.05, root.position.z);
      chargeRing.scale.setScalar(0.8 + p.chargePct * 1.4);
      chargeRing.rotation.z = elapsed * 4.5;
      (chargeRing.material as THREE.MeshBasicMaterial).opacity = 0.3 + p.chargePct * 0.65;
    } else {
      chargeRing.visible = false;
    }

    // Warp portal fade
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

    // Sync gait phase strictly to distance traveled so Cel never skates
    if (grounded && speed > 0.4) {
      gaitPhase += dt * Math.min(18, speed * 0.95);
    }

    // Target body pitch/roll & limb angles by animation state
    let targetTiltX = 0;
    let targetTiltZ = 0;
    let lShoulderX = 0, lShoulderZ = 0.14;
    let rShoulderX = 0, rShoulderZ = -0.14;
    let lElbowX = -0.18, rElbowX = -0.18;
    let lHipX = 0, rHipX = 0;
    let lKneeX = 0.06, rKneeX = 0.06;
    let headPitch = 0;

    const isFlyingState = animState === 'fly_hover' || animState === 'fly_cruise' || animState === 'fly_boost';
    leftLeg.flame.visible = isFlyingState || animState === 'jump_launch';
    rightLeg.flame.visible = isFlyingState || animState === 'jump_launch';
    if (leftLeg.flame.visible) {
      const fScale = animState === 'fly_boost' ? 1.55 + Math.sin(elapsed * 40) * 0.25 : 0.85 + Math.sin(elapsed * 28) * 0.15;
      leftLeg.flame.scale.set(1, fScale, 1);
      rightLeg.flame.scale.set(1, fScale, 1);
    }

    machCone.visible = p.isSonicBoom && isFlyingState;
    if (machCone.visible) {
      machCone.rotation.z = elapsed * 10;
    }

    leftWing.visible = p.isGliding;
    rightWing.visible = p.isGliding;

    if (animState === 'fly_boost' || animState === 'fly_cruise') {
      // Superman horizontal villain flight pose
      targetTiltX = animState === 'fly_boost' ? 1.36 : 1.08;
      headPitch = -0.92;
      rShoulderX = -2.85;
      rShoulderZ = -0.08;
      lShoulderX = animState === 'fly_boost' ? -2.75 : 0.35;
      lShoulderZ = 0.15;
      lHipX = 0.18;
      rHipX = -0.1;
      lKneeX = 0.28;
      rKneeX = 0.12;
    } else if (animState === 'fly_hover') {
      // Menacing hovering supervillain pose (Homelander / Prototype silhouette)
      targetTiltX = 0.12;
      pelvis.position.y = 0.96 + Math.sin(elapsed * 3.2) * 0.05;
      lShoulderZ = 0.38;
      rShoulderZ = -0.38;
      lShoulderX = 0.22;
      rShoulderX = 0.22;
      lHipX = -0.18;
      rHipX = 0.14;
      lKneeX = 0.42;
      rKneeX = 0.16;
    } else if (animState === 'glide') {
      targetTiltX = 1.18;
      headPitch = -0.78;
      lShoulderZ = 1.32;
      rShoulderZ = -1.32;
      lShoulderX = -0.2;
      rShoulderX = -0.2;
    } else if (animState === 'swing') {
      targetTiltX = 0.45;
      rShoulderX = -2.4;
      lShoulderX = 0.65;
      lHipX = -0.55;
      lKneeX = 0.9;
      rHipX = 0.25;
      rKneeX = 0.35;
    } else if (animState === 'wall_run') {
      targetTiltX = 0.35;
      const s = Math.sin(elapsed * 14);
      lHipX = s * 0.75;
      rHipX = -s * 0.75;
      lShoulderX = -s * 0.7;
      rShoulderX = s * 0.7;
    } else if (animState === 'melee_1' || animState === 'melee_2' || animState === 'melee_3') {
      const punch = Math.sin(Math.min(1, p.meleeTimer * 5) * Math.PI);
      targetTiltX = 0.28 * punch;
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
      targetTiltX = -0.22;
      lShoulderZ = 1.25;
      rShoulderZ = -1.25;
      lShoulderX = -0.8;
      rShoulderX = -0.8;
    } else if (!grounded) {
      targetTiltX = Math.max(-0.35, Math.min(0.45, -vy * 0.015));
      lHipX = -0.45;
      lKneeX = 0.85;
      rHipX = 0.25;
      rKneeX = 0.3;
      lShoulderZ = 0.55;
      rShoulderZ = -0.55;
    } else if (speed > 0.6) {
      const stride = Math.sin(gaitPhase);
      const isRun = speed > 8.5;
      const amp = isRun ? 0.88 : 0.48;
      targetTiltX = isRun ? 0.22 : 0.08;
      lHipX = stride * amp;
      rHipX = -stride * amp;
      lKneeX = Math.max(0.05, -stride * amp * 1.05);
      rKneeX = Math.max(0.05, stride * amp * 1.05);
      lShoulderX = -stride * amp * 0.82;
      rShoulderX = stride * amp * 0.82;
      lElbowX = isRun ? -0.95 : -0.32;
      rElbowX = isRun ? -0.95 : -0.32;
      pelvis.position.y = 0.96 + Math.abs(Math.cos(gaitPhase)) * (isRun ? 0.05 : 0.025);
    } else {
      // Idle commanding villain stance
      pelvis.position.y = 0.96 + Math.sin(elapsed * 2.1) * 0.016;
      lShoulderZ = 0.16;
      rShoulderZ = -0.16;
    }

    // Laser Eyes posture flare: chin locked onto aim pitch, subtle fierce stance
    if (p.laserActive) {
      headPitch = THREE.MathUtils.clamp(-pitch * 0.85 - targetTiltX * 0.75, -1.1, 0.85);
      if (grounded && speed < 1.5) {
        lShoulderZ = 0.34;
        rShoulderZ = -0.34;
        targetTiltX = -0.1;
      }
    }

    root.rotation.y = yaw;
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

    // Hair flow based on speed
    hairTail.rotation.x = Math.min(0.9, speed * 0.03) + Math.sin(elapsed * 8) * 0.05;

    // First-person viewmodel bob
    if (fpViewModel.visible) {
      fpViewModel.position.y = Math.sin(gaitPhase * 2) * (grounded && speed > 1 ? 0.018 : 0.004);
      fpViewModel.position.z = p.meleeTimer > 0 ? -Math.sin(Math.min(1, p.meleeTimer * 6) * Math.PI) * 0.24 : 0;
    }

    // =========================================================================
    // COLLISION-PROOF VERLET CLOTH CAPE SIMULATION (3-Sphere Body Repulsion)
    // =========================================================================
    root.updateMatrixWorld(true);
    const bodyMatrix = bodyTilt.matrixWorld;

    // Compute world-space repulsion spheres & backward wind vector
    for (let s = 0; s < bodySpheres.length; s++) {
      bodySpheres[s].world.copy(bodySpheres[s].local).applyMatrix4(bodyMatrix);
    }

    // Local back direction of Cel in world space (-Z in rig space)
    Scratch.v3.set(0, 0, -1).transformDirection(bodyMatrix).normalize();

    // Detect initial spawn or teleport jump so cape NEVER stretches across the world!
    Scratch.v1.set(0, 1.53, -0.14).applyMatrix4(bodyMatrix);
    const collarCenter = capePos[Math.floor(CAPE_COLS / 2)];
    if (collarCenter.distanceToSquared(Scratch.v1) > 4.0) {
      for (let r = 0; r < CAPE_ROWS; r++) {
        const v = r / (CAPE_ROWS - 1);
        for (let c = 0; c < CAPE_COLS; c++) {
          const u = c / (CAPE_COLS - 1) - 0.5;
          const idx = r * CAPE_COLS + c;
          Scratch.v2
            .set(u * CAPE_W * (0.72 + v * 0.42), 1.53 - v * CAPE_H, -0.16 - v * 0.22)
            .applyMatrix4(bodyMatrix);
          capePos[idx].copy(Scratch.v2);
          capePrev[idx].copy(Scratch.v2);
        }
      }
    }

    const stepDt = Math.min(dt, 0.022);
    const windStrength = 3.2 + Math.min(22, speed * 0.65);

    for (let r = 0; r < CAPE_ROWS; r++) {
      for (let c = 0; c < CAPE_COLS; c++) {
        const idx = r * CAPE_COLS + c;
        if (r === 0) {
          // Pin top collar row cleanly to shoulders behind neck
          const u = c / (CAPE_COLS - 1) - 0.5;
          Scratch.v1.set(u * CAPE_W * 0.72, 1.53, -0.14).applyMatrix4(bodyMatrix);
          capePos[idx].copy(Scratch.v1);
          capePrev[idx].copy(Scratch.v1);
          continue;
        }
        const cur = capePos[idx];
        const prev = capePrev[idx];
        const dx = THREE.MathUtils.clamp((cur.x - prev.x) * 0.84, -0.35, 0.35);
        const dy = THREE.MathUtils.clamp((cur.y - prev.y) * 0.84, -0.35, 0.35);
        const dz = THREE.MathUtils.clamp((cur.z - prev.z) * 0.84, -0.35, 0.35);
        prev.copy(cur);

        // Gravity + trailing aerodynamic wind along Cel's back (-Z) + organic flutter
        const flutter = Math.sin(elapsed * 6.5 + r * 0.8 + c * 1.1) * 1.1;
        cur.x += dx + (Scratch.v3.x * windStrength - vx * 0.16 + flutter * 0.18) * stepDt * stepDt;
        cur.y += dy + (-14.0 + Scratch.v3.y * windStrength - vy * 0.12) * stepDt * stepDt;
        cur.z += dz + (Scratch.v3.z * windStrength - vz * 0.16 + flutter * 0.18) * stepDt * stepDt;

        // Keep cape above floor
        if (cur.y < floorY + 0.08) cur.y = floorY + 0.08;
      }
    }

    // Distance constraints + 3-sphere body repulsion (5 relaxation iterations)
    for (let iter = 0; iter < 5; iter++) {
      for (let r = 0; r < CAPE_ROWS; r++) {
        for (let c = 0; c < CAPE_COLS; c++) {
          const idx = r * CAPE_COLS + c;
          const p1 = capePos[idx];

          // Vertical constraint to row above (anchor-biased downward propagation eliminates stretch)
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

          // Horizontal constraint (slightly flaring wider toward bottom hem)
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

          // 3-Sphere Body Repulsion so cape NEVER clips through torso, pelvis, or thighs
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

    // Write simulated vertices to cape BufferGeometry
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
      scene.remove(root, capeMesh, leftBeam, rightBeam, laserImpactGroup, contactShadow, chargeRing, warpRing, webLine);
      capeGeo.dispose();
      beamCoreGeo.dispose();
      beamOuterGeo.dispose();
      webGeo.dispose();
    },
  };
}

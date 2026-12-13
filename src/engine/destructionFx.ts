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

export interface DestructionFxSystem {
  trauma: number;
  hitstopTimer: number;
  addTrauma: (amount: number, hitstopSec?: number) => void;
  setPhysicsMode: (mode: DestructionPhysicsMode) => void;
  setGroundHeightSampler: (fn: (x: number, z: number) => number) => void;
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
  sampleCameraShake: (elapsed: number) => { ox: number; oy: number; oz: number; roll: number };
  update: (dt: number, frustum?: THREE.Frustum | null, playerPos?: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Visceral multi-stage destruction engine:
 * - Crisp non-whiteout cinematic orange-crimson fireballs + bright amber detonation core
 * - Compact rising dark charcoal smoke plumes (never blinding the camera)
 * - Expanding glowing shockwave rings & warm amber dynamic blast light
 * - 160-pool physical tumbling concrete/steel/ember debris chunks with gravity & bounce
 * - Multi-frequency trauma^2 directional camera shake + roll + tactile hitstop
 */
export function createDestructionFx(scene: THREE.Scene): DestructionFxSystem {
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

  let trauma = 0;
  let hitstopTimer = 0;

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
    spawnExplosion,
    spawnDebrisBurst,
    spawnBuildingCollapseRubble,
    spawnCarExplosionParts,
    sampleCameraShake,
    update: updateDfx,
    dispose: () => {
      scene.remove(coreInst, fireInst, smokeInst, swInst, debInst, rubbleBoxInst, carWheelInst, flashLight);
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
    },
  };
}

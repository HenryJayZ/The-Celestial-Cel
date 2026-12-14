import * as THREE from 'three';
import { BossHudInfo, DifficultyMode } from '../game/types';
import {
  BEING_HAND_SIZE,
  BEING_MAX_HP_NORMAL,
  computeBeingMaxHp,
} from '../game/endgame';

/**
 * The Edge of the Universe and its sovereign, THE BEING OF THE END.
 *
 * Everything here is self-contained so the normal cosmic sandbox does not have
 * to know about the endgame. The engine owns the player, input and phase flow;
 * this module owns the colossal rig, throne, projectiles, boss health and the
 * final "mega Cel holding the universe" ascension tableau.
 */

export const EDGE_OF_UNIVERSE_POS = new THREE.Vector3(0, 0, -198000);
export const EDGE_ARENA_RADIUS = 26000;
const MEGA_CEL_OFFSET = new THREE.Vector3(0, 0, -24000);

interface BeingProjectile {
  group: THREE.Group;
  kind: 'blackhole' | 'planet';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  life: number;
  spin: number;
}

interface GravityWave {
  mesh: THREE.Mesh;
  radius: number;
  previous: number;
  max: number;
  life: number;
}

export interface BeingUpdateResult {
  playerDamage: number;
  gameOver: boolean;
  message?: string;
}

export interface BeingOfTheEnd {
  root: THREE.Group;
  setVisible: (visible: boolean) => void;
  startFight: (difficulty: DifficultyMode) => void;
  endFight: () => void;
  isFighting: () => boolean;
  applyDamage: (amount: number) => { killed: boolean; hp: number; maxHp: number };
  update: (dt: number, elapsed: number, playerPos: THREE.Vector3) => BeingUpdateResult;
  getBossHud: () => BossHudInfo | null;
  getPlayerSpawn: () => THREE.Vector3;
  getArenaCenter: () => THREE.Vector3;
  getAimPoint: () => THREE.Vector3;
  raycast: (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => number | null;
  startAscension: () => void;
  updateAscension: (progress: number, dt: number, elapsed: number) => void;
  applyAscensionCamera: (camera: THREE.PerspectiveCamera, progress: number) => void;
  endAscension: () => void;
  dispose: () => void;
}

function createGlowTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.28, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGalaxyTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;

  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.12, 'rgba(255,244,214,0.95)');
  core.addColorStop(0.34, 'rgba(255,186,110,0.5)');
  core.addColorStop(0.7, 'rgba(155,76,220,0.18)');
  core.addColorStop(1, 'rgba(40,12,80,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  ctx.globalCompositeOperation = 'lighter';
  const arms = 3;
  for (let i = 0; i < 2600; i++) {
    const arm = i % arms;
    const t = Math.pow(Math.random(), 0.62);
    const radius = 12 + t * size * 0.46;
    const angle = (arm / arms) * Math.PI * 2 + t * 5.6 + (Math.random() - 0.5) * 0.55;
    const x = cx + Math.cos(angle) * radius + (Math.random() - 0.5) * 16;
    const y = cy + Math.sin(angle) * radius * 0.72 + (Math.random() - 0.5) * 16;
    const tint = Math.random();
    const r = tint > 0.7 ? 255 : tint > 0.35 ? 190 : 145;
    const gch = tint > 0.7 ? 238 : tint > 0.35 ? 170 : 125;
    const b = tint > 0.7 ? 200 : 255;
    const alpha = 0.14 + Math.random() * 0.72;
    ctx.fillStyle = `rgba(${r},${gch},${b},${alpha})`;
    const s = Math.random() < 0.08 ? 2.4 : 0.8 + Math.random() * 1.1;
    ctx.fillRect(x, y, s, s);
  }

  const dust = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
  dust.addColorStop(0, 'rgba(255,230,190,0.16)');
  dust.addColorStop(0.45, 'rgba(140,90,255,0.08)');
  dust.addColorStop(1, 'rgba(20,5,45,0)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPlanetProjectileTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#fef3c7');
  grad.addColorStop(0.25, '#e07a3c');
  grad.addColorStop(0.5, '#8b3a2f');
  grad.addColorStop(0.76, '#3b1f2e');
  grad.addColorStop(1, '#120a1a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255,${140 + (i % 5) * 18},70,0.08)`;
    ctx.fillRect(0, (i * 6.3) % size, size, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRuneTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(255,214,150,0.9)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, size - 20, size - 20);
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const x = size / 2 + Math.cos(a) * 32;
    const y = size / 2 + Math.sin(a) * 32;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 12, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createBeingOfTheEnd(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): BeingOfTheEnd {
  const root = new THREE.Group();
  root.name = 'edge_of_the_universe_root';
  root.visible = false;
  scene.add(root);

  const ownedTextures: THREE.Texture[] = [
    createGlowTexture('rgba(255,255,255,1)', 'rgba(255,196,120,0.42)', 'rgba(120,40,180,0)'),
    createGalaxyTexture(),
    createPlanetProjectileTexture(),
    createRuneTexture(),
  ];
  const [glowTex, galaxyTex, planetTex, runeTex] = ownedTextures;

  const arena = new THREE.Group();
  arena.position.copy(EDGE_OF_UNIVERSE_POS);
  root.add(arena);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x0a0614,
    emissive: 0x2a0b47,
    emissiveIntensity: 0.55,
    roughness: 0.38,
    metalness: 0.86,
  });
  const robeMat = new THREE.MeshStandardMaterial({
    color: 0x120720,
    emissive: 0x4c1670,
    emissiveIntensity: 0.35,
    roughness: 0.7,
    metalness: 0.2,
    transparent: true,
    opacity: 0.94,
  });
  const goldMat = new THREE.MeshBasicMaterial({ color: 0xffd39a });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfff7e2 });
  const throneMat = new THREE.MeshStandardMaterial({
    color: 0x05030a,
    emissive: 0x170a2c,
    emissiveIntensity: 0.7,
    roughness: 0.34,
    metalness: 0.94,
  });
  const runeMat = new THREE.MeshBasicMaterial({
    map: runeTex,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // ---------------------------------------------------------------------
  // Throne — deliberately oversized so even the Being looks like a guest.
  // ---------------------------------------------------------------------
  const throne = new THREE.Group();
  throne.position.set(0, 0, -185);
  arena.add(throne);

  const addBox = (
    parent: THREE.Object3D,
    size: [number, number, number],
    pos: [number, number, number],
    mat: THREE.Material,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    mesh.position.set(...pos);
    parent.add(mesh);
    return mesh;
  };

  addBox(throne, [520, 46, 340], [0, -108, 40], throneMat);
  addBox(throne, [380, 26, 220], [0, -80, 60], throneMat);
  addBox(throne, [300, 420, 34], [0, 120, -125], throneMat);
  addBox(throne, [250, 300, 24], [0, 96, -106], robeMat);
  addBox(throne, [120, 34, 220], [-160, -18, 30], throneMat);
  addBox(throne, [120, 34, 220], [160, -18, 30], throneMat);
  addBox(throne, [42, 340, 42], [-205, 84, -96], throneMat);
  addBox(throne, [42, 340, 42], [205, 84, -96], throneMat);
  addBox(throne, [30, 220, 30], [-205, -36, 80], throneMat);
  addBox(throne, [30, 220, 30], [205, -36, 80], throneMat);

  const arch = new THREE.Mesh(
    new THREE.TorusGeometry(238, 8, 8, 64, Math.PI),
    goldMat,
  );
  arch.position.set(0, 318, -128);
  arch.rotation.z = 0;
  throne.add(arch);

  const runePanels: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(32, 46), runeMat);
    panel.position.set(0, 250 - i * 46, -107);
    throne.add(panel);
    runePanels.push(panel);
  }

  // Broken shards of the last universe, floating around the throne.
  const shardMat = new THREE.MeshStandardMaterial({
    color: 0x1a1028,
    emissive: 0x6d28d9,
    emissiveIntensity: 0.35,
    roughness: 0.6,
    metalness: 0.5,
  });
  const shards: THREE.Mesh[] = [];
  const shardCount = isSoftwareGl ? 12 : 28;
  for (let i = 0; i < shardCount; i++) {
    const a = (i / shardCount) * Math.PI * 2;
    const r = 330 + (i % 7) * 42;
    const shard = new THREE.Mesh(
      new THREE.TetrahedronGeometry(18 + (i % 5) * 9, 0),
      shardMat,
    );
    shard.position.set(Math.cos(a) * r, -120 + (i % 9) * 34, Math.sin(a) * r - 40);
    shard.rotation.set(i * 0.7, a, i * 1.3);
    throne.add(shard);
    shards.push(shard);
  }

  // ---------------------------------------------------------------------
  // The Being. Its hand is exactly nine Cel heights wide.
  // ---------------------------------------------------------------------
  const being = new THREE.Group();
  being.position.set(0, 120, 10);
  arena.add(being);

  const robe = new THREE.Mesh(new THREE.ConeGeometry(58, 132, 10, 1, true), robeMat);
  robe.position.y = 18;
  being.add(robe);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(25, 58, 6, 18), bodyMat);
  torso.position.y = 92;
  being.add(torso);

  addBox(being, [56, 16, 30], [0, 126, 0], bodyMat);

  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(16, 2), bodyMat);
  head.position.y = 158;
  being.add(head);

  const crown = new THREE.Mesh(new THREE.TorusGeometry(21, 2.4, 8, 40), goldMat);
  crown.position.y = 170;
  crown.rotation.x = Math.PI / 2;
  being.add(crown);

  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(2.6, 16, 5), goldMat);
    spike.position.set(Math.cos(a) * 20, 180, Math.sin(a) * 20);
    spike.rotation.z = Math.cos(a) * 0.22;
    spike.rotation.x = Math.sin(a) * 0.22;
    being.add(spike);
  }

  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(2.5, 8, 6), eyeMat);
  eyeL.position.set(-6.5, 161, 13.4);
  being.add(eyeL);
  const eyeR = new THREE.Mesh(new THREE.SphereGeometry(2.5, 8, 6), eyeMat);
  eyeR.position.set(6.5, 161, 13.4);
  being.add(eyeR);

  const chestCore = new THREE.Mesh(new THREE.SphereGeometry(7.5, 14, 10), eyeMat);
  chestCore.position.set(0, 106, 23);
  being.add(chestCore);

  const chestGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffd7a0,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  chestGlow.position.set(0, 106, 24);
  chestGlow.scale.setScalar(68);
  being.add(chestGlow);

  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 35, 128, 0);
    being.add(shoulder);

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 7.5, 40, 8), bodyMat);
    upper.position.y = -20;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -40;
    shoulder.add(elbow);
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 6, 34, 8), bodyMat);
    fore.position.y = -17;
    elbow.add(fore);

    const hand = new THREE.Group();
    hand.position.y = -35;
    elbow.add(hand);
    const palm = new THREE.Mesh(
      new THREE.BoxGeometry(BEING_HAND_SIZE, BEING_HAND_SIZE * 0.56, BEING_HAND_SIZE * 0.32),
      bodyMat,
    );
    hand.add(palm);
    for (let f = 0; f < 4; f++) {
      const finger = new THREE.Mesh(
        new THREE.BoxGeometry(
          BEING_HAND_SIZE * 0.15,
          BEING_HAND_SIZE * 0.48,
          BEING_HAND_SIZE * 0.15,
        ),
        bodyMat,
      );
      finger.position.set(
        -BEING_HAND_SIZE * 0.32 + f * BEING_HAND_SIZE * 0.21,
        -BEING_HAND_SIZE * 0.4,
        0,
      );
      hand.add(finger);
    }
    const jointGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xc084fc,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    jointGlow.position.set(0, -20, 0);
    jointGlow.scale.setScalar(46);
    shoulder.add(jointGlow);

    return { shoulder, elbow, hand };
  };

  const rightArm = makeArm(1);
  const leftArm = makeArm(-1);
  rightArm.shoulder.rotation.z = -0.24;
  leftArm.shoulder.rotation.z = 0.24;
  rightArm.elbow.rotation.z = -0.35;
  leftArm.elbow.rotation.z = 0.35;

  const aura = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0x9b5cff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  aura.position.set(0, 110, -30);
  aura.scale.setScalar(470);
  being.add(aura);

  // Visible light strands connecting the Being to its throne and to the rift.
  const strandGroup = new THREE.Group();
  arena.add(strandGroup);
  const strands: { line: THREE.Line; mat: THREE.LineBasicMaterial; phase: number }[] = [];
  const addStrand = (
    a: [number, number, number],
    b: [number, number, number],
    color: number,
    opacity: number,
  ) => {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...a),
      new THREE.Vector3(...b),
    ]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    strandGroup.add(line);
    strands.push({ line, mat, phase: Math.random() * Math.PI * 2 });
  };
  addStrand([35, 248, 10], [205, 204, -96], 0xffcf8a, 0.85);
  addStrand([-35, 248, 10], [-205, 204, -96], 0xffcf8a, 0.85);
  addStrand([18, 278, 10], [150, 320, -128], 0xd8b4fe, 0.7);
  addStrand([-18, 278, 10], [-150, 320, -128], 0xd8b4fe, 0.7);
  addStrand([0, 226, 18], [0, 200, -125], 0xffffff, 0.65);
  addStrand([0, 286, 0], [0, 2080, -26000], 0x7dd3fc, 0.38);
  addStrand([60, 240, 0], [2600, 1900, -30000], 0xc084fc, 0.3);
  addStrand([-60, 240, 0], [-2600, 1900, -30000], 0xc084fc, 0.3);

  // A ring of captive worlds orbiting the throne.
  const captive = new THREE.Group();
  captive.position.set(0, 250, -20);
  arena.add(captive);
  const captiveBodies: { mesh: THREE.Mesh; radius: number; speed: number; phase: number }[] = [];
  const captiveColors = [0x60a5fa, 0xf97316, 0xe879f9, 0x34d399, 0xfacc15];
  for (let i = 0; i < 5; i++) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(7 + (i % 3) * 3, 14, 10),
      new THREE.MeshStandardMaterial({
        color: captiveColors[i],
        emissive: captiveColors[i],
        emissiveIntensity: 0.35,
        roughness: 0.6,
      }),
    );
    captive.add(mesh);
    captiveBodies.push({
      mesh,
      radius: 96 + i * 18,
      speed: 0.18 + i * 0.035,
      phase: (i / 5) * Math.PI * 2,
    });
  }

  // The rift at the literal end of everything.
  const rift = new THREE.Mesh(
    new THREE.RingGeometry(5200, 6200, 96),
    new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  rift.position.set(0, 1500, -42000);
  arena.add(rift);
  const riftInner = new THREE.Mesh(
    new THREE.RingGeometry(3900, 4200, 96),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  riftInner.position.copy(rift.position);
  arena.add(riftInner);

  // ---------------------------------------------------------------------
  // Projectiles & gravity waves
  // ---------------------------------------------------------------------
  const projectiles: BeingProjectile[] = [];
  const waves: GravityWave[] = [];
  let active = false;
  let hp = BEING_MAX_HP_NORMAL;
  let maxHp = BEING_MAX_HP_NORMAL;
  let difficulty: DifficultyMode = 'normal';
  let attackTimer = 3.4;
  let windup = 0;
  let throwSide: 1 | -1 = 1;
  let hitFlash = 0;
  let waveTimer = 9;
  let elapsedLocal = 0;
  let ascending = false;

  const clearProjectiles = () => {
    for (const p of projectiles) arena.remove(p.group);
    projectiles.length = 0;
    for (const w of waves) arena.remove(w.mesh);
    waves.length = 0;
  };

  const spawnProjectile = (kind: 'blackhole' | 'planet') => {
    const group = new THREE.Group();
    const source = throwSide > 0 ? rightArm.hand : leftArm.hand;
    const localPos = new THREE.Vector3();
    source.getWorldPosition(localPos);
    arena.worldToLocal(localPos);

    if (kind === 'blackhole') {
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(9, 20, 14),
        new THREE.MeshBasicMaterial({ color: 0x000000 }),
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(12, 1.6, 8, 40),
        new THREE.MeshBasicMaterial({
          color: 0xffd7a0,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.rotation.x = Math.PI * 0.45;
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffb347,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      halo.scale.setScalar(90);
      group.add(core, ring, halo);
    } else {
      const planet = new THREE.Mesh(
        new THREE.SphereGeometry(13, 20, 14),
        new THREE.MeshStandardMaterial({
          map: planetTex,
          emissive: 0x4a1008,
          emissiveIntensity: 0.55,
          roughness: 0.7,
        }),
      );
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff8a4c,
          transparent: true,
          opacity: 0.6,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      halo.scale.setScalar(70);
      group.add(planet, halo);
    }

    group.position.copy(localPos);
    arena.add(group);
    projectiles.push({
      group,
      kind,
      pos: localPos.clone(),
      vel: new THREE.Vector3(0, 0, 1),
      radius: kind === 'blackhole' ? 22 : 14,
      life: 18,
      spin: (Math.random() - 0.5) * 2.4,
    });
    soundlessWhoosh(kind);
    throwSide = throwSide > 0 ? -1 : 1;
  };

  // Tiny local audio hook: the engine's SoundEngine is not available here.
  // A no-op keeps the module isolated while leaving a clear extension point.
  const soundlessWhoosh = (_kind: 'blackhole' | 'planet') => {};

  const spawnWave = () => {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(60, 4, 8, 64),
      new THREE.MeshBasicMaterial({
        color: 0xffb347,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(0, 150, -20);
    arena.add(mesh);
    waves.push({ mesh, radius: 60, previous: 0, max: 760, life: 3.2 });
  };

  const damageFlash = (amount: number) => {
    hitFlash = Math.min(1, hitFlash + Math.max(0.22, amount * 0.1));
  };

  // ---------------------------------------------------------------------
  // Mega Cel ascension tableau (post-defeat cutscene)
  // ---------------------------------------------------------------------
  const mega = new THREE.Group();
  mega.name = 'mega_cel_ascension';
  mega.position.copy(EDGE_OF_UNIVERSE_POS).add(MEGA_CEL_OFFSET);
  mega.visible = false;
  root.add(mega);

  const megaBodyMat = new THREE.MeshStandardMaterial({
    color: 0x0a0616,
    emissive: 0x4a1670,
    emissiveIntensity: 0.55,
    roughness: 0.4,
    metalness: 0.7,
  });
  const megaGold = new THREE.MeshBasicMaterial({ color: 0xffe0a8 });

  const megaRobe = new THREE.Mesh(
    new THREE.ConeGeometry(2100, 4200, 14, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0x140626,
      emissive: 0x5b21b6,
      emissiveIntensity: 0.3,
      transparent: true,
      opacity: 0.9,
      roughness: 0.8,
    }),
  );
  megaRobe.position.y = 1200;
  mega.add(megaRobe);

  const megaTorso = new THREE.Mesh(new THREE.CapsuleGeometry(760, 2200, 8, 20), megaBodyMat);
  megaTorso.position.y = 2800;
  mega.add(megaTorso);

  const megaHead = new THREE.Mesh(new THREE.IcosahedronGeometry(560, 3), megaBodyMat);
  megaHead.position.y = 5000;
  mega.add(megaHead);

  const megaCrown = new THREE.Mesh(new THREE.TorusGeometry(700, 58, 8, 64), megaGold);
  megaCrown.position.y = 5420;
  megaCrown.rotation.x = Math.PI / 2;
  mega.add(megaCrown);

  const megaHalo = new THREE.Mesh(
    new THREE.TorusGeometry(980, 34, 8, 72),
    new THREE.MeshBasicMaterial({
      color: 0xffd28a,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  megaHalo.position.set(0, 5260, -420);
  megaHalo.rotation.x = 0.18;
  mega.add(megaHalo);

  const megaEyeL = new THREE.Mesh(new THREE.SphereGeometry(62, 12, 8), eyeMat);
  megaEyeL.position.set(-180, 5060, 470);
  mega.add(megaEyeL);
  const megaEyeR = new THREE.Mesh(new THREE.SphereGeometry(62, 12, 8), eyeMat);
  megaEyeR.position.set(180, 5060, 470);
  mega.add(megaEyeR);

  const megaArmL = new THREE.Mesh(new THREE.CylinderGeometry(210, 300, 2200, 10), megaBodyMat);
  megaArmL.position.set(-1250, 3200, 220);
  megaArmL.rotation.z = 0.28;
  mega.add(megaArmL);
  const megaArmR = new THREE.Mesh(new THREE.CylinderGeometry(210, 300, 1900, 10), megaBodyMat);
  megaArmR.position.set(1250, 3350, 500);
  megaArmR.rotation.z = -0.5;
  megaArmR.rotation.x = 0.22;
  mega.add(megaArmR);

  const megaHand = new THREE.Mesh(new THREE.BoxGeometry(900, 520, 400), megaBodyMat);
  megaHand.position.set(1700, 2480, 1100);
  mega.add(megaHand);

  const universeOrb = new THREE.Mesh(
    new THREE.SphereGeometry(1250, 48, 32),
    new THREE.MeshBasicMaterial({
      map: galaxyTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
    }),
  );
  universeOrb.position.set(1750, 2950, 1200);
  mega.add(universeOrb);

  const universeGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffe6be,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  universeGlow.position.copy(universeOrb.position);
  universeGlow.scale.setScalar(5200);
  mega.add(universeGlow);

  const universeShell = new THREE.Mesh(
    new THREE.SphereGeometry(1600, 40, 26),
    new THREE.MeshBasicMaterial({
      color: 0x8b5cf6,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      wireframe: true,
      depthWrite: false,
    }),
  );
  universeShell.position.copy(universeOrb.position);
  mega.add(universeShell);

  const universeDust = new THREE.Group();
  universeDust.position.copy(universeOrb.position);
  mega.add(universeDust);
  const dustGeo = new THREE.BufferGeometry();
  const dustCount = isSoftwareGl ? 260 : 1100;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    const v = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
    ).normalize();
    const r = 1450 + Math.random() * 900;
    dustPos[i * 3] = v.x * r;
    dustPos[i * 3 + 1] = v.y * r;
    dustPos[i * 3 + 2] = v.z * r;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xfff3d6,
    size: 18,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  universeDust.add(new THREE.Points(dustGeo, dustMat));

  const megaAura = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xa855f7,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  megaAura.position.set(0, 3000, -400);
  megaAura.scale.setScalar(9000);
  mega.add(megaAura);

  // ---------------------------------------------------------------------
  // Public behaviour
  // ---------------------------------------------------------------------
  const startFight = (mode: DifficultyMode) => {
    difficulty = mode;
    maxHp = computeBeingMaxHp(mode);
    hp = maxHp;
    active = true;
    ascending = false;
    attackTimer = 3.4;
    windup = 0;
    waveTimer = 9;
    hitFlash = 0;
    elapsedLocal = 0;
    being.visible = true;
    being.scale.setScalar(1);
    being.position.set(0, 120, 10);
    being.rotation.set(0, 0, 0);
    throne.visible = true;
    rigVisible(true, true);
    mega.visible = false;
    clearProjectiles();
    root.visible = true;
  };

  const rigVisible = (beingVisible: boolean, throneVisible: boolean) => {
    being.visible = beingVisible;
    throne.visible = throneVisible;
    captive.visible = beingVisible;
    strandGroup.visible = beingVisible;
    rift.visible = true;
    riftInner.visible = true;
  };

  const endFight = () => {
    active = false;
    ascending = false;
    clearProjectiles();
    mega.visible = false;
    root.visible = false;
  };

  const applyDamage = (amount: number) => {
    if (!active || hp <= 0 || !Number.isFinite(amount) || amount <= 0) {
      return { killed: false, hp, maxHp };
    }
    hp = Math.max(0, hp - amount);
    damageFlash(amount);
    if (hp <= 0) {
      active = false;
      return { killed: true, hp: 0, maxHp };
    }
    return { killed: false, hp, maxHp };
  };

  const playerLocal = new THREE.Vector3();
  const handWorld = new THREE.Vector3();
  const chestWorld = new THREE.Vector3();
  const headWorld = new THREE.Vector3();
  const aimWorld = new THREE.Vector3();

  const update = (dt: number, elapsed: number, playerPos: THREE.Vector3): BeingUpdateResult => {
    elapsedLocal += dt;
    if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - dt * 2.6);
    bodyMat.emissiveIntensity = 0.55 + hitFlash * 2.4;
    chestCore.scale.setScalar(1 + Math.sin(elapsed * 4.2) * 0.12 + hitFlash * 0.4);
    (chestGlow.material as THREE.SpriteMaterial).opacity = 0.72 + Math.sin(elapsed * 3.1) * 0.14;

    // Ambient animation always runs so the arena feels alive during cutscenes.
    being.position.y = 120 + Math.sin(elapsed * 0.8) * 4.5;
    torso.rotation.z = Math.sin(elapsed * 0.52) * 0.035;
    head.rotation.y = Math.sin(elapsed * 0.4) * 0.16;
    head.rotation.x = Math.sin(elapsed * 0.31) * 0.06;
    crown.rotation.z += dt * 0.28;
    aura.material.opacity = 0.36 + Math.sin(elapsed * 1.4) * 0.08;
    aura.scale.setScalar(470 + Math.sin(elapsed * 1.1) * 22);

    for (const s of strands) {
      s.mat.opacity = 0.3 + (Math.sin(elapsed * 2.4 + s.phase) * 0.5 + 0.5) * 0.65;
    }
    for (let i = 0; i < runePanels.length; i++) {
      const p = runePanels[i];
      (p.material as THREE.MeshBasicMaterial).opacity =
        0.25 + (Math.sin(elapsed * 1.8 + i * 0.9) * 0.5 + 0.5) * 0.5;
    }
    for (let i = 0; i < captiveBodies.length; i++) {
      const b = captiveBodies[i];
      const a = b.phase + elapsed * b.speed;
      b.mesh.position.set(Math.cos(a) * b.radius, Math.sin(elapsed * 0.4 + i) * 10, Math.sin(a) * b.radius);
      b.mesh.rotation.y += dt * 0.8;
    }
    for (const shard of shards) {
      shard.rotation.x += dt * 0.12;
      shard.rotation.y += dt * 0.08;
    }
    rift.rotation.z += dt * 0.015;
    riftInner.rotation.z -= dt * 0.022;

    if (!active) return { playerDamage: 0, gameOver: false };

    // --- Attack rhythm -------------------------------------------------
    if (windup > 0) {
      windup = Math.max(0, windup - dt);
      const raise = 1 - windup / 0.85;
      rightArm.shoulder.rotation.x = -Math.min(1, raise) * 1.25;
      rightArm.elbow.rotation.x = -Math.min(1, raise) * 0.55;
      if (windup <= 0.62) {
        const kind: 'blackhole' | 'planet' = Math.random() < 0.58 ? 'blackhole' : 'planet';
        spawnProjectile(kind);
      }
    } else {
      rightArm.shoulder.rotation.x += (Math.sin(elapsed * 0.7) * 0.05 - rightArm.shoulder.rotation.x) * Math.min(1, dt * 3);
      rightArm.elbow.rotation.x += (-0.09 - rightArm.elbow.rotation.x) * Math.min(1, dt * 3);
      attackTimer -= dt;
      if (attackTimer <= 0) {
        windup = 0.85;
        attackTimer = difficulty === 'insane' ? 2.25 : 3.55;
      }
    }
    leftArm.shoulder.rotation.x = Math.sin(elapsed * 0.6 + 1.4) * 0.18;
    leftArm.elbow.rotation.x = Math.sin(elapsed * 0.5) * 0.12;

    // --- Projectiles ---------------------------------------------------
    arena.worldToLocal(playerLocal.copy(playerPos));
    let damage = 0;
    let gameOver = false;
    let message: string | undefined;
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.life -= dt;
      const dx = playerLocal.x - p.pos.x;
      const dy = playerLocal.y - p.pos.y;
      const dz = playerLocal.z - p.pos.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const speed = (p.kind === 'blackhole' ? 210 : 165) * (difficulty === 'insane' ? 1.35 : 1);
      const desired = new THREE.Vector3(dx / dist, dy / dist, dz / dist).multiplyScalar(speed);
      p.vel.lerp(desired, Math.min(1, dt * 1.9));
      p.pos.addScaledVector(p.vel, dt);
      p.group.position.copy(p.pos);
      p.group.rotation.y += dt * p.spin;
      p.group.rotation.x += dt * p.spin * 0.6;

      const hitRadius = p.radius + 22;
      if (dist < hitRadius) {
        if (p.kind === 'blackhole') {
          gameOver = true;
          message = 'THE BEING HURLS A SINGULARITY — CEL IS TRAPPED BEYOND TIME';
        } else {
          damage += 26;
          message = 'A THROWN WORLD SLAMS INTO CEL';
        }
        arena.remove(p.group);
        projectiles.splice(i, 1);
        continue;
      }
      if (p.life <= 0) {
        arena.remove(p.group);
        projectiles.splice(i, 1);
      }
    }

    // --- Gravity wave --------------------------------------------------
    waveTimer -= dt;
    if (waveTimer <= 0) {
      waveTimer = difficulty === 'insane' ? 7.5 : 11.5;
      spawnWave();
    }
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      w.previous = w.radius;
      w.radius = Math.min(w.max, w.radius + dt * 280);
      w.life -= dt;
      w.mesh.scale.setScalar(w.radius / 60);
      (w.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - w.radius / w.max) * 0.8);
      const d = Math.hypot(playerLocal.x, playerLocal.y - 150, playerLocal.z);
      if (d >= w.previous && d <= w.radius && d < w.max) {
        damage += 16;
        message = 'THE BEING\'S GRAVITY WAVE CRUSHES CEL';
      }
      if (w.life <= 0 || w.radius >= w.max) {
        arena.remove(w.mesh);
        waves.splice(i, 1);
      }
    }

    return { playerDamage: damage, gameOver, message };
  };

  const getBossHud = (): BossHudInfo | null => {
    if (!active || hp <= 0) return null;
    const pct = (hp / Math.max(1, maxHp)) * 100;
    return {
      name: 'THE BEING OF THE END',
      title: 'SOVEREIGN OF THE FINAL HORIZON',
      hp,
      maxHp,
      shieldHp: 0,
      maxShieldHp: 0,
      phaseHint:
        pct > 66
          ? 'TOSSING SINGULARITIES'
          : pct > 33
            ? 'THE THRONE AWAKENS'
            : 'FINAL HORIZON COLLAPSE',
      telegraph: 'dodge_red',
    };
  };

  const getPlayerSpawn = () =>
    new THREE.Vector3(
      EDGE_OF_UNIVERSE_POS.x,
      EDGE_OF_UNIVERSE_POS.y + 190,
      EDGE_OF_UNIVERSE_POS.z + 320,
    );

  const getArenaCenter = () => EDGE_OF_UNIVERSE_POS.clone();

  const getAimPoint = () => {
    torso.getWorldPosition(aimWorld);
    return aimWorld.clone();
  };

  const sphereA = new THREE.Sphere();
  const sphereB = new THREE.Sphere();
  const ray = new THREE.Ray();
  const rayHit = new THREE.Vector3();

  const raycast = (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number | null => {
    if (!active && !ascending) return null;
    torso.getWorldPosition(chestWorld);
    head.getWorldPosition(headWorld);
    sphereA.center.copy(chestWorld);
    sphereA.radius = 105;
    sphereB.center.copy(headWorld);
    sphereB.radius = 34;
    ray.origin.copy(origin);
    ray.direction.copy(dir).normalize();
    let best: number | null = null;
    for (const sphere of [sphereA, sphereB]) {
      const hit = ray.intersectSphere(sphere, rayHit);
      if (!hit) continue;
      const dist = origin.distanceTo(hit);
      if (dist <= maxDist && (best === null || dist < best)) best = dist;
    }
    return best;
  };

  const startAscension = () => {
    active = false;
    ascending = true;
    clearProjectiles();
    being.visible = true;
    being.scale.setScalar(1);
    being.position.set(0, 120, 10);
    throne.visible = true;
    mega.visible = false;
    rigVisible(true, true);
    root.visible = true;
  };

  const updateAscension = (progress: number, dt: number, elapsed: number) => {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    elapsedLocal += dt;
    const collapse = THREE.MathUtils.clamp((p - 0.06) / 0.3, 0, 1);
    being.scale.setScalar(Math.max(0.001, 1 - collapse));
    being.rotation.y += dt * (0.6 + collapse * 5.2);
    hitFlash = Math.max(hitFlash, collapse * 0.8);
    bodyMat.emissiveIntensity = 0.55 + hitFlash * 3.4;
    chestCore.scale.setScalar(1 + collapse * 5.2);
    (chestGlow.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.72 + collapse * 0.28);

    for (const s of strands) {
      s.mat.opacity = 0.25 + Math.sin(elapsed * 9 + s.phase) * 0.25 + collapse * 0.5;
    }
    if (p >= 0.32) being.visible = false;

    mega.visible = p >= 0.4;
    if (mega.visible) {
      const t = THREE.MathUtils.clamp((p - 0.4) / 0.6, 0, 1);
      const eased = t * t * (3 - 2 * t);
      mega.scale.setScalar(0.62 + eased * 0.38);
      mega.rotation.y = -0.32 + eased * 0.22 + Math.sin(elapsed * 0.12) * 0.02;
      universeOrb.rotation.y += dt * 0.16;
      universeShell.rotation.y -= dt * 0.1;
      universeDust.rotation.y += dt * 0.22;
      universeDust.rotation.x += dt * 0.05;
      (universeGlow.material as THREE.SpriteMaterial).opacity = 0.5 + Math.sin(elapsed * 1.6) * 0.12;
      universeGlow.scale.setScalar(5000 + Math.sin(elapsed * 1.1) * 320);
      megaAura.material.opacity = 0.42 + Math.sin(elapsed * 0.9) * 0.1;
    }
    if (p >= 0.4) throne.visible = false;
  };

  const cutsceneFrom = new THREE.Vector3();
  const cutsceneTo = new THREE.Vector3();
  const cutsceneLook = new THREE.Vector3();

  const applyAscensionCamera = (camera: THREE.PerspectiveCamera, progress: number) => {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    if (p < 0.42) {
      const t = p / 0.42;
      const orbit = Math.sin(t * Math.PI * 1.4) * 0.35;
      camera.position.set(
        EDGE_OF_UNIVERSE_POS.x + Math.sin(orbit) * 120,
        EDGE_OF_UNIVERSE_POS.y + 235 + t * 130 + Math.sin(t * Math.PI) * 40,
        EDGE_OF_UNIVERSE_POS.z + 560 - t * 300,
      );
      camera.lookAt(
        EDGE_OF_UNIVERSE_POS.x,
        EDGE_OF_UNIVERSE_POS.y + 235,
        EDGE_OF_UNIVERSE_POS.z,
      );
      return;
    }
    const t = THREE.MathUtils.clamp((p - 0.42) / 0.58, 0, 1);
    const eased = t * t * (3 - 2 * t);
    cutsceneFrom.set(
      EDGE_OF_UNIVERSE_POS.x,
      EDGE_OF_UNIVERSE_POS.y + 330,
      EDGE_OF_UNIVERSE_POS.z + 300,
    );
    cutsceneTo.set(
      EDGE_OF_UNIVERSE_POS.x + 2400,
      EDGE_OF_UNIVERSE_POS.y + 4700,
      EDGE_OF_UNIVERSE_POS.z - 14500,
    );
    camera.position.lerpVectors(cutsceneFrom, cutsceneTo, eased);
    cutsceneLook.set(
      EDGE_OF_UNIVERSE_POS.x + 400,
      EDGE_OF_UNIVERSE_POS.y + 3000,
      EDGE_OF_UNIVERSE_POS.z - 23800,
    );
    camera.lookAt(cutsceneLook);
  };

  const endAscension = () => {
    ascending = false;
    mega.visible = false;
    being.visible = false;
    throne.visible = false;
    root.visible = false;
    clearProjectiles();
  };

  const dispose = () => {
    clearProjectiles();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else if (mat) {
        mat.dispose();
      }
    });
    for (const tex of ownedTextures) tex.dispose();
    scene.remove(root);
  };

  return {
    root,
    setVisible: (visible: boolean) => {
      root.visible = visible;
    },
    startFight,
    endFight,
    isFighting: () => active,
    applyDamage,
    update,
    getBossHud,
    getPlayerSpawn,
    getArenaCenter,
    getAimPoint,
    raycast,
    startAscension,
    updateAscension,
    applyAscensionCamera,
    endAscension,
    dispose,
  };
}

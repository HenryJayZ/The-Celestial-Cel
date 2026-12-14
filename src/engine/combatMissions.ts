import * as THREE from 'three';
import {
  BossHudInfo,
  BossMechanicPhase,
  DifficultyMode,
  EnemyKind,
  MissionDef,
  TelegraphType,
  UpgradeState,
} from '../game/types';
import {
  computeAttackDamage,
  getDifficultyMultipliers,
  getRoadSurface,
  MISSIONS,
  resolveCopVehicleSeparation,
  SHADOW_CEL_MISSIONS,
  shouldEnemyStayAggro,
} from '../game/worldMath';
import { LivingWorld } from './livingWorld';
import { setCulledGroupVisible } from './renderUtils';
import { SoundEngine } from './audio';

interface ArticulatedEnemyRig {
  torso?: THREE.Object3D;
  head?: THREE.Object3D;
  leftArm?: THREE.Object3D;
  rightArm?: THREE.Object3D;
  extraArms?: THREE.Object3D[];
  leftLeg?: THREE.Object3D;
  rightLeg?: THREE.Object3D;
  wings?: THREE.Object3D[];
  tailSegs?: THREE.Object3D[];
  halo?: THREE.Object3D;
  muzzleFlash?: THREE.Mesh;
}

export interface EnemyUnit {
  id: string;
  kind: EnemyKind;
  name: string;
  title: string;
  isBoss: boolean;
  missionId?: string;
  group: THREE.Group;
  rig: ArticulatedEnemyRig;
  shieldMesh?: THREE.Mesh;
  telegraphRing: THREE.Mesh;
  pylons: Array<{ mesh: THREE.Mesh; hp: number; alive: boolean; angle: number }>;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  walkPhase: number;
  muzzleTimer: number;
  phaseShiftTimer: number;
  hp: number;
  maxHp: number;
  shieldHp: number;
  maxShieldHp: number;
  bossPhase: BossMechanicPhase;
  staggerTimer: number;
  telegraph: TelegraphType;
  telegraphTimer: number;
  attackCooldown: number;
  hitFlashTimer: number;
  koTimer: number;
  corpseTimer: number; // 300s (5 min) persistence for defeated bodies until Clear Props
  dead: boolean;
  aggroed: boolean;
  patrolAngle: number;
  radius: number;
  height: number;
  // --- Singularity event-horizon mechanics (only used by boss_singularity) ---
  mechKind: number;       // 0 idle, 1 gravity, 2 collapse, 3 orbs, 4 beam sweep, 5 phase rifts
  mechSeq: number;        // deterministic cycle counter
  mechTimer: number;      // total remaining duration of current mechanic
  mechWindup: number;     // remaining telegraph time before the mechanic fires
  mechCd: number;         // cooldown until the next mechanic
  mechTick: number;       // per-mechanic payload/hit tick accumulator
  shieldRegenTimer: number;
  regenTimer: number;
  beamAngle: number;
  desperation: boolean;
}

interface EnemyProjectile {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  damage: number;
  kind: 'bolt' | 'orb';
  radius: number;
  homing: number;
  poolIndex?: number;
}

export interface CombatSystem {
  enemies: EnemyUnit[];
  missions: MissionDef[];
  villainMissions: MissionDef[];
  activeMission: MissionDef | null;
  missionEngaged: boolean;
  lockedTarget: EnemyUnit | null;
  singularityArenaActive: boolean;
  startMission: (missionId: string, autoEngage?: boolean) => MissionDef | null;
  startVillainMission: (missionId: string, autoEngage?: boolean) => MissionDef | null;
  engageActiveMission: () => MissionDef | null;
  restartActiveMission: (reEngage?: boolean) => void;
  spawnSingularityArena: (cx: number, cy: number, cz: number) => EnemyUnit;
  clearSingularityArena: () => void;
  setDifficulty: (mode: DifficultyMode) => void;
  setPlayerPowerScale: (playerMaxHp: number, upgradeTotal: number) => void;
  cycleLockOn: (playerX: number, playerY: number, playerZ: number, camDir: THREE.Vector3) => EnemyUnit | null;
  lockOnTarget: (enemy: EnemyUnit | null) => void;
  clearLockOn: () => void;
  neutralizeStreetAggro: () => void;
  applyAttackToEnemy: (
    enemy: EnemyUnit,
    baseDamage: number,
    attackKind:
      | 'melee'
      | 'laser_eyes'
      | 'super_laser'
      | 'tendrils'
      | 'bio_slam'
      | 'devastator'
      | 'thrown_car'
      | 'parry_counter'
      | 'heli_missile',
    attackerX: number,
    attackerZ: number,
    upgrades: UpgradeState,
  ) => { killed: boolean; feedback: string; scoreGain: number };
  triggerTendrilVfx: (origin: THREE.Vector3, targets: THREE.Vector3[]) => void;
  triggerBioSpikesVfx: (x: number, y: number, z: number) => void;
  getActiveBossHud: () => BossHudInfo | null;
  spawnNotorietySquad: (playerX: number, playerZ: number, notoriety: number) => void;
  spawnSnitchResponse: (x: number, z: number, notoriety: number) => void;
  clearCorpses: () => void;
  update: (params: {
    dt: number;
    elapsed: number;
    playerX: number;
    playerY: number;
    playerZ: number;
    playerParryActive: boolean;
    playerInvuln: boolean;
    notoriety?: number;
    frustum?: THREE.Frustum | null;
    renderDistance?: number;
    onPlayerHit: (damage: number, parried: boolean, attacker: EnemyUnit | null) => void;
    /** Drags Cel toward the Singularity during a telegraphed gravity-well pull. */
    onGravityPull?: (pullX: number, pullZ: number, strength: number, dt: number) => void;
    onMissionComplete: (mission: MissionDef) => void;
  }) => void;
  dispose: () => void;
}

const CORPSE_PERSISTENCE_SEC = 300; // 5 minutes!

const BOSS_TEX_CACHE = new Map<EnemyKind, THREE.CanvasTexture>();

/**
 * Generates a unique, cached 256x256 procedural PBR armor/scale/circuit/filigree
 * texture for each of the 9 boss archetypes so every boss looks genuinely bespoke.
 */
function getBossGeneratedTexture(kind: EnemyKind): THREE.CanvasTexture | null {
  const cached = BOSS_TEX_CACHE.get(kind);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;

  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  if (kind === 'boss_titan') {
    // Hex-plated white-titanium reactor armor with cyan coolant seams
    ctx.fillStyle = '#d2dfee';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    for (let y = 0; y < 256; y += 32) {
      for (let x = 0; x < 256; x += 32) {
        const ox = (y / 32) % 2 === 0 ? 0 : 16;
        ctx.fillStyle = ((x + y) / 32) % 2 === 0 ? '#e6eef8' : '#b8c8dc';
        ctx.fillRect(x + ox - 12, y + 4, 24, 24);
        ctx.strokeRect(x + ox - 12, y + 4, 24, 24);
      }
    }
  } else if (kind === 'boss_valkyrie') {
    // Stealth carbon-chevron aircraft hull with amber hazard stripes
    ctx.fillStyle = '#1c2434';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 6;
    for (let i = -256; i < 512; i += 28) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 128, 128);
      ctx.lineTo(i, 256);
      ctx.stroke();
    }
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 114, 256, 12);
    ctx.fillStyle = '#0f172a';
    for (let x = 0; x < 256; x += 24) ctx.fillRect(x, 114, 10, 12);
  } else if (kind === 'boss_behemoth') {
    // Cracked magma-veined obsidian juggernaut carapace
    ctx.fillStyle = '#18161c';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 4;
    for (let i = 0; i < 16; i++) {
      const y = i * 16 + 8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 32; x <= 256; x += 32) {
        ctx.lineTo(x, y + Math.sin(x * 0.1 + i * 1.7) * 14);
      }
      ctx.stroke();
    }
  } else if (kind === 'boss_eclipse') {
    // Cosmic gravitational ring circuitry with magenta-crimson starlight arcs
    ctx.fillStyle = '#140c24';
    ctx.fillRect(0, 0, 256, 256);
    for (let r = 24; r < 150; r += 22) {
      ctx.strokeStyle = r % 44 === 0 ? '#ff3b5c' : '#c084fc';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(128, 128, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (kind === 'boss_oni') {
    // Ornate gilded lacquered Samurai lamellar scales (Kozane) with crimson cords
    ctx.fillStyle = '#b8860b';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 24) {
      ctx.fillStyle = y % 48 === 0 ? '#fde68a' : '#d97706';
      ctx.fillRect(0, y + 2, 256, 16);
      ctx.fillStyle = '#991b1b';
      for (let x = 0; x < 256; x += 32) {
        ctx.fillRect(x + 8, y, 6, 24);
      }
    }
  } else if (kind === 'boss_leviathan') {
    // Iridescent emerald-black cyber dragon scales
    ctx.fillStyle = '#0c1b18';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 22) {
      for (let x = 0; x < 256; x += 26) {
        const ox = (y / 22) % 2 === 0 ? 0 : 13;
        ctx.fillStyle = '#134e4a';
        ctx.beginPath();
        ctx.arc(x + ox, y, 13, 0, Math.PI);
        ctx.fill();
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  } else if (kind === 'boss_phantom') {
    // Spectral violet phase-glitch weave & ethereal runes
    ctx.fillStyle = '#110a1f';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 14) {
      ctx.fillStyle = y % 28 === 0 ? 'rgba(192,132,252,0.45)' : 'rgba(126,34,206,0.28)';
      ctx.fillRect((y * 19) % 180, y, 96, 6);
    }
    ctx.strokeStyle = '#e879f9';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, 220, 220);
  } else if (kind === 'boss_overlord') {
    // Sovereign black-and-gold celestial filigree plates with crimson runes
    ctx.fillStyle = '#0b0c12';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 5;
    for (let i = 0; i < 256; i += 64) {
      ctx.strokeRect(i + 6, 6, 52, 244);
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
    ctx.fillStyle = '#ff2b57';
    for (let y = 32; y < 256; y += 64) {
      for (let x = 32; x < 256; x += 64) {
        ctx.fillRect(x - 6, y - 6, 12, 12);
      }
    }
  } else if (kind === 'boss_shadow_cel') {
    // Dark Cel mirror-symbiote crimson-veined obsidian suit weave
    ctx.fillStyle = '#14061c';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      for (let x = 0; x < 256; x += 16) {
        const ox = (y / 16) % 2 === 0 ? 0 : 8;
        ctx.fillStyle = 'rgba(88, 28, 135, 0.42)';
        ctx.fillRect(x + ox - 5, y - 5, 10, 10);
      }
    }
    ctx.strokeStyle = '#ff1e4d';
    ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i * 32 + 16);
      ctx.quadraticCurveTo(128, i * 32 + (i % 2 === 0 ? 34 : -2), 256, i * 32 + 16);
      ctx.stroke();
    }
  } else {
    // High-detail SWAT / Tactical Police Kevlar vest, chest badge, utility belt & armor seams!
    ctx.fillStyle = kind === 'riot_charger' ? '#1e283b' : '#243248';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 8) {
      for (let x = 0; x < 256; x += 8) {
        ctx.fillStyle = (x + y) % 16 === 0 ? 'rgba(10,14,24,0.34)' : 'rgba(180,210,255,0.08)';
        ctx.fillRect(x, y, 4, 4);
      }
    }
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 28, 216, 138);
    ctx.fillStyle = '#334155';
    ctx.fillRect(28, 36, 94, 122);
    ctx.fillRect(134, 36, 94, 122);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(48, 52, 24, 28); // Metallic Police Shield Badge
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(152, 60, 56, 12); // Reflective SWAT Tactical Bar
    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 182, 256, 28); // Duty belt
    ctx.fillStyle = '#e5b94c';
    ctx.fillRect(110, 186, 36, 20); // Belt buckle
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(kind.startsWith('boss_') ? 2 : 1, kind.startsWith('boss_') ? 2 : 1);
  BOSS_TEX_CACHE.set(kind, tex);
  return tex;
}

function buildEnemyVisual(kind: EnemyKind, isSoftwareGl: boolean): {
  group: THREE.Group;
  rig: ArticulatedEnemyRig;
  shieldMesh?: THREE.Mesh;
  telegraphRing: THREE.Mesh;
  radius: number;
  height: number;
} {
  const group = new THREE.Group();
  const rig: ArticulatedEnemyRig = {};
  let shieldMesh: THREE.Mesh | undefined;
  let radius = 0.7;
  let height = 2.0;

  const bossTex = getBossGeneratedTexture(kind);
  const darkArmor = new THREE.MeshStandardMaterial({
    color: bossTex ? 0xffffff : 0x1a2232,
    ...(bossTex ? { map: bossTex } : {}),
    roughness: 0.32,
    metalness: 0.72,
  });
  const obsidianMat = new THREE.MeshStandardMaterial({
    color: bossTex ? 0xd8dce6 : 0x11131a,
    ...(bossTex ? { map: bossTex } : {}),
    roughness: 0.26,
    metalness: 0.8,
  });
  const whiteArmor = new THREE.MeshStandardMaterial({
    color: bossTex && kind === 'boss_titan' ? 0xffffff : 0xdbe5f2,
    ...(kind === 'boss_titan' && bossTex ? { map: bossTex } : {}),
    roughness: 0.28,
    metalness: 0.65,
  });
  const gunMetal = new THREE.MeshStandardMaterial({ color: 0x2b323d, roughness: 0.38, metalness: 0.85 });
  const cyanCore = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 2.3 });
  const amberCore = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 2.4 });
  const crimsonCore = new THREE.MeshStandardMaterial({ color: 0xff3b5c, emissive: 0xff1e4d, emissiveIntensity: 2.6 });
  const violetCore = new THREE.MeshStandardMaterial({ color: 0xc084fc, emissive: 0xa855f7, emissiveIntensity: 2.5 });
  const emeraldCore = new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x10b981, emissiveIntensity: 2.4 });
  const mirrorGoldMat = new THREE.MeshStandardMaterial({
    color: 0xfde68a,
    ...((kind === 'boss_oni' || kind === 'boss_overlord') && bossTex ? { map: bossTex } : {}),
    emissive: 0xb45309,
    emissiveIntensity: 0.55,
    roughness: 0.14,
    metalness: 0.92,
  });

  const makeArmPivot = (
    x: number,
    y: number,
    z: number,
    upperLen: number,
    r: number,
    mat: THREE.Material,
    weaponMesh?: THREE.Object3D,
  ) => {
    const p = new THREE.Group();
    p.position.set(x, y, z);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(r, upperLen, 5, 8), mat);
    arm.position.y = -upperLen * 0.5 - r * 0.4;
    p.add(arm);
    if (weaponMesh) p.add(weaponMesh);
    return p;
  };

  const makeLegPivot = (x: number, y: number, len: number, r: number, mat: THREE.Material) => {
    const p = new THREE.Group();
    p.position.set(x, y, 0);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.85, len, 8), mat);
    leg.position.y = -len * 0.5;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(r * 2.2, len * 0.16, r * 3.1), obsidianMat);
    boot.position.set(0, -len + len * 0.08, r * 0.4);
    p.add(leg, boot);
    return p;
  };

  if (kind === 'boss_titan') {
    radius = 2.2;
    height = 5.4;
    const torso = new THREE.Group();
    torso.position.y = 2.4;
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 0.9, 2.3, 8), whiteArmor);
    chest.position.y = 1.05;
    chest.castShadow = !isSoftwareGl;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.52, 1), cyanCore);
    core.position.set(0, 1.15, 0.96);
    const head = new THREE.Group();
    head.position.set(0, 2.45, 0);
    const helm = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 1), darkArmor);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.24, 0.48), cyanCore);
    visor.position.set(0, 0.02, 0.36);
    head.add(helm, visor);
    torso.add(chest, core, head);

    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 1.8, 8), gunMetal);
    cannon.rotation.x = Math.PI / 2;
    cannon.position.set(0, -1.6, 0.7);
    const lArm = makeArmPivot(-1.68, 1.85, 0, 1.65, 0.36, whiteArmor);
    const rArm = makeArmPivot(1.68, 1.85, 0, 1.65, 0.36, whiteArmor, cannon);
    torso.add(lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.72, 2.4, 2.4, 0.42, darkArmor);
    const rLeg = makeLegPivot(0.72, 2.4, 2.4, 0.42, darkArmor);
    group.add(lLeg, rLeg);

    const shieldGeo = new THREE.CylinderGeometry(2.55, 2.55, 4.4, 16, 1, true, -Math.PI * 0.4, Math.PI * 0.8);
    shieldMesh = new THREE.Mesh(
      shieldGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    shieldMesh.position.y = 2.6;
    group.add(shieldMesh);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
  } else if (kind === 'boss_valkyrie') {
    radius = 2.8;
    height = 3.5;
    const torso = new THREE.Group();
    torso.position.y = 1.6;
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 3.6, 8, 12), darkArmor);
    hull.rotation.x = Math.PI / 2;
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.98, 12, 10), cyanCore);
    canopy.position.set(0, 0.35, 1.45);
    torso.add(hull, canopy);

    const wings: THREE.Object3D[] = [];
    for (const sx of [-1, 1]) {
      const wPivot = new THREE.Group();
      wPivot.position.set(sx * 1.1, 0.2, 0);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.24, 1.5), whiteArmor);
      wing.position.set(sx * 1.6, 0, 0);
      const turbine = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 1.8, 10), amberCore);
      turbine.rotation.x = Math.PI / 2;
      turbine.position.set(sx * 2.8, -0.1, 0.25);
      wPivot.add(wing, turbine);
      torso.add(wPivot);
      wings.push(wPivot);
    }
    group.add(torso);
    rig.torso = torso;
    rig.wings = wings;
  } else if (kind === 'boss_behemoth') {
    radius = 2.4;
    height = 5.2;
    const torso = new THREE.Group();
    torso.position.y = 2.2;
    const body = new THREE.Mesh(new THREE.DodecahedronGeometry(1.65, 1), darkArmor);
    body.scale.set(1.22, 1.28, 1.0);
    body.position.y = 1.2;
    const crest = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.35, 6), amberCore);
    crest.position.set(0, 2.85, 0.25);
    torso.add(body, crest);

    const fistGeo = new THREE.DodecahedronGeometry(0.82, 0);
    const lFist = new THREE.Mesh(fistGeo, amberCore);
    lFist.position.set(0, -1.9, 0.3);
    const rFist = new THREE.Mesh(fistGeo, amberCore);
    rFist.position.set(0, -1.9, 0.3);
    const lArm = makeArmPivot(-1.95, 1.85, 0.15, 1.7, 0.45, darkArmor, lFist);
    const rArm = makeArmPivot(1.95, 1.85, 0.15, 1.7, 0.45, darkArmor, rFist);
    torso.add(lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.88, 2.2, 2.2, 0.48, darkArmor);
    const rLeg = makeLegPivot(0.88, 2.2, 2.2, 0.48, darkArmor);
    group.add(lLeg, rLeg);

    rig.torso = torso;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
  } else if (kind === 'boss_eclipse') {
    radius = 2.6;
    height = 5.4;
    const torso = new THREE.Group();
    torso.position.y = 3.2;
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.55, 1), crimsonCore);
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.22, 10, 24), darkArmor);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.16, 10, 24), whiteArmor);
    ring2.rotation.x = Math.PI / 2;
    const halo = new THREE.Group();
    halo.add(ring1, ring2);
    torso.add(orb, halo);
    group.add(torso);

    shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 18, 14),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        wireframe: true,
        transparent: true,
        opacity: 0.48,
      }),
    );
    shieldMesh.position.y = 3.2;
    group.add(shieldMesh);

    rig.torso = torso;
    rig.halo = halo;
  } else if (kind === 'boss_oni') {
    // BRAND-NEW BEAST BOSS 5: CRIMSON ONI SHOGUN (5.8m Horned Mirror-Armored Cyber-Samurai Beast!)
    radius = 2.3;
    height = 5.8;
    const torso = new THREE.Group();
    torso.position.y = 2.4;
    const cuirass = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.05, 2.4, 8), mirrorGoldMat);
    cuirass.position.y = 1.2;
    const chestCrest = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), crimsonCore);
    chestCrest.position.set(0, 1.4, 1.08);
    // Floating armored samurai shoulder pauldrons (Sode)
    for (const sx of [-1, 1]) {
      const sode = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.45, 1.25), mirrorGoldMat);
      sode.position.set(sx * 1.75, 2.05, 0);
      sode.rotation.z = sx * -0.22;
      torso.add(sode);
    }
    // Horned Oni Demon Mask
    const head = new THREE.Group();
    head.position.set(0, 2.65, 0);
    const mask = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 0), obsidianMat);
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.2), crimsonCore);
    eyeL.position.set(-0.24, 0.08, 0.56);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.24;
    const hornGeo = new THREE.ConeGeometry(0.16, 1.15, 6);
    const hornL = new THREE.Mesh(hornGeo, mirrorGoldMat);
    hornL.position.set(-0.42, 0.72, 0.2);
    hornL.rotation.set(0.3, 0, 0.38);
    const hornR = new THREE.Mesh(hornGeo, mirrorGoldMat);
    hornR.position.set(0.42, 0.72, 0.2);
    hornR.rotation.set(0.3, 0, -0.38);
    head.add(mask, eyeL, eyeR, hornL, hornR);

    // Rotating flaming oni drum halo behind back
    const halo = new THREE.Group();
    halo.position.set(0, 1.9, -0.95);
    const hRing = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.1, 8, 24), mirrorGoldMat);
    halo.add(hRing);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), crimsonCore);
      orb.position.set(Math.cos(a) * 1.75, Math.sin(a) * 1.75, 0);
      halo.add(orb);
    }

    // Twin Plasma Katanas
    const makeKatana = () => {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 3.6), crimsonCore);
      blade.position.set(0, -1.75, 1.65);
      return blade;
    };
    const lArm = makeArmPivot(-1.85, 1.85, 0, 1.65, 0.34, obsidianMat, makeKatana());
    const rArm = makeArmPivot(1.85, 1.85, 0, 1.65, 0.34, obsidianMat, makeKatana());
    torso.add(cuirass, chestCrest, head, halo, lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.78, 2.4, 2.4, 0.42, obsidianMat);
    const rLeg = makeLegPivot(0.78, 2.4, 2.4, 0.42, obsidianMat);
    group.add(lLeg, rLeg);

    // Golden Reflective Mirror Dome (shows clearly it reflects lasers!)
    shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(3.1, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        wireframe: true,
        transparent: true,
        opacity: 0.38,
      }),
    );
    shieldMesh.position.y = 2.9;
    group.add(shieldMesh);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
    rig.halo = halo;
  } else if (kind === 'boss_leviathan') {
    // BRAND-NEW BEAST BOSS 6: SKYLINE LEVIATHAN (7m Winged Cyber-Serpent Sky Dragon!)
    radius = 3.0;
    height = 4.6;
    const torso = new THREE.Group();
    torso.position.y = 2.2;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 3.8, 8, 12), obsidianMat);
    body.rotation.x = Math.PI / 2;
    const head = new THREE.Group();
    head.position.set(0, 0.35, 2.45);
    const skull = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.3, 6), darkArmor);
    skull.rotation.x = Math.PI / 2;
    const jawGlow = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.25, 1.4), emeraldCore);
    jawGlow.position.set(0, -0.26, 0.35);
    head.add(skull, jawGlow);
    torso.add(body, head);

    // Massive Articulated Flapping Dragon Wings!
    const wings: THREE.Object3D[] = [];
    for (const sx of [-1, 1]) {
      const wp = new THREE.Group();
      wp.position.set(sx * 1.15, 0.45, 0.3);
      const spar = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.24, 0.36), darkArmor);
      spar.position.set(sx * 2.8, 0, 0);
      const membrane = new THREE.Mesh(
        new THREE.BoxGeometry(5.2, 0.08, 2.6),
        new THREE.MeshBasicMaterial({
          color: 0x34d399,
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
        }),
      );
      membrane.position.set(sx * 2.6, 0, -1.1);
      wp.add(spar, membrane);
      torso.add(wp);
      wings.push(wp);
    }

    // Segmented Undulating Serpent Tail!
    const tailSegs: THREE.Object3D[] = [];
    for (let s = 0; s < 5; s++) {
      const seg = new THREE.Mesh(
        new THREE.OctahedronGeometry(Math.max(0.32, 0.92 - s * 0.14), 0),
        s % 2 === 0 ? obsidianMat : emeraldCore,
      );
      seg.position.set(0, 0, -2.4 - s * 1.25);
      torso.add(seg);
      tailSegs.push(seg);
    }
    group.add(torso);

    shieldMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(3.4, 1),
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        wireframe: true,
        transparent: true,
        opacity: 0.34,
      }),
    );
    shieldMesh.position.y = 2.2;
    group.add(shieldMesh);

    rig.torso = torso;
    rig.head = head;
    rig.wings = wings;
    rig.tailSegs = tailSegs;
  } else if (kind === 'boss_phantom') {
    // BRAND-NEW BEAST BOSS 7: NEON PHANTOM WARDEN (Four-Armed Phase-Cloaked Cyber Wraith!)
    radius = 2.2;
    height = 5.2;
    const torso = new THREE.Group();
    torso.position.y = 2.6;
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(1.45, 3.6, 8), obsidianMat);
    cloak.position.y = 0.2;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 1), violetCore);
    core.position.set(0, 0.85, 0.82);
    const head = new THREE.Group();
    head.position.set(0, 2.2, 0);
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.1, 6), obsidianMat);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), violetCore);
    head.add(hood, face);

    const makeScythe = () => {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 2.5), violetCore);
      blade.position.set(0, -1.45, 1.15);
      return blade;
    };
    const lArm = makeArmPivot(-1.55, 1.3, 0.2, 1.45, 0.24, obsidianMat, makeScythe());
    const rArm = makeArmPivot(1.55, 1.3, 0.2, 1.45, 0.24, obsidianMat, makeScythe());
    const lArm2 = makeArmPivot(-1.35, 0.45, -0.25, 1.35, 0.2, darkArmor, makeScythe());
    const rArm2 = makeArmPivot(1.35, 0.45, -0.25, 1.35, 0.2, darkArmor, makeScythe());

    const halo = new THREE.Group();
    halo.position.set(0, 1.8, -0.6);
    halo.add(new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.08, 8, 24), violetCore));

    torso.add(cloak, core, head, lArm, rArm, lArm2, rArm2, halo);
    group.add(torso);

    shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.7, 16, 14),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    shieldMesh.position.y = 2.8;
    group.add(shieldMesh);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.extraArms = [lArm2, rArm2];
    rig.halo = halo;
  } else if (kind === 'boss_overlord') {
    // BRAND-NEW FINALE BEAST BOSS 8: ARCHON ZERO (6.8m Winged Celestial Sovereign!)
    radius = 2.8;
    height = 6.8;
    const torso = new THREE.Group();
    torso.position.y = 2.9;
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.1, 2.8, 8), obsidianMat);
    chest.position.y = 1.4;
    const supernova = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), crimsonCore);
    supernova.position.set(0, 1.55, 1.25);

    const head = new THREE.Group();
    head.position.set(0, 3.1, 0);
    const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.78, 1), mirrorGoldMat);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.55), crimsonCore);
    visor.position.set(0, 0, 0.45);
    head.add(crown, visor);

    const halo = new THREE.Group();
    halo.position.set(0, 2.2, -1.1);
    halo.add(new THREE.Mesh(new THREE.TorusGeometry(2.8, 0.14, 10, 28), mirrorGoldMat));
    halo.add(new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.08, 8, 24), crimsonCore));

    const wings: THREE.Object3D[] = [];
    for (const sx of [-1, 1]) {
      const wp = new THREE.Group();
      wp.position.set(sx * 1.45, 2.0, -0.5);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.26, 1.4), mirrorGoldMat);
      wing.position.set(sx * 2.2, 0, -0.2);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.12, 0.9), crimsonCore);
      blade.position.set(sx * 2.1, -0.45, -0.35);
      wp.add(wing, blade);
      torso.add(wp);
      wings.push(wp);
    }

    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 4.6), mirrorGoldMat);
    sword.position.set(0, -2.0, 2.1);
    const lArm = makeArmPivot(-2.15, 2.2, 0, 1.9, 0.44, obsidianMat);
    const rArm = makeArmPivot(2.15, 2.2, 0, 1.9, 0.44, obsidianMat, sword);
    torso.add(chest, supernova, head, halo, lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.92, 2.9, 2.9, 0.5, obsidianMat);
    const rLeg = makeLegPivot(0.92, 2.9, 2.9, 0.5, obsidianMat);
    group.add(lLeg, rLeg);

    shieldMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(3.8, 1),
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        wireframe: true,
        transparent: true,
        opacity: 0.45,
      }),
    );
    shieldMesh.position.y = 3.4;
    group.add(shieldMesh);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
    rig.wings = wings;
    rig.halo = halo;
  } else if (kind === 'sniper_drone') {
    radius = 0.85;
    height = 1.6;
    const torso = new THREE.Group();
    torso.position.y = 1.1;
    const pod = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 1), darkArmor);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), crimsonCore);
    eye.position.set(0, 0, 0.55);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.08, 6, 16), cyanCore);
    halo.rotation.x = Math.PI / 2;
    torso.add(pod, eye, halo);
    group.add(torso);
    rig.torso = torso;
    rig.halo = halo;
  } else if (kind === 'riot_charger') {
    // Ground-flush articulated Riot Charger (feet exactly at Y = 0.00!)
    radius = 0.95;
    height = 2.25;
    const torso = new THREE.Group();
    torso.position.y = 0.94;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.68, 5, 8), darkArmor);
    body.position.y = 0.46;
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.27, 10, 10), whiteArmor);
    helm.position.y = 1.1;
    const ram = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.32, 0.18), amberCore);
    ram.position.set(0, -0.35, 0.56);
    const lArm = makeArmPivot(-0.52, 0.78, 0.1, 0.55, 0.13, darkArmor, ram);
    const rArm = makeArmPivot(0.52, 0.78, 0.1, 0.55, 0.13, darkArmor);
    torso.add(body, helm, lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.22, 0.94, 0.94, 0.14, darkArmor);
    const rLeg = makeLegPivot(0.22, 0.94, 0.94, 0.14, darkArmor);
    group.add(lLeg, rLeg);

    rig.torso = torso;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
  } else if (kind === 'boss_shadow_cel') {
    // SHADOW CEL: Exact dark mirror clone of Cel with generated crimson-veined symbiote suit texture!
    radius = 0.85;
    height = 2.05;
    const shadowSuit = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      ...(bossTex ? { map: bossTex } : {}),
      roughness: 0.26,
      metalness: 0.55,
    });
    const shadowTrim = new THREE.MeshStandardMaterial({ color: 0x09040d, roughness: 0.2, metalness: 0.72 });
    const crimsonOptic = new THREE.MeshStandardMaterial({
      color: 0xff9bb3,
      emissive: 0xff1e4d,
      emissiveIntensity: 3.4,
      roughness: 0.12,
    });

    const torso = new THREE.Group();
    torso.position.set(0, 0.96, 0);
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.17, 0.58, 12), shadowSuit);
    chest.position.y = 0.3;
    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), crimsonOptic);
    crest.scale.set(0.95, 1.2, 0.32);
    crest.position.set(0, 0.38, 0.22);

    const head = new THREE.Group();
    head.position.set(0, 0.66, 0);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), shadowTrim);
    skull.position.y = 0.16;
    const eyeGeo = new THREE.BoxGeometry(0.012, 0.048, 0.018);
    const eyeL = new THREE.Mesh(eyeGeo, crimsonOptic);
    eyeL.position.set(-0.046, 0.17, 0.128);
    const eyeR = new THREE.Mesh(eyeGeo, crimsonOptic);
    eyeR.position.set(0.046, 0.17, 0.128);
    const pony = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.42, 8), shadowTrim);
    pony.position.set(0, 0.02, -0.15);
    pony.rotation.x = Math.PI + 0.24;
    head.add(skull, eyeL, eyeR, pony);

    const cape = new THREE.Mesh(
      new THREE.PlaneGeometry(0.76, 1.28),
      new THREE.MeshStandardMaterial({
        color: 0x2a0618,
        emissive: 0x7f1d1d,
        emissiveIntensity: 0.45,
        side: THREE.DoubleSide,
        roughness: 0.5,
      }),
    );
    cape.position.set(0, 0.06, -0.25);
    cape.rotation.x = 0.22;

    const lArm = makeArmPivot(-0.31, 0.52, 0, 0.58, 0.075, shadowSuit);
    const rArm = makeArmPivot(0.31, 0.52, 0, 0.58, 0.075, shadowSuit);
    torso.add(chest, crest, head, cape, lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.13, 0.94, 0.94, 0.088, shadowTrim);
    const rLeg = makeLegPivot(0.13, 0.94, 0.94, 0.088, shadowTrim);
    group.add(lLeg, rLeg);

    shieldMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.42, 1),
      new THREE.MeshBasicMaterial({
        color: 0xff2b57,
        wireframe: true,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    shieldMesh.position.y = 1.05;
    shieldMesh.visible = false;
    group.add(shieldMesh);

    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.035, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xff2b57, transparent: true, opacity: 0.78 }),
    );
    halo.position.set(0, 1.85, -0.2);
    group.add(halo);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
    rig.halo = halo;
  } else if (kind === 'boss_singularity') {
    // SINGULARITY: Pitch-black eyeless cosmic silhouette with crisp white Fresnel outline + rotating spiral galaxy chest core!
    radius = 1.15;
    height = 2.75;

    const singularityRimMat = new THREE.ShaderMaterial({
      uniforms: {},
      vertexShader: /* glsl */ `
        varying vec3 vNormView;
        varying vec3 vViewPos;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vNormView;
        varying vec3 vViewPos;
        void main() {
          vec3 n = normalize(vNormView);
          vec3 v = normalize(vViewPos);
          float rim = 1.0 - max(0.0, abs(dot(n, v)));
          float outline = smoothstep(0.58, 0.86, rim);
          gl_FragColor = vec4(vec3(outline), 1.0);
        }
      `,
    });

    const chestGalaxyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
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
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);
          float rot = uTime * 2.1;
          float spiralA = sin(ang * 2.0 - r * 11.0 + rot);
          float spiralB = cos(ang * 4.0 - r * 16.0 + rot * 1.4);
          float arm = smoothstep(0.05, 0.88, spiralA * 0.65 + spiralB * 0.35);
          float core = exp(-r * r * 14.0);
          float edgeFade = smoothstep(1.0, 0.28, r);
          vec3 armCol = mix(vec3(0.45, 0.32, 0.98), vec3(0.82, 0.92, 1.0), arm);
          vec3 col = (armCol * arm * 1.2 + vec3(1.0) * core * 1.5) * edgeFade;
          gl_FragColor = vec4(col, clamp((arm * 0.85 + core) * edgeFade, 0.0, 1.0));
        }
      `,
    });

    const torso = new THREE.Group();
    torso.position.set(0, 1.28, 0);
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.24, 0.82, 14), singularityRimMat);
    chest.position.y = 0.42;

    // Rotating Spiral Galaxy embedded on Singularity's chest
    const galaxyDisc = new THREE.Mesh(new THREE.CircleGeometry(0.32, 28), chestGalaxyMat);
    galaxyDisc.position.set(0, 0.46, 0.32);
    galaxyDisc.userData.galaxyMat = chestGalaxyMat;

    // Completely eyeless pitch-black head with crisp white Fresnel outline
    const head = new THREE.Group();
    head.position.set(0, 0.94, 0);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 14), singularityRimMat);
    skull.scale.set(0.92, 1.12, 0.96);
    skull.position.y = 0.2;
    head.add(skull);

    const lArm = makeArmPivot(-0.44, 0.74, 0, 0.78, 0.105, singularityRimMat);
    const rArm = makeArmPivot(0.44, 0.74, 0, 0.78, 0.105, singularityRimMat);
    torso.add(chest, galaxyDisc, head, lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.18, 1.28, 1.26, 0.125, singularityRimMat);
    const rLeg = makeLegPivot(0.18, 1.28, 1.26, 0.125, singularityRimMat);
    group.add(lLeg, rLeg);

    // Subtle cosmic orbit halo behind Singularity's shoulders
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.025, 8, 36),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 }),
    );
    halo.position.set(0, 1.85, -0.35);
    group.add(halo);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
    rig.halo = halo;
  } else {
    // Ground-flush articulated Tactical Enforcer Trooper WITH real 3D rifle & muzzle flash!
    radius = 0.65;
    height = 1.92;
    const torso = new THREE.Group();
    torso.position.y = 0.88;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.5, 4, 8), darkArmor);
    body.position.y = 0.36;
    const head = new THREE.Group();
    head.position.y = 0.82;
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), whiteArmor);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.14), cyanCore);
    visor.position.set(0, 0.02, 0.14);
    head.add(helm, visor);

    // Sculpted 3D Tactical Rifle + muzzle flash cone on barrel tip!
    const rifleGroup = new THREE.Group();
    rifleGroup.position.set(-0.04, -0.38, 0.38);
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.68), gunMetal);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.45, 6), gunMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.03, 0.5);
    const muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    muzzleFlash.scale.set(0.7, 0.7, 2.2);
    muzzleFlash.position.set(0, 0.03, 0.78);
    muzzleFlash.visible = false;
    rifleGroup.add(receiver, barrel, muzzleFlash);

    const lArm = makeArmPivot(-0.3, 0.62, 0.04, 0.42, 0.075, darkArmor);
    const rArm = makeArmPivot(0.3, 0.62, 0.04, 0.42, 0.075, darkArmor, rifleGroup);
    torso.add(body, head, lArm, rArm);
    group.add(torso);

    const lLeg = makeLegPivot(-0.13, 0.88, 0.88, 0.09, darkArmor);
    const rLeg = makeLegPivot(0.13, 0.88, 0.88, 0.09, darkArmor);
    group.add(lLeg, rLeg);

    rig.torso = torso;
    rig.head = head;
    rig.leftArm = lArm;
    rig.rightArm = rArm;
    rig.leftLeg = lLeg;
    rig.rightLeg = rLeg;
    rig.muzzleFlash = muzzleFlash;
  }

  const telegraphRing = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.9, radius * 1.48, 24),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  telegraphRing.rotation.x = -Math.PI / 2;
  telegraphRing.position.y = 0.12;
  telegraphRing.visible = false;
  group.add(telegraphRing);

  return { group, rig, shieldMesh, telegraphRing, radius, height };
}

export function createCombatSystem(
  scene: THREE.Scene,
  living: LivingWorld,
  sound: SoundEngine,
  completedMissionIds: string[],
  isSoftwareGl: boolean,
): CombatSystem {
  const root = new THREE.Group();
  scene.add(root);

  const missions: MissionDef[] = MISSIONS.map((m) => ({
    ...m,
    completed: completedMissionIds.includes(m.id),
  }));

  const villainMissions: MissionDef[] = SHADOW_CEL_MISSIONS.map((vm) => ({
    id: vm.id,
    chapter: vm.chapter,
    title: vm.title,
    district: 'DEEP SPACE',
    briefing: vm.briefing,
    storyLog: vm.objective,
    weaknessHint:
      vm.kind === 'singularity_boss'
        ? 'SINGULARITY EVENT HORIZON · Clash with Laser Eyes [E], Hyper-Beam [ALT] & Cosmic Smash [2]'
        : vm.objective,
    bossName: vm.kind === 'singularity_boss' ? 'SINGULARITY' : vm.title,
    bossKind: vm.kind === 'singularity_boss' ? 'boss_singularity' : 'boss_shadow_cel',
    spawnX: 0,
    spawnZ: 0,
    rewardScore: vm.rewardCp,
    completed: completedMissionIds.includes(vm.id),
  }));

  const enemies: EnemyUnit[] = [];
  const projectiles: EnemyProjectile[] = [];
  let activeMission: MissionDef | null = null;
  let missionEngaged = false;
  let lockedTarget: EnemyUnit | null = null;
  let enemySeq = 0;
  let singularityArenaActive = false;
  let singularityArenaOrigin = new THREE.Vector3(0, 0, 0);

  // Singularity Event-Horizon Void Arena (only active during Ch.45 Void Confrontation inside Cel's Singularity)
  const singularityArenaGroup = new THREE.Group();
  singularityArenaGroup.visible = false;
  const arenaDisk = new THREE.Mesh(
    new THREE.CylinderGeometry(88, 94, 2.2, 48),
    new THREE.MeshStandardMaterial({
      color: 0x050508,
      emissive: 0x181028,
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.65,
    }),
  );
  arenaDisk.position.y = -1.1;
  const arenaInnerRing = new THREE.Mesh(
    new THREE.RingGeometry(24, 25.5, 48),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.55 }),
  );
  arenaInnerRing.rotation.x = -Math.PI / 2;
  arenaInnerRing.position.y = 0.08;
  const arenaOuterRing = new THREE.Mesh(
    new THREE.RingGeometry(85, 88, 56),
    new THREE.MeshBasicMaterial({ color: 0xc084fc, side: THREE.DoubleSide, transparent: true, opacity: 0.68 }),
  );
  arenaOuterRing.rotation.x = -Math.PI / 2;
  arenaOuterRing.position.y = 0.08;
  const arenaDome = new THREE.Mesh(
    new THREE.SphereGeometry(260, 28, 20),
    new THREE.MeshBasicMaterial({ color: 0x020105, side: THREE.BackSide }),
  );
  singularityArenaGroup.add(arenaDisk, arenaInnerRing, arenaOuterRing, arenaDome);
  root.add(singularityArenaGroup);

  // =========================================================================
  // SINGULARITY EVENT-HORIZON MECHANIC VFX (all pooled/hidden by default)
  // =========================================================================
  const singularityMechGroup = new THREE.Group();
  singularityMechGroup.visible = false;
  root.add(singularityMechGroup);

  const gravityWellGroup = new THREE.Group();
  const gravityRings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(4.4 + i * 3.6, 0.12, 8, 48),
      new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xe879f9 : 0xff2b57,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.rotation.x = Math.PI / 2;
    gravityWellGroup.add(ring);
    gravityRings.push(ring);
  }
  gravityWellGroup.visible = false;
  singularityMechGroup.add(gravityWellGroup);

  const collapseRingMat = new THREE.MeshBasicMaterial({
    color: 0xff2b57,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const collapseRing = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 72), collapseRingMat);
  collapseRing.rotation.x = -Math.PI / 2;
  collapseRing.visible = false;
  singularityMechGroup.add(collapseRing);

  // Accretion beam sweep: a 60-unit blade of crimson plasma on the arena plane
  const sweepGroup = new THREE.Group();
  const sweepGeo = new THREE.CylinderGeometry(1.15, 1.15, 1, 12, 1, true);
  sweepGeo.rotateX(Math.PI / 2);
  sweepGeo.translate(0, 0, 0.5);
  const sweepMat = new THREE.MeshBasicMaterial({
    color: 0xff2b57,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sweepCoreGeo = new THREE.CylinderGeometry(0.22, 0.22, 62, 8, 1, true);
  sweepCoreGeo.rotateX(Math.PI / 2);
  const sweepCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffd1dd,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sweepBeam = new THREE.Mesh(sweepGeo, sweepMat);
  sweepBeam.scale.z = 60;
  const sweepCore = new THREE.Mesh(sweepCoreGeo, sweepCoreMat);
  sweepCore.position.z = 31;
  const sweepBase = new THREE.Mesh(
    new THREE.TorusGeometry(1.5, 0.16, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xff2b57, transparent: true, opacity: 0.9 }),
  );
  sweepBase.rotation.x = Math.PI / 2;
  sweepGroup.add(sweepBeam, sweepCore, sweepBase);
  sweepGroup.visible = false;
  singularityMechGroup.add(sweepGroup);

  const riftGroup = new THREE.Group();
  const riftRings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const rift = new THREE.Mesh(
      new THREE.TorusGeometry(1.15, 0.085, 8, 28),
      new THREE.MeshBasicMaterial({
        color: 0xd946ef,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    rift.rotation.x = -Math.PI / 2;
    riftGroup.add(rift);
    riftRings.push(rift);
  }
  riftGroup.visible = false;
  singularityMechGroup.add(riftGroup);

  // Pooled homing orbs: 12 maximum, reused every volley (no unbounded growth).
  const ORB_POOL_SIZE = 12;
  const orbPool: THREE.Mesh[] = [];
  const orbInUse: boolean[] = [];
  for (let i = 0; i < ORB_POOL_SIZE; i++) {
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.52, 14, 10),
      new THREE.MeshBasicMaterial({
        color: 0xff2b57,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.82, 0.055, 6, 20),
      new THREE.MeshBasicMaterial({
        color: 0xe879f9,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    halo.rotation.x = Math.PI / 2;
    orb.add(halo);
    orb.visible = false;
    root.add(orb);
    orbPool.push(orb);
    orbInUse.push(false);
  }

  const acquireOrbMesh = (): { mesh: THREE.Mesh; poolIndex: number } | null => {
    for (let i = 0; i < ORB_POOL_SIZE; i++) {
      if (!orbInUse[i]) {
        orbInUse[i] = true;
        orbPool[i].visible = true;
        return { mesh: orbPool[i], poolIndex: i };
      }
    }
    return null;
  };

  const releaseOrbMesh = (poolIndex: number) => {
    if (poolIndex < 0 || poolIndex >= ORB_POOL_SIZE) return;
    orbInUse[poolIndex] = false;
    orbPool[poolIndex].visible = false;
  };

  const releaseProjectileMesh = (p: EnemyProjectile) => {
    if (p.kind === 'orb' && p.poolIndex !== undefined) {
      releaseOrbMesh(p.poolIndex);
    } else {
      root.remove(p.mesh);
    }
  };

  const resetSingularityMechanics = () => {
    singularityMechGroup.visible = false;
    gravityWellGroup.visible = false;
    collapseRing.visible = false;
    sweepGroup.visible = false;
    riftGroup.visible = false;
    for (let i = 0; i < ORB_POOL_SIZE; i++) {
      orbInUse[i] = false;
      orbPool[i].visible = false;
    }
  };

  // Free-Roam Mission Start Beacon (glowing sky-pillar & rotating diamond marker at active mission site)
  const beaconGroup = new THREE.Group();
  const beaconBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.4, 2.2, 58, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  beaconBeam.position.y = 29;
  const beaconRing = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 3.6, 28),
    new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  beaconRing.rotation.x = -Math.PI / 2;
  beaconRing.position.y = 0.18;
  const beaconDiamond = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.15, 0),
    new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    }),
  );
  beaconDiamond.position.y = 3.2;
  beaconGroup.add(beaconBeam, beaconRing, beaconDiamond);
  beaconGroup.visible = false;
  root.add(beaconGroup);

  // VFX: 6 Writhing 3D Tendril Tubes (pre-allocated 13-point buffers, zero runtime alloc)
  const TENDRIL_PTS = 13;
  const tendrilLines: THREE.Line[] = [];
  const tendrilMat = new THREE.LineBasicMaterial({ color: 0xff2b57 });
  let tendrilTimer = 0;
  for (let i = 0; i < 6; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TENDRIL_PTS * 3), 3));
    const line = new THREE.Line(geo, tendrilMat);
    line.visible = false;
    line.frustumCulled = false;
    root.add(line);
    tendrilLines.push(line);
  }

  // VFX: 24 Erupting Obsidian-Crimson Bio-Spikes
  const spikeGroup = new THREE.Group();
  const spikeGeo = new THREE.ConeGeometry(0.48, 7.6, 5);
  spikeGeo.translate(0, 3.8, 0);
  const spikeMat = new THREE.MeshStandardMaterial({
    color: 0x240714,
    emissive: 0xc9123a,
    emissiveIntensity: 1.05,
    roughness: 0.24,
    metalness: 0.78,
  });
  for (let i = 0; i < 24; i++) {
    const s = new THREE.Mesh(spikeGeo, spikeMat);
    const angle = (i / 24) * Math.PI * 2;
    const dist = 3.0 + (i % 3) * 3.2;
    s.position.set(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);
    s.rotation.set((Math.random() - 0.5) * 0.52, angle, (Math.random() - 0.5) * 0.52);
    spikeGroup.add(s);
  }
  spikeGroup.visible = false;
  root.add(spikeGroup);
  let spikeTimer = 0;

  // REALISTIC ELONGATED BALLISTIC TRACER BOLTS (NO MORE WEIRD FLOATING CIRCLES!)
  const tracerGeo = new THREE.CylinderGeometry(0.05, 0.025, 2.35, 6);
  tracerGeo.rotateX(Math.PI / 2); // Align lengthwise along +Z so lookAt() aims needle forward!
  const bulletTracerMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const bossBoltMat = new THREE.MeshBasicMaterial({
    color: 0xff3b5c,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const _lookVec = new THREE.Vector3();
  let difficulty: DifficultyMode = 'normal';
  let playerMaxHpRef = 100;
  let playerUpgradeTotalRef = 0;

  const setPlayerPowerScale = (playerMaxHp: number, upgradeTotal: number) => {
    playerMaxHpRef = Math.max(100, playerMaxHp);
    playerUpgradeTotalRef = Math.max(0, upgradeTotal);
  };

  const spawnEnemy = (kind: EnemyKind, x: number, z: number, mission?: MissionDef): EnemyUnit => {
    const built = buildEnemyVisual(kind, isSoftwareGl);
    const surf = getRoadSurface(x, z);
    const y =
      singularityArenaActive
        ? singularityArenaOrigin.y
        : kind === 'boss_valkyrie'
          ? 16
          : kind === 'boss_leviathan'
            ? 18
            : kind === 'sniper_drone'
              ? 7
              : Math.max(0, surf.y);
    built.group.position.set(x, y, z);
    root.add(built.group);

    const isBoss = kind.startsWith('boss_');
    const chapterNum = mission?.chapter ?? 1;
    const actTierMult = isBoss ? 1 + Math.floor((chapterNum - 1) / 10) * 0.28 + ((chapterNum - 1) % 10) * 0.025 : 1;
    if (isBoss && chapterNum > 8 && kind !== 'boss_shadow_cel' && kind !== 'boss_singularity') {
      const stature = 1 + Math.min(0.32, (chapterNum - 8) * 0.0075);
      built.group.scale.setScalar(stature);
    }

    // Shadow Cel has DOUBLE everything relative to Cel's upgraded vitality & firepower; Singularity is cosmic-tier!
    const shadowDoubleScale = 2.0 * (playerMaxHpRef / 100) * (1 + playerUpgradeTotalRef * 0.14);
    const baseHp =
      kind === 'boss_singularity' ? Math.round(5200 * shadowDoubleScale) :
      kind === 'boss_shadow_cel' ? Math.round(2400 * shadowDoubleScale) :
      kind === 'boss_overlord' ? 2800 :
      kind === 'boss_phantom' ? 2100 :
      kind === 'boss_leviathan' ? 1950 :
      kind === 'boss_oni' ? 1850 :
      kind === 'boss_eclipse' ? 1650 :
      kind === 'boss_behemoth' ? 1500 :
      kind === 'boss_valkyrie' ? 1350 :
      kind === 'boss_titan' ? 1250 :
      kind === 'riot_charger' ? 185 :
      kind === 'sniper_drone' ? 120 : 105;
    const diffMult = getDifficultyMultipliers(difficulty);
    const maxHp = Math.round(
      baseHp * (kind === 'boss_shadow_cel' || kind === 'boss_singularity' ? 1.0 : actTierMult) * diffMult.enemyHpMult,
    );

    const baseShieldHp =
      kind === 'boss_singularity' ? Math.round(1400 * shadowDoubleScale) :
      kind === 'boss_shadow_cel' ? Math.round(800 * shadowDoubleScale) :
      kind === 'boss_overlord' ? 600 :
      kind === 'boss_oni' ? 450 :
      kind === 'boss_phantom' ? 420 :
      kind === 'boss_leviathan' ? 400 :
      kind === 'boss_titan' ? 380 :
      kind === 'boss_eclipse' ? 350 : 0;
    const maxShieldHp = Math.round(baseShieldHp * (kind === 'boss_shadow_cel' ? 1.0 : actTierMult) * diffMult.enemyShieldMult);

    const bossPhase: BossMechanicPhase =
      kind === 'boss_shadow_cel' ? 'normal' :
      kind === 'boss_titan' ? 'shielded' :
      kind === 'boss_valkyrie' ? 'airborne' :
      kind === 'boss_eclipse' ? 'pylon_shield' :
      kind === 'boss_oni' ? 'laser_immune' :
      kind === 'boss_leviathan' ? 'melee_immune' :
      kind === 'boss_phantom' ? 'phase_shield' :
      kind === 'boss_overlord' ? 'pylon_shield' : 'normal';

    const pylons: EnemyUnit['pylons'] = [];
    if (kind === 'boss_eclipse' || kind === 'boss_overlord') {
      const pylonCount = kind === 'boss_overlord' ? 4 : 3;
      const pylonGeo = new THREE.CylinderGeometry(0.65, 0.9, 5.4, 8);
      const pylonMat = new THREE.MeshStandardMaterial({
        color: kind === 'boss_overlord' ? 0xfbbf24 : 0xc084fc,
        emissive: kind === 'boss_overlord' ? 0xd97706 : 0xa855f7,
        emissiveIntensity: 2.4,
      });
      for (let i = 0; i < pylonCount; i++) {
        const angle = (i / pylonCount) * Math.PI * 2;
        const pMesh = new THREE.Mesh(pylonGeo, pylonMat);
        pMesh.position.set(x + Math.cos(angle) * 15, 2.7, z + Math.sin(angle) * 15);
        root.add(pMesh);
        pylons.push({ mesh: pMesh, hp: 165, alive: true, angle });
      }
    }

    const unit: EnemyUnit = {
      id: `en_${enemySeq++}`,
      kind,
      name:
        mission
          ? mission.bossName
          : kind === 'sniper_drone'
            ? 'HUNTER DRONE'
            : kind === 'riot_charger'
              ? 'RIOT CHARGER'
              : 'STRIKE ENFORCER',
      title: mission ? `CH.${mission.chapter} · ${mission.title}` : 'DEFENSE FORCE',
      isBoss,
      missionId: mission?.id,
      group: built.group,
      rig: built.rig,
      shieldMesh: built.shieldMesh,
      telegraphRing: built.telegraphRing,
      pylons,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      walkPhase: Math.random() * Math.PI * 2,
      muzzleTimer: 0,
      phaseShiftTimer: 9.0,
      hp: maxHp,
      maxHp,
      shieldHp: maxShieldHp,
      maxShieldHp,
      bossPhase,
      staggerTimer: 0,
      telegraph: 'none',
      telegraphTimer: 0,
      attackCooldown: 1.2 + Math.random() * 0.8,
      hitFlashTimer: 0,
      koTimer: 0,
      corpseTimer: 0,
      dead: false,
      aggroed: Boolean(mission),
      patrolAngle: Math.random() * Math.PI * 2,
      radius: built.radius,
      height: built.height,
      mechKind: 0,
      mechSeq: 0,
      mechTimer: 0,
      mechWindup: 0,
      mechCd: 2.2,
      mechTick: 0,
      shieldRegenTimer: 0,
      regenTimer: 0,
      beamAngle: 0,
      desperation: false,
    };

    enemies.push(unit);
    return unit;
  };

  spawnEnemy('enforcer', -18, 22);
  spawnEnemy('enforcer', 18, 18);
  spawnEnemy('sniper_drone', 0, -14);
  spawnEnemy('riot_charger', -24, -28);

  const clearMissionBosses = () => {
    for (let i = enemies.length - 1; i >= 0; i--) {
      if (enemies[i].isBoss || enemies[i].missionId) {
        for (const py of enemies[i].pylons) root.remove(py.mesh);
        root.remove(enemies[i].group);
        if (lockedTarget === enemies[i]) lockedTarget = null;
        enemies.splice(i, 1);
      }
    }
  };

  const positionBeaconAtMission = (m: MissionDef | null) => {
    if (!m || m.completed) {
      beaconGroup.visible = false;
      return;
    }
    const surf = getRoadSurface(m.spawnX, m.spawnZ);
    beaconGroup.position.set(m.spawnX, Math.max(0, surf.y), m.spawnZ);
    beaconGroup.visible = !missionEngaged;
  };

  const engageActiveMission = (): MissionDef | null => {
    const m = activeMission;
    if (!m) return null;
    clearMissionBosses();
    missionEngaged = true;
    beaconGroup.visible = false;

    spawnEnemy(m.bossKind, m.spawnX, m.spawnZ, m);
    // Shadow Cel fights as a pure 1v1 apex duel (no cheap mob clutter!)
    if (m.bossKind !== 'boss_shadow_cel') {
      const e1 = spawnEnemy('enforcer', m.spawnX - 11, m.spawnZ + 9);
      e1.missionId = m.id;
      const e2 = spawnEnemy('riot_charger', m.spawnX + 11, m.spawnZ + 10);
      e2.missionId = m.id;
      const e3 = spawnEnemy('sniper_drone', m.spawnX + 12, m.spawnZ - 8);
      e3.missionId = m.id;
    }
    living.spawnShockwave(m.spawnX, 0.5, m.spawnZ, 16, 0xf43f5e);
    return m;
  };

  const startMission = (missionId: string, autoEngage = false): MissionDef | null => {
    const m = missions.find((item) => item.id === missionId) ?? villainMissions.find((item) => item.id === missionId);
    if (!m) return null;
    activeMission = m;
    clearMissionBosses();
    missionEngaged = false;
    if (autoEngage) {
      return engageActiveMission();
    }
    positionBeaconAtMission(m);
    return m;
  };

  const startVillainMission = (missionId: string, autoEngage = false): MissionDef | null => {
    const m = villainMissions.find((item) => item.id === missionId);
    if (!m) return null;
    activeMission = m;
    clearMissionBosses();
    missionEngaged = false;
    if (autoEngage) {
      return engageActiveMission();
    }
    positionBeaconAtMission(m);
    return m;
  };

  const spawnSingularityArena = (cx: number, cy: number, cz: number): EnemyUnit => {
    clearMissionBosses();
    singularityArenaActive = true;
    singularityArenaOrigin.set(cx, cy, cz);
    singularityArenaGroup.position.set(cx, cy, cz);
    singularityArenaGroup.visible = true;
    beaconGroup.visible = false;
    const vm45: MissionDef = villainMissions.find((item) => item.id === 'vm_45_singularity') ?? {
      id: 'vm_45_singularity',
      chapter: 45,
      title: 'CH.45 · INTO THE SINGULARITY',
      district: 'DEEP SPACE',
      briefing: 'Defeat Singularity inside the event horizon.',
      storyLog: "Breach CEL'S SINGULARITY event horizon and defeat SINGULARITY.",
      weaknessHint: 'Clash with Laser Eyes [E], Hyper-Beam [ALT] & Cosmic Smash [2]',
      bossName: 'SINGULARITY',
      bossKind: 'boss_singularity',
      spawnX: cx,
      spawnZ: cz,
      rewardScore: 100000,
      completed: false,
    };
    activeMission = vm45;
    missionEngaged = true;
    const boss = spawnEnemy('boss_singularity', cx, cz - 28, vm45);
    boss.y = cy;
    boss.group.position.set(cx, cy, cz - 28);
    return boss;
  };

  const clearSingularityArena = () => {
    singularityArenaActive = false;
    singularityArenaGroup.visible = false;
    resetSingularityMechanics();
    for (let i = projectiles.length - 1; i >= 0; i--) releaseProjectileMesh(projectiles[i]);
    projectiles.length = 0;
    clearMissionBosses();
  };

  const restartActiveMission = (reEngage = false) => {
    clearMissionBosses();
    missionEngaged = false;
    lockedTarget = null;
    // Clear active enemy projectiles so player respawns cleanly
    for (let i = projectiles.length - 1; i >= 0; i--) {
      releaseProjectileMesh(projectiles[i]);
    }
    projectiles.length = 0;
    if (reEngage && activeMission && !activeMission.completed) {
      engageActiveMission();
    } else {
      positionBeaconAtMission(activeMission);
    }
  };

  const setDifficulty = (mode: DifficultyMode) => {
    if (mode === difficulty) return;
    const prev = getDifficultyMultipliers(difficulty);
    const next = getDifficultyMultipliers(mode);
    difficulty = mode;
    const hpRatio = next.enemyHpMult / prev.enemyHpMult;
    const shRatio = next.enemyShieldMult / prev.enemyShieldMult;
    for (const e of enemies) {
      if (e.dead || e.koTimer > 0) continue;
      e.maxHp = Math.max(1, Math.round(e.maxHp * hpRatio));
      e.hp = Math.max(1, Math.round(e.hp * hpRatio));
      if (e.maxShieldHp > 0) {
        e.maxShieldHp = Math.max(1, Math.round(e.maxShieldHp * shRatio));
        e.shieldHp = Math.round(e.shieldHp * shRatio);
      }
    }
  };

  const firstOpen = missions.find((m) => !m.completed) ?? missions[0];
  // Track first mission with a Free-Roam Mission Start Beacon (boss only spawns when player engages!)
  startMission(firstOpen.id, false);

  const clearLockOn = () => {
    lockedTarget = null;
  };

  const lockOnTarget = (enemy: EnemyUnit | null) => {
    lockedTarget =
      enemy && !enemy.dead && enemy.koTimer <= 0 && enemy.corpseTimer <= 0 ? enemy : null;
  };

  const neutralizeStreetAggro = () => {
    for (const e of enemies) {
      if (e.dead || e.isBoss || e.missionId) continue;
      e.aggroed = false;
      e.telegraph = 'none';
      e.telegraphTimer = 0;
      e.attackCooldown = Math.max(e.attackCooldown, 1.5);
      e.telegraphRing.visible = false;
    }
  };

  const cycleLockOn = (
    playerX: number,
    playerY: number,
    playerZ: number,
    camDir: THREE.Vector3,
  ): EnemyUnit | null => {
    // Pressing target while already locked cleanly untargets!
    if (lockedTarget && !lockedTarget.dead && lockedTarget.koTimer <= 0 && lockedTarget.corpseTimer <= 0) {
      lockedTarget = null;
      return null;
    }
    const candidates = enemies.filter(
      (e) => !e.dead && e.koTimer <= 0 && e.corpseTimer <= 0 && Math.hypot(e.x - playerX, e.z - playerZ) < 140,
    );
    if (candidates.length === 0) {
      lockedTarget = null;
      return null;
    }
    let best: EnemyUnit | null = null;
    let bestScore = -Infinity;
    for (const c of candidates) {
      const dx = c.x - playerX;
      const dy = c.y + 1.2 - playerY;
      const dz = c.z - playerZ;
      const d = Math.hypot(dx, dy, dz) || 1;
      const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / d;
      const score = dot * 2 - d * 0.008 + (c.isBoss ? 0.35 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    lockedTarget = best;
    return lockedTarget;
  };

  const applyAttackToEnemy: CombatSystem['applyAttackToEnemy'] = (
    enemy,
    baseDamage,
    attackKind,
    attackerX,
    attackerZ,
    upgrades,
  ) => {
    if (enemy.dead || enemy.koTimer > 0 || enemy.corpseTimer > 0) {
      return { killed: false, feedback: '', scoreGain: 0 };
    }

    const toAtkX = attackerX - enemy.x;
    const toAtkZ = attackerZ - enemy.z;
    const len = Math.hypot(toAtkX, toAtkZ) || 1;
    const fwdX = Math.sin(enemy.yaw);
    const fwdZ = Math.cos(enemy.yaw);
    const dot = (toAtkX * fwdX + toAtkZ * fwdZ) / len;
    const isFlanking = dot < -0.15;

    // One-Hit Kill cheat cleanly bypasses ALL boss shields, pylons, mirror/phase cloaks & Shadow Cel defenses!
    if (baseDamage >= 9000) {
      for (const py of enemy.pylons) {
        py.alive = false;
        py.mesh.visible = false;
      }
      enemy.shieldHp = 0;
      enemy.hp = 0;
      enemy.hitFlashTimer = 0.1;
      enemy.koTimer = 0.55;
      enemy.telegraph = 'none';
      enemy.telegraphRing.visible = false;
      if (enemy.shieldMesh) enemy.shieldMesh.visible = false;
      living.spawnBurst(
        enemy.x,
        enemy.y + 1.5,
        enemy.z,
        enemy.isBoss ? 52 : 20,
        enemy.isBoss ? 0xff2b57 : 0x38bdf8,
        1.6,
        enemy.isBoss ? 1.6 : 1,
      );
      if (enemy.isBoss) {
        living.spawnShockwave(enemy.x, enemy.y + 0.5, enemy.z, 28, 0xff2b57);
        sound.playExplosion();
      }
      if (lockedTarget === enemy) lockedTarget = null;
      return {
        killed: true,
        feedback: enemy.isBoss ? `${enemy.name} ONE-SHOT OBLITERATED!` : 'ENFORCER ELIMINATED',
        scoreGain: enemy.isBoss ? 3500 : 240,
      };
    }

    // Pylon shield check for Eclipse & Archon Zero
    const alivePylons = enemy.pylons.filter((p) => p.alive);
    if (
      (enemy.kind === 'boss_eclipse' || enemy.kind === 'boss_overlord') &&
      alivePylons.length > 0 &&
      (attackKind === 'laser_eyes' || attackKind === 'bio_slam' || attackKind === 'devastator' || attackKind === 'tendrils')
    ) {
      const p = alivePylons[0];
      p.hp -= baseDamage * 1.4;
      living.spawnBurst(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z, 8, 0xfbbf24, 1.15);
      if (p.hp <= 0) {
        p.alive = false;
        p.mesh.visible = false;
        sound.playExplosion();
        living.spawnShockwave(p.mesh.position.x, 0.2, p.mesh.position.z, 10, 0xc084fc);
        if (enemy.pylons.every((py) => !py.alive)) {
          enemy.bossPhase = enemy.kind === 'boss_overlord' ? 'laser_immune' : 'staggered';
          enemy.staggerTimer = enemy.kind === 'boss_overlord' ? 2.5 : 5.0;
          if (enemy.shieldMesh && enemy.kind === 'boss_eclipse') enemy.shieldMesh.visible = false;
          return { killed: false, feedback: 'ALL PYLONS SHATTERED!', scoreGain: 750 };
        }
        return { killed: false, feedback: 'OUTER PYLON DESTROYED!', scoreGain: 400 };
      }
    }

    const res = computeAttackDamage({
      baseDamage,
      attackKind,
      targetKind: enemy.kind,
      bossPhase: enemy.bossPhase,
      isFlanking,
      activePylons: alivePylons.length,
      upgrades,
    });

    // Visual deflection sparks if attack was negated by power-specific immunity!
    if (res.hpDamage <= 0 && res.shieldDamage <= 0) {
      living.spawnBurst(enemy.x, enemy.y + enemy.height * 0.55, enemy.z, 10, 0xfde047, 1.25, 0.85);
      return { killed: false, feedback: res.feedbackHint, scoreGain: 0 };
    }

    enemy.hp -= res.hpDamage;
    enemy.hitFlashTimer = 0.08;
    enemy.aggroed = true;

    if (enemy.shieldHp > 0 && res.shieldDamage > 0) {
      enemy.shieldHp = Math.max(0, enemy.shieldHp - res.shieldDamage);
      if (enemy.shieldHp <= 0) {
        enemy.bossPhase = 'staggered';
        enemy.staggerTimer = 5.0;
        if (enemy.shieldMesh) enemy.shieldMesh.visible = false;
        living.spawnShockwave(enemy.x, enemy.y + 1, enemy.z, 12, 0x38bdf8);
      }
    }

    if (res.staggerApplied) {
      enemy.bossPhase = 'staggered';
      enemy.staggerTimer = 3.8;
      enemy.telegraph = 'none';
      enemy.telegraphRing.visible = false;
      if (enemy.shieldMesh && enemy.kind === 'boss_phantom') enemy.shieldMesh.visible = false;
    }

    if (!enemy.isBoss) {
      enemy.vx = -(toAtkX / len) * (attackKind === 'bio_slam' ? 14 : 6);
      enemy.vz = -(toAtkZ / len) * (attackKind === 'bio_slam' ? 14 : 6);
      enemy.vy = Math.max(enemy.vy, attackKind === 'bio_slam' ? 8 : 3);
    }

    if (enemy.hp <= 0) {
      enemy.koTimer = 0.55;
      enemy.telegraph = 'none';
      enemy.telegraphRing.visible = false;
      if (enemy.shieldMesh) enemy.shieldMesh.visible = false;
      living.spawnBurst(
        enemy.x,
        enemy.y + 1.5,
        enemy.z,
        enemy.isBoss ? 48 : 18,
        enemy.isBoss ? 0xff2b57 : 0x38bdf8,
        1.5,
        enemy.isBoss ? 1.55 : 1,
      );
      if (enemy.isBoss) {
        living.spawnShockwave(enemy.x, enemy.y + 0.5, enemy.z, 26, 0xff2b57);
        sound.playExplosion();
      }
      if (lockedTarget === enemy) lockedTarget = null;
      return {
        killed: true,
        feedback: enemy.isBoss ? `${enemy.name} OBLITERATED!` : 'ENFORCER ELIMINATED',
        scoreGain: enemy.isBoss ? 3500 : 240,
      };
    }

    return { killed: false, feedback: res.feedbackHint, scoreGain: Math.round(res.hpDamage * 0.6) };
  };

  const triggerTendrilVfx = (origin: THREE.Vector3, targets: THREE.Vector3[]) => {
    tendrilTimer = 0.48;
    for (let i = 0; i < tendrilLines.length; i++) {
      const line = tendrilLines[i];
      const tgt = targets[i];
      if (!tgt) {
        line.visible = false;
        continue;
      }
      line.visible = true;
      const midX = (origin.x + tgt.x) * 0.5 + Math.cos(i * 1.7) * 1.4;
      const midY = (origin.y + tgt.y) * 0.5 + 1.6 + Math.sin(i * 2.1) * 0.9;
      const midZ = (origin.z + tgt.z) * 0.5;
      const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let s = 0; s < TENDRIL_PTS; s++) {
        const t = s / (TENDRIL_PTS - 1);
        const u = 1 - t;
        const px = u * u * origin.x + 2 * u * t * midX + t * t * tgt.x;
        const py = u * u * origin.y + 2 * u * t * midY + t * t * tgt.y;
        const pz = u * u * origin.z + 2 * u * t * midZ + t * t * tgt.z;
        attr.setXYZ(s, px, py, pz);
      }
      attr.needsUpdate = true;
    }
  };

  const triggerBioSpikesVfx = (x: number, y: number, z: number) => {
    spikeGroup.position.set(x, y, z);
    spikeGroup.scale.set(1, 0.1, 1);
    spikeGroup.visible = true;
    spikeTimer = 0.85;
  };

  const spawnNotorietySquad = (playerX: number, playerZ: number, notoriety: number) => {
    const activeNormal = enemies.filter((e) => !e.isBoss && !e.dead && e.koTimer <= 0 && e.corpseTimer <= 0).length;
    const cap = Math.min(10, 3 + notoriety * 2);
    if (activeNormal >= cap) return;
    const angle = Math.random() * Math.PI * 2;
    const dist = 32 + Math.random() * 18;
    const sx = playerX + Math.cos(angle) * dist;
    const sz = playerZ + Math.sin(angle) * dist;
    const surf = getRoadSurface(sx, sz);
    if (!surf.onLand) return;
    const kind: EnemyKind =
      notoriety >= 3 && Math.random() > 0.55
        ? 'riot_charger'
        : notoriety >= 2 && Math.random() > 0.5
          ? 'sniper_drone'
          : 'enforcer';
    spawnEnemy(kind, sx, sz);
  };

  const spawnSnitchResponse = (x: number, z: number, notoriety: number) => {
    const activeNormal = enemies.filter((e) => !e.isBoss && !e.dead && e.koTimer <= 0 && e.corpseTimer <= 0).length;
    if (activeNormal >= 12) return;
    for (let i = 0; i < 2; i++) {
      const a = Math.random() * Math.PI * 2;
      const sx = x + Math.cos(a) * (16 + i * 8);
      const sz = z + Math.sin(a) * (16 + i * 8);
      if (getRoadSurface(sx, sz).onLand) {
        spawnEnemy(i === 1 && notoriety >= 3 ? 'riot_charger' : 'enforcer', sx, sz);
      }
    }
  };

  const clearCorpses = () => {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.corpseTimer > 0 || e.dead) {
        root.remove(e.group);
        for (const py of e.pylons) root.remove(py.mesh);
        enemies.splice(i, 1);
      }
    }
  };

  const getActiveBossHud = (): BossHudInfo | null => {
    const boss = enemies.find((e) => e.isBoss && !e.dead && e.koTimer <= 0 && e.corpseTimer <= 0);
    if (!boss) return null;
    const alivePylons = boss.pylons.filter((p) => p.alive).length;
    const phaseHint =
      boss.kind === 'boss_singularity'
        ? boss.desperation
          ? 'DESPERATION <35% — GRAVITY + ORBS + BEAM SWEEP! PARRY [F] · DODGE [CTRL] · BEAM [ALT]'
          : boss.regenTimer > 0
            ? 'SINGULARITY RECONSTITUTING ITS EVENT SHIELD — PUSH THROUGH NOW!'
            : boss.mechKind === 1
              ? boss.mechWindup > 0
                ? 'GRAVITY WELL CHARGING — FLY / BOOST OUTWARD!'
                : 'GRAVITY WELL PULLING — BREAK FREE WITH FLIGHT [BACKQUOTE]!'
              : boss.mechKind === 2
                ? boss.mechWindup > 0
                  ? 'EVENT-HORIZON COLLAPSE TELEGRAPH — JUMP THE RING!'
                  : 'COLLAPSE SHOCKWAVE — JUMP / FLY OVER THE RING!'
                : boss.mechKind === 3
                  ? 'SINGULARITY ORBS HOMING — STRAFE, DODGE [CTRL] OR PARRY [F]!'
                  : boss.mechKind === 4
                    ? boss.mechWindup > 0
                      ? 'ACCRETION BEAM CHARGING — MOVE OFF THE RED LINE!'
                      : 'ACCRETION BEAM SWEEP — FLY OVER IT OR DODGE [CTRL]!'
                    : boss.mechKind === 5
                      ? 'PHASE RIFTS OPEN — DESTROY HOMING ORBS, TRACK THE REAL BOSS!'
                      : boss.bossPhase === 'staggered'
                        ? 'SINGULARITY FRACTURED — STRIKE WITH COSMIC FORCE!'
                        : 'EVENT-HORIZON BOSS — PARRY BLUE [F] · DODGE VOID SURGES [CTRL]!'
        : boss.kind === 'boss_shadow_cel'
        ? boss.bossPhase === 'shielded'
          ? 'MIRROR GUARD ACTIVE — PARRY [F], FLANK, OR SUPER LASER [ALT]!'
          : boss.bossPhase === 'staggered'
            ? 'SHADOW CEL STAGGERED — PUNISH NOW!'
            : 'EQUAL-STRENGTH CLONE — PARRY BLUE [F] · DODGE RED [CTRL]!'
        : boss.bossPhase === 'laser_immune'
          ? 'MIRROR ARMOR (LASER IMMUNE!) — PARRY [F], BIO-SLAM [2], OR MELEE'
          : boss.bossPhase === 'melee_immune'
            ? 'KINETIC SHELL (MELEE RESISTANT!) — LASER EYES [E] OR TENDRILS [1]'
            : boss.bossPhase === 'phase_shield'
              ? 'PHASE CLOAKED — RIP WITH BIO-SLAM [2], DEVASTATOR [3], OR PARRY [F]'
              : boss.bossPhase === 'shielded'
                ? 'FRONT SHIELD ACTIVE — MELT WITH LASER EYES [E] OR FLANK'
                : boss.bossPhase === 'airborne'
                  ? 'AIRBORNE GUNSHIP — SLICE TURBINES WITH LASER EYES [E] OR TENDRILS [1]'
                  : boss.bossPhase === 'pylon_shield'
                    ? `REACTOR SHIELDED — DESTROY ${alivePylons} OUTER PYLON${alivePylons > 1 ? 'S' : ''}`
                    : boss.bossPhase === 'staggered'
                      ? 'STAGGERED — UNLEASH MAXIMUM DEVASTATION!'
                      : 'PARRY BLUE TELEGRAPH [F] · DODGE RED [CTRL]';

    return {
      name: boss.name,
      title: boss.title,
      hp: Math.max(0, Math.round(boss.hp)),
      maxHp: boss.maxHp,
      shieldHp: Math.max(0, Math.round(boss.shieldHp)),
      maxShieldHp: boss.maxShieldHp,
      phaseHint,
      telegraph: boss.telegraph,
    };
  };

  const spawnHomingOrb = (
    e: EnemyUnit,
    sx: number,
    sy: number,
    sz: number,
    tx: number,
    ty: number,
    tz: number,
    baseDamage = 26,
  ) => {
    const acquired = acquireOrbMesh();
    if (!acquired) return;
    const mesh = acquired.mesh;
    mesh.position.set(sx, sy, sz);
    mesh.scale.setScalar(1);
    const dx = tx - sx;
    const dy = ty - sy;
    const dz = tz - sz;
    const d = Math.hypot(dx, dy, dz) || 1;
    const speed = 17;
    const diffMult = getDifficultyMultipliers(difficulty);
    projectiles.push({
      mesh,
      x: sx,
      y: sy,
      z: sz,
      vx: (dx / d) * speed,
      vy: (dy / d) * speed + 1.2,
      vz: (dz / d) * speed,
      life: 4.8,
      damage: Math.round(baseDamage * diffMult.enemyDamageMult),
      kind: 'orb',
      radius: 1.95,
      homing: 2.3,
      poolIndex: acquired.poolIndex,
    });
    living.spawnBurst(sx, sy, sz, 6, 0xe879f9, 1.1, 0.8);
  };

  const fireBallisticShot = (e: EnemyUnit, dx: number, dy: number, dz: number, spread = 0) => {
    const mat = e.isBoss ? bossBoltMat : bulletTracerMat;
    const pMesh = new THREE.Mesh(tracerGeo, mat);
    const sx = e.x + Math.sin(e.yaw) * (e.radius + 0.35);
    const sy = e.y + e.height * 0.64;
    const sz = e.z + Math.cos(e.yaw) * (e.radius + 0.35);
    pMesh.position.set(sx, sy, sz);
    root.add(pMesh);

    const d3 = Math.hypot(dx, dy + 0.65, dz) || 1;
    const pSpd = e.isBoss ? 52 : 44;
    const vx = (dx / d3 + (Math.random() - 0.5) * spread) * pSpd;
    const vy = ((dy + 0.65) / d3 + (Math.random() - 0.5) * spread * 0.4) * pSpd;
    const vz = (dz / d3 + (Math.random() - 0.5) * spread) * pSpd;

    _lookVec.set(sx + vx, sy + vy, sz + vz);
    pMesh.lookAt(_lookVec);

    if (e.rig.muzzleFlash) {
      e.rig.muzzleFlash.visible = true;
      e.muzzleTimer = 0.08;
    }

    const diffMult = getDifficultyMultipliers(difficulty);
    projectiles.push({
      mesh: pMesh,
      x: sx,
      y: sy,
      z: sz,
      vx: vx * (difficulty === 'insane' ? 1.22 : 1.0),
      vy: vy * (difficulty === 'insane' ? 1.22 : 1.0),
      vz: vz * (difficulty === 'insane' ? 1.22 : 1.0),
      life: 2.6,
      damage: Math.round((e.kind === 'boss_shadow_cel' ? 22 : e.isBoss ? 16 : 9) * diffMult.enemyDamageMult),
      kind: 'bolt',
      radius: 1.35,
      homing: 0,
    });
  };

  const _combatCullSphere = new THREE.Sphere();
  const _combatCullCenter = new THREE.Vector3();

  const update: CombatSystem['update'] = ({
    dt,
    elapsed,
    playerX,
    playerY,
    playerZ,
    playerParryActive,
    playerInvuln,
    notoriety = 0,
    frustum,
    renderDistance,
    onPlayerHit,
    onGravityPull,
    onMissionComplete,
  }) => {
    // Animate Free-Roam Mission Start Beacon even when no enemies are nearby
    if (beaconGroup.visible) {
      beaconDiamond.rotation.y = elapsed * 2.2;
      beaconDiamond.position.y = 3.2 + Math.sin(elapsed * 3.4) * 0.45;
      beaconRing.rotation.z = -elapsed * 1.4;
    }

    if (tendrilTimer > 0) {
      tendrilTimer = Math.max(0, tendrilTimer - dt);
      if (tendrilTimer <= 0) tendrilLines.forEach((l) => (l.visible = false));
    }
    if (spikeTimer > 0) {
      spikeTimer = Math.max(0, spikeTimer - dt);
      const u = 1 - spikeTimer / 0.85;
      const hScale = u < 0.25 ? u / 0.25 : 1 - (u - 0.25) / 0.75;
      spikeGroup.scale.set(1, Math.max(0.05, hScale * 1.25), 1);
      if (spikeTimer <= 0) spikeGroup.visible = false;
    }

    let activeAttackers = 0;
    for (const e of enemies) {
      if (!e.dead && e.koTimer <= 0 && e.corpseTimer <= 0 && e.telegraph !== 'none') activeAttackers++;
    }

    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.dead) continue;

      // Muzzle flash timer
      if (e.muzzleTimer > 0) {
        e.muzzleTimer = Math.max(0, e.muzzleTimer - dt);
        if (e.muzzleTimer <= 0 && e.rig.muzzleFlash) e.rig.muzzleFlash.visible = false;
      }

      // 5-Minute Corpse Persistence after KO topple!
      if (e.corpseTimer > 0) {
        e.corpseTimer -= dt;
        if (e.corpseTimer <= 0) {
          e.dead = true;
          root.remove(e.group);
          for (const py of e.pylons) root.remove(py.mesh);
          enemies.splice(i, 1);
        }
        continue;
      }

      // KO topple transition -> enters 5-minute corpse persistence on the ground!
      if (e.koTimer > 0) {
        e.koTimer -= dt;
        const p = 1 - Math.max(0, e.koTimer / 0.55);
        const surf = getRoadSurface(e.x, e.z);
        const floorY = singularityArenaActive ? singularityArenaOrigin.y : surf.onLand ? surf.y : 0;
        e.y = Math.max(floorY + 0.22, e.y - dt * 12);
        e.group.position.set(e.x, e.y, e.z);
        e.group.rotation.set(p * (Math.PI * 0.48), e.yaw, 0);
        if (e.koTimer <= 0) {
          if (e.isBoss && e.missionId) {
            const m =
              missions.find((item) => item.id === e.missionId) ??
              villainMissions.find((item) => item.id === e.missionId);
            missionEngaged = false;
            if (m && !m.completed) {
              m.completed = true;
              onMissionComplete(m);
            }
          }
          if (e.kind === 'sniper_drone' || e.kind === 'boss_valkyrie' || e.kind === 'boss_eclipse' || e.kind === 'boss_singularity') {
            e.dead = true;
            root.remove(e.group);
            for (const py of e.pylons) root.remove(py.mesh);
            enemies.splice(i, 1);
          } else {
            e.corpseTimer = CORPSE_PERSISTENCE_SEC;
          }
        }
        continue;
      }

      if (e.hitFlashTimer > 0) {
        e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
        e.group.scale.setScalar(e.hitFlashTimer > 0 ? 1.06 : 1.0);
      }

      if (e.staggerTimer > 0) {
        e.staggerTimer = Math.max(0, e.staggerTimer - dt);
        if (e.staggerTimer <= 0) {
          e.bossPhase =
            e.kind === 'boss_titan' && e.shieldHp > 0 ? 'shielded' :
            e.kind === 'boss_valkyrie' ? 'airborne' :
            e.kind === 'boss_oni' ? 'laser_immune' :
            e.kind === 'boss_leviathan' ? 'melee_immune' :
            e.kind === 'boss_phantom' ? 'phase_shield' :
            e.kind === 'boss_overlord' ? (e.pylons.some((p) => p.alive) ? 'pylon_shield' : 'laser_immune') :
            e.kind === 'boss_eclipse' && e.pylons.some((p) => p.alive) ? 'pylon_shield' : 'normal';
          if (e.shieldMesh && e.bossPhase !== 'normal') e.shieldMesh.visible = true;
        }
      }

      // Shadow Cel Mirror Guard cycle (toggles counter-guard stance every 6.5s!)
      if (e.kind === 'boss_shadow_cel' && e.staggerTimer <= 0) {
        e.phaseShiftTimer -= dt;
        if (e.phaseShiftTimer <= 0) {
          e.phaseShiftTimer = e.bossPhase === 'shielded' ? 5.5 : 4.2;
          e.bossPhase = e.bossPhase === 'shielded' ? 'normal' : 'shielded';
          if (e.shieldMesh) e.shieldMesh.visible = e.bossPhase === 'shielded';
          if (e.bossPhase === 'shielded') {
            living.spawnShockwave(e.x, e.y + 1, e.z, 10, 0xff2b57);
          }
        }
      }

      // Archon Zero Adaptive Shield Rotation (switches Mirror <-> Kinetic every 9s!)
      if (e.kind === 'boss_overlord' && e.staggerTimer <= 0 && e.bossPhase !== 'pylon_shield') {
        e.phaseShiftTimer -= dt;
        if (e.phaseShiftTimer <= 0) {
          e.phaseShiftTimer = 9.0;
          e.bossPhase = e.bossPhase === 'laser_immune' ? 'melee_immune' : 'laser_immune';
          if (e.shieldMesh) {
            e.shieldMesh.visible = true;
            (e.shieldMesh.material as THREE.MeshBasicMaterial).color.setHex(
              e.bossPhase === 'laser_immune' ? 0xfde047 : 0xc084fc,
            );
          }
          living.spawnShockwave(e.x, e.y + 1, e.z, 14, e.bossPhase === 'laser_immune' ? 0xfde047 : 0xc084fc);
        }
      }

      // Orbit Pylons
      if (e.pylons.length > 0) {
        for (const py of e.pylons) {
          if (!py.alive) continue;
          py.angle += dt * 0.55;
          py.mesh.position.set(
            e.x + Math.cos(py.angle) * 15,
            2.7 + Math.sin(elapsed * 3.2 + py.angle) * 0.55,
            e.z + Math.sin(py.angle) * 15,
          );
          py.mesh.rotation.y += dt * 2.1;
        }
      }

      const dx = playerX - e.x;
      const dy = playerY - e.y;
      const dz = playerZ - e.z;
      const distXZ = Math.hypot(dx, dz) || 0.01;
      const targetYaw = Math.atan2(dx, dz);
      let moveAmt = 0;

      // 0-Star Neutrality: Street police & drones stand down immediately when Notoriety drops to 0!
      e.aggroed = shouldEnemyStayAggro({
        isBoss: e.isBoss,
        hasMissionId: Boolean(e.missionId),
        aggroed: e.aggroed,
        notoriety,
      });
      const hostile = e.isBoss || Boolean(e.missionId) || e.aggroed;

      if (!hostile) {
        e.telegraph = 'none';
        e.telegraphRing.visible = false;
        e.attackCooldown = 1.5;
        e.patrolAngle += dt * 0.45;
        const pSpd = 2.1;
        e.x += Math.sin(e.patrolAngle) * pSpd * dt;
        e.z += Math.cos(e.patrolAngle) * pSpd * dt;
        e.yaw = e.patrolAngle;
        moveAmt = pSpd;
      } else if (e.staggerTimer <= 0 && distXZ < 155) {
        e.yaw = targetYaw;

        if (e.kind === 'sniper_drone' || e.kind === 'boss_valkyrie' || e.kind === 'boss_leviathan') {
          const desiredR = e.kind === 'boss_leviathan' ? 26 : e.kind === 'boss_valkyrie' ? 28 : 20;
          const radialPush = distXZ < desiredR - 4 ? -9 : distXZ > desiredR + 6 ? 11 : 0;
          const tangentSpd = e.kind === 'boss_leviathan' ? 14 : e.kind === 'boss_valkyrie' ? 12 : 7.5;
          e.x += ((dx / distXZ) * radialPush - (dz / distXZ) * tangentSpd) * dt;
          e.z += ((dz / distXZ) * radialPush + (dx / distXZ) * tangentSpd) * dt;
          const desiredY =
            (e.kind === 'boss_leviathan' ? 15 : e.kind === 'boss_valkyrie' ? 14 : 6.5) +
            Math.sin(elapsed * 2.2 + e.x * 0.08) * 1.8;
          e.y += (desiredY - e.y) * Math.min(1, dt * 3);
          moveAmt = Math.hypot(radialPush, tangentSpd);
        } else if (e.kind === 'riot_charger' || e.kind === 'boss_behemoth' || e.kind === 'boss_oni') {
          const moveSpd = e.telegraph !== 'none' ? 2.4 : e.kind === 'boss_oni' ? 9.5 : e.isBoss ? 7.8 : 6.2;
          if (distXZ > e.radius + 2.4) {
            e.x += (dx / distXZ) * moveSpd * dt;
            e.z += (dz / distXZ) * moveSpd * dt;
            moveAmt = moveSpd;
          }
        } else if (e.kind === 'boss_phantom') {
          // Rapid flanking phantom stalker with occasional phase-blink dashes!
          const moveSpd = 10.5;
          const strafe = Math.sin(elapsed * 2.6) * 8.5;
          if (distXZ > e.radius + 2.6) {
            e.x += ((dx / distXZ) * moveSpd - (dz / distXZ) * strafe) * dt;
            e.z += ((dz / distXZ) * moveSpd + (dx / distXZ) * strafe) * dt;
            moveAmt = moveSpd;
          }
        } else if (e.kind === 'boss_singularity') {
          // Animate chest spiral galaxy shader uniform
          e.rig.torso?.traverse((obj) => {
            const mat = obj.userData.galaxyMat as THREE.ShaderMaterial | undefined;
            if (mat) mat.uniforms.uTime.value = elapsed;
          });
          const chaseSpd = distXZ > 32 ? 26 : 16.5;
          const strafe = Math.sin(elapsed * 2.4) * 11;
          if (distXZ > e.radius + 3.0) {
            e.x += ((dx / distXZ) * chaseSpd - (dz / distXZ) * strafe) * dt;
            e.z += ((dz / distXZ) * chaseSpd + (dx / distXZ) * strafe) * dt;
            moveAmt = chaseSpd;
          }
          const desiredY =
            playerY > singularityArenaOrigin.y + 4
              ? playerY + Math.sin(elapsed * 2.0) * 1.4
              : singularityArenaOrigin.y;
          e.y += (desiredY - e.y) * Math.min(1, dt * 4.0);
        } else if (e.kind === 'boss_shadow_cel') {
          // Equal-strength mirror clone: matches Cel's speed, flies up if Cel flies, dashes & strafes aggressively!
          const chaseSpd = distXZ > 28 ? 24 : 15.5;
          const strafe = Math.sin(elapsed * 3.2) * 9.5;
          if (distXZ > e.radius + 2.4) {
            e.x += ((dx / distXZ) * chaseSpd - (dz / distXZ) * strafe) * dt;
            e.z += ((dz / distXZ) * chaseSpd + (dx / distXZ) * strafe) * dt;
            moveAmt = chaseSpd;
          }
          const desiredY = playerY > 3.5 ? Math.max(2.0, playerY + Math.sin(elapsed * 2.5) * 1.2) : Math.max(0, getRoadSurface(e.x, e.z).y);
          e.y += (desiredY - e.y) * Math.min(1, dt * 4.5);
        } else if (e.kind === 'boss_eclipse') {
          e.y = 2.4 + Math.sin(elapsed * 2.4) * 0.65;
        } else {
          const spd = e.kind === 'boss_overlord' ? 8.2 : e.isBoss ? 6.2 : 6.4;
          if (distXZ > e.radius + 2.2) {
            const strafe = Math.sin(elapsed * 1.6 + i) * 2.8;
            e.x += ((dx / distXZ) * spd - (dz / distXZ) * strafe) * dt;
            e.z += ((dz / distXZ) * spd + (dx / distXZ) * strafe) * dt;
            moveAmt = spd;
          }
        }
      }

      // Gravity, vehicle collision separation & exact ground clamping for grounded enemies
      const isAerial =
        e.kind === 'sniper_drone' ||
        e.kind === 'boss_valkyrie' ||
        e.kind === 'boss_leviathan' ||
        e.kind === 'boss_eclipse' ||
        e.kind === 'boss_shadow_cel' ||
        e.kind === 'boss_singularity';
      if (!isAerial) {
        e.vy -= 24 * dt;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.z += e.vz * dt;

        // Enforce solid car collision with fast scalar AABB early-out before OBB trig
        if (!singularityArenaActive) {
          for (let vi = 0; vi < living.vehicles.length; vi++) {
            const v = living.vehicles[vi];
            if (v.standby || v.hijacked) continue;
            if (Math.abs(v.x - e.x) > 7.5 || Math.abs(v.z - e.z) > 7.5 || Math.abs(v.y - e.y) > 2.8) continue;
            const sep = resolveCopVehicleSeparation(
              e.x,
              e.z,
              v.x,
              v.z,
              v.yaw,
              v.kind === 'bus' ? 1.48 : 1.15,
              v.kind === 'bus' ? 4.35 : 2.48,
              e.radius + 0.35,
            );
            e.x = sep.x;
            e.z = sep.z;
          }
        }

        const surf = getRoadSurface(e.x, e.z);
        const floorY = singularityArenaActive ? singularityArenaOrigin.y : surf.onLand ? surf.y : 0;
        if (e.y <= floorY) {
          e.y = floorY;
          e.vy = 0;
          e.vx *= Math.pow(0.08, dt);
          e.vz *= Math.pow(0.08, dt);
        }
      }

      e.group.position.set(e.x, e.y, e.z);
      e.group.rotation.y = e.yaw;

      // =====================================================================
      // SINGULARITY EVENT-HORIZON MECHANICS: telegraphed, cooldown-gated,
      // always counterable (fly / jump / dodge / parry). Pooled VFX only.
      // =====================================================================
      if (e.kind === 'boss_singularity' && e.staggerTimer <= 0 && !e.dead && singularityArenaActive) {
        singularityMechGroup.visible = true;
        const rage = e.hp / e.maxHp < 0.35;
        e.desperation = rage;

        // Shield reconstitution window (counterplay: burst it down before it closes)
        if (e.maxShieldHp > 0 && e.shieldHp <= 0 && e.regenTimer <= 0) {
          e.shieldRegenTimer += dt;
          if (e.shieldRegenTimer >= (rage ? 6.2 : 9.0)) {
            e.shieldRegenTimer = 0;
            e.shieldHp = Math.round(e.maxShieldHp * 0.35);
            e.regenTimer = rage ? 1.6 : 2.4;
            e.bossPhase = 'regen';
            if (e.shieldMesh) {
              e.shieldMesh.visible = true;
              (e.shieldMesh.material as THREE.MeshBasicMaterial).color.setHex(0xe879f9);
            }
            living.spawnShockwave(e.x, e.y + 1.0, e.z, 16, 0xe879f9);
            sound.playTelegraph(true);
          }
        } else {
          e.shieldRegenTimer = 0;
        }
        if (e.regenTimer > 0) {
          e.regenTimer = Math.max(0, e.regenTimer - dt);
          if (e.regenTimer <= 0) {
            e.bossPhase = rage ? 'desperation' : 'normal';
            if (e.shieldMesh) e.shieldMesh.visible = false;
          }
        }

        const active = e.mechKind > 0 && e.mechWindup <= 0;
        if (e.mechKind > 0) {
          e.mechTimer = Math.max(0, e.mechTimer - dt);
          e.mechWindup = Math.max(0, e.mechWindup - dt);

          if (e.mechKind === 1) {
            gravityWellGroup.visible = true;
            gravityWellGroup.position.set(e.x, e.y + 1.1, e.z);
            gravityRings.forEach((ring, idx) => {
              ring.rotation.z = elapsed * (0.9 + idx * 0.4) * (idx % 2 === 0 ? 1 : -1);
              ring.scale.setScalar(0.85 + Math.sin(elapsed * 4 + idx) * 0.12);
            });
            if (active && distXZ < 48) {
              const pullStrength = (rage ? 8.6 : 6.4) * (1 - Math.min(1, distXZ / 52) * 0.45);
              onGravityPull?.(-dx / distXZ, -dz / distXZ, pullStrength, dt);
              e.mechTick = Math.max(0, e.mechTick - dt);
              if (distXZ < 5.5 && e.mechTick <= 0 && !playerInvuln) {
                onPlayerHit(Math.round(16 * getDifficultyMultipliers(difficulty).enemyDamageMult), false, e);
                e.mechTick = 1.0;
              }
            }
          } else if (e.mechKind === 2) {
            collapseRing.visible = true;
            const floor = singularityArenaOrigin.y + 0.14;
            collapseRing.position.set(e.x, floor, e.z);
            const u = active ? 1 - Math.max(0, e.mechTimer) / 2.0 : 0;
            const ringR = 3 + u * 57;
            collapseRing.scale.setScalar(ringR);
            (collapseRing.material as THREE.MeshBasicMaterial).opacity = active ? 0.9 * (1 - u * 0.35) : 0.35;
            if (active && e.mechTick <= 0) {
              const pDist = Math.hypot(playerX - e.x, playerZ - e.z);
              const nearFloor = Math.abs(playerY - singularityArenaOrigin.y) < 5.5;
              if (nearFloor && Math.abs(pDist - ringR) < 2.8) {
                e.mechTick = 1.2;
                if (!playerInvuln) {
                  onPlayerHit(
                    Math.round(26 * getDifficultyMultipliers(difficulty).enemyDamageMult),
                    false,
                    e,
                  );
                }
                living.spawnBurst(playerX, playerY + 0.4, playerZ, 10, 0xff2b57, 1.2, 1.0);
              }
            } else {
              e.mechTick = Math.max(0, e.mechTick - dt);
            }
          } else if (e.mechKind === 3) {
            if (active && e.mechTick <= 0) {
              e.mechTick = 1;
              const volley = rage ? 6 : 4;
              for (let s = 0; s < volley; s++) {
                const a = (s / volley) * Math.PI * 2 + elapsed * 0.6;
                spawnHomingOrb(
                  e,
                  e.x + Math.cos(a) * 1.6,
                  e.y + 1.5,
                  e.z + Math.sin(a) * 1.6,
                  playerX,
                  playerY + 1.0,
                  playerZ,
                  24,
                );
              }
              living.spawnShockwave(e.x, e.y + 1, e.z, 12, 0xe879f9);
            }
          } else if (e.mechKind === 4) {
            sweepGroup.visible = true;
            sweepGroup.position.set(e.x, e.y + 1.25, e.z);
            if (active) {
              e.beamAngle += dt * (rage ? 2.6 : 1.7);
              e.mechTick = Math.max(0, e.mechTick - dt);
            }
            sweepGroup.rotation.y = e.beamAngle;
            (sweepBeam.material as THREE.MeshBasicMaterial).opacity = active ? 0.78 : 0.28;
            sweepCoreMat.opacity = active ? 0.95 : 0.4;
            if (active) {
              const ang = Math.atan2(playerX - e.x, playerZ - e.z);
              let beamDiff = ang - e.beamAngle;
              while (beamDiff > Math.PI) beamDiff -= Math.PI * 2;
              while (beamDiff < -Math.PI) beamDiff += Math.PI * 2;
              const beamHit =
                Math.abs(beamDiff) < 0.1 &&
                distXZ < 62 &&
                Math.abs(playerY - (e.y + 1.25)) < 7.5;
              if (beamHit && e.mechTick <= 0) {
                e.mechTick = 0.5;
                if (playerParryActive) {
                  onPlayerHit(0, true, e);
                } else if (!playerInvuln) {
                  onPlayerHit(
                    Math.round(22 * getDifficultyMultipliers(difficulty).enemyDamageMult),
                    false,
                    e,
                  );
                }
                living.spawnBurst(playerX, playerY + 1, playerZ, 8, 0xff2b57, 1.1, 0.9);
              }
            }
          } else if (e.mechKind === 5) {
            riftGroup.visible = true;
            riftRings.forEach((rift, idx) => {
              const a = elapsed * 0.9 + (idx / 3) * Math.PI * 2;
              rift.position.set(e.x + Math.cos(a) * 8.5, singularityArenaOrigin.y + 1.1, e.z + Math.sin(a) * 8.5);
              rift.rotation.z = elapsed * 2.2 + idx;
            });
            if (active && e.mechTick <= 0) {
              e.mechTick = 1;
              for (let idx = 0; idx < 3; idx++) {
                const rift = riftRings[idx];
                spawnHomingOrb(
                  e,
                  rift.position.x,
                  rift.position.y + 0.4,
                  rift.position.z,
                  playerX,
                  playerY + 1.0,
                  playerZ,
                  22,
                );
              }
              // Blink the real boss to a new flanking position.
              const blinkA = elapsed * 1.7;
              e.x += Math.cos(blinkA) * 9;
              e.z += Math.sin(blinkA) * 9;
              living.spawnShockwave(e.x, e.y + 1, e.z, 10, 0xd946ef);
            }
          }

          if (e.mechTimer <= 0) {
            e.mechKind = 0;
            e.mechCd = rage ? 4.2 : 7.4;
            e.bossPhase = rage ? 'desperation' : 'normal';
            gravityWellGroup.visible = false;
            collapseRing.visible = false;
            sweepGroup.visible = false;
            riftGroup.visible = false;
          }
        } else {
          gravityWellGroup.visible = false;
          collapseRing.visible = false;
          sweepGroup.visible = false;
          riftGroup.visible = false;
          e.mechCd -= dt;
          if (rage) e.bossPhase = 'desperation';
          if (e.mechCd <= 0 && distXZ < 110) {
            e.mechSeq = (e.mechSeq % 5) + 1;
            e.mechKind = e.mechSeq;
            e.mechTick = 0;
            if (e.mechKind === 1) {
              e.mechWindup = 1.35;
              e.mechTimer = 3.0;
              e.bossPhase = 'gravity_well';
            } else if (e.mechKind === 2) {
              e.mechWindup = 1.3;
              e.mechTimer = 2.0;
              e.bossPhase = 'collapse';
            } else if (e.mechKind === 3) {
              e.mechWindup = 1.0;
              e.mechTimer = 1.4;
              e.bossPhase = 'orb_barrage';
            } else if (e.mechKind === 4) {
              e.mechWindup = 1.5;
              e.mechTimer = 3.4;
              e.beamAngle = Math.atan2(dx, dz);
              e.bossPhase = 'accretion_sweep';
            } else {
              e.mechWindup = 1.15;
              e.mechTimer = 1.6;
              e.bossPhase = 'phase_rift';
            }
            sound.playTelegraph(false);
            living.spawnShockwave(e.x, e.y + 0.8, e.z, 7, e.mechKind === 4 ? 0xff2b57 : 0xe879f9);
          }
        }
      } else if (e.kind === 'boss_singularity') {
        gravityWellGroup.visible = false;
        collapseRing.visible = false;
        sweepGroup.visible = false;
        riftGroup.visible = false;
      }

      const inFrustum =
        e.isBoss ||
        !frustum ||
        frustum.intersectsSphere(
          _combatCullSphere.set(_combatCullCenter.set(e.x, e.y + 1.2, e.z), Math.max(2.5, e.radius + 1.5)),
        );
      const maxVisDist = Math.max(220, renderDistance ?? 420);
      setCulledGroupVisible(e.group, inFrustum && (e.isBoss || distXZ <= maxVisDist));

      // =====================================================================
      // HEAVY ARTICULATED BEAST & TROOPER ANIMATIONS (Sodium Frustum + 135m Culled)
      // =====================================================================
      if (e.isBoss || (inFrustum && distXZ <= 135)) {
        const rig = e.rig;
        if (moveAmt > 0.3) {
          e.walkPhase += dt * (e.isBoss ? 5.8 : 9.5);
        }
        const stride = moveAmt > 0.3 ? Math.sin(e.walkPhase) : 0;
        const windup = e.telegraph !== 'none' ? 1 : 0;

        if (rig.leftLeg && rig.rightLeg) {
          rig.leftLeg.rotation.x = stride * (e.isBoss ? 0.55 : 0.72);
          rig.rightLeg.rotation.x = -stride * (e.isBoss ? 0.55 : 0.72);
        }
        if (rig.torso && !isAerial) {
          rig.torso.rotation.x = e.staggerTimer > 0 ? 0.32 : windup ? -0.18 : moveAmt > 0.3 ? 0.12 : 0;
          rig.torso.rotation.z = stride * (e.isBoss ? 0.08 : 0.04);
        }
        if (rig.leftArm && rig.rightArm) {
          if (e.staggerTimer > 0) {
            rig.leftArm.rotation.x = 0.25;
            rig.rightArm.rotation.x = 0.25;
            rig.leftArm.rotation.z = -0.45;
            rig.rightArm.rotation.z = 0.45;
          } else if (windup) {
            // Dramatic overhead beast cleave / slam windup!
            const pulse = Math.sin(elapsed * 20) * 0.14;
            rig.leftArm.rotation.x = -2.35 + pulse;
            rig.rightArm.rotation.x = -2.45 - pulse;
            rig.leftArm.rotation.z = -0.35;
            rig.rightArm.rotation.z = 0.35;
          } else if (e.kind === 'enforcer') {
            // Aiming rifle cleanly forward toward Cel!
            rig.rightArm.rotation.x = -1.35 + (e.muzzleTimer > 0 ? -0.16 : 0);
            rig.leftArm.rotation.x = -1.15;
            rig.leftArm.rotation.z = 0.28;
            rig.rightArm.rotation.z = -0.12;
          } else {
            rig.leftArm.rotation.x = -stride * 0.65 - (e.isBoss ? 0.35 : 0.1);
            rig.rightArm.rotation.x = stride * 0.65 - (e.isBoss ? 0.35 : 0.1);
            rig.leftArm.rotation.z = e.isBoss ? -0.2 : 0;
            rig.rightArm.rotation.z = e.isBoss ? 0.2 : 0;
          }
        }
        if (rig.extraArms) {
          rig.extraArms.forEach((arm, idx) => {
            arm.rotation.x = -1.2 + Math.sin(elapsed * 6.5 + idx * 2.1) * 0.65;
            arm.rotation.z = (idx === 0 ? -1 : 1) * (0.4 + Math.cos(elapsed * 5) * 0.25);
          });
        }
        if (rig.wings) {
          const flap = Math.sin(elapsed * (e.kind === 'boss_leviathan' ? 6.5 : 4.2)) * 0.52;
          rig.wings[0].rotation.z = flap;
          if (rig.wings[1]) rig.wings[1].rotation.z = -flap;
        }
        if (rig.tailSegs) {
          rig.tailSegs.forEach((seg, idx) => {
            seg.position.x = Math.sin(elapsed * 6.2 - idx * 0.75) * (0.35 + idx * 0.22);
            seg.position.y = Math.cos(elapsed * 4.5 - idx * 0.6) * 0.28;
          });
        }
        if (rig.halo) {
          rig.halo.rotation.z = elapsed * 2.4;
        }
        if (e.shieldMesh && e.shieldMesh.visible) {
          e.shieldMesh.rotation.y = elapsed * 1.4;
        }
      }

      // Attack Telegraph & Execution (Aggressive multi-burst beasts; neutral 0-star cops hold fire!)
      if (hostile && e.staggerTimer <= 0 && distXZ < 68) {
        if (e.telegraph !== 'none') {
          e.telegraphTimer -= dt;
          e.telegraphRing.visible = true;
          e.telegraphRing.rotation.z = elapsed * 6;
          const pulse = 1 + Math.sin(elapsed * 22) * 0.16;
          e.telegraphRing.scale.setScalar(pulse);
          (e.telegraphRing.material as THREE.MeshBasicMaterial).color.setHex(
            e.telegraph === 'parry_blue' ? 0x38bdf8 : 0xff2b57,
          );

          if (e.telegraphTimer <= 0) {
            const diffMult = getDifficultyMultipliers(difficulty);
            const wasBlue = e.telegraph === 'parry_blue';
            e.telegraph = 'none';
            e.telegraphRing.visible = false;
            const baseCd = e.kind === 'boss_shadow_cel' ? 1.25 : e.isBoss ? 1.85 : 2.4;
            e.attackCooldown = baseCd / diffMult.enemyCadenceMult;

            const isRanged =
              e.kind === 'sniper_drone' ||
              e.kind === 'boss_valkyrie' ||
              e.kind === 'boss_leviathan' ||
              e.kind === 'boss_eclipse' ||
              distXZ > 9.5;
            if (isRanged) {
              // Bosses unleash multi-round fan/burst ballistic volleys (Insane adds +1 extra bolt!)
              const shots =
                (e.kind === 'boss_shadow_cel' ? 4 : e.isBoss ? 3 : 1) + (difficulty === 'insane' ? 1 : 0);
              for (let s = 0; s < shots; s++) {
                fireBallisticShot(e, dx, dy, dz, e.kind === 'boss_shadow_cel' ? 0.08 : e.isBoss ? 0.12 : 0.03);
              }
            } else {
              // Heavy melee lunge / cleave + shockwave slam for beasts!
              if (e.isBoss || e.kind === 'riot_charger') {
                const lungeSpeed =
                  (e.kind === 'boss_shadow_cel' ? 24 : e.isBoss ? 18 : 14) *
                  (difficulty === 'insane' ? 1.22 : 1.0);
                e.vx = (dx / distXZ) * lungeSpeed;
                e.vz = (dz / distXZ) * lungeSpeed;
                if (e.isBoss) {
                  living.spawnShockwave(e.x, e.y + 0.1, e.z, e.kind === 'boss_shadow_cel' ? 12 : 9.5, wasBlue ? 0x38bdf8 : 0xff3b5c);
                }
              }
              if (distXZ < e.radius + 5.2 && Math.abs(dy) < 4.5) {
                if (wasBlue && playerParryActive) {
                  onPlayerHit(0, true, e);
                } else if (!playerInvuln) {
                  const baseMeleeDmg = e.kind === 'boss_shadow_cel' ? 34 : e.isBoss ? 22 : 11;
                  onPlayerHit(Math.round(baseMeleeDmg * diffMult.enemyDamageMult), false, e);
                }
              }
            }
          }
        } else {
          const diffMult = getDifficultyMultipliers(difficulty);
          e.attackCooldown -= dt;
          if (e.attackCooldown <= 0 && activeAttackers < (difficulty === 'insane' ? 6 : 4) && distXZ < (e.isBoss ? 68 : 42)) {
            activeAttackers++;
            const isParryable =
              (e.kind === 'enforcer' ||
                e.kind === 'boss_behemoth' ||
                e.kind === 'boss_titan' ||
                e.kind === 'boss_oni' ||
                e.kind === 'boss_phantom' ||
                e.kind === 'boss_overlord' ||
                e.kind === 'boss_shadow_cel') &&
              distXZ < 15;
            e.telegraph = isParryable ? 'parry_blue' : 'dodge_red';
            const baseTele = e.kind === 'boss_shadow_cel' ? 0.56 : e.isBoss ? 0.62 : 0.52;
            e.telegraphTimer = Math.max(0.34, baseTele / (difficulty === 'insane' ? 1.25 : 1.0));
            sound.playTelegraph(isParryable);
          }
        }
      } else {
        e.telegraph = 'none';
        e.telegraphRing.visible = false;
      }
    }

    // Update Ballistic Tracer Projectiles + homing Singularity orbs
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.life -= dt;

      if (p.kind === 'orb' && p.homing > 0) {
        const desiredX = playerX - p.x;
        const desiredY = playerY + 1.0 - p.y;
        const desiredZ = playerZ - p.z;
        const desiredLen = Math.hypot(desiredX, desiredY, desiredZ) || 1;
        const speed = 19;
        const steer = Math.min(1, p.homing * dt);
        p.vx += ((desiredX / desiredLen) * speed - p.vx) * steer;
        p.vy += ((desiredY / desiredLen) * speed - p.vy) * steer;
        p.vz += ((desiredZ / desiredLen) * speed - p.vz) * steer;
        p.mesh.rotation.y += dt * 4.2;
        const pulse = 1 + Math.sin(p.life * 14) * 0.12;
        p.mesh.scale.setScalar(pulse);
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);

      const dP = Math.hypot(p.x - playerX, p.y - (playerY + 1.0), p.z - playerZ);
      if (dP < p.radius) {
        living.spawnBurst(p.x, p.y, p.z, p.kind === 'orb' ? 12 : 6, p.kind === 'orb' ? 0xe879f9 : 0xffd166, p.kind === 'orb' ? 1.2 : 0.9, 0.7);
        if (playerParryActive) {
          onPlayerHit(0, true, null);
        } else if (!playerInvuln) {
          onPlayerHit(p.damage, false, null);
        }
        releaseProjectileMesh(p);
        projectiles.splice(i, 1);
        continue;
      }
      if (p.life <= 0) {
        releaseProjectileMesh(p);
        projectiles.splice(i, 1);
      }
    }
  };

  // Identity container root: culled enemy groups stay truly transform-frozen.
  root.matrixAutoUpdate = false;
  root.matrixWorldNeedsUpdate = false;

  return {
    enemies,
    missions,
    villainMissions,
    get activeMission() {
      return activeMission;
    },
    get missionEngaged() {
      return missionEngaged;
    },
    get lockedTarget() {
      return lockedTarget;
    },
    get singularityArenaActive() {
      return singularityArenaActive;
    },
    startMission,
    startVillainMission,
    engageActiveMission,
    restartActiveMission,
    spawnSingularityArena,
    clearSingularityArena,
    setDifficulty,
    setPlayerPowerScale,
    cycleLockOn,
    lockOnTarget,
    clearLockOn,
    neutralizeStreetAggro,
    applyAttackToEnemy,
    triggerTendrilVfx,
    triggerBioSpikesVfx,
    getActiveBossHud,
    spawnNotorietySquad,
    spawnSnitchResponse,
    clearCorpses,
    update,
    dispose: () => {
      scene.remove(root);
      spikeGeo.dispose();
      tracerGeo.dispose();
      bulletTracerMat.dispose();
      bossBoltMat.dispose();
    },
  };
}

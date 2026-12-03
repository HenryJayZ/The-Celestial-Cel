import * as THREE from 'three';
import {
  BossHudInfo,
  BossMechanicPhase,
  EnemyKind,
  MissionDef,
  TelegraphType,
  UpgradeState,
} from '../game/types';
import { computeAttackDamage, getRoadSurface, MISSIONS } from '../game/worldMath';
import { LivingWorld } from './livingWorld';
import { SoundEngine } from './audio';

export interface EnemyUnit {
  id: string;
  kind: EnemyKind;
  name: string;
  title: string;
  isBoss: boolean;
  missionId?: string;
  group: THREE.Group;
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
  koTimer: number; // > 0 means playing KO topple/dissolve before removal
  dead: boolean;
  radius: number;
  height: number;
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
}

export interface CombatSystem {
  enemies: EnemyUnit[];
  missions: MissionDef[];
  activeMission: MissionDef | null;
  lockedTarget: EnemyUnit | null;
  startMission: (missionId: string) => MissionDef | null;
  cycleLockOn: (playerX: number, playerY: number, playerZ: number, camDir: THREE.Vector3) => EnemyUnit | null;
  applyAttackToEnemy: (
    enemy: EnemyUnit,
    baseDamage: number,
    attackKind: 'melee' | 'laser_eyes' | 'tendrils' | 'bio_slam' | 'devastator' | 'thrown_car' | 'parry_counter',
    attackerX: number,
    attackerZ: number,
    upgrades: UpgradeState,
  ) => { killed: boolean; feedback: string; scoreGain: number };
  triggerTendrilVfx: (origin: THREE.Vector3, targets: THREE.Vector3[]) => void;
  triggerBioSpikesVfx: (x: number, y: number, z: number) => void;
  getActiveBossHud: () => BossHudInfo | null;
  spawnNotorietySquad: (playerX: number, playerZ: number, notoriety: number) => void;
  update: (params: {
    dt: number;
    elapsed: number;
    playerX: number;
    playerY: number;
    playerZ: number;
    playerParryActive: boolean;
    playerInvuln: boolean;
    onPlayerHit: (damage: number, parried: boolean, attacker: EnemyUnit | null) => void;
    onMissionComplete: (mission: MissionDef) => void;
  }) => void;
  dispose: () => void;
}

function buildEnemyVisual(kind: EnemyKind, isSoftwareGl: boolean): {
  group: THREE.Group;
  shieldMesh?: THREE.Mesh;
  telegraphRing: THREE.Mesh;
  radius: number;
  height: number;
} {
  const group = new THREE.Group();
  let shieldMesh: THREE.Mesh | undefined;
  let radius = 0.7;
  let height = 2.0;

  const darkArmor = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.72 });
  const whiteArmor = new THREE.MeshStandardMaterial({ color: 0xdbe5f2, roughness: 0.28, metalness: 0.65 });
  const cyanCore = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 2.2 });
  const amberCore = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 2.2 });
  const crimsonCore = new THREE.MeshStandardMaterial({ color: 0xff3b5c, emissive: 0xff1e4d, emissiveIntensity: 2.4 });

  if (kind === 'boss_titan') {
    radius = 2.1;
    height = 4.9;
    // Sculpted towering Aegis Titan mech
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.85, 2.2, 8), whiteArmor);
    torso.position.y = 3.1;
    torso.castShadow = !isSoftwareGl;
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 1), darkArmor);
    head.position.y = 4.55;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.22, 0.45), cyanCore);
    visor.position.set(0, 4.55, 0.35);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 12), cyanCore);
    core.position.set(0, 3.2, 0.88);
    group.add(torso, head, visor, core);

    for (const sx of [-1, 1]) {
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.85, 1.15), darkArmor);
      pauldron.position.set(sx * 1.48, 3.85, 0);
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.4, 5, 8), whiteArmor);
      arm.position.set(sx * 1.55, 2.55, 0.2);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.48, 2.1, 8), darkArmor);
      leg.position.set(sx * 0.65, 1.05, 0);
      group.add(pauldron, arm, leg);
    }

    // Curved Front Energy Shield (blocks front melee until melted by Laser Eyes or flanked!)
    const shieldGeo = new THREE.CylinderGeometry(2.3, 2.3, 3.9, 14, 1, true, -Math.PI * 0.38, Math.PI * 0.76);
    shieldMesh = new THREE.Mesh(
      shieldGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.38,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    shieldMesh.position.y = 2.45;
    group.add(shieldMesh);
  } else if (kind === 'boss_valkyrie') {
    radius = 2.6;
    height = 3.2;
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(1.1, 3.2, 8, 12), darkArmor);
    hull.rotation.x = Math.PI / 2;
    hull.position.y = 1.6;
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 10), cyanCore);
    canopy.position.set(0, 1.9, 1.35);
    group.add(hull, canopy);
    for (const sx of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.24, 1.3), whiteArmor);
      wing.position.set(sx * 2.1, 1.7, 0);
      const turbine = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.65, 1.5, 10), amberCore);
      turbine.rotation.x = Math.PI / 2;
      turbine.position.set(sx * 3.2, 1.6, 0.2);
      group.add(wing, turbine);
    }
  } else if (kind === 'boss_behemoth') {
    radius = 2.0;
    height = 4.4;
    const body = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45, 1), darkArmor);
    body.scale.set(1.15, 1.25, 0.95);
    body.position.y = 2.6;
    const crest = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.1, 6), amberCore);
    crest.position.set(0, 4.15, 0.2);
    group.add(body, crest);
    for (const sx of [-1, 1]) {
      const fist = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 0), amberCore);
      fist.position.set(sx * 1.85, 2.0, 0.45);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.52, 1.8, 8), darkArmor);
      leg.position.set(sx * 0.78, 0.9, 0);
      group.add(fist, leg);
    }
  } else if (kind === 'boss_eclipse') {
    radius = 2.4;
    height = 5.0;
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.45, 1), crimsonCore);
    orb.position.y = 3.2;
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.2, 10, 24), darkArmor);
    ring1.position.y = 3.2;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.16, 10, 24), whiteArmor);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 3.2;
    group.add(orb, ring1, ring2);

    shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.9, 16, 14),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        wireframe: true,
        transparent: true,
        opacity: 0.45,
      }),
    );
    shieldMesh.position.y = 3.2;
    group.add(shieldMesh);
  } else if (kind === 'sniper_drone') {
    radius = 0.85;
    height = 1.6;
    const pod = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 1), darkArmor);
    pod.position.y = 1.1;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), crimsonCore);
    eye.position.set(0, 1.1, 0.55);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.08, 6, 16), cyanCore);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 1.1;
    group.add(pod, eye, halo);
  } else if (kind === 'riot_charger') {
    radius = 0.95;
    height = 2.3;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 0.8, 5, 8), darkArmor);
    body.position.y = 1.25;
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), whiteArmor);
    helm.position.y = 1.98;
    const ram = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.3, 0.18), amberCore);
    ram.position.set(0, 1.25, 0.58);
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.82, 7), darkArmor);
    legL.position.set(-0.22, 0.41, 0);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.82, 7), darkArmor);
    legR.position.set(0.22, 0.41, 0);
    group.add(body, helm, ram, legL, legR);
  } else {
    // Tactical Enforcer trooper
    radius = 0.65;
    height = 1.9;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.55, 4, 8), darkArmor);
    body.position.y = 1.15;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), whiteArmor);
    head.position.y = 1.68;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.14), cyanCore);
    visor.position.set(0, 1.7, 0.14);
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.78, 7), darkArmor);
    legL.position.set(-0.13, 0.39, 0);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.78, 7), darkArmor);
    legR.position.set(0.13, 0.39, 0);
    group.add(body, head, visor, legL, legR);
  }

  // Visible Ground Attack Telegraph Ring (Blue = Parry [F], Red = Dodge [Ctrl])
  const telegraphRing = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.9, radius * 1.45, 24),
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

  return { group, shieldMesh, telegraphRing, radius, height };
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

  const enemies: EnemyUnit[] = [];
  const projectiles: EnemyProjectile[] = [];
  let activeMission: MissionDef | null = null;
  let lockedTarget: EnemyUnit | null = null;
  let enemySeq = 0;

  // VFX: 6 Writhing 3D Tendril Tubes
  const tendrilLines: THREE.Line[] = [];
  const tendrilMat = new THREE.LineBasicMaterial({ color: 0xff2b57 });
  let tendrilTimer = 0;
  for (let i = 0; i < 6; i++) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]);
    const line = new THREE.Line(geo, tendrilMat);
    line.visible = false;
    line.frustumCulled = false;
    root.add(line);
    tendrilLines.push(line);
  }

  // VFX: 24 Erupting Obsidian-Crimson Bio-Spikes (Prototype 2 Devastator)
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

  const projGeo = new THREE.SphereGeometry(0.32, 8, 8);
  const projMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

  const spawnEnemy = (
    kind: EnemyKind,
    x: number,
    z: number,
    mission?: MissionDef,
  ): EnemyUnit => {
    const built = buildEnemyVisual(kind, isSoftwareGl);
    const surf = getRoadSurface(x, z);
    const y = kind === 'boss_valkyrie' ? 16 : kind === 'sniper_drone' ? 7 : Math.max(0, surf.y);
    built.group.position.set(x, y, z);
    root.add(built.group);

    const isBoss = kind.startsWith('boss_');
    const maxHp =
      kind === 'boss_eclipse' ? 1200 :
      kind === 'boss_behemoth' ? 1050 :
      kind === 'boss_valkyrie' ? 920 :
      kind === 'boss_titan' ? 860 :
      kind === 'riot_charger' ? 160 :
      kind === 'sniper_drone' ? 110 : 95;

    const maxShieldHp = kind === 'boss_titan' ? 320 : kind === 'boss_eclipse' ? 300 : 0;
    const bossPhase: BossMechanicPhase =
      kind === 'boss_titan' ? 'shielded' :
      kind === 'boss_valkyrie' ? 'airborne' :
      kind === 'boss_eclipse' ? 'pylon_shield' : 'normal';

    const pylons: EnemyUnit['pylons'] = [];
    if (kind === 'boss_eclipse') {
      const pylonGeo = new THREE.CylinderGeometry(0.65, 0.9, 5.2, 8);
      const pylonMat = new THREE.MeshStandardMaterial({
        color: 0xc084fc,
        emissive: 0xa855f7,
        emissiveIntensity: 2.3,
      });
      for (let i = 0; i < 3; i++) {
        const angle = (i / 3) * Math.PI * 2;
        const pMesh = new THREE.Mesh(pylonGeo, pylonMat);
        pMesh.position.set(x + Math.cos(angle) * 14, 2.6, z + Math.sin(angle) * 14);
        root.add(pMesh);
        pylons.push({ mesh: pMesh, hp: 140, alive: true, angle });
      }
    }

    const unit: EnemyUnit = {
      id: `en_${enemySeq++}`,
      kind,
      name: mission ? mission.bossName : kind === 'sniper_drone' ? 'HUNTER DRONE' : kind === 'riot_charger' ? 'RIOT CHARGER' : 'STRIKE ENFORCER',
      title: mission ? mission.title : 'DEFENSE FORCE',
      isBoss,
      missionId: mission?.id,
      group: built.group,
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
      hp: maxHp,
      maxHp,
      shieldHp: maxShieldHp,
      maxShieldHp,
      bossPhase,
      staggerTimer: 0,
      telegraph: 'none',
      telegraphTimer: 0,
      attackCooldown: 1.4 + Math.random(),
      hitFlashTimer: 0,
      koTimer: 0,
      dead: false,
      radius: built.radius,
      height: built.height,
    };

    enemies.push(unit);
    return unit;
  };

  // Seed opening patrol squad near Midtown Plaza (far enough that player survives opening 10s easily)
  spawnEnemy('enforcer', -18, 22);
  spawnEnemy('enforcer', 18, 18);
  spawnEnemy('sniper_drone', 0, -14);
  spawnEnemy('riot_charger', -24, -28);

  const startMission = (missionId: string): MissionDef | null => {
    const m = missions.find((item) => item.id === missionId);
    if (!m) return null;
    activeMission = m;

    // Remove previous mission boss if unfinished
    for (let i = enemies.length - 1; i >= 0; i--) {
      if (enemies[i].isBoss && enemies[i].missionId !== m.id) {
        for (const py of enemies[i].pylons) root.remove(py.mesh);
        root.remove(enemies[i].group);
        enemies.splice(i, 1);
      }
    }

    const existing = enemies.find((e) => e.isBoss && e.missionId === m.id && !e.dead);
    if (!existing) {
      spawnEnemy(m.bossKind, m.spawnX, m.spawnZ, m);
      spawnEnemy('enforcer', m.spawnX - 11, m.spawnZ + 9);
      spawnEnemy('sniper_drone', m.spawnX + 12, m.spawnZ - 8);
    }
    return m;
  };

  // Start first uncompleted mission automatically so player always has a clear villain conquest goal
  const firstOpen = missions.find((m) => !m.completed) ?? missions[0];
  startMission(firstOpen.id);

  const cycleLockOn = (
    playerX: number,
    playerY: number,
    playerZ: number,
    camDir: THREE.Vector3,
  ): EnemyUnit | null => {
    const candidates = enemies.filter((e) => !e.dead && e.koTimer <= 0 && Math.hypot(e.x - playerX, e.z - playerZ) < 120);
    if (candidates.length === 0) {
      lockedTarget = null;
      return null;
    }
    if (lockedTarget && !lockedTarget.dead && lockedTarget.koTimer <= 0) {
      const idx = candidates.indexOf(lockedTarget);
      if (idx !== -1 && candidates.length > 1) {
        lockedTarget = candidates[(idx + 1) % candidates.length];
        return lockedTarget;
      }
      lockedTarget = null;
      return null;
    }
    // Pick best target near camera forward ray
    let best: EnemyUnit | null = null;
    let bestScore = -Infinity;
    for (const c of candidates) {
      const dx = c.x - playerX;
      const dy = c.y + 1.2 - playerY;
      const dz = c.z - playerZ;
      const d = Math.hypot(dx, dy, dz) || 1;
      const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / d;
      const score = dot * 2 - d * 0.008 + (c.isBoss ? 0.3 : 0);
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
    if (enemy.dead || enemy.koTimer > 0) return { killed: false, feedback: '', scoreGain: 0 };

    // Determine if attacker is flanking behind the enemy
    const toAtkX = attackerX - enemy.x;
    const toAtkZ = attackerZ - enemy.z;
    const len = Math.hypot(toAtkX, toAtkZ) || 1;
    const fwdX = Math.sin(enemy.yaw);
    const fwdZ = Math.cos(enemy.yaw);
    const dot = (toAtkX * fwdX + toAtkZ * fwdZ) / len;
    const isFlanking = dot < -0.15;

    // For Eclipse Vortex, laser/AoE hits outer pylons first if alive
    const alivePylons = enemy.pylons.filter((p) => p.alive);
    if (enemy.kind === 'boss_eclipse' && alivePylons.length > 0 && (attackKind === 'laser_eyes' || attackKind === 'bio_slam' || attackKind === 'devastator')) {
      const p = alivePylons[0];
      p.hp -= baseDamage * 1.4;
      living.spawnBurst(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z, 8, 0xc084fc, 1.1);
      if (p.hp <= 0) {
        p.alive = false;
        p.mesh.visible = false;
        sound.playExplosion();
        living.spawnShockwave(p.mesh.position.x, 0.2, p.mesh.position.z, 9, 0xc084fc);
        if (enemy.pylons.every((py) => !py.alive)) {
          enemy.bossPhase = 'staggered';
          enemy.staggerTimer = 5.0;
          if (enemy.shieldMesh) enemy.shieldMesh.visible = false;
          return { killed: false, feedback: 'ECLIPSE SHIELD SHATTERED!', scoreGain: 600 };
        }
        return { killed: false, feedback: 'OUTER PYLON DESTROYED!', scoreGain: 350 };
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

    enemy.hp -= res.hpDamage;
    enemy.hitFlashTimer = 0.08;

    if (enemy.shieldHp > 0 && res.shieldDamage > 0) {
      enemy.shieldHp = Math.max(0, enemy.shieldHp - res.shieldDamage);
      if (enemy.shieldHp <= 0) {
        enemy.bossPhase = 'staggered';
        enemy.staggerTimer = 4.5;
        if (enemy.shieldMesh) enemy.shieldMesh.visible = false;
        living.spawnShockwave(enemy.x, enemy.y + 1, enemy.z, 10, 0x38bdf8);
      }
    }

    if (res.staggerApplied) {
      enemy.bossPhase = 'staggered';
      enemy.staggerTimer = 3.5;
      enemy.telegraph = 'none';
      enemy.telegraphRing.visible = false;
    }

    // Knockback impulse for non-bosses
    if (!enemy.isBoss) {
      enemy.vx = -(toAtkX / len) * (attackKind === 'bio_slam' ? 14 : 6);
      enemy.vz = -(toAtkZ / len) * (attackKind === 'bio_slam' ? 14 : 6);
      enemy.vy = Math.max(enemy.vy, attackKind === 'bio_slam' ? 8 : 3);
    }

    if (enemy.hp <= 0) {
      enemy.koTimer = 0.45;
      enemy.telegraph = 'none';
      enemy.telegraphRing.visible = false;
      living.spawnBurst(enemy.x, enemy.y + 1.5, enemy.z, enemy.isBoss ? 38 : 16, enemy.isBoss ? 0xff2b57 : 0x38bdf8, 1.4, enemy.isBoss ? 1.5 : 1);
      if (enemy.isBoss) {
        living.spawnShockwave(enemy.x, enemy.y + 0.5, enemy.z, 22, 0xff2b57);
        sound.playExplosion();
      }
      if (lockedTarget === enemy) lockedTarget = null;
      return {
        killed: true,
        feedback: enemy.isBoss ? `${enemy.name} OBLITERATED!` : 'ENFORCER ELIMINATED',
        scoreGain: enemy.isBoss ? 2500 : 220,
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
      const mid = origin.clone().lerp(tgt, 0.5);
      mid.y += 1.6 + Math.sin(i * 2.1) * 0.9;
      mid.x += Math.cos(i * 1.7) * 1.4;
      const curve = new THREE.QuadraticBezierCurve3(origin, mid, tgt);
      line.geometry.dispose();
      line.geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(12));
    }
  };

  const triggerBioSpikesVfx = (x: number, y: number, z: number) => {
    spikeGroup.position.set(x, y, z);
    spikeGroup.scale.set(1, 0.1, 1);
    spikeGroup.visible = true;
    spikeTimer = 0.85;
  };

  const spawnNotorietySquad = (playerX: number, playerZ: number, notoriety: number) => {
    const activeNormal = enemies.filter((e) => !e.isBoss && !e.dead && e.koTimer <= 0).length;
    const cap = Math.min(8, 3 + notoriety);
    if (activeNormal >= cap) return;
    const angle = Math.random() * Math.PI * 2;
    const dist = 34 + Math.random() * 18;
    const sx = playerX + Math.cos(angle) * dist;
    const sz = playerZ + Math.sin(angle) * dist;
    const surf = getRoadSurface(sx, sz);
    if (!surf.onLand) return;
    const kind: EnemyKind =
      notoriety >= 3 && Math.random() > 0.6
        ? 'riot_charger'
        : notoriety >= 2 && Math.random() > 0.5
          ? 'sniper_drone'
          : 'enforcer';
    spawnEnemy(kind, sx, sz);
  };

  const getActiveBossHud = (): BossHudInfo | null => {
    const boss = enemies.find((e) => e.isBoss && !e.dead && e.koTimer <= 0);
    if (!boss) return null;
    const alivePylons = boss.pylons.filter((p) => p.alive).length;
    const phaseHint =
      boss.bossPhase === 'shielded'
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

  const update: CombatSystem['update'] = ({
    dt,
    elapsed,
    playerX,
    playerY,
    playerZ,
    playerParryActive,
    playerInvuln,
    onPlayerHit,
    onMissionComplete,
  }) => {
    // VFX timers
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

    // Crowd Attack Token Pool: max 3 enemies actively telegraphing/attacking at once
    let activeAttackers = 0;
    for (const e of enemies) {
      if (!e.dead && e.koTimer <= 0 && e.telegraph !== 'none') activeAttackers++;
    }

    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.dead) continue;

      // KO topple & dissolve transition
      if (e.koTimer > 0) {
        e.koTimer -= dt;
        const u = Math.max(0, e.koTimer / 0.45);
        e.group.rotation.x += dt * 4.2;
        e.group.scale.setScalar(Math.max(0.01, u));
        if (e.koTimer <= 0) {
          e.dead = true;
          root.remove(e.group);
          for (const py of e.pylons) root.remove(py.mesh);
          if (e.isBoss && e.missionId) {
            const m = missions.find((item) => item.id === e.missionId);
            if (m && !m.completed) {
              m.completed = true;
              onMissionComplete(m);
            }
          }
          enemies.splice(i, 1);
        }
        continue;
      }

      if (e.hitFlashTimer > 0) {
        e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
        e.group.scale.setScalar(e.hitFlashTimer > 0 ? 1.07 : 1.0);
      }

      if (e.staggerTimer > 0) {
        e.staggerTimer = Math.max(0, e.staggerTimer - dt);
        if (e.staggerTimer <= 0) {
          e.bossPhase =
            e.kind === 'boss_titan' && e.shieldHp > 0 ? 'shielded' :
            e.kind === 'boss_valkyrie' ? 'airborne' :
            e.kind === 'boss_eclipse' && e.pylons.some((p) => p.alive) ? 'pylon_shield' : 'normal';
        }
      }

      // Orbit Eclipse pylons slowly
      if (e.pylons.length > 0) {
        for (const py of e.pylons) {
          if (!py.alive) continue;
          py.angle += dt * 0.45;
          py.mesh.position.set(
            e.x + Math.cos(py.angle) * 14,
            2.6 + Math.sin(elapsed * 3 + py.angle) * 0.5,
            e.z + Math.sin(py.angle) * 14,
          );
          py.mesh.rotation.y += dt * 1.8;
        }
      }

      const dx = playerX - e.x;
      const dy = playerY - e.y;
      const dz = playerZ - e.z;
      const distXZ = Math.hypot(dx, dz) || 0.01;
      const targetYaw = Math.atan2(dx, dz);

      // Distinct AI Movement & Decision Policies per Archetype
      if (e.staggerTimer <= 0 && distXZ < 140) {
        e.yaw = targetYaw;

        if (e.kind === 'sniper_drone' || e.kind === 'boss_valkyrie') {
          // Kiter / Orbital Ranged policy: maintain standoff altitude & orbit radius
          const desiredR = e.kind === 'boss_valkyrie' ? 28 : 20;
          const radialPush = distXZ < desiredR - 4 ? -7 : distXZ > desiredR + 6 ? 8 : 0;
          const tangentSpd = e.kind === 'boss_valkyrie' ? 11 : 7;
          e.x += ((dx / distXZ) * radialPush - (dz / distXZ) * tangentSpd) * dt;
          e.z += ((dz / distXZ) * radialPush + (dx / distXZ) * tangentSpd) * dt;
          const desiredY = (e.kind === 'boss_valkyrie' ? 14 : 6.5) + Math.sin(elapsed * 2 + e.x) * 1.4;
          e.y += (desiredY - e.y) * Math.min(1, dt * 3);
        } else if (e.kind === 'riot_charger' || e.kind === 'boss_behemoth') {
          // Line-of-sight charger: steady approach, then explosive lunge on telegraph completion
          const moveSpd = e.telegraph !== 'none' ? 1.5 : e.isBoss ? 6.5 : 5.5;
          if (distXZ > e.radius + 2.4) {
            e.x += (dx / distXZ) * moveSpd * dt;
            e.z += (dz / distXZ) * moveSpd * dt;
          }
        } else if (e.kind === 'boss_eclipse') {
          // Area-denial floating reactor turret
          e.y = 2.4 + Math.sin(elapsed * 2.2) * 0.6;
        } else {
          // Enforcer / Titan tactical flanker & chaser
          const spd = e.isBoss ? 5.2 : 6.2;
          if (distXZ > e.radius + 2.2) {
            const strafe = Math.sin(elapsed * 1.4 + i) * 2.5;
            e.x += ((dx / distXZ) * spd - (dz / distXZ) * strafe) * dt;
            e.z += ((dz / distXZ) * spd + (dx / distXZ) * strafe) * dt;
          }
        }
      }

      // Apply knockback & gravity for ground enemies
      if (e.kind !== 'sniper_drone' && e.kind !== 'boss_valkyrie' && e.kind !== 'boss_eclipse') {
        e.vy -= 22 * dt;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.z += e.vz * dt;
        const surf = getRoadSurface(e.x, e.z);
        const floorY = surf.onLand ? surf.y : 0;
        if (e.y <= floorY) {
          e.y = floorY;
          e.vy = 0;
          e.vx *= Math.pow(0.08, dt);
          e.vz *= Math.pow(0.08, dt);
        }
      }

      e.group.position.set(e.x, e.y, e.z);
      e.group.rotation.y = e.yaw;

      // Attack Telegraph & Execution (with Crowd Token Pool limit)
      if (e.staggerTimer <= 0 && distXZ < 55) {
        if (e.telegraph !== 'none') {
          e.telegraphTimer -= dt;
          e.telegraphRing.visible = true;
          e.telegraphRing.rotation.z = elapsed * 6;
          const pulse = 1 + Math.sin(elapsed * 22) * 0.14;
          e.telegraphRing.scale.setScalar(pulse);
          (e.telegraphRing.material as THREE.MeshBasicMaterial).color.setHex(
            e.telegraph === 'parry_blue' ? 0x38bdf8 : 0xff2b57,
          );

          if (e.telegraphTimer <= 0) {
            const wasBlue = e.telegraph === 'parry_blue';
            e.telegraph = 'none';
            e.telegraphRing.visible = false;
            e.attackCooldown = e.isBoss ? 2.4 : 2.9;

            const isRanged = e.kind === 'sniper_drone' || e.kind === 'boss_valkyrie' || e.kind === 'boss_eclipse' || distXZ > 8;
            if (isRanged) {
              // Fire visible glowing plasma projectile
              const pMesh = new THREE.Mesh(projGeo, projMat);
              pMesh.position.set(e.x, e.y + e.height * 0.65, e.z);
              root.add(pMesh);
              const d3 = Math.hypot(dx, dy + 0.5, dz) || 1;
              const pSpd = e.isBoss ? 38 : 29;
              projectiles.push({
                mesh: pMesh,
                x: e.x,
                y: e.y + e.height * 0.65,
                z: e.z,
                vx: (dx / d3) * pSpd,
                vy: ((dy + 0.5) / d3) * pSpd,
                vz: (dz / d3) * pSpd,
                life: 3.2,
                damage: e.isBoss ? 14 : 9,
              });
            } else {
              // Melee strike or lunge
              if (e.kind === 'riot_charger' || e.kind === 'boss_behemoth') {
                e.vx = (dx / distXZ) * 14;
                e.vz = (dz / distXZ) * 14;
              }
              if (distXZ < e.radius + 4.4 && Math.abs(dy) < 4) {
                if (wasBlue && playerParryActive) {
                  onPlayerHit(0, true, e);
                } else if (!playerInvuln) {
                  onPlayerHit(e.isBoss ? 16 : 10, false, e);
                }
              }
            }
          }
        } else {
          e.attackCooldown -= dt;
          if (e.attackCooldown <= 0 && activeAttackers < 3 && distXZ < (e.isBoss ? 48 : 34)) {
            activeAttackers++;
            const isParryable =
              (e.kind === 'enforcer' || e.kind === 'boss_behemoth' || e.kind === 'boss_titan') && distXZ < 12;
            e.telegraph = isParryable ? 'parry_blue' : 'dodge_red';
            e.telegraphTimer = e.isBoss ? 0.68 : 0.55;
            sound.playTelegraph(isParryable);
          }
        }
      } else {
        e.telegraph = 'none';
        e.telegraphRing.visible = false;
      }
    }

    // Update enemy projectiles
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);

      const dP = Math.hypot(p.x - playerX, p.y - (playerY + 1.0), p.z - playerZ);
      if (dP < 1.35) {
        if (playerParryActive) {
          onPlayerHit(0, true, null);
        } else if (!playerInvuln) {
          onPlayerHit(p.damage, false, null);
        }
        root.remove(p.mesh);
        projectiles.splice(i, 1);
        continue;
      }
      if (p.life <= 0) {
        root.remove(p.mesh);
        projectiles.splice(i, 1);
      }
    }
  };

  return {
    enemies,
    missions,
    get activeMission() {
      return activeMission;
    },
    get lockedTarget() {
      return lockedTarget;
    },
    startMission,
    cycleLockOn,
    applyAttackToEnemy,
    triggerTendrilVfx,
    triggerBioSpikesVfx,
    getActiveBossHud,
    spawnNotorietySquad,
    update,
    dispose: () => {
      scene.remove(root);
      spikeGeo.dispose();
      projGeo.dispose();
    },
  };
}

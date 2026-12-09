import * as THREE from 'three';
import { MiniTaskHudInfo, MiniTaskId, MiniTaskKind, MiniTaskSummary, DistrictId } from '../game/types';
import { getRoadSurface } from '../game/worldMath';

export interface MiniTaskCheckpoint {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface MiniTaskDef {
  id: MiniTaskId;
  kind: MiniTaskKind;
  title: string;
  district: DistrictId;
  description: string;
  startX: number;
  startY: number;
  startZ: number;
  timeLimitSec: number;
  rewardScore: number;
  colorHex: number;
  checkpoints: MiniTaskCheckpoint[];
  targetKills?: number;
  minDropHeight?: number;
}

export const MINI_TASKS: MiniTaskDef[] = [
  {
    id: 'oldtown_circuit',
    kind: 'circuit',
    title: 'Lantern Ward Street Circuit',
    district: 'LANTERN WARD',
    description: 'Sprint, drive, or fly through 7 golden checkpoints looping across North Span & Lantern Promenade.',
    startX: 0,
    startY: 0.1,
    startZ: -396,
    timeLimitSec: 70,
    rewardScore: 1800,
    colorHex: 0xf59e0b,
    checkpoints: [
      { x: 0, y: 1.5, z: -485, radius: 10 },
      { x: 96, y: 1.5, z: -485, radius: 10 },
      { x: 96, y: 1.5, z: -595, radius: 10 },
      { x: 0, y: 1.5, z: -595, radius: 10 },
      { x: -96, y: 1.5, z: -595, radius: 10 },
      { x: -96, y: 1.5, z: -485, radius: 10 },
      { x: 0, y: 1.5, z: -396, radius: 11 },
    ],
  },
  {
    id: 'rooftop_parkour',
    kind: 'parkour',
    title: 'Skyline Rooftop Ring Run',
    district: 'APEX CORE',
    description: 'Leap, wall-run, or glide through 6 elevated neon rings suspended over Apex Avenue.',
    startX: 28,
    startY: 0.1,
    startZ: 74,
    timeLimitSec: 65,
    rewardScore: 2200,
    colorHex: 0x38bdf8,
    checkpoints: [
      { x: 34, y: 24, z: 58, radius: 10 },
      { x: -34, y: 34, z: 58, radius: 10 },
      { x: -34, y: 42, z: 18, radius: 10 },
      { x: 34, y: 48, z: -26, radius: 10 },
      { x: 0, y: 56, z: -78, radius: 11 },
      { x: 0, y: 22, z: -135, radius: 12 },
    ],
  },
  {
    id: 'stunt_ramp_challenge',
    kind: 'stunt',
    title: 'Apex Stunt Ramp Jump',
    district: 'APEX CORE',
    description: 'Hit the Grand Avenue launch ramp at full speed and soar through the elevated stunt hoops for maximum distance.',
    startX: 0,
    startY: 0.1,
    startZ: 148,
    timeLimitSec: 45,
    rewardScore: 1600,
    colorHex: 0xf43f5e,
    checkpoints: [
      { x: 0, y: 3.5, z: 115, radius: 9 },
      { x: 0, y: 14, z: 86, radius: 10 },
      { x: 0, y: 21, z: 52, radius: 11 },
      { x: 0, y: 12, z: 14, radius: 11 },
    ],
  },
  {
    id: 'district_delivery',
    kind: 'delivery',
    title: 'Cross-District Courier Sprint',
    district: 'SOLARIS STRIP',
    description: 'High-speed point-to-point run from Apex East Plaza across the Causeway into Solaris Strip Boardwalk.',
    startX: 165,
    startY: 0.1,
    startZ: 0,
    timeLimitSec: 60,
    rewardScore: 2000,
    colorHex: 0x22c55e,
    checkpoints: [
      { x: 255, y: 4.5, z: 0, radius: 11 },
      { x: 345, y: 4.5, z: 0, radius: 11 },
      { x: 465, y: 2.0, z: 0, radius: 11 },
      { x: 545, y: 2.0, z: 95, radius: 11 },
      { x: 560, y: 2.0, z: -95, radius: 12 },
    ],
  },
  {
    id: 'oldtown_demolition',
    kind: 'demolition',
    title: 'Sanctuary Plaza Demolition',
    district: 'LANTERN WARD',
    description: 'Smash 6 glowing demolition targets around Crimson Lotus Sanctuary & Lantern Arcades before time expires!',
    startX: 50,
    startY: 0.1,
    startZ: -510,
    timeLimitSec: 55,
    rewardScore: 2400,
    colorHex: 0xf97316,
    checkpoints: [
      { x: 26, y: 2.0, z: -504, radius: 8.5 },
      { x: 74, y: 2.0, z: -504, radius: 8.5 },
      { x: 76, y: 2.0, z: -532, radius: 8.5 },
      { x: 50, y: 5.0, z: -545, radius: 9.5 },
      { x: 22, y: 2.0, z: -530, radius: 8.5 },
      { x: 0, y: 3.0, z: -485, radius: 9.5 },
    ],
  },
  {
    id: 'harbor_slalom',
    kind: 'parkour',
    title: 'Ironport Crane Aerial Slalom',
    district: 'IRONPORT DOCKS',
    description: 'Engage flight [R] and weave at supersonic speed through 6 crimson aerial gates above the Ironport Cranes.',
    startX: 0,
    startY: 0.1,
    startZ: 395,
    timeLimitSec: 65,
    rewardScore: 2500,
    colorHex: 0xec4899,
    checkpoints: [
      { x: -65, y: 24, z: 445, radius: 12 },
      { x: 65, y: 32, z: 475, radius: 12 },
      { x: 110, y: 26, z: 530, radius: 12 },
      { x: 0, y: 38, z: 555, radius: 12 },
      { x: -105, y: 28, z: 525, radius: 12 },
      { x: 0, y: 18, z: 440, radius: 13 },
    ],
  },
  {
    id: 'oakwood_ridge_run',
    kind: 'circuit',
    title: 'Verdant Hills Ridge Drift',
    district: 'VERDANT HILLS',
    description: 'Blaze across the West Arch Bridge and carve through 6 hillside gates looping Verdant Hills Estates.',
    startX: -395,
    startY: 0.1,
    startZ: 0,
    timeLimitSec: 60,
    rewardScore: 2100,
    colorHex: 0xa855f7,
    checkpoints: [
      { x: -460, y: 4.0, z: -85, radius: 11 },
      { x: -550, y: 6.0, z: -120, radius: 11 },
      { x: -575, y: 6.0, z: 0, radius: 11 },
      { x: -545, y: 5.5, z: 120, radius: 11 },
      { x: -455, y: 4.0, z: 95, radius: 11 },
      { x: -415, y: 3.0, z: 0, radius: 12 },
    ],
  },
  {
    id: 'meteor_drop_challenge',
    kind: 'meteor',
    title: 'Orbital Meteor Drop Test',
    district: 'APEX CORE',
    description: 'Fly 65m+ into the sky above Apex Plaza, cut flight [R] to plunge at terminal velocity, and dig a deep crater in the target ring!',
    startX: -28,
    startY: 0.1,
    startZ: 18,
    timeLimitSec: 50,
    rewardScore: 3000,
    colorHex: 0xfacc15,
    minDropHeight: 55,
    checkpoints: [
      { x: 0, y: 72, z: 0, radius: 18 },
      { x: 0, y: 1.5, z: 0, radius: 16 },
    ],
  },
  {
    id: 'aether_citadel_climb',
    kind: 'parkour',
    title: 'Horizon Citadel Interior Ascent',
    district: 'APEX CORE',
    description: 'Explore inside Horizon Grand Citadel — race up every indoor staircase from the lobby to the penthouse terrace!',
    startX: 68,
    startY: 0.2,
    startZ: -44,
    timeLimitSec: 75,
    rewardScore: 2800,
    colorHex: 0x34d399,
    checkpoints: [
      { x: 68, y: 2.0, z: -68, radius: 11 },
      { x: 68, y: 8.5, z: -68, radius: 11 },
      { x: 68, y: 15.0, z: -68, radius: 11 },
      { x: 68, y: 21.5, z: -68, radius: 11 },
      { x: 68, y: 28.5, z: -68, radius: 13 },
    ],
  },
  {
    id: 'outskirts_blitz',
    kind: 'circuit',
    title: 'Outer Ring Outskirts Blitz',
    district: 'VERDANT HILLS',
    description: 'Weave through the newly built outer Verdant Hills outskirts estates & coastal lookout towers at full throttle!',
    startX: -515,
    startY: 1.0,
    startZ: -170,
    timeLimitSec: 70,
    rewardScore: 2600,
    colorHex: 0x06b6d4,
    checkpoints: [
      { x: -610, y: 4.5, z: -135, radius: 12 },
      { x: -625, y: 4.5, z: 0, radius: 12 },
      { x: -610, y: 4.5, z: 145, radius: 12 },
      { x: -495, y: 4.5, z: 185, radius: 12 },
      { x: -425, y: 3.0, z: 110, radius: 12 },
    ],
  },
  {
    id: 'solaris_sky_dash',
    kind: 'parkour',
    title: 'Solaris Grand Atrium Sky Dash',
    district: 'SOLARIS STRIP',
    description: 'Tour the Solaris Grand Atrium mega-building and boost across the neon beachfront towers!',
    startX: 465,
    startY: 0.2,
    startZ: -42,
    timeLimitSec: 65,
    rewardScore: 2700,
    colorHex: 0xf472b6,
    checkpoints: [
      { x: 465, y: 2.5, z: -68, radius: 11 },
      { x: 465, y: 13.5, z: -68, radius: 11 },
      { x: 465, y: 24.5, z: -68, radius: 12 },
      { x: 540, y: 30.0, z: -20, radius: 13 },
      { x: 540, y: 18.0, z: 105, radius: 13 },
    ],
  },
  {
    id: 'ironport_demolition',
    kind: 'demolition',
    title: 'Ironport Outskirts Yard Wreck',
    district: 'IRONPORT DOCKS',
    description: 'Tear through 5 industrial cargo beacons around the outer Ironport Docks warehouse perimeter!',
    startX: -125,
    startY: 0.2,
    startZ: 445,
    timeLimitSec: 60,
    rewardScore: 2650,
    colorHex: 0xfb923c,
    checkpoints: [
      { x: -165, y: 3.0, z: 485, radius: 10 },
      { x: -155, y: 3.0, z: 560, radius: 10 },
      { x: 0, y: 3.0, z: 585, radius: 11 },
      { x: 155, y: 3.0, z: 555, radius: 10 },
      { x: 165, y: 3.0, z: 465, radius: 10 },
    ],
  },
  {
    id: 'hero_citizen_rescue',
    kind: 'heroic',
    title: 'Act of Service: Evacuation Escort',
    district: 'APEX CORE',
    description: 'Help stranded citizens reach safety checkpoints across Apex Plaza to calm the public and drop Wanted Heat (-1 Star).',
    startX: -88,
    startY: 0.2,
    startZ: 42,
    timeLimitSec: 65,
    rewardScore: 2500,
    colorHex: 0x34d399,
    checkpoints: [
      { x: -115, y: 2.0, z: -20, radius: 11 },
      { x: -45, y: 2.0, z: -95, radius: 11 },
      { x: 45, y: 2.0, z: -95, radius: 11 },
      { x: 96, y: 2.0, z: 0, radius: 12 },
    ],
  },
  {
    id: 'hero_threat_defuse',
    kind: 'heroic',
    title: 'Act of Service: Power Grid Stabilize',
    district: 'SOLARIS STRIP',
    description: 'Stabilize overloaded coastal substations along Solaris Strip to earn public goodwill and reduce Wanted Heat (-1 Star).',
    startX: 430,
    startY: 0.2,
    startZ: -88,
    timeLimitSec: 65,
    rewardScore: 2500,
    colorHex: 0x10b981,
    checkpoints: [
      { x: 515, y: 2.5, z: -110, radius: 11 },
      { x: 560, y: 2.5, z: 0, radius: 11 },
      { x: 525, y: 2.5, z: 110, radius: 11 },
      { x: 435, y: 2.5, z: 85, radius: 12 },
    ],
  },
];

export interface MiniTaskCompletionEvent {
  task: MiniTaskDef;
  elapsedSec: number;
  score: number;
  isNewBest: boolean;
}

export interface MiniTaskManager {
  startTask: (id: MiniTaskId) => MiniTaskDef | null;
  cancelTask: () => void;
  getActiveHud: () => MiniTaskHudInfo | null;
  getSummaries: () => MiniTaskSummary[];
  getNearestStartBeacon: (px: number, pz: number, maxDist?: number) => MiniTaskDef | null;
  isProtectedQuestObject: (x: number, z: number) => boolean;
  update: (
    dt: number,
    elapsed: number,
    px: number,
    py: number,
    pz: number,
    onCheckpoint: (idx: number, total: number) => void,
    onComplete: (ev: MiniTaskCompletionEvent) => void,
    onFail: (task: MiniTaskDef) => void,
  ) => void;
  dispose: () => void;
}

export function createMiniTaskManager(
  scene: THREE.Scene,
  bestTimes: Record<string, number>,
  bestScores: Record<string, number>,
): MiniTaskManager {
  const root = new THREE.Group();
  root.name = 'mini_tasks_root';
  scene.add(root);

  const rampMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.6,
    metalness: 0.3,
  });
  const rampStripeMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 1.6,
    roughness: 0.3,
  });
  const rampGroup = new THREE.Group();
  rampGroup.position.set(0, 0, 126);
  const rampDeck = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.55, 16), rampMat);
  rampDeck.position.set(0, 2.35, 0);
  rampDeck.rotation.x = 0.28;
  const rampEdgeL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.7, 16), rampStripeMat);
  rampEdgeL.position.set(-4.6, 2.5, 0);
  rampEdgeL.rotation.x = 0.28;
  const rampEdgeR = rampEdgeL.clone();
  rampEdgeR.position.x = 4.6;
  rampGroup.add(rampDeck, rampEdgeL, rampEdgeR);
  root.add(rampGroup);

  const startBeacons: Array<{ def: MiniTaskDef; group: THREE.Group; ring: THREE.Mesh }> = [];
  const beaconPillarGeo = new THREE.CylinderGeometry(0.42, 0.72, 18, 12, 1, true);
  const beaconRingGeo = new THREE.TorusGeometry(2.8, 0.16, 8, 28);
  beaconRingGeo.rotateX(Math.PI / 2);

  for (const def of MINI_TASKS) {
    const g = new THREE.Group();
    const surf = getRoadSurface(def.startX, def.startZ);
    g.position.set(def.startX, surf.y + 0.08, def.startZ);

    const beamMat = new THREE.MeshBasicMaterial({
      color: def.colorHex,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beaconPillarGeo, beamMat);
    beam.position.y = 9;
    g.add(beam);

    const ringMat = new THREE.MeshBasicMaterial({
      color: def.colorHex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(beaconRingGeo, ringMat);
    ring.position.y = 0.35;
    g.add(ring);

    root.add(g);
    startBeacons.push({ def, group: g, ring });
  }

  const cpGroup = new THREE.Group();
  const cpTorusGeo = new THREE.TorusGeometry(4.8, 0.32, 10, 32);
  const cpTorusMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const cpTorus = new THREE.Mesh(cpTorusGeo, cpTorusMat);
  const cpBeamGeo = new THREE.CylinderGeometry(1.1, 2.2, 42, 14, 1, true);
  const cpBeamMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const cpBeam = new THREE.Mesh(cpBeamGeo, cpBeamMat);
  cpBeam.position.y = 18;
  cpGroup.add(cpTorus, cpBeam);
  cpGroup.visible = false;
  root.add(cpGroup);

  const nextCpMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const nextCpTorus = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.16, 8, 24), nextCpMat);
  nextCpTorus.visible = false;
  root.add(nextCpTorus);

  let activeTask: MiniTaskDef | null = null;
  let cpIndex = 0;
  let taskElapsed = 0;
  let stuntMaxDist = 0;
  let stuntStartX = 0;
  let stuntStartZ = 0;

  const syncCheckpointMeshes = () => {
    if (!activeTask) {
      cpGroup.visible = false;
      nextCpTorus.visible = false;
      return;
    }
    const cp = activeTask.checkpoints[cpIndex];
    if (!cp) {
      cpGroup.visible = false;
      nextCpTorus.visible = false;
      return;
    }
    cpTorusMat.color.setHex(activeTask.colorHex);
    cpBeamMat.color.setHex(activeTask.colorHex);
    const surf = getRoadSurface(cp.x, cp.z);
    const cy = Math.max(cp.y, surf.y + 1.5);
    cpGroup.position.set(cp.x, cy, cp.z);
    cpGroup.visible = true;

    const next = activeTask.checkpoints[cpIndex + 1];
    if (next) {
      const nSurf = getRoadSurface(next.x, next.z);
      nextCpTorus.position.set(next.x, Math.max(next.y, nSurf.y + 1.5), next.z);
      nextCpTorus.visible = true;
    } else {
      nextCpTorus.visible = false;
    }
  };

  const startTask = (id: MiniTaskId): MiniTaskDef | null => {
    const def = MINI_TASKS.find((t) => t.id === id) ?? null;
    if (!def) return null;
    activeTask = def;
    cpIndex = 0;
    taskElapsed = 0;
    stuntMaxDist = 0;
    stuntStartX = def.startX;
    stuntStartZ = def.startZ;
    syncCheckpointMeshes();
    return def;
  };

  const cancelTask = () => {
    activeTask = null;
    cpIndex = 0;
    taskElapsed = 0;
    syncCheckpointMeshes();
  };

  const getNearestStartBeacon = (px: number, pz: number, maxDist = 11): MiniTaskDef | null => {
    if (activeTask) return null;
    let best: MiniTaskDef | null = null;
    let bestSq = maxDist * maxDist;
    for (const b of startBeacons) {
      const dx = px - b.def.startX;
      const dz = pz - b.def.startZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = b.def;
      }
    }
    return best;
  };

  // Every side quest's target props/structures stay 100% invincible until the user activates that quest!
  const isProtectedQuestObject = (x: number, z: number): boolean => {
    // Protect the Apex Stunt Ramp area when stunt_ramp_challenge is not active
    if (activeTask?.id !== 'stunt_ramp_challenge') {
      if (Math.hypot(x - 0, z - 126) < 16) return true;
    }
    for (let i = 0; i < MINI_TASKS.length; i++) {
      const task = MINI_TASKS[i];
      if (activeTask?.id === task.id) continue;
      // Protect objects near start beacons so players can always start quests cleanly
      if (Math.hypot(x - task.startX, z - task.startZ) < 10) return true;
      // Protect all demolition quest objects/buildings until user starts that demolition quest
      if (task.kind === 'demolition') {
        for (let j = 0; j < task.checkpoints.length; j++) {
          const cp = task.checkpoints[j];
          if (Math.hypot(x - cp.x, z - cp.z) < cp.radius + 9) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const getActiveHud = (): MiniTaskHudInfo | null => {
    if (!activeTask) return null;
    const cp = activeTask.checkpoints[cpIndex];
    return {
      id: activeTask.id,
      kind: activeTask.kind,
      title: activeTask.title,
      district: activeTask.district,
      checkpointIndex: cpIndex + 1,
      checkpointTotal: activeTask.checkpoints.length,
      timeRemaining: Math.max(0, activeTask.timeLimitSec - taskElapsed),
      elapsedSec: taskElapsed,
      scoreMetric:
        activeTask.kind === 'stunt'
          ? `${Math.round(stuntMaxDist)}m AIR`
          : activeTask.kind === 'meteor'
            ? cpIndex === 0
              ? 'CLIMB TO 72m SKY RING!'
              : 'CUT FLIGHT [R] & METEOR SLAM!'
            : `GATE ${cpIndex + 1}/${activeTask.checkpoints.length}`,
      targetX: cp?.x ?? activeTask.startX,
      targetY: cp?.y ?? activeTask.startY,
      targetZ: cp?.z ?? activeTask.startZ,
    };
  };

  const getSummaries = (): MiniTaskSummary[] =>
    MINI_TASKS.map((t) => ({
      id: t.id,
      kind: t.kind,
      title: t.title,
      district: t.district,
      description: t.description,
      bestTimeSec: bestTimes[t.id] ?? null,
      bestScore: bestScores[t.id] ?? 0,
      startX: t.startX,
      startZ: t.startZ,
    }));

  const update: MiniTaskManager['update'] = (
    dt,
    elapsed,
    px,
    py,
    pz,
    onCheckpoint,
    onComplete,
    onFail,
  ) => {
    for (let i = 0; i < startBeacons.length; i++) {
      const b = startBeacons[i];
      b.group.visible = !activeTask;
      if (!activeTask) {
        b.ring.position.y = 0.35 + Math.sin(elapsed * 3 + i) * 0.25;
        b.ring.rotation.z = elapsed * 1.4;
      }
    }

    if (!activeTask) return;

    taskElapsed += dt;
    cpTorus.rotation.y = elapsed * 2.2;
    cpTorus.rotation.x = Math.sin(elapsed * 2.6) * 0.22;
    if (nextCpTorus.visible) {
      nextCpTorus.rotation.y = -elapsed * 1.5;
    }

    if (activeTask.kind === 'stunt' && py > 2.2) {
      const d = Math.hypot(px - stuntStartX, pz - stuntStartZ);
      if (d > stuntMaxDist) stuntMaxDist = d;
    }

    if (taskElapsed >= activeTask.timeLimitSec) {
      const failed = activeTask;
      cancelTask();
      onFail(failed);
      return;
    }

    const cp = activeTask.checkpoints[cpIndex];
    if (cp) {
      const surf = getRoadSurface(cp.x, cp.z);
      const cy = Math.max(cp.y, surf.y + 1.5);
      const dx = px - cp.x;
      const dy = (py + 1.0 - cy) * (activeTask.kind === 'parkour' || activeTask.kind === 'stunt' || activeTask.kind === 'meteor' ? 0.72 : 0.35);
      const dz = pz - cp.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= cp.radius) {
        cpIndex++;
        onCheckpoint(cpIndex, activeTask.checkpoints.length);
        if (cpIndex >= activeTask.checkpoints.length) {
          const doneTask = activeTask;
          const finishTime = Math.round(taskElapsed * 10) / 10;
          const timeBonus = Math.round(Math.max(0, doneTask.timeLimitSec - finishTime) * 35);
          const stuntBonus = doneTask.kind === 'stunt' ? Math.round(stuntMaxDist * 14) : 0;
          const finalScore = doneTask.rewardScore + timeBonus + stuntBonus;
          const prevBest = bestTimes[doneTask.id];
          const isNewBest = prevBest === undefined || finishTime < prevBest;
          if (isNewBest) bestTimes[doneTask.id] = finishTime;
          if (finalScore > (bestScores[doneTask.id] ?? 0)) {
            bestScores[doneTask.id] = finalScore;
          }
          cancelTask();
          onComplete({
            task: doneTask,
            elapsedSec: finishTime,
            score: finalScore,
            isNewBest,
          });
        } else {
          syncCheckpointMeshes();
        }
      }
    }
  };

  return {
    startTask,
    cancelTask,
    getActiveHud,
    getSummaries,
    getNearestStartBeacon,
    isProtectedQuestObject,
    update,
    dispose: () => {
      scene.remove(root);
      beaconPillarGeo.dispose();
      beaconRingGeo.dispose();
      cpTorusGeo.dispose();
      cpBeamGeo.dispose();
      cpTorusMat.dispose();
      cpBeamMat.dispose();
      nextCpMat.dispose();
      rampMat.dispose();
      rampStripeMat.dispose();
    },
  };
}

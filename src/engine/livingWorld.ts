import * as THREE from 'three';
import { PedestrianAiState } from '../game/types';
import { stepPedestrianAi } from '../game/mechanics';
import { createSeededRng, getRoadSurface } from '../game/worldMath';
import { CityTextures } from './textures';

export interface TrafficVehicle {
  id: string;
  kind: 'sedan' | 'taxi' | 'sports' | 'police' | 'bus';
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  speed: number;
  baseSpeed: number;
  axis: 'x' | 'z';
  dir: 1 | -1;
  laneCoord: number;
  minLimit: number;
  maxLimit: number;
  hp: number;
  destroyed: boolean;
  thrown: boolean;
  hijacked: boolean;
  parked: boolean;
  sirenBar?: THREE.Mesh;
  wheels: THREE.Mesh[];
}

export interface HelicopterUnit {
  id: string;
  group: THREE.Group;
  mainRotor: THREE.Group;
  tailRotor: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  orbitRadius: number;
  orbitAngle: number;
  orbitCx: number;
  orbitCz: number;
  hp: number;
  destroyed: boolean;
  hijacked: boolean;
}

export interface PedestrianUnit {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  umbrella: THREE.Mesh;
  panicMarker: THREE.Mesh;
  aiState: PedestrianAiState;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  walkPhase: number;
  baseSpeed: number;
  fleeTimer: number;
  knockedDown: number; // > 0 seconds remaining in ground-clamped knockdown
  consumed: boolean;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
  gravity: number;
  rotSpeed: number;
  color: THREE.Color;
}

export interface LivingWorld {
  vehicles: TrafficVehicle[];
  helicopters: HelicopterUnit[];
  pedestrians: PedestrianUnit[];
  panickedCount: number;
  spawnBurst: (x: number, y: number, z: number, count: number, colorHex: number, speedScale?: number, sizeScale?: number) => void;
  spawnShockwave: (x: number, y: number, z: number, maxRadius: number, colorHex: number) => void;
  damageVehicle: (v: TrafficVehicle, amount: number, impulseX?: number, impulseY?: number, impulseZ?: number) => boolean;
  panicPedestriansNear: (x: number, z: number, radius: number, knockback?: boolean) => number;
  setRainUmbrellas: (raining: boolean) => void;
  update: (
    dt: number,
    elapsed: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    playerSpeed: number,
    notoriety: number,
  ) => void;
  dispose: () => void;
}

/**
 * Builds sculpted aerodynamic beveled vehicle meshes (zero single-box placeholders!)
 * with wheel arches, tinted cabin glass, alloy wheels, headlights, brake lights, and shadows.
 */
function buildSculptedVehicleMesh(
  kind: TrafficVehicle['kind'],
  bodyColor: number,
  shadowTex: THREE.CanvasTexture,
  isSoftwareGl: boolean,
): { group: THREE.Group; wheels: THREE.Mesh[]; sirenBar?: THREE.Mesh } {
  const group = new THREE.Group();
  const isBus = kind === 'bus';
  const isSports = kind === 'sports';

  const len = isBus ? 9.2 : isSports ? 4.7 : 4.5;
  const wid = isBus ? 2.55 : isSports ? 2.05 : 1.95;

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: bodyColor,
    roughness: isBus ? 0.45 : 0.22,
    metalness: isBus ? 0.25 : 0.62,
    clearcoat: isBus ? 0.3 : 0.9,
    clearcoatRoughness: 0.12,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x10192b,
    roughness: 0.12,
    metalness: 0.85,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1e222e,
    roughness: 0.65,
    metalness: 0.35,
  });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x16181f, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd1d8e6, roughness: 0.25, metalness: 0.85 });

  // Sculpted side-profile extruded chassis (aerodynamic hood + fastback/trunk)
  const profile = new THREE.Shape();
  if (isBus) {
    profile.moveTo(-len * 0.5, 0.38);
    profile.lineTo(len * 0.5, 0.38);
    profile.lineTo(len * 0.5, 2.75);
    profile.lineTo(len * 0.44, 2.95);
    profile.lineTo(-len * 0.48, 2.95);
    profile.lineTo(-len * 0.5, 2.75);
    profile.closePath();
  } else if (isSports) {
    profile.moveTo(-len * 0.5, 0.32);
    profile.lineTo(len * 0.5, 0.32);
    profile.lineTo(len * 0.48, 0.72);
    profile.lineTo(len * 0.22, 0.88);
    profile.lineTo(len * 0.04, 1.24);
    profile.lineTo(-len * 0.28, 1.22);
    profile.lineTo(-len * 0.48, 0.86);
    profile.closePath();
  } else {
    profile.moveTo(-len * 0.5, 0.35);
    profile.lineTo(len * 0.5, 0.35);
    profile.lineTo(len * 0.48, 0.82);
    profile.lineTo(len * 0.22, 0.92);
    profile.lineTo(len * 0.1, 1.46);
    profile.lineTo(-len * 0.26, 1.46);
    profile.lineTo(-len * 0.38, 0.94);
    profile.lineTo(-len * 0.49, 0.88);
    profile.closePath();
  }

  const chassisGeo = new THREE.ExtrudeGeometry(profile, {
    depth: wid - 0.16,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  chassisGeo.center();
  // Rotate so vehicle faces +Z (front nose at +Z)
  chassisGeo.rotateY(-Math.PI / 2);
  const chassis = new THREE.Mesh(chassisGeo, paintMat);
  chassis.position.y = isBus ? 1.66 : isSports ? 0.78 : 0.9;
  chassis.castShadow = !isSoftwareGl;
  chassis.receiveShadow = true;
  group.add(chassis);

  // Tinted Cabin Greenhouse Windows
  if (isBus) {
    const winStrip = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.03, 0.95, len * 0.86), glassMat);
    winStrip.position.set(0, 2.05, 0.1);
    group.add(winStrip);
  } else {
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(wid * 0.86, isSports ? 0.36 : 0.46, len * 0.44),
      glassMat,
    );
    cabin.position.set(0, isSports ? 1.02 : 1.18, -len * 0.06);
    group.add(cabin);
  }

  // Front & Rear Bumpers + Spoiler on Sports Coupe
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.98, 0.24, len + 0.08), trimMat);
  bumper.position.set(0, 0.42, 0);
  group.add(bumper);

  if (isSports) {
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.94, 0.08, 0.32), trimMat);
    spoiler.position.set(0, 1.06, -len * 0.44);
    group.add(spoiler);
  }

  // Glowing Headlights (+Z) & Crimson Brake Lights (-Z)
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2442 });
  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), headMat);
    hl.position.set(sx * (wid * 0.33), isBus ? 0.85 : 0.68, len * 0.5 + 0.02);
    group.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.15, 0.08), tailMat);
    tl.position.set(sx * (wid * 0.32), isBus ? 0.95 : 0.72, -len * 0.5 - 0.02);
    group.add(tl);
  }

  // Police flashing lightbar or Taxi roof sign
  let sirenBar: THREE.Mesh | undefined;
  if (kind === 'police') {
    const barMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x2563eb,
      emissiveIntensity: 3.0,
    });
    sirenBar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.16, 0.28), barMat);
    sirenBar.position.set(0, 1.56, -0.15);
    group.add(sirenBar);
  } else if (kind === 'taxi') {
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.18, 0.26),
      new THREE.MeshBasicMaterial({ color: 0xffe45e }),
    );
    sign.position.set(0, 1.56, -0.1);
    group.add(sign);
  }

  // 4 Sculpted Wheels with Alloy Rims
  const wheelR = isBus ? 0.48 : 0.36;
  const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wheelR * 0.58, wheelR * 0.58, 0.3, 8);
  rimGeo.rotateZ(Math.PI / 2);

  const wheels: THREE.Mesh[] = [];
  const zOffsets = isBus ? [len * 0.32, -len * 0.32] : [len * 0.3, -len * 0.3];
  for (const wz of zOffsets) {
    for (const wx of [-wid * 0.48, wid * 0.48]) {
      const wMesh = new THREE.Mesh(wheelGeo, wheelMat);
      wMesh.position.set(wx, wheelR, wz);
      const rim = new THREE.Mesh(rimGeo, rimMat);
      wMesh.add(rim);
      group.add(wMesh);
      wheels.push(wMesh);
    }
  }

  // Ground contact shadow disc
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(wid * 1.25, len * 1.15),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  return { group, wheels, sirenBar };
}

/**
 * Builds a sculpted multi-part tactical Helicopter (fuselage, glass canopy, tail boom,
 * skids, spinning 4-blade main rotor + tail rotor).
 */
function buildHelicopterMesh(isSoftwareGl: boolean): { group: THREE.Group; mainRotor: THREE.Group; tailRotor: THREE.Mesh } {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x1d2536, roughness: 0.35, metalness: 0.72 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.12, metalness: 0.85, transparent: true, opacity: 0.72 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xff3b5c, emissive: 0xff1e4d, emissiveIntensity: 1.6 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 2.4, 8, 12), hullMat);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.0, 1.0, 0.88);
  body.castShadow = !isSoftwareGl;
  group.add(body);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.06, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), canopyMat);
  canopy.rotation.x = Math.PI * 0.38;
  canopy.position.set(0, 0.2, 1.1);
  group.add(canopy);

  const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.45, 4.8, 8), hullMat);
  tailBoom.rotation.x = Math.PI / 2;
  tailBoom.position.set(0, 0.25, -3.5);
  group.add(tailBoom);

  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.45, 0.9), accentMat);
  fin.position.set(0, 0.75, -5.75);
  group.add(fin);

  // Landing skids
  for (const sx of [-1.05, 1.05]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4.2, 6), hullMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(sx, -1.25, 0.2);
    group.add(skid);
  }

  // Spinning 4-blade Main Rotor
  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 1.45, 0);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.55, 8), hullMat);
  mast.position.y = -0.2;
  mainRotor.add(mast);
  const bladeGeo = new THREE.BoxGeometry(8.2, 0.06, 0.34);
  const b1 = new THREE.Mesh(bladeGeo, hullMat);
  const b2 = new THREE.Mesh(bladeGeo, hullMat);
  b2.rotation.y = Math.PI / 2;
  mainRotor.add(b1, b2);
  group.add(mainRotor);

  // Tail Rotor
  const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.35, 0.16), hullMat);
  tailRotor.position.set(0.28, 0.75, -5.75);
  group.add(tailRotor);

  return { group, mainRotor, tailRotor };
}

/**
 * Builds an articulated 9-part pedestrian pivoted cleanly from Y = 0 upwards
 * (hips at Y = 0.86, readable non-black trousers, zero underground leg clipping).
 */
function buildPedestrian(rng: () => number): PedestrianUnit {
  const group = new THREE.Group();
  const jacketColors = [0xc94f4f, 0x3b78b8, 0xd49b3b, 0x3b8f6e, 0x8e56b5, 0xd8d2c7];
  const pantsColors = [0x3b4d6b, 0x5c4f44, 0x4b5563, 0x374c5c, 0x6b5c4d];
  const skinColors = [0xe8c4ad, 0xc7926f, 0x8d5b3e, 0xf1d3be];

  const jacketMat = new THREE.MeshStandardMaterial({ color: jacketColors[Math.floor(rng() * jacketColors.length)], roughness: 0.78 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColors[Math.floor(rng() * pantsColors.length)], roughness: 0.84 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinColors[Math.floor(rng() * skinColors.length)], roughness: 0.65 });
  const hairMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0x261d19 : 0x5a3e28, roughness: 0.75 });

  // Torso (sits cleanly above hip at Y = 0.86..1.44)
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.34, 4, 8), jacketMat);
  torso.position.y = 1.15;
  group.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 10), skinMat);
  head.position.y = 1.56;
  group.add(head);

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.132, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
  hair.position.y = 1.58;
  group.add(hair);

  // Arms pivoted at shoulder Y = 1.36
  const makeLimb = (x: number, y: number, len: number, radius: number, mat: THREE.Material) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len, 4, 8), mat);
    mesh.position.y = -len * 0.5 - radius * 0.6;
    pivot.add(mesh);
    group.add(pivot);
    return pivot;
  };

  const leftArm = makeLimb(-0.22, 1.36, 0.42, 0.052, jacketMat);
  const rightArm = makeLimb(0.22, 1.36, 0.42, 0.052, jacketMat);
  const leftLeg = makeLimb(-0.095, 0.86, 0.66, 0.068, pantsMat);
  const rightLeg = makeLimb(0.095, 0.86, 0.66, 0.068, pantsMat);

  // Rain umbrella (hidden unless rain/storm)
  const umbrella = new THREE.Mesh(
    new THREE.ConeGeometry(0.58, 0.24, 10),
    new THREE.MeshStandardMaterial({ color: jacketColors[Math.floor(rng() * jacketColors.length)], roughness: 0.5 }),
  );
  umbrella.position.set(0.16, 1.98, 0.05);
  umbrella.visible = false;
  group.add(umbrella);

  // Glowing coral-amber panic exclamation diamond floating above head when fleeing
  const panicMarker = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshBasicMaterial({ color: 0xff4d6d }),
  );
  panicMarker.scale.set(0.6, 1.55, 0.6);
  panicMarker.position.set(0, 2.08, 0);
  panicMarker.visible = false;
  group.add(panicMarker);

  return {
    group,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    umbrella,
    panicMarker,
    aiState: 'stroll',
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    walkPhase: rng() * Math.PI * 2,
    baseSpeed: 1.65 + rng() * 0.9,
    fleeTimer: 0,
    knockedDown: 0,
    consumed: false,
  };
}

export function createLivingWorld(
  scene: THREE.Scene,
  textures: CityTextures,
  isSoftwareGl: boolean,
): LivingWorld {
  const rng = createSeededRng(90421);
  const root = new THREE.Group();
  scene.add(root);

  const vehicles: TrafficVehicle[] = [];
  const helicopters: HelicopterUnit[] = [];
  const pedestrians: PedestrianUnit[] = [];

  // =========================================================================
  // 1. DENSE TRAFFIC ACROSS ALL 4 DISTRICTS + BRIDGES + CURB-PARKED CARS
  // =========================================================================
  const vehicleLanes: Array<{ axis: 'x' | 'z'; laneCoord: number; min: number; max: number; dir: 1 | -1; count: number }> = [
    // Continuous East-West Artery: Oakwood <-> West Bridge <-> Midtown <-> East Bridge <-> Vice Strip!
    { axis: 'x', laneCoord: 5.2, min: -610, max: 590, dir: 1, count: 14 },
    { axis: 'x', laneCoord: -5.2, min: -610, max: 590, dir: -1, count: 14 },
    // Continuous North-South Artery: Midtown <-> South Suspension Bridge <-> Harbor Docks!
    { axis: 'z', laneCoord: 4.8, min: -220, max: 550, dir: 1, count: 12 },
    { axis: 'z', laneCoord: -4.8, min: -220, max: 550, dir: -1, count: 12 },
    // Midtown Cross Avenues
    { axis: 'z', laneCoord: 125.2, min: -220, max: 220, dir: 1, count: 6 },
    { axis: 'z', laneCoord: -114.8, min: -220, max: 220, dir: -1, count: 6 },
    // Vice Strip Ocean Drive
    { axis: 'z', laneCoord: 560, min: -195, max: 195, dir: 1, count: 6 },
  ];

  const carPalette = [0xc93b4b, 0x2a669e, 0xd8dce6, 0x262936, 0x16a39a, 0xd97706, 0x8b5cf6];
  const kindCycle: TrafficVehicle['kind'][] = ['sedan', 'taxi', 'sports', 'sedan', 'police', 'sports', 'bus'];

  let vId = 0;
  for (const lane of vehicleLanes) {
    for (let i = 0; i < lane.count; i++) {
      const kind = kindCycle[vId % kindCycle.length];
      const color =
        kind === 'taxi'
          ? 0xf4bd22
          : kind === 'police'
            ? 0x1e293b
            : kind === 'bus'
              ? 0x2d6aa6
              : carPalette[vId % carPalette.length];

      const { group, wheels, sirenBar } = buildSculptedVehicleMesh(kind, color, textures.contactShadowTex, isSoftwareGl);
      const t = (i + 0.5) / lane.count;
      const along = lane.min + t * (lane.max - lane.min);
      const x = lane.axis === 'x' ? along : lane.laneCoord;
      const z = lane.axis === 'z' ? along : lane.laneCoord;
      const surf = getRoadSurface(x, z);

      group.position.set(x, surf.y, z);
      root.add(group);

      const baseSpeed = kind === 'sports' ? 18 : kind === 'bus' ? 11 : kind === 'police' ? 16 : 14;
      vehicles.push({
        id: `veh_${vId++}`,
        kind,
        group,
        x,
        y: surf.y,
        z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: lane.axis === 'x' ? (lane.dir === 1 ? Math.PI / 2 : -Math.PI / 2) : lane.dir === 1 ? 0 : Math.PI,
        speed: baseSpeed,
        baseSpeed,
        axis: lane.axis,
        dir: lane.dir,
        laneCoord: lane.laneCoord,
        minLimit: lane.min,
        maxLimit: lane.max,
        hp: kind === 'bus' ? 180 : 100,
        destroyed: false,
        thrown: false,
        hijacked: false,
        parked: false,
        sirenBar,
        wheels,
      });
    }
  }

  // 16 Curb-Parked Cars lining Grand Avenue curbs so the street looks genuinely lived-in (all hijackable & throwable!)
  const parkedCoords: Array<[number, number, 1 | -1]> = [
    [-9.5, 96, 1], [9.5, 94, -1], [-9.5, 62, 1], [9.5, 58, -1],
    [-9.5, 36, 1], [9.5, 32, -1], [-9.5, -34, 1], [9.5, -38, -1],
    [-9.5, -66, 1], [9.5, -72, -1], [-9.5, -96, 1], [9.5, -148, -1],
    [-9.5, 146, 1], [9.5, 148, -1], [-9.5, 174, 1], [9.5, -172, -1],
  ];
  parkedCoords.forEach(([px, pz, dir], idx) => {
    const kind: TrafficVehicle['kind'] = idx % 4 === 0 ? 'taxi' : idx % 3 === 0 ? 'sports' : 'sedan';
    const color = kind === 'taxi' ? 0xf4bd22 : carPalette[(idx + 2) % carPalette.length];
    const { group, wheels, sirenBar } = buildSculptedVehicleMesh(kind, color, textures.contactShadowTex, isSoftwareGl);
    const yaw = dir === 1 ? 0 : Math.PI;
    group.position.set(px, 0.02, pz);
    group.rotation.y = yaw;
    root.add(group);
    vehicles.push({
      id: `parked_${vId++}`,
      kind,
      group,
      x: px,
      y: 0.02,
      z: pz,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw,
      speed: 0,
      baseSpeed: 0,
      axis: 'z',
      dir,
      laneCoord: px,
      minLimit: -220,
      maxLimit: 220,
      hp: 100,
      destroyed: false,
      thrown: false,
      hijacked: false,
      parked: true,
      sirenBar,
      wheels,
    });
  });

  // =========================================================================
  // 2. PATROLLING HIJACKABLE HELICOPTERS OVER DISTRICTS
  // =========================================================================
  const heliOrbits = [
    { cx: 0, cz: -40, r: 95, y: 58 },
    { cx: 485, cz: 0, r: 85, y: 52 },
    { cx: 0, cz: 470, r: 95, y: 56 },
  ];
  heliOrbits.forEach((o, i) => {
    const built = buildHelicopterMesh(isSoftwareGl);
    root.add(built.group);
    helicopters.push({
      id: `heli_${i}`,
      group: built.group,
      mainRotor: built.mainRotor,
      tailRotor: built.tailRotor,
      x: o.cx + o.r,
      y: o.y,
      z: o.cz,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      orbitRadius: o.r,
      orbitAngle: i * 2.1,
      orbitCx: o.cx,
      orbitCz: o.cz,
      hp: 150,
      destroyed: false,
      hijacked: false,
    });
  });

  // =========================================================================
  // 3. DENSE BUSTLING PEDESTRIAN CROWDS (140 Reactive Citizens!)
  // =========================================================================
  const pedSpawns: Array<[number, number, number]> = [];
  // Dense Grand Avenue sidewalks around spawn (z = 24..115) so city immediately feels alive!
  for (let i = 0; i < 36; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (12.6 + (i % 5) * 1.45);
    const z = 24 + (i * 2.65);
    pedSpawns.push([x, z, rng() > 0.5 ? 0 : Math.PI]);
  }
  // Rest of Grand Avenue North & South
  for (let i = 0; i < 46; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (13.0 + (i % 4) * 1.4);
    const z = -195 + (i * 8.4) % 390;
    if (z > 20 && z < 118) continue;
    pedSpawns.push([x, z, rng() > 0.5 ? 0 : Math.PI]);
  }
  // Midtown East-West Crosswalks & Sidewalks (Z = +-14.5)
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = -185 + i * 16;
    if (Math.abs(x) < 16) continue;
    pedSpawns.push([x, side * (13.2 + (i % 3) * 1.3), rng() > 0.5 ? Math.PI / 2 : -Math.PI / 2]);
  }
  // Vice Strip Boardwalk & Ocean Drive
  for (let i = 0; i < 20; i++) {
    pedSpawns.push([568 + (i % 3) * 2.2, -175 + i * 18, rng() > 0.5 ? 0 : Math.PI]);
  }
  // Oakwood Suburbs Sidewalks
  for (let i = 0; i < 14; i++) {
    pedSpawns.push([-436 - (i % 2) * 3, -150 + i * 22, rng() > 0.5 ? 0 : Math.PI]);
  }

  for (const [px, pz, pyaw] of pedSpawns) {
    const ped = buildPedestrian(rng);
    ped.x = px;
    ped.z = pz;
    ped.yaw = pyaw;
    ped.group.position.set(px, 0, pz);
    ped.group.rotation.y = pyaw;
    root.add(ped.group);
    pedestrians.push(ped);
  }

  // =========================================================================
  // 4. ZERO-GC POOLED PARTICLE & DEBRIS INSTANCED MESH + SHOCKWAVE RINGS
  // =========================================================================
  const MAX_PARTICLES = 420;
  const pGeo = new THREE.DodecahedronGeometry(0.28, 0);
  const pMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x331122,
    emissiveIntensity: 0.4,
    roughness: 0.55,
  });
  const pInst = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
  pInst.frustumCulled = false;
  pInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(pInst);

  const particles: ParticleSlot[] = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < MAX_PARTICLES; i++) {
    particles.push({
      active: false,
      x: 0, y: -500, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0, life: 1, scale: 1, gravity: 18, rotSpeed: 4,
      color: new THREE.Color(0xffffff),
    });
    dummy.position.set(0, -500, 0);
    dummy.scale.setScalar(0.001);
    dummy.updateMatrix();
    pInst.setMatrixAt(i, dummy.matrix);
    pInst.setColorAt(i, particles[i].color);
  }
  let particleCursor = 0;

  // Pooled shockwave rings
  const shockwaves: Array<{ mesh: THREE.Mesh; age: number; life: number; maxR: number }> = [];
  const shockGeo = new THREE.RingGeometry(0.65, 1.0, 28);
  shockGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(
      shockGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2b57,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.visible = false;
    root.add(m);
    shockwaves.push({ mesh: m, age: 1, life: 0.5, maxR: 12 });
  }
  let shockCursor = 0;

  const spawnBurst = (
    x: number,
    y: number,
    z: number,
    count: number,
    colorHex: number,
    speedScale = 1,
    sizeScale = 1,
  ) => {
    for (let i = 0; i < count; i++) {
      const slot = particles[particleCursor];
      particleCursor = (particleCursor + 1) % MAX_PARTICLES;
      slot.active = true;
      slot.x = x + (Math.random() - 0.5) * 0.8;
      slot.y = y + (Math.random() - 0.5) * 0.6;
      slot.z = z + (Math.random() - 0.5) * 0.8;
      const theta = Math.random() * Math.PI * 2;
      const spd = (3 + Math.random() * 11) * speedScale;
      slot.vx = Math.cos(theta) * spd;
      slot.vy = (3 + Math.random() * 10) * speedScale;
      slot.vz = Math.sin(theta) * spd;
      slot.age = 0;
      slot.life = 0.4 + Math.random() * 0.55;
      slot.scale = (0.18 + Math.random() * 0.42) * sizeScale;
      slot.gravity = 19;
      slot.rotSpeed = (Math.random() - 0.5) * 12;
      slot.color.setHex(colorHex);
      pInst.setColorAt(particleCursor === 0 ? MAX_PARTICLES - 1 : particleCursor - 1, slot.color);
    }
    if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;
  };

  const spawnShockwave = (x: number, y: number, z: number, maxRadius: number, colorHex: number) => {
    const sw = shockwaves[shockCursor];
    shockCursor = (shockCursor + 1) % shockwaves.length;
    sw.mesh.position.set(x, y + 0.12, z);
    sw.mesh.visible = true;
    sw.mesh.scale.setScalar(0.5);
    (sw.mesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (sw.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
    sw.age = 0;
    sw.life = 0.52;
    sw.maxR = maxRadius;
  };

  const damageVehicle = (
    v: TrafficVehicle,
    amount: number,
    impulseX = 0,
    impulseY = 0,
    impulseZ = 0,
  ): boolean => {
    if (v.destroyed) return false;
    v.hp -= amount;
    if (Math.hypot(impulseX, impulseY, impulseZ) > 0.5) {
      v.thrown = true;
      v.vx += impulseX;
      v.vy += impulseY;
      v.vz += impulseZ;
    }
    if (v.hp <= 0) {
      v.destroyed = true;
      v.thrown = true;
      v.vy = Math.max(v.vy, 11);
      v.vx += (Math.random() - 0.5) * 10;
      v.vz += (Math.random() - 0.5) * 10;
      spawnBurst(v.x, v.y + 1.2, v.z, 26, 0xff5a1f, 1.45, 1.4);
      spawnShockwave(v.x, v.y, v.z, 11, 0xff4518);
      return true;
    }
    return false;
  };

  let activePowerEvent = { active: false, x: 0, z: 0, radius: 0 };
  let panickedCount = 0;

  const panicPedestriansNear = (x: number, z: number, radius: number, knockback = false): number => {
    activePowerEvent = { active: true, x, z, radius };
    const rSq = radius * radius;
    let spooked = 0;
    for (const p of pedestrians) {
      if (p.consumed) continue;
      const dx = p.x - x;
      const dz = p.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < rSq) {
        p.fleeTimer = Math.max(p.fleeTimer, 6.5);
        p.aiState = 'panic_flee';
        const dist = Math.sqrt(dSq) || 0.1;
        p.yaw = Math.atan2(dx, dz);
        spooked++;
        if (knockback && dist < radius * 0.55) {
          p.knockedDown = 2.6;
          p.aiState = 'knockdown';
          p.vx = (dx / dist) * 8.5;
          p.vz = (dz / dist) * 8.5;
          p.vy = 4.5;
        }
      }
    }
    return spooked;
  };

  const setRainUmbrellas = (raining: boolean) => {
    for (const p of pedestrians) {
      p.umbrella.visible = raining && p.knockedDown <= 0 && p.aiState !== 'panic_flee' && !p.consumed;
    }
  };

  const update = (
    dt: number,
    elapsed: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    playerSpeed: number,
    notoriety: number,
  ) => {
    // 1. Update Vehicles (Exact bridge surface height & slope pitch!)
    for (const v of vehicles) {
      if (v.hijacked) continue;

      if (v.sirenBar) {
        const flash = Math.sin(elapsed * 16 + v.x) > 0;
        const m = v.sirenBar.material as THREE.MeshStandardMaterial;
        m.emissive.setHex(flash ? 0xef4444 : 0x3b82f6);
        m.emissiveIntensity = notoriety > 0 ? 4.2 : 1.5;
      }

      if (v.thrown || v.destroyed) {
        v.vy -= 26 * dt;
        v.x += v.vx * dt;
        v.y += v.vy * dt;
        v.z += v.vz * dt;
        const surf = getRoadSurface(v.x, v.z);
        if (v.y <= surf.y) {
          v.y = surf.y;
          v.vy = Math.abs(v.vy) > 4 ? -v.vy * 0.25 : 0;
          v.vx *= 0.82;
          v.vz *= 0.82;
        }
        v.group.position.set(v.x, v.y, v.z);
        if (v.destroyed) {
          v.group.rotation.x += dt * 1.4 * Math.min(1, Math.hypot(v.vx, v.vz) * 0.2);
          v.group.rotation.z += dt * 1.1 * Math.min(1, Math.hypot(v.vx, v.vz) * 0.2);
        }
        // Respawn destroyed cars far away after settling so streets stay alive
        if (v.destroyed && Math.hypot(v.vx, v.vz) < 0.3 && Math.hypot(v.x - playerX, v.z - playerZ) > 130) {
          v.destroyed = false;
          v.thrown = false;
          v.hp = v.kind === 'bus' ? 180 : 100;
          v.group.rotation.set(0, v.yaw, 0);
          if (!v.parked) {
            v.x = v.axis === 'x' ? v.minLimit : v.laneCoord;
            v.z = v.axis === 'z' ? v.minLimit : v.laneCoord;
          }
        }
        continue;
      }

      if (v.parked) continue;

      // Brake smoothly if Cel is standing right in front on the road
      const dxP = playerX - v.x;
      const dzP = playerZ - v.z;
      const distP = Math.hypot(dxP, dzP);
      const blockedByPlayer = distP < 10 && Math.abs(playerY - v.y) < 3;
      const targetSpd = blockedByPlayer ? 0 : v.baseSpeed * (v.kind === 'police' && notoriety > 0 ? 1.35 : 1);
      v.speed += (targetSpd - v.speed) * Math.min(1, dt * 6);

      if (v.axis === 'x') {
        v.x += v.dir * v.speed * dt;
        if (v.dir === 1 && v.x > v.maxLimit) v.x = v.minLimit;
        if (v.dir === -1 && v.x < v.minLimit) v.x = v.maxLimit;
        v.yaw = v.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        v.z += v.dir * v.speed * dt;
        if (v.dir === 1 && v.z > v.maxLimit) v.z = v.minLimit;
        if (v.dir === -1 && v.z < v.minLimit) v.z = v.maxLimit;
        v.yaw = v.dir === 1 ? 0 : Math.PI;
      }

      const surf = getRoadSurface(v.x, v.z);
      v.y = surf.y;
      v.group.position.set(v.x, v.y, v.z);

      // Exact bridge slope pitch alignment (zero floating horizontal cars!)
      const forwardPitch =
        v.axis === 'x'
          ? (v.dir === 1 ? -surf.pitchZ : surf.pitchZ)
          : (v.dir === 1 ? surf.pitchX : -surf.pitchX);
      v.group.rotation.set(0, 0, 0);
      v.group.rotation.order = 'YXZ';
      v.group.rotation.y = v.yaw;
      v.group.rotation.x = forwardPitch;

      const wheelSpin = v.speed * dt * 2.4;
      for (const w of v.wheels) w.rotation.x += wheelSpin;
    }

    // 2. Update Patrolling Helicopters
    for (const h of helicopters) {
      h.mainRotor.rotation.y += dt * 26;
      h.tailRotor.rotation.x += dt * 32;
      if (h.hijacked || h.destroyed) continue;

      h.orbitAngle += dt * 0.22;
      const nx = h.orbitCx + Math.cos(h.orbitAngle) * h.orbitRadius;
      const nz = h.orbitCz + Math.sin(h.orbitAngle) * h.orbitRadius;
      h.yaw = Math.atan2(nx - h.x, nz - h.z);
      h.x = nx;
      h.z = nz;
      h.group.position.set(h.x, h.y + Math.sin(elapsed * 1.8 + h.orbitAngle) * 0.9, h.z);
      h.group.rotation.set(0.08, h.yaw, 0.14);
    }

    // 3. Update Reactive NPC Pedestrians via stepPedestrianAi (stroll / watch / panic_flee / knockdown)
    let fleeingNow = 0;
    for (const p of pedestrians) {
      if (p.consumed) {
        p.group.visible = false;
        continue;
      }
      const surf = getRoadSurface(p.x, p.z);
      const floorY = surf.onLand ? surf.y : 0;

      if (p.knockedDown > 0) {
        p.knockedDown = Math.max(0, p.knockedDown - dt);
        p.aiState = 'knockdown';
        p.panicMarker.visible = false;
        p.vy -= 22 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(floorY + 0.16, p.y + p.vy * dt);
        p.z += p.vz * dt;
        if (p.y <= floorY + 0.17) {
          p.vx *= 0.8;
          p.vz *= 0.8;
          p.vy = 0;
        }
        p.group.position.set(p.x, p.y, p.z);
        p.group.rotation.set(Math.PI / 2, p.yaw, 0);
        p.leftLeg.rotation.x = 0.12;
        p.rightLeg.rotation.x = -0.12;
        p.leftArm.rotation.x = -0.6;
        p.rightArm.rotation.x = 0.4;
        continue;
      }

      const ai = stepPedestrianAi({
        state: p.aiState,
        x: p.x,
        z: p.z,
        yaw: p.yaw,
        fleeTimer: p.fleeTimer,
        knockedDown: p.knockedDown,
        playerX,
        playerZ,
        playerSpeed,
        powerEventActive: activePowerEvent.active,
        powerEventX: activePowerEvent.x,
        powerEventZ: activePowerEvent.z,
        powerEventRadius: activePowerEvent.radius,
        dt,
      });

      p.aiState = ai.state;
      p.fleeTimer = ai.fleeTimer;
      p.yaw = ai.targetYaw;
      if (ai.state === 'panic_flee') fleeingNow++;

      const spd = p.baseSpeed * ai.speedMult;
      if (spd > 0.01) {
        p.x += Math.sin(p.yaw) * spd * dt;
        p.z += Math.cos(p.yaw) * spd * dt;
      }

      // Keep pedestrians cleanly on island ground (turn back before ocean edges)
      if (Math.abs(p.z) > 205) {
        p.z = Math.sign(p.z) * 204;
        p.yaw += Math.PI;
      }
      if (p.x > -245 && p.x < 245 && Math.abs(p.x) > 235) {
        p.x = Math.sign(p.x) * 234;
        p.yaw += Math.PI;
      }

      p.y = floorY;
      p.group.position.set(p.x, p.y, p.z);
      p.group.rotation.set(0, p.yaw, 0);

      // Animate legs & arms based on AI state
      p.panicMarker.visible = ai.state === 'panic_flee';
      if (ai.state === 'panic_flee') {
        p.panicMarker.rotation.y = elapsed * 6;
        p.panicMarker.position.y = 2.08 + Math.sin(elapsed * 14 + p.walkPhase) * 0.09;
        p.umbrella.visible = false;
      }

      if (spd > 0.05) {
        p.walkPhase += dt * spd * 3.1;
        const swing = Math.sin(p.walkPhase) * (ai.state === 'panic_flee' ? 0.85 : 0.42);
        p.leftLeg.rotation.x = swing;
        p.rightLeg.rotation.x = -swing;
        if (ai.armsRaised) {
          // Raised panicked arms waving overhead while sprinting away!
          p.leftArm.rotation.x = -2.55 + Math.sin(p.walkPhase * 1.4) * 0.35;
          p.rightArm.rotation.x = -2.55 - Math.sin(p.walkPhase * 1.4) * 0.35;
          p.leftArm.rotation.z = 0.35;
          p.rightArm.rotation.z = -0.35;
        } else {
          p.leftArm.rotation.x = -swing * 0.85;
          p.rightArm.rotation.x = swing * 0.85;
          p.leftArm.rotation.z = 0;
          p.rightArm.rotation.z = 0;
        }
      } else {
        // Watching Cel calmly
        p.leftLeg.rotation.x = 0;
        p.rightLeg.rotation.x = 0;
        p.leftArm.rotation.x = -0.15;
        p.rightArm.rotation.x = -0.15;
        p.leftArm.rotation.z = 0.08;
        p.rightArm.rotation.z = -0.08;
      }
    }
    panickedCount = fleeingNow;
    activePowerEvent.active = false;

    // 4. Update Zero-GC Pooled Particles
    let anyDirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const slot = particles[i];
      if (!slot.active) continue;
      anyDirty = true;
      slot.age += dt;
      if (slot.age >= slot.life) {
        slot.active = false;
        dummy.position.set(0, -500, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        pInst.setMatrixAt(i, dummy.matrix);
        continue;
      }
      slot.vy -= slot.gravity * dt;
      slot.x += slot.vx * dt;
      slot.y += slot.vy * dt;
      slot.z += slot.vz * dt;
      if (slot.y < 0.12) {
        slot.y = 0.12;
        slot.vy = -slot.vy * 0.32;
        slot.vx *= 0.72;
        slot.vz *= 0.72;
      }
      const u = 1 - slot.age / slot.life;
      dummy.position.set(slot.x, slot.y, slot.z);
      dummy.rotation.set(slot.age * slot.rotSpeed, slot.age * slot.rotSpeed * 0.7, 0);
      dummy.scale.setScalar(slot.scale * u);
      dummy.updateMatrix();
      pInst.setMatrixAt(i, dummy.matrix);
    }
    if (anyDirty) pInst.instanceMatrix.needsUpdate = true;

    // 5. Update Shockwave Rings
    for (const sw of shockwaves) {
      if (!sw.mesh.visible) continue;
      sw.age += dt;
      const u = sw.age / sw.life;
      if (u >= 1) {
        sw.mesh.visible = false;
        continue;
      }
      sw.mesh.scale.setScalar(1 + u * sw.maxR);
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.85;
    }
  };

  return {
    vehicles,
    helicopters,
    pedestrians,
    get panickedCount() {
      return panickedCount;
    },
    spawnBurst,
    spawnShockwave,
    damageVehicle,
    panicPedestriansNear,
    setRainUmbrellas,
    update,
    dispose: () => {
      scene.remove(root);
      pGeo.dispose();
      pMat.dispose();
      shockGeo.dispose();
    },
  };
}

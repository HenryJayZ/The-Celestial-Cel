import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PedestrianAiState } from '../game/types';
import { stepPedestrianAi } from '../game/mechanics';
import { createSeededRng, getRoadSurface, stepVehicleOverWater } from '../game/worldMath';
import { CityTextures } from './textures';
import { setCulledGroupVisible } from './renderUtils';

/**
 * Merge a vehicle's rigid opaque parts by material inside its local group.
 * Wheels / fire / siren are excluded because they animate or change colour.
 */
function batchVehicleStaticParts(group: THREE.Group, excluded: ReadonlySet<THREE.Object3D>): void {
  group.updateWorldMatrix(true, true);
  const rootInverse = group.matrixWorld.clone().invert();
  interface Bucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    parts: THREE.BufferGeometry[];
    sources: THREE.Mesh[];
  }
  const buckets = new Map<string, Bucket>();
  const visit = (obj: THREE.Object3D) => {
    if (obj !== group && excluded.has(obj)) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      const material = mesh.material;
      const geometry = mesh.geometry;
      const canMerge =
        !Array.isArray(material) &&
        !material.transparent &&
        !(mesh instanceof THREE.InstancedMesh) &&
        !(mesh as THREE.SkinnedMesh).isSkinnedMesh &&
        mesh.visible &&
        mesh.renderOrder === 0 &&
        geometry.attributes.position &&
        geometry.drawRange.count === Infinity &&
        Object.keys(geometry.morphAttributes).length === 0;
      if (canMerge) {
        const transform = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
        if (transform.determinant() >= 0) {
          const attrKey = Object.keys(geometry.attributes).sort().join(',');
          const key = `${material.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${attrKey}`;
          let bucket = buckets.get(key);
          if (!bucket) {
            bucket = { material, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, parts: [], sources: [] };
            buckets.set(key, bucket);
          }
          const part = geometry.clone();
          part.applyMatrix4(transform);
          bucket.parts.push(part);
          bucket.sources.push(mesh);
        }
      }
      return;
    }
    for (const child of [...obj.children]) visit(child);
  };
  visit(group);
  for (const bucket of buckets.values()) {
    if (bucket.sources.length < 2) {
      for (const part of bucket.parts) part.dispose();
      continue;
    }
    const normalized: THREE.BufferGeometry[] = [];
    for (const part of bucket.parts) {
      const g = part.index ? part.toNonIndexed() : part;
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      normalized.push(g);
    }
    const merged = mergeGeometries(normalized, false);
    for (const g of normalized) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const batch = new THREE.Mesh(merged, bucket.material);
    batch.castShadow = bucket.castShadow;
    batch.receiveShadow = bucket.receiveShadow;
    batch.name = 'vehicle_static_batch';
    batch.matrixAutoUpdate = false;
    for (const source of bucket.sources) source.removeFromParent();
    group.add(batch);
  }
}

export interface TrafficVehicle {
  id: string;
  kind: 'sedan' | 'taxi' | 'sports' | 'police' | 'bus' | 'ambulance' | 'swat' | 'pickup' | 'hypercar';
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
  spawnX: number;
  spawnZ: number;
  hp: number;
  maxHp: number;
  burning: boolean;
  burnTimer: number;
  destroyed: boolean;
  submerged?: boolean;
  despawnTimer: number; // 300s (5 minutes) persistence before automatic cleanup
  thrown: boolean;
  hijacked: boolean;
  parked: boolean;
  sirenBar?: THREE.Mesh;
  fireGroup: THREE.Group;
  wheels: THREE.Mesh[];
  lodColor: number;
  isInterceptor?: boolean;
  standby?: boolean;
  disembarked?: boolean;
  /** >0 while this car is fleeing a nearby threat/explosion (GTA-style). */
  panicTimer?: number;
  onDisembark?: (x: number, z: number) => void;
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
  orbitBaseY: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  respawnTimer: number;
  hijacked: boolean;
  playerParked?: boolean;
  submerged?: boolean;
}

export interface PedestrianUnit {
  group: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  phoneMesh: THREE.Mesh;
  umbrella: THREE.Mesh;
  statusMarker: THREE.Mesh;
  aiState: PedestrianAiState;
  spawnX: number;
  spawnZ: number;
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
  knockedDown: number;
  deadTimer: number; // 300s (5 minutes) persistence when killed
  snitchTimer: number;
  canSnitch: boolean;
  hasSnitched: boolean;
  consumed: boolean;
  jacketColor: number;
  groupId: number; // index into LivingWorld.crowdGroups (-1 = lone pedestrian)
  groupSlot: number; // loose formation slot inside its crowd group
  cameraPulse: number; // > 0 = smartphone shutter recoil (0-star photo crews)
}

export type CrowdActivity = 'photo' | 'hail' | 'panic' | 'walk';

/**
 * Lightweight social cluster of pedestrians. `walk` groups loosely follow their leader,
 * `hail`/`photo` groups gather around a fixed anchor to interact with Cel at 0 stars,
 * and `panic` groups scatter together once notoriety rises or a power event spooks them.
 * All arrays are pre-allocated once, so advancing a group never allocates.
 */
export interface CrowdGroup {
  id: number;
  active: boolean;
  activity: CrowdActivity;
  leader: number; // pedestrians[] index of the leader (-1 when inactive)
  members: number[]; // pedestrians[] indices (slot 0 is the leader)
  slotX: number[]; // pre-computed loose formation offsets around the anchor
  slotZ: number[];
  memberCount: number;
  anchorX: number;
  anchorZ: number;
  age: number;
  flashTimer: number; // seconds until the next staggered camera flash
  flashCursor: number; // round-robin photographer cursor (staggering)
  panicTimer: number; // seconds of remaining group panic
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
  root: THREE.Group;
  vehicles: TrafficVehicle[];
  helicopters: HelicopterUnit[];
  pedestrians: PedestrianUnit[];
  crowdGroups: CrowdGroup[];
  panickedCount: number;
  spawnBurst: (x: number, y: number, z: number, count: number, colorHex: number, speedScale?: number, sizeScale?: number) => void;
  spawnShockwave: (x: number, y: number, z: number, maxRadius: number, colorHex: number) => void;
  spawnFallingCivilians: (x: number, baseY: number, z: number, w: number, d: number, h: number) => void;
  damageVehicle: (v: TrafficVehicle, amount: number, impulseX?: number, impulseY?: number, impulseZ?: number) => boolean;
  damageHelicopter: (h: HelicopterUnit, amount: number) => boolean;
  panicPedestriansNear: (x: number, z: number, radius: number, knockback?: boolean, lethal?: boolean) => number;
  /** GTA-style traffic panic: nearby drivable cars floor it away from danger. */
  panicTrafficNear: (x: number, z: number, radius: number) => number;
  calmPedestriansNear: (x: number, z: number, radius: number) => number;
  setRainUmbrellas: (raining: boolean) => void;
  setParticleScale: (mult: number) => void;
  setCrowdDensity: (density: number) => void;
  /**
   * Earth-gate for the entire living world. The engine must call this from every scene
   * transition: `true` = Horizon City / Earth is the active scene (crowds & traffic live
   * here), `false` = space or an alien planet (root hidden, simulation frozen, and all
   * ambient pedestrian/traffic spawning & respawning suppressed).
   */
  setEarthOnlyMode: (enabled: boolean) => void;
  isEarthOnlyMode: () => boolean;
  spawnPoliceInterceptor: (playerX: number, playerZ: number, onDisembark: (x: number, z: number) => void) => void;
  clearProps: () => void;
  update: (
    dt: number,
    elapsed: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    playerSpeed: number,
    notoriety: number,
    onCivilianSnitch?: (x: number, z: number) => void,
    onVehicleExplode?: (x: number, y: number, z: number, colorHex: number) => void,
    frustum?: THREE.Frustum | null,
    renderDistance?: number,
    occlusion?: ((x: number, y: number, z: number, radius: number) => boolean) | null,
  ) => void;
  dispose: () => void;
}

const PROP_PERSISTENCE_SEC = 300; // 5 minutes!

/**
 * Builds a seated driver or passenger silhouette inside the transparent car cabin
 * so players can genuinely see people driving and riding inside vehicles!
 */
function buildCabinOccupant(
  x: number,
  y: number,
  z: number,
  shirtHex: number,
  skinHex: number,
  isDriver: boolean,
): THREE.Group {
  const occ = new THREE.Group();
  occ.position.set(x, y, z);

  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.78 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.62 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1e1918, roughness: 0.72 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.24), shirtMat);
  torso.position.y = 0.24;
  occ.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 9, 9), skinMat);
  head.position.set(0, 0.57, 0.02);
  occ.add(head);

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat,
  );
  hair.position.set(0, 0.59, 0.01);
  occ.add(hair);

  if (isDriver) {
    for (const sx of [-0.18, 0.18]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.36), shirtMat);
      arm.position.set(sx, 0.34, 0.22);
      arm.rotation.x = -0.15;
      occ.add(arm);
    }
  }
  return occ;
}

/**
 * Builds sculpted vehicles with HOLLOW cabins, real transparent reflective glass windows,
 * A/B/C roof pillars, dashboard & steering wheel, seats, and visible drivers/passengers inside!
 */
function buildSculptedVehicleMesh(
  kind: TrafficVehicle['kind'],
  bodyColor: number,
  shadowTex: THREE.CanvasTexture,
  isSoftwareGl: boolean,
  rng: () => number,
  bodyMap?: THREE.CanvasTexture,
): { group: THREE.Group; wheels: THREE.Mesh[]; sirenBar?: THREE.Mesh; fireGroup: THREE.Group } {
  const group = new THREE.Group();
  const isBus = kind === 'bus';
  const isBoxVan = kind === 'ambulance' || kind === 'swat';
  const isPickup = kind === 'pickup';
  const isHyper = kind === 'hypercar';
  const isSports = kind === 'sports' || isHyper;

  const len = isBus ? 9.2 : isBoxVan ? 5.8 : isPickup ? 5.3 : isHyper ? 4.9 : isSports ? 4.75 : 4.55;
  const wid = isBus ? 2.55 : isBoxVan ? 2.24 : isPickup ? 2.12 : isHyper ? 2.2 : isSports ? 2.05 : 1.96;

  const paintMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    ...(bodyMap ? { map: bodyMap } : {}),
    roughness: isBus || kind === 'swat' ? 0.44 : isHyper ? 0.14 : 0.22,
    metalness: isBus ? 0.28 : isHyper ? 0.82 : 0.62,
  });
  // Genuine transparent glass windshield & side windows so interior people are clearly visible!
  const clearGlassMat = new THREE.MeshStandardMaterial({
    color: 0xaad8ff,
    roughness: 0.1,
    metalness: 0.25,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
  });
  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0x262a34,
    roughness: 0.85,
    metalness: 0.1,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x3b3532,
    roughness: 0.88,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1e222e,
    roughness: 0.65,
    metalness: 0.35,
  });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x16181f, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd1d8e6, roughness: 0.25, metalness: 0.85 });

  const shirtPalette = [0xc94f4f, 0x3b78b8, 0xd49b3b, 0x3b8f6e, 0xe2e8f0, 0x8e56b5];
  const skinPalette = [0xe8c4ad, 0xc7926f, 0x8d5b3e, 0xf1d3be];
  const pickShirt = () => shirtPalette[Math.floor(rng() * shirtPalette.length)];
  const pickSkin = () => skinPalette[Math.floor(rng() * skinPalette.length)];

  if (isBus) {
    // Lower bus body up to window beltline
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(wid, 1.18, len), paintMat);
    lowerHull.position.set(0, 0.96, 0);
    lowerHull.castShadow = !isSoftwareGl;
    lowerHull.receiveShadow = true;
    group.add(lowerHull);

    // Interior bus floor, aisle seats, driver + 4 visible passengers
    const roof = new THREE.Mesh(new THREE.BoxGeometry(wid, 0.26, len), paintMat);
    roof.position.set(0, 2.86, 0);
    group.add(roof);

    // Corner & side window pillars
    for (const pz of [-len * 0.48, -len * 0.22, 0.05, len * 0.28, len * 0.48]) {
      for (const px of [-wid * 0.47, wid * 0.47]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.32, 0.16), paintMat);
        pillar.position.set(px, 2.18, pz);
        group.add(pillar);
      }
    }

    // Driver + steering wheel + seated passengers inside transparent bus cabin!
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 6, 12), trimMat);
    wheel.position.set(-0.62, 1.88, len * 0.39);
    wheel.rotation.x = Math.PI * 0.3;
    group.add(wheel);

    group.add(buildCabinOccupant(-0.62, 1.56, len * 0.31, 0x1d4ed8, pickSkin(), true));
    for (const rz of [len * 0.1, -len * 0.12, -len * 0.32]) {
      for (const rx of [-0.68, 0.68]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.45), seatMat);
        seat.position.set(rx, 1.72, rz - 0.16);
        group.add(seat);
        if (rng() > 0.3) {
          group.add(buildCabinOccupant(rx, 1.56, rz, pickShirt(), pickSkin(), false));
        }
      }
    }

    // Real transparent wrap-around bus glass windows
    const glassSideGeo = new THREE.PlaneGeometry(len * 0.94, 1.18);
    const gL = new THREE.Mesh(glassSideGeo, clearGlassMat);
    gL.rotation.y = -Math.PI / 2;
    gL.position.set(-wid * 0.49, 2.15, 0);
    const gR = new THREE.Mesh(glassSideGeo, clearGlassMat);
    gR.rotation.y = Math.PI / 2;
    gR.position.set(wid * 0.49, 2.15, 0);
    const gF = new THREE.Mesh(new THREE.PlaneGeometry(wid * 0.9, 1.2), clearGlassMat);
    gF.position.set(0, 2.15, len * 0.495);
    const gB = new THREE.Mesh(new THREE.PlaneGeometry(wid * 0.9, 1.05), clearGlassMat);
    gB.rotation.y = Math.PI;
    gB.position.set(0, 2.18, -len * 0.495);
    group.add(gL, gR, gF, gB);
  } else {
    // Lower sculpted body up to beltline (hood, fenders, doors, trunk — hollow cabin open above!)
    const beltY = isSports ? 0.88 : 0.94;
    const roofY = isSports ? 1.38 : 1.52;
    const cabFrontZ = isSports ? 0.62 : 0.72;
    const cabBackZ = isSports ? -1.18 : -1.22;
    const cabMidZ = (cabFrontZ + cabBackZ) * 0.5;
    const cabLen = cabFrontZ - cabBackZ;
    const cabW = wid * 0.88;

    // Front hood + engine bay (+Z)
    const hoodLen = len * 0.5 - cabFrontZ + 0.18;
    const hood = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.96, beltY - 0.34, hoodLen), paintMat);
    hood.position.set(0, 0.34 + (beltY - 0.34) * 0.5, cabFrontZ + hoodLen * 0.5 - 0.1);
    hood.castShadow = !isSoftwareGl;
    hood.receiveShadow = true;
    group.add(hood);

    // Rear trunk deck (-Z)
    const trunkLen = len * 0.5 + cabBackZ + 0.12;
    const trunk = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.96, beltY - 0.34, trunkLen), paintMat);
    trunk.position.set(0, 0.34 + (beltY - 0.34) * 0.5, -len * 0.5 + trunkLen * 0.5);
    trunk.receiveShadow = true;
    group.add(trunk);

    // Cabin floor pan + side doors (leaving center hollow for seats & people!)
    const floorPan = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.92, 0.16, cabLen + 0.2), interiorMat);
    floorPan.position.set(0, 0.42, cabMidZ);
    group.add(floorPan);

    for (const sx of [-1, 1]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.14, beltY - 0.36, cabLen + 0.16), paintMat);
      door.position.set(sx * (wid * 0.44), 0.36 + (beltY - 0.36) * 0.5, cabMidZ);
      group.add(door);
    }

    // Dashboard, steering wheel & two sculpted front seats
    const dash = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.92, 0.28, 0.36), interiorMat);
    dash.position.set(0, beltY - 0.1, cabFrontZ - 0.16);
    group.add(dash);

    const steer = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.028, 6, 12), trimMat);
    steer.position.set(-wid * 0.22, beltY + 0.03, cabFrontZ - 0.34);
    steer.rotation.x = Math.PI * 0.22;
    group.add(steer);

    for (const sx of [-1, 1]) {
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.54, 0.14), seatMat);
      seatBack.position.set(sx * (wid * 0.22), beltY - 0.06, cabMidZ - 0.14);
      seatBack.rotation.x = -0.18;
      group.add(seatBack);
    }

    // Visible Seated Driver (left seat) + occasional Passenger (right seat)!
    const driverShirt = kind === 'police' ? 0x1e3a5f : kind === 'taxi' ? 0xd97706 : pickShirt();
    group.add(buildCabinOccupant(-wid * 0.22, beltY - 0.24, cabMidZ + 0.04, driverShirt, pickSkin(), true));
    if (rng() > 0.45) {
      group.add(buildCabinOccupant(wid * 0.22, beltY - 0.24, cabMidZ + 0.02, pickShirt(), pickSkin(), false));
    }

    // Roof panel + angled A/B/C pillars framing the real transparent glass!
    const roofLen = cabLen * 0.72;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.92, 0.1, roofLen), paintMat);
    roof.position.set(0, roofY, cabMidZ - 0.06);
    group.add(roof);

    const pillarH = roofY - beltY + 0.08;
    for (const sx of [-1, 1]) {
      // A-pillar (slanted windshield pillar)
      const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, pillarH * 1.16, 0.09), paintMat);
      aPillar.position.set(sx * (cabW * 0.43), beltY + pillarH * 0.48, cabFrontZ - 0.16);
      aPillar.rotation.x = -0.46;
      // B-pillar (center door pillar)
      const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, pillarH, 0.09), trimMat);
      bPillar.position.set(sx * (cabW * 0.44), beltY + pillarH * 0.5, cabMidZ - 0.04);
      // C-pillar (rear slanted pillar)
      const cPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, pillarH * 1.15, 0.12), paintMat);
      cPillar.position.set(sx * (cabW * 0.43), beltY + pillarH * 0.48, cabBackZ + 0.12);
      cPillar.rotation.x = 0.48;
      group.add(aPillar, bPillar, cPillar);
    }

    // Transparent angled Front Windshield, Rear Window, and Side Glass Panels!
    const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(cabW * 0.86, pillarH * 1.15), clearGlassMat);
    frontGlass.position.set(0, beltY + pillarH * 0.48, cabFrontZ - 0.16);
    frontGlass.rotation.x = -0.48;
    group.add(frontGlass);

    const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(cabW * 0.84, pillarH * 1.14), clearGlassMat);
    rearGlass.position.set(0, beltY + pillarH * 0.48, cabBackZ + 0.12);
    rearGlass.rotation.set(0.5, Math.PI, 0);
    group.add(rearGlass);

    for (const sx of [-1, 1]) {
      const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(cabLen * 0.78, pillarH * 0.94), clearGlassMat);
      sideGlass.position.set(sx * (cabW * 0.45), beltY + pillarH * 0.48, cabMidZ - 0.04);
      sideGlass.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(sideGlass);
    }
  }

  // Front & Rear Bumpers + Spoiler on Sports Coupe
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.98, 0.24, len + 0.08), trimMat);
  bumper.position.set(0, 0.42, 0);
  group.add(bumper);

  if (isSports) {
    const spoiler = new THREE.Mesh(
      new THREE.BoxGeometry(wid * (isHyper ? 1.04 : 0.94), isHyper ? 0.1 : 0.08, isHyper ? 0.44 : 0.32),
      trimMat,
    );
    spoiler.position.set(0, isHyper ? 1.24 : 1.06, -len * 0.44);
    group.add(spoiler);
    if (isHyper) {
      for (const sx of [-wid * 0.36, wid * 0.36]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.18), trimMat);
        strut.position.set(sx, 1.05, -len * 0.44);
        group.add(strut);
      }
      const neonDiff = new THREE.Mesh(
        new THREE.BoxGeometry(wid * 0.72, 0.08, 0.12),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
      );
      neonDiff.position.set(0, 0.38, -len * 0.51);
      group.add(neonDiff);
    }
  }

  // Distinct upper box bodies for Ambulance, SWAT Armored Van, and Pickup Truck Bed/Rollbar!
  if (isBoxVan) {
    const cargoMat = new THREE.MeshStandardMaterial({
      color: kind === 'ambulance' ? 0xf8fafc : 0x181c26,
      roughness: kind === 'ambulance' ? 0.3 : 0.58,
      metalness: kind === 'swat' ? 0.65 : 0.25,
    });
    const rearBox = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.98, 1.48, len * 0.54), cargoMat);
    rearBox.position.set(0, 1.62, -len * 0.2);
    group.add(rearBox);
    if (kind === 'ambulance') {
      const redMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.35 });
      const stripeL = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.01, 0.22, len * 0.52), redMat);
      stripeL.position.set(0, 1.42, -len * 0.2);
      const crossV = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.02, 0.62, 0.2), redMat);
      crossV.position.set(0, 1.88, -len * 0.2);
      const crossH = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.02, 0.2, 0.62), redMat);
      crossH.position.set(0, 1.88, -len * 0.2);
      group.add(stripeL, crossV, crossH);
    } else {
      // SWAT armored plow bumper
      const plow = new THREE.Mesh(new THREE.BoxGeometry(wid * 1.04, 0.54, 0.36), trimMat);
      plow.position.set(0, 0.6, len * 0.52);
      group.add(plow);
    }
  } else if (isPickup) {
    // Open utility truck cargo walls + chrome rollbar
    for (const sx of [-1, 1]) {
      const bedWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.48, len * 0.38), paintMat);
      bedWall.position.set(sx * (wid * 0.44), 1.15, -len * 0.3);
      group.add(bedWall);
    }
    const rollBar = new THREE.Mesh(new THREE.TorusGeometry(wid * 0.42, 0.06, 6, 12, Math.PI), rimMat);
    rollBar.position.set(0, 1.38, -len * 0.14);
    group.add(rollBar);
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

  let sirenBar: THREE.Mesh | undefined;
  if (kind === 'police' || kind === 'ambulance' || kind === 'swat') {
    const barMat = new THREE.MeshStandardMaterial({
      color: kind === 'ambulance' ? 0xff2b57 : 0x38bdf8,
      emissive: kind === 'ambulance' ? 0xe11d48 : 0x2563eb,
      emissiveIntensity: 3.0,
    });
    sirenBar = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.18, 0.3), barMat);
    sirenBar.position.set(0, isBoxVan ? 2.42 : 1.62, isBoxVan ? 0.65 : -0.15);
    group.add(sirenBar);
  } else if (kind === 'taxi') {
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.18, 0.26),
      new THREE.MeshBasicMaterial({ color: 0xffe45e }),
    );
    sign.position.set(0, 1.62, -0.1);
    group.add(sign);
  }

  // GTA Vice City 3D Hood Fire Emitter (toggled visible during 4-second burn countdown!)
  const fireGroup = new THREE.Group();
  fireGroup.position.set(0, isBus ? 1.55 : 1.08, len * 0.3);
  fireGroup.visible = false;
  const outerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.62, 1.65, 7),
    new THREE.MeshBasicMaterial({
      color: 0xff5a1f,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  outerFlame.position.y = 0.72;
  const innerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.35, 1.15, 6),
    new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  innerFlame.position.y = 0.52;
  fireGroup.add(outerFlame, innerFlame);
  group.add(fireGroup);

  const wheelR = isBus ? 0.48 : isPickup || isBoxVan ? 0.42 : 0.36;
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

  // Merge all rigid opaque parts of this vehicle by material (paint, trim,
  // seats, occupants, lights...) into one draw call each. Wheels (animated),
  // fire emitters and siren bars stay separate dynamic objects.
  {
    const excluded = new Set<THREE.Object3D>([fireGroup, ...wheels]);
    if (sirenBar) excluded.add(sirenBar);
    batchVehicleStaticParts(group, excluded);
  }

  return { group, wheels, sirenBar, fireGroup };
}

function buildHelicopterMesh(isSoftwareGl: boolean): { group: THREE.Group; mainRotor: THREE.Group; tailRotor: THREE.Mesh } {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x1d2536, roughness: 0.35, metalness: 0.72 });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x67e8f9,
    roughness: 0.1,
    metalness: 0.45,
    transparent: true,
    opacity: 0.38,
  });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xff3b5c, emissive: 0xff1e4d, emissiveIntensity: 1.6 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 2.4, 8, 12), hullMat);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.0, 1.0, 0.88);
  body.castShadow = !isSoftwareGl;
  group.add(body);

  // Visible pilot seated behind transparent helicopter canopy!
  group.add(buildCabinOccupant(0, -0.05, 0.95, 0x1e293b, 0xe8c4ad, true));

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

  for (const sx of [-1.05, 1.05]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4.2, 6), hullMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(sx, -1.25, 0.2);
    group.add(skid);
  }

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

  const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.35, 0.16), hullMat);
  tailRotor.position.set(0.28, 0.75, -5.75);
  group.add(tailRotor);

  return { group, mainRotor, tailRotor };
}

/**
 * Ground-flush articulated pedestrian with exact foot contact at Y = 0.00 (ZERO floating!),
 * articulated knees, expressive torso/head, smartphone for snitching at 2+ stars,
 * and cheering/watching/fleeing animations.
 */
// Shared pooled pedestrian geometries & materials (saves ~2,400 geometries & ~770 materials!)
const PED_SHARED = (() => {
  const jacketMats = [0xc94f4f, 0x3b78b8, 0xd49b3b, 0x3b8f6e, 0x8e56b5, 0xd8d2c7].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.78 }),
  );
  const pantsMats = [0x3b4d6b, 0x5c4f44, 0x4b5563, 0x374c5c, 0x6b5c4d].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.84 }),
  );
  const skinMats = [0xe8c4ad, 0xc7926f, 0x8d5b3e, 0xf1d3be].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.65 }),
  );
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1e2028, roughness: 0.7 });
  const hairMats = [0x261d19, 0x5a3e28].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.75 }),
  );
  const phoneMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  return {
    jacketMats,
    pantsMats,
    skinMats,
    shoeMat,
    hairMats,
    phoneMat,
    shadowGeo: new THREE.PlaneGeometry(0.72, 0.72),
    torsoGeo: new THREE.CapsuleGeometry(0.155, 0.34, 4, 8),
    headGeo: new THREE.SphereGeometry(0.125, 8, 8),
    hairGeo: new THREE.SphereGeometry(0.132, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
    armGeo: new THREE.CapsuleGeometry(0.05, 0.38, 3, 6),
    handGeo: new THREE.SphereGeometry(0.048, 5, 5),
    phoneGeo: new THREE.BoxGeometry(0.06, 0.13, 0.02),
    thighGeo: new THREE.CylinderGeometry(0.068, 0.058, 0.4, 6),
    shinGeo: new THREE.CylinderGeometry(0.056, 0.046, 0.36, 6),
    shoeGeo: new THREE.BoxGeometry(0.1, 0.08, 0.21),
  };
})();

let pedShadowMatCache: THREE.MeshBasicMaterial | null = null;

function buildPedestrian(rng: () => number, shadowTex: THREE.CanvasTexture): PedestrianUnit {
  const group = new THREE.Group();
  const jacketMat = PED_SHARED.jacketMats[Math.floor(rng() * PED_SHARED.jacketMats.length)];
  const pantsMat = PED_SHARED.pantsMats[Math.floor(rng() * PED_SHARED.pantsMats.length)];
  const skinMat = PED_SHARED.skinMats[Math.floor(rng() * PED_SHARED.skinMats.length)];
  const shoeMat = PED_SHARED.shoeMat;
  const hairMat = PED_SHARED.hairMats[rng() > 0.5 ? 0 : 1];

  if (!pedShadowMatCache) {
    pedShadowMatCache = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
  }

  // Ground contact shadow right under feet so NPCs are visually grounded on pavement
  const shadow = new THREE.Mesh(PED_SHARED.shadowGeo, pedShadowMatCache);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  group.add(shadow);

  // Pelvis / Torso container at Y = 0.84 (exact leg length = 0.40 thigh + 0.36 shin + 0.08 shoe = 0.84 -> feet at Y = 0.00!)
  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.84;
  group.add(torsoGroup);

  const torso = new THREE.Mesh(PED_SHARED.torsoGeo, jacketMat);
  torso.position.y = 0.31;
  torsoGroup.add(torso);

  const headGroup = new THREE.Group();
  headGroup.position.y = 0.66;
  torsoGroup.add(headGroup);

  const head = new THREE.Mesh(PED_SHARED.headGeo, skinMat);
  head.position.y = 0.08;
  headGroup.add(head);

  const hair = new THREE.Mesh(PED_SHARED.hairGeo, hairMat);
  hair.position.y = 0.1;
  headGroup.add(hair);

  // Articulated Arms pivoted on torso shoulders
  const makeArm = (x: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(x, 0.52, 0);
    const armMesh = new THREE.Mesh(PED_SHARED.armGeo, jacketMat);
    armMesh.position.y = -0.22;
    const hand = new THREE.Mesh(PED_SHARED.handGeo, skinMat);
    hand.position.y = -0.44;
    shoulder.add(armMesh, hand);
    torsoGroup.add(shoulder);
    return shoulder;
  };

  const leftArm = makeArm(-0.21);
  const rightArm = makeArm(0.21);

  // Glowing smartphone held in right hand when snitching to cops at 2+ stars!
  const phoneMesh = new THREE.Mesh(PED_SHARED.phoneGeo, PED_SHARED.phoneMat);
  phoneMesh.position.set(0, -0.45, 0.05);
  phoneMesh.visible = false;
  rightArm.add(phoneMesh);

  // Articulated 2-joint Legs (Hip -> Thigh -> Knee -> Shin -> Shoe flush at Y = 0.00!)
  const makeLeg = (x: number) => {
    const hip = new THREE.Group();
    hip.position.set(x, 0.84, 0);
    const thigh = new THREE.Mesh(PED_SHARED.thighGeo, pantsMat);
    thigh.position.y = -0.2;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.4, 0);
    const shin = new THREE.Mesh(PED_SHARED.shinGeo, pantsMat);
    shin.position.y = -0.18;
    const shoe = new THREE.Mesh(PED_SHARED.shoeGeo, shoeMat);
    shoe.position.set(0, -0.4, 0.045);
    knee.add(shin, shoe);
    hip.add(knee);
    group.add(hip);
    return { hip, knee };
  };

  const lLeg = makeLeg(-0.095);
  const rLeg = makeLeg(0.095);

  const umbrella = new THREE.Mesh(
    new THREE.ConeGeometry(0.58, 0.24, 10),
    PED_SHARED.jacketMats[Math.floor(rng() * PED_SHARED.jacketMats.length)],
  );
  umbrella.position.set(0.16, 1.98, 0.05);
  umbrella.visible = false;
  group.add(umbrella);

  // Contextual status icon: emerald-gold cheer star (0 stars), sky-blue snitch phone call (2+ stars), coral panic (flee)
  const statusMarker = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.13, 0),
    new THREE.MeshBasicMaterial({ color: 0xff4d6d }),
  );
  statusMarker.scale.set(0.65, 1.4, 0.65);
  statusMarker.position.set(0, 2.04, 0);
  statusMarker.visible = false;
  group.add(statusMarker);

  return {
    group,
    torsoGroup,
    headGroup,
    leftLeg: lLeg.hip,
    rightLeg: rLeg.hip,
    leftKnee: lLeg.knee,
    rightKnee: rLeg.knee,
    leftArm,
    rightArm,
    phoneMesh,
    umbrella,
    statusMarker,
    aiState: 'stroll',
    spawnX: 0,
    spawnZ: 0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    walkPhase: rng() * Math.PI * 2,
    baseSpeed: 1.7 + rng() * 0.85,
    fleeTimer: 0,
    knockedDown: 0,
    deadTimer: 0,
    snitchTimer: 0,
    canSnitch: rng() < 0.28,
    hasSnitched: false,
    consumed: false,
    jacketColor: jacketMat.color.getHex(),
    groupId: -1,
    groupSlot: 0,
    cameraPulse: 0,
  };
}

/**
 * Soft radial white glow with crisp four-point sparkle streaks, used by the starstruck
 * photographers' camera flashes. Generated once and shared by the whole pooled sprite set.
 */
function makeCameraFlashTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(48, 48, 2, 48, 48, 46);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.22, 'rgba(255,255,246,0.95)');
    grad.addColorStop(0.52, 'rgba(214,236,255,0.42)');
    grad.addColorStop(1, 'rgba(180,220,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 96, 96);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(48, 6);
    ctx.lineTo(48, 90);
    ctx.moveTo(6, 48);
    ctx.lineTo(90, 48);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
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

  // Earth-gate: when false (space / alien planet) this world never simulates or respawns anything.
  let earthActive = true;

  // Apply procedural woven fabric texture to all citizen clothing so NPCs never look flat/plastic!
  for (const jm of PED_SHARED.jacketMats) {
    jm.map = textures.citizenFabricMap;
    jm.needsUpdate = true;
  }
  for (const pm of PED_SHARED.pantsMats) {
    pm.map = textures.citizenFabricMap;
    pm.needsUpdate = true;
  }

  // =========================================================================
  // 1. DENSE TRAFFIC ACROSS ALL 5 DISTRICTS + ALL 4 BRIDGES + CURB-PARKED CARS
  // =========================================================================
  const vehicleLanes: Array<{ axis: 'x' | 'z'; laneCoord: number; min: number; max: number; dir: 1 | -1; count: number }> = [
    // East-West Artery: Verdant Hills <-> West Bridge <-> Apex Core <-> East Bridge <-> Solaris Strip
    { axis: 'x', laneCoord: 5.2, min: -610, max: 590, dir: 1, count: 16 },
    { axis: 'x', laneCoord: -5.2, min: -610, max: 590, dir: -1, count: 16 },
    // North-South Artery: Lantern Ward <-> North Bridge <-> Apex Core <-> South Bridge <-> Ironport Docks!
    { axis: 'z', laneCoord: 4.8, min: -585, max: 550, dir: 1, count: 16 },
    { axis: 'z', laneCoord: -4.8, min: -585, max: 550, dir: -1, count: 16 },
    // Apex Core Cross Avenues
    { axis: 'z', laneCoord: 125.2, min: -220, max: 220, dir: 1, count: 5 },
    { axis: 'z', laneCoord: -114.8, min: -220, max: 220, dir: -1, count: 5 },
    // Solaris Strip Ocean Drive & Resort Boulevard (both directions!)
    { axis: 'z', laneCoord: 560, min: -195, max: 195, dir: 1, count: 6 },
    { axis: 'z', laneCoord: 420, min: -195, max: 195, dir: -1, count: 6 },
    // Verdant Hills Local Avenues (makes western suburb bustling!)
    { axis: 'z', laneCoord: -424, min: -185, max: 185, dir: 1, count: 6 },
    { axis: 'z', laneCoord: -556, min: -185, max: 185, dir: -1, count: 6 },
    // Ironport Docks Cargo Corridors!
    { axis: 'x', laneCoord: 434, min: -195, max: 195, dir: 1, count: 6 },
    { axis: 'x', laneCoord: 541, min: -195, max: 195, dir: -1, count: 6 },
    // Lantern Ward Shopping Avenues
    { axis: 'x', laneCoord: -480.8, min: -165, max: 165, dir: 1, count: 6 },
    { axis: 'x', laneCoord: -489.2, min: -165, max: 165, dir: -1, count: 6 },
  ];

  const carPalette = [0xc93b4b, 0x2a669e, 0xd8dce6, 0x262936, 0x16a39a, 0xd97706, 0x8b5cf6, 0xec4899, 0x22c55e];
  const kindCycle: TrafficVehicle['kind'][] = [
    'sedan',
    'taxi',
    'sports',
    'pickup',
    'police',
    'hypercar',
    'ambulance',
    'sedan',
    'swat',
    'bus',
  ];

  let vId = 0;
  for (const lane of vehicleLanes) {
    for (let i = 0; i < lane.count; i++) {
      const kind = kindCycle[vId % kindCycle.length];
      const color =
        kind === 'taxi'
          ? 0xf4bd22
          : kind === 'police'
            ? 0x1e293b
            : kind === 'ambulance'
              ? 0xf8fafc
              : kind === 'swat'
                ? 0x181c26
                : kind === 'bus'
                  ? 0x2d6aa6
                  : kind === 'hypercar'
                    ? [0xff2b57, 0x38bdf8, 0xc084fc, 0xfbbf24][vId % 4]
                    : carPalette[vId % carPalette.length];

      const { group, wheels, sirenBar, fireGroup } = buildSculptedVehicleMesh(
        kind,
        color,
        textures.contactShadowTex,
        isSoftwareGl,
        rng,
        textures.vehicleBodyMap,
      );
      const t = (i + 0.5) / lane.count;
      const along = lane.min + t * (lane.max - lane.min);
      const x = lane.axis === 'x' ? along : lane.laneCoord;
      const z = lane.axis === 'z' ? along : lane.laneCoord;
      const surf = getRoadSurface(x, z);

      group.position.set(x, surf.y, z);
      root.add(group);

      const baseSpeed =
        kind === 'hypercar'
          ? 24
          : kind === 'sports'
            ? 18
            : kind === 'bus' || kind === 'swat'
              ? 11
              : kind === 'police' || kind === 'ambulance'
                ? 17
                : 14;
      const maxHp =
        kind === 'swat'
          ? 420
          : kind === 'bus'
            ? 360
            : kind === 'ambulance' || kind === 'pickup'
              ? 260
              : kind === 'police'
                ? 240
                : kind === 'hypercar' || kind === 'sports'
                  ? 165
                  : 185;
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
        spawnX: x,
        spawnZ: z,
        hp: maxHp,
        maxHp,
        burning: false,
        burnTimer: 0,
        destroyed: false,
        despawnTimer: 0,
        thrown: false,
        hijacked: false,
        parked: false,
        sirenBar,
        fireGroup,
        wheels,
        lodColor: color,
      });
    }
  }

  // Curb-Parked Cars across Apex Core & Lantern Ward
  const parkedCoords: Array<[number, number, 1 | -1]> = [
    [-9.5, 96, 1], [9.5, 94, -1], [-9.5, 62, 1], [9.5, 58, -1],
    [-9.5, 36, 1], [9.5, 32, -1], [-9.5, -34, 1], [9.5, -38, -1],
    [-9.5, -66, 1], [9.5, -72, -1], [-9.5, -96, 1], [9.5, -148, -1],
    [-9.5, 146, 1], [9.5, 148, -1], [-58, -476, 1], [34, -494, -1],
    [-124, -476, 1], [116, -494, -1],
  ];
  parkedCoords.forEach(([px, pz, dir], idx) => {
    const kind: TrafficVehicle['kind'] =
      idx % 5 === 0 ? 'hypercar' : idx % 4 === 0 ? 'taxi' : idx % 3 === 0 ? 'pickup' : 'sedan';
    const color =
      kind === 'taxi'
        ? 0xf4bd22
        : kind === 'hypercar'
          ? 0xff2b57
          : carPalette[(idx + 2) % carPalette.length];
    const { group, wheels, sirenBar, fireGroup } = buildSculptedVehicleMesh(
      kind,
      color,
      textures.contactShadowTex,
      isSoftwareGl,
      rng,
      textures.vehicleBodyMap,
    );
    const yaw = pz < -350 ? (dir === 1 ? Math.PI / 2 : -Math.PI / 2) : dir === 1 ? 0 : Math.PI;
    group.position.set(px, 0.02, pz);
    group.rotation.y = yaw;
    root.add(group);
    const maxHp = kind === 'pickup' ? 240 : kind === 'hypercar' ? 165 : 185;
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
      axis: pz < -350 ? 'x' : 'z',
      dir,
      laneCoord: pz < -350 ? pz : px,
      minLimit: -220,
      maxLimit: 220,
      spawnX: px,
      spawnZ: pz,
      hp: maxHp,
      maxHp,
      burning: false,
      burnTimer: 0,
      destroyed: false,
      despawnTimer: 0,
      thrown: false,
      hijacked: false,
      parked: true,
      sirenBar,
      fireGroup,
      wheels,
      lodColor: color,
    });
  });

  // Pre-allocated Police Interceptor Units for Wanted Heat chases & cop disembarking
  for (let ip = 0; ip < 3; ip++) {
    const { group, wheels, sirenBar, fireGroup } = buildSculptedVehicleMesh(
      'police',
      0x1e293b,
      textures.contactShadowTex,
      isSoftwareGl,
      rng,
      textures.vehicleBodyMap,
    );
    group.visible = false;
    root.add(group);
    vehicles.push({
      id: `interceptor_${ip}`,
      kind: 'police',
      group,
      x: 0,
      y: -200,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      speed: 0,
      baseSpeed: 24,
      axis: 'z',
      dir: 1,
      laneCoord: 0,
      minLimit: -620,
      maxLimit: 620,
      spawnX: 0,
      spawnZ: 0,
      hp: 260,
      maxHp: 260,
      burning: false,
      burnTimer: 0,
      destroyed: false,
      despawnTimer: 0,
      thrown: false,
      hijacked: false,
      parked: true,
      sirenBar,
      fireGroup,
      wheels,
      lodColor: 0x1e293b,
      isInterceptor: true,
      standby: true,
      disembarked: false,
    });
  }

  // =========================================================================
  // 2. PATROLLING HIJACKABLE HELICOPTERS OVER DISTRICTS (INCLUDING OLD TOWN!)
  // =========================================================================
  const heliOrbits = [
    { cx: 0, cz: -40, r: 95, y: 58 },
    { cx: 485, cz: 0, r: 85, y: 52 },
    { cx: 0, cz: 470, r: 95, y: 56 },
    { cx: 20, cz: -505, r: 90, y: 54 },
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
      orbitBaseY: o.y,
      hp: 320,
      maxHp: 320,
      destroyed: false,
      respawnTimer: 0,
      hijacked: false,
    });
  });

  // =========================================================================
  // 3. DENSE BUSTLING PEDESTRIAN CROWDS ACROSS ALL 5 DISTRICTS
  // =========================================================================
  const pedSpawns: Array<[number, number, number]> = [];
  for (let i = 0; i < 34; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (12.6 + (i % 5) * 1.45);
    const z = 24 + i * 2.75;
    pedSpawns.push([x, z, rng() > 0.5 ? 0 : Math.PI]);
  }
  for (let i = 0; i < 40; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (13.0 + (i % 4) * 1.4);
    const z = -195 + ((i * 9.5) % 390);
    if (z > 20 && z < 118) continue;
    pedSpawns.push([x, z, rng() > 0.5 ? 0 : Math.PI]);
  }
  for (let i = 0; i < 20; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = -180 + i * 18;
    if (Math.abs(x) < 16) continue;
    pedSpawns.push([x, side * (13.2 + (i % 3) * 1.3), rng() > 0.5 ? Math.PI / 2 : -Math.PI / 2]);
  }
  // Solaris Strip bustling boardwalk & resort crowds
  for (let i = 0; i < 28; i++) {
    const laneX = i % 2 === 0 ? 568 + (i % 3) * 2.1 : 402 - (i % 3) * 1.8;
    pedSpawns.push([laneX, -180 + i * 13.5, rng() > 0.5 ? 0 : Math.PI]);
  }
  // Verdant Hills active neighborhood pedestrians along both avenues & sidewalks
  for (let i = 0; i < 28; i++) {
    const laneX = i % 2 === 0 ? -434 - (i % 2) * 2.5 : -547 + (i % 2) * 2.5;
    pedSpawns.push([laneX, -175 + i * 13, rng() > 0.5 ? 0 : Math.PI]);
  }
  // Ironport Docks port workers & terminal crowds
  for (let i = 0; i < 24; i++) {
    const laneZ = i % 2 === 0 ? 417 : 558;
    pedSpawns.push([-170 + i * 14.5, laneZ, rng() > 0.5 ? Math.PI / 2 : -Math.PI / 2]);
  }
  // Lantern Ward Arcades & Sanctuary Plaza Citizens!
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -474.5 : -495.5;
    const x = -155 + i * 13.5;
    pedSpawns.push([x, side, rng() > 0.5 ? Math.PI / 2 : -Math.PI / 2]);
  }
  for (let i = 0; i < 12; i++) {
    pedSpawns.push([32 + (i % 5) * 9, -514 - Math.floor(i / 5) * 14, rng() * Math.PI * 2]);
  }

  for (const [px, pz, pyaw] of pedSpawns) {
    const ped = buildPedestrian(rng, textures.contactShadowTex);
    const surf = getRoadSurface(px, pz);
    const py = surf.onLand ? surf.y : 0;
    ped.spawnX = px;
    ped.spawnZ = pz;
    ped.x = px;
    ped.y = py;
    ped.z = pz;
    ped.yaw = pyaw;
    ped.group.position.set(px, py, pz);
    ped.group.rotation.y = pyaw;
    root.add(ped.group);
    pedestrians.push(ped);
  }

  // =========================================================================
  // 3A. STARSTRUCK CROWD GROUPS (photo / hail / panic / walk) + CAMERA FLASHES
  //     Everything below is pooled & pre-allocated: zero per-frame allocation.
  // =========================================================================
  const MAX_CROWD_GROUPS = 14;
  const MAX_GROUP_MEMBERS = 4;
  const GROUP_FORM_MIN_DIST_SQ = 6.5 * 6.5;
  const GROUP_FORM_MAX_DIST_SQ = 21 * 21;
  const GROUP_RECRUIT_RADIUS_SQ = 8.5 * 8.5;
  const GROUP_DISBAND_RADIUS_SQ = 42 * 42;
  const GROUP_MAX_AGE = 34;

  const crowdGroups: CrowdGroup[] = [];
  for (let gi = 0; gi < MAX_CROWD_GROUPS; gi++) {
    crowdGroups.push({
      id: gi,
      active: false,
      activity: 'walk',
      leader: -1,
      members: [-1, -1, -1, -1],
      slotX: [0, 0, 0, 0],
      slotZ: [0, 0, 0, 0],
      memberCount: 0,
      anchorX: 0,
      anchorZ: 0,
      age: 0,
      flashTimer: 0,
      flashCursor: 0,
      panicTimer: 0,
    });
  }

  // Pooled camera-flash sprites (brief white pops near photographers' hands / faces)
  const cameraFlashTex = makeCameraFlashTexture();
  const FLASH_POOL_SIZE = 12;
  interface CameraFlashSlot {
    sprite: THREE.Sprite;
    mat: THREE.SpriteMaterial;
    age: number;
    life: number;
    baseScale: number;
    active: boolean;
  }
  const cameraFlashes: CameraFlashSlot[] = [];
  for (let fi = 0; fi < FLASH_POOL_SIZE; fi++) {
    const mat = new THREE.SpriteMaterial({
      map: cameraFlashTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.frustumCulled = false;
    root.add(sprite);
    cameraFlashes.push({ sprite, mat, age: 0, life: 0.2, baseScale: 1, active: false });
  }
  let cameraFlashCursor = 0;

  const emitCameraFlash = (x: number, y: number, z: number, scale: number) => {
    const slot = cameraFlashes[cameraFlashCursor];
    cameraFlashCursor = (cameraFlashCursor + 1) % FLASH_POOL_SIZE;
    slot.active = true;
    slot.age = 0;
    slot.life = 0.14 + Math.random() * 0.09;
    slot.baseScale = scale;
    slot.mat.opacity = 1;
    slot.sprite.position.set(x, y, z);
    slot.sprite.scale.setScalar(scale);
    slot.sprite.visible = true;
  };

  const releaseCrowdGroup = (g: CrowdGroup) => {
    for (let i = 0; i < g.memberCount; i++) {
      const pi = g.members[i];
      if (pi < 0 || pi >= pedestrians.length) continue;
      const p = pedestrians[pi];
      if (p.groupId !== g.id) continue;
      p.groupId = -1;
      p.groupSlot = 0;
      p.cameraPulse = 0;
      p.phoneMesh.visible = false;
    }
    g.active = false;
    g.activity = 'walk';
    g.leader = -1;
    g.memberCount = 0;
    g.flashTimer = 0;
    g.flashCursor = 0;
    g.panicTimer = 0;
  };

  const panicCrowdGroup = (g: CrowdGroup, fleeSec: number) => {
    if (g.activity === 'panic') return;
    g.activity = 'panic';
    g.panicTimer = Math.max(4.5, fleeSec);
    for (let i = 0; i < g.memberCount; i++) {
      const pi = g.members[i];
      if (pi < 0 || pi >= pedestrians.length) continue;
      const p = pedestrians[pi];
      if (p.groupId !== g.id || p.aiState === 'dead' || p.knockedDown > 0) continue;
      p.fleeTimer = Math.max(p.fleeTimer, g.panicTimer);
      p.cameraPulse = 0;
      p.phoneMesh.visible = false;
      if (p.aiState !== 'snitch_call') p.aiState = 'panic_flee';
    }
  };

  let crowdGroupFormCooldown = 2.2;
  let crowdGroupRngCursor = 0;

  /**
   * Occasionally forms one social cluster of 2-4 citizens instead of having every single
   * pedestrian react independently. Only ever runs in the Earth/city context at 0 stars.
   */
  const tryFormCrowdGroup = (playerX: number, playerZ: number, notoriety: number) => {
    if (!earthActive || notoriety > 0) return;
    const pool = Math.min(activePedLimit, pedestrians.length);
    if (pool < 2) return;
    let g: CrowdGroup | null = null;
    for (let gi = 0; gi < crowdGroups.length; gi++) {
      if (!crowdGroups[gi].active) {
        g = crowdGroups[gi];
        break;
      }
    }
    if (!g) return;

    let leader = -1;
    for (let attempt = 0; attempt < pool; attempt++) {
      const idx = (crowdGroupRngCursor + attempt) % pool;
      const p = pedestrians[idx];
      if (p.groupId >= 0 || p.consumed || p.deadTimer > 0 || p.knockedDown > 0) continue;
      if (p.aiState === 'dead' || p.aiState === 'knockdown' || p.aiState === 'panic_flee' || p.aiState === 'snitch_call') continue;
      const dx = p.x - playerX;
      const dz = p.z - playerZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < GROUP_FORM_MIN_DIST_SQ || dSq > GROUP_FORM_MAX_DIST_SQ) continue;
      leader = idx;
      break;
    }
    if (leader < 0) return;
    crowdGroupRngCursor = (leader + 1) % pool;

    const lead = pedestrians[leader];
    g.active = true;
    g.activity = 'walk';
    g.leader = leader;
    g.age = 0;
    g.anchorX = lead.x;
    g.anchorZ = lead.z;
    g.memberCount = 1;
    g.flashCursor = 0;
    g.panicTimer = 0;
    g.members[0] = leader;
    g.slotX[0] = 0;
    g.slotZ[0] = 0;
    lead.groupId = g.id;
    lead.groupSlot = 0;

    const wantTotal = 2 + Math.floor(Math.random() * 3); // 2..4 people
    for (let scan = 0; scan < pedestrians.length && g.memberCount < wantTotal; scan++) {
      const idx = (leader + 1 + scan) % pedestrians.length;
      if (idx === leader || idx >= pool) continue;
      const q = pedestrians[idx];
      if (q.groupId >= 0 || q.consumed || q.deadTimer > 0 || q.knockedDown > 0) continue;
      if (q.aiState === 'dead' || q.aiState === 'knockdown' || q.aiState === 'panic_flee' || q.aiState === 'snitch_call') continue;
      const qdx = q.x - lead.x;
      const qdz = q.z - lead.z;
      if (qdx * qdx + qdz * qdz > GROUP_RECRUIT_RADIUS_SQ) continue;
      // Keep every member inside the HD pedestrian ring so clusters truly move as one.
      const qpx = q.x - playerX;
      const qpz = q.z - playerZ;
      if (qpx * qpx + qpz * qpz > GROUP_FORM_MAX_DIST_SQ) continue;
      const slot = g.memberCount;
      const ang = (slot / MAX_GROUP_MEMBERS) * Math.PI * 2 + Math.random() * 0.6;
      const rad = 1.4 + Math.random() * 1.2;
      g.members[slot] = idx;
      g.slotX[slot] = Math.cos(ang) * rad;
      g.slotZ[slot] = Math.sin(ang) * rad;
      g.memberCount = slot + 1;
      q.groupId = g.id;
      q.groupSlot = slot;
    }

    if (g.memberCount < 2) {
      releaseCrowdGroup(g);
      return;
    }

    const roll = Math.random();
    g.activity = roll < 0.62 ? 'photo' : roll < 0.92 ? 'hail' : 'walk';
    g.flashTimer = 0.4 + Math.random() * 0.9;
  };

  /**
   * Advances group state, staggered camera flashes and notoriety-driven panic conversion.
   * O(groupCount) per frame with no allocations inside the loop.
   */
  const updateCrowdGroups = (dt: number, playerX: number, playerZ: number, notoriety: number) => {
    if (!earthActive) return;
    if (notoriety > 0) {
      for (let gi = 0; gi < crowdGroups.length; gi++) {
        const g = crowdGroups[gi];
        if (g.active && g.activity !== 'panic') panicCrowdGroup(g, 7.5 + Math.random() * 2);
      }
    }
    crowdGroupFormCooldown -= dt;
    if (crowdGroupFormCooldown <= 0) {
      crowdGroupFormCooldown = 1.15 + Math.random() * 1.35;
      tryFormCrowdGroup(playerX, playerZ, notoriety);
    }
    for (let gi = 0; gi < crowdGroups.length; gi++) {
      const g = crowdGroups[gi];
      if (!g.active) continue;
      g.age += dt;
      const lead = g.leader >= 0 && g.leader < pedestrians.length ? pedestrians[g.leader] : null;
      if (
        !lead ||
        lead.groupId !== g.id ||
        lead.consumed ||
        lead.deadTimer > 0 ||
        lead.aiState === 'dead' ||
        lead.aiState === 'knockdown'
      ) {
        releaseCrowdGroup(g);
        continue;
      }
      if (g.activity === 'panic') {
        g.panicTimer -= dt;
        g.anchorX = lead.x;
        g.anchorZ = lead.z;
        if (g.panicTimer <= 0) releaseCrowdGroup(g);
        continue;
      }
      if (g.activity === 'walk') {
        g.anchorX = lead.x;
        g.anchorZ = lead.z;
      }
      const adx = playerX - g.anchorX;
      const adz = playerZ - g.anchorZ;
      if (adx * adx + adz * adz > GROUP_DISBAND_RADIUS_SQ || g.age > GROUP_MAX_AGE) {
        releaseCrowdGroup(g);
        continue;
      }
      if (g.activity !== 'photo') continue;

      g.flashTimer -= dt;
      if (g.flashTimer > 0) continue;
      // Staggered: exactly one photographer fires per interval, never a synchronized barrage.
      g.flashTimer = 0.5 + Math.random() * 1.2;
      for (let tries = 0; tries < g.memberCount; tries++) {
        const slot = g.flashCursor % g.memberCount;
        g.flashCursor = (g.flashCursor + 1) % g.memberCount;
        const pi = g.members[slot];
        if (pi < 0 || pi >= pedestrians.length) continue;
        const shooter = pedestrians[pi];
        if (shooter.groupId !== g.id || shooter.consumed || shooter.aiState === 'dead') continue;
        const spx = shooter.x - playerX;
        const spz = shooter.z - playerZ;
        if (spx * spx + spz * spz > GROUP_DISBAND_RADIUS_SQ) continue;
        shooter.cameraPulse = 0.26;
        const fx = shooter.x + Math.sin(shooter.yaw) * 0.4;
        const fz = shooter.z + Math.cos(shooter.yaw) * 0.4;
        emitCameraFlash(fx, shooter.y + 1.54, fz, 0.75 + Math.random() * 0.55);
        spawnBurst(fx, shooter.y + 1.5, fz, 2, 0xffffff, 0.3, 0.4);
        break;
      }
    }
  };

  // =========================================================================
  // 3B. ROCKSTAR 2-TIER GPU-INSTANCED LOD FOR MID-DISTANCE TRAFFIC & CROWDS
  // =========================================================================
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const lodDummy = new THREE.Object3D();
  const lodColorTmp = new THREE.Color();

  const vehLodBodyGeo = new THREE.BoxGeometry(2.1, 0.82, 4.4);
  const vehLodCabinGeo = new THREE.BoxGeometry(1.78, 0.62, 2.2);
  const vehLodBodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.vehicleBodyMap,
    roughness: 0.36,
    metalness: 0.42,
  });
  const vehLodCabinMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.55 });
  const vehLodBodyInst = new THREE.InstancedMesh(vehLodBodyGeo, vehLodBodyMat, Math.max(1, vehicles.length));
  const vehLodCabinInst = new THREE.InstancedMesh(vehLodCabinGeo, vehLodCabinMat, Math.max(1, vehicles.length));
  vehLodBodyInst.frustumCulled = false;
  vehLodCabinInst.frustumCulled = false;
  vehLodBodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  vehLodCabinInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < vehicles.length; i++) {
    vehLodBodyInst.setMatrixAt(i, zeroMat);
    vehLodCabinInst.setMatrixAt(i, zeroMat);
    lodColorTmp.setHex(vehicles[i].lodColor);
    vehLodBodyInst.setColorAt(i, lodColorTmp);
  }
  if (vehLodBodyInst.instanceColor) vehLodBodyInst.instanceColor.needsUpdate = true;
  root.add(vehLodBodyInst, vehLodCabinInst);

  const pedLodBodyGeo = new THREE.BoxGeometry(0.42, 1.18, 0.26);
  const pedLodHeadGeo = new THREE.BoxGeometry(0.26, 0.28, 0.26);
  const pedLodBodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.citizenFabricMap,
    roughness: 0.78,
  });
  const pedLodHeadMat = new THREE.MeshStandardMaterial({ color: 0xdfb18b, roughness: 0.72 });
  const pedLodBodyInst = new THREE.InstancedMesh(pedLodBodyGeo, pedLodBodyMat, Math.max(1, pedestrians.length));
  const pedLodHeadInst = new THREE.InstancedMesh(pedLodHeadGeo, pedLodHeadMat, Math.max(1, pedestrians.length));
  pedLodBodyInst.frustumCulled = false;
  pedLodHeadInst.frustumCulled = false;
  pedLodBodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pedLodHeadInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < pedestrians.length; i++) {
    pedLodBodyInst.setMatrixAt(i, zeroMat);
    pedLodHeadInst.setMatrixAt(i, zeroMat);
    lodColorTmp.setHex(pedestrians[i].jacketColor);
    pedLodBodyInst.setColorAt(i, lodColorTmp);
  }
  if (pedLodBodyInst.instanceColor) pedLodBodyInst.instanceColor.needsUpdate = true;
  root.add(pedLodBodyInst, pedLodHeadInst);

  // =========================================================================
  // 4. HIGH-CRAFT POOLED SPARKS & DEBRIS + SHOCKWAVE RINGS
  // =========================================================================
  const MAX_PARTICLES = 460;
  let particleScaleMult = 1.0;
  // Sleek diamond/shard geometry for crisper, cooler spark & glass bursts
  const pGeo = new THREE.OctahedronGeometry(0.24, 0);
  const pMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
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
  pInst.instanceMatrix.needsUpdate = true;
  if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;
  let pCursor = 0;

  const shockGeo = new THREE.RingGeometry(0.7, 1.0, 32);
  shockGeo.rotateX(-Math.PI / 2);
  const shockwaves: Array<{ mesh: THREE.Mesh; age: number; life: number; maxR: number }> = [];
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(
      shockGeo,
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.visible = false;
    root.add(m);
    shockwaves.push({ mesh: m, age: 0, life: 0.5, maxR: 12 });
  }
  let swCursor = 0;

  const spawnBurst: LivingWorld['spawnBurst'] = (
    x, y, z, count, colorHex, speedScale = 1, sizeScale = 1,
  ) => {
    const scaledCount = Math.max(1, Math.round(count * particleScaleMult));
    for (let i = 0; i < scaledCount; i++) {
      const slot = particles[pCursor];
      const idx = pCursor;
      pCursor = (pCursor + 1) % MAX_PARTICLES;
      slot.active = true;
      slot.age = 0;
      slot.life = 0.45 + Math.random() * 0.72;
      slot.x = x + (Math.random() - 0.5) * 0.8;
      slot.y = y + (Math.random() - 0.5) * 0.8;
      slot.z = z + (Math.random() - 0.5) * 0.8;
      const a = Math.random() * Math.PI * 2;
      const spd = (5 + Math.random() * 14) * speedScale;
      slot.vx = Math.cos(a) * spd;
      slot.vy = (4 + Math.random() * 12) * speedScale;
      slot.vz = Math.sin(a) * spd;
      slot.scale = (0.45 + Math.random() * 0.95) * sizeScale;
      slot.gravity = 22;
      slot.rotSpeed = 6 + Math.random() * 10;
      slot.color.setHex(colorHex);
      pInst.setColorAt(idx, slot.color);
    }
    if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;
  };

  const spawnShockwave: LivingWorld['spawnShockwave'] = (x, y, z, maxRadius, colorHex) => {
    const sw = shockwaves[swCursor];
    swCursor = (swCursor + 1) % shockwaves.length;
    sw.age = 0;
    sw.life = 0.52;
    sw.maxR = maxRadius;
    sw.mesh.position.set(x, y + 0.14, z);
    sw.mesh.scale.setScalar(0.5);
    (sw.mesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (sw.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
    sw.mesh.visible = true;
  };

  // =========================================================================
  // 5. POOLED FALLING CIVILIANS ON BUILDING COLLAPSE (Zero GC Allocation!)
  // =========================================================================
  interface FallingCivilianSlot {
    active: boolean;
    ped: PedestrianUnit;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    rotX: number;
    rotZ: number;
    rxVel: number;
    rzVel: number;
    grounded: boolean;
    life: number;
  }
  const fallingCivilians: FallingCivilianSlot[] = [];
  for (let i = 0; i < 28; i++) {
    const ped = buildPedestrian(rng, textures.contactShadowTex);
    ped.group.visible = false;
    root.add(ped.group);
    fallingCivilians.push({
      active: false,
      ped,
      x: 0,
      y: -500,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rotX: 0,
      rotZ: 0,
      rxVel: 0,
      rzVel: 0,
      grounded: false,
      life: 0,
    });
  }
  let fallCivCursor = 0;

  const spawnFallingCivilians: LivingWorld['spawnFallingCivilians'] = (x, baseY, z, w, d, h) => {
    const count = Math.min(14, Math.max(6, Math.round(h / 7)));
    for (let i = 0; i < count; i++) {
      const slot = fallingCivilians[fallCivCursor];
      fallCivCursor = (fallCivCursor + 1) % fallingCivilians.length;
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.6;
      const edgeR = Math.max(w, d) * 0.36;
      slot.active = true;
      slot.grounded = false;
      slot.life = 18;
      slot.x = x + Math.cos(angle) * edgeR * (0.65 + Math.random() * 0.45);
      slot.y = baseY + 4.5 + Math.random() * Math.max(6, h * 0.78);
      slot.z = z + Math.sin(angle) * edgeR * (0.65 + Math.random() * 0.45);
      const outSpd = 3.5 + Math.random() * 7.5;
      slot.vx = Math.cos(angle) * outSpd;
      slot.vy = 2.0 + Math.random() * 5.0;
      slot.vz = Math.sin(angle) * outSpd;
      slot.rotX = Math.random() * Math.PI;
      slot.rotZ = Math.random() * Math.PI;
      slot.rxVel = (Math.random() - 0.5) * 9;
      slot.rzVel = (Math.random() - 0.5) * 9;
      slot.ped.group.visible = true;
      slot.ped.umbrella.visible = false;
      slot.ped.phoneMesh.visible = false;
      slot.ped.statusMarker.visible = false;
      slot.ped.group.position.set(slot.x, slot.y, slot.z);
    }
  };

  const respawnVehicleClean = (v: TrafficVehicle) => {
    v.destroyed = false;
    v.submerged = false;
    v.burning = false;
    v.burnTimer = 0;
    v.fireGroup.visible = false;
    v.despawnTimer = 0;
    v.thrown = false;
    v.hijacked = false;
    v.hp = v.maxHp;
    v.vx = 0;
    v.vy = 0;
    v.vz = 0;
    if (v.isInterceptor) {
      v.standby = true;
      v.disembarked = false;
      v.speed = 0;
      v.group.visible = false;
      v.y = -200;
      return;
    }
    v.speed = v.parked ? 0 : v.baseSpeed;
    v.x = v.parked ? v.spawnX : v.axis === 'x' ? v.minLimit : v.laneCoord;
    v.z = v.parked ? v.spawnZ : v.axis === 'z' ? v.minLimit : v.laneCoord;
    const surf = getRoadSurface(v.x, v.z);
    v.y = surf.y;
    v.group.visible = true;
    v.group.position.set(v.x, v.y, v.z);
    v.group.rotation.set(0, v.yaw, 0);
  };

  const spawnPoliceInterceptor: LivingWorld['spawnPoliceInterceptor'] = (playerX, playerZ, onDisembark) => {
    let slot = vehicles.find((v) => v.isInterceptor && v.standby);
    if (!slot) {
      const deployed = vehicles.filter((v) => v.isInterceptor && !v.hijacked && (v.disembarked || v.destroyed));
      if (deployed.length === 0) return;
      deployed.sort(
        (a, b) =>
          Math.hypot(b.x - playerX, b.z - playerZ) - Math.hypot(a.x - playerX, a.z - playerZ),
      );
      slot = deployed[0];
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 42 + attempt * 4;
      const sx = playerX + Math.cos(ang) * dist;
      const sz = playerZ + Math.sin(ang) * dist;
      const surf = getRoadSurface(sx, sz);
      if (!surf.onLand) continue;

      slot.standby = false;
      slot.destroyed = false;
      slot.submerged = false;
      slot.burning = false;
      slot.burnTimer = 0;
      slot.fireGroup.visible = false;
      slot.thrown = false;
      slot.hijacked = false;
      slot.parked = false;
      slot.disembarked = false;
      slot.hp = slot.maxHp;
      slot.x = sx;
      slot.y = surf.y;
      slot.z = sz;
      slot.vx = 0;
      slot.vy = 0;
      slot.vz = 0;
      slot.yaw = Math.atan2(playerX - sx, playerZ - sz);
      slot.speed = 23;
      slot.onDisembark = onDisembark;
      slot.group.visible = true;
      slot.group.position.set(sx, surf.y, sz);
      slot.group.rotation.set(0, slot.yaw, 0);
      return;
    }
  };

  // Queue of chain-reaction explosions triggered this frame so gameEngine can fire SFX, craters & car-part physics!
  const pendingExplosions: Array<{ x: number; y: number; z: number; color: number }> = [];

  const detonateVehicle = (v: TrafficVehicle) => {
    if (v.destroyed) return;
    v.destroyed = true;
    v.submerged = false;
    v.burning = false;
    v.burnTimer = 0;
    v.fireGroup.visible = false;
    v.despawnTimer = PROP_PERSISTENCE_SEC;
    v.hijacked = false;
    v.thrown = true;
    v.vx += (Math.random() - 0.5) * 16;
    v.vy = Math.max(v.vy, 10.5);
    v.vz += (Math.random() - 0.5) * 16;
    spawnBurst(v.x, v.y + 1.2, v.z, 30, 0xff5a1f, 1.55, 1.45);
    spawnBurst(v.x, v.y + 1.4, v.z, 16, 0xfbbf24, 1.15, 0.95);
    spawnShockwave(v.x, v.y, v.z, 14, 0xff5a1f);
    pendingExplosions.push({ x: v.x, y: v.y, z: v.z, color: v.lodColor });

    // GTA Vice City Chain-Reaction: ignite & blast any nearby vehicles within 14m!
    const CHAIN_RADIUS = 14.0;
    for (const other of vehicles) {
      if (other === v || other.destroyed) continue;
      const dx = other.x - v.x;
      const dy = other.y - v.y;
      const dz = other.z - v.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < CHAIN_RADIUS) {
        const falloff = 1 - dist / CHAIN_RADIUS;
        other.hp = Math.max(1, other.hp - other.maxHp * (0.45 + falloff * 0.45));
        if (!other.burning) {
          other.burning = true;
          // Staggered dramatic chain-reaction countdown (1.2s - 3.6s based on proximity!)
          other.burnTimer = Math.max(0.9, 3.8 - falloff * 2.5);
          other.fireGroup.visible = true;
        } else {
          other.burnTimer = Math.min(other.burnTimer, 1.1);
        }
        const push = (5 + falloff * 9) / Math.max(1, dist);
        other.vx += dx * push;
        other.vy = Math.max(other.vy, 3.2 * falloff);
        other.vz += dz * push;
        other.thrown = true;
      }
    }
  };

  const damageVehicle: LivingWorld['damageVehicle'] = (v, amount, ix = 0, iy = 0, iz = 0) => {
    if (v.destroyed) return false;
    v.hp -= amount;
    if (ix !== 0 || iy !== 0 || iz !== 0) {
      v.thrown = true;
      v.vx = ix;
      v.vy = iy;
      v.vz = iz;
    }
    if (v.hp <= 0) {
      detonateVehicle(v);
      return true;
    }
    // GTA Vice City 4-second hood fire fuse once damaged below 30% HP!
    if (!v.burning && v.hp <= v.maxHp * 0.3) {
      v.burning = true;
      v.burnTimer = 4.0;
      v.fireGroup.visible = true;
      spawnBurst(v.x, v.y + 1.1, v.z, 10, 0xff6b2b, 0.9, 0.85);
    }
    return false;
  };

  const damageHelicopter: LivingWorld['damageHelicopter'] = (h, amount) => {
    if (h.destroyed) return false;
    h.hp = Math.max(0, h.hp - amount);
    spawnBurst(h.x, h.y, h.z, 8, 0xffb703, 1.1, 0.9);
    if (h.hp <= 0) {
      h.destroyed = true;
      h.hijacked = false;
      h.respawnTimer = 42;
      h.vx = (Math.random() - 0.5) * 18;
      h.vy = -8;
      h.vz = (Math.random() - 0.5) * 18;
      spawnBurst(h.x, h.y, h.z, 42, 0xff4d1f, 1.8, 1.6);
      spawnBurst(h.x, h.y + 1, h.z, 22, 0xfbbf24, 1.3, 1.2);
      spawnShockwave(h.x, h.y, h.z, 22, 0xff5a1f);
      return true;
    }
    return false;
  };

  const activePowerEvent = { active: false, x: 0, z: 0, radius: 0 };
  let panickedCount = 0;
  let crowdDensity = 0.85;
  let activePedLimit = pedestrians.length;

  const calmPedestriansNear: LivingWorld['calmPedestriansNear'] = (x, z, radius) => {
    let calmed = 0;
    const rSq = radius * radius;
    for (const p of pedestrians) {
      if (p.consumed || p.aiState === 'dead') continue;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz <= rSq) {
        if (p.aiState === 'panic_flee' || p.aiState === 'snitch_call' || p.aiState === 'watch') {
          p.aiState = 'cheer';
          p.fleeTimer = 0;
          p.snitchTimer = 0;
          p.hasSnitched = false;
          p.phoneMesh.visible = false;
          calmed++;
        }
      }
    }
    if (calmed > 0) {
      spawnShockwave(x, 0.35, z, 11, 0x38bdf8);
    }
    return calmed;
  };

  const panicPedestriansNear: LivingWorld['panicPedestriansNear'] = (
    x,
    z,
    radius,
    knockback = false,
    lethal = false,
  ) => {
    activePowerEvent.active = true;
    activePowerEvent.x = x;
    activePowerEvent.z = z;
    activePowerEvent.radius = Math.max(activePowerEvent.radius, radius);

    let affected = 0;
    const rSq = radius * radius;
    for (const p of pedestrians) {
      if (p.consumed || p.aiState === 'dead') continue;
      const dx = p.x - x;
      const dz = p.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= rSq) {
        affected++;
        p.fleeTimer = 6.5 + Math.random() * 3.5;
        p.snitchTimer = 0;
        const d = Math.sqrt(dSq) || 0.01;
        if (lethal && d < radius * 0.48) {
          // Fatal impact: body tumbles to ground and persists for 5 full minutes (300s) until Clear Props!
          p.aiState = 'dead';
          p.deadTimer = PROP_PERSISTENCE_SEC;
          p.knockedDown = 0;
          const force = 12 * (1 - d / (radius * 0.52));
          p.vx = (dx / d) * force;
          p.vz = (dz / d) * force;
          p.vy = 5.5;
          p.statusMarker.visible = false;
          p.phoneMesh.visible = false;
        } else if (knockback && d < radius * 0.65) {
          p.knockedDown = 2.4 + Math.random() * 0.8;
          p.aiState = 'knockdown';
          const force = 10 * (1 - d / (radius * 0.72));
          p.vx = (dx / d) * force;
          p.vz = (dz / d) * force;
          p.vy = 5.2;
        } else {
          p.aiState = 'panic_flee';
        }
      }
    }
    return affected;
  };

  const panicTrafficNear = (x: number, z: number, radius: number) => {
    if (!earthActive) return 0;
    const rSq = radius * radius;
    let affected = 0;
    for (const v of vehicles) {
      if (v.destroyed || v.hijacked || v.submerged || v.parked) continue;
      const dx = v.x - x;
      const dz = v.z - z;
      if (dx * dx + dz * dz > rSq) continue;
      v.panicTimer = Math.max(v.panicTimer ?? 0, 5.5 + Math.random() * 3.5);
      v.speed = Math.max(v.speed, v.baseSpeed * 1.7);
      affected++;
    }
    return affected;
  };

  const setRainUmbrellas = (raining: boolean) => {
    for (let i = 0; i < pedestrians.length; i++) {
      pedestrians[i].umbrella.visible =
        raining &&
        i % 3 !== 0 &&
        pedestrians[i].aiState !== 'panic_flee' &&
        pedestrians[i].aiState !== 'dead';
    }
  };

  const clearProps = () => {
    // Immediately clean up all destroyed vehicles, dead/knocked-down NPCs, and loose particles!
    for (const v of vehicles) {
      if (v.destroyed || v.thrown) {
        // Never respawn traffic outside the Earth/city context.
        if (earthActive) respawnVehicleClean(v);
      }
    }
    for (const p of pedestrians) {
      if (p.aiState === 'dead' || p.deadTimer > 0 || p.consumed || p.knockedDown > 0) {
        p.aiState = 'stroll';
        p.deadTimer = 0;
        p.knockedDown = 0;
        p.consumed = false;
        p.fleeTimer = 0;
        p.snitchTimer = 0;
        p.hasSnitched = false;
        p.x = p.spawnX;
        p.z = p.spawnZ;
        const surf = getRoadSurface(p.x, p.z);
        p.y = surf.onLand ? surf.y : 0;
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.group.visible = true;
        p.group.position.set(p.x, p.y, p.z);
        p.group.rotation.set(0, p.yaw, 0);
      }
    }
    for (let i = 0; i < MAX_PARTICLES; i++) {
      particles[i].active = false;
      dummy.position.set(0, -500, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      pInst.setMatrixAt(i, dummy.matrix);
    }
    pInst.instanceMatrix.needsUpdate = true;
  };

  /**
   * Earth-gate for the whole living world. The engine calls this on every scene transition:
   * `true` = Horizon City is the active scene, `false` = space / alien planet. While disabled
   * the root is hidden, the simulation is frozen and no ambient pedestrian, crowd group or
   * traffic entity may spawn, respawn or re-form.
   */
  const setEarthOnlyMode: LivingWorld['setEarthOnlyMode'] = (enabled: boolean) => {
    if (earthActive === enabled) {
      if (!enabled) root.visible = false;
      return;
    }
    earthActive = enabled;
    root.visible = enabled;
    if (!enabled) {
      // Nothing ambient may survive the jump to space: release crowds, kill flashes,
      // drop held cameras & power events so no stale spawn/respawn can leak into space.
      for (let gi = 0; gi < crowdGroups.length; gi++) {
        if (crowdGroups[gi].active) releaseCrowdGroup(crowdGroups[gi]);
      }
      for (let fi = 0; fi < cameraFlashes.length; fi++) {
        const flash = cameraFlashes[fi];
        flash.active = false;
        flash.sprite.visible = false;
        flash.mat.opacity = 0;
      }
      for (let pi = 0; pi < pedestrians.length; pi++) {
        pedestrians[pi].phoneMesh.visible = false;
        pedestrians[pi].cameraPulse = 0;
      }
      // Purge any in-flight VFX (sparks, shockwaves, falling civilians) so nothing stale
      // pops back into view when the player later returns to Horizon City.
      for (let i = 0; i < MAX_PARTICLES; i++) {
        if (!particles[i].active) continue;
        particles[i].active = false;
        dummy.position.set(0, -500, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        pInst.setMatrixAt(i, dummy.matrix);
      }
      pInst.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < shockwaves.length; i++) {
        shockwaves[i].mesh.visible = false;
        (shockwaves[i].mesh.material as THREE.MeshBasicMaterial).opacity = 0;
      }
      for (let i = 0; i < fallingCivilians.length; i++) {
        if (!fallingCivilians[i].active) continue;
        fallingCivilians[i].active = false;
        fallingCivilians[i].ped.group.visible = false;
      }
      activePowerEvent.active = false;
      panickedCount = 0;
    } else {
      crowdGroupFormCooldown = 1.6;
    }
  };

  let livingWorldFrameTick = 0;
  const _lwCullSphere = new THREE.Sphere();
  const _lwCullCenter = new THREE.Vector3();

  let lastThreatNotoriety = 0;

  const update: LivingWorld['update'] = (
    dt,
    elapsed,
    playerX,
    playerY,
    playerZ,
    playerSpeed,
    notoriety,
    onCivilianSnitch,
    onVehicleExplode,
    frustum,
    renderDistance,
    occlusion,
  ) => {
    // Drain any chain-reaction vehicle explosion callbacks
    while (pendingExplosions.length > 0) {
      const ex = pendingExplosions.shift()!;
      onVehicleExplode?.(ex.x, ex.y, ex.z, ex.color);
    }

    // Earth-gate: in space / on an alien planet the city living world must never simulate,
    // respawn or emit any ambient pedestrian, vehicle or crowd group.
    if (!earthActive) {
      panickedCount = 0;
      return;
    }

    // Notoriety rising = a visible threat. Every nearby car floors it away.
    if (notoriety > lastThreatNotoriety) {
      panicTrafficNear(playerX, playerZ, 150);
    }
    lastThreatNotoriety = notoriety;

    // 1. Update Traffic Vehicles (GTA 4s Burning Fuse, Spatial-Gated Physics & 2-Tier Sodium Frustum/Distance LOD!)
    livingWorldFrameTick = (livingWorldFrameTick + 1) & 1023;
    const VEH_HD_SQ = 42 * 42;
    const maxRenderDist = Math.max(120, renderDistance ?? 260);
    const VEH_LOD_SQ = Math.min(maxRenderDist, 185) * Math.min(maxRenderDist, 185);
    for (let vi = 0; vi < vehicles.length; vi++) {
      const v = vehicles[vi];
      if (v.panicTimer && v.panicTimer > 0) v.panicTimer = Math.max(0, v.panicTimer - dt);
      if (v.standby) {
        setCulledGroupVisible(v.group, false);
        vehLodBodyInst.setMatrixAt(vi, zeroMat);
        vehLodCabinInst.setMatrixAt(vi, zeroMat);
        continue;
      }
      const dxV = playerX - v.x;
      const dzV = playerZ - v.z;
      const distVSq = dxV * dxV + dzV * dzV;
      const vehRadius = v.kind === 'bus' ? 5.6 : 3.5;
      const inFrustum =
        v.hijacked ||
        !frustum ||
        frustum.intersectsSphere(_lwCullSphere.set(_lwCullCenter.set(v.x, v.y + 1.0, v.z), vehRadius));
      const vehOccluded = !v.hijacked && !!occlusion && occlusion(v.x, v.y + 1.0, v.z, vehRadius);
      const isHd = (v.hijacked || v.burning || v.isInterceptor || distVSq < VEH_HD_SQ) && inFrustum && !vehOccluded;
      const isLod = !isHd && inFrustum && !vehOccluded && distVSq < VEH_LOD_SQ;
      setCulledGroupVisible(v.group, isHd || v.hijacked);

      // GTA Vice City 4-Second Burning Fuse Countdown!
      if (v.burning && !v.destroyed) {
        v.burnTimer -= dt;
        v.fireGroup.visible = true;
        const flicker = 0.85 + Math.sin(elapsed * 28 + vi) * 0.28;
        v.fireGroup.scale.set(flicker, 0.9 + Math.cos(elapsed * 22 + vi) * 0.35, flicker);
        if (Math.random() < dt * 12) {
          spawnBurst(v.x, v.y + 1.6, v.z, 2, Math.random() > 0.35 ? 0xff6b2b : 0x33353d, 0.45, 0.7);
        }
        if (v.burnTimer <= 0) {
          detonateVehicle(v);
        }
      }

      if (v.sirenBar && isHd) {
        const flash = Math.sin(elapsed * 16 + v.x) > 0;
        const m = v.sirenBar.material as THREE.MeshStandardMaterial;
        m.color.setHex(flash ? 0x38bdf8 : 0xff2b57);
        m.emissive.setHex(flash ? 0x2563eb : 0xe11d48);
        m.emissiveIntensity = v.destroyed ? 0.2 : (notoriety > 0 || v.kind === 'ambulance' || v.isInterceptor) ? 3.2 : 1.5;
      }

      if (v.hijacked) {
        vehLodBodyInst.setMatrixAt(vi, zeroMat);
        vehLodCabinInst.setMatrixAt(vi, zeroMat);
        continue;
      }

      if (v.thrown || v.destroyed || v.submerged) {
        const surf = getRoadSurface(v.x, v.z);
        if (!surf.onLand && (v.submerged || v.y <= -0.35)) {
          v.submerged = true;
          const sink = stepVehicleOverWater({
            y: v.y,
            vy: v.vy,
            speed: Math.hypot(v.vx, v.vz),
            isOnLand: false,
            oceanY: -1.3,
            isHeli: false,
            submerged: true,
            dt,
          });
          v.y = sink.y;
          v.vy = sink.vy;
          v.x += v.vx * dt;
          v.z += v.vz * dt;
          v.vx *= Math.pow(0.18, dt);
          v.vz *= Math.pow(0.18, dt);
          if (v.burning) {
            v.burning = false;
            v.fireGroup.visible = false;
          }
          if (isHd) {
            v.group.position.set(v.x, v.y, v.z);
            v.group.rotation.x = Math.min(0.45, v.group.rotation.x + dt * 0.45);
          }
        } else {
          v.vy -= 26 * dt;
          v.x += v.vx * dt;
          v.y += v.vy * dt;
          v.z += v.vz * dt;
          const postSurf = getRoadSurface(v.x, v.z);
          const floorY = postSurf.onLand ? postSurf.y : -12.5;
          if (v.y <= floorY) {
            v.y = floorY;
            if (Math.abs(v.vy) > 5.5) {
              v.vy = -v.vy * 0.3;
              v.vx *= 0.65;
              v.vz *= 0.65;
              if (isHd) spawnBurst(v.x, v.y + 0.5, v.z, 8, 0xffaa33, 0.85);
            } else {
              v.vy = 0;
              v.vx *= Math.pow(0.08, dt);
              v.vz *= Math.pow(0.08, dt);
            }
          }
          if (isHd) {
            v.group.position.set(v.x, v.y, v.z);
            if (Math.hypot(v.vx, v.vz) > 1.2) {
              v.group.rotation.x += dt * 3.8;
              v.group.rotation.z += dt * 2.5;
            }
          }
        }
        if (isHd) {
          vehLodBodyInst.setMatrixAt(vi, zeroMat);
          vehLodCabinInst.setMatrixAt(vi, zeroMat);
        } else if (isLod) {
          const sLen = v.kind === 'bus' ? 1.85 : 1.0;
          lodDummy.position.set(v.x, v.y + 0.62, v.z);
          lodDummy.rotation.set(0, v.yaw, 0);
          lodDummy.scale.set(1, 1, sLen);
          lodDummy.updateMatrix();
          vehLodBodyInst.setMatrixAt(vi, lodDummy.matrix);
          vehLodCabinInst.setMatrixAt(vi, zeroMat);
        } else {
          vehLodBodyInst.setMatrixAt(vi, zeroMat);
          vehLodCabinInst.setMatrixAt(vi, zeroMat);
        }
        if (v.destroyed) {
          v.despawnTimer -= dt;
          if (v.despawnTimer <= 0 && earthActive) {
            respawnVehicleClean(v);
          }
        }
        continue;
      }

      if (v.isInterceptor) {
        if (notoriety <= 0) {
          // 0-Star Neutrality: police interceptors immediately stand down and stop chasing!
          v.isInterceptor = false;
          v.disembarked = true;
          v.parked = true;
          v.speed = 0;
          if (v.sirenBar) {
            const m = v.sirenBar.material as THREE.MeshStandardMaterial;
            m.emissiveIntensity = 0.4;
          }
          continue;
        }
        const distP = Math.sqrt(distVSq);
        if (!v.disembarked) {
          if (distP > 19.5) {
            const desiredYaw = Math.atan2(dxV, dzV);
            v.yaw = desiredYaw;
            const nx = v.x + Math.sin(v.yaw) * v.speed * dt;
            const nz = v.z + Math.cos(v.yaw) * v.speed * dt;
            const ns = getRoadSurface(nx, nz);
            if (ns.onLand && !ns.onBridge) {
              v.x = nx;
              v.z = nz;
              v.y = ns.y;
              v.speed += (24 - v.speed) * Math.min(1, dt * 4.5);
            } else {
              v.disembarked = true;
              v.speed = 0;
              v.parked = true;
              v.onDisembark?.(v.x + Math.cos(v.yaw) * 2.5, v.z - Math.sin(v.yaw) * 2.5);
            }
          } else {
            v.disembarked = true;
            v.speed = 0;
            v.parked = true;
            const doorX = v.x + Math.cos(v.yaw) * 2.6;
            const doorZ = v.z - Math.sin(v.yaw) * 2.6;
            v.onDisembark?.(doorX, doorZ);
            spawnBurst(v.x, v.y + 0.3, v.z, 6, 0x94a3b8, 0.7, 0.7);
          }
        }
        v.group.position.set(v.x, v.y, v.z);
        v.group.rotation.set(0, v.yaw, 0);
        if (inFrustum && distVSq < VEH_HD_SQ) {
          for (const w of v.wheels) w.rotation.x += v.speed * dt * 2.4;
        }
        vehLodBodyInst.setMatrixAt(vi, zeroMat);
        vehLodCabinInst.setMatrixAt(vi, zeroMat);
        continue;
      }

      if (!v.parked) {
        // Fast CPU budget gate: step far off-screen traffic cleanly at half tick rate with 2x dt
        const isFarCulled = distVSq > VEH_LOD_SQ && !v.burning && !v.isInterceptor;
        if (!isFarCulled || ((vi & 1) === (livingWorldFrameTick & 1))) {
          const effDt = isFarCulled ? dt * 2 : dt;
          const blockedByPlayer = distVSq < 81 && Math.abs(playerY - v.y) < 3;
          const panicBoost = (v.panicTimer ?? 0) > 0 ? 2.15 : 1;
          let targetSpd = blockedByPlayer
            ? 0
            : v.baseSpeed * panicBoost * (v.kind === 'police' && notoriety > 0 ? 1.35 : 1);

          // Zero-Clipping Traffic Spacing with O(1) AABB scalar early rejection (~97% skips)
          const myHalfLen = v.kind === 'bus' ? 4.3 : 2.5;
          for (let oi = 0; oi < vehicles.length; oi++) {
            if (oi === vi) continue;
            const o = vehicles[oi];
            const relX = o.x - v.x;
            const relZ = o.z - v.z;
            if (relX > 16 || relX < -16 || relZ > 16 || relZ < -16) continue;
            if (Math.abs(o.y - v.y) > 3.5) continue;
            const ahead = v.axis === 'x' ? relX * v.dir : relZ * v.dir;
            const lat = Math.abs(v.axis === 'x' ? relZ : relX);
            const otherHalfLen = o.kind === 'bus' ? 4.3 : 2.5;
            const minGap = myHalfLen + otherHalfLen + 2.8;

            if (lat < 3.0 && ahead > -1.0 && ahead < minGap + 8.5) {
              if (ahead <= minGap + 1.2) {
                targetSpd = 0;
                break;
              }
              const blend = (ahead - minGap) / 8.5;
              targetSpd = Math.min(targetSpd, Math.max(o.speed * 0.9, targetSpd * blend));
            } else if (o.axis !== v.axis && !o.parked && lat < 7.2 && ahead > -1.5 && ahead < minGap + 7.5) {
              if (vi > oi || o.speed > 1.5) {
                targetSpd = 0;
                break;
              }
            }
          }

          v.speed += (targetSpd - v.speed) * Math.min(1, effDt * (targetSpd < v.speed ? 11 : 5.5));

          if (v.axis === 'x') {
            v.x += v.dir * v.speed * effDt;
            if (v.dir === 1 && v.x > v.maxLimit) v.x = v.minLimit;
            if (v.dir === -1 && v.x < v.minLimit) v.x = v.maxLimit;
            v.yaw = v.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
          } else {
            v.z += v.dir * v.speed * effDt;
            if (v.dir === 1 && v.z > v.maxLimit) v.z = v.minLimit;
            if (v.dir === -1 && v.z < v.minLimit) v.z = v.maxLimit;
            v.yaw = v.dir === 1 ? 0 : Math.PI;
          }

          // Hard non-penetration invariant with scalar early rejection
          for (let oi = 0; oi < vi; oi++) {
            const o = vehicles[oi];
            const dxO = v.x - o.x;
            const dzO = v.z - o.z;
            if (dxO > 12 || dxO < -12 || dzO > 12 || dzO < -12) continue;
            if (o.hijacked || Math.abs(o.y - v.y) > 3.0) continue;
            const minAlong = (v.kind === 'bus' ? 4.3 : 2.5) + (o.kind === 'bus' ? 4.3 : 2.5) + 0.6;
            if (v.axis === 'x' && Math.abs(dzO) < 2.5 && Math.abs(dxO) < minAlong) {
              v.x = o.x + (dxO >= 0 ? minAlong : -minAlong);
              v.speed = Math.min(v.speed, o.speed);
            } else if (v.axis === 'z' && Math.abs(dxO) < 2.5 && Math.abs(dzO) < minAlong) {
              v.z = o.z + (dzO >= 0 ? minAlong : -minAlong);
              v.speed = Math.min(v.speed, o.speed);
            }
          }
        }
      }

      if (!isHd && !isLod) {
        vehLodBodyInst.setMatrixAt(vi, zeroMat);
        vehLodCabinInst.setMatrixAt(vi, zeroMat);
        continue;
      }

      const surf = getRoadSurface(v.x, v.z);
      v.y = surf.y;

      if (isHd) {
        v.group.position.set(v.x, v.y, v.z);
        if (!v.parked) {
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
        vehLodBodyInst.setMatrixAt(vi, zeroMat);
        vehLodCabinInst.setMatrixAt(vi, zeroMat);
      } else {
        const sLen = v.kind === 'bus' ? 1.85 : v.kind === 'sports' ? 0.96 : 1.0;
        const sH = v.kind === 'bus' ? 2.1 : 1.0;
        lodDummy.position.set(v.x, v.y + 0.65 * sH, v.z);
        lodDummy.rotation.set(0, v.yaw, 0);
        lodDummy.scale.set(1, sH, sLen);
        lodDummy.updateMatrix();
        vehLodBodyInst.setMatrixAt(vi, lodDummy.matrix);

        if (v.kind === 'bus') {
          vehLodCabinInst.setMatrixAt(vi, zeroMat);
        } else {
          lodDummy.position.set(v.x, v.y + 1.32, v.z);
          lodDummy.rotation.set(0, v.yaw, 0);
          lodDummy.scale.set(1, 1, 1);
          lodDummy.updateMatrix();
          vehLodCabinInst.setMatrixAt(vi, lodDummy.matrix);
        }
      }
    }
    vehLodBodyInst.instanceMatrix.needsUpdate = true;
    vehLodCabinInst.instanceMatrix.needsUpdate = true;

    // 2. Update Patrolling, Player-Parked & Crashing Helicopters
    const heliMaxDist = Math.max(520, renderDistance ?? 960);
    const heliMaxDistSq = heliMaxDist * heliMaxDist;
    for (const h of helicopters) {
      if (h.destroyed) {
        h.respawnTimer -= dt;
        if (h.y > 0.6) {
          h.vy -= 22 * dt;
          h.x += h.vx * dt;
          h.y = Math.max(0.5, h.y + h.vy * dt);
          h.z += h.vz * dt;
          h.group.position.set(h.x, h.y, h.z);
          h.group.rotation.x += dt * 2.8;
          h.group.rotation.y += dt * 5.2;
          h.group.rotation.z += dt * 3.1;
          h.group.visible = !frustum || frustum.intersectsSphere(_lwCullSphere.set(_lwCullCenter.set(h.x, h.y, h.z), 6.5));
          if (h.y <= 0.6) {
            spawnBurst(h.x, 1.4, h.z, 36, 0xff4d1f, 1.7, 1.5);
            spawnShockwave(h.x, 0.4, h.z, 18, 0xff5a1f);
          }
        } else {
          h.group.visible = false;
        }
        if (h.respawnTimer <= 0) {
          h.destroyed = false;
          h.submerged = false;
          h.playerParked = false;
          h.hp = h.maxHp;
          h.x = h.orbitCx + h.orbitRadius;
          h.y = h.orbitBaseY;
          h.z = h.orbitCz;
          h.vx = 0;
          h.vy = 0;
          h.vz = 0;
          h.group.rotation.set(0, 0, 0);
        }
        continue;
      }

      const hDistSq = (h.x - playerX) * (h.x - playerX) + (h.z - playerZ) * (h.z - playerZ);
      const heliInFrustum = !frustum || frustum.intersectsSphere(_lwCullSphere.set(_lwCullCenter.set(h.x, h.y + 1.0, h.z), 7.0));
      const heliOccluded = !h.hijacked && !!occlusion && occlusion(h.x, h.y + 1.0, h.z, 7.0);
      setCulledGroupVisible(h.group, h.hijacked || (hDistSq < heliMaxDistSq && heliInFrustum && !heliOccluded));
      if (h.group.visible && !h.submerged && (h.hijacked || hDistSq < 190 * 190)) {
        h.mainRotor.rotation.y += dt * 26;
        h.tailRotor.rotation.x += dt * 32;
      }
      if (h.hijacked) continue;

      const hSurf = getRoadSurface(h.x, h.z);
      if (h.submerged || (!hSurf.onLand && h.y <= 0.45)) {
        h.submerged = true;
        const sink = stepVehicleOverWater({
          y: h.y,
          vy: h.vy,
          speed: Math.hypot(h.vx, h.vz),
          isOnLand: false,
          oceanY: -1.3,
          isHeli: true,
          submerged: true,
          dt,
        });
        h.y = sink.y;
        h.vy = sink.vy;
        if (h.group.visible) {
          h.group.position.set(h.x, h.y, h.z);
          h.group.rotation.set(0.28, h.yaw, 0.14);
        }
        if (h.y <= -11.5) {
          h.destroyed = true;
          h.respawnTimer = 18;
        }
        continue;
      }

      if (h.playerParked) {
        // Keep helicopter parked right where Cel disembarked (never snap it back to district orbit!)
        if (h.group.visible) {
          h.group.position.set(h.x, h.y, h.z);
          h.group.rotation.set(0, h.yaw, 0);
        }
        continue;
      }

      h.orbitAngle += dt * 0.22;
      const nx = h.orbitCx + Math.cos(h.orbitAngle) * h.orbitRadius;
      const nz = h.orbitCz + Math.sin(h.orbitAngle) * h.orbitRadius;
      h.yaw = Math.atan2(nx - h.x, nz - h.z);
      h.x = nx;
      h.z = nz;
      if (h.group.visible) {
        h.group.position.set(h.x, h.y + Math.sin(elapsed * 1.8 + h.orbitAngle) * 0.9, h.z);
        h.group.rotation.set(0.08, h.yaw, 0.14);
      }
    }

    // 3. Update Ground-Flush Pedestrians (2-Tier Sodium-style Instanced LOD: HD <24m, LOD 24-82m!)
    const PED_HD_SQ = 24 * 24;
    const PED_LOD_SQ = 82 * 82;
    let fleeingNow = 0;
    // Starstruck crowd clusters: form occasionally, stagger flashes, panic at higher stars.
    updateCrowdGroups(dt, playerX, playerZ, notoriety);
    for (let pi = 0; pi < pedestrians.length; pi++) {
      const p = pedestrians[pi];
      if (p.consumed) {
        p.group.visible = false;
        pedLodBodyInst.setMatrixAt(pi, zeroMat);
        pedLodHeadInst.setMatrixAt(pi, zeroMat);
        continue;
      }
      const pdx = p.x - playerX;
      const pdz = p.z - playerZ;
      const pDistSq = pdx * pdx + pdz * pdz;
      if (pDistSq > PED_LOD_SQ) {
        p.group.visible = false;
        pedLodBodyInst.setMatrixAt(pi, zeroMat);
        pedLodHeadInst.setMatrixAt(pi, zeroMat);
        if (p.deadTimer > 0) {
          p.deadTimer = Math.max(0, p.deadTimer - dt);
          if (p.deadTimer <= 0 && earthActive) {
            p.aiState = 'stroll';
            p.x = p.spawnX;
            p.z = p.spawnZ;
            p.y = getRoadSurface(p.x, p.z).y;
            p.group.rotation.set(0, p.yaw, 0);
          }
        }
        continue;
      }
      const pedInFrustum =
        !frustum || frustum.intersectsSphere(_lwCullSphere.set(_lwCullCenter.set(p.x, p.y + 1.0, p.z), 1.8));
      const pedOccluded = !!(occlusion && occlusion(p.x, p.y + 1.0, p.z, 1.8));
      if (pDistSq > PED_HD_SQ) {
        // Mid-distance Instanced LOD silhouette: 2 draw calls total, Sodium frustum-culled
        p.group.visible = false;
        if (p.aiState === 'dead' || p.deadTimer > 0) {
          p.deadTimer = Math.max(0, p.deadTimer - dt);
          pedLodBodyInst.setMatrixAt(pi, zeroMat);
          pedLodHeadInst.setMatrixAt(pi, zeroMat);
        } else if (!pedInFrustum || pedOccluded) {
          pedLodBodyInst.setMatrixAt(pi, zeroMat);
          pedLodHeadInst.setMatrixAt(pi, zeroMat);
        } else if ((pi & 1) === (livingWorldFrameTick & 1)) {
          const lodDt = dt * 2;
          const stepSpd = p.baseSpeed * 0.75;
          const nx = p.x + Math.sin(p.yaw) * stepSpd * lodDt;
          const nz = p.z + Math.cos(p.yaw) * stepSpd * lodDt;
          const ns = getRoadSurface(nx, nz);
          if (ns.onLand && !ns.onBridge) {
            p.x = nx;
            p.z = nz;
            p.y = ns.y;
          } else {
            p.yaw += Math.PI * 0.78;
          }
          p.walkPhase += lodDt * 4.5;
          const bob = Math.abs(Math.sin(p.walkPhase)) * 0.06;
          lodDummy.position.set(p.x, p.y + 0.62 + bob, p.z);
          lodDummy.rotation.set(0, p.yaw, 0);
          lodDummy.scale.set(1, 1, 1);
          lodDummy.updateMatrix();
          pedLodBodyInst.setMatrixAt(pi, lodDummy.matrix);

          lodDummy.position.set(p.x, p.y + 1.42 + bob, p.z);
          lodDummy.updateMatrix();
          pedLodHeadInst.setMatrixAt(pi, lodDummy.matrix);
        }
        continue;
      }

      pedLodBodyInst.setMatrixAt(pi, zeroMat);
      pedLodHeadInst.setMatrixAt(pi, zeroMat);
      setCulledGroupVisible(p.group, pedInFrustum && !pedOccluded);
      const surf = getRoadSurface(p.x, p.z);
      const floorY = surf.onLand ? surf.y : 0;

      // Dead civilian stays on the ground for 5 full minutes (300s) unless Clear Props is clicked!
      if (p.aiState === 'dead' || p.deadTimer > 0) {
        p.deadTimer = Math.max(0, p.deadTimer - dt);
        p.vy -= 22 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(floorY + 0.12, p.y + p.vy * dt);
        p.z += p.vz * dt;
        if (p.y <= floorY + 0.13) {
          p.vx *= 0.72;
          p.vz *= 0.72;
          p.vy = 0;
        }
        p.group.position.set(p.x, p.y, p.z);
        p.group.rotation.set(Math.PI / 2, p.yaw, 0);
        p.statusMarker.visible = false;
        p.phoneMesh.visible = false;
        p.umbrella.visible = false;
        if (p.deadTimer <= 0 && earthActive) {
          p.aiState = 'stroll';
          p.x = p.spawnX;
          p.z = p.spawnZ;
          p.y = getRoadSurface(p.x, p.z).y;
          p.group.rotation.set(0, p.yaw, 0);
        }
        continue;
      }

      if (p.knockedDown > 0) {
        p.knockedDown = Math.max(0, p.knockedDown - dt);
        p.aiState = 'knockdown';
        p.statusMarker.visible = false;
        p.phoneMesh.visible = false;
        p.vy -= 22 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(floorY + 0.14, p.y + p.vy * dt);
        p.z += p.vz * dt;
        if (p.y <= floorY + 0.15) {
          p.vx *= 0.8;
          p.vz *= 0.8;
          p.vy = 0;
        }
        p.group.position.set(p.x, p.y, p.z);
        p.group.rotation.set(Math.PI / 2, p.yaw, 0);
        p.leftLeg.rotation.x = 0.15;
        p.rightLeg.rotation.x = -0.15;
        p.leftKnee.rotation.x = 0.25;
        p.rightKnee.rotation.x = 0.2;
        continue;
      }

      const ai = stepPedestrianAi({
        state: p.aiState,
        x: p.x,
        z: p.z,
        yaw: p.yaw,
        fleeTimer: p.fleeTimer,
        knockedDown: p.knockedDown,
        deadTimer: p.deadTimer,
        notoriety,
        snitchTimer: p.snitchTimer,
        canSnitch: p.canSnitch,
        hasSnitched: p.hasSnitched,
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
      p.snitchTimer = ai.snitchTimer;
      p.yaw = ai.targetYaw;
      if (ai.snitchCompleted) {
        p.hasSnitched = true;
        if (onCivilianSnitch) onCivilianSnitch(p.x, p.z);
      }
      if (ai.state === 'panic_flee' || ai.state === 'snitch_call') fleeingNow++;

      // --- Crowd group behaviour: 0-star photo crews & hailers gather as loose clusters ---
      p.cameraPulse = Math.max(0, p.cameraPulse - dt);
      let spd = p.baseSpeed * ai.speedMult;
      let groupPhoto = false;
      let groupHail = false;
      if (p.groupId >= 0) {
        const g = crowdGroups[p.groupId];
        if (!g.active) {
          p.groupId = -1;
        } else if (
          p.fleeTimer > 0 ||
          ai.state === 'panic_flee' ||
          ai.state === 'snitch_call' ||
          ai.state === 'dead' ||
          ai.state === 'knockdown'
        ) {
          // Cel's notoriety rose or a shockwave spooked them: the whole cluster panics.
          panicCrowdGroup(g, Math.max(p.fleeTimer, 6.5));
        } else if (g.activity === 'photo' || g.activity === 'hail') {
          const slot = p.groupSlot >= 0 && p.groupSlot < MAX_GROUP_MEMBERS ? p.groupSlot : 0;
          const tx = g.anchorX + g.slotX[slot];
          const tz = g.anchorZ + g.slotZ[slot];
          const tdx = tx - p.x;
          const tdz = tz - p.z;
          groupPhoto = g.activity === 'photo';
          groupHail = !groupPhoto;
          if (tdx * tdx + tdz * tdz > 0.6) {
            // Drift into the loose huddle around the group anchor.
            p.yaw = Math.atan2(tdx, tdz);
            spd = Math.min(2.1, p.baseSpeed * 0.85);
          } else {
            // Framed up: stop and face Cel for the photo / fan moment.
            p.yaw = Math.atan2(playerX - p.x, playerZ - p.z);
            spd = 0;
          }
        } else if (g.activity === 'walk' && ai.state === 'stroll') {
          // Loose cohesion: drift back toward the leader when the group stretches out.
          const cdx = g.anchorX - p.x;
          const cdz = g.anchorZ - p.z;
          if (cdx * cdx + cdz * cdz > 49) p.yaw = Math.atan2(cdx, cdz);
        }
      }
      if (spd > 0.01) {
        const nextX = p.x + Math.sin(p.yaw) * spd * dt;
        const nextZ = p.z + Math.cos(p.yaw) * spd * dt;
        const nextSurf = getRoadSurface(nextX, nextZ);
        let blockedByCar = false;
        for (let vi = 0; vi < vehicles.length; vi++) {
          const v = vehicles[vi];
          const dx = nextX - v.x;
          const dz = nextZ - v.z;
          if (dx > 4.2 || dx < -4.2 || dz > 4.2 || dz < -4.2) continue;
          if (Math.abs(v.y - p.y) > 2.5) continue;
          if (dx * dx + dz * dz < 11.5) {
            blockedByCar = true;
            break;
          }
        }
        if (nextSurf.onLand && !nextSurf.onBridge && !blockedByCar) {
          p.x = nextX;
          p.z = nextZ;
        } else {
          // Turn cleanly away from ocean shoreline or vehicles so pedestrians never clip through cars!
          p.yaw += Math.PI * 0.78;
        }
      }

      const finalSurf = getRoadSurface(p.x, p.z);
      p.y = finalSurf.onLand ? finalSurf.y : floorY;
      p.group.position.set(p.x, p.y, p.z);
      p.group.rotation.set(0, p.yaw, 0);

      // Contextual indicator & phone visibility
      p.phoneMesh.visible = ai.state === 'snitch_call' || groupPhoto;
      const showMarker =
        !groupPhoto && (ai.state === 'panic_flee' || ai.state === 'snitch_call' || ai.state === 'cheer' || groupHail);
      p.statusMarker.visible = showMarker;
      if (showMarker) {
        const mMat = p.statusMarker.material as THREE.MeshBasicMaterial;
        mMat.color.setHex(
          ai.state === 'cheer' || groupHail ? 0x34d399 : ai.state === 'snitch_call' ? 0x38bdf8 : 0xff4d6d,
        );
        p.statusMarker.rotation.y = elapsed * (ai.state === 'snitch_call' ? 10 : 5);
        p.statusMarker.position.y = 2.06 + Math.sin(elapsed * 12 + p.walkPhase) * 0.08;
      }
      if (ai.state === 'panic_flee' || ai.state === 'snitch_call' || groupPhoto) {
        p.umbrella.visible = false;
      }

      // Ground-anchored natural articulated animation (Sodium culled when behind camera!)
      if (!pedInFrustum) {
        if (spd > 0.05) p.walkPhase += dt * spd * 3.1;
      } else if (ai.state === 'snitch_call') {
        // Witness holds glowing phone right up to ear, nervously glancing at Cel!
        p.torsoGroup.position.y = 0.84 + Math.sin(elapsed * 5 + p.walkPhase) * 0.012;
        p.torsoGroup.rotation.x = -0.05;
        p.leftLeg.rotation.x = 0.06;
        p.rightLeg.rotation.x = -0.06;
        p.leftKnee.rotation.x = 0.1;
        p.rightKnee.rotation.x = 0.1;
        p.rightArm.rotation.x = -2.15;
        p.rightArm.rotation.z = 0.35;
        p.leftArm.rotation.x = -0.55;
        p.leftArm.rotation.z = -0.15;
        p.headGroup.rotation.y = Math.sin(elapsed * 4) * 0.22;
      } else if (groupPhoto && spd < 0.05) {
        // 0-Star Photographers: both hands up framing a smartphone shot of Cel (+ shutter recoil!)
        const recoil = p.cameraPulse * 3.6;
        p.torsoGroup.position.y = 0.84 + Math.sin(elapsed * 6.2 + p.walkPhase) * 0.012;
        p.torsoGroup.rotation.x = -0.07 - recoil * 0.06;
        p.leftLeg.rotation.x = 0.06;
        p.rightLeg.rotation.x = -0.06;
        p.leftKnee.rotation.x = 0.1;
        p.rightKnee.rotation.x = 0.1;
        p.leftArm.rotation.x = -1.68 + recoil * 0.22;
        p.rightArm.rotation.x = -1.68 - recoil * 0.22;
        p.leftArm.rotation.z = -0.42;
        p.rightArm.rotation.z = 0.42;
        p.headGroup.rotation.y = Math.sin(elapsed * 2.4 + p.walkPhase) * 0.06;
      } else if ((ai.state === 'cheer' || groupHail) && spd < 0.05) {
        // 0-Star Fans: joyfully waving both arms overhead & bouncing!
        const bounce = Math.abs(Math.sin(elapsed * 7.5 + p.walkPhase));
        p.torsoGroup.position.y = 0.84 + bounce * 0.07;
        p.torsoGroup.rotation.x = -0.08;
        p.leftLeg.rotation.x = -bounce * 0.12;
        p.rightLeg.rotation.x = -bounce * 0.12;
        p.leftKnee.rotation.x = bounce * 0.24;
        p.rightKnee.rotation.x = bounce * 0.24;
        p.leftArm.rotation.x = -2.6 + Math.sin(elapsed * 11 + p.walkPhase) * 0.35;
        p.rightArm.rotation.x = -2.6 - Math.sin(elapsed * 11 + p.walkPhase) * 0.35;
        p.leftArm.rotation.z = 0.35;
        p.rightArm.rotation.z = -0.35;
        p.headGroup.rotation.y = 0;
      } else if (spd > 0.05) {
        const isFlee = ai.state === 'panic_flee';
        p.walkPhase += dt * spd * 3.1;
        const swing = Math.sin(p.walkPhase) * (isFlee ? 0.82 : 0.45);
        p.torsoGroup.position.y = 0.84 + Math.abs(Math.cos(p.walkPhase)) * (isFlee ? 0.05 : 0.022);
        p.torsoGroup.rotation.x = isFlee ? 0.24 : 0.06;
        p.leftLeg.rotation.x = swing;
        p.rightLeg.rotation.x = -swing;
        p.leftKnee.rotation.x = Math.max(0.04, -swing * 0.95);
        p.rightKnee.rotation.x = Math.max(0.04, swing * 0.95);
        if (ai.armsRaised) {
          p.leftArm.rotation.x = -2.45 + Math.sin(p.walkPhase * 1.3) * 0.32;
          p.rightArm.rotation.x = -2.45 - Math.sin(p.walkPhase * 1.3) * 0.32;
          p.leftArm.rotation.z = 0.32;
          p.rightArm.rotation.z = -0.32;
        } else {
          p.leftArm.rotation.x = -swing * 0.78;
          p.rightArm.rotation.x = swing * 0.78;
          p.leftArm.rotation.z = 0.05;
          p.rightArm.rotation.z = -0.05;
        }
        p.headGroup.rotation.y = 0;
      } else {
        // 1-Star Wary Watch: guarded posture studying Cel from a safe distance
        p.torsoGroup.position.y = 0.84 + Math.sin(elapsed * 2.2 + p.walkPhase) * 0.008;
        p.torsoGroup.rotation.x = -0.04;
        p.leftLeg.rotation.x = 0.05;
        p.rightLeg.rotation.x = -0.05;
        p.leftKnee.rotation.x = 0.08;
        p.rightKnee.rotation.x = 0.08;
        p.leftArm.rotation.x = -0.42;
        p.rightArm.rotation.x = -0.42;
        p.leftArm.rotation.z = -0.22;
        p.rightArm.rotation.z = 0.22;
        p.headGroup.rotation.y = Math.sin(elapsed * 1.8 + p.walkPhase) * 0.14;
      }
    }
    pedLodBodyInst.instanceMatrix.needsUpdate = true;
    pedLodHeadInst.instanceMatrix.needsUpdate = true;
    panickedCount = fleeingNow;
    activePowerEvent.active = false;

    // 4. Update Pooled Spark / Shard Particles (velocity-stretched for cinematic flair!)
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
      const spd = Math.hypot(slot.vx, slot.vy, slot.vz);
      dummy.position.set(slot.x, slot.y, slot.z);
      dummy.rotation.set(slot.age * slot.rotSpeed, slot.age * slot.rotSpeed * 0.7, 0);
      const streak = Math.min(2.6, 1 + spd * 0.08);
      dummy.scale.set(slot.scale * u * 0.72, slot.scale * u * streak, slot.scale * u * 0.72);
      dummy.updateMatrix();
      pInst.setMatrixAt(i, dummy.matrix);
    }
    if (anyDirty) pInst.instanceMatrix.needsUpdate = true;

    // 4B. Fade the pooled camera flashes from starstruck 0-star photo crowds
    for (let fi = 0; fi < FLASH_POOL_SIZE; fi++) {
      const flash = cameraFlashes[fi];
      if (!flash.active) continue;
      flash.age += dt;
      const fu = flash.age / flash.life;
      if (fu >= 1) {
        flash.active = false;
        flash.sprite.visible = false;
        flash.mat.opacity = 0;
        continue;
      }
      flash.mat.opacity = (1 - fu) * (1 - fu);
      const fScale = flash.baseScale * (0.6 + fu * 1.25);
      flash.sprite.scale.set(fScale, fScale, fScale);
    }

    // 5B. Update Falling Civilians ejected from collapsing buildings!
    for (let i = 0; i < fallingCivilians.length; i++) {
      const fc = fallingCivilians[i];
      if (!fc.active) continue;
      fc.life -= dt;
      if (fc.life <= 0) {
        fc.active = false;
        fc.ped.group.visible = false;
        continue;
      }
      if (!fc.grounded) {
        fc.vy -= 26 * dt;
        fc.x += fc.vx * dt;
        fc.y += fc.vy * dt;
        fc.z += fc.vz * dt;
        fc.rotX += fc.rxVel * dt;
        fc.rotZ += fc.rzVel * dt;
        // Dramatic flailing limbs while tumbling!
        const flail = Math.sin(elapsed * 18 + i) * 1.1;
        fc.ped.leftArm.rotation.x = -2.4 + flail;
        fc.ped.rightArm.rotation.x = -2.4 - flail;
        fc.ped.leftLeg.rotation.x = flail * 0.7;
        fc.ped.rightLeg.rotation.x = -flail * 0.7;

        const surf = getRoadSurface(fc.x, fc.z);
        const floorY = surf.onLand ? surf.y + 0.16 : -2.5;
        if (fc.y <= floorY) {
          fc.y = floorY;
          fc.grounded = true;
          fc.rotX = Math.PI * 0.5;
          fc.vx = 0;
          fc.vy = 0;
          fc.vz = 0;
          spawnBurst(fc.x, floorY + 0.2, fc.z, 4, 0x9ca3af, 0.5, 0.55);
        }
        fc.ped.group.position.set(fc.x, fc.y, fc.z);
        fc.ped.group.rotation.set(fc.rotX, 0, fc.rotZ);
      }
    }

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

  // Identity container root: visible entity groups opt into matrix updates;
  // hidden groups stay frozen without this root forcing their subtree.
  root.matrixAutoUpdate = false;
  root.matrixWorldNeedsUpdate = false;

  return {
    root,
    vehicles,
    helicopters,
    pedestrians,
    crowdGroups,
    get panickedCount() {
      return panickedCount;
    },
    spawnBurst,
    spawnShockwave,
    spawnFallingCivilians,
    damageVehicle,
    damageHelicopter,
    panicPedestriansNear,
    panicTrafficNear,
    calmPedestriansNear,
    setRainUmbrellas,
    setParticleScale: (mult: number) => {
      particleScaleMult = Math.max(0.25, Math.min(1.6, mult));
    },
    setCrowdDensity: (density: number) => {
      crowdDensity = Math.max(0.35, Math.min(1.0, density));
      activePedLimit = Math.max(12, Math.round(pedestrians.length * crowdDensity));
      const pedLimit = activePedLimit;
      for (let i = 0; i < pedestrians.length; i++) {
        const active = i < pedLimit;
        if (!active && !pedestrians[i].consumed) {
          pedestrians[i].group.visible = false;
        }
      }
      const vehLimit = Math.max(16, Math.round(vehicles.length * crowdDensity));
      for (let i = 0; i < vehicles.length; i++) {
        if (i >= vehLimit && !vehicles[i].hijacked && !vehicles[i].isInterceptor) {
          vehicles[i].group.visible = false;
        }
      }
    },
    spawnPoliceInterceptor,
    clearProps,
    setEarthOnlyMode,
    isEarthOnlyMode: () => earthActive,
    update,
    dispose: () => {
      scene.remove(root);
      pGeo.dispose();
      pMat.dispose();
      shockGeo.dispose();
      for (let fi = 0; fi < cameraFlashes.length; fi++) cameraFlashes[fi].mat.dispose();
      cameraFlashTex.dispose();
    },
  };
}

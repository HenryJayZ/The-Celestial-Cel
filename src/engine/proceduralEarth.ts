import * as THREE from 'three';
import { AABB, SpatialHashGrid } from '../game/spatialGrid';
import {
  computeChunkGridRadius,
  evalProceduralEarthBiome,
  ProceduralEarthBiome,
} from '../game/worldMath';
import { patchMaterialWithCraterClip } from './craterSystem';
import { CityTextures } from './textures';

export interface ProceduralBuildingEntry {
  id: string;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  chunkKey: string;
}

interface ProceduralAmbientCar {
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  axis: 'x' | 'z';
  dir: 1 | -1;
  speed: number;
  minBound: number;
  maxBound: number;
}

interface ProceduralAmbientPed {
  mesh: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  phase: number;
  cx: number;
  cz: number;
  wanderR: number;
}

interface ProceduralChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  buildings: ProceduralBuildingEntry[];
  cars: ProceduralAmbientCar[];
  peds: ProceduralAmbientPed[];
  colliderIds: string[];
  disposables: THREE.BufferGeometry[];
  ownedMats: THREE.Material[];
}

export interface ProceduralEarthWorld {
  root: THREE.Group;
  isActive: () => boolean;
  setActive: (active: boolean) => void;
  setRenderDistance: (dist: number) => void;
  getGridRadius: () => number;
  sampleHeight: (x: number, z: number) => number;
  getBiomeAt: (x: number, z: number) => ProceduralEarthBiome;
  damageBuilding: (id: string, amount: number, onCollapse?: (x: number, y: number, z: number) => void) => boolean;
  clearAll: () => void;
  update: (dt: number, px: number, pz: number, frustum?: THREE.Frustum | null) => void;
  dispose: () => void;
}

const CHUNK_SIZE = 120;
const CHUNK_SEGS_NEAR = 20;
const CHUNK_SEGS_FAR = 10;

function chunkHash(cx: number, cz: number, idx: number): number {
  const n = Math.sin(cx * 91.7 + cz * 283.3 + idx * 19.31) * 43758.5453123;
  return n - Math.floor(n);
}

export function createProceduralEarth(
  scene: THREE.Scene,
  grid: SpatialHashGrid,
  textures: CityTextures,
  isSoftwareGl: boolean,
  colliderHooks?: { insert: (box: AABB) => void; remove: (id: string) => void },
): ProceduralEarthWorld {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  let active = false;
  let gridRadius = computeChunkGridRadius(960);
  const chunks = new Map<string, ProceduralChunk>();
  const buildingById = new Map<string, ProceduralBuildingEntry>();

  const terrainMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
    }),
  );

  const roadMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0x1e2230,
      map: textures.asphaltMap,
      roughness: 0.68,
      metalness: 0.08,
    }),
  );

  const sidewalkMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0x9aa3b2,
      map: textures.sidewalkMap,
      roughness: 0.84,
      metalness: 0.04,
    }),
  );

  const towerMat = new THREE.MeshStandardMaterial({
    map: textures.glassTowerMap,
    normalMap: textures.glassTowerNormal,
    emissive: 0xffffff,
    emissiveMap: textures.glassTowerEmissive,
    emissiveIntensity: 0.55,
    roughness: 0.32,
    metalness: 0.35,
  });

  const brickTowerMat = new THREE.MeshStandardMaterial({
    map: textures.brickFacadeMap,
    normalMap: textures.brickFacadeNormal,
    roughness: 0.78,
    metalness: 0.08,
  });

  const viceTowerMat = new THREE.MeshStandardMaterial({
    map: textures.viceArtDecoMap,
    normalMap: textures.viceArtDecoNormal,
    emissive: 0xffffff,
    emissiveMap: textures.viceArtDecoEmissive,
    emissiveIntensity: 0.48,
    roughness: 0.55,
    metalness: 0.14,
  });

  const neonCrownMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x06b6d4,
    emissiveIntensity: 1.0,
    roughness: 0.3,
  });

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.9 });
  const pineLeafMat = new THREE.MeshStandardMaterial({ color: 0x1f5f35, roughness: 0.84 });
  const oakLeafMat = new THREE.MeshStandardMaterial({ color: 0x3b8a3f, roughness: 0.82 });
  const bushLeafMat = new THREE.MeshStandardMaterial({ color: 0x2e753b, roughness: 0.86 });
  const palmLeafMat = new THREE.MeshStandardMaterial({ color: 0x519e3c, roughness: 0.78 });
  const boulderMat = new THREE.MeshStandardMaterial({ color: 0x676f7e, roughness: 0.92, metalness: 0.04 });
  const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 });
  const lampBulbMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  const crosswalkMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });

  // Shared tree, bush, streetlight & boulder geometries
  const treeTrunkGeo = new THREE.CylinderGeometry(0.26, 0.42, 3.2, 6);
  treeTrunkGeo.translate(0, 1.6, 0);
  const pineCrownGeo = new THREE.ConeGeometry(2.15, 5.4, 7);
  pineCrownGeo.translate(0, 5.2, 0);
  const oakCrownGeo = new THREE.DodecahedronGeometry(2.35, 1);
  oakCrownGeo.translate(0, 4.7, 0);
  const bushCrownGeo = new THREE.DodecahedronGeometry(1.15, 1);
  bushCrownGeo.translate(0, 0.72, 0);
  const palmFrondGeo = new THREE.ConeGeometry(2.5, 1.8, 6);
  palmFrondGeo.translate(0, 4.2, 0);
  const boulderGeo = new THREE.DodecahedronGeometry(1.15, 0);
  const lampPoleGeo = new THREE.CylinderGeometry(0.11, 0.16, 6.2, 6);
  lampPoleGeo.translate(0, 3.1, 0);
  const lampHeadGeo = new THREE.BoxGeometry(0.95, 0.22, 0.45);
  lampHeadGeo.translate(0.38, 6.15, 0);
  const crosswalkStripeGeo = new THREE.PlaneGeometry(0.75, 2.8);
  crosswalkStripeGeo.rotateX(-Math.PI / 2);

  // Shared ambient traffic & citizen geometries + pooled palette materials (Sodium-style zero redundant shader builds)
  const carChassisGeo = new THREE.BoxGeometry(1.9, 0.72, 4.1);
  const carCabinGeo = new THREE.BoxGeometry(1.62, 0.56, 2.05);
  const carGlassMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.18, metalness: 0.4 });
  const pedTorsoGeo = new THREE.BoxGeometry(0.42, 0.62, 0.24);
  const pedHeadGeo = new THREE.SphereGeometry(0.16, 7, 7);
  const pedLegGeo = new THREE.BoxGeometry(0.14, 0.56, 0.16);
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6be9e, roughness: 0.68 });
  const trouserMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });

  const CAR_PALETTE = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xe2e8f0, 0xa855f7];
  const SHIRT_PALETTE = [0xf43f5e, 0x0ea5e9, 0xeab308, 0x14b8a6, 0xf8fafc, 0xc084fc];
  const carMatPool = CAR_PALETTE.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.28, metalness: 0.55 }),
  );
  const shirtMatPool = SHIRT_PALETTE.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 }),
  );

  const biomePalette: Record<ProceduralEarthBiome, THREE.Color> = {
    ocean: new THREE.Color(0x0f3b68),
    beach: new THREE.Color(0xe5d39b),
    plains: new THREE.Color(0x3f8f47),
    forest: new THREE.Color(0x236636),
    desert: new THREE.Color(0xdcb46b),
    mountains: new THREE.Color(0x707887),
    city: new THREE.Color(0x2e3345),
  };
  const snowPeakColor = new THREE.Color(0xf1f5f9);
  const roadColor = new THREE.Color(0x161924);
  const workColor = new THREE.Color();

  const buildChunk = (cx: number, cz: number, isFarRing: boolean): ProceduralChunk => {
    const key = `${cx},${cz}`;
    const group = new THREE.Group();
    const ox = cx * CHUNK_SIZE;
    const oz = cz * CHUNK_SIZE;
    const centerX = ox + CHUNK_SIZE * 0.5;
    const centerZ = oz + CHUNK_SIZE * 0.5;

    const disposables: THREE.BufferGeometry[] = [];
    const ownedMats: THREE.Material[] = [];
    const buildings: ProceduralBuildingEntry[] = [];
    const cars: ProceduralAmbientCar[] = [];
    const peds: ProceduralAmbientPed[] = [];
    const colliderIds: string[] = [];

    const segs = isFarRing ? CHUNK_SEGS_FAR : CHUNK_SEGS_NEAR;
    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(posAttr.count * 3);

    const pineTransforms: Array<{ x: number; y: number; z: number; scale: number }> = [];
    const oakTransforms: Array<{ x: number; y: number; z: number; scale: number }> = [];
    const bushTransforms: Array<{ x: number; y: number; z: number; scale: number }> = [];
    const palmTransforms: Array<{ x: number; y: number; z: number; scale: number }> = [];
    const boulderTransforms: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];

    let cityVertexCount = 0;
    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i);
      const lz = posAttr.getZ(i);
      const wx = centerX + lx;
      const wz = centerZ + lz;
      const sample = evalProceduralEarthBiome(wx, wz);
      posAttr.setY(i, sample.height);

      workColor.copy(biomePalette[sample.biome]);
      if (sample.biome === 'city') {
        cityVertexCount++;
        if (sample.isRoad) workColor.copy(roadColor);
      } else if (sample.biome === 'mountains' && sample.height > 58) {
        const snowMix = Math.min(1, (sample.height - 58) / 28);
        workColor.lerp(snowPeakColor, snowMix);
      }
      cols[i * 3] = workColor.r;
      cols[i * 3 + 1] = workColor.g;
      cols[i * 3 + 2] = workColor.b;

      if (!isFarRing) {
        if (
          (sample.biome === 'forest' || sample.biome === 'plains') &&
          i % (sample.biome === 'forest' ? (isSoftwareGl ? 5 : 3) : 9) === 0
        ) {
          const jx = (chunkHash(cx, cz, i * 3 + 1) - 0.5) * 4.8;
          const jz = (chunkHash(cx, cz, i * 3 + 2) - 0.5) * 4.8;
          const th = evalProceduralEarthBiome(wx + jx, wz + jz);
          if (th.biome === 'forest' || th.biome === 'plains') {
            const scale = 0.78 + chunkHash(cx, cz, i * 3 + 3) * 0.72;
            const species = chunkHash(cx, cz, i * 5 + 7);
            if (species > 0.45) {
              oakTransforms.push({ x: wx + jx, y: th.height, z: wz + jz, scale });
            } else {
              pineTransforms.push({ x: wx + jx, y: th.height, z: wz + jz, scale });
            }
            if (chunkHash(cx, cz, i * 5 + 9) > 0.35) {
              bushTransforms.push({
                x: wx + jx + 1.8,
                y: th.height,
                z: wz + jz - 1.5,
                scale: 0.72 + chunkHash(cx, cz, i * 7 + 4) * 0.65,
              });
            }
          }
        } else if ((sample.biome === 'forest' || sample.biome === 'plains') && i % 7 === 0) {
          bushTransforms.push({
            x: wx,
            y: sample.height,
            z: wz,
            scale: 0.7 + chunkHash(cx, cz, i * 9 + 1) * 0.75,
          });
        } else if ((sample.biome === 'desert' || sample.biome === 'beach') && i % 16 === 0) {
          const jx = (chunkHash(cx, cz, i * 3 + 4) - 0.5) * 4.0;
          const jz = (chunkHash(cx, cz, i * 3 + 5) - 0.5) * 4.0;
          const th = evalProceduralEarthBiome(wx + jx, wz + jz);
          if (th.biome === 'desert' || th.biome === 'beach') {
            palmTransforms.push({
              x: wx + jx,
              y: th.height,
              z: wz + jz,
              scale: 0.75 + chunkHash(cx, cz, i * 7 + 2) * 0.55,
            });
          }
        } else if (sample.biome === 'mountains' && i % 14 === 0 && sample.height > 12) {
          boulderTransforms.push({
            x: wx,
            y: sample.height - 0.25,
            z: wz,
            scale: 0.7 + chunkHash(cx, cz, i * 11) * 1.4,
            rot: chunkHash(cx, cz, i * 13) * Math.PI,
          });
        }
      }
    }

    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    disposables.push(geo);

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.position.set(centerX, 0, centerZ);
    mesh.receiveShadow = true;
    group.add(mesh);

    const addTreeBatch = (
      list: Array<{ x: number; y: number; z: number; scale: number }>,
      crownGeo: THREE.BufferGeometry,
      crownMat: THREE.Material,
    ) => {
      if (list.length === 0) return;
      const trunks = new THREE.InstancedMesh(treeTrunkGeo, trunkMat, list.length);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, list.length);
      const dum = new THREE.Object3D();
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        dum.position.set(t.x, t.y, t.z);
        dum.rotation.set(0, t.x * 0.37 + t.z * 0.19, 0);
        dum.scale.setScalar(t.scale);
        dum.updateMatrix();
        trunks.setMatrixAt(i, dum.matrix);
        crowns.setMatrixAt(i, dum.matrix);
      }
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      group.add(trunks, crowns);
    };

    addTreeBatch(pineTransforms, pineCrownGeo, pineLeafMat);
    addTreeBatch(oakTransforms, oakCrownGeo, oakLeafMat);
    addTreeBatch(palmTransforms, palmFrondGeo, palmLeafMat);

    if (bushTransforms.length > 0) {
      const bushes = new THREE.InstancedMesh(bushCrownGeo, bushLeafMat, bushTransforms.length);
      const dum = new THREE.Object3D();
      for (let i = 0; i < bushTransforms.length; i++) {
        const b = bushTransforms[i];
        dum.position.set(b.x, b.y, b.z);
        dum.rotation.set(0, b.x * 0.51 + b.z * 0.27, 0);
        dum.scale.set(b.scale * 1.15, b.scale * 0.85, b.scale);
        dum.updateMatrix();
        bushes.setMatrixAt(i, dum.matrix);
      }
      bushes.instanceMatrix.needsUpdate = true;
      bushes.computeBoundingSphere();
      group.add(bushes);
    }

    if (boulderTransforms.length > 0) {
      const rocks = new THREE.InstancedMesh(boulderGeo, boulderMat, boulderTransforms.length);
      const dum = new THREE.Object3D();
      for (let i = 0; i < boulderTransforms.length; i++) {
        const b = boulderTransforms[i];
        dum.position.set(b.x, b.y, b.z);
        dum.rotation.set(b.rot * 0.5, b.rot, 0);
        dum.scale.set(b.scale * 1.2, b.scale * 0.8, b.scale);
        dum.updateMatrix();
        rocks.setMatrixAt(i, dum.matrix);
      }
      rocks.instanceMatrix.needsUpdate = true;
      rocks.computeBoundingSphere();
      group.add(rocks);
    }

    // Procedural City Blocks: Textured Roads, Sidewalks, Skyscrapers, Cars & Strolling Citizens
    const roadThreshold = isFarRing ? 4 : 18;
    if (cityVertexCount > roadThreshold) {
      const cellSize = 48;
      const startCellX = Math.floor(ox / cellSize);
      const endCellX = Math.floor((ox + CHUNK_SIZE - 0.1) / cellSize);
      const startCellZ = Math.floor(oz / cellSize);
      const endCellZ = Math.floor((oz + CHUNK_SIZE - 0.1) / cellSize);

      if (!isFarRing) {
        const roadStrip = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, 1, 1);
        roadStrip.rotateX(-Math.PI / 2);
        disposables.push(roadStrip);
        const roadOverlay = new THREE.Mesh(roadStrip, roadMat);
        roadOverlay.position.set(centerX, 3.63, centerZ);
        roadOverlay.receiveShadow = true;
        group.add(roadOverlay);
      }

      for (let gx = startCellX; gx <= endCellX; gx++) {
        for (let gz = startCellZ; gz <= endCellZ; gz++) {
          const blockCenterX = gx * cellSize + 29.25;
          const blockCenterZ = gz * cellSize + 29.25;
          if (
            blockCenterX < ox ||
            blockCenterX >= ox + CHUNK_SIZE ||
            blockCenterZ < oz ||
            blockCenterZ >= oz + CHUNK_SIZE
          ) {
            continue;
          }
          const bEval = evalProceduralEarthBiome(blockCenterX, blockCenterZ);
          if (bEval.biome !== 'city') continue;

          if (!isFarRing) {
            const padGeo = new THREE.BoxGeometry(35.5, 0.36, 35.5);
            disposables.push(padGeo);
            const pad = new THREE.Mesh(padGeo, sidewalkMat);
            pad.position.set(blockCenterX, 3.6 + 0.18, blockCenterZ);
            pad.receiveShadow = true;
            group.add(pad);
          }

          const hRand = chunkHash(gx, gz, 77);
          const styleSeed = chunkHash(gx, gz, 51);
          const bh = 18 + Math.floor(hRand * 58);
          const bw = 18 + chunkHash(gx, gz, 88) * 11;
          const bd = 18 + chunkHash(gx, gz, 99) * 11;
          const bGeo = new THREE.BoxGeometry(bw, bh, bd);
          disposables.push(bGeo);

          const chosenMat =
            styleSeed > 0.62 ? towerMat : styleSeed > 0.28 ? viceTowerMat : brickTowerMat;
          const bMesh = new THREE.Mesh(bGeo, chosenMat);
          const baseY = 3.92;
          bMesh.position.set(blockCenterX, baseY + bh * 0.5, blockCenterZ);
          bMesh.castShadow = !isSoftwareGl && !isFarRing;
          bMesh.receiveShadow = true;
          group.add(bMesh);

          if (!isFarRing && bh > 44) {
            const setbackH = Math.round(bh * 0.22);
            const setbackGeo = new THREE.BoxGeometry(bw * 0.62, setbackH, bd * 0.62);
            disposables.push(setbackGeo);
            const setback = new THREE.Mesh(setbackGeo, chosenMat);
            setback.position.set(blockCenterX, baseY + bh + setbackH * 0.5, blockCenterZ);
            group.add(setback);

            const crownGeo = new THREE.BoxGeometry(bw * 0.66, 0.72, bd * 0.66);
            disposables.push(crownGeo);
            const crown = new THREE.Mesh(crownGeo, neonCrownMat);
            crown.position.set(blockCenterX, baseY + bh + setbackH + 0.36, blockCenterZ);
            group.add(crown);
          } else if (!isFarRing && bh > 28) {
            const crownGeo = new THREE.BoxGeometry(bw * 0.92, 0.65, bd * 0.92);
            disposables.push(crownGeo);
            const crown = new THREE.Mesh(crownGeo, neonCrownMat);
            crown.position.set(blockCenterX, baseY + bh + 0.32, blockCenterZ);
            group.add(crown);
          }

          if (!isFarRing) {
            // Corner streetlight + sidewalk intersection zebra dashes
            const lampY = 3.96;
            const lampX = blockCenterX - 16.4;
            const lampZ = blockCenterZ - 16.4;
            const pole = new THREE.Mesh(lampPoleGeo, lampPoleMat);
            pole.position.set(lampX, lampY, lampZ);
            const bulb = new THREE.Mesh(lampHeadGeo, lampBulbMat);
            bulb.position.set(lampX, lampY, lampZ);
            group.add(pole, bulb);

            for (let si = -1; si <= 1; si++) {
              const stripe = new THREE.Mesh(crosswalkStripeGeo, crosswalkMat);
              stripe.position.set(gx * cellSize + 5.25 + si * 2.1, 3.66, gz * cellSize + 10.6);
              group.add(stripe);
            }
          }

          const bid = `pe_b_${gx}_${gz}`;
          const colId = `pe_col_${gx}_${gz}`;
          const maxHp = 180 + bh * 5;
          const entry: ProceduralBuildingEntry = {
            id: bid,
            mesh: bMesh,
            x: blockCenterX,
            y: baseY,
            z: blockCenterZ,
            w: bw,
            h: bh,
            d: bd,
            hp: maxHp,
            maxHp,
            destroyed: false,
            chunkKey: key,
          };
          buildings.push(entry);
          buildingById.set(bid, entry);
          colliderIds.push(colId);

          const box: AABB = {
            id: colId,
            buildingId: bid,
            minX: blockCenterX - bw * 0.5,
            maxX: blockCenterX + bw * 0.5,
            minY: baseY,
            maxY: baseY + bh,
            minZ: blockCenterZ - bd * 0.5,
            maxZ: blockCenterZ + bd * 0.5,
            tag: 'building',
            destructible: true,
          };
          grid.insert(box);
          colliderHooks?.insert(box);

          // Spawn lively street cars & pedestrians along active nearby city avenues
          if (!isFarRing && chunkHash(gx, gz, 105) > 0.42) {
            const onXAxis = chunkHash(gx, gz, 106) > 0.5;
            const dir: 1 | -1 = chunkHash(gx, gz, 107) > 0.5 ? 1 : -1;
            const laneRoad = gx * cellSize + 5.25;
            const crossRoad = gz * cellSize + 5.25;
            const carMat = carMatPool[Math.floor(chunkHash(gx, gz, 108) * carMatPool.length) % carMatPool.length];

            const carGroup = new THREE.Group();
            const chassis = new THREE.Mesh(carChassisGeo, carMat);
            chassis.position.y = 0.52;
            const cabin = new THREE.Mesh(carCabinGeo, carGlassMat);
            cabin.position.set(0, 1.05, -0.15);
            carGroup.add(chassis, cabin);

            const cxPos = onXAxis ? blockCenterX : laneRoad + dir * 2.1;
            const czPos = onXAxis ? crossRoad + dir * 2.1 : blockCenterZ;
            carGroup.position.set(cxPos, 3.65, czPos);
            carGroup.rotation.y = onXAxis ? (dir === 1 ? Math.PI * 0.5 : -Math.PI * 0.5) : dir === 1 ? 0 : Math.PI;
            group.add(carGroup);

            cars.push({
              mesh: carGroup,
              x: cxPos,
              y: 3.65,
              z: czPos,
              axis: onXAxis ? 'x' : 'z',
              dir,
              speed: 9 + chunkHash(gx, gz, 109) * 7,
              minBound: ox + 4,
              maxBound: ox + CHUNK_SIZE - 4,
            });
            if (!onXAxis) {
              cars[cars.length - 1].minBound = oz + 4;
              cars[cars.length - 1].maxBound = oz + CHUNK_SIZE - 4;
            }
          }

          if (!isFarRing && chunkHash(gx, gz, 111) > 0.35) {
            const pedCount = isSoftwareGl ? 1 : 2;
            for (let pi = 0; pi < pedCount; pi++) {
              const shirtMat =
                shirtMatPool[Math.floor(chunkHash(gx, gz, 115 + pi) * shirtMatPool.length) % shirtMatPool.length];

              const pGroup = new THREE.Group();
              const torso = new THREE.Mesh(pedTorsoGeo, shirtMat);
              torso.position.y = 0.92;
              const head = new THREE.Mesh(pedHeadGeo, skinMat);
              head.position.y = 1.42;
              const leftLeg = new THREE.Mesh(pedLegGeo, trouserMat);
              leftLeg.position.set(-0.1, 0.3, 0);
              const rightLeg = new THREE.Mesh(pedLegGeo, trouserMat);
              rightLeg.position.set(0.1, 0.3, 0);
              pGroup.add(torso, head, leftLeg, rightLeg);

              const sideAngle = chunkHash(gx, gz, 120 + pi) * Math.PI * 2;
              const pxPos = blockCenterX + Math.cos(sideAngle) * 15.2;
              const pzPos = blockCenterZ + Math.sin(sideAngle) * 15.2;
              pGroup.position.set(pxPos, 3.96, pzPos);
              group.add(pGroup);

              peds.push({
                mesh: pGroup,
                leftLeg,
                rightLeg,
                x: pxPos,
                y: 3.96,
                z: pzPos,
                yaw: sideAngle + Math.PI * 0.5,
                speed: 1.55 + chunkHash(gx, gz, 125 + pi) * 0.85,
                phase: sideAngle * 2,
                cx: blockCenterX,
                cz: blockCenterZ,
                wanderR: 15.6,
              });
            }
          }
        }
      }
    }

    root.add(group);
    return { key, cx, cz, group, buildings, cars, peds, colliderIds, disposables, ownedMats };
  };

  const unloadChunk = (ch: ProceduralChunk) => {
    root.remove(ch.group);
    for (const cid of ch.colliderIds) {
      grid.removeById(cid);
      colliderHooks?.remove(cid);
    }
    for (const b of ch.buildings) buildingById.delete(b.id);
    for (const g of ch.disposables) g.dispose();
    for (const m of ch.ownedMats) m.dispose();
  };

  const clearAll = () => {
    for (const ch of chunks.values()) {
      unloadChunk(ch);
    }
    chunks.clear();
  };

  const setActive = (val: boolean) => {
    if (active === val) return;
    active = val;
    root.visible = val;
    if (!val) {
      clearAll();
    }
  };

  const setRenderDistance = (dist: number) => {
    const nextR = computeChunkGridRadius(dist);
    if (nextR !== gridRadius) {
      gridRadius = nextR;
    }
  };

  const sampleHeight = (x: number, z: number): number => {
    const s = evalProceduralEarthBiome(x, z);
    if (s.biome === 'ocean') return 0;
    if (s.biome === 'city' && !s.isRoad) return s.height + 0.32;
    return s.height;
  };

  const getBiomeAt = (x: number, z: number): ProceduralEarthBiome => evalProceduralEarthBiome(x, z).biome;

  const damageBuilding = (
    id: string,
    amount: number,
    onCollapse?: (x: number, y: number, z: number) => void,
  ): boolean => {
    const b = buildingById.get(id);
    if (!b || b.destroyed) return false;
    b.hp -= amount;
    if (b.hp <= 0) {
      b.destroyed = true;
      b.mesh.visible = false;
      grid.removeByBuildingId(id);
      const colId = id.replace('pe_b_', 'pe_col_');
      colliderHooks?.remove(colId);
      if (onCollapse) onCollapse(b.x, b.y + b.h * 0.4, b.z);
      return true;
    }
    return false;
  };

  const _peChunkBox = new THREE.Box3();

  const update = (dt: number, px: number, pz: number, frustum?: THREE.Frustum | null) => {
    if (!active) return;

    const pCx = Math.floor(px / CHUNK_SIZE);
    const pCz = Math.floor(pz / CHUNK_SIZE);

    const pending: Array<{ cx: number; cz: number; key: string; ringDist: number; distSq: number }> = [];
    for (let dx = -gridRadius; dx <= gridRadius; dx++) {
      for (let dz = -gridRadius; dz <= gridRadius; dz++) {
        const cx = pCx + dx;
        const cz = pCz + dz;
        const key = `${cx},${cz}`;
        if (!chunks.has(key)) {
          const ringDist = Math.max(Math.abs(dx), Math.abs(dz));
          pending.push({ cx, cz, key, ringDist, distSq: dx * dx + dz * dz });
        }
      }
    }
    if (pending.length > 0) {
      pending.sort((a, b) => a.distSq - b.distSq);
      const tStart = performance.now();
      let outerBudget = 4;
      for (let i = 0; i < pending.length; i++) {
        const item = pending[i];
        if (item.ringDist <= 1) {
          chunks.set(item.key, buildChunk(item.cx, item.cz, false));
        } else if (outerBudget > 0 && performance.now() - tStart < 4.0) {
          chunks.set(item.key, buildChunk(item.cx, item.cz, item.ringDist > 2));
          outerBudget--;
        } else if (item.ringDist > 1) {
          break;
        }
      }
    }

    for (const [key, ch] of chunks) {
      if (Math.abs(ch.cx - pCx) > gridRadius + 1 || Math.abs(ch.cz - pCz) > gridRadius + 1) {
        unloadChunk(ch);
        chunks.delete(key);
        continue;
      }

      const minX = ch.cx * CHUNK_SIZE;
      const minZ = ch.cz * CHUNK_SIZE;
      _peChunkBox.min.set(minX - 8, -45, minZ - 8);
      _peChunkBox.max.set(minX + CHUNK_SIZE + 8, 340, minZ + CHUNK_SIZE + 8);
      ch.group.visible = !frustum || frustum.intersectsBox(_peChunkBox);

      // Animate nearby visible chunk traffic & pedestrians cleanly (Sodium frustum-gated)
      if (ch.group.visible && Math.abs(ch.cx - pCx) <= 2 && Math.abs(ch.cz - pCz) <= 2) {
        for (let i = 0; i < ch.cars.length; i++) {
          const car = ch.cars[i];
          if (car.axis === 'x') {
            car.x += car.dir * car.speed * dt;
            if (car.dir === 1 && car.x > car.maxBound) car.x = car.minBound;
            if (car.dir === -1 && car.x < car.minBound) car.x = car.maxBound;
          } else {
            car.z += car.dir * car.speed * dt;
            if (car.dir === 1 && car.z > car.maxBound) car.z = car.minBound;
            if (car.dir === -1 && car.z < car.minBound) car.z = car.maxBound;
          }
          car.mesh.position.set(car.x, car.y, car.z);
        }

        for (let i = 0; i < ch.peds.length; i++) {
          const p = ch.peds[i];
          p.phase += dt * p.speed * 2.8;
          const angle = Math.atan2(p.z - p.cz, p.x - p.cx) + (p.speed * dt) / Math.max(4, p.wanderR);
          p.x = p.cx + Math.cos(angle) * p.wanderR;
          p.z = p.cz + Math.sin(angle) * p.wanderR;
          p.yaw = -angle;
          p.mesh.position.set(p.x, p.y, p.z);
          p.mesh.rotation.y = p.yaw;
          const legSwing = Math.sin(p.phase) * 0.45;
          p.leftLeg.rotation.x = legSwing;
          p.rightLeg.rotation.x = -legSwing;
        }
      }
    }
  };

  return {
    root,
    isActive: () => active,
    setActive,
    setRenderDistance,
    getGridRadius: () => gridRadius,
    sampleHeight,
    getBiomeAt,
    damageBuilding,
    clearAll,
    update,
    dispose: () => {
      clearAll();
      scene.remove(root);
      terrainMat.dispose();
      roadMat.dispose();
      sidewalkMat.dispose();
      towerMat.dispose();
      brickTowerMat.dispose();
      viceTowerMat.dispose();
      neonCrownMat.dispose();
      trunkMat.dispose();
      pineLeafMat.dispose();
      oakLeafMat.dispose();
      bushLeafMat.dispose();
      palmLeafMat.dispose();
      boulderMat.dispose();
      lampPoleMat.dispose();
      lampBulbMat.dispose();
      crosswalkMat.dispose();
      treeTrunkGeo.dispose();
      pineCrownGeo.dispose();
      oakCrownGeo.dispose();
      bushCrownGeo.dispose();
      palmFrondGeo.dispose();
      boulderGeo.dispose();
      lampPoleGeo.dispose();
      lampHeadGeo.dispose();
      crosswalkStripeGeo.dispose();
      carChassisGeo.dispose();
      carCabinGeo.dispose();
      carGlassMat.dispose();
      pedTorsoGeo.dispose();
      pedHeadGeo.dispose();
      pedLegGeo.dispose();
      skinMat.dispose();
      trouserMat.dispose();
      for (const m of carMatPool) m.dispose();
      for (const m of shirtMatPool) m.dispose();
    },
  };
}

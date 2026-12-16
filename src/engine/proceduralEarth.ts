import * as THREE from 'three';
import { AABB, SpatialHashGrid } from '../game/spatialGrid';
import {
  computeChunkGridRadius,
  evalProceduralCityLot,
  evalProceduralEarthTerrain,
  evalProceduralTreeSite,
  evalProceduralVegetation,
  getProceduralSettlementsInRange,
  PROCEDURAL_EARTH_SEA_LEVEL,
  ProceduralEarthBiome,
  ProceduralEarthTerrain,
  proceduralCityBlockIndex,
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

interface InstancePart {
  batch: THREE.InstancedMesh;
  index: number;
}

interface InstanceBuildingEntry extends ProceduralBuildingEntry {
  parts: InstancePart[];
}

interface ProceduralAmbientCar {
  x: number;
  z: number;
  y: number;
  axis: 'x' | 'z';
  dir: 1 | -1;
  speed: number;
  minBound: number;
  maxBound: number;
  chassis: InstancePart;
  cabin: InstancePart;
}

interface ProceduralAmbientPed {
  cx: number;
  cz: number;
  radius: number;
  angle: number;
  angularSpeed: number;
  y: number;
  phase: number;
  torso: InstancePart;
  head: InstancePart;
  leftLeg: InstancePart;
  rightLeg: InstancePart;
}

interface ProceduralChunk {
  key: string;
  numKey: number;
  cx: number;
  cz: number;
  far: boolean;
  group: THREE.Group;
  buildings: InstanceBuildingEntry[];
  cars: ProceduralAmbientCar[];
  peds: ProceduralAmbientPed[];
  colliderIds: string[];
  disposables: THREE.BufferGeometry[];
  instanced: THREE.InstancedMesh[];
  carChassis?: THREE.InstancedMesh;
  carCabin?: THREE.InstancedMesh;
  pedTorso?: THREE.InstancedMesh;
  pedHead?: THREE.InstancedMesh;
  pedLegs?: THREE.InstancedMesh;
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

/** Vegetation lattice spacing. Trees are owned by exactly one chunk. */
const TREE_CELL_NEAR = 7.6;
const TREE_CELL_FAR = 15.5;
const TREE_CAP_NEAR = 216;
const TREE_CAP_FAR = 56;
const BUSH_CAP = 132;
const ROCK_CAP = 56;

/** Hard ceilings per settled chunk so a dense downtown can never explode VRAM. */
const BUILDING_CAP = 46;
const SHED_CAP = 14;

/** Numeric chunk keys avoid per-frame string allocation while streaming. */
const chunkNumKey = (cx: number, cz: number): number => cx * 1e7 + cz;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smooth01(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  const t = clamp(span === 0 ? (x < edge0 ? 0 : 1) : (x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

function mixHash(a: number, b: number, salt: number): number {
  const n = Math.sin(a * 91.7 + b * 283.3 + salt * 19.31) * 43758.5453123;
  return n - Math.floor(n);
}

/* ------------------------------------------------------------------------- */
/* Shared geometry construction helpers                                      */
/* ------------------------------------------------------------------------- */

interface GeoPart {
  geo: THREE.BufferGeometry;
  color: number;
}

/**
 * Merges several pre-transformed, flat-shaded parts into one vertex-coloured
 * geometry so a whole tree species renders as a single instanced draw call.
 */
function mergePartGeometries(parts: GeoPart[]): THREE.BufferGeometry {
  const flat: THREE.BufferGeometry[] = [];
  let total = 0;
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    flat.push(g);
    total += (g.attributes.position as THREE.BufferAttribute).count;
  }
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const col = new THREE.Color();
  let offset = 0;
  for (let k = 0; k < parts.length; k++) {
    const g = flat[k];
    const pa = g.attributes.position as THREE.BufferAttribute;
    const na = g.attributes.normal as THREE.BufferAttribute;
    positions.set(pa.array as Float32Array, offset * 3);
    normals.set(na.array as Float32Array, offset * 3);
    col.setHex(parts[k].color);
    const count = pa.count;
    for (let i = 0; i < count; i++) {
      const o = (offset + i) * 3;
      colors[o] = col.r;
      colors[o + 1] = col.g;
      colors[o + 2] = col.b;
    }
    offset += count;
    if (g !== parts[k].geo) g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  out.computeBoundingSphere();
  return out;
}

/** Box primitive with UV tiling baked in (facade bands city-wide stay crisp). */
function makeFacadeGeometry(uvY: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i), uv.getY(i) * uvY);
  }
  uv.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

const TRUNK_BROWN = 0x5a4028;
const PINE_DARK = 0x1c4d31;
const PINE_MID = 0x256039;
const PINE_LIGHT = 0x2f7443;
const OAK_LEAF = 0x3d7c40;
const OAK_DEEP = 0x2f6535;
const PALM_LEAF = 0x4f9140;
const BUSH_LEAF = 0x2c6b37;
const ROCK_GREY = 0x6f747d;

function makePineGeometry(far: boolean): THREE.BufferGeometry {
  if (far) {
    const crown = new THREE.ConeGeometry(2.4, 8.2, 6);
    crown.translate(0, 4.1, 0);
    const tip = new THREE.ConeGeometry(1.4, 4.2, 6);
    tip.translate(0, 8.4, 0);
    return mergePartGeometries([
      { geo: crown, color: PINE_DARK },
      { geo: tip, color: PINE_LIGHT },
    ]);
  }
  const trunk = new THREE.CylinderGeometry(0.22, 0.36, 4.6, 6);
  trunk.translate(0, 2.3, 0);
  const c1 = new THREE.ConeGeometry(2.5, 4.6, 8);
  c1.translate(0, 4.2, 0);
  const c2 = new THREE.ConeGeometry(1.95, 4.0, 8);
  c2.translate(0, 6.5, 0);
  const c3 = new THREE.ConeGeometry(1.25, 3.2, 7);
  c3.translate(0, 8.7, 0);
  return mergePartGeometries([
    { geo: trunk, color: TRUNK_BROWN },
    { geo: c1, color: PINE_DARK },
    { geo: c2, color: PINE_MID },
    { geo: c3, color: PINE_LIGHT },
  ]);
}

function makeOakGeometry(far: boolean): THREE.BufferGeometry {
  if (far) {
    const crown = new THREE.DodecahedronGeometry(2.9, 0);
    crown.translate(0, 4.2, 0);
    return mergePartGeometries([{ geo: crown, color: OAK_LEAF }]);
  }
  const trunk = new THREE.CylinderGeometry(0.3, 0.48, 3.8, 6);
  trunk.translate(0, 1.9, 0);
  const big = new THREE.DodecahedronGeometry(2.45, 1);
  big.translate(0, 4.7, 0);
  const sideA = new THREE.DodecahedronGeometry(1.7, 1);
  sideA.translate(1.5, 4.0, -0.9);
  const sideB = new THREE.DodecahedronGeometry(1.55, 1);
  sideB.translate(-1.4, 5.6, 0.8);
  return mergePartGeometries([
    { geo: trunk, color: TRUNK_BROWN },
    { geo: big, color: OAK_DEEP },
    { geo: sideA, color: OAK_LEAF },
    { geo: sideB, color: OAK_LEAF },
  ]);
}

function makePalmGeometry(far: boolean): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, far ? 6.4 : 7.4, 6);
  trunk.translate(0, far ? 3.2 : 3.7, 0);
  const fronds = new THREE.ConeGeometry(far ? 2.2 : 2.9, far ? 0.9 : 1.1, 8);
  fronds.translate(0, far ? 6.6 : 7.5, 0);
  const lower = new THREE.ConeGeometry(far ? 1.5 : 2.0, 0.8, 7);
  lower.translate(0.4, far ? 6.2 : 7.0, -0.3);
  return mergePartGeometries([
    { geo: trunk, color: TRUNK_BROWN },
    { geo: fronds, color: PALM_LEAF },
    { geo: lower, color: PALM_LEAF },
  ]);
}

function makeBushGeometry(): THREE.BufferGeometry {
  const a = new THREE.DodecahedronGeometry(0.85, 0);
  a.translate(0, 0.55, 0);
  const b = new THREE.DodecahedronGeometry(0.6, 0);
  b.translate(0.55, 0.7, 0.25);
  return mergePartGeometries([
    { geo: a, color: BUSH_LEAF },
    { geo: b, color: BUSH_LEAF },
  ]);
}

function makeRockGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.95, 0);
  geo.scale(1.2, 0.66, 1.0);
  geo.translate(0, 0.32, 0);
  return mergePartGeometries([{ geo, color: ROCK_GREY }]);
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
  root.matrixAutoUpdate = false;
  root.updateMatrix();
  scene.add(root);

  let active = false;
  let gridRadius = computeChunkGridRadius(960);
  const chunks = new Map<number, ProceduralChunk>();
  const buildingById = new Map<string, InstanceBuildingEntry>();

  /* ----------------------------- Materials ----------------------------- */
  const terrainMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.03,
    }),
  );

  const roadMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      map: textures.asphaltMap,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.06,
    }),
  );

  const sidewalkMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      map: textures.sidewalkMap,
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.03,
    }),
  );

  const glassFacadeMat = new THREE.MeshStandardMaterial({
    map: textures.glassTowerMap,
    normalMap: textures.glassTowerNormal,
    emissive: 0xffffff,
    emissiveMap: textures.glassTowerEmissive,
    emissiveIntensity: 0.5,
    roughness: 0.34,
    metalness: 0.32,
  });
  const brickFacadeMat = new THREE.MeshStandardMaterial({
    map: textures.brickFacadeMap,
    normalMap: textures.brickFacadeNormal,
    roughness: 0.8,
    metalness: 0.05,
  });
  const decoFacadeMat = new THREE.MeshStandardMaterial({
    map: textures.viceArtDecoMap,
    normalMap: textures.viceArtDecoNormal,
    emissive: 0xffffff,
    emissiveMap: textures.viceArtDecoEmissive,
    emissiveIntensity: 0.42,
    roughness: 0.6,
    metalness: 0.12,
  });
  const shedWallMat = new THREE.MeshStandardMaterial({
    map: textures.suburbWallMap,
    roughness: 0.86,
    metalness: 0.04,
  });
  const shedRoofMat = new THREE.MeshStandardMaterial({
    map: textures.suburbRoofMap,
    roughness: 0.88,
    metalness: 0.05,
  });
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x06b6d4,
    emissiveIntensity: 0.95,
    roughness: 0.32,
  });
  const farCityMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.18,
  });

  const vegMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
    flatShading: true,
  });

  const carBodyMat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.5 });
  const carGlassMat = new THREE.MeshStandardMaterial({ color: 0x9fd4f5, roughness: 0.16, metalness: 0.42 });
  const pedTorsoMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.02 });
  const pedSkinMat = new THREE.MeshStandardMaterial({ color: 0xe3bb9c, roughness: 0.7 });
  const pedLegMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });

  /* -------------------------- Shared geometry -------------------------- */
  // Facade bands: low-rise and tower boxes use different UV tiling so window
  // rows stay plausible on a 9 m shop and on a 60 m office block alike.
  const facadeLowGeo = makeFacadeGeometry(0.28);
  const facadeTallGeo = makeFacadeGeometry(0.9);
  const crownGeo = new THREE.BoxGeometry(1, 1, 1);
  const shedWallGeo = new THREE.BoxGeometry(1, 1, 1);
  const shedRoofGeo = new THREE.BoxGeometry(1, 1, 1);

  const pineGeoNear = makePineGeometry(false);
  const oakGeoNear = makeOakGeometry(false);
  const palmGeoNear = makePalmGeometry(false);
  const bushGeo = makeBushGeometry();
  const rockGeo = makeRockGeometry();
  const pineGeoFar = makePineGeometry(true);
  const oakGeoFar = makeOakGeometry(true);
  const palmGeoFar = makePalmGeometry(true);

  const carChassisGeo = new THREE.BoxGeometry(1.9, 0.72, 4.1);
  carChassisGeo.translate(0, 0.5, 0);
  const carCabinGeo = new THREE.BoxGeometry(1.6, 0.55, 2.0);
  carCabinGeo.translate(0, 1.02, -0.1);
  const pedTorsoGeo = new THREE.BoxGeometry(0.42, 0.62, 0.24);
  pedTorsoGeo.translate(0, 0.95, 0);
  const pedHeadGeo = new THREE.SphereGeometry(0.16, 7, 7);
  pedHeadGeo.translate(0, 1.44, 0);
  const pedLegGeo = new THREE.BoxGeometry(0.14, 0.56, 0.16);
  pedLegGeo.translate(0, -0.28, 0); // hip pivot for the walk cycle

  const CAR_PALETTE = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xe2e8f0, 0xa855f7];
  const SHIRT_PALETTE = [0xf43f5e, 0x0ea5e9, 0xeab308, 0x14b8a6, 0xf8fafc, 0xc084fc];

  /* ----------------------------- Palettes ------------------------------ */
  const cOceanDeep = new THREE.Color(0x0a2b4a);
  const cOceanShallow = new THREE.Color(0x1d6488);
  const cSandWet = new THREE.Color(0xb8a678);
  const cSand = new THREE.Color(0xe0cd96);
  const cGrass = new THREE.Color(0x4c8a45);
  const cForest = new THREE.Color(0x2e6539);
  const cDesert = new THREE.Color(0xc6a05d);
  const cRock = new THREE.Color(0x6c7078);
  const cSnow = new THREE.Color(0xeef3f8);
  const cPave = new THREE.Color(0x6b6f78);
  const cPark = new THREE.Color(0x47843f);
  const cRoad = new THREE.Color(0x26282f);
  const cField = new THREE.Color(0x8a9155);
  const cCurb = new THREE.Color(0xa9b0b8);
  const workColor = new THREE.Color();

  const paintGround = (t: ProceduralEarthTerrain, out: THREE.Color) => {
    const h = t.height;
    switch (t.biome) {
      case 'ocean':
        out.copy(cOceanDeep).lerp(cOceanShallow, smooth01(-26, -0.4, h));
        break;
      case 'beach':
        out.copy(cSandWet).lerp(cSand, smooth01(-0.2, 1.5, h));
        out.lerp(cGrass, smooth01(1.5, 3.4, h) * 0.4);
        break;
      case 'plains':
        out.copy(cGrass).lerp(cForest, smooth01(0.02, 0.4, t.moisture) * 0.8);
        break;
      case 'forest':
        out.copy(cForest).lerp(cGrass, smooth01(0.42, 0.04, t.moisture) * 0.22);
        break;
      case 'desert':
        out.copy(cDesert).lerp(cSand, smooth01(-0.45, -0.16, t.moisture));
        break;
      case 'mountains':
        out.copy(cRock).lerp(cGrass, smooth01(30, 6, h) * 0.65);
        out.lerp(cSnow, smooth01(52, 74, h));
        break;
      default: {
        const core = smooth01(0.46, 0.78, t.cityMask);
        out.copy(cField).lerp(cPave, core);
        if (core > 0.35 && t.settlement) {
          if (t.isRoad) {
            out.copy(cRoad);
          } else {
            const block = proceduralCityBlockIndex(t.settlement, t.x, t.z);
            const lot = evalProceduralCityLot(t.settlement, block.blockX, block.blockZ);
            if (lot.park) out.lerp(cPark, 0.85);
            else if (!lot.occupied) out.lerp(cPark, 0.4);
          }
        }
        break;
      }
    }
    // Subtle per-vertex variation (uses already-sampled noise, zero extra cost).
    const shade = 0.95 + t.ridge * 0.09 + (t.moisture + 1) * 0.012;
    out.multiplyScalar(clamp(shade, 0.86, 1.1));
  };

  /* --------------------------- Instance batches ------------------------ */
  const _dummy = new THREE.Object3D();
  const _instColor = new THREE.Color();
  const _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  const hidePart = (part: InstancePart) => {
    const arr = part.batch.instanceMatrix.array as Float32Array;
    _zeroMatrix.toArray(arr, part.index * 16);
    part.batch.instanceMatrix.needsUpdate = true;
  };

  const composeInstance = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    ry: number,
  ): THREE.Matrix4 => {
    _dummy.position.set(x, y, z);
    _dummy.rotation.set(0, ry, 0);
    _dummy.scale.set(sx, sy, sz);
    _dummy.updateMatrix();
    return _dummy.matrix;
  };

  const addInstanced = (
    chunk: ProceduralChunk,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
    castShadow: boolean,
  ): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    chunk.group.add(mesh);
    chunk.instanced.push(mesh);
    return mesh;
  };

  /* ----------------------------- Chunk build --------------------------- */
  const buildChunk = (cx: number, cz: number, isFarRing: boolean): ProceduralChunk => {
    const key = `${cx},${cz}`;
    const numKey = chunkNumKey(cx, cz);
    const ox = cx * CHUNK_SIZE;
    const oz = cz * CHUNK_SIZE;
    const centerX = ox + CHUNK_SIZE * 0.5;
    const centerZ = oz + CHUNK_SIZE * 0.5;

    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.updateMatrix();

    const chunk: ProceduralChunk = {
      key,
      numKey,
      cx,
      cz,
      far: isFarRing,
      group,
      buildings: [],
      cars: [],
      peds: [],
      colliderIds: [],
      disposables: [],
      instanced: [],
    };

    /* ---- 1. Terrain surface (continuous, biome-coherent colouring) ---- */
    const segs = isFarRing ? CHUNK_SEGS_FAR : CHUNK_SEGS_NEAR;
    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);

    for (let i = 0; i < posAttr.count; i++) {
      const wx = centerX + posAttr.getX(i);
      const wz = centerZ + posAttr.getZ(i);
      const sample = evalProceduralEarthTerrain(wx, wz);
      posAttr.setY(i, sample.height);
      paintGround(sample, workColor);
      colors[i * 3] = workColor.r;
      colors[i * 3 + 1] = workColor.g;
      colors[i * 3 + 2] = workColor.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    chunk.disposables.push(geo);

    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.position.set(centerX, 0, centerZ);
    terrainMesh.receiveShadow = !isFarRing;
    terrainMesh.matrixAutoUpdate = false;
    terrainMesh.updateMatrix();
    group.add(terrainMesh);

    /* ---- 2. Real forest: seeded lattice, stable ownership, LOD ---- */
    const treeCell = isFarRing ? TREE_CELL_FAR : isSoftwareGl ? TREE_CELL_NEAR * 1.25 : TREE_CELL_NEAR;
    const pine: number[] = [];
    const oak: number[] = [];
    const palm: number[] = [];
    const bushes: number[] = [];
    const rocks: number[] = [];
    const treeCap = isFarRing ? TREE_CAP_FAR : isSoftwareGl ? Math.round(TREE_CAP_NEAR * 0.6) : TREE_CAP_NEAR;
    const margin = treeCell + 2;
    const gx0 = Math.floor((ox - margin) / treeCell);
    const gx1 = Math.floor((ox + CHUNK_SIZE + margin) / treeCell);
    const gz0 = Math.floor((oz - margin) / treeCell);
    const gz1 = Math.floor((oz + CHUNK_SIZE + margin) / treeCell);

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const site = evalProceduralTreeSite(gx, gz, treeCell);
        if (site.roll > 0.85) continue; // cheap reject before sampling terrain
        if (site.x < ox || site.x >= ox + CHUNK_SIZE) continue;
        if (site.z < oz || site.z >= oz + CHUNK_SIZE) continue;

        const sample = evalProceduralEarthTerrain(site.x, site.z);
        const veg = evalProceduralVegetation(sample);
        if (veg.treeDensity <= 0) continue;

        const treeCount = pine.length / 4 + oak.length / 4 + palm.length / 4;
        const hasTreeBudget = treeCount < treeCap;

        if (site.roll < veg.treeDensity && hasTreeBudget) {
          const scale = veg.scaleBias * (0.82 + site.scaleRoll * 0.42);
          // Reject cliff faces and steep ridge flanks.
          const hx = evalProceduralEarthTerrain(site.x + 1.8, site.z).height;
          const hz = evalProceduralEarthTerrain(site.x, site.z + 1.8).height;
          const tooSteep = Math.abs(hx - sample.height) > 1.9 || Math.abs(hz - sample.height) > 1.9;
          if (!tooSteep) {
            if (sample.biome === 'beach' || sample.biome === 'desert') {
              palm.push(site.x, sample.height, site.z, scale * 0.9);
            } else if (site.speciesRoll < veg.coniferBias) {
              pine.push(site.x, sample.height, site.z, scale);
            } else {
              oak.push(site.x, sample.height, site.z, scale);
            }
          }
        }

        if (!isFarRing) {
          const bushRoll = mixHash(site.cellX, site.cellZ, 17);
          if (bushRoll < veg.bushDensity && bushes.length / 4 < BUSH_CAP) {
            const bx = site.x + (mixHash(site.cellX, site.cellZ, 19) - 0.5) * 4.2;
            const bz = site.z + (mixHash(site.cellX, site.cellZ, 23) - 0.5) * 4.2;
            bushes.push(bx, sample.height - 0.05, bz, 0.7 + mixHash(site.cellX, site.cellZ, 29) * 0.8);
          }
          const rockRoll = mixHash(site.cellX, site.cellZ, 31);
          if (rockRoll < veg.rockDensity && rocks.length / 4 < ROCK_CAP) {
            rocks.push(site.x, sample.height - 0.12, site.z, 0.7 + mixHash(site.cellX, site.cellZ, 37) * 1.2);
          }
        }
      }
    }

    const addTreeBatch = (
      coords: number[],
      crownGeo: THREE.BufferGeometry,
    ) => {
      if (coords.length === 0) return;
      const count = coords.length / 4;
      const batch = addInstanced(chunk, crownGeo, vegMat, count, !isSoftwareGl && !isFarRing);
      for (let i = 0; i < count; i++) {
        const x = coords[i * 4];
        const y = coords[i * 4 + 1];
        const z = coords[i * 4 + 2];
        const s = coords[i * 4 + 3];
        const yaw = mixHash(Math.round(x * 0.5), Math.round(z * 0.5), 41) * Math.PI * 2;
        batch.setMatrixAt(i, composeInstance(x, y, z, s, s * (0.92 + (s % 0.2)), s, yaw));
      }
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
    };

    addTreeBatch(pine, isFarRing ? pineGeoFar : pineGeoNear);
    addTreeBatch(oak, isFarRing ? oakGeoFar : oakGeoNear);
    addTreeBatch(palm, isFarRing ? palmGeoFar : palmGeoNear);

    if (bushes.length > 0) {
      const count = bushes.length / 4;
      const batch = addInstanced(chunk, bushGeo, vegMat, count, false);
      for (let i = 0; i < count; i++) {
        const s = bushes[i * 4 + 3];
        batch.setMatrixAt(
          i,
          composeInstance(
            bushes[i * 4],
            bushes[i * 4 + 1],
            bushes[i * 4 + 2],
            s * 1.15,
            s * 0.82,
            s,
            mixHash(i, cx + cz, 43) * Math.PI * 2,
          ),
        );
      }
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
    }

    if (rocks.length > 0) {
      const count = rocks.length / 4;
      const batch = addInstanced(chunk, rockGeo, vegMat, count, false);
      for (let i = 0; i < count; i++) {
        const s = rocks[i * 4 + 3];
        batch.setMatrixAt(
          i,
          composeInstance(rocks[i * 4], rocks[i * 4 + 1], rocks[i * 4 + 2], s * 1.2, s * 0.8, s, mixHash(i, cx, 47) * Math.PI),
        );
      }
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
    }

    /* ---- 3. Settlements: streets, sidewalks, instanced buildings ---- */
    const settlements = getProceduralSettlementsInRange(ox - 80, oz - 80, ox + CHUNK_SIZE + 80, oz + CHUNK_SIZE + 80);
    const roadPos: number[] = [];
    const roadUv: number[] = [];
    const roadCol: number[] = [];
    const walkPos: number[] = [];
    const walkUv: number[] = [];
    const walkCol: number[] = [];

    interface PendingBuilding {
      id: string;
      blockX: number;
      blockZ: number;
      x: number;
      z: number;
      baseY: number;
      w: number;
      h: number;
      d: number;
      yaw: number;
      style: 'glass' | 'brick' | 'deco' | 'shed';
      crown: boolean;
      setback: boolean;
      streetSpacing: number;
    }
    const pendingBuildings: PendingBuilding[] = [];
    let shedCount = 0;

    const pushGroundQuad = (
      pos: number[],
      uv: number[],
      col: number[],
      ax: number,
      az: number,
      bx: number,
      bz: number,
      halfWidth: number,
      y: number,
      color: THREE.Color,
      uScale: number,
      vScale: number,
    ) => {
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) return;
      const px = (-dz / len) * halfWidth;
      const pz = (dx / len) * halfWidth;
      const x0 = ax + px;
      const z0 = az + pz;
      const x1 = ax - px;
      const z1 = az - pz;
      const x2 = bx - px;
      const z2 = bz - pz;
      const x3 = bx + px;
      const z3 = bz + pz;
      const v = len * vScale;
      pos.push(x0, y, z0, x2, y, z2, x1, y, z1, x0, y, z0, x3, y, z3, x2, y, z2);
      uv.push(0, 0, uScale, v, uScale, 0, 0, 0, 0, v, uScale, v);
      for (let i = 0; i < 6; i++) col.push(color.r, color.g, color.b);
    };

    const addStreetStrip = (
      ax: number,
      az: number,
      bx: number,
      bz: number,
      roadLift: number,
    ) => {
      const midX = (ax + bx) * 0.5;
      const midZ = (az + bz) * 0.5;
      const h = evalProceduralEarthTerrain(midX, midZ).height;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      const perpX = -dz / len;
      const perpZ = dx / len;
      pushGroundQuad(roadPos, roadUv, roadCol, ax, az, bx, bz, 4.9, h + roadLift, cRoad, 1, 0.05);
      const sideOffset = 6.1;
      pushGroundQuad(
        walkPos,
        walkUv,
        walkCol,
        ax + perpX * sideOffset,
        az + perpZ * sideOffset,
        bx + perpX * sideOffset,
        bz + perpZ * sideOffset,
        1.35,
        h + roadLift + 0.025,
        cCurb,
        0.054,
        0.02,
      );
      pushGroundQuad(
        walkPos,
        walkUv,
        walkCol,
        ax - perpX * sideOffset,
        az - perpZ * sideOffset,
        bx - perpX * sideOffset,
        bz - perpZ * sideOffset,
        1.35,
        h + roadLift + 0.025,
        cCurb,
        0.054,
        0.02,
      );
    };

    for (let si = 0; si < settlements.length; si++) {
      const info = settlements[si];
      const reach = info.radius * 1.4;
      const nearestX = clamp(centerX, info.centerX - reach, info.centerX + reach);
      const nearestZ = clamp(centerZ, info.centerZ - reach, info.centerZ + reach);
      if (Math.hypot(centerX - nearestX, centerZ - nearestZ) > CHUNK_SIZE) continue;

      const spacing = info.streetSpacing;
      const originX = info.centerX - info.phaseX;
      const originZ = info.centerZ - info.phaseZ;

      /* Streets + sidewalks (near chunks only: far chunks read streets from
         the darker terrain tint and never pay for extra geometry). */
      if (!isFarRing) {
        const pavedR = info.radius * 0.94;
        const kxMin = Math.floor((ox - originX) / spacing);
        const kxMax = Math.floor((ox + CHUNK_SIZE - originX) / spacing);
        for (let k = kxMin; k <= kxMax; k++) {
          const lineX = originX + k * spacing;
          const lateral = lineX - info.centerX;
          if (Math.abs(lateral) > pavedR) continue;
          const halfZ = Math.sqrt(Math.max(0, pavedR * pavedR - lateral * lateral));
          const z0 = Math.max(oz, info.centerZ - halfZ);
          const z1 = Math.min(oz + CHUNK_SIZE, info.centerZ + halfZ);
          if (z1 - z0 < 1) continue;
          addStreetStrip(lineX, z0, lineX, z1, 0.035);
        }
        const kzMin = Math.floor((oz - originZ) / spacing);
        const kzMax = Math.floor((oz + CHUNK_SIZE - originZ) / spacing);
        for (let k = kzMin; k <= kzMax; k++) {
          const lineZ = originZ + k * spacing;
          const lateral = lineZ - info.centerZ;
          if (Math.abs(lateral) > pavedR) continue;
          const halfX = Math.sqrt(Math.max(0, pavedR * pavedR - lateral * lateral));
          const x0 = Math.max(ox, info.centerX - halfX);
          const x1 = Math.min(ox + CHUNK_SIZE, info.centerX + halfX);
          if (x1 - x0 < 1) continue;
          addStreetStrip(x0, lineZ, x1, lineZ, 0.048);
        }
      }

      /* Buildings on the block lattice; each block owns exactly one chunk. */
      const kx0 = Math.floor((ox - originX) / spacing);
      const kx1 = Math.floor((ox + CHUNK_SIZE - 0.01 - originX) / spacing);
      const kz0 = Math.floor((oz - originZ) / spacing);
      const kz1 = Math.floor((oz + CHUNK_SIZE - 0.01 - originZ) / spacing);
      for (let kx = kx0; kx <= kx1; kx++) {
        for (let kz = kz0; kz <= kz1; kz++) {
          const lot = evalProceduralCityLot(info, kx, kz);
          if (!lot.occupied) continue;
          if (lot.centerX < ox || lot.centerX >= ox + CHUNK_SIZE) continue;
          if (lot.centerZ < oz || lot.centerZ >= oz + CHUNK_SIZE) continue;
          if (pendingBuildings.length >= BUILDING_CAP) break;
          if (lot.style === 'shed' && shedCount >= SHED_CAP) continue;

          const surface = evalProceduralEarthTerrain(lot.centerX, lot.centerZ);
          const maskFloor = lot.style === 'shed' ? 0.16 : 0.4;
          if (surface.biome !== 'city' || surface.cityMask < maskFloor || surface.isRoad) continue;

          if (lot.style === 'shed') shedCount++;
          pendingBuildings.push({
            id: `pe_b_${info.key}_${kx}_${kz}`,
            blockX: kx,
            blockZ: kz,
            x: lot.centerX,
            z: lot.centerZ,
            baseY: surface.height - (lot.style === 'shed' ? 0.2 : 0),
            w: lot.width,
            h: lot.height,
            d: lot.depth,
            yaw: lot.yaw,
            style: lot.style,
            crown: lot.crown && !isFarRing,
            setback: lot.setback && !isFarRing,
            streetSpacing: info.streetSpacing,
          });
        }
      }
    }

    const buildGroundMesh = (
      pos: number[],
      uv: number[],
      col: number[],
      mat: THREE.Material,
    ) => {
      if (pos.length === 0) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
      const normals = new Float32Array(pos.length);
      for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      g.computeBoundingSphere();
      chunk.disposables.push(g);
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.receiveShadow = true;
      group.add(mesh);
    };

    buildGroundMesh(roadPos, roadUv, roadCol, roadMat);
    buildGroundMesh(walkPos, walkUv, walkCol, sidewalkMat);

    /* ---- 4. Instantiate buildings by facade style & height band ---- */
    const facadeMat = (style: 'glass' | 'brick' | 'deco' | 'shed'): THREE.Material =>
      style === 'glass'
        ? glassFacadeMat
        : style === 'deco'
          ? decoFacadeMat
          : style === 'shed'
            ? shedWallMat
            : brickFacadeMat;

    const registerBuilding = (
      b: PendingBuilding,
      batch: THREE.InstancedMesh,
      parts: InstancePart[],
    ): InstanceBuildingEntry => {
      const colId = b.id.replace('pe_b_', 'pe_col_');
      const entry: InstanceBuildingEntry = {
        id: b.id,
        mesh: batch,
        x: b.x,
        y: b.baseY,
        z: b.z,
        w: b.w,
        h: b.h,
        d: b.d,
        hp: 160 + b.h * 5,
        maxHp: 160 + b.h * 5,
        destroyed: false,
        chunkKey: key,
        parts,
      };
      chunk.buildings.push(entry);
      buildingById.set(entry.id, entry);
      chunk.colliderIds.push(colId);
      const box: AABB = {
        id: colId,
        buildingId: b.id,
        minX: b.x - b.w * 0.5,
        maxX: b.x + b.w * 0.5,
        minY: b.baseY,
        maxY: b.baseY + b.h,
        minZ: b.z - b.d * 0.5,
        maxZ: b.z + b.d * 0.5,
        tag: 'building',
        destructible: true,
      };
      grid.insert(box);
      colliderHooks?.insert(box);
      return entry;
    };

    if (pendingBuildings.length > 0 && isFarRing) {
      // Distant skyline: one flat-shaded instanced batch, no textures or crowns.
      const farBatch = addInstanced(chunk, facadeTallGeo, farCityMat, pendingBuildings.length, false);
      for (let i = 0; i < pendingBuildings.length; i++) {
        const b = pendingBuildings[i];
        farBatch.setMatrixAt(i, composeInstance(b.x, b.baseY + b.h * 0.5, b.z, b.w, b.h, b.d, b.yaw));
        _instColor.setHex(
          b.style === 'glass' ? 0x46617d : b.style === 'deco' ? 0xb2a48f : b.style === 'shed' ? 0x7b7f6a : 0x6d5047,
        );
        farBatch.setColorAt(i, _instColor);
        registerBuilding(b, farBatch, [{ batch: farBatch, index: i }]);
      }
      farBatch.instanceMatrix.needsUpdate = true;
      if (farBatch.instanceColor) farBatch.instanceColor.needsUpdate = true;
      farBatch.computeBoundingSphere();
    } else if (pendingBuildings.length > 0) {
      const castShadow = !isSoftwareGl;
      const STYLE_ORDER: Array<'glass' | 'brick' | 'deco' | 'shed'> = ['glass', 'brick', 'deco', 'shed'];

      for (let s = 0; s < STYLE_ORDER.length; s++) {
        const style = STYLE_ORDER[s];

        if (style === 'shed') {
          const sheds = pendingBuildings.filter((b) => b.style === 'shed');
          if (sheds.length === 0) continue;
          const walls = addInstanced(chunk, shedWallGeo, shedWallMat, sheds.length, castShadow);
          const roofs = addInstanced(chunk, shedRoofGeo, shedRoofMat, sheds.length, castShadow);
          for (let i = 0; i < sheds.length; i++) {
            const b = sheds[i];
            walls.setMatrixAt(i, composeInstance(b.x, b.baseY + b.h * 0.5, b.z, b.w, b.h, b.d, b.yaw));
            roofs.setMatrixAt(
              i,
              composeInstance(b.x, b.baseY + b.h + 0.28, b.z, b.w * 1.12, 0.56, b.d * 1.12, b.yaw),
            );
            registerBuilding(b, walls, [
              { batch: walls, index: i },
              { batch: roofs, index: i },
            ]);
          }
          walls.instanceMatrix.needsUpdate = true;
          roofs.instanceMatrix.needsUpdate = true;
          walls.computeBoundingSphere();
          roofs.computeBoundingSphere();
          continue;
        }

        for (let band = 0; band < 2; band++) {
          const tall = band === 1;
          const list = pendingBuildings.filter((b) => b.style === style && (b.h >= 22) === tall);
          if (list.length === 0) continue;
          let total = list.length;
          for (let i = 0; i < list.length; i++) if (list[i].setback) total++;
          const batch = addInstanced(
            chunk,
            tall ? facadeTallGeo : facadeLowGeo,
            facadeMat(style),
            total,
            castShadow,
          );
          let instIndex = 0;
          for (let i = 0; i < list.length; i++) {
            const b = list[i];
            const mainIndex = instIndex++;
            batch.setMatrixAt(
              mainIndex,
              composeInstance(b.x, b.baseY + b.h * 0.5, b.z, b.w, b.h, b.d, b.yaw),
            );
            const parts: InstancePart[] = [{ batch, index: mainIndex }];
            if (b.setback) {
              const setIndex = instIndex++;
              const sh = b.h * 0.2;
              batch.setMatrixAt(
                setIndex,
                composeInstance(b.x, b.baseY + b.h + sh * 0.5, b.z, b.w * 0.64, sh, b.d * 0.64, b.yaw),
              );
              parts.push({ batch, index: setIndex });
            }
            registerBuilding(b, batch, parts);
          }
          batch.instanceMatrix.needsUpdate = true;
          batch.computeBoundingSphere();
        }
      }

      // Rooftop neon crowns are one shared batch; each is tethered to its
      // owning building entry so demolition removes the crown with the tower.
      const crowns = pendingBuildings.filter((b) => b.crown);
      if (crowns.length > 0) {
        const crownBatch = addInstanced(chunk, crownGeo, crownMat, crowns.length, false);
        for (let i = 0; i < crowns.length; i++) {
          const b = crowns[i];
          crownBatch.setMatrixAt(
            i,
            composeInstance(b.x, b.baseY + b.h + 0.36, b.z, b.w * 0.7, 0.7, b.d * 0.7, b.yaw),
          );
          const entry = buildingById.get(b.id);
          if (entry) entry.parts.push({ batch: crownBatch, index: i });
        }
        crownBatch.instanceMatrix.needsUpdate = true;
        crownBatch.computeBoundingSphere();
      }
    }

    /* ---- 5. Ambient street life (instanced, capped, near chunks only) ---- */
    if (!isFarRing && pendingBuildings.length > 0) {
      const spawn = Math.min(2, pendingBuildings.length);
      if (spawn > 0) {
        chunk.carChassis = addInstanced(chunk, carChassisGeo, carBodyMat, spawn, false);
        chunk.carCabin = addInstanced(chunk, carCabinGeo, carGlassMat, spawn, false);
      }
      for (let i = 0; i < spawn; i++) {
        const b = pendingBuildings[i];
        const axis: 'x' | 'z' = mixHash(b.x, b.z, 53) > 0.5 ? 'x' : 'z';
        const dir: 1 | -1 = mixHash(b.x, b.z, 59) > 0.5 ? 1 : -1;
        const lane = 2.1;
        const halfBlock = b.streetSpacing * 0.5;
        let lineX = b.x - halfBlock;
        if (lineX < ox || lineX >= ox + CHUNK_SIZE) lineX = b.x + halfBlock;
        let lineZ = b.z - halfBlock;
        if (lineZ < oz || lineZ >= oz + CHUNK_SIZE) lineZ = b.z + halfBlock;
        const carX = axis === 'x' ? b.x : lineX + dir * lane;
        const carZ = axis === 'x' ? lineZ + dir * lane : b.z;
        const y = evalProceduralEarthTerrain(carX, carZ).height + 0.06;
        const chassisPart: InstancePart = { batch: chunk.carChassis!, index: i };
        const cabinPart: InstancePart = { batch: chunk.carCabin!, index: i };
        const car: ProceduralAmbientCar = {
          x: carX,
          z: carZ,
          y,
          axis,
          dir,
          speed: 7.5 + mixHash(b.x, b.z, 61) * 5.5,
          minBound: axis === 'x' ? ox + 4 : oz + 4,
          maxBound: axis === 'x' ? ox + CHUNK_SIZE - 4 : oz + CHUNK_SIZE - 4,
          chassis: chassisPart,
          cabin: cabinPart,
        };
        _instColor.setHex(CAR_PALETTE[Math.floor(mixHash(b.x, b.z, 67) * CAR_PALETTE.length) % CAR_PALETTE.length]);
        chunk.carChassis!.setColorAt(i, _instColor);
        chunk.cars.push(car);
      }
      if (chunk.carChassis) {
        chunk.carChassis.instanceMatrix.needsUpdate = true;
        if (chunk.carChassis.instanceColor) chunk.carChassis.instanceColor.needsUpdate = true;
        chunk.carChassis.computeBoundingSphere();
      }
      if (chunk.carCabin) {
        chunk.carCabin.instanceMatrix.needsUpdate = true;
        chunk.carCabin.computeBoundingSphere();
      }

      const pedCount = isSoftwareGl ? 1 : Math.min(2, pendingBuildings.length);
      if (pedCount > 0) {
        chunk.pedTorso = addInstanced(chunk, pedTorsoGeo, pedTorsoMat, pedCount, false);
        chunk.pedHead = addInstanced(chunk, pedHeadGeo, pedSkinMat, pedCount, false);
        chunk.pedLegs = addInstanced(chunk, pedLegGeo, pedLegMat, pedCount * 2, false);
        for (let i = 0; i < pedCount; i++) {
          const b = pendingBuildings[i];
          const radius = Math.max(4, Math.abs(b.w) * 0.5 + 3.2);
          const angle = mixHash(b.x, b.z, 71) * Math.PI * 2;
          const ped: ProceduralAmbientPed = {
            cx: b.x,
            cz: b.z,
            radius,
            angle,
            angularSpeed: (0.35 + mixHash(b.x, b.z, 73) * 0.35) * (mixHash(b.x, b.z, 79) > 0.5 ? 1 : -1),
            y: evalProceduralEarthTerrain(b.x, b.z).height,
            phase: angle * 2,
            torso: { batch: chunk.pedTorso, index: i },
            head: { batch: chunk.pedHead, index: i },
            leftLeg: { batch: chunk.pedLegs, index: i * 2 },
            rightLeg: { batch: chunk.pedLegs, index: i * 2 + 1 },
          };
          _instColor.setHex(
            SHIRT_PALETTE[Math.floor(mixHash(b.x, b.z, 83) * SHIRT_PALETTE.length) % SHIRT_PALETTE.length],
          );
          chunk.pedTorso.setColorAt(i, _instColor);
          chunk.peds.push(ped);
        }
        chunk.pedTorso.instanceMatrix.needsUpdate = true;
        if (chunk.pedTorso.instanceColor) chunk.pedTorso.instanceColor.needsUpdate = true;
        chunk.pedTorso.computeBoundingSphere();
        chunk.pedHead.instanceMatrix.needsUpdate = true;
        chunk.pedHead.computeBoundingSphere();
        chunk.pedLegs.instanceMatrix.needsUpdate = true;
        chunk.pedLegs.computeBoundingSphere();
      }
    }

    root.add(group);
    return chunk;
  };

  /* ------------------------------ Unload ------------------------------- */
  const unloadChunk = (ch: ProceduralChunk) => {
    root.remove(ch.group);
    for (let i = 0; i < ch.colliderIds.length; i++) {
      const id = ch.colliderIds[i];
      grid.removeById(id);
      colliderHooks?.remove(id);
    }
    for (let i = 0; i < ch.buildings.length; i++) buildingById.delete(ch.buildings[i].id);
    for (let i = 0; i < ch.disposables.length; i++) ch.disposables[i].dispose();
    for (let i = 0; i < ch.instanced.length; i++) ch.instanced[i].dispose();
    ch.buildings.length = 0;
    ch.cars.length = 0;
    ch.peds.length = 0;
  };

  const clearAll = () => {
    for (const ch of chunks.values()) unloadChunk(ch);
    chunks.clear();
  };

  const setActive = (val: boolean) => {
    if (active === val) return;
    active = val;
    root.visible = val;
    if (!val) clearAll();
  };

  /* --------------------------- Streaming order -------------------------- */
  let ringOrder = new Int32Array(0);

  const rebuildRingOrder = () => {
    const r = gridRadius;
    const total = (2 * r + 1) * (2 * r + 1);
    const raw = new Int32Array(total * 3);
    let w = 0;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        raw[w] = dx;
        raw[w + 1] = dz;
        raw[w + 2] = dx * dx + dz * dz;
        w += 3;
      }
    }
    // Sorted once per render-distance change — never inside the frame loop.
    const order = Array.from({ length: total }, (_, i) => i).sort(
      (a, b) => raw[a * 3 + 2] - raw[b * 3 + 2],
    );
    const sorted = new Int32Array(total * 3);
    for (let i = 0; i < total; i++) {
      const src = order[i];
      sorted[i * 3] = raw[src * 3];
      sorted[i * 3 + 1] = raw[src * 3 + 1];
      sorted[i * 3 + 2] = raw[src * 3 + 2];
    }
    ringOrder = sorted;
  };
  rebuildRingOrder();

  const setRenderDistance = (dist: number) => {
    const nextR = computeChunkGridRadius(dist);
    if (nextR !== gridRadius) {
      gridRadius = nextR;
      rebuildRingOrder();
    }
  };

  const sampleHeight = (x: number, z: number): number => {
    const s = evalProceduralEarthTerrain(x, z);
    if (s.biome === 'ocean') return PROCEDURAL_EARTH_SEA_LEVEL;
    return s.height;
  };

  const getBiomeAt = (x: number, z: number): ProceduralEarthBiome => evalProceduralEarthTerrain(x, z).biome;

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
      for (let i = 0; i < b.parts.length; i++) hidePart(b.parts[i]);
      grid.removeByBuildingId(id);
      const colId = id.replace('pe_b_', 'pe_col_');
      colliderHooks?.remove(colId);
      if (onCollapse) onCollapse(b.x, b.y + b.h * 0.4, b.z);
      return true;
    }
    return false;
  };

  const _peChunkBox = new THREE.Box3();
  const _peChunkBoxMin = _peChunkBox.min;
  const _peChunkBoxMax = _peChunkBox.max;

  const updateCars = (ch: ProceduralChunk, dt: number) => {
    const chassis = ch.carChassis;
    const cabin = ch.carCabin;
    if (!chassis || !cabin || ch.cars.length === 0) return;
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
      const yaw = car.axis === 'x' ? (car.dir === 1 ? Math.PI * 0.5 : -Math.PI * 0.5) : car.dir === 1 ? 0 : Math.PI;
      composeInstance(car.x, car.y, car.z, 1, 1, 1, yaw);
      chassis.setMatrixAt(car.chassis.index, _dummy.matrix);
      cabin.setMatrixAt(car.cabin.index, _dummy.matrix);
    }
    chassis.instanceMatrix.needsUpdate = true;
    cabin.instanceMatrix.needsUpdate = true;
  };

  const updatePeds = (ch: ProceduralChunk, dt: number) => {
    const torso = ch.pedTorso;
    const head = ch.pedHead;
    const legs = ch.pedLegs;
    if (!torso || !head || !legs || ch.peds.length === 0) return;
    for (let i = 0; i < ch.peds.length; i++) {
      const ped = ch.peds[i];
      ped.angle += ped.angularSpeed * dt;
      ped.phase += dt * 5.6;
      const px = ped.cx + Math.cos(ped.angle) * ped.radius;
      const pz = ped.cz + Math.sin(ped.angle) * ped.radius;
      const yaw = -ped.angle - Math.PI * 0.5;
      composeInstance(px, ped.y, pz, 1, 1, 1, yaw);
      torso.setMatrixAt(ped.torso.index, _dummy.matrix);
      head.setMatrixAt(ped.head.index, _dummy.matrix);
      const swing = Math.sin(ped.phase) * 0.5;
      composeInstance(px, ped.y + 0.56, pz, 1, 1, 1, yaw);
      _dummy.rotation.x = swing;
      _dummy.updateMatrix();
      legs.setMatrixAt(ped.leftLeg.index, _dummy.matrix);
      composeInstance(px, ped.y + 0.56, pz, 1, 1, 1, yaw);
      _dummy.rotation.x = -swing;
      _dummy.updateMatrix();
      legs.setMatrixAt(ped.rightLeg.index, _dummy.matrix);
    }
    torso.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    legs.instanceMatrix.needsUpdate = true;
  };

  const update = (dt: number, px: number, pz: number, frustum?: THREE.Frustum | null) => {
    if (!active) return;

    const pCx = Math.floor(px / CHUNK_SIZE);
    const pCz = Math.floor(pz / CHUNK_SIZE);

    // Stream chunks in ascending distance order. Ring 0/1 is generated
    // synchronously (the player is standing on it); everything else shares a
    // strict per-frame time budget so streaming never stutters.
    const tStart = performance.now();
    let built = 0;
    for (let i = 0; i < ringOrder.length; i += 3) {
      const dx = ringOrder[i];
      const dz = ringOrder[i + 1];
      const cx = pCx + dx;
      const cz = pCz + dz;
      const numKey = chunkNumKey(cx, cz);
      if (chunks.has(numKey)) continue;
      const ring = Math.max(Math.abs(dx), Math.abs(dz));
      if (ring <= 1) {
        chunks.set(numKey, buildChunk(cx, cz, false));
        continue;
      }
      if (built >= 2 || performance.now() - tStart > 4.5) break;
      chunks.set(numKey, buildChunk(cx, cz, ring > 2));
      built++;
    }

    let upgraded = 0;
    let downgraded = 0;
    for (const ch of chunks.values()) {
      const ring = Math.max(Math.abs(ch.cx - pCx), Math.abs(ch.cz - pCz));
      if (ring > gridRadius + 1) {
        unloadChunk(ch);
        chunks.delete(ch.numKey);
        continue;
      }

      // LOD honesty: a far chunk that the player walks up to is rebuilt with
      // full detail (and a near chunk drifting away is slimmed back down).
      // Hysteresis prevents rebuild thrash on the boundary.
      if (ch.far && ring <= 2 && upgraded < 2) {
        const cx = ch.cx;
        const cz = ch.cz;
        unloadChunk(ch);
        Object.assign(ch, buildChunk(cx, cz, false));
        upgraded++;
      } else if (!ch.far && ring >= 4 && downgraded < 1) {
        const cx = ch.cx;
        const cz = ch.cz;
        unloadChunk(ch);
        Object.assign(ch, buildChunk(cx, cz, true));
        downgraded++;
      }

      const minX = ch.cx * CHUNK_SIZE;
      const minZ = ch.cz * CHUNK_SIZE;
      _peChunkBoxMin.set(minX - 8, -60, minZ - 8);
      _peChunkBoxMax.set(minX + CHUNK_SIZE + 8, 190, minZ + CHUNK_SIZE + 8);
      const visible = !frustum || frustum.intersectsBox(_peChunkBox);
      ch.group.visible = visible;
      if (!visible) continue;

      const nearPlayer = Math.abs(ch.cx - pCx) <= 2 && Math.abs(ch.cz - pCz) <= 2;
      if (ch.cars.length > 0) {
        if (ch.carChassis) ch.carChassis.visible = nearPlayer;
        if (ch.carCabin) ch.carCabin.visible = nearPlayer;
        if (nearPlayer) updateCars(ch, dt);
      }
      if (ch.peds.length > 0) {
        if (ch.pedTorso) ch.pedTorso.visible = nearPlayer;
        if (ch.pedHead) ch.pedHead.visible = nearPlayer;
        if (ch.pedLegs) ch.pedLegs.visible = nearPlayer;
        if (nearPlayer) updatePeds(ch, dt);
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
      glassFacadeMat.dispose();
      brickFacadeMat.dispose();
      decoFacadeMat.dispose();
      shedWallMat.dispose();
      shedRoofMat.dispose();
      crownMat.dispose();
      farCityMat.dispose();
      vegMat.dispose();
      carBodyMat.dispose();
      carGlassMat.dispose();
      pedTorsoMat.dispose();
      pedSkinMat.dispose();
      pedLegMat.dispose();
      facadeLowGeo.dispose();
      facadeTallGeo.dispose();
      crownGeo.dispose();
      shedWallGeo.dispose();
      shedRoofGeo.dispose();
      pineGeoNear.dispose();
      oakGeoNear.dispose();
      palmGeoNear.dispose();
      bushGeo.dispose();
      rockGeo.dispose();
      pineGeoFar.dispose();
      oakGeoFar.dispose();
      palmGeoFar.dispose();
      carChassisGeo.dispose();
      carCabinGeo.dispose();
      pedTorsoGeo.dispose();
      pedHeadGeo.dispose();
      pedLegGeo.dispose();
    },
  };
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SpatialHashGrid } from '../game/spatialGrid';
import {
  BRIDGES,
  BridgeSpec,
  createSeededRng,
  evalBridgeProfile,
  getTerrainHeight,
  ISLAND_BOUNDS,
} from '../game/worldMath';
import { CityTextures } from './textures';
import { buildOldTownDistrict } from './oldTownDistrict';
import { createCityChunker } from './cityChunker';
import { createOcclusionField, type OcclusionField } from './occlusionCuller';
import { patchMaterialWithCraterClip } from './craterSystem';

function mergeStaticGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const normalized: THREE.BufferGeometry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const src = parts[i];
    const g = src.index ? src.toNonIndexed() : src.clone();
    src.dispose();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    normalized.push(g);
  }
  const merged = mergeGeometries(normalized, false);
  for (let i = 0; i < normalized.length; i++) normalized[i].dispose();
  return merged;
}

/**
 * Merge static meshes by material without changing a single triangle.
 * Destructible/animated/GLB-swappable subtrees are explicitly excluded, so
 * gameplay state keeps its original objects while static decoration submits
 * far fewer draw calls. Transforms, UVs, normals and shadow flags are preserved.
 */
function batchStaticMeshes(
  root: THREE.Object3D,
  excluded: ReadonlySet<THREE.Object3D>,
): { batches: number; savedDrawCalls: number } {
  interface Bucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    parts: THREE.BufferGeometry[];
    sources: THREE.Mesh[];
  }
  const buckets = new Map<string, Bucket>();
  root.updateWorldMatrix(true, true);
  const rootInverse = root.matrixWorld.clone().invert();

  const visit = (obj: THREE.Object3D) => {
    if (obj !== root && (excluded.has(obj) || obj.userData.noStaticBatch === true)) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      const geometry = mesh.geometry;
      const material = mesh.material;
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
        // Negative determinant would reverse winding after baking into geometry.
        if (transform.determinant() >= 0) {
          const attributeKey = Object.keys(geometry.attributes).sort().join(',');
          const key = `${material.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${attributeKey}`;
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
    // Copy the child list: merged sources are detached only after traversal.
    for (const child of [...obj.children]) visit(child);
  };
  visit(root);

  let batches = 0;
  let savedDrawCalls = 0;
  for (const bucket of buckets.values()) {
    if (bucket.sources.length < 2) {
      for (const part of bucket.parts) part.dispose();
      continue;
    }
    const merged = mergeStaticGeometries(bucket.parts);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.name = 'static_material_batch';
    for (const source of bucket.sources) source.removeFromParent();
    root.add(mesh);
    batches++;
    savedDrawCalls += bucket.sources.length - 1;
  }
  return { batches, savedDrawCalls };
}

/** Freeze transforms for static city objects; dynamic roots opt out explicitly. */
function freezeStaticMatrices(root: THREE.Object3D, dynamicRoots: ReadonlySet<THREE.Object3D>) {
  root.updateMatrixWorld(true);
  const visit = (obj: THREE.Object3D) => {
    if (dynamicRoots.has(obj)) {
      obj.traverse((child) => {
        child.matrixAutoUpdate = true;
        child.matrixWorldNeedsUpdate = true;
      });
      return;
    }
    obj.matrixAutoUpdate = false;
    obj.matrixWorldNeedsUpdate = false;
    for (const child of obj.children) visit(child);
  };
  visit(root);
}

interface StaticInstanceCullEntry {
  mesh: THREE.InstancedMesh;
  matrices: Float32Array;
  colors: Float32Array | null;
  centers: Float32Array;
  radii: Float32Array;
  count: number;
  /** Reused visible-index scratch + previous set, avoiding all per-frame GC. */
  visibleIndices: Uint16Array;
  lastIndices: Uint16Array;
  lastVisibleCount: number;
}

export interface BuildingSection {
  id: string;
  colliderId: string;
  extraColliderIds?: string[];
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  hp: number;
  maxHp: number;
  broken: boolean;
  fallProgress: number;
  fallAxisX: number;
  fallAxisZ: number;
  floorIndex: number;
  columnKey: string;
}

export interface BuildingDamageResult {
  collapsed: boolean;
  sectionBroken: boolean;
  removedColliderIds: string[];
  impactX: number;
  impactY: number;
  impactZ: number;
}

export interface DestructibleBuilding {
  id: string;
  name: string;
  group: THREE.Group;
  rubbleGroup: THREE.Group;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  baseY?: number;
  hp: number;
  maxHp: number;
  collapsed: boolean;
  collapseProgress: number;
  fallAxisX: number;
  fallAxisZ: number;
  district: string;
  enterable: boolean;
  sections?: BuildingSection[];
  slodStyle?: 0 | 1 | 2 | 3 | 4;
  slodBatchIdx?: number;
  hasDamagedSection?: boolean;
  hasNeonCrown?: boolean;
  /** Intact buildings are rendered by the spatial chunker until damaged. */
  chunked?: boolean;
  /** Damage evicted this building from its merged chunk; use original meshes. */
  detailRequired?: boolean;
}

export interface EnterableZone {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface WindTunnel {
  start: THREE.Vector3;
  end: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  radius: number;
  mesh: THREE.Object3D;
}

export interface LaunchPad {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface DestructibleProp {
  id: string;
  buildingId?: string;
  colliderId?: string;
  mesh: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  hp: number;
  destroyed: boolean;
  kind: 'core' | 'glass' | 'crate' | 'furniture' | 'hydrant' | 'cart';
}

export interface CityWorld {
  root: THREE.Group;
  buildings: DestructibleBuilding[];
  enterableZones: EnterableZone[];
  windTunnels: WindTunnel[];
  launchPads: LaunchPad[];
  destructibles: DestructibleProp[];
  wetMaterials: THREE.MeshStandardMaterial[];
  emissiveMaterials: THREE.MeshStandardMaterial[];
  buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }>;
  debugDeformableMeshes?: THREE.Mesh[];
  getInteriorAt: (x: number, y: number, z: number) => EnterableZone | null;
  deformGroundAtCrater: (cx: number, cz: number, radius: number, depth: number) => void;
  setTextureRenderDistance: (dist: number) => void;
  /** Restore an intact chunked building to destructible individual meshes. */
  activateBuildingDetail: (id: string) => void;
  /** True when the last HZB frame occludes a sphere at this world position. */
  isSphereOccluded: (x: number, y: number, z: number, radius: number) => boolean;
  damageBuilding: (
    id: string,
    amount: number,
    impactX: number,
    impactZ: number,
    impactY?: number,
  ) => BuildingDamageResult;
  update: (
    dt: number,
    elapsed: number,
    onDebrisBurst: (x: number, y: number, z: number, count: number, color: number, explosive?: boolean) => void,
    focusX?: number,
    focusZ?: number,
    frustum?: THREE.Frustum | null,
    camera?: THREE.PerspectiveCamera | null,
  ) => void;
  dispose: () => void;
}

/**
 * Ensures geometry has a second UV channel (uv2) so Three.js MeshStandardMaterial.aoMap works cleanly.
 */
function ensureUv2(geo: THREE.BufferGeometry): void {
  const uv = geo.attributes.uv;
  if (uv && !geo.attributes.uv2) {
    geo.setAttribute('uv2', new THREE.BufferAttribute(uv.array.slice(), 2));
  }
}

/**
 * Builds a seamless extruded bridge deck + guardrails + piers + suspension cables
 * following evalBridgeProfile(spec, c).
 */
function buildSeamlessBridge(
  spec: BridgeSpec,
  parent: THREE.Group,
  grid: SpatialHashGrid,
  roadMat: THREE.MeshStandardMaterial,
  concreteMat: THREE.MeshStandardMaterial,
  steelMat: THREE.MeshStandardMaterial,
  neonMat: THREE.MeshStandardMaterial,
): void {
  const segments = 32;
  const totalLen = spec.endCoord - spec.startCoord;
  const step = totalLen / segments;
  const halfW = spec.halfWidth;
  const deckThickness = 1.6;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const c = spec.startCoord + i * step;
    const prof = evalBridgeProfile(spec, c)!;
    const yTop = prof.y + 0.04;
    const vCoord = (i / segments) * 10;

    if (spec.axis === 'x') {
      positions.push(c, yTop, spec.centerCross - halfW);
      positions.push(c, yTop, spec.centerCross + halfW);
    } else {
      positions.push(spec.centerCross - halfW, yTop, c);
      positions.push(spec.centerCross + halfW, yTop, c);
    }
    uvs.push(0, vCoord, 1, vCoord);

    if (i < segments) {
      const base = i * 2;
      if (spec.axis === 'x') {
        indices.push(base, base + 1, base + 2);
        indices.push(base + 1, base + 3, base + 2);
      } else {
        indices.push(base, base + 2, base + 1);
        indices.push(base + 1, base + 2, base + 3);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  roadGeo.setIndex(indices);
  roadGeo.computeVertexNormals();

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  parent.add(roadMesh);

  const barrierGeo = new THREE.BoxGeometry(1, 1.35, 0.85);
  const girderGeo = new THREE.BoxGeometry(1, deckThickness, halfW * 1.96);
  const girderInst = new THREE.InstancedMesh(girderGeo, concreteMat, segments);
  const railInst = new THREE.InstancedMesh(barrierGeo, steelMat, segments * 2);
  const bDummy = new THREE.Object3D();

  for (let i = 0; i < segments; i++) {
    const c0 = spec.startCoord + i * step;
    const c1 = c0 + step;
    const cm = (c0 + c1) * 0.5;
    const p0 = evalBridgeProfile(spec, c0)!;
    const p1 = evalBridgeProfile(spec, c1)!;
    const ym = (p0.y + p1.y) * 0.5;
    const segLen = Math.hypot(step, p1.y - p0.y) + 0.15;
    const slope = Math.atan2(p1.y - p0.y, step);

    if (spec.axis === 'x') {
      bDummy.position.set(cm, ym - deckThickness * 0.5 - 0.04, spec.centerCross);
      bDummy.rotation.set(0, 0, slope);
      bDummy.scale.set(segLen, 1, 1);
    } else {
      bDummy.position.set(spec.centerCross, ym - deckThickness * 0.5 - 0.04, cm);
      bDummy.rotation.set(-slope, Math.PI / 2, 0);
      bDummy.scale.set(segLen, 1, 1);
    }
    bDummy.updateMatrix();
    girderInst.setMatrixAt(i, bDummy.matrix);

    let rSub = 0;
    for (const side of [-1, 1]) {
      if (spec.axis === 'x') {
        bDummy.position.set(cm, ym + 0.65, spec.centerCross + side * (halfW - 0.45));
        bDummy.rotation.set(0, 0, slope);
        bDummy.scale.set(segLen, 1, 1);
      } else {
        bDummy.position.set(spec.centerCross + side * (halfW - 0.45), ym + 0.65, cm);
        bDummy.rotation.set(-slope, Math.PI / 2, 0);
        bDummy.scale.set(segLen, 1, 1);
      }
      bDummy.updateMatrix();
      railInst.setMatrixAt(i * 2 + rSub, bDummy.matrix);
      rSub++;
    }

    if (i % 2 === 0 && ym > 2) {
      for (const side of [-1, 1]) {
        if (spec.axis === 'x') {
          const zWall = spec.centerCross + side * (halfW - 0.4);
          grid.insert({
            id: `${spec.id}_rail_${i}_${side}`,
            minX: c0,
            maxX: c1 + step,
            minY: ym,
            maxY: ym + 1.4,
            minZ: zWall - 0.5,
            maxZ: zWall + 0.5,
            tag: 'bridge',
          });
        } else {
          const xWall = spec.centerCross + side * (halfW - 0.4);
          grid.insert({
            id: `${spec.id}_rail_${i}_${side}`,
            minX: xWall - 0.5,
            maxX: xWall + 0.5,
            minY: ym,
            maxY: ym + 1.4,
            minZ: c0,
            maxZ: c1 + step,
            tag: 'bridge',
          });
        }
      }
    }
  }
  parent.add(girderInst, railInst);

  const pierCoords = [spec.deckStart, (spec.deckStart + spec.deckEnd) * 0.5, spec.deckEnd];
  const pierGeo = new THREE.CylinderGeometry(1.7, 2.2, 1, 10);
  for (const pc of pierCoords) {
    const prof = evalBridgeProfile(spec, pc)!;
    const h = prof.y + 12;
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(pierGeo, concreteMat);
      pier.scale.set(1, h, 1);
      if (spec.axis === 'x') {
        pier.position.set(pc, prof.y - h * 0.5, spec.centerCross + side * (halfW - 3));
      } else {
        pier.position.set(spec.centerCross + side * (halfW - 3), prof.y - h * 0.5, pc);
      }
      parent.add(pier);
    }
  }

  const towerPositions = [spec.deckStart + 4, spec.deckEnd - 4];
  const isBrooklynBridge = spec.id === 'south_harbor_suspension';
  const towerH = isBrooklynBridge ? 54 : 30;
  const colGeo = new THREE.BoxGeometry(isBrooklynBridge ? 3.8 : 2.6, towerH, isBrooklynBridge ? 3.8 : 2.6);
  const crossGeo = new THREE.BoxGeometry(isBrooklynBridge ? 3.4 : 2.0, isBrooklynBridge ? 3.6 : 2.2, halfW * 2 - 2);
  const neonStripGeo = new THREE.BoxGeometry(0.45, towerH - 4, 0.45);
  const graniteTowerMat = isBrooklynBridge
    ? new THREE.MeshStandardMaterial({ color: 0xb7ac9c, roughness: 0.84, metalness: 0.08 })
    : steelMat;

  for (const tc of towerPositions) {
    const towerGroup = new THREE.Group();
    const prof = evalBridgeProfile(spec, tc)!;
    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(colGeo, graniteTowerMat);
      col.position.set(0, prof.y + towerH * 0.5 - 4, side * (halfW - 1.5));
      towerGroup.add(col);
      if (!isBrooklynBridge) {
        const neon = new THREE.Mesh(neonStripGeo, neonMat);
        neon.position.set(1.4, prof.y + towerH * 0.5 - 4, side * (halfW - 1.5));
        towerGroup.add(neon);
      }
    }
    if (isBrooklynBridge) {
      // Iconic Brooklyn Bridge central granite pier + twin Gothic pointed-arch portals + crenellated crown!
      const centerPier = new THREE.Mesh(new THREE.BoxGeometry(3.8, towerH, 3.2), graniteTowerMat);
      centerPier.position.set(0, prof.y + towerH * 0.5 - 4, 0);
      towerGroup.add(centerPier);
      const upperCrown = new THREE.Mesh(new THREE.BoxGeometry(4.4, 9.5, halfW * 2 + 1.4), graniteTowerMat);
      upperCrown.position.set(0, prof.y + towerH - 9.5, 0);
      towerGroup.add(upperCrown);
      const corniceCap = new THREE.Mesh(new THREE.BoxGeometry(5.1, 1.8, halfW * 2 + 2.4), graniteTowerMat);
      corniceCap.position.set(0, prof.y + towerH - 4.2, 0);
      towerGroup.add(corniceCap);
      for (const side of [-1, 1]) {
        const archL = new THREE.Mesh(new THREE.BoxGeometry(3.4, 7.5, 1.5), graniteTowerMat);
        archL.position.set(0, prof.y + towerH - 16.5, side * (halfW * 0.5) - 2.6);
        archL.rotation.x = 0.42;
        const archR = new THREE.Mesh(new THREE.BoxGeometry(3.4, 7.5, 1.5), graniteTowerMat);
        archR.position.set(0, prof.y + towerH - 16.5, side * (halfW * 0.5) + 2.6);
        archR.rotation.x = -0.42;
        towerGroup.add(archL, archR);
      }
      const crownStrip = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.55, halfW * 2 + 1.8), neonMat);
      crownStrip.position.set(0, prof.y + towerH - 3.0, 0);
      towerGroup.add(crownStrip);
    } else {
      const beamTop = new THREE.Mesh(crossGeo, steelMat);
      beamTop.position.set(0, prof.y + towerH - 8, 0);
      towerGroup.add(beamTop);

      const beamMid = new THREE.Mesh(crossGeo, steelMat);
      beamMid.position.set(0, prof.y + towerH * 0.52, 0);
      towerGroup.add(beamMid);
    }

    if (spec.axis === 'x') {
      towerGroup.position.set(tc, 0, spec.centerCross);
    } else {
      towerGroup.position.set(spec.centerCross, 0, tc);
      towerGroup.rotation.y = Math.PI / 2;
    }
    parent.add(towerGroup);
  }

  const cableMat = new THREE.MeshStandardMaterial({ color: 0xbac4d8, metalness: 0.7, roughness: 0.3 });
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    const span = 14;
    for (let i = 0; i <= span; i++) {
      const u = i / span;
      const c = spec.startCoord + 14 + u * (totalLen - 28);
      const baseP = evalBridgeProfile(spec, c)!;
      const d1 = Math.abs(c - towerPositions[0]);
      const d2 = Math.abs(c - towerPositions[1]);
      const peak = Math.max(Math.exp(-(d1 * d1) / 900), Math.exp(-(d2 * d2) / 900));
      const y = baseP.y + 2 + peak * (towerH - 8);
      if (spec.axis === 'x') {
        pts.push(new THREE.Vector3(c, y, spec.centerCross + side * (halfW - 1.5)));
      } else {
        pts.push(new THREE.Vector3(spec.centerCross + side * (halfW - 1.5), y, c));
      }
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const cableGeo = new THREE.TubeGeometry(curve, 24, 0.24, 6, false);
    const cable = new THREE.Mesh(cableGeo, cableMat);
    parent.add(cable);
  }
}

export function buildCityWorld(
  scene: THREE.Scene,
  grid: SpatialHashGrid,
  textures: CityTextures,
  isSoftwareGl: boolean,
): CityWorld {
  const rng = createSeededRng(202609);
  const root = new THREE.Group();
  scene.add(root);

  const buildings: DestructibleBuilding[] = [];
  const enterableZones: EnterableZone[] = [];
  const windTunnels: WindTunnel[] = [];
  const launchPads: LaunchPad[] = [];
  const destructibles: DestructibleProp[] = [];
  const wetMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];
  const buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }> = [];

  // =========================================================================
  // HD PBR MATERIALS (backed by generated HD textures + Sobel normals + AO)
  // =========================================================================
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.asphaltMap,
    roughnessMap: textures.asphaltRoughness,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.52, 0.52),
    roughness: 0.72,
    metalness: 0.12,
  });
  wetMaterials.push(roadMat);

  // Clone bridge asphalt BEFORE applying GPU crater clip so bridges stay 100% solid
  const bridgeRoadMat = roadMat.clone();
  wetMaterials.push(bridgeRoadMat);
  patchMaterialWithCraterClip(roadMat);

  const sidewalkMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.sidewalkMap,
      normalMap: textures.sidewalkNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      aoMap: textures.sidewalkAo,
      aoMapIntensity: 0.85,
      roughness: 0.82,
      metalness: 0.04,
      vertexColors: true,
    }),
  );

  const parkGrassMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.parkGrassMap,
      normalMap: textures.parkGrassNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.92,
      metalness: 0.0,
      vertexColors: true,
    }),
  );

  const sandMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.sandMap,
      roughness: 0.9,
      metalness: 0.0,
      vertexColors: true,
    }),
  );

  const seawallMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0x4b505d,
      roughness: 0.86,
      metalness: 0.08,
    }),
  );

  const cliffRockMat = new THREE.MeshStandardMaterial({
    color: 0x4a4c54,
    roughness: 0.94,
    metalness: 0.04,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x262c3b,
    roughness: 0.36,
    metalness: 0.78,
  });

  const marbleMat = new THREE.MeshStandardMaterial({
    color: 0xebe6df,
    roughness: 0.22,
    metalness: 0.12,
  });

  const copperDomeMat = new THREE.MeshStandardMaterial({
    color: 0x458b7e,
    roughness: 0.44,
    metalness: 0.62,
  });

  const glassTowerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.glassTowerMap,
    normalMap: textures.glassTowerNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    emissive: 0xffffff,
    emissiveMap: textures.glassTowerEmissive,
    emissiveIntensity: 0.75,
    roughness: 0.22,
    metalness: 0.68,
  });
  emissiveMaterials.push(glassTowerMat);

  const viceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.viceArtDecoMap,
    normalMap: textures.viceArtDecoNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    emissive: 0xffffff,
    emissiveMap: textures.viceArtDecoEmissive,
    emissiveIntensity: 0.68,
    roughness: 0.58,
    metalness: 0.14,
  });
  emissiveMaterials.push(viceMat);

  const brickMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.brickFacadeMap,
    normalMap: textures.brickFacadeNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.84,
    metalness: 0.05,
  });

  const limestoneMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.limestoneMap,
    normalMap: textures.limestoneNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    emissive: 0xffffff,
    emissiveMap: textures.limestoneEmissive,
    emissiveIntensity: 0.8,
    roughness: 0.74,
    metalness: 0.08,
  });
  emissiveMaterials.push(limestoneMat);

  const suburbWallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.suburbWallMap,
    roughness: 0.84,
    metalness: 0.02,
  });

  const suburbRoofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.suburbRoofMap,
    roughness: 0.78,
    metalness: 0.05,
  });

  const harborConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.harborConcreteMap,
    roughness: 0.82,
    metalness: 0.1,
  });
  // Harbor GROUND-TOP variant only: craters punch this open so the excavated pit
  // is visible. The shared harborConcreteMat above stays solid for depot facades,
  // interiors and distant LOD blocks.
  const harborTopMat = patchMaterialWithCraterClip(harborConcreteMat.clone());

  const foundationAoMat = new THREE.MeshBasicMaterial({
    map: textures.foundationAoTex,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const rubbleMat = new THREE.MeshStandardMaterial({
    color: 0x3b3d44,
    roughness: 0.96,
    metalness: 0.08,
  });

  const neonVioletMat = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0xa855f7,
    emissiveIntensity: 1.05,
    roughness: 0.25,
    metalness: 0.15,
  });
  const neonCyanMat = new THREE.MeshStandardMaterial({
    color: 0x38e8ff,
    emissive: 0x06b6d4,
    emissiveIntensity: 1.05,
    roughness: 0.25,
    metalness: 0.15,
  });
  const neonPinkMat = new THREE.MeshStandardMaterial({
    color: 0xff77b7,
    emissive: 0xec4899,
    emissiveIntensity: 1.08,
    roughness: 0.25,
    metalness: 0.15,
  });
  const neonCrimsonMat = new THREE.MeshStandardMaterial({
    color: 0xff3b5c,
    emissive: 0xe11d48,
    emissiveIntensity: 1.12,
    roughness: 0.25,
    metalness: 0.15,
  });
  const neonAmberMat = new THREE.MeshStandardMaterial({
    color: 0xffbe3b,
    emissive: 0xd97706,
    emissiveIntensity: 1.02,
    roughness: 0.25,
    metalness: 0.15,
  });
  const warmCeilingMat = new THREE.MeshBasicMaterial({ color: 0xfff0cc });

  // Transparent reflective breakable architectural glass for real enterable multi-floor buildings
  const breakableGlassMat = new THREE.MeshStandardMaterial({
    color: 0x99d6ff,
    roughness: 0.08,
    metalness: 0.42,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
  });

  // Photorealistic NYC Architectural Facade Material Bank (6 authentic metropolitan skyscraper styles:
  // Curtain-Wall Glass, Beaux-Arts Limestone, SoHo Cast-Iron Brick, Midtown Steel-Granite,
  // Art Deco Fluted Terracotta, and Hudson Smoked-Glass — NEVER flat color stripes!)
  const archSpecklePattern = (() => {
    const pc = document.createElement('canvas');
    pc.width = 64;
    pc.height = 64;
    const pg = pc.getContext('2d')!;
    for (let i = 0; i < 90; i++) {
      const gx = (i * 73) % 64;
      const gy = (i * 137) % 64;
      pg.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.055)';
      pg.fillRect(gx, gy, 3 + (i % 4), 2);
    }
    return pg.createPattern(pc, 'repeat');
  })();

  const makeArchitecturalFloorMat = (opts: {
    wallHex: string;
    mortarHex: string;
    mullionHex: string;
    glassTop: string;
    glassBot: string;
    litHex: string;
    cols: number;
    rows: number;
    arched?: boolean;
    roughness: number;
    metalness: number;
    normalMap: THREE.Texture;
    seed: number;
  }): THREE.MeshStandardMaterial => {
    const W = 512;
    const H = 256;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;

    // 1. Stone / masonry / brushed aluminum spandrel base with subtle vertical weathering
    const baseGrad = g.createLinearGradient(0, 0, 0, H);
    baseGrad.addColorStop(0, opts.wallHex);
    baseGrad.addColorStop(0.5, opts.wallHex);
    baseGrad.addColorStop(1, opts.mortarHex);
    g.fillStyle = baseGrad;
    g.fillRect(0, 0, W, H);

    // Subtle ashlar stone / masonry course lines + tiled surface grain
    g.fillStyle = 'rgba(0,0,0,0.08)';
    for (let y = 0; y < H; y += 16) {
      g.fillRect(0, y, W, 1);
    }
    if (archSpecklePattern) {
      g.fillStyle = archSpecklePattern;
      g.fillRect(0, 0, W, H);
    }

    // Deep sculpted floor cornice ledge + underside AO shadow
    g.fillStyle = opts.mullionHex;
    g.fillRect(0, 0, W, 11);
    g.fillStyle = 'rgba(8,10,16,0.42)';
    g.fillRect(0, 11, W, 7);
    g.fillStyle = opts.mortarHex;
    g.fillRect(0, H - 12, W, 12);
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(0, H - 13, W, 2);

    // 2. Recessed multi-pane architectural windows with sky reflections, interior blinds & warm lit offices
    const cellW = W / opts.cols;
    const cellH = (H - 26) / opts.rows;
    const padX = Math.max(5, cellW * 0.14);
    const padY = Math.max(5, cellH * 0.14);

    for (let r = 0; r < opts.rows; r++) {
      for (let col = 0; col < opts.cols; col++) {
        const wx = col * cellW + padX;
        const wy = 16 + r * cellH + padY;
        const ww = cellW - padX * 2;
        const wh = cellH - padY * 2;

        // Carved stone / steel recessed window reveal & lintel shadow
        g.fillStyle = 'rgba(8,10,16,0.58)';
        g.fillRect(wx - 2, wy - 3, ww + 4, wh + 5);

        // Sky-reflecting architectural window glass gradient
        const wGrad = g.createLinearGradient(wx, wy, wx + ww * 0.35, wy + wh);
        wGrad.addColorStop(0, opts.glassTop);
        wGrad.addColorStop(0.6, opts.glassBot);
        wGrad.addColorStop(1, '#0c1320');
        g.fillStyle = wGrad;
        g.fillRect(wx, wy, ww, wh);

        // Warm lit office interior / venetian blinds variation
        const hsh = ((r * 53 + col * 37 + opts.seed * 17) ^ (col * 11)) & 31;
        if (hsh % 4 === 0) {
          const litGrad = g.createLinearGradient(wx, wy, wx, wy + wh);
          litGrad.addColorStop(0, opts.litHex);
          litGrad.addColorStop(0.55, 'rgba(255, 214, 150, 0.38)');
          litGrad.addColorStop(1, 'rgba(30, 26, 24, 0.55)');
          g.fillStyle = litGrad;
          g.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          // Interior desk / ceiling louver hint
          g.fillStyle = 'rgba(20,24,32,0.28)';
          g.fillRect(wx + 2, wy + wh * 0.68, ww - 4, wh * 0.28);
        } else if (hsh % 3 === 0) {
          // Half-drawn venetian blinds
          g.fillStyle = 'rgba(215, 224, 238, 0.16)';
          g.fillRect(wx + 1, wy + 1, ww - 2, wh * 0.42);
        }

        // Diagonal crisp sky specular reflection streak on glass
        g.fillStyle = 'rgba(220, 238, 255, 0.14)';
        g.beginPath();
        g.moveTo(wx + 2, wy + 2);
        g.lineTo(wx + ww * 0.48, wy + 2);
        g.lineTo(wx + 2, wy + wh * 0.62);
        g.closePath();
        g.fill();

        // Inner muntin / sash cross-bars
        g.fillStyle = opts.mullionHex;
        g.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
        g.fillRect(wx, wy + wh * 0.52, ww, 2);

        // Projecting window sill + subtle rain-streak grime beneath sill
        g.fillStyle = 'rgba(255,255,255,0.22)';
        g.fillRect(wx - 3, wy + wh, ww + 6, 3);
        g.fillStyle = 'rgba(6,8,12,0.34)';
        g.fillRect(wx - 2, wy + wh + 3, ww + 4, 4);

        if (opts.arched) {
          g.strokeStyle = opts.mullionHex;
          g.lineWidth = 3;
          g.strokeRect(wx - 1, wy - 1, ww + 2, wh + 2);
        }
      }
    }

    // Structural vertical corner & bay pilasters
    for (let col = 0; col <= opts.cols; col++) {
      const px = Math.round(col * cellW) - 2;
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.fillRect(px + 3, 14, 2, H - 26);
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.fillRect(px - 1, 14, 2, H - 26);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    tex.anisotropy = 4;
    return new THREE.MeshStandardMaterial({
      map: tex,
      normalMap: opts.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: opts.roughness,
      metalness: opts.metalness,
    });
  };

  const uniqueFloorMats = [
    // 0: Manhattan Blue-Slate Glass Curtain Wall
    makeArchitecturalFloorMat({
      wallHex: '#2c3c52', mortarHex: '#1b2636', mullionHex: '#647991',
      glassTop: '#5b83ab', glassBot: '#1d324d', litHex: 'rgba(255,224,168,0.75)',
      cols: 6, rows: 2, roughness: 0.24, metalness: 0.58, normalMap: textures.glassTowerNormal, seed: 1,
    }),
    // 1: Pre-War NYC Beaux-Arts Warm Limestone
    makeArchitecturalFloorMat({
      wallHex: '#bfb19d', mortarHex: '#8d7f6c', mullionHex: '#d8ccb8',
      glassTop: '#334863', glassBot: '#141f30', litHex: 'rgba(255,212,138,0.72)',
      cols: 5, rows: 2, arched: true, roughness: 0.72, metalness: 0.08, normalMap: textures.limestoneNormal, seed: 2,
    }),
    // 2: SoHo / Tribeca Weathered Red-Ochre Brownstone Brick
    makeArchitecturalFloorMat({
      wallHex: '#7d4638', mortarHex: '#522c23', mullionHex: '#a38f7c',
      glassTop: '#2e3f56', glassBot: '#141c29', litHex: 'rgba(255,204,132,0.74)',
      cols: 5, rows: 2, arched: true, roughness: 0.82, metalness: 0.06, normalMap: textures.brickFacadeNormal, seed: 3,
    }),
    // 3: Midtown Corporate Dark Granite & Bronze Mullions
    makeArchitecturalFloorMat({
      wallHex: '#3e424c', mortarHex: '#252830', mullionHex: '#8a7658',
      glassTop: '#4e6c8c', glassBot: '#1b283b', litHex: 'rgba(255,226,176,0.72)',
      cols: 6, rows: 2, roughness: 0.36, metalness: 0.45, normalMap: textures.glassTowerNormal, seed: 4,
    }),
    // 4: Art Deco Fluted Champagne Terracotta & Brass
    makeArchitecturalFloorMat({
      wallHex: '#c9b498', mortarHex: '#8f7758', mullionHex: '#b89a66',
      glassTop: '#3b5370', glassBot: '#192536', litHex: 'rgba(255,218,148,0.74)',
      cols: 5, rows: 2, roughness: 0.56, metalness: 0.18, normalMap: textures.viceArtDecoNormal, seed: 5,
    }),
    // 5: Hudson Yards Smoked Steel & Emerald-Reflective Glass
    makeArchitecturalFloorMat({
      wallHex: '#253140', mortarHex: '#151d29', mullionHex: '#53677d',
      glassTop: '#467385', glassBot: '#182d3b', litHex: 'rgba(218,236,255,0.68)',
      cols: 6, rows: 2, roughness: 0.22, metalness: 0.65, normalMap: textures.glassTowerNormal, seed: 6,
    }),
  ];
  const exposedRebarMat = new THREE.MeshStandardMaterial({
    color: 0x3b3836,
    roughness: 0.92,
    metalness: 0.35,
  });

  // =========================================================================
  // 1. ORGANIC SCULPTED GTA III / VICE CITY COASTAL ISLANDS & ROLLING HILLS
  //    (No flat square HTML boxes — chamfered coasts, rolling hills, rocky bluffs!)
  // =========================================================================
  const addSculptedIsland = (
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    topMat: THREE.Material,
    sculptHills: boolean,
    chamfer = 34,
  ) => {
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cz = (bounds.minZ + bounds.maxZ) * 0.5;
    const hw = w * 0.5;
    const hd = d * 0.5;

    // Chamfered organic seawall extrusion (octagonal coastal silhouette instead of rigid rectangle)
    const shape = new THREE.Shape();
    shape.moveTo(-hw + chamfer, -hd);
    shape.lineTo(hw - chamfer, -hd);
    shape.lineTo(hw, -hd + chamfer);
    shape.lineTo(hw, hd - chamfer);
    shape.lineTo(hw - chamfer, hd);
    shape.lineTo(-hw + chamfer, hd);
    shape.lineTo(-hw, hd - chamfer);
    shape.lineTo(-hw, -hd + chamfer);
    shape.closePath();

    const baseGeo = new THREE.ExtrudeGeometry(shape, { depth: 12, bevelEnabled: true, bevelThickness: 0.8, bevelSize: 1.5, bevelSegments: 2 });
    baseGeo.rotateX(Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, seawallMat);
    // ExtrudeGeometry bevelThickness (+0.8) extends upward after rotateX(PI/2); place at -0.88 so top sits flush at -0.08 beneath HD roads & sidewalks!
    baseMesh.position.set(cx, -0.88, cz);
    baseMesh.receiveShadow = true;
    root.add(baseMesh);

    // Subdivided top surface with vertex-color Ambient Occlusion + organic hills + crater deformation!
    const segs = isSoftwareGl ? (sculptHills ? 36 : 28) : (sculptHills ? 56 : 48);
    const topGeo = new THREE.PlaneGeometry(w, d, segs, segs);
    topGeo.rotateX(-Math.PI / 2);
    ensureUv2(topGeo);

    const pos = topGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      // Chamfer corners down smoothly below water so silhouette is organic
      const dx = Math.abs(pos.getX(i)) - (hw - chamfer);
      const dz = Math.abs(pos.getZ(i)) - (hd - chamfer);
      const cornerCut = dx > 0 && dz > 0 ? Math.max(0, dx + dz - chamfer) : 0;

      let y = sculptHills ? getTerrainHeight(wx, wz) : -0.02;
      if (cornerCut > 0) {
        y -= cornerCut * 0.65;
      }
      pos.setY(i, y);

      // Subtle baked Terrain AO: darker in valleys & coastal edges, brighter on sunny hillcrests
      const edgeDist = Math.min(hw - Math.abs(pos.getX(i)), hd - Math.abs(pos.getZ(i)));
      const aoCoast = Math.min(1, 0.72 + Math.max(0, edgeDist / 24) * 0.28);
      const aoHill = sculptHills ? Math.min(1.08, 0.84 + y * 0.04) : 1.0;
      const shade = aoCoast * aoHill;
      colors[i * 3] = shade;
      colors[i * 3 + 1] = shade;
      colors[i * 3 + 2] = shade;
    }
    topGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    topGeo.computeVertexNormals();

    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.set(cx, 0, cz);
    topMesh.receiveShadow = true;
    root.add(topMesh);
    deformableMeshes.push({
      mesh: topMesh,
      minX: cx - hw,
      maxX: cx + hw,
      minZ: cz - hd,
      maxZ: cz + hd,
    });
  };

  const deformableMeshes: Array<{
    mesh: THREE.Mesh;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  }> = [];

  addSculptedIsland(ISLAND_BOUNDS.midtown, sidewalkMat, false, 38);
  addSculptedIsland({ ...ISLAND_BOUNDS.vice, maxX: 620 }, sidewalkMat, false, 32);
  addSculptedIsland(ISLAND_BOUNDS.oakwood, parkGrassMat, true, 44);
  addSculptedIsland(ISLAND_BOUNDS.harbor, harborTopMat, false, 28);

  // Rolling Celestial North Waterfront Parkland Hills (organic lush park rising on Midtown's North bluff!)
  const addParkHillPatch = (cx: number, cz: number, w: number, d: number) => {
    const geo = new THREE.PlaneGeometry(w, d, 24, 24);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = cx + lx;
      const wz = cz + lz;
      const edge = Math.min(
        (w * 0.5 - Math.abs(lx)) / 14,
        (d * 0.5 - Math.abs(lz)) / 14,
      );
      const mask = Math.max(0, Math.min(1, edge));
      const h = getTerrainHeight(wx, wz) * mask + mask * 0.14;
      pos.setY(i, h);
      const s = 0.78 + Math.min(0.28, h * 0.05);
      cols[i * 3] = s;
      cols[i * 3 + 1] = s * 1.03;
      cols[i * 3 + 2] = s * 0.96;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, parkGrassMat);
    m.position.set(cx, 0.02, cz);
    m.receiveShadow = true;
    deformableMeshes.push({
      mesh: m,
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
    });
    root.add(m);
  };
  addParkHillPatch(-182, -192, 92, 82);
  addParkHillPatch(182, -192, 92, 82);
  // Lush raised grass boulevard medians along Grand Avenue Park Plaza
  addParkHillPatch(-70, 178, 72, 62);
  addParkHillPatch(70, 178, 72, 62);

  // Organic Sinuous Vice Beach Cove + Wooden Boardwalk Pier + Coastal Rock Headlands
  const beachGeo = new THREE.PlaneGeometry(66, 450, 18, 42);
  beachGeo.rotateX(-Math.PI / 2);
  const bPos = beachGeo.attributes.position as THREE.BufferAttribute;
  const bCols = new Float32Array(bPos.count * 3);
  for (let i = 0; i < bPos.count; i++) {
    const lx = bPos.getX(i); // -33..33
    const lz = bPos.getZ(i);
    const wave = Math.sin(lz * 0.022) * 8;
    const u = Math.max(0, Math.min(1, (lx + 33 - wave * 0.4) / 60));
    const y = -u * 3.8 + Math.sin(lz * 0.06) * 0.14 * (1 - u);
    bPos.setX(i, lx + wave * 0.35);
    bPos.setY(i, y);
    // Wet sand darkens naturally near the shoreline water!
    const wetness = u > 0.65 ? 0.74 : 1.0;
    bCols[i * 3] = wetness;
    bCols[i * 3 + 1] = wetness * 0.98;
    bCols[i * 3 + 2] = wetness * 0.94;
  }
  beachGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));
  beachGeo.computeVertexNormals();
  const beachMesh = new THREE.Mesh(beachGeo, sandMat);
  beachMesh.position.set(646, 0.02, 0);
  beachMesh.receiveShadow = true;
  root.add(beachMesh);

  // Wooden Vice Beach Ocean Pier jutting out over the turquoise waves
  const pierDeck = new THREE.Mesh(
    new THREE.BoxGeometry(58, 0.55, 11),
    new THREE.MeshStandardMaterial({ color: 0x8a6443, roughness: 0.88 }),
  );
  pierDeck.position.set(666, 1.35, 36);
  pierDeck.receiveShadow = true;
  root.add(pierDeck);
  const pierPilingGeos: THREE.BufferGeometry[] = [];
  for (let px = 644; px <= 692; px += 8) {
    for (const pz of [31.5, 40.5]) {
      const pGeo = new THREE.CylinderGeometry(0.35, 0.42, 7.5, 7);
      pGeo.translate(px, -2.4, pz);
      pierPilingGeos.push(pGeo);
    }
  }
  const mergedPilings = mergeStaticGeometries(pierPilingGeos);
  if (mergedPilings) {
    root.add(new THREE.Mesh(mergedPilings, seawallMat));
  }

  // Organic Coastal Cliff Boulders around island corners so coastlines look natural, NEVER boxy!
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const boulderSpecs: Array<[number, number, number, number, number]> = [
    [-236, -230, 14, 7, 12], [-222, -238, 10, 5.5, 9], [234, -230, 15, 7.5, 11],
    [224, 232, 13, 6, 11], [-234, 228, 14, 6.5, 12], [628, -214, 13, 6, 10],
    [624, 212, 14, 6.5, 11], [-658, -206, 16, 8, 13], [-656, 208, 15, 7, 13],
    [358, -215, 11, 5, 10], [358, 214, 12, 5.5, 11], [-216, 608, 13, 6, 11],
  ];
  const boulderInst = new THREE.InstancedMesh(rockGeo, cliffRockMat, boulderSpecs.length);
  const dummy = new THREE.Object3D();
  boulderSpecs.forEach(([rx, rz, sx, sy, sz], i) => {
    dummy.position.set(rx, -1.6 + sy * 0.25, rz);
    dummy.rotation.set(i * 0.4, i * 1.1, i * 0.2);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulderInst.setMatrixAt(i, dummy.matrix);
  });
  boulderInst.instanceMatrix.needsUpdate = true;
  boulderInst.computeBoundingSphere();
  root.add(boulderInst);

  // =========================================================================
  // 1B. NATURAL COASTAL GRASS EMBANKMENTS, LUSH BUSHES & MONUMENTAL SEAWALLS
  //     Replaces harsh flat slab drop-offs with lush green banks & stone walls!
  // =========================================================================
  const coastalGrassMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      color: 0x3b7a42,
      map: textures.parkGrassMap,
      roughness: 0.92,
      metalness: 0.02,
    }),
  );
  const coastalBushMat = new THREE.MeshStandardMaterial({
    color: 0x2d6b38,
    roughness: 0.88,
    metalness: 0.02,
  });
  const coastalBushLightMat = new THREE.MeshStandardMaterial({
    color: 0x4b8f48,
    roughness: 0.86,
    metalness: 0.02,
  });
  const fortressWallMat = new THREE.MeshStandardMaterial({
    color: 0x5c6473,
    map: textures.limestoneMap,
    roughness: 0.82,
    metalness: 0.12,
  });

  const bushCoords: Array<[number, number, number, number, number]> = [];
  const wallSegments: Array<{ x: number; y: number; z: number; w: number; h: number; d: number; rotY: number }> = [];

  // Helper: adds a sloped lush grassy shoreline bank dipping cleanly into the water + dense bush line
  const addGrassCoastSegment = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    outNx: number,
    outNz: number,
    bankWidth = 14,
  ) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 12) return;
    const mx = (x1 + x2) * 0.5 + outNx * (bankWidth * 0.42);
    const mz = (z1 + z2) * 0.5 + outNz * (bankWidth * 0.42);
    const segsL = Math.max(4, Math.min(20, Math.round(len / 18)));
    const geo = new THREE.PlaneGeometry(len, bankWidth, segsL, 4);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i); // -bankWidth/2 (inland) .. +bankWidth/2 (water)
      const t = (lz + bankWidth * 0.5) / bankWidth; // 0 inland -> 1 water
      const undulate = Math.sin(lx * 0.09) * 0.25 * (1 - t);
      const y = 0.08 * (1 - t) - t * t * 4.2 + undulate;
      pos.setY(i, y);
    }
    geo.computeVertexNormals();
    const bank = new THREE.Mesh(geo, coastalGrassMat);
    bank.position.set(mx, 0, mz);
    bank.rotation.y = Math.atan2(outNx, outNz);
    bank.receiveShadow = true;
    root.add(bank);

    // Scatter organic lush bushes along the top & slope of the embankment
    const bushSteps = Math.max(2, Math.floor(len / 9.5));
    for (let b = 0; b < bushSteps; b++) {
      const f = (b + 0.5) / bushSteps;
      const bx = x1 + (x2 - x1) * f + outNx * (1.2 + ((b * 7) % 5) * 0.9);
      const bz = z1 + (z2 - z1) * f + outNz * (1.2 + ((b * 11) % 5) * 0.9);
      const scaleXZ = 1.65 + ((b * 13) % 7) * 0.28;
      const scaleY = 1.15 + ((b * 5) % 5) * 0.22;
      const by = -0.35 + ((b % 3 === 0) ? 0.22 : -0.18);
      bushCoords.push([bx, by, bz, scaleXZ, scaleY]);
    }
  };

  // Helper: adds a monumental waterfront seawall / fortress retaining wall with stone pillars
  const addSeawallSegment = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    outNx: number,
    outNz: number,
    wallHeight = 4.6,
  ) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 12) return;
    const mx = (x1 + x2) * 0.5 + outNx * 1.4;
    const mz = (z1 + z2) * 0.5 + outNz * 1.4;
    const rotY = Math.atan2(outNx, outNz);
    wallSegments.push({ x: mx, y: wallHeight * 0.5 - 1.2, z: mz, w: len, h: wallHeight, d: 2.2, rotY });

    // Register solid seawall collider so Cel & cars collide cleanly with massive waterfront walls
    const isAlongX = Math.abs(outNz) > 0.5;
    const halfW = isAlongX ? len * 0.5 : 1.15;
    const halfD = isAlongX ? 1.15 : len * 0.5;
    grid.insert({
      id: `seawall_${Math.round(mx)}_${Math.round(mz)}`,
      minX: mx - halfW,
      maxX: mx + halfW,
      minY: -1.5,
      maxY: wallHeight - 1.2,
      minZ: mz - halfD,
      maxZ: mz + halfD,
      tag: 'building',
    });
  };

  // Helper to split a coastal edge cleanly around bridge openings (gap +/- 28m around bridge axis)
  const addEdgeWithBridgeGap = (
    fixedCoord: number,
    start: number,
    end: number,
    isHorizontalEdge: boolean,
    outDir: -1 | 1,
    gapCenter: number | null,
    style: 'grass' | 'wall',
    wallH = 4.2,
  ) => {
    const emit = (a: number, b: number) => {
      if (b - a < 14) return;
      const x1 = isHorizontalEdge ? a : fixedCoord;
      const z1 = isHorizontalEdge ? fixedCoord : a;
      const x2 = isHorizontalEdge ? b : fixedCoord;
      const z2 = isHorizontalEdge ? fixedCoord : b;
      const nx = isHorizontalEdge ? 0 : outDir;
      const nz = isHorizontalEdge ? outDir : 0;
      if (style === 'grass') {
        addGrassCoastSegment(x1, z1, x2, z2, nx, nz, 15);
      } else {
        addSeawallSegment(x1, z1, x2, z2, nx, nz, wallH);
      }
    };
    if (gapCenter !== null && gapCenter > start + 20 && gapCenter < end - 20) {
      emit(start, gapCenter - 26);
      emit(gapCenter + 26, end);
    } else {
      emit(start, end);
    }
  };

  // MIDTOWN: Lush grassy north & east waterfront embankments + monumental stone seawall along south & west bays!
  addEdgeWithBridgeGap(-248, -210, 210, true, -1, 0, 'grass');
  addEdgeWithBridgeGap(248, -210, 210, false, 1, 0, 'grass');
  addEdgeWithBridgeGap(248, -210, 210, true, 1, 0, 'wall', 5.0);
  addEdgeWithBridgeGap(-248, -210, 210, false, -1, 0, 'wall', 4.6);

  // OAKWOOD SUBURBS: All-natural lush rolling grass & bush shorelines dipping right into the ocean!
  addEdgeWithBridgeGap(-225, -626, -394, true, -1, null, 'grass');
  addEdgeWithBridgeGap(225, -626, -394, true, 1, null, 'grass');
  addEdgeWithBridgeGap(-670, -181, 181, false, -1, null, 'grass');
  addEdgeWithBridgeGap(-350, -181, 181, false, 1, 0, 'grass');

  // VICE STRIP: Lush tropical grass + coastal foliage on North/South/West (East already has Vice Beach!)
  addEdgeWithBridgeGap(-225, 382, 588, true, -1, null, 'grass');
  addEdgeWithBridgeGap(225, 382, 588, true, 1, null, 'grass');
  addEdgeWithBridgeGap(350, -193, 193, false, -1, 0, 'grass');

  // HARBOR DOCKS: Colossal concrete-stone harbor fortress seawalls around the deep-sea port!
  addEdgeWithBridgeGap(350, -202, 202, true, -1, 0, 'wall', 5.6);
  addEdgeWithBridgeGap(620, -202, 202, true, 1, null, 'wall', 6.4);
  addEdgeWithBridgeGap(-230, 378, 592, false, -1, null, 'wall', 5.8);
  addEdgeWithBridgeGap(230, 378, 592, false, 1, null, 'wall', 5.8);

  // OLD TOWN: Grassy emerald headland embankments on East/West/North + stone harbor wall on South approach!
  addEdgeWithBridgeGap(-670, -204, 204, true, -1, null, 'grass');
  addEdgeWithBridgeGap(-240, -634, -386, false, -1, null, 'grass');
  addEdgeWithBridgeGap(240, -634, -386, false, 1, null, 'grass');
  addEdgeWithBridgeGap(-350, -204, 204, true, 1, 0, 'wall', 4.4);

  // 90% MORE LUSH NATURE BUSHES EVERYWHERE across all 5 islands, roadsides, parks, plazas & hills!
  const bushRng = createSeededRng(202609);
  const addBushCluster = (cx: number, cz: number, count: number, spread: number, baseScale = 1.15) => {
    for (let k = 0; k < count; k++) {
      const ang = bushRng() * Math.PI * 2;
      const rad = bushRng() * spread;
      const bx = cx + Math.cos(ang) * rad;
      const bz = cz + Math.sin(ang) * rad;
      const by = Math.max(0.05, getTerrainHeight(bx, bz)) + 0.42;
      const sxz = baseScale * (0.78 + bushRng() * 0.95);
      const sy = baseScale * (0.62 + bushRng() * 0.65);
      bushCoords.push([bx, by, bz, sxz, sy]);
    }
  };
  // Dense roadside shrubbery lining Apex Core boulevards & park perimeters
  for (let z = -215; z <= 215; z += 18) {
    if (Math.abs(z) < 20 || Math.abs(z - 120) < 20 || Math.abs(z + 120) < 20) continue;
    addBushCluster(-15.5, z, 2, 1.8, 0.95);
    addBushCluster(15.5, z, 2, 1.8, 0.95);
    addBushCluster(-135.5, z, 1, 1.6, 1.0);
    addBushCluster(135.5, z, 1, 1.6, 1.0);
  }
  for (let x = -210; x <= 210; x += 22) {
    if (Math.abs(x) < 20 || Math.abs(x - 120) < 20 || Math.abs(x + 120) < 20) continue;
    addBushCluster(x, -15.5, 2, 1.7, 0.92);
    addBushCluster(x, 15.5, 2, 1.7, 0.92);
    addBushCluster(x, -135.5, 1, 1.7, 0.95);
    addBushCluster(x, 135.5, 1, 1.7, 0.95);
  }
  // Verdant Hills: lush green hillsides, suburban yards & park groves (hundreds of bushes!)
  for (let i = 0; i < 160; i++) {
    const bx = -368 - bushRng() * 272;
    const bz = -196 + bushRng() * 392;
    if (Math.abs(bz) < 16 || Math.abs(bx + 420) < 14 || Math.abs(bx + 560) < 14) continue;
    addBushCluster(bx, bz, 2, 3.8, 1.35);
  }
  // Solaris Strip: tropical coastal hedges, boardwalk palms & resort planters!
  for (let i = 0; i < 95; i++) {
    const bx = 365 + bushRng() * 240;
    const bz = -196 + bushRng() * 392;
    if (Math.abs(bz) < 16 || Math.abs(bx - 415) < 15 || Math.abs(bx - 555) < 16) continue;
    addBushCluster(bx, bz, 2, 3.0, 1.25);
  }
  // Ironport Docks: coastal scrub & perimeter embankments
  for (let i = 0; i < 60; i++) {
    const bx = -215 + bushRng() * 430;
    const bz = 385 + bushRng() * 205;
    if (Math.abs(bx) < 17 || Math.abs(bz - 430) < 15 || Math.abs(bz - 545) < 15) continue;
    addBushCluster(bx, bz, 2, 2.8, 1.15);
  }
  // Lantern Ward: lush garden hedges & north parklands!
  for (let i = 0; i < 95; i++) {
    const bx = -225 + bushRng() * 450;
    const bz = -645 + bushRng() * 255;
    if (Math.abs(bx) < 16 || Math.abs(bx - 96) < 14 || Math.abs(bx + 96) < 14) continue;
    if (Math.abs(bz + 485) < 15 || Math.abs(bz + 396) < 14 || Math.abs(bz + 595) < 14) continue;
    addBushCluster(bx, bz, 2, 3.2, 1.2);
  }

  // Batch render all bushes across all 5 islands in 2 single InstancedMesh draw calls (zero FPS impact!)
  if (bushCoords.length > 0) {
    const bushGeo = new THREE.DodecahedronGeometry(1, 1);
    const halfCount = Math.ceil(bushCoords.length / 2);
    const bushInstA = new THREE.InstancedMesh(bushGeo, coastalBushMat, halfCount);
    const bushInstB = new THREE.InstancedMesh(bushGeo, coastalBushLightMat, Math.max(1, bushCoords.length - halfCount));
    let ia = 0;
    let ib = 0;
    for (let i = 0; i < bushCoords.length; i++) {
      const [bx, by, bz, sxz, sy] = bushCoords[i];
      dummy.position.set(bx, by, bz);
      dummy.rotation.set((i * 0.3) % 1, (i * 1.2) % 6.28, 0);
      dummy.scale.set(sxz, sy, sxz * (0.85 + (i % 3) * 0.14));
      dummy.updateMatrix();
      if (i % 2 === 0 && ia < halfCount) {
        bushInstA.setMatrixAt(ia++, dummy.matrix);
      } else if (ib < bushCoords.length - halfCount) {
        bushInstB.setMatrixAt(ib++, dummy.matrix);
      }
    }
    bushInstA.count = ia;
    bushInstB.count = ib;
    bushInstA.instanceMatrix.needsUpdate = true;
    bushInstB.instanceMatrix.needsUpdate = true;
    bushInstA.computeBoundingSphere();
    bushInstB.computeBoundingSphere();
    bushInstA.receiveShadow = true;
    bushInstB.receiveShadow = true;
    root.add(bushInstA, bushInstB);
  }

  // Batch-merge all monumental waterfront seawall segments + architectural cap ledges (2 draw calls total!)
  if (wallSegments.length > 0) {
    const wallGeos: THREE.BufferGeometry[] = [];
    const copingGeos: THREE.BufferGeometry[] = [];
    for (const ws of wallSegments) {
      const wg = new THREE.BoxGeometry(ws.w, ws.h, ws.d);
      wg.rotateY(ws.rotY);
      wg.translate(ws.x, ws.y, ws.z);
      wallGeos.push(wg);

      const cg = new THREE.BoxGeometry(ws.w + 0.4, 0.42, ws.d + 0.55);
      cg.rotateY(ws.rotY);
      cg.translate(ws.x, ws.y + ws.h * 0.5 + 0.18, ws.z);
      copingGeos.push(cg);
    }
    const mergedWalls = mergeStaticGeometries(wallGeos);
    if (mergedWalls) {
      const m = new THREE.Mesh(mergedWalls, fortressWallMat);
      m.receiveShadow = true;
      root.add(m);
    }
    const mergedCopings = mergeStaticGeometries(copingGeos);
    if (mergedCopings) {
      root.add(new THREE.Mesh(mergedCopings, seawallMat));
    }
  }

  // =========================================================================
  // 2. DEFORMABLE HD ROAD NETWORK + RAISED GRANITE SIDEWALKS WITH CURBS ON ALL ROADS!
  // =========================================================================
  const allJunctions: Array<[number, number, number, number]> = [
    // Apex Core 3x3 + junctions
    [-120, -120, 22.8, 22.8], [0, -120, 22.8, 22.8], [120, -120, 22.8, 22.8],
    [-120, 0, 22.8, 22.8], [0, 0, 22.8, 22.8], [120, 0, 22.8, 22.8],
    [-120, 120, 22.8, 22.8], [0, 120, 22.8, 22.8], [120, 120, 22.8, 22.8],
    // Solaris Strip junctions
    [415, 0, 20.8, 22.8], [555, 0, 22.8, 22.8],
    // Verdant Hills junctions
    [-420, 0, 18.8, 20.8], [-560, 0, 18.8, 20.8],
    // Ironport Docks junctions
    [0, 430, 22.8, 20.8], [0, 545, 22.8, 20.8],
  ];

  // Raised granite curb ribbons must be crater-clipped too, otherwise a floating
  // gray sidewalk slab caps the excavated opening.
  const raisedSidewalkMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      map: textures.sidewalkMap,
      normalMap: textures.sidewalkNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.84,
      metalness: 0.05,
      color: 0xd4dae3,
    }),
  );

  const addSidewalkRibbon = (sx: number, sz: number, sw: number, sl: number, alongX: boolean) => {
    const segW = 2;
    const segL = Math.max(4, Math.min(28, Math.round(sl / 8)));
    const geo = new THREE.BoxGeometry(alongX ? sl : sw, 0.22, alongX ? sw : sl, alongX ? segL : segW, 1, alongX ? segW : segL);
    const m = new THREE.Mesh(geo, raisedSidewalkMat);
    m.position.set(sx, 0.11, sz);
    m.receiveShadow = true;
    root.add(m);
    const halfX = (alongX ? sl : sw) * 0.5;
    const halfZ = (alongX ? sw : sl) * 0.5;
    deformableMeshes.push({
      mesh: m,
      minX: sx - halfX,
      maxX: sx + halfX,
      minZ: sz - halfZ,
      maxZ: sz + halfZ,
    });
  };

  const addRoadStrip = (cx: number, cz: number, w: number, l: number, alongX: boolean) => {
    const segW = isSoftwareGl ? 3 : 5;
    const segL = Math.max(18, Math.min(isSoftwareGl ? 36 : 64, Math.round(l / 7.5)));
    const geo = new THREE.PlaneGeometry(w, l, segW, segL);
    geo.rotateX(-Math.PI / 2);
    if (alongX) geo.rotateY(Math.PI / 2);
    const uvAttr = geo.attributes.uv;
    const reps = Math.max(1, Math.round(l / 28));
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, uvAttr.getY(i) * reps);
    }
    const m = new THREE.Mesh(geo, roadMat);
    // Deterministic height stagger eliminates coplanar depth-fighting between NS and EW strips
    m.position.set(cx, alongX ? 0.032 : 0.024, cz);
    m.receiveShadow = true;
    root.add(m);
    const halfX = (alongX ? l : w) * 0.5;
    const halfZ = (alongX ? w : l) * 0.5;
    deformableMeshes.push({
      mesh: m,
      minX: cx - halfX,
      maxX: cx + halfX,
      minZ: cz - halfZ,
      maxZ: cz + halfZ,
    });

    // Proper Raised Granite Sidewalks with Curbs along BOTH sides of every road (split cleanly around junctions!)
    const swWidth = 3.2;
    const offset = w * 0.5 + swWidth * 0.5;
    const startCoord = (alongX ? cx : cz) - l * 0.5;
    const endCoord = (alongX ? cx : cz) + l * 0.5;
    // Collect any junction gaps intersecting this road
    const gaps: Array<[number, number]> = [];
    for (const [jx, jz, jw, jd] of allJunctions) {
      if (alongX) {
        if (Math.abs(jz - cz) < jd * 0.55 && jx + jw * 0.55 > startCoord && jx - jw * 0.55 < endCoord) {
          gaps.push([jx - jw * 0.56, jx + jw * 0.56]);
        }
      } else {
        if (Math.abs(jx - cx) < jw * 0.55 && jz + jd * 0.55 > startCoord && jz - jd * 0.55 < endCoord) {
          gaps.push([jz - jd * 0.56, jz + jd * 0.56]);
        }
      }
    }
    gaps.sort((a, b) => a[0] - b[0]);
    let cursor = startCoord;
    const segs: Array<[number, number]> = [];
    for (const [gs, ge] of gaps) {
      if (gs > cursor + 4) segs.push([cursor, gs]);
      cursor = Math.max(cursor, ge);
    }
    if (endCoord > cursor + 4) segs.push([cursor, endCoord]);

    for (const [s0, s1] of segs) {
      const segLen = s1 - s0;
      const mid = (s0 + s1) * 0.5;
      if (alongX) {
        addSidewalkRibbon(mid, cz - offset, swWidth, segLen, true);
        addSidewalkRibbon(mid, cz + offset, swWidth, segLen, true);
      } else {
        addSidewalkRibbon(cx - offset, mid, swWidth, segLen, false);
        addSidewalkRibbon(cx + offset, mid, swWidth, segLen, false);
      }
    }
  };

  for (const x of [-120, 0, 120]) addRoadStrip(x, 0, 22, 490, false);
  for (const z of [-120, 0, 120]) addRoadStrip(0, z, 22, 490, true);

  addRoadStrip(485, 0, 22, 270, true);
  addRoadStrip(415, 0, 20, 440, false);
  addRoadStrip(555, 0, 22, 440, false);

  addRoadStrip(-485, 0, 20, 270, true);
  addRoadStrip(-420, 0, 18, 430, false);
  addRoadStrip(-560, 0, 18, 430, false);

  addRoadStrip(0, 485, 22, 270, false);
  addRoadStrip(0, 430, 20, 450, true);
  addRoadStrip(0, 545, 20, 450, true);

  // Real-Life Asphalt Intersection Box Slabs at EVERY + and T Junction (subdivided so craters bend them too!)
  const juncCanvas = document.createElement('canvas');
  juncCanvas.width = 256;
  juncCanvas.height = 256;
  const jCtx = juncCanvas.getContext('2d')!;
  jCtx.fillStyle = '#252830';
  jCtx.fillRect(0, 0, 256, 256);
  if (archSpecklePattern) {
    jCtx.fillStyle = archSpecklePattern;
    jCtx.fillRect(0, 0, 256, 256);
  }
  jCtx.strokeStyle = 'rgba(12, 14, 19, 0.34)';
  jCtx.lineWidth = 14;
  jCtx.beginPath();
  jCtx.arc(0, 0, 128, 0, Math.PI * 0.5);
  jCtx.stroke();
  jCtx.beginPath();
  jCtx.arc(256, 256, 128, Math.PI, Math.PI * 1.5);
  jCtx.stroke();
  jCtx.fillStyle = 'rgba(236, 240, 248, 0.88)';
  jCtx.fillRect(14, 4, 228, 6);
  jCtx.fillRect(14, 246, 228, 6);
  jCtx.fillRect(4, 14, 6, 228);
  jCtx.fillRect(246, 14, 6, 228);
  jCtx.fillStyle = '#181b22';
  jCtx.beginPath();
  jCtx.arc(146, 114, 9, 0, Math.PI * 2);
  jCtx.fill();
  jCtx.strokeStyle = '#3b404d';
  jCtx.lineWidth = 2;
  jCtx.stroke();

  const juncTex = new THREE.CanvasTexture(juncCanvas);
  juncTex.colorSpace = THREE.SRGBColorSpace;
  juncTex.anisotropy = 4;
  const juncMat = patchMaterialWithCraterClip(
    new THREE.MeshStandardMaterial({
      map: juncTex,
      roughnessMap: textures.asphaltRoughness,
      roughness: 0.78,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  wetMaterials.push(juncMat);
  for (const [jx, jz, jw, jd] of allJunctions) {
    const jGeo = new THREE.PlaneGeometry(jw, jd, 6, 6);
    jGeo.rotateX(-Math.PI / 2);
    const jm = new THREE.Mesh(jGeo, juncMat);
    jm.position.set(jx, 0.04, jz);
    jm.receiveShadow = true;
    root.add(jm);
    deformableMeshes.push({
      mesh: jm,
      minX: jx - jw * 0.5,
      maxX: jx + jw * 0.5,
      minZ: jz - jd * 0.5,
      maxZ: jz + jd * 0.5,
    });
  }

  // =========================================================================
  // 3. FOUR SEAMLESS CONNECTED BRIDGES + NORTH OLD TOWN 5TH ISLAND
  // =========================================================================
  for (const spec of BRIDGES) {
    buildSeamlessBridge(
      spec,
      root,
      grid,
      bridgeRoadMat,
      seawallMat,
      steelMat,
      spec.id === 'east_vice_causeway'
        ? neonCyanMat
        : spec.id === 'west_oakwood_arch'
          ? neonVioletMat
          : spec.id === 'north_oldtown_bridge'
            ? neonAmberMat
            : neonCrimsonMat,
    );
  }

  const oldTownHandle = buildOldTownDistrict({
    root,
    grid,
    textures,
    buildings,
    enterableZones,
    destructibles,
    wetMaterials,
    emissiveMaterials,
    buildingFootprints,
    roadMat,
    sidewalkMat,
    parkGrassMat,
    seawallMat,
    cliffRockMat,
    rubbleMat,
    isSoftwareGl,
  });

  // =========================================================================
  // Helper: Dark Baked Architectural Foundation AO Skirt (Zero-alloc shared mats/geos!)
  // =========================================================================
  const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
  // Ground-contact AO aprons are clipped as well so a dark floating pad can never
  // sit on top of a crater under a building.
  const sharedApronMat = patchMaterialWithCraterClip(
    new THREE.MeshBasicMaterial({
      color: 0x05060b,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );
  const sharedRubbleMoundGeo = new THREE.ConeGeometry(0.56, 4.8, 7);
  const sharedRubbleSlabGeo = new THREE.BoxGeometry(3.5, 1.4, 2.8);
  const sharedRubbleEmberGeo = new THREE.DodecahedronGeometry(1.8, 0);
  const sharedRubbleEmberMat = new THREE.MeshBasicMaterial({ color: 0xff5a1f });

  const addFoundationAoSkirt = (group: THREE.Group, w: number, d: number, skipDoorFace?: '+z' | '-x' | '+x') => {
    const apron = new THREE.Mesh(unitPlaneGeo, sharedApronMat);
    apron.scale.set(w + 3.2, d + 3.2, 1);
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = 0.032;
    group.add(apron);

    if (skipDoorFace !== undefined) {
      const skirtH = 2.4;
      const pad = 0.14;
      const faces: Array<{ key: string; px: number; pz: number; len: number; ry: number }> = [
        { key: '+z', px: 0, pz: d * 0.5 + pad, len: w + 0.4, ry: 0 },
        { key: '-z', px: 0, pz: -d * 0.5 - pad, len: w + 0.4, ry: Math.PI },
        { key: '+x', px: w * 0.5 + pad, pz: 0, len: d + 0.4, ry: Math.PI / 2 },
        { key: '-x', px: -w * 0.5 - pad, pz: 0, len: d + 0.4, ry: -Math.PI / 2 },
      ];
      for (const f of faces) {
        if (f.key === skipDoorFace) continue;
        const m = new THREE.Mesh(unitPlaneGeo, foundationAoMat);
        m.scale.set(f.len, skirtH, 1);
        m.position.set(f.px, skirtH * 0.5, f.pz);
        m.rotation.y = f.ry;
        group.add(m);
      }
    }
  };

  // =========================================================================
  // Helper: Build Smoking Rubble Mound revealed when a building collapses!
  // =========================================================================
  const makeRubblePile = (x: number, z: number, w: number, d: number): THREE.Group => {
    const rGroup = new THREE.Group();
    rGroup.position.set(x, 0, z);
    const maxDim = Math.max(w, d);
    const mound = new THREE.Mesh(sharedRubbleMoundGeo, rubbleMat);
    mound.position.y = 2.1;
    mound.scale.set(maxDim, 0.72, d / Math.max(1, w) * maxDim);
    rGroup.add(mound);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const slab = new THREE.Mesh(sharedRubbleSlabGeo, rubbleMat);
      slab.position.set(Math.cos(a) * w * 0.28, 1.2 + (i % 2) * 0.9, Math.sin(a) * d * 0.28);
      slab.rotation.set(0.3 * i, a, 0.25 * (i % 3));
      rGroup.add(slab);
    }
    const ember = new THREE.Mesh(sharedRubbleEmberGeo, sharedRubbleEmberMat);
    ember.position.y = 2.4;
    rGroup.add(ember);
    rGroup.visible = false;
    root.add(rGroup);
    return rGroup;
  };

  // =========================================================================
  // 4. UNIQUE GTA III / VICE CITY ARCHITECTURAL LANDMARKS + ENTERABLE INTERIORS
  // =========================================================================
  type LandmarkArchetype =
    | 'artdeco_hotel'
    | 'neon_arcade'
    | 'glass_atrium'
    | 'grand_bank'
    | 'brick_bistro'
    | 'octagonal_spire'
    | 'stepped_condo'
    | 'harbor_depot'
    | 'apex_citadel';

  const addLandmarkBuilding = (opts: {
    id: string;
    name: string;
    x: number;
    z: number;
    w: number;
    d: number;
    h: number;
    archetype: LandmarkArchetype;
    enterable?: boolean;
    doorFace?: '+z' | '-x' | '+x';
    district?: string;
  }) => {
    const { id, name, x, z, w, d, h, archetype, enterable = false, doorFace = '+z' } = opts;
    const district =
      opts.district ??
      (archetype === 'artdeco_hotel' && x > 300
        ? 'SOLARIS STRIP'
        : archetype === 'harbor_depot'
          ? 'IRONPORT DOCKS'
          : 'APEX CORE');

    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const primaryMat =
      archetype === 'artdeco_hotel'
        ? viceMat
        : archetype === 'neon_arcade' || archetype === 'brick_bistro'
          ? brickMat
          : archetype === 'grand_bank' || archetype === 'stepped_condo'
            ? limestoneMat
            : archetype === 'harbor_depot'
              ? harborConcreteMat
              : glassTowerMat;

    const accentNeon =
      archetype === 'artdeco_hotel'
        ? neonPinkMat
        : archetype === 'neon_arcade'
          ? neonCyanMat
          : archetype === 'apex_citadel'
            ? neonCrimsonMat
            : neonVioletMat;

    const slodStyle: 0 | 1 | 2 | 3 | 4 =
      archetype === 'artdeco_hotel'
        ? 1
        : archetype === 'neon_arcade' || archetype === 'brick_bistro'
          ? 2
          : archetype === 'grand_bank' || archetype === 'stepped_condo'
            ? 3
            : archetype === 'harbor_depot'
              ? 4
              : 0;

    addFoundationAoSkirt(group, w, d, enterable ? doorFace : undefined);

    if (enterable) {
      // =====================================================================
      // REAL WALK-IN / FLY-IN ENTERABLE INTERIOR WITH FURNISHED LOBBY & CORE
      // =====================================================================
      const wallT = 1.5;
      const lobbyH = 9.0;
      const doorW = Math.min(10.5, (doorFace === '+z' ? w : d) * 0.44);

      const addWallBox = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, cid: string) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), primaryMat);
        m.position.set(cx, cy, cz);
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        group.add(m);
        grid.insert({
          id: `${id}_${cid}`,
          minX: x + cx - sx * 0.5,
          maxX: x + cx + sx * 0.5,
          minY: cy - sy * 0.5,
          maxY: cy + sy * 0.5,
          minZ: z + cz - sz * 0.5,
          maxZ: z + cz + sz * 0.5,
          tag: 'wall',
          buildingId: id,
          destructible: true,
        });
      };

      // Build 3 solid perimeter walls + 1 open doorway face (so Cel walks straight inside!)
      if (doorFace === '+z') {
        addWallBox(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5, w, lobbyH, wallT, 'wBack');
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wLeft');
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wRight');
        const jambW = Math.max(2.5, (w - doorW) * 0.5);
        addWallBox(-(w * 0.5 - jambW * 0.5), lobbyH * 0.5, d * 0.5 - wallT * 0.5, jambW, lobbyH, wallT, 'wJL');
        addWallBox(w * 0.5 - jambW * 0.5, lobbyH * 0.5, d * 0.5 - wallT * 0.5, jambW, lobbyH, wallT, 'wJR');
      } else if (doorFace === '-x') {
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wBack');
        addWallBox(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5, w, lobbyH, wallT, 'wNorth');
        addWallBox(0, lobbyH * 0.5, d * 0.5 - wallT * 0.5, w, lobbyH, wallT, 'wSouth');
        const jambD = Math.max(2.5, (d - doorW) * 0.5);
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, -(d * 0.5 - jambD * 0.5), wallT, lobbyH, jambD, 'wJN');
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, d * 0.5 - jambD * 0.5, wallT, lobbyH, jambD, 'wJS');
      } else {
        // doorFace === '+x'
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wBack');
        addWallBox(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5, w, lobbyH, wallT, 'wNorth');
        addWallBox(0, lobbyH * 0.5, d * 0.5 - wallT * 0.5, w, lobbyH, wallT, 'wSouth');
        const jambD = Math.max(2.5, (d - doorW) * 0.5);
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, -(d * 0.5 - jambD * 0.5), wallT, lobbyH, jambD, 'wJN');
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, d * 0.5 - jambD * 0.5, wallT, lobbyH, jambD, 'wJS');
      }

      // Grounded Architectural Portico Canopy + Supporting Columns + Warm Lit Open Doorway Portal
      const marquee = new THREE.Group();
      const awningW = doorW + 2.6;
      const awningH = 5.6;
      const awningBody = new THREE.Mesh(new THREE.BoxGeometry(awningW, 0.95, 2.8), steelMat);
      awningBody.position.y = awningH;
      const awningGlow = new THREE.Mesh(new THREE.BoxGeometry(awningW + 0.24, 0.24, 2.95), accentNeon);
      awningGlow.position.y = awningH - 0.42;
      const underLight = new THREE.Mesh(new THREE.PlaneGeometry(awningW - 0.8, 2.2), warmCeilingMat);
      underLight.rotation.x = Math.PI / 2;
      underLight.position.y = awningH - 0.52;
      marquee.add(awningBody, awningGlow, underLight);

      // Two sleek architectural steel-and-marble portico columns grounding the awning to the sidewalk
      for (const side of [-1, 1]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, awningH - 0.4, 8), marbleMat);
        col.position.set(side * (awningW * 0.46), (awningH - 0.4) * 0.5, 1.05);
        const colBase = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.42, 0.75), steelMat);
        colBase.position.set(side * (awningW * 0.46), 0.21, 1.05);
        marquee.add(col, colBase);
      }

      // Inviting red/violet entry carpet leading straight from the sidewalk into the lit interior lobby!
      const carpetMat = new THREE.MeshStandardMaterial({
        color: archetype === 'artdeco_hotel' ? 0x9f1239 : archetype === 'neon_arcade' ? 0x4c1d95 : 0x1e3a5f,
        roughness: 0.78,
      });
      const carpet = new THREE.Mesh(new THREE.PlaneGeometry(doorW * 0.56, 4.6), carpetMat);
      carpet.rotation.x = -Math.PI / 2;
      carpet.position.set(0, 0.09, -0.4);
      marquee.add(carpet);

      if (doorFace === '+z') {
        marquee.position.set(0, 0, d * 0.5 + 1.25);
      } else if (doorFace === '-x') {
        marquee.position.set(-w * 0.5 - 1.25, 0, 0);
        marquee.rotation.y = -Math.PI / 2;
      } else {
        marquee.position.set(w * 0.5 + 1.25, 0, 0);
        marquee.rotation.y = Math.PI / 2;
      }
      group.add(marquee);

      // Polished Interior Floor + Warm Glowing Ceiling Light Strips
      const floorColor =
        archetype === 'neon_arcade' ? 0x1e1838 : archetype === 'brick_bistro' ? 0x5c3d2e : 0xe4dfd7;
      const interiorFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(w - wallT * 1.9, d - wallT * 1.9),
        new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.24, metalness: 0.16 }),
      );
      interiorFloor.rotation.x = -Math.PI / 2;
      interiorFloor.position.y = 0.08;
      group.add(interiorFloor);

      for (const offset of [-w * 0.24, w * 0.24]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, d * 0.62), warmCeilingMat);
        strip.position.set(offset, lobbyH - 0.25, 0);
        group.add(strip);
      }

      // Rich Destructible Interior Furniture (Archetype-specific so every interior is an event!)
      const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b442c, roughness: 0.55 });
      const velvetMat = new THREE.MeshStandardMaterial({
        color: archetype === 'artdeco_hotel' ? 0x9d174d : archetype === 'neon_arcade' ? 0x4c1d95 : 0x1e3a5f,
        roughness: 0.72,
      });

      const addFurnitureProp = (px: number, py: number, pz: number, mesh: THREE.Object3D, pName: string) => {
        mesh.position.set(px, py, pz);
        group.add(mesh);
        destructibles.push({
          id: `${id}_${pName}`,
          buildingId: id,
          mesh,
          x: x + px,
          y: py,
          z: z + pz,
          hp: 40,
          destroyed: false,
          kind: 'furniture',
        });
      };

      if (archetype === 'neon_arcade') {
        // Rows of glowing neon arcade cabinets + snack vending machine!
        for (let i = -1; i <= 1; i++) {
          const cab = new THREE.Group();
          const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.3, 1.3), steelMat);
          body.position.y = 1.15;
          const screen = new THREE.Mesh(
            new THREE.BoxGeometry(1.1, 0.9, 0.12),
            i === 0 ? neonPinkMat : neonCyanMat,
          );
          screen.position.set(0, 1.55, 0.65);
          cab.add(body, screen);
          addFurnitureProp(-w * 0.22, 0, i * 4.4, cab, `arcade_${i}`);
        }
      } else {
        // Grand Reception Counter + Computer Monitor + Velvet Lounge Sofas + Office Chairs + Potted Plants
        const counterGroup = new THREE.Group();
        const counter = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.35, 1.8), deskWoodMat);
        counter.position.y = 0.68;
        const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.08), neonCyanMat);
        monitor.position.set(-1.1, 1.72, 0.15);
        const monitor2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.08), neonVioletMat);
        monitor2.position.set(1.1, 1.72, 0.15);
        counterGroup.add(counter, monitor, monitor2);
        addFurnitureProp(0, 0, -d * 0.22, counterGroup, 'counter');

        for (const side of [-1, 1]) {
          const sofa = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.0, 1.5), velvetMat);
          addFurnitureProp(side * (w * 0.24), 0.55, d * 0.14, sofa, `sofa_${side}`);

          const table = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.2), marbleMat);
          addFurnitureProp(side * (w * 0.24), 0.32, d * 0.14 - 2.1, table, `table_${side}`);

          // Potted indoor tree & executive chair
          const plant = new THREE.Group();
          const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.36, 0.72, 8), marbleMat);
          pot.position.y = 0.36;
          const foliage = new THREE.Mesh(
            new THREE.DodecahedronGeometry(0.72, 0),
            new THREE.MeshStandardMaterial({ color: 0x2d7a47, roughness: 0.78 }),
          );
          foliage.position.y = 1.35;
          plant.add(pot, foliage);
          addFurnitureProp(side * (w * 0.36), 0, -d * 0.32, plant, `plant_${side}`);
        }
      }

      // Glowing Vending Machine in corner of every enterable lobby
      const vend = new THREE.Group();
      const vBody = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.25, 1.05), steelMat);
      vBody.position.y = 1.12;
      const vFront = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.45, 0.1), accentNeon);
      vFront.position.set(0, 1.25, 0.52);
      vend.add(vBody, vFront);
      addFurnitureProp(w * 0.34, 0, d * 0.28, vend, 'vending');

      // Climbable 3D Interior Staircase + Elevated Mezzanine Balcony (y = 4.4m) inside enterable lobbies!
      if (w >= 20 && d >= 20) {
        const mezY = 4.4;
        const mezD = Math.max(4.5, d * 0.26);
        const mezZ = -d * 0.5 + wallT + mezD * 0.5;
        const mezSlab = new THREE.Mesh(new THREE.BoxGeometry(w - wallT * 2.2, 0.45, mezD), marbleMat);
        mezSlab.position.set(0, mezY - 0.22, mezZ);
        group.add(mezSlab);
        grid.insert({
          id: `${id}_mezzanine`,
          minX: x - (w * 0.5 - wallT),
          maxX: x + (w * 0.5 - wallT),
          minY: mezY - 0.45,
          maxY: mezY,
          minZ: z + mezZ - mezD * 0.5,
          maxZ: z + mezZ + mezD * 0.5,
          tag: 'floor',
          buildingId: id,
          destructible: true,
        });
        const rail = new THREE.Mesh(new THREE.BoxGeometry(w - wallT * 2.4, 0.95, 0.16), steelMat);
        rail.position.set(0, mezY + 0.48, mezZ + mezD * 0.5 - 0.12);
        group.add(rail);

        // 8 physical climbable stair steps along the side wall leading right up onto the mezzanine!
        const stairX = -w * 0.5 + wallT + 1.5;
        const stepCount = 8;
        const stepRun = 1.15;
        const stepRise = mezY / stepCount;
        const stairStartZ = mezZ + mezD * 0.5 + stepCount * stepRun;
        for (let st = 0; st < stepCount; st++) {
          const sy = (st + 1) * stepRise;
          const sz = stairStartZ - st * stepRun;
          const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(2.6, stepRise, stepRun + 0.08), marbleMat);
          stepMesh.position.set(stairX, sy - stepRise * 0.5, sz);
          group.add(stepMesh);
          grid.insert({
            id: `${id}_stair_${st}`,
            minX: x + stairX - 1.3,
            maxX: x + stairX + 1.3,
            minY: sy - stepRise,
            maxY: sy,
            minZ: z + sz - stepRun * 0.5,
            maxZ: z + sz + stepRun * 0.5,
            tag: 'floor',
            buildingId: id,
            destructible: true,
          });
        }
      }

      // Volatile Structural Power Core inside every Enterable Building (destroy to collapse whole tower!)
      const coreGroup = new THREE.Group();
      const coreCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 1), neonCrimsonMat);
      const coreRing = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.12, 8, 18), accentNeon);
      coreRing.rotation.x = Math.PI / 2;
      coreGroup.add(coreCrystal, coreRing);
      coreGroup.position.set(0, 2.7, 0);
      group.add(coreGroup);
      destructibles.push({
        id: `${id}_core`,
        buildingId: id,
        mesh: coreGroup,
        x,
        y: 2.7,
        z,
        hp: 85,
        destroyed: false,
        kind: 'core',
      });

      // Register Enterable Interior Zone for HUD ("INSIDE: CELESTIAL GRAND HOTEL")
      enterableZones.push({
        id,
        name,
        minX: x - w * 0.46,
        maxX: x + w * 0.46,
        minY: 0,
        maxY: lobbyH,
        minZ: z - d * 0.46,
        maxZ: z + d * 0.46,
      });

      // =====================================================================
      // REAL MULTI-FLOOR INTERIORS ABOVE LOBBY (UNIQUE TEXTURE PER FLOOR +
      // BREAKABLE GLASS WINDOWS YOU CAN SMASH & ENTER!) + PARTIAL COLLAPSE
      // =====================================================================
      const sections: BuildingSection[] = [];
      const upperH = Math.max(14, h - lobbyH);
      const accessibleFloors = h >= 68 ? 2 : 1;
      const floorStepH = 5.2;
      const roomWallT = 0.7;

      // Real multi-floor rooms above the lobby (each floor has a unique facade texture & breakable windows!)
      for (let fl = 0; fl < accessibleFloors; fl++) {
        const fy = lobbyH + fl * floorStepH;
        const flMat = uniqueFloorMats[(fl + buildings.length) % uniqueFloorMats.length];
        const secId = `${id}_fl${fl}`;
        const flGroup = new THREE.Group();
        flGroup.position.set(0, fy, 0);
        group.add(flGroup);

        // Real interior floor slab + ceiling slab + warm interior ceiling strip + inner columns/desks
        const slab = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, 0.42, d * 0.94), flMat);
        slab.position.y = 0.21;
        slab.receiveShadow = true;
        flGroup.add(slab);

        const ceilLight = new THREE.Mesh(new THREE.BoxGeometry(w * 0.46, 0.14, d * 0.46), warmCeilingMat);
        ceilLight.position.y = floorStepH - 0.18;
        flGroup.add(ceilLight);

        // Corner structural piers (leaving wide panoramic window bays on all 4 sides!)
        const pierSz = 2.1;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const pier = new THREE.Mesh(new THREE.BoxGeometry(pierSz, floorStepH, pierSz), flMat);
            pier.position.set(sx * (w * 0.47 - pierSz * 0.5), floorStepH * 0.5, sz * (d * 0.47 - pierSz * 0.5));
            flGroup.add(pier);
          }
        }
        // Interior office desks / lounge tables visible right through the glass!
        const innerDesk = new THREE.Mesh(
          new THREE.BoxGeometry(Math.min(5.2, w * 0.28), 0.95, Math.min(2.6, d * 0.16)),
          marbleMat,
        );
        innerDesk.position.set(fl % 2 === 0 ? -w * 0.14 : w * 0.14, 0.85, 0);
        flGroup.add(innerDesk);

        // Floor slab collider so Cel can land and walk inside EVERY floor after breaking its window!
        const slabColId = `${secId}_slab`;
        grid.insert({
          id: slabColId,
          minX: x - w * 0.47,
          maxX: x + w * 0.47,
          minY: fy,
          maxY: fy + 0.45,
          minZ: z - d * 0.47,
          maxZ: z + d * 0.47,
          tag: 'floor',
          buildingId: id,
          destructible: true,
        });

        const winExtraCols: string[] = [slabColId];
        // Breakable transparent glass panes on all 4 facades of this floor!
        const winSpanX = Math.max(4, w * 0.94 - pierSz * 2.1);
        const winSpanZ = Math.max(4, d * 0.94 - pierSz * 2.1);
        const winH = floorStepH - 0.85;
        const winFaces: Array<{ key: string; lx: number; lz: number; sx: number; sz: number }> = [
          { key: 'N', lx: 0, lz: -d * 0.47 + 0.2, sx: winSpanX, sz: 0.22 },
          { key: 'S', lx: 0, lz: d * 0.47 - 0.2, sx: winSpanX, sz: 0.22 },
          { key: 'W', lx: -w * 0.47 + 0.2, lz: 0, sx: 0.22, sz: winSpanZ },
          { key: 'E', lx: w * 0.47 - 0.2, lz: 0, sx: 0.22, sz: winSpanZ },
        ];
        for (const wf of winFaces) {
          const gMesh = new THREE.Mesh(new THREE.BoxGeometry(wf.sx, winH, wf.sz), breakableGlassMat);
          gMesh.position.set(wf.lx, 0.45 + winH * 0.5, wf.lz);
          flGroup.add(gMesh);

          // Mullion sill & transom bar
          const sill = new THREE.Mesh(
            new THREE.BoxGeometry(wf.sx + 0.15, 0.35, wf.sz + 0.18),
            flMat,
          );
          sill.position.set(wf.lx, 0.52, wf.lz);
          flGroup.add(sill);

          const wColId = `${secId}_win_${wf.key}`;
          winExtraCols.push(wColId);
          grid.insert({
            id: wColId,
            minX: x + wf.lx - Math.max(0.35, wf.sx * 0.5),
            maxX: x + wf.lx + Math.max(0.35, wf.sx * 0.5),
            minY: fy + 0.45,
            maxY: fy + floorStepH - 0.15,
            minZ: z + wf.lz - Math.max(0.35, wf.sz * 0.5),
            maxZ: z + wf.lz + Math.max(0.35, wf.sz * 0.5),
            tag: 'glass',
            buildingId: id,
            destructible: true,
          });
          destructibles.push({
            id: wColId,
            buildingId: id,
            colliderId: wColId,
            mesh: gMesh,
            x: x + wf.lx,
            y: fy + floorStepH * 0.5,
            z: z + wf.lz,
            hp: 22,
            destroyed: false,
            kind: 'glass',
          });
        }

        // Register this floor as an enterable zone too!
        enterableZones.push({
          id,
          name: `${name} — FL.${fl + 2}`,
          minX: x - w * 0.46,
          maxX: x + w * 0.46,
          minY: fy,
          maxY: fy + floorStepH,
          minZ: z - d * 0.46,
          maxZ: z + d * 0.46,
        });

        // Core structural center pillar collider for localized damage
        const coreColId = `${secId}_core`;
        grid.insert({
          id: coreColId,
          minX: x - roomWallT * 2.2,
          maxX: x + roomWallT * 2.2,
          minY: fy + 0.45,
          maxY: fy + floorStepH,
          minZ: z - roomWallT * 2.2,
          maxZ: z + roomWallT * 2.2,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
        sections.push({
          id: secId,
          colliderId: coreColId,
          extraColliderIds: winExtraCols,
          group: flGroup,
          x,
          y: fy + floorStepH * 0.5,
          z,
          w: w * 0.94,
          h: floorStepH,
          d: d * 0.94,
          hp: 115,
          maxHp: 115,
          broken: false,
          fallProgress: 0,
          fallAxisX: 1,
          fallAxisZ: 0,
          floorIndex: fl,
          columnKey: 'center',
        });
      }

      // Upper skyscraper shaft subdivided into 2x2 independent quadrants × vertical tiers
      // so attacking one side tears down ONLY that side slowly!
      const shaftStartY = lobbyH + accessibleFloors * floorStepH;
      const remShaftH = Math.max(8, lobbyH + upperH * 0.78 - shaftStartY);
      const tiers = Math.min(3, Math.max(1, Math.round(remShaftH / 12)));
      const tierH = remShaftH / tiers;
      const qW = (w * 0.92) * 0.5;
      const qD = (d * 0.92) * 0.5;
      const quads: Array<[string, number, number]> = [
        ['NW', -qW * 0.5, -qD * 0.5],
        ['NE', qW * 0.5, -qD * 0.5],
        ['SW', -qW * 0.5, qD * 0.5],
        ['SE', qW * 0.5, qD * 0.5],
      ];

      for (let ti = 0; ti < tiers; ti++) {
        const ty = shaftStartY + ti * tierH;
        const tMat = uniqueFloorMats[(accessibleFloors + ti + buildings.length) % uniqueFloorMats.length];
        for (const [qKey, qx, qz] of quads) {
          const secId = `${id}_q_${qKey}_${ti}`;
          const secGroup = new THREE.Group();
          secGroup.position.set(qx, ty + tierH * 0.5, qz);
          const block = new THREE.Mesh(new THREE.BoxGeometry(qW - 0.08, tierH - 0.08, qD - 0.08), tMat);
          block.receiveShadow = true;
          secGroup.add(block);
          group.add(secGroup);

          const colId = `${secId}_col`;
          grid.insert({
            id: colId,
            minX: x + qx - qW * 0.5,
            maxX: x + qx + qW * 0.5,
            minY: ty,
            maxY: ty + tierH,
            minZ: z + qz - qD * 0.5,
            maxZ: z + qz + qD * 0.5,
            tag: 'building',
            buildingId: id,
            destructible: true,
          });
          sections.push({
            id: secId,
            colliderId: colId,
            group: secGroup,
            x: x + qx,
            y: ty + tierH * 0.5,
            z: z + qz,
            w: qW,
            h: tierH,
            d: qD,
            hp: 105,
            maxHp: 105,
            broken: false,
            fallProgress: 0,
            fallAxisX: Math.sign(qx) || 1,
            fallAxisZ: Math.sign(qz) || 1,
            floorIndex: accessibleFloors + ti,
            columnKey: qKey,
          });
        }
      }

      // Unique Landmark Crown above the modular upper shaft + SOLID 3D COLLIDERS so Cel never clips through tops!
      const crownBaseY = shaftStartY + remShaftH;
      const crownH = Math.max(6, upperH * 0.24);
      if (archetype === 'grand_bank') {
        for (let ci = -2; ci <= 2; ci++) {
          if (ci === 0) continue;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.78, lobbyH, 10), marbleMat);
          if (doorFace === '-x') col.position.set(-w * 0.5 - 0.5, lobbyH * 0.5, ci * 3.4);
          else if (doorFace === '+x') col.position.set(w * 0.5 + 0.5, lobbyH * 0.5, ci * 3.4);
          else col.position.set(ci * 3.4, lobbyH * 0.5, d * 0.5 + 0.5);
          group.add(col);
        }
        const domeR = Math.min(w, d) * 0.34;
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(domeR, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          copperDomeMat,
        );
        dome.position.set(0, crownBaseY, 0);
        group.add(dome);
        grid.insert({
          id: `${id}_crown_dome`,
          minX: x - domeR * 0.85,
          maxX: x + domeR * 0.85,
          minY: crownBaseY,
          maxY: crownBaseY + domeR,
          minZ: z - domeR * 0.85,
          maxZ: z + domeR * 0.85,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      } else if (archetype === 'artdeco_hotel') {
        const tier2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, crownH, d * 0.72), viceMat);
        tier2.position.set(0, crownBaseY + crownH * 0.5, 0);
        group.add(tier2);
        const decoBand = new THREE.Mesh(new THREE.BoxGeometry(w * 0.76, 0.75, d * 0.76), neonPinkMat);
        decoBand.position.set(0, crownBaseY + crownH - 0.5, 0);
        group.add(decoBand);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 9.5, d * 0.45), marbleMat);
        fin.position.set(0, crownBaseY + crownH + 4.5, 0);
        group.add(fin);
        grid.insert({
          id: `${id}_crown_deco`,
          minX: x - w * 0.36,
          maxX: x + w * 0.36,
          minY: crownBaseY,
          maxY: crownBaseY + crownH,
          minZ: z - d * 0.36,
          maxZ: z + d * 0.36,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
        grid.insert({
          id: `${id}_crown_fin`,
          minX: x - 0.9,
          maxX: x + 0.9,
          minY: crownBaseY + crownH,
          maxY: crownBaseY + crownH + 9.2,
          minZ: z - d * 0.225,
          maxZ: z + d * 0.225,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      } else if (archetype === 'neon_arcade' || archetype === 'brick_bistro') {
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.9, 1.2, d + 0.9), seawallMat);
        cornice.position.set(0, crownBaseY + 0.6, 0);
        group.add(cornice);
        const roofSign = new THREE.Mesh(new THREE.BoxGeometry(w * 0.65, 3.8, 0.5), accentNeon);
        roofSign.position.set(0, crownBaseY + 3.8, 0);
        if (doorFace === '-x' || doorFace === '+x') roofSign.rotation.y = Math.PI / 2;
        group.add(roofSign);
        grid.insert({
          id: `${id}_crown_cornice`,
          minX: x - (w + 0.9) * 0.5,
          maxX: x + (w + 0.9) * 0.5,
          minY: crownBaseY,
          maxY: crownBaseY + 1.25,
          minZ: z - (d + 0.9) * 0.5,
          maxZ: z + (d + 0.9) * 0.5,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      } else {
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.32, w * 0.44, crownH + 6, 8), primaryMat);
        crown.position.set(0, crownBaseY + (crownH + 6) * 0.5, 0);
        group.add(crown);
        grid.insert({
          id: `${id}_crown_cyl`,
          minX: x - w * 0.38,
          maxX: x + w * 0.38,
          minY: crownBaseY,
          maxY: crownBaseY + crownH + 6,
          minZ: z - d * 0.38,
          maxZ: z + d * 0.38,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      }

      const rubbleGroup = makeRubblePile(x, z, w, d);
      root.add(group);
      buildings.push({
        id,
        name,
        group,
        rubbleGroup,
        x,
        z,
        w,
        d,
        h,
        hp: Math.round(240 + h * 3.0),
        maxHp: Math.round(240 + h * 3.0),
        collapsed: false,
        collapseProgress: 0,
        fallAxisX: 1,
        fallAxisZ: 0,
        district,
        enterable: true,
        sections,
        baseY: 0,
        slodStyle,
        hasNeonCrown: true,
      });
      buildingFootprints.push({ x, z, w, d, district });
      return;
    } else {
      // =====================================================================
      // MODULAR MULTI-FLOOR BUILDINGS (UNIQUE PER-FLOOR TEXTURES +
      // 2x2 QUADRANT LOCALIZED PARTIAL COLLAPSE + BREAKABLE STREET WINDOWS!)
      // =====================================================================
      const sections: BuildingSection[] = [];
      const podiumH = Math.min(8.5, h * 0.24);
      const canopyTrim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.65, 0.5, d + 0.65), accentNeon);
      canopyTrim.position.set(0, podiumH - 0.25, 0);
      group.add(canopyTrim);

      // Subdivide the building into 2x2 structural quadrants × vertical floor tiers
      // so attacking the left/front side tears down ONLY that side slowly!
      const tierCount = Math.min(3, Math.max(2, Math.round(h / 18)));
      const tierH = h / tierCount;
      const qW = (w * 0.94) * 0.5;
      const qD = (d * 0.94) * 0.5;
      const quads: Array<[string, number, number]> = [
        ['NW', -qW * 0.5, -qD * 0.5],
        ['NE', qW * 0.5, -qD * 0.5],
        ['SW', -qW * 0.5, qD * 0.5],
        ['SE', qW * 0.5, qD * 0.5],
      ];

      for (let ti = 0; ti < tierCount; ti++) {
        const ty = ti * tierH;
        const shrink = ti === tierCount - 1 && tierCount >= 3 ? 0.86 : 1.0;
        const floorMat =
          ti === 0
            ? primaryMat
            : uniqueFloorMats[(ti + buildings.length) % uniqueFloorMats.length];

        for (const [qKey, qx, qz] of quads) {
          const secId = `${id}_s_${qKey}_${ti}`;
          const secGroup = new THREE.Group();
          const sw = qW * shrink;
          const sd = qD * shrink;
          const sx = qx * shrink;
          const sz = qz * shrink;
          secGroup.position.set(sx, ty + tierH * 0.5, sz);

          const body = new THREE.Mesh(new THREE.BoxGeometry(sw - 0.1, tierH - 0.1, sd - 0.1), floorMat);
          body.castShadow = !isSoftwareGl && ti === 0;
          body.receiveShadow = true;
          secGroup.add(body);

          // Recessed breakable glass ribbon on lower street-facing tier
          const extraCols: string[] = [];
          if (ti === 0) {
            const winMesh = new THREE.Mesh(
              new THREE.BoxGeometry(sw * 0.72, Math.min(4.2, tierH * 0.52), 0.16),
              breakableGlassMat,
            );
            const faceZ = qz > 0 ? sd * 0.5 + 0.04 : -sd * 0.5 - 0.04;
            winMesh.position.set(0, 0.2, faceZ);
            secGroup.add(winMesh);

            const wId = `${secId}_win`;
            destructibles.push({
              id: wId,
              buildingId: id,
              mesh: winMesh,
              x: x + sx,
              y: ty + tierH * 0.5 + 0.2,
              z: z + sz + faceZ,
              hp: 24,
              destroyed: false,
              kind: 'glass',
            });
          }

          group.add(secGroup);

          const colId = `${secId}_col`;
          grid.insert({
            id: colId,
            minX: x + sx - sw * 0.5,
            maxX: x + sx + sw * 0.5,
            minY: ty,
            maxY: ty + tierH,
            minZ: z + sz - sd * 0.5,
            maxZ: z + sz + sd * 0.5,
            tag: 'building',
            buildingId: id,
            destructible: true,
          });

          sections.push({
            id: secId,
            colliderId: colId,
            extraColliderIds: extraCols.length > 0 ? extraCols : undefined,
            group: secGroup,
            x: x + sx,
            y: ty + tierH * 0.5,
            z: z + sz,
            w: sw,
            h: tierH,
            d: sd,
            hp: Math.round(90 + h * 0.85),
            maxHp: Math.round(90 + h * 0.85),
            broken: false,
            fallProgress: 0,
            fallAxisX: Math.sign(qx) || 1,
            fallAxisZ: Math.sign(qz) || 1,
            floorIndex: ti,
            columnKey: qKey,
          });
        }
      }

      // Preserve iconic spires & architectural roof mechanical penthouses + FULL SOLID COLLIDERS!
      if (archetype === 'octagonal_spire' || archetype === 'apex_citadel') {
        const spireH = archetype === 'apex_citadel' ? 42 : 22;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(1.1, spireH, 8), steelMat);
        spire.position.set(0, h + spireH * 0.5, 0);
        group.add(spire);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(w * 0.36, 0.24, 8, 24), accentNeon);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, h + 1, 0);
        group.add(ring);
        grid.insert({
          id: `${id}_spire_col`,
          minX: x - 1.2,
          maxX: x + 1.2,
          minY: h,
          maxY: h + spireH,
          minZ: z - 1.2,
          maxZ: z + 1.2,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      } else if (archetype === 'artdeco_hotel') {
        const penthouse = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, 1.35, d * 0.62), steelMat);
        penthouse.position.set(0, h + 0.68, 0);
        group.add(penthouse);
        const trimBand = new THREE.Mesh(new THREE.BoxGeometry(w * 0.65, 0.22, d * 0.65), neonCyanMat);
        trimBand.position.set(0, h + 1.42, 0);
        group.add(trimBand);
        grid.insert({
          id: `${id}_penthouse_col`,
          minX: x - w * 0.32,
          maxX: x + w * 0.32,
          minY: h,
          maxY: h + 1.55,
          minZ: z - d * 0.32,
          maxZ: z + d * 0.32,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      } else {
        const mechCap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.58, 0.9, d * 0.58), steelMat);
        mechCap.position.set(0, h + 0.45, 0);
        group.add(mechCap);
        const subtleTrim = new THREE.Mesh(new THREE.BoxGeometry(w * 0.61, 0.18, d * 0.61), accentNeon);
        subtleTrim.position.set(0, h + 0.94, 0);
        group.add(subtleTrim);
        grid.insert({
          id: `${id}_mechcap_col`,
          minX: x - w * 0.3,
          maxX: x + w * 0.3,
          minY: h,
          maxY: h + 1.05,
          minZ: z - d * 0.3,
          maxZ: z + d * 0.3,
          tag: 'building',
          buildingId: id,
          destructible: true,
        });
      }

      if (h >= 55 && h <= 115 && buildings.length % 4 === 0) {
        const padBase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 0.36, 16), steelMat);
        padBase.position.set(0, h + 0.2, 0);
        group.add(padBase);
        const padRing = new THREE.Mesh(new THREE.TorusGeometry(2.85, 0.18, 8, 24), neonCyanMat);
        padRing.rotation.x = Math.PI / 2;
        padRing.position.set(0, h + 0.42, 0);
        group.add(padRing);
        launchPads.push({ x, y: h + 0.3, z, radius: 3.6 });
      }

      const rubbleGroup = makeRubblePile(x, z, w, d);
      root.add(group);
      buildings.push({
        id,
        name,
        group,
        rubbleGroup,
        x,
        z,
        w,
        d,
        h,
        hp: Math.round(220 + h * 2.8),
        maxHp: Math.round(220 + h * 2.8),
        collapsed: false,
        collapseProgress: 0,
        fallAxisX: 1,
        fallAxisZ: 0,
        district,
        enterable: false,
        sections,
        baseY: 0,
        slodStyle,
        hasNeonCrown: h >= 32,
      });
      buildingFootprints.push({ x, z, w, d, district });
      return;
    }
  };

  // =========================================================================
  // ICONIC NEW YORK LANDMARKS + CENTRAL PARK (Unmistakable Silhouettes!)
  // =========================================================================
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: 0xd9e4f0,
    roughness: 0.18,
    metalness: 0.88,
  });
  const nycGlassFacetMat = new THREE.MeshStandardMaterial({
    color: 0x8cc2eb,
    map: textures.glassTowerMap,
    normalMap: textures.glassTowerNormal,
    roughness: 0.14,
    metalness: 0.72,
  });
  const flatironStoneMat = new THREE.MeshStandardMaterial({
    color: 0xdccbb2,
    map: textures.limestoneMap,
    normalMap: textures.limestoneNormal,
    roughness: 0.68,
    metalness: 0.08,
  });
  const beaconRedMat = new THREE.MeshBasicMaterial({ color: 0xff2b57 });
  const lakeWaterMat = new THREE.MeshStandardMaterial({
    color: 0x1d6a8a,
    roughness: 0.12,
    metalness: 0.45,
    transparent: true,
    opacity: 0.9,
  });

  // 1) EMPIRE STATE SPIRE (Iconic stepped Art Deco skyscraper + mooring mast + red beacon!)
  addLandmarkBuilding({
    id: 'empire_state_spire',
    name: 'EMPIRE STATE SPIRE',
    x: 56,
    z: -56,
    w: 32,
    d: 30,
    h: 112,
    archetype: 'grand_bank',
    enterable: true,
    doorFace: '+z',
  });
  {
    const emp = buildings[buildings.length - 1];
    if (emp && emp.id === 'empire_state_spire') {
      const tier2 = new THREE.Mesh(new THREE.BoxGeometry(22, 34, 20), limestoneMat);
      tier2.position.y = 126;
      const tier3 = new THREE.Mesh(new THREE.BoxGeometry(14, 20, 13), limestoneMat);
      tier3.position.y = 151;
      const obsBand = new THREE.Mesh(new THREE.BoxGeometry(14.8, 2.2, 13.8), neonAmberMat);
      obsBand.position.y = 158;
      const mastBase = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4.4, 18, 12), stainlessMat);
      mastBase.position.y = 170;
      const mastNeedle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 1.3, 28, 8), stainlessMat);
      mastNeedle.position.y = 192;
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 10), beaconRedMat);
      beacon.position.y = 206.5;
      emp.group.add(tier2, tier3, obsBand, mastBase, mastNeedle, beacon);
      emp.h = 162;
    }
  }

  // 2) ONE WORLD OBSERVATORY (Monumental chamfered crystalline antiprism glass megatower!)
  addLandmarkBuilding({
    id: 'one_world_observatory',
    name: 'ONE WORLD OBSERVATORY',
    x: -56,
    z: -56,
    w: 32,
    d: 32,
    h: 122,
    archetype: 'glass_atrium',
    enterable: true,
    doorFace: '+z',
  });
  {
    const owtc = buildings[buildings.length - 1];
    if (owtc && owtc.id === 'one_world_observatory') {
      // Iconic chamfered octagonal-antiprism crystalline taper + communications ring + 45m spire
      const crystalUpper = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 17.5, 48, 8), nycGlassFacetMat);
      crystalUpper.rotation.y = Math.PI / 8;
      crystalUpper.position.y = 142;
      const obsRing = new THREE.Mesh(new THREE.TorusGeometry(11.6, 0.75, 8, 20), neonCyanMat);
      obsRing.rotation.x = Math.PI / 2;
      obsRing.position.y = 166;
      const commRing = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.2, 6, 12), stainlessMat);
      commRing.position.y = 170;
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 1.2, 42, 8), stainlessMat);
      spire.position.y = 194;
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 10), neonCyanMat);
      beacon.position.y = 215.5;
      owtc.group.add(crystalUpper, obsRing, commRing, spire, beacon);
      owtc.h = 172;
    }
  }

  // 3) CHRYSLER ART DECO CROWN TOWER (Terraced sunburst stainless-steel arched spire!)
  addLandmarkBuilding({
    id: 'chrysler_crown_tower',
    name: 'CHRYSLER CROWN TOWER',
    x: 176,
    z: -56,
    w: 28,
    d: 28,
    h: 104,
    archetype: 'artdeco_hotel',
    enterable: true,
    doorFace: '-x',
  });
  {
    const chr = buildings[buildings.length - 1];
    if (chr && chr.id === 'chrysler_crown_tower') {
      for (let t = 0; t < 5; t++) {
        const rad = 11.2 - t * 1.9;
        const archTier = new THREE.Mesh(
          new THREE.CylinderGeometry(rad * 0.76, rad, 6.2, 12),
          stainlessMat,
        );
        archTier.position.y = 107 + t * 5.8;
        const glowBand = new THREE.Mesh(
          new THREE.TorusGeometry(rad * 0.88, 0.28, 6, 16),
          neonAmberMat,
        );
        glowBand.rotation.x = Math.PI / 2;
        glowBand.position.y = 108.5 + t * 5.8;
        chr.group.add(archTier, glowBand);
      }
      const needle = new THREE.Mesh(new THREE.ConeGeometry(1.5, 24, 8), stainlessMat);
      needle.position.y = 146;
      chr.group.add(needle);
      chr.h = 140;
    }
  }

  // 4) THE FLATIRON BUILDING (Unmistakable acute triangular Beaux-Arts wedge + pedestrian plaza!)
  {
    const fx = -74;
    const fz = 64;
    const fh = 64;
    const fGroup = new THREE.Group();
    fGroup.position.set(fx, 0, fz);

    // Sculpted acute triangular Beaux-Arts limestone wedge extruded vertically
    const tri = new THREE.Shape();
    tri.moveTo(0, 17);       // Razor-sharp prow pointing south (+Z)
    tri.lineTo(-13.5, -14);
    tri.lineTo(13.5, -14);
    tri.closePath();

    const wedgeGeo = new THREE.ExtrudeGeometry(tri, {
      depth: fh,
      bevelEnabled: true,
      bevelThickness: 0.4,
      bevelSize: 0.35,
      bevelSegments: 2,
    });
    wedgeGeo.rotateX(-Math.PI / 2);
    const wedgeMesh = new THREE.Mesh(wedgeGeo, flatironStoneMat);
    wedgeMesh.castShadow = !isSoftwareGl;
    wedgeMesh.receiveShadow = true;
    fGroup.add(wedgeMesh);

    // Projecting classical Beaux-Arts top cornice overhang
    const corniceGeo = new THREE.ExtrudeGeometry(tri, {
      depth: 2.2,
      bevelEnabled: true,
      bevelThickness: 0.3,
      bevelSize: 1.25,
      bevelSegments: 2,
    });
    corniceGeo.rotateX(-Math.PI / 2);
    const corniceMesh = new THREE.Mesh(corniceGeo, marbleMat);
    corniceMesh.position.y = fh - 1.0;
    fGroup.add(corniceMesh);

    // Rounded signature prow column & golden street clock on Flatiron Plaza!
    const prowCol = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.05, fh + 0.6, 12), flatironStoneMat);
    prowCol.position.set(0, fh * 0.5, 16.5);
    fGroup.add(prowCol);

    const clockPole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 4.4, 8), steelMat);
    clockPole.position.set(0, 2.2, 22.2);
    const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.22, 14), neonAmberMat);
    clockFace.rotation.x = Math.PI / 2;
    clockFace.position.set(0, 4.7, 22.2);
    fGroup.add(clockPole, clockFace);

    const fRubble = makeRubblePile(fx, fz, 26, 30);
    root.add(fGroup);
    grid.insert({
      id: 'flatiron_col_main',
      minX: fx - 12.5,
      maxX: fx + 12.5,
      minY: 0,
      maxY: fh + 1.5,
      minZ: fz - 14,
      maxZ: fz + 15,
      tag: 'building',
      buildingId: 'flatiron_wedge',
      destructible: true,
    });
    buildings.push({
      id: 'flatiron_wedge',
      name: 'THE FLATIRON BUILDING',
      group: fGroup,
      rubbleGroup: fRubble,
      x: fx,
      z: fz,
      w: 27,
      d: 31,
      h: fh,
      hp: 340,
      maxHp: 340,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 0,
      fallAxisZ: 1,
      district: 'APEX CORE',
      enterable: false,
      baseY: 0,
      slodStyle: 3,
      hasNeonCrown: true,
    });
    buildingFootprints.push({ x: fx, z: fz, w: 28, d: 34, district: 'APEX CORE' });
  }

  // 5) CENTRAL PARK (Iconic NYC Green Oasis: Boating Lake, Arched Bow Bridge, Bethesda Fountain & Promenade!)
  {
    const cpGroup = new THREE.Group();
    const parkStoneMat = new THREE.MeshStandardMaterial({ color: 0xbdb5a8, roughness: 0.82 });
    const fountainWaterMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.78,
    });

    // Central Park South Great Lawn & Bethesda Fountain Plaza (East & West of Grand Ave, z: 144..216)
    const cpBasin = new THREE.Mesh(new THREE.CylinderGeometry(7.6, 8.2, 1.1, 20), parkStoneMat);
    cpBasin.position.set(70, 0.55, 178);
    const cpPool = new THREE.Mesh(new THREE.CylinderGeometry(6.9, 6.9, 0.25, 20), lakeWaterMat);
    cpPool.position.set(70, 0.98, 178);
    const cpPillar = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.7, 4.4, 12), parkStoneMat);
    cpPillar.position.set(70, 2.5, 178);
    const cpUpperBowl = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 1.4, 0.85, 14), parkStoneMat);
    cpUpperBowl.position.set(70, 4.6, 178);
    const cpAngel = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 1), stainlessMat);
    cpAngel.position.set(70, 6.1, 178);
    const cpJet = new THREE.Mesh(new THREE.ConeGeometry(2.6, 3.8, 12, 1, true), fountainWaterMat);
    cpJet.position.set(70, 3.2, 178);
    cpGroup.add(cpBasin, cpPool, cpPillar, cpUpperBowl, cpAngel, cpJet);
    grid.insert({
      id: 'central_park_bethesda_fountain',
      minX: 62.5,
      maxX: 77.5,
      minY: 0,
      maxY: 4.5,
      minZ: 170.5,
      maxZ: 185.5,
      tag: 'prop',
    });

    // West Central Park Boating Lake + Iconic Arched Bow Bridge (x: -70, z: 178)
    const lake = new THREE.Mesh(new THREE.CylinderGeometry(20, 20, 0.18, 24), lakeWaterMat);
    lake.scale.set(1.35, 1, 0.85);
    lake.position.set(-70, 0.14, 178);
    cpGroup.add(lake);

    // Graceful arched cast-iron & limestone Bow Bridge spanning the boating pond
    const bowDeck = new THREE.Mesh(new THREE.BoxGeometry(24, 0.55, 4.6), parkStoneMat);
    bowDeck.position.set(-70, 1.85, 178);
    const bowRampL = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.5, 4.6), parkStoneMat);
    bowRampL.position.set(-85.5, 1.0, 178);
    bowRampL.rotation.z = 0.2;
    const bowRampR = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.5, 4.6), parkStoneMat);
    bowRampR.position.set(-54.5, 1.0, 178);
    bowRampR.rotation.z = -0.2;
    for (const rz of [-2.15, 2.15]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(24, 0.85, 0.24), steelMat);
      rail.position.set(-70, 2.45, 178 + rz);
      cpGroup.add(rail);
    }
    cpGroup.add(bowDeck, bowRampL, bowRampR);

    // Central Park paved stone promenades encircling both lawns
    const pathMat = new THREE.MeshStandardMaterial({ color: 0x9b958b, roughness: 0.88 });
    for (const px of [-70, 70]) {
      const ringPath = new THREE.Mesh(new THREE.RingGeometry(24, 28, 28), pathMat);
      ringPath.rotation.x = -Math.PI / 2;
      ringPath.position.set(px, 0.08, 178);
      cpGroup.add(ringPath);
    }
    root.add(cpGroup);
  }

  // Hero Grand Avenue Enterable Landmarks (Right in front of Spawn!)
  addLandmarkBuilding({
    id: 'celestial_grand_hotel',
    name: 'CELESTIAL GRAND HOTEL',
    x: 34,
    z: 58,
    w: 28,
    d: 28,
    h: 72,
    archetype: 'artdeco_hotel',
    enterable: true,
    doorFace: '-x',
  });
  addLandmarkBuilding({
    id: 'starlight_arcade',
    name: 'STARLIGHT NEON ARCADE',
    x: -34,
    z: 58,
    w: 28,
    d: 28,
    h: 54,
    archetype: 'neon_arcade',
    enterable: true,
    doorFace: '+x',
  });
  addLandmarkBuilding({
    id: 'midtown_first_bank',
    name: 'APEX FIRST RESERVE',
    x: 34,
    z: 102,
    w: 26,
    d: 26,
    h: 48,
    archetype: 'grand_bank',
    enterable: true,
    doorFace: '-x',
  });
  addLandmarkBuilding({
    id: 'brownstone_bistro',
    name: 'BROWNSTONE ESPRESSO & LOUNGE',
    x: -34,
    z: 102,
    w: 26,
    d: 26,
    h: 42,
    archetype: 'brick_bistro',
    enterable: true,
    doorFace: '+x',
  });

  // Hero North Apex Skyline Citadel Spire
  addLandmarkBuilding({
    id: 'apex_citadel',
    name: 'CELESTIAL CITADEL SPIRE',
    x: 0,
    z: -172,
    w: 36,
    d: 36,
    h: 152,
    archetype: 'apex_citadel',
    enterable: true,
    doorFace: '+z',
  });

  // =========================================================================
  // 4B. TWO MEGA EXPLORABLE SKYSCRAPERS (5-Floor & 4-Floor Walkable Atriums
  //     with Multi-Level Switchback Staircases, Executive Furniture & Mission Arenas!)
  // =========================================================================
  const buildMegaExplorableBuilding = (opts: {
    id: string;
    name: string;
    x: number;
    z: number;
    w: number;
    d: number;
    floors: number;
    floorH: number;
    district: string;
    primaryMat: THREE.Material;
    accentMat: THREE.Material;
    slodStyle: 0 | 1 | 2 | 3 | 4;
  }) => {
    const { id, name, x, z, w, d, floors, floorH, district, primaryMat, accentMat, slodStyle } = opts;
    const totalH = floors * floorH;
    const mg = new THREE.Group();
    mg.position.set(x, 0, z);
    const wallT = 1.4;
    const deskWood = new THREE.MeshStandardMaterial({ color: 0x6b442c, roughness: 0.55 });
    const loungeVelvet = new THREE.MeshStandardMaterial({ color: 0x5b21b6, roughness: 0.72 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xded9cf, roughness: 0.25, metalness: 0.14 });
    const plantGreen = new THREE.MeshStandardMaterial({ color: 0x2d7a47, roughness: 0.78 });

    addFoundationAoSkirt(mg, w, d, '+z');

    // Open grand front entry + 4 corner structural mega-columns + side glass curtain walls
    const addMegaWall = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, cid: string, mat = primaryMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(cx, cy, cz);
      m.receiveShadow = true;
      mg.add(m);
      grid.insert({
        id: `${id}_${cid}`,
        minX: x + cx - sx * 0.5,
        maxX: x + cx + sx * 0.5,
        minY: cy - sy * 0.5,
        maxY: cy + sy * 0.5,
        minZ: z + cz - sz * 0.5,
        maxZ: z + cz + sz * 0.5,
        tag: 'wall',
        buildingId: id,
        destructible: true,
      });
    };

    // Back wall & flanking side walls spanning full mega-building height
    addMegaWall(0, totalH * 0.5, -d * 0.5 + wallT * 0.5, w, totalH, wallT, 'back');
    addMegaWall(-w * 0.5 + wallT * 0.5, totalH * 0.5, 0, wallT, totalH, d, 'left');
    addMegaWall(w * 0.5 - wallT * 0.5, totalH * 0.5, 0, wallT, totalH, d, 'right');
    // Front grand doorway jambs + upper glass facade header
    const doorW = 12;
    const jambW = (w - doorW) * 0.5;
    addMegaWall(-(w * 0.5 - jambW * 0.5), totalH * 0.5, d * 0.5 - wallT * 0.5, jambW, totalH, wallT, 'frontL');
    addMegaWall(w * 0.5 - jambW * 0.5, totalH * 0.5, d * 0.5 - wallT * 0.5, jambW, totalH, wallT, 'frontR');
    addMegaWall(0, floorH + (totalH - floorH) * 0.5, d * 0.5 - wallT * 0.5, doorW, totalH - floorH, wallT, 'frontTop');

    // Glowing marquee canopy at grand entrance
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(doorW + 4, 0.9, 3.6), steelMat);
    canopy.position.set(0, floorH - 0.5, d * 0.5 + 1.8);
    const canopyNeon = new THREE.Mesh(new THREE.BoxGeometry(doorW + 4.4, 0.28, 3.8), accentMat);
    canopyNeon.position.set(0, floorH - 0.95, d * 0.5 + 1.8);
    mg.add(canopy, canopyNeon);

    // Build every walkable interior floor with open central atrium, perimeter walkway, furniture & staircases!
    const walkwayW = 7.2;
    for (let f = 0; f < floors; f++) {
      const fy = f * floorH;
      if (f === 0) {
        const gFloor = new THREE.Mesh(new THREE.PlaneGeometry(w - wallT * 2, d - wallT * 2), floorMat);
        gFloor.rotation.x = -Math.PI / 2;
        gFloor.position.y = 0.08;
        mg.add(gFloor);
        // Center hologram monument on ground lobby floor
        const ped = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 1.2, 12), marbleMat);
        ped.position.set(0, 0.6, 0);
        const holo = new THREE.Mesh(new THREE.OctahedronGeometry(1.75, 1), accentMat);
        holo.position.set(0, 3.4, 0);
        mg.add(ped, holo);
      } else {
        // 4 perimeter floor slabs framing an impressive open vertical central atrium!
        const addDeck = (cx: number, cz: number, sx: number, sz: number, did: string) => {
          const slab = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.45, sz), floorMat);
          slab.position.set(cx, fy - 0.22, cz);
          mg.add(slab);
          grid.insert({
            id: `${id}_f${f}_${did}`,
            minX: x + cx - sx * 0.5,
            maxX: x + cx + sx * 0.5,
            minY: fy - 0.45,
            maxY: fy,
            minZ: z + cz - sz * 0.5,
            maxZ: z + cz + sz * 0.5,
            tag: 'floor',
            buildingId: id,
            destructible: true,
          });
        };
        addDeck(0, -d * 0.5 + wallT + walkwayW * 0.5, w - wallT * 2, walkwayW, 'back');
        addDeck(0, d * 0.5 - wallT - walkwayW * 0.5, w - wallT * 2, walkwayW, 'front');
        const midD = Math.max(4, d - wallT * 2 - walkwayW * 2);
        addDeck(-w * 0.5 + wallT + walkwayW * 0.5, 0, walkwayW, midD, 'left');
        addDeck(w * 0.5 - wallT - walkwayW * 0.5, 0, walkwayW, midD, 'right');

        // Atrium safety railings + glowing accent trim
        const innerW = w - wallT * 2 - walkwayW * 2;
        const innerD = d - wallT * 2 - walkwayW * 2;
        const railN = new THREE.Mesh(new THREE.BoxGeometry(innerW, 1.0, 0.16), steelMat);
        railN.position.set(0, fy + 0.5, -innerD * 0.5);
        const railS = new THREE.Mesh(new THREE.BoxGeometry(innerW, 1.0, 0.16), steelMat);
        railS.position.set(0, fy + 0.5, innerD * 0.5);
        mg.add(railN, railS);
      }

      // Ceiling light strips + richly furnished executive desks, chairs, lounges & plants per floor!
      const cLight = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.18, 1.2), warmCeilingMat);
      cLight.position.set(0, fy + floorH - 0.22, -d * 0.5 + wallT + walkwayW * 0.5);
      mg.add(cLight);

      const addMegaProp = (px: number, py: number, pz: number, mesh: THREE.Object3D, tag: string) => {
        mesh.position.set(px, py, pz);
        mg.add(mesh);
        destructibles.push({
          id: `${id}_f${f}_${tag}`,
          buildingId: id,
          mesh,
          x: x + px,
          y: py,
          z: z + pz,
          hp: 40,
          destroyed: false,
          kind: 'furniture',
        });
      };

      // Executive workstation + glowing monitor on back gallery
      const desk = new THREE.Group();
      const dTop = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.05, 1.6), deskWood);
      dTop.position.y = 0.52;
      const mon = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 0.08), neonCyanMat);
      mon.position.set(0, 1.45, 0);
      desk.add(dTop, mon);
      addMegaProp(0, fy, -d * 0.5 + wallT + 3.4, desk, 'desk');

      // Lounge sofa & potted indoor palm on east gallery
      const sofa = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.95, 4.0), loungeVelvet);
      addMegaProp(w * 0.5 - wallT - 2.6, fy + 0.48, 0, sofa, 'sofa');

      const plant = new THREE.Group();
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.36, 0.78, 8), marbleMat);
      pot.position.y = 0.39;
      const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), plantGreen);
      bush.position.y = 1.45;
      plant.add(pot, bush);
      addMegaProp(w * 0.5 - wallT - 2.4, fy, -d * 0.5 + wallT + 2.8, plant, 'plant');

      // Climbable 10-step switchback staircase connecting floor f -> floor f+1!
      if (f < floors - 1) {
        const stairOnLeft = f % 2 === 0;
        const sx = stairOnLeft ? -w * 0.5 + wallT + 2.6 : w * 0.5 - wallT - 2.6;
        const steps = 10;
        const run = 1.25;
        const rise = floorH / steps;
        const startZ = stairOnLeft ? d * 0.25 : -d * 0.25;
        const dirZ = stairOnLeft ? -1 : 1;
        for (let st = 0; st < steps; st++) {
          const sy = fy + (st + 1) * rise;
          const sz = startZ + dirZ * st * run;
          const stepM = new THREE.Mesh(new THREE.BoxGeometry(3.2, rise, run + 0.1), marbleMat);
          stepM.position.set(sx, sy - rise * 0.5, sz);
          mg.add(stepM);
          grid.insert({
            id: `${id}_f${f}_st${st}`,
            minX: x + sx - 1.6,
            maxX: x + sx + 1.6,
            minY: sy - rise,
            maxY: sy,
            minZ: z + sz - run * 0.5,
            maxZ: z + sz + run * 0.5,
            tag: 'floor',
            buildingId: id,
            destructible: true,
          });
        }
      }
    }

    // Rooftop Observation Terrace Deck + Perimeter Neon Crown!
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w, 0.75, d), marbleMat);
    roof.position.set(0, totalH + 0.35, 0);
    mg.add(roof);
    grid.insert({
      id: `${id}_roof`,
      minX: x - w * 0.5,
      maxX: x + w * 0.5,
      minY: totalH,
      maxY: totalH + 0.75,
      minZ: z - d * 0.5,
      maxZ: z + d * 0.5,
      tag: 'floor',
      buildingId: id,
      destructible: true,
    });
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.7, d + 0.5), accentMat);
    crown.position.set(0, totalH + 0.9, 0);
    mg.add(crown);

    root.add(mg);
    const rubbleGroup = makeRubblePile(x, z, w, d);

    enterableZones.push({
      id,
      name,
      minX: x - w * 0.46,
      maxX: x + w * 0.46,
      minY: 0,
      maxY: totalH,
      minZ: z - d * 0.46,
      maxZ: z + d * 0.46,
    });
    buildings.push({
      id,
      name,
      group: mg,
      rubbleGroup,
      x,
      z,
      w,
      d,
      h: totalH,
      hp: 1400,
      maxHp: 1400,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 1,
      fallAxisZ: 0,
      district,
      enterable: true,
      baseY: 0,
      slodStyle,
      hasNeonCrown: true,
    });
    buildingFootprints.push({ x, z, w, d, district });
  };

  // MEGA EXPLORABLE BUILDING 1: Horizon Grand Citadel (APEX CORE — Ch. 50 Siege + Interior Ascent Quest!)
  buildMegaExplorableBuilding({
    id: 'mega_aether_citadel',
    name: 'HORIZON GRAND CITADEL',
    x: 68,
    z: -68,
    w: 34,
    d: 34,
    floors: 5,
    floorH: 6.4,
    district: 'APEX CORE',
    primaryMat: glassTowerMat,
    accentMat: neonCyanMat,
    slodStyle: 0,
  });

  // MEGA EXPLORABLE BUILDING 2: Solaris Grand Atrium (SOLARIS STRIP — Ch. 52 Grand Mall + Sky Dash Quest!)
  buildMegaExplorableBuilding({
    id: 'mega_solaris_atrium',
    name: 'SOLARIS GRAND ATRIUM',
    x: 465,
    z: -68,
    w: 34,
    d: 32,
    floors: 4,
    floorH: 6.4,
    district: 'SOLARIS STRIP',
    primaryMat: viceMat,
    accentMat: neonPinkMat,
    slodStyle: 1,
  });

  // Overlap-guard helper so dense city blocks NEVER clip into each other or onto roads!
  const overlapsExistingBuilding = (px: number, pz: number, w: number, d: number, pad = 3.2): boolean => {
    for (let i = 0; i < buildingFootprints.length; i++) {
      const bf = buildingFootprints[i];
      if (
        Math.abs(px - bf.x) < (w + bf.w) * 0.5 + pad &&
        Math.abs(pz - bf.z) < (d + bf.d) * 0.5 + pad
      ) {
        return true;
      }
    }
    return false;
  };

  // Midtown DENSE Manhattan-style city blocks (4-6 buildings per block, >=75% fully explorable!)
  const midtownArchetypes: LandmarkArchetype[] = [
    'octagonal_spire',
    'artdeco_hotel',
    'brick_bistro',
    'stepped_condo',
    'glass_atrium',
    'grand_bank',
    'neon_arcade',
  ];
  const midtownBlocks = [-180, -60, 60, 180];
  let bIdx = 0;
  for (const bx of midtownBlocks) {
    for (const bz of midtownBlocks) {
      if (Math.abs(bx) === 180 && bz === -180) continue; // Keep North Waterfront Park hills open & green!

      // 3x2 / 2x2 tight urban parcel offsets inside each 96m x 96m city block
      const subOffsets: Array<[number, number]> = [
        [-28, -28],
        [0, -28],
        [28, -28],
        [-28, 28],
        [0, 28],
        [28, 28],
        [-28, 0],
        [28, 0],
      ];
      for (const [ox, oz] of subOffsets) {
        const px = bx + ox;
        const pz = bz + oz;
        // Keep main arterial roads (-120, 0, +120) and island coastal margins 100% clear!
        if (Math.abs(px) > 224 || Math.abs(pz) > 224) continue;
        if (Math.abs(px) < 25 || Math.abs(pz) < 25) continue;
        if (Math.abs(px - 120) < 24 || Math.abs(px + 120) < 24) continue;
        if (Math.abs(pz - 120) < 24 || Math.abs(pz + 120) < 24) continue;
        // Keep Grand Avenue South grass plaza clear
        if (Math.abs(px) >= 38 && Math.abs(px) <= 104 && pz >= 146 && pz <= 212) continue;

        const w = 17 + Math.floor(rng() * 7);
        const d = 17 + Math.floor(rng() * 7);
        if (overlapsExistingBuilding(px, pz, w, d, 3.6)) continue;

        const distCenter = Math.hypot(px, pz);
        const arch = midtownArchetypes[bIdx % midtownArchetypes.length];
        const h =
          arch === 'brick_bistro' || arch === 'neon_arcade'
            ? 26 + Math.floor(rng() * 24)
            : Math.max(32, Math.floor(118 - distCenter * 0.24 + rng() * 44));
        const isEnterable = bIdx % 4 !== 3; // 75% of all Midtown buildings are fully explorable!
        const doorFace: '+z' | '-x' | '+x' =
          px > 0 && Math.abs(px - 120) < 42
            ? '-x'
            : px < 0 && Math.abs(px + 120) < 42
              ? '+x'
              : '+z';

        addLandmarkBuilding({
          id: `mid_${bIdx}`,
          name: `APEX TOWER ${bIdx + 1}`,
          x: px,
          z: pz,
          w,
          d,
          h,
          archetype: arch,
          enterable: isEnterable,
          doorFace,
          district: 'APEX CORE',
        });
        bIdx++;
      }
    }
  }

  // =========================================================================
  // 5. SOLARIS NEON STRIP & PALM BEACH (EAST ISLAND — 28 resorts, hotels & outskirts!)
  // =========================================================================
  const viceCoords: Array<[number, number, number, number, number, boolean, string]> = [
    [386, -152, 22, 20, 42, true, 'EMERALD BAY SUITES'],
    [386, -92, 22, 20, 54, true, 'NEON LAGOON HOTEL'],
    [386, -42, 22, 20, 46, false, 'PALM COURT LOFTS'],
    [386, 42, 22, 20, 48, true, 'SUNSET PROMENADE'],
    [386, 92, 22, 20, 56, true, 'CORAL LOUNGE TOWER'],
    [386, 152, 22, 20, 40, false, 'SOLARIS BAY CONDOS'],
    [455, -155, 24, 20, 48, true, 'CORAL PALMS CONDOS'],
    [455, -108, 24, 20, 58, true, 'SOLARIS OCEAN RESORT'],
    [455, 56, 24, 20, 52, true, 'SUNCREST NEON CLUB'],
    [455, 108, 24, 20, 56, false, 'SOLARIS ROYALE SUITES'],
    [455, 155, 24, 20, 44, true, 'SUNSET SUITES'],
    [515, -155, 24, 20, 42, true, 'FLAMINGO PLAZA'],
    [515, -108, 24, 20, 68, true, 'STARFISH HOTEL'],
    [515, -56, 24, 20, 54, false, 'TROPICANA TOWERS'],
    [515, 56, 24, 20, 62, true, 'SOLARIS ARCADE LOUNGE'],
    [515, 108, 24, 20, 50, true, 'ELECTRIC PALMS CLUB'],
    [515, 155, 24, 20, 38, false, 'BOARDWALK INN'],
    [592, -148, 20, 22, 34, true, 'NORTH BEACH PAVILION'],
    [592, -96, 20, 22, 42, true, 'BEACHFRONT PAVILION'],
    [592, -46, 20, 22, 36, false, 'CABANA CLUBHOUSE'],
    [592, 46, 20, 22, 38, true, 'SURF SIDE LOUNGE'],
    [592, 96, 20, 22, 44, true, 'TIDAL WAVE RESORT'],
    [592, 148, 20, 22, 34, true, 'SOUTH PIER HOTEL'],
    // Outskirts Solaris Coastal Perimeter Villas & Condos
    [420, -192, 22, 18, 30, true, 'NORTH REEF OUTSKIRTS'],
    [520, -192, 22, 18, 34, false, 'PELICAN CLIFF TOWER'],
    [420, 192, 22, 18, 32, true, 'SOUTH COVE CONDOS'],
    [520, 192, 22, 18, 36, false, 'MARINA HORIZON LOFTS'],
  ];
  viceCoords.forEach(([vx, vz, vw, vd, vh, isEnt, vName], idx) => {
    if (overlapsExistingBuilding(vx, vz, vw, vd, 2.5)) return;
    addLandmarkBuilding({
      id: `vice_${idx}`,
      name: vName,
      x: vx,
      z: vz,
      w: vw,
      d: vd,
      h: vh,
      archetype: idx % 3 === 2 ? 'neon_arcade' : 'artdeco_hotel',
      enterable: isEnt,
      doorFace: vx < 430 ? '+x' : '-x',
      district: 'SOLARIS STRIP',
    });
  });

  // Curved Graceful Vice City Palm Trees (Trunk + 5 arching palm fronds per tree!)
  const palmPositions: Array<[number, number]> = [];
  for (let z = -195; z <= 195; z += 24) {
    if (Math.abs(z) < 22) continue;
    palmPositions.push([576, z], [610, z]);
  }
  const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x6f533b, roughness: 0.9 });
  const palmFrondMat = new THREE.MeshStandardMaterial({ color: 0x2d8a4b, roughness: 0.68, side: THREE.DoubleSide });
  const palmTrunkGeo = new THREE.CylinderGeometry(0.2, 0.42, 9.8, 7);
  const palmFrondGeo = new THREE.ConeGeometry(0.95, 4.4, 4);
  palmFrondGeo.scale(1, 1, 0.22);

  const trunkInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmPositions.length);
  const frondInst = new THREE.InstancedMesh(palmFrondGeo, palmFrondMat, palmPositions.length * 5);
  palmPositions.forEach(([px, pz], i) => {
    const scale = 0.85 + (i % 4) * 0.12;
    const lean = (i % 2 === 0 ? 1 : -1) * 0.11;
    dummy.position.set(px, 4.8 * scale, pz);
    dummy.rotation.set(0.06, i * 1.1, lean);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    const topX = px - Math.sin(lean) * 4.8 * scale;
    const topY = 9.5 * scale;
    for (let f = 0; f < 5; f++) {
      const ang = (f / 5) * Math.PI * 2 + i * 0.5;
      dummy.position.set(topX + Math.cos(ang) * 1.5 * scale, topY, pz + Math.sin(ang) * 1.5 * scale);
      dummy.rotation.set(Math.sin(ang) * 1.15, -ang, -Math.cos(ang) * 1.15);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      frondInst.setMatrixAt(i * 5 + f, dummy.matrix);
    }
  });
  root.add(trunkInst, frondInst);

  // =========================================================================
  // 6. OAKWOOD HILLS SUBURBS (WEST ISLAND - 28 villas flush on rolling hills!)
  // =========================================================================
  const houseCoords: Array<[number, number]> = [
    [-388, -155], [-388, -98], [-388, -46], [-388, 46], [-388, 98], [-388, 155],
    [-462, -155], [-462, -102], [-462, -48], [-462, 48], [-462, 102], [-462, 155],
    [-518, -155], [-518, -102], [-518, -48], [-518, 48], [-518, 102], [-518, 155],
    [-604, -150], [-604, -95], [-604, -42], [-604, 42], [-604, 95], [-604, 150],
    [-642, -120], [-642, -55], [-642, 55], [-642, 120],
  ];
  const houseColors = [0xe8dfd5, 0xcad9e0, 0xe5d3be, 0xd4dec8];
  const pooledHouseMats = houseColors.map((hex) => {
    const m = suburbWallMat.clone();
    m.color.setHex(hex);
    return m;
  });
  const sharedHouseDoorMat = new THREE.MeshStandardMaterial({ color: 0x5c2e28, roughness: 0.7 });
  const sharedHouseWinMat = new THREE.MeshStandardMaterial({
    color: 0xffe2a8,
    emissive: 0xffc66e,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  emissiveMaterials.push(sharedHouseWinMat);
  const hPlinthGeo = new THREE.BoxGeometry(14.6, 5.5, 12.6);
  const hBodyGeo = new THREE.BoxGeometry(14, 6.8, 12);
  const hRoofGeo = new THREE.ConeGeometry(10.8, 4.4, 4);
  const hPorchGeo = new THREE.BoxGeometry(5.5, 0.35, 2.8);
  const hDoorGeo = new THREE.BoxGeometry(1.8, 2.8, 0.2);
  const hWinGeo = new THREE.BoxGeometry(2.2, 1.7, 0.2);

  houseCoords.forEach(([hx, hz], idx) => {
    const baseY = getTerrainHeight(hx, hz);
    const hGroup = new THREE.Group();
    hGroup.position.set(hx, baseY, hz);

    const w = 14;
    const d = 12;
    const wallH = 6.8;
    const hMat = pooledHouseMats[idx % pooledHouseMats.length];

    const plinth = new THREE.Mesh(hPlinthGeo, seawallMat);
    plinth.position.y = -2.4;
    hGroup.add(plinth);

    const body = new THREE.Mesh(hBodyGeo, hMat);
    body.position.y = wallH * 0.5;
    body.castShadow = !isSoftwareGl;
    body.receiveShadow = true;
    hGroup.add(body);

    const roof = new THREE.Mesh(hRoofGeo, suburbRoofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = wallH + 2.2;
    hGroup.add(roof);

    const porch = new THREE.Mesh(hPorchGeo, steelMat);
    porch.position.set(0, 3.2, d * 0.5 + 1.2);
    hGroup.add(porch);

    const door = new THREE.Mesh(hDoorGeo, sharedHouseDoorMat);
    door.position.set(0, 1.4, d * 0.5 + 0.05);
    hGroup.add(door);

    for (const sx of [-4, 4]) {
      const win = new THREE.Mesh(hWinGeo, sharedHouseWinMat);
      win.position.set(sx, 4.4, d * 0.5 + 0.05);
      hGroup.add(win);
    }

    const rubbleGroup = makeRubblePile(hx, hz, w, d);
    rubbleGroup.position.y = baseY;
    root.add(hGroup);
    const id = `house_${idx}`;
    grid.insert({
      id: `${id}_box`,
      minX: hx - w * 0.5,
      maxX: hx + w * 0.5,
      minY: baseY,
      maxY: baseY + wallH + 3,
      minZ: hz - d * 0.5,
      maxZ: hz + d * 0.5,
      tag: 'building',
      buildingId: id,
      destructible: true,
    });
    buildings.push({
      id,
      name: `VERDANT ESTATE ${idx + 1}`,
      group: hGroup,
      rubbleGroup,
      x: hx,
      z: hz,
      w,
      d,
      h: wallH + 4,
      baseY,
      hp: 130,
      maxHp: 130,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 0,
      fallAxisZ: 1,
      district: 'VERDANT HILLS',
      enterable: false,
      slodStyle: 3,
      hasNeonCrown: false,
    });
    buildingFootprints.push({ x: hx, z: hz, w, d, district: 'VERDANT HILLS' });
  });

  // Extra Outskirts & Outer-Town Buildings so Solaris Strip, Verdant Hills & Ironport Docks feel bustling!
  const outskirtsSpecs: Array<[string, string, number, number, number, number, number, LandmarkArchetype, string]> = [
    ['outskirt_vh_nw', 'WEST RIDGE OUTPOST', -615, -145, 22, 18, 22, 'brick_bistro', 'VERDANT HILLS'],
    ['outskirt_vh_w1', 'CEDAR OVERLOOK VILLA', -622, -55, 22, 20, 24, 'stepped_condo', 'VERDANT HILLS'],
    ['outskirt_vh_w2', 'TIMBERLINE LODGE', -622, 60, 22, 20, 22, 'brick_bistro', 'VERDANT HILLS'],
    ['outskirt_vh_sw', 'SOUTH RIDGE MANOR', -610, 152, 24, 18, 24, 'stepped_condo', 'VERDANT HILLS'],
    ['outskirt_vh_n', 'NORTH CREST HALL', -505, -188, 24, 18, 26, 'grand_bank', 'VERDANT HILLS'],
    ['outskirt_vh_s', 'VERDANT SOUTH TERRACE', -505, 188, 24, 18, 26, 'stepped_condo', 'VERDANT HILLS'],
    ['outskirt_vh_mid1', 'VERDANT COMMUNITY PLAZA', -490, -72, 22, 18, 20, 'brick_bistro', 'VERDANT HILLS'],
    ['outskirt_vh_mid2', 'OAKRIDGE RESIDENCE', -490, 74, 22, 18, 22, 'stepped_condo', 'VERDANT HILLS'],
    ['outskirt_vh_e1', 'EASTWOOD TOWNHOUSES N', -382, -135, 20, 18, 20, 'brick_bistro', 'VERDANT HILLS'],
    ['outskirt_vh_e2', 'EASTWOOD TOWNHOUSES S', -382, 135, 20, 18, 20, 'stepped_condo', 'VERDANT HILLS'],
    // Solaris Strip extra coastal towers & nightlife resorts
    ['outskirt_sol_nw', 'SOLARIS PALMS RESORT', 485, -172, 26, 20, 44, 'artdeco_hotel', 'SOLARIS STRIP'],
    ['outskirt_sol_sw', 'AZURE MARINA SUITES', 485, 172, 26, 20, 42, 'artdeco_hotel', 'SOLARIS STRIP'],
    ['outskirt_sol_ne', 'CORAL BAY TOWER', 595, -150, 22, 20, 38, 'neon_arcade', 'SOLARIS STRIP'],
    ['outskirt_sol_se', 'SUNSET PROMENADE LOFT', 595, 150, 22, 20, 36, 'artdeco_hotel', 'SOLARIS STRIP'],
    ['outskirt_sol_w1', 'SOLARIS WEST GALLERY', 382, -152, 22, 18, 34, 'glass_atrium', 'SOLARIS STRIP'],
    ['outskirt_sol_w2', 'SOLARIS WEST LOUNGE', 382, 152, 22, 18, 34, 'neon_arcade', 'SOLARIS STRIP'],
    // Apex Core outer ring
    ['outskirt_ap_nw', 'APEX OUTER OBSERVATORY', -210, -210, 24, 22, 44, 'octagonal_spire', 'APEX CORE'],
    ['outskirt_ap_ne', 'APEX NORTH WATCHTOWER', 210, -210, 24, 22, 46, 'glass_atrium', 'APEX CORE'],
    ['outskirt_ap_sw', 'APEX WEST ANNEX', -210, 208, 22, 22, 38, 'brick_bistro', 'APEX CORE'],
    ['outskirt_ap_se', 'APEX EAST ANNEX', 210, 208, 22, 22, 42, 'stepped_condo', 'APEX CORE'],
  ];
  for (const [oid, oName, ox, oz, ow, od, oh, oArch, oDist] of outskirtsSpecs) {
    if (overlapsExistingBuilding(ox, oz, ow, od, 2.5)) continue;
    addLandmarkBuilding({
      id: oid,
      name: oName,
      x: ox,
      z: oz,
      w: ow,
      d: od,
      h: oh,
      archetype: oArch,
      enterable: true,
      doorFace: '+z',
      district: oDist,
    });
  }

  // =========================================================================
  // 7. IRONPORT INDUSTRIAL DOCKS (SOUTH ISLAND - 16 Depots, Towers & Outskirts!)
  // =========================================================================
  const harborSpecs: Array<[string, string, number, number, number, number, number, boolean, '+z' | '-x' | '+x']> = [
    ['harbor_terminal', 'IRONPORT COMMAND TERMINAL', 0, 576, 40, 24, 52, true, '+z'],
    ['harbor_west_warehouse', 'IRONPORT REACTOR DEPOT', -135, 490, 34, 26, 28, true, '+x'],
    ['harbor_east_warehouse', 'EAST CARGO HANGAR', 135, 490, 34, 26, 28, true, '-x'],
    ['harbor_nw_depot', 'NORTHWEST LOGISTICS HUB', -145, 386, 30, 24, 34, true, '+z'],
    ['harbor_ne_depot', 'NORTHEAST FREIGHT TOWER', 145, 386, 30, 24, 38, true, '+z'],
    ['harbor_w_silo', 'WEST PORT CONTROL', -65, 386, 26, 22, 44, true, '+z'],
    ['harbor_e_silo', 'EAST PORT CONTROL', 65, 386, 26, 22, 46, false, '+z'],
    ['harbor_sw_hangar', 'SOUTH DRYDOCK BAY A', -105, 582, 32, 22, 30, true, '+x'],
    ['harbor_se_hangar', 'SOUTH DRYDOCK BAY B', 105, 582, 32, 22, 30, true, '-x'],
    ['harbor_far_w', 'WEST REFINERY ANNEX', -188, 490, 24, 26, 36, false, '+x'],
    ['harbor_far_e', 'EAST REFINERY ANNEX', 188, 490, 24, 26, 36, true, '-x'],
    ['harbor_customs', 'CUSTOMS SECURITY HOUSE', -52, 576, 22, 20, 28, true, '+z'],
    // Outskirts Ironport Perimeter Warehouses
    ['harbor_out_sw', 'OUTER WEST FOUNDRY', -182, 566, 26, 22, 28, true, '+x'],
    ['harbor_out_se', 'OUTER EAST FOUNDRY', 182, 566, 26, 22, 28, true, '-x'],
    ['harbor_out_nw', 'NORTH PIER STORAGE W', -188, 412, 24, 22, 26, false, '+x'],
    ['harbor_out_ne', 'NORTH PIER STORAGE E', 188, 412, 24, 22, 26, false, '-x'],
  ];
  for (const [hid, hName, hx, hz, hw, hd, hh, hEnt, hFace] of harborSpecs) {
    if (overlapsExistingBuilding(hx, hz, hw, hd, 2.5)) continue;
    addLandmarkBuilding({
      id: hid,
      name: hName,
      x: hx,
      z: hz,
      w: hw,
      d: hd,
      h: hh,
      archetype: 'harbor_depot',
      enterable: hEnt,
      doorFace: hFace,
      district: 'IRONPORT DOCKS',
    });
  }

  const containerColors = [0xb93832, 0x24628f, 0xd48d28, 0x2d7a56];
  const containerGeo = new THREE.BoxGeometry(11, 4.2, 4.5);
  const containerCoords: Array<[number, number, number]> = [
    [-75, 480, 0], [-75, 492, 0], [-75, 486, 4.2], [-75, 504, 0],
    [75, 480, 0], [75, 492, 0], [75, 486, 4.2], [75, 504, 0],
    [-42, 486, 0], [-42, 498, 0], [42, 486, 0], [42, 498, 0],
    [-110, 468, 0], [-110, 468, 4.2], [110, 468, 0], [110, 468, 4.2],
  ];
  // Corrugated steel PBR shipping container texture applied normally on ALL quality presets!
  const containerInstMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.containerMap,
    normalMap: textures.containerNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.58,
    metalness: 0.38,
  });
  const cColor = new THREE.Color();
  const containerGroups = new Map<string, Array<{ cx: number; cz: number; cy: number; i: number }>>();
  containerCoords.forEach(([cx, cz, cy], i) => {
    // Split the yard into spatial instanced batches: a visible container must
    // never force the whole port's containers into the draw list.
    const key = `${Math.floor(cx / 64)},${Math.floor(cz / 64)}`;
    let bucket = containerGroups.get(key);
    if (!bucket) {
      bucket = [];
      containerGroups.set(key, bucket);
    }
    bucket.push({ cx, cz, cy, i });
    grid.insert({
      id: `container_${i}`,
      minX: cx - 5.5,
      maxX: cx + 5.5,
      minY: cy,
      maxY: cy + 4.2,
      minZ: cz - 2.25,
      maxZ: cz + 2.25,
      tag: 'prop',
    });
  });
  let instanceCursor = 0;
  for (const bucket of containerGroups.values()) {
    const containerInst = new THREE.InstancedMesh(containerGeo, containerInstMat, bucket.length);
    containerInst.receiveShadow = true;
    bucket.forEach(({ cx, cz, cy, i }, j) => {
      dummy.position.set(cx, cy + 2.1, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      containerInst.setMatrixAt(j, dummy.matrix);
      cColor.setHex(containerColors[i % containerColors.length]);
      containerInst.setColorAt(j, cColor);
    });
    if (containerInst.instanceColor) containerInst.instanceColor.needsUpdate = true;
    containerInst.computeBoundingSphere();
    root.add(containerInst);
    instanceCursor += bucket.length;
  }
  void instanceCursor;

  // Both cranes merged into one static draw call (was 6 meshes).
  const craneMat = new THREE.MeshStandardMaterial({ color: 0xe39e25, roughness: 0.45, metalness: 0.55 });
  const craneParts: THREE.BufferGeometry[] = [];
  for (const cx of [-165, 165]) {
    const legA = new THREE.BoxGeometry(2.2, 38, 2.2);
    legA.translate(cx - 6, 19, 565);
    const legB = new THREE.BoxGeometry(2.2, 38, 2.2);
    legB.translate(cx + 6, 19, 565);
    const boom = new THREE.BoxGeometry(36, 2.4, 3.2);
    boom.translate(cx, 38, 565);
    craneParts.push(legA, legB, boom);
  }
  const mergedCranes = mergeStaticGeometries(craneParts);
  if (mergedCranes) {
    const craneMesh = new THREE.Mesh(mergedCranes, craneMat);
    craneMesh.matrixAutoUpdate = false;
    root.add(craneMesh);
  }

  // =========================================================================
  // 8. SKYLINE WIND TUNNELS — Sleek Glowing Ring Portals (ZERO giant grey fog tubes!)
  // =========================================================================
  const tunnelSpecs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(0, 42, 125), new THREE.Vector3(0, 56, -135)],
    [new THREE.Vector3(160, 34, 0), new THREE.Vector3(410, 36, 0)],
    [new THREE.Vector3(-160, 34, 0), new THREE.Vector3(-410, 36, 0)],
    [new THREE.Vector3(0, 38, 175), new THREE.Vector3(0, 40, 415)],
    [new THREE.Vector3(-120, 48, 140), new THREE.Vector3(-120, 56, -140)],
    [new THREE.Vector3(120, 48, -140), new THREE.Vector3(120, 56, 140)],
  ];
  const tunnelRingMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const ringGeo = new THREE.TorusGeometry(4.8, 0.14, 6, 20);
  const tunnelRingMatrices: THREE.Matrix4[] = [];
  const ringDummy = new THREE.Object3D();

  for (const [start, end] of tunnelSpecs) {
    const dir = new THREE.Vector3().subVectors(end, start);
    const length = dir.length();
    dir.normalize();
    const ringCount = Math.max(4, Math.floor(length / 44));
    for (let r = 0; r <= ringCount; r++) {
      ringDummy.position.copy(start).addScaledVector(dir, (r / ringCount) * length);
      ringDummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      ringDummy.scale.set(1, 1, 1);
      ringDummy.updateMatrix();
      tunnelRingMatrices.push(ringDummy.matrix.clone());
    }
    windTunnels.push({ start, end, dir, length, radius: 6.2, mesh: root });
  }
  // All wind-tunnel rings share one material + geometry: 1 draw call total
  // instead of ~40 individual ring meshes.
  const allRings = new THREE.InstancedMesh(ringGeo, tunnelRingMat, tunnelRingMatrices.length);
  tunnelRingMatrices.forEach((m, i) => allRings.setMatrixAt(i, m));
  allRings.instanceMatrix.needsUpdate = true;
  allRings.frustumCulled = false;
  for (const wt of windTunnels) wt.mesh = allRings;
  root.add(allRings);

  // =========================================================================
  // 9. LUSH MULTI-CLUSTER ORGANIC TREES (NO LOLLIPOP BALLS!), CURBS & BILLBOARDS
  // =========================================================================
  const curbGeo = new THREE.BoxGeometry(0.68, 0.24, 486);
  for (const cx of [-11.3, 11.3]) {
    const curb = new THREE.Mesh(curbGeo, seawallMat);
    curb.position.set(cx, 0.12, 0);
    root.add(curb);
  }

  const treeCoords: Array<[number, number]> = [];
  for (let z = -195; z <= 195; z += 28) {
    if (Math.abs(z) < 22 || Math.abs(z - 120) < 22 || Math.abs(z + 120) < 22) continue;
    // Keep doorways of Celestial Grand Hotel & Starlight Arcade crystal-clear!
    if (Math.abs(z - 58) < 12 || Math.abs(z - 102) < 12) continue;
    treeCoords.push([-16.2, z], [16.2, z]);
  }
  // Add lush park & street trees across Apex Core, Verdant Hills, Solaris Strip, Ironport Docks & Lantern Ward!
  const parkTrees: Array<[number, number]> = [
    [-165, -178], [-192, -196], [-152, -206], [165, -178], [192, -196], [152, -206],
    [-64, 174], [64, 174], [-86, 188], [86, 188],
    // Verdant Hills lush neighborhood groves
    [-448, -110], [-492, -110], [-448, 110], [-492, 110], [-585, -80], [-585, 80],
    [-392, -62], [-392, 62], [-446, -162], [-446, 162], [-530, -155], [-530, 155],
    [-592, -168], [-592, 168], [-532, -45], [-532, 45], [-635, -100], [-635, 100],
    [-398, -178], [-398, 178], [-468, -28], [-468, 28], [-590, -18], [-590, 18],
    // Solaris Strip tropical avenues
    [396, -55], [396, 55], [396, -115], [396, 115], [442, -88], [442, 88],
    [442, -155], [442, 155], [532, -72], [532, 72], [532, -145], [532, 145],
    [580, -45], [580, 45], [580, -110], [580, 110],
    // Ironport Docks coastal green buffers
    [-34, 412], [34, 412], [-95, 412], [95, 412], [-162, 446], [162, 446],
    [-34, 526], [34, 526], [-162, 526], [162, 526], [-206, 455], [206, 455],
    // Lantern Ward garden lanes
    [-46, -420], [46, -420], [-46, -535], [46, -535], [-148, -445], [148, -445],
    [-148, -545], [148, -545], [-74, -620], [74, -620], [-178, -615], [178, -615],
  ];
  for (const pt of parkTrees) treeCoords.push(pt);

  const planterGeo = new THREE.BoxGeometry(2.35, 0.48, 2.35);
  const tTrunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.7, 7);
  const tLobeGeo = new THREE.DodecahedronGeometry(1.48, 1);
  const tCrownMat = new THREE.MeshStandardMaterial({ color: 0x357a49, roughness: 0.84, flatShading: true });

  const planterInst = new THREE.InstancedMesh(planterGeo, seawallMat, treeCoords.length);
  const tTrunkInst = new THREE.InstancedMesh(tTrunkGeo, palmTrunkMat, treeCoords.length);
  const tCrownInst = new THREE.InstancedMesh(tLobeGeo, tCrownMat, treeCoords.length * 4);
  const tintColor = new THREE.Color();

  const lobeOffsets: Array<[number, number, number, number]> = [
    [0, 5.1, 0, 1.08],
    [1.15, 4.35, 0.45, 0.86],
    [-1.08, 4.45, -0.4, 0.88],
    [0.15, 4.25, -1.05, 0.82],
  ];

  treeCoords.forEach(([tx, tz], i) => {
    const ty = getTerrainHeight(tx, tz);
    const sc = 0.86 + (i % 4) * 0.11;
    const isSidewalk = Math.abs(tx) < 22 && ty < 0.1;

    dummy.position.set(tx, ty + (isSidewalk ? 0.24 : -5), tz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(isSidewalk ? 1 : 0.001);
    dummy.updateMatrix();
    planterInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, ty + 1.85 * sc, tz);
    dummy.rotation.set(0, i * 0.7, (i % 2 === 0 ? 1 : -1) * 0.04);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    tTrunkInst.setMatrixAt(i, dummy.matrix);

    const rotY = i * 1.37;
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    for (let l = 0; l < 4; l++) {
      const [ox, oy, oz, lsc] = lobeOffsets[l];
      const rx = (ox * cosY - oz * sinY) * sc;
      const rz = (ox * sinY + oz * cosY) * sc;
      dummy.position.set(tx + rx, ty + oy * sc, tz + rz);
      dummy.rotation.set(l * 0.6, rotY + l, l * 0.4);
      dummy.scale.set(sc * lsc * 1.12, sc * lsc * 0.82, sc * lsc * 1.05);
      dummy.updateMatrix();
      tCrownInst.setMatrixAt(i * 4 + l, dummy.matrix);
      // Darker lower lobes, sunlit brighter top crown -> instant organic tree depth & AO!
      tintColor.setHSL(0.34 + ((i + l) % 3) * 0.025, 0.45, l === 0 ? 0.34 : 0.24 + (l % 2) * 0.04);
      tCrownInst.setColorAt(i * 4 + l, tintColor);
    }
  });
  if (tCrownInst.instanceColor) tCrownInst.instanceColor.needsUpdate = true;
  root.add(planterInst, tTrunkInst, tCrownInst);

  // Glowing Neon Billboards mounted onto Grand Avenue landmarks
  const billboardSpecs: Array<[number, number, number, number, THREE.Material]> = [
    [-19.5, 22, 58, Math.PI / 2, neonCyanMat],
    [19.5, 25, 58, -Math.PI / 2, neonPinkMat],
    [-38.8, 24, -46, Math.PI / 2, neonVioletMat],
    [38.8, 28, -46, -Math.PI / 2, neonCrimsonMat],
  ];
  for (const [bx, by, bz, ry, mat] of billboardSpecs) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(14, 5.0, 0.4), steelMat);
    frame.position.set(bx, by, bz);
    frame.rotation.y = ry;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(13, 4.1), mat);
    screen.position.set(0, 0, 0.24);
    frame.add(screen);
    root.add(frame);
  }

  // Street Lamps
  const lampCoords: Array<[number, number]> = [];
  for (let z = -210; z <= 210; z += 42) {
    if (Math.abs(z) < 20 || Math.abs(z - 120) < 20 || Math.abs(z + 120) < 20) continue;
    lampCoords.push([-12.4, z], [12.4, z]);
  }
  for (let x = -210; x <= 210; x += 42) {
    if (Math.abs(x) < 20 || Math.abs(x - 120) < 20 || Math.abs(x + 120) < 20) continue;
    lampCoords.push([x, -12.4], [x, 12.4]);
  }
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.6, 6);
  const bulbGeo = new THREE.SphereGeometry(0.36, 8, 8);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffdf9e });
  const poleInst = new THREE.InstancedMesh(poleGeo, steelMat, lampCoords.length);
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, lampCoords.length);
  lampCoords.forEach(([lx, lz], i) => {
    dummy.position.set(lx, 3.8, lz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lx, 7.75, lz);
    dummy.updateMatrix();
    bulbInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(poleInst, bulbInst);

  // =========================================================================
  // 10. URBAN STREET PROPS (Crosswalks, Traffic Signals, Benches, Destructible
  //     Hydrants & Food Carts, Bus Shelters, Rooftop Water Towers & Birds)
  // =========================================================================
  const stripeCoords: Array<[number, number, boolean]> = [];
  const crosswalkHubs: Array<[number, number]> = [
    [0, 0], [0, 120], [0, -120], [-120, 0], [120, 0],
  ];
  for (const [ix, iz] of crosswalkHubs) {
    for (let s = -8; s <= 8; s += 2.6) {
      stripeCoords.push([ix + s, iz + 13.5, false], [ix + s, iz - 13.5, false]);
      stripeCoords.push([ix + 13.5, iz + s, true], [ix - 13.5, iz + s, true]);
    }
  }
  for (let s = -8.5; s <= 8.5; s += 2.4) {
    stripeCoords.push([s, 72, false]);
  }
  const stripeGeo = new THREE.PlaneGeometry(1.15, 3.6);
  stripeGeo.rotateX(-Math.PI / 2);
  // Instanced paint decals hover 4.5 cm above the asphalt — discard them inside
  // a crater so zebra stripes never bridge across the hole.
  const stripeMat = patchMaterialWithCraterClip(new THREE.MeshBasicMaterial({ color: 0xe8edf5 }));
  const stripeInst = new THREE.InstancedMesh(stripeGeo, stripeMat, stripeCoords.length);
  stripeCoords.forEach(([sx, sz, rot], i) => {
    dummy.position.set(sx, 0.045, sz);
    dummy.rotation.set(0, rot ? Math.PI / 2 : 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    stripeInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(stripeInst);

  // 4-Way Cantilever Traffic Signal Poles
  const signalGreenMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
  const signalRedMat = new THREE.MeshBasicMaterial({ color: 0xfb7185 });
  for (const [ix, iz] of crosswalkHubs) {
    for (const [ox, oz, ry] of [[-12.2, 12.2, 0], [12.2, -12.2, Math.PI]]) {
      const sig = new THREE.Group();
      sig.position.set(ix + ox, 0, iz + oz);
      sig.rotation.y = ry;
      const vPole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 6.8, 6), steelMat);
      vPole.position.y = 3.4;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.16, 0.16), steelMat);
      arm.position.set(2.7, 6.4, 0);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.35, 0.42), steelMat);
      box.position.set(4.5, 6.0, 0);
      const lampG = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), signalGreenMat);
      lampG.position.set(4.5, 5.65, 0.22);
      const lampR = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), signalRedMat);
      lampR.position.set(4.5, 6.3, -0.22);
      sig.add(vPole, arm, box, lampG, lampR);
      root.add(sig);
    }
  }

  // Sidewalk Benches & Destructible Fire Hydrants
  const benchCoords: Array<[number, number, number]> = [];
  const hydrantCoords: Array<[number, number]> = [];
  for (let z = -180; z <= 180; z += 24) {
    if (Math.abs(z) < 18 || Math.abs(z - 120) < 18 || Math.abs(z + 120) < 18) continue;
    if (Math.abs(z - 58) < 9 || Math.abs(z - 102) < 9) continue;
    benchCoords.push([-14.2, z + 6, Math.PI / 2], [14.2, z + 6, -Math.PI / 2]);
    hydrantCoords.push([-11.9, z - 4], [11.9, z - 4]);
  }
  const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x7a4f34, roughness: 0.78 });
  const benchSeatGeo = new THREE.BoxGeometry(2.2, 0.16, 0.65);
  const benchBackGeo = new THREE.BoxGeometry(2.2, 0.52, 0.12);
  const benchSeatInst = new THREE.InstancedMesh(benchSeatGeo, benchWoodMat, benchCoords.length);
  const benchBackInst = new THREE.InstancedMesh(benchBackGeo, benchWoodMat, benchCoords.length);
  benchCoords.forEach(([bx, bz, ry], i) => {
    dummy.position.set(bx, 0.52, bz);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    benchSeatInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(bx + Math.sin(ry) * -0.28, 0.86, bz + Math.cos(ry) * -0.28);
    dummy.updateMatrix();
    benchBackInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(benchSeatInst, benchBackInst);

  const hydrantGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.88, 8);
  const hydrantMat = new THREE.MeshStandardMaterial({ color: 0xd9383a, roughness: 0.42, metalness: 0.35 });
  hydrantCoords.forEach(([hx, hz], i) => {
    const hMesh = new THREE.Mesh(hydrantGeo, hydrantMat);
    hMesh.position.set(hx, 0.44, hz);
    root.add(hMesh);
    if (Math.abs(hz) < 130) {
      destructibles.push({
        id: `hydrant_${i}`,
        mesh: hMesh,
        x: hx,
        y: 0.44,
        z: hz,
        hp: 25,
        destroyed: false,
        kind: 'hydrant',
      });
    }
  });

  // Illuminated Bus Shelters & Destructible Street Food Carts
  const shelterGlassMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    roughness: 0.15,
    metalness: 0.5,
    transparent: true,
    opacity: 0.48,
  });
  const busStopSpots: Array<[number, number, number]> = [
    [-14.8, 36, Math.PI / 2],
    [14.8, 86, -Math.PI / 2],
    [-14.8, -52, Math.PI / 2],
    [14.8, -88, -Math.PI / 2],
  ];
  for (const [bx, bz, ry] of busStopSpots) {
    const sh = new THREE.Group();
    sh.position.set(bx, 0, bz);
    sh.rotation.y = ry;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 1.85), steelMat);
    roof.position.set(0, 2.75, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.6, 0.1), shelterGlassMat);
    back.position.set(0, 1.35, -0.82);
    const adPanel = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 1.4), neonCyanMat);
    adPanel.position.set(2.05, 1.4, 0);
    sh.add(roof, back, adPanel);
    root.add(sh);
  }

  const cartColors = [0xf59e0b, 0xec4899, 0x10b981, 0x3b82f6];
  const cartSpots: Array<[number, number]> = [
    [-17.2, 74], [17.2, 74], [-17.2, 26], [17.2, -28], [17.2, 112], [-17.2, -74],
  ];
  cartSpots.forEach(([cx, cz], idx) => {
    const cart = new THREE.Group();
    cart.position.set(cx, 0, cz);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.15, 1.25), steelMat);
    body.position.y = 0.72;
    const canopyMat = new THREE.MeshStandardMaterial({ color: cartColors[idx % cartColors.length], roughness: 0.55 });
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.65, 4), canopyMat);
    canopy.rotation.y = Math.PI / 4;
    canopy.position.y = 2.45;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), steelMat);
    pole.position.y = 1.65;
    cart.add(body, pole, canopy);
    root.add(cart);
    destructibles.push({
      id: `cart_${idx}`,
      mesh: cart,
      x: cx,
      y: 1.1,
      z: cz,
      hp: 35,
      destroyed: false,
      kind: 'cart',
    });
  });

  // Textured PBR Tar-Gravel Rooftop Decks + Solid Collidable HVAC & Water Towers!
  const rooftopCanvas = document.createElement('canvas');
  rooftopCanvas.width = 256;
  rooftopCanvas.height = 256;
  const rCtx = rooftopCanvas.getContext('2d')!;
  rCtx.fillStyle = '#3c404a';
  rCtx.fillRect(0, 0, 256, 256);
  // Concrete perimeter parapet border + expansion seams + gravel aggregate
  rCtx.strokeStyle = '#686e7d';
  rCtx.lineWidth = 14;
  rCtx.strokeRect(7, 7, 242, 242);
  rCtx.strokeStyle = 'rgba(20,24,32,0.45)';
  rCtx.lineWidth = 2;
  for (let g = 32; g < 256; g += 32) {
    rCtx.beginPath();
    rCtx.moveTo(g, 14);
    rCtx.lineTo(g, 242);
    rCtx.moveTo(14, g);
    rCtx.lineTo(242, g);
    rCtx.stroke();
  }
  for (let i = 0; i < 900; i++) {
    const gx = 16 + ((i * 73) % 224);
    const gy = 16 + ((i * 131) % 224);
    const v = 50 + ((i * 29) % 45);
    rCtx.fillStyle = `rgb(${v},${v + 2},${v + 7})`;
    rCtx.fillRect(gx, gy, 3, 3);
  }
  rCtx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
  rCtx.lineWidth = 3;
  rCtx.strokeRect(28, 28, 200, 200);
  const rooftopTex = new THREE.CanvasTexture(rooftopCanvas);
  rooftopTex.colorSpace = THREE.SRGBColorSpace;
  rooftopTex.anisotropy = 4;
  const rooftopTarMat = new THREE.MeshStandardMaterial({
    map: rooftopTex,
    roughness: 0.9,
    metalness: 0.08,
  });

  const hvacCanvas = document.createElement('canvas');
  hvacCanvas.width = 128;
  hvacCanvas.height = 128;
  const hCtx = hvacCanvas.getContext('2d')!;
  hCtx.fillStyle = '#5a6373';
  hCtx.fillRect(0, 0, 128, 128);
  hCtx.fillStyle = '#2c323d';
  for (let y = 16; y < 112; y += 12) {
    hCtx.fillRect(14, y, 100, 6);
  }
  hCtx.strokeStyle = '#8b95a6';
  hCtx.lineWidth = 4;
  hCtx.strokeRect(4, 4, 120, 120);
  const hvacTex = new THREE.CanvasTexture(hvacCanvas);
  hvacTex.colorSpace = THREE.SRGBColorSpace;

  const waterTowerWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.85 });
  const hvacMat = new THREE.MeshStandardMaterial({ map: hvacTex, roughness: 0.55, metalness: 0.45 });
  const sharedRoofDeckGeo = new THREE.BoxGeometry(1, 0.24, 1);
  const sharedHvacGeo = new THREE.BoxGeometry(3.8, 1.8, 3.2);
  const sharedWtLegsGeo = new THREE.CylinderGeometry(1.1, 1.4, 2.2, 6);
  const sharedWtTankGeo = new THREE.CylinderGeometry(1.45, 1.45, 3.1, 10);
  const sharedWtConeGeo = new THREE.ConeGeometry(1.65, 1.2, 10);

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.district === 'VERDANT HILLS' || b.district === 'LANTERN WARD' || b.h < 22) continue;
    // Textured tar-gravel rooftop membrane so roofs NEVER look flat or untextured!
    const roofDeck = new THREE.Mesh(sharedRoofDeckGeo, rooftopTarMat);
    roofDeck.scale.set(b.w * 0.9, 1, b.d * 0.9);
    roofDeck.position.set(0, b.h + 0.08, 0);
    roofDeck.receiveShadow = true;
    b.group.add(roofDeck);

    // Solid collidable rooftop HVAC unit (zero walking through rooftop machinery!)
    const hvacLx = b.w * 0.18;
    const hvacLz = -b.d * 0.18;
    const hvac = new THREE.Mesh(sharedHvacGeo, hvacMat);
    hvac.position.set(hvacLx, b.h + 1.02, hvacLz);
    hvac.receiveShadow = true;
    b.group.add(hvac);
    grid.insert({
      id: `${b.id}_hvac`,
      minX: b.x + hvacLx - 1.9,
      maxX: b.x + hvacLx + 1.9,
      minY: b.h,
      maxY: b.h + 1.95,
      minZ: b.z + hvacLz - 1.6,
      maxZ: b.z + hvacLz + 1.6,
      tag: 'prop',
      buildingId: b.id,
      destructible: true,
    });

    if (b.district === 'APEX CORE' && b.h >= 34 && i % 3 === 0) {
      const wtLx = -b.w * 0.2;
      const wtLz = b.d * 0.18;
      const wt = new THREE.Group();
      wt.position.set(wtLx, b.h + 0.1, wtLz);
      const legs = new THREE.Mesh(sharedWtLegsGeo, steelMat);
      legs.position.y = 1.1;
      const tank = new THREE.Mesh(sharedWtTankGeo, waterTowerWoodMat);
      tank.position.y = 3.6;
      const roofCone = new THREE.Mesh(sharedWtConeGeo, steelMat);
      roofCone.position.y = 5.75;
      wt.add(legs, tank, roofCone);
      b.group.add(wt);
      grid.insert({
        id: `${b.id}_watertower`,
        minX: b.x + wtLx - 1.55,
        maxX: b.x + wtLx + 1.55,
        minY: b.h,
        maxY: b.h + 6.4,
        minZ: b.z + wtLz - 1.55,
        maxZ: b.z + wtLz + 1.55,
        tag: 'prop',
        buildingId: b.id,
        destructible: true,
      });
    }
  }

  // =========================================================================
  // 10C. SPATIAL CHUNK RE-MESHING (MINECRAFT-STYLE, DAMAGE-AWARE)
  // Intact buildings render as material-deduplicated chunk batches. Any damage
  // evicts that building back to its original destructible hierarchy.
  // =========================================================================
  const chunker = createCityChunker(root, buildings, () => {
    slodDirty = true;
  });
  // Merge every safe static prop globally by material (traffic signals, shelter
  // roofs, billboards, hydrants, oldtown decor, ...). Buildings are owned by the
  // chunker, destructibles/deformables/dynamic subtrees are explicitly excluded.
  {
    const excluded = new Set<THREE.Object3D>();
    for (let i = 0; i < buildings.length; i++) {
      excluded.add(buildings[i].group);
      excluded.add(buildings[i].rubbleGroup);
    }
    for (let i = 0; i < destructibles.length; i++) excluded.add(destructibles[i].mesh);
    for (let i = 0; i < deformableMeshes.length; i++) excluded.add(deformableMeshes[i].mesh);
    batchStaticMeshes(root, excluded);
  }
  const occlusionField = createOcclusionField();
  let occlusionReady = false;
  let lastOcclusionElapsed = -1;

  // =========================================================================
  // 11. ROCKSTAR RAGE GPU-INSTANCED SLOD SKYLINE STREAMING ENGINE
  //     Renders ALL ~220+ distant buildings across all 5 islands in 6 DRAW CALLS!
  //     Close buildings (< 108m) stream seamlessly into full HD enterable interiors.
  // =========================================================================
  const slodUnitBox = new THREE.BoxGeometry(1, 1, 1);
  const slodMats = [glassTowerMat, viceMat, brickMat, limestoneMat, harborConcreteMat];
  const slodBuckets: DestructibleBuilding[][] = [[], [], [], [], []];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const style: 0 | 1 | 2 | 3 | 4 =
      b.slodStyle !== undefined
        ? b.slodStyle
        : b.district === 'LANTERN WARD'
          ? 2
          : b.district === 'SOLARIS STRIP'
            ? 1
            : b.district === 'IRONPORT DOCKS'
              ? 4
              : b.district === 'VERDANT HILLS'
                ? 3
                : 0;
    b.slodStyle = style;
    b.slodBatchIdx = slodBuckets[style].length;
    slodBuckets[style].push(b);
  }

  const slodMeshes = slodBuckets.map((bucket, sIdx) => {
    const inst = new THREE.InstancedMesh(slodUnitBox, slodMats[sIdx], Math.max(1, bucket.length));
    inst.frustumCulled = false;
    inst.receiveShadow = false;
    inst.castShadow = false;
    root.add(inst);
    return inst;
  });

  const slodCrownInst = new THREE.InstancedMesh(slodUnitBox, neonVioletMat, Math.max(1, buildings.length));
  slodCrownInst.frustumCulled = false;
  root.add(slodCrownInst);

  const zeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const slodDummy = new THREE.Object3D();
  // Dynamic HD Texture Render Distance (fixes buildings looking weird/low-detail from afar until close!)
  let hdStreamInSq = 420 * 420;
  let hdStreamOutSq = 450 * 450;
  const DAMAGED_STREAM_SQ = 520 * 520;
  let lastStreamX = 1e9;
  let lastStreamZ = 1e9;
  let slodDirty = true;

  const setTextureRenderDistance = (dist: number) => {
    const clamped = Math.max(160, Math.min(10000, dist));
    hdStreamInSq = clamped * clamped;
    hdStreamOutSq = (clamped + 45) * (clamped + 45);
    slodDirty = true;
  };

  // Deform subdivided island top surfaces, roads, intersections & raised sidewalks downward into impact craters!
  const deformGroundAtCrater = (cx: number, cz: number, radius: number, depth: number) => {
    const holeR = Math.max(2.2, radius);
    const outerR = holeR * 1.16;
    const rimR = holeR * 1.34;
    const maxDip = Math.max(0.25, depth);
    const profilePower = 2.35;
    for (let mi = 0; mi < deformableMeshes.length; mi++) {
      const entry = deformableMeshes[mi];
      if (
        cx + rimR < entry.minX ||
        cx - rimR > entry.maxX ||
        cz + rimR < entry.minZ ||
        cz - rimR > entry.maxZ
      ) {
        continue;
      }
      const mesh = entry.mesh;
      const geo = mesh.geometry as THREE.BufferGeometry;
      const posAttr = geo.attributes.position as THREE.BufferAttribute | undefined;
      if (!posAttr) continue;
      const mx = mesh.position.x;
      const mz = mesh.position.z;
      let changed = false;
      for (let vi = 0; vi < posAttr.count; vi++) {
        const vx = mx + posAttr.getX(vi);
        const vz = mz + posAttr.getZ(vi);
        const dist = Math.hypot(vx - cx, vz - cz);
        if (dist >= rimR) continue;
        const curY = posAttr.getY(vi);
        if (dist < holeR) {
          const radialNorm = Math.min(1, dist / holeR);
          const bowl = 1 - Math.pow(radialNorm, profilePower);
          const nextY = Math.max(-14.5, curY - maxDip * bowl);
          posAttr.setY(vi, nextY);
          changed = true;
        } else if (dist < outerR) {
          posAttr.setY(vi, curY - 0.01);
          changed = true;
        } else {
          // Subtle raised asphalt/earth fracture lip around crater perimeter
          const rimU = (dist - outerR) / Math.max(0.01, rimR - outerR);
          const lip = Math.sin(rimU * Math.PI) * Math.min(0.18, maxDip * 0.06);
          posAttr.setY(vi, curY + lip);
          changed = true;
        }
      }
      if (changed) {
        posAttr.needsUpdate = true;
        geo.computeVertexNormals();
      }
    }
  };

  const updateSlodStreaming = (fx: number, fz: number) => {
    let anyChanged = false;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const dx = b.x - fx;
      const dz = b.z - fz;
      const dSq = dx * dx + dz * dz;
      const style = b.slodStyle ?? 0;
      const idx = b.slodBatchIdx ?? 0;

      if (b.chunked && !b.detailRequired) {
        // Intact geometry is already rendered by its merged spatial chunk.
        b.group.visible = false;
        slodMeshes[style].setMatrixAt(idx, zeroScaleMat);
        slodCrownInst.setMatrixAt(i, zeroScaleMat);
        anyChanged = true;
        continue;
      }

      if (b.collapsed) {
        b.group.visible = b.collapseProgress < 1;
        slodMeshes[style].setMatrixAt(idx, zeroScaleMat);
        slodCrownInst.setMatrixAt(i, zeroScaleMat);
        anyChanged = true;
        continue;
      }

      const currentlyHd = b.group.visible;
      const wantHd = b.hasDamagedSection
        ? dSq < Math.max(DAMAGED_STREAM_SQ, hdStreamOutSq)
        : currentlyHd
          ? dSq < hdStreamOutSq
          : dSq < hdStreamInSq;

      if (wantHd) {
        if (!currentlyHd || slodDirty) {
          b.group.visible = true;
          slodMeshes[style].setMatrixAt(idx, zeroScaleMat);
          slodCrownInst.setMatrixAt(i, zeroScaleMat);
          anyChanged = true;
        }
      } else {
        if (currentlyHd || slodDirty) {
          b.group.visible = false;
          const baseY = b.baseY ?? 0;
          slodDummy.position.set(b.x, baseY + b.h * 0.5, b.z);
          slodDummy.rotation.set(0, 0, 0);
          slodDummy.scale.set(b.w * 0.96, b.h, b.d * 0.96);
          slodDummy.updateMatrix();
          slodMeshes[style].setMatrixAt(idx, slodDummy.matrix);

          if (b.hasNeonCrown) {
            slodDummy.position.set(b.x, baseY + b.h + 0.4, b.z);
            slodDummy.scale.set(b.w * 0.8, 0.75, b.d * 0.8);
            slodDummy.updateMatrix();
            slodCrownInst.setMatrixAt(i, slodDummy.matrix);
          } else {
            slodCrownInst.setMatrixAt(i, zeroScaleMat);
          }
          anyChanged = true;
        }
      }
    }

    if (anyChanged || slodDirty) {
      for (const sm of slodMeshes) sm.instanceMatrix.needsUpdate = true;
      slodCrownInst.instanceMatrix.needsUpdate = true;
    }
    lastStreamX = fx;
    lastStreamZ = fz;
    slodDirty = false;
  };
  // Initial SLOD pass centered at Grand Avenue spawn so first frame is instantly 60 FPS!
  updateSlodStreaming(0, 84);

  // Soaring Skyline Birds
  const birdCount = 24;
  const birdGeo = new THREE.ConeGeometry(0.24, 0.72, 4);
  birdGeo.rotateX(Math.PI / 2);
  const birdMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
  const birdInst = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
  birdInst.frustumCulled = false;
  const birdOrbits = Array.from({ length: birdCount }, (_, i) => ({
    cx: i < 16 ? ((i % 4) - 1.5) * 45 : 540,
    cz: i < 16 ? (Math.floor(i / 4) - 1.5) * 55 : (i - 20) * 35,
    y: 26 + (i % 5) * 11,
    r: 18 + (i % 4) * 12,
    speed: 0.35 + (i % 3) * 0.12,
    phase: i * 1.17,
  }));
  root.add(birdInst);

  // =========================================================================
  // 12. TRUE PER-INSTANCE FRUSTUM CULLING FOR STATIC INSTANCED PROPS
  // Three.js culls an InstancedMesh as one huge object; it cannot cull the
  // instances behind the camera. Compact visible instances every frame while
  // preserving each visible instance's matrix AND color in one draw call.
  // =========================================================================
  const staticInstanceCulls: StaticInstanceCullEntry[] = [];
  const dynamicInstanceMeshes = new Set<THREE.Object3D>([...slodMeshes, slodCrownInst, birdInst]);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.InstancedMesh) || dynamicInstanceMeshes.has(obj) || obj.count < 32 || obj.castShadow) return;
    const count = obj.count;
    const matrices = obj.instanceMatrix.array.slice() as Float32Array;
    const colors = obj.instanceColor ? (obj.instanceColor.array.slice() as Float32Array) : null;
    obj.geometry.computeBoundingSphere();
    const bounds = obj.geometry.boundingSphere;
    if (!bounds) return;
    const centers = new Float32Array(count * 3);
    const radii = new Float32Array(count);
    const matrix = new THREE.Matrix4();
    const center = new THREE.Vector3();
    const scale = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      matrix.fromArray(matrices, i * 16);
      center.copy(bounds.center).applyMatrix4(matrix);
      centers[i * 3] = center.x;
      centers[i * 3 + 1] = center.y;
      centers[i * 3 + 2] = center.z;
      scale.setFromMatrixScale(matrix);
      radii[i] = bounds.radius * Math.max(scale.x, scale.y, scale.z);
    }
    obj.frustumCulled = false; // manual per-instance culling below replaces whole-batch culling
    staticInstanceCulls.push({
      mesh: obj,
      matrices,
      colors,
      centers,
      radii,
      count,
      visibleIndices: new Uint16Array(count),
      lastIndices: new Uint16Array(count),
      lastVisibleCount: -1,
    });
  });
  const instanceCullSphere = new THREE.Sphere();
  const instanceCullCenter = new THREE.Vector3();
  const updateStaticInstanceCulling = (
    frustum?: THREE.Frustum | null,
    occlusion?: OcclusionField | null,
  ) => {
    for (const entry of staticInstanceCulls) {
      let visibleCount = 0;
      // Pass 1 only records indices. Do not compact/upload buffers until we
      // know the visible set actually changed (usually it does not).
      for (let i = 0; i < entry.count; i++) {
        const cx = entry.centers[i * 3];
        const cy = entry.centers[i * 3 + 1];
        const cz = entry.centers[i * 3 + 2];
        const r = entry.radii[i];
        instanceCullCenter.set(cx, cy, cz);
        if (frustum && !frustum.intersectsSphere(instanceCullSphere.set(instanceCullCenter, r))) continue;
        if (occlusion && occlusion.isSphereOccluded(cx, cy, cz, r)) continue;
        entry.visibleIndices[visibleCount++] = i;
      }
      entry.mesh.count = visibleCount;
      entry.mesh.visible = visibleCount > 0;
      let changed = visibleCount !== entry.lastVisibleCount;
      if (!changed) {
        for (let i = 0; i < visibleCount; i++) {
          if (entry.visibleIndices[i] !== entry.lastIndices[i]) {
            changed = true;
            break;
          }
        }
      }
      if (!changed) continue;
      for (let out = 0; out < visibleCount; out++) {
        const source = entry.visibleIndices[out];
        entry.mesh.instanceMatrix.array.set(entry.matrices.subarray(source * 16, source * 16 + 16), out * 16);
        if (entry.colors && entry.mesh.instanceColor) {
          entry.mesh.instanceColor.array.set(entry.colors.subarray(source * 3, source * 3 + 3), out * 3);
        }
      }
      entry.lastIndices.set(entry.visibleIndices.subarray(0, visibleCount));
      entry.lastVisibleCount = visibleCount;
      entry.mesh.instanceMatrix.needsUpdate = true;
      if (entry.mesh.instanceColor) entry.mesh.instanceColor.needsUpdate = true;
    }
  };

  // The city is overwhelmingly static. Stop Three.js recomputing thousands of
  // unchanged local/world matrices every frame; damage/collapse opts back in.
  const dynamicCityRoots = new Set<THREE.Object3D>(
    destructibles.filter((prop) => prop.kind === 'core').map((prop) => prop.mesh),
  );
  freezeStaticMatrices(root, dynamicCityRoots);

  // =========================================================================
  // INTERIOR DETECTION & CATASTROPHIC BUILDING COLLAPSE PHYSICS
  // =========================================================================
  const getInteriorAt = (px: number, py: number, pz: number): EnterableZone | null => {
    for (let i = 0; i < enterableZones.length; i++) {
      const z = enterableZones[i];
      if (
        px >= z.minX && px <= z.maxX &&
        py >= z.minY && py <= z.maxY &&
        pz >= z.minZ && pz <= z.maxZ
      ) {
        const b = buildings.find((item) => item.id === z.id);
        if (b && !b.collapsed) return z;
      }
    }
    return null;
  };

  const damageBuilding: CityWorld['damageBuilding'] = (
    id,
    amount,
    impactX,
    impactZ,
    impactY = 4,
  ): BuildingDamageResult => {
    const empty: BuildingDamageResult = {
      collapsed: false,
      sectionBroken: false,
      removedColliderIds: [],
      impactX,
      impactY,
      impactZ,
    };
    const b = buildings.find((item) => item.id === id);
    if (!b || b.collapsed) return empty;
    chunker.activateBuildingDetail(id);

    // Localized Section-by-Section Destruction ("only the broken side breaks down!")
    if (b.sections && b.sections.length > 0 && amount < 9000) {
      let nearest: BuildingSection | null = null;
      let bestDistSq = Infinity;
      for (const sec of b.sections) {
        if (sec.broken) continue;
        const dx = sec.x - impactX;
        const dy = (sec.y - impactY) * 0.65;
        const dz = sec.z - impactZ;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          nearest = sec;
        }
      }

      if (nearest) {
        nearest.hp -= amount;
        // Localized structural shudder ONLY on the hit section!
        nearest.group.matrixAutoUpdate = true;
        nearest.group.position.x += (Math.random() - 0.5) * 0.25;
        nearest.group.position.z += (Math.random() - 0.5) * 0.25;

        const removedColliderIds: string[] = [];
        let sectionBroken = false;

        if (nearest.hp <= 0) {
          sectionBroken = true;
          b.hasDamagedSection = true;
          slodDirty = true;
          const breakSection = (sec: BuildingSection) => {
            if (sec.broken) return;
            sec.broken = true;
            const dx = sec.x - impactX;
            const dz = sec.z - impactZ;
            const len = Math.hypot(dx, dz) || 1;
            sec.fallAxisX = dz / len;
            sec.fallAxisZ = -dx / len;
            grid.removeById(sec.colliderId);
            removedColliderIds.push(sec.colliderId);
            if (sec.extraColliderIds) {
              for (const ec of sec.extraColliderIds) {
                grid.removeById(ec);
                removedColliderIds.push(ec);
              }
            }
          };

          breakSection(nearest);

          // Structural Gravity Cascade: if an upper section in the SAME column loses all support below it, it shears down too!
          for (const upper of b.sections) {
            if (upper.broken) continue;
            if (upper.columnKey === nearest.columnKey && upper.floorIndex > nearest.floorIndex) {
              const hasSupportBelow = b.sections.some(
                (other) =>
                  !other.broken &&
                  other.columnKey === upper.columnKey &&
                  other.floorIndex < upper.floorIndex,
              );
              if (!hasSupportBelow) {
                breakSection(upper);
              }
            }
          }

          // Only collapse the remaining core when >= 75% of sections have been torn apart!
          const brokenCount = b.sections.filter((s) => s.broken).length;
          if (brokenCount >= Math.ceil(b.sections.length * 0.75)) {
            b.collapsed = true;
            b.rubbleGroup.visible = true;
            const dx = b.x - impactX;
            const dz = b.z - impactZ;
            const len = Math.hypot(dx, dz) || 1;
            b.fallAxisX = dz / len;
            b.fallAxisZ = -dx / len;
            grid.removeByBuildingId(b.id);
            return {
              collapsed: true,
              sectionBroken: true,
              removedColliderIds,
              impactX: nearest.x,
              impactY: nearest.y,
              impactZ: nearest.z,
            };
          }
        }

        return {
          collapsed: false,
          sectionBroken,
          removedColliderIds,
          impactX: nearest.x,
          impactY: nearest.y,
          impactZ: nearest.z,
        };
      }
    }

    // Full structural core destruction (e.g., destroying volatile interior core or monolithic landmark)
    b.hp -= amount;
    b.group.matrixAutoUpdate = true;
    b.group.position.x = b.x + (Math.random() - 0.5) * 0.75;
    b.group.position.z = b.z + (Math.random() - 0.5) * 0.75;
    if (b.hp <= 0) {
      b.collapsed = true;
      slodDirty = true;
      b.rubbleGroup.visible = true;
      const dx = b.x - impactX;
      const dz = b.z - impactZ;
      const len = Math.hypot(dx, dz) || 1;
      b.fallAxisX = dz / len;
      b.fallAxisZ = -dx / len;
      grid.removeByBuildingId(b.id);
      return {
        collapsed: true,
        sectionBroken: true,
        removedColliderIds: [],
        impactX: b.x,
        impactY: Math.max(4, impactY),
        impactZ: b.z,
      };
    }
    return empty;
  };

  let birdAnimTick = 0;
  let lastStaticCullElapsed = -1000;
  const _cityCullSphere = new THREE.Sphere();
  const _cityCullCenter = new THREE.Vector3();

  const update = (
    dt: number,
    elapsed: number,
    onDebrisBurst: (x: number, y: number, z: number, count: number, color: number, explosive?: boolean) => void,
    focusX?: number,
    focusZ?: number,
    frustum?: THREE.Frustum | null,
    camera?: THREE.PerspectiveCamera | null,
  ) => {
    // Build a tiny screen-space occluder depth buffer at ~30Hz. Every large
    // intact building is an occluder; chunks + static instances hidden fully
    // behind them are skipped before Three even sees them.
    if (camera && elapsed - lastOcclusionElapsed >= 1 / 30) {
      lastOcclusionElapsed = elapsed;
      occlusionField.begin(camera);
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        if (b.collapsed) continue;
        const by = b.baseY ?? 0;
        occlusionField.addBox(
          b.x - b.w * 0.5, by, b.z - b.d * 0.5,
          b.x + b.w * 0.5, by + b.h, b.z + b.d * 0.5,
        );
      }
      occlusionField.end();
      occlusionReady = true;
    }
    if (camera) {
      chunker.updateVisibility(frustum, occlusionReady ? occlusionField : null);
    }
    // Static prop culling does not need 60/120Hz precision. 24Hz is smooth at
    // the screen edge and cuts thousands of sphere tests + buffer uploads.
    if (elapsed - lastStaticCullElapsed >= 1 / 24) {
      lastStaticCullElapsed = elapsed;
      updateStaticInstanceCulling(frustum, occlusionReady ? occlusionField : null);
    }
    tunnelRingMat.opacity = 0.24 + Math.sin(elapsed * 3.2) * 0.12;

    birdAnimTick = (birdAnimTick + 1) & 1;
    if (birdAnimTick === 0) {
      for (let i = 0; i < birdCount; i++) {
        const o = birdOrbits[i];
        const a = o.phase + elapsed * o.speed;
        const bx = o.cx + Math.cos(a) * o.r;
        const bz = o.cz + Math.sin(a) * o.r;
        const by = o.y + Math.sin(elapsed * 2.2 + i) * 1.4;
        if (frustum && !frustum.intersectsSphere(_cityCullSphere.set(_cityCullCenter.set(bx, by, bz), 3.0))) {
          dummy.scale.set(0, 0, 0);
        } else {
          dummy.position.set(bx, by, bz);
          dummy.rotation.set(0, -a, Math.sin(elapsed * 12 + i) * 0.35);
          dummy.scale.set(1.4, 0.35, 1.0);
        }
        dummy.updateMatrix();
        birdInst.setMatrixAt(i, dummy.matrix);
      }
      birdInst.instanceMatrix.needsUpdate = true;
    }

    const hasFocus = focusX !== undefined && focusZ !== undefined;
    if (hasFocus) {
      const movedSq = (focusX! - lastStreamX) * (focusX! - lastStreamX) + (focusZ! - lastStreamZ) * (focusZ! - lastStreamZ);
      // Coarser 12m streaming hysteresis eliminates high-speed swinging micro-hitches!
      if (slodDirty || movedSq > 144) {
        updateSlodStreaming(focusX!, focusZ!);
        for (let di = 0; di < destructibles.length; di++) {
          const prop = destructibles[di];
          if (prop.destroyed) continue;
          if (prop.kind === 'glass' || prop.kind === 'furniture') {
            const dx = prop.x - focusX!;
            const dz = prop.z - focusZ!;
            prop.mesh.visible = dx * dx + dz * dz < 126 * 126;
          }
        }
      }
    }
    // Lightweight core crystal hover animation (only visible cores inside frustum)
    for (let di = 0; di < destructibles.length; di++) {
      const prop = destructibles[di];
      if (prop.destroyed || prop.kind !== 'core') continue;
      if (
        (!hasFocus || (prop.x - focusX!) * (prop.x - focusX!) + (prop.z - focusZ!) * (prop.z - focusZ!) < 116 * 116) &&
        (!frustum || frustum.intersectsSphere(_cityCullSphere.set(_cityCullCenter.set(prop.x, prop.y, prop.z), 3.0)))
      ) {
        prop.mesh.rotation.y = elapsed * 2.2;
        prop.mesh.position.y = 2.7 + Math.sin(elapsed * 3.4) * 0.25;
      }
    }

    // Animate localized broken building sections shearing outward & crumbling!
    for (const b of buildings) {
      if (b.sections) {
        for (const sec of b.sections) {
          if (!sec.broken || sec.fallProgress >= 1) continue;
          const prev = sec.fallProgress;
          sec.fallProgress = Math.min(1, sec.fallProgress + dt * 0.95);
          const ease = sec.fallProgress * sec.fallProgress;
          sec.group.matrixAutoUpdate = true;
          sec.group.rotation.set(sec.fallAxisX * ease * 1.25, 0, sec.fallAxisZ * ease * 1.25);
          sec.group.position.y -= dt * (6 + ease * 18);
          sec.group.scale.setScalar(Math.max(0.05, 1 - ease * 0.65));
          if (Math.floor(prev * 3) !== Math.floor(sec.fallProgress * 3)) {
            onDebrisBurst(sec.x, Math.max(1.5, sec.y * (1 - ease * 0.5)), sec.z, 10, 0x64748b, prev < 0.2);
          }
          if (sec.fallProgress >= 1) {
            sec.group.visible = false;
          }
        }
      }

      if (!b.collapsed || b.collapseProgress >= 1) continue;
      const prev = b.collapseProgress;
      b.collapseProgress = Math.min(1, b.collapseProgress + dt * 0.42);
      const ease = b.collapseProgress * b.collapseProgress;
      const tilt = ease * (Math.PI * 0.46);
      b.group.matrixAutoUpdate = true;
      b.rubbleGroup.matrixAutoUpdate = true;
      b.group.rotation.set(b.fallAxisX * tilt, 0, b.fallAxisZ * tilt);
      b.group.position.x = b.x + (Math.random() - 0.5) * (1 - ease) * 1.4;
      b.group.position.z = b.z + (Math.random() - 0.5) * (1 - ease) * 1.4;
      b.group.position.y = -ease * (b.h * 0.68);
      b.rubbleGroup.scale.setScalar(0.35 + ease * 0.72);

      if (Math.floor(prev * 7) !== Math.floor(b.collapseProgress * 7)) {
        const blastY = Math.max(2.5, b.h * (1 - ease) * 0.48);
        onDebrisBurst(
          b.x + (Math.random() - 0.5) * b.w * 0.5,
          blastY,
          b.z + (Math.random() - 0.5) * b.d * 0.5,
          18,
          0x64748b,
          true,
        );
      }
      if (b.collapseProgress >= 1) {
        b.group.visible = false;
      }
    }
  };

  return {
    root,
    buildings,
    enterableZones,
    windTunnels,
    launchPads,
    destructibles,
    wetMaterials,
    emissiveMaterials,
    buildingFootprints,
    getInteriorAt,
    deformGroundAtCrater,
    debugDeformableMeshes: deformableMeshes.map((d) => d.mesh),
    setTextureRenderDistance,
    activateBuildingDetail: chunker.activateBuildingDetail,
    isSphereOccluded: (x, y, z, radius) =>
      occlusionReady && occlusionField.isSphereOccluded(x, y, z, radius),
    damageBuilding,
    update,
    dispose: () => {
      oldTownHandle.dispose();
      scene.remove(root);
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    },
  };
}

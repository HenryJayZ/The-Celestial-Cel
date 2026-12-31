import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DestructibleBuilding } from './cityBuilder';
import type { OcclusionField } from './occlusionCuller';

interface BatchRef {
  batch: THREE.BatchedMesh;
  instanceId: number;
}

interface ChunkRecord {
  key: string;
  group: THREE.Group;
  buildings: Set<DestructibleBuilding>;
  geometries: THREE.BufferGeometry[];
  bounds: THREE.Box3;
  batchRefs: BatchRef[];
  detached: boolean;
  intactVisible: boolean;
}

interface MaterialBucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  parts: THREE.BufferGeometry[];
}

// 256m chunks: a good balance between frustum/occlusion granularity and
// material-batch reuse. Intact chunks are packed into BatchedMesh objects
// (one draw call per material) with per-chunk culling enabled.
const CHUNK_SIZE = 256;

export function materialSignature(material: THREE.Material): string {
  const m = material as THREE.MeshStandardMaterial;
  const mapIds = [
    m.map, m.normalMap, m.emissiveMap, m.roughnessMap, m.metalnessMap,
    m.aoMap, m.bumpMap, m.displacementMap, m.alphaMap, m.envMap,
  ].map((texture) => texture?.uuid ?? '-').join(',');
  return JSON.stringify([
    material.type, material.side, material.blending, material.transparent,
    material.opacity, material.depthWrite, material.depthTest, material.alphaTest,
    material.vertexColors, material.toneMapped, m.color?.getHex(), m.emissive?.getHex(),
    m.emissiveIntensity, m.roughness, m.metalness, m.normalScale?.x, m.normalScale?.y,
    m.aoMapIntensity, m.bumpScale, m.displacementScale, m.displacementBias,
    m.wireframe, m.flatShading, m.envMapIntensity, mapIds,
  ]);
}

function attributeSignature(geometry: THREE.BufferGeometry): string {
  const names = Object.keys(geometry.attributes).sort();
  const parts = names.map((name) => {
    const a = geometry.getAttribute(name);
    return `${name}:${a.itemSize}:${a.normalized ? 1 : 0}:${a.array.constructor.name}`;
  });
  return `${parts.join(',')}|${geometry.index ? 'I' : 'N'}`;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const normalized: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    const geometry = part.index ? part.toNonIndexed() : part;
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    if (!geometry.attributes.uv) {
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2));
    }
    normalized.push(geometry);
  }
  const merged = mergeGeometries(normalized, false);
  for (const geometry of normalized) geometry.dispose();
  const normalizedSet = new Set(normalized);
  for (const part of parts) {
    if (!normalizedSet.has(part)) part.dispose();
  }
  return merged;
}

/**
 * Spatial building batcher.
 * - Intact chunks are packed into global BatchedMesh objects: one draw call per
 *   material, with per-chunk frustum culling and occlusion visibility toggles.
 * - Any building damage detaches its chunk back to the classic per-chunk mesh
 *   path so destruction can rebuild only that chunk.
 */
export function createCityChunker(
  root: THREE.Group,
  buildings: DestructibleBuilding[],
  onDirty: () => void,
): {
  activateBuildingDetail: (id: string) => void;
  updateVisibility: (frustum: THREE.Frustum | null | undefined, occlusion: OcclusionField | null) => void;
} {
  const chunks = new Map<string, ChunkRecord>();
  const buildingChunks = new Map<string, ChunkRecord>();
  const rootInverse = root.matrixWorld.clone().invert();
  const boundMin = new THREE.Vector3();
  const boundMax = new THREE.Vector3();

  const rebuildChunk = (chunk: ChunkRecord) => {
    for (const geometry of chunk.geometries) geometry.dispose();
    chunk.geometries.length = 0;
    chunk.group.clear();
    chunk.bounds.makeEmpty();
    for (const b of chunk.buildings) {
      const baseY = b.baseY ?? 0;
      boundMin.set(b.x - b.w / 2, baseY, b.z - b.d / 2);
      boundMax.set(b.x + b.w / 2, baseY + b.h, b.z + b.d / 2);
      chunk.bounds.expandByPoint(boundMin);
      chunk.bounds.expandByPoint(boundMax);
    }
    const buckets = new Map<string, MaterialBucket>();

    for (const building of chunk.buildings) {
      building.group.updateWorldMatrix(true, true);
      const visit = (obj: THREE.Object3D) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          const geometry = mesh.geometry;
          const material = mesh.material;
          if (
            !Array.isArray(material) &&
            !(mesh instanceof THREE.InstancedMesh) &&
            !(mesh as THREE.SkinnedMesh).isSkinnedMesh &&
            mesh.visible &&
            mesh.renderOrder === 0 &&
            geometry.attributes.position &&
            geometry.drawRange.count === Infinity &&
            Object.keys(geometry.morphAttributes).length === 0
          ) {
            const transform = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
            if (transform.determinant() >= 0) {
              const key = `${materialSignature(material)}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${attributeSignature(geometry)}`;
              let bucket = buckets.get(key);
              if (!bucket) {
                bucket = { material, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, parts: [] };
                buckets.set(key, bucket);
              }
              const part = geometry.clone();
              part.applyMatrix4(transform);
              bucket.parts.push(part);
            }
          }
          return;
        }
        for (const child of obj.children) visit(child);
      };
      visit(building.group);
    }

    for (const [key, bucket] of buckets) {
      const merged = mergeParts(bucket.parts);
      if (!merged || !merged.attributes.position || merged.attributes.position.count === 0) {
        merged?.dispose();
        continue;
      }
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.matrixWorldNeedsUpdate = false;
      mesh.name = `chunk_${chunk.key}_material_batch`;
      mesh.userData.batchKey = key;
      chunk.group.add(mesh);
      chunk.geometries.push(merged);
    }
  };

  for (const building of buildings) {
    // The temple supports optional GLB hot-swapping; keep its original hierarchy.
    if (building.id === 'oldtown_mazu_temple') {
      building.chunked = false;
      building.detailRequired = true;
      continue;
    }
    const key = `${Math.floor(building.x / CHUNK_SIZE)},${Math.floor(building.z / CHUNK_SIZE)}`;
    let chunk = chunks.get(key);
    if (!chunk) {
      const group = new THREE.Group();
      group.name = `city_chunk_${key}`;
      group.userData.noStaticBatch = true;
      group.matrixAutoUpdate = false;
      group.matrixWorldNeedsUpdate = false;
      root.add(group);
      chunk = {
        key, group, buildings: new Set(), geometries: [], bounds: new THREE.Box3(),
        batchRefs: [], detached: false, intactVisible: true,
      };
      chunks.set(key, chunk);
    }
    chunk.buildings.add(building);
    buildingChunks.set(building.id, chunk);
    building.chunked = true;
    building.detailRequired = false;
    building.group.visible = false;
  }

  for (const chunk of chunks.values()) rebuildChunk(chunk);

  // ---- Pack intact chunks into per-material BatchedMesh draw calls --------
  {
    interface BatchItem {
      chunk: ChunkRecord;
      mesh: THREE.Mesh;
    }
    interface BatchGroup {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      items: BatchItem[];
      vertexCount: number;
      indexCount: number;
      hasIndex: boolean;
    }
    const groups = new Map<string, BatchGroup>();
    for (const chunk of chunks.values()) {
      for (const child of [...chunk.group.children]) {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) continue;
        const geometry = mesh.geometry;
        const key = String(mesh.userData.batchKey ?? materialSignature(mesh.material as THREE.Material));
        let group = groups.get(key);
        if (!group) {
          group = {
            material: mesh.material as THREE.Material,
            castShadow: mesh.castShadow,
            receiveShadow: mesh.receiveShadow,
            items: [],
            vertexCount: 0,
            indexCount: 0,
            hasIndex: Boolean(geometry.index),
          };
          groups.set(key, group);
        }
        group.items.push({ chunk, mesh });
        group.vertexCount += geometry.attributes.position.count;
        if (geometry.index) group.indexCount += geometry.index.count;
      }
    }
    // Split any rare groups that mix indexed and non-indexed geometries.
    const finalGroups: BatchGroup[] = [];
    for (const group of groups.values()) {
      const indexed: BatchItem[] = [];
      const plain: BatchItem[] = [];
      for (const item of group.items) {
        if (item.mesh.geometry.index) indexed.push(item);
        else plain.push(item);
      }
      const make = (items: BatchItem[], hasIndex: boolean) => {
        if (items.length === 0) return;
        let vc = 0, ic = 0;
        for (const it of items) {
          vc += it.mesh.geometry.attributes.position.count;
          if (it.mesh.geometry.index) ic += it.mesh.geometry.index.count;
        }
        finalGroups.push({
          material: group.material, castShadow: group.castShadow, receiveShadow: group.receiveShadow,
          items, vertexCount: vc, indexCount: Math.max(1, ic), hasIndex,
        });
      };
      make(indexed, true);
      make(plain, false);
    }
    const batchRoot = new THREE.Group();
    batchRoot.name = 'city_batched_buildings';
    batchRoot.userData.noStaticBatch = true;
    batchRoot.matrixAutoUpdate = false;
    root.add(batchRoot);
    for (const group of finalGroups) {
      if (group.items.length === 0) continue;
      const batch = new THREE.BatchedMesh(
        group.items.length,
        Math.max(1, group.vertexCount),
        group.hasIndex ? group.indexCount : Math.max(1, group.vertexCount),
        group.material,
      );
      batch.castShadow = group.castShadow;
      batch.receiveShadow = group.receiveShadow;
      batch.name = 'city_building_batch';
      batch.perObjectFrustumCulled = true;
      batch.sortObjects = true;
      batch.frustumCulled = false; // per-object culling happens inside BatchedMesh
      for (const item of group.items) {
        const geo = item.mesh.geometry;
        const geometryId = batch.addGeometry(geo);
        const instanceId = batch.addInstance(geometryId);
        item.chunk.batchRefs.push({ batch, instanceId });
        item.mesh.removeFromParent();
        geo.dispose();
      }
      batchRoot.add(batch);
    }
    for (const chunk of chunks.values()) {
      chunk.group.visible = false;
      chunk.geometries.length = 0;
    }
  }

  const activateBuildingDetail = (id: string) => {
    const building = buildings.find((item) => item.id === id);
    if (!building || building.detailRequired) return;
    building.detailRequired = true;
    building.chunked = false;
    building.group.visible = true;
    const chunk = buildingChunks.get(id);
    if (chunk) {
      if (!chunk.detached) {
        chunk.detached = true;
        for (const ref of chunk.batchRefs) ref.batch.setVisibleAt(ref.instanceId, false);
      }
      chunk.buildings.delete(building);
      rebuildChunk(chunk);
      chunk.group.visible = true;
    }
    onDirty();
  };

  const updateVisibility = (
    frustum: THREE.Frustum | null | undefined,
    occlusion: OcclusionField | null,
  ) => {
    for (const chunk of chunks.values()) {
      let visible = chunk.buildings.size > 0 && !chunk.bounds.isEmpty();
      if (visible && frustum && !frustum.intersectsBox(chunk.bounds)) visible = false;
      if (visible && occlusion) {
        const b = chunk.bounds;
        if (occlusion.isBoxOccluded(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z)) visible = false;
      }
      if (chunk.detached) {
        chunk.group.visible = visible;
      } else if (visible !== chunk.intactVisible) {
        chunk.intactVisible = visible;
        for (const ref of chunk.batchRefs) ref.batch.setVisibleAt(ref.instanceId, visible);
      }
    }
  };

  return { activateBuildingDetail, updateVisibility };
}

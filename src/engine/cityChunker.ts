import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DestructibleBuilding } from './cityBuilder';

interface ChunkRecord {
  key: string;
  group: THREE.Group;
  buildings: Set<DestructibleBuilding>;
  geometries: THREE.BufferGeometry[];
}

interface MaterialBucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  parts: THREE.BufferGeometry[];
}

const CHUNK_SIZE = 384;

function materialSignature(material: THREE.Material): string {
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
 * Minecraft-style spatial re-meshing: intact buildings are baked into a small
 * number of material batches per 128m chunk. Damaging a building evicts it from
 * its chunk and restores the original destruction-ready hierarchy.
 */
export function createCityChunker(
  root: THREE.Group,
  buildings: DestructibleBuilding[],
  onDirty: () => void,
): { activateBuildingDetail: (id: string) => void } {
  const chunks = new Map<string, ChunkRecord>();
  const buildingChunks = new Map<string, ChunkRecord>();
  const rootInverse = root.matrixWorld.clone().invert();

  const rebuildChunk = (chunk: ChunkRecord) => {
    for (const geometry of chunk.geometries) geometry.dispose();
    chunk.geometries.length = 0;
    chunk.group.clear();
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
              const attributeKey = Object.keys(geometry.attributes).sort().join(',');
              const key = `${materialSignature(material)}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${attributeKey}`;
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

    for (const bucket of buckets.values()) {
      const merged = mergeParts(bucket.parts);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.matrixWorldNeedsUpdate = false;
      mesh.name = `chunk_${chunk.key}_material_batch`;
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
      group.matrixAutoUpdate = false;
      group.matrixWorldNeedsUpdate = false;
      root.add(group);
      chunk = { key, group, buildings: new Set(), geometries: [] };
      chunks.set(key, chunk);
    }
    chunk.buildings.add(building);
    buildingChunks.set(building.id, chunk);
    building.chunked = true;
    building.detailRequired = false;
    building.group.visible = false;
  }

  for (const chunk of chunks.values()) rebuildChunk(chunk);

  const activateBuildingDetail = (id: string) => {
    const building = buildings.find((item) => item.id === id);
    if (!building || building.detailRequired) return;
    building.detailRequired = true;
    building.chunked = false;
    building.group.visible = true;
    const chunk = buildingChunks.get(id);
    if (chunk) {
      chunk.buildings.delete(building);
      rebuildChunk(chunk);
    }
    onDirty();
  };

  return { activateBuildingDetail };
}

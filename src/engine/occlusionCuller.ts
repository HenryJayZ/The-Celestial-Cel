import * as THREE from 'three';

/**
 * Conservative CPU HZB-style occlusion field.
 *
 * Every frame a handful of large opaque buildings are rasterized into a tiny
 * screen-space depth grid (96x54). A chunk/instance is only hidden when EVERY
 * grid cell covered by its projected AABB is occluded by a strictly nearer
 * building, so visible geometry is never dropped. Behind-buildings geometry
 * stops being rendered completely, which is huge for Ironport's dense docks.
 */
export interface OcclusionField {
  readonly active: boolean;
  begin(camera: THREE.PerspectiveCamera, near?: number): void;
  addBox(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): void;
  end(): void;
  isBoxOccluded(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): boolean;
  isSphereOccluded(x: number, y: number, z: number, radius: number): boolean;
}

const GW = 96;
const GH = 54;
// 12 triangles of a box (corner index = x | y<<1 | z<<2).
const BOX_TRIS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6],
  [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3],
  [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5],
];

export function createOcclusionField(): OcclusionField {
  const grid = new Float32Array(GW * GH);
  const vp = new THREE.Matrix4();
  const sx = new Float32Array(8);
  const sy = new Float32Array(8);
  const sw = new Float32Array(8);
  let active = false;
  let nearClip = 0.25;

  const projectBox = (
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
  ): number => {
    const e = vp.elements;
    let minW = Infinity;
    let i = 0;
    for (let ix = 0; ix < 2; ix++) {
      const px = ix ? maxX : minX;
      for (let iy = 0; iy < 2; iy++) {
        const py = iy ? maxY : minY;
        for (let iz = 0; iz < 2; iz++, i++) {
          const pz = iz ? maxZ : minZ;
          const cw = e[3] * px + e[7] * py + e[11] * pz + e[15];
          sw[i] = cw;
          if (cw < minW) minW = cw;
          const inv = cw > 1e-5 ? 1 / cw : 0;
          const cx = e[0] * px + e[4] * py + e[8] * pz + e[12];
          const cy = e[1] * px + e[5] * py + e[9] * pz + e[13];
          sx[i] = (cx * inv * 0.5 + 0.5) * GW;
          sy[i] = (0.5 - cy * inv * 0.5) * GH;
        }
      }
    }
    return minW;
  };

  const rasterTri = (i0: number, i1: number, i2: number) => {
    const x0 = sx[i0], y0 = sy[i0], w0 = sw[i0];
    const x1 = sx[i1], y1 = sy[i1], w1 = sw[i1];
    const x2 = sx[i2], y2 = sy[i2], w2 = sw[i2];
    const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(denom) < 1e-7) return;
    const minPX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxPX = Math.min(GW - 1, Math.ceil(Math.max(x0, x1, x2)) - 1);
    const minPY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxPY = Math.min(GH - 1, Math.ceil(Math.max(y0, y1, y2)) - 1);
    if (maxPX < minPX || maxPY < minPY) return;
    const invW0 = 1 / w0, invW1 = 1 / w1, invW2 = 1 / w2;
    for (let py = minPY; py <= maxPY; py++) {
      const cy = py + 0.5;
      const row = py * GW;
      for (let px = minPX; px <= maxPX; px++) {
        const cx = px + 0.5;
        const a = ((y1 - y2) * (cx - x2) + (x2 - x1) * (cy - y2)) / denom;
        const b = ((y2 - y0) * (cx - x2) + (x0 - x2) * (cy - y2)) / denom;
        const c = 1 - a - b;
        if (a < -0.0005 || b < -0.0005 || c < -0.0005) continue;
        const invW = a * invW0 + b * invW1 + c * invW2;
        if (invW <= 0) continue;
        const depth = 1 / invW;
        const idx = row + px;
        if (depth < grid[idx]) grid[idx] = depth;
      }
    }
  };

  const field: OcclusionField = {
    get active() {
      return active;
    },
    begin(camera: THREE.PerspectiveCamera, near?: number) {
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      nearClip = near ?? camera.near * 1.05;
      grid.fill(Infinity);
      active = true;
    },
    addBox(minX, minY, minZ, maxX, maxY, maxZ) {
      if (!active) return;
      const minW = projectBox(minX, minY, minZ, maxX, maxY, maxZ);
      if (minW <= nearClip) return;
      for (let t = 0; t < BOX_TRIS.length; t++) {
        const tri = BOX_TRIS[t];
        rasterTri(tri[0], tri[1], tri[2]);
      }
    },
    end() {
      // Grid stays valid until the next begin(); active indicates availability.
    },
    isBoxOccluded(minX, minY, minZ, maxX, maxY, maxZ) {
      if (!active) return false;
      const minW = projectBox(minX, minY, minZ, maxX, maxY, maxZ);
      if (minW <= nearClip) return false;
      let minX2 = Infinity, maxX2 = -Infinity, minY2 = Infinity, maxY2 = -Infinity;
      for (let i = 0; i < 8; i++) {
        const x = sx[i], y = sy[i];
        if (x < minX2) minX2 = x;
        if (x > maxX2) maxX2 = x;
        if (y < minY2) minY2 = y;
        if (y > maxY2) maxY2 = y;
      }
      const ix0 = Math.max(0, Math.floor(minX2));
      const ix1 = Math.min(GW - 1, Math.ceil(maxX2) - 1);
      const iy0 = Math.max(0, Math.floor(minY2));
      const iy1 = Math.min(GH - 1, Math.ceil(maxY2) - 1);
      if (ix1 < ix0 || iy1 < iy0) return false;
      // Strictly nearer requirement + bias: never hides a front surface or a
      // surface whose depth is close to the occluder.
      const threshold = minW - Math.max(1.5, minW * 0.02);
      for (let py = iy0; py <= iy1; py++) {
        const row = py * GW;
        for (let px = ix0; px <= ix1; px++) {
          if (grid[row + px] >= threshold) return false;
        }
      }
      return true;
    },
    isSphereOccluded(x, y, z, radius) {
      return field.isBoxOccluded(x - radius, y - radius, z - radius, x + radius, y + radius, z + radius);
    },
  };
  return field;
}

export interface AABB {
  id: string;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  tag: 'building' | 'bridge' | 'prop' | 'floor' | 'glass' | 'wall';
  buildingId?: string;
  destructible?: boolean;
}

export interface RayHit {
  box: AABB;
  t: number; // 0..1 fraction along segment
  hitX: number;
  hitY: number;
  hitZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
}

export interface SweepResult {
  hit: boolean;
  t: number;
  posX: number;
  posY: number;
  posZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  box: AABB | null;
}

/**
 * SpatialHashGrid provides O(1) cell lookup for static world geometry,
 * raycasts (laser eyes, web-swinging, camera wall pull-in), and swept
 * Minkowski AABB collision so high-speed flight/swinging never tunnels walls.
 */
export class SpatialHashGrid {
  private readonly cellSize: number;
  private readonly cells = new Map<string, AABB[]>();
  private readonly boxes = new Map<string, AABB>();
  private queryStamp = 0;
  private readonly seenSet = new Set<string>();

  constructor(cellSize = 24) {
    this.cellSize = cellSize;
  }

  private cellCoord(v: number): number {
    return Math.floor(v / this.cellSize);
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  insert(box: AABB): void {
    this.boxes.set(box.id, box);
    const minCx = this.cellCoord(box.minX);
    const maxCx = this.cellCoord(box.maxX);
    const minCz = this.cellCoord(box.minZ);
    const maxCz = this.cellCoord(box.maxZ);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = this.key(cx, cz);
        let bucket = this.cells.get(k);
        if (!bucket) {
          bucket = [];
          this.cells.set(k, bucket);
        }
        bucket.push(box);
      }
    }
  }

  removeById(id: string): void {
    const box = this.boxes.get(id);
    if (!box) return;
    this.boxes.delete(id);
    const minCx = this.cellCoord(box.minX);
    const maxCx = this.cellCoord(box.maxX);
    const minCz = this.cellCoord(box.minZ);
    const maxCz = this.cellCoord(box.maxZ);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = this.key(cx, cz);
        const bucket = this.cells.get(k);
        if (!bucket) continue;
        const idx = bucket.indexOf(box);
        if (idx !== -1) bucket.splice(idx, 1);
      }
    }
  }

  removeByBuildingId(buildingId: string): void {
    const toRemove: string[] = [];
    for (const [id, b] of this.boxes) {
      if (b.buildingId === buildingId) toRemove.push(id);
    }
    for (const id of toRemove) this.removeById(id);
  }

  queryAABB(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, out: AABB[] = []): AABB[] {
    out.length = 0;
    this.seenSet.clear();
    const minCx = this.cellCoord(minX);
    const maxCx = this.cellCoord(maxX);
    const minCz = this.cellCoord(minZ);
    const maxCz = this.cellCoord(maxZ);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(this.key(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (this.seenSet.has(b.id)) continue;
          if (
            b.maxX >= minX && b.minX <= maxX &&
            b.maxY >= minY && b.minY <= maxY &&
            b.maxZ >= minZ && b.minZ <= maxZ
          ) {
            this.seenSet.add(b.id);
            out.push(b);
          }
        }
      }
    }
    return out;
  }

  /**
   * Slab raycast against expanded or exact AABBs along segment A -> B.
   */
  raycastSegment(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    padX = 0, padY = 0, padZ = 0,
    ignoreTag?: AABB['tag'],
  ): RayHit | null {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;

    const minX = Math.min(ax, bx) - padX - 0.1;
    const maxX = Math.max(ax, bx) + padX + 0.1;
    const minY = Math.min(ay, by) - padY - 0.1;
    const maxY = Math.max(ay, by) + padY + 0.1;
    const minZ = Math.min(az, bz) - padZ - 0.1;
    const maxZ = Math.max(az, bz) + padZ + 0.1;

    const candidates = this.queryAABB(minX, minY, minZ, maxX, maxY, maxZ);
    let bestT = 1.00001;
    let bestHit: RayHit | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const box = candidates[i];
      if (ignoreTag && box.tag === ignoreTag) continue;

      const bMinX = box.minX - padX;
      const bMaxX = box.maxX + padX;
      const bMinY = box.minY - padY;
      const bMaxY = box.maxY + padY;
      const bMinZ = box.minZ - padZ;
      const bMaxZ = box.maxZ + padZ;

      let tMin = 0;
      let tMax = 1;
      let nx = 0;
      let ny = 0;
      let nz = 0;

      // X slab
      if (Math.abs(dx) < 1e-8) {
        if (ax < bMinX || ax > bMaxX) continue;
      } else {
        const inv = 1 / dx;
        let t1 = (bMinX - ax) * inv;
        let t2 = (bMaxX - ax) * inv;
        let s = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          s = 1;
        }
        if (t1 > tMin) {
          tMin = t1;
          nx = s;
          ny = 0;
          nz = 0;
        }
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      // Y slab
      if (Math.abs(dy) < 1e-8) {
        if (ay < bMinY || ay > bMaxY) continue;
      } else {
        const inv = 1 / dy;
        let t1 = (bMinY - ay) * inv;
        let t2 = (bMaxY - ay) * inv;
        let s = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          s = 1;
        }
        if (t1 > tMin) {
          tMin = t1;
          nx = 0;
          ny = s;
          nz = 0;
        }
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      // Z slab
      if (Math.abs(dz) < 1e-8) {
        if (az < bMinZ || az > bMaxZ) continue;
      } else {
        const inv = 1 / dz;
        let t1 = (bMinZ - az) * inv;
        let t2 = (bMaxZ - az) * inv;
        let s = -1;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
          s = 1;
        }
        if (t1 > tMin) {
          tMin = t1;
          nx = 0;
          ny = 0;
          nz = s;
        }
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (tMin >= 0 && tMin < bestT) {
        bestT = tMin;
        bestHit = {
          box,
          t: tMin,
          hitX: ax + dx * tMin,
          hitY: ay + dy * tMin,
          hitZ: az + dz * tMin,
          normalX: nx,
          normalY: ny,
          normalZ: nz,
        };
      }
    }

    this.queryStamp++;
    return bestHit;
  }

  /**
   * Sweeps a player capsule-approximated AABB (center at feet + halfH) from start to end.
   */
  sweepHero(
    startX: number, startFeetY: number, startZ: number,
    deltaX: number, deltaY: number, deltaZ: number,
    radius = 0.48,
    height = 1.82,
  ): SweepResult {
    const halfH = height * 0.5;
    const cy0 = startFeetY + halfH;
    const hit = this.raycastSegment(
      startX, cy0, startZ,
      startX + deltaX, cy0 + deltaY, startZ + deltaZ,
      radius, halfH, radius,
    );
    if (!hit) {
      return {
        hit: false,
        t: 1,
        posX: startX + deltaX,
        posY: startFeetY + deltaY,
        posZ: startZ + deltaZ,
        normalX: 0,
        normalY: 0,
        normalZ: 0,
        box: null,
      };
    }
    const safeT = Math.max(0, hit.t - 0.002);
    return {
      hit: true,
      t: safeT,
      posX: startX + deltaX * safeT + hit.normalX * 0.004,
      posY: startFeetY + deltaY * safeT + hit.normalY * 0.004,
      posZ: startZ + deltaZ * safeT + hit.normalZ * 0.004,
      normalX: hit.normalX,
      normalY: hit.normalY,
      normalZ: hit.normalZ,
      box: hit.box,
    };
  }

  getAllBoxes(): AABB[] {
    return Array.from(this.boxes.values());
  }

  get size(): number {
    return this.boxes.size;
  }
}

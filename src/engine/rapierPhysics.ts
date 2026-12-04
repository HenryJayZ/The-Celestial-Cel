import RAPIER from '@dimforge/rapier3d-compat';
import { AABB, SpatialHashGrid } from '../game/spatialGrid';
import { getRoadSurface, OCEAN_SURFACE_Y } from '../game/worldMath';

export interface CharacterMoveResult {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
  hitWall: boolean;
  wallNormalX: number;
  wallNormalZ: number;
  hitBuildingId: string | null;
}

/**
 * Rust-compiled WebAssembly (Rapier3D) 3D physics world & KinematicCharacterController.
 * Provides rock-solid continuous swept collision, automatic curb/step climbing,
 * wall sliding, zero rooftop jitter, and zero tunneling!
 */
export class RapierPhysicsWorld {
  private world: RAPIER.World | null = null;
  private controller: RAPIER.KinematicCharacterController | null = null;
  private heroBody: RAPIER.RigidBody | null = null;
  private heroCollider: RAPIER.Collider | null = null;
  private colliderMeta = new Map<number, { id: string; buildingId?: string }>();
  private buildingColliders = new Map<string, RAPIER.Collider[]>();
  private pendingBoxes: AABB[] = [];
  private ready = false;
  private initStarted = false;
  private readonly fallbackGrid: SpatialHashGrid;

  public readonly heroRadius = 0.42;
  public readonly heroHalfHeight = 0.52; // Total capsule height = 2*0.52 + 2*0.42 = 1.88m

  constructor(fallbackGrid: SpatialHashGrid) {
    this.fallbackGrid = fallbackGrid;
  }

  public get isWasmReady(): boolean {
    return this.ready;
  }

  public async init(initialBoxes: AABB[]): Promise<void> {
    if (this.initStarted) return;
    this.initStarted = true;
    this.pendingBoxes = initialBoxes.slice();
    try {
      await RAPIER.init();
      const world = new RAPIER.World({ x: 0, y: -24.5, z: 0 });

      // Configure Rust/WASM KinematicCharacterController for silky smooth parkour & street traversal
      const ctrl = world.createCharacterController(0.03);
      ctrl.setUp({ x: 0, y: 1, z: 0 });
      ctrl.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
      ctrl.setMinSlopeSlideAngle((58 * Math.PI) / 180);
      ctrl.enableAutostep(0.55, 0.28, true);
      ctrl.enableSnapToGround(0.32);
      ctrl.setSlideEnabled(true);

      const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 1.0, 84);
      const heroBody = world.createRigidBody(bodyDesc);
      const colDesc = RAPIER.ColliderDesc.capsule(this.heroHalfHeight, this.heroRadius);
      const heroCollider = world.createCollider(colDesc, heroBody);

      this.world = world;
      this.controller = ctrl;
      this.heroBody = heroBody;
      this.heroCollider = heroCollider;

      for (const box of this.pendingBoxes) {
        this.insertStaticBox(box);
      }
      this.pendingBoxes.length = 0;
      world.step();
      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  public insertStaticBox(box: AABB): void {
    if (!this.world) {
      this.pendingBoxes.push(box);
      return;
    }
    const hx = Math.max(0.05, (box.maxX - box.minX) * 0.5);
    const hy = Math.max(0.05, (box.maxY - box.minY) * 0.5);
    const hz = Math.max(0.05, (box.maxZ - box.minZ) * 0.5);
    const cx = (box.minX + box.maxX) * 0.5;
    const cy = (box.minY + box.maxY) * 0.5;
    const cz = (box.minZ + box.maxZ) * 0.5;

    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz);
    const col = this.world.createCollider(desc);
    this.colliderMeta.set(col.handle, { id: box.id, buildingId: box.buildingId });
    if (box.buildingId) {
      let arr = this.buildingColliders.get(box.buildingId);
      if (!arr) {
        arr = [];
        this.buildingColliders.set(box.buildingId, arr);
      }
      arr.push(col);
    }
  }

  public removeBuilding(buildingId: string): void {
    this.fallbackGrid.removeByBuildingId(buildingId);
    if (!this.world) return;
    const cols = this.buildingColliders.get(buildingId);
    if (!cols) return;
    for (const c of cols) {
      this.colliderMeta.delete(c.handle);
      this.world.removeCollider(c, false);
    }
    this.buildingColliders.delete(buildingId);
  }

  /**
   * Moves the character capsule from feet position (x, y, z) by (dx, dy, dz)
   * using Rapier3D Rust/WASM KinematicCharacterController + exact bridge road surface.
   */
  public moveCharacter(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
  ): CharacterMoveResult {
    const centerOffset = this.heroHalfHeight + this.heroRadius;

    if (this.ready && this.world && this.controller && this.heroBody && this.heroCollider) {
      this.heroBody.setTranslation({ x, y: y + centerOffset, z }, true);
      this.world.propagateModifiedBodyPositionsToColliders();

      this.controller.computeColliderMovement(this.heroCollider, { x: dx, y: dy, z: dz });
      const mv = this.controller.computedMovement();
      let nx = x + mv.x;
      let ny = y + mv.y;
      let nz = z + mv.z;

      let grounded = this.controller.computedGrounded();
      let hitWall = false;
      let wallNormalX = 0;
      let wallNormalZ = 0;
      let hitBuildingId: string | null = null;

      const numCols = this.controller.numComputedCollisions();
      for (let i = 0; i < numCols; i++) {
        const c = this.controller.computedCollision(i);
        if (!c) continue;
        const n = c.normal1;
        if (Math.abs(n.y) < 0.45) {
          hitWall = true;
          wallNormalX = n.x;
          wallNormalZ = n.z;
          if (c.collider) {
            const meta = this.colliderMeta.get(c.collider.handle);
            if (meta?.buildingId) hitBuildingId = meta.buildingId;
          }
        } else if (n.y > 0.65 && dy <= 0.05) {
          grounded = true;
        }
      }

      // Ground & seamless cosine bridge deck check
      const surf = getRoadSurface(nx, nz);
      const minFloorY = surf.onLand ? surf.y : OCEAN_SURFACE_Y + 0.35;
      if (ny <= minFloorY + 0.02 && dy <= 0.08) {
        ny = minFloorY;
        if (surf.onLand) grounded = true;
      }

      this.heroBody.setTranslation({ x: nx, y: ny + centerOffset, z: nz }, true);
      return { x: nx, y: ny, z: nz, grounded, hitWall, wallNormalX, wallNormalZ, hitBuildingId };
    }

    // Brief instant-boot fallback while WASM finishes compiling (~20ms)
    const sweep = this.fallbackGrid.sweepHero(x, y, z, dx, dy, dz, this.heroRadius, centerOffset * 2);
    let nx = sweep.posX;
    let ny = sweep.posY;
    let nz = sweep.posZ;
    let grounded = sweep.hit && sweep.normalY > 0.65;
    const hitWall = sweep.hit && Math.abs(sweep.normalY) < 0.45;
    const surf = getRoadSurface(nx, nz);
    const minFloorY = surf.onLand ? surf.y : OCEAN_SURFACE_Y + 0.35;
    if (ny <= minFloorY + 0.02 && dy <= 0.08) {
      ny = minFloorY;
      if (surf.onLand) grounded = true;
    }
    return {
      x: nx,
      y: ny,
      z: nz,
      grounded,
      hitWall,
      wallNormalX: hitWall ? sweep.normalX : 0,
      wallNormalZ: hitWall ? sweep.normalZ : 0,
      hitBuildingId: sweep.box?.buildingId ?? null,
    };
  }

  public dispose(): void {
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this.controller = null;
    this.heroBody = null;
    this.heroCollider = null;
    this.ready = false;
  }
}

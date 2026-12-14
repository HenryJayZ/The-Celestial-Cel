/**
 * Deterministic PVP movement, hit maths and damage validation shared by the
 * browser prediction loop and the authoritative Node server.
 *
 * The arena is a flat circular platform, so the same integrator can run on the
 * client (60 Hz prediction) and server (30 Hz authority) without collision
 * divergence. Everything clamps hostile input and NaN.
 */

import {
  BTN,
  LAN_ARENA_RADIUS,
  NetInput,
  normalizeAngle,
  PlayerSnapshot,
  RoomConfig,
} from './protocol';

export interface MoveState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  flying: boolean;
  grounded: boolean;
  beamCharge: number;
  beamActive: boolean;
  beamCooldown: number;
  parryTimer: number;
  jumpWasHeld: boolean;
  parryWasHeld: boolean;
}

export interface MoveCommand {
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  buttons: number;
}

export const PVP_TUNING = {
  walkSpeed: 20,
  sprintSpeed: 29,
  flySpeed: 30,
  flyVertical: 15,
  gravity: 42,
  jumpSpeed: 15,
  groundAccel: 85,
  airAccel: 30,
  flyAccel: 24,
  groundFriction: 11,
  airFriction: 1.6,
  maxY: 40,
  bodyRadius: 0.9,
  bodyBottom: 0.2,
  bodyTop: 2.2,
  eyeHeight: 1.5,
  spawnRadius: 30,
  laserRange: 95,
  beamRange: 140,
  laserDps: 34,
  beamDps: 92,
  meleeDamage: 32,
  meleeRange: 3.6,
  meleeCooldownMs: 480,
  smashDamage: 54,
  smashRadius: 5.4,
  smashCooldownMs: 6000,
  dodgeCooldownMs: 1150,
  parryWindowSec: 0.42,
  parryDamageMult: 0.2,
  parryReflect: 18,
  spawnProtectMs: 2200,
  respawnMs: 3000,
  regenDelayMs: 6000,
  regenPerSec: 9,
  maxHp: 100,
} as const;

export function createMoveState(partial: Partial<MoveState> = {}): MoveState {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    flying: false,
    grounded: true,
    beamCharge: 0,
    beamActive: false,
    beamCooldown: 0,
    parryTimer: 0,
    jumpWasHeld: false,
    parryWasHeld: false,
    ...partial,
  };
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function resetMoveState(state: MoveState, x: number, y: number, z: number, yaw: number): void {
  state.x = x;
  state.y = y;
  state.z = z;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.yaw = normalizeAngle(yaw);
  state.pitch = 0;
  state.flying = false;
  state.grounded = y <= 0.001;
  state.beamCharge = 0;
  state.beamActive = false;
  state.beamCooldown = 0;
  state.parryTimer = 0;
  state.jumpWasHeld = false;
  state.parryWasHeld = false;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Slots 0..7 arranged around the arena, facing the centre. */
export function getSpawnPoint(slot: number): SpawnPoint {
  const angle = (Math.max(0, Math.floor(slot)) % 8) * (Math.PI / 4);
  return {
    x: Math.sin(angle) * PVP_TUNING.spawnRadius,
    y: 0.06,
    z: -Math.cos(angle) * PVP_TUNING.spawnRadius,
    yaw: normalizeAngle(angle + Math.PI),
  };
}

/** Clamp a decoded/hostile input into the legal command envelope. */
export function sanitizeCommand(input: Partial<MoveCommand> | null | undefined): MoveCommand {
  const moveX = clamp(Number(input?.moveX), -1, 1);
  const moveY = clamp(Number(input?.moveY), -1, 1);
  const len = Math.hypot(moveX, moveY);
  const scale = len > 1 ? 1 / len : 1;
  return {
    moveX: moveX * scale,
    moveY: moveY * scale,
    yaw: normalizeAngle(Number(input?.yaw)),
    pitch: clamp(Number(input?.pitch), -1.3, 1.3),
    buttons: Math.max(0, Math.min(0xff, Math.round(Number(input?.buttons) || 0))),
  };
}

export function sanitizeNetInput(input: NetInput): NetInput {
  const cmd = sanitizeCommand(input);
  return {
    seq: input.seq >>> 0,
    ...cmd,
    px: clamp(input.px, -LAN_ARENA_RADIUS * 2, LAN_ARENA_RADIUS * 2),
    py: clamp(input.py, -5, 80),
    pz: clamp(input.pz, -LAN_ARENA_RADIUS * 2, LAN_ARENA_RADIUS * 2),
  };
}

/**
 * Advance a player by `dt`. Deterministic given identical state + command.
 * Look angles are client-owned; everything positional is integrated here.
 */
export function stepMovement(state: MoveState, command: MoveCommand, dt: number): void {
  const step = clamp(dt, 0, 0.1);
  if (step <= 0) return;
  const cmd = sanitizeCommand(command);

  state.yaw = cmd.yaw;
  state.pitch = cmd.pitch;

  const jumpHeld = (cmd.buttons & BTN.jump) !== 0;
  const crouchHeld = (cmd.buttons & BTN.crouch) !== 0;
  const sprintHeld = (cmd.buttons & BTN.sprint) !== 0;
  const parryHeld = (cmd.buttons & BTN.parry) !== 0;
  const flyRequested = (cmd.buttons & BTN.flying) !== 0;

  // Flight is a state flag owned by the client and clamped by the server.
  state.flying = flyRequested && state.y > 0.12;

  if (parryHeld && !state.parryWasHeld) state.parryTimer = PVP_TUNING.parryWindowSec;
  state.parryWasHeld = parryHeld;
  state.parryTimer = Math.max(0, state.parryTimer - step);

  if (state.flying && !jumpHeld) {
    // Leaving the ground with no upward intent is fine; flight remains active.
    state.grounded = false;
  }

  const speed = state.flying
    ? PVP_TUNING.flySpeed * (sprintHeld ? 1.28 : 1)
    : sprintHeld
      ? PVP_TUNING.sprintSpeed
      : PVP_TUNING.walkSpeed;
  const parrySlow = state.parryTimer > 0 ? 0.45 : 1;
  const sin = Math.sin(state.yaw);
  const cos = Math.cos(state.yaw);
  const wishX = (-sin * cmd.moveY + cos * cmd.moveX) * speed * parrySlow;
  const wishZ = (-cos * cmd.moveY - sin * cmd.moveX) * speed * parrySlow;
  const hasInput = Math.hypot(cmd.moveX, cmd.moveY) > 0.04;

  const accel = state.flying
    ? PVP_TUNING.flyAccel
    : state.grounded
      ? PVP_TUNING.groundAccel
      : PVP_TUNING.airAccel;
  const blend = Math.min(1, accel * step);
  state.vx += (wishX - state.vx) * blend;
  state.vz += (wishZ - state.vz) * blend;

  if (!hasInput && !state.flying) {
    const friction = state.grounded ? PVP_TUNING.groundFriction : PVP_TUNING.airFriction;
    const damp = Math.max(0, 1 - friction * step);
    state.vx *= damp;
    state.vz *= damp;
    if (Math.abs(state.vx) < 0.02) state.vx = 0;
    if (Math.abs(state.vz) < 0.02) state.vz = 0;
  }

  if (state.flying) {
    const wishVy = jumpHeld ? PVP_TUNING.flyVertical : crouchHeld ? -PVP_TUNING.flyVertical : 0;
    state.vy += (wishVy - state.vy) * Math.min(1, PVP_TUNING.flyAccel * step);
    state.grounded = false;
  } else {
    if (jumpHeld && !state.jumpWasHeld && state.grounded) {
      state.vy = PVP_TUNING.jumpSpeed;
      state.grounded = false;
    }
    state.vy -= PVP_TUNING.gravity * step;
  }
  state.jumpWasHeld = jumpHeld;

  state.x += state.vx * step;
  state.y += state.vy * step;
  state.z += state.vz * step;

  // Flat platform: y=0 is the floor.
  if (state.y <= 0) {
    state.y = 0;
    if (state.vy < 0) state.vy = 0;
    state.grounded = true;
    if (state.flying && !jumpHeld) state.flying = false;
  }
  if (state.y > PVP_TUNING.maxY) {
    state.y = PVP_TUNING.maxY;
    if (state.vy > 0) state.vy = 0;
  }

  // Circular arena boundary: slide along the rim instead of leaving the map.
  const horiz = Math.hypot(state.x, state.z);
  if (horiz > LAN_ARENA_RADIUS - 1.2) {
    const nx = state.x / horiz;
    const nz = state.z / horiz;
    state.x = nx * (LAN_ARENA_RADIUS - 1.2);
    state.z = nz * (LAN_ARENA_RADIUS - 1.2);
    const radial = state.vx * nx + state.vz * nz;
    if (radial > 0) {
      state.vx -= radial * nx;
      state.vz -= radial * nz;
    }
  }

  const beamHeld = (cmd.buttons & BTN.beam) !== 0;
  stepBeam(state, beamHeld, step);
}

function stepBeam(state: MoveState, beamHeld: boolean, step: number): void {
  state.beamCooldown = Math.max(0, state.beamCooldown - step);
  if (beamHeld && state.beamCooldown <= 0 && state.beamCharge < 1) {
    state.beamCharge = Math.min(1, state.beamCharge + step / 1.15);
    state.beamActive = false;
    return;
  }
  if (beamHeld && state.beamCharge >= 1 && state.beamCooldown <= 0) {
    state.beamActive = true;
    state.beamCharge = Math.max(0, state.beamCharge - step / 1.35);
    if (state.beamCharge <= 0) {
      state.beamActive = false;
      state.beamCooldown = 9;
    }
    return;
  }
  state.beamActive = false;
  if (!beamHeld && state.beamCharge > 0) {
    state.beamCooldown = Math.max(state.beamCooldown, state.beamCharge > 0.95 ? 9 : 0);
    state.beamCharge = Math.max(0, state.beamCharge - step * 0.75);
  }
}

// ---------------------------------------------------------------------------
// Hits
// ---------------------------------------------------------------------------

export interface Hurtbox {
  id: number;
  team: number;
  x: number;
  y: number;
  z: number;
  alive: boolean;
  spawnProtected: boolean;
}

export interface RayHit {
  id: number;
  distance: number;
  pointX: number;
  pointY: number;
  pointZ: number;
}

/**
 * Ray versus vertical capsule (cylinder with rounded caps approximated by a
 * vertical cylinder). Returns the nearest non-negative hit distance.
 */
export function rayCapsuleHit(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  tx: number,
  ty: number,
  tz: number,
  radius: number,
  height: number,
  maxDist: number,
): number | null {
  const rx = ox - tx;
  const rz = oz - tz;
  const a = dx * dx + dz * dz;
  const b = 2 * (dx * rx + dz * rz);
  const c = rx * rx + rz * rz - radius * radius;
  let best: number | null = null;

  if (a > 1e-8) {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      const t1 = (-b - root) / (2 * a);
      const t2 = (-b + root) / (2 * a);
      for (const t of [t1, t2]) {
        if (t < 0 || t > maxDist) continue;
        const y = oy + dy * t;
        if (y >= ty + 0.15 && y <= ty + height) {
          if (best === null || t < best) best = t;
        }
      }
    }
  }

  // Origin inside the cylinder horizontally: still allow a hit at zero range.
  if (c <= 0 && oy >= ty + 0.15 && oy <= ty + height && (best === null || 0 < best)) {
    best = 0;
  }
  return best;
}

export interface ShooterPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  team: number;
  id: number;
}

export function aimDirection(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const cosP = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cosP, y: Math.sin(pitch), z: -Math.cos(yaw) * cosP };
}

export function resolveRayHits(
  shooter: ShooterPose,
  targets: Hurtbox[],
  range: number,
  teams: boolean,
): RayHit[] {
  const dir = aimDirection(shooter.yaw, shooter.pitch);
  const ox = shooter.x;
  const oy = shooter.y + PVP_TUNING.eyeHeight;
  const oz = shooter.z;
  const hits: RayHit[] = [];
  for (const target of targets) {
    if (!target.alive || target.id === shooter.id) continue;
    if (teams && target.team === shooter.team) continue;
    const dist = rayCapsuleHit(
      ox,
      oy,
      oz,
      dir.x,
      dir.y,
      dir.z,
      target.x,
      target.y,
      target.z,
      PVP_TUNING.bodyRadius,
      PVP_TUNING.bodyTop,
      range,
    );
    if (dist !== null) {
      hits.push({
        id: target.id,
        distance: dist,
        pointX: ox + dir.x * dist,
        pointY: oy + dir.y * dist,
        pointZ: oz + dir.z * dist,
      });
    }
  }
  hits.sort((a, b) => a.distance - b.distance);
  return hits;
}

export function isFriendly(teamA: number, teamB: number, config: RoomConfig): boolean {
  return config.teams && teamA === teamB;
}

export function distanceXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

/** Attacker must be facing the target for a melee/smash confirmation. */
export function isInMeleeArc(ax: number, az: number, yaw: number, tx: number, tz: number, maxRange: number): boolean {
  const dx = tx - ax;
  const dz = tz - az;
  const dist = Math.hypot(dx, dz);
  if (dist > maxRange) return false;
  if (dist < 0.001) return true;
  const facingX = -Math.sin(yaw);
  const facingZ = -Math.cos(yaw);
  const dot = (dx / dist) * facingX + (dz / dist) * facingZ;
  return dot > 0.1;
}

// ---------------------------------------------------------------------------
// Damage validation / anti-cheat ledger
// ---------------------------------------------------------------------------

export interface PlayerSnapshotLike extends PlayerSnapshot {
  spawnProtectUntil: number;
  alive: boolean;
}

/**
 * Sliding-window damage budget per (attacker -> target -> weapon). The server
 * uses this even though damage is generated server-side so that a malformed or
 * replayed action cannot exceed the intended DPS.
 */
export class DamageLedger {
  private buckets = new Map<string, { windowStart: number; amount: number }>();

  constructor(
    private readonly budgets: Record<string, number> = { laser: 42, beam: 102, melee: 40, smash: 64, parry: 24 },
    private readonly windowMs = 1000,
  ) {}

  validate(attackerId: number, targetId: number, weapon: string, rawAmount: number, nowMs: number): number {
    const amount = Number.isFinite(rawAmount) ? Math.max(0, rawAmount) : 0;
    const budget = this.budgets[weapon] ?? 40;
    if (amount <= 0) return 0;
    const key = `${attackerId}:${targetId}:${weapon}`;
    const bucket = this.buckets.get(key);
    if (!bucket || nowMs - bucket.windowStart >= this.windowMs) {
      this.buckets.set(key, { windowStart: nowMs, amount: Math.min(amount, budget) });
      return Math.min(amount, budget);
    }
    const allowed = Math.max(0, budget - bucket.amount);
    const accepted = Math.min(amount, allowed);
    bucket.amount += accepted;
    return accepted;
  }

  reset(): void {
    this.buckets.clear();
  }
}

export interface DamageRequest {
  attackerId: number;
  attackerTeam: number;
  target: Hurtbox & { hp: number; maxHp: number };
  weapon: string;
  amount: number;
  nowMs: number;
  config: RoomConfig;
  now: number;
}

export interface DamageResult {
  accepted: boolean;
  amount: number;
  reason: 'ok' | 'friendly' | 'dead' | 'spawn_protect' | 'invalid' | 'budget';
  killed: boolean;
}

export function validateDamage(request: DamageRequest, ledger: DamageLedger): DamageResult {
  const { target, weapon, amount, config } = request;
  if (!target.alive) return { accepted: false, amount: 0, reason: 'dead', killed: false };
  if (config.teams && request.attackerTeam === target.team) {
    return { accepted: false, amount: 0, reason: 'friendly', killed: false };
  }
  if (target.spawnProtected) {
    return { accepted: false, amount: 0, reason: 'spawn_protect', killed: false };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { accepted: false, amount: 0, reason: 'invalid', killed: false };
  }
  const allowed = ledger.validate(request.attackerId, target.id, weapon, amount, request.nowMs);
  if (allowed <= 0) return { accepted: false, amount: 0, reason: 'budget', killed: false };
  const dealt = Math.min(allowed, Math.max(0, target.hp));
  return { accepted: true, amount: dealt, reason: 'ok', killed: target.hp - dealt <= 0 };
}

export function computeWeaponDamage(weapon: 'laser' | 'beam', dtSec: number): number {
  return (weapon === 'laser' ? PVP_TUNING.laserDps : PVP_TUNING.beamDps) * Math.max(0, dtSec);
}

/** True if a reported client position is too far from the authoritative one. */
export function isTeleport(
  serverX: number,
  serverY: number,
  serverZ: number,
  reportedX: number,
  reportedY: number,
  reportedZ: number,
  maxDrift = 9,
): boolean {
  if (![reportedX, reportedY, reportedZ].every(Number.isFinite)) return true;
  return Math.hypot(serverX - reportedX, serverY - reportedY, serverZ - reportedZ) > maxDrift;
}

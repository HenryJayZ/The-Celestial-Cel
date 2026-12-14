/**
 * Snapshot interpolation with a jitter-adaptive render delay.
 *
 * The server is authoritative at 30 Hz. Remote players are rendered ~100 ms in
 * the past so that two surrounding snapshots always exist, which hides packet
 * jitter and produces smooth transforms. The local player is NOT interpolated
 * here - the client uses its own prediction state.
 */

import { LAN_TICK_MS, PlayerSnapshot, Snapshot } from './protocol';

export interface BufferedSnapshot {
  snap: Snapshot;
  recvAt: number;
}

export interface InterpolatedPlayer extends PlayerSnapshot {
  alive: boolean;
  laser: boolean;
  beamFiring: boolean;
  flying: boolean;
  grounded: boolean;
  parry: boolean;
  spawnProtect: boolean;
  crouch: boolean;
}

export interface InterpolatedFrame {
  serverTimeMs: number;
  phase: Snapshot['phase'];
  phaseEndsMs: number;
  teamScores: [number, number];
  matchFlags: number;
  ackSeq: number;
  players: InterpolatedPlayer[];
  /** 0 when interpolating, 1 when clamped to the newest snapshot. */
  extrapolation: number;
}

const STATE = {
  ALIVE: 1,
  FLYING: 2,
  LASER: 4,
  BEAM_FIRING: 8,
  GROUNDED: 16,
  PARRY: 32,
  SPAWN_PROTECT: 64,
  CROUCH: 128,
} as const;

export function decoratePlayer(p: PlayerSnapshot): InterpolatedPlayer {
  return {
    ...p,
    alive: (p.state & STATE.ALIVE) !== 0,
    flying: (p.state & STATE.FLYING) !== 0,
    laser: (p.state & STATE.LASER) !== 0,
    beamFiring: (p.state & STATE.BEAM_FIRING) !== 0,
    grounded: (p.state & STATE.GROUNDED) !== 0,
    parry: (p.state & STATE.PARRY) !== 0,
    spawnProtect: (p.state & STATE.SPAWN_PROTECT) !== 0,
    crouch: (p.state & STATE.CROUCH) !== 0,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class SnapshotInterpolationBuffer {
  private snapshots: BufferedSnapshot[] = [];
  private offsetMs = 0;
  private offsetSamples = 0;
  private delayMs = 105;
  private jitterMs = 0;
  private lastArrival = 0;
  private lastLatestTime = 0;

  constructor(private readonly fixedDelayMs: number | null = null) {
    this.delayMs = fixedDelayMs ?? 105;
  }

  get length(): number {
    return this.snapshots.length;
  }

  get serverOffsetMs(): number {
    return this.offsetMs;
  }

  get interpolationDelayMs(): number {
    return this.delayMs;
  }

  get jitterEstimateMs(): number {
    return this.jitterMs;
  }

  reset(): void {
    this.snapshots = [];
    this.offsetSamples = 0;
    this.offsetMs = 0;
    this.jitterMs = 0;
    this.lastArrival = 0;
    this.lastLatestTime = 0;
  }

  setOffsetForTest(offsetMs: number): void {
    this.offsetMs = offsetMs;
    this.offsetSamples = 100;
  }

  setDelayForTest(delayMs: number): void {
    this.delayMs = delayMs;
  }

  /** Track the server clock using the lowest-latency recent observation. */
  updateClock(serverTimeMs: number, recvAtMs: number, rttMs: number): void {
    const estimate = serverTimeMs - (recvAtMs - Math.max(0, rttMs) / 2);
    if (this.offsetSamples === 0) {
      this.offsetMs = estimate;
    } else {
      const alpha = 0.08;
      this.offsetMs += (estimate - this.offsetMs) * alpha;
    }
    this.offsetSamples += 1;
  }

  push(snap: Snapshot, recvAtMs: number): void {
    if (this.snapshots.length && snap.serverTimeMs <= this.lastLatestTime) return;
    if (this.lastArrival > 0) {
      const delta = recvAtMs - this.lastArrival;
      const deviation = Math.abs(delta - LAN_TICK_MS);
      this.jitterMs += (deviation - this.jitterMs) * 0.12;
      if (this.fixedDelayMs === null) {
        this.delayMs = Math.max(90, Math.min(200, 96 + this.jitterMs * 1.7));
      }
    }
    this.lastArrival = recvAtMs;
    this.lastLatestTime = snap.serverTimeMs;
    this.snapshots.push({ snap, recvAt: recvAtMs });
    if (this.snapshots.length > 32) this.snapshots.shift();
  }

  getLatest(): Snapshot | null {
    return this.snapshots.length ? this.snapshots[this.snapshots.length - 1].snap : null;
  }

  /** Server-time cursor used for rendering. */
  renderServerTime(nowLocalMs: number): number {
    return nowLocalMs + this.offsetMs - this.delayMs;
  }

  sample(nowLocalMs: number): InterpolatedFrame | null {
    if (this.snapshots.length === 0) return null;
    const target = this.renderServerTime(nowLocalMs);
    const first = this.snapshots[0].snap;
    const last = this.snapshots[this.snapshots.length - 1].snap;

    if (target <= first.serverTimeMs) return this.frameFrom(first, first, 0, 0);

    for (let i = this.snapshots.length - 1; i >= 0; i -= 1) {
      const s = this.snapshots[i].snap;
      if (s.serverTimeMs <= target) {
        const next = this.snapshots[i + 1]?.snap;
        if (!next) {
          const ahead = target - s.serverTimeMs;
          return this.frameFrom(s, s, 0, Math.min(1, ahead / LAN_TICK_MS));
        }
        const span = Math.max(1, next.serverTimeMs - s.serverTimeMs);
        const alpha = Math.max(0, Math.min(1, (target - s.serverTimeMs) / span));
        return this.frameFrom(s, next, alpha, 0);
      }
    }
    return this.frameFrom(last, last, 0, 1);
  }

  private frameFrom(a: Snapshot, b: Snapshot, alpha: number, extrapolation: number): InterpolatedFrame {
    const byId = new Map<number, PlayerSnapshot>();
    for (const p of a.players) byId.set(p.id, p);
    const players: InterpolatedPlayer[] = [];
    for (const pb of b.players) {
      const pa = byId.get(pb.id) ?? pb;
      // Do not interpolate across a respawn/death.
      const sameLife = (pa.state & STATE.ALIVE) === (pb.state & STATE.ALIVE);
      const t = sameLife ? alpha : 1;
      players.push(
        decoratePlayer({
          ...pb,
          x: lerp(pa.x, pb.x, t),
          y: lerp(pa.y, pb.y, t),
          z: lerp(pa.z, pb.z, t),
          yaw: lerpAngle(pa.yaw, pb.yaw, t),
          pitch: lerp(pa.pitch, pb.pitch, t),
          hp: lerp(pa.hp, pb.hp, t),
          beamCharge: lerp(pa.beamCharge, pb.beamCharge, t),
        }),
      );
    }
    return {
      serverTimeMs: lerp(a.serverTimeMs, b.serverTimeMs, alpha),
      phase: b.phase,
      phaseEndsMs: b.phaseEndsMs,
      teamScores: [b.teamScores[0], b.teamScores[1]],
      matchFlags: b.matchFlags,
      ackSeq: b.selfAckSeq,
      players,
      extrapolation,
    };
  }
}

export function getPlayerById(frame: InterpolatedFrame | null, id: number): InterpolatedPlayer | null {
  if (!frame) return null;
  return frame.players.find((p) => p.id === id) ?? null;
}

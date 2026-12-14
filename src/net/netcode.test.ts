import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BTN,
  DEFAULT_ROOM_CONFIG,
  LAN_PROTOCOL_VERSION,
  NetEvent,
  NetInput,
  PlayerSnapshot,
  Snapshot,
  decodeAction,
  decodeEvent,
  decodeInput,
  decodePong,
  decodeSnapshot,
  encodeAction,
  encodeEvent,
  encodeInput,
  encodePong,
  encodeSnapshot,
  generateRoomCode,
  sanitizePlayerName,
  sanitizeRoomCode,
  sanitizeRoomConfig,
} from './protocol.ts';
import {
  DamageLedger,
  PVP_TUNING,
  createMoveState,
  getSpawnPoint,
  isInMeleeArc,
  isTeleport,
  rayCapsuleHit,
  resolveRayHits,
  sanitizeCommand,
  stepMovement,
  validateDamage,
} from './movement.ts';
import { SnapshotInterpolationBuffer, decoratePlayer } from './snapshotBuffer.ts';
import { LanRoom, RoomRegistry, makeFakeSink } from '../../server/rooms.ts';

function snapshotAt(serverTimeMs: number, players: PlayerSnapshot[]): Snapshot {
  return {
    tick: Math.floor(serverTimeMs / 33),
    serverTimeMs,
    phase: 'playing',
    phaseEndsMs: 180_000,
    selfAckSeq: 7,
    teamScores: [2, 1],
    matchFlags: 1,
    players,
  };
}

function player(id: number, overrides: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    id,
    state: 1 | 16,
    anim: 0,
    beamCharge: 0,
    hp: 100,
    x: id * 10,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    score: 0,
    kills: 0,
    deaths: 0,
    team: 0,
    respawnSec: 0,
    ...overrides,
  };
}

test('binary protocol round-trips input, action, snapshot, event and pong', () => {
  const input: NetInput = {
    seq: 4242,
    moveX: -0.5,
    moveY: 0.8,
    yaw: Math.PI * 0.7,
    pitch: -0.42,
    buttons: BTN.laser | BTN.sprint | BTN.flying,
    px: -12.34,
    py: 5.55,
    pz: 61.2,
  };
  const decodedInput = decodeInput(encodeInput(input));
  assert.equal(decodedInput.seq, input.seq);
  assert.ok(Math.abs(decodedInput.moveX - input.moveX) < 0.01);
  assert.ok(Math.abs(decodedInput.moveY - input.moveY) < 0.01);
  assert.ok(Math.abs(decodedInput.yaw - input.yaw) < 0.001);
  assert.ok(Math.abs(decodedInput.pitch - input.pitch) < 0.02);
  assert.equal(decodedInput.buttons, input.buttons);
  assert.ok(Math.abs(decodedInput.px - input.px) < 0.02);
  assert.ok(Math.abs(decodedInput.pz - input.pz) < 0.02);

  const action = { seq: 9, kind: 'smash' as const, yaw: -2, pitch: 0.4, px: 1, py: 0, pz: 2 };
  const decodedAction = decodeAction(encodeAction(action));
  assert.equal(decodedAction.kind, 'smash');
  assert.equal(decodedAction.seq, 9);
  assert.ok(Math.abs(decodedAction.yaw - action.yaw) < 0.001);

  const snap = snapshotAt(728_311.5, [player(1), player(2, { team: 1, hp: 42, state: 0, respawnSec: 3 })]);
  const decodedSnap = decodeSnapshot(encodeSnapshot(snap));
  assert.equal(decodedSnap.players.length, 2);
  assert.equal(decodedSnap.phase, 'playing');
  assert.equal(decodedSnap.selfAckSeq, 7);
  assert.deepEqual(decodedSnap.teamScores, [2, 1]);
  assert.equal(decodedSnap.phaseEndsMs, 180_000);
  assert.equal(decodedSnap.players[1].hp, 42);
  assert.equal(decodedSnap.players[1].respawnSec, 3);
  assert.equal(decodedSnap.players[1].team, 1);
  assert.ok(Math.abs(decodedSnap.serverTimeMs - snap.serverTimeMs) < 0.001);

  const event: NetEvent = {
    tick: 11,
    kind: 'kill',
    attacker: 1,
    target: 2,
    weapon: 'beam',
    damage: 92,
    x: -62.4,
    y: 3.5,
    z: 18.2,
  };
  const decodedEvent = decodeEvent(encodeEvent(event));
  assert.equal(decodedEvent.kind, 'kill');
  assert.equal(decodedEvent.weapon, 'beam');
  assert.equal(decodedEvent.damage, 92);
  assert.ok(Math.abs(decodedEvent.x - event.x) < 0.02);
  assert.ok(Math.abs(decodedEvent.y - event.y) < 0.02);

  const pong = decodePong(encodePong(123.5, 999_999.25, 55));
  assert.equal(pong.clientTimeMs, 123.5);
  assert.equal(pong.serverTimeMs, 999_999.25);
  assert.equal(pong.tick, 55);
  assert.equal(LAN_PROTOCOL_VERSION, 1);
});

test('room config, names, room codes and protocol guards sanitize hostile values', () => {
  assert.equal(sanitizePlayerName('  <script>\nNova  '), '<script>Nova');
  assert.equal(sanitizePlayerName(''), 'CEL');
  assert.equal(sanitizePlayerName('x'.repeat(40)).length, 16);
  assert.equal(sanitizeRoomCode('ab-cd9x'), 'ABCD9');
  const cfg = sanitizeRoomConfig({ mode: 'duel', scoreLimit: 999, durationSec: -5, teams: true });
  assert.equal(cfg.mode, 'duel');
  assert.equal(cfg.teams, false);
  assert.equal(cfg.scoreLimit, 50);
  assert.equal(cfg.durationSec, 60);
  assert.match(generateRoomCode(() => 0.5), /^[A-Z0-9]{4}$/);
  assert.throws(() => decodeInput(new Uint8Array([9, 1, 2, 3])), /invalid INPUT/);
});

test('snapshot interpolation samples between ticks, preserves shortest yaw and clamps extrapolation', () => {
  const buffer = new SnapshotInterpolationBuffer(0);
  buffer.setOffsetForTest(0);
  const a = snapshotAt(1000, [player(2, { x: 0, z: 0, yaw: 3.0, hp: 100 })]);
  const b = snapshotAt(1033, [player(2, { x: 10, z: 20, yaw: -3.0, hp: 80 })]);
  buffer.push(a, 1000);
  buffer.push(b, 1033);

  const mid = buffer.sample(1016.5);
  assert.ok(mid);
  const remote = mid!.players[0];
  assert.ok(Math.abs(remote.x - 5) < 0.01, `expected midpoint x=5, got ${remote.x}`);
  assert.ok(Math.abs(remote.z - 10) < 0.01);
  // yaw 3.0 -> -3.0 is a short 0.28 rad step across the wrap
  assert.ok(Math.abs(Math.abs(remote.yaw) - Math.PI) < 0.2, `expected wrapped yaw near PI, got ${remote.yaw}`);
  assert.equal(remote.hp, 90);

  const before = buffer.sample(900);
  assert.ok(before);
  assert.ok(Math.abs(before!.players[0].x) < 0.001);

  const after = buffer.sample(2000);
  assert.ok(after);
  assert.equal(after!.players[0].x, 10);
  assert.ok(after!.extrapolation > 0);

  const decorated = decoratePlayer(player(1, { state: 1 | 2 | 4 | 8 | 32 }));
  assert.equal(decorated.alive, true);
  assert.equal(decorated.flying, true);
  assert.equal(decorated.laser, true);
  assert.equal(decorated.beamFiring, true);
  assert.equal(decorated.parry, true);
});

test('deterministic movement clamps input, jumps, flies, lands and never leaves the arena', () => {
  const cmd = sanitizeCommand({ moveX: 10, moveY: -10, yaw: 100, pitch: 99, buttons: 9999 });
  assert.ok(Math.abs(Math.hypot(cmd.moveX, cmd.moveY) - 1) < 0.001);
  assert.ok(cmd.pitch <= 1.3);
  assert.equal(cmd.buttons, 255);
  assert.ok(Math.abs(cmd.yaw) <= Math.PI);

  const state = createMoveState({ x: 0, y: 0, z: 0, yaw: 0, grounded: true });
  for (let i = 0; i < 60; i += 1) stepMovement(state, { moveX: 0, moveY: 1, yaw: 0, pitch: 0, buttons: 0 }, 1 / 60);
  assert.ok(state.z < -10, `expected northward movement, got z=${state.z}`);
  assert.equal(state.grounded, true);

  const jumpState = createMoveState({ x: 0, y: 0, z: 0, yaw: 0, grounded: true });
  stepMovement(jumpState, { moveX: 0, moveY: 0, yaw: 0, pitch: 0, buttons: BTN.jump }, 1 / 30);
  assert.ok(jumpState.vy > 0);
  assert.equal(jumpState.grounded, false);
  for (let i = 0; i < 90; i += 1) stepMovement(jumpState, { moveX: 0, moveY: 0, yaw: 0, pitch: 0, buttons: 0 }, 1 / 30);
  assert.equal(jumpState.grounded, true);
  assert.ok(Math.abs(jumpState.y) < 0.01);

  const flyState = createMoveState({ x: 0, y: 0, z: 0, yaw: 0, grounded: false });
  flyState.y = 2;
  for (let i = 0; i < 60; i += 1) {
    stepMovement(flyState, { moveX: 0, moveY: 0, yaw: 0, pitch: 0, buttons: BTN.flying | BTN.jump }, 1 / 60);
  }
  assert.equal(flyState.flying, true);
  assert.ok(flyState.y > 3, `expected flight altitude, got ${flyState.y}`);
  assert.ok(flyState.y <= PVP_TUNING.maxY);

  const edgeState = createMoveState({ x: 0, y: 0, z: 0 });
  for (let i = 0; i < 300; i += 1) stepMovement(edgeState, { moveX: 1, moveY: 0, yaw: 0, pitch: 0, buttons: BTN.sprint }, 1 / 30);
  assert.ok(Math.hypot(edgeState.x, edgeState.z) <= 62, `arena containment failed at ${edgeState.x},${edgeState.z}`);

  assert.equal(isTeleport(0, 0, 0, 3, 0, 0), false);
  assert.equal(isTeleport(0, 0, 0, 3, 0, 40), true);
  assert.equal(isTeleport(0, 0, 0, Number.NaN, 0, 0), true);

  const spawn = getSpawnPoint(0);
  assert.ok(Math.abs(spawn.z + PVP_TUNING.spawnRadius) < 0.01);
  assert.ok(Math.abs(Math.abs(spawn.yaw) - Math.PI) < 0.01);
});

test('server-authoritative hit maths, friendly fire and DPS budget validation', () => {
  const hit = rayCapsuleHit(0, 1.5, 0, 0, 0, -1, 0, 0, -10, 0.9, 2.0, 95);
  assert.ok(hit !== null && Math.abs(hit - 9.1) < 0.05);
  assert.equal(rayCapsuleHit(0, 1.5, 0, 0, 0, 1, 0, 0, -10, 0.9, 2.0, 95), null);

  const shooter = { id: 1, team: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const targets = [
    { id: 2, team: 0, x: 0, y: 0, z: -8, alive: true, spawnProtected: false },
    { id: 3, team: 1, x: 0, y: 0, z: -14, alive: true, spawnProtected: false },
  ];
  const freeForAll = resolveRayHits(shooter, targets, 95, false);
  assert.equal(freeForAll.length, 2);
  assert.equal(freeForAll[0].id, 2);
  const teamMode = resolveRayHits(shooter, targets, 95, true);
  assert.equal(teamMode.length, 1);
  assert.equal(teamMode[0].id, 3);

  assert.equal(isInMeleeArc(0, 0, 0, 0, -2, 3.6), true);
  assert.equal(isInMeleeArc(0, 0, 0, 0, 2, 3.6), false);
  assert.equal(isInMeleeArc(0, 0, 0, 0, -5, 3.6), false);

  const ledger = new DamageLedger();
  let total = 0;
  for (let i = 0; i < 60; i += 1) total += ledger.validate(1, 2, 'laser', 2, 1000 + i * 16);
  assert.ok(total <= 42.001, `laser DPS cap not enforced: ${total}`);
  assert.equal(ledger.validate(1, 2, 'laser', 60, 2500), 42);

  const target = { id: 2, team: 0, x: 0, y: 0, z: 0, alive: true, spawnProtected: false, hp: 100, maxHp: 100 };
  const ok = validateDamage(
    {
      attackerId: 1,
      attackerTeam: 0,
      target,
      weapon: 'melee',
      amount: 32,
      nowMs: 5000,
      config: DEFAULT_ROOM_CONFIG,
      now: 5000,
    },
    new DamageLedger(),
  );
  assert.equal(ok.accepted, true);
  assert.equal(ok.amount, 32);
  assert.equal(ok.killed, false);

  const protectedTarget = { ...target, spawnProtected: true };
  const blocked = validateDamage(
    { attackerId: 1, attackerTeam: 0, target: protectedTarget, weapon: 'laser', amount: 10, nowMs: 6000, config: DEFAULT_ROOM_CONFIG, now: 6000 },
    new DamageLedger(),
  );
  assert.equal(blocked.reason, 'spawn_protect');

  const friendly = validateDamage(
    {
      attackerId: 1,
      attackerTeam: 0,
      target,
      weapon: 'laser',
      amount: 10,
      nowMs: 6000,
      config: { ...DEFAULT_ROOM_CONFIG, teams: true },
      now: 6000,
    },
    new DamageLedger(),
  );
  assert.equal(friendly.reason, 'friendly');
});

test('room lifecycle: create/join/ready/start, host migration, reconnect grace and duel cap', () => {
  let seed = 1;
  const registry = new RoomRegistry({
    allowDebug: true,
    random: () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    },
  });
  const room = registry.create({ ...DEFAULT_ROOM_CONFIG, mode: 'duel', scoreLimit: 5, durationSec: 60, teams: false }, 'TEST');
  assert.equal(room.code, 'TEST');
  const sinkA: Array<string | ArrayBuffer | Uint8Array> = [];
  const sinkB: Array<string | ArrayBuffer | Uint8Array> = [];
  const a = room.addPlayer('Nova', undefined, makeFakeSink(sinkA), 1000);
  const b = room.addPlayer('Vega', undefined, makeFakeSink(sinkB), 1000);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(room.hostId, a.player!.id);
  assert.equal(room.phase, 'lobby');

  const third = room.addPlayer('Third', undefined, makeFakeSink([]), 1000);
  assert.equal(third.ok, false);
  assert.match(third.error ?? '', /full/i);

  room.setReady(b.player!.id, true);
  const started = room.startMatch(a.player!.id, 1000);
  assert.equal(started.ok, true);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.players.size, 2);

  room.tick(1 / 30, 4101);
  assert.equal(room.phase, 'playing');
  assert.ok(room.players.get(a.player!.id)!.alive);

  const token = b.token!;
  room.removePlayer(b.player!.id, 4200);
  assert.equal(room.getPlayer(b.player!.id)?.connected, false);
  const reconnected = room.addPlayer('Vega', token, makeFakeSink([]), 5000);
  assert.equal(reconnected.ok, true);
  assert.equal(reconnected.reconnected, true);
  assert.equal(reconnected.player!.id, b.player!.id);

  room.removePlayer(a.player!.id, 6000);
  assert.equal(room.hostId, b.player!.id, 'host should migrate to the remaining connected player');

  const snapA = room.buildSnapshotFor(b.player!.id, 6100);
  assert.equal(snapA.players.length, 2, 'disconnected player stays visible during grace');
  room.tick(1 / 30, 22000);
  room.pruneDisconnected(22000);
  assert.equal(room.getPlayer(a.player!.id), undefined, 'disconnected player should be pruned after grace');
});

test('authoritative kills, score limit, results and rematch', () => {
  const room = new LanRoom('KILL', { mode: 'duel', scoreLimit: 3, durationSec: 60, teams: false }, { allowDebug: true });
  const a = room.addPlayer('A', undefined, makeFakeSink([]), 0).player!;
  const b = room.addPlayer('B', undefined, makeFakeSink([]), 0).player!;
  room.startMatch(a.id, 0, true);
  room.tick(1 / 30, 3001);
  assert.equal(room.phase, 'playing');

  // Move past spawn protection.
  for (let now = 3001; now <= 5000; now += 33) room.tick(1 / 30, now);

  room.debugSimulateHit(a.id, b.id, 40, 5100);
  assert.equal(room.getPlayer(b.id)!.hp, 60);
  room.debugSimulateHit(a.id, b.id, 60, 5200);
  assert.equal(room.getPlayer(b.id)!.alive, false);
  assert.equal(room.getPlayer(b.id)!.respawnAt, 8200);
  assert.equal(room.getPlayer(a.id)!.kills, 1);
  assert.ok(room.drainEvents().some((ev) => ev.kind === 'kill' && ev.attacker === a.id && ev.target === b.id));

  room.tick(1 / 30, 8300);
  assert.equal(room.getPlayer(b.id)!.alive, true);
  assert.ok(room.getPlayer(b.id)!.hp >= 99);

  room.debugSimulateHit(a.id, b.id, 100, 9000);
  room.tick(1 / 30, 9100);
  assert.equal(room.phase, 'playing');
  assert.equal(room.getPlayer(a.id)!.score, 2);
  for (let t = 9100; t <= 12300; t += 100) room.tick(1 / 30, t);
  assert.equal(room.getPlayer(b.id)!.alive, true);
  room.debugSimulateHit(a.id, b.id, 100, 13000);
  room.tick(1 / 30, 13100);
  assert.equal(room.phase, 'results');
  assert.ok(room.result);
  assert.equal(room.result!.winnerId, a.id);
  assert.equal(room.result!.entries[0].id, a.id);

  const rematch = room.requestRematch(a.id, 9200);
  assert.equal(rematch.ok, true);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.getPlayer(a.id)!.score, 0);
});

test('two simulated clients: independent movement, cross-player snapshots, laser exchange and respawn', () => {
  const room = new LanRoom('PVP1', { mode: 'duel', scoreLimit: 10, durationSec: 300, teams: false }, { allowDebug: true });
  const a = room.addPlayer('Alpha', undefined, makeFakeSink([]), 0).player!;
  const b = room.addPlayer('Bravo', undefined, makeFakeSink([]), 0).player!;
  room.startMatch(a.id, 0, true);

  let now = 0;
  for (; now < 3000; now += 33) room.tick(1 / 30, now);
  now = 3100;
  room.tick(1 / 30, now);
  assert.equal(room.phase, 'playing');

  // Spawns face each other. Move both laterally for 1s.
  const seq = new Map<number, number>([[a.id, 0], [b.id, 0]]);
  for (let step = 0; step < 30; step += 1) {
    now += 33;
    for (const player of [a, b]) {
      const nextSeq = (seq.get(player.id) ?? 0) + 1;
      seq.set(player.id, nextSeq);
      room.handleInput(
        player,
        {
          seq: nextSeq,
          moveX: 0.7,
          moveY: 0.2,
          yaw: player.id === a.id ? Math.PI : 0,
          pitch: 0,
          buttons: 0,
          px: player.move.x,
          py: player.move.y,
          pz: player.move.z,
        },
        now,
      );
    }
    room.tick(1 / 30, now);
  }
  const movedA = { x: a.move.x, z: a.move.z };
  const movedB = { x: b.move.x, z: b.move.z };
  assert.ok(Math.abs(movedA.x) > 1 || Math.abs(movedA.z + 30) > 1, 'client A did not move');
  assert.ok(Math.abs(movedB.x) > 1 || Math.abs(movedB.z - 30) > 1, 'client B did not move');
  assert.notDeepEqual(movedA, movedB);

  const snapForA = room.buildSnapshotFor(a.id, now);
  const snapForB = room.buildSnapshotFor(b.id, now);
  assert.equal(snapForA.players.length, 2);
  assert.equal(snapForB.players.length, 2);
  assert.ok(snapForA.selfAckSeq > 0 || snapForB.selfAckSeq > 0);

  // Let spawn shields expire, then hold laser while aiming at the other Cel.
  for (; now <= 5200; now += 33) room.tick(1 / 30, now);
  const aimYaw = (from: typeof a, to: typeof b) => Math.atan2(-(to.move.x - from.move.x), -(to.move.z - from.move.z));
  for (let step = 0; step < 120; step += 1) {
    now += 33;
    for (const [player, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const nextSeq = (seq.get(player.id) ?? 0) + 1;
      seq.set(player.id, nextSeq);
      room.handleInput(
        player,
        {
          seq: nextSeq,
          moveX: 0,
          moveY: 0,
          yaw: aimYaw(player, other),
          pitch: 0,
          buttons: BTN.laser,
          px: player.move.x,
          py: player.move.y,
          pz: player.move.z,
        },
        now,
      );
    }
    room.tick(1 / 30, now);
  }

  const events = room.drainEvents();
  assert.ok(events.some((ev) => ev.kind === 'hit' && (ev.attacker === a.id || ev.attacker === b.id)));
  const damaged = [a, b].some((p) => p.hp < 100) || [a, b].some((p) => !p.alive);
  assert.equal(damaged, true, 'laser exchange did not damage either player');

  // At least one kill occurs; tick through respawn.
  for (let step = 0; step < 180; step += 1) {
    now += 33;
    room.tick(1 / 30, now);
  }
  const dead = [a, b].filter((p) => !p.alive);
  if (dead.length > 0) {
    const deadPlayer = dead[0];
    for (let step = 0; step < 120; step += 1) {
      now += 33;
      room.tick(1 / 30, now);
    }
    assert.equal(deadPlayer.alive, true, 'dead player never respawned');
  }
});

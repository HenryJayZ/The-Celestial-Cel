/**
 * Authoritative LAN rooms. No WebSocket dependency: the network layer attaches
 * a `PeerSink` per player, which keeps the room lifecycle unit-testable with
 * fake peers and also makes the simulation runnable headless.
 */

import {
  BTN,
  DEFAULT_ROOM_CONFIG,
  LAN_MAX_PLAYERS,
  LAN_TICK_HZ,
  MatchPhase,
  NetAction,
  NetEvent,
  NetInput,
  PLAYER_ANIM,
  PLAYER_STATE,
  PlayerSnapshot,
  RoomConfig,
  RoomResult,
  RoomResultEntry,
  RoomTextMessage,
  RosterPlayer,
  Snapshot,
  WeaponKind,
  generateRoomCode,
  maxPlayersForConfig,
  sanitizePlayerName,
  sanitizeRoomConfig,
} from '../src/net/protocol.ts';
import {
  DamageLedger,
  Hurtbox,
  MoveCommand,
  MoveState,
  PVP_TUNING,
  createMoveState,
  getSpawnPoint,
  isFriendly,
  isInMeleeArc,
  resetMoveState,
  resolveRayHits,
  sanitizeNetInput,
  stepMovement,
} from '../src/net/movement.ts';

export interface PeerSink {
  send(data: string | ArrayBuffer | Uint8Array): void;
  bufferedAmount(): number;
  close?: (code?: number, reason?: string) => void;
}

export interface ServerPlayer {
  id: number;
  name: string;
  token: string;
  team: number;
  ready: boolean;
  connected: boolean;
  joinOrder: number;
  sink: PeerSink | null;
  disconnectAt: number;
  move: MoveState;
  hp: number;
  maxHp: number;
  alive: boolean;
  score: number;
  kills: number;
  deaths: number;
  spawnProtectUntil: number;
  invulnUntil: number;
  respawnAt: number;
  lastDamageAt: number;
  lastInputSeq: number;
  inputQueue: NetInput[];
  actionQueue: NetAction[];
  lastCommand: MoveCommand;
  meleeUntil: number;
  lastActionAt: Record<string, number>;
  violationCount: number;
  lastCorrectionAt: number;
  lastSeenAt: number;
}

export interface AddPlayerResult {
  ok: boolean;
  player?: ServerPlayer;
  token?: string;
  reconnected?: boolean;
  error?: string;
}

export interface RoomOptions {
  allowDebug?: boolean;
  random?: () => number;
  maxPlayers?: number;
}

const DISCONNECT_GRACE_MS = 15_000;
const EMPTY_ROOM_TTL_MS = 90_000;
const INTEREST_RADIUS = 140;

function randomToken(random: () => number): string {
  let out = '';
  for (let i = 0; i < 20; i += 1) {
    out += Math.floor(random() * 16).toString(16);
  }
  return out;
}

function makeZeroCommand(yaw = 0, pitch = 0): MoveCommand {
  return { moveX: 0, moveY: 0, yaw, pitch, buttons: 0 };
}

export class LanRoom {
  readonly code: string;
  config: RoomConfig;
  phase: MatchPhase = 'lobby';
  hostId = 0;
  matchId = 0;
  teamScores: [number, number] = [0, 0];
  result: RoomResult | null = null;
  revision = 0;
  emptySince = 0;

  readonly players = new Map<number, ServerPlayer>();
  private nextJoinOrder = 1;
  private nextId = 1;
  private ledger = new DamageLedger();
  private pendingEvents: NetEvent[] = [];
  private countdownEndsAt = 0;
  private matchEndsAt = 0;
  private readonly allowDebug: boolean;
  private readonly random: () => number;
  private readonly maxPlayers: number;
  private lastBroadcastRevision = -1;

  constructor(
    code: string,
    config: RoomConfig = DEFAULT_ROOM_CONFIG,
    options: RoomOptions = {},
  ) {
    this.code = code;
    this.config = sanitizeRoomConfig(config);
    this.allowDebug = options.allowDebug !== false;
    this.random = options.random ?? Math.random;
    this.maxPlayers = Math.max(2, Math.min(LAN_MAX_PLAYERS, options.maxPlayers ?? LAN_MAX_PLAYERS));
  }

  get connectedPlayers(): ServerPlayer[] {
    return [...this.players.values()].filter((p) => p.connected).sort((a, b) => a.joinOrder - b.joinOrder);
  }

  get isFull(): boolean {
    return this.players.size >= Math.min(this.maxPlayers, maxPlayersForConfig(this.config));
  }

  getPlayer(id: number): ServerPlayer | undefined {
    return this.players.get(id);
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  addPlayer(name: string, token: string | undefined, sink: PeerSink, nowMs: number): AddPlayerResult {
    const cleanName = sanitizePlayerName(name);
    if (token) {
      const existing = [...this.players.values()].find((p) => p.token === token);
      if (existing) {
        if (existing.connected) return { ok: false, error: 'Session already connected' };
        existing.connected = true;
        existing.sink = sink;
        existing.disconnectAt = 0;
        existing.lastSeenAt = nowMs;
        existing.ready = false;
        if (!this.hostId) this.hostId = existing.id;
        this.touch();
        this.broadcastRoom();
        return { ok: true, player: existing, token: existing.token, reconnected: true };
      }
    }

    if (this.phase !== 'lobby' && this.phase !== 'results') {
      return { ok: false, error: 'Match already in progress' };
    }
    if (this.isFull) return { ok: false, error: 'Room is full' };

    let id = 0;
    for (let candidate = 1; candidate <= LAN_MAX_PLAYERS; candidate += 1) {
      if (!this.players.has(candidate)) {
        id = candidate;
        break;
      }
    }
    if (id === 0) return { ok: false, error: 'Room is full' };

    const connected = this.connectedPlayers;
    let team = 0;
    if (this.config.teams) {
      const zero = connected.filter((p) => p.team === 0).length;
      const one = connected.filter((p) => p.team === 1).length;
      team = zero <= one ? 0 : 1;
    }
    const playerToken = randomToken(this.random);
    const spawn = getSpawnPoint(id - 1);
    const move = createMoveState({
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: spawn.yaw,
      pitch: 0,
      grounded: true,
    });
    const player: ServerPlayer = {
      id,
      name: cleanName,
      token: playerToken,
      team,
      ready: false,
      connected: true,
      joinOrder: this.nextJoinOrder++,
      sink,
      disconnectAt: 0,
      move,
      hp: PVP_TUNING.maxHp,
      maxHp: PVP_TUNING.maxHp,
      alive: false,
      score: 0,
      kills: 0,
      deaths: 0,
      spawnProtectUntil: 0,
      invulnUntil: 0,
      respawnAt: 0,
      lastDamageAt: 0,
      lastInputSeq: 0,
      inputQueue: [],
      actionQueue: [],
      lastCommand: makeZeroCommand(spawn.yaw, 0),
      meleeUntil: 0,
      lastActionAt: {},
      violationCount: 0,
      lastCorrectionAt: 0,
      lastSeenAt: nowMs,
    };
    this.players.set(id, player);
    this.nextId += 1;
    if (!this.hostId) this.hostId = id;
    this.emptySince = 0;
    this.touch();
    this.broadcastRoom();
    return { ok: true, player, token: playerToken, reconnected: false };
  }

  removePlayer(id: number, nowMs: number): void {
    const player = this.players.get(id);
    if (!player) return;
    player.connected = false;
    player.sink = null;
    player.disconnectAt = nowMs;
    player.inputQueue = [];
    player.actionQueue = [];
    player.ready = false;
    if (this.hostId === id) this.migrateHost(nowMs);
    if (this.connectedPlayers.length === 0) this.emptySince = nowMs;
    this.touch();
    this.broadcastRoom();
  }

  private migrateHost(nowMs: number): void {
    const next = this.connectedPlayers[0];
    this.hostId = next ? next.id : 0;
    if (next) next.ready = true;
    void nowMs;
  }

  pruneDisconnected(nowMs: number): void {
    for (const [id, player] of [...this.players.entries()]) {
      if (player.connected) continue;
      if (nowMs - player.disconnectAt < DISCONNECT_GRACE_MS) continue;
      this.players.delete(id);
      this.touch();
      this.broadcastRoom();
    }
    if (this.checkAllDisconnected(nowMs)) this.emptySince = this.emptySince || nowMs;
  }

  private checkAllDisconnected(nowMs: number): boolean {
    if (this.connectedPlayers.length === 0) {
      if (!this.emptySince) this.emptySince = nowMs;
      return true;
    }
    this.emptySince = 0;
    return false;
  }

  get isExpired(): boolean {
    return this.emptySince > 0;
  }

  roomState(): RoomTextMessage {
    const roster: RosterPlayer[] = [...this.players.values()]
      .sort((a, b) => a.joinOrder - b.joinOrder)
      .map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        ready: p.ready,
        connected: p.connected,
        host: p.id === this.hostId,
        score: this.config.teams ? this.teamScores[p.team] ?? 0 : p.score,
        kills: p.kills,
        deaths: p.deaths,
      }));
    return {
      t: 'room',
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      config: this.config,
      players: roster,
      result: this.result,
      matchId: this.matchId,
      teamScores: this.teamScores,
    };
  }

  broadcastRoom(): void {
    if (this.revision === this.lastBroadcastRevision) return;
    this.lastBroadcastRevision = this.revision;
    const json = JSON.stringify(this.roomState());
    for (const player of this.connectedPlayers) {
      try {
        player.sink?.send(json);
      } catch {
        /* drop; socket close handler will mark the player disconnected */
      }
    }
  }

  private touch(): void {
    this.revision += 1;
  }

  // -------------------------------------------------------------------------
  // Lobby controls
  // -------------------------------------------------------------------------

  setReady(id: number, ready: boolean): void {
    const player = this.players.get(id);
    if (!player || !player.connected) return;
    if (this.phase !== 'lobby') return;
    player.ready = ready;
    this.touch();
    this.broadcastRoom();
  }

  setConfig(id: number, config: RoomConfig): boolean {
    if (id !== this.hostId || this.phase !== 'lobby') return false;
    const next = sanitizeRoomConfig(config);
    if (this.connectedPlayers.length > Math.min(this.maxPlayers, maxPlayersForConfig(next))) return false;
    this.config = next;
    this.assignTeams();
    this.touch();
    this.broadcastRoom();
    return true;
  }

  private assignTeams(): void {
    if (!this.config.teams) {
      for (const player of this.players.values()) player.team = 0;
      return;
    }
    let index = 0;
    for (const player of [...this.players.values()].sort((a, b) => a.joinOrder - b.joinOrder)) {
      player.team = index % 2;
      index += 1;
    }
  }

  startMatch(initiatorId: number, nowMs: number, force = false): { ok: boolean; error?: string } {
    const initiator = this.players.get(initiatorId);
    if (!initiator || !initiator.connected) return { ok: false, error: 'not in room' };
    if (initiatorId !== this.hostId && !force) return { ok: false, error: 'only the host can start' };
    if (this.phase === 'lobby' || this.phase === 'results') {
      const connected = this.connectedPlayers;
      const minPlayers = force ? 1 : 2;
      if (connected.length < minPlayers) return { ok: false, error: `need ${minPlayers} players` };
      if (!force && this.config.teams) {
        const teams = new Set(connected.map((p) => p.team));
        if (teams.size < 2) return { ok: false, error: 'need both teams represented' };
      }
      if (!force) {
        const notReady = connected.filter((p) => p.id !== this.hostId && !p.ready);
        if (notReady.length > 0) return { ok: false, error: 'not everyone is ready' };
      }
      this.beginMatch(nowMs);
      return { ok: true };
    }
    return { ok: false, error: 'match already running' };
  }

  private beginMatch(nowMs: number): void {
    this.assignTeams();
    this.matchId += 1;
    this.result = null;
    this.teamScores = [0, 0];
    this.ledger.reset();
    this.phase = 'countdown';
    this.countdownEndsAt = nowMs + 3000;
    this.matchEndsAt = this.countdownEndsAt + this.config.durationSec * 1000;
    let slot = 0;
    for (const player of this.connectedPlayers) {
      player.score = 0;
      player.kills = 0;
      player.deaths = 0;
      player.alive = false;
      player.ready = true;
      this.spawnPlayer(player, nowMs, slot, false);
      slot += 1;
    }
    for (const player of this.players.values()) {
      if (!player.connected) {
        player.alive = false;
        player.inputQueue = [];
        player.actionQueue = [];
      }
    }
    this.pendingEvents.push({
      tick: 0,
      kind: 'countdown',
      attacker: 0,
      target: 0,
      weapon: 'system',
      damage: 3000,
      x: 0,
      y: 0,
      z: 0,
    });
    this.emptySince = 0;
    this.touch();
    this.broadcastRoom();
  }

  requestRematch(id: number, nowMs: number): { ok: boolean; error?: string } {
    if (id !== this.hostId) return { ok: false, error: 'only the host can rematch' };
    if (this.phase !== 'results') return { ok: false, error: 'match has not ended' };
    const ready = this.connectedPlayers;
    if (ready.length < 1) return { ok: false, error: 'nobody here' };
    this.beginMatch(nowMs);
    return { ok: true };
  }

  debugForceStart(id: number, nowMs: number): boolean {
    if (!this.allowDebug) return false;
    if (this.phase === 'lobby' || this.phase === 'results') {
      const connected = this.connectedPlayers;
      if (connected.length === 0) return false;
      this.beginMatch(nowMs);
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Input / actions
  // -------------------------------------------------------------------------

  handleInput(player: ServerPlayer, raw: NetInput, nowMs: number): void {
    if (!player.connected || this.phase !== 'playing' || !player.alive) return;
    const input = sanitizeNetInput(raw);
    if (input.seq <= player.lastInputSeq) return;
    if (player.inputQueue.length >= 3) {
      player.inputQueue.shift();
      player.violationCount += 1;
    }
    player.inputQueue.push(input);
    player.lastSeenAt = nowMs;

    const drift = Math.hypot(input.px - player.move.x, input.pz - player.move.z);
    if (drift > 9 && nowMs - player.lastCorrectionAt > 1500) {
      player.violationCount += 1;
      player.lastCorrectionAt = nowMs;
      this.pendingEvents.push({
        tick: 0,
        kind: 'correction',
        attacker: 0,
        target: player.id,
        weapon: 'system',
        damage: Math.round(drift),
        x: player.move.x,
        y: player.move.y,
        z: player.move.z,
      });
    }
  }

  handleAction(player: ServerPlayer, action: NetAction, nowMs: number): void {
    if (!player.connected || this.phase !== 'playing' || !player.alive) return;
    if (action.seq <= 0) return;
    if (player.actionQueue.length >= 2) player.actionQueue.shift();
    player.actionQueue.push(action);
    player.lastSeenAt = nowMs;
  }

  // -------------------------------------------------------------------------
  // Tick
  // -------------------------------------------------------------------------

  tick(dtSec: number, nowMs: number): void {
    const dt = Math.max(0.001, Math.min(0.1, dtSec));
    this.pruneDisconnected(nowMs);

    if (this.phase === 'countdown') {
      if (nowMs >= this.countdownEndsAt) {
        this.phase = 'playing';
        for (const p of this.players.values()) {
          p.spawnProtectUntil = Math.max(p.spawnProtectUntil, nowMs + 1500);
        }
        this.pendingEvents.push({
          tick: 0,
          kind: 'match_start',
          attacker: 0,
          target: 0,
          weapon: 'system',
          damage: 0,
          x: 0,
          y: 0,
          z: 0,
        });
        this.touch();
        this.broadcastRoom();
      }
      return;
    }

    if (this.phase !== 'playing') return;

    if (nowMs >= this.matchEndsAt) {
      this.endMatch('time', nowMs);
      return;
    }

    for (const player of this.players.values()) {
      if (!player.connected) continue;
      if (!player.alive) {
        player.inputQueue = [];
        player.actionQueue = [];
        if (nowMs >= player.respawnAt) this.respawnPlayer(player, nowMs);
        continue;
      }
      this.consumeInput(player, dt, nowMs);
      this.consumeActions(player, nowMs);
      this.applyRegen(player, dt, nowMs);
      if (player.move.y < -1 || !Number.isFinite(player.move.x + player.move.y + player.move.z)) {
        this.spawnPlayer(player, nowMs, (player.id - 1) % 8, false);
      }
    }

    this.applyContinuousDamage(dt, nowMs);
    this.checkScoreLimit(nowMs);
  }

  private consumeInput(player: ServerPlayer, dt: number, nowMs: number): void {
    const input = player.inputQueue.shift();
    const cmd = input
      ? { moveX: input.moveX, moveY: input.moveY, yaw: input.yaw, pitch: input.pitch, buttons: input.buttons }
      : makeZeroCommand(player.move.yaw, player.move.pitch);
    if (input) player.lastInputSeq = input.seq;
    player.lastCommand = cmd;
    // Report the client look to the server; server clamps it in stepMovement.
    const beforeX = player.move.x;
    const beforeZ = player.move.z;
    stepMovement(player.move, cmd, dt);
    if (!Number.isFinite(beforeX) || !Number.isFinite(beforeZ)) {
      this.spawnPlayer(player, nowMs, (player.id - 1) % 8, false);
    }
    player.lastSeenAt = nowMs;
  }

  private consumeActions(player: ServerPlayer, nowMs: number): void {
    const action = player.actionQueue.shift();
    if (!action) return;
    const last = player.lastActionAt[action.kind] ?? 0;
    if (action.kind === 'melee') {
      if (nowMs - last < PVP_TUNING.meleeCooldownMs) return;
      player.lastActionAt.melee = nowMs;
      player.meleeUntil = nowMs + 360;
      this.pendingEvents.push({
        tick: 0,
        kind: 'melee',
        attacker: player.id,
        target: 0,
        weapon: 'melee',
        damage: 0,
        x: player.move.x,
        y: player.move.y,
        z: player.move.z,
      });
      for (const target of this.players.values()) {
        if (target.id === player.id || !target.alive || !target.connected) continue;
        if (this.config.teams && target.team === player.team) continue;
        if (isInMeleeArc(player.move.x, player.move.z, player.move.yaw, target.move.x, target.move.z, PVP_TUNING.meleeRange)) {
          this.applyDamage(player, target, 'melee', PVP_TUNING.meleeDamage, nowMs, {
            x: target.move.x,
            y: target.move.y + 1.2,
            z: target.move.z,
          });
        }
      }
    } else if (action.kind === 'smash') {
      if (nowMs - last < PVP_TUNING.smashCooldownMs) return;
      player.lastActionAt.smash = nowMs;
      this.pendingEvents.push({
        tick: 0,
        kind: 'smash',
        attacker: player.id,
        target: 0,
        weapon: 'smash',
        damage: 0,
        x: player.move.x,
        y: player.move.y,
        z: player.move.z,
      });
      for (const target of this.players.values()) {
        if (target.id === player.id || !target.alive || !target.connected) continue;
        if (this.config.teams && target.team === player.team) continue;
        if (Math.hypot(target.move.x - player.move.x, target.move.z - player.move.z) <= PVP_TUNING.smashRadius) {
          this.applyDamage(player, target, 'smash', PVP_TUNING.smashDamage, nowMs, {
            x: target.move.x,
            y: target.move.y + 1.0,
            z: target.move.z,
          });
        }
      }
    } else if (action.kind === 'dodge') {
      if (nowMs - last < PVP_TUNING.dodgeCooldownMs) return;
      player.lastActionAt.dodge = nowMs;
      player.invulnUntil = Math.max(player.invulnUntil, nowMs + 320);
      const dirX = -Math.sin(player.move.yaw);
      const dirZ = -Math.cos(player.move.yaw);
      player.move.vx += dirX * 16;
      player.move.vz += dirZ * 16;
      player.move.vy = Math.max(player.move.vy, 4);
      this.pendingEvents.push({
        tick: 0,
        kind: 'dodge',
        attacker: player.id,
        target: 0,
        weapon: 'system',
        damage: 0,
        x: player.move.x,
        y: player.move.y,
        z: player.move.z,
      });
    }
  }

  private applyRegen(player: ServerPlayer, dt: number, nowMs: number): void {
    if (!player.alive || player.hp >= player.maxHp) return;
    if (nowMs - player.lastDamageAt < PVP_TUNING.regenDelayMs) return;
    player.hp = Math.min(player.maxHp, player.hp + PVP_TUNING.regenPerSec * dt);
  }

  private hurtboxOf(player: ServerPlayer, nowMs: number): Hurtbox {
    return {
      id: player.id,
      team: player.team,
      x: player.move.x,
      y: player.move.y,
      z: player.move.z,
      alive: player.alive && player.connected,
      spawnProtected: nowMs < player.spawnProtectUntil,
    };
  }

  private applyContinuousDamage(dt: number, nowMs: number): void {
    const hurtboxes = [...this.players.values()].map((p) => this.hurtboxOf(p, nowMs));
    for (const player of this.players.values()) {
      if (!player.connected || !player.alive) continue;
      const buttons = player.lastCommand.buttons;
      const shooter = {
        id: player.id,
        team: player.team,
        x: player.move.x,
        y: player.move.y,
        z: player.move.z,
        yaw: player.move.yaw,
        pitch: player.move.pitch,
      };
      if ((buttons & BTN.laser) !== 0) {
        const hits = resolveRayHits(shooter, hurtboxes, PVP_TUNING.laserRange, this.config.teams);
        if (hits[0]) {
          const target = this.players.get(hits[0].id);
          if (target) {
            this.applyDamage(player, target, 'laser', PVP_TUNING.laserDps * dt, nowMs, {
              x: hits[0].pointX,
              y: hits[0].pointY,
              z: hits[0].pointZ,
            });
          }
        }
      }
      if (player.move.beamActive) {
        const hits = resolveRayHits(shooter, hurtboxes, PVP_TUNING.beamRange, this.config.teams);
        if (hits[0]) {
          const target = this.players.get(hits[0].id);
          if (target) {
            this.applyDamage(player, target, 'beam', PVP_TUNING.beamDps * dt, nowMs, {
              x: hits[0].pointX,
              y: hits[0].pointY,
              z: hits[0].pointZ,
            });
            if (nowMs - (player.lastActionAt.beamFx ?? 0) > 140) {
              player.lastActionAt.beamFx = nowMs;
              this.pendingEvents.push({
                tick: 0,
                kind: 'beam',
                attacker: player.id,
                target: target.id,
                weapon: 'beam',
                damage: Math.round(PVP_TUNING.beamDps * dt),
                x: hits[0].pointX,
                y: hits[0].pointY,
                z: hits[0].pointZ,
              });
            }
          }
        }
      }
    }
  }

  private applyDamage(
    attacker: ServerPlayer | null,
    target: ServerPlayer,
    weapon: WeaponKind,
    rawAmount: number,
    nowMs: number,
    point?: { x: number; y: number; z: number },
    bypassBudget = false,
  ): number {
    if (!target.alive || !target.connected) return 0;
    if (attacker && isFriendly(attacker.team, target.team, this.config)) return 0;
    if (nowMs < target.invulnUntil) return 0;
    if (!bypassBudget && nowMs < target.spawnProtectUntil) return 0;
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0;

    let amount = Math.min(rawAmount, target.hp);
    let parried = false;
    if (target.move.parryTimer > 0 && weapon !== 'parry') {
      parried = true;
      amount *= PVP_TUNING.parryDamageMult;
    }
    if (!bypassBudget) {
      const allowed = this.ledger.validate(attacker?.id ?? 0, target.id, weapon, amount, nowMs);
      amount = Math.min(amount, allowed);
    }
    if (amount <= 0) return 0;

    const px = point?.x ?? target.move.x;
    const py = point?.y ?? target.move.y + 1.2;
    const pz = point?.z ?? target.move.z;
    target.hp = Math.max(0, target.hp - amount);
    target.lastDamageAt = nowMs;

    this.pendingEvents.push({
      tick: 0,
      kind: 'hit',
      attacker: attacker?.id ?? 0,
      target: target.id,
      weapon,
      damage: amount,
      x: px,
      y: py,
      z: pz,
    });
    if (parried) {
      this.pendingEvents.push({
        tick: 0,
        kind: 'parry',
        attacker: attacker?.id ?? 0,
        target: target.id,
        weapon: 'parry',
        damage: Math.round(amount),
        x: px,
        y: py,
        z: pz,
      });
      if (attacker && nowMs - (target.lastActionAt.parryReflect ?? 0) > 500) {
        target.lastActionAt.parryReflect = nowMs;
        this.applyDamage(target, attacker, 'parry', PVP_TUNING.parryReflect, nowMs, {
          x: attacker.move.x,
          y: attacker.move.y + 1.2,
          z: attacker.move.z,
        });
      }
    }
    if (target.hp <= 0) {
      this.killPlayer(attacker, target, weapon, nowMs, amount, px, py, pz);
      this.checkScoreLimit(nowMs);
    }
    return amount;
  }

  private killPlayer(
    attacker: ServerPlayer | null,
    target: ServerPlayer,
    weapon: WeaponKind,
    nowMs: number,
    damage: number,
    x: number,
    y: number,
    z: number,
  ): void {
    target.alive = false;
    target.deaths += 1;
    target.respawnAt = nowMs + PVP_TUNING.respawnMs;
    target.hp = 0;
    target.move.vx = 0;
    target.move.vz = 0;
    target.inputQueue = [];
    target.actionQueue = [];
    if (attacker && attacker.id !== target.id) {
      attacker.kills += 1;
      if (this.config.teams) {
        this.teamScores[attacker.team] = Math.min(255, (this.teamScores[attacker.team] ?? 0) + 1);
        attacker.score = this.teamScores[attacker.team];
      } else {
        attacker.score += 1;
      }
    }
    this.pendingEvents.push({
      tick: 0,
      kind: 'kill',
      attacker: attacker?.id ?? 0,
      target: target.id,
      weapon,
      damage: Math.round(damage),
      x,
      y,
      z,
    });
    this.touch();
    this.broadcastRoom();
  }

  private respawnPlayer(player: ServerPlayer, nowMs: number): void {
    const slot = (player.id - 1 + player.deaths) % 8;
    this.spawnPlayer(player, nowMs, slot, true);
    this.pendingEvents.push({
      tick: 0,
      kind: 'respawn',
      attacker: player.id,
      target: player.id,
      weapon: 'system',
      damage: 0,
      x: player.move.x,
      y: player.move.y,
      z: player.move.z,
    });
    this.touch();
    this.broadcastRoom();
  }

  private spawnPlayer(player: ServerPlayer, nowMs: number, slot: number, protect: boolean): void {
    const spawn = getSpawnPoint(slot);
    resetMoveState(player.move, spawn.x, spawn.y, spawn.z, spawn.yaw);
    player.hp = player.maxHp;
    player.alive = true;
    player.spawnProtectUntil = protect ? nowMs + PVP_TUNING.spawnProtectMs : nowMs;
    player.invulnUntil = protect ? nowMs + 400 : nowMs;
    player.respawnAt = 0;
    player.lastDamageAt = nowMs;
    player.lastInputSeq = Math.max(0, player.lastInputSeq);
    player.inputQueue = [];
    player.actionQueue = [];
    player.lastCommand = makeZeroCommand(spawn.yaw, 0);
    player.meleeUntil = 0;
  }

  private checkScoreLimit(nowMs: number): void {
    if (this.config.teams) {
      if (this.teamScores[0] >= this.config.scoreLimit || this.teamScores[1] >= this.config.scoreLimit) {
        this.endMatch('score_limit', nowMs);
      }
      return;
    }
    const leader = [...this.players.values()].find((p) => p.score >= this.config.scoreLimit);
    if (leader) this.endMatch('score_limit', nowMs);
  }

  private endMatch(reason: RoomResult['reason'], nowMs: number): void {
    if (this.phase !== 'playing') return;
    this.phase = 'results';
    this.matchEndsAt = nowMs;
    const entries: RoomResultEntry[] = [...this.players.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        score: this.config.teams ? this.teamScores[p.team] ?? 0 : p.score,
        kills: p.kills,
        deaths: p.deaths,
        rank: 0,
      }))
      .sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
    entries.forEach((entry, index) => {
      entry.rank = index + 1;
    });
    let winnerTeam: number | null = null;
    let winnerId: number | null = null;
    if (this.config.teams) {
      if (this.teamScores[0] !== this.teamScores[1]) {
        winnerTeam = this.teamScores[0] > this.teamScores[1] ? 0 : 1;
      }
    } else if (entries.length && (entries.length === 1 || entries[0].score > (entries[1]?.score ?? -1))) {
      winnerId = entries[0].id;
    }
    this.result = { winnerTeam, winnerId, reason, entries };
    this.pendingEvents.push({
      tick: 0,
      kind: 'match_end',
      attacker: winnerId ?? 0,
      target: winnerTeam ?? 0,
      weapon: 'system',
      damage: entries[0]?.score ?? 0,
      x: 0,
      y: 0,
      z: 0,
    });
    for (const player of this.players.values()) {
      player.inputQueue = [];
      player.actionQueue = [];
    }
    this.touch();
    this.broadcastRoom();
  }

  // -------------------------------------------------------------------------
  // Snapshots / events
  // -------------------------------------------------------------------------

  buildSnapshotFor(playerId: number, nowMs: number): Snapshot {
    const viewer = this.players.get(playerId);
    const viewerX = viewer?.move.x ?? 0;
    const viewerZ = viewer?.move.z ?? 0;
    const list: PlayerSnapshot[] = [];
    for (const player of this.players.values()) {
      if (!player.connected && this.phase !== 'playing') continue;
      // Interest management: the cosmic arena is small so this always includes
      // everyone, but it trims traffic automatically if the map grows.
      if (this.phase === 'playing' && viewer) {
        const d = Math.hypot(player.move.x - viewerX, player.move.z - viewerZ);
        if (player.id !== playerId && d > INTEREST_RADIUS) continue;
      }
      list.push(this.playerSnapshot(player, nowMs));
    }
    list.sort((a, b) => a.id - b.id);
    let phaseEndsMs = 0;
    if (this.phase === 'countdown') phaseEndsMs = Math.max(0, this.countdownEndsAt - nowMs);
    else if (this.phase === 'playing') phaseEndsMs = Math.max(0, this.matchEndsAt - nowMs);
    return {
      tick: Math.floor(nowMs / (1000 / LAN_TICK_HZ)) >>> 0,
      serverTimeMs: nowMs,
      phase: this.phase,
      phaseEndsMs,
      selfAckSeq: viewer?.lastInputSeq ?? 0,
      teamScores: [this.teamScores[0], this.teamScores[1]],
      matchFlags: 0,
      players: list,
    };
  }

  private playerSnapshot(player: ServerPlayer, nowMs: number): PlayerSnapshot {
    let state = 0;
    if (player.alive) state |= PLAYER_STATE.ALIVE;
    if (player.move.flying) state |= PLAYER_STATE.FLYING;
    if ((player.lastCommand.buttons & BTN.laser) !== 0 && player.alive) state |= PLAYER_STATE.LASER;
    if (player.move.beamActive) state |= PLAYER_STATE.BEAM_FIRING;
    if (player.move.grounded) state |= PLAYER_STATE.GROUNDED;
    if (player.move.parryTimer > 0) state |= PLAYER_STATE.PARRY;
    if (nowMs < player.spawnProtectUntil) state |= PLAYER_STATE.SPAWN_PROTECT;
    if ((player.lastCommand.buttons & BTN.crouch) !== 0) state |= PLAYER_STATE.CROUCH;

    const speed = Math.hypot(player.move.vx, player.move.vz);
    let anim: number = PLAYER_ANIM.idle;
    if (!player.alive) anim = PLAYER_ANIM.dead;
    else if (player.meleeUntil > nowMs) anim = PLAYER_ANIM.melee;
    else if (player.move.beamActive) anim = PLAYER_ANIM.beamFire;
    else if (player.move.beamCharge > 0.08) anim = PLAYER_ANIM.beamCharge;
    else if (player.move.flying) anim = PLAYER_ANIM.fly;
    else if (player.move.parryTimer > 0) anim = PLAYER_ANIM.parry;
    else if (speed > 2.2) anim = PLAYER_ANIM.run;

    return {
      id: player.id,
      state,
      anim,
      beamCharge: player.move.beamCharge,
      hp: Math.max(0, Math.round(player.hp)),
      x: player.move.x,
      y: player.move.y,
      z: player.move.z,
      yaw: player.move.yaw,
      pitch: player.move.pitch,
      score: player.score,
      kills: player.kills,
      deaths: player.deaths,
      team: player.team,
      respawnSec: player.alive ? 0 : Math.max(0, Math.ceil((player.respawnAt - nowMs) / 1000)),
    };
  }

  drainEvents(): NetEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  debugSimulateHit(fromId: number, targetId: number | undefined, damage: number, nowMs: number): boolean {
    if (!this.allowDebug) return false;
    const attacker = this.players.get(fromId);
    if (!attacker || this.phase !== 'playing') return false;
    const target =
      (targetId ? this.players.get(targetId) : undefined) ??
      [...this.players.values()].find((p) => p.id !== fromId && p.alive);
    if (!target) return false;
    this.applyDamage(attacker, target, 'system', Math.max(1, Math.min(100, damage)), nowMs, undefined, true);
    return true;
  }

  debugRefill(id: number): boolean {
    const player = this.players.get(id);
    if (!player) return false;
    player.hp = player.maxHp;
    player.alive = true;
    player.spawnProtectUntil = 0;
    return true;
  }
}

export interface PublicRoomInfo {
  code: string;
  hostName: string;
  mode: RoomConfig['mode'];
  phase: MatchPhase;
  players: number;
  maxPlayers: number;
}

export class RoomRegistry {
  readonly rooms = new Map<string, LanRoom>();
  private readonly allowDebug: boolean;
  private readonly random: () => number;

  constructor(options: { allowDebug?: boolean; random?: () => number } = {}) {
    this.allowDebug = options.allowDebug !== false;
    this.random = options.random ?? Math.random;
  }

  create(config: RoomConfig, preferredCode?: string): LanRoom {
    let code = preferredCode ? preferredCode.toUpperCase() : '';
    if (!code || this.rooms.has(code)) {
      let guard = 0;
      do {
        code = generateRoomCode(this.random);
        guard += 1;
      } while (this.rooms.has(code) && guard < 64);
    }
    const room = new LanRoom(code, config, { allowDebug: this.allowDebug, random: this.random });
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): LanRoom | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  remove(code: string): void {
    this.rooms.delete(code.toUpperCase());
  }

  list(): PublicRoomInfo[] {
    return [...this.rooms.values()]
      .filter((room) => room.connectedPlayers.length > 0)
      .map((room) => ({
        code: room.code,
        hostName: room.players.get(room.hostId)?.name ?? 'HOST',
        mode: room.config.mode,
        phase: room.phase,
        players: room.connectedPlayers.length,
        maxPlayers: maxPlayersForConfig(room.config),
      }));
  }

  tickAll(dtSec: number, nowMs: number): void {
    for (const [code, room] of [...this.rooms.entries()]) {
      room.tick(dtSec, nowMs);
      const allGone = room.connectedPlayers.length === 0;
      if (allGone && room.emptySince === 0) room.emptySince = nowMs;
      if (room.emptySince > 0 && nowMs - room.emptySince > EMPTY_ROOM_TTL_MS) {
        this.rooms.delete(code);
      }
    }
  }
}

export function makeFakeSink(messages: Array<string | ArrayBuffer | Uint8Array>): PeerSink {
  return {
    send(data) {
      messages.push(data);
    },
    bufferedAmount() {
      return 0;
    },
  };
}

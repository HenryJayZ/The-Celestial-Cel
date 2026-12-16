/**
 * LAN room client: join/reconnect, binary input, client prediction, server
 * reconciliation, snapshot interpolation and match event plumbing.
 *
 * React must never subscribe to per-packet data. `onState` only fires for
 * low-frequency room changes; the arena reads live transforms directly at
 * frame rate and the HUD polls a 4 Hz summary.
 */

import {
  BTN,
  DEFAULT_ROOM_CONFIG,
  ErrorTextMessage,
  LAN_PROTOCOL_VERSION,
  LAN_SERVER_PORT,
  LAN_TICK_MS,
  LAN_TICK_HZ,
  MatchPhase,
  NetEvent,
  PlayerSnapshot,
  RoomConfig,
  RoomResult,
  RoomTextMessage,
  RosterPlayer,
  ServerTextMessage,
  Snapshot,
  WelcomeTextMessage,
  decodeEvent,
  decodePong,
  decodeSnapshot,
  encodeAction,
  encodeInput,
  encodePing,
  sanitizePlayerName,
  sanitizeRoomCode,
} from './protocol';
import {
  MoveCommand,
  MoveState,
  PVP_TUNING,
  createMoveState,
  stepMovement,
} from './movement';
import {
  InterpolatedFrame,
  InterpolatedPlayer,
  SnapshotInterpolationBuffer,
  decoratePlayer,
  getPlayerById,
} from './snapshotBuffer';
import { LanTransport, LanTransportOptions, TransportLike, TransportStats } from './transport';

export type LanClientStatus =
  | 'connecting'
  | 'lobby'
  | 'countdown'
  | 'playing'
  | 'results'
  | 'disconnected'
  | 'error';

export interface LanClientOptions {
  serverUrl: string;
  roomCode?: string;
  playerName: string;
  create?: boolean;
  config?: RoomConfig;
  onState: (state: LanClientState) => void;
  onEvent?: (event: NetEvent) => void;
  onPhaseChange?: (phase: MatchPhase) => void;
  /**
   * Optional wire adapter. LAN sessions leave this unset (WebSocket transport
   * to the LAN server); ONLINE sessions inject a PeerJS data-channel transport
   * or an in-memory loopback. Netcode/arena/HUD stay identical.
   */
  transportFactory?: (options: LanTransportOptions) => TransportLike;
}

export interface LanClientState {
  status: LanClientStatus;
  connected: boolean;
  roomCode: string;
  selfId: number;
  hostId: number;
  isHost: boolean;
  phase: MatchPhase;
  config: RoomConfig;
  players: RosterPlayer[];
  teamScores: [number, number];
  result: RoomResult | null;
  matchId: number;
  latencyMs: number;
  error: string;
  serverUrl: string;
  selfName: string;
}

interface HistoryEntry {
  seq: number;
  cmd: MoveCommand;
  dt: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  flying: boolean;
  grounded: boolean;
  beamCharge: number;
  beamActive: boolean;
}

export interface LanHudSnapshot {
  phase: MatchPhase;
  timeLeftSec: number;
  self: PlayerSnapshot | null;
  players: InterpolatedPlayer[];
  teamScores: [number, number];
  latencyMs: number;
  matchId: number;
  result: RoomResult | null;
  alive: boolean;
  respawnSec: number;
}

export interface LanDebugState {
  roomCode: string;
  selfId: number;
  phase: MatchPhase;
  connected: boolean;
  players: Array<{
    id: number;
    name: string;
    team: number;
    host: boolean;
    connected: boolean;
    hp: number;
    alive: boolean;
    x: number;
    y: number;
    z: number;
    kills: number;
    deaths: number;
    score: number;
    snapshotState: number;
    respawnSec: number;
  }>;
  remoteCount: number;
  rttMs: number;
  tick: number;
  snapshots: number;
  bytesIn: number;
  bytesOut: number;
  interpolationDelayMs: number;
  local: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    flying: boolean;
    hp: number;
    pitch: number;
    buttons: number;
    ackSeq: number;
    inputSeq: number;
  };
  result: RoomResult | null;
}

const LOCAL_TOKEN_PREFIX = 'cel_lan_token_';
const NAME_KEY = 'cel_lan_name';
const SERVER_KEY = 'cel_lan_server';

export function loadLanPlayerName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLanPlayerName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, sanitizePlayerName(name));
  } catch {
    /* private mode */
  }
}

export function normalizeServerBase(raw: string): string {
  let text = (raw ?? '').trim().replace(/\s+/g, '');
  if (!text) return '';
  // A pasted socket URL is the same host: downgrade ws→http so the health probe
  // and the transport both accept it.
  text = text.replace(/^wss?:\/\//i, (match) => (match.toLowerCase() === 'wss://' ? 'https://' : 'http://'));
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  text = text.replace(/\/ws\/?$/i, '');
  text = text.replace(/[?#].*$/, '');
  return text.replace(/\/+$/, '');
}

/**
 * True when the page is running inside the Capacitor Android/iOS WebView.
 * The shell serves the bundle from `http(s)://localhost`, which is the phone
 * itself — so loopback must never be treated as the LAN host there.
 */
export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string; platform?: string };
    }
  ).Capacitor;
  if (cap) {
    try {
      if (typeof cap.isNativePlatform === 'function') {
        if (cap.isNativePlatform()) return true;
      } else if (typeof cap.getPlatform === 'function') {
        if (cap.getPlatform() !== 'web') return true;
      } else if (typeof cap.platform === 'string' && cap.platform !== 'web') {
        return true;
      }
    } catch {
      /* treat a throwing bridge as web */
    }
  }
  const protocol = window.location.protocol;
  return protocol === 'capacitor:' || protocol === 'file:' || protocol === 'ionic:';
}

export function loadSavedLanServer(): string {
  try {
    return normalizeServerBase(localStorage.getItem(SERVER_KEY) || '');
  } catch {
    return '';
  }
}

/** Persist the host PC address so the next app launch skips the typing step. */
export function rememberLanServer(url: string): void {
  const base = normalizeServerBase(url);
  try {
    if (base) localStorage.setItem(SERVER_KEY, base);
    else localStorage.removeItem(SERVER_KEY);
  } catch {
    /* private mode / storage disabled */
  }
}

function isLoopbackHost(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    !value ||
    value === 'localhost' ||
    value === '127.0.0.1' ||
    value === '0.0.0.0' ||
    value === '::1' ||
    value.endsWith('.localhost')
  );
}

export function getDefaultLanServerBase(): string {
  if (typeof window === 'undefined') return `http://127.0.0.1:${LAN_SERVER_PORT}`;

  // 1. Explicit ?server= always wins (QR deep links, manual sharing).
  const params = new URLSearchParams(window.location.search);
  const fromQuery = normalizeServerBase(params.get('server') ?? '');
  if (fromQuery) return fromQuery;

  const saved = loadSavedLanServer();
  const host = window.location.hostname || '';

  // 2. Native shell: the origin is localhost = this phone. Only a remembered PC
  //    address is meaningful; returning '' makes the lobby ask for the host IP
  //    instead of silently connecting to the phone itself.
  if (isNativeShell()) return saved;

  // 3. Browser served from a real LAN address: that address is the host PC.
  if (!isLoopbackHost(host)) return `http://${host}:${LAN_SERVER_PORT}`;

  // 4. Desktop browser on localhost: the PC showing this page hosts the game.
  return `http://127.0.0.1:${LAN_SERVER_PORT}`;
}

function clampPitch(v: number): number {
  return Math.max(-1.3, Math.min(1.3, v));
}

export class LanClient {
  readonly transport: TransportLike;
  readonly buffer = new SnapshotInterpolationBuffer();

  status: LanClientStatus = 'connecting';
  connected = false;
  roomCode: string;
  selfId = 0;
  hostId = 0;
  phase: MatchPhase = 'lobby';
  config: RoomConfig;
  players: RosterPlayer[] = [];
  teamScores: [number, number] = [0, 0];
  result: RoomResult | null = null;
  matchId = 0;
  error = '';
  latencyMs = 0;
  private rttSamples: number[] = [];
  tick = 0;
  snapshotCount = 0;
  serverTimeMs = 0;
  lastAckSeq = 0;

  local: MoveState = createMoveState();
  readonly playerName: string;

  private token = '';
  private predictionReady = false;
  private accumulator = 0;
  private inputSeq = 0;
  private actionSeq = 0;
  private history: HistoryEntry[] = [];
  private lastTickAt = 0;
  private lastPingAt = 0;
  private lastStateNotify = 0;
  private lastEventAt = 0;
  private moveX = 0;
  private moveY = 0;
  private yaw = 0;
  private pitch = 0;
  private buttonsHeld = new Set<number>();
  private flyingWanted = false;
  private liftUntil = 0;
  private paused = false;
  private lastSelfSnapshot: PlayerSnapshot | null = null;
  private latestFrame: InterpolatedFrame | null = null;
  private intentionalLeave = false;
  private joinedOnce = false;
  private localActionAt = 0;
  private localActionKind: 'melee' | 'smash' | 'dodge' | null = null;

  constructor(private readonly options: LanClientOptions) {
    this.playerName = sanitizePlayerName(options.playerName);
    this.roomCode = sanitizeRoomCode(options.roomCode);
    this.config = options.config ?? DEFAULT_ROOM_CONFIG;
    const transportOptions: LanTransportOptions = {
      onOpen: (reconnected) => this.handleOpen(reconnected),
      onClose: (code, reason) => this.handleClose(code, reason),
      onMessage: (data) => this.handleMessage(data),
      onError: (message) => {
        this.error = message;
        this.notifyState(true);
      },
    };
    this.transport = options.transportFactory
      ? options.transportFactory(transportOptions)
      : new LanTransport(normalizeServerBase(options.serverUrl), transportOptions);
  }

  get isHost(): boolean {
    return this.selfId !== 0 && this.selfId === this.hostId;
  }

  get isOpen(): boolean {
    return this.transport.isOpen;
  }

  get transportStats(): TransportStats {
    return this.transport.stats;
  }

  start(): void {
    this.intentionalLeave = false;
    this.status = 'connecting';
    this.notifyState(true);
    this.transport.connect();
  }

  leave(): void {
    this.intentionalLeave = true;
    if (this.transport.isOpen) this.transport.sendJson({ t: 'leave' });
    this.transport.close();
    this.status = 'disconnected';
    this.connected = false;
    this.notifyState(true);
  }

  // -------------------------------------------------------------------------
  // Connection / room lifecycle
  // -------------------------------------------------------------------------

  private handleOpen(reconnected: boolean): void {
    this.connected = true;
    this.error = reconnected ? 'Reconnected to LAN room' : '';
    if (this.roomCode) {
      this.token = this.readToken(this.roomCode);
    }
    this.transport.sendJson({
      t: 'join',
      version: LAN_PROTOCOL_VERSION,
      room: this.roomCode,
      name: this.playerName,
      token: this.token || undefined,
      create: Boolean(this.options.create) && !this.joinedOnce,
      config: this.options.config,
      reconnect: reconnected,
    });
    this.transport.send(encodePing(performance.now()));
    this.lastPingAt = performance.now();
    this.status = 'connecting';
    this.notifyState(true);
  }

  private handleClose(code: number, reason: string): void {
    this.connected = false;
    this.predictionReady = false;
    this.buttonsHeld.clear();
    this.moveX = 0;
    this.moveY = 0;
    if (this.intentionalLeave) {
      this.status = 'disconnected';
    } else {
      this.status = 'disconnected';
      this.error = reason || (code === 1006 ? 'LAN server unreachable - retrying' : 'Disconnected - reconnecting');
    }
    this.notifyState(true);
  }

  private handleMessage(data: string | ArrayBuffer): void {
    if (typeof data === 'string') {
      let parsed: ServerTextMessage | null = null;
      try {
        parsed = JSON.parse(data) as ServerTextMessage;
      } catch {
        return;
      }
      this.handleText(parsed);
      return;
    }
    const bytes = new Uint8Array(data);
    if (bytes.byteLength === 0) return;
    try {
      switch (bytes[0]) {
        case 1: {
          const snap = decodeSnapshot(bytes);
          this.handleSnapshot(snap);
          break;
        }
        case 2: {
          const pong = decodePong(bytes);
          const rtt = Math.max(0, performance.now() - pong.clientTimeMs);
          this.rttSamples.push(rtt);
          if (this.rttSamples.length > 8) this.rttSamples.shift();
          // Use the best recent sample: a stalled renderer should not make a
          // 2 ms Wi-Fi link look like a 3000 ms one. Loss/jitter still show up
          // through interpolation delay and the reconnect banner.
          this.latencyMs = Math.min(...this.rttSamples);
          this.serverTimeMs = pong.serverTimeMs;
          this.tick = pong.tick;
          break;
        }
        case 3: {
          const ev = decodeEvent(bytes);
          this.lastEventAt = performance.now();
          this.options.onEvent?.(ev);
          break;
        }
        default:
          break;
      }
    } catch {
      // Ignore malformed frames; a hostile LAN peer must not crash the client.
    }
  }

  private handleText(message: ServerTextMessage): void {
    if (message.t === 'error') {
      const err = message as ErrorTextMessage;
      this.error = err.message;
      this.status = 'error';
      this.notifyState(true);
      return;
    }
    if (message.t === 'welcome') {
      const welcome = message as WelcomeTextMessage;
      this.selfId = welcome.playerId;
      this.roomCode = welcome.code;
      this.token = welcome.token;
      this.writeToken(welcome.code, welcome.token);
      this.joinedOnce = true;
      this.applyRoom(welcome.room, true);
      return;
    }
    if (message.t === 'room') {
      this.applyRoom(message as RoomTextMessage, false);
    }
  }

  private applyRoom(room: RoomTextMessage, fromWelcome: boolean): void {
    const previousPhase = this.phase;
    this.roomCode = room.code;
    this.hostId = room.hostId;
    this.config = room.config;
    this.players = room.players;
    this.phase = room.phase;
    this.teamScores = room.teamScores ?? [0, 0];
    this.result = room.result;
    this.matchId = room.matchId;
    if (this.phase === 'lobby') {
      this.status = 'lobby';
      this.predictionReady = false;
      this.history = [];
    } else if (this.phase === 'countdown') {
      this.status = 'countdown';
    } else if (this.phase === 'playing') {
      this.status = 'playing';
    } else {
      this.status = 'results';
    }
    if (fromWelcome || previousPhase !== this.phase) {
      this.options.onPhaseChange?.(this.phase);
    }
    this.notifyState(true);
  }

  private readToken(code: string): string {
    try {
      return sessionStorage.getItem(`${LOCAL_TOKEN_PREFIX}${code}`) || '';
    } catch {
      return '';
    }
  }

  private writeToken(code: string, token: string): void {
    try {
      sessionStorage.setItem(`${LOCAL_TOKEN_PREFIX}${code}`, token);
    } catch {
      /* private mode */
    }
  }

  private notifyState(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastStateNotify < 240) return;
    this.lastStateNotify = now;
    this.options.onState(this.getState());
  }

  getState(): LanClientState {
    return {
      status: this.status,
      connected: this.connected,
      roomCode: this.roomCode,
      selfId: this.selfId,
      hostId: this.hostId,
      isHost: this.isHost,
      phase: this.phase,
      config: this.config,
      players: this.players,
      teamScores: this.teamScores,
      result: this.result,
      matchId: this.matchId,
      latencyMs: Math.round(this.latencyMs),
      error: this.error,
      serverUrl: normalizeServerBase(this.options.serverUrl),
      selfName: this.playerName,
    };
  }

  setReady(ready: boolean): void {
    this.transport.sendJson({ t: 'ready', ready });
  }

  setConfig(config: RoomConfig): void {
    this.config = config;
    this.transport.sendJson({ t: 'config', config });
  }

  startMatch(): void {
    this.transport.sendJson({ t: 'start' });
  }

  requestRematch(): void {
    this.transport.sendJson({ t: 'rematch' });
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  setMove(x: number, y: number): void {
    this.moveX = Math.max(-1, Math.min(1, x));
    this.moveY = Math.max(-1, Math.min(1, y));
  }

  setLook(yaw: number, pitch: number): void {
    this.yaw = Math.max(-Math.PI, Math.min(Math.PI, Number.isFinite(yaw) ? yaw : 0));
    this.pitch = clampPitch(Number.isFinite(pitch) ? pitch : 0);
  }

  addLook(dx: number, dy: number, sensitivity = 0.0024): void {
    this.yaw -= dx * sensitivity;
    this.pitch = clampPitch(this.pitch - dy * sensitivity);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }

  setHeld(action: 'jump' | 'crouch' | 'laser' | 'beam' | 'parry' | 'sprint', active: boolean): void {
    const bit =
      action === 'jump'
        ? BTN.jump
        : action === 'crouch'
          ? BTN.crouch
          : action === 'laser'
            ? BTN.laser
            : action === 'beam'
              ? BTN.beam
              : action === 'parry'
                ? BTN.parry
                : BTN.sprint;
    if (active) this.buttonsHeld.add(bit);
    else this.buttonsHeld.delete(bit);
  }

  clearHeld(): void {
    this.buttonsHeld.clear();
    this.moveX = 0;
    this.moveY = 0;
    this.flyingWanted = false;
  }

  toggleFlight(): void {
    this.flyingWanted = !this.flyingWanted;
    if (this.flyingWanted) {
      // Give the player an immediate lift so a grounded toggle actually flies.
      this.liftUntil = performance.now() + 280;
    }
  }

  get flightRequested(): boolean {
    return this.flyingWanted;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.clearHeld();
  }

  requestAction(kind: 'melee' | 'smash' | 'dodge'): void {
    if (!this.transport.isOpen || this.phase !== 'playing') return;
    if (kind === 'melee' && performance.now() - this.localActionAt < 260) return;
    this.localActionAt = performance.now();
    this.localActionKind = kind;
    this.actionSeq += 1;
    this.transport.send(
      encodeAction({
        seq: this.actionSeq,
        kind,
        yaw: this.local.yaw,
        pitch: this.local.pitch,
        px: this.local.x,
        py: this.local.y,
        pz: this.local.z,
      }),
    );
  }

  get lastAction(): { kind: 'melee' | 'smash' | 'dodge' | null; at: number } {
    return { kind: this.localActionKind, at: this.localActionAt };
  }

  // -------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------

  update(dtSec: number, nowMs: number): void {
    if (this.transport.isOpen && nowMs - this.lastPingAt >= 1000) {
      this.lastPingAt = nowMs;
      this.transport.send(encodePing(nowMs));
    }

    if (this.phase === 'playing' && !this.paused && this.predictionReady) {
      this.accumulator += Math.min(0.25, Math.max(0, dtSec));
      const step = 1 / LAN_TICK_HZ;
      let guard = 0;
      while (this.accumulator >= step && guard < 4) {
        this.accumulator -= step;
        this.predictStep(nowMs);
        guard += 1;
      }
      if (guard === 4) this.accumulator = 0;
    } else {
      this.accumulator = 0;
    }

    this.latestFrame = this.buffer.sample(nowMs);
    this.tick = Math.max(this.tick, this.latestFrame ? Math.max(0, this.snapshotTick) : this.tick);
  }

  private command(): MoveCommand {
    let buttons = 0;
    for (const bit of this.buttonsHeld) buttons |= bit;
    if (this.flyingWanted) buttons |= BTN.flying;
    if (performance.now() < this.liftUntil) buttons |= BTN.jump;
    return {
      moveX: this.moveX,
      moveY: this.moveY,
      yaw: this.yaw,
      pitch: this.pitch,
      buttons,
    };
  }

  private predictStep(nowMs: number): void {
    this.inputSeq += 1;
    const seq = this.inputSeq;
    const cmd = this.command();
    stepMovement(this.local, cmd, 1 / LAN_TICK_HZ);
    this.history.push({
      seq,
      cmd,
      dt: 1 / LAN_TICK_HZ,
      x: this.local.x,
      y: this.local.y,
      z: this.local.z,
      vx: this.local.vx,
      vy: this.local.vy,
      vz: this.local.vz,
      yaw: this.local.yaw,
      flying: this.local.flying,
      grounded: this.local.grounded,
      beamCharge: this.local.beamCharge,
      beamActive: this.local.beamActive,
    });
    if (this.history.length > 240) this.history.splice(0, this.history.length - 240);
    this.transport.send(
      encodeInput({
        seq,
        moveX: cmd.moveX,
        moveY: cmd.moveY,
        yaw: cmd.yaw,
        pitch: cmd.pitch,
        buttons: cmd.buttons,
        px: this.local.x,
        py: this.local.y,
        pz: this.local.z,
      }),
    );
    void nowMs;
  }

  private snapshotTick = 0;

  private handleSnapshot(snap: Snapshot): void {
    const now = performance.now();
    this.snapshotCount += 1;
    this.tick = snap.tick;
    this.lastAckSeq = snap.selfAckSeq;
    this.snapshotTick = snap.tick;
    this.buffer.updateClock(snap.serverTimeMs, now, this.latencyMs);
    this.buffer.push(snap, now);
    this.teamScores = snap.teamScores;

    const self = snap.players.find((p) => p.id === this.selfId) ?? null;
    this.lastSelfSnapshot = self;
    if (!self) return;

    if (snap.phase === 'playing' && (self.state & 1) === 0) {
      // Dead: stop predicting so the respawn snapshot cleanly resets us.
      this.predictionReady = false;
    }

    if (snap.phase === 'playing' && snap.phaseEndsMs > 0) {
      if (!this.predictionReady && (self.state & 1) !== 0) {
        this.local = createMoveState({
          x: self.x,
          y: self.y,
          z: self.z,
          yaw: self.yaw,
          pitch: self.pitch,
          grounded: (self.state & 16) !== 0,
          flying: (self.state & 2) !== 0,
        });
        this.predictionReady = true;
        this.history = [];
        this.accumulator = 0;
      } else if (this.predictionReady) {
        this.reconcile(self, snap.selfAckSeq, snap.phase === 'playing');
      }
    } else if (snap.phase !== 'playing') {
      this.predictionReady = false;
      this.local.x = self.x;
      this.local.y = self.y;
      this.local.z = self.z;
    }
  }

  private reconcile(self: PlayerSnapshot, ackSeq: number, playing: boolean): void {
    if (!playing) return;
    let idx = -1;
    for (let i = this.history.length - 1; i >= 0; i -= 1) {
      if (this.history[i].seq === ackSeq) {
        idx = i;
        break;
      }
    }
    if (idx < 0) {
      // Snapshot older than our buffered history: ignore unless we drifted far.
      const err = Math.hypot(self.x - this.local.x, self.y - this.local.y, self.z - this.local.z);
      if (err > 6) {
        this.local.x = self.x;
        this.local.y = self.y;
        this.local.z = self.z;
      }
      return;
    }
    const entry = this.history[idx];
    const dx = self.x - entry.x;
    const dy = self.y - entry.y;
    const dz = self.z - entry.z;
    const err = Math.hypot(dx, dy, dz);
    if (err < 0.06) return;

    if (err > 2.0) {
      // Hard authoritative resync: adopt server position, then replay every
      // command the server has not acknowledged yet.
      this.local.x = self.x;
      this.local.y = self.y;
      this.local.z = self.z;
      this.local.vx = entry.vx;
      this.local.vy = entry.vy;
      this.local.vz = entry.vz;
      this.local.grounded = (self.state & 16) !== 0;
      this.local.flying = (self.state & 2) !== 0;
      this.local.beamCharge = self.beamCharge;
      const replay = this.history.slice(idx + 1);
      this.history = this.history.slice(0, idx + 1);
      for (const frame of replay) {
        stepMovement(this.local, frame.cmd, frame.dt);
        this.history.push({
          ...frame,
          x: this.local.x,
          y: this.local.y,
          z: this.local.z,
          vx: this.local.vx,
          vy: this.local.vy,
          vz: this.local.vz,
          yaw: this.local.yaw,
          flying: this.local.flying,
          grounded: this.local.grounded,
          beamCharge: this.local.beamCharge,
          beamActive: this.local.beamActive,
        });
      }
      return;
    }

    // Small disagreement: blend position to hide LAN jitter without rubber-banding.
    const blend = 0.22;
    this.local.x += dx * blend;
    this.local.y += dy * blend;
    this.local.z += dz * blend;
  }

  private interpolateHistory(): MoveState {
    if (this.history.length < 2 || this.phase !== 'playing') return this.local;
    const a = this.history[this.history.length - 2];
    const b = this.history[this.history.length - 1];
    const alpha = Math.max(0, Math.min(1, this.accumulator / (1 / LAN_TICK_HZ)));
    return {
      ...this.local,
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      z: a.z + (b.z - a.z) * alpha,
    };
  }

  // -------------------------------------------------------------------------
  // Public read APIs for the arena / HUD
  // -------------------------------------------------------------------------

  getLocalRenderState(): MoveState {
    return this.interpolateHistory();
  }

  getLatestFrame(): InterpolatedFrame | null {
    if (!this.latestFrame) this.latestFrame = this.buffer.sample(performance.now());
    return this.latestFrame;
  }

  getRemotePlayers(): InterpolatedFrame['players'] {
    const frame = this.getLatestFrame();
    return frame ? frame.players.filter((p) => p.id !== this.selfId) : [];
  }

  getSelfSnapshot(): PlayerSnapshot | null {
    return this.lastSelfSnapshot;
  }

  getPlayerSnapshot(id: number): InterpolatedFrame['players'][number] | null {
    return getPlayerById(this.getLatestFrame(), id);
  }

  getHudSnapshot(): LanHudSnapshot {
    const frame = this.getLatestFrame();
    const self = frame?.players.find((p) => p.id === this.selfId) ?? null;
    return {
      phase: this.phase,
      timeLeftSec: Math.max(0, Math.round((frame?.phaseEndsMs ?? 0) / 1000)),
      self: self ? { ...self } : this.lastSelfSnapshot,
      players: frame ? frame.players : this.lastSelfSnapshot ? [decoratePlayer(this.lastSelfSnapshot)] : [],
      teamScores: this.teamScores,
      latencyMs: Math.round(this.latencyMs),
      matchId: this.matchId,
      result: this.result,
      alive: self ? self.alive : false,
      respawnSec: self?.respawnSec ?? 0,
    };
  }

  getDebugState(): LanDebugState {
    const frame = this.getLatestFrame();
    const self = frame?.players.find((p) => p.id === this.selfId) ?? null;
    const remote = frame ? frame.players.filter((p) => p.id !== this.selfId) : [];
    return {
      roomCode: this.roomCode,
      selfId: this.selfId,
      phase: this.phase,
      connected: this.connected,
      players: this.players.map((p) => {
        const snap = frame?.players.find((sp) => sp.id === p.id);
        return {
          id: p.id,
          name: p.name,
          team: p.team,
          host: p.host,
          connected: p.connected,
          hp: snap?.hp ?? 0,
          alive: snap?.alive ?? false,
          x: snap?.x ?? 0,
          y: snap?.y ?? 0,
          z: snap?.z ?? 0,
          kills: p.kills,
          deaths: p.deaths,
          score: p.score,
          snapshotState: snap?.state ?? 0,
          respawnSec: snap?.respawnSec ?? 0,
        };
      }),
      remoteCount: remote.length,
      rttMs: Math.round(this.latencyMs),
      tick: this.tick,
      snapshots: this.snapshotCount,
      bytesIn: this.transport.stats.bytesIn,
      bytesOut: this.transport.stats.bytesOut,
      interpolationDelayMs: Math.round(this.buffer.interpolationDelayMs),
      local: {
        x: Number(this.local.x.toFixed(2)),
        y: Number(this.local.y.toFixed(2)),
        z: Number(this.local.z.toFixed(2)),
        yaw: Number(this.local.yaw.toFixed(3)),
        flying: this.local.flying,
        hp: self?.hp ?? 0,
        pitch: Number(this.pitch.toFixed(3)),
        buttons: this.command().buttons,
        ackSeq: this.lastAckSeq,
        inputSeq: this.inputSeq,
      },
      result: this.result,
    };
  }

  debugForceStart(): void {
    this.transport.sendJson({ t: 'debug_force_start' });
  }

  debugSimulateHit(targetId?: number, damage = 30): void {
    this.transport.sendJson({ t: 'debug_hit', targetId, damage });
  }

  dispose(): void {
    this.leave();
    this.options.onState(this.getState());
  }
}

export { LAN_TICK_MS, PVP_TUNING };

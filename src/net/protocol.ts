/**
 * Shared LAN protocol for The Celestial Cel PVP.
 *
 * This module is intentionally DOM-free and Node-free so the exact same code
 * runs in the browser client, the dedicated LAN server, and unit tests.
 *
 * Wire format
 * -----------
 * Text frames carry low-frequency lobby/room JSON.
 * Binary frames carry high-frequency game data:
 *   C2S 1 INPUT  17 bytes
 *   C2S 2 ACTION 15 bytes
 *   C2S 3 PING    8 bytes
 *   S2C 1 SNAPSHOT (23 + 17 * playerCount) bytes
 *   S2C 2 PONG   20 bytes
 *   S2C 3 EVENT  14 bytes
 *
 * All multi-byte integers are little-endian. Positions are quantised to 2 cm
 * (signed 16-bit), yaw to 1/65536 turn, pitch to 1/127 of the [-1.3, 1.3] rad
 * look clamp. That keeps an 8-player 30 Hz snapshot under ~160 bytes while
 * retaining sub-centimetre interpolation smoothness.
 */

export const LAN_PROTOCOL_VERSION = 1;
export const LAN_TICK_HZ = 30;
export const LAN_TICK_MS = 1000 / LAN_TICK_HZ;
export const LAN_MAX_PLAYERS = 8;
export const LAN_ARENA_RADIUS = 62;
export const LAN_SERVER_PORT = 3199;
export const LAN_CLIENT_DEV_PORT = 3200;

export const LAN_PLAYER_COLORS = [
  0xff3d61, 0x38bdf8, 0xa855f7, 0x34d399, 0xfbbf24, 0xf472b6, 0x22d3ee, 0xf97316,
] as const;

export type MatchMode = 'duel' | 'ffa' | 'tdm';
export type MatchPhase = 'lobby' | 'countdown' | 'playing' | 'results';

export interface RoomConfig {
  mode: MatchMode;
  scoreLimit: number;
  durationSec: number;
  teams: boolean;
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  mode: 'ffa',
  scoreLimit: 10,
  durationSec: 240,
  teams: false,
};

export function sanitizeRoomConfig(input: Partial<RoomConfig> | null | undefined): RoomConfig {
  const mode: MatchMode =
    input?.mode === 'duel' || input?.mode === 'tdm' || input?.mode === 'ffa'
      ? input.mode
      : DEFAULT_ROOM_CONFIG.mode;
  const rawScore = Number(input?.scoreLimit);
  const rawDuration = Number(input?.durationSec);
  return {
    mode,
    teams: mode === 'tdm' ? true : mode === 'duel' ? false : Boolean(input?.teams),
    scoreLimit: Number.isFinite(rawScore) ? Math.max(3, Math.min(50, Math.round(rawScore))) : DEFAULT_ROOM_CONFIG.scoreLimit,
    durationSec: Number.isFinite(rawDuration)
      ? Math.max(60, Math.min(900, Math.round(rawDuration)))
      : DEFAULT_ROOM_CONFIG.durationSec,
  };
}

export function maxPlayersForConfig(config: RoomConfig): number {
  return config.mode === 'duel' ? 2 : LAN_MAX_PLAYERS;
}

export function sanitizePlayerName(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return text || 'CEL';
}

export function sanitizeRoomCode(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5);
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(random: () => number = Math.random, length = 4): string {
  const size = Math.max(1, Math.min(8, Math.round(Number.isFinite(length) ? length : 4)));
  let out = '';
  for (let i = 0; i < size; i += 1) {
    out += ROOM_ALPHABET[Math.floor(random() * ROOM_ALPHABET.length)] ?? 'A';
  }
  return out;
}

// ---------------------------------------------------------------------------
// Buttons / state flags
// ---------------------------------------------------------------------------

export const BTN = {
  jump: 1 << 0,
  crouch: 1 << 1,
  laser: 1 << 2,
  beam: 1 << 3,
  parry: 1 << 4,
  sprint: 1 << 5,
  flying: 1 << 6,
} as const;

export const PLAYER_STATE = {
  ALIVE: 1 << 0,
  FLYING: 1 << 1,
  LASER: 1 << 2,
  BEAM_FIRING: 1 << 3,
  GROUNDED: 1 << 4,
  PARRY: 1 << 5,
  SPAWN_PROTECT: 1 << 6,
  CROUCH: 1 << 7,
} as const;

export const PLAYER_ANIM = {
  idle: 0,
  run: 1,
  fly: 2,
  melee: 3,
  beamCharge: 4,
  beamFire: 5,
  dead: 6,
  parry: 7,
} as const;

export type PlayerAnimId = (typeof PLAYER_ANIM)[keyof typeof PLAYER_ANIM];

export type ActionKind = 'melee' | 'smash' | 'dodge';
export const ACTION_IDS: Record<ActionKind, number> = { melee: 1, smash: 2, dodge: 3 };
export const ACTION_BY_ID: Record<number, ActionKind> = { 1: 'melee', 2: 'smash', 3: 'dodge' };

export type WeaponKind = 'laser' | 'beam' | 'melee' | 'smash' | 'parry' | 'system';
export const WEAPON_IDS: Record<WeaponKind, number> = {
  system: 0,
  laser: 1,
  beam: 2,
  melee: 3,
  smash: 4,
  parry: 5,
};
export const WEAPON_BY_ID: Record<number, WeaponKind> = {
  0: 'system',
  1: 'laser',
  2: 'beam',
  3: 'melee',
  4: 'smash',
  5: 'parry',
};

// ---------------------------------------------------------------------------
// High-frequency types
// ---------------------------------------------------------------------------

export interface NetInput {
  seq: number;
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  buttons: number;
  /** Client-predicted position, used only for anti-teleport auditing. */
  px: number;
  py: number;
  pz: number;
}

export interface NetAction {
  seq: number;
  kind: ActionKind;
  yaw: number;
  pitch: number;
  px: number;
  py: number;
  pz: number;
}

export interface PlayerSnapshot {
  id: number;
  state: number;
  anim: number;
  beamCharge: number;
  hp: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  score: number;
  kills: number;
  deaths: number;
  team: number;
  /** Seconds until respawn; 0 when alive. */
  respawnSec: number;
}

export interface Snapshot {
  tick: number;
  serverTimeMs: number;
  phase: MatchPhase;
  phaseEndsMs: number;
  selfAckSeq: number;
  teamScores: [number, number];
  matchFlags: number;
  players: PlayerSnapshot[];
}

export interface NetEvent {
  tick: number;
  kind: 'hit' | 'kill' | 'respawn' | 'melee' | 'smash' | 'dodge' | 'beam' | 'parry' | 'match_start' | 'match_end' | 'countdown' | 'correction';
  attacker: number;
  target: number;
  weapon: WeaponKind;
  damage: number;
  x: number;
  y: number;
  z: number;
}

export const C2S_OP = { INPUT: 1, ACTION: 2, PING: 3 } as const;
export const S2C_OP = { SNAPSHOT: 1, PONG: 2, EVENT: 3 } as const;

// ---------------------------------------------------------------------------
// Quantisation helpers
// ---------------------------------------------------------------------------

const POS_SCALE = 50; // 2 cm
const PITCH_LIMIT = 1.3;
const TWO_PI = Math.PI * 2;

export function normalizeAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  let a = angle % TWO_PI;
  if (a > Math.PI) a -= TWO_PI;
  if (a < -Math.PI) a += TWO_PI;
  return a;
}

export function quantizePos(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-32760, Math.min(32760, Math.round(v * POS_SCALE)));
}

export function dequantizePos(v: number): number {
  return v / POS_SCALE;
}

export function quantizeYaw(yaw: number): number {
  return Math.round((normalizeAngle(yaw) + Math.PI) / TWO_PI * 65535) & 0xffff;
}

export function dequantizeYaw(q: number): number {
  return (q / 65535) * TWO_PI - Math.PI;
}

export function quantizePitch(pitch: number): number {
  const p = Number.isFinite(pitch) ? Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch)) : 0;
  return Math.max(-127, Math.min(127, Math.round((p / PITCH_LIMIT) * 127)));
}

export function dequantizePitch(q: number): number {
  return (q / 127) * PITCH_LIMIT;
}

function u8(v: number): number {
  return Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0)));
}

function u16(v: number): number {
  return Math.max(0, Math.min(65535, Math.round(Number.isFinite(v) ? v : 0)));
}

function asUint8(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

// ---------------------------------------------------------------------------
// C2S encode / decode
// ---------------------------------------------------------------------------

export function encodeInput(input: NetInput): ArrayBuffer {
  const buf = new ArrayBuffer(17);
  const dv = new DataView(buf);
  dv.setUint8(0, C2S_OP.INPUT);
  dv.setUint32(1, input.seq >>> 0, true);
  dv.setInt8(5, Math.max(-127, Math.min(127, Math.round(input.moveX * 127))));
  dv.setInt8(6, Math.max(-127, Math.min(127, Math.round(input.moveY * 127))));
  dv.setUint16(7, quantizeYaw(input.yaw), true);
  dv.setInt8(9, quantizePitch(input.pitch));
  dv.setUint8(10, input.buttons & 0xff);
  dv.setInt16(11, quantizePos(input.px), true);
  dv.setInt16(13, quantizePos(input.py), true);
  dv.setInt16(15, quantizePos(input.pz), true);
  return buf;
}

export function decodeInput(data: ArrayBuffer | ArrayBufferView): NetInput {
  const bytes = asUint8(data);
  if (bytes.byteLength < 17 || bytes[0] !== C2S_OP.INPUT) throw new Error('invalid INPUT packet');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    seq: dv.getUint32(1, true),
    moveX: dv.getInt8(5) / 127,
    moveY: dv.getInt8(6) / 127,
    yaw: dequantizeYaw(dv.getUint16(7, true)),
    pitch: dequantizePitch(dv.getInt8(9)),
    buttons: dv.getUint8(10),
    px: dequantizePos(dv.getInt16(11, true)),
    py: dequantizePos(dv.getInt16(13, true)),
    pz: dequantizePos(dv.getInt16(15, true)),
  };
}

export function encodeAction(action: NetAction): ArrayBuffer {
  const buf = new ArrayBuffer(15);
  const dv = new DataView(buf);
  dv.setUint8(0, C2S_OP.ACTION);
  dv.setUint32(1, action.seq >>> 0, true);
  dv.setUint8(5, ACTION_IDS[action.kind] ?? 1);
  dv.setUint16(6, quantizeYaw(action.yaw), true);
  dv.setInt8(8, quantizePitch(action.pitch));
  dv.setInt16(9, quantizePos(action.px), true);
  dv.setInt16(11, quantizePos(action.py), true);
  dv.setInt16(13, quantizePos(action.pz), true);
  return buf;
}

export function decodeAction(data: ArrayBuffer | ArrayBufferView): NetAction {
  const bytes = asUint8(data);
  if (bytes.byteLength < 15 || bytes[0] !== C2S_OP.ACTION) throw new Error('invalid ACTION packet');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    seq: dv.getUint32(1, true),
    kind: ACTION_BY_ID[dv.getUint8(5)] ?? 'melee',
    yaw: dequantizeYaw(dv.getUint16(6, true)),
    pitch: dequantizePitch(dv.getInt8(8)),
    px: dequantizePos(dv.getInt16(9, true)),
    py: dequantizePos(dv.getInt16(11, true)),
    pz: dequantizePos(dv.getInt16(13, true)),
  };
}

export function encodePing(clientTimeMs: number): ArrayBuffer {
  const buf = new ArrayBuffer(9);
  const dv = new DataView(buf);
  dv.setUint8(0, C2S_OP.PING);
  dv.setFloat64(1, clientTimeMs, true);
  return buf;
}

export function decodePing(data: ArrayBuffer | ArrayBufferView): number {
  const bytes = asUint8(data);
  if (bytes.byteLength < 9 || bytes[0] !== C2S_OP.PING) throw new Error('invalid PING packet');
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getFloat64(1, true);
}

// ---------------------------------------------------------------------------
// S2C encode / decode
// ---------------------------------------------------------------------------

const SNAPSHOT_HEADER_BYTES = 23;
const SNAPSHOT_PLAYER_BYTES = 20;

export function encodeSnapshot(snap: Snapshot): ArrayBuffer {
  const count = Math.min(15, snap.players.length);
  const buf = new ArrayBuffer(SNAPSHOT_HEADER_BYTES + count * SNAPSHOT_PLAYER_BYTES);
  const dv = new DataView(buf);
  dv.setUint8(0, S2C_OP.SNAPSHOT);
  dv.setUint32(1, snap.tick >>> 0, true);
  dv.setFloat64(5, snap.serverTimeMs, true);
  dv.setUint8(13, snap.phase === 'countdown' ? 1 : snap.phase === 'playing' ? 2 : snap.phase === 'results' ? 3 : 0);
  dv.setUint32(14, snap.selfAckSeq >>> 0, true);
  dv.setUint16(18, u16(Math.round(snap.phaseEndsMs / 100)), true);
  dv.setUint8(20, u8(snap.teamScores[0]));
  dv.setUint8(21, u8(snap.teamScores[1]));
  // Player count lives in the high nibble of the match-flags byte to keep the
  // header compact. Bits 0-3 are match flags.
  dv.setUint8(22, (snap.matchFlags & 0x0f) | ((count & 0x0f) << 4));

  let off = SNAPSHOT_HEADER_BYTES;
  for (let i = 0; i < count; i += 1) {
    const p = snap.players[i];
    dv.setUint8(off, p.id & 0xff);
    dv.setUint8(off + 1, p.state & 0xff);
    dv.setUint8(off + 2, p.anim & 0xff);
    dv.setUint8(off + 3, Math.max(0, Math.min(15, Math.round(p.beamCharge * 15))));
    dv.setUint16(off + 4, u16(p.hp), true);
    dv.setInt16(off + 6, quantizePos(p.x), true);
    dv.setInt16(off + 8, quantizePos(p.y), true);
    dv.setInt16(off + 10, quantizePos(p.z), true);
    dv.setUint16(off + 12, quantizeYaw(p.yaw), true);
    dv.setInt8(off + 14, quantizePitch(p.pitch));
    dv.setUint8(off + 15, u8(p.score));
    dv.setUint8(off + 16, u8(p.kills));
    dv.setUint8(off + 17, u8(p.deaths));
    dv.setUint8(off + 18, u8(p.team));
    dv.setUint8(off + 19, Math.min(255, Math.max(0, Math.round(p.respawnSec))));
    off += SNAPSHOT_PLAYER_BYTES;
  }
  return buf;
}

export function decodeSnapshot(data: ArrayBuffer | ArrayBufferView): Snapshot {
  const bytes = asUint8(data);
  if (bytes.byteLength < SNAPSHOT_HEADER_BYTES || bytes[0] !== S2C_OP.SNAPSHOT) {
    throw new Error('invalid SNAPSHOT packet');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packed = dv.getUint8(22);
  const count = (packed >> 4) & 0x0f;
  const players: PlayerSnapshot[] = [];
  const base = SNAPSHOT_HEADER_BYTES;
  if (bytes.byteLength < base + count * SNAPSHOT_PLAYER_BYTES) throw new Error('truncated SNAPSHOT');
  for (let i = 0; i < count; i += 1) {
    const off = base + i * SNAPSHOT_PLAYER_BYTES;
    players.push({
      id: dv.getUint8(off),
      state: dv.getUint8(off + 1),
      anim: dv.getUint8(off + 2),
      beamCharge: dv.getUint8(off + 3) / 15,
      hp: dv.getUint16(off + 4, true),
      x: dequantizePos(dv.getInt16(off + 6, true)),
      y: dequantizePos(dv.getInt16(off + 8, true)),
      z: dequantizePos(dv.getInt16(off + 10, true)),
      yaw: dequantizeYaw(dv.getUint16(off + 12, true)),
      pitch: dequantizePitch(dv.getInt8(off + 14)),
      score: dv.getUint8(off + 15),
      kills: dv.getUint8(off + 16),
      deaths: dv.getUint8(off + 17),
      team: dv.getUint8(off + 18),
      respawnSec: dv.getUint8(off + 19),
    });
  }
  const phaseId = dv.getUint8(13);
  return {
    tick: dv.getUint32(1, true),
    serverTimeMs: dv.getFloat64(5, true),
    phase: phaseId === 1 ? 'countdown' : phaseId === 2 ? 'playing' : phaseId === 3 ? 'results' : 'lobby',
    phaseEndsMs: dv.getUint16(18, true) * 100,
    selfAckSeq: dv.getUint32(14, true),
    teamScores: [dv.getUint8(20), dv.getUint8(21)],
    matchFlags: packed & 0x0f,
    players,
  };
}

export function encodePong(clientTimeMs: number, serverTimeMs: number, tick: number): ArrayBuffer {
  const buf = new ArrayBuffer(21);
  const dv = new DataView(buf);
  dv.setUint8(0, S2C_OP.PONG);
  dv.setFloat64(1, clientTimeMs, true);
  dv.setFloat64(9, serverTimeMs, true);
  dv.setUint32(17, tick >>> 0, true);
  return buf;
}

export function decodePong(data: ArrayBuffer | ArrayBufferView): { clientTimeMs: number; serverTimeMs: number; tick: number } {
  const bytes = asUint8(data);
  if (bytes.byteLength < 21 || bytes[0] !== S2C_OP.PONG) throw new Error('invalid PONG packet');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    clientTimeMs: dv.getFloat64(1, true),
    serverTimeMs: dv.getFloat64(9, true),
    tick: dv.getUint32(17, true),
  };
}

const EVENT_KINDS: Record<NetEvent['kind'], number> = {
  hit: 1,
  kill: 2,
  respawn: 3,
  melee: 4,
  smash: 5,
  dodge: 6,
  beam: 7,
  parry: 8,
  match_start: 9,
  match_end: 10,
  countdown: 11,
  correction: 12,
};
const EVENT_KIND_BY_ID: Record<number, NetEvent['kind']> = Object.fromEntries(
  Object.entries(EVENT_KINDS).map(([k, v]) => [v, k]),
) as Record<number, NetEvent['kind']>;

export function encodeEvent(ev: NetEvent): ArrayBuffer {
  const buf = new ArrayBuffer(17);
  const dv = new DataView(buf);
  dv.setUint8(0, S2C_OP.EVENT);
  dv.setUint32(1, ev.tick >>> 0, true);
  dv.setUint8(5, EVENT_KINDS[ev.kind] ?? 0);
  dv.setUint8(6, ev.attacker & 0xff);
  dv.setUint8(7, ev.target & 0xff);
  dv.setUint8(8, WEAPON_IDS[ev.weapon] ?? 0);
  dv.setUint16(9, u16(ev.damage), true);
  dv.setInt16(11, quantizePos(ev.x), true);
  dv.setInt16(13, quantizePos(ev.y), true);
  dv.setInt16(15, quantizePos(ev.z), true);
  return buf;
}

export function decodeEvent(data: ArrayBuffer | ArrayBufferView): NetEvent {
  const bytes = asUint8(data);
  if (bytes.byteLength < 17 || bytes[0] !== S2C_OP.EVENT) throw new Error('invalid EVENT packet');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    tick: dv.getUint32(1, true),
    kind: EVENT_KIND_BY_ID[dv.getUint8(5)] ?? 'hit',
    attacker: dv.getUint8(6),
    target: dv.getUint8(7),
    weapon: WEAPON_BY_ID[dv.getUint8(8)] ?? 'system',
    damage: dv.getUint16(9, true),
    x: dequantizePos(dv.getInt16(11, true)),
    y: dequantizePos(dv.getInt16(13, true)),
    z: dequantizePos(dv.getInt16(15, true)),
  };
}

// ---------------------------------------------------------------------------
// Text (lobby) messages
// ---------------------------------------------------------------------------

export interface RosterPlayer {
  id: number;
  name: string;
  team: number;
  ready: boolean;
  connected: boolean;
  host: boolean;
  score: number;
  kills: number;
  deaths: number;
}

export interface RoomResultEntry {
  id: number;
  name: string;
  team: number;
  score: number;
  kills: number;
  deaths: number;
  rank: number;
}

export interface RoomResult {
  winnerTeam: number | null;
  winnerId: number | null;
  reason: 'score_limit' | 'time' | 'forfeit' | 'debug';
  entries: RoomResultEntry[];
}

export interface RoomTextMessage {
  t: 'room';
  code: string;
  phase: MatchPhase;
  hostId: number;
  config: RoomConfig;
  players: RosterPlayer[];
  result: RoomResult | null;
  matchId: number;
  teamScores: [number, number];
}

export interface WelcomeTextMessage {
  t: 'welcome';
  protocol: number;
  playerId: number;
  token: string;
  code: string;
  serverTimeMs: number;
  room: RoomTextMessage;
}

export interface ErrorTextMessage {
  t: 'error';
  code: string;
  message: string;
}

export type ServerTextMessage = WelcomeTextMessage | RoomTextMessage | ErrorTextMessage;

export interface PublicRoomInfo {
  code: string;
  hostName: string;
  mode: MatchMode;
  phase: MatchPhase;
  players: number;
  maxPlayers: number;
}

export function isServerTextMessage(value: unknown): value is ServerTextMessage {
  if (!value || typeof value !== 'object') return false;
  const t = (value as { t?: unknown }).t;
  return t === 'welcome' || t === 'room' || t === 'error';
}

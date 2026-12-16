/**
 * Authoritative ONLINE room hosted inside the host player's browser.
 *
 * It is deliberately transport-free: the PeerJS data-channel layer attaches a
 * sink per connected peer and hands us text/binary frames, exactly like
 * `server/lanServer.ts` does for WebSockets. The simulation itself is the very
 * same `LanRoom` the LAN server runs, so host-authoritative snapshots, damage
 * budgets, respawns and the LAN unit tests keep working unchanged.
 */

import { LanRoom } from '../../server/rooms';
import type { PeerSink, ServerPlayer } from '../../server/rooms';
import {
  DEFAULT_ROOM_CONFIG,
  LAN_PROTOCOL_VERSION,
  LAN_TICK_HZ,
  NetInput,
  RoomConfig,
  decodeAction,
  decodeInput,
  decodePing,
  encodeEvent,
  encodePong,
  encodeSnapshot,
  generateRoomCode,
  sanitizePlayerName,
  sanitizeRoomCode,
} from './protocol';

export interface OnlineHostOptions {
  allowDebug?: boolean;
  random?: () => number;
  maxPlayers?: number;
}

interface ChannelMeta {
  id: string;
  sink: PeerSink;
  playerId: number;
  windowStart: number;
  messageCount: number;
  inputCount: number;
  violations: number;
}

const MAX_MESSAGES_PER_SEC = 220;
const MAX_INPUTS_PER_SEC = 75;
const MAX_SEND_BACKLOG = 384_000;
const EVENT_INTEREST_RADIUS = 120;

function toBytes(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

export class OnlineHostSession {
  readonly room: LanRoom;
  private readonly channels = new Map<string, ChannelMeta>();
  private readonly allowDebug: boolean;

  constructor(code: string, config: RoomConfig = DEFAULT_ROOM_CONFIG, options: OnlineHostOptions = {}) {
    const clean = sanitizeRoomCode(code) || generateRoomCode(Math.random, 5);
    this.allowDebug = options.allowDebug !== false;
    this.room = new LanRoom(clean, config, {
      allowDebug: this.allowDebug,
      random: options.random,
      maxPlayers: options.maxPlayers,
    });
  }

  get code(): string {
    return this.room.code;
  }

  get channelCount(): number {
    return this.channels.size;
  }

  get connectedCount(): number {
    return this.room.connectedPlayers.length;
  }

  // -------------------------------------------------------------------------
  // Channel membership
  // -------------------------------------------------------------------------

  attachChannel(channelId: string, sink: PeerSink, nowMs = Date.now()): void {
    const existing = this.channels.get(channelId);
    if (existing) {
      existing.sink = sink;
      return;
    }
    this.channels.set(channelId, {
      id: channelId,
      sink,
      playerId: 0,
      windowStart: nowMs,
      messageCount: 0,
      inputCount: 0,
      violations: 0,
    });
  }

  /** A peer left (channel closed / page gone): free its roster slot + grace. */
  detachChannel(channelId: string, nowMs = Date.now()): void {
    const meta = this.channels.get(channelId);
    if (!meta) return;
    this.channels.delete(channelId);
    if (meta.playerId) this.room.removePlayer(meta.playerId, nowMs);
  }

  dispose(nowMs = Date.now()): void {
    for (const meta of [...this.channels.values()]) {
      this.channels.delete(meta.id);
      if (meta.playerId) this.room.removePlayer(meta.playerId, nowMs);
    }
  }

  getChannelIds(): string[] {
    return [...this.channels.keys()];
  }

  // -------------------------------------------------------------------------
  // Inbound: lobby JSON (mirrors server/lanServer.ts handleJson)
  // -------------------------------------------------------------------------

  handleText(channelId: string, raw: string, nowMs = Date.now()): void {
    const meta = this.channels.get(channelId);
    if (!meta) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!this.allowMessage(meta, nowMs)) return;

    const type = msg.t;
    const player = meta.playerId ? this.room.getPlayer(meta.playerId) : undefined;

    if (type === 'join') {
      if (meta.playerId) {
        this.replyError(meta, 'already_joined', 'This connection already joined the online room');
        return;
      }
      if (Number(msg.version) !== LAN_PROTOCOL_VERSION) {
        this.replyError(meta, 'version', `Protocol mismatch. Online ${LAN_PROTOCOL_VERSION}. Reload the page.`);
        return;
      }
      const requested = sanitizeRoomCode(msg.room);
      if (requested && requested !== this.room.code) {
        this.replyError(meta, 'not_found', `Room ${requested} is not hosted by this peer`);
        return;
      }
      const result = this.room.addPlayer(
        sanitizePlayerName(msg.name),
        typeof msg.token === 'string' ? msg.token : undefined,
        meta.sink,
        nowMs,
      );
      if (!result.ok || !result.player) {
        this.replyError(meta, 'join_failed', result.error ?? 'Unable to join the online room');
        return;
      }
      meta.playerId = result.player.id;
      this.sendJson(meta, {
        t: 'welcome',
        protocol: LAN_PROTOCOL_VERSION,
        playerId: result.player.id,
        token: result.token ?? result.player.token,
        code: this.room.code,
        serverTimeMs: nowMs,
        room: this.room.roomState(),
      });
      return;
    }

    if (!player) {
      this.replyError(meta, 'not_joined', 'Join a room first');
      return;
    }

    switch (type) {
      case 'ready':
        this.room.setReady(player.id, Boolean(msg.ready));
        break;
      case 'config':
        if (!this.room.setConfig(player.id, msg.config as RoomConfig)) {
          this.replyError(
            meta,
            'config',
            player.id === this.room.hostId ? 'Invalid room configuration' : 'Only the host can change settings',
          );
        }
        break;
      case 'start': {
        const res = this.room.startMatch(player.id, nowMs);
        if (!res.ok) this.replyError(meta, 'start', res.error ?? 'Cannot start');
        break;
      }
      case 'rematch': {
        const res = this.room.requestRematch(player.id, nowMs);
        if (!res.ok) this.replyError(meta, 'rematch', res.error ?? 'Cannot rematch');
        break;
      }
      case 'leave':
        this.room.removePlayer(player.id, nowMs);
        meta.playerId = 0;
        break;
      case 'debug_force_start':
        if (!this.allowDebug) {
          this.replyError(meta, 'debug', 'Debug helpers are disabled online');
          break;
        }
        if (!this.room.debugForceStart(player.id, nowMs)) this.replyError(meta, 'debug', 'Could not force start');
        break;
      case 'debug_hit': {
        if (!this.allowDebug) break;
        const targetId = Number(msg.targetId) || undefined;
        const damage = Number(msg.damage) || 30;
        this.room.debugSimulateHit(player.id, targetId, damage, nowMs);
        break;
      }
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Inbound: netcode binary (mirrors server/lanServer.ts handleBinary)
  // -------------------------------------------------------------------------

  handleBinary(channelId: string, data: ArrayBuffer | ArrayBufferView, nowMs = Date.now()): void {
    const meta = this.channels.get(channelId);
    if (!meta) return;
    const bytes = toBytes(data);
    if (bytes.byteLength === 0) return;
    const op = bytes[0];

    if (op === 3) {
      let clientTime = 0;
      try {
        clientTime = decodePing(bytes);
      } catch {
        return;
      }
      this.sendRaw(meta, encodePong(clientTime, nowMs, Math.floor(nowMs / (1000 / LAN_TICK_HZ))));
      return;
    }

    const player = meta.playerId ? this.room.getPlayer(meta.playerId) : undefined;
    if (!player) return;

    if (op === 1) {
      if (!this.allowInput(meta, nowMs)) return;
      let input: NetInput;
      try {
        input = decodeInput(bytes);
      } catch {
        meta.violations += 1;
        return;
      }
      this.room.handleInput(player, input, nowMs);
      return;
    }
    if (op === 2) {
      try {
        this.room.handleAction(player, decodeAction(bytes), nowMs);
      } catch {
        meta.violations += 1;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Authoritative tick: simulate, then fan out per-viewer snapshots/events
  // -------------------------------------------------------------------------

  tick(dtSec: number, nowMs = Date.now()): void {
    this.room.tick(dtSec, nowMs);
    const events = this.room.drainEvents();
    for (const player of this.room.connectedPlayers) {
      const meta = this.channelForPlayer(player);
      if (!meta) continue;
      let backlog = 0;
      try {
        backlog = meta.sink.bufferedAmount();
      } catch {
        backlog = 0;
      }
      // A single slow phone must not stall the room: skip its snapshot only.
      if (backlog > MAX_SEND_BACKLOG) continue;
      this.sendRaw(meta, encodeSnapshot(this.room.buildSnapshotFor(player.id, nowMs)));
      for (const ev of events) {
        if (ev.kind === 'hit' || ev.kind === 'melee' || ev.kind === 'smash' || ev.kind === 'beam') {
          if (Math.hypot(ev.x - player.move.x, ev.z - player.move.z) > EVENT_INTEREST_RADIUS) continue;
        }
        this.sendRaw(meta, encodeEvent(ev));
      }
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private channelForPlayer(player: ServerPlayer): ChannelMeta | undefined {
    for (const meta of this.channels.values()) {
      if (meta.playerId === player.id) return meta;
    }
    return undefined;
  }

  private allowMessage(meta: ChannelMeta, nowMs: number): boolean {
    if (nowMs - meta.windowStart >= 1000) {
      meta.windowStart = nowMs;
      meta.messageCount = 0;
      meta.inputCount = 0;
    }
    meta.messageCount += 1;
    if (meta.messageCount > MAX_MESSAGES_PER_SEC) {
      meta.violations += 1;
      return false;
    }
    return true;
  }

  private allowInput(meta: ChannelMeta, nowMs: number): boolean {
    if (nowMs - meta.windowStart >= 1000) {
      meta.windowStart = nowMs;
      meta.messageCount = 0;
      meta.inputCount = 0;
    }
    meta.inputCount += 1;
    if (meta.inputCount > MAX_INPUTS_PER_SEC) {
      meta.violations += 1;
      return false;
    }
    return true;
  }

  private sendRaw(meta: ChannelMeta, data: string | ArrayBuffer): void {
    try {
      meta.sink.send(data);
    } catch {
      /* the data-channel close handler owns cleanup */
    }
  }

  private sendJson(meta: ChannelMeta, payload: unknown): void {
    this.sendRaw(meta, JSON.stringify(payload));
  }

  private replyError(meta: ChannelMeta, code: string, message: string): void {
    this.sendJson(meta, { t: 'error', code, message });
  }
}

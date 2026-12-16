/**
 * PeerJS transport for ONLINE MULTIPLAYER.
 *
 * FREE stack, no account, no API key, no game server:
 *   - signaling: the public PeerJS cloud broker at 0.peerjs.com (WSS 443)
 *   - media/data: direct WebRTC data channels between the two browsers
 *   - ICE: public STUN servers only (no TURN relay is bundled)
 *
 * That means: the host player's browser IS the room server. When the host
 * leaves, the room is gone. Strict symmetric NAT / corporate firewalls can
 * still block the P2P path — no free relay can be promised, so the UI says so
 * instead of pretending every network works.
 *
 * The host exposes a deterministic peer id derived from the short room code so
 * a guest only has to type the code. Frames are sent with PeerJS 'raw'
 * serialization: lobby JSON stays a string, netcode frames stay ArrayBuffers,
 * exactly what `LanClient` already expects from a WebSocket.
 */

import Peer from 'peerjs';
import type { DataConnection } from 'peerjs';
import { LAN_TICK_HZ } from './protocol';
import { OnlineHostSession } from './onlineHost';
import { LanTransportOptions, TransportLike, TransportStats } from './transport';

export const PEER_CLOUD_HOST = '0.peerjs.com';
export const PEER_ROOM_PREFIX = 'celonline-';
export const PEER_TICK_MS = 1000 / LAN_TICK_HZ;

/** Public STUN only — deliberately no credentials and no paid TURN relay. */
export const PEER_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

const PEER_OPTIONS = {
  host: PEER_CLOUD_HOST,
  port: 443,
  path: '/',
  secure: true,
  debug: 0,
} as const;

const MAX_RECONNECT_ATTEMPTS = 3;
const WATCHDOG_INTERVAL_MS = 4000;
const HOST_SILENCE_LIMIT_MS = 14000;

export type PeerHostStatus = 'idle' | 'signaling' | 'ready' | 'error' | 'closed';

export function onlineP2pSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const scope = window as unknown as { RTCPeerConnection?: unknown };
  return typeof scope.RTCPeerConnection === 'function';
}

export function onlineNetworkAvailable(): boolean {
  if (!onlineP2pSupported()) return false;
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

/** Deterministic broker id so a typed room code is enough to find the host. */
export function peerIdForRoom(code: string): string {
  const clean = String(code ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `${PEER_ROOM_PREFIX}${clean}`;
}

/** PeerJS 'raw' gives strings and ArrayBuffers back unchanged. */
function normalizeIncoming(raw: unknown): string | ArrayBuffer | null {
  if (typeof raw === 'string') return raw;
  if (raw instanceof ArrayBuffer) return raw;
  if (ArrayBuffer.isView(raw)) {
    const view = raw as ArrayBufferView;
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
  }
  return null;
}

function toWireFrame(data: string | ArrayBuffer | Uint8Array): string | ArrayBuffer {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return data;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

function wirePeerError(error: unknown): { type: string; message: string } {
  const value = error as { type?: unknown; message?: unknown };
  return {
    type: typeof value?.type === 'string' ? value.type : 'unknown',
    message: typeof value?.message === 'string' ? value.message : String(error),
  };
}

function friendlyPeerFailure(type: string): string {
  switch (type) {
    case 'peer-unavailable':
      return 'Room code not found. The host may have left or never opened the room.';
    case 'browser-incompatible':
      return 'This browser cannot open WebRTC data channels, so online play is unavailable here.';
    case 'server-error':
    case 'socket-error':
    case 'network':
      return 'PeerJS signaling is unreachable. Check the internet connection and try again.';
    case 'unavailable-id':
      return 'That room code is already in use online. Leave and host again for a fresh code.';
    default:
      return `Online connection failed (${type}).`;
  }
}

/** `DataConnection.send` is sync for raw channels but may be promise-like. */
function sendFrame(connection: DataConnection, data: string | ArrayBuffer): void {
  try {
    const result = connection.send(data) as unknown;
    if (result && typeof (result as Promise<void>).catch === 'function') {
      void (result as Promise<void>).catch(() => {});
    }
  } catch {
    /* the close handler owns cleanup */
  }
}

export interface PeerHostLinkOptions {
  code: string;
  session: OnlineHostSession;
  onStatus: (status: PeerHostStatus, detail?: string) => void;
  onPeerCountChange?: (count: number) => void;
}

/**
 * Host side: registers `celonline-<code>` on the free PeerJS cloud broker and
 * wires every incoming data channel into the authoritative host room.
 */
export class PeerHostLink {
  private peer: Peer | null = null;
  private readonly connections = new Map<string, DataConnection>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;

  constructor(private readonly options: PeerHostLinkOptions) {}

  start(): void {
    if (this.destroyed || this.peer) return;
    this.options.onStatus('signaling', 'Registering the room code with the free PeerJS broker…');
    let peer: Peer;
    try {
      peer = new Peer(peerIdForRoom(this.options.code), {
        ...PEER_OPTIONS,
        config: { iceServers: PEER_ICE_SERVERS },
      });
    } catch (error) {
      this.options.onStatus('error', friendlyPeerFailure(wirePeerError(error).type));
      return;
    }
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this.options.onStatus('ready', 'Room is live on the free PeerJS broker.');
      this.startTickLoop();
    });

    peer.on('connection', (connection) => {
      if (this.destroyed) return;
      this.wireConnection(connection);
    });

    peer.on('disconnected', () => {
      if (this.destroyed || !this.peer) return;
      this.options.onStatus('signaling', 'Signaling dropped — reconnecting. Live matches keep running.');
      try {
        this.peer.reconnect();
      } catch {
        /* peer will emit a fatal error if it cannot recover */
      }
    });

    peer.on('close', () => {
      if (this.destroyed) return;
      this.options.onStatus('error', 'The PeerJS signaling connection closed.');
    });

    peer.on('error', (error) => {
      if (this.destroyed) return;
      const detail = wirePeerError(error);
      this.options.onStatus('error', friendlyPeerFailure(detail.type));
    });
  }

  get peerCount(): number {
    return this.connections.size;
  }

  private startTickLoop(): void {
    if (this.tickTimer !== null || this.destroyed) return;
    this.tickTimer = setInterval(() => {
      if (this.destroyed) return;
      try {
        this.options.session.tick(PEER_TICK_MS / 1000, Date.now());
      } catch {
        /* one bad frame must never kill the room loop */
      }
    }, PEER_TICK_MS);
  }

  private wireConnection(connection: DataConnection): void {
    const id = connection.peer;
    // One data channel per peer: a duplicate join from the same browser is
    // closed immediately instead of corrupting the roster.
    if (this.connections.has(id)) {
      try {
        connection.close();
      } catch {
        /* already closing */
      }
      return;
    }
    this.connections.set(id, connection);

    connection.on('open', () => {
      if (this.destroyed) return;
      this.options.session.attachChannel(id, {
        send: (data) => {
          if (connection.open) sendFrame(connection, toWireFrame(data));
        },
        bufferedAmount: () => {
          try {
            return connection.dataChannel?.bufferedAmount ?? 0;
          } catch {
            return 0;
          }
        },
        close: () => {
          try {
            connection.close();
          } catch {
            /* already closed */
          }
        },
      });
      this.options.onPeerCountChange?.(this.connections.size);
    });

    connection.on('data', (raw) => {
      if (this.destroyed) return;
      const frame = normalizeIncoming(raw);
      if (frame === null) {
        if (raw instanceof Blob) {
          void raw.arrayBuffer().then((buffer) => {
            if (!this.destroyed) this.options.session.handleBinary(id, buffer);
          });
        }
        return;
      }
      if (typeof frame === 'string') this.options.session.handleText(id, frame);
      else this.options.session.handleBinary(id, frame);
    });

    connection.on('close', () => this.dropConnection(id));
    connection.on('error', () => this.dropConnection(id));
  }

  private dropConnection(id: string): void {
    if (!this.connections.has(id)) return;
    this.connections.delete(id);
    this.options.session.detachChannel(id);
    this.options.onPeerCountChange?.(this.connections.size);
  }

  dispose(): void {
    this.destroyed = true;
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const connection of this.connections.values()) {
      try {
        connection.close();
      } catch {
        /* already closed */
      }
    }
    this.connections.clear();
    const peer = this.peer;
    this.peer = null;
    if (peer) {
      try {
        peer.destroy();
      } catch {
        /* already destroyed */
      }
    }
    this.options.onStatus('closed', 'Online room closed.');
  }
}

/**
 * Guest side: implements the same `TransportLike` contract as the LAN
 * WebSocket, so `LanClient` runs its normal join / prediction / interpolation.
 */
export class PeerClientTransport implements TransportLike {
  readonly stats: TransportStats = {
    status: 'idle',
    bytesIn: 0,
    bytesOut: 0,
    packetsIn: 0,
    packetsOut: 0,
    bufferedAmount: 0,
    reconnects: 0,
    lastError: '',
  };

  private peer: Peer | null = null;
  private connection: DataConnection | null = null;
  private closed = false;
  private openedOnce = false;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastInboundAt = 0;
  private lastWatchdogAt = 0;

  constructor(
    private readonly roomCode: string,
    private readonly options: LanTransportOptions,
  ) {}

  get isOpen(): boolean {
    return Boolean(this.connection?.open);
  }

  connect(): void {
    if (this.closed) return;
    if (this.connection?.open) return;
    this.stats.status = this.openedOnce ? 'retrying' : 'connecting';
    this.openPeer();
  }

  private openPeer(): void {
    if (this.closed) return;
    if (!onlineP2pSupported()) {
      this.fail('WebRTC is not available in this browser.');
      return;
    }
    this.destroyPeer();
    let peer: Peer;
    try {
      peer = new Peer({ ...PEER_OPTIONS, config: { iceServers: PEER_ICE_SERVERS } });
    } catch (error) {
      this.fail(friendlyPeerFailure(wirePeerError(error).type));
      return;
    }
    this.peer = peer;

    peer.on('open', () => {
      if (this.closed || this.peer !== peer) return;
      this.dialHost();
    });

    peer.on('error', (error) => {
      if (this.closed || this.peer !== peer) return;
      const detail = wirePeerError(error);
      if (detail.type === 'peer-unavailable' || detail.type === 'browser-incompatible' || detail.type === 'unavailable-id') {
        this.fail(friendlyPeerFailure(detail.type));
        return;
      }
      // Transient signaling trouble: let PeerJS recover, then retry the dial.
      this.scheduleReconnect();
    });

    peer.on('disconnected', () => {
      if (this.closed || this.peer !== peer) return;
      try {
        peer.reconnect();
      } catch {
        /* handled by the retry timer */
      }
    });
  }

  private dialHost(): void {
    const peer = this.peer;
    if (!peer || this.closed) return;
    let connection: DataConnection;
    try {
      connection = peer.connect(peerIdForRoom(this.roomCode), {
        reliable: true,
        serialization: 'raw',
      });
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.connection = connection;

    connection.on('open', () => {
      if (this.closed || this.connection !== connection) return;
      this.attempts = 0;
      const reconnected = this.openedOnce;
      this.openedOnce = true;
      this.stats.status = 'open';
      this.stats.lastError = reconnected ? 'Reconnected to the online room' : '';
      if (reconnected) this.stats.reconnects += 1;
      this.lastInboundAt = performance.now();
      this.startWatchdog();
      this.options.onOpen(reconnected);
    });

    connection.on('data', (raw) => {
      if (this.closed || this.connection !== connection) return;
      const frame = normalizeIncoming(raw);
      if (frame === null) {
        if (raw instanceof Blob) {
          void raw.arrayBuffer().then((buffer) => {
            if (this.closed || this.connection !== connection) return;
            this.deliver(buffer);
          });
        }
        return;
      }
      this.deliver(frame);
    });

    connection.on('close', () => this.handleLost('The online host closed the room'));
    connection.on('error', () => this.handleLost('The online connection dropped'));
  }

  private deliver(frame: string | ArrayBuffer): void {
    this.lastInboundAt = performance.now();
    this.stats.packetsIn += 1;
    this.stats.bytesIn += typeof frame === 'string' ? frame.length : frame.byteLength;
    this.options.onMessage(frame);
  }

  private handleLost(reason: string): void {
    if (this.closed) return;
    this.connection?.close();
    this.connection = null;
    this.stats.status = 'retrying';
    this.stats.lastError = reason;
    this.options.onError?.(reason);
    this.options.onClose(4004, reason);
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) return;
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.fail('Could not reach the online room. The host may be offline.');
      return;
    }
    const delay = Math.min(5000, 700 * 2 ** this.attempts);
    this.attempts += 1;
    this.stats.status = 'retrying';
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) this.openPeer();
    }, delay);
  }

  private startWatchdog(): void {
    if (this.watchdogTimer !== null) return;
    this.lastWatchdogAt = performance.now();
    this.watchdogTimer = setInterval(() => {
      if (this.closed) return;
      if (!this.connection?.open) return;
      const now = performance.now();
      const sinceLastCheck = now - this.lastWatchdogAt;
      this.lastWatchdogAt = now;
      // Background tabs throttle timers: never mistake a suspended tab for a
      // dead host (the very next PING round-trip restores liveness).
      if (sinceLastCheck > WATCHDOG_INTERVAL_MS * 3) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      // The host answers a PING every second, so a frozen/closed host tab is
      // detectable even when ICE still reports the channel as open.
      if (now - this.lastInboundAt > HOST_SILENCE_LIMIT_MS) {
        this.stats.lastError = 'The online host stopped responding';
        this.handleLost('The online host stopped responding');
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  private fail(message: string): void {
    this.stats.lastError = message;
    this.stats.status = 'closed';
    this.closed = true;
    this.clearTimers();
    this.destroyPeer();
    this.connection = null;
    this.options.onError?.(message);
    this.options.onClose(4000, message);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private destroyPeer(): void {
    const peer = this.peer;
    this.peer = null;
    if (!peer) return;
    try {
      peer.destroy();
    } catch {
      /* already destroyed */
    }
  }

  send(data: string | ArrayBuffer): boolean {
    const connection = this.connection;
    if (!connection?.open) return false;
    try {
      this.stats.bufferedAmount = connection.dataChannel?.bufferedAmount ?? 0;
    } catch {
      this.stats.bufferedAmount = 0;
    }
    const before = this.stats.packetsOut;
    sendFrame(connection, data);
    if (!connection.open) return false;
    this.stats.packetsOut = before + 1;
    this.stats.bytesOut += typeof data === 'string' ? data.length : data.byteLength;
    return true;
  }

  sendJson(message: unknown): boolean {
    return this.send(JSON.stringify(message));
  }

  /** Intentional leave: no reconnect, no onClose storm. */
  close(): void {
    this.closed = true;
    this.clearTimers();
    const connection = this.connection;
    this.connection = null;
    if (connection) {
      try {
        connection.close();
      } catch {
        /* already closed */
      }
    }
    this.destroyPeer();
    this.stats.status = 'closed';
  }
}

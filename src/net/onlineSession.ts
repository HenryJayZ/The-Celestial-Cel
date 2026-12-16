/**
 * ONLINE MULTIPLAYER session facade.
 *
 * Host  : creates a short code, runs the authoritative room in this browser,
 *         plays through an in-memory loopback transport, and registers
 *         `celonline-<code>` on the free PeerJS broker for guests.
 * Guest : dials the host peer id with WebRTC and speaks the exact same netcode
 *         protocol as the LAN server.
 *
 * Both roles drive the same `LanClient`, so prediction, reconciliation, the
 * arena renderer and the HUD are shared with LAN play — no gameplay fork.
 */

import { LanClient, LanClientState } from './lanClient';
import { LocalTransport } from './localTransport';
import { OnlineHostSession } from './onlineHost';
import { PeerClientTransport, PeerHostLink, PeerHostStatus } from './peerTransport';
import {
  DEFAULT_ROOM_CONFIG,
  NetEvent,
  RoomConfig,
  generateRoomCode,
  sanitizeRoomCode,
} from './protocol';
import { LanTransportOptions, TransportLike } from './transport';

export interface OnlineJoinRequest {
  name: string;
  code: string;
  create: boolean;
  config: RoomConfig;
}

export interface OnlineHostInfo {
  status: PeerHostStatus;
  code: string;
  /** Remote data channels currently connected to this host. */
  peers: number;
  detail: string;
}

export interface OnlineSessionOptions {
  request: OnlineJoinRequest;
  onState: (state: LanClientState) => void;
  onEvent?: (event: NetEvent) => void;
  onHostInfo?: (info: OnlineHostInfo) => void;
}

export class OnlineSession {
  readonly client: LanClient;
  readonly code: string;
  readonly isHost: boolean;

  private readonly hostSession: OnlineHostSession | null;
  private readonly localTransport: LocalTransport | null;
  private hostLink: PeerHostLink | null = null;
  private started = false;
  private info: OnlineHostInfo;

  constructor(private readonly options: OnlineSessionOptions) {
    const request = options.request;
    this.isHost = Boolean(request.create);
    this.code = this.isHost
      ? generateRoomCode(Math.random, 5)
      : sanitizeRoomCode(request.code);
    const config = request.config ?? DEFAULT_ROOM_CONFIG;
    this.info = {
      status: this.isHost ? 'signaling' : 'idle',
      code: this.code,
      peers: 0,
      detail: '',
    };

    let hostSession: OnlineHostSession | null = null;
    let localTransport: LocalTransport | null = null;

    const transportFactory = (transportOptions: LanTransportOptions): TransportLike => {
      if (!this.isHost) return new PeerClientTransport(this.code, transportOptions);
      const transport = new LocalTransport(transportOptions);
      // Host player's input/lobby frames go into its own authoritative room.
      transport.onOutbound = (data) => {
        if (!hostSession) return;
        if (typeof data === 'string') hostSession.handleText('self', data);
        else hostSession.handleBinary('self', data);
      };
      localTransport = transport;
      return transport;
    };

    if (this.isHost) {
      hostSession = new OnlineHostSession(this.code, config, {
        allowDebug: Boolean(import.meta.env?.DEV),
      });
    }
    this.hostSession = hostSession;

    this.client = new LanClient({
      serverUrl: '',
      roomCode: this.code,
      playerName: request.name,
      create: false,
      config,
      onState: options.onState,
      onEvent: options.onEvent,
      transportFactory,
    });
    this.localTransport = localTransport;
  }

  get hostInfo(): OnlineHostInfo {
    return this.info;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.isHost && this.hostSession && this.localTransport) {
      this.hostSession.attachChannel('self', this.localTransport.sink());
      this.client.start();
      this.publishHostInfo('signaling', 'Registering the room code with the free PeerJS broker…', 1);
      this.hostLink = new PeerHostLink({
        code: this.code,
        session: this.hostSession,
        onStatus: (status, detail) => this.publishHostInfo(status, detail ?? ''),
        onPeerCountChange: (peers) => this.publishHostInfo(this.info.status, this.info.detail, peers),
      });
      this.hostLink.start();
      return;
    }
    this.client.start();
  }

  leave(): void {
    if (!this.started) {
      this.hostLink?.dispose();
      this.hostLink = null;
      return;
    }
    this.started = false;
    try {
      this.client.leave();
    } catch {
      /* transport already gone */
    }
    this.hostLink?.dispose();
    this.hostLink = null;
    this.hostSession?.detachChannel('self');
    this.publishHostInfo('closed', 'Online room closed.');
  }

  private publishHostInfo(status: PeerHostStatus, detail = '', peers = this.info.peers): void {
    this.info = { status, code: this.code, peers, detail };
    this.options.onHostInfo?.(this.info);
  }
}

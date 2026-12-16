/**
 * In-memory transport used by the online host's own player — and by the unit
 * tests as a mock wire.
 *
 * The online host is also a player. Instead of special-casing "local input"
 * inside the arena, its LanClient talks to the authoritative host room through
 * this loopback adapter: exactly the same join/input/snapshot messages a
 * remote peer sends over WebRTC. One code path, no forked gameplay logic.
 */

import { LanTransportOptions, TransportLike, TransportStats } from './transport';

/** Structural match for `server/rooms.ts` `PeerSink`. */
export interface LocalSink {
  send(data: string | ArrayBuffer | Uint8Array): void;
  bufferedAmount(): number;
  close?(code?: number, reason?: string): void;
}

function toWirePayload(data: string | ArrayBuffer | Uint8Array): string | ArrayBuffer {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return data;
  const view = data as Uint8Array;
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

export class LocalTransport implements TransportLike {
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

  /** Frames travelling client → host room. */
  onOutbound: ((data: string | ArrayBuffer) => void) | null = null;

  private open = false;
  private intentionalClose = false;

  constructor(private readonly options: LanTransportOptions) {}

  get isOpen(): boolean {
    return this.open;
  }

  connect(): void {
    if (this.open) return;
    this.intentionalClose = false;
    this.open = true;
    this.stats.status = 'open';
    this.options.onOpen(false);
  }

  send(data: string | ArrayBuffer): boolean {
    if (!this.open || !this.onOutbound) return false;
    this.stats.packetsOut += 1;
    this.stats.bytesOut += typeof data === 'string' ? data.length : data.byteLength;
    try {
      this.onOutbound(data);
      return true;
    } catch (error) {
      this.stats.lastError = String(error);
      return false;
    }
  }

  sendJson(message: unknown): boolean {
    return this.send(JSON.stringify(message));
  }

  close(): void {
    this.intentionalClose = true;
    if (!this.open) {
      this.stats.status = 'closed';
      return;
    }
    this.open = false;
    this.stats.status = 'closed';
    this.options.onClose(1000, 'left');
  }

  /** Host room → this client. */
  deliver(data: string | ArrayBuffer | Uint8Array): void {
    if (!this.open) return;
    const payload = toWirePayload(data);
    this.stats.packetsIn += 1;
    this.stats.bytesIn += typeof payload === 'string' ? payload.length : payload.byteLength;
    this.options.onMessage(payload);
  }

  /** Simulates the other end vanishing (host closed / page gone). */
  dropPeer(reason = 'The online host went offline'): void {
    if (!this.open || this.intentionalClose) return;
    this.open = false;
    this.stats.status = 'closed';
    this.stats.lastError = reason;
    this.options.onClose(4004, reason);
  }

  /** The host room hands this to `OnlineHostSession.attachChannel`. */
  sink(): LocalSink {
    return {
      send: (data) => this.deliver(data),
      bufferedAmount: () => 0,
      close: () => this.dropPeer('The online host closed this room'),
    };
  }
}

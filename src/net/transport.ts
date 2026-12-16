/**
 * Browser WebSocket transport with exponential reconnect + bandwidth/backpressure
 * accounting. No game logic lives here.
 */

export type TransportStatus = 'idle' | 'connecting' | 'open' | 'retrying' | 'closed';

export interface TransportStats {
  status: TransportStatus;
  bytesIn: number;
  bytesOut: number;
  packetsIn: number;
  packetsOut: number;
  bufferedAmount: number;
  reconnects: number;
  lastError: string;
}

export interface LanTransportOptions {
  onOpen: (reconnected: boolean) => void;
  onClose: (code: number, reason: string) => void;
  onMessage: (data: string | ArrayBuffer) => void;
  onError?: (message: string) => void;
}

/**
 * Everything LanClient needs from a wire. The LAN WebSocket, the online P2P
 * data channel and the in-memory loopback all implement this, so the netcode,
 * arena and HUD never know which transport is underneath.
 */
export interface TransportLike {
  readonly stats: TransportStats;
  readonly isOpen: boolean;
  connect(): void;
  send(data: string | ArrayBuffer): boolean;
  sendJson(message: unknown): boolean;
  close(): void;
}

const MAX_BUFFERED_BYTES = 512 * 1024;

function stripPath(url: string): string {
  return url.replace(/\/+$/, '');
}

export function buildWsUrl(serverUrl: string): string {
  const trimmed = stripPath(serverUrl.trim());
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) return `${trimmed}/ws`;
  if (/^https?:\/\//i.test(trimmed)) {
    return `${trimmed.replace(/^http/i, 'ws')}/ws`;
  }
  return `ws://${trimmed}/ws`;
}

export class LanTransport implements TransportLike {
  private ws: WebSocket | null = null;
  private intentionalClose = false;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private everOpened = false;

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

  constructor(
    private readonly serverUrl: string,
    private readonly options: LanTransportOptions,
  ) {}

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect(): void {
    this.intentionalClose = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const url = buildWsUrl(this.serverUrl);
    if (!url) {
      this.options.onError?.('No LAN server address configured');
      this.stats.status = 'closed';
      return;
    }
    this.stats.status = this.everOpened ? 'retrying' : 'connecting';
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (error) {
      this.stats.status = 'retrying';
      this.stats.lastError = String(error);
      this.scheduleReconnect();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      const reconnected = this.everOpened;
      this.everOpened = true;
      this.reconnectAttempt = 0;
      this.stats.status = 'open';
      this.stats.reconnects = reconnected ? this.stats.reconnects + 1 : this.stats.reconnects;
      this.options.onOpen(reconnected);
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      this.stats.packetsIn += 1;
      const size = typeof event.data === 'string' ? event.data.length : (event.data as ArrayBuffer).byteLength;
      this.stats.bytesIn += size;
      this.options.onMessage(event.data as string | ArrayBuffer);
    };

    socket.onerror = () => {
      // Browsers do not expose useful details; onclose follows.
      this.stats.lastError = 'socket error';
      this.options.onError?.('LAN connection error');
    };

    socket.onclose = (event) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stats.status = this.intentionalClose ? 'closed' : 'retrying';
      this.options.onClose(event.code, event.reason || '');
      if (!this.intentionalClose) this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(5000, 450 * 2 ** Math.min(5, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose) this.connect();
    }, delay);
  }

  send(data: string | ArrayBuffer): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const buffered = this.ws.bufferedAmount ?? 0;
    this.stats.bufferedAmount = buffered;
    // Drop volatile game traffic when the socket is congested. Lobby JSON is
    // small and always allowed through.
    if (typeof data !== 'string' && buffered > MAX_BUFFERED_BYTES) return false;
    try {
      this.ws.send(data);
      this.stats.packetsOut += 1;
      this.stats.bytesOut += typeof data === 'string' ? data.length : data.byteLength;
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
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'client leave');
      } catch {
        /* already closed */
      }
      this.ws = null;
    }
    this.stats.status = 'closed';
  }
}

/**
 * The Celestial Cel - LAN PVP server.
 *
 * Run with `npm run lan` (tsx). Binds 0.0.0.0 so phones on the same Wi-Fi can
 * connect. Serves a tiny discovery/health HTTP API on the same port as the
 * WebSocket endpoint:
 *
 *   GET  /health   -> { ok, protocol, lanUrls, rooms }
 *   GET  /rooms    -> { rooms: [...] }
 *   WS   /ws       -> binary netcode + JSON lobby messages
 *
 * The simulation lives in ./rooms.ts and is fully unit-testable without ws.
 */

import http from 'node:http';
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import {
  LAN_CLIENT_DEV_PORT,
  LAN_PROTOCOL_VERSION,
  LAN_SERVER_PORT,
  LAN_TICK_HZ,
  NetInput,
  RoomConfig,
  decodeAction,
  decodeInput,
  decodePing,
  encodeEvent,
  encodePong,
  encodeSnapshot,
  sanitizePlayerName,
  sanitizeRoomCode,
} from '../src/net/protocol.ts';
import { PeerSink, RoomRegistry, ServerPlayer } from './rooms.ts';

const PORT = Number(process.env.LAN_PORT) || LAN_SERVER_PORT;
const HOST = process.env.LAN_HOST || '0.0.0.0';
const ALLOW_DEBUG = process.env.LAN_DEBUG !== '0';
const TICK_MS = 1000 / LAN_TICK_HZ;

interface ConnectionMeta {
  playerId: number;
  roomCode: string;
  windowStart: number;
  messageCount: number;
  inputCount: number;
  violations: number;
  joinedAt: number;
  slowSince: number;
}

interface SocketState {
  socket: WebSocket;
  meta: ConnectionMeta | null;
  sink: PeerSink;
}

const registry = new RoomRegistry({ allowDebug: ALLOW_DEBUG });
const sockets = new Map<WebSocket, SocketState>();

// ---------------------------------------------------------------------------
// LAN URL discovery
// ---------------------------------------------------------------------------

function lanAddresses(): string[] {
  const out: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  return [...new Set(out)];
}

function lanLinks() {
  return lanAddresses().map((ip) => ({
    address: ip,
    clientUrl: `http://${ip}:${LAN_CLIENT_DEV_PORT}/?lan=1`,
    serverUrl: `http://${ip}:${PORT}`,
  }));
}

function cors(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res: http.ServerResponse, code: number, payload: unknown): void {
  cors(res);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

const httpServer = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }
  const url = req.url ?? '/';
  if (url === '/health' || url.startsWith('/health?')) {
    sendJson(res, 200, {
      ok: true,
      name: 'The Celestial Cel LAN',
      protocol: LAN_PROTOCOL_VERSION,
      tickHz: LAN_TICK_HZ,
      serverTimeMs: Date.now(),
      port: PORT,
      clientPort: LAN_CLIENT_DEV_PORT,
      lanUrls: lanLinks(),
      rooms: registry.list(),
    });
    return;
  }
  if (url === '/rooms' || url.startsWith('/rooms?')) {
    sendJson(res, 200, { rooms: registry.list() });
    return;
  }
  sendJson(res, 404, { ok: false, error: 'not found', endpoints: ['/health', '/rooms', '/ws'] });
});

// ---------------------------------------------------------------------------
// WebSocket plumbing
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({
  server: httpServer,
  path: '/ws',
  maxPayload: 32 * 1024,
  perMessageDeflate: false,
});

function makeSink(socket: WebSocket): PeerSink {
  return {
    send(data) {
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.send(data as string | ArrayBuffer);
    },
    bufferedAmount() {
      return socket.bufferedAmount;
    },
    close(code, reason) {
      socket.close(code, reason);
    },
  };
}

function replyError(socket: WebSocket, code: string, message: string): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ t: 'error', code, message }));
}

function attachMeta(socket: WebSocket, roomCode: string, playerId: number): ConnectionMeta {
  const meta: ConnectionMeta = {
    playerId,
    roomCode,
    windowStart: Date.now(),
    messageCount: 0,
    inputCount: 0,
    violations: 0,
    joinedAt: Date.now(),
    slowSince: 0,
  };
  const state = sockets.get(socket);
  if (state) state.meta = meta;
  return meta;
}

function roomPlayer(meta: ConnectionMeta | null): { room: ReturnType<RoomRegistry['get']>; player: ServerPlayer | undefined } {
  if (!meta) return { room: undefined, player: undefined };
  const room = registry.get(meta.roomCode);
  return { room, player: room?.getPlayer(meta.playerId) };
}

function handleJson(socket: WebSocket, raw: string): void {
  const state = sockets.get(socket);
  if (!state) return;
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  const type = msg.t;
  const now = Date.now();
  const { room, player } = roomPlayer(state.meta);

  if (type === 'join') {
    if (state.meta) {
      replyError(socket, 'already_joined', 'This connection already joined a room');
      return;
    }
    if (Number(msg.version) !== LAN_PROTOCOL_VERSION) {
      replyError(socket, 'version', `Protocol mismatch. Server ${LAN_PROTOCOL_VERSION}. Reload the page.`);
      return;
    }
    const requestedCode = sanitizeRoomCode(msg.room);
    const shouldCreate = Boolean(msg.create) || !requestedCode;
    let target = requestedCode ? registry.get(requestedCode) : undefined;
    if (!target) {
      if (!shouldCreate) {
        replyError(socket, 'not_found', `Room ${requestedCode} is not running on this LAN server`);
        return;
      }
      target = registry.create((msg.config as RoomConfig | undefined) ?? { mode: 'ffa', scoreLimit: 10, durationSec: 240, teams: false }, requestedCode || undefined);
      console.log(`[lan] room ${target.code} created by ${sanitizePlayerName(msg.name)}`);
    }
    const result = target.addPlayer(
      sanitizePlayerName(msg.name),
      typeof msg.token === 'string' ? msg.token : undefined,
      state.sink,
      now,
    );
    if (!result.ok || !result.player) {
      replyError(socket, 'join_failed', result.error ?? 'Unable to join room');
      return;
    }
    attachMeta(socket, target.code, result.player.id);
    if (result.reconnected) {
      console.log(`[lan] ${result.player.name} reconnected to ${target.code} (${result.player.id})`);
    } else {
      console.log(`[lan] ${result.player.name} joined ${target.code} (${result.player.id})`);
    }
    socket.send(
      JSON.stringify({
        t: 'welcome',
        protocol: LAN_PROTOCOL_VERSION,
        playerId: result.player.id,
        token: result.token ?? result.player.token,
        code: target.code,
        serverTimeMs: now,
        room: target.roomState(),
      }),
    );
    return;
  }

  if (!room || !player || !state.meta) {
    replyError(socket, 'not_joined', 'Join a room first');
    return;
  }

  switch (type) {
    case 'ready':
      room.setReady(player.id, Boolean(msg.ready));
      break;
    case 'config':
      if (!room.setConfig(player.id, msg.config as RoomConfig)) {
        replyError(socket, 'config', player.id === room.hostId ? 'Invalid room configuration' : 'Only the host can change settings');
      }
      break;
    case 'start': {
      const res = room.startMatch(player.id, now);
      if (!res.ok) replyError(socket, 'start', res.error ?? 'Cannot start');
      break;
    }
    case 'rematch': {
      const res = room.requestRematch(player.id, now);
      if (!res.ok) replyError(socket, 'rematch', res.error ?? 'Cannot rematch');
      break;
    }
    case 'debug_force_start': {
      if (!ALLOW_DEBUG) {
        replyError(socket, 'debug', 'Debug helpers disabled (LAN_DEBUG=0)');
        break;
      }
      if (!room.debugForceStart(player.id, now)) {
        replyError(socket, 'debug', 'Could not force start');
      }
      break;
    }
    case 'debug_hit': {
      if (!ALLOW_DEBUG) break;
      const targetId = Number(msg.targetId) || undefined;
      const damage = Number(msg.damage) || 30;
      room.debugSimulateHit(player.id, targetId, damage, now);
      break;
    }
    case 'leave':
      room.removePlayer(player.id, now);
      state.meta = null;
      break;
    default:
      break;
  }
}

function handleBinary(socket: WebSocket, data: Buffer): void {
  const state = sockets.get(socket);
  if (!state) return;
  if (data.byteLength === 0) return;
  const op = data[0];
  if (op === 3) {
    const clientTime = decodePing(data);
    socket.send(encodePong(clientTime, Date.now(), Math.floor(Date.now() / TICK_MS)));
    return;
  }
  const { room, player } = roomPlayer(state.meta);
  if (!room || !player) return;
  const now = Date.now();
  if (op === 1) {
    state.meta!.inputCount += 1;
    if (state.meta!.inputCount > 75) {
      state.meta!.violations += 1;
      return;
    }
    let input: NetInput;
    try {
      input = decodeInput(data);
    } catch {
      state.meta!.violations += 1;
      return;
    }
    room.handleInput(player, input, now);
    return;
  }
  if (op === 2) {
    try {
      room.handleAction(player, decodeAction(data), now);
    } catch {
      state.meta!.violations += 1;
    }
  }
}

function enforceRate(socket: WebSocket, meta: ConnectionMeta): boolean {
  const now = Date.now();
  if (now - meta.windowStart >= 1000) {
    meta.windowStart = now;
    meta.messageCount = 0;
    meta.inputCount = 0;
  }
  meta.messageCount += 1;
  if (meta.messageCount > 220) {
    meta.violations += 1;
    if (meta.violations > 120) {
      socket.close(1008, 'rate limit');
    }
    return false;
  }
  return true;
}

wss.on('connection', (socket) => {
  const state: SocketState = {
    socket,
    meta: null,
    sink: makeSink(socket),
  };
  sockets.set(socket, state);

  socket.on('message', (data, isBinary) => {
    const current = sockets.get(socket);
    if (!current) return;
    if (current.meta && !enforceRate(socket, current.meta)) return;
    if (isBinary) handleBinary(socket, data);
    else handleJson(socket, data.toString('utf8'));
  });

  socket.on('close', () => {
    const current = sockets.get(socket);
    sockets.delete(socket);
    if (!current?.meta) return;
    const room = registry.get(current.meta.roomCode);
    if (room) {
      room.removePlayer(current.meta.playerId, Date.now());
      console.log(`[lan] player ${current.meta.playerId} left ${current.meta.roomCode} (grace ${15}s)`);
    }
  });

  socket.on('error', () => {
    /* close handler cleans up */
  });
});

// ---------------------------------------------------------------------------
// Authoritative tick loop
// ---------------------------------------------------------------------------

let lastTick = Date.now();
let tickCount = 0;
const tickTimer = setInterval(() => {
  const now = Date.now();
  const dt = Math.max(0.001, Math.min(0.1, (now - lastTick) / 1000));
  lastTick = now;
  tickCount += 1;

  registry.tickAll(1 / LAN_TICK_HZ, now);

  for (const room of registry.rooms.values()) {
    const events = room.drainEvents();
    const connected = room.connectedPlayers;
    for (const player of connected) {
      const socketState = player.sink
        ? [...sockets.values()].find((s) => s.meta?.roomCode === room.code && s.meta.playerId === player.id)
        : undefined;
      if (!socketState) continue;
      const socket = socketState.socket;
      if (socket.readyState !== WebSocket.OPEN) continue;
      const backlog = socket.bufferedAmount;
      if (backlog > 1_500_000) {
        if (!socketState.meta!.slowSince) socketState.meta!.slowSince = now;
        if (now - socketState.meta!.slowSince > 6000) {
          socket.close(1013, 'client too slow');
          continue;
        }
      } else {
        socketState.meta!.slowSince = 0;
      }
      if (backlog > 384_000) continue; // skip this snapshot under backpressure

      try {
        socket.send(encodeSnapshot(room.buildSnapshotFor(player.id, now)));
        const px = player.move.x;
        const pz = player.move.z;
        for (const ev of events) {
          if (ev.kind === 'hit' || ev.kind === 'melee' || ev.kind === 'smash' || ev.kind === 'beam') {
            if (Math.hypot(ev.x - px, ev.z - pz) > 120) continue;
          }
          socket.send(encodeEvent(ev));
        }
      } catch {
        /* ignore transient send errors */
      }
    }
    void dt;
  }
}, TICK_MS);

// ---------------------------------------------------------------------------
// Startup / shutdown
// ---------------------------------------------------------------------------

httpServer.listen(PORT, HOST, () => {
  const links = lanLinks();
  console.log('');
  console.log('  ✦ THE CELESTIAL CEL — LAN PVP SERVER');
  console.log(`  ├─ protocol v${LAN_PROTOCOL_VERSION} · ${LAN_TICK_HZ} Hz authoritative · ${ALLOW_DEBUG ? 'debug helpers ON' : 'debug helpers OFF'}`);
  console.log(`  ├─ websocket  ws://0.0.0.0:${PORT}/ws`);
  console.log(`  └─ health     http://127.0.0.1:${PORT}/health`);
  if (links.length === 0) {
    console.log('  ! No non-loopback IPv4 interface found. Phones cannot reach this machine.');
  } else {
    console.log('  LAN CLIENT URLS (share one with your phone):');
    for (const link of links) console.log(`    → ${link.clientUrl}`);
  }
  console.log(`  Desktop dev server:  npm run lan:dev  (http://127.0.0.1:${LAN_CLIENT_DEV_PORT})`);
  console.log('');
});

function shutdown(signal: string): void {
  console.log(`\n[lan] ${signal} — shutting down`);
  clearInterval(tickTimer);
  for (const socket of sockets.keys()) {
    try {
      socket.close(1001, 'server shutdown');
    } catch {
      /* ignore */
    }
  }
  wss.close();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export { httpServer, registry, tickCount };

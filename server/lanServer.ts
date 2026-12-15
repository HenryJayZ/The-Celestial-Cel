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

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
    // The built game is served from the SAME port as the WebSocket, so a phone
    // only ever needs one address. No Vite dev server required.
    clientUrl: `http://${ip}:${PORT}/?lan=1`,
    serverUrl: `http://${ip}:${PORT}`,
  }));
}

function cors(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res: http.ServerResponse, code: number, payload: unknown): void {
  cors(res);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

// ---------------------------------------------------------------------------
// Static hosting — the built game is served from the SAME port as the socket.
//
// A phone that scans `http://192.168.x.x:3199/?lan=ABCD` downloads index.html,
// its hashed JS/CSS bundle and then opens `ws://192.168.x.x:3199/ws`. One port,
// one firewall rule, no Vite process required on the host.
// ---------------------------------------------------------------------------

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(process.env.LAN_DIST || path.join(MODULE_DIR, '..', 'dist'));
const INDEX_FILE = path.join(DIST_DIR, 'index.html');
const ASSET_DIR = path.join(DIST_DIR, 'assets');

type FileStat = Awaited<ReturnType<typeof fs.promises.stat>>;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'image/vnd.radiance',
  '.ktx2': 'image/ktx2',
  '.bin': 'application/octet-stream',
  '.data': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function buildReady(): boolean {
  try {
    return fs.existsSync(INDEX_FILE);
  } catch {
    return false;
  }
}

async function statFile(target: string): Promise<FileStat | null> {
  try {
    return await fs.promises.stat(target);
  } catch {
    return null;
  }
}

function helpPage(): string {
  const links = lanLinks();
  const linkList =
    links.length > 0
      ? `<ul>${links.map((link) => `<li><code>${link.clientUrl.replace('?lan=1', '')}</code></li>`).join('')}</ul>`
      : '<p class="warn">No LAN IPv4 interface was detected on this machine. Connect Wi-Fi/Ethernet first.</p>';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Celestial Cel LAN — build missing</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 28px;
    background: radial-gradient(circle at 30% 10%, #241238 0%, #0a0614 55%, #05030b 100%);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #e9d5ff;
  }
  main {
    max-width: 660px; width: 100%; padding: 28px 26px 30px;
    border: 1px solid rgba(192, 132, 252, 0.35); border-radius: 4px;
    background: rgba(12, 8, 24, 0.86);
    box-shadow: 0 30px 120px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }
  .kicker { font-size: 9px; letter-spacing: 0.32em; text-transform: uppercase; color: #c084fc; }
  h1 { margin: 10px 0 6px; font-family: system-ui, sans-serif; font-style: italic; font-weight: 800; font-size: 30px; letter-spacing: 0.02em; color: #fff; }
  h1 span { color: #ff3d61; }
  p { font-size: 12.5px; line-height: 1.65; color: #b9aecb; }
  code { color: #9fd8ff; background: rgba(56, 189, 248, 0.1); padding: 1px 5px; border-radius: 3px; }
  pre { background: #06040d; border: 1px solid rgba(192, 132, 252, 0.22); padding: 12px 14px; overflow-x: auto; font-size: 12px; color: #a7f3d0; border-radius: 4px; }
  ol { padding-left: 20px; font-size: 12.5px; line-height: 1.9; color: #c7bed8; }
  ul { padding-left: 20px; font-size: 12px; line-height: 1.7; color: #9fd8ff; }
  .warn { color: #fda4af; }
  .badge { display: inline-block; margin-bottom: 14px; padding: 4px 9px; border: 1px solid rgba(255, 61, 97, 0.5); background: rgba(42, 11, 24, 0.8); color: #ff8fa3; font-size: 9px; letter-spacing: 0.2em; text-transform: uppercase; }
</style></head>
<body><main>
  <div class="badge">LAN server online · dist/ missing</div>
  <div class="kicker">The Celestial Cel</div>
  <h1>BUILD THE GAME <span>FIRST</span>.</h1>
  <p>The LAN server is running and the WebSocket endpoint is healthy, but there is no built client to serve from <code>${DIST_DIR}</code>.</p>
  <ol>
    <li>On this machine (the host), open a terminal in the project folder.</li>
    <li>Run the build + server in one shot:</li>
  </ol>
  <pre>npm run lan:serve</pre>
  <p>…or build once and then run the server:</p>
  <pre>npm run build
npm run lan</pre>
  <p>Then reload this page on the phone. Client and netcode both live on port <code>${PORT}</code>.</p>
  <div class="kicker" style="margin-top:22px">Detected LAN addresses</div>
  ${linkList}
  <p style="margin-top:22px;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#6d6382">
    Health endpoint: <code>/health</code> · Socket: <code>/ws</code>
  </p>
</main></body></html>`;
}

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): Promise<void> {
  const head = req.method === 'HEAD';
  if (!buildReady()) {
    const body = helpPage();
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(body)),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(head ? undefined : body);
    return;
  }

  let rel = pathname;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    /* malformed escape: keep the raw path */
  }
  rel = rel.replace(/^\/+/, '');
  const wantsAsset = Boolean(path.extname(rel));
  let target = path.resolve(DIST_DIR, rel);
  if (target !== DIST_DIR && !target.startsWith(DIST_DIR + path.sep)) {
    sendJson(res, 403, { ok: false, error: 'forbidden' });
    return;
  }

  let stat = await statFile(target);
  if (stat?.isDirectory()) {
    target = path.join(target, 'index.html');
    stat = await statFile(target);
  }
  if (!stat || !stat.isFile()) {
    if (wantsAsset) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(head ? undefined : 'Not found');
      return;
    }
    // SPA fallback: every non-file route (/?lan=ABCD, /lobby, …) boots index.html.
    target = INDEX_FILE;
    stat = await statFile(target);
  }
  if (!stat) {
    sendJson(res, 404, { ok: false, error: 'not found' });
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const isHtml = ext === '.html';
  const immutable = target.startsWith(ASSET_DIR + path.sep);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': String(stat.size),
    'Cache-Control': isHtml ? 'no-cache' : immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  if (head) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(target);
  stream.on('error', () => {
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'method not allowed' });
    return;
  }
  const url = req.url ?? '/';
  const pathname = url.split('?')[0] || '/';
  if (pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      name: 'The Celestial Cel LAN',
      protocol: LAN_PROTOCOL_VERSION,
      tickHz: LAN_TICK_HZ,
      serverTimeMs: Date.now(),
      port: PORT,
      clientPort: PORT,
      buildReady: buildReady(),
      lanUrls: lanLinks(),
      rooms: registry.list(),
    });
    return;
  }
  if (pathname === '/rooms') {
    sendJson(res, 200, { rooms: registry.list() });
    return;
  }
  if (pathname === '/ws') {
    sendJson(res, 426, { ok: false, error: 'websocket only', hint: `connect ws://<host>:${PORT}/ws` });
    return;
  }
  await serveStatic(req, res, pathname);
}

const httpServer = http.createServer((req, res) => {
  void handleRequest(req, res).catch((error) => {
    console.error('[lan] request failed', error);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal error' });
    else res.end();
  });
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
  const ready = buildReady();
  console.log('');
  console.log('  ✦ THE CELESTIAL CEL — LAN PVP SERVER');
  console.log(`  ├─ protocol v${LAN_PROTOCOL_VERSION} · ${LAN_TICK_HZ} Hz authoritative · ${ALLOW_DEBUG ? 'debug helpers ON' : 'debug helpers OFF'}`);
  console.log(`  ├─ game+ws  http://0.0.0.0:${PORT}/  ·  ws://0.0.0.0:${PORT}/ws`);
  console.log(`  └─ health    http://127.0.0.1:${PORT}/health`);
  if (ready) {
    console.log(`  ├─ static    ${DIST_DIR} (built game served on :${PORT})`);
  } else {
    console.log(`  ├─ static    MISSING — ${DIST_DIR}`);
    console.log('  │  run `npm run build` (or `npm run lan:serve`) so phones get the game too.');
  }
  if (links.length === 0) {
    console.log('  ! No non-loopback IPv4 interface found. Phones cannot reach this machine.');
  } else {
    console.log('  LAN CLIENT URLS (share one with your phone):');
    for (const link of links) console.log(`    → ${link.clientUrl.replace('?lan=1', '')}`);
  }
  console.log(`  Optional hot-reload dev client:  npm run lan:dev  (http://127.0.0.1:${LAN_CLIENT_DEV_PORT})`);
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

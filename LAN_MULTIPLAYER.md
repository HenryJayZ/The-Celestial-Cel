# LAN Multiplayer — The Celestial Cel

Zero-cloud, LAN-first PVP with desktop ↔ phone crossplay. A local Node.js
WebSocket server owns the match at 30 Hz; clients send inputs and intents, never
damage. No accounts, no internet, no game server outside your Wi-Fi.

## Run

```bash
# terminal 1 — authoritative LAN server (TCP 3199)
npm run lan

# terminal 2 — client dev server on 3200, bound to all interfaces
npm run lan:dev
```

Open `http://127.0.0.1:3200/?lan=1` on the desktop. The lobby shows every LAN
IPv4 URL (`http://192.168.x.x:3200/?lan=1`) and a real scannable QR for the
current room. On a phone connected to the same Wi-Fi, either scan the QR or
open the URL and enter the 4-character room code.

Production can also serve the built `dist/` from any static server; point the
lobby's **LAN SERVER** field at `http://<host>:3199`.

## Controls

Desktop: `WASD` move · mouse look (click arena to capture) · `LMB` laser eyes ·
`RMB` super beam · `E` melee · `Q` smash · `Space` jump / ascend · `F` flight ·
`C` parry · `Shift` sprint · `Esc` pause.

Phone: left joystick, drag anywhere else to look, touch buttons for LASER,
BEAM, DASH, SMASH, JUMP, PUNCH, PARRY and FLY.

## Modes

- **DUEL** — 1v1, default first to 5.
- **FREE-FOR-ALL** — up to 8 Cels, score limit configurable.
- **TEAM CLASH** — crimson vs cyan, friendly fire off.
- Host configures mode/score/time in the lobby. All non-host players ready up.
- Kills, respawns (3 s), results, host rematch, host migration and 15 s
  reconnect grace are handled by the server.

## Architecture

```
src/net/protocol.ts        shared binary wire format + lobby types (no DOM/Node)
src/net/movement.ts        deterministic movement, ray/hurtbox maths, damage caps
src/net/snapshotBuffer.ts  snapshot interpolation + adaptive render delay
src/net/transport.ts       browser WebSocket + reconnect/backpressure
src/net/lanClient.ts       join/reconnect, input, prediction/reconciliation, HUD
src/net/qr.ts              offline QR encoder (vendored MIT uqr, byte + ECC L)
src/engine/lanArena.ts     Three.js cosmic arena, pooled Cel rigs/VFX, camera,
                           keyboard + mouse + touch input
src/components/LanPortal.tsx      cosmic glass lobby, QR, room code, roster, config
src/components/LanHUD.tsx         vitals/latency/scoreboard/killfeed/results,
                                  mobile joystick + power buttons
src/components/LanMultiplayer.tsx orchestration + DEV `window.__lanDebug`
server/lanServer.ts        HTTP health/discovery + ws endpoint + 30 Hz tick loop
server/rooms.ts            authoritative rooms (testable without ws)
```

### Networking model

- **30 Hz authoritative tick.** Clients send input/intent at 30 Hz.
- **Client prediction** runs the same deterministic `stepMovement` at 30 Hz.
- **Snapshots** include `selfAckSeq`; the client compares the acknowledged
  prediction state, softly blends small errors and hard-resyncs/replays beyond
  2 m (teleports, respawns).
- **Interpolation** buffers ~90–200 ms (jitter adaptive); remote players render
  between two snapshots using shortest-path yaw. Local player is not
  interpolated from snapshots.
- **Binary snapshots** are ~23 + 20 bytes/player (≈183 B for 8 players at 30 Hz).
- **Interest management** culls remote snapshots beyond 140 m and hit VFX events
  beyond 120 m (the current arena is 62 m radius so everyone is relevant).
- **Backpressure**: snapshots are skipped above 384 KB buffered; clients above
  1.5 MB for 6 s are closed. Rate limits cap 220 messages/s and 75 input
  packets/s per connection.

### Combat authority / anti-cheat

Clients can only send movement+look, action intents (melee/smash/dodge) and
debug intents in dev. The server:

- clamps move magnitude, yaw/pitch and arena bounds;
- ignores stale/duplicate input sequence numbers, caps the input queue at 3;
- rejects teleports by comparing reported position to authority (>9 m);
- resolves laser/beam hits from server positions with capsule ray tests;
- owns damage, kill credit, score, respawn timers and match end;
- enforces melee 480 ms / smash 6 s / dodge 1.15 s cooldowns and a sliding
  damage-per-second ledger (laser 42, beam 102, melee 40, smash 64);
- disables friendly fire and respects spawn shields / dodge invulnerability.

WebSocket transport is plain `ws://`; this is intended for a trusted home LAN.

## Mobile join

The lobby QR encodes:

```
http://<best-LAN-IP>:3200/?lan=<ROOM>
```

`?lan=ROOM` pre-fills the room code; a returning player with a saved LAN name
auto-joins on scan. If the host's phone URL is `127.0.0.1`, use the LAN URL shown
in the lobby instead. Phone and PC must be on the same subnet and the AP must
not isolate clients.

## Firewall / ports

- TCP **3199** — HTTP discovery (`/health`, `/rooms`) and WebSocket (`/ws`).
- TCP **3200** — Vite client during development.
- On Linux: allow both ports (e.g. `sudo ufw allow 3199/tcp`, `3200/tcp`).
- Windows: allow Node.js on private networks when prompted.
- `npm run lan` binds `0.0.0.0` and prints every non-loopback IPv4 URL.

## Tests

```bash
npm run lan:test     # 8 netcode unit/integration tests, no browser
npm run lan:probe    # starts server+vite, desktop + Android Playwright clients
```

`lan:test` covers protocol round-trip, room config/sanitisation, interpolation,
deterministic movement/jump/flight/arena clamp, ray hits, friendly fire, damage
DPS caps, room lifecycle/host migration/reconnect, results/rematch, and two
simulated clients moving and lasering each other.

Screenshots from the last probe run are written to `/tmp/opencode/lan/lan-*.png`
and a JSON report to `/tmp/opencode/lan/lan-probe-report.json`.

## DEV debug bridge

In `import.meta.env.DEV`:

```js
window.__lanDebug.state()                     // room, peers, HP, RTT, snapshots
window.__lanDebug.forceStart()                // host starts immediately
window.__lanDebug.simulateHit(targetId, 100)  // server-validated test damage
window.__lanDebug.setLook(yaw, pitch)
window.__lanDebug.setMove(x, y)
window.__lanDebug.setHeld('laser', true)
window.__lanDebug.arenaStats()
```

Set `LAN_DEBUG=0 npm run lan` to disable the server-side debug intents.

## Known limitations

- PVP uses a dedicated flat cosmic arena with normalised Cel stats; the
  open-world city is suspended while a LAN match runs (single-player remains
  untouched).
- Teams are auto-assigned alternating; no team switching UI.
- Interest culling/backpressure are implemented but the small arena means all
  players are normally in range.
- No encryption/authentication beyond room codes and reconnect tokens; trusted
  LAN only. No NAT traversal or internet play.
- Rematch is host-controlled; clients wait for the host.
- Headless SwiftShader probes show inflated RTT because software WebGL stalls
  the main thread; real hardware reports single-digit LAN RTT. Headless
  Chromium also throttles background tabs, so the probe uses two browser
  processes and explicit focus hand-offs.

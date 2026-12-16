/**
 * ONLINE MULTIPLAYER transport tests.
 *
 * The host room is transport-free by design, so an in-memory `LocalTransport`
 * pair can stand in for a WebRTC data channel. These tests prove the lobby
 * handshake, host-authoritative snapshots and binary input forwarding all work
 * without a browser, a PeerJS broker or a LAN server.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { LanClient } from './lanClient.ts';
import { LocalTransport } from './localTransport.ts';
import { OnlineHostSession } from './onlineHost.ts';
import { DEFAULT_ROOM_CONFIG, LAN_PROTOCOL_VERSION } from './protocol.ts';

interface AttachedClient {
  client: LanClient;
  transport: LocalTransport;
}

function attachClient(
  session: OnlineHostSession,
  channelId: string,
  options: { name: string; roomCode?: string },
): AttachedClient {
  const holder: { transport: LocalTransport | null } = { transport: null };
  const client = new LanClient({
    serverUrl: '',
    roomCode: options.roomCode ?? session.code,
    playerName: options.name,
    create: false,
    config: DEFAULT_ROOM_CONFIG,
    onState: () => {},
    transportFactory: (transportOptions) => {
      const transport = new LocalTransport(transportOptions);
      transport.onOutbound = (data) => {
        if (typeof data === 'string') session.handleText(channelId, data);
        else session.handleBinary(channelId, data);
      };
      holder.transport = transport;
      return transport;
    },
  });
  const transport = holder.transport as LocalTransport;
  assert.ok(transport, 'transport factory was not used');
  session.attachChannel(channelId, transport.sink());
  client.start();
  return { client, transport };
}

test('online host forwards lobby join, roster, ready and authoritative snapshots over a mock transport', () => {
  const session = new OnlineHostSession('T3ST9', { mode: 'duel', scoreLimit: 5, durationSec: 120, teams: false });
  const host = attachClient(session, 'host', { name: 'Nova' });
  assert.equal(session.code, 'T3ST9');
  assert.equal(host.client.selfId, 1, 'first peer becomes player 1');
  assert.equal(host.client.roomCode, 'T3ST9');
  assert.equal(host.client.phase, 'lobby');
  assert.equal(host.client.getState().isHost, true);

  const guest = attachClient(session, 'guest', { name: 'Vega' });
  assert.equal(guest.client.selfId, 2);
  assert.equal(host.client.players.length, 2, 'roster broadcast did not reach the host');
  assert.equal(session.connectedCount, 2);

  guest.client.setReady(true);
  assert.equal(host.client.players.find((player) => player.id === 2)?.ready, true);

  host.client.startMatch();
  assert.equal(host.client.phase, 'countdown');
  assert.equal(guest.client.phase, 'countdown', 'phase change did not reach the guest');

  let clock = Date.now() + 3300;
  session.tick(1 / 30, clock);
  assert.equal(host.client.phase, 'playing');

  for (let i = 0; i < 6; i += 1) {
    clock += 33;
    session.tick(1 / 30, clock);
  }
  assert.ok(host.client.snapshotCount > 0, 'host received no snapshots');
  assert.ok(guest.client.snapshotCount > 0, 'guest received no snapshots');
  const hud = guest.client.getHudSnapshot();
  assert.equal(hud.players.length, 2);
  assert.equal(hud.phase, 'playing');

  // Binary INPUT forwarding: the guest predicts and sends, the host room moves.
  const startZ = session.room.getPlayer(2)!.move.z;
  guest.client.setMove(0, 1);
  for (let i = 0; i < 24; i += 1) {
    clock += 33;
    guest.client.update(0.033, clock);
    session.tick(1 / 30, clock);
  }
  const moved = Math.abs(session.room.getPlayer(2)!.move.z - startZ);
  assert.ok(moved > 0.5, `forwarded input did not move the guest (dz=${moved.toFixed(2)})`);
});

test('online host rejects wrong room codes and duplicate joins, then releases state on leave', () => {
  const session = new OnlineHostSession('DUPE', DEFAULT_ROOM_CONFIG);
  const received: Array<string | ArrayBuffer> = [];
  const transport = new LocalTransport({
    onOpen: () => {},
    onClose: () => {},
    onMessage: (data) => received.push(data),
    onError: () => {},
  });
  transport.onOutbound = (data) => {
    if (typeof data === 'string') session.handleText('wire', data);
    else session.handleBinary('wire', data);
  };
  session.attachChannel('wire', transport.sink());
  transport.connect();

  const jsonErrors = () =>
    received
      .filter((frame): frame is string => typeof frame === 'string')
      .map((frame) => JSON.parse(frame) as { t?: string; code?: string; room?: { code?: string } })
      .filter((message) => message.t === 'error');

  transport.sendJson({ t: 'join', version: LAN_PROTOCOL_VERSION, room: 'NOPE', name: 'X' });
  assert.ok(jsonErrors().some((message) => message.code === 'not_found'), 'wrong code was not rejected');

  transport.sendJson({ t: 'join', version: LAN_PROTOCOL_VERSION, room: 'DUPE', name: 'Nova' });
  assert.equal(session.connectedCount, 1);
  assert.equal(session.room.getPlayer(1)?.name, 'Nova');

  transport.sendJson({ t: 'join', version: LAN_PROTOCOL_VERSION, room: 'DUPE', name: 'Nova' });
  assert.ok(jsonErrors().some((message) => message.code === 'already_joined'), 'duplicate join was not rejected');
  assert.equal(session.connectedCount, 1);

  transport.sendJson({ t: 'leave' });
  assert.equal(session.connectedCount, 0, 'leave did not release the roster slot');
  assert.equal(session.channelCount, 1, 'the channel must stay usable for a rejoin');

  session.detachChannel('wire');
  assert.equal(session.channelCount, 0);
});

test('online loopback host is a normal player and a dropped channel disconnects the client', () => {
  const session = new OnlineHostSession('LOOP5', DEFAULT_ROOM_CONFIG);
  const host = attachClient(session, 'self', { name: 'Host' });
  assert.equal(session.connectedCount, 1);
  assert.equal(host.client.getState().isHost, true);
  assert.deepEqual(session.getChannelIds(), ['self']);

  host.transport.dropPeer('The online host went offline');
  assert.equal(host.client.status, 'disconnected');
  assert.match(host.client.error, /offline/);

  session.detachChannel('self');
  assert.equal(session.connectedCount, 0);
  assert.equal(session.channelCount, 0);
});

test('online host rejects protocol mismatches without creating a player', () => {
  const session = new OnlineHostSession('VERIFY', DEFAULT_ROOM_CONFIG);
  const received: Array<string | ArrayBuffer> = [];
  const transport = new LocalTransport({
    onOpen: () => {},
    onClose: () => {},
    onMessage: (data) => received.push(data),
    onError: () => {},
  });
  transport.onOutbound = (data) => {
    if (typeof data === 'string') session.handleText('old', data);
    else session.handleBinary('old', data);
  };
  session.attachChannel('old', transport.sink());
  transport.connect();
  transport.sendJson({ t: 'join', version: LAN_PROTOCOL_VERSION + 1, room: 'VERIFY', name: 'Old' });

  const error = received
    .filter((frame): frame is string => typeof frame === 'string')
    .map((frame) => JSON.parse(frame) as { t?: string; code?: string })
    .find((message) => message.t === 'error');
  assert.equal(error?.code, 'version');
  assert.equal(session.connectedCount, 0);
});

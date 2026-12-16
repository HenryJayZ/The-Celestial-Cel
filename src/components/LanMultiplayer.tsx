import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createLanArena, LanArenaAPI } from '../engine/lanArena';
import {
  LanClient,
  LanClientState,
  LanHudSnapshot,
  getDefaultLanServerBase,
  loadLanPlayerName,
  normalizeServerBase,
  rememberLanServer,
  saveLanPlayerName,
} from '../net/lanClient';
import { NetEvent, RoomConfig, sanitizeRoomCode } from '../net/protocol';
import { OnlineHostInfo, OnlineJoinRequest, OnlineSession } from '../net/onlineSession';
import { LanPortal, LanJoinRequest } from './LanPortal';
import { OnlinePortal } from './OnlinePortal';
import { KillFeedEntry, LanHUD } from './LanHUD';

interface LanMultiplayerProps {
  open: boolean;
  /** `lan` = local Wi-Fi server, `online` = direct P2P room-code play. */
  mode?: 'lan' | 'online';
  onClose: () => void;
}

function weaponLabel(weapon: string): string {
  switch (weapon) {
    case 'beam':
      return 'SUPER BEAM';
    case 'melee':
      return 'MELEE';
    case 'smash':
      return 'SMASH';
    case 'parry':
      return 'PARRY';
    default:
      return 'LASER';
  }
}

export const LanMultiplayer: React.FC<LanMultiplayerProps> = ({ open, mode = 'lan', onClose }) => {
  const online = mode === 'online';
  const [clientState, setClientState] = useState<LanClientState | null>(null);
  const [hostInfo, setHostInfo] = useState<OnlineHostInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState<LanHudSnapshot | null>(null);
  const [killfeed, setKillfeed] = useState<KillFeedEntry[]>([]);
  const [damageFlash, setDamageFlash] = useState(0);
  const [lastKillerName, setLastKillerName] = useState('');
  const [scoresOpen, setScoresOpen] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [arenaReady, setArenaReady] = useState(false);
  const [mobile, setMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 860;
  });

  const clientRef = useRef<LanClient | null>(null);
  const onlineRef = useRef<OnlineSession | null>(null);
  const arenaRef = useRef<LanArenaAPI | null>(null);
  const arenaHostRef = useRef<HTMLDivElement | null>(null);
  const killIdRef = useRef(1);
  const prevHpRef = useRef(-1);
  const autoJoinRef = useRef(false);
  const pausedRef = useRef(false);
  const initialName = useRef(loadLanPlayerName());
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const initialCode = online
    ? sanitizeRoomCode(params.get('online') ?? '')
    : sanitizeRoomCode(params.get('lan') === '1' ? '' : params.get('lan') ?? '');
  const initialServer = online ? '' : normalizeServerBase(params.get('server') ?? getDefaultLanServerBase());

  const matchActive = Boolean(
    clientState && (clientState.phase === 'countdown' || clientState.phase === 'playing' || clientState.phase === 'results'),
  );
  const sessionKey = clientState ? `${clientState.roomCode}:${clientState.selfId}` : '';

  useEffect(() => {
    pausedRef.current = paused;
    arenaRef.current?.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    const query = window.matchMedia?.('(pointer: coarse)');
    const onResize = () => setMobile(window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 860);
    window.addEventListener('resize', onResize);
    query?.addEventListener?.('change', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      query?.removeEventListener?.('change', onResize);
    };
  }, []);

  // -------------------------------------------------------------------------
  // Disconnect / close
  // -------------------------------------------------------------------------
  const teardown = useCallback(() => {
    const session = onlineRef.current;
    if (session) {
      session.leave();
      onlineRef.current = null;
    }
    const client = clientRef.current;
    if (client) {
      client.leave();
      clientRef.current = null;
    }
    arenaRef.current?.dispose();
    arenaRef.current = null;
    setClientState(null);
    setHud(null);
    setKillfeed([]);
    setBusy(false);
    setPaused(false);
    setLastKillerName('');
    setDamageFlash(0);
    setHostInfo(null);
    prevHpRef.current = -1;
  }, []);

  useEffect(() => {
    if (!open) return;
    return () => {
      const session = onlineRef.current;
      if (session) {
        session.leave();
        onlineRef.current = null;
      }
      if (clientRef.current) {
        clientRef.current.leave();
        clientRef.current = null;
      }
      arenaRef.current?.dispose();
      arenaRef.current = null;
    };
  }, [open]);

  // -------------------------------------------------------------------------
  // Client lifecycle
  // -------------------------------------------------------------------------
  const handleEvent = useCallback((event: NetEvent) => {
    arenaRef.current?.handleEvent(event);
    const client = clientRef.current;
    if (!client) return;
    if (event.kind === 'kill') {
      const killer = client.players.find((p) => p.id === event.attacker);
      const victim = client.players.find((p) => p.id === event.target);
      const color =
        event.attacker > 0
          ? `#${(
              [0xff3d61, 0x38bdf8, 0xa855f7, 0x34d399, 0xfbbf24, 0xf472b6, 0x22d3ee, 0xf97316][(event.attacker - 1) % 8] ?? 0xffffff
            )
              .toString(16)
              .padStart(6, '0')}`
          : '#ffffff';
      const entry: KillFeedEntry = {
        id: killIdRef.current++,
        killer: killer?.name ?? 'THE ARENA',
        victim: victim?.name ?? 'CEL',
        color,
        weapon: weaponLabel(event.weapon),
        at: performance.now(),
      };
      setKillfeed((previous) => [...previous.slice(-5), entry]);
      if (event.target === client.selfId) setLastKillerName(killer?.name ?? 'THE ARENA');
    }
  }, []);

  const startClient = useCallback(
    (request: OnlineJoinRequest & Partial<Pick<LanJoinRequest, 'serverUrl'>>) => {
      teardown();
      saveLanPlayerName(request.name);
      setBusy(true);
      if (online) {
        // ONLINE: P2P room hosted by a browser. The host runs the authoritative
        // room locally; guests dial it through the free PeerJS broker.
        const session = new OnlineSession({
          request: {
            name: request.name,
            code: request.code,
            create: request.create,
            config: request.config,
          },
          onState: (next) => {
            setClientState(next);
            if (next.connected && next.roomCode && next.phase !== 'lobby') setBusy(false);
            if (next.status === 'error' || next.status === 'disconnected') setBusy(false);
            if (next.phase === 'lobby' && next.connected) setBusy(false);
          },
          onEvent: handleEvent,
          onHostInfo: setHostInfo,
        });
        onlineRef.current = session;
        clientRef.current = session.client;
        session.start();
        return;
      }
      // Remember the PC address that actually worked so a reload / app relaunch
      // does not fall back to localhost.
      const serverUrl = request.serverUrl ?? '';
      if (serverUrl) rememberLanServer(serverUrl);
      const client = new LanClient({
        serverUrl,
        roomCode: request.code,
        playerName: request.name,
        create: request.create,
        config: request.config,
        onState: (next) => {
          setClientState(next);
          if (next.connected && next.roomCode && next.phase !== 'lobby') setBusy(false);
          if (next.status === 'error' || next.status === 'disconnected') setBusy(false);
          if (next.phase === 'lobby' && next.connected) setBusy(false);
        },
        onEvent: handleEvent,
      });
      clientRef.current = client;
      client.start();
    },
    [handleEvent, online, teardown],
  );

  // QR / deep link auto-join for returning players.
  useEffect(() => {
    if (!open || clientRef.current || autoJoinRef.current) return;
    if (initialCode.length >= 4 && initialName.current) {
      autoJoinRef.current = true;
      startClient({
        serverUrl: initialServer,
        name: initialName.current,
        code: initialCode,
        create: false,
        config: { mode: 'ffa', teams: false, scoreLimit: 10, durationSec: 240 },
      });
    }
  }, [open, initialCode, initialServer, startClient]);

  // -------------------------------------------------------------------------
  // Arena lifecycle
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!open || !matchActive || !clientRef.current || !arenaHostRef.current) return;
    const arena = createLanArena(arenaHostRef.current, clientRef.current, {
      isMobile: mobile,
      onRequestPause: () => {
        setPaused(true);
        setScoresOpen(false);
      },
    });
    arenaRef.current = arena;
    arena.setMobileMode(mobile);
    arena.setActive(clientState?.phase !== 'results');
    arena.setPaused(pausedRef.current || clientState?.phase === 'results');
    setArenaReady(true);
    return () => {
      arena.dispose();
      if (arenaRef.current === arena) arenaRef.current = null;
      setArenaReady(false);
    };
    // Recreate only when the match/room session changes, not on every state tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, matchActive, sessionKey]);

  useEffect(() => {
    arenaRef.current?.setMobileMode(mobile);
  }, [mobile]);

  useEffect(() => {
    if (!arenaRef.current) return;
    arenaRef.current.setActive(clientState?.phase === 'playing' || clientState?.phase === 'countdown');
    if (clientState?.phase === 'results') arenaRef.current.setPaused(true);
    if (clientState?.phase === 'countdown') {
      setKillfeed([]);
      setLastKillerName('');
      setDamageFlash(0);
      setPaused(false);
      prevHpRef.current = -1;
    }
  }, [clientState?.phase]);

  // -------------------------------------------------------------------------
  // 4 Hz HUD polling (never re-render the app per packet)
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!open || !clientState) return;
    const sample = () => {
      const client = clientRef.current;
      if (!client) return;
      const next = client.getHudSnapshot();
      setHud(next);
      const hp = next.self?.hp ?? -1;
      if (prevHpRef.current >= 0 && hp >= 0 && hp < prevHpRef.current - 0.4) {
        setDamageFlash(1);
        window.setTimeout(() => setDamageFlash(0), 140);
      }
      prevHpRef.current = hp;
      setKillfeed((previous) => previous.filter((entry) => performance.now() - entry.at < 6500));
      setPointerLocked(Boolean(arenaRef.current?.isPointerLocked()));
      if (next.phase === 'results') setScoresOpen(false);
    };
    sample();
    const timer = window.setInterval(sample, 250);
    return () => window.clearInterval(timer);
  }, [open, clientState?.roomCode, clientState?.phase, clientState?.matchId]);

  // -------------------------------------------------------------------------
  // Debug bridge (DEV only)
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!import.meta.env.DEV || !open) return;
    const api = {
      mode,
      state: () => {
        const client = clientRef.current;
        if (!client) return null;
        return { ...client.getDebugState(), arena: arenaRef.current?.getStats() ?? null };
      },
      roomState: () => clientRef.current?.getState() ?? null,
      forceStart: () => clientRef.current?.debugForceStart(),
      simulateHit: (targetId?: number, damage = 30) => clientRef.current?.debugSimulateHit(targetId, damage),
      setMove: (x: number, y: number) => arenaRef.current?.setMove(x, y),
      setHeld: (action: 'jump' | 'crouch' | 'laser' | 'beam' | 'parry' | 'sprint', active: boolean) =>
        arenaRef.current?.setHeld(action, active),
      addLook: (dx: number, dy: number) => arenaRef.current?.addLook(dx, dy),
      setLook: (yaw: number, pitch: number) => clientRef.current?.setLook(yaw, pitch),
      action: (kind: 'melee' | 'smash' | 'dodge') => arenaRef.current?.action(kind),
      toggleFlight: () => arenaRef.current?.toggleFlight(),
      pause: () => setPaused(true),
      resume: () => setPaused(false),
      leave: () => teardown(),
      arenaStats: () => arenaRef.current?.getStats() ?? null,
    };
    (window as unknown as { __lanDebug?: typeof api }).__lanDebug = api;
    return () => {
      const existing = (window as unknown as { __lanDebug?: typeof api }).__lanDebug;
      if (existing === api) delete (window as unknown as { __lanDebug?: typeof api }).__lanDebug;
    };
  }, [mode, open, teardown]);

  // -------------------------------------------------------------------------
  // Handlers
  // -------------------------------------------------------------------------
  const handleClose = useCallback(() => {
    teardown();
    onClose();
  }, [onClose, teardown]);

  const handleLeaveRoom = useCallback(() => {
    teardown();
  }, [teardown]);

  const handleResume = useCallback(() => {
    setPaused(false);
    arenaRef.current?.setPaused(false);
    if (!mobile) arenaRef.current?.requestPointerLock();
  }, [mobile]);

  const handlePause = useCallback(() => {
    setPaused(true);
    document.exitPointerLock?.();
  }, []);

  const handleReady = useCallback((ready: boolean) => {
    clientRef.current?.setReady(ready);
  }, []);

  const handleStart = useCallback(() => {
    clientRef.current?.startMatch();
  }, []);

  const handleSetConfig = useCallback((config: RoomConfig) => {
    clientRef.current?.setConfig(config);
  }, []);

  const handleRematch = useCallback(() => {
    clientRef.current?.requestRematch();
  }, []);

  if (!open) return null;

  return (
    <>
      {matchActive && (
        <div className="fixed inset-0 z-20" data-lan-match="true">
          <div ref={arenaHostRef} className="absolute inset-0" data-lan-arena-host="true" />
        </div>
      )}

      {clientState && matchActive && hud && (
        <LanHUD
          key={`hud-${arenaReady ? 'ready' : 'pending'}`}
          state={clientState}
          hud={hud}
          killfeed={killfeed}
          damageFlash={damageFlash}
          paused={paused}
          mobile={mobile}
          arenaRef={arenaRef}
          pointerLocked={pointerLocked}
          onPause={handlePause}
          onResume={handleResume}
          onLeave={handleLeaveRoom}
          onRematch={handleRematch}
          onToggleScores={() => setScoresOpen((value) => !value)}
          scoresOpen={scoresOpen}
          lastKillerName={lastKillerName}
        />
      )}

      {!matchActive &&
        (online ? (
          <OnlinePortal
            open={open}
            state={clientState}
            initialName={initialName.current}
            initialCode={initialCode}
            busy={busy}
            hostInfo={hostInfo}
            onJoin={startClient}
            onLeaveRoom={handleLeaveRoom}
            onClose={handleClose}
            onReady={handleReady}
            onStart={handleStart}
            onSetConfig={handleSetConfig}
          />
        ) : (
          <LanPortal
            open={open}
            state={clientState}
            initialCode={initialCode}
            initialServer={initialServer}
            initialName={initialName.current}
            busy={busy}
            onJoin={startClient}
            onLeaveRoom={handleLeaveRoom}
            onClose={handleClose}
            onReady={handleReady}
            onStart={handleStart}
            onSetConfig={handleSetConfig}
          />
        ))}
    </>
  );
};

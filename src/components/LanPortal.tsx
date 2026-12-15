import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clipboard,
  Copy,
  Crown,
  Loader2,
  LogOut,
  Play,
  Radio,
  RefreshCw,
  Router,
  Server,
  Settings2,
  Shield,
  Smartphone,
  Swords,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  LAN_MAX_PLAYERS,
  LAN_SERVER_PORT,
  MatchMode,
  RoomConfig,
  sanitizePlayerName,
  sanitizeRoomCode,
} from '../net/protocol';
import {
  LanClientState,
  loadSavedLanServer,
  normalizeServerBase,
  rememberLanServer,
} from '../net/lanClient';
import { qrDataUrl } from '../net/qr';

export interface LanJoinRequest {
  serverUrl: string;
  name: string;
  code: string;
  create: boolean;
  config: RoomConfig;
}

interface LanPortalProps {
  open: boolean;
  state: LanClientState | null;
  initialCode: string;
  initialServer: string;
  initialName: string;
  busy: boolean;
  onJoin: (request: LanJoinRequest) => void;
  onLeaveRoom: () => void;
  onClose: () => void;
  onReady: (ready: boolean) => void;
  onStart: () => void;
  onSetConfig: (config: RoomConfig) => void;
}

interface HealthInfo {
  ok?: boolean;
  protocol?: number;
  tickHz?: number;
  port?: number;
  buildReady?: boolean;
  lanUrls?: Array<{ address: string; clientUrl: string; serverUrl: string }>;
  rooms?: Array<{ code: string; hostName: string; mode: MatchMode; phase: string; players: number; maxPlayers: number }>;
}

const MODES: Array<{ id: MatchMode; label: string; icon: React.ReactNode }> = [
  { id: 'duel', label: '1V1', icon: <Swords className="w-3.5 h-3.5" /> },
  { id: 'ffa', label: 'FFA', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'tdm', label: 'TEAMS', icon: <Shield className="w-3.5 h-3.5" /> },
];

const MODE_LABEL: Record<MatchMode, string> = {
  duel: 'DUEL',
  ffa: 'FREE-FOR-ALL',
  tdm: 'TEAM CLASH',
};

const PLAYER_COLORS = ['#ff3d61', '#38bdf8', '#a855f7', '#34d399', '#fbbf24', '#f472b6', '#22d3ee', '#f97316'];

/** Wait this long with no user input before hosting a room on our own. */
const AUTO_HOST_DELAY_MS = 2000;
const MATCH_SECONDS = 240;

function playerInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'C'
  );
}

function teamHex(team: number): string {
  return team === 0 ? '#ff3d61' : '#38bdf8';
}

function modeAccent(mode: MatchMode): string {
  return mode === 'duel' ? '#ff3d61' : mode === 'tdm' ? '#38bdf8' : '#a855f7';
}

function isLoopbackHost(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase();
  return !value || value === 'localhost' || value === '127.0.0.1' || value === '0.0.0.0' || value === '::1';
}

/** LAN base implied by the page address (empty for localhost / native shells). */
function pageHostBase(): string {
  if (typeof window === 'undefined') return '';
  const host = window.location.hostname;
  if (!host || isLoopbackHost(host)) return '';
  return `http://${host}:${LAN_SERVER_PORT}`;
}

function pageHostName(): string {
  if (typeof window === 'undefined') return '';
  return window.location.hostname || '';
}

async function probeUrl(base: string, timeoutMs = 1600): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal, cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export const LanPortal: React.FC<LanPortalProps> = ({
  open,
  state,
  initialCode,
  initialServer,
  initialName,
  busy,
  onJoin,
  onLeaveRoom,
  onClose,
  onReady,
  onStart,
  onSetConfig,
}) => {
  const [serverUrl, setServerUrl] = useState(initialServer);
  const [name, setName] = useState(initialName);
  const [joinCode, setJoinCode] = useState(initialCode);
  const [mode, setMode] = useState<MatchMode>('ffa');
  const [scoreLimit, setScoreLimit] = useState(10);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [serverError, setServerError] = useState('');
  const [copied, setCopied] = useState('');
  const [savedServer, setSavedServer] = useState(() => loadSavedLanServer());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [findStatus, setFindStatus] = useState('');

  const copyTimer = useRef<number | null>(null);
  const autoHostedRef = useRef(false);
  const touchedRef = useRef(false);
  const autoHostTimer = useRef<number | null>(null);

  useEffect(() => {
    setJoinCode(initialCode);
  }, [initialCode]);

  // New host target => allow one more auto-host.
  useEffect(() => {
    autoHostedRef.current = false;
    touchedRef.current = false;
  }, [serverUrl]);

  // -------------------------------------------------------------------------
  // Host discovery (1 request per 5 s, or on demand)
  // -------------------------------------------------------------------------
  const probeHealth = useCallback(async () => {
    const base = normalizeServerBase(serverUrl);
    if (!base) {
      setHealth(null);
      setServerError('');
      return;
    }
    try {
      const controller = new AbortController();
      const abort = window.setTimeout(() => controller.abort(), 2400);
      const res = await fetch(`${base}/health`, { signal: controller.signal, cache: 'no-store' });
      window.clearTimeout(abort);
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as HealthInfo;
      setHealth(data);
      setServerError('');
      rememberLanServer(base);
      setSavedServer(base);
    } catch {
      setHealth(null);
      setServerError('NO HOST');
    }
  }, [serverUrl]);

  useEffect(() => {
    if (!open) return;
    void probeHealth();
    const timer = window.setInterval(() => void probeHealth(), 5000);
    return () => window.clearInterval(timer);
  }, [open, probeHealth]);

  const inRoom = Boolean(state?.roomCode && (state.phase === 'lobby' || state.connected));
  const rooms = health?.rooms ?? [];
  const online = Boolean(health?.ok);

  // -------------------------------------------------------------------------
  // Join / host
  // -------------------------------------------------------------------------
  const roomConfig = useMemo<RoomConfig>(
    () => ({ mode, teams: mode === 'tdm', scoreLimit, durationSec: MATCH_SECONDS }),
    [mode, scoreLimit],
  );

  const hostRoom = useCallback(() => {
    touchedRef.current = true;
    autoHostedRef.current = true;
    const base = normalizeServerBase(serverUrl);
    rememberLanServer(base);
    setSavedServer(base);
    onJoin({
      serverUrl: base,
      name: sanitizePlayerName(name),
      code: '',
      create: true,
      config: roomConfig,
    });
  }, [name, onJoin, roomConfig, serverUrl]);

  const joinRoom = useCallback(
    (code: string) => {
      touchedRef.current = true;
      autoHostedRef.current = true;
      const base = normalizeServerBase(serverUrl);
      rememberLanServer(base);
      setSavedServer(base);
      onJoin({
        serverUrl: base,
        name: sanitizePlayerName(name),
        code: sanitizeRoomCode(code),
        create: false,
        config: { mode: 'ffa', teams: false, scoreLimit: 10, durationSec: MATCH_SECONDS },
      });
    },
    [name, onJoin, serverUrl],
  );

  // Auto-host: nobody on this LAN hosts yet, the player touched nothing => give
  // them a room instead of a menu. Any tap cancels it.
  useEffect(() => {
    if (!open || !online || busy || inRoom) return;
    if (initialCode) return;
    if (autoHostedRef.current || touchedRef.current) return;
    if (rooms.length > 0) return;
    autoHostTimer.current = window.setTimeout(() => {
      autoHostTimer.current = null;
      if (touchedRef.current || autoHostedRef.current) return;
      hostRoom();
    }, AUTO_HOST_DELAY_MS);
    return () => {
      if (autoHostTimer.current) {
        window.clearTimeout(autoHostTimer.current);
        autoHostTimer.current = null;
      }
    };
  }, [open, online, busy, inRoom, initialCode, rooms.length, hostRoom]);

  // -------------------------------------------------------------------------
  // FIND HOST: page host -> saved -> typed, first one that answers wins.
  // -------------------------------------------------------------------------
  const findHost = useCallback(async () => {
    setFinding(true);
    setFindStatus('');
    const seen = new Set<string>();
    const candidates: string[] = [];
    for (const raw of [pageHostBase(), savedServer, normalizeServerBase(serverUrl)]) {
      const base = normalizeServerBase(raw);
      if (!base || seen.has(base)) continue;
      seen.add(base);
      candidates.push(base);
    }
    let found = '';
    for (const base of candidates) {
      if (await probeUrl(base)) {
        found = base;
        break;
      }
    }
    setFinding(false);
    if (found) {
      setServerUrl(found);
      rememberLanServer(found);
      setSavedServer(found);
      setFindStatus('FOUND');
      return;
    }
    setFindStatus('NO SERVER');
  }, [savedServer, serverUrl]);

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopied(label);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(''), 1400);
  };

  if (!open) return null;

  // -------------------------------------------------------------------------
  // Derived lobby data
  // -------------------------------------------------------------------------
  const connectedPlayers = state?.players.filter((p) => p.connected) ?? [];
  const self = state?.players.find((p) => p.id === state.selfId);
  const others = connectedPlayers.filter((p) => p.id !== state?.hostId);
  const allReady = others.length > 0 && others.every((p) => p.ready);
  const canStart = connectedPlayers.length >= 2 && allReady;
  const readyLabel = others.length === 0 ? 'WAITING FOR CELS' : allReady ? 'ALL READY' : 'WAITING ON READY';
  const roomCap = state?.config.mode === 'duel' ? 2 : LAN_MAX_PLAYERS;
  const roomAccent = modeAccent(state?.config.mode ?? 'ffa');

  const roomUrl = useMemo(() => {
    if (!state?.roomCode) return '';
    const advertised = health?.lanUrls?.[0]?.clientUrl?.split('?')[0] ?? '';
    const typed = normalizeServerBase(serverUrl);
    let typedIsLan = false;
    if (/^https?:\/\//i.test(typed)) {
      try {
        typedIsLan = !isLoopbackHost(new URL(typed).hostname);
      } catch {
        typedIsLan = false;
      }
    }
    const base = advertised || pageHostBase() || (typedIsLan ? typed : '');
    if (!base) return '';
    return `${base.replace(/\/+$/, '')}/?lan=${state.roomCode}`;
  }, [state?.roomCode, health, serverUrl]);

  const statusLine = online ? 'Same Wi-Fi. Tap a room.' : serverError || 'Not connected.';

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-0 sm:p-5 [@media(max-height:600px)]:p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lan-title"
      data-lan-portal="true"
    >
      <div className="absolute inset-0 bg-[#05030b]/94" />
      <div className="absolute inset-0 lan-starfield opacity-70 pointer-events-none" />
      <div className="absolute inset-0 lan-scanlines opacity-40 pointer-events-none" />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: 'radial-gradient(circle at 50% 35%, rgba(168,85,247,0.18), transparent 55%)' }}
      />

      <div className="relative w-full h-full sm:h-auto sm:max-h-[94vh] max-w-[760px] overflow-y-auto lan-panel cut-corner mx-0 sm:mx-4 shadow-[0_30px_120px_rgba(0,0,0,0.8)]">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-[#c084fc]/18 bg-[#0a0614]/95">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-9 h-9 shrink-0 grid place-items-center cut-corner-sm bg-[#1b0f2f] border border-[#c084fc]/45">
              <Wifi className="w-4 h-4 text-[#e9d5ff]" />
              <span
                className={`absolute -right-1 -top-1 w-2.5 h-2.5 rounded-full ${
                  online ? 'bg-[#34d399] shadow-[0_0_10px_#34d399]' : 'bg-[#ff3d61] shadow-[0_0_10px_#ff3d61]'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="font-mono-hud text-[8px] tracking-[0.32em] text-[#c084fc] uppercase">LAN</div>
              <h2
                id="lan-title"
                className="font-display font-extrabold italic text-xl sm:text-2xl tracking-[0.1em] text-white leading-none"
              >
                {inRoom ? 'LOBBY' : 'MULTIPLAYER'}
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-ui-interactive="true"
              aria-label="Refresh LAN server"
              onClick={() => void probeHealth()}
              className="cel-btn cut-corner-sm w-9 h-9 grid place-items-center border border-[#c084fc]/35 bg-[#160c28] hover:bg-[#2a1646] text-[#e9d5ff] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-ui-interactive="true"
              aria-label="Close LAN multiplayer"
              onClick={onClose}
              className="cel-btn cut-corner-sm w-9 h-9 grid place-items-center border border-[#c084fc]/35 bg-[#160c28] hover:bg-[#2a1646] text-[#e9d5ff] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {state?.error && (
          <div
            className="mx-4 sm:mx-6 mt-3 flex items-center gap-2 border border-[#ff3d61]/45 bg-[#2a0b18]/80 px-3 py-2 text-[11px] text-[#ffd0da] cut-corner-sm"
            role="alert"
          >
            <WifiOff className="w-4 h-4 shrink-0" />
            <span className="flex-1 truncate">{state.error}</span>
          </div>
        )}

        {inRoom ? (
          /* ==================== LOBBY ==================== */
          <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-4">
            <div className="flex flex-col gap-3.5 min-w-0">
              <div className="flex items-center gap-3">
                <div
                  data-lan-room-code={state?.roomCode}
                  className="font-display font-extrabold italic text-6xl sm:text-7xl tracking-[0.16em] text-white hud-stroke leading-none"
                  style={{ textShadow: `0 0 40px ${roomAccent}88` }}
                >
                  {state?.roomCode}
                </div>
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={() => copy('code', state?.roomCode ?? '')}
                  aria-label="Copy room code"
                  className="cel-btn cut-corner-sm w-9 h-9 grid place-items-center border border-[#c084fc]/35 bg-[#160c28] hover:bg-[#2a1646] text-[#e9d5ff] cursor-pointer"
                >
                  {copied === 'code' ? <Check className="w-4 h-4 text-[#34d399]" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-hud text-[10px] tracking-[0.16em] uppercase">
                <span style={{ color: roomAccent }}>{MODE_LABEL[state?.config.mode ?? 'ffa']}</span>
                <span className="text-[#6d6382]">·</span>
                <span className="text-[#c7bed8]">
                  {connectedPlayers.length}/{roomCap}
                </span>
                <span className="text-[#6d6382]">·</span>
                <span className={allReady ? 'text-[#6ee7b7]' : 'text-[#fbbf24]'}>{readyLabel}</span>
              </div>

              <div className="flex flex-col gap-1.5">
                {connectedPlayers.map((player, index) => {
                  const color = state?.config.teams
                    ? teamHex(player.team)
                    : PLAYER_COLORS[index % PLAYER_COLORS.length];
                  return (
                    <div
                      key={player.id}
                      data-lan-player-row={player.id}
                      className={`relative flex items-center gap-3 border px-3 py-2 cut-corner-sm ${
                        player.id === state?.selfId
                          ? 'bg-[#1a1030]/85 border-[#c084fc]/55'
                          : 'bg-[#0c0818]/80 border-white/10'
                      }`}
                    >
                      <div
                        className="w-9 h-9 shrink-0 grid place-items-center cut-corner-sm font-display font-extrabold text-base text-[#07060d]"
                        style={{ background: `linear-gradient(145deg, ${color}, ${color}99)` }}
                      >
                        {playerInitials(player.name)}
                      </div>
                      <div className="min-w-0 flex-1 flex items-center gap-1.5">
                        <span className="font-display font-bold text-base tracking-[0.05em] text-white truncate">
                          {player.name}
                        </span>
                        {player.host && <Crown className="w-3.5 h-3.5 text-[#fbbf24]" aria-label="Host" />}
                        {player.id === state?.selfId && (
                          <span className="font-mono-hud text-[8px] px-1 py-0.5 border border-[#c084fc]/50 text-[#e9d5ff]">
                            YOU
                          </span>
                        )}
                      </div>
                      {player.ready ? (
                        <span className="flex items-center gap-1 font-mono-hud text-[9px] tracking-[0.14em] text-[#6ee7b7]">
                          <Check className="w-3.5 h-3.5" /> READY
                        </span>
                      ) : (
                        <span className="font-mono-hud text-[9px] tracking-[0.14em] text-[#a79bb8]">STANDBY</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {state?.isHost ? (
                <button
                  type="button"
                  data-ui-interactive="true"
                  data-lan-start="true"
                  disabled={!canStart}
                  onClick={onStart}
                  className={`cel-btn cut-corner w-full py-4 font-display font-extrabold italic text-2xl tracking-[0.14em] ${
                    canStart
                      ? 'bg-[#ff244c] hover:bg-[#ff3d61] text-white shadow-[0_0_30px_rgba(255,36,76,0.35)] cursor-pointer'
                      : 'bg-[#1b1428] text-[#6d6382] border border-white/10 cursor-not-allowed'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Play className="w-5 h-5" /> START
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  data-ui-interactive="true"
                  data-lan-ready="true"
                  onClick={() => onReady(!self?.ready)}
                  className={`cel-btn cut-corner w-full py-4 font-display font-extrabold italic text-2xl tracking-[0.14em] cursor-pointer ${
                    self?.ready
                      ? 'bg-[#0c3b2f] border border-[#34d399]/55 text-[#a7f3d0]'
                      : 'bg-[#a855f7] hover:bg-[#c084fc] text-white shadow-[0_0_26px_rgba(168,85,247,0.35)]'
                  }`}
                >
                  {self?.ready ? 'READY' : 'I AM READY'}
                </button>
              )}

              {state?.isHost && !canStart && (
                <div className="font-mono-hud text-[9px] tracking-[0.14em] text-[#fbbf24] uppercase">
                  {connectedPlayers.length < 2 ? 'NEED ONE MORE CEL' : 'EVERYONE MUST READY'}
                </div>
              )}

              {state?.isHost && (
                <div className="flex flex-wrap gap-1.5">
                  {MODES.map((entry) => {
                    const active = (state?.config.mode ?? 'ffa') === entry.id;
                    const disabled = entry.id === 'duel' && connectedPlayers.length > 2;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        data-ui-interactive="true"
                        data-lan-mode={entry.id}
                        disabled={disabled}
                        onClick={() => {
                          const limit = entry.id === 'duel' ? 5 : entry.id === 'tdm' ? 15 : 10;
                          setMode(entry.id);
                          setScoreLimit(limit);
                          onSetConfig({ mode: entry.id, teams: entry.id === 'tdm', scoreLimit: limit, durationSec: MATCH_SECONDS });
                        }}
                        className={`cel-btn cut-corner-sm px-2.5 py-1.5 border font-mono-hud text-[9px] tracking-[0.12em] uppercase ${
                          active
                            ? 'bg-[#241238] border-[#c084fc]/70 text-white'
                            : 'bg-[#0c0818] border-white/10 text-[#a99cbd] hover:border-[#c084fc]/40'
                        } ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <span className="inline-flex items-center gap-1">
                          {entry.icon} {entry.label}
                        </span>
                      </button>
                    );
                  })}
                  <div className="flex items-center gap-2 px-1 font-mono-hud text-[9px] text-[#8e82a6]">
                    FIRST TO {state?.config.scoreLimit}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={onLeaveRoom}
                  className="cel-btn cut-corner-sm px-3.5 py-2 border border-white/15 bg-[#120b20] hover:bg-[#241337] text-[#c7bed8] font-mono-hud text-[9px] tracking-[0.18em] uppercase cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 inline mr-1.5" /> LEAVE
                </button>
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={() => setAdvancedOpen((value) => !value)}
                  className="cel-btn cut-corner-sm px-3.5 py-2 border border-white/10 bg-[#0b0716] hover:bg-[#1a1030] text-[#a79bb8] font-mono-hud text-[9px] tracking-[0.18em] uppercase cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5 inline mr-1.5" /> ADVANCED
                </button>
              </div>

              {advancedOpen && (
                <div className="border border-white/10 bg-[#0b0716]/80 p-3 cut-corner-sm">
                  <div className="flex items-center gap-2 font-mono-hud text-[8.5px] tracking-[0.2em] text-[#a79bb8] uppercase mb-2">
                    <Server className="w-3 h-3" /> LAN ENDPOINTS
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {(health?.lanUrls ?? []).map((entry) => (
                      <div key={entry.address} className="flex items-center gap-2">
                        <button
                          type="button"
                          data-ui-interactive="true"
                          data-lan-server-option={entry.address}
                          onClick={() => {
                            setServerUrl(entry.serverUrl);
                            rememberLanServer(entry.serverUrl);
                            setSavedServer(normalizeServerBase(entry.serverUrl));
                          }}
                          className="flex-1 text-left font-mono-hud text-[9.5px] text-[#9fd8ff] hover:text-white break-all cursor-pointer"
                        >
                          {entry.clientUrl}
                        </button>
                        <button
                          type="button"
                          data-ui-interactive="true"
                          aria-label={`Copy ${entry.clientUrl}`}
                          onClick={() => copy(entry.address, entry.clientUrl)}
                          className="cel-btn cut-corner-sm w-6 h-6 grid place-items-center border border-white/12 bg-[#120b20] text-[#9fd8ff] hover:text-white cursor-pointer shrink-0"
                        >
                          {copied === entry.address ? (
                            <Check className="w-3 h-3 text-[#34d399]" />
                          ) : (
                            <Clipboard className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    ))}
                    {(!health?.lanUrls || health.lanUrls.length === 0) && (
                      <span className="font-mono-hud text-[9.5px] text-[#fda4af]">No LAN IPv4 found.</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Secondary: QR + link */}
            <div className="flex flex-col items-center gap-2 lg:w-[168px]">
              {roomUrl ? (
                <>
                  <img
                    data-lan-qr={state?.roomCode}
                    src={qrDataUrl(roomUrl, { size: 168, dark: '#120b1e', light: '#f6f2ff' })}
                    alt={`QR code to join room ${state?.roomCode}`}
                    className="w-[120px] h-[120px] lg:w-[150px] lg:h-[150px] bg-[#f6f2ff] p-1.5 cut-corner-sm opacity-90"
                  />
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={() => copy('link', roomUrl)}
                    className="cel-btn cut-corner-sm px-2.5 py-1.5 border border-[#c084fc]/30 bg-[#160c28] text-[#c7bed8] font-mono-hud text-[8.5px] tracking-[0.16em] uppercase cursor-pointer"
                  >
                    {copied === 'link' ? <Check className="w-3 h-3 inline mr-1" /> : <Smartphone className="w-3 h-3 inline mr-1" />}
                    {copied === 'link' ? 'COPIED' : 'LINK'}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          /* ==================== HOME ==================== */
          <div
            className="p-4 sm:p-6 flex flex-col gap-3"
            onPointerDownCapture={() => {
              touchedRef.current = true;
            }}
            onFocusCapture={() => {
              touchedRef.current = true;
            }}
          >
            {!online && (
              <div data-lan-hostpanel="true" className="flex flex-col gap-2">
                <div className="flex gap-2">
                  <div className="flex-1 min-w-0 flex items-center gap-2 border border-[#ff3d61]/45 bg-[#2a0b18]/70 px-3 py-2.5 cut-corner-sm">
                    <Router className="w-4 h-4 text-[#ff8fa3] shrink-0" />
                    <input
                      data-lan-server-input="true"
                      value={serverUrl}
                      onChange={(e) => {
                        setServerUrl(e.target.value);
                        setFindStatus('');
                      }}
                      spellCheck={false}
                      inputMode="url"
                      autoCapitalize="off"
                      autoCorrect="off"
                      placeholder="192.168.x.x:3199"
                      aria-label="Host PC address"
                      className="flex-1 min-w-0 bg-transparent outline-none font-mono-hud text-[12px] text-[#ffd0da] placeholder:text-[#a86a7a]"
                    />
                  </div>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    data-lan-find-host="true"
                    disabled={finding}
                    onClick={() => void findHost()}
                    className="cel-btn cut-corner-sm px-4 py-2.5 border border-[#ff3d61]/55 bg-[#3a0f1e] hover:bg-[#4d1428] text-[#ffd0da] font-mono-hud text-[10px] tracking-[0.16em] uppercase cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {finding ? <Loader2 className="w-4 h-4 animate-spin" /> : 'FIND HOST'}
                  </button>
                </div>
                <div className="flex items-center gap-2 min-h-[16px]">
                  <span className="font-mono-hud text-[8.5px] tracking-[0.14em] uppercase text-[#ff8fa3]">
                    {findStatus || 'Same Wi-Fi.'}
                  </span>
                  {pageHostBase() && (
                    <button
                      type="button"
                      data-ui-interactive="true"
                      data-lan-use-page-host="true"
                      onClick={() => {
                        const base = pageHostBase();
                        setServerUrl(base);
                        rememberLanServer(base);
                        setSavedServer(base);
                      }}
                      className="cel-btn cut-corner-sm px-2 py-0.5 border border-white/15 bg-[#160c28] text-[#c7bed8] font-mono-hud text-[8px] tracking-[0.14em] uppercase cursor-pointer"
                    >
                      THIS PC · {pageHostName()}
                    </button>
                  )}
                  {savedServer && normalizeServerBase(savedServer) !== normalizeServerBase(serverUrl) && (
                    <button
                      type="button"
                      data-ui-interactive="true"
                      data-lan-use-saved="true"
                      onClick={() => setServerUrl(savedServer)}
                      className="cel-btn cut-corner-sm px-2 py-0.5 border border-white/15 bg-[#160c28] text-[#c7bed8] font-mono-hud text-[8px] tracking-[0.14em] uppercase cursor-pointer"
                    >
                      RECENT · {savedServer.replace(/^https?:\/\//, '')}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Identity */}
            <div className="flex gap-2">
              <input
                data-lan-name-input="true"
                value={name}
                maxLength={16}
                onChange={(e) => setName(e.target.value)}
                placeholder="YOUR NAME"
                className="flex-1 min-w-0 bg-[#080510] border border-white/15 focus:border-[#c084fc] outline-none px-3 py-2.5 font-display font-bold text-lg tracking-[0.06em] text-white cut-corner-sm placeholder:text-[#6d6382]"
              />
              <input
                data-lan-code-input="true"
                value={joinCode}
                maxLength={5}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                placeholder="CODE"
                aria-label="Room code"
                className="w-[104px] shrink-0 bg-[#080510] border border-white/15 focus:border-[#38bdf8] outline-none px-2 py-2.5 text-center font-display font-extrabold text-lg tracking-[0.22em] text-white cut-corner-sm placeholder:text-[#6d6382]"
              />
            </div>

            {/* Mode (host preference) */}
            <div className="flex gap-1.5">
              {MODES.map((entry) => {
                const active = mode === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-ui-interactive="true"
                    data-lan-mode={entry.id}
                    onClick={() => {
                      setMode(entry.id);
                      setScoreLimit(entry.id === 'duel' ? 5 : entry.id === 'tdm' ? 15 : 10);
                    }}
                    className={`cel-btn flex-1 py-2 border font-mono-hud text-[9.5px] tracking-[0.14em] uppercase cut-corner-sm ${
                      active
                        ? 'bg-[#241238] border-[#c084fc]/70 text-white'
                        : 'bg-[#0a0614]/70 border-white/10 text-[#a99cbd] hover:border-[#c084fc]/40'
                    } cursor-pointer`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {entry.icon} {entry.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* HOST / JOIN */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-ui-interactive="true"
                data-lan-create="true"
                data-lan-tab="create"
                disabled={busy || !online}
                onClick={hostRoom}
                className={`cel-btn cut-corner py-4 font-display font-extrabold italic text-xl tracking-[0.16em] ${
                  busy || !online
                    ? 'bg-[#1b1428] text-[#6d6382] border border-white/10 cursor-not-allowed'
                    : 'bg-[#ff244c] hover:bg-[#ff3d61] text-white shadow-[0_0_30px_rgba(255,36,76,0.35)] cursor-pointer'
                }`}
              >
                {busy ? <Loader2 className="w-5 h-5 animate-spin inline mr-2" /> : <Radio className="w-5 h-5 inline mr-2" />}
                HOST
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-lan-join="true"
                data-lan-tab="join"
                disabled={busy || !online || joinCode.length < 4}
                onClick={() => joinRoom(joinCode)}
                className={`cel-btn cut-corner py-4 font-display font-extrabold italic text-xl tracking-[0.16em] ${
                  busy || !online || joinCode.length < 4
                    ? 'bg-[#1b1428] text-[#6d6382] border border-white/10 cursor-not-allowed'
                    : 'bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#07060d] shadow-[0_0_30px_rgba(56,189,248,0.35)] cursor-pointer'
                }`}
              >
                <Play className="w-5 h-5 inline mr-2" /> JOIN
              </button>
            </div>

            {/* Nearby rooms — one tap */}
            {rooms.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {rooms.map((room) => (
                  <button
                    key={room.code}
                    type="button"
                    data-ui-interactive="true"
                    data-lan-room-row={room.code}
                    onClick={() => joinRoom(room.code)}
                    className="cel-btn flex items-center gap-3 border border-white/10 bg-[#0b0716]/85 hover:border-[#c084fc]/55 px-3 py-2.5 cut-corner-sm text-left cursor-pointer"
                  >
                    <span className="font-display font-extrabold text-xl tracking-[0.16em] text-white">{room.code}</span>
                    <span className="font-mono-hud text-[9px] tracking-[0.1em] text-[#a79bb8] uppercase flex-1 truncate">
                      {room.hostName} · {MODE_LABEL[room.mode] ?? 'FFA'} · {room.players}/{room.maxPlayers}
                    </span>
                    <Play className="w-4 h-4 text-[#6ee7b7] shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {/* One line of guidance, status + advanced */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className={`font-mono-hud text-[9px] tracking-[0.14em] uppercase ${online ? 'text-[#6d6382]' : 'text-[#fda4af]'}`}>
                {online ? statusLine : serverError || statusLine}
              </span>
              {online && health?.buildReady === false && (
                <span
                  className="font-mono-hud text-[8.5px] px-1.5 py-0.5 border border-[#fbbf24]/45 text-[#fde68a] uppercase"
                  title="Run npm run lan:serve on the host PC so phones can download the game"
                >
                  BUILD MISSING
                </span>
              )}
              <button
                type="button"
                data-ui-interactive="true"
                onClick={() => setAdvancedOpen((value) => !value)}
                className="cel-btn cut-corner-sm px-2.5 py-1 border border-white/10 bg-[#0b0716] hover:bg-[#1a1030] text-[#a79bb8] font-mono-hud text-[8.5px] tracking-[0.16em] uppercase cursor-pointer shrink-0"
              >
                <Settings2 className="w-3 h-3 inline mr-1" /> ADVANCED
              </button>
            </div>

            {/* Advanced: server address, endpoints, tuning (online only, the
                offline card above already owns the address input) */}
            {online && (
              <div className={advancedOpen ? 'flex flex-col gap-2' : 'hidden'}>
                <div className="flex gap-2">
                  <div className="flex-1 min-w-0 flex items-center gap-2 border border-white/12 bg-[#080510] px-3 py-2 cut-corner-sm">
                    <Server className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                    <input
                      data-lan-server-input="true"
                      value={serverUrl}
                      onChange={(e) => {
                        setServerUrl(e.target.value);
                        setFindStatus('');
                      }}
                      spellCheck={false}
                      inputMode="url"
                      autoCapitalize="off"
                      autoCorrect="off"
                      placeholder="192.168.x.x:3199"
                      aria-label="LAN server address"
                      className="flex-1 min-w-0 bg-transparent outline-none font-mono-hud text-[11.5px] text-[#e9d5ff] placeholder:text-[#6d6382]"
                    />
                    <span className={`w-2 h-2 rounded-full shrink-0 ${online ? 'bg-[#34d399]' : 'bg-[#ff3d61]'}`} />
                  </div>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    data-lan-find-host="true"
                    disabled={finding}
                    onClick={() => void findHost()}
                    className="cel-btn cut-corner-sm px-3 py-2 border border-[#38bdf8]/45 bg-[#071422] hover:bg-[#0d2237] text-[#9fd8ff] font-mono-hud text-[9px] tracking-[0.14em] uppercase cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {finding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'FIND HOST'}
                  </button>
                </div>

                {(health?.lanUrls ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(health?.lanUrls ?? []).map((entry) => {
                      const active = normalizeServerBase(entry.serverUrl) === normalizeServerBase(serverUrl);
                      return (
                        <button
                          key={`chip-${entry.address}`}
                          type="button"
                          data-ui-interactive="true"
                          data-lan-server-option={entry.address}
                          onClick={() => {
                            setServerUrl(entry.serverUrl);
                            rememberLanServer(entry.serverUrl);
                            setSavedServer(normalizeServerBase(entry.serverUrl));
                          }}
                          className={`cel-btn cut-corner-sm px-2 py-1 border font-mono-hud text-[9px] cursor-pointer ${
                            active
                              ? 'border-[#34d399]/60 bg-[#06251d] text-[#a7f3d0]'
                              : 'border-[#38bdf8]/45 bg-[#071422] text-[#9fd8ff] hover:text-white'
                          }`}
                        >
                          {entry.address}
                        </button>
                      );
                    })}
                  </div>
                )}

                <label className="flex items-center gap-3 font-mono-hud text-[9px] tracking-[0.14em] text-[#8e82a6] uppercase">
                  FIRST TO {scoreLimit}
                  <input
                    type="range"
                    min={3}
                    max={30}
                    value={scoreLimit}
                    onChange={(e) => setScoreLimit(Number(e.target.value))}
                    className="flex-1 accent-[#ff3d61]"
                  />
                </label>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

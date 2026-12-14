import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Server,
  Shield,
  Signal,
  Smartphone,
  Swords,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  LAN_MAX_PLAYERS,
  MatchMode,
  RoomConfig,
  sanitizePlayerName,
  sanitizeRoomCode,
} from '../net/protocol';
import { LanClientState, normalizeServerBase } from '../net/lanClient';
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
  lanUrls?: Array<{ address: string; clientUrl: string; serverUrl: string }>;
  rooms?: Array<{ code: string; hostName: string; mode: MatchMode; phase: string; players: number; maxPlayers: number }>;
}

const MODES: Array<{ id: MatchMode; label: string; sub: string; icon: React.ReactNode }> = [
  { id: 'duel', label: 'DUEL', sub: '1 v 1 · first to 5', icon: <Swords className="w-4 h-4" /> },
  { id: 'ffa', label: 'FREE-FOR-ALL', sub: 'up to 8 · every Cel for herself', icon: <Users className="w-4 h-4" /> },
  { id: 'tdm', label: 'TEAM CLASH', sub: 'crimson vs cyan', icon: <Shield className="w-4 h-4" /> },
];

const MODE_LABEL: Record<MatchMode, string> = {
  duel: 'DUEL',
  ffa: 'FREE-FOR-ALL',
  tdm: 'TEAM CLASH',
};

function playerInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'C';
}

function teamHex(team: number): string {
  return team === 0 ? '#ff3d61' : '#38bdf8';
}

function modeAccent(mode: MatchMode): string {
  return mode === 'duel' ? '#ff3d61' : mode === 'tdm' ? '#38bdf8' : '#a855f7';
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
  const [tab, setTab] = useState<'create' | 'join'>(initialCode ? 'join' : 'create');
  const [mode, setMode] = useState<MatchMode>('ffa');
  const [scoreLimit, setScoreLimit] = useState(10);
  const [durationSec, setDurationSec] = useState(240);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [serverError, setServerError] = useState('');
  const [copied, setCopied] = useState('');
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    setJoinCode(initialCode);
    if (initialCode) setTab('join');
  }, [initialCode]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer: number | null = null;
    const load = async () => {
      const base = normalizeServerBase(serverUrl);
      if (!base) {
        setServerError('Enter the LAN server address');
        setHealth(null);
        return;
      }
      try {
        const controller = new AbortController();
        const abort = window.setTimeout(() => controller.abort(), 2200);
        const res = await fetch(`${base}/health`, { signal: controller.signal, cache: 'no-store' });
        window.clearTimeout(abort);
        if (!res.ok) throw new Error(`Server responded ${res.status}`);
        const data = (await res.json()) as HealthInfo;
        if (cancelled) return;
        setHealth(data);
        setServerError('');
      } catch (error) {
        if (cancelled) return;
        setHealth(null);
        setServerError(error instanceof Error && error.name === 'AbortError' ? 'LAN server did not answer' : 'LAN server offline');
      }
    };
    void load();
    timer = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [open, serverUrl]);

  const inRoom = Boolean(state?.roomCode && (state.phase === 'lobby' || state.connected));
  const roomUrl = useMemo(() => {
    if (!state?.roomCode) return '';
    const fromServer = health?.lanUrls?.[0]?.clientUrl;
    const base = fromServer
      ? fromServer.replace(/\?.*$/, '')
      : window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? `${window.location.protocol}//${window.location.host}`
        : window.location.origin;
    return `${base.replace(/\/+$/, '')}/?lan=${state.roomCode}`;
  }, [state?.roomCode, health]);

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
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

  const submitCreate = () => {
    const config: RoomConfig = {
      mode,
      teams: mode === 'tdm',
      scoreLimit,
      durationSec,
    };
    onJoin({
      serverUrl: normalizeServerBase(serverUrl),
      name: sanitizePlayerName(name),
      code: '',
      create: true,
      config,
    });
  };

  const submitJoin = () => {
    onJoin({
      serverUrl: normalizeServerBase(serverUrl),
      name: sanitizePlayerName(name),
      code: sanitizeRoomCode(joinCode),
      create: false,
      config: { mode: 'ffa', teams: false, scoreLimit: 10, durationSec: 240 },
    });
  };

  const self = state?.players.find((p) => p.id === state.selfId);
  const connectedPlayers = state?.players.filter((p) => p.connected) ?? [];
  const hostPlayer = state?.players.find((p) => p.id === state.hostId);
  const others = connectedPlayers.filter((p) => p.id !== state?.hostId);
  const allReady = others.every((p) => p.ready);
  const canStart = connectedPlayers.length >= 2 && allReady;
  const roomAccent = modeAccent(state?.config.mode ?? 'ffa');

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
        style={{ background: 'radial-gradient(circle at 50% 35%, rgba(168,85,247,0.2), transparent 55%)' }}
      />

      <div className="relative w-full h-full sm:h-auto sm:max-h-[94vh] max-w-[1180px] overflow-y-auto lan-panel cut-corner mx-0 sm:mx-4 shadow-[0_30px_120px_rgba(0,0,0,0.8)]">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 sm:px-7 py-4 border-b border-[#c084fc]/18 bg-[#0a0614]/95">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-10 h-10 shrink-0 grid place-items-center cut-corner-sm bg-[#1b0f2f] border border-[#c084fc]/45">
              <Wifi className="w-5 h-5 text-[#e9d5ff]" />
              <span
                className={`absolute -right-1 -top-1 w-2.5 h-2.5 rounded-full ${
                  health?.ok ? 'bg-[#34d399] shadow-[0_0_10px_#34d399]' : 'bg-[#ff3d61] shadow-[0_0_10px_#ff3d61]'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="font-mono-hud text-[9px] tracking-[0.32em] text-[#c084fc] uppercase">THE CELESTIAL CEL</div>
              <h2 id="lan-title" className="font-display font-extrabold italic text-2xl sm:text-3xl tracking-[0.1em] text-white leading-none">
                LAN MULTIPLAYER
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 border font-mono-hud text-[10px] uppercase tracking-[0.18em] cut-corner-sm ${
                health?.ok
                  ? 'border-[#34d399]/40 text-[#6ee7b7] bg-[#06251d]/70'
                  : 'border-[#ff3d61]/40 text-[#fda4af] bg-[#2a0b18]/70'
              }`}
            >
              {health?.ok ? <Signal className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {health?.ok ? `LAN ONLINE · ${health.protocol ?? 1}` : 'SERVER OFFLINE'}
            </span>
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
          <div className="mx-5 sm:mx-7 mt-4 flex items-start gap-2 border border-[#ff3d61]/45 bg-[#2a0b18]/80 px-3 py-2 text-[12px] text-[#ffd0da] cut-corner-sm" role="alert">
            <WifiOff className="w-4 h-4 mt-0.5 shrink-0" />
            <span className="flex-1">{state.error}</span>
          </div>
        )}

        {inRoom ? (
          /* ================= ROOM LOBBY ================= */
          <div className="p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-5">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="font-mono-hud text-[10px] tracking-[0.28em] uppercase text-[#a79bb8]">ROOM CODE</div>
                  <div className="flex items-center gap-3">
                    <div
                      data-lan-room-code={state?.roomCode}
                      className="font-display font-extrabold italic text-6xl sm:text-7xl tracking-[0.18em] text-white hud-stroke leading-none"
                      style={{ textShadow: `0 0 40px ${roomAccent}88` }}
                    >
                      {state?.roomCode}
                    </div>
                    <button
                      type="button"
                      data-ui-interactive="true"
                      onClick={() => copy('code', state?.roomCode ?? '')}
                      aria-label="Copy room code"
                      className="cel-btn cut-corner-sm w-9 h-9 grid place-items-center border border-[#c084fc]/35 bg-[#160c28] text-[#e9d5ff] cursor-pointer"
                    >
                      {copied === 'code' ? <Check className="w-4 h-4 text-[#34d399]" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#a79bb8] uppercase">MODE</div>
                  <div className="font-display font-bold text-xl tracking-[0.14em]" style={{ color: roomAccent }}>
                    {MODE_LABEL[state?.config.mode ?? 'ffa']}
                  </div>
                  <div className="font-mono-hud text-[10px] text-[#8e82a6]">
                    {state?.config.mode === 'duel' ? '1v1' : state?.config.mode === 'tdm' ? 'TEAMS' : 'FFA'} · FIRST TO {state?.config.scoreLimit} · {Math.round((state?.config.durationSec ?? 240) / 60)} MIN
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between font-mono-hud text-[10px] tracking-[0.18em] text-[#c7bed8] uppercase">
                <span className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-[#c084fc]" />
                  CELS IN ROOM · {connectedPlayers.length}/{state?.config.mode === 'duel' ? 2 : LAN_MAX_PLAYERS}
                </span>
                <span className={allReady ? 'text-[#6ee7b7]' : 'text-[#fbbf24]'}>
                  {allReady ? 'ALL READY' : 'WAITING ON READY'}
                </span>
              </div>

              <div className="flex flex-col gap-2">
                {connectedPlayers.map((player, index) => {
                  const color = state?.config.teams ? teamHex(player.team) : ['#ff3d61', '#38bdf8', '#a855f7', '#34d399', '#fbbf24', '#f472b6', '#22d3ee', '#f97316'][index % 8];
                  return (
                    <div
                      key={player.id}
                      data-lan-player-row={player.id}
                      className={`relative flex items-center gap-3 border px-3.5 py-2.5 cut-corner-sm ${
                        player.id === state?.selfId ? 'bg-[#1a1030]/85 border-[#c084fc]/55' : 'bg-[#0c0818]/80 border-white/10'
                      }`}
                    >
                      <div
                        className="w-10 h-10 shrink-0 grid place-items-center cut-corner-sm font-display font-extrabold text-lg text-[#07060d]"
                        style={{ background: `linear-gradient(145deg, ${color}, ${color}99)` }}
                      >
                        {playerInitials(player.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-display font-bold text-lg tracking-[0.06em] text-white truncate">{player.name}</span>
                          {player.host && <Crown className="w-3.5 h-3.5 text-[#fbbf24]" aria-label="Host" />}
                          {player.id === state?.selfId && (
                            <span className="font-mono-hud text-[8px] px-1 py-0.5 border border-[#c084fc]/50 text-[#e9d5ff]">YOU</span>
                          )}
                        </div>
                        <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#9b8fb1] uppercase">
                          {state?.config.teams ? `TEAM ${player.team === 0 ? 'CRIMSON' : 'CYAN'}` : 'SOLO'} · CEL-{String(player.id).padStart(2, '0')}
                        </div>
                      </div>
                      {player.ready ? (
                        <span className="flex items-center gap-1 font-mono-hud text-[10px] tracking-[0.16em] text-[#6ee7b7]">
                          <Check className="w-3.5 h-3.5" /> READY
                        </span>
                      ) : (
                        <span className="font-mono-hud text-[10px] tracking-[0.16em] text-[#a79bb8]">STANDBY</span>
                      )}
                    </div>
                  );
                })}
                {Array.from({ length: Math.max(0, (state?.config.mode === 'duel' ? 2 : 4) - connectedPlayers.length) }).map((_, idx) => (
                  <div key={`empty-${idx}`} className="flex items-center gap-3 border border-dashed border-white/10 px-3.5 py-2.5 cut-corner-sm opacity-55">
                    <div className="w-10 h-10 grid place-items-center border border-dashed border-white/15 font-mono-hud text-xs text-[#6d6382]">?</div>
                    <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#6d6382] uppercase">AWAITING CEL…</div>
                  </div>
                ))}
              </div>

              {state?.isHost ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    data-ui-interactive="true"
                    data-lan-start="true"
                    disabled={!canStart}
                    onClick={onStart}
                    className={`cel-btn cut-corner flex-1 min-w-[190px] px-5 py-3 font-display font-extrabold italic text-xl tracking-[0.14em] ${
                      canStart
                        ? 'bg-[#ff244c] hover:bg-[#ff3d61] text-white shadow-[0_0_30px_rgba(255,36,76,0.35)] cursor-pointer'
                        : 'bg-[#1b1428] text-[#6d6382] border border-white/10 cursor-not-allowed'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Play className="w-4 h-4" /> START MATCH
                    </span>
                  </button>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={async () => {
                      // Fetch rooms again for a live room count.
                      try {
                        const res = await fetch(`${normalizeServerBase(serverUrl)}/rooms`, { cache: 'no-store' });
                        const data = (await res.json()) as { rooms?: HealthInfo['rooms'] };
                        setHealth((prev) => ({ ...(prev ?? {}), rooms: data.rooms ?? [] }));
                      } catch {
                        /* ignore */
                      }
                    }}
                    className="cel-btn cut-corner-sm w-11 h-11 grid place-items-center border border-[#c084fc]/35 bg-[#160c28] text-[#e9d5ff] cursor-pointer"
                    aria-label="Refresh rooms"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={onLeaveRoom}
                    className="cel-btn cut-corner-sm px-4 py-3 border border-white/15 bg-[#120b20] hover:bg-[#241337] text-[#c7bed8] font-mono-hud text-[10px] tracking-[0.18em] uppercase cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 inline mr-1.5" /> LEAVE
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    data-ui-interactive="true"
                    data-lan-ready="true"
                    onClick={() => onReady(!self?.ready)}
                    className={`cel-btn cut-corner flex-1 px-5 py-3 font-display font-extrabold italic text-xl tracking-[0.14em] cursor-pointer ${
                      self?.ready
                        ? 'bg-[#0c3b2f] border border-[#34d399]/55 text-[#a7f3d0]'
                        : 'bg-[#a855f7] hover:bg-[#c084fc] text-white shadow-[0_0_26px_rgba(168,85,247,0.35)]'
                    }`}
                  >
                    {self?.ready ? 'READY · LOCKED IN' : 'I AM READY'}
                  </button>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={onLeaveRoom}
                    className="cel-btn cut-corner-sm px-4 py-3 border border-white/15 bg-[#120b20] hover:bg-[#241337] text-[#c7bed8] font-mono-hud text-[10px] tracking-[0.18em] uppercase cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 inline mr-1.5" /> LEAVE
                  </button>
                </div>
              )}
              {state?.isHost && !canStart && (
                <div className="font-mono-hud text-[10px] tracking-[0.14em] text-[#fbbf24] uppercase">
                  {connectedPlayers.length < 2 ? 'NEED ONE MORE CEL TO START' : 'EVERY CEL MUST READY UP'}
                </div>
              )}

              {/* Host config */}
              {state?.isHost && (
                <div className="border border-white/10 bg-[#0b0716]/80 p-3.5 cut-corner-sm">
                  <div className="font-mono-hud text-[9px] tracking-[0.26em] text-[#a79bb8] uppercase mb-2.5">MATCH SETTINGS</div>
                  <div className="grid grid-cols-3 gap-2 mb-3">
                    {MODES.map((entry) => {
                      const disabled = entry.id === 'duel' && connectedPlayers.length > 2;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          data-ui-interactive="true"
                          disabled={disabled}
                          onClick={() => {
                            setMode(entry.id);
                            const nextLimit = entry.id === 'duel' ? 5 : entry.id === 'tdm' ? 15 : 10;
                            setScoreLimit(nextLimit);
                            onSetConfig({
                              mode: entry.id,
                              teams: entry.id === 'tdm',
                              scoreLimit: nextLimit,
                              durationSec,
                            });
                          }}
                          className={`cel-btn cut-corner-sm px-2 py-2 border text-left transition-colors ${
                            (state?.config.mode ?? 'ffa') === entry.id
                              ? 'bg-[#241238] border-[#c084fc]/70 text-white'
                              : 'bg-[#0c0818] border-white/10 text-[#a99cbd] hover:border-[#c084fc]/40'
                          } ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          <span className="flex items-center gap-1 font-mono-hud text-[9px] tracking-[0.12em] uppercase">
                            {entry.icon} {entry.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-3 font-mono-hud text-[10px] text-[#b9aecb]">
                    <label className="flex flex-col gap-1">
                      <span className="uppercase tracking-[0.16em] text-[9px] text-[#8e82a6]">SCORE LIMIT · {scoreLimit}</span>
                      <input
                        type="range"
                        min={3}
                        max={30}
                        value={scoreLimit}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          setScoreLimit(value);
                          onSetConfig({ ...(state?.config ?? { mode, teams: mode === 'tdm', scoreLimit: value, durationSec }), scoreLimit: value });
                        }}
                        className="accent-[#a855f7]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="uppercase tracking-[0.16em] text-[9px] text-[#8e82a6]">TIME · {Math.round(durationSec / 60)} MIN</span>
                      <input
                        type="range"
                        min={2}
                        max={10}
                        value={Math.round(durationSec / 60)}
                        onChange={(e) => {
                          const seconds = Number(e.target.value) * 60;
                          setDurationSec(seconds);
                          onSetConfig({ ...(state?.config ?? { mode, teams: mode === 'tdm', scoreLimit, durationSec: seconds }), durationSec: seconds });
                        }}
                        className="accent-[#38bdf8]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Join QR & LAN links */}
            <div className="flex flex-col gap-4">
              <div className="border border-[#c084fc]/28 bg-[#0d0819]/90 p-4 cut-corner-sm">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2 font-mono-hud text-[10px] tracking-[0.24em] text-[#c084fc] uppercase">
                    <Smartphone className="w-3.5 h-3.5" /> PHONE JOIN
                  </div>
                  <span className="font-mono-hud text-[8px] text-[#8e82a6] uppercase tracking-[0.18em]">SAME WI-FI</span>
                </div>
                {roomUrl ? (
                  <div className="flex flex-col items-center gap-2.5">
                    <img
                      data-lan-qr={state?.roomCode}
                      src={qrDataUrl(roomUrl, { size: 224, dark: '#120b1e', light: '#f6f2ff' })}
                      alt={`QR code to join room ${state?.roomCode}`}
                      className="w-[190px] h-[190px] sm:w-[210px] sm:h-[210px] bg-[#f6f2ff] p-1.5 cut-corner-sm"
                    />
                    <div className="font-mono-hud text-[9px] text-[#b9aecb] break-all text-center leading-snug">{roomUrl}</div>
                    <button
                      type="button"
                      data-ui-interactive="true"
                      onClick={() => copy('link', roomUrl)}
                      className="cel-btn cut-corner-sm px-3 py-1.5 border border-[#c084fc]/40 bg-[#1a1030] text-[#e9d5ff] font-mono-hud text-[9px] tracking-[0.18em] uppercase cursor-pointer"
                    >
                      {copied === 'link' ? <Check className="w-3.5 h-3.5 inline mr-1" /> : <Clipboard className="w-3.5 h-3.5 inline mr-1" />}
                      {copied === 'link' ? 'COPIED' : 'COPY JOIN LINK'}
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="border border-white/10 bg-[#0c0818]/80 p-3.5 cut-corner-sm">
                <div className="flex items-center gap-2 font-mono-hud text-[9px] tracking-[0.22em] text-[#a79bb8] uppercase mb-2">
                  <Server className="w-3.5 h-3.5" /> LAN ENDPOINTS
                </div>
                <div className="flex flex-col gap-1.5">
                  {(health?.lanUrls ?? []).map((entry) => (
                    <button
                      key={entry.address}
                      type="button"
                      className="text-left font-mono-hud text-[9.5px] text-[#9fd8ff] hover:text-white break-all cursor-pointer"
                      onClick={() => copy(entry.address, entry.clientUrl)}
                    >
                      {copied === entry.address ? '✓ COPIED' : entry.clientUrl}
                    </button>
                  ))}
                  {(!health?.lanUrls || health.lanUrls.length === 0) && (
                    <span className="font-mono-hud text-[10px] text-[#fda4af]">
                      No LAN IPv4 detected. Connect Wi-Fi/Ethernet and run `npm run lan`.
                    </span>
                  )}
                </div>
                <div className="mt-2.5 font-mono-hud text-[8.5px] text-[#6d6382] uppercase tracking-[0.12em]">
                  WS 3199 · CLIENT 3200 · {health?.tickHz ?? 30} HZ
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ================= CREATE / JOIN ================= */
          <div className="p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-[1fr_0.92fr] gap-5 sm:gap-7">
            <div className="flex flex-col gap-5">
              <div>
                <div className="font-mono-hud text-[10px] tracking-[0.3em] text-[#c084fc] uppercase mb-2">ZERO CLOUD · ZERO ACCOUNTS</div>
                <h3 className="font-display font-extrabold italic text-4xl sm:text-5xl leading-[0.92] text-white">
                  YOUR WI-FI IS
                  <br />
                  THE <span className="text-[#ff3d61]">ARENA</span>.
                </h3>
                <p className="mt-3 max-w-md text-[12.5px] leading-relaxed text-[#b9aecb]">
                  Host a room on this machine, scan the QR with a phone, and fight across desktop and mobile on the
                  same LAN. Every hit is validated by the local server — the internet is never involved.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { icon: <Radio className="w-4 h-4" />, label: 'LOCAL WS', value: '3199' },
                  { icon: <Zap className="w-4 h-4" />, label: 'TICK', value: '30 HZ' },
                  { icon: <Users className="w-4 h-4" />, label: 'ROOM CAP', value: '8 CELS' },
                ].map((chip) => (
                  <div key={chip.label} className="border border-white/10 bg-[#0c0818]/75 px-3 py-2.5 cut-corner-sm">
                    <div className="flex items-center gap-1.5 text-[#c084fc]">{chip.icon}<span className="font-mono-hud text-[8.5px] tracking-[0.18em] text-[#8e82a6] uppercase">{chip.label}</span></div>
                    <div className="font-display font-bold text-lg text-white tracking-[0.08em]">{chip.value}</div>
                  </div>
                ))}
              </div>

              <div className="border border-white/10 bg-[#0c0818]/75 p-3.5 cut-corner-sm">
                <label htmlFor="lan-server" className="font-mono-hud text-[9px] tracking-[0.22em] text-[#a79bb8] uppercase">
                  LAN SERVER
                </label>
                <div className="flex items-center gap-2 mt-1.5">
                  <Server className="w-4 h-4 text-[#38bdf8] shrink-0" />
                  <input
                    id="lan-server"
                    data-lan-server-input="true"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    spellCheck={false}
                    className="flex-1 min-w-0 bg-transparent border-b border-white/15 focus:border-[#38bdf8] outline-none py-1.5 font-mono-hud text-[12px] text-[#e9d5ff]"
                    placeholder="http://192.168.1.20:3199"
                  />
                  <span className={`w-2 h-2 rounded-full shrink-0 ${health?.ok ? 'bg-[#34d399]' : 'bg-[#ff3d61]'}`} />
                </div>
                <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-[#6d6382] mt-1.5">
                  {serverError || (health?.ok ? 'Server reachable · discovery live' : 'Waiting for server…')}
                </div>
              </div>

              {health?.rooms && health.rooms.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 font-mono-hud text-[9px] tracking-[0.22em] text-[#a79bb8] uppercase mb-2">
                    <Wifi className="w-3.5 h-3.5" /> OPEN ROOMS ON THIS LAN
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-[150px] overflow-y-auto pr-1">
                    {health.rooms.map((room) => (
                      <button
                        key={room.code}
                        type="button"
                        data-ui-interactive="true"
                        onClick={() => {
                          setJoinCode(room.code);
                          setTab('join');
                        }}
                        className="cel-btn flex items-center gap-3 border border-white/10 bg-[#0b0716]/85 hover:border-[#c084fc]/55 px-3 py-2 cut-corner-sm text-left cursor-pointer"
                      >
                        <span className="font-display font-extrabold text-xl tracking-[0.16em] text-white">{room.code}</span>
                        <span className="font-mono-hud text-[9px] tracking-[0.12em] text-[#a79bb8] uppercase flex-1">
                          {MODE_LABEL[room.mode]} · {room.hostName} · {room.players}/{room.maxPlayers}
                        </span>
                        <span className="font-mono-hud text-[9px] text-[#6ee7b7] uppercase">JOIN →</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Form card */}
            <div className="lan-card cut-corner p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex gap-1 border border-white/10 p-1 cut-corner-sm bg-[#0a0614]/80">
                {(['create', 'join'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-ui-interactive="true"
                    data-lan-tab={id}
                    onClick={() => setTab(id)}
                    className={`flex-1 py-2 font-mono-hud text-[10px] tracking-[0.2em] uppercase cut-corner-sm transition-colors cursor-pointer ${
                      tab === id ? 'bg-[#a855f7] text-white' : 'text-[#a99cbd] hover:text-white'
                    }`}
                  >
                    {id === 'create' ? 'HOST ROOM' : 'JOIN ROOM'}
                  </button>
                ))}
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="font-mono-hud text-[9px] tracking-[0.22em] text-[#a79bb8] uppercase">YOUR CEL NAME</span>
                <input
                  data-lan-name-input="true"
                  value={name}
                  maxLength={16}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="NOVA"
                  className="bg-[#080510] border border-white/15 focus:border-[#c084fc] outline-none px-3 py-2.5 font-display font-bold text-xl tracking-[0.08em] text-white cut-corner-sm"
                />
              </label>

              {tab === 'create' ? (
                <>
                  <div className="flex flex-col gap-2">
                    <span className="font-mono-hud text-[9px] tracking-[0.22em] text-[#a79bb8] uppercase">BATTLE MODE</span>
                    {MODES.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        data-ui-interactive="true"
                        data-lan-mode={entry.id}
                        onClick={() => {
                          setMode(entry.id);
                          setScoreLimit(entry.id === 'duel' ? 5 : entry.id === 'tdm' ? 15 : 10);
                        }}
                        className={`cel-btn flex items-center gap-3 border px-3 py-2.5 text-left cut-corner-sm transition-colors cursor-pointer ${
                          mode === entry.id
                            ? 'border-[#c084fc]/70 bg-[#231238]/90'
                            : 'border-white/10 bg-[#0a0614]/70 hover:border-[#c084fc]/40'
                        }`}
                      >
                        <span
                          className="w-8 h-8 grid place-items-center cut-corner-sm"
                          style={{ background: `${modeAccent(entry.id)}22`, color: modeAccent(entry.id) }}
                        >
                          {entry.icon}
                        </span>
                        <span className="flex-1">
                          <span className="block font-display font-bold text-base tracking-[0.1em] text-white">{entry.label}</span>
                          <span className="block font-mono-hud text-[8.5px] tracking-[0.1em] text-[#8e82a6] uppercase">{entry.sub}</span>
                        </span>
                        {mode === entry.id && <Check className="w-4 h-4 text-[#c084fc]" />}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="font-mono-hud text-[9px] tracking-[0.16em] text-[#a79bb8] uppercase">FIRST TO · {scoreLimit}</span>
                      <input type="range" min={3} max={30} value={scoreLimit} onChange={(e) => setScoreLimit(Number(e.target.value))} className="accent-[#ff3d61]" />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono-hud text-[9px] tracking-[0.16em] text-[#a79bb8] uppercase">TIME · {Math.round(durationSec / 60)} MIN</span>
                      <input type="range" min={2} max={10} value={Math.round(durationSec / 60)} onChange={(e) => setDurationSec(Number(e.target.value) * 60)} className="accent-[#38bdf8]" />
                    </label>
                  </div>

                  <button
                    type="button"
                    data-ui-interactive="true"
                    data-lan-create="true"
                    disabled={busy || !health?.ok}
                    onClick={submitCreate}
                    className={`cel-btn cut-corner py-3 font-display font-extrabold italic text-xl tracking-[0.16em] ${
                      busy || !health?.ok
                        ? 'bg-[#1b1428] text-[#6d6382] border border-white/10 cursor-not-allowed'
                        : 'bg-[#ff244c] hover:bg-[#ff3d61] text-white shadow-[0_0_30px_rgba(255,36,76,0.35)] cursor-pointer'
                    }`}
                  >
                    {busy ? <Loader2 className="w-5 h-5 animate-spin inline mr-2" /> : <Radio className="w-5 h-5 inline mr-2" />}
                    HOST LAN ROOM
                  </button>
                </>
              ) : (
                <>
                  <label className="flex flex-col gap-1.5">
                    <span className="font-mono-hud text-[9px] tracking-[0.22em] text-[#a79bb8] uppercase">ROOM CODE</span>
                    <input
                      data-lan-code-input="true"
                      value={joinCode}
                      maxLength={5}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      placeholder="ABCD"
                      className="bg-[#080510] border border-white/15 focus:border-[#c084fc] outline-none px-3 py-2.5 font-display font-extrabold text-3xl tracking-[0.32em] text-white cut-corner-sm"
                    />
                  </label>

                  <div className="border border-[#38bdf8]/25 bg-[#071422]/70 px-3 py-2.5 font-mono-hud text-[9.5px] leading-relaxed text-[#9fd8ff] cut-corner-sm">
                    <Smartphone className="w-3.5 h-3.5 inline mr-1.5" />
                    On a phone? Scan the host's QR (or open the join link). It pre-fills the room code automatically.
                  </div>

                  <button
                    type="button"
                    data-ui-interactive="true"
                    data-lan-join="true"
                    disabled={busy || !health?.ok || joinCode.length < 4}
                    onClick={submitJoin}
                    className={`cel-btn cut-corner py-3 font-display font-extrabold italic text-xl tracking-[0.16em] ${
                      busy || !health?.ok || joinCode.length < 4
                        ? 'bg-[#1b1428] text-[#6d6382] border border-white/10 cursor-not-allowed'
                        : 'bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#07060d] shadow-[0_0_30px_rgba(56,189,248,0.35)] cursor-pointer'
                    }`}
                  >
                    {busy ? <Loader2 className="w-5 h-5 animate-spin inline mr-2" /> : <Play className="w-5 h-5 inline mr-2" />}
                    JOIN LAN ROOM
                  </button>
                </>
              )}

              <div className="mt-auto font-mono-hud text-[8.5px] leading-relaxed text-[#6d6382] uppercase tracking-[0.1em]">
                Desktop: WASD · mouse look · LMB laser · RMB beam · E punch · Q smash · Space jump · F fly · C parry
                <br />
                Phone: left stick + drag to look + power buttons. Both inputs work in the same match.
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 sm:px-7 py-3 border-t border-white/8 bg-[#080510]/85">
          <span className="font-mono-hud text-[8.5px] tracking-[0.18em] text-[#6d6382] uppercase">
            {state?.roomCode ? `ROOM ${state.roomCode} · ${connectedPlayers.length} CONNECTED` : 'LAN-FIRST · NO CLOUD REQUIRED'}
          </span>
          <div className="flex items-center gap-3 font-mono-hud text-[8.5px] tracking-[0.16em] uppercase">
            <span className={health?.ok ? 'text-[#6ee7b7]' : 'text-[#fda4af]'}>
              {health?.ok ? `SERVER ${health.protocol ?? 1} · ${health.tickHz ?? 30}HZ` : 'SERVER OFFLINE'}
            </span>
            <button type="button" data-ui-interactive="true" onClick={onClose} className="text-[#a79bb8] hover:text-white cursor-pointer">
              BACK TO TITLE
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

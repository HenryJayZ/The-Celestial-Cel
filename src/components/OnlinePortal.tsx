import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Globe,
  Loader2,
  LogOut,
  Play,
  Radio,
  Shield,
  ShieldAlert,
  Smartphone,
  Swords,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  LAN_MAX_PLAYERS,
  MatchMode,
  RoomConfig,
  sanitizePlayerName,
  sanitizeRoomCode,
} from '../net/protocol';
import type { LanClientState } from '../net/lanClient';
import type { OnlineHostInfo, OnlineJoinRequest } from '../net/onlineSession';
import { onlineNetworkAvailable, onlineP2pSupported } from '../net/peerTransport';
import { qrDataUrl } from '../net/qr';

interface OnlinePortalProps {
  open: boolean;
  state: LanClientState | null;
  initialName: string;
  initialCode: string;
  busy: boolean;
  hostInfo: OnlineHostInfo | null;
  onJoin: (request: OnlineJoinRequest) => void;
  onLeaveRoom: () => void;
  onClose: () => void;
  onReady: (ready: boolean) => void;
  onStart: () => void;
  onSetConfig: (config: RoomConfig) => void;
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

function modeAccent(mode: MatchMode): string {
  return mode === 'duel' ? '#ff3d61' : mode === 'tdm' ? '#38bdf8' : '#a855f7';
}

/** Shareable deep link only makes sense when the game is served over http(s). */
function buildShareUrl(code: string): string {
  if (typeof window === 'undefined' || !code) return '';
  const { protocol, origin, pathname } = window.location;
  if (protocol !== 'http:' && protocol !== 'https:') return '';
  const base = `${origin}${pathname}`.replace(/\/index\.html$/i, '/');
  return `${base}?online=${code}`;
}

export const OnlinePortal: React.FC<OnlinePortalProps> = ({
  open,
  state,
  initialName,
  initialCode,
  busy,
  hostInfo,
  onJoin,
  onLeaveRoom,
  onClose,
  onReady,
  onStart,
  onSetConfig,
}) => {
  const [name, setName] = useState(initialName);
  const [joinCode, setJoinCode] = useState(initialCode);
  const [mode, setMode] = useState<MatchMode>('ffa');
  const [scoreLimit, setScoreLimit] = useState(10);
  const [copied, setCopied] = useState('');
  const [supported] = useState(() => onlineP2pSupported());
  const [networkUp, setNetworkUp] = useState(() => onlineNetworkAvailable());

  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    setJoinCode(initialCode);
  }, [initialCode]);

  useEffect(() => {
    if (!open) return;
    const update = () => setNetworkUp(onlineNetworkAvailable());
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const copy = useCallback(async (label: string, value: string) => {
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
  }, []);

  const roomConfig = useMemo<RoomConfig>(
    () => ({ mode, teams: mode === 'tdm', scoreLimit, durationSec: MATCH_SECONDS }),
    [mode, scoreLimit],
  );

  const hostRoom = useCallback(() => {
    onJoin({
      name: sanitizePlayerName(name),
      code: '',
      create: true,
      config: roomConfig,
    });
  }, [name, onJoin, roomConfig]);

  const joinRoom = useCallback(() => {
    onJoin({
      name: sanitizePlayerName(name),
      code: sanitizeRoomCode(joinCode),
      create: false,
      config: { mode: 'ffa', teams: false, scoreLimit: 10, durationSec: MATCH_SECONDS },
    });
  }, [joinCode, name, onJoin]);

  if (!open) return null;

  const supportedNow = supported && onlineP2pSupported();
  const online = supportedNow && networkUp;
  const inRoom = Boolean(state?.roomCode && (state.phase === 'lobby' || state.connected));
  const connectedPlayers = state?.players.filter((player) => player.connected) ?? [];
  const self = state?.players.find((player) => player.id === state.selfId);
  const others = connectedPlayers.filter((player) => player.id !== state?.hostId);
  const allReady = others.length > 0 && others.every((player) => player.ready);
  const canStart = connectedPlayers.length >= 2 && allReady;
  const roomCap = state?.config.mode === 'duel' ? 2 : LAN_MAX_PLAYERS;
  const roomAccent = modeAccent(state?.config.mode ?? 'ffa');
  const shareUrl = buildShareUrl(state?.roomCode ?? '');
  const roomLive = hostInfo?.status === 'ready';
  const roomOpening = hostInfo?.status === 'signaling';
  const roomError = hostInfo?.status === 'error' ? hostInfo.detail : '';
  const connecting = busy || (state?.status === 'connecting' && !state?.connected);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-0 sm:p-5 [@media(max-height:600px)]:p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="online-title"
      data-online-portal="true"
    >
      <div className="absolute inset-0 bg-[#04030a]/95" />
      <div className="absolute inset-0 lan-starfield opacity-70 pointer-events-none" />
      <div className="absolute inset-0 lan-scanlines opacity-40 pointer-events-none" />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: 'radial-gradient(circle at 50% 30%, rgba(52,211,153,0.16), transparent 58%)' }}
      />

      <div className="relative w-full h-full sm:h-auto sm:max-h-[94vh] max-w-[720px] overflow-y-auto lan-panel cut-corner mx-0 sm:mx-4 shadow-[0_30px_120px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-[#34d399]/20 bg-[#050b09]/95">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-9 h-9 shrink-0 grid place-items-center cut-corner-sm bg-[#0a1a16] border border-[#34d399]/45">
              <Globe className="w-4 h-4 text-[#a7f3d0]" />
              <span
                className={`absolute -right-1 -top-1 w-2.5 h-2.5 rounded-full ${
                  online
                    ? roomLive || !hostInfo
                      ? 'bg-[#34d399] shadow-[0_0_10px_#34d399]'
                      : roomOpening
                        ? 'bg-[#fbbf24] shadow-[0_0_10px_#fbbf24]'
                        : 'bg-[#ff3d61] shadow-[0_0_10px_#ff3d61]'
                    : 'bg-[#ff3d61] shadow-[0_0_10px_#ff3d61]'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="font-mono-hud text-[8px] tracking-[0.32em] text-[#34d399] uppercase">
                ONLINE · DIRECT P2P
              </div>
              <h2
                id="online-title"
                className="font-display font-extrabold italic text-xl sm:text-2xl tracking-[0.1em] text-white leading-none"
              >
                {inRoom ? 'ONLINE LOBBY' : 'ONLINE MULTIPLAYER'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            data-ui-interactive="true"
            aria-label="Close online multiplayer"
            onClick={onClose}
            className="cel-btn cut-corner-sm w-9 h-9 grid place-items-center border border-[#34d399]/35 bg-[#08150f] hover:bg-[#0f241b] text-[#a7f3d0] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unavailable: offline APK/EXE, no WebRTC or no internet. */}
        {!online ? (
          <div className="p-5 sm:p-7 flex flex-col gap-4" data-online-unavailable="true">
            <div className="flex items-start gap-3 border border-[#fbbf24]/40 bg-[#1e1605]/80 px-4 py-3.5 cut-corner-sm">
              {supportedNow ? (
                <WifiOff className="w-5 h-5 text-[#fde68a] shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-[#fde68a] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="font-display font-bold text-lg tracking-[0.06em] text-[#fef3c7]">
                  {supportedNow ? 'NO INTERNET CONNECTION' : 'WEBRTC UNAVAILABLE'}
                </div>
                <p className="font-mono-hud text-[10.5px] leading-relaxed text-[#e7d9a8] mt-1">
                  {supportedNow
                    ? 'Online play needs an internet connection for the free PeerJS signaling broker. Reconnect to Wi-Fi or mobile data, then open this menu again.'
                    : 'This browser or embedded app shell cannot open WebRTC data channels, so ONLINE MULTIPLAYER cannot run here.'}
                </p>
              </div>
            </div>

            <div className="border border-white/10 bg-[#070b09]/80 px-4 py-3 cut-corner-sm">
              <div className="font-mono-hud text-[9px] tracking-[0.2em] text-[#6ee7b7] uppercase mb-1">
                LAN &amp; OFFLINE PLAY STILL WORK
              </div>
              <p className="font-mono-hud text-[10px] leading-relaxed text-[#9db3a8]">
                The open-world game, save slots, APK and EXE builds are untouched. LAN MULTIPLAYER keeps using your own
                PC over Wi-Fi and needs no internet at all.
              </p>
            </div>

            <button
              type="button"
              data-ui-interactive="true"
              onClick={onClose}
              className="cel-btn cut-corner w-full py-3.5 bg-[#123528] hover:bg-[#17452f] border border-[#34d399]/45 text-[#d1fae5] font-display font-extrabold italic text-lg tracking-[0.14em] cursor-pointer"
            >
              BACK TO THE GAME
            </button>
          </div>
        ) : inRoom ? (
          /* ==================== LOBBY ==================== */
          <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-4">
            <div className="flex flex-col gap-3.5 min-w-0">
              <div className="flex items-center gap-3 flex-wrap">
                <div
                  data-online-room-code={state?.roomCode}
                  className="font-display font-extrabold italic text-5xl sm:text-6xl tracking-[0.16em] text-white hud-stroke leading-none"
                  style={{ textShadow: `0 0 40px ${roomAccent}88` }}
                >
                  {state?.roomCode}
                </div>
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={() => void copy('code', state?.roomCode ?? '')}
                  aria-label="Copy online room code"
                  className="cel-btn cut-corner-sm w-9 h-9 grid place-items-center border border-[#34d399]/35 bg-[#08150f] hover:bg-[#0f241b] text-[#a7f3d0] cursor-pointer"
                >
                  {copied === 'code' ? <Check className="w-4 h-4 text-[#34d399]" /> : <Copy className="w-4 h-4" />}
                </button>
                <span
                  className={`font-mono-hud text-[8.5px] px-2 py-1 border uppercase tracking-[0.16em] ${
                    roomLive
                      ? 'border-[#34d399]/55 text-[#6ee7b7] bg-[#06251d]/70'
                      : roomOpening
                        ? 'border-[#fbbf24]/55 text-[#fde68a] bg-[#1e1605]/70'
                        : 'border-[#ff3d61]/55 text-[#ffd0da] bg-[#2a0b18]/70'
                  }`}
                  data-online-host-status={hostInfo?.status ?? 'live'}
                >
                  {hostInfo
                    ? roomLive
                      ? 'ROOM LIVE'
                      : roomOpening
                        ? 'OPENING ROOM'
                        : hostInfo.status === 'error'
                          ? 'BROKER ERROR'
                          : 'ROOM CLOSED'
                    : 'CONNECTED'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-hud text-[10px] tracking-[0.16em] uppercase">
                <span style={{ color: roomAccent }}>{MODE_LABEL[state?.config.mode ?? 'ffa']}</span>
                <span className="text-[#6d6382]">·</span>
                <span className="text-[#c7bed8]">
                  {connectedPlayers.length}/{roomCap}
                </span>
                <span className="text-[#6d6382]">·</span>
                <span className={allReady ? 'text-[#6ee7b7]' : 'text-[#fbbf24]'}>
                  {others.length === 0 ? 'WAITING FOR CELS' : allReady ? 'ALL READY' : 'WAITING ON READY'}
                </span>
                {state?.latencyMs ? (
                  <>
                    <span className="text-[#6d6382]">·</span>
                    <span className="text-[#7dd3fc]">{Math.round(state.latencyMs)} MS</span>
                  </>
                ) : null}
              </div>

              {criticalHostNotice(hostInfo)}

              <div className="flex flex-col gap-1.5">
                {connectedPlayers.map((player, index) => {
                  const color = state?.config.teams
                    ? player.team === 0
                      ? '#ff3d61'
                      : '#38bdf8'
                    : PLAYER_COLORS[index % PLAYER_COLORS.length];
                  return (
                    <div
                      key={player.id}
                      data-online-player-row={player.id}
                      className={`relative flex items-center gap-3 border px-3 py-2 cut-corner-sm ${
                        player.id === state?.selfId
                          ? 'bg-[#0d201a]/85 border-[#34d399]/55'
                          : 'bg-[#070d0a]/80 border-white/10'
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
                          <span className="font-mono-hud text-[8px] px-1 py-0.5 border border-[#34d399]/50 text-[#a7f3d0]">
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
                  data-online-start="true"
                  disabled={!canStart}
                  onClick={onStart}
                  className={`cel-btn cut-corner w-full py-4 font-display font-extrabold italic text-2xl tracking-[0.14em] ${
                    canStart
                      ? 'bg-[#10b981] hover:bg-[#34d399] text-[#04140e] shadow-[0_0_30px_rgba(16,185,129,0.4)] cursor-pointer'
                      : 'bg-[#131b17] text-[#6d6382] border border-white/10 cursor-not-allowed'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Play className="w-5 h-5" /> START MATCH
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  data-ui-interactive="true"
                  data-online-ready="true"
                  onClick={() => onReady(!self?.ready)}
                  className={`cel-btn cut-corner w-full py-4 font-display font-extrabold italic text-2xl tracking-[0.14em] cursor-pointer ${
                    self?.ready
                      ? 'bg-[#0c3b2f] border border-[#34d399]/55 text-[#a7f3d0]'
                      : 'bg-[#10b981] hover:bg-[#34d399] text-[#04140e] shadow-[0_0_26px_rgba(16,185,129,0.4)]'
                  }`}
                >
                  {self?.ready ? 'READY' : 'I AM READY'}
                </button>
              )}

              {state?.isHost && !canStart && (
                <div className="font-mono-hud text-[9px] tracking-[0.14em] text-[#fbbf24] uppercase">
                  {connectedPlayers.length < 2 ? 'SHARE THE CODE · NEED ONE MORE CEL' : 'EVERYONE MUST READY'}
                </div>
              )}

              {!state?.isHost && (
                <div className="font-mono-hud text-[9px] tracking-[0.12em] text-[#8fd6bb] uppercase leading-relaxed">
                  Direct P2P: this lobby lives in{' '}
                  <span className="text-white">
                    {connectedPlayers.find((player) => player.id === state?.hostId)?.name ?? 'the host'}
                  </span>
                  &apos;s browser. If the host leaves, the room closes.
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
                        data-online-mode={entry.id}
                        disabled={disabled}
                        onClick={() => {
                          const limit = entry.id === 'duel' ? 5 : entry.id === 'tdm' ? 15 : 10;
                          setMode(entry.id);
                          setScoreLimit(limit);
                          onSetConfig({ mode: entry.id, teams: entry.id === 'tdm', scoreLimit: limit, durationSec: MATCH_SECONDS });
                        }}
                        className={`cel-btn cut-corner-sm px-2.5 py-1.5 border font-mono-hud text-[9px] tracking-[0.12em] uppercase ${
                          active
                            ? 'bg-[#0b2b23] border-[#34d399]/70 text-white'
                            : 'bg-[#070d0a] border-white/10 text-[#a99cbd] hover:border-[#34d399]/40'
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

              <button
                type="button"
                data-ui-interactive="true"
                onClick={onLeaveRoom}
                className="cel-btn cut-corner-sm self-start px-3.5 py-2 border border-white/15 bg-[#0a120e] hover:bg-[#132018] text-[#c7bed8] font-mono-hud text-[9px] tracking-[0.18em] uppercase cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 inline mr-1.5" /> LEAVE ROOM
              </button>
            </div>

            {/* Share column */}
            <div className="flex flex-col items-center gap-2 lg:w-[172px]">
              {shareUrl ? (
                <>
                  <img
                    data-online-qr={state?.roomCode}
                    src={qrDataUrl(shareUrl, { size: 168, dark: '#07110c', light: '#f2fff9' })}
                    alt={`QR code to join online room ${state?.roomCode}`}
                    className="w-[118px] h-[118px] lg:w-[150px] lg:h-[150px] bg-[#f2fff9] p-1.5 cut-corner-sm opacity-90"
                  />
                  <div className="font-mono-hud text-[8px] tracking-[0.16em] text-[#6d8f81] uppercase text-center leading-relaxed">
                    SCAN OR SHARE THE LINK
                  </div>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={() => void copy('link', shareUrl)}
                    className="cel-btn cut-corner-sm px-2.5 py-1.5 border border-[#34d399]/30 bg-[#08150f] text-[#c7bed8] font-mono-hud text-[8.5px] tracking-[0.16em] uppercase cursor-pointer"
                  >
                    {copied === 'link' ? (
                      <Check className="w-3 h-3 inline mr-1" />
                    ) : (
                      <Smartphone className="w-3 h-3 inline mr-1" />
                    )}
                    {copied === 'link' ? 'COPIED' : 'LINK'}
                  </button>
                </>
              ) : (
                <div className="border border-white/10 bg-[#070d0a]/80 px-3 py-2 cut-corner-sm font-mono-hud text-[8.5px] leading-relaxed text-[#7d9b8c] text-center">
                  Share the room code. This build is not served over http(s), so there is no clickable link.
                </div>
              )}
              {busy && (
                <div className="flex items-center gap-1.5 font-mono-hud text-[8.5px] text-[#fbbf24] uppercase">
                  <Loader2 className="w-3 h-3 animate-spin" /> WORKING
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ==================== HOME ==================== */
          <div className="p-4 sm:p-6 flex flex-col gap-3">
            {state?.error && (
              <div
                className="flex items-center gap-2 border border-[#ff3d61]/45 bg-[#2a0b18]/80 px-3 py-2 text-[11px] text-[#ffd0da] cut-corner-sm"
                role="alert"
              >
                <WifiOff className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0">{state.error}</span>
              </div>
            )}

            <div className="flex items-center gap-2 border border-[#34d399]/30 bg-[#071410]/80 px-3 py-2 cut-corner-sm">
              <Wifi className="w-4 h-4 text-[#34d399] shrink-0" />
              <div className="font-mono-hud text-[9px] tracking-[0.14em] text-[#8fd6bb] uppercase leading-relaxed">
                FREE P2P · PEERJS PUBLIC BROKER + PUBLIC STUN · NO ACCOUNT, NO API KEY
              </div>
            </div>

            <div className="flex gap-2">
              <input
                data-online-name-input="true"
                value={name}
                maxLength={16}
                onChange={(event) => setName(event.target.value)}
                placeholder="YOUR NAME"
                aria-label="Your name"
                className="flex-1 min-w-0 bg-[#050a08] border border-white/15 focus:border-[#34d399] outline-none px-3 py-2.5 font-display font-bold text-lg tracking-[0.06em] text-white cut-corner-sm placeholder:text-[#5f7a6d]"
              />
              <input
                data-online-code-input="true"
                value={joinCode}
                maxLength={5}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                placeholder="CODE"
                aria-label="Online room code"
                className="w-[112px] shrink-0 bg-[#050a08] border border-white/15 focus:border-[#34d399] outline-none px-2 py-2.5 text-center font-display font-extrabold text-lg tracking-[0.22em] text-white cut-corner-sm placeholder:text-[#5f7a6d]"
              />
            </div>

            <div className="flex gap-1.5">
              {MODES.map((entry) => {
                const active = mode === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-ui-interactive="true"
                    data-online-mode={entry.id}
                    onClick={() => {
                      setMode(entry.id);
                      setScoreLimit(entry.id === 'duel' ? 5 : entry.id === 'tdm' ? 15 : 10);
                    }}
                    className={`cel-btn flex-1 py-2 border font-mono-hud text-[9.5px] tracking-[0.14em] uppercase cut-corner-sm ${
                      active
                        ? 'bg-[#0b2b23] border-[#34d399]/70 text-white'
                        : 'bg-[#050a08]/70 border-white/10 text-[#a99cbd] hover:border-[#34d399]/40'
                    } cursor-pointer`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {entry.icon} {entry.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-ui-interactive="true"
                data-online-create="true"
                disabled={busy}
                onClick={hostRoom}
                className={`cel-btn cut-corner py-4 font-display font-extrabold italic text-xl tracking-[0.14em] ${
                  busy
                    ? 'bg-[#131b17] text-[#6d6382] border border-white/10 cursor-not-allowed'
                    : 'bg-[#10b981] hover:bg-[#34d399] text-[#04140e] shadow-[0_0_30px_rgba(16,185,129,0.35)] cursor-pointer'
                }`}
              >
                {busy ? <Loader2 className="w-5 h-5 animate-spin inline mr-2" /> : <Radio className="w-5 h-5 inline mr-2" />}
                HOST
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-online-join="true"
                disabled={busy || joinCode.length < 4}
                onClick={joinRoom}
                className={`cel-btn cut-corner py-4 font-display font-extrabold italic text-xl tracking-[0.14em] ${
                  busy || joinCode.length < 4
                    ? 'bg-[#131b17] text-[#6d6382] border border-white/10 cursor-not-allowed'
                    : 'bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#04121a] shadow-[0_0_30px_rgba(56,189,248,0.35)] cursor-pointer'
                }`}
              >
                <Play className="w-5 h-5 inline mr-2" /> JOIN
              </button>
            </div>

            {connecting && (
              <div className="flex items-center gap-2 border border-[#38bdf8]/40 bg-[#061722]/80 px-3 py-2 cut-corner-sm">
                <Loader2 className="w-4 h-4 animate-spin text-[#7dd3fc] shrink-0" />
                <span className="font-mono-hud text-[9.5px] tracking-[0.12em] text-[#bae6fd] uppercase">
                  CONNECTING TO THE PEER…
                </span>
              </div>
            )}

            <div className="border border-[#fbbf24]/30 bg-[#161005]/70 px-3.5 py-3 cut-corner-sm">
              <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#fde68a] uppercase mb-1.5">
                HOW DIRECT P2P WORKS — PLEASE READ
              </div>
              <ul className="font-mono-hud text-[9.5px] leading-relaxed text-[#d8c9a3] list-disc pl-4 space-y-0.5">
                <li>The HOST is the room server: keep that tab open and online, or the match ends.</li>
                <li>Guests only need the 5-character code. No account, no install, no paid backend.</li>
                <li>Free STUN only: very strict NAT / office firewalls can still block the direct link.</li>
                <li>No TURN relay is bundled, so universal connectivity cannot be promised.</li>
                <li>Hosting needs a real internet connection — LAN MULTIPLAYER is the no-internet option.</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/** Host-side warning strip: the room dies when the host closes the page. */
function criticalHostNotice(hostInfo: OnlineHostInfo | null): React.ReactNode {
  if (!hostInfo) return null;
  if (hostInfo.status === 'error') {
    return (
      <div
        className="flex items-start gap-2 border border-[#ff3d61]/45 bg-[#2a0b18]/80 px-3 py-2 cut-corner-sm"
        role="alert"
        data-online-broker-error="true"
      >
        <ShieldAlert className="w-4 h-4 text-[#ff8fa3] shrink-0 mt-0.5" />
        <span className="font-mono-hud text-[10px] leading-relaxed text-[#ffd0da]">{hostInfo.detail}</span>
      </div>
    );
  }
  if (hostInfo.status === 'ready' || hostInfo.status === 'signaling') {
    return (
      <div className="flex items-start gap-2 border border-[#fbbf24]/35 bg-[#161005]/70 px-3 py-2 cut-corner-sm">
        <Crown className="w-4 h-4 text-[#fbbf24] shrink-0 mt-0.5" />
        <span className="font-mono-hud text-[9.5px] leading-relaxed text-[#e7d9a8]">
          Hosting directly from this tab — keep it open while Cels connect. Guests need your internet, not your Wi-Fi.
        </span>
      </div>
    );
  }
  return null;
}

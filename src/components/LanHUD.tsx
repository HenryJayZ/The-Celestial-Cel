import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Crown,
  Loader2,
  Pause,
  RefreshCw,
  Signal,
  Skull,
  Swords,
  Users,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { LanClientState, LanHudSnapshot } from '../net/lanClient';
import { LAN_PLAYER_COLORS, MatchMode } from '../net/protocol';
import type { LanArenaAPI } from '../engine/lanArena';

export interface KillFeedEntry {
  id: number;
  killer: string;
  victim: string;
  color: string;
  weapon: string;
  at: number;
}

interface LanHUDProps {
  state: LanClientState;
  hud: LanHudSnapshot;
  killfeed: KillFeedEntry[];
  damageFlash: number;
  paused: boolean;
  mobile: boolean;
  arenaRef: React.MutableRefObject<LanArenaAPI | null>;
  pointerLocked: boolean;
  onPause: () => void;
  onResume: () => void;
  onLeave: () => void;
  onRematch: () => void;
  onToggleScores: () => void;
  scoresOpen: boolean;
  lastKillerName: string;
}

function capturePointer(event: React.PointerEvent | React.MouseEvent): void {
  try {
    (event.currentTarget as HTMLElement).setPointerCapture?.((event as React.PointerEvent).pointerId);
  } catch {
    /* synthetic or already-released pointer */
  }
}

function colorFor(id: number, team: number, mode: MatchMode): string {
  if (mode === 'tdm') return team === 0 ? '#ff3d61' : '#38bdf8';
  const hex = LAN_PLAYER_COLORS[(Math.max(1, id) - 1) % LAN_PLAYER_COLORS.length];
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function modeName(mode: MatchMode): string {
  return mode === 'duel' ? 'DUEL' : mode === 'tdm' ? 'TEAM CLASH' : 'FREE-FOR-ALL';
}

interface HoldButtonProps {
  action: 'laser' | 'beam' | 'jump' | 'parry';
  label: string;
  hint: string;
  tone: string;
  onHeld: (action: 'laser' | 'beam' | 'jump' | 'parry', active: boolean) => void;
  size?: 'big' | 'normal';
  disabled?: boolean;
}

const HoldButton: React.FC<HoldButtonProps> = ({ action, label, hint, tone, onHeld, size = 'normal', disabled }) => {
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);
  const set = (value: boolean) => {
    if (disabled) return;
    activeRef.current = value;
    setActive(value);
    onHeld(action, value);
  };
  useEffect(() => {
    return () => {
      if (activeRef.current) onHeld(action, false);
    };
  }, [onHeld, action]);
  return (
    <button
      type="button"
      data-lan-action={action}
      data-lan-touch-action={action}
      aria-label={`${label} (${hint})`}
      disabled={disabled}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        capturePointer(e);
        set(true);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        set(false);
      }}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`lan-touch-btn ${size === 'big' ? 'lan-touch-btn-big' : ''} ${active ? 'is-active' : ''} ${disabled ? 'opacity-40' : ''}`}
      style={{ '--tone': tone } as React.CSSProperties}
    >
      <span className="lan-touch-btn-label">{label}</span>
      <span className="lan-touch-btn-hint">{hint}</span>
    </button>
  );
};

interface TapButtonProps {
  action: 'melee' | 'smash' | 'dodge' | 'fly';
  label: string;
  hint: string;
  tone: string;
  onTap: () => void;
  active?: boolean;
  disabled?: boolean;
}

const TapButton: React.FC<TapButtonProps> = ({ action, label, hint, tone, onTap, active, disabled }) => (
  <button
    type="button"
    data-lan-action={action}
    data-lan-touch-action={action}
    aria-label={`${label} (${hint})`}
    disabled={disabled}
    onPointerDown={(e) => {
      e.stopPropagation();
      e.preventDefault();
      capturePointer(e);
      if (!disabled) onTap();
    }}
    onContextMenu={(e) => e.preventDefault()}
    className={`lan-touch-btn ${active ? 'is-active' : ''} ${disabled ? 'opacity-40' : ''}`}
    style={{ '--tone': tone } as React.CSSProperties}
  >
    <span className="lan-touch-btn-label">{label}</span>
    <span className="lan-touch-btn-hint">{hint}</span>
  </button>
);

export const LanHUD: React.FC<LanHUDProps> = ({
  state,
  hud,
  killfeed,
  damageFlash,
  paused,
  mobile,
  arenaRef,
  pointerLocked,
  onPause,
  onResume,
  onLeave,
  onRematch,
  onToggleScores,
  scoresOpen,
  lastKillerName,
}) => {
  const handleHeld = useCallback(
    (action: 'laser' | 'beam' | 'jump' | 'parry', active: boolean) => {
      arenaRef.current?.setHeld(action, active);
    },
    [arenaRef],
  );

  const selfColor = colorFor(state.selfId, hud.self?.team ?? 0, state.config.mode);
  const alive = hud.alive;
  const phase = hud.phase;
  const selfName = state.players.find((p) => p.id === state.selfId)?.name ?? state.selfName;
  const sorted = [...hud.players].sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
  const teamZero = hud.players.filter((p) => p.team === 0);
  const teamOne = hud.players.filter((p) => p.team === 1);
  const leaderId = sorted[0]?.id;

  // Mobile joystick
  const stickRef = useRef<HTMLDivElement | null>(null);
  const [stick, setStick] = useState({ x: 0, y: 0, active: false });
  const stickPointer = useRef<number | null>(null);
  const lookPointer = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const [lookActive, setLookActive] = useState(false);

  const updateStick = (clientX: number, clientY: number) => {
    const el = stickRef.current;
    if (!el) return;
    const arena = arenaRef.current;
    if (!arena) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width * 0.38;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > radius) {
      dx = (dx / len) * radius;
      dy = (dy / len) * radius;
    }
    setStick({ x: dx / radius, y: dy / radius, active: true });
    arena.setMove(dx / radius, -dy / radius);
  };

  const endStick = () => {
    stickPointer.current = null;
    setStick({ x: 0, y: 0, active: false });
    arenaRef.current?.setMove(0, 0);
  };

  useEffect(() => {
    if (!mobile) return;
    return () => {
      arenaRef.current?.setMove(0, 0);
    };
  }, [mobile, arenaRef]);

  const touchHandlers = mobile
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          lookPointer.current = e.pointerId;
          lookLast.current = { x: e.clientX, y: e.clientY };
          setLookActive(true);
          capturePointer(e);
        },
        onPointerMove: (e: React.PointerEvent) => {
          if (lookPointer.current !== e.pointerId) return;
          const dx = e.clientX - lookLast.current.x;
          const dy = e.clientY - lookLast.current.y;
          lookLast.current = { x: e.clientX, y: e.clientY };
          if (Math.abs(dx) + Math.abs(dy) > 0.5) arenaRef.current?.addLook(dx * 1.25, dy * 1.25);
        },
        onPointerUp: (e: React.PointerEvent) => {
          if (lookPointer.current === e.pointerId) {
            lookPointer.current = null;
            setLookActive(false);
          }
        },
        onPointerCancel: () => {
          lookPointer.current = null;
          setLookActive(false);
        },
      }
    : {};

  const result = hud.result;
  const isWinner =
    result &&
    ((state.config.teams && result.winnerTeam === (hud.self?.team ?? -1)) ||
      (!state.config.teams && result.winnerId === state.selfId));

  return (
    <div className="fixed inset-0 z-30 pointer-events-none select-none" data-lan-hud="true" data-lan-phase={phase}>
      {/* Damage vignette */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-150"
        style={{
          opacity: damageFlash,
          background: 'radial-gradient(circle at 50% 45%, rgba(255,20,70,0) 35%, rgba(255,20,70,0.55) 100%)',
        }}
      />
      <div className="lan-hud-frame absolute inset-0 pointer-events-none" />

      {/* Mobile look surface */}
      {mobile && phase === 'playing' && !paused && (
        <div
          className="absolute inset-0 z-0 touch-none"
          data-lan-look-zone="true"
          {...touchHandlers}
          style={{ touchAction: 'none' }}
        />
      )}

      {/* ================= TOP BAR ================= */}
      <div className="absolute top-0 left-0 right-0 z-20 flex items-start justify-between gap-2 p-2.5 sm:p-4">
        {/* Vitals */}
        <div className="lan-hud-card cut-corner-sm w-[168px] sm:w-[240px] px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 shrink-0 rotate-45" style={{ background: selfColor, boxShadow: `0 0 10px ${selfColor}` }} />
            <span className="font-display font-bold text-sm sm:text-lg tracking-[0.08em] text-white truncate flex-1">{selfName}</span>
            <span className="font-mono-hud text-[8px] text-[#a79bb8] uppercase">YOU</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="font-mono-hud text-[8px] text-[#a79bb8] uppercase w-5">HP</span>
            <div className="flex-1 h-[7px] bg-white/12 overflow-hidden">
              <div
                data-lan-hp={hud.self?.hp ?? 0}
                className="h-full transition-[width] duration-150"
                style={{
                  width: `${Math.max(0, Math.min(100, hud.self?.hp ?? 0))}%`,
                  background: (hud.self?.hp ?? 0) > 50 ? `linear-gradient(90deg,${selfColor},#ff8fa3)` : '#ff244c',
                  boxShadow: `0 0 10px ${selfColor}`,
                }}
              />
            </div>
            <span className="font-mono-hud text-[11px] font-bold text-white w-7 text-right">{Math.round(hud.self?.hp ?? 0)}</span>
          </div>
          <div className="mt-1 hidden sm:flex items-center gap-2">
            <span className="font-mono-hud text-[8px] text-[#8e82a6] uppercase w-5">BEAM</span>
            <div className="flex-1 h-[4px] bg-white/10">
              <div
                className="h-full bg-[#38bdf8] transition-[width] duration-150"
                style={{ width: `${Math.round((hud.self?.beamCharge ?? 0) * 100)}%`, boxShadow: '0 0 8px #38bdf8' }}
              />
            </div>
          </div>
          <div className="mt-1.5 flex items-center gap-2 font-mono-hud text-[8px] tracking-[0.12em] uppercase">
            <span
              className={`flex items-center gap-1 px-1.5 py-0.5 border ${
                hud.latencyMs < 60
                  ? 'text-[#6ee7b7] border-[#34d399]/40 bg-[#06251d]/70'
                  : hud.latencyMs < 120
                    ? 'text-[#fde68a] border-[#fbbf24]/40 bg-[#2a2006]/70'
                    : 'text-[#fda4af] border-[#ff3d61]/40 bg-[#2a0b18]/70'
              }`}
            >
              <Signal className="w-2.5 h-2.5" />
              {hud.latencyMs}MS
            </span>
            <span className={`flex items-center gap-1 ${state.connected ? 'text-[#a7f3d0]' : 'text-[#fda4af]'}`}>
              {state.connected ? <Activity className="w-2.5 h-2.5" /> : <WifiOff className="w-2.5 h-2.5" />}
              {state.connected ? 'LAN' : 'RECONNECT'}
            </span>
          </div>
        </div>

        {/* Center timer / mode */}
        <div className="flex flex-col items-center gap-1 pt-0.5">
          <div className="lan-hud-card cut-corner-sm px-4 sm:px-6 py-1.5 text-center">
            <div className="font-mono-hud text-[8px] sm:text-[9px] tracking-[0.28em] text-[#c084fc] uppercase">
              {modeName(state.config.mode)} · FIRST TO {state.config.scoreLimit}
            </div>
            <div
              data-lan-timer={hud.timeLeftSec}
              className={`font-display font-extrabold italic text-3xl sm:text-4xl tracking-[0.08em] leading-none ${
                hud.timeLeftSec <= 30 && phase === 'playing' ? 'text-[#ff3d61]' : 'text-white'
              }`}
            >
              {phase === 'countdown' ? Math.max(1, Math.ceil(hud.timeLeftSec)) : formatTime(hud.timeLeftSec)}
            </div>
            {state.config.teams && (
              <div className="mt-1 flex items-center justify-center gap-2 font-display font-bold text-lg">
                <span className="text-[#ff3d61]">{hud.teamScores[0]}</span>
                <span className="text-[#6d6382]">:</span>
                <span className="text-[#38bdf8]">{hud.teamScores[1]}</span>
              </div>
            )}
          </div>
          {mobile && (
            <button
              type="button"
              data-ui-interactive="true"
              data-lan-scores-toggle="true"
              onClick={onToggleScores}
              className="lan-hud-card cut-corner-sm px-2.5 py-1 font-mono-hud text-[8px] tracking-[0.16em] text-[#e9d5ff] uppercase pointer-events-auto"
            >
              <Users className="w-3 h-3 inline mr-1" /> SCORES
            </button>
          )}
        </div>

        {/* Scoreboard (desktop / toggle mobile) */}
        <div
          className={`lan-hud-card cut-corner-sm w-[176px] sm:w-[230px] px-2.5 py-2 transition-opacity ${
            mobile && !scoresOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
          data-lan-scoreboard="true"
        >
          <div className="flex items-center justify-between font-mono-hud text-[8px] tracking-[0.2em] text-[#a79bb8] uppercase mb-1.5">
            <span className="flex items-center gap-1"><Swords className="w-3 h-3 text-[#c084fc]" /> SCOREBOARD</span>
            {mobile && (
              <button type="button" onClick={onToggleScores} aria-label="Close scoreboard" className="text-[#e9d5ff] pointer-events-auto">
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="flex flex-col gap-1">
            {sorted.map((player, index) => {
              const roster = state.players.find((p) => p.id === player.id);
              const color = colorFor(player.id, player.team, state.config.mode);
              return (
                <div
                  key={player.id}
                  data-lan-score-row={player.id}
                  className={`flex items-center gap-1.5 px-1.5 py-0.5 ${
                    player.id === state.selfId ? 'bg-white/10' : ''
                  } ${player.alive ? '' : 'opacity-55'}`}
                >
                  <span className="font-mono-hud text-[8px] text-[#8e82a6] w-2.5">{index + 1}</span>
                  <span className="w-1.5 h-1.5 rotate-45 shrink-0" style={{ background: color }} />
                  <span className="font-display font-bold text-[11px] sm:text-[12px] text-white truncate flex-1 tracking-[0.04em]">
                    {roster?.name ?? `CEL-${player.id}`}
                    {roster?.host && <Crown className="w-2.5 h-2.5 inline ml-1 text-[#fbbf24]" />}
                  </span>
                  {!player.alive && <Skull className="w-2.5 h-2.5 text-[#ff3d61]" />}
                  <span className="font-mono-hud text-[10px] font-bold text-[#e9d5ff]">{state.config.teams ? hud.teamScores[player.team] ?? 0 : player.score}</span>
                  <span className="font-mono-hud text-[8px] text-[#8e82a6]">{player.kills}/{player.deaths}</span>
                </div>
              );
            })}
            {sorted.length === 0 && <span className="font-mono-hud text-[9px] text-[#6d6382]">WAITING FOR ROSTER…</span>}
          </div>
        </div>
      </div>

      {/* Kill feed */}
      <div className="absolute right-2.5 sm:right-4 top-[132px] sm:top-[168px] z-20 flex flex-col items-end gap-1 max-w-[300px]">
        {killfeed.slice(-5).map((entry) => (
          <div
            key={entry.id}
            className="lan-killfeed cut-corner-sm flex items-center gap-1.5 px-2 py-1 font-mono-hud text-[9px] sm:text-[10px] uppercase tracking-[0.08em]"
            style={{ borderColor: `${entry.color}66` }}
          >
            <span className="font-bold" style={{ color: entry.color }}>{entry.killer}</span>
            <Zap className="w-3 h-3 text-[#fbbf24]" />
            <span className="text-[#fda4af]">{entry.victim}</span>
          </div>
        ))}
      </div>

      {/* ================= BOTTOM HINTS ================= */}
      {!mobile && (
        <div className="absolute bottom-3 left-0 right-0 z-20 flex justify-center">
          <div className="lan-hud-card cut-corner-sm px-4 py-1.5 font-mono-hud text-[9px] tracking-[0.1em] text-[#b9aecb] uppercase">
            <span className="text-white">WASD</span> MOVE · <span className="text-white">MOUSE</span> LOOK ·{' '}
            <span className="text-[#ff8fa3]">LMB</span> LASER · <span className="text-[#7dd3fc]">RMB</span> BEAM ·{' '}
            <span className="text-white">E</span> PUNCH · <span className="text-white">Q</span> SMASH ·{' '}
            <span className="text-white">SPACE</span> JUMP · <span className="text-white">F</span> FLY ·{' '}
            <span className="text-white">C</span> PARRY
          </div>
        </div>
      )}

      {/* Crosshair */}
      {phase === 'playing' && alive && (
        <div className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 pointer-events-none" data-lan-crosshair="true">
          <div className="relative w-7 h-7">
            <span className="absolute left-1/2 top-0 w-[2px] h-2 -translate-x-1/2 bg-[#e9d5ff]/85" />
            <span className="absolute left-1/2 bottom-0 w-[2px] h-2 -translate-x-1/2 bg-[#e9d5ff]/85" />
            <span className="absolute top-1/2 left-0 h-[2px] w-2 -translate-y-1/2 bg-[#e9d5ff]/85" />
            <span className="absolute top-1/2 right-0 h-[2px] w-2 -translate-y-1/2 bg-[#e9d5ff]/85" />
            <span className="absolute left-1/2 top-1/2 w-1 h-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff3d61] shadow-[0_0_8px_#ff3d61]" />
          </div>
        </div>
      )}

      {/* ================= MOBILE CONTROLS ================= */}
      {mobile && phase === 'playing' && (
        <div className="absolute inset-0 z-20 pointer-events-none" data-lan-touch-controls="true">
          {/* Joystick */}
          <div
            ref={stickRef}
            className={`lan-joystick absolute left-3 bottom-5 sm:left-5 sm:bottom-6 pointer-events-auto touch-none ${stick.active ? 'is-active' : ''}`}
            style={{ touchAction: 'none' }}
            data-lan-joystick="true"
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              stickPointer.current = e.pointerId;
              capturePointer(e);
              updateStick(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (stickPointer.current !== e.pointerId) return;
              e.stopPropagation();
              updateStick(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (stickPointer.current === e.pointerId) endStick();
            }}
            onPointerCancel={endStick}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="lan-joystick-ring" />
            <div className="lan-joystick-ring lan-joystick-ring-inner" />
            <div
              className="lan-joystick-knob"
              style={{ transform: `translate(-50%, -50%) translate(${stick.x * 38}px, ${stick.y * 38}px)` }}
            />
            <span className="lan-joystick-label">MOVE</span>
          </div>

          {/* Action cluster */}
          <div className="absolute right-2.5 bottom-4 sm:right-4 sm:bottom-5 pointer-events-auto" style={{ touchAction: 'none' }}>
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2 items-end justify-items-center">
              <TapButton action="dodge" label="DASH" hint="Q" tone="#a855f7" onTap={() => arenaRef.current?.action('dodge')} />
              <HoldButton action="beam" label="BEAM" hint="HOLD" tone="#38bdf8" onHeld={handleHeld} size="big" />
              <HoldButton action="laser" label="LASER" hint="HOLD" tone="#ff3d61" onHeld={handleHeld} size="big" />
              <TapButton action="smash" label="SMASH" hint="Q" tone="#fbbf24" onTap={() => arenaRef.current?.action('smash')} />
              <HoldButton action="jump" label="JUMP" hint="HOLD" tone="#34d399" onHeld={handleHeld} />
              <TapButton action="melee" label="PUNCH" hint="TAP" tone="#f472b6" onTap={() => arenaRef.current?.action('melee')} />
              <HoldButton action="parry" label="PARRY" hint="HOLD" tone="#c084fc" onHeld={handleHeld} />
              <TapButton action="fly" label="FLY" hint="TOGGLE" tone="#22d3ee" onTap={() => arenaRef.current?.toggleFlight()} />
              <span className="w-14 h-14" />
            </div>
          </div>
        </div>
      )}

      {/* Countdown */}
      {phase === 'countdown' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <div className="font-mono-hud text-[11px] tracking-[0.4em] text-[#c084fc] uppercase mb-1">MATCH STARTING</div>
            <div className="font-display font-extrabold italic text-[120px] leading-none text-white hud-stroke" style={{ textShadow: '0 0 60px rgba(255,36,76,0.55)' }}>
              {Math.max(1, Math.ceil(hud.timeLeftSec))}
            </div>
            <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#b9aecb] uppercase">GET READY · SPAWN SHIELD ACTIVE</div>
          </div>
        </div>
      )}

      {/* Respawn */}
      {phase === 'playing' && !alive && (
        <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none bg-[#1a0310]/35">
          <div className="text-center">
            <Skull className="w-12 h-12 mx-auto text-[#ff3d61] mb-2" />
            <div className="font-display font-extrabold italic text-6xl text-white tracking-[0.1em]">CEL DOWN</div>
            {lastKillerName && (
              <div className="font-mono-hud text-[10px] tracking-[0.22em] text-[#fda4af] uppercase mt-1">FLATTENED BY {lastKillerName}</div>
            )}
            <div className="font-display font-extrabold text-5xl text-[#ff3d61] mt-2" data-lan-respawn={hud.respawnSec}>
              {Math.max(0, Math.ceil(hud.respawnSec))}
            </div>
            <div className="font-mono-hud text-[10px] tracking-[0.24em] text-[#b9aecb] uppercase">RESPAWNING</div>
          </div>
        </div>
      )}

      {/* Reconnect */}
      {!state.connected && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#05030b]/80 pointer-events-auto">
          <div className="text-center">
            <Loader2 className="w-10 h-10 mx-auto text-[#38bdf8] animate-spin mb-3" />
            <div className="font-display font-extrabold italic text-4xl text-white tracking-[0.1em]">RECONNECTING</div>
            <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#9fd8ff] uppercase mt-1">{state.error || 'LAN LINK LOST — RE-ATTACHING TO ROOM'}</div>
          </div>
        </div>
      )}

      {/* Pause */}
      {paused && phase !== 'results' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 pointer-events-auto p-4" data-lan-pause="true">
          <div className="villain-panel-crimson cut-corner w-full max-w-sm p-6 text-center">
            <div className="font-mono-hud text-[10px] tracking-[0.28em] text-[#ff8fa3] uppercase mb-1">MATCH PAUSED</div>
            <div className="font-display font-extrabold italic text-5xl text-white mb-5">HOLD ON</div>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                data-ui-interactive="true"
                data-lan-resume="true"
                onClick={onResume}
                className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] py-3 cursor-pointer"
              >
                RESUME MATCH
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                onClick={onLeave}
                className="cel-btn villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold tracking-[0.12em] py-2.5 cursor-pointer"
              >
                LEAVE LAN MATCH
              </button>
            </div>
            {!pointerLocked && !mobile && (
              <div className="font-mono-hud text-[9px] tracking-[0.14em] text-[#a79bb8] uppercase mt-3">
                CLICK RESUME, THEN CLICK THE ARENA TO CAPTURE MOUSE
              </div>
            )}
          </div>
        </div>
      )}

      {/* Results */}
      {phase === 'results' && result && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05030b]/88 pointer-events-auto p-3 sm:p-5" data-lan-results="true">
          <div className="lan-panel cut-corner w-full max-w-2xl p-5 sm:p-7">
            <div className="text-center mb-4">
              <div className="font-mono-hud text-[10px] tracking-[0.32em] text-[#c084fc] uppercase">
                {result.reason === 'time' ? 'TIME EXPIRED' : result.reason === 'score_limit' ? 'SCORE LIMIT REACHED' : 'MATCH COMPLETE'}
              </div>
              <div className="font-display font-extrabold italic text-5xl sm:text-6xl text-white tracking-[0.06em] leading-none mt-1">
                {isWinner ? (
                  <span className="text-[#fbbf24]">VICTORY</span>
                ) : state.config.teams && result.winnerTeam !== null ? (
                  <span style={{ color: result.winnerTeam === 0 ? '#ff3d61' : '#38bdf8' }}>
                    TEAM {result.winnerTeam === 0 ? 'CRIMSON' : 'CYAN'}
                  </span>
                ) : result.winnerId ? (
                  <span>{state.players.find((p) => p.id === result.winnerId)?.name ?? 'CEL'} WINS</span>
                ) : (
                  <span>DRAW</span>
                )}
              </div>
              <div className="font-mono-hud text-[9px] tracking-[0.2em] text-[#b9aecb] uppercase mt-2">
                {modeName(state.config.mode)} · {state.config.scoreLimit} POINT LIMIT
              </div>
            </div>

            <div className="flex flex-col gap-1.5 mb-5 max-h-[38vh] overflow-y-auto pr-1">
              {result.entries.map((entry) => {
                const color = colorFor(entry.id, entry.team, state.config.mode);
                return (
                  <div
                    key={entry.id}
                    data-lan-result-row={entry.id}
                    className={`flex items-center gap-3 border px-3 py-2 cut-corner-sm ${
                      entry.rank === 1 ? 'border-[#fbbf24]/55 bg-[#2a2006]/55' : 'border-white/10 bg-[#0c0818]/80'
                    }`}
                  >
                    <span className="font-display font-extrabold italic text-2xl w-7 text-center" style={{ color: entry.rank === 1 ? '#fbbf24' : '#8e82a6' }}>
                      {entry.rank}
                    </span>
                    <span className="w-2 h-2 rotate-45" style={{ background: color }} />
                    <span className="font-display font-bold text-lg text-white flex-1 truncate">
                      {entry.name}
                      {entry.id === state.selfId && <span className="font-mono-hud text-[8px] text-[#c084fc] ml-1.5">YOU</span>}
                    </span>
                    <span className="font-mono-hud text-[9px] text-[#8e82a6] uppercase">{entry.kills} K · {entry.deaths} D</span>
                    <span className="font-display font-extrabold text-xl text-white w-8 text-right">{entry.score}</span>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {state.isHost ? (
                <button
                  type="button"
                  data-ui-interactive="true"
                  data-lan-rematch="true"
                  onClick={onRematch}
                  className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] px-6 py-3 cursor-pointer shadow-[0_0_30px_rgba(255,36,76,0.35)]"
                >
                  <RefreshCw className="w-4 h-4 inline mr-2" /> REMATCH
                </button>
              ) : (
                <div className="font-mono-hud text-[10px] tracking-[0.18em] text-[#fbbf24] uppercase px-3 py-3">
                  WAITING FOR HOST TO START REMATCH…
                </div>
              )}
              <button
                type="button"
                data-ui-interactive="true"
                onClick={onLeave}
                className="cel-btn villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold tracking-[0.12em] px-5 py-3 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 inline mr-1.5" /> LEAVE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile-only top-right pause button */}
      {mobile && phase === 'playing' && (
        <button
          type="button"
          data-ui-interactive="true"
          aria-label="Pause LAN match"
          onClick={onPause}
          className="absolute right-2.5 top-[132px] z-20 w-9 h-9 grid place-items-center lan-hud-card cut-corner-sm pointer-events-auto"
        >
          <Pause className="w-4 h-4 text-[#e9d5ff]" />
        </button>
      )}

      {/* Look-active rim glow */}
      {mobile && lookActive && (
        <div className="absolute inset-0 z-0 pointer-events-none" style={{ boxShadow: 'inset 0 0 80px rgba(168,85,247,0.12)' }} />
      )}
    </div>
  );
};

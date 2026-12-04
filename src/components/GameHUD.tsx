import React, { useEffect, useRef } from 'react';
import { AtmospherePreset, HudSnapshot } from '../game/types';

interface GameHUDProps {
  hud: HudSnapshot;
  onAttachMinimap: (canvas: HTMLCanvasElement | null) => void;
  onTriggerPower: (slot: 'laser' | 'tendrils' | 'bioSlam' | 'devastator' | 'flight' | 'parry' | 'dodge' | 'hijack') => void;
  onCycleAtmosphere: (next: AtmospherePreset) => void;
  onCycleWeather: () => void;
  onToggleMute: () => void;
  onToggleView: () => void;
  onTogglePhoto: () => void;
  onOpenMissions: () => void;
  onOpenSettings: () => void;
  onPause: () => void;
}

const NEXT_ATMO: Record<AtmospherePreset, AtmospherePreset> = {
  dusk: 'night_rain',
  night_rain: 'day',
  day: 'dusk',
};

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  onAttachMinimap,
  onTriggerPower,
  onCycleAtmosphere,
  onCycleWeather,
  onToggleMute,
  onToggleView,
  onTogglePhoto,
  onOpenMissions,
  onOpenSettings,
  onPause,
}) => {
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const ghostHpRef = useRef<number>(hud.hp);

  useEffect(() => {
    onAttachMinimap(minimapRef.current);
    return () => onAttachMinimap(null);
  }, [onAttachMinimap]);

  // Smooth trailing ghost HP bar calculation
  if (hud.hp > ghostHpRef.current) {
    ghostHpRef.current = hud.hp;
  } else {
    ghostHpRef.current += (hud.hp - ghostHpRef.current) * 0.25;
  }

  if (hud.photoMode) {
    return (
      <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-6">
        <div className="flex justify-between items-center">
          <div className="villain-panel cut-corner-sm px-4 py-2 font-display font-bold tracking-[0.18em] text-sm text-[#e9d5ff]">
            PHOTO STUDIO · DRAG TO ORBIT · SCROLL TO ZOOM
          </div>
          <button
            type="button"
            tabIndex={-1}
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePhoto();
            }}
            className="pointer-events-auto cut-corner-sm bg-[#ff244c] text-white font-display font-bold tracking-[0.14em] px-4 py-2 text-sm cursor-pointer"
          >
            EXIT PHOTO [U]
          </button>
        </div>
      </div>
    );
  }

  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const ghostPct = Math.max(hpPct, Math.min(100, (ghostHpRef.current / Math.max(1, hud.maxHp)) * 100));
  const surgePct = Math.max(0, Math.min(100, (hud.surge / Math.max(1, hud.maxSurge)) * 100));
  const criticalHp = hpPct < 28;

  const powerSlots: Array<{
    id: 'laser' | 'tendrils' | 'bioSlam' | 'devastator' | 'flight' | 'parry';
    key: string;
    label: string;
    active: boolean;
    cd: number;
    cdMax: number;
    heat?: number;
    overheated?: boolean;
    accent: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'laser',
      key: 'E',
      label: 'LASER EYES',
      active: hud.cooldowns.laserActive,
      cd: 0,
      cdMax: 1,
      heat: hud.cooldowns.laserHeat,
      overheated: hud.cooldowns.laserOverheated,
      accent: '#ff244c',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M2 12C4.5 7.5 8.5 6 12 6C15.5 6 19.5 7.5 22 12C19.5 16.5 15.5 18 12 18C8.5 18 4.5 16.5 2 12Z" stroke="#ff5c7c" strokeWidth="1.8" fill="rgba(255,36,76,0.22)" />
          <circle cx="12" cy="12" r="3" fill="#ffffff" stroke="#ff244c" strokeWidth="1.6" />
          <path d="M12 2V4.5M12 19.5V22M3 4L6 7M21 4L18 7" stroke="#ff8fa3" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      id: 'tendrils',
      key: '1',
      label: 'TENDRILS',
      active: false,
      cd: hud.cooldowns.tendrils,
      cdMax: hud.cooldowns.tendrilsMax,
      accent: '#f43f5e',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 12C15 8 19 6 21 4M12 12C9 7 6 5 3 5M12 12C16 15 19 18 21 20M12 12C8 16 5 18 3 20" stroke="#fb7185" strokeWidth="2" strokeLinecap="round" />
          <circle cx="12" cy="12" r="3.2" fill="#f43f5e" />
        </svg>
      ),
    },
    {
      id: 'bioSlam',
      key: '2',
      label: 'BIO-SLAM',
      active: false,
      cd: hud.cooldowns.bioSlam,
      cdMax: hud.cooldowns.bioSlamMax,
      accent: '#a855f7',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <circle cx="12" cy="15" r="7" stroke="#c084fc" strokeWidth="1.8" strokeDasharray="3 2" />
          <path d="M12 3V14M8.5 10.5L12 14.5L15.5 10.5" stroke="#e9d5ff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      id: 'devastator',
      key: '3',
      label: 'SPIKES',
      active: false,
      cd: hud.cooldowns.devastator,
      cdMax: hud.cooldowns.devastatorMax,
      accent: '#e11d48',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 2L14.8 14H9.2L12 2Z" fill="#ff244c" />
          <path d="M5 7L10 16H6L5 7Z" fill="#c084fc" />
          <path d="M19 7L18 16H14L19 7Z" fill="#c084fc" />
          <rect x="4" y="18" width="16" height="2.5" rx="1" fill="#f43f5e" />
        </svg>
      ),
    },
    {
      id: 'flight',
      key: 'R',
      label: hud.isFlying ? 'FLYING' : 'FLIGHT',
      active: hud.isFlying,
      cd: 0,
      cdMax: 1,
      accent: '#38bdf8',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 3L16 14L12 11.8L8 14L12 3Z" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.3" />
          <path d="M6 18L12 15L18 18" stroke="#7dd3fc" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      id: 'parry',
      key: 'F',
      label: 'PARRY',
      active: hud.parryFlash > 0.1,
      cd: 0,
      cdMax: 1,
      accent: '#22d3ee',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path d="M12 3L19 6.5V12.5C19 16.8 15.8 20 12 21.5C8.2 20 5 16.8 5 12.5V6.5L12 3Z" stroke="#38bdf8" strokeWidth="1.9" fill="rgba(56,189,248,0.18)" />
        </svg>
      ),
    },
  ];

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      {/* Peripheral screen-edge feedback for damage / critical HP / perfect parry */}
      {(hud.damageFlash > 0.02 || criticalHp) && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 ${criticalHp ? 110 : 75}px rgba(255, 24, 68, ${Math.max(
              hud.damageFlash * 0.65,
              criticalHp ? 0.36 : 0,
            )})`,
          }}
        />
      )}
      {hud.parryFlash > 0.02 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 85px rgba(56, 189, 248, ${hud.parryFlash * 0.55})`,
          }}
        />
      )}

      {/* ===================================================================
          TOP-LEFT CLUSTER: Score, Combo, Notoriety Wanted Stars & Conquest Goal
          =================================================================== */}
      <div className="fixed top-4 left-4 flex flex-col gap-2 max-w-[270px]">
        <div className="villain-panel cut-corner px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#b8a9d1] uppercase">
                VILLAIN SCORE
              </div>
              <div className="font-display font-extrabold text-3xl leading-none tracking-wide text-white hud-stroke font-mono-hud">
                {hud.score.toLocaleString()}
              </div>
            </div>
            {hud.combo > 1 && (
              <div className="text-right">
                <div className="font-mono-hud text-[10px] tracking-[0.18em] text-[#ff5c7c] uppercase">
                  COMBO
                </div>
                <div className="font-display font-extrabold italic text-2xl leading-none text-[#ff3b5c]">
                  {hud.combo}x
                </div>
              </div>
            )}
          </div>

          {/* 5-Star GTA Villain Notoriety Meter */}
          <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between">
            <span className="font-mono-hud text-[10px] tracking-[0.18em] text-[#b8a9d1] uppercase">
              HEAT
            </span>
            <div className="flex items-center gap-1" aria-label={`Notoriety ${hud.notoriety} of 5`}>
              {[1, 2, 3, 4, 5].map((star) => (
                <svg key={star} viewBox="0 0 20 20" className="w-4 h-4">
                  <polygon
                    points="10,1.5 12.6,7 18.6,7.6 14,11.6 15.4,17.5 10,14.3 4.6,17.5 6,11.6 1.4,7.6 7.4,7"
                    fill={star <= hud.notoriety ? '#ff2b57' : 'rgba(255,255,255,0.12)'}
                    stroke={star <= hud.notoriety ? '#ff8fa3' : 'rgba(255,255,255,0.22)'}
                    strokeWidth="1"
                  />
                </svg>
              ))}
            </div>
          </div>
        </div>

        {/* Active Conquest Objective Strip */}
        <button
          type="button"
          tabIndex={-1}
          data-ui-interactive="true"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenMissions();
          }}
          className="pointer-events-auto villain-panel-crimson cut-corner-sm px-3.5 py-2 text-left hover:border-[#ff5c7c] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-hud text-[10px] tracking-[0.18em] text-[#ff8fa3] uppercase">
              CONQUEST {hud.missionsCompleted}/{hud.totalMissions}
            </span>
            <span className="font-mono-hud text-[10px] text-[#e9d5ff]">
              {hud.chaosPoints} CP
            </span>
          </div>
          <div className="font-display font-bold text-base tracking-[0.08em] text-white leading-tight mt-0.5">
            {hud.activeMissionTitle}
          </div>
        </button>
      </div>

      {/* ===================================================================
          TOP-CENTER BOSS BAR (Zero overlap with left/right clusters!)
          =================================================================== */}
      {hud.boss && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 w-[min(430px,42vw)] villain-panel-crimson cut-corner px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <span className="font-display font-extrabold italic text-lg tracking-[0.12em] text-white uppercase">
              {hud.boss.name}
            </span>
            <span className="font-mono-hud text-xs text-[#ff8fa3]">
              {hud.boss.hp} / {hud.boss.maxHp}
            </span>
          </div>
          {hud.boss.maxShieldHp > 0 && hud.boss.shieldHp > 0 && (
            <div className="h-1.5 w-full bg-black/70 mb-1 overflow-hidden">
              <div
                className="h-full bg-[#38bdf8] transition-all duration-100"
                style={{ width: `${(hud.boss.shieldHp / hud.boss.maxShieldHp) * 100}%` }}
              />
            </div>
          )}
          <div className="h-2.5 w-full bg-black/75 overflow-hidden">
            <div
              className="h-full bg-[#ff244c] transition-all duration-100"
              style={{ width: `${(hud.boss.hp / Math.max(1, hud.boss.maxHp)) * 100}%` }}
            />
          </div>
          <div className="mt-1 font-mono-hud text-[10px] tracking-[0.12em] text-[#f5d0fe] uppercase truncate">
            {hud.boss.phaseHint}
          </div>
        </div>
      )}

      {/* ===================================================================
          TOP-RIGHT CLUSTER: GTA Circular Minimap Radar + Square Utility Icons
          =================================================================== */}
      <div className="fixed top-4 right-4 flex flex-col items-end gap-2">
        {/* Square Icon Utility Strip */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            tabIndex={-1}
            title="Conquest Missions & Upgrades"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenMissions();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#e9d5ff] hover:border-[#ff3b5c] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2L15 8L22 9L17 14L18 21L12 17.5L6 21L7 14L2 9L9 8L12 2Z" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title={`Skyline: ${hud.atmosphere} (Click to switch)`}
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleAtmosphere(NEXT_ATMO[hud.atmosphere]);
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#fde68a] hover:border-[#c084fc] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2V4M12 20V22M4.9 4.9L6.3 6.3M17.7 17.7L19.1 19.1M2 12H4M20 12H22M4.9 19.1L6.3 17.7M17.7 6.3L19.1 4.9" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title={`Dynamic Weather: ${hud.weather.toUpperCase()} [T]`}
            data-ui-interactive="true"
            data-weather-btn="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleWeather();
            }}
            className={`cut-corner-sm h-9 px-2.5 flex items-center justify-center gap-1 font-mono-hud text-[10px] font-bold tracking-wider uppercase cursor-pointer ${
              hud.weather === 'storm'
                ? 'bg-[#2563eb] text-white'
                : hud.weather === 'rain'
                  ? 'bg-[#0284c7] text-white'
                  : hud.weather === 'fog'
                    ? 'bg-[#475569] text-white'
                    : 'villain-panel text-[#cbd5e1] hover:border-[#c084fc]'
            }`}
          >
            {hud.weather}
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Toggle 1st / 3rd Person [V]"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleView();
            }}
            className={`cut-corner-sm w-9 h-9 flex items-center justify-center font-mono-hud text-[11px] font-bold cursor-pointer ${
              hud.isFirstPerson ? 'bg-[#a855f7] text-white' : 'villain-panel text-[#e9d5ff] hover:border-[#c084fc]'
            }`}
          >
            {hud.isFirstPerson ? '1P' : '3P'}
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Photo Mode [U]"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePhoto();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#e9d5ff] hover:border-[#c084fc] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 7H7L9 4H15L17 7H20V19H4V7Z" />
              <circle cx="12" cy="13" r="3.2" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Mute / Unmute Audio"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#e9d5ff] hover:border-[#c084fc] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M11 5L6 9H2V15H6L11 19V5Z" />
              {hud.muted ? (
                <path d="M22 9L16 15M16 9L22 15" stroke="#ff3b5c" />
              ) : (
                <path d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5M18.5 5.5C21.2 8.2 21.2 15.8 18.5 18.5" />
              )}
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Controls & Keybinds"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenSettings();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-[#e9d5ff] hover:border-[#c084fc] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2V5M12 19V22M4.9 4.9L7 7M17 17L19.1 19.1M2 12H5M19 12H22M4.9 19.1L7 17M17 7L19.1 4.9" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            title="Pause [P / Esc]"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="villain-panel cut-corner-sm w-9 h-9 flex items-center justify-center text-white hover:border-[#ff3b5c] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          </button>
        </div>

        {/* Circular GTA Radar Minimap */}
        <div className="relative flex flex-col items-center">
          <div className="rounded-full p-1 bg-[#0a0814]/90 border border-[#c084fc]/35 shadow-[0_10px_28px_rgba(0,0,0,0.65)]">
            <canvas ref={minimapRef} width={132} height={132} className="block rounded-full" />
          </div>
          <div className="mt-1.5 villain-panel cut-corner-sm px-3 py-0.5 font-mono-hud text-[10px] font-bold tracking-[0.2em] text-[#e9d5ff] uppercase">
            {hud.district}
          </div>
          {hud.interiorName && (
            <div
              data-interior-badge="true"
              className="mt-1 bg-[#1e1036]/95 border border-[#fbbf24]/80 cut-corner-sm px-3 py-1 font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#fde68a] uppercase shadow-[0_0_16px_rgba(251,191,36,0.3)]"
            >
              INSIDE · {hud.interiorName}
            </div>
          )}
        </div>
      </div>

      {/* ===================================================================
          CENTER RETICLE (Exact 50%, 50%), LOCK-ON & OBJECTIVE WAYPOINT
          =================================================================== */}
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
        <svg viewBox="0 0 36 36" className="w-9 h-9">
          <circle
            cx="18"
            cy="18"
            r={hud.cooldowns.laserActive ? 11 : 7}
            fill="none"
            stroke={hud.cooldowns.laserActive ? '#ff244c' : 'rgba(255,255,255,0.65)'}
            strokeWidth={hud.cooldowns.laserActive ? 2.2 : 1.3}
          />
          <circle cx="18" cy="18" r="2" fill={hud.cooldowns.laserActive ? '#ffffff' : '#ff5c7c'} />
          <path
            d="M18 3V8M18 28V33M3 18H8M28 18H33"
            stroke={hud.cooldowns.laserActive ? '#ff5c7c' : 'rgba(255,255,255,0.55)'}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Prototype 2 Charged Super-Jump Meter positioned cleanly above bottom dock (clear of Cel & reticle) */}
      {hud.chargePct > 0.04 && (
        <div
          data-charge-bar="true"
          className="fixed left-1/2 bottom-[96px] -translate-x-1/2 w-[212px] villain-panel cut-corner-sm px-3 py-1.5 pointer-events-none flex flex-col items-center gap-1"
        >
          <div className="w-full flex items-center justify-between font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#e9d5ff] uppercase">
            <span>SUPER-JUMP</span>
            <span className="text-white">{Math.round(hud.chargePct * 100)}%</span>
          </div>
          <div className="w-full h-2 bg-black/85 border border-[#c084fc]/70 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#a855f7] via-[#d8b4fe] to-white"
              style={{ width: `${Math.round(hud.chargePct * 100)}%` }}
            />
          </div>
        </div>
      )}

      {hud.lockOn.active && (
        <div
          className="fixed -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
          style={{ left: `${hud.lockOn.x * 100}%`, top: `${hud.lockOn.y * 100}%` }}
        >
          <svg viewBox="0 0 48 48" className="w-12 h-12">
            <path
              d="M6 16V6H16M32 6H42V16M42 32V42H32M16 42H6V32"
              fill="none"
              stroke={hud.lockOn.telegraph === 'parry_blue' ? '#38bdf8' : '#ff244c'}
              strokeWidth="2.8"
            />
          </svg>
          <div className="font-mono-hud text-[10px] font-bold tracking-wider text-white bg-[#0d0918]/90 px-2 py-0.5 border border-[#ff244c]/60">
            {hud.lockOn.label} · {hud.lockOn.hpPct}%
          </div>
        </div>
      )}

      {hud.objective.active && hud.objective.distance > 18 && (
        <div
          className="fixed -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
          style={{ left: `${hud.objective.x * 100}%`, top: `${hud.objective.y * 100}%` }}
        >
          <div className="w-3.5 h-3.5 rotate-45 bg-[#f59e0b] border border-white shadow-[0_0_12px_rgba(245,158,11,0.8)]" />
          <div className="mt-1 font-mono-hud text-[10px] font-bold tracking-wider text-[#fde68a] hud-stroke whitespace-nowrap">
            {hud.objective.distance}M
          </div>
        </div>
      )}

      {/* Contextual Action Banner / Hijack Prompt */}
      {(hud.bannerText || hud.promptText) && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 pointer-events-none ${
            hud.chargePct > 0.04 ? 'bottom-[152px]' : 'bottom-28'
          }`}
        >
          {hud.bannerText && (
            <div className="villain-panel-crimson cut-corner-sm px-5 py-1.5 font-display font-bold tracking-[0.16em] text-base text-white uppercase">
              {hud.bannerText}
            </div>
          )}
          {hud.promptText && (
            <div className="villain-panel cut-corner-sm px-4 py-1 font-mono-hud text-xs font-bold tracking-[0.16em] text-[#38bdf8] uppercase">
              {hud.promptText}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          BOTTOM-LEFT CLUSTER: Vitals (HP w/ Ghost Drain, Surge, Speed & Alt)
          =================================================================== */}
      <div className="fixed bottom-4 left-4 w-[248px] villain-panel cut-corner px-4 py-3">
        <div className="flex items-baseline justify-between mb-1">
          <span className="font-mono-hud text-[10px] tracking-[0.2em] text-[#ff8fa3] uppercase">
            VITALITY
          </span>
          <span className="font-mono-hud text-sm font-bold text-white">
            {hud.hp} <span className="text-[#9488ab] text-xs">/ {hud.maxHp}</span>
          </span>
        </div>
        <div className="relative h-2.5 w-full bg-black/75 overflow-hidden mb-2.5">
          <div
            className="absolute inset-y-0 left-0 bg-[#fb7185]/55 transition-all duration-300"
            style={{ width: `${ghostPct}%` }}
          />
          <div
            className="absolute inset-y-0 left-0 bg-[#ff244c] transition-all duration-100"
            style={{ width: `${hpPct}%` }}
          />
        </div>

        <div className="flex items-baseline justify-between mb-1">
          <span className="font-mono-hud text-[10px] tracking-[0.2em] text-[#c4b5fd] uppercase">
            BIO-SURGE
          </span>
          <span className="font-mono-hud text-xs font-bold text-[#e9d5ff]">
            {hud.surge}%
          </span>
        </div>
        <div className="h-1.5 w-full bg-black/75 overflow-hidden mb-3">
          <div
            className="h-full bg-[#a855f7] transition-all duration-100"
            style={{ width: `${surgePct}%` }}
          />
        </div>

        {/* Speedometer & Altitude */}
        <div className="flex items-baseline justify-between pt-2 border-t border-white/10">
          <div>
            <span className="font-display font-extrabold text-2xl leading-none text-white font-mono-hud">
              {hud.speedMph}
            </span>
            <span className="ml-1 font-mono-hud text-[10px] tracking-wider text-[#9d91b5]">
              MPH
            </span>
          </div>
          <div className="text-right">
            <span className="font-display font-bold text-xl leading-none text-[#c4b5fd] font-mono-hud">
              {hud.altitudeM}
            </span>
            <span className="ml-1 font-mono-hud text-[10px] tracking-wider text-[#9d91b5]">
              ALT M
            </span>
          </div>
        </div>
      </div>

      {/* ===================================================================
          BOTTOM-CENTER SUPERPOWER DOCK (Laser Eyes + Prototype 2 + Flight + Parry)
          =================================================================== */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 flex items-end gap-2 pointer-events-auto">
        {powerSlots.map((slot) => {
          const onCd = slot.cd > 0.05;
          const cdPct = onCd ? Math.min(100, (slot.cd / slot.cdMax) * 100) : 0;
          return (
            <button
              key={slot.id}
              type="button"
              tabIndex={-1}
              data-ui-interactive="true"
              data-power-slot={slot.id}
              onClick={(e) => {
                e.currentTarget.blur();
                onTriggerPower(slot.id);
              }}
              className={`relative w-[68px] h-[68px] cut-corner-sm flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-transform active:scale-95 ${
                slot.active
                  ? 'bg-[#360b1d] border-2 border-[#ff244c] shadow-[0_0_22px_rgba(255,36,76,0.55)]'
                  : 'villain-panel hover:border-[#c084fc]/60'
              }`}
            >
              {/* Cooldown dark curtain */}
              {onCd && (
                <div
                  className="absolute inset-x-0 bottom-0 bg-black/75 pointer-events-none"
                  style={{ height: `${cdPct}%` }}
                />
              )}

              {/* Laser Eyes heat bar */}
              {slot.id === 'laser' && (
                <div className="absolute inset-x-1.5 bottom-1 h-1 bg-black/80 overflow-hidden">
                  <div
                    className={`h-full ${slot.overheated ? 'bg-[#f59e0b]' : 'bg-[#ff244c]'}`}
                    style={{ width: `${slot.heat ?? 0}%` }}
                  />
                </div>
              )}

              <span className="absolute top-1 left-1.5 font-mono-hud text-[10px] font-bold text-[#d8b4fe]">
                {slot.key}
              </span>

              <div className="relative z-10">{slot.icon}</div>

              <span className="relative z-10 font-mono-hud text-[9px] font-bold tracking-wider text-white/90">
                {onCd ? `${slot.cd.toFixed(1)}s` : slot.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* ===================================================================
          BOTTOM-RIGHT COMPACT MODE & KEY HINTS
          =================================================================== */}
      <div className="fixed bottom-4 right-4 hidden lg:flex flex-col items-end gap-1.5">
        {hud.isSonicBoom && (
          <div className="bg-[#ff244c] cut-corner-sm px-3 py-1 font-display font-extrabold italic text-sm tracking-[0.2em] text-white">
            MACH CONE ACTIVE
          </div>
        )}
        <div className="villain-panel cut-corner-sm px-3.5 py-2 font-mono-hud text-[10px] leading-relaxed tracking-[0.12em] text-[#cfc5e3] text-right">
          <div>HOLD SPACE SUPER-JUMP · RMB SWING/PARRY</div>
          <div>E LASER EYES · T WEATHER · G HIJACK</div>
        </div>
      </div>
    </div>
  );
};

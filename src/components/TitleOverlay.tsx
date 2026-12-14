import React from 'react';
import { Wifi } from 'lucide-react';
import {
  AtmospherePreset,
  DifficultyMode,
  KeyBindings,
  QualityPreset,
} from '../game/types';
import { formatKeybindLabel } from '../game/worldMath';
import { PWAInstallButton } from './PWAInstallBanner';

interface TitleOverlayProps {
  atmosphere: AtmospherePreset;
  quality: QualityPreset;
  difficulty: DifficultyMode;
  keybinds: KeyBindings;
  mobileInputActive?: boolean;
  onStart: () => void;
  onSetAtmosphere: (preset: AtmospherePreset) => void;
  onSetQuality: (quality: QualityPreset) => void;
  onSetDifficulty: (difficulty: DifficultyMode) => void;
  onOpenControls: () => void;
  onOpenLan: () => void;
  onQuit: () => void;
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  atmosphere,
  quality,
  difficulty,
  keybinds,
  mobileInputActive = false,
  onStart,
  onSetAtmosphere,
  onSetQuality,
  onSetDifficulty,
  onOpenControls,
  onOpenLan,
  onQuit,
}) => {
  const presets: Array<{ id: AtmospherePreset; label: string }> = [
    { id: 'dusk', label: 'Dusk' },
    { id: 'night_rain', label: 'Rain Night' },
    { id: 'day', label: 'Daylight' },
  ];

  const qualityPresets: Array<{ id: Exclude<QualityPreset, 'custom'>; label: string }> = [
    { id: 'low', label: 'LOW' },
    { id: 'medium', label: 'MED' },
    { id: 'high', label: 'HIGH' },
    { id: 'ultra', label: 'ULTRA' },
    { id: 'max', label: 'MAX' },
  ];

  const moveKeys = `${formatKeybindLabel(keybinds.forward)}${formatKeybindLabel(keybinds.left)}${formatKeybindLabel(keybinds.backward)}${formatKeybindLabel(keybinds.right)}`;
  const jumpKey = formatKeybindLabel(keybinds.jump);
  const laserKey = formatKeybindLabel(keybinds.laserEyes);
  const superLaserKey = formatKeybindLabel(keybinds.superLaser);
  const flightKey = formatKeybindLabel(keybinds.flight);
  const interactKey = formatKeybindLabel(keybinds.hijack);

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-5 sm:p-6 md:p-10 [@media(max-height:500px)]:px-5 [@media(max-height:500px)]:py-2.5 overflow-y-auto">
      {/* Subtle left-side dark scrim for guaranteed typography contrast without blocking right-side hero showcase */}
      <div
        className="fixed inset-y-0 left-0 w-full md:w-[54%] pointer-events-none"
        style={{
          background:
            'linear-gradient(90deg, rgba(7,6,13,0.92) 0%, rgba(7,6,13,0.70) 64%, rgba(7,6,13,0) 100%)',
        }}
      />

      {/* Top empty spacer to keep vertical balance */}
      <div className="relative z-10 flex items-center justify-between [@media(max-height:500px)]:hidden">
        <div />
      </div>

      {/* Main Left-Third Asymmetric Title Emblem & Primary CTA */}
      <div className="relative z-10 max-w-lg my-auto pointer-events-auto [@media(max-height:500px)]:max-w-xl">
        {/* Custom Inline SVG Villain Crest & Display Title Lockup */}
        <svg
          viewBox="0 0 460 150"
          className="w-full max-w-[430px] [@media(max-height:500px)]:max-w-[265px] h-auto mb-5 [@media(max-height:500px)]:mb-1.5 overflow-visible"
          role="img"
          aria-label="The Celestial Cel"
        >
          {/* Angular Celestial-Amethyst Crown Crest */}
          <g transform="translate(4, 6)">
            <path
              d="M0 32 L16 6 L28 24 L42 0 L56 24 L68 6 L84 32 L74 44 L42 54 L10 44 Z"
              fill="#171026"
              stroke="#c084fc"
              strokeWidth="2.4"
            />
            <polygon points="42,14 52,32 42,44 32,32" fill="#ff2b57" />
            <line x1="98" y1="28" x2="430" y2="28" stroke="#c084fc" strokeWidth="1.5" strokeOpacity="0.65" />
            <text
              x="102"
              y="20"
              fill="#e9d5ff"
              fontFamily="'JetBrains Mono', monospace"
              fontSize="12"
              fontWeight="700"
              letterSpacing="4.5"
            >
              OPEN-WORLD SANDBOX
            </text>
          </g>

          {/* Hero Wordmark */}
          <text
            x="2"
            y="106"
            fill="#ffffff"
            fontFamily="'Barlow Condensed', sans-serif"
            fontWeight="800"
            fontStyle="italic"
            fontSize="62"
            letterSpacing="2"
            stroke="#090612"
            strokeWidth="6"
            paintOrder="stroke fill"
          >
            THE CELESTIAL CEL
          </text>

          {/* Accent Underscore + Subtitle */}
          <rect x="4" y="120" width="118" height="5" fill="#ff2b57" />
          <text
            x="134"
            y="128"
            fill="#d8b4fe"
            fontFamily="'Barlow Condensed', sans-serif"
            fontWeight="700"
            fontSize="21"
            letterSpacing="3.8"
          >
            5 DISTRICTS · 55 CONQUESTS · DESTRUCTIBLE
          </text>
        </svg>

        {/* Primary Action Row */}
        <div className="flex flex-wrap items-center gap-3 [@media(max-height:500px)]:gap-2 mb-5 [@media(max-height:500px)]:mb-2">
          <button
            type="button"
            data-start="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-2xl [@media(max-height:500px)]:text-lg tracking-[0.14em] px-9 py-3 [@media(max-height:500px)]:px-5 [@media(max-height:500px)]:py-1.5 cursor-pointer shadow-[0_0_28px_rgba(255,36,76,0.45)]"
          >
            ENTER HORIZON CITY
          </button>

          <button
            type="button"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenControls();
            }}
            className="cel-btn cut-corner-sm villain-panel hover:border-[#c084fc]/60 text-[#ece6f6] font-display font-bold text-lg [@media(max-height:500px)]:text-sm tracking-[0.14em] px-5 py-3 [@media(max-height:500px)]:px-3.5 [@media(max-height:500px)]:py-1.5 cursor-pointer"
          >
            SETTINGS & CONTROLS
          </button>

          <button
            type="button"
            data-lan-entry="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenLan();
            }}
            className="cel-btn cut-corner-sm group relative flex items-center gap-2.5 border border-[#38bdf8]/55 bg-[#071422]/92 hover:bg-[#0b2236] px-4 py-3 [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 text-[#c7f0ff] hover:text-white cursor-pointer shadow-[0_0_24px_rgba(56,189,248,0.18)]"
          >
            <Wifi className="w-5 h-5 text-[#38bdf8]" aria-hidden="true" />
            <span className="text-left leading-tight">
              <span className="block font-display font-extrabold italic text-lg [@media(max-height:500px)]:text-sm tracking-[0.14em]">
                LAN MULTIPLAYER
              </span>
              <span className="block font-mono-hud text-[8px] tracking-[0.16em] text-[#9fd8ff] uppercase">
                PVP · PHONE CROSSPLAY
              </span>
            </span>
          </button>

          <button
            type="button"
            data-quit-game="true"
            data-ui-interactive="true"
            aria-label="Quit The Celestial Cel"
            title="Quit the game"
            onClick={(e) => {
              e.currentTarget.blur();
              onQuit();
            }}
            className="cel-btn cut-corner-sm group relative flex items-center gap-3 border border-[#ff5c7c]/60 bg-[#160a16]/92 hover:bg-[#2a0b18] px-4 py-2.5 [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 text-[#ffb3c1] hover:text-white cursor-pointer shadow-[0_0_24px_rgba(255,36,76,0.16)]"
          >
            <svg viewBox="0 0 64 64" className="w-10 h-10 [@media(max-height:500px)]:w-7 [@media(max-height:500px)]:h-7" fill="none" aria-hidden="true">
              <circle cx="32" cy="32" r="24" stroke="currentColor" strokeWidth="2.4" strokeOpacity="0.38" />
              <path d="M32 12 V31" stroke="#ff5c7c" strokeWidth="5.4" strokeLinecap="round" />
              <path d="M21 19.5 A17 17 0 1 0 43 19.5" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
            </svg>
            <span className="text-left leading-tight">
              <span className="block font-display font-extrabold italic text-xl [@media(max-height:500px)]:text-base tracking-[0.16em]">
                QUIT
              </span>
              <span className="block font-mono-hud text-[8.5px] tracking-[0.16em] text-[#c9a6b3] uppercase">
                CLOSE THE GAME
              </span>
            </span>
          </button>
        </div>

        <div className="mb-4 [@media(max-height:500px)]:mb-1.5">
          <PWAInstallButton />
        </div>

        {/* Main Menu Quick Config Stack: Skyline + Quality + Difficulty */}
        <div className="flex flex-col gap-2 [@media(max-height:500px)]:gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-hud text-[10px] [@media(max-height:500px)]:text-[9px] tracking-[0.2em] text-[#a79bb8] uppercase w-[74px] [@media(max-height:500px)]:w-[62px]">
              SKYLINE
            </span>
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSetAtmosphere(p.id);
                }}
                className={`cel-btn cut-corner-sm px-3 py-1 [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-0.5 text-[11px] [@media(max-height:500px)]:text-[10px] font-mono-hud uppercase tracking-wider cursor-pointer ${
                  atmosphere === p.id
                    ? 'bg-[#a855f7] text-white font-bold'
                    : 'villain-panel text-[#c7bed8] hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-hud text-[10px] [@media(max-height:500px)]:text-[9px] tracking-[0.2em] text-[#a79bb8] uppercase w-[74px] [@media(max-height:500px)]:w-[62px]">
              QUALITY
            </span>
            {qualityPresets.map((q) => (
              <button
                key={q.id}
                type="button"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSetQuality(q.id);
                }}
                className={`cel-btn cut-corner-sm px-3 py-1 [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-0.5 text-[11px] [@media(max-height:500px)]:text-[10px] font-mono-hud uppercase tracking-wider cursor-pointer ${
                  quality === q.id
                    ? 'bg-[#38bdf8] text-[#07060d] font-bold'
                    : 'villain-panel text-[#c7bed8] hover:text-white'
                }`}
              >
                {q.label}
              </button>
            ))}
            {quality === 'custom' && (
              <button
                type="button"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenControls();
                }}
                className="cel-btn cut-corner-sm px-3 py-1 [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-0.5 text-[11px] [@media(max-height:500px)]:text-[10px] font-mono-hud uppercase tracking-wider cursor-pointer bg-[#f59e0b] text-[#07060d] font-bold"
              >
                CUSTOM
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-hud text-[10px] [@media(max-height:500px)]:text-[9px] tracking-[0.2em] text-[#a79bb8] uppercase w-[74px] [@media(max-height:500px)]:w-[62px]">
              MODE
            </span>
            <button
              type="button"
              data-ui-interactive="true"
              onClick={(e) => {
                e.currentTarget.blur();
                onSetDifficulty('normal');
              }}
              className={`cel-btn cut-corner-sm px-3 py-1 [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-0.5 text-[11px] [@media(max-height:500px)]:text-[10px] font-mono-hud uppercase tracking-wider cursor-pointer ${
                difficulty === 'normal'
                  ? 'bg-[#a855f7] text-white font-bold'
                  : 'villain-panel text-[#c7bed8] hover:text-white'
              }`}
            >
              NORMAL
            </button>
            <button
              type="button"
              data-ui-interactive="true"
              onClick={(e) => {
                e.currentTarget.blur();
                onSetDifficulty('insane');
              }}
              className={`cel-btn cut-corner-sm px-3 py-1 [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-0.5 text-[11px] [@media(max-height:500px)]:text-[10px] font-mono-hud uppercase tracking-wider cursor-pointer ${
                difficulty === 'insane'
                  ? 'bg-[#ff244c] text-white font-bold shadow-[0_0_14px_rgba(255,36,76,0.45)]'
                  : 'villain-panel text-[#fda4af] hover:text-white'
              }`}
            >
              INSANE · 1.75X
            </button>
          </div>
        </div>
      </div>

      {/* Single flat borderless inline control hint line reflecting LIVE rebound keys */}
      <div className="relative z-10 mt-2 [@media(max-height:500px)]:mt-1 font-mono-hud text-[11px] [@media(max-height:500px)]:text-[9.5px] leading-snug tracking-[0.12em] text-[#cfc5e3]/90 uppercase hud-stroke">
        {moveKeys} Move · Hold {jumpKey} Super-Jump · Hold {laserKey} Laser · Hold {superLaserKey} Hyper-Beam · {flightKey} Flight · RMB Swing ·{' '}
        {mobileInputActive ? 'ACT Button' : interactKey} Interact/Hijack
      </div>
    </div>
  );
};

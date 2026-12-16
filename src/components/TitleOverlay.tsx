import React, { useState } from 'react';
import { Wifi } from 'lucide-react';
import {
  AtmospherePreset,
  DifficultyMode,
  KeyBindings,
  QualityPreset,
} from '../game/types';
import { formatKeybindLabel } from '../game/worldMath';
import { SaveSlotId, SaveSlotMeta } from '../game/saveSlots';
import { SaveSlotCard } from './SaveSlotCards';
import { PWAInstallButton } from './PWAInstallBanner';

interface TitleOverlayProps {
  atmosphere: AtmospherePreset;
  quality: QualityPreset;
  difficulty: DifficultyMode;
  keybinds: KeyBindings;
  mobileInputActive?: boolean;
  /** Chronicle metadata for the 3 save slots (empty slots included). */
  saveSlots?: SaveSlotMeta[];
  onLoadSlot?: (id: SaveSlotId) => void;
  onNewSlot?: (id: SaveSlotId) => void;
  onDeleteSlot?: (id: SaveSlotId) => void;
  onStart: () => void;
  onSetAtmosphere: (preset: AtmospherePreset) => void;
  onSetQuality: (quality: QualityPreset) => void;
  onSetDifficulty: (difficulty: DifficultyMode) => void;
  onOpenControls: () => void;
  onOpenMultiplayer: () => void;
  /** Opens the standalone isometric snow-plow diorama (lazy-mounted). */
  onOpenSnowDiorama: () => void;
  onQuit: () => void;
  /** Opens the snap-fingers Restart Universe cutscene. */
  onRestartUniverse: () => void;
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  keybinds,
  mobileInputActive = false,
  saveSlots = [],
  onLoadSlot,
  onNewSlot,
  onDeleteSlot,
  onStart,
  onOpenControls,
  onOpenMultiplayer,
  onOpenSnowDiorama,
  onQuit,
  onRestartUniverse,
}) => {
  const [restartArmed, setRestartArmed] = useState(false);
  const [savePanelOpen, setSavePanelOpen] = useState(false);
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
            data-multiplayer-entry="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenMultiplayer();
            }}
            className="cel-btn cut-corner-sm group relative flex items-center gap-2.5 border border-[#38bdf8]/55 bg-[#071422]/92 hover:bg-[#0b2236] px-4 py-3 [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 text-[#c7f0ff] hover:text-white cursor-pointer shadow-[0_0_24px_rgba(56,189,248,0.18)]"
          >
            <Wifi className="w-5 h-5 text-[#38bdf8]" aria-hidden="true" />
            <span className="text-left leading-tight">
              <span className="block font-display font-extrabold italic text-lg [@media(max-height:500px)]:text-sm tracking-[0.14em]">
                MULTIPLAYER
              </span>
              <span className="block font-mono-hud text-[8px] tracking-[0.16em] text-[#9fd8ff] uppercase">
                LAN · ONLINE · PVP
              </span>
            </span>
          </button>

          <button
            type="button"
            data-open-save-slots="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              setSavePanelOpen(true);
            }}
            className="cel-btn cut-corner-sm group relative flex items-center gap-2.5 border border-[#7dd3fc]/55 bg-[#071422]/92 hover:bg-[#0b2236] px-4 py-2.5 [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 text-[#c7f0ff] hover:text-white cursor-pointer shadow-[0_0_24px_rgba(56,189,248,0.18)]"
          >
            <svg viewBox="0 0 64 64" className="w-8 h-8 [@media(max-height:500px)]:w-6 [@media(max-height:500px)]:h-6" fill="none" aria-hidden="true">
              <rect x="10" y="12" width="44" height="40" rx="4" stroke="currentColor" strokeWidth="2.4" strokeOpacity="0.55" />
              <path d="M20 12 V28 H44 V12" stroke="#7dd3fc" strokeWidth="3" />
              <path d="M20 44 H44" stroke="currentColor" strokeWidth="2.4" strokeOpacity="0.6" />
              <circle cx="24" cy="36" r="2.4" fill="#7dd3fc" />
            </svg>
            <span className="text-left leading-tight">
              <span className="block font-display font-extrabold italic text-lg [@media(max-height:500px)]:text-sm tracking-[0.14em] uppercase">
                SAVE SLOTS
              </span>
              <span className="block font-mono-hud text-[8px] tracking-[0.16em] text-[#9fd8ff] uppercase">
                3 CHRONICLES · AUTOSAVE
              </span>
            </span>
          </button>

          <button
            type="button"
            data-snowplow-entry="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenSnowDiorama();
            }}
            className="cel-btn cut-corner-sm group relative flex items-center gap-2.5 border border-[#93c5fd]/55 bg-[#081426]/92 hover:bg-[#0d2038] px-4 py-2.5 [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 text-[#dbeeff] hover:text-white cursor-pointer shadow-[0_0_24px_rgba(147,197,253,0.18)]"
          >
            <svg viewBox="0 0 64 64" className="w-8 h-8 [@media(max-height:500px)]:w-6 [@media(max-height:500px)]:h-6 text-[#93c5fd]" fill="none" aria-hidden="true">
              <g stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M32 7v50M10.4 19.5l43.2 25M53.6 19.5l-43.2 25" />
                <path d="M25 10.5 32 17l7-6.5M25 53.5 32 47l7 6.5" strokeWidth="1.9" />
              </g>
              <circle cx="32" cy="32" r="4.4" fill="#e0f2fe" />
            </svg>
            <span className="text-left leading-tight">
              <span className="block font-display font-extrabold italic text-base [@media(max-height:500px)]:text-sm tracking-[0.13em]">
                SNOWPLOW DIORAMA
              </span>
              <span className="block font-mono-hud text-[8px] tracking-[0.16em] text-[#9fd8ff] uppercase">
                COZY ISLAND · TANK STEER
              </span>
            </span>
          </button>

          <button
            type="button"
            data-restart-universe-entry="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              if (restartArmed) {
                setRestartArmed(false);
                onRestartUniverse();
                return;
              }
              setRestartArmed(true);
              window.setTimeout(() => setRestartArmed(false), 4200);
            }}
            className={`cel-btn cut-corner-sm group relative flex items-center gap-2.5 border px-4 py-2.5 [@media(max-height:500px)]:px-3 [@media(max-height:500px)]:py-1.5 cursor-pointer transition-colors ${
              restartArmed
                ? 'border-[#ff244c] bg-[#3a0710] text-white shadow-[0_0_28px_rgba(255,36,76,0.5)]'
                : 'border-[#fde68a]/45 bg-[#170f06]/92 hover:bg-[#2a1b08] text-[#fef3c7]'
            }`}
          >
            <svg viewBox="0 0 64 64" className="w-9 h-9 [@media(max-height:500px)]:w-6 [@media(max-height:500px)]:h-6" fill="none" aria-hidden="true">
              <circle cx="32" cy="32" r="22" stroke="currentColor" strokeWidth="2.2" strokeOpacity="0.45" />
              <path d="M32 10 A22 22 0 1 1 12 22" stroke="#fde68a" strokeWidth="4.2" strokeLinecap="round" />
              <path d="M12 12 V24 H24" stroke="#fde68a" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-left leading-tight">
              <span className="block font-display font-extrabold italic text-base [@media(max-height:500px)]:text-sm tracking-[0.13em] uppercase">
                {restartArmed ? 'CONFIRM ERASURE' : 'RESTART UNIVERSE'}
              </span>
              <span className="block font-mono-hud text-[8px] tracking-[0.16em] text-[#fde68a]/80 uppercase">
                {restartArmed ? 'TAP AGAIN · CONTROLS KEPT' : 'NEW GAME · CONTROLS KEPT'}
              </span>
            </span>
          </button>

        </div>

        <div className="mb-4 [@media(max-height:500px)]:mb-1.5">
          <PWAInstallButton />
        </div>

        {/* Save Slots modal (opened by the SAVE SLOTS button) */}
      {savePanelOpen && (
        <div
          data-save-slots="title"
          data-save-slots-panel="true"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#04020a]/85 backdrop-blur-sm p-4"
          onClick={() => setSavePanelOpen(false)}
        >
          <div
            className="w-full max-w-3xl villain-panel cut-corner p-4 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <div className="font-display font-extrabold italic text-xl sm:text-2xl tracking-[0.16em] text-white uppercase">
                  SAVE SLOTS
                </div>
                <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#7dd3fc] uppercase">
                  3 CHRONICLES · AUTOSAVE TARGET · LOAD REBUILDS THE WORLD
                </div>
              </div>
              <button
                type="button"
                data-close-save-slots="true"
                data-ui-interactive="true"
                onClick={() => setSavePanelOpen(false)}
                className="cel-btn cut-corner-sm border border-white/20 bg-[#120a1e] hover:bg-[#231438] px-3 py-1.5 font-mono-hud text-[10px] tracking-[0.16em] text-white uppercase cursor-pointer"
              >
                CLOSE
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {saveSlots.map((meta) => (
                <SaveSlotCard
                  key={meta.id}
                  meta={meta}
                  onLoadSlot={(id) => onLoadSlot?.(id)}
                  onNewSlot={(id) => onNewSlot?.(id)}
                  onDeleteSlot={(id) => onDeleteSlot?.(id)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Single flat borderless inline control hint line reflecting LIVE rebound keys */}
      <div className="relative z-10 mt-2 [@media(max-height:500px)]:mt-1 font-mono-hud text-[11px] [@media(max-height:500px)]:text-[9.5px] leading-snug tracking-[0.12em] text-[#cfc5e3]/90 uppercase hud-stroke">
        {moveKeys} Move · Hold {jumpKey} Super-Jump · Hold {laserKey} Laser · Hold {superLaserKey} Hyper-Beam · {flightKey} Flight · RMB Swing ·{' '}
        {mobileInputActive ? 'ACT Button' : interactKey} Interact/Hijack
      </div>

      {/* Bottom-right circular quit: icon-only, expands to QUIT on hover. */}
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
        className="group fixed bottom-5 right-5 z-[70] flex h-14 w-14 items-center justify-center overflow-hidden rounded-full border border-[#ff5c7c]/55 bg-[#160a16]/92 text-[#ffb3c1] cursor-pointer transition-all duration-300 hover:w-40 hover:border-[#ff244c] hover:bg-[#2a0b18] hover:text-white hover:shadow-[0_0_34px_rgba(255,36,76,0.65)]"
      >
        <svg viewBox="0 0 64 64" className="h-7 w-7 shrink-0" fill="none" aria-hidden="true">
          <circle cx="32" cy="32" r="24" stroke="currentColor" strokeWidth="2.4" strokeOpacity="0.38" />
          <path d="M32 12 V31" stroke="#ff5c7c" strokeWidth="5.4" strokeLinecap="round" />
          <path d="M21 19.5 A17 17 0 1 0 43 19.5" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
        <span className="ml-0 max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-300 group-hover:ml-2 group-hover:max-w-[80px] group-hover:opacity-100 font-display font-extrabold italic text-lg tracking-[0.14em]">
          QUIT
        </span>
      </button>
      </div>
    </div>
  );
};

import React from 'react';
import { AtmospherePreset } from '../game/types';

interface TitleOverlayProps {
  atmosphere: AtmospherePreset;
  bestScore: number;
  onStart: () => void;
  onSetAtmosphere: (preset: AtmospherePreset) => void;
  onOpenControls: () => void;
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  atmosphere,
  bestScore,
  onStart,
  onSetAtmosphere,
  onOpenControls,
}) => {
  const presets: Array<{ id: AtmospherePreset; label: string }> = [
    { id: 'dusk', label: 'Dusk' },
    { id: 'night_rain', label: 'Rain Night' },
    { id: 'day', label: 'Daylight' },
  ];

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-8 md:p-12">
      {/* Subtle left-side dark scrim for guaranteed typography contrast without blocking right-side hero showcase */}
      <div
        className="fixed inset-y-0 left-0 w-full md:w-[52%] pointer-events-none"
        style={{
          background:
            'linear-gradient(90deg, rgba(7,6,13,0.92) 0%, rgba(7,6,13,0.68) 62%, rgba(7,6,13,0) 100%)',
        }}
      />

      {/* Top empty spacer to keep vertical balance */}
      <div className="relative z-10 flex items-center justify-between">
        {bestScore > 0 ? (
          <div className="font-mono-hud text-xs tracking-[0.2em] text-[#c4b5fd] uppercase hud-stroke">
            BEST REIGN · {bestScore.toLocaleString()}
          </div>
        ) : (
          <div />
        )}
      </div>

      {/* Main Left-Third Asymmetric Title Emblem & Primary CTA */}
      <div className="relative z-10 max-w-lg my-auto pointer-events-auto">
        {/* Custom Inline SVG Villain Crest & Display Title Lockup */}
        <svg
          viewBox="0 0 460 154"
          className="w-full max-w-[440px] h-auto mb-6 overflow-visible"
          role="img"
          aria-label="The Amazing Cel: Apex Villain"
        >
          {/* Angular Obsidian-Crimson Crown Crest */}
          <g transform="translate(4, 8)">
            <path
              d="M0 32 L16 6 L28 24 L42 0 L56 24 L68 6 L84 32 L74 44 L42 54 L10 44 Z"
              fill="#171026"
              stroke="#ff2b57"
              strokeWidth="2.4"
            />
            <polygon points="42,14 52,32 42,44 32,32" fill="#ff2b57" />
            <line x1="98" y1="28" x2="430" y2="28" stroke="#ff2b57" strokeWidth="1.5" strokeOpacity="0.65" />
            <text
              x="102"
              y="20"
              fill="#e9d5ff"
              fontFamily="'JetBrains Mono', monospace"
              fontSize="12"
              fontWeight="700"
              letterSpacing="4.5"
            >
              APEX VILLAIN SANDBOX
            </text>
          </g>

          {/* Hero Wordmark */}
          <text
            x="2"
            y="108"
            fill="#ffffff"
            fontFamily="'Barlow Condensed', sans-serif"
            fontWeight="800"
            fontStyle="italic"
            fontSize="66"
            letterSpacing="2"
            stroke="#090612"
            strokeWidth="6"
            paintOrder="stroke fill"
          >
            THE AMAZING CEL
          </text>

          {/* Accent Underscore + Subtitle */}
          <rect x="4" y="122" width="118" height="5" fill="#ff2b57" />
          <text
            x="134"
            y="130"
            fill="#ff5c7c"
            fontFamily="'Barlow Condensed', sans-serif"
            fontWeight="700"
            fontSize="22"
            letterSpacing="4"
          >
            REIGN OF TERROR · 4 DISTRICTS
          </text>
        </svg>

        {/* Primary Action Row (<= 3 clean actions) */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <button
            type="button"
            data-start="true"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="cut-corner bg-[#ff244c] hover:bg-[#ff3d61] active:scale-[0.98] text-white font-display font-extrabold italic text-2xl tracking-[0.14em] px-9 py-3.5 transition-colors cursor-pointer shadow-[0_0_28px_rgba(255,36,76,0.45)]"
          >
            ENTER CITY
          </button>

          <button
            type="button"
            data-ui-interactive="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenControls();
            }}
            className="cut-corner-sm villain-panel hover:border-[#c084fc]/60 text-[#ece6f6] font-display font-bold text-lg tracking-[0.14em] px-5 py-3.5 transition-colors cursor-pointer"
          >
            CONTROLS
          </button>
        </div>

        {/* Clean Atmosphere Toggle Row */}
        <div className="flex items-center gap-2">
          <span className="font-mono-hud text-[11px] tracking-[0.2em] text-[#a79bb8] uppercase mr-2">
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
              className={`cut-corner-sm px-3.5 py-1.5 text-xs font-mono-hud uppercase tracking-wider cursor-pointer transition-colors ${
                atmosphere === p.id
                  ? 'bg-[#a855f7] text-white font-bold'
                  : 'villain-panel text-[#c7bed8] hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Single flat borderless inline control hint line along bottom safe margin */}
      <div className="relative z-10 font-mono-hud text-[11px] tracking-[0.14em] text-[#cfc5e3]/90 uppercase hud-stroke">
        WASD Move · Hold E Laser Eyes · R / 2xSpace Flight · Shift Boost/Glide · RMB Swing/Parry · 1-3 Bio-Powers · G Hijack · Esc Pause
      </div>
    </div>
  );
};

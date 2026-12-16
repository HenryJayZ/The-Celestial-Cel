import React, { useEffect, useRef, useState } from 'react';
import type { SnowDioramaAPI, SnowDioramaStats } from '../engine/snowDiorama/snowDiorama';

interface SnowDioramaOverlayProps {
  open: boolean;
  onClose: () => void;
}

const INITIAL_STATS: SnowDioramaStats = {
  ready: false,
  clearPct: 0,
  warmthPct: 30,
  drawCalls: 0,
  fps: 60,
};

const SnowflakeMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M12 2.6v18.8M3.86 7.3l16.28 9.4M20.14 7.3L3.86 16.7" />
      <path d="M9.5 4.2 12 6.7l2.5-2.5M9.5 19.8 12 17.3l2.5 2.5" strokeWidth="1.3" />
    </g>
  </svg>
);

/**
 * Lazily mounts the isometric snow-plow diorama. The heavy Three.js world only
 * exists while this overlay is open; closing it disposes every GPU resource
 * and restores the untouched open-world engine underneath.
 */
export const SnowDioramaOverlay: React.FC<SnowDioramaOverlayProps> = ({ open, onClose }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<SnowDioramaAPI | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [stats, setStats] = useState<SnowDioramaStats>(INITIAL_STATS);
  const [failed, setFailed] = useState(false);
  const touchRef = useRef({ forward: 0, steer: 0 });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let api: SnowDioramaAPI | null = null;
    setStats(INITIAL_STATS);
    setFailed(false);

    const boot = async (): Promise<void> => {
      try {
        const mod = await import('../engine/snowDiorama/snowDiorama');
        if (cancelled || !hostRef.current) return;
        api = mod.createSnowDiorama(hostRef.current, (snapshot) => {
          if (!cancelled) setStats(snapshot);
        });
        apiRef.current = api;
        if (cancelled) {
          api.dispose();
          apiRef.current = null;
        }
      } catch (error) {
        console.error('[snowplow] diorama failed to mount', error);
        if (!cancelled) setFailed(true);
      }
    };
    void boot();

    const onKey = (event: KeyboardEvent): void => {
      if (event.code !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey, true);
      api?.dispose();
      apiRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  const applyTouch = (forward: number, steer: number): void => {
    touchRef.current.forward = forward;
    touchRef.current.steer = steer;
    apiRef.current?.setTouchInput(forward, steer, false);
  };

  const clearPct = Math.max(0, Math.min(100, stats.clearPct * 100));
  const warmthPct = Math.max(0, Math.min(100, stats.warmthPct * 100));
  const nextLine =
    clearPct < 12
      ? 'BOATS STIR AT 12% · LIGHTHOUSE AT 20%'
      : clearPct < 20
        ? 'LIGHTHOUSE BEAM WAKES AT 20%'
        : clearPct < 32
          ? 'CABLE CAR WAKES AT 32%'
          : clearPct < 60
            ? 'HEARTH FULL GLOW AT 60%'
            : 'THE WHOLE VALLEY IS ALIGHT ✨';

  return (
    <div
      data-snowplow-overlay="true"
      data-snowplow-ready={stats.ready ? 'true' : 'false'}
      data-snowplow-clear={clearPct.toFixed(1)}
      data-snowplow-warmth={warmthPct.toFixed(1)}
      data-snowplow-drawcalls={stats.drawCalls}
      data-snowplow-fps={Math.round(stats.fps)}
      className="fixed inset-0 z-[95] overflow-hidden bg-[#04070f] text-[#eaf3ff]"
    >
      <div ref={hostRef} className="absolute inset-0" />

      {/* Cinematic vignette + cool top falloff (pure CSS gradients, no backdrop-filter). */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 46%, rgba(3,7,16,0) 40%, rgba(3,7,16,0.42) 76%, rgba(2,4,10,0.86) 100%)',
        }}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-[#03060d]/80 via-[#03060d]/30 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#03060d]/75 to-transparent" />

      {/* Top-left diorama panel */}
      {stats.ready && (
        <div className="pointer-events-none absolute left-3 top-3 w-[min(93vw,344px)] sm:left-6 sm:top-6">
          <div
            className="villain-panel cut-corner p-3.5 sm:p-4"
            style={{
              background: 'linear-gradient(158deg, rgba(10,18,34,0.94), rgba(5,9,20,0.9))',
              border: '1px solid rgba(147,197,253,0.28)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#93c5fd]/40 bg-[#0b1a30] text-[#bfe1ff] shadow-[0_0_18px_rgba(147,197,253,0.25)]">
                <SnowflakeMark className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="font-display text-xl font-extrabold italic leading-none tracking-[0.13em] text-white sm:text-2xl">
                  SNOWPLOW DIORAMA
                </div>
                <div className="mt-1 font-mono-hud text-[8.5px] uppercase tracking-[0.2em] text-[#9dc4e8]">
                  COZY MOUNTAIN TOWN · MINIATURE ISLAND
                </div>
              </div>
            </div>

            <div className="mt-3.5 flex flex-col gap-2.5">
              <div>
                <div className="mb-1 flex items-baseline justify-between font-mono-hud text-[10px] tracking-[0.16em] text-[#cfe4f8]">
                  <span>TOWN CLEARED</span>
                  <span data-snowplow-clear-value className="text-[#eaf6ff]">
                    {Math.round(clearPct)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${clearPct}%`,
                      background: 'linear-gradient(90deg, #7dd3fc, #e0f2fe)',
                      boxShadow: '0 0 10px rgba(125,211,252,0.6)',
                    }}
                  />
                </div>
              </div>
              <div>
                <div className="mb-1 flex items-baseline justify-between font-mono-hud text-[10px] tracking-[0.16em] text-[#f5d9bd]">
                  <span>HEARTH WARMTH</span>
                  <span data-snowplow-warmth-value className="text-[#ffe7c9]">
                    {Math.round(warmthPct)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${warmthPct}%`,
                      background: 'linear-gradient(90deg, #f59e0b, #ffd7a1)',
                      boxShadow: '0 0 10px rgba(255,180,105,0.6)',
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-1 border-t border-white/10 pt-2 font-mono-hud text-[8.5px] uppercase tracking-[0.16em] text-[#8fb3d4]">
              <span data-snowplow-next className="leading-relaxed">{nextLine}</span>
              <span className="text-[#c6ddf2]">
                {stats.drawCalls} DRAW · {Math.round(stats.fps)} FPS · SEEDED 0216
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Top-right actions */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-2 sm:right-6 sm:top-6">
        <button
          type="button"
          data-snowplow-reset="true"
          data-ui-interactive="true"
          onClick={(e) => {
            e.currentTarget.blur();
            apiRef.current?.resetCamera();
          }}
          className="cel-btn cut-corner-sm border border-[#93c5fd]/45 bg-[#081426]/92 px-3 py-2 font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#dbeeff] hover:border-[#bfe3ff] hover:bg-[#0d2038] cursor-pointer"
        >
          RESET CAMERA · R
        </button>
        <button
          type="button"
          data-snowplow-close="true"
          data-ui-interactive="true"
          aria-label="Close snowplow diorama"
          onClick={(e) => {
            e.currentTarget.blur();
            onClose();
          }}
          className="cel-btn cut-corner-sm border border-[#fca5a5]/45 bg-[#1a0b12]/92 px-3 py-2 font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#ffd8d8] hover:border-[#fca5a5] hover:bg-[#2a1018] cursor-pointer"
        >
          CLOSE · ESC
        </button>
      </div>

      {/* Bottom-left control legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 max-w-[min(94vw,560px)] sm:bottom-6 sm:left-6">
        <div className="flex flex-wrap gap-1.5 font-mono-hud text-[8.5px] uppercase tracking-[0.14em] text-[#c8ddf0]">
          {[
            'W / S · THROTTLE',
            'A / D · TANK STEER',
            'SPACE · BRAKE',
            'DRAG · ORBIT',
            'WHEEL · ZOOM',
            'C · CAMERA STEP',
            'R · RESET',
          ].map((chip) => (
            <span
              key={chip}
              className="rounded-sm border border-[#93c5fd]/20 bg-[#07101f]/80 px-1.5 py-1 hud-stroke"
            >
              {chip}
            </span>
          ))}
        </div>
        <div className="mt-1.5 font-mono-hud text-[8px] uppercase tracking-[0.18em] text-[#7fa2c2]">
          SHIFT · BOOST THROTTLE · THE TOWN WAKES AS YOU CLEAR
        </div>
      </div>

      {/* Touch drive pad (phones/tablets only) */}
      <div className="absolute bottom-24 right-4 z-10 grid grid-cols-3 gap-1.5 sm:hidden">
        <span />
        <button
          type="button"
          aria-label="Drive forward"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[#93c5fd]/55 bg-[#0a1728]/92 text-[11px] text-[#dff1ff] shadow-[0_8px_20px_rgba(0,0,0,0.45)] touch-none select-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            applyTouch(1, touchRef.current.steer);
          }}
          onPointerUp={() => applyTouch(0, touchRef.current.steer)}
          onPointerCancel={() => applyTouch(0, touchRef.current.steer)}
        >
          ▲
        </button>
        <span />
        <button
          type="button"
          aria-label="Steer left"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[#93c5fd]/55 bg-[#0a1728]/92 text-[13px] text-[#dff1ff] shadow-[0_8px_20px_rgba(0,0,0,0.45)] touch-none select-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            applyTouch(touchRef.current.forward, -1);
          }}
          onPointerUp={() => applyTouch(touchRef.current.forward, 0)}
          onPointerCancel={() => applyTouch(touchRef.current.forward, 0)}
        >
          ◀
        </button>
        <button
          type="button"
          aria-label="Brake"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[#fca5a5]/45 bg-[#1a0b12]/92 text-[8px] font-mono-hud tracking-[0.08em] text-[#ffd8d8] shadow-[0_8px_20px_rgba(0,0,0,0.45)] touch-none select-none"
          onPointerDown={() => apiRef.current?.setTouchInput(touchRef.current.forward, touchRef.current.steer, true)}
          onPointerUp={() => apiRef.current?.setTouchInput(touchRef.current.forward, touchRef.current.steer, false)}
          onPointerCancel={() => apiRef.current?.setTouchInput(touchRef.current.forward, touchRef.current.steer, false)}
        >
          BRAKE
        </button>
        <button
          type="button"
          aria-label="Steer right"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[#93c5fd]/55 bg-[#0a1728]/92 text-[13px] text-[#dff1ff] shadow-[0_8px_20px_rgba(0,0,0,0.45)] touch-none select-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            applyTouch(touchRef.current.forward, 1);
          }}
          onPointerUp={() => applyTouch(touchRef.current.forward, 0)}
          onPointerCancel={() => applyTouch(touchRef.current.forward, 0)}
        >
          ▶
        </button>
        <span />
        <button
          type="button"
          aria-label="Reverse"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[#93c5fd]/55 bg-[#0a1728]/92 text-[11px] text-[#dff1ff] shadow-[0_8px_20px_rgba(0,0,0,0.45)] touch-none select-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            applyTouch(-1, touchRef.current.steer);
          }}
          onPointerUp={() => applyTouch(0, touchRef.current.steer)}
          onPointerCancel={() => applyTouch(0, touchRef.current.steer)}
        >
          ▼
        </button>
        <span />
      </div>

      {/* Boot veil */}
      {!stats.ready && !failed && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#04070f]/72">
          <span className="text-[#bfe1ff]">
            <SnowflakeMark className="h-12 w-12 animate-[spin_7s_linear_infinite]" />
          </span>
          <div className="font-display text-xl font-bold italic tracking-[0.22em] text-white">
            KINDLING THE HEARTH…
          </div>
          <div className="font-mono-hud text-[9px] uppercase tracking-[0.24em] text-[#8fb3d4]">
            SETTING THE MINIATURE TABLE
          </div>
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[#04070f]/88 p-6 text-center">
          <div className="font-display text-2xl font-extrabold italic tracking-[0.16em] text-[#ffd7d7]">
            THE DIORAMA COULD NOT WAKE
          </div>
          <div className="max-w-md font-mono-hud text-[10px] leading-relaxed tracking-[0.12em] text-[#a8c4dd]">
            WebGL is unavailable in this browser session. Close this window and try again — the open world
            is untouched.
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cel-btn cut-corner bg-[#1a334f] px-5 py-2 font-display text-lg font-bold tracking-[0.14em] text-white cursor-pointer"
          >
            CLOSE
          </button>
        </div>
      )}
    </div>
  );
};

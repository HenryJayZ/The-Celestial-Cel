import React, { useEffect, useRef, useState } from 'react';

const LOADING_MESSAGES = [
  'FORGING HORIZON CITY…',
  'IGNITING THE SUN…',
  'CALIBRATING EVENT HORIZONS…',
  'BENDING SPACETIME…',
  'RAISING THE FIVE DISTRICTS…',
  'AWAKENING CEL…',
];

const GLYPHS = ['◆', '✧', '⌁', '⋆', '◇', '⟡', '✦', '⬡', '✶', '⌬', '☉', '⟁'];

// Deterministic decorative particle field — no Math.random, no re-render churn.
const PARTICLES = Array.from({ length: 22 }, (_, i) => ({
  left: (i * 37 + 11) % 97,
  top: (i * 53 + 7) % 92,
  delay: ((i * 7) % 90) / 10,
  duration: 4.5 + ((i * 13) % 55) / 10,
  size: 1 + ((i * 5) % 3) * 0.75,
  opacity: 0.18 + ((i * 11) % 5) * 0.1,
}));

interface BootLoaderProps {
  /** True once the engine has produced its first HUD snapshot (title screen). */
  ready: boolean;
  /** Called after the fade-out completes so the parent can unmount the loader. */
  onDismiss: () => void;
}

/**
 * Cinematic boot visualization shown while the WebGL engine is being built.
 * Replaces the old black frame: animated wordmark, cycling cosmic boot messages,
 * a live progress readout, drifting star particles and the supplied cosmic GIF.
 */
export const BootLoader: React.FC<BootLoaderProps> = ({ ready, onDismiss }) => {
  const [progress, setProgress] = useState(3);
  const [messageIndex, setMessageIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const readyRef = useRef(ready);
  const dismissedRef = useRef(false);
  readyRef.current = ready;

  // Honour prefers-reduced-motion for both CSS and JS-driven pacing.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  // Smooth boot meter: eases toward the readiness ceiling, never resets.
  useEffect(() => {
    const id = window.setInterval(() => {
      setProgress((value) => {
        if (readyRef.current) return Math.min(100, value + 18);
        return Math.min(93, value + Math.max(0.4, (93 - value) * 0.085));
      });
    }, 110);
    return () => window.clearInterval(id);
  }, []);

  // Cycling cosmic diagnostics.
  useEffect(() => {
    if (reducedMotion) return;
    const id = window.setInterval(() => {
      setMessageIndex((index) => (index + 1) % LOADING_MESSAGES.length);
    }, 1500);
    return () => window.clearInterval(id);
  }, [reducedMotion]);

  // Complete + fade out the moment the first HUD snapshot lands.
  useEffect(() => {
    if (!ready || dismissedRef.current) return;
    dismissedRef.current = true;
    setProgress(100);
    const exitDelay = reducedMotion ? 0 : 420;
    const fadeDuration = reducedMotion ? 0 : 760;
    const leaveTimer = window.setTimeout(() => setLeaving(true), exitDelay);
    const dismissTimer = window.setTimeout(() => onDismiss(), exitDelay + fadeDuration);
    return () => {
      window.clearTimeout(leaveTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [ready, reducedMotion, onDismiss]);

  const percent = Math.floor(progress);

  return (
    <div
      className={`cel-boot${ready ? ' is-ready' : ''}${leaving ? ' is-leaving' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="Loading The Celestial Cel"
      data-boot-loader="true"
    >
      <div className="cel-boot__aurora" aria-hidden="true" />
      <div className="cel-boot__grid" aria-hidden="true" />
      <div className="cel-boot__vignette" aria-hidden="true" />

      <div className="cel-boot__stars" aria-hidden="true">
        {PARTICLES.map((particle, index) => (
          <span
            key={index}
            style={{
              left: `${particle.left}%`,
              top: `${particle.top}%`,
              width: `${particle.size}px`,
              height: `${particle.size}px`,
              opacity: particle.opacity,
              animationDelay: `${particle.delay}s`,
              animationDuration: `${particle.duration}s`,
            }}
          />
        ))}
      </div>

      <div className="cel-boot__scan" aria-hidden="true" />

      <div className="cel-boot__inner">
        <div className="cel-boot__visual">
          <div className="cel-boot__halo" aria-hidden="true" />
          {/* Static poster, not the 1.8 MB animated GIF: decoding dozens of
              GIF frames on the same main thread as the WebGL boot was the
              stutter. A cheap CSS drift keeps the cosmic feel. */}
          <img
            className="cel-boot__poster mix-blend-screen"
            src="./cosmic-loader-poster.webp"
            alt=""
            aria-hidden="true"
            draggable={false}
            loading="eager"
            decoding="async"
            fetchPriority="high"
          />
          <span className="cel-boot__corner cel-boot__corner--tl" aria-hidden="true" />
          <span className="cel-boot__corner cel-boot__corner--tr" aria-hidden="true" />
          <span className="cel-boot__corner cel-boot__corner--bl" aria-hidden="true" />
          <span className="cel-boot__corner cel-boot__corner--br" aria-hidden="true" />
          <span className="cel-boot__visual-tag" aria-hidden="true">
            LIVE ORBITAL FEED · CEL-09
          </span>
        </div>

        <div className="cel-boot__panel">
          <p className="cel-boot__eyebrow">
            <span className="cel-boot__dot" aria-hidden="true" />
            SYSTEM BOOT · REALITY ENGINE
          </p>

          <h1 className="cel-boot__title" data-text="THE CELESTIAL CEL">
            <span>THE CELESTIAL CEL</span>
          </h1>
          <p className="cel-boot__sub">HORIZON CITY · 5 DISTRICTS · DESTRUCTIBLE</p>

          <div
            className="cel-boot__meter"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Boot progress"
          >
            <span className="cel-boot__meter-track" aria-hidden="true" />
            <span className="cel-boot__meter-fill" style={{ width: `${progress}%` }} aria-hidden="true" />
            <span className="cel-boot__meter-head" style={{ left: `${progress}%` }} aria-hidden="true" />
          </div>

          <div className="cel-boot__readout">
            <span className="cel-boot__message">{LOADING_MESSAGES[messageIndex]}</span>
            <span className="cel-boot__percent">{String(percent).padStart(3, '0')}%</span>
          </div>

          <div className="cel-boot__glyphs" aria-hidden="true">
            {GLYPHS.map((glyph, index) => (
              <span key={glyph} style={{ animationDelay: `${index * 0.13}s` }}>
                {glyph}
              </span>
            ))}
          </div>

          <div className="cel-boot__ticker" aria-hidden="true">
            <span>ANCHORS {String(64 + Math.floor(progress * 0.36)).padStart(3, '0')}/100</span>
            <span>ENTROPY {progress < 60 ? 'STABLE' : 'RISING'}</span>
            <span>CACHE 0x{(0x2f + percent).toString(16).toUpperCase()}</span>
          </div>
        </div>
      </div>

      <p className="cel-boot__hint" aria-hidden="true">
        Do not close the window · Bending spacetime takes a moment
      </p>
    </div>
  );
};

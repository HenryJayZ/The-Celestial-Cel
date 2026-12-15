import React, { useEffect, useMemo, useRef, useState } from 'react';

interface RestartUniverseOverlayProps {
  /** Called once the white-out finishes (or the player skips). */
  onComplete: () => void;
}

/**
 * The "Restart Universe" cutscene.
 *
 * The Being of the End snaps its fingers and every piece of matter — stars,
 * planets, city lights, Cel herself — fades into white individually, then Cel
 * wakes on a clean Earth. Purely DOM/CSS so it runs on the title screen before
 * the WebGL engine has rebuilt its world.
 */
export const RestartUniverseOverlay: React.FC<RestartUniverseOverlayProps> = ({ onComplete }) => {
  const [progress, setProgress] = useState(0);
  const completedRef = useRef(false);
  const startedRef = useRef(performance.now());

  // Deterministic scatter so the same universe is unmade the same way.
  const motes = useMemo(
    () =>
      Array.from({ length: 96 }, (_, i) => {
        const seed = (i * 9301 + 49297) % 233280;
        const r = seed / 233280;
        return {
          left: `${4 + r * 92}%`,
          top: `${3 + (((i * 37) % 100) / 100) * 92}%`,
          size: 2 + (i % 5) * 1.7,
          delay: 0.7 + r * 4.4,
          hue: i % 7 === 0 ? '#fde68a' : i % 5 === 0 ? '#7dd3fc' : '#ffffff',
          drift: `${(r - 0.5) * 42}px`,
        };
      }),
    [],
  );

  useEffect(() => {
    const totalMs = 9200;
    const timer = window.setInterval(() => {
      const p = Math.min(1, (performance.now() - startedRef.current) / totalMs);
      setProgress(p);
      if (p >= 1 && !completedRef.current) {
        completedRef.current = true;
        window.clearInterval(timer);
        onComplete();
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [onComplete]);

  const finish = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    onComplete();
  };

  const snap = progress > 0.1;
  const whiteOut = Math.max(0, Math.min(1, (progress - 0.42) / 0.46));
  const caption =
    progress < 0.1
      ? 'THE END OF ALL THINGS'
      : progress < 0.26
        ? 'THE BEING OF THE END CLOSES ITS HAND'
        : progress < 0.44
          ? 'IT SNAPS — AND MATTER FORGETS ITSELF'
          : progress < 0.68
            ? 'EVERY STAR, EVERY WORLD, EVERY LIGHT FADES INTO WHITE'
            : progress < 0.86
              ? 'THE CELESTIAL CEL CLOSES HER EYES'
              : 'CEL WAKES ON A CLEAN EARTH';

  return (
    <div
      data-restart-universe="true"
      className="fixed inset-0 z-[120] overflow-hidden bg-[#030107]"
      style={{ cursor: 'pointer' }}
      onClick={finish}
    >
      {/* Distant universe dust. */}
      <div
        className="absolute inset-0 transition-opacity duration-700"
        style={{ opacity: snap ? 1 - whiteOut : 1 }}
      >
        {motes.map((m, i) => (
          <span
            key={i}
            className="absolute rounded-full"
            style={{
              left: m.left,
              top: m.top,
              width: m.size,
              height: m.size,
              background: m.hue,
              boxShadow: `0 0 ${m.size * 4}px ${m.hue}`,
              opacity: progress > m.delay / 9 ? 0 : 0.9,
              transform: `translate(${progress > m.delay / 9 ? m.drift : '0px'}, ${
                progress > m.delay / 9 ? '-' + m.drift : '0px'
              }) scale(${progress > m.delay / 9 ? 0.2 : 1})`,
              transition: 'opacity 900ms ease, transform 1100ms cubic-bezier(.2,.8,.2,1)',
            }}
          />
        ))}
      </div>

      {/* The Being's silhouette and snapping hand. */}
      <div
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{
          opacity: Math.max(0, 1 - (progress - 0.28) * 4.2),
          transform: `translate(-50%, -50%) scale(${1 + progress * 0.12})`,
        }}
      >
        <div className="relative h-[62vmin] w-[42vmin]">
          <div className="absolute left-1/2 top-0 h-[18vmin] w-[18vmin] -translate-x-1/2 rounded-full bg-[#0b0614] shadow-[0_0_70px_rgba(168,85,247,0.35)]" />
          <div className="absolute left-1/2 top-[14vmin] h-[34vmin] w-[30vmin] -translate-x-1/2 [clip-path:polygon(18%_0,82%_0,100%_100%,0_100%)] bg-[linear-gradient(180deg,#0b0614,#170a2a_55%,#05020a)]" />
          <div className="absolute left-1/2 top-[22vmin] h-[4vmin] w-[4vmin] -translate-x-1/2 rounded-full bg-[#fde68a] shadow-[0_0_38px_14px_rgba(253,230,138,0.75)]" style={{ opacity: 0.7 + Math.sin(progress * 18) * 0.3 }} />
          {/* Raised hand */}
          <div
            className="absolute right-[4vmin] top-[18vmin] h-[20vmin] w-[5vmin] origin-bottom rounded-full bg-[#0b0614]"
            style={{ transform: `rotate(${snap ? -38 : -12}deg)`, transition: 'transform 450ms cubic-bezier(.2,.9,.2,1)' }}
          />
          <div
            className="absolute right-[1vmin] top-[12vmin] h-[6vmin] w-[6vmin] rounded-full bg-[#0b0614]"
            style={{ transform: `scale(${snap ? 1.25 : 1})`, transition: 'transform 420ms ease' }}
          />
          {/* Snapped fingers flash */}
          {snap && progress < 0.3 && (
            <div className="absolute right-[-2vmin] top-[8vmin] h-[12vmin] w-[12vmin] rounded-full bg-white/90 blur-[6px]" style={{ opacity: 1 - (progress - 0.1) * 5 }} />
          )}
        </div>
      </div>

      {/* The matter-erasing wave. */}
      <div
        className="absolute left-1/2 top-1/2 rounded-full border border-white/80"
        style={{
          width: `${Math.min(160, progress * 260)}vmax`,
          height: `${Math.min(160, progress * 260)}vmax`,
          transform: 'translate(-50%, -50%)',
          opacity: Math.max(0, 0.8 - progress * 1.2),
          boxShadow: '0 0 80px rgba(255,255,255,0.6), inset 0 0 80px rgba(255,255,255,0.35)',
        }}
      />

      {/* Final white-out. */}
      <div
        className="pointer-events-none absolute inset-0 bg-white"
        style={{ opacity: whiteOut * whiteOut * (3 - 2 * whiteOut) }}
      />

      <div className="absolute inset-x-0 bottom-[8vh] flex flex-col items-center gap-3 px-6 text-center">
        <div
          className="font-display font-extrabold italic text-[13px] sm:text-lg tracking-[0.3em] uppercase"
          style={{ color: whiteOut > 0.55 ? '#1a1028' : '#f5e9ff', opacity: 0.55 + progress * 0.45 }}
        >
          {caption}
        </div>
        <div className="h-[2px] w-[min(64vw,520px)] overflow-hidden bg-white/15">
          <div className="h-full bg-[#fde68a]" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>

      <button
        type="button"
        data-restart-skip="true"
        onClick={(e) => {
          e.stopPropagation();
          finish();
        }}
        className="absolute right-4 top-4 border border-white/25 bg-black/40 px-3 py-1.5 font-mono-hud text-[9px] tracking-[0.2em] uppercase text-white/70 hover:text-white hover:border-white/60"
      >
        SKIP
      </button>
    </div>
  );
};

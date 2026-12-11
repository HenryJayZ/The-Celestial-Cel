import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, CheckCircle2, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div
      className="pointer-events-none fixed top-3 left-1/2 -translate-x-1/2 z-[75] flex items-center gap-2 border border-amber-400/50 bg-[#0d0a16]/95 px-3.5 py-1.5 font-mono text-[10px] font-bold tracking-[0.16em] text-amber-300 shadow-lg"
      style={{ clipPath: 'polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%)' }}
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400" />
      <span>OFFLINE MODE · LOCAL SAVES ACTIVE</span>
    </div>
  );
};

export const PWAInstallButton: React.FC = () => {
  const { canInstallPrompt, isInstalled, isIOS, offlineReady, promptInstall } = usePWAInstall();
  const [iosTipOpen, setIosTipOpen] = useState(false);

  if (isInstalled) {
    return (
      <div className="inline-flex items-center gap-2 border border-emerald-400/35 bg-emerald-950/35 px-3 py-1.5 font-mono text-[10px] tracking-[0.14em] text-emerald-300">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
        <span>INSTALLED · 100% OFFLINE READY</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {canInstallPrompt && (
          <button
            type="button"
            onClick={() => {
              void promptInstall();
            }}
            className="cel-btn flex items-center gap-2 border border-[#ff3b5c]/60 bg-[#ff3b5c]/20 px-3.5 py-2 [@media(max-height:500px)]:py-1 font-mono text-[11px] [@media(max-height:500px)]:text-[10px] font-bold tracking-[0.14em] text-[#ffd6de] hover:bg-[#ff3b5c]/35 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#ff5c7c]" />
            <span>INSTALL OFFLINE APP (TINY APK / PWA)</span>
          </button>
        )}

        {!canInstallPrompt && isIOS && (
          <button
            type="button"
            onClick={() => setIosTipOpen((v) => !v)}
            className="cel-btn flex items-center gap-2 border border-white/25 bg-black/50 px-3.5 py-2 [@media(max-height:500px)]:py-1 font-mono text-[11px] [@media(max-height:500px)]:text-[10px] font-bold tracking-[0.14em] text-slate-200 hover:border-white/45 cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5 text-[#c084fc]" />
            <span>INSTALL TO PHONE HOME SCREEN</span>
          </button>
        )}

        {!canInstallPrompt && !isIOS && offlineReady && (
          <div className="inline-flex items-center gap-2 border border-purple-400/35 bg-purple-950/30 px-3 py-1.5 [@media(max-height:500px)]:py-1 font-mono text-[10px] tracking-[0.14em] text-purple-200">
            <CheckCircle2 className="w-3.5 h-3.5 text-purple-400" />
            <span>OFFLINE CACHE READY</span>
          </div>
        )}
      </div>

      {iosTipOpen && (
        <div className="relative max-w-sm border border-[#c084fc]/40 bg-[#0d0a16]/96 p-3 font-mono text-[11px] text-slate-200">
          <button
            type="button"
            onClick={() => setIosTipOpen(false)}
            className="cel-btn absolute right-2 top-2 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Dismiss tip"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <p className="pr-5 leading-relaxed">
            Tap Safari&apos;s <span className="text-white font-bold">Share</span> icon and choose{' '}
            <span className="text-[#c084fc] font-bold">Add to Home Screen</span> for full-screen offline play.
          </p>
        </div>
      )}
    </div>
  );
};

import React from 'react';
import { Globe, Hash, ShieldCheck, Wifi, X } from 'lucide-react';
import { onlineNetworkAvailable } from '../net/peerTransport';

interface MultiplayerMenuProps {
  open: boolean;
  onClose: () => void;
  onSelectLan: () => void;
  onSelectOnline: () => void;
}

/**
 * Single MULTIPLAYER entry point (title screen + pause menu).
 *
 * Two clearly separated transports:
 *   LAN    — existing WebSocket room on your own PC, same Wi-Fi, no internet.
 *   ONLINE — free PeerJS cloud signaling + direct WebRTC, room code, host's
 *            tab is the server. No account, no API key, no paid backend.
 */
export const MultiplayerMenu: React.FC<MultiplayerMenuProps> = ({ open, onClose, onSelectLan, onSelectOnline }) => {
  if (!open) return null;
  const onlineReady = onlineNetworkAvailable();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[#04020a]/88 backdrop-blur-sm p-4 animate-[fadeIn_180ms_ease-out]"
      data-multiplayer-menu="true"
      role="dialog"
      aria-modal="true"
      aria-labelledby="multiplayer-menu-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg villain-panel cut-corner p-4 sm:p-5 shadow-[0_24px_90px_rgba(0,0,0,0.8)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-3.5">
          <div className="min-w-0">
            <div className="font-mono-hud text-[8.5px] tracking-[0.3em] text-[#c084fc] uppercase">
              CHOOSE YOUR TRANSPORT
            </div>
            <h2
              id="multiplayer-menu-title"
              className="font-display font-extrabold italic text-2xl sm:text-3xl tracking-[0.12em] text-white leading-none mt-1"
            >
              MULTIPLAYER
            </h2>
          </div>
          <button
            type="button"
            data-ui-interactive="true"
            aria-label="Close multiplayer menu"
            onClick={onClose}
            className="cel-btn cut-corner-sm w-8 h-8 shrink-0 grid place-items-center border border-white/20 bg-[#120a1e] hover:bg-[#231438] text-[#e9d5ff] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* LAN — unchanged behaviour */}
          <button
            type="button"
            data-ui-interactive="true"
            data-multiplayer-lan="true"
            onClick={onSelectLan}
            className="cel-btn cut-corner-sm group text-left border border-[#38bdf8]/50 bg-[#071422]/92 hover:bg-[#0b2236] hover:border-[#38bdf8] px-3.5 py-3.5 cursor-pointer shadow-[0_0_22px_rgba(56,189,248,0.14)] transition-colors"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <Wifi className="w-4 h-4 text-[#38bdf8]" aria-hidden="true" />
              <span className="font-display font-extrabold italic text-xl tracking-[0.14em] text-[#c7f0ff]">LAN</span>
            </div>
            <div className="font-mono-hud text-[8.5px] leading-relaxed tracking-[0.1em] text-[#9fd8ff] uppercase">
              Same Wi-Fi · your PC hosts
            </div>
            <div className="font-mono-hud text-[8.5px] leading-relaxed text-[#7d9b8c] mt-1.5">
              Phones join your PC&apos;s LAN room. No internet needed. Same behaviour as before.
            </div>
          </button>

          {/* ONLINE — free PeerJS / WebRTC room code */}
          <button
            type="button"
            data-ui-interactive="true"
            data-multiplayer-online="true"
            onClick={onSelectOnline}
            className="cel-btn cut-corner-sm group text-left border border-[#34d399]/55 bg-[#061610]/92 hover:bg-[#0a2419] hover:border-[#34d399] px-3.5 py-3.5 cursor-pointer shadow-[0_0_22px_rgba(52,211,153,0.16)] transition-colors"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <Globe className="w-4 h-4 text-[#34d399]" aria-hidden="true" />
              <span className="font-display font-extrabold italic text-xl tracking-[0.14em] text-[#bbf7e0]">ONLINE</span>
              {!onlineReady && (
                <span className="font-mono-hud text-[7.5px] px-1.5 py-0.5 border border-[#fbbf24]/50 text-[#fde68a] uppercase tracking-[0.12em]">
                  NO NET
                </span>
              )}
            </div>
            <div className="font-mono-hud text-[8.5px] leading-relaxed tracking-[0.1em] text-[#8fe3c4] uppercase">
              Direct P2P · room code
            </div>
            <div className="font-mono-hud text-[8.5px] leading-relaxed text-[#7d9b8c] mt-1.5">
              Free PeerJS + WebRTC. Host stays online, everyone else needs the code.
            </div>
          </button>
        </div>

        <div className="mt-3 flex items-start gap-2 border border-white/10 bg-[#080611]/70 px-3 py-2 cut-corner-sm">
          <ShieldCheck className="w-3.5 h-3.5 text-[#a79bb8] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-mono-hud text-[8.5px] leading-relaxed text-[#a79bb8]">
            LAN never touches the internet. ONLINE uses the free public PeerJS broker + public STUN only — no account,
            no API key, no paid server. Strict NATs may still block a direct link.
          </p>
        </div>

        <div className="mt-2 flex items-center gap-1.5 font-mono-hud text-[8px] tracking-[0.16em] text-[#6d6382] uppercase">
          <Hash className="w-3 h-3" aria-hidden="true" /> ESC TO CLOSE
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { HudSnapshot, KeyBindings, MissionDef, SaveData, UpgradeState } from '../game/types';
import { getUpgradeCost } from '../game/worldMath';

interface PauseOutcomeModalProps {
  hud: HudSnapshot;
  onResume: () => void;
  onRestart: () => void;
  onTitle: () => void;
}

export const PauseOutcomeModal: React.FC<PauseOutcomeModalProps> = ({
  hud,
  onResume,
  onRestart,
  onTitle,
}) => {
  if (hud.phase !== 'paused' && hud.phase !== 'gameover' && hud.phase !== 'victory') {
    return null;
  }

  const isVictory = hud.phase === 'victory';
  const isPaused = hud.phase === 'paused';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/75 p-4">
      <div className="villain-panel-crimson cut-corner w-full max-w-md p-7 text-center">
        <div className="font-mono-hud text-[11px] tracking-[0.24em] text-[#ff8fa3] uppercase mb-1">
          {isPaused ? 'SIMULATION PAUSED' : isVictory ? 'METROPOLIS CONQUERED' : 'VILLAIN DEFEATED'}
        </div>
        <h2 className="font-display font-extrabold italic text-5xl tracking-[0.08em] text-white mb-5">
          {isPaused ? 'PAUSED' : isVictory ? 'APEX VICTORY' : 'FALL OF CEL'}
        </h2>

        {/* 3 Tabular Stat Tiles */}
        <div className="grid grid-cols-3 gap-2.5 mb-6">
          <div className="villain-panel cut-corner-sm p-3">
            <div className="font-mono-hud text-[10px] text-[#b8a9d1]">SCORE</div>
            <div className="font-display font-extrabold text-2xl text-white font-mono-hud">
              {hud.score.toLocaleString()}
            </div>
          </div>
          <div className="villain-panel cut-corner-sm p-3">
            <div className="font-mono-hud text-[10px] text-[#b8a9d1]">CONQUESTS</div>
            <div className="font-display font-extrabold text-2xl text-[#ff5c7c] font-mono-hud">
              {hud.missionsCompleted}/{hud.totalMissions}
            </div>
          </div>
          <div className="villain-panel cut-corner-sm p-3">
            <div className="font-mono-hud text-[10px] text-[#b8a9d1]">TOPPLED</div>
            <div className="font-display font-extrabold text-2xl text-[#c084fc] font-mono-hud">
              {hud.buildingsToppled}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          {isPaused ? (
            <button
              type="button"
              data-ui-interactive="true"
              onClick={onResume}
              className="cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] py-3 cursor-pointer"
            >
              RESUME REIGN
            </button>
          ) : (
            <button
              type="button"
              data-start="true"
              data-ui-interactive="true"
              onClick={onRestart}
              className="cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] py-3 cursor-pointer"
            >
              {isVictory ? 'CONQUER AGAIN' : 'TRY AGAIN'}
            </button>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-ui-interactive="true"
              onClick={onRestart}
              className="villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold tracking-[0.14em] py-2.5 cursor-pointer"
            >
              RESTART
            </button>
            <button
              type="button"
              data-ui-interactive="true"
              onClick={onTitle}
              className="villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold tracking-[0.14em] py-2.5 cursor-pointer"
            >
              TITLE SCREEN
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface MissionsUpgradesModalProps {
  open: boolean;
  missions: MissionDef[];
  activeMissionId: string | null;
  save: SaveData;
  onSelectMission: (id: string) => void;
  onBuyUpgrade: (key: keyof UpgradeState) => void;
  onClose: () => void;
}

export const MissionsUpgradesModal: React.FC<MissionsUpgradesModalProps> = ({
  open,
  missions,
  activeMissionId,
  save,
  onSelectMission,
  onBuyUpgrade,
  onClose,
}) => {
  if (!open) return null;

  const upgradeDefs: Array<{ key: keyof UpgradeState; name: string; desc: string }> = [
    { key: 'laserPower', name: 'OPTIC BEAM OUTPUT', desc: '+28% Laser Eyes DPS & slower overheat' },
    { key: 'flightThrust', name: 'SUPERSONIC THRUST', desc: '+20% Flight & Mach boost speed' },
    { key: 'armorPlating', name: 'OBSIDIAN CARAPACE', desc: '+25 Max HP per tier' },
    { key: 'bioDevastation', name: 'BIO-SPIKE FORCE', desc: '+25% Tendril, Bio-Slam & Spike power' },
  ];

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/75 p-4">
      <div className="villain-panel cut-corner w-full max-w-3xl max-h-[86vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-5">
          <div>
            <div className="font-mono-hud text-[10px] tracking-[0.22em] text-[#ff8fa3]">
              THE CELESTIAL CEL COMMAND
            </div>
            <h2 className="font-display font-extrabold italic text-3xl tracking-[0.08em] text-white">
              DISTRICT CONQUESTS & UPGRADES
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <div className="villain-panel-crimson cut-corner-sm px-3.5 py-1.5 font-mono-hud text-xs font-bold text-[#fde68a]">
              {save.chaosPoints.toLocaleString()} CHAOS PTS
            </div>
            <button
              type="button"
              data-ui-interactive="true"
              onClick={onClose}
              className="villain-panel cut-corner-sm px-3.5 py-1.5 font-mono-hud text-xs text-white hover:border-[#ff3b5c] cursor-pointer"
            >
              CLOSE
            </button>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-5">
          {/* 4 District Boss Missions */}
          <div>
            <h3 className="font-mono-hud text-xs tracking-[0.2em] text-[#c4b5fd] uppercase mb-3">
              4 CONNECTED DISTRICTS
            </h3>
            <div className="flex flex-col gap-2.5">
              {missions.map((m) => {
                const isActive = m.id === activeMissionId;
                return (
                  <div
                    key={m.id}
                    className={`cut-corner-sm p-3.5 border ${
                      isActive
                        ? 'bg-[#2a0c1b] border-[#ff3b5c]'
                        : 'bg-[#120e21] border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono-hud text-[10px] tracking-[0.18em] text-[#c084fc]">
                        {m.district}
                      </span>
                      <span className="font-mono-hud text-[10px] font-bold text-[#fde68a]">
                        {m.completed ? 'CONQUERED' : `+${m.rewardScore} PTS`}
                      </span>
                    </div>
                    <div className="font-display font-bold text-xl text-white leading-tight">
                      {m.title}
                    </div>
                    <p className="text-xs text-[#bfb5d4] mt-1 leading-relaxed">{m.briefing}</p>
                    <button
                      type="button"
                      data-ui-interactive="true"
                      onClick={() => {
                        onSelectMission(m.id);
                        onClose();
                      }}
                      className="mt-2.5 cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] text-white font-mono-hud text-[11px] font-bold tracking-wider px-3.5 py-1.5 cursor-pointer"
                    >
                      {isActive ? 'ACTIVE TARGET' : m.completed ? 'REPLAY CONQUEST' : 'SET TARGET'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Villain Power Upgrades */}
          <div>
            <h3 className="font-mono-hud text-xs tracking-[0.2em] text-[#c4b5fd] uppercase mb-3">
              EVOLVE APEX POWERS
            </h3>
            <div className="flex flex-col gap-2.5">
              {upgradeDefs.map((u) => {
                const lvl = save.upgrades[u.key];
                const cost = getUpgradeCost(lvl);
                const maxed = lvl >= 3;
                const canAfford = save.chaosPoints >= cost;
                return (
                  <div key={u.key} className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-display font-bold text-lg tracking-wider text-white">
                        {u.name}
                      </span>
                      <span className="font-mono-hud text-xs text-[#c084fc]">LVL {lvl}/3</span>
                    </div>
                    <p className="text-xs text-[#b5aac9] mb-2.5">{u.desc}</p>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex gap-1">
                        {[0, 1, 2].map((i) => (
                          <div
                            key={i}
                            className={`w-7 h-1.5 ${i < lvl ? 'bg-[#ff244c]' : 'bg-white/15'}`}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={maxed || !canAfford}
                        data-ui-interactive="true"
                        onClick={() => onBuyUpgrade(u.key)}
                        className={`cut-corner-sm px-3 py-1 font-mono-hud text-[11px] font-bold tracking-wider ${
                          maxed
                            ? 'bg-white/10 text-[#9c91b2] cursor-default'
                            : canAfford
                              ? 'bg-[#a855f7] hover:bg-[#b96eff] text-white cursor-pointer'
                              : 'bg-white/10 text-[#867c9c] cursor-not-allowed'
                        }`}
                      >
                        {maxed ? 'MAXED' : `EVOLVE (${cost} CP)`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface ControlsModalProps {
  open: boolean;
  keybinds: KeyBindings;
  onRemap: (action: keyof KeyBindings, code: string) => void;
  onClose: () => void;
}

const KEY_LABELS: Array<{ key: keyof KeyBindings; label: string }> = [
  { key: 'laserEyes', label: 'Twin Laser Eyes (Hold)' },
  { key: 'flight', label: 'Toggle Superman Flight' },
  { key: 'tendrils', label: 'Tendril Blackhole' },
  { key: 'bioSlam', label: 'Bio-Slam Shockwave' },
  { key: 'devastator', label: 'Bio-Spike Devastator' },
  { key: 'parry', label: 'Parry Counter' },
  { key: 'dodge', label: 'Shadow-Step Warp Dodge' },
  { key: 'hijack', label: 'Hijack Car/Heli or Consume' },
  { key: 'lockOn', label: 'Cycle Target Lock-On' },
  { key: 'cameraView', label: '1st / 3rd Person Toggle' },
  { key: 'photoMode', label: 'Photo Mode Orbit' },
];

export const ControlsModal: React.FC<ControlsModalProps> = ({ open, keybinds, onRemap, onClose }) => {
  const [listening, setListening] = useState<keyof KeyBindings | null>(null);

  useEffect(() => {
    if (!listening) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onRemap(listening, e.code);
      setListening(null);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [listening, onRemap]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/75 p-4">
      <div className="villain-panel cut-corner w-full max-w-xl max-h-[85vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
          <h2 className="font-display font-extrabold italic text-3xl tracking-[0.08em] text-white">
            CONTROLS & KEYBIND REMAPPER
          </h2>
          <button
            type="button"
            data-ui-interactive="true"
            onClick={onClose}
            className="villain-panel cut-corner-sm px-3.5 py-1.5 font-mono-hud text-xs text-white hover:border-[#ff3b5c] cursor-pointer"
          >
            DONE
          </button>
        </div>

        <p className="text-xs text-[#bfb5d4] mb-4">
          Click any binding below and press a new key. Mouse: Left-Click Melee Combo · Right-Click Web-Swing (in air) or Parry (on ground) · Double-Tap Space toggles Flight.
        </p>

        <div className="grid gap-2">
          {KEY_LABELS.map((row) => (
            <div
              key={row.key}
              className="flex items-center justify-between bg-[#120e21] border border-white/10 px-3.5 py-2"
            >
              <span className="text-sm text-[#e8e1f5]">{row.label}</span>
              <button
                type="button"
                data-ui-interactive="true"
                onClick={() => setListening(row.key)}
                className={`cut-corner-sm px-3 py-1 font-mono-hud text-xs font-bold tracking-wider cursor-pointer ${
                  listening === row.key
                    ? 'bg-[#ff244c] text-white'
                    : 'bg-[#21193a] text-[#e9d5ff] hover:bg-[#332659]'
                }`}
              >
                {listening === row.key ? 'PRESS KEY...' : keybinds[row.key]}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

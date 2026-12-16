import React, { useEffect, useRef, useState } from 'react';
import {
  AtmospherePreset,
  DailyBountyState,
  DifficultyMode,
  DistrictId,
  EarthZoneMode,
  GraphicsSettings,
  HudAlwaysShowMap,
  HudSnapshot,
  HudWidgetId,
  KeyBindings,
  MiniTaskId,
  MiniTaskSummary,
  MissionDef,
  MobileControlsMode,
  QualityPreset,
  SaveData,
  ScreenOrientationMode,
  UpgradeState,
  WeatherType,
} from '../game/types';
import {
  BASE_UPGRADE_CAP,
  computeSpaceRenderDistance,
  formatKeybindLabel,
  getUpgradeCost,
  isMissionImpossibleDueToDestroyedPlanets,
  LIMIT_BREAK_COST,
  parseGraphicsDistanceInput,
  SHADOW_CEL_MISSIONS,
  UPGRADE_CAP_STEP,
} from '../game/worldMath';
import { SaveSlotId, SaveSlotMeta } from '../game/saveSlots';
import { SaveSlotRow } from './SaveSlotCards';

interface PauseOutcomeModalProps {
  hud: HudSnapshot;
  onResume: () => void;
  onRespawnCheckpoint: () => void;
  onOpenSettings: () => void;
  onOpenMissions: () => void;
  onOpenMultiplayer: () => void;
  /** Opens the standalone isometric snow-plow diorama. */
  onOpenSnowDiorama: () => void;
  onTitle: () => void;
}

export const PauseOutcomeModal: React.FC<PauseOutcomeModalProps> = ({
  hud,
  onResume,
  onRespawnCheckpoint,
  onOpenSettings,
  onOpenMissions,
  onOpenMultiplayer,
  onOpenSnowDiorama,
  onTitle,
}) => {
  // Draggable pause panel: players can slide it aside instead of having the
  // modal cover the planet or skyline they paused to look at.
  const [dragPos, setDragPos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    moved: boolean;
  } | null>(null);

  const beginPanelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: dragPos.x,
      baseY: dragPos.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const movePanelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) > 3) d.moved = true;
    if (!d.moved) return;
    const maxX = Math.max(60, window.innerWidth * 0.42);
    const maxY = Math.max(60, window.innerHeight * 0.42);
    setDragPos({
      x: Math.max(-maxX, Math.min(maxX, d.baseX + dx)),
      y: Math.max(-maxY, Math.min(maxY, d.baseY + dy)),
    });
  };

  const endPanelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (hud.phase !== 'paused' && hud.phase !== 'gameover' && hud.phase !== 'victory') {
    return null;
  }

  const isVictory = hud.phase === 'victory';
  const isPaused = hud.phase === 'paused';
  const isGameOver = hud.phase === 'gameover';
  // Huge CC piles (cheats / long careers) were overflowing the 1/3 tile. Use
  // compact notation past a billion and shrink the font progressively so the
  // number always fits its row no matter how absurd it gets.
  const rawCc = Number.isFinite(hud.chaosPoints) ? Math.max(0, hud.chaosPoints) : 0;
  const ccText =
    rawCc >= 1e9
      ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(rawCc)
      : Math.round(rawCc).toLocaleString();
  const ccTitle = Math.round(rawCc).toLocaleString();
  const ccSizeClass =
    ccText.length > 12
      ? 'text-base'
      : ccText.length > 9
        ? 'text-lg'
        : ccText.length > 6
          ? 'text-xl'
          : 'text-2xl';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/78 p-4 animate-[fadeIn_220ms_ease-out]">
      <div
        data-pause-panel="true"
        className="villain-panel-crimson cut-corner w-full max-w-md p-7 text-center shadow-[0_0_60px_rgba(255,36,76,0.28)]"
        style={{ transform: `translate(${dragPos.x}px, ${dragPos.y}px)` }}
      >
        <div
          data-pause-drag-handle="true"
          onPointerDown={beginPanelDrag}
          onPointerMove={movePanelDrag}
          onPointerUp={endPanelDrag}
          onPointerCancel={endPanelDrag}
          title="Drag to move this panel"
          className="cursor-grab active:cursor-grabbing touch-none select-none -mt-1 pb-3"
        >
          <div className="font-mono-hud text-[11px] tracking-[0.24em] text-[#ff8fa3] uppercase">
            {isPaused
              ? 'SIMULATION PAUSED'
              : isVictory
                ? 'ALL 5 ISLANDS CONQUERED'
                : 'ACTIVE MISSION RESETTING'}
          </div>
        </div>
        <h2 className="font-display font-extrabold italic text-5xl tracking-[0.1em] text-white mb-5">
          {isPaused ? 'PAUSED' : isVictory ? 'APEX VICTORY' : 'FALLEN'}
        </h2>

        {/* CC owns a full-width expanding row; CONQUESTS + TOPPLED share the
            second row so a long CC total can never collide or clip. */}
        <div className="flex flex-col gap-2.5 mb-6">
          <div className="villain-panel cut-corner-sm px-3 py-2.5 flex items-center justify-between gap-3 min-w-0">
            <div className="font-mono-hud text-[10px] text-[#b8a9d1] whitespace-nowrap shrink-0">
              CEL CHAOS (CC)
            </div>
            <div
              data-pause-cc-value="true"
              title={ccTitle}
              className={`font-extrabold text-white font-mono-hud tabular-nums leading-none min-w-0 flex-1 text-right break-all ${ccSizeClass}`}
            >
              {ccText}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="villain-panel cut-corner-sm p-3 min-w-0">
              <div className="font-mono-hud text-[10px] text-[#b8a9d1]">CONQUESTS</div>
              <div className="font-display font-extrabold text-2xl text-[#ff5c7c] font-mono-hud tabular-nums">
                {hud.missionsCompleted}/{hud.totalMissions}
              </div>
            </div>
            <div className="villain-panel cut-corner-sm p-3 min-w-0">
              <div className="font-mono-hud text-[10px] text-[#b8a9d1]">TOPPLED</div>
              <div className="font-display font-extrabold text-2xl text-[#c084fc] font-mono-hud tabular-nums">
                {hud.buildingsToppled}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          {isPaused && (
            <>
              <button
                type="button"
                data-ui-interactive="true"
                onClick={onResume}
                className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] py-3 cursor-pointer"
              >
                RESUME REIGN
              </button>
              <button
                type="button"
                data-pause-settings="true"
                data-ui-interactive="true"
                onClick={onOpenSettings}
                className="cel-btn cut-corner-sm bg-[#23183d] hover:bg-[#332258] border border-[#c084fc]/55 text-white font-display font-bold text-lg tracking-[0.14em] py-2.5 cursor-pointer"
              >
                SETTINGS & CONTROLS
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-multiplayer-pause-entry="true"
                onClick={onOpenMultiplayer}
                className="cel-btn cut-corner-sm bg-[#071a2a] hover:bg-[#0b2b42] border border-[#38bdf8]/55 text-[#c7f0ff] font-display font-bold text-lg tracking-[0.14em] py-2.5 cursor-pointer"
              >
                MULTIPLAYER
                <span className="block font-mono-hud text-[8px] tracking-[0.18em] text-[#9fd8ff] uppercase mt-0.5">
                  LAN · ONLINE
                </span>
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-snowplow-pause-entry="true"
                onClick={onOpenSnowDiorama}
                className="cel-btn cut-corner-sm bg-[#081426] hover:bg-[#0d2038] border border-[#93c5fd]/55 text-[#dbeeff] font-display font-bold text-lg tracking-[0.14em] py-2.5 cursor-pointer"
              >
                SNOWPLOW DIORAMA
                <span className="block font-mono-hud text-[8px] tracking-[0.18em] text-[#9fd8ff] uppercase mt-0.5">
                  COZY ISLAND · TANK STEER
                </span>
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={onOpenMissions}
                  className="cel-btn villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold tracking-[0.12em] py-2.5 cursor-pointer"
                >
                  MISSIONS
                </button>
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={onTitle}
                  className="cel-btn villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold tracking-[0.12em] py-2.5 cursor-pointer"
                >
                  TITLE SCREEN
                </button>
              </div>
            </>
          )}

          {isGameOver && (
            <>
              <button
                type="button"
                data-start="true"
                data-checkpoint-btn="true"
                data-ui-interactive="true"
                onClick={onRespawnCheckpoint}
                className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] py-3 cursor-pointer shadow-[0_0_24px_rgba(255,36,76,0.45)]"
              >
                CHECKPOINT
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                onClick={onTitle}
                className="cel-btn villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold text-lg tracking-[0.14em] py-2.5 cursor-pointer"
              >
                TITLE SCREEN
              </button>
            </>
          )}

          {isVictory && (
            <>
              <button
                type="button"
                data-start="true"
                data-ui-interactive="true"
                onClick={onRespawnCheckpoint}
                className="cel-btn cut-corner bg-[#ff244c] hover:bg-[#ff3d61] text-white font-display font-extrabold italic text-xl tracking-[0.14em] py-3 cursor-pointer"
              >
                FREE ROAM CITY
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                onClick={onTitle}
                className="cel-btn villain-panel cut-corner-sm hover:border-[#c084fc] text-[#ece6f6] font-display font-bold text-lg tracking-[0.14em] py-2.5 cursor-pointer"
              >
                TITLE SCREEN
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

interface MissionsUpgradesModalProps {
  open: boolean;
  missions: MissionDef[];
  miniTasks: MiniTaskSummary[];
  activeMissionId: string | null;
  activeMiniTaskId: MiniTaskId | null;
  save: SaveData;
  villainArc: HudSnapshot['villainArc'];
  dailyBounties: DailyBountyState;
  destroyedBodyIds: string[];
  onRestorePlanets: () => void;
  onSelectMission: (id: string, teleport?: boolean) => void;
  onSelectVillainMission: (chapter: number) => void;
  onWarpToSingularityBoss: () => void;
  onStartMiniTask: (id: MiniTaskId) => void;
  onClaimDailyBounty: (id: string) => void;
  onTeleportDistrict: (district: Exclude<DistrictId, 'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE' | 'THE EDGE OF THE UNIVERSE'>) => void;
  onBuyUpgrade: (key: keyof UpgradeState) => void;
  onBuyLimitBreak: () => void;
  onClose: () => void;
}

const DISTRICTS: Array<{ id: Exclude<DistrictId, 'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE' | 'THE EDGE OF THE UNIVERSE'>; tag: string }> = [
  { id: 'APEX CORE', tag: 'Mega Skyscrapers & Citadel' },
  { id: 'LANTERN WARD', tag: 'North Arcades & Sanctuary' },
  { id: 'SOLARIS STRIP', tag: 'Neon Boardwalk & Atrium' },
  { id: 'VERDANT HILLS', tag: 'Rolling Hills & Outskirts' },
  { id: 'IRONPORT DOCKS', tag: 'Cargo Cranes & Pier' },
];

export const MissionsUpgradesModal: React.FC<MissionsUpgradesModalProps> = ({
  open,
  missions,
  miniTasks,
  activeMissionId,
  activeMiniTaskId,
  save,
  villainArc,
  dailyBounties,
  destroyedBodyIds,
  onRestorePlanets,
  onSelectMission,
  onSelectVillainMission,
  onWarpToSingularityBoss,
  onStartMiniTask,
  onClaimDailyBounty,
  onTeleportDistrict,
  onBuyUpgrade,
  onBuyLimitBreak,
  onClose,
}) => {
  const [tab, setTab] = useState<'story' | 'villain' | 'bounties' | 'quests' | 'upgrades'>('story');
  const [actFilter, setActFilter] = useState<0 | 1 | 2 | 3 | 4 | 5>(0);

  if (!open) return null;

  const readyBountiesCount = dailyBounties.tasks.filter(
    (t) => !t.claimed && t.progress >= t.target,
  ).length;
  const claimedBountiesCount = dailyBounties.tasks.filter((t) => t.claimed).length;
  const earthDestroyed = isMissionImpossibleDueToDestroyedPlanets(destroyedBodyIds, 'earth');

  const actFilters: ReadonlyArray<{ id: 0 | 1 | 2 | 3 | 4 | 5; label: string }> = [
    { id: 0, label: `ALL (${missions.length})` },
    { id: 1, label: 'ACT I · 1-10' },
    { id: 2, label: 'ACT II · 11-20' },
    { id: 3, label: 'ACT III · 21-30' },
    { id: 4, label: 'ACT IV · 31-40' },
    { id: 5, label: 'ACT V · 41-55' },
  ];

  const visibleMissions =
    actFilter === 0
      ? missions
      : actFilter === 5
        ? missions.filter((m) => m.chapter >= 41)
        : missions.filter((m) => Math.floor((m.chapter - 1) / 10) + 1 === actFilter);

  const completedCount = missions.filter((m) => m.completed).length;
  const upgradeCap = save.upgradeCap ?? BASE_UPGRADE_CAP;
  const canAffordLimitBreak = save.chaosPoints >= LIMIT_BREAK_COST;

  const upgradeDefs: Array<{ key: keyof UpgradeState; name: string; desc: string }> = [
    { key: 'laserPower', name: 'OPTIC BEAM OUTPUT', desc: '+28% Laser Eyes DPS & slower overheat per tier' },
    { key: 'flightThrust', name: 'SUPERSONIC THRUST', desc: '+20% Flight & Mach boost speed per tier' },
    { key: 'armorPlating', name: 'OBSIDIAN CARAPACE', desc: '+25 Max HP per tier' },
    { key: 'bioDevastation', name: 'WHIP, SMASH & THORNS', desc: '+25% Whip, Smash & Thorns power per tier' },
  ];

  const renderImpossibleStamp = () => (
    <span
      data-mission-impossible="true"
      className="inline-block border-2 border-[#ff244c] bg-[#2a040d]/95 px-2 py-0.5 font-display font-extrabold italic text-xs tracking-[0.2em] text-[#ff244c] uppercase -rotate-6 shadow-[0_0_12px_rgba(255,36,76,0.45)]"
    >
      IMPOSSIBLE
    </span>
  );

  return (
    <div
      data-modal-backdrop="missions"
      onClick={onClose}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/78 p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="villain-panel cut-corner w-full max-w-5xl max-h-[92vh] sm:max-h-[88vh] flex flex-col overflow-hidden p-4 sm:p-6 [@media(max-height:500px)]:p-3"
      >
        {/* Pinned Top Header with Always-Visible Top-Right DONE Button */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5 mb-3 shrink-0">
          <div>
            <div className="font-mono-hud text-[10px] tracking-[0.22em] text-[#ff8fa3]">
              THE CELESTIAL CEL · COMMAND CENTER
            </div>
            <h2 className="font-display font-extrabold italic text-xl sm:text-3xl tracking-[0.08em] text-white">
              MISSIONS, BOUNTIES &amp; POWERS
            </h2>
          </div>
          <div className="flex items-center gap-2.5">
            {destroyedBodyIds.length > 0 && (
              <button
                type="button"
                data-restore-cosmos-modal="true"
                data-ui-interactive="true"
                onClick={onRestorePlanets}
                className="cel-btn cut-corner-sm bg-[#0891b2] hover:bg-[#06b6d4] px-3 py-1.5 font-mono-hud text-[11px] font-bold text-white uppercase cursor-pointer"
              >
                RESTORE COSMOS
              </button>
            )}
            <div className="villain-panel-crimson cut-corner-sm px-3 py-1.5 font-mono-hud text-xs font-bold text-[#fde68a]">
              {save.chaosPoints.toLocaleString()} CC
            </div>
            <button
              type="button"
              data-ui-interactive="true"
              onClick={onClose}
              className="cel-btn cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] px-4 py-1.5 font-mono-hud text-xs font-bold text-white cursor-pointer"
            >
              DONE
            </button>
          </div>
        </div>

        {/* Left Sidebar + Right Content Panel */}
        <div className="flex flex-col sm:flex-row flex-1 min-h-0 gap-3 sm:gap-4">
          <div
            className="sm:w-48 md:w-52 shrink-0 flex flex-row sm:flex-col gap-1.5 overflow-x-auto sm:overflow-y-auto border-b sm:border-b-0 sm:border-r border-white/10 pb-2 sm:pb-0 sm:pr-3"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'story'}
              data-ui-interactive="true"
              onClick={() => setTab('story')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'story'
                  ? 'bg-[#ff244c] text-white'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              STORY ({missions.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'villain'}
              data-villain-arc-tab="true"
              data-ui-interactive="true"
              onClick={() => setTab('villain')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'villain'
                  ? 'bg-gradient-to-r from-[#be123c] to-[#7e22ce] text-white shadow-[0_0_16px_rgba(190,18,60,0.45)]'
                  : 'bg-[#171229] text-[#fda4af] hover:text-white border border-[#ff244c]/30'
              }`}
            >
              VILLAIN ARC (45)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'bounties'}
              data-daily-bounties-tab="true"
              data-ui-interactive="true"
              onClick={() => setTab('bounties')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer flex items-center justify-between gap-1.5 shrink-0 ${
                tab === 'bounties'
                  ? 'bg-[#d97706] text-white shadow-[0_0_16px_rgba(217,119,6,0.45)]'
                  : 'bg-[#171229] text-[#fde68a] hover:text-white border border-[#f59e0b]/35'
              }`}
            >
              <span>BOUNTIES ({claimedBountiesCount}/{dailyBounties.tasks.length})</span>
              {readyBountiesCount > 0 && (
                <span className="bg-[#ff244c] text-white px-1.5 py-0.5 text-[9px] leading-none font-bold">
                  {readyBountiesCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'quests'}
              data-ui-interactive="true"
              onClick={() => setTab('quests')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'quests'
                  ? 'bg-[#0891b2] text-white'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              SIDE QUESTS ({miniTasks.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'upgrades'}
              data-ui-interactive="true"
              onClick={() => setTab('upgrades')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'upgrades'
                  ? 'bg-[#9333ea] text-white'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              POWERS &amp; TRAVEL
            </button>

            <div className="hidden sm:block mt-auto pt-3 border-t border-white/10 font-mono-hud text-[10px] font-bold tracking-wider text-[#c084fc] space-y-1">
              <div>{completedCount}/{missions.length} CONQUERED</div>
              <div>{villainArc.completedCount}/{villainArc.totalChapters} DARK CH.</div>
              <div className="text-[#fde68a]">{save.chaosPoints.toLocaleString()} CEL CHAOS</div>
            </div>
          </div>

          <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden">
            {/* Act Filter Bar for 55-Chapter Campaign */}
            {tab === 'story' && (
              <div className="flex flex-wrap items-center gap-1.5 mb-2.5 shrink-0">
                {actFilters.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    data-ui-interactive="true"
                    onClick={() => setActFilter(f.id)}
                    className={`cel-btn cut-corner-sm px-2.5 py-1 font-mono-hud text-[10px] font-bold tracking-wider cursor-pointer ${
                      actFilter === f.id
                        ? 'bg-[#c084fc] text-[#090612]'
                        : 'bg-[#151026] text-[#c7bddb] hover:text-white border border-white/10'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}

            {/* Scrollable Tab Body */}
            <div className="overflow-y-auto pr-1 flex-1">
              {tab === 'story' && (
                <div className="grid md:grid-cols-2 gap-3">
                  {visibleMissions.map((m) => {
                    const isActive = m.id === activeMissionId;
                    const impossible = !m.completed && earthDestroyed;
                    return (
                      <div
                        key={m.id}
                        className={`relative cut-corner-sm p-3.5 border flex flex-col justify-between ${
                          impossible
                            ? 'bg-[#1b080e] border-[#ff244c]/70'
                            : isActive
                              ? 'bg-[#2a0c1b] border-[#ff3b5c]'
                              : 'bg-[#120e21] border-white/10'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-mono-hud text-[10px] tracking-[0.16em] text-[#c084fc] uppercase">
                              CHAPTER {m.chapter} · {m.district}
                            </span>
                            <div className="flex items-center gap-2">
                              {impossible && renderImpossibleStamp()}
                              <span className="font-mono-hud text-[10px] font-bold text-[#fde68a]">
                                {m.completed ? 'CONQUERED' : `+${m.rewardScore.toLocaleString()} CC`}
                              </span>
                            </div>
                          </div>
                          <div className="font-display font-bold text-xl text-white leading-tight">
                            {m.title}
                          </div>
                          <p className="text-[11px] italic text-[#d8c9f0] mt-1 leading-relaxed">
                            {m.storyLog}
                          </p>
                          <div className="mt-2 bg-black/45 border border-[#ff5c7c]/35 px-2.5 py-1 font-mono-hud text-[10px] text-[#ff9bb0]">
                            INTEL: {m.weaknessHint}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-3">
                          {impossible ? (
                            <button
                              type="button"
                              data-ui-interactive="true"
                              onClick={onRestorePlanets}
                              className="cel-btn cut-corner-sm bg-[#0891b2] hover:bg-[#06b6d4] text-white font-mono-hud text-[10px] font-bold tracking-wider px-3.5 py-1.5 cursor-pointer"
                            >
                              RESTORE EARTH TO PLAY
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                data-ui-interactive="true"
                                onClick={() => {
                                  onSelectMission(m.id, false);
                                  onClose();
                                }}
                                className="cel-btn cut-corner-sm bg-[#2b1e42] hover:bg-[#3c2a5c] text-white font-mono-hud text-[10px] font-bold tracking-wider px-3 py-1.5 cursor-pointer"
                              >
                                {isActive ? 'TRACKING BEACON' : 'SET WAYPOINT'}
                              </button>
                              <button
                                type="button"
                                data-ui-interactive="true"
                                onClick={() => {
                                  onSelectMission(m.id, true);
                                  onClose();
                                }}
                                className="cel-btn cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] text-white font-mono-hud text-[10px] font-bold tracking-wider px-3.5 py-1.5 cursor-pointer"
                              >
                                WARP &amp; FIGHT {m.bossName}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {tab === 'villain' && (
                <div className="space-y-3">
                  {/* Active Dark Cel Arc Header Banner + Ch.45 Singularity Boss Direct Launch */}
                  <div className="cut-corner-sm bg-gradient-to-r from-[#28091b] via-[#1c0c2e] to-[#0f162e] border border-[#ff244c]/60 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#ff8fa3] uppercase">
                        DARK CEL · POST-ASCENSION CAMPAIGN (CH. {villainArc.chapter} / {villainArc.totalChapters})
                      </div>
                      <div className="font-display font-extrabold italic text-xl sm:text-2xl text-white">
                        {villainArc.title}
                      </div>
                      <p className="text-xs text-[#e9d5ff] mt-0.5">{villainArc.objective}</p>
                      <div className="mt-2 flex items-center gap-2 max-w-md">
                        <div className="flex-1 h-2 bg-black/75 overflow-hidden border border-white/15">
                          <div
                            className="h-full bg-gradient-to-r from-[#ff244c] to-[#c084fc]"
                            style={{
                              width: `${Math.min(100, (villainArc.progress / Math.max(1, villainArc.target)) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="font-mono-hud text-[10px] font-bold text-[#fde68a]">
                          {villainArc.progress}/{villainArc.target}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-warp-singularity="true"
                      data-ui-interactive="true"
                      onClick={() => {
                        onWarpToSingularityBoss();
                        onClose();
                      }}
                      className="cel-btn cut-corner-sm bg-gradient-to-r from-[#be123c] to-[#7e22ce] border border-[#fda4af]/60 px-4 py-2.5 font-mono-hud text-[11px] font-bold tracking-[0.14em] text-white uppercase cursor-pointer shrink-0 shadow-[0_0_20px_rgba(190,18,60,0.45)]"
                    >
                      CH.45: ENTER SINGULARITY FINALE
                    </button>
                  </div>

                  <div className="grid md:grid-cols-2 gap-3">
                    {SHADOW_CEL_MISSIONS.map((vm) => {
                      const isCurrent = villainArc.chapter === vm.chapter;
                      const isDone = (save.villainCompletedMissions ?? []).includes(vm.id);
                      const isFinale = vm.kind === 'singularity_boss';
                      const earthBound =
                        vm.kind === 'destroy_buildings' ||
                        vm.kind === 'defeat_enemies' ||
                        vm.kind === 'super_beam_kills';
                      const targetRef = earthBound ? 'earth' : vm.targetPlanetId ?? '__space__';
                      const impossible =
                        !isDone &&
                        isMissionImpossibleDueToDestroyedPlanets(destroyedBodyIds, targetRef);
                      return (
                        <div
                          key={vm.id}
                          className={`cut-corner-sm p-3.5 border flex flex-col justify-between ${
                            impossible
                              ? 'bg-[#1b080e] border-[#ff244c]/75'
                              : isFinale
                                ? 'bg-[#2a071b] border-[#ff244c]/80'
                                : isCurrent
                                  ? 'bg-[#211033] border-[#c084fc]'
                                  : 'bg-[#120e21] border-white/10'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="font-mono-hud text-[10px] tracking-[0.16em] text-[#ff8fa3] uppercase">
                                {isFinale ? 'GRAND FINALE · CH.45' : `DARK CHAPTER ${vm.chapter}`}
                              </span>
                              <div className="flex items-center gap-2">
                                {impossible && renderImpossibleStamp()}
                                <span className="font-mono-hud text-[10px] font-bold text-[#fde68a]">
                                  {isDone ? 'CONQUERED' : `+${vm.rewardCp.toLocaleString()} CC`}
                                </span>
                              </div>
                            </div>
                            <div className="font-display font-bold text-lg sm:text-xl text-white leading-tight">
                              {vm.title}
                            </div>
                            <p className="text-[11px] text-[#d8c9f0] mt-1 leading-relaxed">{vm.objective}</p>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-3">
                            <span className="font-mono-hud text-[9.5px] text-[#a5b4fc] uppercase">
                              {vm.kind.replace('_', ' ')}
                            </span>
                            {impossible ? (
                              <button
                                type="button"
                                data-ui-interactive="true"
                                onClick={onRestorePlanets}
                                className="cel-btn cut-corner-sm bg-[#0891b2] hover:bg-[#06b6d4] px-3 py-1.5 font-mono-hud text-[10px] font-bold tracking-wider text-white uppercase cursor-pointer"
                              >
                                RESTORE PLANET
                              </button>
                            ) : (
                              <button
                                type="button"
                                data-villain-chapter={vm.chapter}
                                data-ui-interactive="true"
                                onClick={() => {
                                  onSelectVillainMission(vm.chapter);
                                  onClose();
                                }}
                                className={`cel-btn cut-corner-sm px-3.5 py-1.5 font-mono-hud text-[10px] font-bold tracking-wider uppercase cursor-pointer ${
                                  isFinale
                                    ? 'bg-[#ff244c] hover:bg-[#ff3d61] text-white'
                                    : isCurrent
                                      ? 'bg-[#a855f7] text-white'
                                      : 'bg-[#2b1e42] hover:bg-[#3c2a5c] text-white'
                                }`}
                              >
                                {isFinale ? 'CHALLENGE SINGULARITY' : isCurrent ? 'ACTIVE CHAPTER' : 'LAUNCH CHAPTER'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {tab === 'bounties' && (
                <div className="space-y-3" data-daily-bounties-panel="true">
                  <div className="cut-corner-sm bg-gradient-to-r from-[#241608] via-[#1c1026] to-[#12162e] border border-[#f59e0b]/45 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#fde68a] uppercase">
                        HORIZON CITY DEMOLITION SYNDICATE · {dailyBounties.dateKey}
                      </div>
                      <div className="font-display font-extrabold italic text-xl sm:text-2xl text-white">
                        DAILY DISTRICT DEMOLITION BOUNTIES
                      </div>
                      <p className="text-xs text-[#d8c9f0] mt-0.5">
                        Smash target buildings, street props, or vehicles in the assigned Horizon City district to claim bonus Cel Chaos (CC).
                      </p>
                    </div>
                    <div className="font-mono-hud text-[11px] font-bold tracking-wider text-[#fde68a]">
                      {claimedBountiesCount}/{dailyBounties.tasks.length} CONTRACTS COMPLETED
                    </div>
                  </div>

                  <div className="grid md:grid-cols-3 gap-3">
                    {dailyBounties.tasks.map((b) => {
                      const isReady = !b.claimed && b.progress >= b.target;
                      const pct = Math.min(100, (b.progress / Math.max(1, b.target)) * 100);
                      const impossible = !b.claimed && !isReady && earthDestroyed;
                      return (
                        <div
                          key={b.id}
                          data-bounty-card={b.id}
                          className={`cut-corner-sm p-4 border flex flex-col justify-between ${
                            impossible
                              ? 'bg-[#1b080e] border-[#ff244c]/75'
                              : b.claimed
                                ? 'bg-[#0e1a18] border-[#10b981]/45'
                                : isReady
                                  ? 'bg-[#2a170b] border-[#f59e0b]'
                                  : 'bg-[#120e21] border-white/10'
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2 mb-1.5">
                              <span className="font-mono-hud text-[9.5px] tracking-[0.12em] text-[#7dd3fc] uppercase">
                                {b.district} · {b.category.toUpperCase()}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {impossible && renderImpossibleStamp()}
                                <span className="font-mono-hud text-[10px] font-bold text-[#fde68a] shrink-0 whitespace-nowrap">
                                  +{b.rewardCp.toLocaleString()} CC
                                </span>
                              </div>
                            </div>
                            <div className="font-display font-bold text-xl text-white leading-tight">
                              {b.title}
                            </div>
                            <p className="text-xs text-[#bfb5d4] mt-1 leading-relaxed">
                              {b.description}
                            </p>
                            <div className="mt-3 flex items-center gap-2">
                              <div className="flex-1 h-2 bg-black/75 overflow-hidden border border-white/15">
                                <div
                                  className={`h-full transition-all duration-150 ${
                                    b.claimed
                                      ? 'bg-[#10b981]'
                                      : isReady
                                        ? 'bg-[#fbbf24]'
                                        : 'bg-gradient-to-r from-[#ff244c] to-[#f59e0b]'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="font-mono-hud text-[10px] font-bold text-white">
                                {b.progress}/{b.target}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 mt-4">
                            <button
                              type="button"
                              data-bounty-warp={b.id}
                              data-ui-interactive="true"
                              onClick={() => {
                                onTeleportDistrict(b.district);
                                onClose();
                              }}
                              className="cel-btn cut-corner-sm bg-[#2b1e42] hover:bg-[#3c2a5c] text-white font-mono-hud text-[10px] font-bold tracking-wider px-3 py-1.5 cursor-pointer"
                            >
                              WARP TO DISTRICT
                            </button>
                            {b.claimed ? (
                              <span
                                data-bounty-claimed={b.id}
                                className="cut-corner-sm bg-[#10b981]/20 border border-[#10b981]/50 px-3 py-1.5 font-mono-hud text-[10px] font-bold tracking-wider text-[#6ee7b7] uppercase"
                              >
                                CLAIMED
                              </span>
                            ) : isReady ? (
                              <button
                                type="button"
                                data-claim-bounty={b.id}
                                data-ui-interactive="true"
                                onClick={() => onClaimDailyBounty(b.id)}
                                className="cel-btn cut-corner-sm bg-gradient-to-r from-[#d97706] to-[#f59e0b] text-white font-mono-hud text-[10px] font-bold tracking-wider px-3 py-1.5 cursor-pointer"
                              >
                                CLAIM +{b.rewardCp.toLocaleString()} CC
                              </button>
                            ) : (
                              <span className="font-mono-hud text-[10px] font-bold text-[#9c91b2] uppercase">
                                {Math.max(0, b.target - b.progress)} LEFT
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {tab === 'quests' && (
                <div className="grid md:grid-cols-2 gap-3">
                  {miniTasks.map((t) => {
                    const isActive = t.id === activeMiniTaskId;
                    const impossible = earthDestroyed;
                    return (
                      <div
                        key={t.id}
                        className={`cut-corner-sm p-3.5 border flex flex-col justify-between ${
                          impossible
                            ? 'bg-[#1b080e] border-[#ff244c]/75'
                            : isActive
                              ? 'bg-[#0a2333] border-[#22d3ee]'
                              : 'bg-[#120e21] border-white/10'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-mono-hud text-[10px] tracking-[0.16em] text-[#67e8f9] uppercase">
                              {t.district} · {t.kind.toUpperCase()}
                            </span>
                            <div className="flex items-center gap-2">
                              {impossible && renderImpossibleStamp()}
                              <span className="font-mono-hud text-[10px] text-[#fde68a]">
                                {t.bestTimeSec !== null
                                  ? `BEST ${t.bestTimeSec.toFixed(1)}s`
                                  : 'UNPLAYED'}
                              </span>
                            </div>
                          </div>
                          <div className="font-display font-bold text-xl text-white leading-tight">
                            {t.title}
                          </div>
                          <p className="text-xs text-[#bfb5d4] mt-1 leading-relaxed">{t.description}</p>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-3">
                          <span className="font-mono-hud text-[10px] text-[#a5b4fc]">
                            {t.bestScore > 0 ? `HIGH SCORE: ${t.bestScore.toLocaleString()}` : 'REPLAYABLE · -1 STAR'}
                          </span>
                          {impossible ? (
                            <button
                              type="button"
                              data-ui-interactive="true"
                              onClick={onRestorePlanets}
                              className="cel-btn cut-corner-sm bg-[#0891b2] hover:bg-[#06b6d4] text-white font-mono-hud text-[10px] font-bold tracking-wider px-3 py-1.5 cursor-pointer"
                            >
                              RESTORE EARTH
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-ui-interactive="true"
                              onClick={() => {
                                onStartMiniTask(t.id);
                                onClose();
                              }}
                              className="cel-btn cut-corner-sm bg-[#0891b2] hover:bg-[#06b6d4] text-white font-mono-hud text-[11px] font-bold tracking-wider px-3.5 py-1.5 cursor-pointer"
                            >
                              {isActive ? 'RESTART QUEST' : 'LAUNCH QUEST'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {tab === 'upgrades' && (
                <div className="grid md:grid-cols-2 gap-5">
                  <div>
                    <h3 className="font-mono-hud text-xs tracking-[0.2em] text-[#c4b5fd] uppercase mb-3">
                      EVOLVE APEX POWERS
                    </h3>
                    <div className="flex flex-col gap-2.5">
                      {upgradeDefs.map((u) => {
                        const lvl = save.upgrades[u.key];
                        const cost = getUpgradeCost(lvl);
                        const maxed = lvl >= upgradeCap;
                        const canAfford = save.chaosPoints >= cost;
                        const fillPct = Math.min(100, (lvl / Math.max(1, upgradeCap)) * 100);
                        return (
                          <div key={u.key} className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5">
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-display font-bold text-lg tracking-wider text-white">
                                {u.name}
                              </span>
                              <span className="font-mono-hud text-xs text-[#c084fc]">
                                TIER {lvl}/{upgradeCap}
                              </span>
                            </div>
                            <p className="text-xs text-[#b5aac9] mb-2.5">{u.desc}</p>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex-1 max-w-[160px] h-2 bg-white/15 overflow-hidden">
                                <div
                                  className="h-full bg-gradient-to-r from-[#a855f7] to-[#ff244c] transition-all duration-150"
                                  style={{ width: `${fillPct}%` }}
                                />
                              </div>
                              <button
                                type="button"
                                disabled={maxed || !canAfford}
                                data-ui-interactive="true"
                                onClick={() => onBuyUpgrade(u.key)}
                                className={`cel-btn cut-corner-sm px-3 py-1 font-mono-hud text-[11px] font-bold tracking-wider ${
                                  maxed
                                    ? 'bg-white/10 text-[#9c91b2] cursor-default'
                                    : canAfford
                                      ? 'bg-[#a855f7] hover:bg-[#b96eff] text-white cursor-pointer'
                                      : 'bg-white/10 text-[#867c9c] cursor-not-allowed'
                                }`}
                              >
                                {maxed ? 'CAP REACHED' : `EVOLVE (${cost.toLocaleString()} CC)`}
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {/* Infinite Limit Break (+7 Max Tier Cap for 150,000 Cel Chaos!) */}
                      <div className="bg-[#1e0b24] border border-[#fbbf24]/55 cut-corner-sm p-3.5">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-display font-extrabold italic text-lg tracking-wider text-[#fde68a]">
                            LIMIT BREAK (+{UPGRADE_CAP_STEP} TIER CAP)
                          </span>
                          <span className="font-mono-hud text-[10px] font-bold text-[#ff8fa3]">
                            CAP: {upgradeCap} → {upgradeCap + UPGRADE_CAP_STEP}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#e9d5ff] mb-2.5">
                          Permanently unlock +{UPGRADE_CAP_STEP} extra tiers for EVERY power track — repeatable forever for infinite Cel scaling!
                        </p>
                        <button
                          type="button"
                          disabled={!canAffordLimitBreak}
                          data-limit-break-btn="true"
                          data-ui-interactive="true"
                          onClick={onBuyLimitBreak}
                          className={`cel-btn w-full cut-corner-sm py-2 font-mono-hud text-[11px] font-bold tracking-[0.12em] uppercase ${
                            canAffordLimitBreak
                              ? 'bg-gradient-to-r from-[#d97706] via-[#f59e0b] to-[#ff244c] text-white cursor-pointer'
                              : 'bg-white/10 text-[#8e84a3] cursor-not-allowed'
                          }`}
                        >
                          UNLOCK +{UPGRADE_CAP_STEP} TIERS · {LIMIT_BREAK_COST.toLocaleString()} CEL CHAOS (CC)
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <h3 className="font-mono-hud text-xs tracking-[0.2em] text-[#c4b5fd] uppercase mb-3">
                      5-ISLAND FAST TRAVEL
                    </h3>
                    <div className="flex flex-col gap-2.5">
                      {DISTRICTS.map((d) => (
                        <div
                          key={d.id}
                          className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5 flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="font-display font-bold text-lg tracking-wider text-white">
                              {d.id}
                            </div>
                            <div className="font-mono-hud text-[10px] text-[#b5aac9] uppercase">
                              {d.tag}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-ui-interactive="true"
                            onClick={() => {
                              onTeleportDistrict(d.id);
                              onClose();
                            }}
                            className="cel-btn cut-corner-sm bg-[#2b1e42] hover:bg-[#a855f7] text-white font-mono-hud text-[11px] font-bold tracking-wider px-3.5 py-1.5 cursor-pointer"
                          >
                            FAST TRAVEL
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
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
  quality: QualityPreset;
  graphics: GraphicsSettings;
  upgrades: UpgradeState;
  upgradeCap: number;
  atmosphere: AtmospherePreset;
  weather: WeatherType;
  weatherAuto: boolean;
  isFirstPerson: boolean;
  muted: boolean;
  mobileControlsMode: MobileControlsMode;
  mobileHudScale: number;
  screenOrientation: ScreenOrientationMode;
  difficulty: DifficultyMode;
  allowInfiniteTerrain: boolean;
  superLaserUnlocked: boolean;
  superLaserUnlockCost: number;
  shadowCelUnlocked: boolean;
  chaosPoints: number;
  autoHideHud: boolean;
  hudAlwaysShow: HudAlwaysShowMap;
  hardwareSummary?: string;
  /** Chronicle metadata for the SAVE tab (3 slots, empty included). */
  saveSlots?: SaveSlotMeta[];
  /** Slot the engine autosaves into (highlighted in the SAVE tab). */
  activeSaveSlotId?: SaveSlotId | null;
  onLoadSaveSlot?: (id: SaveSlotId) => void;
  onNewSaveSlot?: (id: SaveSlotId) => void;
  onDeleteSaveSlot?: (id: SaveSlotId) => void;
  onSetQuality: (quality: QualityPreset) => void;
  onUpdateGraphics: (partial: Partial<GraphicsSettings>) => void;
  onSetUpgradeLevel: (
    key: keyof UpgradeState,
    level: number,
  ) => void;
  onSetAtmosphere: (preset: AtmospherePreset) => void;
  onSetWeather: (weather: WeatherType | 'auto') => void;
  onToggleView: () => void;
  onTogglePhoto: () => void;
  onToggleMute: () => void;
  onSetMobileControlsMode: (mode: MobileControlsMode) => void;
  onSetMobileHudScale: (scale: number) => void;
  onUnlockCheatCode: (code: string) => boolean;
  onSetScreenOrientation: (mode: ScreenOrientationMode) => void;
  onOpenHudLayoutEditor: () => void;
  onSetDifficulty: (mode: DifficultyMode) => void;
  onSetAllowInfiniteTerrain: (allow: boolean) => void;
  onUnlockSuperLaser: () => void;
  onSetAutoHideHud: (enabled: boolean) => void;
  onSetHudAlwaysShow: (widget: HudWidgetId, alwaysShow: boolean) => void;
  onSetAllHudAlwaysShow: (alwaysShow: boolean) => void;
  onClearProps: () => void;
  onClearAllData: () => void;
  onRemap: (action: keyof KeyBindings, code: string) => void;
  onResetSingleKeybind: (action: keyof KeyBindings) => void;
  onResetAllKeybinds: () => void;
  onClose: () => void;
}

const HUD_PIN_OPTIONS: Array<{ id: HudWidgetId; label: string }> = [
  { id: 'vitals', label: 'VITALITY & SPEED' },
  { id: 'powers', label: 'POWER DOCK' },
  { id: 'minimap', label: 'RADAR & SECTOR' },
  { id: 'mission', label: 'CONQUESTS & ARC' },
  { id: 'heat', label: 'HEAT / BROKEN WORLDS' },
  { id: 'spaceBar', label: 'SPACE / PLANET BAR' },
  { id: 'spaceLabels', label: '3D PLANET TAGS' },
  { id: 'hints', label: 'CONTROL HINTS' },
  { id: 'fps', label: 'FPS COUNTER' },
];

const QUALITY_OPTIONS: Array<{ id: QualityPreset; label: string; desc: string }> = [
  { id: 'low', label: 'LOW', desc: 'Max FPS · 70% Scale · Fast' },
  { id: 'medium', label: 'MED', desc: 'Balanced · 85% Scale · Shadows' },
  { id: 'high', label: 'HIGH', desc: 'Crisp · 100% Scale · HDR Bloom' },
  { id: 'ultra', label: 'ULTRA', desc: 'Cinema · GTAO · Ultra Water' },
  { id: 'max', label: 'MAX', desc: 'Full PBR · Physics Rubble · 1800m Textures' },
  { id: 'custom', label: 'CUSTOM', desc: 'Manual Resolution, Water, Physics & Distance' },
];

const UPGRADE_DOWNTUNE_ROWS: Array<{
  key: keyof UpgradeState;
  label: string;
  hint: string;
}> = [
  { key: 'laserPower', label: 'LASER POWER', hint: 'Beam damage · faster overheating' },
  { key: 'flightThrust', label: 'FLIGHT THRUST', hint: 'Top speed & acceleration' },
  { key: 'armorPlating', label: 'ARMOR PLATING', hint: '+25 max vitality per tier' },
  { key: 'bioDevastation', label: 'BIO DEVASTATION', hint: 'Smash & bio-power damage' },
];

const RES_SCALES: Array<{ val: number; label: string }> = [
  { val: 0.5, label: '50%' },
  { val: 0.67, label: '67%' },
  { val: 0.75, label: '75%' },
  { val: 0.85, label: '85%' },
  { val: 1.0, label: '100%' },
  { val: 1.25, label: '125%' },
];

const KEY_LABELS: Array<{ key: keyof KeyBindings; label: string; group?: 'vehicle' }> = [
  { key: 'forward', label: 'Move Forward' },
  { key: 'backward', label: 'Move Backward' },
  { key: 'left', label: 'Strafe Left' },
  { key: 'right', label: 'Strafe Right' },
  { key: 'jump', label: 'Jump / Hold Super-Jump' },
  { key: 'sprint', label: 'Sprint / Supersonic Boost' },
  { key: 'flight', label: 'Toggle Superman Flight' },
  { key: 'laserEyes', label: 'Twin Laser Eyes (Hold)' },
  { key: 'superLaser', label: 'Super Beam (Hold Alt — -77 CC/177ms)' },
  { key: 'reality', label: 'REALITY — Unmake Everything (After the Being of the End)' },
  { key: 'formCycle', label: 'CYCLE CELESTIAL FORM (Cel → Shadow → Dark → Celestial)' },
  { key: 'creation', label: 'TOTAL CREATION Wheel (Celestial Cel only)' },
  { key: 'tendrils', label: 'Whip Lash (Long-Range)' },
  { key: 'bioSlam', label: 'Smash Shockwave (Homing Leap)' },
  { key: 'devastator', label: 'Thorns Eruption (Targeted)' },
  { key: 'parry', label: 'Parry (Tap) / Kneel Heal (Hold)' },
  { key: 'telekinesis', label: 'Dark Cel Telekinesis (Grab / Hurl)' },
  { key: 'dodge', label: 'Shadow-Step Warp Dodge / Hold CTRL Flying to Charge Warp Boost' },
  { key: 'hijack', label: 'Interact / Start Mission / Hijack / Service' },
  { key: 'warp', label: 'Warp to Aimed Planet / Star / Galaxy (Space)' },
  { key: 'lockOn', label: 'Lock-On / Untarget' },
  { key: 'cameraView', label: '1st / 3rd Person Toggle' },
  { key: 'lookBehind', label: 'Look Behind (On-Foot / Flight)' },
  { key: 'photoMode', label: 'Photo Mode Orbit' },
  { key: 'vehLookLeft', label: 'Vehicle: Look Left (Hold L+R = Look Behind)', group: 'vehicle' },
  { key: 'vehLookRight', label: 'Vehicle: Look Right (Hold L+R = Look Behind)', group: 'vehicle' },
];

export const ControlsModal: React.FC<ControlsModalProps> = ({
  open,
  keybinds,
  quality,
  graphics,
  upgrades,
  upgradeCap,
  atmosphere,
  weather,
  weatherAuto,
  isFirstPerson,
  muted,
  mobileControlsMode,
  mobileHudScale,
  screenOrientation,
  difficulty,
  allowInfiniteTerrain,
  superLaserUnlocked,
  superLaserUnlockCost,
  shadowCelUnlocked,
  chaosPoints,
  autoHideHud,
  hudAlwaysShow,
  hardwareSummary,
  saveSlots = [],
  activeSaveSlotId = null,
  onLoadSaveSlot,
  onNewSaveSlot,
  onDeleteSaveSlot,
  onSetQuality,
  onUpdateGraphics,
  onSetUpgradeLevel,
  onSetAtmosphere,
  onSetWeather,
  onToggleView,
  onTogglePhoto,
  onToggleMute,
  onSetMobileControlsMode,
  onSetMobileHudScale,
  onUnlockCheatCode,
  onSetScreenOrientation,
  onOpenHudLayoutEditor,
  onSetDifficulty,
  onSetAllowInfiniteTerrain,
  onUnlockSuperLaser,
  onSetAutoHideHud,
  onSetHudAlwaysShow,
  onSetAllHudAlwaysShow,
  onClearProps,
  onClearAllData,
  onRemap,
  onResetSingleKeybind,
  onResetAllKeybinds,
  onClose,
}) => {
  const [tab, setTab] = useState<'graphics' | 'display' | 'save' | 'world' | 'mobile' | 'keybinds'>('graphics');
  const [listening, setListening] = useState<keyof KeyBindings | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [renderDistDraft, setRenderDistDraft] = useState(String(Math.round(graphics.renderDistance)));
  const [textureDistDraft, setTextureDistDraft] = useState(String(Math.round(graphics.textureRenderDistance)));
  const [cheatCodeDraft, setCheatCodeDraft] = useState('');
  const [cheatCodeStatus, setCheatCodeStatus] = useState<'idle' | 'ok' | 'bad'>('idle');
  const confirmBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRenderDistDraft(String(Math.round(graphics.renderDistance)));
  }, [graphics.renderDistance]);

  useEffect(() => {
    setTextureDistDraft(String(Math.round(graphics.textureRenderDistance)));
  }, [graphics.textureRenderDistance]);

  const commitRenderDistanceDraft = () => {
    const next = parseGraphicsDistanceInput(renderDistDraft, 320, 100000, Math.round(graphics.renderDistance));
    setRenderDistDraft(String(next));
    if (next !== Math.round(graphics.renderDistance)) {
      onUpdateGraphics({ renderDistance: next });
    }
  };

  const commitTextureDistanceDraft = () => {
    const next = parseGraphicsDistanceInput(textureDistDraft, 200, 10000, Math.round(graphics.textureRenderDistance));
    setTextureDistDraft(String(next));
    if (next !== Math.round(graphics.textureRenderDistance)) {
      onUpdateGraphics({ textureRenderDistance: next });
    }
  };

  useEffect(() => {
    if (confirmReset) {
      confirmBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [confirmReset]);

  // Capture BOTH Keyboard AND Gaming Mouse buttons (Mouse0..Mouse5) cleanly!
  useEffect(() => {
    if (!listening) return;
    let armed = false;
    const rafId = window.requestAnimationFrame(() => {
      armed = true;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setListening(null);
        return;
      }
      onRemap(listening, e.code);
      setListening(null);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (!armed) return;
      e.preventDefault();
      e.stopPropagation();
      const btnCode = `Mouse${e.button}`;
      onRemap(listening, btnCode);
      setListening(null);
    };

    const blockMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('contextmenu', blockMenu, true);
    window.addEventListener('auxclick', blockMenu, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('contextmenu', blockMenu, true);
      window.removeEventListener('auxclick', blockMenu, true);
    };
  }, [listening, onRemap]);

  if (!open) return null;

  const activeQualityMeta = QUALITY_OPTIONS.find((q) => q.id === quality) ?? QUALITY_OPTIONS[2];

  return (
    <div
      data-modal-backdrop="settings"
      onClick={() => {
        if (listening) {
          setListening(null);
        } else {
          onClose();
        }
      }}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/78 p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="villain-panel cut-corner w-full max-w-3xl max-h-[92vh] sm:max-h-[88vh] flex flex-col overflow-hidden p-4 sm:p-6 [@media(max-height:500px)]:p-3"
      >
        {/* Pinned Top Header with Always-Visible Top-Right DONE Button */}
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5 mb-3 shrink-0">
          <div>
            <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#c4b5fd] uppercase">
              SYSTEM CONFIGURATION
            </div>
            <h2 className="font-display font-extrabold italic text-xl sm:text-3xl tracking-[0.08em] text-white">
              SETTINGS, GRAPHICS &amp; CONTROLS
            </h2>
          </div>
          <button
            type="button"
            data-settings-done="true"
            data-ui-interactive="true"
            onClick={() => {
              setListening(null);
              setConfirmReset(false);
              onClose();
            }}
            className="cel-btn cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] px-4 py-1.5 font-mono-hud text-xs font-bold text-white cursor-pointer shrink-0"
          >
            DONE
          </button>
        </div>

        {/* Left Sidebar Tabs + Right Sub-Settings Panel */}
        <div className="flex flex-col sm:flex-row flex-1 min-h-0 gap-3 sm:gap-4">
          <div
            className="sm:w-44 md:w-48 shrink-0 flex flex-row sm:flex-col gap-1.5 overflow-x-auto sm:overflow-y-auto border-b sm:border-b-0 sm:border-r border-white/10 pb-2 sm:pb-0 sm:pr-3"
            role="tablist"
            data-settings-sidebar="true"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'graphics'}
              data-ui-interactive="true"
              onClick={() => setTab('graphics')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'graphics'
                  ? 'bg-[#38bdf8] text-[#07060d]'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              GRAPHICS
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'display'}
              data-ui-interactive="true"
              onClick={() => setTab('display')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'display'
                  ? 'bg-[#38bdf8] text-[#07060d]'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              DISPLAY &amp; HUD
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'save'}
              data-ui-interactive="true"
              onClick={() => setTab('save')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'save'
                  ? 'bg-[#38bdf8] text-[#07060d]'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              SAVE SLOTS
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'world'}
              data-ui-interactive="true"
              onClick={() => setTab('world')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'world'
                  ? 'bg-[#a855f7] text-white'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              WORLD
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'mobile'}
              data-ui-interactive="true"
              onClick={() => setTab('mobile')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'mobile'
                  ? 'bg-[#34d399] text-[#052e16]'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              MOBILE &amp; TOUCH
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'keybinds'}
              data-ui-interactive="true"
              onClick={() => setTab('keybinds')}
              className={`cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[11px] font-bold tracking-wider text-left whitespace-nowrap sm:whitespace-normal cursor-pointer shrink-0 ${
                tab === 'keybinds'
                  ? 'bg-[#ff244c] text-white'
                  : 'bg-[#171229] text-[#c7bddb] hover:text-white border border-white/10'
              }`}
            >
              KEYBINDS &amp; MOUSE
            </button>

            <div className="hidden sm:block mt-auto pt-3 border-t border-white/10 font-mono-hud text-[9.5px] text-[#9d91b5] uppercase space-y-1">
              <div>PRESET: {quality.toUpperCase()}</div>
              <div>SCALE: {Math.round(graphics.resolutionScale * 100)}%</div>
              <div>ORIENT: {screenOrientation.toUpperCase()}</div>
            </div>
          </div>

          {/* Scrollable Sub-Settings Right Panel */}
          <div className="cel-scroll-pane flex-1 min-w-0 overflow-y-auto pr-1 space-y-4">
            {/* ==================== TAB 1/2: GRAPHICS + DISPLAY ==================== */}
            {(tab === 'graphics' || tab === 'display') && (
              <>
                <div
                  data-super-laser-unlock="true"
                  className="bg-[#120e21] border border-[#38bdf8]/40 cut-corner-sm p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-mono-hud text-xs font-bold tracking-[0.18em] text-[#7dd3fc] uppercase">
                      SUPER BEAM · HOLD ALT
                    </div>
                    <p className="text-[11px] text-[#b5aac9] mt-0.5">
                      {superLaserUnlocked
                        ? 'OWNED — hold Alt to fire the form-colored hyper beam (-77 CC / 177 ms).'
                        : shadowCelUnlocked
                          ? `Unlocked for purchase after Shadow Cel. One-time cost: ${superLaserUnlockCost.toLocaleString()} CC.`
                          : 'LOCKED — defeat Shadow Cel to make the Super Beam purchasable.'}
                    </p>
                  </div>
                  {!superLaserUnlocked && (
                    <button
                      type="button"
                      data-ui-interactive="true"
                      disabled={!shadowCelUnlocked || chaosPoints < superLaserUnlockCost}
                      onClick={() => onUnlockSuperLaser()}
                      className="cel-btn cut-corner-sm px-3 py-2 font-mono-hud text-[10px] font-bold tracking-[0.14em] uppercase cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed bg-[#0b2b42] hover:bg-[#104366] border border-[#38bdf8]/70 text-[#c7f0ff]"
                    >
                      {!shadowCelUnlocked
                        ? 'DEFEAT SHADOW CEL'
                        : chaosPoints < superLaserUnlockCost
                          ? `NEED ${(superLaserUnlockCost - chaosPoints).toLocaleString()} CC`
                          : `UNLOCK — ${superLaserUnlockCost.toLocaleString()} CC`}
                    </button>
                  )}
                  {superLaserUnlocked && (
                    <span className="font-mono-hud text-[10px] font-bold tracking-[0.16em] uppercase text-[#34d399]">
                      OWNED
                    </span>
                  )}
                </div>

                <div
                  data-upgrade-downtune="true"
                  className="bg-[#120e21] border border-[#fbbf24]/40 cut-corner-sm p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-mono-hud text-xs font-bold tracking-[0.18em] text-[#fde68a] uppercase">
                        CEL POWER · DOWN-TUNE
                      </div>
                      <p className="text-[11px] text-[#b5aac9] mt-0.5">
                        Lower any upgrade tier to slow Cel back down. You keep the purchased tiers
                        and can raise them again at any time.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-ui-interactive="true"
                      onClick={() => {
                        (Object.keys(upgrades) as Array<keyof UpgradeState>).forEach((key) =>
                          onSetUpgradeLevel(key, 0),
                        );
                      }}
                      className="cut-corner-sm border border-[#fbbf24]/45 bg-[#2a1a10] hover:bg-[#4a2a12] px-2.5 py-1 font-mono-hud text-[10px] font-bold tracking-wider text-[#fde68a] cursor-pointer"
                    >
                      RESET ALL TO 0
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {UPGRADE_DOWNTUNE_ROWS.map((row) => {
                      const lvl = upgrades[row.key];
                      return (
                        <div
                          key={row.key}
                          data-upgrade-downtune-row={row.key}
                          className="bg-[#1a142e] border border-white/10 cut-corner-sm px-2.5 py-2 flex items-center gap-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-mono-hud text-[10px] font-bold tracking-[0.12em] text-white uppercase">
                              {row.label}
                            </div>
                            <div className="font-mono-hud text-[8px] text-[#9d91b5] uppercase truncate">
                              {row.hint}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-ui-interactive="true"
                            aria-label={`Lower ${row.label}`}
                            disabled={lvl <= 0}
                            onClick={() => onSetUpgradeLevel(row.key, lvl - 1)}
                            className="w-8 h-8 shrink-0 cut-corner-sm border border-white/20 bg-[#251b3d] hover:bg-[#3a2a5c] disabled:opacity-30 text-white font-mono-hud text-lg font-bold cursor-pointer"
                          >
                            −
                          </button>
                          <div className="w-12 shrink-0 text-center font-mono-hud text-sm font-bold text-[#fde68a] tabular-nums">
                            {lvl}
                            <span className="text-[8px] text-[#9d91b5]">/{upgradeCap}</span>
                          </div>
                          <button
                            type="button"
                            data-ui-interactive="true"
                            aria-label={`Raise ${row.label}`}
                            disabled={lvl >= upgradeCap}
                            onClick={() => onSetUpgradeLevel(row.key, lvl + 1)}
                            className="w-8 h-8 shrink-0 cut-corner-sm border border-white/20 bg-[#251b3d] hover:bg-[#3a2a5c] disabled:opacity-30 text-white font-mono-hud text-lg font-bold cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="font-mono-hud text-xs font-bold tracking-[0.18em] text-[#e9d5ff] uppercase">
                      QUALITY PRESET
                    </span>
                    <span className="font-mono-hud text-[10px] text-[#38bdf8] uppercase">
                      {activeQualityMeta.desc}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                    {QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-quality-preset={opt.id}
                        data-ui-interactive="true"
                        onClick={() => onSetQuality(opt.id)}
                        className={`cel-btn cut-corner-sm py-2 font-mono-hud text-[11px] font-bold tracking-wider cursor-pointer ${
                          quality === opt.id
                            ? opt.id === 'max'
                              ? 'bg-gradient-to-r from-[#ff244c] to-[#a855f7] text-white'
                              : 'bg-[#a855f7] text-white'
                            : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

              {/* Display/HUD-only sub-settings */}
              {tab === 'display' && (
                <>
              {/* GTA 6-Style Immersive Dynamic Auto-Hide HUD + Always-Show Overrides */}
              <div className="bg-[#120e21] border border-[#c084fc]/40 cut-corner-sm p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#e9d5ff] uppercase">
                      DYNAMIC AUTO-HIDE HUD (IMMERSIVE)
                    </div>
                    <p className="text-[11px] text-[#b5aac9] mt-0.5">
                      Cleanly fades idle interface panels after 3.5s, waking them automatically on damage, combat, heat, or warp — pin any interface below to always show.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoHideHud}
                    data-auto-hide-hud-toggle="true"
                    data-ui-interactive="true"
                    onClick={() => onSetAutoHideHud(!autoHideHud)}
                    className={`cel-btn cut-corner-sm px-4 py-1.5 font-mono-hud text-[11px] font-bold uppercase cursor-pointer shrink-0 ${
                      autoHideHud
                        ? 'bg-[#38bdf8] text-[#07060d]'
                        : 'bg-[#21193a] text-[#cfc5e3] border border-white/15'
                    }`}
                  >
                    {autoHideHud ? 'AUTO-HIDE: ON' : 'AUTO-HIDE: OFF'}
                  </button>
                </div>

                {autoHideHud && (
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
                        ALWAYS SHOW INTERFACES (OVERRIDES)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-hud-pin-none="true"
                          data-ui-interactive="true"
                          onClick={() => onSetAllHudAlwaysShow(false)}
                          className="cut-corner-sm bg-[#1c1530] hover:bg-[#2c214a] border border-white/10 px-2 py-0.5 font-mono-hud text-[9.5px] font-bold text-[#cfc5e3] uppercase cursor-pointer"
                        >
                          CLEAR PINS
                        </button>
                        <button
                          type="button"
                          data-hud-pin-all="true"
                          data-ui-interactive="true"
                          onClick={() => onSetAllHudAlwaysShow(true)}
                          className="cut-corner-sm bg-[#1c1530] hover:bg-[#2c214a] border border-white/10 px-2 py-0.5 font-mono-hud text-[9.5px] font-bold text-[#7dd3fc] uppercase cursor-pointer"
                        >
                          PIN ALL
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {HUD_PIN_OPTIONS.map((opt) => {
                        const pinned = Boolean(hudAlwaysShow[opt.id]);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="switch"
                            aria-checked={pinned}
                            data-hud-pin={opt.id}
                            data-ui-interactive="true"
                            onClick={() => onSetHudAlwaysShow(opt.id, !pinned)}
                            className={`cel-btn cut-corner-sm px-2.5 py-1.5 font-mono-hud text-[10px] font-bold uppercase text-left flex items-center justify-between gap-1.5 cursor-pointer ${
                              pinned
                                ? 'bg-[#a855f7] text-white border border-white/35'
                                : 'bg-[#19132c] text-[#bfb5d4] hover:bg-[#261c42] border border-white/10'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="shrink-0 text-[9px] opacity-90">{pinned ? 'PIN' : 'AUTO'}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
                </>
              )}

              {/* Resolution Scaling (Biggest FPS Lever) — graphics only */}
              {tab === 'graphics' && (
              <div className="bg-[#120e21] border border-[#38bdf8]/35 cut-corner-sm p-3.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
                    RENDER RESOLUTION SCALE
                  </span>
                  <span className="font-mono-hud text-xs font-bold text-white">
                    {Math.round(graphics.resolutionScale * 100)}%
                  </span>
                </div>
                <p className="text-[11px] text-[#b5aac9] mb-2.5">
                  Scales internal GPU pixel count (50% renders 4x fewer pixels for huge FPS gains while keeping HUD sharp).
                </p>
                <div className="grid grid-cols-6 gap-1.5">
                  {RES_SCALES.map((r) => (
                    <button
                      key={r.val}
                      type="button"
                      data-ui-interactive="true"
                      onClick={() => onUpdateGraphics({ resolutionScale: r.val })}
                      className={`cut-corner-sm py-1.5 font-mono-hud text-xs font-bold cursor-pointer ${
                        Math.abs(graphics.resolutionScale - r.val) < 0.03
                          ? 'bg-[#38bdf8] text-[#07060d]'
                          : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <div className="mt-3 pt-2.5 border-t border-white/10">
                  <div className="font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#7dd3fc] uppercase mb-1.5">
                    QUICK RESOLUTION (TARGET HEIGHT)
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: '720P', height: 720 },
                      { label: '900P', height: 900 },
                      { label: '1080P', height: 1080 },
                      { label: 'NATIVE', height: null },
                    ].map((preset) => {
                      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;
                      const dpr =
                        typeof window !== 'undefined'
                          ? Math.min(window.devicePixelRatio || 1, 1.5)
                          : 1;
                      const targetScale =
                        preset.height === null
                          ? 1
                          : Math.max(
                              0.5,
                              Math.min(1.25, preset.height / Math.max(1, viewportH * dpr)),
                            );
                      const active = Math.abs(graphics.resolutionScale - targetScale) < 0.03;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          data-ui-interactive="true"
                          data-resolution-preset={preset.label}
                          onClick={() =>
                            onUpdateGraphics({
                              resolutionScale: Math.round(targetScale * 100) / 100,
                            })
                          }
                          className={`cut-corner-sm py-1.5 font-mono-hud text-[10px] font-bold cursor-pointer ${
                            active
                              ? 'bg-[#fde68a] text-[#1b1204]'
                              : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                          }`}
                          title={`Approx. ${preset.height ? `${preset.height}p` : 'native'} internal render height`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              )}

              {/* GUI scale (shared with the mobile layout editor's ALL SCALE) */}
              {tab === 'display' && (
              <div className="bg-[#120e21] border border-[#c084fc]/35 cut-corner-sm p-3.5">
                <label className="block">
                  <div className="flex justify-between font-mono-hud text-[11px] text-[#e9d5ff] mb-1">
                    <span>CHANGE GUI SIZE</span>
                    <span className="text-white font-bold">{Math.round(mobileHudScale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Change GUI Size"
                    data-gui-size-slider="true"
                    data-ui-interactive="true"
                    min={65}
                    max={145}
                    step={5}
                    value={Math.round(mobileHudScale * 100)}
                    onChange={(e) => onSetMobileHudScale(Number(e.target.value) / 100)}
                    className="w-full accent-[#c084fc] cursor-pointer"
                  />
                  <p className="text-[10px] text-[#b5aac9] mt-1">
                    Scales mobile controls, vitality, and top-left notifications together (65–145%).
                  </p>
                </label>
              </div>
              )}

              {tab === 'display' && (
                <div className="bg-[#120e21] border border-[#38bdf8]/35 cut-corner-sm p-3.5 space-y-3">
                  <div>
                    <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
                      SOLAR SYSTEM DISPLAY
                    </div>
                    <p className="text-[10px] text-[#b5aac9] mt-0.5">
                      Visual toggles for orbital guides and celestial object name tags.
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
                    <div>
                      <div className="font-mono-hud text-[11px] text-[#7dd3fc] uppercase">
                        SHOW PLANETARY ORBIT LINES
                      </div>
                      <div className="text-[10px] text-[#b5aac9]">
                        Renders Keplerian orbital ellipses for Solar System &amp; outer star systems in Space.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={graphics.showOrbitLines}
                      data-orbit-lines-toggle="true"
                      data-ui-interactive="true"
                      onClick={() => onUpdateGraphics({ showOrbitLines: !graphics.showOrbitLines })}
                      className={`cut-corner-sm px-4 py-1.5 font-mono-hud text-[11px] font-bold uppercase cursor-pointer shrink-0 ${
                        graphics.showOrbitLines
                          ? 'bg-[#38bdf8] text-[#07060d]'
                          : 'bg-[#21193a] text-[#cfc5e3] border border-white/15'
                      }`}
                    >
                      {graphics.showOrbitLines ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
                    <div>
                      <div className="font-mono-hud text-[11px] text-[#7dd3fc] uppercase">
                        SHOW CELESTIAL OBJECT NAMES
                      </div>
                      <div className="text-[10px] text-[#b5aac9]">
                        Toggles planet, moon, star, and galaxy name tags for a clean minimal deep-space view.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={graphics.showBodyLabels}
                      data-body-labels-toggle="true"
                      data-ui-interactive="true"
                      onClick={() => onUpdateGraphics({ showBodyLabels: !graphics.showBodyLabels })}
                      className={`cut-corner-sm px-4 py-1.5 font-mono-hud text-[11px] font-bold uppercase cursor-pointer shrink-0 ${
                        graphics.showBodyLabels
                          ? 'bg-[#38bdf8] text-[#07060d]'
                          : 'bg-[#21193a] text-[#cfc5e3] border border-white/15'
                      }`}
                    >
                      {graphics.showBodyLabels ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
              )}

              {/* Custom Sliders: FOV, Render Distance, Bloom, Crowd Density */}
              {tab === 'graphics' && (
              <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5 space-y-3.5">
                <div className="font-mono-hud text-xs font-bold tracking-[0.18em] text-[#e9d5ff] uppercase">
                  CUSTOM ENGINE TUNING
                </div>

                <label className="block">
                  <div className="flex justify-between font-mono-hud text-[11px] text-[#d8c9f0] mb-1">
                    <span>FIELD OF VIEW (FOV)</span>
                    <span className="text-white font-bold">{Math.round(graphics.fov)}°</span>
                  </div>
                  <input
                    type="range"
                    min={22}
                    max={144}
                    step={1}
                    value={Math.round(graphics.fov)}
                    onChange={(e) => onUpdateGraphics({ fov: Number(e.target.value) })}
                    className="w-full accent-[#a855f7] cursor-pointer"
                  />
                </label>

                <div className="block">
                  <div className="flex items-center justify-between gap-2 font-mono-hud text-[11px] text-[#d8c9f0] mb-1">
                    <span>RENDER DISTANCE (WORLD HORIZON)</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="Custom Render Distance (meters)"
                        data-render-distance-input="true"
                        data-ui-interactive="true"
                        value={renderDistDraft}
                        onChange={(e) => setRenderDistDraft(e.target.value)}
                        onBlur={commitRenderDistanceDraft}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            commitRenderDistanceDraft();
                            (e.target as HTMLInputElement).blur();
                          } else if (e.key === 'Escape') {
                            setRenderDistDraft(String(Math.round(graphics.renderDistance)));
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        placeholder="320-100000"
                        className="w-24 px-2 py-0.5 bg-[#090712] border border-[#38bdf8]/45 cut-corner-sm font-mono-hud text-[11px] font-bold text-white text-right focus:outline-none focus:border-[#38bdf8]"
                      />
                      <span className="text-[#7dd3fc] font-bold text-[10.5px]">
                        ({Math.round(graphics.renderDistance).toLocaleString()}m)
                      </span>
                    </div>
                  </div>
                  <div className="text-[10px] text-[#7dd3fc] mb-1.5">
                    Type any value (320–100000m or e.g. 25km) or drag slider · Space mode multiplies x100 ({(computeSpaceRenderDistance(graphics.renderDistance) / 1000).toLocaleString()} km frustum).
                  </div>
                  <input
                    type="range"
                    aria-label="Render Distance"
                    data-render-distance-slider="true"
                    min={320}
                    max={100000}
                    step={40}
                    value={Math.round(graphics.renderDistance)}
                    onChange={(e) => onUpdateGraphics({ renderDistance: Number(e.target.value) })}
                    className="w-full accent-[#38bdf8] cursor-pointer"
                  />
                  <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                    {[
                      { val: 960, label: '960m' },
                      { val: 2400, label: '2.4 km' },
                      { val: 25000, label: '25 km' },
                      { val: 100000, label: '100 km MAX' },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        data-render-distance-preset={preset.val}
                        data-ui-interactive="true"
                        onClick={() => onUpdateGraphics({ renderDistance: preset.val })}
                        className={`cut-corner-sm py-1 font-mono-hud text-[9.5px] font-bold uppercase cursor-pointer ${
                          Math.abs(graphics.renderDistance - preset.val) < 100
                            ? 'bg-[#38bdf8] text-[#07060d]'
                            : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="block">
                  <div className="flex items-center justify-between gap-2 font-mono-hud text-[11px] text-[#d8c9f0] mb-1">
                    <span>BUILDING TEXTURE DETAIL DISTANCE</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="Custom Building Distance (meters)"
                        data-texture-distance-input="true"
                        data-ui-interactive="true"
                        value={textureDistDraft}
                        onChange={(e) => setTextureDistDraft(e.target.value)}
                        onBlur={commitTextureDistanceDraft}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            commitTextureDistanceDraft();
                            (e.target as HTMLInputElement).blur();
                          } else if (e.key === 'Escape') {
                            setTextureDistDraft(String(Math.round(graphics.textureRenderDistance)));
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        placeholder="200-10000"
                        className="w-24 px-2 py-0.5 bg-[#090712] border border-[#38bdf8]/45 cut-corner-sm font-mono-hud text-[11px] font-bold text-white text-right focus:outline-none focus:border-[#38bdf8]"
                      />
                      <span className="text-white font-bold text-[10.5px]">
                        ({Math.round(graphics.textureRenderDistance).toLocaleString()}m)
                      </span>
                    </div>
                  </div>
                  <div className="text-[10px] text-[#b5aac9] mb-1">
                    Type any custom value (200–10000m) or drag slider · Keeps skyscrapers &amp; city structures crisp without blurry proxy textures.
                  </div>
                  <input
                    type="range"
                    aria-label="Building Texture Detail Distance"
                    data-texture-distance-slider="true"
                    min={200}
                    max={10000}
                    step={100}
                    value={Math.round(graphics.textureRenderDistance)}
                    onChange={(e) => onUpdateGraphics({ textureRenderDistance: Number(e.target.value) })}
                    className="w-full accent-[#38bdf8] cursor-pointer"
                  />
                </div>

                <label className="block">
                  <div className="flex justify-between font-mono-hud text-[11px] text-[#d8c9f0] mb-1">
                    <span>BLOOM INTENSITY</span>
                    <span className="text-white font-bold">{Math.round(graphics.bloomIntensity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={85}
                    step={5}
                    value={Math.round(graphics.bloomIntensity * 100)}
                    onChange={(e) => onUpdateGraphics({ bloomIntensity: Number(e.target.value) / 100 })}
                    className="w-full accent-[#ff244c] cursor-pointer"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between font-mono-hud text-[11px] text-[#d8c9f0] mb-1">
                    <span>TRAFFIC &amp; CITIZEN DENSITY</span>
                    <span className="text-white font-bold">{Math.round(graphics.crowdDensity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(graphics.crowdDensity * 100)}
                    onChange={(e) => onUpdateGraphics({ crowdDensity: Number(e.target.value) / 100 })}
                    className="w-full accent-[#a855f7] cursor-pointer"
                  />
                </label>

                {/* Water Quality & Destruction Physics (Buildings + Cars) */}
                <div className="grid sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <div className="font-mono-hud text-[11px] text-[#7dd3fc] mb-1.5">WATER SHADER QUALITY</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['standard', 'high', 'ultra'] as const).map((wq) => (
                        <button
                          key={wq}
                          type="button"
                          data-water-quality={wq}
                          data-ui-interactive="true"
                          onClick={() => onUpdateGraphics({ waterQuality: wq })}
                          className={`cut-corner-sm py-1.5 font-mono-hud text-[10px] font-bold uppercase cursor-pointer ${
                            graphics.waterQuality === wq
                              ? 'bg-[#0284c7] text-white'
                              : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                          }`}
                        >
                          {wq === 'standard' ? 'STD' : wq}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono-hud text-[11px] text-[#fda4af] mb-1.5">DESTRUCTION PHYSICS</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'optimized', label: 'OPTIMIZED' },
                          { id: 'physics', label: 'PHYSICS RUBBLE' },
                        ] as const
                      ).map((dp) => (
                        <button
                          key={dp.id}
                          type="button"
                          data-destruction-physics={dp.id}
                          data-ui-interactive="true"
                          onClick={() => onUpdateGraphics({ destructionPhysics: dp.id })}
                          className={`cut-corner-sm py-1.5 font-mono-hud text-[10px] font-bold uppercase cursor-pointer ${
                            graphics.destructionPhysics === dp.id
                              ? 'bg-[#ff244c] text-white'
                              : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                          }`}
                        >
                          {dp.label}
                        </button>
                      ))}
                    </div>
                    <div className="mt-1 text-[10px] text-[#b5aac9] leading-snug">
                      PHYSICS RUBBLE keeps sliced planet halves floating permanently; OPTIMIZED cleans up debris faster.
                    </div>
                  </div>
                </div>

                {/* Ambient Occlusion & Shadow Quality Toggles */}
                <div className="grid sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <div className="font-mono-hud text-[11px] text-[#d8c9f0] mb-1.5">AMBIENT OCCLUSION</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['off', 'low', 'high'] as const).map((ao) => (
                        <button
                          key={ao}
                          type="button"
                          data-ui-interactive="true"
                          onClick={() => onUpdateGraphics({ ambientOcclusion: ao })}
                          className={`cut-corner-sm py-1.5 font-mono-hud text-[11px] font-bold uppercase cursor-pointer ${
                            graphics.ambientOcclusion === ao
                              ? 'bg-[#a855f7] text-white'
                              : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                          }`}
                        >
                          {ao}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono-hud text-[11px] text-[#d8c9f0] mb-1.5">SHADOW QUALITY</div>
                    <div className="grid grid-cols-4 gap-1">
                      {(['off', 'low', 'medium', 'high'] as const).map((sq) => (
                        <button
                          key={sq}
                          type="button"
                          data-ui-interactive="true"
                          onClick={() => onUpdateGraphics({ shadowQuality: sq })}
                          className={`cut-corner-sm py-1.5 font-mono-hud text-[10px] font-bold uppercase cursor-pointer ${
                            graphics.shadowQuality === sq
                              ? 'bg-[#a855f7] text-white'
                              : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                          }`}
                        >
                          {sq === 'medium' ? 'MED' : sq}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Hardware-Adaptive CPU/GPU/RAM Performance & Batching Engine */}
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
                  <div>
                    <div className="font-mono-hud text-[11px] text-[#fde68a] uppercase">
                      ADDITIONAL ENGINE OPTIMIZATION
                    </div>
                    <div className="text-[10px] text-[#b5aac9]">
                      Dynamically balances internal resolution, static chunk batching, and shadow cadence across CPU, GPU, and RAM for smooth FPS.
                    </div>
                    {hardwareSummary && (
                      <div
                        data-hardware-summary="true"
                        className="font-mono-hud text-[9.5px] text-[#7dd3fc] mt-0.5 uppercase tracking-wider"
                      >
                        {hardwareSummary}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={graphics.adaptivePerformance}
                    data-adaptive-perf-toggle="true"
                    data-ui-interactive="true"
                    onClick={() =>
                      onUpdateGraphics({ adaptivePerformance: !graphics.adaptivePerformance })
                    }
                    className={`cel-btn cut-corner-sm px-4 py-1.5 font-mono-hud text-[11px] font-bold uppercase cursor-pointer shrink-0 ${
                      graphics.adaptivePerformance
                        ? 'bg-[#f59e0b] text-[#07060d]'
                        : 'bg-[#21193a] text-[#cfc5e3] border border-white/15'
                    }`}
                  >
                    {graphics.adaptivePerformance ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
              )}
            </>
          )}

          {/* ==================== TAB 3/4: WORLD + MOBILE ==================== */}
          {(tab === 'world' || tab === 'mobile') && (
            <>
              {tab === 'world' && (
                <>
              {/* Difficulty Selector */}
              <div className="bg-[#120e21] border border-[#ff244c]/35 cut-corner-sm p-3.5">
                <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#ff8fa3] uppercase mb-1">
                  DIFFICULTY MODE
                </div>
                <p className="text-[11px] text-[#b5aac9] mb-2.5">
                  Insane Mode scales enemies &amp; bosses to 2.2x HP, 1.95x damage, faster attacks, resets mission &amp; boss health on death, and awards 1.75x Cel Chaos (CC).
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={() => onSetDifficulty('normal')}
                    className={`cel-btn cut-corner-sm py-2 font-mono-hud text-xs font-bold tracking-wider cursor-pointer ${
                      difficulty === 'normal'
                        ? 'bg-[#a855f7] text-white'
                        : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                    }`}
                  >
                    NORMAL
                  </button>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={() => onSetDifficulty('insane')}
                    className={`cel-btn cut-corner-sm py-2 font-mono-hud text-xs font-bold tracking-wider cursor-pointer ${
                      difficulty === 'insane'
                        ? 'bg-[#ff244c] text-white shadow-[0_0_16px_rgba(255,36,76,0.45)]'
                        : 'bg-[#21193a] text-[#fda4af] hover:bg-[#312454]'
                    }`}
                  >
                    INSANE (2.2X BOSSES · 1.75X CC)
                  </button>
                </div>
              </div>

              {/* Skyline & Dynamic Weather */}
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5">
                  <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#e9d5ff] uppercase mb-2">
                    SKYLINE ATMOSPHERE
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'dusk', label: 'Dusk' },
                        { id: 'night_rain', label: 'Night' },
                        { id: 'day', label: 'Day' },
                      ] as Array<{ id: AtmospherePreset; label: string }>
                    ).map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        data-ui-interactive="true"
                        onClick={() => onSetAtmosphere(a.id)}
                        className={`cel-btn cut-corner-sm py-2 font-mono-hud text-[11px] font-bold uppercase cursor-pointer ${
                          atmosphere === a.id
                            ? 'bg-[#a855f7] text-white'
                            : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                        }`}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5">
                  <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#7dd3fc] uppercase mb-2">
                    WEATHER ({weatherAuto ? 'AUTO' : weather.toUpperCase()})
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {(['auto', 'clear', 'fog', 'rain', 'storm'] as const).map((w) => {
                      const active = w === 'auto' ? weatherAuto : !weatherAuto && weather === w;
                      return (
                        <button
                          key={w}
                          type="button"
                          data-ui-interactive="true"
                          onClick={() => onSetWeather(w)}
                          className={`cel-btn cut-corner-sm py-2 font-mono-hud text-[10px] font-bold uppercase cursor-pointer ${
                            active
                              ? 'bg-[#0284c7] text-white'
                              : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                          }`}
                        >
                          {w}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Camera, Photo Mode & Audio */}
              <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5">
                <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#e9d5ff] uppercase mb-2">
                  CAMERA, PHOTO STUDIO & AUDIO
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={onToggleView}
                    className={`cel-btn cut-corner-sm py-2 font-mono-hud text-xs font-bold cursor-pointer ${
                      isFirstPerson
                        ? 'bg-[#a855f7] text-white'
                        : 'bg-[#21193a] text-[#e9d5ff] hover:bg-[#312454]'
                    }`}
                  >
                    VIEW: {isFirstPerson ? '1ST PERSON' : '3RD PERSON'}
                  </button>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={onTogglePhoto}
                    className="cel-btn cut-corner-sm py-2 bg-[#21193a] hover:bg-[#312454] text-[#e9d5ff] font-mono-hud text-xs font-bold cursor-pointer"
                  >
                    PHOTO STUDIO
                  </button>
                  <button
                    type="button"
                    data-ui-interactive="true"
                    onClick={onToggleMute}
                    className={`cel-btn cut-corner-sm py-2 font-mono-hud text-xs font-bold cursor-pointer ${
                      muted
                        ? 'bg-[#ff244c] text-white'
                        : 'bg-[#21193a] text-[#e9d5ff] hover:bg-[#312454]'
                    }`}
                  >
                    AUDIO: {muted ? 'MUTED' : 'ON'}
                  </button>
                </div>
              </div>

                </>
              )}
              {tab === 'mobile' && (
                <>
              {/* Mobile Screen Orientation */}
              <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5 space-y-2">
                <div>
                  <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
                    SCREEN ORIENTATION
                  </div>
                  <p className="text-[11px] text-[#b5aac9] mt-0.5">
                    Lock mobile layout to Landscape, Portrait, or Auto sensor rotation.
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'auto', label: 'AUTO SENSOR' },
                      { id: 'landscape', label: 'LANDSCAPE' },
                      { id: 'portrait', label: 'PORTRAIT' },
                    ] as Array<{ id: ScreenOrientationMode; label: string }>
                  ).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      data-orientation-option={o.id}
                      data-ui-interactive="true"
                      onClick={() => onSetScreenOrientation(o.id)}
                      className={`cel-btn cut-corner-sm py-2 font-mono-hud text-xs font-bold uppercase cursor-pointer ${
                        screenOrientation === o.id
                          ? 'bg-[#38bdf8] text-[#07060d]'
                          : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Mobile Haptic Vibration */}
              <div className="bg-[#120e21] border border-[#34d399]/35 cut-corner-sm p-3.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#6ee7b7] uppercase">
                    HAPTIC VIBRATION
                  </span>
                  <span className="font-mono-hud text-xs font-bold text-white">
                    {Math.round((graphics.hapticsIntensity ?? 0.8) * 100)}%
                  </span>
                </div>
                <p className="text-[11px] text-[#b5aac9] mb-2">
                  Vibrates the phone on jump, punch, swing, laser, parry and flight actions. 0% disables it.
                </p>
                <input
                  type="range"
                  data-haptics-range="true"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round((graphics.hapticsIntensity ?? 0.8) * 100)}
                  onChange={(e) =>
                    onUpdateGraphics({ hapticsIntensity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-[#34d399]"
                />
              </div>

              {/* Mobile Touch Controls */}
              <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#c4b5fd] uppercase">
                      MOBILE TOUCH CONTROLS
                    </div>
                    <p className="text-[11px] text-[#b5aac9] mt-0.5">
                      Choose between Locked Joystick, Unlocked Floating Joystick, or D-Pad, and drag button positions anywhere.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-open-hud-editor="true"
                    data-ui-interactive="true"
                    onClick={() => {
                      setConfirmReset(false);
                      onClose();
                      onOpenHudLayoutEditor();
                    }}
                    className="cel-btn cut-corner-sm bg-[#a855f7] hover:bg-[#b96eff] text-white font-mono-hud text-[11px] font-bold tracking-wider px-3.5 py-2 cursor-pointer shrink-0"
                  >
                    EDIT MOBILE HUD LAYOUT
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['auto', 'on', 'off'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-ui-interactive="true"
                      onClick={() => onSetMobileControlsMode(m)}
                      className={`cel-btn cut-corner-sm py-2 font-mono-hud text-xs font-bold uppercase cursor-pointer ${
                        mobileControlsMode === m
                          ? 'bg-[#38bdf8] text-[#07060d]'
                          : 'bg-[#21193a] text-[#cfc5e3] hover:bg-[#312454]'
                      }`}
                    >
                      {m === 'auto' ? 'AUTO DETECT' : m === 'on' ? 'ALWAYS ON' : 'OFF'}
                    </button>
                  ))}
                </div>
              </div>
                </>
              )}
              {tab === 'world' && (
                <>
              {/* Infinite Procedural Terrain Memory */}
              <div className="bg-[#120e21] border border-[#38bdf8]/35 cut-corner-sm p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
                    UNLIMITED PROCEDURAL TERRAIN
                  </div>
                  <div className="text-[11px] text-[#b5aac9] mt-0.5">
                    When allowed, crossing sideways out of Horizon City streams endless continents automatically with a permanent waypoint back.
                  </div>
                </div>
                <button
                  type="button"
                  data-infinite-terrain-toggle="true"
                  data-ui-interactive="true"
                  onClick={() => onSetAllowInfiniteTerrain(!allowInfiniteTerrain)}
                  className={`cel-btn cut-corner-sm font-mono-hud text-xs font-bold tracking-wider px-4 py-2 cursor-pointer shrink-0 ${
                    allowInfiniteTerrain
                      ? 'bg-[#0891b2] text-white'
                      : 'bg-[#2b1e42] text-[#cfc5e3] hover:bg-[#312454]'
                  }`}
                >
                  {allowInfiniteTerrain ? 'ALLOWED FOREVER' : 'ASK AT CITY EDGE'}
                </button>
              </div>

              {/* World Persistence & Clear Props */}
              <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#fde68a] uppercase">
                    WORLD CLEANUP (5-MIN PERSISTENCE)
                  </div>
                  <div className="text-[11px] text-[#b5aac9] mt-0.5">
                    Wrecked cars, downed NPCs &amp; craters persist for 5 minutes until cleared.
                  </div>
                </div>
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={onClearProps}
                  className="cel-btn cut-corner-sm bg-[#2b1e42] hover:bg-[#ff244c] text-white font-mono-hud text-xs font-bold tracking-wider px-4 py-2 cursor-pointer"
                >
                  CLEAR PROPS
                </button>
              </div>

              {/* Secret keyword entrance for the persistent God Console */}
              <div className="bg-[#120e21] border border-[#fbbf24]/45 cut-corner-sm p-3.5 space-y-2">
                <div>
                  <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#fde68a] uppercase">
                    GOD CONSOLE ACCESS
                  </div>
                  <p className="text-[11px] text-[#b5aac9] mt-0.5">
                    Enter the secret keyword to unlock the permanent cheats console. The keyword is never shown here.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="Secret cheat keyword"
                    data-cheat-keyword-input="true"
                    data-ui-interactive="true"
                    placeholder="Enter secret keyword"
                    value={cheatCodeDraft}
                    onChange={(e) => {
                      setCheatCodeDraft(e.target.value);
                      setCheatCodeStatus('idle');
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        const ok = onUnlockCheatCode(cheatCodeDraft);
                        setCheatCodeStatus(ok ? 'ok' : 'bad');
                        if (ok) setCheatCodeDraft('');
                      }
                    }}
                    className="flex-1 min-w-[170px] px-2.5 py-1.5 bg-[#090712] border border-[#fbbf24]/45 cut-corner-sm font-mono-hud text-[11px] font-bold text-white focus:outline-none focus:border-[#fbbf24]"
                  />
                  <button
                    type="button"
                    data-unlock-cheat-code="true"
                    data-ui-interactive="true"
                    onClick={() => {
                      const ok = onUnlockCheatCode(cheatCodeDraft);
                      setCheatCodeStatus(ok ? 'ok' : 'bad');
                      if (ok) setCheatCodeDraft('');
                    }}
                    className="cut-corner-sm bg-[#f59e0b] hover:bg-[#fbbf24] px-3.5 py-1.5 font-mono-hud text-[11px] font-bold text-[#07060d] uppercase cursor-pointer"
                  >
                    UNLOCK
                  </button>
                </div>
                {cheatCodeStatus !== 'idle' && (
                  <div
                    data-cheat-code-status={cheatCodeStatus}
                    className={`font-mono-hud text-[10px] font-bold uppercase ${
                      cheatCodeStatus === 'ok' ? 'text-[#34d399]' : 'text-[#ff5c7c]'
                    }`}
                  >
                    {cheatCodeStatus === 'ok'
                      ? 'GOD CONSOLE UNLOCKED PERMANENTLY.'
                      : 'KEYWORD REJECTED.'}
                  </div>
                )}
              </div>

              {/* Deep Settings Danger Zone: Clear All Save Data (PC & Mobile) */}
              <div className="bg-[#210912] border border-[#ff244c]/60 cut-corner-sm p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#ff5c7c] uppercase">
                      DANGER ZONE · CLEAR ALL DATA
                    </div>
                    <div className="text-[11px] text-[#fbcfe8] mt-0.5">
                      Permanently wipes all story progress, Villain Arc chapters, Cel Chaos, upgrades, keybinds, mobile layout &amp; cheats (PC + Mobile).
                    </div>
                  </div>
                  {!confirmReset && (
                    <button
                      type="button"
                      data-clear-all-data="true"
                      data-ui-interactive="true"
                      onClick={() => setConfirmReset(true)}
                      className="cel-btn cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] text-white font-mono-hud text-xs font-bold tracking-wider px-4 py-2 cursor-pointer shrink-0"
                    >
                      CLEAR ALL DATA
                    </button>
                  )}
                </div>

                {confirmReset && (
                  <div
                    ref={confirmBoxRef}
                    data-clear-data-confirm-box="true"
                    className="bg-black/65 border border-[#ff244c] p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-mono-hud text-[10.5px] font-bold tracking-wider text-[#fda4af] uppercase">
                      CONFIRM PERMANENT WIPE? THIS CANNOT BE UNDONE.
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-cancel-clear-data="true"
                        data-ui-interactive="true"
                        onClick={() => setConfirmReset(false)}
                        className="cut-corner-sm bg-[#23183d] hover:bg-[#332258] text-white font-mono-hud text-[11px] font-bold px-3 py-1.5 cursor-pointer"
                      >
                        CANCEL
                      </button>
                      <button
                        type="button"
                        data-confirm-clear-data="true"
                        data-ui-interactive="true"
                        onClick={() => {
                          setConfirmReset(false);
                          onClose();
                          onClearAllData();
                        }}
                        className="cut-corner-sm bg-[#dc2626] hover:bg-[#ef4444] text-white font-mono-hud text-[11px] font-bold px-3.5 py-1.5 cursor-pointer"
                      >
                        CONFIRM PERMANENT RESET
                      </button>
                    </div>
                  </div>
                )}
              </div>
                </>
              )}
            </>
          )}

          {/* ==================== TAB 3: SAVE SLOTS / CHRONICLES ==================== */}
          {tab === 'save' && (
            <>
              <div className="bg-[#0b1826] border border-[#38bdf8]/35 cut-corner-sm p-3.5 space-y-1.5">
                <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#7dd3fc] uppercase">
                  CHRONICLES &amp; AUTOSAVE
                </div>
                <p className="text-[11px] leading-relaxed text-[#bfb5d4]">
                  This session autosaves into the slot wearing the cyan{' '}
                  <span className="text-[#7dd3fc] font-bold">AUTOSAVE</span> badge
                  {activeSaveSlotId ? ` (SLOT 0${activeSaveSlotId})` : ''}. LOAD rebuilds the entire world from
                  that chronicle — the page reloads on purpose. Keybinds, graphics, HUD and the touch layout are
                  global, so they follow you between slots; progress, CC, upgrades and form stay per-slot.
                </p>
              </div>

              <div className="grid gap-2" data-save-slots="settings">
                {saveSlots.length > 0 ? (
                  saveSlots.map((meta) => (
                    <SaveSlotRow
                      key={meta.id}
                      meta={meta}
                      onLoadSlot={(id) => onLoadSaveSlot?.(id)}
                      onNewSlot={(id) => onNewSaveSlot?.(id)}
                      onDeleteSlot={(id) => onDeleteSaveSlot?.(id)}
                    />
                  ))
                ) : (
                  <div className="font-mono-hud text-[10px] tracking-[0.14em] text-[#6f6588] uppercase">
                    NO SLOT STORAGE AVAILABLE IN THIS BROWSER CONTEXT
                  </div>
                )}
              </div>

              <div className="bg-[#120e21] border border-white/10 cut-corner-sm p-3.5 space-y-1">
                <div className="font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#c4b5fd] uppercase">
                  SLOT RULES
                </div>
                <div className="text-[11px] text-[#a79bb8]">
                  NEW — replaces that slot with a fresh chronicle while keeping your controls.
                </div>
                <div className="text-[11px] text-[#a79bb8]">
                  DELETE — asks once, then permanently wipes that chronicle (progress, CC and form).
                </div>
              </div>

              {/* Danger zone mirror: the full wipe also clears every slot. */}
              <div className="bg-[#210912] border border-[#ff244c]/60 cut-corner-sm p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-mono-hud text-xs font-bold tracking-[0.16em] text-[#ff5c7c] uppercase">
                      DANGER ZONE · CLEAR ALL DATA
                    </div>
                    <div className="text-[11px] text-[#fbcfe8] mt-0.5">
                      Wipes every save slot, all story progress, Cel Chaos, upgrades, keybinds, mobile layout &amp;
                      cheats (PC + Mobile).
                    </div>
                  </div>
                  {!confirmReset && (
                    <button
                      type="button"
                      data-clear-all-data-slots="true"
                      data-ui-interactive="true"
                      onClick={() => setConfirmReset(true)}
                      className="cel-btn cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] text-white font-mono-hud text-xs font-bold tracking-wider px-4 py-2 cursor-pointer shrink-0"
                    >
                      CLEAR ALL DATA
                    </button>
                  )}
                </div>
                {confirmReset && (
                  <div
                    data-clear-data-confirm-box="slots"
                    className="bg-black/65 border border-[#ff244c] p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-mono-hud text-[10.5px] font-bold tracking-wider text-[#fda4af] uppercase">
                      CONFIRM PERMANENT WIPE OF EVERY SLOT? THIS CANNOT BE UNDONE.
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-cancel-clear-data="slots"
                        data-ui-interactive="true"
                        onClick={() => setConfirmReset(false)}
                        className="cut-corner-sm bg-[#23183d] hover:bg-[#332258] text-white font-mono-hud text-[11px] font-bold px-3 py-1.5 cursor-pointer"
                      >
                        CANCEL
                      </button>
                      <button
                        type="button"
                        data-confirm-clear-data="slots"
                        data-ui-interactive="true"
                        onClick={() => {
                          setConfirmReset(false);
                          onClose();
                          onClearAllData();
                        }}
                        className="cut-corner-sm bg-[#dc2626] hover:bg-[#ef4444] text-white font-mono-hud text-[11px] font-bold px-3.5 py-1.5 cursor-pointer"
                      >
                        CONFIRM PERMANENT RESET
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ==================== TAB 5: KEYBINDS & GAMING MOUSE ==================== */}
          {tab === 'keybinds' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#120e21] border border-white/10 cut-corner-sm px-3.5 py-2.5">
                <p className="text-xs text-[#bfb5d4] max-w-md">
                  Click any binding and press ANY keyboard key or gaming mouse button (LMB, RMB, MMB, Mouse4/5 side buttons). Press Esc to cancel.
                </p>
                <button
                  type="button"
                  data-ui-interactive="true"
                  onClick={() => {
                    setListening(null);
                    onResetAllKeybinds();
                  }}
                  className="cut-corner-sm bg-[#2b1e42] hover:bg-[#ff244c] text-white font-mono-hud text-[11px] font-bold tracking-wider px-3 py-1.5 flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M3 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  RESET ALL
                </button>
              </div>

              <div className="grid gap-1.5">
                {KEY_LABELS.filter((row) => row.group !== 'vehicle').map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between gap-2 bg-[#120e21] border border-white/10 px-3.5 py-2"
                  >
                    <span className="text-sm text-[#e8e1f5]">{row.label}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-bind-action={row.key}
                        data-ui-interactive="true"
                        onClick={() => setListening(row.key)}
                        className={`cut-corner-sm min-w-[92px] px-3 py-1 font-mono-hud text-xs font-bold tracking-wider cursor-pointer ${
                          listening === row.key
                            ? 'bg-[#ff244c] text-white'
                            : 'bg-[#21193a] text-[#e9d5ff] hover:bg-[#332659]'
                        }`}
                      >
                        {listening === row.key ? 'PRESS KEY/MOUSE' : formatKeybindLabel(keybinds[row.key])}
                      </button>
                      <button
                        type="button"
                        title={`Reset ${row.label} to default`}
                        aria-label={`Reset ${row.label}`}
                        data-reset-bind={row.key}
                        data-ui-interactive="true"
                        onClick={() => {
                          setListening(null);
                          onResetSingleKeybind(row.key);
                        }}
                        className="cut-corner-sm w-7 h-7 flex items-center justify-center bg-[#1c1530] hover:bg-[#ff244c] text-[#c4b5fd] hover:text-white border border-white/10 cursor-pointer transition-colors"
                      >
                        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M3 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Dedicated Vehicle Controls Subsection */}
              <div
                data-vehicle-controls-section="true"
                className="pt-2 space-y-1.5"
              >
                <div className="font-mono-hud text-[11px] font-bold tracking-[0.16em] text-[#7dd3fc] uppercase px-1">
                  VEHICLE CONTROLS (LOOK SIDE &amp; HOLD LEFT + RIGHT = LOOK BEHIND)
                </div>
                <div className="grid gap-1.5">
                  {KEY_LABELS.filter((row) => row.group === 'vehicle').map((row) => (
                    <div
                      key={row.key}
                      className="flex items-center justify-between gap-2 bg-[#0d1426] border border-[#38bdf8]/25 px-3.5 py-2"
                    >
                      <span className="text-sm text-[#e0f2fe]">{row.label}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-bind-action={row.key}
                          data-ui-interactive="true"
                          onClick={() => setListening(row.key)}
                          className={`cut-corner-sm min-w-[92px] px-3 py-1 font-mono-hud text-xs font-bold tracking-wider cursor-pointer ${
                            listening === row.key
                              ? 'bg-[#ff244c] text-white'
                              : 'bg-[#16233b] text-[#7dd3fc] hover:bg-[#1e3152]'
                          }`}
                        >
                          {listening === row.key ? 'PRESS KEY/MOUSE' : formatKeybindLabel(keybinds[row.key])}
                        </button>
                        <button
                          type="button"
                          title={`Reset ${row.label} to default`}
                          aria-label={`Reset ${row.label}`}
                          data-reset-bind={row.key}
                          data-ui-interactive="true"
                          onClick={() => {
                            setListening(null);
                            onResetSingleKeybind(row.key);
                          }}
                          className="cut-corner-sm w-7 h-7 flex items-center justify-center bg-[#121a2d] hover:bg-[#ff244c] text-[#7dd3fc] hover:text-white border border-[#38bdf8]/20 cursor-pointer transition-colors"
                        >
                          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
                            <path d="M3 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface EarthEntryModalProps {
  open: boolean;
  onChooseMode: (mode: EarthZoneMode) => void;
}

export const EarthEntryModal: React.FC<EarthEntryModalProps> = ({ open, onChooseMode }) => {
  if (!open) return null;

  return (
    <div
      data-earth-entry-modal="true"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/82 p-4"
    >
      <div className="villain-panel-crimson cut-corner w-full max-w-2xl p-6 shadow-[0_0_64px_rgba(56,189,248,0.28)]">
        <div className="font-mono-hud text-[10px] tracking-[0.24em] text-[#7dd3fc] uppercase mb-1">
          PLANETARY RE-ENTRY · EARTH ATMOSPHERE
        </div>
        <h2 className="font-display font-extrabold italic text-3xl sm:text-4xl tracking-[0.08em] text-white mb-2">
          SELECT LANDING SECTOR
        </h2>
        <p className="text-xs text-[#d8c9f0] mb-5">
          Descend into Horizon City&apos;s 5-island metropolis or explore the infinite streaming Procedural Earth wilderness.
        </p>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <button
            type="button"
            data-earth-entry="horizon_city"
            data-ui-interactive="true"
            onClick={() => onChooseMode('horizon_city')}
            className="cut-corner bg-[#260d1f] hover:bg-[#3b122e] border border-[#ff244c]/75 p-4 text-left cursor-pointer transition-colors flex flex-col justify-between gap-3"
          >
            <div>
              <div className="font-mono-hud text-[10px] tracking-[0.18em] text-[#ff8fa3] uppercase mb-1">
                HAND-CRAFTED METROPOLIS
              </div>
              <div className="font-display font-extrabold italic text-2xl tracking-[0.08em] text-white">
                HORIZON CITY
              </div>
              <p className="text-xs text-[#d8c9f0] mt-1.5 leading-relaxed">
                5 interconnected islands, 55 Conquest bosses, Horizon Grand Citadel, traffic, bridges, and side quests.
              </p>
            </div>
            <div className="font-mono-hud text-[11px] font-bold tracking-[0.14em] text-[#ff5c7c] uppercase">
              LAND IN HORIZON CITY &rarr;
            </div>
          </button>

          <button
            type="button"
            data-earth-entry="procedural_earth"
            data-ui-interactive="true"
            onClick={() => onChooseMode('procedural_earth')}
            className="cut-corner bg-[#082230] hover:bg-[#0d3448] border border-[#38bdf8]/75 p-4 text-left cursor-pointer transition-colors flex flex-col justify-between gap-3"
          >
            <div>
              <div className="font-mono-hud text-[10px] tracking-[0.18em] text-[#7dd3fc] uppercase mb-1">
                INFINITE STREAMING WORLD
              </div>
              <div className="font-display font-extrabold italic text-2xl tracking-[0.08em] text-white">
                PROCEDURAL EARTH
              </div>
              <p className="text-xs text-[#bae6fd] mt-1.5 leading-relaxed">
                Continuous 5x5 chunk streaming across ridged mountains, forests, deserts, oceans, and destructible city blocks.
              </p>
            </div>
            <div className="font-mono-hud text-[11px] font-bold tracking-[0.14em] text-[#38bdf8] uppercase">
              LAND ON PROCEDURAL EARTH &rarr;
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};

interface ProceduralEdgeModalProps {
  open: boolean;
  context?: 'city_exit' | 'frontier';
  onKeepGoing: () => void;
  onReturnToCity: () => void;
  onReturnToSpace: () => void;
}

export const ProceduralEdgeModal: React.FC<ProceduralEdgeModalProps> = ({
  open,
  context = 'city_exit',
  onKeepGoing,
  onReturnToCity,
  onReturnToSpace,
}) => {
  if (!open) return null;

  const isCityExit = context === 'city_exit';

  return (
    <div
      data-procedural-edge-modal="true"
      data-procedural-context={context}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4"
    >
      <div className="villain-panel cut-corner w-full max-w-xl p-6 shadow-[0_0_54px_rgba(56,189,248,0.28)]">
        <div className="font-mono-hud text-[10px] tracking-[0.22em] text-[#7dd3fc] uppercase mb-1">
          {isCityExit
            ? 'HORIZON CITY PERIMETER · SIDEWAYS BOUNDARY'
            : 'DEEP FRONTIER THRESHOLD · 25 KM OUT'}
        </div>
        <h2 className="font-display font-extrabold italic text-2xl sm:text-3xl tracking-[0.08em] text-white mb-2">
          {isCityExit ? 'GENERATE INFINITE TERRAIN?' : 'HORIZON BOUNDARY REACHED'}
        </h2>
        <p className="text-xs text-[#d8c9f0] mb-5 leading-relaxed">
          {isCityExit
            ? 'You are leaving Horizon City sideways. Generate endless biomes beyond the city—your preference is remembered forever ONLY if you allow unlimited terrain—and a waypoint back to Horizon City will always stay visible.'
            : 'You have flown 25 kilometers across Procedural Earth. Allow endless terrain generation forever, return to Horizon City, or ascend into Deep Space.'}
        </p>

        <div className="grid sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            data-procedural-keep-going="true"
            data-ui-interactive="true"
            onClick={onKeepGoing}
            className="cut-corner-sm bg-[#0891b2] hover:bg-[#06b6d4] py-3 px-3 font-mono-hud text-[11px] font-bold tracking-wider text-white uppercase cursor-pointer"
          >
            {isCityExit ? 'ALLOW INFINITE TERRAIN' : 'KEEP GOING FOREVER'}
          </button>
          <button
            type="button"
            data-procedural-return-city="true"
            data-ui-interactive="true"
            onClick={onReturnToCity}
            className="cut-corner-sm bg-[#ff244c] hover:bg-[#ff3d61] py-3 px-3 font-mono-hud text-[11px] font-bold tracking-wider text-white uppercase cursor-pointer"
          >
            {isCityExit ? 'STAY IN CITY' : 'RETURN TO CITY'}
          </button>
          <button
            type="button"
            data-procedural-return-space="true"
            data-ui-interactive="true"
            onClick={onReturnToSpace}
            className="cut-corner-sm bg-[#7e22ce] hover:bg-[#9333ea] py-3 px-3 font-mono-hud text-[11px] font-bold tracking-wider text-white uppercase cursor-pointer"
          >
            GO TO SPACE
          </button>
        </div>
      </div>
    </div>
  );
};

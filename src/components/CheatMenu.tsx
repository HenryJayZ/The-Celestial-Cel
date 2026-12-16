import React, { useEffect, useRef, useState } from 'react';
import { CelestialForm, CheatState, EarthZoneMode, HudSnapshot, MissionDef, UpgradeState } from '../game/types';

interface CheatMenuProps {
  hud: HudSnapshot;
  missions: MissionDef[];
  upgrades: UpgradeState;
  onToggleCheat: (key: keyof CheatState) => void;
  onSetChaosPoints: (amount: number) => void;
  onSetCelestialForm: (form: CelestialForm) => void;
  onReplayAbsorptionCutscene: () => void;
  onWarpToShadowCel: () => void;
  onJumpToMissionChapter: (chapter: number) => void;
  onEnterSpace: () => void;
  onWarpToBeingOfTheEnd: () => void;
  onReturnToCity: () => void;
  onChooseEarthMode: (mode: EarthZoneMode) => void;
  onRestorePlanets: () => void;
  onSetWantedLevel: (stars: number) => void;
  onHealFull: () => void;
  onMaxUpgrades: () => void;
}

export const CheatMenu: React.FC<CheatMenuProps> = ({
  hud,
  missions,
  upgrades,
  onToggleCheat,
  onSetChaosPoints,
  onSetCelestialForm,
  onReplayAbsorptionCutscene,
  onWarpToShadowCel,
  onJumpToMissionChapter,
  onEnterSpace,
  onWarpToBeingOfTheEnd,
  onReturnToCity,
  onChooseEarthMode,
  onRestorePlanets,
  onSetWantedLevel,
  onHealFull,
  onMaxUpgrades,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [maxUpgradePreview, setMaxUpgradePreview] = useState(false);
  // The CHEATS chip doubles as a drag handle so the whole console can be moved
  // anywhere on screen (and stays where the player parked it).
  const [dragPos, setDragPos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    moved: boolean;
  } | null>(null);
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
  } | null>(null);
  const isPcConsole =
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: fine)').matches &&
    window.innerWidth >= 900;

  const beginPanelResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !isPcConsole) return;
    e.stopPropagation();
    resizeRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: panelRef.current?.offsetHeight ?? 420,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const movePanelResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    setPanelHeight(
      Math.max(300, Math.min(window.innerHeight - 130, r.startHeight + (e.clientY - r.startY))),
    );
  };
  const endPanelResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizeRef.current?.pointerId !== e.pointerId) return;
    resizeRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };
  const maxChapter = Math.max(1, missions.length || hud.totalMissions || 55);
  const [selectedChapter, setSelectedChapter] = useState<number>(hud.activeMissionChapter || 1);
  const [ccDraft, setCcDraft] = useState<string>(String(Math.round(hud.chaosPoints)));

  useEffect(() => {
    if (hud.activeMissionChapter >= 1 && hud.activeMissionChapter <= maxChapter) {
      setSelectedChapter(hud.activeMissionChapter);
    }
  }, [hud.activeMissionChapter, maxChapter]);

  useEffect(() => {
    setCcDraft(String(Math.round(hud.chaosPoints)));
  }, [hud.chaosPoints]);

  if (!hud.cheatUnlocked) return null;

  const selectedMission =
    missions.find((m) => m.chapter === selectedChapter) ?? missions[selectedChapter - 1] ?? null;

  const isTitle = hud.phase === 'title';
  const anchorClass = isTitle
    ? 'fixed top-4 right-4 z-40 flex flex-col items-end'
    : 'fixed left-3 sm:left-4 top-[146px] [@media(max-height:540px)]:top-[106px] z-40 flex flex-col items-start';

  const currentCap = Math.max(7, hud.upgradeCap || 7);
  const alreadyAtCap =
    upgrades.laserPower >= currentCap &&
    upgrades.flightThrust >= currentCap &&
    upgrades.armorPlating >= currentCap &&
    upgrades.bioDevastation >= currentCap;
  const targetTier = alreadyAtCap ? currentCap + 7 : currentCap;
  const previewMaxHp = (100 + targetTier * 25) * (hud.darkCelActive ? 2 : 1);

  const cheatToggles: Array<{ key: keyof CheatState; label: string }> = [
    { key: 'godMode', label: 'GOD MODE' },
    { key: 'noCooldowns', label: 'NO COOLDOWNS' },
    { key: 'oneHitKill', label: 'ONE-HIT KILL' },
    { key: 'superSpeed', label: 'SUPER SPEED' },
    { key: 'unlimitedCc', label: 'UNLIMITED CEL CHAOS' },
  ];

  const beginDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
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

  const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) > 3) d.moved = true;
    if (!d.moved) return;
    const maxX = Math.max(80, window.innerWidth * 0.42);
    const maxY = Math.max(80, window.innerHeight * 0.42);
    setDragPos({
      x: Math.max(-maxX, Math.min(maxX, d.baseX + dx)),
      y: Math.max(-maxY, Math.min(maxY, d.baseY + dy)),
    });
  };

  const endDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    e.currentTarget.blur();
    if (!d.moved) setExpanded((v) => !v);
  };

  return (
    <div
      className={`${anchorClass} pointer-events-auto select-none will-change-transform`}
      data-cheat-menu="true"
      style={{ transform: `translate(${dragPos.x}px, ${dragPos.y}px)` }}
    >
      <button
        type="button"
        tabIndex={-1}
        data-cheat-toggle="true"
        data-ui-interactive="true"
        onPointerDown={beginDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
        className={`cut-corner-sm px-3 py-1.5 font-mono-hud text-[10px] sm:text-[11px] font-bold tracking-[0.16em] uppercase flex items-center gap-2 cursor-grab active:cursor-grabbing touch-none transition-colors shadow-[0_0_22px_rgba(255,36,76,0.35)] ${
          expanded
            ? 'bg-[#ff244c] text-white border border-white/60'
            : 'bg-[#120820]/94 text-[#fde68a] border border-[#ff244c]/75 hover:border-[#fde68a]'
        }`}
      >
        <span className="inline-block w-2 h-2 rounded-full bg-[#ff244c] shadow-[0_0_8px_#ff244c]" />
        <span>CHEATS</span>
      </button>

      {expanded && (
        <div
          ref={panelRef}
          data-cheat-panel="true"
          className={`mt-2 overflow-y-auto bg-[#0c0816]/95 border border-[#ff244c]/70 cut-corner p-3.5 text-white shadow-[0_14px_44px_rgba(0,0,0,0.85)] space-y-3 ${
            isPcConsole
              ? 'w-[340px] min-h-[380px] max-h-[min(82vh,900px)]'
              : 'w-[288px] max-h-[calc(100vh-200px)] [@media(max-height:540px)]:max-h-[calc(100vh-148px)]'
          }`}
          style={isPcConsole && panelHeight ? { height: `${panelHeight}px` } : undefined}
        >
          {isPcConsole && (
            <div
              data-cheat-resize="true"
              onPointerDown={beginPanelResize}
              onPointerMove={movePanelResize}
              onPointerUp={endPanelResize}
              onPointerCancel={endPanelResize}
              className="sticky top-0 z-10 -mt-1 mb-1 flex h-4 cursor-ns-resize touch-none items-center justify-center gap-1.5 border-b border-white/10 bg-[#0c0816] font-mono-hud text-[8px] font-bold tracking-[0.18em] text-[#9d91b5] uppercase"
              title="Drag to resize the cheat console"
            >
              <span className="h-px w-8 bg-white/25" />
              ↔ DRAG TO RESIZE HEIGHT
              <span className="h-px w-8 bg-white/25" />
            </div>
          )}
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <div>
              <div className="font-mono-hud text-[9px] tracking-[0.22em] text-[#ff8fa3] uppercase">
                UNLOCKED PERMANENTLY
              </div>
              <div className="font-display font-extrabold italic text-lg tracking-[0.1em] text-[#fde68a] leading-tight">
                HENRYJAYZ CONSOLE
              </div>
            </div>
            <button
              type="button"
              tabIndex={-1}
              data-ui-interactive="true"
              onClick={(e) => {
                e.currentTarget.blur();
                setExpanded(false);
              }}
              className="cut-corner-sm bg-white/10 hover:bg-[#ff244c] px-2 py-1 font-mono-hud text-[10px] font-bold text-white cursor-pointer"
            >
              HIDE
            </button>
          </div>

          {/* Core God Toggles */}
          <div>
            <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#c4b5fd] uppercase mb-1.5">
              COMBAT &amp; MOVEMENT
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {cheatToggles.map((item) => {
                const active = hud.cheats[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    tabIndex={-1}
                    data-cheat-btn={item.key}
                    data-ui-interactive="true"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onToggleCheat(item.key);
                    }}
                    className={`cut-corner-sm px-2 py-1.5 font-mono-hud text-[10px] font-bold tracking-wider cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#ff244c] text-white border border-white/50'
                        : 'bg-[#1a132c] text-[#d5cbe6] border border-white/10 hover:border-[#c084fc]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cel Chaos editor: intentionally unrestricted input */}
          <div className="bg-[#150d24] border border-[#fbbf24]/35 cut-corner-sm p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-hud text-[9px] tracking-[0.18em] text-[#fde68a] uppercase">
                CEL CHAOS BALANCE (CC)
              </span>
              <span className="font-mono-hud text-[10px] font-bold text-white">
                {hud.chaosPoints.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-label="Set Cel Chaos amount"
                data-cheat-cc-input="true"
                data-ui-interactive="true"
                value={ccDraft}
                onChange={(e) => setCcDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    onSetChaosPoints(Number(ccDraft));
                  }
                }}
                className="min-w-0 flex-1 px-2 py-1 bg-[#090712] border border-[#fbbf24]/45 cut-corner-sm font-mono-hud text-[11px] font-bold text-white focus:outline-none focus:border-[#fbbf24]"
              />
              <button
                type="button"
                data-cheat-cc-apply="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSetChaosPoints(Number(ccDraft));
                }}
                className="cut-corner-sm bg-[#f59e0b] hover:bg-[#fbbf24] px-2.5 py-1 font-mono-hud text-[10px] font-bold text-[#07060d] uppercase cursor-pointer"
              >
                SET
              </button>
            </div>
            <div className="font-mono-hud text-[9px] leading-snug text-[#b5aac9]">
              No artificial cap. Use Unlimited Cel Chaos above to keep the super beam free forever.
            </div>
          </div>

          {/* Mission Chapter Selector Slider (Ch. 1 - Ch. 55) */}
          <div className="bg-[#150d24] border border-[#c084fc]/35 cut-corner-sm p-2.5">
            <div className="flex items-center justify-between mb-1">
              <span className="font-mono-hud text-[9px] tracking-[0.18em] text-[#e9d5ff] uppercase">
                MISSION CHAPTER SELECTOR
              </span>
              <span className="font-mono-hud text-[10px] font-bold text-[#fde68a]">
                CH.{selectedChapter} / {maxChapter}
              </span>
            </div>
            <input
              type="range"
              aria-label="Select Mission Chapter"
              data-cheat-mission-slider="true"
              min={1}
              max={maxChapter}
              step={1}
              value={selectedChapter}
              onChange={(e) => setSelectedChapter(Number(e.target.value))}
              className="w-full accent-[#ff244c] cursor-pointer"
            />
            <div className="mt-1 font-mono-hud text-[9.5px] text-[#d8c9f0] truncate">
              {selectedMission ? `${selectedMission.title} (${selectedMission.district})` : `Chapter ${selectedChapter}`}
            </div>
            <button
              type="button"
              tabIndex={-1}
              data-cheat-mission-jump="true"
              data-ui-interactive="true"
              onClick={(e) => {
                e.currentTarget.blur();
                setExpanded(false);
                onJumpToMissionChapter(selectedChapter);
              }}
              className="mt-2 w-full cut-corner-sm px-3 py-1.5 bg-[#9333ea] hover:bg-[#a855f7] font-mono-hud text-[10px] font-bold tracking-[0.12em] text-white uppercase cursor-pointer"
            >
              WARP TO CHAPTER {selectedChapter}
            </button>
          </div>

          {/* Sandbox celestial form selector — every form is always selectable. */}
          <div>
            <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#ff8fa3] uppercase mb-1.5">
              CELESTIAL FORMS
            </div>
            <div className="grid grid-cols-2 gap-1.5" data-cheat-form-selector="true">
              {(
                [
                  { form: 'base' as CelestialForm, label: 'CEL' },
                  { form: 'shadow' as CelestialForm, label: 'SHADOW' },
                  { form: 'dark' as CelestialForm, label: 'DARK' },
                  { form: 'celestial' as CelestialForm, label: 'CELESTIAL' },
                ] as const
              ).map((entry) => {
                const active = hud.celestialForm === entry.form;
                return (
                  <button
                    key={entry.form}
                    type="button"
                    tabIndex={-1}
                    data-cheat-form={entry.form}
                    data-cheat-dark-cel={entry.form === 'dark' ? 'true' : undefined}
                    data-ui-interactive="true"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onSetCelestialForm(entry.form);
                    }}
                    className={`cut-corner-sm px-2 py-2 font-mono-hud text-[9px] font-bold tracking-[0.1em] uppercase transition-colors cursor-pointer ${
                      active
                        ? entry.form === 'celestial'
                          ? 'bg-gradient-to-r from-[#4a3208] via-[#fde68a] to-[#4a3208] text-[#1b1204] border border-[#fef3c7]'
                          : entry.form === 'dark'
                            ? 'bg-gradient-to-r from-[#881337] via-[#e11d48] to-[#581c87] text-white border border-[#fda4af]'
                            : entry.form === 'shadow'
                              ? 'bg-gradient-to-r from-[#1b0a24] via-[#7e22ce] to-[#290e1c] text-[#f5d0fe] border border-[#e879f9]'
                              : 'bg-[#f4f2f8] text-[#1a1028] border border-white'
                        : 'bg-[#120a1e] text-[#c9bdd8] border border-white/15 hover:border-[#c084fc]/70'
                    }`}
                  >
                    {entry.label}
                    <span className="block text-[7px] tracking-[0.16em] opacity-75">
                      {active ? 'ACTIVE' : 'SELECT'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-1.5 flex flex-col gap-1.5">
            <button
                type="button"
                tabIndex={-1}
                data-cheat-cutscene="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setExpanded(false);
                  onReplayAbsorptionCutscene();
                }}
                className="cut-corner-sm px-3 py-1.5 bg-[#231438] hover:bg-[#361e56] border border-[#c084fc]/45 font-mono-hud text-[10px] font-bold tracking-wider text-[#e9d5ff] uppercase cursor-pointer"
              >
                PLAY ABSORPTION CUTSCENE
              </button>

              <button
                type="button"
                tabIndex={-1}
                data-cheat-shadow="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setExpanded(false);
                  onWarpToShadowCel();
                }}
                className="cut-corner-sm px-3 py-1.5 bg-[#290e1c] hover:bg-[#44132b] border border-[#ff244c]/55 font-mono-hud text-[10px] font-bold tracking-wider text-[#fda4af] uppercase cursor-pointer"
              >
                WARP TO SHADOW CEL (CH.{maxChapter})
              </button>

              <button
                type="button"
                tabIndex={-1}
                data-cheat-being-end="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setExpanded(false);
                  onWarpToBeingOfTheEnd();
                }}
                className="cut-corner-sm px-3 py-1.5 bg-[#2a1d07] hover:bg-[#46310b] border border-[#fde68a]/80 font-mono-hud text-[10px] font-bold tracking-wider text-[#fef3c7] uppercase cursor-pointer shadow-[0_0_18px_rgba(253,230,138,0.25)]"
              >
                WARP TO THE BEING OF THE END
              </button>
            </div>
          </div>

          {/* Cosmic Space Sandbox */}
          <div>
            <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#7dd3fc] uppercase mb-1.5">
              CEL&apos;S UNIVERSE COSMOS
            </div>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                data-cheat-space="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  if (hud.inSpace) {
                    onReturnToCity();
                  } else {
                    onEnterSpace();
                  }
                }}
                className={`cut-corner-sm px-3 py-2 font-mono-hud text-[10px] font-bold tracking-[0.12em] uppercase cursor-pointer ${
                  hud.inSpace
                    ? 'bg-[#0284c7] hover:bg-[#0ea5e9] text-white'
                    : 'bg-[#0c2238] hover:bg-[#103457] border border-[#38bdf8]/65 text-[#7dd3fc]'
                }`}
              >
                {hud.inSpace ? 'RETURN TO CITY' : 'LAUNCH TO SPACE'}
              </button>

              <button
                type="button"
                tabIndex={-1}
                data-cheat-restore="true"
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onRestorePlanets();
                }}
                className="cut-corner-sm px-3 py-1.5 bg-[#151e34] hover:bg-[#223154] border border-[#38bdf8]/40 font-mono-hud text-[10px] font-bold tracking-wider text-[#bae6fd] uppercase cursor-pointer"
              >
                RESTORE ALL PLANETS
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  tabIndex={-1}
                  data-cheat-zone="horizon_city"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setExpanded(false);
                    onChooseEarthMode('horizon_city');
                  }}
                  className={`cut-corner-sm px-2 py-1.5 font-mono-hud text-[9.5px] font-bold tracking-wider uppercase cursor-pointer ${
                    !hud.inSpace && hud.earthMode === 'horizon_city'
                      ? 'bg-[#a855f7] text-white'
                      : 'bg-[#151e34] hover:bg-[#223154] border border-white/15 text-[#e9d5ff]'
                  }`}
                >
                  HORIZON CITY
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  data-cheat-zone="procedural_earth"
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setExpanded(false);
                    onChooseEarthMode('procedural_earth');
                  }}
                  className={`cut-corner-sm px-2 py-1.5 font-mono-hud text-[9.5px] font-bold tracking-wider uppercase cursor-pointer ${
                    !hud.inSpace && hud.earthMode === 'procedural_earth'
                      ? 'bg-[#10b981] text-[#052e16]'
                      : 'bg-[#151e34] hover:bg-[#223154] border border-white/15 text-[#a7f3d0]'
                  }`}
                >
                  PROC. EARTH
                </button>
              </div>
            </div>
          </div>

          {/* Utilities & Heat Stars */}
          <div>
            <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#c4b5fd] uppercase mb-1.5">
              UTILITIES &amp; WANTED LEVEL
            </div>
            <div className="grid grid-cols-2 gap-1.5 mb-2">
              <button
                type="button"
                tabIndex={-1}
                data-ui-interactive="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onHealFull();
                }}
                className="cut-corner-sm py-1.5 bg-[#142c24] hover:bg-[#1b4034] border border-[#34d399]/50 font-mono-hud text-[10px] font-bold text-[#a7f3d0] cursor-pointer"
              >
                HEAL 100%
              </button>
              <button
                type="button"
                tabIndex={-1}
                data-cheat-max-upgrades="true"
                data-ui-interactive="true"
                title={`Sets all 4 power tracks to Tier ${targetTier} (${previewMaxHp} Max HP, +${targetTier * 28}% Laser, +${targetTier * 20}% Thrust, +${targetTier * 25}% Bio)`}
                onMouseEnter={() => setMaxUpgradePreview(true)}
                onMouseLeave={() => setMaxUpgradePreview(false)}
                onFocus={() => setMaxUpgradePreview(true)}
                onBlur={() => setMaxUpgradePreview(false)}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onMaxUpgrades();
                }}
                className="cut-corner-sm py-1.5 bg-[#2a1d0b] hover:bg-[#422c0f] border border-[#fbbf24]/55 font-mono-hud text-[10px] font-bold text-[#fde68a] cursor-pointer"
              >
                MAX UPGRADES ({alreadyAtCap ? `+7→${targetTier}` : `T${targetTier}`})
              </button>
            </div>
            {maxUpgradePreview && (
              <div
                data-max-upgrades-preview="true"
                className="mb-2 bg-[#1b1206] border border-[#fbbf24]/60 cut-corner-sm p-2 font-mono-hud text-[9.5px] leading-relaxed text-[#fde68a]"
              >
                <div className="font-bold text-white uppercase">
                  {alreadyAtCap
                    ? `LIMIT BREAK: PUSH CAP ${currentCap} -> ${targetTier}`
                    : `FILL ALL POWERS TO TIER ${targetTier}`}
                </div>
                <div className="text-[#fcd34d]">
                  HP: {previewMaxHp} · LASER +{targetTier * 28}% · THRUST +{targetTier * 20}% · BIO +{targetTier * 25}%
                </div>
              </div>
            )}
            <div className="grid grid-cols-6 gap-1">
              {[0, 1, 2, 3, 4, 5].map((stars) => (
                <button
                  key={stars}
                  type="button"
                  tabIndex={-1}
                  data-ui-interactive="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onSetWantedLevel(stars);
                  }}
                  className={`cut-corner-sm py-1 font-mono-hud text-[10px] font-bold cursor-pointer ${
                    hud.notoriety === stars
                      ? 'bg-[#ff244c] text-white'
                      : 'bg-[#1a132c] text-[#cfc5e3] hover:bg-[#2c214a]'
                  }`}
                >
                  {stars}★
                </button>
              ))}
            </div>
            <div className="mt-1.5 font-mono-hud text-[9px] leading-snug text-[#b5aac9]">
              Sets Police Wanted / Heat Level (0★ Clear → 5★ Max SWAT &amp; Assault Helis).
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import { useCallback, useEffect, useRef, useState } from 'react';
import { createGameEngine, GameEngineAPI } from './engine/gameEngine';
import {
  AtmospherePreset,
  CelestialForm,
  CheatState,
  DifficultyMode,
  DistrictId,
  EarthZoneMode,
  GraphicsSettings,
  HudSnapshot,
  HudWidgetId,
  KeyBindings,
  MiniTaskId,
  MobileControlsMode,
  MobileHudLayout,
  QualityPreset,
  UpgradeState,
  WeatherType,
} from './game/types';
import { TitleOverlay } from './components/TitleOverlay';
import { BootLoader } from './components/BootLoader';
import { GameHUD } from './components/GameHUD';
import { LanMultiplayer } from './components/LanMultiplayer';
import { MultiplayerMenu } from './components/MultiplayerMenu';
import { CheatMenu } from './components/CheatMenu';
import { RestartUniverseOverlay } from './components/RestartUniverseOverlay';
import { OfflineIndicator } from './components/PWAInstallBanner';
import { SnowDioramaOverlay } from './components/SnowDioramaOverlay';
import { DEFAULT_HUD_ALWAYS_SHOW, syncDailyBountiesForDate } from './game/worldMath';
import { CreationKind } from './game/endgame';
import {
  ControlsModal,
  EarthEntryModal,
  MissionsUpgradesModal,
  PauseOutcomeModal,
  ProceduralEdgeModal,
} from './components/Modals';
import {
  getActiveSaveSlot,
  listSaveSlots,
  SaveSlotId,
  SaveSlotMeta,
} from './game/saveSlots';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngineAPI | null>(null);

  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [restartUniverseOpen, setRestartUniverseOpen] = useState(false);
  const [bootDismissed, setBootDismissed] = useState(false);
  const [engineWarmed, setEngineWarmed] = useState(false);
  const [missionsOpen, setMissionsOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [waypointsOpen, setWaypointsOpen] = useState(false);
  const [hudLayoutEditorOpen, setHudLayoutEditorOpen] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);
  const [uiVersion, setUiVersion] = useState(0);
  // Save-slot cards are read on demand (localStorage parse) — never per HUD tick.
  const [saveSlots, setSaveSlots] = useState<SaveSlotMeta[]>(() => listSaveSlots());
  const [activeSaveSlot, setActiveSaveSlotState] = useState<SaveSlotId | null>(() =>
    getActiveSaveSlot(),
  );
  const [lanOpen, setLanOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).has('lan');
  });
  const [onlineOpen, setOnlineOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).has('online');
  });
  // One MULTIPLAYER entry on the title + pause screens opens this chooser.
  const [multiplayerMenuOpen, setMultiplayerMenuOpen] = useState(false);
  // Standalone isometric snow-plow diorama. Lazy-mounted, disposed on close.
  const [snowDioramaOpen, setSnowDioramaOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).has('snowplow');
  });

  // Boot the open-world engine only when it is actually needed. A phone that
  // scans a LAN QR must not download/boot the city, Rapier and its shaders
  // before showing the lobby; a desktop that opens LAN later keeps the engine
  // alive but suspended (see setSuspended below). ONLINE uses the same
  // lazy-boot gate: an `?online=CODE` link opens the lobby engine-free.
  useEffect(() => {
    if (lanOpen || onlineOpen || engineRef.current) return;
    const container = mountRef.current;
    if (!container) return;

    const engine = createGameEngine(container, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    // Keep the loading screen up until shader compilation + warm frames finish,
    // so the first gameplay frame doesn't stutter.
    let warmSettled = false;
    const settleWarm = () => {
      if (warmSettled) return;
      warmSettled = true;
      setEngineWarmed(true);
    };
    void engine.prewarm().then(settleWarm).catch(settleWarm);
    window.setTimeout(settleWarm, 9000);

    const params = new URLSearchParams(window.location.search);
    let resumeLoadedSlot = false;
    try {
      resumeLoadedSlot = window.sessionStorage?.getItem('cel_autostart_after_slot_load') === '1';
      if (resumeLoadedSlot) window.sessionStorage?.removeItem('cel_autostart_after_slot_load');
    } catch {
      /* private mode */
    }
    if (params.get('autostart') === '1' || resumeLoadedSlot) {
      engine.startGame();
      const d = params.get('district');
      if (d === 'oldtown' || d === 'lantern') engine.teleportToDistrict('LANTERN WARD');
      else if (d === 'vice' || d === 'solaris') engine.teleportToDistrict('SOLARIS STRIP');
      else if (d === 'oakwood' || d === 'verdant') engine.teleportToDistrict('VERDANT HILLS');
      else if (d === 'harbor' || d === 'ironport') engine.teleportToDistrict('IRONPORT DOCKS');
      if (params.get('mobile') === '1') engine.setMobileControlsMode('on');
    }
  }, [lanOpen, onlineOpen]);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleAttachMinimap = useCallback((canvas: HTMLCanvasElement | null) => {
    engineRef.current?.setMinimapCanvas(canvas);
  }, []);

  const handleBootDismiss = useCallback(() => {
    setBootDismissed(true);
  }, []);

  const refreshSaveSlots = useCallback(() => {
    const engine = engineRef.current;
    if (engine) {
      setSaveSlots(engine.getSaveSlots());
      setActiveSaveSlotState(engine.getActiveSaveSlot());
      return;
    }
    setSaveSlots(listSaveSlots());
    setActiveSaveSlotState(getActiveSaveSlot());
  }, []);

  useEffect(() => {
    refreshSaveSlots();
  }, [refreshSaveSlots, hud?.phase]);

  const handleLoadSaveSlot = useCallback((id: SaveSlotId) => {
    engineRef.current?.loadSaveSlot(id);
  }, []);

  const handleCreateSaveSlot = useCallback((id: SaveSlotId) => {
    engineRef.current?.createSaveSlot(id);
  }, []);

  const handleDeleteSaveSlot = useCallback(
    (id: SaveSlotId) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.deleteSaveSlot(id);
      // Deleting an idle slot does not reload the page — refresh its cards.
      // Deleting the live slot reloads, so this timer is simply harmless then.
      window.setTimeout(refreshSaveSlots, 180);
    },
    [refreshSaveSlots],
  );

  const handleStart = useCallback(() => {
    engineRef.current?.startGame();
  }, []);

  const handleQuit = useCallback(() => {
    const nativeBridge = (window as unknown as {
      CelNative?: { quitApp?: () => void };
    }).CelNative;
    if (nativeBridge?.quitApp) {
      nativeBridge.quitApp();
      return;
    }
    const capacitor = (window as unknown as {
      Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } };
    }).Capacitor;
    if (capacitor?.Plugins?.App?.exitApp) {
      capacitor.Plugins.App.exitApp();
      return;
    }
    window.close();
    window.setTimeout(() => {
      if (!window.closed) {
        window.location.replace('about:blank');
      }
    }, 160);
  }, []);

  const handleSetAtmosphere = useCallback((preset: AtmospherePreset) => {
    engineRef.current?.setAtmosphere(preset);
    setUiVersion((v) => v + 1);
  }, []);

  const handleSetWeather = useCallback((weather: WeatherType | 'auto') => {
    engineRef.current?.setWeather(weather);
    setUiVersion((v) => v + 1);
  }, []);

  const handleSetQuality = useCallback((quality: QualityPreset) => {
    engineRef.current?.setQuality(quality);
    setUiVersion((v) => v + 1);
  }, []);

  const handleUpdateGraphics = useCallback((partial: Partial<GraphicsSettings>) => {
    engineRef.current?.setGraphicsSettings(partial);
    setUiVersion((v) => v + 1);
  }, []);

  const handleSetMobileControlsMode = useCallback((mode: MobileControlsMode) => {
    engineRef.current?.setMobileControlsMode(mode);
    setUiVersion((v) => v + 1);
  }, []);

  const handleSetDifficulty = useCallback((mode: DifficultyMode) => {
    engineRef.current?.setDifficulty(mode);
    setUiVersion((v) => v + 1);
  }, []);

  const handleClearProps = useCallback(() => {
    engineRef.current?.clearProps();
  }, []);

  const handleTriggerPower = useCallback(
    (
      slot:
        | 'laser'
        | 'superLaser'
        | 'tendrils'
        | 'bioSlam'
        | 'devastator'
        | 'flight'
        | 'parry'
        | 'dodge'
        | 'hijack'
        | 'telekinesis'
        | 'lockOn',
    ) => {
      engineRef.current?.triggerPower(slot);
    },
    [],
  );

  const handleMobileMove = useCallback((moveX: number, moveY: number) => {
    engineRef.current?.setMobileInput(moveX, moveY);
  }, []);

  const handleMobileLook = useCallback((dx: number, dy: number) => {
    engineRef.current?.addMobileLook(dx, dy);
  }, []);

  const handleMobileAction = useCallback(
    (action: 'jump' | 'melee' | 'swing' | 'laser' | 'superLaser' | 'heal' | 'sneak' | 'sprint', active: boolean) => {
      engineRef.current?.setMobileAction(action, active);
    },
    [],
  );

  const handleRemap = useCallback((action: keyof KeyBindings, code: string) => {
    engineRef.current?.setKeybind(action, code);
    setUiVersion((v) => v + 1);
  }, []);

  const handleResetSingleKeybind = useCallback((action: keyof KeyBindings) => {
    engineRef.current?.resetSingleKeybind(action);
    setUiVersion((v) => v + 1);
  }, []);

  const handleResetAllKeybinds = useCallback(() => {
    engineRef.current?.resetKeybinds();
    setUiVersion((v) => v + 1);
  }, []);

  const handleBuyUpgrade = useCallback((key: keyof UpgradeState) => {
    engineRef.current?.purchaseUpgrade(key);
    setUiVersion((v) => v + 1);
  }, []);

  const handleSetUpgradeLevel = useCallback((key: keyof UpgradeState, level: number) => {
    engineRef.current?.setUpgradeLevel(key, level);
    setUiVersion((v) => v + 1);
  }, []);

  const handleUnlockSuperLaser = useCallback(() => {
    engineRef.current?.unlockSuperLaser();
    setUiVersion((v) => v + 1);
  }, []);

  const handleBuyLimitBreak = useCallback(() => {
    engineRef.current?.buyLimitBreak();
    setUiVersion((v) => v + 1);
  }, []);

  const handleJumpToMissionChapter = useCallback((chapter: number) => {
    engineRef.current?.jumpToMissionChapter(chapter);
    setUiVersion((v) => v + 1);
  }, []);

  const handleStartMiniTask = useCallback((id: MiniTaskId) => {
    engineRef.current?.startMiniTask(id, true);
    setUiVersion((v) => v + 1);
  }, []);

  const handleClaimDailyBounty = useCallback((id: string) => {
    engineRef.current?.claimDailyBounty(id);
    setUiVersion((v) => v + 1);
  }, []);

  const handleTeleportDistrict = useCallback(
    (district: Exclude<DistrictId, 'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE' | 'THE EDGE OF THE UNIVERSE'>) => {
      engineRef.current?.teleportToDistrict(district);
    },
    [],
  );

  const handleToggleCheat = useCallback((key: keyof CheatState) => {
    engineRef.current?.toggleCheat(key);
  }, []);

  const handleSetCelestialForm = useCallback((form: CelestialForm) => {
    engineRef.current?.setCelestialForm(form);
    setUiVersion((v) => v + 1);
  }, []);

  const handleCycleCelestialForm = useCallback(() => {
    engineRef.current?.cycleCelestialForm();
    setUiVersion((v) => v + 1);
  }, []);

  const handleReplayAbsorptionCutscene = useCallback(() => {
    engineRef.current?.replayAbsorptionCutscene();
  }, []);

  const handleSkipCutscene = useCallback(() => {
    engineRef.current?.skipCutscene();
  }, []);

  const handleWarpToShadowCel = useCallback(() => {
    engineRef.current?.warpToShadowCel();
  }, []);

  const handleEnterSpace = useCallback(() => {
    engineRef.current?.enterSpace();
  }, []);

  const handleWarpToBeing = useCallback(() => {
    engineRef.current?.unlockBeingOfTheEnd();
    engineRef.current?.enterEdgeOfTheUniverse();
  }, []);

  const handleReturnToCity = useCallback(() => {
    engineRef.current?.returnToCity();
  }, []);

  const handleRestorePlanets = useCallback(() => {
    engineRef.current?.restorePlanets();
  }, []);

  const handleSetWantedLevel = useCallback((stars: number) => {
    engineRef.current?.setWantedLevel(stars);
  }, []);

  const handleHealFull = useCallback(() => {
    engineRef.current?.healFull();
  }, []);

  const handleMaxUpgrades = useCallback(() => {
    engineRef.current?.maxUpgrades();
    setUiVersion((v) => v + 1);
  }, []);

  const handleTeleportWaypoint = useCallback((id: string) => {
    engineRef.current?.teleportSpaceWaypoint(id);
  }, []);

  const handleWarpToTargetStar = useCallback(() => {
    engineRef.current?.warpToTargetStar();
  }, []);

  const handleChooseEarthMode = useCallback((mode: EarthZoneMode) => {
    engineRef.current?.chooseEarthEntryMode(mode);
    setWaypointsOpen(false);
  }, []);

  const handleReturnToOrbit = useCallback(() => {
    engineRef.current?.returnToOrbitFromPlanet();
  }, []);

  const handleToggleSpacePowerMode = useCallback(() => {
    engineRef.current?.toggleSpacePowerMode();
  }, []);

  const handleTriggerReality = useCallback(() => {
    engineRef.current?.triggerReality();
  }, []);

  const handleToggleCreationMenu = useCallback(() => {
    engineRef.current?.toggleCreationMenu();
  }, []);

  const handleCastCreation = useCallback((kind: CreationKind) => {
    engineRef.current?.castTotalCreation(kind);
  }, []);

  const handleSkipDeathSequence = useCallback(() => {
    engineRef.current?.skipDeathSequence();
  }, []);

  const handleSelectVillainMission = useCallback((chapter: number) => {
    engineRef.current?.selectVillainMission(chapter);
    setUiVersion((v) => v + 1);
  }, []);

  const handleWarpToSingularityBoss = useCallback(() => {
    engineRef.current?.warpToSingularityBoss();
    setUiVersion((v) => v + 1);
  }, []);

  const handleUpdateMobileHudLayout = useCallback((layout: MobileHudLayout) => {
    engineRef.current?.setMobileHudLayout(layout);
    setUiVersion((v) => v + 1);
  }, []);

  const handleSetMobileHudScale = useCallback((scale: number) => {
    engineRef.current?.setMobileHudScale(scale);
    setUiVersion((v) => v + 1);
  }, []);

  const handleUnlockCheatCode = useCallback((code: string) => {
    const unlocked = engineRef.current?.unlockCheatConsole(code) ?? false;
    setUiVersion((v) => v + 1);
    return unlocked;
  }, []);

  const handleSetChaosPoints = useCallback((amount: number) => {
    engineRef.current?.setChaosPoints(amount);
    setUiVersion((v) => v + 1);
  }, []);

  const handleResetMobileHudLayout = useCallback(() => {
    engineRef.current?.resetMobileHudLayout();
    setUiVersion((v) => v + 1);
  }, []);

  const handleKeepGoingProceduralEarth = useCallback(() => {
    engineRef.current?.keepGoingProceduralEarth();
  }, []);

  const handleReturnToCityFromPrompt = useCallback(() => {
    engineRef.current?.returnToCityFromPrompt();
  }, []);

  const handleReturnToSpaceFromPrompt = useCallback(() => {
    engineRef.current?.returnToSpaceFromPrompt();
  }, []);

  const handleClearAllData = useCallback(() => {
    engineRef.current?.clearAllSaveData();
    setMissionsOpen(false);
    setControlsOpen(false);
    setWaypointsOpen(false);
    setHudLayoutEditorOpen(false);
    setUiVersion((v) => v + 1);
  }, []);

  const uiBlocked = Boolean(
    missionsOpen ||
      controlsOpen ||
      waypointsOpen ||
      hudLayoutEditorOpen ||
      lanOpen ||
      onlineOpen ||
      multiplayerMenuOpen ||
      snowDioramaOpen ||
      hud?.earthEntryChoiceOpen ||
      hud?.proceduralEdgePromptOpen,
  );

  useEffect(() => {
    if (!hud?.inSpace || hud?.landedPlanetId) {
      setWaypointsOpen(false);
    }
  }, [hud?.inSpace, hud?.landedPlanetId]);

  useEffect(() => {
    engineRef.current?.setUiBlocked(uiBlocked);
  }, [uiBlocked]);

  useEffect(() => {
    engineRef.current?.setSuspended(lanOpen || onlineOpen || snowDioramaOpen);
  }, [lanOpen, onlineOpen, snowDioramaOpen]);

  useEffect(() => {
    if (!multiplayerMenuOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.code !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setMultiplayerMenuOpen(false);
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [multiplayerMenuOpen]);

  // A transport was picked (or a share link opened one): the chooser steps aside.
  useEffect(() => {
    if (lanOpen || onlineOpen) setMultiplayerMenuOpen(false);
  }, [lanOpen, onlineOpen]);

  // Multiplayer owns the screen; never let the diorama linger over a match.
  useEffect(() => {
    if (lanOpen || onlineOpen) setSnowDioramaOpen(false);
  }, [lanOpen, onlineOpen]);

  useEffect(() => {
    if (!missionsOpen && !controlsOpen && !waypointsOpen && !hudLayoutEditorOpen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (hudLayoutEditorOpen) setHudLayoutEditorOpen(false);
      else if (controlsOpen) setControlsOpen(false);
      else if (missionsOpen) setMissionsOpen(false);
      else if (waypointsOpen) setWaypointsOpen(false);
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [missionsOpen, controlsOpen, waypointsOpen, hudLayoutEditorOpen]);

  const engine = engineRef.current;
  const saveData = engine ? engine.getSaveData() : null;
  const missions = engine ? engine.getMissions() : [];
  const miniTasks = engine ? engine.getMiniTasks() : [];

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#07060d]"
      data-ui-rev={uiVersion}
      data-game-phase={hud?.phase ?? 'boot'}
    >
      {/* Isolated WebGL Viewport — never re-mounted by HUD updates */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full" />

      <OfflineIndicator />

      {!lanOpen && !onlineOpen && !bootDismissed && (
        <BootLoader ready={hud !== null && engineWarmed} onDismiss={handleBootDismiss} />
      )}

      {hud && hud.phase === 'title' && (
        <TitleOverlay
          atmosphere={hud.atmosphere}
          quality={hud.quality}
          difficulty={hud.difficulty}
          keybinds={hud.keybinds}
          mobileInputActive={hud.mobileInputActive}
          saveSlots={saveSlots}
          onLoadSlot={handleLoadSaveSlot}
          onNewSlot={handleCreateSaveSlot}
          onDeleteSlot={handleDeleteSaveSlot}
          onStart={handleStart}
          onSetAtmosphere={handleSetAtmosphere}
          onSetQuality={handleSetQuality}
          onSetDifficulty={handleSetDifficulty}
          onOpenControls={() => setControlsOpen(true)}
          onOpenMultiplayer={() => setMultiplayerMenuOpen(true)}
          onOpenSnowDiorama={() => setSnowDioramaOpen(true)}
          onQuit={handleQuit}
          onRestartUniverse={() => setRestartUniverseOpen(true)}
        />
      )}

      {hud && !hudHidden && (hud.phase === 'playing' || hud.phase === 'dying' || hud.phase === 'cutscene') && (
        <GameHUD
          hud={hud}
          onAttachMinimap={handleAttachMinimap}
          onCycleMinimapZoom={() => engineRef.current?.cycleMinimapZoom()}
          onTriggerPower={handleTriggerPower}
          onTogglePhoto={() => engineRef.current?.togglePhotoMode()}
          onScreenshot={() => engineRef.current?.captureScreenshot()}
          onHideHud={() => setHudHidden(true)}
          onToggleCamera={() => engineRef.current?.toggleFirstPerson()}
          onOpenMissions={() => setMissionsOpen(true)}
          onOpenSettings={() => setControlsOpen(true)}
          onCancelMiniTask={() => engineRef.current?.cancelMiniTask()}
          onPause={() => engineRef.current?.togglePause()}
          onMobileMove={handleMobileMove}
          onMobileLook={handleMobileLook}
          onMobileAction={handleMobileAction}
          onSkipCutscene={handleSkipCutscene}
          onSkipDeathSequence={handleSkipDeathSequence}
          onToggleSpacePowerMode={handleToggleSpacePowerMode}
          onTriggerReality={handleTriggerReality}
          onCycleCelestialForm={handleCycleCelestialForm}
          onToggleCreationMenu={handleToggleCreationMenu}
          onCastCreation={handleCastCreation}
          onReturnToCity={handleReturnToCity}
          onRestorePlanets={handleRestorePlanets}
          waypointsOpen={waypointsOpen}
          onToggleWaypoints={() => setWaypointsOpen((v) => !v)}
          onTeleportWaypoint={handleTeleportWaypoint}
          onWarpToTargetStar={handleWarpToTargetStar}
          onReturnToOrbit={handleReturnToOrbit}
          hudLayoutEditorOpen={hudLayoutEditorOpen}
          onOpenHudLayoutEditor={() => setHudLayoutEditorOpen(true)}
          onCloseHudLayoutEditor={() => setHudLayoutEditorOpen(false)}
          onUpdateMobileHudLayout={handleUpdateMobileHudLayout}
          onResetMobileHudLayout={handleResetMobileHudLayout}
          onSetQuality={handleSetQuality}
          onSetMobileControlsMode={handleSetMobileControlsMode}
          onCompleteMobileWizard={() => {
            engineRef.current?.completeMobileWizard();
            setUiVersion((v) => v + 1);
          }}
        />
      )}

      {hud && hudHidden && (hud.phase === 'playing' || hud.phase === 'dying' || hud.phase === 'cutscene') && (
        <button
          type="button"
          data-show-hud-btn="true"
          data-ui-interactive="true"
          onClick={(e) => {
            e.currentTarget.blur();
            setHudHidden(false);
          }}
          className="fixed top-3 right-3 sm:top-4 sm:right-4 z-40 cut-corner-sm bg-[#120820]/90 border border-[#a78bfa]/70 px-3 py-2 font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#ddd6fe] hover:text-white hover:border-[#c4b5fd] cursor-pointer shadow-[0_0_22px_rgba(167,139,250,0.35)]"
        >
          SHOW UI
        </button>
      )}

      {hud && hud.cheatUnlocked && saveData && (
        <CheatMenu
          hud={hud}
          missions={missions}
          upgrades={saveData.upgrades}
          onToggleCheat={handleToggleCheat}
          onSetCelestialForm={handleSetCelestialForm}
          onSetChaosPoints={handleSetChaosPoints}
          onReplayAbsorptionCutscene={handleReplayAbsorptionCutscene}
          onWarpToShadowCel={handleWarpToShadowCel}
          onJumpToMissionChapter={handleJumpToMissionChapter}
          onEnterSpace={handleEnterSpace}
          onWarpToBeingOfTheEnd={handleWarpToBeing}
          onReturnToCity={handleReturnToCity}
          onChooseEarthMode={handleChooseEarthMode}
          onRestorePlanets={handleRestorePlanets}
          onSetWantedLevel={handleSetWantedLevel}
          onHealFull={handleHealFull}
          onMaxUpgrades={handleMaxUpgrades}
        />
      )}

      <EarthEntryModal
        open={Boolean(hud?.earthEntryChoiceOpen && hud.phase === 'playing')}
        onChooseMode={handleChooseEarthMode}
      />

      <ProceduralEdgeModal
        open={Boolean(hud?.proceduralEdgePromptOpen && hud.phase === 'playing')}
        context={hud?.proceduralEdgePromptContext}
        onKeepGoing={handleKeepGoingProceduralEarth}
        onReturnToCity={handleReturnToCityFromPrompt}
        onReturnToSpace={handleReturnToSpaceFromPrompt}
      />

      {hud && (
        <PauseOutcomeModal
          hud={hud}
          onResume={() => engineRef.current?.togglePause()}
          onRespawnCheckpoint={() => engineRef.current?.respawnCheckpoint()}
          onOpenSettings={() => setControlsOpen(true)}
          onOpenMissions={() => setMissionsOpen(true)}
          onOpenMultiplayer={() => setMultiplayerMenuOpen(true)}
          onOpenSnowDiorama={() => setSnowDioramaOpen(true)}
          onTitle={() => engineRef.current?.returnToTitle()}
        />
      )}

      {saveData && (
        <MissionsUpgradesModal
          open={missionsOpen}
          missions={missions}
          miniTasks={miniTasks}
          activeMissionId={hud?.activeMissionId ?? null}
          activeMiniTaskId={hud?.miniTask?.id ?? null}
          save={saveData}
          villainArc={
            hud?.villainArc ?? {
              active: false,
              chapter: 1,
              totalChapters: 45,
              title: 'CH.1',
              objective: '',
              progress: 0,
              target: 1,
              completedCount: 0,
            }
          }
          dailyBounties={
            hud?.dailyBounties ?? saveData.dailyBounties ?? syncDailyBountiesForDate(undefined)
          }
          destroyedBodyIds={hud?.destroyedBodyIds ?? []}
          onRestorePlanets={handleRestorePlanets}
          onSelectMission={(id, teleport) => engineRef.current?.selectMission(id, teleport)}
          onSelectVillainMission={handleSelectVillainMission}
          onWarpToSingularityBoss={handleWarpToSingularityBoss}
          onStartMiniTask={handleStartMiniTask}
          onClaimDailyBounty={handleClaimDailyBounty}
          onTeleportDistrict={handleTeleportDistrict}
          onBuyUpgrade={handleBuyUpgrade}
          onBuyLimitBreak={handleBuyLimitBreak}
          onClose={() => setMissionsOpen(false)}
        />
      )}

      <LanMultiplayer open={lanOpen} onClose={() => setLanOpen(false)} />
      <LanMultiplayer open={onlineOpen} mode="online" onClose={() => setOnlineOpen(false)} />

      <MultiplayerMenu
        open={multiplayerMenuOpen}
        onClose={() => setMultiplayerMenuOpen(false)}
        onSelectLan={() => {
          setMultiplayerMenuOpen(false);
          setLanOpen(true);
        }}
        onSelectOnline={() => {
          setMultiplayerMenuOpen(false);
          setOnlineOpen(true);
        }}
      />

      <SnowDioramaOverlay
        open={snowDioramaOpen && !lanOpen && !onlineOpen}
        onClose={() => setSnowDioramaOpen(false)}
      />

      {saveData && (
        <ControlsModal
          open={controlsOpen}
          keybinds={hud?.keybinds ?? saveData.keybinds}
          quality={hud?.quality ?? saveData.quality}
          graphics={hud?.graphics ?? saveData.graphics}
          upgrades={saveData.upgrades}
          upgradeCap={saveData.upgradeCap}
          atmosphere={hud?.atmosphere ?? saveData.atmosphere}
          weather={hud?.weather ?? 'clear'}
          weatherAuto={hud?.weatherAuto ?? true}
          isFirstPerson={hud?.isFirstPerson ?? false}
          muted={hud?.muted ?? false}
          mobileControlsMode={hud?.mobileControlsMode ?? saveData.mobileControlsMode}
          mobileHudScale={hud?.mobileHudLayout.globalScale ?? saveData.mobileHudLayout?.globalScale ?? 1}
          screenOrientation={hud?.screenOrientation ?? saveData.screenOrientation ?? 'auto'}
          difficulty={hud?.difficulty ?? saveData.difficulty}
          allowInfiniteTerrain={Boolean(hud?.allowInfiniteTerrain ?? saveData.allowInfiniteTerrain)}
          superLaserUnlocked={Boolean(hud?.superLaserUnlocked ?? saveData.superLaserUnlocked)}
          superLaserUnlockCost={hud?.superLaserUnlockCost ?? 15000}
          shadowCelUnlocked={Boolean(hud?.shadowCelUnlocked ?? saveData.shadowCelUnlocked)}
          chaosPoints={hud?.chaosPoints ?? saveData.chaosPoints}
          autoHideHud={hud?.autoHideHud ?? saveData.autoHideHud ?? true}
          hudAlwaysShow={hud?.hudAlwaysShow ?? saveData.hudAlwaysShow ?? DEFAULT_HUD_ALWAYS_SHOW}
          hardwareSummary={hud?.hardwareSummary}
          saveSlots={saveSlots}
          activeSaveSlotId={activeSaveSlot}
          onLoadSaveSlot={handleLoadSaveSlot}
          onNewSaveSlot={handleCreateSaveSlot}
          onDeleteSaveSlot={handleDeleteSaveSlot}
          onSetQuality={handleSetQuality}
          onUpdateGraphics={handleUpdateGraphics}
          onSetUpgradeLevel={handleSetUpgradeLevel}
          onSetAtmosphere={handleSetAtmosphere}
          onSetWeather={handleSetWeather}
          onToggleView={() => engineRef.current?.toggleFirstPerson()}
          onTogglePhoto={() => {
            setControlsOpen(false);
            engineRef.current?.togglePhotoMode();
          }}
          onToggleMute={() => {
            engineRef.current?.toggleMute();
            setUiVersion((v) => v + 1);
          }}
          onSetMobileControlsMode={handleSetMobileControlsMode}
          onSetMobileHudScale={handleSetMobileHudScale}
          onUnlockCheatCode={handleUnlockCheatCode}
          onSetScreenOrientation={(mode) => {
            engineRef.current?.setScreenOrientation(mode);
            setUiVersion((v) => v + 1);
          }}
          onOpenHudLayoutEditor={() => {
            if (hud?.phase === 'title') handleStart();
            handleSetMobileControlsMode('on');
            setHudLayoutEditorOpen(true);
          }}
          onSetDifficulty={handleSetDifficulty}
          onSetAllowInfiniteTerrain={(allow) => {
            engineRef.current?.setAllowInfiniteTerrain(allow);
            setUiVersion((v) => v + 1);
          }}
          onUnlockSuperLaser={handleUnlockSuperLaser}
          onSetAutoHideHud={(enabled) => {
            engineRef.current?.setAutoHideHud(enabled);
            setUiVersion((v) => v + 1);
          }}
          onSetHudAlwaysShow={(widget, alwaysShow) => {
            engineRef.current?.setHudAlwaysShow(widget, alwaysShow);
            setUiVersion((v) => v + 1);
          }}
          onSetAllHudAlwaysShow={(alwaysShow) => {
            engineRef.current?.setAllHudAlwaysShow(alwaysShow);
            setUiVersion((v) => v + 1);
          }}
          onClearProps={handleClearProps}
          onClearAllData={handleClearAllData}
          onRemap={handleRemap}
          onResetSingleKeybind={handleResetSingleKeybind}
          onResetAllKeybinds={handleResetAllKeybinds}
          onClose={() => setControlsOpen(false)}
        />
      )}

      {restartUniverseOpen && (
        <RestartUniverseOverlay
          onComplete={() => {
            setRestartUniverseOpen(false);
            engineRef.current?.restartUniverse();
          }}
        />
      )}
    </div>
  );
}

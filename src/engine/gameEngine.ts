import * as THREE from 'three';
import {
  AtmospherePreset,
  CheatState,
  CelestialForm,
  CutsceneState,
  CutsceneVariant,
  DEFAULT_KEYBINDS,
  DifficultyMode,
  DistrictId,
  EarthZoneMode,
  GamePhase,
  GraphicsSettings,
  HeroAnimState,
  HudAlwaysShowMap,
  HudSnapshot,
  HudWidgetId,
  KeyBindings,
  LockOnScreenInfo,
  MinimapBlip,
  MiniTaskId,
  MiniTaskSummary,
  MissionDef,
  MobileControlsMode,
  MobileHudLayout,
  QualityPreset,
  SaveData,
  ScreenOrientationMode,
  SpacePowerMode,
  SpaceWaypoint,
  SunGlareInfo,
  UpgradeState,
  VillainMissionKind,
  WeatherType,
} from '../game/types';
import { SpatialHashGrid } from '../game/spatialGrid';
import {
  computeChargedJump,
  computeFallImpact,
  createWeatherState,
  MeleeMoveKind,
  resolveMeleeMove,
  stepWeatherState,
} from '../game/mechanics';
import {
  advanceCheatCodeBuffer,
  advanceDailyBounties,
  applyActOfService,
  BASE_UPGRADE_CAP,
  CELESTIAL_FORM_STATS,
  claimDailyBountyReward,
  clearAllPersistentSave,
  computeCameraLookOffsetRad,
  computeCosmicHazardDrainPerSec,
  computeDefaultMobileHudLayout,
  computeFlightBuildingSmash,
  computeNotorietyStars,
  computePlanetaryDaylightFactor,
  computeProgressiveFlightSpeed,
  computeSpaceRenderDistance,
  computeSuperLaserCcCost,
  createDefaultSave,
  formatKeybindLabel,
  getDailyBountyDateKey,
  getDifficultyMultipliers,
  getDistrictAt,
  getGraphicsPresetDefaults,
  getMobileBalancedGraphics,
  getRoadSurface,
  getSuperLaserUnlockState,
  getUpgradeCost,
  hydratePersistentSave,
  LIMIT_BREAK_COST,
  loadSaveData,
  OCEAN_SURFACE_Y,
  persistSaveData as persistLegacySaveData,
  purchaseSuperLaserUnlock,
  resolvePostShadowCelObjective,
  resolveVehicleBoxDepenetration,
  SECRET_CHEAT_CODE,
  sanitizeGraphicsSettings,
  sanitizeHudAlwaysShow,
  sanitizeMobileHudLayout,
  SHADOW_CEL_MISSIONS,
  stepVehicleOverWater,
  SUPER_LASER_UNLOCK_COST,
  syncDailyBountiesForDate,
  UPGRADE_CAP_STEP,
} from '../game/worldMath';
import {
  clearAllSaveSlotData as clearAllSaveSlotDataEnum,
  createNewSlot as createFreshSaveSlot,
  deleteSaveSlot as deleteSaveSlotRecord,
  ensureActiveSaveSlot,
  getActiveSaveSlot as readActiveSaveSlot,
  isSaveSlotId,
  listSaveSlots,
  loadSaveSlot as readSaveSlot,
  migrateLegacySave,
  promoteSaveSlotToLegacy,
  saveSaveSlot,
  setActiveSaveSlot as writeActiveSaveSlotPointer,
  type SaveSlotId,
  type SaveSlotMeta,
} from '../game/saveSlots';
import {
  createAdaptivePerfState,
  stepAdaptivePerfController,
} from '../game/performanceMath';
import { createRendererContext, RendererContext } from './renderer';
import { createCityTextures, CityTextures } from './textures';
import { createAtmosphere, AtmosphereSystem } from './atmosphere';
import { buildCityWorld, BuildingDamageResult, CityWorld, DestructibleProp } from './cityBuilder';
import { createDestructionFx } from './destructionFx';
import { computeLandingImpactEnergy, createCraterSystem } from './craterSystem';
import { createMiniTaskManager } from './miniTasks';
import { createVillainRig, VillainRig } from './villainRig';
import { createLivingWorld, HelicopterUnit, LivingWorld, TrafficVehicle } from './livingWorld';
import { createCombatSystem, CombatSystem, EnemyUnit } from './combatMissions';
import { CosmicBody, createCosmicSandbox, CosmicSandbox } from './cosmicSandbox';
import {
  BeingOfTheEnd,
  createBeingOfTheEnd,
  EDGE_OF_UNIVERSE_POS,
} from './beingOfTheEnd';
import {
  ASCENDED_POWER_LABEL,
  canForgeWhiteHole,
  computeBeingHitDamage,
  CREATION_COOLDOWN_SEC,
  CREATION_ORDER,
  CreationKind,
  creationKindHint,
  creationKindLabel,
  formatAscendedSpeedLabel,
  formatBeingAwakenedMessage,
  formatRealityResult,
  formatTotalCreationUnlockMessage,
  formatUnworthyEdgeMessage,
  formatWhiteHoleLockedMessage,
  formatWorthyMessage,
  nextCreationKind,
  REALITY_COOLDOWN_SEC,
  REALITY_POWER_LABEL,
} from '../game/endgame';
import { createPlanetaryWorld, PlanetaryWorld } from './planetaryWorld';
import { createProceduralEarth, ProceduralEarthWorld } from './proceduralEarth';
import { createMountainFog } from './mountainFog';
import { RapierPhysicsWorld } from './rapierPhysics';
import { SoundEngine } from './audio';
import { Scratch } from './scratch';

export interface GameEngineAPI {
  startGame: () => void;
  togglePause: () => void;
  restartRun: () => void;
  respawnCheckpoint: () => void;
  returnToTitle: () => void;
  setAtmosphere: (preset: AtmospherePreset) => void;
  setWeather: (weather: WeatherType | 'auto') => void;
  cycleWeather: () => void;
  setQuality: (quality: QualityPreset) => void;
  setGraphicsSettings: (partial: Partial<GraphicsSettings>) => void;
  setMobileControlsMode: (mode: MobileControlsMode) => void;
  setMobileHudLayout: (layout: MobileHudLayout) => void;
  setMobileHudScale: (scale: number) => void;
  resetMobileHudLayout: () => void;
  unlockCheatConsole: (code: string) => boolean;
  setChaosPoints: (amount: number) => void;
  setScreenOrientation: (mode: ScreenOrientationMode) => void;
  completeMobileWizard: () => void;
  setDifficulty: (mode: DifficultyMode) => void;
  clearProps: () => void;
  toggleMute: () => void;
  toggleFirstPerson: () => void;
  togglePhotoMode: () => void;
  captureScreenshot: () => boolean;
  selectMission: (missionId: string, teleport?: boolean) => void;
  selectVillainMission: (chapter: number) => void;
  warpToSingularityBoss: () => void;
  startMiniTask: (taskId: MiniTaskId, teleport?: boolean) => void;
  cancelMiniTask: () => void;
  teleportToDistrict: (district: Exclude<DistrictId, 'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE' | 'THE EDGE OF THE UNIVERSE'>) => void;
  purchaseUpgrade: (key: keyof UpgradeState) => boolean;
  /**
   * Buy the one-time Super Beam unlock (15,000 CC) after Shadow Cel falls.
   * `cheatBypass` is the sandbox path (free + ignores the victory gate).
   */
  unlockSuperLaser: (cheatBypass?: boolean) => boolean;
  buyLimitBreak: () => boolean;
  jumpToMissionChapter: (chapter: number) => void;
  setKeybind: (action: keyof KeyBindings, code: string) => void;
  resetSingleKeybind: (action: keyof KeyBindings) => void;
  resetKeybinds: () => void;
  triggerPower: (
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
  ) => void;
  triggerTelekinesis: () => void;
  triggerReality: () => void;
  castTotalCreation: (kind: CreationKind) => void;
  toggleCreationMenu: () => void;
  enterEdgeOfTheUniverse: () => void;
  unlockBeingOfTheEnd: () => void;
  defeatBeingOfTheEnd: () => void;
  spawnWhiteHoleAtAim: () => void;
  getEndgameState: () => {
    cosmicAscended: boolean;
    beingEndUnlocked: boolean;
    totalCreationUnlocked: boolean;
    edgeArenaActive: boolean;
    whiteHoleActive: boolean;
    beingHp: number;
    beingMaxHp: number;
  };
  toggleSpacePowerMode: () => void;
  skipDeathSequence: () => void;
  setHealHold: (active: boolean) => void;
  setMobileInput: (moveX: number, moveY: number) => void;
  addMobileLook: (dx: number, dy: number) => void;
  setMobileAction: (
    action: 'jump' | 'melee' | 'swing' | 'laser' | 'superLaser' | 'heal' | 'sneak' | 'sprint',
    active: boolean,
  ) => void;
  toggleCheat: (key: keyof CheatState) => void;
  setDarkCelActive: (active: boolean) => void;
  setCelestialForm: (form: CelestialForm) => void;
  cycleCelestialForm: () => void;
  replayAbsorptionCutscene: () => void;
  skipCutscene: () => void;
  warpToShadowCel: () => void;
  enterSpace: () => void;
  returnToCity: () => void;
  teleportSpaceWaypoint: (id: string) => void;
  warpToTargetStar: () => void;
  chooseEarthEntryMode: (mode: EarthZoneMode) => void;
  keepGoingProceduralEarth: () => void;
  returnToCityFromPrompt: () => void;
  returnToSpaceFromPrompt: () => void;
  returnToOrbitFromPlanet: () => void;
  setAllowInfiniteTerrain: (allow: boolean) => void;
  setAutoHideHud: (enabled: boolean) => void;
  setHudAlwaysShow: (widget: HudWidgetId, alwaysShow: boolean) => void;
  setAllHudAlwaysShow: (alwaysShow: boolean) => void;
  setUiBlocked: (blocked: boolean) => void;
  /** Pause the open-world render/simulation while a LAN match owns the screen. */
  setSuspended: (suspended: boolean) => void;
  setWantedLevel: (stars: number) => void;
  healFull: () => void;
  maxUpgrades: () => void;
  /** Manually set one upgrade tier (used by Settings to slow Cel back down). */
  setUpgradeLevel: (
    key: 'laserPower' | 'flightThrust' | 'armorPlating' | 'bioDevastation',
    level: number,
  ) => void;
  restorePlanets: () => void;
  getSaveData: () => SaveData;
  /** Resolves after shader compilation + warm frames (boot gate). */
  prewarm: () => Promise<void>;
  /** Metadata for every save slot (empty slots included). Never throws. */
  getSaveSlots: () => SaveSlotMeta[];
  /** Slot the engine autosaves into, or null when no slot exists yet. */
  getActiveSaveSlot: () => SaveSlotId | null;
  /** Re-point the autosave target without reloading (pointer write only). */
  setActiveSaveSlot: (id: SaveSlotId) => boolean;
  /**
   * Load a chronicle. Writes the slot blob to the legacy mirror, flips the
   * active pointer and reloads the page — a clean reload is the only safe way
   * to rebuild the Rapier/Three world from another save.
   */
  loadSaveSlot: (id: SaveSlotId) => void;
  /** Create a fresh chronicle in `id` (keeps global controls), then reload into it. */
  createSaveSlot: (id: SaveSlotId) => void;
  /** Delete a chronicle; deleting the live one reloads into the next slot. */
  deleteSaveSlot: (id: SaveSlotId) => void;
  getMissions: () => MissionDef[];
  getMiniTasks: () => MiniTaskSummary[];
  claimDailyBounty: (id: string) => boolean;
  setMinimapCanvas: (canvas: HTMLCanvasElement | null) => void;
  cycleMinimapZoom: () => void;
  clearAllSaveData: () => void;
  /** Story reset that preserves controls/settings and turns every cheat off. */
  restartUniverse: () => void;
  dispose: () => void;
}

export function createGameEngine(
  container: HTMLElement,
  onHudUpdate: (snap: HudSnapshot) => void,
): GameEngineAPI {
  // =========================================================================
  // SAVE SLOT BOOTSTRAP (data-loss sensitive — read the whole block first)
  //
  // Boot order is deliberately: migrate → choose the active slot → load it.
  //   1. `migrateLegacySave()` copies a pre-slot `amazing_cel_villain_save_v1`
  //      blob into slot 1 exactly once (marker-guarded, so wiping slots can
  //      never resurrect deleted progress from the legacy mirror).
  //   2. `ensureActiveSaveSlot()` guarantees this session has an autosave
  //      target, seeding it from the just-loaded legacy blob when needed.
  //   3. The SLOT blob wins over the legacy blob, because the legacy key is
  //      only a mirror of the active slot (kept in sync on every persist).
  // =========================================================================
  migrateLegacySave();
  const legacySnapshot = loadSaveData();
  let activeSaveSlotId: SaveSlotId = ensureActiveSaveSlot(legacySnapshot);
  const save = readSaveSlot(activeSaveSlotId) ?? legacySnapshot;
  // Every existing `persistSaveData(save)` call site below now lands in the
  // ACTIVE slot (plus the legacy + IndexedDB mirror) with no call-site churn.
  let slotWritesSuppressed = false;
  const persistSaveData = (data: SaveData): void => {
    if (slotWritesSuppressed) return;
    if (saveSaveSlot(activeSaveSlotId, data)) return;
    // Storage unavailable (private mode / quota): still keep the legacy mirror.
    persistLegacySaveData(data);
  };
  // One-time mobile migration: older saves/default installs inherit desktop
  // rendering budgets. Version 4 adds the mobile-specific fill-rate preset.
  // Explicit Low/Ultra/Max/Custom choices are respected on repeat migrations.
  const isMobileDevice =
    window.matchMedia?.('(pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const mobilePerfMigration = save.mobilePerfMigration ?? 0;
  if (isMobileDevice && mobilePerfMigration < 4) {
    if (mobilePerfMigration < 3 || save.quality === 'high' || save.quality === 'medium') {
      save.quality = 'medium';
      save.graphics = getMobileBalancedGraphics();
    }
    if (mobilePerfMigration < 3) save.mobileHudLayout = computeDefaultMobileHudLayout();
    save.autoHideHud = true;
    save.mobilePerfMigration = 4;
    persistSaveData(save);
  }
  // Desktop players keep a permanent HUD by default. This one-shot migration
  // flips old PC saves that inherited the mobile auto-hide default.
  if (!isMobileDevice && !save.autoHideHudPcMigration) {
    save.autoHideHud = false;
    save.autoHideHudPcMigration = true;
    persistSaveData(save);
  }
  if (save.screenOrientation && save.screenOrientation !== 'auto') {
    const nativeBridge = (window as unknown as { CelNative?: { setOrientation?: (m: string) => void } }).CelNative;
    nativeBridge?.setOrientation?.(save.screenOrientation);
  }
  let userClearedAllData = false;
  const rctx: RendererContext = createRendererContext(container, save.quality);
  const { scene, camera, renderer, isSoftwareGl } = rctx;

  const grid = new SpatialHashGrid(24);
  const textures: CityTextures = createCityTextures(renderer);
  const atmosphere: AtmosphereSystem = createAtmosphere(scene, renderer, isSoftwareGl);
  const city: CityWorld = buildCityWorld(scene, grid, textures, isSoftwareGl);
  const destructionFx = createDestructionFx(scene, isSoftwareGl);
  const craters = createCraterSystem(scene);
  const spawnGroundCrater = (
    x: number,
    y: number,
    z: number,
    radius: number,
    depth: number,
    energy?: number,
  ) => {
    const res = craters.spawnCrater(x, y, z, radius, depth, { energy });
    city.deformGroundAtCrater(x, z, res.radius, res.depth);
    return res;
  };
  const rapier = new RapierPhysicsWorld(grid);
  rapier.setCraterDepthProvider(craters.sampleCraterDepth);

  const villain: VillainRig = createVillainRig(scene, textures, isSoftwareGl);
  const living: LivingWorld = createLivingWorld(scene, textures, isSoftwareGl);
  const cosmic: CosmicSandbox = createCosmicSandbox(scene, isSoftwareGl);
  const being: BeingOfTheEnd = createBeingOfTheEnd(scene, isSoftwareGl);
  const planetaryWorld: PlanetaryWorld = createPlanetaryWorld(scene, isSoftwareGl);
  const proceduralEarth: ProceduralEarthWorld = createProceduralEarth(scene, grid, textures, isSoftwareGl, {
    insert: (box) => rapier.insertStaticBox(box),
    remove: (id) => rapier.removeColliderById(id),
  });
  // Localized mountain-ridge cloud banks (procedural Earth only; pooled + capped).
  const mountainFog = createMountainFog(scene);

  let earthMode: EarthZoneMode = 'horizon_city';
  let inSpace = false;

  const getActiveEarthFloor = (x: number, z: number): { y: number; solid: boolean; onBridge: boolean } => {
    if (combat.singularityArenaActive) {
      return { y: 120000, solid: true, onBridge: false };
    }
    if (planetaryWorld.isActive()) {
      return { y: planetaryWorld.sampleHeight(x, z), solid: true, onBridge: false };
    }
    if (earthMode === 'procedural_earth' && proceduralEarth.isActive()) {
      return {
        y: proceduralEarth.sampleHeight(x, z),
        solid: proceduralEarth.getBiomeAt(x, z) !== 'ocean',
        onBridge: false,
      };
    }
    const s = getRoadSurface(x, z);
    const dent = s.onLand && !s.onBridge ? craters.sampleCraterDepth(x, z) : 0;
    return {
      y: s.onLand ? s.y - dent : OCEAN_SURFACE_Y + 0.35,
      solid: s.onLand,
      onBridge: s.onBridge,
    };
  };

  destructionFx.setGroundHeightSampler((x, z) => getActiveEarthFloor(x, z).y);
  rapier.setGroundSurfaceProvider((x, z) => {
    const f = getActiveEarthFloor(x, z);
    return { y: f.y, solid: f.solid };
  });
  void rapier.init(grid.getAllBoxes());

  const sound = new SoundEngine();
  const combat: CombatSystem = createCombatSystem(
    scene,
    living,
    sound,
    save.completedMissions,
    isSoftwareGl,
  );
  combat.setDifficulty(save.difficulty);
  const miniTasks = createMiniTaskManager(
    scene,
    save.miniTaskBestTimes,
    save.miniTaskBestScores,
  );

  const perfState = createAdaptivePerfState(rctx.hardwareProfile);
  const perfRing = new Float32Array(30);
  let perfRingIdx = 0;

  const applyAdaptiveBudgets = () => {
    const hw = rctx.hardwareProfile;
    const enabled = Boolean(save.graphics.adaptivePerformance);
    const effLod = enabled ? hw.lodDistanceScale * perfState.lodScale : 1.0;
    const effParticle = enabled ? hw.maxDynamicParticlesScale * perfState.lodScale : 1.0;
    rctx.applyAdaptiveTuning(enabled ? perfState.resFactor : 1.0, enabled ? perfState.shadowInterval : 1);
    city.setTextureRenderDistance(save.graphics.textureRenderDistance * effLod);
    atmosphere.setParticleBudgetScale(effParticle);
    living.setParticleScale(Math.max(0.32, (0.5 + save.graphics.crowdDensity * 0.75) * effParticle));
  };

  const applyCustomGraphics = (g: GraphicsSettings) => {
    const cosmicSpaceView = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive;
    rctx.applyGraphicsSettings(g, cosmicSpaceView);
    cosmic.setMaxViewDistance(computeSpaceRenderDistance(g.renderDistance));
    cosmic.setShowOrbitLines(g.showOrbitLines);
    const atmoQ: QualityPreset =
      g.shadowQuality === 'off'
        ? 'low'
        : g.shadowQuality === 'low'
          ? 'medium'
          : g.shadowQuality === 'medium'
            ? 'high'
            : save.quality === 'max'
              ? 'max'
              : 'ultra';
    atmosphere.setQuality(atmoQ);
    atmosphere.setWaterQuality(g.waterQuality);
    atmosphere.setRenderDistance(g.renderDistance);
    proceduralEarth.setRenderDistance(g.renderDistance);
    planetaryWorld.setRenderDistance(g.renderDistance);
    destructionFx.setPhysicsMode(g.destructionPhysics);
    cosmic.setOptimizedDestruction(g.destructionPhysics === 'optimized');
    // Anisotropic filtering multiplies texture fetches on tiled mobile GPUs.
    const maxAnisoCap = isMobileDevice
      ? rctx.hardwareProfile.ramTier === '4gb'
        ? 2
        : 4
      : rctx.hardwareProfile.ramTier === '4gb'
        ? 4
        : rctx.hardwareProfile.ramTier === '8gb'
          ? 8
          : 16;
    textures.setAnisotropy(
      Math.min(
        maxAnisoCap,
        save.quality === 'max'
          ? 16
          : g.textureRenderDistance >= 900
            ? 16
            : save.quality === 'ultra'
              ? 12
              : 8,
      ),
    );
    living.setCrowdDensity(g.crowdDensity);
    if (!g.adaptivePerformance) {
      stepAdaptivePerfController(perfState, 16.67, false);
    }
    applyAdaptiveBudgets();
  };
  applyCustomGraphics(save.graphics);

  cosmic.setOnDestructionEvent((ev) => {
    cosmicBlackout = Math.max(cosmicBlackout, ev.kind === 'shatter' ? 0.96 : 0.78);
    trauma = Math.min(1, trauma + (ev.kind === 'shatter' ? 0.95 : 0.65));
    hitstopTimer = Math.max(hitstopTimer, ev.kind === 'shatter' ? 0.065 : 0.04);
    sound.playExplosion();
    sound.playBuildingCollapse();
  });
  // Planet/star detonations are hot, heavy and physical: shake the camera,
  // stop the frame for a beat and feed the bloom/heat-haze pass.
  cosmic.setOnExplosion((ev) => {
    destructionFx.addTrauma(ev.strength, ev.hitstopSec);
    trauma = Math.min(1, trauma + ev.strength * 0.55);
    hitstopTimer = Math.max(hitstopTimer, ev.hitstopSec);
  });

  const weather = createWeatherState(save.atmosphere === 'night_rain' ? 'rain' : 'clear');

  // Attach 1st-person gauntlet viewmodel to camera
  camera.add(villain.fpViewModel);
  scene.add(camera);

  atmosphere.setPreset(save.atmosphere, city.wetMaterials, city.emissiveMaterials);
  living.setRainUmbrellas(weather.rainIntensity > 0.25);

  // Compile shaders + render two warm frames BEFORE the boot loader is allowed
  // to dismiss. This removes the first-interaction/render hitch on PC/mobile.
  const prewarmPromise: Promise<void> = (async () => {
    if (isSoftwareGl) return;
    try {
      villain.prewarmShaders(renderer, camera);
      await rctx.prewarmShaders();
      rctx.renderFrame();
      rctx.renderFrame();
    } catch {
      /* constrained driver */
    }
  })();

  // =========================================================================
  // GAMEPLAY & PHYSICS STATE (Fixed 60Hz Rapier3D WASM Accumulator)
  // =========================================================================
  const FIXED_DT = 1 / 60;
  let physicsAccum = 0;
  let phase: GamePhase = 'title';
  let elapsed = 0;
  let fpsSmooth = 60;
  let lastHudEmitMs = performance.now();
  // The old 50ms frame-loop emitter plus a second 50ms interval could render
  // the entire React HUD ~40 times/sec. Mobile uses one 10Hz stream instead;
  // gameplay-critical events still call emitHud() immediately.
  const hudIntervalMs = isMobileDevice ? 100 : 50;
  let forceHudEmit = false;
  let hudEmitCount = 0;
  let prevEmittedHp = -1;
  let prevEmittedHeal = false;
  let prevEmittedGrounded = true;
  let prevEmittedBossHpKey = '';
  let prevEmittedBanner = '';
  let hitstopTimer = 0;
  let trauma = 0;
  let damageFlash = 0;
  let parryFlash = 0;
  let bannerText = '';
  let bannerTimer = 0;
  let transitionVeil = 0;
  let transitionLabel = '';
  let prevUmbrellaRain = weather.rainIntensity > 0.25;

  // Player kinematic & power state (spawns on bustling Grand Central Avenue facing north skyline!)
  const SPAWN_X = 0;
  const SPAWN_Y = 0.06;
  const SPAWN_Z = 84;

  const player = {
    x: SPAWN_X,
    y: SPAWN_Y,
    z: SPAWN_Z,
    prevX: SPAWN_X,
    prevY: SPAWN_Y,
    prevZ: SPAWN_Z,
    renderX: SPAWN_X,
    renderY: SPAWN_Y,
    renderZ: SPAWN_Z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.PI, // Facing north (-Z) directly toward Midtown canyon
    pitch: -0.08,
    grounded: true,
    coyoteTimer: 0,
    jumpBuffer: 0,
    chargeTime: 0,
    isFlying: false,
    isGliding: false,
    isSwinging: false,
    swingSide: 1 as -1 | 1,
    isWallRunning: false,
    wallNormalX: 0,
    wallNormalZ: 0,
    airDashLeft: 2,
    webAnchor: new THREE.Vector3(),
    webLength: 20,
    hp: 100 + save.upgrades.armorPlating * 25,
    maxHp: 100 + save.upgrades.armorPlating * 25,
    surge: 100,
    maxSurge: 100,
    score: 0,
    combo: 0,
    comboTimer: 0,
    chaosHeat: 0,
    buildingsToppled: 0,
    enemiesDefeated: 0,
    meleeCombo: 0,
    meleeComboWindow: 0,
    meleeTimer: 0,
    meleeAction: 'none' as MeleeMoveKind | 'none',
    meleeAnimState: 'melee_1' as HeroAnimState,
    meleeCharging: false,
    meleeChargeTime: 0,
    meleeSlamPending: false,
    dropkickActive: false,
    launchKickTimer: 0,
    launchKickDamage: 90,
    launchKickTarget: null as THREE.Vector3 | null,
    launchKickEnemy: null as EnemyUnit | null,
    launchKickVehicle: null as TrafficVehicle | null,
    parryTimer: 0,
    invulnTimer: 0,
    stepTimer: 0,
    sonicPlayed: false,
    animState: 'idle' as HeroAnimState,
    laserHeat: 0,
    laserOverheated: false,
    laserToggle: false,
    laserActive: false,
    laserTickAcc: 0,
    superLaserCharging: false,
    superLaserCharge: 0,
    superLaserFireTimer: 0,
    superLaserTickAcc: 0,
    cdSuperLaser: 0,
    cdTendrils: 0,
    cdBioSlam: 0,
    cdDevastator: 0,
    cdDodge: 0,
    heliMissileCd: 0,
    heliBigMissileCd: 0,
    deathTimer: 0,
    outOfCombatTimer: 0,
    fallDuration: 0,
    peakFallSpeed: 0,
    rollTimer: 0,
    landTimer: 0,
    prevHorizSpeed: 0,
    isFirstPerson: false,
    photoMode: false,
    carEjectTimer: 0,
    carEjectSlamPending: false,
    drivingVehicle: null as TrafficVehicle | null,
    pilotingHeli: null as HelicopterUnit | null,
    lockedHeli: null as HelicopterUnit | null,
  };

  // Helicopter Missile Pool (rapid rockets + BIG tactical warhead)
  interface HeliMissile {
    mesh: THREE.Mesh;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    isBig: boolean;
    life: number;
  }
  const heliMissiles: HeliMissile[] = [];
  const rocketGeo = new THREE.CylinderGeometry(0.14, 0.22, 1.5, 6);
  rocketGeo.rotateX(Math.PI / 2);
  const bigMissileGeo = new THREE.CylinderGeometry(0.36, 0.56, 3.2, 8);
  bigMissileGeo.rotateX(Math.PI / 2);
  const rocketMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  const bigMissileMat = new THREE.MeshBasicMaterial({ color: 0xff244c });
  let mobileSuperLaserHeld = false;
  let mobileLaserHeld = false;
  let mobileHealHeld = false;
  let mobileHealPressStartMs = 0;
  let mobileSneakHeld = false;
  let mobileSprintHeld = false;

  // Kneeling Healing Sanctuary state (Hold Parry >= 0.24s; 2x incoming damage if ambushed)
  let parryHoldSec = 0;
  let parryHoldStartMs = 0;
  let parryWasHeld = false;
  let isHealing = false;
  let healPulseAcc = 0;

  // Look-away auto-untarget timer
  let lockLookAwaySec = 0;

  // Targeted Bio-Slam homing leap state
  let bioSlamLeapTimer = 0;
  const bioSlamLeapTarget = new THREE.Vector3();

  // Dark Cel Universal Telekinesis state (planets, enemies, vehicles, ripped building slabs)
  interface TelekinesisHold {
    kind: 'planet' | 'enemy' | 'vehicle' | 'chunk';
    body?: CosmicBody;
    enemy?: EnemyUnit;
    vehicle?: TrafficVehicle;
    chunkMesh?: THREE.Mesh;
    label: string;
    holdDist: number;
    pos: THREE.Vector3;
  }
  interface ThrownTkChunk {
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    life: number;
  }
  let tkHold: TelekinesisHold | null = null;
  const tkThrownChunks: ThrownTkChunk[] = [];
  const tkChunkGeo = new THREE.BoxGeometry(3.2, 2.2, 3.2);
  const tkChunkMat = new THREE.MeshStandardMaterial({
    color: 0x3b2c54,
    emissive: 0x9d174d,
    emissiveIntensity: 0.55,
    roughness: 0.65,
    metalness: 0.2,
  });

  // Camera tracking state
  let camYaw = 0; // Camera sits behind Cel looking north (-Z)
  let camPitch = 0.04;
  let camLookOffset = 0;
  const camPos = new THREE.Vector3(0.65, 2.9, 89.2);
  const camLook = new THREE.Vector3(0, 2.1, 74);
  const frameProjScreenMat = new THREE.Matrix4();
  const frameFrustum = new THREE.Frustum();

  // Input state
  const keysHeld = new Set<string>();
  const keysJustPressed = new Set<string>();
  let mouseLeftHeld = false;
  let mouseRightHeld = false;
  let lastSpaceTap = 0;
  let mobileMoveX = 0;
  let mobileMoveY = 0;
  let mobileMoveMagnitude = 0;
  let pointerLocked = false;
  let minimapCanvas: HTMLCanvasElement | null = null;
  let lastMinimapBlips: MinimapBlip[] = [];
  let lastMinimapOffEarth = false;
  let minimapZoomLevel = 0;
  let superLaserCcFrac = 0;
  let squadSpawnAcc = 0;
  let disposed = false;
  let suspended = false;
  let uiBlocked = false;

  const setBanner = (text: string, dur = 2.6) => {
    bannerText = text;
    bannerTimer = dur;
  };

  // Cosmic Godhood, Persistent Cheats ("HENRYJAYZ") & Absorption Cutscene State
  const cheats: CheatState = {
    godMode: false,
    noCooldowns: false,
    oneHitKill: false,
    superSpeed: false,
    unlimitedCc: false,
  };
  let cheatBuffer = '';
  const resolvedInitialForm: CelestialForm =
    save.celestialForm === 'celestial' &&
    (save.celestialUnlocked || save.totalCreationUnlocked)
      ? 'celestial'
      : save.celestialForm === 'shadow' || save.celestialForm === 'dark'
        ? save.celestialForm
        : save.darkCelActive
          ? 'dark'
          : 'base';
  let celestialForm: CelestialForm = resolvedInitialForm;
  let darkCelActive = celestialForm === 'dark';
  let shadowCelActive = celestialForm === 'shadow';
  /** Single source of truth for form multipliers/HUD identity. */
  const formStats = () => CELESTIAL_FORM_STATS[celestialForm];
  const formPowersActive = () => celestialForm !== 'base';
  const formHpBonus = () => formStats().hpBonus;
  let spacePowerMode: SpacePowerMode = 'space';
  let spaceReentryCooldown = 0;
  let reentryBlockedBodyId: string | null = null;
  let landedPlanetId: string | null = null;
  let landedPlanetName = '';
  let gasInteriorBodyId: string | null = null;
  let gasEntryCooldown = 0;
  let earthEntryChoiceOpen = false;
  let proceduralEdgePromptOpen = false;
  let proceduralEdgePromptDismissed = false;
  let proceduralEdgePromptContext: 'city_exit' | 'frontier' = 'city_exit';
  let allowCityReentryOnApproach = false;
  let copInterceptorCd = 5.5;
  let dyingElapsedSec = 0;
  let flightSmashFxCd = 0;
  let superBeamDarken = 0;
  let cosmicBlackout = 0;
  let cosmicAscended = Boolean(save.cosmicAscended);
  let beingEndUnlocked = Boolean(save.beingEndUnlocked);
  let totalCreationUnlocked = Boolean(save.totalCreationUnlocked);
  let edgeArenaActive = false;
  let edgeTrapped = false;
  let realityCooldown = 0;
  let realityFlash = 0;
  /** Holds the ragged reality tear on screen long enough to actually read. */
  let realityTearHold = 0;
  let creationMenuOpen = false;
  let creationSelection: CreationKind = 'galaxy';
  let creationCooldown = 0;
  let universeTear = 0;
  let superLaserFiring = false;
  let flightHoldSec = 0;
  let sprintHoldSec = 0;
  let warpDodgeHoldSec = 0;
  let warpDodgeChargeStartMs = 0;
  let warpDodgeWasHeld = false;
  let warpBoostTimer = 0;
  let warpBoostMax = 1;
  let warpBoostPower = 0;
  let debugWarpHeldFrames = 0;
  let debugWarpLastState: {
    heldKey: boolean;
    flying: boolean;
    inVehicle: boolean;
    observedHeld: boolean;
  } = { heldKey: false, flying: false, inVehicle: false, observedHeld: false };
  let flightAccelTier = 0;
  let cutsceneTimer = 0;
  let cutsceneDuration = 6.2;
  let cutsceneVariant: CutsceneVariant = 'absorption';
  let cutsceneTransformed = false;
  const cutsceneSourcePos = new THREE.Vector3();
  let nearestPlanetId: string | null = null;
  let nearestPlanetName: string | null = null;
  let nearestPlanetKind = 'planet';
  let nearestPlanetIntegrity = 100;
  let nearestPlanetSliced = false;
  let spaceHazardKind: 'none' | 'vacuum' | 'sun' | 'blackhole' = 'none';
  let spaceHazardRate = 0;

  const isMobileInputActive = (): boolean => {
    if (save.mobileControlsMode === 'on') return true;
    if (save.mobileControlsMode === 'off') return false;
    if (
      mobileMoveX !== 0 ||
      mobileMoveY !== 0 ||
      mobileLaserHeld ||
      mobileSuperLaserHeld ||
      mobileHealHeld ||
      mobileSneakHeld ||
      mobileSprintHeld
    ) {
      return true;
    }
    if (typeof window !== 'undefined') {
      return window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 860;
    }
    return false;
  };

  // 45-Chapter Villain Arc persistent state & Singularity Void Finale helpers
  let villainArcChapter = Math.max(1, Math.min(SHADOW_CEL_MISSIONS.length, save.villainArcChapter ?? 1));
  let villainArcProgress = Math.max(0, save.villainArcProgress ?? 0);
  const villainCompletedSet = new Set<string>(save.villainCompletedMissions ?? []);
  const countedSlicedPlanets = new Set<string>();
  const countedDestroyedPlanets = new Set<string>();

  const currentVillainDef = () => SHADOW_CEL_MISSIONS[villainArcChapter - 1] ?? SHADOW_CEL_MISSIONS[0];

  const advanceVillainProgress = (kind: VillainMissionKind, delta = 1, targetPlanetId?: string) => {
    if (!formPowersActive() && !save.darkCelUnlocked && !save.shadowCelUnlocked) return;
    const def = currentVillainDef();
    if (!def || def.kind !== kind) return;
    if (def.targetPlanetId && targetPlanetId && def.targetPlanetId !== targetPlanetId) return;
    if (villainCompletedSet.has(def.id)) return;
    villainArcProgress = Math.min(def.targetCount, villainArcProgress + delta);
    if (villainArcProgress >= def.targetCount) {
      villainCompletedSet.add(def.id);
      save.villainCompletedMissions = Array.from(villainCompletedSet);
      save.chaosPoints += def.rewardCp;
      sound.playBioSlam();
      if (villainArcChapter < SHADOW_CEL_MISSIONS.length) {
        villainArcChapter += 1;
        villainArcProgress = 0;
        const nextDef = currentVillainDef();
        setBanner(`VILLAIN CHAPTER COMPLETE (+${def.rewardCp.toLocaleString()} CC) · NEXT: ${nextDef.title}`, 3.6);
      } else {
        setBanner(`ALL 45 VILLAIN CHAPTERS MASTERED!`, 4.0);
      }
    }
    save.villainArcChapter = villainArcChapter;
    save.villainArcProgress = villainArcProgress;
    save.villainCompletedMissions = Array.from(villainCompletedSet);
    persistSaveData(save);
  };

  // Daily District Demolition Bounties (deterministic date-seeded across Horizon City's 5 districts)
  let dailyBountiesState = syncDailyBountiesForDate(save.dailyBounties, getDailyBountyDateKey());
  save.dailyBounties = dailyBountiesState;

  const ensureCurrentDailyBounties = () => {
    const todayKey = getDailyBountyDateKey();
    if (dailyBountiesState.dateKey !== todayKey) {
      dailyBountiesState = syncDailyBountiesForDate(undefined, todayKey);
      save.dailyBounties = dailyBountiesState;
      persistSaveData(save);
    }
  };

  const trackDailyBounty = (
    district: DistrictId,
    category: import('../game/types').DailyBountyCategory,
    delta = 1,
  ) => {
    if (earthMode !== 'horizon_city' || inSpace || combat.singularityArenaActive) return;
    ensureCurrentDailyBounties();
    const res = advanceDailyBounties(dailyBountiesState, district, category, delta);
    if (res.state !== dailyBountiesState) {
      dailyBountiesState = res.state;
      save.dailyBounties = dailyBountiesState;
      persistSaveData(save);
      if (res.newlyCompleted.length > 0) {
        const b = res.newlyCompleted[0];
        sound.playBioSlam();
        setBanner(`DAILY BOUNTY READY: ${b.title} (+${b.rewardCp.toLocaleString()} CC)`, 3.2);
      }
    }
  };

  const withCheatDmg = (base: number) =>
    cheats.oneHitKill
      ? Math.max(15000, base * 150)
      : base * formStats().damageMult * (cosmicAscended ? 750 : 1);
  const flightBoxQuery: import('../game/spatialGrid').AABB[] = [];

  const syncPlayerPowerScale = () => {
    const upgTotal =
      save.upgrades.laserPower +
      save.upgrades.flightThrust +
      save.upgrades.armorPlating +
      save.upgrades.bioDevastation;
    combat.setPlayerPowerScale(player.maxHp, upgTotal);
  };
  villain.setCelestialForm(celestialForm);
  syncPlayerPowerScale();

  /**
   * Applies a form identity everywhere it matters: rig costume, save flags,
   * HP bonus, combat power scale, body dataset and HUD.
   */
  const applyCelestialForm = (form: CelestialForm, persist = true, heal = true) => {
    if (form === 'celestial' && !(save.celestialUnlocked || save.totalCreationUnlocked || totalCreationUnlocked)) {
      setBanner('THE CELESTIAL CEL IS EARNED BY DEFEATING THE BEING OF THE END', 2.8);
      return;
    }
    celestialForm = form;
    darkCelActive = form === 'dark';
    shadowCelActive = form === 'shadow';
    save.celestialForm = form;
    save.darkCelActive = darkCelActive;
    save.shadowCelActive = shadowCelActive;
    if (form === 'celestial') save.celestialUnlocked = true;
    if (form !== 'base') save.shadowCelUnlocked = true;
    if (form === 'dark' || form === 'celestial') save.darkCelUnlocked = true;
    if (persist) persistSaveData(save);
    villain.setCelestialForm(form);
    player.maxHp =
      100 +
      save.upgrades.armorPlating * 25 +
      formHpBonus() +
      (cosmicAscended ? 25000 : 0);
    player.hp = heal
      ? player.maxHp
      : Math.min(player.maxHp, Math.max(1, player.hp));
    syncPlayerPowerScale();
    if (typeof syncBodyDataset === 'function') syncBodyDataset();
    if (typeof emitHud === 'function') emitHud();
  };

  /**
   * Cycles only the forms the player has actually earned. Base Cel is always
   * available, so a player who wants the classic (weaker) moveset can return
   * to it instantly instead of being stuck in Dark/Celestial.
   */
  const cycleCelestialForm = () => {
    const order: CelestialForm[] = ['base'];
    if (save.shadowCelUnlocked || save.darkCelUnlocked || formPowersActive()) order.push('shadow');
    if (save.darkCelUnlocked || celestialForm === 'celestial') order.push('dark');
    if (save.celestialUnlocked || totalCreationUnlocked) order.push('celestial');
    const index = Math.max(0, order.indexOf(celestialForm));
    const next = order[(index + 1) % order.length];
    applyCelestialForm(next);
    sound.playSonicBoom();
    setBanner(
      `${formStats().label} FORM — DMG x${formStats().damageMult.toFixed(2)} · HP +${formHpBonus()} · [${formatKeybindLabel(save.keybinds.formCycle)}] SWITCH`,
      3.0,
    );
  };

  /** Mobile haptics: scales the vibration length by the player's intensity. */
  const vibrateHaptic = (baseMs: number) => {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    const intensity = save.graphics.hapticsIntensity ?? 0.8;
    if (intensity <= 0.01) return;
    try {
      navigator.vibrate(Math.max(6, Math.round(baseMs * intensity)));
    } catch {
      /* unsupported / blocked */
    }
  };

  const triggerTransition = (label: string) => {
    transitionVeil = 1;
    transitionLabel = label;
    trauma = Math.max(trauma, 0.28);
  };

  const snapTransitionView = () => {
    const dist = player.isFlying ? 6.6 : 5.2;
    const cosP = Math.cos(camPitch);
    camPos.set(
      player.renderX + Math.sin(camYaw) * cosP * dist,
      player.renderY + 1.65 + Math.sin(camPitch) * dist + 0.5,
      player.renderZ + Math.cos(camYaw) * cosP * dist,
    );
    camLook.set(
      player.renderX - Math.sin(camYaw) * 8,
      player.renderY + 1.65 - Math.sin(camPitch) * 6,
      player.renderZ - Math.cos(camYaw) * 8,
    );
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    camera.updateMatrixWorld();
    villain.root.position.set(player.renderX, player.renderY, player.renderZ);
    const cosmicSpaceView = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive;
    atmosphere.update(
      0.016,
      elapsed,
      camera.position.x,
      camera.position.y,
      camera.position.z,
      weather,
      city.wetMaterials,
      camYaw,
      cosmicSpaceView || combat.singularityArenaActive,
      superBeamDarken,
      earthMode === 'procedural_earth' && !cosmicSpaceView && !planetaryWorld.isActive() && !combat.singularityArenaActive,
      cosmicBlackout,
    );
    const snapGlare = cosmicSpaceView
      ? cosmic.updateStarBloomGlare(camera.position, save.graphics.bloomIntensity)
      : { bloomBoost: 0, exposureBoost: 0 };
    rctx.setStarBloomBoost(snapGlare.bloomBoost, snapGlare.exposureBoost);
    const snapOptics = planetaryWorld.isActive()
      ? planetaryWorld.getSpec()?.optics ?? null
      : cosmicSpaceView
        ? cosmic.getSpaceOptics(camera.position, elapsed)
        : null;
    rctx.setCosmicOptics(snapOptics, elapsed);
    rctx.setBlackHoleLensing(cosmicSpaceView ? cosmic.getBlackHoleScreenLensing(camera) : []);
    rctx.setUniverseTear(universeTear);
    if (planetaryWorld.isActive()) {
      planetaryWorld.update(0.016, elapsed, player.renderX, player.renderY, player.renderZ);
    }
    drawMinimap(lastMinimapBlips, lastMinimapOffEarth);
    syncBodyDataset();
    emitHud();
    rctx.renderFrame();
  };

  const enterDyingPhase = () => {
    exitVehicleIfAny();
    clearInputs();
    combat.neutralizeStreetAggro();
    player.laserActive = false;
    player.superLaserCharging = false;
    player.superLaserFireTimer = 0;
    superLaserFiring = false;
    superBeamDarken = 0;
    cosmicBlackout = 0;
    sprintHoldSec = 0;
    cosmicBlackout = 0;
    sprintHoldSec = 0;
    villain.setLaserBeams(false, Scratch.v1, 1);
    villain.setSuperLaser('off', Scratch.v1, 0);
    player.animState = 'fallen';
    player.deathTimer = 2.15;
    dyingElapsedSec = 0;
    phase = 'dying';
    sound.playDeathTheme();
    document.exitPointerLock?.();
    syncBodyDataset();
    emitHud();
  };

  const skipDeathSequence = () => {
    if (phase !== 'dying') return;
    player.deathTimer = 0;
    sound.stopDeathTheme();
    phase = 'gameover';
    syncBodyDataset();
    emitHud();
  };

  const toggleSpacePowerMode = () => {
    spacePowerMode = spacePowerMode === 'space' ? 'earth' : 'space';
    sound.playWebZip();
    setBanner(
      spacePowerMode === 'earth'
        ? 'EARTH COMBAT POWERS ACTIVE IN SPACE (WHIP · SMASH · THORNS)'
        : 'SPACE COSMIC POWERS ACTIVE (MICRO-HOLE · NOVA · ROGUE MOON)',
      2.2,
    );
    emitHud();
  };

  const enterSingularityBossFight = () => {
    exitVehicleIfAny();
    clearInputs();
    inSpace = true;
    landedPlanetId = null;
    landedPlanetName = '';
    spaceHazardKind = 'none';
    spaceHazardRate = 0;
    earthEntryChoiceOpen = false;
    proceduralEdgePromptOpen = false;
    planetaryWorld.exitPlanet();
    proceduralEarth.setActive(false);
    cosmic.setVisible(false);
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    atmosphere.setPlanetaryAtmosphereOverride(null);
    rctx.setBlackHoleLensing([]);

    const boss = combat.spawnSingularityArena(0, 120000, 0);
    boss.group.visible = true;
    player.x = 0;
    player.y = 120000.25;
    player.z = 36;
    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;
    player.renderX = player.x;
    player.renderY = player.y;
    player.renderZ = player.z;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = Math.PI;
    camYaw = 0;
    camPitch = 0.08;
    player.grounded = true;
    player.isFlying = false;
    applyCustomGraphics(save.graphics);
    sound.playDevastator();
    sound.playSonicBoom();
    villain.triggerWarpFlash(player.x, player.y + 1, player.z);
    setBanner("BREACHED CEL'S SINGULARITY — DEFEAT SINGULARITY INSIDE THE EVENT HORIZON!", 3.8);
    snapTransitionView();
  };

  const exitEdgeArena = () => {
    if (!edgeArenaActive) return;
    edgeArenaActive = false;
    edgeTrapped = false;
    being.endFight();
    creationMenuOpen = false;
    universeTear = 0;
  };

  const enterEdgeArena = () => {
    if (!beingEndUnlocked) {
      setBanner(formatUnworthyEdgeMessage(), 2.8);
      return;
    }
    exitVehicleIfAny();
    clearInputs();
    combat.clearSingularityArena();
    planetaryWorld.exitPlanet();
    proceduralEarth.setActive(false);
    inSpace = true;
    landedPlanetId = null;
    landedPlanetName = '';
    earthEntryChoiceOpen = false;
    proceduralEdgePromptOpen = false;
    spaceHazardKind = 'none';
    spaceHazardRate = 0;
    spaceReentryCooldown = 0;
    reentryBlockedBodyId = null;
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    cosmic.setVisible(false);
    atmosphere.setPlanetaryAtmosphereOverride(null);
    rctx.setBlackHoleLensing([]);
    creationMenuOpen = false;
    player.laserActive = false;
    player.superLaserCharging = false;
    player.superLaserFireTimer = 0;
    superLaserFiring = false;
    superBeamDarken = 0;

    edgeArenaActive = true;
    edgeTrapped = false;
    being.startFight(save.difficulty);
    const sp = being.getPlayerSpawn();
    player.x = sp.x;
    player.y = sp.y;
    player.z = sp.z;
    player.prevX = sp.x;
    player.prevY = sp.y;
    player.prevZ = sp.z;
    player.renderX = sp.x;
    player.renderY = sp.y;
    player.renderZ = sp.z;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = Math.PI;
    player.isFlying = true;
    player.isSwinging = false;
    player.isGliding = false;
    player.grounded = false;
    camYaw = 0;
    camPitch = 0.08;
    applyCustomGraphics(save.graphics);
    sound.playDevastator();
    sound.playSonicBoom();
    villain.triggerWarpFlash(player.x, player.y, player.z);
    setBanner(formatBeingAwakenedMessage(), 5.0);
    snapTransitionView();
    emitHud();
  };

  const launchThroughWhiteHole = (): boolean => {
    const wh = cosmic.getWhiteHole();
    if (!wh) return false;
    realityFlash = 1;
    triggerTransition('WHITE HOLE TRANSIT');
    sound.playSonicBoom();
    sound.playExplosion();
    trauma = Math.min(1, trauma + 0.9);
    cosmic.consumeWhiteHole();
    if (!beingEndUnlocked) {
      setBanner(formatWhiteHoleLockedMessage(), 4.0);
      return true;
    }
    enterEdgeArena();
    return true;
  };

  const enterSpaceMode = () => {
    if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive && !edgeArenaActive) return;
    exitEdgeArena();
    triggerTransition('BREAKING THROUGH THE CLOUDS');
    exitVehicleIfAny();
    combat.clearSingularityArena();
    inSpace = true;
    landedPlanetId = null;
    landedPlanetName = '';
    earthEntryChoiceOpen = false;
    proceduralEdgePromptOpen = false;
    spaceReentryCooldown = 5.0;
    reentryBlockedBodyId = 'earth';
    spaceHazardKind = formStats().hazardImmune || cheats.godMode ? 'none' : 'vacuum';
    spaceHazardRate = formStats().hazardImmune || cheats.godMode ? 0 : 1.0;
    planetaryWorld.exitPlanet();
    proceduralEarth.setActive(false);
    atmosphere.setPlanetaryAtmosphereOverride(null);
    player.isFlying = true;
    player.isSwinging = false;
    player.isGliding = false;
    player.grounded = false;
    const sp = cosmic.getEarthSpawnPoint();
    player.x = sp.x;
    player.y = sp.y;
    player.z = sp.z;
    player.prevX = sp.x;
    player.prevY = sp.y;
    player.prevZ = sp.z;
    player.renderX = sp.x;
    player.renderY = sp.y;
    player.renderZ = sp.z;
    player.vx = 0;
    player.vy = 22;
    player.vz = 42;
    player.yaw = 0;
    camYaw = Math.PI;
    camPitch = -0.06;
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    for (const e of combat.enemies) e.group.visible = false;
    cosmic.setVisible(true);
    applyCustomGraphics(save.graphics);
    sound.playSonicBoom();
    villain.triggerWarpFlash(player.x, player.y, player.z);
    setBanner(
      formPowersActive()
        ? "ENTERED CEL'S UNIVERSE — DEEP SPACE SANDBOX!"
        : 'DEEP SPACE REACHED — VACUUM CHOKING (-1 HP/S) WITHOUT SHADOW OR DARK CEL!',
      3.4,
    );
    snapTransitionView();
  };

  const enterLandedPlanet = (body: CosmicBody, entryNormal?: THREE.Vector3) => {
    triggerTransition(`ENTERING ${body.name.toUpperCase()}`);
    exitVehicleIfAny();
    const starDir = cosmic.getHostStarDirection(body);
    const daylight = entryNormal ? computePlanetaryDaylightFactor(entryNormal, starDir) : 1.0;
    const spec = planetaryWorld.enterPlanet(body, daylight);
    landedPlanetId = body.id;
    landedPlanetName = body.name;
    spaceHazardKind = 'none';
    spaceHazardRate = 0;
    earthEntryChoiceOpen = false;
    cosmic.setVisible(false);
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    proceduralEarth.setActive(false);
    atmosphere.setPlanetaryAtmosphereOverride(spec);
    applyCustomGraphics(save.graphics);

    const floorY = planetaryWorld.sampleHeight(0, 12);
    player.x = 0;
    // Gas giants have no floor: spawn closer to the plasma core so the blinding
    // light actually dominates the first frame instead of empty cloud space.
    player.y =
      spec.mode === 'gas'
        ? spec.coreCenterY + spec.coreRadius * 2.1
        : spec.entrySpawnY ?? floorY + 12;
    player.z = 12;
    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;
    player.renderX = player.x;
    player.renderY = player.y;
    player.renderZ = player.z;
    player.vx = 0;
    player.vy = spec.mode === 'gas' ? -30 : -1.2;
    player.vz = 0;
    player.yaw = Math.PI;
    camYaw = 0;
    // Look down into the gas giant's core on entry.
    camPitch = spec.mode === 'gas' ? 0.62 : -0.07;
    player.isFlying = true;
    player.grounded = false;
    flightHoldSec = 0;
    if (spec.mode === 'gas') {
      // The gas interior draws a 12k sky dome and a 5k+ inner ring; the normal
      // planetary far plane would clip both into a black void.
      camera.far = Math.max(camera.far, 40000);
      camera.updateProjectionMatrix();
    }
    sound.playSonicBoom();
    advanceVillainProgress('land_planets', 1, body.id);
    setBanner(
      spec.mode === 'gas'
        ? `DESCENDING INTO ${body.name.toUpperCase()} — NO SURFACE · FIND THE BLINDING CORE`
        : spec.rainKind === 'diamond'
          ? `LANDED ON ${body.name.toUpperCase()} — DIAMOND RAIN STORM!`
          : daylight < 0.18
            ? `LANDED ON ${body.name.toUpperCase()} (NIGHT HEMISPHERE) — ${spec.subtitle}`
            : `LANDED ON ${body.name.toUpperCase()} — ${spec.subtitle}`,
      3.4,
    );
    snapTransitionView();
  };

  const returnToOrbitFromPlanet = () => {
    if (!inSpace || !planetaryWorld.isActive()) return;
    triggerTransition('BREAKING ORBIT');
    const src = planetaryWorld.getSourceBody();
    planetaryWorld.exitPlanet();
    atmosphere.setPlanetaryAtmosphereOverride(null);
    landedPlanetId = null;
    landedPlanetName = '';
    spaceReentryCooldown = 4.5;
    reentryBlockedBodyId = src ? src.id : null;
    cosmic.setVisible(true);
    applyCustomGraphics(save.graphics);

    const sx = src ? src.pos.x : 0;
    const sy = src ? src.pos.y + src.radius + 95 : 220;
    const sz = src ? src.pos.z + src.radius + 110 : 120;
    player.x = sx;
    player.y = sy;
    player.z = sz;
    player.prevX = sx;
    player.prevY = sy;
    player.prevZ = sz;
    player.renderX = sx;
    player.renderY = sy;
    player.renderZ = sz;
    player.vx = 0;
    player.vy = 28;
    player.vz = 44;
    player.isFlying = true;
    player.grounded = false;
    sound.playSonicBoom();
    villain.triggerWarpFlash(player.x, player.y, player.z);
    setBanner('RETURNED TO PLANETARY ORBIT!', 2.2);
    snapTransitionView();
  };

  const applyEarthMode = (mode: EarthZoneMode, reEntryDrop = true) => {
    exitEdgeArena();
    triggerTransition(
      mode === 'procedural_earth' ? 'DESCENDING INTO EARTH' : 'RE-ENTERING HORIZON CITY',
    );
    earthMode = mode;
    inSpace = false;
    combat.clearSingularityArena();
    landedPlanetId = null;
    landedPlanetName = '';
    spaceHazardKind = 'none';
    spaceHazardRate = 0;
    earthEntryChoiceOpen = false;
    proceduralEdgePromptOpen = false;
    proceduralEdgePromptDismissed = false;
    proceduralEdgePromptContext = 'city_exit';
    allowCityReentryOnApproach = false;
    spaceReentryCooldown = 0;
    reentryBlockedBodyId = null;
    cosmic.setVisible(false);
    planetaryWorld.exitPlanet();
    atmosphere.setPlanetaryAtmosphereOverride(null);
    rctx.setBlackHoleLensing([]);

    if (mode === 'procedural_earth') {
      city.root.visible = false;
      living.setEarthOnlyMode(false);
      for (const e of combat.enemies) e.group.visible = false;
      proceduralEarth.setActive(true);
      proceduralEarth.update(0.016, 0, 0);
      const startY = proceduralEarth.sampleHeight(0, 0) + (reEntryDrop ? 68 : 1.5);
      player.x = 0;
      player.y = startY;
      player.z = 0;
    } else {
      proceduralEarth.setActive(false);
      city.root.visible = true;
      living.setEarthOnlyMode(true);
      for (const e of combat.enemies) e.group.visible = true;
      player.x = 0;
      player.y = reEntryDrop ? 168 : 0.15;
      player.z = 82;
    }
    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;
    player.renderX = player.x;
    player.renderY = player.y;
    player.renderZ = player.z;
    player.vx = 0;
    player.vy = reEntryDrop ? -12 : 0;
    player.vz = reEntryDrop ? -16 : 0;
    player.isFlying = reEntryDrop;
    player.grounded = !reEntryDrop;
    flightHoldSec = 0;
    nearestPlanetName = null;
    applyCustomGraphics(save.graphics);
    sound.playSonicBoom();
    villain.triggerWarpFlash(player.x, player.y, player.z);
    setBanner(
      mode === 'procedural_earth'
        ? 'ATMOSPHERIC RE-ENTRY — PROCEDURAL EARTH'
        : 'ATMOSPHERIC RE-ENTRY — HORIZON CITY',
      2.6,
    );
    snapTransitionView();
  };

  const enterProceduralEarthInPlace = () => {
    earthMode = 'procedural_earth';
    proceduralEdgePromptOpen = false;
    proceduralEdgePromptDismissed = true;
    allowCityReentryOnApproach = false;
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    for (const e of combat.enemies) e.group.visible = false;
    proceduralEarth.setActive(true);
    proceduralEarth.update(0.016, player.x, player.z);
    const floorY = proceduralEarth.sampleHeight(player.x, player.z);
    if (player.y < floorY + 0.6) {
      player.y = floorY + 0.8;
      player.prevY = player.y;
      player.renderY = player.y;
    }
    applyCustomGraphics(save.graphics);
    sound.playSonicBoom();
    villain.triggerWarpFlash(player.x, player.y, player.z);
    setBanner('INFINITE TERRAIN GENERATED — WAYPOINT LOCKED TO HORIZON CITY!', 2.8);
    emitHud();
  };

  const enterHorizonCityInPlace = () => {
    earthMode = 'horizon_city';
    proceduralEdgePromptOpen = false;
    allowCityReentryOnApproach = false;
    proceduralEarth.setActive(false);
    city.root.visible = true;
    living.setEarthOnlyMode(true);
    for (const e of combat.enemies) e.group.visible = true;
    const surf = getRoadSurface(player.x, player.z);
    const minY = (surf.onLand ? surf.y : OCEAN_SURFACE_Y + 0.4) + 0.2;
    if (player.y < minY) {
      player.y = minY;
      player.prevY = player.y;
      player.renderY = player.y;
    }
    applyCustomGraphics(save.graphics);
    sound.playSonicBoom();
    setBanner('RETURNED TO HORIZON CITY!', 2.2);
    emitHud();
  };

  const returnToCityMode = () => {
    if (!inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive && earthMode === 'horizon_city') return;
    applyEarthMode('horizon_city', true);
  };

  const startAbsorptionCutscene = (sx: number, sy: number, sz: number) => {
    exitVehicleIfAny();
    clearInputs();
    combat.clearSingularityArena();
    if (inSpace) returnToCityMode();
    player.laserActive = false;
    player.superLaserCharging = false;
    player.superLaserFireTimer = 0;
    superLaserFiring = false;
    superBeamDarken = 0;
    villain.setLaserBeams(false, Scratch.v1, 1);
    villain.setSuperLaser('off', Scratch.v1, 0);
    villain.setSingularityTransform(0);

    // Always play Absorption Cutscene dramatically above ground — never inside craters or underground!
    const surfCut = getRoadSurface(player.x, player.z);
    const safeElevation = (surfCut.onLand ? surfCut.y : OCEAN_SURFACE_Y) + 12.0;
    player.y = Math.max(player.y, safeElevation);
    player.prevY = player.y;
    player.renderY = player.y;
    const clampedSy = Math.max(sy, safeElevation);
    cutsceneSourcePos.set(sx, clampedSy, sz);
    // Position Cel facing the collapsing Shadow Cel energy source
    const dx = sx - player.x;
    const dz = sz - player.z;
    const d = Math.hypot(dx, dz);
    if (d < 3.5 || d > 14) {
      cutsceneSourcePos.set(player.x - Math.sin(camYaw) * 6.5, player.y, player.z - Math.cos(camYaw) * 6.5);
    }
    player.yaw = Math.atan2(cutsceneSourcePos.x - player.x, cutsceneSourcePos.z - player.z);
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.isFlying = true;
    player.grounded = false;
    cutsceneVariant = 'absorption';
    cutsceneDuration = 6.2;
    cutsceneTimer = 0;
    cutsceneTransformed = false;
    phase = 'cutscene';
    document.exitPointerLock?.();
    sound.playDevastator();
    syncBodyDataset();
    emitHud();
  };

  /**
   * The Singularity is a black hole. When its avatar falls, the hole itself
   * detonates: the event horizon tears open, a violent white hole is forged,
   * and the shockwave is what physically launches Cel to the Edge.
   */
  const detonateSingularity = () => {
    const sing = cosmic.getBodyById('singularity');
    if (!sing || sing.shattered) return;
    const pos = sing.pos.clone();
    sing.shattered = true;
    sing.group.visible = false;
    cosmic.spawnWhiteHole(pos);
    for (let i = 0; i < 3; i++) {
      living.spawnShockwave(
        pos.x,
        pos.y,
        pos.z,
        260 + i * 220,
        i === 0 ? 0xffffff : i === 1 ? 0x7dd3fc : 0xe879f9,
      );
    }
    destructionFx.spawnExplosion(pos.x, pos.y, pos.z, 7.5, 0xffffff);
    realityFlash = 1;
    trauma = 1;
    sound.playExplosion();
    sound.playSonicBoom();
    sound.playDevastator();
  };

  const startSingularityEndingCutscene = () => {
    detonateSingularity();
    exitVehicleIfAny();
    clearInputs();
    combat.clearSingularityArena();
    inSpace = true;
    landedPlanetId = null;
    landedPlanetName = '';
    earthEntryChoiceOpen = false;
    proceduralEdgePromptOpen = false;
    planetaryWorld.exitPlanet();
    proceduralEarth.setActive(false);
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    cosmic.setVisible(true);
    rctx.setBlackHoleLensing([]);
    player.laserActive = false;
    player.superLaserCharging = false;
    player.superLaserFireTimer = 0;
    superLaserFiring = false;
    superBeamDarken = 0;
    villain.setLaserBeams(false, Scratch.v1, 1);
    villain.setSuperLaser('off', Scratch.v1, 0);

    // Float Cel dramatically above space & time outside Cel's Singularity
    const sing = cosmic.getBodyById('singularity');
    const bx = sing ? sing.pos.x : 0;
    const by = sing ? sing.pos.y + sing.radius * 3.2 : 18000;
    const bz = sing ? sing.pos.z + sing.radius * 3.2 : 18000;
    player.x = bx;
    player.y = by;
    player.z = bz;
    player.prevX = bx;
    player.prevY = by;
    player.prevZ = bz;
    player.renderX = bx;
    player.renderY = by;
    player.renderZ = bz;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = Math.PI;
    player.isFlying = true;
    player.grounded = false;
    cutsceneVariant = 'singularity_ending';
    cutsceneDuration = 14.5;
    cutsceneTimer = 0;
    cutsceneTransformed = false;
    phase = 'cutscene';
    document.exitPointerLock?.();
    sound.playDevastator();
    syncBodyDataset();
    emitHud();
  };

  const startBeingEndingCutscene = () => {
    exitVehicleIfAny();
    clearInputs();
    combat.clearSingularityArena();
    inSpace = true;
    landedPlanetId = null;
    landedPlanetName = '';
    earthEntryChoiceOpen = false;
    proceduralEdgePromptOpen = false;
    planetaryWorld.exitPlanet();
    proceduralEarth.setActive(false);
    city.root.visible = false;
    living.setEarthOnlyMode(false);
    cosmic.setVisible(false);
    atmosphere.setPlanetaryAtmosphereOverride(null);
    rctx.setBlackHoleLensing([]);
    player.laserActive = false;
    player.superLaserCharging = false;
    player.superLaserFireTimer = 0;
    superLaserFiring = false;
    superBeamDarken = 0;
    villain.setLaserBeams(false, Scratch.v1, 1);
    villain.setSuperLaser('off', Scratch.v1, 0);

    being.startAscension();
    const center = being.getArenaCenter();
    const sp = being.getPlayerSpawn();
    player.x = sp.x;
    player.y = sp.y;
    player.z = sp.z;
    player.prevX = sp.x;
    player.prevY = sp.y;
    player.prevZ = sp.z;
    player.renderX = sp.x;
    player.renderY = sp.y;
    player.renderZ = sp.z;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = Math.PI;
    player.isFlying = true;
    player.grounded = false;
    camYaw = 0;
    camPitch = 0.08;
    void center;
    camera.far = Math.max(camera.far, 480000);
    camera.near = Math.max(camera.near, Math.min(40, camera.far / 250000));
    camera.updateProjectionMatrix();
    cutsceneVariant = 'being_ending';
    cutsceneDuration = 21.5;
    cutsceneTimer = 0;
    cutsceneTransformed = false;
    edgeArenaActive = true;
    edgeTrapped = false;
    phase = 'cutscene';
    document.exitPointerLock?.();
    sound.playDevastator();
    sound.playSonicBoom();
    syncBodyDataset();
    emitHud();
  };

  const finishAbsorptionCutscene = () => {
    if (phase !== 'cutscene') return;
    villain.setAbsorptionFx(0);
    if (cutsceneVariant === 'being_ending') {
      being.endAscension();
      edgeArenaActive = false;
      edgeTrapped = false;
      totalCreationUnlocked = true;
      cosmicAscended = true;
      beingEndUnlocked = true;
      save.cosmicAscended = true;
      save.beingEndUnlocked = true;
      save.totalCreationUnlocked = true;
      save.celestialUnlocked = true;
      save.chaosPoints += 1000000;
      // The reward is a real, distinct costume + powerset, not just a number.
      applyCelestialForm('celestial', false, true);
      persistSaveData(save);
      cosmic.setVisible(true);
      inSpace = true;
      const sp = cosmic.getEarthSpawnPoint();
      player.x = sp.x;
      player.y = sp.y;
      player.z = sp.z;
      player.prevX = sp.x;
      player.prevY = sp.y;
      player.prevZ = sp.z;
      player.renderX = sp.x;
      player.renderY = sp.y;
      player.renderZ = sp.z;
      player.vx = 0;
      player.vy = 22;
      player.vz = 42;
      player.isFlying = true;
      player.grounded = false;
      player.maxHp = Math.max(player.maxHp, 100 + save.upgrades.armorPlating * 25 + 500000);
      player.hp = player.maxHp;
      applyCustomGraphics(save.graphics);
      syncPlayerPowerScale();
      phase = 'playing';
      setBanner(formatTotalCreationUnlockMessage(), 7.0);
      sound.playSonicBoom();
      sound.playDevastator();
      syncBodyDataset();
      emitHud();
      return;
    }
    if (cutsceneVariant === 'singularity_ending') {
      villain.setSingularityTransform(0);
      save.darkCelUnlocked = true;
      save.shadowCelUnlocked = true;
      save.darkCelActive = true;
      save.shadowCelActive = false;
      save.celestialForm = 'dark';
      spaceReentryCooldown = 0;
      reentryBlockedBodyId = null;
      villainCompletedSet.add('vm_45_singularity');
      save.villainCompletedMissions = Array.from(villainCompletedSet);
      save.villainArcChapter = 45;
      save.villainArcProgress = 1;
      save.chaosPoints += 100000;
      cosmicAscended = true;
      beingEndUnlocked = true;
      save.cosmicAscended = true;
      save.beingEndUnlocked = true;
      persistSaveData(save);
      // Unlock but do not trap the player in Dark Cel: [B] can return to Cel.
      applyCelestialForm('dark', false, true);
      phase = 'playing';
      sound.playSonicBoom();
      sound.playDevastator();
      // The detonated Singularity launches Cel directly to the Edge.
      triggerTransition('RIDING THE WHITE HOLE TO THE EDGE');
      enterEdgeArena();
      setBanner(`${formatWorthyMessage()} — THE BEING OF THE END AWAKENS`, 7.0);
      syncBodyDataset();
      emitHud();
      return;
    }
    // Killing Shadow Cel ALWAYS resolves into the Shadow Cel mirror form.
    // Dark Cel stays unlocked and can be cycled back to with [B], but it must
    // never hijack the absorption reward.
    save.shadowCelUnlocked = true;
    applyCelestialForm('shadow');
    setBanner('SHADOW CEL AWAKENED — FLY PAST THE CLOUDS TO SHATTER PLANETS IN SPACE!', 4.2);
    phase = 'playing';
    syncBodyDataset();
    emitHud();
  };

  const bodyDataset = document.body.dataset;
  const setBodyDatasetValue = (key: string, value: string) => {
    // Repeated identical data-* writes invalidate CSS selectors and can trigger
    // style recalculation. Only touch the DOM when a value genuinely changes.
    if (bodyDataset[key] !== value) bodyDataset[key] = value;
  };
  const syncBodyDataset = () => {
    const bodyState = phase === 'victory' ? 'gameover' : phase;
    const interior = inSpace ? null : city.getInteriorAt(player.x, player.y, player.z);
    setBodyDatasetValue('state', bodyState);
    setBodyDatasetValue(
      'district',
      inSpace ? 'DEEP SPACE' : player.y > 260 ? 'STRATOSPHERE' : getDistrictAt(player.x, player.z),
    );
    setBodyDatasetValue('interior', interior?.name ?? '');
    setBodyDatasetValue('flying', player.isFlying ? 'true' : 'false');
    setBodyDatasetValue('swinging', player.isSwinging ? 'true' : 'false');
    setBodyDatasetValue('lasers', player.laserActive ? 'true' : 'false');
    setBodyDatasetValue('darkcel', darkCelActive ? 'true' : 'false');
    setBodyDatasetValue('shadowcel', shadowCelActive ? 'true' : 'false');
    setBodyDatasetValue('form', celestialForm);
    setBodyDatasetValue('space', inSpace ? 'true' : 'false');
    setBodyDatasetValue('cheats', save.cheatUnlocked ? 'true' : 'false');
    setBodyDatasetValue('atmosphere', atmosphere.preset);
    setBodyDatasetValue('weather', weather.current);
    setBodyDatasetValue('physics', rapier.isWasmReady ? 'rapier3d-wasm' : 'fallback');
    setBodyDatasetValue('panicked', String(living.panickedCount));
    setBodyDatasetValue('charge', String(Math.round(Math.min(1, player.chargeTime / 0.85) * 100)));
  };
  syncBodyDataset();

  const clearInputs = () => {
    keysHeld.clear();
    keysJustPressed.clear();
    mouseLeftHeld = false;
    mouseRightHeld = false;
    mobileSuperLaserHeld = false;
    mobileLaserHeld = false;
    mobileHealHeld = false;
    mobileHealPressStartMs = 0;
    mobileSneakHeld = false;
    mobileSprintHeld = false;
    parryHoldSec = 0;
    parryWasHeld = false;
    isHealing = false;
    player.meleeCharging = false;
    player.meleeChargeTime = 0;
    mobileMoveX = 0;
    mobileMoveY = 0;
    mobileMoveMagnitude = 0;
  };

  const exitVehicleIfAny = () => {
    if (player.drivingVehicle) {
      player.drivingVehicle.hijacked = false;
      player.x = player.drivingVehicle.x + 2.6;
      player.y = Math.max(OCEAN_SURFACE_Y + 0.65, player.drivingVehicle.y + 0.5);
      player.z = player.drivingVehicle.z;
      player.drivingVehicle = null;
    }
    if (player.pilotingHeli) {
      const h = player.pilotingHeli;
      h.hijacked = false;
      h.playerParked = true;
      h.vx = 0;
      h.vy = 0;
      h.vz = 0;
      h.orbitCx = h.x;
      h.orbitCz = h.z;
      player.x = h.x + 2.8;
      player.y = Math.max(OCEAN_SURFACE_Y + 0.85, h.y - 1.5);
      player.z = h.z;
      player.isFlying = true;
      player.pilotingHeli = null;
    }
  };

  const triggerCarExplosionEject = (v: TrafficVehicle) => {
    v.hijacked = false;
    player.drivingVehicle = null;
    player.isFlying = false;
    player.isSwinging = false;
    player.isGliding = false;
    player.grounded = false;
    const ejectYaw = v.yaw + (Math.random() - 0.5) * 0.7;
    player.x = v.x;
    player.y = Math.max(OCEAN_SURFACE_Y + 1.2, v.y + 1.9);
    player.z = v.z;
    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;
    player.vx = Math.sin(ejectYaw) * 16 + (Math.random() - 0.5) * 6;
    player.vy = 25.0;
    player.vz = Math.cos(ejectYaw) * 16 + (Math.random() - 0.5) * 6;
    player.carEjectTimer = 0.9;
    player.carEjectSlamPending = true;
    player.invulnTimer = 1.65;
    player.animState = 'car_eject';
    destructionFx.spawnExplosion(v.x, v.y + 1.0, v.z, 2.25, 0xff5a24);
    destructionFx.addTrauma(0.68, 0.045);
    sound.playExplosion();
    setBanner('VEHICLE EXPLODED — LAUNCHED!', 2.3);
  };

  const resetPlayer = () => {
    exitVehicleIfAny();
    player.x = SPAWN_X;
    player.y = SPAWN_Y;
    player.z = SPAWN_Z;
    player.prevX = SPAWN_X;
    player.prevY = SPAWN_Y;
    player.prevZ = SPAWN_Z;
    player.renderX = SPAWN_X;
    player.renderY = SPAWN_Y;
    player.renderZ = SPAWN_Z;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = Math.PI;
    player.pitch = 0;
    player.carEjectTimer = 0;
    player.carEjectSlamPending = false;
    camLookOffset = 0;
    superLaserCcFrac = 0;
    player.grounded = true;
    player.isFlying = false;
    player.isGliding = false;
    player.isSwinging = false;
    player.isWallRunning = false;
    player.meleeCombo = 0;
    player.meleeComboWindow = 0;
    player.meleeTimer = 0;
    player.meleeAction = 'none';
    player.meleeCharging = false;
    player.meleeChargeTime = 0;
    player.meleeSlamPending = false;
    player.dropkickActive = false;
    player.launchKickTimer = 0;
    player.launchKickTarget = null;
    player.launchKickEnemy = null;
    player.launchKickVehicle = null;
    player.maxHp = 100 + save.upgrades.armorPlating * 25;
    player.hp = player.maxHp;
    player.surge = 100;
    player.score = 0;
    player.combo = 0;
    player.comboTimer = 0;
    player.chaosHeat = 0;
    player.buildingsToppled = 0;
    player.enemiesDefeated = 0;
    player.laserHeat = 0;
    player.laserOverheated = false;
    player.laserToggle = false;
    player.laserActive = false;
    player.superLaserCharging = false;
    player.superLaserCharge = 0;
    player.superLaserFireTimer = 0;
    superLaserFiring = false;
    superBeamDarken = 0;
    player.cdSuperLaser = 0;
    player.cdTendrils = 0;
    player.cdBioSlam = 0;
    player.cdDevastator = 0;
    player.cdDodge = 0;
    player.heliMissileCd = 0;
    player.heliBigMissileCd = 0;
    player.deathTimer = 0;
    player.outOfCombatTimer = 0;
    player.lockedHeli = null;
    player.photoMode = false;
    rctx.photoControls.enabled = false;
    villain.setLaserBeams(false, Scratch.v1, 1);
    villain.setSuperLaser('off', Scratch.v1, 0);
    camYaw = 0;
    camPitch = 0.16;
    camPos.set(0, 6, 94);
    camLook.set(0, 2.5, 76);
    villain.root.position.set(player.x, player.y, player.z);
  };

  // =========================================================================
  // COMBAT & VILLAIN SUPERPOWER ACTIONS
  // =========================================================================
  const addScore = (pts: number, chaosGain = 2) => {
    player.combo++;
    player.comboTimer = 5.0;
    player.outOfCombatTimer = 0;
    const diffMult = getDifficultyMultipliers(save.difficulty).scoreMult;
    const mult = (1 + Math.min(4, Math.floor(player.combo / 5) * 0.5)) * diffMult;
    player.score += Math.round(pts * mult);
    save.chaosPoints += Math.round(pts * 0.2 * diffMult);
    // Slower, well-paced 5-star escalation (0..240 heat; 5 stars at >= 210)
    player.chaosHeat = Math.min(240, player.chaosHeat + chaosGain * 0.55);
    if (player.score > save.bestScore) {
      save.bestScore = player.score;
      persistSaveData(save);
    }
  };

  const markEnemyKilled = () => {
    player.enemiesDefeated++;
    advanceVillainProgress('defeat_enemies', 1);
  };

  const handleBuildingDamage = (
    buildingId: string,
    amount: number,
    impactX: number,
    impactZ: number,
    impactY = 6,
    collapseLabel = 'SKYSCRAPER COLLAPSED!',
  ): BuildingDamageResult => {
    if (buildingId.startsWith('pe_b_')) {
      const collapsedPe = proceduralEarth.damageBuilding(buildingId, amount, (bx, by, bz) => {
        // Scorches are world-space decals: detach them the instant the wall
        // they were painted on is gone, otherwise they hang in mid-air.
        destructionFx.clearBurnsForBuilding(buildingId);
        player.buildingsToppled++;
        advanceVillainProgress('destroy_buildings', 1);
        sound.playBuildingCollapse();
        destructionFx.spawnExplosion(bx, by, bz, 2.35);
        destructionFx.spawnBuildingCollapseRubble(bx, 3.8, bz, 20, 26, 20, 0x64748b);
        addScore(1500, 12);
        setBanner(collapseLabel, 2.4);
      });
      if (!collapsedPe) {
        destructionFx.spawnDebrisBurst(impactX, impactY, impactZ, 12, 0x94a3b8, 1.0);
      }
      return {
        sectionBroken: collapsedPe,
        collapsed: collapsedPe,
        removedColliderIds: collapsedPe ? [buildingId.replace('pe_b_', 'pe_col_')] : [],
        impactX,
        impactY,
        impactZ,
      };
    }
    if (miniTasks.isProtectedQuestObject(impactX, impactZ)) {
      return {
        sectionBroken: false,
        collapsed: false,
        removedColliderIds: [],
        impactX,
        impactY,
        impactZ,
      };
    }
    const res = city.damageBuilding(buildingId, amount, impactX, impactZ, impactY);
    for (let i = 0; i < res.removedColliderIds.length; i++) {
      rapier.removeColliderById(res.removedColliderIds[i]);
    }
    if (res.collapsed) {
      destructionFx.clearBurnsForBuilding(buildingId);
      rapier.removeBuilding(buildingId);
      player.buildingsToppled++;
      advanceVillainProgress('destroy_buildings', 1);
      sound.playBuildingCollapse();
      destructionFx.spawnExplosion(res.impactX, Math.max(5, res.impactY), res.impactZ, 2.35);
      const collapsedBld = city.buildings.find((b) => b.id === buildingId);
      trackDailyBounty(
        collapsedBld
          ? getDistrictAt(collapsedBld.x, collapsedBld.z)
          : getDistrictAt(res.impactX, res.impactZ),
        'buildings',
        1,
      );
      if (collapsedBld) {
        destructionFx.spawnBuildingCollapseRubble(
          collapsedBld.x,
          0,
          collapsedBld.z,
          collapsedBld.w,
          collapsedBld.h,
          collapsedBld.d,
          0x64748b,
        );
        living.spawnFallingCivilians(
          collapsedBld.x,
          0,
          collapsedBld.z,
          collapsedBld.w,
          collapsedBld.d,
          collapsedBld.h,
        );
      }
      addScore(1800, 18);
      setBanner(collapseLabel, 2.8);
    } else if (res.sectionBroken) {
      sound.playExplosion();
      destructionFx.spawnExplosion(res.impactX, Math.max(2, res.impactY), res.impactZ, 1.35, 0xf97316);
      destructionFx.spawnDebrisBurst(res.impactX, Math.max(2, res.impactY), res.impactZ, 16, 0x94a3b8, 1.2);
      if (save.graphics.destructionPhysics === 'physics') {
        destructionFx.spawnBuildingCollapseRubble(
          res.impactX,
          Math.max(1, res.impactY - 2),
          res.impactZ,
          7,
          6,
          7,
          0x64748b,
        );
      }
      addScore(420, 6);
      setBanner('BUILDING SECTION TORN APART!', 1.8);
    }
    return res;
  };

  const damageDestructibleProp = (prop: DestructibleProp, amount: number) => {
    if (prop.destroyed) return;
    if (prop.kind !== 'glass' && miniTasks.isProtectedQuestObject(prop.x, prop.z)) {
      return;
    }
    prop.hp -= amount;
    destructionFx.spawnDebrisBurst(
      prop.x,
      prop.y + (prop.kind === 'glass' ? 0 : 0.5),
      prop.z,
      prop.kind === 'core' ? 10 : prop.kind === 'glass' ? 14 : 6,
      prop.kind === 'core'
        ? 0xff2b57
        : prop.kind === 'glass'
          ? 0xbbeeff
          : prop.kind === 'hydrant'
            ? 0x38bdf8
            : 0x94a3b8,
      prop.kind === 'glass' ? 1.15 : 1.0,
    );
    if (prop.hp > 0) return;

    prop.destroyed = true;
    // Chunked intact buildings must return to their original destructible
    // hierarchy before this prop disappears from the scene.
    if (prop.buildingId) city.activateBuildingDetail(prop.buildingId);
    prop.mesh.visible = false;
    trackDailyBounty(getDistrictAt(prop.x, prop.z), 'props', 1);
    if (prop.colliderId) {
      rapier.removeColliderById(prop.colliderId);
    }

    if (prop.kind === 'glass') {
      living.spawnBurst(prop.x, prop.y, prop.z, 14, 0xdbeafe, 1.1, 0.85);
      sound.playParryClang();
      addScore(95, 2);
      return;
    }

    if (prop.kind === 'core') {
      // Interior structural core meltdown -> colossal chain-reaction building collapse!
      destructionFx.spawnExplosion(prop.x, prop.y + 0.6, prop.z, 2.35, 0xff2b57);
      destructionFx.addTrauma(0.95, 0.055);
      sound.playExplosion();
      living.panicPedestriansNear(prop.x, prop.z, 46, true);
      if (prop.buildingId) {
        const res = handleBuildingDamage(
          prop.buildingId,
          9999,
          prop.x,
          prop.z,
          prop.y + 1,
          'STRUCTURAL CORE DETONATED — BUILDING COLLAPSING!',
        );
        if (!res.collapsed) addScore(500, 10);
      } else {
        addScore(500, 10);
      }
    } else if (prop.kind === 'hydrant') {
      destructionFx.spawnExplosion(prop.x, prop.y + 0.5, prop.z, 0.9, 0x38bdf8);
      living.spawnBurst(prop.x, prop.y + 1.2, prop.z, 24, 0x7dd3fc, 1.5, 1.4);
      sound.playExplosion();
      addScore(110, 3);
    } else if (prop.kind === 'cart') {
      destructionFx.spawnExplosion(prop.x, prop.y + 0.6, prop.z, 1.35, 0xff7b29);
      sound.playExplosion();
      addScore(180, 5);
    } else {
      destructionFx.spawnExplosion(prop.x, prop.y + 0.5, prop.z, 0.88, 0xff6a1a);
      sound.playExplosion();
      addScore(140, 4);
    }
  };

  const getAimTargetPoint = (
    maxRange = 750,
  ): {
    point: THREE.Vector3;
    enemy: EnemyUnit | null;
    vehicle: TrafficVehicle | null;
    heli: HelicopterUnit | null;
    prop: DestructibleProp | null;
    buildingId: string | null;
  } => {
    // If locked onto an enemy or patrol helicopter, track them cleanly!
    if (combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0) {
      const e = combat.lockedTarget;
      return {
        point: new THREE.Vector3(e.x, e.y + e.height * 0.55, e.z),
        enemy: e,
        vehicle: null,
        heli: null,
        prop: null,
        buildingId: null,
      };
    }
    if (player.lockedHeli && !player.lockedHeli.destroyed && !player.lockedHeli.hijacked) {
      const h = player.lockedHeli;
      return {
        point: new THREE.Vector3(h.x, h.y, h.z),
        enemy: null,
        vehicle: null,
        heli: h,
        prop: null,
        buildingId: null,
      };
    }

    const origin = camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    // Soft enemy ray-sphere check along crosshair (gently widened at long sniper distances)
    let bestT = maxRange;
    let hitEnemy: EnemyUnit | null = null;
    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      const cx = e.x - origin.x;
      const cy = e.y + e.height * 0.5 - origin.y;
      const cz = e.z - origin.z;
      const proj = cx * dir.x + cy * dir.y + cz * dir.z;
      if (proj < 1 || proj > bestT) continue;
      const perpSq = cx * cx + cy * cy + cz * cz - proj * proj;
      const distAssist = Math.min(2.6, proj * 0.0045);
      const hitR = e.radius + 1.25 + distAssist;
      if (perpSq <= hitR * hitR) {
        bestT = proj;
        hitEnemy = e;
      }
    }

    // Check patrol helicopters along crosshair (full targetability!)
    let hitHeli: HelicopterUnit | null = null;
    for (const h of living.helicopters) {
      if (h.destroyed || h.hijacked) continue;
      const cx = h.x - origin.x;
      const cy = h.y - origin.y;
      const cz = h.z - origin.z;
      const proj = cx * dir.x + cy * dir.y + cz * dir.z;
      if (proj < 2 || proj > bestT) continue;
      const perpSq = cx * cx + cy * cy + cz * cz - proj * proj;
      const hitR = 4.4 + Math.min(3.4, proj * 0.005);
      if (perpSq <= hitR * hitR) {
        bestT = proj;
        hitHeli = h;
        hitEnemy = null;
      }
    }

    // Check vehicles along crosshair
    let hitVehicle: TrafficVehicle | null = null;
    for (const v of living.vehicles) {
      if (v.destroyed || v.hijacked) continue;
      const cx = v.x - origin.x;
      const cy = v.y + 1.0 - origin.y;
      const cz = v.z - origin.z;
      const proj = cx * dir.x + cy * dir.y + cz * dir.z;
      if (proj < 2 || proj > bestT) continue;
      const perpSq = cx * cx + cy * cy + cz * cz - proj * proj;
      const hitR = 2.6 + Math.min(2.0, proj * 0.0035);
      if (perpSq <= hitR * hitR) {
        bestT = proj;
        hitVehicle = v;
        hitEnemy = null;
        hitHeli = null;
      }
    }

    // Check destructible interior cores, furniture, hydrants & food carts!
    let hitProp: DestructibleProp | null = null;
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      const cx = p.x - origin.x;
      const cy = p.y + (p.kind === 'core' ? 0.3 : 0.7) - origin.y;
      const cz = p.z - origin.z;
      const proj = cx * dir.x + cy * dir.y + cz * dir.z;
      if (proj < 1.2 || proj > bestT) continue;
      const perpSq = cx * cx + cy * cy + cz * cz - proj * proj;
      const hitR = (p.kind === 'core' ? 1.9 : 1.5) + Math.min(1.4, proj * 0.0025);
      if (perpSq <= hitR * hitR) {
        bestT = proj;
        hitProp = p;
        hitEnemy = null;
        hitVehicle = null;
        hitHeli = null;
      }
    }

    // Check static world & buildings via SpatialHashGrid (supports up to 750m skyline laser sniping!)
    const endX = origin.x + dir.x * bestT;
    const endY = origin.y + dir.y * bestT;
    const endZ = origin.z + dir.z * bestT;
    const wallHit = grid.raycastSegment(origin.x, origin.y, origin.z, endX, endY, endZ);
    if (wallHit && wallHit.t * bestT < bestT) {
      return {
        point: new THREE.Vector3(wallHit.hitX, wallHit.hitY, wallHit.hitZ),
        enemy: null,
        vehicle: null,
        heli: null,
        prop: null,
        buildingId: wallHit.box.buildingId ?? null,
      };
    }

    // Check ground plane intersection
    if (!hitEnemy && !hitVehicle && !hitHeli && !hitProp && dir.y < -0.02) {
      const tG = (0.08 - origin.y) / dir.y;
      if (tG > 1 && tG < bestT) {
        bestT = tG;
      }
    }

    return {
      point: origin.addScaledVector(dir, bestT),
      enemy: hitEnemy,
      vehicle: hitVehicle,
      heli: hitHeli,
      prop: hitProp,
      buildingId: null,
    };
  };

  const detonateHeliMissile = (x: number, y: number, z: number, isBig: boolean) => {
    const blastRadius = isBig ? 22 : 9.5;
    const enemyDmg = isBig ? 240 : 62;
    const buildDmg = isBig ? 320 : 75;
    destructionFx.spawnExplosion(x, y, z, isBig ? 2.8 : 1.35, isBig ? 0xff244c : 0xf97316);
    destructionFx.spawnDebrisBurst(x, y, z, isBig ? 32 : 12, 0x64748b, isBig ? 1.7 : 1.0);
    living.spawnShockwave(x, Math.max(0.2, y), z, blastRadius, isBig ? 0xff244c : 0xf97316);
    sound.playExplosion();
    if (isBig) sound.playBioSlam();
    trauma = Math.min(1, trauma + (isBig ? 0.78 : 0.3));
    destructionFx.addTrauma(isBig ? 0.85 : 0.32, isBig ? 0.055 : 0.028);

    const surf = getRoadSurface(x, z);
    if (surf.onLand && !surf.onBridge && Math.abs(y - surf.y) < 6) {
      spawnGroundCrater(x, surf.y, z, isBig ? 6.0 : 2.4, isBig ? 0.56 : 0.22);
    }

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      if (Math.hypot(e.x - x, e.y - y, e.z - z) < blastRadius + e.radius) {
        const res = combat.applyAttackToEnemy(e, withCheatDmg(enemyDmg), 'heli_missile', x, z, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, isBig ? 8 : 3);
        if (res.killed) markEnemyKilled();
      }
    }
    for (const v of living.vehicles) {
      if (v.destroyed || v.hijacked) continue;
      const dx = v.x - x;
      const dz = v.z - z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < blastRadius) {
        const boom = living.damageVehicle(v, isBig ? 180 : 65, (dx / d) * 26, isBig ? 18 : 10, (dz / d) * 26);
        addScore(boom ? 320 : 80, boom ? 6 : 2);
        if (boom) destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.5);
      }
    }
    for (const h of living.helicopters) {
      if (h.destroyed || h.hijacked) continue;
      if (Math.hypot(h.x - x, h.y - y, h.z - z) < blastRadius + 3) {
        const downed = living.damageHelicopter(h, isBig ? 240 : 75);
        if (downed) {
          addScore(950, 14);
          setBanner('PATROL HELICOPTER SHOT DOWN!', 2.2);
        }
      }
    }
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - x, p.y - y, p.z - z) < blastRadius) {
        damageDestructibleProp(p, isBig ? 250 : 90);
      }
    }
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      if (Math.hypot(b.x - x, b.z - z) < Math.max(b.w, b.d) * 0.65 + blastRadius * 0.72) {
        handleBuildingDamage(
          b.id,
          buildDmg,
          x,
          z,
          Math.max(2, y),
          isBig ? 'TACTICAL MISSILE LEVELED TOWER!' : 'SKYSCRAPER COLLAPSED!',
        );
      }
    }
    living.panicPedestriansNear(x, z, blastRadius * 2.1, true, isBig);
  };

  const fireHeliMissile = (isBig: boolean) => {
    const h = player.pilotingHeli;
    if (!h || h.destroyed) return;
    if (isBig) {
      if (player.heliBigMissileCd > 0) return;
      player.heliBigMissileCd = 3.5;
    } else {
      if (player.heliMissileCd > 0) return;
      player.heliMissileCd = 0.22;
    }

    const aim = getAimTargetPoint(650).point;
    const sideOffset = isBig ? 0 : (Math.random() > 0.5 ? 1.8 : -1.8);
    const rx = Math.cos(h.yaw) * sideOffset;
    const rz = -Math.sin(h.yaw) * sideOffset;
    const sx = h.x + Math.sin(h.yaw) * 2.8 + rx;
    const sy = h.y - (isBig ? 1.2 : 0.7);
    const sz = h.z + Math.cos(h.yaw) * 2.8 + rz;

    const dx = aim.x - sx;
    const dy = aim.y - sy;
    const dz = aim.z - sz;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const spd = isBig ? 95 : 132;
    const mesh = new THREE.Mesh(isBig ? bigMissileGeo : rocketGeo, isBig ? bigMissileMat : rocketMat);
    mesh.position.set(sx, sy, sz);
    mesh.lookAt(aim);
    scene.add(mesh);
    heliMissiles.push({
      mesh,
      x: sx,
      y: sy,
      z: sz,
      vx: (dx / dist) * spd,
      vy: (dy / dist) * spd,
      vz: (dz / dist) * spd,
      isBig,
      life: 5.5,
    });
    sound.playWebZip();
    if (isBig) {
      setBanner('BIG TACTICAL MISSILE LAUNCHED!', 1.5);
    }
  };

  const updateHeliMissiles = (dt: number) => {
    for (let i = heliMissiles.length - 1; i >= 0; i--) {
      const m = heliMissiles[i];
      m.life -= dt;
      const nx = m.x + m.vx * dt;
      const ny = m.y + m.vy * dt;
      const nz = m.z + m.vz * dt;

      let hit = false;
      const wall = grid.raycastSegment(m.x, m.y, m.z, nx, ny, nz);
      if (wall) {
        m.x = wall.hitX;
        m.y = wall.hitY;
        m.z = wall.hitZ;
        hit = true;
      } else {
        m.x = nx;
        m.y = ny;
        m.z = nz;
        const surf = getRoadSurface(m.x, m.z);
        const groundY = surf.onLand ? surf.y : OCEAN_SURFACE_Y;
        if (m.y <= groundY + 0.35) {
          m.y = groundY + 0.35;
          hit = true;
        }
      }

      if (!hit) {
        for (const e of combat.enemies) {
          if (e.dead || e.koTimer > 0) continue;
          if (Math.hypot(e.x - m.x, e.y + e.height * 0.5 - m.y, e.z - m.z) < e.radius + (m.isBig ? 2.8 : 1.6)) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (const h of living.helicopters) {
          if (h.destroyed || h.hijacked) continue;
          if (Math.hypot(h.x - m.x, h.y - m.y, h.z - m.z) < 4.2) {
            hit = true;
            break;
          }
        }
      }

      if (hit || m.life <= 0) {
        if (hit) {
          detonateHeliMissile(m.x, m.y, m.z, m.isBig);
        }
        scene.remove(m.mesh);
        heliMissiles.splice(i, 1);
      } else {
        m.mesh.position.set(m.x, m.y, m.z);
      }
    }
  };

  const triggerMeleeImpactBurst = (
    ix: number,
    iy: number,
    iz: number,
    radius: number,
    damage: number,
    mode: 'slam' | 'launch_kick' | 'dropkick' | 'uppercut',
  ): boolean => {
    let hitAny = false;
    const fwdX = Math.sin(player.yaw);
    const fwdZ = Math.cos(player.yaw);

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      const d = Math.hypot(e.x - ix, e.z - iz);
      if (d < e.radius + radius && Math.abs(e.y - iy) < radius + 3.2) {
        const atkKind = mode === 'slam' ? 'bio_slam' : 'melee';
        const res = combat.applyAttackToEnemy(e, withCheatDmg(damage), atkKind, ix, iz, save.upgrades);
        if (mode === 'uppercut') {
          e.vy = Math.max(e.vy, 16.5);
          e.vx += fwdX * 5;
          e.vz += fwdZ * 5;
        } else if (mode === 'launch_kick' || mode === 'dropkick') {
          e.vx += fwdX * 22;
          e.vy = Math.max(e.vy, 9.5);
          e.vz += fwdZ * 22;
        } else if (mode === 'slam') {
          const dx = e.x - ix;
          const dz = e.z - iz;
          const dl = Math.hypot(dx, dz) || 1;
          e.vx += (dx / dl) * 18;
          e.vy = Math.max(e.vy, 11);
          e.vz += (dz / dl) * 18;
        }
        living.spawnBurst(e.x, e.y + 1.4, e.z, 14, mode === 'uppercut' ? 0xc084fc : 0xff2b57, 1.15);
        if (res.scoreGain > 0) addScore(res.scoreGain, 4);
        if (res.killed) markEnemyKilled();
        if (res.feedback) setBanner(res.feedback, 1.8);
        hitAny = true;
      }
    }

    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const dx = v.x - ix;
      const dz = v.z - iz;
      const d = Math.hypot(dx, dz) || 1;
      if (d < radius + 1.8 && Math.abs(v.y - iy) < 5.0) {
        const pushX = mode === 'slam' ? (dx / d) * 24 : fwdX * (mode === 'launch_kick' ? 30 : 22);
        const pushY = mode === 'uppercut' ? 15 : mode === 'slam' ? 12 : 9;
        const pushZ = mode === 'slam' ? (dz / d) * 24 : fwdZ * (mode === 'launch_kick' ? 30 : 22);
        const boom = living.damageVehicle(v, damage * 0.9, pushX, pushY, pushZ);
        addScore(boom ? 380 : 120, boom ? 8 : 3);
        if (boom) {
          sound.playExplosion();
          destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.6);
        }
        hitAny = true;
      }
    }

    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - ix, p.z - iz) < radius + 1.2 && Math.abs(p.y - iy) < 4.8) {
        damageDestructibleProp(p, damage * 1.35);
        hitAny = true;
      }
    }

    if (mode === 'slam') {
      const surf = getRoadSurface(ix, iz);
      if (surf.onLand && !surf.onBridge && Math.abs(iy - surf.y) < 3.5) {
        spawnGroundCrater(ix, surf.y, iz, 3.1, 0.28);
      }
      living.spawnShockwave(ix, iy + 0.15, iz, 13.5, 0xc084fc);
      living.spawnShockwave(ix, iy + 0.25, iz, 8.5, 0xff2b57);
      destructionFx.spawnExplosion(ix, iy + 0.4, iz, 1.35, 0xc084fc);
      destructionFx.spawnDebrisBurst(ix, iy + 0.35, iz, 18, 0x64748b, 1.15);
      sound.playBioSlam();
      hitstopTimer = 0.055;
      trauma = Math.min(1, trauma + 0.55);
      destructionFx.addTrauma(0.55, 0.042);
      living.panicPedestriansNear(ix, iz, 28, true);
      for (const b of city.buildings) {
        if (b.collapsed) continue;
        if (Math.hypot(b.x - ix, b.z - iz) < Math.max(b.w, b.d) * 0.65 + 9) {
          handleBuildingDamage(b.id, 78, ix, iz, iy + 1.5);
        }
      }
    } else if (mode === 'launch_kick') {
      living.spawnShockwave(ix, iy + 0.8, iz, 10.5, 0xff2b57);
      destructionFx.spawnExplosion(ix, iy + 0.8, iz, 1.2, 0xff2b57);
      sound.playBioSlam();
      hitstopTimer = 0.058;
      trauma = Math.min(1, trauma + 0.48);
      destructionFx.addTrauma(0.48, 0.042);
      living.panicPedestriansNear(ix, iz, 24, true);
    } else if (mode === 'dropkick') {
      living.spawnShockwave(ix, iy + 0.5, iz, 8.0, 0xd8b4fe);
      sound.playMelee(3);
      hitstopTimer = 0.045;
      trauma = Math.min(1, trauma + 0.36);
      destructionFx.addTrauma(0.36, 0.036);
      living.panicPedestriansNear(ix, iz, 22);
    } else if (mode === 'uppercut') {
      living.spawnShockwave(ix, iy + 0.4, iz, 7.2, 0xc084fc);
      living.spawnBurst(ix, iy + 1.2, iz, 16, 0xe9d5ff, 1.15, 1.2);
      sound.playJump(true);
      sound.playMelee(3);
      if (hitAny) {
        hitstopTimer = 0.048;
        trauma = Math.min(1, trauma + 0.38);
        destructionFx.addTrauma(0.38, 0.038);
      }
    }

    if (hitAny) {
      player.surge = Math.min(player.maxSurge, player.surge + 14);
    }
    return hitAny;
  };

  const performMelee = (chargeSec = 0) => {
    if (player.meleeTimer > 0.11 || player.drivingVehicle || player.pilotingHeli) return;

    // SPACE MODE: Cosmic God Punch carves planets directly in front of Dark Cel!
    if (inSpace && !combat.singularityArenaActive && !planetaryWorld.isActive()) {
      player.meleeTimer = 0.34;
      player.meleeAnimState = 'melee_4_slam';
      sound.playMelee(3);
      sound.playSonicBoom();
      const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const hit = cosmic.raycastBodies(camera.position, camDir, darkCelActive ? 4200 : shadowCelActive ? 2700 : 1800);
      if (hit) {
        const res = cosmic.carvePlanetPolygon(hit.body, hit.point, darkCelActive ? 160 : shadowCelActive ? 112 : 65, formPowersActive());
        if (hit.body.sliced && !countedSlicedPlanets.has(hit.body.id)) {
          countedSlicedPlanets.add(hit.body.id);
          advanceVillainProgress('slice_planets', 1, hit.body.id);
        }
        if (hit.body.shattered && !countedDestroyedPlanets.has(hit.body.id)) {
          countedDestroyedPlanets.add(hit.body.id);
          advanceVillainProgress('destroy_planets', 1, hit.body.id);
        }
        trauma = Math.min(1, trauma + 0.55);
        setBanner(res.message ?? `COSMIC IMPACT CARVED ${hit.body.name}!`, 2.0);
      } else {
        setBanner('COSMIC SHOCKWAVE PUNCH!', 1.1);
      }
      return;
    }

    const aimTarget = chargeSec >= 0.24 ? getAimTargetPoint(64) : null;
    const hasTargetLock = Boolean(
      combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0,
    ) || Boolean(aimTarget?.enemy || aimTarget?.vehicle);

    const move = resolveMeleeMove({
      grounded: player.grounded,
      isFlying: player.isFlying,
      camPitch,
      chargeSec,
      prevCombo: player.meleeCombo,
      comboWindowOpen: player.meleeComboWindow > 0,
      hasTargetLock,
    });

    player.meleeAction = move.kind;
    player.meleeAnimState = move.animState;
    player.meleeCombo = move.nextCombo;
    player.meleeTimer = move.durationSec;
    player.meleeComboWindow = move.kind === 'combo_4_slam' ? 0 : 0.92;
    player.meleeSlamPending = false;
    player.dropkickActive = false;
    player.launchKickTimer = 0;
    player.launchKickTarget = null;
    player.launchKickEnemy = null;
    player.launchKickVehicle = null;

    // Face camera aim direction for crisp responsive punches
    const camFwdX = -Math.sin(camYaw);
    const camFwdZ = -Math.cos(camYaw);
    player.yaw = Math.atan2(camFwdX, camFwdZ);
    const fwdX = Math.sin(player.yaw);
    const fwdZ = Math.cos(player.yaw);

    if (move.bannerText) {
      setBanner(move.bannerText, 1.35);
    }

    // 1. Prototype 2 Charged Homing Launch Kick!
    if (move.kind === 'launch_kick') {
      player.isSwinging = false;
      player.isFlying = false;
      player.grounded = false;
      const targetPt = aimTarget
        ? aimTarget.point.clone()
        : new THREE.Vector3(player.x + camFwdX * 36, player.y + 1.5 - Math.sin(camPitch) * 18, player.z + camFwdZ * 36);
      const dx = targetPt.x - player.x;
      const dy = targetPt.y - (player.y + 1.0);
      const dz = targetPt.z - player.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      player.yaw = Math.atan2(dx, dz);
      player.vx = (dx / dist) * move.forwardImpulse;
      player.vy = (dy / dist) * move.forwardImpulse + move.upwardImpulse * 0.45;
      player.vz = (dz / dist) * move.forwardImpulse;
      player.launchKickTarget = targetPt;
      player.launchKickEnemy = aimTarget?.enemy ?? null;
      player.launchKickVehicle = aimTarget?.vehicle ?? null;
      player.launchKickTimer = Math.min(0.68, Math.max(0.28, dist / move.forwardImpulse + 0.14));
      player.launchKickDamage = move.damage;
      sound.playSonicBoom();
      sound.playMelee(3);
      villain.triggerWarpFlash(player.x, player.y + 0.8, player.z);
      living.spawnShockwave(player.x, player.y + 0.8, player.z, 6.5, 0xd8b4fe);
      return;
    }

    // 2. Mid-Air Flying Dropkick!
    if (move.kind === 'dropkick') {
      player.isSwinging = false;
      player.dropkickActive = true;
      player.vx = fwdX * move.forwardImpulse;
      player.vy = Math.min(player.vy, move.upwardImpulse);
      player.vz = fwdZ * move.forwardImpulse;
      sound.playMelee(3);
      living.spawnBurst(player.x, player.y + 0.9, player.z, 10, 0xd8b4fe, 0.95);
      // Immediate close-range mid-air hit check
      if (triggerMeleeImpactBurst(player.x + fwdX * 1.6, player.y + 0.8, player.z + fwdZ * 1.6, 4.4, move.damage, 'dropkick')) {
        player.dropkickActive = false;
      }
      return;
    }

    // 3. Grounded Looking-Up Sky Uppercut!
    if (move.kind === 'uppercut') {
      player.grounded = false;
      player.vx += fwdX * move.forwardImpulse;
      player.vy = move.upwardImpulse;
      player.vz += fwdZ * move.forwardImpulse;
      triggerMeleeImpactBurst(player.x + fwdX * 1.4, player.y + 0.9, player.z + fwdZ * 1.4, 5.4, move.damage, 'uppercut');
      return;
    }

    // 4. 4-Hit Spam Combo Finisher: Leap & Two-Fist Meteor Ground Slam!
    if (move.kind === 'combo_4_slam') {
      player.grounded = false;
      player.vx += fwdX * move.forwardImpulse;
      player.vy = move.upwardImpulse;
      player.vz += fwdZ * move.forwardImpulse;
      player.meleeSlamPending = true;
      sound.playJump(true);
      sound.playMelee(3);
      living.spawnBurst(player.x, player.y + 0.4, player.z, 14, 0xc084fc, 1.1);
      return;
    }

    // Standard 1-2-3 snappy grounded punches
    sound.playMelee(Math.min(3, Math.max(1, move.nextCombo)));
    player.vx += fwdX * move.forwardImpulse;
    player.vz += fwdZ * move.forwardImpulse;

    let hitAny = false;
    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      const d = Math.hypot(e.x - player.x, e.z - player.z);
      if (d < e.radius + 4.8 && Math.abs(e.y - player.y) < 4.5) {
        const res = combat.applyAttackToEnemy(e, withCheatDmg(move.damage), 'melee', player.x, player.z, save.upgrades);
        living.spawnBurst(e.x, e.y + 1.4, e.z, 10, 0xff2b57, 1.0);
        if (res.scoreGain > 0) addScore(res.scoreGain, 3);
        if (res.killed) markEnemyKilled();
        if (res.feedback) setBanner(res.feedback, 1.8);
        hitAny = true;
      }
    }

    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const d = Math.hypot(v.x - player.x, v.z - player.z);
      if (d < 5.5 && Math.abs(v.y - player.y) < 3.5) {
        const boom = living.damageVehicle(v, move.damage * 1.1, fwdX * 22, 9, fwdZ * 22);
        addScore(boom ? 350 : 90, boom ? 8 : 3);
        if (boom) {
          sound.playExplosion();
          destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.55);
        }
        hitAny = true;
      }
    }

    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - player.x, p.z - player.z) < 5.2 && Math.abs(p.y - player.y) < 4.0) {
        damageDestructibleProp(p, move.kind === 'combo_3' ? 65 : 38);
        hitAny = true;
      }
    }

    if (hitAny) {
      hitstopTimer = 0.042;
      trauma = Math.min(1, trauma + 0.3);
      destructionFx.addTrauma(0.3, 0.035);
      player.surge = Math.min(player.maxSurge, player.surge + 10);
      living.panicPedestriansNear(player.x, player.z, 22);
    }
  };

  const triggerTendrilBlackhole = () => {
    if (player.drivingVehicle || player.pilotingHeli) return;
    if (player.cdTendrils > 0 && !cheats.noCooldowns) return;
    player.cdTendrils = cheats.noCooldowns ? 0 : 4.5;
    if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive && spacePowerMode === 'space') {
      const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const spawnPt = new THREE.Vector3(player.x, player.y + 1, player.z).addScaledVector(camDir, 130);
      cosmic.spawnMicroBlackHole(spawnPt);
      sound.playDevastator();
      trauma = Math.min(1, trauma + 0.55);
      setBanner('MICRO-SINGULARITY BLACK HOLE DEPLOYED!', 2.2);
      return;
    }
    sound.playWebZip();
    trauma = Math.min(1, trauma + 0.35);

    const origin = new THREE.Vector3(player.x, player.y + 1.25, player.z);
    const targets: THREE.Vector3[] = [];
    // Long-range tendrils reach up to 140m across the skyline and snap directly onto locked targets!
    const lockedE =
      combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0
        ? combat.lockedTarget
        : null;
    const aim = lockedE
      ? new THREE.Vector3(lockedE.x, lockedE.y + 1.1, lockedE.z)
      : getAimTargetPoint(140).point;

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      const distFromPlayer = Math.hypot(e.x - player.x, e.z - player.z);
      const distFromAim = Math.hypot(e.x - aim.x, e.z - aim.z);
      if (e === lockedE || distFromPlayer < 140 && distFromAim < 44 || distFromPlayer < 48) {
        targets.push(new THREE.Vector3(e.x, e.y + 1.2, e.z));
        e.vx += (aim.x - e.x) * 1.45;
        e.vz += (aim.z - e.z) * 1.45;
        const dmg = withCheatDmg(75);
        const res = combat.applyAttackToEnemy(e, dmg, 'tendrils', player.x, player.z, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, 5);
        if (res.killed) markEnemyKilled();
        if (res.feedback) setBanner(res.feedback, 2.0);
      }
    }
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const dP = Math.hypot(v.x - player.x, v.z - player.z);
      const dA = Math.hypot(v.x - aim.x, v.z - aim.z);
      if (dP < 135 && (dA < 36 || dP < 34)) {
        targets.push(new THREE.Vector3(v.x, v.y + 1, v.z));
        const boom = living.damageVehicle(v, 55, (aim.x - v.x) * 1.2, 10, (aim.z - v.z) * 1.2);
        if (boom) {
          sound.playExplosion();
          destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.45);
        }
        addScore(150, 5);
      }
    }
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - aim.x, p.z - aim.z) < 28 || Math.hypot(p.x - player.x, p.z - player.z) < 28) {
        targets.push(new THREE.Vector3(p.x, p.y + 0.8, p.z));
        damageDestructibleProp(p, 85);
      }
    }
    if (targets.length === 0) {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        targets.push(new THREE.Vector3(aim.x + Math.cos(a) * 5, aim.y + 1.5, aim.z + Math.sin(a) * 5));
      }
    }
    combat.triggerTendrilVfx(origin, targets.slice(0, 6));
    living.spawnShockwave(aim.x, Math.max(0.2, aim.y), aim.z, 16, 0xff2b57);
    destructionFx.spawnExplosion(aim.x, Math.max(0.4, aim.y), aim.z, 1.15, 0xc084fc);
    destructionFx.addTrauma(0.42);
    living.panicPedestriansNear(aim.x, aim.z, 36, true);
  };

  const detonateBioSlamAt = (cx: number, cy: number, cz: number) => {
    sound.playBioSlam();
    sound.playExplosion();
    hitstopTimer = 0.06;
    trauma = Math.min(1, trauma + 0.65);

    const surf = getRoadSurface(cx, cz);
    const blastY = Math.max(surf.y, cy);
    living.spawnShockwave(cx, blastY, cz, 22, 0xc084fc);
    living.spawnShockwave(cx, blastY + 0.2, cz, 14, 0xff2b57);
    living.spawnBurst(cx, cy + 0.8, cz, 28, 0xc084fc, 1.5, 1.3);
    destructionFx.spawnExplosion(cx, blastY + 0.5, cz, 1.85, 0xff6a1a);
    destructionFx.addTrauma(0.82, 0.052);
    living.panicPedestriansNear(cx, cz, 36, true);

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      if (Math.hypot(e.x - cx, e.z - cz) < 22) {
        const dmg = withCheatDmg(115);
        const res = combat.applyAttackToEnemy(e, dmg, 'bio_slam', cx, cz, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, 6);
        if (res.killed) markEnemyKilled();
        if (res.feedback) setBanner(res.feedback, 2.0);
      }
    }
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const dx = v.x - cx;
      const dz = v.z - cz;
      const d = Math.hypot(dx, dz) || 1;
      if (d < 22) {
        const boom = living.damageVehicle(v, 95, (dx / d) * 20, 13, (dz / d) * 20);
        if (boom) {
          sound.playExplosion();
          destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.6);
        }
        addScore(220, 6);
      }
    }
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - cx, p.z - cz) < 20) {
        damageDestructibleProp(p, 125);
      }
    }
    if (surf.onLand && !surf.onBridge && Math.abs(cy - surf.y) < 4.5) {
      spawnGroundCrater(cx, surf.y, cz, 4.2, 0.95);
    }
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      if (Math.hypot(b.x - cx, b.z - cz) < Math.max(b.w, b.d) * 0.75 + 16) {
        handleBuildingDamage(b.id, 140, cx, cz, cy + 1.5, 'SKYSCRAPER COLLAPSED!');
      }
    }
  };

  const triggerBioSlam = () => {
    if (player.drivingVehicle || player.pilotingHeli) return;
    if (player.cdBioSlam > 0 && !cheats.noCooldowns) return;
    player.cdBioSlam = cheats.noCooldowns ? 0 : 5.5;
    if (edgeArenaActive) {
      being.damageProjectilesNear(
        new THREE.Vector3(player.x, player.y + 2, player.z),
        180,
      );
      const hit = being.applyDamage(computeBeingHitDamage('smash'));
      const aim = being.getAimPoint();
      sound.playBioSlam();
      sound.playExplosion();
      trauma = Math.min(1, trauma + 0.8);
      destructionFx.spawnExplosion(aim.x, aim.y, aim.z, 2.1, 0xc084fc);
      living.spawnShockwave(aim.x, aim.y, aim.z, 48, 0xc084fc);
      setBanner('COSMIC SMASH — THE BEING\'S THRONE SHUDDERS', 2.2);
      if (hit.killed) startBeingEndingCutscene();
      return;
    }
    if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive && spacePowerMode === 'space') {
      const msg = cosmic.triggerCosmicNova(new THREE.Vector3(player.x, player.y, player.z), darkCelActive);
      sound.playBioSlam();
      sound.playExplosion();
      trauma = Math.min(1, trauma + 0.85);
      setBanner(msg, 2.4);
      return;
    }

    // Targeted Bio-Slam: if locked onto an enemy within 95m, leap straight onto their position to slam!
    const lockedE =
      combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0
        ? combat.lockedTarget
        : null;
    if (lockedE && !player.drivingVehicle && !player.pilotingHeli) {
      const dist = Math.hypot(lockedE.x - player.x, lockedE.z - player.z);
      if (dist > 6.5 && dist < 95) {
        bioSlamLeapTarget.set(lockedE.x, lockedE.y, lockedE.z);
        bioSlamLeapTimer = 0.75;
        player.isFlying = false;
        player.isSwinging = false;
        player.grounded = false;
        const dx = lockedE.x - player.x;
        const dz = lockedE.z - player.z;
        const flightTime = Math.max(0.28, Math.min(0.62, dist / 62));
        player.vx = dx / flightTime;
        player.vz = dz / flightTime;
        player.vy = Math.max(15, (lockedE.y - player.y) / flightTime + 0.5 * 27.5 * flightTime);
        player.yaw = Math.atan2(dx, dz);
        sound.playJump(true);
        living.spawnShockwave(player.x, player.y + 0.2, player.z, 9, 0xc084fc);
        setBanner(`HOMING SMASH LEAP -> ${lockedE.name}!`, 1.5);
        return;
      }
    }

    if (!player.grounded) {
      player.vy = -38;
    }
    detonateBioSlamAt(player.x, player.y, player.z);
  };

  const triggerDevastator = () => {
    if (player.drivingVehicle || player.pilotingHeli) return;
    if (player.cdDevastator > 0 && !cheats.noCooldowns) return;
    player.cdDevastator = cheats.noCooldowns ? 0 : 9.0;
    if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive && spacePowerMode === 'space') {
      const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      cosmic.launchRogueMoon(new THREE.Vector3(player.x, player.y + 1, player.z), camDir, darkCelActive);
      sound.playSonicBoom();
      setBanner('ROGUE MOON LAUNCHED — GRAVITY COLLISION COURSE!', 2.0);
      return;
    }
    player.animState = 'devastator';
    sound.playDevastator();
    sound.playExplosion();
    hitstopTimer = 0.08;
    trauma = Math.min(1, trauma + 0.85);

    // Targeted Thorns: spawn directly beneath locked enemy when targeting!
    const lockedE =
      combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0
        ? combat.lockedTarget
        : null;
    const useTargetPos = lockedE && Math.hypot(lockedE.x - player.x, lockedE.z - player.z) < 115;
    const sx = useTargetPos ? lockedE.x : player.x;
    const sy = useTargetPos ? Math.max(0, lockedE.y) : Math.max(0, player.y);
    const sz = useTargetPos ? lockedE.z : player.z;
    if (useTargetPos) {
      setBanner(`TARGETED THORNS ERUPTED UNDER ${lockedE.name}!`, 1.8);
    }

    combat.triggerBioSpikesVfx(sx, sy, sz);
    living.spawnShockwave(sx, sy + 0.2, sz, 28, 0xff1e4d);
    living.spawnBurst(sx, sy + 1.5, sz, 36, 0xff2b57, 1.8, 1.4);
    destructionFx.spawnExplosion(sx, Math.max(0.5, sy + 0.6), sz, 2.35, 0xff244c);
    destructionFx.addTrauma(0.95, 0.06);
    living.panicPedestriansNear(sx, sz, 45, true, true);

    const devSurf = getRoadSurface(sx, sz);
    if (devSurf.onLand && !devSurf.onBridge && Math.abs(sy - devSurf.y) < 4.5) {
      spawnGroundCrater(sx, devSurf.y, sz, 5.8, 1.35);
    }

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      if (Math.hypot(e.x - sx, e.z - sz) < 28) {
        const dmg = withCheatDmg(190);
        const res = combat.applyAttackToEnemy(e, dmg, 'devastator', sx, sz, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, 10);
        if (res.killed) markEnemyKilled();
        if (res.feedback) setBanner(res.feedback, 2.2);
      }
    }
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const dx = v.x - sx;
      const dz = v.z - sz;
      const d = Math.hypot(dx, dz) || 1;
      if (d < 28) {
        const boom = living.damageVehicle(v, 140, (dx / d) * 26, 16, (dz / d) * 26);
        if (boom) destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.7);
        addScore(300, 8);
      }
    }
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - sx, p.z - sz) < 26) {
        damageDestructibleProp(p, 220);
      }
    }
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      if (Math.hypot(b.x - sx, b.z - sz) < Math.max(b.w, b.d) * 0.8 + 20) {
        handleBuildingDamage(b.id, 260, sx, sz, sy + 2, 'THORNS BUILDING COLLAPSE!');
      }
    }
  };

  const triggerReality = () => {
    if (player.drivingVehicle || player.pilotingHeli) return;
    // Reality is the final-boss reward. It is not available merely by turning
    // Dark Cel; the player must first defeat The Being of the End.
    if (!totalCreationUnlocked) {
      setBanner('REALITY IS EARNED BY DEFEATING THE BEING OF THE END', 2.8);
      return;
    }
    // Even after earning it, Reality is an ascended-form authority. Normal Cel
    // can always choose to fight without it by cycling back to base.
    if (!formPowersActive()) {
      setBanner('REALITY IS LOCKED IN CEL FORM — PRESS [B] TO ASCEND FIRST', 2.6);
      return;
    }
    if (realityCooldown > 0 && !cheats.noCooldowns) {
      setBanner(`REALITY RECHARGING — ${Math.ceil(realityCooldown)}S`, 1.6);
      return;
    }
    realityCooldown = cheats.noCooldowns ? 0 : REALITY_COOLDOWN_SEC;
    realityFlash = 1;
    realityTearHold = 2.6;
    sound.playDevastator();
    sound.playExplosion();
    trauma = Math.min(1, trauma + 1);
    // The torn-hole shader is the entire shot. No player-centred fireball or
    // giant white shockwave is allowed to wash the frame out.
    destructionFx.addTrauma(0.4, 0.04);

    if (edgeArenaActive) {
      being.damageProjectilesNear(
        new THREE.Vector3(player.x, player.y + 2, player.z),
        1400,
      );
      const hit = being.applyDamage(computeBeingHitDamage('reality'));
      const aim = being.getAimPoint();
      destructionFx.spawnExplosion(aim.x, aim.y, aim.z, 2.6, 0xffffff);
      setBanner(
        `REALITY ${REALITY_POWER_LABEL} — THE BEING'S HORIZON FRACTURES`,
        3.0,
      );
      if (hit.killed) startBeingEndingCutscene();
      emitHud();
      return;
    }

    if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive) {
      const res = cosmic.realityObliterate(
        new THREE.Vector3(player.x, player.y, player.z),
        darkCelActive,
      );
      setBanner(formatRealityResult(res.destroyed), 4.6);
      sound.playSonicBoom();
      emitHud();
      return;
    }

    // On Earth the same authority rewrites every hostile, vehicle and tower
    // within a city-sized radius.
    let killed = 0;
    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      if (Math.hypot(e.x - player.x, e.z - player.z) < 360) {
        const res = combat.applyAttackToEnemy(
          e,
          withCheatDmg(99999),
          'devastator',
          player.x,
          player.z,
          save.upgrades,
        );
        if (res.killed) killed += 1;
      }
    }
    for (const v of living.vehicles) {
      if (v.destroyed || v.hijacked) continue;
      if (Math.hypot(v.x - player.x, v.z - player.z) < 320) {
        living.damageVehicle(v, 99999, 0, 24, 0);
      }
    }
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      if (Math.hypot(b.x - player.x, b.z - player.z) < 190) {
        handleBuildingDamage(b.id, 99999, b.x, b.z, b.h + 2, 'REALITY UNMADE THE TOWER');
      }
    }
    // No player-centred fireball: the tear shader and shockwave carry the shot.
    setBanner(
      `REALITY ${REALITY_POWER_LABEL} — REALITY REWRITTEN (${killed} HOSTILES UNMADE)`,
      3.6,
    );
    emitHud();
  };

  const castTotalCreation = (kind: CreationKind) => {
    if (!totalCreationUnlocked) {
      setBanner('TOTAL CREATION IS LOCKED — DEFEAT THE BEING OF THE END', 2.6);
      return;
    }
    // Total Creation is the Celestial Cel's signature power. Other forms can
    // still use Reality, but must transform to create galaxies and worlds.
    if (celestialForm !== 'celestial') {
      setBanner('TOTAL CREATION BELONGS TO THE CELESTIAL CEL — PRESS [B] TO TRANSFORM', 3.0);
      return;
    }
    if (creationCooldown > 0 && !cheats.noCooldowns) {
      setBanner(`TOTAL CREATION RECHARGING — ${creationCooldown.toFixed(1)}S`, 1.4);
      return;
    }
    if (!inSpace && !edgeArenaActive) {
      setBanner('TOTAL CREATION REQUIRES THE COSMOS', 2.2);
      return;
    }
    if (edgeArenaActive) {
      setBanner('TOTAL CREATION AWAITS THE FALL OF THE BEING OF THE END', 2.8);
      return;
    }
    creationCooldown = cheats.noCooldowns ? 0 : CREATION_COOLDOWN_SEC;
    creationSelection = kind;
    creationMenuOpen = false;
    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    // Black holes/worlds must be close enough to actually read on screen;
    // galaxies still want the vast off-world distance.
    const distance = kind === 'galaxy' ? 24000 : edgeArenaActive ? 9000 : 6000;
    const target = camera.position.clone().addScaledVector(camDir, distance);
    sound.playDevastator();
    trauma = Math.min(1, trauma + 0.45);
    realityFlash = Math.max(realityFlash, 0.22);

    if (kind === 'galaxy') {
      cosmic.spawnGalaxyAt(target);
      setBanner('TOTAL CREATION — A GALAXY IGNITES IN CEL\'S PALM', 3.0);
    } else if (kind === 'planet') {
      const body = cosmic.spawnPlanetAt(target);
      setBanner(
        body
          ? `TOTAL CREATION — ${body.name} CONDENSES FROM STARLIGHT`
          : 'TOTAL CREATION — THE PLANET REFUSED FORM',
        3.0,
      );
    } else if (kind === 'blackhole') {
      cosmic.spawnMicroBlackHole(target);
      setBanner('TOTAL CREATION — A HUNGRY SINGULARITY OPENS', 3.0);
    } else {
      const name = cosmic.annihilateNearestBlackHole(camera.position, camDir);
      setBanner(
        name
          ? `TOTAL CREATION — ${name.toUpperCase()} UNMADE`
          : 'TOTAL CREATION — NO BLACK HOLE IN CEL\'S SIGHT',
        3.0,
      );
    }
    sound.playSonicBoom();
    emitHud();
  };

  const toggleCreationMenu = () => {
    if (!totalCreationUnlocked) {
      setBanner('DEFEAT THE BEING OF THE END TO UNLOCK TOTAL CREATION', 2.6);
      return;
    }
    creationMenuOpen = !creationMenuOpen;
    if (creationMenuOpen) {
      setBanner(
        `TOTAL CREATION — SELECT ${CREATION_ORDER.map((k) => creationKindLabel(k)).join(' · ')}`,
        3.4,
      );
    }
    emitHud();
  };

  // Dark Cel Universal Telekinesis: Grab & Hurl PLANETS, Enemies, Vehicles, or Building Chunks!
  const releaseTelekinesisThrow = () => {
    if (!tkHold) return;
    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    sound.playTelekinesisThrow();
    trauma = Math.min(0.9, trauma + 0.35);

    if (tkHold.kind === 'planet' && tkHold.body) {
      const speed = darkCelActive ? 3400 : shadowCelActive ? 2600 : 1800;
      cosmic.telekinesisThrowBody(tkHold.body, camDir.clone().multiplyScalar(speed));
      setBanner(`HURLED ${tkHold.label.toUpperCase()} ACROSS THE COSMOS!`, 2.4);
    } else if (tkHold.kind === 'enemy' && tkHold.enemy) {
      const e = tkHold.enemy;
      e.vx = camDir.x * 64;
      e.vy = Math.max(12, camDir.y * 56 + 14);
      e.vz = camDir.z * 64;
      const dmg = withCheatDmg(120);
      const res = combat.applyAttackToEnemy(e, dmg, 'thrown_car', player.x, player.z, save.upgrades);
      if (res.scoreGain > 0) addScore(res.scoreGain, 5);
      if (res.killed) markEnemyKilled();
      living.spawnShockwave(e.x, e.y + 1, e.z, 12, 0xf43f5e);
      setBanner(`HURLED ${tkHold.label}!`, 1.8);
    } else if (tkHold.kind === 'vehicle' && tkHold.vehicle) {
      const v = tkHold.vehicle;
      living.damageVehicle(v, 90, camDir.x * 58, Math.max(10, camDir.y * 45 + 12), camDir.z * 58);
      living.spawnShockwave(v.x, v.y + 1, v.z, 12, 0xf43f5e);
      setBanner(`LAUNCHED ${tkHold.label}!`, 1.8);
    } else if (tkHold.kind === 'chunk' && tkHold.chunkMesh) {
      tkThrownChunks.push({
        mesh: tkHold.chunkMesh,
        vx: camDir.x * 74,
        vy: camDir.y * 74 + 6,
        vz: camDir.z * 74,
        life: 4.5,
      });
      setBanner('HURLED BUILDING SLAB!', 1.6);
    }
    tkHold = null;
  };

  const triggerTelekinesis = () => {
    if (phase !== 'playing' || player.drivingVehicle || player.pilotingHeli) return;
    if (tkHold) {
      releaseTelekinesisThrow();
      return;
    }
    if (!formPowersActive() && !cheats.godMode) {
      setBanner('UNLOCK SHADOW CEL (CH. 55) OR DARK CEL (CH. 45 FINALE) FOR TELEKINESIS!', 2.5);
      return;
    }

    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    // 1. Space Mode: Grab ANY Celestial Body (Planet, Moon, Asteroid, Even Black Holes!)
    if (inSpace) {
      const hit = cosmic.raycastBodies(camera.position, camDir, 65000);
      if (hit && !hit.body.shattered) {
        const holdDist = Math.max(hit.body.radius * 2.2 + 120, Math.min(24000, hit.distance * 0.72));
        tkHold = {
          kind: 'planet',
          body: hit.body,
          label: hit.body.name,
          holdDist,
          pos: hit.body.pos.clone(),
        };
        sound.playTelekinesisGrab();
        setBanner(
          hit.body.kind === 'blackhole'
            ? `GRAVITY LOCK: ${hit.body.name.toUpperCase()} — SLAM IT INTO ANOTHER BLACK HOLE TO FORGE A WHITE HOLE!`
            : `TELEKINESIS LOCK: ${hit.body.name.toUpperCase()} — PRESS [${formatKeybindLabel(save.keybinds.telekinesis)}] OR LMB TO HURL!`,
          2.8,
        );
      } else {
        setBanner('AIM AT ANY PLANET, MOON OR BLACK HOLE TO SEIZE WITH TELEKINESIS', 1.8);
      }
      return;
    }

    // 2. City Mode: Check Locked/Aimed Enemy first
    const aim = getAimTargetPoint(95);
    const enemyTarget =
      aim.enemy ??
      (combat.lockedTarget &&
      !combat.lockedTarget.dead &&
      combat.lockedTarget.koTimer <= 0 &&
      Math.hypot(combat.lockedTarget.x - player.x, combat.lockedTarget.z - player.z) < 95
        ? combat.lockedTarget
        : null);
    if (enemyTarget) {
      tkHold = {
        kind: 'enemy',
        enemy: enemyTarget,
        label: enemyTarget.name,
        holdDist: 10.5,
        pos: new THREE.Vector3(enemyTarget.x, enemyTarget.y + 1.2, enemyTarget.z),
      };
      sound.playTelekinesisGrab();
      setBanner(`TELEKINESIS SEIZED: ${enemyTarget.name} — PRESS [${formatKeybindLabel(save.keybinds.telekinesis)}] OR LMB TO HURL!`, 2.2);
      return;
    }

    // 3. Vehicle in sight or nearby
    let vehTarget = aim.vehicle;
    if (!vehTarget) {
      let bestV: TrafficVehicle | null = null;
      let bestScore = -Infinity;
      for (const v of living.vehicles) {
        if (v.hijacked || v.destroyed) continue;
        const dx = v.x - player.x;
        const dy = v.y + 1 - (player.y + 1.4);
        const dz = v.z - player.z;
        const d = Math.hypot(dx, dy, dz);
        if (d > 85) continue;
        const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / (d || 1);
        if (dot > 0.78 && dot * 100 - d > bestScore) {
          bestScore = dot * 100 - d;
          bestV = v;
        }
      }
      vehTarget = bestV;
    }
    if (vehTarget) {
      tkHold = {
        kind: 'vehicle',
        vehicle: vehTarget,
        label: vehTarget.kind.toUpperCase(),
        holdDist: 11.5,
        pos: new THREE.Vector3(vehTarget.x, vehTarget.y + 1.0, vehTarget.z),
      };
      sound.playTelekinesisGrab();
      setBanner(`TELEKINESIS LIFTED ${vehTarget.kind.toUpperCase()}!`, 2.0);
      return;
    }

    // 4. Building Facade: Rip a massive architectural slab straight out of the skyscraper!
    if (aim.buildingId && aim.point.distanceTo(camera.position) < 98) {
      handleBuildingDamage(aim.buildingId, 160, aim.point.x, aim.point.z, aim.point.y);
      const chunkMesh = new THREE.Mesh(tkChunkGeo, tkChunkMat);
      chunkMesh.position.copy(aim.point);
      scene.add(chunkMesh);
      destructionFx.spawnDebrisBurst(aim.point.x, aim.point.y, aim.point.z, 16, 0x94a3b8, 1.3);
      tkHold = {
        kind: 'chunk',
        chunkMesh,
        label: 'SKYSCRAPER SLAB',
        holdDist: 12.0,
        pos: aim.point.clone(),
      };
      sound.playTelekinesisGrab();
      setBanner('RIPPED SKYSCRAPER SLAB WITH TELEKINESIS!', 2.2);
      return;
    }

    setBanner('AIM AT A BUILDING, VEHICLE, ENEMY, OR PLANET FOR TELEKINESIS', 1.8);
  };

  const triggerShadowWarpDodge = () => {
    if (player.drivingVehicle || player.pilotingHeli) return;
    if (player.cdDodge > 0) return;
    player.cdDodge = 1.15;
    player.invulnTimer = 0.45;
    sound.playWarpDodge();
    villain.triggerWarpFlash(player.x, player.y, player.z);
    const fwdX = -Math.sin(camYaw);
    const fwdZ = -Math.cos(camYaw);
    const sweep = grid.sweepHero(player.x, player.y, player.z, fwdX * 11, 0.4, fwdZ * 11);
    player.x = sweep.posX;
    player.y = Math.max(0.05, sweep.posY);
    player.z = sweep.posZ;
    villain.triggerWarpFlash(player.x, player.y, player.z);
    living.spawnBurst(player.x, player.y + 1.0, player.z, 12, 0xd946ef, 0.9);
  };

  const triggerHijackOrConsume = () => {
    const actKey = formatKeybindLabel(save.keybinds.hijack);
    if (player.drivingVehicle || player.pilotingHeli) {
      exitVehicleIfAny();
      setBanner('EXITED VEHICLE', 1.4);
      return;
    }

    // 0. Start active Conquest Mission on-site at its Free-Roam Mission Beacon!
    const actM = combat.activeMission;
    if (actM && !actM.completed && !combat.missionEngaged) {
      if (Math.hypot(actM.spawnX - player.x, actM.spawnZ - player.z) < 20) {
        combat.engageActiveMission();
        sound.playSonicBoom();
        setBanner(`CONQUEST ENGAGED: ${actM.bossName}!`, 2.6);
        return;
      }
    }

    const actLabel = isMobileInputActive() ? 'ACT BUTTON' : `[${actKey}]`;

    // 1. Check nearby Helicopter (when flying or jumping high!)
    for (const h of living.helicopters) {
      if (h.destroyed || h.submerged) continue;
      if (Math.hypot(h.x - player.x, h.y - player.y, h.z - player.z) < 12) {
        h.hijacked = true;
        h.playerParked = false;
        player.pilotingHeli = h;
        player.isFlying = false;
        player.isSwinging = false;
        player.laserActive = false;
        player.laserToggle = false;
        player.superLaserCharging = false;
        player.superLaserFireTimer = 0;
        superLaserFiring = false;
        player.meleeCharging = false;
        isHealing = false;
        setBanner(`HELI HIJACKED — ${actLabel} TO EXIT`, 2.8);
        addScore(400, 10);
        return;
      }
    }

    // 2. Check nearby Vehicle to Hijack
    let nearestVeh: TrafficVehicle | null = null;
    let bestD = 7.5;
    for (const v of living.vehicles) {
      if (v.destroyed || v.submerged) continue;
      const d = Math.hypot(v.x - player.x, v.y - player.y, v.z - player.z);
      if (d < bestD) {
        bestD = d;
        nearestVeh = v;
      }
    }
    if (nearestVeh) {
      nearestVeh.hijacked = true;
      player.drivingVehicle = nearestVeh;
      player.isFlying = false;
      player.isSwinging = false;
      player.laserActive = false;
      player.laserToggle = false;
      player.superLaserCharging = false;
      player.superLaserFireTimer = 0;
      superLaserFiring = false;
      player.meleeCharging = false;
      isHealing = false;
      setBanner(`HIJACKED ${nearestVeh.kind.toUpperCase()} — ${actLabel} TO EXIT`, 2.4);
      addScore(250, 6);
      return;
    }

    // 3. Start nearby on-map Side Quest beacon if standing inside one!
    const nearBeacon = miniTasks.getNearestStartBeacon(player.x, player.z, 11);
    if (nearBeacon) {
      miniTasks.startTask(nearBeacon.id);
      setBanner(`SIDE QUEST STARTED: ${nearBeacon.title.toUpperCase()}`, 2.4);
      return;
    }

    // 4. Act of Service: When Wanted (Heat >= 1 Star), calm/protect panicking citizens to drop Wanted Stars!
    if (computeNotorietyStars(player.chaosHeat) >= 1) {
      const calmed = living.calmPedestriansNear(player.x, player.z, 22);
      if (calmed > 0) {
        const res = applyActOfService(player.chaosHeat);
        player.chaosHeat = res.nextHeat;
        player.hp = Math.min(player.maxHp, player.hp + 12);
        living.spawnShockwave(player.x, player.y + 0.3, player.z, 14, 0x38bdf8);
        sound.playParryClang();
        setBanner(
          res.starsDropped > 0
            ? `ACT OF SERVICE · CALMED ${calmed} CITIZENS (-${res.starsDropped} WANTED STAR)`
            : `ACT OF SERVICE · CALMED ${calmed} CITIZENS (HEAT REDUCED)`,
          2.4,
        );
        return;
      }
    }

    // 5. Consume nearby Pedestrian / Enforcer for Villain Biomass Heal!
    for (const p of living.pedestrians) {
      if (p.consumed) continue;
      if (Math.hypot(p.x - player.x, p.z - player.z) < 5.5) {
        p.consumed = true;
        player.hp = Math.min(player.maxHp, player.hp + 28);
        player.surge = Math.min(player.maxSurge, player.surge + 35);
        living.spawnBurst(p.x, p.y + 1, p.z, 18, 0xff1e4d, 1.1);
        sound.playBioSlam();
        addScore(180, 10);
        setBanner('BIOMASS CONSUMED (+28 HP)', 1.8);
        living.panicPedestriansNear(player.x, player.z, 26);
        return;
      }
    }
    setBanner('MOVE CLOSER TO A BEACON, CAR, HELI, OR CITIZEN', 1.6);
  };

  // =========================================================================
  // INPUT LISTENERS (Keyboard + Gaming Mouse Buttons Mouse0-Mouse5)
  // =========================================================================
  const isCodeBoundToKeybind = (code: string): boolean => {
    for (const val of Object.values(save.keybinds)) {
      if (val === code) return true;
    }
    return false;
  };

  const releaseChargedJump = () => {
    if (phase !== 'playing' || player.isFlying || player.drivingVehicle || player.pilotingHeli) return;
    if (player.grounded || player.coyoteTimer > 0) {
      const pct = Math.min(1, player.chargeTime / 0.85);
      const sprinting = keysHeld.has(save.keybinds.sprint) || keysHeld.has('ShiftRight');
      const jump = computeChargedJump(pct, sprinting, save.upgrades.flightThrust);

      player.vy = jump.vy;
      const fwdX = Math.sin(player.yaw);
      const fwdZ = Math.cos(player.yaw);
      player.vx += fwdX * jump.forwardBoost;
      player.vz += fwdZ * jump.forwardBoost;
      player.grounded = false;
      player.coyoteTimer = 0;
      player.animState = 'jump_launch';
      sound.playJump(jump.isSuperJump);

      if (jump.isSuperJump) {
        living.spawnShockwave(player.x, player.y, player.z, jump.shockwaveRadius, 0xc084fc);
        living.spawnBurst(player.x, player.y + 0.3, player.z, 18, 0xe9d5ff, 1.25, 1.1);
        trauma = Math.min(0.65, trauma + 0.25 + pct * 0.25);
        const spooked = living.panicPedestriansNear(player.x, player.z, jump.panicRadius);
        if (spooked > 0) sound.playCrowdPanic();
        setBanner(`SUPER-JUMP LAUNCH (${Math.round(pct * 100)}%)`, 1.4);
      }
    } else if (!player.grounded && player.vy > 4) {
      player.vy *= 0.65;
    }
    player.chargeTime = 0;
  };

  const cycleTargetLockOn = () => {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    if (player.lockedHeli || combat.lockedTarget) {
      player.lockedHeli = null;
      combat.clearLockOn();
      setBanner('LOCK-ON RELEASED', 1.1);
      return;
    }

    // Crosshair-first acquisition: whatever the reticle is actually on wins,
    // even if a closer object is off-axis. Existing scoring remains the fallback.
    const aimed = getAimTargetPoint(700);
    if (aimed.enemy) {
      combat.lockOnTarget(aimed.enemy);
      player.lockedHeli = null;
      setBanner(`LOCKED ON: ${aimed.enemy.name}`, 1.2);
      return;
    }
    if (aimed.heli) {
      player.lockedHeli = aimed.heli;
      setBanner('LOCKED ON: PATROL HELICOPTER', 1.2);
      return;
    }

    const tgt = combat.cycleLockOn(player.x, player.y, player.z, dir);
    if (tgt) {
      player.lockedHeli = null;
      setBanner(`LOCKED ON: ${tgt.name}`, 1.2);
      return;
    }
    // If no ground/boss enemy locked, allow locking onto patrol helicopters!
    let bestHeli: HelicopterUnit | null = null;
    let bestScore = -Infinity;
    for (const h of living.helicopters) {
      if (h.destroyed || h.hijacked) continue;
      const dx = h.x - player.x;
      const dy = h.y - player.y;
      const dz = h.z - player.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 280) continue;
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / (dist || 1);
      if (dot > 0.35 && dot * 100 - dist * 0.2 > bestScore) {
        bestScore = dot * 100 - dist * 0.2;
        bestHeli = h;
      }
    }
    player.lockedHeli = bestHeli;
    setBanner(bestHeli ? 'LOCKED ON: PATROL HELICOPTER' : 'LOCK-ON RELEASED', 1.2);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (document.hidden) return;
    sound.unlock();
    const code = e.code;

    // Suppress accidental tab/window close/reload/find browser shortcuts during live gameplay
    if (phase === 'playing' && (e.ctrlKey || e.metaKey)) {
      const k = e.key.toLowerCase();
      if (k === 'w' || k === 'r' || k === 't' || k === 's' || k === 'f') {
        e.preventDefault();
      }
    }

    if (uiBlocked) {
      if (code === 'Escape' && (phase === 'playing' || phase === 'paused')) {
        // React App handles Escape for open modals cleanly
      }
      return;
    }

    // Permanent secret cheat code detector ("HENRYJAYZ") — works anywhere, saves forever!
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const cheatCheck = advanceCheatCodeBuffer(cheatBuffer, e.key);
      cheatBuffer = cheatCheck.nextBuffer;
      if (cheatCheck.matched) {
        save.cheatUnlocked = true;
        persistSaveData(save);
        sound.playBioSlam();
        setBanner('HENRYJAYZ GOD CONSOLE UNLOCKED PERMANENTLY!', 3.8);
        syncBodyDataset();
        emitHud();
      }
    }

    if (phase === 'dying') {
      if (dyingElapsedSec >= 0.25 && !e.repeat) {
        e.preventDefault();
        skipDeathSequence();
      }
      return;
    }

    if (phase === 'cutscene') {
      if (code === 'Escape' && cutsceneTimer >= 1.2 && !e.repeat) {
        e.preventDefault();
        finishAbsorptionCutscene();
      }
      return;
    }

    if (phase === 'title' && (code === 'Enter' || code === 'Space')) {
      e.preventDefault();
      api.startGame();
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      if (phase === 'playing' || phase === 'paused') {
        e.preventDefault();
        api.togglePause();
      }
      return;
    }

    if (phase !== 'playing') return;

    // Photo mode is intentionally handled outside stepSimulation: the sim is
    // paused while orbiting the camera, so a U press inside the loop could
    // never reach the toggle again. This makes U open AND close the studio.
    if (code === save.keybinds.photoMode && !e.repeat) {
      e.preventDefault();
      api.togglePhotoMode();
      return;
    }

    // Prevent focused HUD/menu buttons from intercepting Space/Enter or held movement keys during live gameplay
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      activeEl !== document.body &&
      activeEl.tagName !== 'INPUT' &&
      activeEl.tagName !== 'TEXTAREA' &&
      activeEl.tagName !== 'SELECT'
    ) {
      activeEl.blur();
    }

    if (code === 'KeyB' && inSpace && !planetaryWorld.isActive() && !e.repeat) {
      e.preventDefault();
      toggleSpacePowerMode();
      return;
    }

    if (creationMenuOpen && !e.repeat) {
      if (code === 'Escape') {
        e.preventDefault();
        creationMenuOpen = false;
        emitHud();
        return;
      }
      const slot = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(code);
      if (slot >= 0) {
        e.preventDefault();
        castTotalCreation(CREATION_ORDER[slot]);
        return;
      }
    }

    if (
      code === 'AltLeft' ||
      code === 'AltRight' ||
      code === 'Tab' ||
      code === 'CapsLock' ||
      code === save.keybinds.lookBehind ||
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!keysHeld.has(code)) {
      keysJustPressed.add(code);
      forceHudEmit = true;
      emitHud();

      // Double-Tap Spacebar toggles Supersonic Flight!
      if (code === save.keybinds.jump) {
        const now = performance.now();
        if (now - lastSpaceTap < 280 && !player.drivingVehicle && !player.pilotingHeli) {
          player.isFlying = !player.isFlying;
          player.isSwinging = false;
          player.isGliding = false;
          player.chargeTime = 0;
          if (player.isFlying) {
            player.vy = Math.max(player.vy, 9);
            sound.playJump(true);
            living.panicPedestriansNear(player.x, player.z, 22);
            setBanner('SUPERSONIC FLIGHT ENGAGED', 1.5);
          }
          lastSpaceTap = 0;
        } else {
          lastSpaceTap = now;
        }
      }
    }
    keysHeld.add(code);
  };

  // Real skyscraper web-anchor finder (picks nearest forward building facade + TRUE local-X hand side!)
  const findBestSwingAnchor = (): { anchor: THREE.Vector3; side: -1 | 1 } => {
    const camFwdX = -Math.sin(camYaw);
    const camFwdZ = -Math.cos(camYaw);
    const camRightX = Math.cos(camYaw);
    const camRightZ = -Math.sin(camYaw);
    // Cel's true local +X axis in world space (rightArm = +X, leftArm = -X)
    const heroLocalX = Math.cos(player.yaw);
    const heroLocalZ = -Math.sin(player.yaw);

    let bestScore = -1e9;
    let bestAnchor: THREE.Vector3 | null = null;
    let bestSide: -1 | 1 = -1;

    for (const b of city.buildings) {
      if (b.collapsed || b.h < player.y + 8) continue;
      const dx = b.x - player.x;
      const dz = b.z - player.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist < 12 || horizDist > 92) continue;

      const fwdDot = (dx * camFwdX + dz * camFwdZ) / horizDist;
      if (fwdDot < 0.15) continue;

      // Pick building corner facing Cel for a crisp, realistic rooftop/facade attachment
      const cornerX = b.x - Math.sign(dx) * (b.w * 0.46);
      const cornerZ = b.z - Math.sign(dz) * (b.d * 0.46);
      const anchorY = THREE.MathUtils.clamp(player.y + 22, Math.min(b.h - 2, 24), b.h - 1.5);
      const score = fwdDot * 45 - Math.abs(horizDist - 36) * 0.8 + (anchorY - player.y) * 0.3;

      if (score > bestScore) {
        bestScore = score;
        bestAnchor = new THREE.Vector3(cornerX, anchorY, cornerZ);
        const localXProj = dx * heroLocalX + dz * heroLocalZ;
        bestSide = localXProj >= 0 ? 1 : -1;
      }
    }

    if (bestAnchor) {
      return { anchor: bestAnchor, side: bestSide };
    }
    const fallbackAnchor = new THREE.Vector3(
      player.x + camFwdX * 34 + camRightX * 8,
      Math.max(player.y + 24, 34),
      player.z + camFwdZ * 34 + camRightZ * 8,
    );
    const fdx = fallbackAnchor.x - player.x;
    const fdz = fallbackAnchor.z - player.z;
    return {
      anchor: fallbackAnchor,
      side: fdx * heroLocalX + fdz * heroLocalZ >= 0 ? 1 : -1,
    };
  };

  const onKeyUp = (e: KeyboardEvent) => {
    const code = e.code;
    keysHeld.delete(code);
    if (phase === 'playing') {
      forceHudEmit = true;
      emitHud();
    }

    if (code === save.keybinds.jump && !uiBlocked && !document.hidden) {
      releaseChargedJump();
    }
  };

  // Android WebView replays a HUD tap as a synthetic mousedown a few hundred ms
  // later. Without this shield that ghost click runs the melee branch below, so
  // every button press also threw a punch.
  let uiTouchShieldUntil = 0;
  const onTouchStartShield = (e: TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('[data-ui-interactive="true"]')) {
      uiTouchShieldUntil = performance.now() + 650;
    }
  };

  // Central UI click cue covers mouse, touch, title, modals, map and cheat controls.
  // The SoundEngine's anti-spam gate prevents button-mashing from becoming noise.
  const onUiPointerDownSound = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest?.('[data-ui-interactive="true"]')) return;
    sound.unlock();
    sound.playUiClick();
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.button >= 3) {
      e.preventDefault();
    }
    if (document.hidden || uiBlocked) return;
    if (phase !== 'playing' || player.photoMode) return;
    if (performance.now() < uiTouchShieldUntil) return;
    if ((e.target as HTMLElement)?.closest('[data-ui-interactive="true"]')) return;
    sound.unlock();

    const mCode = `Mouse${e.button}`;
    const bound = isCodeBoundToKeybind(mCode);
    if (!keysHeld.has(mCode)) {
      keysJustPressed.add(mCode);
    }
    keysHeld.add(mCode);

    if (e.button === 0) {
      mouseLeftHeld = true;
      if (tkHold) {
        releaseTelekinesisThrow();
      } else if (player.pilotingHeli) {
        fireHeliMissile(false);
      } else if (!bound && !player.drivingVehicle) {
        player.meleeCharging = true;
        player.meleeChargeTime = 0;
      }
    } else if (e.button === 2) {
      mouseRightHeld = true;
      if (player.pilotingHeli) {
        fireHeliMissile(true);
      } else if (!bound) {
        if (player.grounded && !player.isFlying) {
          player.parryTimer = 0.42;
          sound.playParryClang();
        } else if (!player.drivingVehicle) {
          // Shoot real skyscraper-anchored silk-violet web line from Cel's visible hand!
          const { anchor, side } = findBestSwingAnchor();
          player.webAnchor.copy(anchor);
          player.swingSide = side;
          const dist = Math.hypot(anchor.x - player.x, anchor.y - player.y, anchor.z - player.z);
          player.webLength = Math.max(12, Math.min(48, dist * 0.94));
          player.isSwinging = true;
          player.isFlying = false;
          player.isGliding = false;
          player.launchKickTimer = 0;
          player.dropkickActive = false;
          sound.playWebZip();
        }
      }
    } else if (e.button === 1) {
      e.preventDefault();
      if (!bound || save.keybinds.lockOn === 'Mouse1') {
        cycleTargetLockOn();
      }
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    const mCode = `Mouse${e.button}`;
    keysHeld.delete(mCode);
    if (mCode === save.keybinds.jump && !uiBlocked && document.hasFocus()) {
      releaseChargedJump();
    }
    if (e.button === 0) {
      mouseLeftHeld = false;
      if (player.meleeCharging && phase === 'playing' && !player.photoMode && !uiBlocked) {
        const held = player.meleeChargeTime;
        player.meleeCharging = false;
        player.meleeChargeTime = 0;
        performMelee(held);
      } else {
        player.meleeCharging = false;
        player.meleeChargeTime = 0;
      }
    }
    if (e.button === 2) {
      mouseRightHeld = false;
      if (player.isSwinging) {
        player.isSwinging = false;
        // Release boost sling forward & upward!
        player.vy = Math.max(player.vy + 10, 14.5);
        player.vx *= 1.15;
        player.vz *= 1.15;
      }
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!document.hasFocus() || document.hidden || uiBlocked) return;
    if (phase !== 'playing' || player.photoMode) return;
    if (pointerLocked || mouseLeftHeld || mouseRightHeld) {
      camYaw -= e.movementX * 0.0028;
      const pitchBound = player.isFirstPerson ? 1.54 : 1.38;
      camPitch = THREE.MathUtils.clamp(camPitch + e.movementY * 0.0024, player.isFirstPerson ? -1.54 : -1.15, pitchBound);
    }
  };

  const onPointerLockChange = () => {
    pointerLocked = document.pointerLockElement === renderer.domElement;
  };

  const onCanvasClick = () => {
    if (phase === 'dying' && dyingElapsedSec >= 0.2) {
      skipDeathSequence();
      return;
    }
    if (!uiBlocked && phase === 'playing' && !player.photoMode && !pointerLocked) {
      renderer.domElement.requestPointerLock?.();
    }
  };

  const onContextMenu = (e: MouseEvent) => e.preventDefault();
  const onAuxClick = (e: MouseEvent) => {
    if (phase === 'playing' || e.button >= 3) e.preventDefault();
  };
  const onBlur = () => clearInputs();
  const onVisibility = () => {
    if (document.hidden) clearInputs();
  };
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (phase === 'playing') {
      e.preventDefault();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('touchstart', onTouchStartShield, { passive: true, capture: true });
  window.addEventListener('pointerdown', onUiPointerDownSound, { capture: true });
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('auxclick', onAuxClick);
  window.addEventListener('blur', onBlur);
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  renderer.domElement.addEventListener('click', onCanvasClick);

  const resizeObserver = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect;
    if (rect) rctx.resize(rect.width, rect.height);
  });
  resizeObserver.observe(container);

  // =========================================================================
  // 240Hz SUB-STEPPED PHYSICS & VILLAIN SUPERPOWER UPDATE
  // =========================================================================
  const stepSimulation = (dt: number) => {
    if (transitionVeil > 0) {
      transitionVeil = Math.max(0, transitionVeil - dt * 1.55);
    }
    if (bannerTimer > 0) {
      bannerTimer = Math.max(0, bannerTimer - dt);
      if (bannerTimer <= 0) bannerText = '';
    }
    if (damageFlash > 0) damageFlash = Math.max(0, damageFlash - dt * 2.5);
    if (parryFlash > 0) parryFlash = Math.max(0, parryFlash - dt * 2.8);
    if (gasEntryCooldown > 0) gasEntryCooldown = Math.max(0, gasEntryCooldown - dt);
    if (realityCooldown > 0) realityCooldown = Math.max(0, realityCooldown - dt);
    if (creationCooldown > 0) creationCooldown = Math.max(0, creationCooldown - dt);
    if (realityFlash > 0) realityFlash = Math.max(0, realityFlash - dt * 1.6);
    if (realityTearHold > 0) realityTearHold = Math.max(0, realityTearHold - dt);
    // Reality no longer draws a white tear/crack overlay: the shockwave, camera
    // trauma and banner carry the moment without a permanent middle-screen slab.
    universeTear = 0;
    if (player.comboTimer > 0) {
      player.comboTimer -= dt;
      if (player.comboTimer <= 0) player.combo = 0;
    }
    if (player.meleeTimer > 0) {
      player.meleeTimer = Math.max(0, player.meleeTimer - dt);
      if (player.meleeTimer <= 0) {
        player.meleeAction = 'none';
        player.dropkickActive = false;
      }
    }
    if (player.meleeComboWindow > 0) {
      player.meleeComboWindow = Math.max(0, player.meleeComboWindow - dt);
      if (player.meleeComboWindow <= 0) player.meleeCombo = 0;
    }
    if (player.meleeCharging && !player.drivingVehicle && !player.pilotingHeli) {
      player.meleeChargeTime += dt;
      if (player.meleeChargeTime >= 0.82) {
        const held = player.meleeChargeTime;
        player.meleeCharging = false;
        player.meleeChargeTime = 0;
        performMelee(held);
      }
    }
    if (player.parryTimer > 0) player.parryTimer = Math.max(0, player.parryTimer - dt);
    if (player.invulnTimer > 0) player.invulnTimer = Math.max(0, player.invulnTimer - dt);
    if (player.cdSuperLaser > 0) player.cdSuperLaser = Math.max(0, player.cdSuperLaser - dt);
    if (player.cdTendrils > 0) player.cdTendrils = Math.max(0, player.cdTendrils - dt);
    if (player.cdBioSlam > 0) player.cdBioSlam = Math.max(0, player.cdBioSlam - dt);
    if (player.cdDevastator > 0) player.cdDevastator = Math.max(0, player.cdDevastator - dt);
    if (player.cdDodge > 0) player.cdDodge = Math.max(0, player.cdDodge - dt);
    if (player.heliMissileCd > 0) player.heliMissileCd = Math.max(0, player.heliMissileCd - dt);
    if (player.heliBigMissileCd > 0) player.heliBigMissileCd = Math.max(0, player.heliBigMissileCd - dt);
    if (player.rollTimer > 0) player.rollTimer = Math.max(0, player.rollTimer - dt);
    if (player.landTimer > 0) player.landTimer = Math.max(0, player.landTimer - dt);
    if (player.carEjectTimer > 0) player.carEjectTimer = Math.max(0, player.carEjectTimer - dt);
    player.surge = Math.min(player.maxSurge, player.surge + dt * 4.5);

    // Calm out-of-combat heat cool-down so Wanted Stars decay gradually when laying low
    player.outOfCombatTimer += dt;
    if (player.outOfCombatTimer > 8.0 && player.chaosHeat > 0) {
      player.chaosHeat = Math.max(0, player.chaosHeat - dt * 1.65);
    }

    if (player.lockedHeli && (player.lockedHeli.destroyed || player.lockedHeli.hijacked)) {
      player.lockedHeli = null;
    }

    if (flightSmashFxCd > 0) flightSmashFxCd = Math.max(0, flightSmashFxCd - dt);
    updateHeliMissiles(dt);

    // One-shot edge-triggered actions (superpowers locked while driving or piloting!)
    const inAnyVehicle = Boolean(player.drivingVehicle || player.pilotingHeli);
    if (keysJustPressed.has(save.keybinds.flight) && !inAnyVehicle) {
      player.isFlying = !player.isFlying;
      player.isSwinging = false;
      player.isGliding = false;
      if (player.isFlying) {
        player.vy = Math.max(player.vy, 7);
        sound.playJump(true);
        setBanner('SUPERSONIC FLIGHT ENGAGED', 1.4);
      }
    }
    if (keysJustPressed.has(save.keybinds.tendrils) && !inAnyVehicle) triggerTendrilBlackhole();
    if (keysJustPressed.has(save.keybinds.bioSlam) && !inAnyVehicle) triggerBioSlam();
    if (keysJustPressed.has(save.keybinds.devastator) && !inAnyVehicle) triggerDevastator();
    if (keysJustPressed.has(save.keybinds.reality) && !inAnyVehicle) triggerReality();
    if (keysJustPressed.has(save.keybinds.formCycle) && !inAnyVehicle) cycleCelestialForm();
    if (keysJustPressed.has(save.keybinds.creation)) toggleCreationMenu();
    if (keysJustPressed.has(save.keybinds.telekinesis) && !inAnyVehicle) triggerTelekinesis();
    if (keysJustPressed.has(save.keybinds.dodge) && !inAnyVehicle && !player.isFlying) {
      triggerShadowWarpDodge();
    }
    const warpDodgeHeld =
      keysHeld.has(save.keybinds.dodge) && player.isFlying && !inAnyVehicle;
    debugWarpLastState = {
      heldKey: keysHeld.has(save.keybinds.dodge),
      flying: player.isFlying,
      inVehicle: inAnyVehicle,
      observedHeld: warpDodgeHeld,
    };
    if (warpDodgeHeld) {
      debugWarpHeldFrames++;
      if (!warpDodgeWasHeld) warpDodgeChargeStartMs = performance.now();
      warpDodgeHoldSec = Math.min(
        1,
        Math.max(0, (performance.now() - warpDodgeChargeStartMs) / 1600),
      );
      warpDodgeWasHeld = true;
    } else if (warpDodgeWasHeld) {
      if (warpDodgeHoldSec >= 0.12) {
        warpBoostPower = warpDodgeHoldSec;
        warpBoostMax = 1.1 + warpDodgeHoldSec * 2.7;
        warpBoostTimer = warpBoostMax;
        sound.playSonicBoom();
        setBanner(
          `WARP BOOST ${Math.round(35 + warpDodgeHoldSec * 665)}% · ${warpDodgeHoldSec >= 0.98 ? 'MAXIMUM WARP' : 'CHARGED'}`,
          1.6,
        );
      }
      warpDodgeHoldSec = 0;
      warpDodgeWasHeld = false;
    }
    if (warpBoostTimer > 0) {
      warpBoostTimer = Math.max(0, warpBoostTimer - dt);
    }
    if (keysJustPressed.has(save.keybinds.hijack)) triggerHijackOrConsume();
    if (keysJustPressed.has(save.keybinds.lockOn) && !save.keybinds.lockOn.startsWith('Mouse')) {
      // Mouse lock-on is already edge-triggered in onMouseDown. Letting the
      // same press through here toggled the lock twice (lock then instant
      // release), which is why middle-click looked broken.
      cycleTargetLockOn();
    }
    if (keysJustPressed.has(save.keybinds.cameraView)) {
      player.isFirstPerson = !player.isFirstPerson;
      setBanner(player.isFirstPerson ? '1ST PERSON OPTIC VIEW' : '3RD PERSON CINEMATIC VIEW', 1.4);
    }
    if (cosmicBlackout > 0) cosmicBlackout = Math.max(0, cosmicBlackout - dt * 0.22);
    if (keysJustPressed.has(save.keybinds.warp)) {
      api.warpToTargetStar();
    }
    if (keysJustPressed.has('KeyT')) {
      api.cycleWeather();
    }
    keysJustPressed.clear();

    // Hold Parry >= 0.24s (wall-clock) OR hold mobile HEAL = Kneel & Channel Healing Sanctuary (+22 HP/s, 2x incoming damage!)
    // Quick Tap Parry < 0.24s = Classic 0.42s Perfect Parry!
    const parryKeyHeld = keysHeld.has(save.keybinds.parry) || mobileHealHeld;
    if (parryKeyHeld && !player.drivingVehicle && !player.pilotingHeli) {
      if (!parryWasHeld) {
        parryHoldStartMs = performance.now();
        parryHoldSec = 0;
      } else {
        parryHoldSec = Math.max(parryHoldSec + dt, (performance.now() - parryHoldStartMs) * 0.001);
      }
      parryWasHeld = true;
      if (parryHoldSec >= 0.24 && player.grounded && !player.isFlying && !player.isSwinging) {
        isHealing = true;
        if (player.hp < player.maxHp) {
          player.hp = Math.min(player.maxHp, player.hp + 22 * dt);
        }
        healPulseAcc += dt;
        if (healPulseAcc >= 0.68) {
          healPulseAcc = 0;
          sound.playHealPulse();
          living.spawnBurst(player.x, player.y + 0.7, player.z, 8, 0x34d399, 0.9);
        }
      } else {
        isHealing = false;
      }
    } else {
      if (parryWasHeld && !mobileHealHeld && parryHoldSec > 0 && parryHoldSec < 0.24) {
        player.parryTimer = 0.42;
        sound.playParryClang();
      }
      parryHoldSec = 0;
      parryHoldStartMs = 0;
      parryWasHeld = false;
      isHealing = false;
      healPulseAcc = 0;
    }

    // Look-away auto-untarget: looking > 65 degrees away from locked target for 0.65s cleanly releases lock!
    const activeLockPos =
      combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0
        ? combat.lockedTarget
        : player.lockedHeli && !player.lockedHeli.destroyed && !player.lockedHeli.hijacked
          ? player.lockedHeli
          : null;
    if (activeLockPos) {
      const lookDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const ldx = activeLockPos.x - player.x;
      const ldy = activeLockPos.y + 1.0 - (player.y + 1.5);
      const ldz = activeLockPos.z - player.z;
      const lDist = Math.hypot(ldx, ldy, ldz) || 1;
      const lDot = (ldx * lookDir.x + ldy * lookDir.y + ldz * lookDir.z) / lDist;
      if (lDot < 0.42 || lDist > 290) {
        lockLookAwaySec += dt;
        if (lockLookAwaySec >= 0.65) {
          combat.clearLockOn();
          player.lockedHeli = null;
          lockLookAwaySec = 0;
          setBanner('LOCK-ON RELEASED', 1.0);
        }
      } else {
        lockLookAwaySec = 0;
      }
    } else {
      lockLookAwaySec = 0;
    }

    // Update Active Dark Cel Telekinesis Held Object & Thrown Skyscraper Slabs
    if (tkHold) {
      const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const targetPos = new THREE.Vector3(player.x, player.y + 1.8, player.z).addScaledVector(camDir, tkHold.holdDist);
      if (tkHold.kind === 'planet' && tkHold.body) {
        if (!inSpace || tkHold.body.shattered) {
          tkHold = null;
        } else {
          cosmic.telekinesisHoldBody(tkHold.body, targetPos, dt);
          tkHold.pos.copy(tkHold.body.pos);
          if (tkHold.body.kind === 'blackhole') {
            const held = tkHold.body;
            let nearest: CosmicBody | null = null;
            let nearestDist = Infinity;
            for (const b of cosmic.bodies) {
              if (b === held || b.shattered || b.kind !== 'blackhole') continue;
              const d = b.pos.distanceTo(held.pos);
              if (d < nearestDist) {
                nearestDist = d;
                nearest = b;
              }
            }
            if (
              nearest &&
              (canForgeWhiteHole(held.id, nearest.id, nearestDist, held.radius + nearest.radius) ||
                canForgeWhiteHole(nearest.id, held.id, nearestDist, held.radius + nearest.radius))
            ) {
              const midpoint = held.pos.clone().add(nearest.pos).multiplyScalar(0.5);
              held.shattered = true;
              held.group.visible = false;
              nearest.shattered = true;
              nearest.group.visible = false;
              cosmic.spawnWhiteHole(midpoint);
              sound.playExplosion();
              sound.playSonicBoom();
              trauma = 1;
              realityFlash = Math.max(realityFlash, 0.55);
              setBanner(
                'VIOLENT WHITE HOLE FORGED — WARP [X] INTO IT TO REACH THE EDGE OF THE UNIVERSE',
                5.2,
              );
              emitHud();
            }
          }
        }
      } else if (tkHold.kind === 'enemy' && tkHold.enemy) {
        if (tkHold.enemy.dead || tkHold.enemy.koTimer > 0) {
          tkHold = null;
        } else {
          const e = tkHold.enemy;
          const k = 1 - Math.exp(-10 * dt);
          e.x += (targetPos.x - e.x) * k;
          e.y += (Math.max(2.2, targetPos.y) - e.y) * k;
          e.z += (targetPos.z - e.z) * k;
          e.vx = 0;
          e.vy = 0;
          e.vz = 0;
          e.group.position.set(e.x, e.y, e.z);
          tkHold.pos.set(e.x, e.y + 1.2, e.z);
        }
      } else if (tkHold.kind === 'vehicle' && tkHold.vehicle) {
        if (tkHold.vehicle.destroyed || tkHold.vehicle.hijacked) {
          tkHold = null;
        } else {
          const v = tkHold.vehicle;
          const k = 1 - Math.exp(-10 * dt);
          v.x += (targetPos.x - v.x) * k;
          v.y += (Math.max(2.8, targetPos.y) - v.y) * k;
          v.z += (targetPos.z - v.z) * k;
          v.group.position.set(v.x, v.y, v.z);
          v.group.rotation.x += dt * 1.4;
          v.group.rotation.z += dt * 1.1;
          tkHold.pos.set(v.x, v.y + 1.0, v.z);
        }
      } else if (tkHold.kind === 'chunk' && tkHold.chunkMesh) {
        tkHold.chunkMesh.position.lerp(targetPos, 1 - Math.exp(-11 * dt));
        tkHold.chunkMesh.rotation.x += dt * 1.6;
        tkHold.chunkMesh.rotation.y += dt * 2.1;
        tkHold.pos.copy(tkHold.chunkMesh.position);
      }
    }

    for (let i = tkThrownChunks.length - 1; i >= 0; i--) {
      const c = tkThrownChunks[i];
      c.life -= dt;
      c.vy -= 22 * dt;
      const nx = c.mesh.position.x + c.vx * dt;
      const ny = c.mesh.position.y + c.vy * dt;
      const nz = c.mesh.position.z + c.vz * dt;
      const hitWall = grid.raycastSegment(c.mesh.position.x, c.mesh.position.y, c.mesh.position.z, nx, ny, nz, 1.4, 1.4, 1.4);
      c.mesh.position.set(nx, ny, nz);
      c.mesh.rotation.x += dt * 5;
      c.mesh.rotation.y += dt * 4;
      const surfC = getRoadSurface(nx, nz);
      const hitGround = ny <= (surfC.onLand ? surfC.y : OCEAN_SURFACE_Y) + 1.1;
      let hitEnemy = false;
      for (const e of combat.enemies) {
        if (e.dead || e.koTimer > 0) continue;
        if (Math.hypot(e.x - nx, e.y + 1 - ny, e.z - nz) < e.radius + 3.0) {
          hitEnemy = true;
          break;
        }
      }
      if (hitWall || hitGround || hitEnemy || c.life <= 0) {
        sound.playBuildingSmash();
        destructionFx.spawnExplosion(nx, Math.max(0.6, ny), nz, 2.2, 0xf43f5e);
        destructionFx.spawnDebrisBurst(nx, Math.max(0.8, ny), nz, 24, 0x94a3b8, 1.6);
        living.spawnShockwave(nx, Math.max(0.2, ny), nz, 18, 0xf43f5e);
        if (hitGround && surfC.onLand && !surfC.onBridge) {
          spawnGroundCrater(nx, surfC.y, nz, 4.4, 1.1);
        }
        if (hitWall?.box.buildingId) {
          handleBuildingDamage(hitWall.box.buildingId, 280, nx, nz, ny, 'TELEKINESIS SLAB COLLAPSED TOWER!');
        }
        for (const e of combat.enemies) {
          if (e.dead || e.koTimer > 0) continue;
          if (Math.hypot(e.x - nx, e.z - nz) < 14) {
            const res = combat.applyAttackToEnemy(e, withCheatDmg(160), 'thrown_car', nx, nz, save.upgrades);
            if (res.scoreGain > 0) addScore(res.scoreGain, 6);
            if (res.killed) markEnemyKilled();
          }
        }
        for (const v of living.vehicles) {
          if (v.hijacked || v.destroyed) continue;
          if (Math.hypot(v.x - nx, v.z - nz) < 12) {
            living.damageVehicle(v, 140, (v.x - nx) * 2.5, 12, (v.z - nz) * 2.5);
          }
        }
        scene.remove(c.mesh);
        tkThrownChunks.splice(i, 1);
      }
    }

    // Movement input axes relative to camera yaw
    let moveFwd = 0;
    let moveRight = 0;
    if (keysHeld.has(save.keybinds.forward) || keysHeld.has('ArrowUp')) moveFwd += 1;
    if (keysHeld.has(save.keybinds.backward) || keysHeld.has('ArrowDown')) moveFwd -= 1;
    if (keysHeld.has(save.keybinds.right) || keysHeld.has('ArrowRight')) moveRight += 1;
    if (keysHeld.has(save.keybinds.left) || keysHeld.has('ArrowLeft')) moveRight -= 1;
    if (Math.abs(mobileMoveX) > 0.05 || Math.abs(mobileMoveY) > 0.05) {
      moveRight = mobileMoveX;
      moveFwd = -mobileMoveY;
    }
    const moveLen = Math.hypot(moveFwd, moveRight);
    if (moveLen > 1) {
      moveFwd /= moveLen;
      moveRight /= moveLen;
    }

    // The celestial throne dissolve is a cinematic beat: freeze locomotion so
    // the seat cannot slide across the screen while Cel is standing up.
    const throneMovementLocked = villain.isThroneDismissing();
    if (throneMovementLocked) {
      moveFwd = 0;
      moveRight = 0;
    }
    const mobilePartialDeflection = mobileMoveMagnitude > 0.05 && mobileMoveMagnitude < 0.88;
    const sprinting =
      !throneMovementLocked &&
      (keysHeld.has(save.keybinds.sprint) ||
        keysHeld.has('ShiftRight') ||
        (mobileSprintHeld && !mobilePartialDeflection));
    const jumpHeld = !throneMovementLocked && keysHeld.has(save.keybinds.jump);
    const descendHeld = keysHeld.has('KeyC') || mobileSneakHeld;

    const camFwdX = -Math.sin(camYaw);
    const camFwdZ = -Math.cos(camYaw);
    const camRightX = Math.cos(camYaw);
    const camRightZ = -Math.sin(camYaw);

    const wishX = isHealing ? 0 : camFwdX * moveFwd + camRightX * moveRight;
    const wishZ = isHealing ? 0 : camFwdZ * moveFwd + camRightZ * moveRight;

    // -----------------------------------------------------------------------
    // A. DRIVING HIJACKED CAR (SLIDE COLLISION + WATER SINK + EXPLOSION EJECT!)
    //    OR PILOTING HELICOPTER (MISSILES + WATER SINK!)
    // -----------------------------------------------------------------------
    if (player.drivingVehicle) {
      const v = player.drivingVehicle;
      if (v.destroyed) {
        triggerCarExplosionEject(v);
      } else {
        const accel = sprinting ? 50 : 32;
        const maxSpd = sprinting ? 46 : 32;
        v.speed = THREE.MathUtils.clamp(v.speed + moveFwd * accel * dt, -14, maxSpd);
        if (Math.abs(moveFwd) < 0.05) v.speed *= Math.pow(0.18, dt);
        v.yaw -= moveRight * dt * (1.8 + Math.min(1, Math.abs(v.speed) * 0.06));
        const stepDx = Math.sin(v.yaw) * v.speed * dt;
        const stepDz = Math.cos(v.yaw) * v.speed * dt;

        // Swept solid collision + minimum-translation AABB depenetration so light wall bumps slide smoothly!
        const sweep = grid.sweepHero(v.x, v.y + 0.35, v.z, stepDx, 0, stepDz, 1.45, 1.65);
        v.x = sweep.posX;
        v.z = sweep.posZ;
        grid.queryAABB(v.x - 2.8, v.y, v.z - 2.8, v.x + 2.8, v.y + 2.3, v.z + 2.8, flightBoxQuery);
        const dep = resolveVehicleBoxDepenetration(
          v.x,
          v.z,
          stepDx,
          stepDz,
          v.y + 0.1,
          v.y + 1.9,
          1.45,
          flightBoxQuery,
        );
        if (dep.pushed) {
          v.x = dep.x;
          v.z = dep.z;
        }
        if (sweep.hit) {
          const impactSpd = Math.abs(v.speed);
          if (impactSpd > 9) {
            const crashDmg = Math.min(45, (impactSpd - 8) * 1.15);
            living.spawnBurst(v.x + Math.sin(v.yaw) * 2.1, v.y + 0.9, v.z + Math.cos(v.yaw) * 2.1, 14, 0xfbbf24, 1.15);
            destructionFx.spawnDebrisBurst(v.x, v.y + 0.9, v.z, 8, 0x94a3b8, 0.9);
            trauma = Math.min(0.85, trauma + Math.min(0.55, impactSpd * 0.015));
            sound.playExplosion();
            if (sweep.box?.buildingId && impactSpd > 16) {
              handleBuildingDamage(sweep.box.buildingId, impactSpd * 2.2, v.x, v.z, v.y + 1.4);
            }
            const boom = living.damageVehicle(v, crashDmg, 0, 0, 0);
            if (boom) {
              triggerCarExplosionEject(v);
            } else {
              v.speed *= 0.42;
            }
          } else {
            v.speed *= 0.58;
          }
        }

        if (player.drivingVehicle) {
          // Satisfying vehicle-to-vehicle crashes!
          for (const other of living.vehicles) {
            if (other === v || other.destroyed || other.hijacked) continue;
            const dxO = other.x - v.x;
            const dzO = other.z - v.z;
            const dO = Math.hypot(dxO, dzO);
            if (dO < 3.45 && dO > 0.01) {
              const nx = dxO / dO;
              const nz = dzO / dO;
              const push = (3.45 - dO) * 0.65;
              v.x -= nx * push;
              v.z -= nz * push;
              const impactSpd = Math.abs(v.speed);
              if (impactSpd > 7) {
                const otherBoom = living.damageVehicle(
                  other,
                  impactSpd * 2.4,
                  nx * Math.min(30, impactSpd * 0.95),
                  Math.min(12, impactSpd * 0.25),
                  nz * Math.min(30, impactSpd * 0.95),
                );
                living.spawnBurst((v.x + other.x) * 0.5, v.y + 1.0, (v.z + other.z) * 0.5, 16, 0xfbbf24, 1.2);
                trauma = Math.min(0.75, trauma + 0.28);
                sound.playExplosion();
                addScore(otherBoom ? 360 : 120, otherBoom ? 7 : 3);
                if (otherBoom) {
                  destructionFx.spawnExplosion(other.x, other.y + 0.9, other.z, 1.75);
                }
                v.speed *= 0.52;
                const selfBoom = living.damageVehicle(v, Math.min(24, impactSpd * 0.45), 0, 0, 0);
                if (selfBoom) {
                  triggerCarExplosionEject(v);
                  break;
                }
              }
            }
          }
        }

        if (player.drivingVehicle) {
          // Smash props & ram enemies while driving!
          const spdAbs = Math.abs(v.speed);
          if (spdAbs > 6) {
            for (const p of city.destructibles) {
              if (p.destroyed) continue;
              if (Math.hypot(p.x - v.x, p.z - v.z) < 2.9 && Math.abs(p.y - v.y) < 3.0) {
                damageDestructibleProp(p, spdAbs * 3.5);
              }
            }
            for (const e of combat.enemies) {
              if (e.dead || e.koTimer > 0) continue;
              if (Math.hypot(e.x - v.x, e.z - v.z) < e.radius + 2.4 && Math.abs(e.y - v.y) < 3.2) {
                const res = combat.applyAttackToEnemy(e, spdAbs * 2.4, 'thrown_car', v.x, v.z, save.upgrades);
                e.vx += Math.sin(v.yaw) * Math.min(26, spdAbs);
                e.vy = Math.max(e.vy, 9);
                e.vz += Math.cos(v.yaw) * Math.min(26, spdAbs);
                if (res.scoreGain > 0) addScore(res.scoreGain, 3);
                if (res.killed) markEnemyKilled();
                v.speed *= 0.84;
              }
            }
          }

          const surf = getRoadSurface(v.x, v.z);
          const waterSink = stepVehicleOverWater({
            y: surf.onLand ? surf.y : Math.min(v.y, OCEAN_SURFACE_Y + 0.2),
            vy: 0,
            speed: v.speed,
            isOnLand: surf.onLand,
            oceanY: OCEAN_SURFACE_Y,
            dt,
            isHeli: false,
            submerged: v.submerged,
          });
          v.y = surf.onLand ? surf.y : waterSink.y;
          v.speed = waterSink.speed;
          v.submerged = waterSink.submerged;
          if (v.submerged) v.fireGroup.visible = false;
          v.group.position.set(v.x, v.y, v.z);
          v.group.rotation.order = 'YXZ';
          v.group.rotation.y = v.yaw;
          v.group.rotation.x = surf.onLand
            ? surf.pitchX * Math.cos(v.yaw) - surf.pitchZ * Math.sin(v.yaw)
            : waterSink.pitchRad;
          for (const w of v.wheels) w.rotation.x += v.speed * dt * 2.5;

          if (waterSink.shouldEject) {
            v.hijacked = false;
            player.drivingVehicle = null;
            player.x = v.x;
            player.y = Math.max(OCEAN_SURFACE_Y + 0.9, v.y + 2.1);
            player.z = v.z;
            player.prevX = player.x;
            player.prevY = player.y;
            player.prevZ = player.z;
            player.vx = Math.sin(v.yaw) * 6;
            player.vy = 10.5;
            player.vz = Math.cos(v.yaw) * 6;
            player.isFlying = true;
            player.grounded = false;
            player.invulnTimer = 1.1;
            sound.playJump(true);
            setBanner('VEHICLE SANK IN OCEAN — FLEW CLEAR!', 2.2);
          } else {
            player.x = v.x;
            player.y = v.y + 1.2;
            player.z = v.z;
            player.vx = Math.sin(v.yaw) * v.speed;
            player.vy = 0;
            player.vz = Math.cos(v.yaw) * v.speed;
            player.yaw = v.yaw;
            player.animState = 'driving';
          }
        }
      }
    } else if (player.pilotingHeli) {
      const h = player.pilotingHeli;
      if (h.destroyed) {
        exitVehicleIfAny();
        player.vy = 12;
        player.isFlying = true;
      } else {
        const spd = sprinting ? 46 : 30;
        h.vx += (wishX * spd - h.vx) * Math.min(1, dt * 3.5);
        h.vz += (wishZ * spd - h.vz) * Math.min(1, dt * 3.5);
        const altCmd = (jumpHeld ? 1 : 0) - (descendHeld ? 1 : 0);
        h.vy += (altCmd * 24 - h.vy) * Math.min(1, dt * 4);

        const hSweep = grid.sweepHero(h.x, h.y - 1.0, h.z, h.vx * dt, h.vy * dt, h.vz * dt, 2.2, 2.2);
        const surfH = getRoadSurface(hSweep.posX, hSweep.posZ);
        const minHeliY = surfH.onLand ? Math.max(2.0, surfH.y + 1.1) : OCEAN_SURFACE_Y - 10.5;
        h.x = hSweep.posX;
        h.y = Math.max(minHeliY, Math.min(260, hSweep.posY + 1.0));
        h.z = hSweep.posZ;
        if (hSweep.hit) {
          const hSpd = Math.hypot(h.vx, h.vz);
          if (hSpd > 8) {
            living.spawnBurst(h.x, h.y, h.z, 12, 0xfbbf24, 1.1);
            trauma = Math.min(0.75, trauma + 0.3);
            const downed = living.damageHelicopter(h, Math.min(40, hSpd * 0.85));
            if (downed) {
              destructionFx.spawnExplosion(h.x, h.y, h.z, 2.4, 0xff3b5c);
              exitVehicleIfAny();
              player.invulnTimer = 1.5;
              setBanner('HELICOPTER CRASHED — EJECTED INTO FLIGHT!', 2.2);
            } else {
              h.vx *= -0.45;
              h.vz *= -0.45;
            }
          }
        }

        if (player.pilotingHeli) {
          const hSink = stepVehicleOverWater({
            y: h.y,
            vy: h.vy,
            speed: Math.hypot(h.vx, h.vz),
            isOnLand: surfH.onLand,
            oceanY: OCEAN_SURFACE_Y,
            dt,
            isHeli: true,
            submerged: h.submerged,
          });
          if (hSink.inWater) {
            h.y = hSink.y;
            h.vy = hSink.vy;
            h.submerged = hSink.submerged;
            h.vx *= 0.88;
            h.vz *= 0.88;
          }
          if (hSink.shouldEject) {
            h.hijacked = false;
            player.pilotingHeli = null;
            player.x = h.x;
            player.y = Math.max(OCEAN_SURFACE_Y + 1.1, h.y + 2.2);
            player.z = h.z;
            player.prevX = player.x;
            player.prevY = player.y;
            player.prevZ = player.z;
            player.vx = h.vx * 0.3;
            player.vy = 11.5;
            player.vz = h.vz * 0.3;
            player.isFlying = true;
            player.grounded = false;
            player.invulnTimer = 1.2;
            sound.playJump(true);
            setBanner('HELICOPTER SANK IN OCEAN — FLEW CLEAR!', 2.2);
          } else {
            // Hold LMB for rapid rocket barrage; RMB fires BIG Tactical Missile (keep E free for Vehicle Look Right!)
            if (mouseLeftHeld && player.heliMissileCd <= 0) {
              fireHeliMissile(false);
            }
            if (mouseRightHeld && player.heliBigMissileCd <= 0) {
              fireHeliMissile(true);
            }

            if (Math.hypot(h.vx, h.vz) > 2) h.yaw = Math.atan2(h.vx, h.vz);
            h.group.position.set(h.x, h.y, h.z);
            h.group.rotation.set(
              hSink.inWater ? hSink.pitchRad : Math.min(0.28, Math.hypot(h.vx, h.vz) * 0.008),
              h.yaw,
              -moveRight * 0.25,
            );

            player.x = h.x;
            player.y = h.y;
            player.z = h.z;
            player.vx = h.vx;
            player.vy = h.vy;
            player.vz = h.vz;
            player.yaw = h.yaw;
            player.animState = 'driving';
          }
        }
      }
    } else {
      // ---------------------------------------------------------------------
      // B. FIXED 60Hz RAPIER3D RUST/WASM CHARACTER CONTROLLER PHYSICS!
      //    Zero rooftop jitter, automatic curb stepping, wall sliding,
      //    Prototype 2 hold-to-charge jump & real skyscraper pendulum swinging!
      // ---------------------------------------------------------------------
      const flightBonus = 1 + save.upgrades.flightThrust * 0.2;
      physicsAccum = Math.min(0.1, physicsAccum + dt);

      while (physicsAccum >= FIXED_DT) {
        physicsAccum -= FIXED_DT;
        const subDt = FIXED_DT;
        player.prevX = player.x;
        player.prevY = player.y;
        player.prevZ = player.z;

        // Active Prototype 2 Homing Launch Kick guidance & detonation!
        if (player.launchKickTimer > 0) {
          player.launchKickTimer = Math.max(0, player.launchKickTimer - subDt);
          if (player.launchKickEnemy && !player.launchKickEnemy.dead && player.launchKickEnemy.koTimer <= 0) {
            player.launchKickTarget?.set(
              player.launchKickEnemy.x,
              player.launchKickEnemy.y + player.launchKickEnemy.height * 0.55,
              player.launchKickEnemy.z,
            );
          } else if (player.launchKickVehicle && !player.launchKickVehicle.destroyed) {
            player.launchKickTarget?.set(
              player.launchKickVehicle.x,
              player.launchKickVehicle.y + 1.0,
              player.launchKickVehicle.z,
            );
          }
          if (player.launchKickTarget) {
            const dx = player.launchKickTarget.x - player.x;
            const dy = player.launchKickTarget.y - (player.y + 1.0);
            const dz = player.launchKickTarget.z - player.z;
            const dist = Math.hypot(dx, dy, dz) || 1;
            const spd = Math.max(48, Math.hypot(player.vx, player.vy, player.vz));
            player.vx = (dx / dist) * spd;
            player.vy = (dy / dist) * spd;
            player.vz = (dz / dist) * spd;
            player.yaw = Math.atan2(dx, dz);
            if (dist < 3.6 || player.launchKickTimer <= 0) {
              triggerMeleeImpactBurst(player.x, player.y + 0.6, player.z, 7.2, player.launchKickDamage, 'launch_kick');
              player.launchKickTimer = 0;
              player.launchKickTarget = null;
              player.launchKickEnemy = null;
              player.launchKickVehicle = null;
              player.vx *= 0.28;
              player.vy = Math.max(4, player.vy * 0.2);
              player.vz *= 0.28;
            }
          }
        } else if (player.isFlying) {
          // Progressive accelerating flight + Space sprint velocity ramp!
          const cosmicSpace = inSpace && !planetaryWorld.isActive();
          const activelyFlying = moveLen > 0.08 || jumpHeld || descendHeld;
          if (activelyFlying) {
            flightHoldSec = Math.min(22, flightHoldSec + subDt);
          } else {
            flightHoldSec = Math.max(0, flightHoldSec - subDt * 2.5);
          }
          if (activelyFlying && sprinting) {
            sprintHoldSec = Math.min(26, sprintHoldSec + subDt);
          } else {
            sprintHoldSec = Math.max(0, sprintHoldSec - subDt * 4.0);
          }
          const progFlight = computeProgressiveFlightSpeed({
            holdSec: flightHoldSec,
            sprintHoldSec,
            sprinting,
            isDarkCel: darkCelActive,
            isShadowCel: shadowCelActive,
            isCelestial: celestialForm === 'celestial',
            inSpace: cosmicSpace,
            thrustLevel: save.upgrades.flightThrust,
            superSpeedCheat: cheats.superSpeed,
          });
          // CTRL charge releases a decaying warp-speed burst.
          const warpBoostRatio =
            warpBoostTimer > 0 ? warpBoostTimer / Math.max(0.001, warpBoostMax) : 0;
          const warpBoostMul =
            warpBoostRatio > 0 ? 1 + warpBoostPower * 16 * warpBoostRatio * warpBoostRatio : 1;
          // Slight atmospheric speed nerf on Earth so Space hyper-sprint feels dramatically faster
          const flySpeed =
            progFlight.speed *
            (!cosmicSpace && !cheats.superSpeed ? 0.86 : 1.0) *
            warpBoostMul *
            (cosmicAscended && cosmicSpace ? 18 : 1);
          flightAccelTier = progFlight.tier;
          const camDir3 = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
          const tvx = (camDir3.x * moveFwd + camRightX * moveRight) * flySpeed;
          let tvy = camDir3.y * moveFwd * flySpeed;
          const tvz = (camDir3.z * moveFwd + camRightZ * moveRight) * flySpeed;
          const vertThrust =
            (cosmicSpace ? (darkCelActive ? 140 : shadowCelActive ? 104 : 80) : darkCelActive ? 48 : shadowCelActive ? 38 : 30) *
            flightBonus;
          if (jumpHeld) tvy += vertThrust;
          if (descendHeld) tvy -= vertThrust * 0.9;

          const accel = 1 - Math.exp(-(cosmicSpace ? 5.2 : 7.5) * subDt);
          player.vx += (tvx - player.vx) * accel;
          player.vy += (tvy - player.vy) * accel;
          player.vz += (tvz - player.vz) * accel;
          player.grounded = false;
        } else if (inSpace && !planetaryWorld.isActive()) {
          // Pure 0-Gravity Space Float with sustained Sprint hyper-thrust even when Flight is toggled off
          if ((moveLen > 0.08 || jumpHeld || descendHeld) && sprinting) {
            sprintHoldSec = Math.min(24, sprintHoldSec + subDt);
          } else {
            sprintHoldSec = Math.max(0, sprintHoldSec - subDt * 4.0);
          }
          const sprintRamp = sprinting ? 1 + Math.min(5.0, sprintHoldSec * 0.72) : 1.0;
          const rcsSpd = (sprinting ? 84 : 34) * sprintRamp;
          const camDir3 = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
          player.vx += (camDir3.x * moveFwd + camRightX * moveRight) * rcsSpd * subDt;
          player.vy += camDir3.y * moveFwd * rcsSpd * subDt;
          player.vz += (camDir3.z * moveFwd + camRightZ * moveRight) * rcsSpd * subDt;
          if (jumpHeld) player.vy += 28 * sprintRamp * subDt;
          if (descendHeld) player.vy -= 28 * sprintRamp * subDt;
          const spaceDamp = Math.exp(-0.55 * subDt);
          player.vx *= spaceDamp;
          player.vy *= spaceDamp;
          player.vz *= spaceDamp;
          player.grounded = false;
          player.isGliding = false;
          player.fallDuration = 0;
          player.peakFallSpeed = 0;
        } else if (player.isSwinging) {
          // Zero-Stutter Velocity-Projected Spider-Man Pendulum Constraint!
          // Never hard-teleports against Rapier; keeps silky tangential momentum across all speeds.
          player.vy -= 24.5 * subDt;
          const pumpBoost = player.vy < 4 ? 32 : 22;
          player.vx += (wishX * pumpBoost + camFwdX * 10.5) * subDt;
          player.vz += (wishZ * pumpBoost + camFwdZ * 10.5) * subDt;

          const rx = player.x - player.webAnchor.x;
          const ry = player.y - player.webAnchor.y;
          const rz = player.z - player.webAnchor.z;
          const dist = Math.hypot(rx, ry, rz) || 1;
          if (dist > player.webLength) {
            const nx = rx / dist;
            const ny = ry / dist;
            const nz = rz / dist;
            // Remove outward radial velocity cleanly so velocity stays purely tangential
            const radVel = player.vx * nx + player.vy * ny + player.vz * nz;
            if (radVel > 0) {
              player.vx -= nx * radVel;
              player.vy -= ny * radVel;
              player.vz -= nz * radVel;
            }
            // Smooth spring-damper tension pulls back onto arc length without positional snapping jitter
            const excess = dist - player.webLength;
            const springVel = Math.min(24, excess * 12.5);
            player.vx -= nx * springVel * subDt * 18;
            player.vy -= ny * springVel * subDt * 18;
            player.vz -= nz * springVel * subDt * 18;
          }

          // Smooth aerodynamic speed cap (74 m/s) so supersonic swinging stays rock-steady
          const swingSpd = Math.hypot(player.vx, player.vy, player.vz);
          if (swingSpd > 74) {
            const sScale = 74 / swingSpd;
            player.vx *= sScale;
            player.vy *= sScale;
            player.vz *= sScale;
          }

          // Auto-release smoothly into an upward sling if Cel vaults high above the anchor
          if (player.y > player.webAnchor.y + 4.5 && player.vy > 4) {
            player.isSwinging = false;
            player.vy = Math.max(player.vy, 14);
          } else {
            // Smooth street-skim lift while swinging low
            const surfLow = getActiveEarthFloor(player.x, player.z);
            if (player.y < surfLow.y + 1.6 && player.vy < 0) {
              player.vy = Math.max(player.vy, 3.2);
            }
          }
        } else {
          const pSpec = planetaryWorld.isActive() ? planetaryWorld.getSpec() : null;
          const localGravMult = pSpec ? pSpec.gravityFactor : 1.0;
          if (player.grounded) {
            player.coyoteTimer = 0.12;
            player.airDashLeft = 2;
            player.isGliding = false;
            player.isWallRunning = false;

            // Prototype 2: Hold Space to crouch-charge while still able to sprint/move!
            if (jumpHeld) {
              player.chargeTime = Math.min(0.85, player.chargeTime + subDt);
            } else {
              player.chargeTime = 0;
            }

            const chargingSlow = player.chargeTime > 0.14 ? 0.82 : 1.0;
            const groundMax = (sprinting ? 17.5 : 8.5) * chargingSlow;
            const targetVx = wishX * groundMax;
            const targetVz = wishZ * groundMax;
            const grip = moveLen > 0.05 ? 14 : 12;
            const blend = 1 - Math.exp(-grip * subDt);
            player.vx += (targetVx - player.vx) * blend;
            player.vz += (targetVz - player.vz) * blend;
            // Gentle downward grounding stick so Rapier snapToGround stays rock-steady
            player.vy = -2.2 * Math.max(0.25, localGravMult);
          } else {
            player.coyoteTimer = Math.max(0, player.coyoteTimer - subDt);
            player.chargeTime = 0;

            // Web Wings Gliding when holding Shift in mid-air while descending
            player.isGliding = sprinting && player.vy < 1 && !player.isWallRunning;
            const grav = (player.isGliding ? 6.5 : player.isWallRunning ? 2.5 : 27.5) * localGravMult;
            player.vy -= grav * subDt;
            if (player.isGliding) {
              player.vy = Math.max(player.vy, -7.5 * Math.max(0.35, localGravMult));
              player.vx += wishX * 28 * subDt;
              player.vz += wishZ * 28 * subDt;
            } else {
              player.vx += wishX * 15 * subDt;
              player.vz += wishZ * 15 * subDt;
            }
            const spdSq = player.vx * player.vx + player.vz * player.vz;
            if (spdSq > 2500) {
              const drag = 1 - 0.00025 * spdSq * subDt;
              player.vx *= drag;
              player.vz *= drag;
            }
          }
        }

        // Skyline Wind Tunnel Turbo Boost
        if (!inSpace && earthMode === 'horizon_city') {
          for (const wt of city.windTunnels) {
            const px = player.x - wt.start.x;
            const py = player.y - wt.start.y;
            const pz = player.z - wt.start.z;
            const along = px * wt.dir.x + py * wt.dir.y + pz * wt.dir.z;
            if (along >= 0 && along <= wt.length) {
              const perpSq =
                (px - wt.dir.x * along) ** 2 +
                (py - wt.dir.y * along) ** 2 +
                (pz - wt.dir.z * along) ** 2;
              if (perpSq < wt.radius * wt.radius) {
                player.vx += wt.dir.x * 95 * subDt;
                player.vy += wt.dir.y * 95 * subDt;
                player.vz += wt.dir.z * 95 * subDt;
              }
            }
          }
        }

        // Track free-fall duration & peak vertical speed for fall-scaled impact explosions & craters
        if (
          !player.grounded &&
          !player.isFlying &&
          !player.isGliding &&
          !player.isSwinging &&
          !player.isWallRunning &&
          !(inSpace && !planetaryWorld.isActive()) &&
          player.vy < -2
        ) {
          player.fallDuration += subDt;
          player.peakFallSpeed = Math.max(player.peakFallSpeed, -player.vy);
        } else if (player.isFlying || player.isGliding || player.isSwinging || player.isWallRunning || (inSpace && !planetaryWorld.isActive())) {
          player.fallDuration = 0;
          player.peakFallSpeed = 0;
        }

        // Pre-collision Swing/Flight/Sprint Window-Breach Check:
        // Shatters breakable glass BEFORE Rapier stops Cel so you can swing straight through any window into the interior!
        const preSpeed = Math.hypot(player.vx, player.vy, player.vz);
        if (!inSpace && earthMode === 'horizon_city' && (player.isSwinging || preSpeed > 8.5 || player.meleeTimer > 0)) {
          const predX = player.x + player.vx * subDt * 2.2;
          const predY = player.y + 1.05 + player.vy * subDt * 1.4;
          const predZ = player.z + player.vz * subDt * 2.2;
          const reachXZ = player.isSwinging ? 3.8 : 2.9;
          const reachY = player.isSwinging ? 3.1 : 2.4;
          for (let gi = 0; gi < city.destructibles.length; gi++) {
            const gp = city.destructibles[gi];
            if (gp.destroyed || gp.kind !== 'glass') continue;
            if (
              (Math.abs(gp.x - predX) < reachXZ &&
                Math.abs(gp.z - predZ) < reachXZ &&
                Math.abs(gp.y - predY) < reachY) ||
              (Math.abs(gp.x - player.x) < 2.6 &&
                Math.abs(gp.z - player.z) < 2.6 &&
                Math.abs(gp.y - (player.y + 1.0)) < 2.4)
            ) {
              damageDestructibleProp(gp, 999);
              if (player.isSwinging) {
                player.isSwinging = false;
                player.rollTimer = 0.42;
                setBanner('WINDOW BREACHED!', 1.15);
              }
            }
          }
        }

        // Combo-4 Leap Two-Fist Meteor Slam downward crash acceleration
        if (player.meleeSlamPending && player.meleeTimer <= 0.32) {
          player.vy = Math.min(player.vy, -28);
        }

        // SPACE MODE PHYSICS: 0-G Free Flight, Star/Black-Hole Thermal & Tidal Hazards, Planetary Landing & Earth Re-Entry!
        if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive) {
          spaceReentryCooldown = Math.max(0, spaceReentryCooldown - subDt);
          if (spaceReentryCooldown <= 0) {
            reentryBlockedBodyId = null;
          }

          const grav = cosmic.sampleGravityAndCollision(player.x, player.y, player.z);
          nearestPlanetId = grav.nearestBody ? grav.nearestBody.id : null;
          nearestPlanetName = grav.nearestBody ? grav.nearestBody.name : null;
          nearestPlanetKind = grav.nearestBody ? (grav.nearestBody.categoryTag ?? grav.nearestBody.kind) : 'space';
          nearestPlanetIntegrity = grav.nearestBody ? Math.round(grav.nearestBody.integrity) : 100;
          nearestPlanetSliced = grav.nearestBody ? grav.nearestBody.sliced : false;

          const cosmicDrain = computeCosmicHazardDrainPerSec({
            isInsideSun: grav.insideSun,
            isInsideBlackHole: grav.insideBlackHole,
            isDarkCel: darkCelActive,
            isCelestial: celestialForm === 'celestial',
            isShadowCel: shadowCelActive,
            godMode: cheats.godMode,
          });
          spaceHazardKind = grav.insideBlackHole
            ? 'blackhole'
            : grav.insideSun
              ? 'sun'
              : cosmicDrain > 0
                ? 'vacuum'
                : 'none';
          spaceHazardRate = cosmicDrain;
          if (cosmicDrain > 0) {
            player.hp = Math.max(0, player.hp - cosmicDrain * subDt);
            if (grav.insideSun || grav.insideBlackHole) {
              damageFlash = Math.max(damageFlash, darkCelActive ? 0.16 : shadowCelActive ? 0.26 : 0.42);
            }
            if (player.hp <= 0) {
              enterDyingPhase();
              break;
            }
          }

          // Relativistic gravity pulls toward massive bodies, while active outward flight thrusters can always escape!
          let gWeight = player.isFlying ? 0.55 : 1.0;
          if (player.isFlying && grav.nearestBody) {
            const awayDot =
              player.vx * grav.surfaceNormal.x +
              player.vy * grav.surfaceNormal.y +
              player.vz * grav.surfaceNormal.z;
            if (awayDot > 15 || sprinting) {
              gWeight = sprinting ? 0.2 : 0.35;
            }
          }
          player.vx += grav.gx * gWeight * subDt;
          player.vy += grav.gy * gWeight * subDt;
          player.vz += grav.gz * gWeight * subDt;

          // Gas giants are enterable exactly like solid worlds: crossing the outer
          // radius opens the immersive planetary window instead of a floating
          // cloud-deck hack. There is no ground — only a bottomless descent
          // toward the blinding plasma core (handled by planetaryWorld).
          if (grav.nearestBody && grav.nearestBody.kind === 'gas') {
            const gas = grav.nearestBody;
            const gdx = player.x - gas.pos.x;
            const gdy = player.y - gas.pos.y;
            const gdz = player.z - gas.pos.z;
            const gDist = Math.hypot(gdx, gdy, gdz) || 1;
            if (gDist > gas.radius * 1.62) {
              gasInteriorBodyId = null;
            } else if (
              gDist < gas.radius * 0.99 &&
              gasInteriorBodyId !== gas.id &&
              gasEntryCooldown <= 0 &&
              !gas.sliced &&
              !gas.shattered
            ) {
              gasInteriorBodyId = gas.id;
              gasEntryCooldown = 8.0;
              sound.playExplosion();
              enterLandedPlanet(gas, grav.surfaceNormal);
              break;
            }
          } else if (gasInteriorBodyId) {
            gasInteriorBodyId = null;
          }

          if (!player.isFlying && grav.onSurface && grav.nearestBody && grav.nearestBody.kind !== 'star') {
            const surfN = grav.surfaceNormal;
            const targetR = grav.nearestBody.radius + 0.9;
            player.x = grav.nearestBody.pos.x + surfN.x * targetR;
            player.y = grav.nearestBody.pos.y + surfN.y * targetR;
            player.z = grav.nearestBody.pos.z + surfN.z * targetR;
            const vn = player.vx * surfN.x + player.vy * surfN.y + player.vz * surfN.z;
            if (vn < 0) {
              player.vx -= surfN.x * vn;
              player.vy -= surfN.y * vn;
              player.vz -= surfN.z * vn;
            }
            if (jumpHeld) {
              player.vx += surfN.x * 28;
              player.vy += surfN.y * 28;
              player.vz += surfN.z * 28;
            }
          } else if (
            grav.nearestBody &&
            grav.surfaceAltitude < 0.8 &&
            !grav.nearestBody.sliced &&
            grav.nearestBody.kind !== 'blackhole' &&
            grav.nearestBody.kind !== 'star' &&
            grav.nearestBody.kind !== 'gas' &&
            (!grav.nearestBody.canLand ||
              (spaceReentryCooldown > 0 && (!reentryBlockedBodyId || grav.nearestBody.id === reentryBlockedBodyId)))
          ) {
            const surfN = grav.surfaceNormal;
            const targetR = grav.nearestBody.radius + 1.4;
            player.x = grav.nearestBody.pos.x + surfN.x * targetR;
            player.y = grav.nearestBody.pos.y + surfN.y * targetR;
            player.z = grav.nearestBody.pos.z + surfN.z * targetR;
          } else if (grav.nearestBody && grav.nearestBody.kind === 'star') {
            const distToStar = grav.surfaceAltitude + grav.nearestBody.radius;
            const coreMinR = grav.nearestBody.radius * 0.16;
            if (distToStar < coreMinR) {
              const surfN = grav.surfaceNormal;
              player.x = grav.nearestBody.pos.x + surfN.x * coreMinR;
              player.y = grav.nearestBody.pos.y + surfN.y * coreMinR;
              player.z = grav.nearestBody.pos.z + surfN.z * coreMinR;
            }
          }
          player.grounded = false;

          player.x += player.vx * subDt;
          player.y += player.vy * subDt;
          player.z += player.vz * subDt;

          if (grav.insideSun) {
            trauma = Math.min(0.65, trauma + 0.12 * subDt * 6);
            setBanner(
              `${grav.nearestStarName || 'STAR'} SOLAR CORE (${formPowersActive() ? '-0.1' : '-3.0'} HP/S)!`,
              1.6,
            );
          }

          const earthLocked = spaceReentryCooldown > 0 && (reentryBlockedBodyId === null || reentryBlockedBodyId === 'earth');
          const singLocked =
            spaceReentryCooldown > 0 && (reentryBlockedBodyId === null || reentryBlockedBodyId === 'singularity');
          const candidateLocked =
            spaceReentryCooldown > 0 &&
            grav.landingCandidate !== null &&
            (reentryBlockedBodyId === null || grav.landingCandidate.id === reentryBlockedBodyId);

          if (!singLocked && grav.enteredSingularityHorizon) {
            enterSingularityBossFight();
            break;
          } else if (grav.pulledIntoBlackHole && grav.nearestBody) {
            // Soft inner core clamp inside black hole horizon; tidal/radiation drain governed by computeCosmicHazardDrainPerSec
            const b = grav.nearestBody;
            const surfN = grav.surfaceNormal;
            const minR = b.radius * 0.35;
            const distFromCore = grav.surfaceAltitude + b.radius;
            if (distFromCore < minR) {
              player.x = b.pos.x + surfN.x * minR;
              player.y = b.pos.y + surfN.y * minR;
              player.z = b.pos.z + surfN.z * minR;
              const vn = player.vx * surfN.x + player.vy * surfN.y + player.vz * surfN.z;
              if (vn < 0) {
                player.vx -= surfN.x * vn;
                player.vy -= surfN.y * vn;
                player.vz -= surfN.z * vn;
              }
            }
            trauma = Math.min(0.85, trauma + 0.25 * subDt * 6);
            setBanner(
              `${grav.nearestBlackHoleName || 'BLACK HOLE'} EVENT HORIZON (${formPowersActive() ? '-0.1' : '-3.0'} HP/S) — BOOST TO ESCAPE!`,
              1.8,
            );
          } else if (!earthLocked && grav.enteredEarthAtmosphere) {
            earthEntryChoiceOpen = true;
            clearInputs();
            document.exitPointerLock?.();
            emitHud();
            break;
          } else if (!candidateLocked && grav.landingCandidate) {
            enterLandedPlanet(grav.landingCandidate, grav.surfaceNormal);
            break;
          }
          continue;
        }

        // SINGULARITY EVENT HORIZON ARENA PHYSICS
        if (inSpace && combat.singularityArenaActive) {
          player.x += player.vx * subDt;
          player.z += player.vz * subDt;
          const rArena = Math.hypot(player.x, player.z);
          if (rArena > 102) {
            player.x *= 102 / rArena;
            player.z *= 102 / rArena;
          }
          player.y += player.vy * subDt;
          const arenaFloor = 120000;
          if (player.y <= arenaFloor + 0.04 && player.vy <= 0.1) {
            player.y = arenaFloor;
            player.vy = 0;
            player.grounded = true;
            if (player.isFlying && !jumpHeld && moveFwd <= 0) {
              player.isFlying = false;
            }
          } else {
            player.grounded = false;
          }
          continue;
        }

        // LANDED ALIEN PLANET SURFACE PHYSICS (Infinite Ridged Mountains, Craters & Diamond Rain!)
        if (inSpace && planetaryWorld.isActive()) {
          const planetSpec = planetaryWorld.getSpec();
          if (planetSpec && planetSpec.mode === 'gas') {
            // NO GROUND INSIDE A GAS GIANT: float only. Supersonic wind layers
            // shove Cel sideways while the soft plasma-core boundary pushes her
            // back up with a little camera trauma instead of a solid floor.
            const windPush = planetSpec.gasWindStrength;
            const windPhase = elapsed * 0.9;
            player.vx += Math.sin(windPhase + player.y * 0.0042) * windPush * 3.4 * subDt;
            player.vz += Math.cos(windPhase * 1.13 + player.x * 0.0042) * windPush * 3.4 * subDt;
            player.x += player.vx * subDt;
            player.y += player.vy * subDt;
            player.z += player.vz * subDt;
            player.grounded = false;
            const bdx = player.x;
            const bdy = player.y - planetSpec.coreCenterY;
            const bdz = player.z;
            const bDist = Math.hypot(bdx, bdy, bdz) || 1;
            if (bDist < planetSpec.coreBoundaryRadius) {
              const coreScale = planetSpec.coreBoundaryRadius / bDist;
              player.x = bdx * coreScale;
              player.y = planetSpec.coreCenterY + bdy * coreScale;
              player.z = bdz * coreScale;
              const nx = bdx / bDist;
              const ny = bdy / bDist;
              const nz = bdz / bDist;
              const vn = player.vx * nx + player.vy * ny + player.vz * nz;
              if (vn < 0) {
                player.vx -= nx * vn * 1.4;
                player.vy -= ny * vn * 1.4;
                player.vz -= nz * vn * 1.4;
              }
              trauma = Math.min(0.6, trauma + 0.05);
            }
            if (player.y > planetSpec.coreCenterY + planetSpec.coreBoundaryRadius + 2200) {
              returnToOrbitFromPlanet();
              break;
            }
            continue;
          }
          player.x += player.vx * subDt;
          player.z += player.vz * subDt;
          player.y += player.vy * subDt;
          const pFloor = planetaryWorld.sampleHeight(player.x, player.z);
          if (player.y <= pFloor + 0.04 && player.vy <= 0.1) {
            player.y = pFloor;
            player.vy = 0;
            player.grounded = true;
            if (player.isFlying && !jumpHeld && moveFwd <= 0) {
              player.isFlying = false;
            }
          } else {
            player.grounded = false;
          }
          if (player.y >= 960) {
            returnToOrbitFromPlanet();
            break;
          }
          continue;
        }

        // Head-On High-Speed Shift-Flight Swept Building Smash-Through BEFORE Rapier3D step!
        // Ensures Cel never stalls on multi-box facade/pillar colliders while tearing straight through skyscrapers!
        if (player.isFlying) {
          const smash = computeFlightBuildingSmash(preSpeed, sprinting, darkCelActive, shadowCelActive);
          if (smash.canSmash) {
            const dxStep = player.vx * subDt;
            const dyStep = player.vy * subDt;
            const dzStep = player.vz * subDt;
            const minX = Math.min(player.x, player.x + dxStep) - 0.8;
            const maxX = Math.max(player.x, player.x + dxStep) + 0.8;
            const minY = Math.min(player.y, player.y + dyStep) + 0.15;
            const maxY = Math.max(player.y, player.y + dyStep) + 1.9;
            const minZ = Math.min(player.z, player.z + dzStep) - 0.8;
            const maxZ = Math.max(player.z, player.z + dzStep) + 0.8;
            grid.queryAABB(minX, minY, minZ, maxX, maxY, maxZ, flightBoxQuery);
            const hitBuildings = new Set<string>();
            for (let fi = 0; fi < flightBoxQuery.length; fi++) {
              const bx = flightBoxQuery[fi];
              if (bx.tag !== 'glass' && bx.buildingId) {
                hitBuildings.add(bx.buildingId);
              }
            }
            if (hitBuildings.size > 0) {
              for (const bid of hitBuildings) {
                const dmgRes = handleBuildingDamage(
                  bid,
                  Math.max(smash.damage, 320),
                  player.x,
                  player.z,
                  player.y + 1.1,
                  'SUPERSONIC FLIGHT SHATTERED BUILDING!',
                );
                if (!dmgRes.sectionBroken && !dmgRes.collapsed) {
                  handleBuildingDamage(bid, 9999, player.x, player.z, player.y + 1.1, 'SUPERSONIC FLIGHT SHATTERED BUILDING!');
                }
              }
              if (flightSmashFxCd <= 0) {
                flightSmashFxCd = 0.14;
                sound.playBuildingSmash();
                living.spawnShockwave(player.x, player.y + 1.0, player.z, smash.shockwaveRadius, darkCelActive ? 0xff1e56 : shadowCelActive ? 0xd946ef : 0xc084fc);
                destructionFx.spawnDebrisBurst(player.x, player.y + 1.0, player.z, 20, 0x94a3b8, 1.45);
                trauma = Math.min(0.95, trauma + 0.38);
              }
              player.vx *= smash.speedRetain;
              player.vy *= smash.speedRetain;
              player.vz *= smash.speedRetain;
            }
          }
        }

        // Rust-compiled WebAssembly Rapier3D KinematicCharacterController movement!
        // airborneMode disables snapToGround & autostep while swinging/airborne so high-speed swings NEVER snag or stutter!
        const prevVy = player.vy;
        const wasGrounded = player.grounded;
        const airborneMode =
          player.isSwinging ||
          player.isFlying ||
          !player.grounded ||
          player.launchKickTimer > 0 ||
          player.dropkickActive;
        const moveRes = rapier.moveCharacter(
          player.x,
          player.y,
          player.z,
          player.vx * subDt,
          player.vy * subDt,
          player.vz * subDt,
          airborneMode,
        );
        player.x = moveRes.x;
        player.y = moveRes.y;
        player.z = moveRes.z;

        // Solid Rooftop & Building Crown Anti-Clipping Guard during Flight:
        // Ensures Cel never clips through building roofs, penthouses, domes, or caps!
        if (player.isFlying && !sprinting) {
          const halfR = 0.5;
          const heroH = 1.82;
          grid.queryAABB(
            player.x - halfR,
            player.y,
            player.z - halfR,
            player.x + halfR,
            player.y + heroH,
            player.z + halfR,
            flightBoxQuery,
          );
          for (let fi = 0; fi < flightBoxQuery.length; fi++) {
            const bx = flightBoxQuery[fi];
            if (bx.tag === 'glass') continue;
            const penX1 = player.x + halfR - bx.minX;
            const penX2 = bx.maxX - (player.x - halfR);
            const penY1 = player.y + heroH - bx.minY;
            const penY2 = bx.maxY - player.y;
            const penZ1 = player.z + halfR - bx.minZ;
            const penZ2 = bx.maxZ - (player.z - halfR);
            if (penX1 <= 0 || penX2 <= 0 || penY1 <= 0 || penY2 <= 0 || penZ1 <= 0 || penZ2 <= 0) continue;
            const minPen = Math.min(penX1, penX2, penY1, penY2, penZ1, penZ2);
            if (minPen === penY2) {
              player.y = bx.maxY + 0.02;
              if (player.vy < 0) player.vy = 0;
              moveRes.grounded = true;
            } else if (minPen === penY1) {
              player.y = bx.minY - heroH - 0.02;
              if (player.vy > 0) player.vy = 0;
            } else if (minPen === penX1) {
              player.x = bx.minX - halfR - 0.02;
              if (player.vx > 0) player.vx = 0;
            } else if (minPen === penX2) {
              player.x = bx.maxX + halfR + 0.02;
              if (player.vx < 0) player.vx = 0;
            } else if (minPen === penZ1) {
              player.z = bx.minZ - halfR - 0.02;
              if (player.vz > 0) player.vz = 0;
            } else {
              player.z = bx.maxZ + halfR + 0.02;
              if (player.vz < 0) player.vz = 0;
            }
          }
        }

        // Active Mid-Air Dropkick enemy/vehicle collision check
        if (player.dropkickActive) {
          const hitDrop = triggerMeleeImpactBurst(player.x, player.y + 0.8, player.z, 4.4, 66, 'dropkick');
          if (hitDrop) {
            player.dropkickActive = false;
            player.vx *= 0.35;
            player.vz *= 0.35;
          }
        }

        // Solid Player-to-Vehicle OBB Collision (Cel stands on roofs & NEVER clips inside cars!)
        let standingOnVehicle = false;
        for (let vi = 0; vi < living.vehicles.length; vi++) {
          const v = living.vehicles[vi];
          if (v.hijacked) continue;
          const dxV = player.x - v.x;
          const dzV = player.z - v.z;
          if (dxV * dxV + dzV * dzV > 36) continue;
          const vRoof = v.kind === 'bus' ? 2.75 : 1.62;
          if (player.y > v.y + vRoof + 0.35 || player.y + 1.8 < v.y) continue;

          const cosY = Math.cos(v.yaw);
          const sinY = Math.sin(v.yaw);
          const localRight = dxV * cosY - dzV * sinY;
          const localFwd = dxV * sinY + dzV * cosY;
          const halfW = (v.kind === 'bus' ? 1.48 : 1.15) + 0.44;
          const halfL = (v.kind === 'bus' ? 4.35 : 2.48) + 0.44;

          if (Math.abs(localRight) < halfW && Math.abs(localFwd) < halfL) {
            if (player.y >= v.y + vRoof - 0.55 && player.vy <= 0.5) {
              player.y = v.y + vRoof;
              player.vy = 0;
              standingOnVehicle = true;
            } else {
              const penRight = halfW - Math.abs(localRight);
              const penFwd = halfL - Math.abs(localFwd);
              let pushR = 0;
              let pushF = 0;
              if (penRight < penFwd) {
                pushR = (localRight >= 0 ? 1 : -1) * penRight;
              } else {
                pushF = (localFwd >= 0 ? 1 : -1) * penFwd;
              }
              const worldPushX = pushR * cosY + pushF * sinY;
              const worldPushZ = -pushR * sinY + pushF * cosY;
              player.x += worldPushX;
              player.z += worldPushZ;
              const pLen = Math.hypot(worldPushX, worldPushZ) || 1;
              const nx = worldPushX / pLen;
              const nz = worldPushZ / pLen;
              const vn = player.vx * nx + player.vz * nz;
              if (vn < 0) {
                player.vx -= nx * vn;
                player.vz -= nz * vn;
              }
            }
          }
        }
        if (standingOnVehicle) {
          moveRes.grounded = true;
        }

        // Targeted Bio-Slam homing leap detonation on arrival or landing!
        if (bioSlamLeapTimer > 0) {
          bioSlamLeapTimer = Math.max(0, bioSlamLeapTimer - subDt);
          const distToSlam = Math.hypot(bioSlamLeapTarget.x - player.x, bioSlamLeapTarget.z - player.z);
          if (distToSlam < 4.5 || moveRes.grounded || bioSlamLeapTimer <= 0) {
            bioSlamLeapTimer = 0;
            detonateBioSlamAt(player.x, player.y, player.z);
            player.vx *= 0.25;
            player.vz *= 0.25;
          }
        }

        if (moveRes.hitWall) {
          if (player.launchKickTimer > 0) {
            triggerMeleeImpactBurst(player.x, player.y + 0.8, player.z, 7.2, player.launchKickDamage, 'launch_kick');
            if (moveRes.hitBuildingId) {
              handleBuildingDamage(moveRes.hitBuildingId, 95, player.x, player.z, player.y + 1.5);
            }
            player.launchKickTimer = 0;
            player.launchKickTarget = null;
            player.launchKickEnemy = null;
            player.launchKickVehicle = null;
          }

          // High-Speed Shift-Flight Building Smash-Through!
          let smashedThrough = false;
          if (player.isFlying && moveRes.hitBuildingId) {
            const smash = computeFlightBuildingSmash(preSpeed, sprinting, darkCelActive, shadowCelActive);
            if (smash.canSmash) {
              smashedThrough = true;
              handleBuildingDamage(
                moveRes.hitBuildingId,
                smash.damage,
                player.x,
                player.z,
                player.y + 1.1,
                'SUPERSONIC FLIGHT SHATTERED BUILDING!',
              );
              sound.playBuildingSmash();
              living.spawnShockwave(player.x, player.y + 1.0, player.z, smash.shockwaveRadius, darkCelActive ? 0xff1e56 : shadowCelActive ? 0xd946ef : 0xc084fc);
              destructionFx.spawnDebrisBurst(player.x, player.y + 1.0, player.z, 22, 0x94a3b8, 1.45);
              trauma = Math.min(0.95, trauma + 0.42);
              player.vx *= smash.speedRetain;
              player.vy *= smash.speedRetain;
              player.vz *= smash.speedRetain;
              // Push slightly inward along flight velocity so high-speed smash bursts through the broken section
              const spdNow = Math.hypot(player.vx, player.vz) || 1;
              player.x += (player.vx / spdNow) * 1.65;
              player.z += (player.vz / spdNow) * 1.65;
            }
          }

          if (!smashedThrough) {
            const vn = player.vx * moveRes.wallNormalX + player.vz * moveRes.wallNormalZ;
            if (vn < 0) {
              player.vx -= moveRes.wallNormalX * vn;
              player.vz -= moveRes.wallNormalZ * vn;
            }
          }
          if (sprinting && !player.isFlying && !player.isSwinging) {
            player.isWallRunning = true;
            player.wallNormalX = moveRes.wallNormalX;
            player.wallNormalZ = moveRes.wallNormalZ;
            player.vy = Math.max(player.vy, 18.5);
          }
        } else {
          player.isWallRunning = false;
        }

        const surfFloor = getActiveEarthFloor(player.x, player.z);
        if (earthMode === 'horizon_city' && !surfFloor.solid && player.y <= OCEAN_SURFACE_Y + 0.45) {
          if (player.carEjectSlamPending) {
            player.carEjectSlamPending = false;
            player.carEjectTimer = 0;
            living.spawnShockwave(player.x, OCEAN_SURFACE_Y + 0.15, player.z, 12, 0x38bdf8);
            sound.playBioSlam();
          }
          player.y = OCEAN_SURFACE_Y + 0.45;
          player.vy = Math.max(0, player.vy);
          player.isFlying = true;
          player.grounded = false;
          player.fallDuration = 0;
          player.peakFallSpeed = 0;
        } else if (earthMode === 'procedural_earth' && !surfFloor.solid && player.y <= 0.45) {
          player.carEjectSlamPending = false;
          player.carEjectTimer = 0;
          player.y = 0.45;
          player.vy = Math.max(0, player.vy);
          player.isFlying = true;
          player.grounded = false;
          player.fallDuration = 0;
          player.peakFallSpeed = 0;
        } else if (moveRes.grounded && player.vy <= 0.1) {
          if (!wasGrounded) {
            const impactSpd = Math.max(player.peakFallSpeed, -prevVy);
            const imp = computeFallImpact(player.fallDuration, impactSpd);
            player.fallDuration = 0;
            player.peakFallSpeed = 0;

            if (player.carEjectSlamPending) {
              player.carEjectSlamPending = false;
              player.carEjectTimer = 0;
              triggerMeleeImpactBurst(player.x, player.y, player.z, 11.5, 92, 'slam');
              player.landTimer = 0.55;
            } else if (player.meleeSlamPending) {
              player.meleeSlamPending = false;
              triggerMeleeImpactBurst(player.x, player.y, player.z, 12.5, 96, 'slam');
              player.fallDuration = 0;
              player.peakFallSpeed = 0;
              player.landTimer = 0.22;
            } else if (player.dropkickActive) {
              player.dropkickActive = false;
              triggerMeleeImpactBurst(player.x, player.y + 0.3, player.z, 6.2, 66, 'dropkick');
              player.fallDuration = 0;
              player.peakFallSpeed = 0;
              player.rollTimer = 0.32;
            } else if (imp.tier !== 'none') {
              // Carve permanent 3D street crater scaled by fall height & velocity!
              if (earthMode === 'horizon_city' && surfFloor.solid && !surfFloor.onBridge) {
                spawnGroundCrater(
                  player.x,
                  surfFloor.y,
                  player.z,
                  imp.craterRadius,
                  imp.craterDepth,
                  computeLandingImpactEnergy(impactSpd),
                );
              }
              const ringColor = imp.tier === 'meteor' ? 0xff3b5c : imp.tier === 'heavy' ? 0xf97316 : 0xc084fc;
              living.spawnShockwave(player.x, player.y + 0.12, player.z, imp.shockwaveRadius, ringColor);
              destructionFx.spawnExplosion(player.x, player.y + 0.3, player.z, imp.explosionPower, ringColor);
              destructionFx.spawnDebrisBurst(
                player.x,
                player.y + 0.4,
                player.z,
                imp.tier === 'meteor' ? 32 : imp.tier === 'heavy' ? 20 : 10,
                0x64748b,
                imp.explosionPower,
              );
              destructionFx.addTrauma(imp.trauma, imp.tier === 'meteor' ? 0.06 : 0.035);
              trauma = Math.min(1, trauma + imp.trauma);
              sound.playBioSlam();
              if (imp.tier === 'heavy' || imp.tier === 'meteor') {
                sound.playExplosion();
              }
              living.panicPedestriansNear(
                player.x,
                player.z,
                imp.shockwaveRadius * 2.2,
                imp.tier !== 'light',
                imp.tier === 'meteor',
              );

              if (imp.tier === 'heavy' || imp.tier === 'meteor') {
                for (const e of combat.enemies) {
                  if (e.dead || e.koTimer > 0) continue;
                  if (Math.hypot(e.x - player.x, e.z - player.z) < imp.knockbackRadius) {
                    const res = combat.applyAttackToEnemy(
                      e,
                      withCheatDmg(imp.tier === 'meteor' ? 165 : 85),
                      'bio_slam',
                      player.x,
                      player.z,
                      save.upgrades,
                    );
                    if (res.scoreGain > 0) addScore(res.scoreGain, 5);
                    if (res.killed) markEnemyKilled();
                  }
                }
                for (const v of living.vehicles) {
                  if (v.hijacked || v.destroyed) continue;
                  const vdx = v.x - player.x;
                  const vdz = v.z - player.z;
                  const vd = Math.hypot(vdx, vdz) || 1;
                  if (vd < imp.knockbackRadius) {
                    const boom = living.damageVehicle(
                      v,
                      imp.tier === 'meteor' ? 130 : 75,
                      (vdx / vd) * (imp.tier === 'meteor' ? 28 : 17),
                      imp.tier === 'meteor' ? 15 : 9,
                      (vdz / vd) * (imp.tier === 'meteor' ? 28 : 17),
                    );
                    if (boom) destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.5);
                  }
                }
                for (const p of city.destructibles) {
                  if (p.destroyed) continue;
                  if (Math.hypot(p.x - player.x, p.z - player.z) < imp.knockbackRadius * 0.9) {
                    damageDestructibleProp(p, imp.tier === 'meteor' ? 180 : 90);
                  }
                }
                for (const b of city.buildings) {
                  if (b.collapsed) continue;
                  if (Math.hypot(b.x - player.x, b.z - player.z) < Math.max(b.w, b.d) * 0.65 + imp.knockbackRadius * 0.65) {
                    handleBuildingDamage(b.id, imp.buildingDamage, player.x, player.z, player.y + 1);
                  }
                }
                setBanner(
                  imp.tier === 'meteor' ? 'ORBITAL METEOR CRATER IMPACT!' : 'SEISMIC CRATER LANDING!',
                  2.2,
                );
                addScore(imp.tier === 'meteor' ? 650 : 220, imp.tier === 'meteor' ? 12 : 4);
              }
              player.landTimer = imp.tier === 'light' ? 0.22 : 0.4;
            } else if (impactSpd > 10.5 && Math.hypot(player.vx, player.vz) > 8.5) {
              // Sketchbook momentum drop-roll on fast agile landings!
              player.rollTimer = 0.44;
            }
          }
          player.grounded = true;
          player.vy = 0;
          if (player.isFlying && !jumpHeld && moveFwd <= 0) {
            player.isFlying = false;
          }
        } else {
          player.grounded = false;
        }

        // Sideways Horizon City Exit -> Prompt or Seamless Infinite Procedural Terrain (no invisible wall!)
        if (earthMode === 'horizon_city' && !combat.singularityArenaActive && !planetaryWorld.isActive()) {
          if (Math.abs(player.x) > 755 || Math.abs(player.z) > 735) {
            if (save.allowInfiniteTerrain) {
              enterProceduralEarthInPlace();
              break;
            } else if (!proceduralEdgePromptOpen) {
              proceduralEdgePromptContext = 'city_exit';
              proceduralEdgePromptOpen = true;
              clearInputs();
              document.exitPointerLock?.();
              emitHud();
              break;
            }
          }
        } else if (earthMode === 'procedural_earth' && !combat.singularityArenaActive && !planetaryWorld.isActive()) {
          if (!allowCityReentryOnApproach && (Math.abs(player.x) > 840 || Math.abs(player.z) > 820)) {
            allowCityReentryOnApproach = true;
          } else if (allowCityReentryOnApproach && Math.abs(player.x) < 690 && Math.abs(player.z) < 670) {
            enterHorizonCityInPlace();
            break;
          }
          if (
            !save.allowInfiniteTerrain &&
            !proceduralEdgePromptDismissed &&
            !proceduralEdgePromptOpen &&
            Math.hypot(player.x, player.z) > 2200
          ) {
            proceduralEdgePromptContext = 'frontier';
            proceduralEdgePromptOpen = true;
            clearInputs();
            document.exitPointerLock?.();
            emitHud();
            break;
          }
        }
        // Seamless Atmosphere -> Space Cosmos breakthrough above Y = 540m (BOTH Normal Cel & Dark Cel!)
        if (player.y >= 540) {
          enterSpaceMode();
          break;
        }
      }

      // Fixed-timestep visual interpolation removes 60Hz aliasing jitter during high-speed swinging!
      const interpAlpha = THREE.MathUtils.clamp(physicsAccum / FIXED_DT, 0, 1);
      player.renderX = THREE.MathUtils.lerp(player.prevX, player.x, interpAlpha);
      player.renderY = THREE.MathUtils.lerp(player.prevY, player.y, interpAlpha);
      player.renderZ = THREE.MathUtils.lerp(player.prevZ, player.z, interpAlpha);

      // Break through multi-floor glass windows effortlessly when sprinting, flying, swinging, or punching!
      const smashSpeed = Math.hypot(player.vx, player.vy, player.vz);
      if (smashSpeed > 10.5 || player.meleeTimer > 0) {
        for (let i = 0; i < city.destructibles.length; i++) {
          const p = city.destructibles[i];
          if (p.destroyed || p.kind !== 'glass') continue;
          if (
            Math.abs(p.x - player.x) < 2.6 &&
            Math.abs(p.z - player.z) < 2.6 &&
            Math.abs(p.y - (player.y + 1.0)) < 2.3
          ) {
            damageDestructibleProp(p, 999);
          }
        }
      }

      // Rooftop Launch Pads
      for (const pad of city.launchPads) {
        if (Math.hypot(player.x - pad.x, player.z - pad.z) < pad.radius && Math.abs(player.y - pad.y) < 2.2) {
          player.vy = 48;
          player.grounded = false;
          sound.playSonicBoom();
          living.spawnShockwave(pad.x, pad.y, pad.z, 10, 0x38bdf8);
        }
      }

      // Face movement direction (or lock-on / camera aim when firing Laser Eyes or Super Laser)
      const horizSpeed = Math.hypot(player.vx, player.vz);
      let yawDelta = 0;
      if (player.laserActive || player.superLaserCharging || player.superLaserFireTimer > 0) {
        player.yaw = Math.atan2(camFwdX, camFwdZ);
      } else if (horizSpeed > 0.8) {
        const targetYaw = Math.atan2(player.vx, player.vz);
        let diff = targetYaw - player.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        yawDelta = diff;
        player.yaw += diff * Math.min(1, dt * 12);
      }

      // Footstep audio sync
      if (player.grounded && horizSpeed > 1.5) {
        player.stepTimer -= dt * (horizSpeed > 10 ? 2.4 : 1.5);
        if (player.stepTimer <= 0) {
          player.stepTimer = 0.42;
          sound.playFootstep();
        }
      }

      // Supersonic Slipstream Boom threshold
      const totalSpeed = Math.hypot(player.vx, player.vy, player.vz);
      const isSonic = player.isFlying && totalSpeed > 44;
      if (isSonic && !player.sonicPlayed) {
        player.sonicPlayed = true;
        sound.playSonicBoom();
        trauma = Math.min(1, trauma + 0.35);
      } else if (!isSonic) {
        player.sonicPlayed = false;
      }

      // Resolve hierarchical Sketchbook + Superpower HeroAnimState
      const speedDelta = horizSpeed - player.prevHorizSpeed;
      player.prevHorizSpeed = horizSpeed;
      if (player.superLaserFireTimer > 0) {
        player.animState = 'super_laser_fire';
      } else if (player.superLaserCharging) {
        player.animState = 'super_laser_charge';
      } else if (isHealing) {
        player.animState = 'kneel_heal';
      } else if (tkHold) {
        player.animState = 'telekinesis';
      } else if (player.launchKickTimer > 0) {
        player.animState = 'melee_launch_kick';
      } else if (player.meleeTimer > 0) {
        player.animState = player.meleeAnimState;
      } else if (player.meleeCharging && player.meleeChargeTime > 0.14) {
        player.animState = 'melee_charge';
      } else if (player.carEjectSlamPending || player.carEjectTimer > 0) {
        player.animState = 'car_eject';
      } else if (player.isFlying) {
        player.animState = totalSpeed > 38 ? 'fly_boost' : totalSpeed > 9 ? 'fly_cruise' : 'fly_hover';
      } else if (player.isSwinging) {
        player.animState = 'swing';
      } else if (player.isWallRunning) {
        player.animState = 'wall_run';
      } else if (player.isGliding) {
        player.animState = 'glide';
      } else if (!player.grounded) {
        player.animState = player.vy > 1 ? 'jump_rise' : player.vy < -16 ? 'jump_fall_fast' : 'jump_fall';
      } else if (player.rollTimer > 0) {
        player.animState = 'roll';
      } else if (player.landTimer > 0) {
        player.animState = 'land';
      } else if (player.chargeTime > 0.14) {
        player.animState = 'jump_crouch';
      } else if (horizSpeed > 10.5) {
        player.animState = speedDelta > 0.65 ? 'run_start' : 'run';
      } else if (horizSpeed > 4.2 && moveLen < 0.08) {
        player.animState = 'run_stop';
      } else if (horizSpeed > 1.2) {
        player.animState = speedDelta > 0.45 ? 'walk_start' : 'walk';
      } else if (horizSpeed > 0.35 && moveLen < 0.08) {
        player.animState = 'walk_stop';
      } else if (Math.abs(yawDelta) > 0.25) {
        player.animState = yawDelta > 0 ? 'idle_rotate_left' : 'idle_rotate_right';
      } else {
        player.animState = 'idle';
      }
    }

    // =========================================================================
    // C. UPDATE CEL RIG POSE FIRST (GUARANTEES 0-FRAME LAG FOR EYE LASERS & SUPER LASER!)
    // =========================================================================
    if (player.drivingVehicle || player.pilotingHeli) {
      player.renderX = player.x;
      player.renderY = player.y;
      player.renderZ = player.z;
    }
    villain.root.position.set(player.renderX, player.renderY, player.renderZ);
    const surfNow = getActiveEarthFloor(player.x, player.z);
    const totalSpd = Math.hypot(player.vx, player.vy, player.vz);
    villain.updateAnimation({
      dt,
      elapsed,
      animState: player.animState,
      speed: totalSpd,
      vx: player.vx,
      vy: player.vy,
      vz: player.vz,
      yaw: player.yaw,
      pitch: camPitch,
      floorY: surfNow.y,
      grounded: player.grounded,
      chargePct: Math.min(1, player.chargeTime / 0.85),
      isGliding: player.isGliding,
      isSonicBoom: player.isFlying && totalSpd > 44,
      isFirstPerson: player.isFirstPerson,
      isDriving: Boolean(player.drivingVehicle || player.pilotingHeli),
      parryActive: player.parryTimer > 0,
      laserActive: player.laserActive,
      meleeTimer: player.meleeTimer,
      swingSide: player.swingSide,
      isHealing,
      quality: save.quality,
      telekinesisTarget: tkHold ? tkHold.pos : null,
      inSpace: inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive,
    });
    villain.setWebAnchor(player.isSwinging, player.webAnchor, player.swingSide);

    // =========================================================================
    // D. SUPER LASER KAMEHAMEHA BEAM (HOLD LEFT/RIGHT ALT UNTIL RELEASED!)
    //    COSTS 77 CEL CHAOS COINS EVERY 177MS (~435 CC/S) & STOPS AT 0 CC!
    //    IN SPACE: SLICES ENTIRE PLANETS CLEANLY IN HALF!
    // =========================================================================
    const isAltBound = save.keybinds.superLaser === 'AltLeft' || save.keybinds.superLaser === 'AltRight';
    const superLaserKeyHeld =
      keysHeld.has(save.keybinds.superLaser) ||
      (isAltBound && (keysHeld.has('AltLeft') || keysHeld.has('AltRight'))) ||
      mobileSuperLaserHeld;

    if (cheats.noCooldowns) {
      player.cdSuperLaser = 0;
      player.cdTendrils = 0;
      player.cdBioSlam = 0;
      player.cdDevastator = 0;
      player.cdDodge = 0;
      player.laserHeat = 0;
      player.laserOverheated = false;
    }

    const unlimitedCc = cheats.unlimitedCc;
    // Progression gate: the Super Beam is dead until the one-time unlock is
    // owned. Cheat sandbox (unlimited CC) intentionally bypasses it.
    const superLaserAccessible = Boolean(save.superLaserUnlocked) || unlimitedCc;
    const canChannelSuper =
      superLaserAccessible &&
      !player.drivingVehicle &&
      !player.pilotingHeli &&
      (unlimitedCc || save.chaosPoints > 0);

    if (
      superLaserKeyHeld &&
      !superLaserAccessible &&
      !player.drivingVehicle &&
      !player.pilotingHeli &&
      bannerTimer <= 0.1
    ) {
      setBanner(
        save.shadowCelUnlocked
          ? `SUPER BEAM LOCKED — UNLOCK FOR ${SUPER_LASER_UNLOCK_COST.toLocaleString()} CC IN SETTINGS → UPGRADES`
          : 'SUPER BEAM LOCKED — DEFEAT SHADOW CEL TO UNLOCK',
        2.4,
      );
    }

    if (
      superLaserKeyHeld &&
      !player.drivingVehicle &&
      !player.pilotingHeli &&
      !unlimitedCc &&
      save.chaosPoints <= 0 &&
      bannerTimer <= 0.1
    ) {
      setBanner('NEED CEL CHAOS (77 CC / 177MS) FOR SUPER BEAM!', 1.6);
    }

    if (superLaserFiring && !superLaserKeyHeld && player.superLaserFireTimer <= 0) {
      superLaserFiring = false;
      superLaserCcFrac = 0;
      villain.setSuperLaser('off', Scratch.v1, 0);
      persistSaveData(save);
    }

    if (superLaserFiring && canChannelSuper && (superLaserKeyHeld || player.superLaserFireTimer > 0)) {
      if (superLaserKeyHeld) {
        // Keep beam alive continuously for as long as Alt / Super Beam key is held!
        player.superLaserFireTimer = 0.16;
      } else {
        player.superLaserFireTimer = Math.max(0, player.superLaserFireTimer - dt);
      }

      // Deduct 77 Cel Chaos coins every 177ms and shut off immediately at 0 CC!
      let ccCost: ReturnType<typeof computeSuperLaserCcCost>;
      if (unlimitedCc) {
        save.chaosPoints = Number.MAX_SAFE_INTEGER;
        ccCost = { deducted: 0, nextCc: save.chaosPoints, nextFrac: 0, depleted: false };
      } else {
        ccCost = computeSuperLaserCcCost(save.chaosPoints, dt, superLaserCcFrac);
        save.chaosPoints = ccCost.nextCc;
        superLaserCcFrac = ccCost.nextFrac;
      }
      if (!unlimitedCc && (ccCost.depleted || save.chaosPoints <= 0)) {
        superLaserFiring = false;
        player.superLaserFireTimer = 0;
        superLaserCcFrac = 0;
        villain.setSuperLaser('off', Scratch.v1, 0);
        persistSaveData(save);
        setBanner('CEL CHAOS DEPLETED (0 CC) — SUPER BEAM DISENGAGED!', 2.0);
      }

      superBeamDarken = Math.min(1, superBeamDarken + dt * 2.8);

      if (superLaserFiring) {
        if (edgeArenaActive) {
          const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
          being.damageProjectilesAlongRay(camera.position, camDir, 48000, 9);
          const hitDist = being.raycast(camera.position, camDir, 48000);
          const endPt =
            hitDist !== null
              ? camera.position.clone().addScaledVector(camDir, hitDist)
              : camera.position.clone().addScaledVector(camDir, 42000);
          villain.setSuperLaser('fire', endPt, 1.0);
          player.superLaserTickAcc += dt;
          if (player.superLaserTickAcc >= 0.065) {
            player.superLaserTickAcc = 0;
            trauma = Math.min(0.95, trauma + 0.15);
            const aim = being.getAimPoint();
            destructionFx.spawnExplosion(aim.x, aim.y, aim.z, 1.9, 0xfff0c0);
            living.spawnBurst(aim.x, aim.y, aim.z, 8, 0xffe0a8, 1.6, 1.0);
            if (hitDist !== null) {
              const hit = being.applyDamage(computeBeingHitDamage('super_laser'));
              if (hit.killed) {
                startBeingEndingCutscene();
                return;
              }
            }
          }
        } else if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive) {
          const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
          const cHit = cosmic.raycastBodies(camera.position, camDir, 85000, 1.18);
          const endPt = cHit ? cHit.point : camera.position.clone().addScaledVector(camDir, 42000);
          villain.setSuperLaser('fire', endPt, 1.0);
          player.superLaserTickAcc += dt;
          if (player.superLaserTickAcc >= 0.065) {
            player.superLaserTickAcc = 0;
            trauma = Math.min(0.9, trauma + 0.15);
            if (cHit) {
              const sRes = cosmic.carvePlanetPolygon(
                cHit.body,
                cHit.point,
                darkCelActive ? 140 : shadowCelActive ? 104 : 88,
                formPowersActive(),
                camDir,
                true,
              );
              if (cHit.body.sliced && !countedSlicedPlanets.has(cHit.body.id)) {
                countedSlicedPlanets.add(cHit.body.id);
                advanceVillainProgress('slice_planets', 1, cHit.body.id);
              }
              if (cHit.body.shattered && !countedDestroyedPlanets.has(cHit.body.id)) {
                countedDestroyedPlanets.add(cHit.body.id);
                advanceVillainProgress('destroy_planets', 1, cHit.body.id);
              }
              destructionFx.spawnLaserBurn(cHit.point.x, cHit.point.y, cHit.point.z, {
                huge: true,
                radius: Math.max(6, cHit.body.radius * 0.05),
                normal: cHit.normal,
              });
              if (sRes.message) setBanner(sRes.message, 2.8);
              sound.playExplosion();
            }
          }
        } else {
          const superAim = getAimTargetPoint(900);
          villain.setSuperLaser('fire', superAim.point, 1.0);
          player.superLaserTickAcc += dt;
          if (player.superLaserTickAcc >= 0.085) {
            player.superLaserTickAcc = 0;
            const pwr = (1 + save.upgrades.laserPower * 0.28) * formStats().beamMult;
            living.spawnBurst(superAim.point.x, superAim.point.y, superAim.point.z, 10, darkCelActive ? 0xff1e56 : shadowCelActive ? 0xd946ef : 0x38bdf8, 1.4, 1.0);
            destructionFx.spawnDebrisBurst(superAim.point.x, superAim.point.y, superAim.point.z, 6, 0xc084fc, 1.15);
            trauma = Math.min(0.85, trauma + 0.09);
            destructionFx.addTrauma(0.14);

            if (superAim.enemy) {
              const res = combat.applyAttackToEnemy(superAim.enemy, withCheatDmg(68 * pwr), 'super_laser', player.x, player.z, save.upgrades);
              if (res.scoreGain > 0) addScore(res.scoreGain, 4);
              if (res.killed) {
                markEnemyKilled();
                destructionFx.spawnExplosion(superAim.enemy.x, superAim.enemy.y + 1, superAim.enemy.z, 1.65, 0x38bdf8);
              }
              if (res.feedback) setBanner(res.feedback, 1.6);
            } else if (superAim.heli) {
              const downed = living.damageHelicopter(superAim.heli, withCheatDmg(125 * pwr));
              if (downed) {
                addScore(950, 12);
                setBanner('HELICOPTER VAPORIZED BY CELESTIAL BEAM!', 2.0);
              }
            } else if (superAim.vehicle) {
              const boom = living.damageVehicle(superAim.vehicle, 115 * pwr, 0, 8, 0);
              addScore(boom ? 420 : 60, boom ? 7 : 2);
              if (boom) {
                sound.playExplosion();
                destructionFx.spawnExplosion(superAim.vehicle.x, superAim.vehicle.y + 0.8, superAim.vehicle.z, 1.9, 0x38bdf8);
              }
            } else if (superAim.prop) {
              damageDestructibleProp(superAim.prop, 150 * pwr);
            } else if (superAim.buildingId) {
              handleBuildingDamage(
                superAim.buildingId,
                650 * pwr,
                superAim.point.x,
                superAim.point.z,
                superAim.point.y,
                'CELESTIAL HYPER-BEAM OBLITERATED TOWER!',
              );
            } else if (!combat.singularityArenaActive) {
              const surfBeam = getActiveEarthFloor(superAim.point.x, superAim.point.z);
              if (surfBeam.solid && !surfBeam.onBridge && Math.abs(superAim.point.y - surfBeam.y) < 3.2) {
                spawnGroundCrater(
                  superAim.point.x,
                  surfBeam.y,
                  superAim.point.z,
                  darkCelActive ? 4.4 : shadowCelActive ? 3.6 : 2.9,
                  darkCelActive ? 0.85 : shadowCelActive ? 0.66 : 0.48,
                );
              }
            }
            // Massive splash AoE around hyper-beam impact!
            for (const e of combat.enemies) {
              if (e.dead || e.koTimer > 0 || e === superAim.enemy) continue;
              if (Math.hypot(e.x - superAim.point.x, e.y - superAim.point.y, e.z - superAim.point.z) < 8.5) {
                const res = combat.applyAttackToEnemy(e, withCheatDmg(46 * pwr), 'super_laser', player.x, player.z, save.upgrades);
                if (res.scoreGain > 0) addScore(res.scoreGain, 3);
                if (res.killed) markEnemyKilled();
              }
            }
            destructionFx.spawnLaserBurn(superAim.point.x, superAim.point.y, superAim.point.z, {
              huge: true,
              radius: darkCelActive ? 11 : shadowCelActive ? 9 : 7.5,
              buildingId: superAim.buildingId ?? undefined,
            });
            living.panicPedestriansNear(superAim.point.x, superAim.point.z, 34, true);
          }
        }
      }
      if (!superLaserKeyHeld && player.superLaserFireTimer <= 0) {
        superLaserFiring = false;
        villain.setSuperLaser('off', Scratch.v1, 0);
      }
    } else if (superLaserKeyHeld && canChannelSuper) {
      player.superLaserCharging = true;
      player.superLaserCharge = Math.min(1, player.superLaserCharge + dt / (0.52 / formStats().beamChargeMult));
      superBeamDarken = Math.min(0.65, superBeamDarken + dt * 1.4);
      const aimNow =
        inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive
          ? camera.position.clone().addScaledVector(Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize(), 12000)
          : getAimTargetPoint(900).point;
      villain.setSuperLaser('charge', aimNow, player.superLaserCharge);
      if (player.superLaserCharge >= 1.0) {
        player.superLaserCharging = false;
        player.superLaserCharge = 0;
        superLaserFiring = true;
        player.superLaserFireTimer = 0.25;
        sound.playDevastator();
        sound.playSonicBoom();
        trauma = Math.min(1, trauma + 0.52);
        setBanner(
          darkCelActive
            ? 'DARK CEL PLANET-SPLITTER HYPER-BEAM!'
            : shadowCelActive
              ? 'SHADOW CEL VOID HYPER-BEAM!'
              : 'CELESTIAL HYPER-BEAM — HOLD TO SUSTAIN!',
          2.2,
        );
      }
    } else {
      player.superLaserCharging = false;
      player.superLaserCharge = 0;
      superLaserFiring = false;
      player.superLaserFireTimer = 0;
      superBeamDarken = Math.max(0, superBeamDarken - dt * 1.9);
      villain.setSuperLaser('off', Scratch.v1, 0);
    }

    // =========================================================================
    // E. TWIN LASER EYES (HEAT VISION) — IN SPACE CARVES 3D POLYGONS & SLICES PLANETS!
    // =========================================================================
    const laserHeld =
      keysHeld.has(save.keybinds.laserEyes) ||
      keysHeld.has('Digit4') ||
      player.laserToggle ||
      mobileLaserHeld;

    if (player.laserOverheated && !cheats.noCooldowns) {
      player.laserHeat = Math.max(0, player.laserHeat - dt * 26);
      if (player.laserHeat <= 15) player.laserOverheated = false;
      player.laserActive = false;
      player.laserToggle = false;
    } else if (
      laserHeld &&
      !player.drivingVehicle &&
      !player.pilotingHeli &&
      !player.superLaserCharging &&
      player.superLaserFireTimer <= 0
    ) {
      player.laserActive = true;
      if (!cheats.noCooldowns && !darkCelActive) {
        const heatMult = formStats().laserHeatMult;
        player.laserHeat = Math.min(
          100,
          player.laserHeat + dt * Math.max(4, 20 - save.upgrades.laserPower * 1.6) * heatMult,
        );
        if (player.laserHeat >= 100) {
          player.laserOverheated = true;
          player.laserActive = false;
          player.laserToggle = false;
          setBanner('LASER OPTICS OVERHEATED — COOLING', 1.4);
        }
      } else {
        player.laserHeat = Math.max(0, player.laserHeat - dt * 40);
      }
    } else {
      player.laserActive = false;
      player.laserHeat = Math.max(0, player.laserHeat - dt * 34);
    }

    if (player.laserActive) {
      const beamPower = (1 + save.upgrades.laserPower * 0.25) * formStats().beamMult;
      if (edgeArenaActive) {
        const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        being.damageProjectilesAlongRay(camera.position, camDir, 48000, 3.2);
        const hitDist = being.raycast(camera.position, camDir, 48000);
        const targetPt =
          hitDist !== null
            ? camera.position.clone().addScaledVector(camDir, hitDist)
            : camera.position.clone().addScaledVector(camDir, 32000);
        villain.setLaserBeams(true, targetPt, beamPower);
        player.laserTickAcc += dt;
        if (player.laserTickAcc >= 0.08) {
          player.laserTickAcc = 0;
          trauma = Math.min(0.7, trauma + 0.06);
          const aim = being.getAimPoint();
          living.spawnBurst(aim.x, aim.y, aim.z, 5, 0xff2b57, 0.85, 0.8);
          destructionFx.spawnDebrisBurst(aim.x, aim.y, aim.z, 3, 0xffd7a0, 0.75);
          if (hitDist !== null) {
            const hit = being.applyDamage(computeBeingHitDamage('laser'));
            if (hit.killed) {
              startBeingEndingCutscene();
              return;
            }
          }
        }
      } else if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive) {
        const camDir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        const cHit = cosmic.raycastBodies(camera.position, camDir, 85000);
        const targetPt = cHit ? cHit.point : camera.position.clone().addScaledVector(camDir, 32000);
        villain.setLaserBeams(true, targetPt, beamPower);
        player.laserTickAcc += dt;
        if (player.laserTickAcc >= 0.08) {
          player.laserTickAcc = 0;
          if (cHit) {
            const carve = cosmic.carvePlanetPolygon(cHit.body, cHit.point, darkCelActive ? 68 : shadowCelActive ? 46 : 28, formPowersActive(), camDir);
            if (cHit.body.sliced && !countedSlicedPlanets.has(cHit.body.id)) {
              countedSlicedPlanets.add(cHit.body.id);
              advanceVillainProgress('slice_planets', 1, cHit.body.id);
            }
            if (cHit.body.shattered && !countedDestroyedPlanets.has(cHit.body.id)) {
              countedDestroyedPlanets.add(cHit.body.id);
              advanceVillainProgress('destroy_planets', 1, cHit.body.id);
            }
            destructionFx.spawnLaserBurn(cHit.point.x, cHit.point.y, cHit.point.z, {
              radius: Math.max(2.2, cHit.body.radius * 0.012),
              normal: cHit.normal,
            });
            trauma = Math.min(0.6, trauma + 0.06);
            if (carve.message) {
              setBanner(carve.message, 2.5);
              sound.playExplosion();
            }
          }
        }
      } else {
        const aimHit = getAimTargetPoint(750);
        villain.setLaserBeams(true, aimHit.point, beamPower);

        player.laserTickAcc += dt;
        if (player.laserTickAcc >= 0.08) {
          player.laserTickAcc = 0;
          const dmgMult = darkCelActive ? 2.1 : shadowCelActive ? 1.55 : 1;
          living.spawnBurst(aimHit.point.x, aimHit.point.y, aimHit.point.z, 5, 0xff2b57, 0.85, 0.8);
          destructionFx.spawnDebrisBurst(aimHit.point.x, aimHit.point.y, aimHit.point.z, 3, 0xff5a24, 0.75);
          destructionFx.addTrauma(0.06);
          trauma = Math.min(0.45, trauma + 0.04);

          if (aimHit.enemy) {
            const res = combat.applyAttackToEnemy(aimHit.enemy, withCheatDmg(24 * dmgMult), 'laser_eyes', player.x, player.z, save.upgrades);
            if (res.scoreGain > 0) addScore(res.scoreGain, 2);
            if (res.killed) {
              markEnemyKilled();
              destructionFx.spawnExplosion(aimHit.enemy.x, aimHit.enemy.y + 1, aimHit.enemy.z, 1.15, 0xff2b57);
            }
            if (res.feedback) setBanner(res.feedback, 1.5);
          } else if (aimHit.heli) {
            const downed = living.damageHelicopter(aimHit.heli, 36 * beamPower * dmgMult);
            addScore(downed ? 900 : 35, downed ? 12 : 2);
            if (downed) {
              sound.playExplosion();
              destructionFx.spawnExplosion(aimHit.heli.x, aimHit.heli.y, aimHit.heli.z, 2.1, 0xff3b5c);
              setBanner('PATROL HELICOPTER SHOT DOWN!', 2.0);
            }
          } else if (aimHit.vehicle) {
            const boom = living.damageVehicle(aimHit.vehicle, 32 * dmgMult, 0, 2, 0);
            addScore(boom ? 380 : 35, boom ? 8 : 2);
            if (boom) {
              sound.playExplosion();
              destructionFx.spawnExplosion(aimHit.vehicle.x, aimHit.vehicle.y + 0.8, aimHit.vehicle.z, 1.65);
              setBanner('VEHICLE DETONATED BY LASER EYES!', 1.8);
            }
          } else if (aimHit.prop) {
            damageDestructibleProp(aimHit.prop, 46 * beamPower);
          } else if (aimHit.buildingId) {
            handleBuildingDamage(
              aimHit.buildingId,
              34 * beamPower,
              aimHit.point.x,
              aimHit.point.z,
              aimHit.point.y,
              'TOWER MELTED & COLLAPSED!',
            );
          }
          for (const p of city.destructibles) {
            if (p.destroyed || p === aimHit.prop) continue;
            if (Math.hypot(p.x - aimHit.point.x, p.y - aimHit.point.y, p.z - aimHit.point.z) < 3.4) {
              damageDestructibleProp(p, 32 * beamPower);
            }
          }
          destructionFx.spawnLaserBurn(aimHit.point.x, aimHit.point.y, aimHit.point.z, {
            radius: 1.3 + beamPower * 0.45,
            buildingId: aimHit.buildingId ?? undefined,
            normal: aimHit.buildingId
              ? Scratch.v6.set(0, 0, -1).applyQuaternion(camera.quaternion)
              : undefined,
          });
          living.panicPedestriansNear(aimHit.point.x, aimHit.point.z, 24);
          living.panicPedestriansNear(player.x, player.z, 26);
        }
      }
    } else {
      villain.setLaserBeams(false, Scratch.v1, 1);
    }

    // Build Sodium-style camera frustum before updating space/city/NPCs/combat
    camera.updateMatrixWorld();
    frameProjScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frameFrustum.setFromProjectionMatrix(frameProjScreenMat);

    // Mountain-ridge cloud banks: localized to procedural peaks, distance and
    // frustum culled, frozen/hidden everywhere else.
    mountainFog.update({
      dt,
      active:
        earthMode === 'procedural_earth' &&
        proceduralEarth.isActive() &&
        !inSpace &&
        !combat.singularityArenaActive,
      px: player.x,
      pz: player.z,
      quality: save.quality,
      renderDistance: save.graphics.renderDistance,
      camera,
      frustum: frameFrustum,
      sampleHeight: proceduralEarth.sampleHeight,
      biomeAt: proceduralEarth.getBiomeAt,
    });

    // In Space Mode: update Cosmic Sandbox or Landed Planetary World cleanly for silky 60 FPS!
    if (inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive) {
      const edgeDist = Math.hypot(
        player.x - EDGE_OF_UNIVERSE_POS.x,
        player.y - EDGE_OF_UNIVERSE_POS.y,
        player.z - EDGE_OF_UNIVERSE_POS.z,
      );
      if (!edgeArenaActive && beingEndUnlocked && edgeDist < 16000) {
        enterEdgeArena();
        return;
      }
      if (edgeArenaActive) {
        const bres = being.update(dt, elapsed, Scratch.v2.set(player.x, player.y, player.z));
        if (bres.playerDamage > 0) {
          player.hp = Math.max(0, player.hp - bres.playerDamage);
          damageFlash = Math.min(1, damageFlash + 0.5);
          trauma = Math.min(1, trauma + 0.4);
          sound.playExplosion();
          if (player.hp <= 0) {
            edgeTrapped = true;
            setBanner('CEL IS CRUSHED AT THE EDGE OF THE UNIVERSE', 2.4);
            enterDyingPhase();
            return;
          }
        }
        if (bres.message) setBanner(bres.message, 2.2);
        if (bres.gameOver) {
          edgeTrapped = true;
          player.hp = 0;
          setBanner('THE BEING OF THE END TRAPS CEL BEYOND TIME', 3.4);
          enterDyingPhase();
          return;
        }
        return;
      }
      cosmic.update(dt, elapsed, Scratch.v2.set(player.x, player.y, player.z), frameFrustum);
      for (const b of cosmic.bodies) {
        if (b.sliced && !countedSlicedPlanets.has(b.id)) {
          countedSlicedPlanets.add(b.id);
          advanceVillainProgress('slice_planets', 1, b.id);
        }
        if (b.shattered && !countedDestroyedPlanets.has(b.id)) {
          countedDestroyedPlanets.add(b.id);
          advanceVillainProgress('destroy_planets', 1, b.id);
        }
      }
      return;
    }
    if (planetaryWorld.isActive()) {
      craters.update(dt);
      planetaryWorld.update(dt, elapsed, player.x, player.y, player.z);
      return;
    }
    if (earthMode === 'procedural_earth' && !combat.singularityArenaActive) {
      craters.update(dt);
      proceduralEarth.update(dt, player.x, player.z, frameFrustum);
      return;
    }

    const notoriety = computeNotorietyStars(player.chaosHeat);
    if (!combat.singularityArenaActive) {
      // Update City collapse/birds, Living World & Combat AI (Sodium frustum + distance culled!)
      city.update(
        dt,
        elapsed,
        (x, y, z, count, color, explosive) => {
          living.spawnBurst(x, y, z, count, color, 1.3, 1.5);
          if (explosive) {
            destructionFx.spawnExplosion(x, y, z, 1.75);
          } else {
            destructionFx.spawnDebrisBurst(x, y, z, Math.min(18, count), color, 1.15);
          }
        },
        player.x,
        player.z,
        frameFrustum,
        camera,
      );
      living.setEarthOnlyMode(true);
      living.update(
        dt,
        elapsed,
        player.x,
        player.y,
        player.z,
        totalSpd,
        notoriety,
        (sx, sz) => {
          combat.spawnSnitchResponse(sx, sz, notoriety);
          setBanner('WITNESS CALLED POLICE! TACTICAL SQUAD INBOUND!', 2.4);
        },
        (ex, ey, ez, colorHex) => {
          sound.playExplosion();
          trackDailyBounty(getDistrictAt(ex, ez), 'vehicles', 1);
          destructionFx.spawnExplosion(ex, ey + 0.9, ez, 2.05, 0xff5a24);
          destructionFx.spawnCarExplosionParts(ex, ey + 0.8, ez, colorHex);
          living.spawnShockwave(ex, Math.max(0.2, ey), ez, 16, 0xff5a24);
          living.panicTrafficNear(ex, ez, 120);
          const surfEx = getRoadSurface(ex, ez);
          if (surfEx.onLand && !surfEx.onBridge) {
            spawnGroundCrater(ex, surfEx.y, ez, 3.8, 0.82);
          }
          trauma = Math.min(0.95, trauma + 0.48);
        },
        frameFrustum,
        save.graphics.renderDistance,
        city.isSphereOccluded,
      );
      miniTasks.update(
        dt,
        elapsed,
        player.x,
        player.y,
        player.z,
        (idx, total) => {
          sound.playJump(false);
          addScore(180, 1);
          setBanner(`CHECKPOINT ${idx}/${total}`, 1.2);
        },
        (ev) => {
          addScore(ev.score, 0);
          const serviceRes = applyActOfService(player.chaosHeat);
          player.chaosHeat = serviceRes.nextHeat;
          persistSaveData(save);
          sound.playBioSlam();
          setBanner(
            `SIDE QUEST COMPLETE: ${ev.task.title.toUpperCase()} (${ev.elapsedSec.toFixed(1)}s · +${ev.score})`,
            3.4,
          );
        },
        (failedTask) => {
          setBanner(`TIME EXPIRED: ${failedTask.title.toUpperCase()}`, 2.2);
        },
      );

      // Spawn dynamic defense squads & police interceptors based on villain notoriety
      squadSpawnAcc += dt;
      if (squadSpawnAcc > 9.5 && notoriety >= 1) {
        squadSpawnAcc = 0;
        combat.spawnNotorietySquad(player.x, player.z, notoriety);
      }
      if (earthMode === 'horizon_city' && notoriety >= 1) {
        copInterceptorCd -= dt;
        if (copInterceptorCd <= 0) {
          copInterceptorCd = Math.max(4.5, 11.5 - notoriety * 1.4);
          living.spawnPoliceInterceptor(player.x, player.z, (sx, sz) => {
            combat.spawnSnitchResponse(sx, sz, notoriety);
            setBanner('POLICE INTERCEPTOR SQUAD DEPLOYED!', 2.0);
          });
        }
      }
    }
    craters.update(dt);

    combat.update({
      dt,
      elapsed,
      playerX: player.x,
      playerY: player.y,
      playerZ: player.z,
      playerParryActive: player.parryTimer > 0,
      playerInvuln: player.invulnTimer > 0 || cheats.godMode,
      notoriety,
      frustum: frameFrustum,
      renderDistance: save.graphics.renderDistance,
      onPlayerHit: (dmg, parried, attacker) => {
        player.outOfCombatTimer = 0;
        if (parried) {
          parryFlash = 1.0;
          hitstopTimer = 0.065;
          sound.playParryClang();
          setBanner('PERFECT PARRY COUNTER!', 1.8);
          addScore(350, 4);
          if (attacker) {
            combat.applyAttackToEnemy(attacker, 95, 'parry_counter', player.x, player.z, save.upgrades);
          }
          return;
        }

        // Prototype 2 Temporary Vehicle Armor: Vehicle absorbs all damage until it explodes!
        if (player.drivingVehicle) {
          const v = player.drivingVehicle;
          trauma = Math.min(0.85, trauma + 0.25);
          sound.playHurt();
          const boom = living.damageVehicle(v, dmg * 1.15, 0, 0, 0);
          if (boom) {
            triggerCarExplosionEject(v);
          } else {
            setBanner(`VEHICLE ARMOR ABSORBED HIT (${Math.round(v.hp)}/${v.maxHp})`, 1.1);
          }
          return;
        }
        if (player.pilotingHeli) {
          const h = player.pilotingHeli;
          trauma = Math.min(0.85, trauma + 0.25);
          sound.playHurt();
          const downed = living.damageHelicopter(h, dmg * 1.25);
          if (downed) {
            destructionFx.spawnExplosion(h.x, h.y, h.z, 2.4, 0xff3b5c);
            sound.playExplosion();
            exitVehicleIfAny();
            player.invulnTimer = 1.5;
            setBanner('HELICOPTER DESTROYED — EJECTED INTO FLIGHT!', 2.2);
          } else {
            setBanner(`HELI ARMOR ABSORBED HIT (${Math.round(h.hp)}/${h.maxHp})`, 1.1);
          }
          return;
        }

        let finalDmg = dmg;
        if (isHealing) {
          finalDmg = dmg * 2.0;
          isHealing = false;
          parryHoldSec = 0;
          setBanner('AMBUSHED WHILE HEALING — 2X DAMAGE!', 2.2);
        }
        player.hp = Math.max(0, player.hp - finalDmg);
        damageFlash = 1.0;
        trauma = Math.min(1, trauma + 0.45);
        sound.playHurt();
        if (player.hp <= 0) {
          enterDyingPhase();
        }
      },
      onGravityPull: (pullX, pullZ, strength, subDt) => {
        if (cheats.godMode || phase !== 'playing') return;
        // Gravity-well drag: heavier forms resist more. Flight/boost counterplay.
        const resist = 1 + (formStats().flightMult - 1) * 0.55;
        const drag = strength / resist;
        player.x += pullX * drag * subDt;
        player.z += pullZ * drag * subDt;
        if (!player.isFlying && player.grounded) {
          player.grounded = true;
        }
        trauma = Math.min(0.5, trauma + subDt * 0.12);
      },
      onMissionComplete: (mission) => {
        addScore(mission.rewardScore, 14);
        if (mission.bossKind === 'boss_singularity') {
          startSingularityEndingCutscene();
          return;
        }
        if (!save.completedMissions.includes(mission.id)) {
          save.completedMissions.push(mission.id);
          persistSaveData(save);
        }
        // Defeating SHADOW CEL triggers the live 3D Absorption Cutscene -> SHADOW CEL transformation!
        if (mission.bossKind === 'boss_shadow_cel') {
          startAbsorptionCutscene(mission.spawnX, Math.max(0.5, player.y), mission.spawnZ);
          return;
        }
        setBanner(`CONQUEST COMPLETE: ${mission.title}`, 3.5);
        const next = combat.missions.find((m) => !m.completed);
        if (next) {
          combat.startMission(next.id, false);
        } else {
          phase = 'victory';
          document.exitPointerLock?.();
          syncBodyDataset();
        }
      },
    });
  };

  // =========================================================================
  // CAMERA CHOREOGRAPHY (Title Flyover / 3rd-Person Wall-Safe / 1st-Person / Photo)
  // =========================================================================
  const updateCamera = (dt: number) => {
    if (phase === 'title') {
      // Heroic 3/4 Front-Side Showcase on Right Third: chill suit, visible Pearl-White gauntlets & HD boulevard!
      const sway = Math.sin(elapsed * 0.42) * 0.35;
      villain.root.position.set(SPAWN_X + 1.85, SPAWN_Y, SPAWN_Z);
      villain.updateAnimation({
        dt,
        elapsed,
        animState: 'idle',
        speed: 0,
        vx: 0,
        vy: 0,
        vz: -1.6,
        yaw: -0.38 + Math.sin(elapsed * 0.55) * 0.06,
        pitch: 0,
        floorY: 0,
        grounded: true,
        chargePct: 0,
        isGliding: false,
        isSonicBoom: false,
        isFirstPerson: false,
        isDriving: false,
        parryActive: false,
        laserActive: false,
        meleeTimer: 0,
      });
      camera.position.set(SPAWN_X - 0.95 + sway, 1.68 + Math.sin(elapsed * 0.65) * 0.05, SPAWN_Z + 4.35);
      camera.lookAt(SPAWN_X + 0.48, 1.38, SPAWN_Z - 12);
      return;
    }

    if (phase === 'cutscene') {
      const prog = THREE.MathUtils.clamp(cutsceneTimer / Math.max(0.01, cutsceneDuration), 0, 1);
      if (cutsceneVariant === 'being_ending') {
        being.applyAscensionCamera(camera, prog);
        camPos.copy(camera.position);
        return;
      }
      if (cutsceneVariant === 'singularity_ending') {
        const orbitAngle = player.yaw + 0.35 + prog * Math.PI * 2.1;
        const dist = 5.4 + prog * 18.0;
        const camH = 1.8 + Math.sin(prog * Math.PI) * 5.2 + prog * 3.6;
        const tx = player.renderX + Math.sin(orbitAngle) * dist;
        const ty = player.renderY + camH;
        const tz = player.renderZ + Math.cos(orbitAngle) * dist;
        camPos.lerp(Scratch.v2.set(tx, ty, tz), Math.min(1, dt * 4.5));
        camera.position.copy(camPos);
        camera.lookAt(player.renderX, player.renderY + 1.4, player.renderZ);
        return;
      }
      // Live 3D Orbital Camera around Cel absorbing Shadow Cel into Dark Cel!
      const orbitAngle = player.yaw + 0.55 + prog * Math.PI * 1.45;
      const dist = prog < 0.62 ? 6.8 - prog * 2.2 : 4.2 + (prog - 0.62) * 2.8;
      const camH = prog < 0.62 ? 2.4 + prog * 1.5 : 1.7 + (prog - 0.62) * 2.6;
      const tx = player.renderX + Math.sin(orbitAngle) * dist;
      const ty = player.renderY + camH;
      const tz = player.renderZ + Math.cos(orbitAngle) * dist;
      camPos.lerp(Scratch.v2.set(tx, ty, tz), Math.min(1, dt * 6));
      camera.position.copy(camPos);
      camera.lookAt(player.renderX, player.renderY + 1.32, player.renderZ);
      return;
    }

    if (phase === 'dying') {
      // Dramatic GTA-style slow-mo pull-back & dutch tilt over fallen Cel!
      const prog = THREE.MathUtils.clamp(1 - player.deathTimer / 2.15, 0, 1);
      const pullDist = 5.5 + prog * 6.5;
      const pullAngle = camYaw + prog * 0.45;
      const tx = player.renderX + Math.sin(pullAngle) * pullDist;
      const ty = player.renderY + 2.6 + prog * 3.8;
      const tz = player.renderZ + Math.cos(pullAngle) * pullDist;
      camPos.lerp(Scratch.v2.set(tx, ty, tz), Math.min(1, dt * 4.5));
      camera.position.copy(camPos);
      camera.lookAt(player.renderX, player.renderY + 0.55, player.renderZ);
      camera.rotation.z += prog * 0.14;
      return;
    }

    if (player.photoMode) {
      rctx.photoControls.target.set(player.x, player.y + 1.2, player.z);
      rctx.photoControls.update();
      return;
    }

    // Soft lock-on camera assist (supports enemies AND patrol helicopters!)
    const lockPos =
      combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0
        ? combat.lockedTarget
        : player.lockedHeli && !player.lockedHeli.destroyed && !player.lockedHeli.hijacked
          ? player.lockedHeli
          : null;
    if (lockPos) {
      const dx = lockPos.x - player.x;
      const dz = lockPos.z - player.z;
      const targetYaw = Math.atan2(-dx, -dz);
      let diff = targetYaw - camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      // Gentle lock-on assist only when target is reasonably in front so player can easily look away to untarget!
      if (Math.abs(diff) < 0.85) {
        camYaw += diff * Math.min(1, dt * 3.2);
      }
    }

    const totalSpd = Math.hypot(player.vx, player.vy, player.vz);
    const baseFov = save.graphics.fov;
    const desiredFov = THREE.MathUtils.clamp(baseFov + Math.max(0, totalSpd - 14) * 0.3, baseFov, Math.min(144, baseFov + 18));
    if (Math.abs(camera.fov - desiredFov) > 0.1) {
      camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }

    const targetLookOffset = computeCameraLookOffsetRad({
      inVehicle: Boolean(player.drivingVehicle || player.pilotingHeli),
      leftHeld: keysHeld.has(save.keybinds.vehLookLeft),
      rightHeld: keysHeld.has(save.keybinds.vehLookRight),
      lookBehindHeld: keysHeld.has(save.keybinds.lookBehind),
    });
    const lookBlend = Math.min(1, dt * 16);
    camLookOffset += (targetLookOffset - camLookOffset) * lookBlend;
    if (Math.abs(targetLookOffset - camLookOffset) < 0.008) camLookOffset = targetLookOffset;
    const viewYaw = camYaw + camLookOffset;

    if (player.isFirstPerson && !player.drivingVehicle && !player.pilotingHeli) {
      camera.position.set(player.renderX, player.renderY + 1.66, player.renderZ);
      Scratch.e1.set(-camPitch, viewYaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(Scratch.e1);
    } else {
      const dist = player.pilotingHeli
        ? 14
        : player.drivingVehicle
          ? 9.2
          : player.isFlying
            ? 6.6
            : player.isSwinging
              ? 6.4
              : 5.2;
      const shoulderOffset =
        player.isFlying || player.isSwinging || player.drivingVehicle || player.pilotingHeli ? 0 : 0.58;
      const anchorX = player.renderX + Math.cos(viewYaw) * shoulderOffset;
      const anchorY = player.renderY + (player.pilotingHeli ? 2.6 : 1.65);
      const anchorZ = player.renderZ - Math.sin(viewYaw) * shoulderOffset;

      const cosP = Math.cos(camPitch);
      let desX = anchorX + Math.sin(viewYaw) * cosP * dist;
      let desY = anchorY + Math.sin(camPitch) * dist + 0.5;
      let desZ = anchorZ + Math.cos(viewYaw) * cosP * dist;

      // Wall pull-in raycast & floor clamp on Earth / Landed Planets (skip in deep cosmic space!)
      if (!inSpace || planetaryWorld.isActive()) {
        if (!planetaryWorld.isActive()) {
          const hit = grid.raycastSegment(anchorX, anchorY, anchorZ, desX, desY, desZ, 0.2, 0.2, 0.2);
          if (hit) {
            const pull = Math.max(0.18, hit.t - 0.08);
            desX = anchorX + (desX - anchorX) * pull;
            desY = anchorY + (desY - anchorY) * pull;
            desZ = anchorZ + (desZ - anchorZ) * pull;
          }
        }

        const floorCam = getActiveEarthFloor(desX, desZ).y + 0.65;
        if (desY < floorCam) desY = floorCam;
      }

      const dampRate =
        Math.abs(camLookOffset) > 0.05 || Math.abs(targetLookOffset) > 0.05
          ? 28
          : player.isSwinging || player.launchKickTimer > 0
            ? 22
            : 13;
      const damp = 1 - Math.exp(-dampRate * dt);
      camPos.lerp(Scratch.v2.set(desX, desY, desZ), damp);
      camLook.lerp(Scratch.v3.set(anchorX - Math.sin(viewYaw) * 8, anchorY - Math.sin(camPitch) * 6, anchorZ - Math.cos(viewYaw) * 8), damp);

      const gasSpec = planetaryWorld.isActive() ? planetaryWorld.getSpec() : null;
      if (gasSpec?.mode === 'gas' && !player.isFirstPerson) {
        // Gas giants have no horizon to frame. Put the camera above Cel and
        // aim it straight into the plasma core so the blinding light dominates.
        const coreScale = Math.max(300, gasSpec.coreRadius);
        camPos.set(
          player.renderX,
          player.renderY + coreScale * 0.16,
          player.renderZ + coreScale * 0.28,
        );
        camLook.set(0, gasSpec.coreCenterY, 0);
      }

      camera.position.copy(camPos);
      camera.lookAt(camLook);
    }

    // Heavy multi-frequency trauma^2 directional camera shake + roll from DestructionFx!
    const dShake = destructionFx.sampleCameraShake(elapsed);
    if (dShake.ox !== 0 || dShake.oy !== 0 || dShake.roll !== 0) {
      camera.position.x += dShake.ox;
      camera.position.y += dShake.oy;
      camera.position.z += dShake.oz;
      camera.rotation.z += dShake.roll;
    }
    if (trauma > 0.001) {
      const shake = trauma * trauma;
      camera.position.x += (Math.random() - 0.5) * shake * 0.55;
      camera.position.y += (Math.random() - 0.5) * shake * 0.45;
      trauma = Math.max(0, trauma - dt * 2.1);
    }
  };

  // =========================================================================
  // TOP-RIGHT GTA CIRCULAR MINIMAP RADAR RENDERER (Cached offscreen backdrop!)
  // =========================================================================
  const MINIMAP_WORLD_SPAN = 1440;
  const MINIMAP_SCALE = 0.26;
  const MINIMAP_STATIC_SCALE = 0.72;
  const MINIMAP_ZOOM_SCALES = [1, 1.55, 2.25, 3.2];
  const MINIMAP_BUF_SIZE = Math.ceil(MINIMAP_WORLD_SPAN * MINIMAP_STATIC_SCALE);
  const minimapStaticCanvas = document.createElement('canvas');
  minimapStaticCanvas.width = MINIMAP_BUF_SIZE;
  minimapStaticCanvas.height = MINIMAP_BUF_SIZE;
  (() => {
    const sctx = minimapStaticCanvas.getContext('2d');
    if (!sctx) return;
    const mid = MINIMAP_BUF_SIZE * 0.5;
    const S = MINIMAP_STATIC_SCALE;
    sctx.translate(mid, mid);
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    const drawIsland = (minX: number, maxX: number, minZ: number, maxZ: number, fill: string) => {
      sctx.fillStyle = fill;
      sctx.fillRect(minX * S, minZ * S, (maxX - minX) * S, (maxZ - minZ) * S);
    };
    drawIsland(-248, 248, -248, 248, '#1a1b2e');
    drawIsland(350, 670, -225, 225, '#251c36');
    drawIsland(-670, -350, -225, 225, '#192924');
    drawIsland(-230, 230, 350, 620, '#222430');
    drawIsland(-240, 240, -670, -350, '#2c221b');

    sctx.fillStyle = '#4c5472';
    sctx.fillRect(220 * S, -14 * S, 160 * S, 28 * S);
    sctx.fillRect(-380 * S, -14 * S, 160 * S, 28 * S);
    sctx.fillRect(-15 * S, 220 * S, 30 * S, 160 * S);
    sctx.fillStyle = '#8b6a3e';
    sctx.fillRect(-14 * S, -380 * S, 28 * S, 160 * S);

    sctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
    sctx.lineWidth = 4 * (S / MINIMAP_SCALE);
    for (const ax of [-120, 0, 120]) {
      sctx.beginPath();
      sctx.moveTo(ax * S, -248 * S);
      sctx.lineTo(ax * S, 248 * S);
      sctx.stroke();
    }
    for (const az of [-120, 0, 120]) {
      sctx.beginPath();
      sctx.moveTo(-248 * S, az * S);
      sctx.lineTo(248 * S, az * S);
      sctx.stroke();
    }
    sctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
    sctx.beginPath();
    sctx.moveTo(0, -670 * S);
    sctx.lineTo(0, -350 * S);
    sctx.stroke();
    for (const oz of [-485, -595]) {
      sctx.beginPath();
      sctx.moveTo(-180 * S, oz * S);
      sctx.lineTo(180 * S, oz * S);
      sctx.stroke();
    }
    sctx.fillStyle = 'rgba(203, 213, 225, 0.14)';
    for (const b of city.buildingFootprints) {
      sctx.fillRect(
        (b.x - b.w * 0.5) * S,
        (b.z - b.d * 0.5) * S,
        b.w * S,
        b.d * S,
      );
    }
  })();

  const drawMinimap = (blips: MinimapBlip[], isOffEarth = lastMinimapOffEarth) => {
    lastMinimapBlips = blips;
    lastMinimapOffEarth = isOffEarth;
    const canvas = minimapCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = w * 0.47;

    const cosmicSpaceRadar = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive;
    const planetSurfaceRadar = inSpace && planetaryWorld.isActive();
    const arenaRadar = combat.singularityArenaActive;
    const proceduralRadar = !inSpace && earthMode === 'procedural_earth';
    const zoomScale = MINIMAP_ZOOM_SCALES[minimapZoomLevel] ?? 1;
    const scale =
      (cosmicSpaceRadar
        ? 0.0042
        : planetSurfaceRadar
          ? 0.14
          : arenaRadar
            ? 0.55
            : MINIMAP_SCALE) * zoomScale;

    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    if (cosmicSpaceRadar) {
      ctx.fillStyle = '#050713';
      ctx.fillRect(0, 0, w, h);
    } else if (planetSurfaceRadar) {
      ctx.fillStyle = '#0c1528';
      ctx.fillRect(0, 0, w, h);
    } else if (arenaRadar) {
      ctx.fillStyle = '#14061e';
      ctx.fillRect(0, 0, w, h);
    } else if (proceduralRadar) {
      ctx.fillStyle = '#0b1e1b';
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#090e1c';
      ctx.fillRect(0, 0, w, h);
    }

    // Rotate map by camera yaw so "up" is always where Cel is looking
    ctx.translate(cx, cy);
    ctx.rotate(camYaw);

    if (cosmicSpaceRadar) {
      // Cosmic orbital rings & nearby stars / planets / black holes on deep space radar!
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.lineWidth = 1;
      for (const ringR of [r * 0.36, r * 0.72]) {
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (const body of cosmic.bodies) {
        if (body.shattered) continue;
        let bx = (body.pos.x - player.x) * scale;
        let bz = (body.pos.z - player.z) * scale;
        const bDist = Math.hypot(bx, bz);
        if (bDist > r - 6) {
          if (body.kind === 'earth' || body.kind === 'star' || body.kind === 'blackhole') {
            bx = (bx / bDist) * (r - 6);
            bz = (bz / bDist) * (r - 6);
          } else {
            continue;
          }
        }
        ctx.beginPath();
        if (body.kind === 'blackhole') {
          ctx.fillStyle = '#c084fc';
          ctx.arc(bx, bz, 4.6, 0, Math.PI * 2);
        } else if (body.kind === 'star') {
          ctx.fillStyle = '#fde047';
          ctx.arc(bx, bz, 4.5, 0, Math.PI * 2);
        } else if (body.isEarth) {
          ctx.fillStyle = '#38bdf8';
          ctx.arc(bx, bz, 4.4, 0, Math.PI * 2);
        } else {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
          ctx.arc(bx, bz, 2.8, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    } else if (planetSurfaceRadar || proceduralRadar) {
      // Terrain sector radar grid + Horizon City return link
      const gridStep = 18;
      const offX = ((-player.x * scale) % gridStep + gridStep) % gridStep;
      const offY = ((-player.z * scale) % gridStep + gridStep) % gridStep;
      ctx.strokeStyle = planetSurfaceRadar ? 'rgba(56, 189, 248, 0.18)' : 'rgba(52, 211, 153, 0.16)';
      ctx.lineWidth = 1;
      for (let gx = -r + offX; gx <= r; gx += gridStep) {
        ctx.beginPath();
        ctx.moveTo(gx, -r);
        ctx.lineTo(gx, r);
        ctx.stroke();
      }
      for (let gy = -r + offY; gy <= r; gy += gridStep) {
        ctx.beginPath();
        ctx.moveTo(-r, gy);
        ctx.lineTo(r, gy);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
      ctx.stroke();
    } else if (arenaRadar) {
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(-player.x * scale, -player.z * scale, 48 * scale, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const mapSize = MINIMAP_WORLD_SPAN * scale;
      ctx.drawImage(
        minimapStaticCanvas,
        -mapSize * 0.5 - player.x * scale,
        -mapSize * 0.5 - player.z * scale,
        mapSize,
        mapSize,
      );
    }

    // Blips (enemies, boss, police, objective, side quest checkpoints)
    for (const blip of blips) {
      let dx = (blip.x - player.x) * scale;
      let dy = (blip.z - player.z) * scale;
      const dist = Math.hypot(dx, dy);
      if (blip.kind === 'objective' || blip.kind === 'boss' || blip.kind === 'checkpoint') {
        if (dist > r - 7) {
          dx = (dx / dist) * (r - 7);
          dy = (dy / dist) * (r - 7);
        }
      } else if (dist > r - 4) {
        continue;
      }

      ctx.beginPath();
      ctx.lineWidth = 1.35;
      if (blip.kind === 'boss') {
        ctx.fillStyle = '#ff2b57';
        ctx.strokeStyle = '#ffe4e6';
        for (let p = 0; p < 5; p++) {
          const a = -Math.PI / 2 + (p / 5) * Math.PI * 2;
          const a2 = a + Math.PI / 5;
          ctx.lineTo(dx + Math.cos(a) * 6, dy + Math.sin(a) * 6);
          ctx.lineTo(dx + Math.cos(a2) * 2.7, dy + Math.sin(a2) * 2.7);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (blip.kind === 'checkpoint') {
        ctx.fillStyle = '#22d3ee';
        ctx.strokeStyle = '#ecfeff';
        ctx.rect(dx - 3.6, dy - 3.6, 7.2, 7.2);
        ctx.fill();
        ctx.stroke();
      } else if (blip.kind === 'objective') {
        ctx.fillStyle = isOffEarth ? '#38bdf8' : '#f59e0b';
        ctx.strokeStyle = '#fff7ed';
        ctx.moveTo(dx, dy - 6.2);
        ctx.lineTo(dx + 5.4, dy + 4.8);
        ctx.lineTo(dx - 5.4, dy + 4.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (blip.kind === 'enemy') {
        ctx.fillStyle = '#fb7185';
        ctx.strokeStyle = '#ffe4e6';
        ctx.moveTo(dx, dy - 4.4);
        ctx.lineTo(dx + 4.4, dy);
        ctx.lineTo(dx, dy + 4.4);
        ctx.lineTo(dx - 4.4, dy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (blip.kind === 'police') {
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#e0f2fe';
        ctx.arc(dx, dy, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (blip.kind === 'heli') {
        ctx.fillStyle = '#c084fc';
        ctx.strokeStyle = '#f5d0fe';
        ctx.moveTo(dx, dy - 5);
        ctx.lineTo(dx + 5, dy + 3.5);
        ctx.lineTo(dx - 5, dy + 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (blip.kind === 'vehicle') {
        ctx.fillStyle = 'rgba(226,232,240,0.72)';
        ctx.rect(dx - 3.2, dy - 1.8, 6.4, 3.6);
        ctx.fill();
      } else if (blip.kind === 'task') {
        ctx.fillStyle = '#fde047';
        ctx.arc(dx, dy, 2.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(226,232,240,0.5)';
        ctx.arc(dx, dy, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // Player chevron arrow in center
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(5, 5.5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Outer metallic ring + North indicator
    ctx.strokeStyle = isOffEarth ? 'rgba(56, 189, 248, 0.7)' : 'rgba(196, 138, 255, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    const nx = cx + Math.sin(camYaw) * (r - 8);
    const ny = cy - Math.cos(camYaw) * (r - 8);
    ctx.fillStyle = '#ff3b5c';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
  };

  // =========================================================================
  // HUD SNAPSHOT EMITTER (~12Hz throttled so React stays feather-light)
  // =========================================================================
  const computeSunGlare = (cosmicSpaceView: boolean): SunGlareInfo => {
    const dir = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const sunDir = Scratch.v2;
    let source: SunGlareInfo['source'] = cosmicSpaceView
      ? 'space'
      : planetaryWorld.isActive()
        ? 'planet'
        : 'earth';
    let intensity = 0;
    if (cosmicSpaceView) {
      let star: CosmicBody | null = null;
      for (const b of cosmic.bodies) {
        if (b.shattered || b.kind !== 'star') continue;
        if (!star || camera.position.distanceToSquared(b.pos) < camera.position.distanceToSquared(star.pos)) {
          star = b;
        }
      }
      if (!star) return { visible: false, x: 0.5, y: 0.5, intensity: 0, source };
      sunDir.copy(star.pos).sub(camera.position).normalize();
      const dist = camera.position.distanceTo(star.pos);
      const hit = cosmic.raycastBodies(camera.position, sunDir, Math.max(1, dist - star.radius * 0.8), 0.96);
      if (hit && hit.body !== star) {
        return { visible: false, x: 0.5, y: 0.5, intensity: 0, source };
      }
      intensity = 1.05;
    } else {
      sunDir.copy(atmosphere.sunLight.position).sub(camera.position).normalize();
      let occluded = false;
      if (planetaryWorld.isActive()) {
        for (let d = 16; d <= 460; d += 16) {
          const sx = camera.position.x + sunDir.x * d;
          const sy = camera.position.y + sunDir.y * d;
          const sz = camera.position.z + sunDir.z * d;
          if (sy < planetaryWorld.sampleHeight(sx, sz) + 0.8) {
            occluded = true;
            break;
          }
        }
      } else if (earthMode === 'procedural_earth' && proceduralEarth.isActive()) {
        for (let d = 12; d <= 320; d += 12) {
          const sx = camera.position.x + sunDir.x * d;
          const sy = camera.position.y + sunDir.y * d;
          const sz = camera.position.z + sunDir.z * d;
          if (sy < proceduralEarth.sampleHeight(sx, sz) + 0.65) {
            occluded = true;
            break;
          }
        }
      } else {
        const end = ScratchingSunEnd.copy(camera.position).addScaledVector(sunDir, 380);
        const hit = grid.raycastSegment(
          camera.position.x,
          camera.position.y,
          camera.position.z,
          end.x,
          end.y,
          end.z,
          0.25,
          0.25,
          0.25,
        );
        if (hit && hit.t < 1) occluded = true;
      }
      if (occluded) return { visible: false, x: 0.5, y: 0.5, intensity: 0, source };
      intensity = 0.92;
    }

    const dot = sunDir.dot(dir);
    if (dot <= 0.01) return { visible: false, x: 0.5, y: 0.5, intensity: 0, source };
    const projected = Scratch.v3.copy(camera.position).addScaledVector(sunDir, 1600).project(camera);
    if (projected.z <= -1 || projected.z >= 1) {
      return { visible: false, x: 0.5, y: 0.5, intensity: 0, source };
    }
    const x = projected.x * 0.5 + 0.5;
    const y = -projected.y * 0.5 + 0.5;
    if (x < -0.25 || x > 1.25 || y < -0.25 || y > 1.25) {
      return { visible: false, x: 0.5, y: 0.5, intensity: 0, source };
    }
    return {
      visible: true,
      x: THREE.MathUtils.clamp(x, 0, 1),
      y: THREE.MathUtils.clamp(y, 0, 1),
      intensity: Math.min(1.25, intensity + Math.max(0, dot - 0.55) * 0.2),
      source,
    };
  };

  const ScratchingSunEnd = new THREE.Vector3();

  const emitHud = () => {
    hudEmitCount++;
    const blips: MinimapBlip[] = [];
    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      blips.push({ x: e.x, z: e.z, kind: e.isBoss ? 'boss' : 'enemy' });
    }
    for (const v of living.vehicles) {
      if (v.destroyed || v.hijacked) continue;
      if (v.kind === 'police') blips.push({ x: v.x, z: v.z, kind: 'police' });
    }
    for (const h of living.helicopters) {
      if (!h.destroyed && !h.hijacked) blips.push({ x: h.x, z: h.z, kind: 'heli' });
    }

    const activeM = combat.activeMission;
    const shadowCelDone =
      combat.missions.some((m) => m.bossKind === 'boss_shadow_cel' && m.completed) ||
      formPowersActive() ||
      Boolean(save.darkCelUnlocked) ||
      Boolean(save.shadowCelUnlocked);
    const activeVillain = currentVillainDef();

    let nearestHostilePos: { x: number; y: number; z: number; name?: string } | null = null;
    let bestHostileDist = Infinity;
    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0 || e.isBoss) continue;
      const d = Math.hypot(e.x - player.x, e.z - player.z);
      if (d < bestHostileDist) {
        bestHostileDist = d;
        nearestHostilePos = { x: e.x, y: e.y + e.height * 0.7, z: e.z, name: e.name };
      }
    }
    let nearestIntactBuildingPos: { x: number; y: number; z: number } | null = null;
    let bestBldDist = Infinity;
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      const d = Math.hypot(b.x - player.x, b.z - player.z);
      if (d < bestBldDist) {
        bestBldDist = d;
        nearestIntactBuildingPos = { x: b.x, y: Math.min(48, Math.max(12, b.h * 0.5)), z: b.z };
      }
    }
    const singularityBoss = combat.enemies.find((e) => e.kind === 'boss_singularity' && !e.dead);

    let earthMissionForObjective: { title: string; spawnX: number; spawnZ: number } | null = null;
    let earthMissionY = 8;
    if (activeM && !activeM.completed) {
      const boss = combat.enemies.find((e) => e.isBoss && e.missionId === activeM.id && !e.dead);
      earthMissionForObjective = {
        title: activeM.bossName,
        spawnX: boss ? boss.x : activeM.spawnX,
        spawnZ: boss ? boss.z : activeM.spawnZ,
      };
      if (boss) earthMissionY = boss.y + boss.height + 1.5;
    }

    const resolvedObj = resolvePostShadowCelObjective({
      earthMode,
      inSpace,
      landedPlanetId,
      singularityArenaActive: combat.singularityArenaActive,
      playerX: player.x,
      playerZ: player.z,
      activeEarthMission: earthMissionForObjective,
      villainArcActive: shadowCelDone,
      villainChapterDef: shadowCelDone ? activeVillain : null,
      spaceBodies: cosmic.bodies.map((b) => ({
        id: b.id,
        name: b.name,
        category: b.categoryTag ?? b.kind,
        x: b.pos.x,
        y: b.pos.y,
        z: b.pos.z,
        sliced: b.sliced,
        shattered: b.shattered,
        isLandable: b.canLand,
      })),
      nearestHostilePos,
      nearestIntactBuildingPos,
      singularityBossPos: singularityBoss
        ? { x: singularityBoss.x, y: singularityBoss.y + singularityBoss.height * 0.65, z: singularityBoss.z }
        : null,
    });

    const objective = { active: false, x: 0.5, y: 0.5, distance: 0, label: '', isOffEarth: false };
    if (resolvedObj.active && !edgeArenaActive) {
      const targetY =
        earthMissionForObjective && !inSpace && !resolvedObj.isOffEarth ? earthMissionY : resolvedObj.y;
      blips.push({ x: resolvedObj.x, z: resolvedObj.z, kind: 'objective' });
      const dist = Math.hypot(resolvedObj.x - player.x, targetY - player.y, resolvedObj.z - player.z);
      Scratch.v4.set(resolvedObj.x, targetY, resolvedObj.z).project(camera);
      let sx = (Scratch.v4.x + 1) * 0.5;
      let sy = (-Scratch.v4.y + 1) * 0.5;
      if (Scratch.v4.z > 1) {
        sx = 1 - sx;
        sy = 0.84;
      }
      objective.active = true;
      objective.x = THREE.MathUtils.clamp(sx, 0.06, 0.94);
      objective.y = THREE.MathUtils.clamp(sy, 0.1, 0.86);
      objective.distance = Math.round(dist);
      objective.label = resolvedObj.label;
      objective.isOffEarth = resolvedObj.isOffEarth;
    }

    const lockOn: LockOnScreenInfo = { active: false, x: 0.5, y: 0.5, label: '', hpPct: 100, telegraph: 'none' };
    if (combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0) {
      const lt = combat.lockedTarget;
      Scratch.v5.set(lt.x, lt.y + lt.height * 0.65, lt.z).project(camera);
      if (Scratch.v5.z >= -1 && Scratch.v5.z <= 1) {
        lockOn.active = true;
        lockOn.x = THREE.MathUtils.clamp((Scratch.v5.x + 1) * 0.5, 0.05, 0.95);
        lockOn.y = THREE.MathUtils.clamp((-Scratch.v5.y + 1) * 0.5, 0.08, 0.9);
        lockOn.label = lt.name;
        lockOn.hpPct = Math.max(0, Math.round((lt.hp / lt.maxHp) * 100));
        lockOn.telegraph = lt.telegraph;
      }
    } else if (player.lockedHeli && !player.lockedHeli.destroyed && !player.lockedHeli.hijacked) {
      const lh = player.lockedHeli;
      Scratch.v5.set(lh.x, lh.y, lh.z).project(camera);
      if (Scratch.v5.z >= -1 && Scratch.v5.z <= 1) {
        lockOn.active = true;
        lockOn.x = THREE.MathUtils.clamp((Scratch.v5.x + 1) * 0.5, 0.05, 0.95);
        lockOn.y = THREE.MathUtils.clamp((-Scratch.v5.y + 1) * 0.5, 0.08, 0.9);
        lockOn.label = 'PATROL HELICOPTER';
        lockOn.hpPct = Math.max(0, Math.round((lh.hp / Math.max(1, lh.maxHp)) * 100));
        lockOn.telegraph = 'none';
      }
    }

    const activeMiniTask = miniTasks.getActiveHud();
    if (activeMiniTask) {
      blips.push({ x: activeMiniTask.targetX, z: activeMiniTask.targetZ, kind: 'checkpoint' });
    }

    drawMinimap(blips, objective.isOffEarth);

    // Dynamic rebound / platform-aware interaction label for ALL context prompts!
    const actKey = formatKeybindLabel(save.keybinds.hijack);
    const mobileActive = isMobileInputActive();
    const actPrompt = mobileActive ? 'ACT BUTTON' : `[${actKey}]`;
    const notorietyNow = computeNotorietyStars(player.chaosHeat);
    let serviceAvailable = false;
    let promptText = '';
    if (player.drivingVehicle || player.pilotingHeli) {
      promptText = player.pilotingHeli
        ? mobileActive
          ? `${actPrompt} TO EXIT HELICOPTER`
          : `LMB ROCKETS · RMB BIG MISSILE · ${actPrompt} EXIT`
        : `${actPrompt} TO EXIT VEHICLE`;
    } else {
      if (activeM && !activeM.completed && !combat.missionEngaged) {
        if (Math.hypot(activeM.spawnX - player.x, activeM.spawnZ - player.z) < 20) {
          promptText = `${actPrompt} TO START MISSION: ${activeM.title}`;
        }
      }
      if (!promptText) {
        for (const h of living.helicopters) {
          if (!h.destroyed && Math.hypot(h.x - player.x, h.y - player.y, h.z - player.z) < 12) {
            promptText = `${actPrompt} TO HIJACK HELICOPTER`;
            break;
          }
        }
      }
      if (!promptText) {
        for (const v of living.vehicles) {
          if (!v.destroyed && Math.hypot(v.x - player.x, v.y - player.y, v.z - player.z) < 7.5) {
            promptText = `${actPrompt} TO ENTER ${v.kind.toUpperCase()}`;
            break;
          }
        }
      }
      if (!promptText) {
        const nearTask = miniTasks.getNearestStartBeacon(player.x, player.z, 11);
        if (nearTask) {
          promptText = `${actPrompt} TO START SIDE QUEST: ${nearTask.title.toUpperCase()}`;
        }
      }
      if (!promptText && notorietyNow >= 1) {
        for (const p of living.pedestrians) {
          if (
            !p.consumed &&
            (p.aiState === 'panic_flee' || p.aiState === 'snitch_call' || p.aiState === 'watch') &&
            Math.hypot(p.x - player.x, p.z - player.z) < 16
          ) {
            serviceAvailable = true;
            promptText = `${actPrompt} ACT OF SERVICE — CALM CITIZENS (-1 STAR)`;
            break;
          }
        }
      }
    }

    const totalSpd = Math.hypot(player.vx, player.vy, player.vz);
    const district: DistrictId = edgeArenaActive
      ? 'THE EDGE OF THE UNIVERSE'
      : inSpace
        ? 'DEEP SPACE'
        : player.y > 260
          ? 'STRATOSPHERE'
          : getDistrictAt(player.x, player.z);
    const interior = inSpace ? null : city.getInteriorAt(player.x, player.y, player.z);
    const vehicleHp = player.pilotingHeli
      ? Math.max(0, Math.round(player.pilotingHeli.hp))
      : player.drivingVehicle
        ? Math.max(0, Math.round(player.drivingVehicle.hp))
        : 0;
    const vehicleMaxHp = player.pilotingHeli
      ? player.pilotingHeli.maxHp
      : player.drivingVehicle
        ? player.drivingVehicle.maxHp
        : 0;

    const cutProg = phase === 'cutscene' ? THREE.MathUtils.clamp(cutsceneTimer / Math.max(0.01, cutsceneDuration), 0, 1) : 0;
    const cutsceneInfo: CutsceneState =
      cutsceneVariant === 'being_ending'
        ? {
            active: phase === 'cutscene',
            variant: 'being_ending',
            title:
              cutProg < 0.3
                ? 'THE FINAL HORIZON'
                : cutProg < 0.56
                  ? 'ABSORPTION OF THE END'
                  : cutProg < 0.82
                    ? 'THE CELESTIAL CEL'
                    : 'TOTAL CREATION',
            subtitle:
              cutProg < 0.3
                ? 'The Being of the End raises its hand — a galaxy dies in its palm...'
                : cutProg < 0.56
                  ? 'Cel reaches through the event horizon and absorbs the sovereign of endings.'
                  : cutProg < 0.82
                    ? 'The camera pulls beyond the last star. A transformed Cel cradles the entire universe.'
                    : 'THE CELESTIAL CEL HOLDS CREATION ITSELF — TOTAL CREATION UNLOCKED.',
            progress: cutProg,
          }
        : cutsceneVariant === 'singularity_ending'
        ? {
            active: phase === 'cutscene',
            variant: 'singularity_ending',
            title:
              cutProg < 0.28
                ? 'EVENT HORIZON FRACTURE'
                : cutProg < 0.58
                  ? 'COSMIC CONTAINMENT SURGE'
                  : cutProg < 0.85
                    ? 'SINGULARITY SEALED'
                    : 'SOVEREIGN OF SPACE & TIME',
            subtitle:
              cutProg < 0.28
                ? 'Singularity collapses into pure gravitational light as Cel holds fast...'
                : cutProg < 0.58
                  ? 'The accretion halo rings around Cel — rewriting universal physics!'
                  : cutProg < 0.85
                    ? 'Horizon storms quiet across Andromeda and the Solar System alike.'
                    : 'CEL EMERGES UNBOWED — +100,000 CC & ETERNAL COSMIC DOMINION.',
            progress: cutProg,
          }
        : {
            active: phase === 'cutscene',
            variant: 'absorption',
            title: cutProg < 0.62 ? 'SHADOW ABSORPTION' : 'DARK CEL AWAKENED',
            subtitle:
              cutProg < 0.34
                ? 'Shadow Cel fractures — her obsidian core surges into Cel...'
                : cutProg < 0.62
                  ? 'Two mirror gods fuse into a single cosmic singularity!'
                  : 'DARK CEL RISES — SOAR ABOVE THE CLOUDS TO RULE THE COSMOS.',
            progress: cutProg,
          };

    const cosmicSpaceView = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive && !edgeArenaActive;
    const spaceFlightView = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive;
    const spaceLabels = cosmicSpaceView
      ? cosmic.getProjectedLabels(
          camera,
          renderer.domElement.clientWidth || window.innerWidth,
          renderer.domElement.clientHeight || window.innerHeight,
          Scratch.v2.set(player.x, player.y, player.z),
        )
      : [];
    const spaceWaypoints: SpaceWaypoint[] = inSpace
      ? cosmic.getWaypoints(Scratch.v2.set(player.x, player.y, player.z))
      : [];
    if (beingEndUnlocked) {
      spaceWaypoints.push({
        id: 'edge_of_universe',
        name: 'THE EDGE OF THE UNIVERSE',
        category: 'edge',
        distance: Math.max(
          0,
          Math.round(
            Math.hypot(
              player.x - EDGE_OF_UNIVERSE_POS.x,
              player.y - EDGE_OF_UNIVERSE_POS.y,
              player.z - EDGE_OF_UNIVERSE_POS.z,
            ),
          ),
        ),
        x: EDGE_OF_UNIVERSE_POS.x,
        y: EDGE_OF_UNIVERSE_POS.y,
        z: EDGE_OF_UNIVERSE_POS.z,
      });
    }
    const whiteHoleInfo = cosmic.getWhiteHole();

    const activeVillainDef = currentVillainDef();
    const nearestCosmicBody = nearestPlanetId ? cosmic.getBodyById(nearestPlanetId) : null;
    const insideGasRing =
      cosmicSpaceView &&
      nearestCosmicBody?.kind === 'gas' &&
      nearestCosmicBody.ringMesh &&
      camera.position.distanceTo(nearestCosmicBody.pos) < nearestCosmicBody.radius * 2.7
        ? {
            name: nearestCosmicBody.name,
            intensity: Math.max(
              0.2,
              Math.min(
                1,
                1 -
                  camera.position.distanceTo(nearestCosmicBody.pos) /
                    Math.max(1, nearestCosmicBody.radius * 2.7),
              ),
            ),
          }
        : null;

    syncBodyDataset();

    onHudUpdate({
      phase,
      transitionVeil,
      transitionLabel,
      sunGlare: edgeArenaActive
        ? { visible: false, x: 0.5, y: 0.5, intensity: 0, source: 'space' }
        : computeSunGlare(cosmicSpaceView),
      insideGasRing,
      gasInteriorName: gasInteriorBodyId
        ? cosmic.getBodyById(gasInteriorBodyId)?.name ?? ''
        : '',
      fps: Math.max(1, Math.round(fpsSmooth)),
      hp: Math.round(player.hp),
      maxHp: player.maxHp,
      surge: Math.round(player.surge),
      maxSurge: player.maxSurge,
      score: player.score,
      bestScore: save.bestScore,
      chaosPoints: save.chaosPoints,
      combo: player.combo,
      comboTimer: player.comboTimer,
      notoriety: notorietyNow,
      speedMph: Math.round(totalSpd * 2.237),
      altitudeM: cosmicSpaceView
        ? Math.max(0, Math.round((Math.hypot(player.x, player.y + 560, player.z) - 420) * 12))
        : Math.max(0, Math.round(player.y)),
      district,
      interiorName: interior?.name ?? null,
      animState: player.animState,
      isGrounded: player.grounded,
      isFlying: player.isFlying,
      isSwinging: player.isSwinging,
      isGliding: player.isGliding,
      isWallRunning: player.isWallRunning,
      isFirstPerson: player.isFirstPerson,
      isDriving: Boolean(player.drivingVehicle || player.pilotingHeli),
      isPilotingHeli: Boolean(player.pilotingHeli),
      vehicleLabel: player.pilotingHeli ? 'ASSAULT HELI' : player.drivingVehicle ? player.drivingVehicle.kind.toUpperCase() : '',
      vehicleHp,
      vehicleMaxHp,
      heliBigMissileCd: player.heliBigMissileCd,
      heliBigMissileMaxCd: 3.5,
      superLaserCharge: player.superLaserCharge,
      superLaserActive: player.superLaserFireTimer > 0,
      superLaserUnlocked: Boolean(save.superLaserUnlocked) || cheats.unlimitedCc,
      superLaserEligible: Boolean(save.shadowCelUnlocked),
      superLaserUnlockCost: SUPER_LASER_UNLOCK_COST,
      deathProgress: phase === 'dying' ? THREE.MathUtils.clamp(1 - player.deathTimer / 2.15, 0, 1) : 0,
      missionEngaged: combat.missionEngaged,
      serviceAvailable,
      isSonicBoom: player.isFlying && totalSpd > 44,
      atmosphere: atmosphere.preset,
      weather: weather.current,
      weatherAuto: weather.autoCycle,
      quality: save.quality,
      graphics: { ...save.graphics },
      mobileControlsMode: save.mobileControlsMode,
      mobileInputActive: mobileActive,
      mobileHudLayout: sanitizeMobileHudLayout(save.mobileHudLayout),
      screenOrientation: save.screenOrientation ?? 'auto',
      mobileWizardCompleted: Boolean(save.mobileWizardCompleted),
      autoHideHud: typeof save.autoHideHud === 'boolean' ? save.autoHideHud : false,
      hudAlwaysShow: sanitizeHudAlwaysShow(save.hudAlwaysShow),
      difficulty: save.difficulty,
      keybinds: { ...save.keybinds },
      physicsEngine: rapier.isWasmReady ? 'rapier3d-wasm' : 'fallback',
      panickedNpcCount: living.panickedCount,
      muted: sound.muted,
      photoMode: player.photoMode,
      chargePct: Math.min(1, player.chargeTime / 0.85),
      cooldowns: {
        laserHeat: Math.round(player.laserHeat),
        laserOverheated: player.laserOverheated,
        laserActive: player.laserActive,
        superLaserCd: player.cdSuperLaser,
        superLaserMaxCd: 9.0,
        tendrils: player.cdTendrils,
        tendrilsMax: 4.5,
        bioSlam: player.cdBioSlam,
        bioSlamMax: 5.5,
        devastator: player.cdDevastator,
        devastatorMax: 9.0,
        dodge: player.cdDodge,
        dodgeMax: 1.15,
      },
      boss: edgeArenaActive
        ? being.getBossHud()
        : (inSpace && !combat.singularityArenaActive) || earthMode === 'procedural_earth'
          ? null
          : (() => {
              const bInfo = combat.getActiveBossHud();
              if (!bInfo) return null;
              const bossEnt = combat.enemies.find((e) => e.isBoss && !e.dead && e.koTimer <= 0);
              if (!bossEnt) return null;
              const distToBoss = Math.hypot(bossEnt.x - player.x, bossEnt.z - player.z);
              return combat.singularityArenaActive || distToBoss < 120 || bossEnt.hp < bossEnt.maxHp ? bInfo : null;
            })(),
      lockOn,
      objective,
      activeMissionId: activeM?.id ?? null,
      activeMissionChapter: activeM?.chapter ?? 1,
      activeMissionTitle: activeM?.title ?? 'FREE ROAM CONQUEST',
      activeMissionHint: activeM?.briefing ?? 'Unleash chaos across all 5 connected districts.',
      missionsCompleted: combat.missions.filter((m) => m.completed).length,
      totalMissions: combat.missions.length,
      upgradeCap: save.upgradeCap ?? BASE_UPGRADE_CAP,
      buildingsToppled: player.buildingsToppled,
      enemiesDefeated: player.enemiesDefeated,
      promptText: edgeArenaActive
        ? ''
        : whiteHoleInfo
          ? `WARP [${formatKeybindLabel(save.keybinds.warp)}] INTO THE WHITE HOLE`
          : cosmicSpaceView
            ? ''
            : promptText,
      bannerText,
      damageFlash,
      parryFlash,
      playerX: player.x,
      playerZ: player.z,
      playerYaw: player.yaw,
      minimapBlips: blips,
      miniTask: activeMiniTask,
      dailyBounties: dailyBountiesState,
      hardwareSummary: `${rctx.hardwareProfile.rendererName} · ${rctx.hardwareProfile.summaryLabel} · RES ${Math.round(perfState.resFactor * 100)}%`,
      cheatUnlocked: Boolean(save.cheatUnlocked),
      cheats: { ...cheats },
      darkCelUnlocked: Boolean(save.darkCelUnlocked),
      darkCelActive,
      shadowCelUnlocked: Boolean(save.shadowCelUnlocked),
      shadowCelActive,
      celestialForm,
      celestialUnlocked: Boolean(save.celestialUnlocked || totalCreationUnlocked),
      inSpace,
      spacePowerMode,
      spaceChoking: cosmicSpaceView && spaceHazardRate > 0,
      spaceHazardKind: cosmicSpaceView ? spaceHazardKind : 'none',
      spaceHazardRate: cosmicSpaceView ? spaceHazardRate : 0,
      spaceReentryCooldown,
      spaceSpeedLabel: spaceFlightView
        ? formatAscendedSpeedLabel(totalSpd, cosmicAscended)
        : '',
      nearestPlanetName: landedPlanetId ? landedPlanetName : nearestPlanetName ?? '',
      nearestPlanetIntegrity,
      nearestPlanetSliced,
      planetsDestroyed: cosmic.bodies.filter((b) => b.shattered || b.sliced).length,
      destroyedBodyIds: cosmic.getDestroyedBodyIds(),
      flightAccelTier,
      isHealing,
      telekinesisActive: Boolean(tkHold),
      telekinesisLabel: tkHold?.label ?? '',
      spaceLabels,
      spaceWaypoints,
      cosmicAscended,
      beingEndUnlocked,
      totalCreationUnlocked,
      edgeArenaActive,
      edgeArenaName: 'THE EDGE OF THE UNIVERSE',
      whiteHoleActive: Boolean(whiteHoleInfo),
      whiteHoleX: whiteHoleInfo?.pos.x ?? 0,
      whiteHoleY: whiteHoleInfo?.pos.y ?? 0,
      whiteHoleZ: whiteHoleInfo?.pos.z ?? 0,
      realityCooldown,
      realityMaxCooldown: REALITY_COOLDOWN_SEC,
      realityFlash,
      universeTear,
      creationMenuOpen,
      creationSelection,
      creationCooldown,
      earthMode,
      landedPlanetId,
      landedPlanetName,
      earthEntryChoiceOpen,
      proceduralEdgePromptOpen,
      proceduralEdgePromptContext,
      allowInfiniteTerrain: Boolean(save.allowInfiniteTerrain),
      singularityArenaActive: combat.singularityArenaActive,
      villainArc: {
        active: formPowersActive() || Boolean(save.darkCelUnlocked) || Boolean(save.shadowCelUnlocked),
        chapter: villainArcChapter,
        totalChapters: SHADOW_CEL_MISSIONS.length,
        title: activeVillainDef.title,
        objective: activeVillainDef.objective,
        progress: villainArcProgress,
        target: activeVillainDef.targetCount,
        completedCount: villainCompletedSet.size,
      },
      cutscene: cutsceneInfo,
      hasActiveInput:
        keysHeld.size > 0 ||
        mouseLeftHeld ||
        mouseRightHeld ||
        Math.abs(mobileMoveX) > 0.05 ||
        Math.abs(mobileMoveY) > 0.05 ||
        mobileLaserHeld ||
        mobileSuperLaserHeld ||
        mobileSprintHeld ||
        mobileHealHeld ||
        mobileSneakHeld,
    });
  };

  // =========================================================================
  // MAIN RENDER LOOP (Clamped dt + Sim-level Hitstop + Dynamic Weather + GTA Slow-Mo Dying)
  // =========================================================================
  let lastTime = performance.now();

  const tick = () => {
    if (disposed || suspended) return;
    const now = performance.now();
    const rawMs = Math.max(1, now - lastTime);
    const rawDt = rawMs * 0.001;
    lastTime = now;
    const instFps = Math.min(240, 1000 / Math.max(4, rawMs));
    fpsSmooth += (instFps - fpsSmooth) * 0.14;
    const dt = Math.min(rawDt, 0.05);
    elapsed += dt;

    perfRing[perfRingIdx] = rawMs;
    perfRingIdx = (perfRingIdx + 1) % perfRing.length;
    if (elapsed > 2.0 && save.graphics.adaptivePerformance) {
      if (stepAdaptivePerfController(perfState, rawMs, true)) {
        applyAdaptiveBudgets();
      }
    }

    // Step Dynamic 3D Weather System (Clear -> Fog -> Rain -> Thunderstorm)
    const cosmicSpaceView = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive;
    const isPlanetRain = planetaryWorld.isActive();
    stepWeatherState(weather, dt);
    craters.setRainIntensity(weather.rainIntensity);
    if (weather.thunderTriggered && phase === 'playing' && !cosmicSpaceView && !isPlanetRain && !combat.singularityArenaActive) {
      sound.playThunder();
      trauma = Math.min(0.4, trauma + 0.16);
    }
    const umbrellaRain = !cosmicSpaceView && !isPlanetRain && !combat.singularityArenaActive && weather.rainIntensity > 0.25;
    if (umbrellaRain !== prevUmbrellaRain) {
      prevUmbrellaRain = umbrellaRain;
      living.setRainUmbrellas(umbrellaRain);
    }

    camera.updateMatrixWorld();
    frameProjScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frameFrustum.setFromProjectionMatrix(frameProjScreenMat);
    destructionFx.update(
      phase === 'dying' ? dt * 0.25 : dt,
      frameFrustum,
      Scratch.v2.set(player.x, player.y, player.z),
    );

    if (phase === 'playing' && !player.photoMode && !earthEntryChoiceOpen && !proceduralEdgePromptOpen) {
      if (hitstopTimer > 0) {
        hitstopTimer = Math.max(0, hitstopTimer - dt);
      } else if (destructionFx.hitstopTimer <= 0) {
        stepSimulation(dt);
      }
    } else if (phase === 'cutscene') {
      cutsceneTimer += dt;
      const prog = THREE.MathUtils.clamp(cutsceneTimer / Math.max(0.01, cutsceneDuration), 0, 1);
      if (cutsceneVariant === 'being_ending') {
        being.updateAscension(prog, dt, elapsed);
        player.renderY = player.y + Math.sin(prog * Math.PI) * 3.4;
        villain.root.position.set(player.renderX, player.renderY, player.renderZ);
        villain.updateAnimation({
          dt,
          elapsed,
          animState: prog < 0.45 ? 'super_laser_charge' : 'fly_hover',
          speed: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: player.yaw + prog * 0.8,
          pitch: 0,
          floorY: player.y,
          grounded: false,
          chargePct: prog < 0.45 ? prog : 0,
          isGliding: false,
          isSonicBoom: false,
          isFirstPerson: false,
          isDriving: false,
          parryActive: false,
          laserActive: false,
          meleeTimer: 0,
        });
        if (prog >= 0.38 && !cutsceneTransformed) {
          cutsceneTransformed = true;
          sound.playSonicBoom();
          sound.playExplosion();
          trauma = 1;
        }
      } else if (cutsceneVariant === 'singularity_ending') {
        player.renderY = player.y + Math.sin(prog * Math.PI) * 5.2;
        villain.root.position.set(player.renderX, player.renderY, player.renderZ);
        villain.setAbsorptionFx(0);
        villain.setSingularityTransform(prog);
        if (prog >= 0.35 && !cutsceneTransformed) {
          cutsceneTransformed = true;
          sound.playSonicBoom();
          sound.playExplosion();
          living.spawnShockwave(player.renderX, player.renderY + 1.0, player.renderZ, 48, 0x38bdf8);
          trauma = 0.85;
        }
        villain.updateAnimation({
          dt,
          elapsed,
          animState: prog > 0.35 && prog < 0.78 ? 'panic_cower' : 'fly_hover',
          speed: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: player.yaw + prog * 1.4,
          pitch: 0,
          floorY: player.y,
          grounded: false,
          chargePct: prog,
          isGliding: false,
          isSonicBoom: false,
          isFirstPerson: false,
          isDriving: false,
          parryActive: false,
          laserActive: false,
          meleeTimer: 0,
        });
      } else {
        // Float Cel gently upward as Shadow Cel's dark energy surges into her chest!
        player.renderY = player.y + Math.sin(prog * Math.PI) * 2.2;
        villain.root.position.set(player.renderX, player.renderY, player.renderZ);
        villain.setSingularityTransform(0);
        villain.setAbsorptionFx(prog, cutsceneSourcePos);
        if (prog >= 0.62 && !cutsceneTransformed) {
          cutsceneTransformed = true;
          if (celestialForm !== 'shadow') applyCelestialForm('shadow', false, false);
          living.spawnShockwave(player.renderX, player.renderY + 1.0, player.renderZ, 34, shadowCelActive ? 0xd946ef : 0xff1e56);
          destructionFx.spawnExplosion(player.renderX, player.renderY + 1.2, player.renderZ, 2.2, 0xff1e56);
          sound.playSonicBoom();
          sound.playExplosion();
          trauma = 0.85;
        }
        villain.updateAnimation({
          dt,
          elapsed,
          animState: prog < 0.62 ? 'super_laser_charge' : 'fly_hover',
          speed: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: player.yaw,
          pitch: 0,
          floorY: player.y,
          grounded: false,
          chargePct: prog < 0.62 ? prog : 0,
          isGliding: false,
          isSonicBoom: false,
          isFirstPerson: false,
          isDriving: false,
          parryActive: false,
          laserActive: false,
          meleeTimer: 0,
        });
      }
      if (cutsceneTimer >= cutsceneDuration) {
        finishAbsorptionCutscene();
      }
    } else if (phase === 'dying') {
      dyingElapsedSec += dt;
      player.deathTimer = Math.max(0, player.deathTimer - dt);
      const slowDt = dt * 0.22;
      const surfD = getActiveEarthFloor(player.x, player.z);
      villain.root.position.set(player.renderX, player.renderY, player.renderZ);
      villain.updateAnimation({
        dt: slowDt,
        elapsed,
        animState: 'fallen',
        speed: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: player.yaw,
        pitch: 0,
        floorY: surfD.y,
        grounded: true,
        chargePct: 0,
        isGliding: false,
        isSonicBoom: false,
        isFirstPerson: false,
        isDriving: false,
        parryActive: false,
        laserActive: false,
        meleeTimer: 0,
      });
      if (player.deathTimer <= 0) {
        sound.stopDeathTheme();
        phase = 'gameover';
        syncBodyDataset();
        emitHud();
      }
    } else if (phase === 'title') {
      city.update(dt, elapsed, () => {}, player.x, player.z, frameFrustum, camera);
      living.setEarthOnlyMode(true);
      living.update(
        dt,
        elapsed,
        SPAWN_X,
        2,
        SPAWN_Z,
        0,
        0,
        undefined,
        undefined,
        frameFrustum,
        save.graphics.renderDistance,
      );
    }

    const throneImpact = villain.consumeThroneImpact();
    if (throneImpact > 0) {
      trauma = Math.min(1, trauma + throneImpact * 0.72);
      destructionFx.addTrauma(0.34 * throneImpact, 0.035);
    }
    updateCamera(dt);
    atmosphere.update(
      dt,
      elapsed,
      camera.position.x,
      camera.position.y,
      camera.position.z,
      weather,
      city.wetMaterials,
      camYaw,
      cosmicSpaceView || combat.singularityArenaActive,
      superBeamDarken,
      earthMode === 'procedural_earth' && !cosmicSpaceView && !planetaryWorld.isActive() && !combat.singularityArenaActive,
      cosmicBlackout,
    );
    sound.updateContinuous(
      Math.hypot(player.vx, player.vy, player.vz),
      cosmicSpaceView || isPlanetRain || combat.singularityArenaActive ? 0 : weather.rainIntensity,
      player.laserActive && phase === 'playing',
      phase !== 'playing',
      Math.min(1, player.chargeTime / 0.85),
    );
    sound.updateSpaceAmbience(
      phase === 'playing' && (cosmicSpaceView || planetaryWorld.isActive()),
      planetaryWorld.isActive()
        ? {
            id: planetaryWorld.getSpec()?.bodyId ?? landedPlanetId ?? 'planet',
            kind: landedPlanetId ?? 'planet',
            name: landedPlanetName,
          }
        : {
            id: nearestPlanetId ?? 'deep_space',
            kind: nearestPlanetKind,
            name: nearestPlanetName ?? 'DEEP SPACE',
          },
      darkCelActive,
    );

    const starGlare = cosmicSpaceView
      ? cosmic.updateStarBloomGlare(camera.position, save.graphics.bloomIntensity)
      : { bloomBoost: 0, exposureBoost: 0 };
    rctx.setStarBloomBoost(starGlare.bloomBoost, starGlare.exposureBoost);
    const activeOptics = planetaryWorld.isActive()
      ? planetaryWorld.getSpec()?.optics ?? null
      : cosmicSpaceView
        ? cosmic.getSpaceOptics(camera.position, elapsed)
        : null;
    rctx.setCosmicOptics(activeOptics, elapsed);
    rctx.setBlackHoleLensing(cosmicSpaceView ? cosmic.getBlackHoleScreenLensing(camera) : []);
    rctx.setUniverseTear(universeTear);
    rctx.renderFrame();

    const activeBoss = combat.getActiveBossHud();
    const bossHpKey = activeBoss ? `${activeBoss.name}:${activeBoss.hp}:${activeBoss.shieldHp}` : '';
    const roundedHp = Math.round(player.hp);
    if (
      roundedHp !== prevEmittedHp ||
      isHealing !== prevEmittedHeal ||
      player.grounded !== prevEmittedGrounded ||
      bossHpKey !== prevEmittedBossHpKey ||
      bannerText !== prevEmittedBanner
    ) {
      forceHudEmit = true;
    }

    if (forceHudEmit || now - lastHudEmitMs >= hudIntervalMs) {
      lastHudEmitMs = now;
      forceHudEmit = false;
      prevEmittedHp = roundedHp;
      prevEmittedHeal = isHealing;
      prevEmittedGrounded = player.grounded;
      prevEmittedBossHpKey = bossHpKey;
      prevEmittedBanner = bannerText;
      emitHud();
    }

    rctx.afterDraw(tick);
  };

  // Async restore from IndexedDB if PC/Mobile localStorage was cleared or evicted across restarts
  void hydratePersistentSave((restored) => {
    if (disposed || userClearedAllData) return;
    Object.assign(save, restored);
    const restoredForm: CelestialForm =
      save.celestialForm === 'shadow' || save.celestialForm === 'dark'
        ? save.celestialForm
        : save.darkCelActive
          ? 'dark'
          : 'base';
    applyCelestialForm(restoredForm, false, false);
    villainArcChapter = Math.max(1, Math.min(SHADOW_CEL_MISSIONS.length, save.villainArcChapter ?? 1));
    villainArcProgress = Math.max(0, save.villainArcProgress ?? 0);
    villainCompletedSet.clear();
    for (const id of save.villainCompletedMissions ?? []) {
      villainCompletedSet.add(id);
    }
    dailyBountiesState = syncDailyBountiesForDate(save.dailyBounties, getDailyBountyDateKey());
    save.dailyBounties = dailyBountiesState;
    combat.setDifficulty(save.difficulty);
    for (const m of combat.missions) {
      m.completed = save.completedMissions.includes(m.id);
    }
    atmosphere.setPreset(save.atmosphere, city.wetMaterials, city.emissiveMaterials);
    applyCustomGraphics(save.graphics);
    player.maxHp = 100 + save.upgrades.armorPlating * 25 + formHpBonus() + (cosmicAscended ? 25000 : 0);
    player.hp = Math.min(player.maxHp, player.hp);
    syncPlayerPowerScale();
    syncBodyDataset();
    // A restored IndexedDB snapshot must land back in the active slot (and
    // refresh the legacy mirror) or the next boot would read stale data.
    persistSaveData(save);
    emitHud();
  });

  // Initial synchronous frame render & start loop (so Title Screen NEVER boots black!)
  updateCamera(0.016);
  atmosphere.update(
    0.016,
    0,
    camera.position.x,
    camera.position.y,
    camera.position.z,
    weather,
    city.wetMaterials,
    camYaw,
  );
  rctx.renderFrame();
  emitHud();
  rctx.afterDraw(tick);

  // =========================================================================
  // PUBLIC ENGINE API FOR REACT SHELL
  // =========================================================================
  /**
   * Rebuild the whole engine from the freshly selected save slot.
   *
   * Loading a slot cannot be done in place: Rapier colliders, mission/boss
   * state, planet + procedural Earth caches, destruction FX and the audio graph
   * are all bound to the current world. Writing the slot to the legacy mirror +
   * active pointer and reloading lets the normal title-screen boot path rebuild
   * everything from that data — the exact path a fresh page load already takes.
   */
  const reloadIntoActiveSaveSlot = (): void => {
    // Disarm the beforeunload "Leave site?" guard (it only fires while playing).
    phase = 'paused';
    clearInputs();
    document.exitPointerLock?.();
    emitHud();
    if (typeof window !== 'undefined') {
      // Loading a chronicle must resume play, not dump the player on the title
      // screen (that read as "it just restarted the whole game").
      try {
        window.sessionStorage?.setItem('cel_autostart_after_slot_load', '1');
      } catch {
        /* private mode */
      }
      window.location.reload();
    }
  };
  const api: GameEngineAPI = {
    startGame: () => {
      sound.unlock();
      exitEdgeArena();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      clearInputs();
      if (phase === 'gameover' || phase === 'victory') {
        resetPlayer();
      }
      phase = 'playing';
      syncBodyDataset();
      setBanner('THE CELESTIAL CEL — ENTER LIT BUILDINGS OR LEVEL THE SKYLINE', 3.0);
      emitHud();
    },
    togglePause: () => {
      if (phase === 'playing') {
        phase = 'paused';
        clearInputs();
        document.exitPointerLock?.();
      } else if (phase === 'paused') {
        phase = 'playing';
        clearInputs();
      }
      syncBodyDataset();
      emitHud();
    },
    restartRun: () => {
      sound.unlock();
      sound.stopDeathTheme();
      clearInputs();
      exitEdgeArena();
      combat.restartActiveMission();
      resetPlayer();
      phase = 'playing';
      syncBodyDataset();
      emitHud();
    },
    respawnCheckpoint: () => {
      sound.unlock();
      sound.stopDeathTheme();
      clearInputs();
      exitVehicleIfAny();
      if (inSpace) returnToCityMode();
      const actM = combat.activeMission;
      const wasEngaged = combat.missionEngaged;
      // Guaranteed full mission + 100% boss health reset on death (especially Insane difficulty!)
      syncPlayerPowerScale();
      combat.restartActiveMission(save.difficulty === 'insane' && wasEngaged);
      const tx = actM ? actM.spawnX : SPAWN_X;
      const tz = actM ? actM.spawnZ + 44 : SPAWN_Z;
      const s = getRoadSurface(tx, tz);
      player.x = tx;
      player.y = (s.onLand ? s.y : 0) + 0.15;
      player.z = tz;
      player.prevX = player.x;
      player.prevY = player.y;
      player.prevZ = player.z;
      player.renderX = player.x;
      player.renderY = player.y;
      player.renderZ = player.z;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      player.yaw = Math.PI;
      player.grounded = true;
      player.isFlying = false;
      player.isSwinging = false;
      flightHoldSec = 0;
      player.maxHp = 100 + save.upgrades.armorPlating * 25 + formHpBonus() + (cosmicAscended ? 25000 : 0);
      player.hp = player.maxHp;
      player.surge = player.maxSurge;
      player.chaosHeat = 0;
      player.invulnTimer = 1.6;
      player.deathTimer = 0;
      player.animState = 'idle';
      camYaw = 0;
      camPitch = 0.2;
      villain.root.position.set(player.x, player.y, player.z);
      camPos.set(player.x, player.y + 3.2, player.z + 5.8);
      camLook.set(player.x, player.y + 1.8, player.z - 8);
      camera.position.copy(camPos);
      camera.lookAt(camLook);
      phase = 'playing';
      syncBodyDataset();
      setBanner(
        wasEngaged && actM
          ? `MISSION & BOSS HEALTH 100% RESET: ${actM.title}`
          : 'CHECKPOINT RESTORED — READY FOR ACTION',
        3.0,
      );
      emitHud();
    },
    returnToTitle: () => {
      sound.stopDeathTheme();
      clearInputs();
      document.exitPointerLock?.();
      if (inSpace) returnToCityMode();
      combat.restartActiveMission(false);
      resetPlayer();
      phase = 'title';
      syncBodyDataset();
      emitHud();
    },
    setAtmosphere: (preset) => {
      save.atmosphere = preset;
      persistSaveData(save);
      atmosphere.setPreset(preset, city.wetMaterials, city.emissiveMaterials);
      if (preset === 'night_rain' && weather.current === 'clear') {
        weather.current = 'rain';
      }
      emitHud();
    },
    setWeather: (mode) => {
      if (mode === 'auto') {
        weather.autoCycle = true;
        setBanner('DYNAMIC WEATHER: AUTO CYCLE', 1.6);
      } else {
        weather.autoCycle = false;
        weather.current = mode;
        if (mode === 'storm') {
          weather.lightningCooldown = 0.25;
          weather.rainIntensity = Math.max(weather.rainIntensity, 0.85);
          weather.stormIntensity = Math.max(weather.stormIntensity, 0.75);
        } else if (mode === 'rain') {
          weather.rainIntensity = Math.max(weather.rainIntensity, 0.75);
        } else if (mode === 'fog') {
          weather.fogIntensity = Math.max(weather.fogIntensity, 0.85);
        }
        setBanner(`WEATHER: ${mode.toUpperCase()}`, 1.6);
      }
      syncBodyDataset();
      emitHud();
    },
    cycleWeather: () => {
      const order: WeatherType[] = ['clear', 'fog', 'rain', 'storm'];
      const next = order[(order.indexOf(weather.current) + 1) % order.length];
      api.setWeather(next);
    },
    setQuality: (quality) => {
      save.quality = quality;
      if (quality !== 'custom') {
        save.graphics = quality === 'medium' && isMobileDevice
          ? getMobileBalancedGraphics()
          : getGraphicsPresetDefaults(quality);
      }
      persistSaveData(save);
      applyCustomGraphics(save.graphics);
      setBanner(`GRAPHICS QUALITY: ${quality.toUpperCase()}`, 1.8);
      emitHud();
    },
    setGraphicsSettings: (partial) => {
      save.graphics = sanitizeGraphicsSettings(partial, save.graphics);
      save.quality = 'custom';
      persistSaveData(save);
      applyCustomGraphics(save.graphics);
      emitHud();
    },
    setMobileControlsMode: (mode) => {
      save.mobileControlsMode = mode;
      persistSaveData(save);
      setBanner(`MOBILE CONTROLS: ${mode.toUpperCase()}`, 1.6);
      emitHud();
    },
    setMobileHudLayout: (layout) => {
      save.mobileHudLayout = sanitizeMobileHudLayout(layout);
      persistSaveData(save);
      emitHud();
    },
    setMobileHudScale: (scale) => {
      const nextScale = Math.max(0.65, Math.min(1.45, Number.isFinite(scale) ? scale : 1));
      save.mobileHudLayout = sanitizeMobileHudLayout({
        ...save.mobileHudLayout,
        globalScale: nextScale,
      });
      persistSaveData(save);
      emitHud();
    },
    unlockCheatConsole: (code) => {
      if (code.trim().toUpperCase() !== SECRET_CHEAT_CODE) return false;
      save.cheatUnlocked = true;
      persistSaveData(save);
      sound.playBioSlam();
      setBanner('HENRYJAYZ GOD CONSOLE UNLOCKED PERMANENTLY!', 3.8);
      syncBodyDataset();
      emitHud();
      return true;
    },
    setChaosPoints: (amount) => {
      const next = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
      save.chaosPoints = next;
      persistSaveData(save);
      setBanner(`CEL CHAOS SET TO ${next.toLocaleString()} CC`, 1.8);
      emitHud();
    },
    resetMobileHudLayout: () => {
      save.mobileHudLayout = computeDefaultMobileHudLayout();
      persistSaveData(save);
      setBanner('MOBILE CONTROLS RESET TO DEFAULT LAYOUT', 1.8);
      emitHud();
    },
    setScreenOrientation: (mode) => {
      save.screenOrientation = mode;
      persistSaveData(save);
      const nativeBridge = (window as unknown as { CelNative?: { setOrientation?: (m: string) => void } }).CelNative;
      nativeBridge?.setOrientation?.(mode);
      const orientApi = (screen as unknown as { orientation?: { lock?: (o: string) => Promise<void>; unlock?: () => void } }).orientation;
      if (orientApi) {
        if (mode === 'landscape' && orientApi.lock) {
          void orientApi.lock('landscape').catch(() => undefined);
        } else if (mode === 'portrait' && orientApi.lock) {
          void orientApi.lock('portrait').catch(() => undefined);
        } else if (mode === 'auto' && orientApi.unlock) {
          try {
            orientApi.unlock();
          } catch {
            // Browser fullscreen/orientation lock may be unsupported outside native shell
          }
        }
      }
      setBanner(`ORIENTATION: ${mode.toUpperCase()}`, 1.5);
      emitHud();
    },
    completeMobileWizard: () => {
      save.mobileWizardCompleted = true;
      persistSaveData(save);
      emitHud();
    },
    setAutoHideHud: (enabled) => {
      save.autoHideHud = Boolean(enabled);
      persistSaveData(save);
      setBanner(`AUTO-HIDE DYNAMIC HUD: ${save.autoHideHud ? 'ON' : 'OFF'}`, 1.5);
      emitHud();
    },
    setHudAlwaysShow: (widget, alwaysShow) => {
      const nextMap: HudAlwaysShowMap = sanitizeHudAlwaysShow(save.hudAlwaysShow);
      nextMap[widget] = Boolean(alwaysShow);
      save.hudAlwaysShow = nextMap;
      persistSaveData(save);
      emitHud();
    },
    setAllHudAlwaysShow: (alwaysShow) => {
      const nextMap: HudAlwaysShowMap = sanitizeHudAlwaysShow(save.hudAlwaysShow);
      for (const k of Object.keys(nextMap) as HudWidgetId[]) {
        nextMap[k] = Boolean(alwaysShow);
      }
      save.hudAlwaysShow = nextMap;
      persistSaveData(save);
      emitHud();
    },
    setDifficulty: (mode) => {
      save.difficulty = mode;
      combat.setDifficulty(mode);
      persistSaveData(save);
      setBanner(
        mode === 'insane' ? 'INSANE DIFFICULTY ENGAGED (2.2x ENEMY POWER · 1.75x SCORE)' : 'NORMAL DIFFICULTY',
        2.4,
      );
      emitHud();
    },
    clearProps: () => {
      living.clearProps();
      combat.clearCorpses();
      craters.clearAll();
      destructionFx.clearLaserBurns();
      setBanner('CLEARED WRECKED CARS, BODIES & CRATERS', 2.0);
      emitHud();
    },
    toggleMute: () => {
      sound.unlock();
      sound.setMuted(!sound.muted);
      emitHud();
    },
    toggleFirstPerson: () => {
      player.isFirstPerson = !player.isFirstPerson;
      emitHud();
    },
    togglePhotoMode: () => {
      if (phase !== 'playing') return;
      player.photoMode = !player.photoMode;
      rctx.photoControls.enabled = player.photoMode;
      if (player.photoMode) {
        document.exitPointerLock?.();
        clearInputs();
      }
      emitHud();
    },
    captureScreenshot: () => {
      // Canvas-only capture: the React HUD lives in DOM, so the PNG is always
      // a clean GUI-free shot even while the HUD is visible.
      const data = rctx.captureFrame();
      if (!data) {
        setBanner('SCREENSHOT FAILED — WEBGL BUFFER UNAVAILABLE', 1.8);
        return false;
      }
      const a = document.createElement('a');
      a.href = data;
      a.download = `celestial-cel-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setBanner('SCREENSHOT SAVED TO DOWNLOADS', 1.8);
      return true;
    },
    selectMission: (missionId, teleport = false) => {
      const m = combat.startMission(missionId, teleport);
      if (m) {
        if (teleport) {
          exitVehicleIfAny();
          const tx = m.spawnX;
          const tz = m.spawnZ + 48;
          const s = getRoadSurface(tx, tz);
          player.x = tx;
          player.y = (s.onLand ? s.y : 0) + 0.15;
          player.z = tz;
          player.prevX = player.x;
          player.prevY = player.y;
          player.prevZ = player.z;
          player.renderX = player.x;
          player.renderY = player.y;
          player.renderZ = player.z;
          player.vx = 0;
          player.vy = 0;
          player.vz = 0;
          player.yaw = Math.PI;
          camYaw = 0;
          camPitch = 0.24;
          player.isFlying = false;
          villain.root.position.set(player.x, player.y, player.z);
          camPos.set(player.x, player.y + 3.2, player.z + 5.8);
          camLook.set(player.x, player.y + 1.8, player.z - 8);
          camera.position.copy(camPos);
          camera.lookAt(camLook);
        }
        const actKey = formatKeybindLabel(save.keybinds.hijack);
        const actPrompt = isMobileInputActive() ? 'ACT BUTTON' : `[${actKey}]`;
        setBanner(
          teleport
            ? `CONQUEST ENGAGED: ${m.bossName} (${m.district})`
            : `WAYPOINT SET: ${m.title} — PRESS ${actPrompt} AT BEACON TO START`,
          2.8,
        );
        emitHud();
      }
    },
    selectVillainMission: (chapter) => {
      const clamped = Math.max(1, Math.min(SHADOW_CEL_MISSIONS.length, Math.round(chapter)));
      villainArcChapter = clamped;
      villainArcProgress = 0;
      // The villain arc is the post-Shadow-Cel campaign: guarantee at least the
      // Shadow form, but never hand out Dark Cel without the Singularity finale.
      save.shadowCelUnlocked = true;
      if (celestialForm === 'base') applyCelestialForm('shadow', false, false);
      save.villainArcChapter = villainArcChapter;
      save.villainArcProgress = villainArcProgress;
      persistSaveData(save);
      const def = currentVillainDef();
      if (def.kind === 'singularity_boss') {
        api.warpToSingularityBoss();
        return;
      }
      if (
        (def.kind === 'slice_planets' || def.kind === 'destroy_planets' || def.kind === 'land_planets') &&
        !inSpace
      ) {
        if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
        enterSpaceMode();
      }
      setBanner(`VILLAIN ARC: ${def.title}`, 2.6);
      emitHud();
    },
    warpToSingularityBoss: () => {
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      save.shadowCelUnlocked = true;
      if (celestialForm === 'base') applyCelestialForm('shadow', false, false);
      villainArcChapter = 45;
      villainArcProgress = 0;
      save.villainArcChapter = 45;
      save.villainArcProgress = 0;
      persistSaveData(save);
      syncPlayerPowerScale();
      enterSingularityBossFight();
    },
    startMiniTask: (taskId, teleport = true) => {
      const def = miniTasks.startTask(taskId);
      if (!def) return;
      if (teleport) {
        exitVehicleIfAny();
        const s = getRoadSurface(def.startX, def.startZ);
        player.x = def.startX;
        player.y = (s.onLand ? s.y : 0) + 0.15;
        player.z = def.startZ;
        player.prevX = player.x;
        player.prevY = player.y;
        player.prevZ = player.z;
        player.renderX = player.x;
        player.renderY = player.y;
        player.renderZ = player.z;
        player.vx = 0;
        player.vy = 0;
        player.vz = 0;
        player.yaw = Math.PI;
        camYaw = 0;
        camPitch = 0.24;
        player.isFlying = false;
        villain.root.position.set(player.x, player.y, player.z);
        camPos.set(player.x, player.y + 3.2, player.z + 5.8);
        camLook.set(player.x, player.y + 1.8, player.z - 8);
        camera.position.copy(camPos);
        camera.lookAt(camLook);
      }
      setBanner(`SIDE QUEST: ${def.title.toUpperCase()}`, 2.4);
      emitHud();
    },
    cancelMiniTask: () => {
      miniTasks.cancelTask();
      setBanner('SIDE QUEST CANCELLED', 1.5);
      emitHud();
    },
    teleportToDistrict: (district) => {
      exitVehicleIfAny();
      const spots: Record<Exclude<DistrictId, 'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE' | 'THE EDGE OF THE UNIVERSE'>, [number, number]> = {
        'APEX CORE': [0, 84],
        'LANTERN WARD': [44, -504],
        'SOLARIS STRIP': [460, 0],
        'VERDANT HILLS': [-440, 0],
        'IRONPORT DOCKS': [0, 440],
      };
      const [tx, tz] = spots[district];
      const s = getRoadSurface(tx, tz);
      player.x = tx;
      player.y = (s.onLand ? s.y : 0) + 0.15;
      player.z = tz;
      player.prevX = player.x;
      player.prevY = player.y;
      player.prevZ = player.z;
      player.renderX = player.x;
      player.renderY = player.y;
      player.renderZ = player.z;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      player.yaw = Math.PI;
      camYaw = 0;
      camPitch = 0.24;
      player.isFlying = false;
      villain.root.position.set(player.x, player.y, player.z);
      camPos.set(player.x, player.y + 3.2, player.z + 5.8);
      camLook.set(player.x, player.y + 1.8, player.z - 8);
      camera.position.copy(camPos);
      camera.lookAt(camLook);
      setBanner(`FAST TRAVEL: ${district}`, 2.0);
      emitHud();
    },
    purchaseUpgrade: (key) => {
      const cap = save.upgradeCap ?? BASE_UPGRADE_CAP;
      const lvl = save.upgrades[key];
      if (lvl >= cap) return false;
      const cost = getUpgradeCost(lvl);
      if (save.chaosPoints < cost) return false;
      save.chaosPoints -= cost;
      save.upgrades[key] = lvl + 1;
      player.maxHp = 100 + save.upgrades.armorPlating * 25 + formHpBonus() + (cosmicAscended ? 25000 : 0);
      player.hp = Math.min(player.maxHp, player.hp + 25);
      syncPlayerPowerScale();
      persistSaveData(save);
      emitHud();
      return true;
    },
    unlockSuperLaser: (cheatBypass = false) => {
      if (getSuperLaserUnlockState(save) === 'owned') return false;
      if (cheatBypass) {
        // Sandbox / cheat-console path: grant immediately for testing.
        save.superLaserUnlocked = true;
        persistSaveData(save);
        setBanner('SUPER BEAM UNLOCKED (SANDBOX BYPASS)', 2.4);
        emitHud();
        return true;
      }
      const result = purchaseSuperLaserUnlock(save);
      if (!result.ok) {
        if (result.reason === 'locked') {
          setBanner('DEFEAT SHADOW CEL TO UNLOCK THE SUPER BEAM', 2.4);
        } else if (result.reason === 'insufficient') {
          setBanner(
            `NEED ${SUPER_LASER_UNLOCK_COST.toLocaleString()} CC TO UNLOCK THE SUPER BEAM`,
            2.4,
          );
        }
        return false;
      }
      persistSaveData(save);
      sound.playDevastator();
      sound.playSonicBoom();
      setBanner('SUPER BEAM UNLOCKED — HOLD ALT TO FIRE (-77 CC / 177MS)!', 3.2);
      emitHud();
      return true;
    },
    setUpgradeLevel: (key, rawLevel) => {
      const cap = save.upgradeCap ?? BASE_UPGRADE_CAP;
      const level = Math.max(
        0,
        Math.min(cap, Math.round(Number.isFinite(rawLevel) ? rawLevel : 0)),
      );
      if (save.upgrades[key] === level) return;
      save.upgrades[key] = level;
      player.maxHp =
        100 + save.upgrades.armorPlating * 25 + formHpBonus() + (cosmicAscended ? 25000 : 0);
      player.hp = Math.min(player.maxHp, player.hp);
      syncPlayerPowerScale();
      persistSaveData(save);
      emitHud();
    },
    buyLimitBreak: () => {
      if (save.chaosPoints < LIMIT_BREAK_COST) return false;
      save.chaosPoints -= LIMIT_BREAK_COST;
      save.upgradeCap = (save.upgradeCap ?? BASE_UPGRADE_CAP) + UPGRADE_CAP_STEP;
      persistSaveData(save);
      sound.playBioSlam();
      setBanner(`LIMIT BREAK! MAX UPGRADE CAP RAISED TO TIER ${save.upgradeCap}!`, 3.0);
      emitHud();
      return true;
    },
    jumpToMissionChapter: (chapter) => {
      const clamped = Math.max(1, Math.min(combat.missions.length, Math.round(chapter)));
      const target = combat.missions.find((m) => m.chapter === clamped) ?? combat.missions[clamped - 1];
      if (!target) return;
      if (inSpace) returnToCityMode();
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      exitVehicleIfAny();
      syncPlayerPowerScale();
      target.completed = false;
      combat.startMission(target.id, true);
      const surf = getRoadSurface(target.spawnX, target.spawnZ + 32);
      player.x = target.spawnX;
      player.y = (surf.onLand ? surf.y : 0) + 0.5;
      player.z = target.spawnZ + 32;
      player.prevX = player.x;
      player.prevY = player.y;
      player.prevZ = player.z;
      player.renderX = player.x;
      player.renderY = player.y;
      player.renderZ = player.z;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      player.isFlying = false;
      player.yaw = Math.PI;
      camYaw = 0;
      camPitch = 0.2;
      setBanner(`WARPED TO CH.${target.chapter}: ${target.title}`, 2.8);
      syncBodyDataset();
      emitHud();
    },
    setKeybind: (action, code) => {
      save.keybinds[action] = code;
      persistSaveData(save);
      emitHud();
    },
    resetSingleKeybind: (action) => {
      save.keybinds[action] = DEFAULT_KEYBINDS[action];
      persistSaveData(save);
      emitHud();
    },
    resetKeybinds: () => {
      Object.assign(save.keybinds, DEFAULT_KEYBINDS);
      persistSaveData(save);
      emitHud();
    },
    triggerPower: (slot) => {
      sound.unlock();
      if (phase !== 'playing') return;
      if ((player.drivingVehicle || player.pilotingHeli) && slot !== 'hijack' && slot !== 'lockOn') {
        setBanner('EXIT VEHICLE TO USE CEL POWERS!', 1.5);
        return;
      }
      if (slot === 'laser') {
        player.laserToggle = !player.laserToggle;
        if (player.laserToggle) setBanner('TWIN LASER EYES ENGAGED', 1.2);
      } else if (slot === 'superLaser') {
        if (!save.superLaserUnlocked && !cheats.unlimitedCc) {
          setBanner(
            save.shadowCelUnlocked
              ? `SUPER BEAM LOCKED — UNLOCK FOR ${SUPER_LASER_UNLOCK_COST.toLocaleString()} CC IN SETTINGS → UPGRADES`
              : 'SUPER BEAM LOCKED — DEFEAT SHADOW CEL TO UNLOCK',
            2.4,
          );
        } else if (save.chaosPoints > 0 || cheats.unlimitedCc) {
          superLaserFiring = true;
          player.superLaserFireTimer = 1.85;
          sound.playDevastator();
          sound.playSonicBoom();
          setBanner('CELESTIAL KAMEHAMEHA HYPER-BEAM (-77 CC / 177MS)!', 2.0);
        } else {
          setBanner('NEED CEL CHAOS (-77 CC / 177MS) FOR SUPER BEAM!', 1.8);
        }
      } else if (slot === 'tendrils') {
        triggerTendrilBlackhole();
      } else if (slot === 'bioSlam') {
        triggerBioSlam();
      } else if (slot === 'devastator') {
        triggerDevastator();
      } else if (slot === 'flight') {
        player.isFlying = !player.isFlying;
        player.isSwinging = false;
        if (player.isFlying) {
          player.vy = Math.max(player.vy, 9);
          living.panicPedestriansNear(player.x, player.z, 22);
        }
      } else if (slot === 'parry') {
        player.parryTimer = 0.42;
        sound.playParryClang();
      } else if (slot === 'dodge') {
        triggerShadowWarpDodge();
      } else if (slot === 'hijack') {
        triggerHijackOrConsume();
      } else if (slot === 'telekinesis') {
        triggerTelekinesis();
      } else if (slot === 'lockOn') {
        cycleTargetLockOn();
      }
      emitHud();
    },
    triggerTelekinesis: () => {
      sound.unlock();
      triggerTelekinesis();
      emitHud();
    },
    triggerReality: () => {
      sound.unlock();
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      triggerReality();
    },
    castTotalCreation: (kind) => {
      sound.unlock();
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      castTotalCreation(kind);
    },
    toggleCreationMenu: () => {
      sound.unlock();
      toggleCreationMenu();
    },
    enterEdgeOfTheUniverse: () => {
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      if (!inSpace) enterSpaceMode();
      enterEdgeArena();
    },
    unlockBeingOfTheEnd: () => {
      cosmicAscended = true;
      beingEndUnlocked = true;
      save.cosmicAscended = true;
      save.beingEndUnlocked = true;
      persistSaveData(save);
      setBanner(formatWorthyMessage(), 4.0);
      emitHud();
    },
    defeatBeingOfTheEnd: () => {
      if (!edgeArenaActive) return;
      being.applyDamage(999999);
      startBeingEndingCutscene();
    },
    spawnWhiteHoleAtAim: () => {
      if (!inSpace) enterSpaceMode();
      const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const pos = camera.position.clone().addScaledVector(camDir, 4200);
      cosmic.spawnWhiteHole(pos);
      setBanner('VIOLENT WHITE HOLE FORGED — WARP [X] INTO IT', 3.0);
      sound.playSonicBoom();
      emitHud();
    },
    getEndgameState: () => {
      const boss = being.getBossHud();
      return {
        cosmicAscended,
        beingEndUnlocked,
        totalCreationUnlocked,
        edgeArenaActive,
        whiteHoleActive: cosmic.getWhiteHole() !== null,
        beingHp: boss?.hp ?? 0,
        beingMaxHp: boss?.maxHp ?? 0,
      };
    },
    toggleSpacePowerMode: () => {
      sound.unlock();
      toggleSpacePowerMode();
    },
    skipDeathSequence: () => {
      skipDeathSequence();
    },
    setHealHold: (active) => {
      sound.unlock();
      mobileHealHeld = active;
    },
    setMobileInput: (mx, my) => {
      mobileMoveX = mx;
      mobileMoveY = my;
      mobileMoveMagnitude = Math.min(1, Math.hypot(mx, my));
    },
    addMobileLook: (dx, dy) => {
      if (phase !== 'playing' || player.photoMode) return;
      camYaw -= dx * 0.0052;
      camPitch = THREE.MathUtils.clamp(camPitch + dy * 0.0044, -1.15, 1.42);
    },
    setMobileAction: (action, active) => {
      if (phase !== 'playing') return;
      sound.unlock();
      const inVehicle = Boolean(player.drivingVehicle || player.pilotingHeli);
      if (action === 'jump') {
        if (active) {
          vibrateHaptic(14);
          keysHeld.add(save.keybinds.jump);
        } else {
          keysHeld.delete(save.keybinds.jump);
          releaseChargedJump();
        }
      } else if (action === 'melee') {
        if (active) {
          vibrateHaptic(24);
          if (tkHold && !inVehicle) {
            releaseTelekinesisThrow();
          } else if (player.pilotingHeli) {
            fireHeliMissile(false);
          } else if (!player.drivingVehicle) {
            player.meleeCharging = true;
            player.meleeChargeTime = 0;
          }
        } else if (player.meleeCharging) {
          const held = player.meleeChargeTime;
          player.meleeCharging = false;
          player.meleeChargeTime = 0;
          performMelee(held);
        }
      } else if (action === 'swing') {
        if (active) {
          vibrateHaptic(20);
          if (player.pilotingHeli) {
            fireHeliMissile(true);
          } else if (!inVehicle && player.grounded && !player.isFlying) {
            player.parryTimer = 0.42;
            sound.playParryClang();
          } else if (!inVehicle) {
            const { anchor, side } = findBestSwingAnchor();
            player.webAnchor.copy(anchor);
            player.swingSide = side;
            const dist = Math.hypot(anchor.x - player.x, anchor.y - player.y, anchor.z - player.z);
            player.webLength = Math.max(12, Math.min(48, dist * 0.94));
            player.isSwinging = true;
            player.isFlying = false;
            player.isGliding = false;
            sound.playWebZip();
          }
        } else if (player.isSwinging) {
          player.isSwinging = false;
          player.vy = Math.max(player.vy + 10, 14.5);
          player.vx *= 1.15;
          player.vz *= 1.15;
        }
      } else if (action === 'laser') {
        if (active) vibrateHaptic(10);
        mobileLaserHeld = active && !inVehicle;
      } else if (action === 'superLaser') {
        if (active && !save.superLaserUnlocked && !cheats.unlimitedCc) {
          mobileSuperLaserHeld = false;
          setBanner(
            save.shadowCelUnlocked
              ? `SUPER BEAM LOCKED — UNLOCK FOR ${SUPER_LASER_UNLOCK_COST.toLocaleString()} CC IN SETTINGS → UPGRADES`
              : 'SUPER BEAM LOCKED — DEFEAT SHADOW CEL TO UNLOCK',
            2.4,
          );
        } else {
          if (active) vibrateHaptic(16);
          mobileSuperLaserHeld = active && !inVehicle;
        }
      } else if (action === 'heal') {
        if (active && !inVehicle) {
          vibrateHaptic(12);
          if (!mobileHealHeld) mobileHealPressStartMs = performance.now();
          mobileHealHeld = true;
        } else {
          const wasHeld = mobileHealHeld;
          const heldMs = mobileHealPressStartMs > 0 ? performance.now() - mobileHealPressStartMs : 0;
          mobileHealHeld = false;
          mobileHealPressStartMs = 0;
          // A short tap must always parry, even if no physics frame landed between down/up.
          if (wasHeld && !inVehicle && heldMs < 240) {
            player.parryTimer = 0.42;
            sound.playParryClang();
          }
        }
      } else if (action === 'sneak') {
        mobileSneakHeld = active;
      } else if (action === 'sprint') {
        mobileSprintHeld = active;
      }
    },
    toggleCheat: (key) => {
      cheats[key] = !cheats[key];
      if (key === 'noCooldowns' && cheats.noCooldowns) {
        player.cdSuperLaser = 0;
        player.cdTendrils = 0;
        player.cdBioSlam = 0;
        player.cdDevastator = 0;
        player.cdDodge = 0;
        player.laserHeat = 0;
        player.laserOverheated = false;
      }
      setBanner(`CHEAT ${key.toUpperCase()}: ${cheats[key] ? 'ON' : 'OFF'}`, 1.6);
      emitHud();
    },
    setDarkCelActive: (active) => {
      applyCelestialForm(active ? 'dark' : 'base');
      sound.playSonicBoom();
      setBanner(active ? 'DARK CEL COSMIC GOD FORM ACTIVATED!' : 'CEL CLASSIC FORM RESTORED', 2.2);
    },
    setCelestialForm: (form) => {
      // Cheat-console form selection is a sandbox control: unlock exactly what
      // the chosen form needs before applyCelestialForm's normal gate runs.
      if (form !== 'base') save.shadowCelUnlocked = true;
      if (form === 'dark' || form === 'celestial') save.darkCelUnlocked = true;
      if (form === 'celestial') save.celestialUnlocked = true;
      applyCelestialForm(form);
      sound.playSonicBoom();
      setBanner(`${formStats().label} FORM ACTIVATED — DMG x${formStats().damageMult.toFixed(2)} · HP +${formHpBonus()}`, 2.6);
    },
    cycleCelestialForm: () => {
      cycleCelestialForm();
    },
    replayAbsorptionCutscene: () => {
      if (phase === 'title') phase = 'playing';
      startAbsorptionCutscene(player.x, player.y, player.z - 6.5);
    },
    skipCutscene: () => {
      finishAbsorptionCutscene();
    },
    warpToShadowCel: () => {
      if (inSpace) returnToCityMode();
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      syncPlayerPowerScale();
      const shadowM = combat.missions.find((m) => m.bossKind === 'boss_shadow_cel');
      if (shadowM) {
        shadowM.completed = false;
        combat.startMission(shadowM.id, true);
        player.x = shadowM.spawnX;
        player.y = 1.5;
        player.z = shadowM.spawnZ + 32;
        player.prevX = player.x;
        player.prevY = player.y;
        player.prevZ = player.z;
        player.vx = 0;
        player.vy = 0;
        player.vz = 0;
        setBanner('FINAL DUEL: SHADOW CEL (2X STATS) — DEFEAT HER TO BECOME DARK CEL!', 3.2);
      }
      syncBodyDataset();
      emitHud();
    },
    enterSpace: () => {
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      enterSpaceMode();
    },
    returnToCity: () => {
      returnToCityMode();
    },
    teleportSpaceWaypoint: (id) => {
      if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
      if (id === 'edge_of_universe') {
        if (!inSpace) enterSpaceMode();
        enterEdgeArena();
        snapTransitionView();
        return;
      }
      if (!inSpace) {
        enterSpaceMode();
      } else if (planetaryWorld.isActive()) {
        returnToOrbitFromPlanet();
      }
      const wpPos = cosmic.getWaypointPosition(id);
      if (wpPos) {
        player.x = wpPos.x;
        player.y = wpPos.y;
        player.z = wpPos.z;
        player.prevX = wpPos.x;
        player.prevY = wpPos.y;
        player.prevZ = wpPos.z;
        player.renderX = wpPos.x;
        player.renderY = wpPos.y;
        player.renderZ = wpPos.z;
        player.vx = 0;
        player.vy = 0;
        player.vz = 0;
        player.isFlying = true;
        if (id === 'earth') {
          spaceReentryCooldown = 0.25;
          reentryBlockedBodyId = 'earth';
        } else {
          spaceReentryCooldown = 0;
          reentryBlockedBodyId = null;
        }
        const body = cosmic.getBodyById(id);
        if (body) {
          nearestPlanetId = body.id;
          nearestPlanetName = body.name;
          nearestPlanetKind = body.categoryTag ?? body.kind;
          nearestPlanetIntegrity = Math.round(body.integrity);
          nearestPlanetSliced = body.sliced;
          const dx = body.pos.x - player.x;
          const dy = body.pos.y - player.y;
          const dz = body.pos.z - player.z;
          const horiz = Math.hypot(dx, dz) || 1;
          camYaw = Math.atan2(-dx, -dz);
          camPitch = THREE.MathUtils.clamp(-Math.atan2(dy, horiz), -0.8, 0.8);
        }
        sound.playSonicBoom();
        villain.triggerWarpFlash(player.x, player.y, player.z);
        setBanner(`HYPER-JUMPED TO ${(body?.name ?? id).toUpperCase()}!`, 2.4);
      }
      snapTransitionView();
    },
    warpToTargetStar: () => {
      if (!inSpace || planetaryWorld.isActive()) return;
      const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const wh = cosmic.getWhiteHole();
      if (wh) {
        const dx = wh.pos.x - camera.position.x;
        const dy = wh.pos.y - camera.position.y;
        const dz = wh.pos.z - camera.position.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const aimDot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / dist;
        if (dist < wh.radius * 28 || (dist < 42000 && aimDot > 0.94)) {
          launchThroughWhiteHole();
          return;
        }
      }
      const target = cosmic.findTargetedWarpTarget(camera.position, camDir);
      if (target) {
        const starMsg = cosmic.activateStarSystem(target.id);
        api.teleportSpaceWaypoint(target.id);
        if (starMsg) setBanner(starMsg, 3.0);
      } else {
        setBanner('AIM DIRECTLY AT ANY PLANET, STAR, MOON OR GALAXY TO WARP!', 2.0);
      }
    },
    chooseEarthEntryMode: (mode) => {
      applyEarthMode(mode, true);
    },
    keepGoingProceduralEarth: () => {
      proceduralEdgePromptOpen = false;
      proceduralEdgePromptDismissed = true;
      save.allowInfiniteTerrain = true;
      persistSaveData(save);
      if (earthMode === 'horizon_city') {
        enterProceduralEarthInPlace();
      } else {
        setBanner('INFINITE PROCEDURAL TERRAIN ENABLED FOREVER', 2.4);
        emitHud();
      }
    },
    returnToCityFromPrompt: () => {
      proceduralEdgePromptOpen = false;
      // Never save denial; only remember forever when infinite terrain is allowed
      if (earthMode === 'horizon_city') {
        player.x = THREE.MathUtils.clamp(player.x, -715, 715);
        player.z = THREE.MathUtils.clamp(player.z, -695, 675);
        player.prevX = player.x;
        player.prevZ = player.z;
        player.vx *= -0.2;
        player.vz *= -0.2;
        setBanner('STAYING INSIDE HORIZON CITY', 1.8);
        emitHud();
      } else {
        applyEarthMode('horizon_city', true);
      }
    },
    returnToSpaceFromPrompt: () => {
      proceduralEdgePromptOpen = false;
      enterSpaceMode();
    },
    returnToOrbitFromPlanet: () => {
      returnToOrbitFromPlanet();
    },
    setAllowInfiniteTerrain: (allow) => {
      save.allowInfiniteTerrain = Boolean(allow);
      persistSaveData(save);
      setBanner(
        save.allowInfiniteTerrain
          ? 'UNLIMITED PROCEDURAL TERRAIN: ALWAYS ALLOWED'
          : 'PROCEDURAL TERRAIN BORDER PROMPT RESTORED',
        2.0,
      );
      emitHud();
    },
    setUiBlocked: (blocked) => {
      uiBlocked = blocked;
      if (blocked) {
        clearInputs();
        document.exitPointerLock?.();
      }
    },
    setSuspended: (value) => {
      if (suspended === value) return;
      suspended = value;
      if (!value) {
        lastTime = performance.now();
        rctx.afterDraw(tick);
      }
    },
    setWantedLevel: (stars) => {
      const thresholds = [0, 260, 760, 1560, 2860, 4660];
      const clamped = Math.max(0, Math.min(5, Math.round(stars)));
      player.chaosHeat = thresholds[clamped];
      setBanner(`WANTED HEAT SET TO ${clamped} STARS`, 1.6);
      emitHud();
    },
    healFull: () => {
      player.hp = player.maxHp;
      setBanner('VITALITY RESTORED 100%', 1.4);
      emitHud();
    },
    maxUpgrades: () => {
      let cap = save.upgradeCap ?? BASE_UPGRADE_CAP;
      const u = save.upgrades;
      const alreadyAtCap =
        u.laserPower >= cap &&
        u.flightThrust >= cap &&
        u.armorPlating >= cap &&
        u.bioDevastation >= cap;
      if (alreadyAtCap) {
        cap += UPGRADE_CAP_STEP;
        save.upgradeCap = cap;
      }
      save.upgrades = {
        laserPower: cap,
        flightThrust: cap,
        armorPlating: cap,
        bioDevastation: cap,
      };
      save.chaosPoints += 250000;
      persistSaveData(save);
      player.maxHp = 100 + save.upgrades.armorPlating * 25 + formHpBonus() + (cosmicAscended ? 25000 : 0);
      player.hp = player.maxHp;
      syncPlayerPowerScale();
      setBanner(
        alreadyAtCap
          ? `LIMIT BREAK UNLOCKED! UPGRADES RAISED TO TIER ${cap} + 250K CC!`
          : `ALL UPGRADES MAXED TO TIER ${cap} + 250K CEL CHAOS!`,
        2.4,
      );
      emitHud();
    },
    restorePlanets: () => {
      cosmic.restoreAllPlanets();
      setBanner("CEL'S UNIVERSE PLANETS RESTORED!", 2.0);
      emitHud();
    },
    getSaveData: () => save,
    prewarm: () => prewarmPromise,
    getSaveSlots: () => listSaveSlots(),
    getActiveSaveSlot: () => readActiveSaveSlot(),
    setActiveSaveSlot: (id) => {
      if (!isSaveSlotId(id)) return false;
      if (!readSaveSlot(id)) return false;
      if (!writeActiveSaveSlotPointer(id)) return false;
      activeSaveSlotId = id;
      emitHud();
      return true;
    },
    loadSaveSlot: (id) => {
      if (!isSaveSlotId(id)) return;
      const slotData = readSaveSlot(id);
      if (!slotData) {
        setBanner(`SLOT 0${id} IS EMPTY — START A NEW CHRONICLE FIRST`, 2.4);
        emitHud();
        return;
      }
      // Flush the live chronicle first: switching slots must never lose progress.
      persistSaveData(save);
      // From here on nothing may write to the outgoing slot.
      slotWritesSuppressed = true;
      // Slot blob → legacy key + IndexedDB, pointer → slot, then a hard reload.
      // Rebuilding the world in-place is unsafe (Rapier bodies, missions, FX
      // caches, audio graph), so the title screen re-boots from this save.
      promoteSaveSlotToLegacy(id);
      writeActiveSaveSlotPointer(id);
      activeSaveSlotId = id;
      reloadIntoActiveSaveSlot();
    },
    createSaveSlot: (id) => {
      if (!isSaveSlotId(id)) return;
      // Keep the live chronicle safe before it is replaced.
      persistSaveData(save);
      slotWritesSuppressed = true;
      // Fresh progress, but keybinds/graphics/mobile layout carry over.
      createFreshSaveSlot(id, { preserveFrom: save });
      writeActiveSaveSlotPointer(id);
      activeSaveSlotId = id;
      promoteSaveSlotToLegacy(id);
      reloadIntoActiveSaveSlot();
    },
    deleteSaveSlot: (id) => {
      if (!isSaveSlotId(id)) return;
      const liveSlot = readActiveSaveSlot();
      if (liveSlot !== id) {
        // Deleting an idle chronicle: no reload, the live world is untouched.
        void deleteSaveSlotRecord(id).then((res) => {
          setBanner(
            res.deleted ? `SLOT 0${id} DELETED` : `SLOT 0${id} WAS ALREADY EMPTY`,
            2.2,
          );
          emitHud();
        });
        return;
      }
      // Deleting the LIVE chronicle: stop autosaving immediately. The storage
      // layer promotes the next surviving slot (or purges every mirror) and we
      // rebuild so the deleted blob can never be resurrected from IndexedDB.
      slotWritesSuppressed = true;
      void deleteSaveSlotRecord(id).then(() => reloadIntoActiveSaveSlot());
    },
    getMissions: () => combat.missions,
    getMiniTasks: () => miniTasks.getSummaries(),
    claimDailyBounty: (id) => {
      ensureCurrentDailyBounties();
      const res = claimDailyBountyReward(dailyBountiesState, id);
      if (!res.claimedTask || res.rewardCp <= 0) return false;
      dailyBountiesState = res.state;
      save.dailyBounties = dailyBountiesState;
      save.chaosPoints += res.rewardCp;
      persistSaveData(save);
      sound.playBioSlam();
      setBanner(`CLAIMED +${res.rewardCp.toLocaleString()} CC · ${res.claimedTask.title}!`, 2.8);
      emitHud();
      return true;
    },
    setMinimapCanvas: (c) => {
      minimapCanvas = c;
      if (c) {
        drawMinimap(lastMinimapBlips, lastMinimapOffEarth);
        emitHud();
      }
    },
    cycleMinimapZoom: () => {
      minimapZoomLevel = (minimapZoomLevel + 1) % MINIMAP_ZOOM_SCALES.length;
      drawMinimap(lastMinimapBlips, lastMinimapOffEarth);
    },
    clearAllSaveData: () => {
      userClearedAllData = true;
      sound.stopDeathTheme();
      clearInputs();
      exitVehicleIfAny();
      const fresh = createDefaultSave();
      Object.assign(save, fresh);
      dailyBountiesState = syncDailyBountiesForDate(fresh.dailyBounties, getDailyBountyDateKey());
      applyCelestialForm('base', false, false);
      cheats.godMode = false;
      cheats.noCooldowns = false;
      cheats.oneHitKill = false;
      cheats.superSpeed = false;
      cheats.unlimitedCc = false;
      cheatBuffer = '';
      villainArcChapter = 1;
      villainArcProgress = 0;
      villainCompletedSet.clear();
      countedSlicedPlanets.clear();
      countedDestroyedPlanets.clear();
      villain.setAbsorptionFx(0);
      villain.setSingularityTransform(0);
      combat.clearSingularityArena();
      for (const m of combat.missions) {
        m.completed = false;
      }
      combat.setDifficulty(save.difficulty);
      combat.restartActiveMission(false);
      atmosphere.setPreset(save.atmosphere, city.wetMaterials, city.emissiveMaterials);
      applyCustomGraphics(save.graphics);
      if (inSpace || planetaryWorld.isActive() || earthMode !== 'horizon_city') {
        applyEarthMode('horizon_city', false);
      }
      resetPlayer();
      syncPlayerPowerScale();
      phase = 'title';
      document.exitPointerLock?.();
      // Slots: wipe every chronicle + shared globals + legacy/IndexedDB mirror,
      // then immediately re-home autosave in a fresh slot so old data can never
      // be resurrected by the legacy mirror or the IndexedDB hydrator.
      slotWritesSuppressed = false;
      void clearAllSaveSlotDataEnum();
      activeSaveSlotId = ensureActiveSaveSlot(save);
      persistSaveData(save);
      setBanner('ALL SAVED PROGRESS, KEYBINDS & SETTINGS CLEARED', 2.8);
      syncBodyDataset();
      emitHud();
    },
    restartUniverse: () => {
      // New game, same controls. Preserve every input/display preference but
      // wipe story, forms, cheats, city, galaxy and the Villain Arc.
      const preservedSettings = {
        keybinds: { ...save.keybinds },
        graphics: { ...save.graphics },
        quality: save.quality,
        mobileHudLayout: JSON.parse(JSON.stringify(save.mobileHudLayout)) as typeof save.mobileHudLayout,
        mobileControlsMode: save.mobileControlsMode,
        screenOrientation: save.screenOrientation,
        allowInfiniteTerrain: save.allowInfiniteTerrain,
        autoHideHud: save.autoHideHud,
        hudAlwaysShow: { ...save.hudAlwaysShow },
        difficulty: save.difficulty,
        atmosphere: save.atmosphere,
      };
      userClearedAllData = true;
      sound.stopDeathTheme();
      clearInputs();
      exitVehicleIfAny();
      const fresh = createDefaultSave();
      Object.assign(fresh, preservedSettings);
      Object.assign(save, fresh);
      dailyBountiesState = syncDailyBountiesForDate(fresh.dailyBounties, getDailyBountyDateKey());
      applyCelestialForm('base', false, false);
      cheats.godMode = false;
      cheats.noCooldowns = false;
      cheats.oneHitKill = false;
      cheats.superSpeed = false;
      cheats.unlimitedCc = false;
      cheatBuffer = '';
      villainArcChapter = 1;
      villainArcProgress = 0;
      villainCompletedSet.clear();
      countedSlicedPlanets.clear();
      countedDestroyedPlanets.clear();
      villain.setAbsorptionFx(0);
      villain.setSingularityTransform(0);
      combat.clearSingularityArena();
      for (const m of combat.missions) m.completed = false;
      combat.setDifficulty(save.difficulty);
      combat.restartActiveMission(false);
      atmosphere.setPreset(save.atmosphere, city.wetMaterials, city.emissiveMaterials);
      applyCustomGraphics(save.graphics);
      resetPlayer();
      syncPlayerPowerScale();
      phase = 'title';
      document.exitPointerLock?.();
      syncBodyDataset();
      emitHud();
      setBanner('THE UNIVERSE HAS BEEN REWOUND — CEL RETURNS TO EARTH', 4.0);
      // Clear local + IndexedDB first, then write the fresh save, then reload so
      // the city, galaxy, craters and every pooled mesh rebuild from zero.
      void (async () => {
        await clearAllPersistentSave();
        persistSaveData(save);
        window.setTimeout(() => window.location.reload(), 240);
      })();
    },
    dispose: () => {
      disposed = true;
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchstart', onTouchStartShield, { capture: true });
      window.removeEventListener('pointerdown', onUiPointerDownSound, { capture: true });
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('auxclick', onAuxClick);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      renderer.domElement.removeEventListener('click', onCanvasClick);
      for (const m of heliMissiles) scene.remove(m.mesh);
      heliMissiles.length = 0;
      if (tkHold?.chunkMesh) scene.remove(tkHold.chunkMesh);
      tkHold = null;
      for (const c of tkThrownChunks) scene.remove(c.mesh);
      tkThrownChunks.length = 0;
      tkChunkGeo.dispose();
      tkChunkMat.dispose();
      rocketGeo.dispose();
      bigMissileGeo.dispose();
      rocketMat.dispose();
      bigMissileMat.dispose();
      rapier.dispose();
      miniTasks.dispose();
      craters.dispose();
      combat.dispose();
      planetaryWorld.dispose();
      mountainFog.dispose();
      proceduralEarth.dispose();
      cosmic.dispose();
      being.dispose();
      living.dispose();
      villain.dispose();
      destructionFx.dispose();
      city.dispose();
      atmosphere.dispose();
      textures.dispose();
      sound.dispose();
      rctx.dispose();
    },
  };

  const debugGetHudPulse = () => ({
    count: hudEmitCount,
    lastHudEmitMs,
    now: performance.now(),
    keys: Array.from(keysHeld),
    speed: Math.round(Math.hypot(player.vx, player.vy, player.vz) * 2.237),
    phase,
    warp: {
      charge: warpDodgeHoldSec,
      boostTimer: warpBoostTimer,
      boostMax: warpBoostMax,
      boostPower: warpBoostPower,
      flying: player.isFlying,
      heldFrames: debugWarpHeldFrames,
      last: debugWarpLastState,
    },
  });

  const debugGetSunState = () => {
    const cosmicSpaceView = inSpace && !planetaryWorld.isActive() && !combat.singularityArenaActive;
    return {
      glare: computeSunGlare(cosmicSpaceView),
      camera: camera.position.toArray(),
      sunLight: atmosphere.sunLight.position.toArray(),
      forward: Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).toArray(),
      inSpace,
      landed: planetaryWorld.isActive(),
    };
  };

  const debugGetFormState = () => ({
    celestialForm,
    label: formStats().label,
    darkCelActive,
    shadowCelActive,
    damageMult: formStats().damageMult,
    hpBonus: formHpBonus(),
    beamMult: formStats().beamMult,
    flightMult: formStats().flightMult,
    maxHp: player.maxHp,
    hp: player.hp,
    unlocked: {
      shadow: Boolean(save.shadowCelUnlocked),
      dark: Boolean(save.darkCelUnlocked),
    },
  });

  const debugSetCameraLookAt = (x: number, y: number, z: number) => {
    const dx = x - camera.position.x;
    const dy = y - camera.position.y;
    const dz = z - camera.position.z;
    const horiz = Math.hypot(dx, dz) || 1;
    camYaw = Math.atan2(-dx, -dz);
    camPitch = THREE.MathUtils.clamp(Math.atan2(dy, horiz), -1.35, 1.35);
    snapTransitionView();
  };

  const debugSetCutsceneProgress = (progress: number) => {
    if (phase !== 'cutscene') return false;
    cutsceneTimer = THREE.MathUtils.clamp(progress, 0, 1) * cutsceneDuration;
    return true;
  };

  /** Dev-only: drop straight into a named body (including gas giants). */
  const debugLandPlanet = (bodyId: string) => {
    const body = cosmic.getBodyById(bodyId);
    if (!body) return false;
    if (phase === 'title' || phase === 'paused' || phase === 'gameover') phase = 'playing';
    if (!inSpace) enterSpaceMode();
    enterLandedPlanet(body);
    return true;
  };

  // Dev-only diagnostics for frame profiling; stripped from production builds.
  if (import.meta.env.DEV) {
    (window as unknown as { __celestialDebug?: unknown }).__celestialDebug = {
      debugSetCameraLookAt,
      debugGetHudPulse,
      debugGetSunState,
      debugSetCutsceneProgress,
      debugLandPlanet,
      debugGetFormState,
      api,
      rctx,
      city,
      living,
      combat,
      perfState,
      save,
      player,
      cosmic,
      being,
      planetaryWorld,
      atmosphere,
      craters,
      THREE,
    };
  }

  return api;
}

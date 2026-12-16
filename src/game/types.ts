export type GamePhase = 'title' | 'playing' | 'paused' | 'dying' | 'gameover' | 'victory' | 'cutscene';

export type AtmospherePreset = 'dusk' | 'night_rain' | 'day';

export type WeatherType = 'clear' | 'fog' | 'rain' | 'storm';

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra' | 'max' | 'custom';

export type WaterQuality = 'standard' | 'high' | 'ultra';

export type DestructionPhysicsMode = 'optimized' | 'physics';

export type MobileControlsMode = 'auto' | 'on' | 'off';

export type ScreenOrientationMode = 'auto' | 'landscape' | 'portrait';

export type HudWidgetId =
  | 'vitals'
  | 'powers'
  | 'minimap'
  | 'mission'
  | 'heat'
  | 'spaceBar'
  | 'spaceLabels'
  | 'hints'
  | 'fps';

export type HudAlwaysShowMap = Record<HudWidgetId, boolean>;

export type MobileMovementMode = 'dpad' | 'joystick_locked' | 'joystick_unlocked';

export type MobileButtonId =
  | 'movement'
  | 'jump'
  | 'sneak'
  | 'laser'
  | 'superLaser'
  | 'flight'
  | 'swing'
  | 'melee'
  | 'heal'
  | 'tk'
  | 'smash'
  | 'act';

export interface MobileButtonSlot {
  xPct: number; // 0..100 viewport horizontal anchor
  yPct: number; // 0..100 viewport vertical anchor (from top)
  scale: number; // 0.65..1.5
}

export interface MobileHudLayout {
  movementMode: MobileMovementMode;
  globalScale: number;
  /** Unlocked stick: base follows the thumb when enabled. Defaults off. */
  freeJoystick: boolean;
  /** Spectral ghost / afterimage halo painted behind every mobile control. */
  ghostEffect: boolean;
  /** Ghost halo strength, 0 (faintest) .. 1 (most vivid). Defaults 0.55. */
  ghostIntensity: number;
  slots: Record<MobileButtonId, MobileButtonSlot>;
}

export type SpacePowerMode = 'space' | 'earth';

export type DifficultyMode = 'normal' | 'insane';

export interface CheatState {
  godMode: boolean;
  noCooldowns: boolean;
  oneHitKill: boolean;
  superSpeed: boolean;
  unlimitedCc: boolean;
}

export interface SpacePlanetLabel {
  id: string;
  name: string;
  x: number; // 0..1 viewport
  y: number;
  distance: number;
  integrity: number;
  sliced: boolean;
  isLandable?: boolean;
  category: 'star' | 'planet' | 'gas' | 'moon' | 'blackhole' | 'galaxy';
}

export interface PlanetaryOpticsSpec {
  fisheyeStrength: number;     // Upward atmospheric light refraction (Venus/Titan thick atmospheres)
  hazeColorHex: string;        // Spectral scatter hue
  hazeDensity: number;         // Atmospheric veil intensity (0..0.65)
  heatShimmer: number;         // Thermal convection distortion (0..1)
  pulsarStrobeHz: number;      // Lighthouse radiation pulse Hz (0..12)
  chromaticAberration: number; // Dispersion / photon-sphere aberration (0..1)
  sunExposureBoost: number;    // Proximity photosphere exposure offset
}

export interface SpaceWaypoint {
  id: string;
  name: string;
  category: 'star' | 'planet' | 'gas' | 'moon' | 'blackhole' | 'belt' | 'galaxy' | 'edge';
  distance: number;
  x: number;
  y: number;
  z: number;
}

export type EarthZoneMode = 'horizon_city' | 'procedural_earth';

export type CutsceneVariant = 'absorption' | 'singularity_ending' | 'being_ending';

export interface CutsceneState {
  active: boolean;
  progress: number; // 0..1
  title: string;
  subtitle: string;
  variant?: CutsceneVariant;
}

export interface GraphicsSettings {
  resolutionScale: number;        // 0.5 .. 1.25 internal render scale
  fov: number;                    // 22 .. 144 degrees
  renderDistance: number;         // 320 .. 100000 meters (x100 in space)
  textureRenderDistance: number;  // 200 .. 2200 meters (building/entity far texture sharpness & anisotropy)
  bloomIntensity: number;         // 0.0 .. 0.85
  ambientOcclusion: 'off' | 'low' | 'high';
  shadowQuality: 'off' | 'low' | 'medium' | 'high';
  waterQuality: WaterQuality;
  destructionPhysics: DestructionPhysicsMode;
  crowdDensity: number;           // 0.0 .. 1.0
  showOrbitLines: boolean;        // Toggle Keplerian planetary/lunar/galactic orbit rings in space
  showBodyLabels: boolean;        // Toggle celestial object GUI name tags in space
  adaptivePerformance: boolean;   // Hardware-adaptive dynamic resolution, LOD budget & shadow cadence engine
  /** Mobile haptic strength for control presses (0 = off, 1 = max). */
  hapticsIntensity: number;
}

export type PedestrianAiState =
  | 'stroll'
  | 'cheer'
  | 'watch'
  | 'snitch_call'
  | 'panic_flee'
  | 'knockdown'
  | 'dead';

export type DistrictId =
  | 'APEX CORE'
  | 'SOLARIS STRIP'
  | 'VERDANT HILLS'
  | 'IRONPORT DOCKS'
  | 'LANTERN WARD'
  | 'OCEAN'
  | 'STRATOSPHERE'
  | 'DEEP SPACE'
  | 'THE EDGE OF THE UNIVERSE';

export type EnemyKind =
  | 'enforcer'       // Street trooper / tactical police chaser
  | 'sniper_drone'   // Kiter / ranged aerial hunter
  | 'riot_charger'   // Line-of-sight heavy charger
  | 'boss_titan'     // Ch.1 Midtown: Titan Breaker (Front energy shield - flank, bio-slam, or laser-overheat)
  | 'boss_valkyrie'  // Ch.2 Vice Strip: Valkyrie Harpy (Aerial gunship - laser eyes / tether turbine)
  | 'boss_behemoth'  // Ch.3 Oakwood: Apex Behemoth (Heavy juggernaut - parry blue telegraph or slam)
  | 'boss_eclipse'   // Ch.4 Harbor: Eclipse Vortex (Reactor shield - shatter pylons then annihilate)
  | 'boss_oni'       // Ch.5 Old Town: Crimson Shogun Oni (Mirror armor - immune to laser eyes, break with melee/bio-slam/parry)
  | 'boss_leviathan' // Ch.6 Harbor Sky: Sky Leviathan Rex (Winged beast - resists melee, melt with lasers/tendrils)
  | 'boss_phantom'   // Ch.7 Vice Strip: Neon Wraith Seraph (Phase shield - shatter cloak with bio-slam/devastator/parry)
  | 'boss_overlord'  // Ch.8 Midtown Spire: Archon Zero (4 Pylons + rotating adaptive power immunity)
  | 'boss_shadow_cel' // Ch.55 Grand Finale: Shadow Cel (Double-stat dark mirror clone of Cel)
  | 'boss_singularity'; // Villain Arc Ch.45 Finale: Singularity inside Cel's Singularity event horizon

export type BossMechanicPhase =
  | 'normal'
  | 'shielded'
  | 'airborne'
  | 'staggered'
  | 'pylon_shield'
  | 'laser_immune'
  | 'melee_immune'
  | 'phase_shield'
  // Singularity event-horizon mechanics (Ch.45 finale)
  | 'gravity_well'
  | 'collapse'
  | 'orb_barrage'
  | 'accretion_sweep'
  | 'phase_rift'
  | 'regen'
  | 'desperation';

/** Cel's persistent form identity. Gameplay powers unlock at 'shadow' and above. */
export type CelestialForm = 'base' | 'shadow' | 'dark' | 'celestial';

export type TelegraphType = 'none' | 'parry_blue' | 'dodge_red';

export type HeroAnimState =
  | 'idle'
  | 'idle_rotate_left'
  | 'idle_rotate_right'
  | 'walk_start'
  | 'walk'
  | 'walk_stop'
  | 'run_start'
  | 'run'
  | 'run_stop'
  | 'parkour_vault'
  | 'jump_crouch'
  | 'jump_launch'
  | 'jump_rise'
  | 'jump_fall'
  | 'jump_fall_fast'
  | 'land'
  | 'drop_run'
  | 'roll'
  | 'swing'
  | 'wall_run'
  | 'glide'
  | 'fly_hover'
  | 'fly_cruise'
  | 'fly_boost'
  | 'laser_eyes'
  | 'super_laser_charge'
  | 'super_laser_fire'
  | 'melee_1'
  | 'melee_2'
  | 'melee_3'
  | 'melee_4_slam'
  | 'melee_dropkick'
  | 'melee_uppercut'
  | 'melee_launch_kick'
  | 'melee_charge'
  | 'parry'
  | 'kneel_heal'
  | 'telekinesis'
  | 'devastator'
  | 'vehicle_enter'
  | 'driving'
  | 'vehicle_exit'
  | 'car_eject'
  | 'fallen'
  | 'panic_cower';

export interface KeyBindings {
  forward: string;
  backward: string;
  left: string;
  right: string;
  jump: string;
  sprint: string;
  flight: string;
  laserEyes: string;
  superLaser: string;
  telekinesis: string;
  tendrils: string;
  bioSlam: string;
  devastator: string;
  parry: string;
  dodge: string;
  hijack: string;
  lockOn: string;
  cameraView: string;
  photoMode: string;
  warp: string;
  reality: string;
  creation: string;
  /** Cycle base → shadow → dark → celestial (unlocked forms only). */
  formCycle: string;
  lookBehind: string;
  vehLookLeft: string;
  vehLookRight: string;
}

export const DEFAULT_KEYBINDS: KeyBindings = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  sprint: 'ShiftLeft',
  flight: 'Backquote',
  laserEyes: 'KeyE',
  superLaser: 'AltLeft',
  telekinesis: 'KeyZ',
  tendrils: 'Digit1',
  bioSlam: 'Digit2',
  devastator: 'Digit3',
  parry: 'KeyQ',
  dodge: 'ControlLeft',
  hijack: 'KeyF',
  lockOn: 'Mouse1',
  cameraView: 'KeyV',
  photoMode: 'KeyU',
  warp: 'KeyX',
  reality: 'KeyR',
  creation: 'KeyC',
  formCycle: 'KeyB',
  lookBehind: 'CapsLock',
  vehLookLeft: 'KeyQ',
  vehLookRight: 'KeyE',
};

export interface UpgradeState {
  laserPower: number;     // 0 .. upgradeCap (base 7, +7 per Limit Break to infinity)
  flightThrust: number;   // 0 .. upgradeCap
  armorPlating: number;   // 0 .. upgradeCap
  bioDevastation: number; // 0 .. upgradeCap
}

export interface MissionDef {
  id: string;
  chapter: number;
  title: string;
  district: DistrictId;
  briefing: string;
  storyLog: string;
  weaknessHint: string;
  bossKind: EnemyKind;
  bossName: string;
  spawnX: number;
  spawnZ: number;
  rewardScore: number;
  completed: boolean;
}

export type VillainMissionKind =
  | 'destroy_planets'
  | 'slice_planets'
  | 'land_planets'
  | 'destroy_buildings'
  | 'defeat_enemies'
  | 'super_beam_kills'
  | 'singularity_boss';

export interface VillainMissionDef {
  id: string;
  chapter: number; // 1..45
  title: string;
  objective: string;
  briefing: string;
  kind: VillainMissionKind;
  targetCount: number;
  targetPlanetId?: string;
  rewardCp: number;
}

export type MiniTaskId =
  | 'oldtown_circuit'
  | 'rooftop_parkour'
  | 'stunt_ramp_challenge'
  | 'district_delivery'
  | 'oldtown_demolition'
  | 'harbor_slalom'
  | 'oakwood_ridge_run'
  | 'meteor_drop_challenge'
  | 'aether_citadel_climb'
  | 'outskirts_blitz'
  | 'solaris_sky_dash'
  | 'ironport_demolition'
  | 'hero_citizen_rescue'
  | 'hero_threat_defuse';

export type MiniTaskKind = 'circuit' | 'parkour' | 'stunt' | 'delivery' | 'demolition' | 'meteor' | 'heroic';

export interface MiniTaskSummary {
  id: MiniTaskId;
  kind: MiniTaskKind;
  title: string;
  district: DistrictId;
  description: string;
  bestTimeSec: number | null;
  bestScore: number;
  startX: number;
  startZ: number;
}

export interface MiniTaskHudInfo {
  id: MiniTaskId;
  kind: MiniTaskKind;
  title: string;
  district: DistrictId;
  checkpointIndex: number;
  checkpointTotal: number;
  timeRemaining: number;
  elapsedSec: number;
  scoreMetric: string;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export type DailyBountyCategory = 'buildings' | 'vehicles' | 'props';

export type CityDistrictId = Exclude<
  DistrictId,
  'OCEAN' | 'STRATOSPHERE' | 'DEEP SPACE' | 'THE EDGE OF THE UNIVERSE'
>;

export interface DailyBountyTask {
  id: string;
  district: CityDistrictId;
  category: DailyBountyCategory;
  title: string;
  description: string;
  target: number;
  progress: number;
  rewardCp: number;
  claimed: boolean;
}

export interface DailyBountyState {
  dateKey: string;
  tasks: DailyBountyTask[];
}

export interface SaveData {
  bestScore: number;
  chaosPoints: number;
  upgrades: UpgradeState;
  upgradeCap: number; // Base 7, increases by +7 per 150,000 Cel Points Limit Break to infinity
  completedMissions: string[];
  keybinds: KeyBindings;
  atmosphere: AtmospherePreset;
  quality: QualityPreset;
  graphics: GraphicsSettings;
  mobileControlsMode: MobileControlsMode;
  mobileHudLayout?: MobileHudLayout;
  screenOrientation?: ScreenOrientationMode;
  mobileWizardCompleted?: boolean;
  /** One-time mobile graphics migration marker; 1 = balanced preset offered. */
  mobilePerfMigration?: number;
  difficulty: DifficultyMode;
  cheatUnlocked: boolean;
  darkCelUnlocked: boolean;
  darkCelActive: boolean;
  /** Form identity: base Cel, Shadow Cel (Ch.55 absorption) or Dark Cel (Ch.45 Singularity). */
  celestialForm: CelestialForm;
  shadowCelUnlocked: boolean;
  shadowCelActive: boolean;
  /**
   * One-time purchase: the hold-Alt Super Beam is armed after Shadow Cel falls.
   * Absent/false on every legacy save (old saves normalize to locked).
   */
  superLaserUnlocked?: boolean;
  /** The final Celestial Cel form has been earned by defeating the Being. */
  celestialUnlocked?: boolean;
  /** Singularity has been absorbed; all powers are conceptually unbounded. */
  cosmicAscended?: boolean;
  /** The Being of the End waypoint / fight is unlocked. */
  beingEndUnlocked?: boolean;
  /** Final reward: TOTAL CREATION god powers. */
  totalCreationUnlocked?: boolean;
  allowInfiniteTerrain?: boolean;
  autoHideHud?: boolean;
  /** One-shot PC migration: desktop defaults to a persistent HUD. */
  autoHideHudPcMigration?: boolean;
  hudAlwaysShow?: HudAlwaysShowMap;
  villainArcChapter?: number;
  villainArcProgress?: number;
  villainCompletedMissions?: string[];
  dailyBounties?: DailyBountyState;
  miniTaskBestTimes: Record<string, number>;
  miniTaskBestScores: Record<string, number>;
}

export interface AbilityCooldowns {
  laserHeat: number;       // 0..100 heat gauge
  laserOverheated: boolean;
  laserActive: boolean;
  superLaserCd: number;
  superLaserMaxCd: number;
  tendrils: number;        // remaining seconds
  tendrilsMax: number;
  bioSlam: number;
  bioSlamMax: number;
  devastator: number;
  devastatorMax: number;
  dodge: number;
  dodgeMax: number;
}

export interface BossHudInfo {
  name: string;
  title: string;
  hp: number;
  maxHp: number;
  shieldHp: number;
  maxShieldHp: number;
  phaseHint: string;
  telegraph: TelegraphType;
}

export interface LockOnScreenInfo {
  active: boolean;
  x: number; // 0..1 normalized viewport
  y: number;
  label: string;
  hpPct: number;
  telegraph: TelegraphType;
}

export interface ObjectiveMarkerInfo {
  active: boolean;
  x: number;
  y: number;
  distance: number;
  label: string;
  isOffEarth?: boolean;
}

export interface MinimapBlip {
  x: number;
  z: number;
  kind: 'enemy' | 'boss' | 'police' | 'heli' | 'objective' | 'vehicle' | 'task' | 'checkpoint';
}

export interface SunGlareInfo {
  visible: boolean;
  x: number;
  y: number;
  intensity: number;
  source: 'space' | 'planet' | 'earth';
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  surge: number;
  maxSurge: number;
  score: number;
  bestScore: number;
  chaosPoints: number;
  combo: number;
  comboTimer: number;
  notoriety: number; // 0..5 stars (villain wanted level)
  speedMph: number;
  altitudeM: number;
  district: DistrictId;
  interiorName: string | null;
  animState: HeroAnimState;
  isFlying: boolean;
  isSwinging: boolean;
  isGliding: boolean;
  isWallRunning: boolean;
  isFirstPerson: boolean;
  isDriving: boolean;
  isPilotingHeli: boolean;
  vehicleLabel: string;
  vehicleHp: number;
  vehicleMaxHp: number;
  heliBigMissileCd: number;
  heliBigMissileMaxCd: number;
  superLaserCharge: number; // 0..1
  superLaserActive: boolean;
  /** Super Beam armed (one-time purchase after the Shadow Cel victory). */
  superLaserUnlocked: boolean;
  /** Shadow Cel has fallen, so the one-time Super Beam unlock can be bought. */
  superLaserEligible: boolean;
  superLaserUnlockCost: number;
  deathProgress: number;    // 0..1 during GTA 'dying' sequence
  missionEngaged: boolean;
  serviceAvailable: boolean;
  isSonicBoom: boolean;
  atmosphere: AtmospherePreset;
  weather: WeatherType;
  weatherAuto: boolean;
  quality: QualityPreset;
  graphics: GraphicsSettings;
  mobileControlsMode: MobileControlsMode;
  mobileInputActive: boolean;
  mobileHudLayout: MobileHudLayout;
  screenOrientation: ScreenOrientationMode;
  mobileWizardCompleted: boolean;
  autoHideHud: boolean;
  hudAlwaysShow: HudAlwaysShowMap;
  fps: number;
  isGrounded: boolean;
  destroyedBodyIds: string[];
  difficulty: DifficultyMode;
  keybinds: KeyBindings;
  cheatUnlocked: boolean;
  cheats: CheatState;
  darkCelUnlocked: boolean;
  darkCelActive: boolean;
  shadowCelUnlocked: boolean;
  shadowCelActive: boolean;
  celestialForm: CelestialForm;
  celestialUnlocked: boolean;
  isHealing: boolean;
  telekinesisActive: boolean;
  telekinesisLabel: string;
  inSpace: boolean;
  spacePowerMode: SpacePowerMode;
  spaceChoking: boolean;
  spaceHazardKind?: 'none' | 'vacuum' | 'sun' | 'blackhole';
  spaceHazardRate?: number;
  spaceReentryCooldown: number;
  spaceSpeedLabel: string;
  nearestPlanetName: string;
  nearestPlanetIntegrity: number;
  nearestPlanetSliced: boolean;
  planetsDestroyed: number;
  spaceLabels: SpacePlanetLabel[];
  spaceWaypoints: SpaceWaypoint[];
  earthMode: EarthZoneMode;
  landedPlanetId: string | null;
  landedPlanetName: string;
  earthEntryChoiceOpen: boolean;
  proceduralEdgePromptOpen: boolean;
  proceduralEdgePromptContext?: 'city_exit' | 'frontier';
  allowInfiniteTerrain?: boolean;
  singularityArenaActive: boolean;
  villainArc: {
    active: boolean;
    chapter: number;
    totalChapters: number;
    title: string;
    objective: string;
    progress: number;
    target: number;
    completedCount: number;
  };
  cutscene: CutsceneState | null;
  flightAccelTier: number;
  physicsEngine: string;
  panickedNpcCount: number;
  muted: boolean;
  photoMode: boolean;
  chargePct: number;
  cooldowns: AbilityCooldowns;
  boss: BossHudInfo | null;
  lockOn: LockOnScreenInfo;
  objective: ObjectiveMarkerInfo;
  activeMissionId: string | null;
  activeMissionChapter: number;
  activeMissionTitle: string;
  activeMissionHint: string;
  missionsCompleted: number;
  totalMissions: number;
  upgradeCap: number;
  buildingsToppled: number;
  enemiesDefeated: number;
  promptText: string;
  bannerText: string;
  damageFlash: number;
  parryFlash: number;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  minimapBlips: MinimapBlip[];
  miniTask: MiniTaskHudInfo | null;
  dailyBounties: DailyBountyState;
  hardwareSummary: string;
  hasActiveInput?: boolean;
  transitionVeil?: number;
  transitionLabel?: string;
  sunGlare?: SunGlareInfo;
  insideGasRing?: { name: string; intensity: number } | null;
  gasInteriorName: string;
  cosmicAscended: boolean;
  beingEndUnlocked: boolean;
  totalCreationUnlocked: boolean;
  edgeArenaActive: boolean;
  edgeArenaName: string;
  whiteHoleActive: boolean;
  whiteHoleX: number;
  whiteHoleY: number;
  whiteHoleZ: number;
  realityCooldown: number;
  realityMaxCooldown: number;
  realityFlash: number;
  universeTear: number;
  creationMenuOpen: boolean;
  creationSelection: import('./endgame').CreationKind;
  creationCooldown: number;
}

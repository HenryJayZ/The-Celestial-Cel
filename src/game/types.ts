export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover' | 'victory';

export type AtmospherePreset = 'dusk' | 'night_rain' | 'day';

export type WeatherType = 'clear' | 'fog' | 'rain' | 'storm';

export type PedestrianAiState = 'stroll' | 'watch' | 'panic_flee' | 'knockdown';

export type DistrictId = 'MIDTOWN' | 'VICE STRIP' | 'OAKWOOD SUBURBS' | 'HARBOR DOCKS' | 'OLD TOWN' | 'OCEAN';

export type EnemyKind =
  | 'enforcer'      // Street trooper / tactical police chaser
  | 'sniper_drone'  // Kiter / ranged aerial hunter
  | 'riot_charger'  // Line-of-sight heavy charger
  | 'boss_titan'    // Midtown: Titan Breaker (Front energy shield - flank, bio-slam, or laser-overheat)
  | 'boss_valkyrie' // Vice Strip: Valkyrie Harpy (Aerial gunship - laser eyes / tether turbine)
  | 'boss_behemoth' // Oakwood: Apex Behemoth (Heavy juggernaut - parry blue telegraph or slam)
  | 'boss_eclipse'; // Harbor: Eclipse Vortex (Reactor shield - shatter pylons then annihilate)

export type BossMechanicPhase = 'normal' | 'shielded' | 'airborne' | 'staggered' | 'pylon_shield';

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
  | 'melee_1'
  | 'melee_2'
  | 'melee_3'
  | 'parry'
  | 'devastator'
  | 'vehicle_enter'
  | 'driving'
  | 'vehicle_exit';

export interface KeyBindings {
  forward: string;
  backward: string;
  left: string;
  right: string;
  jump: string;
  sprint: string;
  flight: string;
  laserEyes: string;
  tendrils: string;
  bioSlam: string;
  devastator: string;
  parry: string;
  dodge: string;
  hijack: string;
  lockOn: string;
  cameraView: string;
  photoMode: string;
}

export const DEFAULT_KEYBINDS: KeyBindings = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  sprint: 'ShiftLeft',
  flight: 'KeyR',
  laserEyes: 'KeyE',
  tendrils: 'Digit1',
  bioSlam: 'Digit2',
  devastator: 'Digit3',
  parry: 'KeyF',
  dodge: 'ControlLeft',
  hijack: 'KeyG',
  lockOn: 'Tab',
  cameraView: 'KeyV',
  photoMode: 'KeyU',
};

export interface UpgradeState {
  laserPower: number;    // 0..3
  flightThrust: number;  // 0..3
  armorPlating: number;  // 0..3
  bioDevastation: number; // 0..3
}

export interface MissionDef {
  id: string;
  title: string;
  district: DistrictId;
  briefing: string;
  bossKind: EnemyKind;
  bossName: string;
  spawnX: number;
  spawnZ: number;
  rewardScore: number;
  completed: boolean;
}

export type MiniTaskId =
  | 'oldtown_circuit'
  | 'rooftop_parkour'
  | 'stunt_ramp_challenge'
  | 'district_delivery';

export type MiniTaskKind = 'circuit' | 'parkour' | 'stunt' | 'delivery';

export interface MiniTaskSummary {
  id: MiniTaskId;
  title: string;
  subtitle: string;
  district: DistrictId;
  kind: MiniTaskKind;
  description: string;
  startX: number;
  startY: number;
  startZ: number;
  bestTimeSec: number | null;
  bestScore: number | null;
}

export interface MiniTaskHudInfo {
  active: boolean;
  id: MiniTaskId | null;
  title: string;
  kind: MiniTaskKind | null;
  status: 'idle' | 'running' | 'completed' | 'failed';
  elapsedSec: number;
  timeLimitSec: number | null;
  checkpointIndex: number;
  totalCheckpoints: number;
  distanceToNextM: number;
  currentJumpDistM: number;
  bestJumpDistM: number;
  targetJumpDistM: number;
  score: number;
  bestTimeSec: number | null;
  bestScore: number | null;
  summaryText: string;
  nearbyTaskId: MiniTaskId | null;
  nearbyTaskTitle: string;
}

export interface SaveData {
  bestScore: number;
  chaosPoints: number;
  upgrades: UpgradeState;
  completedMissions: string[];
  keybinds: KeyBindings;
  atmosphere: AtmospherePreset;
  miniTaskBestTimes: Record<string, number>;
  miniTaskBestScores: Record<string, number>;
}

export interface AbilityCooldowns {
  laserHeat: number;       // 0..100 heat gauge
  laserOverheated: boolean;
  laserActive: boolean;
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
}

export interface MinimapBlip {
  x: number;
  z: number;
  kind: 'enemy' | 'boss' | 'police' | 'heli' | 'objective' | 'vehicle' | 'task' | 'checkpoint';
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
  vehicleLabel: string;
  isSonicBoom: boolean;
  atmosphere: AtmospherePreset;
  weather: WeatherType;
  weatherAuto: boolean;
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
  activeMissionTitle: string;
  activeMissionHint: string;
  missionsCompleted: number;
  totalMissions: number;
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
  miniTask: MiniTaskHudInfo;
}

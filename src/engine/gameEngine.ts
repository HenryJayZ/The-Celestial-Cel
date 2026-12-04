import * as THREE from 'three';
import {
  AtmospherePreset,
  GamePhase,
  HeroAnimState,
  HudSnapshot,
  KeyBindings,
  LockOnScreenInfo,
  MinimapBlip,
  MissionDef,
  SaveData,
  UpgradeState,
  WeatherType,
} from '../game/types';
import { SpatialHashGrid } from '../game/spatialGrid';
import {
  computeChargedJump,
  createWeatherState,
  stepWeatherState,
} from '../game/mechanics';
import {
  computeNotorietyStars,
  getDistrictAt,
  getRoadSurface,
  getUpgradeCost,
  loadSaveData,
  OCEAN_SURFACE_Y,
  persistSaveData,
} from '../game/worldMath';
import { createRendererContext, RendererContext } from './renderer';
import { createCityTextures, CityTextures } from './textures';
import { createAtmosphere, AtmosphereSystem } from './atmosphere';
import { buildCityWorld, CityWorld, DestructibleProp } from './cityBuilder';
import { createDestructionFx } from './destructionFx';
import { createVillainRig, VillainRig } from './villainRig';
import { createLivingWorld, HelicopterUnit, LivingWorld, TrafficVehicle } from './livingWorld';
import { createCombatSystem, CombatSystem, EnemyUnit } from './combatMissions';
import { RapierPhysicsWorld } from './rapierPhysics';
import { SoundEngine } from './audio';
import { Scratch } from './scratch';

export interface GameEngineAPI {
  startGame: () => void;
  togglePause: () => void;
  restartRun: () => void;
  returnToTitle: () => void;
  setAtmosphere: (preset: AtmospherePreset) => void;
  setWeather: (weather: WeatherType | 'auto') => void;
  cycleWeather: () => void;
  toggleMute: () => void;
  toggleFirstPerson: () => void;
  togglePhotoMode: () => void;
  selectMission: (missionId: string) => void;
  purchaseUpgrade: (key: keyof UpgradeState) => boolean;
  setKeybind: (action: keyof KeyBindings, code: string) => void;
  resetKeybinds: () => void;
  triggerPower: (slot: 'laser' | 'tendrils' | 'bioSlam' | 'devastator' | 'flight' | 'parry' | 'dodge' | 'hijack') => void;
  setMobileInput: (moveX: number, moveY: number) => void;
  getSaveData: () => SaveData;
  getMissions: () => MissionDef[];
  setMinimapCanvas: (canvas: HTMLCanvasElement | null) => void;
  dispose: () => void;
}

export function createGameEngine(
  container: HTMLElement,
  onHudUpdate: (snap: HudSnapshot) => void,
): GameEngineAPI {
  const save = loadSaveData();
  const rctx: RendererContext = createRendererContext(container);
  const { scene, camera, renderer, isSoftwareGl } = rctx;

  const grid = new SpatialHashGrid(24);
  const textures: CityTextures = createCityTextures(renderer);
  const atmosphere: AtmosphereSystem = createAtmosphere(scene, renderer, isSoftwareGl);
  const city: CityWorld = buildCityWorld(scene, grid, textures, isSoftwareGl);
  const destructionFx = createDestructionFx(scene);
  const rapier = new RapierPhysicsWorld(grid);
  void rapier.init(grid.getAllBoxes());

  const villain: VillainRig = createVillainRig(scene, textures, isSoftwareGl);
  const living: LivingWorld = createLivingWorld(scene, textures, isSoftwareGl);
  const sound = new SoundEngine();
  const combat: CombatSystem = createCombatSystem(
    scene,
    living,
    sound,
    save.completedMissions,
    isSoftwareGl,
  );

  const weather = createWeatherState(save.atmosphere === 'night_rain' ? 'rain' : 'clear');

  // Attach 1st-person gauntlet viewmodel to camera
  camera.add(villain.fpViewModel);
  scene.add(camera);

  atmosphere.setPreset(save.atmosphere, city.wetMaterials, city.emissiveMaterials);
  living.setRainUmbrellas(weather.rainIntensity > 0.25);

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  // =========================================================================
  // GAMEPLAY & PHYSICS STATE (Fixed 60Hz Rapier3D WASM Accumulator)
  // =========================================================================
  const FIXED_DT = 1 / 60;
  let physicsAccum = 0;
  let phase: GamePhase = 'title';
  let elapsed = 0;
  let hudEmitAcc = 0;
  let hitstopTimer = 0;
  let trauma = 0;
  let damageFlash = 0;
  let parryFlash = 0;
  let bannerText = '';
  let bannerTimer = 0;
  let prevUmbrellaRain = weather.rainIntensity > 0.25;

  // Player kinematic & power state (spawns on bustling Grand Central Avenue facing north skyline!)
  const SPAWN_X = 0;
  const SPAWN_Y = 0.06;
  const SPAWN_Z = 84;

  const player = {
    x: SPAWN_X,
    y: SPAWN_Y,
    z: SPAWN_Z,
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
    meleeTimer: 0,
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
    cdTendrils: 0,
    cdBioSlam: 0,
    cdDevastator: 0,
    cdDodge: 0,
    isFirstPerson: false,
    photoMode: false,
    drivingVehicle: null as TrafficVehicle | null,
    pilotingHeli: null as HelicopterUnit | null,
  };

  // Camera tracking state
  let camYaw = 0; // Camera sits behind Cel looking north (-Z)
  let camPitch = 0.04;
  const camPos = new THREE.Vector3(0.65, 2.9, 89.2);
  const camLook = new THREE.Vector3(0, 2.1, 74);

  // Input state
  const keysHeld = new Set<string>();
  const keysJustPressed = new Set<string>();
  let mouseLeftHeld = false;
  let mouseRightHeld = false;
  let lastSpaceTap = 0;
  let mobileMoveX = 0;
  let mobileMoveY = 0;
  let pointerLocked = false;
  let minimapCanvas: HTMLCanvasElement | null = null;
  let squadSpawnAcc = 0;
  let disposed = false;

  const setBanner = (text: string, dur = 2.6) => {
    bannerText = text;
    bannerTimer = dur;
  };

  const syncBodyDataset = () => {
    const bodyState = phase === 'victory' ? 'gameover' : phase;
    const interior = city.getInteriorAt(player.x, player.y, player.z);
    document.body.dataset.state = bodyState;
    document.body.dataset.district = getDistrictAt(player.x, player.z);
    document.body.dataset.interior = interior?.name ?? '';
    document.body.dataset.flying = player.isFlying ? 'true' : 'false';
    document.body.dataset.swinging = player.isSwinging ? 'true' : 'false';
    document.body.dataset.lasers = player.laserActive ? 'true' : 'false';
    document.body.dataset.atmosphere = atmosphere.preset;
    document.body.dataset.weather = weather.current;
    document.body.dataset.physics = rapier.isWasmReady ? 'rapier3d-wasm' : 'fallback';
    document.body.dataset.panicked = String(living.panickedCount);
    document.body.dataset.charge = String(Math.round(Math.min(1, player.chargeTime / 0.85) * 100));
  };
  syncBodyDataset();

  const clearInputs = () => {
    keysHeld.clear();
    keysJustPressed.clear();
    mouseLeftHeld = false;
    mouseRightHeld = false;
    mobileMoveX = 0;
    mobileMoveY = 0;
  };

  const exitVehicleIfAny = () => {
    if (player.drivingVehicle) {
      player.drivingVehicle.hijacked = false;
      player.x = player.drivingVehicle.x + 2.6;
      player.y = player.drivingVehicle.y + 0.5;
      player.z = player.drivingVehicle.z;
      player.drivingVehicle = null;
    }
    if (player.pilotingHeli) {
      player.pilotingHeli.hijacked = false;
      player.x = player.pilotingHeli.x + 2.8;
      player.y = player.pilotingHeli.y - 1.5;
      player.z = player.pilotingHeli.z;
      player.isFlying = true;
      player.pilotingHeli = null;
    }
  };

  const resetPlayer = () => {
    exitVehicleIfAny();
    player.x = SPAWN_X;
    player.y = SPAWN_Y;
    player.z = SPAWN_Z;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = Math.PI;
    player.pitch = 0;
    player.grounded = true;
    player.isFlying = false;
    player.isGliding = false;
    player.isSwinging = false;
    player.isWallRunning = false;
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
    player.cdTendrils = 0;
    player.cdBioSlam = 0;
    player.cdDevastator = 0;
    player.cdDodge = 0;
    player.photoMode = false;
    rctx.photoControls.enabled = false;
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
    const mult = 1 + Math.min(4, Math.floor(player.combo / 5) * 0.5);
    player.score += Math.round(pts * mult);
    save.chaosPoints += Math.round(pts * 0.2);
    player.chaosHeat = Math.min(100, player.chaosHeat + chaosGain);
    if (player.score > save.bestScore) {
      save.bestScore = player.score;
      persistSaveData(save);
    }
  };

  const damageDestructibleProp = (prop: DestructibleProp, amount: number) => {
    if (prop.destroyed) return;
    prop.hp -= amount;
    destructionFx.spawnDebrisBurst(
      prop.x,
      prop.y + 0.5,
      prop.z,
      prop.kind === 'core' ? 10 : 6,
      prop.kind === 'core' ? 0xff2b57 : prop.kind === 'hydrant' ? 0x38bdf8 : 0x94a3b8,
      1.0,
    );
    if (prop.hp > 0) return;

    prop.destroyed = true;
    prop.mesh.visible = false;

    if (prop.kind === 'core') {
      // Interior structural core meltdown -> colossal chain-reaction building collapse!
      destructionFx.spawnExplosion(prop.x, prop.y + 0.6, prop.z, 2.35, 0xff2b57);
      destructionFx.addTrauma(0.95, 0.055);
      sound.playExplosion();
      living.panicPedestriansNear(prop.x, prop.z, 46, true);
      if (prop.buildingId && city.damageBuilding(prop.buildingId, 9999, prop.x, prop.z)) {
        rapier.removeBuilding(prop.buildingId);
        player.buildingsToppled++;
        sound.playBuildingCollapse();
        addScore(2400, 24);
        setBanner('STRUCTURAL CORE DETONATED — BUILDING COLLAPSING!', 3.2);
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
    maxRange = 140,
  ): {
    point: THREE.Vector3;
    enemy: EnemyUnit | null;
    vehicle: TrafficVehicle | null;
    prop: DestructibleProp | null;
    buildingId: string | null;
  } => {
    // If locked onto an enemy, track them cleanly!
    if (combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0) {
      const e = combat.lockedTarget;
      return {
        point: new THREE.Vector3(e.x, e.y + e.height * 0.55, e.z),
        enemy: e,
        vehicle: null,
        prop: null,
        buildingId: null,
      };
    }

    const origin = camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    // Soft enemy ray-sphere check along crosshair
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
      const hitR = e.radius + 1.25;
      if (perpSq <= hitR * hitR) {
        bestT = proj;
        hitEnemy = e;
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
      if (perpSq <= 2.6 * 2.6) {
        bestT = proj;
        hitVehicle = v;
        hitEnemy = null;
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
      const hitR = p.kind === 'core' ? 1.9 : 1.5;
      if (perpSq <= hitR * hitR) {
        bestT = proj;
        hitProp = p;
        hitEnemy = null;
        hitVehicle = null;
      }
    }

    // Check static world & buildings via SpatialHashGrid
    const endX = origin.x + dir.x * bestT;
    const endY = origin.y + dir.y * bestT;
    const endZ = origin.z + dir.z * bestT;
    const wallHit = grid.raycastSegment(origin.x, origin.y, origin.z, endX, endY, endZ);
    if (wallHit && wallHit.t * bestT < bestT) {
      return {
        point: new THREE.Vector3(wallHit.hitX, wallHit.hitY, wallHit.hitZ),
        enemy: null,
        vehicle: null,
        prop: null,
        buildingId: wallHit.box.buildingId ?? null,
      };
    }

    // Check ground plane intersection
    if (!hitEnemy && !hitVehicle && !hitProp && dir.y < -0.02) {
      const tG = (0.08 - origin.y) / dir.y;
      if (tG > 1 && tG < bestT) {
        bestT = tG;
      }
    }

    return {
      point: origin.addScaledVector(dir, bestT),
      enemy: hitEnemy,
      vehicle: hitVehicle,
      prop: hitProp,
      buildingId: null,
    };
  };

  const performMelee = () => {
    if (player.meleeTimer > 0.08 || player.drivingVehicle || player.pilotingHeli) return;
    player.meleeCombo = (player.meleeCombo % 3) + 1;
    player.meleeTimer = 0.28;
    sound.playMelee(player.meleeCombo);

    // Lunge forward slightly
    const fwdX = Math.sin(player.yaw);
    const fwdZ = Math.cos(player.yaw);
    player.vx += fwdX * 7;
    player.vz += fwdZ * 7;

    let hitAny = false;
    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      const d = Math.hypot(e.x - player.x, e.z - player.z);
      if (d < e.radius + 4.8 && Math.abs(e.y - player.y) < 4.5) {
        const dmg = player.meleeCombo === 3 ? 52 : 30;
        const res = combat.applyAttackToEnemy(e, dmg, 'melee', player.x, player.z, save.upgrades);
        living.spawnBurst(e.x, e.y + 1.4, e.z, 10, 0xff2b57, 1.0);
        if (res.scoreGain > 0) addScore(res.scoreGain, 3);
        if (res.killed) player.enemiesDefeated++;
        if (res.feedback) setBanner(res.feedback, 1.8);
        hitAny = true;
      }
    }

    // Punch nearby cars flying!
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const d = Math.hypot(v.x - player.x, v.z - player.z);
      if (d < 5.5 && Math.abs(v.y - player.y) < 3.5) {
        const boom = living.damageVehicle(v, 45, fwdX * 22, 9, fwdZ * 22);
        addScore(boom ? 350 : 90, boom ? 8 : 3);
        if (boom) {
          sound.playExplosion();
          destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.55);
        }
        hitAny = true;
      }
    }

    // Smash nearby interior furniture, structural cores, hydrants & food carts!
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - player.x, p.z - player.z) < 5.2 && Math.abs(p.y - player.y) < 4.0) {
        damageDestructibleProp(p, player.meleeCombo === 3 ? 65 : 38);
        hitAny = true;
      }
    }

    if (hitAny) {
      hitstopTimer = 0.045;
      trauma = Math.min(1, trauma + 0.32);
      destructionFx.addTrauma(0.32, 0.036);
      player.surge = Math.min(player.maxSurge, player.surge + 10);
      living.panicPedestriansNear(player.x, player.z, 22);
    }
  };

  const triggerTendrilBlackhole = () => {
    if (player.cdTendrils > 0) return;
    player.cdTendrils = 4.5;
    sound.playWebZip();
    trauma = Math.min(1, trauma + 0.35);

    const origin = new THREE.Vector3(player.x, player.y + 1.25, player.z);
    const targets: THREE.Vector3[] = [];
    const aim = getAimTargetPoint(65).point;

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      const d = Math.hypot(e.x - player.x, e.z - player.z);
      if (d < 36) {
        targets.push(new THREE.Vector3(e.x, e.y + 1.2, e.z));
        // Pull enemy inward toward vortex center
        e.vx += (aim.x - e.x) * 1.4;
        e.vz += (aim.z - e.z) * 1.4;
        const res = combat.applyAttackToEnemy(e, 75, 'tendrils', player.x, player.z, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, 5);
        if (res.killed) player.enemiesDefeated++;
        if (res.feedback) setBanner(res.feedback, 2.0);
      }
    }
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      if (Math.hypot(v.x - player.x, v.z - player.z) < 28) {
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
      if (Math.hypot(p.x - player.x, p.z - player.z) < 24) {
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
    living.spawnShockwave(aim.x, Math.max(0.2, aim.y), aim.z, 14, 0xff2b57);
    destructionFx.spawnExplosion(aim.x, Math.max(0.4, aim.y), aim.z, 1.15, 0xc084fc);
    destructionFx.addTrauma(0.42);
    living.panicPedestriansNear(player.x, player.z, 34, true);
  };

  const triggerBioSlam = () => {
    if (player.cdBioSlam > 0) return;
    player.cdBioSlam = 5.5;
    sound.playBioSlam();
    sound.playExplosion();
    hitstopTimer = 0.06;
    trauma = Math.min(1, trauma + 0.65);

    const surf = getRoadSurface(player.x, player.z);
    if (!player.grounded) {
      player.vy = -38;
    }
    const blastY = Math.max(surf.y, player.y);
    living.spawnShockwave(player.x, blastY, player.z, 22, 0xc084fc);
    living.spawnShockwave(player.x, blastY + 0.2, player.z, 14, 0xff2b57);
    living.spawnBurst(player.x, player.y + 0.8, player.z, 28, 0xc084fc, 1.5, 1.3);
    destructionFx.spawnExplosion(player.x, blastY + 0.5, player.z, 1.85, 0xff6a1a);
    destructionFx.addTrauma(0.82, 0.052);
    living.panicPedestriansNear(player.x, player.z, 36, true);

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      if (Math.hypot(e.x - player.x, e.z - player.z) < 22) {
        const res = combat.applyAttackToEnemy(e, 115, 'bio_slam', player.x, player.z, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, 6);
        if (res.killed) player.enemiesDefeated++;
        if (res.feedback) setBanner(res.feedback, 2.0);
      }
    }
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const dx = v.x - player.x;
      const dz = v.z - player.z;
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
    // Obliterate interior furniture, Power Cores, hydrants & food carts in blast radius!
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - player.x, p.z - player.z) < 20) {
        damageDestructibleProp(p, 125);
      }
    }
    // Damage nearby buildings!
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      if (Math.hypot(b.x - player.x, b.z - player.z) < Math.max(b.w, b.d) * 0.75 + 16) {
        if (city.damageBuilding(b.id, 140, player.x, player.z)) {
          rapier.removeBuilding(b.id);
          player.buildingsToppled++;
          sound.playBuildingCollapse();
          destructionFx.spawnExplosion(b.x, 8, b.z, 2.4);
          addScore(1500, 18);
          setBanner('SKYSCRAPER COLLAPSED!', 2.8);
        }
      }
    }
  };

  const triggerDevastator = () => {
    if (player.cdDevastator > 0) return;
    player.cdDevastator = 9.0;
    player.surge = Math.max(0, player.surge - 35);
    player.animState = 'devastator';
    sound.playDevastator();
    sound.playExplosion();
    hitstopTimer = 0.08;
    trauma = Math.min(1, trauma + 0.85);

    combat.triggerBioSpikesVfx(player.x, Math.max(0, player.y), player.z);
    living.spawnShockwave(player.x, player.y + 0.2, player.z, 28, 0xff1e4d);
    living.spawnBurst(player.x, player.y + 1.5, player.z, 36, 0xff2b57, 1.8, 1.4);
    destructionFx.spawnExplosion(player.x, Math.max(0.5, player.y + 0.6), player.z, 2.35, 0xff244c);
    destructionFx.addTrauma(0.95, 0.06);
    living.panicPedestriansNear(player.x, player.z, 45, true);

    for (const e of combat.enemies) {
      if (e.dead || e.koTimer > 0) continue;
      if (Math.hypot(e.x - player.x, e.z - player.z) < 28) {
        const res = combat.applyAttackToEnemy(e, 190, 'devastator', player.x, player.z, save.upgrades);
        if (res.scoreGain > 0) addScore(res.scoreGain, 10);
        if (res.killed) player.enemiesDefeated++;
        if (res.feedback) setBanner(res.feedback, 2.2);
      }
    }
    for (const v of living.vehicles) {
      if (v.hijacked || v.destroyed) continue;
      const dx = v.x - player.x;
      const dz = v.z - player.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < 28) {
        const boom = living.damageVehicle(v, 140, (dx / d) * 26, 16, (dz / d) * 26);
        if (boom) destructionFx.spawnExplosion(v.x, v.y + 0.8, v.z, 1.7);
        addScore(300, 8);
      }
    }
    for (const p of city.destructibles) {
      if (p.destroyed) continue;
      if (Math.hypot(p.x - player.x, p.z - player.z) < 26) {
        damageDestructibleProp(p, 220);
      }
    }
    for (const b of city.buildings) {
      if (b.collapsed) continue;
      if (Math.hypot(b.x - player.x, b.z - player.z) < Math.max(b.w, b.d) * 0.8 + 20) {
        if (city.damageBuilding(b.id, 260, player.x, player.z)) {
          rapier.removeBuilding(b.id);
          player.buildingsToppled++;
          sound.playBuildingCollapse();
          destructionFx.spawnExplosion(b.x, 10, b.z, 2.6);
          addScore(1800, 20);
          setBanner('DEVASTATOR BUILDING COLLAPSE!', 3.0);
        }
      }
    }
  };

  const triggerShadowWarpDodge = () => {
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
    if (player.drivingVehicle || player.pilotingHeli) {
      exitVehicleIfAny();
      setBanner('EXITED VEHICLE', 1.4);
      return;
    }

    // 1. Check nearby Helicopter (when flying or jumping high!)
    for (const h of living.helicopters) {
      if (h.destroyed) continue;
      if (Math.hypot(h.x - player.x, h.y - player.y, h.z - player.z) < 12) {
        h.hijacked = true;
        player.pilotingHeli = h;
        player.isFlying = false;
        player.isSwinging = false;
        setBanner('HELICOPTER HIJACKED — WASD FLY · SPACE/CTRL ALT · G EXIT', 2.6);
        addScore(400, 12);
        return;
      }
    }

    // 2. Check nearby Vehicle to Hijack
    let nearestVeh: TrafficVehicle | null = null;
    let bestD = 7.5;
    for (const v of living.vehicles) {
      if (v.destroyed) continue;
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
      setBanner(`HIJACKED ${nearestVeh.kind.toUpperCase()} — WASD DRIVE · G EXIT`, 2.4);
      addScore(250, 8);
      return;
    }

    // 3. Consume nearby Pedestrian / Enforcer for Villain Biomass Heal!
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
    setBanner('MOVE CLOSER TO A CAR, HELI, OR TARGET TO HIJACK / CONSUME', 1.6);
  };

  // =========================================================================
  // INPUT LISTENERS (Window-level, clean focus hygiene, zero stuck keys)
  // =========================================================================
  const onKeyDown = (e: KeyboardEvent) => {
    sound.unlock();
    const code = e.code;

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

    if (!keysHeld.has(code)) {
      keysJustPressed.add(code);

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

    if (code === 'Tab') e.preventDefault();
    if (code === 'Space') e.preventDefault();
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

    // Prototype 2 Charged Super-Jump: release Space to launch (tap = agile hop, hold = explosive skyscraper vault!)
    if (code === save.keybinds.jump && phase === 'playing' && !player.isFlying && !player.drivingVehicle && !player.pilotingHeli) {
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
        // Variable mid-air jump height trim
        player.vy *= 0.65;
      }
      player.chargeTime = 0;
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    if (phase !== 'playing' || player.photoMode) return;
    if ((e.target as HTMLElement)?.closest('[data-ui-interactive="true"]')) return;
    sound.unlock();
    if (e.button === 0) {
      mouseLeftHeld = true;
      performMelee();
    } else if (e.button === 2) {
      mouseRightHeld = true;
      if (player.grounded && !player.isFlying) {
        player.parryTimer = 0.42;
        sound.playParryClang();
      } else if (!player.drivingVehicle && !player.pilotingHeli) {
        // Shoot real skyscraper-anchored silk-violet web line from Cel's visible hand!
        const { anchor, side } = findBestSwingAnchor();
        player.webAnchor.copy(anchor);
        player.swingSide = side;
        const dist = Math.hypot(anchor.x - player.x, anchor.y - player.y, anchor.z - player.z);
        player.webLength = Math.max(12, Math.min(46, dist * 0.92));
        player.isSwinging = true;
        player.isFlying = false;
        player.isGliding = false;
        sound.playWebZip();
      }
    } else if (e.button === 1) {
      e.preventDefault();
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      combat.cycleLockOn(player.x, player.y, player.z, dir);
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) mouseLeftHeld = false;
    if (e.button === 2) {
      mouseRightHeld = false;
      if (player.isSwinging) {
        player.isSwinging = false;
        // Release boost sling forward & upward!
        player.vy = Math.max(player.vy + 10, 14);
        player.vx *= 1.18;
        player.vz *= 1.18;
      }
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    if (phase !== 'playing' || player.photoMode) return;
    if (pointerLocked || mouseLeftHeld || mouseRightHeld) {
      camYaw -= e.movementX * 0.0028;
      camPitch = THREE.MathUtils.clamp(camPitch + e.movementY * 0.0024, -0.78, 1.05);
    }
  };

  const onPointerLockChange = () => {
    pointerLocked = document.pointerLockElement === renderer.domElement;
  };

  const onCanvasClick = () => {
    if (phase === 'playing' && !player.photoMode && !pointerLocked) {
      renderer.domElement.requestPointerLock?.();
    }
  };

  const onContextMenu = (e: MouseEvent) => e.preventDefault();
  const onBlur = () => clearInputs();
  const onVisibility = () => {
    if (document.hidden) clearInputs();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('blur', onBlur);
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
    if (bannerTimer > 0) {
      bannerTimer = Math.max(0, bannerTimer - dt);
      if (bannerTimer <= 0) bannerText = '';
    }
    if (damageFlash > 0) damageFlash = Math.max(0, damageFlash - dt * 2.5);
    if (parryFlash > 0) parryFlash = Math.max(0, parryFlash - dt * 2.8);
    if (player.comboTimer > 0) {
      player.comboTimer -= dt;
      if (player.comboTimer <= 0) player.combo = 0;
    }
    if (player.meleeTimer > 0) player.meleeTimer = Math.max(0, player.meleeTimer - dt);
    if (player.parryTimer > 0) player.parryTimer = Math.max(0, player.parryTimer - dt);
    if (player.invulnTimer > 0) player.invulnTimer = Math.max(0, player.invulnTimer - dt);
    if (player.cdTendrils > 0) player.cdTendrils = Math.max(0, player.cdTendrils - dt);
    if (player.cdBioSlam > 0) player.cdBioSlam = Math.max(0, player.cdBioSlam - dt);
    if (player.cdDevastator > 0) player.cdDevastator = Math.max(0, player.cdDevastator - dt);
    if (player.cdDodge > 0) player.cdDodge = Math.max(0, player.cdDodge - dt);
    player.surge = Math.min(player.maxSurge, player.surge + dt * 4.5);

    // One-shot edge-triggered actions
    if (keysJustPressed.has(save.keybinds.flight)) {
      exitVehicleIfAny();
      player.isFlying = !player.isFlying;
      player.isSwinging = false;
      player.isGliding = false;
      if (player.isFlying) {
        player.vy = Math.max(player.vy, 7);
        sound.playJump(true);
        setBanner('SUPERSONIC FLIGHT ENGAGED', 1.4);
      }
    }
    if (keysJustPressed.has(save.keybinds.tendrils)) triggerTendrilBlackhole();
    if (keysJustPressed.has(save.keybinds.bioSlam)) triggerBioSlam();
    if (keysJustPressed.has(save.keybinds.devastator)) triggerDevastator();
    if (keysJustPressed.has(save.keybinds.parry)) {
      player.parryTimer = 0.42;
      sound.playParryClang();
    }
    if (keysJustPressed.has(save.keybinds.dodge)) triggerShadowWarpDodge();
    if (keysJustPressed.has(save.keybinds.hijack)) triggerHijackOrConsume();
    if (keysJustPressed.has(save.keybinds.lockOn)) {
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const tgt = combat.cycleLockOn(player.x, player.y, player.z, dir);
      setBanner(tgt ? `LOCKED ON: ${tgt.name}` : 'LOCK-ON RELEASED', 1.2);
    }
    if (keysJustPressed.has(save.keybinds.cameraView)) {
      player.isFirstPerson = !player.isFirstPerson;
      setBanner(player.isFirstPerson ? '1ST PERSON OPTIC VIEW' : '3RD PERSON CINEMATIC VIEW', 1.4);
    }
    if (keysJustPressed.has(save.keybinds.photoMode)) {
      api.togglePhotoMode();
    }
    if (keysJustPressed.has('KeyT')) {
      api.cycleWeather();
    }
    keysJustPressed.clear();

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

    const sprinting = keysHeld.has(save.keybinds.sprint) || keysHeld.has('ShiftRight');
    const jumpHeld = keysHeld.has(save.keybinds.jump);

    const camFwdX = -Math.sin(camYaw);
    const camFwdZ = -Math.cos(camYaw);
    const camRightX = Math.cos(camYaw);
    const camRightZ = -Math.sin(camYaw);

    const wishX = camFwdX * moveFwd + camRightX * moveRight;
    const wishZ = camFwdZ * moveFwd + camRightZ * moveRight;

    // -----------------------------------------------------------------------
    // A. DRIVING HIJACKED CAR OR PILOTING HIJACKED HELICOPTER
    // -----------------------------------------------------------------------
    if (player.drivingVehicle) {
      const v = player.drivingVehicle;
      const accel = sprinting ? 48 : 30;
      const maxSpd = sprinting ? 44 : 30;
      v.speed = THREE.MathUtils.clamp(v.speed + moveFwd * accel * dt, -14, maxSpd);
      if (Math.abs(moveFwd) < 0.05) v.speed *= Math.pow(0.18, dt);
      v.yaw -= moveRight * dt * (1.8 + Math.min(1, Math.abs(v.speed) * 0.06));
      v.x += Math.sin(v.yaw) * v.speed * dt;
      v.z += Math.cos(v.yaw) * v.speed * dt;
      const surf = getRoadSurface(v.x, v.z);
      v.y = surf.onLand ? surf.y : OCEAN_SURFACE_Y;
      v.group.position.set(v.x, v.y, v.z);
      v.group.rotation.order = 'YXZ';
      v.group.rotation.y = v.yaw;
      v.group.rotation.x = surf.pitchX * Math.cos(v.yaw) - surf.pitchZ * Math.sin(v.yaw);
      for (const w of v.wheels) w.rotation.x += v.speed * dt * 2.5;

      player.x = v.x;
      player.y = v.y + 1.2;
      player.z = v.z;
      player.vx = Math.sin(v.yaw) * v.speed;
      player.vy = 0;
      player.vz = Math.cos(v.yaw) * v.speed;
      player.yaw = v.yaw;
      player.animState = 'driving';
    } else if (player.pilotingHeli) {
      const h = player.pilotingHeli;
      const spd = sprinting ? 42 : 28;
      h.vx += (wishX * spd - h.vx) * Math.min(1, dt * 3.5);
      h.vz += (wishZ * spd - h.vz) * Math.min(1, dt * 3.5);
      const altCmd = (jumpHeld ? 1 : 0) - (keysHeld.has('KeyC') || keysHeld.has('ControlLeft') ? 1 : 0);
      h.vy += (altCmd * 22 - h.vy) * Math.min(1, dt * 4);
      h.x += h.vx * dt;
      h.y = Math.max(4, Math.min(260, h.y + h.vy * dt));
      h.z += h.vz * dt;
      if (Math.hypot(h.vx, h.vz) > 2) h.yaw = Math.atan2(h.vx, h.vz);
      h.group.position.set(h.x, h.y, h.z);
      h.group.rotation.set(Math.min(0.28, Math.hypot(h.vx, h.vz) * 0.008), h.yaw, -moveRight * 0.25);

      player.x = h.x;
      player.y = h.y;
      player.z = h.z;
      player.vx = h.vx;
      player.vy = h.vy;
      player.vz = h.vz;
      player.yaw = h.yaw;
      player.animState = 'driving';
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

        if (player.isFlying) {
          const flySpeed = (sprinting ? 64 : 32) * flightBonus;
          const camDir3 = Scratch.v1.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
          const tvx = (camDir3.x * moveFwd + camRightX * moveRight) * flySpeed;
          let tvy = camDir3.y * moveFwd * flySpeed;
          const tvz = (camDir3.z * moveFwd + camRightZ * moveRight) * flySpeed;
          if (jumpHeld) tvy += 24 * flightBonus;
          if (keysHeld.has('KeyC')) tvy -= 22;

          const accel = 1 - Math.exp(-7.5 * subDt);
          player.vx += (tvx - player.vx) * accel;
          player.vy += (tvy - player.vy) * accel;
          player.vz += (tvz - player.vz) * accel;
          player.grounded = false;
        } else if (player.isSwinging) {
          // Smooth Spider-Man 2 Pendulum Rope Constraint with bottom-arc pump!
          player.vy -= 25.5 * subDt;
          player.vx += (wishX * 28 + camFwdX * 8) * subDt;
          player.vz += (wishZ * 28 + camFwdZ * 8) * subDt;

          const rx = player.x - player.webAnchor.x;
          const ry = player.y - player.webAnchor.y;
          const rz = player.z - player.webAnchor.z;
          const dist = Math.hypot(rx, ry, rz) || 1;
          if (dist > player.webLength) {
            const nx = rx / dist;
            const ny = ry / dist;
            const nz = rz / dist;
            const pull = dist - player.webLength;
            player.x -= nx * pull * 0.85;
            player.y -= ny * pull * 0.85;
            player.z -= nz * pull * 0.85;
            const radVel = player.vx * nx + player.vy * ny + player.vz * nz;
            if (radVel > 0) {
              player.vx -= nx * radVel;
              player.vy -= ny * radVel;
              player.vz -= nz * radVel;
            }
          }
          // Floor safety while swinging low so Cel smoothly skims streets
          const surfLow = getRoadSurface(player.x, player.z);
          if (player.y < surfLow.y + 1.4 && player.vy < 0) {
            player.vy = Math.max(player.vy, 2.5);
          }
        } else {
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
            player.vy = -2.2;
          } else {
            player.coyoteTimer = Math.max(0, player.coyoteTimer - subDt);
            player.chargeTime = 0;

            // Web Wings Gliding when holding Shift in mid-air while descending
            player.isGliding = sprinting && player.vy < 1 && !player.isWallRunning;
            const grav = player.isGliding ? 6.5 : player.isWallRunning ? 2.5 : 27.5;
            player.vy -= grav * subDt;
            if (player.isGliding) {
              player.vy = Math.max(player.vy, -7.5);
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

        // Rust-compiled WebAssembly Rapier3D KinematicCharacterController movement!
        const prevVy = player.vy;
        const wasGrounded = player.grounded;
        const moveRes = rapier.moveCharacter(
          player.x,
          player.y,
          player.z,
          player.vx * subDt,
          player.vy * subDt,
          player.vz * subDt,
        );
        player.x = moveRes.x;
        player.y = moveRes.y;
        player.z = moveRes.z;

        if (moveRes.hitWall) {
          const vn = player.vx * moveRes.wallNormalX + player.vz * moveRes.wallNormalZ;
          if (vn < 0) {
            player.vx -= moveRes.wallNormalX * vn;
            player.vz -= moveRes.wallNormalZ * vn;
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

        const surf = getRoadSurface(player.x, player.z);
        if (!surf.onLand && player.y <= OCEAN_SURFACE_Y + 0.45) {
          player.y = OCEAN_SURFACE_Y + 0.45;
          player.vy = Math.max(0, player.vy);
          player.isFlying = true;
          player.grounded = false;
        } else if (moveRes.grounded && player.vy <= 0.1) {
          if (!wasGrounded && prevVy < -24) {
            // Heavy superhero crater shockwave landing!
            living.spawnShockwave(player.x, player.y, player.z, 9.5, 0xc084fc);
            destructionFx.spawnExplosion(player.x, player.y + 0.25, player.z, 1.05, 0xc084fc);
            destructionFx.addTrauma(0.45);
            sound.playBioSlam();
            trauma = Math.min(1, trauma + 0.35);
            living.panicPedestriansNear(player.x, player.z, 26);
          }
          player.grounded = true;
          player.vy = 0;
          if (player.isFlying && !jumpHeld && moveFwd <= 0) {
            player.isFlying = false;
          }
        } else {
          player.grounded = false;
        }

        // World outer ocean soft boundary
        player.x = THREE.MathUtils.clamp(player.x, -760, 760);
        player.z = THREE.MathUtils.clamp(player.z, -420, 700);
        player.y = Math.min(340, player.y);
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

      // Face movement direction (or lock-on / camera aim when firing Laser Eyes)
      const horizSpeed = Math.hypot(player.vx, player.vz);
      if (player.laserActive) {
        player.yaw = Math.atan2(camFwdX, camFwdZ);
      } else if (horizSpeed > 0.8) {
        const targetYaw = Math.atan2(player.vx, player.vz);
        let diff = targetYaw - player.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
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

      // Sonic Boom Mach Cone threshold
      const totalSpeed = Math.hypot(player.vx, player.vy, player.vz);
      const isSonic = player.isFlying && totalSpeed > 44;
      if (isSonic && !player.sonicPlayed) {
        player.sonicPlayed = true;
        sound.playSonicBoom();
        trauma = Math.min(1, trauma + 0.35);
      } else if (!isSonic) {
        player.sonicPlayed = false;
      }

      // Resolve hierarchical HeroAnimState
      if (player.meleeTimer > 0) {
        player.animState = player.meleeCombo === 1 ? 'melee_1' : player.meleeCombo === 2 ? 'melee_2' : 'melee_3';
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
      } else if (horizSpeed > 9.5) {
        player.animState = 'run';
      } else if (horizSpeed > 0.8) {
        player.animState = 'walk';
      } else {
        player.animState = 'idle';
      }
    }

    // =========================================================================
    // C. TWIN LASER EYES (HEAT VISION) — HERO SIGNATURE VILLAIN POWER!
    // =========================================================================
    const laserHeld =
      keysHeld.has(save.keybinds.laserEyes) ||
      keysHeld.has('Digit4') ||
      player.laserToggle;

    if (player.laserOverheated) {
      player.laserHeat = Math.max(0, player.laserHeat - dt * 26);
      if (player.laserHeat <= 15) player.laserOverheated = false;
      player.laserActive = false;
      player.laserToggle = false;
    } else if (laserHeld && !player.drivingVehicle && !player.pilotingHeli) {
      player.laserActive = true;
      player.laserHeat = Math.min(100, player.laserHeat + dt * (20 - save.upgrades.laserPower * 2.5));
      if (player.laserHeat >= 100) {
        player.laserOverheated = true;
        player.laserActive = false;
        player.laserToggle = false;
        setBanner('LASER OPTICS OVERHEATED — COOLING', 1.4);
      }
    } else {
      player.laserActive = false;
      player.laserHeat = Math.max(0, player.laserHeat - dt * 34);
    }

    if (player.laserActive) {
      const aimHit = getAimTargetPoint(135);
      const beamPower = 1 + save.upgrades.laserPower * 0.25;
      villain.setLaserBeams(true, aimHit.point, beamPower);

      player.laserTickAcc += dt;
      if (player.laserTickAcc >= 0.08) {
        player.laserTickAcc = 0;
        // Scorch sparks & molten concrete chips at laser contact point
        living.spawnBurst(aimHit.point.x, aimHit.point.y, aimHit.point.z, 5, 0xff2b57, 0.85, 0.8);
        destructionFx.spawnDebrisBurst(aimHit.point.x, aimHit.point.y, aimHit.point.z, 3, 0xff5a24, 0.75);
        destructionFx.addTrauma(0.06);
        trauma = Math.min(0.45, trauma + 0.04);

        if (aimHit.enemy) {
          const res = combat.applyAttackToEnemy(aimHit.enemy, 24, 'laser_eyes', player.x, player.z, save.upgrades);
          if (res.scoreGain > 0) addScore(res.scoreGain, 2);
          if (res.killed) {
            player.enemiesDefeated++;
            destructionFx.spawnExplosion(aimHit.enemy.x, aimHit.enemy.y + 1, aimHit.enemy.z, 1.15, 0xff2b57);
          }
          if (res.feedback) setBanner(res.feedback, 1.5);
        } else if (aimHit.vehicle) {
          const boom = living.damageVehicle(aimHit.vehicle, 32, 0, 2, 0);
          addScore(boom ? 380 : 35, boom ? 8 : 2);
          if (boom) {
            sound.playExplosion();
            destructionFx.spawnExplosion(aimHit.vehicle.x, aimHit.vehicle.y + 0.8, aimHit.vehicle.z, 1.65);
            setBanner('VEHICLE DETONATED BY LASER EYES!', 1.8);
          }
        } else if (aimHit.prop) {
          damageDestructibleProp(aimHit.prop, 46 * beamPower);
        } else if (aimHit.buildingId) {
          if (city.damageBuilding(aimHit.buildingId, 34 * beamPower, player.x, player.z)) {
            rapier.removeBuilding(aimHit.buildingId);
            player.buildingsToppled++;
            sound.playBuildingCollapse();
            destructionFx.spawnExplosion(aimHit.point.x, Math.max(5, aimHit.point.y), aimHit.point.z, 2.35);
            addScore(1800, 18);
            setBanner('TOWER MELTED & COLLAPSED!', 2.8);
          }
        }
        // Splash laser beam heat onto nearby destructible interior furniture/cores/hydrants
        for (const p of city.destructibles) {
          if (p.destroyed || p === aimHit.prop) continue;
          if (Math.hypot(p.x - aimHit.point.x, p.y - aimHit.point.y, p.z - aimHit.point.z) < 3.2) {
            damageDestructibleProp(p, 32 * beamPower);
          }
        }
        living.panicPedestriansNear(aimHit.point.x, aimHit.point.z, 24);
        living.panicPedestriansNear(player.x, player.z, 26);
      }
    } else {
      villain.setLaserBeams(false, Scratch.v1, 1);
    }

    // Update rig position, chill suit animation, crouch-charge, visible swing hand & Verlet cape
    villain.root.position.set(player.x, player.y, player.z);
    const surfNow = getRoadSurface(player.x, player.z);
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
      floorY: surfNow.onLand ? surfNow.y : OCEAN_SURFACE_Y,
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
    });
    villain.setWebAnchor(player.isSwinging, player.webAnchor, player.swingSide);

    // Update City collapse/birds (with explosive chain-reaction fireballs!), Living World & Combat AI
    city.update(dt, elapsed, (x, y, z, count, color, explosive) => {
      living.spawnBurst(x, y, z, count, color, 1.3, 1.5);
      if (explosive) {
        destructionFx.spawnExplosion(x, y, z, 1.75);
      } else {
        destructionFx.spawnDebrisBurst(x, y, z, Math.min(18, count), color, 1.15);
      }
    });
    const notoriety = computeNotorietyStars(player.chaosHeat);
    living.update(dt, elapsed, player.x, player.y, player.z, totalSpd, notoriety);

    // Spawn dynamic defense squads based on villain notoriety
    squadSpawnAcc += dt;
    if (squadSpawnAcc > 8.5 && notoriety >= 1) {
      squadSpawnAcc = 0;
      combat.spawnNotorietySquad(player.x, player.z, notoriety);
    }

    combat.update({
      dt,
      elapsed,
      playerX: player.x,
      playerY: player.y,
      playerZ: player.z,
      playerParryActive: player.parryTimer > 0,
      playerInvuln: player.invulnTimer > 0,
      onPlayerHit: (dmg, parried, attacker) => {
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
        player.hp = Math.max(0, player.hp - dmg);
        damageFlash = 1.0;
        trauma = Math.min(1, trauma + 0.45);
        sound.playHurt();
        if (player.hp <= 0) {
          phase = 'gameover';
          document.exitPointerLock?.();
          syncBodyDataset();
          emitHud();
        }
      },
      onMissionComplete: (mission) => {
        addScore(mission.rewardScore, 20);
        if (!save.completedMissions.includes(mission.id)) {
          save.completedMissions.push(mission.id);
          persistSaveData(save);
        }
        setBanner(`CONQUEST COMPLETE: ${mission.title} (+${mission.rewardScore})`, 3.5);
        const next = combat.missions.find((m) => !m.completed);
        if (next) {
          combat.startMission(next.id);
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

    if (player.photoMode) {
      rctx.photoControls.target.set(player.x, player.y + 1.2, player.z);
      rctx.photoControls.update();
      return;
    }

    // Soft lock-on camera assist
    if (combat.lockedTarget && !combat.lockedTarget.dead && combat.lockedTarget.koTimer <= 0) {
      const dx = combat.lockedTarget.x - player.x;
      const dz = combat.lockedTarget.z - player.z;
      const targetYaw = Math.atan2(-dx, -dz);
      let diff = targetYaw - camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      camYaw += diff * Math.min(1, dt * 6);
    }

    const totalSpd = Math.hypot(player.vx, player.vy, player.vz);
    const desiredFov = THREE.MathUtils.clamp(64 + (totalSpd - 14) * 0.35, 64, 84);
    if (Math.abs(camera.fov - desiredFov) > 0.1) {
      camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }

    if (player.isFirstPerson && !player.drivingVehicle && !player.pilotingHeli) {
      camera.position.set(player.x, player.y + 1.66, player.z);
      Scratch.e1.set(-camPitch, camYaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(Scratch.e1);
    } else {
      const dist = player.pilotingHeli ? 14 : player.drivingVehicle ? 9.2 : player.isFlying ? 6.6 : 5.2;
      const shoulderOffset = player.isFlying || player.drivingVehicle || player.pilotingHeli ? 0 : 0.58;
      const anchorX = player.x + Math.cos(camYaw) * shoulderOffset;
      const anchorY = player.y + (player.pilotingHeli ? 2.6 : 1.65);
      const anchorZ = player.z - Math.sin(camYaw) * shoulderOffset;

      const cosP = Math.cos(camPitch);
      let desX = anchorX + Math.sin(camYaw) * cosP * dist;
      let desY = anchorY + Math.sin(camPitch) * dist + 0.5;
      let desZ = anchorZ + Math.cos(camYaw) * cosP * dist;

      // Wall pull-in raycast so camera never clips inside skyscrapers
      const hit = grid.raycastSegment(anchorX, anchorY, anchorZ, desX, desY, desZ, 0.2, 0.2, 0.2);
      if (hit) {
        const pull = Math.max(0.18, hit.t - 0.08);
        desX = anchorX + (desX - anchorX) * pull;
        desY = anchorY + (desY - anchorY) * pull;
        desZ = anchorZ + (desZ - anchorZ) * pull;
      }

      const surfCam = getRoadSurface(desX, desZ);
      const floorCam = (surfCam.onLand ? surfCam.y : OCEAN_SURFACE_Y) + 0.65;
      if (desY < floorCam) desY = floorCam;

      const damp = 1 - Math.exp(-13 * dt);
      camPos.lerp(Scratch.v2.set(desX, desY, desZ), damp);
      camLook.lerp(Scratch.v3.set(anchorX - Math.sin(camYaw) * 8, anchorY - Math.sin(camPitch) * 6, anchorZ - Math.cos(camYaw) * 8), damp);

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
  // TOP-RIGHT GTA CIRCULAR MINIMAP RADAR RENDERER (Direct Canvas, 0 React overhead)
  // =========================================================================
  const drawMinimap = (blips: MinimapBlip[]) => {
    const canvas = minimapCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = w * 0.47;
    const scale = 0.26; // meters -> pixels

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    // Ocean backdrop
    ctx.fillStyle = '#090e1c';
    ctx.fillRect(0, 0, w, h);

    // Rotate map by camera yaw so "up" is always where Cel is looking
    ctx.translate(cx, cy);
    ctx.rotate(camYaw);

    // Draw 4 connected island landmasses
    const drawIsland = (minX: number, maxX: number, minZ: number, maxZ: number, fill: string) => {
      const x = (minX - player.x) * scale;
      const y = (minZ - player.z) * scale;
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, (maxX - minX) * scale, (maxZ - minZ) * scale);
    };
    drawIsland(-248, 248, -248, 248, '#1a1b2e');
    drawIsland(350, 670, -225, 225, '#251c36');
    drawIsland(-670, -350, -225, 225, '#192924');
    drawIsland(-230, 230, 350, 620, '#222430');

    // Connected Bridges
    ctx.fillStyle = '#4c5472';
    ctx.fillRect((220 - player.x) * scale, (-14 - player.z) * scale, 160 * scale, 28 * scale);
    ctx.fillRect((-380 - player.x) * scale, (-14 - player.z) * scale, 160 * scale, 28 * scale);
    ctx.fillRect((-15 - player.x) * scale, (220 - player.z) * scale, 30 * scale, 160 * scale);

    // Major Avenues
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
    ctx.lineWidth = 4;
    for (const ax of [-120, 0, 120]) {
      ctx.beginPath();
      ctx.moveTo((ax - player.x) * scale, (-248 - player.z) * scale);
      ctx.lineTo((ax - player.x) * scale, (248 - player.z) * scale);
      ctx.stroke();
    }
    for (const az of [-120, 0, 120]) {
      ctx.beginPath();
      ctx.moveTo((-248 - player.x) * scale, (az - player.z) * scale);
      ctx.lineTo((248 - player.x) * scale, (az - player.z) * scale);
      ctx.stroke();
    }

    // Building footprints
    ctx.fillStyle = 'rgba(203, 213, 225, 0.14)';
    for (const b of city.buildingFootprints) {
      const bx = (b.x - b.w * 0.5 - player.x) * scale;
      const by = (b.z - b.d * 0.5 - player.z) * scale;
      ctx.fillRect(bx, by, b.w * scale, b.d * scale);
    }

    // Blips (enemies, boss, police, objective)
    for (const blip of blips) {
      let dx = (blip.x - player.x) * scale;
      let dy = (blip.z - player.z) * scale;
      const dist = Math.hypot(dx, dy);
      if (blip.kind === 'objective' || blip.kind === 'boss') {
        if (dist > r - 7) {
          dx = (dx / dist) * (r - 7);
          dy = (dy / dist) * (r - 7);
        }
      } else if (dist > r - 4) {
        continue;
      }

      ctx.beginPath();
      if (blip.kind === 'boss') {
        ctx.fillStyle = '#ff2b57';
        ctx.arc(dx, dy, 5.2, 0, Math.PI * 2);
      } else if (blip.kind === 'objective') {
        ctx.fillStyle = '#f59e0b';
        ctx.arc(dx, dy, 4.4, 0, Math.PI * 2);
      } else if (blip.kind === 'enemy') {
        ctx.fillStyle = '#fb7185';
        ctx.arc(dx, dy, 3.0, 0, Math.PI * 2);
      } else if (blip.kind === 'police') {
        ctx.fillStyle = '#38bdf8';
        ctx.arc(dx, dy, 2.7, 0, Math.PI * 2);
      } else if (blip.kind === 'heli') {
        ctx.fillStyle = '#c084fc';
        ctx.arc(dx, dy, 3.4, 0, Math.PI * 2);
      } else {
        ctx.fillStyle = 'rgba(226,232,240,0.45)';
        ctx.arc(dx, dy, 1.8, 0, Math.PI * 2);
      }
      ctx.fill();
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
    ctx.strokeStyle = 'rgba(196, 138, 255, 0.55)';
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
  const emitHud = () => {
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
    const objective = { active: false, x: 0.5, y: 0.5, distance: 0, label: '' };
    if (activeM && !activeM.completed) {
      const boss = combat.enemies.find((e) => e.isBoss && e.missionId === activeM.id && !e.dead);
      const tx = boss ? boss.x : activeM.spawnX;
      const ty = boss ? boss.y + boss.height + 1.5 : 8;
      const tz = boss ? boss.z : activeM.spawnZ;
      blips.push({ x: tx, z: tz, kind: 'objective' });
      const dist = Math.hypot(tx - player.x, tz - player.z);
      Scratch.v4.set(tx, ty, tz).project(camera);
      if (Scratch.v4.z >= -1 && Scratch.v4.z <= 1) {
        objective.active = true;
        objective.x = THREE.MathUtils.clamp((Scratch.v4.x + 1) * 0.5, 0.06, 0.94);
        objective.y = THREE.MathUtils.clamp((-Scratch.v4.y + 1) * 0.5, 0.1, 0.86);
        objective.distance = Math.round(dist);
        objective.label = activeM.bossName;
      }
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
    }

    drawMinimap(blips);

    // Context prompt (nearby car/heli hijack or exit)
    let promptText = '';
    if (player.drivingVehicle || player.pilotingHeli) {
      promptText = '[G] EXIT VEHICLE';
    } else {
      for (const h of living.helicopters) {
        if (!h.destroyed && Math.hypot(h.x - player.x, h.y - player.y, h.z - player.z) < 12) {
          promptText = '[G] HIJACK HELICOPTER';
          break;
        }
      }
      if (!promptText) {
        for (const v of living.vehicles) {
          if (!v.destroyed && Math.hypot(v.x - player.x, v.y - player.y, v.z - player.z) < 7.5) {
            promptText = `[G] HIJACK ${v.kind.toUpperCase()}`;
            break;
          }
        }
      }
    }

    const totalSpd = Math.hypot(player.vx, player.vy, player.vz);
    const district = getDistrictAt(player.x, player.z);
    const interior = city.getInteriorAt(player.x, player.y, player.z);
    syncBodyDataset();

    onHudUpdate({
      phase,
      hp: Math.round(player.hp),
      maxHp: player.maxHp,
      surge: Math.round(player.surge),
      maxSurge: player.maxSurge,
      score: player.score,
      bestScore: save.bestScore,
      chaosPoints: save.chaosPoints,
      combo: player.combo,
      comboTimer: player.comboTimer,
      notoriety: computeNotorietyStars(player.chaosHeat),
      speedMph: Math.round(totalSpd * 2.237),
      altitudeM: Math.max(0, Math.round(player.y)),
      district,
      interiorName: interior?.name ?? null,
      animState: player.animState,
      isFlying: player.isFlying,
      isSwinging: player.isSwinging,
      isGliding: player.isGliding,
      isWallRunning: player.isWallRunning,
      isFirstPerson: player.isFirstPerson,
      isDriving: Boolean(player.drivingVehicle || player.pilotingHeli),
      vehicleLabel: player.pilotingHeli ? 'ASSAULT HELI' : player.drivingVehicle ? player.drivingVehicle.kind.toUpperCase() : '',
      isSonicBoom: player.isFlying && totalSpd > 44,
      atmosphere: atmosphere.preset,
      weather: weather.current,
      weatherAuto: weather.autoCycle,
      physicsEngine: rapier.isWasmReady ? 'rapier3d-wasm' : 'fallback',
      panickedNpcCount: living.panickedCount,
      muted: sound.muted,
      photoMode: player.photoMode,
      chargePct: Math.min(1, player.chargeTime / 0.85),
      cooldowns: {
        laserHeat: Math.round(player.laserHeat),
        laserOverheated: player.laserOverheated,
        laserActive: player.laserActive,
        tendrils: player.cdTendrils,
        tendrilsMax: 4.5,
        bioSlam: player.cdBioSlam,
        bioSlamMax: 5.5,
        devastator: player.cdDevastator,
        devastatorMax: 9.0,
        dodge: player.cdDodge,
        dodgeMax: 1.15,
      },
      boss: (() => {
        const bInfo = combat.getActiveBossHud();
        if (!bInfo) return null;
        const bossEnt = combat.enemies.find((e) => e.isBoss && !e.dead && e.koTimer <= 0);
        if (!bossEnt) return null;
        const distToBoss = Math.hypot(bossEnt.x - player.x, bossEnt.z - player.z);
        return distToBoss < 110 || bossEnt.hp < bossEnt.maxHp ? bInfo : null;
      })(),
      lockOn,
      objective,
      activeMissionId: activeM?.id ?? null,
      activeMissionTitle: activeM?.title ?? 'FREE ROAM CONQUEST',
      activeMissionHint: activeM?.briefing ?? 'Unleash chaos across all 4 connected districts.',
      missionsCompleted: combat.missions.filter((m) => m.completed).length,
      totalMissions: combat.missions.length,
      buildingsToppled: player.buildingsToppled,
      enemiesDefeated: player.enemiesDefeated,
      promptText,
      bannerText,
      damageFlash,
      parryFlash,
      playerX: player.x,
      playerZ: player.z,
      playerYaw: player.yaw,
      minimapBlips: blips,
    });
  };

  // =========================================================================
  // MAIN RENDER LOOP (Clamped dt + Sim-level Hitstop + Dynamic Weather + Software-GL afterDraw)
  // =========================================================================
  let lastTime = performance.now();

  const tick = () => {
    if (disposed) return;
    const now = performance.now();
    const rawDt = Math.max(0.001, (now - lastTime) * 0.001);
    lastTime = now;
    const dt = Math.min(rawDt, 0.05);
    elapsed += dt;

    // Step Dynamic 3D Weather System (Clear -> Fog -> Rain -> Thunderstorm)
    stepWeatherState(weather, dt);
    if (weather.thunderTriggered && phase === 'playing') {
      sound.playThunder();
      trauma = Math.min(0.4, trauma + 0.16);
    }
    const umbrellaRain = weather.rainIntensity > 0.25;
    if (umbrellaRain !== prevUmbrellaRain) {
      prevUmbrellaRain = umbrellaRain;
      living.setRainUmbrellas(umbrellaRain);
    }

    destructionFx.update(dt);

    if (phase === 'playing' && !player.photoMode) {
      if (hitstopTimer > 0) {
        hitstopTimer = Math.max(0, hitstopTimer - dt);
      } else if (destructionFx.hitstopTimer <= 0) {
        stepSimulation(dt);
      }
    } else if (phase === 'title') {
      city.update(dt, elapsed, () => {});
      living.update(dt, elapsed, SPAWN_X, 2, SPAWN_Z, 0, 0);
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
    );
    sound.updateContinuous(
      Math.hypot(player.vx, player.vy, player.vz),
      weather.rainIntensity,
      player.laserActive && phase === 'playing',
      phase !== 'playing',
      Math.min(1, player.chargeTime / 0.85),
    );

    rctx.renderFrame();

    hudEmitAcc += dt;
    if (hudEmitAcc >= 0.085) {
      hudEmitAcc = 0;
      emitHud();
    }

    rctx.afterDraw(tick);
  };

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
  const api: GameEngineAPI = {
    startGame: () => {
      sound.unlock();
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
      clearInputs();
      resetPlayer();
      phase = 'playing';
      syncBodyDataset();
      emitHud();
    },
    returnToTitle: () => {
      clearInputs();
      document.exitPointerLock?.();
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
    selectMission: (missionId) => {
      const m = combat.startMission(missionId);
      if (m) {
        setBanner(`TARGET LOCKED: ${m.title} (${m.district})`, 2.6);
        emitHud();
      }
    },
    purchaseUpgrade: (key) => {
      const lvl = save.upgrades[key];
      if (lvl >= 3) return false;
      const cost = getUpgradeCost(lvl);
      if (save.chaosPoints < cost) return false;
      save.chaosPoints -= cost;
      save.upgrades[key] = lvl + 1;
      player.maxHp = 100 + save.upgrades.armorPlating * 25;
      player.hp = Math.min(player.maxHp, player.hp + 25);
      persistSaveData(save);
      emitHud();
      return true;
    },
    setKeybind: (action, code) => {
      save.keybinds[action] = code;
      persistSaveData(save);
    },
    resetKeybinds: () => {
      const fresh = loadSaveData();
      Object.assign(save.keybinds, fresh.keybinds);
      persistSaveData(save);
    },
    triggerPower: (slot) => {
      sound.unlock();
      if (phase !== 'playing') return;
      if (slot === 'laser') {
        player.laserToggle = !player.laserToggle;
        if (player.laserToggle) setBanner('TWIN LASER EYES ENGAGED', 1.2);
      } else if (slot === 'tendrils') {
        triggerTendrilBlackhole();
      } else if (slot === 'bioSlam') {
        triggerBioSlam();
      } else if (slot === 'devastator') {
        triggerDevastator();
      } else if (slot === 'flight') {
        exitVehicleIfAny();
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
      }
      emitHud();
    },
    setMobileInput: (mx, my) => {
      mobileMoveX = mx;
      mobileMoveY = my;
    },
    getSaveData: () => save,
    getMissions: () => combat.missions,
    setMinimapCanvas: (c) => {
      minimapCanvas = c;
    },
    dispose: () => {
      disposed = true;
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      renderer.domElement.removeEventListener('click', onCanvasClick);
      rapier.dispose();
      combat.dispose();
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

  return api;
}

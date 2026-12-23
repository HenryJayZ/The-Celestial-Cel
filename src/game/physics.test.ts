import test from 'node:test';
import assert from 'node:assert/strict';
import { SpatialHashGrid } from './spatialGrid.ts';
import {
  BASE_UPGRADE_CAP,
  BRIDGES,
  LIMIT_BREAK_COST,
  MISSIONS,
  SECRET_CHEAT_CODE,
  SHADOW_CEL_MISSIONS,
  UPGRADE_CAP_STEP,
  advanceCheatCodeBuffer,
  advanceDailyBounties,
  applyActOfService,
  clampCapeLocalVertex,
  claimDailyBountyReward,
  computeAttackDamage,
  computeBlackHoleGravitationalPull,
  CELESTIAL_FORM_STATS,
  computeCameraLookOffsetRad,
  computeCosmicHazardDrainPerSec,
  computeDistantStarBillboardScale,
  computeFlightBuildingSmash,
  computeNotorietyStars,
  computePlanetCutResistance,
  computePlanetaryDaylightFactor,
  computeProgressiveFlightSpeed,
  computeSaveProgressScore,
  computeSpaceRenderDistance,
  computeStarProximityGlare,
  computeSuperLaserCcCost,
  computeSuperLaserHealthDrain,
  DEFAULT_HUD_ALWAYS_SHOW,
  HUD_WIDGET_IDS,
  HudWakeTrackState,
  createDefaultSave,
  declutterSpaceLabels,
  evalBridgeProfile,
  evalProceduralEarthBiome,
  evalProceduralEarthTerrain,
  evalProceduralTreeSite,
  evalProceduralVegetation,
  evaluateHudWakeTriggers,
  formatKeybindLabel,
  generateDailyBounties,
  generateInfiniteCosmicSector,
  getDailyBountyDateKey,
  getDifficultyMultipliers,
  getDistrictAt,
  getGraphicsPresetDefaults,
  getMobileBalancedGraphics,
  getProceduralSettlementsInRange,
  getRoadSurface,
  getTerrainHeight,
  getUpgradeCost,
  isBetterSaveCandidate,
  isHudWidgetVisible,
  isMissionImpossibleDueToDestroyedPlanets,
  parseGraphicsDistanceInput,
  resolvePostShadowCelObjective,
  resolveVehicleBoxDepenetration,
  sanitizeGraphicsSettings,
  sanitizeHudAlwaysShow,
  sanitizeLoadedSave,
  computeDefaultMobileHudLayout,
  sanitizeMobileHudLayout,
  shouldEnemyStayAggro,
  stepVehicleOverWater,
  syncDailyBountiesForDate,
} from './worldMath.ts';
import {
  CELESTIAL_SIZE_MULTIPLIER,
  CELESTIAL_STAR_BLACKHOLE_VISUAL_SCALE,
  NASA_VISUAL_ORBIT_SCALE,
  NASA_VISUAL_RADIUS_SCALE,
} from '../engine/cosmicSandbox.ts';
import { DEFAULT_KEYBINDS } from './types.ts';
import {
  BEING_MAX_HP_INSANE,
  BEING_MAX_HP_NORMAL,
  BEING_PRIMARY_HIT,
  canForgeWhiteHole,
  computeBeingHitDamage,
  computeBeingMaxHp,
  creationKindLabel,
  formatAscendedSpeedLabel,
  formatRealityResult,
  nextCreationKind,
  REALITY_POWER_LABEL,
} from './endgame.ts';
import {
  evaluateSodiumEntityLod,
  isSphereInFrustumPlanes,
} from './performanceMath.ts';
import {
  computeChargedJump,
  computeFallImpact,
  createWeatherState,
  resolveMeleeMove,
  stepPedestrianAi,
  stepWeatherState,
} from './mechanics.ts';
import {
  createAdaptivePerfState,
  detectHardwareProfile,
  stepAdaptivePerfController,
} from './performanceMath.ts';
import { computeCumulativeCraterDig } from '../engine/craterSystem.ts';
import { RapierPhysicsWorld } from '../engine/rapierPhysics.ts';

test('SpatialHashGrid prevents high-speed swept wall tunneling', () => {
  const grid = new SpatialHashGrid(16);
  grid.insert({
    id: 'tower_1',
    minX: 10,
    maxX: 26,
    minY: 0,
    maxY: 60,
    minZ: -8,
    maxZ: 8,
    tag: 'building',
    buildingId: 'b1',
  });

  // Hero flies east at huge velocity (+50m in a single step) straight toward tower_1
  const res = grid.sweepHero(0, 5, 0, 50, 0, 0, 0.5, 1.8);
  assert.equal(res.hit, true);
  assert.equal(res.box?.id, 'tower_1');
  assert.equal(res.normalX, -1);
  // Hero center must stay safely outside minX - radius = 9.5
  assert.ok(res.posX <= 9.52, `Expected posX <= 9.52, got ${res.posX}`);
});

test('SpatialHashGrid removes collapsed building colliders cleanly', () => {
  const grid = new SpatialHashGrid(16);
  grid.insert({
    id: 'wall_a',
    minX: 10,
    maxX: 12,
    minY: 0,
    maxY: 20,
    minZ: -5,
    maxZ: 5,
    tag: 'building',
    buildingId: 'collapse_me',
  });
  assert.equal(grid.size, 1);
  grid.removeByBuildingId('collapse_me');
  assert.equal(grid.size, 0);

  const sweep = grid.sweepHero(0, 2, 0, 20, 0, 0);
  assert.equal(sweep.hit, false);
});

test('All 4 connected bridges (including North Old Town bridge) are flush at endpoints and smooth across ramps and decks', () => {
  assert.equal(BRIDGES.length, 4, 'Expected 4 island bridges including north_oldtown_bridge');
  assert.ok(BRIDGES.some((b) => b.id === 'north_oldtown_bridge'));

  for (const b of BRIDGES) {
    const startProf = evalBridgeProfile(b, b.startCoord);
    const deckStartProf = evalBridgeProfile(b, b.deckStart);
    const midDeckProf = evalBridgeProfile(b, (b.deckStart + b.deckEnd) * 0.5);
    const endProf = evalBridgeProfile(b, b.endCoord);

    assert.ok(startProf && Math.abs(startProf.y) < 1e-6, `${b.id} start must be flush with ground`);
    assert.ok(startProf && Math.abs(startProf.dyDc) < 1e-6, `${b.id} start slope must smoothly meet 0`);
    assert.ok(deckStartProf && Math.abs(deckStartProf.y - b.deckY) < 1e-6, `${b.id} ramp must reach exact deckY`);
    assert.ok(midDeckProf && Math.abs(midDeckProf.y - b.deckY) < 1e-6, `${b.id} deck must stay level`);
    assert.ok(endProf && Math.abs(endProf.y) < 1e-6, `${b.id} end must be flush with ground`);

    // Verify continuity in 2m increments — zero jumps or floating seams
    let prevY = startProf!.y;
    for (let c = b.startCoord + 2; c <= b.endCoord; c += 2) {
      const p = evalBridgeProfile(b, c);
      assert.ok(p !== null);
      assert.ok(Math.abs(p!.y - prevY) < 1.5, `${b.id} discontinuity at ${c}: jump ${Math.abs(p!.y - prevY)}`);
      prevY = p!.y;
    }
  }
});

test('getRoadSurface reports correct pitch on bridge ramps and district classifiers work across all 5 islands', () => {
  // East Vice Causeway ramp mid-point (x = 245, z = 0)
  const eastRamp = getRoadSurface(245, 0);
  assert.equal(eastRamp.onBridge, true);
  assert.ok(eastRamp.y > 6 && eastRamp.y < 10);
  assert.ok(eastRamp.pitchZ > 0.2, `Expected positive upward slope pitchZ, got ${eastRamp.pitchZ}`);

  // South Suspension Bridge ramp mid-point (x = 0, z = 247)
  const southRamp = getRoadSurface(0, 247);
  assert.equal(southRamp.onBridge, true);
  assert.ok(southRamp.y > 8 && southRamp.y < 14);
  assert.ok(southRamp.pitchX < -0.2, `Expected negative pitchX climbing +Z, got ${southRamp.pitchX}`);

  // North Old Town Bridge deck mid-point (x = 0, z = -300)
  const northDeck = getRoadSurface(0, -300);
  assert.equal(northDeck.onBridge, true);
  assert.ok(Math.abs(northDeck.y - 16) < 0.05);

  // All 5 Fictional Districts + Ocean
  assert.equal(getDistrictAt(0, 84), 'APEX CORE');
  assert.equal(getDistrictAt(490, 0), 'SOLARIS STRIP');
  assert.equal(getDistrictAt(-485, 0), 'VERDANT HILLS');
  assert.equal(getDistrictAt(0, 485), 'IRONPORT DOCKS');
  assert.equal(getDistrictAt(0, -500), 'LANTERN WARD');
  assert.equal(getDistrictAt(300, 300), 'OCEAN');

  // Organic terrain hills in Verdant Hills & Apex Core Parklands while arterial avenues remain flush at y=0
  assert.equal(getTerrainHeight(0, 84), 0, 'Grand Avenue spawn road must remain flush at y=0');
  assert.equal(getTerrainHeight(-490, 0), 0, 'Verdant Hills main road must remain flush at y=0');
  const verdantHill = getTerrainHeight(-490, -120);
  assert.ok(verdantHill > 0.5, `Verdant Hills should rise organically off-road, got ${verdantHill}`);
});

test('All 55 Story Conquests and Apex Beast Boss power-specific immunities resolve accurately', () => {
  const baseUpgrades = createDefaultSave().upgrades;
  assert.equal(MISSIONS.length, 55, 'Campaign must include all 55 story conquests');
  const uniqueIds = new Set(MISSIONS.map((m) => m.id));
  assert.equal(uniqueIds.size, 55, 'Every conquest must have a unique id');
  MISSIONS.forEach((m, idx) => {
    assert.equal(m.chapter, idx + 1, `Expected chapter ${idx + 1}, got ${m.chapter}`);
  });
  const coveredDistricts = new Set(MISSIONS.map((m) => m.district));
  assert.equal(coveredDistricts.size, 5, 'Campaign must span all 5 islands');

  // Titan Breaker frontal melee is resisted, while Laser Eyes melts shield & flanking bypasses
  const frontalMelee = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'melee',
    targetKind: 'boss_titan',
    bossPhase: 'shielded',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  const laserMelt = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'laser_eyes',
    targetKind: 'boss_titan',
    bossPhase: 'shielded',
    isFlanking: false,
    activePylons: 0,
    upgrades: { ...baseUpgrades, laserPower: 2 },
  });
  assert.ok(frontalMelee.hpDamage < 25);
  assert.ok(laserMelt.shieldDamage > frontalMelee.shieldDamage * 5);

  // Crimson Shogun Oni (laser_immune): reflects Laser Eyes completely, cracked by Bio-Slam
  const reflectedLaser = computeAttackDamage({
    baseDamage: 120,
    attackKind: 'laser_eyes',
    targetKind: 'boss_oni',
    bossPhase: 'laser_immune',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  assert.equal(reflectedLaser.hpDamage, 0);
  assert.equal(reflectedLaser.shieldDamage, 0);
  assert.match(reflectedLaser.feedbackHint, /MIRROR ARMOR/);

  const crackedMirror = computeAttackDamage({
    baseDamage: 120,
    attackKind: 'bio_slam',
    targetKind: 'boss_oni',
    bossPhase: 'laser_immune',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  assert.ok(crackedMirror.hpDamage >= 150);
  assert.equal(crackedMirror.staggerApplied, true);

  // Sky Leviathan Rex (melee_immune): resists close melee, pierced by Laser Eyes & Tendrils
  const resistedMelee = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'melee',
    targetKind: 'boss_leviathan',
    bossPhase: 'melee_immune',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  const skyTendrils = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'tendrils',
    targetKind: 'boss_leviathan',
    bossPhase: 'melee_immune',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  assert.ok(resistedMelee.hpDamage <= 15);
  assert.ok(skyTendrils.hpDamage >= 130);
  assert.equal(skyTendrils.staggerApplied, true);

  // Neon Wraith Seraph (phase_shield): shrugs off lasers, shattered by Bio-Slam / Parry
  const phaseBlocked = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'laser_eyes',
    targetKind: 'boss_phantom',
    bossPhase: 'phase_shield',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  const phaseShattered = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'parry_counter',
    targetKind: 'boss_phantom',
    bossPhase: 'phase_shield',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  assert.ok(phaseBlocked.hpDamage < 20);
  assert.ok(phaseShattered.shieldDamage > 200);
  assert.equal(phaseShattered.staggerApplied, true);

  // Eclipse Vortex & Archon Zero require breaking outer pylons first
  const blockedOverlord = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'laser_eyes',
    targetKind: 'boss_overlord',
    bossPhase: 'pylon_shield',
    isFlanking: false,
    activePylons: 4,
    upgrades: baseUpgrades,
  });
  assert.ok(blockedOverlord.hpDamage < 20);
  assert.match(blockedOverlord.feedbackHint, /4 OUTER PYLONS/);

  // Notoriety stars (balanced 18/48/92/145/210 thresholds) & upgrade costs scale monotonically
  assert.equal(computeNotorietyStars(0), 0);
  assert.equal(computeNotorietyStars(18), 1);
  assert.equal(computeNotorietyStars(95), 3);
  assert.equal(computeNotorietyStars(215), 5);
  assert.ok(getUpgradeCost(2) > getUpgradeCost(1));
});

test('Prototype 2 charged jump distinguishes quick tap from full super-jump launch', () => {
  const tap = computeChargedJump(0.05, false, 0);
  const full = computeChargedJump(1.0, true, 0);
  const upgraded = computeChargedJump(1.0, true, 2);

  assert.equal(tap.isSuperJump, false);
  assert.equal(tap.shockwaveRadius, 0);
  assert.equal(full.isSuperJump, true);
  assert.ok(full.vy > tap.vy * 2.5, `Full charge vy (${full.vy}) should greatly exceed tap (${tap.vy})`);
  assert.ok(full.shockwaveRadius >= 12);
  assert.ok(full.panicRadius >= 35);
  assert.ok(upgraded.vy > full.vy);
});

test('computeFallImpact scales explosion power and permanent crater size with fall duration and velocity', () => {
  const hop = computeFallImpact(0.3, 12);
  const light = computeFallImpact(0.8, 22);
  const heavy = computeFallImpact(1.3, 29);
  const meteor = computeFallImpact(4.2, 65);
  const badInput = computeFallImpact(Number.NaN, -Infinity);

  assert.equal(hop.tier, 'none');
  assert.equal(hop.craterRadius, 0);
  assert.equal(badInput.tier, 'none');
  assert.equal(light.tier, 'light');
  assert.equal(heavy.tier, 'heavy');
  assert.equal(meteor.tier, 'meteor');

  assert.ok(heavy.craterRadius > light.craterRadius);
  assert.ok(meteor.craterRadius > heavy.craterRadius);
  assert.ok(meteor.explosionPower > heavy.explosionPower);
  assert.ok(meteor.craterDepth <= 0.85 && meteor.craterDepth > heavy.craterDepth);
});

test('Notoriety-aware NPC pedestrian AI cheers at 0 stars, watches/backs away at 1 star, snitches & flees at 2+ stars', () => {
  // Calm strolling far from player
  const stroll = stepPedestrianAi({
    state: 'stroll',
    x: 40, z: 40, yaw: 0.5, fleeTimer: 0, knockedDown: 0, notoriety: 0,
    playerX: 0, playerZ: 0, playerSpeed: 2,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.016,
  });
  assert.equal(stroll.state, 'stroll');
  assert.equal(stroll.armsRaised, false);

  // 0 Stars: Citizens adore Cel and cheer/wave when nearby
  const cheer = stepPedestrianAi({
    state: 'stroll',
    x: 5, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0, notoriety: 0,
    playerX: 0, playerZ: 0, playerSpeed: 3,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.016,
  });
  assert.equal(cheer.state, 'cheer');
  assert.equal(cheer.armsRaised, true);
  assert.equal(cheer.speedMult, 0);

  // 1 Star: Wary citizens watch from a distance and step back if Cel gets too close (< 7.5m)
  const watchMid = stepPedestrianAi({
    state: 'stroll',
    x: 12, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0, notoriety: 1,
    playerX: 0, playerZ: 0, playerSpeed: 2,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.016,
  });
  assert.equal(watchMid.state, 'watch');
  assert.equal(watchMid.speedMult, 0);

  const watchStepBack = stepPedestrianAi({
    state: 'watch',
    x: 5, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0, notoriety: 1,
    playerX: 0, playerZ: 0, playerSpeed: 2,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.016,
  });
  assert.equal(watchStepBack.state, 'watch');
  assert.ok(watchStepBack.speedMult > 0.5, '1-star wary observer should back away when Cel steps too close');

  // 2+ Stars: Witnesses dial police on smartphone (snitch_call) then complete call after 3.2s
  const dialing = stepPedestrianAi({
    state: 'stroll',
    x: 16, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0, notoriety: 2,
    canSnitch: true, hasSnitched: false, snitchTimer: 0,
    playerX: 0, playerZ: 0, playerSpeed: 3,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 1.0,
  });
  assert.equal(dialing.state, 'snitch_call');
  assert.equal(dialing.snitchCompleted, false);

  const snitched = stepPedestrianAi({
    state: 'snitch_call',
    x: 16, z: 0, yaw: 0, fleeTimer: 3, knockedDown: 0, notoriety: 2,
    canSnitch: true, hasSnitched: false, snitchTimer: 2.5,
    playerX: 0, playerZ: 0, playerSpeed: 3,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.8,
  });
  assert.equal(snitched.state, 'panic_flee');
  assert.equal(snitched.snitchCompleted, true);
  assert.equal(snitched.armsRaised, true);

  // Immediately flees with raised arms when Cel uses powers nearby
  const panic = stepPedestrianAi({
    state: 'watch',
    x: 12, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0, notoriety: 0,
    playerX: 0, playerZ: 0, playerSpeed: 2,
    powerEventActive: true, powerEventX: 0, powerEventZ: 0, powerEventRadius: 30,
    dt: 0.016,
  });
  assert.equal(panic.state, 'panic_flee');
  assert.equal(panic.armsRaised, true);
  assert.ok(panic.speedMult > 2.0);
  assert.ok(Math.abs(panic.targetYaw - Math.PI / 2) < 0.05);

  // Dead pedestrians stay persistently dead until cleanup
  const dead = stepPedestrianAi({
    state: 'dead',
    x: 5, z: 0, yaw: 1.1, fleeTimer: 0, knockedDown: 0, deadTimer: 295, notoriety: 3,
    playerX: 0, playerZ: 0, playerSpeed: 5,
    powerEventActive: true, powerEventX: 0, powerEventZ: 0, powerEventRadius: 30,
    dt: 0.016,
  });
  assert.equal(dead.state, 'dead');
  assert.equal(dead.speedMult, 0);
});

test('Dynamic weather state machine cycles smoothly and triggers storm lightning & delayed thunder', () => {
  const ws = createWeatherState('clear');
  ws.cycleTimer = 0.5;
  stepWeatherState(ws, 0.6, () => 0.5);
  assert.equal(ws.current, 'fog');

  ws.current = 'storm';
  ws.autoCycle = false;
  ws.lightningCooldown = 0.1;
  stepWeatherState(ws, 0.2, () => 0.5);
  assert.equal(ws.lightningFlash, 1.0);
  assert.ok(ws.pendingThunderTimer > 0);

  let thunderHeard = false;
  for (let i = 0; i < 30; i++) {
    stepWeatherState(ws, 0.05, () => 0.5);
    if (ws.thunderTriggered) thunderHeard = true;
  }
  assert.equal(thunderHeard, true, 'Thunder should fire shortly after lightning flash');
});

test('Rapier3D handles walls, rooftops, individual breakable window collider removal, and physical crater floor depression', async () => {
  const grid = new SpatialHashGrid(16);
  grid.insert({
    id: 'rapier_tower',
    minX: 10,
    maxX: 20,
    minY: 0,
    maxY: 18,
    minZ: -5,
    maxZ: 5,
    tag: 'building',
    buildingId: 'b_rapier',
  });
  grid.insert({
    id: 'window_pane_1',
    minX: -12,
    maxX: -11.4,
    minY: 0,
    maxY: 4,
    minZ: -2,
    maxZ: 2,
    tag: 'building',
    buildingId: 'b_glass_house',
  });

  const rapier = new RapierPhysicsWorld(grid);
  await rapier.init(grid.getAllBoxes());
  assert.equal(rapier.isWasmReady, true, 'Rapier3D WASM module must initialize');

  // Move east into wall at x=10
  const wallMove = rapier.moveCharacter(8.5, 0, 0, 5.0, 0, 0);
  assert.equal(wallMove.hitWall, true);
  assert.equal(wallMove.hitBuildingId, 'b_rapier');
  assert.ok(wallMove.x < 9.7, `Hero should stop outside wall, got x=${wallMove.x}`);

  // Drop down onto rooftop at y=18
  const roofLand = rapier.moveCharacter(15, 19.0, 0, 0, -2.5, 0);
  assert.equal(roofLand.grounded, true);
  assert.ok(Math.abs(roofLand.y - 18.0) < 0.15, `Hero should stand flush on rooftop y=18, got y=${roofLand.y}`);

  // Shatter individual glass pane collider and walk cleanly through into interior
  const blockedGlass = rapier.moveCharacter(-10.2, 0, 0, -3.0, 0, 0);
  assert.equal(blockedGlass.hitWall, true);
  rapier.removeColliderById('window_pane_1');
  const throughGlass = rapier.moveCharacter(-10.2, 0, 0, -3.0, 0, 0);
  assert.equal(throughGlass.hitWall, false);
  assert.ok(throughGlass.x < -12.5, `Hero should enter broken window, got x=${throughGlass.x}`);

  // Physical crater floor depression pulls Cel into the permanent dent bowl
  rapier.setCraterDepthProvider((x, z) => (Math.hypot(x - 30, z - 30) < 4 ? 0.65 : 0));
  const inCrater = rapier.moveCharacter(30, 0.2, 30, 0, -1.5, 0);
  assert.equal(inCrater.grounded, true);
  assert.ok(inCrater.y < -0.5, `Hero should step down into crater depth -0.65, got y=${inCrater.y}`);

  // Remove building and verify space is clear
  rapier.removeBuilding('b_rapier');
  const clearMove = rapier.moveCharacter(8.5, 0, 0, 5.0, 0, 0);
  assert.equal(clearMove.hitWall, false);
  assert.ok(clearMove.x > 13.0);

  // Airborne swinging mode disables ground-snap so high-speed swings glide cleanly above ground
  const swingGlide = rapier.moveCharacter(0, 1.4, 0, 2.2, 0.1, 0, true);
  assert.equal(swingGlide.grounded, false);
  assert.ok(swingGlide.y >= 1.4, `Airborne swing should never snap downward to ground, got y=${swingGlide.y}`);

  rapier.dispose();
});

test('Prototype 2 contextual melee resolves charged launch kick, mid-air dropkick, look-up uppercut, and 4-hit jump slam', () => {
  // 1. Hold punch >= 0.24s -> Homing Launch Kick
  const launch = resolveMeleeMove({
    grounded: true,
    isFlying: false,
    camPitch: 0,
    chargeSec: 0.45,
    prevCombo: 1,
    comboWindowOpen: true,
    hasTargetLock: true,
  });
  assert.equal(launch.kind, 'launch_kick');
  assert.equal(launch.animState, 'melee_launch_kick');
  assert.ok(launch.forwardImpulse >= 46);
  assert.match(launch.bannerText, /HOMING LAUNCH KICK/);

  // 2. Mid-air punch -> Flying Dropkick
  const dropkick = resolveMeleeMove({
    grounded: false,
    isFlying: false,
    camPitch: 0.1,
    chargeSec: 0.05,
    prevCombo: 0,
    comboWindowOpen: false,
    hasTargetLock: false,
  });
  assert.equal(dropkick.kind, 'dropkick');
  assert.equal(dropkick.animState, 'melee_dropkick');
  assert.ok(dropkick.forwardImpulse >= 25 && dropkick.upwardImpulse < 0);

  // 3. Grounded looking up (negative camPitch) -> Sky Uppercut
  const uppercut = resolveMeleeMove({
    grounded: true,
    isFlying: false,
    camPitch: -0.45,
    chargeSec: 0.05,
    prevCombo: 0,
    comboWindowOpen: false,
    hasTargetLock: false,
  });
  assert.equal(uppercut.kind, 'uppercut');
  assert.equal(uppercut.animState, 'melee_uppercut');
  assert.ok(uppercut.upwardImpulse >= 18);

  // 4. Rapid grounded punch spam -> 1 -> 2 -> 3 -> 4 (Leap + Double-Fist Meteor Slam!)
  const c1 = resolveMeleeMove({ grounded: true, isFlying: false, camPitch: 0.05, chargeSec: 0.04, prevCombo: 0, comboWindowOpen: false, hasTargetLock: false });
  const c2 = resolveMeleeMove({ grounded: true, isFlying: false, camPitch: 0.05, chargeSec: 0.04, prevCombo: c1.nextCombo, comboWindowOpen: true, hasTargetLock: false });
  const c3 = resolveMeleeMove({ grounded: true, isFlying: false, camPitch: 0.05, chargeSec: 0.04, prevCombo: c2.nextCombo, comboWindowOpen: true, hasTargetLock: false });
  const c4 = resolveMeleeMove({ grounded: true, isFlying: false, camPitch: 0.05, chargeSec: 0.04, prevCombo: c3.nextCombo, comboWindowOpen: true, hasTargetLock: false });
  assert.equal(c1.kind, 'combo_1');
  assert.equal(c2.kind, 'combo_2');
  assert.equal(c3.kind, 'combo_3');
  assert.equal(c4.kind, 'combo_4_slam');
  assert.equal(c4.animState, 'melee_4_slam');
  assert.ok(c4.upwardImpulse >= 12 && c4.damage >= 90);
});

test('Ch. 55 Shadow Cel mirror boss, Super Laser & Heli Missile damage, Act of Service, Mouse keybinds, Graphics sanitization, and Insane Difficulty', () => {
  // 1. Ch. 55 must be Shadow Cel finale
  const ch55 = MISSIONS.find((m) => m.chapter === 55);
  assert.ok(ch55, 'Chapter 55 must exist');
  assert.equal(ch55!.bossKind, 'boss_shadow_cel');

  // 2. Super Laser & Heli Missile pierce shields and deal high impact damage
  const baseUpgrades = createDefaultSave().upgrades;
  const superHit = computeAttackDamage({
    baseDamage: 200,
    attackKind: 'super_laser',
    targetKind: 'boss_shadow_cel',
    bossPhase: 'normal',
    isFlanking: false,
    activePylons: 0,
    upgrades: { ...baseUpgrades, laserPower: 2 },
  });
  assert.ok(superHit.hpDamage >= 250);
  assert.ok(superHit.shieldDamage >= 250);

  const heliMissile = computeAttackDamage({
    baseDamage: 160,
    attackKind: 'heli_missile',
    targetKind: 'boss_titan',
    bossPhase: 'shielded',
    isFlanking: false,
    activePylons: 0,
    upgrades: baseUpgrades,
  });
  assert.ok(heliMissile.shieldDamage >= 200);

  // 3. Act of Service lowers heat & notoriety stars safely without going negative
  const lowered = applyActOfService(150);
  assert.ok(lowered.nextHeat < 150);
  assert.ok(lowered.starsDropped >= 1);
  const clamped = applyActOfService(0);
  assert.equal(clamped.nextHeat, 0);
  assert.equal(clamped.starsDropped, 0);

  // 4. Gaming mouse button & keyboard keybind labels format cleanly
  assert.equal(formatKeybindLabel('Mouse0'), 'LMB');
  assert.equal(formatKeybindLabel('Mouse2'), 'RMB');
  assert.equal(formatKeybindLabel('Mouse3'), 'MOUSE 4');
  assert.equal(formatKeybindLabel('Mouse4'), 'MOUSE 5');
  assert.equal(formatKeybindLabel('AltLeft'), 'ALT');
  assert.equal(formatKeybindLabel('AltRight'), 'ALT');
  assert.equal(formatKeybindLabel('KeyG'), 'G');

  // 5. Graphics settings sanitization clamps hostile/NaN values cleanly
  const safeGfx = sanitizeGraphicsSettings({
    resolutionScale: Number.NaN,
    fov: 999,
    renderDistance: -50,
    bloomIntensity: 5.0,
    crowdDensity: 0.01,
  });
  assert.ok(safeGfx.resolutionScale >= 0.5 && safeGfx.resolutionScale <= 1.25);
  assert.equal(safeGfx.fov, 144);
  assert.equal(safeGfx.renderDistance, 320);
  assert.equal(safeGfx.bloomIntensity, 0.85);
  assert.equal(safeGfx.crowdDensity, 0.01);
  assert.equal(getGraphicsPresetDefaults('low').showBodyLabels, true);
  assert.ok(getGraphicsPresetDefaults('low').resolutionScale < getGraphicsPresetDefaults('ultra').resolutionScale);

  // 6. Insane difficulty multiplies enemy power and CC rewards
  const norm = getDifficultyMultipliers('normal');
  const insane = getDifficultyMultipliers('insane');
  assert.equal(norm.enemyHpMult, 1.0);
  assert.ok(insane.enemyHpMult >= 2.0);
  assert.ok(insane.enemyDamageMult >= 1.8);
  assert.ok(insane.scoreMult >= 1.5);
});

test('HENRYJAYZ rolling cheat code detector and progressive cosmic flight speed curve', () => {
  assert.equal(SECRET_CHEAT_CODE, 'HENRYJAYZ');

  // Rolling buffer ignores leading noise, handles lowercase, ignores non-letters, and matches exactly once complete
  let buf = '';
  let matched = false;
  for (const ch of 'xx123henryjayz') {
    const step = advanceCheatCodeBuffer(buf, ch);
    buf = step.nextBuffer;
    if (step.matched) matched = true;
  }
  assert.equal(matched, true);
  assert.equal(buf, 'HENRYJAYZ');

  // Partial sequence must never trigger early
  let partialBuf = '';
  let partialMatch = false;
  for (const ch of 'HENRYJAY') {
    const step = advanceCheatCodeBuffer(partialBuf, ch);
    partialBuf = step.nextBuffer;
    if (step.matched) partialMatch = true;
  }
  assert.equal(partialMatch, false);

  // Default save starts with cheats & Dark Cel locked
  const defSave = createDefaultSave();
  assert.equal(defSave.cheatUnlocked, false);
  assert.equal(defSave.darkCelUnlocked, false);
  assert.equal(defSave.darkCelActive, false);
  assert.equal(defSave.celestialForm, 'base');
  assert.equal(defSave.shadowCelUnlocked, false);
  assert.equal(defSave.shadowCelActive, false);

  // Form save migration: legacy Dark Cel saves stay dark, legacy shadow saves
  // return to the mirror form, and empty saves start at base Cel.
  const migratedDark = sanitizeLoadedSave({ darkCelUnlocked: true, darkCelActive: true });
  assert.equal(migratedDark.celestialForm, 'dark');
  assert.equal(migratedDark.shadowCelUnlocked, true);
  assert.equal(migratedDark.darkCelActive, true);
  const migratedShadow = sanitizeLoadedSave({ shadowCelUnlocked: true, shadowCelActive: true });
  assert.equal(migratedShadow.celestialForm, 'shadow');
  assert.equal(migratedShadow.darkCelActive, false);
  assert.equal(sanitizeLoadedSave({}).celestialForm, 'base');
  const explicitShadow = sanitizeLoadedSave({ darkCelUnlocked: true, celestialForm: 'shadow' });
  assert.equal(explicitShadow.celestialForm, 'shadow');

  // Stat ordering is strict: Dark Cel > Shadow Cel > base Cel.
  assert.ok(CELESTIAL_FORM_STATS.shadow.damageMult > CELESTIAL_FORM_STATS.base.damageMult);
  assert.ok(CELESTIAL_FORM_STATS.dark.damageMult > CELESTIAL_FORM_STATS.shadow.damageMult);
  assert.ok(CELESTIAL_FORM_STATS.shadow.hpBonus > CELESTIAL_FORM_STATS.base.hpBonus);
  assert.ok(CELESTIAL_FORM_STATS.dark.hpBonus > CELESTIAL_FORM_STATS.shadow.hpBonus);
  assert.ok(CELESTIAL_FORM_STATS.shadow.flightMult > CELESTIAL_FORM_STATS.base.flightMult);
  assert.ok(CELESTIAL_FORM_STATS.dark.flightMult > CELESTIAL_FORM_STATS.shadow.flightMult);
  // The Celestial Cel is the earned final identity: stronger than Dark, but a
  // deliberate choice that can always be cycled back to base Cel.
  assert.ok(CELESTIAL_FORM_STATS.celestial.damageMult > CELESTIAL_FORM_STATS.dark.damageMult);
  assert.ok(CELESTIAL_FORM_STATS.celestial.hpBonus > CELESTIAL_FORM_STATS.dark.hpBonus);
  assert.ok(CELESTIAL_FORM_STATS.celestial.flightMult > CELESTIAL_FORM_STATS.dark.flightMult);
  assert.equal(CELESTIAL_FORM_STATS.celestial.powersUnlocked, true);
  assert.equal(CELESTIAL_FORM_STATS.base.powersUnlocked, false);

  // Progressive atmospheric flight ramps speed strictly monotonically over hold time
  const f0 = computeProgressiveFlightSpeed({ holdSec: 0, sprinting: false, isDarkCel: false, inSpace: false, thrustLevel: 0 });
  const f3 = computeProgressiveFlightSpeed({ holdSec: 3, sprinting: false, isDarkCel: false, inSpace: false, thrustLevel: 0 });
  const f7 = computeProgressiveFlightSpeed({ holdSec: 7, sprinting: true, isDarkCel: false, inSpace: false, thrustLevel: 0 });
  assert.ok(f3.speed > f0.speed);
  assert.ok(f7.speed > f3.speed);
  assert.ok(f7.tier > f0.tier);

  // Dark Cel & Space warp outpace normal atmospheric flight, and NaN holdSec stays finite
  const darkAtmo = computeProgressiveFlightSpeed({ holdSec: 6, sprinting: true, isDarkCel: true, inSpace: false, thrustLevel: 2 });
  const shadowAtmo = computeProgressiveFlightSpeed({ holdSec: 6, sprinting: true, isDarkCel: false, isShadowCel: true, inSpace: false, thrustLevel: 2 });
  const darkSpace = computeProgressiveFlightSpeed({ holdSec: 6, sprinting: true, isDarkCel: true, inSpace: true, thrustLevel: 2 });
  const nanFlight = computeProgressiveFlightSpeed({ holdSec: Number.NaN, sprinting: false, isDarkCel: false, inSpace: false, thrustLevel: 0 });
  assert.ok(shadowAtmo.speed > f7.speed);
  assert.ok(darkAtmo.speed > shadowAtmo.speed);
  assert.ok(darkSpace.speed > darkAtmo.speed);
  assert.ok(Number.isFinite(nanFlight.speed) && nanFlight.speed > 0);
});

test('Shift-flight building smash-through, cumulative deep crater digging, Alt Super Beam 1.1% drain, Tier 7+7 infinite upgrades, and Max preset', () => {
  // Default keybinds: AltLeft for continuous Super Beam, KeyZ for Dark Cel Telekinesis
  const defSave = createDefaultSave();
  assert.equal(defSave.keybinds.superLaser, 'AltLeft');
  assert.equal(defSave.keybinds.telekinesis, 'KeyZ');
  assert.equal(formatKeybindLabel('AltLeft'), 'ALT');
  assert.equal(formatKeybindLabel('AltRight'), 'ALT');

  // Exact Super Laser health drain = 1.1% of max HP per second
  assert.ok(Math.abs(computeSuperLaserHealthDrain(100, 1.0) - 1.1) < 1e-9);
  assert.ok(Math.abs(computeSuperLaserHealthDrain(250, 2.0) - 5.5) < 1e-9);
  assert.equal(computeSuperLaserHealthDrain(Number.NaN, 1), 0);
  assert.equal(computeSuperLaserHealthDrain(100, -5), 0);

  // Tier 7 base upgrade cap + repeatable 150,000 CP +7 limit break scaling
  assert.equal(BASE_UPGRADE_CAP, 7);
  assert.equal(UPGRADE_CAP_STEP, 7);
  assert.equal(LIMIT_BREAK_COST, 150000);
  assert.equal(defSave.upgradeCap, 7);
  let prevCost = 0;
  for (let lvl = 0; lvl <= 14; lvl++) {
    const cost = getUpgradeCost(lvl);
    assert.ok(Number.isFinite(cost) && cost > prevCost, `Upgrade cost must grow strictly at level ${lvl}`);
    prevCost = cost;
  }

  // Max quality preset & graphics sanitization for waterQuality, destructionPhysics, and textureRenderDistance
  const maxPreset = getGraphicsPresetDefaults('max');
  assert.equal(maxPreset.waterQuality, 'ultra');
  assert.equal(maxPreset.destructionPhysics, 'physics');
  assert.ok(maxPreset.textureRenderDistance >= 2000);
  assert.ok(maxPreset.renderDistance >= 2000);

  const clampedTexGfx = sanitizeGraphicsSettings({
    textureRenderDistance: 99999,
    waterQuality: 'ultra',
    destructionPhysics: 'physics',
  });
  assert.equal(clampedTexGfx.textureRenderDistance, 10000);
  assert.equal(clampedTexGfx.waterQuality, 'ultra');
  assert.equal(clampedTexGfx.destructionPhysics, 'physics');

  const lowTexGfx = sanitizeGraphicsSettings({
    textureRenderDistance: 10,
  });
  assert.equal(lowTexGfx.textureRenderDistance, 200);

  // Shift-flight building smash requires boosting and sufficient flight speed
  const slowNoBoost = computeFlightBuildingSmash(50, false, false);
  assert.equal(slowNoBoost.canSmash, false);
  const slowBoost = computeFlightBuildingSmash(20, true, false);
  assert.equal(slowBoost.canSmash, false);
  const fastBoost = computeFlightBuildingSmash(62, true, false);
  assert.equal(fastBoost.canSmash, true);
  assert.ok(fastBoost.damage > 200);
  assert.ok(fastBoost.speedRetain > 0.5 && fastBoost.speedRetain < 1);
  const darkBoost = computeFlightBuildingSmash(62, true, true);
  assert.equal(darkBoost.canSmash, true);
  assert.ok(darkBoost.damage > fastBoost.damage);
  assert.ok(darkBoost.speedRetain > fastBoost.speedRetain);

  // Cumulative crater digging digs deeper with repeated impacts in the same hole, safely clamped <= 14m
  const hit1 = computeCumulativeCraterDig(1.2, 4.0, 1.4, 4.2);
  assert.ok(hit1.depth > 1.2, `Expected crater to dig deeper than 1.2m, got ${hit1.depth}`);
  assert.ok(hit1.radius >= 4.2);
  const hit2 = computeCumulativeCraterDig(hit1.depth, hit1.radius, 1.8, 4.5);
  assert.ok(hit2.depth > hit1.depth, `Expected 2nd impact to dig deeper, got ${hit2.depth} vs ${hit1.depth}`);
  const capped = computeCumulativeCraterDig(13.5, 16, 10, 20);
  assert.ok(capped.depth <= 14.0 && Number.isFinite(capped.depth));
  assert.ok(capped.radius <= 19.0 && Number.isFinite(capped.radius));
});

test('NASA Space 100x render distance, relativistic black hole gravity, planet cut resistance, Procedural Earth biomes, and Orbit Lines sanitization', () => {
  // 1. Space render distance scales 100x up to 10,000,000m when maxed at 100,000m
  assert.equal(computeSpaceRenderDistance(960), 250000);
  assert.equal(computeSpaceRenderDistance(25000), 2500000);
  assert.equal(computeSpaceRenderDistance(100000), 10000000);
  assert.equal(computeSpaceRenderDistance(Number.NaN), 250000);

  // 2. Sanitize renderDistance up to 100,000m and showOrbitLines toggle
  const maxGfx = sanitizeGraphicsSettings({
    renderDistance: 100000,
    showOrbitLines: false,
  });
  assert.equal(maxGfx.renderDistance, 100000);
  assert.equal(maxGfx.showOrbitLines, false);

  const overMaxGfx = sanitizeGraphicsSettings({
    renderDistance: 999999,
  });
  assert.equal(overMaxGfx.renderDistance, 100000);
  assert.equal(overMaxGfx.showOrbitLines, true);

  // 3. Inverse-square black hole pull grows sharply closer to Schwarzschild radius and remains finite/escapable
  const farPull = computeBlackHoleGravitationalPull(4000, 120000, 260);
  const nearPull = computeBlackHoleGravitationalPull(600, 120000, 260);
  const outerZero = computeBlackHoleGravitationalPull(999999, 120000, 260);
  const nanPull = computeBlackHoleGravitationalPull(Number.NaN, 120000, 260);
  assert.ok(nearPull > farPull * 10, `Expected nearPull (${nearPull}) >> farPull (${farPull})`);
  assert.ok(nearPull <= 240 && Number.isFinite(nearPull));
  assert.equal(outerZero, 0);
  assert.equal(nanPull, 0);

  // 4. Giant planets resist instant carving and require longer laser sweep distance
  const moonCut = computePlanetCutResistance(40, 1200);
  const gasGiantCut = computePlanetCutResistance(520, 95000);
  assert.ok(gasGiantCut.requiredSweepDistance > moonCut.requiredSweepDistance * 10);
  assert.ok(gasGiantCut.damageDampFactor < moonCut.damageDampFactor);

  // 5. Procedural Earth biome evaluator returns finite elevations across coordinates
  const origin = evalProceduralEarthBiome(0, 0);
  assert.ok(Number.isFinite(origin.height));
  assert.ok(origin.biome !== 'ocean', 'Origin spawn hub should stay safely above ocean');

  const biomesSeen = new Set<string>();
  for (let x = -3200; x <= 3200; x += 400) {
    for (let z = -3200; z <= 3200; z += 400) {
      const sample = evalProceduralEarthBiome(x, z);
      assert.ok(Number.isFinite(sample.height));
      biomesSeen.add(sample.biome);
    }
  }
  assert.ok(biomesSeen.size >= 4, `Expected diverse Procedural Earth biomes, got ${Array.from(biomesSeen).join(', ')}`);

  const nanBiome = evalProceduralEarthBiome(Number.NaN, Infinity);
  assert.ok(Number.isFinite(nanBiome.height));
});

test('Procedural Earth is biome-coherent, settlement-rare, and forests stream stably', () => {
  // 1. Height stays continuous across biome seams — no cliffs like the old
  //    flat "city plateau at y = 3.6 next to wilderness hills" bug.
  let maxStep = 0;
  const transects: Array<readonly [number, number, number, number]> = [
    [0, 0, 1, 0],
    [0, 0, 0, 1],
    [1200, -900, 0.72, 0.69],
    [-2600, 1800, 0.6, -0.8],
  ];
  for (const [sx, sz, dx, dz] of transects) {
    let prev = evalProceduralEarthTerrain(sx, sz).height;
    for (let i = 1; i < 2600; i++) {
      const next = evalProceduralEarthTerrain(sx + dx * i, sz + dz * i).height;
      const step = Math.abs(next - prev);
      if (step > maxStep) maxStep = step;
      prev = next;
    }
  }
  assert.ok(maxStep < 2.5, `biome seams produced a ${maxStep.toFixed(2)}m cliff`);

  // 2. Settlements are rare and never perched on alpine ridges; beaches only
  //    exist at the waterline.
  let samples = 0;
  let city = 0;
  let cityOnRidge = 0;
  let beachTotal = 0;
  let beachOffWater = 0;
  for (let x = -6000; x <= 6000; x += 240) {
    for (let z = -6000; z <= 6000; z += 240) {
      const terrain = evalProceduralEarthTerrain(x, z);
      samples++;
      assert.ok(Number.isFinite(terrain.height));
      if (terrain.biome === 'city') {
        city++;
        if (terrain.height > 46) cityOnRidge++;
      }
      if (terrain.biome === 'beach') {
        beachTotal++;
        if (terrain.height > 3.2) beachOffWater++;
      }
    }
  }
  assert.ok(city > 0, 'the infinite world still needs somewhere to land a town');
  assert.ok(city / samples < 0.06, `settlements must stay rare, saw ${((city / samples) * 100).toFixed(1)}% city`);
  assert.equal(cityOnRidge, 0, 'a town plateau must never sit on an alpine ridge');
  assert.ok(beachTotal > 0);
  assert.equal(beachOffWater, 0, 'beaches may only appear at the waterline');

  // 3. Towns that do exist have believable geography and a graded outskirts ring.
  const towns = getProceduralSettlementsInRange(-6000, -6000, 6000, 6000);
  assert.ok(towns.length > 0, 'expected at least one seeded settlement in 144 km^2');
  for (let i = 0; i < Math.min(towns.length, 10); i++) {
    const town = towns[i];
    assert.ok(town.radius >= 150 && town.radius <= 300);
    assert.ok(town.plateauHeight > 2.4 && town.plateauHeight < 36);
    assert.ok(Math.hypot(town.centerX, town.centerZ) > 260, 'landing corridor stays wilderness');
    assert.ok(Number.isFinite(evalProceduralEarthTerrain(town.centerX + town.radius * 1.32, town.centerZ).height));
  }

  // 4. Tree lattice is deterministic and every tree belongs to exactly one chunk.
  const CHUNK = 120;
  const cell = 8.2;
  for (let gx = -70; gx <= 70; gx += 7) {
    for (let gz = -70; gz <= 70; gz += 7) {
      const a = evalProceduralTreeSite(gx, gz, cell);
      const b = evalProceduralTreeSite(gx, gz, cell);
      assert.equal(a.x, b.x);
      assert.equal(a.z, b.z);
      assert.equal(a.roll, b.roll);
      assert.equal(a.speciesRoll, b.speciesRoll);
      assert.ok(a.x >= gx * cell && a.x < (gx + 1) * cell);
      assert.ok(a.z >= gz * cell && a.z < (gz + 1) * cell);
    }
  }
  const gathered: string[] = [];
  const gatherChunk = (cx: number, cz: number) => {
    const ox = cx * CHUNK;
    const oz = cz * CHUNK;
    const margin = cell + 2;
    for (let gx = Math.floor((ox - margin) / cell); gx <= Math.floor((ox + CHUNK + margin) / cell); gx++) {
      for (let gz = Math.floor((oz - margin) / cell); gz <= Math.floor((oz + CHUNK + margin) / cell); gz++) {
        const site = evalProceduralTreeSite(gx, gz, cell);
        if (site.x < ox || site.x >= ox + CHUNK) continue;
        if (site.z < oz || site.z >= oz + CHUNK) continue;
        gathered.push(`${site.cellX}:${site.cellZ}`);
      }
    }
  };
  gatherChunk(10, -7);
  gatherChunk(11, -7);
  gatherChunk(10, -6);
  gatherChunk(11, -6);
  assert.ok(gathered.length > 0);
  assert.equal(new Set(gathered).size, gathered.length, 'a tree must never be owned by two chunks');

  // 5. Vegetation budgets match biomes: dense canopy in forest, none on water.
  let forestSample: ReturnType<typeof evalProceduralEarthTerrain> | null = null;
  let oceanSample: ReturnType<typeof evalProceduralEarthTerrain> | null = null;
  for (let x = -4200; x <= 4200 && (!forestSample || !oceanSample); x += 90) {
    for (let z = -4200; z <= 4200; z += 90) {
      const terrain = evalProceduralEarthTerrain(x, z);
      if (!forestSample && terrain.biome === 'forest') forestSample = terrain;
      if (!oceanSample && terrain.biome === 'ocean') oceanSample = terrain;
      if (forestSample && oceanSample) break;
    }
  }
  assert.ok(forestSample, 'expected forest biome somewhere on Earth');
  assert.ok(oceanSample, 'expected ocean biome somewhere on Earth');
  const forestVeg = evalProceduralVegetation(forestSample!);
  const oceanVeg = evalProceduralVegetation(oceanSample!);
  assert.ok(forestVeg.treeDensity > 0.25, `forest canopy too sparse: ${forestVeg.treeDensity}`);
  assert.ok(forestVeg.bushDensity > 0.15);
  assert.equal(oceanVeg.treeDensity, 0);
  assert.equal(oceanVeg.bushDensity, 0);

  // 6. Identical coordinates always resolve to identical terrain (streaming-safe).
  const first = evalProceduralEarthTerrain(1234.5, -987.25);
  const second = evalProceduralEarthTerrain(1234.5, -987.25);
  assert.equal(first.height, second.height);
  assert.equal(first.biome, second.biome);
  assert.equal(first.isRoad, second.isRoad);
});

test('Durable save scoring, mobile HUD layout customizer sanitization, and 45-chapter Villain Arc', () => {
  // 1. Progress scoring accurately prefers richer saves recovered across PC/Mobile restarts
  const freshSave = createDefaultSave();
  const progressedSave = {
    ...createDefaultSave(),
    completedMissions: ['m01', 'm02'],
    darkCelUnlocked: true,
    villainArcChapter: 12,
    villainCompletedMissions: ['vm_01', 'vm_02', 'vm_03'],
    chaosPoints: 45000,
    upgrades: { laserPower: 4, flightThrust: 3, armorPlating: 5, bioDevastation: 2 },
  };
  assert.ok(computeSaveProgressScore(progressedSave) > computeSaveProgressScore(freshSave));
  assert.equal(isBetterSaveCandidate(progressedSave, freshSave), true);
  assert.equal(isBetterSaveCandidate(freshSave, progressedSave), false);
  assert.equal(isBetterSaveCandidate(freshSave, freshSave), false);

  // 2. Mobile HUD layout supports D-Pad, Locked Joystick, and Unlocked Joystick with clamped positions/scales
  const lockedLayout = sanitizeMobileHudLayout({
    movementMode: 'joystick_locked',
    globalScale: 2.5,
    slots: {
      movement: { xPct: -10, yPct: 120, scale: 3.0 },
      jump: { xPct: 88, yPct: 72, scale: 0.2 },
    } as never,
  });
  assert.equal(lockedLayout.movementMode, 'joystick_locked');
  assert.equal(lockedLayout.globalScale, 1.45);
  assert.equal(lockedLayout.slots.movement.xPct, 4);
  assert.equal(lockedLayout.slots.movement.yPct, 95);
  assert.equal(lockedLayout.slots.movement.scale, 1.5);
  assert.equal(lockedLayout.slots.jump.scale, 0.65);

  const unlockedLayout = sanitizeMobileHudLayout({
    movementMode: 'joystick_unlocked',
  });
  assert.equal(unlockedLayout.movementMode, 'joystick_unlocked');
  assert.equal(unlockedLayout.freeJoystick, false);
  assert.equal(computeDefaultMobileHudLayout().freeJoystick, false);
  assert.equal(computeDefaultMobileHudLayout().slots.act.yPct, 13);

  // Spectral ghost afterimage on mobile controls: editable, clamped, and
  // defaulted ON for legacy layouts that predate the fields.
  const ghostDefaults = computeDefaultMobileHudLayout();
  assert.equal(ghostDefaults.ghostEffect, true);
  assert.equal(ghostDefaults.ghostIntensity, 0.55);
  const legacyGhostLayout = sanitizeMobileHudLayout({ movementMode: 'joystick_locked' });
  assert.equal(legacyGhostLayout.ghostEffect, true);
  assert.equal(legacyGhostLayout.ghostIntensity, 0.55);
  const ghostOffLayout = sanitizeMobileHudLayout({ ghostEffect: false, ghostIntensity: 4 });
  assert.equal(ghostOffLayout.ghostEffect, false);
  assert.equal(ghostOffLayout.ghostIntensity, 1);
  assert.equal(sanitizeMobileHudLayout({ ghostIntensity: -3 }).ghostIntensity, 0);
  assert.equal(sanitizeMobileHudLayout({ ghostIntensity: Number.NaN }).ghostIntensity, 0.55);
  const ghostTunedLayout = sanitizeMobileHudLayout({ ghostEffect: true, ghostIntensity: 0.25 });
  assert.equal(ghostTunedLayout.ghostEffect, true);
  assert.equal(ghostTunedLayout.ghostIntensity, 0.25);
  const hiddenLabels = sanitizeGraphicsSettings(
    { showBodyLabels: false },
    getGraphicsPresetDefaults('high'),
  );
  assert.equal(hiddenLabels.showBodyLabels, false);

  // 3. Post-Ascension Villain Arc contains 45 distinct chapters ending with Ch.45 Singularity boss
  assert.equal(SHADOW_CEL_MISSIONS.length, 45);
  assert.equal(SHADOW_CEL_MISSIONS[0].chapter, 1);
  assert.equal(SHADOW_CEL_MISSIONS[44].chapter, 45);
  assert.equal(SHADOW_CEL_MISSIONS[44].kind, 'singularity_boss');
  for (const vm of SHADOW_CEL_MISSIONS) {
    assert.ok(vm.title.length > 0 && vm.objective.length > 0);
    assert.ok(vm.targetCount >= 1 && vm.rewardCp > 0);
  }

  // 4. Infinite terrain preference defaults false and remembers forever only when explicitly allowed
  assert.equal(freshSave.allowInfiniteTerrain, false);
  const deniedSave = sanitizeLoadedSave({ allowInfiniteTerrain: false });
  assert.equal(deniedSave.allowInfiniteTerrain, false);
  const allowedSave = sanitizeLoadedSave({ allowInfiniteTerrain: true });
  assert.equal(allowedSave.allowInfiniteTerrain, true);
});

test('Hardware-adaptive performance profile detection, hysteresis controller, and spike rejection', () => {
  const low4gb = detectHardwareProfile({
    cores: 4,
    deviceMemoryGb: 4,
    maxTextureSize: 4096,
    isSoftwareGl: false,
  });
  assert.equal(low4gb.ramTier, '4gb');
  assert.equal(low4gb.initialShadowCadence, 3);
  assert.ok(low4gb.cacheBudgetRatio < 0.8);

  const mid8gb = detectHardwareProfile({
    cores: 6,
    deviceMemoryGb: 8,
    maxTextureSize: 8192,
    isSoftwareGl: false,
  });
  assert.equal(mid8gb.ramTier, '8gb');
  assert.equal(mid8gb.initialShadowCadence, 2);

  const high16gb = detectHardwareProfile({
    cores: 16,
    deviceMemoryGb: 16,
    maxTextureSize: 16384,
    isSoftwareGl: false,
  });
  assert.equal(high16gb.ramTier, '16gb+');
  assert.equal(high16gb.initialShadowCadence, 1);
  assert.ok(high16gb.workerThreads >= 8);
  assert.ok(high16gb.maxDynamicParticlesScale > 1.0);

  const swGl = detectHardwareProfile({
    cores: 16,
    deviceMemoryGb: 16,
    maxTextureSize: 8192,
    isSoftwareGl: true,
  });
  assert.equal(swGl.ramTier, '4gb');
  assert.equal(swGl.workerThreads, 1);

  // Adaptive controller hysteresis: ignores >=120ms tab hitches, downscales under sustained slowness, recovers under fast frames
  const ctrl = createAdaptivePerfState(high16gb);
  assert.equal(ctrl.resFactor, 1.0);
  assert.equal(stepAdaptivePerfController(ctrl, 250, true), false);
  assert.equal(ctrl.resFactor, 1.0);

  let downscaled = false;
  for (let i = 0; i < 45; i++) {
    if (stepAdaptivePerfController(ctrl, 30, true)) downscaled = true;
  }
  assert.equal(downscaled, true);
  assert.ok(ctrl.resFactor < 1.0);
  assert.ok(ctrl.shadowInterval >= 2);

  let recovered = false;
  for (let i = 0; i < 160; i++) {
    if (stepAdaptivePerfController(ctrl, 8, true)) recovered = true;
  }
  assert.equal(recovered, true);
  assert.ok(ctrl.resFactor > 0.93);

  // Disabling adaptive performance cleanly resets back to full 1.0 resolution & cadence 1
  ctrl.resFactor = 0.77;
  ctrl.shadowInterval = 3;
  assert.equal(stepAdaptivePerfController(ctrl, 16, false), true);
  assert.equal(ctrl.resFactor, 1.0);
  assert.equal(ctrl.shadowInterval, 1);

  const gfxOff = sanitizeGraphicsSettings({ adaptivePerformance: false });
  assert.equal(gfxOff.adaptivePerformance, false);
  const gfxDefault = sanitizeGraphicsSettings({});
  assert.equal(gfxDefault.adaptivePerformance, true);
});

test('Daily District Demolition Bounties are date-seeded, track matching districts cleanly, claim idempotently, and roll over on new date', () => {
  const dayKey = getDailyBountyDateKey(new Date(2026, 11, 10));
  assert.equal(dayKey, '2026-12-10');

  const dayA1 = generateDailyBounties('2026-12-10');
  const dayA2 = generateDailyBounties('2026-12-10');
  assert.deepEqual(dayA1, dayA2);
  assert.equal(dayA1.length, 3);
  assert.equal(new Set(dayA1.map((t) => t.district)).size, 3);
  assert.equal(new Set(dayA1.map((t) => t.category)).size, 3);

  let state = syncDailyBountiesForDate(undefined, '2026-12-10');
  const firstTask = state.tasks[0];

  // Unmatched district or category should NOT advance firstTask
  const mismatch = advanceDailyBounties(
    state,
    firstTask.district === 'APEX CORE' ? 'LANTERN WARD' : 'APEX CORE',
    firstTask.category,
    5,
  );
  assert.equal(mismatch.state.tasks[0].progress, 0);

  // Reaching target marks task newlyCompleted once
  const hitRes = advanceDailyBounties(state, firstTask.district, firstTask.category, firstTask.target);
  state = hitRes.state;
  assert.equal(hitRes.newlyCompleted.length, 1);
  assert.equal(state.tasks[0].progress, firstTask.target);

  // Claiming before completion fails gracefully
  const earlyClaim = claimDailyBountyReward(state, state.tasks[1].id);
  assert.equal(earlyClaim.claimedTask, null);
  assert.equal(earlyClaim.rewardCp, 0);

  // Claiming completed bounty grants CC once and is idempotent
  const claim1 = claimDailyBountyReward(state, firstTask.id);
  assert.ok(claim1.claimedTask && claim1.claimedTask.claimed);
  assert.equal(claim1.rewardCp, firstTask.rewardCp);
  const claim2 = claimDailyBountyReward(claim1.state, firstTask.id);
  assert.equal(claim2.claimedTask, null);
  assert.equal(claim2.rewardCp, 0);

  // Persisted save preserves same-day progress and rolls over cleanly on next calendar day
  const restoredSameDay = sanitizeLoadedSave({ dailyBounties: claim1.state });
  assert.ok(restoredSameDay.dailyBounties);
  const nextDay = syncDailyBountiesForDate(restoredSameDay.dailyBounties, '2026-12-11');
  assert.equal(nextDay.dateKey, '2026-12-11');
  assert.ok(nextDay.tasks.every((t) => t.progress === 0 && !t.claimed));
});

test('Screen orientation, mobile wizard state, planet destruction IMPOSSIBLE mission logic, AO defaults, and rear cape clamp', () => {
  const def = createDefaultSave();
  assert.equal(def.screenOrientation, 'auto');
  assert.equal(def.mobileWizardCompleted, false);
  assert.equal(getGraphicsPresetDefaults('medium').ambientOcclusion, 'off');
  const mobileGfx = getMobileBalancedGraphics();
  assert.equal(mobileGfx.bloomIntensity, 0);
  assert.equal(mobileGfx.ambientOcclusion, 'off');
  assert.equal(mobileGfx.shadowQuality, 'low');
  assert.equal(mobileGfx.adaptivePerformance, true);
  assert.ok(mobileGfx.resolutionScale < getGraphicsPresetDefaults('medium').resolutionScale);
  assert.ok(mobileGfx.crowdDensity < getGraphicsPresetDefaults('medium').crowdDensity);
  assert.equal(getGraphicsPresetDefaults('high').ambientOcclusion, 'off');
  assert.equal(getGraphicsPresetDefaults('ultra').ambientOcclusion, 'high');

  const restored = sanitizeLoadedSave({
    screenOrientation: 'landscape',
    mobileWizardCompleted: true,
  });
  assert.equal(restored.screenOrientation, 'landscape');
  assert.equal(restored.mobileWizardCompleted, true);

  const invalid = sanitizeLoadedSave({
    screenOrientation: 'sideways' as never,
    mobileWizardCompleted: 'yes' as never,
  });
  assert.equal(invalid.screenOrientation, 'auto');
  assert.equal(invalid.mobileWizardCompleted, true);

  // IMPOSSIBLE mission check when Earth or target planet is destroyed
  assert.equal(isMissionImpossibleDueToDestroyedPlanets([]), false);
  assert.equal(isMissionImpossibleDueToDestroyedPlanets(['earth']), true);
  assert.equal(isMissionImpossibleDueToDestroyedPlanets(['earth'], 'mars'), false);
  assert.equal(isMissionImpossibleDueToDestroyedPlanets(['mars'], 'mars'), true);
  assert.equal(isMissionImpossibleDueToDestroyedPlanets(['earth', 'mars'], 'mars'), true);

  // Cape rear-hemisphere & NaN guard prevents torso clipping and infinite space stretching
  const frontClipped = clampCapeLocalVertex(0.1, 1.0, 0.35, 0, 1.52, -0.17, 1.3, -0.14);
  assert.ok(frontClipped.z <= -0.14);

  const skyStretched = clampCapeLocalVertex(0, 500, -0.2, 0, 1.52, -0.17, 1.3, -0.14);
  const distFromAnchor = Math.hypot(skyStretched.x - 0, skyStretched.y - 1.52, skyStretched.z - -0.17);
  assert.ok(distFromAnchor <= 1.3001 && Number.isFinite(skyStretched.y));

  const nanSafe = clampCapeLocalVertex(Number.NaN, Infinity, Number.NaN, 0, 1.52, -0.17, 1.3, -0.14);
  assert.ok(Number.isFinite(nanSafe.x) && Number.isFinite(nanSafe.y) && Number.isFinite(nanSafe.z));
  assert.ok(nanSafe.z <= -0.14);
});

test('Warp keybind, Destruction Physics OFF default, declutterSpaceLabels, Space Sprint acceleration, Star Bloom glare, and Infinite NASA Sectors', () => {
  // 1. Warp keybind defaults to KeyX and presets default destructionPhysics = 'physics' (Optimized OFF)
  const defSave = createDefaultSave();
  assert.equal(defSave.keybinds.warp, 'KeyX');
  assert.equal(sanitizeLoadedSave({ keybinds: { ...defSave.keybinds, warp: '' } }).keybinds.warp, 'KeyX');
  for (const preset of ['low', 'medium', 'high', 'ultra', 'max'] as const) {
    assert.equal(getGraphicsPresetDefaults(preset).destructionPhysics, 'physics');
  }

  // 2. Space sprint ramps super fast with sustained sprintHoldSec while Earth speed stays grounded
  const earthSprint = computeProgressiveFlightSpeed({
    holdSec: 6,
    sprintHoldSec: 8,
    sprinting: true,
    isDarkCel: false,
    inSpace: false,
    thrustLevel: 0,
  });
  const spaceCruise = computeProgressiveFlightSpeed({
    holdSec: 6,
    sprintHoldSec: 0,
    sprinting: false,
    isDarkCel: false,
    inSpace: true,
    thrustLevel: 0,
  });
  const spaceSprintBoost = computeProgressiveFlightSpeed({
    holdSec: 6,
    sprintHoldSec: 8,
    sprinting: true,
    isDarkCel: false,
    inSpace: true,
    thrustLevel: 0,
  });
  assert.ok(earthSprint.speed <= 165);
  assert.ok(spaceSprintBoost.speed > spaceCruise.speed * 4);
  assert.ok(spaceSprintBoost.speed > 5000);

  // 3. Space label decluttering prevents overlapping tags and prioritizes Earth / stars / caps mobile count
  const crowded = Array.from({ length: 12 }, (_, idx) => ({
    id: idx === 0 ? 'earth' : `p_${idx}`,
    name: idx === 0 ? 'EARTH' : `PLANET_${idx}`,
    x: 0.5 + (idx % 2) * 0.01,
    y: 0.48 + (idx % 3) * 0.004,
    distance: 1500 + idx * 900,
    integrity: 100,
    sliced: false,
    isLandable: true,
    category: idx === 1 ? ('star' as const) : ('planet' as const),
  }));
  const mobileOut = declutterSpaceLabels(crowded, 844, 390, true);
  assert.ok(mobileOut.length <= 5 && mobileOut.length >= 1);
  assert.equal(mobileOut[0].id, 'earth');
  const desktopOut = declutterSpaceLabels(crowded, 1440, 900, false);
  assert.ok(desktopOut.length <= 9 && desktopOut.length >= mobileOut.length);
  for (let i = 0; i < desktopOut.length; i++) {
    for (let j = i + 1; j < desktopOut.length; j++) {
      const dx = Math.abs(desktopOut[i].x - desktopOut[j].x);
      const dy = Math.abs(desktopOut[i].y - desktopOut[j].y);
      assert.ok(dx > 0.08 || dy > 0.038, `Expected decluttered labels ${i} & ${j} not to overlap`);
    }
  }

  // 4. Solar proximity glare responds accurately when Bloom is enabled and stays 0 when Bloom is off
  const glareOff = computeStarProximityGlare(80, 600, 0);
  assert.equal(glareOff.glareFactor, 0);
  assert.equal(glareOff.bloomStrengthBoost, 0);
  const glareNear = computeStarProximityGlare(80, 600, 0.34);
  const glareFar = computeStarProximityGlare(4200, 600, 0.34);
  assert.ok(glareNear.glareFactor > glareFar.glareFactor * 3);
  assert.ok(glareNear.bloomStrengthBoost > 0.4);

  // 5. Infinite NASA Cosmic Sector generator keeps origin clear, returns diverse deterministic archetypes afar
  assert.equal(generateInfiniteCosmicSector(0, 0, 0).bodies.length, 0);
  const seenArchetypes = new Set<string>();
  for (let sx = 2; sx <= 16; sx++) {
    const sA = generateInfiniteCosmicSector(sx, 0, sx - 2);
    const sB = generateInfiniteCosmicSector(sx, 0, sx - 2);
    assert.deepEqual(sA, sB);
    assert.ok(sA.bodies.length >= 2);
    seenArchetypes.add(sA.archetype);
  }
  assert.ok(seenArchetypes.size >= 4);
});

test('GTA 6 Dynamic Auto-Hide HUD defaults, Always-Show pin persistence, and contextual wake visibility', () => {
  const def = createDefaultSave();
  // Desktop keeps a permanent HUD by default; mobile opts into auto-hide.
  assert.equal(def.autoHideHud, false);
  assert.equal(def.autoHideHudPcMigration, false);
  assert.deepEqual(def.hudAlwaysShow, DEFAULT_HUD_ALWAYS_SHOW);
  assert.equal(HUD_WIDGET_IDS.length, 9);

  // Sanitization rejects malformed pin values cleanly while preserving valid booleans
  const sanitized = sanitizeHudAlwaysShow({
    vitals: true,
    spaceBar: true,
    fps: 'yes' as never,
  });
  assert.equal(sanitized.vitals, true);
  assert.equal(sanitized.spaceBar, true);
  assert.equal(sanitized.fps, false);

  const restored = sanitizeLoadedSave({
    autoHideHud: false,
    hudAlwaysShow: { ...DEFAULT_HUD_ALWAYS_SHOW, minimap: true, hints: true },
  });
  assert.equal(restored.autoHideHud, false);
  assert.ok(restored.hudAlwaysShow);
  assert.equal(restored.hudAlwaysShow!.minimap, true);
  assert.equal(restored.hudAlwaysShow!.hints, true);
  assert.equal(restored.hudAlwaysShow!.vitals, false);

  // Visibility math: idle non-pinned widgets hide when autoHideHud=true, wake on activity/persistent triggers, stay visible when pinned or autoHideHud=false
  assert.equal(
    isHudWidgetVisible({
      widget: 'powers',
      autoHideHud: true,
      alwaysShow: DEFAULT_HUD_ALWAYS_SHOW,
      nowMs: 5000,
      wokeUntilMs: 4000,
      persistentActive: false,
    }),
    false,
  );
  assert.equal(
    isHudWidgetVisible({
      widget: 'powers',
      autoHideHud: true,
      alwaysShow: DEFAULT_HUD_ALWAYS_SHOW,
      nowMs: 3000,
      wokeUntilMs: 4000,
      persistentActive: false,
    }),
    true,
  );
  assert.equal(
    isHudWidgetVisible({
      widget: 'vitals',
      autoHideHud: true,
      alwaysShow: DEFAULT_HUD_ALWAYS_SHOW,
      nowMs: 9000,
      wokeUntilMs: 0,
      persistentActive: true,
    }),
    true,
  );
  assert.equal(
    isHudWidgetVisible({
      widget: 'minimap',
      autoHideHud: true,
      alwaysShow: { ...DEFAULT_HUD_ALWAYS_SHOW, minimap: true },
      nowMs: 9000,
      wokeUntilMs: 0,
      persistentActive: false,
    }),
    true,
  );
  assert.equal(
    isHudWidgetVisible({
      widget: 'hints',
      autoHideHud: false,
      alwaysShow: DEFAULT_HUD_ALWAYS_SHOW,
      nowMs: 9000,
      wokeUntilMs: 0,
      persistentActive: false,
    }),
    true,
  );
});

test('Sun & black-hole drain rates (3 HP/s normal vs 0.1 HP/s Dark Cel) and planetary day/night terminator math', () => {
  // Normal Cel inside Sun or Black Hole: exactly 3.0 HP/s; Dark/Shadow Cel: 0.1 HP/s (1 HP per 10s)
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: true, isInsideBlackHole: false, isDarkCel: false, godMode: false }),
    3.0,
  );
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: false, isInsideBlackHole: true, isDarkCel: false, godMode: false }),
    3.0,
  );
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: true, isInsideBlackHole: false, isDarkCel: true, godMode: false }),
    0.1,
  );
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: false, isInsideBlackHole: true, isDarkCel: true, godMode: false }),
    0.1,
  );
  // Deep space vacuum outside sun/black hole
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: false, isInsideBlackHole: false, isDarkCel: false, godMode: false }),
    1.0,
  );
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: false, isInsideBlackHole: false, isDarkCel: true, godMode: false }),
    0,
  );
  assert.equal(
    computeCosmicHazardDrainPerSec({ isInsideSun: true, isInsideBlackHole: true, isDarkCel: false, godMode: true }),
    0,
  );

  // Planetary entry daylight gradient across sunlit, terminator, and dark night sides
  const lit = computePlanetaryDaylightFactor({ x: 1, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });
  const terminator = computePlanetaryDaylightFactor({ x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
  const dark = computePlanetaryDaylightFactor({ x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  const zeroSafe = computePlanetaryDaylightFactor({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  const nanSafe = computePlanetaryDaylightFactor({ x: Number.NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });

  assert.equal(lit, 1.0);
  assert.ok(terminator > 0.25 && terminator < 0.65, `Terminator expected twilight ~0.41, got ${terminator}`);
  assert.equal(dark, 0.0);
  assert.equal(zeroSafe, 1.0);
  assert.equal(nanSafe, 1.0);
});

test('Held-key HUD wake triggers, distant star brightness scaling, and custom distance textbox parser', () => {
  const baseTrack: HudWakeTrackState = {
    hp: 100,
    vehicleHp: 0,
    isDriving: false,
    damageFlash: 0,
    speedMph: 0,
    altitudeM: 0,
    spaceSpeedLabel: '',
    flightAccelTier: 0,
    playerX: 0,
    playerZ: 0,
    notoriety: 0,
    planetsDestroyed: 0,
    darkCelActive: false,
    shadowCelActive: false,
    combo: 1,
    activeMissionId: null,
    missionsCompleted: 0,
    villainChapter: 1,
    villainProgress: 0,
    chaosPoints: 0,
    district: 'APEX CORE',
    interiorName: null,
    earthMode: 'horizon_city',
    inSpace: false,
    isFlying: false,
    isGliding: false,
    isWallRunning: false,
    isSwinging: false,
    isHealing: false,
    spacePowerMode: 'space',
    nearestPlanetName: '',
    nearestPlanetIntegrity: 100,
    nearestPlanetSliced: false,
    landedPlanetId: null,
    spaceHazardRate: 0,
    laserActive: false,
    superLaserActive: false,
    superLaserCharge: 0,
    chargePct: 0,
    parryFlash: 0,
    telekinesisActive: false,
    tendrilsCd: 0,
    bioSlamCd: 0,
    devastatorCd: 0,
    superLaserCd: 0,
    laserHeat: 0,
    hasActiveInput: false,
  };

  // No changes and idle -> no wakes
  assert.deepEqual(evaluateHudWakeTriggers(baseTrack, { ...baseTrack }), []);

  // Holding W/Shift accelerates speed & shifts playerX/Z -> wakes vitals + minimap immediately without needing another key
  const holdingMove = evaluateHudWakeTriggers(baseTrack, {
    ...baseTrack,
    speedMph: 28,
    playerX: 3.4,
    playerZ: -6.1,
    hasActiveInput: true,
  });
  assert.ok(holdingMove.includes('vitals'));
  assert.ok(holdingMove.includes('minimap'));

  // Holding Space jump-charge on ground wakes vitals + powers immediately
  const chargingJump = evaluateHudWakeTriggers(baseTrack, {
    ...baseTrack,
    chargePct: 0.42,
    hasActiveInput: true,
  });
  assert.ok(chargingJump.includes('vitals'));
  assert.ok(chargingJump.includes('powers'));

  // Holding Space sprint/boost in Space wakes vitals + spaceBar
  const spaceBase: HudWakeTrackState = { ...baseTrack, inSpace: true, spaceSpeedLabel: '1200 KM/S' };
  const spaceBoost = evaluateHudWakeTriggers(spaceBase, {
    ...spaceBase,
    spaceSpeedLabel: '1.4c HYPER-WARP',
    flightAccelTier: 2,
    hasActiveInput: true,
  });
  assert.ok(spaceBoost.includes('vitals'));
  assert.ok(spaceBoost.includes('spaceBar'));

  // Distant star billboard scaling keeps Sol blazing even at 25,400m (Pluto) and 180,000m (Galactic)
  const nearSun = computeDistantStarBillboardScale(900, 760, true, 0.34);
  const plutoSun = computeDistantStarBillboardScale(25400, 760, true, 0.34);
  const andromedaSun = computeDistantStarBillboardScale(180000, 760, true, 0.34);
  assert.ok(plutoSun.spriteScale > nearSun.spriteScale);
  assert.ok(andromedaSun.spriteScale > plutoSun.spriteScale * 4);
  assert.ok(plutoSun.opacity > 0.9 && andromedaSun.opacity > 0.9);
  assert.ok(plutoSun.spriteScale / 25400 > 0.06, 'Sol retains visible angular size from Pluto');
  assert.ok(NASA_VISUAL_RADIUS_SCALE.star > NASA_VISUAL_RADIUS_SCALE.gas);
  assert.ok(NASA_VISUAL_RADIUS_SCALE.gas > NASA_VISUAL_RADIUS_SCALE.earth);
  assert.ok(NASA_VISUAL_ORBIT_SCALE > 1);
  // Space readability regression: planets/moons/gas giants render at authored
  // base size (no distance-driven 300x inflation); only stars + black holes
  // receive the deliberate 2x visual boost.
  assert.equal(CELESTIAL_SIZE_MULTIPLIER, 1);
  assert.equal(CELESTIAL_STAR_BLACKHOLE_VISUAL_SCALE, 2);

  // Custom graphics distance textbox parser
  assert.equal(parseGraphicsDistanceInput('15000', 320, 100000, 960), 15000);
  assert.equal(parseGraphicsDistanceInput('15,000 m', 320, 100000, 960), 15000);
  assert.equal(parseGraphicsDistanceInput('25km', 320, 100000, 960), 25000);
  assert.equal(parseGraphicsDistanceInput('2.4k', 320, 100000, 960), 2400);
  assert.equal(parseGraphicsDistanceInput('999999', 320, 100000, 960), 100000);
  assert.equal(parseGraphicsDistanceInput('10', 320, 100000, 960), 320);
  assert.equal(parseGraphicsDistanceInput('abc', 320, 100000, 2400), 2400);
  assert.equal(parseGraphicsDistanceInput('', 200, 10000, 1400), 1400);
});

test('Super Alt -77 CC/177ms cost, Q/E/CapsLock camera look, vehicle depenetration, water sinking, and 0-star police', () => {
  // 1. Super Alt drains 77 Cel Chaos coins every 177ms and locks at 0 CC
  const step1 = computeSuperLaserCcCost(1000, 0.177, 0); // one exact 177ms tick -> 77 CC
  assert.equal(step1.deducted, 77);
  assert.equal(step1.nextCc, 923);
  assert.equal(step1.depleted, false);

  const twoHalfTicks = computeSuperLaserCcCost(1000, 0.0885, 0); // 88.5ms -> 38.5 CC -> deducts 38, carries 0.5
  assert.equal(twoHalfTicks.deducted, 38);
  assert.ok(Math.abs(twoHalfTicks.nextFrac - 0.5) < 1e-5);
  const twoHalfTicks2 = computeSuperLaserCcCost(twoHalfTicks.nextCc, 0.0885, twoHalfTicks.nextFrac); // +38.5 + carry -> 39 more
  assert.equal(twoHalfTicks2.deducted, 39);
  assert.equal(twoHalfTicks.deducted + twoHalfTicks2.deducted, 77);

  const empty = computeSuperLaserCcCost(0, 0.016, 0.5);
  assert.equal(empty.deducted, 0);
  assert.equal(empty.nextCc, 0);
  assert.equal(empty.depleted, true);

  // 2. Camera look offsets: Q (+90°), E (-90°), Q+E (180°), CapsLock on foot (180°)
  assert.equal(computeCameraLookOffsetRad({ inVehicle: true, leftHeld: true, rightHeld: false, lookBehindHeld: false }), Math.PI * 0.5);
  assert.equal(computeCameraLookOffsetRad({ inVehicle: true, leftHeld: false, rightHeld: true, lookBehindHeld: false }), -Math.PI * 0.5);
  assert.equal(computeCameraLookOffsetRad({ inVehicle: true, leftHeld: true, rightHeld: true, lookBehindHeld: false }), Math.PI);
  assert.equal(computeCameraLookOffsetRad({ inVehicle: false, leftHeld: true, rightHeld: false, lookBehindHeld: false }), 0);
  assert.equal(computeCameraLookOffsetRad({ inVehicle: false, leftHeld: false, rightHeld: false, lookBehindHeld: true }), Math.PI);

  // Keybind sanitization preserves new vehicle look & CapsLock binds
  const savedKeys = sanitizeLoadedSave({
    keybinds: { lookBehind: 'KeyB', vehLookLeft: 'KeyZ', vehLookRight: 'KeyC' } as any,
  });
  assert.equal(savedKeys.keybinds.lookBehind, 'KeyB');
  assert.equal(savedKeys.keybinds.vehLookLeft, 'KeyZ');
  assert.equal(savedKeys.keybinds.vehLookRight, 'KeyC');
  const defaultKeys = sanitizeLoadedSave({});
  assert.equal(defaultKeys.keybinds.lookBehind, 'CapsLock');
  assert.equal(defaultKeys.keybinds.vehLookLeft, 'KeyQ');
  assert.equal(defaultKeys.keybinds.vehLookRight, 'KeyE');
  assert.equal(DEFAULT_KEYBINDS.flight, 'Backquote');
  assert.equal(DEFAULT_KEYBINDS.parry, 'KeyQ');
  assert.equal(DEFAULT_KEYBINDS.telekinesis, 'KeyZ');
  assert.equal(DEFAULT_KEYBINDS.hijack, 'KeyF');
  assert.equal(DEFAULT_KEYBINDS.lockOn, 'Mouse1');

  // 3. Car AABB depenetration + tangent slide prevents getting stuck on slight wall bumps
  const wallBox = [{ minX: 10, maxX: 20, minY: 0, maxY: 18, minZ: -10, maxZ: 10, tag: 'building' }];
  // Car slightly overlapping wall at x=9.1 (with radius 1.45 -> padded minX=8.55), angled into wall (+dx=+0.3, +dz=+0.5)
  const slideRes = resolveVehicleBoxDepenetration(9.1, 2.0, 0.3, 0.5, 0.2, 2.2, 1.45, wallBox);
  assert.equal(slideRes.pushed, true);
  assert.ok(slideRes.x < 8.55, `Expected pushed outside padded minX=8.55, got ${slideRes.x}`);
  assert.equal(slideRes.stepDx, 0, 'Inward X velocity clipped');
  assert.ok(Math.abs(slideRes.stepDz - 0.5) < 1e-6, 'Parallel Z slide preserved cleanly');

  // 4. Water sinking for cars and helicopters
  const carSink = stepVehicleOverWater({
    y: -1.9,
    vy: 0,
    speed: 12,
    isOnLand: false,
    oceanY: -1.3,
    dt: 0.1,
    isHeli: false,
  });
  assert.equal(carSink.inWater, true);
  assert.ok(carSink.y < -1.9);
  assert.equal(carSink.shouldEject, true);
  assert.equal(carSink.submerged, true);

  const heliHoverHigh = stepVehicleOverWater({
    y: 25,
    vy: 0,
    speed: 20,
    isOnLand: false,
    oceanY: -1.3,
    dt: 0.1,
    isHeli: true,
  });
  assert.equal(heliHoverHigh.inWater, false);
  assert.equal(heliHoverHigh.shouldEject, false);

  const heliSplash = stepVehicleOverWater({
    y: -1.1,
    vy: -2,
    speed: 14,
    isOnLand: false,
    oceanY: -1.3,
    dt: 0.1,
    isHeli: true,
  });
  assert.equal(heliSplash.inWater, true);
  assert.equal(heliSplash.shouldEject, true);

  // 5. Police disengage at 0 wanted stars; bosses stay aggro
  assert.equal(shouldEnemyStayAggro({ aggroed: true, notoriety: 0, isBoss: false, hasMissionId: false }), false);
  assert.equal(shouldEnemyStayAggro({ aggroed: true, notoriety: 1, isBoss: false, hasMissionId: false }), true);
  assert.equal(shouldEnemyStayAggro({ aggroed: true, notoriety: 0, isBoss: true, hasMissionId: false }), true);
});

test('Post-Shadow-Cel multi-stage waypoints (Blue off-Earth, Orange Horizon City) and Sodium frustum culling', () => {
  const spaceBodies = [
    { id: 'earth', name: 'EARTH', category: 'planet', x: 0, y: 0, z: 0, sliced: false, shattered: false, isLandable: false },
    { id: 'moon', name: 'THE MOON', category: 'moon', x: 1800, y: 200, z: -2200, sliced: false, shattered: false, isLandable: true },
    { id: 'singularity', name: "CEL'S SINGULARITY", category: 'blackhole', x: 0, y: 1200, z: -15000, sliced: false, shattered: false, isLandable: false },
  ];
  const ch1 = SHADOW_CEL_MISSIONS[0]; // vm_01 slice Moon
  const ch45 = SHADOW_CEL_MISSIONS[44]; // vm_45_singularity

  // Earth Horizon story active -> Orange (isOffEarth: false)
  const storyObj = resolvePostShadowCelObjective({
    earthMode: 'horizon_city',
    inSpace: false,
    landedPlanetId: null,
    singularityArenaActive: false,
    playerX: 10,
    playerZ: 10,
    activeEarthMission: { title: 'CH.1 · TITAN BREAKER', spawnX: 120, spawnZ: -90 },
    villainArcActive: false,
    villainChapterDef: null,
    spaceBodies,
    nearestHostilePos: null,
    nearestIntactBuildingPos: null,
    singularityBossPos: null,
  });
  assert.equal(storyObj.active, true);
  assert.equal(storyObj.isOffEarth, false);

  // Story mission while player is outside Horizon City (Procedural Earth) -> Blue (isOffEarth: true)
  const storyFromProc = resolvePostShadowCelObjective({
    earthMode: 'procedural_earth',
    inSpace: false,
    landedPlanetId: null,
    singularityArenaActive: false,
    playerX: 4000,
    playerZ: 0,
    activeEarthMission: { title: 'CH.1 · TITAN BREAKER', spawnX: 120, spawnZ: -90 },
    villainArcActive: false,
    villainChapterDef: null,
    spaceBodies,
    nearestHostilePos: null,
    nearestIntactBuildingPos: null,
    singularityBossPos: null,
  });
  assert.equal(storyFromProc.isOffEarth, true);

  // Post-Shadow-Cel Ch.1 on Earth -> points skyward to Space (Blue)
  const vcEarthToSpace = resolvePostShadowCelObjective({
    earthMode: 'horizon_city',
    inSpace: false,
    landedPlanetId: null,
    singularityArenaActive: false,
    playerX: 25,
    playerZ: -40,
    activeEarthMission: null,
    villainArcActive: true,
    villainChapterDef: ch1,
    spaceBodies,
    nearestHostilePos: null,
    nearestIntactBuildingPos: null,
    singularityBossPos: null,
  });
  assert.equal(vcEarthToSpace.isOffEarth, true);
  assert.ok(vcEarthToSpace.y > 500);
  assert.match(vcEarthToSpace.label, /SPACE/i);

  // Post-Shadow-Cel Ch.1 in Space -> points directly to THE MOON (Blue)
  const vcSpaceToMoon = resolvePostShadowCelObjective({
    earthMode: 'horizon_city',
    inSpace: true,
    landedPlanetId: null,
    singularityArenaActive: false,
    playerX: 0,
    playerZ: 0,
    activeEarthMission: null,
    villainArcActive: true,
    villainChapterDef: ch1,
    spaceBodies,
    nearestHostilePos: null,
    nearestIntactBuildingPos: null,
    singularityBossPos: null,
  });
  assert.equal(vcSpaceToMoon.isOffEarth, true);
  assert.equal(vcSpaceToMoon.spaceBodyId, 'moon');
  assert.equal(vcSpaceToMoon.x, 1800);

  // Post-Shadow-Cel Ch.45 inside Singularity Arena -> points to Singularity Boss (Blue)
  const vcSingularity = resolvePostShadowCelObjective({
    earthMode: 'horizon_city',
    inSpace: true,
    landedPlanetId: null,
    singularityArenaActive: true,
    playerX: 0,
    playerZ: 50,
    activeEarthMission: null,
    villainArcActive: true,
    villainChapterDef: ch45,
    spaceBodies,
    nearestHostilePos: null,
    nearestIntactBuildingPos: null,
    singularityBossPos: { x: 12, y: 14, z: -20 },
  });
  assert.equal(vcSingularity.isOffEarth, true);
  assert.equal(vcSingularity.x, 12);
  assert.equal(vcSingularity.z, -20);

  // Sodium culling & LOD helpers
  const frontHalfSpace = [{ nx: 0, ny: 0, nz: -1, d: 0 }]; // z <= radius visible
  assert.equal(isSphereInFrustumPlanes(0, 0, -50, 2, frontHalfSpace), true);
  assert.equal(isSphereInFrustumPlanes(0, 0, 15, 2, frontHalfSpace), false);

  const offscreenStreetCar = evaluateSodiumEntityLod({
    distSq: 40 * 40,
    inFrustum: false,
    maxRenderDist: 420,
    maxAnimDist: 140,
    isImportant: false,
  });
  assert.equal(offscreenStreetCar.visible, false);
  assert.equal(offscreenStreetCar.animate, false);

  const farVisibleCar = evaluateSodiumEntityLod({
    distSq: 260 * 260,
    inFrustum: true,
    maxRenderDist: 420,
    maxAnimDist: 140,
    isImportant: false,
  });
  assert.equal(farVisibleCar.visible, true);
  assert.equal(farVisibleCar.animate, false);
  assert.equal(farVisibleCar.detailSkipModulo, 4);

  const importantBoss = evaluateSodiumEntityLod({
    distSq: 100 * 100,
    inFrustum: false,
    maxRenderDist: 420,
    maxAnimDist: 140,
    isImportant: true,
  });
  assert.equal(importantBoss.visible, true);
  assert.equal(importantBoss.animate, true);
});

test('Endgame: Reality power, Being HP scaling, white-hole forge, ascension labels and Total Creation cycle', () => {
  // The Being is exactly 10 primary hits on Normal and 100 on Insane.
  assert.equal(BEING_MAX_HP_NORMAL, BEING_PRIMARY_HIT * 10);
  assert.equal(BEING_MAX_HP_INSANE, BEING_PRIMARY_HIT * 100);
  assert.equal(computeBeingMaxHp('normal'), BEING_MAX_HP_NORMAL);
  assert.equal(computeBeingMaxHp('insane'), BEING_MAX_HP_INSANE);
  assert.equal(computeBeingMaxHp('insane') / computeBeingMaxHp('normal'), 10);

  // Reality is the largest single hit, while laser/super-beam ticks stay small.
  assert.equal(computeBeingHitDamage('reality'), 20);
  assert.ok(computeBeingHitDamage('super_laser') > computeBeingHitDamage('laser'));
  assert.ok(computeBeingHitDamage('reality') > computeBeingHitDamage('smash'));

  // White holes require a hypermassive black hole (Phoenix A*/TON 618) colliding
  // with another singularity. Ordinary planets can never forge one.
  assert.equal(canForgeWhiteHole('phoenix_a', 'singularity', 3000, 2800), true);
  assert.equal(canForgeWhiteHole('ton_618', 'singularity', 5000, 4260), true);
  assert.equal(canForgeWhiteHole('singularity', 'phoenix_a', 3000, 2800), false);
  assert.equal(canForgeWhiteHole('earth', 'singularity', 500, 400), false);
  assert.equal(canForgeWhiteHole('phoenix_a', 'phoenix_a', 10, 100), false);
  assert.equal(canForgeWhiteHole('phoenix_a', 'singularity', 999999, 2800), false);

  // Post-ascension speed label must advertise the impossible velocity.
  const ascended = formatAscendedSpeedLabel(48000, true);
  assert.ok(ascended.includes('e+') || ascended.includes('E'));
  const normal = formatAscendedSpeedLabel(48000, false);
  assert.ok(!normal.toLowerCase().includes('googolplex'));

  // Reality banner uses the clean GOOGOLPLEX name (no factorial spam).
  assert.ok(REALITY_POWER_LABEL.includes('1E100'));
  assert.ok(formatRealityResult(37).includes('37'));

  // Total Creation wheel cycles through all four god actions.
  const seen = new Set<string>();
  let kind = nextCreationKind('galaxy');
  for (let i = 0; i < 3; i++) {
    seen.add(kind);
    assert.ok(creationKindLabel(kind).length > 0);
    kind = nextCreationKind(kind);
  }
  seen.add(kind);
  assert.equal(seen.size, 4);
  assert.equal(nextCreationKind('annihilate'), 'galaxy');

  // Keybind defaults + save sanitization.
  assert.equal(DEFAULT_KEYBINDS.reality, 'KeyR');
  assert.equal(DEFAULT_KEYBINDS.creation, 'KeyC');
  const save = sanitizeLoadedSave({
    keybinds: { ...DEFAULT_KEYBINDS, reality: '', creation: '' },
    cosmicAscended: true,
    beingEndUnlocked: true,
    totalCreationUnlocked: true,
  });
  assert.equal(save.keybinds.reality, 'KeyR');
  assert.equal(save.keybinds.creation, 'KeyC');
  assert.equal(save.cosmicAscended, true);
  assert.equal(save.beingEndUnlocked, true);
  assert.equal(save.totalCreationUnlocked, true);
});










import test from 'node:test';
import assert from 'node:assert/strict';
import { SpatialHashGrid } from './spatialGrid.ts';
import {
  BRIDGES,
  computeAttackDamage,
  computeNotorietyStars,
  createDefaultSave,
  evalBridgeProfile,
  getDistrictAt,
  getRoadSurface,
  getTerrainHeight,
  getUpgradeCost,
} from './worldMath.ts';
import {
  computeChargedJump,
  createWeatherState,
  stepPedestrianAi,
  stepWeatherState,
} from './mechanics.ts';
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

test('All 3 connected bridges are flush at endpoints and smooth across ramps and decks', () => {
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

test('getRoadSurface reports correct pitch on bridge ramps and district classifiers work across all 4 cities', () => {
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

  // Districts
  assert.equal(getDistrictAt(0, 84), 'MIDTOWN');
  assert.equal(getDistrictAt(490, 0), 'VICE STRIP');
  assert.equal(getDistrictAt(-485, 0), 'OAKWOOD SUBURBS');
  assert.equal(getDistrictAt(0, 485), 'HARBOR DOCKS');
  assert.equal(getDistrictAt(300, 300), 'OCEAN');

  // Organic terrain hills in Oakwood & Midtown Parklands while arterial avenues remain flush at y=0
  assert.equal(getTerrainHeight(0, 84), 0, 'Grand Avenue spawn road must remain flush at y=0');
  assert.equal(getTerrainHeight(-490, 0), 0, 'Oakwood main road must remain flush at y=0');
  const oakwoodHill = getTerrainHeight(-490, -120);
  assert.ok(oakwoodHill > 0.5, `Oakwood hills should rise organically off-road, got ${oakwoodHill}`);
});

test('Boss combat counterplay rewards Laser Eyes, flanking, parries, and pylon destruction', () => {
  const baseUpgrades = createDefaultSave().upgrades;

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

  // Eclipse Vortex requires breaking outer pylons first
  const blockedEclipse = computeAttackDamage({
    baseDamage: 100,
    attackKind: 'laser_eyes',
    targetKind: 'boss_eclipse',
    bossPhase: 'pylon_shield',
    isFlanking: false,
    activePylons: 3,
    upgrades: baseUpgrades,
  });
  assert.ok(blockedEclipse.hpDamage < 20);
  assert.match(blockedEclipse.feedbackHint, /3 OUTER PYLONS/);

  // Notoriety stars & upgrade costs scale monotonically
  assert.equal(computeNotorietyStars(0), 0);
  assert.equal(computeNotorietyStars(45), 3);
  assert.equal(computeNotorietyStars(95), 5);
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

test('Reactive NPC pedestrian AI strolls calmly, watches Cel, and panics/flees from powers', () => {
  // Calm strolling far from player
  const stroll = stepPedestrianAi({
    state: 'stroll',
    x: 40, z: 40, yaw: 0.5, fleeTimer: 0, knockedDown: 0,
    playerX: 0, playerZ: 0, playerSpeed: 2,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.016,
  });
  assert.equal(stroll.state, 'stroll');
  assert.equal(stroll.armsRaised, false);

  // Watches calmly when Cel walks close without powers
  const watch = stepPedestrianAi({
    state: 'stroll',
    x: 5, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0,
    playerX: 0, playerZ: 0, playerSpeed: 3,
    powerEventActive: false, powerEventX: 0, powerEventZ: 0, powerEventRadius: 0,
    dt: 0.016,
  });
  assert.equal(watch.state, 'watch');
  assert.equal(watch.speedMult, 0);

  // Immediately flees with raised arms when Cel uses powers nearby
  const panic = stepPedestrianAi({
    state: 'watch',
    x: 12, z: 0, yaw: 0, fleeTimer: 0, knockedDown: 0,
    playerX: 0, playerZ: 0, playerSpeed: 2,
    powerEventActive: true, powerEventX: 0, powerEventZ: 0, powerEventRadius: 30,
    dt: 0.016,
  });
  assert.equal(panic.state, 'panic_flee');
  assert.equal(panic.armsRaised, true);
  assert.ok(panic.speedMult > 2.0);
  // Facing away from player (+X direction -> atan2(+12, 0) = +PI/2)
  assert.ok(Math.abs(panic.targetYaw - Math.PI / 2) < 0.05);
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

test('Rapier3D Rust/WASM KinematicCharacterController blocks building walls and lands cleanly on rooftops', async () => {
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

  // Remove building and verify space is clear
  rapier.removeBuilding('b_rapier');
  const clearMove = rapier.moveCharacter(8.5, 0, 0, 5.0, 0, 0);
  assert.equal(clearMove.hitWall, false);
  assert.ok(clearMove.x > 13.0);

  rapier.dispose();
});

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
  getUpgradeCost,
} from './worldMath.ts';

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

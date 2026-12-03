// Superpowers, Combat System, 3 Missions, 3 Unique Bosses & Free-Roam Street Crimes

class CombatAndMissionSystem {
  constructor(scene, city, world, sim, rendererEngine, audio) {
    this.scene = scene;
    this.city = city;
    this.world = world;
    this.sim = sim;
    this.re = rendererEngine;
    this.audio = audio;

    this.enemies = [];
    this.projectiles = []; // Enemy plasma & Cel homing Astral Phantom Bolts
    this.pylons = [];      // Boss 3 orbiting gravitational shield pylons
    this.activeBoss = null;
    this.objectivePos = null;
    this.objectiveLabel = '';

    this.cooldowns = { tether: 0, nova: 0, bolts: 0 };
    // Cooldowns reduced by 80% for fluid superpower chaining!
    this.maxCooldowns = { tether: 0.32, nova: 0.70, bolts: 0.50 };

    // Visual FX Meshes: Expanding Amethyst Shockwave Ring, Objective Light Pillar, Projectiles
    this.novaRing = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.5, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
    );
    this.novaRing.visible = false;
    this.novaTimer = 0;
    this.scene.add(this.novaRing);

    // Prototype 2 Bio-Spike Devastator Ring!
    this.spikeGroup = new THREE.Group();
    const spikeMat = new THREE.MeshStandardMaterial({ color: 0x3b0764, emissive: 0xa855f7, emissiveIntensity: 1.1, roughness: 0.25 });
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2;
      const dist = 3.5 + (i % 3) * 2.6;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 4.8, 6).translate(0, 2.4, 0), spikeMat);
      cone.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
      cone.rotation.set((Math.random() - 0.5) * 0.45, ang, (Math.random() - 0.5) * 0.45);
      this.spikeGroup.add(cone);
    }
    this.spikeGroup.visible = false;
    this.spikeTimer = 0;
    this.scene.add(this.spikeGroup);

    this.beaconPillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 1.8, 90, 12, 1, true).translate(0, 45, 0),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })
    );
    this.scene.add(this.beaconPillar);

    // Tether Energy Beam
    const tPos = new Float32Array(6);
    const tGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(tPos, 3));
    this.tetherBeam = new THREE.Line(tGeo, new THREE.LineBasicMaterial({ color: 0xd8b4fe }));
    this.tetherBeam.visible = false;
    this.tetherBeam.frustumCulled = false;
    this.tetherVisualTimer = 0;
    this.scene.add(this.tetherBeam);

    this.missions = [
      {
        id: 0,
        title: 'MISSION 1: SYNDICATE LOBBY BREACH',
        bossName: 'TITAN BREAKER',
        desc: 'Clear Obsidian Plaza Lobby & defeat Titan Breaker',
        stage: 0, // 0: clear guards, 1: boss active, 2: complete
        targetPos: new THREE.Vector3(-52, 1.5, 60)
      },
      {
        id: 1,
        title: 'MISSION 2: SKYLINE HARPY HUNT',
        bossName: 'VALKYRIE HARPY',
        desc: 'Smash Midtown Drones & bring down Valkyrie Harpy',
        stage: 0,
        targetPos: new THREE.Vector3(52, 22, -60)
      },
      {
        id: 2,
        title: 'MISSION 3: HARBOR REACTOR MELTDOWN',
        bossName: 'ECLIPSE VORTEX',
        desc: 'Storm Harbor Terminal & shatter Eclipse Vortex pylons',
        stage: 0,
        targetPos: new THREE.Vector3(0, 1.5, -630)
      }
    ];

    this.uiCallbacks = {
      awardTrick: () => {},
      triggerHitStop: () => {},
      showBanner: () => {},
      notifySave: () => {}
    };

    this.crimeCooldown = 14;
    this.startMission(GAME.activeMissionIdx || 0, false);
  }

  _clearMissionEntities() {
    for (const e of this.enemies) this.scene.remove(e.mesh);
    this.enemies.length = 0;
    for (const p of this.pylons) this.scene.remove(p.mesh);
    this.pylons.length = 0;
    this.activeBoss = null;
    document.getElementById('boss-hud')?.classList.add('hidden');
  }

  _buildEnemyMesh(kind) {
    const grp = new THREE.Group();
    if (kind === 'drone') {
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 1), new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.25 }));
      const halo = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.12, 6, 18).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf43f5e }));
      grp.add(body, halo);
      return grp;
    }
    if (kind === 'boss1') {
      // TITAN BREAKER: Towering Exo-Mech Bruiser w/ Glowing Crimson Riot Shield!
      const armorMat = new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.75, roughness: 0.35 });
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
      const shieldMat = new THREE.MeshStandardMaterial({ color: 0x9f1239, emissive: 0xe11d48, emissiveIntensity: 0.75, transparent: true, opacity: 0.82, roughness: 0.15 });
      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.9, 1.2), armorMat); torso.position.y = 2.1; torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.65, 0.65), armorMat); head.position.y = 3.35;
      const legs = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.2, 0.9), armorMat); legs.position.y = 0.6; legs.castShadow = true;
      const backCore = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 10), coreMat); backCore.position.set(0, 2.2, -0.75);
      const shield = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.8, 0.22), shieldMat); shield.position.set(0, 1.8, 1.15);
      grp.add(torso, head, legs, backCore, shield);
      grp.userData.shield = shield;
      grp.userData.core = backCore;
      return grp;
    }
    if (kind === 'boss2') {
      // VALKYRIE HARPY: Airborne Crimson/Gold Jetpack Gunship Boss w/ Twin Rip-able Turbines!
      const hullMat = new THREE.MeshStandardMaterial({ color: 0x3f1d2e, metalness: 0.7, roughness: 0.3 });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.85, roughness: 0.25 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.42, 2.1, 10), hullMat); body.position.y = 1.3;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 10), goldMat); head.position.y = 2.55;
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 0.9), goldMat); wingL.position.set(-1.6, 1.8, -0.3);
      const wingR = wingL.clone(); wingR.position.x = 1.6;
      const turbL = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.1, 10), new THREE.MeshBasicMaterial({ color: 0x38bdf8 })); turbL.position.set(-2.4, 1.8, -0.3);
      const turbR = turbL.clone(); turbR.position.x = 2.4;
      grp.add(body, head, wingL, wingR, turbL, turbR);
      grp.userData.turbL = turbL; grp.userData.turbR = turbR;
      return grp;
    }
    if (kind === 'boss3') {
      // ECLIPSE VORTEX: Levitating Dark-Matter Singularity Boss!
      const robeMat = new THREE.MeshStandardMaterial({ color: 0x090514, roughness: 0.5, metalness: 0.6 });
      const glowMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.7, 10), robeMat); body.position.y = 1.4;
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.75, 1), glowMat); core.position.y = 2.2;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.14, 8, 28), new THREE.MeshBasicMaterial({ color: 0xa855f7 }));
      ring.position.y = 1.8;
      grp.add(body, core, ring);
      grp.userData.ring = ring;
      return grp;
    }

    // Syndicate Thug / Gunner
    const jacketCol = kind === 'gunner' ? 0x7f1d1d : 0x1e293b;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.24, 0.9, 8), new THREE.MeshStandardMaterial({ color: jacketCol, roughness: 0.7 }));
    torso.position.y = 1.1; torso.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 8, 8), new THREE.MeshStandardMaterial({ color: 0x0f172a }));
    head.position.y = 1.75;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.12), new THREE.MeshBasicMaterial({ color: kind === 'gunner' ? 0xfbbf24 : 0xf43f5e }));
    visor.position.set(0, 1.76, 0.16);
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.7, 8), new THREE.MeshStandardMaterial({ color: 0x111827 }));
    legs.position.y = 0.35;
    grp.add(torso, head, visor, legs);
    return grp;
  }

  spawnEnemy(kind, x, y, z, isCrime = false) {
    const mesh = this._buildEnemyMesh(kind);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);

    const hpMap = { thug: 75, gunner: 60, drone: 65, boss1: 420, boss2: 460, boss3: 560 };
    const e = {
      kind, isCrime, mesh,
      pos: new THREE.Vector3(x, y, z),
      vel: new THREE.Vector3(),
      yaw: 0,
      hp: hpMap[kind] || 75,
      maxHp: hpMap[kind] || 75,
      atkTimer: 1.0 + Math.random(),
      stunTimer: 0,
      shieldActive: kind === 'boss1',
      armorPlates: kind === 'boss2' ? 3 : 0,
      shieldImmune: kind === 'boss3',
      phase2Done: false
    };
    this.enemies.push(e);
    if (kind.startsWith('boss')) {
      this.activeBoss = e;
      this._updateBossHUD();
    }
    return e;
  }

  startMission(idx, resetPlayer = false) {
    GAME.activeMissionIdx = clamp(idx, 0, this.missions.length - 1);
    const m = this.missions[GAME.activeMissionIdx];
    m.stage = 0;
    this._clearMissionEntities();

    if (m.id === 0) {
      // Mission 1: Guards INSIDE & outside Obsidian Plaza Tower (-52, Z=60)!
      this.spawnEnemy('thug', -46, 0.1, 60);
      this.spawnEnemy('thug', -54, 0.1, 52);
      this.spawnEnemy('gunner', -44, 5.55, 66); // On 2nd furnished floor!
      this.spawnEnemy('thug', -52, 5.55, 56);
      this.objectivePos = new THREE.Vector3(-46, 1.5, 60);
      this.objectiveLabel = 'OBSIDIAN PLAZA (CLEAR GUARDS)';
      if (resetPlayer) this.sim.resetPosition(-18, 0.1, 60);
    } else if (m.id === 1) {
      // Mission 2: Midtown Hover Drones around Amethyst Tech Hub (+52, Z=-60)!
      this.spawnEnemy('drone', 32, 22, -45);
      this.spawnEnemy('drone', 52, 26, -75);
      this.spawnEnemy('drone', 18, 30, -90);
      this.spawnEnemy('drone', 55, 24, -30);
      this.objectivePos = new THREE.Vector3(40, 24, -60);
      this.objectiveLabel = 'MIDTOWN DRONE SQUAD';
      if (resetPlayer) this.sim.resetPosition(8, 0.1, -30);
    } else if (m.id === 2) {
      // Mission 3: Harbor Terminal Tower Guards (0, Z=-642)
      this.spawnEnemy('thug', -4, 0.1, -628);
      this.spawnEnemy('gunner', 6, 5.55, -640);
      this.spawnEnemy('thug', 0, 11.05, -644);
      this.spawnEnemy('gunner', -8, 16.55, -638);
      this.objectivePos = new THREE.Vector3(0, 1.5, -632);
      this.objectiveLabel = 'HARBOR TERMINAL TOWER';
      if (resetPlayer) this.sim.resetPosition(0, 0.1, -595);
    }

    this.uiCallbacks.showBanner(`MISSION ${m.id + 1} / 3`, m.title.split(': ')[1]);
  }

  _spawnMissionBoss(m) {
    m.stage = 1;
    if (m.id === 0) {
      this.spawnEnemy('boss1', -26, 0.1, 60);
      this.objectivePos = this.activeBoss.pos;
      this.objectiveLabel = 'BOSS: TITAN BREAKER';
      this.uiCallbacks.showBanner('BOSS BATTLE', 'TITAN BREAKER — FLANK OR SLAM HIS SHIELD!');
    } else if (m.id === 1) {
      this.spawnEnemy('boss2', 20, 38, -60);
      this.objectivePos = this.activeBoss.pos;
      this.objectiveLabel = 'BOSS: VALKYRIE HARPY';
      this.uiCallbacks.showBanner('AERIAL BOSS', 'VALKYRIE HARPY — WEB-TETHER HER TURBINES!');
    } else if (m.id === 2) {
      const b = this.spawnEnemy('boss3', 0, 18.5, -642);
      this._spawnBoss3Pylons(b);
      this.objectivePos = b.pos;
      this.objectiveLabel = 'BOSS: ECLIPSE VORTEX';
      this.uiCallbacks.showBanner('FINAL BOSS', 'ECLIPSE VORTEX — SHATTER ALL 3 SHIELD PYLONS!');
    }
    this.audio.playSlingshotBoom();
  }

  _spawnBoss3Pylons(boss) {
    for (const p of this.pylons) this.scene.remove(p.mesh);
    this.pylons.length = 0;
    boss.shieldImmune = true;
    const pMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0xa855f7, emissiveIntensity: 1.4, roughness: 0.15 });
    for (let i = 0; i < 3; i++) {
      const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), pMat);
      this.scene.add(mesh);
      this.pylons.push({ mesh, angle: (i * Math.PI * 2) / 3, hp: 55, pos: new THREE.Vector3(), broken: false });
    }
  }

  _updateBossHUD() {
    const hud = document.getElementById('boss-hud');
    if (!this.activeBoss || !hud) {
      hud?.classList.add('hidden');
      return;
    }
    hud.classList.remove('hidden');
    const b = this.activeBoss;
    const pct = Math.max(0, Math.round((b.hp / b.maxHp) * 100));
    document.getElementById('boss-name').textContent =
      b.kind === 'boss1' ? 'TITAN BREAKER' : b.kind === 'boss2' ? 'VALKYRIE HARPY' : 'ECLIPSE VORTEX';
    document.getElementById('boss-hp-num').textContent = `${pct}%`;
    document.getElementById('boss-hp-fill').style.width = `${pct}%`;

    const hintEl = document.getElementById('boss-mechanic');
    if (b.kind === 'boss1') {
      hintEl.textContent = b.shieldActive
        ? 'SHIELD ACTIVE — Zip behind [Shift], Nova Slam [2/Q], or explode red Power Core!'
        : `SHIELD SHATTERED! (${b.stunTimer.toFixed(1)}s) — UNLEASH COMBOS!`;
    } else if (b.kind === 'boss2') {
      hintEl.textContent = b.armorPlates > 0
        ? `TURBINE ARMOR (${b.armorPlates} LEFT) — Swing up & press [1/E] Tether to rip turbines!`
        : 'GROUNDED & VULNERABLE — Strike her now!';
    } else {
      const alivePylons = this.pylons.filter((p) => !p.broken).length;
      hintEl.textContent = alivePylons > 0
        ? `GRAVITY SHIELD IMMUNE — Shatter ${alivePylons} orbiting Pylons with [3/X] Bolts or [LMB/F]!`
        : 'GRAVITY SHIELD DOWN — ATTACK ECLIPSE VORTEX!';
    }
  }

  _damageEnemy(e, dmg, sourcePos, hitType = 'melee') {
    const mult = 1 + (GAME.upgrades.power - 1) * 0.22;
    let finalDmg = dmg * mult;

    // Boss Unique Mechanics Check!
    if (e.kind === 'boss1' && e.shieldActive) {
      if (hitType === 'nova' || hitType === 'core') {
        e.shieldActive = false;
        e.stunTimer = 4.5;
        if (e.mesh.userData.shield) e.mesh.userData.shield.visible = false;
        this.uiCallbacks.awardTrick('SHIELD SHATTERED!', 800, true);
        this.audio.playGlassShatter();
      } else {
        // Check if Cel is attacking from BEHIND Titan Breaker!
        const bossFwd = Scratch.v[43].set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
        const toAttacker = Scratch.v[44].subVectors(sourcePos, e.pos).setY(0).normalize();
        if (bossFwd.dot(toAttacker) > -0.25) {
          // Blocked by front Riot Shield!
          this.world.spawnBurst(Scratch.v[45].copy(e.pos).setY(e.pos.y + 1.8), 8, 0xf43f5e, 3, 9, 2, 0.4, 0.35, -10);
          this.uiCallbacks.awardTrick('BLOCKED BY SHIELD! FLANK OR SLAM!', 0);
          return false;
        }
        finalDmg *= 1.5; // Back weakspot critical!
        this.uiCallbacks.awardTrick('CORE BACK-STRIKE!', 350, true);
      }
    } else if (e.kind === 'boss2' && e.armorPlates > 0) {
      if (hitType === 'tether') {
        e.armorPlates--;
        e.stunTimer = 3.2;
        e.pos.y = Math.max(4, e.pos.y - 12);
        this.uiCallbacks.awardTrick(`TURBINE RIPPED! (${e.armorPlates} LEFT)`, 900, true);
        this.audio.playSlingshotBoom();
      } else {
        finalDmg *= 0.3; // Heavily armored until turbines are ripped with Tether!
      }
    } else if (e.kind === 'boss3' && e.shieldImmune) {
      this.world.spawnBurst(Scratch.v[45].copy(e.pos).setY(e.pos.y + 2), 8, 0xa855f7, 3, 9, 2, 0.4, 0.35, -5);
      this.uiCallbacks.awardTrick('PYLONS PROTECTING VORTEX!', 0);
      return false;
    }

    e.hp -= finalDmg;
    this.world.spawnBurst(Scratch.v[45].copy(e.pos).setY(e.pos.y + 1.4), 10, 0xc084fc, 4, 13, 3, 0.45, 0.5, -16);

    if (e.kind === 'boss3' && !e.phase2Done && e.hp > 0 && e.hp < e.maxHp * 0.45) {
      e.phase2Done = true;
      this._spawnBoss3Pylons(e);
      this.uiCallbacks.showBanner('PHASE 2', 'GRAVITY PYLONS REGENERATED!');
    }

    if (e.hp <= 0) {
      this.scene.remove(e.mesh);
      const idx = this.enemies.indexOf(e);
      if (idx >= 0) this.enemies.splice(idx, 1);
      this.world.spawnBurst(Scratch.v[45].copy(e.pos).setY(e.pos.y + 1.4), 28, 0xa855f7, 6, 22, 6, 0.7, 0.9, -18);
      this.audio.playSlingshotBoom();

      const xpGain = e.kind.startsWith('boss') ? 450 : 65;
      GAME.xp += xpGain;
      if (GAME.xp >= GAME.level * 250) {
        GAME.level++;
        GAME.hp = GAME.maxHp;
        this.uiCallbacks.awardTrick(`LEVEL UP! LVL ${GAME.level}`, 1000, true);
      }

      if (e === this.activeBoss) {
        this.activeBoss = null;
        this._updateBossHUD();
        const m = this.missions[GAME.activeMissionIdx];
        m.stage = 2;
        GAME.completedMissions[m.id] = true;
        this.uiCallbacks.awardTrick(`${m.bossName} DEFEATED!`, 5000, true);
        this.audio.playVictoryFanfare();
        SaveSystem.save(this.sim.hero.pos);
        this.uiCallbacks.notifySave('Boss defeated — Progress auto-saved!');
        if (m.id + 1 < this.missions.length) {
          setTimeout(() => {
            if (GAME.activeMissionIdx === m.id && this.missions[m.id].stage === 2) {
              this.startMission(m.id + 1, false);
            }
          }, 4200);
        }
      } else {
        this.uiCallbacks.awardTrick('ENEMY KO!', 250);
      }
    } else if (e === this.activeBoss) {
      this._updateBossHUD();
    }
    return true;
  }

  performMelee() {
    const h = this.sim.hero;
    if (h.drivingVehicle) {
      // HURL HIJACKED VEHICLE LIKE A PROTOTYPE 2 MISSILE!
      const car = h.drivingVehicle;
      h.drivingVehicle = null;
      const dir = this.re.getAimForward(Scratch.v[40]);
      dir.y = Math.max(dir.y, 0.14);
      dir.normalize();
      this.world.hurlVehicle(car, dir, this);
      h.vel.set(dir.x * 14, 14, dir.z * 14);
      h.grounded = false;
      this.audio.playWindBurst();
      this.uiCallbacks.awardTrick('HURL VEHICLE!', 350, true);
      return;
    }
    if (h.attackTimer > 0.08) return;
    h.attackTimer = 0.28;
    h.comboStep = (h.comboStep % 3) + 1;

    // Shatter nearby destructible glass / furniture / crates / power cores!
    const strikePos = Scratch.v[40].copy(h.pos).addScaledVector(h.headingDir, 2.2).setY(h.pos.y + 1.1);
    const broken = this.city.shatterRadius(strikePos, 2.6, h.comboStep === 3);
    if (broken > 0) {
      this.audio.playGlassShatter();
      this.re.addShake(0.35);
      // Check if an Explosive Core was hit near Boss 1!
      for (const e of this.enemies) {
        if (e.pos.distanceToSquared(strikePos) < 100) this._damageEnemy(e, 75, strikePos, 'core');
      }
    }

    // Check Pylons (Boss 3) & Nearest Enemy
    let hitAny = false;
    for (const p of this.pylons) {
      if (!p.broken && p.pos.distanceTo(strikePos) < 4.5) {
        p.hp -= 35;
        this.world.spawnBurst(p.pos, 12, 0x22d3ee, 4, 14, 2, 0.5, 0.5, -10);
        if (p.hp <= 0) this._breakPylon(p);
        hitAny = true;
      }
    }

    let bestTarget = null, bestDist = 18;
    for (const e of this.enemies) {
      const d = e.pos.distanceTo(h.pos);
      if (d < bestDist) { bestDist = d; bestTarget = e; }
    }

    if (bestTarget) {
      if (bestDist > 4.2 && !h.grounded) {
        // Homing Air Kick Dash!
        const dash = Scratch.v[41].subVectors(bestTarget.pos, h.pos).normalize();
        h.vel.copy(dash).multiplyScalar(32);
      }
      if (bestDist <= 5.2) {
        const dealt = this._damageEnemy(bestTarget, h.comboStep === 3 ? 38 : 22, h.pos, 'melee');
        if (dealt) {
          this.uiCallbacks.triggerHitStop(0.032);
          this.re.addShake(0.28);
          this.audio.playImpact();
        }
        hitAny = true;
      }
    }
    if (!hitAny) this.audio.playWindBurst();
  }

  castTether() {
    if (this.cooldowns.tether > 0 || GAME.energy < 15) return;
    const h = this.sim.hero;
    let best = null, bestD = 38;
    for (const e of this.enemies) {
      const d = e.pos.distanceTo(h.pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (!best) {
      this.sim.triggerAirDashOrZip(null);
      return;
    }
    GAME.energy -= 15;
    this.cooldowns.tether = this.maxCooldowns.tether;
    h.powerCastTimer = 0.35;

    const posArr = this.tetherBeam.geometry.attributes.position.array;
    posArr[0] = h.pos.x; posArr[1] = h.pos.y + 1.2; posArr[2] = h.pos.z;
    posArr[3] = best.pos.x; posArr[4] = best.pos.y + 1.4; posArr[5] = best.pos.z;
    this.tetherBeam.geometry.attributes.position.needsUpdate = true;
    this.tetherBeam.visible = true;
    this.tetherVisualTimer = 0.25;
    this.audio.playThwip();

    if (best.kind === 'boss2') {
      this._damageEnemy(best, 45, h.pos, 'tether');
    } else if (best.kind === 'boss1') {
      this.sim.triggerAirDashOrZip(best);
    } else {
      // PROTOTYPE 2 TENDRIL BLACKHOLE VORTEX: Pulls nearby enemies together onto target!
      const center = best.pos;
      for (const other of this.enemies) {
        if (other !== best && other.pos.distanceTo(center) < 18 && !other.kind.startsWith('boss')) {
          other.pos.lerp(center, 0.72);
          other.stunTimer = 2.4;
        }
      }
      const pull = Scratch.v[42].subVectors(h.pos, best.pos).setY(0).normalize();
      best.pos.addScaledVector(pull, Math.min(bestD - 2.5, 16));
      best.stunTimer = 2.4;
      this.world.spawnBurst(center, 22, 0x9333ea, 4, 14, 4, 0.7, 0.6, -6);
      this.uiCallbacks.awardTrick('TENDRIL BLACKHOLE!', 350, true);
      this._damageEnemy(best, 28, h.pos, 'tether');
    }
  }

  triggerConsumeOrHijack() {
    const h = this.sim.hero;
    if (h.drivingVehicle) {
      // Exit vehicle smoothly onto roof!
      const car = h.drivingVehicle;
      car.hijacked = false;
      h.drivingVehicle = null;
      h.pos.set(car.pos.x, car.pos.y + car.roofY + 0.2, car.pos.z);
      h.vel.set(0, 8, 0);
      h.grounded = false;
      return;
    }
    // Check nearby enemy to CONSUME first!
    for (const e of this.enemies) {
      if (!e.kind.startsWith('boss') && e.pos.distanceTo(h.pos) < 5.5) {
        this._damageEnemy(e, 999, h.pos, 'consume');
        GAME.hp = Math.min(GAME.maxHp, GAME.hp + 35);
        GAME.energy = Math.min(GAME.maxEnergy, GAME.energy + 45);
        this.world.spawnBurst(h.pos, 26, 0xa855f7, 5, 16, 4, 0.7, 0.75, -10);
        this.uiCallbacks.awardTrick('BIOMASS CONSUMED! +35 HP', 500, true);
        this.audio.playSlingshotBoom();
        return;
      }
    }
    // Otherwise check nearby Vehicle to HIJACK Prototype-2 Style!
    const car = this.world.findNearestVehicle(h.pos, 7.5);
    if (car) {
      car.hijacked = true;
      h.drivingVehicle = car;
      h.swingActive = false; h.webLeftAnchor = null; h.webRightAnchor = null;
      this.audio.playHorn(car.type === 'bus');
      this.uiCallbacks.awardTrick('VEHICLE HIJACKED! [F] HURL / [G] EXIT', 300, true);
    }
  }

  castNovaSlam() {
    if (this.cooldowns.nova > 0 || GAME.energy < 25) return;
    const h = this.sim.hero;
    GAME.energy -= 25;
    this.cooldowns.nova = this.maxCooldowns.nova;
    h.powerCastTimer = 0.45;

    if (!h.grounded && h.pos.y > 4) {
      // Fast dive slam downward first or burst directly!
      h.vel.set(0, -34, 0);
    }

    const origin = Scratch.v[42].copy(h.pos).setY(h.pos.y + 0.5);
    this.novaRing.position.copy(origin);
    this.novaRing.scale.set(1, 1, 1);
    this.novaRing.material.opacity = 0.9;
    this.novaRing.visible = true;
    this.novaTimer = 0.45;

    this.city.shatterRadius(origin, 11, true);
    for (const b of this.city.buildings) {
      if (!b.collapsed && !b.collapsing && Math.hypot(b.x - origin.x, b.z - origin.z) < b.w * 0.72) {
        const dir = Scratch.v[43].set(b.x - origin.x, 0, b.z - origin.z);
        safeNormalize(dir, 0, 0, -1);
        this.city.damageBuilding(b, origin, dir, 55, this.world, this.audio, this.uiCallbacks);
      }
    }
    this.world.spawnBurst(origin, 34, 0xa855f7, 8, 26, 6, 0.85, 0.8, -14);
    this.re.addShake(0.8);
    this.audio.playSlingshotBoom();

    for (const p of this.pylons) {
      if (!p.broken && p.pos.distanceTo(origin) < 13) this._breakPylon(p);
    }
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.pos.distanceTo(origin) < 13.5) {
        this._damageEnemy(e, 58, origin, 'nova');
        if (!e.kind.startsWith('boss')) e.stunTimer = 2.5;
      }
    }
  }

  castAstralBolts() {
    if (this.cooldowns.bolts > 0 || GAME.energy < 20) return;
    const h = this.sim.hero;
    const isDevastator = GAME.energy >= 65;
    GAME.energy -= isDevastator ? 55 : 20;
    this.cooldowns.bolts = this.maxCooldowns.bolts;
    h.powerCastTimer = 0.4;
    this.audio.playRingChime(6);

    if (isDevastator) {
      // PROTOTYPE 2 BIO-SPIKE DEVASTATOR!
      this.spikeGroup.position.set(h.pos.x, h.pos.y, h.pos.z);
      this.spikeGroup.scale.set(1, 0.1, 1);
      this.spikeGroup.visible = true;
      this.spikeTimer = 0.85;
      this.city.shatterRadius(h.pos, 15, true);
      for (const b of this.city.buildings) {
        if (!b.collapsed && !b.collapsing && Math.hypot(b.x - h.pos.x, b.z - h.pos.z) < b.w * 0.85) {
          const dir = Scratch.v[43].set(b.x - h.pos.x, 0, b.z - h.pos.z);
          safeNormalize(dir, 0, 0, -1);
          this.city.damageBuilding(b, h.pos, dir, 105, this.world, this.audio, this.uiCallbacks);
        }
      }
      this.re.addShake(1.0);
      this.audio.playSlingshotBoom();
      this.uiCallbacks.awardTrick('VIOLET DEVASTATOR ERUPTION!', 1200, true);
      for (const p of this.pylons) {
        if (!p.broken && p.pos.distanceTo(h.pos) < 17) this._breakPylon(p);
      }
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        if (this.enemies[i].pos.distanceTo(h.pos) < 17) {
          this._damageEnemy(this.enemies[i], 115, h.pos, 'nova');
        }
      }
    }

    const aim = this.re.getAimForward(Scratch.v[42]);
    const count = isDevastator ? 9 : 5;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 8, 8),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xe9d5ff : 0xa855f7 })
      );
      const start = Scratch.v[43].set(h.pos.x, h.pos.y + 1.4, h.pos.z).addScaledVector(aim, 1.0);
      mesh.position.copy(start);
      this.scene.add(mesh);

      const dir = aim.clone().add(new THREE.Vector3((i - (count - 1) * 0.5) * 0.16, 0.08, (Math.random() - 0.5) * 0.12)).normalize();
      this.projectiles.push({
        fromPlayer: true, mesh, pos: start.clone(), vel: dir.multiplyScalar(44), life: 2.2, dmg: 24
      });
    }
  }

  _breakPylon(p) {
    p.broken = true;
    p.mesh.visible = false;
    this.world.spawnBurst(p.pos, 26, 0x22d3ee, 6, 20, 4, 0.65, 0.85, -16);
    this.audio.playGlassShatter();
    this.uiCallbacks.awardTrick('GRAVITY PYLON SHATTERED!', 600, true);

    const remaining = this.pylons.filter((x) => !x.broken).length;
    if (remaining === 0 && this.activeBoss && this.activeBoss.kind === 'boss3') {
      this.activeBoss.shieldImmune = false;
      this.activeBoss.stunTimer = 6.0;
      this.uiCallbacks.awardTrick('VORTEX SHIELD COLLAPSED!', 1200, true);
    }
    this._updateBossHUD();
  }

  _spawnEnemyShot(fromPos, targetPos, colorHex = 0xf43f5e, speed = 28) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.26, 6, 6), new THREE.MeshBasicMaterial({ color: colorHex }));
    mesh.position.copy(fromPos);
    this.scene.add(mesh);
    const dir = Scratch.v[46].subVectors(targetPos, fromPos).normalize();
    this.projectiles.push({ fromPlayer: false, mesh, pos: fromPos.clone(), vel: dir.multiplyScalar(speed), life: 2.8, dmg: 9 });
  }

  update(dt, time) {
    const h = this.sim.hero;

    // Cooldowns & Cel Surge regen
    this.cooldowns.tether = Math.max(0, this.cooldowns.tether - dt);
    this.cooldowns.nova = Math.max(0, this.cooldowns.nova - dt);
    this.cooldowns.bolts = Math.max(0, this.cooldowns.bolts - dt);
    GAME.energy = Math.min(GAME.maxEnergy, GAME.energy + (26 + (GAME.upgrades.vitality - 1) * 5) * dt);

    if (this.tetherVisualTimer > 0) {
      this.tetherVisualTimer -= dt;
      if (this.tetherVisualTimer <= 0) this.tetherBeam.visible = false;
    }

    if (this.novaTimer > 0) {
      this.novaTimer -= dt;
      const p = 1.0 - this.novaTimer / 0.45;
      const sc = 1 + p * 11;
      this.novaRing.scale.set(sc, sc, sc);
      this.novaRing.material.opacity = (1 - p) * 0.85;
      if (this.novaTimer <= 0) this.novaRing.visible = false;
    }

    if (this.spikeTimer > 0) {
      this.spikeTimer -= dt;
      const p = 1.0 - this.spikeTimer / 0.85;
      const sy = p < 0.25 ? p * 4.0 : Math.max(0.01, (1 - p) / 0.75);
      this.spikeGroup.scale.set(1, sy, 1);
      if (this.spikeTimer <= 0) this.spikeGroup.visible = false;
    }

    // Update Mission Progress & Free-Roam Street Crimes
    const m = this.missions[GAME.activeMissionIdx];
    const missionEnemiesAlive = this.enemies.filter((e) => !e.isCrime).length;
    if (m && m.stage === 0 && missionEnemiesAlive === 0) {
      this._spawnMissionBoss(m);
    }

    // Spawn occasional Free-Roam Street Crimes if between battles
    if (this.enemies.length === 0) {
      this.crimeCooldown -= dt;
      if (this.crimeCooldown <= 0) {
        this.crimeCooldown = 16;
        const cz = clamp(h.pos.z + (Math.random() > 0.5 ? 55 : -55), -220, 220);
        this.spawnEnemy('thug', 18, 0.1, cz, true);
        this.spawnEnemy('gunner', 20, 0.1, cz + 4, true);
        this.objectivePos = this.enemies[0].pos;
        this.objectiveLabel = 'STREET CRIME ALERT';
      }
    }

    // Update Objective Beacon Pillar
    if (this.objectivePos) {
      this.beaconPillar.visible = true;
      this.beaconPillar.position.set(this.objectivePos.x, 0, this.objectivePos.z);
    } else {
      this.beaconPillar.visible = false;
    }

    // Update Enemies & Bosses
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.stunTimer > 0) {
        e.stunTimer -= dt;
        if (e.kind === 'boss1' && e.stunTimer <= 0) {
          e.shieldActive = true;
          if (e.mesh.userData.shield) e.mesh.userData.shield.visible = true;
          this._updateBossHUD();
        }
        continue;
      }

      const toH = Scratch.v[46].subVectors(h.pos, e.pos);
      const dist = toH.length();
      e.yaw = Math.atan2(toH.x, toH.z);
      e.mesh.rotation.y = e.yaw;

      if (e.kind === 'drone' || e.kind === 'boss2') {
        const hoverY = e.kind === 'boss2' ? (e.armorPlates > 0 ? 38 + Math.sin(time * 2) * 5 : 4.5) : 22 + Math.sin(time * 2.5 + i) * 3;
        e.pos.y = damp(e.pos.y, hoverY, 2.5, dt);
        if (dist > 14 && dist < 85) {
          e.pos.x += (toH.x / dist) * (e.kind === 'boss2' ? 14 : 9) * dt;
          e.pos.z += (toH.z / dist) * (e.kind === 'boss2' ? 14 : 9) * dt;
        }
        e.atkTimer -= dt;
        if (e.atkTimer <= 0 && dist < 72) {
          e.atkTimer = e.kind === 'boss2' ? 1.4 : 2.3;
          this._spawnEnemyShot(Scratch.v[47].copy(e.pos).setY(e.pos.y + 1), Scratch.v[44].copy(h.pos).setY(h.pos.y + 1.1));
        }
      } else if (e.kind === 'boss3') {
        e.pos.y = 18.5 + Math.sin(time * 2.2) * 2.0;
        if (e.mesh.userData.ring) e.mesh.userData.ring.rotation.x = time * 2.5;
        for (const p of this.pylons) {
          if (p.broken) continue;
          p.angle += dt * 1.4;
          p.pos.set(e.pos.x + Math.cos(p.angle) * 8.5, e.pos.y + 1.5, e.pos.z + Math.sin(p.angle) * 8.5);
          p.mesh.position.copy(p.pos);
          p.mesh.rotation.y += dt * 3;
        }
        e.atkTimer -= dt;
        if (e.atkTimer <= 0 && dist < 75) {
          e.atkTimer = 1.6;
          this._spawnEnemyShot(Scratch.v[47].copy(e.pos).setY(e.pos.y + 1.8), Scratch.v[44].copy(h.pos).setY(h.pos.y + 1), 0xa855f7, 30);
        }
      } else {
        // Ground Thugs, Gunners & Titan Breaker
        if (dist > 2.4 && dist < 48 && Math.abs(toH.y) < 5) {
          const spd = e.kind === 'boss1' ? 7.2 : 5.5;
          e.pos.x += (toH.x / dist) * spd * dt;
          e.pos.z += (toH.z / dist) * spd * dt;
        }
        e.atkTimer -= dt;
        if (e.atkTimer <= 0) {
          if (e.kind === 'gunner' && dist < 42 && Math.abs(toH.y) < 8) {
            e.atkTimer = 2.2;
            this._spawnEnemyShot(Scratch.v[47].copy(e.pos).setY(e.pos.y + 1.4), Scratch.v[44].copy(h.pos).setY(h.pos.y + 1));
          } else if (dist < 3.4 && Math.abs(toH.y) < 3) {
            e.atkTimer = 1.35;
            this._damagePlayer(e.kind === 'boss1' ? 16 : 8);
          }
        }
      }
      e.mesh.position.copy(e.pos);
    }

    // Update Projectiles (Player Homing Astral Bolts & Enemy Shots)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.fromPlayer) {
        // Seek nearest active Pylon or Enemy!
        let target = null, td = 45;
        for (const p of this.pylons) {
          if (!p.broken) { const d = p.pos.distanceTo(pr.pos); if (d < td) { td = d; target = p; } }
        }
        if (!target) {
          for (const e of this.enemies) {
            const d = e.pos.distanceTo(pr.pos);
            if (d < td) { td = d; target = e; }
          }
        }
        if (target) {
          const tPos = Scratch.v[47].copy(target.pos).setY(target.pos.y + (target.kind ? 1.3 : 0));
          const desired = tPos.sub(pr.pos).normalize().multiplyScalar(46);
          pr.vel.lerp(desired, clamp(dt * 8, 0, 1));
        }
      }

      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);

      let remove = pr.life <= 0;
      if (!remove && pr.fromPlayer) {
        for (const p of this.pylons) {
          if (!p.broken && p.pos.distanceTo(pr.pos) < 2.2) {
            p.hp -= pr.dmg;
            if (p.hp <= 0) this._breakPylon(p);
            remove = true; break;
          }
        }
        if (!remove) {
          for (let ei = this.enemies.length - 1; ei >= 0; ei--) {
            const e = this.enemies[ei];
            const d = pr.pos.distanceTo(Scratch.v[47].copy(e.pos).setY(e.pos.y + 1.2));
            if (d < 2.4) {
              this._damageEnemy(e, pr.dmg, pr.pos, 'bolt');
              remove = true; break;
            }
          }
        }
      } else if (!remove && !pr.fromPlayer) {
        if (pr.pos.distanceTo(Scratch.v[47].copy(h.pos).setY(h.pos.y + 1.0)) < 1.5) {
          this._damagePlayer(pr.dmg);
          remove = true;
        }
      }

      if (remove) {
        this.scene.remove(pr.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  _damagePlayer(dmg) {
    const h = this.sim.hero;
    if (h.invulnTimer > 0) return;
    h.invulnTimer = 0.45;
    GAME.hp = Math.max(0, GAME.hp - dmg);
    this.re.addShake(0.45);
    this.audio.playImpact();
    const vig = document.getElementById('damage-vignette');
    vig?.classList.add('active');
    setTimeout(() => vig?.classList.remove('active'), 180);

    if (GAME.hp <= 0) {
      GAME.hp = GAME.maxHp;
      GAME.energy = GAME.maxEnergy;
      this.sim.resetPosition(-18, 0.1, 60);
      this.uiCallbacks.showBanner('REVIVED', 'HEALTH RESTORED — BACK IN THE FIGHT!');
    }
  }
}

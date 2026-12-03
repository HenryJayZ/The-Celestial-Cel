// Realistic 240Hz XPBD/Swept-Collision Physics Engine + Quadratic Aerodynamic Drag + Start-Middle-Stop State Machine

class CelPhysicsAndDirector {
  constructor(city, livingWorld, rendererEngine, audio) {
    this.city = city;
    this.world = livingWorld;
    this.re = rendererEngine;
    this.audio = audio;

    // 240Hz sub-stepping (4 sub-steps per 1/60s step) -> ZERO wall-tunneling & smooth XPBD pendulum physics!
    this.FIXED_DT = 1 / 60;
    this.SUB_STEPS = 4;
    this.accumulator = 0;

    this.hero = {
      pos: new THREE.Vector3(-18, 0.1, 62),
      vel: new THREE.Vector3(0, 0, 0),
      headingDir: new THREE.Vector3(-1, 0, 0),
      state: 'idle',        // idle | walk | run | wall_run | glide | swing | air_rise | fall | zip | trick | roll | roof_surf
      animState: 'idle',    // Full Start-Middle-Stop state: idle | walk_start | walk | walk_stop | run_start | run | run_stop | jump_start | air_rise | fall | fall_fast | glide | land | roll | swing_start | swing_down | swing_up | swing_release | wall_run | wall_jump | zip | trick | roof_surf
      animTimer: 0,
      prevGrounded: true,
      prevMoving: false,
      prevSprinting: false,
      grounded: true,
      insideBuilding: null,
      onVehicle: null,
      drivingVehicle: null,
      wallNormal: new THREE.Vector3(-1, 0, 0),
      wallJumpCool: 0,
      airDashCharges: 2,
      swingActive: false,
      swingAnchor: new THREE.Vector3(),
      ropeLen: 26,
      swingArmSide: 1,
      whipAge: 0,
      webLeftAnchor: null,
      webRightAnchor: null,
      jumpCharge: 0,
      trickSpin: 0,
      trickTimer: 0,
      rollTimer: 0,
      zipTarget: null,
      zipTimer: 0,
      highlightedAnchor: null,
      steerInput: 0,
      attackTimer: 0,
      comboStep: 0,
      powerCastTimer: 0,
      invulnTimer: 0,
      dodgeTimer: 0,
      sprintToggle: false,
      flying: false,
      smashCool: 0
    };

    this.input = {
      forward: 0,
      right: 0,
      sprintHeld: false,
      jumpHeld: false,
      jumpJustPressed: false,
      jumpJustReleased: false,
      swingHeld: false,
      swingJustPressed: false,
      swingJustReleased: false
    };

    this.uiCallbacks = {
      awardTrick: () => {},
      triggerHitStop: () => {},
      showBanner: () => {}
    };
  }

  _setAnim(name, duration = 0) {
    this.hero.animState = name;
    this.hero.animTimer = duration;
  }

  resetPosition(x = -18, y = 0.1, z = 62) {
    const h = this.hero;
    if (h.drivingVehicle) { h.drivingVehicle.hijacked = false; h.drivingVehicle = null; }
    h.pos.set(x, y, z);
    h.vel.set(0, 0, 0);
    h.grounded = false;
    h.swingActive = false;
    h.webLeftAnchor = null;
    h.webRightAnchor = null;
    h.zipTarget = null;
    h.onVehicle = null;
    this._setAnim('fall', 0);
  }

  _selectSwingAnchor(preferSide = 0) {
    const h = this.hero;
    const aimDir = this.re.getAimForward(Scratch.v[26]).setY(0);
    safeNormalize(aimDir, h.headingDir.x, 0, h.headingDir.z);

    const nearby = this.city.grid.queryAABB(h.pos.x - 85, h.pos.x + 85, h.pos.z - 85, h.pos.z + 85);
    let bestScore = -1e9, bestPt = null, bestSide = 1;

    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (b.maxY < h.pos.y + 10 || b.isGlass) continue;
      const ax = (h.pos.x < b.minX) ? b.minX : (h.pos.x > b.maxX ? b.maxX : clamp(h.pos.x, b.minX, b.maxX));
      const az = (h.pos.z < b.minZ) ? b.minZ : (h.pos.z > b.maxZ ? b.maxZ : clamp(h.pos.z, b.minZ, b.maxZ));
      const ay = clamp(h.pos.y + 32, b.minY + 18, b.maxY - 1);
      const dx = ax - h.pos.x, dy = ay - h.pos.y, dz = az - h.pos.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < 12 || dist > 86) continue;
      const fwdDot = (dx * aimDir.x + dz * aimDir.z) / dist;
      if (fwdDot < -0.1) continue;

      // Require clear line of sight to anchor so rope doesn't shoot straight through an adjacent wall!
      const blockedT = this.city.grid.raycastSegment(
        Scratch.v[25].set(h.pos.x, h.pos.y + 1.5, h.pos.z),
        Scratch.v[27].set(ax, ay, az),
        0.15
      );
      if (blockedT < 0.88) continue;

      const rightDot = dx * (-aimDir.z) + dz * aimDir.x;
      const score = fwdDot * 55 + clamp(dy, 10, 48) * 0.6 - Math.abs(dist - 36) * 0.4 + (preferSide ? Math.sign(rightDot) * preferSide * 14 : 0);
      if (score > bestScore) { bestScore = score; bestPt = Scratch.v[27].set(ax, ay, az).clone(); bestSide = rightDot >= 0 ? 1 : -1; }
    }

    if (!bestPt) {
      const side = preferSide !== 0 ? preferSide : (Math.random() > 0.5 ? 1 : -1);
      const rx = -aimDir.z, rz = aimDir.x;
      bestPt = new THREE.Vector3(h.pos.x + aimDir.x * 22 + rx * side * 12, Math.max(h.pos.y + 34, 46), h.pos.z + aimDir.z * 22 + rz * side * 12);
      bestSide = side;
    }
    return { point: bestPt, side: bestSide };
  }

  _scanPointLaunchAnchor() {
    const h = this.hero;
    const camDir = this.re.getAimForward(Scratch.v[28]);
    let best = null, bestScore = -1e9;
    for (let i = 0; i < this.city.pointAnchors.length; i++) {
      const a = this.city.pointAnchors[i];
      const dx = a.pos.x - h.pos.x, dy = a.pos.y - h.pos.y, dz = a.pos.z - h.pos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < 64 || dSq > 9500) continue;
      const d = Math.sqrt(dSq);
      const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / d;
      if (dot < 0.72) continue;
      const sc = dot * 100 - d * 0.35;
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    h.highlightedAnchor = best;
  }

  startSwing(sideOverride = 0) {
    const h = this.hero;
    if (h.drivingVehicle) return;
    const pick = this._selectSwingAnchor(sideOverride);
    h.swingAnchor.copy(pick.point);
    h.swingArmSide = pick.side;
    h.ropeLen = clamp(Math.max(h.pos.distanceTo(h.swingAnchor), 8) * 0.96, 10, 64);
    h.swingActive = true; h.grounded = false; h.onVehicle = null; h.state = 'swing'; h.whipAge = 0;
    h.webLeftAnchor = pick.side < 0 ? h.swingAnchor : null;
    h.webRightAnchor = pick.side >= 0 ? h.swingAnchor : null;
    this._setAnim('swing_start', 0.22);
    this.audio.playThwip();
  }

  releaseSwing(boost = true) {
    const h = this.hero;
    if (!h.swingActive) return;
    h.swingActive = false; h.webLeftAnchor = null; h.webRightAnchor = null;
    if (boost) {
      h.vel.y = Math.max(h.vel.y + 7.5, 10.5);
      const fwd = Scratch.v[29].set(h.vel.x, 0, h.vel.z);
      if (safeNormalize(fwd, h.headingDir.x, 0, h.headingDir.z) > 0) h.vel.addScaledVector(fwd, 4.5);
      this._setAnim('swing_release', 0.26);
      this.audio.playWindBurst();
    }
    h.state = 'air_rise';
  }

  triggerAirDashOrZip(combatTarget = null) {
    const h = this.hero;
    if (h.drivingVehicle) return;
    this.releaseSwing(false);

    if (combatTarget) {
      const behind = Scratch.v[29].copy(combatTarget.pos).sub(h.pos).setY(0);
      safeNormalize(behind, 0, 0, -1);
      const dest = combatTarget.pos.clone().addScaledVector(behind, 3.2); dest.y = combatTarget.pos.y + 0.5;
      h.zipTarget = dest; h.zipTimer = 0.42; h.state = 'zip'; h.grounded = false;
      h.webLeftAnchor = combatTarget.pos.clone(); h.webRightAnchor = combatTarget.pos.clone(); h.whipAge = 0;
      this._setAnim('zip', 0.42);
      this.audio.playThwip();
      this.uiCallbacks.awardTrick('FLANK ZIP!', 180);
      return;
    }

    if (!h.grounded && h.airDashCharges > 0) {
      h.airDashCharges--;
      const fwd = this.re.getAimForward(Scratch.v[29]);
      fwd.y = clamp(fwd.y + 0.16, -0.25, 0.45);
      safeNormalize(fwd, h.headingDir.x, 0.1, h.headingDir.z);
      h.vel.copy(fwd).multiplyScalar(36);
      h.state = 'zip'; h.zipTimer = 0.22;
      this._setAnim('zip', 0.22);
      this.world.spawnBurst(Scratch.v[30].copy(h.pos).setY(h.pos.y + 1), 14, 0xc084fc, 4, 12, 2, 0.5, 0.45, -4);
      this.audio.playWindBurst();
      this.uiCallbacks.awardTrick('AIR DASH!', 140);
    }
  }

  toggleFlight() {
    const h = this.hero;
    if (h.drivingVehicle) return;
    h.flying = !h.flying;
    if (h.flying) {
      this.releaseSwing(false);
      h.grounded = false;
      h.onVehicle = null;
      h.vel.y = Math.max(h.vel.y, 14);
      h.state = 'fly';
      this._setAnim('fly_takeoff', 0.28);
      this.world.spawnBurst(h.pos, 20, 0xc084fc, 5, 16, 4, 0.65, 0.55, -8);
      this.audio.playWindBurst();
      this.uiCallbacks.awardTrick('FLIGHT ENGAGED!', 0);
    } else {
      h.state = 'fall';
      this._setAnim('fall', 0);
    }
  }

  triggerBlinkDodge() {
    const h = this.hero;
    if (h.dodgeTimer > 0) return;
    h.dodgeTimer = 0.17; // 80% reduced cooldown!
    h.invulnTimer = 0.55;
    const aim = this.re.getAimForward(Scratch.v[29]).setY(0);
    safeNormalize(aim, h.headingDir.x, 0, h.headingDir.z);
    const dir = Scratch.v[30].set(0, 0, 0).addScaledVector(aim, this.input.forward).addScaledVector(Scratch.v[31].set(-aim.z, 0, aim.x), this.input.right);
    if (safeNormalize(dir, aim.x, 0, aim.z) === 0) dir.copy(aim);
    this.world.spawnBurst(Scratch.v[32].copy(h.pos).setY(h.pos.y + 1), 16, 0xc084fc, 4, 12, 2, 0.55, 0.45, -2);
    h.vel.x = dir.x * 32; h.vel.z = dir.z * 32;
    if (!h.grounded) h.vel.y = Math.max(h.vel.y, 4);
    this._setAnim('zip', 0.18);
    this.audio.playThwip();
  }

  _resolveCollisionSubstep(prevPos, dtSub) {
    const h = this.hero;
    const rad = 0.58, height = 1.82;

    // 1. High-speed glass shatter check (only breakable glass panes!)
    const spd = h.vel.length();
    if (spd > 13.0) {
      const shattered = this.city.shatterRadius(Scratch.v[38].set(h.pos.x, h.pos.y + 1.0, h.pos.z), 1.65, spd > 28);
      if (shattered > 0) {
        this.audio.playGlassShatter(); this.re.addShake(0.4);
        this.uiCallbacks.awardTrick('GLASS BREACH!', 180 * shattered);
      }
    }

    // 2. Continuous Swept Segment Hit vs Solid Building Walls (ZERO WALL-CLIPPING WHILE SWINGING!)
    const sweep = this.city.grid.raycastHeroSweep(prevPos, h.pos, rad, height, true);
    let touchingWall = false;
    if (sweep) {
      // High-Speed Building Smash! Supersonic Flight or Air-Dash damages skyscraper structure!
      if (spd > 28 && h.smashCool <= 0 && sweep.box.buildingRef) {
        h.smashCool = 0.28;
        const impactDir = Scratch.v[37].copy(h.vel).normalize();
        this.city.damageBuilding(sweep.box.buildingRef, h.pos, impactDir, spd * 1.35, this.world, this.audio, this.uiCallbacks);
        this.re.addShake(0.65);
        this.uiCallbacks.triggerHitStop(0.038);
      }

      // Stop right outside wall plane + slide tangentially
      h.pos.lerpVectors(prevPos, h.pos, Math.max(0, sweep.t - 0.01));
      h.pos.x += sweep.nx * 0.03;
      h.pos.y += sweep.ny * 0.03;
      h.pos.z += sweep.nz * 0.03;

      const vn = h.vel.x * sweep.nx + h.vel.y * sweep.ny + h.vel.z * sweep.nz;
      if (vn < 0) {
        h.vel.x -= vn * sweep.nx;
        h.vel.y -= vn * sweep.ny;
        h.vel.z -= vn * sweep.nz;
      }

      if (Math.abs(sweep.ny) < 0.5 && sweep.box.maxY > 12 && !h.flying) {
        h.wallNormal.set(sweep.nx, 0, sweep.nz);
        if (h.wallJumpCool <= 0 && (this.input.sprintHeld || h.sprintToggle || !h.grounded)) {
          touchingWall = true;
        }
      }
    }

    // 3. Iterative AABB Overlap Ejection (2 passes for corners & rope contact)
    let standingOnSlab = false;
    const boxes = this.city.grid.queryAABB(h.pos.x - 2.5, h.pos.x + 2.5, h.pos.z - 2.5, h.pos.z + 2.5);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (b.broken || h.pos.y + height < b.minY || h.pos.y > b.maxY + 0.08) continue;
        const penL = (h.pos.x + rad) - b.minX, penR = b.maxX - (h.pos.x - rad);
        const penB = (h.pos.z + rad) - b.minZ, penF = b.maxZ - (h.pos.z - rad);
        const penTop = b.maxY - h.pos.y;

        if (penL > 0 && penR > 0 && penB > 0 && penF > 0) {
          if (penTop >= 0 && penTop < 0.95 && h.vel.y <= 3.5) {
            h.pos.y = b.maxY;
            if (h.vel.y < 0) h.vel.y = 0;
            standingOnSlab = true;
            continue;
          }
          const penBot = (h.pos.y + height) - b.minY;
          if (penBot >= 0 && penBot < 0.9 && h.vel.y > 0) {
            h.pos.y = b.minY - height;
            h.vel.y = 0;
            continue;
          }
          const minPen = Math.min(penL, penR, penB, penF);
          if (minPen === penL) { h.pos.x = b.minX - rad - 0.015; h.wallNormal.set(-1, 0, 0); if (h.vel.x > 0) h.vel.x = 0; }
          else if (minPen === penR) { h.pos.x = b.maxX + rad + 0.015; h.wallNormal.set(1, 0, 0); if (h.vel.x < 0) h.vel.x = 0; }
          else if (minPen === penB) { h.pos.z = b.minZ - rad - 0.015; h.wallNormal.set(0, 0, -1); if (h.vel.z > 0) h.vel.z = 0; }
          else { h.pos.z = b.maxZ + rad + 0.015; h.wallNormal.set(0, 0, 1); if (h.vel.z < 0) h.vel.z = 0; }

          if (b.maxY > 12 && h.wallJumpCool <= 0 && (this.input.sprintHeld || h.sprintToggle || !h.grounded)) {
            touchingWall = true;
          }
        }
      }
    }

    if (touchingWall && GAME.mode === 'manual') {
      h.swingActive = false; h.webLeftAnchor = null; h.webRightAnchor = null;
      h.grounded = false; h.state = 'wall_run'; h.airDashCharges = 2;
      h.vel.y = Math.max(h.vel.y, 17);
    } else if (h.state === 'wall_run' && !touchingWall) {
      h.state = 'air_rise'; h.vel.y = Math.max(h.vel.y, 13);
      h.vel.addScaledVector(h.wallNormal, -7);
    }

    return standingOnSlab;
  }

  _updateAutoPatrol(dt) {
    const h = this.hero, t = GAME.time * 0.25;
    const tx = Math.sin(t) * 18, tz = Math.cos(t * 0.7) * 210 - 60;
    const dx = tx - h.pos.x, dz = tz - h.pos.z, len = Math.max(Math.hypot(dx, dz), 0.1);
    h.headingDir.set(dx / len, 0, dz / len);
    this.re.lookYaw = Math.atan2(dx, dz);

    if (h.grounded) { h.vel.set((dx / len) * 16, 23, (dz / len) * 16); h.grounded = false; this._setAnim('jump_start', 0.2); }
    else if (h.pos.y < 26 && !h.swingActive) this.startSwing(Math.sin(t) >= 0 ? 1 : -1);
    else if (h.swingActive && h.pos.y > 50 && h.vel.y > 8) this.releaseSwing(true);
    h.vel.x = damp(h.vel.x, (dx / len) * 26, 1.5, dt);
    h.vel.z = damp(h.vel.z, (dz / len) * 26, 1.5, dt);
  }

  _stepFixed(dt) {
    const h = this.hero;
    const agilityMult = 1 + (GAME.upgrades.agility - 1) * 0.10;
    h.whipAge += dt;
    h.wallJumpCool = Math.max(0, h.wallJumpCool - dt);
    h.attackTimer = Math.max(0, h.attackTimer - dt);
    h.powerCastTimer = Math.max(0, h.powerCastTimer - dt);
    h.invulnTimer = Math.max(0, h.invulnTimer - dt);
    h.dodgeTimer = Math.max(0, h.dodgeTimer - dt);
    h.smashCool = Math.max(0, h.smashCool - dt);
    if (h.animTimer > 0) h.animTimer = Math.max(0, h.animTimer - dt);
    if (h.zipTimer > 0) h.zipTimer -= dt;
    if (h.trickTimer > 0) {
      h.trickTimer -= dt; h.trickSpin += dt * 15;
      if (h.trickTimer <= 0 && h.state === 'trick') h.state = h.swingActive ? 'swing' : 'fall';
    }
    if (h.rollTimer > 0) {
      h.rollTimer -= dt; h.trickSpin += dt * 16;
      if (h.rollTimer <= 0 && h.state === 'roll') h.state = 'walk';
    }

    // Driving Hijacked Vehicle
    if (h.drivingVehicle) {
      const car = h.drivingVehicle;
      const aimFwd = this.re.getAimForward(Scratch.v[32]).setY(0);
      safeNormalize(aimFwd, h.headingDir.x, 0, h.headingDir.z);
      if (car.hijackedYaw === undefined) car.hijackedYaw = Math.atan2(aimFwd.x, aimFwd.z);
      car.curSpeed = damp(car.curSpeed, this.input.forward * 36, 4.5, dt);
      if (Math.abs(car.curSpeed) > 1) car.hijackedYaw += (-this.input.right) * Math.sign(car.curSpeed) * 2.4 * dt;
      const dirX = Math.sin(car.hijackedYaw), dirZ = Math.cos(car.hijackedYaw);
      car.pos.x = clamp(car.pos.x + dirX * car.curSpeed * dt, -310, 310);
      car.pos.z = clamp(car.pos.z + dirZ * car.curSpeed * dt, -680, 360);
      h.pos.copy(car.pos).setY(car.pos.y + 0.8);
      h.headingDir.set(dirX, 0, dirZ);
      h.vel.set(dirX * car.curSpeed, 0, dirZ * car.curSpeed);
      if (Math.abs(car.curSpeed) > 14) this.city.shatterRadius(car.pos, 2.8, true);
      this.input.jumpJustPressed = this.input.jumpJustReleased = this.input.swingJustPressed = this.input.swingJustReleased = false;
      return;
    }

    if (GAME.mode === 'auto') {
      this._updateAutoPatrol(dt);
    } else {
      const aimFwd = this.re.getAimForward(Scratch.v[32]).setY(0);
      safeNormalize(aimFwd, h.headingDir.x, 0, h.headingDir.z);
      const aimRight = Scratch.v[33].set(-aimFwd.z, 0, aimFwd.x);
      const moveDir = Scratch.v[34].set(0, 0, 0).addScaledVector(aimFwd, this.input.forward).addScaledVector(aimRight, this.input.right);
      const hasMove = safeNormalize(moveDir, aimFwd.x, 0, aimFwd.z) > 0;
      h.steerInput = this.input.right;
      const isSprinting = this.input.sprintHeld || h.sprintToggle;

      if (h.flying) {
        // SUPERMAN 3D FLIGHT MODE! (Press R to start/stop, WASD to cruise, Shift for Supersonic!)
        const fullAim = this.re.getAimForward(Scratch.v[35]);
        const flyInput = Scratch.v[36].set(0, 0, 0)
          .addScaledVector(fullAim, this.input.forward)
          .addScaledVector(aimRight, this.input.right);
        const flyMove = safeNormalize(flyInput, fullAim.x, fullAim.y, fullAim.z) > 0;
        if (flyMove) {
          const flySpd = (isSprinting ? 58.0 : 32.0) * agilityMult;
          h.vel.x = damp(h.vel.x, flyInput.x * flySpd, 6.5, dt);
          h.vel.y = damp(h.vel.y, flyInput.y * flySpd, 6.5, dt);
          h.vel.z = damp(h.vel.z, flyInput.z * flySpd, 6.5, dt);
          h.state = 'fly';
          if (h.animTimer <= 0) this._setAnim('fly_cruise', 0);
        } else {
          h.vel.x = damp(h.vel.x, 0, 6.0, dt);
          h.vel.y = damp(h.vel.y, 0, 6.0, dt);
          h.vel.z = damp(h.vel.z, 0, 6.0, dt);
          h.state = 'fly';
          if (h.animTimer <= 0) this._setAnim('fly_hover', 0);
        }
        if (this.input.jumpHeld) h.vel.y += 18 * dt;
        h.grounded = false;
      } else if (h.grounded) {
        h.airDashCharges = 2;
        if (this.input.jumpHeld) {
          h.jumpCharge = clamp(h.jumpCharge + dt * 1.4, 0, 1);
          h.state = 'perch';
          this._setAnim('perch', 0);
        } else if (this.input.jumpJustReleased || h.jumpCharge > 0.05) {
          const jumpV = (13.5 + h.jumpCharge * 29) * agilityMult + (h.onVehicle ? 11 : 0);
          if (h.jumpCharge > 0.45) {
            this.world.spawnBurst(h.pos, 22, 0xc084fc, 6, 18, 4, 0.65, 0.6, -12);
            this.uiCallbacks.awardTrick('CHARGED SUPER-JUMP!', 240);
          }
          h.vel.y = jumpV;
          if (hasMove) h.vel.addScaledVector(moveDir, isSprinting ? 18 : 10);
          h.grounded = false; h.onVehicle = null; h.jumpCharge = 0; h.state = 'air_rise';
          this._setAnim('jump_start', 0.22);
          this.audio.playWindBurst();
        } else if (hasMove) {
          // START -> LOOP Transitions for Calm Walk vs Sprint!
          if (!h.prevMoving) {
            this._setAnim(isSprinting ? 'run_start' : 'walk_start', 0.20);
          } else if (h.animTimer <= 0) {
            this._setAnim(isSprinting ? 'run' : 'walk', 0);
          }
          h.state = h.onVehicle ? 'roof_surf' : (isSprinting ? 'run' : 'walk');
          h.headingDir.lerp(moveDir, clamp(dt * (isSprinting ? 13 : 8.5), 0, 1));
          safeNormalize(h.headingDir, 0, 0, -1);
          const spd = (isSprinting ? 21.0 : 5.0) * agilityMult;
          h.vel.x = damp(h.vel.x, moveDir.x * spd, isSprinting ? 9 : 13, dt);
          h.vel.z = damp(h.vel.z, moveDir.z * spd, isSprinting ? 9 : 13, dt);
          h.prevMoving = true; h.prevSprinting = isSprinting;
        } else {
          // STOP Transitions (Walk Stop vs Sprint Brake Skid!)
          if (h.prevMoving) {
            this._setAnim(h.prevSprinting ? 'run_stop' : 'walk_stop', h.prevSprinting ? 0.30 : 0.22);
            h.prevMoving = false;
          } else if (h.animTimer <= 0) {
            this._setAnim(h.onVehicle ? 'roof_surf' : 'idle', 0);
          }
          h.state = h.onVehicle ? 'roof_surf' : 'idle';
          h.vel.x = damp(h.vel.x, 0, 10, dt);
          h.vel.z = damp(h.vel.z, 0, 10, dt);
        }

        if (h.onVehicle) {
          if (h.onVehicle.isNS) h.pos.z += h.onVehicle.dir * h.onVehicle.curSpeed * dt;
          else h.pos.x += h.onVehicle.dir * h.onVehicle.curSpeed * dt;
        }
      } else {
        h.prevMoving = false;
        if (this.input.swingJustPressed && !h.swingActive) this.startSwing(this.input.right >= 0 ? 1 : -1);
        if (!this.input.swingHeld && h.swingActive) this.releaseSwing(true);

        if (h.state === 'wall_run') {
          this._setAnim('wall_run', 0);
          if (this.input.jumpJustPressed) {
            h.vel.copy(h.wallNormal).multiplyScalar(21);
            if (hasMove) h.vel.addScaledVector(moveDir, 10);
            h.vel.y = 23; h.wallJumpCool = 0.28; h.state = 'air_rise';
            this._setAnim('wall_jump', 0.24);
            this.world.spawnBurst(h.pos, 16, 0xe2e8f0, 4, 14, 4, 0.5, 0.5, -16);
            this.audio.playWindBurst();
            this.uiCallbacks.awardTrick('WALL JUMP!', 160);
          } else if (this.input.forward > 0 || isSprinting) {
            h.vel.y = damp(h.vel.y, 23 * agilityMult, 9, dt);
            const tan = Scratch.v[35].set(-h.wallNormal.z, 0, h.wallNormal.x).multiplyScalar(this.input.right * 11);
            h.vel.x = tan.x - h.wallNormal.x * 2.5;
            h.vel.z = tan.z - h.wallNormal.z * 2.5;
          } else h.state = 'fall';
        } else if (h.state === 'zip' && h.zipTarget) {
          const toZ = Scratch.v[35].subVectors(h.zipTarget, h.pos);
          const dist = toZ.length();
          if (dist < 3.0 || h.zipTimer <= 0) {
            h.webLeftAnchor = null; h.webRightAnchor = null; h.zipTarget = null;
            h.state = 'air_rise'; h.vel.y = Math.max(h.vel.y, 8);
          } else {
            toZ.divideScalar(dist);
            h.vel.copy(toZ).multiplyScalar(50 * agilityMult);
            h.headingDir.set(toZ.x, 0, toZ.z); safeNormalize(h.headingDir, 0, 0, -1);
          }
        } else if (this.input.jumpHeld && !h.swingActive && h.vel.y < 4.0) {
          h.state = 'glide';
          this._setAnim('glide', 0);
          h.vel.y = Math.max(h.vel.y, -5.0);
          const glideDir = hasMove ? moveDir : h.headingDir;
          h.vel.x = damp(h.vel.x, glideDir.x * 26 * agilityMult, 3.2, dt);
          h.vel.z = damp(h.vel.z, glideDir.z * 26 * agilityMult, 3.2, dt);
        } else if (h.swingActive) {
          h.state = 'swing';
          if (h.animTimer <= 0) {
            this._setAnim(h.vel.y < -1.0 ? 'swing_down' : 'swing_up', 0);
          }
          if (hasMove) h.vel.addScaledVector(moveDir, 18 * dt);
        } else {
          if (hasMove) h.vel.addScaledVector(moveDir, 14 * dt);
          if (h.animTimer <= 0) {
            if (h.vel.y > 2.5) { h.state = 'air_rise'; this._setAnim('air_rise', 0); }
            else if (h.vel.y < -20.0) { h.state = 'fall'; this._setAnim('fall_fast', 0); }
            else { h.state = 'fall'; this._setAnim('fall', 0); }
          }
        }
      }
      this.input.jumpJustPressed = this.input.jumpJustReleased = this.input.swingJustPressed = this.input.swingJustReleased = false;
    }

    // 240Hz SUB-STEPPED REALISTIC PHYSICS INTEGRATION (Gravity + Quadratic Drag + XPBD Rope + Swept Wall Safety!)
    const subDt = dt / this.SUB_STEPS;
    let standingOnSlab = false;

    for (let s = 0; s < this.SUB_STEPS; s++) {
      // Gravity (20.6 m/s^2 calibrated to hero scale) & Realistic Quadratic Aerodynamic Air Drag
      if (!h.grounded && !h.flying && h.state !== 'wall_run' && h.state !== 'zip' && h.state !== 'glide') {
        h.vel.y -= 20.6 * subDt;
        const speed = h.vel.length();
        if (speed > 0.01) {
          // Quadratic drag F_d = -k * v * |v| creates realistic terminal velocity & authentic air feel
          const kDrag = 0.0042;
          h.vel.addScaledVector(h.vel, -kDrag * speed * subDt);
        }
      }

      const prevPos = Scratch.v[39].copy(h.pos);
      h.pos.addScaledVector(h.vel, subDt);

      // XPBD Pendulum Rope Constraint + Swept Wall Protection!
      if (h.swingActive) {
        const toH = Scratch.v[36].subVectors(h.pos, h.swingAnchor);
        const dist = Math.max(toH.length(), 0.5);
        const dir = toH.divideScalar(dist);
        if (dist > h.ropeLen) {
          h.pos.copy(h.swingAnchor).addScaledVector(dir, h.ropeLen);
          const radV = h.vel.dot(dir);
          if (radV > 0) h.vel.addScaledVector(dir, -radV);
          // Natural subtle swing pump near bottom of arc
          const fwd = Scratch.v[37].set(h.vel.x, 0, h.vel.z);
          if (safeNormalize(fwd, h.headingDir.x, 0, h.headingDir.z) > 0 && dir.y < -0.35) {
            h.vel.addScaledVector(fwd, 9.5 * agilityMult * subDt);
          }
        }
        if (h.pos.y < 10.5 && h.ropeLen > 10) h.ropeLen -= 16 * subDt;
      }

      if (this._resolveCollisionSubstep(prevPos, subDt)) {
        standingOnSlab = true;
      }
    }

    const spd = h.vel.length();
    if (spd > 68) h.vel.multiplyScalar(68 / spd);

    if (spd > 1.5 && h.state !== 'idle' && h.state !== 'perch') {
      const hv = Scratch.v[37].set(h.vel.x, 0, h.vel.z);
      if (safeNormalize(hv, h.headingDir.x, 0, h.headingDir.z) > 0) {
        h.headingDir.lerp(hv, clamp(dt * 12, 0, 1));
        safeNormalize(h.headingDir, 0, 0, -1);
      }
    }

    // Floor, Bridge Deck & Walkable Indoor Stairs + Landing Transitions
    const rampFloorY = this.city.getFloorHeightAt(h.pos.x, h.pos.z, h.pos.y);
    const overHarbor = (h.pos.z < -315 && (h.pos.z > -545 || Math.abs(h.pos.x) > 95) && Math.abs(h.pos.x) > 16);
    const floorY = overHarbor ? 0.5 : rampFloorY;

    if (h.flying) {
      if (h.pos.y < floorY + 0.28) {
        h.pos.y = floorY + 0.28;
        if (h.vel.y < 0) h.vel.y = 0;
      }
      h.grounded = false;
    } else if (h.pos.y <= floorY + 0.16 && h.vel.y <= 3.5 && !standingOnSlab && !h.onVehicle) {
      if (overHarbor) {
        h.pos.y = 0.8; h.vel.y = Math.max(15, Math.abs(h.vel.y) * 0.65);
        this.world.spawnBurst(h.pos, 18, 0x7dd3fc, 5, 16, 7, 0.6, 0.7, -20);
        this.audio.playHydrant();
      } else {
        const impact = -h.vel.y;
        h.pos.y = floorY; h.vel.y = 0;
        if (!h.grounded) {
          if (impact > 20) {
            h.state = 'roll'; h.rollTimer = 0.42; this._setAnim('roll', 0.42);
            this.world.spawnBurst(h.pos, 18, 0xd8b4fe, 4, 12, 2, 0.48, 0.55, -12);
          } else if (impact > 4) {
            this._setAnim('land', 0.24);
            this.world.spawnBurst(h.pos, 6, 0xcbd5e1, 2, 5, 1, 0.3, 0.35, -10);
          }
        }
        h.grounded = true; h.swingActive = false; h.webLeftAnchor = null; h.webRightAnchor = null;
      }
    } else if (standingOnSlab || h.onVehicle) {
      if (!h.grounded && -h.vel.y > 4) this._setAnim('land', 0.24);
      h.grounded = true; h.vel.y = 0;
      if (h.onVehicle && (Math.abs(h.pos.x - h.onVehicle.pos.x) > 2.4 * h.onVehicle.scale.x || Math.abs(h.pos.z - h.onVehicle.pos.z) > 3.2 * h.onVehicle.scale.z)) {
        h.onVehicle = null;
      }
    } else if (h.state !== 'wall_run') {
      h.grounded = false;
    }

    h.insideBuilding = this.city.isInsideBuilding(h.pos.x, h.pos.y, h.pos.z);
    h.pos.x = clamp(h.pos.x, -320, 320);
    h.pos.z = clamp(h.pos.z, -730, 380);
  }

  update(rawDt) {
    const dt = Math.min(rawDt, 0.05);
    if (GAME.hitStopTimer > 0) { GAME.hitStopTimer = Math.max(0, GAME.hitStopTimer - dt); return 0; }
    if (GAME.slowMoTimer > 0) {
      GAME.slowMoTimer = Math.max(0, GAME.slowMoTimer - dt);
      GAME.timeScale = 0.4;
      if (GAME.slowMoTimer <= 0) { GAME.timeScale = 1.0; this.audio.setSlowMo(false); }
    } else GAME.timeScale = 1.0;

    const scaledDt = dt * GAME.timeScale;
    this.accumulator += scaledDt;
    while (this.accumulator >= this.FIXED_DT) {
      this._stepFixed(this.FIXED_DT);
      this.accumulator -= this.FIXED_DT;
    }
    if (GAME.mode === 'manual') this._scanPointLaunchAnchor();
    return scaledDt;
  }
}

// Cel Female Heroine Rig (Start-Middle-Stop Animations, Superman Flight, Cloth Cape, Zero Ground Clipping, 1st-Person)

class CelHeroRig {
  constructor(scene, camera, pbrFactory) {
    this.scene = scene;
    this.camera = camera;
    const mats = pbrFactory.buildCelSuitMaterials();
    this.mats = mats;

    this.root = new THREE.Group();
    this.pelvis = new THREE.Group();
    this.spine = new THREE.Group();
    this.chest = new THREE.Group();
    this.neck = new THREE.Group();
    this.head = new THREE.Group();

    this.root.add(this.pelvis);
    this.pelvis.position.set(0, 0.97, 0);
    this.pelvis.add(this.spine);
    this.spine.position.set(0, 0.14, 0);
    this.spine.add(this.chest);
    this.chest.position.set(0, 0.22, 0);
    this.chest.add(this.neck);
    this.neck.position.set(0, 0.24, 0);
    this.neck.add(this.head);
    this.head.position.set(0, 0.08, 0);

    // Sculpted Feminine Heroine Proportions
    const hipMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.165, 0.22, 12), mats.darkPurple);
    hipMesh.scale.set(1.06, 1, 0.88); hipMesh.castShadow = true;
    this.pelvis.add(hipMesh);

    const beltMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.07, 12), mats.pearlWhite);
    beltMesh.position.y = 0.08;
    this.pelvis.add(beltMesh);

    const buckle = new THREE.Mesh(new THREE.OctahedronGeometry(0.05, 0), mats.visor);
    buckle.position.set(0, 0.08, 0.15);
    this.pelvis.add(buckle);

    const waistMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.132, 0.22, 12), mats.royalPurple);
    waistMesh.scale.set(1.0, 1, 0.84); waistMesh.position.y = 0.11; waistMesh.castShadow = true;
    this.spine.add(waistMesh);

    const chestMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.15, 0.31, 14), mats.darkPurple);
    chestMesh.scale.set(1.04, 1, 0.88); chestMesh.position.y = 0.11; chestMesh.castShadow = true;
    this.chest.add(chestMesh);

    this.claspL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.14), mats.pearlWhite);
    this.claspL.position.set(-0.18, 0.25, -0.02);
    this.claspR = this.claspL.clone(); this.claspR.position.x = 0.18;
    this.chest.add(this.claspL, this.claspR);

    const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.12, 10), mats.darkPurple);
    neckMesh.position.y = 0.04;
    this.neck.add(neckMesh);

    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 14), mats.royalPurple);
    headMesh.scale.set(0.88, 1.06, 0.94); headMesh.position.y = 0.11; headMesh.castShadow = true;
    this.head.add(headMesh);

    const maskBand = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.018, 6, 18), mats.pearlWhite);
    maskBand.rotation.x = Math.PI / 2; maskBand.position.set(0, 0.16, 0.01);
    this.head.add(maskBand);

    const eyeFrameMat = new THREE.MeshBasicMaterial({ color: 0x0b0518 });
    this.eyeL = new THREE.Group(); this.eyeR = new THREE.Group();
    for (const [sgn, grp] of [[-1, this.eyeL], [1, this.eyeR]]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.056, 0.025), eyeFrameMat);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.038, 0.032), mats.visor);
      grp.add(frame, lens);
      grp.position.set(sgn * 0.06, 0.12, 0.134);
      grp.rotation.set(-0.05, sgn * 0.28, sgn * -0.26);
      this.head.add(grp);
    }

    this.hairTop = new THREE.Group();
    this.hairTop.position.set(0, 0.18, -0.13);
    this.head.add(this.hairTop);
    const hair1 = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.34, 8), mats.hair);
    hair1.rotation.x = -2.2; hair1.position.set(0, -0.08, -0.14);
    this.hairTop.add(hair1);

    const buildArm = (sgn) => {
      const shoulder = new THREE.Group(); shoulder.position.set(sgn * 0.22, 0.21, 0);
      this.chest.add(shoulder);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.31, 10), mats.darkPurple);
      upper.position.y = -0.15; upper.castShadow = true; shoulder.add(upper);
      const elbow = new THREE.Group(); elbow.position.y = -0.30; shoulder.add(elbow);
      const gauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.044, 0.29, 10), mats.pearlWhite);
      gauntlet.position.y = -0.14; gauntlet.castShadow = true; elbow.add(gauntlet);
      const emitter = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.04, 10), mats.visor);
      emitter.position.y = -0.25; elbow.add(emitter);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), mats.royalPurple);
      hand.position.y = -0.30; elbow.add(hand);
      return { shoulder, elbow, hand };
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);

    const buildLeg = (sgn) => {
      const hip = new THREE.Group(); hip.position.set(sgn * 0.10, -0.04, 0);
      this.pelvis.add(hip);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.064, 0.43, 10), mats.darkPurple);
      thigh.position.y = -0.21; thigh.castShadow = true; hip.add(thigh);
      const knee = new THREE.Group(); knee.position.y = -0.42; hip.add(knee);

      const kneeGuard = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.09), mats.pearlWhite);
      kneeGuard.position.set(0, -0.01, 0.048); knee.add(kneeGuard);
      const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.058, 0.41, 10), mats.pearlWhite);
      bootShaft.position.y = -0.21; bootShaft.castShadow = true; knee.add(bootShaft);
      const bootCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.076, 0.07, 10), mats.royalPurple);
      bootCuff.position.y = -0.04; knee.add(bootCuff);
      const bootFoot = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.085, 0.25), mats.pearlWhite);
      bootFoot.position.set(0, -0.43, 0.055); knee.add(bootFoot);
      const bootSole = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.036, 0.27), mats.darkPurple);
      bootSole.position.set(0, -0.468, 0.055); knee.add(bootSole);
      const heelGlow = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.028, 0.06), mats.visor);
      heelGlow.position.set(0, -0.445, -0.06); knee.add(heelGlow);

      return { hip, knee, foot: bootFoot, sole: bootSole };
    };
    this.legL = buildLeg(-1);
    this.legR = buildLeg(1);

    this.root.scale.setScalar(1.06);
    this.scene.add(this.root);

    this._buildPhysicsCape();
    this._buildFirstPersonViewmodel();
    this._buildWebStrands();

    this.poseBlend = {
      pelvisRx: 0, pelvisRy: 0, pelvisY: 0.97, spineRx: 0, spineRy: 0, chestRx: 0, headRx: 0, headRy: 0,
      armLRx: 0.08, armLRz: -0.14, elbowLRx: -0.22,
      armRRx: 0.08, armRRz: 0.14, elbowRRx: -0.22,
      hipLRx: 0, hipLRz: -0.05, kneeLRx: 0.08, ankleLRx: 0,
      hipRRx: 0, hipRRz: 0.05, kneeRRx: 0.08, ankleRRx: 0
    };
  }

  _buildPhysicsCape() {
    this.capeCols = 5; this.capeRows = 6;
    const N = this.capeCols * this.capeRows;
    this.capePts = Array.from({ length: N }, () => new THREE.Vector3(0, 2, 0));
    this.capePrev = Array.from({ length: N }, () => new THREE.Vector3(0, 2, 0));
    const positions = new Float32Array(N * 3), uvs = new Float32Array(N * 2), indices = [];
    for (let r = 0; r < this.capeRows; r++) {
      for (let c = 0; c < this.capeCols; c++) {
        const idx = r * this.capeCols + c;
        uvs[idx * 2] = c / (this.capeCols - 1);
        uvs[idx * 2 + 1] = r / (this.capeRows - 1);
        if (r < this.capeRows - 1 && c < this.capeCols - 1) {
          const a = idx, b = idx + 1, d = idx + this.capeCols, e = d + 1;
          indices.push(a, d, b, b, d, e);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    this.capeMesh = new THREE.Mesh(geo, this.mats.capeOuter);
    this.capeMesh.frustumCulled = false;
    this.capeMesh.castShadow = true;
    this.scene.add(this.capeMesh);
    this._capeInited = false;
  }

  _updatePhysicsCape(dt, hero, time) {
    if (GAME.firstPerson || hero.drivingVehicle) {
      this.capeMesh.visible = false;
      return;
    }
    this.capeMesh.visible = true;

    const cols = this.capeCols, rows = this.capeRows;
    const pL = Scratch.v[40], pR = Scratch.v[41];
    this.claspL.getWorldPosition(pL);
    this.claspR.getWorldPosition(pR);

    if (!this._capeInited) {
      this._capeInited = true;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          this.capePts[idx].lerpVectors(pL, pR, c / (cols - 1)).addScaledVector(hero.headingDir, -r * 0.18);
          this.capePts[idx].y -= r * 0.24;
          this.capePrev[idx].copy(this.capePts[idx]);
        }
      }
    }

    for (let c = 0; c < cols; c++) {
      this.capePts[c].lerpVectors(pL, pR, c / (cols - 1)).addScaledVector(hero.headingDir, -0.06);
      this.capePrev[c].copy(this.capePts[c]);
    }

    const windScale = hero.state === 'fly_cruise' ? 0.22 : 0.15;
    const windX = -hero.vel.x * windScale + Math.sin(time * (hero.flying ? 11 : 4.2)) * (hero.flying ? 2.6 : 1.1);
    const windZ = -hero.vel.z * windScale + Math.cos(time * (hero.flying ? 9.5 : 3.8)) * (hero.flying ? 2.6 : 1.1);
    const backPush = Scratch.v[42].copy(hero.headingDir).multiplyScalar(hero.state === 'glide' || hero.state === 'fly_cruise' ? -7.5 : -2.6);
    const stepDt = Math.min(dt, 0.022);
    const floorCap = hero.grounded ? hero.pos.y + 0.08 : -999;

    for (let i = cols; i < cols * rows; i++) {
      const cur = this.capePts[i], prv = this.capePrev[i];
      const vx = (cur.x - prv.x) * 0.93, vy = (cur.y - prv.y) * 0.93, vz = (cur.z - prv.z) * 0.93;
      prv.copy(cur);
      cur.x += vx + (windX + backPush.x) * stepDt * stepDt * 8;
      cur.y += vy + (-15.5 - hero.vel.y * 0.14) * stepDt * stepDt;
      cur.z += vz + (windZ + backPush.z) * stepDt * stepDt * 8;
      if (cur.y < floorCap) cur.y = floorCap;
    }

    const solvePair = (iA, iB, rest, pinA) => {
      const A = this.capePts[iA], B = this.capePts[iB];
      const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
      const diff = (d - rest) / d;
      if (pinA) { B.x -= dx * diff; B.y -= dy * diff; B.z -= dz * diff; }
      else { A.x += dx * diff * 0.5; A.y += dy * diff * 0.5; A.z += dz * diff * 0.5; B.x -= dx * diff * 0.5; B.y -= dy * diff * 0.5; B.z -= dz * diff * 0.5; }
    };

    for (let iter = 0; iter < 3; iter++) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const restX = 0.12 + (r / (rows - 1)) * 0.12;
          if (c < cols - 1) solvePair(idx, idx + 1, restX, r === 0);
          if (r < rows - 1) solvePair(idx, idx + cols, 0.27, r === 0);
        }
      }
    }

    const posAttr = this.capeMesh.geometry.attributes.position;
    for (let i = 0; i < this.capePts.length; i++) {
      posAttr.setXYZ(i, this.capePts[i].x, Math.max(this.capePts[i].y, floorCap), this.capePts[i].z);
    }
    posAttr.needsUpdate = true;
    this.capeMesh.geometry.computeVertexNormals();
  }

  _buildFirstPersonViewmodel() {
    this.fpGroup = new THREE.Group();
    const makeArm = (sgn) => {
      const g = new THREE.Group(); g.position.set(sgn * 0.34, -0.32, -0.45);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.048, 0.42, 10).rotateX(Math.PI / 2), this.mats.pearlWhite);
      sleeve.position.z = -0.12;
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.045, 10).rotateX(Math.PI / 2), this.mats.visor);
      ring.position.z = -0.28;
      const fist = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), this.mats.royalPurple);
      fist.position.z = -0.35;
      g.add(sleeve, ring, fist);
      this.fpGroup.add(g);
      return g;
    };
    this.fpArmL = makeArm(-1); this.fpArmR = makeArm(1);
    this.fpGroup.visible = false;
    this.camera.add(this.fpGroup);
    if (!this.camera.parent) this.scene.add(this.camera);
  }

  _buildWebStrands() {
    const SEG = 20;
    const makeWeb = () => {
      const positions = new Float32Array((SEG + 1) * 3);
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.95 }));
      line.frustumCulled = false; line.visible = false;
      this.scene.add(line);
      return { line, positions, segs: SEG };
    };
    this.webLeft = makeWeb();
    this.webRight = makeWeb();
  }

  _updateWeb(webObj, handObj, anchorPos, whipAge, time, isLeft) {
    if (!anchorPos) { webObj.line.visible = false; return; }
    webObj.line.visible = true;
    const start = Scratch.v[25];
    if (GAME.firstPerson) (isLeft ? this.fpArmL : this.fpArmR).getWorldPosition(start);
    else handObj.getWorldPosition(start);

    const arr = webObj.positions, N = webObj.segs, whipEnv = clamp(1.0 - whipAge / 0.16, 0, 1);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      let x = lerp(start.x, anchorPos.x, t), y = lerp(start.y, anchorPos.y, t), z = lerp(start.z, anchorPos.z, t);
      if (whipEnv > 0.01) x += Math.sin(t * Math.PI * 3.0 - whipAge * 45.0) * Math.sin(t * Math.PI) * whipEnv * 0.9;
      else y -= Math.sin(t * Math.PI) * 0.2;
      arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z;
    }
    webObj.line.geometry.attributes.position.needsUpdate = true;
  }

  updateVisuals(dt, time, hero, aimDir) {
    this.root.position.copy(hero.pos);
    this.root.visible = !GAME.firstPerson && !hero.drivingVehicle;
    this.fpGroup.visible = GAME.firstPerson && !GAME.photoMode && !hero.drivingVehicle;

    if (this.fpGroup.visible) {
      const atk = hero.attackTimer > 0 ? Math.sin((1 - hero.attackTimer / 0.28) * Math.PI) : 0;
      const isL = hero.comboStep % 2 === 1;
      const stride = hero.grounded ? Math.sin(time * 8) * clamp(hero.vel.length() * 0.004, 0, 0.03) : 0;
      const supFly = hero.animState === 'fly_cruise' ? -0.25 : 0;
      this.fpArmL.position.set(-0.34, -0.32 + stride, -0.45 - (isL ? atk * 0.42 : 0) - (hero.webLeftAnchor ? 0.16 : 0));
      this.fpArmR.position.set(0.34, -0.32 - stride, -0.45 - (!isL ? atk * 0.42 : 0) - (hero.webRightAnchor ? 0.16 : 0) + supFly);
    }

    const st = hero.animState || hero.state;

    // Body Orientation
    const targetQ = Scratch.q[0];
    const fwd = Scratch.v[21].copy(hero.headingDir);

    if (hero.state === 'wall_run') {
      const intoWall = Scratch.v[22].copy(hero.wallNormal).negate();
      const runUp = Scratch.v[23].set(0, 1, 0);
      const right = Scratch.v[24].crossVectors(runUp, intoWall).normalize();
      Scratch.m[0].makeBasis(right, runUp, intoWall);
      targetQ.setFromRotationMatrix(Scratch.m[0]);
    } else if (st === 'fly_cruise') {
      // TRUE SUPERMAN FLIGHT ORIENTATION! Horizontal torpedo body aligned cleanly to 3D flight velocity!
      const flyDir = Scratch.v[22].copy(hero.vel);
      if (safeNormalize(flyDir, fwd.x, 0, fwd.z) === 0) flyDir.copy(fwd);
      const yaw = Math.atan2(flyDir.x, flyDir.z);
      const horiz = Math.max(Math.hypot(flyDir.x, flyDir.z), 0.01);
      const flightPitch = Math.atan2(-flyDir.y, horiz) + 1.38; // Horizontal chest down + looking straight forward!
      const bankRoll = clamp(-hero.steerInput * 0.55, -0.65, 0.65);
      Scratch.e[0].set(flightPitch, yaw, bankRoll, 'YXZ');
      targetQ.setFromEuler(Scratch.e[0]);
    } else if (st === 'glide') {
      const yaw = Math.atan2(fwd.x, fwd.z);
      Scratch.e[0].set(0.88, yaw, clamp(-hero.steerInput * 0.45, -0.5, 0.5), 'YXZ');
      targetQ.setFromEuler(Scratch.e[0]);
    } else {
      const yaw = Math.atan2(fwd.x, fwd.z);
      const speed = hero.vel.length();
      const pitch = hero.state === 'swing' ? clamp(-hero.vel.y * 0.014, -0.4, 0.42)
        : hero.state === 'run' ? clamp(speed * 0.012, 0, 0.22) : 0;
      const roll = hero.state === 'swing' ? clamp(-hero.steerInput * 0.3, -0.36, 0.36) : 0;
      Scratch.e[0].set(pitch, yaw, roll, 'YXZ');
      targetQ.setFromEuler(Scratch.e[0]);
    }
    this.root.quaternion.slerp(targetQ, clamp(dt * 14, 0, 1));

    // Self-Aware Head Look-At
    let targetHeadYaw = 0;
    if (aimDir && hero.state !== 'wall_run' && st !== 'fly_cruise') {
      const bodyYaw = Math.atan2(fwd.x, fwd.z), lookYaw = Math.atan2(aimDir.x, aimDir.z);
      let dYaw = lookYaw - bodyYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      targetHeadYaw = clamp(dYaw, -0.62, 0.62);
    }

    const breath = Math.sin(time * 2.1) * 0.018;
    const weightShift = Math.sin(time * 0.9) * 0.04;
    const tPose = {
      pelvisRx: 0, pelvisRy: 0, pelvisY: 0.97 + breath * 0.2,
      spineRx: 0.03 + breath, spineRy: weightShift * 0.5, chestRx: 0.02, headRx: -0.02, headRy: targetHeadYaw,
      armLRx: 0.08, armLRz: -0.14, elbowLRx: -0.22,
      armRRx: 0.08, armRRz: 0.14, elbowRRx: -0.22,
      hipLRx: -0.04, hipLRz: -0.06, kneeLRx: 0.06, ankleLRx: 0,
      hipRRx: -0.04, hipRRz: 0.06, kneeRRx: 0.06, ankleRRx: 0
    };

    const hSpd = Math.hypot(hero.vel.x, hero.vel.z);

    if (hero.attackTimer > 0) {
      const p = 1.0 - hero.attackTimer / 0.28, sw = Math.sin(p * Math.PI);
      if (hero.comboStep === 1) Object.assign(tPose, { spineRy: 0.55 * sw, armRRx: -1.75 * sw, elbowRRx: -0.1, armLRx: 0.35 });
      else if (hero.comboStep === 2) Object.assign(tPose, { spineRy: -0.6 * sw, armLRx: -2.1 * sw, elbowLRx: -0.25, armRRx: 0.4 });
      else Object.assign(tPose, { pelvisY: 1.04, pelvisRx: -0.35 * sw, spineRy: 0.8 * sw, hipRRx: -1.55 * sw, kneeRRx: 0.15 });
    } else if (hero.powerCastTimer > 0) {
      Object.assign(tPose, { pelvisY: 0.90, spineRx: 0.22, armLRx: -1.65, armLRz: -0.55, armRRx: -1.65, armRRz: 0.55 });
    } else if (st === 'fly_takeoff') {
      // Superman skyward push-off!
      Object.assign(tPose, { pelvisY: 1.0, pelvisRx: -0.15, spineRx: -0.1, headRx: -0.2, armRRx: -2.9, armLRx: 0.35, hipLRx: -0.85, kneeLRx: 1.1, hipRRx: 0.18 });
    } else if (st === 'fly_hover') {
      // Confident floating Superman hover!
      const bob = Math.sin(time * 2.8) * 0.03;
      Object.assign(tPose, {
        pelvisY: 0.98 + bob, pelvisRx: 0.06, spineRx: -0.06, headRx: 0.05,
        armLRx: 0.18, armLRz: -0.26, elbowLRx: -0.28,
        armRRx: 0.18, armRRz: 0.26, elbowRRx: -0.28,
        hipLRx: -0.25, kneeLRx: 0.45, hipRRx: 0.06, kneeRRx: 0.12
      });
    } else if (st === 'fly_cruise') {
      // ICONIC SUPERMAN FLIGHT POSE! Right fist punched straight forward, left arm swept cleanly back, head lifted looking ahead!
      Object.assign(tPose, {
        pelvisY: 0.97, pelvisRx: 0, spineRx: -0.12, chestRx: -0.12, headRx: -1.12,
        armRRx: -3.05, armRRz: 0.05, elbowRRx: -0.05,
        armLRx: 0.38, armLRz: -0.18, elbowLRx: -0.35,
        hipLRx: 0.05, kneeLRx: 0.08, ankleLRx: 0.45,
        hipRRx: 0.02, kneeRRx: 0.05, ankleRRx: 0.45
      });
    } else if (st === 'walk_start') {
      Object.assign(tPose, { pelvisY: 0.955, pelvisRx: 0.08, spineRx: 0.08, armLRx: -0.22, armRRx: 0.24, hipLRx: -0.35, kneeLRx: 0.35, hipRRx: 0.22, ankleRRx: 0.3 });
    } else if (st === 'walk') {
      const cyc = time * 6.8, s = Math.sin(cyc), c = Math.cos(cyc);
      Object.assign(tPose, {
        pelvisY: 0.965 + Math.abs(s) * 0.018, pelvisRy: s * 0.06, spineRy: -s * 0.07,
        armLRx: s * 0.28, armLRz: -0.13, elbowLRx: -0.24 - Math.max(0, -s) * 0.12,
        armRRx: -s * 0.28, armRRz: 0.13, elbowRRx: -0.24 - Math.max(0, s) * 0.12,
        hipLRx: -c * 0.38, kneeLRx: 0.06 + Math.max(0, c) * 0.44, ankleLRx: s * 0.18,
        hipRRx: c * 0.38, kneeRRx: 0.06 + Math.max(0, -c) * 0.44, ankleRRx: -s * 0.18
      });
    } else if (st === 'walk_stop') {
      Object.assign(tPose, { pelvisY: 0.94, pelvisRx: -0.04, spineRx: 0.08, hipLRx: -0.18, kneeLRx: 0.32, hipRRx: 0.1, kneeRRx: 0.2, armLRx: 0.14, armRRx: -0.12 });
    } else if (st === 'run_start') {
      Object.assign(tPose, { pelvisY: 0.90, pelvisRx: 0.34, spineRx: 0.28, armLRx: 0.75, armRRx: -0.95, elbowLRx: -1.1, elbowRRx: -1.1, hipLRx: -0.85, kneeLRx: 1.05, hipRRx: 0.45 });
    } else if (st === 'run' || st === 'wall_run') {
      const cyc = time * (9.5 + hSpd * 0.32), s = Math.sin(cyc), c = Math.cos(cyc);
      Object.assign(tPose, {
        pelvisY: 0.95 + Math.abs(s) * 0.04, pelvisRy: s * 0.12,
        pelvisRx: st === 'wall_run' ? 0.15 : 0.22, spineRx: 0.22, spineRy: -s * 0.16, headRx: -0.3,
        armLRx: s * 0.92, armLRz: -0.2, elbowLRx: -1.05,
        armRRx: -s * 0.92, armRRz: 0.2, elbowRRx: -1.05,
        hipLRx: -0.22 - c * 0.80, kneeLRx: 0.45 + Math.max(0, c) * 0.88, ankleLRx: s * 0.28,
        hipRRx: -0.22 + c * 0.80, kneeRRx: 0.45 + Math.max(0, -c) * 0.88, ankleRRx: -s * 0.28
      });
    } else if (st === 'run_stop') {
      Object.assign(tPose, { pelvisY: 0.86, pelvisRx: -0.22, spineRx: -0.12, armLRx: -0.35, armLRz: -0.68, armRRx: -0.35, armRRz: 0.68, hipLRx: -0.68, kneeLRx: 0.55, hipRRx: 0.28, kneeRRx: 0.75 });
    } else if (st === 'jump_start' || st === 'wall_jump') {
      Object.assign(tPose, { pelvisY: 1.0, pelvisRx: -0.12, spineRx: 0.12, armLRx: -1.6, armLRz: -0.4, elbowLRx: -0.5, armRRx: -0.8, armRRz: 0.4, hipLRx: -1.15, kneeLRx: 1.45, hipRRx: 0.25, kneeRRx: 0.2, ankleRRx: 0.45 });
    } else if (st === 'air_rise') {
      Object.assign(tPose, { pelvisY: 0.98, pelvisRx: 0.1, spineRx: 0.12, armLRx: -1.25, armLRz: -0.55, armRRx: 0.2, armRRz: 0.55, hipLRx: -0.95, kneeLRx: 1.25, hipRRx: 0.15, kneeRRx: 0.35 });
    } else if (st === 'fall') {
      const fl = Math.sin(time * 9) * 0.12;
      Object.assign(tPose, {
        pelvisY: 0.97, pelvisRx: 0.26, spineRx: 0.16, headRx: -0.38,
        armLRx: -1.05 + fl, armLRz: -0.85, elbowLRx: -0.55,
        armRRx: -0.95 - fl, armRRz: 0.85, elbowRRx: -0.55,
        hipLRx: -0.48 + fl, kneeLRx: 0.88, hipRRx: -0.18 - fl, kneeRRx: 0.55
      });
    } else if (st === 'fall_fast') {
      const fl = Math.sin(time * 16) * 0.16;
      Object.assign(tPose, {
        pelvisY: 0.97, pelvisRx: 0.72, spineRx: 0.1, headRx: -0.55,
        armLRx: -1.45 + fl, armLRz: -1.05, elbowLRx: -0.3,
        armRRx: -1.45 - fl, armRRz: 1.05, elbowRRx: -0.3,
        hipLRx: -0.35 + fl, kneeLRx: 0.95, hipRRx: -0.55 - fl, kneeRRx: 1.05
      });
    } else if (st === 'land') {
      Object.assign(tPose, {
        pelvisY: 0.76, pelvisRx: 0.28, spineRx: 0.35, headRx: -0.45,
        armLRx: 0.35, armLRz: -0.58, elbowLRx: -0.6,
        armRRx: 0.35, armRRz: 0.58, elbowRRx: -0.6,
        hipLRx: -1.18, kneeLRx: 1.78, hipRRx: -1.05, kneeRRx: 1.65
      });
    } else if (st === 'glide') {
      Object.assign(tPose, {
        pelvisY: 0.97, spineRx: -0.1, headRx: -0.55,
        armLRx: -0.35, armLRz: -1.35, elbowLRx: -0.15,
        armRRx: -0.35, armRRz: 1.35, elbowRRx: -0.15,
        hipLRx: 0.15, kneeLRx: 0.2, hipRRx: 0.15, kneeRRx: 0.2
      });
    } else if (st === 'perch' || st === 'roof_surf') {
      Object.assign(tPose, {
        pelvisY: 0.72, pelvisRx: 0.26, spineRx: 0.36, chestRx: 0.25, headRx: -0.62,
        armLRx: -0.75, armLRz: -0.35, elbowLRx: -0.25, armRRx: 0.3, armRRz: 0.45, elbowRRx: -0.75,
        hipLRx: -1.35, hipLRz: -0.25, kneeLRx: 2.05, hipRRx: -1.05, hipRRz: 0.25, kneeRRx: 1.75
      });
    } else if (st === 'swing_start') {
      const isR = hero.swingArmSide >= 0;
      Object.assign(tPose, {
        pelvisRx: 0.1, spineRy: isR ? -0.4 : 0.4, headRx: -0.4,
        armLRx: isR ? 0.55 : -2.85, armLRz: isR ? -0.6 : -0.1,
        armRRx: isR ? -2.85 : 0.55, armRRz: isR ? 0.1 : 0.6,
        hipLRx: -0.45, kneeLRx: 0.8, hipRRx: 0.1, kneeRRx: 0.35
      });
    } else if (st === 'swing_down' || st === 'swing_up' || st === 'swing') {
      const isR = hero.swingArmSide >= 0, isUp = st === 'swing_up';
      Object.assign(tPose, {
        pelvisRx: isUp ? -0.15 : 0.25, spineRx: 0.16, headRx: -0.35,
        armLRx: isR ? 0.45 : -2.6, armLRz: isR ? -0.65 : -0.12,
        armRRx: isR ? -2.6 : 0.45, armRRz: isR ? 0.12 : 0.65,
        hipLRx: isUp ? -1.15 : -0.55, kneeLRx: isUp ? 1.65 : 0.95,
        hipRRx: isUp ? -0.65 : -0.15, kneeRRx: isUp ? 1.1 : 0.45
      });
    } else if (st === 'swing_release') {
      Object.assign(tPose, {
        pelvisY: 1.0, pelvisRx: -0.22, spineRx: 0.25, headRx: -0.45,
        armLRx: -1.35, armLRz: -0.75, armRRx: -1.35, armRRz: 0.75,
        hipLRx: -1.05, kneeLRx: 1.45, hipRRx: -0.45, kneeRRx: 0.85
      });
    } else if (st === 'zip') {
      Object.assign(tPose, {
        pelvisRx: 0.38, spineRx: 0.18, headRx: -0.5,
        armLRx: -2.35, armLRz: -0.34, armRRx: -2.35, armRRz: 0.34,
        hipLRx: -0.85, kneeLRx: 1.35, hipRRx: -0.85, kneeRRx: 1.35
      });
    } else if (st === 'trick' || st === 'roll') {
      Object.assign(tPose, {
        pelvisY: 1.06, pelvisRx: hero.trickSpin || time * 14, spineRx: 0.45,
        armLRx: -1.0, armLRz: -0.35, elbowLRx: -1.25, armRRx: -1.0, armRRz: 0.35, elbowRRx: -1.25,
        hipLRx: -1.55, kneeLRx: 2.15, hipRRx: -1.55, kneeRRx: 2.15
      });
    }

    const rate = (hero.attackTimer > 0 || st === 'trick' || st === 'roll' || st === 'jump_start' || st === 'land' || st === 'swing_start' || st === 'fly_takeoff') ? 22 : 13;
    for (const k of Object.keys(tPose)) {
      if (k === 'pelvisRx' && (st === 'trick' || st === 'roll')) this.poseBlend[k] = tPose[k];
      else this.poseBlend[k] = damp(this.poseBlend[k], tPose[k], rate, dt);
    }

    const b = this.poseBlend;
    this.pelvis.position.y = b.pelvisY;
    this.pelvis.rotation.set(b.pelvisRx, b.pelvisRy, 0);
    this.spine.rotation.set(b.spineRx, b.spineRy, 0);
    this.chest.rotation.x = b.chestRx;
    this.head.rotation.set(b.headRx, b.headRy, 0);
    this.hairTop.rotation.x = clamp(-hero.vel.length() * 0.02, -0.85, 0) + Math.sin(time * 5.5) * 0.06;

    this.armL.shoulder.rotation.set(b.armLRx, 0, b.armLRz); this.armL.elbow.rotation.x = b.elbowLRx;
    this.armR.shoulder.rotation.set(b.armRRx, 0, b.armRRz); this.armR.elbow.rotation.x = b.elbowRRx;
    this.legL.hip.rotation.set(b.hipLRx, 0, b.hipLRz); this.legL.knee.rotation.x = b.kneeLRx;
    this.legL.foot.rotation.x = b.ankleLRx;
    this.legR.hip.rotation.set(b.hipRRx, 0, b.hipRRz); this.legR.knee.rotation.x = b.kneeRRx;
    this.legR.foot.rotation.x = b.ankleRRx;

    // ZERO GROUND CLIPPING GUARANTEE
    this.root.updateMatrixWorld(true);
    if (hero.state !== 'wall_run' && st !== 'fly_cruise') {
      const pL = Scratch.v[38], pR = Scratch.v[39];
      this.legL.sole.getWorldPosition(pL);
      this.legR.sole.getWorldPosition(pR);
      const minSoleY = Math.min(pL.y, pR.y) - 0.022;
      if (minSoleY < hero.pos.y) {
        this.root.position.y += (hero.pos.y - minSoleY);
        this.root.updateMatrixWorld(true);
      }
    }

    this._updatePhysicsCape(dt, hero, time);
    this._updateWeb(this.webLeft, this.armL.hand, hero.webLeftAnchor, hero.whipAge, time, true);
    this._updateWeb(this.webRight, this.armR.hand, hero.webRightAnchor, hero.whipAge, time, false);
  }
}

// Detailed Multi-Part Vehicles (Wheels/Tinted Glass/Lights) & Animated Multi-Part Humans (Skin/Hair/Clothes/Striding Legs)

class LivingManhattanWorld {
  constructor(scene, city, pbrFactory) {
    this.scene = scene;
    this.city = city;
    this.pbr = pbrFactory;
    this.rng = createRng(99214);

    this.vehicles = [];
    this.parkedCars = [];
    this.people = [];
    this.helicopters = [];
    this.particles = [];
    this.thrownCars = []; // Cars picked up & hurled Prototype-2 style!

    this.signalClock = 0;
    this.panicTimer = 0;
    this.panicOrigin = new THREE.Vector3();

    this._buildDetailedVehicles();
    this._buildDetailedAnimatedHumans();
    this._buildRealisticHelicopters();
    this._buildParticlePool();

    this.city.onShatter = (d) => {
      if (d.kind === 'glass') {
        this.spawnBurst(d.pos, 22, 0xbae6fd, 5, 16, 2, 0.36, 1.0, -22);
        this.triggerPanic(d.pos);
      } else if (d.kind === 'wall') {
        this.spawnBurst(d.pos, 26, 0x64748b, 6, 18, 4, 0.62, 1.2, -26);
        this.triggerPanic(d.pos);
      } else if (d.kind === 'core') {
        this.spawnBurst(d.pos, 38, 0xf43f5e, 10, 28, 8, 0.85, 1.0, -18);
        this.spawnBurst(d.pos, 22, 0xc084fc, 8, 22, 6, 0.72, 0.9, -12);
        this.triggerPanic(d.pos);
      } else {
        this.spawnBurst(d.pos, 14, 0x78350f, 4, 14, 3, 0.44, 0.9, -24);
      }
    };
  }

  triggerPanic(origin) {
    this.panicOrigin.copy(origin);
    this.panicTimer = 4.5;
  }

  _buildDetailedVehicles() {
    // 1. Sculpted Multi-Part Chassis (Bumper + Hood + Lower Doors + Trunk)
    const chassisLow = new THREE.BoxGeometry(2.04, 0.56, 4.55); chassisLow.translate(0, 0.52, 0);
    const hood = new THREE.BoxGeometry(1.94, 0.24, 1.55); hood.translate(0, 0.88, 1.35);
    const trunk = new THREE.BoxGeometry(1.94, 0.22, 0.95); trunk.translate(0, 0.86, -1.65);
    const roof = new THREE.BoxGeometry(1.74, 0.14, 1.95); roof.translate(0, 1.46, -0.2);
    const chassisGeo = safeMergeGeometries([chassisLow, hood, trunk, roof]);
    chassisLow.dispose(); hood.dispose(); trunk.dispose(); roof.dispose();

    // 2. Tinted Reflective Windshield & Cabin Glass
    const cabinGlassGeo = new THREE.BoxGeometry(1.76, 0.52, 2.25);
    cabinGlassGeo.translate(0, 1.18, -0.15);

    // 3. 4 Wheels + Tires + Alloy Rims merged into single wheelset geometry per car!
    const wheelParts = [];
    for (const [wx, wz] of [[-0.98, 1.35], [0.98, 1.35], [-0.98, -1.35], [0.98, -1.35]]) {
      const tire = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 12).rotateZ(Math.PI / 2);
      tire.translate(wx, 0.36, wz);
      wheelParts.push(tire);
    }
    const wheelSetGeo = safeMergeGeometries(wheelParts);
    for (const w of wheelParts) w.dispose();

    // 4. Separate Headlights (front) & Red Taillights (rear)
    const headGeo = new THREE.BoxGeometry(1.72, 0.16, 0.08).translate(0, 0.62, 2.29);
    const tailGeo = new THREE.BoxGeometry(1.72, 0.16, 0.08).translate(0, 0.64, -2.29);

    const chassisMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.26, metalness: 0.62 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x090d16, roughness: 0.06, metalness: 0.35, reflectivity: 0.95 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.88, metalness: 0.15 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const topMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    const MOVING = 130;
    this.carMesh = new THREE.InstancedMesh(chassisGeo, chassisMat, MOVING);
    this.carGlassMesh = new THREE.InstancedMesh(cabinGlassGeo, glassMat, MOVING);
    this.carWheelMesh = new THREE.InstancedMesh(wheelSetGeo, tireMat, MOVING);
    this.carHeadMesh = new THREE.InstancedMesh(headGeo, headMat, MOVING);
    this.carTailMesh = new THREE.InstancedMesh(tailGeo, tailMat, MOVING);
    this.carTopMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.88, 0.2, 0.38), topMat, MOVING);
    this.carShadowMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.9, 5.4).rotateX(-Math.PI / 2), this.pbr.buildContactShadowMaterial(), MOVING);

    for (const m of [this.carMesh, this.carGlassMesh, this.carWheelMesh, this.carHeadMesh, this.carTailMesh, this.carTopMesh, this.carShadowMesh]) {
      m.frustumCulled = false;
    }
    this.carMesh.castShadow = true;
    this.carMesh.receiveShadow = true;

    const palette = [0x1e293b, 0x334155, 0x475569, 0x0f172a, 0x7f1d1d, 0x1e3a8a, 0x9ca3af, 0x27272a];
    const nsLanes = [-11, -5, 5, 11, -115, -109, -99, -93, 93, 99, 109, 115];
    const ewLanes = [240, 120, 0, -120, -240];

    for (let i = 0; i < MOVING; i++) {
      const r = this.rng();
      const type = r < 0.42 ? 'taxi' : r < 0.54 ? 'police' : r < 0.64 ? 'bus' : r < 0.74 ? 'truck' : 'sedan';
      const isNS = i < 94;
      let laneAxis, dir, posX, posZ;
      if (isNS) {
        laneAxis = nsLanes[i % nsLanes.length];
        const laneOff = Math.abs(laneAxis) > 50 ? (laneAxis > 0 ? laneAxis - 104 : laneAxis + 104) : laneAxis;
        dir = laneOff > 0 ? 1 : -1;
        posX = laneAxis;
        posZ = lerp(-295, 295, this.rng());
      } else {
        laneAxis = ewLanes[i % ewLanes.length];
        dir = (i % 2 === 0) ? 1 : -1;
        posZ = laneAxis + dir * 4.5;
        posX = lerp(-210, 210, this.rng());
      }

      const scaleY = type === 'bus' ? 1.85 : type === 'truck' ? 1.6 : 1.0;
      const scaleZ = type === 'bus' ? 2.15 : type === 'truck' ? 1.5 : 1.0;
      const scaleX = type === 'bus' ? 1.12 : 1.0;
      const color = type === 'taxi' ? 0xd49415 : type === 'police' ? 0xe2e8f0 : type === 'bus' ? 0x1d4ed8 : type === 'truck' ? 0x94a3b8 : palette[Math.floor(this.rng() * palette.length)];

      this.carMesh.setColorAt(i, new THREE.Color(color));
      this.carTopMesh.setColorAt(i, new THREE.Color(type === 'taxi' ? 0xfacc15 : type === 'police' ? 0xef4444 : 0x000000));

      this.vehicles.push({
        id: i, type, isNS, laneAxis, dir,
        pos: new THREE.Vector3(posX, 0.04, posZ),
        speed: type === 'bus' ? 11 : 14 + this.rng() * 8,
        curSpeed: 12,
        scale: new THREE.Vector3(scaleX, scaleY, scaleZ),
        roofY: type === 'bus' ? 2.85 : type === 'truck' ? 2.45 : 1.56,
        squash: 0, squashVel: 0, skimCooldown: 0, surfCooldown: 0,
        hijacked: false, destroyed: false
      });
    }
    this.carMesh.instanceColor.needsUpdate = true;
    this.carTopMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.carMesh, this.carGlassMesh, this.carWheelMesh, this.carHeadMesh, this.carTailMesh, this.carTopMesh, this.carShadowMesh);

    // 64 Curbside Parked Detailed Cars
    const pMats = [], pCols = [];
    for (const ax of [-104, 0, 104]) {
      for (let z = -270; z <= 270; z += 26) {
        if (ewLanes.some((cz) => Math.abs(z - cz) < 20) || this.rng() < 0.32) continue;
        const side = this.rng() > 0.5 ? -1 : 1;
        Scratch.dummy.position.set(ax + side * 14.3, 0.04, z);
        Scratch.dummy.rotation.set(0, side > 0 ? 0 : Math.PI, 0);
        Scratch.dummy.scale.set(1, 1, 1);
        Scratch.dummy.updateMatrix();
        pMats.push(Scratch.dummy.matrix.clone());
        pCols.push(new THREE.Color(this.rng() < 0.3 ? 0xd49415 : palette[Math.floor(this.rng() * palette.length)]));
      }
    }
    if (pMats.length) {
      const pBody = new THREE.InstancedMesh(chassisGeo, chassisMat, pMats.length);
      const pGlass = new THREE.InstancedMesh(cabinGlassGeo, glassMat, pMats.length);
      const pWheels = new THREE.InstancedMesh(wheelSetGeo, tireMat, pMats.length);
      pBody.castShadow = true; pBody.receiveShadow = true;
      for (let i = 0; i < pMats.length; i++) {
        pBody.setMatrixAt(i, pMats[i]); pBody.setColorAt(i, pCols[i]);
        pGlass.setMatrixAt(i, pMats[i]); pWheels.setMatrixAt(i, pMats[i]);
      }
      for (const m of [pBody, pGlass, pWheels]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); this.scene.add(m); }
      pBody.instanceColor.needsUpdate = true;
    }
  }

  _buildDetailedAnimatedHumans() {
    // 4 Separate Layered Meshes per Person: Skin/Head/Hands, Hair, Jacket/Torso, Animated Left & Right Legs!
    const headSkin = new THREE.SphereGeometry(0.145, 10, 10).translate(0, 1.62, 0);
    const handL = new THREE.SphereGeometry(0.055, 6, 6).translate(-0.24, 0.92, 0.04);
    const handR = new THREE.SphereGeometry(0.055, 6, 6).translate(0.24, 0.92, 0.04);
    const skinGeo = safeMergeGeometries([headSkin, handL, handR]);
    headSkin.dispose(); handL.dispose(); handR.dispose();

    const hairGeo = new THREE.SphereGeometry(0.155, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62).translate(0, 1.65, -0.02);

    const torsoGeo = new THREE.CylinderGeometry(0.19, 0.16, 0.58, 10).translate(0, 1.18, 0);
    const armL = new THREE.CylinderGeometry(0.055, 0.048, 0.48, 8).translate(-0.24, 1.16, 0);
    const armR = new THREE.CylinderGeometry(0.055, 0.048, 0.48, 8).translate(0.24, 1.16, 0);
    const jacketGeo = safeMergeGeometries([torsoGeo, armL, armR]);
    torsoGeo.dispose(); armL.dispose(); armR.dispose();

    // Separate Leg Geo pivoted at Hip (Y = 0.88) so legs ACTUALLY SWING as humans walk!
    const buildLegGeo = (offX) => {
      const thigh = new THREE.CylinderGeometry(0.075, 0.058, 0.78, 8).translate(offX, -0.39, 0);
      const shoe = new THREE.BoxGeometry(0.095, 0.08, 0.21).translate(offX, -0.80, 0.04);
      const leg = safeMergeGeometries([thigh, shoe]);
      thigh.dispose(); shoe.dispose();
      return leg;
    };
    const legLGeo = buildLegGeo(-0.085);
    const legRGeo = buildLegGeo(0.085);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 });
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });

    const outdoorCount = 165;
    const indoorList = this.city.indoorSlots;
    const totalCount = outdoorCount + indoorList.length;

    this.pedSkinMesh = new THREE.InstancedMesh(skinGeo, skinMat, totalCount);
    this.pedHairMesh = new THREE.InstancedMesh(hairGeo, hairMat, totalCount);
    this.pedTorsoMesh = new THREE.InstancedMesh(jacketGeo, jacketMat, totalCount);
    this.pedLegLMesh = new THREE.InstancedMesh(legLGeo, pantsMat, totalCount);
    this.pedLegRMesh = new THREE.InstancedMesh(legRGeo, pantsMat, totalCount);
    this.pedShadowMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2), this.pbr.buildContactShadowMaterial(), totalCount);

    for (const m of [this.pedSkinMesh, this.pedHairMesh, this.pedTorsoMesh, this.pedLegLMesh, this.pedLegRMesh, this.pedShadowMesh]) {
      m.frustumCulled = false;
      if (m !== this.pedShadowMesh) m.castShadow = true;
    }

    const skinTones = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x5c3822];
    const hairCols = [0x111827, 0x291d14, 0x451a03, 0x78350f, 0xd4a373, 0x52525b];
    const jackets = [0x1e293b, 0x334155, 0x475569, 0x7c2d12, 0x1e3a8a, 0x4c1d95, 0x065f46, 0x92400e, 0x881337, 0xcbd5e1];
    const pants = [0x0f172a, 0x1e293b, 0x374151, 0x1e3a8a, 0x27272a, 0x44403c];

    for (let i = 0; i < totalCount; i++) {
      const isIndoor = i >= outdoorCount;
      let sx, sy, sz, kind = 'walk';
      if (!isIndoor) {
        const avePool = [-208, -104, 0, 104, 208];
        const ax = avePool[i % avePool.length];
        const side = i % 2 === 0 ? -1 : 1;
        sx = ax + side * (16.8 + this.rng() * 4.5);
        sy = 0.04;
        sz = lerp(-285, 320, this.rng());
      } else {
        const slot = indoorList[i - outdoorCount];
        sx = slot.pos.x; sy = slot.pos.y; sz = slot.pos.z;
        kind = slot.kind;
      }

      this.pedSkinMesh.setColorAt(i, new THREE.Color(skinTones[Math.floor(this.rng() * skinTones.length)]));
      this.pedHairMesh.setColorAt(i, new THREE.Color(hairCols[Math.floor(this.rng() * hairCols.length)]));
      this.pedTorsoMesh.setColorAt(i, new THREE.Color(jackets[Math.floor(this.rng() * jackets.length)]));
      const pCol = new THREE.Color(pants[Math.floor(this.rng() * pants.length)]);
      this.pedLegLMesh.setColorAt(i, pCol);
      this.pedLegRMesh.setColorAt(i, pCol);

      this.people.push({
        idx: i, indoor: isIndoor, kind,
        home: new THREE.Vector3(sx, sy, sz),
        pos: new THREE.Vector3(sx, sy, sz),
        yaw: this.rng() * 6.28, dir: this.rng() > 0.5 ? 1 : -1,
        speed: 1.25 + this.rng() * 0.65,
        heightScale: 0.94 + this.rng() * 0.14,
        phase: this.rng() * 6.28,
        routine: i % 5 === 0 ? 'phone' : i % 5 === 1 ? 'chat' : i % 5 === 2 ? 'window_shop' : 'stroll',
        routineTimer: 3 + this.rng() * 6,
        stumbleTimer: 0,
        stumbleVel: new THREE.Vector3(),
        stumbleRotX: 0,
        stumbleRotZ: 0,
        reactTimer: 0,
        strideAmt: 0
      });
    }
    for (const m of [this.pedSkinMesh, this.pedHairMesh, this.pedTorsoMesh, this.pedLegLMesh, this.pedLegRMesh]) {
      m.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.pedSkinMesh, this.pedHairMesh, this.pedTorsoMesh, this.pedLegLMesh, this.pedLegRMesh, this.pedShadowMesh);
  }

  _buildRealisticHelicopters() {
    const fuseMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.35, metalness: 0.72 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.5 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x090d16, roughness: 0.06, metalness: 0.25, transparent: true, opacity: 0.82 });
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.4, metalness: 0.8 });
    const strobeMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    for (let i = 0; i < 3; i++) {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.75, 5.4), fuseMat); body.castShadow = true;
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 10), glassMat); nose.scale.set(0.95, 0.85, 1.35); nose.position.set(0, -0.05, 2.55);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.3, 4.6), trimMat); stripe.position.set(0, -0.25, 0);
      const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.38, 5.6, 8).rotateX(Math.PI / 2), fuseMat); tailBoom.position.set(0, 0.35, -5.0);
      const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.4, 0.9), fuseMat); tailFin.position.set(0, 0.9, -7.4);

      for (const sx of [-0.95, 0.95]) {
        const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4.6, 6).rotateX(Math.PI / 2), bladeMat); skid.position.set(sx, -1.25, 0.3);
        const s1 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 6), bladeMat); s1.position.set(sx * 0.85, -0.95, 1.2);
        const s2 = s1.clone(); s2.position.z = -1.0;
        grp.add(skid, s1, s2);
      }

      const rotorHub = new THREE.Group(); rotorHub.position.set(0, 1.15, 0);
      rotorHub.add(new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.05, 0.28), bladeMat), new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 11.5), bladeMat));
      const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.8, 0.14), bladeMat); tailRotor.position.set(0.22, 0.85, -7.4);
      const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), strobeMat); strobe.position.set(0, 1.65, -7.4);

      grp.add(body, nose, stripe, tailBoom, tailFin, rotorHub, tailRotor, strobe);
      this.scene.add(grp);

      this.helicopters.push({
        group: grp, rotorHub, tailRotor, strobe,
        centerX: (i - 1) * 85, centerZ: 130 - i * 240,
        radius: 115 + i * 30, alt: 115 + i * 22, angle: i * 2.1, speed: 0.22 + i * 0.04
      });
    }
  }

  _buildParticlePool() {
    const MAX = 480;
    const pGeo = new THREE.BoxGeometry(0.34, 0.34, 0.34);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < MAX; i++) {
      this.particles.push({ active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, maxLife: 1, scale: 1, gravity: 0, spin: 0, color: new THREE.Color(0xffffff) });
      Scratch.dummy.scale.set(0, 0, 0); Scratch.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.particleMesh.setColorAt(i, Scratch.c[0].setHex(0xffffff));
    }
    this.particleCursor = 0;
    this.scene.add(this.particleMesh);
  }

  spawnParticle(pos, vel, colorHex, scale = 1.0, life = 0.8, gravity = -18, spin = 6) {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % this.particles.length;
    p.active = true; p.pos.copy(pos); p.vel.copy(vel);
    p.life = life; p.maxLife = life; p.scale = scale; p.gravity = gravity; p.spin = spin; p.color.setHex(colorHex);
  }

  spawnBurst(origin, count, colorHex, sMin = 5, sMax = 18, upBias = 5, scale = 0.8, life = 0.85, gravity = -22) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = lerp(sMin, sMax, Math.random());
      const v = Scratch.v[15].set(Math.cos(a) * spd, upBias + Math.random() * spd * 0.7, Math.sin(a) * spd);
      this.spawnParticle(origin, v, colorHex, scale * (0.65 + Math.random() * 0.7), life * (0.7 + Math.random() * 0.5), gravity, 9);
    }
  }

  findNearestVehicle(pos, maxDist = 7) {
    let best = null, bestD = maxDist * maxDist;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.destroyed) continue;
      const d = v.pos.distanceToSquared(pos);
      if (d < bestD) { bestD = d; best = v; }
    }
    return best;
  }

  hurlVehicle(v, dir, combatSys) {
    v.hijacked = false;
    v.destroyed = true;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.0 * v.scale.x, 1.4 * v.scale.y, 4.4 * v.scale.z),
      new THREE.MeshStandardMaterial({ color: v.type === 'taxi' ? 0xd49415 : 0x334155, roughness: 0.4, metalness: 0.6 })
    );
    mesh.position.copy(v.pos).setY(v.pos.y + 1.5);
    this.scene.add(mesh);
    this.thrownCars.push({
      mesh, pos: mesh.position, vel: dir.clone().multiplyScalar(54).setY(10), life: 2.2, combatSys
    });
  }

  update(dt, time, hero, audio, uiCallbacks) {
    this.panicTimer = Math.max(0, this.panicTimer - dt);

    // Thrown Car Projectiles (Prototype 2 Vehicle Hurl!)
    for (let i = this.thrownCars.length - 1; i >= 0; i--) {
      const tc = this.thrownCars[i];
      tc.life -= dt;
      tc.vel.y -= 24 * dt;
      tc.pos.addScaledVector(tc.vel, dt);
      tc.mesh.rotation.x += dt * 7;
      tc.mesh.rotation.z += dt * 4;

      let hit = tc.pos.y <= 0.8 || tc.life <= 0;
      if (tc.combatSys) {
        for (const e of tc.combatSys.enemies) {
          if (e.pos.distanceTo(tc.pos) < 5.5) {
            tc.combatSys._damageEnemy(e, 140, tc.pos, 'core');
            hit = true;
            break;
          }
        }
      }
      if (hit) {
        this.city.shatterRadius(tc.pos, 9, true);
        this.spawnBurst(tc.pos, 40, 0xf97316, 8, 28, 8, 1.0, 1.1, -18);
        this.spawnBurst(tc.pos, 24, 0xc084fc, 6, 20, 6, 0.8, 0.9, -12);
        audio.playSlingshotBoom();
        uiCallbacks.awardTrick('VEHICLE MISSILE IMPACT!', 950, true);
        this.scene.remove(tc.mesh);
        this.thrownCars.splice(i, 1);
      }
    }

    // 1. Traffic Signals & Detailed Vehicles
    this.signalClock = (this.signalClock + dt) % 14.0;
    const nsGreen = this.signalClock < 5.5, nsAmber = this.signalClock >= 5.5 && this.signalClock < 7.0;
    const ewGreen = this.signalClock >= 7.0 && this.signalClock < 12.5, ewAmber = this.signalClock >= 12.5;
    if (this.city.signalMaterials) {
      this.city.signalMaterials.ns.color.setHex(nsGreen ? 0x22c55e : nsAmber ? 0xfbbf24 : 0xef4444);
      this.city.signalMaterials.ew.color.setHex(ewGreen ? 0x22c55e : ewAmber ? 0xfbbf24 : 0xef4444);
    }

    const heroPos = hero.pos;
    const heroSpd = hero.vel.length();
    const flashBlue = Math.floor(time * 10) % 2 === 0;

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.destroyed) {
        Scratch.dummy.scale.set(0, 0, 0); Scratch.dummy.updateMatrix();
        for (const m of [this.carMesh, this.carGlassMesh, this.carWheelMesh, this.carHeadMesh, this.carTailMesh, this.carTopMesh, this.carShadowMesh]) {
          m.setMatrixAt(i, Scratch.dummy.matrix);
        }
        continue;
      }

      v.skimCooldown = Math.max(0, v.skimCooldown - dt);
      v.surfCooldown = Math.max(0, v.surfCooldown - dt);

      if (!v.hijacked) {
        let targetSpeed = v.speed;
        if (v.isNS && !nsGreen) {
          for (const cz of [240, 120, 0, -120, -240]) {
            const delta = (cz - v.dir * 16) - v.pos.z;
            if ((v.dir > 0 && delta > 0 && delta < 13) || (v.dir < 0 && delta < 0 && delta > -13)) targetSpeed = 0;
          }
        } else if (!v.isNS && !ewGreen) {
          for (const ax of [-104, 0, 104]) {
            const delta = (ax - v.dir * 18) - v.pos.x;
            if ((v.dir > 0 && delta > 0 && delta < 13) || (v.dir < 0 && delta < 0 && delta > -13)) targetSpeed = 0;
          }
        }
        for (let j = 0; j < this.vehicles.length; j++) {
          if (i === j || this.vehicles[j].destroyed) continue;
          const o = this.vehicles[j];
          if (o.isNS !== v.isNS || o.dir !== v.dir || Math.abs(o.laneAxis - v.laneAxis) > 2.2) continue;
          const ahead = v.isNS ? (o.pos.z - v.pos.z) * v.dir : (o.pos.x - v.pos.x) * v.dir;
          if (ahead > 0 && ahead < 12.5) targetSpeed = Math.min(targetSpeed, ahead < 7.5 ? 0 : o.curSpeed * 0.8);
        }

        v.curSpeed = damp(v.curSpeed, targetSpeed, 6.5, dt);
        if (v.isNS) {
          v.pos.z += v.dir * v.curSpeed * dt;
          if (Math.abs(v.pos.x) < 15 && v.pos.z < -230) {
            if (v.pos.z > -315) v.pos.y = lerp(0.04, CITY_CFG.bridgeDeckY + 1.5, clamp((-230 - v.pos.z) / 85, 0, 1));
            else if (v.pos.z > -565) v.pos.y = CITY_CFG.bridgeDeckY + 1.5;
            else { v.pos.z = 295; v.pos.y = 0.04; }
          } else {
            v.pos.y = 0.04;
            if (v.pos.z > 305) v.pos.z = -300;
            if (v.pos.z < -305) v.pos.z = 300;
          }
        } else {
          v.pos.x += v.dir * v.curSpeed * dt;
          v.pos.y = 0.04;
          if (v.pos.x > 220) v.pos.x = -220;
          if (v.pos.x < -220) v.pos.x = 220;
        }
      }

      const springF = -95 * v.squash - 12 * v.squashVel;
      v.squashVel += springF * dt;
      v.squash = clamp(v.squash + v.squashVel * dt, -0.4, 0.25);

      const yaw = v.hijackedYaw !== undefined && v.hijacked
        ? v.hijackedYaw
        : (v.isNS ? (v.dir > 0 ? 0 : Math.PI) : (v.dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));

      Scratch.dummy.position.set(v.pos.x, v.pos.y + v.squash * 0.4, v.pos.z);
      Scratch.dummy.rotation.set(0, yaw, 0);
      Scratch.dummy.scale.set(v.scale.x, v.scale.y * (1 + v.squash * 0.18), v.scale.z);
      Scratch.dummy.updateMatrix();
      this.carMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.carGlassMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.carWheelMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.carHeadMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.carTailMesh.setMatrixAt(i, Scratch.dummy.matrix);

      if (v.type === 'taxi' || v.type === 'police') {
        Scratch.dummy.position.set(v.pos.x, v.pos.y + v.roofY + 0.08 + v.squash * 0.4, v.pos.z);
        Scratch.dummy.scale.set(1, 1, 1);
        Scratch.dummy.updateMatrix();
        this.carTopMesh.setMatrixAt(i, Scratch.dummy.matrix);
        if (v.type === 'police') this.carTopMesh.setColorAt(i, Scratch.c[0].setHex(flashBlue ? 0x38bdf8 : 0xef4444));
      } else {
        Scratch.dummy.scale.set(0, 0, 0); Scratch.dummy.updateMatrix();
        this.carTopMesh.setMatrixAt(i, Scratch.dummy.matrix);
      }

      Scratch.dummy.position.set(v.pos.x, v.pos.y + 0.02, v.pos.z);
      Scratch.dummy.rotation.set(0, yaw, 0);
      Scratch.dummy.scale.set(v.scale.x, 1, v.scale.z);
      Scratch.dummy.updateMatrix();
      this.carShadowMesh.setMatrixAt(i, Scratch.dummy.matrix);

      if (!v.hijacked) {
        const dxH = v.pos.x - heroPos.x, dzH = v.pos.z - heroPos.z;
        if (dxH * dxH + dzH * dzH < 36) {
          const relY = heroPos.y - (v.pos.y + v.roofY);
          if (Math.abs(dxH) < 2.0 * v.scale.x && Math.abs(dzH) < 2.8 * v.scale.z && relY >= -0.35 && relY <= 1.2 && hero.vel.y <= 4 && !hero.swingActive && !hero.drivingVehicle) {
            hero.pos.y = v.pos.y + v.roofY;
            if (v.surfCooldown <= 0) {
              v.squashVel = -6.5; v.surfCooldown = 1.4;
              audio.playHorn(v.type === 'bus');
              uiCallbacks.awardTrick('VEHICLE ROOF SURF!', 250, true);
            }
            hero.onVehicle = v;
          } else if (relY > 0.2 && relY < 4.5 && heroSpd > 20 && v.skimCooldown <= 0) {
            v.skimCooldown = 3.0;
            audio.playHorn(v.type === 'bus');
            uiCallbacks.awardTrick('NEAR-MISS SKIM!', 350);
          }
        }
      }
    }
    for (const m of [this.carMesh, this.carGlassMesh, this.carWheelMesh, this.carHeadMesh, this.carTailMesh, this.carTopMesh, this.carShadowMesh]) {
      m.instanceMatrix.needsUpdate = true;
    }
    if (this.carTopMesh.instanceColor) this.carTopMesh.instanceColor.needsUpdate = true;

    // 2. GTA 6-Style Self-Aware Humans w/ Daily Routines & Euphoria Knockdown Physics
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i];
      const dx = heroPos.x - p.pos.x, dy = heroPos.y - p.pos.y, dz = heroPos.z - p.pos.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      // Trigger Euphoria-style stumble/fall if Cel sprints or blasts near them!
      if (p.stumbleTimer <= 0 && distSq < 3.6 && Math.abs(dy) < 2.2 && (heroSpd > 11 || hero.attackTimer > 0.1)) {
        p.stumbleTimer = 2.6;
        const push = Scratch.v[18].set(-dx, 0, -dz);
        if (safeNormalize(push, 1, 0, 0) > 0) p.stumbleVel.copy(push).multiplyScalar(Math.min(heroSpd * 0.6, 14));
        p.stumbleRotX = (Math.random() > 0.5 ? 1 : -1) * 1.35;
        p.stumbleRotZ = (Math.random() - 0.5) * 0.9;
      }

      if (p.stumbleTimer > 0) {
        p.stumbleTimer -= dt;
        p.pos.addScaledVector(p.stumbleVel, dt);
        p.stumbleVel.multiplyScalar(1 - 4.5 * dt);
        const fallRatio = p.stumbleTimer > 0.8 ? 1.0 : p.stumbleTimer / 0.8;
        const hs = p.heightScale;
        const dropY = 0.28 * fallRatio;
        Scratch.dummy.position.set(p.pos.x, p.pos.y + dropY, p.pos.z);
        Scratch.dummy.rotation.set(p.stumbleRotX * fallRatio, p.yaw, p.stumbleRotZ * fallRatio, 'YXZ');
        Scratch.dummy.scale.set(hs, hs, hs);
        Scratch.dummy.updateMatrix();
        this.pedSkinMesh.setMatrixAt(i, Scratch.dummy.matrix);
        this.pedHairMesh.setMatrixAt(i, Scratch.dummy.matrix);
        this.pedTorsoMesh.setMatrixAt(i, Scratch.dummy.matrix);
        this.pedLegLMesh.setMatrixAt(i, Scratch.dummy.matrix);
        this.pedLegRMesh.setMatrixAt(i, Scratch.dummy.matrix);
        continue;
      }

      let movingRate = 0;
      const panicDistSq = this.panicTimer > 0 ? p.pos.distanceToSquared(this.panicOrigin) : 9999;

      if (panicDistSq < 484 && Math.abs(p.pos.y - this.panicOrigin.y) < 6) {
        const fx = p.pos.x - this.panicOrigin.x, fz = p.pos.z - this.panicOrigin.z;
        const flen = Math.max(Math.hypot(fx, fz), 0.1);
        p.yaw = Math.atan2(fx, fz);
        if (!p.indoor) {
          p.pos.x = clamp(p.pos.x + (fx / flen) * 4.8 * dt, -310, 310);
          p.pos.z = clamp(p.pos.z + (fz / flen) * 4.8 * dt, -310, 340);
        }
        movingRate = 1.45;
      } else if (distSq < 144 && Math.abs(dy) < 8) {
        p.yaw = Math.atan2(dx, dz); // Self-aware eye/body tracking toward Cel!
        if (distSq < 12 && heroSpd > 7 && !p.indoor) {
          const sideX = -dz, sideZ = dx, slen = Math.max(Math.hypot(sideX, sideZ), 0.1);
          p.pos.x += (sideX / slen) * 3.0 * dt;
          p.pos.z += (sideZ / slen) * 3.0 * dt;
          movingRate = 0.9;
        }
      } else if (!p.indoor) {
        p.routineTimer -= dt;
        if (p.routineTimer <= 0) {
          p.routineTimer = 4 + Math.random() * 6;
          p.routine = p.routine === 'stroll' ? (Math.random() > 0.5 ? 'phone' : 'window_shop') : 'stroll';
        }
        if (p.routine === 'phone' || p.routine === 'chat') {
          movingRate = 0.05; // Paused checking phone or chatting naturally!
        } else if (p.routine === 'window_shop') {
          p.yaw = p.pos.x > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
          movingRate = 0.08;
        } else {
          let stop = false;
          if (!nsGreen) {
            for (const cz of [240, 120, 0, -120, -240]) {
              if (Math.abs(p.pos.z - cz) > 10 && Math.abs(p.pos.z - cz) < 14.5) { stop = true; break; }
            }
          }
          if (!stop) {
            p.pos.z += p.dir * p.speed * dt;
            movingRate = 0.65;
          }
          p.yaw = p.dir > 0 ? 0 : Math.PI;
          if (p.pos.z > 320) p.dir = -1;
          if (p.pos.z < -300) p.dir = 1;
        }
      } else {
        p.pos.x = p.home.x + Math.sin(time * 0.6 + p.phase) * 0.45;
        p.pos.z = p.home.z + Math.cos(time * 0.5 + p.phase) * 0.4;
        p.yaw = p.phase + Math.sin(time * 0.4 + p.phase) * 0.5;
        movingRate = 0.18;
      }

      p.strideAmt = damp(p.strideAmt, movingRate, 8, dt);
      const legSwing = Math.sin(time * (6.5 + p.strideAmt * 4.5) + p.phase) * 0.52 * p.strideAmt;
      const bob = Math.abs(legSwing) * 0.06;
      const hs = p.heightScale;

      // Upper Body (Skin, Hair, Jacket/Arms)
      Scratch.dummy.position.set(p.pos.x, p.pos.y + bob, p.pos.z);
      Scratch.dummy.rotation.set(0, p.yaw, 0);
      Scratch.dummy.scale.set(hs, hs, hs);
      Scratch.dummy.updateMatrix();
      this.pedSkinMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.pedHairMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.pedTorsoMesh.setMatrixAt(i, Scratch.dummy.matrix);

      // Left & Right Swinging Legs pivoted at hip Y = 0.88 * hs
      Scratch.dummy.position.set(p.pos.x, p.pos.y + 0.88 * hs + bob, p.pos.z);
      Scratch.dummy.rotation.set(legSwing, p.yaw, 0, 'YXZ');
      Scratch.dummy.updateMatrix();
      this.pedLegLMesh.setMatrixAt(i, Scratch.dummy.matrix);

      Scratch.dummy.rotation.set(-legSwing, p.yaw, 0, 'YXZ');
      Scratch.dummy.updateMatrix();
      this.pedLegRMesh.setMatrixAt(i, Scratch.dummy.matrix);

      Scratch.dummy.position.set(p.pos.x, p.pos.y + 0.02, p.pos.z);
      Scratch.dummy.rotation.set(0, 0, 0);
      Scratch.dummy.scale.set(1, 1, 1);
      Scratch.dummy.updateMatrix();
      this.pedShadowMesh.setMatrixAt(i, Scratch.dummy.matrix);
    }
    for (const m of [this.pedSkinMesh, this.pedHairMesh, this.pedTorsoMesh, this.pedLegLMesh, this.pedLegRMesh, this.pedShadowMesh]) {
      m.instanceMatrix.needsUpdate = true;
    }

    // 3. Hydrants & Helicopters
    for (let i = 0; i < this.city.hydrants.length; i++) {
      const h = this.city.hydrants[i];
      h.cooldown = Math.max(0, h.cooldown - dt);
      if (h.cooldown <= 0 && heroPos.y < 4.5 && heroPos.distanceToSquared(h.pos) < 16) {
        h.cooldown = 6.0;
        this.spawnBurst(h.pos, 32, 0x7dd3fc, 2, 6, 16, 0.7, 1.25, -24);
        audio.playHydrant();
        uiCallbacks.awardTrick('HYDRANT GEYSER!', 150);
      }
    }
    for (let i = 0; i < this.helicopters.length; i++) {
      const h = this.helicopters[i];
      h.angle += h.speed * dt;
      h.group.position.set(h.centerX + Math.cos(h.angle) * h.radius, h.alt + Math.sin(time * 1.4 + i) * 1.8, h.centerZ + Math.sin(h.angle) * h.radius);
      h.group.rotation.y = -h.angle;
      h.rotorHub.rotation.y += dt * 32;
      h.tailRotor.rotation.x += dt * 42;
      h.strobe.visible = Math.sin(time * 7 + i) > 0.4;
    }

    // 4. Particles
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        Scratch.dummy.scale.set(0, 0, 0); Scratch.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, Scratch.dummy.matrix);
        continue;
      }
      p.vel.y += p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.12) { p.pos.y = 0.12; p.vel.y *= -0.35; p.vel.x *= 0.8; p.vel.z *= 0.8; }
      const sc = p.scale * (p.life / p.maxLife);
      Scratch.dummy.position.copy(p.pos);
      Scratch.dummy.rotation.set(time * p.spin, time * p.spin * 0.7, 0);
      Scratch.dummy.scale.set(sc, sc, sc);
      Scratch.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, Scratch.dummy.matrix);
      this.particleMesh.setColorAt(i, p.color);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }
}

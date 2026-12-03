// Hyper-Realistic Renderer, Tight Dynamic Shadows, 1st/3rd Person Camera & Wall-Safe Occlusion

class RendererEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xc49a76, 0.0011);

    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.22, 1900);
    this.camera.position.set(0, 6, 30);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
      preserveDrawingBuffer: false
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = false;

    this._dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    // Subtle grounded IBL via PMREMGenerator (not overly bright!)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.36;
    roomEnv.dispose();
    pmrem.dispose();

    // Physically balanced lighting
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e1b2e, 0.55);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffd2a6, 2.45);
    this.sunLight.position.set(120, 180, 90);
    this.sunLight.castShadow = true;
    const shadowRes = GAME.isMobile ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.028;
    const d = 92; // Tight frustum so Cel, cape, vehicles & interiors cast sharp shadows!
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 480;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0x818cf8, 0.35);
    this.fillLight.position.set(-100, 80, -120);
    this.scene.add(this.fillLight);

    // Subtle Hero Violet Rim Point Light (illuminates Cel & nearby interiors dynamically!)
    this.heroAuraLight = new THREE.PointLight(0xa855f7, 0.9, 14, 1.8);
    this.scene.add(this.heroAuraLight);

    this._sunOffset = new THREE.Vector3(110, 175, 95);

    // Post-processing Composer (Strict OutputPass at end; high threshold bloom so textures NEVER blow out!)
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    const w = Math.max(2, Math.floor(window.innerWidth * this._dpr));
    const h = Math.max(2, Math.floor(window.innerHeight * this._dpr));

    this.ssaoPass = new SSAOPass(this.scene, this.camera, Math.floor(w * 0.5), Math.floor(h * 0.5));
    this.ssaoPass.kernelRadius = 14;
    this.ssaoPass.minDistance = 0.0015;
    this.ssaoPass.maxDistance = 0.09;
    this.ssaoPass.enabled = false;
    this.composer.addPass(this.ssaoPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.18, // subtle, never blinding!
      0.35,
      0.96  // only bright glowing powers/headlights/lasers bloom!
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Photo Mode OrbitControls
    this.orbit = new OrbitControls(this.camera, this.canvas);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.enabled = false;

    // Camera state (supports seamless 3rd Person & 1st Person + Mouse Look)
    this.camPos = new THREE.Vector3(-11, 4.5, 62);
    this.camLook = new THREE.Vector3(-42, 3, 60);
    this.lookYaw = -Math.PI * 0.5; // Facing West (-X) straight toward Obsidian Plaza Tower!
    this.lookPitch = -0.04;
    this.camRoll = 0;
    this.camShake = 0;
    this.bobPhase = 0;

    this._bindEvents();
  }

  _bindEvents() {
    window.addEventListener('resize', () => this.onResize());
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      GAME.contextLost = true;
      showDiagnosticError('WebGL Context Lost', 'GPU driver paused WebGL. Waiting for restoration...');
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      GAME.contextLost = false;
      document.getElementById('error-overlay')?.classList.add('hidden');
      this.onResize();
    });
  }

  onResize() {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const maxDpr = GAME.quality === 'LOW' ? 1.0 : GAME.quality === 'ULTRA' ? 1.5 : 1.25;
    this._dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(this._dpr);
    this.composer.setSize(width, height);

    const hw = Math.max(2, Math.floor(width * this._dpr * 0.5));
    const hh = Math.max(2, Math.floor(height * this._dpr * 0.5));
    this.ssaoPass.setSize(hw, hh);
  }

  setQuality(mode) {
    GAME.quality = mode;
    if (mode === 'LOW') {
      this.ssaoPass.enabled = false;
      this.bloomPass.enabled = false;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    } else if (mode === 'HIGH') {
      this.ssaoPass.enabled = false;
      this.bloomPass.enabled = true;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
    } else {
      this.ssaoPass.enabled = true;
      this.bloomPass.enabled = true;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
    }
    this.onResize();
  }

  updateSunShadowTarget(heroPos) {
    const snap = 2.0;
    const sx = Math.round(heroPos.x / snap) * snap;
    const sy = Math.round(clamp(heroPos.y, 0, 200) / snap) * snap;
    const sz = Math.round(heroPos.z / snap) * snap;
    this.sunLight.target.position.set(sx, sy * 0.5, sz);
    this.sunLight.position.set(
      sx + this._sunOffset.x,
      sy * 0.5 + this._sunOffset.y,
      sz + this._sunOffset.z
    );
    this.sunLight.target.updateMatrixWorld();

    this.heroAuraLight.position.set(heroPos.x, heroPos.y + 1.6, heroPos.z);
  }

  addShake(amount) {
    this.camShake = Math.min(1.6, this.camShake + amount);
  }

  applyLookDelta(dx, dy) {
    if (GAME.photoMode) return;
    this.lookYaw -= dx * 0.0028;
    this.lookPitch = clamp(this.lookPitch - dy * 0.0026, -1.28, 1.15);
  }

  getAimForward(outVec) {
    const cp = Math.cos(this.lookPitch);
    outVec.set(
      Math.sin(this.lookYaw) * cp,
      Math.sin(this.lookPitch),
      Math.cos(this.lookYaw) * cp
    );
    return outVec.normalize();
  }

  updateCamera(dt, hero, spatialGrid) {
    if (GAME.photoMode) {
      this.orbit.update();
      return;
    }

    const pos = hero.pos;
    const vel = hero.vel;
    const speed = vel.length();

    // Sync look yaw gently in Auto Showcase mode, or follow player mouse-look in Free Play!
    if (GAME.mode === 'auto' && speed > 2) {
      const targetYaw = Math.atan2(hero.headingDir.x, hero.headingDir.z);
      let diff = targetYaw - this.lookYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.lookYaw += diff * clamp(dt * 4.5, 0, 1);
      this.lookPitch = damp(this.lookPitch, clamp(-vel.y * 0.012 - 0.08, -0.5, 0.3), 4, dt);
    }

    const aimFwd = this.getAimForward(Scratch.v[0]);
    const shakeMag = this.camShake * 0.35;
    this.camShake = Math.max(0, this.camShake - dt * 3.5);

    if (GAME.firstPerson) {
      // TRUE FIRST-PERSON EYE CAMERA
      const horizSpeed = Math.hypot(vel.x, vel.z);
      if (hero.grounded && horizSpeed > 1.5) {
        this.bobPhase += dt * (7.5 + horizSpeed * 0.45);
      } else {
        this.bobPhase += dt * 1.8;
      }
      const bobY = hero.grounded ? Math.sin(this.bobPhase * 2) * clamp(horizSpeed * 0.006, 0, 0.08) : 0;
      const bobX = hero.grounded ? Math.cos(this.bobPhase) * clamp(horizSpeed * 0.004, 0, 0.05) : 0;
      const eyeH = (hero.state === 'perch' || hero.state === 'roll') ? 1.15 : 1.72;

      const right = Scratch.v[1].set(-aimFwd.z, 0, aimFwd.x).normalize();
      this.camera.position.set(
        pos.x + right.x * bobX + aimFwd.x * 0.16 + (Math.random() - 0.5) * shakeMag,
        pos.y + eyeH + bobY + (Math.random() - 0.5) * shakeMag,
        pos.z + right.z * bobX + aimFwd.z * 0.16 + (Math.random() - 0.5) * shakeMag
      );

      const lookTarget = Scratch.v[2].copy(this.camera.position).addScaledVector(aimFwd, 24);
      this.camera.lookAt(lookTarget);

      // Dynamic banking roll on fast swings / dodges
      const targetRoll = hero.swingActive ? clamp(-hero.steerInput * 0.14, -0.18, 0.18) : 0;
      this.camRoll = damp(this.camRoll, targetRoll, 8, dt);
      this.camera.rotation.z += this.camRoll;

      const targetFov = lerp(74, 92, clamp(speed / 58, 0, 1));
      this.camera.fov = damp(this.camera.fov, targetFov, 7, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    // THIRD-PERSON DYNAMIC CAMERA (adjusts smoothly indoors vs skyline!)
    const dist = hero.insideBuilding ? 4.3 : (hero.swingActive ? 8.2 : 6.4);
    const heightOff = hero.insideBuilding ? 1.95 : 2.35;

    const desiredPos = Scratch.v[3].set(
      pos.x - aimFwd.x * dist,
      pos.y + heightOff - aimFwd.y * dist * 0.72,
      pos.z - aimFwd.z * dist
    );
    const desiredLook = Scratch.v[4].set(
      pos.x + aimFwd.x * 8,
      pos.y + 1.55 + aimFwd.y * 5,
      pos.z + aimFwd.z * 8
    );

    // Wall-Clipping Safety Raycast via SpatialHashGrid
    if (spatialGrid) {
      const chest = Scratch.v[5].set(pos.x, pos.y + 1.4, pos.z);
      const hitT = spatialGrid.raycastSegment(chest, desiredPos, 0.45);
      if (hitT < 1.0) {
        const safeT = Math.max(0.22, hitT - 0.08);
        desiredPos.lerpVectors(chest, desiredPos, safeT);
      }
    }
    desiredPos.y = Math.max(desiredPos.y, 0.65);

    this.camPos.x = damp(this.camPos.x, desiredPos.x, 14, dt);
    this.camPos.y = damp(this.camPos.y, desiredPos.y, 14, dt);
    this.camPos.z = damp(this.camPos.z, desiredPos.z, 14, dt);
    this.camLook.x = damp(this.camLook.x, desiredLook.x, 16, dt);
    this.camLook.y = damp(this.camLook.y, desiredLook.y, 16, dt);
    this.camLook.z = damp(this.camLook.z, desiredLook.z, 16, dt);

    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * shakeMag,
      this.camPos.y + (Math.random() - 0.5) * shakeMag,
      this.camPos.z + (Math.random() - 0.5) * shakeMag
    );
    this.camera.lookAt(this.camLook);

    const targetRoll = hero.swingActive ? clamp(-hero.steerInput * 0.16, -0.22, 0.22) : 0;
    this.camRoll = damp(this.camRoll, targetRoll, 7, dt);
    this.camera.rotation.z += this.camRoll;

    const targetFov = lerp(60, 82, clamp(speed / 58, 0, 1));
    this.camera.fov = damp(this.camera.fov, targetFov, 6, dt);
    this.camera.updateProjectionMatrix();
  }

  enterPhotoMode(heroPos) {
    GAME.photoMode = true;
    document.body.classList.add('photo-mode');
    this.orbit.target.set(heroPos.x, heroPos.y + 1.2, heroPos.z);
    this.orbit.enabled = true;
    this.orbit.update();
  }

  exitPhotoMode() {
    GAME.photoMode = false;
    document.body.classList.remove('photo-mode');
    this.orbit.enabled = false;
    this.camPos.copy(this.camera.position);
  }

  render() {
    if (GAME.contextLost) return;
    this.renderer.info.reset();
    if (GAME.quality === 'LOW') {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
    GAME.drawCalls = this.renderer.info.render.calls;
  }
}

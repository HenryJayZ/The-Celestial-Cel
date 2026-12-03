// HUD Telemetry, Radial Speed Lines, Photo Mode Studio, Mobile Controls & Boot Orchestrator

class GameApplication {
  constructor() {
    this.canvas = document.getElementById('webgl-canvas');
    this.speedCanvas = document.getElementById('speedlines-canvas');
    this.speedCtx = this.speedCanvas.getContext('2d');

    this.pbr = new ProceduralPBRFactory();
    this.re = new RendererEngine(this.canvas);
    this.atmo = new AtmosphereAndOcean(this.re, this.pbr);
    this.city = new ManhattanCityBuilder(this.re.scene, this.pbr);
    this.world = new LivingManhattanWorld(this.re.scene, this.city, this.pbr);
    this.heroRig = new CelHeroRig(this.re.scene, this.pbr);
    this.audio = new WebAudioSynth();
    this.sim = new CelPhysicsAndDirector(this.city, this.world, this.re, this.audio);

    this._cacheUI();
    this._wireCallbacks();
    this._bindControls();
    this._resizeSpeedCanvas();

    window.addEventListener('resize', () => this._resizeSpeedCanvas());

    if (GAME.isMobile) {
      this.ui.mobileControls.classList.remove('hidden');
    }

    this._lastTs = performance.now();
    this._fpsFrames = 0;
    this._fpsTimer = 0;

    // Auto-fade onboarding toast after 9 seconds
    setTimeout(() => this.ui.toast?.classList.add('hidden'), 9000);

    requestAnimationFrame((ts) => this._loop(ts));
  }

  _cacheUI() {
    this.ui = {
      telemetry: document.getElementById('telemetry-readout'),
      btnMode: document.getElementById('btn-mode'),
      modeLabel: document.getElementById('mode-label'),
      dotLive: document.querySelector('#btn-mode .dot-live'),
      btnPhoto: document.getElementById('btn-photo'),
      btnPhotoExit: document.getElementById('btn-photo-exit'),
      btnPhotoSnap: document.getElementById('btn-photo-snap'),
      photoPanel: document.getElementById('photo-panel'),
      photoFov: document.getElementById('photo-fov'),
      photoFovVal: document.getElementById('photo-fov-val'),
      btnAudio: document.getElementById('btn-audio'),
      iconAudioOn: document.getElementById('icon-audio-on'),
      iconAudioOff: document.getElementById('icon-audio-off'),
      btnRespawn: document.getElementById('btn-respawn'),
      btnHelp: document.getElementById('btn-help'),
      btnHelpClose: document.getElementById('btn-help-close'),
      helpModal: document.getElementById('help-modal'),
      toast: document.getElementById('onboarding-toast'),
      toastClose: document.getElementById('toast-close'),
      actBanner: document.getElementById('act-banner'),
      actKicker: document.getElementById('act-kicker'),
      actTitle: document.getElementById('act-title'),
      trickFeed: document.getElementById('trick-feed'),
      hitstopFlash: document.getElementById('hitstop-flash'),
      zipReticle: document.getElementById('zip-reticle'),
      droneMarker: document.getElementById('drone-marker'),
      droneDist: document.getElementById('drone-dist'),
      hudActBadge: document.getElementById('hud-act-badge'),
      hudStateBadge: document.getElementById('hud-state-badge'),
      hudActDesc: document.getElementById('hud-act-desc'),
      hudSpeed: document.getElementById('hud-speed'),
      hudAlt: document.getElementById('hud-alt'),
      hudRings: document.getElementById('hud-rings'),
      hudDiveBar: document.getElementById('hud-dive-bar'),
      hudScore: document.getElementById('hud-score'),
      hudCombo: document.getElementById('hud-combo'),
      hudComboBar: document.getElementById('hud-combo-bar'),
      mobileControls: document.getElementById('mobile-controls'),
      stickZone: document.getElementById('touch-stick-zone'),
      stickKnob: document.getElementById('touch-stick-knob'),
      errorDismiss: document.getElementById('error-dismiss'),
      errorOverlay: document.getElementById('error-overlay')
    };
  }

  _wireCallbacks() {
    const callbacks = {
      awardTrick: (label, points, isGold = false) => {
        GAME.combo = Math.min(30, GAME.combo + 1);
        GAME.comboTimer = GAME.comboMaxTime;
        const gained = points * GAME.combo;
        GAME.score += gained;

        const el = document.createElement('div');
        el.className = isGold ? 'trick-item gold' : 'trick-item';
        el.textContent = `${label} +${gained.toLocaleString()}`;
        this.ui.trickFeed.prepend(el);
        while (this.ui.trickFeed.children.length > 4) {
          this.ui.trickFeed.lastChild.remove();
        }
        setTimeout(() => el.remove(), 1850);
      },
      triggerHitStop: (sec = 0.045) => {
        GAME.hitStopTimer = sec;
        this.ui.hitstopFlash.classList.add('active');
        setTimeout(() => this.ui.hitstopFlash.classList.remove('active'), 110);
      },
      showActBanner: (actIdx, title) => {
        this.ui.actKicker.textContent = `ACT ${actIdx + 1} / 5`;
        this.ui.actTitle.textContent = title;
        this.ui.actBanner.classList.remove('hidden');
        GAME.actBannerTimer = 2.8;
      }
    };
    this.sim.uiCallbacks = callbacks;
    this._callbacks = callbacks;
  }

  _toggleMode(forceMode = null) {
    const next = forceMode || (GAME.mode === 'auto' ? 'manual' : 'auto');
    GAME.mode = next;
    if (next === 'auto') {
      this.ui.modeLabel.textContent = 'AUTO 5-ACT';
      this.ui.dotLive.classList.remove('manual');
      this.sim.resetToSpire(true);
    } else {
      this.ui.modeLabel.textContent = 'FREE ROAM';
      this.ui.dotLive.classList.add('manual');
      this.sim.hero.swingActive = false;
      this.sim.hero.webLeftAnchor = null;
      this.sim.hero.webRightAnchor = null;
      this.sim.hero.state = this.sim.hero.grounded ? 'perch' : 'air';
    }
  }

  _togglePhotoMode() {
    if (GAME.photoMode) {
      this.re.exitPhotoMode();
      this.ui.photoPanel.classList.add('hidden');
      this.canvas.className = '';
    } else {
      this.re.enterPhotoMode(this.sim.hero.pos);
      this.ui.photoFov.value = Math.round(this.re.camera.fov);
      this.ui.photoFovVal.textContent = `${Math.round(this.re.camera.fov)}°`;
      this.ui.photoPanel.classList.remove('hidden');
    }
  }

  _bindControls() {
    const unlockAudio = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    this.ui.toastClose?.addEventListener('click', () => this.ui.toast.classList.add('hidden'));
    this.ui.errorDismiss?.addEventListener('click', () => this.ui.errorOverlay.classList.add('hidden'));

    this.ui.btnMode.addEventListener('click', () => this._toggleMode());
    this.ui.btnRespawn.addEventListener('click', () => this.sim.resetToSpire(GAME.mode === 'auto'));
    this.ui.btnPhoto.addEventListener('click', () => this._togglePhotoMode());
    this.ui.btnPhotoExit.addEventListener('click', () => this._togglePhotoMode());

    this.ui.photoFov.addEventListener('input', (e) => {
      const fov = Number(e.target.value);
      this.ui.photoFovVal.textContent = `${fov}°`;
      this.re.camera.fov = fov;
      this.re.camera.updateProjectionMatrix();
    });

    document.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-filter]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const f = btn.dataset.filter;
        this.canvas.className = f === 'none' ? '' : `filter-${f}`;
      });
    });

    this.ui.btnPhotoSnap.addEventListener('click', () => {
      this.re.render();
      const link = document.createElement('a');
      link.download = `the-amazing-cel-${Date.now()}.png`;
      link.href = this.canvas.toDataURL('image/png');
      link.click();
    });

    document.querySelectorAll('[data-atmo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-atmo]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.atmo.setAtmosphere(btn.dataset.atmo);
      });
    });

    document.querySelectorAll('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-quality]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.re.setQuality(btn.dataset.quality);
      });
    });

    this.ui.btnAudio.addEventListener('click', () => {
      this.audio.unlock();
      const nextMuted = !GAME.audioMuted;
      this.audio.setMuted(nextMuted);
      this.ui.iconAudioOn.classList.toggle('hidden', nextMuted);
      this.ui.iconAudioOff.classList.toggle('hidden', !nextMuted);
    });

    this.ui.btnHelp.addEventListener('click', () => this.ui.helpModal.classList.toggle('hidden'));
    this.ui.btnHelpClose.addEventListener('click', () => this.ui.helpModal.classList.add('hidden'));

    // Keyboard Controls
    const keys = new Set();
    const syncMove = () => {
      const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      this.sim.input.forward = f;
      this.sim.input.right = r;
    };

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      keys.add(e.code);
      syncMove();

      // Auto-handover to manual Free Roam if player presses movement/action keys
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyE', 'KeyQ'].includes(e.code)) {
        if (GAME.mode === 'auto' && !GAME.photoMode) {
          this._toggleMode('manual');
        }
      }

      if (e.code === 'Space') {
        e.preventDefault();
        this.sim.input.swingHeld = true;
        this.sim.input.swingJustPressed = true;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.sim.input.zipPressed = true;
      } else if (e.code === 'KeyE') {
        this.sim.input.trickPressed = true;
      } else if (e.code === 'KeyQ') {
        this.sim.input.diveHeld = true;
      } else if (e.code === 'KeyT') {
        this._toggleMode();
      } else if (e.code === 'KeyC') {
        GAME.cameraMode = (GAME.cameraMode + 1) % 3;
      } else if (e.code === 'KeyP') {
        this._togglePhotoMode();
      } else if (e.code === 'KeyR') {
        this.sim.resetToSpire(GAME.mode === 'auto');
      } else if (e.code === 'KeyM') {
        this.ui.btnAudio.click();
      } else if (e.code === 'KeyH') {
        this.ui.helpModal.classList.toggle('hidden');
      }
    });

    window.addEventListener('keyup', (e) => {
      keys.delete(e.code);
      syncMove();
      if (e.code === 'Space') {
        this.sim.input.swingHeld = false;
        this.sim.input.swingJustReleased = true;
      } else if (e.code === 'KeyQ') {
        this.sim.input.diveHeld = false;
      }
    });

    // Left Mouse Button Swing in Free Roam
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && !GAME.photoMode && GAME.mode === 'manual') {
        this.sim.input.swingHeld = true;
        this.sim.input.swingJustPressed = true;
      }
    });
    window.addEventListener('pointerup', () => {
      if (this.sim.input.swingHeld) {
        this.sim.input.swingHeld = false;
        this.sim.input.swingJustReleased = true;
      }
    });

    // Mobile Virtual Thumbstick + Action Buttons
    let stickTouchId = null;
    this.ui.stickZone.addEventListener('pointerdown', (e) => {
      stickTouchId = e.pointerId;
      this.ui.stickZone.setPointerCapture(e.pointerId);
      if (GAME.mode === 'auto') this._toggleMode('manual');
    });
    this.ui.stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickTouchId) return;
      const rect = this.ui.stickZone.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = (e.clientX - cx) / 48;
      let dy = (e.clientY - cy) / 48;
      const mag = Math.hypot(dx, dy);
      if (mag > 1) { dx /= mag; dy /= mag; }
      this.ui.stickKnob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
      this.sim.input.right = dx;
      this.sim.input.forward = -dy;
    });
    const resetStick = () => {
      stickTouchId = null;
      this.ui.stickKnob.style.transform = 'translate(0px, 0px)';
      this.sim.input.right = 0;
      this.sim.input.forward = 0;
    };
    this.ui.stickZone.addEventListener('pointerup', resetStick);
    this.ui.stickZone.addEventListener('pointercancel', resetStick);

    document.querySelectorAll('.touch-btn').forEach((btn) => {
      const act = btn.dataset.action;
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.audio.unlock();
        if (GAME.mode === 'auto') this._toggleMode('manual');
        if (act === 'swing') {
          this.sim.input.swingHeld = true;
          this.sim.input.swingJustPressed = true;
        } else if (act === 'zip') {
          this.sim.input.zipPressed = true;
        } else if (act === 'trick') {
          this.sim.input.trickPressed = true;
        } else if (act === 'dive') {
          this.sim.input.diveHeld = true;
        }
      });
      btn.addEventListener('pointerup', () => {
        if (act === 'swing') {
          this.sim.input.swingHeld = false;
          this.sim.input.swingJustReleased = true;
        } else if (act === 'dive') {
          this.sim.input.diveHeld = false;
        }
      });
    });
  }

  _resizeSpeedCanvas() {
    this.speedCanvas.width = window.innerWidth;
    this.speedCanvas.height = window.innerHeight;
  }

  _drawSpeedLines(mph) {
    const ctx = this.speedCtx;
    const w = this.speedCanvas.width;
    const h = this.speedCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (GAME.photoMode || mph < 82) return;
    const intensity = clamp((mph - 82) / 55, 0, 1);
    const cx = w * 0.5, cy = h * 0.5;
    const maxR = Math.hypot(cx, cy);

    ctx.strokeStyle = `rgba(255, 255, 255, ${0.24 * intensity})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const count = 28;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.sin(GAME.time * 17 + i) * 0.04;
      const r0 = maxR * (0.58 + (Math.sin(GAME.time * 24 + i * 3) * 0.08));
      const r1 = maxR * 0.98;
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    }
    ctx.stroke();
  }

  _projectReticle(worldPos, el) {
    const p = Scratch.v[38].copy(worldPos).project(this.re.camera);
    if (p.z < -1 || p.z > 1) {
      el.classList.add('hidden');
      return;
    }
    const sx = (p.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-p.y * 0.5 + 0.5) * window.innerHeight;
    if (sx < 16 || sx > window.innerWidth - 16 || sy < 16 || sy > window.innerHeight - 16) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.style.left = `${sx}px`;
    el.style.top = `${sy}px`;
  }

  _updateHUD(dt, mph) {
    const h = this.sim.hero;

    // Combo timer decay
    if (GAME.comboTimer > 0) {
      GAME.comboTimer = Math.max(0, GAME.comboTimer - dt);
      if (GAME.comboTimer <= 0) GAME.combo = 1;
    }
    if (GAME.actBannerTimer > 0) {
      GAME.actBannerTimer -= dt;
      if (GAME.actBannerTimer <= 0) this.ui.actBanner.classList.add('hidden');
    }

    this.ui.hudSpeed.textContent = String(Math.round(mph));
    this.ui.hudAlt.textContent = `${Math.max(0, Math.round(h.pos.y))}m`;
    this.ui.hudRings.textContent = `${GAME.ringsCollected}/${GAME.totalRings}`;
    this.ui.hudDiveBar.style.width = `${Math.round(Math.max(h.diveCharge, h.jumpCharge) * 100)}%`;

    this.ui.hudScore.textContent = GAME.score.toLocaleString();
    this.ui.hudCombo.textContent = `x${GAME.combo}`;
    this.ui.hudComboBar.style.width = `${Math.round((GAME.comboTimer / GAME.comboMaxTime) * 100)}%`;

    const stateNames = {
      perch: 'PERCHED',
      swan_dive: 'SWAN DIVE',
      dive_charge: 'KINETIC DIVE',
      swing: 'WEB-SWING',
      slingshot: 'DUAL SLINGSHOT',
      wall_run: 'WALL-RUN',
      zip: 'POINT LAUNCH',
      trick: 'STUNT FLIP',
      roll: 'PARKOUR ROLL',
      roof_surf: 'CAB ROOF SURF',
      run: 'SPRINT',
      air: 'AIRBORNE'
    };
    this.ui.hudStateBadge.textContent = stateNames[h.state] || 'FREE';

    if (GAME.mode === 'auto') {
      const a = this.sim.acts[GAME.actIndex];
      this.ui.hudActBadge.textContent = `ACT ${GAME.actIndex + 1}/5`;
      this.ui.hudActDesc.textContent = a.desc;
    } else {
      this.ui.hudActBadge.textContent = 'MANHATTAN';
      this.ui.hudActDesc.textContent = `Free Roam Sandbox • Drones Smashed: ${GAME.dronesSmashed}`;
    }

    // 3D Reticles (Point Launch & Security Drone)
    if (h.highlightedAnchor && !GAME.photoMode) {
      this._projectReticle(h.highlightedAnchor.pos, this.ui.zipReticle);
    } else {
      this.ui.zipReticle.classList.add('hidden');
    }

    if (this.world.drone.respawnTimer <= 0 && !GAME.photoMode) {
      const dist = Math.round(h.pos.distanceTo(this.world.drone.pos));
      this.ui.droneDist.textContent = `DRONE ${dist}m`;
      this._projectReticle(this.world.drone.pos, this.ui.droneMarker);
    } else {
      this.ui.droneMarker.classList.add('hidden');
    }

    this._drawSpeedLines(mph);
  }

  _loop(ts) {
    const frameStart = performance.now();
    const rawDt = Math.min((ts - this._lastTs) / 1000, 0.05);
    this._lastTs = ts;

    // FPS Counter
    this._fpsFrames++;
    this._fpsTimer += rawDt;
    if (this._fpsTimer >= 0.4) {
      GAME.fps = Math.round(this._fpsFrames / this._fpsTimer);
      this._fpsFrames = 0;
      this._fpsTimer = 0;
      this.ui.telemetry.textContent = `${GAME.fps} FPS • ${GAME.drawCalls} DRAW`;
    }

    if (!GAME.photoMode) {
      const simDt = this.sim.update(rawDt);
      GAME.time += simDt;

      this.city.update(GAME.time);
      this.world.update(simDt, GAME.time, this.sim.hero, this.audio, this._callbacks);
      this.heroRig.updateVisuals(simDt, GAME.time, this.sim.hero);
      this.re.updateChaseCamera(rawDt, this.sim.hero, this.city.grid);
      this.re.updateSunShadowTarget(this.sim.hero.pos);

      const mph = this.sim.hero.vel.length() * 2.237;
      this.audio.updateWind(mph, this.sim.hero.state === 'dive_charge' || this.sim.hero.state === 'swan_dive');
      this._updateHUD(rawDt, mph);
    } else {
      this.re.updateChaseCamera(rawDt, this.sim.hero, this.city.grid);
    }

    this.atmo.update(GAME.time, this.re.camera.position);
    this.re.render();

    const frameMs = performance.now() - frameStart;
    if (frameMs > 28) {
      // Cooperative micro-yield when running under heavy/software GPU so input & automation never starve
      setTimeout(() => requestAnimationFrame((n) => this._loop(n)), 4);
    } else {
      requestAnimationFrame((n) => this._loop(n));
    }
  }
}

// Clean Boot Entry
window.__CEL_APP__ = new GameApplication();

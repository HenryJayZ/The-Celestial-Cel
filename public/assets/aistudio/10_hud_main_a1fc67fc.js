// HUD, Missions/Upgrades UI, 1st/3rd Person Camera Controls, Save Persistence & RAF Loop

class GameApplication {
  constructor() {
    const saved = SaveSystem.load();

    this.canvas = document.getElementById('webgl-canvas');
    this.speedCanvas = document.getElementById('speedlines-canvas');
    this.speedCtx = this.speedCanvas.getContext('2d');

    this.pbr = new ProceduralPBRFactory();
    this.re = new RendererEngine(this.canvas);
    this.atmo = new AtmosphereAndOcean(this.re, this.pbr);
    this.city = new ManhattanCityBuilder(this.re.scene, this.pbr);
    this.world = new LivingManhattanWorld(this.re.scene, this.city, this.pbr);
    this.heroRig = new CelHeroRig(this.re.scene, this.re.camera, this.pbr);
    this.audio = new WebAudioSynth();
    this.sim = new CelPhysicsAndDirector(this.city, this.world, this.re, this.audio);
    this.combat = new CombatAndMissionSystem(this.re.scene, this.city, this.world, this.sim, this.re, this.audio);

    if (saved && saved.pos) {
      this.sim.resetPosition(saved.pos.x, saved.pos.y, saved.pos.z);
    }
    this.re.setQuality(GAME.quality);

    this._cacheUI();
    this._wireCallbacks();
    this._bindControls();
    this._resizeSpeedCanvas();
    this._syncToggleUI();

    window.addEventListener('resize', () => this._resizeSpeedCanvas());
    if (GAME.isMobile) this.ui.mobileControls.classList.remove('hidden');

    this._lastTs = performance.now();
    this._fpsFrames = 0;
    this._fpsTimer = 0;
    this._autoSaveTimer = 0;
    this._bannerTimer = 0;

    if (saved) {
      this._notifySave('Saved progress loaded! Welcome back, Cel.');
    } else {
      setTimeout(() => this.ui.toast?.classList.add('hidden'), 10000);
    }

    requestAnimationFrame((ts) => this._loop(ts));
  }

  _cacheUI() {
    this.ui = {
      telemetry: document.getElementById('telemetry-readout'),
      btnCamView: document.getElementById('btn-cam-view'),
      camViewLabel: document.getElementById('cam-view-label'),
      btnMode: document.getElementById('btn-mode'),
      modeLabel: document.getElementById('mode-label'),
      modeDot: document.getElementById('mode-dot'),
      btnMissions: document.getElementById('btn-missions'),
      btnSave: document.getElementById('btn-save'),
      missionsModal: document.getElementById('missions-modal'),
      btnMissionsClose: document.getElementById('btn-missions-close'),
      missionList: document.getElementById('mission-list-container'),
      upgradeList: document.getElementById('upgrade-list-container'),
      btnModalSave: document.getElementById('btn-modal-save'),
      btnModalReset: document.getElementById('btn-modal-reset-save'),
      btnPhoto: document.getElementById('btn-photo'),
      btnPhotoExit: document.getElementById('btn-photo-exit'),
      btnPhotoSnap: document.getElementById('btn-photo-snap'),
      photoPanel: document.getElementById('photo-panel'),
      photoFov: document.getElementById('photo-fov'),
      photoFovVal: document.getElementById('photo-fov-val'),
      btnAudio: document.getElementById('btn-audio'),
      iconAudioOn: document.getElementById('icon-audio-on'),
      iconAudioOff: document.getElementById('icon-audio-off'),
      btnHelp: document.getElementById('btn-help'),
      btnHelpClose: document.getElementById('btn-help-close'),
      helpModal: document.getElementById('help-modal'),
      toast: document.getElementById('status-toast'),
      toastText: document.getElementById('status-toast-text'),
      toastClose: document.getElementById('toast-close'),
      fpCrosshair: document.getElementById('fp-crosshair'),
      actBanner: document.getElementById('act-banner'),
      actKicker: document.getElementById('act-kicker'),
      actTitle: document.getElementById('act-title'),
      trickFeed: document.getElementById('trick-feed'),
      hitstopFlash: document.getElementById('hitstop-flash'),
      zipReticle: document.getElementById('zip-reticle'),
      objMarker: document.getElementById('objective-marker'),
      objDist: document.getElementById('obj-dist'),
      hudMissionBadge: document.getElementById('hud-mission-badge'),
      hudStateBadge: document.getElementById('hud-state-badge'),
      hudMissionObj: document.getElementById('hud-mission-obj'),
      hudHpBar: document.getElementById('hud-hp-bar'),
      hudHpVal: document.getElementById('hud-hp-val'),
      hudEnergyBar: document.getElementById('hud-energy-bar'),
      hudEnergyVal: document.getElementById('hud-energy-val'),
      hudSpeed: document.getElementById('hud-speed'),
      hudAlt: document.getElementById('hud-alt'),
      hudInterior: document.getElementById('hud-interior'),
      hudLevel: document.getElementById('hud-level'),
      hudScore: document.getElementById('hud-score'),
      hudCombo: document.getElementById('hud-combo'),
      hudXpTag: document.getElementById('hud-xp-tag'),
      hudComboBar: document.getElementById('hud-combo-bar'),
      cdTether: document.getElementById('cd-tether'),
      cdNova: document.getElementById('cd-nova'),
      cdBolts: document.getElementById('cd-bolts'),
      mobileControls: document.getElementById('mobile-controls'),
      stickZone: document.getElementById('touch-stick-zone'),
      stickKnob: document.getElementById('touch-stick-knob'),
      errorDismiss: document.getElementById('error-dismiss'),
      errorOverlay: document.getElementById('error-overlay')
    };
  }

  _notifySave(msg) {
    this.ui.toastText.innerHTML = msg;
    this.ui.toast.classList.remove('hidden');
    clearTimeout(this._toastTimeout);
    this._toastTimeout = setTimeout(() => this.ui.toast?.classList.add('hidden'), 4500);
  }

  _wireCallbacks() {
    const cbs = {
      awardTrick: (label, points, isGold = false) => {
        if (points > 0) {
          GAME.combo = Math.min(25, GAME.combo + 1);
          GAME.comboTimer = GAME.comboMaxTime;
          GAME.score += points * GAME.combo;
        }
        const el = document.createElement('div');
        el.className = isGold ? 'trick-item gold' : 'trick-item';
        el.textContent = points > 0 ? `${label} +${(points * GAME.combo).toLocaleString()}` : label;
        this.ui.trickFeed.prepend(el);
        while (this.ui.trickFeed.children.length > 4) this.ui.trickFeed.lastChild.remove();
        setTimeout(() => el.remove(), 1850);
      },
      triggerHitStop: (sec = 0.04) => {
        GAME.hitStopTimer = sec;
        this.ui.hitstopFlash.classList.add('active');
        setTimeout(() => this.ui.hitstopFlash.classList.remove('active'), 110);
      },
      showBanner: (kicker, title) => {
        this.ui.actKicker.textContent = kicker;
        this.ui.actTitle.textContent = title;
        this.ui.actBanner.classList.remove('hidden');
        this._bannerTimer = 3.0;
      },
      notifySave: (msg) => this._notifySave(msg)
    };
    this.world._cbs = cbs;
    this.sim.uiCallbacks = cbs;
    this.combat.uiCallbacks = cbs;
    this._callbacks = cbs;
  }

  _syncToggleUI() {
    this.ui.camViewLabel.textContent = GAME.firstPerson ? '1ST PERSON [V]' : '3RD PERSON [V]';
    this.ui.fpCrosshair.classList.toggle('hidden', !GAME.firstPerson);
    this.ui.modeLabel.textContent = GAME.mode === 'auto' ? 'AUTO PATROL' : 'FREE PLAY';
    this.ui.modeDot.classList.toggle('manual', GAME.mode === 'manual');

    document.querySelectorAll('[data-atmo]').forEach((b) => b.classList.toggle('active', b.dataset.atmo === GAME.atmosphere));
    document.querySelectorAll('[data-quality]').forEach((b) => b.classList.toggle('active', b.dataset.quality === GAME.quality));
  }

  _renderMissionsModal() {
    const ml = this.ui.missionList;
    ml.innerHTML = '';
    for (const m of this.combat.missions) {
      const done = GAME.completedMissions[m.id];
      const active = GAME.activeMissionIdx === m.id;
      const card = document.createElement('div');
      card.className = `mission-card${done ? ' done' : ''}`;
      card.innerHTML = `
        <div>
          <h4>${m.title} ${done ? '✓' : ''}</h4>
          <p>Boss: <strong>${m.bossName}</strong> — ${m.desc}</p>
        </div>
        <button class="glass-btn ${active ? 'accent-btn' : ''}">${active ? 'Restart' : 'Launch'}</button>
      `;
      card.querySelector('button').addEventListener('click', () => {
        this.combat.startMission(m.id, true);
        this.ui.missionsModal.classList.add('hidden');
      });
      ml.appendChild(card);
    }

    const ul = this.ui.upgradeList;
    ul.innerHTML = '';
    const defs = [
      { key: 'power', name: 'Violet Strike Power (+22% Dmg)', cost: 2000 },
      { key: 'agility', name: 'Boot Thruster & Swing Speed (+10%)', cost: 1800 },
      { key: 'vitality', name: 'Suit Armor & Surge Regen (+25 HP)', cost: 1600 }
    ];
    for (const u of defs) {
      const lvl = GAME.upgrades[u.key];
      const cost = u.cost * lvl;
      const row = document.createElement('div');
      row.className = 'upgrade-row';
      row.innerHTML = `<div><strong>${u.name}</strong><br><small>Lvl ${lvl}</small></div><button class="glass-btn">${cost.toLocaleString()} pts</button>`;
      row.querySelector('button').addEventListener('click', () => {
        if (GAME.score >= cost) {
          GAME.score -= cost;
          GAME.upgrades[u.key]++;
          GAME.maxHp = 100 + (GAME.upgrades.vitality - 1) * 25;
          GAME.maxEnergy = 100 + (GAME.upgrades.vitality - 1) * 20;
          GAME.hp = GAME.maxHp;
          GAME.energy = GAME.maxEnergy;
          SaveSystem.save(this.sim.hero.pos);
          this._renderMissionsModal();
        } else {
          this._notifySave(`Need ${cost.toLocaleString()} Score to upgrade!`);
        }
      });
      ul.appendChild(row);
    }
  }

  _toggleFirstPerson() {
    GAME.firstPerson = !GAME.firstPerson;
    this._syncToggleUI();
  }

  _toggleMode() {
    GAME.mode = GAME.mode === 'manual' ? 'auto' : 'manual';
    if (GAME.mode === 'manual') {
      this.sim.releaseSwing(false);
    }
    this._syncToggleUI();
  }

  _togglePhotoMode() {
    if (GAME.photoMode) {
      this.re.exitPhotoMode();
      this.ui.photoPanel.classList.add('hidden');
      this.canvas.className = '';
    } else {
      if (document.pointerLockElement) document.exitPointerLock();
      this.re.enterPhotoMode(this.sim.hero.pos);
      this.ui.photoFov.value = Math.round(this.re.camera.fov);
      this.ui.photoFovVal.textContent = `${Math.round(this.re.camera.fov)}°`;
      this.ui.photoPanel.classList.remove('hidden');
    }
  }

  _unlockCursor() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  _bindControls() {
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    this.ui.toastClose?.addEventListener('click', () => this.ui.toast.classList.add('hidden'));
    this.ui.errorDismiss?.addEventListener('click', () => this.ui.errorOverlay.classList.add('hidden'));

    this.ui.btnCamView.addEventListener('click', () => this._toggleFirstPerson());
    this.ui.btnMode.addEventListener('click', () => this._toggleMode());

    this.ui.btnMissions.addEventListener('click', () => {
      this._unlockCursor();
      this._renderMissionsModal();
      this.ui.missionsModal.classList.toggle('hidden');
    });
    this.ui.btnMissionsClose.addEventListener('click', () => this.ui.missionsModal.classList.add('hidden'));

    const doSave = () => {
      if (SaveSystem.save(this.sim.hero.pos)) {
        this._notifySave('Game saved locally! Position, Missions, Bosses & Upgrades preserved.');
      }
    };
    this.ui.btnSave.addEventListener('click', doSave);
    this.ui.btnModalSave.addEventListener('click', doSave);
    this.ui.btnModalReset.addEventListener('click', () => {
      SaveSystem.clear();
      this._notifySave('Save cleared! Reload page to start fresh.');
    });

    this.ui.btnPhoto.addEventListener('click', () => this._togglePhotoMode());
    this.ui.btnPhotoExit.addEventListener('click', () => this._togglePhotoMode());
    this.ui.photoFov.addEventListener('input', (e) => {
      this.re.camera.fov = Number(e.target.value);
      this.ui.photoFovVal.textContent = `${e.target.value}°`;
      this.re.camera.updateProjectionMatrix();
    });
    document.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-filter]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.canvas.className = btn.dataset.filter === 'none' ? '' : `filter-${btn.dataset.filter}`;
      });
    });
    this.ui.btnPhotoSnap.addEventListener('click', () => {
      this.re.render();
      const a = document.createElement('a');
      a.download = `the-amazing-cel-${Date.now()}.png`;
      a.href = this.canvas.toDataURL('image/png');
      a.click();
    });

    document.querySelectorAll('[data-atmo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.atmo.setAtmosphere(btn.dataset.atmo);
        this._syncToggleUI();
      });
    });
    document.querySelectorAll('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.re.setQuality(btn.dataset.quality);
        this._syncToggleUI();
      });
    });

    this.ui.btnAudio.addEventListener('click', () => {
      this.audio.unlock();
      const next = !GAME.audioMuted;
      this.audio.setMuted(next);
      this.ui.iconAudioOn.classList.toggle('hidden', next);
      this.ui.iconAudioOff.classList.toggle('hidden', !next);
    });
    this.ui.btnHelp.addEventListener('click', () => { this._unlockCursor(); this.ui.helpModal.classList.toggle('hidden'); });
    this.ui.btnHelpClose.addEventListener('click', () => this.ui.helpModal.classList.add('hidden'));

    // Bottom Power Bar Click Triggers
    document.querySelectorAll('.power-slot').forEach((slot) => {
      slot.addEventListener('click', () => {
        const p = slot.dataset.power;
        if (p === 'strike') this.combat.performMelee();
        else if (p === 'tether') this.combat.castTether();
        else if (p === 'nova') this.combat.castNovaSlam();
        else if (p === 'bolts') this.combat.castAstralBolts();
        else if (p === 'dodge') this.sim.triggerBlinkDodge();
      });
    });

    // Cursor Pointer-Lock + Mouse Look + LMB Attack / RMB Whip-Swing!
    let mouseDrag = false;
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      if (GAME.photoMode) return;
      const modalOpen = !this.ui.missionsModal.classList.contains('hidden') || !this.ui.helpModal.classList.contains('hidden');
      if (!modalOpen && GAME.mode === 'manual' && document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
        try { this.canvas.requestPointerLock(); } catch (_) {}
      }
      if (e.button === 0) {
        mouseDrag = true;
        if (GAME.mode === 'manual') this.combat.performMelee();
      } else if (e.button === 2 && GAME.mode === 'manual') {
        this.sim.input.swingHeld = true;
        this.sim.input.swingJustPressed = true;
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (GAME.photoMode || GAME.mode === 'auto') return;
      if (document.pointerLockElement === this.canvas || mouseDrag) {
        this.re.applyLookDelta(e.movementX || 0, e.movementY || 0);
      }
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) mouseDrag = false;
      if (e.button === 2 && this.sim.input.swingHeld) {
        this.sim.input.swingHeld = false;
        this.sim.input.swingJustReleased = true;
      }
    });

    // Keyboard Bindings
    const keys = new Set();
    const syncMove = () => {
      this.sim.input.forward = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      this.sim.input.right = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    };

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      keys.add(e.code);
      syncMove();

      if (e.code === 'Space') {
        e.preventDefault();
        this.sim.input.jumpHeld = true;
        this.sim.input.jumpJustPressed = true;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.sim.input.sprintHeld = true;
        if (!this.sim.hero.grounded && this.sim.hero.state !== 'wall_run') {
          const boss = this.combat.activeBoss;
          const zipCombat = (boss && boss.pos.distanceTo(this.sim.hero.pos) < 34) ? boss : null;
          this.sim.triggerAirDashOrZip(zipCombat);
        }
      } else if (e.code === 'CapsLock') {
        this.sim.hero.sprintToggle = !this.sim.hero.sprintToggle;
        this._notifySave(this.sim.hero.sprintToggle ? 'Sprint Mode ON (Walk toggle)' : 'Calm Walk Mode ON');
      } else if (e.code === 'KeyG') {
        this.combat.triggerConsumeOrHijack();
      } else if (e.code === 'KeyF') {
        this.combat.performMelee();
      } else if (e.code === 'Digit1' || e.code === 'KeyE') {
        this.combat.castTether();
      } else if (e.code === 'Digit2' || e.code === 'KeyQ') {
        this.combat.castNovaSlam();
      } else if (e.code === 'Digit3' || e.code === 'KeyX') {
        this.combat.castAstralBolts();
      } else if (e.code === 'KeyB' || e.code === 'ControlLeft') {
        this.sim.triggerBlinkDodge();
      } else if (e.code === 'KeyV') {
        this._toggleFirstPerson();
      } else if (e.code === 'KeyT') {
        this._toggleMode();
      } else if (e.code === 'KeyR') {
        this.sim.toggleFlight();
      } else if (e.code === 'KeyJ') {
        this._unlockCursor();
        this._renderMissionsModal();
        this.ui.missionsModal.classList.toggle('hidden');
      } else if (e.code === 'KeyP') {
        this._togglePhotoMode();
      } else if (e.code === 'F5') {
        e.preventDefault();
        doSave();
      } else if (e.code === 'KeyM') {
        this.ui.btnAudio.click();
      } else if (e.code === 'KeyH') {
        this._unlockCursor();
        this.ui.helpModal.classList.toggle('hidden');
      }
    });

    window.addEventListener('keyup', (e) => {
      keys.delete(e.code);
      syncMove();
      if (e.code === 'Space') {
        this.sim.input.jumpHeld = false;
        this.sim.input.jumpJustReleased = true;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.sim.input.sprintHeld = false;
      }
    });

    // Mobile Touch Stick & Action Buttons
    let stickId = null;
    this.ui.stickZone.addEventListener('pointerdown', (e) => { stickId = e.pointerId; this.ui.stickZone.setPointerCapture(e.pointerId); });
    this.ui.stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickId) return;
      const r = this.ui.stickZone.getBoundingClientRect();
      let dx = (e.clientX - (r.left + r.width / 2)) / 44, dy = (e.clientY - (r.top + r.height / 2)) / 44;
      const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
      this.ui.stickKnob.style.transform = `translate(${dx * 30}px, ${dy * 30}px)`;
      this.sim.input.right = dx; this.sim.input.forward = -dy;
    });
    const endStick = () => { stickId = null; this.ui.stickKnob.style.transform = 'translate(0,0)'; this.sim.input.right = 0; this.sim.input.forward = 0; };
    this.ui.stickZone.addEventListener('pointerup', endStick);
    this.ui.stickZone.addEventListener('pointercancel', endStick);

    document.querySelectorAll('.touch-btn').forEach((btn) => {
      const act = btn.dataset.action;
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation(); this.audio.unlock();
        if (act === 'swing') { this.sim.input.jumpHeld = true; this.sim.input.jumpJustPressed = true; }
        else if (act === 'attack') this.combat.performMelee();
        else if (act === 'zip') this.sim.triggerAirDashOrZip(this.combat.activeBoss);
        else if (act === 'nova') this.combat.castNovaSlam();
        else if (act === 'bolts') this.combat.castAstralBolts();
      });
      btn.addEventListener('pointerup', () => {
        if (act === 'swing') { this.sim.input.jumpHeld = false; this.sim.input.jumpJustReleased = true; }
      });
    });
  }

  _resizeSpeedCanvas() {
    this.speedCanvas.width = window.innerWidth;
    this.speedCanvas.height = window.innerHeight;
  }

  _projectReticle(worldPos, el) {
    const p = Scratch.v[39].copy(worldPos).project(this.re.camera);
    if (p.z < -1 || p.z > 1) { el.classList.add('hidden'); return; }
    const sx = (p.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-p.y * 0.5 + 0.5) * window.innerHeight;
    if (sx < 18 || sx > window.innerWidth - 18 || sy < 18 || sy > window.innerHeight - 18) {
      el.classList.add('hidden'); return;
    }
    el.classList.remove('hidden');
    el.style.left = `${sx}px`;
    el.style.top = `${sy}px`;
  }

  _updateHUD(dt, mph) {
    const h = this.sim.hero;
    if (GAME.comboTimer > 0) { GAME.comboTimer = Math.max(0, GAME.comboTimer - dt); if (GAME.comboTimer <= 0) GAME.combo = 1; }
    if (this._bannerTimer > 0) { this._bannerTimer -= dt; if (this._bannerTimer <= 0) this.ui.actBanner.classList.add('hidden'); }

    this.ui.hudHpBar.style.width = `${Math.round((GAME.hp / GAME.maxHp) * 100)}%`;
    this.ui.hudHpVal.textContent = `${Math.round(GAME.hp)}`;
    this.ui.hudEnergyBar.style.width = `${Math.round((GAME.energy / GAME.maxEnergy) * 100)}%`;
    this.ui.hudEnergyVal.textContent = `${Math.round(GAME.energy)}`;

    this.ui.hudSpeed.textContent = String(Math.round(mph));
    this.ui.hudAlt.textContent = `${Math.max(0, Math.round(h.pos.y))}m`;
    this.ui.hudInterior.textContent = h.insideBuilding ? h.insideBuilding.theme.toUpperCase() : 'STREET';

    this.ui.hudStateBadge.textContent = h.drivingVehicle ? 'HIJACKED CAR' : (h.insideBuilding ? `INDOOR • ${(h.animState || h.state).toUpperCase()}` : (h.animState || h.state).toUpperCase());
    const m = this.combat.missions[GAME.activeMissionIdx];
    this.ui.hudMissionBadge.textContent = `MISSION ${GAME.activeMissionIdx + 1}/3`;
    this.ui.hudMissionObj.textContent = m ? m.desc : 'Free Roam Manhattan';

    this.ui.hudLevel.textContent = String(GAME.level);
    this.ui.hudScore.textContent = GAME.score.toLocaleString();
    this.ui.hudCombo.textContent = `x${GAME.combo}`;
    this.ui.hudXpTag.textContent = `${GAME.xp} XP`;
    this.ui.hudComboBar.style.width = `${Math.round((GAME.comboTimer / GAME.comboMaxTime) * 100)}%`;

    this.ui.cdTether.style.height = `${Math.round((this.combat.cooldowns.tether / this.combat.maxCooldowns.tether) * 100)}%`;
    this.ui.cdNova.style.height = `${Math.round((this.combat.cooldowns.nova / this.combat.maxCooldowns.nova) * 100)}%`;
    this.ui.cdBolts.style.height = `${Math.round((this.combat.cooldowns.bolts / this.combat.maxCooldowns.bolts) * 100)}%`;

    if (h.highlightedAnchor && !GAME.photoMode && GAME.mode === 'manual') this._projectReticle(h.highlightedAnchor.pos, this.ui.zipReticle);
    else this.ui.zipReticle.classList.add('hidden');

    if (this.combat.objectivePos && !GAME.photoMode) {
      const dist = Math.round(h.pos.distanceTo(this.combat.objectivePos));
      this.ui.objDist.textContent = `${this.combat.objectiveLabel} (${dist}m)`;
      this._projectReticle(Scratch.v[47].copy(this.combat.objectivePos).setY(this.combat.objectivePos.y + 3), this.ui.objMarker);
    } else {
      this.ui.objMarker.classList.add('hidden');
    }

    // Radial Speed Lines
    const ctx = this.speedCtx, w = this.speedCanvas.width, sh = this.speedCanvas.height;
    ctx.clearRect(0, 0, w, sh);
    if (!GAME.photoMode && mph >= 78) {
      const intensity = clamp((mph - 78) / 55, 0, 1);
      const cx = w * 0.5, cy = sh * 0.5, maxR = Math.hypot(cx, cy);
      ctx.strokeStyle = `rgba(233, 213, 255, ${0.22 * intensity})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const ang = (i / 24) * Math.PI * 2;
        const r0 = maxR * 0.62, r1 = maxR * 0.98;
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      }
      ctx.stroke();
    }
  }

  _loop(ts) {
    const frameStart = performance.now();
    const rawDt = Math.min((ts - this._lastTs) / 1000, 0.05);
    this._lastTs = ts;

    this._fpsFrames++;
    this._fpsTimer += rawDt;
    if (this._fpsTimer >= 0.4) {
      GAME.fps = Math.round(this._fpsFrames / this._fpsTimer);
      this._fpsFrames = 0; this._fpsTimer = 0;
      this.ui.telemetry.textContent = `${GAME.fps} FPS • ${GAME.drawCalls} DRAW`;
    }

    this._autoSaveTimer += rawDt;
    if (this._autoSaveTimer >= 18) {
      this._autoSaveTimer = 0;
      SaveSystem.save(this.sim.hero.pos);
    }

    if (!GAME.photoMode) {
      const simDt = this.sim.update(rawDt);
      GAME.time += simDt;

      this.city.update(simDt, this.world, this.audio);
      this.world.update(simDt, GAME.time, this.sim.hero, this.audio, this._callbacks);
      this.combat.update(simDt, GAME.time);
      const aimDir = this.re.getAimForward(Scratch.v[45]);
      this.heroRig.updateVisuals(simDt, GAME.time, this.sim.hero, aimDir);
      this.re.updateCamera(rawDt, this.sim.hero, this.city.grid);
      this.re.updateSunShadowTarget(this.sim.hero.pos);

      const mph = this.sim.hero.vel.length() * 2.237;
      this.audio.updateWind(mph);
      this._updateHUD(rawDt, mph);
    } else {
      this.re.updateCamera(rawDt, this.sim.hero, this.city.grid);
    }

    this.atmo.update(GAME.time, this.re.camera.position);
    this.re.render();

    const frameMs = performance.now() - frameStart;
    if (frameMs > 28) setTimeout(() => requestAnimationFrame((n) => this._loop(n)), 4);
    else requestAnimationFrame((n) => this._loop(n));
  }
}

window.__CEL_APP__ = new GameApplication();

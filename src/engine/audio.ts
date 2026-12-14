/**
 * Layered cinematic Web Audio API sound engine for The Celestial Cel.
 * Uses filtered pink/white noise transients, warm soft-clipped sub-bass impacts,
 * inharmonic metallic bell partials, pitch/filter micro-variation, and per-SFX
 * anti-spam cooldowns so repeated combat and traversal actions always feel rich.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private driveShaper: WaveShaperNode | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  // Continuous loop nodes
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private laserGain: GainNode | null = null;
  private laserSubOsc: OscillatorNode | null = null;
  private laserMidOsc: OscillatorNode | null = null;
  private laserFilter: BiquadFilterNode | null = null;
  private chargeGain: GainNode | null = null;
  private chargeOsc: OscillatorNode | null = null;

  // 240-mode calm procedural space & planet ambient drone bank
  private spaceAmbGain: GainNode | null = null;
  private spaceAmbFilter: BiquadFilterNode | null = null;
  private spaceAmbOscs: OscillatorNode[] = [];
  private spaceAmbLfo: OscillatorNode | null = null;
  private spaceAmbLfoGain: GainNode | null = null;
  private lastSpaceProfileKey = '';
  private deathActiveUntil = 0;

  // Per-cue anti-spam timestamp registry (seconds in AudioContext time)
  private lastCueTime = new Map<string, number>();

  public muted = false;
  private initialized = false;

  private canPlay(cue: string, minGapSec: number): boolean {
    if (!this.ctx || !this.masterGain || this.muted) return false;
    const now = this.ctx.currentTime;
    const prev = this.lastCueTime.get(cue) ?? -999;
    if (now - prev < minGapSec) return false;
    this.lastCueTime.set(cue, now);
    return true;
  }

  private makeSoftClipCurve(amount = 2.4): Float32Array<ArrayBuffer> {
    const samples = 512;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
    }
    return curve;
  }

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;
      comp.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.48;
      master.connect(comp);
      this.masterGain = master;

      // Subtle warm analog saturation bus for punches, explosions, and booms
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.makeSoftClipCurve(2.2);
      shaper.oversample = '2x';
      const shaperGain = ctx.createGain();
      shaperGain.gain.value = 0.85;
      shaper.connect(shaperGain);
      shaperGain.connect(master);
      this.driveShaper = shaper;

      // Generate reusable 2.5-second white & Paul-Kellet pink noise buffers
      const bufSize = Math.floor(ctx.sampleRate * 2.5);
      const whiteBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const pinkBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const wData = whiteBuf.getChannelData(0);
      const pData = pinkBuf.getChannelData(0);

      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        wData[i] = white;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        pData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11));
        b6 = white * 0.115926;
      }
      this.whiteNoiseBuffer = whiteBuf;
      this.pinkNoiseBuffer = pinkBuf;

      // Warm aerodynamic wind rush loop (pink noise)
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = pinkBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 260;
      windFilter.Q.value = 1.1;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.018;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Realistic rainfall ambience (high-shelved pink noise)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = pinkBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 2600;
      rainFilter.Q.value = 0.65;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);
      rainSrc.start();
      this.rainGain = rainGain;

      // Cinematic Plasma Laser Beam Loop (deep resonant hum + sizzling filtered plasma air)
      const lSub = ctx.createOscillator();
      lSub.type = 'sine';
      lSub.frequency.value = 68;
      const lMid = ctx.createOscillator();
      lMid.type = 'triangle';
      lMid.frequency.value = 136.5;
      const lNoise = ctx.createBufferSource();
      lNoise.buffer = pinkBuf;
      lNoise.loop = true;
      const lNoiseGain = ctx.createGain();
      lNoiseGain.gain.value = 0.55;
      lNoise.connect(lNoiseGain);

      const lFilter = ctx.createBiquadFilter();
      lFilter.type = 'lowpass';
      lFilter.frequency.value = 1280;
      lFilter.Q.value = 3.2;

      const lGain = ctx.createGain();
      lGain.gain.value = 0;
      lSub.connect(lFilter);
      lMid.connect(lFilter);
      lNoiseGain.connect(lFilter);
      lFilter.connect(lGain);
      lGain.connect(shaper);
      lSub.start();
      lMid.start();
      lNoise.start();
      this.laserSubOsc = lSub;
      this.laserMidOsc = lMid;
      this.laserFilter = lFilter;
      this.laserGain = lGain;

      // Smooth kinetic charge sub-hum
      const cOsc = ctx.createOscillator();
      cOsc.type = 'sine';
      cOsc.frequency.value = 62;
      const cFilter = ctx.createBiquadFilter();
      cFilter.type = 'lowpass';
      cFilter.frequency.value = 380;
      const cGain = ctx.createGain();
      cGain.gain.value = 0;
      cOsc.connect(cFilter);
      cFilter.connect(cGain);
      cGain.connect(master);
      cOsc.start();
      this.chargeOsc = cOsc;
      this.chargeGain = cGain;

      // Calm Space & Planetary Ambient Soundscape Synth (3 warm harmonic pads + sub breath)
      const sFilter = ctx.createBiquadFilter();
      sFilter.type = 'lowpass';
      sFilter.frequency.value = 540;
      sFilter.Q.value = 1.6;
      const sGain = ctx.createGain();
      sGain.gain.value = 0;
      sFilter.connect(sGain);
      sGain.connect(master);

      const sLfo = ctx.createOscillator();
      sLfo.type = 'sine';
      sLfo.frequency.value = 0.14;
      const sLfoGain = ctx.createGain();
      sLfoGain.gain.value = 120;
      sLfo.connect(sLfoGain);
      sLfoGain.connect(sFilter.frequency);
      sLfo.start();

      const ambOscs: OscillatorNode[] = [];
      const baseWaves: OscillatorType[] = ['sine', 'triangle', 'sine', 'sine'];
      const initFreqs = [65.41, 98.0, 146.83, 196.0];
      for (let i = 0; i < baseWaves.length; i++) {
        const o = ctx.createOscillator();
        o.type = baseWaves[i];
        o.frequency.value = initFreqs[i];
        const og = ctx.createGain();
        og.gain.value = i === 0 ? 0.34 : i === 1 ? 0.24 : i === 2 ? 0.18 : 0.12;
        o.connect(og);
        og.connect(sFilter);
        o.start();
        ambOscs.push(o);
      }
      this.spaceAmbFilter = sFilter;
      this.spaceAmbGain = sGain;
      this.spaceAmbOscs = ambOscs;
      this.spaceAmbLfo = sLfo;
      this.spaceAmbLfoGain = sLfoGain;

      this.initialized = true;
    } catch {
      // Audio unavailable in headless environments
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.48, this.ctx.currentTime, 0.04);
    }
  }

  public updateContinuous(
    speed: number,
    rainIntensity: number,
    laserActive: boolean,
    paused: boolean,
    chargePct = 0,
  ): void {
    if (!this.ctx || !this.initialized) return;
    const now = this.ctx.currentTime;

    if (paused) {
      this.windGain?.gain.setTargetAtTime(0, now, 0.08);
      this.rainGain?.gain.setTargetAtTime(0, now, 0.08);
      this.laserGain?.gain.setTargetAtTime(0, now, 0.05);
      this.chargeGain?.gain.setTargetAtTime(0, now, 0.04);
      this.spaceAmbGain?.gain.setTargetAtTime(0, now, 0.12);
      return;
    }

    const duckMult = now < this.deathActiveUntil ? 0.18 : 1.0;
    const windAmt = Math.min(0.26, 0.012 + (speed / 82) * 0.22) * duckMult;
    this.windGain?.gain.setTargetAtTime(windAmt, now, 0.08);
    this.windFilter?.frequency.setTargetAtTime(210 + Math.min(1600, speed * 20), now, 0.08);

    this.rainGain?.gain.setTargetAtTime(rainIntensity * 0.16 * duckMult, now, 0.15);

    if (this.chargeGain && this.chargeOsc) {
      const charging = chargePct > 0.05;
      this.chargeGain.gain.setTargetAtTime(charging ? 0.06 + chargePct * 0.12 : 0, now, 0.03);
      if (charging) {
        this.chargeOsc.frequency.setTargetAtTime(58 + chargePct * 140, now, 0.03);
      }
    }

    if (this.laserGain && this.laserFilter && this.laserSubOsc && this.laserMidOsc) {
      this.laserGain.gain.setTargetAtTime(laserActive ? 0.28 : 0, now, 0.035);
      if (laserActive) {
        const wobble = Math.sin(now * 21) * 6;
        this.laserSubOsc.frequency.setTargetAtTime(66 + wobble, now, 0.025);
        this.laserMidOsc.frequency.setTargetAtTime(134 - wobble * 1.1, now, 0.025);
        this.laserFilter.frequency.setTargetAtTime(1080 + Math.sin(now * 16) * 260, now, 0.03);
      }
    }
  }

  private playSubPunch(
    freqStart: number,
    freqEnd: number,
    dur: number,
    vol: number,
    delay = 0,
    driven = true,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const jitter = 0.94 + Math.random() * 0.12;
    osc.frequency.setValueAtTime(Math.max(24, freqStart * jitter), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(18, freqEnd * jitter), now + dur);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + Math.min(0.008, dur * 0.12));
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    osc.connect(g);
    g.connect(driven && this.driveShaper ? this.driveShaper : this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  private playFilteredNoise(
    dur: number,
    freqStart: number,
    freqEnd: number,
    filterType: BiquadFilterType,
    vol: number,
    opts?: { q?: number; pink?: boolean; delay?: number; attack?: number; driven?: boolean },
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const buf = opts?.pink === false ? this.whiteNoiseBuffer : this.pinkNoiseBuffer;
    if (!buf) return;
    const now = this.ctx.currentTime + (opts?.delay ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Start at random offset into the 2.5s buffer so consecutive hits never repeat the same grain
    const offset = Math.random() * Math.max(0.1, buf.duration - dur - 0.1);

    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    const jitter = 0.9 + Math.random() * 0.2;
    f.frequency.setValueAtTime(Math.max(30, freqStart * jitter), now);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd * jitter), now + dur);
    if (opts?.q) f.Q.value = opts.q;

    const g = this.ctx.createGain();
    const atk = opts?.attack ?? Math.min(0.012, dur * 0.15);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + atk);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    src.connect(f);
    f.connect(g);
    g.connect(opts?.driven && this.driveShaper ? this.driveShaper : this.masterGain);
    src.start(now, offset, dur + 0.04);
  }

  private playMetallicPartial(
    freq: number,
    dur: number,
    vol: number,
    delay = 0,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const jitter = 0.97 + Math.random() * 0.06;
    osc.frequency.setValueAtTime(freq * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(freq * jitter * 0.94, now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  public playFootstep(): void {
    if (!this.canPlay('step', 0.11)) return;
    this.playSubPunch(92, 42, 0.055, 0.08, 0, false);
    this.playFilteredNoise(0.05, 760, 240, 'bandpass', 0.06, { q: 1.2, pink: true });
  }

  public playJump(charged = false): void {
    if (!this.canPlay('jump', 0.12)) return;
    if (charged) {
      this.playSubPunch(115, 36, 0.24, 0.34, 0, true);
      this.playFilteredNoise(0.28, 320, 1450, 'bandpass', 0.24, { q: 1.3, pink: true });
      this.playFilteredNoise(0.18, 1800, 620, 'lowpass', 0.14, { delay: 0.03 });
    } else {
      this.playSubPunch(104, 48, 0.11, 0.16, 0, false);
      this.playFilteredNoise(0.14, 480, 1180, 'bandpass', 0.12, { q: 1.1, pink: true });
    }
  }

  public playWebZip(): void {
    if (!this.canPlay('web', 0.14)) return;
    // Taut cable whip + crisp aerodynamic snap
    this.playFilteredNoise(0.13, 2800, 920, 'bandpass', 0.18, { q: 2.4, pink: false });
    this.playFilteredNoise(0.16, 950, 340, 'bandpass', 0.14, { q: 1.2, pink: true, delay: 0.015 });
    this.playMetallicPartial(640, 0.09, 0.06);
  }

  public playSonicBoom(): void {
    if (!this.canPlay('boom', 0.25)) return;
    // Dual-stage aerodynamic shockwave cone
    this.playFilteredNoise(0.06, 2200, 480, 'bandpass', 0.32, { q: 0.9, pink: false, driven: true });
    this.playSubPunch(96, 22, 0.46, 0.52, 0, true);
    this.playFilteredNoise(0.42, 680, 130, 'lowpass', 0.36, { delay: 0.015, pink: true, driven: true });
  }

  public playWarpDodge(): void {
    if (!this.canPlay('warp', 0.14)) return;
    this.playSubPunch(130, 44, 0.16, 0.2, 0, false);
    this.playFilteredNoise(0.2, 1600, 320, 'bandpass', 0.18, { q: 2.6, pink: true });
    this.playMetallicPartial(420, 0.15, 0.07, 0.01);
  }

  public playMelee(comboStep: number): void {
    if (!this.canPlay('melee', 0.09)) return;
    const heavy = comboStep >= 3;
    // Visceral martial impact: deep body sub-thump + tight percussive crack + fast air whoosh
    this.playSubPunch(heavy ? 128 : 112 + comboStep * 8, heavy ? 28 : 38, heavy ? 0.22 : 0.14, heavy ? 0.44 : 0.3, 0, true);
    this.playFilteredNoise(heavy ? 0.16 : 0.09, heavy ? 1650 : 1280, 340, 'bandpass', heavy ? 0.28 : 0.19, {
      q: 1.5,
      pink: true,
      driven: true,
    });
    this.playFilteredNoise(0.07, 680, 260, 'bandpass', 0.12, { q: 1.1, pink: true });
  }

  public playParryClang(): void {
    if (!this.canPlay('parry', 0.14)) return;
    // Layered inharmonic steel ring + spark transient
    this.playFilteredNoise(0.065, 4200, 1600, 'highpass', 0.2, { pink: false });
    this.playSubPunch(180, 72, 0.12, 0.2, 0, true);
    const root = 620 + Math.random() * 55;
    this.playMetallicPartial(root, 0.34, 0.18);
    this.playMetallicPartial(root * 1.414, 0.28, 0.13);
    this.playMetallicPartial(root * 2.18, 0.22, 0.09);
    this.playMetallicPartial(root * 2.91, 0.16, 0.05);
  }

  public playBioSlam(): void {
    if (!this.canPlay('bioslam', 0.2)) return;
    // Tectonic ground crater impact
    this.playSubPunch(102, 20, 0.62, 0.56, 0, true);
    this.playFilteredNoise(0.11, 2400, 420, 'bandpass', 0.34, { q: 1.0, pink: false, driven: true });
    this.playFilteredNoise(0.55, 580, 110, 'lowpass', 0.42, { delay: 0.02, pink: true, driven: true });
  }

  public playDevastator(): void {
    if (!this.canPlay('devastator', 0.25)) return;
    // Rising subterranean seismic crack + crystalline obsidian spike eruption
    this.playSubPunch(84, 24, 0.68, 0.5, 0, true);
    this.playFilteredNoise(0.52, 420, 1680, 'bandpass', 0.32, { q: 1.8, pink: true, driven: true });
    this.playFilteredNoise(0.32, 3200, 900, 'bandpass', 0.2, { delay: 0.06, q: 2.2, pink: false });
    this.playMetallicPartial(520, 0.3, 0.09, 0.05);
    this.playMetallicPartial(840, 0.26, 0.07, 0.09);
  }

  public playExplosion(): void {
    if (!this.canPlay('explosion', 0.14)) return;
    // Sharp supersonic crack + chest-rattling sub boom + rolling fireball rumble
    this.playFilteredNoise(0.055, 2900, 620, 'bandpass', 0.34, { q: 0.9, pink: false, driven: true });
    this.playSubPunch(86, 19, 0.65, 0.54, 0.008, true);
    this.playFilteredNoise(0.72, 520, 95, 'lowpass', 0.44, { delay: 0.02, pink: true, driven: true });
  }

  public playBuildingSmash(): void {
    if (!this.canPlay('bsmash', 0.14)) return;
    // High-speed flight concrete breach + shattering curtain-wall glass cascade
    this.playSubPunch(108, 26, 0.38, 0.48, 0, true);
    this.playFilteredNoise(0.36, 740, 160, 'lowpass', 0.38, { pink: true, driven: true });
    this.playFilteredNoise(0.18, 4600, 1900, 'bandpass', 0.22, { q: 1.8, pink: false, delay: 0.02 });
    this.playMetallicPartial(2480, 0.11, 0.06, 0.015);
    this.playMetallicPartial(3310, 0.09, 0.05, 0.045);
    this.playMetallicPartial(1960, 0.13, 0.05, 0.07);
  }

  public playBuildingCollapse(): void {
    if (!this.canPlay('collapse', 0.4)) return;
    // Deep structural steel groan + cascading masonry avalanche
    this.playSubPunch(62, 18, 1.25, 0.5, 0, true);
    this.playFilteredNoise(1.25, 340, 75, 'lowpass', 0.46, { pink: true, driven: true });
    this.playFilteredNoise(0.75, 920, 220, 'bandpass', 0.24, { delay: 0.14, q: 1.1, pink: true });
    this.playFilteredNoise(0.55, 2600, 780, 'bandpass', 0.14, { delay: 0.22, q: 1.4, pink: false });
  }

  public playHurt(): void {
    if (!this.canPlay('hurt', 0.16)) return;
    // Heavy muffled visceral body impact (no harsh buzz)
    this.playSubPunch(96, 36, 0.18, 0.34, 0, true);
    this.playFilteredNoise(0.12, 480, 140, 'lowpass', 0.22, { pink: true });
  }

  public playTelegraph(isBlue: boolean): void {
    if (!this.canPlay('telegraph', 0.32)) return;
    // Subtle cinematic harmonic glint instead of harsh alarm beep
    const f = isBlue ? 528 : 310;
    this.playMetallicPartial(f, 0.22, 0.09);
    this.playMetallicPartial(f * (isBlue ? 1.5 : 1.18), 0.18, 0.06, 0.03);
  }

  /** Short, warm glassy UI tick: quiet enough for repeated taps, never a harsh beep. */
  public playUiClick(): void {
    if (!this.canPlay('ui_click', 0.06)) return;
    const base = 760 + Math.random() * 55;
    this.playMetallicPartial(base, 0.05, 0.032);
    this.playMetallicPartial(base * 1.5, 0.038, 0.018, 0.006);
    this.playFilteredNoise(0.022, 3600, 1800, 'highpass', 0.035, {
      q: 1.1,
      pink: false,
      attack: 0.002,
    });
  }

  public playThunder(): void {
    if (!this.canPlay('thunder', 1.2)) return;
    this.playFilteredNoise(0.24, 1500, 320, 'bandpass', 0.26, { q: 0.9, pink: false });
    this.playSubPunch(68, 20, 1.4, 0.44, 0.06, true);
    this.playFilteredNoise(1.65, 260, 68, 'lowpass', 0.46, { delay: 0.08, pink: true, driven: true });
  }

  public playCrowdPanic(): void {
    // Heavily rate-limited distant atmospheric reaction so it never gets annoying
    if (!this.canPlay('crowd', 2.4)) return;
    this.playFilteredNoise(0.26, 980, 520, 'bandpass', 0.055, { q: 2.2, pink: true });
  }

  public playHealPulse(): void {
    if (!this.canPlay('heal', 0.42)) return;
    // Serene resonant harmonic sanctuary swell
    this.playMetallicPartial(396, 0.55, 0.08);
    this.playMetallicPartial(594, 0.48, 0.06, 0.04);
    this.playMetallicPartial(792, 0.42, 0.04, 0.08);
    this.playFilteredNoise(0.38, 920, 1640, 'bandpass', 0.05, { q: 2.4, pink: true, attack: 0.1 });
  }

  public playTelekinesisGrab(): void {
    if (!this.canPlay('tk_grab', 0.22)) return;
    // Deep gravitic vacuum lock-on
    this.playSubPunch(54, 96, 0.28, 0.34, 0, true);
    this.playFilteredNoise(0.3, 280, 920, 'bandpass', 0.18, { q: 2.8, pink: true, attack: 0.05 });
    this.playMetallicPartial(240, 0.26, 0.08, 0.02);
  }

  public playTelekinesisThrow(): void {
    if (!this.canPlay('tk_throw', 0.18)) return;
    // Explosive gravitic railgun hurl
    this.playSubPunch(145, 24, 0.36, 0.48, 0, true);
    this.playFilteredNoise(0.28, 2200, 260, 'bandpass', 0.32, { q: 1.4, pink: false, driven: true });
    this.playFilteredNoise(0.36, 620, 140, 'lowpass', 0.28, { delay: 0.02, pink: true });
  }

  public updateSpaceAmbience(
    active: boolean,
    profile: { id: string; kind: string; name: string },
    isDarkCel: boolean,
  ): void {
    if (!this.ctx || !this.initialized || !this.spaceAmbGain || !this.spaceAmbFilter) return;
    const now = this.ctx.currentTime;
    if (!active || this.muted || now < this.deathActiveUntil) {
      this.spaceAmbGain.gain.setTargetAtTime(0, now, 0.35);
      return;
    }

    const key = `${profile.id}|${profile.kind}|${isDarkCel ? 1 : 0}`;
    if (key !== this.lastSpaceProfileKey) {
      this.lastSpaceProfileKey = key;
      // Hash string into 240 deterministic calm space/planet ambient vibe variations:
      // 12 tonal roots x 5 spectral timbres x 4 harmonic intervals = 240 distinct profiles
      let h = 2166136261;
      for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const mode240 = ((h >>> 0) % 240);
      const rootIdx = mode240 % 12;
      const timbreIdx = Math.floor(mode240 / 12) % 5;
      const textureIdx = Math.floor(mode240 / 60) % 4;

      // Deep C2..B2 cosmic drone base frequencies, darker/lower near black holes or Dark Cel
      const semitoneBase = 55 * Math.pow(2, (rootIdx - (isDarkCel ? 3 : 0)) / 12);
      const intervalSets = [
        [1.0, 1.5, 2.0, 2.25],     // Open cosmic fifth + ninth shimmer
        [1.0, 1.498, 2.0, 3.0],    // Deep starfield suspended octave
        [1.0, 1.189, 1.5, 2.378],  // Quiet minor seventh planetary drift
        [1.0, 1.335, 2.0, 2.67],   // Dreamy Lydian/Quartal ice giant aura
      ];
      const ratios = intervalSets[textureIdx];
      const cutoffs = [340, 480, 660, 860, 1120];
      const lfoRates = [0.06, 0.095, 0.14, 0.21];

      const isStarOrVolcanic = profile.kind === 'star' || profile.kind === 'pyros' || profile.kind === 'io';
      const isBlackHole = profile.kind === 'blackhole' || profile.kind === 'pulsar';
      const rootFreq = isBlackHole ? semitoneBase * 0.72 : isStarOrVolcanic ? semitoneBase * 1.12 : semitoneBase;

      this.spaceAmbOscs.forEach((osc, idx) => {
        const ratio = ratios[idx] ?? 1;
        osc.frequency.setTargetAtTime(Math.max(28, rootFreq * ratio), now, 0.85);
      });
      this.spaceAmbFilter.frequency.setTargetAtTime(
        cutoffs[timbreIdx] * (isStarOrVolcanic ? 1.28 : isBlackHole ? 0.75 : 1.0),
        now,
        0.9,
      );
      this.spaceAmbLfo?.frequency.setTargetAtTime(lfoRates[textureIdx] * (isBlackHole ? 1.5 : 1.0), now, 0.8);
      this.spaceAmbLfoGain?.gain.setTargetAtTime(85 + timbreIdx * 34, now, 0.8);
    }

    // Lush, clearly audible yet calm cosmic vibe presence
    this.spaceAmbGain.gain.setTargetAtTime(0.24, now, 0.65);
  }

  private deathCleanup: (() => void) | null = null;

  public playDeathTheme(): void {
    this.stopDeathTheme();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.deathActiveUntil = now + 4.3;

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.linearRampToValueAtTime(1.42, now + 0.22);
    bus.gain.exponentialRampToValueAtTime(0.44, now + 4.0);
    bus.connect(this.masterGain);

    const oscs: OscillatorNode[] = [];
    // Deep cinematic tragic chord + prominent falling chimes for Fallen sequence
    const padFreqs = [82.41, 110, 164.81, 220, 261.63]; // E2, A2, E3, A3, C4
    for (let i = 0; i < padFreqs.length; i++) {
      const f = padFreqs[i];
      const o = ctx.createOscillator();
      o.type = i === 0 ? 'triangle' : 'sine';
      o.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.42 : 0.34;
      o.connect(g);
      g.connect(bus);
      o.start(now);
      o.stop(now + 4.2);
      oscs.push(o);
    }

    const notes = [440, 349.23, 329.63, 261.63, 220, 164.81]; // A4 -> F4 -> E4 -> C4 -> A3 -> E3
    notes.forEach((f, idx) => {
      const t = now + idx * 0.44;
      const bell = ctx.createOscillator();
      bell.type = 'triangle';
      bell.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.48, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1750;
      bell.connect(lp);
      lp.connect(g);
      g.connect(bus);
      bell.start(t);
      bell.stop(t + 1.2);
      oscs.push(bell);
    });

    this.deathCleanup = () => {
      this.deathActiveUntil = 0;
      try {
        const stopAt = ctx.currentTime;
        bus.gain.cancelScheduledValues(stopAt);
        bus.gain.setTargetAtTime(0.0001, stopAt, 0.06);
        for (const o of oscs) {
          try {
            o.stop(stopAt + 0.18);
          } catch {
            // Already stopped
          }
        }
      } catch {
        // Ignore teardown errors
      }
      this.deathCleanup = null;
    };
  }

  public stopDeathTheme(): void {
    this.deathActiveUntil = 0;
    if (this.deathCleanup) {
      this.deathCleanup();
    }
  }

  public dispose(): void {
    this.stopDeathTheme();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

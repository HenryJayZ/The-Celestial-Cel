/**
 * Full procedural Web Audio API soundscape for The Amazing Cel: Apex Villain.
 * Unlocked safely on first pointer/key interaction with master DynamicsCompressor.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous loop nodes
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private laserGain: GainNode | null = null;
  private laserOsc1: OscillatorNode | null = null;
  private laserOsc2: OscillatorNode | null = null;
  private laserFilter: BiquadFilterNode | null = null;
  private chargeGain: GainNode | null = null;
  private chargeOsc: OscillatorNode | null = null;

  public muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 6;
      comp.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(comp);
      this.masterGain = master;

      // Generate reusable 2-second filtered noise buffer
      const bufSize = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Ambient Wind & Speed Rush Loop
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 320;
      windFilter.Q.value = 1.4;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.02;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Rain Ambience Loop
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = buf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1900;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);
      rainSrc.start();
      this.rainGain = rainGain;

      // Twin Laser Eyes Continuous Sizzling Beam Loop
      const lOsc1 = ctx.createOscillator();
      lOsc1.type = 'sawtooth';
      lOsc1.frequency.value = 132;
      const lOsc2 = ctx.createOscillator();
      lOsc2.type = 'triangle';
      lOsc2.frequency.value = 267;
      const lFilter = ctx.createBiquadFilter();
      lFilter.type = 'bandpass';
      lFilter.frequency.value = 920;
      lFilter.Q.value = 2.2;
      const lGain = ctx.createGain();
      lGain.gain.value = 0;
      lOsc1.connect(lFilter);
      lOsc2.connect(lFilter);
      lFilter.connect(lGain);
      lGain.connect(master);
      lOsc1.start();
      lOsc2.start();
      this.laserOsc1 = lOsc1;
      this.laserOsc2 = lOsc2;
      this.laserFilter = lFilter;
      this.laserGain = lGain;

      // Prototype 2 Jump Charge Kinetic Rising Hum
      const cOsc = ctx.createOscillator();
      cOsc.type = 'triangle';
      cOsc.frequency.value = 88;
      const cGain = ctx.createGain();
      cGain.gain.value = 0;
      cOsc.connect(cGain);
      cGain.connect(master);
      cOsc.start();
      this.chargeOsc = cOsc;
      this.chargeGain = cGain;

      this.initialized = true;
    } catch {
      // Audio unavailable in headless environments
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.42, this.ctx.currentTime, 0.04);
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
      return;
    }

    const windAmt = Math.min(0.28, 0.015 + (speed / 75) * 0.24);
    this.windGain?.gain.setTargetAtTime(windAmt, now, 0.08);
    this.windFilter?.frequency.setTargetAtTime(240 + Math.min(1800, speed * 24), now, 0.08);

    this.rainGain?.gain.setTargetAtTime(rainIntensity * 0.13, now, 0.15);

    if (this.chargeGain && this.chargeOsc) {
      const charging = chargePct > 0.05;
      this.chargeGain.gain.setTargetAtTime(charging ? 0.07 + chargePct * 0.11 : 0, now, 0.03);
      if (charging) {
        this.chargeOsc.frequency.setTargetAtTime(92 + chargePct * 240, now, 0.03);
      }
    }

    if (this.laserGain && this.laserFilter && this.laserOsc1 && this.laserOsc2) {
      this.laserGain.gain.setTargetAtTime(laserActive ? 0.26 : 0, now, 0.03);
      if (laserActive) {
        const wobble = Math.sin(now * 28) * 18;
        this.laserOsc1.frequency.setTargetAtTime(138 + wobble, now, 0.02);
        this.laserOsc2.frequency.setTargetAtTime(276 - wobble * 1.3, now, 0.02);
        this.laserFilter.frequency.setTargetAtTime(1150 + Math.sin(now * 19) * 320, now, 0.03);
      }
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    dur: number,
    type: OscillatorType,
    vol: number,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    const jitter = 0.94 + Math.random() * 0.12;
    osc.frequency.setValueAtTime(freqStart * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(22, freqEnd * jitter), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playNoise(dur: number, filterFreq: number, filterType: BiquadFilterType, vol: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(filterFreq, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  public playFootstep(): void {
    this.playNoise(0.055, 420, 'lowpass', 0.08);
  }

  public playJump(charged = false): void {
    this.playTone(charged ? 150 : 190, charged ? 540 : 380, charged ? 0.24 : 0.14, 'triangle', charged ? 0.22 : 0.14);
    if (charged) this.playNoise(0.18, 900, 'bandpass', 0.14);
  }

  public playWebZip(): void {
    this.playTone(720, 260, 0.16, 'sawtooth', 0.11);
    this.playNoise(0.12, 2400, 'highpass', 0.1);
  }

  public playSonicBoom(): void {
    this.playTone(115, 28, 0.42, 'sine', 0.38);
    this.playNoise(0.32, 650, 'lowpass', 0.34);
  }

  public playWarpDodge(): void {
    this.playTone(620, 140, 0.22, 'sine', 0.2);
    this.playTone(210, 880, 0.18, 'triangle', 0.14);
  }

  public playMelee(comboStep: number): void {
    const base = 170 + comboStep * 45;
    this.playTone(base, 58, 0.14, 'sawtooth', 0.22);
    this.playNoise(0.1, 1200, 'bandpass', 0.16);
  }

  public playParryClang(): void {
    this.playTone(1180, 740, 0.28, 'triangle', 0.28);
    this.playTone(1760, 1420, 0.22, 'sine', 0.2);
  }

  public playBioSlam(): void {
    this.playTone(95, 24, 0.55, 'sine', 0.44);
    this.playNoise(0.45, 520, 'lowpass', 0.36);
  }

  public playDevastator(): void {
    this.playTone(220, 42, 0.65, 'sawtooth', 0.34);
    this.playTone(880, 240, 0.45, 'triangle', 0.22);
    this.playNoise(0.5, 1600, 'bandpass', 0.3);
  }

  public playExplosion(): void {
    this.playTone(82, 22, 0.6, 'sine', 0.42);
    this.playNoise(0.55, 420, 'lowpass', 0.38);
  }

  public playBuildingCollapse(): void {
    this.playTone(65, 20, 1.1, 'sawtooth', 0.36);
    this.playNoise(1.05, 260, 'lowpass', 0.4);
  }

  public playHurt(): void {
    this.playTone(145, 55, 0.22, 'sawtooth', 0.26);
  }

  public playTelegraph(isBlue: boolean): void {
    this.playTone(isBlue ? 640 : 320, isBlue ? 980 : 190, 0.18, 'sine', 0.14);
  }

  public playThunder(): void {
    this.playTone(72, 24, 1.35, 'sawtooth', 0.34);
    this.playNoise(1.45, 220, 'lowpass', 0.42);
    this.playNoise(0.28, 1200, 'bandpass', 0.2);
  }

  public playCrowdPanic(): void {
    this.playTone(540, 380, 0.16, 'triangle', 0.08);
    this.playNoise(0.24, 1400, 'bandpass', 0.06);
  }

  public dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

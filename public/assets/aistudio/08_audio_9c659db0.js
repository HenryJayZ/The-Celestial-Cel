// Zero-Asset Pure Web Audio API Synthesizer

class WebAudioSynth {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.windFilter = null;
    this.windGain = null;
    this.noiseBuffer = null;
    this.slowMoActive = false;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = GAME.audioMuted ? 0 : 0.42;

    this.globalFilter = this.ctx.createBiquadFilter();
    this.globalFilter.type = 'lowpass';
    this.globalFilter.frequency.value = 18000;

    this.master.connect(this.globalFilter);
    this.globalFilter.connect(this.ctx.destination);

    // Pre-generate 2 seconds of white noise buffer for wind, thwip & hydrant
    const sr = this.ctx.sampleRate;
    const len = sr * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Continuous velocity-scaled rushing wind
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 320;
    this.windFilter.Q.value = 1.6;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0;

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    windSrc.start();

    GAME.audioUnlocked = true;
  }

  setMuted(muted) {
    GAME.audioMuted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  setSlowMo(on) {
    this.slowMoActive = on;
    if (!this.ctx || !this.globalFilter) return;
    const t = this.ctx.currentTime;
    this.globalFilter.frequency.setTargetAtTime(on ? 420 : 18000, t, 0.08);
    if (on) {
      // Sub-bass bullet-time drop
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, t);
      osc.frequency.exponentialRampToValueAtTime(38, t + 0.55);
      g.gain.setValueAtTime(0.45, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(t); osc.stop(t + 0.68);
    }
  }

  updateWind(speedMph, isDiving) {
    if (!this.ctx || !this.windGain || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const norm = clamp(speedMph / 120, 0, 1);
    const targetGain = norm * norm * (isDiving ? 0.34 : 0.22);
    const targetFreq = 260 + norm * (isDiving ? 1400 : 950);
    this.windGain.gain.setTargetAtTime(targetGain, t, 0.08);
    this.windFilter.frequency.setTargetAtTime(targetFreq, t, 0.08);
  }

  playThwip() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;

    // Crisp noise transient + high-velocity downward chirp
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3200, t);
    bp.frequency.exponentialRampToValueAtTime(950, t + 0.09);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.45, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    nSrc.connect(bp); bp.connect(ng); ng.connect(this.master);
    nSrc.start(t); nSrc.stop(t + 0.1);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1350, t);
    osc.frequency.exponentialRampToValueAtTime(220, t + 0.075);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.28, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(og); og.connect(this.master);
    osc.start(t); osc.stop(t + 0.085);
  }

  playWindBurst() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(480, t);
    f.frequency.exponentialRampToValueAtTime(1100, t + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    nSrc.connect(f); f.connect(g); g.connect(this.master);
    nSrc.start(t); nSrc.stop(t + 0.27);
  }

  playSlingshotBoom() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.32);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.36);
  }

  playHorn(isBus = false) {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const freqs = isBus ? [196, 247] : [415, 523];
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1400;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.02);
      g.gain.setValueAtTime(0.09, t + 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(lp); lp.connect(g); g.connect(this.master);
      osc.start(t); osc.stop(t + 0.23);
    }
  }

  playHydrant() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    nSrc.connect(hp); hp.connect(g); g.connect(this.master);
    nSrc.start(t); nSrc.stop(t + 0.5);
  }

  playCameraFlash() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2400, t);
    osc.frequency.exponentialRampToValueAtTime(900, t + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.055);
  }

  playRingChime(combo = 1) {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const base = 523.25 * Math.pow(1.05946, Math.min(combo, 12));
    [base, base * 1.25].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + idx * 0.055);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, t + idx * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.055 + 0.25);
      osc.connect(g); g.connect(this.master);
      osc.start(t + idx * 0.055); osc.stop(t + idx * 0.055 + 0.26);
    });
  }

  playVictoryFanfare() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const notes = [261.63, 329.63, 392.0, 523.25];
    notes.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t + idx * 0.11);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, t + idx * 0.11);
      g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.11 + 0.65);
      osc.connect(g); g.connect(this.master);
      osc.start(t + idx * 0.11); osc.stop(t + idx * 0.11 + 0.68);
    });
  }
}

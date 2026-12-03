// Zero-Asset Pure Web Audio API Synthesizer (Combat, Glass Shatter, Superpowers & Swinging)

class WebAudioSynth {
  constructor() {
    this.ctx = null; this.master = null; this.globalFilter = null;
    this.windFilter = null; this.windGain = null; this.noiseBuffer = null;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = GAME.audioMuted ? 0 : 0.40;
    this.globalFilter = this.ctx.createBiquadFilter();
    this.globalFilter.type = 'lowpass';
    this.globalFilter.frequency.value = 18000;
    this.master.connect(this.globalFilter);
    this.globalFilter.connect(this.ctx.destination);

    const sr = this.ctx.sampleRate, len = sr * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
    const d = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer; windSrc.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 300; this.windFilter.Q.value = 1.5;
    this.windGain = this.ctx.createGain(); this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter); this.windFilter.connect(this.windGain); this.windGain.connect(this.master);
    windSrc.start();
    GAME.audioUnlocked = true;
  }

  setMuted(muted) {
    GAME.audioMuted = muted;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.40, this.ctx.currentTime, 0.04);
  }

  setSlowMo(on) {
    if (this.globalFilter && this.ctx) this.globalFilter.frequency.setTargetAtTime(on ? 450 : 18000, this.ctx.currentTime, 0.08);
  }

  updateWind(mph) {
    if (!this.ctx || !this.windGain || GAME.audioMuted) return;
    const n = clamp(mph / 120, 0, 1);
    this.windGain.gain.setTargetAtTime(n * n * 0.22, this.ctx.currentTime, 0.08);
    this.windFilter.frequency.setTargetAtTime(260 + n * 1000, this.ctx.currentTime, 0.08);
  }

  playThwip() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const ns = this.ctx.createBufferSource(); ns.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3000, t); bp.frequency.exponentialRampToValueAtTime(900, t + 0.09);
    const ng = this.ctx.createGain(); ng.gain.setValueAtTime(0.4, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    ns.connect(bp); bp.connect(ng); ng.connect(this.master);
    ns.start(t); ns.stop(t + 0.1);
  }

  playWindBurst() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const ns = this.ctx.createBufferSource(); ns.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(520, t); f.frequency.exponentialRampToValueAtTime(1100, t + 0.2);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    ns.connect(f); f.connect(g); g.connect(this.master);
    ns.start(t); ns.stop(t + 0.23);
  }

  playImpact() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(185, t); osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.42, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.15);
  }

  playGlassShatter() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const ns = this.ctx.createBufferSource(); ns.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    ns.connect(hp); hp.connect(g); g.connect(this.master);
    ns.start(t); ns.stop(t + 0.3);
  }

  playSlingshotBoom() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(); osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, t); osc.frequency.exponentialRampToValueAtTime(38, t + 0.34);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.38, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    osc.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.37);
  }

  playHorn(isBus = false) {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    for (const f of (isBus ? [196, 247] : [415, 523])) {
      const osc = this.ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.setValueAtTime(f, t);
      const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1300;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(lp); lp.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.21);
    }
  }

  playHydrant() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const ns = this.ctx.createBufferSource(); ns.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1900;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.26, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    ns.connect(hp); hp.connect(g); g.connect(this.master); ns.start(t); ns.stop(t + 0.46);
  }

  playRingChime(combo = 1) {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    const base = 523.25 * Math.pow(1.05946, Math.min(combo, 10));
    [base, base * 1.25].forEach((f, idx) => {
      const osc = this.ctx.createOscillator(); osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t + idx * 0.05);
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.16, t + idx * 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.05 + 0.22);
      osc.connect(g); g.connect(this.master); osc.start(t + idx * 0.05); osc.stop(t + idx * 0.05 + 0.23);
    });
  }

  playVictoryFanfare() {
    if (!this.ctx || GAME.audioMuted) return;
    const t = this.ctx.currentTime;
    [261.63, 329.63, 392, 523.25].forEach((f, i) => {
      const osc = this.ctx.createOscillator(); osc.type = 'triangle'; osc.frequency.setValueAtTime(f, t + i * 0.11);
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.22, t + i * 0.11); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.11 + 0.6);
      osc.connect(g); g.connect(this.master); osc.start(t + i * 0.11); osc.stop(t + i * 0.11 + 0.62);
    });
  }
}

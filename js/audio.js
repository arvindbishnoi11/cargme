// Synthesized audio (no external files): engine, skid, beeps, UI.
// Levels kept comfortable per platform guidelines.
export class AudioSys {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('cgp_muted') === '1';
    this.engine = null;
  }
  ensure() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);

      // engine: two detuned saws + lowpass, pitch by speed
      const g = this.ctx.createGain(); g.gain.value = 0.0;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 2;
      const o1 = this.ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 55;
      const o2 = this.ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 27.5;
      const og2 = this.ctx.createGain(); og2.gain.value = 0.4;
      o1.connect(f); o2.connect(og2); og2.connect(f);
      f.connect(g); g.connect(this.master);
      o1.start(); o2.start();
      this.engine = { o1, o2, g, f };

      // wind / rolling noise
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 1.5, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const nf = this.ctx.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 320;
      const ng = this.ctx.createGain(); ng.gain.value = 0;
      src.connect(nf); nf.connect(ng); ng.connect(this.master);
      src.start();
      this.noise = { src, ng, nf };
    } catch (e) { /* audio unavailable */ }
  }
  resume() { this.ensure(); if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setMuted(m) {
    this.muted = m;
    localStorage.setItem('cgp_muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }
  // speed 0..1, load 0..1
  engineState(speedT, load, offroad) {
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    const base = 42 + speedT * 130;
    this.engine.o1.frequency.setTargetAtTime(base, t, 0.05);
    this.engine.o2.frequency.setTargetAtTime(base / 2, t, 0.05);
    this.engine.f.frequency.setTargetAtTime(500 + speedT * 1900 + load * 500, t, 0.08);
    this.engine.g.gain.setTargetAtTime(0.05 + load * 0.075 + speedT * 0.03, t, 0.1);
    this.noise.ng.gain.setTargetAtTime((offroad ? 0.16 : 0.02) + speedT * 0.05, t, 0.1);
  }
  engineOff() {
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    this.engine.g.gain.setTargetAtTime(0, t, 0.15);
    this.noise.ng.gain.setTargetAtTime(0, t, 0.15);
  }
  skid(amount) {
    if (!this.ctx || this.skidG) return;
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.2;
    const g = this.ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start();
    this.skidG = g; this.skidF = f;
    this._skidSrc = src;
  }
  skidState(amount) {
    if (!this.skidG) return;
    const t = this.ctx.currentTime;
    this.skidG.gain.setTargetAtTime(Math.min(0.22, amount * 0.25), t, 0.05);
    this.skidF.frequency.setTargetAtTime(700 + amount * 500, t, 0.1);
  }
  beep(freq = 440, dur = 0.18, vol = 0.22, type = 'sine') {
    this.resume();
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    o.connect(g); g.connect(this.master);
    o.start(); o.stop(this.ctx.currentTime + dur + 0.02);
  }
}

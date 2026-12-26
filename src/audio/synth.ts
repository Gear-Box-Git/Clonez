/**
 * The mixer and the few building blocks every sound is made of. Works on any BaseAudioContext, so the
 * tools can render the real game audio offline and measure it.
 *
 *   effects ─────────────────────────────┐
 *   music ─ volume ─ sidechain ─ pause ──┴─ master ─ limiter ─ soft clip ─ out
 */
export type Wave = OscillatorType | 'hollow' | 'organ' | 'reed' | 'warm';

export interface Tone {
  t: number;
  /** Start pitch in Hz, and where it glides to. */
  f: number; to?: number; glide?: number;
  wave?: Wave;
  /** Attack, hold and decay in seconds. */
  a?: number; hold?: number; d: number;
  g: number;
  /** Vibrato: rate in Hz, depth as a share of the pitch, and how fast the depth dies away (0 = never). */
  vib?: [rate: number, depth: number, decay?: number];
  /** Frequency modulation: ratio, index, decay seconds. */
  fm?: [ratio: number, index: number, decay: number];
  /** Low-pass: start Hz, end Hz, seconds, resonance. */
  lp?: [from: number, to: number, time: number, q?: number];
}

export interface Hiss { t: number; d: number; g: number; a?: number; hold?: number; type?: BiquadFilterType; f: number; to?: number; q?: number }

export const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

const HARMONICS: Record<'hollow' | 'organ' | 'reed' | 'warm', number[]> = {
  hollow: [1, 0, 0.42, 0, 0.12, 0, 0.05],
  organ: [1, 0.6, 0.35, 0.25, 0, 0.12, 0, 0.1],
  reed: [0.7, 0.9, 0.75, 0.5, 0.42, 0.3, 0.2, 0.14, 0.1],
  warm: [1, 0.45, 0.2, 0.1, 0.04],
};

export class Synth {
  readonly sfx: GainNode;
  readonly music: GainNode;
  /** Send for distance and shine. */
  readonly room: GainNode;
  /** Replaced in tests, so renders repeat exactly. */
  rand: () => number = Math.random;
  private readonly side: GainNode;
  private readonly pause: BiquadFilterNode;
  private readonly pauseGain: GainNode;
  private readonly noise: AudioBuffer;
  private readonly waves = new Map<Wave, PeriodicWave>();
  private strips: { node: AudioNode; end: number }[] = [];
  private sideUntil = 0;

  constructor(readonly ctx: BaseAudioContext, readonly now: () => number = () => ctx.currentTime) {
    const c = ctx;
    this.sfx = c.createGain();
    this.music = c.createGain();
    this.side = c.createGain();
    this.pauseGain = c.createGain();
    this.pause = c.createBiquadFilter();
    this.pause.type = 'lowpass';
    this.pause.frequency.value = 20000;
    this.pause.Q.value = 0.3;
    const master = c.createGain();
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    // The compressor adds make-up gain of its own. Take it back out, then round off whatever still sticks out.
    const trim = c.createGain();
    trim.gain.value = 0.72;
    const clip = c.createWaveShaper();
    const n = 2049, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, k = 0.7, m = Math.abs(x);
      curve[i] = Math.sign(x) * (m < k ? m : k + (0.95 - k) * Math.tanh((m - k) / (0.95 - k)));
    }
    clip.curve = curve;
    this.music.connect(this.side).connect(this.pause).connect(this.pauseGain).connect(master);
    this.sfx.connect(master);
    master.connect(limiter).connect(trim).connect(clip).connect(c.destination);

    // White noise, used by drums, whooshes and poofs.
    const rate = c.sampleRate;
    let seed = 1234567;
    const white = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x3fffffff) - 1; };
    this.noise = c.createBuffer(1, rate * 2, rate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = white();
    // A small bright room.
    const len = Math.floor(rate * 1.1), ir = c.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < len; i++) { const x = i / len; low += (white() - low) * (0.75 - 0.6 * x); d[i] = low * (1 - x) ** 3.2 * Math.min(1, i / 200); }
    }
    const verb = c.createConvolver();
    verb.buffer = ir;
    this.room = c.createGain();
    this.room.connect(verb).connect(master);
  }

  // ---- Mix ---------------------------------------------------------------------
  /** Pull the music down for a moment so a big effect can speak. */
  dip(to: number, seconds: number, t = this.now()): void {
    if (t + seconds < this.sideUntil) return;
    this.sideUntil = t + seconds;
    const g = this.side.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(to, t, 0.03);
    g.setTargetAtTime(1, t + seconds, 0.25);
  }
  setPaused(on: boolean): void {
    const t = this.now();
    this.pause.frequency.cancelScheduledValues(t);
    this.pause.frequency.setTargetAtTime(on ? 500 : 20000, t, on ? 0.06 : 0.12);
    this.pauseGain.gain.cancelScheduledValues(t);
    this.pauseGain.gain.setTargetAtTime(on ? 0.5 : 1, t, 0.08);
  }

  // ---- Voices ------------------------------------------------------------------
  /** Effects playing now. */
  get busy(): number { this.reap(); return this.strips.length; }
  private reap(): void {
    const t = this.now();
    if (this.strips.length) this.strips = this.strips.filter((s) => s.end > t || (s.node.disconnect(), false));
  }

  /** One effect's own channel: level, place in the stereo field, and a share sent to the room. */
  strip(pan: number, life: number, gain = 1, room = 0, t = this.now()): GainNode {
    this.reap();
    const g = this.ctx.createGain();
    g.gain.value = gain;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p).connect(this.sfx);
    if (room) { const r = this.ctx.createGain(); r.gain.value = room; p.connect(r).connect(this.room); }
    this.strips.push({ node: p, end: t + life + 0.1 });
    return g;
  }

  setWave(o: OscillatorNode, wave: Wave): void {
    if (!(wave in HARMONICS)) { o.type = wave as OscillatorType; return; }
    let w = this.waves.get(wave);
    if (!w) {
      const h = HARMONICS[wave as keyof typeof HARMONICS];
      w = this.ctx.createPeriodicWave(new Float32Array(h.length + 1), new Float32Array([0, ...h]));
      this.waves.set(wave, w);
    }
    o.setPeriodicWave(w);
  }

  tone(out: AudioNode, o: Tone): void {
    const c = this.ctx, { t } = o, a = o.a ?? 0.002, end = t + a + (o.hold ?? 0) + o.d;
    const osc = c.createOscillator(), env = c.createGain();
    this.setWave(osc, o.wave ?? 'sine');
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide ?? o.d));
    if (o.vib) {
      const l = c.createOscillator(), lg = c.createGain();
      l.frequency.value = o.vib[0];
      lg.gain.setValueAtTime((o.to ?? o.f) * o.vib[1], t);
      if (o.vib[2]) lg.gain.setTargetAtTime(0, t, o.vib[2]);
      l.connect(lg).connect(osc.frequency);
      l.start(t); l.stop(end);
    }
    if (o.fm) {
      const m = c.createOscillator(), mg = c.createGain();
      m.frequency.value = o.f * o.fm[0];
      mg.gain.setValueAtTime(o.f * o.fm[0] * o.fm[1], t);
      mg.gain.setTargetAtTime(0, t, o.fm[2]);
      m.connect(mg).connect(osc.frequency);
      m.start(t); m.stop(end);
    }
    this.shape(env.gain, t, a, o.hold ?? 0, o.d, o.g);
    if (o.lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = o.lp[3] ?? 0.7;
      f.frequency.setValueAtTime(o.lp[0], t);
      f.frequency.exponentialRampToValueAtTime(o.lp[1], t + o.lp[2]);
      osc.connect(f).connect(env);
    } else osc.connect(env);
    env.connect(out);
    osc.start(t);
    osc.stop(end + 0.01);
  }

  hiss(out: AudioNode, o: Hiss): void {
    const c = this.ctx, { t } = o, a = o.a ?? 0.001, end = t + a + (o.hold ?? 0) + o.d;
    const src = c.createBufferSource(), f = c.createBiquadFilter(), env = c.createGain();
    src.buffer = this.noise;
    src.loop = true;
    f.type = o.type ?? 'bandpass';
    f.Q.value = o.q ?? 1;
    f.frequency.setValueAtTime(o.f, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, end);
    this.shape(env.gain, t, a, o.hold ?? 0, o.d, o.g);
    src.connect(f).connect(env).connect(out);
    src.start(t, this.rand() * 1.5);
    src.stop(end + 0.01);
  }

  private shape(p: AudioParam, t: number, a: number, hold: number, d: number, g: number): void {
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(g, t + a);
    if (hold) p.setValueAtTime(g, t + a + hold);
    p.exponentialRampToValueAtTime(Math.max(1e-5, g * 0.001), t + a + hold + d);
  }
}

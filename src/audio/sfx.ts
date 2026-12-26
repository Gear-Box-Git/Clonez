/** Every in-game effect. Levels are set against a one-body hop, which sits around -14 dBFS. */
import type { Sim } from '../sim/sim';
import type { SimEvent } from '../sim/types';
import { hz, type Synth, type Tone } from './synth';

/** Index into CREWS, or 4: the voice everyone shares in Copycat. */
export type Voice = 0 | 1 | 2 | 3 | 4;
const NEUTRAL: Voice = 4;

/** MIDI base and chord steps per voice. More bodies climb the chord. */
const CHORDS: Record<Voice, [number, number[]]> = {
  0: [60, [7, 12, 16, 19, 24, 28]],
  1: [84, [0, 4, 7, 12, 16, 19]],
  2: [60, [0, 4, 7, 12, 16, 19]],
  3: [48, [0, 7, 12, 16, 19, 24]],
  4: [60, [7, 12, 16, 19, 24, 28]],
};

interface Hold { osc: OscillatorNode; lfo: OscillatorNode; env: GainNode; f0: number; f1: number; start: number; end: number; voice: Voice; pan: number }

export class Sfx {
  /** Key of the tune that is playing. */
  root = 0;
  minor = false;
  private readonly last = new Map<string, number[]>();
  private recent: number[] = [];
  private readonly holds = new Map<number, Hold>();

  constructor(private readonly s: Synth) {}

  // ---- Reading the match -----------------------------------------------------
  batch(events: readonly SimEvent[], sim: Sim): void {
    const secret = sim.options.mode === 'copycat';
    const w = Math.max(1, sim.grid.w - 1);
    const at = (x: number) => ((x / w) * 2 - 1) * 0.55;
    const voice = (crew: number): Voice => (secret ? NEUTRAL : ((sim.crews[crew]?.look ?? 0) % 4) as Voice);
    // In Copycat nothing about a crew may leak: same voice, same size, always from the middle.
    const place = (crew: number, x?: number) => {
      if (secret) return 0;
      if (x !== undefined) return at(x);
      const c = sim.crews[crew]?.clones;
      return c?.length ? at(c.reduce((n, b) => n + b.x, 0) / c.length) : 0;
    };
    const mid = (cells: readonly { x: number }[]) => at(cells.reduce((n, p) => n + p.x, 0) / Math.max(1, cells.length));
    const into = new Map<number, Set<string>>();
    const fell = new Map<number, number>();
    const shovers = new Set<number>();
    let cracks = 0, shakes = 0, drops = 0, returns = 0, falls = 0;
    for (const e of events) {
      if (e.type === 'bump') { if (!into.has(e.crew)) into.set(e.crew, new Set()); into.get(e.crew)!.add(e.into); }
      if (e.type === 'shove') shovers.add(e.crew);
    }
    const solved = events.some((e) => e.type === 'solved'), locked = events.some((e) => e.type === 'lock');

    for (const e of events) switch (e.type) {
      case 'hop': {
        const v = voice(e.crew), p = place(e.crew);
        this.hop(v, secret ? 2 : Math.max(1, e.moved), p, e.moved ? 1 : 0.55, secret ? 0 : e.dir);
        if (e.blocked) this.bonk(v, secret ? 1 : e.blocked, p, into.get(e.crew)?.has('glass') ?? false);
        break;
      }
      case 'land': this.pat(place(e.crew)); break;
      case 'teeter': this.teeter(voice(e.crew), place(e.crew)); break;
      case 'clone': this.stamp(voice(e.crew), secret ? 3 : e.count, place(e.crew, e.x)); break;
      case 'cloneFail': this.refuse(place(e.crew)); break;
      case 'ready': this.ready(voice(e.crew), place(e.crew)); break;
      case 'shove': this.shove(voice(e.crew), place(e.crew), e.hits); break;
      case 'shoved':
        if (!shovers.has(e.by)) this.clack(place(e.crew));
        this.oof(voice(e.crew), place(e.crew));
        break;
      case 'fall':
        fell.set(e.crew, (fell.get(e.crew) ?? 0) + 1);
        if (falls < 3) this.fall(voice(e.crew), place(e.crew, e.x), falls++);
        break;
      case 'wipe': this.wipe(voice(e.crew), place(e.crew)); break;
      case 'respawn': this.respawn(voice(e.crew), place(e.crew, e.x)); break;
      case 'out': this.out(); break;
      case 'lit': this.lit(mid(e.cells)); break;
      case 'hold': this.hold(e.pattern, voice(e.crew), this.patternPan(sim, e.pattern, at, secret), sim.rules.holdTime, 0); break;
      case 'break': this.breakHold(e.pattern, voice(e.crew), e.progress); break;
      // A lock shows everyone's true colours, so here the crew may use its own voice.
      case 'lock': this.endHold(e.pattern); this.lock(((sim.crews[e.crew]?.look ?? 0) % 4) as Voice, e.points, mid(e.cells)); break;
      case 'slideHit': this.clink(at(e.x)); break;
      case 'belt': this.belt(); break;
      case 'crack': if (cracks++ < 3) this.crack(at(e.x), e.hp); break;
      case 'shake': if (shakes++ < 2) this.shake(at(e.x)); break;
      case 'drop': if (drops++ < 2) this.drop(at(e.x)); break;
      case 'return': if (returns++ < 2) this.grow(at(e.x)); break;
      case 'clock': this.clock(e.seconds); break;
      case 'overtime': this.overtime(); break;
      case 'solved': this.solved(locked ? 0.45 : 0); break;
      case 'failed': this.failed(); break;
      case 'end':
        this.stopHolds();
        if (!solved && !sim.options.puzzle) this.end(e.winners, sim, locked ? 0.6 : 0.05);
        break;
    }
    for (const [crew, n] of fell) this.gasp(voice(crew), place(crew), secret ? 1 : n);
    this.syncHolds(sim, voice, at, secret);
  }

  private patternPan(sim: Sim, id: number, at: (x: number) => number, secret: boolean): number {
    const p = sim.patterns.find((q) => q.id === id);
    return secret || !p ? 0 : at(p.cells.reduce((n, c) => n + c.x, 0) / p.cells.length);
  }

  /** Keep the rising tones true to the match, whatever was missed (a pause, a hidden tab, a restart). */
  private syncHolds(sim: Sim, voice: (crew: number) => Voice, at: (x: number) => number, secret: boolean): void {
    for (const id of [...this.holds.keys()]) if (sim.over || !sim.patterns.some((p) => p.id === id && p.holder !== null)) this.endHold(id);
    if (sim.over) return;
    for (const p of sim.patterns) if (p.holder !== null && !this.holds.has(p.id)) this.hold(p.id, voice(p.holder), this.patternPan(sim, p.id, at, secret), sim.rules.holdTime, p.progress);
  }

  // ---- Limits ------------------------------------------------------------------
  /** False if this sound came too recently, or too many are still going. */
  private may(key: string, gap: number, most: number, life: number, important = false): boolean {
    const t = this.s.now();
    if (this.s.busy > (important ? 48 : 32)) return false;
    const live = (this.last.get(key) ?? []).filter((x) => t - x < life);
    this.last.set(key, live);
    if (live.length >= most || (live.length && t - live[live.length - 1] < gap)) return false;
    live.push(t);
    return true;
  }
  /** A few cents up or down, so repeats never sound stamped out. */
  private vary(cents = 18): number { return 2 ** (((this.s.rand() * 2 - 1) * cents) / 1200); }
  private key(midi: number): number { return hz(midi + this.root); }
  /** Major third in major keys, minor third in minor ones. */
  private mode(step: number): number { return this.minor && ((step % 12) + 12) % 12 === 4 ? step - 1 : step; }
  /** Pitch of the i-th body of a crew. */
  pitch(v: Voice, i: number): number {
    const [base, steps] = CHORDS[v];
    return this.key(base + this.mode(steps[Math.min(i, steps.length - 1)]));
  }

  /** One crew member saying "pop". This is each crew's character. */
  private say(o: AudioNode, v: Voice, t: number, f: number, g: number, long = 1): void {
    const s = this.s;
    switch (v) {
      case 0: // Fins: a bubble, rising as it bursts
        s.tone(o, { t, f: f * 0.55, to: f, glide: 0.03 * long, hold: 0.032, d: 0.1 * long, g: g * 0.9 });
        s.tone(o, { t: t + 0.03, f: f * 1.1, to: f * 2.1, glide: 0.04, hold: 0.015, d: 0.05, g: g * 0.3 });
        break;
      case 1: // Ears: a squeaky toy
        s.tone(o, { t, f: f * 0.72, to: f, glide: 0.018 * long, hold: 0.03, d: 0.07 * long, g: g * 0.8, wave: 'triangle', vib: [38, 0.03] });
        s.tone(o, { t, f: f * 0.5, d: 0.05, g: g * 0.4, wave: 'triangle' });
        break;
      case 2: // Bobbles: a spring
        s.tone(o, { t, f: f * 1.12, to: f, glide: 0.03, hold: 0.04, d: 0.19 * long, g: g * 0.95, wave: 'triangle', vib: [21, 0.11, 0.07 * long] });
        s.tone(o, { t, f: f * 3.02, d: 0.05, g: g * 0.12 });
        break;
      case 3: // Top Hats: a knock on something hollow
        s.tone(o, { t, f: f * 1.35, to: f, glide: 0.018, hold: 0.018, d: 0.16 * long, g: g * 0.95, wave: 'hollow' });
        s.hiss(o, { t, f: f * 4, q: 2.5, d: 0.03, g: g * 0.55 });
        break;
      default: // Copycat: could be anyone
        s.tone(o, { t, f: f * 1.25, to: f, glide: 0.025, hold: 0.028, d: 0.11 * long, g: g * 0.8, wave: 'warm' });
    }
  }

  // ---- Moving --------------------------------------------------------------------
  hop(v: Voice, bodies: number, pan: number, level = 1, dir = 0): void {
    if (!this.may(`hop${v}`, 0.02, 4, 0.2, true)) return;
    const { s } = this, t = s.now(), n = Math.min(6, bodies);
    // When everyone hops at once each pop steps back a little, or the room turns to popcorn.
    this.recent = this.recent.filter((x) => t - x < 0.4);
    this.recent.push(t);
    const o = s.strip(pan, 0.35, 0.22 * level * Math.max(0.55, 1.12 - 0.1 * this.recent.length));
    // Up is a touch brighter and down a touch darker: the ear follows the stick.
    const tilt = this.vary() * [1, 0.985, 1, 1.015][dir];
    s.hiss(o, { t, f: v === 3 ? 900 : 2600, q: 0.8, d: 0.012, g: 0.4 });
    for (let i = 0; i < n; i++) this.say(o, v, t + i * 0.003, this.pitch(v, i) * tilt * (i ? this.vary(6) : 1), (i ? 0.66 : 1) / n ** 0.12);
  }

  bonk(v: Voice, bodies: number, pan: number, glass = false): void {
    if (!this.may(`bonk${v}`, 0.06, 3, 0.2)) return;
    const { s } = this, t = s.now() + 0.05, o = s.strip(pan, 0.35, 0.2 * Math.min(1.35, 0.85 + bodies * 0.12));
    const f = [210, 330, 250, 150, 220][v] * this.vary(60);
    s.tone(o, { t, f: f * 1.7, to: f, glide: 0.035, d: 0.17, g: 0.95, wave: 'triangle', vib: [31, 0.09, 0.05] });
    s.hiss(o, { t, f: 900, to: 350, q: 1.4, d: 0.035, g: 0.8 });
    if (glass) { s.tone(o, { t, f: 2350 * this.vary(40), d: 0.22, g: 0.2 }); s.tone(o, { t, f: 3910, d: 0.12, g: 0.1 }); }
  }

  pat(pan: number): void {
    if (!this.may('pat', 0.05, 3, 0.1)) return;
    this.s.hiss(this.s.strip(pan, 0.1, 0.1), { t: this.s.now(), f: 500, q: 0.8, d: 0.04, g: 1 });
  }

  teeter(v: Voice, pan: number): void {
    if (!this.may(`teeter${v}`, 0.1, 2, 0.3)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.4, 0.3), f = this.pitch(v, v === 3 ? 2 : 1) * (v === 1 ? 0.5 : 1);
    [1, 1.19, 1, 1.24].forEach((r, i) => s.tone(o, { t: t + i * 0.06, f: f * r * 0.94, to: f * r * 1.06, d: 0.085, a: 0.008, g: 0.75, wave: 'triangle' }));
  }

  // ---- Cloning ---------------------------------------------------------------------
  stamp(v: Voice, count: number, pan: number): void {
    if (!this.may(`stamp${v}`, 0.05, 2, 0.3, true)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.7, 0.29, 0.15);
    // Thump and squelch…
    s.tone(o, { t, f: 190, to: 62, glide: 0.07, d: 0.14, g: 0.95 });
    s.hiss(o, { t, f: 2600, to: 420, q: 2.2, d: 0.11, g: 1.1 });
    s.hiss(o, { t: t + 0.055, f: 700, to: 2300, q: 5, d: 0.06, g: 0.9 });
    // …then the new body pops out, one chord step higher each time.
    this.say(o, v, t + 0.09, this.pitch(v, count - 1) * this.vary(8), 0.95, 1.3);
    s.tone(o, { t: t + 0.12, f: this.pitch(v, count - 1) * (v === 1 ? 1 : 2), d: 0.22, g: 0.16 });
  }

  refuse(pan: number): void {
    if (!this.may('refuse', 0.09, 2, 0.15)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.2, 0.24);
    s.tone(o, { t, f: 185 * this.vary(), to: 150, d: 0.05, g: 0.9, wave: 'triangle' });
    s.hiss(o, { t, f: 1100, q: 2, d: 0.018, g: 0.7 });
  }

  ready(v: Voice, pan: number): void {
    if (!this.may(`ready${v}`, 0.1, 2, 0.4)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.8, 0.17, 0.25), f = this.key(84 + [7, 12, 4, 0, 7][v] - (v !== 4 && v === 2 && this.minor ? 1 : 0));
    s.tone(o, { t, f, d: 0.5, g: 0.8 });
    s.tone(o, { t, f: f * 2.76, d: 0.12, g: 0.18 });
    s.tone(o, { t: t + 0.07, f: f * 1.5, d: 0.45, g: 0.5 });
  }

  // ---- Shoving ----------------------------------------------------------------------
  shove(v: Voice, pan: number, hits: number): void {
    if (this.may(`shove${v}`, 0.08, 2, 0.3)) {
      const { s } = this, t = s.now(), o = s.strip(pan, 0.35, 0.5);
      s.hiss(o, { t, f: 500, to: 2600, q: 1.3, a: 0.035, d: 0.13, g: 0.85 });
      const f = this.pitch(v, 0) * (v === 1 ? 0.5 : v === 3 ? 1.5 : 0.75);
      s.tone(o, { t, f: f * 0.8, to: f * 1.35, glide: 0.09, a: 0.01, d: 0.12, g: 0.35, wave: 'reed', lp: [900, 1800, 0.1] });
    }
    if (hits) this.thwack(pan, hits);
  }

  thwack(pan: number, hits: number): void {
    if (!this.may('thwack', 0.04, 3, 0.25, true)) return;
    const { s } = this, t = s.now() + 0.02, k = Math.min(1, 0.55 + hits * 0.15), o = s.strip(pan, 0.5, 0.42 * k);
    s.tone(o, { t, f: 260 + 40 * hits, to: 55, glide: 0.08, d: 0.12 + 0.05 * hits, g: 1 });
    s.hiss(o, { t, f: 1500, to: 600, q: 0.7, d: 0.05 + 0.015 * hits, g: 1.3 });
    s.tone(o, { t, f: 520 * this.vary(80), to: 330, d: 0.06, g: 0.4, wave: 'square', lp: [2400, 700, 0.05] });
    for (let i = 1; i < Math.min(4, hits); i++) s.hiss(o, { t: t + i * 0.028, f: 1900 - i * 250, q: 1.2, d: 0.04, g: 0.6 });
  }

  oof(v: Voice, pan: number): void {
    if (!this.may(`oof${v}`, 0.08, 1, 0.2)) return;
    const { s } = this, t = s.now() + 0.05, f = this.pitch(v, 1) * (v === 1 ? 0.5 : 1) * this.vary(50);
    s.tone(s.strip(pan, 0.3, 0.17), { t, f: f * 1.25, to: f * 0.7, a: 0.008, d: 0.16, g: 0.8, wave: 'reed', lp: [1700, 500, 0.14, 2] });
  }

  // ---- Falling ------------------------------------------------------------------------
  fall(v: Voice, pan: number, nth = 0): void {
    if (!this.may('fall', 0, 4, 1)) return;
    const { s } = this, t = s.now() + 0.08 + nth * 0.09, o = s.strip(pan, 1.6, 0.17 / (1 + nth * 0.35), 0.3);
    const top = [1250, 1900, 1050, 720, 1150][v] * this.vary(60);
    s.tone(o, { t, f: top, to: top * 0.2, glide: 0.78, a: 0.02, hold: 0.42, d: 0.4, g: 0.9, vib: [9, 0.05] });
    // A long way down: poof.
    const p = t + 0.92;
    s.hiss(o, { t: p, type: 'lowpass', f: 1500, to: 260, q: 0.5, a: 0.006, d: 0.24, g: 0.75 });
    s.tone(o, { t: p, f: 130, to: 60, d: 0.12, g: 0.55 });
  }

  gasp(v: Voice, pan: number, n: number): void {
    if (!this.may(`gasp${v}`, 0.25, 1, 0.4)) return;
    const { s } = this, t = s.now() + 0.05, o = s.strip(pan, 0.5, 0.32 * Math.min(1.3, 0.9 + n * 0.1)), f = this.pitch(v, 0) * (v === 1 ? 0.5 : v === 3 ? 2 : 1);
    s.hiss(o, { t, f: 900, to: 2700, q: 2.2, a: 0.07, d: 0.12, g: 0.8 });
    for (const [r, g] of [[1, 0.5], [1.26, 0.35], [1.5, 0.25]]) s.tone(o, { t: t + 0.02, f: f * r * 0.8, to: f * r * 1.3, glide: 0.12, a: 0.03, d: 0.16, g, wave: 'reed', lp: [700, 1900, 0.12, 2] });
  }

  wipe(v: Voice, pan: number): void {
    if (!this.may('wipe', 0.1, 2, 0.8)) return;
    const { s } = this, t = s.now() + 0.42, o = s.strip(pan, 1.3, 0.2, 0.1), base = v === 3 ? 48 : v === 1 ? 60 : 55;
    [0, -1, -5].forEach((n, i) => s.tone(o, {
      t: t + i * 0.17, f: this.key(base + n) * 1.02, to: this.key(base + n) * (i === 2 ? 0.92 : 1), a: 0.015, hold: i === 2 ? 0.18 : 0.07, d: i === 2 ? 0.25 : 0.07, g: 0.75,
      wave: 'reed', lp: [600, 1500, 0.09, 2], vib: i === 2 ? [6, 0.025] : undefined,
    }));
  }

  respawn(v: Voice, pan: number): void {
    if (!this.may('respawn', 0.05, 3, 0.4)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.7, 0.26, 0.2);
    s.hiss(o, { t, f: 700, to: 3000, q: 2, a: 0.05, d: 0.08, g: 0.45 });
    [0, 1, 2].forEach((i) => this.say(o, v, t + 0.05 + i * 0.065, this.pitch(v, i), 0.7 + i * 0.12));
  }

  out(): void {
    if (!this.may('out', 0.1, 2, 1, true)) return;
    const { s } = this, t = s.now() + 0.1, o = s.strip(0, 1.4, 0.3, 0.3);
    s.dip(0.5, 0.7);
    s.tone(o, { t, f: this.key(48), to: this.key(36), glide: 0.5, d: 0.8, g: 0.8, wave: 'warm' });
    s.tone(o, { t, f: this.key(72), d: 0.9, g: 0.35, fm: [1.41, 2.2, 0.35] });
  }

  // ---- Patterns -----------------------------------------------------------------------
  lit(pan: number): void {
    if (!this.may('lit', 0.12, 2, 0.4)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.9, 0.18, 0.35);
    [0, 7, 12].forEach((n, i) => s.tone(o, { t: t + i * 0.055, f: this.key(79 + n - 7), a: 0.004, d: 0.4, g: 0.65, fm: [2, 0.5, 0.1] }));
  }

  /** A tone that climbs to just under the key note. The lock lands on it. */
  hold(id: number, v: Voice, pan: number, seconds: number, from: number): void {
    this.endHold(id);
    if (this.holds.size >= 3) return;
    const { s } = this, c = s.ctx, t = s.now(), left = seconds * (1 - from);
    const base = [60, 72, 60, 48, 60][v], f0 = this.key(base), f1 = this.key(base + 11), now = f0 * (f1 / f0) ** from;
    const osc = c.createOscillator(), lfo = c.createOscillator(), depth = c.createGain(), beat = c.createGain(), env = c.createGain(), lp = c.createBiquadFilter();
    s.setWave(osc, (['warm', 'triangle', 'triangle', 'hollow', 'warm'] as const)[v]);
    osc.frequency.setValueAtTime(now, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + left);
    lfo.frequency.setValueAtTime(7 + 9 * from, t);
    lfo.frequency.linearRampToValueAtTime(16, t + left);
    depth.gain.value = 0.35;
    beat.gain.value = 0.65;
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900 + 2600 * from, t);
    lp.frequency.exponentialRampToValueAtTime(3500, t + left);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.35, t + 0.04);
    env.gain.linearRampToValueAtTime(0.7, t + Math.max(0.05, left));
    env.gain.linearRampToValueAtTime(0, t + Math.max(0.05, left) + 0.12);
    lfo.connect(depth).connect(beat.gain);
    osc.connect(lp).connect(beat).connect(env).connect(s.strip(pan, left + 0.6, 0.26, 0.1));
    osc.start(t); lfo.start(t);
    osc.stop(t + left + 0.5); lfo.stop(t + left + 0.5);
    this.holds.set(id, { osc, lfo, env, f0, f1, start: t - seconds * from, end: t + left, voice: v, pan });
  }

  /** Fade a rising tone out quietly. */
  private endHold(id: number, fade = 0.012): Hold | null {
    const h = this.holds.get(id);
    if (!h) return null;
    this.holds.delete(id);
    const t = this.s.now();
    h.env.gain.cancelScheduledValues(t);
    h.env.gain.setTargetAtTime(0, t, fade);
    if (t < h.end + 0.4) { h.osc.stop(t + fade * 8); h.lfo.stop(t + fade * 8); }
    return h;
  }
  stopHolds(): void { for (const id of [...this.holds.keys()]) this.endHold(id, 0.03); }

  breakHold(id: number, v: Voice, progress: number): void {
    const h = this.endHold(id), { s } = this, t = s.now();
    // Walking across a pattern is not a tragedy. Losing it at the last moment is.
    if (progress < 0.12 || !this.may('break', 0.08, 2, 0.4)) return;
    const f = h ? h.f0 * (h.f1 / h.f0) ** Math.min(1, (t - h.start) / Math.max(0.01, h.end - h.start)) : this.pitch(v, 1);
    const o = s.strip(h?.pan ?? 0, 0.6, 0.12 + 0.16 * progress, 0.05), d = 0.2 + 0.2 * progress;
    const one: Omit<Tone, 'f' | 'to' | 'g'> = { t, glide: d, d, hold: 0.03, a: 0.003, wave: 'reed', lp: [2200, 500, d, 2] };
    s.tone(o, { ...one, f, to: f * 0.62, g: 0.7 });
    s.tone(o, { ...one, f: f * 1.07, to: f * 0.6, g: 0.6 });
  }

  lock(v: Voice, plates: number, pan: number): void {
    const { s } = this, t = s.now(), big = Math.max(0, Math.min(2, plates - 3)), o = s.strip(pan * 0.5, 2.4, 0.4 + big * 0.05, 0.28);
    s.dip(0.35, 0.55 + big * 0.35);
    const base = [72, 84, 72, 60, 72][v];
    const run = [[0, 4, 7, 12], [0, 4, 7, 12, 16], [0, 7, 4, 7, 12, 16, 19, 24]][big].map((n) => this.mode(n));
    const gap = big === 2 ? 0.062 : 0.068;
    run.forEach((n, i) => {
      const f = this.key(base + n), end = i === run.length - 1;
      s.tone(o, { t: t + i * gap, f, wave: v === 3 ? 'hollow' : 'warm', a: 0.003, hold: end ? 0.1 : 0, d: end ? 0.55 + big * 0.2 : 0.16, g: 0.52, vib: end ? [6, 0.006] : undefined });
      s.tone(o, { t: t + i * gap, f: f * (v === 1 ? 1 : 2), d: end ? 0.6 : 0.2, g: 0.2, fm: [3, 0.6, 0.08] });
      this.say(o, v, t + i * gap, f, 0.3);
    });
    // The chord it all lands on.
    const land = t + (run.length - 1) * gap;
    for (const n of [0, 4, 7]) s.tone(o, { t: land, f: this.key(60 + this.mode(n)), wave: 'sawtooth', a: 0.006, hold: 0.06 + big * 0.08, d: 0.3 + big * 0.15, g: 0.17, lp: [3400, 900, 0.35] });
    s.tone(o, { t: land, f: 180, to: 55, glide: 0.08, d: 0.25, g: 0.55 });
    s.hiss(o, { t: land, type: 'highpass', f: 6000, d: 0.35 + big * 0.35, g: 0.13 + big * 0.05 });
    if (big === 2) [0, 1, 2, 3, 4, 5].forEach((i) => s.tone(o, { t: land + 0.12 + i * 0.05, f: this.key(84 + [12, 7, 16, 12, 19, 24][i]), d: 0.25, g: 0.1 }));
  }

  // ---- The floor ------------------------------------------------------------------------
  belt(): void {
    if (!this.may('belt', 0.3, 1, 0.5)) return;
    const { s } = this, t = s.now(), o = s.strip(0, 0.7, 0.32, 0.08);
    s.tone(o, { t, f: 150, to: 85, d: 0.09, g: 0.9, wave: 'triangle' });
    s.hiss(o, { t, f: 1400, q: 2, d: 0.03, g: 0.7 });
    s.hiss(o, { t: t + 0.04, f: 420, to: 560, q: 3, a: 0.05, hold: 0.18, d: 0.12, g: 0.35 });
    s.tone(o, { t: t + 0.36, f: 230, to: 160, d: 0.07, g: 0.6, wave: 'square', lp: [1500, 400, 0.05] });
    s.hiss(o, { t: t + 0.36, f: 2200, q: 2, d: 0.03, g: 0.6 });
  }

  clink(pan: number): void {
    if (!this.may('clink', 0.03, 3, 0.2)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.4, 0.16, 0.2), f = 2100 * this.vary(150);
    s.tone(o, { t, f, d: 0.2, g: 0.7, a: 0.001 });
    s.tone(o, { t, f: f * 1.72, d: 0.12, g: 0.4, a: 0.001 });
    s.tone(o, { t, f: f * 2.63, d: 0.06, g: 0.25, a: 0.001 });
    s.tone(o, { t, f: 420, to: 260, d: 0.05, g: 0.6 });
  }

  /** Billiards on ice. */
  clack(pan: number): void {
    if (!this.may('clack', 0.03, 3, 0.2)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.3, 0.28);
    s.tone(o, { t, f: 1250 * this.vary(60), to: 800, d: 0.05, g: 0.8, wave: 'triangle', a: 0.001 });
    s.hiss(o, { t, f: 2600, q: 1.5, d: 0.02, g: 0.8 });
  }

  crack(pan: number, hp: number): void {
    if (!this.may('crack', 0.02, 4, 0.12)) return;
    const { s } = this, t = s.now(), worn = Math.max(0, 3 - hp), o = s.strip(pan, 0.25, 0.2 + 0.06 * worn);
    for (let i = 0; i <= worn; i++) s.hiss(o, { t: t + i * (0.012 + s.rand() * 0.016), f: 1500 + s.rand() * 1800, q: 3, d: 0.022, g: 1.2 });
    s.tone(o, { t, f: 260 - worn * 30, to: 140, d: 0.05, g: 0.5, wave: 'triangle' });
  }

  shake(pan: number): void {
    if (!this.may('shake', 0.08, 3, 0.7)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.9, 0.17);
    for (let i = 0; i < 9; i++) s.hiss(o, { t: t + i * 0.072 + s.rand() * 0.012, f: 380 + s.rand() * 260, q: 2.5, d: 0.05, g: 0.45 + i * 0.07 });
    s.tone(o, { t, f: 74, hold: 0.5, a: 0.08, d: 0.12, g: 0.5, wave: 'triangle', vib: [15, 0.12] });
  }

  drop(pan: number): void {
    if (!this.may('drop', 0.05, 3, 0.4)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.8, 0.28, 0.2);
    s.tone(o, { t, f: 240, to: 48, glide: 0.32, d: 0.38, g: 0.8, wave: 'triangle' });
    s.hiss(o, { t, f: 1300, to: 260, q: 0.9, d: 0.22, g: 0.7 });
  }

  grow(pan: number): void {
    if (!this.may('grow', 0.05, 2, 0.4)) return;
    const { s } = this, t = s.now(), o = s.strip(pan, 0.4, 0.24, 0.15);
    s.tone(o, { t, f: this.key(60), to: this.key(67), glide: 0.1, d: 0.16, g: 0.8, wave: 'triangle' });
    s.tone(o, { t: t + 0.09, f: this.key(79), d: 0.18, g: 0.45 });
  }

  // ---- The clock --------------------------------------------------------------------------
  clock(seconds: number): void {
    if (!this.may('clock', 0.2, 2, 0.5, true)) return;
    const { s } = this, t = s.now();
    if (seconds > 10) {
      const o = s.strip(0, 1.6, 0.2, 0.3);
      s.dip(0.6, 0.6);
      for (let i = 0; i < (seconds > 30 ? 2 : 3); i++) s.tone(o, { t: t + i * 0.19, f: this.key(79), d: 0.6, g: 0.8, fm: [2.76, 0.7, 0.1] });
      return;
    }
    const last = seconds <= 3, o = s.strip(0, 0.5, last ? 0.36 : 0.3, last ? 0.2 : 0), f = seconds % 2 ? 880 : 1175;
    s.tone(o, { t, f: last ? this.key(84) : f, d: last ? 0.22 : 0.06, g: 0.8, wave: 'triangle', a: 0.001 });
    s.hiss(o, { t, f: 3000, q: 2, d: 0.015, g: 0.7 });
  }

  overtime(): void {
    if (!this.may('overtime', 1, 1, 1.5, true)) return;
    const { s } = this, t = s.now(), o = s.strip(0, 1.8, 0.33, 0.2);
    s.dip(0.3, 1.1);
    for (let i = 0; i < 6; i++) for (const r of [1, 1.005]) {
      s.tone(o, { t: t + i * 0.17, f: this.key(i % 2 ? 74 : 67) * r, wave: 'sawtooth', a: 0.006, hold: 0.09, d: 0.06, g: 0.34, lp: [2600, 1500, 0.12, 1.5] });
    }
    s.hiss(o, { t, f: 400, to: 5000, q: 1, a: 0.9, d: 0.2, g: 0.35 });
    s.tone(o, { t: t + 1.05, f: 200, to: 45, glide: 0.12, d: 0.5, g: 1 });
  }

  // ---- Endings ----------------------------------------------------------------------------
  /** Brass, bells and a thump: `lines` are [seconds, semitones, length]. */
  private band(o: AudioNode, t: number, lines: [number, number[], number][], g = 1): void {
    const { s } = this;
    for (const [at, notes, len] of lines) notes.forEach((n, i) => {
      const f = this.key(60 + n), top = i === notes.length - 1;
      s.tone(o, { t: t + at, f, wave: 'sawtooth', a: 0.01, hold: len * 0.7, d: len * 0.5 + 0.1, g: g * (top ? 0.3 : 0.17), lp: [4200, 1300, len + 0.1, 1] });
      if (top) s.tone(o, { t: t + at, f: f * 2, d: len + 0.25, g: g * 0.22, fm: [3, 0.5, 0.1] });
    });
  }

  end(winners: number[], sim: Sim, wait: number): void {
    if (!this.may('end', 1, 1, 2, true)) return;
    const { s } = this, t = s.now() + wait, o = s.strip(0, 3.6 + wait, 0.42, 0.3), m = (n: number) => this.mode(n);
    s.dip(0.12, 2.5 + wait);
    const third = m(4);
    this.band(o, t, [
      [0, [0, third, 7], 0.1], [0.14, [0, third, 7], 0.1], [0.28, [0, third, 7], 0.1], [0.42, [5, 9, 12], 0.26],
      [0.76, [7, 11, 14], 0.26], [1.1, [0, 7, 12, 16], 0.9],
    ]);
    for (const at of [0, 0.42, 0.76, 1.1]) s.tone(o, { t: t + at, f: 170, to: 50, glide: 0.08, d: 0.28, g: 0.7 });
    s.hiss(o, { t: t + 1.1, type: 'highpass', f: 5000, d: 1.2, g: 0.22 });
    // The winners have the last word, in their own voice.
    winners.slice(0, 4).forEach((w, k) => {
      const v = ((sim.crews[w]?.look ?? 0) % 4) as Voice;
      [0, 1, 2, 3].forEach((i) => this.say(o, v, t + 1.5 + i * 0.09 + k * 0.05, this.pitch(v, i), 0.5));
    });
  }

  solved(wait: number): void {
    if (!this.may('solved', 1, 1, 2, true)) return;
    const { s } = this, t = s.now() + wait, o = s.strip(0, 2.6 + wait, 0.36, 0.35);
    s.dip(0.2, 1.6 + wait);
    [0, 4, 7, 11, 12, 16, 19, 24].forEach((n, i) => s.tone(o, { t: t + i * 0.075, f: this.key(72 + n), d: 0.7, g: 0.42, fm: [3, 0.5, 0.1] }));
    this.band(o, t + 0.6, [[0, [0, 4, 7, 12], 0.6]], 0.8);
    s.tone(o, { t: t + 0.6, f: 170, to: 50, glide: 0.08, d: 0.3, g: 0.6 });
  }

  failed(): void {
    if (!this.may('failed', 1, 1, 2, true)) return;
    const { s } = this, t = s.now(), o = s.strip(0, 2, 0.3, 0.2);
    s.dip(0.2, 1.3);
    [7, 6, 5, 4].forEach((n, i) => {
      const end = i === 3, f = this.key(55 + n - 4);
      s.tone(o, { t: t + i * 0.23, f: f * 1.03, to: f * (end ? 0.94 : 1), glide: end ? 0.7 : 0.05, a: 0.015, hold: end ? 0.4 : 0.1, d: end ? 0.35 : 0.08, g: 0.65, wave: 'reed', lp: [600, 1600, 0.1, 2], vib: end ? [5.5, 0.03] : undefined });
    });
  }

  // ---- Menus --------------------------------------------------------------------------------
  ui(name: string): void {
    const { s } = this, t = s.now();
    if (!this.may(`ui${name}`, 0.03, 4, 0.2, true)) return;
    const bells = (g: number, gap: number, d: number, ...steps: number[]) => {
      const o = s.strip(0, steps.length * gap + d, g, 0.15);
      steps.forEach((n, i) => { s.tone(o, { t: t + i * gap, f: this.key(72 + n), d, g: 0.7, wave: 'warm' }); s.tone(o, { t: t + i * gap, f: this.key(84 + n), d: d * 0.5, g: 0.2 }); });
      return o;
    };
    switch (name) {
      case 'move': s.tone(s.strip(0, 0.15, 0.24), { t, f: this.key(79) * this.vary(12), to: this.key(81), d: 0.06, g: 0.8, wave: 'triangle' }); break;
      case 'ok': bells(0.36, 0.06, 0.18, 0, 7); break;
      case 'back': bells(0.32, 0.06, 0.14, 7, 0); break;
      case 'join': { const o = bells(0.26, 0.07, 0.25, 0, 4, 7, 12); s.tone(o, { t, f: 180, to: 60, d: 0.14, g: 0.8 }); s.hiss(o, { t, f: 2200, to: 500, q: 2, d: 0.1, g: 0.8 }); break; }
      case 'leave': bells(0.2, 0.08, 0.18, 12, 7, 0); break;
      case 'start': {
        const o = s.strip(0, 1.4, 0.34, 0.25);
        s.hiss(o, { t, f: 500, to: 5000, q: 1, a: 0.22, d: 0.12, g: 0.4 });
        this.band(o, t, [[0, [0, 4, 7], 0.08], [0.11, [0, 4, 7], 0.08], [0.22, [0, 7, 12, 16], 0.45]], 0.9);
        s.tone(o, { t: t + 0.22, f: 180, to: 50, glide: 0.08, d: 0.3, g: 0.8 });
        break;
      }
      case 'count': { const o = bells(0.32, 0.1, 0.2, 0); s.tone(o, { t, f: 160, to: 80, d: 0.1, g: 0.6 }); break; }
      case 'go': {
        const o = bells(0.26, 0, 0.6, 12, 16, 19);
        s.tone(o, { t, f: 200, to: 50, glide: 0.09, d: 0.35, g: 1 });
        s.hiss(o, { t, type: 'highpass', f: 5000, d: 0.5, g: 0.3 });
        break;
      }
      case 'star': bells(0.22, 0.055, 0.45, 12, 16, 19, 24); break;
      case 'pause': bells(0.24, 0.09, 0.16, 7, 7); break;
    }
  }
}

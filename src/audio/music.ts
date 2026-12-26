/** Plays a song: schedules notes a little ahead of the clock. Call run() often, or once with a far time when rendering offline. */
import { SONGS, read, type Drum, type Inst, type Score, type Song } from './songs';
import { hz, type Synth } from './synth';

const LEVEL = 0.125;

export function songFor(track: string, arena?: string): string {
  return track === 'match' ? (arena && arena !== 'puzzle' && SONGS[arena] ? arena : 'print') : track;
}

export class Player {
  readonly song: Song;
  private readonly out: GainNode;
  /** Fades the track out, whatever its fade-in is doing. */
  private readonly exit: GainNode;
  private readonly verb: GainNode;
  private readonly lead: GainNode;
  private readonly comp: GainNode;
  private readonly bass: GainNode;
  private readonly arp: GainNode;
  private readonly drums: GainNode;
  private readonly nodes: AudioNode[] = [];
  private delay: DelayNode | null = null;
  private readonly scores = new Map<string, Score>();
  private step = 0;
  private beatAt: number;
  private hot = 0;
  private endAt = Infinity;

  constructor(private readonly synth: Synth, readonly id: string, start: number, fadeIn: number) {
    const s = this.song = SONGS[id], c = synth.ctx;
    for (const [k, v] of Object.entries(s.sections)) this.scores.set(k, read(s, v));
    const channel = (gain: number, pan: number, room: number): GainNode => {
      const g = c.createGain(), p = c.createStereoPanner();
      g.gain.value = gain;
      p.pan.value = pan;
      g.connect(p).connect(this.out);
      if (room) { const r = c.createGain(); r.gain.value = room; p.connect(r).connect(this.verb); this.nodes.push(r); }
      this.nodes.push(g, p);
      return g;
    };
    this.out = c.createGain();
    this.out.gain.setValueAtTime(fadeIn ? 0 : LEVEL, start);
    if (fadeIn) this.out.gain.linearRampToValueAtTime(LEVEL, start + fadeIn);
    this.exit = c.createGain();
    this.out.connect(this.exit).connect(synth.music);
    this.verb = c.createGain();
    const room = s.room ?? 0;
    const [lead, bass, comp, arp, drums] = (s.mix ?? [0, 0, 0, 0, 0]).map((db) => 10 ** (db / 20));
    this.lead = channel(lead, 0.08, room);
    this.comp = channel(comp, -0.3, room);
    this.arp = channel(arp, 0.38, room);
    this.bass = channel(bass, 0, 0);
    this.drums = channel(drums, 0, room * 0.3);
    this.nodes.push(this.out, this.exit, this.verb);
    // Only the music's own short echo makes its "room", so fading the track fades all of it.
    this.space(room);
    if (s.echo) {
      const [steps, fb, lead, comp] = s.echo;
      const d = this.delay = c.createDelay(2), f = c.createGain(), lp = c.createBiquadFilter(), p = c.createStereoPanner();
      d.delayTime.value = (steps * 15) / s.bpm;
      f.gain.value = fb;
      lp.type = 'lowpass';
      lp.frequency.value = 2600;
      p.pan.value = -0.35;
      d.connect(lp).connect(f).connect(d);
      lp.connect(p).connect(this.out);
      for (const [from, amount] of [[this.lead, lead], [this.comp, comp]] as const) {
        if (!amount) continue;
        const g = c.createGain();
        g.gain.value = amount;
        from.connect(g).connect(d);
        this.nodes.push(g);
      }
      this.nodes.push(d, f, lp, p);
    }
    this.beatAt = start;
  }

  /** Three quick damped reflections: cheaper than a second reverb. */
  private space(room: number): void {
    if (!room) return;
    const c = this.synth.ctx;
    for (const [time, pan, fb] of [[0.031, -0.7, 0.6], [0.047, 0.7, 0.55], [0.073, 0, 0.5]]) {
      const d = c.createDelay(0.2), f = c.createGain(), lp = c.createBiquadFilter(), p = c.createStereoPanner();
      d.delayTime.value = time;
      f.gain.value = fb;
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      p.pan.value = pan;
      this.verb.connect(d).connect(lp).connect(f).connect(d);
      lp.connect(p).connect(this.out);
      this.nodes.push(d, f, lp, p);
    }
  }

  set intensity(v: number) { this.hot = v; }
  private get stepTime(): number { return 15 / (this.song.bpm * (1 + 0.13 * this.hot)); }

  stop(fade: number): void {
    if (this.endAt < Infinity) return;
    const t = this.synth.now();
    this.endAt = t + fade;
    this.exit.gain.setTargetAtTime(0, t, fade / 4);
  }
  /** True once faded out and unplugged. */
  get done(): boolean {
    if (this.synth.now() < this.endAt + 0.3) return false;
    for (const n of this.nodes) n.disconnect();
    return true;
  }

  run(until: number): void {
    const now = this.synth.now();
    // The page stalled: carry on from here instead of playing everything it missed at once.
    if (this.beatAt < now - 0.3) this.beatAt = now + 0.03;
    until = Math.min(until, this.endAt);
    while (this.beatAt < until) {
      if (this.delay && this.step % 16 === 0) this.delay.delayTime.setTargetAtTime(this.song.echo![0] * this.stepTime, this.beatAt, 0.2);
      for (let i = 0; i < 4; i++) this.play(this.step + i, this.beatAt + this.warp(i) * this.stepTime * 4);
      this.step += 4;
      this.beatAt += this.stepTime * 4;
    }
  }

  private warp(i: number): number {
    const r = this.song.swing ?? 0.5;
    return i < 2 ? (i / 2) * r : r + ((i - 2) / 2) * (1 - r);
  }

  private play(step: number, t: number): void {
    const s = this.song, hot = this.hot, r = this.synth.rand;
    let bar = Math.floor(step / 16);
    const at = step % 16;
    const total = s.order.reduce((n, p) => n + this.scores.get(p.s)!.bars, 0);
    bar %= total;
    let k = 0;
    while (bar >= this.scores.get(s.order[k].s)!.bars) bar -= this.scores.get(s.order[k++].s)!.bars;
    const pass = s.order[k], score = this.scores.get(pass.s)!, st = this.stepTime;
    const chord = score.chords[bar * 2 + (at >= 8 ? 1 : 0)];
    const fill = bar === score.bars - 1 && at >= 12;
    const thin = !!pass.thin && bar < 4 && hot < 0.5;
    const feel = 0.9 + 0.2 * r();

    for (const n of score.notes) {
      if (n.bar !== bar || n.step !== at) continue;
      const [inst, base, gain] = s.leads[pass.lead % s.leads.length];
      const midi = base + s.root + n.semi, dur = n.len * st;
      this.note(inst, this.lead, t, midi, dur, gain * feel * (at % 4 ? 0.88 : 1));
      if (pass.harmony) {
        // The nearest chord note at least a third below.
        let low = n.semi - 3;
        while (!chord.tones.includes(((low % 12) + 12) % 12)) low--;
        this.note(inst, this.lead, t + 0.004, base + s.root + low, dur, gain * 0.5);
      }
      if (hot > 0.75) this.note('celesta', this.lead, t, midi + (base < 70 ? 24 : 12), dur, 0.28);
    }

    const [bi, bp, bg, gate = 0.85] = s.bass, b = bp[step % bp.length];
    if (b !== '.') {
      let root = 36 + (((chord.root + s.root) % 12) + 12) % 12;
      if (root > 45) root -= 12;
      const third = (chord.tones[1] - chord.tones[0] + 12) % 12;
      let len = 1;
      while (len < 8 && bp[(step + len) % bp.length] === '.') len++;
      this.note(bi, this.bass, t, root + (b === '5' ? 7 : b === '8' ? 12 : b === '3' ? third : 0), Math.min(len * st * gate, 0.45), bg * feel);
    }

    const [ci, cp, cg, cd = 0.1] = s.comp;
    if (cp[step % cp.length] === 'x' && !thin) {
      for (const tone of chord.tones) {
        const m = 58 + ((((tone + s.root - 58) % 12) + 12) % 12);
        this.note(ci, this.comp, t + r() * 0.004, m, cd, cg * 0.42 * feel);
      }
    }

    const [ai, ap, ag] = s.arp;
    if ((s.arpAlways || hot > 0.35) && ap[step % ap.length] === 'x') {
      const up = [0, 1, 2, 1, 3, 2, 1, 2], i = up[Math.floor(step / 2) % 8];
      const tones = chord.tones, m = 72 + ((((tones[i % tones.length] + s.root) % 12) + 12) % 12) + (i >= tones.length ? 12 : 0);
      this.note(ai, this.arp, t, m, st, ag * 0.6 * (hot > 0.35 ? 1 : 0.75));
    }

    for (const [d, p] of Object.entries(s.drums) as [Drum, string][]) {
      const c = p[step % p.length];
      if (c === '.' || (thin && d !== 'shaker' && d !== 'hat') || (fill && d === 'kick' && at > 12)) continue;
      this.drum(d, t, (c === 'X' ? 1.15 : c === 'x' ? 0.85 : 0.4) * feel);
    }
    if (fill) this.drum(at === 15 ? 'snare' : 'tom', t, 0.5 + (at - 12) * 0.1, 15 - at);
    if (hot > 0.2) this.drum('shaker', t, (at % 2 ? 0.35 : 0.6) * hot);
    if (hot > 0.6) {
      if (at % 4 === 0 && s.drums.kick?.[at] === '.') this.drum('kick', t, 0.8);
      if (at % 4 === 2) this.drum('open', t, 0.55);
      if (at === 4 || at === 12) this.drum('clap', t, 0.6);
    }
  }

  private note(inst: Inst, out: AudioNode, t: number, midi: number, dur: number, g: number): void {
    const s = this.synth, f = hz(midi);
    switch (inst) {
      case 'marimba':
        s.tone(out, { t, f, d: 0.42, g: g * 0.8 });
        s.tone(out, { t, f: f * 3.93, d: 0.07, g: g * 0.22 });
        break;
      case 'xylo':
        s.tone(out, { t, f, wave: 'triangle', d: 0.24, g: g * 0.75, a: 0.001 });
        s.tone(out, { t, f: f * 3, d: 0.09, g: g * 0.28, a: 0.001 });
        break;
      case 'pizz': s.tone(out, { t, f, wave: 'sawtooth', d: 0.32, g: g * 0.62, lp: [Math.min(5200, f * 6), f * 1.4, 0.2] }); break;
      case 'bell':
        s.tone(out, { t, f, d: 0.95, g: g * 0.55, fm: [3.5, 0.55, 0.22] });
        s.tone(out, { t, f: f * 2.005, d: 0.5, g: g * 0.14 });
        break;
      case 'celesta':
        s.tone(out, { t, f, d: 0.6, g: g * 0.62 });
        s.tone(out, { t, f: f * 4, d: 0.18, g: g * 0.15 });
        break;
      case 'kalimba':
        s.tone(out, { t, f, d: 0.7, g: g * 0.75 });
        s.tone(out, { t, f: f * 5.4, d: 0.05, g: g * 0.16 });
        break;
      case 'ep': s.tone(out, { t, f, a: 0.004, hold: dur * 0.3, d: Math.max(0.3, dur), g: g * 0.6, fm: [1, 0.9, 0.18] }); break;
      case 'square': s.tone(out, { t, f, wave: 'square', a: 0.004, hold: dur * 0.55, d: 0.09, g: g * 0.36, lp: [2600, 1300, dur], vib: [5.5, 0.004] }); break;
      case 'brass':
        s.tone(out, { t, f, wave: 'sawtooth', a: 0.012, hold: dur * 0.6, d: 0.13, g: g * 0.46, lp: [Math.min(5200, f * 6.5), f * 2.6, dur * 0.7, 1.1] });
        s.tone(out, { t, f: f * 1.004, wave: 'warm', a: 0.012, hold: dur * 0.6, d: 0.13, g: g * 0.3 });
        break;
      case 'reed': s.tone(out, { t, f, wave: 'reed', a: 0.015, hold: dur * 0.65, d: 0.08, g: g * 0.42, vib: [6, 0.007] }); break;
      case 'organ': s.tone(out, { t, f, wave: 'organ', a: 0.004, hold: dur * 0.75, d: 0.06, g: g * 0.44, vib: [6.5, 0.003] }); break;
      case 'whistle':
        s.tone(out, { t, f, a: 0.02, hold: dur * 0.6, d: 0.14, g: g * 0.55, vib: [5.5, 0.008] });
        s.hiss(out, { t, f: f * 2, q: 6, d: 0.05, g: g * 0.12 });
        break;
      case 'stab': s.tone(out, { t, f, wave: 'sawtooth', a: 0.003, hold: 0.03, d: 0.12, g: g * 0.62, lp: [3200, 700, 0.12] }); break;
      case 'roundBass': s.tone(out, { t, f, wave: 'warm', a: 0.004, hold: dur * 0.5, d: 0.2, g: g * 0.85 }); break;
      case 'squareBass': s.tone(out, { t, f, wave: 'square', a: 0.003, hold: dur * 0.5, d: 0.07, g: g * 0.62, lp: [900, 380, 0.1, 2] }); break;
      case 'tuba': s.tone(out, { t, f, wave: 'reed', a: 0.014, hold: dur * 0.45, d: 0.12, g: g * 0.75, lp: [900, 420, 0.2] }); break;
      case 'dubBass': s.tone(out, { t, f, wave: 'warm', a: 0.006, hold: dur * 0.7, d: 0.14, g: g * 0.95, lp: [700, 420, 0.2] }); break;
    }
  }

  private drum(d: Drum, t: number, g: number, high = 0): void {
    const s = this.synth, o = this.drums;
    switch (d) {
      case 'kick': s.tone(o, { t, f: 170, to: 52, glide: 0.06, d: 0.2, g: g * 1.05 }); break;
      case 'snare':
        s.hiss(o, { t, f: 2200, q: 0.6, d: 0.13, g: g * 0.6 });
        s.tone(o, { t, f: 240, to: 170, d: 0.08, g: g * 0.4 });
        break;
      case 'hat': s.hiss(o, { t, type: 'highpass', f: 8000, d: 0.035, g: g * 0.26 }); break;
      case 'open': s.hiss(o, { t, type: 'highpass', f: 7000, d: 0.13, g: g * 0.2 }); break;
      case 'shaker': s.hiss(o, { t, f: 6200, q: 1.2, a: 0.012, d: 0.04, g: g * 0.3 }); break;
      case 'clap': for (const w of [0, 0.011, 0.023]) s.hiss(o, { t: t + w, f: 1500, q: 1.1, d: w ? 0.11 : 0.02, g: g * 0.42 }); break;
      case 'snap': s.hiss(o, { t, f: 2100, q: 3.5, d: 0.07, g: g * 1.1 }); break;
      case 'rim': s.tone(o, { t, f: 1700, to: 1250, wave: 'triangle', d: 0.035, g: g * 0.42, a: 0.001 }); break;
      case 'tom': s.tone(o, { t, f: 170 + high * 30, to: 95 + high * 18, glide: 0.12, d: 0.17, g: g * 0.75 }); break;
      case 'cowbell': s.tone(o, { t, f: 587, wave: 'square', d: 0.1, g: g * 0.2 }); break;
      case 'jingle':
        s.hiss(o, { t, f: 9000, q: 3, a: 0.004, d: 0.07, g: g * 0.5 });
        s.tone(o, { t, f: 5230, d: 0.06, g: g * 0.05 });
        break;
      case 'clank':
        s.tone(o, { t, f: 410, wave: 'square', d: 0.07, g: g * 0.2, fm: [2.76, 1.4, 0.05] });
        s.hiss(o, { t, f: 3300, q: 2, d: 0.05, g: g * 0.4 });
        break;
      case 'type': s.hiss(o, { t, f: 4200, q: 4, d: 0.018, g: g * 0.75 }); break;
    }
  }
}

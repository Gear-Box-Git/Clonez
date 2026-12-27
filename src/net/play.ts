/**
 * One match on several machines. The host plays the real match and tells everyone, tick by tick, what each player held.
 * Every guest replays exactly that (`real`), and shows a copy that is a few ticks ahead (`shown`): the real match plus the
 * guest's own presses that the host has not answered yet. So your own crew moves the moment you push, however far away the host is.
 * When the guess about the others was wrong, the copy is simply made again from the real match.
 *
 * No network, screen or clock in here: packets go in and come out, so tests can lose, delay and shuffle them.
 */
import { NET } from '../config';
import { Sim, type SimState } from '../sim/sim';
import { NO_INPUT, type CrewInput, type Dir, type MatchOptions, type SimEvent } from '../sim/types';

// ---- What a player holds, as one letter ------------------------------------------------
export const encode = (i: CrewInput): string => String.fromCharCode(48 + (i.dir === null ? 0 : i.dir + 1) + (i.clone ? 5 : 0) + (i.shove ? 10 : 0));
export function decode(ch: string | undefined): CrewInput {
  const n = (ch?.charCodeAt(0) ?? 48) - 48;
  if (!(n > 0 && n < 20)) return NO_INPUT;
  return { dir: n % 5 ? (((n % 5) - 1) as Dir) : null, clone: Math.floor(n / 5) % 2 === 1, shove: n >= 10 };
}
const NOTHING = '0';

/** Guest to host: everything it held since the last step the host has answered. Lost packets need no repeat, the next one has it all. */
export interface InputPacket { k: 'i'; r: number; /** Number of the first step in `d`. */ s: number; d: string; /** Last tick of the real match that has arrived. */ t: number; /** Replaying gave another match than the host has. */ bad?: 1 }
/** Host to guest: what every crew held in each tick from `t` on. */
export interface FramePacket { k: 'f'; r: number; t: number; d: string; /** Last step of this guest that is in there. */ a: number; /** How many of its steps the host had left at the worst moment lately. */ q: number; h?: [number, number] }
export interface SnapPacket { k: 's'; r: number; a: number; d: string; state: SimState }

interface Peer {
  id: string; crews: number[]; width: number;
  acked: number; got: number; used: number; queue: string[]; held: string; dry: number; low: number; lows: number[]; snapAt: number; snap: boolean;
}

/** The real match, on the host's machine. */
export class HostPlay {
  private readonly peers = new Map<string, Peer>();
  /** Per tick, one letter per crew. */
  private readonly history: string[] = [];
  private hash: [number, number] | undefined;

  constructor(readonly sim: Sim, readonly round: number) {}

  /** `crews` are the crews this guest steers. None means it only watches. */
  add(id: string, crews: number[]): void {
    this.peers.set(id, { id, crews, width: Math.max(1, crews.length), acked: this.sim.tick ? -1 : 0, got: 0, used: 0, queue: [], held: NOTHING.repeat(crews.length || 1), dry: 0, low: 0, lows: [], snapAt: -999, snap: this.sim.tick > 0 });
  }
  drop(id: string): void { this.peers.delete(id); }

  receive(id: string, m: InputPacket): void {
    const p = this.peers.get(id);
    if (!p || m.r !== this.round || !Number.isInteger(m.s) || !Number.isInteger(m.t) || typeof m.d !== 'string' || m.d.length > 2000) return;
    if (m.bad) p.snap = true;
    if (m.t <= this.sim.tick) p.acked = Math.max(p.acked, m.t);
    const n = Math.floor(m.d.length / p.width);
    for (let i = Math.max(0, p.got + 1 - m.s); i < n; i++) { p.queue.push(m.d.slice(i * p.width, (i + 1) * p.width)); p.got = m.s + i; }
  }

  /** One tick. `local` has the crews steered on this machine, computers included. */
  step(local: readonly (CrewInput | null)[]): SimEvent[] {
    if (this.sim.over) return [];
    const inputs = this.sim.crews.map((_, i) => local[i] ?? NO_INPUT);
    for (const p of this.peers.values()) {
      // A guest that was stuck for a moment sends a pile at once. Steps in which nothing changes can go without anyone noticing.
      while (p.queue.length > NET.pile && p.queue[0] === p.held) { p.queue.shift(); p.used++; }
      while (p.queue.length > NET.pile * 5) { p.held = p.queue.shift()!; p.used++; }
      const next = p.queue.shift();
      if (next !== undefined) { p.held = next; p.used++; p.dry = 0; }
      else if (++p.dry > NET.holdOn) p.held = NOTHING.repeat(p.width);
      p.lows.push(p.dry ? -1 : p.queue.length);
      if (p.lows.length > 40) p.lows.shift();
      p.low = Math.min(...p.lows);
      p.crews.forEach((c, i) => { inputs[c] = decode(p.held[i]); });
    }
    this.history.push(inputs.map(encode).join(''));
    const events = this.sim.step(inputs);
    if (this.sim.tick % NET.checkEvery === 0 || this.sim.over) this.hash = [this.sim.tick, this.sim.hash()];
    return events;
  }

  /** What to send to this guest now. A snapshot has to arrive for sure; frames may get lost. */
  packet(id: string): FramePacket | SnapPacket | null {
    const p = this.peers.get(id), t = this.sim.tick;
    if (!p) return null;
    if (p.snap || t - p.acked > NET.longGap) {
      if (p.snapAt >= 0 && t - p.snapAt < NET.longGap && !this.sim.over) return null;
      if (this.sim.over && p.snapAt === t) return null;
      p.snap = false;
      p.snapAt = t;
      return { k: 's', r: this.round, a: p.used, d: this.history.at(-1) ?? '', state: this.sim.state() };
    }
    if (p.acked >= t) return null;
    return { k: 'f', r: this.round, t: p.acked + 1, d: this.history.slice(p.acked, t).join(''), a: p.used, q: p.low, h: this.hash };
  }
}

/** Things that only count once they have really happened. Everything else is shown at once, as part of the guess. */
const SURE = new Set<SimEvent['type']>(['lock', 'fall', 'wipe', 'out', 'lit', 'hold', 'break', 'clock', 'overtime', 'end']);
const nameOf = (e: SimEvent): string => { const a = e as any; return `${e.type} ${a.crew} ${a.dir} ${e.type === 'clone' || e.type === 'bump' ? '' : a.clone} ${a.x} ${a.y} ${a.reason}`; };

/** The same match on a guest's machine. */
export class GuestPlay {
  /** Exactly what the host has, a little late. */
  readonly real: Sim;
  /** What is on the screen. */
  readonly shown: Sim;
  private pending: string[] = [];
  private sent = 0;
  private last: string;
  /** For how many ticks each crew has held the same thing. */
  private held: number[];
  private stale = false;
  private bad = false;
  private events: SimEvent[] = [];
  private readonly told = new Map<string, number[]>();
  private readonly hashes = new Map<number, number>();
  /** How fast to run, so the host always has one step of ours in hand: 1 is normal speed. */
  rate = 1;

  constructor(options: MatchOptions, readonly round: number, readonly mine: readonly number[]) {
    this.real = new Sim(options);
    this.shown = new Sim(options);
    this.shown.guess = true;
    this.last = NOTHING.repeat(options.looks.length);
    this.held = options.looks.map(() => 0);
  }

  /** The host has not answered for a while. */
  get stuck(): boolean { return this.pending.length >= NET.maxAhead; }
  /** Ticks between a press here and the host's answer. */
  get ahead(): number { return this.pending.length; }

  receive(m: FramePacket | SnapPacket): void {
    if (m.r !== this.round) return;
    const width = this.real.crews.length;
    if (m.k === 's') {
      this.real.restore(m.state);
      this.last = m.d || this.last;
      this.hashes.clear();
      this.bad = false;
    } else {
      const end = m.t + m.d.length / width - 1;
      if (m.t > this.real.tick + 1 || end <= this.real.tick) return;
      for (let i = this.real.tick + 1 - m.t; i < m.d.length / width; i++) {
        const next = m.d.slice(i * width, (i + 1) * width);
        this.held = this.held.map((n, c) => (next[c] === this.last[c] ? n + 1 : 0));
        this.last = next;
        for (const e of this.real.step([...this.last].map(decode))) if (SURE.has(e.type)) this.events.push(e); else this.tell(e, this.real.tick);
        if (this.real.tick % NET.checkEvery === 0) this.hashes.set(this.real.tick, this.real.hash());
      }
      if (m.h) {
        const h = m.h[0] === this.real.tick ? this.real.hash() : this.hashes.get(m.h[0]);
        if (h !== undefined) { this.bad = h !== m.h[1]; for (const k of this.hashes.keys()) if (k <= m.h[0]) this.hashes.delete(k); }
      }
      this.rate = 1 + Math.max(-0.06, Math.min(0.06, (NET.spare - m.q) * 0.03));
    }
    this.pending.splice(0, Math.max(0, this.pending.length - (this.sent - m.a)));
    this.stale = true;
  }

  /** One step of this machine's own clock. `held` has one entry for each crew in `mine`. */
  step(held: readonly CrewInput[]): void {
    if (this.real.over || this.stuck) return;
    this.refresh();
    const s = held.map(encode).join('') || NOTHING;
    this.pending.push(s);
    this.sent++;
    this.guess(s);
  }

  /** What there is to see and hear since the last call. */
  take(): SimEvent[] { this.refresh(); const e = this.events; this.events = []; return e; }

  packet(): InputPacket {
    return { k: 'i', r: this.round, s: this.sent - this.pending.length + 1, d: this.pending.join(''), t: this.real.tick, ...(this.bad ? { bad: 1 as const } : {}) };
  }

  /** Makes the picture again from the latest real match. */
  private refresh(): void {
    if (!this.stale) return;
    this.stale = false;
    this.shown.restore(this.real.state());
    if (this.real.over) { this.pending = []; return; }
    for (const s of this.pending) this.guess(s);
  }
  private guess(own: string): void {
    // Everybody else probably still holds what they held last. But a fresh push is most often a tap, and guessing a second hop
    // that never comes looks worse than showing it a little late.
    const inputs = [...this.last].map((ch, i) => { const q = decode(ch); return this.held[i] < NET.tap ? { ...q, dir: null } : q; });
    this.mine.forEach((c, i) => { inputs[c] = decode(own[i]); });
    for (const e of this.shown.step(inputs)) if (!SURE.has(e.type)) this.tell(e, this.shown.tick);
  }
  /** Each remake goes through the same moments again. Tell them once, also when they moved by a tick or two. */
  private tell(e: SimEvent, t: number): void {
    const name = nameOf(e), at = (this.told.get(name) ?? []).filter((x) => x > t - 120);
    if (!at.some((x) => Math.abs(x - t) <= 5)) { this.events.push(e); at.push(t); }
    this.told.set(name, at);
    if (this.told.size > 400) for (const [k, v] of this.told) if (v.every((x) => x < t - 120)) this.told.delete(k);
  }
}

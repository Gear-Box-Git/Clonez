import { describe, expect, it } from 'vitest';
import { Bot } from '../src/ai/bot';
import { decode, encode, GuestPlay, HostPlay } from '../src/net/play';
import { ARENAS } from '../src/sim/arenas';
import { Rng } from '../src/sim/rng';
import { Sim } from '../src/sim/sim';
import { NO_INPUT, type CrewInput, type MatchOptions, type SimEvent } from '../src/sim/types';

const options = (mode: 'classic' | 'last' | 'copycat' = 'classic', arena = 0, seed = 5): MatchOptions => ({ mode, arena: ARENAS[arena], looks: [0, 1, 2, 3], seed, rules: {} });

/** A line that delays, jitters and loses packets. Everything goes through JSON, like on a real one. */
class Line<T> {
  private way: { at: number; s: string }[] = [];
  bytes = 0;
  constructor(private rng: Rng, public delay: number, public jitter: number, public loss: number) {}
  send(now: number, m: T, sure = false): void { const s = JSON.stringify(m); this.bytes += s.length; if (sure || this.rng.next() >= this.loss) this.way.push({ at: now + this.delay + this.rng.int(this.jitter + 1), s }); }
  take(now: number): T[] { const due = this.way.filter((p) => p.at <= now); this.way = this.way.filter((p) => p.at > now); return due.map((p) => JSON.parse(p.s)); }
}

/** Host and one guest with two crews of its own; a bot thinks for each crew on the machine that owns it. */
function play(o: { opts: MatchOptions; delay: number; jitter: number; loss: number; ticks: number; drift?: number; hole?: [number, number]; late?: number }) {
  const rng = new Rng(77), sim = new Sim(o.opts), host = new HostPlay(sim, 1), mine = [1, 3];
  const guest = new GuestPlay(o.opts, 1, mine);
  const up = new Line<any>(rng, o.delay, o.jitter, o.loss), down = new Line<any>(rng, o.delay, o.jitter, o.loss);
  const hb = [0, 2].map((i) => new Bot(i, 'hard', 3 + i)), gb = mine.map((i) => new Bot(i, 'hard', 9 + i));
  if (!o.late) host.add('g', mine);
  let clock = 0, most = 0, stuck = 0;
  const seen: SimEvent[] = [], real: SimEvent[] = [];
  for (let now = 0; now < o.ticks; now++) {
    const cut = o.hole && now >= o.hole[0] && now < o.hole[1];
    if (o.late === now) host.add('g', mine);
    for (const m of up.take(now)) host.receive('g', m);
    const local: (CrewInput | null)[] = [null, null, null, null];
    hb.forEach((b) => { local[b.crew] = b.think(sim); });
    real.push(...host.step(local));
    const p = host.packet('g');
    if (p && !cut) down.send(now, p, p.k === 's');
    if (o.late && now < o.late) continue;
    for (const m of down.take(now)) guest.receive(m);
    clock += guest.rate * (o.drift ?? 1);
    while (clock >= 1) { clock--; guest.step(gb.map((b) => b.think(guest.shown))); }
    seen.push(...guest.take());
    if (guest.stuck) stuck++;
    if (now > 200) most = Math.max(most, guest.ahead);
    if (!cut) up.send(now, guest.packet());
  }
  // Let the last packets arrive.
  for (let now = o.ticks; now < o.ticks + 200; now++) {
    for (const m of up.take(now)) host.receive('g', m);
    const p = host.packet('g'); if (p) down.send(now, p, true);
    for (const m of down.take(now)) guest.receive(m);
    guest.take();
    up.send(now, guest.packet(), true);
  }
  return { sim, guest, seen, real, most, stuck, bytes: down.bytes / o.ticks };
}
const count = (e: SimEvent[], t: string) => e.filter((x) => x.type === t).length;

describe('letters', () => {
  it('every input survives the trip', () => { for (const dir of [null, 0, 1, 2, 3] as const) for (const clone of [false, true]) for (const shove of [false, true]) expect(decode(encode({ dir, clone, shove }))).toEqual({ dir, clone, shove }); });
  it('rubbish means nothing is held', () => { for (const c of ['', 'z', '~', '\n', undefined]) expect(decode(c)).toEqual(NO_INPUT); });
});

describe('copies of a match', () => {
  for (const mode of ['classic', 'last', 'copycat'] as const) for (const arena of ARENAS.keys()) {
    it(`${mode} in ${ARENAS[arena].name}: a copy goes on exactly like the original`, () => {
      const a = new Sim(options(mode, arena)), b = new Sim(options(mode, arena)), bots = [0, 1, 2, 3].map((i) => new Bot(i, 'normal', i));
      for (let t = 0; t < 2400; t++) {
        // Every so often b throws its match away and takes a copy, sent as text.
        if (t % 97 === 50) { for (let k = 0; k < 9; k++) b.step([{ dir: 0, clone: true, shove: false }]); b.restore(JSON.parse(JSON.stringify(a.state()))); }
        const i = bots.map((q) => q.think(a));
        const ea = a.step(i), eb = b.step(i);
        if (t % 97 < 50) expect(eb).toEqual(ea);
        expect(b.hash()).toBe(a.hash());
      }
    });
  }
});

describe('a match on two machines', () => {
  const lines = { 'home network': { delay: 0, jitter: 1, loss: 0 }, 'good internet': { delay: 2, jitter: 1, loss: 0.01 }, 'far away': { delay: 6, jitter: 3, loss: 0.05 }, terrible: { delay: 9, jitter: 8, loss: 0.25 } };
  for (const [name, line] of Object.entries(lines)) for (const mode of ['classic', 'last'] as const) {
    it(`${name}, ${mode}: both see the same match`, () => {
      const r = play({ opts: options(mode, 0), ...line, ticks: 2400 });
      expect(r.guest.real.tick).toBe(r.sim.tick);
      expect(r.guest.real.hash()).toBe(r.sim.hash());
      expect(r.guest.shown.crews.map((c) => c.score)).toEqual(r.sim.crews.map((c) => c.score));
      // The guest runs ahead by about one round trip, never much more.
      expect(r.most).toBeLessThanOrEqual(2 * (line.delay + line.jitter) + 12);
      // Points and falls are told exactly once.
      for (const t of ['lock', 'fall', 'out', 'end', 'wipe']) expect(count(r.seen, t), t).toBe(count(r.real, t));
      if (name !== 'terrible') for (const t of ['hop', 'clone', 'shove']) expect(Math.abs(count(r.seen, t) - count(r.real, t)), t).toBeLessThanOrEqual(3 + count(r.real, t) * 0.1);
      expect(r.sim.crews[1].stats.hops).toBeGreaterThan(20);
      expect(r.bytes).toBeLessThan(700);
    });
  }
  it('clocks that run at different speeds stay together', () => {
    for (const drift of [0.97, 1.03]) { const r = play({ opts: options(), delay: 3, jitter: 1, loss: 0, ticks: 3000, drift }); expect(r.guest.real.hash()).toBe(r.sim.hash()); expect(r.most).toBeLessThan(18); expect(r.stuck).toBe(0); }
  });
  it('a line that is dead for three seconds comes back', () => {
    const r = play({ opts: options(), delay: 3, jitter: 1, loss: 0, ticks: 2000, hole: [600, 780] });
    expect(r.stuck).toBeGreaterThan(60);
    expect(r.guest.real.hash()).toBe(r.sim.hash());
    expect(r.guest.ahead).toBeLessThan(20);
  });
  it('somebody can join in the middle', () => {
    const r = play({ opts: options('classic', 4), delay: 3, jitter: 1, loss: 0, ticks: 2000, late: 900 });
    expect(r.guest.real.hash()).toBe(r.sim.hash());
  });
  it('your own push shows in the very next step, whatever the distance', () => {
    const o = options(), g = new GuestPlay(o, 1, [2]);
    g.step([{ dir: 0, clone: false, shove: false }]);
    expect(g.take().some((e) => e.type === 'hop' && e.crew === 2)).toBe(true);
    expect(g.real.tick).toBe(0);
  });
  it('a match that went wrong is put right', () => {
    const o = options(), sim = new Sim(o), host = new HostPlay(sim, 1), g = new GuestPlay(o, 1, [1]);
    host.add('g', [1]);
    let wrong = 0;
    for (let t = 0; t < 600; t++) {
      if (t === 100) g.real.crews[0].score = 3;
      host.step([]); const p = host.packet('g'); if (p) g.receive(JSON.parse(JSON.stringify(p)));
      g.step([NO_INPUT]); const up = g.packet(); if (up.bad) wrong++; host.receive('g', up);
    }
    expect(wrong).toBeGreaterThan(0);
    expect(g.real.hash()).toBe(sim.hash());
  });
  it('rubbish packets do nothing', () => {
    const sim = new Sim(options()), host = new HostPlay(sim, 1);
    host.add('g', [1]);
    for (const m of [{}, { k: 'i', r: 1, s: 'x', d: 5, t: null }, { k: 'i', r: 1, s: 1, d: 'x'.repeat(99999), t: 0 }, { k: 'i', r: 1, s: 1e9, d: '~~', t: 1e9 }, { k: 'i', r: 2, s: 1, d: '1', t: 0 }]) host.receive('g', m as any);
    host.step([]);
    expect(sim.tick).toBe(1);
    expect(host.packet('g')?.k).toBe('f');
  });
});
describe('the last tick', () => {
  it('a guest that missed the end still gets it', () => {
    const o = options(), sim = new Sim(o), host = new HostPlay(sim, 1), g = new GuestPlay(o, 1, [1]);
    host.add('g', [1]);
    for (let t = 0; t < 400; t++) {
      if (t === 100) sim.crews[0].score = 40;
      host.step([]); const p = host.packet('g'); if (p) g.receive(JSON.parse(JSON.stringify(p)));
      g.step([NO_INPUT]); g.take(); host.receive('g', g.packet());
    }
    expect(sim.over).toBe(true);
    expect([g.shown.over, g.shown.winners]).toEqual([true, [0]]);
  });
});

/**
 * The computer crews. A bot looks at the match like a player does (the floor, the crews, the lit patterns, the clocks on screen),
 * thinks for a moment, and answers with the same stick and two buttons. It never looks at what will light up or drop next.
 */
import { TICK_RATE } from '../config';
import { Rng } from '../sim/rng';
import type { Sim } from '../sim/sim';
import type { Crew, CrewInput, Dir, Pattern } from '../sim/types';
import { NO_INPUT } from '../sim/types';
import { Board, STEP, cellOf, type ShoveHit, xOf, yOf } from './board';
import { type Plan, Search, type Target, distanceTo } from './search';

export type BotLevel = 'easy' | 'normal' | 'hard';

export interface Habits {
  /** Seconds between orders, and how much that wanders. */
  pace: number; wobble: number;
  /** Seconds to notice something new, and to think up a plan for it. */
  react: number; think: number;
  /** Formations looked at per plan, and how many orders ahead. */
  nodes: number; depth: number; weight: number;
  /** Most bodies it bothers with. */
  cap: number;
  /** What dropping a body on purpose costs, in hops: a crew spread over half the arena sometimes has no other way to turn. */
  fee: number;
  /** Chance per hop that the stick is held one hop too long. */
  slip: number;
  /** Chance to spot a hole (or a shaking tile) in time. */
  care: number;
  /** Chance to go and spoil a rival's lock, and how many hops it will walk for it. */
  spoil: number; reach: number;
  /** Chance to take a shove that is there for the taking. */
  bully: number;
  /** Orders looked ahead in Last crew standing. */
  sight: number;
}
export const HABITS: Record<BotLevel, Habits> = {
  easy: { pace: 0.52, wobble: 0.5, react: 0.95, think: 2.4, nodes: 350, depth: 16, weight: 4, cap: 4, fee: 20, slip: 0.07, care: 0.7, spoil: 0.12, reach: 2, bully: 0.12, sight: 1 },
  normal: { pace: 0.37, wobble: 0.4, react: 0.55, think: 1.05, nodes: 2500, depth: 28, weight: 3, cap: 6, fee: 20, slip: 0.018, care: 0.95, spoil: 0.5, reach: 3, bully: 0.25, sight: 2 },
  hard: { pace: 0.25, wobble: 0.2, react: 0.3, think: 0.35, nodes: 5000, depth: 40, weight: 2, cap: 6, fee: 20, slip: 0.004, care: 1, spoil: 0.8, reach: 4, bully: 0.45, sight: 3 },
};
/** Formations looked at per tick: a full-size plan takes a dozen frames instead of one long one. */
const PER_TICK = 160;
/** Longest think in ticks. After that it walks in the best direction found so far: a crew that stands and ponders looks asleep. */
const LONGEST = 45;

export class Bot {
  readonly habits: Habits;
  private readonly rng: Rng;
  private sim: Sim | null = null;
  private board!: Board;
  private planBoard!: Board;
  private readonly search = new Search();
  private searching = false;
  private searchBegan = 0;
  /** Last tick at which somebody shoved this crew. */
  private hitAt = -999;
  /** Shoves spent on the same lock lately, so two stubborn crews do not go on for ever. */
  private readonly fights = new Map<string, { n: number; at: number }>();
  private plan: Plan | null = null;
  private step = 0;
  /** Cells the plan starts from. */
  private from: number[] = [];
  private held: CrewInput = NO_INPUT;
  private holdUntil = 0;
  private nextAct = 0;
  private slipDir: number | null = null;
  private stuck = 0;
  /** Plans in a row that did not reach a pattern: think harder, and wander. */
  private failed = 0;
  private readonly noticed = new Map<number, number>();
  /** Chances are rolled once per situation, not once per frame. */
  private readonly rolls = new Map<string, boolean>();
  private readonly since = new Map<string, { from: number; last: number; need: number }>();
  private readonly hits: ShoveHit[] = [];
  private readonly out = new Uint16Array(8);

  constructor(readonly crew: number, readonly level: BotLevel, seed: number, habits: Partial<Habits> = {}) {
    this.habits = { ...HABITS[level], ...habits };
    this.rng = new Rng((seed * 7919 + crew * 104729 + 17) >>> 0);
  }

  think(sim: Sim): CrewInput {
    if (sim !== this.sim) this.meet(sim);
    const me = sim.crews[this.crew], t = sim.tick;
    if (sim.over || me.out || me.respawnAt !== null || !me.clones.length || sim.frozen(me)) {
      this.forget();
      this.nextAct = t + this.sec(this.habits.react * 0.7);
      return NO_INPUT;
    }
    for (const p of sim.patterns) if (!this.noticed.has(p.id)) this.noticed.set(p.id, t + this.sec(this.habits.react));
    // Being shoved is a surprise.
    for (const b of me.clones) if (b.motion.kind === 'shoved' && b.motion.start > this.hitAt) { this.hitAt = b.motion.start; this.nextAct = Math.max(this.nextAct, t + this.sec(this.habits.react)); }
    if (this.searching && !this.search.run(PER_TICK) && t - this.searchBegan > LONGEST) this.search.settle();
    if (this.searching && this.search.plan) {
      this.searching = false;
      this.plan = this.search.plan!;
      this.step = 0;
      this.failed = this.plan.solved ? 0 : Math.min(4, this.failed + 1);
    }
    if (t < this.holdUntil) return this.held;
    // Trembling tiles underfoot cut any thinking short.
    const alarm = t < this.nextAct && t > this.holdUntil + 5 && me.clones.some((b) => { const f = sim.grid.at(b.x, b.y)!; return f.state === 'shaking' && t - f.since > this.habits.react * 45; });
    if ((t < this.nextAct && !alarm) || me.clones.some((b) => b.sliding !== null)) return NO_INPUT;
    this.board.look(sim, this.crew);
    const cells = me.clones.map((b) => cellOf(b.x, b.y));
    const prev = me.lastOrder ?? -1;
    if (sim.options.mode === 'last') return this.survive(sim, me, cells, prev);
    return this.play(sim, me, cells, prev);
  }

  // ---- Small habits ---------------------------------------------------------
  private meet(sim: Sim): void {
    this.sim = sim;
    this.board = new Board(sim);
    this.planBoard = new Board(sim);
    this.noticed.clear();
    this.rolls.clear();
    this.since.clear();
    this.fights.clear();
    this.hitAt = -999;
    this.held = NO_INPUT;
    this.holdUntil = 0;
    this.nextAct = sim.tick + this.sec(this.habits.react);
    this.forget();
  }
  private forget(): void { this.plan = null; this.searching = false; this.slipDir = null; }
  /** Seconds to ticks, a bit different every time. */
  private sec(s: number): number { return Math.max(1, Math.round(s * TICK_RATE * (1 + this.habits.wobble * (this.rng.next() * 1.6 - 0.6)))); }
  private pace(): number { return Math.max(10, this.sec(this.habits.pace)); }
  private chance(p: number): boolean { return this.rng.next() < p; }
  private decide(key: string, p: number): boolean {
    let v = this.rolls.get(key);
    if (v === undefined) { if (this.rolls.size > 300) this.rolls.clear(); this.rolls.set(key, (v = this.chance(p))); }
    return v;
  }
  /** Things take a moment to register: true once `key` has been going on for the reaction time. */
  private seenFor(sim: Sim, key: string): boolean {
    const t = sim.tick, s = this.since.get(key);
    if (this.since.size > 200) this.since.clear();
    if (!s || t - s.last > 40) { this.since.set(key, { from: t, last: t, need: this.sec(this.habits.react) }); return false; }
    s.last = t;
    return t - s.from >= s.need;
  }
  private press(t: number, dir: number | null, button: 'clone' | 'shove' | null = null): CrewInput {
    this.held = { dir: dir as Dir | null, clone: button === 'clone', shove: button === 'shove' };
    this.holdUntil = t + 4;
    this.nextAct = t + this.pace() + (button === 'shove' ? 5 : 0);
    return this.held;
  }
  private wait(t: number, seconds: number): CrewInput { this.nextAct = t + this.sec(seconds); return NO_INPUT; }

  private hop(sim: Sim, dir: number, cells: number[], prev: number): CrewInput {
    // Now and then the stick stays down one hop too long. That is how most clones are lost on a couch.
    if (this.chance(this.habits.slip)) this.slipDir = dir;
    void cells; void prev;
    return this.press(sim.tick, dir);
  }

  // ---- Classic and Copycat -----------------------------------------------------
  private play(sim: Sim, me: Crew, cells: number[], prev: number): CrewInput {
    const t = sim.tick, { board, habits } = this;
    if (this.slipDir !== null) {
      const d = this.slipDir;
      this.slipDir = null;
      this.plan = null;
      const lost = board.step(cells, 0, cells.length, d, prev, this.out);
      if (!lost || !this.chance(habits.care)) return this.press(t, d);
    }
    if (cells.some((c) => board.shaky[c]) && this.decide(`s${t >> 5}`, habits.care)) {
      const d = this.escape(cells, prev);
      if (d !== null) { this.plan = null; return this.press(t, d); }
    }
    const mine = sim.patterns.find((p) => p.cells.every((q) => sim.cloneAt(q.x, q.y)?.crew === this.crew));
    const shove = this.shoveNow(sim, cells, prev, !!mine);
    if (shove !== null) return this.press(t, shove, 'shove');
    if (mine) {
      this.plan = null;
      if (me.ready && cells.length < Math.min(habits.cap, sim.rules.maxClones) && this.decide(`g${mine.id}`, 0.85)) {
        const d = this.stampSpot(sim, cells, mine);
        if (d !== null) return this.press(t, d, 'clone');
      }
      return this.wait(t, 0.12);
    }
    const spoil = this.spoil(sim, cells, prev);
    if (spoil) { this.plan = null; return spoil; }
    return this.follow(sim, me, cells, prev);
  }

  private follow(sim: Sim, me: Crew, cells: number[], prev: number): CrewInput {
    const t = sim.tick, { board, habits } = this;
    if (this.searching) return NO_INPUT;
    const { plan } = this;
    if (plan && (!plan.solved || sim.patterns.some((p) => p.id === plan.target))) {
      const next = plan.steps[this.step];
      const here = this.step ? plan.steps[this.step - 1].cells : this.from;
      if (next && same(here, cells) && (plan.solved || this.step < 6)) {
        if (next.a >= 4) {
          if (!me.ready) return this.wait(t, 0.08);
          const c = board.clone(cells, 0, cells.length, next.a - 4);
          if (c === next.cells[cells.length]) { this.step++; this.stuck = 0; return this.press(t, next.a - 4, 'clone'); }
        } else {
          // Small crews stamp as soon as it glows. Larger ones wait for the next hold.
          if (me.ready && cells.length < Math.min(habits.cap, 4) && !plan.steps.some((s, i) => i >= this.step && s.a >= 4) && this.decide(`e${plan.target}:${cells.length}`, 0.7)) {
            const d = this.stampSpot(sim, cells, null);
            if (d !== null) { this.plan = null; return this.press(t, d, 'clone'); }
          }
          const lost = board.step(cells, 0, cells.length, next.a, prev, this.out);
          const left = Array.from(this.out.subarray(0, cells.length)).filter((c) => c > 0);
          const ok = same(left, next.cells);
          if (ok || (lost > 0 && !this.chance(habits.care))) { this.step++; this.stuck = 0; return this.hop(sim, next.a, cells, prev); }
        }
      }
    }
    // A plan that got nowhere: somebody is in the way. Shove, or step aside.
    if (plan && !plan.steps.length && ++this.stuck > (this.failed > 2 ? 0 : 1)) {
      this.stuck = 0;
      this.plan = null;
      const open = [0, 1, 2, 3].filter((d) => !board.step(cells, 0, cells.length, d, prev, this.out) && board.blocked < cells.length && !cells.some((_, i) => board.shaky[this.out[i]]));
      for (let d = 0; d < 4; d++) if (board.shove(cells, 0, cells.length, d, prev, this.hits).length && this.chance(0.7)) return this.press(t, d, 'shove');
      if (open.length) return this.press(t, this.rng.pick(open));
      // Boxed in between holes: giving up one body beats standing there for good.
      const dear = this.failed > 3 && cells.length > 2 ? [0, 1, 2, 3].filter((d) => board.step(cells, 0, cells.length, d, prev, this.out) === 1) : [];
      if (dear.length) return this.press(t, this.rng.pick(dear));
      return this.wait(t, 0.3);
    }
    this.begin(sim, me, cells, prev, plan === null || !same(cells, this.from));
    return NO_INPUT;
  }

  private begin(sim: Sim, me: Crew, cells: number[], prev: number, fresh: boolean): void {
    const t = sim.tick, { habits } = this;
    this.plan = null;
    const targets = this.targets(sim, cells);
    if (!targets.length) { this.nextAct = t + 6; return; }
    const pace = habits.pace * TICK_RATE;
    const cap = Math.min(habits.cap, sim.rules.maxClones);
    const seconds = sim.chargeSeconds(me);
    this.from = cells;
    // A full crew in the wrong shape cannot stamp its way out. When no way was found, dropping a body to stamp it anew becomes a fair price.
    this.planBoard.look(sim, this.crew);
    this.search.start(this.planBoard, {
      cells, prev, targets, cap, readyIn: me.ready ? 0 : ((1 - me.charge) * seconds * TICK_RATE) / pace, recharge: (seconds * TICK_RATE) / pace,
      beltIn: (sim.beltAt - t) / pace, beltEvery: (sim.rules.beltEvery * TICK_RATE) / pace, limit: Math.min(8000, habits.nodes * (1 + this.failed)), maxDepth: habits.depth, fallFee: habits.fee * 0.5 ** Math.min(3, this.failed), weight: habits.weight, wander: this.failed * 1.2, turn: this.rng.int(4),
    });
    this.searching = true;
    this.searchBegan = t;
    // A new picture takes a moment to read; picking up an interrupted plan is quick.
    const key = targets.map((q) => q.id).join();
    this.nextAct = t + (fresh && !this.rolls.has('p' + key) ? this.sec(habits.think) : this.sec(habits.think * 0.25));
    this.rolls.set('p' + key, true);
  }

  private targets(sim: Sim, cells: number[]): Target[] {
    const list: Target[] = [];
    for (const p of sim.patterns) {
      if (sim.tick < (this.noticed.get(p.id) ?? 0)) continue;
      const q: Target = { id: p.id, plates: p.cells.map((c) => cellOf(c.x, c.y)), bias: 0 };
      // Longer patterns pay more; a pattern that somebody else is about to finish is worth less.
      let bias = -1.1 * (p.cells.length - 3);
      const mine = distanceTo(cells, q, this.board);
      if (this.level !== 'easy') for (const o of sim.crews) {
        if (o.index === this.crew || !o.clones.length) continue;
        const d = distanceTo(o.clones.map((b) => cellOf(b.x, b.y)), q, this.board);
        if (d < mine) bias += Math.min(5, (mine - d) * 0.6);
      }
      for (const c of q.plates) if (this.board.rival[c]) bias += 1.5;
      if (this.level === 'easy') bias += this.rng.next() * 4;
      q.bias = bias;
      list.push(q);
    }
    const low = Math.min(...list.map((q) => q.bias));
    for (const q of list) q.bias -= low;
    return list;
  }

  /** Best side for a new clone: somewhere safe that suits the patterns still to come. */
  private stampSpot(sim: Sim, cells: number[], holding: Pattern | null): number | null {
    const next = sim.patterns.filter((p) => p !== holding).map((p) => ({ id: p.id, plates: p.cells.map((c) => cellOf(c.x, c.y)), bias: 0 }));
    let best: number | null = null, low = 1e9;
    for (let d = 0; d < 4; d++) {
      const c = this.board.clone(cells, 0, cells.length, d);
      if (!c || this.board.shaky[c]) continue;
      let v = this.rng.next();
      for (let k = 0; k < 4; k++) if (this.board.floor[c + STEP[k]] === 0) v += 1;
      if (this.board.kind[c] === 3 || this.board.kind[c] === 2) v += 2;
      if (next.length) v += Math.min(...next.map((q) => distanceTo([...cells, c], q, this.board))) * 0.7;
      if (v < low) { low = v; best = d; }
    }
    return best;
  }

  /** First order of the quickest way off shaking tiles. */
  private escape(cells: number[], prev: number): number | null {
    const { board } = this, n = cells.length;
    let best: number | null = null, low = cells.filter((c) => board.shaky[c]).length * 3 - 0.1;
    const a = new Uint16Array(8), b = new Uint16Array(8);
    const bad = (o: Uint16Array) => { let v = 0; for (let i = 0; i < n; i++) if (!o[i] || board.shaky[o[i]]) v += 3; return v; };
    for (let d = 0; d < 4; d++) {
      const f = board.step(cells, 0, n, d, prev, a);
      let v = bad(a) + f + this.rng.next() * 0.2;
      if (!f && v >= 3) for (let e = 0; e < 4; e++) if (!board.step(a, 0, n, e, d, b)) v = Math.min(v, bad(b) + 0.5);
      if (v < low) { low = v; best = d; }
    }
    return best;
  }

  // ---- Shoving --------------------------------------------------------------------
  /** Is there a shove worth making from right here? */
  private shoveNow(sim: Sim, cells: number[], prev: number, holding: boolean): number | null {
    const { habits, board } = this;
    let best: number | null = null, top = 0.9;
    for (let d = 0; d < 4; d++) {
      let v = 0, who = 0;
      for (const h of board.shove(cells, 0, cells.length, d, prev, this.hits)) {
        who |= 1 << h.crew;
        if (h.falls) v += 2.5;
        if (holding) v += 0.8;
        for (const p of sim.patterns) if (p.cells.some((q) => cellOf(q.x, q.y) === h.from)) v += p.holder === h.crew ? 4 : 1;
      }
      if (v <= top || !this.seenFor(sim, `v${d}:${who}`)) continue;
      const p = v >= 4 ? Math.max(habits.spoil, habits.bully) : habits.bully;
      if (this.decide(`v${d}:${who}:${Math.floor(sim.tick / 150)}`, p)) { top = v; best = d; }
    }
    return best;
  }

  /** A rival is about to lock: walk to where a shove breaks it up. */
  private spoil(sim: Sim, cells: number[], prev: number): CrewInput | null {
    const { habits } = this, t = sim.tick;
    for (const p of sim.patterns) {
      const on = p.cells.map((q) => sim.cloneAt(q.x, q.y)?.crew ?? -1);
      const who = on.find((c) => c >= 0 && c !== this.crew);
      if (who === undefined) continue;
      const count = on.filter((c) => c === who).length;
      if (count < p.cells.length - 1 || !this.seenFor(sim, `c${p.id}:${who}`)) continue;
      // The same quarrel again and again leads nowhere: after a few shoves it is more likely to look for another pattern.
      const foe = `${p.id}:${who}`, past = this.fights.get(foe), tired = past && t - past.at < 600 ? past.n : 0;
      if (!this.decide(`q${foe}:${tired}`, 0.75 ** tired)) continue;
      // Copycat: working out whose clones those are takes a good look.
      if (!this.decide(`c${p.id}:${who}:${Math.floor(t / 150)}`, habits.spoil * (sim.options.mode === 'copycat' ? 0.6 : 1))) continue;
      const time = p.holder === who ? ((1 - p.progress) * sim.rules.holdTime) / habits.pace : 9;
      const marks = p.cells.filter((_, i) => on[i] === who).map((q) => cellOf(q.x, q.y));
      const d = this.reach(cells, prev, marks, Math.min(habits.reach, Math.floor(time)));
      if (d === null) continue;
      if (d >= 4) { this.fights.set(foe, { n: tired + 1, at: t }); return this.press(t, d - 4, 'shove'); }
      return this.press(t, d);
    }
    return null;
  }

  /** Fewest hops to a spot where a shove moves somebody off `marks`. Returns the first order, or 4 + direction to shove now. */
  private reach(cells: number[], prev: number, marks: number[], hops: number): number | null {
    const { board, out } = this, n = cells.length;
    let layer: { c: number[]; first: number; prev: number }[] = [{ c: cells, first: -1, prev }];
    const seen = new Set<string>();
    for (let k = 0; k <= hops; k++) {
      const next: typeof layer = [];
      for (const s of layer) {
        for (let d = 0; d < 4; d++) if (board.shove(s.c, 0, n, d, s.prev, this.hits).some((h) => marks.includes(h.from))) return s.first < 0 ? 4 + d : s.first;
        if (k === hops) continue;
        for (let d = 0; d < 4; d++) {
          if (board.step(s.c, 0, n, d, s.prev, out) || board.blocked === n) continue;
          const c = Array.from(out.subarray(0, n)), key = c.join();
          if (seen.has(key) || c.some((q) => board.shaky[q])) continue;
          // Not getting closer: leave it.
          if (Math.min(...c.map((q) => Math.min(...marks.map((m) => Math.abs(xOf(q) - xOf(m)) + Math.abs(yOf(q) - yOf(m)))))) > hops - k + 1) continue;
          seen.add(key);
          next.push({ c, first: s.first < 0 ? d : s.first, prev: d });
        }
      }
      layer = next;
    }
    return null;
  }

  // ---- Last crew standing ------------------------------------------------------------
  private survive(sim: Sim, me: Crew, cells: number[], prev: number): CrewInput {
    void me;
    const { board, habits } = this, t = sim.tick, n = cells.length;
    if (this.slipDir !== null) {
      const d = this.slipDir;
      this.slipDir = null;
      if (!board.step(cells, 0, n, d, prev, this.out) || !this.chance(habits.care)) return this.press(t, d);
    }
    const worth = this.worth(sim);
    const knock = (c: ArrayLike<number>, m: number, p: number): number => {
      let top = 0;
      for (let d = 0; d < 4; d++) {
        let v = 0;
        for (const h of board.shove(c, 0, m, d, p, this.hits)) v += h.falls ? 5 : board.shaky[h.from + STEP[d]] ? 1.5 : 0.25;
        if (v > top) top = v;
      }
      return top;
    };
    const rate = (c: ArrayLike<number>, m: number): number => {
      let v = 0;
      for (let i = 0; i < m; i++) v += c[i] ? worth[c[i]] : -9;
      return v;
    };
    // Shove first, if it throws someone off.
    let best = -1, top = 0;
    for (let d = 0; d < 4; d++) {
      let v = 0;
      for (const h of board.shove(cells, 0, n, d, prev, this.hits)) v += h.falls ? 5 : board.shaky[h.from + STEP[d]] ? 2 : 0.3;
      if (v > top) { top = v; best = d; }
    }
    if (best >= 0 && this.decide(`k${best}:${Math.floor(t / 45)}`, top >= 2 ? Math.min(1, habits.bully + 0.15) : habits.bully * 0.35)) return this.press(t, best, 'shove');
    const look = (c: ArrayLike<number>, m: number, p: number, left: number): number => {
      const now = rate(c, m) + knock(c, m, p) * 0.55;
      if (!left) return now;
      let v = now;
      for (let d = 0; d < 4; d++) {
        const o = new Uint16Array(8);
        const lost = board.step(c, 0, m, d, p, o);
        let k = 0;
        for (let i = 0; i < m; i++) if (o[i]) o[k++] = o[i];
        const w = (k ? look(o, k, d, left - 1) : 0) - lost * 9 - 0.25;
        if (w > v) v = w;
      }
      return now * 0.35 + v * 0.65;
    };
    const stay = look(cells, n, prev, 0) + (this.level === 'easy' ? 0 : -0.15);
    let move = -1, high = stay;
    const careless = !this.chance(habits.care);
    for (let d = 0; d < 4; d++) {
      const o = new Uint16Array(8);
      const lost = board.step(cells, 0, n, d, prev, o);
      if (board.blocked === n) continue;
      let k = 0;
      for (let i = 0; i < n; i++) if (o[i]) o[k++] = o[i];
      const v = (k ? look(o, k, d, habits.sight - 1) : -20) - (careless ? 0 : lost * 9) + this.rng.next() * (this.level === 'easy' ? 3 : 0.5);
      if (v > high) { high = v; move = d; }
    }
    if (move < 0) return this.wait(t, 0.2);
    return this.hop(sim, move, cells, prev);
  }

  /** How good it is to stand on each tile: away from edges, shaking tiles and the ring that drops next, close to a rival on an edge. */
  private worth(sim: Sim): Float32Array {
    const { board } = this;
    const v = new Float32Array(board.size);
    const { w, h } = board;
    const late = Math.min(1, Math.max(0, (sim.time - sim.rules.shrinkStart + 6) / 8));
    let ring = 9;
    const ringOf = (x: number, y: number) => Math.min(x, y, w - 1 - x, h - 1 - y);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = cellOf(x, y); if (board.floor[c] === 1 && !board.shaky[c]) ring = Math.min(ring, ringOf(x, y)); }
    const prey: number[] = [];
    for (let c = 0; c < board.size; c++) if (board.rival[c]) for (let d = 0; d < 4; d++) if (!board.floor[c + STEP[d]]) prey.push(c - STEP[d]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = cellOf(x, y);
      if (board.shaky[c]) { v[c] = -6; continue; }
      let s = -0.12 * (Math.abs(x - (w - 1) / 2) + Math.abs(y - (h - 1) / 2)) * (0.5 + late);
      if (ringOf(x, y) === ring) s -= 0.4 + 2 * late;
      for (let d = 0; d < 4; d++) if (!board.floor[c + STEP[d]]) {
        s -= 0.35;
        // An edge behind you and a rival in front of you is a bad place to be.
        if (board.rival[c - STEP[d]] || board.rival[c - 2 * STEP[d]]) s -= 1.6;
      }
      let near = 99;
      for (const p of prey) near = Math.min(near, Math.abs(xOf(p) - x) + Math.abs(yOf(p) - y));
      if (near < 6) s += (6 - near) * 0.09;
      v[c] = s;
    }
    return v;
  }
}

const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((c, i) => c === b[i]);

import { RULES, TICK_RATE, type Rules } from '../config';
import { Grid } from './grid';
import { centre, pickPattern } from './patterns';
import { Rng, dist } from './rng';
import { clonePlace, orderFor, resolveMoves, settleOrder, slideOrder } from './rules';
import type { Clone, Crew, CrewInput, Dir, MatchOptions, MotionKind, Pattern, Pos, SimEvent, Tile } from './types';
import { DX, DY, NO_INPUT, opposite } from './types';

interface Control {
  prev: CrewInput;
  /** Presses that wait for their turn. They are carried out in the order they were made. */
  push: { dir: Dir; at: number } | null;
  clonePush: { dir: Dir | null; at: number } | null;
  shovePush: number;
  nextHop: number; earliest: number; repeats: number; teetered: boolean; shoveReady: number;
}

/** Everything about a match that changes while it runs. Plain data, so it can also travel as JSON (where Infinity turns into null). */
export interface SimState {
  tick: number; over: boolean; winners: number[]; overtime: boolean; beltAt: number; shrinkQueue: Pos[][]; shrinkAt: number; rng: number;
  control: Control[]; crews: Crew[]; patterns: Pattern[]; tiles: Pick<Tile, 'hp' | 'state' | 'since'>[];
  landings: { at: number; x: number; y: number }[]; blame: [number, { crew: number; at: number }][];
  lastCentre: Pos | null; nextId: number; nextPattern: number; starterCount: number; solvedAt: number;
}

/** How long a falling body stays around for drawing. */
const FALL_SECONDS = 1.1;

const copyControl = (k: Control): Control => ({ ...k, push: k.push && { ...k.push }, clonePush: k.clonePush && { ...k.clonePush } });
const copyCrew = (c: Crew): Crew => ({
  ...c, clones: c.clones.map((b) => ({ ...b })), falling: c.falling.map((b) => ({ ...b })), stats: { ...c.stats }, budget: c.budget ?? Infinity, cheerUntil: c.cheerUntil ?? Infinity,
});

/**
 * One match (or one round, or one puzzle attempt). No drawing, sound or clocks in here: call step() 60 times a second,
 * read the public fields, and react to `events`, which holds what happened in the latest step.
 */
export class Sim {
  readonly rules: Rules;
  readonly grid: Grid;
  readonly crews: Crew[] = [];
  patterns: Pattern[] = [];
  events: SimEvent[] = [];
  tick = 0;
  over = false;
  winners: number[] = [];
  overtime = false;
  /** Next conveyor step. */
  beltAt: number;
  /** Tiles about to drop in the shrinking arena are 'shaking'. */
  private shrinkQueue: Pos[][] = [];
  private shrinkAt = 0;
  private readonly rng: Rng;
  private readonly control: Control[] = [];
  private readonly occ = new Map<number, Clone>();
  private readonly landings: { at: number; x: number; y: number }[] = [];
  /** Who pushed a body last, by body id. */
  private readonly blame = new Map<number, { crew: number; at: number }>();
  private lastCentre: Pos | null = null;
  private nextId = 1;
  private nextPattern = 1;
  private starterCount = 0;
  private solvedAt = 0;
  /** A guess at what comes next (online play). It never declares a winner: only the real match does that. */
  guess = false;

  constructor(readonly options: MatchOptions) {
    this.rules = { ...RULES, ...options.rules };
    if (this.rules.winScore === RULES.winScore) this.rules.winScore += this.rules.perEmptySeat * Math.max(0, 4 - options.looks.length);
    this.grid = new Grid(options.arena, this.rules.crumbleHits);
    this.rng = new Rng(options.seed);
    this.beltAt = this.ticks(this.rules.beltEvery);
    const { mode, puzzle } = options;
    options.looks.forEach((look, index) => {
      this.crews.push({
        index, look, clones: [], falling: [], score: 0, charge: 0, ready: false, facing: 1, aiming: false, aim: 0, ghost: null,
        frozenUntil: 0, shoveStart: 0, shoveUntil: 0, cheerUntil: 0, teeterUntil: 0, respawnAt: null, out: false, revealUntil: 0,
        budget: puzzle ? puzzle.budget : Infinity, lastOrder: null,
        stats: { hops: 0, bumps: 0, clones: 0, shoves: 0, hits: 0, falls: 0, locks: 0, knockouts: 0, biggest: 0 },
      });
      this.control.push({ prev: NO_INPUT, push: null, nextHop: 0, earliest: 0, repeats: 0, teetered: false, shoveReady: 0, shovePush: -999, clonePush: null });
    });
    if (puzzle) {
      for (const [x, y] of puzzle.start) this.addClone(this.crews[0], x, y, null);
      for (const [x, y] of puzzle.rivals ?? []) this.addClone(this.crews[1], x, y, null);
      this.patterns.push({ id: this.nextPattern++, cells: this.grid.plates.map((p) => ({ ...p })), lit: 0, holder: null, progress: 0 });
    } else {
      const spots = this.spawnSpots();
      const count = mode === 'last' ? this.rules.lastStartClones : mode === 'copycat' ? this.rules.copycatStartClones : this.rules.startClones;
      // Round-robin, so nobody's formation crowds out a neighbour.
      for (let n = 0; n < count; n++) for (const c of this.crews) {
        const p = this.nearestFree(spots[c.index]);
        if (p) this.addClone(c, p.x, p.y, null);
      }
      if (mode === 'last') { this.planShrink(); this.shrinkAt = this.ticks(this.rules.shrinkStart); }
      else for (let i = 0; i < this.rules.patterns; i++) this.lightPattern();
    }
    for (const c of this.crews) { c.stats.biggest = c.clones.length; for (const k of c.clones) { k.setAt = 0; k.motion.start = k.motion.end = -60; } }
    this.refreshFlags();
  }

  // ---- Reading the match ---------------------------------------------------
  ticks(seconds: number): number { return Math.round(seconds * TICK_RATE); }
  get time(): number { return this.tick / TICK_RATE; }
  /** Seconds left on the clock (0 in overtime). Counts up in puzzles and Last crew standing. */
  get clock(): number { return this.timed ? Math.max(0, this.rules.matchTime - this.time) : this.time; }
  get timed(): boolean { return this.options.mode === 'classic' || this.options.mode === 'copycat'; }
  cloneAt(x: number, y: number): Clone | null { return this.occ.get(this.key(x, y)) ?? null; }
  frozen(c: Crew): boolean { return this.tick < c.frozenUntil; }
  chargeSeconds(c: Crew): number { return this.rules.chargeTime + this.rules.chargePerExtra * Math.max(0, c.clones.length - 3); }

  // ---- Copies ----------------------------------------------------------------
  /** A copy of the match as it stands. A sim made with the same options can go on from it. */
  state(): SimState {
    return {
      tick: this.tick, over: this.over, winners: [...this.winners], overtime: this.overtime, beltAt: this.beltAt, shrinkQueue: [...this.shrinkQueue], shrinkAt: this.shrinkAt,
      rng: this.rng.state, control: this.control.map(copyControl), crews: this.crews.map(copyCrew), patterns: this.patterns.map((p) => ({ ...p })),
      tiles: this.grid.tiles.map(({ hp, state, since }) => ({ hp, state, since })), landings: this.landings.map((l) => ({ ...l })), blame: [...this.blame].map(([id, b]) => [id, { ...b }]),
      lastCentre: this.lastCentre, nextId: this.nextId, nextPattern: this.nextPattern, starterCount: this.starterCount, solvedAt: this.solvedAt,
    };
  }
  /** Goes on from this copy. The crews and tiles stay the same objects, so the picture need not be loaded again. */
  restore(s: SimState): void {
    this.tick = s.tick; this.over = s.over; this.winners = [...s.winners]; this.overtime = s.overtime; this.beltAt = s.beltAt;
    this.shrinkQueue = [...s.shrinkQueue]; this.shrinkAt = s.shrinkAt; this.rng.state = s.rng;
    s.control.forEach((k, i) => Object.assign(this.control[i], copyControl(k)));
    s.crews.forEach((c, i) => Object.assign(this.crews[i], copyCrew(c)));
    this.patterns = s.patterns.map((p) => ({ ...p }));
    s.tiles.forEach((t, i) => Object.assign(this.grid.tiles[i], t));
    this.landings.splice(0, Infinity, ...s.landings.map((l) => ({ ...l })));
    this.blame.clear();
    for (const [id, b] of s.blame) this.blame.set(id, { ...b });
    this.lastCentre = s.lastCentre; this.nextId = s.nextId; this.nextPattern = s.nextPattern; this.starterCount = s.starterCount; this.solvedAt = s.solvedAt;
    this.occ.clear();
    for (const c of this.crews) for (const b of c.clones) this.place(b);
    this.events = [];
  }
  /** One number for the whole match. Two machines that agree on it are playing the same match. */
  hash(): number {
    let a = 2166136261;
    const add = (...v: number[]) => { for (const n of v) a = Math.imul(a ^ (n | 0), 16777619); };
    add(this.tick, Number(this.over), this.rng.state, this.nextId, this.nextPattern, this.beltAt, this.shrinkAt, this.landings.length);
    this.crews.forEach((c, i) => {
      add(c.score, Math.round(c.charge * 1e4), c.frozenUntil, c.respawnAt ?? -1, c.clones.length, Number(c.out), this.control[i].nextHop, this.control[i].shoveReady);
      for (const b of c.clones) add(b.id, b.x, b.y, b.facing, b.sliding ?? -1);
    });
    for (const p of this.patterns) add(p.id, Math.round(p.progress * 1e4), p.cells[0].x, p.cells[0].y);
    for (const t of this.grid.tiles) if (t.kind !== 'floor' || t.state !== 'solid') add(t.hp, t.since, t.state.length);
    return a >>> 0;
  }

  // ---- One step --------------------------------------------------------------
  step(inputs: readonly CrewInput[]): SimEvent[] {
    this.events = [];
    if (this.over) return this.events;
    this.tick++;
    this.updateLandings();
    this.updateTiles();
    for (const c of this.inTurn()) this.updateCrew(c, inputs[c.index] ?? NO_INPUT);
    this.updateSlides();
    this.updateBelts();
    this.refreshFlags();
    if (this.options.mode !== 'last') this.updatePatterns();
    this.updateClock();
    return this.events;
  }

  /** All crews, somebody else first every tick, so no seat has an edge when two crews want the same tile. */
  private inTurn(): Crew[] { const n = this.tick % this.crews.length; return [...this.crews.slice(n), ...this.crews.slice(0, n)]; }

  // ---- Crew orders -----------------------------------------------------------
  private updateCrew(c: Crew, input: CrewInput): void {
    const k = this.control[c.index], r = this.rules, t = this.tick;
    const { prev } = k;
    k.prev = { ...input };
    c.falling = c.falling.filter((b) => t < b.motion.end);
    const newPush = input.dir !== null && input.dir !== prev.dir;
    if (newPush) { k.push = { dir: input.dir!, at: t }; k.repeats = 0; k.teetered = false; }
    if (input.shove && !prev.shove) k.shovePush = t;
    if (input.clone && !prev.clone) k.clonePush = { dir: input.dir, at: t };
    if (c.out) return;
    if (c.respawnAt !== null) { if (t >= c.respawnAt) this.respawn(c); return; }
    this.updateCharge(c);
    // Letting go of the button during a shock calls the aiming off. Otherwise it goes on afterwards.
    if (this.frozen(c)) { c.aiming &&= input.clone; c.ghost = null; c.teeterUntil = 0; k.repeats = 0; k.teetered = false; return; }

    const buffer = this.ticks(r.inputBuffer);
    if (k.push && t - k.push.at > buffer) k.push = null;
    // A finished tap that still waits for the last hop to land comes before a button pressed after it.
    const tapFirst = k.push !== null && input.dir === null && !c.aiming;

    // Clone: with the stick held it stamps at once on that side. With the stick at rest, hold to aim, let go to stamp.
    const press = k.clonePush;
    if (press && this.options.mode !== 'last' && !(tapFirst && k.push!.at < press.at)) {
      k.clonePush = null;
      if (t - press.at <= buffer) {
        const dir = press.dir ?? (press.at < t ? input.dir : null);
        c.aim = dir ?? c.facing;
        if (dir === null && input.clone) c.aiming = true;
        else if (this.tryClone(c, c.aim)) k.nextHop = Math.max(k.nextHop, t + this.ticks(r.hopRepeat));
        // Pointing and pressing is one gesture: the same push must not walk the crew away as well.
        if (dir !== null || c.aiming) k.push = null;
        if (dir !== null && newPush) k.nextHop = Math.max(k.nextHop, t + this.ticks(r.hopRepeat));
      }
    } else if (c.aiming) {
      if (input.dir !== null) { c.aim = input.dir; k.push = null; }
      // Thumbs leave the button and the stick at slightly different times: a stick still held gets a moment to come back.
      if (!input.clone) { c.aiming = false; this.tryClone(c, c.aim); k.nextHop = Math.max(k.nextHop, t + this.ticks(r.aimRest)); }
    }
    c.ghost = c.ready ? clonePlace(this.grid, c.clones, c.aiming ? c.aim : c.facing, this.rivalTest(c)) : null;

    if (t - k.shovePush <= buffer && t >= k.shoveReady && t >= k.earliest && !(tapFirst && k.push && k.push.at < k.shovePush)) { k.shovePush = -999; this.shove(c, input.dir); return; }
    if (c.aiming || t < c.shoveUntil) return;
    // A fresh push may cut the repeat pause or a teeter short, but never the hop itself.
    const fresh = k.push?.dir ?? null;
    if (t < (fresh === null ? k.nextHop : k.earliest)) return;
    const dir = fresh ?? input.dir;
    if (dir === null) { c.teeterUntil = 0; return; }
    // Nobody can hop while the whole crew slides: the push waits.
    if (c.clones.every((b) => b.sliding !== null)) { if (k.push) k.push.at = t; return; }
    // A held stick that would lose someone makes the crew teeter first. Everyone can see it. Including, hopefully, you.
    if (fresh === null && !k.teetered) {
      const doomed = this.preview(c, dir);
      if (doomed.length) {
        k.teetered = true;
        c.teeterUntil = t + this.ticks(r.teeterTime);
        k.nextHop = c.teeterUntil;
        this.events.push({ type: 'teeter', crew: c.index, clones: doomed });
        return;
      }
    }
    k.push = null;
    k.teetered = false;
    c.teeterUntil = 0;
    this.hop(c, dir);
    k.earliest = t + this.ticks(r.hopTime);
    k.nextHop = t + this.ticks(r.hopRepeat + (k.repeats === 0 ? r.hopFirstRepeat : 0));
    k.repeats++;
    // A button that let this tap go first starts its own wait now.
    if (tapFirst && t - k.shovePush <= buffer) k.shovePush = t;
    if (tapFirst && k.clonePush) k.clonePush.at = t;
  }

  /** Bodies that the current push would send into a hole. */
  wouldFall(crew: number): number[] {
    const d = this.control[crew].prev.dir;
    return d === null ? [] : this.preview(this.crews[crew], d);
  }

  private preview(c: Crew, order: Dir): number[] {
    const dirs = this.dirsFor(c, order);
    const res = resolveMoves(this.grid, c.clones, dirs, this.rivalTest(c));
    // On ice the edge may be a slide away.
    const icy = c.clones.some((b, i) => res[i].moves && this.grid.at(b.x + DX[dirs[i]!], b.y + DY[dirs[i]!])?.kind === 'ice');
    if (icy && c.clones.every((b) => b.sliding === null)) {
      const end = settleOrder(this.grid, c.clones, order, c.lastOrder, this.rivalTest(c)).cells;
      return c.clones.filter((_, i) => !end[i]).map((b) => b.id);
    }
    return c.clones.filter((_, i) => res[i].falls).map((b) => b.id);
  }

  private dirsFor(c: Crew, order: Dir): (Dir | null)[] {
    return c.clones.map((b, i) => (b.sliding !== null ? null : orderFor(this.grid, c.clones, i, order, c.lastOrder)));
  }

  private hop(c: Crew, order: Dir): void {
    const dirs = this.dirsFor(c, order);
    const res = resolveMoves(this.grid, c.clones, dirs, this.rivalTest(c));
    const bodies = [...c.clones];
    const dur = this.rules.hopTime;
    c.facing = order;
    c.lastOrder = order;
    let moved = 0, blocked = 0;
    for (const b of bodies) this.lift(b);
    const doomed: Clone[] = [];
    bodies.forEach((b, i) => {
      const d = dirs[i];
      if (d === null) { this.place(b); return; }
      b.facing = d;
      if (!res[i].moves) {
        blocked++;
        this.place(b);
        this.move(b, 'bump', b.x, b.y, d, dur);
        this.events.push({ type: 'bump', crew: c.index, clone: b.id, x: b.x + DX[d], y: b.y + DY[d], dir: d, into: res[i].by! });
        return;
      }
      moved++;
      if (res[i].falls) { doomed.push(b); return; }
      this.move(b, 'hop', b.x + DX[d], b.y + DY[d], d, dur);
      this.place(b);
      this.arrive(b, d, dur);
    });
    c.stats.hops++;
    if (blocked) c.stats.bumps++;
    this.events.push({ type: 'hop', crew: c.index, dir: order, moved, blocked });
    for (const b of doomed) this.fall(b, b.facing, null, dur);
  }

  private tryClone(c: Crew, dir: Dir): boolean {
    const fail = (reason: 'charging' | 'blocked' | 'full') => { this.events.push({ type: 'cloneFail', crew: c.index, reason }); return false; };
    if (c.clones.length >= this.rules.maxClones || c.budget <= 0) return fail('full');
    if (!c.ready) return fail('charging');
    const p = clonePlace(this.grid, c.clones, dir, this.rivalTest(c));
    if (!p) return fail('blocked');
    const parent = c.clones[c.clones.length - 1];
    c.facing = dir;
    const b = this.addClone(c, p.x, p.y, parent);
    c.charge = 0;
    c.ready = false;
    c.budget--;
    c.stats.clones++;
    c.stats.biggest = Math.max(c.stats.biggest, c.clones.length);
    if (this.options.puzzle && c.budget > 0) { c.charge = 1; c.ready = true; }
    this.landings.push({ at: this.tick, x: p.x, y: p.y });
    this.events.push({ type: 'clone', crew: c.index, clone: b.id, x: p.x, y: p.y, dir, count: c.clones.length });
    return true;
  }

  private shove(c: Crew, pointed: Dir | null): void {
    const r = this.rules, t = this.tick;
    const k = this.control[c.index];
    if (pointed !== null) {
      c.facing = pointed;
      c.clones.forEach((b, i) => { b.facing = orderFor(this.grid, c.clones, i, pointed, c.lastOrder) ?? b.facing; });
    }
    c.shoveStart = t;
    c.shoveUntil = t + this.ticks(r.shoveTime);
    k.shoveReady = t + this.ticks(r.shoveCooldown);
    k.push = null;
    c.stats.shoves++;
    let hits = 0;
    // All arms go out together, so nobody is passed on from one clone to the next.
    const pushed = new Set<Clone>();
    for (const b of [...c.clones]) {
      const f = b.facing;
      const own = (x: number, y: number) => { const o = this.cloneAt(x, y); return o && o.crew === c.index ? o : null; };
      if (own(b.x + DX[f], b.y + DY[f]) || this.grid.glass(b.x, b.y, f)) continue;
      // Bodies in line behind add their weight.
      let force = 1;
      for (let x = b.x, y = b.y; ; force++) {
        if (this.grid.glass(x, y, opposite(f))) break;
        x -= DX[f]; y -= DY[f];
        const o = own(x, y);
        if (!o || o.facing !== f) break;
      }
      const line: Clone[] = [];
      let x = b.x + DX[f], y = b.y + DY[f], stuck = false;
      for (let o = this.cloneAt(x, y); o; o = this.cloneAt(x, y)) {
        if (o.crew === c.index || pushed.has(o) || t < o.protectedUntil || this.grid.glass(x, y, f)) { stuck = true; break; }
        line.push(o);
        x += DX[f]; y += DY[f];
      }
      if (!line.length || stuck || line.length > force || this.grid.isWall(x, y)) continue;
      for (const o of line.reverse()) {
        pushed.add(o);
        this.blame.set(o.id, { crew: c.index, at: t });
        this.events.push({ type: 'shoved', crew: o.crew, by: c.index, clone: o.id, dir: f });
        hits++;
        const tx = o.x + DX[f], ty = o.y + DY[f];
        this.lift(o);
        if (this.grid.isVoid(tx, ty)) { this.fall(o, f, c.index, r.shovedTime); continue; }
        this.move(o, 'shoved', tx, ty, f, r.shovedTime);
        this.place(o);
        this.arrive(o, f, r.shovedTime);
      }
    }
    c.stats.hits += hits;
    this.events.push({ type: 'shove', crew: c.index, hits });
  }

  private updateCharge(c: Crew): void {
    if (this.options.mode === 'last' || c.ready) return;
    if (c.budget <= 0 || c.clones.length >= this.rules.maxClones) { c.charge = 0; return; }
    c.charge = this.options.puzzle ? 1 : Math.min(1, c.charge + 1 / this.ticks(this.chargeSeconds(c)));
    if (c.charge >= 1 - 1e-9) { c.charge = 1; c.ready = true; this.events.push({ type: 'ready', crew: c.index }); }
  }

  // ---- Bodies ------------------------------------------------------------------
  private key(x: number, y: number): number { return (y + 2) * 64 + x + 2; }
  private lift(b: Clone): void { if (this.occ.get(this.key(b.x, b.y)) === b) this.occ.delete(this.key(b.x, b.y)); }
  private place(b: Clone): void { this.occ.set(this.key(b.x, b.y), b); }
  private rivalTest(c: Crew): (x: number, y: number) => boolean {
    return (x, y) => { const o = this.cloneAt(x, y); return !!o && o.crew !== c.index; };
  }

  private move(b: Clone, kind: MotionKind, tx: number, ty: number, dir: Dir, seconds: number): void {
    b.motion = { kind, fx: b.x, fy: b.y, tx, ty, start: this.tick, end: this.tick + this.ticks(seconds), dir };
    b.x = tx;
    b.y = ty;
  }

  /** Called when a body has started moving onto a tile: ice carries it on, crumbling tiles count the landing. */
  private arrive(b: Clone, dir: Dir, seconds: number): void {
    const tile = this.grid.at(b.x, b.y);
    const at = this.tick + this.ticks(seconds);
    b.sliding = tile?.kind === 'ice' ? dir : null;
    b.slideNext = at;
    if (tile?.kind === 'crumble') this.landings.push({ at, x: b.x, y: b.y });
  }

  private addClone(c: Crew, x: number, y: number, parent: Clone | null): Clone {
    const b: Clone = {
      id: this.nextId++, crew: c.index, x: parent?.x ?? x, y: parent?.y ?? y, facing: parent?.facing ?? c.facing, born: this.tick,
      setAt: this.tick + this.ticks(this.rules.setTime), motion: null!, sliding: null, slideNext: 0, mirrored: false, onStripe: false,
      echo: null, protectedUntil: 0,
    };
    this.move(b, 'spawn', x, y, b.facing, this.rules.setTime);
    c.clones.push(b);
    this.place(b);
    return b;
  }

  private fall(b: Clone, dir: Dir, by: number | null, hopSeconds: number): void {
    const c = this.crews[b.crew], r = this.rules;
    const seen = this.blame.get(b.id);
    if (by === null && seen && this.tick - seen.at < this.ticks(1)) by = seen.crew;
    c.clones.splice(c.clones.indexOf(b), 1);
    this.lift(b);
    const over = this.grid.isVoid(b.x, b.y);
    this.move(b, 'fall', b.x + (over ? 0 : DX[dir]), b.y + (over ? 0 : DY[dir]), dir, hopSeconds + FALL_SECONDS);
    b.sliding = null;
    c.falling.push(b);
    this.blame.delete(b.id);
    c.stats.falls++;
    if (by !== null) this.crews[by].stats.knockouts++;
    c.frozenUntil = Math.max(c.frozenUntil, this.tick + this.ticks(hopSeconds + r.freezeTime));
    c.ghost = null;
    this.control[c.index].push = null;
    this.control[c.index].clonePush = null;
    this.events.push({ type: 'fall', crew: c.index, clone: b.id, x: b.x, y: b.y, by, left: c.clones.length });
    if (c.clones.length) return;
    c.aiming = false;
    c.charge = 0;
    c.ready = false;
    c.lastOrder = null;
    this.events.push({ type: 'wipe', crew: c.index });
    if (this.options.mode === 'last') {
      c.out = true;
      this.events.push({ type: 'out', crew: c.index, place: this.crews.filter((o) => !o.out).length + 1 });
    } else if (!this.options.puzzle) c.respawnAt = this.tick + this.ticks(r.respawnTime);
  }

  private respawn(c: Crew): void {
    const p = this.nearestFree(this.spawnSpots()[c.index]);
    if (!p) return;
    c.respawnAt = null;
    c.frozenUntil = 0;
    const b = this.addClone(c, p.x, p.y, null);
    b.protectedUntil = this.tick + this.ticks(this.rules.protectTime);
    b.setAt = this.tick;
    this.events.push({ type: 'respawn', crew: c.index, x: p.x, y: p.y });
  }

  private spawnSpots(): Pos[] {
    const s = this.grid.spawns;
    // Two crews start in opposite corners.
    return this.crews.length === 2 ? [s[0], s[2]] : s;
  }

  private nearestFree(from: Pos): Pos | null {
    let best: Pos | null = null, bd = Infinity;
    for (let y = 0; y < this.grid.h; y++) for (let x = 0; x < this.grid.w; x++) {
      const t = this.grid.at(x, y)!;
      if (!this.grid.isFloor(x, y) || t.state !== 'solid' || t.kind === 'ice' || t.kind === 'belt' || this.cloneAt(x, y)) continue;
      if (this.grid.farSide(x) !== this.grid.farSide(from.x)) continue;
      const d = dist(x - from.x, y - from.y) + (this.patterns.some((p) => p.cells.some((q) => q.x === x && q.y === y)) ? 3 : 0);
      if (d < bd) { bd = d; best = { x, y }; }
    }
    return best;
  }

  private refreshFlags(): void {
    for (const c of this.crews) for (const b of c.clones) {
      b.mirrored = this.grid.glassX !== null && this.grid.farSide(b.x) !== this.grid.farSide(c.clones[0].x);
      b.onStripe = this.grid.at(b.x, b.y)?.kind === 'stripe';
      b.echo = b.onStripe ? c.lastOrder : null;
    }
  }

  // ---- Floor -------------------------------------------------------------------
  private updateLandings(): void {
    for (let i = this.landings.length - 1; i >= 0; i--) {
      const l = this.landings[i];
      if (this.tick < l.at) continue;
      this.landings.splice(i, 1);
      const t = this.grid.at(l.x, l.y);
      if (!t || t.kind !== 'crumble' || t.state !== 'solid' || this.isLit(l.x, l.y)) continue;
      t.hp--;
      this.events.push({ type: 'crack', x: l.x, y: l.y, hp: t.hp });
      if (t.hp <= 0) this.shake(l.x, l.y);
    }
  }

  private shake(x: number, y: number): void {
    const t = this.grid.at(x, y)!;
    t.state = 'shaking';
    t.since = this.tick;
    this.events.push({ type: 'shake', x, y });
  }

  private updateTiles(): void {
    const last = this.options.mode === 'last';
    const shake = this.ticks(last ? this.rules.shrinkWarn : this.rules.crumbleShake);
    if (last && this.tick >= this.shrinkAt && this.shrinkQueue.length) {
      this.shrinkAt = this.tick + this.ticks(this.rules.shrinkEvery);
      for (const p of this.shrinkQueue.shift()!) {
        const t = this.grid.at(p.x, p.y)!;
        if (t.state === 'gone') t.hp = -1; // never grows back
        else { this.shake(p.x, p.y); t.hp = -1; }
      }
    }
    for (let y = 0; y < this.grid.h; y++) for (let x = 0; x < this.grid.w; x++) {
      const t = this.grid.at(x, y)!;
      if (t.state === 'shaking' && this.tick - t.since >= (t.hp < 0 ? shake : this.ticks(this.rules.crumbleShake))) {
        t.state = 'gone';
        t.since = this.tick;
        this.events.push({ type: 'drop', x, y });
        const b = this.cloneAt(x, y);
        if (b) this.fall(b, b.facing, null, 0);
      } else if (t.state === 'gone' && t.kind === 'crumble' && t.hp >= 0 && this.tick - t.since >= this.ticks(this.rules.crumbleRegrow)) this.mend(x, y);
    }
  }

  private mend(x: number, y: number): void {
    const t = this.grid.at(x, y)!;
    t.hp = this.rules.crumbleHits;
    if (t.state === 'gone') this.events.push({ type: 'return', x, y });
    t.state = 'solid';
    t.since = this.tick;
  }

  private planShrink(): void {
    const { w, h } = this.grid;
    const cells: (Pos & { ring: number; a: number })[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (this.grid.at(x, y)!.kind === 'hole') continue;
      cells.push({ x, y, ring: Math.min(x, y, w - 1 - x, h - 1 - y), a: Math.round(((Math.atan2(y - (h - 1) / 2, x - (w - 1) / 2) + Math.PI * 2) % Math.PI) * 1e6) });
    }
    cells.sort((p, q) => p.ring - q.ring || p.a - q.a);
    // Opposite tiles go together, so no corner is luckier than another. The last few go one at a time:
    // in pairs they took the last two crews down in the same instant, and nobody won.
    for (let i = 0, k = 2; i < cells.length; i += k) { k = cells.length - i > 8 ? 2 : 1; this.shrinkQueue.push(cells.slice(i, i + k)); }
  }

  private updateSlides(): void {
    const all: Clone[] = [];
    for (const c of this.inTurn()) for (const b of c.clones) if (b.sliding !== null && this.tick >= b.slideNext) all.push(b);
    if (!all.length) return;
    for (const i of slideOrder(all, all.map((b) => b.sliding))) {
      const b = all[i], d = b.sliding!;
      if (d === null) continue;
      const tx = b.x + DX[d], ty = b.y + DY[d];
      if (this.grid.wallAhead(b.x, b.y, d)) { this.stopSlide(b, d); continue; }
      const o = this.cloneAt(tx, ty);
      if (o) {
        if (o.sliding === d) continue; // follow it next step
        this.stopSlide(b, d);
        if (o.sliding === opposite(d)) { this.stopSlide(o, o.sliding); continue; } // head-on: both stop
        // Billiards: a rival resting on ice takes the momentum.
        if (o.crew !== b.crew && this.grid.at(tx, ty)!.kind === 'ice' && o.sliding === null && this.tick >= o.protectedUntil) {
          o.sliding = d;
          o.slideNext = this.tick + 2;
          this.blame.set(o.id, { crew: b.crew, at: this.tick });
          this.events.push({ type: 'shoved', crew: o.crew, by: b.crew, clone: o.id, dir: d });
        }
        continue;
      }
      if (this.grid.isVoid(tx, ty)) { this.fall(b, d, null, this.rules.iceStep); continue; }
      this.lift(b);
      this.move(b, 'slide', tx, ty, d, this.rules.iceStep);
      this.place(b);
      b.slideNext = this.tick + this.ticks(this.rules.iceStep);
      const kind = this.grid.at(tx, ty)!.kind;
      if (kind !== 'ice') b.sliding = null;
      if (kind === 'crumble') this.landings.push({ at: b.slideNext, x: tx, y: ty });
    }
  }

  private stopSlide(b: Clone, d: Dir): void {
    b.sliding = null;
    this.move(b, 'bump', b.x, b.y, d, this.rules.hopTime);
    this.events.push({ type: 'slideHit', x: b.x + DX[d], y: b.y + DY[d] });
  }

  private updateBelts(): void {
    if (this.tick < this.beltAt) return;
    this.beltAt = this.tick + this.ticks(this.rules.beltEvery);
    if (!this.grid.tiles.some((t) => t.kind === 'belt')) return;
    this.events.push({ type: 'belt' });
    const all = this.inTurn().flatMap((c) => c.clones);
    const dirs = all.map((b) => { const t = this.grid.at(b.x, b.y)!; return t.kind === 'belt' ? t.dir : null; });
    // To a belt everyone is cargo, so all crews resolve together.
    const res = resolveMoves(this.grid, all, dirs, () => false);
    const moving = all.filter((_, i) => res[i].moves);
    for (const b of moving) this.lift(b);
    all.forEach((b, i) => {
      if (!res[i].moves) return;
      const d = dirs[i]!;
      if (res[i].falls) { this.fall(b, d, null, this.rules.beltTime); return; }
      this.move(b, 'belt', b.x + DX[d], b.y + DY[d], d, this.rules.beltTime);
      this.place(b);
    });
  }

  // ---- Patterns and score --------------------------------------------------------
  private isLit(x: number, y: number): boolean { return this.patterns.some((p) => p.cells.some((q) => q.x === x && q.y === y)); }

  private lightPattern(): void {
    const bodies = this.crews.flatMap((c) => c.clones);
    const taken = this.patterns.flatMap((p) => p.cells);
    let cells: Pos[] | null = null;
    if (this.starterCount < 2) {
      // The first patterns sit right beside a wall that solves them.
      const free = this.options.arena.starters.map((s) => s.map(([x, y]) => ({ x, y }))).filter((s) => !s.some((p) => taken.some((q) => dist(p.x - q.x, p.y - q.y) < 2)));
      if (free.length) cells = this.rng.pick(free);
      this.starterCount++;
    }
    cells ??= pickPattern(this.grid, this.rng, {
      taken, avoid: this.lastCentre, bodies, growth: this.overtime ? 0 : Math.min(1, this.time / 60), maxPlates: Math.min(this.options.arena.maxPlates ?? 5, this.rules.maxClones),
    });
    if (!cells) return;
    for (const p of cells) if (this.grid.at(p.x, p.y)!.kind === 'crumble') this.mend(p.x, p.y);
    const p: Pattern = { id: this.nextPattern++, cells, lit: this.tick, holder: null, progress: 0 };
    this.patterns.push(p);
    this.events.push({ type: 'lit', pattern: p.id, cells });
  }

  private updatePatterns(): void {
    for (const p of [...this.patterns]) {
      let holder: number | null = null;
      for (const q of p.cells) {
        const b = this.cloneAt(q.x, q.y);
        if (!b || this.tick < b.setAt || (holder !== null && holder !== b.crew)) { holder = null; break; }
        holder = b.crew;
      }
      if (holder !== p.holder) {
        if (p.holder !== null) this.events.push({ type: 'break', crew: p.holder, pattern: p.id, progress: p.progress });
        p.holder = holder;
        p.progress = 0;
        if (holder !== null) this.events.push({ type: 'hold', crew: holder, pattern: p.id });
      }
      if (holder === null) continue;
      p.progress = Math.min(1, p.progress + 1 / this.ticks(this.rules.holdTime));
      if (p.progress >= 1 - 1e-9) this.lock(p, this.crews[holder]);
    }
    this.checkScores();
    if (this.over) return;
    while (!this.options.puzzle && this.patterns.length < (this.overtime ? 1 : this.rules.patterns)) {
      const before = this.patterns.length;
      this.lightPattern();
      if (this.patterns.length === before) break;
    }
  }

  private lock(p: Pattern, c: Crew): void {
    this.patterns.splice(this.patterns.indexOf(p), 1);
    this.lastCentre = centre(p.cells);
    const points = p.cells.length;
    c.score += points;
    c.stats.locks++;
    c.cheerUntil = this.tick + this.ticks(0.9);
    c.revealUntil = this.tick + this.ticks(this.rules.revealTime);
    this.events.push({ type: 'lock', crew: c.index, pattern: p.id, points, cells: p.cells, total: c.score });
    if (this.options.puzzle) { this.events.push({ type: 'solved' }); this.finish([c.index]); }
  }

  private leaders(): number[] {
    const best = Math.max(...this.crews.map((c) => c.score));
    return this.crews.filter((c) => c.score === best).map((c) => c.index);
  }

  /** Looked at once per tick, after every lock of that tick: two crews can get there in the same instant. */
  private checkScores(): void {
    if (this.over || this.options.puzzle) return;
    const top = this.leaders();
    if (this.crews[top[0]].score >= this.rules.winScore || (this.overtime && top.length === 1)) this.finish(top);
  }

  private updateClock(): void {
    if (this.over) return;
    if (this.options.puzzle) {
      const c = this.crews[0];
      // Losing a body ends the attempt once everyone has had a good look at it.
      if (c.stats.falls && !this.solvedAt) this.solvedAt = this.tick + this.ticks(0.9);
      if (this.solvedAt && this.tick >= this.solvedAt) { this.events.push({ type: 'failed' }); this.finish([]); }
      return;
    }
    if (this.options.mode === 'last') {
      const alive = this.crews.filter((c) => !c.out);
      if (alive.length <= 1) this.finish(alive.map((c) => c.index));
      return;
    }
    const left = this.ticks(this.rules.matchTime) - this.tick;
    if (left > 0) {
      const s = left / TICK_RATE;
      if (Number.isInteger(s) && (s <= 10 || s === 60 || s === 30)) this.events.push({ type: 'clock', seconds: s });
      return;
    }
    const top = this.leaders();
    if (top.length === 1 || left <= -this.ticks(this.rules.overtime)) this.finish(top);
    else if (!this.overtime) {
      this.overtime = true;
      // One pattern left. The next lock that breaks the tie takes it all.
      this.patterns.sort((a, b) => b.progress - a.progress).splice(1);
      this.events.push({ type: 'overtime' });
    }
  }

  private finish(winners: number[]): void {
    if (this.guess) return;
    this.over = true;
    this.winners = winners;
    for (const w of winners) this.crews[w].cheerUntil = Infinity;
    this.events.push({ type: 'end', winners });
  }
}

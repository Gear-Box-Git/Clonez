/**
 * A compact copy of the arena for planning. The same rules as sim/rules.ts, but on plain numbers instead of objects,
 * so a computer crew can look thousands of orders ahead without the game noticing. tests/ai.test.ts checks that the two agree.
 */
import type { Sim } from '../sim/sim';

export const S = 32;
/** Step to the next tile for each direction. */
export const STEP = [1, S, -1, -S] as const;
export const cellOf = (x: number, y: number): number => (y + 1) * S + x + 1;
export const xOf = (c: number): number => (c & 31) - 1;
export const yOf = (c: number): number => (c >> 5) - 1;

const VOID = 0, FLOOR = 1, WALL = 2;
const PLAIN = 0, ICE = 1, STRIPE = 2, BELT = 3, CRUMBLE = 4;

export interface ShoveHit { crew: number; from: number; falls: boolean }

export class Board {
  readonly size: number;
  readonly w: number;
  readonly h: number;
  readonly floor: Uint8Array;
  readonly kind: Uint8Array;
  readonly belt: Uint8Array;
  /** Crew number + 1 of a rival standing here. */
  readonly rival: Uint8Array;
  /** Rivals that cannot be shoved right now. */
  readonly safe: Uint8Array;
  /** Shaking tiles: about to go. */
  readonly shaky: Uint8Array;
  /** Crumble tiles on their last landing. */
  readonly thin: Uint8Array;
  readonly glass: Uint8Array;
  readonly far: Uint8Array;
  hasGlass = false; hasStripe = false; hasIce = false; hasBelt = false;
  /** Do rivals block? */
  crowded = true;
  /** Bodies that stayed put in the last step(). */
  blocked = 0;
  private readonly dirs = new Int8Array(8);
  private readonly moves = new Uint8Array(8);
  private readonly slide = new Int8Array(8);

  constructor(sim: Sim) {
    const g = sim.grid;
    this.w = g.w; this.h = g.h;
    const n = (this.size = (g.h + 2) * S);
    this.floor = new Uint8Array(n); this.kind = new Uint8Array(n); this.belt = new Uint8Array(n); this.rival = new Uint8Array(n);
    this.safe = new Uint8Array(n); this.shaky = new Uint8Array(n); this.thin = new Uint8Array(n); this.glass = new Uint8Array(n); this.far = new Uint8Array(n);
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      const c = cellOf(x, y), t = g.at(x, y)!;
      this.kind[c] = t.kind === 'ice' ? ICE : t.kind === 'stripe' ? STRIPE : t.kind === 'belt' ? BELT : t.kind === 'crumble' ? CRUMBLE : PLAIN;
      this.belt[c] = t.dir;
      if (t.kind === 'ice') this.hasIce = true;
      if (t.kind === 'stripe') this.hasStripe = true;
      if (t.kind === 'belt') this.hasBelt = true;
      if (g.farSide(x)) this.far[c] = 1;
      if (g.glass(x, y, 0)) this.glass[c] = 1;
    }
    this.hasGlass = g.glassX !== null;
  }

  /** Look at the floor and at the rivals as they are now. */
  look(sim: Sim, crew: number): this {
    const { grid } = sim;
    let i = 0;
    for (let y = 0; y < this.h; y++) for (let x = 0, c = cellOf(0, y); x < this.w; x++, c++) {
      const t = grid.tiles[i++];
      this.floor[c] = t.state === 'gone' ? VOID : t.kind === 'wall' ? WALL : FLOOR;
      this.shaky[c] = t.state === 'shaking' ? 1 : 0;
      this.thin[c] = t.kind === 'crumble' && t.hp === 1 ? 1 : 0;
    }
    this.rival.fill(0);
    this.safe.fill(0);
    for (const o of sim.crews) if (o.index !== crew) for (const b of o.clones) {
      const c = cellOf(b.x, b.y);
      this.rival[c] = o.index + 1;
      if (sim.tick < b.protectedUntil) this.safe[c] = 1;
    }
    return this;
  }

  private glassAhead(c: number, d: number): boolean { return d === 0 ? this.glass[c] === 1 : d === 2 ? this.glass[c - 1] === 1 : false; }

  /** Which way body c goes for an order; -1 = stays. */
  private dirFor(c: number, first: number, order: number, prev: number): number {
    let d = order;
    if (this.kind[c] === STRIPE) d = prev;
    if (d >= 0 && !(d & 1) && this.hasGlass && this.far[c] !== this.far[first]) d ^= 2;
    return d;
  }

  /** One order for the whole crew. Writes the new cells to `out` (0 = fell) and returns how many fell. */
  step(cells: ArrayLike<number>, at: number, n: number, order: number, prev: number, out: { [i: number]: number }): number {
    const { dirs } = this;
    const mixed = this.hasGlass || this.hasStripe;
    for (let i = 0; i < n; i++) dirs[i] = mixed ? this.dirFor(cells[at + i], cells[at], order, prev) : order;
    return this.resolve(cells, at, n, mixed, false, out);
  }

  /** One conveyor step. */
  beltStep(cells: ArrayLike<number>, at: number, n: number, out: { [i: number]: number }): number {
    for (let i = 0; i < n; i++) { const c = cells[at + i]; this.dirs[i] = this.kind[c] === BELT ? this.belt[c] : -1; }
    return this.resolve(cells, at, n, true, true, out);
  }

  private resolve(cells: ArrayLike<number>, at: number, n: number, mixed: boolean, cargo: boolean, out: { [i: number]: number }): number {
    const { dirs, moves, floor, rival, slide } = this;
    for (let i = 0; i < n; i++) {
      const d = dirs[i];
      if (d < 0) { moves[i] = 0; continue; }
      const c = cells[at + i], t = c + STEP[d];
      moves[i] = floor[t] === WALL || (!cargo && this.crowded && rival[t]) || (this.hasGlass && this.glassAhead(c, d)) ? 0 : 1;
    }
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < n; i++) {
        if (!moves[i]) continue;
        const di = dirs[i], t = cells[at + i] + STEP[di];
        for (let j = 0; j < n; j++) {
          if (j === i) continue;
          const cj = cells[at + j];
          let stop = false;
          if (cj === t) stop = !moves[j] || dirs[j] === (di ^ 2);
          else if (mixed && j < i && moves[j] && floor[t] !== VOID) stop = cj + STEP[dirs[j]] === t;
          if (stop) { moves[i] = 0; changed = true; break; }
        }
      }
    }
    let falls = 0, icy = false;
    this.blocked = 0;
    for (let i = 0; i < n; i++) {
      const c = cells[at + i];
      slide[i] = -1;
      if (!moves[i]) { if (dirs[i] >= 0) this.blocked++; out[i] = c; continue; }
      const t = c + STEP[dirs[i]];
      if (floor[t] === VOID) { out[i] = 0; falls++; continue; }
      out[i] = t;
      if (!cargo && this.kind[t] === ICE) { slide[i] = dirs[i]; icy = true; }
    }
    return icy ? falls + this.slideAll(n, out) : falls;
  }

  private slideAll(n: number, out: { [i: number]: number }): number {
    const { slide, floor, rival } = this;
    let falls = 0;
    for (let guard = 0; guard < 64; guard++) {
      // Front-most first, so a row slides together.
      let left = 0;
      for (let i = 0; i < n; i++) if (slide[i] >= 0) left |= 1 << i;
      if (!left) break;
      while (left) {
        let i = -1, front = -1e9;
        for (let k = 0; k < n; k++) if (left & (1 << k)) {
          const c = out[k], d = slide[k];
          const f = d === 0 ? xOf(c) : d === 1 ? yOf(c) : d === 2 ? -xOf(c) : -yOf(c);
          if (f > front) { front = f; i = k; }
        }
        left &= ~(1 << i);
        const d = slide[i], t = out[i] + STEP[d];
        let stop = floor[t] === WALL || (this.crowded && rival[t] > 0) || (this.hasGlass && this.glassAhead(out[i], d));
        for (let j = 0; j < n && !stop; j++) if (j !== i && out[j] === t) stop = true;
        if (stop) { slide[i] = -1; continue; }
        if (floor[t] === VOID) { out[i] = 0; slide[i] = -1; falls++; continue; }
        out[i] = t;
        if (this.kind[t] !== ICE) slide[i] = -1;
      }
    }
    return falls;
  }

  /** Where a clone would appear, or 0. */
  clone(cells: ArrayLike<number>, at: number, n: number, d: number): number {
    let c = cells[at + n - 1];
    for (let own = true; own;) {
      c += STEP[d];
      own = false;
      for (let i = 0; i < n; i++) if (cells[at + i] === c) own = true;
    }
    return this.floor[c] === FLOOR && !(this.crowded && this.rival[c]) ? c : 0;
  }

  /** Every rival body a shove in direction `order` would move. */
  shove(cells: ArrayLike<number>, at: number, n: number, order: number, prev: number, hits: ShoveHit[]): ShoveHit[] {
    hits.length = 0;
    for (let i = 0; i < n; i++) {
      const b = cells[at + i], f = this.dirFor(b, cells[at], order, prev);
      if (f < 0) continue;
      const s = STEP[f];
      let c = b + s;
      if (!this.rival[c] || this.glassAhead(b, f)) continue;
      let force = 1;
      for (let p = b; !this.glassAhead(p, f ^ 2); force++) {
        p -= s;
        let own = false;
        for (let j = 0; j < n; j++) if (cells[at + j] === p) own = this.dirFor(p, cells[at], order, prev) === f;
        if (!own) break;
      }
      let len = 0, stuck = false;
      for (; this.rival[c]; c += s) { len++; if (this.safe[c] || this.glassAhead(c, f)) { stuck = true; break; } }
      // One of our own at the far end holds the line in place.
      for (let j = 0; j < n; j++) if (cells[at + j] === c) stuck = true;
      if (stuck || len > force || this.floor[c] === WALL) continue;
      for (let k = 0; k < len; k++) { const from = b + s * (k + 1); hits.push({ crew: this.rival[from] - 1, from, falls: k === len - 1 && this.floor[c] === VOID }); }
    }
    return hits;
  }
}

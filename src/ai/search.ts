/**
 * Looks for a short list of orders (hops and clones) that puts a crew on a pattern: A* over whole crew formations.
 * The guess of the remaining distance is "slide the whole crew there, plus a fee for every tile that somebody is out of shape".
 * The fee only depends on the formation, so it is worked out once per shape.
 * Work is done in small portions (`run`), so a long think is spread over many frames.
 */
import { type Board, xOf, yOf } from './board';

export interface Target { id: number; plates: number[]; /** Added to the cost: negative = more attractive. */ bias: number }
export interface Ask {
  cells: number[];
  prev: number;
  targets: Target[];
  /** Hops until the next clone is ready, and between clones. */
  readyIn: number;
  recharge: number;
  /** Grow up to this many bodies. */
  cap: number;
  /** Hops until the next conveyor step, and between steps. */
  beltIn: number;
  beltEvery: number;
  limit: number;
  maxDepth: number;
  /** What losing a body costs, in hops. */
  fallFee: number;
  /** How much the guess counts. High = quick to find something, not always the shortest way. */
  weight: number;
  /** Randomness in where to go when no full plan is found, so a stuck crew tries somewhere else. */
  wander: number;
  /** Direction tried first. Always starting with "right" would favour the crews on the left. */
  turn: number;
}
/** 0-3 hop, 4-7 clone in direction a - 4. */
export interface PlanStep { a: number; cells: number[] }
export interface Plan { steps: PlanStep[]; target: number; solved: boolean; time: number }

const MAX = 8000, B = 6;
const SHAPE_FEE = 2.1, MISSING_FEE = 2.2, KEEP = 14;
/** Mirror Hall: getting one more body to the side of the glass where the pattern is. */
const CROSS_FEE = 4;

/** A number-to-number table that empties in no time and makes no garbage. A plan must never cause a hiccup in the picture. */
class Table {
  private readonly keys: Float64Array;
  readonly value: Float32Array;
  private readonly stamp: Uint32Array;
  private now = 1;
  constructor(private readonly bits: number) { const n = 1 << bits; this.keys = new Float64Array(n); this.value = new Float32Array(n); this.stamp = new Uint32Array(n); }
  clear(): void { this.now++; }
  /** Slot of `key`, or the empty slot where it belongs. */
  find(key: number): number {
    const mask = (1 << this.bits) - 1;
    let i = (Math.imul(key | 0, 0x9e3779b1) ^ Math.imul((key / 4294967296) | 0, 0x85ebca6b)) >>> (32 - this.bits);
    while (this.stamp[i] === this.now && this.keys[i] !== key) i = (i + 1) & mask;
    return i;
  }
  has(slot: number): boolean { return this.stamp[slot] === this.now; }
  put(slot: number, key: number, value: number): void { this.stamp[slot] = this.now; this.keys[slot] = key; this.value[slot] = value; }
}

export class Search {
  private readonly cells = new Uint16Array((MAX + 8) * B);
  private readonly count = new Uint8Array(MAX + 8);
  private readonly g = new Float32Array(MAX + 8);
  private readonly t = new Float32Array(MAX + 8);
  private readonly ready = new Float32Array(MAX + 8);
  private readonly f = new Float32Array(MAX + 8);
  private readonly parent = new Int32Array(MAX + 8);
  private readonly act = new Int8Array(MAX + 8);
  private readonly prev = new Int8Array(MAX + 8);
  private readonly depth = new Uint8Array(MAX + 8);
  private readonly heap = new Int32Array(MAX + 8);
  private heapN = 0;
  private n = 0;
  private best = 0;
  private bestH = 1e9;
  private readonly seen = new Table(15);
  private readonly shapes = new Table(14);
  /** Fee lists of all shapes, one after the other. */
  private readonly fees = new Float32Array(MAX * KEEP * 3);
  private readonly feeCount = new Uint8Array(MAX);
  private shapeN = 0;
  private readonly out = new Uint16Array(B + 2);
  private readonly tmp = new Uint16Array(B + 2);
  private readonly sorted = new Uint16Array(B + 2);
  private ask!: Ask;
  private board!: Board;
  plan: Plan | null = null;
  expanded = 0;
  private budget = 0;

  private flip = false;
  private seed = 1;
  private noise(): number { this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff; return this.seed / 0x7fffffff; }

  start(board: Board, ask: Ask): void {
    this.board = board; this.ask = ask;
    this.flip = ask.turn > 1;
    this.seen.clear(); this.shapes.clear();
    this.n = 0; this.shapeN = 0; this.heapN = 0; this.plan = null; this.best = 0; this.bestH = 1e9; this.expanded = 0;
    for (let i = 0; i < ask.cells.length; i++) this.out[i] = ask.cells[i];
    this.add(ask.cells.length, -1, -1, ask.prev, 0, 0, ask.readyIn, 0);
  }

  /** Time is up: take the best that was found so far. */
  settle(): void { this.finish(this.best, false); }

  /** Do about `budget` formations' worth of work. Returns true when `plan` is ready. */
  run(budget: number): boolean {
    this.budget = budget;
    const { board, ask, cells, out } = this;
    while (this.budget-- > 0) {
      if (!this.heapN || this.n >= Math.min(ask.limit, MAX)) return this.finish(this.best, false);
      const i = this.pop();
      this.expanded++;
      const at = i * B, n = this.count[i];
      const hit = this.goal(at, n);
      if (hit !== null) return this.finish(i, true, hit);
      const depth = this.depth[i];
      if (depth >= ask.maxDepth) continue;
      // Rivals are in the way now, but not for long: only the first few hops plan around them.
      board.crowded = depth < 3;
      for (let e = 0; e < 4; e++) {
        const d = (e + ask.turn) & 3;
        const lost = board.step(cells, at, n, d, this.prev[i], out);
        if (!lost) { this.child(i, n, d, d, this.g[i] + 1, this.t[i] + 1, this.ready[i], depth); continue; }
        // A crew that is spread over half the arena cannot turn without dropping someone. Sometimes that is the price.
        if (lost >= n || lost > 2) continue;
        let k = 0;
        for (let j = 0; j < n; j++) if (out[j]) out[k++] = out[j];
        this.child(i, k, d, d, this.g[i] + 1 + ask.fallFee * lost, this.t[i] + 4, this.ready[i], depth);
      }
      if (n >= ask.cap) continue;
      const wait = Math.max(this.t[i], this.ready[i]);
      if (wait - this.t[i] > 14) continue;
      for (let e = 0; e < 4; e++) {
        const d = (e + ask.turn) & 3;
        const c = board.clone(cells, at, n, d);
        if (!c || board.shaky[c]) continue;
        for (let k = 0; k < n; k++) out[k] = cells[at + k];
        out[n] = c;
        this.child(i, n + 1, d + 4, this.prev[i], this.g[i] + (wait - this.t[i]) + 0.5, wait + 1, wait + 1 + ask.recharge, depth);
      }
    }
    return false;
  }

  private child(i: number, n: number, a: number, prev: number, g: number, t: number, ready: number, depth: number): void {
    const { board, ask, out } = this;
    if (board.hasBelt) {
      const k = (v: number) => Math.floor((v - ask.beltIn) / ask.beltEvery);
      for (let s = k(this.t[i]); s < k(t); s++) {
        if (board.beltStep(out, 0, n, this.tmp)) return;
        for (let j = 0; j < n; j++) out[j] = this.tmp[j];
      }
    }
    for (let j = 0; j < n; j++) {
      const c = out[j];
      if (board.shaky[c] && depth >= 1) return;
      if (board.thin[c] && a < 4) g += 0.4;
    }
    this.add(n, i, a, prev, g, t, ready, depth + 1);
  }

  private add(n: number, parent: number, a: number, prev: number, g: number, t: number, ready: number, depth: number): void {
    const { board, out, sorted } = this;
    if (this.n >= MAX) return;
    for (let i = 0; i < n; i++) {
      const c = out[i];
      let j = i;
      while (j > 0 && sorted[j - 1] > c) { sorted[j] = sorted[j - 1]; j--; }
      sorted[j] = c;
    }
    let key = 0, striped = false, split = 0;
    for (let i = 0; i < n; i++) {
      const c = sorted[i];
      key = key * 127 + yOf(c) * board.w + xOf(c) + 1;
      if (board.kind[c] === 2) striped = true;
      if (board.far[c] !== board.far[out[0]]) split = 1 + board.far[out[0]];
    }
    // Same tiles is the same formation, unless it matters who is newest (cloning), oldest (glass) or what was ordered last (stripes).
    let tag = 0;
    if (n < this.ask.cap) for (let i = 0; i < n; i++) if (sorted[i] === out[n - 1]) tag = i;
    key = ((key * 6 + tag) * 6 + (striped ? prev + 1 : 0)) * 3 + split;
    const slot = this.seen.find(key);
    if (this.seen.has(slot) && this.seen.value[slot] <= g) return;
    this.seen.put(slot, key, g);
    const id = this.n++, at = id * B;
    for (let i = 0; i < n; i++) this.cells[at + i] = out[i];
    this.count[id] = n; this.g[id] = g; this.t[id] = t; this.ready[id] = ready; this.parent[id] = parent; this.act[id] = a; this.prev[id] = prev; this.depth[id] = depth;
    const h = this.guess(n);
    this.f[id] = g + this.ask.weight * h;
    const near = h + g * 0.15 + (this.ask.wander ? this.noise() * this.ask.wander : 0);
    if (near < this.bestH) { this.bestH = near; this.best = id; }
    this.push(id);
  }

  private goal(at: number, n: number): number | null {
    for (const q of this.ask.targets) {
      let all = true;
      for (const p of q.plates) {
        let on = false;
        for (let i = 0; i < n; i++) if (this.cells[at + i] === p) { on = true; break; }
        if (!on) { all = false; break; }
      }
      if (all) return q.id;
    }
    return null;
  }

  /** Remaining distance of the formation in `sorted`. */
  private guess(n: number): number {
    const { sorted } = this;
    const x0 = xOf(sorted[0]), y0 = yOf(sorted[0]);
    let key = n;
    for (let i = 1; i < n; i++) key = key * 400 + sorted[i] - sorted[0];
    const { board } = this;
    if (board.hasGlass) { let sides = 0; for (let i = 0; i < n; i++) sides = sides * 2 + board.far[sorted[i]]; key = key * 64 + sides; }
    const slot = this.shapes.find(key);
    let e: number;
    if (this.shapes.has(slot)) e = this.shapes.value[slot];
    else {
      e = this.shapeN++;
      this.shapes.put(slot, key, e);
      flip = this.flip;
      this.feeCount[e] = shapeFees(sorted, n, this.ask.targets, this.fees, e * KEEP * 3, board.hasGlass ? board.far : null, this.ask.cap);
      this.budget -= 3; // a new shape is the slow part
    }
    const { fees } = this;
    let h = 1e9;
    for (let i = e * KEEP * 3, end = i + this.feeCount[e] * 3; i < end; i += 3) {
      if (fees[i + 2] >= h) break; // sorted by fee
      const v = Math.abs(fees[i] - x0) + Math.abs(fees[i + 1] - y0) + fees[i + 2];
      if (v < h) h = v;
    }
    return h;
  }

  private finish(id: number, solved: boolean, target = -1): boolean {
    const steps: PlanStep[] = [];
    for (let i = id; this.parent[i] >= 0; i = this.parent[i]) steps.push({ a: this.act[i], cells: [...this.cells.subarray(i * B, i * B + this.count[i])] });
    steps.reverse();
    this.board.crowded = true;
    this.plan = { steps, target, solved, time: this.t[id] };
    return true;
  }

  private push(id: number): void {
    const { heap, f } = this;
    let i = this.heapN++;
    while (i > 0) { const p = (i - 1) >> 1; if (f[heap[p]] <= f[id]) break; heap[i] = heap[p]; i = p; }
    heap[i] = id;
  }
  private pop(): number {
    const { heap, f } = this;
    const top = heap[0], last = heap[--this.heapN];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.heapN) break;
      if (c + 1 < this.heapN && f[heap[c + 1]] < f[heap[c]]) c++;
      if (f[heap[c]] >= f[last]) break;
      heap[i] = heap[c]; i = c;
    }
    heap[i] = last;
    return top;
  }
}

const px = new Int16Array(8), py = new Int16Array(8), bx = new Int16Array(8), by = new Int16Array(8);
const kx = new Int16Array(KEEP + 1), ky = new Int16Array(KEEP + 1), kv = new Float32Array(KEEP + 1);
const OFF = 20, SPAN = 64;
/** Plate number + 1 per tile, and which shifts were already tried. */
const plateAt = new Uint8Array(SPAN * SPAN), tried = new Uint32Array(SPAN * SPAN);
let round = 0;
/** Which end of the lists to start from. Ties go to the first one found, and always starting top left would favour that corner. */
let flip = false;

/**
 * For one formation: where its first body should go, and the fee for being out of shape there. Writes x, y, fee to `out`, cheapest first, and returns how many.
 * Every shift that puts some body on some plate is tried; the other plates then get the nearest free body.
 */
function shapeFees(cells: ArrayLike<number>, all: number, targets: readonly Target[], out: Float32Array, at: number, far: Uint8Array | null, cap: number): number {
  const x0 = xOf(cells[0]), y0 = yOf(cells[0]);
  let kept = 0, n = all, turned = 1;
  for (let i = 0; i < n; i++) { bx[i] = xOf(cells[i]); by[i] = yOf(cells[i]); }
  for (const q of targets) {
    round++;
    const plates = q.plates.length;
    let missing = Math.max(0, plates - n) * MISSING_FEE + q.bias;
    if (far) {
      // Glass: only the bodies on the pattern's side count, and the ones across move the other way.
      const side = far[q.plates[0]];
      n = 0;
      for (let i = 0; i < all; i++) if (far[cells[i]] === side) { bx[n] = xOf(cells[i]); by[n++] = yOf(cells[i]); }
      turned = n && far[cells[0]] !== side ? -1 : 1;
      if (!n) { n = all; for (let i = 0; i < n; i++) { bx[i] = xOf(cells[i]); by[i] = yOf(cells[i]); } missing += CROSS_FEE * Math.min(plates, n); }
      else if (n < plates) { const grow = Math.min(plates - n, Math.max(0, cap - all)); missing = grow * MISSING_FEE + (plates - n - grow) * CROSS_FEE + q.bias; }
    }
    for (let j = 0; j < plates; j++) { px[j] = xOf(q.plates[j]); py[j] = yOf(q.plates[j]); plateAt[(py[j] + OFF) * SPAN + px[j] + OFF] = j + 1; }
    for (let v = 0; v < n; v++) for (let j = 0; j < plates; j++) {
      const i = flip ? n - 1 - v : v;
      const dx = px[j] - bx[i], dy = py[j] - by[i], k = (dy + OFF) * SPAN + dx + OFF;
      if (tried[k] === round) continue;
      tried[k] = round;
      let freeP = (1 << plates) - 1, freeB = (1 << n) - 1, left = Math.min(plates, n);
      for (let b = 0; b < n; b++) {
        const on = plateAt[(by[b] + dy + OFF) * SPAN + bx[b] + dx + OFF];
        if (on) { freeP &= ~(1 << (on - 1)); freeB &= ~(1 << b); left--; }
      }
      let sum = missing;
      if (kept === KEEP && sum + left * SHAPE_FEE >= kv[KEEP - 1]) continue;
      for (; left > 0; left--) {
        let low = 99, pb = 0, pj = 0;
        for (let u = 0; u < plates && low > 1; u++) {
          const p = flip ? plates - 1 - u : u;
          if (!(freeP & (1 << p))) continue;
          const ex = px[p] - dx, ey = py[p] - dy;
          for (let b = 0; b < n; b++) if (freeB & (1 << b)) {
            const v = Math.abs(bx[b] - ex) + Math.abs(by[b] - ey);
            if (v < low) { low = v; pb = b; pj = p; }
          }
        }
        sum += SHAPE_FEE * low;
        freeP &= ~(1 << pj); freeB &= ~(1 << pb);
      }
      if (kept === KEEP && sum >= kv[KEEP - 1]) continue;
      let slot = kept < KEEP ? kept++ : KEEP - 1;
      while (slot > 0 && kv[slot - 1] > sum) { kv[slot] = kv[slot - 1]; kx[slot] = kx[slot - 1]; ky[slot] = ky[slot - 1]; slot--; }
      kv[slot] = sum; kx[slot] = x0 + dx * turned; ky[slot] = y0 + dy;
    }
    for (let j = 0; j < plates; j++) plateAt[(py[j] + OFF) * SPAN + px[j] + OFF] = 0;
  }
  for (let i = 0; i < kept; i++) { out[at + i * 3] = kx[i]; out[at + i * 3 + 1] = ky[i]; out[at + i * 3 + 2] = kv[i]; }
  return kept;
}

const one = new Float32Array(KEEP * 3);
/** Rough number of hops a crew needs to cover a pattern. */
export function distanceTo(cells: number[], q: Target, board: Board): number {
  const c = [...cells].sort((a, b) => a - b);
  const n = shapeFees(c, c.length, [q], one, 0, board.hasGlass ? board.far : null, B);
  let h = 1e9;
  for (let i = 0; i < n * 3; i += 3) h = Math.min(h, Math.abs(one[i] - xOf(c[0])) + Math.abs(one[i + 1] - yOf(c[0])) + one[i + 2]);
  return h;
}

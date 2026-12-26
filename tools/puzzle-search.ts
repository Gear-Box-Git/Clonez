/**
 * Idea finder for co-op puzzles. Builds tidy, symmetric boards, explores everything a crew can reach on them,
 * and prints the plate patterns that make the best puzzles. A person then picks and tidies.
 *
 *   npx tsx tools/puzzle-search.ts '{"bodies":3,"par":[7,9],"seconds":60,"seed":1}'
 *
 * Options: bodies, budget, par [min, max], w, h (ranges), walls (range), tile ('=' or '~') with tiles (range),
 * glass (bool), through (a clone must be stamped through the glass), spare (plates may be fewer than bodies), show, seconds, seed, folds (min), sym ('lr' | 'ud' | 'rot' | 'quad').
 */
import { DX, DY } from '../src/sim/types';

interface Options {
  bodies: number; budget: number; par: [number, number]; w: [number, number]; h: [number, number]; walls: [number, number];
  tile: string; tiles: [number, number]; tile2: string; tiles2: [number, number]; glass: boolean; through: boolean; spare: boolean; show: number; seconds: number; seed: number; folds: number; tricks: number; ways: number; states: number; sym: string; holes: [number, number];
  /** A fixed board to find starts and plates for, instead of random ones. Walls and tiles still get scattered on it. */
  board?: string[]; glassX?: number; gaps?: number[];
}
export interface Board { map: string[]; glassX?: number; gaps: number[] }
export interface Found { board: Board; start: number[]; plates: number[]; par: number; ways: number; path: string; folds: number; tricks: number; score: number }

let seed = 1;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];

/** Same moves as settleOrder and clonePlace, on flat tables. The final puzzles are always checked with tools/solve.ts. */
export class Fast {
  readonly w: number; readonly h: number; readonly kind: string[]; readonly next: Int16Array[] = []; readonly far: boolean[] = [];
  readonly echo: boolean; readonly aged: boolean; readonly glass: number;
  constructor(b: Board) {
    this.h = b.map.length; this.w = b.map[0].length;
    this.kind = b.map.join('').split('').map((c) => (c === '*' ? '.' : c));
    this.glass = b.glassX ?? -1;
    this.echo = this.kind.includes('='); this.aged = this.echo || this.glass >= 0;
    for (let i = 0; i < this.w * this.h; i++) this.far.push(this.glass >= 0 && i % this.w >= this.glass);
    for (let d = 0; d < 4; d++) {
      const t = new Int16Array(this.w * this.h);
      for (let i = 0; i < t.length; i++) {
        const x = i % this.w, y = (i / this.w) | 0, nx = x + DX[d], ny = y + DY[d];
        const pane = this.glass >= 0 && !b.gaps.includes(y) && ((d === 0 && nx === this.glass) || (d === 2 && x === this.glass));
        if (pane) t[i] = -1;
        else if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h) t[i] = -2;
        else { const k = this.kind[ny * this.w + nx]; t[i] = k === '#' ? -1 : k === '_' ? -2 : ny * this.w + nx; }
      }
      this.next.push(t);
    }
  }
  /** null when someone falls. blocked/moved are left in this.moved, this.blocked. */
  moved = 0; blocked = 0;
  /** Did glass, stripes or ice make this hop different from a plain one? */
  special = false;
  hop(b: number[], order: number, prev: number): number[] | null {
    this.special = false;
    const n = b.length, dirs: number[] = [], to: number[] = [], go: boolean[] = [];
    for (let i = 0; i < n; i++) {
      let d = this.kind[b[i]] === '=' ? prev : order;
      if (d >= 0 && this.glass >= 0 && (d & 1) === 0 && this.far[b[i]] !== this.far[b[0]]) d ^= 2;
      if (d !== order) this.special = true;
      dirs.push(d);
      const t = d < 0 ? -1 : this.next[d][b[i]];
      to.push(t); go.push(d >= 0 && t !== -1);
    }
    for (let ch = true; ch;) {
      ch = false;
      for (let i = 0; i < n; i++) {
        if (!go[i] || to[i] < 0) continue;
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          if (b[j] === to[i] ? !go[j] || dirs[j] === (dirs[i] ^ 2) : go[j] && j < i && to[j] === to[i]) { go[i] = false; ch = true; break; }
        }
      }
    }
    this.moved = this.blocked = 0;
    const out = b.slice();
    let slide = false;
    for (let i = 0; i < n; i++) {
      if (!go[i]) { if (dirs[i] >= 0) this.blocked++; dirs[i] = -1; continue; }
      if (to[i] < 0) return null;
      this.moved++;
      out[i] = to[i];
      if (this.kind[to[i]] === '~') slide = true; else dirs[i] = -1;
    }
    while (slide) {
      slide = false;
      const f = (i: number) => (out[i] % this.w) * DX[dirs[i]] + ((out[i] / this.w) | 0) * DY[dirs[i]];
      const ids = out.map((_, i) => i).filter((i) => dirs[i] >= 0).sort((x, y) => f(y) - f(x));
      for (const i of ids) {
        const t = this.next[dirs[i]][out[i]];
        if (t === -1 || (t >= 0 && out.includes(t))) { dirs[i] = -1; continue; }
        if (t === -2) return null;
        out[i] = t;
        this.special = true;
        if (this.kind[t] !== '~') dirs[i] = -1; else slide = true;
      }
      if (!slide) slide = dirs.some((d) => d >= 0);
    }
    return out;
  }
  stamp(b: number[], d: number): number[] | null {
    let x = b[b.length - 1] % this.w, y = (b[b.length - 1] / this.w) | 0, c = 0;
    do { x += DX[d]; y += DY[d]; c = x < 0 || y < 0 || x >= this.w || y >= this.h ? -1 : y * this.w + x; } while (c >= 0 && b.includes(c));
    return c < 0 || this.kind[c] === '#' || this.kind[c] === '_' ? null : [...b, c];
  }
}

export interface Node { b: number[]; left: number; prev: number; from: number; op: string; ways: number; depth: number; folds: number; tricks: number }
/** Everything reachable, nearest first. */
export function explore(f: Fast, start: number[], budget: number, maxDepth: number, maxStates: number): Node[] | null {
  const nodes: Node[] = [{ b: start, left: budget, prev: -1, from: -1, op: '', ways: 1, depth: 0, folds: 0, tricks: 0 }];
  const key = (b: number[], left: number, prev: number) => {
    let c = b;
    if (!f.aged) { if (left > 0) { c = b.slice(0, -1).sort((x, y) => x - y); c.push(b[b.length - 1]); } else c = b.slice().sort((x, y) => x - y); }
    let k = b.length;
    for (const v of c) k = k * 71 + v;
    return (k * 7 + left) * 5 + (f.echo ? prev + 1 : 0);
  };
  const seen = new Map<number, number>([[key(start, budget, -1), 0]]);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.depth >= maxDepth) break;
    for (let o = 0; o < (n.left > 0 ? 8 : 4); o++) {
      const b = o < 4 ? f.hop(n.b, o, n.prev) : f.stamp(n.b, o - 4);
      if (!b) continue;
      const left = n.left - (o < 4 ? 0 : 1), prev = o < 4 ? o : n.prev, k = key(b, left, prev), old = seen.get(k);
      if (old !== undefined) { if (nodes[old].depth === n.depth + 1) nodes[old].ways += n.ways; continue; }
      seen.set(k, nodes.length);
      nodes.push({ b, left, prev, from: i, op: (o < 4 ? '' : 'c') + 'RDLU'[o % 4], ways: n.ways, depth: n.depth + 1, folds: n.folds + (o < 4 && f.blocked && f.moved ? 1 : 0), tricks: n.tricks + (o < 4 && f.special ? 1 : 0) });
      if (nodes.length > maxStates) return null;
    }
  }
  return nodes;
}

/** How tidy a set of plates looks: 0 is a mess. */
export function tidy(cells: number[], w: number, h: number): number {
  const p = cells.map((c) => [c % w, (c / w) | 0]);
  const has = (x: number, y: number) => p.some((q) => q[0] === x && q[1] === y);
  const x0 = Math.min(...p.map((q) => q[0])), x1 = Math.max(...p.map((q) => q[0])), y0 = Math.min(...p.map((q) => q[1])), y1 = Math.max(...p.map((q) => q[1]));
  const lr = p.every(([x, y]) => has(x0 + x1 - x, y)), ud = p.every(([x, y]) => has(x, y0 + y1 - y)), rot = p.every(([x, y]) => has(x0 + x1 - x, y0 + y1 - y));
  const sq = x1 - x0 === y1 - y0;
  const dia = sq && (p.every(([x, y]) => has(x0 + y - y0, y0 + x - x0)) || p.every(([x, y]) => has(x1 - (y - y0), y1 - (x - x0))));
  let s = lr && ud ? 3 : lr || ud ? 2.2 : dia ? 1.6 : rot ? 1.4 : 0;
  if (!s) return 0;
  const seen = new Set([0]);
  for (const i of seen) p.forEach((q, j) => { if (Math.max(Math.abs(q[0] - p[i][0]), Math.abs(q[1] - p[i][1])) <= 1) seen.add(j); });
  if (seen.size === p.length) s += 1; else if (x0 + x1 !== w - 1 && y0 + y1 !== h - 1) s -= 1.2; else if (x0 + x1 === w - 1 && y0 + y1 === h - 1) s += 0.6;
  return s;
}

/** Plates in the middle of the board look best. */
function centred(cells: number[], w: number, h: number): number {
  const x = cells.reduce((a, c) => a + (c % w), 0) / cells.length - (w - 1) / 2, y = cells.reduce((a, c) => a + ((c / w) | 0), 0) / cells.length - (h - 1) / 2;
  return (Math.abs(x) < 0.01 ? 0.9 : 0) + (Math.abs(y) < 0.01 ? 0.7 : 0);
}

function board(o: Options): Board | null {
  const w = o.board ? o.board[0].length : int(...o.w), h = o.board ? o.board.length : int(...o.h);
  const g: string[][] = o.board ? o.board.map((r) => [...r]) : Array.from({ length: h }, () => Array(w).fill('.'));
  const sym = o.sym || (o.glass ? pick(['lr', 'lr', 'quad', 'rot']) : pick(['lr', 'ud', 'rot', 'quad']));
  const twins = (x: number, y: number): [number, number][] => {
    const X = w - 1 - x, Y = h - 1 - y;
    return sym === 'lr' ? [[x, y], [X, y]] : sym === 'ud' ? [[x, y], [x, Y]] : sym === 'rot' ? [[x, y], [X, Y]] : [[x, y], [X, y], [x, Y], [X, Y]];
  };
  const put = (x: number, y: number, c: string) => { for (const [a, b] of twins(x, y)) g[b][a] = c; };
  const outline = o.board ? '' : pick(['full', 'round', 'round', 'round2', 'notch', 'ring', 'two']);
  if (outline.startsWith('round')) for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) g[y][x] = '_';
  if (outline === 'round2' && w > 5 && h > 4) for (const x of [1, w - 2]) for (const y of [0, h - 1]) g[y][x] = '_';
  if (outline === 'notch') { const x = int(1, w - 2); put(x, 0, '_'); }
  if (outline === 'ring') for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) g[y][x] = '_';
  if (outline === 'two') { const x = w >> 1, keep = int(0, h - 1); for (let y = 0; y < h; y++) if (y !== keep && y !== h - 1 - keep) { g[y][x] = '_'; g[y][w - 1 - x] = '_'; } }
  const scatter = (c: string, range: [number, number]) => { const n = int(...range); for (let k = 0, t = 0; k < n && t < 60; t++) { const x = int(0, w - 1), y = int(0, h - 1); if (g[y][x] === '.') { put(x, y, c); k += new Set(twins(x, y).map(String)).size; } } };
  scatter('_', o.holes);
  scatter('#', o.walls);
  for (const [tile, tiles] of [[o.tile, o.tiles], [o.tile2, o.tiles2]] as const) if (tile) {
    if (rnd() < 0.6) { // a tidy patch
      const pw = int(1, Math.max(1, w - 2)), ph = int(1, Math.max(1, h - 2)), px = int(0, w - pw), py = int(0, h - ph);
      if (pw * ph > tiles[1] * 1.5 || pw * ph < 2) return null;
      for (let y = py; y < py + ph; y++) for (let x = px; x < px + pw; x++) if (g[y][x] === '.') put(x, y, tile);
    } else scatter(tile, tiles);
  }
  // One piece, please (glass does not count: clones can be stamped through it).
  const floor: string[] = []; g.forEach((r, y) => r.forEach((c, x) => { if (c !== '#' && c !== '_') floor.push(`${x},${y}`); }));
  const fs = new Set(floor), seen = new Set([floor[0]]);
  for (const s of seen) { const [x, y] = s.split(',').map(Number); for (let d = 0; d < 4; d++) { const t = `${x + DX[d]},${y + DY[d]}`; if (fs.has(t)) seen.add(t); } }
  if (seen.size !== fs.size || fs.size < 9) return null;
  const b: Board = { map: g.map((r) => r.join('')), gaps: [] };
  if (o.glassX !== undefined) return { ...b, glassX: o.glassX, gaps: o.gaps ?? [] };
  if (o.glass) { if (w % 2) return null; b.glassX = w / 2; if (rnd() < 0.45) { const y = int(0, h - 1); b.gaps = [...new Set(rnd() < 0.5 ? [y] : [y, h - 1 - y])]; } }
  return b;
}

const FORMS: Record<number, number[][][]> = {
  1: [[[0, 0]]],
  2: [[[0, 0], [1, 0]], [[0, 0], [0, 1]], [[0, 0], [2, 0]], [[0, 0], [0, 2]], [[0, 0], [1, 1]], [[1, 0], [0, 1]]],
  3: [[[0, 0], [1, 0], [2, 0]], [[0, 0], [0, 1], [0, 2]], [[0, 0], [1, 0], [0, 1]], [[0, 0], [1, 0], [1, 1]], [[0, 0], [0, 1], [1, 1]], [[1, 0], [0, 1], [1, 1]]],
  4: [[[0, 0], [1, 0], [2, 0], [3, 0]], [[0, 0], [0, 1], [0, 2], [0, 3]], [[0, 0], [1, 0], [0, 1], [1, 1]]],
  5: [[[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]], [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]], [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]]],
  6: [[[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]], [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]],
};

export function search(o: Options): Found[] {
  seed = o.seed;
  const end = Date.now() + o.seconds * 1000, best: Found[] = [];
  let boards = 0;
  while (Date.now() < end) {
    const b = board(o);
    if (!b) continue;
    boards++;
    const f = new Fast(b), w = f.w;
    const clutter = f.kind.filter((c) => c !== '.' && c !== '~').length;
    for (let tries = 0; tries < 5; tries++) {
      let start: number[] | null = null;
      const form = pick(FORMS[o.bodies]), ox = int(0, w - 1), oy = int(0, f.h - 1);
      let cells = form.map(([x, y]) => [x + ox, y + oy]);
      if (o.glass && o.bodies === 2 && rnd() < 0.8) { const x = int(0, w / 2 - 1), y = int(0, f.h - 1); cells = [[x, y], [w - 1 - x, rnd() < 0.7 ? y : f.h - 1 - y]]; }
      if (rnd() < 0.5) cells.reverse();
      if (cells.every(([x, y]) => x < w && y < f.h && f.kind[y * w + x] === '.')) start = cells.map(([x, y]) => y * w + x);
      if (!start) continue;
      const nodes = explore(f, start, o.budget, o.par[1], o.states);
      if (!nodes) continue;
      const goals = new Map<string, { i: number; ways: number; depth: number; set: number[] }>();
      nodes.forEach((n, i) => {
        const s = n.b.slice().sort((x, y) => x - y);
        const sets = [s];
        if (o.spare && s.length > 2) s.forEach((_, k) => sets.push(s.filter((_, j) => j !== k)));
        for (const set of sets) {
          if (set.length < 2) continue;
          const k = set.join(), g = goals.get(k);
          if (!g) goals.set(k, { i, ways: n.ways, depth: n.depth, set });
          else if (g.depth === n.depth) g.ways += n.ways;
        }
      });
      let top: Found | null = null;
      for (const g of goals.values()) {
        if (g.depth < o.par[0] || g.ways > o.ways || g.set.some((c) => f.kind[c] !== '.')) continue;
        const n = nodes[g.i];
        if (n.folds < o.folds || n.tricks < o.tricks) continue;
        const t = tidy(g.set, w, f.h);
        if (t < 1.4) continue;
        const path: string[] = [];
        for (let m = n; m.from >= 0; m = nodes[m.from]) path.unshift(m.op);
        if (o.through && !path.some((p, i) => { if (p[0] !== 'c') return false; let m = n; for (let k = path.length - 1; k > i; k--) m = nodes[m.from]; const a = m.b[m.b.length - 2], c = m.b[m.b.length - 1]; return f.far[a] !== f.far[c] && f.next[p === 'cR' ? 0 : 2][a] === -1; })) continue;
        let turns = 0, hv = 0, same = 0;
        path.forEach((p, i) => { if (!i) return; if (p !== path[i - 1]) turns++; else same++; if ('RL'.includes(p.slice(-1)) !== 'RL'.includes(path[i - 1].slice(-1))) hv++; });
        const waste = o.budget && n.left > 0 ? 2 : 0;
        const spare = n.b.length - g.set.length;
        const score = t * 1.1 + (6 * n.folds) / g.depth + (4 * hv) / g.depth - Math.log2(g.ways) * 0.55 - Math.max(0, same - g.depth / 3) * 0.5 - waste - spare * 0.8 + centred(g.set, w, f.h) - clutter * 0.12 + (3 * n.tricks) / g.depth + g.set.length * 0.3 + g.depth * 0.15;
        if (!top || score > top.score) top = { board: b, start, plates: g.set, par: g.depth, ways: g.ways, path: path.join(''), folds: n.folds, tricks: n.tricks, score };
      }
      if (top) { best.push(top); }
    }
    if (best.length > 400) { best.sort((x, y) => y.score - x.score); best.length = 200; }
  }
  best.sort((x, y) => y.score - x.score);
  const taken = new Set<string>();
  console.log(`${boards} boards`);
  return best.filter((r) => { const k = o.board ? [...r.plates].join() + r.board.map.join() : r.board.map.join(); if (taken.has(k)) return false; taken.add(k); return true; }).slice(0, o.show);
}

export function show(r: Found): string {
  const w = r.board.map[0].length;
  const rows = r.board.map.map((row, y) => [...row].map((c, x) => {
    const i = y * w + x, a = r.start.indexOf(i), p = r.plates.includes(i);
    return (x === r.board.glassX ? (r.board.gaps.includes(y) ? ' ' : '|') : '') + (a >= 0 ? String.fromCharCode((p ? 65 : 97) + a) : p ? '*' : c === '_' ? ' ' : c);
  }).join(' '));
  return `par ${r.par} ways ${r.ways} f${r.folds} t${r.tricks} score ${r.score.toFixed(1)}  ${r.path}\n${rows.map((l) => '   ' + l).join('\n')}`;
}

if (process.argv[1]?.endsWith('puzzle-search.ts')) {
  const o: Options = { bodies: 2, budget: 0, par: [5, 9], w: [5, 7], h: [4, 6], walls: [2, 6], tile: '', tiles: [2, 8], tile2: '', tiles2: [2, 6], glass: false, through: false, spare: false, show: 12, seconds: 30, seed: 1, folds: 1, tricks: 0, ways: 6, states: 60000, sym: '', holes: [0, 0], ...JSON.parse(process.argv[2] ?? '{}') };
  for (const r of search(o)) console.log(`\n${show(r)}`);
}

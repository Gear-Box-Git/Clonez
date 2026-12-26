/**
 * Exact solver for the co-op puzzles: a breadth-first search over everything that matters
 * (where the bodies are, which is oldest and newest, the order before this one, clones left).
 * It plays by the same functions as the match: settleOrder and clonePlace from src/sim/rules.ts.
 *
 *   npx tsx tools/solve.ts          all puzzles
 *   npx tsx tools/solve.ts 7        one puzzle (1-based), step by step
 *
 * Belts and crumbling tiles depend on time, so they are refused.
 */
import { pathToFileURL } from 'node:url';
import { RULES } from '../src/config';
import { Grid } from '../src/sim/grid';
import { clonePlace, settleOrder } from '../src/sim/rules';
import type { Dir, Pos, PuzzleDef } from '../src/sim/types';

export const LETTERS = 'RDLU';
const nobody = () => false;

/** 'RRcUD' -> ['R', 'R', 'cU', 'D']. A 'c' in front means: stamp a clone on that side. */
export const orders = (solution: string): string[] => solution.match(/c?[RDLU]/g) ?? [];

export interface State { bodies: Pos[]; previous: Dir | null; left: number }
export interface Step extends State { order: string; moved: number; blocked: number }

/** One order, or null when it cannot be given (no room to stamp) or someone would fall. */
export function play(grid: Grid, s: State, order: string): Step | null {
  const d = LETTERS.indexOf(order[order.length - 1]) as Dir;
  if (order[0] === 'c') {
    if (s.left <= 0 || s.bodies.length >= RULES.maxClones) return null;
    const p = clonePlace(grid, s.bodies, d, nobody);
    return p && { bodies: [...s.bodies, p], previous: s.previous, left: s.left - 1, order, moved: 0, blocked: 0 };
  }
  const r = settleOrder(grid, s.bodies, d, s.previous, nobody);
  return r.falls ? null : { bodies: r.cells as Pos[], previous: d, left: s.left, order, moved: r.moved, blocked: r.blocked };
}

export const startState = (p: PuzzleDef): State => ({ bodies: p.start.map(([x, y]) => ({ x, y })), previous: null, left: p.budget });
export const covered = (grid: Grid, bodies: readonly Pos[]): boolean => grid.plates.every((q) => bodies.some((b) => b.x === q.x && b.y === q.y));

/** Every state along a list of orders, or null if one of them is not possible. */
export function walk(p: PuzzleDef, solution: string): Step[] | null {
  const grid = new Grid(p.arena, RULES.crumbleHits);
  const out: Step[] = [];
  let s = startState(p);
  for (const o of orders(solution)) {
    const n = play(grid, s, o);
    if (!n) return null;
    out.push(n);
    s = n;
  }
  return out;
}

export interface Solved {
  /** Fewest orders, or null when it cannot be solved. */
  par: number | null;
  solution: string;
  /** How many different order lists of that length solve it. */
  count: number;
  /** States seen up to the solution. */
  states: number;
  /** Everything the players can reach (only with `full`). */
  space: number | null;
  /** Hops where somebody was blocked, and hops where some moved and some did not (the shape changed). */
  bumps: number;
  folds: number;
  /** How often the lead passes from one player to the other. */
  handovers: number;
  clones: number;
  /** Neither player could solve it alone. */
  bothNeeded: boolean;
}
export interface SolveOptions { axis?: 'h' | 'v'; full?: boolean; maxStates?: number; hints?: boolean }

const ALL = ['R', 'D', 'L', 'U', 'cR', 'cD', 'cL', 'cU'];
const horizontal = (o: string) => /[RL]$/.test(o);

export function solve(p: PuzzleDef, options: SolveOptions = {}): Solved {
  const grid = new Grid(p.arena, RULES.crumbleHits);
  if (grid.tiles.some((t) => t.kind === 'belt' || t.kind === 'crumble')) throw new Error(`${p.name}: belts and crumbling tiles cannot be solved exactly`);
  const echo = grid.tiles.some((t) => t.kind === 'stripe');
  // Age only matters across glass and on stripes, and for the newest body while there are clones to stamp.
  const aged = echo || grid.glassX !== null;
  const key = (s: State): string => {
    const ids = s.bodies.map((b) => b.y * grid.w + b.x);
    const last = s.left > 0 ? ids.pop()! : -1;
    if (!aged) ids.sort((a, b) => a - b);
    return `${ids.join()}|${last}|${s.left}|${echo ? s.previous : ''}`;
  };
  const moves = ALL.filter((o) => !options.axis || horizontal(o) === (options.axis === 'h'));
  interface Node { s: State; from: Node | null; order: string; ways: number; depth: number }
  const root: Node = { s: startState(p), from: null, order: '', ways: 1, depth: 0 };
  const seen = new Map<string, Node>([[key(root.s), root]]);
  const max = options.maxStates ?? 5_000_000;
  let goal: Node | null = null, count = 0, states = 0, layer: Node[] = [root];
  while (layer.length) {
    const hits: Node[] = goal ? [] : layer.filter((n) => covered(grid, n.s.bodies));
    if (hits.length) {
      goal = hits[0];
      count = hits.reduce((a, n) => a + n.ways, 0);
      states = seen.size;
      if (!options.full) break;
    }
    const next: Node[] = [];
    for (const n of layer) for (const order of moves) {
      const s = play(grid, n.s, order);
      if (!s) continue;
      const k = key(s), old = seen.get(k);
      if (old) { if (old.depth === n.depth + 1) old.ways += n.ways; continue; }
      const node: Node = { s, from: n, order, ways: n.ways, depth: n.depth + 1 };
      seen.set(k, node);
      next.push(node);
    }
    if (seen.size > max) throw new Error(`${p.name}: more than ${max} states`);
    layer = next;
  }
  const list: string[] = [];
  for (let n: Node | null = goal; n?.from; n = n.from) list.unshift(n.order);
  const solution = list.join(''), steps = walk(p, solution)!;
  const alone = (axis: 'h' | 'v') => solve(p, { axis, hints: false }).par !== null;
  return {
    par: goal ? goal.depth : null, solution, count, states: goal ? states : seen.size, space: options.full ? seen.size : null,
    bumps: steps.filter((s) => s.blocked > 0).length,
    folds: steps.filter((s) => s.blocked > 0 && s.moved > 0).length,
    handovers: list.filter((o, i) => i > 0 && horizontal(o) !== horizontal(list[i - 1])).length,
    clones: list.filter((o) => o[0] === 'c').length,
    bothNeeded: goal !== null && options.hints !== false && !options.axis && !alone('h') && !alone('v'),
  };
}

/** The board as text. Bodies are a, b, c... from oldest to newest, in capitals on a plate. '|' is the glass. */
export function draw(p: PuzzleDef, bodies: readonly Pos[] = startState(p).bodies): string {
  const { map, glassX, glassGaps = [] } = p.arena;
  return map.map((row, y) => [...row].map((ch, x) => {
    const i = bodies.findIndex((b) => b.x === x && b.y === y);
    const c = i < 0 ? (ch === '_' ? ' ' : ch) : String.fromCharCode((ch === '*' ? 65 : 97) + i);
    return (x === glassX ? (glassGaps.includes(y) ? ' ' : '|') : '') + c;
  }).join(' ')).join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PUZZLES } = await import('../src/sim/puzzles');
  const only = Number(process.argv[2]) || 0;
  PUZZLES.forEach((p, i) => {
    if (only && only !== i + 1) return;
    const r = solve(p, { full: true });
    console.log(`\n${i + 1}. ${p.name}  par ${p.par}${r.par === p.par ? '' : ` BUT SOLVER SAYS ${r.par}`}  ${r.solution}`);
    console.log(`   ways ${r.count}, states ${r.states}/${r.space}, bumps ${r.bumps}, folds ${r.folds}, handovers ${r.handovers}, clones ${r.clones}/${p.budget}, ${r.bothNeeded ? 'needs both' : 'ONE PLAYER IS ENOUGH'}`);
    console.log(draw(p));
    if (only) for (const s of walk(p, r.solution)!) console.log(`\n${s.order}${s.blocked ? `  (${s.blocked} blocked)` : ''}\n${draw(p, s.bodies)}`);
  });
}

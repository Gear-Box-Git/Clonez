import { describe, expect, it } from 'vitest';
import { RULES } from '../src/config';
import { Grid } from '../src/sim/grid';
import { CHAPTERS, PUZZLES, SOLUTIONS } from '../src/sim/puzzles';
import { Sim } from '../src/sim/sim';
import type { PuzzleDef } from '../src/sim/types';
import { covered, orders, solve, startState, walk } from '../tools/solve';
import { Fast, explore } from '../tools/puzzle-search';
import { cells, press, run, tap } from './helpers';

const start = (p: PuzzleDef) => new Sim({ mode: 'puzzle', arena: p.arena, looks: [0], seed: 1, puzzle: p });

describe('puzzle list', () => {
  it('has four chapters of six, and a solution for each', () => {
    expect(PUZZLES.length).toBe(24);
    expect(SOLUTIONS.length).toBe(24);
    expect(CHAPTERS.map((c) => [c.from, c.count])).toEqual([[0, 6], [6, 6], [12, 6], [18, 6]]);
    expect(new Set(PUZZLES.map((p) => p.name)).size).toBe(24);
  });
  it('gets longer within every chapter', () => {
    for (const c of CHAPTERS) {
      const pars = PUZZLES.slice(c.from, c.from + c.count).map((p) => p.par);
      expect(pars).toEqual([...pars].sort((a, b) => a - b));
    }
  });
});

describe.each(PUZZLES.map((p, i) => ({ p, i, name: `${i + 1}. ${p.name}` })))('$name', ({ p, i }) => {
  const { map } = p.arena;
  const grid = new Grid(p.arena, RULES.crumbleHits);

  it('is well formed', () => {
    expect(p.arena.id).toBe('puzzle');
    expect(p.hint.length).toBeLessThan(70);
    expect(p.arena.background).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(map.map((r) => r.length)).size).toBe(1);
    expect(map.length).toBeLessThanOrEqual(7);
    expect(map[0].length).toBeLessThanOrEqual(10);
    expect(map.join('')).toMatch(/^[._#=~*]+$/);
    expect(grid.plates.length).toBeGreaterThanOrEqual(2);
    expect(p.start.length + p.budget).toBeLessThanOrEqual(RULES.maxClones);
    expect(p.start.length + p.budget).toBeGreaterThanOrEqual(grid.plates.length);
    expect(new Set(p.start.map(String)).size).toBe(p.start.length);
    for (const s of p.start) expect(grid.isFloor(s[0], s[1])).toBe(true);
    expect(covered(grid, startState(p).bodies)).toBe(false);
  });

  it('par is the true optimum and both players are needed', () => {
    const r = solve(p);
    expect(r.par).toBe(p.par);
    expect(r.bothNeeded).toBe(true);
  }, 20_000);

  it('the stored solution works in the real game', () => {
    expect(orders(SOLUTIONS[i]).join('')).toBe(SOLUTIONS[i]);
    expect(orders(SOLUTIONS[i]).length).toBe(p.par);
    const steps = walk(p, SOLUTIONS[i])!;
    const sim = start(p), seen: string[] = [];
    for (const s of steps) {
      const d = s.order[s.order.length - 1];
      const events = s.order[0] === 'c' ? press(sim, 'clone', d, 0, 45) : tap(sim, d, 0, 45);
      seen.push(...events.map((e) => e.type));
      expect(cells(sim)).toBe(s.bodies.map((b) => `${b.x},${b.y}`).join(' '));
    }
    seen.push(...run(sim, 120).map((e) => e.type));
    expect(seen).toContain('solved');
    expect(seen).not.toContain('fall');
    expect(sim.over).toBe(true);
  });
});

describe('the solver', () => {
  it('agrees with the fast copy in the idea finder', () => {
    for (const p of PUZZLES) {
      const w = p.arena.map[0].length, at = ([x, y]: [number, number]) => y * w + x;
      const f = new Fast({ map: p.arena.map, glassX: p.arena.glassX, gaps: p.arena.glassGaps ?? [] });
      const plates = new Grid(p.arena, 1).plates.map((q) => q.y * w + q.x);
      const hit = explore(f, p.start.map(at), p.budget, p.par, 1_000_000)!.find((n) => plates.every((c) => n.b.includes(c)));
      expect(hit?.depth, p.name).toBe(p.par);
    }
  }, 20_000);
  it('says so when a puzzle cannot be solved', () => {
    const p = PUZZLES[6];
    expect(solve({ ...p, budget: 0 }).par).toBeNull();
  });
});

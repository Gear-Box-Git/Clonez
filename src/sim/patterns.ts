import type { Grid } from './grid';
import { DX, DY, type Pos } from './types';
import type { Rng } from './rng';

/** Pattern shapes. '*' plate, '#' needs a wall there (the wall trick), '.' anything. */
const SHAPES: { rows: string[]; weight: number }[] = [
  // Three plates
  { rows: ['***'], weight: 3 },
  { rows: ['**', '*.'], weight: 4 },
  { rows: ['.*.', '*#*'], weight: 6 }, // caught on a wall
  { rows: ['.*', '*#', '.*'], weight: 6 },
  { rows: ['*.', '#*', '*.'], weight: 4 },
  // Four plates. All four sides of one block is left out: a search found no way for four bodies to get there.
  { rows: ['****'], weight: 1 },
  { rows: ['**', '**'], weight: 3 },
  { rows: ['***', '*..'], weight: 3 },
  { rows: ['**.', '.**'], weight: 2 },
  { rows: ['***', '.*.'], weight: 2 },
  { rows: ['.**', '*#.', '.*.'], weight: 3 },
  // Five plates
  { rows: ['***', '*..', '*..'], weight: 2 }, // the L in the concept picture
  { rows: ['***', '**.'], weight: 2 },
  { rows: ['*.*', '***'], weight: 1 },
  { rows: ['***', '*#*'], weight: 3 },
  { rows: ['.*.', '***', '.*.'], weight: 1 },
  { rows: ['**.', '.**', '..*'], weight: 1 },
];

function rotate(rows: string[]): string[] {
  const h = rows.length, w = rows[0].length;
  return Array.from({ length: w }, (_, y) => Array.from({ length: h }, (_, x) => rows[h - 1 - x][y]).join(''));
}

interface Shape { plates: Pos[]; walls: Pos[]; w: number; h: number; weight: number }
const ALL: Shape[] = [];
for (const s of SHAPES) {
  const seen = new Set<string>();
  for (const base of [s.rows, s.rows.map((r) => [...r].reverse().join(''))]) {
    let r = base;
    for (let i = 0; i < 4; i++, r = rotate(r)) seen.add(r.join('/'));
  }
  for (const key of seen) {
    const rows = key.split('/');
    const plates: Pos[] = [], walls: Pos[] = [];
    rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '*') plates.push({ x, y }); if (c === '#') walls.push({ x, y }); }));
    ALL.push({ plates, walls, w: rows[0].length, h: rows.length, weight: s.weight / seen.size });
  }
}

export interface PatternAsk {
  /** Plates already lit elsewhere. */
  taken: readonly Pos[];
  /** Where the last pattern was; the next one lights up somewhere else. */
  avoid: Pos | null;
  bodies: readonly Pos[];
  /** 0 at kick-off, 1 later on: larger patterns appear as crews grow. */
  growth: number;
  maxPlates: number;
}

/** Plates never sit on belts, stripes or in the middle of ice, where a crew could not hold still or line up. */
export function plateAllowed(grid: Grid, x: number, y: number): boolean {
  const t = grid.at(x, y);
  if (!t || t.kind === 'wall' || t.kind === 'hole' || t.kind === 'belt') return false;
  if (t.kind === 'ice') return grid.isWall(x + 1, y) || grid.isWall(x - 1, y) || grid.isWall(x, y + 1) || grid.isWall(x, y - 1);
  return t.kind === 'crumble' || t.state !== 'gone';
}

/**
 * Can a crew really line up here? Around stripes and on ice, bodies stop where they want, not where you want:
 * a search from fresh crews failed on one in ten patterns there before these two limits.
 */
function sensible(grid: Grid, cells: readonly Pos[]): boolean {
  if (cells.filter((p) => grid.at(p.x, p.y)!.kind === 'ice').length > 1) return false;
  const beside = (p: Pos) => [0, 1, 2, 3].some((d) => grid.at(p.x + DX[d], p.y + DY[d])?.kind === 'stripe');
  return cells.filter(beside).length <= 2;
}

const centre = (c: readonly Pos[]): Pos => ({ x: c.reduce((a, p) => a + p.x, 0) / c.length, y: c.reduce((a, p) => a + p.y, 0) / c.length });

export function pickPattern(grid: Grid, rng: Rng, ask: PatternAsk): Pos[] | null {
  for (const strict of [true, false]) {
    const options: { cells: Pos[]; w: number }[] = [];
    for (const s of ALL) {
      const n = s.plates.length;
      if (n > ask.maxPlates) continue;
      const size = n === 3 ? 1.5 - ask.growth : n === 4 ? 0.35 + ask.growth * 0.65 : ask.growth * 0.8;
      if (size <= 0) continue;
      for (let y = 0; y <= grid.h - s.h; y++) {
        for (let x = 0; x <= grid.w - s.w; x++) {
          if (!s.walls.every((p) => grid.isWall(x + p.x, y + p.y))) continue;
          const cells = s.plates.map((p) => ({ x: x + p.x, y: y + p.y }));
          if (!cells.every((p) => plateAllowed(grid, p.x, p.y)) || !sensible(grid, cells)) continue;
          // A pattern never straddles the glass.
          if (grid.glassX !== null && cells.some((p) => grid.farSide(p.x) !== grid.farSide(cells[0].x))) continue;
          if (cells.some((p) => ask.taken.some((q) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) < (strict ? 3 : 2)))) continue;
          const c = centre(cells);
          if (strict && ask.avoid && Math.hypot(c.x - ask.avoid.x, c.y - ask.avoid.y) < 3.5) continue;
          const on = cells.filter((p) => ask.bodies.some((b) => b.x === p.x && b.y === p.y)).length;
          if (strict && on > 1) continue;
          options.push({ cells, w: s.weight * size });
        }
      }
    }
    if (!options.length) continue;
    // Shape first, then place, so shapes with many possible spots do not crowd out the rest.
    let r = rng.next() * options.reduce((a, o) => a + o.w, 0);
    for (const o of options) if ((r -= o.w) <= 0) return o.cells;
    return options[options.length - 1].cells;
  }
  return null;
}
export { centre };

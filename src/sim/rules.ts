/**
 * The heart of the game as plain functions: who moves and who stays put when a crew gets one order.
 * The match, the computer crews and the puzzle solver all use exactly this code.
 */
import type { Dir, Pos } from './types';
import { DX, DY, opposite } from './types';
import type { Grid } from './grid';

export type Blocker = 'wall' | 'glass' | 'rival' | 'own';
export interface MoveResult { moves: boolean; falls: boolean; by: Blocker | null }

/**
 * Which way each body goes for one order.
 *  - Mirror Hall: bodies across the glass from the OLDEST body swap left and right.
 *  - Echo Deck: a body on stripes copies the order before this one.
 */
export function orderFor(grid: Grid, bodies: readonly Pos[], i: number, order: Dir, previous: Dir | null): Dir | null {
  const b = bodies[i];
  let d: Dir | null = order;
  if (grid.at(b.x, b.y)?.kind === 'stripe') d = previous;
  if (d === null) return null;
  if (grid.glassX !== null && (d === 0 || d === 2) && grid.farSide(b.x) !== grid.farSide(bodies[0].x)) d = opposite(d);
  return d;
}

/** Everyone tries to hop at once. A body stops for walls, glass, rivals, and team-mates who are themselves stopped. */
export function resolveMoves(
  grid: Grid, bodies: readonly Pos[], dirs: readonly (Dir | null)[], rivalAt: (x: number, y: number) => boolean,
): MoveResult[] {
  const n = bodies.length;
  const out: MoveResult[] = [];
  for (let i = 0; i < n; i++) {
    const d = dirs[i];
    if (d === null) { out.push({ moves: false, falls: false, by: null }); continue; }
    const { x, y } = bodies[i];
    const wall = grid.wallAhead(x, y, d);
    const by: Blocker | null = wall ?? (rivalAt(x + DX[d], y + DY[d]) ? 'rival' : null);
    out.push({ moves: !by, falls: false, by });
  }
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (!out[i].moves) continue;
      const di = dirs[i]!;
      const tx = bodies[i].x + DX[di], ty = bodies[i].y + DY[di];
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const bj = bodies[j];
        let stop = false;
        if (bj.x === tx && bj.y === ty) {
          // Blocked by a team-mate who stays, or head-on with one coming the other way.
          stop = !out[j].moves || dirs[j] === opposite(di);
        } else if (out[j].moves && j < i && !grid.isVoid(tx, ty)) {
          const dj = dirs[j]!;
          // Two bodies want the same tile: the older one gets it.
          stop = bj.x + DX[dj] === tx && bj.y + DY[dj] === ty;
        }
        if (stop) { out[i].moves = false; out[i].by = 'own'; changed = true; break; }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (!out[i].moves) continue;
    const d = dirs[i]!;
    out[i].falls = grid.isVoid(bodies[i].x + DX[d], bodies[i].y + DY[d]);
  }
  return out;
}

export interface Settled { cells: (Pos | null)[]; falls: number; moved: number; blocked: number }

/** Where a crew ends up after one order, including any ice slides. null = fell. For planning, not for the live match. */
export function settleOrder(
  grid: Grid, bodies: readonly Pos[], order: Dir, previous: Dir | null, rivalAt: (x: number, y: number) => boolean,
): Settled {
  const dirs = bodies.map((_, i) => orderFor(grid, bodies, i, order, previous));
  const res = resolveMoves(grid, bodies, dirs, rivalAt);
  let falls = 0, moved = 0, blocked = 0;
  const cells: (Pos | null)[] = bodies.map((b, i) => {
    const d = dirs[i];
    if (d === null || !res[i].moves) { if (d !== null) blocked++; return { x: b.x, y: b.y }; }
    if (res[i].falls) { falls++; return null; }
    moved++;
    return { x: b.x + DX[d], y: b.y + DY[d] };
  });
  const sliding = cells.map((c, i) => (c && res[i].moves && grid.at(c.x, c.y)?.kind === 'ice' ? dirs[i] : null));
  for (let guard = 0; guard < 64 && sliding.some((s) => s !== null); guard++) {
    for (const i of slideOrder(cells, sliding)) {
      const d = sliding[i]!, c = cells[i]!;
      const tx = c.x + DX[d], ty = c.y + DY[d];
      if (grid.wallAhead(c.x, c.y, d) || rivalAt(tx, ty) || cells.some((o, j) => j !== i && o && o.x === tx && o.y === ty)) { sliding[i] = null; continue; }
      if (grid.isVoid(tx, ty)) { cells[i] = null; sliding[i] = null; falls++; continue; }
      c.x = tx; c.y = ty;
      if (grid.at(tx, ty)!.kind !== 'ice') sliding[i] = null;
    }
  }
  return { cells, falls, moved, blocked };
}

/** Front-most sliders go first, so a row slides together. */
export function slideOrder(cells: readonly (Pos | null)[], sliding: readonly (Dir | null)[]): number[] {
  const ids: number[] = [];
  sliding.forEach((d, i) => { if (d !== null && cells[i]) ids.push(i); });
  const front = (i: number) => { const d = sliding[i]!; return cells[i]!.x * DX[d] + cells[i]!.y * DY[d]; };
  return ids.sort((a, b) => front(b) - front(a));
}

/**
 * Where a new clone would appear: beside the newest body on the pointed side.
 * If team-mates already stand there, the line simply gets longer. Clones may be stamped straight through glass.
 */
export function clonePlace(
  grid: Grid, bodies: readonly Pos[], dir: Dir, rivalAt: (x: number, y: number) => boolean,
): Pos | null {
  if (!bodies.length) return null;
  let { x, y } = bodies[bodies.length - 1];
  do { x += DX[dir]; y += DY[dir]; } while (bodies.some((b) => b.x === x && b.y === y));
  return grid.isFloor(x, y) && !rivalAt(x, y) ? { x, y } : null;
}

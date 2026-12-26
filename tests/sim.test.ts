import { describe, expect, it } from 'vitest';
import { ARENAS } from '../src/sim/arenas';
import { Grid } from '../src/sim/grid';
import { plateAllowed } from '../src/sim/patterns';
import { Sim } from '../src/sim/sim';
import { NO_INPUT } from '../src/sim/types';
import { cells, press, run, setup, tap } from './helpers';

const open = ['1.....2', '.......', '.......', '4.....3'];

describe('moving', () => {
  it('moves every body at once, on the very first tick', () => {
    const s = setup(open, [[[1, 1], [2, 1], [4, 2]]]);
    s.step([{ ...NO_INPUT, dir: 0 }]);
    expect(cells(s)).toBe('2,1 3,1 5,2');
  });
  it('one tap is one hop, a held stick repeats', () => {
    const s = setup(open, [[[0, 1]]]);
    tap(s, 'R');
    expect(cells(s)).toBe('1,1');
    run(s, 60, [{ ...NO_INPUT, dir: 0 }]);
    expect(s.crews[0].clones[0].x).toBeGreaterThanOrEqual(5);
  });
  it('the wall trick: the line folds into a V', () => {
    const s = setup(['1..2', '.#..', '....', '4..3'], [[[0, 0], [0, 1], [0, 2]]]);
    tap(s, 'R');
    expect(cells(s)).toBe('1,0 0,1 1,2');
  });
  it('a line stops behind a blocked team-mate', () => {
    const s = setup(['1....2', '...#..', '4....3'], [[[0, 1], [1, 1], [2, 1]]]);
    tap(s, 'R');
    expect(cells(s)).toBe('0,1 1,1 2,1');
  });
  it('rivals block like walls', () => {
    const s = setup(open, [[[1, 1], [1, 2]], [[2, 1]]]);
    tap(s, 'R');
    expect(cells(s)).toBe('1,1 2,2');
  });
  it('a fall freezes the rest, the last fall brings one back', () => {
    const s = setup(open, [[[0, 1], [3, 1]]]);
    const ev = tap(s, 'L', 0, 5);
    expect(ev.some((e) => e.type === 'fall')).toBe(true);
    tap(s, 'R', 0, 3);
    expect(cells(s)).toBe('2,1');
    run(s, 60);
    for (let i = 0; i < 3; i++) tap(s, 'L');
    expect(s.crews[0].clones.length).toBe(0);
    run(s, 130);
    expect(s.crews[0].clones.length).toBe(1);
  });
  it('a held stick teeters before the drop, and letting go saves you', () => {
    const s = setup(open, [[[5, 1]]]);
    const hold = [{ ...NO_INPUT, dir: 0 as const }];
    let ev: any[] = [];
    while (!ev.some((e) => e.type === 'teeter')) ev = s.step(hold).slice();
    run(s, 60);
    expect(cells(s)).toBe('6,1');
  });
});

describe('cloning', () => {
  it('stamps beside the newest body, on the pointed side', () => {
    const s = setup(open, [[[2, 1]]], {}, { chargeTime: 0.02 });
    run(s, 5);
    press(s, 'clone', 'R');
    expect(cells(s)).toBe('2,1 3,1');
    press(s, 'clone', 'D');
    expect(cells(s)).toBe('2,1 3,1 3,2');
  });
  it('held with the stick at rest it aims, then stamps on release without moving', () => {
    const s = setup(open, [[[2, 1]]], {}, { chargeTime: 0.02 });
    run(s, 5);
    run(s, 5, [{ ...NO_INPUT, clone: true }]);
    run(s, 5, [{ ...NO_INPUT, clone: true, dir: 3 }]);
    expect(cells(s)).toBe('2,1');
    expect(s.crews[0].ghost).toEqual({ x: 2, y: 0 });
    run(s, 3);
    expect(cells(s)).toBe('2,1 2,0');
  });
  it('charges in three seconds and stops at six', () => {
    const s = setup(open, [[[2, 1]]]);
    expect(press(s, 'clone', 'R').some((e) => e.type === 'cloneFail')).toBe(true);
    run(s, 160);
    expect(s.crews[0].ready).toBe(true);
  });
});

describe('shoving', () => {
  it('one body moves one rival, not two', () => {
    const s = setup(open, [[[1, 1]], [[2, 1]]]);
    press(s, 'shove', 'R', 0, 40);
    expect(cells(s, 1)).toBe('3,1');
    const t = setup(open, [[[1, 1]], [[2, 1], [3, 1]]]);
    press(t, 'shove', 'R', 0, 40);
    expect(cells(t, 1)).toBe('2,1 3,1');
  });
  it('two in line move two, even off the edge', () => {
    const s = setup(open, [[[3, 1], [4, 1]], [[5, 1], [6, 1]]]);
    press(s, 'shove', 'R', 0, 10);
    expect(cells(s, 1)).toBe('6,1');
    expect(s.crews[0].stats.knockouts).toBe(1);
  });
  it('cannot shove into a wall', () => {
    const s = setup(['1....2', '...#..', '4....3'], [[[1, 1]], [[2, 1]]]);
    press(s, 'shove', 'R');
    expect(cells(s, 1)).toBe('2,1');
  });
});

describe('patterns', () => {
  const lit = (s: Sim, c: [number, number][]) => { s.patterns = [{ id: 99, cells: c.map(([x, y]) => ({ x, y })), lit: 0, holder: null, progress: 0 }]; };
  it('locks after one second and scores a point per plate', () => {
    const s = setup(open, [[[1, 1], [2, 1], [3, 1]]], {}, { patterns: 1 });
    lit(s, [[1, 1], [2, 1], [3, 1]]);
    run(s, 58);
    expect(s.crews[0].score).toBe(0);
    run(s, 4);
    expect(s.crews[0].score).toBe(3);
    expect(s.patterns.length).toBe(1);
  });
  it('a rival on a plate stops the lock', () => {
    const s = setup(open, [[[1, 1], [2, 1]], [[3, 1]]], {}, { patterns: 1 });
    lit(s, [[1, 1], [2, 1], [3, 1]]);
    run(s, 120);
    expect(s.crews[0].score).toBe(0);
  });
});

describe('arena rules', () => {
  it('mirror: bodies across the glass swap left and right, not up and down', () => {
    const s = setup(['1......2', '........', '4......3'], [[[1, 1], [5, 1]]], { glassX: 4, glassGaps: [] });
    tap(s, 'R');
    expect(cells(s)).toBe('2,1 4,1');
    tap(s, 'U');
    expect(cells(s)).toBe('2,0 4,0');
  });
  it('mirror: glass stops hops but a clone can be stamped through it', () => {
    const s = setup(['1......2', '........', '4......3'], [[[3, 1]]], { glassX: 4, glassGaps: [] }, { chargeTime: 0.02 });
    tap(s, 'R');
    expect(cells(s)).toBe('3,1');
    press(s, 'clone', 'R');
    expect(cells(s)).toBe('3,1 4,1');
  });
  it('echo: a body on stripes copies the order before', () => {
    const s = setup(['1.....2', '..=....', '.......', '4.....3'], [[[1, 2], [1, 1]]]);
    tap(s, 'R');
    expect(cells(s)).toBe('2,2 2,1');
    tap(s, 'U');
    expect(cells(s)).toBe('2,1 3,1'); // the echo steps right (the order before), the other goes up
  });
  it('ice: slides until something stops it', () => {
    const s = setup(['1......2', '.~~~~#..', '.~~~~~..', '4......3'], [[[0, 1], [0, 2]]]);
    tap(s, 'R', 0, 60);
    expect(cells(s)).toBe('4,1 6,2');
  });
  it('belts carry bodies one tile per step', () => {
    const s = setup(['1......2', '.>>>>...', '4......3'], [[[1, 1], [2, 1], [1, 0]]], {}, { beltEvery: 1.5 });
    run(s, 100);
    expect(cells(s)).toBe('2,1 3,1 1,0');
  });
  it('crumbling tiles drop after a few landings and grow back', () => {
    const s = setup(['1....2', '..o...', '4....3'], [[[1, 1]]], {}, { crumbleHits: 2 });
    tap(s, 'R'); tap(s, 'L'); tap(s, 'R'); tap(s, 'L');
    run(s, 60);
    expect(s.grid.at(2, 1)!.state).toBe('gone');
    run(s, 600);
    expect(s.grid.at(2, 1)!.state).toBe('solid');
  });
});

describe('arenas', () => {
  for (const a of ARENAS) it(`${a.name} is well formed`, () => {
    expect(new Set(a.map.map((r) => r.length)).size).toBe(1);
    const g = new Grid(a, 3);
    expect(g.spawns.filter(Boolean).length).toBe(4);
    for (const s of a.starters) for (const [x, y] of s) expect(plateAllowed(g, x, y), `${x},${y}`).toBe(true);
    // Every tile can be reached on foot from every spawn.
    const seen = new Set<string>(), todo = [g.spawns[0]];
    while (todo.length) {
      const p = todo.pop()!;
      if (seen.has(p.x + ',' + p.y)) continue;
      seen.add(p.x + ',' + p.y);
      for (const d of [0, 1, 2, 3] as const) {
        const n = { x: p.x + [1, 0, -1, 0][d], y: p.y + [0, 1, 0, -1][d] };
        if (g.isFloor(n.x, n.y) && !g.glass(p.x, p.y, d)) todo.push(n);
      }
    }
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.isFloor(x, y)) expect(seen.has(`${x},${y}`), `${x},${y}`).toBe(true);
  });
  for (const mode of ['classic', 'last', 'copycat'] as const) for (const arena of ARENAS) it(`random play survives: ${mode} in ${arena.name}`, () => {
    const s = new Sim({ mode, arena, looks: [0, 1, 2, 3], seed: 7 });
    let r = 12345;
    const rnd = () => (r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const inp = [0, 1, 2, 3].map(() => ({ ...NO_INPUT }));
    for (let i = 0; i < 20000 && !s.over; i++) {
      if (i % 9 === 0) for (const p of inp) { p.dir = rnd() < 0.3 ? null : (Math.floor(rnd() * 4) as any); p.clone = rnd() < 0.3; p.shove = rnd() < 0.3; }
      s.step(inp);
      const all = s.crews.flatMap((c) => c.clones);
      if (new Set(all.map((b) => b.x + ',' + b.y)).size !== all.length) throw new Error('two bodies on one tile at ' + s.tick);
      for (const b of all) if (!s.grid.isFloor(b.x, b.y) || s.cloneAt(b.x, b.y) !== b) throw new Error('body off the floor at ' + s.tick);
    }
    expect(s.over).toBe(true);
  });
});

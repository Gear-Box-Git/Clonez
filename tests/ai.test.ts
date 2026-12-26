import { describe, expect, it } from 'vitest';
import { Board, cellOf, xOf, yOf } from '../src/ai/board';
import { Bot, type BotLevel } from '../src/ai/bot';
import { ARENAS } from '../src/sim/arenas';
import { Rng } from '../src/sim/rng';
import { clonePlace, settleOrder } from '../src/sim/rules';
import { Sim } from '../src/sim/sim';
import type { Dir, Mode, Pos } from '../src/sim/types';

function match(arena: number, mode: Mode, levels: BotLevel[], seed: number, seconds = 400): Sim {
  const sim = new Sim({ mode, arena: ARENAS[arena], looks: levels.map((_, i) => i), seed });
  const bots = levels.map((l, i) => new Bot(i, l, seed));
  while (!sim.over && sim.time < seconds) sim.step(bots.map((b) => b.think(sim)));
  return sim;
}

describe('planning board', () => {
  for (const arena of ARENAS) it(`agrees with the real rules in ${arena.name}`, () => {
    const rng = new Rng(11);
    const sim = new Sim({ mode: 'last', arena, looks: [0, 1], seed: 3 });
    const board = new Board(sim).look(sim, 0);
    const rival = (x: number, y: number) => sim.crews[1].clones.some((b) => b.x === x && b.y === y);
    const out = new Uint16Array(8);
    for (let k = 0; k < 1500; k++) {
      const bodies: Pos[] = [];
      const near = { x: rng.int(sim.grid.w), y: rng.int(sim.grid.h) }, n = 1 + rng.int(6);
      for (let tries = 0; bodies.length < n && tries < 200; tries++) {
        const p = { x: near.x + rng.int(7) - 3, y: near.y + rng.int(5) - 2 };
        if (sim.grid.isFloor(p.x, p.y) && !rival(p.x, p.y) && !bodies.some((b) => b.x === p.x && b.y === p.y)) bodies.push(p);
      }
      if (!bodies.length) continue;
      const cells = bodies.map((b) => cellOf(b.x, b.y)), d = rng.int(4) as Dir, prev = (rng.int(5) - 1) as Dir | -1;
      const real = settleOrder(sim.grid, bodies, d, prev === -1 ? null : prev, rival);
      const fell = board.step(cells, 0, bodies.length, d, prev, out);
      expect(fell).toBe(real.falls);
      expect(bodies.map((_, i) => (out[i] ? `${xOf(out[i])},${yOf(out[i])}` : 'fell'))).toEqual(real.cells.map((c) => (c ? `${c.x},${c.y}` : 'fell')));
      const spot = clonePlace(sim.grid, bodies, d, rival);
      expect(board.clone(cells, 0, bodies.length, d)).toBe(spot ? cellOf(spot.x, spot.y) : 0);
    }
  });
});

describe('computer crews', () => {
  it('hard beats easy', () => {
    let wins = 0;
    for (let i = 0; i < 6; i++) {
      const hard = i % 2; // swap seats
      const sim = match(i, 'classic', hard ? ['easy', 'hard'] : ['hard', 'easy'], 20 + i);
      if (sim.winners.length === 1 && sim.winners[0] === hard) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(5);
  }, 20000);
  ARENAS.forEach((arena, i) => it(`every level scores in ${arena.name}`, () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const sim = match(i, 'classic', [level, level], 5, 90);
      expect(sim.crews.reduce((a, c) => a + c.score, 0), level).toBeGreaterThan(0);
    }
  }, 20000));
  it('plays every mode in every arena with four mixed crews', () => {
    for (const mode of ['classic', 'copycat', 'last'] as const) ARENAS.forEach((_, i) => { match(i, mode, ['easy', 'normal', 'hard', 'normal'], 2 + i, 25); });
  }, 20000);
  it('a round of Last crew standing always has one winner, with bodies shoved off on the way', () => {
    let knockouts = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const sim = match(seed % 6, 'last', seed % 2 ? ['normal', 'normal'] : ['hard', 'normal', 'hard', 'easy'], seed);
      expect(sim.winners.length).toBe(1);
      knockouts += sim.crews.reduce((a, c) => a + c.stats.knockouts, 0);
    }
    expect(knockouts).toBeGreaterThan(20);
  }, 20000);
  it('the same seed plays the same match', () => {
    const a = match(0, 'classic', ['normal', 'hard'], 9, 60), b = match(0, 'classic', ['normal', 'hard'], 9, 60);
    expect(a.crews.map((c) => c.clones.map((k) => [k.x, k.y]))).toEqual(b.crews.map((c) => c.clones.map((k) => [k.x, k.y])));
  });
});

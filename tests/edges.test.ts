/** The corners of the rules: things that meet in the same instant, and what fingers really do. */
import { describe, expect, it } from 'vitest';
import type { Sim } from '../src/sim/sim';
import type { CrewInput, Dir } from '../src/sim/types';
import { NO_INPUT } from '../src/sim/types';
import { cells, press, run, setup, tap } from './helpers';

const open = ['1.......2', '.........', '.........', '.........', '4.......3'];
const hold = (dir: Dir | null, more: Partial<CrewInput> = {}): CrewInput => ({ ...NO_INPUT, dir, ...more });
const lit = (s: Sim, ...list: [number, number][][]) => { s.patterns = list.map((c, i) => ({ id: 90 + i, cells: c.map(([x, y]) => ({ x, y })), lit: 0, holder: null, progress: 0 })); };
/** Plays a list of [direction, tick down, tick up] and returns the hop events. */
function keys(s: Sim, list: [Dir, number, number][], end = 50): number {
  let hops = 0;
  for (let t = 0; t < end; t++) {
    const down = list.filter(([, a, b]) => t >= a && t < b).pop();
    hops += s.step([hold(down ? down[0] : null)]).filter((e) => e.type === 'hop').length;
  }
  return hops;
}

describe('fingers', () => {
  it('a tap of 40-120 ms is one hop, a double tap is two, whatever the gap', () => {
    const bare = () => setup(open, [[[0, 1]]], {}, { patterns: 0 });
    for (let down = 2; down <= 8; down++) {
      expect(keys(bare(), [[0, 0, down]])).toBe(1);
      for (let gap = 1; gap <= 7; gap += 2) for (let down2 = 2; down2 <= 8; down2 += 3) {
        const s = bare(), a = down + gap;
        expect(keys(s, [[0, 0, down], [0, a, a + down2]]), `${down} ${gap} ${down2}`).toBe(2);
        expect(cells(s)).toBe('2,1');
        const t = bare();
        expect(keys(t, [[0, 0, down], [1, a, a + down2]])).toBe(2);
        expect(cells(t)).toBe('1,2');
      }
    }
  });
  it('three quick taps are three hops', () => {
    for (let k = 5; k < 12; k++) expect(keys(setup(open, [[[0, 1]]]), [[0, 0, 3], [0, k, k + 3], [0, 2 * k, 2 * k + 3]]), `${k}`).toBe(k * 2 < 8 ? 2 : 3);
  });
  it('a tap right after a shove is not lost', () => {
    for (let gap = 1; gap < 12; gap++) {
      const s = setup(open, [[[2, 1]]]);
      run(s, 1, [hold(null, { shove: true })]);
      run(s, gap);
      run(s, 3, [hold(0)]);
      run(s, 30);
      expect(cells(s), `${gap}`).toBe('3,1');
    }
  });
  it('a tap in mid-hop followed by a button does both, in that order', () => {
    const s = setup(open, [[[1, 1]]], {}, { chargeTime: 0.02 });
    run(s, 5);
    run(s, 2, [hold(0)]); run(s, 1); run(s, 2, [hold(1)]); run(s, 1);
    run(s, 2, [hold(null, { clone: true })]);
    run(s, 30);
    expect(cells(s)).toBe('2,2 2,3');
    const t = setup(open, [[[1, 1]], [[3, 1]]]);
    run(t, 2, [hold(1)]); run(t, 1); run(t, 2, [hold(3)]); run(t, 1);
    run(t, 2, [hold(null, { shove: true })]);
    run(t, 30);
    expect(cells(t)).toBe('1,1');
    expect(t.crews[0].stats.shoves).toBe(1);
  });
  it('a shove pressed during the cooldown does not go off much later', () => {
    const s = setup(open, [[[0, 1]]]);
    const seen: number[] = [];
    for (let t = 0; t < 60; t++) if (s.step([hold(0, { shove: t === 0 || t === 14 })]).some((e) => e.type === 'shove')) seen.push(t);
    expect(seen).toEqual([0]);
  });
  it('pressing clone too early does not slow a walking crew down', () => {
    const walk = (mash: boolean) => { const s = setup(open, [[[0, 1]]]); for (let t = 0; t < 70; t++) s.step([hold(0, { clone: mash && t % 10 === 5 })]); return cells(s); };
    expect(walk(true)).toBe(walk(false));
  });
  it('letting go of clone a moment before the stick does not walk the crew away', () => {
    for (let late = 1; late <= 20; late++) {
      const s = setup(open, [[[2, 1]]], {}, { chargeTime: 0.02 });
      run(s, 5);
      run(s, 5, [hold(null, { clone: true })]);
      run(s, 8, [hold(1, { clone: true })]);
      run(s, late, [hold(1)]);
      run(s, 30);
      expect(cells(s), `${late}`).toBe('2,1 2,2');
    }
  });
  it('a push while the whole crew slides on ice waits for it to stop', () => {
    const s = setup(['1......2', '.~~~#...', '........', '4......3'], [[[0, 1]]]);
    run(s, 2, [hold(0)]);
    run(s, 14);
    run(s, 3, [hold(1)]);
    run(s, 60);
    expect(cells(s)).toBe('3,2');
  });
});

describe('teeter', () => {
  const pause = (map: string[], from: [number, number][], d: Dir) => {
    const s = setup(map, [from]);
    let warned = -1;
    for (let t = 0; t < 120; t++) for (const e of s.step([hold(d)])) { if (e.type === 'teeter' && warned < 0) warned = t; if (e.type === 'fall') return warned < 0 ? -1 : t - warned; }
    return 0;
  };
  it('a held stick pauses before anyone falls, a fresh push does not', () => {
    expect(pause(open, [[5, 1], [3, 2]], 0)).toBeGreaterThan(10);
    expect(pause(open, [[8, 1]], 0)).toBe(-1);
  });
  it('sees a slide over the edge coming', () => { expect(pause(['1..2', '..~~', '4..3'], [[0, 1]], 0)).toBeGreaterThan(10); });
  it('warns again after a shock', () => {
    const s = setup(open, [[[5, 1], [5, 3]], [[3, 3]]]);
    let all = s.step([hold(0)]);
    while (!all.some((e) => e.type === 'teeter')) all = s.step([hold(0)]);
    // Shocked in the middle of the teeter, stick still held.
    const lost = s.crews[0].clones[1];
    (s as any).fall(lost, 0, 1, 0);
    const seen: string[] = [];
    for (let i = 0; i < 80 && !seen.includes('fall'); i++) seen.push(...s.step([hold(0)]).map((e) => e.type));
    expect(seen.indexOf('teeter')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('teeter')).toBeLessThan(seen.indexOf('fall'));
  });
});

describe('shock', () => {
  it('aiming goes on after a shock while the button stays down', () => {
    const s = setup(open, [[[2, 1], [4, 1]]], {}, { chargeTime: 0.02 });
    run(s, 5);
    run(s, 5, [hold(null, { clone: true })]);
    run(s, 3, [hold(1, { clone: true })]);
    (s as any).fall(s.crews[0].clones[1], 0, null, 0);
    run(s, 60, [hold(1, { clone: true })]);
    expect(cells(s)).toBe('2,1');
    expect(s.crews[0].aiming).toBe(true);
    run(s, 30);
    expect(cells(s)).toBe('2,1 2,2');
  });
  it('a clone press just before the shock ends still counts', () => {
    const s = setup(open, [[[2, 1], [4, 1]]], {}, { chargeTime: 0.02 });
    run(s, 5);
    (s as any).fall(s.crews[0].clones[1], 0, null, 0);
    run(s, 25);
    run(s, 2, [hold(1, { clone: true })]);
    run(s, 30);
    expect(cells(s)).toBe('2,1 2,2');
  });
  it('orders during the shock are ignored', () => {
    const s = setup(open, [[[2, 1], [0, 1]]]);
    tap(s, 'L', 0, 5);
    tap(s, 'R', 0, 60);
    expect(cells(s)).toBe('1,1');
  });
});

describe('crews meeting', () => {
  it('two crews hopping at each other: one gets the tile, never both', () => {
    for (let lead = 0; lead < 4; lead++) {
      const s = setup(open, [[[2, 1]], [[4, 1]]]);
      run(s, lead);
      s.step([hold(0), hold(2)]);
      expect(['3,1 | 4,1', '2,1 | 3,1']).toContain(`${cells(s, 0)} | ${cells(s, 1)}`);
    }
  });
  it('sliders meeting head-on both stop, whoever sits where', () => {
    for (const swap of [false, true]) {
      const map = ['1.......2', '.~~~~~~~.', '4.......3'];
      const s = setup(map, swap ? [[[8, 1]], [[0, 1]]] : [[[0, 1]], [[8, 1]]]);
      run(s, 2, swap ? [hold(2), hold(0)] : [hold(0), hold(2)]);
      run(s, 120);
      const xs = [cells(s, 0), cells(s, 1)].sort();
      expect(+xs[1][0] - +xs[0][0]).toBe(1);
      expect(xs[0] >= '3,1' && xs[1] <= '5,1', xs.join(' ')).toBe(true);
    }
  });
  it('one shove moves a rival once, even from both sides of the glass', () => {
    const s = setup(['1......2', '........', '4......3'], [[[1, 1], [4, 1]], [[2, 1]]], { glassX: 3, glassGaps: [1] });
    press(s, 'shove', 'R');
    expect(cells(s, 1)).toBe('3,1');
  });
  it('head-on in the doorway: both stay', () => {
    const s = setup(['1......2', '........', '4......3'], [[[3, 1], [4, 1]]], { glassX: 4, glassGaps: [1] });
    tap(s, 'R');
    expect(cells(s)).toBe('3,1 4,1');
    tap(s, 'L');
    expect(cells(s)).toBe('2,1 5,1');
  });
  it('the oldest body decides which side is mirrored, also after it falls', () => {
    const s = setup(['1......2', '........', '4......3'], [[[0, 1], [5, 1]]], { glassX: 4, glassGaps: [] });
    tap(s, 'L', 0, 60);
    expect(cells(s)).toBe('6,1');
    tap(s, 'L');
    expect(cells(s)).toBe('5,1');
  });
  it('a belt lets both seats have a tile two belts feed', () => {
    const who = new Set<string>();
    for (const every of [0.5, 0.52]) {
      const s = setup(['1....2', '.>.<..', '4....3'], [[[1, 1]], [[3, 1]]], {}, { beltEvery: every });
      run(s, 40);
      who.add(s.cloneAt(2, 1)?.crew + '');
    }
    expect([...who].sort()).toEqual(['0', '1']);
  });
});

describe('scores', () => {
  it('empty seats raise the standard target, not a chosen one', () => {
    const target = (n: number, rules = {}) => setup(open, Array.from({ length: n }, (_, i): [number, number][] => [[i, 0]]), {}, rules).rules.winScore;
    expect([4, 3, 2].map((n) => target(n))).toEqual([20, 23, 26]);
    expect(target(2, { winScore: 9 })).toBe(9);
  });
  const two = (win: number, a = 0, b = 0) => {
    const s = setup(open, [[[0, 0], [1, 0], [2, 0]], [[5, 3], [6, 3], [7, 3], [8, 3]]], {}, { winScore: win });
    s.crews[0].score = a; s.crews[1].score = b;
    lit(s, [[0, 0], [1, 0], [2, 0]], [[5, 3], [6, 3], [7, 3], [8, 3]]);
    return s;
  };
  it('two winning locks in the same instant: more points win, equal points share', () => {
    let s = two(3);
    run(s, 70);
    expect(s.crews.map((c) => c.score)).toEqual([3, 4]);
    expect(s.winners).toEqual([1]);
    s = two(5, 2, 1);
    run(s, 70);
    expect(s.winners).toEqual([0, 1]);
  });
  it('a lock on the very last tick counts, one tick later is overtime', () => {
    const s = two(50);
    s.tick = 240 * 60 - 60;
    run(s, 60);
    expect(s.over).toBe(true);
    expect(s.winners).toEqual([1]);
  });
  it('in overtime a crew that is far behind does not steal the win', () => {
    const s = setup(open, [[[0, 0]], [[8, 4]], [[3, 3], [4, 3], [5, 3]]], {}, { winScore: 40, patterns: 0 });
    s.crews[0].score = s.crews[1].score = 20;
    lit(s, [[3, 3], [4, 3], [5, 3]]);
    s.tick = 240 * 60 - 1;
    run(s, 80);
    expect(s.crews[2].score).toBe(3);
    expect(s.over).toBe(false);
    lit(s, [[3, 3], [4, 3], [5, 3]]);
    s.crews[2].score = 19;
    run(s, 70);
    expect(s.winners).toEqual([2]);
  });
  it('a tie that nobody breaks is shared between the leaders', () => {
    const s = setup(open, [[[0, 0]], [[8, 4]], [[4, 2]]]);
    s.crews[0].score = s.crews[1].score = 9;
    s.tick = 240 * 60 - 1;
    run(s, 61 * 60);
    expect(s.winners).toEqual([0, 1]);
  });
});

describe('floor', () => {
  it('a body that stays on a cracking tile drops with it, one that leaves does not', () => {
    for (const leave of [false, true]) {
      const s = setup(['1....2', '..o...', '4....3'], [[[1, 1], [1, 0]]], {}, { crumbleHits: 1, patterns: 0 });
      tap(s, 'R');
      if (leave) tap(s, 'R');
      run(s, 70);
      expect(s.crews[0].clones.length).toBe(leave ? 2 : 1);
    }
  });
  it('lit plates never crumble, and mend what was cracking', () => {
    const s = setup(['1....2', '.ooo..', '4....3'], [[[1, 1], [2, 1]]], {}, { crumbleHits: 1, patterns: 1 });
    lit(s, [[1, 1], [2, 1], [3, 1]]);
    for (let i = 0; i < 5; i++) { tap(s, 'R'); tap(s, 'L'); }
    run(s, 60);
    expect(s.crews[0].clones.length).toBe(2);
  });
  it('a full or wiped crew does not charge', () => {
    const s = setup(open, [[[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]]);
    run(s, 300);
    expect(s.crews[0].charge).toBe(0);
    const t = setup(open, [[[0, 1]]]);
    run(t, 100);
    tap(t, 'L', 0, 60);
    expect(t.crews[0].charge).toBe(0);
    run(t, 100);
    expect(t.crews[0].clones.length).toBe(1);
    expect(t.crews[0].charge).toBeLessThan(0.3);
  });
  it('a crew returns next to a crowded corner', () => {
    const s = setup(open, [[[8, 4]], [[0, 0], [1, 0], [0, 1]]]);
    run(s, 2, [hold(0)]);
    run(s, 150);
    expect(s.crews[0].clones.length).toBe(1);
    expect(s.crews[1].clones.length).toBe(3);
  });
});

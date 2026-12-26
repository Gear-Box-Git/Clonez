import { Sim } from '../src/sim/sim';
import type { ArenaDef, CrewInput, Dir, SimEvent } from '../src/sim/types';
import { NO_INPUT } from '../src/sim/types';

export const testArena = (map: string[], extra: Partial<ArenaDef> = {}): ArenaDef => ({ id: 'print', name: 'Test', rule: '', background: '#000', map, starters: [], ...extra });
export const dirOf: Record<string, Dir> = { R: 0, D: 1, L: 2, U: 3 };

/** A match with hand-placed bodies. */
export function setup(map: string[], crews: [number, number][][], extra: Partial<ArenaDef> = {}, rules = {}): Sim {
  const sim = new Sim({ mode: 'classic', arena: testArena(map, extra), looks: crews.map((_, i) => i), seed: 1, rules });
  const s = sim as any;
  s.occ.clear();
  s.patterns = [];
  crews.forEach((cells, i) => { sim.crews[i].clones = []; for (const [x, y] of cells) s.addClone(sim.crews[i], x, y, null).setAt = 0; });
  s.refreshFlags();
  return sim;
}
export function run(sim: Sim, n: number, inputs: CrewInput[] = []): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < n; i++) all.push(...sim.step(inputs));
  return all;
}
/** Tap a direction once and wait until everything has settled. */
export function tap(sim: Sim, d: string, crew = 0, wait = 20): SimEvent[] {
  const inputs = sim.crews.map(() => NO_INPUT);
  inputs[crew] = { ...NO_INPUT, dir: dirOf[d] };
  return [...run(sim, 1, inputs), ...run(sim, wait)];
}
export function press(sim: Sim, what: 'clone' | 'shove', d: string | null, crew = 0, wait = 20): SimEvent[] {
  const inputs = sim.crews.map(() => NO_INPUT);
  inputs[crew] = { ...NO_INPUT, [what]: true, dir: d ? dirOf[d] : null };
  return [...run(sim, 1, inputs), ...run(sim, wait)];
}
export const cells = (sim: Sim, crew = 0): string => sim.crews[crew].clones.map((c) => `${c.x},${c.y}`).join(' ');

/** Test bench for the 3D view: builds any match and lets a script place bodies, step time and draw single frames. */
import * as THREE from 'three';
import { Sim } from '../src/sim/sim';
import { arenaById } from '../src/sim/arenas';
import { GameView } from '../src/render/view';
import type { ArenaDef, CrewInput, Dir, MatchOptions } from '../src/sim/types';

const canvas = document.querySelector('canvas')!;
const view = new GameView(canvas);
const N: CrewInput = { dir: null, clone: false, shove: false };
const bench = {
  THREE, view, N, sim: null as unknown as Sim,
  start(arena: string | ArenaDef = 'print', o: Partial<MatchOptions> = {}): Sim {
    const def = typeof arena === 'string' ? arenaById(arena) : arena;
    bench.sim = new Sim({ mode: 'classic', arena: def, looks: [0, 1, 2, 3], seed: 3, ...o });
    view.load(bench.sim);
    return bench.sim;
  },
  /** Put a crew exactly on these tiles. */
  lay(i: number, cells: [number, number][], facing: Dir = 1): void {
    const s = bench.sim as any, c = s.crews[i];
    for (const b of [...c.clones]) s.lift(b);
    c.clones = [];
    c.facing = facing;
    for (const [x, y] of cells) { const b = s.addClone(c, x, y, null); b.setAt = 0; b.born = 0; b.facing = facing; }
  },
  plates(cells: [number, number][][]): void {
    const s = bench.sim as any;
    s.patterns = cells.map((p, i) => ({ id: 900 + i + s.tick, cells: p.map(([x, y]) => ({ x, y })), lit: s.tick, holder: null, progress: 0 }));
  },
  run(n: number, inputs: CrewInput[] = []): void {
    for (let i = 0; i < n; i++) { view.onEvents(bench.sim.step(inputs)); view.advance(0, 1 / 60); }
  },
  /** Move the camera close to compare with the pictures. */
  cam(px: number, py: number, pz: number, lx: number, ly: number, lz: number, fov = 27): void {
    const c = view.camera;
    c.clearViewOffset(); c.fov = fov; c.updateProjectionMatrix();
    c.position.set(px, py, pz); c.lookAt(lx, ly, lz); c.updateMatrixWorld();
  },
};
export type Bench = typeof bench;
Object.assign(window, bench, { bench });
Object.defineProperty(window, 'sim', { get: () => bench.sim });

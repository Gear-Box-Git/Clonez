import { Sim } from './sim/sim';
import { arenaById } from './sim/arenas';
import { GameView } from './render/view';
import { NO_INPUT, type CrewInput, type Dir } from './sim/types';

const canvas = document.querySelector('canvas')!;
const view = new GameView(canvas);
const q = new URLSearchParams(location.search);
const sim = new Sim({ mode: (q.get('mode') as any) ?? 'classic', arena: arenaById(q.get('arena') ?? 'print'), looks: [0, 1, 2, 3], seed: 3 });
view.load(sim);
const held = new Set<string>();
addEventListener('keydown', (e) => held.add(e.code));
addEventListener('keyup', (e) => held.delete(e.code));
const keys: [string, Dir][] = [['KeyD', 0], ['KeyS', 1], ['KeyA', 2], ['KeyW', 3]];
const read = (): CrewInput => ({ dir: keys.find(([k]) => held.has(k))?.[1] ?? null, clone: held.has('Space'), shove: held.has('ShiftLeft') });
Object.assign(window, { sim, view, step(n: number, inputs: CrewInput[] = []) { for (let i = 0; i < n; i++) { view.onEvents(sim.step(inputs)); view.advance(0, 1 / 60); } view.draw(); } });
if (!q.has('manual')) {
  let last = performance.now(), acc = 0;
  const loop = (t: number) => {
    const dt = Math.min(0.1, (t - last) / 1000); last = t; acc += dt;
    while (acc >= 1 / 60) { acc -= 1 / 60; view.onEvents(sim.step([read(), NO_INPUT, NO_INPUT, NO_INPUT])); }
    view.render(acc * 60, dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
addEventListener('resize', () => view.resize());

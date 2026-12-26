import { keyNames, type DeviceId, type Nav } from '../input/devices';
import { PUZZLES, SOLUTIONS } from '../sim/puzzles';
import { Sim } from '../sim/sim';
import { NO_INPUT, type CrewInput, type Dir, type PuzzleDef } from '../sim/types';
import { h } from '../ui/dom';
import type { App, Screen } from './app';
import { pauseMenu, puzzleSelect } from './menus';
import { save, settings } from './settings';

interface Order { dir: Dir; clone: boolean }
const LETTERS = 'RDLU';
export const starsFor = (moves: number, par: number): number => (moves <= par ? 3 : moves <= Math.ceil(par * 1.5) ? 2 : 1);

/** "One big crew": two people, one stick between them. Every push is exactly one hop, and every hop can be taken back. */
export class PuzzleScreen implements Screen {
  readonly el = h('div.match');
  readonly roomBelow = true;
  sim!: Sim;
  private orders: Order[] = [];
  private queue: Order[] = [];
  private wait = 0;
  private prev: CrewInput[] = [NO_INPUT, NO_INPUT];
  private ending = 0;
  /** Clone is held with nobody pointing: where the ghost stands. */
  private aim: Dir | null = null;
  private release: Dir | null = null;
  private replay: Order[] | null = null;
  private moves = h('i.clock.par');
  private left = h('span');
  private msg = h('div.big');
  private readonly def: PuzzleDef;

  /** `pair` = [left-right player, up-down player]. The same device twice means one person steers both. */
  constructor(readonly app: App, readonly index: number, readonly pair: [DeviceId, DeviceId]) {
    this.def = PUZZLES[index];
    const [a, b] = pair, solo = a === b;
    this.el.append(
      h('div.hud', null, h('div.score', null, h('div.pill.name', { style: '--c:#24242c;--t:#fff' }, h('b', null, `${index + 1}. ${this.def.name}`)), this.moves,
        h('div.pill.name', { style: '--c:#0077b0;--t:#fff' }, this.left)), this.msg),
      h('div.help', null,
        h('p.hint', null, this.def.hint),
        h('p', null, solo ? `Move: ${keyNames(a).move}` : `◀ ▶  ${keyNames(a).move} (player 1)     ▲ ▼  ${keyNames(b).move} (player 2)`,
          this.def.budget ? `     Clone: point and press ${keyNames(a).clone}${solo ? '' : ` or ${keyNames(b).clone}`}` : '', `     Take back: ${keyNames(a).shove}`)),
    );
    this.reset([]);
    app.audio.music('puzzle');
    app.audio.intensity(0);
  }

  /** Rebuilds the board and replays the orders so far without drawing. This is how "take back" works. */
  private reset(orders: Order[]): void {
    this.sim = new Sim({ mode: 'puzzle', arena: this.def.arena, looks: [0], seed: 1, puzzle: this.def });
    this.orders = [];
    this.queue = [];
    this.wait = 0;
    this.aim = this.release = null;
    this.ending = 0;
    this.msg.replaceChildren();
    this.settle();
    for (const o of orders) { this.give(o, false); this.settle(); }
    this.app.view.load(this.sim);
    this.label();
  }
  private settle(): void { for (let i = 0; i < 400 && (i < 13 || this.busy()) && !this.sim.over; i++) this.sim.step([NO_INPUT]); }
  private busy(): boolean { const c = this.sim.crews[0]; return this.sim.frozen(c) || c.clones.some((b) => b.sliding !== null || (b.motion.kind !== 'spawn' && this.sim.tick < b.motion.end)); }
  private label(): void {
    this.moves.textContent = `Moves ${this.orders.length}   Target ${this.def.par}`;
    this.moves.title = 'Moves so far / fewest possible';
    const n = this.sim.crews[0].budget;
    this.left.textContent = this.def.budget ? `Clones left: ${n}` : 'No new clones';
  }

  private give(o: Order, live: boolean): void {
    const before = this.sim.crews[0].stats.clones;
    const ev = this.sim.step([{ dir: o.dir, clone: o.clone, shove: false }]);
    if (live) { this.app.view.onEvents(ev); this.app.audio.events(ev, this.sim); }
    if (!o.clone || this.sim.crews[0].stats.clones > before) this.orders.push(o);
    this.wait = o.clone ? 15 : 9;
  }

  nav(n: Nav): void {
    if (n.kind !== 'start') return;
    this.app.audio.ui('pause');
    this.app.openOverlay(pauseMenu(this.app, {
      note: '', restart: () => { this.app.closeOverlay(); this.reset([]); }, quit: () => this.app.show(puzzleSelect(this.app, this.index)),
      extra: { label: 'Show me how', run: () => { this.app.closeOverlay(); this.show(); } },
    }));
  }
  /** Plays the shortest solution. */
  show(): void {
    this.reset([]);
    this.replay = [...SOLUTIONS[this.index].matchAll(/(c?)([RDLU])/g)].map((m) => ({ clone: !!m[1], dir: LETTERS.indexOf(m[2]) as Dir }));
  }

  private listen(): void {
    const [a, b] = this.pair, solo = a === b;
    const now = [this.app.devices.read(a), solo ? NO_INPUT : this.app.devices.read(b)];
    const mine = (i: number, d: Dir | null): Dir | null => (d === null ? null : solo || d % 2 === i ? d : null);
    now.forEach((n, i) => {
      const was = this.prev[i], d = mine(i, n.dir);
      if (n.shove && !was.shove) { if (this.orders.length) { this.app.audio.ui('back'); this.replay = null; this.reset(this.orders.slice(0, -1)); } return; }
      if (d !== null && d !== was.dir && this.aim === null && this.queue.length < 2) this.queue.push({ dir: d, clone: false });
    });
    const held = now.map((n, i) => mine(i, n.dir)).find((d) => d !== null) ?? null;
    const down = now.some((n) => n.clone), was = this.prev.some((p) => p.clone);
    // Clone: either player may press, and either may point. Pointing already stamps at once; otherwise hold, point, let go.
    if (down && !was) { this.queue = []; if (held !== null) this.queue.push({ dir: held, clone: true }); else this.aim = this.sim.crews[0].facing; }
    else if (this.aim !== null) { if (held !== null) this.aim = held; if (!down) { this.release = this.aim; this.aim = null; } }
    this.prev = now;
  }

  update(dt: number): void {
    if (this.app.covered) return;
    let first = true;
    this.app.steps(() => {
      const { sim } = this;
      if (first) { first = false; if (this.replay) { if (this.wait <= -14 && !this.busy() && this.replay.length) this.queue.push(this.replay.shift()!); } else if (!sim.over) this.listen(); }
      const c = this.sim.crews[0];
      const next = this.release === null && this.wait <= 0 && !this.busy() && !this.sim.over && this.aim === null ? this.queue.shift() : undefined;
      if (next) this.give(next, true);
      else {
        this.wait--;
        // While aiming, the real rules show the ghost, and letting go stamps.
        const before = c.stats.clones, stamp = this.release;
        this.release = null;
        const ev = this.sim.step([stamp !== null ? { dir: stamp, clone: false, shove: false } : this.aim !== null ? { dir: c.aiming ? this.aim : null, clone: true, shove: false } : NO_INPUT]);
        if (stamp !== null && c.stats.clones > before) { this.orders.push({ dir: stamp, clone: true }); this.wait = 15; }
        this.app.view.onEvents(ev);
        this.app.audio.events(ev, this.sim);
      }
      this.label();
    });
    if (!this.sim.over) return;
    if (!this.ending) {
      if (this.sim.winners.length) {
        const n = this.orders.length, stars = starsFor(n, this.def.par), shown = !!this.replay;
        this.ending = 2.6;
        this.msg.replaceChildren(h('div.word', null, shown ? 'Like that!' : stars === 3 ? 'Perfect!' : 'Solved!', h('small', null, shown ? 'Now you.' : '★'.repeat(stars) + '☆'.repeat(3 - stars) + `  ${n} moves`)));
        if (!shown) {
          settings.stars[this.index] = Math.max(settings.stars[this.index] ?? 0, stars);
          settings.best[this.index] = Math.min(settings.best[this.index] ?? 999, n);
          save();
          for (let i = 0; i < stars; i++) setTimeout(() => this.app.audio.ui('star'), 700 + i * 220);
        }
      } else { this.ending = 0.35; this.msg.replaceChildren(h('div.word.small', null, 'Oops! One step back.')); }
    } else if ((this.ending -= dt) <= 0) {
      if (!this.sim.winners.length) this.reset(this.orders.slice(0, -1));
      else if (this.replay) { this.replay = null; this.reset([]); }
      else if (this.index + 1 < PUZZLES.length) this.app.show(new PuzzleScreen(this.app, this.index + 1, this.pair));
      else this.app.show(puzzleSelect(this.app, this.index));
    }
  }
}

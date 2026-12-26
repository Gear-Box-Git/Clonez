import { deviceName, keyNames, type DeviceId, type Nav } from '../input/devices';
import { PUZZLES, SOLUTIONS } from '../sim/puzzles';
import { Sim } from '../sim/sim';
import { NO_INPUT, type CrewInput, type Dir, type PuzzleDef } from '../sim/types';
import { h } from '../ui/dom';
import type { App, Screen } from './app';
import { pauseButton, pauseMenu, puzzleSelect } from './menus';
import { save, settings } from './settings';

interface Order { dir: Dir; clone: boolean }
const LETTERS = 'RDLU';
const put = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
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
  /** The sim is showing the ghost already, and the button went up: stamp here in the next step. */
  private release: Dir | null = null;
  private replay: Order[] | null = null;
  private moves = h('i.clock.par');
  private left = h('span');
  private msg = h('div.big');
  private hint = h('p.hint');
  private keys = h('p');
  private readonly def: PuzzleDef;

  /** `pair` = [left-right player, up-down player]. The same device twice means one person steers both. */
  constructor(readonly app: App, readonly index: number, readonly pair: [DeviceId, DeviceId]) {
    this.def = PUZZLES[index];
    this.el.append(
      h('div.hud', null, h('div.score', null, h('div.pill.name', { style: '--c:#24242c;--t:#fff' }, h('b', null, `${index + 1}. ${this.def.name}`)), this.moves,
        h('div.pill.name', { style: '--c:#0077b0;--t:#fff' }, this.left)), this.msg),
      h('div.help', null, this.hint, this.keys), pauseButton(() => this.pause()),
    );
    app.devices.letGo();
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
    put(this.moves, `Moves ${this.orders.length}   Target ${this.def.par}`);
    const [a, b] = this.pair, solo = a === b, k = keyNames(a), q = keyNames(b);
    put(this.hint, this.replay ? 'Watch how it goes.' : this.def.hint);
    put(this.keys, this.replay ? 'Press any button to stop.'
      : (solo ? `Move: ${k.move}` : `◀ ▶  ${a === 'kb1' ? 'A D' : k.move} (player 1)     ▲ ▼  ${b === 'kb1' ? 'W S' : q.move} (player 2)`)
        + (this.def.budget ? `     Clone: hold ${solo || k.clone === q.clone ? k.clone : `${k.clone} or ${q.clone}`}, choose a side, let go` : '')
        + `     Take back: ${solo || k.shove === q.shove ? k.shove : `${k.shove} or ${q.shove}`}`);
    this.moves.title = 'Moves so far / fewest possible';
    const n = this.sim.crews[0].budget;
    put(this.left, this.def.budget ? `Clones left: ${n}` : 'No new clones');
  }

  private give(o: Order, live: boolean): void {
    const before = this.sim.crews[0].stats.clones;
    const ev = this.sim.step([{ dir: o.dir, clone: o.clone, shove: false }]);
    if (live) { this.app.view.onEvents(ev); this.app.audio.events(ev, this.sim); }
    if (!o.clone || this.sim.crews[0].stats.clones > before) this.orders.push(o);
    this.wait = o.clone ? 15 : 9;
  }

  nav(n: Nav): void { if (n.kind === 'start') this.pause(); }
  onUnplug(d: DeviceId): void { if (this.pair.includes(d)) this.pause(`${deviceName(d)} is unplugged. Plug it back in and press a button.`); }
  private pause(note = ''): void {
    if (this.app.covered) return;
    this.aim = this.release = null;
    this.app.audio.ui('pause');
    this.app.openOverlay(pauseMenu(this.app, {
      note, restart: () => { this.app.closeOverlay(); this.replay = null; this.reset([]); }, quit: () => this.app.show(puzzleSelect(this.app, this.index)),
      extra: { label: 'Show me how', run: () => { this.app.closeOverlay(); this.show(); } },
    }));
  }
  /** Plays the shortest solution. */
  show(): void {
    this.replay = null;
    this.reset([]);
    this.replay = [...SOLUTIONS[this.index].matchAll(/(c?)([RDLU])/g)].map((m) => ({ clone: !!m[1], dir: LETTERS.indexOf(m[2]) as Dir }));
  }

  /** Once per frame. `play` is false while the board celebrates or somebody falls: then it only remembers what is held. */
  private listen(play: boolean): void {
    const [a, b] = this.pair, solo = a === b, was = this.prev;
    const now = [this.app.devices.read(a), solo ? NO_INPUT : this.app.devices.read(b)];
    this.prev = now;
    if (!play) return;
    const pressed = (k: 'clone' | 'shove') => now.some((n, i) => n[k] && !was[i][k]);
    const mine = now.map((n, i) => (n.dir !== null && (solo || n.dir % 2 === i) ? n.dir : null));
    const pushed = mine.filter((d, i): d is Dir => d !== null && d !== was[i].dir);
    if (this.replay) { if (pressed('clone') || pressed('shove') || pushed.length) { this.app.audio.ui('back'); this.replay = null; this.reset([]); } return; }
    if (pressed('shove')) { if (this.orders.length) { this.app.audio.ui('back'); this.reset(this.orders.slice(0, -1)); } return; }
    // Clone: either player may press, and either may point. Pointing already stamps at once; otherwise hold, point, let go.
    const held = pushed[0] ?? mine.find((d) => d !== null) ?? null;
    if (this.aim === null && pressed('clone')) {
      if (held !== null) this.queue.push({ dir: held, clone: true }); else this.aim = this.sim.crews[0].facing;
      return;
    }
    if (this.aim !== null) {
      if (held !== null) this.aim = held;
      if (now.some((n) => n.clone)) return;
      if (this.sim.crews[0].aiming) this.release = this.aim; else this.queue.push({ dir: this.aim, clone: true });
      this.aim = null;
      return;
    }
    for (const dir of pushed) if (this.queue.length < 3) this.queue.push({ dir, clone: false });
  }

  update(dt: number): void {
    if (this.app.covered) return;
    let first = true;
    this.app.steps(() => {
      if (first) {
        first = false;
        if (this.replay?.length && !this.sim.over && this.wait <= -14 && !this.busy()) this.queue.push(this.replay.shift()!);
        this.listen(!this.sim.over);
      }
      const c = this.sim.crews[0];
      const idle = this.wait <= 0 && !this.busy() && !this.sim.over;
      // Everything asked for before comes first, so a quick hop, hop, clone never loses a hop.
      const next = this.release === null && idle ? this.queue.shift() : undefined;
      if (next) this.give(next, true);
      else {
        this.wait--;
        // While aiming, the real rules show the ghost, and letting go stamps.
        const before = c.stats.clones, stamp = this.release;
        this.release = null;
        const ev = this.sim.step([stamp !== null ? { dir: stamp, clone: false, shove: false } : this.aim !== null && idle ? { dir: c.aiming ? this.aim : null, clone: true, shove: false } : NO_INPUT]);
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

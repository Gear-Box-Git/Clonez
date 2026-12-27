import { Bot, type BotLevel } from '../ai/bot';
import { matchIntensity } from '../audio/audio';
import { CREWS, type Rules } from '../config';
import type { DeviceId, Nav } from '../input/devices';
import { arenaById } from '../sim/arenas';
import { Sim } from '../sim/sim';
import { NO_INPUT, type Crew, type MatchOptions, type SimEvent } from '../sim/types';
import { h } from '../ui/dom';
import type { App, Screen } from './app';
import { Hud } from './hud';
import { pauseButton, pauseMenu, resultsScreen } from './menus';

/** `tag` is set online: the player's name. `away` is somebody on another machine. */
export interface Seat { device: DeviceId | null; look: number; tag?: string; away?: boolean }
export interface MatchSetup { mode: 'classic' | 'last' | 'copycat'; arena: string; seats: Seat[]; level: BotLevel; rules: Partial<Rules> }
export type Stats = Crew['stats'];
export const noStats = (): Stats => ({ hops: 0, bumps: 0, clones: 0, shoves: 0, hits: 0, falls: 0, locks: 0, knockouts: 0, biggest: 0 });
export const simOptions = (m: MatchSetup, seed: number): MatchOptions => ({ mode: m.mode, arena: arenaById(m.arena), looks: m.seats.map((s) => s.look), seed, rules: m.rules });

/** What an online match does differently (src/app/online.ts). */
export interface Live {
  /** Called for every round with fresh rules and before the picture loads. Returns the sim to show. */
  begin(m: MatchScreen, first: boolean): Sim;
  /** Moves the match on. Called once per frame while playing. */
  play(m: MatchScreen): void;
  /** Every frame, whatever is on screen. */
  tick(m: MatchScreen, dt: number): void;
  /** The match has begun elsewhere: no more counting down. */
  hurry(): boolean;
  /** After a round: true when this machine may start the next one. */
  leads: boolean;
  menu(m: MatchScreen): void;
  results(m: MatchScreen, r: Result): void;
  readonly wins: number[]; readonly stats: Stats[];
}
export interface Result { score: number[]; winners: number[]; stats: Stats[]; tags: string[] }

/** One match on screen: countdown, play, celebration, results. Last crew standing plays several rounds. */
export class MatchScreen implements Screen {
  readonly el = h('div.match');
  sim!: Sim;
  hud!: Hud;
  readonly tags: string[];
  private bots: (Bot | null)[] = [];
  private phase: 'intro' | 'play' | 'after' = 'intro';
  private timer = 0;
  private count = 4;
  readonly wins: number[];
  readonly stats: Stats[];
  private card: HTMLElement | null = null;
  private fitted = '';
  get arena(): string { return this.setup.arena; }

  get live(): boolean { return !!this.net; }

  constructor(readonly app: App, readonly setup: MatchSetup, private readonly net: Live | null = null) {
    let p = 0;
    this.tags = setup.seats.map((s) => s.tag ?? (s.device ? `P${++p}` : 'CPU'));
    this.wins = net?.wins ?? setup.seats.map(() => 0);
    this.stats = net?.stats ?? setup.seats.map(noStats);
    this.newRound(!net || !this.wins.some(Boolean));
    app.audio.music(setup.mode === 'classic' ? 'match' : setup.mode, setup.arena);
  }

  newRound(first: boolean): void {
    const { setup, app } = this;
    const seed = Math.floor(Math.random() * 2 ** 31);
    this.sim = this.net?.begin(this, first) ?? new Sim(simOptions(setup, seed));
    if (!this.net) this.bots = setup.seats.map((s, i) => (s.device ? null : new Bot(i, setup.level, seed + i * 77)));
    app.view.load(this.sim);
    this.hud = new Hud(app.view, this.sim, this.tags, setup.mode === 'last' ? this.wins : null, this.sim.rules.lastRounds);
    this.el.replaceChildren(this.hud.el, pauseButton(() => this.pause()));
    this.fitted = '';
    this.phase = 'intro';
    this.count = 4;
    this.timer = first ? 1.9 : 1.1;
    if (!first) this.hud.shout(`Round ${this.wins.reduce((a, b) => a + b, 1)}`, 1);
    if (first) {
      const a = arenaById(setup.arena);
      this.card = h('div.introcard', null, h('h2', null, a.name), h('p', null, a.rule),
        h('p.mode', null, setup.mode === 'last' ? 'Last crew standing: no plates, no new clones. Shove the others off.' : setup.mode === 'copycat' ? 'Copycat: everyone looks the same. Which ones are you?' : `Cover every plate in a pattern. First to ${this.sim.rules.winScore}.`));
      this.el.append(this.card);
    }
  }

  nav(n: Nav): void { if (n.kind === 'start') this.pause(); }
  onUnplug(d: DeviceId): void { if (this.net) { if (this.setup.seats.some((s) => s.device === d)) this.hud.sticker('Controller unplugged'); return; } if (this.setup.seats.some((s) => s.device === d)) this.pause('Controller unplugged. Plug it back in to go on.'); }
  onHidden(): void { if (!this.net) this.pause(); }
  private pause(note = ''): void {
    if (this.app.covered || (this.phase === 'after' && this.setup.mode !== 'last')) return;
    this.app.audio.ui('pause');
    if (this.net) { this.net.menu(this); return; }
    this.app.openOverlay(pauseMenu(this.app, { note, restart: () => this.app.show(new MatchScreen(this.app, this.setup)) }));
  }

  update(dt: number): void {
    const { app, sim } = this;
    this.fit();
    this.net?.tick(this, dt);
    if (app.screen !== this || (app.covered && !this.net)) return;
    if (this.phase === 'intro' && this.net?.hurry()) { this.card?.remove(); this.card = null; this.count = 1; this.timer = 0; }
    if (this.phase === 'intro') {
      app.steps(() => {});
      this.timer -= dt;
      if (this.timer <= 0) {
        this.card?.remove();
        this.card = null;
        this.count--;
        this.timer = 0.62;
        if (this.count > 0) { this.hud.shout(String(this.count), 0.6); app.audio.ui('count'); if (this.setup.mode !== 'copycat') this.hud.tags(sim, this.tags); }
        else { this.hud.shout('Go!', 0.6); app.audio.ui('go'); this.hud.tags(sim, null); this.phase = 'play'; }
      }
    } else if (this.phase === 'play') {
      if (this.net) this.net.play(this);
      else {
      // Once every player is out, the computers finish at double speed.
      const watching = this.setup.mode === 'last' && this.setup.seats.some((s) => s.device) && this.setup.seats.every((s, i) => !s.device || sim.crews[i].out);
      app.steps(() => {
        for (let k = watching ? 2 : 1; k > 0 && !sim.over; k--) {
          const inputs = sim.crews.map((_, i) => { const d = this.setup.seats[i].device; return d ? app.devices.read(d) : this.bots[i]?.think(sim) ?? NO_INPUT; });
          this.tell(sim.step(inputs));
        }
        return !sim.over;
      });
      }
      app.audio.intensity(matchIntensity(sim));
      if (sim.over) this.roundOver();
    } else {
      app.steps(() => {});
      if ((this.timer -= dt) <= 0) {
        if (this.finished()) this.results();
        else if (this.net?.leads ?? true) this.newRound(false);
      }
    }
    this.hud.update(sim, dt);
  }

  /** The board starts right below the score bar, however the window is shaped. */
  private fit(): void {
    const key = `${innerWidth}x${innerHeight}`;
    if (key === this.fitted || !this.el.isConnected) return;
    this.fitted = key;
    this.app.view.setSafeArea(1 - (2 * (this.hud.bottom() + innerHeight * 0.012)) / innerHeight, -0.95);
    if (this.phase === 'intro' && this.count < 4 && this.setup.mode !== 'copycat') this.hud.tags(this.sim, this.tags);
  }

  /** Shows and plays what just happened. */
  tell(ev: SimEvent[]): void {
    this.app.view.onEvents(ev);
    this.app.audio.events(ev, this.sim);
    this.react(ev);
  }
  private react(events: readonly SimEvent[]): void {
    const { sim, hud } = this;
    const buzz = (crew: number, power: number, ms: number) => { const d = this.setup.seats[crew].device; if (d) this.app.devices.rumble(d, power, ms); };
    let waved = false;
    for (const e of events) {
      if (e.type === 'lock') {
        const c = e.cells.reduce((a, p) => ({ x: a.x + p.x / e.cells.length, y: a.y + p.y / e.cells.length }), { x: 0, y: 0 });
        hud.score(c.x, c.y, e.points, e.crew, sim.crews[e.crew].look);
        buzz(e.crew, 0.5, 180);
      } else if (e.type === 'fall') {
        buzz(e.crew, 0.8, 220);
        // Copycat: a rival's colour here would give both crews away.
        if (e.by !== null && !waved && this.setup.mode !== 'copycat') { waved = true; hud.pop(e.x, e.y, 'Bye!', sim.crews[e.by].look); }
      } else if (e.type === 'wipe' && this.setup.mode === 'classic') hud.sticker(`${CREWS[sim.crews[e.crew].look].name} wiped out!`, sim.crews[e.crew].look);
      else if (e.type === 'shoved') { if (this.setup.mode !== 'copycat') buzz(e.crew, 0.5, 90); }
      else if (e.type === 'out' && !sim.over) hud.sticker(`${CREWS[sim.crews[e.crew].look].name} are out!`, sim.crews[e.crew].look);
      else if (e.type === 'overtime') hud.shout('Tie!', 1.6, 'Break the tie to win');
      else if (e.type === 'clock' && (e.seconds === 60 || e.seconds === 30)) hud.sticker(`${e.seconds} seconds left`);
      else if (e.type === 'shake' && this.setup.mode === 'last' && !this.warned) { this.warned = true; hud.sticker('The floor is shrinking!'); }
    }
  }
  private warned = false;

  private roundOver(): void {
    const { sim } = this;
    this.warned = false;
    this.phase = 'after';
    this.timer = 3.6;
    sim.crews.forEach((c, i) => { const a = this.stats[i], b = c.stats; for (const k of Object.keys(a) as (keyof Stats)[]) a[k] = k === 'biggest' ? Math.max(a[k], b[k]) : a[k] + b[k]; });
    for (const w of sim.winners) this.wins[w]++;
    const names = sim.winners.map((w) => CREWS[sim.crews[w].look].name);
    const last = this.setup.mode === 'last';
    if (!names.length) this.hud.shout('Nobody!', 2.6, 'Everyone fell. Play it again.');
    else if (names.length > 1) this.hud.banner('Shared win!', names.join(' and '));
    else this.hud.banner(`${names[0]} win${last && !this.finished() ? ' the round' : ''}!`, '', sim.crews[sim.winners[0]].look);
  }
  private finished(): boolean { return this.setup.mode !== 'last' || Math.max(...this.wins) >= this.sim.rules.lastRounds; }

  private results(): void {
    const last = this.setup.mode === 'last';
    const score = last ? [...this.wins] : this.sim.crews.map((c) => c.score);
    const best = Math.max(...score);
    const r: Result = { score, winners: last ? score.flatMap((s, i) => (s === best ? [i] : [])) : this.sim.winners, stats: this.stats, tags: this.tags };
    if (this.net) this.net.results(this, r); else this.app.show(resultsScreen(this.app, this.setup, r));
  }
}

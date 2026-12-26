import { Bot } from '../ai/bot';
import { deviceName, keyNames, type Nav } from '../input/devices';
import { arenaById } from '../sim/arenas';
import { Sim } from '../sim/sim';
import { NO_INPUT, type PuzzleDef, type SimEvent } from '../sim/types';
import { h } from '../ui/dom';
import type { App, Screen } from './app';
import { Hud } from './hud';
import { pauseMenu, titleScreen } from './menus';
import { save, settings } from './settings';

type Keys = ReturnType<typeof keyNames>;
interface Lesson {
  title: string;
  text: (k: Keys) => string;
  /** Shown after a while without success. */
  nudge: (k: Keys) => string;
  done: string;
  board: string[];
  start: [number, number][];
  rivals?: [number, number][];
  budget?: number;
}

const LESSONS: Lesson[] = [
  {
    title: 'Hop', text: (k) => `Hop with ${k.move === 'Left stick' ? 'the left stick' : k.move === 'Arrow keys' ? 'the arrow keys' : k.move}. Stand on the green plate.`, nudge: () => 'Hold it for a second and it locks.', done: 'Locked!',
    board: ['_...._', '......', '....*.', '_...._'], start: [[1, 1]],
  },
  {
    title: 'Clone', text: (k) => `Point to a side and press ${k.clone}. A copy appears there.`, nudge: (k) => `Or hold ${k.clone}, choose the side, and let go. Fill all three plates.`, done: 'You are the whole crew!',
    board: ['_...._', '.***..', '......', '_...._'], start: [[1, 1]], budget: 2,
  },
  {
    title: 'One stick, every clone', text: () => 'They all hop together. Walk the whole crew onto the plates.', nudge: () => 'The shape stays the same as long as nothing is in the way.', done: 'All together!',
    board: ['_....._', '....**.', '.....*.', '_....._'], start: [[1, 2], [2, 2], [2, 3]],
  },
  {
    title: 'The wall trick', text: () => 'The plates make a V, but your crew is a line. Push right, into the wall.', nudge: () => 'Line the middle clone up with the block, then push right once. The middle one has to stay.', done: 'That is the trick!',
    board: ['_....._', '...*...', '..*#...', '...*...', '_....._'], start: [[1, 1], [1, 2], [1, 3]],
  },
  {
    title: 'Mind the gap', text: () => 'Watch every clone, not just one. Get all of them past the hole.', nudge: () => 'A clone that hops into a hole is gone, and the others freeze in shock. Walk around.', done: 'Nobody fell. This time.',
    board: ['.......', '...__*.', '.....*.', '.......'], start: [[0, 1], [0, 2]],
  },
  {
    title: 'Shove', text: (k) => `Someone is asleep on your plate. Face them and press ${k.shove}.`, nudge: (k) => `One clone shoves one rival. Two in line shove two. Walk up to them, then press ${k.shove}.`, done: 'Rude. Well done!',
    board: ['_....._', '.......', '...**..', '_....._'], start: [[0, 2], [1, 2]], rivals: [[4, 2]],
  },
];

/** Six tiny lessons, then a short match against an easy computer crew. */
export class TutorialScreen implements Screen {
  readonly el = h('div.match');
  readonly roomBelow = true;
  private sim!: Sim;
  private hud: Hud | null = null;
  private bot: Bot | null = null;
  private stuck = 0;
  private ending = 0;
  private title = h('b');
  private text = h('p.hint');
  private msg = h('div.big');
  private device = '';

  constructor(readonly app: App, private step = 0) {
    app.audio.music('puzzle');
    app.audio.intensity(0);
    this.begin();
  }

  private begin(): void {
    this.stuck = 0;
    this.ending = 0;
    this.msg.replaceChildren();
    const l = LESSONS[this.step];
    if (l) {
      const def: PuzzleDef = {
        name: l.title, hint: '', start: l.start, rivals: l.rivals, budget: l.budget ?? 0, par: 0,
        arena: { id: 'puzzle', name: l.title, rule: '', background: ['#2438b5', '#6a35d8', '#19b4ea', '#2438b5', '#ff5a36', '#ec1484'][this.step], map: l.board, starters: [] },
      };
      this.sim = new Sim({ mode: 'puzzle', arena: def.arena, looks: l.rivals ? [0, 3] : [0], seed: 1, puzzle: def });
      this.hud = null;
      this.title.textContent = `${this.step + 1} of ${LESSONS.length}   ${l.title}`;
      this.el.replaceChildren(h('div.hud', null, h('div.score', null, h('div.pill.name', { style: '--c:#24242c;--t:#fff' }, this.title)), this.msg), h('div.help', null, this.text));
    } else {
      this.sim = new Sim({ mode: 'classic', arena: arenaById('print'), looks: [0, 1], seed: 5, rules: { winScore: 9, matchTime: 180 } });
      this.bot = new Bot(1, 'easy', 11);
      this.hud = new Hud(this.app.view, this.sim, ['You', 'CPU'], null, 0);
      this.el.replaceChildren(this.hud.el, h('div.help', null, this.text));
      this.app.audio.music('match', 'print');
    }
    this.app.view.load(this.sim);
    if (this.hud) this.hud.shout('A real match!', 1.8, 'First to 9 points');
    this.device = '';
  }

  private label(): void {
    const d = this.app.devices.last, key = d + (this.stuck > 14) + this.step;
    if (key === this.device) return;
    this.device = key;
    const k = keyNames(d), l = LESSONS[this.step];
    this.text.textContent = l ? (this.stuck > 14 ? l.nudge(k) : l.text(k)) : `Clone: ${k.clone}     Shove: ${k.shove}     Two patterns are always lit. Take either one.`;
    this.text.title = deviceName(d);
  }

  nav(n: Nav): void {
    if (n.kind !== 'start') return;
    this.app.openOverlay(pauseMenu(this.app, {
      note: '', restart: () => { this.app.closeOverlay(); this.begin(); },
      extra: { label: 'Skip this lesson', run: () => { this.app.closeOverlay(); this.next(); } },
    }));
  }
  private next(): void { if (this.step < LESSONS.length) { this.step++; this.begin(); } else this.finish(); }
  private finish(): void { settings.learned = true; save(); this.app.show(titleScreen(this.app)); }

  update(dt: number): void {
    if (this.app.covered) return;
    this.stuck += dt;
    this.label();
    this.app.steps(() => {
      const mine = this.sim.over ? NO_INPUT : this.app.devices.readAny();
      const ev: SimEvent[] = this.sim.step([mine, this.bot && this.hud ? this.bot.think(this.sim) : NO_INPUT]);
      this.app.view.onEvents(ev);
      this.app.audio.events(ev, this.sim);
      if (this.hud) for (const e of ev) if (e.type === 'lock') this.hud.sticker(`Locked! +${e.points}`);
    });
    this.hud?.update(this.sim, dt);
    if (!this.sim.over) return;
    if (!this.ending) {
      const won = this.sim.winners.includes(0);
      if (this.hud) { this.ending = 3.2; this.hud.shout(won ? 'You are ready!' : 'So close!', 3.2, won ? 'Now find some friends.' : 'You know the moves now. Go and find some friends.'); }
      else if (won) { this.ending = 1.9; this.msg.replaceChildren(h('div.word.small', null, LESSONS[this.step].done)); }
      else { this.ending = 1; this.msg.replaceChildren(h('div.word.small', null, 'Oops! Try again.')); }
    } else if ((this.ending -= dt) <= 0) {
      if (this.hud) this.finish();
      else if (this.sim.winners.includes(0)) this.next();
      else this.begin();
    }
  }
}

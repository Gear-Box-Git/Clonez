import { CREWS } from '../config';
import type { GameView } from '../render/view';
import type { Sim } from '../sim/sim';
import { h } from '../ui/dom';

/** The score bar from the concept picture: crews either side of the clock. */
export class Hud {
  readonly el: HTMLElement;
  private pills: { el: HTMLElement; n: HTMLElement; bar: HTMLElement; pips: HTMLElement; dots: number; shown: string; wait: number }[] = [];
  private clock = h('i.clock');
  private pops = h('div.pops');
  private big = h('div.big');
  private note = h('div.note');
  private row = h('div.score');
  private bigTimer = 0;

  constructor(private view: GameView, sim: Sim, tags: string[], private wins: number[] | null, private roundsToWin: number) {
    const row = this.row;
    this.el = h('div.hud' + (sim.options.mode === 'last' ? '.last' : ''));
    sim.crews.forEach((c, i) => {
      const k = CREWS[c.look];
      const n = h('b'), bar = h('span.fill'), pips = h('span.pips');
      const el = h('div.pill', { style: `--c:${k.ui};--t:${k.text};--p:${k.pad}` },
        h('img', { src: view.portrait(c.look, 128, { armUp: 0.2, mouth: 0.1 }, 0.25), alt: '' }),
        n, h('span.side', null, h('span.who', null, tags[i]), pips), sim.options.mode !== 'last' && h('span.bar', { title: 'Next clone' }, bar));
      this.pills.push({ el, n, bar, pips, dots: -1, shown: '', wait: 0 });
      if (i === Math.ceil(sim.crews.length / 2)) row.append(this.clock);
      row.append(el);
    });
    this.el.append(row, this.pops, this.big, this.note);
    this.update(sim, 0);
  }

  update(sim: Sim, dt: number): void {
    const last = sim.options.mode === 'last';
    sim.crews.forEach((c, i) => {
      const p = this.pills[i];
      const value = String(last ? c.clones.length : c.score);
      // New points count once they have flown up to the bar.
      if (p.wait > 0) p.wait -= dt;
      else if (value !== p.shown) {
        const up = p.shown !== '' && +value > +p.shown;
        p.n.textContent = value;
        p.shown = value;
        p.el.classList.remove('pop', 'dip');
        void p.el.offsetWidth;
        p.el.classList.add(up ? 'pop' : 'dip');
      }
      p.el.classList.toggle('out', c.out);
      p.el.classList.toggle('won', sim.over && sim.winners.includes(i));
      if (last) { const w = this.wins?.[i] ?? 0; const t = '★'.repeat(w) + '☆'.repeat(Math.max(0, this.roundsToWin - w)); if (p.pips.textContent !== t) p.pips.textContent = t; }
      else {
        if (p.dots !== c.clones.length) { p.dots = c.clones.length; p.pips.replaceChildren(...Array.from({ length: sim.rules.maxClones }, (_, k) => h(k < p.dots ? 'i.dot.on' : 'i.dot'))); }
        const full = c.clones.length >= sim.rules.maxClones;
        p.bar.style.width = full ? '100%' : `${Math.round(c.charge * 100)}%`;
        p.bar.classList.toggle('ready', c.ready && !full);
        p.el.classList.toggle('near', !sim.over && c.score >= sim.rules.winScore - 5);
      }
    });
    const s = last ? Math.floor(sim.time) : Math.ceil(sim.clock);
    const text = sim.overtime ? 'Next lock wins' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (this.clock.textContent !== text) this.clock.textContent = text;
    this.clock.classList.toggle('late', !last && !sim.overtime && s <= 30);
    this.clock.classList.toggle('extra', sim.overtime);
    if (this.bigTimer > 0 && (this.bigTimer -= dt) <= 0) this.big.replaceChildren();
  }

  /** Huge word in the middle. */
  shout(text: string, seconds = 0.9, small = ''): void {
    this.big.replaceChildren(h('div.word', null, text, small && h('small', null, small)));
    this.bigTimer = seconds;
  }
  /** Who won: low on the screen, so the winners can be seen dancing above it. */
  banner(text: string, small = '', look?: number): void {
    const k = look === undefined ? null : CREWS[look];
    this.note.replaceChildren();
    this.big.replaceChildren(h('div.banner' + (text.length > 16 ? '.long' : ''), { style: k ? `background:${k.ui};color:${k.text}` : '' }, text, small && h('small', null, small)));
    this.bigTimer = 9;
  }
  /** A short note in the free corner beside the back row. */
  sticker(text: string, look?: number): void {
    const k = look === undefined ? null : CREWS[look];
    this.note.replaceChildren(h('div.sticker', { style: k ? `background:${k.ui};color:${k.text}` : '' }, text));
  }
  /** Where the score bar ends, in pixels from the top. */
  bottom(): number { return Math.max(...[...this.row.children].map((e) => (e as HTMLElement).offsetTop + (e as HTMLElement).offsetHeight)) + this.row.offsetTop; }
  /** Points pop out of the plates and fly up to the crew's score. */
  score(x: number, y: number, points: number, crew: number, look: number): void {
    const p = this.view.toScreen(x, y, 1.6), k = CREWS[look], pill = this.pills[crew], to = pill.el.getBoundingClientRect();
    const el = h('div.plus.fly', { style: `left:${p.x}px;top:${p.y}px;background:${k.ui};color:${k.text};--x:${to.left + to.width * 0.6 - p.x}px;--y:${to.top + to.height / 2 - p.y}px` }, `+${points}`);
    el.addEventListener('animationend', () => el.remove());
    this.pops.append(el);
    pill.wait = 0.8;
  }
  pop(x: number, y: number, text: string, look: number): void {
    const p = this.view.toScreen(x, y, 1.9), k = CREWS[look], edge = innerWidth * 0.045;
    p.x = Math.min(innerWidth - edge, Math.max(edge, p.x));
    p.y = Math.max(this.bottom() + innerHeight * 0.06, p.y);
    const el = h('div.plus.small', { style: `left:${p.x}px;top:${p.y}px;background:${k.ui};color:${k.text}` }, text);
    el.addEventListener('animationend', () => el.remove());
    this.pops.append(el);
  }
  /** Name tags over the crews during the countdown. */
  tags(sim: Sim, tags: string[] | null): void {
    this.pops.querySelectorAll('.tag').forEach((e) => e.remove());
    if (!tags) return;
    sim.crews.forEach((c, i) => {
      const b = c.clones[0];
      if (!b) return;
      const over = this.view.toScreen(b.x, b.y, 1.75), under = this.view.toScreen(b.x, b.y + 0.55, 0), k = CREWS[c.look];
      // In the back row a tag would land on the score bar, so it goes under the feet instead.
      const low = over.y < this.bottom() + innerHeight * 0.06, p = low ? under : over;
      this.pops.append(h('div.tag' + (low ? '.low' : ''), { style: `left:${p.x}px;top:${p.y}px;background:${k.ui};color:${k.text}` }, tags[i]));
    });
  }
}

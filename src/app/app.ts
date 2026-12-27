import { Bot } from '../ai/bot';
import { GameAudio } from '../audio/audio';
import { Devices, type DeviceId, type Nav } from '../input/devices';
import { GameView } from '../render/view';
import { ARENAS, arenaById } from '../sim/arenas';
import { Sim } from '../sim/sim';
import { h } from '../ui/dom';
import { settings } from './settings';

export const STEP = 1 / 60;

export interface Screen {
  el: HTMLElement;
  nav?(n: Nav): void;
  /** Every frame. `dt` in seconds. */
  update?(dt: number): void;
  leave?(): void;
  /** Computer crews play in the background. */
  backdrop?: boolean;
  /** Keep the bottom of the picture free for a line of help. */
  roomBelow?: boolean;
  onUnplug?(d: DeviceId): void;
  onHidden?(): void;
  /** Goes on under menus and in the background, because others are playing too. */
  live?: boolean;
  /** Where this screen plays. Menus that follow keep the same arena behind them. */
  arena?: string;
}

/** The running game: one picture, one set of speakers, and whichever screen is on top. */
export class App {
  readonly view: GameView;
  readonly audio = new GameAudio();
  readonly devices = new Devices();
  readonly ui: HTMLElement;
  screen: Screen | null = null;
  private overlays: Screen[] = [];
  private back: { sim: Sim; bots: Bot[]; arena: string } | null = null;
  private acc = 0;
  private last = 0;
  /** Play-tests drive the clock by hand. */
  manual = false;

  constructor(canvas: HTMLCanvasElement) {
    this.view = new GameView(canvas, { quality: settings.quality, reducedMotion: settings.calm });
    this.ui = h('div.ui');
    document.body.append(this.ui);
    this.applySettings();
    this.devices.onAny = () => this.audio.unlock();
    this.devices.onUnplug = (d) => (this.overlays.at(-1) ?? this.screen)?.onUnplug?.(d);
    addEventListener('pointerdown', () => this.audio.unlock());
    addEventListener('resize', () => this.view.resize());
    // Keys stop arriving when another window is in front, so the match waits too.
    addEventListener('blur', () => this.screen?.onHidden?.());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.screen?.onHidden?.(); });
    let idle = 0;
    addEventListener('pointermove', () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = window.setTimeout(() => document.body.classList.add('idle'), 2500); });
  }

  applySettings(): void {
    this.audio.setVolume({ music: (settings.music / 10) ** 1.5, sfx: (settings.sfx / 10) ** 1.5 });
    this.view.setReducedMotion(settings.calm);
  }

  show(s: Screen): void {
    while (this.overlays.length) this.closeOverlay();
    const from = this.screen?.arena;
    this.screen?.leave?.();
    this.screen?.el.remove();
    this.screen = s;
    this.view.setSafeArea(s.backdrop ? 0.79 : 0.71, s.roomBelow ? -0.68 : -0.95);
    this.ui.append(s.el);
    this.devices.takeNav();
    if (s.backdrop && !this.back) this.setBackdrop(from ?? ARENAS[Math.floor(Math.random() * ARENAS.length)].id);
    if (!s.backdrop) this.back = null;
  }
  openOverlay(s: Screen): void { this.overlays.push(s); this.ui.append(s.el); this.devices.takeNav(); }
  closeOverlay(): void { const s = this.overlays.pop(); s?.leave?.(); s?.el.remove(); this.devices.takeNav(); }
  get covered(): boolean { return this.overlays.length > 0; }

  /** Shows computer crews playing in this arena behind the menus. */
  setBackdrop(arena: string, mode: 'classic' | 'last' | 'copycat' = 'classic'): void {
    const seed = Math.floor(Math.random() * 1e9);
    const sim = new Sim({ mode, arena: arenaById(arena), looks: [0, 1, 2, 3], seed });
    this.back = { sim, bots: [0, 1, 2, 3].map((i) => new Bot(i, 'normal', seed + i)), arena };
    this.view.load(sim);
  }

  start(): void {
    const loop = (t: number) => {
      requestAnimationFrame(loop);
      if (this.manual) return;
      const dt = Math.min(0.1, (t - this.last) / 1000);
      this.last = t;
      this.frame(dt, t / 1000);
      this.view.render(Math.min(1, this.acc / STEP), dt);
    };
    requestAnimationFrame(loop);
    // Browsers stop drawing a window nobody can see. An online match has to go on all the same, so a worker keeps time for it.
    try {
      const worker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 16)'], { type: 'text/javascript' })));
      worker.onmessage = () => {
        if (!document.hidden || !this.screen?.live || this.manual) return;
        const t = performance.now(), dt = Math.min(0.1, (t - this.last) / 1000);
        this.last = t;
        this.frame(dt, t / 1000);
      };
    } catch { /* then it waits until the window is back */ }
  }

  frame(dt: number, now: number): void {
    this.devices.poll(now);
    for (const n of this.devices.takeNav()) (this.overlays.at(-1) ?? this.screen)?.nav?.(n);
    this.acc = Math.min(this.acc + dt, 0.12);
    if (this.back) {
      while (this.acc >= STEP) {
        this.acc -= STEP;
        const { sim, bots, arena } = this.back;
        this.view.onEvents(sim.step(bots.map((b) => b.think(sim))));
        if (sim.over) this.setBackdrop(arena, sim.options.mode as any);
      }
    }
    this.screen?.update?.(dt);
    if (this.covered && !this.back && !this.screen?.live) this.acc = 0;
    this.overlays.at(-1)?.update?.(dt);
    this.devices.consumed();
  }
  /** Runs fn once for every game step that is due. fn returns false to stop early. */
  steps(fn: () => boolean | void): void {
    while (this.acc >= STEP) { this.acc -= STEP; if (fn() === false) break; }
  }
}

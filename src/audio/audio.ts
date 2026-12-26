/**
 * All sound in the game. Everything is synthesised; there are no audio files.
 *
 *   const audio = new GameAudio();
 *   on any key, click or button:  audio.unlock();
 *   each sim step:                audio.events(sim.step(inputs), sim);
 *   each frame of a match:        audio.intensity(matchIntensity(sim));
 */
import type { Sim } from '../sim/sim';
import type { SimEvent } from '../sim/types';
import { Player, songFor } from './music';
import { Sfx } from './sfx';
import { Synth } from './synth';

export type Track = 'menu' | 'match' | 'last' | 'copycat' | 'puzzle' | 'results';
export type UiSound = 'move' | 'ok' | 'back' | 'join' | 'leave' | 'start' | 'count' | 'go' | 'star' | 'pause';

/** For the tools: render into an offline context, with a clock of their own. */
export interface Offline { ctx: BaseAudioContext; now: () => number; rand?: () => number }

const LOOKAHEAD = 0.22;
const clamp = (v: number) => (v > 0 ? Math.min(1, v) : 0);

/** How frantic the match is right now: the last 30 seconds, overtime, or someone close to winning. */
export function matchIntensity(sim: Sim): number {
  if (sim.options.mode === 'puzzle') return 0;
  if (sim.options.mode === 'last') {
    const alive = sim.crews.filter((c) => !c.out);
    return clamp(Math.max((sim.time - sim.rules.shrinkStart + 5) / 40, alive.length === 2 && sim.crews.length > 2 ? 0.6 : 0));
  }
  if (sim.overtime) return 1;
  const near = Math.max(...sim.crews.map((c) => c.score)) / sim.rules.winScore;
  return clamp(Math.max(sim.clock < 30 ? 0.6 + 0.4 * (1 - sim.clock / 30) : 0, near >= 0.7 ? 0.35 + (near - 0.7) * 2 : 0));
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private synth: Synth | null = null;
  private sfx: Sfx | null = null;
  private players: Player[] = [];
  private current: Player | null = null;
  private wanted: string | null = null;
  private hot = 0;
  private ducked = false;
  private readonly volume = { music: 1, sfx: 1 };
  private dead = false;
  private resumedAt = -Infinity;

  constructor(private readonly offline?: Offline) {
    if (!offline) return;
    this.build(offline.ctx, offline.now);
    if (offline.rand) this.synth!.rand = offline.rand;
  }

  unlock(): void {
    if (this.dead || this.offline) return;
    this.guard(() => {
      if (!this.ctx) {
        const g = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
        const Ctx = g.AudioContext ?? g.webkitAudioContext;
        if (!Ctx) { this.dead = true; return; }
        this.ctx = new Ctx({ latencyHint: 'interactive' });
        this.build(this.ctx, () => this.ctx!.currentTime);
        document.addEventListener('visibilitychange', () => this.visibility());
        setInterval(() => this.guard(() => this.pump()), 40);
      }
      this.wake();
    });
  }

  setVolume(v: { music?: number; sfx?: number }): void {
    if (v.music !== undefined) this.volume.music = clamp(v.music);
    if (v.sfx !== undefined) this.volume.sfx = clamp(v.sfx);
    this.guard(() => this.applyVolume());
  }

  music(track: Track | null, arena?: string): void {
    this.wanted = track && songFor(track, arena);
    this.guard(() => this.applyMusic());
  }

  intensity(v: number): void {
    this.hot = clamp(v);
    if (this.current) this.current.intensity = this.hot;
  }

  duck(on: boolean): void {
    if (this.ducked === on) return;
    this.ducked = on;
    this.guard(() => { this.synth?.setPaused(on); if (on) this.sfx?.stopHolds(); });
  }

  events(events: readonly SimEvent[], sim: Sim): void {
    if (this.audible) this.guard(() => this.sfx!.batch(events, sim));
  }

  ui(s: UiSound): void {
    if (this.audible) this.guard(() => this.sfx!.ui(s));
  }

  /** Schedule music up to this time. The timer does this in the game; the tools call it themselves. */
  pump(until?: number): void {
    if (!this.synth || (until === undefined && this.ctx?.state !== 'running')) return;
    const to = until ?? this.synth.now() + LOOKAHEAD;
    for (const p of this.players) p.run(to);
    this.players = this.players.filter((p) => !p.done);
  }

  // ---- Inside --------------------------------------------------------------------
  /** Sound is a treat, never a reason for the game to stop. */
  private guard(f: () => void): void {
    if (this.offline) { f(); return; }
    try { f(); } catch (e) { console.warn('audio', e); }
  }

  /** While suspended the clock stands still, so effects would pile up and burst out together. Skip them, except on the very press that unlocks. */
  private get audible(): boolean {
    if (!this.sfx) return false;
    return !!this.offline || this.ctx!.state === 'running' || performance.now() - this.resumedAt < 250;
  }

  private build(ctx: BaseAudioContext, now: () => number): void {
    this.synth = new Synth(ctx, now);
    this.sfx = new Sfx(this.synth);
    this.applyVolume();
    if (this.ducked) this.synth.setPaused(true);
    this.applyMusic();
  }

  private wake(): void {
    const c = this.ctx!;
    // Safari also has 'interrupted', after a phone call for one.
    if (c.state === 'running' || c.state === 'closed' || document.hidden) return;
    this.resumedAt = performance.now();
    c.resume().catch(() => {});
  }

  private visibility(): void {
    this.guard(() => {
      if (document.hidden) { this.sfx?.stopHolds(); void this.ctx?.suspend().catch(() => {}); } else this.wake();
    });
  }

  private applyVolume(): void {
    if (!this.synth) return;
    const t = this.synth.now();
    this.synth.music.gain.setTargetAtTime(this.volume.music ** 1.5, t, 0.03);
    this.synth.sfx.gain.setTargetAtTime(this.volume.sfx ** 1.5, t, 0.03);
  }

  private applyMusic(): void {
    if (!this.synth || (this.current?.id ?? null) === this.wanted) return;
    const had = !!this.current;
    this.current?.stop(0.7);
    this.current = null;
    if (!this.wanted) return;
    const p = new Player(this.synth, this.wanted, this.synth.now() + (had ? 0.25 : 0.05), had ? 0.4 : 0);
    p.intensity = this.hot;
    this.players.push(p);
    this.current = p;
    this.sfx!.root = p.song.root;
    this.sfx!.minor = p.song.scale === 'minor';
  }
}

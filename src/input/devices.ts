import type { CrewInput, Dir } from '../sim/types';

export type DeviceId = 'kb1' | 'kb2' | 'pad0' | 'pad1' | 'pad2' | 'pad3';
export type NavKind = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'start';
export interface Nav { kind: NavKind; device: DeviceId }

/** Two people can share one keyboard. Keys go by position, so other keyboard layouts work too. No Shift (Windows pops up Sticky Keys) and no Ctrl (Ctrl+W closes the tab). */
const LAYOUTS: Record<'kb1' | 'kb2', { dirs: string[]; clone: string[]; shove: string[] }> = {
  kb1: { dirs: ['KeyD', 'KeyS', 'KeyA', 'KeyW'], clone: ['KeyF', 'Space'], shove: ['KeyG', 'KeyE'] },
  kb2: { dirs: ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'], clone: ['Period', 'Numpad1'], shove: ['Slash', 'Numpad2', 'NumpadDecimal'] },
};
const NAV_DIRS: NavKind[] = ['right', 'down', 'left', 'up'];

export const deviceName = (d: DeviceId): string => (d === 'kb1' ? 'Keyboard left' : d === 'kb2' ? 'Keyboard right' : `Controller ${+d[3] + 1}`);

/** Short key names for on-screen help. */
export function keyNames(d: DeviceId): { move: string; clone: string; shove: string; ok: string } {
  if (d === 'kb1') return { move: 'W A S D', clone: 'F', shove: 'G', ok: 'F' };
  if (d === 'kb2') return { move: 'Arrow keys', clone: '.', shove: '/', ok: '.' };
  const id = pads()[+d[3]]?.id ?? '';
  if (/sony|playstation|dualshock|dualsense|054c/i.test(id)) return { move: 'Left stick', clone: '✕', shove: '□', ok: '✕' };
  // Nintendo prints the letters the other way round. The buttons in the same places do the same things.
  if (/nintendo|switch|joy-con|057e/i.test(id)) return { move: 'Left stick', clone: 'B', shove: 'Y', ok: 'B' };
  return { move: 'Left stick', clone: 'A', shove: 'X', ok: 'A' };
}

function pads(): (Gamepad | null)[] {
  try { return navigator.getGamepads ? [...navigator.getGamepads()] : []; } catch { return []; }
}

type Action = 'dir' | 'clone' | 'shove';
interface PadState {
  dir: Dir | null; clone: boolean; shove: boolean; ok: boolean; back: boolean; start: boolean; repeat: number;
  /** The stick has been near its middle once. Pedals and broken sticks that rest at one end never steer. */
  centred: boolean;
  /** Two sides of the cross were down together; when one lets go, the other has to stay down until `rollAt`. */
  rolling: boolean; rollAt: number;
  /** When and where the stick let go last: a spring that swings past the middle is not a push. */
  let: { dir: Dir; at: number } | null;
}
/** What the game has been told about one device, so every press is reported exactly once. */
interface Told {
  /** Presses no game step has seen yet, oldest first. */
  fresh: { what: Action; dir: Dir | null; frame: number; order: number }[];
  dir: Dir | null; clone: boolean; shove: boolean;
  /** Age of the direction key reported last, and until when an older one has to wait. */
  order: number; waitUntil: number;
}
/** Quick typing overlaps: D down, W down, W up, D up is two taps. The older key only counts again when it stays down this long. */
const OVERLAP = 0.15;
const IDS: DeviceId[] = ['kb1', 'kb2', 'pad0', 'pad1', 'pad2', 'pad3'];

/** Reads every controller and both halves of the keyboard. */
export class Devices {
  private held = new Map<string, number>();
  private order = 0;
  private pad: (PadState | null)[] = [null, null, null, null];
  private told = Object.fromEntries(IDS.map((d) => [d, { fresh: [], dir: null, clone: false, shove: false, order: -1, waitUntil: 0 }])) as unknown as Record<DeviceId, Told>;
  /** Held keys ('KeyF') and controller actions ('pad0clone') that belong to the screen before this one. */
  private stale = new Set<string>();
  private navQueue: Nav[] = [];
  private now = 0;
  private frame = 0;
  /** The device somebody used last. On-screen help shows its keys. */
  last: DeviceId = 'kb1';
  onAny: () => void = () => {};
  onUnplug: (d: DeviceId) => void = () => {};

  constructor() {
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return; // the letters are for the text field
      const dev = this.deviceOf(e.code);
      if (/^(Arrow|Space|Slash|Period|Tab|Enter|Numpad|Quote)/.test(e.code) || (dev && e.ctrlKey)) e.preventDefault();
      this.onAny();
      // With Command down a Mac never reports the key going up again, so it would stick.
      if (e.metaKey) return;
      if (dev) this.last = dev;
      if (!e.repeat) {
        this.held.set(e.code, ++this.order);
        this.stale.delete(e.code);
        if (dev) {
          const l = LAYOUTS[dev], i = l.dirs.indexOf(e.code);
          this.told[dev].fresh.push({ what: i >= 0 ? 'dir' : l.clone.includes(e.code) ? 'clone' : 'shove', dir: i >= 0 ? (i as Dir) : null, frame: this.frame, order: this.order });
        }
      }
      const nav = this.navOf(e.code);
      if (nav && !(e.repeat && ['ok', 'back', 'start'].includes(nav))) this.navQueue.push({ kind: nav, device: dev ?? this.keyboard() });
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Space') e.preventDefault(); // Firefox would also click the button the mouse used last
      this.held.delete(e.code);
      this.stale.delete(e.code);
    });
    addEventListener('blur', () => { this.held.clear(); this.stale.clear(); for (const d of ['kb1', 'kb2'] as const) this.told[d].fresh = []; });
    addEventListener('gamepaddisconnected', (e) => this.drop(e.gamepad.index));
  }

  private drop(i: number): void {
    if (!this.pad[i]) return;
    const d = `pad${i}` as DeviceId;
    this.pad[i] = null;
    this.told[d].fresh = [];
    for (const w of ['dir', 'clone', 'shove']) this.stale.delete(d + w);
    this.onUnplug(d);
  }

  /**
   * Call when a screen opens or closes: what is held right now was meant for the old screen. Buttons count again once they are let go.
   * So does the stick of whoever pressed last. Everybody else may keep pushing.
   */
  letGo(): void {
    for (const k of this.held.keys()) { const d = this.deviceOf(k); if (d && (d === this.last || !LAYOUTS[d].dirs.includes(k))) this.stale.add(k); }
    this.pad.forEach((p, i) => {
      if (!p) return;
      const d = `pad${i}` as DeviceId;
      if (p.clone) this.stale.add(d + 'clone');
      if (p.shove) this.stale.add(d + 'shove');
      if (p.dir !== null && d === this.last) this.stale.add(d + 'dir');
    });
    for (const d of IDS) Object.assign(this.told[d], { fresh: [], dir: null, clone: false, shove: false });
  }

  private keyboard(): DeviceId { return this.last.startsWith('kb') ? this.last : 'kb1'; }
  private deviceOf(code: string): 'kb1' | 'kb2' | null {
    for (const id of ['kb1', 'kb2'] as const) { const l = LAYOUTS[id]; if (l.dirs.includes(code) || l.clone.includes(code) || l.shove.includes(code)) return id; }
    return null;
  }
  private navOf(code: string): NavKind | null {
    for (const l of [LAYOUTS.kb1, LAYOUTS.kb2]) {
      const i = l.dirs.indexOf(code);
      if (i >= 0) return NAV_DIRS[i];
      if (l.clone.includes(code)) return 'ok';
      if (l.shove.includes(code)) return 'back';
    }
    return code === 'Enter' || code === 'NumpadEnter' ? 'ok' : code === 'Escape' || code === 'KeyP' ? 'start' : code === 'Backspace' ? 'back' : null;
  }

  /** Call once per frame, before reading. */
  poll(now: number): void {
    this.now = now;
    const list = pads();
    for (let i = 0; i < 4; i++) {
      const g = list[i];
      if (!g || !g.connected) { this.drop(i); continue; }
      const device = `pad${i}` as DeviceId, was = this.pad[i], told = this.told[device];
      const b = (n: number) => !!g.buttons[n]?.pressed;
      const s: PadState = {
        dir: null, clone: b(0) || b(5) || b(7), shove: b(2) || b(1) || b(4) || b(6), ok: b(0), back: b(1), start: b(9) || b(8), repeat: was?.repeat ?? 0,
        centred: was?.centred ?? false, rolling: was?.rolling ?? false, rollAt: was?.rollAt ?? 0, let: was?.let ?? null,
      };
      s.dir = this.steer(g, s, was?.dir ?? null);
      this.pad[i] = s;
      const push = (kind: NavKind) => { this.navQueue.push({ kind, device }); this.last = device; this.onAny(); };
      if (s.dir !== null && s.dir !== was?.dir) { push(NAV_DIRS[s.dir]); s.repeat = now + 0.4; told.fresh.push({ what: 'dir', dir: s.dir, frame: this.frame, order: this.order }); }
      else if (s.dir !== null && now > s.repeat) { push(NAV_DIRS[s.dir]); s.repeat = now + 0.13; }
      if (s.ok && !was?.ok) push('ok');
      if (s.back && !was?.back) push('back');
      if (s.start && !was?.start) push('start');
      for (const what of ['clone', 'shove'] as const) {
        if (!s[what]) this.stale.delete(device + what);
        else if (!was?.[what]) { told.fresh.push({ what, dir: null, frame: this.frame, order: this.order }); this.last = device; this.onAny(); }
      }
      if (s.dir !== was?.dir) this.stale.delete(device + 'dir');
    }
  }

  /** Sides of the cross that are down. */
  private cross(g: Gamepad): Dir[] {
    if (g.mapping === 'standard' || g.buttons.length > 15) return ([0, 1, 2, 3] as Dir[]).filter((d) => g.buttons[[15, 13, 14, 12][d]]?.pressed);
    if (g.axes.length < 10) return [];
    // Older pads report the cross as one axis with eight steps, clockwise from up. Anything between the steps means "not touched".
    const k = (g.axes[9] + 1) * 3.5, n = Math.round(k);
    return Math.abs(k - n) > 0.1 || n < 0 || n > 7 ? [] : ([[3], [3, 0], [0], [0, 1], [1], [1, 2], [2], [2, 3]] as Dir[][])[n];
  }

  private steer(g: Gamepad, s: PadState, was: Dir | null): Dir | null {
    const down = this.cross(g);
    if (down.length) {
      // A thumb that rolls onto a corner keeps going the way it went.
      if (was !== null && down.includes(was)) { s.rolling = down.length > 1; return was; }
      if (s.rolling) { s.rolling = false; s.rollAt = this.now + 0.035; }
      return this.now < s.rollAt ? null : down[0];
    }
    s.rolling = false;
    const x = g.axes[0] ?? 0, y = g.axes[1] ?? 0, r = Math.hypot(x, y);
    if (r < 0.35) s.centred = true;
    if (!s.centred) return null;
    // Let go later than it grabs, and stick to the current axis, so a wobbly thumb never sends a stray hop.
    if (r < (was === null ? 0.5 : 0.35)) { if (was !== null) s.let = { dir: was, at: this.now }; return null; }
    const bias = was === null ? 1 : was % 2 === 0 ? 1.35 : 1 / 1.35;
    const dir: Dir = Math.abs(x) * bias > Math.abs(y) ? (x > 0 ? 0 : 2) : y > 0 ? 1 : 3;
    if (was === null && r < 0.8 && s.let && this.now - s.let.at < 0.08 && dir === (s.let.dir + 2) % 4) return null;
    return dir;
  }

  /** What one player is holding, for one game step. Each press shows up in exactly one step or more, in the order it was made. */
  read(d: DeviceId): CrewInput {
    const t = this.told[d];
    const isDown = (what: 'clone' | 'shove') => {
      if (d.startsWith('pad')) return !!this.pad[+d[3]]?.[what] && !this.stale.has(d + what);
      return LAYOUTS[d as 'kb1' | 'kb2'][what].some((k) => this.held.has(k) && !this.stale.has(k));
    };
    for (const what of ['clone', 'shove'] as const) {
      const i = t.fresh.findIndex((f) => f.what === what);
      if (i < 0) t[what] = isDown(what);
      else if (t[what]) t[what] = false; // pressed again before anyone saw it go up: show the gap first
      else { t[what] = true; t.fresh.splice(i, 1); }
    }
    const i = t.fresh.findIndex((f) => f.what === 'dir');
    if (i >= 0) {
      const f = t.fresh[i];
      if (t.dir === f.dir) t.dir = null;
      else { t.dir = f.dir; t.fresh.splice(i, 1); t.order = d.startsWith('pad') ? 0 : f.order; }
      return { dir: t.dir, clone: t.clone, shove: t.shove };
    }
    const n = this.newest(d);
    if (n.order < t.order && n.dir !== null) t.waitUntil = this.now + OVERLAP;
    t.order = n.order;
    t.dir = this.now < t.waitUntil ? null : n.dir;
    return { dir: t.dir, clone: t.clone, shove: t.shove };
  }
  /** The direction held now. The newest key wins while several are down. */
  private newest(d: DeviceId): { dir: Dir | null; order: number } {
    if (d.startsWith('pad')) { const p = this.pad[+d[3]]; return { dir: p && !this.stale.has(d + 'dir') ? p.dir : null, order: 0 }; }
    let dir: Dir | null = null, order = -1;
    LAYOUTS[d as 'kb1' | 'kb2'].dirs.forEach((k, i) => { const o = this.held.get(k); if (o !== undefined && o > order && !this.stale.has(k)) { order = o; dir = i as Dir; } });
    return { dir, order };
  }
  /** Any device at all: for the tutorial, where whoever holds something may play. */
  readAny(): CrewInput {
    const all = IDS.map((d) => this.read(d));
    return { dir: all.find((i) => i.dir !== null)?.dir ?? null, clone: all.some((i) => i.clone), shove: all.some((i) => i.shove) };
  }
  /** Call at the end of each frame. Presses wait a few frames for a game step (fast screens draw more often than the game steps), then they are too old. */
  consumed(): void { this.frame++; for (const d of IDS) { const t = this.told[d]; if (t.fresh.length) t.fresh = t.fresh.filter((f) => this.frame - f.frame < 6); } }
  takeNav(): Nav[] { const q = this.navQueue; this.navQueue = []; return q; }
  connected(d: DeviceId): boolean { return d.startsWith('kb') || !!this.pad[+d[3]]; }
  padCount(): number { return this.pad.filter(Boolean).length; }
  rumble(d: DeviceId, strength: number, ms: number): void {
    if (!d.startsWith('pad')) return;
    const a = (pads()[+d[3]] as any)?.vibrationActuator;
    try { a?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.7 })?.catch?.(() => {}); } catch { /* no motor */ }
  }
}

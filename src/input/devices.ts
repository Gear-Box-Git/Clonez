import type { CrewInput, Dir } from '../sim/types';

export type DeviceId = 'kb1' | 'kb2' | 'pad0' | 'pad1' | 'pad2' | 'pad3';
export type NavKind = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'start';
export interface Nav { kind: NavKind; device: DeviceId }

/** Two people can share one keyboard. Keys go by position, so other keyboard layouts work too. No Shift: Windows pops up Sticky Keys. */
const LAYOUTS: Record<'kb1' | 'kb2', { dirs: string[]; clone: string[]; shove: string[] }> = {
  kb1: { dirs: ['KeyD', 'KeyS', 'KeyA', 'KeyW'], clone: ['KeyF', 'Space'], shove: ['KeyG', 'KeyE'] },
  kb2: { dirs: ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'], clone: ['Period', 'Numpad1', 'ControlRight'], shove: ['Slash', 'Numpad2', 'NumpadDecimal'] },
};
const NAV_DIRS: NavKind[] = ['right', 'down', 'left', 'up'];

export const deviceName = (d: DeviceId): string => (d === 'kb1' ? 'Keyboard left' : d === 'kb2' ? 'Keyboard right' : `Controller ${+d[3] + 1}`);

/** Short key names for on-screen help. */
export function keyNames(d: DeviceId): { move: string; clone: string; shove: string; ok: string } {
  if (d === 'kb1') return { move: 'W A S D', clone: 'F', shove: 'G', ok: 'F' };
  if (d === 'kb2') return { move: 'Arrow keys', clone: '.', shove: '/', ok: '.' };
  const id = pads()[+d[3]]?.id ?? '';
  return /sony|playstation|dualshock|dualsense|054c/i.test(id) ? { move: 'Left stick', clone: '✕', shove: '□', ok: '✕' } : { move: 'Left stick', clone: 'A', shove: 'X', ok: 'A' };
}

function pads(): (Gamepad | null)[] {
  try { return navigator.getGamepads ? [...navigator.getGamepads()] : []; } catch { return []; }
}

interface PadState { dir: Dir | null; clone: boolean; shove: boolean; ok: boolean; back: boolean; start: boolean; repeat: number }

/** Reads every controller and both halves of the keyboard. */
export class Devices {
  private held = new Map<string, number>();
  /** Keys tapped since the last read, so even a tap shorter than a frame counts. */
  private tapped = new Set<string>();
  private order = 0;
  private pad: (PadState | null)[] = [null, null, null, null];
  private navQueue: Nav[] = [];
  /** The device somebody used last. On-screen help shows its keys. */
  last: DeviceId = 'kb1';
  onAny: () => void = () => {};
  onUnplug: (d: DeviceId) => void = () => {};

  constructor() {
    addEventListener('keydown', (e) => {
      const typing = (e.target as HTMLElement)?.tagName === 'INPUT';
      if (!typing && /^(Arrow|Space|Slash|Period|Tab|Enter|Numpad|Quote)/.test(e.code)) e.preventDefault();
      this.onAny();
      const dev = this.deviceOf(e.code);
      if (dev) this.last = dev;
      if (!e.repeat) { this.held.set(e.code, ++this.order); this.tapped.add(e.code); }
      const nav = this.navOf(e.code);
      if (nav && !(e.repeat && ['ok', 'back', 'start'].includes(nav))) this.navQueue.push({ kind: nav, device: dev ?? this.keyboard() });
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => { this.held.clear(); this.tapped.clear(); });
    addEventListener('gamepaddisconnected', (e) => { this.pad[e.gamepad.index] = null; this.onUnplug(`pad${e.gamepad.index}` as DeviceId); });
  }

  private keyboard(): DeviceId { return this.last.startsWith('kb') ? this.last : 'kb1'; }
  private deviceOf(code: string): DeviceId | null {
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
    const list = pads();
    for (let i = 0; i < 4; i++) {
      const g = list[i];
      if (!g || !g.connected) { this.pad[i] = null; continue; }
      const was = this.pad[i];
      const b = (n: number) => !!g.buttons[n]?.pressed;
      const s: PadState = {
        dir: this.stick(g, was?.dir ?? null), clone: b(0) || b(5) || b(7), shove: b(2) || b(1) || b(4) || b(6), ok: b(0), back: b(1), start: b(9) || b(8), repeat: was?.repeat ?? 0,
      };
      this.pad[i] = s;
      const device = `pad${i}` as DeviceId;
      const push = (kind: NavKind) => { this.navQueue.push({ kind, device }); this.last = device; this.onAny(); };
      if (s.dir !== null && s.dir !== was?.dir) { push(NAV_DIRS[s.dir]); s.repeat = now + 0.4; }
      else if (s.dir !== null && now > s.repeat) { push(NAV_DIRS[s.dir]); s.repeat = now + 0.13; }
      if (s.ok && !was?.ok) push('ok');
      if (s.back && !was?.back) push('back');
      if (s.start && !was?.start) push('start');
      if ((s.clone && !was?.clone) || (s.shove && !was?.shove)) { this.last = device; this.onAny(); }
    }
  }

  private stick(g: Gamepad, was: Dir | null): Dir | null {
    const b = (n: number) => !!g.buttons[n]?.pressed;
    if (g.mapping === 'standard' || g.buttons.length > 15) { if (b(15)) return 0; if (b(13)) return 1; if (b(14)) return 2; if (b(12)) return 3; }
    else if (g.axes.length > 9 && Math.abs(g.axes[9]) <= 1.01) {
      // Older pads report the cross as one axis with eight steps.
      const k = Math.round(((g.axes[9] + 1) / 2) * 7);
      return ([3, 0, 0, 1, 1, 1, 2, 2] as Dir[])[k];
    }
    const x = g.axes[0] ?? 0, y = g.axes[1] ?? 0;
    // Let go later than it grabs, and stick to the current axis, so a wobbly thumb never sends a stray hop.
    if (Math.hypot(x, y) < (was === null ? 0.5 : 0.35)) return null;
    const bias = was === null ? 1 : was % 2 === 0 ? 1.35 : 1 / 1.35;
    return Math.abs(x) * bias > Math.abs(y) ? (x > 0 ? 0 : 2) : y > 0 ? 1 : 3;
  }

  read(d: DeviceId): CrewInput {
    if (d.startsWith('pad')) { const p = this.pad[+d[3]]; return p ? { dir: p.dir, clone: p.clone, shove: p.shove } : { dir: null, clone: false, shove: false }; }
    const l = LAYOUTS[d as 'kb1' | 'kb2'];
    const on = (k: string) => this.held.has(k) || this.tapped.has(k);
    let dir: Dir | null = null, best = -1;
    // The newest key wins while several are down.
    l.dirs.forEach((k, i) => { const o = this.held.get(k) ?? (this.tapped.has(k) ? 0 : -1); if (o > best) { best = o; dir = i as Dir; } });
    return { dir, clone: l.clone.some(on), shove: l.shove.some(on) };
  }
  /** Any device at all: for the tutorial, where whoever holds something may play. */
  readAny(): CrewInput {
    const all = (['kb1', 'kb2', 'pad0', 'pad1', 'pad2', 'pad3'] as DeviceId[]).map((d) => this.read(d));
    return { dir: all.find((i) => i.dir !== null)?.dir ?? null, clone: all.some((i) => i.clone), shove: all.some((i) => i.shove) };
  }
  /** Call after the steps of one frame have used the input. */
  consumed(): void { this.tapped.clear(); }
  takeNav(): Nav[] { const q = this.navQueue; this.navQueue = []; return q; }
  connected(d: DeviceId): boolean { return d.startsWith('kb') || !!this.pad[+d[3]]; }
  padCount(): number { return this.pad.filter(Boolean).length; }
  rumble(d: DeviceId, strength: number, ms: number): void {
    if (!d.startsWith('pad')) return;
    const a = (pads()[+d[3]] as any)?.vibrationActuator;
    try { a?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.7 })?.catch?.(() => {}); } catch { /* no motor */ }
  }
}

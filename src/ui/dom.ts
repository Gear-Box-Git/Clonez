import type { Nav } from '../input/devices';

type Child = Node | string | number | null | undefined | false;
/** Tiny element helper: h('div.card', { onclick }, 'text', child). */
export function h<K extends keyof HTMLElementTagNameMap = 'div'>(sel: string, props: Record<string, unknown> | null = null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k === 'style') el.setAttribute('style', String(v));
    else if (k.startsWith('on')) (el as any)[k] = v;
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el as any;
}

// While somebody steers with keys or a controller, the resting mouse pointer lights nothing up (see .nav in style.css).
addEventListener('pointermove', (e) => { if (e.movementX || e.movementY) document.body.classList.remove('nav'); });

export interface Item { el: HTMLElement; ok?: (n?: Nav) => void; side?: (d: -1 | 1) => void }

/** A set of buttons that works the same with a mouse, a keyboard and a controller. */
export class Focus {
  private items: Item[] = [];
  index = 0;
  constructor(readonly sound: (s: 'move' | 'ok') => void) {}
  add(item: Item): HTMLElement {
    this.items.push(item);
    const i = this.items.length - 1;
    item.el.classList.add('item');
    // Only a mouse that really moves takes the focus. A menu that opens under a resting mouse must not steal it from a controller.
    item.el.addEventListener('pointermove', (e) => { if (this.index !== i && (e.movementX || e.movementY)) this.set(i); });
    item.el.addEventListener('click', () => { this.set(i, false); if (item.ok) { this.sound('ok'); item.ok(); } });
    if (i === this.index) item.el.classList.add('on');
    return item.el;
  }
  clear(): void { this.items = []; }
  /** Keeps only the first n items. */
  cut(n: number): void { this.items.length = Math.min(n, this.items.length); if (this.index >= n) this.set(n - 1, false); }
  set(i: number, sound = true): void {
    if (sound && i !== this.index) this.sound('move');
    this.index = i;
    this.items.forEach((it, k) => it.el.classList.toggle('on', k === i));
    this.items[i]?.el.scrollIntoView?.({ block: 'nearest' });
  }
  get current(): Item | undefined { return this.items[this.index]; }
  /** Moves to the nearest item in that direction. Returns true when the press was used. */
  nav(n: Nav): boolean {
    document.body.classList.add('nav');
    const cur = this.current;
    if (!cur) return false;
    if (n.kind === 'ok') { if (cur.ok) { this.sound('ok'); cur.ok(n); } return true; }
    if ((n.kind === 'left' || n.kind === 'right') && cur.side) { this.sound('move'); cur.side(n.kind === 'left' ? -1 : 1); return true; }
    const dirs: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
    const d = dirs[n.kind];
    if (!d) return false;
    const c = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r }; };
    const a = c(cur.el);
    let best = -1, bs = Infinity;
    this.items.forEach((it, i) => {
      if (i === this.index) return;
      const b = c(it.el);
      const along = d[0] ? (d[0] > 0 ? b.r.left - a.r.right : a.r.left - b.r.right) : d[1] > 0 ? b.r.top - a.r.bottom : a.r.top - b.r.bottom;
      if (along < -6) return;
      const across = d[0] ? Math.max(0, Math.max(a.r.top, b.r.top) - Math.min(a.r.bottom, b.r.bottom)) + Math.abs(b.y - a.y) * 0.3
        : Math.max(0, Math.max(a.r.left, b.r.left) - Math.min(a.r.right, b.r.right)) + Math.abs(b.x - a.x) * 0.1;
      const s = Math.max(0, along) + across * 3;
      if (s < bs) { bs = s; best = i; }
    });
    if (best >= 0) this.set(best);
    return best >= 0;
  }
}

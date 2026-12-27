/** Distance. Math.hypot may differ in the last digit from one browser to the next, and online every machine must get the same answer. */
export const dist = (x: number, y: number): number => Math.sqrt(x * x + y * y);

/** Small seeded random source, so every match can be replayed exactly. */
export class Rng {
  constructor(private s: number) { this.s = s >>> 0 || 1; }
  get state(): number { return this.s; }
  set state(s: number) { this.s = s >>> 0; }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number { return Math.floor(this.next() * n); }
  pick<T>(a: readonly T[]): T { return a[this.int(a.length)]; }
}

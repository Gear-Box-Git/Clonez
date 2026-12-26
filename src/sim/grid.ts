import type { ArenaDef, Dir, Pos, Tile, TileKind } from './types';
import { DX, DY } from './types';

const KINDS: Record<string, [TileKind, Dir]> = {
  '.': ['floor', 0], '_': ['hole', 0], ' ': ['hole', 0], '#': ['wall', 0], '=': ['stripe', 0], '~': ['ice', 0], o: ['crumble', 0],
  '>': ['belt', 0], v: ['belt', 1], '<': ['belt', 2], '^': ['belt', 3], '*': ['floor', 0],
};

/** The arena floor: what every tile is made of, and where the glass stands. */
export class Grid {
  readonly w: number;
  readonly h: number;
  readonly tiles: Tile[] = [];
  readonly spawns: Pos[] = [];
  readonly plates: Pos[] = [];
  readonly glassX: number | null;
  private readonly gaps: Set<number>;

  constructor(readonly def: ArenaDef, crumbleHits: number) {
    this.h = def.map.length;
    this.w = Math.max(...def.map.map((r) => r.length));
    this.glassX = def.glassX ?? null;
    this.gaps = new Set(def.glassGaps ?? []);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const ch = def.map[y][x] ?? '_';
        if (ch >= '1' && ch <= '4') this.spawns[+ch - 1] = { x, y };
        if (ch === '*') this.plates.push({ x, y });
        const [kind, dir] = KINDS[ch] ?? KINDS['.'];
        this.tiles.push({ kind, dir, hp: kind === 'crumble' ? crumbleHits : 0, state: kind === 'hole' ? 'gone' : 'solid', since: 0 });
      }
    }
  }
  inside(x: number, y: number): boolean { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  at(x: number, y: number): Tile | null { return this.inside(x, y) ? this.tiles[y * this.w + x] : null; }
  isVoid(x: number, y: number): boolean { const t = this.at(x, y); return !t || t.state === 'gone'; }
  isWall(x: number, y: number): boolean { const t = this.at(x, y); return !!t && t.kind === 'wall' && t.state !== 'gone'; }
  /** Somewhere a body can stand. */
  isFloor(x: number, y: number): boolean { const t = this.at(x, y); return !!t && t.kind !== 'wall' && t.state !== 'gone'; }
  /** Glass between (x, y) and its neighbour in direction d. */
  glass(x: number, y: number, d: Dir): boolean {
    if (this.glassX === null || d === 1 || d === 3 || this.gaps.has(y)) return false;
    return d === 0 ? x + 1 === this.glassX : x === this.glassX;
  }
  hasGlass(y: number): boolean { return this.glassX !== null && !this.gaps.has(y); }
  farSide(x: number): boolean { return this.glassX !== null && x >= this.glassX; }
  wallAhead(x: number, y: number, d: Dir): 'wall' | 'glass' | null {
    if (this.glass(x, y, d)) return 'glass';
    return this.isWall(x + DX[d], y + DY[d]) ? 'wall' : null;
  }
}

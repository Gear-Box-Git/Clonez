import type { Rules } from '../config';

/** 0 right (+x), 1 down (+y, towards the camera), 2 left, 3 up. */
export type Dir = 0 | 1 | 2 | 3;
export const DX = [1, 0, -1, 0] as const;
export const DY = [0, 1, 0, -1] as const;
export const opposite = (d: Dir): Dir => ((d + 2) % 4) as Dir;

export type TileKind = 'floor' | 'hole' | 'wall' | 'stripe' | 'belt' | 'ice' | 'crumble';

export interface Tile {
  kind: TileKind;
  /** Belt direction. */
  dir: Dir;
  /** Crumble landings left. */
  hp: number;
  /** 'gone' tiles are holes right now. They can come back (crumble) or not (shrinking arena). */
  state: 'solid' | 'shaking' | 'gone';
  /** Tick at which `state` last changed. */
  since: number;
}

export interface Pos { x: number; y: number }

export type ArenaId = 'print' | 'mirror' | 'echo' | 'conveyor' | 'ice' | 'crumble' | 'puzzle';

/**
 * Map characters: '.' floor, '_' hole, '#' wall, '=' striped, '~' ice, 'o' crumble,
 * '>' 'v' '<' '^' belts, '1'..'4' spawn points on floor, '*' plate on floor (puzzles).
 */
export interface ArenaDef {
  id: ArenaId;
  name: string;
  /** One line, plain words. Shown on the arena card. */
  rule: string;
  background: string;
  map: string[];
  /** Mirror Hall: glass stands on the left edge of this column. */
  glassX?: number;
  /** Rows where the glass has a doorway. */
  glassGaps?: number[];
  /** Largest pattern here, when it is less than usual. */
  maxPlates?: number;
  /** First patterns, each beside a wall that folds a crew into it. Lists of [x, y]. */
  starters: [number, number][][];
}

export interface PuzzleDef {
  name: string;
  /** Short hint for the players. */
  hint: string;
  arena: ArenaDef;
  /** Starting bodies; the last one is the newest. */
  start: [number, number][];
  /** Bodies of a sleeping rival crew (tutorial only). */
  rivals?: [number, number][];
  /** Extra clones the pair may stamp. */
  budget: number;
  /** Fewest orders (hops + clones) that solve it, from the solver. */
  par: number;
}

export type MotionKind = 'idle' | 'hop' | 'bump' | 'shoved' | 'slide' | 'belt' | 'spawn' | 'fall';

/** What a body is doing right now. Logic cells change at the START of a motion; this is for drawing. */
export interface Motion {
  kind: MotionKind;
  fx: number; fy: number;
  tx: number; ty: number;
  start: number;
  end: number;
  dir: Dir;
}

export interface Clone {
  id: number;
  crew: number;
  x: number;
  y: number;
  facing: Dir;
  born: number;
  /** See-through until this tick. */
  setAt: number;
  motion: Motion;
  /** Direction it is sliding on ice, or null. */
  sliding: Dir | null;
  slideNext: number;
  /** Mirror Hall: currently swapping left and right. */
  mirrored: boolean;
  /** Echo Deck: standing on stripes; `echo` is the hop it will copy next (null = none yet). */
  onStripe: boolean;
  echo: Dir | null;
  /** Cannot be shoved before this tick. */
  protectedUntil: number;
}

export interface Crew {
  index: number;
  /** Index into CREWS. */
  look: number;
  /** Oldest first. The last one is the newest. */
  clones: Clone[];
  /** Bodies on their way down, kept for drawing. */
  falling: Clone[];
  score: number;
  /** 0..1, clone is ready at 1. */
  charge: number;
  ready: boolean;
  facing: Dir;
  /** Clone button is held: the stick aims instead of moving. */
  aiming: boolean;
  aim: Dir;
  /** Tile where a clone would appear right now, or null if it cannot. */
  ghost: Pos | null;
  frozenUntil: number;
  shoveStart: number;
  shoveUntil: number;
  cheerUntil: number;
  /** A held stick is about to walk someone into a hole. */
  teeterUntil: number;
  respawnAt: number | null;
  /** Out for good (Last crew standing). */
  out: boolean;
  /** Copycat: true colours show until this tick. */
  revealUntil: number;
  /** Puzzle: clones left to stamp. Infinity elsewhere. */
  budget: number;
  /** Last order given to the crew (echo tiles copy it one hop late). */
  lastOrder: Dir | null;
  stats: { hops: number; bumps: number; clones: number; shoves: number; hits: number; falls: number; locks: number; knockouts: number; biggest: number };
}

export interface Pattern {
  id: number;
  cells: Pos[];
  lit: number;
  /** Crew covering every plate, or null. */
  holder: number | null;
  /** 0..1 towards the lock. */
  progress: number;
}

/** What one player is holding this tick. The sim finds the presses itself. */
export interface CrewInput { dir: Dir | null; clone: boolean; shove: boolean }
export const NO_INPUT: CrewInput = { dir: null, clone: false, shove: false };

export type Mode = 'classic' | 'last' | 'copycat' | 'puzzle';

export interface MatchOptions {
  mode: Mode;
  arena: ArenaDef;
  /** One entry per crew: which look (index into CREWS) it wears. */
  looks: number[];
  seed: number;
  rules?: Partial<Rules>;
  puzzle?: PuzzleDef;
}

export type SimEvent =
  | { type: 'hop'; crew: number; dir: Dir; moved: number; blocked: number }
  | { type: 'bump'; crew: number; clone: number; x: number; y: number; dir: Dir; into: 'wall' | 'glass' | 'rival' | 'own' }
  | { type: 'land'; crew: number; count: number }
  | { type: 'teeter'; crew: number; clones: number[] }
  | { type: 'clone'; crew: number; clone: number; x: number; y: number; dir: Dir; count: number }
  | { type: 'cloneFail'; crew: number; reason: 'charging' | 'blocked' | 'full' }
  | { type: 'ready'; crew: number }
  | { type: 'shove'; crew: number; hits: number }
  | { type: 'shoved'; crew: number; by: number; clone: number; dir: Dir }
  | { type: 'fall'; crew: number; clone: number; x: number; y: number; by: number | null; left: number }
  | { type: 'wipe'; crew: number }
  | { type: 'respawn'; crew: number; x: number; y: number }
  | { type: 'out'; crew: number; place: number }
  | { type: 'lit'; pattern: number; cells: Pos[] }
  | { type: 'hold'; crew: number; pattern: number }
  | { type: 'break'; crew: number; pattern: number; progress: number }
  | { type: 'lock'; crew: number; pattern: number; points: number; cells: Pos[]; total: number }
  | { type: 'slideHit'; x: number; y: number }
  | { type: 'belt' }
  | { type: 'crack'; x: number; y: number; hp: number }
  | { type: 'shake'; x: number; y: number }
  | { type: 'drop'; x: number; y: number }
  | { type: 'return'; x: number; y: number }
  | { type: 'clock'; seconds: number }
  | { type: 'overtime' }
  | { type: 'solved' }
  | { type: 'failed' }
  | { type: 'end'; winners: number[] };

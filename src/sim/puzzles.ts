import type { ArenaDef, PuzzleDef } from './types';

/**
 * One big crew: 24 puzzles for two, in four chapters.
 * Boards use the map characters of ArenaDef, plus the bodies: a, b, c... from oldest to newest, in capitals when
 * they start on a plate. Pars and solutions come from the exact solver; after changing a board run
 * `npx tsx tools/solve.ts` and copy the new ones (tests/puzzles.test.ts checks them).
 */
const BLUE = '#2438b5', PURPLE = '#6a35d8', PINK = '#ec1484', YELLOW = '#ffd21f', ORANGE = '#ff5a36', ICE = '#19b4ea';

interface Drawing { name: string; hint: string; background: string; board: string[]; budget?: number; glassX?: number; glassGaps?: number[]; solution: string }

const DRAWINGS: Drawing[] = [
  // ---- Shape up: walls hold some bodies back while the rest walk on -----------------
  {
    name: 'First Hops', hint: 'One of you goes sideways, the other goes up and down.', background: BLUE,
    board: [
      '_..._',
      '.ab..',
      '.....',
      '_.**_',
    ],
    solution: 'RDD',
  },
  {
    name: 'The Wall Trick', hint: 'Walk into the wall. Only the middle one has to stop.', background: BLUE,
    board: [
      '_a..._',
      '.b.*..',
      '.c*#..',
      '...*..',
      '_...._',
    ],
    solution: 'RDR',
  },
  {
    name: 'Catch Up', hint: 'A wall makes one wait while the other comes closer.', background: BLUE,
    board: [
      '_a.b._',
      '.#*.#.',
      '..*...',
      '_...._',
    ],
    solution: 'DRDL',
  },
  {
    name: 'Stand Up', hint: 'The row has to pour down the middle, one by one.', background: BLUE,
    board: [
      '_..._',
      '.cBa#',
      '.#*#.',
      '..*..',
      '_..._',
    ],
    solution: 'DRDRL',
  },
  {
    name: 'Elbow Room', hint: 'Walls can push three friends apart, one at a time.', background: BLUE,
    board: [
      '.cba...',
      '.#...#.',
      '.*.*.*.',
      '..#.#..',
      '_....._',
    ],
    solution: 'DLDRDRU',
  },
  {
    name: 'Falling Apart', hint: 'The row must break up to get down. Put it back together.', background: BLUE,
    board: [
      '_dcba_',
      '#.##.#',
      '.****.',
      '#.##.#',
      '_...._',
    ],
    solution: 'DRDRDLDLU',
  },
  // ---- Make more: few clones, and holes that do not forgive -------------------------
  {
    name: 'Plus One', hint: 'Stamp a clone first. Then get it out of the way.', background: PURPLE, budget: 1,
    board: [
      '_.*._',
      '.#a#.',
      '.#*#.',
      '_..._',
    ],
    solution: 'cURDL',
  },
  {
    name: 'Every Other One', hint: 'You need gaps. Clones never leave a gap, walls do.', background: PURPLE, budget: 2,
    board: [
      '._..._.',
      '.#...#.',
      '.*.*.*.',
      '.a#.#..',
      '_....._',
    ],
    solution: 'cURRcDRRU',
  },
  {
    name: 'Doughnut', hint: 'So close! You still have to walk the crew away and back.', background: PURPLE,
    board: [
      '_....#_',
      '.......',
      '..___#.',
      '...cb..',
      '_.**A#_',
    ],
    solution: 'RRULDLULDR',
  },
  {
    name: 'Narrow Bridge', hint: 'Small crews cross more easily. Save the clone.', background: PURPLE, budget: 1,
    board: [
      '#.._#a.',
      '.***.b.',
      '..#_..#',
    ],
    solution: 'LLLDLULLDcR',
  },
  {
    name: 'Four Corners', hint: 'Build your crew early, then let the walls pull it apart.', background: PURPLE, budget: 3,
    board: [
      '_..._',
      '.*.*.',
      '.....',
      '.#.#.',
      '.*#*.',
      '#.a.#',
    ],
    solution: 'RUcRcUcULLDLULU',
  },
  {
    name: 'Full House', hint: 'Six plates, six bodies. Stay three until you are nearly there.', background: PURPLE, budget: 3,
    board: [
      '_aBc_',
      '_*#*_',
      '#*.*#',
      '#.*.#',
      '_.#._',
      '_..._',
    ],
    solution: 'DDRDDLURUcLUcUcRD',
  },
  // ---- Odd ones out: glass swaps left and right, stripes answer late -----------------
  {
    name: 'Looking Glass', hint: 'Across the glass, left is right. Meet in the middle.', background: PINK, glassX: 3,
    board: [
      '_.##._',
      '....b.',
      '..**..',
      '.a##..',
      '_...._',
    ],
    solution: 'RURD',
  },
  {
    name: 'Right Through', hint: 'Nobody can walk through glass. A new clone can.', background: PINK, budget: 1, glassX: 3,
    board: [
      '_...._',
      '..*a.#',
      '#..*..',
      '_...._',
    ],
    solution: 'cLRRDLL',
  },
  {
    name: 'Late Birds', hint: 'On stripes you do the hop before this one. Think one ahead.', background: YELLOW,
    board: [
      '_....._',
      '..===**',
      '..===.#',
      '..===ba',
      '_....._',
    ],
    solution: 'LURURD',
  },
  {
    name: 'Tip the Hat', hint: 'Dip into the stripes and watch who hops late.', background: YELLOW,
    board: [
      '..##..',
      '======',
      '..c*..',
      '..Ba*.',
    ],
    solution: 'ULURDUDR',
  },
  {
    name: 'Window Seats', hint: 'Two on each side of the glass. The odd one out needs a twin.', background: PINK, budget: 1, glassX: 4, glassGaps: [3],
    board: [
      '_...ab._',
      '...*C...',
      '..#..#..',
      '...**...',
      '_......_',
    ],
    solution: 'DDLDLcURRUL',
  },
  {
    name: 'Double Trouble', hint: 'Glass turns you around and stripes make you late. Go slowly.', background: ORANGE, budget: 1, glassX: 3, glassGaps: [0, 4],
    board: [
      '__==__',
      '======',
      '.#.*#.',
      '.a*b..',
      '__.*__',
    ],
    solution: 'URURRcDDRDR',
  },
  // ---- Slippery: ice, and everything at once --------------------------------------------
  {
    name: 'Slip Through', hint: 'Ice carries you until something stops you. Each other, say.', background: ICE,
    board: [
      '.#..#.',
      '.a~~*.',
      '#b##*#',
      '_...._',
    ],
    solution: 'RURDL',
  },
  {
    name: 'Skating Lesson', hint: 'Some slide, some wait. A friend at rest makes a good brake.', background: ICE,
    board: [
      '_~~..~~_',
      '#.ab...#',
      '.~C**.~.',
      '~.~~~~.~',
      '_#....#_',
    ],
    solution: 'DLURDLLUR',
  },
  {
    name: 'Ice Mirror', hint: 'Same ice, opposite ways. Walls let one side catch up.', background: PINK, budget: 1, glassX: 3,
    board: [
      '.~~~~.',
      '~a.b.~',
      '.#~~#.',
      '~#.*#~',
      '..*...',
      '.~.*~.',
    ],
    solution: 'DRDLLUcURDRRD',
  },
  {
    name: 'Disco Floor', hint: 'Slide in, hop late, slide out again.', background: YELLOW, budget: 1,
    board: [
      '_.#**.._',
      '.~~==~~#',
      '#~~==~~.',
      '.~~==~~#',
      '_.#ABc._',
    ],
    solution: 'ULDLLRRcRDDULL',
  },
  {
    name: 'Snow Angel', hint: 'The feet come last. Tuck someone into the slot early.', background: ICE, budget: 2,
    board: [
      '_..*.a_',
      '..#.#.b',
      '..#*#..',
      '.~~~~~.',
      '_.*.*._',
    ],
    solution: 'DLDLLUULcULLcDRDDR',
  },
  {
    name: 'The Big Melt', hint: 'Two up, two down. Split the row first, then slide.', background: ICE,
    board: [
      '_...._',
      '..**..',
      '.#~~#.',
      'abcd..',
      '.#**#.',
      '_#..#_',
    ],
    solution: 'DRURDLUURDRDDLDLULURD',
  },
];

function read(d: Drawing): PuzzleDef {
  const start: [number, number][] = [];
  const map = d.board.map((row, y) => row.replace(/[a-f]/gi, (c, x: number) => {
    const plate = c < 'a';
    start[c.toLowerCase().charCodeAt(0) - 97] = [x, y];
    return plate ? '*' : '.';
  }));
  const arena: ArenaDef = { id: 'puzzle', name: d.name, rule: d.hint, background: d.background, map, starters: [] };
  if (d.glassX !== undefined) { arena.glassX = d.glassX; arena.glassGaps = d.glassGaps ?? []; }
  return { name: d.name, hint: d.hint, arena, start, budget: d.budget ?? 0, par: d.solution.replace(/c/g, '').length };
}

export const PUZZLES: PuzzleDef[] = DRAWINGS.map(read);

/** A shortest solution for each puzzle: R D L U are hops, a c in front (cR) stamps a clone on that side. */
export const SOLUTIONS: string[] = DRAWINGS.map((d) => d.solution);

export const CHAPTERS: { name: string; from: number; count: number }[] = [
  { name: 'Shape up', from: 0, count: 6 },
  { name: 'Make more', from: 6, count: 6 },
  { name: 'Odd ones out', from: 12, count: 6 },
  { name: 'Slippery', from: 18, count: 6 },
];

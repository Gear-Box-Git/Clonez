import type { ArenaDef } from './types';

/**
 * The six arenas, in the order of the concept page. See ArenaDef for the map characters.
 * Every map looks the same after a half turn, so no corner is better than the one across from it, and the first patterns
 * either lie halfway between two corners or come in sets of four, one near each corner.
 */
export const ARENAS: ArenaDef[] = [
  {
    id: 'print', name: 'Print Room', rule: 'Walls to fold against. No extra rule.', background: '#2438b5',
    map: [
      '.1...#....2.',
      '.#......#.#.',
      '...#........',
      '......_..#..',
      '..#.._......',
      '........#...',
      '.#.#......#.',
      '.4....#...3.',
    ],
    starters: [[[2, 3], [1, 4], [2, 5]], [[9, 2], [10, 3], [9, 4]]],
  },
  {
    id: 'mirror', name: 'Mirror Hall', rule: 'Clones across the glass swap left and right.', background: '#ec1484',
    map: [
      '.1........2.',
      '..#......#..',
      '............',
      '_..#....#.._',
      '_..#....#.._',
      '............',
      '..#......#..',
      '.4........3.',
    ],
    glassX: 6, glassGaps: [2, 5],
    starters: [[[3, 2], [2, 3], [2, 4]], [[8, 5], [9, 4], [9, 3]]],
  },
  {
    id: 'echo', name: 'Echo Deck', rule: 'Clones on striped tiles copy you one hop late.', background: '#ffd21f',
    map: [
      '.1...#....2.',
      '......==....',
      '..#...==.#..',
      '.===......._',
      '_.......===.',
      '..#.==...#..',
      '....==......',
      '.4....#...3.',
    ],
    starters: [[[1, 2], [2, 1], [3, 2]], [[8, 5], [9, 6], [10, 5]], [[8, 2], [9, 1], [10, 2]], [[1, 5], [2, 6], [3, 5]]],
  },
  {
    id: 'conveyor', name: 'Conveyor', rule: 'Moving belts carry clones along.', background: '#ff5a36',
    map: [
      '.1........2.',
      '.#..#...#...',
      '.>>>>..>>>v.',
      '.^.#._....v.',
      '.^...._.#.v.',
      '.^<<<..<<<<.',
      '...#...#..#.',
      '.4........3.',
    ],
    starters: [[[4, 0], [3, 1], [5, 1]], [[7, 7], [6, 6], [8, 6]], [[8, 0], [7, 1], [9, 1]], [[3, 7], [2, 6], [4, 6]]],
  },
  {
    id: 'ice', name: 'Ice Tray', rule: 'Clones on ice slide until something stops them.', background: '#19b4ea',
    map: [
      '.1....#...2.',
      '...~~~......',
      '.#.~~~~~~.#.',
      '...~~#~~~...',
      '...~~~#~~...',
      '.#.~~~~~~.#.',
      '......~~~...',
      '.4...#....3.',
    ],
    starters: [[[1, 1], [2, 2], [1, 3]], [[10, 4], [9, 5], [10, 6]], [[10, 1], [9, 2], [10, 3]], [[1, 4], [2, 5], [1, 6]]],
  },
  {
    id: 'crumble', name: 'Crumble', rule: 'Tiles drop away after a few landings.', background: '#6a35d8',
    map: [
      '.1..oooo..2.',
      '.#.oooooo.#.',
      '..ooo#oooo..',
      'ooo#ooooo.oo',
      'oo.ooooo#ooo',
      '..oooo#ooo..',
      '.#.oooooo.#.',
      '.4..oooo..3.',
    ],
    starters: [[[1, 0], [0, 1], [2, 1]], [[10, 7], [9, 6], [11, 6]], [[10, 0], [9, 1], [11, 1]], [[1, 7], [0, 6], [2, 6]]],
  },
];
export const arenaById = (id: string): ArenaDef => ARENAS.find((a) => a.id === id) ?? ARENAS[0];

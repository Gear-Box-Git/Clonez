/**
 * The tunes. Written in scale steps, so a tune can be read against its chords:
 *   melody  `5` step 5 for an eighth, `5.4` for four sixteenths, `1'` octave up, `5,` octave down, `#4` `b6`, `-` rest
 *   chords  one per bar, `4/5` splits a bar; `6m` = minor chord on step 6, also `7` `maj7` `m7`
 *   rhythms sixteen sixteenths to the bar: bass `1 3 5 8` chord notes, chords `x`, drums `X` loud, `x`, `o` soft
 */
export type Inst = 'marimba' | 'xylo' | 'pizz' | 'bell' | 'celesta' | 'kalimba' | 'square' | 'brass' | 'reed' | 'organ' | 'whistle' | 'ep' | 'stab'
  | 'roundBass' | 'squareBass' | 'tuba' | 'dubBass';
export type Drum = 'kick' | 'snare' | 'hat' | 'open' | 'clap' | 'rim' | 'tom' | 'cowbell' | 'jingle' | 'clank' | 'shaker' | 'snap' | 'type';
export interface Section { chords: string; mel: string }
export interface Pass { s: 'A' | 'B' | 'C'; lead: 0 | 1; harmony?: boolean; thin?: boolean }
export interface Song {
  bpm: number;
  /** Semitones from C. Effects borrow this key, so hops and fanfares fit the tune. */
  root: number;
  scale: 'major' | 'minor';
  /** Where the off-beat eighth falls: 0.5 straight, 0.667 full shuffle. */
  swing?: number;
  /** Instrument, MIDI note of step 1 (before `root`), level. */
  leads: [Inst, number, number][];
  bass: [Inst, string, number, gate?: number];
  comp: [Inst, string, number, seconds?: number];
  arp: [Inst, string, number];
  /** Play the arpeggio even when calm. */
  arpAlways?: boolean;
  drums: Partial<Record<Drum, string>>;
  /** Echo: delay in sixteenths, feedback, how much of the lead and the chords goes in. */
  echo?: [steps: number, feedback: number, lead: number, comp: number];
  room?: number;
  /** Level of lead, bass, chords, arpeggio and drums in dB. Set from measurements (audio-check, "parts of each tune"). */
  mix?: [lead: number, bass: number, comp: number, arp: number, drums: number];
  sections: Partial<Record<Pass['s'], Section>> & { A: Section };
  order: Pass[];
}

const AABA: Pass[] = [{ s: 'A', lead: 0 }, { s: 'A', lead: 1, harmony: true }, { s: 'B', lead: 0 }, { s: 'A', lead: 0, harmony: true }, { s: 'B', lead: 1, harmony: true }];
const FULL: Pass[] = [
  { s: 'A', lead: 0 }, { s: 'B', lead: 0 }, { s: 'A', lead: 1, harmony: true }, { s: 'C', lead: 0, thin: true }, { s: 'A', lead: 0, harmony: true }, { s: 'B', lead: 1, harmony: true },
];

export const SONGS: Record<string, Song> = {
  // Warm and bouncy. The hook repeats each note, like something being copied.
  menu: {
    bpm: 112, root: 0, scale: 'major', swing: 0.6, room: 0.12,
    mix: [4.5, 0, 8, 1, -0.5],
    leads: [['marimba', 72, 1], ['whistle', 72, 0.8]],
    bass: ['tuba', '1...5...1...5.3.', 1], comp: ['pizz', '..x...x...x...x.', 0.8], arp: ['kalimba', 'x.x.x.x.x.x.x.x.', 0.7],
    drums: { kick: 'X.......x.x.....', snap: '....x.......x...', shaker: 'o.x.o.x.o.x.o.x.' },
    sections: {
      A: {
        chords: '1 | 6m | 4 | 5 | 1 | 6m | 4/5 | 1',
        mel: `3 3 5.4 3 2 1 - | 1 1 3.4 1 6, 1.4 | 6, 6, 1.4 4 3 2 1 | 2.4 - 5, 2 3 4.4
            | 3 3 5.4 3 5 1'.4 | 1' 7 6.4 5 3 1.4 | 4 4 6.4 5 5 7.4 | 1'.6 5 1'.4 -.4`,
      },
      B: {
        chords: '4 | 5 | 3m | 6m | 4 | 5 | 1 | 5',
        mel: `6.6 5 4.4 1.4 | 5.6 4 2.4 7,.4 | 5 3 7, 3 5.4 7.4 | 6.4 3.4 1.6 - | 4 6 1' 6 4.4 6.4 | 5 7 2' 7 5.4 7.4 | 1' 1' 5 5 3 3 1.4 | 2 2 4 4 5.6 -`,
      },
      C: {
        chords: '1 | 1 | 4 | 4 | 2m | 5 | 1/6m | 5',
        mel: `1 - 1 - 1 1 3.4 | -.8 1 1 3.4 | 4 - 4 - 4 4 6.4 | -.8 4 4 6.4 | 2 4 6 4 2.4 4.4 | 5 7 2' 7 5.4 4.4 | 3 5 1' 5 6 1' 3'.4 | 2'.6 7 5.6 -`,
      },
    },
    order: FULL,
  },

  // Print Room: brassy, syncopated, with a typewriter for a hi-hat.
  print: {
    bpm: 132, root: 2, scale: 'major', room: 0.08,
    mix: [4, -4.5, 6, 7, -1.5],
    leads: [['brass', 60, 0.85], ['marimba', 72, 1]],
    bass: ['roundBass', '1..1..5.1..1..58', 1], comp: ['stab', '..x..x....x..x..', 0.7], arp: ['pizz', 'x.xxx.xxx.xxx.xx', 0.6],
    drums: { kick: 'X...x...X...x...', snare: '....x.......x...', type: 'x.oxo.xox.oxo.xo', open: '..............x.' },
    sections: {
      A: {
        chords: '1 | 1 | 4 | 5 | 1 | 6m | 4/5 | 1',
        mel: `1.3 3.3 5 5.3 3.3 1 | 3.3 5.3 1' 5.4 -.4 | 6.3 4.3 1 4.3 6.3 4 | 5.3 2.3 7, 2.4 -.4
            | 1.3 3.3 5 5.3 3.3 5 | 6.3 1'.3 6 3.4 1.4 | 4 4 6 4 5 5 7 5 | 1'.3 5.3 3 1.4 -.4`,
      },
      B: {
        chords: '6m | 3m | 4 | 1 | 6m | 3m | 2m | 5',
        mel: `6 6 - 3 6 7 1'.4 | 7 7 - 3 5 3 7,.4 | 6 6 - 4 6 1' 6.4 | 5.6 3 1.4 -.4 | 6 6 - 3 6 7 1'.4 | 7.3 5.3 3 5.4 7.4 | 4 2 4 6 2'.4 1'.4 | 7.3 5.3 2 5.4 -.4`,
      },
      C: {
        chords: '4 | 4 | 1 | 1 | 27 | 27 | 5 | 5',
        mel: `1' 1' 6 4 1'.4 6.4 | -.4 4 6 1'.4 6.4 | 5 5 3 1 5.4 3.4 | -.4 1 3 5.4 3.4 | #4 #4 2 6, #4.4 6.4 | 6 #4 2 #4 6.4 1'.4 | 7 5 2 5 7 5 2 5 | 2' 7 5 7 2'.4 -.4`,
      },
    },
    order: FULL,
  },

  // Mirror Hall: every bar is a phrase and then its own reflection.
  mirror: {
    bpm: 126, root: 5, scale: 'major', room: 0.3,
    mix: [1, -4, -0.5, 4.5, 0],
    leads: [['celesta', 72, 1], ['ep', 60, 1]],
    bass: ['roundBass', '1.....5.8.....5.', 0.95], comp: ['ep', '....x.......x...', 0.75, 0.3], arp: ['pizz', 'x.x.x.x.x.x.x.x.', 0.8], arpAlways: true,
    drums: { kick: 'X.....x.x.......', clap: '....x.......x...', hat: 'x.o.x.o.x.o.x.oo' },
    sections: {
      A: {
        chords: '1 | 1 | 4 | 4 | 2m | 5 | 1/6m | 5',
        mel: `1 3 5.4 5 3 1.4 | 1' 5 3.4 3 5 1'.4 | 4 6 1'.4 1' 6 4.4 | 1' 6 4.4 4 6 1'.4 | 2 4 6.4 6 4 2.4 | 2' 7 5.4 5 7 2'.4 | 3' 1' 5 3 1 3 6 1' | 7.4 2.4 5.6 -`,
      },
      B: {
        chords: '6m | 3m | 4 | 1 | 6m | 3m | 4 | 5',
        mel: `6 7 1'.4 1' 7 6.4 | 5 3 7,.4 7, 3 5.4 | 4 5 6.4 6 5 4.4 | 3 2 1.4 1 2 3.4 | 3' 2' 1'.4 1' 7 6.4 | 7 5 3.4 3 5 7.4 | 6 4 1 4 6 1' 4'.4 | 2'.4 7.4 5.4 -.4`,
      },
    },
    order: AABA,
  },

  // Echo Deck: off-beat chords and gaps in the tune for the echoes to fill.
  echo: {
    bpm: 122, root: -3, scale: 'minor', swing: 0.54, room: 0.12,
    mix: [10, -7, 7, 1.5, -0.5],
    leads: [['pizz', 72, 1.25], ['reed', 60, 0.6]],
    bass: ['dubBass', '1..1..5...8.5.3.', 1.1], comp: ['organ', '....x.......x...', 0.85, 0.09], arp: ['kalimba', 'x..x..x.x..x..x.', 0.7],
    drums: { kick: 'X.......X.....o.', rim: '....x..o....x...', hat: 'o.x.o.xoo.x.o.x.', snare: '........x.......' },
    echo: [3, 0.45, 0.5, 0.3],
    sections: {
      A: {
        chords: '1m | 1m | 4m | 1m | 6 | 7 | 1m | 5',
        mel: `1 3 5 -.10 | -.8 5 4 3.4 | 4 6 1' -.10 | -.8 5 3 1.4 | 3 3 6.4 -.8 | 4 4 7.4 -.8 | 5 5 1' 5 3 -.6 | 2.4 #7,.4 5,.4 -.4`,
      },
      B: {
        chords: '6 | 7 | 1m | 1m | 6 | 7 | 5 | 5',
        mel: `1'.6 6 3.4 -.4 | 2'.6 7 4.4 -.4 | 3'.3 1'.3 5 3.4 -.4 | -.8 5 5 1'.4 | 1' 1' 6 3 6.4 -.4 | 2' 2' 7 4 7.4 -.4 | 5 #7 2' #7 5.4 -.4 | 2' - 2' - #7.4 -.4`,
      },
    },
    order: AABA,
  },

  // Conveyor: a machine that has learned to dance.
  conveyor: {
    bpm: 128, root: 4, scale: 'minor', room: 0.06,
    mix: [6, -1.5, 6.5, 10.5, -2.5],
    leads: [['square', 60, 0.8], ['xylo', 72, 0.9]],
    bass: ['squareBass', '1.111.111.111.15', 0.9, 0.5], comp: ['stab', 'x.....x.....x...', 0.65], arp: ['square', 'x.x.x.x.x.x.x.x.', 0.3],
    drums: { kick: 'X...X...X...X...', clank: '....x..o....x.o.', hat: '..x...x...x...x.', type: 'oooooooooooooooo' },
    sections: {
      A: {
        chords: '1m | 1m | 7 | 7 | 6 | 6 | 5 | 5',
        mel: `1 1 5 1 1 5 4 3 | 1 1 5 1 3.4 1.4 | 7, 7, 4 7, 7, 4 3 2 | 7, 7, 4 7, 2.4 7,.4 | 6, 6, 3 6, 6, 3 4 5 | 6, 1 3 6 3.4 1.4 | 5, #7, 2 5 2 #7, 2 5 | #7 - #7 - 5.4 -.4`,
      },
      B: {
        chords: '4m | 1m | 4m | 1m | 6 | 7 | 1m | 5',
        mel: `4.3 6.3 1' 1'.4 6.4 | 5.3 3.3 1 5.4 -.4 | 4.3 6.3 1' 2'.4 1'.4 | 5.3 1'.3 5 3.4 -.4 | 6 6 1' 1' 3'.4 1'.4 | 7 7 2' 2' 4'.4 2'.4 | 3' 1' 5 3 5 1' 3' 1' | 2'.3 #7.3 5 2.4 -.4`,
      },
    },
    order: AABA,
  },

  // Ice Tray: bells, sleigh bells and soft seventh chords.
  ice: {
    bpm: 120, root: -1, scale: 'major', swing: 0.58, room: 0.35,
    mix: [1.5, -4, 1.5, 3, -0.5],
    leads: [['bell', 72, 1], ['celesta', 72, 1]],
    bass: ['roundBass', '1.....1.5.....3.', 0.95], comp: ['ep', '..x...x...x...x.', 0.65, 0.2], arp: ['celesta', 'x.xxx.xxx.xxx.xx', 0.4],
    drums: { kick: 'X.......X.x.....', jingle: 'x.o.x.o.x.o.x.oo', snap: '....x.......x...' },
    echo: [6, 0.3, 0.22, 0],
    sections: {
      A: {
        chords: '1maj7 | 6m7 | 2m7 | 5 | 1maj7 | 6m7 | 4/5 | 1',
        mel: `5 3 5 1' 7.4 5.4 | 6 3 6 1' 5.4 3.4 | 4 2 4 6 1'.4 6.4 | 7.3 6.3 5 2.4 -.4 | 5 3 5 1' 3'.4 2'.4 | 1' 6 3 6 1'.4 -.4 | 6 1' 4' 1' 7 2' 5' 2' | 1'.6 5 1'.4 -.4`,
      },
      B: {
        chords: '4 | 4m | 1 | 6m | 2m7 | 5 | 1 | 5',
        mel: `1'.6 6 4.4 6.4 | 1'.6 b6 4.4 b6.4 | 5 1' 3' 1' 5.4 3.4 | 6 1' 3' 1' 6.4 -.4 | 2' 1' 6 4 2' 1' 6 4 | 2' 7 5 2 4.4 2.4 | 3.3 5.3 1' 3'.4 1'.4 | 2' 7 2' 5' 2'.4 -.4`,
      },
    },
    order: AABA,
  },

  // Crumble: xylophone and tuba on tiptoe over a drop.
  crumble: {
    bpm: 138, root: -5, scale: 'minor', room: 0.12,
    mix: [9, -0.5, 7.5, 7.5, 0],
    leads: [['xylo', 72, 1], ['reed', 72, 0.55]],
    bass: ['tuba', '1...5...1...5...', 1.05], comp: ['pizz', '..x...x...x...x.', 0.85], arp: ['pizz', 'xxx.xxx.xxx.xxx.', 0.55],
    drums: { kick: 'X.......X.......', rim: '..o.x.oo..o.x.o.', tom: '..............ox', shaker: 'x.o.x.o.x.o.x.o.' },
    sections: {
      A: {
        chords: '1m | 5 | 1m | 5 | 4m | 1m | 4m/5 | 1m',
        mel: `1 5, 1 2 3 2 3.4 | 2 5, 2 3 4 3 2.4 | 3 1 3 4 5 #4 5.4 | 5 4 2 #7, 5,.4 -.4 | 4 1 4 5 6 5 6.4 | 5 1 5 3 1.4 -.4 | 4 6 1' 6 5 #7 2' #7 | 1' - 5 - 1.4 -.4`,
      },
      B: {
        chords: '6 | 3 | 4m | 1m | 6 | 3 | 5 | 5',
        mel: `3.3 1.3 6, 1.4 3.4 | 5.3 3.3 7, 3.4 5.4 | 4.3 6.3 1' 1' 6 4.4 | 3 5 1' 5 3.4 -.4 | 6 6 3 3 6 6 1'.4 | 7 7 5 5 7 7 3'.4 | 2' #7 5 #7 2' #7 5 #7 | 4' - 2' - #7.4 -.4`,
      },
    },
    order: AABA,
  },

  // Last crew standing: a very serious showdown between very silly people.
  last: {
    bpm: 144, root: 0, scale: 'minor', room: 0.12,
    mix: [4.5, -3, 8.5, 9.5, -2],
    leads: [['brass', 60, 0.85], ['organ', 72, 0.6]],
    bass: ['squareBass', '1.1.1.151.1.1.58', 0.95, 0.7], comp: ['stab', 'x..x..x.x..x..x.', 0.55], arp: ['square', 'xxxxxxxxxxxxxxxx', 0.24],
    drums: { kick: 'X..x..X.X..x..X.', snare: '....X..o....X...', hat: 'x.x.x.x.x.x.x.x.', tom: '..............oo' },
    sections: {
      A: {
        chords: '1m | 1m | 6 | 7 | 1m | 1m | 6/7 | 1m',
        mel: `1.3 1.3 3 5.4 3.4 | 5.3 4.3 3 1.4 -.4 | 6.3 6.3 5 3.4 1.4 | 7.3 7.3 6 4.4 2.4 | 1'.3 1'.3 7 5.4 3.4 | 5.3 3.3 1 5.4 1'.4 | 3' 1' 6 1' 4' 2' 7 2' | 1'.3 5.3 3 1.4 -.4`,
      },
      B: {
        chords: '4m | 1m | 7 | 3 | 4m | 1m | 5 | 5',
        mel: `1' 1' - 1' 6.4 4.4 | 1' 1' - 1' 5.4 3.4 | 2' 2' - 2' 7.4 4.4 | 3' 3' - 3' 7.4 5.4 | 6.3 4.3 1 4 6 1'.4 | 5.3 3.3 1 3 5 1'.4 | 2' #7 5 2 5 #7 2' 5' | #7.3 #7.3 #7 5.4 -.4`,
      },
    },
    order: AABA,
  },

  // Copycat: tiptoes, finger snaps, and a raised fourth that knows something.
  copycat: {
    bpm: 104, root: 2, scale: 'minor', swing: 0.655, room: 0.16,
    mix: [4.5, -5.5, 5, 3.5, 6.5],
    leads: [['pizz', 72, 1.2], ['marimba', 60, 1.1]],
    bass: ['roundBass', '1...3...5...3...', 1.05], comp: ['ep', '......x.......x.', 0.6, 0.12], arp: ['marimba', 'x...x.x...x.x...', 0.6],
    drums: { snap: '....x.......x...', hat: 'o.....x.o.....x.', kick: 'o.......o.......', rim: '..............o.' },
    sections: {
      A: {
        chords: '1m | 1m | 4m | 1m | 6 | 5 | 1m | 5',
        mel: `1 - 3 - #4 5 -.4 | -.4 5 #4 3 1 -.4 | 4 - 6 - 7 1' -.4 | -.4 1' 5 3 1 -.4 | 6 - 5 - 3 1 -.4 | 5 - 4 - 2 #7, -.4 | 1 #7, 1 3 5 #4 5.4 | #7 5 2 #7, 5, -.6`,
      },
      B: {
        chords: '4m | 4m | 1m | 1m | 6 | 4m | 5 | 5',
        mel: `- 4 6 1' - 6 4.4 | - 4 6 1' 2'.4 1'.4 | - 1 3 5 - 3 1.4 | - 1 3 5 #7.4 1'.4 | 3' - 1' - 6 3 -.4 | 1' - 6 - 4 1 -.4 | 5 #4 5 #7 2'.4 -.4 | -.8 5, #7, 2 -`,
      },
    },
    order: AABA,
  },

  // Puzzle: unhurried, with room to think.
  puzzle: {
    bpm: 92, root: 3, scale: 'major', swing: 0.56, room: 0.35,
    mix: [0.5, -3, -4, 9.5, 4.5],
    leads: [['kalimba', 72, 1.05], ['ep', 60, 1]],
    bass: ['roundBass', '1.......5...8...', 0.8], comp: ['ep', 'x.......x.......', 0.7, 0.9], arp: ['pizz', 'x.x.x.x.x.x.x.x.', 0.5],
    drums: { shaker: 'o...x...o...x...', rim: '......o.......o.', kick: 'o...............' },
    echo: [6, 0.35, 0.22, 0],
    sections: {
      A: {
        chords: '1maj7 | 4maj7 | 6m7 | 5 | 4maj7 | 3m7 | 2m7 | 5',
        mel: `5.4 3 5 1'.6 - | 6.4 4 6 3'.6 - | 1'.4 6 5 3.6 - | 2.4 5 4 2.6 - | 1 4 6 1' 6.4 4.4 | 7, 3 5 7 5.4 3.4 | 2 4 6 1' 6 4 2.4 | 5.4 2.4 5,.4 -.4`,
      },
      B: {
        chords: '6m7 | 3m7 | 4maj7 | 1maj7 | 2m7 | 3m7 | 4maj7 | 5',
        mel: `3'.6 1' 6.4 -.4 | 2'.6 7 5.4 -.4 | 1'.6 6 4.4 6.4 | 5.6 3 1.4 -.4 | 4 6 1'.4 -.4 6.4 | 5 7 2'.4 -.4 7.4 | 6 1' 3' 1' 6.4 4.4 | 5.4 7.4 2'.4 -.4`,
      },
    },
    order: AABA,
  },

  // Results: a parade for whoever is left holding the trophy.
  results: {
    bpm: 118, root: 5, scale: 'major', swing: 0.56, room: 0.18,
    mix: [1, -0.5, 7.5, 5, 0],
    leads: [['brass', 60, 0.9], ['whistle', 72, 0.8]],
    bass: ['tuba', '1...5...1.1.5...', 1.05], comp: ['stab', '..x...x...x..xx.', 0.6], arp: ['celesta', 'x.x.x.x.x.x.x.x.', 0.5], arpAlways: true,
    drums: { kick: 'X...X...X...X...', clap: '....x.......x...', snare: '..oo..o...oo..oo', open: '..x...x...x...x.' },
    sections: {
      A: {
        chords: '1 | 5 | 6m | 3m | 4 | 1 | 2m | 5',
        mel: `3.4 3 4 5.4 1'.4 | 7.4 5 6 7.4 2'.4 | 1'.4 6 7 1'.4 3'.4 | 7.6 5 3.4 -.4 | 6 6 4 6 1'.4 6.4 | 5 5 3 5 1'.4 5.4 | 4 4 2 4 6 4 1'.4 | 7.4 6.4 5.4 -.4`,
      },
      B: {
        chords: '4 | 5 | 1 | 6m | 4 | 5 | 1 | 1',
        mel: `1' 1' 6 6 4 4 6.4 | 2' 2' 7 7 5 5 7.4 | 3'.3 1'.3 5 3.4 5.4 | 1'.3 6.3 3 1.4 3.4 | 4 4 6 6 1' 1' 4'.4 | 5' 2' 7 2' 5'.4 4'.4 | 3'.3 2'.3 1' 5.4 3.4 | 1 3 5 1' -.8`,
      },
    },
    order: AABA,
  },
};

// ---- Reading the notation -------------------------------------------------------
const STEPS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const QUALITY: Record<string, number[]> = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };

export interface Note { bar: number; step: number; len: number; /** Semitones above step 1. */ semi: number }
export interface Chord { root: number; tones: number[] }
export interface Score { bars: number; notes: Note[]; /** Two chords per bar. */ chords: Chord[] }

export function read(song: Song, s: Section): Score {
  const scale = STEPS[song.scale], notes: Note[] = [];
  const bars = s.mel.split('|');
  bars.forEach((text, bar) => {
    let step = 0;
    for (const tok of text.trim().split(/\s+/)) {
      const m = /^(?:-|([#b]?)([1-7])([',]*))(?:\.(\d+))?$/.exec(tok);
      if (!m) throw new Error(`bad note ${tok}`);
      const len = Number(m[4] ?? 2);
      if (m[2]) {
        const oct = [...m[3]].reduce((n, c) => n + (c === "'" ? 12 : -12), 0);
        notes.push({ bar, step, len, semi: scale[Number(m[2]) - 1] + oct + (m[1] === '#' ? 1 : m[1] === 'b' ? -1 : 0) });
      }
      step += len;
    }
    if (step !== 16) throw new Error(`bar ${bar + 1} has ${step} steps: ${text}`);
  });
  const chords = s.chords.split('|').flatMap((text) => {
    const two = text.trim().split('/').map((c) => {
      const m = /^([1-7])(.*)$/.exec(c);
      if (!m || !QUALITY[m[2]]) throw new Error(`bad chord ${c}`);
      const root = scale[Number(m[1]) - 1];
      return { root, tones: QUALITY[m[2]].map((q) => (root + q) % 12) };
    });
    return [two[0], two[1] ?? two[0]];
  });
  if (chords.length !== bars.length * 2) throw new Error('chords and melody differ in length');
  return { bars: bars.length, notes, chords };
}

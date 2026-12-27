/**
 * Every number worth tuning lives here. Times are in seconds, distances in tiles.
 * Values marked (page) come straight from the concept page.
 */
export const RULES = {
  // --- Moving -------------------------------------------------------------
  /** How long one hop takes in the air. */
  hopTime: 0.14,
  /** Time between hops while the stick is held. */
  hopRepeat: 0.205,
  /** Extra pause before the FIRST repeat, so a tap is always exactly one hop. */
  hopFirstRepeat: 0.07,
  /** A push made while the crew is busy is remembered this long. */
  // As long as the longest thing that keeps a crew busy (a shove), so no quick tap gets lost.
  inputBuffer: 0.2,
  /** After an aimed clone, a stick that is still held rests this long before it walks the crew. */
  aimRest: 0.4,
  /** When a HELD stick would walk a clone into a hole, the crew teeters this long first. A fresh push never waits. */
  teeterTime: 0.24,

  // --- Cloning ------------------------------------------------------------
  /** Bodies per crew at the start (page: 1). */
  startClones: 1,
  /** Most bodies in one crew (page: 6). */
  maxClones: 6,
  /** Seconds to charge a new clone (page: 3). */
  chargeTime: 3,
  /**
   * Extra seconds of charge for each body past the third. Not needed: computer crews that stop at four or five hold their own
   * against crews of six, because big crews turn slowly and drop more. Matches last as long with 0 as with 0.5.
   */
  chargePerExtra: 0,
  /** A new clone is see-through for this long and cannot hold a plate yet. */
  setTime: 0.45,

  // --- Shoving ------------------------------------------------------------
  shoveTime: 0.2,
  shoveCooldown: 0.55,
  /** How long a shoved clone takes to slide back one tile. */
  shovedTime: 0.18,

  // --- Falling ------------------------------------------------------------
  /** The whole crew freezes in shock (page: 0.5). */
  freezeTime: 0.5,
  /** Wait before a wiped-out crew returns with one body (page: 2). */
  respawnTime: 2,
  /** A returning body cannot be shoved for this long. */
  protectTime: 1.2,

  // --- Patterns and scoring -----------------------------------------------
  /** Patterns lit at once (page: 2). */
  patterns: 2,
  /** Seconds every plate must be covered (page: 1). */
  holdTime: 1,
  /**
   * Points to win (page: 20). Right for four crews: three matches in four end on points, after about 190 s.
   * Fewer crews get in each other's way less and were done in 100 to 145 s, so every empty seat adds a few points: 20, 23, 26.
   * Only the standard target grows; a target chosen in the house rules is taken as it is.
   */
  winScore: 20,
  perEmptySeat: 3,
  /** Match length in seconds (page: 240). */
  matchTime: 240,
  /** If the clock runs out on a tie, the next lock that breaks it wins. After this long it is a shared win. */
  overtime: 60,

  // --- Arena rules ----------------------------------------------------------
  /** Conveyor: seconds between belt steps, and how long a step takes. */
  // Was 1.5. At that pace a third to half of all Conveyor matches ran out the clock, with 3.0-3.5 locks a minute against 5-7
  // elsewhere: nobody could line up beside a belt before it moved again. 3, with a gap in each long belt to rest on
  // and open floor above and below, gives about 5 locks a minute, and one four-crew match in seven reaches the clock.
  beltEvery: 3,
  beltTime: 0.4,
  /** Ice Tray: seconds per tile while sliding. */
  iceStep: 0.085,
  /** Crumble: landings a tile survives, shake before it drops, time until it grows back. */
  // Was 4 landings and 0.7 s. Crews of six wore the floor out so fast that Last crew standing was over in 34 s, with only one
  // fall in four caused by a rival. Six landings give rounds of about 50 s. A shake of 0.7 s was shorter than seeing it and hopping off.
  crumbleHits: 6,
  crumbleShake: 0.9,
  crumbleRegrow: 9,

  // --- Last crew standing ---------------------------------------------------
  lastStartClones: 6,
  /** Outer tiles start to drop after this long, then one ring step every shrinkEvery seconds. */
  shrinkStart: 30,
  shrinkEvery: 1.1,
  shrinkWarn: 1.4,
  /** Rounds a crew must win. */
  lastRounds: 2,

  // --- Copycat --------------------------------------------------------------
  /** Everyone starts with this many look-alikes. */
  copycatStartClones: 2,
  /** Real colours flash for this long after a lock. */
  revealTime: 1.3,
};
export type Rules = typeof RULES;

export const TICK_RATE = 60;

/** Online play. Steps and ticks are 1/60 s. */
export const NET = {
  /** Goes up whenever the rules or the messages change, so two different versions never try to play together. */
  version: 1,
  /** Steps of each guest the host likes to have in hand. More means fewer hiccups on a shaky line, but a longer wait before others see a move. */
  spare: 1,
  /** A guest stops and waits when this many of its steps are unanswered (0.6 s). */
  maxAhead: 36,
  /** With more steps than this waiting, the host skips the ones in which nothing changed. */
  pile: 10,
  /** When a guest goes quiet its crew keeps doing the last thing for this long, then stands still. */
  holdOn: 15,
  /** A guest this far behind gets the whole match at once instead of tick by tick. */
  longGap: 90,
  /** Guests take a push that is younger than this for a tap. Held longer, it counts as walking. */
  tap: 14,
  /** How often both sides check that they play the same match. */
  checkEvery: 60,
  /** Door number of a game on the home network. */
  port: 5210,
  /** Nothing heard for this many seconds: the other side is gone. */
  silence: 10,

  /**
   * Internet games only. Free public servers that carry one short, encrypted hello between two players; after that they talk
   * to each other directly. Three, so it still works when one is down. No account needed.
   */
  meeting: ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'],
  /** Tells each player their own internet address. Add a TURN server here to also connect the few networks that allow no direct line. */
  ice: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }] as { urls: string[]; username?: string; credential?: string }[],
};

/** The four crews, in the order of the concept page. */
export const CREWS = [
  { name: 'Fins', color: '#1ba6e6', ui: '#0077b0', text: '#ffffff', pad: '#7fcbee' },
  { name: 'Ears', color: '#ec1484', ui: '#d10f74', text: '#ffffff', pad: '#f79cca' },
  { name: 'Bobbles', color: '#ffcb12', ui: '#ffcf00', text: '#15162a', pad: '#ffe08a' },
  { name: 'Top Hats', color: '#1d1d22', ui: '#24242c', text: '#ffffff', pad: '#85859a' },
] as const;

export const PALETTE = {
  plate: '#2dff7a', wall: '#ff5a2c', tile: '#f1efea', pillar: '#c3c1cd', ink: '#15162a', yellow: '#ffcf00', copycat: '#b9a7e8',
};

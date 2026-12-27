import type { BotLevel } from '../ai/bot';
import { CREWS, RULES } from '../config';
import { deviceName, keyNames, type DeviceId, type Nav } from '../input/devices';
import { ARENAS, arenaById } from '../sim/arenas';
import { CHAPTERS, PUZZLES } from '../sim/puzzles';
import { Focus, h } from '../ui/dom';
import type { App, Screen } from './app';
import { MatchScreen, type MatchSetup, type Result, type Seat, type Stats } from './match';
import { onlineMenu } from './online';
import { PuzzleScreen } from './puzzle';
import { houseRules, resetRules, save, settings } from './settings';
import { TutorialScreen } from './tutorial';

/** Only there in the Windows version (desktop/). */
const desktop = (window as unknown as { desktop?: { fullScreen(): void; quit(): void } }).desktop;

export const focusFor = (app: App) => new Focus((s) => app.audio.ui(s));
export const button = (f: Focus, label: string, ok: (n?: Nav) => void, cls = '') => f.add({ el: h(`button.btn${cls}`, null, label), ok });

/** The keys that join, drawn as keys: a lone full stop is easy to miss. */
export const joinKeys = () => [h('kbd', null, 'F'), ' ', h('kbd', null, '.'), ' or ', h('kbd', null, 'A')];

/** A row with a value: left and right change it, OK goes to the next value. */
function option<T>(f: Focus, label: string, values: readonly T[], get: () => T, set: (v: T) => void, show: (v: T) => string = String): HTMLElement {
  const val = h('span.val');
  const turn = (d: number, wrap = false) => {
    let i = values.indexOf(get());
    if (i < 0) i = 0;
    i = wrap ? (i + d + values.length) % values.length : Math.min(values.length - 1, Math.max(0, i + d));
    set(values[i]);
    draw();
  };
  const draw = () => { val.textContent = show(get()); };
  const arrow = (d: -1 | 1) => h('button.arrow', { tabIndex: -1, 'aria-label': d < 0 ? 'Less' : 'More', onclick: (e: Event) => { e.stopPropagation(); f.sound('move'); turn(d); } }, d < 0 ? '◀' : '▶');
  const el = h('div.option', null, h('span', null, label), h('span.pick', null, arrow(-1), val, arrow(1)));
  draw();
  return f.add({ el, ok: () => turn(1, true), side: (d) => turn(d) });
}

// ---- Title ----------------------------------------------------------------------------
export function titleScreen(app: App): Screen {
  const f = focusFor(app);
  app.audio.music('menu');
  app.audio.intensity(0);
  const logo = h('h1.logo', { 'aria-label': 'Clonez' });
  [...'Clonez'].forEach((c, i) => logo.append(h('span', { style: `--i:${i};--c:${['#1ba6e6', '#ec1484', '#ffcf00', '#24242c', '#1ba6e6', '#ec1484'][i]}` }, c)));
  const learn = button(f, 'Learn to play', () => app.show(new TutorialScreen(app)));
  const play = button(f, 'Party game', () => app.show(lobby(app)), '.main');
  const el = h('div.screen.title', null, logo, h('p.tagline', null, 'One stick. All of your clones.'),
    h('nav', null, play, button(f, 'One big crew', () => app.show(puzzleSelect(app))), button(f, 'Play online', () => app.show(onlineMenu(app))), learn, button(f, 'Settings', () => app.openOverlay(settingsMenu(app))),
      button(f, 'Full screen', () => toggleFull()), desktop ? button(f, 'Quit', () => desktop.quit()) : null),
    h('p.foot', null, settings.learned ? 'Keyboard, controllers and mouse all work here.' : 'New here? Learn to play takes about three minutes.'));
  if (!settings.learned) learn.classList.add('fresh');
  f.set(settings.learned ? 1 : 0, false);
  return { el, backdrop: true, nav: (n) => void f.nav(n) };
}
/** So a game can also be paused with nothing but a mouse. */
export const pauseButton = (pause: () => void): HTMLElement => h('button.btn.pausebutton', { tabIndex: -1, 'aria-label': 'Pause', title: 'Pause (Esc)', onclick: pause }, '❚❚');

export function toggleFull(): void {
  if (desktop) { desktop.fullScreen(); return; }
  try { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen()
    // Where the browser allows it, Esc still pauses the game in full screen. Holding Esc leaves full screen.
    .then(() => (navigator as any).keyboard?.lock?.(['Escape'])).catch(() => {}); } catch { /* not allowed here */ }
}

// ---- Who is playing -------------------------------------------------------------------
const seats: Seat[] = [0, 1, 2, 3].map((look) => ({ device: null, look }));

/** Controllers that are gone give their place back. */
const dropMissing = (app: App) => { for (const s of seats) if (s.device && !app.devices.connected(s.device)) s.device = null; };

/** One crew in the lobby. `device` is set when this machine steers it. */
export function seatCard(app: App, s: { look: number; joined: boolean; device: DeviceId | null; title: string; small: string; join(): void; swap(d: -1 | 1): void; leave(): void }): HTMLElement {
  const k = CREWS[s.look], keys = s.device ? keyNames(s.device) : null;
  const small = (text: string, label: string, run: () => void) => h('button.arrow', { tabIndex: -1, 'aria-label': label, onclick: (e: Event) => { e.stopPropagation(); run(); } }, text);
  return h('div.seat' + (s.joined ? '.in' : ''), { style: `--c:${k.ui};--t:${k.text}`, onclick: () => { if (!s.joined) s.join(); } },
    h('img', { src: app.view.portrait(s.look, 320, s.joined ? { armUp: 0.95, mouth: 0.8 } : { armUp: 0.05, mouth: 0, blink: 1 }), alt: '' }),
    h('b', null, k.name),
    s.joined ? h('span.dev', null, s.title, h('small', null, s.small)) : h('span.dev', null, 'Join: ', ...joinKeys(), h('small', null, 'or a computer plays')),
    keys && h('span.keys', null, `Move ${keys.move}`, h('br'), 'Clone ', h('kbd', null, keys.clone), '  shove ', h('kbd', null, keys.shove)),
    s.device && h('span.swap', null, small('◀', 'Previous crew', () => s.swap(-1)), ' crew ', small('▶', 'Next crew', () => s.swap(1)), small('✕', 'Leave', () => s.leave())));
}

function lobby(app: App): Screen {
  app.audio.music('menu');
  dropMissing(app);
  const row = h('div.seats');
  const note = h('p.foot');
  const go = h('button.btn.main', { onclick: () => next() }, 'Choose a game');
  const back = h('button.btn.small', { onclick: () => { app.audio.ui('back'); app.show(titleScreen(app)); } }, 'Back');
  const humans = () => seats.filter((s) => s.device).length;
  const join = (d: DeviceId, at?: number) => {
    if (seats.some((s) => s.device === d)) return;
    const s = at !== undefined && !seats[at].device ? seats[at] : seats.find((q) => !q.device);
    if (!s) return;
    s.device = d;
    app.audio.ui('join');
    app.devices.rumble(d, 0.5, 120);
    draw();
  };
  const leave = (s: Seat) => { s.device = null; app.audio.ui('leave'); draw(); };
  const next = () => { if (!humans()) join(app.devices.last); app.audio.ui('ok'); app.show(setupScreen(app)); };
  const swap = (i: number, d: number) => {
    // Trade crews with a seat nobody has taken, so two people never fight over one crew.
    const free = seats.filter((s, k) => k === i || !s.device).map((s) => s.look).sort();
    const s = seats[i], want = free[(free.indexOf(s.look) + d + free.length) % free.length];
    const other = seats.find((o) => o.look === want)!;
    other.look = s.look;
    s.look = want;
    app.audio.ui('move');
    draw();
  };
  const draw = () => {
    let p = 0;
    row.replaceChildren(...seats.map((s, i) => seatCard(app, {
      look: s.look, joined: !!s.device, device: s.device, title: s.device ? `Player ${++p}` : '', small: s.device ? deviceName(s.device) : '',
      join: () => { const kb = (['kb1', 'kb2'] as const).find((d) => !seats.some((q) => q.device === d)); if (kb) join(kb, i); }, swap: (d) => swap(i, d), leave: () => leave(s),
    })));
    go.classList.toggle('on', humans() > 0);
    note.textContent = humans() ? 'Everyone in? Press the same key again to go on. Left and right change your crew.' : 'To join, press F on the left of the keyboard, the full stop on the right, or A on a controller.';
  };
  draw();
  return {
    el: h('div.screen.lobby', null, h('h2', null, 'Who is playing?'), row, h('div.row', null, back, go), note), backdrop: true,
    nav(n) {
      const i = seats.findIndex((s) => s.device === n.device);
      if (n.kind === 'ok' || (n.kind === 'start' && i >= 0 && n.device.startsWith('pad'))) { if (i < 0) join(n.device); else next(); }
      else if (n.kind === 'back') { if (i >= 0) leave(seats[i]); else { app.audio.ui('back'); app.show(titleScreen(app)); } }
      else if (n.kind === 'start') { app.audio.ui('back'); app.show(titleScreen(app)); }
      else if (i >= 0 && (n.kind === 'left' || n.kind === 'right')) swap(i, n.kind === 'left' ? -1 : 1);
    },
    onUnplug(d) { const s = seats.find((q) => q.device === d); if (s) leave(s); },
  };
}

// ---- What to play ----------------------------------------------------------------------
const MODES = [
  { id: 'classic', name: 'Cover the plates', text: 'Cover a glowing pattern for one second to score.' },
  { id: 'last', name: 'Last crew standing', text: 'Six bodies each, no new ones. Last crew on the floor wins.' },
  { id: 'copycat', name: 'Copycat', text: 'All crews look the same. Find out which ones are yours.' },
] as const;
const LEVELS: BotLevel[] = ['easy', 'normal', 'hard'];
const levelName = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export function playing(): Seat[] {
  const people = seats.filter((s) => s.device);
  const total = Math.max(settings.crews, people.length, 2);
  const cpu = seats.filter((s) => !s.device);
  // Keep the seat order, and let computers fill what is left.
  const used = new Set([...people, ...cpu.slice(0, total - people.length)]);
  return seats.filter((s) => used.has(s)).map((s) => ({ ...s }));
}

/** An online room chooses its game on the same screen. */
export interface Room { people: number; start(m: Omit<MatchSetup, 'seats'>, crews: number): void; back(): void }

export function setupScreen(app: App, room?: Room): Screen {
  app.audio.music('menu');
  if (!room) dropMissing(app);
  const players = room?.people ?? seats.filter((s) => s.device).length;
  const f = focusFor(app);
  const text = h('p.modetext'), about = h('p.arenatext');
  const start = () => {
    const arena = settings.arena === 'any' ? ARENAS[Math.floor(Math.random() * ARENAS.length)].id : settings.arena;
    app.audio.ui('start');
    const game = { mode: settings.mode, arena, level: settings.level, rules: houseRules() };
    if (room) { room.start(game, settings.crews); return; }
    app.show(new MatchScreen(app, { ...game, seats: playing() }));
    app.devices.letGo();
  };
  const back = () => { app.audio.ui('back'); if (room) room.back(); else app.show(lobby(app)); };
  const startBtn = button(f, 'Start', start, '.main');
  const modes = MODES.map((m) => f.add({ el: h('button.card.mode', null, m.name), ok: () => { settings.mode = m.id; save(); mark(); preview(); } }));
  const arenas = [...ARENAS.map((a) => ({ id: a.id as string, name: a.name, bg: a.background })), { id: 'any', name: 'Surprise me', bg: '#24242c' }].map((a) => ({
    id: a.id, el: f.add({ el: h('button.card.arena', { style: `--c:${a.bg};--t:${a.id === 'echo' ? '#15162a' : '#fff'}` }, a.name), ok: () => { settings.arena = a.id; save(); mark(); preview(); } }),
  }));
  const mark = () => {
    modes.forEach((m, i) => m.classList.toggle('sel', MODES[i].id === settings.mode));
    arenas.forEach((a) => a.el.classList.toggle('sel', a.id === settings.arena));
    text.textContent = MODES.find((m) => m.id === settings.mode)!.text;
    about.textContent = settings.arena === 'any' ? 'A different arena each time.' : arenaById(settings.arena).rule;
  };
  const preview = () => app.setBackdrop(settings.arena === 'any' ? ARENAS[Math.floor(Math.random() * ARENAS.length)].id : settings.arena, settings.mode);
  mark();
  preview();
  const people = Math.max(2, players);
  if (settings.crews < people) settings.crews = people;
  const el = h('div.screen.setup', null,
    h('div.panel', null, h('h2', null, 'Choose a game'), h('div.modes', null, ...modes), text, h('div.arenas', null, ...arenas.map((a) => a.el)), about,
      option(f, 'Crews', [2, 3, 4].filter((n) => n >= people), () => settings.crews, (v) => { settings.crews = v; save(); }, (v) => { const c = v - players; return c > 0 ? `${v}  (${c} computer${c > 1 ? 's' : ''})` : String(v); }),
      option(f, 'Computer skill', LEVELS, () => settings.level, (v) => { settings.level = v; save(); }, (v) => levelName[v]),
      h('div.row', null, button(f, 'Back', back, '.small'), button(f, 'House rules', () => app.openOverlay(rulesMenu(app)), '.small'), startBtn)));
  return {
    el, backdrop: true, nav: (n) => { if (n.kind === 'back') back(); else if (n.kind === 'start') { if (n.device.startsWith('pad')) start(); else back(); } else f.nav(n); },
    onUnplug: (d) => { if (!room && seats.some((s) => s.device === d)) { app.audio.ui('leave'); app.show(setupScreen(app)); } },
  };
}

// ---- Overlays --------------------------------------------------------------------------
export function overlay(app: App, f: Focus, title: string, kids: (HTMLElement | false | null)[], close: () => void = () => app.closeOverlay()): Screen {
  return { el: h('div.overlay', null, h('div.panel', null, h('h2', null, title), ...kids)), nav: (n) => { if (n.kind === 'back' || n.kind === 'start') { app.audio.ui('back'); close(); } else f.nav(n); } };
}

function rulesMenu(app: App): Screen {
  const f = focusFor(app);
  const opt = <K extends 'winScore' | 'minutes' | 'maxClones' | 'charge'>(label: string, k: K, v: number[], show?: (n: number) => string) => option(f, label, v, () => settings[k], (x) => { settings[k] = x; save(); }, show);
  // The standard value is always one of the choices, whatever config.ts says.
  const list = (standard: number, ...v: number[]) => [...new Set([standard, ...v])].sort((a, b) => a - b);
  return overlay(app, f, 'House rules', [
    opt('Points to win', 'winScore', list(RULES.winScore, 10, 15, 20, 30, 40), (n) => (n === RULES.winScore ? `Standard: ${n} to ${n + 2 * RULES.perEmptySeat}` : String(n))), opt('Time limit', 'minutes', list(RULES.matchTime / 60, 2, 3, 4, 5, 8), (n) => `${n} minutes`),
    opt('Biggest crew', 'maxClones', list(RULES.maxClones, 3, 4, 5, 6), (n) => `${n} bodies`), opt('New clone every', 'charge', list(RULES.chargeTime, 1.5, 2, 3, 4, 5), (n) => `${n} seconds`),
    h('div.row', null, button(f, 'Back to standard', () => { resetRules(); app.closeOverlay(); app.openOverlay(rulesMenu(app)); }, '.small'), button(f, 'Done', () => app.closeOverlay(), '.main')),
  ]);
}

export function settingsMenu(app: App): Screen {
  const f = focusFor(app);
  const ten = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const bar = (n: number) => (n ? '▮'.repeat(n) + '▯'.repeat(10 - n) : 'Off');
  const set = <K extends keyof typeof settings>(k: K) => (v: (typeof settings)[K]) => { settings[k] = v; save(); app.applySettings(); };
  return overlay(app, f, 'Settings', [
    option(f, 'Music', ten, () => settings.music, set('music'), bar), option(f, 'Sounds', ten, () => settings.sfx, (v) => { set('sfx')(v); app.audio.ui('ok'); }, bar),
    option(f, 'Picture', ['high', 'low'] as const, () => settings.quality, (v) => { set('quality')(v); app.view.setQuality(v); }, (v) => (v === 'high' ? 'Best looking' : 'Fastest')),
    option(f, 'Screen shake', [false, true], () => settings.calm, set('calm'), (v) => (v ? 'Off' : 'On')),
    button(f, 'Full screen on or off', toggleFull, '.small'), button(f, 'Done', () => app.closeOverlay(), '.main'),
  ]);
}

export function controlsMenu(app: App): Screen {
  const f = focusFor(app);
  const sony = (['pad0', 'pad1', 'pad2', 'pad3'] as const).some((d) => app.devices.connected(d) && keyNames(d).clone === '✕');
  const row = (...c: string[]) => h('tr', null, ...c.map((t, i) => h(i ? 'td' : 'th', null, t)));
  return overlay(app, f, 'Controls', [
    h('table', null, row('', 'Move', 'Clone', 'Shove'), row('Keyboard left', 'W A S D', 'F or Space', 'G or E'), row('Keyboard right', 'Arrow keys', '. or Num 1', '/ or Num 2'), sony ? row('Controller', 'Stick or cross', '✕, R1 or R2', '□, ○, L1 or L2') : row('Controller', 'Stick or cross', 'A, RB or RT', 'X, B, LB or LT')),
    h('p', null, 'Clone: point to a side and press. Or hold it, choose a side, and let go. Pause: Esc or P, or Start on a controller.'),
    button(f, 'Done', () => app.closeOverlay(), '.main'),
  ]);
}

export function pauseMenu(app: App, o: { note: string; restart: () => void; quit?: () => void; extra?: { label: string; run: () => void } }): Screen {
  const f = focusFor(app);
  app.audio.duck(true);
  // Whoever was aiming a clone starts over. Letting go during the break must not stamp one.
  const game = app.screen as unknown as { sim?: { crews: { aiming: boolean; ghost: unknown }[] }; setup?: MatchSetup; pair?: DeviceId[] } | null;
  for (const c of game?.sim?.crews ?? []) { c.aiming = false; c.ghost = null; }
  const note = h('p', { hidden: !o.note }, o.note);
  const used = [...(game?.setup?.seats.map((q) => q.device) ?? []), ...(game?.pair ?? [])];
  const missing = new Set<DeviceId>();
  const gone = (d: DeviceId) => { missing.add(d); note.textContent = `${deviceName(d)} is unplugged. Plug it back in and press a button.`; note.hidden = false; };
  for (const d of used) if (d && !app.devices.connected(d)) gone(d);
  const s = overlay(app, f, 'Paused', [
    note, button(f, 'Carry on', () => app.closeOverlay(), '.main'), o.extra ? button(f, o.extra.label, o.extra.run) : null, button(f, 'Start again', o.restart),
    button(f, 'Controls', () => app.openOverlay(controlsMenu(app))), button(f, 'Settings', () => app.openOverlay(settingsMenu(app))), button(f, 'Leave', o.quit ?? (() => app.show(titleScreen(app)))),
  ]);
  s.leave = () => { app.audio.duck(false); app.devices.letGo(); };
  s.onUnplug = (d) => { if (used.includes(d)) gone(d); };
  s.update = () => {
    for (const d of missing) if (app.devices.connected(d)) { missing.delete(d); note.textContent = `${deviceName(d)} is back.`; }
  };
  return s;
}

// ---- Results ----------------------------------------------------------------------------
const AWARDS: { key: keyof Stats; text: (n: number) => string }[] = [
  { key: 'falls', text: (n) => `Found ${n} holes` }, { key: 'knockouts', text: (n) => `Pushed ${n} off the edge` }, { key: 'bumps', text: (n) => `Hugged walls ${n} times` },
  { key: 'locks', text: (n) => `Locked ${n} patterns` }, { key: 'hits', text: (n) => `Landed ${n} shoves` }, { key: 'clones', text: (n) => `Stamped ${n} clones` }, { key: 'hops', text: (n) => `Hopped ${n} times` },
];
/** Each crew gets the award it stands out in the most. */
function awards(stats: Stats[]): string[] {
  const out: string[] = stats.map(() => '');
  const all = AWARDS.flatMap((a) => { const mean = stats.reduce((s, q) => s + q[a.key], 0) / stats.length; return stats.map((s, i) => ({ a, i, n: s[a.key], v: mean ? s[a.key] / mean : 0 })); }).filter((x) => x.n > 1).sort((p, q) => q.v - p.v);
  const used = new Set<string>();
  for (const x of all) if (!out[x.i] && !used.has(x.a.key)) { out[x.i] = x.a.text(x.n); used.add(x.a.key); }
  return out;
}

/** Online only the host chooses what comes next. Without `again` this machine waits for that. */
export interface After { again?: (arena: string) => void; change?: () => void; leave: () => void }

export function resultsScreen(app: App, setup: MatchSetup, r: Result, net?: After): Screen {
  const f = focusFor(app);
  app.audio.music('results');
  app.audio.intensity(0);
  const aw = awards(r.stats);
  const order = r.score.map((_, i) => i).sort((a, b) => Number(r.winners.includes(b)) - Number(r.winners.includes(a)) || r.score[b] - r.score[a]);
  const names = r.winners.map((w) => CREWS[setup.seats[w].look].name);
  const again = (arena: string) => { app.audio.ui('start');
    if (net) { net.again?.(arena); return; }
    // A controller that has gone since then is played by the computer.
    const now = setup.seats.map((s) => ({ ...s, device: s.device && app.devices.connected(s.device) ? s.device : null }));
    app.show(new MatchScreen(app, { ...setup, seats: now, arena }));
    app.devices.letGo();
  };
  const change = () => { if (net) net.change?.(); else app.show(setupScreen(app)); };
  const next = ARENAS[(ARENAS.findIndex((a) => a.id === setup.arena) + 1) % ARENAS.length];
  const max = Math.max(1, ...r.score);
  const el = h('div.screen.results', null,
    h('h2', null, names.length ? `${names.join(' and ')} ${names.length > 1 ? 'share it' : 'win'}!` : 'Nobody wins!'),
    h('div.podium', null, ...order.map((i, place) => {
      const k = CREWS[setup.seats[i].look], won = r.winners.includes(i);
      return h('div.place' + (won ? '.won' : ''), { style: `--c:${k.ui};--t:${k.text};--h:calc(var(--u) * ${(1.6 + 5.4 * (r.score[i] / max)).toFixed(2)});--i:${place}` },
        h('img', { src: app.view.portrait(setup.seats[i].look, 320, won ? { armUp: 1, mouth: 0.9 } : { armUp: 0.05, mouth: 0.1 }), alt: '' }),
        h('div.block', null, h('b', null, r.score[i]), h('span', null, `${k.name} (${r.tags[i]})`), h('small', null, aw[i])));
    })),
    h('div.row', null, ...(net && !net.again ? [h('p.foot', null, 'The host is choosing what comes next.')] : [button(f, 'Play again', () => again(setup.arena), '.main'), button(f, `Next: ${next.name}`, () => again(next.id)), button(f, 'Change game', change)]),
      button(f, net ? 'Leave' : 'Main menu', () => (net ? net.leave() : app.show(titleScreen(app))))));
  // Ignore the first moment, so nobody skips the results by mashing.
  let open = 0;
  return { el, backdrop: true, update: (dt) => { open += dt; }, nav: (n) => { if (open < 0.7) return; if (n.kind === 'back') { app.audio.ui('back'); change(); } else if (n.kind !== 'start') f.nav(n); } };
}

// ---- One big crew ---------------------------------------------------------------------------
/** Who steers: the first one left and right, the second one up and down. One entry means one person does both. */
let pair: DeviceId[] = [];

/** Asks who steers what, then calls `done`. */
function pairMenu(app: App, first: DeviceId, done: () => void, label: string): Screen {
  const f = focusFor(app);
  let who: DeviceId[] = pair.length ? [...pair] : [first];
  const halves = h('div.pair.ask'), note = h('p');
  const go = h('button.btn.main.on', { onclick: () => finish() });
  const other = h('button.btn.small', { onclick: () => swap() }, 'Swap');
  const close = () => { app.audio.ui('back'); app.closeOverlay(); };
  const finish = () => { app.audio.ui('ok'); pair = who; app.closeOverlay(); done(); };
  const join = (d: DeviceId) => { if (who.length < 2 && !who.includes(d)) { who.push(d); app.audio.ui('join'); app.devices.rumble(d, 0.5, 120); draw(); } };
  const swap = () => { if (who.length === 2) { who.reverse(); app.audio.ui('move'); draw(); } };
  const draw = () => {
    const half = (i: number, what: string) => {
      const d = who[i];
      return h('div.half' + (d ? '.in' : '.item'), { onclick: () => { if (!d) { const k = (['kb1', 'kb2'] as const).find((q) => !who.includes(q)); if (k) join(k); } } },
        h('b', null, what), d ? h('span', null, `Player ${i + 1}: ${deviceName(d)}`) : h('span', null, 'Player 2: press ', ...joinKeys()));
    };
    halves.replaceChildren(half(0, '◀ ▶'), half(1, '▲ ▼'));
    go.textContent = who.length === 2 ? label : 'Play alone';
    other.hidden = who.length < 2;
    note.textContent = who.length === 2 ? 'Left and right swap the two jobs.' : 'Best with two people, each with their own keys or controller. Alone, you steer both ways.';
  };
  draw();
  const s = overlay(app, f, 'Who steers what?', [halves, note, h('div.row', null, h('button.btn.small', { onclick: close }, 'Back'), other, go)]);
  s.nav = (n) => {
    const i = who.indexOf(n.device);
    if (n.kind === 'ok') { if (i < 0 && who.length < 2) join(n.device); else finish(); }
    else if (n.kind === 'start') close();
    else if (n.kind === 'back') { if (i === 1) { who.pop(); app.audio.ui('leave'); draw(); } else close(); }
    else if (n.kind === 'left' || n.kind === 'right') swap();
  };
  s.onUnplug = (d) => { if (!who.includes(d)) return; who = who.filter((q) => q !== d); if (who.length) draw(); else close(); };
  return s;
}

export function puzzleSelect(app: App, at?: number): Screen {
  app.audio.music('menu');
  const f = focusFor(app);
  const info = h('span');
  pair = pair.filter((d) => app.devices.connected(d));
  const draw = () => { info.textContent = pair.length === 2 ? `◀ ▶ ${deviceName(pair[0])}     ▲ ▼ ${deviceName(pair[1])}` : pair.length ? `Alone: ${deviceName(pair[0])}` : 'Who steers what?'; };
  draw();
  const play = (i: number, n?: Nav) => {
    const go = () => { app.audio.ui('start'); app.show(new PuzzleScreen(app, i, [pair[0], pair[1] ?? pair[0]])); };
    if (pair.length) go(); else app.openOverlay(pairMenu(app, n?.device ?? app.devices.last, go, 'Start'));
  };
  const total = PUZZLES.reduce((s, _, i) => s + (settings.stars[i] ?? 0), 0);
  let first = -1;
  const groups = CHAPTERS.map((c) => h('section', null, h('h3', null, c.name), h('div.grid', null, ...PUZZLES.slice(c.from, c.from + c.count).map((p, k) => {
    const i = c.from + k, s = settings.stars[i] ?? 0;
    if (first < 0 && !s) first = i;
    return f.add({ el: h('button.card.puzzle' + (s ? '.done' : ''), { style: `--c:${p.arena.background};--t:${p.arena.background === '#ffd21f' ? '#15162a' : '#fff'}`, title: p.name }, h('b', null, i + 1), h('span', null, p.name), h('small', null, '★'.repeat(s) + '☆'.repeat(3 - s))), ok: (n) => play(i, n) });
  }))));
  const back = () => { app.audio.ui('back'); app.show(titleScreen(app)); };
  const el = h('div.screen.puzzles', null, h('div.panel.wide', null, h('div.head', null, h('h2', null, 'One big crew'), h('span.total', null, `★ ${total} / ${PUZZLES.length * 3}`)),
    h('p', null, 'You share every clone. One player steers left and right, the other up and down.'), h('div.chapters', null, ...groups),
    h('div.row', null, button(f, 'Back', back, '.small'), f.add({ el: h('button.btn.small', null, info), ok: (n) => app.openOverlay(pairMenu(app, n?.device ?? app.devices.last, draw, 'Done')) }))));
  queueMicrotask(() => f.set(at ?? Math.max(0, first), false));
  return {
    el, backdrop: true, nav(n) { if (n.kind === 'back' || n.kind === 'start') back(); else f.nav(n); },
    onUnplug(d) { pair = pair.filter((q) => q !== d); draw(); },
  };
}

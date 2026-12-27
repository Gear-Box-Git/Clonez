/** Online play on screen: opening a game, joining one, the room where everybody waits, and the matches. */
import { Bot, type BotLevel } from '../ai/bot';
import { deviceName, type DeviceId, type Nav } from '../input/devices';
import { CODE_LENGTH, CODE_LETTERS, CodeHost, canMeet, joinAddress, joinCode, lanDoor, LanHost, listeners, newCode, randomId, type LanGame, type Link } from '../net/link';
import { GuestPlay, HostPlay, type FramePacket, type SnapPacket } from '../net/play';
import { cleanName, GuestRoom, HOST, HostRoom, NAME_LENGTH, VERSION, type MatchInfo, type RoundInfo, type SeatView } from '../net/room';
import { Sim } from '../sim/sim';
import { NO_INPUT } from '../sim/types';
import { Focus, h } from '../ui/dom';
import type { App, Screen } from './app';
import { MatchScreen, noStats, simOptions, type Live, type MatchSetup, type Result, type Stats } from './match';
import { button, controlsMenu, focusFor, joinKeys, overlay, resultsScreen, seatCard, settingsMenu, setupScreen, titleScreen } from './menus';
import { save, settings } from './settings';

/** The same for as long as the game runs, so a host knows us again after a dropped line. */
const TOKEN = randomId();

/** The room this machine is in, with its doors. */
let room: HostRoom | GuestRoom | null = null;
let internet: CodeHost | null = null, lan: LanHost | null = null, meets = false;
function leaveRoom(): void {
  room?.close(); internet?.close(); lan?.close();
  room = internet = lan = null;
}
addEventListener('pagehide', leaveRoom);

// ---- Text fields ---------------------------------------------------------------------------
/** A field for a few letters. Keyboard and mouse type into it; a controller picks from a sheet of letters. */
function field(app: App, f: Focus, label: string, o: { value: string; most: number; hint: string; letters: string; tidy(s: string): string; change(s: string): void; enter?(): void }): HTMLElement {
  const input = h<'input'>('input', { type: 'text', maxlength: String(o.most), placeholder: o.hint, spellcheck: 'false', autocomplete: 'off', 'aria-label': label });
  input.value = o.value;
  input.oninput = () => { const at = input.selectionStart, t = o.tidy(input.value); if (t !== input.value) { input.value = t; input.setSelectionRange(at, at); } o.change(t); };
  input.onkeydown = (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); input.blur(); if (e.key === 'Enter') o.enter?.(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { input.blur(); f.nav({ kind: e.key === 'ArrowUp' ? 'up' : 'down', device: 'kb2' }); } };
  const sheet = () => app.openOverlay(letterSheet(app, label, o, () => input.value, (s) => { input.value = o.tidy(s).slice(0, o.most); o.change(input.value); }));
  return f.add({ el: h('label.option.field', null, h('span', null, label), input), ok: (n) => { if (n?.device.startsWith('pad')) sheet(); else input.focus(); } });
}
function letterSheet(app: App, label: string, o: { letters: string; most: number }, get: () => string, set: (s: string) => void): Screen {
  const f = focusFor(app), shown = h('p.typed');
  const draw = () => { shown.textContent = get() || '…'; };
  const keys = [...o.letters].map((c) => button(f, c === ' ' ? '␣' : c, () => { if (get().length < o.most) set(get() + c); draw(); }, '.small'));
  draw();
  const s = overlay(app, f, label, [shown, h('div.letters', null, ...keys), h('div.row', null, button(f, 'Delete', () => { set(get().slice(0, -1)); draw(); }, '.small'), button(f, 'Done', () => app.closeOverlay(), '.main'))]);
  return s;
}

// ---- Open or join ----------------------------------------------------------------------------
/** `note` says why we are back here. `address` is filled in when this page came from a game on the network. */
export function onlineMenu(app: App, note = '', address = ''): Screen {
  leaveRoom();
  app.audio.music('menu');
  const f = focusFor(app);
  const says = h('p.says', null, note), list = h('div.games');
  let to = address, busy = false, open = true;
  const go = async (where: string, device: DeviceId) => {
    if (busy) return;
    where = where.trim();
    const isCode = !/[.:]/.test(where), code = where.toUpperCase().replace(/[^A-Z]/g, '');
    if (isCode && code.length !== CODE_LENGTH) { says.textContent = `A code has ${CODE_LENGTH} letters. The person who opened the game can see it.`; return; }
    busy = true;
    says.textContent = 'Looking for the game…';
    const line = (): Promise<Link> => (isCode ? joinCode(code, (s) => { says.textContent = s; }) : joinAddress(where));
    let guest: GuestRoom | null = null;
    try {
      const link = await line();
      if (!open) { link.close(); return; }
      guest = new GuestRoom(link, settings.name || 'Player', TOKEN, line);
      await Promise.race([guest.inside, new Promise((_, no) => setTimeout(() => no(new Error('The game did not answer. Try again.')), 8000))]);
      if (!open) { guest.close(); return; }
      enter(app, guest, device);
    } catch (e) { guest?.close(); busy = false; says.textContent = (e as Error).message; app.audio.ui('back'); }
  };
  const back = () => { app.audio.ui('back'); app.show(titleScreen(app)); };
  const name = field(app, f, 'Your name', { value: settings.name, most: NAME_LENGTH, hint: 'Player', letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ 123456789', tidy: (s) => s, change: (s) => { settings.name = cleanName(s); save(); } });
  const host = button(f, 'Open a game', (n) => openRoom(app, n?.device ?? app.devices.last), '.main');
  const code = field(app, f, 'Code from a friend', { value: to, most: 40, hint: 'ABCDEF', letters: `${CODE_LETTERS}0123456789.:`, tidy: (s) => s.toUpperCase(), change: (s) => { to = s; }, enter: () => void go(to, app.devices.last) });
  const join = button(f, 'Join', (n) => void go(to, n?.device ?? app.devices.last), '.main');
  const backButton = button(f, 'Back', back, '.small'), fixed = 5;
  const draw = (games: LanGame[]) => {
    f.cut(fixed);
    list.replaceChildren(...games.slice(0, 4).map((g) => button(f, `Join ${cleanName(g.name) || 'a game'}${g.version === VERSION ? `  (${g.players} here)` : '  (different version)'}`, (n) => void go(g.address, n?.device ?? app.devices.last))));
    if (!games.length) list.append(h('p', null, 'No open games found on this network yet.'));
  };
  const hear = (e: Parameters<typeof listeners.add>[0] extends (e: infer E) => void ? E : never) => { if (e.t === 'games') draw(e.games); };
  if (lanDoor) { draw([]); listeners.add(hear); lanDoor.search(true); }
  if (address) f.set(3, false); else f.set(1, false);
  return {
    el: h('div.screen.setup.online', null, h('div.panel', null, h('h2', null, 'Play online'), name,
      h('h3', null, 'Start one, and get a code for your friends'), host,
      h('h3', null, 'Join a friend'), code, h('div.row', null, backButton, says, join),
      lanDoor ? h('h3', null, 'On this network') : null, lanDoor ? list : null)),
    backdrop: true, nav: (n) => { if (n.kind === 'back' || n.kind === 'start') back(); else f.nav(n); },
    leave: () => { open = false; listeners.delete(hear); lanDoor?.search(false); },
  };
}

function openRoom(app: App, device: DeviceId): void {
  const r = new HostRoom(settings.name || 'Player');
  const info = () => ({ name: r.name, players: r.people, version: VERSION });
  room = r;
  meets = false;
  if (canMeet()) { internet = new CodeHost(newCode(), (l) => r.add(l)); internet.onState = (up) => { meets = up; r.onChange(); }; }
  if (lanDoor) lan = new LanHost(lanDoor, info(), (l) => r.add(l), () => r.onChange());
  const changed = () => lan?.update(info());
  r.onArrive = (id) => { changed(); r.send(id, { k: 'lobby' }); };
  r.onGone = changed;
  app.audio.ui('join');
  r.ask(HOST, 'join', device);
  app.show(roomScreen(app));
}

/** A guest that has been let in. From here on the host decides what is on screen. */
function enter(app: App, g: GuestRoom, device: DeviceId): void {
  room = g;
  let live: GuestMatch | null = null;
  g.onMatch = (m, r) => {
    const setup: MatchSetup = { mode: m.mode, arena: m.arena, rules: m.rules, level: 'normal', seats: m.seats.map((s) => ({ device: s.mine, look: s.look, tag: s.human ? s.tag : 'CPU', away: s.human && !s.mine })) };
    live = new GuestMatch(app, g, setup, m, r);
    live.screen = new MatchScreen(app, setup, live);
    app.audio.ui('start');
    app.show(live.screen);
    app.devices.letGo();
  };
  g.onRound = (r) => live?.next(r);
  g.onPacket = (m) => live?.receive(m);
  g.onLobby = () => { if (!(app.screen as RoomScreen)?.room) app.show(roomScreen(app)); };
  g.onEnd = (why) => { app.audio.ui('back'); app.show(onlineMenu(app, why)); };
  app.audio.ui('join');
  if (!g.view.seats.some((s) => s.mine)) g.ask('join', device);
  app.show(roomScreen(app));
}

// ---- The room -----------------------------------------------------------------------------------
interface RoomScreen extends Screen { room: true }

function roomScreen(app: App): RoomScreen {
  const r = room!;
  app.audio.music('menu');
  if (r.host) r.busy = '';
  const row = h('div.seats'), note = h('p.foot'), doors = h('div.doors');
  const view = () => (r.host ? r.view() : r.view);
  const ask = (what: 'join' | 'leave' | 'look', d: DeviceId, by: -1 | 1 = 1, at?: number) => {
    if (r.host) { if (r.ask(HOST, what, d, by, at)) app.audio.ui(what === 'look' ? 'move' : what); } else { r.ask(what, d, by, at); app.audio.ui(what === 'look' ? 'move' : what); }
    if (what === 'join') app.devices.rumble(d, 0.5, 120);
  };
  const next = () => {
    if (!r.host) return;
    app.audio.ui('ok');
    app.show(setupScreen(app, { people: r.seats.filter((s) => s.who).length, back: () => app.show(roomScreen(app)), start: (m, crews) => startMatch(app, r, m, crews) }));
  };
  const leave = () => app.openOverlay(askLeave(app));
  const go = h('button.btn.main', { onclick: next }, 'Choose a game'), copy = h('button.btn.small', null, 'Copy code');
  copy.onclick = () => { void navigator.clipboard?.writeText(internet!.code).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy code'; }, 1500); }).catch(() => {}); };
  let before = view().seats.map((s) => s.taken);
  const draw = () => {
    const v = view();
    row.replaceChildren(...v.seats.map((s: SeatView, i) => seatCard(app, {
      look: s.look, joined: s.taken, device: s.mine, title: s.name, small: s.mine ? deviceName(s.mine) : 'on another computer',
      join: () => { const kb = (['kb1', 'kb2'] as const).find((d) => !v.seats.some((q) => q.mine === d)); if (kb) ask('join', kb, 1, i); },
      swap: (d) => ask('look', s.mine!, d), leave: () => ask('leave', s.mine!),
    })));
    const now = v.seats.map((s) => s.taken);
    if (r.host && now.some((t, i) => t && !before[i] && !v.seats[i].mine)) app.audio.ui('join');
    before = now;
    if (r.host) doors.replaceChildren(...([
      internet && h('div.door', null, h('span', null, 'Friends anywhere: Play online, then this code'), h('div.row', null, h('b.code', null, internet.code.slice(0, 3), ' ', internet.code.slice(3)), copy), h('small', null, meets ? 'Ready for friends' : 'Connecting to the internet…')),
      lan && h('div.door', null, h('span', null, 'Same network: Clonez.exe finds you by itself'), h('small', null, 'or open this in a browser there'), h('b.address', null, lan.addresses[0] ? `http://${lan.addresses[0]}` : 'Opening…')),
    ].filter(Boolean) as HTMLElement[]));
    const mine = v.seats.some((s) => s.mine), taken = now.filter(Boolean).length;
    go.classList.toggle('on', mine);
    const watching = v.watching.length ? `  Watching: ${v.watching.join(', ')}.` : '';
    note.replaceChildren(...(!r.host && r.state === 'lost' ? ['Connection lost. Trying again…'] : !mine && taken < 4 ? ['To take a place, press ', ...joinKeys(), '.', watching]
      : r.host ? [`${taken < 2 ? 'Wait for friends, or start now with computers. ' : 'Everyone in? Press the same key again to go on. '}Left and right change your crew.${watching}`]
        : [`${v.busy ? 'A match is on. You are in the next one.' : 'You are in! The host chooses the game.'} Left and right change your crew.${watching}`]));
  };
  r.onChange = draw;
  if (r.host) { r.onNews = () => {}; r.changed(); } else draw();
  return {
    room: true,
    el: h('div.screen.lobby.room', null, r.host ? doors : h('h2', null, 'You are in the room'), row, h('div.row', null, h('button.btn.small', { onclick: leave }, 'Leave'), r.host ? go : null), note), backdrop: true,
    nav(n: Nav) {
      const mine = view().seats.some((s) => s.mine === n.device);
      if (n.kind === 'ok' || (n.kind === 'start' && mine && n.device.startsWith('pad'))) { if (!mine && view().seats.some((s) => !s.taken)) ask('join', n.device); else next(); }
      else if (n.kind === 'back' && mine) ask('leave', n.device);
      else if (n.kind === 'back' || n.kind === 'start') leave();
      else if (mine && (n.kind === 'left' || n.kind === 'right')) ask('look', n.device, n.kind === 'left' ? -1 : 1);
    },
    onUnplug(d) { if (view().seats.some((s) => s.mine === d)) ask('leave', d); },
    leave: () => { r.onChange = () => {}; },
  };
}

function askLeave(app: App): Screen {
  const f = focusFor(app);
  return overlay(app, f, room?.host ? 'Close this game?' : 'Leave this game?', [
    room?.host ? h('p', null, 'Everyone who joined goes back to the menu.') : null,
    h('div.row', null, button(f, 'Stay', () => app.closeOverlay(), '.main'), button(f, room?.host ? 'Close it' : 'Leave', () => app.show(onlineMenu(app)))),
  ]);
}

/** The menu during a match. Nothing stops for it: the others are still playing. */
function matchMenu(app: App, end?: () => void): void {
  const f = focusFor(app);
  const s = overlay(app, f, 'The match goes on', [
    h('p', null, 'Online there is no pause. Your crew stands still while this is open.'), button(f, 'Carry on', () => app.closeOverlay(), '.main'),
    button(f, 'Controls', () => app.openOverlay(controlsMenu(app))), button(f, 'Settings', () => app.openOverlay(settingsMenu(app))),
    end ? button(f, 'Stop the match', end) : null, button(f, end ? 'Close the game' : 'Leave', () => app.openOverlay(askLeave(app))),
  ]);
  s.leave = () => app.devices.letGo();
  app.openOverlay(s);
}

// ---- Matches: the host's side ---------------------------------------------------------------------
interface Player { look: number; who: string; device: DeviceId | null; token: string; name: string }
let rounds = Math.floor(Math.random() * 1e6);

function startMatch(app: App, r: HostRoom, m: Omit<MatchSetup, 'seats'>, crews: number): void {
  const people = r.seats.filter((s) => s.who), used = new Set([...people, ...r.seats.filter((s) => !s.who).slice(0, Math.max(crews, people.length, 2) - people.length)]);
  const players: Player[] = r.seats.filter((s) => used.has(s)).map((s) => ({ look: s.look, who: s.who, device: s.device, token: s.who === HOST ? '' : r.tokenOf(s.who), name: s.name }));
  const setup: MatchSetup = { ...m, seats: players.map((p) => ({ device: p.who === HOST ? p.device : null, look: p.look, tag: p.who ? p.name : 'CPU', away: !!p.who && p.who !== HOST })) };
  const live = new HostMatch(app, r, setup, players, m.level);
  r.busy = 'match';
  live.screen = new MatchScreen(app, setup, live);
  app.show(live.screen);
  app.devices.letGo();
  r.changed();
}

class HostMatch implements Live {
  readonly leads = true;
  readonly wins: number[]; readonly stats: Stats[];
  screen: MatchScreen | null = null;
  private play_!: HostPlay;
  private bots: (Bot | null)[] = [];
  private info!: RoundInfo;
  private sent = false;
  constructor(private app: App, private room: HostRoom, private setup: MatchSetup, private players: Player[], private level: BotLevel) {
    this.wins = players.map(() => 0);
    this.stats = players.map(noStats);
    room.onInput = (id, m) => this.play_.receive(id, m);
    const { onArrive, onGone } = room;
    this.restore = () => Object.assign(room, { onInput: () => {}, onNews: () => {}, onArrive, onGone, busy: '' });
    room.onArrive = (id, token) => {
      lan?.update({ name: room.name, players: room.people, version: VERSION });
      // Somebody who dropped out gets their crew back from the computer. Anybody else watches until the next match.
      players.forEach((p, i) => { if (token && p.token === token && !p.who) { p.who = id; this.bots[i] = null; room.reseat(id, p.device!, p.look); } });
      this.play_.add(id, this.crewsOf(id));
      room.send(id, this.start(id));
    };
    room.onGone = (id) => {
      lan?.update({ name: room.name, players: room.people, version: VERSION });
      this.play_.drop(id);
      players.forEach((p, i) => { if (p.who === id) { p.who = ''; this.bots[i] = new Bot(i, level, rounds + i); this.screen?.hud.sticker(`${p.name} left. A computer takes over.`, p.look); } });
    };
    room.onNews = (text, kind) => { if (kind === 'join') this.screen?.hud.sticker(text); };
  }
  private restore: () => void;
  private crewsOf(id: string): number[] { return this.players.flatMap((p, i) => (p.who === id ? [i] : [])); }
  private start(id: string): object {
    const { mode, arena, rules } = this.setup;
    const match: MatchInfo = { mode, arena, rules, seats: this.players.map((p) => ({ look: p.look, tag: p.token || p.who ? p.name : 'CPU', human: !!(p.token || p.who), mine: p.who === id ? p.device : null })) };
    return { k: 'match', match, round: this.info };
  }

  begin(_: MatchScreen, first: boolean): Sim {
    const seed = Math.floor(Math.random() * 2 ** 31), sim = new Sim(simOptions(this.setup, seed));
    this.info = { r: ++rounds, seed, n: this.wins.reduce((a, b) => a + b, 0), wins: [...this.wins], stats: this.stats.map((s) => ({ ...s })) };
    this.play_ = new HostPlay(sim, this.info.r);
    this.bots = this.players.map((p, i) => (p.who ? null : new Bot(i, this.level, seed + i * 77)));
    for (const id of this.room.ids()) { this.play_.add(id, this.crewsOf(id)); this.room.send(id, first ? this.start(id) : { k: 'round', round: this.info }); }
    return sim;
  }
  play(m: MatchScreen): void {
    const { app, players, bots } = this, sim = m.sim;
    app.steps(() => {
      m.tell(this.play_.step(players.map((p, i) => (p.who === HOST ? (app.covered ? NO_INPUT : app.devices.read(p.device!)) : bots[i]?.think(sim) ?? null))));
      return !sim.over;
    });
    this.send();
    this.sent = true;
  }
  /** Goes on after the match too, until everybody has seen the end. */
  tick(): void { if (!this.sent) this.send(); this.sent = false; }
  private send(): void {
    for (const id of this.room.ids()) { const p = this.play_.packet(id); if (p) this.room.send(id, p, p.k === 'f' && p.d.length < 900); }
  }
  hurry(): boolean { return false; }
  menu(): void { matchMenu(this.app, () => this.toRoom()); }
  private done(): void { this.restore(); }
  private toRoom(): void { this.done(); this.room.sendAll({ k: 'lobby' }); this.app.show(roomScreen(this.app)); }
  results(_: MatchScreen, r: Result): void {
    const { app, room } = this, { seats: __, ...game } = this.setup;
    this.done();
    room.changed();
    app.show(resultsScreen(app, this.setup, r, {
      again: (arena) => startMatch(app, room, { ...game, arena }, this.players.length),
      change: () => { room.sendAll({ k: 'lobby' }); app.show(roomScreen(app)); }, leave: () => app.openOverlay(askLeave(app)),
    }));
  }
}

// ---- Matches: a guest's side ------------------------------------------------------------------------
class GuestMatch implements Live {
  readonly leads = false;
  readonly wins: number[]; readonly stats: Stats[];
  screen: MatchScreen | null = null;
  private play_!: GuestPlay;
  private clock = 0;
  private sent = false;
  private warned = 0;
  constructor(private app: App, private room: GuestRoom, private setup: MatchSetup, private match: MatchInfo, private info: RoundInfo) {
    this.wins = [...info.wins];
    this.stats = info.stats.map((s) => ({ ...noStats(), ...s }));
  }
  begin(): Sim {
    this.play_ = new GuestPlay(simOptions(this.setup, this.info.seed), this.info.r, this.match.seats.flatMap((s, i) => (s.mine ? [i] : [])));
    this.clock = 0;
    return this.play_.shown;
  }
  /** The host has started another round. */
  next(r: RoundInfo): void {
    if (this.app.screen !== this.screen || !this.screen) return;
    this.info = r;
    r.wins.forEach((w, i) => { this.wins[i] = w; });
    r.stats.forEach((s, i) => Object.assign(this.stats[i], s));
    this.screen.newRound(false);
  }
  receive(m: FramePacket | SnapPacket): void { try { this.play_.receive(m); } catch (e) { console.warn('Skipped a damaged packet', e); } }
  play(m: MatchScreen): void {
    const { app, play_ } = this, devices = this.match.seats.flatMap((s) => (s.mine ? [s.mine] : []));
    app.steps(() => {
      for (this.clock += play_.rate; this.clock >= 1; this.clock--) play_.step(devices.map((d) => (app.covered ? NO_INPUT : app.devices.read(d))));
    });
    m.tell(play_.take());
    this.send();
    this.sent = true;
  }
  tick(m: MatchScreen, dt: number): void {
    if (!this.sent) this.send();
    this.sent = false;
    this.warned -= dt;
    if (this.warned <= 0 && (this.play_.stuck || this.room.state === 'lost') && !this.play_.real.over) { this.warned = 2; m.hud.sticker(this.room.state === 'lost' ? 'Connection lost. Trying again…' : 'Waiting for the host…'); }
  }
  private send(): void { this.room.send(this.play_.packet(), true); }
  hurry(): boolean { return this.play_.real.tick > 0; }
  menu(): void { matchMenu(this.app); }
  results(_: MatchScreen, r: Result): void { this.app.show(resultsScreen(this.app, this.setup, r, { leave: () => this.app.openOverlay(askLeave(this.app)) })); }
}

/** For play-tests. */
export const peek = () => ({ room, code: internet?.code ?? '', addresses: lan?.addresses ?? [], meets });

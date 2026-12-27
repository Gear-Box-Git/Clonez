/** The room where everybody meets before, between and after online matches. One machine hosts it, the others are guests. */
import { CREWS, NET, RULES, type Rules } from '../config';
import { ARENAS } from '../sim/arenas';
import type { DeviceId } from '../input/devices';
import type { FramePacket, InputPacket, SnapPacket } from './play';
import type { Link } from './link';

/** Only the same rules can play together: every machine replays the match by itself. */
export const VERSION = (() => {
  let a = 2166136261;
  for (const c of JSON.stringify([RULES, ARENAS])) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return `${NET.version}-${(a >>> 0).toString(36)}`;
})();
export const NAME_LENGTH = 10;
export const cleanName = (s: unknown): string => (typeof s === 'string' ? s.replace(/[^\p{L}\p{N} .'!?_-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_LENGTH) : '');
const DEVICES: readonly string[] = ['kb1', 'kb2', 'pad0', 'pad1', 'pad2', 'pad3'];
export const HOST = 'host';

/** One of the four crews in the room. `who` is '' (free), HOST, or the id of a guest. */
export interface RoomSeat { who: string; device: DeviceId | null; look: number; name: string }
/** The same as one machine sees it: `mine` is its own device in this seat. */
export interface SeatView { look: number; name: string; taken: boolean; mine: DeviceId | null }
export interface RoomView { seats: SeatView[]; /** What the host is up to. */ busy: '' | 'match'; watching: string[] }

export type Mode = 'classic' | 'last' | 'copycat';
export interface RoundInfo { r: number; seed: number; /** 0 for the first one. */ n: number; wins: number[]; stats: Record<string, number>[] }
export interface MatchInfo { mode: Mode; arena: string; rules: Partial<Rules>; seats: { look: number; tag: string; human: boolean; mine: DeviceId | null }[] }
type SeatAsk = 'join' | 'leave' | 'look';

/** Sends a sign of life every second, and gives up on a line that has gone quiet. */
class Pulse {
  private heard = Date.now();
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(link: Link, dead: () => void) {
    let last = Date.now();
    this.timer = setInterval(() => {
      link.send({ k: 'p' });
      // When this machine itself was stuck, what the other side said meanwhile is still waiting to be read.
      if (Date.now() - last > 2500) this.beat();
      last = Date.now();
      if (Date.now() - this.heard > NET.silence * 1000) { this.stop(); dead(); }
    }, 1000);
  }
  beat(): void { this.heard = Date.now(); }
  stop(): void { clearInterval(this.timer); }
}

interface Guest { id: string; link: Link; name: string; token: string; pulse: Pulse; known: boolean }

export class HostRoom {
  readonly host = true;
  readonly seats: RoomSeat[] = [0, 1, 2, 3].map((look) => ({ who: '', device: null, look, name: '' }));
  private readonly guests = new Map<string, Guest>();
  private next = 1;
  busy: RoomView['busy'] = '';
  onChange: () => void = () => {};
  /** Something small to say on screen. */
  onNews: (text: string, kind: 'join' | 'leave') => void = () => {};
  /** During a match. */
  onInput: (id: string, m: InputPacket) => void = () => {};
  onArrive: (id: string, token: string) => void = () => {};
  onGone: (id: string) => void = () => {};

  constructor(public name: string) {}

  // ---- Guests come and go ----------------------------------------------------------------
  add(link: Link): void {
    const g: Guest = { id: `g${this.next++}`, link, name: '', token: '', known: false, pulse: new Pulse(link, () => { link.close(); this.gone(g); }) };
    link.onMessage = (m) => { g.pulse.beat(); this.message(g, m); };
    link.onClose = () => this.gone(g);
  }
  private gone(g: Guest): void {
    g.pulse.stop();
    if (!g.known || this.guests.get(g.id) !== g) return;
    this.guests.delete(g.id);
    this.empty(g.id);
    this.onGone(g.id);
    this.onNews(`${g.name} left`, 'leave');
    this.changed();
  }
  private empty(who: string): void { for (const s of this.seats) if (s.who === who) Object.assign(s, { who: '', device: null, name: '' }); }

  private message(g: Guest, m: any): void {
    if (m.k === 'p') return;
    if (!g.known) {
      if (m.k !== 'hello') return;
      const no = m.v !== VERSION ? 'You have different versions of Clonez. Everyone needs the same one.' : this.guests.size >= 8 ? 'This game is full.' : '';
      if (no) { g.link.send({ k: 'no', why: no }); setTimeout(() => { g.pulse.stop(); g.link.close(); }, 500); return; }
      g.token = typeof m.token === 'string' ? m.token.slice(0, 40) : '';
      // The same machine again after a dropped line: the old one is dead.
      for (const o of [...this.guests.values()]) if (g.token && o.token === g.token) { o.link.close(); this.gone(o); }
      g.known = true;
      g.name = cleanName(m.name) || `Guest ${this.next - 1}`;
      this.guests.set(g.id, g);
      this.onNews(`${g.name} is here`, 'join');
      this.changed();
      this.onArrive(g.id, g.token);
      return;
    }
    if (m.k === 'i') this.onInput(g.id, m);
    else if (m.k === 'seat' && DEVICES.includes(m.d)) this.ask(g.id, m.do, m.d, m.by === -1 ? -1 : 1, Number.isInteger(m.at) ? m.at : undefined);
    else if (m.k === 'bye') { g.link.close(); this.gone(g); }
  }

  // ---- Seats -------------------------------------------------------------------------------
  private nameOf(who: string): string { return who === HOST ? this.name || 'Host' : this.guests.get(who)?.name ?? ''; }
  /** Returns whether anything changed. */
  ask(who: string, what: SeatAsk, device: DeviceId, by: -1 | 1 = 1, at?: number): boolean {
    const i = this.seats.findIndex((s) => s.who === who && s.device === device);
    if (what === 'join') {
      if (i >= 0) return false;
      const s = at !== undefined && this.seats[at]?.who === '' ? this.seats[at] : this.seats.find((q) => !q.who);
      if (!s) return false;
      const used = this.seats.filter((q) => q.who).map((q) => q.name), base = this.nameOf(who);
      let name = base;
      for (let n = 2; used.includes(name); n++) name = `${base.slice(0, NAME_LENGTH - 2)} ${n}`;
      Object.assign(s, { who, device, name });
    } else {
      if (i < 0) return false;
      if (what === 'leave') Object.assign(this.seats[i], { who: '', device: null, name: '' });
      else if (what === 'look') {
        // Trade crews with a seat nobody has taken, so two people never fight over one crew.
        const s = this.seats[i], free = this.seats.filter((q, k) => k === i || !q.who).map((q) => q.look).sort();
        const want = free[(free.indexOf(s.look) + by + free.length) % free.length];
        this.seats.find((q) => q.look === want)!.look = s.look;
        s.look = want;
      } else return false;
    }
    this.changed();
    return true;
  }
  /** Gives a returning player the same place back, if it is still free. */
  reseat(who: string, device: DeviceId, look: number): void {
    const s = this.seats.find((q) => q.look === look && !q.who);
    if (s) { Object.assign(s, { who, device, name: this.nameOf(who) }); this.changed(); }
  }

  // ---- Talking -----------------------------------------------------------------------------
  view(who = HOST): RoomView {
    return {
      seats: this.seats.map((s) => ({ look: s.look, name: s.name, taken: !!s.who, mine: s.who === who ? s.device : null })), busy: this.busy,
      watching: [...(this.seats.some((s) => s.who === HOST) ? [] : [this.nameOf(HOST)]), ...[...this.guests.values()].filter((g) => !this.seats.some((s) => s.who === g.id)).map((g) => g.name)],
    };
  }
  get people(): number { return 1 + this.guests.size; }
  ids(): string[] { return [...this.guests.keys()]; }
  tokenOf(id: string): string { return this.guests.get(id)?.token ?? ''; }
  changed(): void { for (const id of this.guests.keys()) this.send(id, { k: 'room', view: this.view(id) }); this.onChange(); }
  send(id: string, m: object, fast = false): void { this.guests.get(id)?.link.send(m, fast); }
  sendAll(m: object): void { for (const id of this.guests.keys()) this.send(id, m); }
  close(): void { this.sendAll({ k: 'end' }); const all = [...this.guests.values()]; this.guests.clear(); for (const g of all) { g.pulse.stop(); setTimeout(() => g.link.close(), 300); } }
}

// ---- The guest's side ------------------------------------------------------------------------
const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
/** Only takes a match that this game can really play, whatever the other side sends. */
export function checkMatch(m: any): MatchInfo | null {
  if (!m || !['classic', 'last', 'copycat'].includes(m.mode) || !ARENAS.some((a) => a.id === m.arena) || !Array.isArray(m.seats) || m.seats.length < 2 || m.seats.length > 4) return null;
  const looks = m.seats.map((s: any) => s?.look);
  if (!looks.every((l: unknown) => int(l, 0, CREWS.length - 1)) || new Set(looks).size !== looks.length) return null;
  const rules: Partial<Rules> = {};
  for (const [k, lo, hi] of [['winScore', 1, 200], ['matchTime', 30, 3600], ['maxClones', 1, 6], ['chargeTime', 0.5, 30]] as const) { const v = m.rules?.[k]; if (typeof v === 'number' && v >= lo && v <= hi) rules[k] = v; }
  return { mode: m.mode, arena: m.arena, rules, seats: m.seats.map((s: any) => ({ look: s.look, tag: cleanName(s.tag) || '?', human: !!s.human, mine: DEVICES.includes(s.mine) ? s.mine : null })) };
}
export function checkRound(m: any, crews: number): RoundInfo | null {
  if (!m || !int(m.r, 0, 1e9) || !int(m.seed, 0, 2 ** 32) || !int(m.n, 0, 99) || !Array.isArray(m.wins) || m.wins.length !== crews || !m.wins.every((w: unknown) => int(w, 0, 99)) || !Array.isArray(m.stats) || m.stats.length !== crews) return null;
  return { r: m.r, seed: m.seed, n: m.n, wins: m.wins, stats: m.stats.map((s: any) => Object.fromEntries(Object.entries(s ?? {}).filter(([, v]) => typeof v === 'number')) as Record<string, number>) };
}

export class GuestRoom {
  readonly host = false;
  view: RoomView = { seats: [0, 1, 2, 3].map((look) => ({ look, name: '', taken: false, mine: null })), busy: '', watching: [] };
  private link: Link | null = null;
  private pulse: Pulse | null = null;
  private left = false;
  state: 'on' | 'lost' = 'on';
  onChange: () => void = () => {};
  onMatch: (m: MatchInfo, r: RoundInfo) => void = () => {};
  onRound: (r: RoundInfo) => void = () => {};
  onPacket: (m: FramePacket | SnapPacket) => void = () => {};
  /** The host went back to the room. */
  onLobby: () => void = () => {};
  /** It is over. `why` is for the player. */
  onEnd: (why: string) => void = () => {};
  /** Resolves when the host has let us in. */
  readonly inside: Promise<void>;
  private enter!: () => void;
  private refuse!: (e: Error) => void;

  /** `again` makes a new line to the same host after this one has dropped. */
  constructor(link: Link, private readonly name: string, private readonly token: string, private readonly again: () => Promise<Link>) {
    this.inside = new Promise((ok, no) => { this.enter = ok; this.refuse = no; });
    this.inside.catch(() => {});
    this.use(link);
  }
  private use(link: Link): void {
    this.link = link;
    this.state = 'on';
    const pulse = (this.pulse = new Pulse(link, () => { link.close(); void this.lost(); }));
    link.onMessage = (m) => { pulse.beat(); this.message(m); };
    link.onClose = () => { pulse.stop(); void this.lost(); };
    link.send({ k: 'hello', v: VERSION, name: this.name, token: this.token });
  }
  private async lost(): Promise<void> {
    if (this.left || this.state === 'lost') return;
    this.state = 'lost';
    this.places = this.view.seats.flatMap((s, i) => (s.mine ? [[s.mine, i] as [DeviceId, number]] : []));
    this.onChange();
    const until = Date.now() + 25_000;
    while (!this.left && Date.now() < until) {
      try { const l = await this.again(); if (this.left) l.close(); else this.use(l); return; } catch { await new Promise((r) => setTimeout(r, 1200)); }
    }
    this.end('The connection to the host was lost.');
  }
  private end(why: string): void { if (this.left) return; this.stop(); this.refuse(new Error(why)); this.onEnd(why); }
  private stop(): void { this.left = true; this.pulse?.stop(); this.link?.close(); }

  /** Where we sat when the line dropped. */
  private places: [DeviceId, number][] = [];
  private crews = 4;
  private message(m: any): void {
    if (m.k === 'f' || m.k === 's') this.onPacket(m);
    else if (m.k === 'room' && Array.isArray(m.view?.seats) && m.view.seats.length === 4) {
      this.view = {
        seats: m.view.seats.map((s: any, i: number) => ({ look: int(s?.look, 0, 3) ? s.look : i, name: cleanName(s?.name), taken: !!s?.taken, mine: DEVICES.includes(s?.mine) ? s.mine : null })),
        busy: m.view.busy === 'match' ? 'match' : '', watching: Array.isArray(m.view.watching) ? m.view.watching.slice(0, 9).map(cleanName) : [],
      };
      const back = this.places;
      this.places = [];
      for (const [d, i] of back) if (!this.view.seats.some((s) => s.mine === d)) this.ask('join', d, 1, i);
      this.enter();
      this.onChange();
    } else if (m.k === 'match') { const i = checkMatch(m.match), r = i && checkRound(m.round, i.seats.length); if (i && r) { this.crews = i.seats.length; this.onMatch(i, r); } }
    else if (m.k === 'round') { const r = checkRound(m.round, this.crews); if (r) this.onRound(r); }
    else if (m.k === 'lobby') this.onLobby();
    else if (m.k === 'no') this.end(String(m.why).slice(0, 200));
    else if (m.k === 'end') this.end('The host closed the game.');
  }
  ask(what: SeatAsk, d: DeviceId, by: -1 | 1 = 1, at?: number): void { this.link?.send({ k: 'seat', do: what, d, by, at }); }
  send(m: object, fast = false): void { this.link?.send(m, fast); }
  close(): void { if (this.left) return; this.link?.send({ k: 'bye' }); const l = this.link; this.left = true; this.pulse?.stop(); setTimeout(() => l?.close(), 200); }
}

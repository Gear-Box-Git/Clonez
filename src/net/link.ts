/** Lines between two machines. The rest of the game neither knows nor cares which kind it has. */
import { NET } from '../config';
import { Meeting, seal, type Secret } from './meeting';

export interface Link {
  /** `fast` packets may get lost or overtake each other on the internet. Everything else arrives, in order. */
  send(m: object, fast?: boolean): void;
  close(): void;
  onMessage: (m: any) => void;
  onClose: () => void;
}
/** Larger than any honest message. */
const TOO_BIG = 100_000;
export function parse(s: unknown): any {
  if (typeof s !== 'string' || s.length > TOO_BIG) return null;
  try { const m = JSON.parse(s); return m && typeof m === 'object' && typeof m.k === 'string' ? m : null; } catch { return null; }
}

export class JoinError extends Error {}

// ---- Same network: a plain socket to the game that hosts --------------------------------
class SocketLink implements Link {
  onMessage: (m: any) => void = () => {};
  onClose: () => void = () => {};
  constructor(private ws: WebSocket) {
    ws.onmessage = (e) => { const m = parse(e.data); if (m) this.onMessage(m); };
    ws.onclose = () => this.onClose();
  }
  send(m: object): void { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  close(): void { this.onClose = () => {}; this.ws.close(); }
}
export function joinAddress(address: string): Promise<Link> {
  const host = address.trim().replace(/^\w+:\/\//, '').replace(/[/?#].*$/, '');
  return new Promise((ok, no) => {
    const fail = () => no(new JoinError(`No game answers at ${host}. Check the address, and that both are on the same network.`));
    let ws: WebSocket;
    try { ws = new WebSocket(`ws://${/:\d+$/.test(host) ? host : `${host}:${NET.port}`}/play`); } catch { fail(); return; }
    const timer = setTimeout(() => { ws.onclose = null; ws.close(); fail(); }, 6000);
    ws.onopen = () => { clearTimeout(timer); ok(new SocketLink(ws)); };
    ws.onclose = () => { clearTimeout(timer); fail(); };
  });
}

// ---- Internet: straight from one player to the other (WebRTC) -----------------------------
class DirectLink implements Link {
  onMessage: (m: any) => void = () => {};
  onClose: () => void = () => {};
  private done = false;
  readonly ready: Promise<void>;
  constructor(readonly pc: RTCPeerConnection, private sure: RTCDataChannel, private fast: RTCDataChannel) {
    for (const c of [sure, fast]) c.onmessage = (e) => { const m = parse(e.data); if (m) this.onMessage(m); };
    const open = (c: RTCDataChannel) => new Promise<void>((ok) => { if (c.readyState === 'open') ok(); else c.onopen = () => ok(); });
    this.ready = Promise.all([open(sure), open(fast)]).then(() => {});
    sure.onclose = () => this.end();
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.end(); };
  }
  private end(): void { if (this.done) return; this.done = true; this.pc.close(); this.onClose(); }
  send(m: object, fast = false): void {
    const c = fast ? this.fast : this.sure;
    // A line that is jammed gets fresh packets later rather than a queue of old ones.
    if (c.readyState !== 'open' || (fast && c.bufferedAmount > 20_000)) return;
    try { c.send(JSON.stringify(m)); } catch { /* closing */ }
  }
  close(): void { this.done = true; this.pc.close(); }
}
/** Both sides make the same two channels by number, so nobody has to wait for them to be announced. */
function direct(): DirectLink {
  const pc = new RTCPeerConnection({ iceServers: NET.ice });
  return new DirectLink(pc, pc.createDataChannel('sure', { negotiated: true, id: 1 }), pc.createDataChannel('fast', { negotiated: true, id: 2, ordered: false, maxRetransmits: 0 }));
}
/** Waits until the browser knows its own addresses, so one message holds them all. */
async function described(pc: RTCPeerConnection): Promise<string> {
  await new Promise<void>((ok) => {
    if (pc.iceGatheringState === 'complete') { ok(); return; }
    setTimeout(ok, 2500);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') ok(); });
  });
  return pc.localDescription!.sdp;
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const randomId = (): string => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Letters that nobody mixes up when they are read out loud or off a screen. */
export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
export const newCode = (): string => [...crypto.getRandomValues(new Uint32Array(CODE_LENGTH))].map((n) => CODE_LETTERS[n % CODE_LETTERS.length]).join('');
export const canMeet = (): boolean => typeof RTCPeerConnection !== 'undefined' && !!globalThis.crypto?.subtle;

export async function joinCode(code: string, say: (s: string) => void = () => {}): Promise<Link> {
  if (!canMeet()) throw new JoinError('This browser cannot play over the internet from here. Open Clonez.html or Clonez.exe itself.');
  const secret = await seal(code), meeting = new Meeting(NET.meeting), me = randomId();
  const link = direct();
  try {
    let heard = false;
    const answered = new Promise<void>((ok) => {
      meeting.listen(`${secret.topic}/${me}`, async (data) => {
        const m = parse(await secret.open(data));
        if (heard || m?.k !== 'answer' || typeof m.sdp !== 'string') return;
        heard = true;
        await link.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch(() => {});
        ok();
      });
    });
    await link.pc.setLocalDescription(await link.pc.createOffer());
    const offer = await secret.close(JSON.stringify({ k: 'offer', id: me, sdp: await described(link.pc) }));
    if (!(await Promise.race([meeting.ready.then(() => true), wait(8000).then(() => false)]))) throw new JoinError('The internet meeting point cannot be reached. Are you online?');
    // Asking again is harmless: the host answers the same.
    for (let i = 0; i < 5 && !heard; i++) { meeting.say(secret.topic, offer); await Promise.race([answered, wait(2800)]); }
    if (!heard) throw new JoinError(`No open game with the code ${code}. Check the letters, and that the game is still open.`);
    say('Found it. Connecting…');
    if (!(await Promise.race([link.ready.then(() => true), wait(15000).then(() => false)]))) throw new JoinError('Found the game, but your two networks do not allow a direct line. Try another network, such as a phone hotspot.');
    return link;
  } catch (e) { link.close(); throw e; } finally { meeting.close(); }
}

/** Keeps an internet game open under a code. */
export class CodeHost {
  private meeting: Meeting | null = null;
  private secret: Secret | null = null;
  private readonly answers = new Map<string, Promise<Uint8Array | null>>();
  private closed = false;
  /** Whether the meeting point can be reached right now. */
  onState: (open: boolean) => void = () => {};
  constructor(readonly code: string, private readonly onLink: (l: Link) => void) { void this.start(); }
  private async start(): Promise<void> {
    this.secret = await seal(this.code);
    if (this.closed) return;
    this.meeting = new Meeting(NET.meeting);
    this.meeting.onState = (n) => this.onState(n > 0);
    this.meeting.listen(this.secret.topic, async (data) => {
      const m = parse(await this.secret!.open(data));
      if (this.closed || m?.k !== 'offer' || typeof m.sdp !== 'string' || !/^[0-9a-f]{24}$/.test(m.id)) return;
      let a = this.answers.get(m.id);
      if (!a) { if (this.answers.size > 200) this.answers.clear(); this.answers.set(m.id, (a = this.answer(m.sdp))); }
      const text = await a.catch(() => null);
      if (text && !this.closed) this.meeting!.say(`${this.secret!.topic}/${m.id}`, text);
    });
  }
  private async answer(sdp: string): Promise<Uint8Array> {
    const link = direct();
    const timer = setTimeout(() => link.close(), 30_000);
    void link.ready.then(() => { clearTimeout(timer); if (this.closed) link.close(); else this.onLink(link); });
    await link.pc.setRemoteDescription({ type: 'offer', sdp });
    await link.pc.setLocalDescription(await link.pc.createAnswer());
    return this.secret!.close(JSON.stringify({ k: 'answer', sdp: await described(link.pc) }));
  }
  close(): void { this.closed = true; this.meeting?.close(); }
}

// ---- Same network, hosting: only the Windows app can open a door ---------------------------
export interface LanGame { name: string; address: string; players: number; version: string }
export interface LanDoor {
  open(info: { name: string; players: number; version: string }): Promise<{ addresses: string[]; port: number } | null>;
  update(info: { name: string; players: number; version: string }): void;
  shut(): void;
  send(id: number, s: string): void;
  kick(id: number): void;
  search(on: boolean): void;
  on(f: (e: { t: 'open' | 'close'; id: number } | { t: 'data'; id: number; s: string } | { t: 'games'; games: LanGame[] }) => void): void;
}
/** Turns what comes through the door into links. */
export class LanHost {
  private readonly links = new Map<number, Link>();
  private closed = false;
  addresses: string[] = [];
  constructor(private readonly door: LanDoor, info: { name: string; players: number; version: string }, onLink: (l: Link) => void, ready: () => void) {
    listeners.add(this.hear);
    this.onLink = onLink;
    void door.open(info).then((r) => { if (r && !this.closed) { this.addresses = r.addresses.map((a) => `${a}:${r.port}`); ready(); } });
  }
  private onLink: (l: Link) => void;
  private hear = (e: Parameters<Parameters<LanDoor['on']>[0]>[0]): void => {
    if (e.t === 'games') return;
    if (e.t === 'open') {
      const id = e.id, l: Link = { onMessage: () => {}, onClose: () => {}, send: (m) => this.door.send(id, JSON.stringify(m)), close: () => { this.links.delete(id); this.door.kick(id); } };
      this.links.set(id, l);
      this.onLink(l);
    } else if (e.t === 'data') { const m = parse(e.s); if (m) this.links.get(e.id)?.onMessage(m); }
    else { const l = this.links.get(e.id); this.links.delete(e.id); l?.onClose(); }
  };
  update(info: { name: string; players: number; version: string }): void { this.door.update(info); }
  close(): void { this.closed = true; listeners.delete(this.hear); this.door.shut(); }
}
type DoorEvent = Parameters<Parameters<LanDoor['on']>[0]>[0];
export const listeners = new Set<(e: DoorEvent) => void>();
export const lanDoor = (globalThis as unknown as { desktop?: { lan?: LanDoor } }).desktop?.lan ?? null;
lanDoor?.on((e) => { for (const f of [...listeners]) f(e); });

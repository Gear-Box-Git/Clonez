/**
 * How two players on the internet find each other. They meet on a few free public message servers (MQTT), under a name worked out from
 * the game's code, and swap one short message each. It is encrypted with the code too, so the servers and other visitors see only noise.
 */
const text = new TextEncoder(), untext = new TextDecoder();

export interface Secret { topic: string; close(s: string): Promise<Uint8Array>; open(b: Uint8Array): Promise<string> }
/** The slow hash makes trying out all codes expensive. */
export async function seal(code: string): Promise<Secret> {
  const base = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode('clonez-meeting-1'), iterations: 300_000 }, base, 512));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    topic: `clonez/${[...bits.slice(32, 48)].map((b) => b.toString(16).padStart(2, '0')).join('')}`,
    async close(s) {
      const iv = crypto.getRandomValues(new Uint8Array(12)), body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(s)));
      const out = new Uint8Array(12 + body.length);
      out.set(iv); out.set(body, 12);
      return out;
    },
    async open(b) { try { return untext.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12))); } catch { return ''; } },
  };
}

/** Just enough MQTT 3.1.1 to listen and speak. */
const str = (s: string): number[] => { const b = text.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
export function frame(type: number, body: ArrayLike<number>): Uint8Array {
  const head = [type];
  let n = body.length;
  do { head.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
  const out = new Uint8Array(head.length + body.length);
  out.set(head); out.set(body, head.length);
  return out;
}
/** Takes whole packets off the front of `b`. Returns what is left. */
export function unframe(b: Uint8Array, each: (type: number, body: Uint8Array) => void): Uint8Array {
  for (;;) {
    let n = 0, i = 1, k = 1;
    for (; ; i++, k *= 128) { if (i >= b.length || i > 4) return i > 4 ? new Uint8Array() : b; n += (b[i] & 127) * k; if (!(b[i] & 128)) break; }
    if (b.length < i + 1 + n) return b;
    each(b[0], b.slice(i + 1, i + 1 + n));
    b = b.slice(i + 1 + n);
  }
}

class Server {
  private ws: WebSocket | null = null;
  private rest = new Uint8Array();
  private timer = 0;
  private ping = 0;
  private tries = 0;
  up = false;
  constructor(private readonly url: string, private readonly m: Meeting) { this.open(); }
  private open(): void {
    let ws: WebSocket;
    try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch { return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(frame(0x10, [...str('MQTT'), 4, 2, 0, 60, ...str(`cz${Math.random().toString(36).slice(2, 14)}`)]) as any);
    ws.onmessage = (e) => {
      if (!(e.data instanceof ArrayBuffer)) return;
      const all = new Uint8Array(this.rest.length + e.data.byteLength);
      all.set(this.rest); all.set(new Uint8Array(e.data), this.rest.length);
      this.rest = unframe(all, (type, body) => {
        if (type === 0x20 && body[1] === 0) { for (const t of this.m.topics.keys()) this.subscribe(t); }
        else if (type === 0x90) { if (!this.up) { this.up = true; this.tries = 0; this.m.changed(); } }
        else if (type >> 4 === 3) { const n = body[0] * 256 + body[1]; this.m.topics.get(untext.decode(body.slice(2, 2 + n)))?.(body.slice(2 + n + (type & 6 ? 2 : 0))); }
      }) as Uint8Array<ArrayBuffer>;
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      this.rest = new Uint8Array();
      if (this.up) { this.up = false; this.m.changed(); }
      if (this.ws === ws) this.timer = setTimeout(() => this.open(), Math.min(30_000, 1500 * 2 ** this.tries++)) as unknown as number;
    };
    this.ping = setInterval(() => { if (ws.readyState === 1) ws.send(frame(0xc0, []) as any); }, 25_000) as unknown as number;
  }
  private subscribe(topic: string): void { this.ws!.send(frame(0x82, [0, 1, ...str(topic), 0]) as any); }
  say(topic: string, data: Uint8Array): void { if (this.up) this.ws!.send(frame(0x30, [...str(topic), ...data]) as any); }
  close(): void { const ws = this.ws; this.ws = null; clearTimeout(this.timer); clearInterval(this.ping); ws?.close(); }
}

/** All the servers at once. Whatever arrives first counts. Call listen() right after making one. */
export class Meeting {
  readonly topics = new Map<string, (data: Uint8Array) => void>();
  private readonly servers: Server[];
  onState: (up: number) => void = () => {};
  private isReady!: () => void;
  /** At least one server hears us. */
  readonly ready = new Promise<void>((ok) => { this.isReady = ok; });
  constructor(urls: readonly string[]) { this.servers = urls.map((u) => new Server(u, this)); }
  changed(): void { const n = this.servers.filter((s) => s.up).length; if (n) this.isReady(); this.onState(n); }
  listen(topic: string, f: (data: Uint8Array) => void): void { this.topics.set(topic, f); }
  say(topic: string, data: Uint8Array): void { for (const s of this.servers) s.say(topic, data); }
  close(): void { for (const s of this.servers) s.close(); }
}

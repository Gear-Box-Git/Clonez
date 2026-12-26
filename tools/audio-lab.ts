/** Runs inside the browser: renders the real game audio offline and measures it. Driven by audio-check.ts. */
import { GameAudio, matchIntensity, type Track, type UiSound } from '../src/audio/audio';
import { SONGS, read } from '../src/audio/songs';
import { ARENAS } from '../src/sim/arenas';
import { Sim } from '../src/sim/sim';
import type { Dir, Mode, SimEvent } from '../src/sim/types';

const RATE = 44100;
/** Chrome's compressor needs a moment after a context starts, so effects are measured from here on. */
export const LEAD = 0.3;
export interface Stats { peak: number; rms: number; loud: number; bad: number; tail: number; centre: number; onset: number; width: number; speed: number }
const db = (x: number) => (x > 0 ? Math.round(200 * Math.log10(x)) / 10 : -120);
const renders = new Map<string, AudioBuffer>();

async function render(name: string, seconds: number, script: (a: GameAudio) => ((t: number) => void) | void, every = 0.1): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * seconds), RATE);
  let seed = 7;
  const a = new GameAudio({ ctx, now: () => ctx.currentTime, rand: () => ((seed = (seed * 16807) % 2147483647) / 2147483647) });
  // Like the game: things happen while the clock runs, not all at the start.
  const step = script(a);
  if (step) {
    step(0);
    for (let i = 1; i * every < seconds - 0.01; i++) void ctx.suspend(i * every).then(() => { step(i * every); void ctx.resume(); });
  }
  const t0 = performance.now(), buf = await ctx.startRendering();
  renders.set(name, buf);
  speeds.set(name, (seconds * 1000) / (performance.now() - t0));
  return buf;
}
const speeds = new Map<string, number>();

/** K-weighting, near enough: a shelf up top and a cut down low. */
async function loudness(buf: AudioBuffer): Promise<number> {
  const c = new OfflineAudioContext(2, buf.length, RATE), s = c.createBufferSource(), hi = c.createBiquadFilter(), lo = c.createBiquadFilter();
  s.buffer = buf; hi.type = 'highshelf'; hi.frequency.value = 1500; hi.gain.value = 4; lo.type = 'highpass'; lo.frequency.value = 38; lo.Q.value = 0.5;
  s.connect(hi).connect(lo).connect(c.destination); s.start();
  const o = await c.startRendering(), l = o.getChannelData(0), r = o.getChannelData(1), win = Math.min(l.length, Math.floor(RATE * 0.1)), all: number[] = [];
  for (let i = 0; i + win <= l.length; i += win) { let e = 0; for (let k = i; k < i + win; k++) e += l[k] ** 2 + r[k] ** 2; all.push(e / win); }
  const top = Math.max(...all), live = all.filter((e) => e > top / 100);
  return Math.round(10 * (-0.691 + 10 * Math.log10(live.reduce((a, b) => a + b, 0) / live.length + 1e-12))) / 10;
}

async function stats(name: string): Promise<Stats> {
  const b = renders.get(name)!, l = b.getChannelData(0), r = b.getChannelData(1);
  let peak = 0, e = 0, bad = 0, onset = -1, diff = 0;
  for (let i = 0; i < l.length; i++) {
    const m = Math.max(Math.abs(l[i]), Math.abs(r[i]));
    if (!Number.isFinite(l[i]) || !Number.isFinite(r[i])) { bad++; continue; }
    if (m > peak) peak = m;
    if (onset < 0 && m > 0.03) onset = i / RATE;
    e += (l[i] ** 2 + r[i] ** 2) / 2;
    diff += (l[i] - r[i]) ** 2 / 4;
  }
  let tail = 0;
  for (let i = l.length - 2000; i < l.length; i++) tail = Math.max(tail, Math.abs(l[i]));
  // Spectral centre over the whole thing.
  let num = 0, den = 0;
  for (let i = 0; i + 4096 <= l.length; i += Math.max(4096, Math.floor(l.length / 60))) spectrum(l, i, 4096).forEach((p, k) => { num += p * k * RATE / 4096; den += p; });
  return { peak: db(peak), rms: db(Math.sqrt(e / l.length)), loud: await loudness(b), bad, tail: db(tail), centre: Math.round(num / (den || 1)), onset: Math.round(onset * 1e4) / 10, width: Math.round(100 * Math.sqrt(diff / (e || 1))), speed: Math.round(speeds.get(name)!) };
}

/** Power spectrum. Plain radix-2, Hann window. */
function spectrum(x: Float32Array, at: number, n: number): Float64Array {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    re[j] = (x[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    let m = n >> 1;
    while (m >= 1 && j & m) { j ^= m; m >>= 1; }
    j |= m;
  }
  for (let len = 2; len <= n; len <<= 1) for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
    const a = (-2 * Math.PI * k) / len, c = Math.cos(a), s = Math.sin(a), p = i + k, q = p + len / 2;
    const xr = re[q] * c - im[q] * s, xi = re[q] * s + im[q] * c;
    re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
  }
  return Float64Array.from({ length: n / 2 }, (_, i) => re[i] ** 2 + im[i] ** 2);
}
/** Strongest pitch in a window, in Hz, with the peak read between bins. */
export function pitchAt(name: string, t: number, lo = 60, hi = 5000, n = 4096): number {
  const x = renders.get(name)!.getChannelData(0), m = 32768, w = new Float32Array(m), a = Math.floor((t + LEAD) * RATE);
  for (let i = 0; i < n; i++) w[i] = (x[a + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  // Zero-padded for a finer reading; the window sits in the middle of a flat part of the outer one.
  const pad = new Float32Array(m); pad.set(w.subarray(0, n), (m - n) / 2);
  const p = spectrum(pad, 0, m);
  let best = 0, bi = 0;
  for (let i = Math.floor((lo * m) / RATE); i < (hi * m) / RATE; i++) if (p[i] > best) { best = p[i]; bi = i; }
  return Math.round((bi * RATE * 10) / m) / 10;
}

export function match(mode: Mode = 'classic', arena = 0, looks = [0, 1, 2, 3]): Sim { return new Sim({ mode, arena: ARENAS[arena], looks, seed: 5 }); }

/** Every effect by name, driven through the public API with real events. */
const FX: Record<string, { s: number; mode?: Mode; look?: number; ev: [number, ((sim: Sim) => SimEvent[]) | UiSound][] }> = {};
const NAMES = ['fins', 'ears', 'bobbles', 'hats'];
NAMES.forEach((n, crew) => {
  const hop = (moved: number, blocked = 0): SimEvent => ({ type: 'hop', crew, dir: 0, moved, blocked });
  FX[`hop1 ${n}`] = { s: 0.6, ev: [[0, () => [hop(1)]]] };
  FX[`hop3 ${n}`] = { s: 0.6, ev: [[0, () => [hop(3)]]] };
  FX[`hop6 ${n}`] = { s: 0.6, ev: [[0, () => [hop(6)]]] };
  FX[`popbonk ${n}`] = { s: 0.6, ev: [[0, () => [{ type: 'bump', crew, clone: 1, x: 0, y: 0, dir: 2, into: 'wall' }, hop(2, 1)]]] };
  FX[`teeter ${n}`] = { s: 0.7, ev: [[0, () => [{ type: 'teeter', crew, clones: [1] }]]] };
  FX[`stamp2 ${n}`] = { s: 1, ev: [[0, () => [{ type: 'clone', crew, clone: 1, x: 3, y: 1, dir: 0, count: 2 }]]] };
  FX[`stamp6 ${n}`] = { s: 1, ev: [[0, () => [{ type: 'clone', crew, clone: 1, x: 3, y: 1, dir: 0, count: 6 }]]] };
  FX[`ready ${n}`] = { s: 1.2, ev: [[0, () => [{ type: 'ready', crew }]]] };
  FX[`shovehit ${n}`] = { s: 1, ev: [[0, () => [{ type: 'shoved', crew: (crew + 1) % 4, by: crew, clone: 1, dir: 0 }, { type: 'shove', crew, hits: 1 }]]] };
  FX[`fall ${n}`] = { s: 2.6, ev: [[0, () => [{ type: 'fall', crew, clone: 1, x: 3, y: 1, by: null, left: 1 }]]] };
  FX[`wipe ${n}`] = { s: 2.6, ev: [[0, () => [{ type: 'wipe', crew }]]] };
  FX[`respawn ${n}`] = { s: 1.4, ev: [[0, () => [{ type: 'respawn', crew, x: 3, y: 1 }]]] };
  const pat = (sim: Sim, holder: number | null, progress: number) => { sim.patterns.length = 1; sim.patterns[0].holder = holder; sim.patterns[0].progress = progress; return sim.patterns[0]; };
  for (const pts of [3, 4, 5]) FX[`lock${pts} ${n}`] = {
    s: 4.2, ev: [[0, (s) => [{ type: 'hold', crew, pattern: pat(s, crew, 0).id }]], [1, (s) => { const p = s.patterns[0]; s.patterns = []; return [{ type: 'lock', crew, pattern: p.id, points: pts, cells: p.cells, total: pts }]; }]],
  };
  FX[`break ${n}`] = { s: 2, ev: [[0, (s) => [{ type: 'hold', crew, pattern: pat(s, crew, 0).id }]], [0.75, (s) => [{ type: 'break', crew, pattern: pat(s, null, 0).id, progress: 0.75 }]]] };
});
const one = (name: string, s: number, ...e: SimEvent[]) => { FX[name] = { s, ev: [[0, () => e]] }; };
one('refuse', 0.5, { type: 'cloneFail', crew: 0, reason: 'charging' });
one('shove miss', 0.6, { type: 'shove', crew: 0, hits: 0 });
one('shove hits4', 1, { type: 'shove', crew: 0, hits: 4 });
one('ice shove', 0.8, { type: 'shoved', crew: 0, by: 1, clone: 1, dir: 0 });
one('out', 2.5, { type: 'out', crew: 0, place: 3 });
one('lit', 1.6, { type: 'lit', pattern: 9, cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }] });
one('belt', 1, { type: 'belt' });
one('slideHit', 0.8, { type: 'slideHit', x: 2, y: 2 });
one('crack hp3', 0.5, { type: 'crack', x: 2, y: 2, hp: 3 });
one('crack hp0', 0.5, { type: 'crack', x: 2, y: 2, hp: 0 });
one('shake', 1.4, { type: 'shake', x: 2, y: 2 });
one('drop', 1.3, { type: 'drop', x: 2, y: 2 });
one('return', 0.8, { type: 'return', x: 2, y: 2 });
one('clock 60', 1.9, { type: 'clock', seconds: 60 });
one('clock 7', 0.5, { type: 'clock', seconds: 7 });
one('clock 2', 0.9, { type: 'clock', seconds: 2 });
one('overtime', 2.8, { type: 'overtime' });
one('solved', 3.4, { type: 'solved' });
one('failed', 2.4, { type: 'failed' });
one('end', 4.6, { type: 'end', winners: [0] });
for (const u of ['move', 'ok', 'back', 'join', 'leave', 'start', 'count', 'go', 'star', 'pause'] as UiSound[]) FX[`ui ${u}`] = { s: 1.9, ev: [[0, u]] };

export const fxNames = () => Object.keys(FX);
export async function fx(name: string): Promise<Stats> {
  const f = FX[name];
  await render(name, f.s + LEAD, (a) => {
    const sim = match(f.mode), todo = [...f.ev];
    sim.patterns.length = 1;
    return (t) => { while (todo.length && todo[0][0] + LEAD <= t + 1e-6) { const e = todo.shift()![1]; if (typeof e === 'string') a.ui(e); else a.events(e(sim), sim); } };
  }, 0.05);
  const s = await stats(name);
  return { ...s, onset: Math.round((s.onset - LEAD * 1000) * 10) / 10 };
}

export async function song(track: Track, arena: string | undefined, seconds: number, hot = 0): Promise<Stats & { name: string }> {
  const name = `${track}${arena ? ` ${arena}` : ''}${hot ? ` hot${hot}` : ''}`;
  await render(name, seconds, (a) => { a.intensity(hot); a.music(track, arena); return (t) => a.pump(t + 0.22); });
  return { name, ...(await stats(name)) };
}

/** How loud each part of a tune is by itself. */
export async function stems(track: Track, arena?: string, hot = 0): Promise<Record<string, number>> {
  const out: Record<string, number> = {}, parts = ['lead', 'bass', 'comp', 'arp', 'drums'];
  for (const part of parts) {
    await render('stem', 34, (a) => {
      a.intensity(hot); a.music(track, arena);
      const p = (a as unknown as { current: Record<string, GainNode> }).current;
      for (const o of parts) if (o !== part) p[o].gain.value = 0;
      return (t) => a.pump(t + 0.22);
    });
    out[part] = await loudness(renders.get('stem')!);
  }
  return out;
}

/** Listen to the lead alone and compare it with the written notes. */
export async function tuned(track: Track, arena?: string): Promise<number> {
  const id = track === 'match' ? arena! : track, s = SONGS[id], beat = 60 / s.bpm, r = s.swing ?? 0.5, [, base] = s.leads[0];
  await render('tuned', 24, (a) => {
    a.music(track, arena);
    const p = (a as unknown as { current: Record<string, GainNode> }).current;
    for (const o of ['bass', 'comp', 'arp', 'drums']) p[o].gain.value = 0;
    return (t) => a.pump(t + 0.22);
  });
  let ok = 0, all = 0;
  for (const n of read(s, s.sections.A).notes) {
    const b = n.bar * 4 + Math.floor(n.step / 4), i = n.step % 4, t = 0.05 + (b + (i < 2 ? (i / 2) * r : r + ((i - 2) / 2) * (1 - r))) * beat;
    const want = 440 * 2 ** ((base + s.root + n.semi - 69) / 12), got = pitchAt('tuned', t + 0.01 - LEAD, want * 0.55, want * 1.8);
    all++;
    if (Math.abs(1200 * Math.log2(got / want)) < 40) ok++;
  }
  return Math.round((100 * ok) / all);
}

/** Do the tunes add up, and do long notes sit on their chords? */
export function theory(): Record<string, { bars: number; seconds: number; inChord: number; range: string; clashes: string[] }> {
  const out: ReturnType<typeof theory> = {};
  for (const [id, s] of Object.entries(SONGS)) {
    let good = 0, all = 0, lo = 99, hi = -99;
    const clashes: string[] = [];
    for (const [k, sec] of Object.entries(s.sections)) for (const n of read(s, sec).notes) {
      lo = Math.min(lo, n.semi); hi = Math.max(hi, n.semi);
      if (n.len < 4 && n.step % 8) continue;
      const c = read(s, sec).chords[n.bar * 2 + (n.step >= 8 ? 1 : 0)];
      all++;
      if (c.tones.includes(((n.semi % 12) + 12) % 12)) good++; else clashes.push(`${k}${n.bar + 1}@${n.step}`);
    }
    const bars = s.order.reduce((n, p) => n + read(s, s.sections[p.s]!).bars, 0);
    out[id] = { bars, seconds: Math.round((bars * 240) / s.bpm), inChord: Math.round((100 * good) / all), range: `${lo}..${hi}`, clashes };
  }
  return out;
}

/** Same event from each crew must be the same samples in Copycat. */
export async function secret(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const kinds: Record<string, (crew: number) => SimEvent[]> = {
    hop: (crew) => [{ type: 'hop', crew, dir: crew as Dir, moved: crew + 1, blocked: 0 }],
    bonk: (crew) => [{ type: 'bump', crew, clone: 1, x: 0, y: 0, dir: 2, into: 'wall' }, { type: 'hop', crew, dir: 0, moved: 1, blocked: crew + 1 }],
    clone: (crew) => [{ type: 'clone', crew, clone: 1, x: crew * 2, y: 1, dir: 0, count: crew + 2 }],
    ready: (crew) => [{ type: 'ready', crew }],
    refuse: (crew) => [{ type: 'cloneFail', crew, reason: 'charging' }],
    shove: (crew) => [{ type: 'shoved', crew: (crew + 1) % 4, by: crew, clone: 1, dir: 0 }, { type: 'shove', crew, hits: 1 }],
    fall: (crew) => [{ type: 'fall', crew, clone: 1, x: crew * 2, y: 1, by: null, left: crew }],
    wipe: (crew) => [{ type: 'wipe', crew }, { type: 'respawn', crew, x: crew * 2, y: 1 }],
    teeter: (crew) => [{ type: 'teeter', crew, clones: [1] }],
  };
  for (const [k, f] of Object.entries(kinds)) {
    let ref: Float32Array | null = null, worst = 0;
    for (let crew = 0; crew < 4; crew++) {
      const b = await render('secret', 1.5, (a) => { const sim = match('copycat'); sim.patterns = []; a.events(f(crew), sim); });
      const both = new Float32Array(b.length * 2); both.set(b.getChannelData(0)); both.set(b.getChannelData(1), b.length);
      if (ref) for (let i = 0; i < both.length; i++) worst = Math.max(worst, Math.abs(both[i] - ref[i]));
      else ref = both;
    }
    out[k] = worst;
  }
  return out;
}

/** Four crews mashing buttons in a real match, with the music on. */
export async function brawl(mode: Mode, arena: number, seconds: number, music: Track | null, skip = 0): Promise<Stats & { events: number; most: number }> {
  let events = 0, most = 0;
  const name = `brawl ${mode} ${arena}${music ? '' : ' fx only'}`;
  await render(name, seconds, (a) => {
    const sim = new Sim({ mode, arena: ARENAS[arena], looks: [0, 1, 2, 3], seed: 11, rules: { chargeTime: 1 } });
    let seed = 99;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const input = sim.crews.map(() => ({ dir: null as Dir | null, clone: false, shove: false }));
    const step = () => {
      for (const i of input) { if (rnd() < 0.08) i.dir = rnd() < 0.15 ? null : (Math.floor(rnd() * 4) as Dir); i.clone = rnd() < 0.06; i.shove = rnd() < 0.03; }
      return sim.step(input);
    };
    for (let i = 0; i < skip * 60; i++) step();
    if (music) a.music(music, ARENAS[arena].id);
    return (t) => {
      a.pump(t + 0.22);
      if (sim.over) return;
      const e = step();
      events += e.length;
      a.intensity(matchIntensity(sim));
      a.events(e, sim);
      most = Math.max(most, (a as unknown as { synth: { busy: number } }).synth.busy);
    };
  }, 1 / 60);
  return { ...(await stats(name)), events, most };
}

/** Pause, resume and change of track: level in each half second. */
export async function timeline(): Promise<number[]> {
  const b = await render('timeline', 10, (a) => {
    a.music('menu');
    return (t) => {
      if (Math.abs(t - 2) < 0.02) a.duck(true);
      if (Math.abs(t - 4) < 0.02) a.duck(false);
      if (Math.abs(t - 5.5) < 0.02) a.music('match', 'ice');
      if (Math.abs(t - 8) < 0.02) a.music(null);
      a.pump(t + 0.22);
    };
  }, 0.05);
  const x = b.getChannelData(0), out: number[] = [];
  for (let i = 0; i < 20; i++) { let e = 0; for (let k = 0; k < RATE / 2; k++) e += x[i * RATE / 2 + k] ** 2; out.push(db(Math.sqrt(e / (RATE / 2)))); }
  return out;
}

/** Waveform over spectrogram (log pitch) for a list of renders. Returns a PNG data URL. */
export function picture(names: string[], cols = 4, seconds?: number): string {
  const W = 300, H = 170, c = document.createElement('canvas'), rows = Math.ceil(names.length / cols);
  c.width = W * cols; c.height = H * rows;
  const g = c.getContext('2d')!;
  g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
  names.forEach((name, i) => {
    const b = renders.get(name)!, x = b.getChannelData(0), n = Math.min(x.length, Math.floor((seconds ?? 1e9) * RATE)), ox = (i % cols) * W, oy = Math.floor(i / cols) * H, w = W - 6;
    g.fillStyle = '#5cf';
    for (let px = 0; px < w; px++) { let m = 0; for (let k = Math.floor((px * n) / w); k < ((px + 1) * n) / w; k++) m = Math.max(m, Math.abs(x[k])); g.fillRect(ox + px, oy + 34 - m * 20, 1, Math.max(1, m * 40)); }
    for (let px = 0; px < w; px++) {
      const p = spectrum(x, Math.max(0, Math.floor((px * n) / w) - 1024), 2048);
      for (let y = 0; y < 108; y++) {
        const f = 60 * 200 ** (1 - y / 108), v = Math.max(0, Math.min(1, (10 * Math.log10(p[Math.min(1023, Math.round((f * 2048) / RATE))] + 1e-9) + 30) / 75));
        if (v > 0) { g.fillStyle = `hsl(${270 - v * 230} 90% ${v * 60}%)`; g.fillRect(ox + px, oy + 57 + y, 1, 1); }
      }
    }
    g.fillStyle = '#fff'; g.font = '11px sans-serif'; g.fillText(name, ox + 4, oy + 11);
  });
  return c.toDataURL('image/png');
}

export function wav(name: string): string {
  const b = renders.get(name)!, n = b.length, v = new DataView(new ArrayBuffer(44 + n * 4)), tag = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  tag(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); tag(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) for (const ch of [0, 1]) v.setInt16(44 + i * 4 + ch * 2, b.getChannelData(ch)[i] * 32767, true);
  let s = ''; const u = new Uint8Array(v.buffer);
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return btoa(s);
}

/** The real thing in real time: unlock, play, hide, come back. */
export async function live(): Promise<Record<string, unknown>> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const a = new GameAudio(), sim = match();
  a.ui('ok'); a.events([{ type: 'belt' }], sim); a.music('menu'); a.duck(true); a.duck(false);
  a.unlock(); a.unlock();
  const ctx = (a as unknown as { ctx: AudioContext }).ctx, first = ctx.state;
  a.ui('ok');
  await wait(600);
  const running = ctx.state;
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await wait(200);
  const hidden = ctx.state;
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await wait(300);
  const back = ctx.state, t = ctx.currentTime;
  await wait(300);
  const g = globalThis as unknown as Record<string, unknown>, keep = g.AudioContext;
  g.AudioContext = undefined; g.webkitAudioContext = undefined;
  const b = new GameAudio(); b.unlock(); b.music('menu'); b.ui('ok'); b.events([{ type: 'belt' }], sim); b.setVolume({ music: 0.5 }); b.duck(true); b.intensity(1);
  g.AudioContext = keep;
  const out = { first, running, hidden, back, advances: ctx.currentTime > t, latencyMs: Math.round(ctx.baseLatency * 1000), missingIsSilent: true };
  await ctx.close();
  return out;
}

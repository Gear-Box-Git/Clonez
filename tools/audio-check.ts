/**
 * Renders every tune and effect in headless Chrome and checks the numbers.
 *   npx tsx tools/audio-check.ts            tables and checks
 *   npx tsx tools/audio-check.ts --wav      also writes .shots/audio/*.wav to listen to
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { open } from './browser';
import type * as Lab from './audio-lab';

const wav = process.argv.includes('--wav'), dir = '.shots/audio';
mkdirSync(dir, { recursive: true });
const server = await createServer({ configFile: false, cacheDir: '/tmp/clonez-audio-vite', appType: 'custom', optimizeDeps: { noDiscovery: true }, logLevel: 'error', server: { port: 5399, hmr: false, watch: null } });
server.middlewares.use('/lab', (_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><link rel="icon" href="data:,"><title>lab</title>'); });
await server.listen();
const { page, errors, close } = await open(`${server.resolvedUrls!.local[0]}lab`);
type Fns = Omit<typeof Lab, 'LEAD'>;
const call = async <K extends keyof Fns>(k: K, ...args: Parameters<Fns[K]>): Promise<Awaited<ReturnType<Fns[K]>>> =>
  (await page.evaluate(`import('/tools/audio-lab.ts').then((m) => m.${k}(...${JSON.stringify(args)}))`)) as never;

const faults: string[] = [];
const check = (ok: boolean, what: string) => { if (!ok) faults.push(what); };
const row = (name: string, s: Lab.Stats) => console.log(`${name.padEnd(20)} peak ${String(s.peak).padStart(6)}  rms ${String(s.rms).padStart(6)}  loud ${String(s.loud).padStart(6)}  tail ${String(s.tail).padStart(6)}  centre ${String(s.centre).padStart(5)}  onset ${String(s.onset).padStart(5)}ms  width ${String(s.width).padStart(3)}%  x${s.speed}`);
const save = async (name: string) => { if (wav) writeFileSync(`${dir}/${name.replace(/ /g, '-')}.wav`, Buffer.from(await call('wav', name), 'base64')); };
const shot = async (file: string, names: string[], cols?: number, seconds?: number) => { writeFileSync(`${dir}/${file}.png`, Buffer.from((await call('picture', names, cols, seconds)).split(',')[1], 'base64')); };

try {
  console.log('--- tunes on paper');
  for (const [id, t] of Object.entries(await call('theory'))) {
    console.log(id.padEnd(10), `${t.bars} bars, ${t.seconds}s, ${t.inChord}% on the chord, steps ${t.range}`, t.clashes.join(' '));
    check(t.bars >= 32 && t.inChord >= 75, `tune ${id}`);
  }
  console.log('--- tunes');
  const songs: [Lab.Stats, string][] = [];
  const list: [Parameters<typeof Lab.song>[0], string | undefined][] = [['menu', undefined], ...['print', 'mirror', 'echo', 'conveyor', 'ice', 'crumble'].map((a) => ['match', a] as ['match', string]), ['last', undefined], ['copycat', undefined], ['puzzle', undefined], ['results', undefined]];
  for (const hot of [0, 1]) for (const [t, a] of list) {
    const s = await call('song', t, a, hot ? 20 : 75, hot);
    row(s.name, s); songs.push([s, s.name]); await save(s.name);
    check(s.bad === 0 && s.peak < -3 && s.loud > -28 && s.loud < -21, `level of ${s.name}`);
  }
  console.log('--- parts of each tune');
  for (const [t, a] of list) console.log((a ?? t).padEnd(10), JSON.stringify(await call('stems', t, a)));
  await shot('songs', songs.slice(0, 11).map((s) => s[1]), 3, 16);
  await shot('songs-hot', songs.slice(11).map((s) => s[1]), 3, 16);
  console.log('--- effects');
  const names = await call('fxNames'), fx = new Map<string, Lab.Stats>();
  for (const n of names) {
    const s = await call('fx', n);
    fx.set(n, s); row(n, s); await save(n);
    check(s.bad === 0 && s.peak < -0.4 && s.peak > -24, `level of ${n}`);
    check(s.tail < -58, `${n} does not end`);
    if (n.startsWith('hop')) check(s.onset < 12, `${n} is late`);
  }
  for (const n of ['fins', 'ears', 'bobbles', 'hats']) {
    const [one, three, six, lock, big] = ['hop1', 'hop3', 'hop6', 'lock3', 'lock5'].map((k) => fx.get(`${k} ${n}`)!);
    check(three.rms > one.rms && six.rms > three.rms, `${n}: more bodies must sound fuller`);
    check(big.loud > lock.loud, `${n}: five plates must beat three`);
    check(one.loud < lock.loud + 2 && one.loud > -24, `${n}: a hop must be clear, yet below a lock`);
  }
  await shot('fx-crews', names.slice(0, 60), 5);
  await shot('fx-rest', names.slice(60), 5);
  console.log('--- pitches (wanted / heard)');
  const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
  for (const [n, t, want] of [['hop1 fins', 0.05, hz(67)], ['hop1 ears', 0.03, hz(84)], ['hop1 bobbles', 0.05, hz(60)], ['hop1 hats', 0.03, hz(48)], ['stamp2 hats', 0.13, hz(55)], ['stamp6 hats', 0.13, hz(72)], ['stamp2 fins', 0.17, hz(72)], ['stamp6 fins', 0.17, hz(88)], ['break fins', 0.35, hz(60) * 2 ** ((11 / 12) * 0.4)], ['break hats', 0.35, hz(48) * 2 ** ((11 / 12) * 0.4)], ['lock3 fins', 1.35, hz(84)], ['ready fins', 0.1, hz(91)]] as [string, number, number][]) {
    const got = await call('pitchAt', n, t, want * 0.7, want * 1.4), cents = Math.round(1200 * Math.log2(got / want));
    console.log(n.padEnd(14), want.toFixed(0), '/', got, `${cents} cents`);
    check(Math.abs(cents) < 75, `pitch of ${n}: ${cents} cents`);
  }
  console.log('--- tune played as written (share of first-section notes heard at the right pitch)');
  for (const [t, a] of list) { const ok = await call('tuned', t, a); console.log((a ?? t).padEnd(10), `${ok}%`); check(ok >= 85, `pitch of tune ${a ?? t}`); }
  console.log('--- copycat: largest sample difference between crews');
  const sec = await call('secret'); console.log(sec);
  for (const [k, v] of Object.entries(sec)) check(v < 1e-6, `copycat ${k} differs by ${v}`);
  console.log('--- four crews mashing');
  for (const [m, a, t] of [['classic', 0, 'match'], ['classic', 0, null], ['classic', 4, 'match'], ['classic', 5, 'match'], ['last', 0, 'last'], ['copycat', 1, 'copycat']] as [Parameters<typeof Lab.brawl>[0], number, Parameters<typeof Lab.brawl>[3]][]) {
    const s = await call('brawl', m, a, 30, t);
    row(`${m} ${a} ${t ?? 'no music'}`, s); console.log(`   ${s.events} events, at most ${s.most} effects at once`);
    check(s.bad === 0 && s.peak <= -0.4, `brawl ${m} ${a}`);
    await save(`brawl ${m} ${a}${t ? '' : ' fx only'}`);
  }
  console.log('--- menu, pause at 2-4 s, ice at 5.5 s, silence from 8 s (dB per half second)\n', (await call('timeline')).join(' '));
  console.log('--- live', await call('live'));
  check(errors.length === 0, `page errors: ${errors.join('; ')}`);
} finally { await close(); await server.close(); }
console.log(faults.length ? `\nFAULTS\n${faults.join('\n')}` : '\nall good');
process.exit(faults.length ? 1 : 0);

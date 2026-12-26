/**
 * Plays many computer-only matches as fast as possible and prints what the balance looks like.
 *   npx tsx tools/tournament.ts                          every arena, mode and crew count
 *   npx tsx tools/tournament.ts --modes last --seeds 20  only some of it
 *   npx tsx tools/tournament.ts --levels hard,easy,easy  who sits where (seats rotate between matches)
 *   npx tsx tools/tournament.ts --levels beginner,easy   a first-time player (see BEGINNER) against easy
 *   npx tsx tools/tournament.ts --caps 6,4               crew limit per bot: is bigger always better?
 *   npx tsx tools/tournament.ts --rules winScore=15,maxClones=5
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Bot, type BotLevel, type Habits } from '../src/ai/bot';
import { RULES } from '../src/config';
import { ARENAS, arenaById } from '../src/sim/arenas';
import { Sim } from '../src/sim/sim';
import type { Mode } from '../src/sim/types';

/** Somebody's first evening: about 25 s per pattern when left alone, never spoils anyone's lock, keeps to four bodies, drops one now and then. */
const BEGINNER: Partial<Habits> = { pace: 0.5, wobble: 0.5, react: 0.9, think: 2, nodes: 600, depth: 18, weight: 4, cap: 4, slip: 0.07, care: 0.7, spoil: 0, reach: 1, bully: 0.05 };
type Level = BotLevel | 'beginner';

interface Job { arena: string; mode: Mode; crews: number; seed: number; levels: Level[]; caps: number[]; rules: Record<string, number> }
interface Result {
  arena: string; mode: Mode; crews: number; seconds: number; end: 'score' | 'clock' | 'overtime' | 'shared' | 'last';
  /** Winning spawn corner (0-3) or -1, and which bot of --levels / --caps won. */
  corner: number; bot: number; top: number; gap: number;
  locks: number; falls: number; knocks: number; shoves: number; bumps: number; hops: number; sizes: number; biggest: number; bySize: number[]; plates: number[];
  special: number; floorDrops: number; think: number; spike: number;
}

function play(job: Job): Result {
  const { mode, crews, seed } = job;
  const sim = new Sim({ mode, arena: arenaById(job.arena), looks: [0, 1, 2, 3].slice(0, crews), seed, rules: job.rules });
  // Seat i is played by bot (i + seed) % crews, so an odd bot out visits every corner.
  const who = sim.crews.map((_, i) => (i + seed) % crews);
  const bots = who.map((w, i) => {
    const level = job.levels[w % job.levels.length], cap = job.caps.length ? { cap: job.caps[w % job.caps.length] } : {};
    return new Bot(i, level === 'beginner' ? 'easy' : level, seed * 31 + 5, level === 'beginner' ? { ...BEGINNER, ...cap } : cap);
  });
  const r: Result = {
    arena: job.arena, mode, crews, seconds: 0, end: 'clock', corner: -1, bot: -1, top: 0, gap: 0, locks: 0, falls: 0, knocks: 0, shoves: 0, bumps: 0, hops: 0,
    sizes: 0, biggest: 0, bySize: [0, 0, 0, 0, 0, 0, 0], plates: [0, 0, 0, 0, 0, 0], special: 0, floorDrops: 0, think: 0, spike: 0,
  };
  let samples = 0, wentOver = false;
  while (!sim.over && sim.tick < 60 * 600) {
    const inputs = bots.map((b) => {
      const a = performance.now(), i = b.think(sim), d = performance.now() - a;
      r.think += d; r.spike = Math.max(r.spike, d);
      return i;
    });
    for (const e of sim.step(inputs)) {
      if (e.type === 'lock') { r.locks++; r.plates[e.points]++; r.bySize[sim.crews[e.crew].clones.length]++; }
      if (e.type === 'overtime') wentOver = true;
      if (e.type === 'fall') { r.falls++; if (e.by !== null) r.knocks++; else if (sim.grid.at(e.x, e.y)) r.floorDrops++; }
      if (e.type === 'shove' && e.hits) r.shoves++;
      if (e.type === 'bump') r.bumps++;
      if (e.type === 'hop') {
        r.hops++;
        const c = sim.crews[e.crew].clones, kind = { echo: 'stripe', ice: 'ice', conveyor: 'belt', crumble: 'crumble' }[job.arena];
        if (job.arena === 'mirror' ? c.some((b) => b.mirrored) : c.some((b) => sim.grid.at(b.x, b.y)?.kind === kind)) r.special++;
      }
    }
    if (sim.tick % 30 === 0) for (const c of sim.crews) if (!c.out) { samples++; r.sizes += c.clones.length; }
  }
  r.think = (r.think * 1000) / sim.tick / crews;
  r.seconds = sim.time;
  r.sizes /= samples;
  r.biggest = Math.max(...sim.crews.map((c) => c.stats.biggest));
  const scores = sim.crews.map((c) => c.score).sort((a, b) => b - a);
  r.top = scores[0];
  r.gap = scores[0] - scores[1];
  r.end = mode === 'last' ? 'last' : sim.winners.length !== 1 ? 'shared' : wentOver ? 'overtime' : sim.time < sim.rules.matchTime ? 'score' : 'clock';
  if (sim.winners.length === 1) { const w = sim.winners[0]; r.corner = crews === 2 ? w * 2 : w; r.bot = who[w]; }
  return r;
}

const arg = (name: string, fallback: string): string => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };

if (process.argv.includes('--worker')) {
  let text = '';
  process.stdin.on('data', (d) => (text += d));
  process.stdin.on('end', () => { for (const job of JSON.parse(text) as Job[]) process.stdout.write(JSON.stringify(play(job)) + '\n'); });
} else void main();

async function main(): Promise<void> {
  const began = Date.now();
  const list = (s: string) => s.split(',').filter(Boolean);
  const arenas = list(arg('arenas', ARENAS.map((a) => a.id).join())), modes = list(arg('modes', 'classic,copycat,last')) as Mode[];
  const counts = list(arg('crews', '2,3,4')).map(Number), seeds = +arg('seeds', '2'), first = +arg('from', '1');
  const levels = list(arg('levels', 'normal')) as Level[], caps = list(arg('caps', '')).map(Number);
  const rules = Object.fromEntries(list(arg('rules', '')).map((r) => { const [k, v] = r.split('='); if (!(k in RULES)) throw new Error('No such rule: ' + k); return [k, +v]; }));
  const jobs: Job[] = [];
  for (let seed = first; seed < first + seeds; seed++) for (const mode of modes) for (const crews of counts) for (const arena of arenas) jobs.push({ arena, mode, crews, seed, levels, caps, rules });

  // Mixed up, or one worker gets all the slow arenas.
  jobs.sort((a, b) => ((a.seed * 7 + arenas.indexOf(a.arena) * 5 + a.crews * 11) % 17) - ((b.seed * 7 + arenas.indexOf(b.arena) * 5 + b.crews * 11) % 17));

  const workers = Math.min(3, Math.max(1, +arg('workers', '3')));
  const results: Result[] = [];
  await Promise.all(Array.from({ length: workers }, (_, w) => new Promise<void>((done, fail) => {
    const p = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--worker'], { stdio: ['pipe', 'pipe', 'inherit'] });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.on('close', (code) => { if (code) return fail(new Error('A worker stopped with code ' + code)); results.push(...text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Result)); done(); });
    p.stdin.end(JSON.stringify(jobs.filter((_, i) => i % workers === w)));
  })));

  const avg = (rs: Result[], f: (r: Result) => number) => rs.reduce((a, r) => a + f(r), 0) / Math.max(1, rs.length);
  const perMinute = (rs: Result[], f: (r: Result) => number) => (rs.reduce((a, r) => a + f(r), 0) / rs.reduce((a, r) => a + r.seconds, 0)) * 60;
  const pct = (v: number) => `${Math.round(v * 100)}%`.padStart(4);
  const num = (v: number, d = 1, w = 5) => v.toFixed(d).padStart(w);
  const at = (rs: Result[], q: number) => [...rs].map((r) => r.seconds).sort((a, b) => a - b)[Math.min(rs.length - 1, Math.floor(rs.length * q))];
  /** Wins per corner, 1.00 = fair share. */
  const corners = (rs: Result[]) => [0, 1, 2, 3].map((k) => {
    const seated = rs.filter((r) => r.corner >= 0 && (r.crews === 2 ? k % 2 === 0 : k < r.crews));
    const fair = seated.reduce((a, r) => a + 1 / r.crews, 0);
    return fair ? (seated.filter((r) => r.corner === k).length / fair).toFixed(2) : '  - ';
  }).join(' ');
  const share = (a: number[], from: number) => { const t = a.reduce((x, y) => x + y, 0) || 1; return a.slice(from).map((v, i) => `${i + from}:${Math.round((v / t) * 100)}%`).join(' '); };
  const sum = (rs: Result[], f: (r: Result) => number[]) => rs.reduce((a, r) => a.map((v, i) => v + f(r)[i]), f(rs[0]).map(() => 0));

  const row = (name: string, rs: Result[]) => {
    if (!rs.length) return;
    const time = `${num(avg(rs, (r) => r.seconds), 0, 4)}s (${num(at(rs, 0.1), 0, 3)}-${num(at(rs, 0.9), 0, 3)})`;
    const special = pct(rs.reduce((a, r) => a + r.special, 0) / Math.max(1, rs.reduce((a, r) => a + r.hops, 0)));
    if (rs[0].mode === 'last') {
      const falls = rs.reduce((a, r) => a + r.falls, 0) || 1;
      console.log(`${name.padEnd(10)} ${time}  falls/min ${num(perMinute(rs, (r) => r.falls))}  shoved off ${pct(rs.reduce((a, r) => a + r.knocks, 0) / falls)}  knockouts/round ${num(avg(rs, (r) => r.knocks))}  no winner ${pct(avg(rs, (r) => +(r.corner < 0)))}  special ${special}  corners ${corners(rs)}`);
      return;
    }
    const ends = (['score', 'clock', 'overtime', 'shared'] as const).map((e) => `${pct(avg(rs, (r) => +(r.end === e)))}`).join('');
    console.log(`${name.padEnd(10)} ${time} ends${ends}  top ${num(avg(rs, (r) => r.top), 0, 2)} gap ${num(avg(rs, (r) => r.gap), 0, 2)}  /min: locks ${num(perMinute(rs, (r) => r.locks), 1, 4)} falls ${num(perMinute(rs, (r) => r.falls), 1, 4)} knocked ${num(perMinute(rs, (r) => r.knocks), 1, 4)} shoves ${num(perMinute(rs, (r) => r.shoves), 0, 3)} bumps ${num(perMinute(rs, (r) => r.bumps), 0, 3)}  crew ${num(avg(rs, (r) => r.sizes), 1, 3)} max ${num(avg(rs, (r) => r.biggest), 1, 3)}  special ${special}  corners ${corners(rs)}`);
    if (name === 'ALL') console.log(`${' '.repeat(11)}locks by crew size  ${share(sum(rs, (r) => r.bySize), 1)}   by plates  ${share(sum(rs, (r) => r.plates), 3)}   lasting 2-4 min ${pct(avg(rs, (r) => +(r.seconds >= 120 && r.seconds <= 240)))}, shorter ${pct(avg(rs, (r) => +(r.seconds < 120)))}`);
  };
  for (const mode of modes) {
    const m = results.filter((r) => r.mode === mode);
    console.log(`\n${mode.toUpperCase()}   (ends: score, clock, overtime, shared. corners: 1.00 is a fair share)`.slice(0, mode === 'last' ? mode.length : undefined));
    for (const a of arenas) row(a, m.filter((r) => r.arena === a));
    if (counts.length > 1) for (const n of counts) row(`${n} crews`, m.filter((r) => r.crews === n));
    row('ALL', m);
  }
  for (const [name, all] of [['level', levels], ['crew limit', caps]] as const) if (all.length > 1) {
    console.log(`\nWins per ${name}:`, all.map((l, i) => { const rs = results.filter((r) => i < r.crews && r.bot >= 0); return `${l} ${(rs.filter((r) => r.bot === i).length / Math.max(1, rs.reduce((a, r) => a + 1 / r.crews, 0))).toFixed(2)}x`; }).join('   '));
  }
  console.log(`\n${results.length} matches in ${((Date.now() - began) / 1000).toFixed(0)} s. Thinking: ${num(avg(results, (r) => r.think), 0)} us per tick per bot, longest ${Math.max(...results.map((r) => r.spike)).toFixed(1)} ms.`);
}

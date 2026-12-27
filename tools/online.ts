/**
 * Plays online for real: separate browsers, one hosting under a code, the others joining. `npx tsx tools/online.ts [internet|lan]`.
 * Needs Playwright (`npm i --no-save playwright`), which can stand in for a server.
 * The public meeting points are replaced by a small one on this machine. Everything else is what players get.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { broker } from './broker';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as any;
const { createLan } = require('../desktop/lan.cjs');
type Page = any;
const how = process.argv[2] ?? 'internet';
mkdirSync('.shots', { recursive: true });

const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-features=WebRtcHideLocalIpsWithMdns', '--allow-file-access-from-files'] });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errors: string[] = [];
process.on('uncaughtException', (e) => { console.log(errors.join('\n')); console.log(e); process.exit(1); });
const file = 'file://' + resolve('Clonez.html');
const mqtt = broker(5310);
const meetings = [/broker\.emqx\.io/, /broker\.hivemq\.com/, /test\.mosquitto\.org/];
async function machine(name: string, url = file, before?: (p: Page) => Promise<void>): Promise<Page> {
  const p = await (await b.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  p.on('pageerror', (e: Error) => errors.push(`${name}: ${e.stack}`));
  p.on('console', (m: any) => { if (m.type() === 'error' && !/ERR_|net::/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  // One of the three is down, on purpose.
  await p.routeWebSocket(meetings[0], (ws: any) => { void ws.close(); });
  for (const m of meetings.slice(1)) await p.routeWebSocket(m, (ws: any) => { const s = new WebSocket('ws://127.0.0.1:5310', 'mqtt'); s.binaryType = 'arraybuffer'; const early: any[] = []; ws.onMessage((d: any) => { if (s.readyState === 1) s.send(d as any); else early.push(d); }); s.onopen = () => early.forEach((d) => s.send(d)); s.onmessage = (e) => ws.send(Buffer.from(e.data)); ws.onClose(() => s.close()); });
  await before?.(p);
  await p.addInitScript((n: string) => { localStorage.setItem('clonez-1', JSON.stringify({ name: n, learned: true, quality: 'low', music: 0, sfx: 0, minutes: 2 })); }, name);
  await p.goto(url);
  await p.waitForFunction('window.clonez && clonez.screen');
  // Drawing in software takes most of the time here, so only pictures get drawn.
  await p.evaluate('(() => { const v = clonez.view; window.realDraw = v.draw.bind(v); v.draw = () => {}; })()');
  return p;
}
const click = async (p: Page, t: string) => { await p.locator('button', { hasText: t }).first().evaluate((e: HTMLElement) => e.click()); await wait(150); };
const until = (p: Page, s: string, ms = 25000) => p.waitForFunction(s, undefined, { timeout: ms });
const shot = async (p: Page, n: string) => { await p.evaluate('new Promise((r) => requestAnimationFrame(() => { realDraw(); r(); }))'); await p.screenshot({ path: `.shots/net-${how}-${n}.png` }); };
const sum = (p: Page) => p.evaluate('(() => { const s = clonez.screen.sim; return s ? { tick: s.tick, over: s.over, scores: s.crews.map((c) => c.score), hops: s.crews.map((c) => c.stats.hops), tags: clonez.screen.tags } : clonez.screen.el.innerText; })()') as Promise<any>;
const say = (...a: unknown[]) => console.log(`${(performance.now() / 1000).toFixed(1)}s`, ...a);

let lan: any = null;
const host = await machine('Hana', file, how === 'lan' ? async (p) => {
  // The door of the Windows app, reached from a plain browser page.
  let tell: (e: object) => void = () => {};
  lan = createLan(resolve('Clonez.html'), (e: object) => tell(e), { port: 5320, shout: 5319 });
  tell = (e) => void p.evaluate((x: object) => (window as any).__lan?.(x), e).catch(() => {});
  await p.exposeFunction('lanCall', (f: string, ...a: any[]) => lan[f](...a));
  await p.addInitScript(`{ const c = (f) => (...a) => lanCall(f, ...a); window.desktop = { fullScreen() {}, quit() {}, lan: { open: c('open'), update: c('update'), shut: c('shut'), send: c('send'), kick: c('kick'), search: c('search'), on: (f) => { window.__lan = f; } } }; }`);
} : undefined);
await click(host, 'Play online'); await shot(host, '1-menu');
await click(host, 'Open a game');
if (how === 'lan') await until(host, 'clonezOnline().addresses.length'); else await until(host, 'clonezOnline().meets');
const { code, addresses } = await host.evaluate('({ code: clonezOnline().code, addresses: clonezOnline().addresses })') as any;
say('open', code, addresses);

const join = async (name: string) => {
  const p = await machine(name, how === 'lan' ? `http://127.0.0.1:${addresses[0].split(":")[1]}` : file);
  if (how !== 'lan') { await click(p, 'Play online'); await p.locator('input').nth(1).fill(code.toLowerCase()); }
  await click(p, 'Join');
  await until(p, 'clonezOnline().room');
  await until(p, 'clonezOnline().room.view.seats.some((s) => s.mine)');
  say(name, 'is in');
  return p;
};
if (how !== 'lan') { const p = await machine('Lost'); await click(p, 'Play online'); await p.locator('input').nth(1).fill('QQQQQQ'); await click(p, 'Join'); await p.waitForFunction("document.querySelector('.says').textContent.startsWith('No open game')", undefined, { timeout: 40000 }); say('wrong code: told so'); await p.context().close(); }
const g1 = await join('Gus'), g2 = await join('Ivy');
await wait(400); await shot(host, '2-room'); await shot(g1, '2-room-guest');
await click(host, 'Choose a game'); await shot(host, '3-setup');
await click(host, 'Start');
for (const p of [g1, g2]) await until(p, 'clonez.screen.sim && clonez.screen.sim.tick > 20');
say('match is on'); await shot(g1, '4-match');
// Everybody hops about for a while.
const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW', 'KeyF'];
for (let i = 0; i < 24; i++) await Promise.all([host, g1, g2].map(async (p, k) => { await p.keyboard.press(keys[(i + k) % 5], { delay: 60 }); await wait(90); }));
await wait(500);
const all = await Promise.all([host, g1, g2].map(sum)); all.forEach((s) => say(JSON.stringify(s)));
if (all.some((s) => s.hops[0] < 5 || s.hops[1] < 5 || s.hops[2] < 5)) errors.push('somebody could not move');
await shot(g1, '5-match');
const check = async (p: Page, n: string) => { const bad = await p.evaluate('clonez.screen.net.play_.bad'); const lag = await p.evaluate('clonez.screen.net.play_.ahead'); say(n, 'differs:', bad, 'ahead:', lag); if (bad) errors.push(`${n} saw another match`); };
await check(g1, 'Gus'); await check(g2, 'Ivy');
await g2.context().close();
await until(host, 'clonez.screen.players === undefined && clonezOnline().room.ids().length === 1', 15000);
say('Ivy left; a computer plays on:', await host.evaluate('clonez.screen.net.bots.map((b) => !!b)'));
if (how !== 'lan') {
  // Gus loses the line for a moment and comes back.
  await g1.evaluate('clonezOnline().room.link.pc.close(); clonezOnline().room.link.onClose()');
  await until(g1, "clonezOnline().room.state === 'on' && clonez.screen.sim && clonez.screen.sim.tick > 60", 40000);
  await wait(1500);
  say('Gus is back:', JSON.stringify(await sum(g1)), await g1.evaluate('clonez.screen.setup.seats.map((s) => s.device)'));
  await check(g1, 'Gus');
}
// Finish quickly.
await host.evaluate('clonez.screen.sim.crews[0].score = 40'); // the guest notices, asks for the match again, and sees the end
await until(host, "document.querySelector('.results')", 40000); await until(g1, "document.querySelector('.results')", 40000);
await wait(700); await shot(g1, '6-results'); say('results:', (await g1.evaluate("document.querySelector('.results h2').textContent")));
await click(host, 'Play again'); await until(g1, 'clonez.screen.sim && clonez.screen.sim.tick > 5 && !clonez.screen.sim.over'); say('second match is on');
// Last crew standing has several rounds: the host starts each one.
const fell = 'clonez.screen.sim.crews.forEach((c, i) => { if (i) c.out = true; })';
await click(host, '❚❚'); await click(host, 'Stop the match'); await until(g1, "document.querySelector('.lobby')");
await click(host, 'Choose a game'); await click(host, 'Last crew standing'); await click(host, 'Start');
for (const round of [1, 2]) {
  await until(host, `clonez.screen.sim?.tick > 5 && !clonez.screen.sim.over && clonez.screen.wins[0] === ${round - 1}`); await until(g1, 'clonez.screen.sim?.tick > 5 && !clonez.screen.sim.over');
  await host.evaluate(fell); await until(g1, `clonez.screen.sim?.over || document.querySelector('.results')`); say(`round ${round} is over for the guest too`);
}
await until(g1, "document.querySelector('.results')"); say('score:', await g1.evaluate("[...document.querySelectorAll('.block b')].map((e) => e.textContent).join()"));
await click(host, 'Play again'); await until(g1, 'clonez.screen.sim && clonez.screen.sim.tick > 5 && !clonez.screen.sim.over');
await host.keyboard.press('Escape'); await wait(300); await shot(host, '7-menu');
await click(host, 'Stop the match'); await until(g1, "document.querySelector('.lobby')"); say('back in the room');
await click(host, 'Leave'); await click(host, 'Close it'); await until(g1, "document.querySelector('.says')?.textContent.includes('closed')"); say('closed');
console.log(errors.length ? errors.join('\n') : 'no errors', '| messages through the meeting point:', mqtt.log.length);
lan?.shut(); mqtt.close(); await b.close(); process.exit(errors.length ? 1 : 0);

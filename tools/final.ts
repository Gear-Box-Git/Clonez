/** Smoke test of the finished file, in real time, opened the way a player opens it. */
import { open } from './browser';
import { resolve } from 'node:path';
const { page, errors, close } = await open('file://' + resolve('Clonez.html'), 640, 360);
const requests: string[] = [];
page.on('request', (r) => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
await page.waitForFunction('window.clonez && clonez.screen');
await wait(800);
for (const k of ['KeyW', 'KeyW', 'KeyF', 'KeyF', 'KeyF']) { await page.keyboard.press(k as any, { delay: 40 }); await wait(500); }
await wait(700); await page.keyboard.press('KeyF', { delay: 40 });
await page.waitForFunction('clonez.screen.sim && clonez.screen.sim.tick > 5', { timeout: 60000 });
const x0 = await page.evaluate('clonez.screen.sim.crews[0].stats.hops') as number;
for (let i = 0; i < 6; i++) { await page.keyboard.press(i % 2 ? 'KeyA' : 'KeyD', { delay: 60 }); await wait(400); }
const s = await page.evaluate('({hops: clonez.screen.sim.crews[0].stats.hops, tick: clonez.screen.sim.tick, mode: clonez.screen.setup.mode, arena: clonez.screen.setup.arena})') as any;
await page.screenshot({ path: '.shots/final.png' });
console.log({ before: x0, ...s, requests, errors });
await close();

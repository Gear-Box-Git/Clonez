/** Starts the finished Clonez.exe, opens a game in it, joins from a browser and plays. `npx tsx tools/windows-check.ts [lan|internet]`. Used by the GitHub build. */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer, { type Page } from 'puppeteer-core';
const how = process.argv[2] ?? 'lan', exe = process.env.CLONEZ ?? resolve('release/Clonez.exe');
const light = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), say = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
mkdirSync('.shots', { recursive: true });
const app = spawn(exe, ['--window', '--remote-debugging-port=9333', ...light], { stdio: 'ignore' });
const stop = () => { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f']); else app.kill(); };
const errors: string[] = [];
let code = 1;
try {
  let host: Page | undefined;
  for (let i = 0; i < 120 && !host; i++) { await wait(1000); try { const b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null }); host = (await b.pages()).find((p) => p.url().includes('Clonez.html')); } catch { /* still unpacking */ } }
  if (!host) throw new Error('The app did not open');
  const ready = async (p: Page, name: string) => { p.on('pageerror', (e) => errors.push(`${name}: ${e}`)); await p.waitForFunction('window.clonez && clonez.screen', { timeout: 60000 }); await p.screenshot({ path: `.shots/win-${how}-${name}.png` }); await p.evaluate('clonez.view.draw = () => {}'); };
  await ready(host, 'app');
  say('the app is open');
  const click = async (p: Page, t: string) => { await p.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith(${JSON.stringify(t)})).click()`); await wait(200); };
  await click(host, 'Play online'); await click(host, 'Open a game');
  await host.waitForFunction(how === 'lan' ? 'clonezOnline().addresses.length' : 'clonezOnline().meets', { timeout: 40000 });
  const at = await host.evaluate('({ code: clonezOnline().code, port: clonezOnline().addresses[0]?.split(":")[1] })') as { code: string; port: string };
  say('a game is open', how === 'lan' ? at : '(at a public meeting point)');
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: [...light, '--no-sandbox'], defaultViewport: { width: 640, height: 360 } });
  const guest = await browser.newPage();
  await guest.goto(how === 'lan' ? `http://127.0.0.1:${at.port}/` : 'file://' + resolve('Clonez.html').replaceAll('\\', '/'));
  await ready(guest, 'guest');
  if (how !== 'lan') { await click(guest, 'Play online'); await guest.evaluate(`{ const i = document.querySelectorAll('input')[1]; i.value = '${at.code}'; i.oninput(); }`); }
  await click(guest, 'Join');
  await guest.waitForFunction('clonezOnline().room?.view.seats.some((s) => s.mine) || /No open|cannot|Found the game|No game/.test(document.querySelector(".says")?.textContent)', { timeout: 60000 });
  const why = await guest.evaluate('document.querySelector(".says")?.textContent');
  if (why) throw new Error(String(why));
  say('a guest is in');
  await wait(500); await host.screenshot({ path: `.shots/win-${how}-room.png` });
  await click(host, 'Choose a game'); await click(host, 'Start');
  for (const p of [host, guest]) await p.waitForFunction('clonez.screen.sim && clonez.screen.sim.tick > 60', { timeout: 60000 });
  for (let i = 0; i < 10; i++) { await guest.keyboard.press((['KeyA', 'KeyS', 'KeyD', 'KeyW'] as const)[i % 4], { delay: 60 }); await wait(120); }
  const r = await guest.evaluate('({ hops: clonez.screen.sim.crews[1].stats.hops, differs: clonez.screen.net.play_.bad, ahead: clonez.screen.net.play_.ahead })') as { hops: number; differs: boolean };
  say('played', r);
  if (r.hops < 3 || r.differs) throw new Error('The guest could not play');
  await browser.close();
  if (errors.length) throw new Error(errors.join('\n'));
  code = 0;
} catch (e) { console.error(e, errors); } finally { stop(); }
process.exit(code);

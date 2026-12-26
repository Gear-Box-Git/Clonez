/** A pretend player for play-tests: real key events, fake controllers, and a clock that only moves when told to. */
import { open } from './browser';

export async function player(url = 'http://localhost:5173/', w = 1280, h = 720) {
  const { page, errors, close } = await open(url, w, h);
  await page.waitForFunction('window.clonez && clonez.screen');
  await page.evaluate(`(() => {
    clonez.manual = true; clonez.last = 0; window.T = performance.now() / 1000; window.P = [null, null, null, null];
    navigator.getGamepads = () => window.P;
    // steps without drawing: pictures are slow here
    window.go = (n) => { for (let i = 0; i < n; i++) { T += 1/60; clonez.frame(1/60 + 1e-7, T); } };
    window.plug = (i, more = {}) => { P[i] = { index: i, id: 'Xbox Controller (STANDARD GAMEPAD)', connected: true, mapping: 'standard', axes: [0,0,0,0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), ...more }; };
    window.unplug = (i) => { P[i] = null; };
    window.onTop = () => (clonez.overlays.at(-1) ?? clonez.screen).el;
  })()`);
  const ev = <T = any>(code: string): Promise<T> => page.evaluate(code) as Promise<T>;
  const go = (n = 1) => ev(`go(${n})`);
  const B: Record<string, number> = { A: 0, B: 1, X: 2, Y: 3, start: 9, up: 12, down: 13, left: 14, right: 15 };
  return {
    page, errors, close, ev, go,
    /** Press and let go of a key, holding it for a few frames. */
    async key(code: string, hold = 3, wait = 6) { await page.keyboard.down(code as any); await go(hold); await page.keyboard.up(code as any); await go(wait); },
    down: (code: string) => page.keyboard.down(code as any), up: (code: string) => page.keyboard.up(code as any),
    async pad(i: number, button: string, hold = 3, wait = 6) { await ev(`P[${i}].buttons[${B[button]}].pressed = true; go(${hold}); P[${i}].buttons[${B[button]}].pressed = false; go(${wait})`); },
    async stick(i: number, x: number, y: number, hold = 3, wait = 6) { await ev(`P[${i}].axes = [${x},${y},0,0]; go(${hold}); P[${i}].axes = [0,0,0,0]; go(${wait})`); },
    async click(text: string, wait = 6) {
      const at = await ev(`(() => { const e = [...onTop().querySelectorAll('button,.half,.seat,.option')].filter((b) => b.textContent.includes(${JSON.stringify(text)})).at(-1); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      if (!at) throw new Error(`nothing to click: ${text}`);
      await page.mouse.move(at[0], at[1]); await page.mouse.down(); await page.mouse.up(); await go(wait);
    },
    title: () => ev<string>(`(onTop().querySelector('h2,.logo,.name')?.textContent ?? '?') + ' | ' + (onTop().querySelector('.on')?.textContent ?? '-')`),
    async snap(name: string, wait = 350) {
      await ev('for (let i = 0; i < 40; i++) clonez.view.advance(0, 1 / 60); clonez.view.draw()'); await new Promise((r) => setTimeout(r, wait));
      await page.screenshot({ path: `.shots/${name}.jpg`, type: 'jpeg', quality: 80 });
    },
    /** Words that stick out of their box or the window, and boxes on top of each other. */
    overflow: () => ev<string[]>(`(() => { const out = []; for (const e of onTop().querySelectorAll('button,.pill,.help,.panel,.option,.half,.seat,h2,p,.clock')) { const r = e.getBoundingClientRect(); if (!r.width) continue; const n = (e.className || e.tagName) + ':' + e.textContent.slice(0, 24);
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push('outside ' + n + ' ' + [r.left, r.top, r.right, r.bottom].map(Math.round));
      if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline') out.push('too wide ' + n); }
      const b = [...onTop().querySelectorAll('button,.pill,.clock,.help,.option,.half')].map((e) => [e, e.getBoundingClientRect()]).filter((q) => q[1].width);
      b.forEach(([e, r], i) => b.slice(i + 1).forEach(([f, s]) => { if (e.contains(f) || f.contains(e)) return; if (Math.min(r.right, s.right) - Math.max(r.left, s.left) > 3 && Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 3) out.push('overlap ' + e.textContent.slice(0, 20) + ' / ' + f.textContent.slice(0, 20)); }));
      return out; })()`),
  };
}

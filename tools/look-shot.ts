/**
 * Screenshots of the 3D view. `npx tsx tools/look-shot.ts name [name...]`, or `all`. Pictures land in .shots/look-*.jpg.
 * LOOK_SIZE=1920x1080 sets the window, LOOK_URL the dev server.
 */
import { writeFileSync } from 'node:fs';
import { open } from './browser';
import { SCENES } from './look-scenes';

const [w, h] = (process.env.LOOK_SIZE ?? '1280x720').split('x').map(Number);
const { page, errors, close } = await open((process.env.LOOK_URL ?? 'http://localhost:5173') + '/tools/look.html', w, h);
await page.waitForFunction('window.bench', { timeout: 60000 });
const pick = process.argv.slice(2);
const names = pick[0] === 'all' ? Object.keys(SCENES) : pick;
/** Draw and hand back the picture. With a strip, several moments go side by side in one sheet. */
await page.evaluate(`window.grab = () => { view.draw(); return view.canvas; };
  window.strip = (frames, every, inputs, cols = 4, crop = [0, 0, 1, 1], width = 480) => {
    const c = view.canvas, sx = crop[0] * c.width, sy = crop[1] * c.height, sw = crop[2] * c.width, sh = crop[3] * c.height;
    const W = width, H = Math.round(W * sh / sw), o = document.createElement('canvas'); o.width = W * cols; o.height = H * Math.ceil(frames / cols);
    const g = o.getContext('2d');
    for (let i = 0; i < frames; i++) { run(i ? every : 1, i ? (window.after ?? []) : inputs); if (window.mycam) cam(...window.mycam); view.draw(); g.drawImage(c, sx, sy, sw, sh, (i % cols) * W, Math.floor(i / cols) * H, W, H); }
    return o; };`);
for (const n of names) {
  const t = Date.now();
  const url = await page.evaluate(`(() => { window.after = []; window.mycam = null; const out = (() => { ${SCENES[n]} })(); return (out ?? grab()).toDataURL('image/jpeg', .9); })()`) as string;
  writeFileSync(`.shots/look-${n}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(n, Date.now() - t, 'ms', await page.evaluate('JSON.stringify({calls: view.renderer.info.render.calls, tris: view.renderer.info.render.triangles, geo: view.renderer.info.memory.geometries, tex: view.renderer.info.memory.textures, prog: view.renderer.info.programs.length})'));
}
if (errors.length) console.log(errors.join('\n'));
await close();

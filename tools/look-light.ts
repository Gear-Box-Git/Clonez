/** Prints what the studio lights do to a plain tile: ambient only, key only, both, and in shadow. Handy when tuning. */
import { open } from './browser';
const { page, close } = await open('http://localhost:5173/tools/look.html', 640, 360);
await page.waitForFunction('window.bench');
console.log(await page.evaluate(`(() => { start('print'); run(30);
  const gl = view.renderer.getContext(), px = (x, y, h=0) => { const p = view.toScreen(x, y, h), b = new Uint8Array(4), k = view.renderer.getPixelRatio(); gl.readPixels(p.x * k | 0, (view.canvas.clientHeight - p.y) * k | 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); return [...b].slice(0, 3).join(','); };
  const key = view.scene.children.find((o) => o.isDirectionalLight), out = {}, k = key.intensity;
  const see = (n) => { view.draw(); out[n] = { tile: px(8, 6), wallTop: px(6, 7 - 3, .72), wallFront: px(6, 4.46, .36) , shade: px(7,3.9)}; };
  see('both'); key.intensity = 0; see('ambient'); key.intensity = k; view.scene.environmentIntensity = 0; see('key'); return JSON.stringify(out, null, 1); })()`));
await close();

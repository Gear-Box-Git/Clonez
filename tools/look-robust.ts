/** Loads many matches in a row, in every arena and mode, and checks that nothing piles up. Also draws the portraits. */
import { writeFileSync } from 'node:fs';
import { open } from './browser';
const { page, errors, close } = await open((process.env.LOOK_URL ?? 'http://localhost:5173') + '/tools/look.html', 960, 540);
await page.waitForFunction('window.bench');
const out = await page.evaluate(`(() => { const log = []; const N = bench.N; let seed = 5; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const mem = () => { const i = view.renderer.info; return 'geo ' + i.memory.geometries + ' tex ' + i.memory.textures + ' prog ' + i.programs.length + ' scene ' + (() => { let n = 0; view.scene.traverse(() => n++); return n; })(); };
  for (let round = 0; round < 5; round++) {
    for (const a of ['print', 'mirror', 'echo', 'conveyor', 'ice', 'crumble']) for (const mode of ['classic', 'last', 'copycat']) {
      start(a, { mode, seed: round * 9 + 1, looks: round % 2 ? [2, 0] : [0, 1, 2, 3] });
      for (let k = 0; k < 14; k++) { const inp = sim.crews.map((c) => { if (rnd() < .3) { c.ready = true; c.charge = 1; } return { dir: Math.floor(rnd() * 4), clone: rnd() < .4, shove: rnd() < .3 }; }); run(12, inp); }
      view.draw();
    }
    start('print'); view.draw(); log.push('after ' + (round + 1) * 18 + ' matches: ' + mem());
  }
  return log.join('\\n'); })()`);
console.log(out);
const sheet = await page.evaluate(`(async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 512; const g = c.getContext('2d'); g.fillStyle = '#7a4bd8'; g.fillRect(0, 0, 1280, 512);
  const t = performance.now(); const urls = []; for (let l = 0; l < 5; l++) { urls.push(view.portrait(l), view.portrait(l, 256, { armUp: 0, mouth: 0, armForward: 1 }, -.7)); } const ms = Math.round(performance.now() - t);
  for (let i = 0; i < 10; i++) { const im = new Image(); im.src = urls[i]; await im.decode(); g.drawImage(im, (i >> 1) * 256, (i % 2) * 256); }
  document.title = ms + ' ms for ten portraits, view size after: ' + view.canvas.width + 'x' + view.canvas.height; return c.toDataURL('image/png'); })()`) as string;
console.log(await page.title());
writeFileSync('.shots/look-portraits.png', Buffer.from(sheet.split(',')[1], 'base64'));
await page.evaluate(`view.setQuality('low'); start('print'); view.setReducedMotion(true); lay(0,[[2,4],[3,4],[3,3]],0); lay(1,[[3,0],[4,0],[4,1]],1); lay(2,[[8,3],[8,4],[9,4]],2); lay(3,[[10,5],[9,6]],2); run(40); view.draw();`);
await page.screenshot({ path: '.shots/look-low.jpg', type: 'jpeg', quality: 90 });
console.log(errors.join('\n'));
await close();

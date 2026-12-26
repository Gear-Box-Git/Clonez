/** Renders the app icon from the game's own toy. */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { open } from './browser';
const { page, close } = await open('file://' + resolve('Clonez.html'));
await page.waitForFunction('window.clonez && clonez.screen');
const url = await page.evaluate(`(async () => {
  const i = new Image(); i.src = clonez.view.portrait(1, 480, { armUp: 0.9, mouth: 0.7 }, 0.25); await i.decode();
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  g.fillStyle = '#ffcf00'; g.beginPath(); g.roundRect(8, 8, 496, 496, 110); g.fill(); g.drawImage(i, 16, 14); return c.toDataURL();
})()`) as string;
writeFileSync('desktop/icon.png', Buffer.from(url.split(',')[1], 'base64'));
await close();

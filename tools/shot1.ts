import { open } from './browser';
const { page, errors, close } = await open('http://localhost:5173/?manual&arena=' + (process.argv[2] ?? 'print') + '&mode=' + (process.argv[3] ?? 'classic'));
await page.waitForFunction('window.sim');
const snap = async (n: string) => { await page.screenshot({ path: `.shots/${n}.jpg`, type: 'jpeg', quality: 88 }); };
await page.evaluate(`step(40)`);
await snap('a');
await page.evaluate(`(() => { const s=sim; const N={dir:null,clone:false,shove:false};
 for (let r=0;r<4;r++){ for(const c of s.crews){c.ready=true;c.charge=1}
  step(1,[{dir:1,clone:true,shove:false},{dir:1,clone:true,shove:false},{dir:3,clone:true,shove:false},{dir:0,clone:true,shove:false}]); step(24);} 
 step(1,[{...N,dir:0},{...N,dir:2},{...N,dir:2},{...N,dir:0}]); step(5);})()`);
await snap('b');
console.log(errors.join('\n'));
await close();

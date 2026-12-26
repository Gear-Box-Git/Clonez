/** Film strips of the core moments: wall trick, fall, shove, stamp. */
import { open } from './browser';
const { page, errors, close } = await open('http://localhost:5173/?manual', 960, 540);
await page.waitForFunction('window.sim');
await page.evaluate(`window.N={dir:null,clone:false,shove:false}; window.lay=(i,cells)=>{const c=sim.crews[i]; for(const b of [...c.clones]) sim.lift(b); c.clones=[]; for(const [x,y] of cells){const b=sim.addClone(c,x,y,null); b.setAt=0; b.born=0;} }; window.strip=async(name,frames,every,input)=>{ const out=document.createElement('canvas'); const W=480,H=270; out.width=W*4; out.height=H*Math.ceil(frames/4); const g=out.getContext('2d'); for(let i=0;i<frames;i++){ step(i===0?1:every, i===0?input:(window.after||[])); g.drawImage(view.canvas,0,0,960,540,(i%4)*W,Math.floor(i/4)*H,W,H);} return out.toDataURL('image/jpeg',.85)}; view.renderer.setPixelRatio(1);`);
import { writeFileSync } from 'node:fs';
const strip = async (name: string, setup: string, input: string, frames = 8, every = 3) => {
  const d = await page.evaluate(`(async()=>{ window.after=[]; ${setup}; step(30); return await strip('${name}',${frames},${every},${input}); })()`) as string;
  writeFileSync(`.shots/${name}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
};
await strip('wall', `lay(0,[[5,3],[5,4],[5,5]]); lay(1,[[9,0]]); lay(2,[[11,7]]); lay(3,[[2,7]])`, `[{...N,dir:0}]`);
await strip('fall', `lay(3,[[6,6],[7,6],[8,6],[7,5]])`, `[N,N,N,{...N,dir:0}]`, 12, 4);
await strip('shove', `lay(1,[[6,6],[5,6]]); lay(0,[[7,6],[8,6]]);`, `[N,{...N,shove:true,dir:0}]`);
await strip('stamp', `lay(2,[[3,2],[4,2]]); sim.crews[2].ready=true`, `[N,N,{...N,clone:true,dir:0}]`, 8, 5);
console.log(errors.join('\n'));
await close();

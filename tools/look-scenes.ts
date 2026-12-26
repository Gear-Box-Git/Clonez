/** Scenes for look-shot.ts. Each one is a bit of script that runs on the bench page (see look.ts for the helpers). */
export const SCENES: Record<string, string> = {
  // The six concept pictures, from about the same angle.
  hero: `start('print'); lay(0,[[1,4],[2,4],[2,3],[3,4]].map(([x,y])=>[x,y+1]),0); lay(1,[[3,0],[4,0],[3,1],[4,1],[8,0]],1); lay(2,[[8,3],[8,4],[9,4]],2); lay(3,[[9,5],[10,5],[9,6],[10,6]],2);
    plates([[[2,5],[3,5],[4,4]],[[8,3],[8,4],[9,4]]]); run(30); run(1,[N,N,N,{...N,shove:true,dir:2}]); run(5); cam(-1.5,9.5,10,0,-.4,.2,33);`,
  lock: `start('print'); lay(2,[[4,3],[4,4],[4,5],[5,5],[6,5]]); lay(0,[[1,2],[1,3]],0); lay(3,[[9,5],[10,5]],2); lay(1,[[11,1]]); plates([[[4,3],[4,4],[4,5],[5,5],[6,5]]]); run(76); cam(2.2,5.6,8.4,.0,.3,.3,30);`,
  wall: `start('print',{looks:[0,1,2,3]}); view.scene.background.set('#19b4ea'); lay(1,[[4,3],[5,4],[4,5]],0); lay(0,[[0,7]]); lay(2,[[11,7]]); lay(3,[[11,1]]); plates([[[5,3],[6,4],[5,5]]]); run(20); run(1,[N,{...N,dir:0}]); run(4); cam(5.5,6.4,6.2,.2,.2,.7,27);`,
  fall: `start('print'); view.scene.background.set('#ff5a36'); lay(3,[[7,6],[7,5],[6,5],[6,6]].map(([x,y])=>[x,y-1]),0); lay(0,[[0,7]]); lay(1,[[11,7]]); lay(2,[[11,1]]); run(20); run(1,[N,N,N,{...N,dir:1}]); run(24); cam(6.5,6,6.5,2,0,.6,27);`,
  stamp: `start('print'); view.scene.background.set('#ffd21f'); lay(0,[[3,4],[4,4]]); lay(1,[[0,7]]); lay(2,[[11,7]]); lay(3,[[11,1]]); plates([]); run(20); sim.crews[0].ready=true; run(1,[{...N,clone:true,dir:2}]); run(16); cam(-2.4,3.2,7.5,-2.4,.6,.5,27);`,
  mirror: `start('mirror'); lay(0,[[3,3],[4,3],[4,2],[8,3],[9,3],[8,2]],0); lay(1,[[0,7]]); lay(2,[[11,7]]); lay(3,[[11,0]]); plates([]); run(20); run(1,[{...N,dir:0}]); run(6); cam(-1.6,5.2,7.4,.1,.4,-.6,33);`,
  // The game camera.
  play: `start('print'); lay(0,[[2,4],[3,4],[3,3],[2,5]],0); lay(1,[[3,0],[4,0],[4,1]],1); lay(2,[[8,3],[8,4],[9,4]],2); lay(3,[[10,5],[9,6],[10,7],[11,6]],2); run(40);`,
};
for (const a of ['print', 'mirror', 'echo', 'conveyor', 'ice', 'crumble']) SCENES['arena-' + a] = `start('${a}'); run(40);`;
const board = (w: number, h: number) => `const w=${w},h=${h}; const map=Array.from({length:h},(_,y)=>Array.from({length:w},(_,x)=>x===0&&y===0?'1':x===w-1&&y===h-1?'3':x===w-1&&y===0?'2':x===0&&y===h-1?'4':(x*7+y*5)%11===0?'#':'.').join('')); start({id:'puzzle',name:'p',rule:'',background:'#2438b5',map,starters:[]}); run(30);`;
Object.assign(SCENES, { 'size-5x3': board(5, 3), 'size-14x9': board(14, 9), 'size-6x9': board(6, 9), 'size-14x4': board(14, 4) });
Object.assign(SCENES, {
  mirrorplay: `start('mirror'); lay(0,[[3,3],[4,3],[8,3],[9,2]],0); lay(1,[[7,6],[4,6]]); lay(2,[[10,5]]); lay(3,[[2,7]]); run(30); run(1,[{...N,dir:0}]); run(6);`,
  echoplay: `start('echo'); lay(0,[[1,3],[2,3],[4,3],[5,3]],0); lay(1,[[6,1],[7,2],[8,2]]); lay(2,[[9,4],[9,5],[10,6]]); lay(3,[[4,6],[5,6]]); run(20); run(1,[{...N,dir:0},{...N,dir:1},{...N,dir:2},{...N,dir:3}]); run(20);`,
  beltplay: `start('conveyor'); lay(0,[[3,2],[4,2]]); lay(1,[[10,3]]); lay(2,[[6,5]]); lay(3,[[1,4]]); run(84); return strip(8,5,[],2,[.05,.15,.9,.55],900);`,
  iceplay: `start('ice'); lay(0,[[2,2],[2,3],[2,4]],0); lay(1,[[9,1]]); run(20); run(1,[{...N,dir:0}]); run(18);`,
  crumbleplay: `start('crumble'); sim.grid.tiles.forEach((t,i)=>{ if(t.kind==='crumble'){ t.hp=1+(i%4); if(i%11===0){t.hp=0;t.state='shaking';t.since=20;} if(i%13===0){t.hp=0;t.state='gone';t.since=-520;} } }); run(30); return strip(6,12,[],3,[0,0,1,1],640);`,
  puzzle: `const map=['..#..','.*...','..*.#']; start({id:'puzzle',name:'p',rule:'',background:'#6a35d8',map,starters:[]},{mode:'puzzle',looks:[0],puzzle:{name:'p',hint:'',arena:null,start:[[0,1],[1,2]],budget:2,par:3}}); run(30);`,
  // Moments, as film strips from the game camera (cropped around the action).
  'm-hop': `start('print'); lay(0,[[5,3],[5,4],[5,5]]); lay(1,[[0,7]]); lay(2,[[11,7]]); lay(3,[[11,2]]); run(30); return strip(8,2,[{...N,dir:0}],4,[.3,.3,.32,.4]);`,
  'm-fall': `start('print'); lay(3,[[5,5],[6,5],[7,5],[7,4]]); lay(0,[[0,7]]); lay(1,[[11,7]]); lay(2,[[11,2]]); run(30); return strip(12,4,[N,N,N,{...N,dir:0}],4,[.36,.3,.34,.45]);`,
  'm-teeter': `start('print'); lay(1,[[5,4],[5,5],[7,5]]); lay(0,[[0,7]]); lay(3,[[11,7]]); lay(2,[[11,2]]); run(30); const hold=[N,{...N,dir:0}]; bench.sim.control[1].prev={...N,dir:0}; bench.sim.control[1].repeats=1; window.after=hold; return strip(8,3,hold,4,[.36,.3,.34,.45]);`,
  'm-shove': `start('print'); lay(1,[[6,5],[7,5],[7,6]],2); lay(0,[[4,5],[5,5],[4,6]],0); lay(2,[[11,7]]); lay(3,[[11,2]]); run(30); return strip(8,2,[{...N,shove:true,dir:0}],4,[.3,.4,.36,.45]);`,
  'm-stamp': `start('print'); lay(2,[[4,2],[5,2]]); lay(0,[[0,7]]); lay(1,[[11,7]]); lay(3,[[11,2]]); run(30); sim.crews[2].ready=true; return strip(12,3,[N,N,{...N,clone:true,dir:1}],4,[.25,.12,.36,.45]);`,
  'm-lock': `start('print'); lay(2,[[4,3],[4,4],[5,5],[6,5]]); lay(0,[[0,7]]); lay(1,[[11,7]]); lay(3,[[11,2]]); plates([[[4,3],[4,4],[5,5],[6,5]]]); run(25); return strip(12,8,[],4,[.24,.05,.45,.75]);`,
  'm-win': `start('print'); lay(2,[[4,3],[4,4],[5,5],[6,5]]); lay(0,[[2,6]]); lay(1,[[8,5]]); lay(3,[[7,2]]); sim.crews[2].score=19; plates([[[4,3],[4,4],[5,5],[6,5]]]); run(70); return strip(8,7,[],4,[.15,.05,.6,.8]);`,
  'm-respawn': `start('print'); run(30); lay(0,[[4,3]]); run(1,[{...N,dir:2}]); run(125); return strip(12,4,[],4,[0,0,.5,.5]);`,
  aim: `start('print'); lay(0,[[4,4],[5,4]],0); run(20); sim.crews.forEach(c=>{c.ready=true;c.charge=1}); run(12,[{...N,clone:true}]);`,
  'copy': `start('print',{mode:'copycat'}); run(100); run(1,[{...N,dir:0},{...N,dir:2},{...N,dir:3},{...N,dir:0}]); run(12);`,
  'last': `start('ice',{mode:'last'}); run(30*60+190);`,
});

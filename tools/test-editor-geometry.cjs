const fs = require('node:fs'); const vm = require('node:vm');
globalThis.window={}; vm.runInThisContext(fs.readFileSync('src/web/desktop/cut-geometry.js','utf8')); const M=window.MeowCut;
const results=[];
const expect=(cond,name)=>{ if(!cond) throw new Error(name); results.push(name); };
let r=M.resizeRect({x:.2,y:.2,w:.4,h:.4},'se',.7,.6); expect(Math.abs(r.w-.5)<.01 && Math.abs(r.h-.4)<.01,'resize rect follows pointer');
r=M.resizeRect({x:.2,y:.2,w:.4,h:.4},'move',.1,.1); expect(Math.abs(r.x-.3)<.001 && Math.abs(r.y-.3)<.001,'drag inside moves rect clamped');
r=M.resizeRect({x:.1,y:.1,w:.5,h:.5},'se',.99,.99); expect(r.x+r.w<=1.001 && r.y+r.h<=1.001 && r.w<=1 && r.h<=1,'resize clamps to frame');
r=M.resizeRect({x:.1,y:.1,w:.4,h:.4},'se',.9,.8); expect(r.w<=1 && r.h<=1,'se stays inside');
const ratioRow=M.resizeRect({x:.1,y:.1,w:.4,h:.3,aspect:16/9,canvasAspect:16/9},'se',.8,.7,true); expect(Math.abs((ratioRow.w * 16/9)/ratioRow.h-(16/9))<.03,'aspect lock keeps 16:9 pixel ratio');
r=M.resizeRect({x:.5,y:.5,w:.3,h:.3},'nw',.99,.99); expect(r.w>=.02&&r.h>=.02,'min span kept when crossing handles');
expect(M.validateRect({x:.8,y:.2,w:.4,h:.4}),'rect beyond right edge rejected');
expect(!M.validateRect({x:.1,y:.1,w:.5,h:.5}),'valid rect accepted');
const mv=M.moveRange('start',.6,60,1,5); expect(Math.abs(mv.start-4.9)<.002 && mv.end===5,'start cannot cross end');
let e=M.moveRange('start',.1,60,1,5); expect(Math.abs(e.start-4.9)<.002 && e.end===5,'start handle clamps before end');
const sl=M.slideRange(.5,60,10,20); expect(Math.abs(sl.start-40)<.01 && Math.abs(sl.end-50)<.01,'slide keeps duration');
const sl2=M.slideRange(4,60,50,60); expect(sl2.end===60&&Math.abs(sl2.start-50)<.01,'slide clamped at media end');
const sz=M.outputSize(641,361,{w:.5,h:.5}); expect(sz.w%2===0&&sz.h%2===0,'output dimensions even');
console.log(results.length,'geometry checks passed');


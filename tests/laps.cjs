'use strict';
// Synthetic inputs. This directly exercises the GAS conversion module, no live services.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/laps.js'),'utf8');
const ctx=vm.createContext({});
vm.runInContext(source,ctx);
const rows=ctx.detailRows_,hints=ctx.detailHints_;
const decode=(block,prefix)=>Array.from(block.lines).filter(x=>x.startsWith(prefix+' | ')).map(x=>x.split(' | '));
const lap=(intensity,meters,timer,step=null,extra={})=>({
  intensity,meters,timer,elapsed:timer,moving:timer,trigger:'manual',step,...extra
});
const indexed=parts=>{
  let startSec=1000000;
  return parts.map((r,i)=>{
    const l={session:1,index:i+1,startSec,...r};
    startSec+=r.elapsed??0;
    return l;
  });
};
const act={id:'201',values:['2030-01-01 14:15:16','running'],hints:hints({})};
const plan=[{sport:'RUNNING',steps:[
  {stepIndex:0,intensity:'ACTIVE',durationType:'DISTANCE',durationValue:800,targetType:'OPEN'},
  {stepIndex:1,intensity:'RECOVERY',durationType:'TIME',durationValue:90,targetType:'OPEN'},
  {stepIndex:2,durationType:'REPEAT_UNTIL_STEPS_CMPLT',durationValue:0,targetValue:8}
]}];
const pieces=[lap('warmup',900,320)];
for(let n=0;n<6;n++){
  pieces.push(lap('interval',800,160+n,0,{elapsed:190+n,moving:150+n,avgHR:n?160+n:null,maxHR:180}));
  if(n!==5)pieces.push(lap('recovery',180,90,1));
}
pieces.push(lap(null,800,160),lap('cooldown',500,200));
const core=indexed(pieces);
const total={...act,values:[...act.values,7900,2105,149]};
const run=ls=>rows(total,{activityId:201},plan,ls);
const block=run(core);
assert.equal(block.reason,'OK');
assert.equal(block.count,14);
assert.equal(block.grouping,'partial');
assert.equal(decode(block,'P')[2].slice(-3).join(','),'0,—,8');
const g=decode(block,'G');
assert.equal(g.length,6);
assert.deepEqual(g[0],['G','1','1','2','800','160','200','—','180','3','recovery','180','90','90','—','interval']);
assert.equal(g.at(-1)[9],'—');
assert.equal(decode(block,'L')[12].slice(2,5).join(','),'13,unknown,manual');
assert.equal(decode(block,'L')[1].slice(5,12).join(','),'0,800,160,190,150,200,—');
assert.deepEqual(decode(block,'G').map(v=>v[3]),['2','4','6','8','10','12']);
// Pass the core case through a signed synthetic ZIP and FIT byte stream as well.
const {fitFixture}=require('./fit-fixture.cjs');
const {makeZip}=require('./zip.cjs');
for(const file of ['zip','fit'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/'+file+'.js'),'utf8'),ctx);
function roundTrip(parts){
  const zip=makeZip(fitFixture({laps:parts,startSec:1200000000}));
  const bytes=Array.from(zip,x=>x>127?x-256:x);
  return run(ctx.decodeFitLaps_(ctx.extractFit_(bytes)));
}
assert.deepEqual(roundTrip(pieces).lines,block.lines);
assert.equal(roundTrip(pieces.map(r=>({...r,intensity:'active',step:null}))).grouping,'unknown');
assert.deepEqual(decode(run([...core].reverse()),'G'),g);
assert.equal(run([...core,core[1]]).count,14);
assert.equal(run([...core,{...core[1],timer:155}]).reason,'CONFLICT');
const onlyPlan=run(null);
assert.equal(onlyPlan.grouping,'unknown');
assert.equal(onlyPlan.count,0);
assert.equal(onlyPlan.lines.length,3);
const stripped=run(core.map(r=>({...r,intensity:'active',step:null})));
assert.equal(stripped.grouping,'unknown');
assert.equal(decode(stripped,'G').length,0);
assert.equal(decode(stripped,'L').length,14);
const automatic=indexed(Array.from({length:10},()=>lap('active',1000,330,null,{trigger:'distance'})));
const ten=rows(act,null,null,automatic);
assert.equal(ten.count,10);
assert.equal(ten.grouping,'unknown');
assert.equal(ten.lines.length,10);
const splits=[{splitType:'INTERVAL_ACTIVE',noOfSplits:6,distance:4800,duration:930,averageHR:171,maxHR:185},
  {splitType:'MARKER_KILOMETER',noOfSplits:5,distance:5000},
  {splitType:'INTERVAL_REST',noOfSplits:1,distance:0,elapsedDuration:70}];
const agg=rows(act,{metadataDTO:{lapCount:12},splitSummaries:splits},null,null);
assert.equal(agg.declared,12);
assert.equal(agg.reason,'AGGREGATE_ONLY');
assert.equal(agg.count,0);
assert.equal(agg.grouping,'unknown');
assert.equal(agg.lines.length,3);
assert.equal(agg.lines[0],'S | 1 | INTERVAL_ACTIVE | 6 | 4800 | 930 | — | — | 171 | 185 | aggregate');
assert.equal(agg.lines[2].split(' | ').at(-1),'aggregate');
assert.equal(JSON.stringify(hints({splitSummaries:splits})),JSON.stringify(hints({splitSummaries:splits.reverse()})));
for(const flag of [{isParent:true},{parentId:123},{isManualActivity:true},{metadataDTO:{manualActivity:true}}])
  assert.equal(hints(flag).skip,true);
const joined=indexed([
  lap('active',400,76,0,{trigger:'distance',avgHR:168,maxHR:174}),
  lap('active',400,76,0,{avgHR:176,maxHR:182}),
  lap('recovery',0,70,1,{elapsed:75,moving:0,avgHR:151}),
  lap('active',800,154,0,{avgHR:174,maxHR:184})]);
const byStep=ls=>rows(act,null,plan,ls);
const pair=byStep(joined);
assert.equal(pair.grouping,'verified');
assert.deepEqual(decode(pair,'G')[0],['G','1','1','1-2','800','152','190','172','182','3','recovery','0','70','75','151','step_match']);
assert.equal(decode(pair,'G')[1][6],'192.5');
assert.equal(decode(pair,'L')[2][10],'—');
const missing=structuredClone(joined);
missing[0].avgHR=255;
assert.equal(decode(byStep(missing),'G')[0][7],'—');
missing[0].trigger='manual';
assert.equal(decode(byStep(missing),'G').length,1);
assert.equal(rows(act,null,[...plan,...plan],joined).grouping,'unknown');
const gap=structuredClone(joined);
gap[2].startSec+=22;
gap[3].startSec+=22;
assert.equal(decode(byStep(gap),'G').length,1);
const sessions=indexed([lap('interval',800,160),lap('recovery',100,60,1,{session:2,index:1})]);
assert.equal(decode(byStep(sessions),'G')[0][9],'—');
const times=rows(act,null,null,indexed([lap('interval',800,null,null,{elapsed:170,moving:140})]));
assert.equal(decode(times,'G')[0][6],'—');
for(const d of [{activityId:'202'},{metadataDTO:{isOriginal:false}},{metadataDTO:{lapCount:13}}])
  assert.equal(rows(act,d,null,core).reason,'CONFLICT');
assert.equal(rows({...act,values:['','running',300]},null,null,core).reason,'CONFLICT');
assert.equal(rows(act,null,null,[...core.slice(0,3),...core.slice(4)]).reason,'CONFLICT');
const evil=rows(act,{splitSummaries:[{splitType:'RUN_ACTIVE\nBAD',distance:999}]},
  [{steps:[{stepIndex:0,name:'BAD',durationType:'BAD',targetType:'BAD',intensity:'BAD'}]}],
  indexed([lap('BAD',0,0,null,{trigger:'BAD',avgHR:NaN,avgPower:Infinity})]));
assert.doesNotMatch(evil.lines.join('\n'),/BAD|undefined|NaN|Infinity/);
for(const b of [evil,agg,block,pair])for(const line of b.lines)assert.equal(line.split(' | ').length,({G:16,L:15,S:11,P:8})[line[0]]);
console.log('PASS laps: observed 6/8, unknown without proof, timer pace, recovery, plan boundaries, aggregate-only, conflicts, privacy');

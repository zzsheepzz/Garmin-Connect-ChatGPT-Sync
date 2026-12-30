'use strict';
// One complete, signed-byte ZIP -> GAS bundle -> private-file mock -> second tick.
// All numbers, activities, schedules, properties and responses here are fabricated.
const {sandbox,regions,activities,auth,day}=require('./smoke.cjs');
const {fitFixture}=require('./fit-fixture.cjs');
const {makeZip}=require('./zip.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
function run(cfg,scenario){
  const {ctx,p,temp,state:s,key,checkTraffic}=sandbox(cfg);
  const row=(intensity,meters,timer,step,extra={})=>({intensity,meters,timer,step,trigger:'manual',...extra});
  const laps=[row('warmup',1000,360,null,{avgHR:125})];
  for(const [i,timer] of [160,162,161,164,166,167].entries()){
    laps.push(row('interval',800,timer,0,i?{avgHR:164+i}:{elapsed:190,moving:150}));
    if(i<5)laps.push(row('recovery',200,90,1));
  }
  laps.push(row(null,800,160,null),row('cooldown',500,210,null));
  if(scenario==='noProof')for(const r of laps){r.step=null;r.intensity='active';}
  const bytes=makeZip(fitFixture({laps}));
  const workout=[{steps:[{stepIndex:0,intensity:'ACTIVE',durationType:'DISTANCE',durationValue:800},
    {stepIndex:1,intensity:'RECOVERY',durationType:'TIME',durationValue:90},
    {stepIndex:2,durationType:'REPEAT_UNTIL_STEPS_CMPLT',durationValue:0,targetValue:8}]}];
  const mode=scenario==='planOnly'?'JSON':'FIT_AUTO';
  s.handle=u=>{
    const route=u.pathname;
    if(route===auth)return;
    if(route==='/download-service/files/activity/101')return {getResponseCode:()=>200,
      getContent:()=>Array.from(bytes,x=>x>=128?x-256:x)};
    const reply=route===activities?[{activityId:101,startTimeLocal:day+' 10:00:00',activityType:{typeKey:'running'},
      distance:8100,duration:2160,elapsedDuration:2190,movingDuration:2150,averageHR:149}]:
      route==='/activity-service/activity/101'?{activityId:101,metadataDTO:{isOriginal:true}}:
      route==='/activity-service/activity/101/workouts'?workout:null;
    if(reply)return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(reply)};
  };
  ctx[cfg.setup]();
  temp.setProperty(cfg.temp,key);
  temp.setProperty('DETAIL_MODE',mode);
  temp.setProperty('INCLUDE_PLAN','true');
  temp.setProperty('DETAIL_VERIFIED',cfg.code+':'+mode);
  assert.equal(ctx.importKeyAndPreview(),'READ_ONLY');
  assert.equal(s.writes,0);
  assert.equal(ctx.controlledWrite(),'VERIFIED');
  const tx=s.content;
  assert.equal(p.getProperty('published'),ctx.hash_(tx));
  assert.match(tx,/^P \| 3 .*REPEAT_UNTIL_STEPS_CMPLT \| 0 \| — \| 8$/m);
  if(scenario==='core'){
    assert.match(tx,/实际 6 组/);
    assert.match(tx,/第 1 组 .*800 米 \| 计时 160 秒 \| 配速 3分20秒\/公里 \| 均心率未知/);
    assert.match(tx,/未归组的圈 \| 场次 1 \| 1、13、14/);
    assert.equal((tx.match(/^G \|/gm)||[]).length,6);
  }else{
    assert.match(tx,/实际组数未知/);
    assert.doesNotMatch(tx,/^G \|/m);
  }
  assert.equal((tx.match(/^L \|/gm)||[]).length,scenario==='planOnly'?0:14);
  ctx.startCloud();assert.equal(ctx.cloudTick(),'NO_CHANGE');assert.equal(s.writes,1);
  checkTraffic();
  return tx;
}
for(const scenario of ['core','noProof','planOnly']){
  const outputs=regions.map(cfg=>run(cfg,scenario));
  const norm=txt=>txt.replace(/国际区|中国区/g,'REGION').replace(/^A \| (CN|GLOBAL) \|/mg,'A | REGION |');
  assert.equal(norm(outputs[0]),norm(outputs[1]));
  if(process.argv.includes('--examples')){
    const folder=path.resolve(__dirname,'../examples');
    fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(folder,scenario+'.txt'),
      '【离线模拟 · 以下数据全部为合成，未连接真实账号】\n'+outputs[0]);
  }
}
console.log('PASS: 6 complete synthetic workflows, CN and GLOBAL, 6/8 and two unknown counterexamples');

'use strict';
// Full applications run inside an isolated VM with fake Drive, Properties, clock,
// trigger registry and byte responses. No input from the machine or a remote service.
const assert=require('node:assert/strict');
const {regions,sandbox,response,auth,activities,sleep,hrv,daily,battery,day,end}=require('./smoke.cjs');
const {makeZip}=require('./zip.cjs');
const {fitFixture}=require('./fit-fixture.cjs');
const dto='/activity-service/activity/',download='/download-service/files/activity/';
const plan=[{sport:'RUNNING',steps:[
  {stepIndex:0,intensity:'ACTIVE',durationType:'DISTANCE',durationValue:800},
  {stepIndex:1,intensity:'RECOVERY',durationType:'TIME',durationValue:70},
  {stepIndex:2,durationType:'REPEAT_UNTIL_STEPS_CMPLT',durationValue:0,targetValue:8}]}];
const eq=assert.deepEqual;
let count=0;
function test(name,fn){
  try{fn();count++;}
  catch(e){console.error('FAIL: '+name);throw e;}
}
function rig(mode='JSON',cfg=regions[0],includePlan=false){
  const env=sandbox(cfg),{ctx,p,temp,key,calls,state:s}=env;
  let now=Date.parse(end+'T02:00:00Z');
  class FakeDate extends Date {
    constructor(...args){if(args.length)super(...args);else super(now);}
    static now(){return now;}
  }
  ctx.Date=FakeDate;
  env.advance=minutes=>{now+=minutes*60000;};
  s.ids=[101];s.codes={};s.raw={};s.splits=[{splitType:'INTERVAL_ACTIVE',noOfSplits:6,distance:4800,duration:960}];
  s.fit=makeZip(fitFixture());s.details=[];s.hints=4;
  s.handle=(u,o)=>{
    const route=u.pathname;
    if(route===auth)return;
    const isZip=route.startsWith(download);
    const kind=isZip?'zip':route.endsWith('/workouts')?'plan':route.startsWith(dto)?'activity':null;
    if(kind)s.details.push({route,query:u.search,accept:o.headers.Accept,kind});
    const code=s.codes[kind||route]||200;
    if(code==='timeout')throw Error('DO_NOT_LOG_RAW');
    const read=()=>{
      if(kind==='zip')throw Error('DO_NOT_DECODE_BYTES_AS_TEXT');
      if(Object.hasOwn(s.raw,kind||route))return s.raw[kind||route];
      if(kind==='activity')return JSON.stringify({activityId:s.detailId??route.split('/').pop(),
        metadataDTO:{isOriginal:!s.edited,lapCount:s.hints,manualActivity:!!s.manualDetail},
        splitSummaries:s.splits,activityName:'DO_NOT_EXPORT'});
      if(kind==='plan')return JSON.stringify(plan);
      if(route===activities){
        return JSON.stringify(s.ids.map((id,i)=>({...response(activities,s)[0],activityId:id,
          startTimeLocal:day+'T'+(i===0?'10':'09')+':00:00',distance:s.changed?2500:1600,
          duration:376,elapsedDuration:381,movingDuration:306,lapCount:s.hints,...s.extra})));
      }
      const v=response(route,s);
      if(route===daily && s.lostCell)delete v.data[0].heartRate;
      if(route===sleep&&s.late)v.push({calendarDate:end,sleepTimeSeconds:24000});
      if(route===hrv&&s.late)v.hrvSummaries.push({calendarDate:end,lastNightAvg:52});
      return JSON.stringify(v);
    };
    return {getResponseCode:()=>code,getHeaders:()=>s.headers||{},getContentText:read,
      getContent:()=>Array.from(s.fit,x=>x>=128?x-256:x)};
  };
  temp.setProperty('DETAIL_MODE',mode);
  if(includePlan)temp.setProperty('INCLUDE_PLAN','true');
  temp.setProperty('DETAIL_VERIFIED',cfg.code+':'+mode); // Simulated private acceptance only.
  ctx[cfg.setup]();
  temp.setProperty(cfg.temp,key);
  env.start=()=>{
    eq(ctx.importKeyAndPreview(),'READ_ONLY');
    eq(s.writes,0);eq(ctx.controlledWrite(),'VERIFIED');
    eq(ctx.startCloud(),'ACTIVE_15_MIN');env.clear();
  };
  env.clear=()=>{calls.length=0;s.details.length=0;};
  env.routes=()=>calls.map(c=>c.route);
  env.audit=()=>{
    env.checkTraffic();
    for(const req of s.details){
      eq(req.query,'');
      eq(req.accept,req.kind==='zip'?'application/zip, application/x-zip-compressed, application/octet-stream':'application/json');
      assert.match(req.route,/^\/(?:activity-service\/activity\/\d+(?:\/workouts)?|download-service\/files\/activity\/\d+)$/);
    }
    const props=p.getProperties();
    delete props[cfg.key];
    assert.doesNotMatch(JSON.stringify(props)+s.content+env.logs,/DO_NOT_|110001111|220002222|mock\.test|OFFLINE_TEST_ONLY|https:\/\//);
    eq(s.created,1);
  };
  return env;
}
for(const cfg of regions){
  test(cfg.code+' OFF compatibility',()=>{
    const x=rig('OFF',cfg);x.start();
    eq(x.ctx.cloudTick(),'NO_CHANGE');eq(x.routes(),[auth,activities]);
    assert.doesNotMatch(x.state.content,/训练明细/);eq(x.state.writes,1);x.audit();
  });
  test(cfg.code+' aggregate only',()=>{
    const x=rig('JSON',cfg);x.start();const t=x.state.content;
    assert.match(t,/S \| 1 \| INTERVAL_ACTIVE \| 6 \| 4800/);
    assert.doesNotMatch(t,/^[LG] \|/m);assert.ok(t.includes('A | '+cfg.code+' | 101'));
    eq(x.ctx.cloudTick(),'NO_CHANGE');eq(x.routes(),[auth,activities]);x.audit();
  });
  test(cfg.code+' binary projection and plan',()=>{
    const x=rig('FIT_AUTO',cfg,true),{ctx,state:s}=x;
    eq(ctx.importKeyAndPreview(),'READ_ONLY');eq(s.writes,0);
    eq(ctx.controlledWrite(),'VERIFIED');
    eq(s.details.map(d=>d.kind),['activity','zip','plan','activity','zip','plan']);
    const t=s.content;
    eq((t.match(/^L \|/gm)||[]).length,4);eq((t.match(/^G \|/gm)||[]).length,2);
    assert.match(t,/G \| 1 \| 1 \| 1-2 \| 800 \| 152 \| 190 \| 172 \| 182 \| 3 \| recovery \| 0 \| 70 \| 75/);
    assert.match(t,/P \| 3 \| 2 .*REPEAT_UNTIL_STEPS_CMPLT.*8/);
    assert.ok(t.includes('A | '+cfg.code+' | 101 | ok | fit'));
    assert.ok(ctx.probeDetails().includes('L=4'));eq(s.writes,1);x.audit();
    eq(ctx.startCloud(),'ACTIVE_15_MIN');
    assert.match(ctx.syncStatus(),/SHA一致=true.*定时器数=1/);
    eq(ctx.cloudTick(),'NO_CHANGE');x.audit();
  });
}
test('late details without health refresh',()=>{
  const x=rig(),{state:s,ctx}=x;s.codes.activity=204;x.start();
  const initial=s.content.split('[训练明细')[0];assert.match(s.content,/pending/);
  x.advance(14);eq(ctx.cloudTick(),'NO_CHANGE');eq(s.details.length,0);
  x.advance(1);x.clear();s.codes.activity=200;s.time='10:15:00';eq(ctx.cloudTick(),'VERIFIED');
  eq(s.content.split('[训练明细')[0],initial);eq(x.routes(),[auth,activities,dto+'101']);
  eq(s.writes,2);eq(ctx.cloudTick(),'NO_CHANGE');x.audit();
});
test('404 retries stop, fingerprint changes reopen',()=>{
  const x=rig(),{state:s,ctx}=x;s.codes.activity=404;x.start();
  for(const delay of [15,60,360,1440]){
    x.clear();x.advance(delay-1);ctx.cloudTick();eq(s.details.length,0);
    x.advance(1);ctx.cloudTick();eq(s.details.length,1);
  }
  assert.match(s.content,/unavailable/);x.clear();x.advance(2000);ctx.cloudTick();eq(s.details.length,0);
  s.hints=3;s.codes.activity=200;ctx.cloudTick();eq(s.details.length,1);assert.match(s.content,/aggregate/);
});
test('stale, resume, duplicate content no rewrite',()=>{
  const x=rig(),{state:s,ctx}=x;x.start();x.advance(1441);s.codes.activity=500;
  ctx.cloudTick();eq(s.details.length,2);assert.match(s.content,/stale [^]*V \| .*[^]*INTERVAL_ACTIVE/);
  s.codes.activity=200;x.advance(15);ctx.cloudTick();assert.doesNotMatch(s.content,/stale \|/);
  const writes=s.writes;x.advance(1440);ctx.cloudTick();eq(s.writes,writes);
});
test('edited and mismatched activity suppress download',()=>{
  for(const fault of [{edited:true},{detailId:888},{manualDetail:true}]){
    const x=rig('FIT_AUTO');Object.assign(x.state,fault);
    x.ctx.importKeyAndPreview();eq(x.state.details.map(d=>d.kind),['activity']);
    x.ctx.controlledWrite();assert.match(x.state.content,/conflict \| none/);
  }
});
test('budget, retry-after HTTP date, and no redirect',()=>{
  for(const code of [302,401,403,429]){
    const x=rig(),{state:s,ctx,p}=x;x.start();s.codes.activity=code;s.hints=2;
    s.headers={'Retry-After':new Date(ctx.Date.now()+7200000).toUTCString()};
    const saved=s.content;
    assert.throws(()=>ctx.cloudTick(),new RegExp('GARMIN_'+code));eq(s.content,saved);
    if(code===429){
      eq(Number(p.getProperty('retryAt')),ctx.Date.now()+7200000);
      x.clear();x.advance(100);assert.throws(()=>ctx.cloudTick(),/COOLDOWN/);eq(x.calls.length,0);
    }
    x.audit();
  }
});
test('bad binary and malformed JSON do not erase the summary',()=>{
  for(const code of [null,404,'timeout']){
    const x=rig('FIT_AUTO');x.state.fit=Buffer.from('html');
    if(code)x.state.codes.zip=code;
    x.start();assert.match(x.state.content,/pending/);assert.doesNotMatch(x.state.content,/^[LG] \|/m);x.audit();
  }
  const x=rig();x.state.raw.activity='{';x.start();assert.match(x.state.content,/FETCH_FAILED/);
});
test('downgrade requires matching preview and explicit removal',()=>{
  const x=rig(),{state:s,ctx,temp}=x;x.start();
  temp.setProperty('DETAIL_MODE','OFF');
  assert.throws(()=>ctx.cloudTick(),/PREVIEW_REQUIRED/);eq(s.writes,1);
  ctx.stopCloud();ctx.importKeyAndPreview();ctx.controlledWrite();assert.match(s.content,/训练明细 v1/);
  eq(ctx.previewRemoveDetails(),'READ_ONLY_REMOVE_DETAILS');assert.match(s.content,/训练明细 v1/);
  eq(ctx.controlledWrite(),'VERIFIED');assert.doesNotMatch(s.content,/训练明细 v1/);
});
test('realistic probe mode cannot publish by accident',()=>{
  const x=rig(),{temp,ctx,state:s}=x;
  temp.deleteProperty('DETAIL_VERIFIED');ctx.importKeyAndPreview();
  assert.throws(()=>ctx.controlledWrite(),/REGION_UNVERIFIED/);eq(s.writes,0);
  temp.setProperty('DETAIL_VERIFIED','GLOBAL:JSON');
  assert.throws(()=>ctx.controlledWrite(),/REGION_UNVERIFIED/);eq(s.writes,0);
});
test('preview expiry, mode, batch and output mismatch',()=>{
  for(const change of ['time','mode','hints','content']){
    const x=rig(),{temp,ctx,state:s}=x;ctx.importKeyAndPreview();
    if(change==='time')x.advance(31);
    if(change==='mode')temp.setProperty('DETAIL_MODE','OFF');
    if(change==='hints')s.hints++;
    if(change==='content')s.splits[0].distance++;
    assert.throws(()=>ctx.controlledWrite(),/PREVIEW_REQUIRED/);eq(s.writes,0);
  }
});
test('late health only, lossless partial response, bounded retries',()=>{
  const x=rig(),{state:s,ctx,p}=x;x.start();
  x.advance(30);s.time='10:30:00';s.late=true;s.lostCell=true;
  ctx.cloudTick();eq(x.routes(),[auth,activities,daily,sleep,hrv,battery]);
  assert.match(s.content,/沿用上次值/);assert.match(s.content,/0 \| 55 \| 22/);
  assert.match(s.content,/24000 \| — \| 52/);eq(p.getProperty('healthDue'),'0');
  const y=rig();y.start();
  for(const n of [30,90,180]){y.advance(n);y.ctx.cloudTick();}
  eq(y.p.getProperty('healthDue'),'0');eq(y.state.writes,1);
});
test('large IDs, repeated pages, conflicts, slash injection',()=>{
  for(const id of [Number.MAX_SAFE_INTEGER+1,-1,'9223372036854775808','1/2','０１']){
    const x=rig();x.state.ids=[id];assert.throws(()=>x.start(),/ACTIVITY_ID/);eq(x.state.details.length,0);
  }
  const ok=rig();ok.state.ids=['9007199254740993'];ok.start();assert.match(ok.state.content,/9007199254740993/);
  const dup=rig();dup.state.ids=[101,101];assert.throws(()=>dup.start(),/ACTIVITY_CONFLICT/);
  const many=rig();many.state.ids=Array.from({length:100},(_,i)=>1000+i);
  assert.throws(()=>many.start(),/PAGINATION/);
});
test('backfill one activity per execution, quarantine before deletion',()=>{
  const x=rig(),{ctx,state:s}=x;s.ids=[101,102,103];x.start();eq((s.content.match(/^A \|/gm)||[]).length,1);
  ctx.cloudTick();eq(s.details.length,1);x.clear();ctx.cloudTick();eq(s.details.length,1);
  s.ids=[101,102];ctx.cloudTick();assert.match(s.content,/MISSING_ONCE/);
  ctx.cloudTick();assert.doesNotMatch(s.content,/A \| CN \| 103/);x.audit();
});
test('journal recovers write before property commit',()=>{
  const x=rig(),{p,state:s,ctx}=x;x.start();s.hints=2;
  const put=p.setProperties;
  let crash=true;
  p.setProperties=values=>{
    if(values.published&&crash){crash=false;throw Error('raw service fault');}
    return put(values);
  };
  assert.throws(()=>ctx.cloudTick(),/SERVICE_ERROR/);
  assert.ok(p.getProperty('syncJournal'));const w=s.writes;
  ctx.cloudTick();eq(p.getProperty('syncJournal'),null);eq(s.writes,w);x.audit();
});
test('corrupt input and capacity',()=>{
  const x=rig(),{ctx,state:s,p}=x;x.start();
  for(const bad of [s.content.replace('明细 v1','明细 v9'),s.content.replace('A | CN','A | GLOBAL'),s.content+'x']){
    assert.throws(()=>ctx.splitFile_(bad),/DETAIL_/);
  }
  assert.throws(()=>ctx.packQueue_(ctx.options_(),'x',{s:'a'.repeat(196001)}),/INDEX_LIMIT/);
  assert.throws(()=>ctx.write_(ctx.meta_(false),'Garmin Connect 中国区 | '+'x'.repeat(9000000)),/SIZE/);
  p.deleteProperty('queue.'+ctx.options_().scope+'.index');
  x.advance(1);ctx.cloudTick();eq(s.details.length,1);assert.match(s.content,/INTERVAL_ACTIVE/);
});
test('daily maximum and no duplicate ZIP after timeout',()=>{
  const x=rig('FIT_AUTO'),{ctx,state:s}=x;x.start();
  for(let i=0;i<6;i++){s.hints=i+5;ctx.cloudTick();}
  eq(s.details.filter(q=>q.kind==='zip').length,4);
  const y=rig('FIT_AUTO');y.state.codes.zip='timeout';y.ctx.importKeyAndPreview();
  eq(y.state.details.filter(q=>q.kind==='zip').length,1);
});
test('self-test requires no Google services or credentials',()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
  const ctx=vm.createContext({console:{log(){}}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8'),ctx);
  assert.match(ctx.selfTestDetails(),/^SYNTHETIC_ONLY .*CRC_OK$/);
});
test('plan unavailable cannot mask actual laps, but 403 stops writes',()=>{
  const x=rig('FIT_AUTO',regions[1],true);x.state.codes.plan=500;x.start();
  assert.match(x.state.content,/PLAN_PENDING/);assert.match(x.state.content,/^L \|/m);
  eq(x.p.getProperty('pendingDetails'),'1');x.advance(15);x.state.codes.plan=403;
  const saved=x.state.content;
  assert.throws(()=>x.ctx.cloudTick(),/GARMIN_403/);eq(x.state.content,saved);
  x.state.codes.plan=200;x.ctx.cloudTick();assert.match(x.state.content,/^P \|/m);x.audit();
});
test('manual retry in scope, no immediate write or ID echo',()=>{
  const x=rig(),{ctx,temp,state:s}=x;x.start();
  temp.setProperty('DETAIL_RECHECK_ID','999');assert.throws(()=>ctx.queueDetailRetry(),/NO_RUNNING_SAMPLE/);
  eq(temp.getProperty('DETAIL_RECHECK_ID'),null);
  temp.setProperty('DETAIL_RECHECK_ID','101');eq(ctx.queueDetailRetry(),'DETAIL_RETRY_QUEUED');
  eq(s.writes,1);eq(x.calls.length,0);eq(temp.getProperty('DETAIL_RECHECK_ID'),null);
  ctx.cloudTick();eq(x.routes(),[auth,activities,dto+'101']);eq(s.writes,1);
  assert.doesNotMatch(x.logs.join(' '),/101|999/);
});
test('previews cannot be null or from the future',()=>{
  for(const v of ['null','false','0','{}']){
    const x=rig();x.p.setProperty('preview',v);
    assert.throws(()=>x.ctx.controlledWrite(),/PREVIEW_REQUIRED/);eq(x.state.writes,0);
  }
  const x=rig();x.ctx.importKeyAndPreview();x.advance(-3);
  assert.throws(()=>x.ctx.controlledWrite(),/PREVIEW_REQUIRED/);
});
test('unsupported endpoint pause and counts',()=>{
  for(const code of [405,501]){
    const x=rig();x.start();x.state.codes.activity=code;x.state.hints=5;
    x.ctx.cloudTick();eq(x.p.getProperty('pendingDetails'),'1');
    eq(x.state.details.length,1);x.advance(16);x.ctx.cloudTick();eq(x.state.details.length,1);
  }
});
test('trigger lock and no side effects on checks',()=>{
  const x=rig();x.start();x.ctx.syncStatus();eq(x.calls.length,0);eq(x.state.writes,1);
  x.ctx.LockService.getScriptLock=()=>({tryLock:()=>false});
  assert.throws(()=>x.ctx.cloudTick(),/BUSY/);eq(x.calls.length,0);
});
test('a third file digest is never adopted after a disrupted commit',()=>{
  const x=rig(),{ctx,p,state:s}=x;x.start();
  s.hints=1;
  const save=p.setProperties;
  p.setProperties=o=>{if(o.published)throw Error('fault');save(o);};
  assert.throws(()=>ctx.cloudTick(),/SERVICE_ERROR/);
  p.setProperties=save;s.content+='manual edit';
  assert.throws(()=>ctx.cloudTick(),/EXTERNAL_CHANGE/);eq(s.writes,2);
});
console.log('PASS: '+count+' integration scenarios on bundled Code.gs (all synthetic)');

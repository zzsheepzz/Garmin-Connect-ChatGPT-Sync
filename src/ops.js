// v1.3. No new permissions. Operational metadata never contains credentials or raw activity IDs.
const DAY_MS_=86400000, MIN_MS_=60000;
function activityId_(value){
  check_((typeof value==='string'||Number.isSafeInteger(value))&&/^[1-9]\d{0,18}$/.test(String(value)) &&
    (String(value).length<19||String(value)<='9223372036854775807'),'ACTIVITY_ID');
  return String(value);
}
function options_(){
  const t=PropertiesService.getScriptProperties();
  const mode=t.getProperty('DETAIL_MODE')||'OFF', flag=t.getProperty('INCLUDE_PLAN')||'false';
  check_(['OFF','JSON','FIT_AUTO'].includes(mode)&&['true','false'].includes(flag),'DETAIL_CONFIG');
  const plan=mode!=='OFF'&&flag==='true';
  const scope=hash_(region_().code+'|'+targetId_()).slice(0,24);
  const config=[scope,mode,plan?'P':'-', 'v1.3.0'].join('.');
  return {mode,plan,scope,config,active:mode!=='OFF',
    confirmed:mode==='OFF'||t.getProperty('DETAIL_VERIFIED')===region_().code+':'+mode};
}
function verifyActiveConfig_(p,opt){
  const previous=p.getProperty('activeDetailConfig');
  check_(previous?previous===opt.config:!opt.active,'DETAIL_PREVIEW_REQUIRED');
  check_(opt.confirmed,'REGION_UNVERIFIED');
}

// Rolling window rounded outwards to hours. Both manual and automated attempts count.
let meter_=null;
function beginMeter_(p,opt){
  const key='traffic.'+opt.scope;
  const hour=Math.floor(Date.now()/3600000);
  const buckets=JSON.parse(p.getProperty(key)||'[]').filter(b=>b[0]>=hour-24);
  let current=buckets.find(b=>b[0]===hour);
  if(!current){current=[hour,0,0,0];buckets.push(current);}
  meter_={key,p,buckets,current,start:Date.now(),attempts:0,zip:false,scope:opt.scope};
}
function usage_(i){return meter_.buckets.reduce((s,b)=>s+b[i],0);}
function detailRoom_(historical){
  return Date.now()-meter_.start<20000 && usage_(3)<(historical?24:30)*MIN_MS_ &&
    usage_(1)<24 && meter_.attempts<3;
}
function pauseEndpoint_(kind){
  meter_.p.setProperty('pause.'+meter_.scope+'.'+kind,String(Date.now()+DAY_MS_));
}
function endpointPaused_(kind){
  return Date.now()<Number(meter_.p.getProperty('pause.'+meter_.scope+'.'+kind)||0);
}
function reserveAttempt_(kind){
  const m=meter_;
  check_(detailRoom_(false),'DETAIL_BUDGET');
  if(kind==='zip'){
    check_(!m.zip && usage_(2)<6,'DETAIL_BUDGET');
    m.zip=true;m.current[2]++;
  }
  m.current[1]++;m.attempts++;
  m.p.setProperty(m.key,JSON.stringify(m.buckets));
}
function endMeter_(){
  const m=meter_;
  if(!m)return;
  meter_=null;
  m.current[3]+=Math.max(0,Date.now()-m.start);
  m.p.setProperty(m.key,JSON.stringify(m.buckets));
}
function sync_(mode,candidate,remove=false){
  const p=props_(),opt=options_();
  beginMeter_(p,opt);
  try{
    if(mode==='auto')p.setProperty('lastCheck',String(Date.now()));
    const result=executeSync_(mode,candidate,opt,remove);
    if(mode==='auto')p.setProperties({lastResult:result,failures:'0',lastSuccess:String(Date.now())});
    return result;
  }catch(e){
    if(mode==='auto'){
      const res=String(e.message||'').replace(/^SYNC_/,'');
      const status=/^GARMIN_\d{3}$/.test(res)?'HTTP_'+res.slice(-3):
        ['COOLDOWN','HEALTH_UNAVAILABLE','EXTERNAL_CHANGE','NOT_OWNER_ONLY','BUSY',
         'REGION_UNVERIFIED','DETAIL_PREVIEW_REQUIRED','NO_KEY','NETWORK','NO_DATA','CONFLICT',
         'DETAIL_SIZE','INDEX_LIMIT','ACTIVITIES_EMPTY','HEALTH_EMPTY','DRIVE_WRITE'].includes(res)?res:'ERROR';
      p.setProperties({lastResult:status,failures:String(Number(p.getProperty('failures')||0)+1)});
    }
    throw e;
  }finally{endMeter_();}
}

// Preserve existing valid cells when a successful payload temporarily omits them.
// Explicitly mark them, and never count carried values as newly received.
function preserveHealth_(rows,oldDays){
  const byDay=new Map(rows.map(r=>[r[0],r]));
  const notes=[];
  for(const old of oldDays){
    const cells=old.split(' | '),day=cells[0],kept=[];
    const row=byDay.get(day)||[day,...Array(22).fill(null)];
    for(let i=1;i<=22;i++){
      if(row[i]!=null || !/^\d+(?:\.\d+)?$/.test(cells[i]||''))continue;
      row[i]=Number(cells[i]);kept.push(i+1);
    }
    if(kept.length){
      if(!byDay.has(day))rows.push(row);
      notes.push('沿用上次值 | '+day+' | 每日健康第 '+kept.join('、')+' 列（含日期列），本次未返回。');
    }
  }
  rows.sort((a,b)=>b[0].localeCompare(a[0]));
  return notes;
}
function healthSchedule_(p,r,rows){
  const today=rows.find(x=>x[0]===r.last);
  const gap=!!r.slot && (today?.[4]==null || today?.[6]==null);
  let n=p.getProperty('slot')===r.slot?Number(p.getProperty('healthAttempts')||0):0;
  const wasDue=Number(p.getProperty('healthDue')||0);
  if(!gap)return {healthDue:'0',healthAttempts:'0'};
  if(n && wasDue>Date.now())return {healthDue:String(wasDue),healthAttempts:String(n)};
  const delay=[30,90,180][n];
  return {healthDue:delay?String(Date.now()+delay*MIN_MS_):'0',healthAttempts:String(Math.min(n+1,3))};
}
function statusTime_(value){
  const ms=Number(value);
  return ms>0?Utilities.formatDate(new Date(ms),ZONE_,'yyyy-MM-dd HH:mm:ss'):'—';
}
// No network request to Garmin, no Drive writes, no task changes.
function syncStatus(){
  return safe_(()=>{
    meta_(true);
    const p=props_(),opt=options_(),m=meta_(false);
    const jobs=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='cloudTick');
    const active=p.getProperty('enabled')==='yes';
    const sameConfig=p.getProperty('activeDetailConfig')?p.getProperty('activeDetailConfig')===opt.config:!opt.active;
    const sha=m.sha256Checksum===baseline_();
    if(sha && p.getProperty('published'))splitFile_(data_(m));
    const info=['V1.3',region_().code,opt.mode,'项目和文件私有','SHA一致='+sha,
      '已启用='+active,'定时器数='+jobs.length,'定时器数量符合预期='+(jobs.length===(active?1:0)),
      '已保存密钥='+!!p.getProperty(region_().key),'配置匹配='+(sameConfig&&opt.confirmed),
      '上次自动检查='+statusTime_(p.getProperty('lastCheck')),
      '上次自动成功='+statusTime_(p.getProperty('lastSuccess')),
      '上次摘要取数='+statusTime_(p.getProperty('lastSummary')),
      '上次写入='+statusTime_(p.getProperty('lastWrite')),
      '健康补查='+statusTime_(p.getProperty('healthDue')),
      '待补明细='+Number(p.getProperty('pendingDetails')||0),
      '旧值或不可用='+Number(p.getProperty('staleDetails')||0),
      '待恢复写入='+!!p.getProperty('syncJournal'),
      '连续失败='+Number(p.getProperty('failures')||0),
      '冷却中='+(Date.now()<Number(p.getProperty('retryAt')||0))];
    const result=p.getProperty('lastResult')||'NONE';
    if(/^[A-Z0-9_]{1,32}$/.test(result))info.push('上次结果='+result);
    return info.join(' | ');
  });
}

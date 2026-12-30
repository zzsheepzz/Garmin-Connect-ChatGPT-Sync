// Standalone, owner-only Apps Script. No deployment or inbound endpoint.
// One region per standalone project. Endpoints are never supplied by users or responses.
const REGIONS_=Object.freeze({
  CN:Object.freeze({code:'CN',label:'中国区',name:'GarminCN-Training.txt',
    api:'https://personal.connectapi.garmin.cn',temp:'GARMIN_CN_KEY',key:'garminCnKey'}),
  GLOBAL:Object.freeze({code:'GLOBAL',label:'国际区',name:'GarminGlobal-Training.txt',
    api:'https://personal.connectapi.garmin.com',temp:'GARMIN_KEY',key:'garminKey'})
});
function region_(){
  const p=props_(),code=p.getProperty('region');
  if(code==='CN'||code==='GLOBAL')return REGIONS_[code];
  // v1 only supported Global. meta_(false) also checks the old file name before any request.
  if(!code && p.getProperty('targetId') && !p.getProperty('garminCnKey'))return REGIONS_.GLOBAL;
  throw Error('SYNC_NO_TARGET');
}
const AUTH_='/personalapitoken-service/personal-api/personal-api-key/token';
const ZONE_='Asia/Shanghai';
const NA_='—';
const PENDING_='GARMIN_SYNC_PENDING';
function baseline_(){
  const p=props_();
  return p.getProperty('published')||p.getProperty('initialSha')||hash_(PENDING_);
}
function targetId_(){
  const id=props_().getProperty('targetId');
  check_(id && /^[A-Za-z0-9_-]+$/.test(id),'NO_TARGET');
  return id;
}
// Explicit one-time setup only. Never adopt or overwrite an unrelated file.
function createChinaTarget(){return createTarget_('CN');}
function createGlobalTarget(){return createTarget_('GLOBAL');}
// Older instructions call createTarget for Global.
function createTarget(){return createGlobalTarget();}
function createTarget_(code){
  return safe_(()=>{
    meta_(true);
    const p=props_(),cfg=REGIONS_[code];
    if(p.getProperty('region')||p.getProperty('targetId')){
      check_(region_().code===code,'REGION_LOCKED');
    }
    if(!p.getProperty('targetId')){
      check_(!p.getProperty('published') && !p.getProperty('enabled') &&
        !p.getProperty('garminKey') && !p.getProperty('garminCnKey'),'MISSING_BINDING');
      check_(!DriveApp.getFilesByName(cfg.name).hasNext(),'NAME_EXISTS');
      const file=DriveApp.createFile(cfg.name,PENDING_,'text/plain');
      p.setProperties({region:code,targetId:file.getId()});
    }
    const m=meta_(false);
    check_(m.sha256Checksum===baseline_(),'BASELINE_CHANGED');
    data_(m);
    if(!p.getProperty('region'))p.setProperty('region',code);
    return 'PRIVATE_TARGET_OK';
  });
}
// Opt-in migration for the former China connectivity check. Cannot attach a real report.
function bindChinaPlaceholder(){
  return safe_(()=>{
    meta_(true);
    const p=props_(),cfg=REGIONS_.CN;
    check_(!['region','targetId','published','initialSha','enabled','garminKey','garminCnKey']
      .some(k=>p.getProperty(k)),'REGION_LOCKED');
    const files=DriveApp.getFilesByName(cfg.name);
    check_(files.hasNext(),'NO_TARGET');
    const file=files.next();
    check_(!files.hasNext(),'NAME_EXISTS');
    const id=file.getId(),m=meta_(false,id,cfg);
    check_(file.getSize()<=512,'NOT_PLACEHOLDER');
    const old=data_(m).replace(/\r\n/g,'\n').trim();
    const lines=old.split('\n');
    check_(lines.length===3 && lines[0]==='Garmin Connect 中国区 | 训练和健康摘要' &&
      lines[1]==='等待佳明授权，尚无真实数据。当前文件仅用于检查手机能否从 Google Drive 读取。' &&
      /^连接检查 [A-Za-z0-9_-]{6,64}$/.test(lines[2]),'NOT_PLACEHOLDER');
    check_(same_(m,meta_(false,id,cfg)),'CONFLICT');
    p.setProperties({targetId:id,region:cfg.code,initialSha:m.sha256Checksum});
    return 'CN_PLACEHOLDER_BOUND';
  });
}
let nextRequest_=0;
function check_(ok,code){if(!ok)throw Error('SYNC_'+code);}
function hash_(text){
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,text,Utilities.Charset.UTF_8)
    .map(b=>('0'+(b&255).toString(16)).slice(-2)).join('');
}
function props_(){return PropertiesService.getUserProperties();}
function safe_(fn){
  const lock=LockService.getScriptLock();
  check_(lock.tryLock(1000),'BUSY');
  try{
    const result=fn();
    console.log(result);
    return result;
  }catch(e){
    const code=/^SYNC_[A-Z0-9_]{1,64}$/.test(String(e?.message))?e.message:'SYNC_SERVICE_ERROR';
    throw Error(code);
  }finally{lock.releaseLock();}
}
function owned_(m,id){
  const p=m.permissions;
  check_(m.id===id && m.ownedByMe===true && m.trashed===false && m.shared===false &&
    !m.driveId && Array.isArray(p) && p.length===1 && p[0].type==='user' && p[0].role==='owner','NOT_OWNER_ONLY');
}
function meta_(project,candidateId,candidateRegion){
  const id=project?ScriptApp.getScriptId():(candidateId||targetId_());
  const m=Drive.Files.get(id,{fields:'id,name,ownedByMe,mimeType,shared,trashed,driveId,permissions(type,role),sha256Checksum,version,capabilities(canEdit)'});
  owned_(m,id);
  if(project)check_(m.mimeType==='application/vnd.google-apps.script','PROJECT_TYPE');
  else check_(m.name===(candidateRegion||region_()).name && m.mimeType==='text/plain' && m.capabilities.canEdit &&
    m.version && /^[a-f0-9]{64}$/.test(m.sha256Checksum),'DRIVE_TARGET');
  return m;
}
function data_(m){
  const s=DriveApp.getFileById(m.id).getBlob().getDataAsString('UTF-8');
  check_(hash_(s)===m.sha256Checksum,'FILE_CHANGED');
  return s;
}
function same_(a,b){return a.sha256Checksum===b.sha256Checksum && String(a.version)===String(b.version);}
function write_(before,text){
  const expected=hash_(text),cfg=region_();
  check_(text.startsWith('Garmin Connect '+cfg.label+' | ') && !/(Bearer\s|ApiKey\s|password|authorization|position_lat|position_long)/i.test(text),'CONTENT');
  check_(Utilities.newBlob(text).getBytes().length<9000000,'SIZE');
  for(let n=0;n<2;n++){
    const current=meta_(false);
    if(current.sha256Checksum===expected)return expected;
    check_(same_(current,before),'CONFLICT');
    let timeout=false;
    try{
      Drive.Files.update({},targetId_(),Utilities.newBlob(text,'text/plain',cfg.name),{fields:'id,sha256Checksum'});
    }catch(e){
      timeout=/timed?\s*out|timeout|超时|deadline exceeded/i.test(String(e.message));
      if(!timeout)throw Error('SYNC_DRIVE_WRITE');
    }
    for(let k=0;k<3;k++){
      if(k || timeout)Utilities.sleep(1000*(k+1));
      const after=meta_(false);
      if(after.sha256Checksum===expected)return expected;
      check_(same_(after,before),'CONFLICT');
    }
    check_(timeout && n===0,'SHA_MISMATCH');
  }
  throw Error('SYNC_UNVERIFIED');
}
function request_(path,auth,query,optional=false,detail=null){
  check_(/^\/[a-zA-Z0-9_/-]+$/.test(path),'PATH');
  const qs=Object.keys(query||{}).map(k=>k+'='+encodeURIComponent(query[k])).join('&');
  const post=path===AUTH_,api=region_().api;
  const binary=detail==='zip';
  for(let attempt=0;attempt<(binary?1:2);attempt++){
    if(nextRequest_>Date.now())Utilities.sleep(nextRequest_-Date.now());
    if(detail)reserveAttempt_(detail);
    nextRequest_=Date.now()+1250;
    let res;
    try{
      res=UrlFetchApp.fetch(api+path+(qs?'?'+qs:''),{method:post?'post':'get',muteHttpExceptions:true,
        followRedirects:false,validateHttpsCertificates:true,
        headers:{Authorization:(post?'ApiKey ':'Bearer ')+auth,
          Accept:binary?'application/zip, application/x-zip-compressed, application/octet-stream':post?'*/*':'application/json'}});
    }catch(e){if(!binary&&!attempt){Utilities.sleep(3000);continue;}throw Error('SYNC_NETWORK');}
    const code=res.getResponseCode();
    if(code===429){
      const h=res.getHeaders();
      const raw=String(h['Retry-After']||h['retry-after']||0);
      const wait=/^\d+$/.test(raw)?Number(raw):(Date.parse(raw)-Date.now())/1000;
      props_().setProperty('retryAt',String(Date.now()+1000*Math.max(1800,Number.isFinite(wait)?wait:0)));
    }
    if(detail && [204,404,405,501].includes(code)){
      if(code===405||code===501)pauseEndpoint_(detail);
      return null;
    }
    if(optional && !post && [404,405,501].includes(code))return null;
    if(!binary && (code===408 || code>=500)&&!attempt){Utilities.sleep(3000);continue;}
    if(code===204&&!post&&!path.startsWith('/activitylist-'))return [];
    check_(code===200,'GARMIN_'+code);
    if(binary){
      const bytes=res.getContent();
      check_(bytes && bytes.length>=22 && bytes.length<=2097152 &&
        bytes[0]===80 && bytes[1]===75 && bytes[2]===3 && bytes[3]===4,'ZIP_FORMAT');
      return bytes;
    }
    const value=res.getContentText('UTF-8').trim();
    if(post){check_(/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value),'TOKEN_FORMAT');return value;}
    try{
      const parsed=JSON.parse(value);
      if(parsed===null || typeof parsed!=='object')throw Error();
      return parsed;
    }catch(e){throw Error('SYNC_JSON');}
  }
}
function token_(p,candidate){
  check_(Date.now()>=Number(p.getProperty('retryAt')||0),'COOLDOWN');
  const key=candidate||p.getProperty(region_().key);
  check_(key && /^[!-~]{8,4096}$/.test(key),'NO_KEY');
  // The bearer token lives only for this execution.
  return request_(AUTH_,key);
}
function range_(t){
  const now=Utilities.formatDate(t,ZONE_,'yyyy-MM-dd HH:mm:ss');
  const last=now.slice(0,10);
  const first=new Date(Date.parse(last+'T00:00:00Z')-29*86400000).toISOString().slice(0,10);
  const h=Number(now.slice(11,13));
  return {first,last,now,slot:h>=20?last+'PM':h>=8?last+'AM':''};
}
function number_(obj,...keys){
  for(const key of keys){
    const v=key.split('.').reduce((a,b)=>a==null?null:a[b],obj);
    if(typeof v==='number' && Number.isFinite(v) && v>=0 && v<1e10)return Math.round(v*1000)/1000;
  }
  return null;
}
function row_(arr){return arr.map(v=>v==null?NA_:v).join(' | ');}
function list_(token,r,hints){
  const byId=new Map();
  for(let pg=0;pg<20;pg++){
    const list=request_('/activitylist-service/activities/search/activities',token,
      {startDate:r.first,endDate:r.last,start:pg*100,limit:100});
    check_(Array.isArray(list),'LIST_FORMAT');
    let size=byId.size;
    for(const item of list){
      const id=activityId_(item?.activityId);
      const local=String(item.startTimeLocal).replace('T',' ').slice(0,19);
      check_(/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(local) &&
        calendarDay_({date:local},0)===local.slice(0,10),'ACTIVITY_FORMAT');
      if(local.slice(0,10)<r.first||local.slice(0,10)>r.last)continue;
      const kind=(item.activityType||{}).typeKey;
      const values=[local,typeof kind==='string' && /^[a-z0-9_]{1,60}$/i.test(kind)?kind:null];
      for(const field of ['distance','duration','averageHR','maxHR','elevationGain','calories',
          'aerobicTrainingEffect','anaerobicTrainingEffect','activityTrainingLoad','elapsedDuration',
          'movingDuration','averageRunningCadenceInStepsPerMinute','avgStrideLength','avgPower',
          'avgGroundContactTime','avgVerticalOscillation','avgVerticalRatio','vO2MaxValue',
          'hrTimeInZone_1','hrTimeInZone_2','hrTimeInZone_3','hrTimeInZone_4','hrTimeInZone_5']){
        values.push(number_(item,field));
      }
      const prior=byId.get(id);
      if(prior)check_(JSON.stringify(prior.values)===JSON.stringify(values),'ACTIVITY_CONFLICT');
      if(hints){
        const h=detailHints_(item);
        if(prior)check_(JSON.stringify(hints.get(id))===JSON.stringify(h),'HINT_CONFLICT');
        hints.set(id,h);
      }
      byId.set(id,{id,values});
    }
    if(list.length<100)return [...byId.values()].sort((x,y)=>y.values[0].localeCompare(x.values[0])||y.id.localeCompare(x.id));
    check_(byId.size>size,'PAGINATION');
  }
  throw Error('SYNC_PAGE_LIMIT');
}
// Calendar labels describe the Garmin day, not a UTC instant. Never infer a day by row order.
function calendarDay_(item,offset){
  if(!item || typeof item!=='object')return null;
  const fields=[item.calendarDate,item.date];
  if(offset===3)fields.push(item.dailySleepDTO?.calendarDate,item.dailySleepDTO?.date);
  for(let x of fields){
    if(Array.isArray(x) && x.length===3)x={year:x[0],month:x[1],day:x[2]};
    if(x && typeof x==='object'){
      const parts=[x.year,x.monthValue??x.month,x.dayOfMonth??x.day];
      if(!parts.every(Number.isInteger))continue;
      x=parts.map(n=>String(n).padStart(2,'0')).join('-');
    }
    if(typeof x!=='string')continue;
    const m=x.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
    if(!m)continue;
    const day=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
    const t=Date.parse(day+'T00:00:00Z');
    if(Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===day)return day;
  }
  return null;
}
function health_(token,r,missing=[],skipped=[]){
  const q={startDate:r.first,endDate:r.last}, days={}, sources=[
    ['/usersummary-service/v2/dailysummaries','data',q,0,['movement.steps.value|movement.steps|totalSteps','heartRate.restingValue|restingHeartRate','stress.avgLevel|stress.avgValue|averageStressLevel']],
    ['/sleep-service/sleep/dailySleepSummariesByDate','',q,3,['sleepTimeSeconds|dailySleepDTO.sleepTimeSeconds','sleepScores.overall.value|sleepScore|overallSleepScore']],
    ['/hrv-service/hrv/daily/'+r.first+'/'+r.last,'hrvSummaries',{},5,['lastNightAvg','weeklyAvg']],
    ['/wellness-service/wellness/bodyBattery/reports/daily','',q,7,['charged','drained']]
  ];
  for(const [path,key,params,offset,fields] of sources){
    const source=({0:'日常',3:'睡眠',5:'HRV',7:'身体电量'})[offset];
    let list=request_(path,token,params,true);
    if(list===null){
      missing.push(source);
      continue;
    }
    if(!Array.isArray(list))list=(key && list[key])||list.data;
    check_(Array.isArray(list),'HEALTH_FORMAT');
    const seen=new Set();
    for(const item of list){
      const day=calendarDay_(item,offset);
      if(!day){
        if(!skipped.includes(source))skipped.push(source);
        continue;
      }
      if(day<r.first||day>r.last)continue;
      check_(!seen.has(day),'DUPLICATE_DAY');seen.add(day);
      const out=days[day]||(days[day]=Array(22).fill(null));
      const record=offset===3 && item.dailySleepDTO ? {...item.dailySleepDTO,...item}:item;
      fields.forEach((f,i)=>out[offset+i]=number_(record,...f.split('|')));
      if(offset===0){
        ['heartRate.minValue','heartRate.maxValue','stress.maxLevel','bodyBattery.minValue',
         'bodyBattery.maxValue','bodyBattery.latestValue'].forEach((f,i)=>out[9+i]=number_(item,f));
      }else if(offset===3){
        ['deepSleepSeconds','lightSleepSeconds','remSleepSeconds','awakeSleepSeconds','napTimeSeconds','avgHeartRate']
          .forEach((f,i)=>out[15+i]=number_(record,f));
      }else if(offset===5)out[21]=number_(item,'lastNight5MinHigh');
    }
  }
  return Object.keys(days).sort().reverse().filter(d=>days[d].some(v=>v!=null)).map(d=>[d,...days[d]]);
}
function compose_(r,acts,health,old,missing=[],skipped=[]){
  check_(acts.length||health.length,'NO_DATA');
  const oldRows=old.split(/\r?\n/).filter(s=>/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \| /.test(s)&&s.slice(0,10)>=r.first);
  const oldDays=old.split(/\r?\n/).filter(s=>/^\d{4}-\d\d-\d\d \| (?:\d|—)/.test(s)&&s.slice(0,10)>=r.first);
  check_(!oldRows.length||acts.length,'ACTIVITIES_EMPTY');
  check_(!oldDays.length||health.length,'HEALTH_EMPTY');
  // Do not silently drop older measurements if an endpoint disappears.
  const nextDays=new Map(health.map(row=>[row[0],row]));
  for(const source of new Set([...missing,...skipped])){
    const columns={'日常':[1,2,3,10,11,12,13,14,15],'睡眠':[4,5,16,17,18,19,20,21],
      'HRV':[6,7,22],'身体电量':[8,9]}[source];
    check_(!oldDays.some(row=>{
      const values=row.split(' | ');
      const next=nextDays.get(values[0]);
      return columns.some(i=>values[i]!=null && values[i]!==NA_ && next?.[i]==null);
    }),'HEALTH_UNAVAILABLE');
  }
  const gaps=preserveHealth_(health,oldDays);
  const main=['Garmin Connect '+region_().label+' | 训练和健康摘要','同步时间 '+r.now+'（北京时间）',
    '覆盖日期 '+r.first+' 至 '+r.last+'，共 '+acts.length+' 条训练，'+health.length+' 天有健康指标。',
    '来源为 Garmin Personal API。活动采用当地时间，健康按佳明日历。— 表示缺失，今天的数据可能不完整。',
    ...(missing.length?['本次未能访问'+missing.join('、')+'接口。']:[]),
    ...(skipped.length?['已跳过日期缺失或无效的记录（'+skipped.join('、')+'），未推算日期。']:[]),
    ...gaps,
    '','训练记录','当地开始时间 | 运动类型 | 距离(m) | API 计时(s) | 平均心率(bpm) | 最高心率(bpm) | 爬升(m) | 热量(kcal) | 有氧效果 | 无氧效果 | 训练负荷 | 总经过(s) | 移动(s) | 步频(步/分) | 步幅(cm) | 功率(W) | 触地(ms) | 垂直振幅(cm) | 垂直比(%) | VO₂max(ml/kg/min) | Z1(s) | Z2(s) | Z3(s) | Z4(s) | Z5(s) | 活动ID',
    ...acts.map(a=>row_([...a.values,a.id])),'','每日健康',
    '日期 | 步数 | 静息心率(bpm) | 平均压力 | 睡眠(s) | 睡眠评分 | 夜间HRV(ms) | 周均HRV(ms) | 身体电量增加 | 身体电量消耗 | 最低心率(bpm) | 最高心率(bpm) | 最高压力 | 最低电量 | 最高电量 | 最新电量 | 深睡(s) | 浅睡(s) | REM(s) | 清醒(s) | 小睡(s) | 睡眠心率(bpm) | 最高5分钟HRV(ms)',
    ...health.map(row_)];
  return main.join('\n')+'\n';
}

// No key is needed here. Verify the Drive service, project visibility and Garmin reachability.
function probeCloud(){
  return safe_(()=>{
    meta_(true);
    const target=meta_(false);
    const cfg=region_();
    const res=UrlFetchApp.fetch(cfg.api+AUTH_,{method:'post',muteHttpExceptions:true,followRedirects:false,validateHttpsCertificates:true});
    check_([400,401].includes(res.getResponseCode()),'PROBE_'+res.getResponseCode());
    check_(target.sha256Checksum===baseline_(),'BASELINE_CHANGED');
    data_(target);
    return 'PRIVATE_DRIVE_OK GARMIN_REACHABLE '+res.getResponseCode()+' '+cfg.code+' '+cfg.name;
  });
}
function importKeyAndPreview(){
  return safe_(()=>{
    const temp=PropertiesService.getScriptProperties();
    // Consume temporary inputs before network calls, even if validation fails.
    const incoming={};
    for(const cfg of [REGIONS_.CN,REGIONS_.GLOBAL]){
      const value=temp.getProperty(cfg.temp);
      if(value!=null){temp.deleteProperty(cfg.temp);incoming[cfg.code]=value.trim();}
    }
    const p=props_(),cfg=region_();
    check_(!p.getProperty('enabled'),'STOP_FIRST');
    p.deleteProperty('preview');
    check_(Object.keys(incoming).every(code=>code===cfg.code),'KEY_REGION');
    const k=incoming[cfg.code];
    if(k!=null)check_(/^[!-~]{8,4096}$/.test(k),'KEY_FORMAT');
    return sync_('preview',k);
  });
}
function controlledWrite(){return safe_(()=>sync_('first'));}
function startCloud(){
  return safe_(()=>{
    meta_(true);
    const p=props_();
    check_(!p.getProperty('preview'),'PREVIEW_PENDING');
    check_(p.getProperty('published')===meta_(false).sha256Checksum && !!p.getProperty('signature'),'CONTROLLED_WRITE_REQUIRED');
    verifyActiveConfig_(p,options_());
    const jobs=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='cloudTick');
    check_(jobs.length<=1,'DUPLICATE_TRIGGER');
    if(!jobs.length)ScriptApp.newTrigger('cloudTick').timeBased().everyMinutes(15).create();
    p.setProperty('enabled','yes');
    return 'ACTIVE_15_MIN';
  });
}
function cloudTick(){return safe_(()=>sync_('auto'));}
function stopCloud(){
  return safe_(()=>{
    props_().deleteProperty('enabled');
    for(const job of ScriptApp.getProjectTriggers())if(job.getHandlerFunction()==='cloudTick')ScriptApp.deleteTrigger(job);
    return 'STOPPED';
  });
}

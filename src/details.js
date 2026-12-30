// Source of truth is the verified, owner-only file. This block never contains
// raw FIT records, JSON, names, coordinates, URLs or error text.
const DETAIL_BEGIN_='[训练明细 v1]', DETAIL_END_='[/训练明细 v1]';
const DETAIL_HEADER_=[
  '说明 | 仅 ok、partial 的 G 行是有证据的实际组。无 G 时组数未知。stale、conflict 和 unavailable 不作当前实绩。L/G/S 不重复累加。',
  '说明 | 配速=1000×计时秒/距离米。多圈均心率按计时加权估算。S 为类型合计，P 为计划。— 表示未知。',
  '说明 | T 是明细发布时间（北京时间）。速读只复述 G 和 L，圈号按场次独立编号。活动行的 API 计时为列表 duration，不能代替 FIT 计时。',
  '说明 | P 的 REPEAT_UNTIL_STEPS_CMPLT 行中，结束值为回跳步骤索引，目标值为计划次数。禁止用计划补实际组数。',
  '列 A | 地区 | 活动ID | 状态 | 来源 | 声明圈数 | 取回圈数 | 归组 | 原因',
  '列 L | 场次 | 圈序 | 阶段 | 触发 | 步骤 | 米 | 计时s | 经过s | 移动s | 配速s/km | 均心率 | 峰心率 | 步频spm | 功率W',
  '列 G | 场次 | 组序 | 工作圈 | 米 | 计时s | 配速s/km | 均心率 | 峰心率 | 恢复圈 | 类型 | 米 | 恢复计时s | 恢复经过s | 恢复均心率 | 依据',
  '列 S | 序 | 类型 | 段数 | 米 | API时长s | 经过s | 移动s | 均心率 | 峰心率 | 粒度',
  '列 P | 序 | 步骤 | 强度 | 结束条件 | 值 | 目标类型 | 值',
  '列 V | 此活动最近成功获取明细时间（北京时间）'
];
function validLine_(line){
  const v=line.split(' | '),length={L:15,G:16,S:11,P:8}[v[0]];
  check_(v.length===length && line.length<1024 && v.slice(1).every(x=>/^(?:—|[0-9]+(?:[.-][0-9]+)?|[a-zA-Z_][a-zA-Z0-9_]{0,63})$/.test(x)),'DETAIL_ROW');
}
// Derive all readable numbers from canonical rows, never from plan targets.
function reading_(b){
  if(!['ok','partial'].includes(b.status))return ['速读 | 明细待补、已过期或不可用。实际组数未知。'];
  const groups=b.lines.filter(l=>l.startsWith('G | ')).map(l=>l.split(' | '));
  const unassigned=new Map();
  for(const line of b.lines){
    if(!line.startsWith('L | '))continue;
    const [,s,i]=line.split(' | ');
    if(!unassigned.has(s))unassigned.set(s,new Set());
    unassigned.get(s).add(Number(i));
  }
  const lines=[groups.length?'速读 | 实际 '+groups.length+' 组（仅计有证据的快段）':'速读 | 实际组数未知，不能用圈数或计划推算。'];
  for(const g of groups){
    for(const range of [g[3],g[9]]){
      if(range===NA_)continue;
      const [lo,hi]=range.split('-').map(Number);
      check_(lo>0 && (hi==null || hi>=lo) && (hi||lo)<=4096,'GROUP_RANGE');
      for(let i=lo;i<=(hi||lo);i++)check_(unassigned.get(g[1])?.delete(i),'GROUP_RANGE');
    }
    const t=Math.round(Number(g[6])*10);
    const pace=t>0?Math.floor(t/600)+'分'+String(Math.floor(t%600/10)).padStart(2,'0')+
      (t%10?'.'+t%10:'')+'秒/公里':'未知';
    const hr=g[7]===NA_?'未知':(g[3].includes('-')?'约 ':' ')+g[7]+' bpm';
    lines.push('速读 | 第 '+g[2]+' 组 | 场次 '+g[1]+' 圈 '+g[3]+' | '+g[4]+' 米 | 计时 '+g[5]+
      ' 秒 | 配速 '+pace+' | 均心率'+hr);
  }
  for(const [session,indices] of unassigned){
    const rest=[...indices];
    for(let i=0;i<rest.length;i+=50)lines.push('速读 | 未归组的圈 | 场次 '+session+' | '+rest.slice(i,i+50).join('、'));
  }
  return lines;
}
function splitFile_(text){
  const blocks=new Map(),at=text.indexOf('[训练明细');
  if(at<0){
    check_(!text.includes('[/训练明细'),'DETAIL_FORMAT');
    return {prefix:text,blocks,raw:''};
  }
  const raw=text.slice(at),lines=raw.split('\n');
  check_(at>0 && text[at-1]==='\n' && lines.shift()===DETAIL_BEGIN_ &&
    lines.pop()==='' && lines.pop()===DETAIL_END_,'DETAIL_VERSION');
  check_(/^T \| \d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(lines.shift()),'DETAIL_TIME');
  for(const label of DETAIL_HEADER_)check_(lines.shift()===label,'DETAIL_HEADER');
  let cur=null;
  const region=region_().code;
  for(const line of lines){
    const v=line.split(' | ');
    if(v[0]==='A'){
      check_(v.length===9 && v[1]===region && activityId_(v[2]) && !blocks.has(v[2]) &&
        /^(ok|partial|pending|stale|conflict|unavailable)$/.test(v[3]) &&
        /^(fit|json|none)$/.test(v[4]) && /^(—|\d+)$/.test(v[5]) && /^\d+$/.test(v[6]) &&
        /^(verified|unknown|partial)$/.test(v[7]) && /^[A-Z0-9_]{1,48}$/.test(v[8]),'DETAIL_SCOPE');
      cur={status:v[3],source:v[4],declared:v[5],count:Number(v[6]),grouping:v[7],reason:v[8],lines:[],stamp:''};
      blocks.set(v[2],cur);
    }else{
      check_(cur,'DETAIL_ORPHAN');
      if(v[0]==='速读')continue; // Verified against recomputed text below.
      if(v[0]==='V'){
        check_(!cur.stamp && !cur.lines.length && v.length===2 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v[1]),'DETAIL_TIME');
        cur.stamp=v[1];
      }else{validLine_(line);cur.lines.push(line);}
    }
  }
  check_(blocks.size>0,'DETAIL_EMPTY');
  for(const b of blocks.values()){
    check_(b.lines.filter(l=>l.startsWith('L | ')).length===b.count,'DETAIL_COUNT');
  }
  check_(raw.endsWith('\n'+detailBody_(blocks)),'DETAIL_INTEGRITY');
  return {prefix:text.slice(0,at),blocks,raw};
}
function detailBody_(blocks){
  const v=[...DETAIL_HEADER_],region=region_().code;
  for(const [id,b] of blocks){
    v.push(row_(['A',region,id,b.status,b.source,b.declared,b.count,b.grouping,b.reason]));
    if(b.stamp)v.push('V | '+b.stamp);
    for(const l of reading_(b))v.push(l);
    for(const l of b.lines)v.push(l);
  }
  return v.join('\n')+'\n'+DETAIL_END_+'\n';
}
function joinFile_(prefix,old,blocks,r){
  if(!blocks.size)return prefix;
  const body=detailBody_(blocks);
  const raw=old.raw.endsWith('\n'+body)?old.raw:DETAIL_BEGIN_+'\nT | '+r.now+'\n'+body;
  check_(Utilities.newBlob(raw).getBytes().length<=2*1024*1024,'DETAIL_SIZE');
  return prefix+raw;
}

function detailCall_(kind,id,token){
  if(endpointPaused_(kind))return null;
  const path=kind==='zip'?'/download-service/files/activity/'+activityId_(id):
    '/activity-service/activity/'+activityId_(id)+(kind==='plan'?'/workouts':'');
  return request_(path,token,null,false,kind);
}
function fetchDetails_(act,token,opt){
  const detail=detailCall_('activity',act.id,token);
  if(!detail || Array.isArray(detail) || typeof detail!=='object' || !Object.keys(detail).length)
    return {reason:'NOT_READY'};
  if(detail.activityId!=null && activityId_(detail.activityId)!==act.id)return {reason:'CONFLICT'};
  if(detail.metadataDTO?.isOriginal===false || detail.isOriginal===false ||
     detail.metadataDTO?.manualActivity || detailHints_(detail).skip)return {reason:'CONFLICT'};
  let workout=null, laps=null;
  let softFail='';
  if(opt.mode==='FIT_AUTO'){
    try{
      const bytes=detailCall_('zip',act.id,token);
      if(bytes)laps=decodeFitLaps_(extractFit_(bytes));
      else softFail='FIT_PENDING';
    }catch(e){
      if(/^SYNC_(FIT_|ZIP_)/.test(e.message))softFail='FIT_REJECTED';
      else if(/^SYNC_(NETWORK|GARMIN_(408|5\d\d))$/.test(e.message))softFail='FIT_PENDING';
      else throw e;
    }
  }
  // Never spend the last request on a plan before trying the activity file.
  // No authorization error, redirect or rate limit can be treated as optional.
  if(opt.plan){
    try{
      workout=detailCall_('plan',act.id,token);
      const plans=Array.isArray(workout)?workout:[workout];
      if(plans.some(w=>w?.activityId!=null&&activityId_(w.activityId)!==act.id))return {reason:'CONFLICT'};
    }catch(e){
      if(!/^SYNC_(NETWORK|JSON|DETAIL_BUDGET|GARMIN_(408|5\d\d))$/.test(e.message))throw e;
      workout=null;
      if(!softFail)softFail='PLAN_PENDING';
    }
  }
  const b=detailRows_(act,detail,workout,laps);
  if(b.reason!=='CONFLICT' && softFail)b.reason=softFail;
  return b;
}
function lookupDetails_(act,token,opt){
  try{return fetchDetails_(act,token,opt);}
  catch(e){
    if(/^SYNC_(NETWORK|JSON|GARMIN_(408|5\d\d))$/.test(e.message))return {reason:'FETCH_FAILED'};
    if(e.message==='SYNC_DETAIL_BUDGET')return {reason:'BUDGET'};
    throw e;
  }
}
function failedBlock_(old,reason,status){
  if(old?.lines.length)return {...old,grouping:'unknown',status:status==='conflict'?'conflict':'stale',reason};
  return {status,source:'none',declared:NA_,count:0,grouping:'unknown',reason,lines:[],stamp:''};
}
function blockFor_(old,data,now,attempts){
  if(data.reason==='CONFLICT')return failedBlock_(old,'CONFLICT','conflict');
  const incomplete=['FIT_PENDING','FIT_REJECTED','FETCH_FAILED','NOT_READY','NO_LAPS'].includes(data.reason);
  const phase=attempts>=5?'unavailable':'pending';
  if(!data.lines?.length || (incomplete && old?.count))
    return failedBlock_(old,data.reason,phase);
  data.lines.forEach(validLine_);
  const status=incomplete?phase:(data.count && data.grouping==='verified' && data.reason==='OK'?'ok':'partial');
  const block={status,source:data.source,declared:data.declared??NA_,count:data.count,
    grouping:data.grouping,reason:data.reason,lines:data.lines,stamp:now};
  if(old && old.source===block.source && old.lines.join('\n')===block.lines.join('\n') &&
     old.status===status && old.reason===data.reason)block.stamp=old.stamp;
  return block;
}

// The same normalization, budgets and isolation rules are used in preview and publication.
function probeDetails(){
  return safe_(()=>{
    meta_(true);
    const p=props_(),opt=options_(),m=meta_(false);
    check_(opt.active,'DETAIL_OFF');
    check_(m.sha256Checksum===baseline_(),'EXTERNAL_CHANGE');
    beginMeter_(p,opt);
    try{
      const token=token_(p),hints=new Map();
      const acts=list_(token,range_(new Date()),hints);
      const act=acts.find(a=>a.values[1]==='running'&&!hints.get(a.id).skip);
      if(!act)return 'READ_ONLY NO_RUNNING_SAMPLE';
      const b=lookupDetails_({...act,hints:hints.get(act.id)},token,opt);
      return ['READ_ONLY',region_().code,opt.mode,b.reason,'L='+(b.count||0),
        'G='+(b.lines||[]).filter(l=>l.startsWith('G | ')).length,'S='+
        (b.lines||[]).filter(l=>l.startsWith('S | ')).length].join(' ');
    }finally{endMeter_();}
  });
}

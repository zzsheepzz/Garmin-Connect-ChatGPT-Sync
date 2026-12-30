// Detail rows v1. Use the activity JSON only for aggregates and planned steps.
// A FIT lap below is the decoder's projection, never a field in a JSON response.
function lapNum_(x, max=1e9){
  return Number.isFinite(x) && x>=0 && x<=max ? x : null;
}
function lapInt_(x, max=65534){
  return Number.isInteger(x) ? lapNum_(x,max) : null;
}
function lapHr_(x){return lapNum_(x,254)||null;}
function lapEnum_(x,allowed){
  return typeof x==='string' && allowed.split(' ').includes(x) ? x : null;
}
function lapLine_(...cells){
  return cells.map(x=>x==null?'—':typeof x==='number'?Math.round(x*1000)/1000:x).join(' | ');
}
function lapSplitType_(x){
  return lapEnum_(x,'INTERVAL_ACTIVE INTERVAL_REST INTERVAL_RECOVERY INTERVAL_WARMUP INTERVAL_COOLDOWN INTERVAL_WALK INTERVAL_OTHER MARKER_KILOMETER MARKER_MILE MARKER_MANUAL RUN_ACTIVE RUN_REST RWD_RUN RWD_WALK');
}
function detailHints_(item){
  const rows=Array.isArray(item.splitSummaries)?item.splitSummaries:[];
  // These are list hints for scheduling. Never substitute them for executed laps.
  const splits=[];
  for(const r of rows.slice(0,512)){
    const t=r && lapSplitType_(r.splitType);
    if(t)splits.push([t,lapInt_(r.noOfSplits),lapNum_(r.distance),lapNum_(r.duration)]);
  }
  return {lapCount:lapInt_(item.lapCount),splits:splits.sort(),
    skip:!!(item.isParent || item.parentId || item.isManualActivity ||
      item.manualActivity || item.metadataDTO?.manualActivity)};
}
function lapSplits_(rows){
  const lines=[];
  if(!Array.isArray(rows))return lines;
  if(rows.length>512)throw Error('SYNC_DETAIL_SIZE');
  rows.forEach((s,i)=>{
    const type=s && lapSplitType_(s.splitType);
    if(type)lines.push(lapLine_('S',i+1,type,lapInt_(s.noOfSplits),lapNum_(s.distance),
      lapNum_(s.duration),lapNum_(s.elapsedDuration),lapNum_(s.movingDuration),
      lapHr_(s.averageHR),lapHr_(s.maxHR),'aggregate'));
  });
  return lines;
}
function lapPlan_(workout){
  // More than one workout makes the step namespace ambiguous.
  const w=Array.isArray(workout)?(workout.length===1?workout[0]:null):workout;
  const lines=[],steps=new Map(),repeats=[];
  if(!w || (w.sport && w.sport!=='RUNNING') || !Array.isArray(w.steps))return {lines,steps};
  if(w.steps.length>512)throw Error('SYNC_DETAIL_SIZE');
  let ambiguous=false;
  w.steps.forEach((s,i)=>{
    const index=s && lapInt_(s.stepIndex);
    if(!s || index==null || steps.has(index)){ambiguous=true;return;}
    const intensity=lapEnum_(s.intensity,'ACTIVE INTERVAL WARMUP COOLDOWN REST RECOVERY WALK OTHER');
    const end=lapEnum_(s.durationType,'TIME DISTANCE REPS OPEN REPEAT_UNTIL_STEPS_CMPLT');
    const target=lapEnum_(s.targetType,'OPEN SPEED CADENCE HEART_RATE POWER');
    const amount=end && end!=='OPEN'?lapNum_(s.durationValue):null;
    const repeat=end==='REPEAT_UNTIL_STEPS_CMPLT';
    // In a repeat, durationValue is a step index and targetValue is the planned count.
    const goal=repeat?lapInt_(s.targetValue):target?lapNum_(s.targetValue):null;
    lines.push(lapLine_('P',i+1,index,intensity,end,amount,repeat?null:target,goal));
    const step={index,intensity,end,amount};
    steps.set(index,step);
    if(repeat && goal>0 && lapInt_(amount)!=null && amount<index)repeats.push(step);
  });
  if(ambiguous)return {lines:[],steps:new Map()};
  // Only a simple repeat containing both work and recovery disambiguates ACTIVE.
  for(const r of repeats){
    const body=[...steps.values()].filter(s=>s.index>=r.amount && s.index<r.index);
    if(body.length===r.index-r.amount && body.every(s=>s.end && s.end!=='REPEAT_UNTIL_STEPS_CMPLT') &&
       body.some(s=>s.intensity==='RECOVERY'||s.intensity==='REST')){
      for(const s of body)s.repetitions=(s.repetitions||0)+1;
    }
  }
  return {lines,steps};
}
function lapSum_(rows,key){
  return rows.length && rows.every(r=>r[key]!=null) ? rows.reduce((n,r)=>n+r[key],0) : null;
}
function lapPace_(meters,timer){
  return meters>0 && timer>0 ? lapNum_(1000*timer/meters) : null;
}
function lapMean_(rows){
  if(rows.length===1)return rows[0].hr;
  return rows.length && rows.every(r=>r.hr!=null && r.timer>0) ?
    rows.reduce((n,r)=>n+r.hr*r.timer,0)/lapSum_(rows,'timer') : null;
}
function lapRange_(rows){
  return !rows.length?null:rows.length===1?rows[0].index:rows[0].index+'-'+rows[rows.length-1].index;
}
function lapTouch_(a,b){
  // FIT start times have integer seconds, elapsed times can include milliseconds.
  return !!a && !!b && a.session===b.session && a.index+1===b.index &&
    a.start!=null && b.start!=null && a.elapsed!=null &&
    Math.abs(b.start-a.start-a.elapsed)<1;
}
function lapProject_(raw){
  const seen=new Map();
  for(const r of raw){
    if(!r || !lapInt_(r.session) || !lapInt_(r.index))return null;
    const lap={session:r.session,index:r.index,start:lapInt_(r.startSec,4294967294),
      phase:lapEnum_(r.intensity,'interval active warmup cooldown rest recovery walk other')||'unknown',
      trigger:lapEnum_(r.trigger,'manual time distance position_start position_lap position_waypoint position_marked session_end fitness_equipment')||'unknown',
      step:lapInt_(r.step),meters:lapNum_(r.meters),timer:lapNum_(r.timer),elapsed:lapNum_(r.elapsed),
      moving:lapNum_(r.moving),hr:lapHr_(r.avgHR),peak:lapHr_(r.maxHR),power:lapInt_(r.avgPower)};
    if(lap.elapsed!=null && (lap.timer>lap.elapsed || lap.moving>lap.elapsed))return null;
    const key=lap.session+'/'+lap.index;
    if(seen.has(key) && JSON.stringify(seen.get(key))!==JSON.stringify(lap))return null;
    seen.set(key,lap);
  }
  const rows=[...seen.values()].sort((a,b)=>a.session-b.session || a.index-b.index);
  for(let i=0;i<rows.length;i++){
    const a=rows[i-1],b=rows[i];
    if(b.index!==(a && a.session===b.session?a.index+1:1))return null;
    if(a && a.start!=null && b.start!=null &&
       (a.start>b.start || (a.elapsed!=null && b.start-a.start-a.elapsed<=-1)))return null;
  }
  return rows;
}
function lapMatches_(rows,step){
  if(!step || !['ACTIVE','INTERVAL'].includes(step.intensity) || !(step.amount>0))return false;
  const distance=step.end==='DISTANCE';
  if(!distance && step.end!=='TIME')return false;
  const actual=lapSum_(rows,distance?'meters':'timer');
  return actual!=null && Math.abs(actual-step.amount)<=Math.max(distance?1:0.5,step.amount*0.01);
}
function lapGroups_(rows,steps){
  const lines=[];
  const isRest=r=>r && (r.phase==='recovery'||r.phase==='rest');
  const interval=r=>r && r.phase==='interval';
  const candidate=r=>interval(r) || (r && r.phase==='active' && steps.get(r.step)?.repetitions===1);
  let partial=false,serial=0;
  for(let i=0;i<rows.length;){
    const first=rows[i],before=rows[i-1];
    if(!candidate(first)){
      if(!['warmup','cooldown','recovery','rest'].includes(first.phase))partial=true;
      i++;
      continue;
    }
    // A run of adjacent candidate laps is not automatically a set of reps.
    // Equal step indices in distinct iterations must never be merged globally.
    const work=[first],step=steps.get(first.step);
    i++;
    while(candidate(rows[i]) && rows[i].session===first.session && rows[i].step===first.step){
      work.push(rows[i++]);
    }
    const next=rows[i],last=work[work.length-1];
    const explicit=work.every(interval);
    const unique=first.step!=null && lapMatches_(work,step) &&
      work.every((r,j)=>j===0 || (lapTouch_(work[j-1],r) &&
        ['distance','time'].includes(work[j-1].trigger)));
    const supported=explicit || (unique && step.repetitions===1 &&
      ((isRest(before) && lapTouch_(before,first)) || (isRest(next) && lapTouch_(last,next))));
    if(!supported || (work.length>1 && !unique) || first.start==null ||
       (step && ['WARMUP','COOLDOWN','REST','RECOVERY'].includes(step.intensity))){
      partial=true;continue;
    }
    const rest=[];
    while(isRest(rows[i]) && lapTouch_(rows[i-1],rows[i]))rest.push(rows[i++]);
    const m=lapSum_(work,'meters'),t=lapSum_(work,'timer');
    const peak=work.every(r=>r.peak!=null)?work.reduce((v,r)=>Math.max(v,r.peak),0):null;
    const phase=rest.length?(rest.every(r=>r.phase===rest[0].phase)?rest[0].phase:'mixed'):null;
    lines.push(lapLine_('G',first.session,++serial,lapRange_(work),m,t,lapPace_(m,t),lapMean_(work),peak,
      lapRange_(rest),phase,lapSum_(rest,'meters'),lapSum_(rest,'timer'),lapSum_(rest,'elapsed'),
      lapMean_(rest),explicit && work.length===1?'interval':'step_match'));
  }
  return {lines,grouping:!lines.length?'unknown':partial?'partial':'verified'};
}
function detailRows_(activity,detail,workout,laps){
  const meta=detail?.metadataDTO||{}, hint=activity.hints||{};
  const count=lapInt_(meta.lapCount), listed=lapInt_(hint.lapCount);
  const declared=count??listed;
  const empty={count:0,declared,grouping:'unknown',lines:[],source:'none',reason:'CONFLICT'};
  const id=detail?.activityId;
  if((id!=null && ((typeof id!=='string' && !Number.isSafeInteger(id)) ||
      String(id)!==String(activity.id))) || hint.skip || detail?.isParent || detail?.parentId ||
      meta.manualActivity || meta.isOriginal===false || (count!=null && listed!=null && count!==listed))return empty;
  const splits=lapSplits_(detail?.splitSummaries),plan=lapPlan_(workout);
  const other=splits.concat(plan.lines);
  if(!laps || !laps.length)return {...empty,lines:other,source:other.length?'json':'none',
    reason:splits.length?'AGGREGATE_ONLY':'NO_LAPS'};
  if(!Array.isArray(laps) || laps.length>12000)throw Error('SYNC_DETAIL_SIZE');
  const rows=lapProject_(laps);
  if(!rows || (declared!=null && declared!==rows.length))return empty;
  // Compare quantities with matching definitions only. List duration is not
  // assumed to be FIT timer time. Projected lap elapsed times can exclude gaps.
  const distance=lapSum_(rows,'meters'),elapsed=lapSum_(rows,'elapsed');
  const expected=lapNum_(activity.values[2]),wall=lapNum_(activity.values[11]);
  if(distance!=null && expected!=null && Math.abs(distance-expected)>Math.max(20,expected*0.01))return empty;
  if(wall!=null && elapsed!=null && rows.length &&
     rows.every((r,i)=>!i || lapTouch_(rows[i-1],r)) && Math.abs(elapsed-wall)>Math.max(3,wall*0.01))return empty;
  const groups=lapGroups_(rows,plan.steps);
  const lines=rows.map(r=>lapLine_('L',r.session,r.index,r.phase==='interval'?'work':r.phase,
    r.trigger,r.step,r.meters,r.timer,r.elapsed,r.moving,lapPace_(r.meters,r.timer),r.hr,r.peak,null,r.power));
  return {lines:lines.concat(groups.lines,other),count:rows.length,declared,
    grouping:groups.grouping,source:'fit',reason:'OK'};
}

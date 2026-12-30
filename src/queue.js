// The only durable copy of lap data is the verified Drive text. Property
// shards contain scoped hashes, retry counters and times. A torn cache is a miss.
function indexPrefix_(opt){return 'queue.'+opt.scope+'.';}
function loadQueue_(p,opt,sha){
  const prefix=indexPrefix_(opt), empty=()=>({items:{},lastReview:0});
  try{
    const h=JSON.parse(p.getProperty(prefix+'index')||'null');
    if(!h || h.sha!==sha || !Number.isInteger(h.size)||h.size<1||h.size>28)return empty();
    let body='';
    for(let i=0;i<h.size;i++)body+=p.getProperty(prefix+i)||'';
    if(hash_(body)!==h.hash)return empty();
    const q=JSON.parse(body);
    return q.items && typeof q.items==='object'?q:empty();
  }catch(e){return empty();}
}
function packQueue_(opt,sha,q){
  const prefix=indexPrefix_(opt),out={},body=JSON.stringify(q);
  // ASCII only. 28 × 7000 is below the 200 KiB additional index budget.
  check_(body.length<=196000 && /^[\x20-\x7e]+$/.test(body),'INDEX_LIMIT');
  const size=Math.ceil(body.length/7000);
  for(let i=0;i<size;i++)out[prefix+i]=body.slice(i*7000,(i+1)*7000);
  out[prefix+'index']=JSON.stringify({sha,size,hash:hash_(body)});
  return out;
}
function cacheId_(opt,id){return hash_(opt.scope+'|'+id).slice(0,32);}
function fingerprint_(opt,act){
  return hash_(JSON.stringify([opt.config,act.id,act.values,act.hints])).slice(0,32);
}
function oldActivityRows_(text){
  const rows=new Map();
  for(const s of text.split('\n')){
    if(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \| /.test(s)){
      const id=s.split(' | ').pop();
      rows.set(activityId_(id),s);
    }
  }
  return rows;
}
function planQueue_(opt,acts,hints,old,q,r,manual){
  const byId=new Map(acts.map(a=>[a.id,a]));
  const previous=oldActivityRows_(old.prefix);
  const candidates=[],blocks=new Map(),items={};
  const now=Date.now();
  let needsSave=false;
  // Missing once means quarantine. Missing on the next complete scan means deletion.
  for(const [id,b] of old.blocks){
    const cid=cacheId_(opt,id),entry=q.items[cid]||{},act=byId.get(id);
    if(!act){
      const past=previous.get(id)?.slice(0,10)<r.first;
      if(!past && b.reason!=='MISSING_ONCE'){
        blocks.set(id,failedBlock_(b,'MISSING_ONCE','stale'));
        items[cid]={...entry,missing:true};
      }
      needsSave=true;
      continue;
    }
    const changed=previous.get(id)!==row_([...act.values,id]);
    const ineligible=act.values[1]!=='running'||hints?.get(id)?.skip;
    if(changed||ineligible||entry.missing){
      blocks.set(id,failedBlock_(b,'CHANGED','conflict'));
      needsSave=true;
    }else blocks.set(id,b);
    items[cid]=entry;
  }
  if(opt.active){
    for(const a of acts){
      const h=hints.get(a.id);
      if(a.values[1]!=='running'||h.skip)continue;
      const act={...a,hints:h},cid=cacheId_(opt,a.id),entry=items[cid]||{};
      const key=fingerprint_(opt,act),block=blocks.get(a.id);
      const changed=block && (entry.key!==key || entry.missing || block.reason==='CHANGED');
      const isNew=!block && (!previous.has(a.id) || (a.id===acts[0]?.id && !old.blocks.size));
      if(changed && entry.key && entry.key!==key){
        blocks.set(a.id,failedBlock_(block,'CHANGED','conflict'));needsSave=true;
      }
      const due=entry.force || (entry.due>0 && entry.due<=now);
      const review=due && !entry.force && !entry.attempt && !changed;
      if(!manual && block && !changed && !due)continue;
      if(!manual && review && entry.reviewed && q.lastReview+DAY_MS_>now)continue;
      const priority=manual?0:entry.force?-1:isNew?0:changed?1:!block?3:review?4:2;
      candidates.push({act,cid,key,entry:changed?{}:entry,priority,review});
    }
  }
  candidates.sort((a,b)=>a.priority-b.priority||
    (a.review&&b.review?a.entry.due-b.entry.due:0)||
    b.act.values[0].localeCompare(a.act.values[0])||b.act.id.localeCompare(a.act.id));
  let chosen=candidates[0];
  if(!manual && chosen?.priority===2 && q.retryRun>=3){
    chosen=candidates.find(c=>c.priority===3)||chosen;
  }
  if(chosen && (!detailRoom_(chosen.priority>=3) ||
     usage_(1)+(opt.mode==='FIT_AUTO'?2:1)+(opt.plan?1:0)>24 ||
     (opt.mode==='FIT_AUTO'&&usage_(2)>=6))){
    check_(!manual,'DETAIL_BUDGET');
    chosen=null;
  }
  return {blocks,chosen,needsSave,
    q:{items,lastReview:q.lastReview||0,retryRun:q.retryRun||0}};
}
function runJob_(job,token,opt,r,manual){
  const c=job.chosen;
  if(!c)return;
  const old=job.blocks.get(c.act.id);
  const data=lookupDetails_(c.act,token,opt);
  if(data.reason==='BUDGET'){
    check_(!manual,'DETAIL_BUDGET');
    job.chosen=null;
    return;
  }
  const attempts=(c.entry.attempt||0)+1;
  const block=blockFor_(old,data,r.now,attempts);
  job.blocks.set(c.act.id,block);
  const ok=(block.status==='ok'||block.status==='partial')&&block.reason!=='PLAN_PENDING';
  const retry=[15,60,360,1440][attempts-1];
  const due=ok?Date.now()+DAY_MS_:retry?Date.now()+retry*MIN_MS_:0;
  const entry={key:c.key,attempt:ok?0:attempts,due,reviewed:!!c.review};
  job.q.items[c.cid]=entry;
  if(c.review && c.entry.reviewed)job.q.lastReview=Date.now();
  job.q.retryRun=c.priority===2?job.q.retryRun+1:0;
  c.previewHash=hash_(JSON.stringify([c.key,{...block,stamp:''}]));
}
function orderedBlocks_(job,acts){
  const sorted=new Map();
  for(const a of acts)if(job.blocks.has(a.id))sorted.set(a.id,job.blocks.get(a.id));
  for(const [id,b] of job.blocks)if(!sorted.has(id))sorted.set(id,b);
  return sorted;
}
// User-triggered, one-shot retry. The temporary ID is consumed without logging.
// No network to Garmin, no direct file write and no bypass of hourly limits.
function queueDetailRetry(){
  return safe_(()=>{
    const t=PropertiesService.getScriptProperties();
    const id=t.getProperty('DETAIL_RECHECK_ID');
    t.deleteProperty('DETAIL_RECHECK_ID');
    const p=props_(),opt=options_();
    check_(opt.active && p.getProperty('enabled')==='yes','NOT_ACTIVE');
    verifyActiveConfig_(p,opt);
    meta_(true);
    const m=meta_(false);
    check_(m.sha256Checksum===baseline_()&&!p.getProperty('syncJournal'),'EXTERNAL_CHANGE');
    const old=splitFile_(data_(m)),rows=oldActivityRows_(old.prefix);
    const recent=range_(new Date()).first;
    const running=[...rows].filter(([,row])=>row.slice(0,10)>=recent && row.split(' | ')[1]==='running');
    const target=id?activityId_(id):running[0]?.[0];
    check_(running.some(([key])=>key===target),'NO_RUNNING_SAMPLE');
    const q=loadQueue_(p,opt,m.sha256Checksum),cid=cacheId_(opt,target);
    q.items[cid]={...q.items[cid],force:true,attempt:0};
    p.setProperties(packQueue_(opt,m.sha256Checksum,q));
    return 'DETAIL_RETRY_QUEUED';
  });
}

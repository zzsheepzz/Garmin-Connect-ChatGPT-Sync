// Transactions are recoverable, not atomic across Drive and Properties.
// A verified candidate may be adopted after an interrupted properties update.
// A third SHA always requires intervention. Index loss only triggers rechecks.
function recoverSync_(p,opt,before){
  const raw=p.getProperty('syncJournal');
  if(!raw)return;
  const j=JSON.parse(raw);
  check_(j.scope===opt.scope && (baseline_()===j.from||baseline_()===j.to),'JOURNAL_SCOPE');
  if(before.sha256Checksum===j.to){
    data_(before);
    check_(j.state?.published===j.to,'JOURNAL_FORMAT');
    p.setProperties(j.state);
    p.deleteProperty('preview');
  }else check_(before.sha256Checksum===j.from && baseline_()===j.from,'EXTERNAL_CHANGE');
  p.deleteProperty('syncJournal');
}
function commitSync_(p,opt,before,text,state,index){
  const digest=hash_(text);
  const changed=digest!==before.sha256Checksum;
  state.published=digest;
  if(changed){
    state.lastWrite=String(Date.now());
    const journal=JSON.stringify({scope:opt.scope,from:before.sha256Checksum,to:digest,state});
    check_(journal.length<=6000,'JOURNAL_LIMIT');
    p.setProperty('syncJournal',journal);
    meta_(true);
    check_(write_(before,text)===digest,'SHA_MISMATCH');
  }else check_(same_(meta_(false),before),'CONFLICT');
  p.setProperties({...index,...state});
  p.deleteProperty('preview');
  p.deleteProperty('syncJournal');
  return changed;
}
function previewRemoveDetails(){
  return safe_(()=>{
    check_(!props_().getProperty('enabled') && options_().mode==='OFF','STOP_AND_DISABLE');
    return sync_('preview',null,true);
  });
}
function executeSync_(mode,candidate,opt,remove){
  const p=props_(),r=range_(new Date()),manual=mode!=='auto';
  check_(manual?!p.getProperty('enabled'):p.getProperty('enabled')==='yes',manual?'STOP_FIRST':'NOT_ACTIVE');
  meta_(true);
  const before=meta_(false);
  recoverSync_(p,opt,before);
  const ref=baseline_();
  check_(before.sha256Checksum===ref,'EXTERNAL_CHANGE');
  if(!manual){
    check_(p.getProperty('published'),'NOT_ACTIVE');
    verifyActiveConfig_(p,opt);
  }
  const preview=mode==='first'?JSON.parse(p.getProperty('preview')||'{}'):null;
  if(mode==='first'){
    check_(preview && preview.region===region_().code && preview.config===opt.config && preview.sha===ref &&
      preview.version===String(before.version) && Number.isFinite(preview.at) &&
      Date.now()>=preview.at && Date.now()-preview.at<1800000,'PREVIEW_REQUIRED');
    check_(opt.confirmed,'REGION_UNVERIFIED');
    remove=!!preview.remove;
  }
  check_(!remove || (manual&&!opt.active),'REMOVE_PREVIEW');
  const token=token_(p,candidate);
  if(mode==='preview' && candidate && !p.getProperty(region_().key))p.setProperty(region_().key,candidate);
  const hints=opt.active?new Map():null;
  const acts=list_(token,r,hints);
  const sig=hash_(JSON.stringify([r.first,r.last,acts]));
  if(preview)check_(preview.sig===sig,'PREVIEW_REQUIRED');
  const slotChanged=!!r.slot && p.getProperty('slot')!==r.slot;
  const due=Number(p.getProperty('healthDue')||0);
  const healthRetry=due>0 && due<=Date.now();
  const regular=manual || slotChanged || sig!==p.getProperty('signature');
  const summary=regular || healthRetry;
  const hadDetails=p.getProperty('hasDetails')==='1';
  if(!summary && !opt.active && !hadDetails)return 'NO_CHANGE';
  const old=splitFile_(data_(before));
  const q=loadQueue_(p,opt,ref);
  const job=planQueue_(opt,acts,hints,old,q,r,manual);
  if(!summary && !job.chosen && !job.needsSave)return 'NO_CHANGE';
  let prefix=old.prefix,healthState={};
  if(summary){
    const missing=[],skipped=[];
    const health=health_(token,r,missing,skipped);
    healthState=healthSchedule_(p,r,health);
    const next=compose_(r,acts,health,old.prefix,missing,skipped);
    // A delayed sleep check that brought no new values must not churn the file.
    const business=s=>s.replace(/^同步时间 .+$/m,'');
    if(regular || business(next)!==business(old.prefix))prefix=next;
  }
  runJob_(job,token,opt,r,manual);
  const blocks=remove?new Map():orderedBlocks_(job,acts);
  const text=joinFile_(prefix,old,blocks,r);
  check_(Utilities.newBlob(text).getBytes().length<9000000,'SIZE');
  const chosen=job.chosen?.previewHash||'none';
  const digest=hash_(text);
  const index=(opt.active||hadDetails||blocks.size)?
    packQueue_(opt,digest,remove?{items:{},lastReview:0}:job.q):{};
  if(mode==='preview'){
    const state={preview:JSON.stringify({sha:ref,version:String(before.version),sig,
      at:Date.now(),region:region_().code,config:opt.config,chosen,remove})};
    if(candidate)state[region_().key]=candidate;
    p.setProperties(state);
    return remove?'READ_ONLY_REMOVE_DETAILS':'READ_ONLY';
  }
  if(mode==='first')check_(preview.chosen===chosen,'PREVIEW_REQUIRED');
  const pending=opt.active?acts.filter(a=>{
    if(a.values[1]!=='running'||hints.get(a.id).skip)return false;
    const rec=job.q.items[cacheId_(opt,a.id)];
    return !blocks.has(a.id) || (rec?.due>0 && rec.attempt>0);
  }).length:0;
  const state={signature:sig,activeDetailConfig:opt.config,hasDetails:blocks.size?'1':'0',
    pendingDetails:String(pending),staleDetails:String([...blocks.values()].filter(b=>
      ['conflict','stale','unavailable'].includes(b.status)).length)};
  if(summary)Object.assign(state,healthState,{slot:r.slot||'',updated:r.now,lastSummary:String(Date.now())});
  const changed=commitSync_(p,opt,before,text,state,index);
  return regular||changed?'VERIFIED':'NO_CHANGE';
}

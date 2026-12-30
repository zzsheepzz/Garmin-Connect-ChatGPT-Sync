// Read-only, bounded FIT 1/2 subset. Field numbers, units and enums checked
// against Garmin FIT profile 21.223. No SDK/runtime downloads or Record output.
// Unsupported encodings and ambiguous sessions fail closed, without raw values.
function decodeFitLaps_(bytes) {
  function ensure(test,code) { if (!test) throw Error('SYNC_FIT_'+code); }
  ensure(bytes && Number.isInteger(bytes.length) && bytes.length>=14 &&
    bytes.length<=8*1024*1024,'SIZE');
  let b=bytes;
  if (!(bytes instanceof Uint8Array)) {
    b=new Uint8Array(bytes.length);
    for(let i=0;i<bytes.length;i++) {
      const x=bytes[i];
      ensure(Number.isInteger(x) && x>=-128 && x<=255,'BYTE');
      b[i]=x&255;
    }
  }
  const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const header=b[0], major=b[1]>>4;
  ensure((header===12 || header===14) && (major===1 || major===2) &&
    view.getUint32(8,false)===0x2e464954,'HEADER');
  const end=header+view.getUint32(4,true);
  ensure(end+2===b.length,'LENGTH'); // Chained FIT files need explicit selection.
  const table=new Uint16Array(256);
  for(let i=0;i<256;i++) {
    let r=i;
    for(let j=0;j<8;j++) r=(r>>>1)^((r&1)?0xa001:0);
    table[i]=r;
  }
  let crc=0;
  for(let i=0;i<end;i++) {
    if(i===12 && header===14) {
      const declared=view.getUint16(12,true);
      ensure(!declared || declared===crc,'HEADER_CRC');
    }
    crc=(crc>>>8)^table[(crc^b[i])&255];
  }
  ensure(view.getUint16(end,true)===crc,'CRC');
  const sizes={0:1,1:1,2:1,131:2,132:2,133:4,134:4,7:1,136:4,137:8,
    10:1,139:2,140:4,13:1,142:8,143:8,144:8};
  const keep={
    0:{0:0},                                        // FileId.type
    18:{254:132,5:0,25:132,26:132},                // Session
    19:{254:132,2:134,7:134,8:134,9:134,15:2,16:2,19:132,
      23:0,24:0,25:0,52:134,71:132},              // Lap only, not SegmentLap
    34:{1:132}                                     // Activity.numSessions
  };
  const intensity=['active','rest','warmup','cooldown','recovery','interval','other'];
  const trigger=['manual','time','distance','position_start','position_lap','position_waypoint',
    'position_marked','session_end','fitness_equipment'];
  const defs=[], laps=[], sessions=[];
  let p=header, lapsIndex=0, file=false, activity=false, sessionCount=null;
  function need(n) { ensure(p+n<=end,'TRUNCATED'); }
  function definition(h) {
    need(5);
    ensure(b[p++]===0 && b[p]<=1,'DEFINITION');
    const le=b[p++]===0;
    const global=view.getUint16(p,le);
    p+=2;
    const n=b[p++], fields=[], seen=new Set(), selected=keep[global];
    need(3*n);
    let width=0;
    for(let j=0;j<n;j++) {
      const id=b[p++], size=b[p++], type=b[p++];
      ensure(size>0 && sizes[type] && size%sizes[type]===0 && !seen.has(id),'FIELD');
      seen.add(id);
      if(selected && selected[id]!=null) {
        ensure(type===selected[id] && size===sizes[type],'FIELD_TYPE');
        fields.push({id,size,offset:width});
      }
      width+=size;
    }
    if(h&32) {
      need(1);
      const dev=b[p++];
      need(3*dev);
      for(let j=0;j<dev;j++,p+=3) {
        ensure(b[p+1]>0,'DEVELOPER');
        width+=b[p+1];
      }
    }
    ensure(width>0,'EMPTY');
    defs[h&15]={global,le,width,fields};
  }
  function read(d) {
    const v={};
    for(const f of d.fields) {
      const pos=p+f.offset;
      const x=f.size===1?b[pos]:f.size===2?view.getUint16(pos,d.le):view.getUint32(pos,d.le);
      // All selected fields are unsigned or enum. A valid zero is retained.
      if(x!==(f.size===1?255:f.size===2?65535:4294967295))v[f.id]=x;
    }
    return v;
  }
  function index(x) {
    if(x==null)return null;
    ensure(!(x&0x7000),'INDEX');
    return x&0xfff; // Ignore FIT's selected flag, never reserved bits.
  }
  function scale(v,factor) { return v==null?null:v/factor; }
  while(p<end) {
    const h=b[p++];
    ensure(!(h&0x80),'COMPRESSED_HEADER');
    ensure(!(h&0x10),'RESERVED');
    if(h&64) {
      definition(h);
      continue;
    }
    const d=defs[h&15];
    ensure(d && !(h&32),'UNDEFINED');
    need(d.width);
    ensure(file || d.global===0,'FILE_ID');
    if(keep[d.global]) {
      const v=read(d);
      if(d.global===0) {
        ensure(!file && v[0]===4,'NOT_ACTIVITY');
        file=true;
      } else if(d.global===34) {
        ensure(!activity,'ACTIVITY');
        activity=true;
        sessionCount=v[1];
      } else if(d.global===18) {
        ensure(v[5]===1 && sessions.length<128,'SPORT');
        ensure((v[254]==null || index(v[254])===sessions.length) &&
          v[25]===lapsIndex && v[26]>0,'SESSION_RANGE');
        sessions.push(v[26]);
        lapsIndex+=v[26];
      } else {
        ensure(laps.length<4096 && index(v[254])===laps.length,'LAP_ORDER');
        ensure(v[25]==null || v[25]===1,'SPORT');
        ensure(v[7]==null || (v[8]==null || v[8]<=v[7]) &&
          (v[52]==null || v[52]<=v[7]),'TIME');
        const prev=laps[laps.length-1];
        if(prev && prev.startSec!=null && v[2]!=null) {
          const delta=v[2]-prev.startSec;
          // Start timestamps are whole seconds. Do not round the returned durations.
          ensure(delta>=0 && (prev.elapsed==null || delta>=Math.floor(prev.elapsed)),'LAP_TIME');
        }
        laps.push({session:null,index:null,startSec:v[2]??null,
          meters:scale(v[9],100),timer:scale(v[8],1000),elapsed:scale(v[7],1000),
          moving:scale(v[52],1000),avgHR:v[15]??null,maxHR:v[16]??null,
          avgPower:v[19]??null,intensity:intensity[v[23]]??null,
          trigger:trigger[v[24]]??null,step:index(v[71])});
      }
    }
    p+=d.width;
  }
  ensure(file && laps.length && sessions.length && lapsIndex===laps.length &&
    (sessionCount==null || sessionCount===sessions.length),'SESSION_COVERAGE');
  let cursor=0;
  for(let i=0;i<sessions.length;i++) {
    for(let j=0;j<sessions[i];j++) {
      const lap=laps[cursor++];
      lap.session=i+1;
      lap.index=j+1;
    }
  }
  return laps;
}

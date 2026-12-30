'use strict';
// Synthetic binary input only. An independent bit-at-a-time CRC and writer.
// Fixture options and field names below are NOT a Garmin API response.
function fitCrc(bytes) {
  let crc=0;
  for (const byte of bytes) {
    crc^=byte;
    for(let k=0;k<8;k++) crc=(crc>>>1)^((crc&1)?0xa001:0);
  }
  return crc;
}
const intensities=['active','rest','warmup','cooldown','recovery','interval','other'];
const triggers=['manual','time','distance','position_start','position_lap','position_waypoint',
  'position_marked','session_end','fitness_equipment'];
function fitFixture(opts={}) {
  const laps=opts.laps||[
    {meters:400,timer:76,avgHR:168,maxHR:174,avgPower:290,intensity:'interval',trigger:'distance',step:0},
    {meters:400,timer:76,avgHR:176,maxHR:182,avgPower:300,intensity:'interval',trigger:'manual',step:0},
    {meters:0,timer:70,elapsed:75,moving:0,avgHR:151,maxHR:179,intensity:'recovery',trigger:'time',step:1},
    {meters:800,timer:154,avgHR:174,maxHR:184,avgPower:295,intensity:'interval',trigger:'manual',step:0}
  ];
  const startSec=opts.startSec??1200000000;
  const be=!!opts.bigEndian;
  const u16=n=>be?[n>>>8,n&255]:[n&255,n>>>8];
  const u32=n=>be?[...u16(n>>>16),...u16(n&65535)]:[...u16(n&65535),...u16(n>>>16)];
  const index=n=>u16(n==null?65535:n);
  const metric=(n,scale=1)=>u32(n==null?0xffffffff:Math.round(n*scale));
  const choice=(v,arr)=>typeof v==='string'?arr.indexOf(v):(v??255);
  const data=[];
  const def=(local,global,fields,extra=[])=>{
    data.push(64+local+(extra.length?32:0),0,+be,...u16(global),fields.length,...fields.flat());
    if(extra.length)data.push(extra.length,...extra.flat());
  };
  def(0,0,[[0,1,0]]);
  data.push(0,opts.fileType??4);
  // Record and developer payloads must not be returned as lap data.
  def(1,20,[[253,4,134],[0,4,133],[1,4,133]],[[0,3,0]]);
  data.push(1,...u32(startSec),...u32(110001111),...u32(220002222),80,81,82);
  // SegmentLap is intentionally NOT Lap. Local slots can be redefined.
  def(1,142,[[254,2,132]]);
  data.push(1,...u16(0));
  const columns=[[254,2,132],[2,4,134],[7,4,134],[8,4,134],[9,4,134],
    [15,1,2],[16,1,2],[19,2,132],[23,1,0],[24,1,0],[52,4,134],[71,2,132]];
  def(2,19,opts.columns||columns);
  let t=startSec;
  for (const [n,r] of laps.entries()) {
    const start=r.startSec===undefined?Math.round(t):r.startSec;
    const elapsed=r.elapsed===undefined?r.timer:r.elapsed;
    const moving=r.moving===undefined?r.timer:r.moving;
    data.push(2,...index(r.messageIndex===undefined?n:r.messageIndex),...metric(start),
      ...metric(elapsed,1000),...metric(r.timer,1000),...metric(r.meters,100),
      r.avgHR??255,r.maxHR??255,...index(r.avgPower),choice(r.intensity,intensities),
      choice(r.trigger,triggers),...metric(moving,1000),...index(r.step));
    t=(start??t)+(elapsed||0);
  }
  const sessions=opts.sessions||[{first:0,count:laps.length}];
  def(3,18,[[254,2,132],[5,1,0],[25,2,132],[26,2,132]]);
  for(const [i,s] of sessions.entries())
    data.push(3,...index(s.messageIndex??i),s.sport??1,...index(s.first),...index(s.count));
  def(4,34,[[1,2,132]]);
  data.push(4,...u16(opts.sessionCount??sessions.length));
  data.push(...opts.extraData||[]);
  const h=Buffer.alloc(opts.headerSize??14);
  h[0]=h.length;
  h[1]=0x20;
  h.writeUInt16LE(21223,2);
  h.writeUInt32LE(data.length,4);
  h.write('.FIT',8,'ascii');
  if(h.length===14 && !opts.zeroHeaderCrc)h.writeUInt16LE(fitCrc(h.subarray(0,12)),12);
  const all=Buffer.concat([h,Buffer.from(data),Buffer.alloc(2)]);
  all.writeUInt16LE(fitCrc(all.subarray(0,-2)),all.length-2);
  return all;
}
module.exports={fitFixture,fitCrc};

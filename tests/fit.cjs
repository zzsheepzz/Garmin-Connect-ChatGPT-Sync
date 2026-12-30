'use strict';
// No network, credentials, SDK or Apps Script services. Exercise actual decoder source.
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {strict:assert}=require('node:assert');
const {fitFixture,fitCrc}=require('./fit-fixture.cjs');
const {makeZip}=require('./zip.cjs');
const script=fs.readFileSync(path.join(__dirname,'../src/fit.js'),'utf8');
const run=vm.runInNewContext(script+'\ndecodeFitLaps_',Object.create(null));
const unzip=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/zip.js'),'utf8')+
  '\nextractFit_',Object.create(null));
const decode=input=>JSON.parse(JSON.stringify(run(input)));
let count=0;
function equal(actual,expected) { assert.deepEqual(actual,expected); count++; }
function reject(input,code) {
  assert.throws(()=>run(input),{message:'SYNC_FIT_'+code});
  count++;
}
function corrupt(f,fixFileCrc=false) {
  const copy=fitFixture();
  f(copy);
  if(fixFileCrc)copy.writeUInt16LE(fitCrc(copy.subarray(0,-2)),copy.length-2);
  return copy;
}
// Check the independent fixture writer's CRC against a known CRC-16/ARC vector.
equal(fitCrc(Buffer.from('123456789')),0xbb3d);
const original=fitFixture();
const untouched=Buffer.from(original);
const laps=decode(original);
equal(original,untouched);
equal(laps.length,4);
equal(laps[0],{session:1,index:1,startSec:1200000000,meters:400,timer:76,elapsed:76,
  moving:76,avgHR:168,maxHR:174,avgPower:290,intensity:'interval',trigger:'distance',step:0});
equal(laps[2],{session:1,index:3,startSec:1200000152,meters:0,timer:70,elapsed:75,
  moving:0,avgHR:151,maxHR:179,avgPower:null,intensity:'recovery',trigger:'time',step:1});
equal(laps[3].startSec,1200000227);
equal(laps[3].step,0);
equal(laps[3].trigger,'manual');
equal(laps[1].avgPower,300);
equal(decode(Array.from(new Int8Array(original))),laps);
equal(decode(new Int8Array(original)),laps);
equal(decode(Buffer.concat([Buffer.alloc(5),original]).subarray(5)),laps);
equal(decode(fitFixture({bigEndian:true})),laps);
equal(decode(fitFixture({headerSize:12})),laps);
equal(decode(fitFixture({zeroHeaderCrc:true})),laps);
equal(decode(unzip(Array.from(new Int8Array(makeZip(original))))),laps);
equal(decode(unzip(makeZip(original,{method:0}))),laps);
reject(unzip(makeZip(fitFixture({fileType:5}))),'NOT_ACTIVITY');
reject(unzip(makeZip(corrupt(b=>{b[40]^=1;}))),'CRC');
equal(decode(fitFixture({sessions:[{first:0,count:2},{first:2,count:2}]}))
  .map(l=>[l.session,l.index]),[[1,1],[1,2],[2,1],[2,2]]);
const split=decode(fitFixture({laps:[
    {messageIndex:0x8000,meters:800.03,timer:160.025,elapsed:190.1,moving:150.025,
      avgPower:0,maxHR:183,step:0,trigger:'session_end',intensity:'active'},
    {startSec:null,meters:null,timer:null,elapsed:null,moving:null,avgHR:null,
      maxHR:null,step:null,trigger:29,intensity:60}
]}));
equal(split[0],{session:1,index:1,startSec:1200000000,meters:800.03,timer:160.025,
  elapsed:190.1,moving:150.025,avgHR:null,maxHR:183,avgPower:0,intensity:'active',
  trigger:'session_end',step:0});
equal(split[1],{session:1,index:2,startSec:null,meters:null,timer:null,elapsed:null,
  moving:null,avgHR:null,maxHR:null,avgPower:null,intensity:null,trigger:null,step:null});
reject(null,'SIZE');
reject({length:8*1024*1024+1},'SIZE');
reject([...original.slice(0,-1),256],'BYTE');
reject(corrupt(b=>{b[8]=0;}),'HEADER');
reject(corrupt(b=>{b[2]^=1;},true),'HEADER_CRC');
reject(corrupt(b=>{b[40]^=1;}),'CRC');
reject(original.subarray(0,-1),'LENGTH');
reject(Buffer.concat([original,original]),'LENGTH');
reject(fitFixture({fileType:5}),'NOT_ACTIVITY');
reject(fitFixture({sessions:[{first:0,count:4,sport:2}]}),'SPORT');
reject(fitFixture({sessions:[{first:1,count:4}]}),'SESSION_RANGE');
reject(fitFixture({sessions:[{first:0,count:3}]}),'SESSION_COVERAGE');
reject(fitFixture({sessions:[{first:0,count:3},{first:2,count:2}]}),'SESSION_RANGE');
reject(fitFixture({sessions:[]}),'SESSION_COVERAGE');
reject(fitFixture({sessionCount:2}),'SESSION_COVERAGE');
reject(fitFixture({laps:[{}, {messageIndex:0}]}),'LAP_ORDER');
reject(fitFixture({laps:[{messageIndex:1}]}),'LAP_ORDER');
reject(fitFixture({laps:[{messageIndex:null}]}),'LAP_ORDER');
reject(fitFixture({laps:[{messageIndex:0x1000}]}),'INDEX');
reject(fitFixture({laps:[{timer:1,elapsed:0}]}),'TIME');
reject(fitFixture({laps:[{timer:10},{startSec:1200000005}]}),'LAP_TIME');
reject(fitFixture({columns:[[254,4,134]]}),'FIELD_TYPE');
reject(fitFixture({columns:[[254,2,132],[254,2,132]]}),'FIELD');
reject(fitFixture({extraData:[0x40]}),'TRUNCATED');
reject(fitFixture({extraData:[0x80]}),'COMPRESSED_HEADER');
reject(fitFixture({extraData:[0x0e]}),'UNDEFINED');
reject(fitFixture({extraData:[0x02,1,2,3]}),'TRUNCATED');
reject(fitFixture({extraData:[0x10]}),'RESERVED');
reject(fitFixture({extraData:[0x40,0,2,0,0,0]}),'DEFINITION');
console.log('PASS FIT: '+count+' checks, synthetic activity binaries only (GAS and devices untested)');

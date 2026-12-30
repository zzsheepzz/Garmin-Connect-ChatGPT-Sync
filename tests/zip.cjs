'use strict';

// Generated archives only. zlib is the test-side encoder, never part of Code.gs.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const zlib=require('node:zlib');
const assert=require('node:assert/strict');

function checksum(buf) {
  let c=0xffffffff;
  for (const byte of buf) {
    c^=byte;
    for (let i=0;i<8;i++) c=(c&1)?(c>>>1)^0xedb88320:c>>>1;
  }
  return ~c>>>0;
}
function makeZip(bytes,options={}) {
  const entries=options.entries??[{bytes,...options}];
  const files=[],records=[];
  let offset=0;
  for (const o of entries) {
    const data=Buffer.from(o.bytes), method=o.method??8;
    const packed=o.packed??(method===0?data:zlib.deflateRawSync(data,o.deflate));
    const name=Buffer.from(o.name??'123456789_ACTIVITY.fit'), extra=o.extra??Buffer.alloc(0);
    const h=Buffer.alloc(30), record=Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20,4);
    h.writeUInt16LE(o.flags??(o.descriptor?0x0808:0x0800),6);
    h.writeUInt16LE(method,8);
    h.writeUInt32LE(o.crc??checksum(data),14);
    h.writeUInt32LE(packed.length,18);
    h.writeUInt32LE(o.size??data.length,22);
    h.writeUInt16LE(name.length,26);
    h.writeUInt16LE(extra.length,28);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20,4);
    h.copy(record,6,4);
    record.writeUInt32LE(offset,42);
    records.push(record,name,extra);
    files.push(h,name,extra,packed);
    offset+=h.length+name.length+extra.length+packed.length;
    if (o.descriptor) {
      const trailer=Buffer.alloc(16);
      trailer.writeUInt32LE(0x08074b50);
      h.copy(trailer,4,14,26);
      files.push(o.descriptor==='short'?trailer.subarray(4):trailer);
      h.fill(0,14,26);
      offset+=o.descriptor==='short'?12:16;
    }
  }
  const central=Buffer.concat(records), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(central.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...files,central,end]);
}
module.exports={makeZip};

if (require.main===module) {
  const src=fs.readFileSync(path.resolve(__dirname,'../src/zip.js'),'utf8');
  const extract=vm.runInNewContext(src+'\nextractFit_',Object.create(null));
  // FIT signature is checked here. Actual FIT messages & CRC are tested in fit.cjs.
  function sample(n) {
    const b=Buffer.alloc(n);
    let rand=52;
    for (let i=0;i<n;i++) {
      rand=(1664525*rand+1013904223)>>>0;
      b[i]=(rand>>>28)+20;
    }
    b[0]=14;
    b.write('.FIT',8);
    return b;
  }
  const data=sample(62000), archive=makeZip(data);
  let pass=0, refused=0;
  function ok(archive,expected=data) {
    assert.deepEqual(Buffer.from(extract(archive)),expected);
    pass++;
  }
  function reject(buf,code) {
    assert.throws(()=>extract(buf),e=>{
      assert.match(e.message,/^SYNC_ZIP_[A-Z_]+$/);
      if (code) assert.equal(e.message,'SYNC_ZIP_'+code);
      return true;
    });
    refused++;
  }
  function changed(mutator,source=archive) {
    const b=Buffer.from(source), end=b.length-22, c=b.readUInt32LE(end+16);
    mutator(b,c,end);
    return b;
  }
  assert.equal(checksum(Buffer.from('123456789')),0xcbf43926);
  assert.equal((archive[30+archive.readUInt16LE(26)]>>1)&3,2); // Dynamic codes
  ok(archive);
  ok(Array.from(archive,b=>b>127?b-256:b));
  ok(makeZip(data,{method:0}));
  ok(makeZip(data,{name:'run.FIT',descriptor:'short'}));
  ok(makeZip(data,{name:'a.fit',descriptor:true,extra:Buffer.from([0x55,0x54,1,0,0])}));
  ok(makeZip(data,{deflate:{level:0}}));
  ok(makeZip(data,{deflate:{strategy:zlib.constants.Z_FIXED}}));
  for (const len of [22,47,256,1234,65536,131071,300000]) {
    const raw=sample(len);
    ok(makeZip(raw),raw);
  }
  // Refuse unsupported or ambiguous ZIP structures before touching the payload.
  reject(Buffer.alloc(0),'SIZE');
  reject(Buffer.alloc(2*1024*1024+1),'SIZE');
  reject([null,...archive.subarray(1)],'BYTE');
  reject(Buffer.from('<html>'+'.'.repeat(120)),'FORMAT');
  reject(makeZip(data,{name:'../not-allowed.fit'}),'NAME');
  reject(makeZip(data,{name:'spoof.zip'}),'NAME');
  reject(makeZip(data,{name:'nested/activity.fit'}),'NAME');
  reject(makeZip(data,{name:'site\\local.fit'}),'NAME');
  reject(makeZip(data,{name:'wrong.fit\n'}),'NAME');
  reject(makeZip(data,{name:'a.zip.fit',method:0,packed:data,flags:1}),'UNSUPPORTED');
  reject(makeZip(data,{entries:[{bytes:data},{bytes:data,name:'second.fit'}]}),'ENTRY_COUNT');
  reject(makeZip(archive),'NOT_FIT');
  reject(makeZip(data,{extra:Buffer.from([1,0,0,0])}),'EXTRA');
  reject(makeZip(data,{method:9}),'UNSUPPORTED');
  reject(makeZip(data,{size:8*1024*1024+1}),'LIMIT');
  reject(makeZip(Buffer.alloc(400000,0x58)),'LIMIT');
  reject(makeZip(data,{crc:0}),'CRC');
  reject(changed((b,c)=>b.writeUInt32LE(0xa1ff0000,c+38)),'FILE_TYPE');
  reject(changed((b,c)=>b.writeUInt32LE(1024,c+42)),'BOUNDS');
  reject(changed((b,c,end)=>b.writeUInt32LE(0xffffffff,end+16)),'DIRECTORY');
  reject(changed((b,c)=>b[c+46]^=1),'HEADER');
  reject(changed((b,c)=>b[c+20]^=1));
  reject(changed((b,c)=>b[c-1]^=1,makeZip(data,{descriptor:true})),'DESCRIPTOR');
  // Credible central directory, corrupt or misdeclared DEFLATE body.
  reject(makeZip(data,{size:48000}));
  reject(makeZip(data,{size:62500}),'LENGTH');
  reject(makeZip(data,{method:0,size:61999}),'LENGTH');
  reject(makeZip(data,{packed:Buffer.alloc(2048,7)}),'BLOCK_TYPE');
  reject(makeZip(sample(22),{packed:Buffer.from([5,0,0,0])}),'HUFFMAN');
  reject(makeZip(sample(22),{packed:Buffer.from([3,2,0])}),'MATCH'); // no preceding bytes
  reject(makeZip(sample(22),{packed:Buffer.from([1,1,0,254,255])}),'RAW_BLOCK');
  const distinct=Buffer.from(Array.from({length:40},(_,i)=>i+14));
  distinct.write('.FIT',8);
  reject(makeZip(distinct,{size:14,deflate:{strategy:zlib.constants.Z_FIXED}}),'OUTPUT_LIMIT');
  reject(makeZip(data,{packed:zlib.deflateRawSync(data).subarray(0,-1)}),'TRUNCATED');
  reject(makeZip(data,{packed:Buffer.concat([zlib.deflateRawSync(data),Buffer.from([0])])}),'LENGTH');
  console.log('PASS ZIP: '+pass+' decoded, '+refused+' expected rejections');
}

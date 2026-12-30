// Narrow in-memory ZIP reader: exactly one flat FIT entry, no filesystem access.
// Neither the filename nor any input bytes are included in errors.
function extractFit_(bytes) {
  function need(ok,code) { if (!ok) throw Error('SYNC_ZIP_'+code); }
  const n=bytes && bytes.length;
  need(Number.isSafeInteger(n) && n>=98 && n<=2*1024*1024,'SIZE');
  const a=new Uint8Array(n);
  for (let i=0;i<n;i++) {
    const b=bytes[i];
    need(Number.isInteger(b) && b>=-128 && b<=255,'BYTE');
    a[i]=b;
  }
  const view=new DataView(a.buffer);
  const u16=p=>view.getUint16(p,true), u32=p=>view.getUint32(p,true);
  const end=n-22;
  need(u32(0)===0x04034b50 && u32(end)===0x06054b50 && !u16(end+20),'FORMAT');
  need(!u32(end+4) && u16(end+8)===1 && u16(end+10)===1,'ENTRY_COUNT');
  const c=u32(end+16);
  need(c>=30 && c+46<=end && c+u32(end+12)===end && u32(c)===0x02014b50,'DIRECTORY');
  const flags=u16(c+8), method=u16(c+10), crc=u32(c+16), packed=u32(c+20), size=u32(c+24);
  const nameLen=u16(c+28), extra=u16(c+30), localExtra=u16(28);
  const offset=30+nameLen+localExtra, stop=offset+packed;
  need(!u16(c+32) && !u16(c+34) && !u32(c+42) && c+46+nameLen+extra===end &&
    nameLen>=5 && nameLen<=200 && nameLen===u16(26) && stop<=c,'BOUNDS');
  const mode=u16(c+40)&0xf000;
  need(!(u16(c+38)&0x418) && (!mode || mode===0x8000),'FILE_TYPE');
  need((method===0 || method===8) && !(flags & ~(method===8 ? 0x080e : 0x0808)) &&
    u16(c+6)<=20,'UNSUPPORTED');
  need(size>=14 && size<=8*1024*1024 && size<=packed*40,'LIMIT');
  // Version, flags, method, DOS modification time and date must agree.
  for (let j=0;j<10;j++) need(a[4+j]===a[c+6+j],'HEADER');
  let name='';
  for (let j=0;j<nameLen;j++) {
    need(a[30+j]===a[c+46+j],'HEADER');
    name+=String.fromCharCode(a[30+j]);
  }
  need(/^[a-zA-Z0-9_][a-zA-Z0-9._ -]*\.fit$/i.test(name) && !name.includes('..'),'NAME');
  // Ignore only inert time/ownership metadata, never alternate paths or ZIP64.
  function checkExtra(p,limit) {
    while (p<limit) {
      need(p+4<=limit && [0x5455,0x000a,0x7875].includes(u16(p)),'EXTRA');
      p+=4+u16(p+2);
      need(p<=limit,'EXTRA');
    }
  }
  checkExtra(30+nameLen,offset);
  checkExtra(c+46+nameLen,end);
  const exact=p=>u32(p)===crc && u32(p+4)===packed && u32(p+8)===size;
  if (flags&8) {
    need((!u32(14) && !u32(18) && !u32(22)) || exact(14),'HEADER');
    need((stop+12===c || (stop+16===c && u32(stop)===0x08074b50)) && exact(c-12),'DESCRIPTOR');
  } else need(stop===c && exact(14),'HEADER');

  // Cap output BEFORE decoding. A false size cannot cause unbounded inflation.
  const out=method===0 ? a.subarray(offset,stop) : inflate(a.subarray(offset,stop),size);
  need(out.length===size,'LENGTH');
  const table=new Uint32Array(256);
  for (let i=0;i<256;i++) {
    let v=i;
    for (let j=0;j<8;j++) v=(v>>>1)^((v&1)?0xedb88320:0);
    table[i]=v;
  }
  let acc=0xffffffff;
  for (let i=0;i<size;i++) acc=table[(acc^out[i])&255]^(acc>>>8);
  need((~acc>>>0)===crc,'CRC');
  need((out[0]===12 || out[0]===14) && out[8]===46 && out[9]===70 &&
    out[10]===73 && out[11]===84,'NOT_FIT');
  return out;

  // RFC 1951. Both Huffman trees use bounded arrays (no exponential lookup tables).
  function inflate(src,limit) {
    const dst=new Uint8Array(limit);
    let bit=0, pos=0, blocks=0, fixed;
    function read(k) {
      const i=bit>>>3, shift=bit&7;
      bit+=k;
      need(bit<=src.length*8,'TRUNCATED');
      return ((src[i]|src[i+1]<<8|src[i+2]<<16)>>>shift)&((1<<k)-1);
    }
    function tree(lens,kind) {
      const counts=new Uint16Array(16), base=new Uint16Array(16);
      let max=0, left=1;
      for (const len of lens) {
        if (len) counts[len]++;
        max=Math.max(max,len);
      }
      // A literal-only dynamic block may declare no distance alphabet.
      if (!max && kind==='dist') return null;
      for (let k=1;k<=max;k++) {
        left=left*2-counts[k];
        need(left>=0,'HUFFMAN');
        base[k]=base[k-1]+counts[k-1];
      }
      need(left===0 || (max===1 && kind!=='code'),'HUFFMAN');
      const ordered=new Uint16Array(lens.length), next=base.slice();
      lens.forEach((len,i)=>{ if (len) ordered[next[len]++]=i; });
      return function symbol() {
        let code=0;
        for (let k=1;k<=max;k++) {
          code=code*2+read(1);
          if (code<counts[k]) return ordered[base[k]+code];
          code-=counts[k];
        }
        throw Error('SYNC_ZIP_HUFFMAN');
      };
    }
    function dynamic() {
      const lit=read(5)+257, dist=read(5)+1, ncode=read(4)+4;
      need(lit<=286 && dist<=30,'HUFFMAN');
      const order=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
      const lens=new Uint8Array(19), seq=[];
      for (let i=0;i<ncode;i++) lens[order[i]]=read(3);
      const sym=tree(lens,'code');
      while (seq.length<lit+dist) {
        const s=sym();
        if (s<16) { seq.push(s); continue; }
        need(s!==16 || seq.length>0,'HUFFMAN');
        const count=s===16?read(2)+3:s===17?read(3)+3:read(7)+11;
        need(seq.length+count<=lit+dist,'HUFFMAN');
        const value=s===16?seq[seq.length-1]:0;
        for (let i=0;i<count;i++) seq.push(value);
      }
      need(seq[256]>0,'HUFFMAN');
      return [tree(seq.slice(0,lit),'lit'),tree(seq.slice(lit),'dist')];
    }
    let last;
    do {
      need(++blocks<=4096,'BLOCK_LIMIT');
      last=read(1);
      const kind=read(2);
      need(kind!==3,'BLOCK_TYPE');
      if (!kind) {
        bit=(bit+7)&~7;
        const len=read(16);
        need((len^read(16))===65535 && pos+len<=limit && bit/8+len<=src.length,'RAW_BLOCK');
        dst.set(src.subarray(bit/8,bit/8+len),pos);
        bit+=len*8;
        pos+=len;
        continue;
      }
      if (kind===1 && !fixed) {
        const lens=new Uint8Array(288).fill(8).fill(9,144,256).fill(7,256,280);
        fixed=[tree(lens,'lit'),tree(new Uint8Array(32).fill(5),'dist')];
      }
      const [literal,distance]=kind===1?fixed:dynamic();
      for (;;) {
        const s=literal();
        if (s===256) break;
        need(pos<limit,'OUTPUT_LIMIT');
        if (s<256) { dst[pos++]=s; continue; }
        need(s<=285 && distance,'MATCH');
        // Lengths use four codes per extra bit, distances use two.
        const i=s-257, e=(i>>2)-1;
        const len=s===285?258:i<8?3+i:3+((4+(i&3))<<e)+read(e);
        const d=distance(), b=(d>>1)-1;
        need(d<30,'MATCH');
        const back=d<4?d+1:1+((2+(d&1))<<b)+read(b);
        need(back<=pos && pos+len<=limit,'MATCH');
        for (let j=0;j<len;j++) { dst[pos]=dst[pos-back]; pos++; }
      }
    } while (!last);
    need(pos===limit && Math.ceil(bit/8)===src.length,'LENGTH');
    return dst;
  }
}

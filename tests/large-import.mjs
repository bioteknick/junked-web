// On-demand synthetic 1+ GiB export. No user's files or hosted database are used.
import assert from 'node:assert/strict';
import {streamImport,fingerprint,READ_BYTES} from '../src/import-engine.js';
const encoder=new TextEncoder();
const record=encoder.encode(JSON.stringify({id:'synthetic-source',title:'Synthetic scale test',messages:[{id:'m',role:'user',text:'Bounded memory test. '.repeat(4000)}]})+',');
const count=Math.ceil(1024**3/record.length)+1,size=count*record.length+1;
let largestRead=0;
const file={size,slice(start,end){end=Math.min(size,end);largestRead=Math.max(largestRead,end-start);return {async arrayBuffer(){
 const result=new Uint8Array(end-start);for(let i=0;i<result.length;i++){const p=start+i;result[i]=p===0?91:p===size-1?93:record[(p-1)%record.length];}return result.buffer;
 }}}};
let batches=0,peakHeap=0,peakRss=0;const started=Date.now();
const fileHash=await fingerprint(file);
const result=await streamImport(file,{provider:'Other',account:'Synthetic',project:'QA'},{fileHash,onBatch:async()=>{batches++;const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);}});
assert.equal(result.imported,count);assert.ok(file.size>1024**3);assert.ok(largestRead<=1024*1024);assert.ok(peakHeap<256*1024*1024);
console.log(JSON.stringify({bytes:file.size,conversations:result.imported,batches,largestRead,parserReadBytes:READ_BYTES,peakHeapMiB:+(peakHeap/1024**2).toFixed(1),peakRssMiB:+(peakRss/1024**2).toFixed(1),seconds:+((Date.now()-started)/1000).toFixed(1),fileHash}));

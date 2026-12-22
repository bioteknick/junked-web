import test from 'node:test';
import assert from 'node:assert/strict';
import {streamImport,fingerprint,BATCH_BYTES} from '../src/import-engine.js';
const labels={provider:'ChatGPT',account:'QA',project:'Unsorted'};
const row=id=>({id,title:'UTF-8 😺 '+id,messages:[{id:'m',role:'user',text:'Decision: Preserve "quoted" text.\nNext line.'}]});
const blob=value=>new Blob([typeof value==='string'?value:JSON.stringify(value)]);
test('streaming arrays, wrappers, UTF-8, current branch and unlimited message count',async()=>{
 for(const input of [[row('a'),row('b')],{metadata:'ignored',conversations:[row('a'),row('b')]}]){
  const batches=[];const result=await streamImport(blob(input),labels,{onBatch:b=>batches.push(b)});
  assert.equal(result.imported,2);assert.equal(batches[0].rows[0].title,'UTF-8 😺 a');
 }
 const messages=Array.from({length:2100},(_,i)=>({id:String(i),text:'text',role:'user'}));
 let saved;await streamImport(blob([{id:'many',messages}]),labels,{onBatch:b=>{saved=b;}});assert.equal(saved.rows[0].messages.length,2100);
 const mapping={a:{parent:null,message:{id:'a',content:{parts:['base']}}},b:{parent:'a',message:{id:'b',content:{parts:['chosen']}}},c:{parent:'a',message:{id:'c',content:{parts:['other']}}}};
 await streamImport(blob([{id:'branch',mapping,current_node:'b'}]),labels,{onBatch:b=>{saved=b;}});
 assert.deepEqual(saved.rows[0].messages.map(m=>m.text),['base','chosen']);
});
test('resume is deterministic, stops on failure, validates trailing JSON, fingerprints all bytes',async()=>{
 const file=blob(Array.from({length:151},(_,i)=>row('r'+i))),batches=[];
 await streamImport(file,labels,{onBatch:b=>batches.push(structuredClone(b))});assert.equal(batches.length,4);
 const resumed=[];await streamImport(file,labels,{skipBatches:2,onBatch:b=>resumed.push(structuredClone(b))});
 assert.deepEqual(resumed,batches.slice(2));
 let calls=0;await assert.rejects(streamImport(file,labels,{onBatch:()=>{calls++;throw Error('offline');}}),/offline/);assert.equal(calls,1);
 await assert.rejects(streamImport(blob(JSON.stringify([row('a')])+ ' garbage'),labels,{onBatch:()=>{}}));
 await assert.rejects(streamImport(blob('{"wrong":[]}'),labels,{onBatch:()=>{}}),/conversations array/);
 assert.notEqual(await fingerprint(blob('middle-A')),await fingerprint(blob('middle-B')));
 const abort=new AbortController();abort.abort();await assert.rejects(streamImport(file,labels,{signal:abort.signal,onBatch:()=>{}}),/paused/);
 assert.ok(batches.every(b=>new TextEncoder().encode(JSON.stringify(b.rows)).length<=BATCH_BYTES));
 const snapshots=[];for(const text of ['first version','changed version','first version'])await streamImport(blob([{id:'same-source',messages:[{id:'m',text}]}]),labels,{onBatch:b=>snapshots.push(b.rows[0])});
 assert.notEqual(snapshots[0].id,snapshots[1].id,'changed exports preserve separate source snapshots');
 assert.equal(snapshots[0].id,snapshots[2].id,'unchanged snapshots deduplicate across files');
});

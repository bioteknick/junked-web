import {JSONParser} from '@streamparser/json';
import {parseImport} from '../dist/core.js';

export const READ_BYTES=64*1024, BATCH_BYTES=512*1024, MAX_RECORD_BYTES=64*1024*1024;
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
export const hash=async value=>hex(await crypto.subtle.digest('SHA-256',typeof value==='string'?encoder.encode(value):value));
function check(signal){if(signal?.aborted)throw new DOMException('Import paused. Saved batches are retained.','AbortError');}

// Hash every byte with fixed-size chunks, without buffering the file. Version the
// construction so a future algorithm cannot accidentally reuse an old checkpoint.
export async function fingerprint(file,progress=()=>{},signal){
 let digest=new Uint8Array(32);
 for(let offset=0;offset<file.size;offset+=1024*1024){
  check(signal);const bytes=new Uint8Array(await file.slice(offset,offset+1024*1024).arrayBuffer());
  const input=new Uint8Array(32+bytes.length);input.set(digest);input.set(bytes,32);
  digest=new Uint8Array(await crypto.subtle.digest('SHA-256',input));
  progress(Math.min(offset+bytes.length,file.size));
 }
 check(signal);return 'chain-sha256-v1:'+hex(digest);
}

// Only one conversation is assembled at a time. Parser siblings are discarded.
// An explicit per-record guard bounds even malicious strings/huge mapping objects;
// this is independent of the total export size, which has no application cap.
export async function streamImport(file,labels,{onBatch,onProgress=()=>{},signal,skipBatches=0,fileHash=''}={}){
 const first=new TextDecoder().decode(await file.slice(0,4096).arrayBuffer()).replace(/^\uFEFF/,'').trimStart();
 const array=first.startsWith('[');
 if(!array&&!first.startsWith('{'))throw new Error('Expected a JSON conversation array or an object containing conversations.');
 const parser=new JSONParser({paths:array?['$.*']:['$.conversations.*'],keepStack:false,stringBufferSize:64*1024});
 let queue=[],batch=[],batchBytes=2,sequence=0,records=0,imported=0,lastRecordByte=0,read=0,foundArray=array;
 // Observing tokens validates the wrapper shape without retaining its contents.
 const originalToken=parser.tokenizer.onToken;
 parser.tokenizer.onToken=function(token){
  originalToken.call(this,token);
  if(!array&&parser.tokenParser.stack?.length===1&&token.value==='conversations')foundArray=true;
 };
 parser.onValue=({value})=>{queue.push(value);lastRecordByte=read;};
 const flush=async()=>{
  if(!batch.length)return;
  check(signal);
  if(sequence>=skipBatches)await onBatch({sequence,rows:batch,records,bytes:read,imported:imported+batch.length});
  imported+=batch.length;sequence++;batch=[];batchBytes=2;
  onProgress({bytes:read,records,imported,sequence});
 };
 for(let offset=0;offset<file.size;offset+=READ_BYTES){
  check(signal);let bytes=new Uint8Array(await file.slice(offset,offset+READ_BYTES).arrayBuffer());
  if(offset===0&&bytes[0]===239&&bytes[1]===187&&bytes[2]===191)bytes=bytes.subarray(3);
  // Small writes bound the completed-record queue even for millions of tiny rows.
  for(let i=0;i<bytes.length;i+=8192){
   check(signal);read=offset+Math.min(i+8192,bytes.length);
   if(read-lastRecordByte>MAX_RECORD_BYTES)throw new Error('One JSON record exceeds 64 MiB. Import paused before that record; saved batches remain. Split this unusually large conversation before retrying.');
   parser.write(bytes.subarray(i,i+8192));
   for(const raw of queue){
    records++;
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error(`Conversation ${records} is not an object. Saved batches remain available.`);
    const row=parseImport([raw],labels.provider,labels.account,labels.project)[0];
    if(!row)continue;
    row.sourceId=String(raw.id||raw.uuid||`${fileHash}:row:${records}`);
    // Missing source dates must be deterministic across resume/reimport.
    if(!raw.create_time&&!raw.created_at&&!raw.date)row.date='Unknown';
    // Content-addressed snapshots: a newer or older export cannot overwrite text
    // already referenced by a reviewed record. Unchanged snapshots deduplicate.
    const {id:ignoredId,...content}=row;
    row.id=await hash(JSON.stringify(content));
    const size=encoder.encode(JSON.stringify(row)).length;
    if(batch.length&&(batchBytes+size>BATCH_BYTES||batch.length>=50))await flush();
    batch.push(row);batchBytes+=size+1;
   }
   queue=[];
  }
  onProgress({bytes:read,records,imported,sequence});
 }
 if(!parser.isEnded)parser.end();
 if(!foundArray||(!records&&!array))throw new Error('No conversations array was found.');
 await flush();
 if(sequence<skipBatches)throw new Error('The file does not match the saved checkpoint.');
 return {bytes:file.size,records,imported,sequence};
}

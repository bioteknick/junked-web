import {fingerprint,hash,streamImport} from './import-engine.js';
let reply;
const request=(type,data)=>new Promise((resolve,reject)=>{reply={resolve,reject};postMessage({type,...data});});
self.onmessage=async({data})=>{
 if(data.type==='reply'){const pending=reply;reply=null;data.error?pending?.reject(new Error(data.error)):pending?.resolve(data.result);return;}
 if(data.type!=='start')return;
 try{
  const {file,labels}=data;
  const fileHash=await fingerprint(file,bytes=>postMessage({type:'progress',phase:'Checking file',bytes,total:file.size}));
  const id=await hash(JSON.stringify(['import-v1',fileHash,labels]));
  const run=await request('begin',{id,info:{name:file.name,size:file.size,fingerprint:fileHash,...labels,parser:'v1'}});
  if(run.complete){postMessage({type:'complete',...run,alreadyImported:true});return;}
  const result=await streamImport(file,labels,{fileHash,skipBatches:run.next_batch,
   onBatch:batch=>request('batch',{id,...batch}),
   onProgress:progress=>postMessage({type:'progress',phase:progress.sequence<run.next_batch?'Finding saved checkpoint':'Importing',total:file.size,...progress})});
  await request('finish',{id,...result});postMessage({type:'complete',...result});
 }catch(error){postMessage({type:'error',message:error.message});}
};

import {repository,workspaceToken,canImport,setImporting} from './workspace.js';
import {friendlyStorageError} from './workspace-store.js';
let active;
export function pauseImport(){active?.terminate();active=null;setImporting(false);}
document.addEventListener('workspace-cleared',pauseImport);
export function startImport(file,labels,{progress,complete,error}){
 pauseImport();const token=workspaceToken(),store=repository();
 const worker=new Worker(new URL('./import-worker.js',import.meta.url),{type:'module'});active=worker;setImporting(true);
 const valid=()=>active===worker&&canImport(token);
 worker.onerror=event=>{if(active!==worker)return;pauseImport();error(event.message||'Import worker stopped. Retry the same file to resume.');};
 worker.onmessage=async({data})=>{
  if(!valid()){if(active===worker)pauseImport();return;}
  if(data.type==='progress')return progress(data);
  if(data.type==='complete'){pauseImport();complete(data);return;}
  if(data.type==='error'){pauseImport();error(data.message);return;}
  try{
   let result;
   if(data.type==='begin')result=await store.beginImport(data.id,data.info);
   if(data.type==='batch')result=await store.importBatch(data.id,data);
   if(data.type==='finish')result=await store.finishImport(data.id,data.sequence);
   if(valid())worker.postMessage({type:'reply',result});
  }catch(err){if(valid())worker.postMessage({type:'reply',error:friendlyStorageError(err)});}
 };
 worker.postMessage({type:'start',file,labels});
}

const tables={conversations:'junked_conversations',jobs:'junked_cleanups',outputs:'junked_documents'};
const empty=()=>({conversations:[],jobs:[],outputs:[]});
export function friendlyStorageError(error){
 if(['25006','53100'].includes(error?.code)||/quota|disk full|read.only|payment required|402/i.test(error?.message||''))return 'Database capacity is exhausted. Import is paused at the last saved batch. Increase database capacity, then select the same file and labels to resume.';
 if(error?.code==='57014')return 'The database timed out. Saved batches are retained. Retry to resume.';
 if(error?.message?.includes('JUNKED_CONFLICT'))return 'This workspace changed in another tab or device. Download your unsaved changes, then reload the saved workspace.';
 if(error?.message?.includes('JUNKED_SESSION'))return 'Your session ended. Sign in again to continue.';
 if(['PGRST205','PGRST202','42P01','42883'].includes(error?.code))return 'Workspace storage is not ready yet. Your account is signed in, but the database setup still needs to be applied.';
 return 'Could not save or load your workspace. Check your connection and try again. Your current changes have not been confirmed as saved.';
}
// Separate rows and changed-row uploads keep edits independent of corpus size.
// A shared revision prevents silent overwrites between devices.
export class WorkspaceStore{
 constructor(client,owner){this.client=client;this.owner=owner;this.revision=0;this.baseline=empty();this.pending=null;this.ready=false;}
 async metadata(){const {data,error}=await this.client.from('junked_workspaces').select('revision').eq('owner_id',this.owner).maybeSingle();if(error)throw error;return data?.revision||0;}
 async rows(table){const rows=[];for(let offset=0;;offset+=500){const {data,error}=await this.client.from(table).select('data').eq('owner_id',this.owner).order('id').range(offset,offset+499);if(error)throw error;rows.push(...data.map(row=>row.data));if(data.length<500)return rows;}}
 async load(){
  for(let attempt=0;attempt<3;attempt++){
   const revision=await this.metadata();const entries=await Promise.all(Object.entries(tables).map(async([key,table])=>[key,key==='conversations'?[]:await this.rows(table)]));
   if(revision!==await this.metadata())continue;
   const {data:validSession,error:sessionError}=await this.client.rpc('junked_session_active');
   if(sessionError)throw sessionError;if(!validSession)throw new Error('JUNKED_SESSION');
   this.revision=revision;this.baseline=Object.fromEntries(entries);this.pending=null;this.ready=true;return structuredClone(this.baseline);
  }
  throw new Error('JUNKED_CONFLICT');
 }
 async rpc(name,args){const {data,error}=await this.client.rpc(name,args);if(error)throw error;return data;}
 page(filters,offset=0){return this.rpc('junked_conversation_page',{filters,page_offset:offset});}
 messages(id,offset=0){return this.rpc('junked_conversation_messages',{conversation_id:id,message_offset:offset});}
 facets(){return this.rpc('junked_conversation_facets');}
 beginImport(id,info){return this.rpc('junked_import_begin',{import_id:id,file_info:info});}
 importBatch(id,batch){return this.rpc('junked_import_batch',{import_id:id,batch_sequence:batch.sequence,batch_rows:batch.rows,read_bytes:batch.bytes});}
 finishImport(id,count){return this.rpc('junked_import_finish',{import_id:id,batch_count:count});}
 async save(snapshot){
  if(!this.ready)throw new Error('Workspace has not loaded.');
  if(!this.pending){
   const changes={};let count=0;
   for(const key of Object.keys(tables)){const old=new Map(this.baseline[key].map(row=>[row.id,JSON.stringify(row)]));changes[key]=snapshot[key].filter(row=>old.get(row.id)!==JSON.stringify(row));count+=changes[key].length;}
   if(!count)return;
   this.pending={snapshot:structuredClone(snapshot),args:{expected_revision:this.revision,mutation_id:crypto.randomUUID(),changes}};
  }
  // Retry with the same mutation ID if a successful response was lost.
  const {data,error}=await this.client.rpc('junked_save',this.pending.args);if(error)throw error;
  if(!Number.isSafeInteger(data)||data<=this.revision)throw new Error('Invalid save receipt.');
  this.revision=data;this.baseline=this.pending.snapshot;this.pending=null;
 }
}

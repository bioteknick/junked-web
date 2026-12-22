import {conversations,state} from './core.js';
import {WorkspaceStore,friendlyStorageError} from './workspace-store.js';
let store=null,epoch=0,saving=false,failed=false,importing=false;
const $=s=>document.querySelector(s);
export const snapshot=()=>structuredClone({conversations:[],jobs:state.jobs,outputs:state.outputs});
export const hasUnsavedChanges=()=>saving||failed||importing;
export const setImporting=value=>{importing=value;};
export const repository=()=>{if(!store)throw new Error('Sign in first.');return store;};
export const workspaceToken=()=>epoch;
export const canImport=token=>token===epoch&&!!store&&!saving&&!failed;
export function clearWorkspace(){epoch++;store=null;saving=false;failed=false;importing=false;conversations.length=0;state.jobs.length=0;state.outputs.length=0;state.selected.clear();state.jobId=null;state.importCounter=0;document.dispatchEvent(new Event('workspace-cleared'));}
function apply(data){conversations.splice(0,conversations.length,...data.conversations);state.jobs.splice(0,state.jobs.length,...data.jobs.sort((a,b)=>a.created.localeCompare(b.created)));state.outputs.splice(0,state.outputs.length,...data.outputs.sort((a,b)=>a.created.localeCompare(b.created)));state.selected.clear();state.jobId=null;}
export async function loadWorkspace(client,user){
 const generation=++epoch;const next=new WorkspaceStore(client,user.id);const data=await next.load();
 if(generation!==epoch)return false;store=next;apply(data);failed=false;showStatus('Saved');return true;
}
function showStatus(label,error=''){
 $('#save-status').textContent=label;$('#sync-error').hidden=!error;$('#sync-error-message').textContent=error;
 for(const selector of ['#main','#action-bar'])$(selector).inert=saving||failed;
 $('#retry-save').hidden=!failed;$('#reload-workspace').hidden=!failed;
}
export async function saveWorkspace(){
 if(saving)return false;if(!store)throw new Error('Sign in and load your workspace first.');
 const generation=epoch,active=store;saving=true;failed=false;showStatus('Saving…');
 try{await active.save(snapshot());if(generation!==epoch)return false;saving=false;showStatus('Saved');return true;}
 catch(error){if(generation!==epoch)return false;saving=false;failed=true;showStatus('Not saved',friendlyStorageError(error));return false;}
}
export function downloadUnsaved(){const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='junked-workspace-unsaved.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('#retry-save').onclick=()=>saveWorkspace();$('#download-unsaved').onclick=downloadUnsaved;
$('#reload-workspace').onclick=()=>{if(confirm('Discard unsaved changes in this tab and reload your saved workspace?'))location.reload();};
window.addEventListener('beforeunload',event=>{if(hasUnsavedChanges()){event.preventDefault();event.returnValue='';}});

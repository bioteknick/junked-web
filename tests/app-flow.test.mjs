import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {JSDOM} from 'jsdom';

test('SDK and UI workflow with isolated simulated Auth and storage transport',async()=>{
 const originalInterval=globalThis.setInterval;
 globalThis.setInterval=(...args)=>{const timer=originalInterval(...args);timer.unref();return timer;};
 const OriginalBroadcastChannel=globalThis.BroadcastChannel;
 globalThis.BroadcastChannel=class extends OriginalBroadcastChannel{constructor(name){super(name);this.unref();}};
 const dom=new JSDOM(await fs.readFile(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'http://127.0.0.1:5381/'});
 const window=dom.window;
 for(const name of ['window','document','location','history','localStorage','FormData','Event','CustomEvent','HTMLElement'])Object.defineProperty(globalThis,name,{value:name==='window'?window:window[name],configurable:true});
 Object.defineProperty(globalThis,'navigator',{value:window.navigator,configurable:true});
 window.scrollTo=()=>{};window.HTMLElement.prototype.scrollIntoView=()=>{};
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};window.HTMLDialogElement.prototype.close=function(){this.open=false;};
 globalThis.confirm=()=>true;
 let valid=false,revision=0,failSave=false;
 const user={id:'10000000-0000-0000-0000-000000000001',email:'qa@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{}};
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 const jwt=()=>`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:user.id,session_id:'20000000-0000-0000-0000-000000000001',exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated',role:'authenticated'})}.simulation`;
 const tables={junked_conversations:[],junked_cleanups:[],junked_documents:[]};
 const requestLog=[];
 globalThis.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url);requestLog.push(url.pathname);let body={};
  if(options.body)body=JSON.parse(options.body);
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Content-Range':'0-499/*'}});
  if(url.pathname.endsWith('/settings'))return json({external:{google:false,email:true}});
  if(url.pathname.endsWith('/token')){valid=true;return json({access_token:jwt(),refresh_token:'isolated-simulation-refresh',token_type:'bearer',expires_in:3600,user});}
  if(url.pathname.endsWith('/user'))return valid?json(user):json({message:'Session expired'},401);
  if(url.pathname.endsWith('/logout')){valid=false;return new Response(null,{status:204});}
  if(url.pathname.endsWith('/rpc/junked_session_active'))return json(valid);
  if(url.pathname.endsWith('/rpc/junked_conversation_page'))return json({rows:tables.junked_conversations.slice(body.page_offset,body.page_offset+25).map(({messages,...r})=>({...r,excerpt:messages[0]?.text,messageCount:messages.length})),count:tables.junked_conversations.length,total:tables.junked_conversations.length});
  if(url.pathname.endsWith('/rpc/junked_conversation_messages')){const row=tables.junked_conversations.find(r=>r.id===body.conversation_id);return json(row?{...row,messageCount:row.messages.length,messages:row.messages.slice(body.message_offset,body.message_offset+50)}:null);}
  if(url.pathname.endsWith('/rpc/junked_conversation_facets'))return json({sources:[{provider:'Other',account:'QA',count:tables.junked_conversations.length}],projects:['QA']});
  if(url.pathname.endsWith('/rpc/junked_save')){
   if(failSave)return json({code:'network_error',message:'Simulated failed save'},503);
   if(body.expected_revision!==revision)return json({message:'JUNKED_CONFLICT',code:'P0001'},400);
   for(const [key,table] of Object.entries({conversations:'junked_conversations',jobs:'junked_cleanups',outputs:'junked_documents'}))for(const row of body.changes[key]){const index=tables[table].findIndex(x=>x.id===row.id);if(index<0)tables[table].push(row);else tables[table][index]=row;}
   return json(++revision);
  }
  if(url.pathname.endsWith('/junked_workspaces'))return json(valid&&revision?[{revision}]:[]);
  const table=url.pathname.split('/').at(-1);
  if(tables[table])return json(valid?tables[table].map(data=>({data})):[]);
  throw new Error('Unexpected external request blocked: '+url.pathname);
 };
 const $=selector=>document.querySelector(selector);
 const until=async(check)=>{for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}throw new Error('UI condition timed out: '+document.body.textContent.slice(0,350));};
 const submit=selector=>$(selector).dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 await import('../dist/auth.js');
 await until(()=>$('#auth-form'));
 assert.equal($('#workspace-shell').hidden,true);
 assert.equal(document.querySelectorAll('[data-provider]').length,3,'requested provider choices are represented after Microsoft removal');
 assert.equal(document.querySelectorAll('[data-provider]:disabled').length,3,'unconfigured or unsupported providers cannot initiate login');
 assert.doesNotMatch($('#auth-providers').textContent,/Microsoft/);assert.match($('#auth-providers').textContent,/OpenAI/);assert.match($('#auth-providers').textContent,/Anthropic/);
 const signIn=async()=>{$('#auth-form').elements.email.value=user.email;$('#auth-form').elements.password.value='isolated-test-password';submit('#auth-form');await until(()=>!$('#workspace-shell').hidden);};
 await signIn();await until(()=>$('#main').textContent.includes('No conversations yet'));
 // Isolated imported object simulates parseImport output, with no production seed.
 const {conversations,state}=await import('../dist/core.js');const {saveWorkspace,workspaceToken,canImport}=await import('../dist/workspace.js');
 tables.junked_conversations.push({id:crypto.randomUUID(),sourceId:'qa-source',provider:'Other',account:'QA',project:'QA',title:'Disposable QA conversation',date:'2026-10-20',messages:[{id:'qa-m1',role:'user',text:'Decision: Keep provenance.'}]});
 location.hash='#history';window.dispatchEvent(new window.HashChangeEvent('hashchange'));
 await until(()=>$('[data-select]'));
 $('[data-select]').checked=true;$('[data-select]').dispatchEvent(new window.Event('change'));
 await until(()=>!$('#clean-up').disabled);$('#clean-up').click();await until(()=>$('#cleanup-form'));submit('#cleanup-form');
 await until(()=>$('[data-record-action]')&&$('#save-status').textContent==='Saved');
 assert.equal(state.jobs.length,1);assert.equal(tables.junked_cleanups.length,1);
 $('#approve-all').click();await until(()=>$('#save-status').textContent==='Saved'&&state.jobs[0].records.every(r=>r.status==='approved'));
 $('#save-output').click();submit('#save-form');await until(()=>tables.junked_documents.length===1&&$('#save-status').textContent==='Saved');
 assert.match($('#main').textContent,/Library/);
 const oldToken=workspaceToken();$('#sign-out').click();await until(()=>$('#auth-form')&&!valid);
 assert.equal(canImport(oldToken),false,'old import token is invalid after signout');
 assert.equal(conversations.length,0);assert.equal(state.jobs.length,0);assert.equal($('#main').textContent,'');
 await signIn();assert.equal(conversations.length,0,'login does not download conversation bodies');assert.equal(state.jobs.length,1);assert.equal(state.outputs.length,1);
 assert.ok(!requestLog.some(path=>path.endsWith('/junked_conversations')),'corpus table is never downloaded');
 failSave=true;state.jobs[0].records[0].text='Unconfirmed edit';assert.equal(await saveWorkspace(),false);
 assert.equal($('#save-status').textContent,'Not saved');assert.equal($('#main').inert,true);assert.equal($('#sync-error').hidden,false);
 failSave=false;$('#retry-save').click();await until(()=>$('#save-status').textContent==='Saved');
 assert.equal(tables.junked_cleanups[0].records[0].text,'Unconfirmed edit');
 $('#sign-out').click();await until(()=>$('#auth-form')&&!valid);
 assert.ok(requestLog.every(path=>path.startsWith('/auth/v1/')||path.startsWith('/rest/v1/')));
 dom.window.close();
});

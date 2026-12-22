import {createClient} from './vendor/supabase.js';
import {SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY} from './config.js';
import {loadWorkspace,clearWorkspace,hasUnsavedChanges} from './workspace.js';
import {friendlyStorageError} from './workspace-store.js';
import {mountWorkspace} from './app.js';
import {providers,providerEnabled,providerOptions} from './auth-providers.js';

const $=s=>document.querySelector(s);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const client=createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{flowType:'pkce',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'junked-auth'}});
let activeUser=null,mode='login',providerSettings=null,authGeneration=0,eventGeneration=0,signingOut=false,recovering=new URLSearchParams(location.search).has('recovery');
const redirect=()=>new URL('./',location.href).href;
function hideWorkspace(){
 $('#workspace-shell').hidden=true;$('#auth-screen').hidden=false;
 document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
 $('#main').replaceChildren();$('#action-bar').replaceChildren();$('#dialog-content').replaceChildren();$('#help-content').replaceChildren();$('#toast').textContent='';$('#account-email').textContent='';
 clearWorkspace();activeUser=null;
}
function authError(error){
 if(error?.code==='email_not_confirmed')return 'Verify your email before signing in. You can resend the confirmation below.';
 if(error?.code==='invalid_credentials')return 'Email or password is incorrect.';
 if(error?.status===429)return 'Too many attempts. Please wait before trying again.';
 if(error?.message?.toLowerCase().includes('email address')||error?.message?.toLowerCase().includes('sending'))return 'Email could not be sent. This project’s email delivery settings may need configuration.';
 return error?.message||'Could not connect. Please try again.';
}
function showAuth(next='login',notice='',isError=false){
 mode=next;$('#workspace-shell').hidden=true;$('#auth-screen').hidden=false;
 const title=({login:'Sign in',signup:'Create your account',forgot:'Reset your password',recovery:'Choose a new password'})[mode];
 const password=mode!=='forgot',email=mode!=='recovery';
 $('#auth-screen').innerHTML=`<div class="auth-card"><a class="brand auth-brand" href="#"><span class="monogram">j.</span><span>junked<span class="muted">.ai</span></span></a><h1>${title}</h1>${['login','signup'].includes(mode)?'<div id="auth-providers"></div>':''}<form id="auth-form">${email?'<label class="field">Email<input name="email" type="email" autocomplete="email" required></label>':''}${password?`<label class="field">Password<input name="password" type="password" autocomplete="${mode==='login'?'current-password':'new-password'}" minlength="${mode==='login'?1:12}" ${mode!=='login'?'aria-describedby="password-hint"':''} required></label>${mode!=='login'?'<p id="password-hint" class="auth-hint">At least 12 characters.</p>':''}`:''}<p id="auth-message" class="${isError?'error':'auth-message'}" role="status">${esc(notice)}</p><button class="primary auth-submit" type="submit">${({login:'Sign in',signup:'Create account',forgot:'Send reset link',recovery:'Save password'})[mode]}</button></form><div class="auth-links">${mode==='login'?'<button class="ghost" data-mode="forgot">Forgot password?</button><button class="ghost" data-mode="signup">Create account</button>':'<button class="ghost" data-mode="login">Back to sign in</button>'}</div>${mode==='login'?'<details class="auth-details"><summary>Need a new verification email?</summary><button id="resend-confirmation">Resend confirmation</button></details>':''}</div>`;
 $('#auth-form').onsubmit=submitAuth;
 document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>{if(recovering&&button.dataset.mode==='login'){recovering=false;void signOut();}else showAuth(button.dataset.mode);});
 renderProviders();
 if($('#resend-confirmation'))$('#resend-confirmation').onclick=async()=>{const form=$('#auth-form');if(!form.elements.email.reportValidity())return;const button=$('#resend-confirmation');button.disabled=true;const {error}=await client.auth.resend({type:'signup',email:form.elements.email.value.trim(),options:{emailRedirectTo:redirect()}});message(error?authError(error):'If confirmation is needed, check your email.',!!error);button.disabled=false;};
}
function renderProviders(){
 const region=$('#auth-providers');if(!region)return;
 region.innerHTML=`<div class="auth-provider-list">${providers.map((provider,index)=>{const enabled=providerEnabled(provider,providerSettings);return `<button class="auth-provider" data-provider="${index}" ${enabled?'':'disabled'}><span>${enabled?'Continue with ':''}${esc(enabled?(provider.signInName||provider.name):provider.name)}</span>${enabled?'':`<span class="provider-status">${provider.status}</span>`}</button>`;}).join('')}</div><details class="auth-provider-details"><summary>Sign-in availability</summary><p>Options marked Setup pending need app configuration. OpenAI requires approved sign-in access. Anthropic sign-in is not available through a supported integration yet.</p><p>Signing in does not connect or import your AI conversations.</p></details><div class="auth-divider">or use email</div>`;
 region.querySelectorAll('[data-provider]').forEach(button=>button.onclick=async()=>{
  const provider=providers[Number(button.dataset.provider)];if(!providerEnabled(provider,providerSettings))return;
  button.disabled=true;
  try{const {error}=await client.auth.signInWithOAuth(providerOptions(provider,redirect()));if(error)throw error;}
  catch(error){message(authError(error));button.disabled=false;}
 });
}
function message(text,error=true){const node=$('#auth-message');if(!node)return;node.className=error?'error':'auth-message';node.textContent=text;}
async function submitAuth(event){
 event.preventDefault();const form=event.currentTarget,data=new FormData(form),email=String(data.get('email')||'').trim(),password=String(data.get('password')||'');const submit=form.querySelector('[type=submit]');submit.disabled=true;message('',false);
 try{
  if(mode==='signup'){const {error}=await client.auth.signUp({email,password,options:{emailRedirectTo:redirect()}});if(error)throw error;form.reset();message('Check your email to verify your account, then sign in.',false);}
  else if(mode==='forgot'){const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:redirect()+'?recovery=1'});if(error)throw error;message('If an account exists for this email, a reset link has been sent.',false);}
  else if(mode==='recovery'){const {error}=await client.auth.updateUser({password});if(error)throw error;recovering=false;history.replaceState(null,'',redirect());if(await signOut())showAuth('login','Password updated. Sign in with your new password.');}
  else{const {error}=await client.auth.signInWithPassword({email,password});if(error)throw error;}
 }catch(error){message(authError(error));}finally{submit.disabled=false;}
}
function loading(text='Opening your workspace…'){hideWorkspace();$('#auth-screen').innerHTML=`<div class="auth-card"><span class="monogram">j.</span><h1>Junked.ai</h1><p>${esc(text)}</p></div>`;}
async function enterWorkspace(session){
 if(!session){authGeneration++;hideWorkspace();recovering=false;showAuth();return;}
 if(activeUser===session.user.id&&!recovering)return;
 const generation=++authGeneration;
 if(recovering){hideWorkspace();showAuth('recovery');return;}
 loading();
 try{
  const {data,error}=await client.auth.getUser();if(error||!data.user)throw error||new Error('Sign in again.');
  if(generation!==authGeneration)return;
  if(!await loadWorkspace(client,data.user)||generation!==authGeneration)return;
  activeUser=data.user.id;$('#account-email').textContent=data.user.email||'Signed in';
  $('#auth-screen').hidden=true;$('#workspace-shell').hidden=false;mountWorkspace();
  if(location.search)history.replaceState(null,'',redirect()+(location.hash||'#history'));
 }catch(error){
  if(generation!==authGeneration)return;
  hideWorkspace();$('#auth-screen').innerHTML=`<div class="auth-card"><span class="monogram">j.</span><h1>Workspace unavailable</h1><p role="alert">${esc(friendlyStorageError(error))}</p><button class="primary" id="retry-load">Try again</button><button id="exit-account" class="ghost">Sign out</button></div>`;
  $('#retry-load').onclick=()=>enterWorkspace(session);$('#exit-account').onclick=signOut;
 }
}
async function signOut(){
 if(hasUnsavedChanges()&&!confirm('Some changes are not saved. Sign out and discard those unsaved changes?'))return;
 authGeneration++;eventGeneration++;signingOut=true;hideWorkspace();loading('Signing out…');
 const {error}=await client.auth.signOut({scope:'local'});
 signingOut=false;
 if(error){showAuth('login','Sign-out could not be confirmed. Check your connection and try again.',true);const retry=document.createElement('button');retry.textContent='Retry sign out';retry.onclick=signOut;$('.auth-card').append(retry);return false;}
 recovering=false;history.replaceState(null,'',redirect());showAuth();return true;
}
// Auth callbacks are synchronous; network work runs outside the client's auth lock.
client.auth.onAuthStateChange((event,session)=>{
 if(!['INITIAL_SESSION','SIGNED_IN','SIGNED_OUT','PASSWORD_RECOVERY'].includes(event))return;
 const generation=++eventGeneration;
 if(event==='PASSWORD_RECOVERY')recovering=true;
 if(event==='SIGNED_OUT'){authGeneration++;hideWorkspace();recovering=false;showAuth();return;}
 if(signingOut)return;
 if(['INITIAL_SESSION','SIGNED_IN','PASSWORD_RECOVERY'].includes(event))setTimeout(()=>{if(generation===eventGeneration)void enterWorkspace(session);},0);
});
const {error:initializationError}=await client.auth.initialize();
if(initializationError){eventGeneration++;authGeneration++;hideWorkspace();showAuth('login','This sign-in link is invalid, expired, or was opened in a different browser. Request a new link and open it in the same browser.',true);}
const toggle=$('#account-toggle'),panel=$('#account-panel');
function closeAccount(){panel.hidden=true;toggle.setAttribute('aria-expanded','false');}
toggle.onclick=()=>{panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));};
document.addEventListener('click',event=>{if(!event.target.closest('.account-control'))closeAccount();});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeAccount();});
$('#sign-out').onclick=()=>{closeAccount();void signOut();};$('#account-help').addEventListener('click',closeAccount);
window.addEventListener('pagehide',()=>{document.documentElement.style.visibility='hidden';});
window.addEventListener('pageshow',event=>{if(event.persisted){location.reload();return;}document.documentElement.style.visibility='';});
try{const response=await fetch(`${SUPABASE_URL}/auth/v1/settings`,{headers:{apikey:SUPABASE_PUBLISHABLE_KEY}});if(response.ok){providerSettings=await response.json();renderProviders();}}catch{/* Email entry still works when settings discovery fails. */}

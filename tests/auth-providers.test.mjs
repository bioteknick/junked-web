import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '../dist/vendor/supabase.js';
import {providers,providerEnabled,providerOptions} from '../dist/auth-providers.js';

test('provider availability and real SDK authorize URLs preserve identity scopes and PKCE',async()=>{
 const settings={external:{google:true}};
 const [google,openai,anthropic]=providers;
 assert.equal(providerEnabled(google,settings),true);
 assert.equal(providerEnabled(google,null),false);
 assert.equal(providerEnabled(openai,settings),false,'OpenAI is not released merely because built-in providers are enabled');
 assert.equal(providerEnabled(openai,settings,true),true,'custom providers need an explicit flag, not an absent public discovery key');
 assert.equal(providerEnabled(anthropic,settings,true),false);
 const client=createClient('https://example.supabase.co','public-test-key',{auth:{flowType:'pkce',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 for(const provider of [google,openai]){
  const input=providerOptions(provider,'https://example.test/');input.options.skipBrowserRedirect=true;
  const {data,error}=await client.auth.signInWithOAuth(input);assert.equal(error,null);
  const url=new URL(data.url);
  assert.equal(url.searchParams.get('provider'),provider.id);
  assert.equal(url.searchParams.get('redirect_to'),'https://example.test/');
  assert.equal(url.searchParams.get('code_challenge_method'),'s256');
  assert.ok(url.searchParams.get('code_challenge'));
  assert.equal(url.searchParams.get('scopes'),provider.scopes??null);
 }
});

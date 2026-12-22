import {OPENAI_SIGNIN_ENABLED} from './config.js';
// Login identity is separate from importing or connecting conversation sources.
export const providers=[
 {id:'google',name:'Google',status:'Setup pending'},
 {id:'custom:openai',name:'OpenAI / ChatGPT',signInName:'ChatGPT',status:'Access required',scopes:'openid profile email'},
 {id:null,name:'Anthropic / Claude',status:'Unavailable'}
];

export function providerEnabled(provider,settings,openaiEnabled=OPENAI_SIGNIN_ENABLED){
 // Supabase's public settings expose built-in providers only. A custom provider
 // requires an explicit release flag after its registered integration is tested.
 if(provider.id==='custom:openai')return openaiEnabled===true;
 return !!provider.id&&settings?.external?.[provider.id]===true;
}

export function providerOptions(provider,redirectTo){
 if(!provider.id)throw new Error('This provider does not have a supported login integration.');
 return {provider:provider.id,options:{redirectTo,...(provider.scopes?{scopes:provider.scopes}:{})}};
}

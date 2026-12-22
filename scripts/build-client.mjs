import {writeFile} from 'node:fs/promises'
const {JUNKED_SUPABASE_URL:url,JUNKED_SUPABASE_PUBLISHABLE_KEY:key}=process.env
if (Boolean(url)!==Boolean(key)) throw Error('Provide both Supabase browser settings together.')
if (url){
 const parsed=new URL(url)
 if(!['https:','http:'].includes(parsed.protocol)|| (parsed.protocol!=='https:'&&!['127.0.0.1','localhost'].includes(parsed.hostname))||parsed.origin!==url||parsed.username||parsed.password)throw Error('Use the origin of your Supabase project without a trailing slash.')
 if(!/^sb_publishable_[a-z0-9_-]+$/i.test(key))throw Error('Use a Supabase publishable key only.')
} else console.warn('Using test configuration. Supply your own Supabase browser settings to enable accounts.')
const settings=[
 "export const SUPABASE_URL="+JSON.stringify(url||'https://example.invalid')+";",
 "export const SUPABASE_PUBLISHABLE_KEY="+JSON.stringify(key||'public-test-key')+";",
 'export const OPENAI_SIGNIN_ENABLED=false;'
]
await writeFile('dist/config.js',settings.join('\n')+'\n')
import { build } from 'esbuild';
await build({stdin:{contents:'export {createClient} from "@supabase/supabase-js";',resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/vendor/supabase.js',minify:true,legalComments:'linked'});
await build({entryPoints:['src/import-worker.js'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/import-worker.js',minify:true,legalComments:'linked'});

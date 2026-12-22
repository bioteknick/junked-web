import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
for(const file of await readdir('dist'))if(file.endsWith('.js')){
 const result=spawnSync(process.execPath,['--check',`dist/${file}`],{stdio:'inherit'});
 if(result.status)process.exit(result.status);
}

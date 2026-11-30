import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let checked=0;
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(/\.(?:cjs|mjs|js)$/.test(e.name)){const r=spawnSync(process.execPath,['--check',p],{stdio:'pipe',encoding:'utf8'});if(r.status!==0)throw new Error(r.stderr||r.error?.message||p);checked++;}}}
for(const name of ['src','scripts','test'])walk(path.join(root,name));
for(const name of ['launch-linux.sh','install-user.sh','uninstall-user.sh']){const r=spawnSync('bash',['-n',path.join(root,'scripts',name)],{encoding:'utf8'});if(r.status!==0)throw new Error(r.stderr);}
console.log(`Syntax verified: ${checked} JavaScript files and 3 shell scripts.`);

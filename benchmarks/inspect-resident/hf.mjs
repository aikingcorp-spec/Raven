import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import readline from 'node:readline';import {performance} from 'node:perf_hooks';
const dist=process.argv[2], file=fs.readdirSync(dist).find(n=>/^cuts-[A-Z0-9]+\.js$/.test(n));const cmd=(await import(pathToFileURL(path.join(dist,file)))).default;
const out=process.stdout.write.bind(process.stdout);
for await (let line of readline.createInterface({input:process.stdin})) {let result;let t=performance.now();const log=console.log;console.log=x=>{result=JSON.parse(x);};try{await cmd.run({args:{video:line,json:true}});out(JSON.stringify({secs:(performance.now()-t)/1000,cuts:result.cuts.map(e=>e.frame)})+'\n');}catch(e){out(JSON.stringify({error:String(e)})+'\n');}finally{console.log=log;}}

import {preview} from 'vite';
import {spawn} from 'node:child_process';
const run=(file,url)=>new Promise((resolve,reject)=>{const p=spawn(process.execPath,[file,url],{stdio:'inherit',env:process.env});p.on('error',reject);p.on('exit',code=>code===0?resolve():reject(Error(`${file} failed (${code})`)));});
const target=process.argv[2];const current=target?null:await preview({preview:{host:'127.0.0.1',port:4337,strictPort:true}});
try{await run('scripts/verify-practical-browser.js',target||current.resolvedUrls.local[0]);}
finally{if(current)await new Promise(r=>current.httpServer.close(r));}

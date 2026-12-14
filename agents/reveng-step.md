---
name: reveng-step
description: Runs one package script as a model-free step and returns its stdout.
runner: {"type":"external-cli","command":"node","args":["-e","const fs=require('fs'),cp=require('child_process'),path=require('path');let q;for(const line of fs.readFileSync(0,'utf8').split(String.fromCharCode(10))){const text=line.trim();if(text[0]!=='{')continue;try{const o=JSON.parse(text);if(o&&typeof o==='object'&&'request' in o&&typeof o.script==='string'&&path.isAbsolute(o.script)){q=o;break}}catch(e){}}const fail=m=>{let s;while(Buffer.byteLength(s=JSON.stringify({error:m}))>61440)m=m.slice(Buffer.byteLength(s)-61440);process.stdout.write(s)};if(!q)fail('no request line');else{const r=cp.spawnSync(process.execPath,[q.script],{input:JSON.stringify(q.request),encoding:'utf8',maxBuffer:64*1024*1024});const out=r.stdout||'';if(Buffer.byteLength(out)>61440||(r.error&&r.error.code==='ENOBUFS'))fail('result over 60 KiB');else if(r.status!==0||!out.trim())fail((r.stderr||'').trim()?r.stderr:r.error?r.error.message:r.signal?'script stopped by signal '+r.signal:r.status!==0?'script exited with status '+r.status:'script printed nothing');else process.stdout.write(out)}"],"promptDelivery":"stdin"}
inheritProjectContext: false
inheritGlobalContext: false
inheritSkills: false
systemPromptMode: replace
async: true
---

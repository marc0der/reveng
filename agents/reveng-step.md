---
name: reveng-step
description: Runs one package script as a model-free step and returns its stdout.
runner: {"type":"external-cli","command":"node","args":["-e","const fs=require('fs'),cp=require('child_process'),path=require('path');let q;for(const line of fs.readFileSync(0,'utf8').split(String.fromCharCode(10))){const text=line.trim();if(text[0]!=='{')continue;try{const o=JSON.parse(text);if(o&&typeof o==='object'&&'request' in o&&typeof o.script==='string'&&path.isAbsolute(o.script)){q=o;break}}catch(e){}}const r=cp.spawnSync(process.execPath,[q.script],{input:JSON.stringify(q.request),encoding:'utf8',maxBuffer:64*1024*1024});process.stdout.write(r.stdout)"],"promptDelivery":"stdin"}
inheritProjectContext: false
inheritGlobalContext: false
inheritSkills: false
systemPromptMode: replace
async: true
---

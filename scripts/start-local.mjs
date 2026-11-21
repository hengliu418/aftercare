import { existsSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { startServer } from '../server.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const model=join(root,'.cache','qwen.gguf');
const localBase='http://127.0.0.1:18347';
let inference;
let app;

async function models() {
  try {
    const res=await fetch(localBase+'/v1/models',{signal:AbortSignal.timeout(1200)});
    return (await res.json()).data?.some(x=>x.id==='aftercare-qwen');
  } catch { return false; }
}

async function setupLocalModel() {
  if(process.env.AGENT_MODE==='rules' || (process.env.LLM_BASE_URL && process.env.LLM_MODEL))return;
  if (!(await models())) {
    const cpu=join(root,'.cache','llama','llama-server.exe');
    const gpu=join(root,'.cache','vulkan','llama-server.exe');
    let executable=cpu, deviceArgs=[];
    if(existsSync(gpu)){
      try {
        const gpus=execFileSync(gpu,['--list-devices'],{encoding:'utf8',windowsHide:true,timeout:12000});
        const discrete=gpus.match(/(Vulkan\d+):[^\n]*(?:NVIDIA|Radeon RX)/i);
        if(discrete){executable=gpu;deviceArgs=['--device',discrete[1],'-ngl','99'];}
      } catch { /* Use the CPU distribution when device detection is unavailable. */ }
    }
    if(!existsSync(executable)||!existsSync(model))return;
    inference=spawn(executable,['-m',model,'--host','127.0.0.1','--port','18347','--alias','aftercare-qwen',
      '-c','8192','-t','4','-np','1','--jinja',...deviceArgs],{windowsHide:true,stdio:'ignore'});
    let failed=false;
    inference.on('error',()=>{failed=true;});
    for(let i=0;i<60;i++){
      if(await models())break;
      if(failed||inference.exitCode!==null)break;
      await delay(750);
    }
    if(!(await models())){console.warn('本地模型未就绪，采用规则演示。');inference.kill();return;}
  }
  process.env.LLM_BASE_URL=localBase+'/v1';
  process.env.LLM_MODEL='aftercare-qwen';
  process.env.LLM_TIMEOUT_MS||='90000';
}

let stopping=false;
async function stop(){
  if(stopping)return;
  stopping=true;
  inference?.kill();
  await app?.close();
}
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
try {
  await setupLocalModel();
  app=await startServer();
  console.log('工作台已启动 '+app.url+'；按 Ctrl+C 结束本次服务。');
} catch(err) {
  await stop();
  console.error(err.code==='EADDRINUSE'?'端口已被使用，请检查已有实例。':err.message);
  process.exitCode=1;
}

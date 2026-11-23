import { startServer } from '../server.mjs';
import {setupLocalModel, stopLocalModel} from './local-model.mjs';

let app;
let stopping=false;
async function stop(){
  if(stopping)return;
  stopping=true;
  stopLocalModel();
  await app?.close();
}
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
try {
  await setupLocalModel();
  if (!stopping) {
    app=await startServer();
    if(stopping) await app.close();
    else console.log('工作台已启动 '+app.url+'；按 Ctrl+C 结束本次服务。');
  }
} catch(err) {
  await stop();
  console.error(err.code==='EADDRINUSE'?'端口已被使用，请检查已有实例。':err.message);
  process.exitCode=1;
}

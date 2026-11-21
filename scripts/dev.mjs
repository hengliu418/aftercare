import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { setupLocalModel, stopLocalModel } from './local-model.mjs';

// Vite can reload its config and the imported API. Keep inference outside that lifecycle.
let dev;
let stopping = false;
async function stop() {
  stopping = true;
  try { await dev?.close(); } finally { stopLocalModel(); }
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await setupLocalModel();
  if (!stopping) {
    dev = await createServer({configFile:fileURLToPath(new URL('./vite.config.mjs',import.meta.url))});
    if (stopping) await stop();
    else {
      await dev.listen();
      dev.printUrls();
      console.log('开发模式已启动。保存 CSS 可保留当前输入；按 Ctrl+C 退出。');
    }
  }
} catch (error) {
  await stop();
  console.error(error.message);
  process.exitCode = 1;
}

import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const dataDir = fileURLToPath(new URL('../data/dev/', import.meta.url));

// Vite watches its config's module dependencies, including the actual API and agent.
export default defineConfig(() => {
  let app;
  const active = new Set();
  return {
    root: publicDir,
    publicDir: false,
    cacheDir: fileURLToPath(new URL('../.cache/vite/', import.meta.url)),
    appType: 'mpa',
    server: {host:'127.0.0.1', port:Number(process.env.DEV_PORT ?? 5173), strictPort:true,
      fs:{allow:[publicDir]}},
    plugins: [{
      name: 'aftercare-local-api',
      async configureServer(server) {
        const database=process.env.MYSQL_DEV_DATABASE || 'aftercare_dev';
        if(database.toLowerCase()===(process.env.MYSQL_DATABASE || 'aftercare_demo').toLowerCase()) {
          throw Error('开发库 MYSQL_DEV_DATABASE 与演示库 MYSQL_DATABASE 须使用不同的库名。');
        }
        app = await createApp({dataDir,database,demo:true,secureCookie:false,cookieName:'aftercare_dev_sid'});
        server.middlewares.use((req,res,next) => {
          if (!req.url?.startsWith('/api/')) return next();
          const request = app.handle(req,res);
          active.add(request);
          request.finally(() => active.delete(request)).catch(next);
        });
      },
      async buildEnd() {
        await Promise.allSettled(active);
        await app?.close();
      },
    }],
  };
});

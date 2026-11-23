import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { ApiError, check, createTicket, getTicket, changeTicket, seedSamples } from './workflow.mjs';

const publicDir=fileURLToPath(new URL('./public/',import.meta.url));
const defaultData=fileURLToPath(new URL('./data/',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.woff2':'font/woff2'};
const json=(res,code,body)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));};

async function readJSON(req) {
  check((req.headers['content-type']||'').split(';')[0].toLowerCase()==='application/json',415,'请求需要使用 JSON。');
  const max=9*1024*1024;
  check(!req.headers['content-length'] || Number(req.headers['content-length'])<=max,413,'提交内容过大。');
  let size=0;
  const parts=[];
  for await(const part of req) {
    size+=part.length; check(size<=max,413,'提交内容过大。'); parts.push(part);
  }
  let result;
  try {result=JSON.parse(Buffer.concat(parts).toString('utf8'));} catch {throw new ApiError(400,'请求内容不是有效的 JSON。');}
  check(result && typeof result==='object' && !Array.isArray(result),400,'请求需要为一个 JSON 对象。');
  return result;
}

export async function createApp(options={}) {
  const deployed=process.env.NODE_ENV==='production';
  const demo=!deployed && (options.demo??process.env.DEMO_MODE!=='0');
  const secure=options.secureCookie??(process.env.COOKIE_SECURE==='1' || deployed);
  const cookiePrefix=(options.cookieName??'aftercare_sid')+'=';
  const cookieFor=(value,secure,maxAge=43200)=>cookiePrefix+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+maxAge+(secure?'; Secure':'');
  const sessionToken=req=>(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookiePrefix))?.slice(cookiePrefix.length)||'';
  const config=options.database ? {...process.env,MYSQL_DATABASE:options.database} : process.env;
  const store=await openStore(options.dataDir||process.env.DATA_DIR||defaultData,demo,config);
  try{if(demo) await seedSamples(store);}catch(err){await store.close();throw err;}
  const loginAttempts=new Map();
  const maxRateLimitEntries=4096;
  const locks=new Set();
  async function locked(key,fn) {
    check(!locks.has(key),409,'正在处理这笔工单，请稍后刷新。');
    locks.add(key);
    try {return await fn();} finally {locks.delete(key);}
  }
  async function handle(req,res){
    try {
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      let path;
      try{path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{throw new ApiError(400,'请求地址无效。');}
      const method=req.method;
      if(!path.startsWith('/api/')) {
        check(['GET','HEAD'].includes(method),405,'请求方式无效。');
        const name=path==='/'?'index.html':path.slice(1);
        check(!name.includes('\\') && !name.includes('\0') && !name.includes(':'),404,'未找到文件。');
        const file=resolve(publicDir,name);
        const type=mime[extname(file)];
        check(file.startsWith(resolve(publicDir)+sep) && type,404,'未找到文件。');
        let bytes;
        try {bytes=await readFile(file);}catch{throw new ApiError(404,'未找到文件。');}
        res.writeHead(200,{'content-type':type,'cache-control':'no-cache'});res.end(method==='HEAD'?undefined:bytes);return;
      }
      if(method==='POST' && req.headers.origin) {
        let originHost;
        try{originHost=new URL(req.headers.origin).host;}catch{}
        check(originHost===req.headers.host,403,'来源与站点不一致。');
      }
      if(path==='/api/config' && method==='GET'){json(res,200,{demo});return;}
      if(path==='/api/health' && method==='GET'){json(res,200,{status:'ok'});return;}
      if(path==='/api/login' && method==='POST') {
        const body=await readJSON(req);
        check(typeof body.username==='string' && body.username.length<=100 && typeof body.password==='string' && body.password.length<=256,400,'账号或口令格式无效。');
        const peer=req.socket.remoteAddress||'local';
        const account=(await store.user(body.username))?.id??'<unknown>';
        // Unknown account names share a bucket; user-supplied forwarding headers do not select it.
        const bucket=peer+'|'+account;
        const current=Date.now();
        let attempts=loginAttempts.get(bucket);
        if(attempts && attempts.until<=current){
          loginAttempts.delete(bucket);
          attempts=undefined;
        }
        check(!attempts || attempts.count<25,429,'尝试过于频繁，请稍后再试。');
        if(!attempts){
          if(loginAttempts.size>=maxRateLimitEntries) loginAttempts.delete(loginAttempts.keys().next().value);
          attempts={count:0,until:current+60000};
          loginAttempts.set(bucket,attempts);
        }
        attempts.count++;
        const user=await store.verify(body.username,body.password);
        check(user,401,'账号或密码不正确。');
        loginAttempts.delete(bucket);
        await store.logout(sessionToken(req));
        res.setHeader('Set-Cookie',cookieFor(await store.session(user.id),secure));
        json(res,200,{user});return;
      }
      const token=sessionToken(req),user=await store.who(token);
      check(user,401,'请登录后继续。');
      if(path==='/api/me' && method==='GET'){json(res,200,{user});return;}
      if(path==='/api/logout' && method==='POST'){await readJSON(req);await store.logout(token);res.setHeader('Set-Cookie',cookieFor('',secure,0));json(res,200,{ok:true});return;}
      if(path==='/api/orders' && method==='GET'){json(res,200,{orders:await store.orders(user)});return;}
      if(path==='/api/orders/demo' && method==='POST'){
        check(demo && user.role==='customer',403,'此账号无法创建演示订单。');
        await readJSON(req);
        const id='O-'+randomUUID().slice(0,12);
        check(await store.addOrder(id,user.id,'烟台红富士苹果',10,6800,new Date().toISOString()),409,'订单编号冲突，请重试。');
        json(res,201,{order:await store.order(id)});return;
      }
      if(path==='/api/tickets'){
        if(method==='GET'){json(res,200,{tickets:await store.list(user)});return;}
        if(method==='POST'){
          const body=await readJSON(req);
          const ticket=await locked('create:'+user.id+':'+String(body.orderId),()=>createTicket(store,user,body));
          json(res,201,{ticket});return;
        }
      }
      const target=path.match(/^\/api\/tickets\/([A-Za-z0-9-]+)(?:\/(supplement|decision|confirm))?$/);
      if(target){
        if(!target[2] && method==='GET'){json(res,200,{ticket:await getTicket(store,user,target[1])});return;}
        if(target[2] && method==='POST'){
          const body=await readJSON(req);
          const ticket=await locked('ticket:'+target[1],()=>changeTicket(store,user,target[1],target[2],body));
          json(res,200,{ticket});return;
        }
      }
      const evidence=path.match(/^\/api\/evidence\/([A-Za-z0-9-]+)$/);
      if(evidence && method==='GET'){
        const photo=await store.photo(evidence[1]);
        check(photo && (user.role==='merchant' || user.id===photo.userId),404,'未找到凭证。');
        res.writeHead(200,{'content-type':photo.mime,'cache-control':'private, no-store'});res.end(Buffer.from(photo.bytes));return;
      }
      throw new ApiError(404,'未找到该接口。');
    }catch(err){
      if(!(err instanceof ApiError)) console.error('请求处理失败',err.message);
      if(!res.headersSent) json(res,err instanceof ApiError?err.status:500,{error:err instanceof ApiError?err.message:'服务暂时不可用，请稍后重试。'});
      else res.end();
    }
  }
  return {handle,close:store.close};
}

export async function startServer(options={}) {
  const app=await createApp(options);
  const server=http.createServer(app.handle);
  const port=options.port??Number(process.env.PORT||3210);
  const host=options.host??(process.env.HOST||'127.0.0.1');
  try {await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,host,ok);});}
  catch(err){await app.close();throw err;}
  return {url:'http://'+(host.includes(':')?'['+host+']':host)+':'+server.address().port,
    close:async()=>{
      try { await new Promise((ok,fail)=>server.close(err=>err?fail(err):ok())); }
      finally { await app.close(); }
    }};
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const app=await startServer();
  console.log('售后工单平台已启动 '+app.url);
  const stop=()=>app.close().then(()=>process.exit(0));
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}


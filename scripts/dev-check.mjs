// Exercise edits on a private checkout so the developer's open files stay untouched.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { temporaryDatabase } from '../test-database.mjs';

const root=join(import.meta.dirname,'..');
const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
assert.ok(pkg.scripts.dev, '项目需要提供 npm run dev');
const cache=join(root,'.cache');
await mkdir(cache,{recursive:true});
const dir=await mkdtemp(join(cache,'dev-check-'));
let child, browser, exited, temporary;
try {
  temporary=await temporaryDatabase();
  for(const path of ['package.json','public','scripts','server.mjs','agent.mjs','workflow.mjs','store.mjs','mysql.mjs','fixtures','vision','knowledge'])
    await cp(join(root,path),join(dir,path),{recursive:true});
  const env={...process.env,MYSQL_DEV_DATABASE:temporary.database,AGENT_MODE:'rules',NODE_ENV:'development',DEV_PORT:'0',DEMO_MODE:'1'};
  child=fork(join(dir,'scripts/dev.mjs'),[],{cwd:dir,env,execArgv:[],silent:true});
  exited=once(child,'exit');
  let log='';
  for(const stream of [child.stdout,child.stderr])stream.on('data',s=>{log+=s.toString()});
  async function waitFor(check){
    const end=Date.now()+25000;
    while(Date.now()<end && child.exitCode===null){
      const result=await check(); if(result)return result;
      await delay(150);
    }
    throw Error('开发模式验收超时或进程退出\n'+log.slice(-3500));
  }
  const url=await waitFor(()=>log.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]);
  const executablePath=[process.env.BROWSER_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage();
  await page.goto(url);
  await page.getByRole('button',{name:'顾客体验'}).click();
  await page.locator('[data-create]').first().click();
  const draft=page.locator('[name=description]');
  await draft.fill('这是一份未提交的申请');
  await appendFile(join(dir,'public/style.css'),'\n:root { --dev-check: updated; }\n');
  await page.waitForFunction(()=>getComputedStyle(document.documentElement).getPropertyValue('--dev-check').trim()==='updated');
  assert.equal(await draft.inputValue(),'这是一份未提交的申请');
  await appendFile(join(dir,'public/app.js'),'\ndocument.documentElement.dataset.devCheck="changed";\n');
  await page.waitForFunction(()=>document.documentElement.dataset.devCheck==='changed');
  await page.getByRole('heading',{name:'我的工单'}).waitFor();
  const html=join(dir,'public/index.html');
  await writeFile(html,(await readFile(html,'utf8')).replace('<title>','<title>开发验证：'));
  await page.waitForFunction(()=>document.title.startsWith('开发验证：'));
  const backend=join(dir,'server.mjs');
  const source=await readFile(backend,'utf8');
  assert.ok(source.includes("{status:'ok'}"));
  await writeFile(backend,source.replace("{status:'ok'}","{status:'updated'}"));
  await waitFor(async()=>{try{return (await (await fetch(url+'/api/health')).json()).status==='updated'}catch{return false}});
  await page.reload();
  await page.getByRole('heading',{name:'我的工单'}).waitFor();
  assert.equal(new URL(page.url()).origin,url);
  const agent=join(dir,'agent.mjs');
  const agentCode=await readFile(agent,'utf8');
  assert.ok(agentCode.includes('请填写本次实际破损的商品数量。'));
  await writeFile(agent,agentCode.replace('请填写本次实际破损的商品数量。','请报告破损件数（开发验证）。')+
    "\nconsole.log('dev-check:agent-loaded');\n");
  await waitFor(()=>log.includes('dev-check:agent-loaded'));
  await waitFor(async()=>{try{return (await fetch(url+'/api/health')).ok}catch{return false}});
  const response=await page.request.post(url+'/api/tickets',{data:{orderId:'O-1001',description:'收到的苹果有碰伤。'}});
  assert.equal(response.status(),201);
  assert.match((await response.json()).ticket.analysis.question,/请报告破损件数（开发验证）/);
  assert.equal((await page.context().cookies()).find(c=>c.name==='aftercare_dev_sid')?.httpOnly,true);
  console.log('PASS · CSS 原地更新并保留草稿；JS、HTML 自动刷新；API 和智能体编辑自动生效，登录和开发地址保持有效。');
} finally {
  await browser?.close();
  if(child && child.exitCode===null && child.signalCode===null){child.kill();await exited;}
  await temporary?.close();
  await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:250});
}

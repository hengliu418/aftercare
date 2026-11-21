import { chromium } from 'playwright-core';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { startServer } from '../server.mjs';

// External inference is strictly opt-in. All runs use an isolated database.
const live=process.argv.includes('--live');
if(live && !(process.env.LLM_BASE_URL && process.env.LLM_MODEL))throw Error('真实模式需要模型地址和名称');
process.env.AGENT_MODE=live?'llm':'rules';
const app = await startServer({dataDir:await mkdtemp(join(tmpdir(),'aftercare-browser-')),demo:true,port:0,secureCookie:false});
const root=fileURLToPath(new URL('../',import.meta.url));
const knownBrowser=[process.env.BROWSER_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>p && existsSync(p));
let browser;
const jsErrors=[];
const shots = process.argv.includes('--screenshots');
const pictureFolder = join(root,'docs','screenshots');
try {
  browser=await chromium.launch({headless:true,...(knownBrowser?{executablePath:knownBrowser}:{})});
  const buyer=await browser.newPage({viewport:{width:390,height:844},locale:'zh-CN'});
  const shop=await browser.newPage({viewport:{width:1440,height:960},locale:'zh-CN'});
  if(live){buyer.setDefaultTimeout(130000);shop.setDefaultTimeout(130000);}
  for(const page of [buyer,shop])page.on('pageerror',e=>jsErrors.push(e.message));
  if(shots)await mkdir(pictureFolder,{recursive:true});
  await buyer.goto(app.url);
  await buyer.getByRole('button',{name:'顾客体验'}).click();
  await buyer.locator('[data-create]').first().click();
  let form=buyer.locator('#create-form');
  await form.locator('[name=orderId]').selectOption('O-1001');
  await form.locator('[name=description]').fill('收到苹果后发现碰伤，希望退还破损部分的款项。');
  await form.getByRole('button',{name:'提交申请'}).click();
  await buyer.locator('[data-supplement]').waitFor();
  if(live)assert.equal(await buyer.locator('.agent-block .mode').first().innerText(),'大模型智能体');
  assert.match(await buyer.locator('.question').innerText(),/照片|图片/);
  assert.equal(await buyer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(shots)await buyer.screenshot({path:join(pictureFolder,'customer-mobile.png'),fullPage:true});
  const ticketUrl=buyer.url();
  await buyer.locator('[data-supplement]').click();
  form=buyer.locator('#supplement-form');
  await form.locator('[name=damagedQuantity]').fill('3');
  await form.locator('[name=photos]').setInputFiles(join(root,'fixtures','sample-evidence.png'));
  await form.getByRole('button',{name:'提交补充材料'}).click();
  await buyer.getByText('建议部分退款',{exact:true}).waitFor();
  if(live)assert.equal(await buyer.locator('.agent-block .mode').first().innerText(),'大模型智能体');
  assert.match(await buyer.locator('.money-line').innerText(),/20\.40/);
  await shop.goto(app.url);
  await shop.getByRole('button',{name:'商家体验'}).click();
  await shop.getByRole('heading',{name:'工单队列'}).waitFor();
  if(shots)await shop.screenshot({path:join(pictureFolder,'merchant-queue.png')});
  await shop.goto(ticketUrl);
  await shop.locator('[data-decision]').waitFor();
  await shop.locator('summary').filter({hasText:'规则依据'}).click();
  assert.match(await shop.locator('.citation').first().innerText(),/DMG-/);
  if(shots)await shop.screenshot({path:join(pictureFolder,'merchant-ticket.png'),fullPage:true});
  await shop.locator('[data-decision]').click();
  form=shop.locator('#decision-form');
  await form.locator('[name=note]').fill('已核对订单、凭证及件数，同意部分退款方案。');
  await form.getByRole('button',{name:'提交处理决定'}).click();
  await shop.getByRole('heading',{name:'商家处理结果'}).waitFor();
  await buyer.reload();
  await buyer.locator('[data-confirm]').click();
  await buyer.locator('#confirm-form').getByRole('button',{name:'确认结案'}).click();
  await buyer.locator('.timeline').getByText(/工单结案/).waitFor();
  await shop.reload();
  await shop.locator('.timeline').getByText(/工单结案/).waitFor();
  assert.equal(await shop.locator('[data-decision]').count(),0);
  assert.deepEqual(jsErrors,[]);
  console.log('PASS · '+(live?'真实模型':'离线规则')+' · 390px 顾客与 1440px 商家独立会话，创建、追问、补图、20.40 元建议、人工复核、确认与刷新后结案；无前端异常。');
} finally {
  await browser?.close();
  await app.close();
}

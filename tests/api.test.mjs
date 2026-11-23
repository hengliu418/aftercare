import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server.mjs';
import { testDatabase } from '../test-database.mjs';

// HTTP integration runs offline even on developer machines configured with a model key.
process.env.AGENT_MODE = 'rules';
const png = {name:'到货照片.png', dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4AWP4DwQACfsD/c8LaHIAAAAASUVORK5CYII='};

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aftercare-api-'));
  const database = await testDatabase(t);
  const options = {port:0, host:'127.0.0.1', dataDir, database, demo:true};
  let app = await startServer(options);
  const restart = async () => { await app.close(); app = await startServer(options); };
  t.after(async () => { await app.close(); await rm(dataDir, {recursive:true,force:true}); });
  assert.ok(!(await readdir(dataDir)).some(name=>name.startsWith('aftercare.sqlite')), 'MySQL 模式不应创建 SQLite 文件');
  const call = async (path, cookie, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(app.url + path, {method:body === undefined?'GET':'POST',headers,body:body === undefined?undefined:JSON.stringify(body)});
    const value = res.headers.get('content-type')?.startsWith('application/json') ? await res.json() : await res.arrayBuffer();
    return {code:res.status,value,headers:res.headers};
  };
  const login = async (username,password) => {
    const res = await call('/api/login',null,{username,password});
    assert.equal(res.code,200);
    return res.headers.get('set-cookie').split(';')[0];
  };
  return {call,restart,
    buyer:await login('customer','DemoBuyer2026!'),
    shop:await login('merchant','DemoShop2026!'),
    stranger:await login('customer2','DemoSecond2026!')};
}

test('缺料追问、补料复核、商家决定与顾客结案可以在重启后查验',async t=>{
  const {call,restart,buyer,shop}=await fixture(t);
  const created=await call('/api/tickets',buyer,{orderId:'O-1001',description:'收到时有三个苹果磕伤，申请部分退款。'});
  assert.equal(created.code,201);
  let ticket=created.value.ticket;
  assert.equal(ticket.status,'needs_info');
  assert.ok(ticket.analysis.question);
  assert.equal(ticket.assessments.length,1);
  assert.equal(ticket.assessments[0].version,1);
  assert.equal(ticket.assessments[0].materials.damagedQuantity,null);
  const path='/api/tickets/'+ticket.id;
  const sampleImage=await readFile(new URL('../fixtures/sample-evidence.png',import.meta.url));
  const photo={name:'苹果示意图.png',dataUrl:'data:image/png;base64,'+sampleImage.toString('base64')};
  const supplemented=await call(path+'/supplement',buyer,{version:ticket.version,description:'补充到货照片，坏了3颗。',damagedQuantity:3,photos:[photo]});
  assert.equal(supplemented.code,200);
  ticket=supplemented.value.ticket;
  assert.equal(ticket.status,'in_review');
  assert.deepEqual(ticket.assessments.map(entry=>entry.version),[1,2]);
  const [before,after]=ticket.assessments;
  assert.equal(before.analysis.status,'needs_info');
  assert.deepEqual(before.materials.evidenceIds,[]);
  assert.equal(after.materials.damagedQuantity,3);
  assert.deepEqual(after.materials.evidenceIds,[ticket.evidence[0].id]);
  assert.ok(after.materials.description.includes('补充到货照片'));
  assert.deepEqual(after.analysis,ticket.analysis);
  assert.ok(!Number.isNaN(Date.parse(after.at)));
  assert.equal(ticket.evidence.length,1);
  assert.ok(['clear','blurry','uncertain'].includes(ticket.evidence[0].quality.label));
  assert.equal(typeof ticket.evidence[0].quality.score,'number');
  const evidence=await call(ticket.evidence[0].url,shop);
  assert.equal(evidence.code,200);
  assert.deepEqual(Buffer.from(evidence.value),sampleImage);
  assert.equal(ticket.analysis.amountCents,Math.floor(ticket.order.totalCents*3/ticket.order.quantity));
  assert.ok(ticket.analysis.citations.length);
  const decision=await call(path+'/decision',shop,{version:ticket.version,outcome:'approve',amountCents:ticket.analysis.amountCents,note:'根据破损数量核准部分退款。'});
  assert.equal(decision.code,200);
  ticket=decision.value.ticket;
  assert.equal(ticket.status,'resolved');
  const closed=await call(path+'/confirm',buyer,{version:ticket.version});
  assert.equal(closed.value.ticket.status,'closed');
  await restart();
  const persisted=await call(path,buyer);
  assert.equal(persisted.value.ticket.status,'closed');
  assert.equal(persisted.value.ticket.evidence.length,1);
  assert.deepEqual(persisted.value.ticket.assessments,[before,after]);
  assert.ok(persisted.value.ticket.events.length>=4);
  assert.equal((await call('/api/tickets',buyer,{orderId:'O-1001',description:'重复提交破损申请'})).code,409);
});

test('工单与附件均按归属和角色隔离，旧版本无法覆盖',async t=>{
  const {call,buyer,shop,stranger}=await fixture(t);
  const {value:{ticket}}=await call('/api/tickets',buyer,{orderId:'O-1001',description:'到货包装破损',damagedQuantity:1,photos:[png]});
  const path='/api/tickets/'+ticket.id;
  assert.equal((await call(path,null)).code,401);
  assert.equal((await call(path,stranger)).code,404);
  assert.equal((await call(ticket.evidence[0].url,stranger)).code,404);
  assert.equal((await call('/api/tickets',stranger,{orderId:'O-1001',description:'到货包装破损'})).code,404);
  assert.equal((await call(path+'/decision',buyer,{version:ticket.version})).code,403);
  assert.equal((await call(path+'/confirm',buyer,{version:ticket.version})).code,409);
  assert.equal((await call(path+'/supplement',shop,{version:ticket.version,description:'冒充顾客'})).code,403);
  const body={version:ticket.version,outcome:'reject',amountCents:0,note:'经核实不符合本店破损政策。'};
  const simultaneous=await Promise.all([call(path+'/decision',shop,body),call(path+'/decision',shop,body)]);
  assert.deepEqual(simultaneous.map(r=>r.code).sort(),[200,409]);
  assert.equal((await call('/api/logout',buyer,{})).code,200);
  assert.equal((await call('/api/me',buyer)).code,401);
});

test('拒绝无效图片、超量破损与超实付退款，失败不会产生工单',async t=>{
  const {call,buyer,shop}=await fixture(t);
  const data={orderId:'O-1001',description:'到货时发现破损',damagedQuantity:1,photos:[png]};
  assert.equal((await call('/api/tickets',buyer,{...data,damagedQuantity:1000})).code,400);
  assert.equal((await call('/api/tickets',buyer,{...data,photos:[{name:'伪图片.png',dataUrl:'data:image/png;base64,YWJj'}]})).code,400);
  const damagedImage={name:'不可解码.png',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGXsAAAAASUVORK5CYII='};
  assert.equal((await call('/api/tickets',buyer,{...data,photos:[damagedImage]})).code,400);
  const {value:{ticket}}=await call('/api/tickets',buyer,data);
  const path='/api/tickets/'+ticket.id;
  const excessive=await call(path+'/decision',shop,{version:ticket.version,outcome:'approve',amountCents:ticket.order.totalCents+1,note:'金额超过实付'});
  assert.equal(excessive.code,400);
  const current=await call(path,shop);
  assert.equal(current.value.ticket.version,ticket.version);
  assert.equal(current.value.ticket.decision,null);
});

test('同一反代后的顾客输错口令仅限制该顾客，商家仍可正常登录',async t=>{
  const {call}=await fixture(t);
  for(let i=0;i<25;i++){
    const attempt=await call('/api/login',null,{username:'customer',password:'incorrect'});
    assert.equal(attempt.code,401);
  }
  const limited=await call('/api/login',null,{username:'customer',password:'DemoBuyer2026!'});
  assert.equal(limited.code,429);
  const separateCustomer=await call('/api/login',null,{username:'customer2',password:'DemoSecond2026!'});
  assert.equal(separateCustomer.code,200);
  const separateMerchant=await call('/api/login',null,{username:'merchant',password:'DemoShop2026!'});
  assert.equal(separateMerchant.code,200);
});

test('使用两个 MySQL 库时登录会话和新建订单保持隔离',async t=>{
  const first=await fixture(t);
  const second=await fixture(t);
  const created=await first.call('/api/orders/demo',first.buyer,{});
  assert.equal(created.code,201);
  const orderId=created.value.order.id;
  assert.equal((await second.call('/api/me',first.buyer)).code,401);
  const peerOrders=await second.call('/api/orders',second.buyer);
  assert.equal(peerOrders.code,200);
  assert.ok(peerOrders.value.orders.every(order=>order.id!==orderId));
});

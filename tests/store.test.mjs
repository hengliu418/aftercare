import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../store.mjs';

const secrets={CUSTOMER_PASSWORD:'buyer-private-7265',CUSTOMER2_PASSWORD:'other-private-7465',MERCHANT_PASSWORD:'merchant-private-7216'};
test('部署模式拒绝默认口令与演示模式降级',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'aftercare-store-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  assert.throws(()=>openStore(dir,false,{}),/口令/);
  assert.throws(()=>openStore(dir,false,{...secrets,CUSTOMER_PASSWORD:'DemoBuyer2026!'}),/口令/);
  const store=openStore(dir,false,secrets);
  assert.ok(store.verify('merchant',secrets.MERCHANT_PASSWORD));
  assert.equal(store.verify('merchant','DemoShop2026!'),null);
  store.close();
  assert.throws(()=>openStore(dir,true,{}),/运行模式/);
});

test('部署口令轮换后撤销旧会话',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'aftercare-rotation-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let store=openStore(dir,false,secrets);
  const token=store.session('merchant');
  store.close();
  store=openStore(dir,false,{...secrets,MERCHANT_PASSWORD:'rotated-secret-2356'});
  assert.equal(store.who(token),null);
  assert.equal(store.verify('merchant',secrets.MERCHANT_PASSWORD),null);
  store.close();
});

test('旧版待审记录保留最后一组可证实的材料与建议',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'aftercare-history-'));
  const store=openStore(dir,true);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  const at='2026-11-21T08:00:00.000Z';
  const analysis={mode:'rules',status:'needs_info',question:'请提供照片。'};
  const legacy={id:'AS-OLD',orderId:'O-1001',version:1,status:'needs_info',
    damagedQuantity:2,description:'苹果磕碰',analysis,createdAt:at,updatedAt:at,evidence:[],events:[],decision:null};
  store.transaction(()=>store.save(legacy,[],0));
  const snapshot=store.ticket(legacy.id).assessments[0];
  assert.deepEqual(snapshot,{version:1,at,materials:{damagedQuantity:2,description:'苹果磕碰',evidenceIds:[]},analysis});
});

test('部署管理员能够开通新顾客，已有身份不会被覆盖',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'aftercare-customers-'));
  let store=openStore(dir,false,secrets);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  assert.throws(()=>store.createCustomer('merchant','其他人','safe-strong-example-83'),/存在/);
  assert.throws(()=>store.createCustomer('buyer_42','顾客乙','DemoBuyer2026!'),/口令/);
  assert.deepEqual({...store.createCustomer('buyer_42','顾客乙','safe-strong-example-83')},{id:'buyer_42',name:'顾客乙',role:'customer'});
  assert.throws(()=>store.createCustomer('buyer_42','顾客甲','different-password-51'),/存在/);
  store.close();
  store=openStore(dir,false,secrets);
  assert.equal(store.verify('buyer_42','safe-strong-example-83').name,'顾客乙');
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../store.mjs';
import {importOrders} from '../scripts/import-orders.mjs';

test('部署导入只接受顾客订单，重复导入幂等，任何冲突整批回滚',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'aftercare-import-'));
  const store=openStore(folder,false,{CUSTOMER_PASSWORD:'custom-buyer-713',CUSTOMER2_PASSWORD:'second-buyer-814',MERCHANT_PASSWORD:'private-merchant-456'});
  t.after(async()=>{store.close();await rm(folder,{recursive:true,force:true});});
  assert.equal(store.orders(store.user('merchant')).length,0);
  const row={id:'O-IMPORT-1',userId:'customer',product:'脆桃',quantity:8,totalCents:3290,deliveredAt:'2026-11-21T14:00:00+08:00'};
  assert.deepEqual(importOrders(store,[row]),{inserted:1,unchanged:0});
  assert.deepEqual(importOrders(store,[row]),{inserted:0,unchanged:1});
  assert.throws(()=>importOrders(store,[{...row,id:'O-IMPORT-2'},{...row,userId:'customer2'}]),/冲突/);
  assert.equal(store.order('O-IMPORT-2'),undefined);
  assert.throws(()=>importOrders(store,[{...row,userId:'merchant'}]),/顾客/);
  assert.throws(()=>importOrders(store,[{...row,totalCents:1.5}]),/实付/);
  assert.throws(()=>importOrders(store,[{...row,deliveredAt:'today'}]),/签收/);
  assert.throws(()=>importOrders(store,[{...row,id:'INVALID-DATE',deliveredAt:'2026-02-30T10:00:00+08:00'}]),/签收/);
  assert.equal(store.order(row.id).userId,'customer');
});

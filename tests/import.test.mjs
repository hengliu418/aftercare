import {test} from 'node:test';
import assert from 'node:assert/strict';
import {testDatabase} from '../test-database.mjs';
import {openStore} from '../store.mjs';
import {importOrders} from '../scripts/import-orders.mjs';

test('部署导入只接受顾客订单，重复导入幂等，任何冲突整批回滚',async t=>{
  const database=await testDatabase(t);
  const store=await openStore(undefined,false,{...process.env,MYSQL_DATABASE:database,CUSTOMER_PASSWORD:'custom-buyer-713',CUSTOMER2_PASSWORD:'second-buyer-814',MERCHANT_PASSWORD:'private-merchant-456'});
  t.after(()=>store.close());
  assert.equal((await store.orders(await store.user('merchant'))).length,0);
  const row={id:'O-IMPORT-1',userId:'customer',product:'脆桃',quantity:8,totalCents:3290,deliveredAt:'2026-11-21T14:00:00+08:00'};
  const writes=await Promise.all([importOrders(store,[row]),importOrders(store,[row])]);
  assert.deepEqual(writes.sort((a,b)=>b.inserted-a.inserted),[{inserted:1,unchanged:0},{inserted:0,unchanged:1}]);
  await assert.rejects(importOrders(store,[{...row,id:'O-IMPORT-2'},{...row,userId:'customer2'}]),/冲突/);
  assert.equal(await store.order('O-IMPORT-2'),undefined);
  await assert.rejects(importOrders(store,[{...row,userId:'merchant'}]),/顾客/);
  await assert.rejects(importOrders(store,[{...row,totalCents:1.5}]),/实付/);
  await assert.rejects(importOrders(store,[{...row,deliveredAt:'today'}]),/签收/);
  await assert.rejects(importOrders(store,[{...row,id:'INVALID-DATE',deliveredAt:'2026-02-30T10:00:00+08:00'}]),/签收/);
  assert.equal((await store.order(row.id)).userId,'customer');
});

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openStore } from '../store.mjs';

async function validate(store, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw Error('订单格式无效。');
  const {id,userId,product,quantity,totalCents,deliveredAt} = record;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id)) throw Error('订单号须为 1–80 位字母、数字、横线或下划线。');
  if (typeof userId !== 'string' || (await store.user(userId))?.role !== 'customer') throw Error('订单所属顾客账号不存在。');
  if (typeof product !== 'string' || !product.trim() || product.trim().length > 120) throw Error('商品名称须为 1–120 个字符。');
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 1000000) throw Error('购买数量超出有效范围。');
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw Error('实付金额须为正整数分。');
  if (typeof deliveredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(deliveredAt) || !Number.isFinite(Date.parse(deliveredAt))) throw Error('签收时间需采用带时区的 ISO 8601 格式。');
  const day=deliveredAt.slice(0,10);
  if (new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day || Number(deliveredAt.slice(11,13))>23) {
    throw Error('签收日期或小时无效。');
  }
  return {id,userId,product:product.trim(),quantity,totalCents,deliveredAt:new Date(deliveredAt).toISOString()};
}

export async function importOrders(store, records) {
  if (!Array.isArray(records) || records.length === 0 || records.length > 10000) throw Error('请提供 1–10000 条订单的 JSON 数组。');
  return store.transaction(async () => {
    let inserted=0, unchanged=0;
    for(const [index,record] of records.entries()) {
      try {
        const row=await validate(store,record);
        if(await store.addOrder(row.id,row.userId,row.product,row.quantity,row.totalCents,row.deliveredAt)) {
          inserted++;
        } else {
          const current=await store.order(row.id);
          if(Object.entries(row).some(([key,value]) => current[key] !== value)) throw Error('已有订单与本次数据冲突，订单不可覆盖。');
          unchanged++;
        }
      } catch(error) { throw Error('第 '+(index+1)+' 行：'+error.message); }
    }
    return {inserted,unchanged};
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  let store;
  try {
    if (process.argv.length !== 3) throw Error('用法：node --env-file-if-exists=.env scripts/import-orders.mjs examples/orders.json');
    const records=JSON.parse((await readFile(process.argv[2],'utf8')).replace(/^\uFEFF/,''));
    const demo=process.env.NODE_ENV !== 'production' && process.env.DEMO_MODE !== '0';
    store=await openStore(process.env.DATA_DIR || fileURLToPath(new URL('../data/',import.meta.url)),demo);
    const result=await importOrders(store,records);
    console.log('新增 '+result.inserted+' 笔；已存在且相同 '+result.unchanged+' 笔。');
  } catch(error) {
    console.error('导入失败：'+error.message);
    process.exitCode=1;
  } finally { await store?.close(); }
}

import { fileURLToPath } from 'node:url';
import { openStore } from '../store.mjs';

let store;
try {
  const [id,name]=process.argv.slice(2);
  if (process.argv.length!==4) throw Error('用法：node --env-file-if-exists=.env scripts/create-customer.mjs 顾客账号 显示名');
  const demo=process.env.NODE_ENV!=='production' && process.env.DEMO_MODE!=='0';
  if(demo) throw Error('请先指定私有运行模式和该实例的 MYSQL_DATABASE。');
  store=await openStore(process.env.DATA_DIR||fileURLToPath(new URL('../data/',import.meta.url)),false);
  const user=await store.createCustomer(id,name,process.env.NEW_CUSTOMER_PASSWORD);
  console.log('已开通顾客账号 '+user.id+'。');
} catch(error) {
  console.error('开通失败：'+error.message);
  process.exitCode=1;
} finally {
  await store?.close();
}

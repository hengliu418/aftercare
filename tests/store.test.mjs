import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../store.mjs';
import { testDatabase } from '../test-database.mjs';

const secrets = {
  CUSTOMER_PASSWORD: 'buyer-private-7265',
  CUSTOMER2_PASSWORD: 'other-private-7465',
  MERCHANT_PASSWORD: 'merchant-private-7216',
};
const configFor = async t => ({...process.env, MYSQL_DATABASE: await testDatabase(t)});

test('MySQL 不可达时拒绝启动并保留本地目录', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'aftercare-no-mysql-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await assert.rejects(openStore(dir, true, {
    MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '1', MYSQL_DATABASE: 'aftercare_unreachable',
  }), /ECONNREFUSED|连接/);
  assert.deepEqual(await readdir(dir), []);
});

test('部署模式拒绝默认口令与演示模式降级', async t => {
  const config = await configFor(t);
  await assert.rejects(openStore(null, false, {}), /口令/);
  await assert.rejects(openStore(null, false, {...config, ...secrets, CUSTOMER_PASSWORD: 'DemoBuyer2026!'}), /口令/);
  const store = await openStore(null, false, {...config, ...secrets});
  try {
    assert.ok(await store.verify('merchant', secrets.MERCHANT_PASSWORD));
    assert.equal(await store.verify('merchant', 'DemoShop2026!'), null);
  } finally {
    await store.close();
  }
  await assert.rejects(openStore(null, true, config), /运行模式/);
});

test('部署口令轮换后撤销旧会话', async t => {
  const config = {...await configFor(t), ...secrets};
  const store = await openStore(null, false, config);
  let token;
  try {
    token = await store.session('merchant');
  } finally {
    await store.close();
  }
  const rotated = await openStore(null, false, {...config, MERCHANT_PASSWORD: 'rotated-secret-2356'});
  t.after(() => rotated.close());
  assert.equal(await rotated.who(token), null);
  assert.equal(await rotated.verify('merchant', secrets.MERCHANT_PASSWORD), null);
});

test('旧版待审记录保留最后一组可证实的材料与建议', async t => {
  const store = await openStore(null, true, await configFor(t));
  t.after(() => store.close());
  const at = '2026-11-21T08:00:00.000Z';
  const analysis = {mode: 'rules', status: 'needs_info', question: '请提供照片。'};
  const legacy = {id: 'AS-OLD', orderId: 'O-1001', version: 1, status: 'needs_info',
    damagedQuantity: 2, description: '苹果磕碰', analysis, createdAt: at, updatedAt: at, evidence: [], events: [], decision: null};
  await store.transaction(() => store.save(legacy, [], 0));
  const snapshot = (await store.ticket(legacy.id)).assessments[0];
  assert.deepEqual(snapshot, {version: 1, at, materials: {damagedQuantity: 2, description: '苹果磕碰', evidenceIds: []}, analysis});
});

test('部署管理员能够开通新顾客，已有身份不会被覆盖', async t => {
  const config = {...await configFor(t), ...secrets};
  const store = await openStore(null, false, config);
  try {
    await assert.rejects(store.createCustomer('merchant', '其他人', 'safe-strong-example-83'), /存在/);
    await assert.rejects(store.createCustomer('buyer_42', '顾客乙', 'DemoBuyer2026!'), /口令/);
    assert.deepEqual(await store.createCustomer('buyer_42', '顾客乙', 'safe-strong-example-83'), {id: 'buyer_42', name: '顾客乙', role: 'customer'});
    await assert.rejects(store.createCustomer('buyer_42', '顾客甲', 'different-password-51'), /存在/);
    assert.equal(await store.verify('BUYER_42', 'safe-strong-example-83'), null);
    assert.equal(await store.verify('buyer_42 ', 'safe-strong-example-83'), null);
  } finally {
    await store.close();
  }
  const reopened = await openStore(null, false, config);
  t.after(() => reopened.close());
  assert.equal((await reopened.verify('buyer_42', 'safe-strong-example-83')).name, '顾客乙');
});

test('工单并发写入只成功一次，照片写入失败回滚工单和此前照片', async t => {
  const store = await openStore(null, true, await configFor(t));
  t.after(() => store.close());
  const ticket = {id: 'AS-RACE', orderId: 'O-1001', version: 1, assessments: []};
  const results = await Promise.all([store.save(ticket, [], 0), store.save({...ticket, id: 'AS-OTHER'}, [], 0)]);
  assert.deepEqual(results.sort(), [false, true]);
  const savedId = (await store.forOrder(ticket.orderId)).id;
  const updated = {...ticket, id: savedId, version: 2};
  const updates = await Promise.all([store.save(updated, [], 1), store.save(updated, [], 1)]);
  assert.deepEqual(updates.sort(), [false, true]);
  const duplicate = {id: 'PH-DUP', mime: 'image/png', bytes: Buffer.from([0, 255, 42])};
  await assert.rejects(store.save({...updated, version: 3}, [duplicate, duplicate], 2), {code: 'ER_DUP_ENTRY'});
  assert.equal((await store.ticket(savedId)).version, 2);
  assert.equal(await store.photo(duplicate.id), undefined);
});

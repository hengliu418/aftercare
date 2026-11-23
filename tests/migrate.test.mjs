import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/migrate-sqlite.mjs', import.meta.url));

test('迁移前检查开发库与演示库是否重名', () => {
  const run = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: { ...process.env, MYSQL_DATABASE: 'same_db', MYSQL_DEV_DATABASE: 'same_db' },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /开发库和演示库必须不同/);
});

async function fixture(t) {
  const { testDatabase } = await import('../test-database.mjs');
  const { mysqlOptions, ensureSchema } = await import('../mysql.mjs');
  const { default: mysql } = await import('mysql2/promise');
  const database = await testDatabase(t);
  const conn = await mysql.createConnection(mysqlOptions(process.env, database));
  t.after(() => conn.end());
  await ensureSchema(conn);
  const dir = await mkdtemp(join(tmpdir(), 'aftercare-migration-'));
  const file = join(dir, 'aftercare.sqlite');
  const source = new DatabaseSync(file);
  t.after(async () => {
    source.close();
    await rm(dir, { recursive: true, force: true });
  });
  // Keep the writer open so part of the committed snapshot is still in its WAL.
  source.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA wal_autocheckpoint=0;
      CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,role TEXT,hash TEXT);
      CREATE TABLE sessions(token TEXT PRIMARY KEY,userId TEXT,expires INTEGER);
      CREATE TABLE orders(id TEXT PRIMARY KEY,userId TEXT,product TEXT,quantity INTEGER,totalCents INTEGER,deliveredAt TEXT);
      CREATE TABLE tickets(id TEXT PRIMARY KEY,orderId TEXT,version INTEGER,body TEXT);
      CREATE TABLE photos(id TEXT PRIMARY KEY,ticketId TEXT,mime TEXT,bytes BLOB);
      CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
      INSERT INTO users VALUES('buyer','李🍐','customer','original-salted-hash');
      INSERT INTO sessions VALUES('session-digest','buyer',1893456000000);
      INSERT INTO orders VALUES('O-1','buyer','雪梨',2,1288,'2026-11-23T00:00:00.000Z');
      INSERT INTO tickets VALUES('T-1','O-1',2,'{ "description": "碰伤", "quantity": 1 }');
      INSERT INTO photos VALUES('P-1','T-1','image/png',X'00FFFF10');
      INSERT INTO meta VALUES('mode','demo');
    `);
  const { migrateDatabase } = await import('../scripts/migrate-sqlite.mjs');
  return { conn, migrate: () => migrateDatabase(file, database) };
}

test('并发迁移只写一次，账号、订单、工单及图片逐值保留', async t => {
  const { conn, migrate } = await fixture(t);
  const reports = await Promise.all([migrate(), migrate()]);
  assert.deepEqual(reports.map(r => r.status).sort(), ['migrated', 'verified']);
  assert.deepEqual(reports[0].counts, { users: 1, sessions: 1, orders: 1, tickets: 1, photos: 1, meta: 1 });
  const [[user]] = await conn.query('SELECT name,hash FROM users');
  assert.deepEqual(user, { name: '李🍐', hash: 'original-salted-hash' });
  const [[photo]] = await conn.query('SELECT id,bytes FROM photos');
  assert.deepEqual(photo, { id: 'P-1', bytes: Buffer.from([0, 255, 255, 16]) });
  const [[ticket]] = await conn.query('SELECT body FROM tickets');
  assert.equal(ticket.body, '{ "description": "碰伤", "quantity": 1 }');
  await conn.query("UPDATE photos SET bytes=X'00FFFF11'");
  await assert.rejects(migrate, /photos/);
  const [[preserved]] = await conn.query('SELECT HEX(bytes) AS bytes FROM photos');
  assert.equal(preserved.bytes, '00FFFF11');
});

test('发现写入后图片有变化时整笔迁移回滚', async t => {
  const { conn, migrate } = await fixture(t);
  // A legacy target schema silently pads the four-byte photo with a zero.
  await conn.query('ALTER TABLE photos MODIFY bytes BINARY(5) NOT NULL');
  await assert.rejects(migrate, /photos/);
  for (const table of ['users','orders','photos','meta']) {
    const [[row]] = await conn.query('SELECT COUNT(*) AS n FROM ' + table);
    assert.equal(row.n, 0, table);
  }
});

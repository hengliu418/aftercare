import { DatabaseSync } from 'node:sqlite';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import mysql from 'mysql2/promise';
import { ensureSchema, mysqlOptions, withInitLock } from '../mysql.mjs';

// The first column in each list is the primary key in both database formats.
const tables = {
  users: ['id', 'name', 'role', 'hash'],
  sessions: ['token', 'userId', 'expires'],
  orders: ['id', 'userId', 'product', 'quantity', 'totalCents', 'deliveredAt'],
  tickets: ['id', 'orderId', 'version', 'body'],
  photos: ['id', 'ticketId', 'mime', 'bytes'],
  meta: ['key', 'value'],
};
const quoted = column => '`' + column + '`';

function inspectSource(source) {
  const names = source.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").all();
  if (names.length !== Object.keys(tables).length || names.some(row => !Object.hasOwn(tables, row.name))) {
    throw Error('源文件中的表与售后平台的六张表不一致。');
  }
  for (const [table, columns] of Object.entries(tables)) {
    const actual = source.prepare('PRAGMA table_info(' + table + ')').all();
    if (actual.length !== columns.length || actual.some(row => !columns.includes(row.name))) {
      throw Error('SQLite 源表结构不符合预期：' + table);
    }
  }
}

async function copyAndVerify(source, conn) {
  const [existing] = await conn.query('SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.tables WHERE table_schema=DATABASE()');
  if (existing.some(row => !Object.hasOwn(tables, row.name) || row.engine !== 'InnoDB')) {
    throw Error('目标数据库含有其他表或非 InnoDB 表，请指定专用于本项目的空库。');
  }
  await ensureSchema(conn);
  // Lock existing rows and index gaps through verification and commit. This also
  // protects against a running application writing between count and readback.
  await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await conn.beginTransaction();
  try {
    const targetCounts = {};
    const counts = {};
    for (const table of Object.keys(tables)) {
      const [[row]] = await conn.query('SELECT COUNT(*) AS n FROM ' + table + ' FOR UPDATE');
      targetCounts[table] = Number(row.n);
      counts[table] = source.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n;
    }
    const hasData = Object.values(targetCounts).some(n => n > 0);
    for (const [table, columns] of Object.entries(tables)) {
      if (hasData && counts[table] !== targetCounts[table]) {
        throw Error('目标库已有不同数据，表行数不一致：' + table);
      }
      const fields = columns.map(quoted).join(',');
      const select = 'SELECT ' + fields + ' FROM ' + table;
      const insert = 'INSERT INTO ' + table + ' (' + fields + ') VALUES (' + columns.map(() => '?').join(',') + ')';
      // Stream the source one row at a time so a large collection of images fits.
      if (!hasData) {
        for (const row of source.prepare(select).iterate()) {
          const values = columns.map(column => row[column] instanceof Uint8Array ? Buffer.from(row[column]) : row[column]);
          await conn.execute(insert, values);
        }
      }
    }
    for (const [table, columns] of Object.entries(tables)) {
      const select = 'SELECT ' + columns.map(quoted).join(',') + ' FROM ' + table;
      const readOne = select + ' WHERE ' + quoted(columns[0]) + '=?';
      const [[rowCount]] = await conn.query('SELECT COUNT(*) AS n FROM ' + table);
      if (Number(rowCount.n) !== counts[table]) throw Error('迁移行数校验失败：' + table);
      for (const row of source.prepare(select).iterate()) {
        const [[actual]] = await conn.execute(readOne, [row[columns[0]]]);
        const equal = actual && columns.every(column => {
          const expected = row[column];
          if (expected instanceof Uint8Array) return Buffer.isBuffer(actual[column]) && actual[column].equals(expected);
          return actual[column] === expected;
        });
        if (!equal) throw Error('目标库数据与 SQLite 不一致：' + table + '，本次迁移已中止。');
      }
    }
    await conn.commit();
    return { status: hasData ? 'verified' : 'migrated', counts };
  } catch (error) {
    await conn.rollback();
    throw error;
  }
}

export async function migrateDatabase(file, database, config = process.env) {
  if (!database) throw Error('请输入目标数据库名。');
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    // A single SQLite read transaction includes committed WAL contents without
    // checkpointing the original file; all subsequent reads see this snapshot.
    source.exec('BEGIN');
    inspectSource(source);
    const conn = await mysql.createConnection(mysqlOptions(config, database));
    try {
      return await withInitLock(conn, database, () => copyAndVerify(source, conn));
    } finally {
      await conn.end();
    }
  } finally {
    source.close();
  }
}

async function run() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, database: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('默认迁移 data/aftercare.sqlite 和 data/dev/aftercare.sqlite。单独迁移使用 --source 文件路径 --database 目标数据库名。请先停用原 SQLite 实例，创建空目标库，在首次启动 MySQL 版应用前运行。');
    return;
  }
  const demo = process.env.MYSQL_DATABASE || 'aftercare_demo';
  const dev = process.env.MYSQL_DEV_DATABASE || 'aftercare_dev';
  let jobs;
  if (values.source !== undefined || values.database !== undefined) {
    if (!values.source || !values.database) throw Error('请同时指定 --source 和 --database。');
    jobs = [[resolve(values.source), values.database]];
  } else {
    if (demo.toLowerCase() === dev.toLowerCase()) throw Error('开发库和演示库必须不同。');
    jobs = [
      [fileURLToPath(new URL('../data/aftercare.sqlite', import.meta.url)), demo],
      [fileURLToPath(new URL('../data/dev/aftercare.sqlite', import.meta.url)), dev],
    ];
  }
  for (const [file] of jobs) await access(file);
  for (const [file, database] of jobs) {
    const { status, counts } = await migrateDatabase(file, database);
    console.log(database + (status === 'verified' ? ' 已存在相同数据，校验通过' : ' 已迁移并逐值校验') + '。');
    console.table(counts);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { await run(); } catch (error) {
    console.error('迁移失败：' + error.message);
    process.exitCode = 1;
  }
}

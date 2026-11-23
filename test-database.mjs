import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { mysqlOptions } from './mysql.mjs';

export async function temporaryDatabase() {
  const database = 'aftercare_test_' + randomUUID().replaceAll('-', '');
  const options = mysqlOptions(process.env, database);
  delete options.database;
  const admin = await mysql.createConnection(options);
  try {
    await admin.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [database]);
  } finally {
    await admin.end();
  }
  return {
    database,
    async close() {
      const connection = await mysql.createConnection(options);
      try {
        await connection.query('DROP DATABASE IF EXISTS ??', [database]);
      } finally {
        await connection.end();
      }
    },
  };
}

export async function testDatabase(t) {
  const temporary = await temporaryDatabase();
  t.after(temporary.close);
  return temporary.database;
}

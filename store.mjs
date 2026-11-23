import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import mysql from 'mysql2/promise';
import { ensureSchema, mysqlOptions, withInitLock } from './mysql.mjs';

export const demoPasswords = ['DemoBuyer2026!', 'DemoSecond2026!', 'DemoShop2026!'];
const accounts = [
  ['customer', '林小禾', 'customer', 'CUSTOMER_PASSWORD'],
  ['customer2', '陈之然', 'customer', 'CUSTOMER2_PASSWORD'],
  ['merchant', '陆青', 'merchant', 'MERCHANT_PASSWORD'],
];
const sampleOrders = [
  ['O-1001', 'customer', '烟台红富士苹果', 10, 6800],
  ['O-1002', 'customer', '砀山酥梨', 8, 4800],
  ['O-1003', 'customer', '陶瓷马克杯', 2, 7600],
  ['O-1004', 'customer', '红富士苹果礼盒', 8, 5600],
  ['O-2001', 'customer2', '烟台红富士苹果', 10, 6800],
  ['O-2002', 'customer2', '红富士苹果礼盒', 8, 5600],
];
const digest = value => createHash('sha256').update(value).digest('hex');
const privatePassword = value => typeof value === 'string' && value.length >= 12 &&
  value.length <= 256 && !demoPasswords.includes(value);

function encodePassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 32).toString('hex');
}
function checkPassword(password, hash) {
  const [salt, hex] = hash.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hex, 'hex'));
}

const orderQuery = 'SELECT o.*,u.name AS customerName FROM orders o JOIN users u ON u.id=o.userId';
const ticketQuery = `SELECT t.id,t.version,t.body,t.orderId,o.userId,o.product,o.quantity,o.totalCents,
  o.deliveredAt,u.name AS customerName FROM tickets t JOIN orders o ON t.orderId=o.id
  JOIN users u ON u.id=o.userId`;

function hydrate(row) {
  if (!row) return null;
  const {id, version, body: raw, orderId, ...details} = row;
  const body = JSON.parse(raw);
  if (!Array.isArray(body.assessments)) {
    body.assessments = [];
    // Older pending cases retain their last provable materials and analysis together.
    if (body.analysis && ['in_review', 'needs_info'].includes(body.status)) {
      body.assessments.push({
        version, at: body.updatedAt,
        materials: {
          damagedQuantity: body.damagedQuantity, description: body.description,
          evidenceIds: body.evidence.map(p => p.id),
        },
        analysis: body.analysis,
      });
    }
  }
  return {...body, id, orderId, order: {id: orderId, ...details}, customerName: details.customerName, version};
}

async function onTransaction(connection, fn) {
  // An order inserted by another importer must be visible after a duplicate-key conflict.
  await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await connection.beginTransaction();
  try {
    const result = await fn();
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

export async function openStore(_dataDir, demo, config = process.env) {
  const passwords = accounts.map((account, i) => demo ? demoPasswords[i] : config[account[3]]);
  if (!demo && !passwords.every(privatePassword)) {
    throw Error('部署模式需要为 CUSTOMER_PASSWORD、CUSTOMER2_PASSWORD、MERCHANT_PASSWORD 各设置至少 12 位的非演示口令。');
  }
  if (!demo && new Set(passwords).size !== passwords.length) throw Error('部署账号须使用不同的口令。');

  const database = config.MYSQL_DATABASE || (demo ? 'aftercare_demo' : 'aftercare_private');
  const pool = mysql.createPool(mysqlOptions(config, database));
  const context = new AsyncLocalStorage();
  const execute = async (sql, params = []) => (await (context.getStore() ?? pool).execute(sql, params))[0];
  const first = async (sql, params) => (await execute(sql, params))[0];
  async function transaction(fn) {
    if (context.getStore()) return fn();
    const connection = await pool.getConnection();
    try {
      return await onTransaction(connection, () => context.run(connection, fn));
    } finally {
      connection.release();
    }
  }

  const user = id => first('SELECT id,name,role FROM users WHERE id=?', [id]);
  const order = id => first(orderQuery + ' WHERE o.id=?', [id]);
  async function addOrder(id, owner, product, quantity, cents, when) {
    try {
      await execute('INSERT INTO orders (id,userId,product,quantity,totalCents,deliveredAt) VALUES(?,?,?,?,?,?)',
        [id, owner, product, quantity, cents, when]);
      return true;
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return false;
      throw error;
    }
  }

  async function initialize() {
    const mode = demo ? 'demo' : 'private';
    const currentMode = await first("SELECT value FROM meta WHERE \`key\`='mode'");
    if (currentMode && currentMode.value !== mode) {
      throw Error('数据库的运行模式与当前配置不同。请为演示与部署模式指定各自的 MYSQL_DATABASE。');
    }
    if (!currentMode) await execute("INSERT INTO meta (\`key\`,value) VALUES('mode',?)", [mode]);
    for (const [i, [id, name, role]] of accounts.entries()) {
      const current = await first('SELECT hash FROM users WHERE id=?', [id]);
      if (!current) {
        await execute('INSERT INTO users (id,name,role,hash) VALUES(?,?,?,?)', [id, name, role, encodePassword(passwords[i])]);
      } else if (!checkPassword(passwords[i], current.hash)) {
        await execute('UPDATE users SET hash=? WHERE id=?', [encodePassword(passwords[i]), id]);
        await execute('DELETE FROM sessions WHERE userId=?', [id]);
      }
    }
    if (demo) {
      const yesterday = new Date(Date.now() - 18 * 3600000).toISOString();
      for (const sample of sampleOrders) await addOrder(...sample, yesterday);
    }
  }

  try {
    const connection = await pool.getConnection();
    try {
      await withInitLock(connection, database, async () => {
        await ensureSchema(connection);
        await onTransaction(connection, () => context.run(connection, initialize));
      });
    } finally {
      connection.release();
    }
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {
    close: () => pool.end(), order, user, transaction, addOrder,
    async createCustomer(id, name, password) {
      if (demo) throw Error('请使用私有运行模式开通顾客。');
      if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(id)) throw Error('顾客账号应为 2–64 位字母、数字、横线或下划线。');
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) throw Error('顾客显示名应为 1–64 个字符。');
      if (!privatePassword(password)) throw Error('新顾客口令需要 12–256 位且不能使用演示口令。');
      try {
        await execute('INSERT INTO users (id,name,role,hash) VALUES(?,?,?,?)', [id, name.trim(), 'customer', encodePassword(password)]);
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw Error('该账号已存在。');
        throw error;
      }
      return user(id);
    },
    async verify(id, password) {
      const found = await first('SELECT id,name,role,hash FROM users WHERE id=?', [id]);
      const hash = found?.hash ?? (await first('SELECT hash FROM users LIMIT 1')).hash;
      const valid = checkPassword(password, hash);
      return valid && found ? {id: found.id, name: found.name, role: found.role} : null;
    },
    async session(id) {
      const raw = randomBytes(32).toString('base64url');
      await execute('DELETE FROM sessions WHERE expires<=?', [Date.now()]);
      await execute('INSERT INTO sessions (token,userId,expires) VALUES(?,?,?)', [digest(raw), id, Date.now() + 12 * 3600000]);
      return raw;
    },
    async who(raw) {
      if (!raw) return null;
      const found = await first(`SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.userId
        WHERE s.token=? AND s.expires>?`, [digest(raw), Date.now()]);
      return found ?? null;
    },
    logout: raw => execute('DELETE FROM sessions WHERE token=?', [digest(raw)]),
    orders: u => execute(orderQuery + " WHERE ?='merchant' OR o.userId=? ORDER BY o.id", [u.role, u.id]),
    ticket: async id => hydrate(await first(ticketQuery + ' WHERE t.id=?', [id])),
    forOrder: id => first('SELECT id FROM tickets WHERE orderId=?', [id]),
    async list(u) {
      const rows = await execute(ticketQuery + ` WHERE ?='merchant' OR o.userId=?
        ORDER BY JSON_UNQUOTE(JSON_EXTRACT(t.body,'$.updatedAt')) DESC,t.id DESC`, [u.role, u.id]);
      return rows.map(hydrate);
    },
    photo: id => first(`SELECT p.*,o.userId FROM photos p JOIN tickets t ON p.ticketId=t.id
      JOIN orders o ON o.id=t.orderId WHERE p.id=?`, [id]),
    save(ticket, photos, expectedVersion) {
      return transaction(async () => {
        const {id, orderId, version, order: ignoredOrder, customerName, ...body} = ticket;
        const json = JSON.stringify(body);
        if (expectedVersion === 0) {
          try {
            await execute('INSERT INTO tickets (id,orderId,version,body) VALUES(?,?,?,?)', [id, orderId, version, json]);
          } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return false;
            throw error;
          }
        } else {
          const result = await execute('UPDATE tickets SET version=?,body=? WHERE id=? AND version=?',
            [version, json, id, expectedVersion]);
          if (!result.affectedRows) return false;
        }
        for (const p of photos) {
          await execute('INSERT INTO photos (id,ticketId,mime,bytes) VALUES(?,?,?,?)', [p.id, id, p.mime, p.bytes]);
        }
        return true;
      });
    },
    seeded: async () => Boolean(await first("SELECT value FROM meta WHERE \`key\`='demoSamples'")),
    markSeeded: () => execute("INSERT INTO meta (\`key\`,value) VALUES('demoSamples','1') ON DUPLICATE KEY UPDATE value='1'"),
  };
}

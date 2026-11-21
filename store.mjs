import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const demoPasswords = ['DemoBuyer2026!', 'DemoSecond2026!', 'DemoShop2026!'];
const accounts = [
  ['customer','林小禾','customer','CUSTOMER_PASSWORD'],
  ['customer2','陈之然','customer','CUSTOMER2_PASSWORD'],
  ['merchant','陆青','merchant','MERCHANT_PASSWORD'],
];
const digest = value => createHash('sha256').update(value).digest('hex');
const privatePassword = value => typeof value==='string' && value.length>=12 && value.length<=256 && !demoPasswords.includes(value);
function encodePassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 32).toString('hex');
}
function checkPassword(password, hash) {
  const [salt, hex] = hash.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hex, 'hex'));
}

export function openStore(dataDir, demo, config = process.env) {
  const passwords = accounts.map((account, i) => demo ? demoPasswords[i] : config[account[3]]);
  if (!demo && !passwords.every(privatePassword)) {
    throw new Error('部署模式需要为 CUSTOMER_PASSWORD、CUSTOMER2_PASSWORD、MERCHANT_PASSWORD 各设置至少 12 位的非演示口令。');
  }
  if (!demo && new Set(passwords).size !== passwords.length) throw new Error('部署账号须使用不同的口令。');
  mkdirSync(dataDir, {recursive:true});
  const db = new DatabaseSync(join(dataDir,'aftercare.sqlite'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),product TEXT NOT NULL,quantity INTEGER NOT NULL,totalCents INTEGER NOT NULL,deliveredAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,orderId TEXT UNIQUE NOT NULL REFERENCES orders(id),version INTEGER NOT NULL,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY,ticketId TEXT NOT NULL REFERENCES tickets(id),mime TEXT NOT NULL,bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  `);
  const q = sql => db.prepare(sql);
  const mode = demo ? 'demo' : 'private';
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  };
  const user = id => q('SELECT id,name,role FROM users WHERE id=?').get(id);
  const order = id => q('SELECT o.*,u.name AS customerName FROM orders o JOIN users u ON u.id=o.userId WHERE o.id=?').get(id);
  function addOrder(id, owner, product, quantity, cents, when) {
    q('INSERT OR IGNORE INTO orders VALUES(?,?,?,?,?,?)').run(id,owner,product,quantity,cents,when);
  }
  function initialize() {
    q("INSERT OR IGNORE INTO meta VALUES('mode',?)").run(mode);
    if (q("SELECT value FROM meta WHERE key='mode'").get().value !== mode) {
      throw new Error('数据目录的运行模式与当前配置不同。请为演示与部署模式指定各自的 DATA_DIR。');
    }
    accounts.forEach(([id,name,role], i) => {
      const current=q('SELECT hash FROM users WHERE id=?').get(id);
      if (!current) q('INSERT INTO users VALUES(?,?,?,?)').run(id,name,role,encodePassword(passwords[i]));
      else if (!checkPassword(passwords[i],current.hash)) {
        q('UPDATE users SET hash=? WHERE id=?').run(encodePassword(passwords[i]),id);
        q('DELETE FROM sessions WHERE userId=?').run(id);
      }
    });
    if (!demo) return;
    const yesterday=new Date(Date.now()-18*3600000).toISOString();
    addOrder('O-1001','customer','烟台红富士苹果',10,6800,yesterday);
    addOrder('O-1002','customer','砀山酥梨',8,4800,yesterday);
    addOrder('O-1003','customer','陶瓷马克杯',2,7600,yesterday);
    addOrder('O-1004','customer','红富士苹果礼盒',8,5600,yesterday);
    addOrder('O-2001','customer2','烟台红富士苹果',10,6800,yesterday);
    addOrder('O-2002','customer2','红富士苹果礼盒',8,5600,yesterday);
  }
  try { transaction(initialize); }
  catch (error) { db.close(); throw error; }
  const hydrate = row => {
    if (!row) return null;
    const o=order(row.orderId);
    const body=JSON.parse(row.body);
    if(!Array.isArray(body.assessments)){
      body.assessments=[];
      // Older pending cases retain their last provable materials and analysis together.
      if(body.analysis && ['in_review','needs_info'].includes(body.status)){
        body.assessments.push({
          version:row.version,at:body.updatedAt,
          materials:{damagedQuantity:body.damagedQuantity,description:body.description,evidenceIds:body.evidence.map(p=>p.id)},
          analysis:body.analysis,
        });
      }
    }
    return {...body,id:row.id,orderId:row.orderId,order:o,customerName:o.customerName,version:row.version};
  };
  return {
    close:()=>db.close(), order, user, transaction, addOrder,
    createCustomer(id,name,password) {
      if(demo) throw Error('请使用私有运行模式开通顾客。');
      if(typeof id!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(id)) throw Error('顾客账号应为 2–64 位字母、数字、横线或下划线。');
      if(typeof name!=='string' || !name.trim() || name.trim().length>64) throw Error('顾客显示名应为 1–64 个字符。');
      if(!privatePassword(password)) throw Error('新顾客口令需要 12–256 位且不能使用演示口令。');
      return transaction(()=>{
        if(user(id)) throw Error('该账号已存在。');
        q('INSERT INTO users VALUES(?,?,?,?)').run(id,name.trim(),'customer',encodePassword(password));
        return user(id);
      });
    },
    verify(id,password) {
      const row=q('SELECT hash FROM users WHERE id=?').get(id);
      const valid=checkPassword(password,row?.hash ?? q('SELECT hash FROM users LIMIT 1').get().hash);
      return valid && row ? user(id) : null;
    },
    session(id) {
      const raw=randomBytes(32).toString('base64url');
      q('DELETE FROM sessions WHERE expires<=?').run(Date.now());
      q('INSERT INTO sessions VALUES(?,?,?)').run(digest(raw),id,Date.now()+12*3600000);
      return raw;
    },
    who(raw) {
      if (!raw) return null;
      const row=q('SELECT userId FROM sessions WHERE token=? AND expires>?').get(digest(raw),Date.now());
      return row ? user(row.userId) : null;
    },
    logout:raw=>q('DELETE FROM sessions WHERE token=?').run(digest(raw)),
    orders:u=>q('SELECT o.*,u.name AS customerName FROM orders o JOIN users u ON u.id=o.userId WHERE ?=\'merchant\' OR o.userId=? ORDER BY o.id').all(u.role,u.id),
    ticket:id=>hydrate(q('SELECT * FROM tickets WHERE id=?').get(id)),
    forOrder:id=>q('SELECT id FROM tickets WHERE orderId=?').get(id),
    list:u=>q('SELECT t.* FROM tickets t JOIN orders o ON t.orderId=o.id WHERE ?=\'merchant\' OR o.userId=? ORDER BY json_extract(t.body,\'$.updatedAt\') DESC,t.id DESC').all(u.role,u.id).map(hydrate),
    photo:id=>q('SELECT p.*,o.userId FROM photos p JOIN tickets t ON p.ticketId=t.id JOIN orders o ON o.id=t.orderId WHERE p.id=?').get(id),
    save(ticket,photos,expectedVersion) {
      const {id,orderId,version,order:ignored,customerName,...body}=ticket;
      const json=JSON.stringify(body);
      if (expectedVersion===0) {
        if (q('SELECT id FROM tickets WHERE orderId=?').get(orderId)) return false;
        q('INSERT INTO tickets VALUES(?,?,?,?)').run(id,orderId,version,json);
      } else if (!q('UPDATE tickets SET version=?,body=? WHERE id=? AND version=?').run(version,json,id,expectedVersion).changes) return false;
      for(const p of photos) q('INSERT INTO photos VALUES(?,?,?,?)').run(p.id,id,p.mime,p.bytes);
      return true;
    },
    seeded:()=>Boolean(q('SELECT value FROM meta WHERE key=\'demoSamples\'').get()),
    markSeeded:()=>q("INSERT OR IGNORE INTO meta VALUES('demoSamples','1')").run(),
  };
}


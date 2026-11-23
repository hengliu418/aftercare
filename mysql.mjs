import { createHash } from 'node:crypto';

export function mysqlOptions(config = process.env, database = config.MYSQL_DATABASE) {
  const port = Number(config.MYSQL_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('MYSQL_PORT 应为 1 至 65535 的端口号。');
  }
  if (database && !/^[a-zA-Z0-9_]{1,64}$/.test(database)) {
    throw Error('MySQL 数据库名应为 1 至 64 个字母、数字或下划线。');
  }
  return {
    host: config.MYSQL_HOST || '127.0.0.1',
    port,
    user: config.MYSQL_USER || 'aftercare',
    password: config.MYSQL_PASSWORD || '',
    ...(database ? { database } : {}),
    charset: 'utf8mb4',
    connectTimeout: 5000,
  };
}

export function mysqlInitLock(database) {
  return 'aftercare-init-' + createHash('sha256').update(database.toLowerCase()).digest('hex').slice(0, 40);
}

export async function withInitLock(connection, database, fn) {
  const name = mysqlInitLock(database);
  const [[row]] = await connection.execute('SELECT GET_LOCK(?, 30) AS acquired', [name]);
  if (row.acquired !== 1) throw Error('等待数据库初始化超时，请稍后重试。');
  try {
    return await fn();
  } finally {
    await connection.execute('SELECT RELEASE_LOCK(?)', [name]);
  }
}

const tables = [
  `users (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    role VARCHAR(16) NOT NULL,
    hash VARCHAR(128) NOT NULL
  )`,
  `sessions (
    token VARCHAR(64) PRIMARY KEY,
    userId VARCHAR(64) NOT NULL,
    expires BIGINT NOT NULL,
    INDEX (expires),
    FOREIGN KEY (userId) REFERENCES users(id)
  )`,
  `orders (
    id VARCHAR(80) PRIMARY KEY,
    userId VARCHAR(64) NOT NULL,
    product VARCHAR(120) NOT NULL,
    quantity INT NOT NULL,
    totalCents BIGINT NOT NULL,
    deliveredAt VARCHAR(32) NOT NULL,
    FOREIGN KEY (userId) REFERENCES users(id)
  )`,
  `tickets (
    id VARCHAR(80) PRIMARY KEY,
    orderId VARCHAR(80) UNIQUE NOT NULL,
    version INT NOT NULL,
    body LONGTEXT NOT NULL CHECK (JSON_VALID(body)),
    FOREIGN KEY (orderId) REFERENCES orders(id)
  )`,
  `photos (
    id VARCHAR(80) PRIMARY KEY,
    ticketId VARCHAR(80) NOT NULL,
    mime VARCHAR(64) NOT NULL,
    bytes MEDIUMBLOB NOT NULL,
    FOREIGN KEY (ticketId) REFERENCES tickets(id)
  )`,
  `meta (
    \`key\` VARCHAR(64) PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

export async function ensureSchema(connection) {
  for (const definition of tables) {
    await connection.query('CREATE TABLE IF NOT EXISTS ' + definition +
      ' ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');
  }
}

import { randomBytes } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { emitKeypressEvents } from 'node:readline';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

// Interactive local setup. Only project credentials are saved to .env.
async function hiddenPassword() {
  const input = process.stdin;
  if (!input.isTTY) throw Error('请在交互式终端运行 npm run db:setup。');
  emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();
  let value = '';
  try {
    return await new Promise((resolve, reject) => {
      function keypress(text, key) {
        if (key.name === 'return' || key.name === 'enter' || (key.ctrl && key.name === 'c')) {
          input.off('keypress', keypress);
          if (key.ctrl) reject(Error('操作已取消。'));
          else resolve(value);
        } else if (key.name === 'backspace') value = value.slice(0, -1);
        else if (!key.ctrl && !key.meta) value += text;
      }
      input.on('keypress', keypress);
      process.stdout.write('请输入本机 MySQL root 密码（输入不会显示），然后回车：');
    });
  } finally {
    input.setRawMode(false);
    input.pause();
    process.stdout.write('\n');
  }
}

async function setup() {
  const path = fileURLToPath(new URL('../.env', import.meta.url));
  const previous = await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  if (/^\s*(?:export\s+)?MYSQL_\w+\s*=/m.test(previous)) {
    throw Error('.env 已有 MySQL 配置。请使用现有配置，或先备份并移出其中的 MYSQL_ 设置再开通新账号。');
  }
  const host = '127.0.0.1';
  const port = Number(process.env.MYSQL_PORT || 3306);
  const admin = await mysql.createConnection({host, port, user:'root', password:await hiddenPassword()});
  const user = 'aftercare_' + randomBytes(5).toString('hex');
  const password = randomBytes(32).toString('base64url');
  let userCreated = false;
  try {
    const [[settings]] = await admin.query('SELECT @@partial_revokes AS partialRevokes');
    if (Number(settings.partialRevokes)) throw Error('此实例启用了 partial_revokes，请单独配置测试库授权。');
    await admin.query("CREATE USER ?@'localhost' IDENTIFIED BY ?", [user, password]);
    userCreated = true;
    for (const database of ['aftercare_demo', 'aftercare_dev']) {
      await admin.query('CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4', [database]);
      const exactName = database.replaceAll('_', '\\_');
      await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON ??.* TO ?@'localhost'", [exactName, user]);
    }
    await admin.query("GRANT ALL ON ??.* TO ?@'localhost'", ['aftercare\\_test\\_%', user]);
    await appendFile(path, '\nMYSQL_HOST=' + host + '\nMYSQL_PORT=' + port +
      '\nMYSQL_USER=' + user + '\nMYSQL_PASSWORD=' + password +
      '\nMYSQL_DATABASE=aftercare_demo\nMYSQL_DEV_DATABASE=aftercare_dev\n', {mode:0o600});
    console.log('项目账号已保存到本机 .env。演示库和开发库已就绪。');
  } catch (error) {
    // The name is newly generated for this setup; keep pre-existing accounts untouched.
    if (userCreated) await admin.query("DROP USER IF EXISTS ?@'localhost'", [user]);
    throw error;
  } finally {
    await admin.end();
  }
}

setup().catch(error => {
  console.error('配置失败：' + (error.code || error.message));
  process.exitCode = 1;
});

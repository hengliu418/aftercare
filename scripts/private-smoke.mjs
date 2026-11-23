import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { randomBytes, X509Certificate, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { startServer } from '../server.mjs';
import { temporaryDatabase } from '../test-database.mjs';

const execFile = promisify(execFileCallback);
const root = fileURLToPath(new URL('../', import.meta.url));
const workspace = await mkdtemp(join(tmpdir(), 'aftercare-private-'));
const secret = () => randomBytes(24).toString('base64url');
const newUser = 'private_buyer';
const newPassword = secret();
Object.assign(process.env, {
  NODE_ENV: 'production',
  DEMO_MODE: '0',
  AGENT_MODE: 'rules',
  CUSTOMER_PASSWORD: secret(),
  CUSTOMER2_PASSWORD: secret(),
  MERCHANT_PASSWORD: secret(),
});

let app, proxy, browser, temporary;
const pageErrors = [];
const orderId = 'PRIVATE-ORDER-001';

async function cli(script, args, env = process.env) {
  return execFile(process.execPath, [join(root, 'scripts', script), ...args], {
    cwd: root, env, windowsHide: true, timeout: 20000,
  });
}

async function certificate() {
  const openssl = process.env.OPENSSL_PATH || (existsSync('D:/Git/usr/bin/openssl.exe') ? 'D:/Git/usr/bin/openssl.exe' : 'openssl');
  const key = join(workspace, 'localhost.key');
  const cert = join(workspace, 'localhost.crt');
  const config = join(workspace, 'certificate.cnf');
  await writeFile(config, '[req]\nprompt=no\ndistinguished_name=subject\nx509_extensions=extensions\n[subject]\nCN=localhost\n[extensions]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  await execFile(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-config', config, '-keyout', key, '-out', cert], {
    windowsHide: true, timeout: 20000,
  });
  return { key: await readFile(key), cert: await readFile(cert) };
}

async function reverseProxy(tls, target) {
  const listener = https.createServer(tls, (req, res) => {
    // Forward the original Host so the application can check browser Origin.
    const upstream = http.request(target + req.url, { method: req.method, headers: req.headers }, (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  await new Promise((ok, fail) => { listener.once('error', fail); listener.listen(0, '127.0.0.1', ok); });
  return listener;
}

async function login(base, username, password) {
  const context = await browser.newContext({ locale: 'zh-CN' });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(base);
  await page.locator('#login-form').waitFor();
  assert.equal(await page.locator('[data-demo]').count(), 0);
  await page.locator('[name=username]').fill(username);
  await page.locator('[name=password]').fill(password);
  await page.locator('#login-form button').click();
  await page.locator('.account').waitFor();
  const session = (await context.cookies(base)).find(x => x.name === 'aftercare_sid');
  assert.ok(session?.secure && session.httpOnly && session.sameSite === 'Lax');
  assert.equal(await page.evaluate(() => document.cookie.includes('aftercare_sid')), false);
  return page;
}

try {
  temporary=await temporaryDatabase();
  process.env.MYSQL_DATABASE=temporary.database;
  await cli('create-customer.mjs', [newUser, '私有验收顾客'], { ...process.env, NEW_CUSTOMER_PASSWORD: newPassword });
  const batch = join(workspace, 'orders.json');
  await writeFile(batch, JSON.stringify([{ id: orderId, userId: newUser, product: '验收用苹果', quantity: 5, totalCents: 3000, deliveredAt: new Date().toISOString() }]));
  assert.match((await cli('import-orders.mjs', [batch])).stdout, /新增 1 笔/);
  assert.match((await cli('import-orders.mjs', [batch])).stdout, /已存在且相同 1 笔/);
  app = await startServer({ port: 0, host: '127.0.0.1' });
  const tls = await certificate();
  proxy = await reverseProxy(tls, app.url);
  const base = 'https://127.0.0.1:' + proxy.address().port;
  // Trust only this run's disposable certificate. No change to the OS trust store.
  const spki = new X509Certificate(tls.cert).publicKey.export({ type:'spki', format:'der' });
  const pin = createHash('sha256').update(spki).digest('base64');
  const executablePath = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args: ['--ignore-certificate-errors-spki-list=' + pin] });
  const buyer = await login(base, newUser, newPassword);
  const config = await buyer.evaluate(async () => (await fetch('/api/config')).json());
  assert.equal(config.demo, false);
  await buyer.locator('[data-create]').first().click();
  const form = buyer.locator('#create-form');
  await form.locator('[name=orderId]').selectOption(orderId);
  await form.locator('[name=description]').fill('苹果到货时发现压伤，申请部分退款。');
  await form.getByRole('button',{name:'提交申请'}).click();
  await buyer.locator('[data-supplement]').waitFor();
  const active = await buyer.evaluate(async () => (await (await fetch('/api/tickets')).json()).tickets);
  assert.equal(active.length, 1);
  assert.equal(active[0].orderId, orderId);
  assert.equal(active[0].status, 'needs_info');
  const other = await login(base, 'customer2', process.env.CUSTOMER2_PASSWORD);
  const isolation = await other.evaluate(async (id) => {
    const orderList = await (await fetch('/api/orders')).json();
    const caseStatus = (await fetch('/api/tickets/' + id)).status;
    const demoStatus = (await fetch('/api/orders/demo', {
      method:'POST',headers:{'content-type':'application/json'},body:'{}',
    })).status;
    return { orders: orderList.orders.length, caseStatus, demoStatus };
  }, active[0].id);
  assert.deepEqual(isolation, { orders: 0, caseStatus: 404, demoStatus: 403 });
  const merchant = await login(base, 'merchant', process.env.MERCHANT_PASSWORD);
  await merchant.goto(base + '/#tickets/' + active[0].id);
  await merchant.locator('[data-decision]').waitFor();
  assert.deepEqual(pageErrors, []);
  console.log('PASS · HTTPS 反代、真实浏览器 ' + browser.version() + '、Secure/HttpOnly 会话、私有顾客开通、订单幂等导入、工单申报、跨顾客隔离、商家可复核、演示入口关闭。');
} finally {
  await browser?.close();
  if (proxy) await new Promise(ok => proxy.close(ok));
  await app?.close();
  await temporary?.close();
  await rm(workspace, {recursive: true, force: true});
}

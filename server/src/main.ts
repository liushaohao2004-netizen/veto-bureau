import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { openDatabase } from './db.ts';

const dev = process.argv.includes('--dev') && process.env.NODE_ENV !== 'production';
const hostname = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 无效');

function signingKey() {
  const path = process.env.SIGNING_KEY_PATH;
  if (path) {
    try { return createPrivateKey(readFileSync(path)); }
    catch { throw new Error('无法读取签名私钥，请检查 SIGNING_KEY_PATH'); }
  }
  if (!dev) throw new Error('正式服务必须配置 SIGNING_KEY_PATH');
  console.warn('开发模式使用临时签名密钥，重启后公钥会改变。');
  return generateKeyPairSync('ed25519').privateKey;
}

process.umask(0o077);
const key = signingKey();
const db = openDatabase();
const app = createApp(db, key);
const server = serve({ fetch: app.fetch, hostname, port }, info => {
  console.log('剁手审批局服务已启动 ' + hostname + ':' + info.port);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => db.close()));
}

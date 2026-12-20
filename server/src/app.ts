import { createPublicKey, type KeyObject } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { fields, parseInput, RequestError, text, type Environment } from './input.ts';
import { hash, randomCode, startSession } from './identity.ts';
import { friendRoutes } from './friends.ts';
import { codeRoutes } from './codes.ts';
import { approvalRoutes } from './approvals.ts';

export function createApp(db: DatabaseSync, signingKey: KeyObject) {
  if (signingKey.type !== 'private' || signingKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('请配置 Ed25519 签名私钥');
  }
  const publicKey = createPublicKey(signingKey).export({ format: 'jwk' }).x!;
  const app = new Hono<Environment>();
  app.onError((error, c) => error instanceof RequestError
    ? c.json({ error: error.message }, error.status)
    : c.json({ error: '服务暂时不可用，请稍后重试' }, 500));
  app.notFound(c => c.json({ error: '没有此接口' }, 404));
  app.get('/health', parseInput, c => c.json({ ok: true }));

  app.use('/v1/*', bodyLimit({
    maxSize: 256 * 1024,
    onError: c => c.json({ error: '请求过大，请缩小配图' }, 413),
  }), parseInput);
  app.post('/v1/auth/bootstrap', c => {
    fields(c);
    return c.json(startSession(db, publicKey));
  });
  app.post('/v1/auth/recover', c => {
    const code = text(fields(c, 'recovery_code').recovery_code, 64, true);
    return c.json(startSession(db, publicKey, code));
  });
  app.use('/v1/*', async (c, next) => {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1];
    const id = token && db.prepare('SELECT user_id FROM users WHERE token_hash=?').get(hash(token))?.user_id;
    if (typeof id !== 'string' || !id) throw new RequestError(401, '登录已失效，请恢复账号');
    c.set('userId', id);
    await next();
  });
  app.post('/v1/auth/rotate-recovery', c => {
    fields(c);
    const recovery_code = randomCode();
    db.prepare('UPDATE users SET recovery_hash=? WHERE user_id=?').run(hash(recovery_code), c.var.userId);
    return c.json({ recovery_code });
  });
  app.patch('/v1/users/me', c => {
    const nickname = text(fields(c, 'nickname').nickname, 16, true);
    return c.json(db.prepare('UPDATE users SET nickname=? WHERE user_id=? RETURNING user_id,code,nickname,avatar')
      .get(nickname, c.var.userId));
  });
  friendRoutes(app, db);
  codeRoutes(app, db, signingKey, publicKey);
  approvalRoutes(app, db);
  return app;
}

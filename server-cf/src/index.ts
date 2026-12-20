import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { fields, parseInput, RequestError, text, type Environment } from './input.ts';
import { hash, randomCode, startSession } from './identity.ts';
import { signer } from './signing.ts';
import { friendRoutes } from './friends.ts';
import { codeRoutes } from './codes.ts';
import { approvalRoutes } from './approvals.ts';

const app = new Hono<Environment>();
app.onError((error, c) => error instanceof RequestError
  ? c.json({ error: error.message }, error.status)
  : c.json({ error: '服务暂时不可用，请稍后重试' }, 500));
app.notFound(c => c.json({ error: '没有此接口' }, 404));
app.get('/health', parseInput, c => c.json({ ok: true }));
app.use('/v1/*', bodyLimit({
  maxSize: 256 * 1024,
  onError: c => c.json({ error: '请求过大，请缩小配图' }, 413, { 'Cache-Control': 'no-store' }),
}), parseInput);

app.post('/v1/auth/bootstrap', async c => {
  fields(c);
  return c.json(await startSession(c.env.DB, signer(c.env.ENTITLEMENT_SIGNING_SEED).public_key));
});
app.post('/v1/auth/recover', async c => {
  const code = text(fields(c, 'recovery_code').recovery_code, 64, true);
  return c.json(await startSession(c.env.DB, signer(c.env.ENTITLEMENT_SIGNING_SEED).public_key, code));
});

const expired = () => new RequestError(401, '登录已失效，请恢复账号');
app.use('/v1/*', async (c, next) => {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1];
  if (!token) throw expired();
  const digest = await hash(token);
  const id = await c.env.DB.prepare('SELECT user_id FROM users WHERE token_hash=?').bind(digest).first<string>('user_id');
  if (!id) throw expired();
  c.set('userId', id);
  c.set('tokenHash', digest);
  await next();
});
app.post('/v1/auth/rotate-recovery', async c => {
  fields(c);
  const recovery_code = randomCode();
  const result = await c.env.DB.prepare('UPDATE users SET recovery_hash=? WHERE user_id=? AND token_hash=?')
    .bind(await hash(recovery_code), c.var.userId, c.var.tokenHash).run();
  if (!result.meta.changes) throw expired();
  return c.json({ recovery_code });
});
app.patch('/v1/users/me', async c => {
  const nickname = text(fields(c, 'nickname').nickname, 16, true);
  return c.json(await c.env.DB.prepare('UPDATE users SET nickname=? WHERE user_id=? RETURNING user_id,code,nickname,avatar')
    .bind(nickname, c.var.userId).first());
});

friendRoutes(app);
codeRoutes(app);
approvalRoutes(app);
export default app;

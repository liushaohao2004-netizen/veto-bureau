import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { timingSafeEqual } from 'hono/utils/buffer';

type Env = { Bindings: { DB: D1Database; VB_BRIDGE_SECRET: string } };
const app = new Hono<Env>();
app.onError((_, c) => c.body(null, 503, { 'Cache-Control': 'no-store' }));
app.notFound(c => c.body(null, 404));
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  const url = new URL(c.req.url);
  const secret = c.env.VB_BRIDGE_SECRET;
  const supplied = /^Bearer ([\w-]{43})$/.exec(c.req.header('Authorization') ?? '')?.[1];
  if (url.protocol !== 'https:' || !supplied || typeof secret !== 'string' || !/^[\w-]{43}$/.test(secret)
    || !(await timingSafeEqual(secret, supplied))) return c.body(null, 401);
  if (url.search) return c.body(null, 400);
  await next();
});

app.on('POST', ['/status', '/claim'], bodyLimit({
  maxSize: 1024, onError: c => c.body(null, 413),
}), async c => {
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')) return c.body(null, 400);
  const data = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return c.body(null, 400);
  const { user_id: id, code_hash: hash } = data;
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) {
    return c.body(null, 400);
  }
  const fields = Object.keys(data).length;
  if (c.req.path === '/status') {
    if (fields !== 1) return c.body(null, 400);
    const row = await c.env.DB.prepare('SELECT 1 FROM entitlements WHERE user_id=? AND lifetime=1')
      .bind(id).first();
    return c.json({ lifetime: !!row });
  }
  if (fields !== 2 || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return c.body(null, 400);
  return c.json({ status: await claim(c.env.DB, id, hash) });
});

async function claim(db: D1Database, id: string, hash: string) {
  const now = Date.now();
  const [, updated,, snapshot] = await db.batch<{ status: string; redeemed_by_user_id: string | null }>([
    // Satisfy the original foreign keys only for a claimable code. Neither the code nor
    // the 64-character sentinels can match a legacy work ID or a SHA-256 hex digest.
    db.prepare(`
      INSERT INTO users(user_id,code,nickname,avatar,token_hash,recovery_hash)
      SELECT ?, 'TCB:' || ?, '腾讯云工号', 'sage',
        '!!' || lower(hex(randomblob(31))), '!!' || lower(hex(randomblob(31)))
      WHERE EXISTS (SELECT 1 FROM redemption_codes WHERE code_hash=? AND status='unused')
      ON CONFLICT(user_id) DO NOTHING
    `).bind(id, id, hash),
    db.prepare(`
      UPDATE redemption_codes SET status='used', redeemed_by_user_id=?, redeemed_ms=?
      WHERE code_hash=? AND status='unused'
    `).bind(id, now, hash),
    db.prepare(`
      INSERT INTO entitlements(user_id,lifetime,granted_ms)
      SELECT redeemed_by_user_id,1,redeemed_ms FROM redemption_codes
      WHERE code_hash=? AND status='used' AND redeemed_by_user_id=?
      ON CONFLICT(user_id) DO NOTHING
    `).bind(hash, id),
    db.prepare('SELECT status,redeemed_by_user_id FROM redemption_codes WHERE code_hash=?').bind(hash),
  ]);
  if (updated!.meta.changes === 1) return 'granted';
  const row = snapshot!.results[0];
  if (row?.status !== 'used') return 'invalid';
  return row.redeemed_by_user_id === id ? 'already_owned' : 'code_used_by_other';
}

export default app;

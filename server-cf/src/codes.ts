import type { Hono } from 'hono';
import { hash } from './identity.ts';
import { fields, check, type Environment } from './input.ts';
import { signer } from './signing.ts';

async function redeem(db: D1Database, userId: string, digest: string) {
  const now = Date.now();
  // D1 commits both statements together. A retry can repair this owner's entitlement only.
  const [claim] = await db.batch([
    db.prepare(`
      UPDATE redemption_codes SET status='used', redeemed_by_user_id=?, redeemed_ms=?
      WHERE code_hash=? AND status='unused'
    `).bind(userId, now, digest),
    db.prepare(`
      INSERT INTO entitlements(user_id,lifetime,granted_ms)
      SELECT ?,1,? WHERE EXISTS (
        SELECT 1 FROM redemption_codes WHERE code_hash=? AND status='used' AND redeemed_by_user_id=?
      ) ON CONFLICT(user_id) DO NOTHING
    `).bind(userId, now, digest, userId),
  ]);
  if (claim!.meta.changes === 1) return 'granted';
  const row = await db.prepare('SELECT status,redeemed_by_user_id FROM redemption_codes WHERE code_hash=?')
    .bind(digest).first();
  if (row?.status !== 'used') return 'invalid';
  return row.redeemed_by_user_id === userId ? 'already_owned' : 'code_used_by_other';
}

export function codeRoutes(app: Hono<Environment>) {
  app.get('/v1/entitlements', async c => {
    const row = await c.env.DB.prepare('SELECT 1 FROM entitlements WHERE user_id=? AND lifetime=1')
      .bind(c.var.userId).first();
    return c.json(signer(c.env.ENTITLEMENT_SIGNING_SEED).entitlement(c.var.userId, !!row));
  });
  app.post('/v1/redeem', async c => {
    const { code } = fields(c, 'code');
    check(typeof code === 'string' && code.length <= 192);
    let normalized = code.replace(/\s/g, '').replace(/[－—–]/g, '-').toUpperCase();
    if (/^DS2[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{24}$/.test(normalized)) {
      normalized = 'DS2-' + normalized.slice(3).match(/.{6}/g)!.join('-');
    }
    // Reject a missing or malformed secret before making any changes.
    const key = signer(c.env.ENTITLEMENT_SIGNING_SEED);
    const status = await redeem(c.env.DB, c.var.userId, await hash(normalized));
    if (status === 'invalid' || status === 'code_used_by_other') return c.json({ status });
    return c.json({ status, ...key.entitlement(c.var.userId, true) });
  });
}

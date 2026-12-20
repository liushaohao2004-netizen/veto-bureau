import { sign, type KeyObject } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { transaction } from './db.ts';
import { hash, randomCode } from './identity.ts';
import { fields, check, type Environment } from './input.ts';

type Batch = { channel: 'XHS' | 'KOL' | 'GIFT'; campaign: string; count: number };

export function issueCodes(db: DatabaseSync, { channel, campaign, count }: Batch,
  exportBatch?: (codes: string[]) => void) {
  check(['XHS', 'KOL', 'GIFT'].includes(channel)
    && typeof campaign === 'string' && /^[\p{L}\p{N}._-]{1,64}$/u.test(campaign)
    && Number.isInteger(count) && count > 0 && count <= 10000, '发码参数有误');
  return transaction(db, () => {
    const write = db.prepare('INSERT INTO redemption_codes(code_hash,channel,campaign) VALUES(?,?,?)');
    const codes = Array.from({ length: count }, () => {
      const code = 'DS2-' + randomCode();
      write.run(hash(code), channel, campaign);
      return code;
    });
    exportBatch?.(codes);
    return codes;
  });
}

export function hasLifetime(db: DatabaseSync, userId: string) {
  return !!db.prepare('SELECT 1 FROM entitlements WHERE user_id=? AND lifetime=1').get(userId);
}

function redeem(db: DatabaseSync, userId: string, digest: string) {
  return transaction(db, () => {
    const now = Date.now();
    const claim = db.prepare(`
      UPDATE redemption_codes SET status='used', redeemed_by_user_id=?, redeemed_ms=?
      WHERE code_hash=? AND status='unused'
    `).run(userId, now, digest);
    if (claim.changes !== 1) {
      const row = db.prepare('SELECT status,redeemed_by_user_id FROM redemption_codes WHERE code_hash=?').get(digest);
      if (row?.status !== 'used') return 'invalid';
      if (row.redeemed_by_user_id !== userId) return 'code_used_by_other';
    }
    db.prepare(`
      INSERT INTO entitlements(user_id,lifetime,granted_ms) VALUES(?,1,?)
      ON CONFLICT(user_id) DO NOTHING
    `).run(userId, now);
    return claim.changes ? 'granted' : 'already_owned';
  });
}

export function codeRoutes(app: Hono<Environment>, db: DatabaseSync, key: KeyObject, public_key: string) {
  function entitlement(user_id: string) {
    const lifetime = hasLifetime(db, user_id);
    const signature = lifetime
      ? sign(null, Buffer.from('veto-bureau:lifetime:v1:' + user_id), key).toString('base64url')
      : null;
    return { user_id, lifetime, signature, public_key };
  }

  app.get('/v1/entitlements', c => c.json(entitlement(c.var.userId)));
  app.post('/v1/redeem', c => {
    const { code } = fields(c, 'code');
    check(typeof code === 'string' && code.length <= 192);
    let normalized = code.replace(/\s/g, '').replace(/[－—–]/g, '-').toUpperCase();
    if (/^DS2[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{24}$/.test(normalized)) {
      normalized = 'DS2-' + normalized.slice(3).match(/.{6}/g)!.join('-');
    }
    const status = redeem(db, c.var.userId, hash(normalized));
    if (status === 'invalid' || status === 'code_used_by_other') return c.json({ status });
    return c.json({ status, ...entitlement(c.var.userId) });
  });
}

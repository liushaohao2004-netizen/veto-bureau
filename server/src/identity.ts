import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';
import { check, RequestError } from './input.ts';

const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const avatars = ['sage', 'clay', 'dusk', 'plum', 'straw', 'olive'];

function randomPart() {
  return Array.from(randomBytes(6), n => alphabet[n & 31]).join('');
}

export function randomCode() {
  return Array.from({ length: 4 }, randomPart).join('-');
}

export function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function employeeCode(input: unknown) {
  check(typeof input === 'string' && /^DS-[2-9A-HJ-NP-Z]{6}$/i.test(input), '请输入完整工号');
  return input.toUpperCase();
}

export function startSession(db: DatabaseSync, public_key: string, recovery?: string) {
  const token = randomBytes(32).toString('base64url');
  const recovery_code = randomCode();
  return transaction(db, () => {
    if (recovery !== undefined) {
      const profile = db.prepare(
        'UPDATE users SET token_hash=?, recovery_hash=? WHERE recovery_hash=? RETURNING user_id,code,nickname,avatar'
      ).get(hash(token), hash(recovery_code), hash(recovery.toUpperCase()));
      if (!profile) throw new RequestError(401, '恢复码无效或已更换');
      return { ...profile, token, recovery_code, public_key };
    }
    let code;
    do { code = 'DS-' + randomPart(); }
    while (db.prepare('SELECT 1 FROM users WHERE code=?').get(code));
    const user_id = randomUUID();
    const nickname = '审批员' + code.slice(-2);
    const avatar = avatars[randomInt(avatars.length)]!;
    db.prepare('INSERT INTO users(user_id,code,nickname,avatar,token_hash,recovery_hash) VALUES(?,?,?,?,?,?)')
      .run(user_id, code, nickname, avatar, hash(token), hash(recovery_code));
    return { user_id, code, nickname, avatar, token, recovery_code, public_key };
  });
}

import { check, RequestError } from './input.ts';
import { base64url } from './signing.ts';

const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const avatars = ['sage', 'clay', 'dusk', 'plum', 'straw', 'olive'];

function randomPart() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), n => alphabet[n & 31]).join('');
}

export function randomCode() {
  return Array.from({ length: 4 }, randomPart).join('-');
}

export async function hash(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

export function employeeCode(input: unknown) {
  check(typeof input === 'string' && /^DS-[2-9A-HJ-NP-Z]{6}$/i.test(input), '请输入完整工号');
  return input.toUpperCase();
}

export async function startSession(db: D1Database, public_key: string, recovery?: string) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const recovery_code = randomCode();
  const [tokenHash, recoveryHash] = await Promise.all([hash(token), hash(recovery_code)]);
  if (recovery !== undefined) {
    const profile = await db.prepare(
      'UPDATE users SET token_hash=?, recovery_hash=? WHERE recovery_hash=? RETURNING user_id,code,nickname,avatar'
    ).bind(tokenHash, recoveryHash, await hash(recovery.toUpperCase())).first();
    if (!profile) throw new RequestError(401, '恢复码无效或已更换');
    return { ...profile, token, recovery_code, public_key };
  }
  // Uniqueness is decided at insertion, including concurrent bootstraps.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = 'DS-' + randomPart();
    const user_id = crypto.randomUUID();
    const nickname = '审批员' + code.slice(-2);
    const avatar = avatars[crypto.getRandomValues(new Uint32Array(1))[0]! % avatars.length]!;
    const result = await db.prepare(
      'INSERT INTO users(user_id,code,nickname,avatar,token_hash,recovery_hash) VALUES(?,?,?,?,?,?) ON CONFLICT(code) DO NOTHING'
    ).bind(user_id, code, nickname, avatar, tokenHash, recoveryHash).run();
    if (result.meta.changes === 1) return { user_id, code, nickname, avatar, token, recovery_code, public_key };
  }
  throw new Error('无法分配工号');
}

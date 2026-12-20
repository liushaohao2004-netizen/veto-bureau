import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import bridge from '../bridge/index.ts';
import worker from '../src/index.ts';
import { D1Mock } from './d1.mjs';

const secret = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');

function setup(t) {
  const DB = new D1Mock();
  t.after(() => DB.close());
  const auth = secret();
  const env = { DB, VB_BRIDGE_SECRET: auth };
  const issue = (status = 'unused', hash = digest(secret())) => {
    DB.sqlite.prepare("INSERT INTO redemption_codes(code_hash,channel,campaign,status) VALUES(?,'GIFT','fixture',?)")
      .run(hash, status);
    return hash;
  };
  const count = table => DB.sqlite.prepare('SELECT count(*) AS n FROM ' + table).get().n;
  async function request(path, body, options = {}) {
    const response = await bridge.request((options.origin ?? 'https://bridge.test') + path, {
      method: 'POST',
      headers: {
        'content-type': options.mime ?? 'application/json',
        authorization: options.authorization ?? 'Bearer ' + auth,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }, options.env ?? env);
    assert.equal(response.status, options.http ?? 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (!response.ok) {
      assert.equal((await response.text()).length, 0);
      return;
    }
    return response.json();
  }
  const claim = (user_id, code_hash) => request('/claim', { user_id, code_hash });
  const status = user_id => request('/status', { user_id });
  return { claim, status, issue, count, request, DB };
}

test('核销桥仅接受已认证的 HTTPS 请求、固定输入和摘要', async t => {
  const { DB, issue, request, count } = setup(t);
  const body = { user_id: randomUUID(), code_hash: issue() };
  for (const options of [
    { authorization: '' }, { authorization: 'Bearer ' + secret() }, { env: { DB } },
    { env: { DB, VB_BRIDGE_SECRET: 'short' }, authorization: 'Bearer short' },
    { origin: 'http://bridge.test' },
  ]) await request('/claim', body, { ...options, http: 401 });
  for (const invalid of [
    {}, null, [], '{', { ...body, salary: 1 }, { ...body, vault_id: 'a' },
    { ...body, user_id: 123 }, { ...body, user_id: 'unknown' },
    { ...body, code_hash: 'a'.repeat(63) }, { ...body, code_hash: 'A'.repeat(64) },
  ]) await request('/claim', invalid, { http: 400 });
  await request('/claim', body, { mime: 'text/plain', http: 400 });
  await request('/status', body, { http: 400 });
  await request('/claim?x=1', body, { http: 400 });
  await request('/claim', { ...body, other: '0'.repeat(2048) }, { http: 413 });
  assert.equal(count('users'), 0);
  assert.equal(count('entitlements'), 0);
});

test('无效码、作废码不建工号；不同工号竞兑只产生一份权益和一个占位用户', async t => {
  const { DB, issue, claim, status, count } = setup(t);
  const users = Array.from({ length: 6 }, () => randomUUID());
  assert.deepEqual(await status(users[0]), { lifetime: false });
  assert.deepEqual(await claim(users[0], digest(secret())), { status: 'invalid' });
  assert.deepEqual(await claim(users[1], issue('revoked')), { status: 'invalid' });
  assert.equal(count('users'), 0);
  const hash = issue();
  const attempts = await Promise.all(users.flatMap(id => [claim(id, hash), claim(id, hash)]));
  const { redeemed_by_user_id: winner } = DB.sqlite.prepare('SELECT redeemed_by_user_id FROM redemption_codes WHERE code_hash=?').get(hash);
  assert.ok(users.includes(winner));
  assert.equal(count('users'), 1);
  assert.equal(count('entitlements'), 1);
  const placeholder = DB.sqlite.prepare('SELECT * FROM users').get();
  assert.equal(placeholder.user_id, winner);
  assert.ok(!placeholder.code.startsWith('DS-'));
  for (const column of ['token_hash', 'recovery_hash']) assert.ok(!/^[a-f0-9]{64}$/.test(placeholder[column]));
  for (const [index, user] of users.entries()) {
    const results = attempts.slice(index * 2, index * 2 + 2).map(r => r.status).sort();
    assert.deepEqual(results, user === winner ? ['already_owned', 'granted'] : ['code_used_by_other', 'code_used_by_other']);
    assert.deepEqual(await status(user), { lifetime: user === winner });
  }
});

test('原库工号和令牌不变，两版共享唯一核销结果；旧版核销后可从桥同步权益', async t => {
  const { DB, issue, claim, status, count } = setup(t);
  const env = { DB, ENTITLEMENT_SIGNING_SEED: secret() };
  const register = async () => (await worker.request('/v1/auth/bootstrap', { method: 'POST' }, env)).json();
  const redeem = async (user, code) => (await worker.request('/v1/redeem', {
    method: 'POST', headers: { authorization: 'Bearer ' + user.token, 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  }, env)).json();
  const a = await register(), b = await register();
  const before = DB.sqlite.prepare('SELECT * FROM users ORDER BY code').all();
  const code = secret().toUpperCase(), another = secret().toUpperCase();
  issue('unused', digest(code));
  issue('unused', digest(another));
  assert.deepEqual(await claim(a.user_id, digest(code)), { status: 'granted' });
  assert.equal((await redeem(a, code)).status, 'already_owned');
  assert.equal((await redeem(b, code)).status, 'code_used_by_other');
  assert.equal((await redeem(b, another)).status, 'granted');
  assert.deepEqual(await status(b.user_id), { lifetime: true });
  assert.deepEqual(await claim(a.user_id, digest(another)), { status: 'code_used_by_other' });
  assert.deepEqual(await claim(b.user_id, digest(another)), { status: 'already_owned' });
  assert.equal(count('users'), 2);
  const after = DB.sqlite.prepare('SELECT * FROM users ORDER BY code').all();
  assert.ok(JSON.stringify(before) === JSON.stringify(after));
});

test('授予权益失败时，D1 同时撤销占位用户和码状态更改', async t => {
  const { DB, issue, claim, request, count } = setup(t);
  const hash = issue(), id = randomUUID();
  DB.sqlite.exec("CREATE TRIGGER fault BEFORE INSERT ON entitlements BEGIN SELECT RAISE(ABORT, 'failure'); END;");
  await request('/claim', { user_id: id, code_hash: hash }, { http: 503 });
  assert.equal(count('users'), 0);
  assert.equal(count('entitlements'), 0);
  assert.equal(DB.sqlite.prepare('SELECT status FROM redemption_codes').get().status, 'unused');
  DB.sqlite.exec('DROP TRIGGER fault');
  assert.deepEqual(await claim(id, hash), { status: 'granted' });
});

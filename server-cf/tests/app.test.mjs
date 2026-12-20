import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { verified } from '../../src/billing/BillingProvider.ts';
import { seals } from '../../src/db/types.ts';
import app from '../src/index.ts';
import { D1Mock } from './d1.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');

function setup(t) {
  const DB = new D1Mock();
  t.after(() => DB.close());
  const { privateKey } = generateKeyPairSync('ed25519');
  const { d, x } = privateKey.export({ format: 'jwk' });
  const env = { DB, ENTITLEMENT_SIGNING_SEED: d };
  async function request(user, method, path, body, status = 200) {
    const response = await app.request('/v1' + path, {
      method,
      headers: {
        ...(user ? { authorization: 'Bearer ' + user.token } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }, env);
    assert.ok([status].flat().includes(response.status), method + ' ' + path + ' → ' + response.status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    if (response.status >= 400) assert.deepEqual(Object.keys(data), ['error']);
    return data;
  }
  const register = () => request(null, 'POST', '/auth/bootstrap', {});
  async function befriend(a, b) {
    const { id } = await request(a, 'POST', '/friends/request', { code: b.code, message: '帮忙看看' });
    await request(b, 'POST', '/friends/' + id + '/accept', {});
    return id;
  }
  return { db: DB.sqlite, env, publicKey: x, request, register, befriend };
}

test('探活与账号禁止缓存，工号、签名公钥、令牌和恢复码格式与客户端匹配', async t => {
  const { env, db, publicKey, register } = setup(t);
  const health = await app.request('/health', {}, env);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal((await app.request('/health?vault=1', {}, env)).status, 400);
  const user = await register();
  assert.match(user.code, /^DS-[2-9A-HJ-NP-Z]{6}$/);
  assert.match(user.token, /^[A-Za-z0-9_-]{43}$/);
  assert.match(user.recovery_code, /^[2-9A-HJ-NP-Z]{6}(-[2-9A-HJ-NP-Z]{6}){3}$/);
  assert.equal(user.public_key, publicKey);
  const row = db.prepare('SELECT * FROM users').get();
  assert.equal(row.token_hash, hash(user.token));
  assert.equal(row.recovery_hash, hash(user.recovery_code));
  assert.ok(!JSON.stringify(row).includes(user.token));
  assert.ok(!JSON.stringify(row).includes(user.recovery_code));
});

test('鉴权、恢复码重置与并发换机，旧码和旧会话均失效', async t => {
  const { request, register } = setup(t);
  for (const [method, path] of [
    ['POST', '/auth/rotate-recovery'], ['PATCH', '/users/me'], ['GET', '/users/lookup'],
    ['GET', '/friends'], ['POST', '/friends/request'], ['POST', '/friends/1/accept'],
    ['POST', '/friends/1/reject'], ['PATCH', '/friends/1'], ['DELETE', '/friends/1'],
    ['GET', '/approvals/inbox'], ['GET', '/approvals/sync'], ['POST', '/approvals'],
    ['POST', '/approvals/1/decide'], ['POST', '/redeem'], ['GET', '/entitlements'],
  ]) await request(null, method, path, undefined, 401);
  for (const token of ['bad', 'x'.repeat(43)]) {
    await request({ token }, 'GET', '/friends', undefined, 401);
  }
  const first = await register();
  await request(first, 'PATCH', '/users/me', { nickname: ' 出纳猫 ' });
  const rotated = await request(first, 'POST', '/auth/rotate-recovery', {});
  const recover = (recovery_code, status) => request(null, 'POST', '/auth/recover', { recovery_code }, status);
  await recover(first.recovery_code, 401);
  const attempts = await Promise.all([0, 1].map(() => recover(rotated.recovery_code.toLowerCase(), [200, 401])));
  const restored = attempts.filter(item => !item.error);
  assert.equal(restored.length, 1);
  const [second] = restored;
  assert.equal(second.user_id, first.user_id);
  assert.equal(second.code, first.code);
  assert.equal(second.nickname, '出纳猫');
  assert.ok(second.token !== first.token && second.recovery_code !== rotated.recovery_code);
  await recover(rotated.recovery_code, 401);
  await request(first, 'GET', '/friends', undefined, 401);
  await request(second, 'GET', '/friends');
});

test('精确查询只露脱敏工号、头像和昵称，申请去重，备注互不可见，解除关系校验身份', async t => {
  const { register, request, befriend } = setup(t);
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  await request(a, 'GET', '/users/lookup?code=DS-', undefined, 400);
  const lookup = await request(a, 'GET', '/users/lookup?code=' + b.code.toLowerCase());
  assert.deepEqual(lookup, { code: b.code.slice(0, 5) + '**' + b.code.slice(-2), nickname: b.nickname, avatar: b.avatar });
  await request(a, 'POST', '/friends/request', { code: a.code }, 400);
  await request(a, 'POST', '/friends/request', { code: b.code, message: '好'.repeat(21) }, 400);
  const pending = await request(a, 'POST', '/friends/request', { code: b.code, message: '好'.repeat(20) });
  await request(b, 'POST', '/friends/request', { code: a.code }, 409);
  const list = user => request(user, 'GET', '/friends');
  assert.equal((await list(a)).outgoing[0].id, pending.id);
  assert.equal((await list(b)).incoming[0].id, pending.id);
  await request(a, 'POST', '/friends/' + pending.id + '/accept', {}, 404);
  await request(c, 'POST', '/friends/' + pending.id + '/reject', {}, 404);
  await request(b, 'POST', '/friends/' + pending.id + '/reject', {});
  const id = await befriend(a, b);
  await request(a, 'POST', '/friends/request', { code: b.code }, 409);
  await request(c, 'PATCH', '/friends/' + id, { remark: '会计' }, 404);
  await request(a, 'PATCH', '/friends/' + id, { remark: '出纳' });
  await request(b, 'PATCH', '/friends/' + id, { remark: '总监' });
  assert.deepEqual((await list(a)).friends, [{
    id, user_id: b.user_id, nickname: b.nickname, code: b.code, avatar: b.avatar, remark: '出纳', message: '帮忙看看',
  }]);
  assert.equal((await list(b)).friends[0].remark, '总监');
  await request(c, 'DELETE', '/friends/' + id, undefined, 404);
  await request(b, 'DELETE', '/friends/' + id);
  assert.deepEqual(await list(a), { friends: [], outgoing: [], incoming: [] });
});

const draft = friend => ({
  client_slip_id: 'coffee_1', friend_user_id: friend.user_id, title: '咖啡机', category: 'home',
  price_fen: 129900, reason: '早起提神', created_ms: 1234,
});
const verdict = { decision: 'vetoed', seal: 'round', comment: '已有两台', angle_deg: -1.5, decided_ms: 4567 };

test('非好友不能派单，重复请求只送达一次，解除关系后仍能原样重试，只有指定人能裁决一次', async t => {
  const { register, request, befriend, db } = setup(t);
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const send = (patch = {}, status) => request(a, 'POST', '/approvals', { ...draft(b), ...patch }, status);
  await send({}, 403);
  const id = await befriend(a, b);
  const [sent, duplicate] = await Promise.all([send(), send()]);
  assert.deepEqual(duplicate, sent);
  assert.ok(sent.cloud_id && sent.updated_ms > 0);
  assert.deepEqual(sent, {
    ...draft(b), sender_id: a.user_id, sender_name: a.nickname, photo_data_url: null,
    status: 'pending', cloud_id: sent.cloud_id, updated_ms: sent.updated_ms,
  });
  const inbox = await request(b, 'GET', '/approvals/inbox');
  assert.deepEqual(inbox, { approvals: [sent], cursor: sent.updated_ms, more: false });
  assert.deepEqual((await request(c, 'GET', '/approvals/inbox')).approvals, []);
  await request(a, 'DELETE', '/friends/' + id);
  assert.deepEqual(await send(), sent);
  await send({ price_fen: 999 }, 409);
  await send({ client_slip_id: 'coffee_2' }, 403);
  const path = '/approvals/' + sent.cloud_id + '/decide';
  await request(b, 'POST', '/approvals/missing/decide', verdict, 404);
  await request(a, 'POST', path, verdict, 403);
  await request(c, 'POST', path, verdict, 403);
  for (const patch of [{ seal: 'bogus' }, { angle_deg: 7 }, { decision: 'pending' }, { hourly_fen: 99 }]) {
    await request(b, 'POST', path, { ...verdict, ...patch }, 400);
  }
  const attempts = await Promise.all(['vetoed', 'approved'].map(decision =>
    request(b, 'POST', path, { ...verdict, decision }, [200, 409])));
  assert.equal(attempts.filter(item => item.error).length, 1);
  const final = attempts.find(item => !item.error);
  assert.ok(['vetoed', 'approved'].includes(final.status));
  assert.equal(final.seal, verdict.seal);
  assert.equal(final.comment, verdict.comment);
  assert.equal(final.angle_deg, verdict.angle_deg);
  assert.equal(final.decided_ms, verdict.decided_ms);
  assert.ok(final.updated_ms > sent.updated_ms);
  await request(b, 'POST', path, verdict, 409);
  assert.throws(() => db.exec("UPDATE approvals SET comment='篡改'"), /final decision/);
  const sync = await request(a, 'GET', '/approvals/sync?since=' + inbox.cursor);
  assert.deepEqual(sync, { approvals: [final], cursor: final.updated_ms, more: false });
  assert.deepEqual((await request(a, 'GET', '/approvals/sync?since=' + sync.cursor)).approvals, []);
  assert.deepEqual(await send(), final);
});

test('拒收隐私字段、多余及重复参数、非 JSON、超长文本和超过 256 KB 的请求', async t => {
  const { register, request, befriend, db, env } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  const relation = await befriend(a, b);
  await request(null, 'POST', '/auth/bootstrap', { monthly_fen: 1 }, 400);
  await request(a, 'DELETE', '/friends/' + relation, { salary: 1 }, 400);
  await request(a, 'PATCH', '/users/me', { nickname: '出纳', vault: {} }, 400);
  await request(a, 'POST', '/redeem', { code: '', saved: 1 }, 400);
  for (const path of [
    '/friends?hourly_fen=1', '/users/lookup?code=' + a.code + '&code=' + b.code,
    '/approvals/inbox?since=1&since=1', '/approvals/sync?since=-1', '/approvals/sync?since=0&ledger=1',
  ]) await request(a, 'GET', path, undefined, 400);
  for (const patch of [
    { monthly_fen: 1 }, { hourly_fen: 2 }, { saved: 3 }, { vault_id: '4' }, { slips: [] },
    { price_fen: 1.5 }, { title: '   ' }, { title: '超'.repeat(61) }, { reason: '一\n二' },
    { reason: { salary: 1 } }, { reason: '长'.repeat(121) }, { category: 'invalid' }, { created_ms: -1 },
  ]) await request(a, 'POST', '/approvals', { ...draft(b), ...patch }, 400);
  await request(a, 'POST', '/approvals', { ...draft(b), title: '超'.repeat(90000) }, 413);
  for (const [type, body] of [['application/json', '{'], ['text/plain', '{}'], ['application/json', '[]']]) {
    const response = await app.request('/v1/auth/bootstrap', {
      method: 'POST', headers: { 'content-type': type }, body,
    }, env);
    assert.equal(response.status, 400);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM approvals').get().n, 0);
});

test('JPEG 头尾、标准 Base64 和 180 KB 解码上限，只有收件人能下载配图', async t => {
  const { request, register, befriend } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(a, b);
  const encode = bytes => 'data:image/jpeg;base64,' + bytes.toString('base64');
  const bytes = Buffer.alloc(180 * 1024);
  bytes.set([255, 216, 255]);
  bytes.set([255, 217], bytes.length - 2);
  const photo = encode(bytes);
  const send = (photo_data_url, status) => request(a, 'POST', '/approvals', { ...draft(b), photo_data_url }, status);
  for (const data of [
    photo.replace('jpeg', 'png'), photo + ' ', photo + '@', encode(bytes.subarray(1)), encode(bytes.subarray(0, -1)),
    encode(Buffer.concat([bytes, bytes.subarray(-2)])),
  ]) await send(data, 400);
  const sent = await send(photo);
  assert.equal(sent.photo_data_url, null);
  assert.deepEqual(await send(photo), sent);
  await send(null, 409);
  const inbox = await request(b, 'GET', '/approvals/inbox');
  assert.ok(inbox.approvals[0].photo_data_url === photo);
  assert.equal((await request(a, 'GET', '/approvals/sync')).approvals[0].photo_data_url, null);
});

function issue(db, mark = 'A', status = 'unused') {
  const code = 'DS2-' + Array(4).fill(mark.repeat(6)).join('-');
  db.prepare("INSERT INTO redemption_codes(code_hash,channel,campaign,status) VALUES(?,'GIFT','test',?)")
    .run(hash(code), status);
  return code;
}

test('非会员只能用两枚章，入编可用全部 20 枚。同毫秒并发派单和裁决，双方分页不漏不重', async t => {
  const { request, register, befriend, db } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(b, a);
  assert.equal(seals.length, 20);
  const now = 123456789;
  t.mock.method(Date, 'now', () => now);
  const send = client_slip_id => request(a, 'POST', '/approvals', { ...draft(b), client_slip_id });
  const decide = (item, seal, status) => request(b, 'POST', '/approvals/' + item.cloud_id + '/decide',
    { ...verdict, decision: 'approved', seal }, status);
  const ordered = rows => rows.sort((x, y) => x.updated_ms - y.updated_ms);
  const sent = ordered(await Promise.all(seals.map(send)));
  const readPages = async (user, endpoint, since, expected) => {
    const page = cursor => request(user, 'GET', '/approvals/' + endpoint + '?since=' + cursor);
    const first = await page(since);
    assert.deepEqual(first, { approvals: expected.slice(0, 12), cursor: since + 12, more: true });
    const next = await page(first.cursor);
    assert.deepEqual(next, { approvals: expected.slice(12), cursor: since + 20, more: false });
    assert.deepEqual(await page(next.cursor), { approvals: [], cursor: next.cursor, more: false });
  };
  await readPages(b, 'inbox', now - 1, sent);
  await readPages(a, 'sync', now - 1, sent);
  for (const seal of seals.filter(key => key !== 'standard' && key !== 'round')) {
    await decide(sent[0], seal, 403);
  }
  let cursor = sent.at(-1).updated_ms;
  for (const key of ['standard', 'round']) {
    const free = await decide(await send('free_' + key), key);
    assert.equal(free.updated_ms, cursor + 2);
    cursor = free.updated_ms;
  }
  const code = issue(db);
  await request(b, 'POST', '/redeem', { code });
  const final = ordered(await Promise.all(sent.map(item => decide(item, item.client_slip_id))));
  assert.ok(final.every(item => item.status === 'approved' && item.seal === item.client_slip_id));
  await readPages(a, 'sync', cursor, final);
  await readPages(b, 'inbox', cursor, final);
});

test('同码并发核销只授权一人，客户端 verified 直接验签，换机保留终身权益与好友', async t => {
  const { request, register, befriend, db, publicKey } = setup(t);
  const users = await Promise.all(Array.from({ length: 6 }, register));
  const code = issue(db);
  const redeem = user => request(user, 'POST', '/redeem', { code });
  const attempts = await Promise.all(users.flatMap(user => [redeem(user), redeem(user)]));
  assert.equal(attempts.filter(r => r.status === 'granted').length, 1);
  assert.equal(attempts.filter(r => r.status === 'already_owned').length, 1);
  const grant = attempts.find(r => r.status === 'granted');
  const owner = users.find(user => user.user_id === grant.user_id);
  assert.ok(owner);
  assert.equal(grant.public_key, publicKey);
  assert.equal(grant.lifetime, true);
  assert.match(grant.signature, /^[A-Za-z0-9_-]{86}$/);
  assert.ok(verified(owner.user_id, grant.signature, publicKey));
  for (const [i, user] of users.entries()) {
    if (user === owner) continue;
    for (const reply of attempts.slice(i * 2, i * 2 + 2)) assert.deepEqual(reply, { status: 'code_used_by_other' });
    assert.equal(verified(user.user_id, grant.signature, publicKey), false);
    assert.deepEqual(await request(user, 'GET', '/entitlements'), {
      user_id: user.user_id, lifetime: false, public_key: publicKey, signature: null,
    });
  }
  assert.equal(db.prepare('SELECT redeemed_by_user_id FROM redemption_codes').get().redeemed_by_user_id, owner.user_id);
  assert.deepEqual(db.prepare('SELECT user_id FROM entitlements').all().map(r => r.user_id), [owner.user_id]);
  const friend = users.find(user => user !== owner);
  await befriend(owner, friend);
  const restored = await request(null, 'POST', '/auth/recover', { recovery_code: owner.recovery_code });
  const proof = await request(restored, 'GET', '/entitlements');
  assert.deepEqual({ ...proof, status: 'granted' }, grant);
  assert.ok(verified(restored.user_id, proof.signature, restored.public_key));
  assert.equal((await request(restored, 'GET', '/friends')).friends[0].user_id, friend.user_id);
});

test('无横杠、全角横杠、长短横线、空白和小写归一，错码与作废码无效', async t => {
  const { request, register, db } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  const redeem = (user, code) => request(user, 'POST', '/redeem', { code });
  assert.deepEqual(await redeem(a, issue(db, 'Z', 'revoked')), { status: 'invalid' });
  assert.deepEqual(await redeem(a, 'wrong'), { status: 'invalid' });
  for (const [index, dash] of ['', '－', '—', '–'].entries()) {
    const code = issue(db, 'ABCD'[index]);
    const typed = code.toLowerCase().replaceAll('-', '　' + dash + '\t');
    assert.equal((await redeem(a, typed)).status, 'granted');
    assert.equal((await redeem(a, code)).status, 'already_owned');
    assert.equal((await redeem(b, code.replaceAll('-', ''))).status, 'code_used_by_other');
    assert.equal((await redeem(b, code.replace('-', ''))).status, 'invalid');
  }
  assert.equal(db.prepare("SELECT count(*) n FROM redemption_codes WHERE status='used'").get().n, 4);
  assert.equal(db.prepare('SELECT count(*) n FROM entitlements').get().n, 1);
});

test('权益写入中断会回滚核销，恢复后可重试，数据库错误不外泄', async t => {
  const { request, register, db } = setup(t);
  const user = await register();
  const code = issue(db);
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON entitlements BEGIN SELECT RAISE(ABORT,'simulated fault'); END");
  const result = await request(user, 'POST', '/redeem', { code }, 500);
  assert.ok(!result.error.includes('simulated fault'));
  const row = db.prepare('SELECT * FROM redemption_codes').get();
  assert.equal(row.status, 'unused');
  assert.equal(row.redeemed_by_user_id, null);
  assert.equal(row.redeemed_ms, null);
  db.exec('DROP TRIGGER stop');
  assert.equal((await request(user, 'POST', '/redeem', { code })).status, 'granted');
});

test('签名配置缺失、长度错误或编码不规范时拒绝建号、换机与核销，恢复配置后仍能领取', async t => {
  const { request, register, env, db } = setup(t);
  const user = await register();
  const seed = env.ENTITLEMENT_SIGNING_SEED;
  const code = issue(db);
  for (const invalid of [undefined, 'short', 'x'.repeat(43)]) {
    env.ENTITLEMENT_SIGNING_SEED = invalid;
    await request(null, 'POST', '/auth/bootstrap', {}, 500);
    await request(null, 'POST', '/auth/recover', { recovery_code: user.recovery_code }, 500);
    await request(user, 'POST', '/redeem', { code }, 500);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  assert.equal(db.prepare('SELECT status FROM redemption_codes').get().status, 'unused');
  env.ENTITLEMENT_SIGNING_SEED = seed;
  assert.equal((await request(user, 'POST', '/redeem', { code })).status, 'granted');
});

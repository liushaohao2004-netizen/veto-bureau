import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { verified } from '../../src/billing/BillingProvider.ts';
import { seals } from '../../src/db/types.ts';
import { createApp } from '../src/app.ts';

const { privateKey } = generateKeyPairSync('ed25519');
const { d: seed, x: publicKey } = privateKey.export({ format: 'jwk' });
const hash = value => createHash('sha256').update(value).digest('hex');
const db = new PGlite();
const proof = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }).d;
const run = async (action, args, key = proof) => {
  const { rows } = await db.query('SELECT public.veto_bureau_preview($1,$2,$3) AS reply', [key, action, JSON.stringify(args)]);
  return rows[0].reply;
};
const app = createApp(run, seed);

before(async () => {
  // The same environment may already have an unrelated project's users.
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE TABLE public.users (name text); INSERT INTO public.users VALUES ('原项目')");
  const sql = ['0001_init','0002_rpc'].map(file =>
    readFileSync(new URL('../migrations/' + file + '.sql', import.meta.url), 'utf8')).join('\n');
  await db.exec('DO $install$ BEGIN\n' + sql + '\nEND $install$;');
  await db.query('INSERT INTO veto_bureau.rpc_access(digest) VALUES ($1)',[hash(proof)]);
});
after(() => db.close());

test('普通访问不能直接读表或绕过专属服务凭据', async () => {
  await db.exec('SET ROLE anon');
  try {
    await assert.rejects(db.query('SELECT user_id FROM veto_bureau.users'), { code: '42501' });
    await assert.rejects(run('register', {}, 'invalid'), { code: '42501' });
    await assert.rejects(run('register', {}, null), { code: '42501' });
    assert.deepEqual(await run('SELECT 1', {}), { error: 'expired' });
    assert.equal((await app.request('/v1/auth/bootstrap', { method: 'POST' })).status, 200);
  } finally {
    await db.exec('RESET ROLE');
  }
});

test('到期只暂停审批局专用入口，不清除数据', async () => {
  const { rows: [previous] } = await db.query('SELECT valid_until FROM veto_bureau.rpc_access');
  assert.ok(previous.valid_until > new Date());
  try {
    await db.exec("UPDATE veto_bureau.rpc_access SET valid_until=now()-interval '1 minute'");
    await assert.rejects(run('friends', {}), { code: '42501' });
    assert.deepEqual((await db.query('SELECT * FROM public.users')).rows, [{ name: '原项目' }]);
  } finally {
    await db.query('UPDATE veto_bureau.rpc_access SET valid_until=$1', [previous.valid_until]);
  }
});

async function request(user, method, path, body, expected = 200) {
  const response = await app.request('/v1' + path, {
    method,
    headers: {
      ...(user && { authorization: 'Bearer ' + user.token }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: JSON.stringify(body),
  });
  assert.ok([expected].flat().includes(response.status), method + ' ' + path.split('?')[0] + ' → ' + response.status);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  if (response.status >= 400) assert.deepEqual(Object.keys(data), ['error']);
  return data;
}

const register = () => request(null, 'POST', '/auth/bootstrap', {});
const get = (user, path, status) => request(user, 'GET', path, undefined, status);
const post = (user, path, body, status) => request(user, 'POST', path, body, status);

test('探活、独立命名空间和账号凭证摘要', async () => {
  const health = await app.request('/health');
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await app.request('/health?ledger=1')).status, 400);
  const user = await register();
  assert.match(user.code, /^DS-[2-9A-HJ-NP-Z]{6}$/);
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(user.token));
  assert.ok(/^[2-9A-HJ-NP-Z]{6}(-[2-9A-HJ-NP-Z]{6}){3}$/.test(user.recovery_code));
  assert.ok(user.public_key === publicKey);
  const { rows: [row] } = await db.query('SELECT * FROM veto_bureau.users WHERE user_id=$1', [user.user_id]);
  assert.ok(row.token_hash === hash(user.token) && row.recovery_hash === hash(user.recovery_code));
  assert.ok(!JSON.stringify(row).includes(user.token) && !JSON.stringify(row).includes(user.recovery_code));
  assert.deepEqual((await db.query('SELECT * FROM public.users')).rows, [{ name: '原项目' }]);
  for (const role of ['anon', 'authenticated']) {
    const { rows } = await db.query("SELECT has_schema_privilege($1, 'veto_bureau', 'USAGE') AS can_access", [role]);
    assert.equal(rows[0].can_access, false);
  }
});

test('受保护接口要求有效令牌，轮换恢复码后同一恢复码只能成功一次', async () => {
  for (const [method, path] of [
    ['POST', '/auth/rotate-recovery'], ['PATCH', '/users/me'], ['GET', '/users/lookup'],
    ['GET', '/friends'], ['POST', '/friends/request'], ['POST', '/friends/1/accept'],
    ['POST', '/friends/1/reject'], ['PATCH', '/friends/1'], ['DELETE', '/friends/1'],
    ['POST', '/approvals'], ['GET', '/approvals/inbox'], ['GET', '/approvals/sync'],
    ['POST', '/approvals/1/decide'], ['POST', '/redeem'], ['GET', '/entitlements'],
  ]) await request(null, method, path, undefined, 401);
  await get({ token: 'x'.repeat(43) }, '/friends', 401);
  const old = await register();
  await request(old, 'PATCH', '/users/me', { nickname: ' 出纳猫 ' });
  const rotated = await post(old, '/auth/rotate-recovery', {});
  const recover = (recovery_code, status) => post(null, '/auth/recover', { recovery_code }, status);
  await recover(old.recovery_code, 401);
  const attempts = await Promise.all([0, 1].map(() => recover(rotated.recovery_code.toLowerCase(), [200, 401])));
  const successes = attempts.filter(row => !row.error);
  assert.equal(successes.length, 1);
  const [user] = successes;
  assert.equal(user.user_id, old.user_id);
  assert.equal(user.code, old.code);
  assert.equal(user.nickname, '出纳猫');
  assert.ok(user.token !== old.token && user.recovery_code !== rotated.recovery_code);
  await recover(rotated.recovery_code, 401);
  await get(old, '/friends', 401);
  await get(user, '/friends');
});

async function befriend(a, b) {
  const { id } = await post(a, '/friends/request', { code: b.code, message: '请帮忙' });
  await post(b, '/friends/' + id + '/accept', {});
  return id;
}

test('工号查找脱敏，申请防重复，双方备注隔离，只有参与者能解除', async () => {
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const friends = user => get(user, '/friends');
  await get(a, '/users/lookup?code=DS-', 400);
  assert.deepEqual(await get(a, '/users/lookup?code=' + b.code.toLowerCase()), {
    code: b.code.slice(0, 5) + '**' + b.code.slice(-2), nickname: b.nickname, avatar: b.avatar,
  });
  await post(a, '/friends/request', { code: a.code }, 400);
  await post(a, '/friends/request', { code: b.code, message: '字'.repeat(21) }, 400);
  const pending = await post(a, '/friends/request', { code: b.code, message: '字'.repeat(20) });
  await post(b, '/friends/request', { code: a.code }, 409);
  assert.equal((await friends(a)).outgoing[0].id, pending.id);
  assert.equal((await friends(b)).incoming[0].id, pending.id);
  await post(a, '/friends/' + pending.id + '/accept', {}, 404);
  await post(c, '/friends/' + pending.id + '/reject', {}, 404);
  await post(b, '/friends/' + pending.id + '/reject', {});
  const id = await befriend(a, b);
  await post(a, '/friends/request', { code: b.code }, 409);
  const path = '/friends/' + id;
  await request(c, 'PATCH', path, { remark: '旁观' }, 404);
  await request(a, 'PATCH', path, { remark: '出纳' });
  await request(b, 'PATCH', path, { remark: '总监' });
  assert.deepEqual((await friends(a)).friends, [{
    id, user_id: b.user_id, code: b.code, nickname: b.nickname, avatar: b.avatar, message: '请帮忙', remark: '出纳',
  }]);
  assert.equal((await friends(b)).friends[0].remark, '总监');
  await request(c, 'DELETE', path, undefined, 404);
  await request(a, 'DELETE', path);
  assert.deepEqual(await friends(b), { friends: [], incoming: [], outgoing: [] });
});

const draft = friend => ({
  client_slip_id: 'coffee', friend_user_id: friend.user_id, title: '咖啡机', category: 'home',
  price_fen: 9999999999, reason: '醒醒', created_ms: 1780000000000,
});
const verdict = { decision: 'vetoed', seal: 'round', comment: '已有两台', angle_deg: -1.5, decided_ms: 1780000001234 };
const decidePath = slip => '/approvals/' + slip.cloud_id + '/decide';

test('隐私白名单、请求上限、JPEG 格式及收件人可见范围', async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const id = await befriend(a, b);
  await post(null, '/auth/bootstrap', { monthly_fen: 1 }, 400);
  await request(a, 'DELETE', '/friends/' + id, { salary: 1 }, 400);
  await request(a, 'PATCH', '/users/me', { nickname: '出纳', vault: {} }, 400);
  await post(a, '/redeem', { code: '', saved: 1 }, 400);
  for (const path of [
    '/friends?hourly_fen=1', '/users/lookup?code=' + a.code + '&code=' + b.code,
    '/approvals/inbox?since=1&since=1', '/approvals/sync?since=-1', '/approvals/sync?since=0&ledger=1',
  ]) await get(a, path, 400);
  for (const [type, body] of [['application/json', '{'], ['text/plain', '{}'], ['application/json', '[]']]) {
    const response = await app.request('/v1/auth/bootstrap', { method: 'POST', headers: { 'content-type': type }, body });
    assert.equal(response.status, 400);
  }
  const send = (patch, status) => post(a, '/approvals', { ...draft(b), ...patch }, status);
  for (const patch of [
    { monthly_fen: 1 }, { hourly_fen: 2 }, { saved: 3 }, { vault_id: '4' }, { slips: [] },
    { price_fen: 1.5 }, { price_fen: 10000000000 }, { title: '超'.repeat(61) }, { category: 'invalid' },
    { reason: { salary: 1 } }, { reason: '超'.repeat(121) }, { created_ms: -1 },
  ]) await send(patch, 400);
  await send({ title: '超'.repeat(90000) }, 413);
  const jpeg = bytes => 'data:image/jpeg;base64,' + bytes.toString('base64');
  const bytes = Buffer.alloc(180 * 1024);
  bytes.set([255, 216, 255]);
  bytes.set([255, 217], bytes.length - 2);
  const photo = jpeg(bytes);
  for (const photo_data_url of [
    photo.replace('jpeg', 'png'), photo + ' ', photo + '@', jpeg(bytes.subarray(1)), jpeg(bytes.subarray(0, -1)),
    jpeg(Buffer.concat([bytes, bytes.subarray(-2)])),
  ]) await send({ photo_data_url }, 400);
  const sent = await send({ photo_data_url: photo });
  assert.ok(sent.photo_data_url === null);
  await send({ photo_data_url: null }, 409);
  assert.ok((await get(b, '/approvals/inbox')).approvals[0].photo_data_url === photo);
  assert.ok((await get(a, '/approvals/sync')).approvals[0].photo_data_url === null);
});

test('重复提交只派一单，金额和毫秒值仍是数字，指定好友只能裁决一次', async () => {
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const send = (patch = {}, status) => post(a, '/approvals', { ...draft(b), ...patch }, status);
  await send({}, 403);
  const id = await befriend(a, b);
  const [sent, duplicate] = await Promise.all([send(), send()]);
  assert.deepEqual(duplicate, sent);
  assert.ok(sent.cloud_id && Number.isSafeInteger(sent.updated_ms));
  assert.deepEqual(sent, {
    ...draft(b), sender_id: a.user_id, sender_name: a.nickname, photo_data_url: null,
    status: 'pending', cloud_id: sent.cloud_id, updated_ms: sent.updated_ms,
  });
  assert.deepEqual(await get(b, '/approvals/inbox'), { approvals: [sent], cursor: sent.updated_ms, more: false });
  assert.deepEqual((await get(c, '/approvals/inbox')).approvals, []);
  await request(a, 'DELETE', '/friends/' + id);
  assert.deepEqual(await send(), sent);
  await send({ price_fen: 999 }, 409);
  await send({ client_slip_id: 'coffee2' }, 403);
  const path = decidePath(sent);
  await post(b, '/approvals/missing/decide', verdict, 404);
  await post(a, path, verdict, 403);
  await post(c, path, verdict, 403);
  for (const patch of [{ seal: 'unknown' }, { angle_deg: 7 }, { decision: 'pending' }, { hourly_fen: 99 }]) {
    await post(b, path, { ...verdict, ...patch }, 400);
  }
  const attempts = await Promise.all(['vetoed', 'approved'].map(decision =>
    post(b, path, { ...verdict, decision }, [200, 409])));
  assert.equal(attempts.filter(item => item.error).length, 1);
  const final = attempts.find(item => !item.error);
  assert.ok(['vetoed', 'approved'].includes(final.status));
  assert.equal(final.seal, verdict.seal);
  assert.equal(final.comment, verdict.comment);
  assert.equal(final.angle_deg, verdict.angle_deg);
  assert.equal(final.decided_ms, verdict.decided_ms);
  assert.ok(final.updated_ms > sent.updated_ms);
  await post(b, path, verdict, 409);
  await assert.rejects(db.query("UPDATE veto_bureau.approvals SET comment='改判' WHERE cloud_id=$1", [sent.cloud_id]));
  assert.deepEqual(await get(a, '/approvals/sync?since=' + sent.updated_ms), {
    approvals: [final], cursor: final.updated_ms, more: false,
  });
  assert.deepEqual((await get(a, '/approvals/sync?since=' + final.updated_ms)).approvals, []);
  assert.deepEqual(await send(), final);
});

async function issue(mark, status = 'unused') {
  const code = 'DS2-' + Array(4).fill(mark.repeat(6)).join('-');
  await db.query("INSERT INTO veto_bureau.redemption_codes(code_hash,channel,campaign,status) VALUES($1,'GIFT','test',$2)",
    [hash(code), status]);
  return code;
}

test('同毫秒派单、时钟回拨、双向分页及二十枚印章授权', async t => {
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(a, b);
  let now = Date.now() + 60_000;
  t.mock.method(Date, 'now', () => now);
  const send = client_slip_id => post(a, '/approvals', { ...draft(b), client_slip_id });
  const decide = (item, seal, status) => post(b, decidePath(item), { ...verdict, decision: 'approved', seal }, status);
  const ordered = rows => rows.sort((x, y) => x.updated_ms - y.updated_ms);
  async function readPages(user, endpoint, since, expected) {
    const page = cursor => get(user, '/approvals/' + endpoint + '?since=' + cursor);
    const first = await page(since);
    assert.deepEqual(first, { approvals: expected.slice(0, 12), cursor: expected[11].updated_ms, more: true });
    const last = await page(first.cursor);
    assert.deepEqual(last, { approvals: expected.slice(12), cursor: expected.at(-1).updated_ms, more: false });
    assert.deepEqual(await page(last.cursor), { approvals: [], cursor: last.cursor, more: false });
  }
  assert.equal(seals.length, 20);
  const sent = ordered(await Promise.all(seals.map(send)));
  assert.equal(new Set(sent.map(s => s.updated_ms)).size, 20);
  await readPages(b, 'inbox', 0, sent);
  await readPages(a, 'sync', 0, sent);
  for (const seal of seals.filter(key => !['standard', 'round'].includes(key))) {
    await decide(sent[0], seal, 403);
  }
  now -= 60000;
  let cursor = sent.at(-1).updated_ms;
  for (const key of ['standard', 'round']) {
    const extra = await send('free_' + key);
    const free = await decide(extra, key);
    assert.ok(extra.updated_ms > cursor && free.updated_ms > extra.updated_ms);
    cursor = free.updated_ms;
  }
  await post(b, '/redeem', { code: await issue('T') });
  const final = ordered(await Promise.all(sent.map(item => decide(item, item.client_slip_id))));
  assert.ok(final.every(item => item.status === 'approved' && item.seal === item.client_slip_id));
  await readPages(a, 'sync', cursor, final);
  await readPages(b, 'inbox', cursor, final);
});

test('异形横杠和无横杠输入，已作废与不存在的码返回无效', async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const redeem = (user, code) => post(user, '/redeem', { code });
  assert.deepEqual(await redeem(a, await issue('Z', 'revoked')), { status: 'invalid' });
  assert.deepEqual(await redeem(a, 'wrong'), { status: 'invalid' });
  for (const [index, dash] of ['', '－', '—', '–'].entries()) {
    const code = await issue('ABCD'[index]);
    const typed = code.toLowerCase().replaceAll('-', '　' + dash + '\t');
    assert.equal((await redeem(a, typed)).status, 'granted');
    assert.equal((await redeem(a, code)).status, 'already_owned');
    assert.equal((await redeem(b, code.replaceAll('-', ''))).status, 'code_used_by_other');
    assert.equal((await redeem(b, code.replace('-', ''))).status, 'invalid');
  }
});

test('多账户同码仅一次成功，客户端验签并在换机后保留好友和权益', async () => {
  const users = await Promise.all(Array.from({ length: 6 }, register));
  const code = await issue('X');
  const redeem = user => post(user, '/redeem', { code });
  const attempts = await Promise.all(users.flatMap(user => [redeem(user), redeem(user)]));
  assert.equal(attempts.filter(r => r.status === 'granted').length, 1);
  assert.equal(attempts.filter(r => r.status === 'already_owned').length, 1);
  const grant = attempts.find(r => r.status === 'granted');
  const owner = users.find(user => user.user_id === grant.user_id);
  assert.ok(owner && grant.public_key === publicKey && grant.lifetime);
  assert.ok(verified(owner.user_id, grant.signature, publicKey));
  for (const [i, user] of users.entries()) {
    if (user === owner) continue;
    for (const reply of attempts.slice(i * 2, i * 2 + 2)) assert.deepEqual(reply, { status: 'code_used_by_other' });
    assert.equal(verified(user.user_id, grant.signature, publicKey), false);
    assert.equal((await get(user, '/entitlements')).lifetime, false);
  }
  const { rows } = await db.query(`
    SELECT e.user_id FROM veto_bureau.redemption_codes r JOIN veto_bureau.entitlements e
      ON e.user_id=r.redeemed_by_user_id WHERE r.code_hash=$1 AND r.status='used'`, [hash(code)]);
  assert.deepEqual(rows, [{ user_id: owner.user_id }]);
  const friend = users.find(user => user !== owner);
  await befriend(owner, friend);
  const restored = await post(null, '/auth/recover', { recovery_code: owner.recovery_code });
  const proof = await get(restored, '/entitlements');
  assert.ok(proof.lifetime && proof.signature === grant.signature && proof.public_key === publicKey);
  assert.ok(verified(restored.user_id, proof.signature, publicKey));
  assert.equal((await get(restored, '/friends')).friends[0].user_id, friend.user_id);
});

test('权益入库失败，核销回滚并且响应不泄漏数据库报错', async () => {
  const user = await register();
  const code = await issue('Y');
  await db.exec('ALTER TABLE veto_bureau.entitlements ADD CONSTRAINT injected_failure CHECK (false) NOT VALID');
  try {
    const failure = await post(user, '/redeem', { code }, 500);
    assert.ok(!failure.error.includes('injected_failure'));
    const { rows } = await db.query(`
      SELECT status, redeemed_by_user_id, redeemed_ms FROM veto_bureau.redemption_codes WHERE code_hash=$1`, [hash(code)]);
    assert.deepEqual(rows, [{ status: 'unused', redeemed_by_user_id: null, redeemed_ms: null }]);
  } finally {
    await db.exec('ALTER TABLE veto_bureau.entitlements DROP CONSTRAINT injected_failure');
  }
  assert.equal((await post(user, '/redeem', { code })).status, 'granted');
});

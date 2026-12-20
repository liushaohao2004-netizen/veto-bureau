import { strict as assert } from 'node:assert';
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { issueCodes } from '../src/codes.ts';

const sha256 = value => createHash('sha256').update(value).digest('hex');

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const { privateKey } = generateKeyPairSync('ed25519');
  const app = createApp(db, privateKey);

  async function request(session, method, path, body, expected = 200) {
    const response = await app.request('/v1' + path, {
      method,
      headers: {
        ...(session ? { Authorization: 'Bearer ' + session.token } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, method + ' ' + path);
    if (response.status >= 400) assert.deepEqual(Object.keys(data), ['error']);
    return data;
  }
  const register = () => request(null, 'POST', '/auth/bootstrap', {});
  return { db, app, request, register };
}

test('只存令牌和恢复码摘要，恢复轮换两者，旧设备与旧码均失效', async t => {
  const { db, request, register } = setup(t);
  const first = await register();
  assert.match(first.code, /^DS-[2-9A-HJ-NP-Z]{6}$/);
  assert.equal(Buffer.from(first.public_key, 'base64url').length, 32);
  const row = db.prepare('SELECT * FROM users').get();
  assert.equal(row.token_hash, sha256(first.token));
  assert.equal(row.recovery_hash, sha256(first.recovery_code));
  assert.ok(!JSON.stringify(row).includes(first.token));
  assert.ok(!JSON.stringify(row).includes(first.recovery_code));
  await request(null, 'GET', '/friends', undefined, 401);
  const profile = await request(first, 'PATCH', '/users/me', { nickname: '会计猫' });
  assert.equal(profile.nickname, '会计猫');
  const rotated = await request(first, 'POST', '/auth/rotate-recovery', {});
  const recover = (recovery_code, expected) => request(null, 'POST', '/auth/recover', { recovery_code }, expected);
  await recover(first.recovery_code, 401);
  const second = await recover(rotated.recovery_code);
  assert.equal(second.user_id, first.user_id);
  assert.equal(second.nickname, profile.nickname);
  assert.notEqual(second.token, first.token);
  assert.notEqual(second.recovery_code, rotated.recovery_code);
  await recover(rotated.recovery_code, 401);
  await request(first, 'GET', '/friends', undefined, 401);
  await request(second, 'GET', '/friends');
});

async function befriend(request, a, b) {
  const { id } = await request(a, 'POST', '/friends/request', { code: b.code, message: '帮我把把关' });
  await request(b, 'POST', '/friends/' + id + '/accept', {});
  return id;
}

test('工号精确查找只显示脱敏字段，双向唯一好友申请，私有备注与删除权限', async t => {
  const { request, register } = setup(t);
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  await request(a, 'GET', '/users/lookup?code=DS-', undefined, 400);
  const found = await request(a, 'GET', '/users/lookup?code=' + b.code);
  assert.deepEqual(found, { code: b.code.slice(0, 5) + '**' + b.code.slice(-2), nickname: b.nickname, avatar: b.avatar });
  await request(a, 'POST', '/friends/request', { code: a.code }, 400);
  await request(a, 'POST', '/friends/request', { code: b.code, message: '好'.repeat(21) }, 400);
  const { id } = await request(a, 'POST', '/friends/request', { code: b.code });
  await request(b, 'POST', '/friends/request', { code: a.code }, 409);
  const outgoing = (await request(a, 'GET', '/friends')).outgoing;
  assert.equal(outgoing[0].id, id);
  assert.equal((await request(b, 'GET', '/friends')).incoming[0].id, id);
  await request(a, 'POST', '/friends/' + id + '/accept', {}, 404);
  await request(c, 'POST', '/friends/' + id + '/reject', {}, 404);
  await request(b, 'POST', '/friends/' + id + '/reject', {});
  const relation = await befriend(request, a, b);
  await request(a, 'PATCH', '/friends/' + relation, { remark: '理性派' });
  const friend = (await request(a, 'GET', '/friends')).friends[0];
  assert.deepEqual(friend, {
    id: relation, user_id: b.user_id, nickname: b.nickname, avatar: b.avatar, code: b.code,
    remark: '理性派', message: '帮我把把关',
  });
  assert.equal((await request(b, 'GET', '/friends')).friends[0].remark, '');
  await request(c, 'DELETE', '/friends/' + relation, undefined, 404);
  await request(b, 'DELETE', '/friends/' + relation);
  assert.deepEqual(await request(a, 'GET', '/friends'), { friends: [], incoming: [], outgoing: [] });
});

test('两人并发核销只能绑定一人，签名可核验，换机恢复好友和权益，作废码无效', async t => {
  const { db, request, register } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(request, a, b);
  const [code, revoked] = issueCodes(db, { channel: 'GIFT', campaign: 'test', count: 2 });
  const rows = db.prepare('SELECT * FROM redemption_codes').all();
  assert.ok(rows.some(r => r.code_hash === sha256(code)));
  assert.ok(!JSON.stringify(rows).includes(code));
  const redeem = (user, value) => request(user, 'POST', '/redeem', { code: value });
  db.prepare("UPDATE redemption_codes SET status='revoked' WHERE code_hash=?").run(sha256(revoked));
  assert.equal((await redeem(a, revoked)).status, 'invalid');
  assert.equal((await redeem(a, 'wrong')).status, 'invalid');
  assert.equal((await request(a, 'GET', '/entitlements')).lifetime, false);
  const [grant, blocked] = await Promise.all([redeem(a, code), redeem(b, code)]);
  assert.equal(grant.status, 'granted');
  assert.deepEqual(blocked, { status: 'code_used_by_other' });
  assert.equal((await redeem(a, code.toLowerCase())).status, 'already_owned');
  assert.equal((await request(b, 'GET', '/entitlements')).lifetime, false);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: a.public_key } });
  const check = user => verify(null, Buffer.from('veto-bureau:lifetime:v1:' + user.user_id), key,
    Buffer.from(grant.signature, 'base64url'));
  assert.ok(check(a));
  assert.ok(!check(b));
  const restored = await request(null, 'POST', '/auth/recover', { recovery_code: a.recovery_code });
  const { status, ...entitlement } = grant;
  assert.deepEqual(await request(restored, 'GET', '/entitlements'), entitlement);
  assert.equal((await request(restored, 'GET', '/friends')).friends[0].user_id, b.user_id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entitlements').get().n, 1);
});

test('无横杠、全角横杠、长短横线与空白都核销同一份码', async t => {
  const { db, request, register } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  const codes = issueCodes(db, { channel: 'GIFT', campaign: 'phone', count: 4 });
  const redeem = (account, code) => request(account, 'POST', '/redeem', { code });
  for (const [i, dash] of ['', '－', '—', '–'].entries()) {
    const original = codes[i];
    const typed = original.toLowerCase().replaceAll('-', '　' + dash + '\t');
    assert.equal((await redeem(a, typed)).status, 'granted');
    assert.equal((await redeem(a, original)).status, 'already_owned');
    assert.equal((await redeem(b, original.replaceAll('-', ''))).status, 'code_used_by_other');
  }
  assert.equal(db.prepare("SELECT count(*) n FROM redemption_codes WHERE status='used'").get().n, 4);
  assert.equal((await redeem(b, codes[0].slice(0, -1))).status, 'invalid');
  assert.equal((await redeem(b, codes[0].replace('-', ''))).status, 'invalid');
});

const invitation = friend => ({
  client_slip_id: 'slip_0001', friend_user_id: friend.user_id, title: '旅行杯', price_fen: 26900,
  category: 'home', reason: '带去上班', created_ms: 1234,
});
const verdict = { decision: 'vetoed', comment: '家里已有三个', seal: 'round', angle_deg: -1.5, decided_ms: 1400 };

test('只给好友送达，重试幂等，拒绝越权与二次裁决，双方按服务端游标同步', async t => {
  const { db, request, register } = setup(t);
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const draft = invitation(b);
  await request(a, 'POST', '/approvals', draft, 403);
  const id = await befriend(request, a, b);
  const sent = await request(a, 'POST', '/approvals', draft);
  assert.equal(sent.sender_id, a.user_id);
  assert.equal(sent.sender_name, a.nickname);
  assert.equal(sent.status, 'pending');
  assert.ok(sent.cloud_id);
  assert.ok(!('seal' in sent));
  const inbox = await request(b, 'GET', '/approvals/inbox');
  assert.deepEqual(inbox.approvals, [sent]);
  assert.deepEqual((await request(c, 'GET', '/approvals/inbox')).approvals, []);
  const sync = await request(a, 'GET', '/approvals/sync?since=0');
  assert.deepEqual(sync.approvals, [sent]);
  await request(a, 'DELETE', '/friends/' + id);
  assert.deepEqual(await request(a, 'POST', '/approvals', draft), sent);
  await request(a, 'POST', '/approvals', { ...draft, price_fen: 10 }, 409);
  await request(a, 'POST', '/approvals', { ...draft, client_slip_id: 'another' }, 403);
  const decide = '/approvals/' + sent.cloud_id + '/decide';
  await request(a, 'POST', decide, verdict, 403);
  await request(c, 'POST', decide, verdict, 403);
  await request(b, 'POST', decide, { ...verdict, seal: 'jade' }, 403);
  await request(b, 'POST', decide, { ...verdict, seal: 'unknown' }, 400);
  const final = await request(b, 'POST', decide, verdict);
  assert.equal(final.status, 'vetoed');
  assert.equal(final.seal, 'round');
  assert.equal(final.angle_deg, -1.5);
  assert.equal(final.comment, verdict.comment);
  await request(b, 'POST', decide, { ...verdict, decision: 'approved' }, 409);
  assert.throws(() => db.exec("UPDATE approvals SET comment='篡改'"), /final decision/);
  const updates = await request(a, 'GET', '/approvals/sync?since=' + sync.cursor);
  assert.deepEqual(updates.approvals, [final]);
  assert.ok(updates.cursor > sync.cursor);
  assert.deepEqual((await request(a, 'GET', '/approvals/sync?since=' + updates.cursor)).approvals, []);
  assert.deepEqual((await request(b, 'GET', '/approvals/inbox?since=' + inbox.cursor)).approvals, [final]);
  assert.deepEqual((await request(b, 'GET', '/approvals/inbox')).approvals, [final]);
  assert.deepEqual(await request(a, 'POST', '/approvals', draft), final);
});

test('拒绝私人账本字段、额外参数、过长文本、过大图片与非 JPEG，不落库', async t => {
  const { app, db, request, register } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(request, a, b);
  await request(null, 'POST', '/auth/bootstrap', { salary_mode: 'monthly' }, 400);
  await request(a, 'GET', '/friends?hourly_fen=1', undefined, 400);
  await request(a, 'PATCH', '/users/me', { nickname: '出纳', vault: {} }, 400);
  await request(a, 'GET', '/approvals/sync?since=-1', undefined, 400);
  for (const patch of [
    { monthly_fen: 1 }, { hourly_fen: 1 }, { saved: 100 }, { vault_id: 'abc' }, { slips: [] },
    { price_fen: 1.1 }, { title: '超'.repeat(61) }, { reason: '一\n二' }, { category: 'unknown' },
    { photo_data_url: 'data:image/png;base64,AABB' }, { photo_data_url: 'data:image/jpeg;base64,AABB' },
    { photo_data_url: 'data:image/jpeg;base64,' + Buffer.alloc(180 * 1024 + 1).toString('base64') },
  ]) await request(a, 'POST', '/approvals', { ...invitation(b), ...patch }, 400);
  await request(a, 'POST', '/approvals', { ...invitation(b), photo_data_url: 'x'.repeat(262144) }, 413);
  assert.equal((await app.request('/v1/auth/bootstrap', {
    method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' },
  })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, 0);
});

test('配图上限按解码字节计算，只有指定收件箱下载配图', async t => {
  const { request, register } = setup(t);
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(request, a, b);
  const payload = Buffer.alloc(180 * 1024);
  payload.set([255, 216, 255]);
  payload.set([255, 217], payload.length - 2);
  const photo_data_url = 'data:image/jpeg;base64,' + payload.toString('base64');
  const sent = await request(a, 'POST', '/approvals', { ...invitation(b), photo_data_url });
  assert.equal(sent.photo_data_url, null);
  const inbox = await request(b, 'GET', '/approvals/inbox');
  assert.ok(inbox.approvals[0].photo_data_url === photo_data_url);
  const sync = await request(a, 'GET', '/approvals/sync');
  assert.equal(sync.approvals[0].photo_data_url, null);
});

test('同一毫秒的折子与判决跨页同步不漏，入编后全部二十枚印章可用', async t => {
  const { request, register, db } = setup(t);
  t.mock.method(Date, 'now', () => 123456789);
  const [a, b] = await Promise.all([register(), register()]);
  await befriend(request, b, a);
  const [code] = issueCodes(db, { channel: 'XHS', campaign: '测试', count: 1 });
  await request(b, 'POST', '/redeem', { code });
  const keys = [
    'standard', 'round', 'steel', 'post', 'jade', 'plum', 'gourd', 'fan', 'cloud', 'void',
    'audit', 'receipt', 'clock', 'vault', 'cat', 'dog', 'ticket', 'lantern', 'coffee', 'ribbon',
  ];
  const sent = [];
  for (const seal of keys) {
    sent.push(await request(a, 'POST', '/approvals', { ...invitation(b), client_slip_id: seal }));
  }
  const page = await request(b, 'GET', '/approvals/inbox');
  assert.ok(page.more);
  assert.deepEqual(page.approvals, sent.slice(0, page.approvals.length));
  const final = [];
  for (const slip of sent) {
    final.push(await request(b, 'POST', '/approvals/' + slip.cloud_id + '/decide', {
      ...verdict, seal: slip.client_slip_id, decision: 'approved',
    }));
  }
  for (const [user, endpoint] of [[a, 'sync'], [b, 'inbox']]) {
    let cursor = page.cursor;
    const seen = [];
    for (let i = 0; i < keys.length; i++) {
      const next = await request(user, 'GET', '/approvals/' + endpoint + '?since=' + cursor);
      assert.ok(next.cursor > cursor);
      cursor = next.cursor;
      seen.push(...next.approvals);
      if (!next.more) break;
    }
    assert.deepEqual(seen, final);
    assert.deepEqual(seen.map(s => s.seal), keys);
    assert.ok(seen.every(s => s.status === 'approved'));
  }
});

test('明码导出失败回滚整批，权益写入失败不吞码，恢复后仍能成功领取', async t => {
  const { request, register, db } = setup(t);
  const options = { channel: 'KOL', campaign: 'test', count: 3 };
  assert.throws(() => issueCodes(db, options, () => { throw new Error('磁盘已满'); }), /磁盘已满/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM redemption_codes').get().n, 0);
  const [code] = issueCodes(db, options);
  const user = await register();
  db.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON entitlements
           BEGIN SELECT RAISE(ABORT,'simulated fault'); END;`);
  const error = await request(user, 'POST', '/redeem', { code }, 500);
  assert.ok(!error.error.includes('simulated fault'));
  assert.equal(db.prepare("SELECT count(*) AS n FROM redemption_codes WHERE status='unused'").get().n, 3);
  db.exec('DROP TRIGGER interrupt');
  assert.equal((await request(user, 'POST', '/redeem', { code })).status, 'granted');
});

test('探活不接收账本参数，首次注册和会话应禁用缓存', async t => {
  const { app } = setup(t);
  assert.deepEqual(await (await app.request('/health')).json(), { ok: true });
  assert.equal((await app.request('/health?monthly_fen=1')).status, 400);
  const response = await app.request('/v1/auth/bootstrap', {method: 'POST'});
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

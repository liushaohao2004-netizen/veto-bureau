import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { createApp } from '../../server/src/app.ts';
import { openDatabase } from '../../server/src/db.ts';
import { issueCodes } from '../../server/src/codes.ts';
import { D1Mock } from './d1.mjs';
import worker from '../src/index.ts';

test('迁移与本地服务的表、索引和终态触发器一致', t => {
  const original = openDatabase(':memory:');
  const db = new D1Mock();
  t.after(() => { original.close(); db.close(); });
  const schema = db => db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all()
    .map(row => ({ ...row, sql: row.sql?.replace(/\s+/g, ' ') }));
  assert.deepEqual(schema(db.sqlite), schema(original));
});

test('同一批请求逐项比对两套服务的状态码、JSON 和离线签名', async t => {
  const original = openDatabase(':memory:');
  const DB = new D1Mock();
  t.after(() => { original.close(); DB.close(); });
  const { privateKey } = generateKeyPairSync('ed25519');
  const origin = createApp(original, privateKey);
  const env = { DB, ENTITLEMENT_SIGNING_SEED: privateKey.export({ format: 'jwk' }).d };
  const create = async () => (await origin.request('/v1/auth/bootstrap', { method: 'POST' })).json();
  const a = await create();
  const b = await create();
  const [code] = issueCodes(original, { channel: 'KOL', campaign: '一致性', count: 1 });
  for (const table of ['users', 'redemption_codes']) {
    for (const row of original.prepare('SELECT * FROM ' + table).all()) {
      DB.sqlite.prepare('INSERT INTO ' + table + ' VALUES (' + Object.keys(row).map(() => '?').join(',') + ')')
        .run(...Object.values(row));
    }
  }
  // Ignore only independently generated IDs. Both services see the same users, clock, key and code.
  t.mock.method(Date, 'now', () => 1722000000000);
  const ids = new Map();
  async function compare(user, method, path, input, generated) {
    const init = { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) };
    if (user) init.headers.Authorization = 'Bearer ' + user.token;
    const mapped = value => value.replace(/[a-f0-9-]{36}/g, id => ids.get(id) ?? id);
    const local = await origin.request(path, init);
    const remote = await worker.request(mapped(path), init, env);
    assert.equal(remote.status, local.status, path);
    assert.equal(remote.headers.get('cache-control'), local.headers.get('cache-control'), path);
    const expected = await local.json();
    const actual = await remote.json();
    if (generated) {
      assert.match(actual[generated], /^[a-f0-9-]{36}$/);
      ids.set(expected[generated], actual[generated]);
    }
    assert.deepEqual(actual, JSON.parse(mapped(JSON.stringify(expected))), path);
    return expected;
  }
  await compare(null, 'GET', '/health');
  await compare(null, 'GET', '/v1/friends');
  await compare(null, 'POST', '/v1/auth/bootstrap', { salary: 1 });
  await compare(null, 'POST', '/v1/auth/recover', { recovery_code: '无效' });
  await compare(a, 'POST', '/v1/auth/rotate-recovery', { extra: 1 });
  await compare(a, 'PATCH', '/v1/users/me', { nickname: '  旅行家 ' });
  await compare(a, 'GET', '/v1/users/lookup?code=' + b.code);
  await compare(a, 'GET', '/v1/friends?hourly_fen=1');
  const rejected = await compare(a, 'POST', '/v1/friends/request', { code: b.code }, 'id');
  await compare(b, 'POST', '/v1/friends/' + rejected.id + '/reject');
  const { id } = await compare(b, 'POST', '/v1/friends/request', { code: a.code, message: '你好' }, 'id');
  await compare(a, 'POST', '/v1/friends/' + id + '/accept', {});
  await compare(a, 'PATCH', '/v1/friends/' + id, { remark: '会计' });
  await compare(a, 'GET', '/v1/friends');
  const draft = { client_slip_id: 'one', friend_user_id: b.user_id, price_fen: 501,
    title: '纸', category: 'other', reason: '做手账', created_ms: 10 };
  const slip = await compare(a, 'POST', '/v1/approvals', draft, 'cloud_id');
  const decide = '/v1/approvals/' + slip.cloud_id + '/decide';
  const verdict = { decision: 'vetoed', comment: '省下啦', seal: 'jade', angle_deg: 3.5, decided_ms: 20 };
  await compare(b, 'POST', decide, verdict);
  await compare(b, 'GET', '/v1/entitlements');
  await compare(b, 'POST', '/v1/redeem', { code });
  await compare(a, 'POST', '/v1/redeem', { code });
  await compare(b, 'POST', '/v1/redeem', { code: code.replaceAll('-', '') });
  await compare(b, 'GET', '/v1/entitlements');
  await compare(b, 'POST', decide, verdict);
  await compare(b, 'POST', decide, verdict);
  await compare(b, 'GET', '/v1/approvals/inbox');
  await compare(a, 'GET', '/v1/approvals/sync?since=' + slip.updated_ms);
  await compare(b, 'DELETE', '/v1/friends/' + id);
  await compare(a, 'POST', '/v1/approvals', draft);
});

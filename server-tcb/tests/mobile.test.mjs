import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { mobileSchema } from '../scripts/mobile-schema.mjs';
import { createApp } from '../src/app.ts';
import { verified } from '../../src/billing/BillingProvider.ts';

const digest = input => createHash('sha256').update(input).digest('hex');
const random = () => randomBytes(32).toString('base64url');

test('正式库与预览库分离。腾讯码直接原子核销，旧码只交给 D1 并可在回执丢失后恢复', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const proof = random();
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA veto_bureau;');
  await db.exec('DO $install$ BEGIN\n' + mobileSchema() + '\nEND $install$;');
  await db.query('INSERT INTO veto_bureau_mobile.rpc_access(digest) VALUES ($1)', [digest(proof)]);
  const rpc = async (action, args) => {
    const { rows } = await db.query('SELECT public.veto_bureau_mobile($1,$2,$3) AS reply', [proof, action, JSON.stringify(args)]);
    return rows[0].reply;
  };
  const legacy = 'DS2-' + Array(4).fill('ABCDEF').join('-');
  const fresh = legacy.replace('DS2-', 'DS2T-');
  const grants = new Set();
  let requests = 0;
  const app = createApp(rpc, random(), async (action, params) => {
    requests++;
    if (action === 'status') return { lifetime: grants.has(params.user_id) };
    assert.deepEqual(Object.keys(params).sort(), ['code_hash','user_id']);
    assert.ok(params.code_hash === digest(legacy));
    grants.add(params.user_id);
    if (requests === 1) throw new Error('lost reply');
    return { status: 'already_owned' };
  });
  const api = async (path, user, body, expected = 200) => {
    const res = await app.request('/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type':'application/json', ...(user && {authorization:'Bearer '+user.token}) },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, expected);
    return res.json();
  };
  const a = await api('auth/bootstrap',null,{});
  const b = await api('auth/bootstrap',null,{});
  const expired = { token: random() };
  for (const code of ['bad', legacy, fresh]) {
    await api('redeem', expired, { code }, 401);
  }
  assert.equal(requests,0);
  await db.query("INSERT INTO veto_bureau_mobile.redemption_codes(code_hash,channel,campaign) VALUES ($1,'GIFT','test')", [digest(fresh)]);
  const got = await api('redeem', a, {code:fresh.toLowerCase().replaceAll('-','')});
  assert.equal(got.status,'granted');
  assert.ok(verified(a.user_id,got.signature,a.public_key));
  assert.equal((await api('redeem',a,{code:fresh.replaceAll('-','－')})).status,'already_owned');
  assert.equal((await api('redeem',b,{code:fresh})).status,'code_used_by_other');
  assert.equal((await api('redeem',a,{code:'bad'})).status,'invalid');
  assert.equal(requests,0);
  await api('redeem',b,{code:legacy},503);
  const recovered = await api('entitlements',b);
  assert.ok(verified(b.user_id,recovered.signature,b.public_key));
  assert.equal((await api('redeem',b,{code:legacy})).status,'already_owned');
  assert.equal(requests,3);
  const { rows } = await db.query('SELECT count(*)::int AS n FROM veto_bureau_mobile.redemption_codes');
  assert.equal(rows[0].n,1);
});
